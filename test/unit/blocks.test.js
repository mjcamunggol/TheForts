import { test } from 'node:test';
import assert from 'node:assert/strict';
import { slotKeysFor, spanHours } from '../../functions/lib/blocks.js';

const intersects = (a, b) => a.some((k) => b.includes(k));
const D = '2026-12-05', D1 = '2026-12-06';

test('slotKeysFor mapping', () => {
  assert.deepEqual(slotKeysFor('day', D, 1), [`${D}:AM`, `${D}:PM`]);
  assert.deepEqual(slotKeysFor('night', D, 1), [`${D}:NT`]);
  assert.deepEqual(slotKeysFor('event', D, 1), [`${D}:AM`, `${D}:PM`, `${D}:NT`]);
  assert.deepEqual(slotKeysFor('overnight', D, 2), [
    '2026-12-05:PM', '2026-12-05:NT', '2026-12-06:AM', '2026-12-06:PM', '2026-12-06:NT', '2026-12-07:AM'
  ]);
});
test('events ending the next day take the next-day parts they reach', () => {
  const ev = (end) => slotKeysFor('event', D, 1, D1, end);
  const day = [`${D}:AM`, `${D}:PM`, `${D}:NT`];
  assert.deepEqual(slotKeysFor('event', D, 1, D, '21:00'), day, 'same-day event');
  assert.deepEqual(ev('05:00'), day, 'ends by 5 AM: night part only');
  assert.deepEqual(ev('07:00'), [...day, `${D1}:AM`], '22 hours 9 AM – 7 AM');
  assert.deepEqual(ev('12:30'), [...day, `${D1}:AM`, `${D1}:PM`]);
  assert.deepEqual(ev('20:30'), [...day, `${D1}:AM`, `${D1}:PM`, `${D1}:NT`]);
  assert.deepEqual(slotKeysFor('day', D, 1, D1, '07:00'), [`${D}:AM`, `${D}:PM`], 'only events use the check-out');
});

test('spanHours wraps past midnight', () => {
  assert.equal(spanHours('09:00', '17:00'), 8);
  assert.equal(spanHours('09:00', '07:00'), 22);
  assert.equal(spanHours('15:30', '09:00'), 17.5);
  assert.equal(spanHours('09:00', '09:00'), 0);
});

test('flow C conflicts', () => {
  const day = (d) => slotKeysFor('day', d, 1);
  const night = (d) => slotKeysFor('night', d, 1);
  const event = (d) => slotKeysFor('event', d, 1);
  const over = (d) => slotKeysFor('overnight', d, 1);
  assert.equal(intersects(day(D), night(D)), false);
  assert.equal(intersects(over(D), day(D1)), true);
  assert.equal(intersects(over(D), event(D1)), true);
  assert.equal(intersects(over(D), night(D1)), false);
  assert.equal(intersects(over(D), over(D1)), false);
  assert.equal(intersects(over(D), night(D)), true);
  assert.equal(intersects(event(D), day(D)), true);
  assert.equal(intersects(event(D), night(D)), true);
  assert.equal(intersects(event(D), over(D)), true);
});
