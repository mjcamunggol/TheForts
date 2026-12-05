import { test } from 'node:test';
import assert from 'node:assert/strict';
import { csvCell, csvRow } from '../../functions/lib/csv.js';

test('csvCell neutralises formulas', () => {
  assert.equal(csvCell('=HYPERLINK("x")'), '"\'=HYPERLINK(""x"")"');
  assert.equal(csvCell('+63917'), "'+63917");
  assert.equal(csvCell('-5'), "'-5");
  assert.equal(csvCell(-5), '-5');
  assert.equal(csvCell('@a'), "'@a");
});

test('csvCell quotes and blanks', () => {
  assert.equal(csvCell('a,b'), '"a,b"');
  assert.equal(csvCell(null), '');
  assert.equal(csvCell(undefined), '');
  assert.equal(csvCell(12500), '12500');
  assert.equal(csvRow(['a', 'b,c', null]), 'a,"b,c",\r\n');
});
