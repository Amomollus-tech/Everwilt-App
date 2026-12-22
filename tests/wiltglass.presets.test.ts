import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import type { SqlDatabase } from '../src/db.ts';
import { setMeta } from '../src/appMeta.ts';
import { migrate } from '../src/schema.ts';
import { serialAdapter } from '../src/sqlAdapter.ts';
import { DEFAULT_SETTINGS } from '../src/wiltglass/model.ts';
import {
  createPreset, deletePreset, exportWiltglass, listPresets, MAX_PRESETS, PresetLimitError, PresetMissingError, PresetStaleError,
  PresetValidationError, renamePreset, replaceWiltglass, SETTINGS_KEY, updatePresetSettings, validateWiltglassExport, WiltglassDataError,
} from '../src/wiltglass/presets.ts';

const NOW = '2026-12-18T12:00:00.000Z';
const LATER = '2026-12-18T13:00:00.000Z';

async function fresh(): Promise<SqlDatabase> {
  const raw = new DatabaseSync(':memory:');
  const db = serialAdapter({
    execAsync: async (sql: string) => { raw.exec(sql); },
    runAsync: async (sql: string, ...p: unknown[]) => { raw.prepare(sql).run(...(p as never[])); return {} as never; },
    getFirstAsync: async (sql: string, ...p: unknown[]) => (raw.prepare(sql).get(...(p as never[])) ?? null) as never,
    getAllAsync: async (sql: string, ...p: unknown[]) => raw.prepare(sql).all(...(p as never[])) as never,
    closeAsync: async () => { raw.close(); },
  } as never);
  await migrate(db);
  return db;
}

const slow = { ...DEFAULT_SETTINGS, bpm: 72, rhythm: 'R3' as const, beatsPerBar: 3 };

test('create, list by name, and copy semantics', async () => {
  const db = await fresh();
  await createPreset(db, '  Warm-up ', slow, { id: 'p2', now: NOW });
  await createPreset(db, 'Ballad', DEFAULT_SETTINGS, { id: 'p1', now: NOW });
  const list = await listPresets(db);
  assert.deepEqual(list.map(p => p.name), ['Ballad', 'Warm-up']);
  assert.deepEqual(list[1]!.settings, slow);
  assert.equal(list[1]!.revision, 1);
});

test('names: required, unique ignoring case and composition, bounded, no control characters', async () => {
  const db = await fresh();
  await createPreset(db, 'Café', slow, { id: 'a', now: NOW });
  await assert.rejects(createPreset(db, '   ', slow, { id: 'b', now: NOW }), /Enter a preset name/);
  await assert.rejects(createPreset(db, 'CAFE\u0301', slow, { id: 'b', now: NOW }), /already exists/);
  await assert.rejects(createPreset(db, 'x'.repeat(61), slow, { id: 'b', now: NOW }), /60 characters or fewer/);
  await assert.rejects(createPreset(db, 'tab\there', slow, { id: 'b', now: NOW }), PresetValidationError);
  await assert.rejects(createPreset(db, 'half \uD800', slow, { id: 'b', now: NOW }), /unsupported characters/);
  await assert.rejects(createPreset(db, 'Bad combo', { ...slow, rhythm: 'R7' }, { id: 'b', now: NOW }), /incompatible/);
});

test('rename and update are explicit, revisioned, and no-ops write nothing', async () => {
  const db = await fresh();
  const p = await createPreset(db, 'Practice', slow, { id: 'p', now: NOW });
  assert.equal((await renamePreset(db, 'p', 1, 'Practice', LATER)).revision, 1);
  const r = await renamePreset(db, 'p', 1, 'Daily practice', LATER);
  assert.equal(r.revision, 2);
  assert.deepEqual(r.settings, p.settings, 'rename keeps settings');
  await assert.rejects(renamePreset(db, 'p', 1, 'Again', LATER), PresetStaleError);
  assert.equal(await updatePresetSettings(db, 'p', 2, slow, LATER), false);
  assert.equal(await updatePresetSettings(db, 'p', 2, { ...slow, bpm: 80 }, LATER), true);
  const after = (await listPresets(db))[0]!;
  assert.equal(after.revision, 3);
  assert.equal(after.settings.bpm, 80);
  await assert.rejects(deletePreset(db, 'p', 2), PresetStaleError);
  await deletePreset(db, 'p', 3);
  await assert.rejects(deletePreset(db, 'p', 3), PresetMissingError);
});

test(`at most ${MAX_PRESETS} presets`, async () => {
  const db = await fresh();
  for (let i = 0; i < MAX_PRESETS; i++) await createPreset(db, `P${i}`, slow, { id: `id${i}`, now: NOW });
  await assert.rejects(createPreset(db, 'One more', slow, { id: 'x', now: NOW }), PresetLimitError);
});

test('export/validate/replace round-trip, strict validation, settings migration', async () => {
  const db = await fresh();
  await createPreset(db, 'Ballad', slow, { id: 'p1', now: NOW });
  await setMeta(db, SETTINGS_KEY, JSON.stringify({ bpm: 96, beatsPerBar: 3, rhythm: 'triplets', tone: 'bell', volume: 0.5, traceOrientation: 'vertical' }));
  const w = await exportWiltglass(db);
  assert.equal(w.settings?.rhythm, 'R3', 'stage-1 settings exported as their C6 equivalent');
  const parsed = validateWiltglassExport(JSON.parse(JSON.stringify(w)), 8);
  const dst = await fresh();
  await dst.transaction(async tx => { await replaceWiltglass(tx, parsed); });
  assert.deepEqual(await exportWiltglass(dst), w);
  for (const bad of [
    { ...w, extra: 1 },
    { ...w, presets: [{ ...w.presets[0], settings: { ...slow, bpm: 999 } }] },
    { ...w, presets: [{ ...w.presets[0], name: ' Ballad' }] },
    { ...w, presets: [w.presets[0], { ...w.presets[0], id: 'p2', name: 'BALLAD' }] },
    { ...w, settings: { ...slow, extra: true } },
    { ...w, presets: [{ ...w.presets[0], revision: 0 }] },
  ]) assert.throws(() => validateWiltglassExport(bad, 8), WiltglassDataError);
  // Null settings on restore = app defaults (key removed), never stale settings left behind.
  await dst.transaction(async tx => { await replaceWiltglass(tx, { settings: null, presets: [] }); });
  assert.deepEqual(await exportWiltglass(dst), { settings: null, presets: [] });
});

test('G13 #2: saving instrument settings respects the records budget', async () => {
  const { saveInstrumentSettings } = await import('../src/wiltglass/store.ts');
  const { RECORDS_BUDGET_BYTES, recordsBytes, RecordsBudgetError } = await import('../src/budget.ts');
  const db = await fresh();
  // Fill to just under the budget with one large preferences value (counted ×2 + allowance).
  const used = await recordsBytes(db);
  const room = RECORDS_BUDGET_BYTES - used - 256 - 40;
  await db.run('INSERT INTO preferences (id, value) VALUES (1, ?)', 'x'.repeat(Math.floor(room / 2)));
  await assert.rejects(saveInstrumentSettings(db, DEFAULT_SETTINGS), RecordsBudgetError);
  assert.equal(await (await import('../src/appMeta.ts')).getMeta(db, SETTINGS_KEY), null, 'nothing written');
});

test('G13 #4: preset timestamps must be canonical UTC and ordered; ids reject DEL and lone surrogates', () => {
  const ok = { id: 'p1', name: 'Valid', settings: DEFAULT_SETTINGS, created_at: NOW, updated_at: LATER, revision: 2 };
  validateWiltglassExport({ settings: null, presets: [ok] }, 8);
  for (const bad of [
    { ...ok, created_at: 'Dec 18, 2026' },
    { ...ok, updated_at: '1' },
    { ...ok, created_at: LATER, updated_at: NOW },
    { ...ok, id: 'ok\u007Fid' },
    { ...ok, id: 'bad\uD800' },
  ]) assert.throws(() => validateWiltglassExport({ settings: null, presets: [bad] }, 8), WiltglassDataError);
});

test('G13 #5: export carries what the screen loads for an unknown stage-1 rhythm', async () => {
  const { loadInstrumentSettings } = await import('../src/wiltglass/store.ts');
  const db = await fresh();
  await setMeta(db, SETTINGS_KEY, JSON.stringify({ bpm: 110, beatsPerBar: 4, rhythm: 'waltz', tone: 'bell', volume: 0.5, traceOrientation: 'vertical' }));
  const shown = await loadInstrumentSettings(db);
  assert.deepEqual((await exportWiltglass(db)).settings, shown);
  assert.equal(shown.rhythm, 'R0');
  assert.equal(shown.bpm, 110);
});

test('C16-H: records v8 settings carry the accent; older backups carry exactly the earlier six fields', () => {
  const { accentTone: _t, accentLevel: _l, ...six } = DEFAULT_SETTINGS;
  const accented = { ...DEFAULT_SETTINGS, accentTone: 'bell' as const, accentLevel: 0.5 };
  assert.deepEqual(validateWiltglassExport({ settings: accented, presets: [] }, 8).settings, accented);
  // A v7 backup: six fields, restored with the accent it always had.
  assert.deepEqual(validateWiltglassExport({ settings: { ...six, tone: 'chime' }, presets: [] }, 7).settings, { ...DEFAULT_SETTINGS, tone: 'chime', accentTone: 'chime', accentLevel: 1 });
  // Exact field sets per version, no mixing.
  assert.throws(() => validateWiltglassExport({ settings: six, presets: [] }, 8), WiltglassDataError);
  assert.throws(() => validateWiltglassExport({ settings: accented, presets: [] }, 7), WiltglassDataError);
  assert.throws(() => validateWiltglassExport({ settings: { ...six, accentTone: 'bell' }, presets: [] }, 8), WiltglassDataError);
  const p = { id: 'p1', name: 'Old', settings: six, created_at: NOW, updated_at: NOW, revision: 1 };
  assert.deepEqual(validateWiltglassExport({ settings: null, presets: [p] }, 7).presets[0]!.settings, DEFAULT_SETTINGS);
  assert.throws(() => validateWiltglassExport({ settings: null, presets: [p] }, 8), WiltglassDataError);
});

test('C16-H: presets saved before the accent fields still load, and an equal overwrite writes nothing', async () => {
  const db = await fresh();
  const { accentTone: _t, accentLevel: _l, ...six } = { ...DEFAULT_SETTINGS, tone: 'woodblock' as const };
  await db.run('INSERT INTO wiltglass_presets (id, name, name_key, settings, created_at, updated_at, revision) VALUES (?, ?, ?, ?, ?, ?, 1)', 'p1', 'Old', 'old', JSON.stringify(six), NOW, NOW);
  const [old] = await listPresets(db);
  assert.deepEqual(old!.settings, { ...DEFAULT_SETTINGS, tone: 'woodblock', accentTone: 'woodblock', accentLevel: 1 });
  assert.equal(await updatePresetSettings(db, 'p1', 1, old!.settings, LATER), false, 'same sound: no new revision');
  assert.equal(await updatePresetSettings(db, 'p1', 1, { ...old!.settings, accentLevel: 0.7 }, LATER), true);
  assert.equal((await listPresets(db))[0]!.settings.accentLevel, 0.7);
});
