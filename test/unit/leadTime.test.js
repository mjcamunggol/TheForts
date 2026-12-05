import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MIN_LEAD_HOURS, startsTooSoon } from '../../functions/lib/leadTime.js';

test('online bookings need 24 hours before the stay starts (Manila time)', () => {
  assert.equal(MIN_LEAD_HOURS, 24);
  const now = new Date('2026-12-10T07:00:00.000Z'); // 15:00 Manila, Dec 10
  assert.equal(startsTooSoon('2026-12-10', '08:00', now), true); // already started
  assert.equal(startsTooSoon('2026-12-11', '08:00', now), true); // 17 hours away
  assert.equal(startsTooSoon('2026-12-11', '15:00', now), false); // exactly 24 hours
  assert.equal(startsTooSoon('2026-12-11', '14:59', now), true);
  assert.equal(startsTooSoon('2026-12-12', '08:00', now), false);
});
