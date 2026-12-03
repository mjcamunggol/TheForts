// WebCrypto-only primitives (Cloudflare Workers + Node). No node:crypto, no Buffer.
const subtle = globalThis.crypto.subtle;
const enc = new TextEncoder();

// Provisional pending the Task 3 spike (docs/superpowers/spikes/2026-12-spike-results.md).
export const DEFAULT_PBKDF2_ITERATIONS = 10000;

export const iterationsFrom = (env) => Number(env?.PBKDF2_ITERATIONS) || DEFAULT_PBKDF2_ITERATIONS;

const randomBytes = (n) => globalThis.crypto.getRandomValues(new Uint8Array(n));

function toBase64(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
  return btoa(s);
}
function fromBase64(str) {
  const s = atob(str);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

export function randomToken(bytes = 32) {
  return toBase64(randomBytes(bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export async function sha256Hex(text) {
  const digest = new Uint8Array(await subtle.digest('SHA-256', enc.encode(text)));
  let hex = '';
  for (const b of digest) hex += b.toString(16).padStart(2, '0');
  return hex;
}

export function timingSafeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

async function derive(password, salt, iterations) {
  const key = await subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, key, 256);
  return new Uint8Array(bits);
}

export async function hashPassword(password, iterations) {
  const salt = randomBytes(16);
  const hash = await derive(password, salt, iterations);
  return { hash: toBase64(hash), salt: toBase64(salt), iterations };
}

export async function verifyPassword(password, rec) {
  try {
    const iterations = Number(rec?.password_iterations);
    if (!Number.isInteger(iterations) || iterations < 1) return false;
    const salt = fromBase64(rec.password_salt);
    if (salt.length === 0) return false;
    const derived = toBase64(await derive(password, salt, iterations));
    return timingSafeEqual(derived, rec.password_hash);
  } catch {
    return false;
  }
}

export function sixDigitCode() {
  const limit = 4294967296 - (4294967296 % 1000000); // largest multiple of 1e6 <= 2^32
  const buf = new Uint32Array(1);
  do { globalThis.crypto.getRandomValues(buf); } while (buf[0] >= limit);
  return String(buf[0] % 1000000).padStart(6, '0');
}

const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
export function recoveryCode() {
  const bytes = randomBytes(8);
  let s = '';
  for (let i = 0; i < 8; i++) s += CROCKFORD[bytes[i] & 31];
  return `${s.slice(0, 4)}-${s.slice(4)}`;
}
