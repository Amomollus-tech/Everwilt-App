import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addDays, daysInMonth, formatDate, isSupportedZone, offsetMinutes, parseDate, parseLocal, resolveLocal, resolveWithFold, startOfDay, toLocal, weekdayMon0 } from '../src/calendar/time.ts';

/**
 * Expected values from Grok's independent oracle (PR #1, "Grok — round 3", G6):
 * Python 3.10 zoneinfo + python-dateutil 2.9.0.post0. Not computed by this code.
 */
const NY = 'America/New_York';
const iso = (ms: number) => new Date(ms).toISOString().replace('.000Z', '+00:00');
const L = (s: string) => { const v = parseLocal(s); assert.ok(v, s); return v!; };

test('tz database in use is recorded', () => {
  console.log(`tz data: node ${process.version}, tz ${process.versions.tz ?? 'unknown'}, icu ${process.versions.icu}`);
  assert.ok(isSupportedZone(NY));
  assert.equal(isSupportedZone('Not/AZone'), false);
  assert.equal(isSupportedZone("'; DROP"), false);
});

test('CAL05 2027-03-14 02:30 New York does not exist (gap) and is rejected', () => {
  assert.deepEqual(resolveLocal(L('2027-03-14T02:30'), NY), []);
  assert.equal(resolveWithFold(L('2027-03-14T02:30'), NY), null);
});

test('CAL06 09:00 across spring-forward keeps wall time (oracle)', () => {
  assert.equal(iso(resolveWithFold(L('2027-03-13T09:00'), NY)!), '2027-03-13T14:00:00+00:00');
  assert.equal(iso(resolveWithFold(L('2027-03-14T09:00'), NY)!), '2027-03-14T13:00:00+00:00');
  assert.equal(iso(resolveWithFold(L('2027-03-15T09:00'), NY)!), '2027-03-15T13:00:00+00:00');
});

test('CAL07 seed/after-gap instants (oracle)', () => {
  assert.equal(iso(resolveWithFold(L('2027-03-13T02:30'), NY)!), '2027-03-13T07:30:00+00:00');
  assert.equal(iso(resolveWithFold(L('2027-03-15T02:30'), NY)!), '2027-03-15T06:30:00+00:00');
  assert.equal(iso(resolveWithFold(L('2027-03-16T02:30'), NY)!), '2027-03-16T06:30:00+00:00');
});

test('CAL08 2027-11-07 01:30 is ambiguous: earlier EDT, later EST (oracle)', () => {
  const r = resolveLocal(L('2027-11-07T01:30'), NY);
  assert.deepEqual(r.map(iso), ['2027-11-07T05:30:00+00:00', '2027-11-07T06:30:00+00:00']);
  assert.equal(iso(resolveWithFold(L('2027-11-07T01:30'), NY, 0)!), '2027-11-07T05:30:00+00:00');
  assert.equal(iso(resolveWithFold(L('2027-11-07T01:30'), NY, 1)!), '2027-11-07T06:30:00+00:00');
});

test('CAL09 01:30 on Nov 6/7/8 with earlier fold (oracle)', () => {
  assert.equal(iso(resolveWithFold(L('2027-11-06T01:30'), NY, 0)!), '2027-11-06T05:30:00+00:00');
  assert.equal(iso(resolveWithFold(L('2027-11-07T01:30'), NY, 0)!), '2027-11-07T05:30:00+00:00');
  assert.equal(iso(resolveWithFold(L('2027-11-08T01:30'), NY, 0)!), '2027-11-08T06:30:00+00:00');
});

test('CAL10 60 elapsed minutes from 01:30 on spring-forward day ends 03:30 local', () => {
  const start = resolveWithFold(L('2027-03-14T01:30'), NY)!;
  assert.equal(iso(start), '2027-03-14T06:30:00+00:00');
  const end = toLocal(start + 60 * 60_000, NY);
  assert.deepEqual([end.hh, end.mm], [3, 30]);
});

test('CAL11 civil-day lengths are 23 h and 25 h on transition days', () => {
  const len = (s: string) => (startOfDay(addDays(parseDate(s)!, 1), NY) - startOfDay(parseDate(s)!, NY)) / 3_600_000;
  assert.equal(len('2027-03-14'), 23);
  assert.equal(len('2027-11-07'), 25);
  assert.equal(len('2027-06-15'), 24);
});

test('CAL12 New York 09:00 shown in Los Angeles is 06:00, same instant (oracle)', () => {
  const t = resolveWithFold(L('2027-06-15T09:00'), NY)!;
  assert.equal(iso(t), '2027-06-15T13:00:00+00:00');
  const la = toLocal(t, 'America/Los_Angeles');
  assert.deepEqual([la.y, la.m, la.d, la.hh, la.mm], [2027, 6, 15, 6, 0]);
  assert.equal(offsetMinutes(t, NY), -240);
});

test('civil date helpers', () => {
  assert.equal(daysInMonth(2028, 2), 29);
  assert.equal(daysInMonth(2100, 2), 28);
  assert.equal(daysInMonth(2000, 2), 29);
  assert.equal(formatDate(addDays(parseDate('2027-12-31')!, 1)), '2028-01-01');
  assert.equal(weekdayMon0(parseDate('2027-01-04')!), 0); // Monday
  for (const bad of ['2027-02-29', '2027-13-01', '1899-12-31', '2200-01-01', '2027-1-01', '2027-01-01T00:00']) assert.equal(parseDate(bad), null, bad);
  assert.equal(parseLocal('2027-03-14T24:00'), null);
});
