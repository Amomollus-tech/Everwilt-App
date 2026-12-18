import { assertWithinBudget } from '../budget.ts';
import type { SqlDatabase } from '../db.ts';

/**
 * Library (C5): neutral reference entries with tags. Plain text only.
 * Fold key = NFC + String.prototype.toLowerCase (Unicode default case mapping of
 * the JS engine). Documented in tests; used for tag uniqueness, title sort and search.
 */

export const LIMITS = {
  entries: 5_000,
  tags: 500,
  tagsPerEntry: 20,
  entryBytes: 64 * 1024,
  title: 200,
  summary: 500,
  notes: 20_000,
  sourceLabel: 200,
  urlBytes: 2_048,
  tagLabel: 40,
  queryChars: 200,
  page: 50,
} as const;

export type EntryInput = { title: string; summary?: string | null; notes?: string | null; sourceLabel?: string | null; sourceUrl?: string | null; tagIds: string[] };
export type Entry = { id: string; title: string; summary: string | null; notes: string | null; sourceLabel: string | null; sourceUrl: string | null; createdAt: string; updatedAt: string; revision: number; tagIds: string[] };
export type Tag = { id: string; label: string; count: number };
export type SortKey = 'updated' | 'added' | 'title-asc' | 'title-desc';

export class LibraryValidationError extends Error {
  readonly field: string;
  constructor(field: string, message: string) { super(message); this.name = 'LibraryValidationError'; this.field = field; }
}
export class LibraryStaleError extends Error {
  constructor() { super('This entry changed while you were editing. Your draft is still here.'); this.name = 'LibraryStaleError'; }
}
export class LibraryLimitError extends Error {
  constructor(msg: string) { super(msg); this.name = 'LibraryLimitError'; }
}
export class LibraryDataError extends Error {
  constructor(msg: string) { super(msg); this.name = 'LibraryDataError'; }
}

/** Case-fold for search and tag uniqueness: NFC then toLowerCase.
 *  Intentional difference from full Unicode casefold (finding 11): Straße ≠ STRASSE.
 *  No extra dependency; documented so callers do not expect ß/SS equivalence. */
export const fold = (s: string) => s.normalize('NFC').toLowerCase();
const cp = (s: string) => [...s].length;
const bytes = (s: string) => new TextEncoder().encode(s).length;
const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/;
/** Half of a UTF-16 pair on its own can't be stored or backed up faithfully. */
const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;

function text(v: unknown, field: string, max: number, opts: { required?: boolean; multiline?: boolean } = {}): string | null {
  if (v === undefined || v === null) { if (opts.required) throw new LibraryValidationError(field, 'Required'); return null; }
  if (typeof v !== 'string') throw new LibraryValidationError(field, 'Must be text');
  const n = v.normalize('NFC');
  const t = opts.multiline ? n.replace(/^\s+$/, '') : n.trim();
  if (!t) { if (opts.required) throw new LibraryValidationError(field, field === 'title' ? `Enter a title (1–${max} characters).` : 'Required'); return null; }
  if (CONTROL.test(t) || LONE_SURROGATE.test(t) || (!opts.multiline && /[\r\n]/.test(t))) throw new LibraryValidationError(field, 'Contains characters that are not allowed');
  if (cp(t) > max) throw new LibraryValidationError(field, field === 'title' ? `Enter a title (1–${max} characters).` : `Use at most ${max} characters`);
  return opts.multiline ? n : t;
}

/** Absolute http(s) URL; no credentials, no control characters. Never fetched.
 *  Finding 11: port must be 1–65535, host must be non-empty, IPv6 must be in brackets. */
export function validateUrl(v: unknown): string | null {
  const s = text(v, 'sourceUrl', 2_048);
  if (s === null) return null;
  const bad = () => new LibraryValidationError('sourceUrl', 'Enter a valid http or https address, or leave this field blank.');
  if (bytes(s) > LIMITS.urlBytes || /\s/.test(s)) throw bad();
  let parsed: URL;
  try { parsed = new URL(s); } catch { throw bad(); }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') throw bad();
  if (parsed.username || parsed.password) throw bad();
  if (!parsed.hostname) throw bad();
  // Reject empty host or bare colon port. URL parser already rejects most of these.
  if (parsed.host === '' || parsed.hostname === '') throw bad();
  if (parsed.port) {
    const port = Number(parsed.port);
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw bad();
  }
  const host = parsed.hostname.toLowerCase();
  const isIpv6 = host.includes(':') || (parsed.hostname.startsWith('[') && parsed.hostname.endsWith(']'));
  if (!isIpv6 && !host.includes('.') && host !== 'localhost') throw bad();
  return s;
}

/** Display host: strips brackets from IPv6, drops the port. */
export function urlHost(url: string): string {
  try {
    const u = new URL(url);
    return u.hostname.replace(/^\[|\]$/g, '');
  } catch {
    return '';
  }
}

export function validateEntry(input: EntryInput): Required<Omit<EntryInput, 'tagIds'>> & { tagIds: string[] } {
  const title = text(input.title, 'title', LIMITS.title, { required: true })!;
  const summary = text(input.summary, 'summary', LIMITS.summary);
  const notes = text(input.notes, 'notes', LIMITS.notes, { multiline: true });
  const sourceLabel = text(input.sourceLabel, 'sourceLabel', LIMITS.sourceLabel);
  const sourceUrl = validateUrl(input.sourceUrl);
  if (!Array.isArray(input.tagIds) || input.tagIds.some(t => typeof t !== 'string')) throw new LibraryValidationError('tags', 'Invalid tags');
  const tagIds = [...new Set(input.tagIds)];
  if (tagIds.length > LIMITS.tagsPerEntry) throw new LibraryLimitError(`An entry can have at most ${LIMITS.tagsPerEntry} tags.`);
  const total = [title, summary, notes, sourceLabel, sourceUrl].reduce((n, f) => n + (f ? bytes(f) : 0), 0);
  if (total > LIMITS.entryBytes) throw new LibraryLimitError(`This entry exceeds the supported limit: ${LIMITS.entryBytes / 1024} KiB of text. Shorten it and try again.`);
  return { title, summary, notes, sourceLabel, sourceUrl, tagIds };
}

export function validateTagLabel(v: unknown): { label: string; key: string } {
  const label = text(v, 'tag', LIMITS.tagLabel, { required: true })!;
  return { label, key: fold(label) };
}

type EntryRow = { id: string; title: string; summary: string | null; notes: string | null; source_label: string | null; source_url: string | null; created_at: string; updated_at: string; revision: number };

async function searchKeyFor(tx: SqlDatabase, e: { title: string; summary: string | null; notes: string | null; sourceLabel: string | null; sourceUrl: string | null }, tagIds: string[]): Promise<string> {
  const labels: string[] = [];
  for (const t of tagIds) {
    const r = await tx.getFirst<{ label: string }>('SELECT label FROM library_tags WHERE id = ?', t);
    if (!r) throw new LibraryValidationError('tags', 'A selected tag no longer exists');
    labels.push(r.label);
  }
  return fold([e.title, e.summary, e.notes, e.sourceLabel, e.sourceUrl, ...labels].filter(Boolean).join('\u0001'));
}

async function setLinks(tx: SqlDatabase, entryId: string, tagIds: string[]) {
  await tx.run('DELETE FROM library_entry_tags WHERE entry_id = ?', entryId);
  for (const t of tagIds) await tx.run('INSERT INTO library_entry_tags (entry_id, tag_id) VALUES (?, ?)', entryId, t);
}

async function tagsOf(db: SqlDatabase, id: string): Promise<string[]> {
  return (await db.getAll<{ tag_id: string }>('SELECT tag_id FROM library_entry_tags WHERE entry_id = ? ORDER BY tag_id LIMIT ?', id, LIMITS.tagsPerEntry + 1)).map(r => r.tag_id);
}

function fromRow(r: EntryRow, tagIds: string[]): Entry {
  return { id: r.id, title: r.title, summary: r.summary, notes: r.notes, sourceLabel: r.source_label, sourceUrl: r.source_url, createdAt: r.created_at, updatedAt: r.updated_at, revision: r.revision, tagIds };
}

export async function getEntry(db: SqlDatabase, id: string): Promise<Entry | null> {
  const r = await db.getFirst<EntryRow>('SELECT id, title, summary, notes, source_label, source_url, created_at, updated_at, revision FROM library_entries WHERE id = ?', id);
  return r ? fromRow(r, await tagsOf(db, id)) : null;
}

export async function createEntry(db: SqlDatabase, input: EntryInput, opts: { id: string; now: string }): Promise<Entry> {
  const e = validateEntry(input);
  await db.transaction(async tx => {
    const n = await tx.getFirst<{ n: number }>('SELECT count(*) AS n FROM library_entries');
    if ((n?.n ?? 0) >= LIMITS.entries) throw new LibraryLimitError('The library has reached its storage limit. Shorten or remove entries before adding more.');
    const key = await searchKeyFor(tx, e, e.tagIds);
    await tx.run(
      'INSERT INTO library_entries (id, title, title_key, summary, notes, source_label, source_url, created_at, updated_at, revision, search_key) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)',
      opts.id, e.title, fold(e.title), e.summary, e.notes, e.sourceLabel, e.sourceUrl, opts.now, opts.now, key,
    );
    await setLinks(tx, opts.id, e.tagIds);
    await assertWithinBudget(tx);
  });
  return (await getEntry(db, opts.id))!;
}

/** No-op saves don't bump revision or updatedAt. */
export async function updateEntry(db: SqlDatabase, id: string, expectedRevision: number, input: EntryInput, opts: { now: string }): Promise<Entry> {
  const e = validateEntry(input);
  await db.transaction(async tx => {
    const cur = await tx.getFirst<EntryRow>('SELECT * FROM library_entries WHERE id = ?', id);
    if (!cur || cur.revision !== expectedRevision) throw new LibraryStaleError();
    const curTags = await tagsOf(tx, id);
    const same = cur.title === e.title && cur.summary === e.summary && cur.notes === e.notes && cur.source_label === e.sourceLabel && cur.source_url === e.sourceUrl
      && JSON.stringify(curTags) === JSON.stringify([...e.tagIds].sort());
    if (same) return;
    const key = await searchKeyFor(tx, e, e.tagIds);
    await tx.run(
      'UPDATE library_entries SET title = ?, title_key = ?, summary = ?, notes = ?, source_label = ?, source_url = ?, updated_at = ?, revision = revision + 1, search_key = ? WHERE id = ? AND revision = ?',
      e.title, fold(e.title), e.summary, e.notes, e.sourceLabel, e.sourceUrl, opts.now, key, id, expectedRevision,
    );
    await setLinks(tx, id, e.tagIds);
    await assertWithinBudget(tx);
  });
  return (await getEntry(db, id))!;
}

export async function deleteEntry(db: SqlDatabase, id: string, expectedRevision: number): Promise<void> {
  await db.transaction(async tx => {
    const cur = await tx.getFirst<{ revision: number }>('SELECT revision FROM library_entries WHERE id = ?', id);
    if (!cur || cur.revision !== expectedRevision) throw new LibraryStaleError();
    await tx.run('DELETE FROM library_entry_tags WHERE entry_id = ?', id);
    await tx.run('DELETE FROM library_entries WHERE id = ?', id);
  });
}

export async function listTags(db: SqlDatabase): Promise<Tag[]> {
  const rows = await db.getAll<{ id: string; label: string; n: number }>(
    'SELECT t.id, t.label, (SELECT count(*) FROM library_entry_tags l WHERE l.tag_id = t.id) AS n FROM library_tags t ORDER BY t.name_key, t.id LIMIT ?', LIMITS.tags + 1);
  return rows.map(r => ({ id: r.id, label: r.label, count: r.n }));
}

export async function createTag(db: SqlDatabase, label: string, id: string): Promise<Tag> {
  const t = validateTagLabel(label);
  await db.transaction(async tx => {
    const n = await tx.getFirst<{ n: number }>('SELECT count(*) AS n FROM library_tags');
    if ((n?.n ?? 0) >= LIMITS.tags) throw new LibraryLimitError(`The library can have at most ${LIMITS.tags} tags.`);
    if (await tx.getFirst('SELECT id FROM library_tags WHERE name_key = ?', t.key)) throw new LibraryValidationError('tag', 'A tag with this name already exists.');
    await tx.run('INSERT INTO library_tags (id, label, name_key) VALUES (?, ?, ?)', id, t.label, t.key);
    await assertWithinBudget(tx);
  });
  return { id, label: t.label, count: 0 };
}

async function refreshSearchKeysForTag(tx: SqlDatabase, tagId: string) {
  const ids = await tx.getAll<{ entry_id: string }>('SELECT entry_id FROM library_entry_tags WHERE tag_id = ? LIMIT ?', tagId, LIMITS.entries);
  for (const { entry_id } of ids) {
    const r = await tx.getFirst<EntryRow>('SELECT * FROM library_entries WHERE id = ?', entry_id);
    if (!r) continue;
    const tags = await tagsOf(tx, entry_id);
    const key = await searchKeyFor(tx, { title: r.title, summary: r.summary, notes: r.notes, sourceLabel: r.source_label, sourceUrl: r.source_url }, tags);
    await tx.run('UPDATE library_entries SET search_key = ? WHERE id = ?', key, entry_id);
  }
}

/** Case-only rename keeps the ID; collisions are refused, never merged. */
export async function renameTag(db: SqlDatabase, id: string, label: string): Promise<void> {
  const t = validateTagLabel(label);
  await db.transaction(async tx => {
    const clash = await tx.getFirst<{ id: string }>('SELECT id FROM library_tags WHERE name_key = ?', t.key);
    if (clash && clash.id !== id) throw new LibraryValidationError('tag', 'A tag with this name already exists.');
    await tx.run('UPDATE library_tags SET label = ?, name_key = ? WHERE id = ?', t.label, t.key, id);
    await refreshSearchKeysForTag(tx, id);
    await assertWithinBudget(tx);
  });
}

/** Removes the tag and its links only; entries stay. */
export async function deleteTag(db: SqlDatabase, id: string): Promise<void> {
  await db.transaction(async tx => {
    const ids = await tx.getAll<{ entry_id: string }>('SELECT entry_id FROM library_entry_tags WHERE tag_id = ? LIMIT ?', id, LIMITS.entries);
    await tx.run('DELETE FROM library_entry_tags WHERE tag_id = ?', id);
    await tx.run('DELETE FROM library_tags WHERE id = ?', id);
    for (const { entry_id } of ids) {
      const r = await tx.getFirst<EntryRow>('SELECT * FROM library_entries WHERE id = ?', entry_id);
      if (!r) continue;
      const key = await searchKeyFor(tx, { title: r.title, summary: r.summary, notes: r.notes, sourceLabel: r.source_label, sourceUrl: r.source_url }, await tagsOf(tx, entry_id));
      await tx.run('UPDATE library_entries SET search_key = ? WHERE id = ?', key, entry_id);
    }
  });
}

export type Cursor = { a: string; id: string } | null;
export type Page = { entries: (Entry & { tagLabels: string[] })[]; next: Cursor };

/** Literal, case-folded AND search across fields + tag names; AND across tags; stable keyset paging.
 *  The page and its tag labels are read inside one transaction (finding 10). */
export async function searchEntries(db: SqlDatabase, q: { text?: string; tagIds?: string[]; sort?: SortKey; after?: Cursor }): Promise<Page> {
  const raw = (q.text ?? '').trim();
  if (cp(raw) > LIMITS.queryChars || bytes(raw) > 800) throw new LibraryValidationError('query', `Search is limited to ${LIMITS.queryChars} characters`);
  const terms = raw ? fold(raw).split(/\s+/) : [];
  const where: string[] = [];
  const args: (string | number)[] = [];
  for (const t of terms) { where.push('instr(e.search_key, ?) > 0'); args.push(t); }
  for (const tag of [...new Set(q.tagIds ?? [])]) { where.push('EXISTS (SELECT 1 FROM library_entry_tags l WHERE l.entry_id = e.id AND l.tag_id = ?)'); args.push(tag); }
  const sort = q.sort ?? 'updated';
  const [col, dir] = { updated: ['e.updated_at', 'DESC'], added: ['e.created_at', 'DESC'], 'title-asc': ['e.title_key', 'ASC'], 'title-desc': ['e.title_key', 'DESC'] }[sort] as [string, 'ASC' | 'DESC'];
  if (q.after) {
    where.push(`(${col} ${dir === 'DESC' ? '<' : '>'} ? OR (${col} = ? AND e.id > ?))`);
    args.push(q.after.a, q.after.a, q.after.id);
  }
  let pageResult: Page = { entries: [], next: null };
  await db.transaction(async tx => {
  const rows = await tx.getAll<EntryRow & { sk: string }>(
    `SELECT e.id, e.title, e.summary, e.notes, e.source_label, e.source_url, e.created_at, e.updated_at, e.revision, ${col} AS sk
     FROM library_entries e ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
     ORDER BY ${col} ${dir}, e.id ASC LIMIT ?`,
    ...args, LIMITS.page + 1,
  );
  const page = rows.slice(0, LIMITS.page);
  const entries = [];
  for (const r of page) {
    const tagIds = await tagsOf(tx, r.id);
    const labels = await tx.getAll<{ label: string }>(`SELECT label FROM library_tags WHERE id IN (${tagIds.map(() => '?').join(',') || "''"}) ORDER BY name_key LIMIT ?`, ...tagIds, LIMITS.tagsPerEntry);
    entries.push({ ...fromRow(r, tagIds), tagLabels: labels.map(l => l.label) });
  }
  const last = page[page.length - 1];
  pageResult = { entries, next: rows.length > LIMITS.page && last ? { a: last.sk, id: last.id } : null };
  });
  return pageResult;
}

export async function countEntries(db: SqlDatabase): Promise<number> {
  return (await db.getFirst<{ n: number }>('SELECT count(*) AS n FROM library_entries'))?.n ?? 0;
}

/** Authoritative data for backups (derived keys excluded). Deterministic order. */
export async function exportLibrary(db: SqlDatabase) {
  return {
    entries: await db.getAll<EntryRow>('SELECT id, title, summary, notes, source_label, source_url, created_at, updated_at, revision FROM library_entries ORDER BY id LIMIT ?', LIMITS.entries + 1),
    tags: await db.getAll<{ id: string; label: string }>('SELECT id, label FROM library_tags ORDER BY id LIMIT ?', LIMITS.tags + 1),
    links: await db.getAll<{ entry_id: string; tag_id: string }>('SELECT entry_id, tag_id FROM library_entry_tags ORDER BY entry_id, tag_id LIMIT ?', LIMITS.entries * LIMITS.tagsPerEntry + 1),
  };
}

export type LibraryExport = Awaited<ReturnType<typeof exportLibrary>>;

/** Validates a library export completely (used by restore); throws LibraryDataError. */
export function validateLibraryExport(x: unknown): LibraryExport {
  const fail = (m: string): never => { throw new LibraryDataError(m); };
  if (!x || typeof x !== 'object') fail('Missing library');
  const o = x as Record<string, unknown>;
  if (!Array.isArray(o.entries) || !Array.isArray(o.tags) || !Array.isArray(o.links)) fail('Missing library');
  const entries = o.entries as unknown[], tags = o.tags as unknown[], links = o.links as unknown[];
  if (entries.length > LIMITS.entries || tags.length > LIMITS.tags || links.length > LIMITS.entries * LIMITS.tagsPerEntry) fail('Library exceeds limits');
  const tagIds = new Set<string>(), tagKeys = new Set<string>();
  const outTags = tags.map(t => {
    const r = t as Record<string, unknown>;
    if (!r || Object.keys(r).length !== 2 || typeof r.id !== 'string' || !r.id || r.id.length > 100 || tagIds.has(r.id)) fail('Invalid tag');
    let v: { label: string; key: string };
    try { v = validateTagLabel(r.label); } catch { return fail('Invalid tag label'); }
    if (v.label !== r.label || tagKeys.has(v.key)) fail('Duplicate or unnormalized tag');
    tagIds.add(r.id as string); tagKeys.add(v.key);
    return { id: r.id as string, label: v.label };
  });
  const entryIds = new Set<string>();
  const outEntries = entries.map(e => {
    const r = e as Record<string, unknown>;
    const cols = ['id', 'title', 'summary', 'notes', 'source_label', 'source_url', 'created_at', 'updated_at', 'revision'];
    if (!r || Object.keys(r).length !== cols.length || !cols.every(c => c in r)) fail('Entry has unexpected fields');
    if (typeof r.id !== 'string' || !r.id || r.id.length > 100 || entryIds.has(r.id)) fail('Duplicate or invalid entry id');
    if (typeof r.created_at !== 'string' || typeof r.updated_at !== 'string' || Number.isNaN(Date.parse(r.created_at)) || Number.isNaN(Date.parse(r.updated_at))) fail('Invalid entry timestamps');
    if (!Number.isInteger(r.revision) || (r.revision as number) < 1) fail('Invalid entry revision');
    let v;
    try { v = validateEntry({ title: r.title as string, summary: r.summary as string | null, notes: r.notes as string | null, sourceLabel: r.source_label as string | null, sourceUrl: r.source_url as string | null, tagIds: [] }); }
    catch { return fail('Invalid entry'); }
    if (v.title !== r.title || v.summary !== r.summary || v.notes !== r.notes || v.sourceLabel !== r.source_label || v.sourceUrl !== r.source_url) fail('Entry is not in stored form');
    entryIds.add(r.id as string);
    return r as unknown as EntryRow;
  });
  const linkSet = new Set<string>(), perEntry = new Map<string, number>();
  const outLinks = links.map(l => {
    const r = l as Record<string, unknown>;
    if (!r || Object.keys(r).length !== 2 || typeof r.entry_id !== 'string' || typeof r.tag_id !== 'string') fail('Invalid tag link');
    if (!entryIds.has(r.entry_id as string) || !tagIds.has(r.tag_id as string)) fail('Tag link refers to a missing record');
    const k = `${r.entry_id}\u0000${r.tag_id}`;
    if (linkSet.has(k)) fail('Duplicate tag link');
    linkSet.add(k);
    const c = (perEntry.get(r.entry_id as string) ?? 0) + 1;
    if (c > LIMITS.tagsPerEntry) fail('Too many tags on one entry');
    perEntry.set(r.entry_id as string, c);
    return { entry_id: r.entry_id as string, tag_id: r.tag_id as string };
  });
  return { entries: outEntries, tags: outTags, links: outLinks };
}

/** Replaces the library inside an existing transaction (used by restore). Rebuilds derived keys. */
export async function replaceLibrary(tx: SqlDatabase, lib: LibraryExport): Promise<void> {
  await tx.run('DELETE FROM library_entry_tags');
  await tx.run('DELETE FROM library_entries');
  await tx.run('DELETE FROM library_tags');
  for (const t of lib.tags) await tx.run('INSERT INTO library_tags (id, label, name_key) VALUES (?, ?, ?)', t.id, t.label, fold(t.label));
  for (const e of lib.entries) {
    await tx.run(
      'INSERT INTO library_entries (id, title, title_key, summary, notes, source_label, source_url, created_at, updated_at, revision, search_key) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      e.id, e.title, fold(e.title), e.summary, e.notes, e.source_label, e.source_url, e.created_at, e.updated_at, e.revision, '',
    );
  }
  for (const l of lib.links) await tx.run('INSERT INTO library_entry_tags (entry_id, tag_id) VALUES (?, ?)', l.entry_id, l.tag_id);
  for (const e of lib.entries) {
    const tags = (await tx.getAll<{ tag_id: string }>('SELECT tag_id FROM library_entry_tags WHERE entry_id = ? ORDER BY tag_id LIMIT ?', e.id, LIMITS.tagsPerEntry)).map(r => r.tag_id);
    const key = await searchKeyFor(tx, { title: e.title, summary: e.summary, notes: e.notes, sourceLabel: e.source_label, sourceUrl: e.source_url }, tags);
    await tx.run('UPDATE library_entries SET search_key = ? WHERE id = ?', key, e.id);
  }
}
