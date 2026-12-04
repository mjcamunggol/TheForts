import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeGatepassCode } from '../../functions/lib/gatepass.js';

test('normalizeGatepassCode accepts the reference in any common form', () => {
  for (const s of ['FORTS-482910', ' forts 482910 ', 'FORTS482910', '482910']) assert.equal(normalizeGatepassCode(s), 'FORTS-482910', s);
});

test('normalizeGatepassCode rejects everything else', () => {
  for (const s of ['FORTS-48291', 'K7QM-3XRP-9DTA', '', null, 123456, undefined, 'FORTS-4829100']) assert.equal(normalizeGatepassCode(s), null, String(s));
});
