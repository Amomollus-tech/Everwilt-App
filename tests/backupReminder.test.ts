import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decodeReminder, DEFAULT_REMINDER, reminderDue, snooze } from '../src/backupReminder.ts';

const DAY = 86_400_000;
const T0 = Date.parse('2027-01-01T12:00:00Z');
const iso = (ms: number) => new Date(ms).toISOString();

test('weekly by default; shows once the last backup is a week old', () => {
  assert.deepEqual(decodeReminder(null), DEFAULT_REMINDER);
  const s = DEFAULT_REMINDER;
  assert.equal(reminderDue(s, iso(T0), null, T0 + 6 * DAY), null);
  assert.deepEqual(reminderDue(s, iso(T0), null, T0 + 9 * DAY + 5), { kind: 'stale', days: 9 });
});

test('never backed up: counts from first use, not from day one', () => {
  assert.equal(reminderDue(DEFAULT_REMINDER, null, iso(T0), T0 + DAY), null);
  assert.deepEqual(reminderDue(DEFAULT_REMINDER, null, iso(T0), T0 + 7 * DAY), { kind: 'never' });
  assert.equal(reminderDue(DEFAULT_REMINDER, null, null, T0), null);
});

test('off, snoozed, and clock-backwards all hide it', () => {
  assert.equal(reminderDue({ intervalDays: 0, snoozedUntil: null }, null, iso(T0), T0 + 100 * DAY), null);
  const sn = snooze(DEFAULT_REMINDER, T0 + 8 * DAY);
  assert.equal(reminderDue(sn, iso(T0), null, T0 + 10 * DAY), null);
  assert.ok(reminderDue(sn, iso(T0), null, T0 + 15 * DAY + 1));
  assert.equal(reminderDue(DEFAULT_REMINDER, iso(T0), null, T0 - DAY), null);
});

test('bad stored values fall back safely', () => {
  assert.deepEqual(decodeReminder('{"intervalDays":3,"snoozedUntil":"nope"}'), DEFAULT_REMINDER);
  assert.deepEqual(decodeReminder('garbage'), DEFAULT_REMINDER);
  assert.deepEqual(decodeReminder('{"intervalDays":30,"snoozedUntil":null}'), { intervalDays: 30, snoozedUntil: null });
});
