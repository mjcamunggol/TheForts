import { test } from 'node:test';
import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import jsQR from 'jsqr';
import { qrMatrix, qrPng } from '../../functions/lib/qr.js';

test('round trip with jsQR', () => {
  for (const text of ['FORTS-482910', 'FORTS-100000', 'FORTS-999999']) {
    const m = qrMatrix(text);
    const S = 4, N = 21 + 8, W = N * S;
    const data = new Uint8ClampedArray(W * W * 4).fill(255);
    for (let y = 0; y < W; y++) for (let x = 0; x < W; x++) {
      const r = Math.floor(y / S) - 4, c = Math.floor(x / S) - 4;
      if (r >= 0 && r < 21 && c >= 0 && c < 21 && m[r * 21 + c]) {
        const i = (y * W + x) * 4;
        data[i] = data[i + 1] = data[i + 2] = 0;
      }
    }
    assert.equal(jsQR(data, W, W)?.data, text);
  }
});

test('rejects', () => {
  for (const t of ['forts-1', 'A'.repeat(21), '']) assert.throws(() => qrMatrix(t), RangeError);
});

test('png', async () => {
  const m = qrMatrix('FORTS-482910');
  const png = Buffer.from(await qrPng(m));
  assert.deepEqual([...png.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
  let off = 8;
  const idat = [];
  let seenIhdr = false;
  while (off < png.length) {
    const len = png.readUInt32BE(off);
    const type = png.toString('latin1', off + 4, off + 8);
    const body = png.subarray(off + 8, off + 8 + len);
    assert.equal(png.readUInt32BE(off + 8 + len), zlib.crc32(png.subarray(off + 4, off + 8 + len)), type);
    if (type === 'IHDR') {
      seenIhdr = true;
      assert.deepEqual([body.readUInt32BE(0), body.readUInt32BE(4), body[8], body[9]], [232, 232, 1, 0]);
    }
    if (type === 'IDAT') idat.push(body);
    off += 12 + len;
  }
  assert.ok(seenIhdr);
  assert.equal(idat.length, 1);
  const raw = zlib.inflateSync(idat[0]);
  assert.equal(raw.length, 232 * 30);
  for (let r = 0; r < 21; r++) for (let c = 0; c < 21; c++) {
    const x = 32 + 8 * c, y = 32 + 8 * r;
    const bit = (raw[y * 30 + 1 + (x >> 3)] >> (7 - (x & 7))) & 1;
    assert.equal(bit === 0, m[r * 21 + c] === 1);
  }
});
