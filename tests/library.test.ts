import { test } from 'node:test';
import assert from 'node:assert/strict';
import { migrate } from '../src/schema.ts';
import {
  countEntries, createEntry, createTag, deleteEntry, deleteTag, exportLibrary, fold, getEntry, LIMITS, LibraryDataError, LibraryLimitError,
  LibraryStaleError, LibraryValidationError, listTags, renameTag, replaceLibrary, searchEntries, updateEntry, urlHost, validateLibraryExport, validateUrl,
} from '../src/library/store.ts';
import { openTestDatabase } from './support/nodeSqlite.ts';

let n = 0;
const id = () => `e-${String(++n).padStart(5, '0')}`;
const T = (i: number) => `2026-12-18T0${i}:00:00.000Z`;
async function fresh() { const db = openTestDatabase(); await migrate(db); return db; }

test('fold key: NFC then toLowerCase (documented; engine Unicode tables)', () => {
  assert.equal(fold('Ga\u0301rden'), fold('G\u00e1rden'.toUpperCase()));
  assert.notEqual(fold('café'), fold('cafe'));
});

test('LIB01/LIB21 fresh library is empty (not an error)', async () => {
  const db = await fresh();
  assert.equal(await countEntries(db), 0);
  assert.deepEqual((await searchEntries(db, {})).entries, []);
  assert.deepEqual(await listTags(db), []);
});

test('LIB02/LIB03 create and edit keep id/createdAt; no-op save does not bump revision', async () => {
  const db = await fresh();
  const t = await createTag(db, 'Garden', 'tag-1');
  const e = await createEntry(db, { title: '  Soil notes ', summary: 'pH and lime', notes: 'Line 1\n  Line 2  ', sourceLabel: 'Extension office', sourceUrl: 'https://example.org/soil?x=1', tagIds: [t.id] }, { id: id(), now: T(1) });
  assert.equal(e.title, 'Soil notes');
  assert.equal(e.notes, 'Line 1\n  Line 2  ');
  const same = await updateEntry(db, e.id, 1, { title: 'Soil notes', summary: 'pH and lime', notes: 'Line 1\n  Line 2  ', sourceLabel: 'Extension office', sourceUrl: 'https://example.org/soil?x=1', tagIds: [t.id] }, { now: T(2) });
  assert.equal(same.revision, 1);
  assert.equal(same.updatedAt, T(1));
  const changed = await updateEntry(db, e.id, 1, { title: 'Soil notes (2027)', tagIds: [] }, { now: T(3) });
  assert.equal(changed.id, e.id);
  assert.equal(changed.createdAt, T(1));
  assert.equal(changed.revision, 2);
  assert.deepEqual(changed.tagIds, []);
});

test('LIB04 duplicate titles and equal timestamps are both kept and ordered deterministically', async () => {
  const db = await fresh();
  const a = await createEntry(db, { title: 'Same', tagIds: [] }, { id: 'b-entry', now: T(1) });
  const b = await createEntry(db, { title: 'Same', tagIds: [] }, { id: 'a-entry', now: T(1) });
  assert.deepEqual((await searchEntries(db, {})).entries.map(e => e.id), [b.id, a.id]);
});

test('LIB05/LIB22 invalid fields and limits are refused before mutation', async () => {
  const db = await fresh();
  const bad = [
    { title: '   ', tagIds: [] }, { title: 'x'.repeat(201), tagIds: [] }, { title: 'a\u0007b', tagIds: [] }, { title: 'two\nlines', tagIds: [] },
    { title: 'ok', summary: 'x'.repeat(501), tagIds: [] }, { title: 'ok', notes: 'x'.repeat(20_001), tagIds: [] },
    { title: 'ok', tagIds: Array.from({ length: 21 }, (_, i) => `t${i}`) },
  ];
  for (const b of bad) await assert.rejects(createEntry(db, b, { id: id(), now: T(1) }), (e: unknown) => e instanceof LibraryValidationError || e instanceof LibraryLimitError, JSON.stringify(b).slice(0, 50));
  await assert.rejects(createEntry(db, { title: 'ok', tagIds: ['missing-tag'] }, { id: id(), now: T(1) }), LibraryValidationError);
  // exact boundaries accepted
  await createEntry(db, { title: '𝄞'.repeat(200), summary: 'é'.repeat(500), tagIds: [] }, { id: id(), now: T(1) });
  // 64 KiB combined UTF-8 cap (multibyte counted as bytes)
  await assert.rejects(createEntry(db, { title: 'big', notes: '𝄞'.repeat(20_000), summary: 'x', tagIds: [] }, { id: id(), now: T(1) }), LibraryLimitError);
  assert.equal(await countEntries(db), 1);
});

test('LIB08/LIB09 tag names: collisions refused, case-only rename keeps id', async () => {
  const db = await fresh();
  const g = await createTag(db, 'Garden', 't1');
  for (const clash of ['garden', ' GARDEN ', 'Garden']) await assert.rejects(createTag(db, clash, 'tx'), /already exists/);
  await createTag(db, 'Ca\u0301fe', 't2');
  await assert.rejects(createTag(db, 'C\u00e1fe', 't3'), /already exists/); // canonical equivalents collide
  await renameTag(db, g.id, 'GARDEN');
  assert.deepEqual((await listTags(db)).map(t => [t.id, t.label]), [['t2', 'Cáfe'], ['t1', 'GARDEN']]);
  await assert.rejects(renameTag(db, g.id, 'cáfe'), /already exists/);
});

test('LIB10/LIB18 deleting a tag keeps entries; deleting an entry keeps shared tags', async () => {
  const db = await fresh();
  const t = await createTag(db, 'Shared', 't1');
  const a = await createEntry(db, { title: 'A', tagIds: [t.id] }, { id: id(), now: T(1) });
  const b = await createEntry(db, { title: 'B', tagIds: [t.id] }, { id: id(), now: T(1) });
  assert.equal((await listTags(db))[0].count, 2);
  await deleteEntry(db, a.id, 1);
  assert.equal((await listTags(db))[0].count, 1);
  await deleteTag(db, t.id);
  assert.deepEqual((await getEntry(db, b.id))?.tagIds, []);
  assert.equal(await countEntries(db), 1);
  assert.equal((await searchEntries(db, { text: 'shared' })).entries.length, 0); // search key refreshed
});

test('LIB11-LIB14 literal, case-insensitive AND search across fields and tags; tag filter AND', async () => {
  const db = await fresh();
  const herb = await createTag(db, 'Herbs', 'th');
  const shade = await createTag(db, 'Shade', 'ts');
  await createEntry(db, { title: 'Mountain mint', notes: 'Spreads fast', tagIds: [herb.id, shade.id] }, { id: 'm', now: T(1) });
  await createEntry(db, { title: 'Basil', summary: 'Needs sun', tagIds: [herb.id] }, { id: 'b', now: T(2) });
  await createEntry(db, { title: '50%_off \\ "quotes" café', tagIds: [] }, { id: 'q', now: T(3) });
  const ids = async (q: Parameters<typeof searchEntries>[1]) => (await searchEntries(db, q)).entries.map(e => e.id).sort();
  assert.deepEqual(await ids({ text: 'MINT' }), ['m']);
  assert.deepEqual(await ids({ text: 'herbs' }), ['b', 'm']);          // tag names searchable
  assert.deepEqual(await ids({ text: 'herbs spreads' }), ['m']);        // AND across terms
  assert.deepEqual(await ids({ text: '%' }), ['q']);                    // literal, not a wildcard
  assert.deepEqual(await ids({ text: '_' }), ['q']);
  assert.deepEqual(await ids({ text: '\\ "quotes"' }), ['q']);
  assert.deepEqual(await ids({ text: 'cafe\u0301' }), ['q']);           // canonical equivalent
  assert.deepEqual(await ids({ text: 'cafe' }), []);                    // accent-sensitive
  assert.deepEqual(await ids({ text: "'; DROP TABLE library_entries; --" }), []);
  assert.equal(await countEntries(db), 3);
  assert.deepEqual(await ids({ tagIds: [herb.id, shade.id] }), ['m']);  // all selected tags
  assert.deepEqual(await ids({ text: '   ' }), ['b', 'm', 'q']);
  await assert.rejects(searchEntries(db, { text: 'x'.repeat(201) }), LibraryValidationError);
});

test('LIB16 paging is stable across ties and sorts', async () => {
  const db = await fresh();
  for (let i = 0; i < 120; i++) await createEntry(db, { title: `T${i % 7}`, tagIds: [] }, { id: `p${String(i).padStart(3, '0')}`, now: T(i % 3) });
  for (const sort of ['updated', 'added', 'title-asc', 'title-desc'] as const) {
    const seen: string[] = [];
    let after = null;
    do {
      const pg = await searchEntries(db, { sort, after });
      seen.push(...pg.entries.map(e => e.id));
      after = pg.next;
    } while (after);
    assert.equal(seen.length, 120, sort);
    assert.equal(new Set(seen).size, 120, sort);
  }
});

test('LIB17 URL validation: http(s) only, no credentials or control chars; host shown', () => {
  for (const ok of ['https://example.org', 'http://sub.example.co.uk/a?b=c#d', 'https://[2001:db8::1]/x', 'https://example.org:8443/x']) assert.equal(validateUrl(ok), ok);
  for (const bad of ['javascript:alert(1)', 'file:///etc/passwd', 'content://x', 'intent://x', 'https://user:pw@example.org', 'https://exa mple.org', 'https://example.org/\u0000', 'ftp://example.org', 'https://nodot', 'example.org', 'https://example.org:99999', 'https://example.org:0', 'https:///path', 'https://']) {
    assert.throws(() => validateUrl(bad), LibraryValidationError, bad);
  }
  assert.equal(urlHost('https://example.org:8443/x'), 'example.org');
  assert.equal(urlHost('https://[2001:db8::1]/x'), '2001:db8::1');
});

test('LIB20 stale edit/delete rejected', async () => {
  const db = await fresh();
  const e = await createEntry(db, { title: 'A', tagIds: [] }, { id: id(), now: T(1) });
  await updateEntry(db, e.id, 1, { title: 'B', tagIds: [] }, { now: T(2) });
  await assert.rejects(updateEntry(db, e.id, 1, { title: 'C', tagIds: [] }, { now: T(3) }), LibraryStaleError);
  await assert.rejects(deleteEntry(db, e.id, 1), LibraryStaleError);
});

test('LIB25/LIB27 export validates and replaces exactly; invalid exports refused', async () => {
  const src = await fresh();
  const t = await createTag(src, 'Notes', 't1');
  await createEntry(src, { title: 'One', notes: 'x', tagIds: [t.id] }, { id: 'one', now: T(1) });
  await createEntry(src, { title: 'Two', tagIds: [] }, { id: 'two', now: T(2) });
  const exp = validateLibraryExport(JSON.parse(JSON.stringify(await exportLibrary(src))));
  const dst = await fresh();
  await createEntry(dst, { title: 'Old', tagIds: [] }, { id: 'old', now: T(1) });
  await dst.transaction(tx => replaceLibrary(tx, exp));
  assert.deepEqual(await exportLibrary(dst), await exportLibrary(src));
  assert.deepEqual((await searchEntries(dst, { text: 'notes' })).entries.map(e => e.id), ['one']); // derived keys rebuilt
  const base = await exportLibrary(src);
  const bad = [
    { ...base, entries: [...base.entries, base.entries[0]] },
    { ...base, links: [{ entry_id: 'ghost', tag_id: 't1' }] },
    { ...base, tags: [...base.tags, { id: 't9', label: 'NOTES' }] },
    { ...base, entries: [{ ...base.entries[0], source_url: 'javascript:x' }] },
    { ...base, entries: [{ ...base.entries[0], extra: 1 }] },
    { ...base, entries: [{ ...base.entries[0], revision: 0 }] },
  ];
  for (const b of bad) assert.throws(() => validateLibraryExport(JSON.parse(JSON.stringify(b))), LibraryDataError);
});

test('limit: tag count capped', async () => {
  assert.equal(LIMITS.tags, 500);
});
