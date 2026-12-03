import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizePhone } from '../../functions/lib/phone.js';

test('accepts PH mobile numbers in common formats', () => {
  for (const s of ['09171234567', '0917 123 4567', '0917-123-4567', '(0917) 123 4567', '+63 917 123 4567', '+639171234567', '639171234567', '63-917-123-4567']) {
    assert.equal(normalizePhone(s), '09171234567', s);
  }
});

test('rejects anything that is not a 09XXXXXXXXX mobile', () => {
  for (const s of ['12345', '', '0917123456', '091712345678', '08171234567', '+63 817 123 4567', '9171234567', '6309171234567', 'abc', '+1 917 123 4567']) {
    assert.equal(normalizePhone(s), null, s);
  }
  for (const x of [null, undefined, 9171234567, {}, []]) assert.equal(normalizePhone(x), null);
});
