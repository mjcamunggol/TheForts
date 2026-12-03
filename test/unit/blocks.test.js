import { test } from 'node:test';
import assert from 'node:assert/strict';
import { slotKeysFor, takenBlocksMap } from '../../functions/lib/blocks.js';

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
test('takenBlocksMap groups and sorts', () => {
  const m = takenBlocksMap([
    { slot_date: D, block: 'NT' }, { slot_date: D1, block: 'PM' },
    { slot_date: D, block: 'AM' }, { slot_date: D1, block: 'AM' }, { slot_date: D, block: 'PM' }
  ]);
  assert.deepEqual(m, { [D]: ['AM', 'PM', 'NT'], [D1]: ['AM', 'PM'] });
  assert.deepEqual(takenBlocksMap([]), {});
});
