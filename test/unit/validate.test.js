import { test } from 'node:test';
import assert from 'node:assert/strict';
import { v } from '../../functions/lib/validate.js';

const bad = (field) => (e) => e.status === 422 && e.code === 'VALIDATION' && e.details.field === field;

test('v.string trims and enforces max length', () => {
  assert.equal(v.string('  a  ', 'name'), 'a');
  assert.throws(() => v.string('x'.repeat(500), 'username', { max: 32 }), bad('username'));
});
test('v.string rejects non-strings, empty, and pattern mismatch', () => {
  assert.throws(() => v.string(5, 'n'), bad('n'));
  assert.throws(() => v.string(undefined, 'n'), bad('n'));
  assert.throws(() => v.string('   ', 'n'), bad('n'));
  assert.throws(() => v.string('AB', 'n', { pattern: /^[a-z]+$/ }), bad('n'));
  assert.equal(v.string('ab', 'n', { pattern: /^[a-z]+$/ }), 'ab');
  assert.equal(v.string('', 'n', { min: 0 }), '');
});
test('v.email lowercases and rejects invalid', () => {
  assert.equal(v.email(' A@B.co ', 'email'), 'a@b.co');
  assert.throws(() => v.email('nope', 'email'), bad('email'));
  assert.throws(() => v.email('a@b', 'email'), bad('email'));
  assert.throws(() => v.email('a b@c.co', 'email'), bad('email'));
  assert.throws(() => v.email(`${'a'.repeat(250)}@b.co`, 'email'), bad('email'));
  assert.throws(() => v.email(null, 'email'), bad('email'));
});
test('v.int accepts integers within range only', () => {
  assert.equal(v.int(5, 'n', { min: 1, max: 10 }), 5);
  assert.throws(() => v.int(1.5, 'n'), bad('n'));
  assert.throws(() => v.int('5', 'n'), bad('n'));
  assert.throws(() => v.int(NaN, 'n'), bad('n'));
  assert.throws(() => v.int(0, 'n', { min: 1 }), bad('n'));
  assert.throws(() => v.int(11, 'n', { max: 10 }), bad('n'));
});
test('v.bool accepts only booleans', () => {
  assert.equal(v.bool(false, 'b'), false);
  assert.equal(v.bool(true, 'b'), true);
  assert.throws(() => v.bool('true', 'b'), bad('b'));
  assert.throws(() => v.bool(1, 'b'), bad('b'));
});
test('v.oneOf accepts listed values only', () => {
  assert.equal(v.oneOf('a', 'k', ['a', 'b']), 'a');
  assert.throws(() => v.oneOf('c', 'k', ['a', 'b']), bad('k'));
});
