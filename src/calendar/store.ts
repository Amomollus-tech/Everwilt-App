import { assertWithinBudget, MAX_CALENDAR_ROWS } from '../budget.ts';
import type { SqlDatabase } from '../db.ts';
import { expand, MAX_ALLDAY_SPAN, MAX_TIMED_MIN, validateRule, type Exception, type Rule, type Seed } from './recurrence.ts';
import {
  addDays, compareDates, formatDate, formatLocal, isSupportedZone, parseDate, parseLocal, resolveLocal, resolveWithFold,
  startOfDay, type CivilDate, type Fold,
} from './time.ts';

/** C3 calendar store. All writes are transactional; reads never "repair" data. */

export type EventInput =
  | { kind: 'timed'; title: string; notes?: string | null; location?: string | null; startLocal: string; tz: string; fold?: Fold; durationMin: number; rule?: Rule | null }
  | { kind: 'allday'; title: string; notes?: string | null; location?: string | null; startDate: string; spanDays: number; rule?: Rule | null };

export type EventRecord = EventInput & { id: string; createdAt: string; updatedAt: string; revision: number; seriesId: string | null; originalKey: string | null };

export type Occurrence = { eventId: string; title: string; key: string; start: number; end: number; allDay: boolean; date?: CivilDate; seriesId: string | null; recurring: boolean };

export class CalendarValidationError extends Error {
  readonly field: string;
  constructor(field: string, message: string) { super(message); this.name = 'CalendarValidationError'; this.field = field; }
}
/** Manual entry of a nonexistent local time (spring-forward gap). */
export class NonexistentTimeError extends CalendarValidationError {
  constructor(tz: string) { super('startLocal', `That time does not exist on this date in ${tz}. Choose another time.`); this.name = 'NonexistentTimeError'; }
}
/** Manual entry of a repeated local time (fall-back) without choosing which one. */
export class AmbiguousTimeError extends CalendarValidationError {
  readonly choices: [number, number];
  constructor(choices: [number, number]) { super('fold', 'That time happens twice on this date. Choose the earlier or later one.'); this.name = 'AmbiguousTimeError'; this.choices = choices; }
}
export class StaleEditError extends Error {
  constructor() { super('This event was changed elsewhere. Reload it before saving.'); this.name = 'StaleEditError'; }
}
export class ExceptionsWouldBeOrphanedError extends Error {
  readonly count: number;
  constructor(count: number) { super(`This change would discard ${count} edited or cancelled occurrence(s).`); this.name = 'ExceptionsWouldBeOrphanedError'; this.count = count; }
}
export class CalendarDataError extends Error {
  constructor(msg: string) { super(msg); this.name = 'CalendarDataError'; }
}

const codePoints = (s: string) => [...s].length;
const MAX_EVENTS = MAX_CALENDAR_ROWS;

/** Half of a UTF-16 pair on its own can't be stored or backed up faithfully. */
const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;

function cleanText(v: unknown, field: string, max: number, required: boolean): string | null {
  if (v === undefined || v === null || v === '') {
    if (required) throw new CalendarValidationError(field, 'Required');
    return null;
  }
  if (typeof v !== 'string') throw new CalendarValidationError(field, 'Must be text');
  const t = v.normalize('NFC').trim();
  if (required && !t) throw new CalendarValidationError(field, 'Required');
  if (/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/.test(t)) throw new CalendarValidationError(field, 'Contains control characters');
  if (LONE_SURROGATE.test(t)) throw new CalendarValidationError(field, 'Contains characters that are not allowed');
  if (codePoints(t) > max) throw new CalendarValidationError(field, `Use at most ${max} characters`);
  return t || null;
}

/** Validates and normalizes input; returns the stored form. Throws before any mutation. */
export function validateEventInput(input: EventInput): EventInput {
  const title = cleanText(input.title, 'title', 200, true)!;
  const notes = cleanText(input.notes, 'notes', 10_000, false);
  const location = cleanText(input.location, 'location', 500, false);
  const rule = input.rule ?? null;
  if (input.kind === 'timed') {
    const local = parseLocal(input.startLocal);
    if (!local) throw new CalendarValidationError('startLocal', 'Enter a valid date and time');
    if (!isSupportedZone(input.tz)) throw new CalendarValidationError('tz', 'Unsupported time zone');
    if (!Number.isInteger(input.durationMin) || input.durationMin < 1 || input.durationMin > MAX_TIMED_MIN) throw new CalendarValidationError('durationMin', 'Duration must be between 1 minute and 31 days');
    const instants = resolveLocal(local, input.tz);
    if (instants.length === 0) throw new NonexistentTimeError(input.tz);
    if (instants.length === 2 && input.fold !== 0 && input.fold !== 1) throw new AmbiguousTimeError([instants[0], instants[1]]);
    const fold: Fold = instants.length === 2 ? (input.fold as Fold) : 0;
    const out: EventInput = { kind: 'timed', title, notes, location, startLocal: formatLocal(local), tz: input.tz, fold, durationMin: input.durationMin, rule };
    if (rule) validateRule(rule, seedOf(out));
    return out;
  }
  const date = parseDate(input.startDate);
  if (!date) throw new CalendarValidationError('startDate', 'Enter a valid date');
  if (!Number.isInteger(input.spanDays) || input.spanDays < 1 || input.spanDays > MAX_ALLDAY_SPAN) throw new CalendarValidationError('spanDays', 'All-day events last 1 to 366 days');
  if (compareDates(addDays(date, input.spanDays), { y: 2200, m: 1, d: 1 }) > 0) throw new CalendarValidationError('spanDays', 'Ends after the supported range');
  const out: EventInput = { kind: 'allday', title, notes, location, startDate: formatDate(date), spanDays: input.spanDays, rule };
  if (rule) validateRule(rule, seedOf(out));
  return out;
}

function seedOf(e: EventInput): Seed {
  return e.kind === 'timed'
    ? { kind: 'timed', local: parseLocal(e.startLocal)!, tz: e.tz, fold: e.fold ?? 0, durationMin: e.durationMin }
    : { kind: 'allday', date: parseDate(e.startDate)!, spanDays: e.spanDays };
}

type Row = {
  id: string; title: string; notes: string | null; location: string | null; kind: string;
  start_local: string | null; tz: string | null; fold: number | null; duration_min: number | null;
  start_date: string | null; span_days: number | null; rule: string | null; series_id: string | null; original_key: string | null;
  created_at: string; updated_at: string; revision: number;
};

export function fromRow(r: Row): EventRecord {
  let rule: Rule | null = null;
  if (r.rule !== null) {
    try { rule = JSON.parse(r.rule) as Rule; } catch { throw new CalendarDataError(`Event ${r.id} has an unreadable repeat rule`); }
  }
  const base = { id: r.id, createdAt: r.created_at, updatedAt: r.updated_at, revision: r.revision, seriesId: r.series_id, originalKey: r.original_key, title: r.title, notes: r.notes, location: r.location, rule };
  let rec: EventRecord;
  if (r.kind === 'timed') rec = { ...base, kind: 'timed', startLocal: r.start_local ?? '', tz: r.tz ?? '', fold: (r.fold ?? 0) as Fold, durationMin: r.duration_min ?? 0 };
  else if (r.kind === 'allday') rec = { ...base, kind: 'allday', startDate: r.start_date ?? '', spanDays: r.span_days ?? 0 };
  else throw new CalendarDataError(`Event ${r.id} has an unknown kind`);
  try { validateEventInput(rec); } catch (e) { throw new CalendarDataError(`Event ${r.id} is invalid: ${e instanceof Error ? e.message : 'unknown'}`); }
  return rec;
}

function params(e: EventInput) {
  return e.kind === 'timed'
    ? { start_local: e.startLocal, tz: e.tz, fold: e.fold ?? 0, duration_min: e.durationMin, start_date: null, span_days: null }
    : { start_local: null, tz: null, fold: null, duration_min: null, start_date: e.startDate, span_days: e.spanDays };
}

const timeChanged = (a: EventInput, b: EventInput) => JSON.stringify({ ...params(a), kind: a.kind, rule: a.rule ?? null }) !== JSON.stringify({ ...params(b), kind: b.kind, rule: b.rule ?? null });

async function insert(tx: SqlDatabase, id: string, e: EventInput, now: string, link: { seriesId: string | null; originalKey: string | null }) {
  const p = params(e);
  await tx.run(
    `INSERT INTO calendar_events (id, title, notes, location, kind, start_local, tz, fold, duration_min, start_date, span_days, rule, series_id, original_key, created_at, updated_at, revision)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`,
    id, e.title, e.notes ?? null, e.location ?? null, e.kind, p.start_local, p.tz, p.fold, p.duration_min, p.start_date, p.span_days,
    e.rule ? JSON.stringify(e.rule) : null, link.seriesId, link.originalKey, now, now,
  );
}

export async function getEvent(db: SqlDatabase, id: string): Promise<EventRecord | null> {
  const r = await db.getFirst<Row>('SELECT * FROM calendar_events WHERE id = ?', id);
  return r ? fromRow(r) : null;
}

export async function createEvent(db: SqlDatabase, input: EventInput, opts: { id: string; now: string }): Promise<EventRecord> {
  const e = validateEventInput(input);
  await db.transaction(async tx => {
    const n = await tx.getFirst<{ n: number }>('SELECT count(*) AS n FROM calendar_events');
    if ((n?.n ?? 0) >= MAX_EVENTS) throw new CalendarValidationError('limit', `The calendar holds at most ${MAX_EVENTS} events`);
    await insert(tx, opts.id, e, opts.now, { seriesId: null, originalKey: null });
    await assertWithinBudget(tx);
  });
  return (await getEvent(db, opts.id))!;
}

export async function updateEvent(db: SqlDatabase, id: string, expectedRevision: number, input: EventInput, opts: { now: string; discardExceptions?: boolean }): Promise<EventRecord> {
  const e = validateEventInput(input);
  await db.transaction(async tx => {
    const cur = await tx.getFirst<Row>('SELECT * FROM calendar_events WHERE id = ?', id);
    if (!cur || cur.revision !== expectedRevision) throw new StaleEditError();
    // A moved occurrence is a one-off replacement; it must never become a series.
    if (cur.series_id && e.rule) throw new CalendarValidationError('rule', 'A moved occurrence cannot repeat');
    if (timeChanged(fromRow(cur), e)) {
      const ex = await tx.getFirst<{ n: number }>('SELECT count(*) AS n FROM calendar_exceptions WHERE series_id = ?', id);
      if ((ex?.n ?? 0) > 0) {
        if (!opts.discardExceptions) throw new ExceptionsWouldBeOrphanedError(ex!.n);
        await tx.run('DELETE FROM calendar_events WHERE series_id = ?', id);
        await tx.run('DELETE FROM calendar_exceptions WHERE series_id = ?', id);
      }
    }
    const p = params(e);
    await tx.run(
      `UPDATE calendar_events SET title = ?, notes = ?, location = ?, kind = ?, start_local = ?, tz = ?, fold = ?, duration_min = ?, start_date = ?, span_days = ?, rule = ?, updated_at = ?, revision = revision + 1
       WHERE id = ? AND revision = ?`,
      e.title, e.notes ?? null, e.location ?? null, e.kind, p.start_local, p.tz, p.fold, p.duration_min, p.start_date, p.span_days,
      e.rule ? JSON.stringify(e.rule) : null, opts.now, id, expectedRevision,
    );
    await assertWithinBudget(tx);
  });
  return (await getEvent(db, id))!;
}

/**
 * Deletes an event.
 * - Series: also its exceptions and moved occurrences (all past and future).
 * - Moved occurrence: the exception becomes `cancelled` so the original slot stays
 *   consumed and nothing reappears (finding 7). A dangling `replaced` exception
 *   would make the next backup fail its own validation.
 */
export async function deleteEvent(db: SqlDatabase, id: string, expectedRevision: number): Promise<void> {
  await db.transaction(async tx => {
    const cur = await tx.getFirst<Row>('SELECT * FROM calendar_events WHERE id = ?', id);
    if (!cur || cur.revision !== expectedRevision) throw new StaleEditError();
    if (cur.series_id) {
      await tx.run(
        "UPDATE calendar_exceptions SET kind = 'cancelled', replacement_id = NULL WHERE series_id = ? AND original_key = ? AND replacement_id = ?",
        cur.series_id, cur.original_key, id,
      );
      await tx.run('DELETE FROM calendar_events WHERE id = ?', id);
    } else {
      await tx.run('DELETE FROM calendar_events WHERE series_id = ?', id);
      await tx.run('DELETE FROM calendar_exceptions WHERE series_id = ?', id);
      await tx.run('DELETE FROM calendar_events WHERE id = ?', id);
    }
  });
}

function occurrenceExists(e: EventRecord, key: string): boolean {
  if (!e.rule) return false;
  const date = parseDate(key.slice(0, 10));
  if (!date) return false;
  const tz = e.kind === 'timed' ? e.tz : 'UTC';
  const from = startOfDay(addDays(date, -1), tz), to = startOfDay(addDays(date, 2), tz);
  return expand(e.rule, seedOf(e), [], from, to, tz).some(o => o.key === key);
}

async function loadSeries(tx: SqlDatabase, seriesId: string, key: string): Promise<EventRecord> {
  const r = await tx.getFirst<Row>('SELECT * FROM calendar_events WHERE id = ?', seriesId);
  if (!r) throw new StaleEditError();
  const e = fromRow(r);
  if (!occurrenceExists(e, key)) throw new CalendarValidationError('occurrence', 'That occurrence is not part of this series');
  const ex = await tx.getFirst<{ kind: string }>('SELECT kind FROM calendar_exceptions WHERE series_id = ? AND original_key = ?', seriesId, key);
  if (ex) throw new CalendarValidationError('occurrence', 'That occurrence was already changed');
  return e;
}

async function assertExceptionRoom(tx: SqlDatabase): Promise<void> {
  const n = await tx.getFirst<{ n: number }>('SELECT count(*) AS n FROM calendar_exceptions');
  if ((n?.n ?? 0) >= MAX_EVENTS) throw new CalendarValidationError('limit', `The calendar holds at most ${MAX_EVENTS} changed occurrences`);
}

/** "This occurrence" delete: a cancellation exception; the series itself is untouched. */
export async function cancelOccurrence(db: SqlDatabase, seriesId: string, key: string): Promise<void> {
  await db.transaction(async tx => {
    await loadSeries(tx, seriesId, key);
    await assertExceptionRoom(tx);
    await tx.run("INSERT INTO calendar_exceptions (series_id, original_key, kind) VALUES (?, ?, 'cancelled')", seriesId, key);
    await assertWithinBudget(tx);
  });
}

/** "This occurrence" edit: a standalone replacement that keeps the original identity. */
export async function replaceOccurrence(db: SqlDatabase, seriesId: string, key: string, input: EventInput, opts: { id: string; now: string }): Promise<EventRecord> {
  const e = validateEventInput({ ...input, rule: null });
  await db.transaction(async tx => {
    await loadSeries(tx, seriesId, key);
    await assertExceptionRoom(tx);
    const n = await tx.getFirst<{ n: number }>('SELECT count(*) AS n FROM calendar_events');
    if ((n?.n ?? 0) >= MAX_EVENTS) throw new CalendarValidationError('limit', `The calendar holds at most ${MAX_EVENTS} events`);
    await insert(tx, opts.id, e, opts.now, { seriesId, originalKey: key });
    await tx.run("INSERT INTO calendar_exceptions (series_id, original_key, kind, replacement_id) VALUES (?, ?, 'replaced', ?)", seriesId, key, opts.id);
    await assertWithinBudget(tx);
  });
  return (await getEvent(db, opts.id))!;
}

function oneOffRange(e: EventRecord, displayTz: string): { start: number; end: number; date?: CivilDate } {
  if (e.kind === 'timed') {
    const start = resolveWithFold(parseLocal(e.startLocal)!, e.tz, e.fold ?? 0)!;
    return { start, end: start + e.durationMin * 60_000 };
  }
  const d = parseDate(e.startDate)!;
  return { start: startOfDay(d, displayTz), end: startOfDay(addDays(d, e.spanDays), displayTz), date: d };
}

/** Occurrences overlapping [from, to) in display order: all-day first, then start, then stable id.
 *  Read inside one transaction so events and exceptions are a consistent snapshot (finding 10). */
export async function listOccurrences(db: SqlDatabase, from: number, to: number, displayTz: string): Promise<Occurrence[]> {
  let out: Occurrence[] = [];
  await db.transaction(async tx => {
  const rows = await tx.getAll<Row>('SELECT * FROM calendar_events ORDER BY id LIMIT ?', MAX_EVENTS + 1);
  if (rows.length > MAX_EVENTS) throw new CalendarDataError('Too many events');
  const exRows = await tx.getAll<{ series_id: string; original_key: string; kind: 'cancelled' | 'replaced' }>('SELECT series_id, original_key, kind FROM calendar_exceptions');
  const exBy = new Map<string, Exception[]>();
  for (const x of exRows) exBy.set(x.series_id, [...(exBy.get(x.series_id) ?? []), { key: x.original_key, kind: x.kind }]);
  out = [];
  for (const r of rows) {
    const e = fromRow(r);
    if (e.rule) {
      for (const o of expand(e.rule, seedOf(e), exBy.get(e.id) ?? [], from, to, displayTz)) {
        out.push({ eventId: e.id, title: e.title, key: o.key, start: o.start, end: o.end, allDay: o.allDay, date: o.date, seriesId: null, recurring: true });
      }
    } else {
      const rng = oneOffRange(e, displayTz);
      if (rng.start < to && rng.end > from) {
        out.push({ eventId: e.id, title: e.title, key: e.originalKey ?? e.id, start: rng.start, end: rng.end, allDay: e.kind === 'allday', date: rng.date, seriesId: e.seriesId, recurring: false });
      }
    }
  }
  out = out.sort((a, b) => (a.allDay === b.allDay ? 0 : a.allDay ? -1 : 1) || a.start - b.start || (a.eventId < b.eventId ? -1 : a.eventId > b.eventId ? 1 : 0));
  });
  return out;
}

/** Everything in the calendar for backups: rows as stored, plus exceptions. */
export async function exportCalendar(db: SqlDatabase): Promise<{ events: Row[]; exceptions: { series_id: string; original_key: string; kind: string; replacement_id: string | null }[] }> {
  return {
    events: await db.getAll<Row>('SELECT * FROM calendar_events ORDER BY id LIMIT ?', MAX_EVENTS + 1),
    exceptions: await db.getAll('SELECT series_id, original_key, kind, replacement_id FROM calendar_exceptions ORDER BY series_id, original_key'),
  };
}

export type CalendarRow = Row;
export type CalendarExceptionRow = { series_id: string; original_key: string; kind: string; replacement_id: string | null };
export { MAX_EVENTS };
