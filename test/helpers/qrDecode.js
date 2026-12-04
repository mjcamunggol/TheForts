// Inflates a 1-bit greyscale PNG (as qrPng makes it) and decodes it with jsQR; returns the text or undefined.
import zlib from 'node:zlib';
import jsQR from 'jsqr';

export function decodeQrPng(bytes) {
  const png = Buffer.from(bytes);
  const idat = [];
  let w = 0;
  for (let off = 8; off < png.length;) {
    const len = png.readUInt32BE(off);
    const type = png.toString('latin1', off + 4, off + 8);
    if (type === 'IHDR') w = png.readUInt32BE(off + 8);
    if (type === 'IDAT') idat.push(png.subarray(off + 8, off + 8 + len));
    off += 12 + len;
  }
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const stride = Math.ceil(w / 8) + 1;
  const data = new Uint8ClampedArray(w * w * 4).fill(255);
  for (let y = 0; y < w; y++) for (let x = 0; x < w; x++) {
    if (!((raw[y * stride + 1 + (x >> 3)] >> (7 - (x & 7))) & 1)) {
      const i = (y * w + x) * 4;
      data[i] = data[i + 1] = data[i + 2] = 0;
    }
  }
  return jsQR(data, w, w)?.data;
}
