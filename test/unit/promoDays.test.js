import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseValidDays, validDaysOut, isoWeekday } from '../../functions/lib/promoDays.js';

test('parseValidDays sorts to CSV, null passes, bad input is 422', () => {
  assert.equal(parseValidDays([4, 1, 2, 3]), '1,2,3,4');
  assert.equal(parseValidDays(null), null);
  for (const bad of [[], [0], [8], [1, 1], [1.5], 'MON', {}]) assert.throws(() => parseValidDays(bad), (e) => e.status === 422 && e.details.field === 'validDays');
});
test('validDaysOut / isoWeekday', () => {
  assert.deepEqual(validDaysOut('1,2,3,4'), [1, 2, 3, 4]);
  assert.equal(validDaysOut(null), null);
  assert.equal(isoWeekday('2026-12-06'), 7);
  assert.equal(isoWeekday('2026-12-07'), 1);
});
