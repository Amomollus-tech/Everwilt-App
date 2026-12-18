import { test } from 'node:test';
import assert from 'node:assert/strict';
import { countsByDate, dateLabel, groupAgenda, monthGrid, shiftMonth, timeLabel, todayIn } from '../src/calendar/view.ts';
import { formatDate, parseDate, resolveWithFold, parseLocal, startOfDay, addDays } from '../src/calendar/time.ts';
import type { Occurrence } from '../src/calendar/store.ts';

const NY = 'America/New_York';
const timed = (id: string, local: string, min: number): Occurrence => { const s = resolveWithFold(parseLocal(local)!, NY)!; return { eventId: id, title: id, key: id, start: s, end: s + min * 60_000, allDay: false, seriesId: null, recurring: false }; };
const allday = (id: string, date: string, days: number): Occurrence => { const d = parseDate(date)!; return { eventId: id, title: id, key: id, start: startOfDay(d, NY), end: startOfDay(addDays(d, days), NY), allDay: true, date: d, seriesId: null, recurring: false }; };

test('CAL23 month grids: Sunday-first, Dec/Jan boundary, leap February', () => {
  const dec = monthGrid(2026, 12);
  assert.equal(formatDate(dec[0].date), '2026-11-29'); // Dec 1 2026 is a Tuesday
  assert.equal(dec.filter(c => c.inMonth).length, 31);
  assert.equal(formatDate(monthGrid(2027, 1)[0].date), '2026-12-27');
  assert.equal(monthGrid(2028, 2).filter(c => c.inMonth).length, 29);
  assert.equal(formatDate(monthGrid(2027, 2, 'monday')[0].date), '2027-02-01');
  assert.deepEqual(shiftMonth(2026, 12, 1), { y: 2027, m: 1 });
  assert.deepEqual(shiftMonth(2027, 1, -1), { y: 2026, m: 12 });
});

test('agenda groups all-day first, overnight shows continuation, midnight end stays on its day', () => {
  const occ = [timed('late', '2027-04-09T23:00', 120), timed('morning', '2027-04-09T08:00', 30), allday('trip', '2027-04-09', 2), timed('toMidnight', '2027-04-10T22:00', 120)];
  const days = groupAgenda(occ, parseDate('2027-04-09')!, 3, NY);
  assert.deepEqual(days.map(d => formatDate(d.date)), ['2027-04-09', '2027-04-10']);
  assert.deepEqual(days[0].items.map(i => i.eventId), ['trip', 'morning', 'late']);
  assert.deepEqual(days[1].items.map(i => `${i.eventId}${i.continued ? '+' : ''}`), ['trip+', 'late+', 'toMidnight']);
  const counts = countsByDate(occ, NY);
  assert.equal(counts.get('2027-04-11'), undefined); // midnight end doesn't spill
});

test('labels and today', () => {
  assert.equal(timeLabel(resolveWithFold(parseLocal('2027-04-09T00:05')!, NY)!, NY), '12:05 AM');
  assert.equal(timeLabel(resolveWithFold(parseLocal('2027-04-09T13:30')!, NY)!, NY), '1:30 PM');
  assert.equal(dateLabel(parseDate('2027-01-04')!), 'Monday, January 4, 2027');
  assert.equal(formatDate(todayIn(NY, Date.UTC(2027, 0, 1, 3, 0))), '2026-12-31'); // 22:00 NY on Dec 31
});
