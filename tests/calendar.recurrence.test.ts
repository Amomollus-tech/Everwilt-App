import { test } from 'node:test';
import assert from 'node:assert/strict';
import { expand, ExpansionLimitError, RuleError, validateRule, type Rule, type Seed } from '../src/calendar/recurrence.ts';
import { formatDate, parseDate, parseLocal, resolveWithFold, startOfDay } from '../src/calendar/time.ts';

// Expected values: Grok's independent oracle (PR #1, "Grok — round 3", G6), Python zoneinfo + dateutil 2.9.0.post0.
const NY = 'America/New_York';
const iso = (ms: number) => new Date(ms).toISOString().replace('.000Z', '+00:00');
const D = (s: string) => parseDate(s)!;
const timed = (local: string, durationMin = 60): Seed => ({ kind: 'timed', local: parseLocal(local)!, tz: NY, fold: 0, durationMin });
const allday = (date: string): Seed => ({ kind: 'allday', date: D(date), spanDays: 1 });
const ALL = [Date.UTC(1990, 0, 1), Date.UTC(2190, 0, 1)] as const;
const dates = (occ: { date?: { y: number; m: number; d: number } }[]) => occ.map(o => formatDate(o.date!));

test('CAL07 daily 02:30 COUNT=3 skips the gap and does not count it (oracle)', () => {
  const occ = expand({ freq: 'DAILY', interval: 1, count: 3 }, timed('2027-03-13T02:30'), [], ...ALL, NY);
  assert.deepEqual(occ.map(o => iso(o.start)), ['2027-03-13T07:30:00+00:00', '2027-03-15T06:30:00+00:00', '2027-03-16T06:30:00+00:00']);
});

test('CAL09 daily 01:30 over fall-back, earlier policy: Nov 7 once (oracle)', () => {
  const occ = expand({ freq: 'DAILY', interval: 1, count: 3 }, timed('2027-11-06T01:30'), [], ...ALL, NY);
  assert.deepEqual(occ.map(o => iso(o.start)), ['2027-11-06T05:30:00+00:00', '2027-11-07T05:30:00+00:00', '2027-11-08T06:30:00+00:00']);
});

test('CAL13 every 2 weeks Mon/Wed from Mon 2027-01-04 (oracle)', () => {
  const occ = expand({ freq: 'WEEKLY', interval: 2, byDay: [0, 2], count: 4 }, allday('2027-01-04'), [], ...ALL, NY);
  assert.deepEqual(dates(occ), ['2027-01-04', '2027-01-06', '2027-01-18', '2027-01-20']);
});

test('CAL14 monthly day 31 COUNT=3 skips short months (oracle)', () => {
  const occ = expand({ freq: 'MONTHLY', interval: 1, byMonthDay: 31, count: 3 }, allday('2027-01-31'), [], ...ALL, NY);
  assert.deepEqual(dates(occ), ['2027-01-31', '2027-03-31', '2027-05-31']);
});

test('CAL15 yearly Feb 29 COUNT=3 (oracle)', () => {
  const occ = expand({ freq: 'YEARLY', interval: 1, count: 3 }, allday('2028-02-29'), [], ...ALL, NY);
  assert.deepEqual(dates(occ), ['2028-02-29', '2032-02-29', '2036-02-29']);
});

test('CAL16 COUNT=1 is the seed only; UNTIL is inclusive (oracle)', () => {
  assert.deepEqual(dates(expand({ freq: 'DAILY', interval: 1, count: 1 }, allday('2027-05-01'), [], ...ALL, NY)), ['2027-05-01']);
  assert.deepEqual(dates(expand({ freq: 'DAILY', interval: 1, until: D('2027-05-03') }, allday('2027-05-01'), [], ...ALL, NY)), ['2027-05-01', '2027-05-02', '2027-05-03']);
  const third = resolveWithFold(parseLocal('2027-05-03T09:00')!, NY)!;
  assert.equal(expand({ freq: 'DAILY', interval: 1, until: third }, timed('2027-05-01T09:00'), [], ...ALL, NY).length, 3);
  assert.equal(expand({ freq: 'DAILY', interval: 1, until: third - 1 }, timed('2027-05-01T09:00'), [], ...ALL, NY).length, 2);
});

test('CAL17 invalid rules are rejected, not approximated', () => {
  const bad: [Rule, Seed][] = [
    [{ freq: 'DAILY', interval: 1, count: 2, until: D('2027-06-01') }, allday('2027-05-01')],
    [{ freq: 'WEEKLY', interval: 1, byDay: [1] }, allday('2027-01-04')],            // seed is Monday, rule says Tuesday
    [{ freq: 'MONTHLY', interval: 1, byMonthDay: 15 }, allday('2027-01-31')],
    [{ freq: 'DAILY', interval: 0 }, allday('2027-01-01')],
    [{ freq: 'DAILY', interval: 100 }, allday('2027-01-01')],
    [{ freq: 'DAILY', interval: 1, byDay: [0] }, allday('2027-01-04')],
    [{ freq: 'WEEKLY', interval: 1, byDay: [0, 0] }, allday('2027-01-04')],
    [{ freq: 'DAILY', interval: 1, count: 10_001 }, allday('2027-01-01')],
    [{ freq: 'SECONDLY' as never, interval: 1 }, allday('2027-01-01')],
    [{ freq: 'DAILY', interval: 1 }, timed('2027-03-14T02:30')],                     // seed in the gap
  ];
  for (const [r, s] of bad) assert.throws(() => validateRule(r, s), RuleError, JSON.stringify(r));
});

test('CAL18 cancelling the middle of COUNT=3 shows two, never a fourth', () => {
  const occ = expand({ freq: 'DAILY', interval: 1, count: 3 }, allday('2027-05-01'), [{ key: '2027-05-02', kind: 'cancelled' }], ...ALL, NY);
  assert.deepEqual(dates(occ), ['2027-05-01', '2027-05-03']);
});

test('CAL21 infinite series far in the future is bounded and fast; huge result sets are refused', () => {
  const t0 = Date.now();
  const occ = expand({ freq: 'DAILY', interval: 1 }, allday('1990-01-01'), [], startOfDay(D('2150-06-01'), NY), startOfDay(D('2150-07-01'), NY), NY);
  assert.equal(occ.length, 30);
  assert.equal(formatDate(occ[0].date!), '2150-06-01');
  assert.ok(Date.now() - t0 < 2000, 'seek-ahead keeps expansion cheap');
  assert.throws(() => expand({ freq: 'DAILY', interval: 1 }, allday('2000-01-01'), [], ...ALL, NY, 500), ExpansionLimitError);
});

test('windowing: overlap rule start < windowEnd and end > windowStart', () => {
  const s = timed('2027-05-01T23:00', 120);
  const may2 = resolveWithFold(parseLocal('2027-05-02T00:00')!, NY)!;
  const occ = expand({ freq: 'DAILY', interval: 1, count: 2 }, s, [], may2, may2 + 86_400_000, NY);
  assert.equal(occ.length, 2); // May 1 23:00–01:00 overlaps May 2; May 2 23:00 starts inside
});
