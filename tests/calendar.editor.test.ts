import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateEventInput } from '../src/calendar/store.ts';
import { formatDate, toLocal } from '../src/calendar/time.ts';

// The draft<->input mapping lives in the .tsx editor; re-implemented checks here would drift,
// so this tests the invariant it relies on: "ends on" a date includes that date in the zone.
test('timed UNTIL at end of a New York date maps back to the same civil date', () => {
  const untilInstant = Date.UTC(2027, 4, 4, 3, 59, 59, 999); // 2027-05-03 23:59:59.999 EDT
  assert.equal(formatDate(toLocal(untilInstant, 'America/New_York')), '2027-05-03');
  assert.doesNotThrow(() => validateEventInput({ kind: 'timed', title: 'x', startLocal: '2027-05-01T09:00', tz: 'America/New_York', durationMin: 30, rule: { freq: 'DAILY', interval: 1, until: untilInstant } }));
});
