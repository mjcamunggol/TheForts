// Fixed QR encoder: version 1 (21x21), EC level M, alphanumeric mode, mask 0.
// No mask search on purpose: the generic spike blew Workers Free's 10 ms CPU budget.
const N = 21;
const ALNUM = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ $%*+-./:';
const TEXT_RE = /^[0-9A-Z $%*+\-./:]{1,20}$/;
const FORMAT = 0b101010000010010; // EC level M + mask 0, BCH-coded and xor-masked

// GF(256), primitive polynomial 0x11D, and the degree-10 generator polynomial.
const EXP = new Uint8Array(512);
const LOG = new Uint8Array(256);
for (let i = 0, x = 1; i < 255; i++) {
  EXP[i] = EXP[i + 255] = x;
  LOG[x] = i;
  x <<= 1;
  if (x & 0x100) x ^= 0x11d;
}
const mul = (a, b) => (a && b ? EXP[LOG[a] + LOG[b]] : 0);
const GEN = (() => {
  let g = [1];
  for (let i = 0; i < 10; i++) {
    const n = new Array(g.length + 1).fill(0);
    g.forEach((c, j) => { n[j] ^= c; n[j + 1] ^= mul(c, EXP[i]); });
    g = n;
  }
  return g.slice(1); // leading coefficient is 1
})();

// Function-pattern template (finders, timing, format bits, dark module), built once.
const TPL = new Uint8Array(N * N);
const FN = new Uint8Array(N * N);
const setFn = (r, c, v) => { TPL[r * N + c] = v; FN[r * N + c] = 1; };
for (const [cr, cc] of [[3, 3], [3, 17], [17, 3]]) {
  for (let r = cr - 4; r <= cr + 4; r++) for (let c = cc - 4; c <= cc + 4; c++) {
    if (r < 0 || c < 0 || r >= N || c >= N) continue;
    const d = Math.max(Math.abs(r - cr), Math.abs(c - cc));
    setFn(r, c, d === 2 || d === 4 ? 0 : 1);
  }
}
for (let i = 8; i < 13; i++) { setFn(6, i, ~i & 1); setFn(i, 6, ~i & 1); }
{
  const b = (i) => (FORMAT >> i) & 1;
  for (let i = 0; i < 6; i++) setFn(i, 8, b(i));
  setFn(7, 8, b(6)); setFn(8, 8, b(7)); setFn(8, 7, b(8));
  for (let i = 9; i < 15; i++) setFn(8, 14 - i, b(i));
  for (let i = 0; i < 8; i++) setFn(8, N - 1 - i, b(i));
  for (let i = 8; i < 15; i++) setFn(N - 15 + i, 8, b(i));
  setFn(13, 8, 1);
}

export function qrMatrix(text) {
  if (typeof text !== 'string' || !TEXT_RE.test(text)) throw new RangeError('qr: text must be 1-20 chars of [0-9A-Z $%*+-./:]');

  // Bit stream -> 16 data codewords.
  const bits = [];
  const put = (v, n) => { for (let i = n - 1; i >= 0; i--) bits.push((v >> i) & 1); };
  put(0b0010, 4);
  put(text.length, 9);
  for (let i = 0; i < text.length; i += 2) {
    const a = ALNUM.indexOf(text[i]);
    if (i + 1 < text.length) put(a * 45 + ALNUM.indexOf(text[i + 1]), 11);
    else put(a, 6);
  }
  put(0, Math.min(4, 128 - bits.length));
  while (bits.length % 8) bits.push(0);
  const cw = new Uint8Array(26);
  for (let i = 0; i < bits.length; i++) cw[i >> 3] |= bits[i] << (7 - (i & 7));
  for (let i = bits.length >> 3, p = 0; i < 16; i++, p ^= 1) cw[i] = p ? 0x11 : 0xec;

  // Reed-Solomon remainder -> 10 EC codewords.
  const ec = new Uint8Array(10);
  for (let i = 0; i < 16; i++) {
    const f = cw[i] ^ ec[0];
    ec.copyWithin(0, 1);
    ec[9] = 0;
    for (let j = 0; j < 10; j++) ec[j] ^= mul(GEN[j], f);
  }
  cw.set(ec, 16);

  // Zigzag placement with mask 0 on data modules.
  const m = TPL.slice();
  let k = 0;
  for (let right = N - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    const up = ((right + 1) & 2) === 0;
    for (let v = 0; v < N; v++) for (let j = 0; j < 2; j++) {
      const c = right - j, r = up ? N - 1 - v : v;
      if (FN[r * N + c]) continue;
      m[r * N + c] = ((cw[k >> 3] >> (7 - (k & 7))) & 1) ^ ((r + c) % 2 === 0 ? 1 : 0);
      k++;
    }
  }
  return m;
}

const CRC = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let i = 0; i < 8; i++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  CRC[n] = c >>> 0;
}
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC[(c ^ buf[i]) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const out = new Uint8Array(12 + data.length);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  dv.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}

// 232x232, 1-bit grey: scale 8, 4-module border. Dark = bit 0, light = bit 1.
export async function qrPng(matrix) {
  const S = 8, W = (N + 8) * S, ROW = 1 + W / 8; // 232 px, 30 bytes per row
  const raw = new Uint8Array(W * ROW).fill(0xff);
  for (let r = 0; r < N; r++) {
    const y0 = (4 + r) * S;
    for (let c = 0; c < N; c++) {
      if (!matrix[r * N + c]) continue;
      for (let y = y0; y < y0 + S; y++) raw[y * ROW + 1 + 4 + c] = 0; // x is byte-aligned at scale 8
    }
    for (let y = y0; y < y0 + S; y++) raw[y * ROW] = 0; // filter byte
  }
  for (let y = 0; y < 4 * S; y++) { raw[y * ROW] = 0; raw[(W - 1 - y) * ROW] = 0; }
  const z = new Uint8Array(await new Response(new Blob([raw]).stream().pipeThrough(new CompressionStream('deflate'))).arrayBuffer());
  const ihdr = new Uint8Array(13);
  const dv = new DataView(ihdr.buffer);
  dv.setUint32(0, W); dv.setUint32(4, W); ihdr[8] = 1; // depth 1, colour type 0 already
  const parts = [new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', z), chunk('IEND', new Uint8Array(0))];
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}
