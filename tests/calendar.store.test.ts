import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { migrate } from '../src/schema.ts';
import {
  AmbiguousTimeError, CalendarDataError, CalendarValidationError, cancelOccurrence, createEvent, deleteEvent, ExceptionsWouldBeOrphanedError,
  getEvent, listOccurrences, NonexistentTimeError, replaceOccurrence, StaleEditError, updateEvent, type EventInput,
} from '../src/calendar/store.ts';
import { addDays, formatDate, parseDate, startOfDay } from '../src/calendar/time.ts';
import { openTestDatabase } from './support/nodeSqlite.ts';

const NY = 'America/New_York';
const NOW = '2026-12-18T05:00:00.000Z';
let n = 0;
const ids = () => ({ id: `evt-${String(++n).padStart(4, '0')}`, now: NOW });
const day = (s: string, tz = NY) => startOfDay(parseDate(s)!, tz);
const span = (a: string, b: string, tz = NY) => [day(a, tz), day(b, tz), tz] as const;

async function fresh(path = ':memory:') {
  const db = openTestDatabase(path);
  await migrate(db);
  return db;
}
const dentist: EventInput = { kind: 'timed', title: '  Dentist  ', notes: 'Bring forms', startLocal: '2027-02-10T14:30', tz: NY, durationMin: 45 };
const trip: EventInput = { kind: 'allday', title: 'Trip', startDate: '2026-12-31', spanDays: 2 };

test('CAL01 create, edit, delete keep identity and persist across reopen', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'everwilt-cal-'));
  try {
    const path = join(dir, 'cal.db');
    let db = await fresh(path);
    const a = await createEvent(db, dentist, ids());
    assert.equal(a.title, 'Dentist');
    assert.equal(a.revision, 1);
    const b = await createEvent(db, trip, ids());
    await db.close();
    db = await fresh(path);
    const a2 = await updateEvent(db, a.id, 1, { ...dentist, title: 'Dentist (cleaning)' }, { now: NOW });
    assert.equal(a2.id, a.id);
    assert.equal(a2.createdAt, a.createdAt);
    assert.equal(a2.revision, 2);
    await deleteEvent(db, b.id, 1);
    assert.equal(await getEvent(db, b.id), null);
    assert.equal((await listOccurrences(db, ...span('2027-02-10', '2027-02-11'))).map(o => o.title).join(), 'Dentist (cleaning)');
    await db.close();
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('CAL02 invalid input is rejected and existing rows are unchanged', async () => {
  const db = await fresh();
  const a = await createEvent(db, dentist, ids());
  const bad: EventInput[] = [
    { ...dentist, title: '   ' },
    { ...dentist, title: 'x'.repeat(201) },
    { ...dentist, startLocal: '2027-02-30T10:00' },
    { ...dentist, tz: 'Mars/Olympus' },
    { ...dentist, durationMin: 0 },
    { ...dentist, durationMin: 31 * 24 * 60 + 1 },
    { ...trip, startDate: '2027-13-01' },
    { ...trip, spanDays: 0 },
    { ...trip, spanDays: 367 },
    { ...dentist, notes: 'x'.repeat(10_001) },
    { ...dentist, title: 'bad\u0007bell' },
  ];
  for (const b of bad) await assert.rejects(updateEvent(db, a.id, 1, b, { now: NOW }), CalendarValidationError, JSON.stringify(b).slice(0, 60));
  assert.deepEqual(await getEvent(db, a.id), a);
});

test('CAL03 all-day Dec 31 + Jan 1 never shifts with the display zone', async () => {
  const db = await fresh();
  await createEvent(db, trip, ids());
  for (const tz of [NY, 'America/Los_Angeles', 'Asia/Tokyo', 'Pacific/Kiritimati', 'UTC']) {
    const days: string[] = [];
    for (let d = parseDate('2026-12-29')!; formatDate(d) !== '2027-01-04'; d = addDays(d, 1)) {
      if ((await listOccurrences(db, startOfDay(d, tz), startOfDay(addDays(d, 1), tz), tz)).length) days.push(formatDate(d));
    }
    assert.deepEqual(days, ['2026-12-31', '2027-01-01'], tz);
  }
});

test('CAL04 overnight event spans both days; an exact-midnight end does not', async () => {
  const db = await fresh();
  await createEvent(db, { kind: 'timed', title: 'Late', startLocal: '2027-04-09T23:00', tz: NY, durationMin: 120 }, ids());
  await createEvent(db, { kind: 'timed', title: 'Evening', startLocal: '2027-04-09T22:00', tz: NY, durationMin: 120 }, ids());
  const titles = async (d: string) => (await listOccurrences(db, ...span(d, formatDate(addDays(parseDate(d)!, 1))))).map(o => o.title).sort();
  assert.deepEqual(await titles('2027-04-09'), ['Evening', 'Late']);
  assert.deepEqual(await titles('2027-04-10'), ['Late']);
});

test('CAL05 nonexistent manual time is rejected with plain wording', async () => {
  const db = await fresh();
  await assert.rejects(createEvent(db, { ...dentist, startLocal: '2027-03-14T02:30' }, ids()), (e: unknown) => e instanceof NonexistentTimeError && /does not exist on this date in America\/New_York/.test((e as Error).message));
});

test('CAL08 ambiguous manual time needs a choice, then keeps it', async () => {
  const db = await fresh();
  const amb: EventInput = { kind: 'timed', title: 'Early', startLocal: '2027-11-07T01:30', tz: NY, durationMin: 30 };
  await assert.rejects(createEvent(db, amb, ids()), (e: unknown) => e instanceof AmbiguousTimeError && (e as AmbiguousTimeError).choices.map(t => new Date(t).toISOString()).join() === '2027-11-07T05:30:00.000Z,2027-11-07T06:30:00.000Z');
  const later = await createEvent(db, { ...amb, fold: 1 }, ids());
  const occ = await listOccurrences(db, ...span('2027-11-07', '2027-11-08'));
  assert.equal(new Date(occ[0].start).toISOString(), '2027-11-07T06:30:00.000Z');
  assert.equal(later.kind === 'timed' && later.fold, 1);
});

test('CAL18/CAL19 cancel one occurrence; move another keeps its identity', async () => {
  const db = await fresh();
  const s = await createEvent(db, { kind: 'timed', title: 'Standup', startLocal: '2027-05-03T09:00', tz: NY, durationMin: 15, rule: { freq: 'DAILY', interval: 1, count: 3 } }, ids());
  await cancelOccurrence(db, s.id, '2027-05-04T09:00');
  await assert.rejects(cancelOccurrence(db, s.id, '2027-05-04T09:00'), CalendarValidationError);
  await assert.rejects(cancelOccurrence(db, s.id, '2027-05-04T10:00'), CalendarValidationError); // not an occurrence
  const moved = await replaceOccurrence(db, s.id, '2027-05-05T09:00', { kind: 'timed', title: 'Standup (moved)', startLocal: '2027-05-07T11:00', tz: NY, durationMin: 15 }, ids());
  const week = await listOccurrences(db, ...span('2027-05-01', '2027-05-10'));
  assert.deepEqual(week.map(o => `${o.title}@${new Date(o.start).toISOString()}`), [
    'Standup@2027-05-03T13:00:00.000Z',
    'Standup (moved)@2027-05-07T15:00:00.000Z',
  ]);
  const m = week[1];
  assert.equal(m.seriesId, s.id);
  assert.equal(m.key, '2027-05-05T09:00'); // original identity
  assert.equal((await getEvent(db, moved.id))?.originalKey, '2027-05-05T09:00');
  // Only the moved copy shows on its new day; nothing on the original day.
  assert.equal((await listOccurrences(db, ...span('2027-05-05', '2027-05-06'))).length, 0);
});

test('CAL20 editing a series time with exceptions requires explicit discard; nothing changes otherwise', async () => {
  const db = await fresh();
  const s = await createEvent(db, { kind: 'allday', title: 'Watering', startDate: '2027-06-01', spanDays: 1, rule: { freq: 'DAILY', interval: 1, count: 5 } }, ids());
  await cancelOccurrence(db, s.id, '2027-06-02');
  // Title-only edit keeps exceptions
  const t = await updateEvent(db, s.id, 1, { kind: 'allday', title: 'Watering beds', startDate: '2027-06-01', spanDays: 1, rule: { freq: 'DAILY', interval: 1, count: 5 } }, { now: NOW });
  assert.equal((await listOccurrences(db, ...span('2027-06-01', '2027-06-10'))).length, 4);
  // Time/rule change without confirmation: refused, no mutation
  const changed: EventInput = { kind: 'allday', title: 'Watering beds', startDate: '2027-06-01', spanDays: 1, rule: { freq: 'DAILY', interval: 2, count: 5 } };
  await assert.rejects(updateEvent(db, s.id, t.revision, changed, { now: NOW }), ExceptionsWouldBeOrphanedError);
  assert.deepEqual(await getEvent(db, s.id), t);
  // Confirmed: exceptions discarded, pattern reset
  await updateEvent(db, s.id, t.revision, changed, { now: NOW, discardExceptions: true });
  assert.equal((await listOccurrences(db, ...span('2027-06-01', '2027-06-12'))).length, 5);
});

test('CAL22 stale edits and deletes are rejected (no lost update)', async () => {
  const db = await fresh();
  const a = await createEvent(db, dentist, ids());
  await updateEvent(db, a.id, 1, { ...dentist, title: 'First editor' }, { now: NOW });
  await assert.rejects(updateEvent(db, a.id, 1, { ...dentist, title: 'Second editor' }, { now: NOW }), StaleEditError);
  await assert.rejects(deleteEvent(db, a.id, 1), StaleEditError);
  assert.equal((await getEvent(db, a.id))?.title, 'First editor');
});

test('deleting a series removes its exceptions and moved occurrences atomically', async () => {
  const db = await fresh();
  const s = await createEvent(db, { kind: 'allday', title: 'Class', startDate: '2027-01-04', spanDays: 1, rule: { freq: 'WEEKLY', interval: 1, byDay: [0], count: 4 } }, ids());
  await replaceOccurrence(db, s.id, '2027-01-11', { kind: 'allday', title: 'Class (moved)', startDate: '2027-01-12', spanDays: 1 }, ids());
  await deleteEvent(db, s.id, 1);
  assert.deepEqual(await listOccurrences(db, ...span('2027-01-01', '2027-02-01')), []);
  assert.deepEqual(await db.getAll('SELECT * FROM calendar_exceptions'), []);
});

test('CAL28 corrupt stored data fails safely and is not altered', async () => {
  const db = await fresh();
  const a = await createEvent(db, dentist, ids());
  await db.run("UPDATE calendar_events SET rule = '{not json' WHERE id = ?", a.id);
  await assert.rejects(listOccurrences(db, ...span('2027-02-01', '2027-03-01')), CalendarDataError);
  assert.deepEqual(await db.getFirst('SELECT rule FROM calendar_events WHERE id = ?', a.id), { rule: '{not json' });
  await db.run("UPDATE calendar_events SET rule = NULL, tz = 'Nowhere/Land' WHERE id = ?", a.id);
  await assert.rejects(getEvent(db, a.id), CalendarDataError);
});

test('empty calendar is a real empty result, not an error', async () => {
  const db = await fresh();
  assert.deepEqual(await listOccurrences(db, ...span('2027-01-01', '2027-02-01')), []);
});
