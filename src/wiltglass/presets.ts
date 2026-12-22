/**
 * Digital Wiltglass named presets (ChatGPT C9 §2, copy from C10).
 * A preset is a named copy of a complete InstrumentSettings. Loading copies it
 * into the working settings; later changes never alter the preset.
 */
import { getMeta, setMeta } from '../appMeta.ts';
import { assertWithinBudget } from '../budget.ts';
import type { SqlDatabase } from '../db.ts';
import { DEFAULT_SETTINGS, LEGACY_SETTINGS_FIELDS, SETTINGS_FIELDS, validateSettings, withAccentDefaults, workingSettingsOrNull, type InstrumentSettings } from './model.ts';

export const MAX_PRESETS = 100;
export const MAX_NAME_CHARS = 60;
export const MAX_NAME_BYTES = 240;
export const SETTINGS_KEY = 'wiltglass_last_settings';

export type Preset = { id: string; name: string; settings: InstrumentSettings; createdAt: string; updatedAt: string; revision: number };
/** Backup form (snake_case like other modules); settings as an object. */
export type PresetRow = { id: string; name: string; settings: InstrumentSettings; created_at: string; updated_at: string; revision: number };
export type WiltglassExport = { settings: InstrumentSettings | null; presets: PresetRow[] };

export class PresetValidationError extends Error { constructor(m: string) { super(m); this.name = 'PresetValidationError'; } }
export class PresetLimitError extends Error { constructor() { super(`You have reached the limit of ${MAX_PRESETS} saved presets. Delete a preset before saving another.`); this.name = 'PresetLimitError'; } }
export class PresetStaleError extends Error { constructor() { super('This preset changed. Reload it before saving.'); this.name = 'PresetStaleError'; } }
export class PresetMissingError extends Error { constructor() { super('This preset is no longer available.'); this.name = 'PresetMissingError'; } }
export class WiltglassDataError extends Error { constructor(m: string) { super(m); this.name = 'WiltglassDataError'; } }

const CONTROL = /[\u0000-\u001F\u007F]/;
const ISO_UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,6})?Z$/;
const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;
/** Same documented key as the library: NFC + toLowerCase (not full Unicode casefold). */
export const nameKey = (s: string) => s.normalize('NFC').toLowerCase();

export function cleanName(raw: unknown): string {
  if (typeof raw !== 'string') throw new PresetValidationError('Enter a preset name.');
  const t = raw.normalize('NFC').trim();
  if (!t) throw new PresetValidationError('Enter a preset name.');
  if (CONTROL.test(t) || LONE_SURROGATE.test(t)) throw new PresetValidationError('This name contains unsupported characters. Edit the name and try again.');
  if ([...t].length > MAX_NAME_CHARS || new TextEncoder().encode(t).length > MAX_NAME_BYTES) throw new PresetValidationError(`Use ${MAX_NAME_CHARS} characters or fewer for the preset name.`);
  return t;
}

/** Fixed key order, so equal settings always serialize identically. */
export function canonicalSettings(s: InstrumentSettings): string {
  const v = validateSettings(s);
  return JSON.stringify({ bpm: v.bpm, beatsPerBar: v.beatsPerBar, rhythm: v.rhythm, tone: v.tone, accentTone: v.accentTone, accentLevel: v.accentLevel, volume: v.volume, traceOrientation: v.traceOrientation });
}

type Row = { id: string; name: string; settings: string; created_at: string; updated_at: string; revision: number };

function fromRow(r: Row): Preset {
  let settings: InstrumentSettings;
  // Presets saved before C16-H have no accent fields; they keep the accent they always had.
  try { settings = validateSettings(withAccentDefaults(JSON.parse(r.settings))); } catch { throw new WiltglassDataError('This preset contains settings Everwilt cannot use. Your instrument settings have not changed.'); }
  return { id: r.id, name: r.name, settings, createdAt: r.created_at, updatedAt: r.updated_at, revision: r.revision };
}

/** Name ascending (by key), then id. */
export async function listPresets(db: SqlDatabase): Promise<Preset[]> {
  const rows = await db.getAll<Row>('SELECT id, name, settings, created_at, updated_at, revision FROM wiltglass_presets ORDER BY name_key, id LIMIT ?', MAX_PRESETS + 1);
  return rows.map(fromRow);
}

export async function getPreset(db: SqlDatabase, id: string): Promise<Preset | null> {
  const r = await db.getFirst<Row>('SELECT id, name, settings, created_at, updated_at, revision FROM wiltglass_presets WHERE id = ?', id);
  return r ? fromRow(r) : null;
}

async function assertNameFree(tx: SqlDatabase, key: string, exceptId: string | null): Promise<void> {
  const clash = await tx.getFirst<{ id: string }>('SELECT id FROM wiltglass_presets WHERE name_key = ?', key);
  if (clash && clash.id !== exceptId) throw new PresetValidationError('A preset with this name already exists.');
}

export async function createPreset(db: SqlDatabase, name: unknown, settings: InstrumentSettings, opts: { id: string; now: string }): Promise<Preset> {
  const n = cleanName(name);
  const json = canonicalSettings(settings);
  await db.transaction(async tx => {
    const c = await tx.getFirst<{ n: number }>('SELECT count(*) AS n FROM wiltglass_presets');
    if ((c?.n ?? 0) >= MAX_PRESETS) throw new PresetLimitError();
    await assertNameFree(tx, nameKey(n), null);
    await tx.run('INSERT INTO wiltglass_presets (id, name, name_key, settings, created_at, updated_at, revision) VALUES (?, ?, ?, ?, ?, ?, 1)', opts.id, n, nameKey(n), json, opts.now, opts.now);
    await assertWithinBudget(tx);
  });
  return (await getPreset(db, opts.id))!;
}

async function current(tx: SqlDatabase, id: string, rev: number): Promise<Row> {
  const r = await tx.getFirst<Row>('SELECT id, name, settings, created_at, updated_at, revision FROM wiltglass_presets WHERE id = ?', id);
  if (!r) throw new PresetMissingError();
  if (r.revision !== rev) throw new PresetStaleError();
  return r;
}

/** Name only. A no-op rename changes nothing. */
export async function renamePreset(db: SqlDatabase, id: string, rev: number, name: unknown, now: string): Promise<Preset> {
  const n = cleanName(name);
  await db.transaction(async tx => {
    const r = await current(tx, id, rev);
    if (r.name === n) return;
    await assertNameFree(tx, nameKey(n), id);
    await tx.run('UPDATE wiltglass_presets SET name = ?, name_key = ?, updated_at = ?, revision = revision + 1 WHERE id = ? AND revision = ?', n, nameKey(n), now, id, rev);
    await assertWithinBudget(tx);
  });
  return (await getPreset(db, id))!;
}

/** Explicit overwrite. Returns false if the preset already matched (nothing written). */
export async function updatePresetSettings(db: SqlDatabase, id: string, rev: number, settings: InstrumentSettings, now: string): Promise<boolean> {
  const json = canonicalSettings(settings);
  let changed = false;
  await db.transaction(async tx => {
    const r = await current(tx, id, rev);
    if (r.settings === json || canonicalSettings(fromRow(r).settings) === json) return;
    await tx.run('UPDATE wiltglass_presets SET settings = ?, updated_at = ?, revision = revision + 1 WHERE id = ? AND revision = ?', json, now, id, rev);
    await assertWithinBudget(tx);
    changed = true;
  });
  return changed;
}

export async function deletePreset(db: SqlDatabase, id: string, rev: number): Promise<void> {
  await db.transaction(async tx => {
    await current(tx, id, rev);
    await tx.run('DELETE FROM wiltglass_presets WHERE id = ? AND revision = ?', id, rev);
  });
}

// ---- backup -----------------------------------------------------------------

/** Last-used settings for export: exactly what the screen would load; unusable values are left out (null). */
async function exportSettings(tx: SqlDatabase): Promise<InstrumentSettings | null> {
  const raw = await getMeta(tx, SETTINGS_KEY);
  if (raw === null) return null;
  try { return workingSettingsOrNull(JSON.parse(raw)); } catch { return null; }
}

export async function exportWiltglass(tx: SqlDatabase): Promise<WiltglassExport> {
  const rows = await tx.getAll<Row>('SELECT id, name, settings, created_at, updated_at, revision FROM wiltglass_presets ORDER BY id LIMIT ?', MAX_PRESETS + 1);
  if (rows.length > MAX_PRESETS) throw new WiltglassDataError('Too many presets');
  return {
    settings: await exportSettings(tx),
    presets: rows.map(r => { const p = fromRow(r); return { id: p.id, name: p.name, settings: p.settings, created_at: p.createdAt, updated_at: p.updatedAt, revision: p.revision }; }),
  };
}

const PRESET_KEYS = ['id', 'name', 'settings', 'created_at', 'updated_at', 'revision'] as const;

/**
 * Strict: exact keys, canonical values, no coercion (C9 §7). Records v8 (C16-H) settings carry the
 * accent fields; older backups carry exactly the earlier six, which gain the accent they always had.
 */
export function validateWiltglassExport(raw: unknown, recordVersion: number): WiltglassExport {
  const strictSettings = (v: unknown) => strictSettingsFor(v, recordVersion >= 8 ? SETTINGS_FIELDS : LEGACY_SETTINGS_FIELDS);
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new WiltglassDataError('Missing Wiltglass data');
  const o = raw as Record<string, unknown>;
  if (Object.keys(o).length !== 2 || !('settings' in o) || !Array.isArray(o.presets)) throw new WiltglassDataError('Unexpected Wiltglass fields');
  const settings = o.settings === null ? null : strictSettings(o.settings);
  if (o.presets.length > MAX_PRESETS) throw new WiltglassDataError('Too many presets');
  const ids = new Set<string>();
  const keys = new Set<string>();
  const presets: PresetRow[] = [];
  for (const p of o.presets as unknown[]) {
    if (!p || typeof p !== 'object' || Array.isArray(p)) throw new WiltglassDataError('Invalid preset');
    const r = p as Record<string, unknown>;
    if (Object.keys(r).length !== PRESET_KEYS.length || !PRESET_KEYS.every(k => k in r)) throw new WiltglassDataError('Preset has unexpected fields');
    if (typeof r.id !== 'string' || !r.id || r.id.length > 100 || /[\u0000-\u001F\u007F\s]/.test(r.id) || LONE_SURROGATE.test(r.id) || ids.has(r.id)) throw new WiltglassDataError('Duplicate or invalid preset id');
    let name: string;
    try { name = cleanName(r.name); } catch { throw new WiltglassDataError('Invalid preset name'); }
    if (name !== r.name) throw new WiltglassDataError('Preset name is not canonical');
    if (keys.has(nameKey(name))) throw new WiltglassDataError('Duplicate preset name');
    // Canonical UTC ISO timestamps only, and never updated before created (G13 #4).
    for (const k of ['created_at', 'updated_at'] as const) if (typeof r[k] !== 'string' || !ISO_UTC.test(r[k] as string) || Number.isNaN(Date.parse(r[k] as string))) throw new WiltglassDataError('Invalid preset timestamp');
    if (Date.parse(r.updated_at as string) < Date.parse(r.created_at as string)) throw new WiltglassDataError('Preset updated before it was created');
    if (!Number.isInteger(r.revision) || (r.revision as number) < 1 || (r.revision as number) > 1_000_000) throw new WiltglassDataError('Invalid preset revision');
    ids.add(r.id); keys.add(nameKey(name));
    presets.push({ id: r.id, name, settings: strictSettings(r.settings), created_at: r.created_at as string, updated_at: r.updated_at as string, revision: r.revision as number });
  }
  return { settings, presets };
}

function strictSettingsFor(v: unknown, fields: readonly string[]): InstrumentSettings {
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new WiltglassDataError('Invalid instrument settings');
  const keys = Object.keys(v);
  if (keys.length !== fields.length || !fields.every(k => keys.includes(k))) throw new WiltglassDataError('Instrument settings have unexpected fields');
  try { return validateSettings(withAccentDefaults(v)); } catch { throw new WiltglassDataError('Invalid instrument settings'); }
}

/** Replaces presets and last-used settings inside the caller's restore transaction. Null settings → app defaults. */
export async function replaceWiltglass(tx: SqlDatabase, w: WiltglassExport): Promise<void> {
  await tx.run('DELETE FROM wiltglass_presets');
  for (const p of w.presets) {
    await tx.run('INSERT INTO wiltglass_presets (id, name, name_key, settings, created_at, updated_at, revision) VALUES (?, ?, ?, ?, ?, ?, ?)',
      p.id, p.name, nameKey(p.name), canonicalSettings(p.settings), p.created_at, p.updated_at, p.revision);
  }
  if (w.settings) await setMeta(tx, SETTINGS_KEY, canonicalSettings(w.settings));
  else await tx.run('DELETE FROM app_meta WHERE key = ?', SETTINGS_KEY);
}

export { DEFAULT_SETTINGS };
