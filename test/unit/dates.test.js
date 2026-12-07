import { test } from 'node:test';
import assert from 'node:assert/strict';
import { manilaHour, manilaToday, isDateKey, addDays, dayOfWeek, formatDateLabel, formatManilaDateTime, formatTimeLabel } from '../../functions/lib/dates.js';
import { clock } from '../../functions/lib/clock.js';
import { BUILTIN_PH_HOLIDAYS } from '../../functions/lib/holidays.js';
import { DEFAULT_PH_HOLIDAYS } from '../../src/data/bookingData.js';

test('manilaToday rolls over at 16:00Z', () => {
  assert.equal(manilaToday(new Date('2026-12-04T16:30:00Z')), '2026-12-05');
  assert.equal(manilaToday(new Date('2026-12-04T15:59:59Z')), '2026-12-04');
});
test('manilaToday defaults to clock.now()', () => {
  const orig = clock.now;
  clock.now = () => new Date('2026-12-04T16:30:00Z');
  try { assert.equal(manilaToday(), '2026-12-05'); } finally { clock.now = orig; }
});
test('date key helpers', () => {
  assert.equal(isDateKey('2027-02-29'), false);
  assert.equal(isDateKey('2028-02-29'), true);
  assert.equal(isDateKey('2026-1-1'), false);
  assert.equal(isDateKey(null), false);
  assert.equal(addDays('2026-12-31', 1), '2027-01-01');
  assert.equal(addDays('2026-03-01', -1), '2026-02-28');
  assert.equal(dayOfWeek('2026-12-04'), 5);
  assert.equal(dayOfWeek('2026-12-06'), 0);
});
test('labels', () => {
  assert.equal(formatDateLabel('2026-12-05'), 'Dec 5, 2026');
  assert.equal(formatManilaDateTime('2026-12-05T06:00:00.000Z'), 'Dec 5, 2026 2:00 PM');
  assert.equal(formatManilaDateTime('2026-12-05T16:30:00.000Z'), 'Dec 6, 2026 12:30 AM');
  assert.equal(formatTimeLabel('14:00'), '2:00 PM');
  assert.equal(formatTimeLabel('12:00'), '12:00 NN');
  assert.equal(formatTimeLabel('00:00'), '12:00 AM');
  assert.equal(formatTimeLabel('09:05'), '9:05 AM');
});
test('built-in holidays match v2 (drift guard)', () => {
  assert.deepEqual(BUILTIN_PH_HOLIDAYS, DEFAULT_PH_HOLIDAYS);
});
test('manilaHour is the Manila clock hour', () => {
  assert.equal(manilaHour(new Date('2026-12-04T01:00:00Z')), 9);
  assert.equal(manilaHour(new Date('2026-12-04T15:59:00Z')), 23);
  assert.equal(manilaHour(new Date('2026-12-04T16:00:00Z')), 0);
});

test('formatPHP shows centavos only when there are some', async () => {
  const { formatPHP } = await import('../../src/utils/dateUtils.js');
  assert.equal(formatPHP(1000), '₱1,000');
  assert.equal(formatPHP(59.2), '₱59.20');
  assert.equal(formatPHP(28706.400000000023), '₱28,706.40');
});
