// Gatepass codes: 12 Crockford base32 chars shown as XXXX-XXXX-XXXX (WebCrypto only).
import { CROCKFORD, sha256Hex } from './crypto.js';
import { ApiError } from './http.js';

const LEN = 12;
const subtle = globalThis.crypto.subtle;
const groups = (s) => s.match(/.{4}/g).join('-');

export function newGatepassCode() {
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(LEN));
  let s = '';
  for (let i = 0; i < LEN; i++) s += CROCKFORD[bytes[i] & 31]; // 256 % 32 = 0: unbiased
  return groups(s);
}

export function normalizeGatepassCode(input) {
  if (typeof input !== 'string') return null;
  const s = input.toUpperCase().replace(/[^0-9A-Z]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1');
  if (s.length !== LEN || [...s].some((c) => !CROCKFORD.includes(c))) return null;
  return groups(s);
}

export const gatepassHash = (canonical) => sha256Hex(canonical);

const configError = () => new ApiError(503, 'CONFIG', 'Gatepass key is not configured');

async function importKey(env) {
  let raw;
  try {
    const s = atob(env?.GATEPASS_KEY ?? '');
    raw = Uint8Array.from(s, (c) => c.charCodeAt(0));
  } catch {
    throw configError();
  }
  if (raw.length !== 32) throw configError();
  return subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
}

export async function encryptGatepass(env, canonical) {
  const key = await importKey(env);
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(canonical)));
  const out = new Uint8Array(12 + ct.length);
  out.set(iv); out.set(ct, 12);
  let s = '';
  for (const b of out) s += String.fromCharCode(b);
  return btoa(s);
}

export async function decryptGatepass(env, enc) {
  const key = await importKey(env);
  const all = Uint8Array.from(atob(enc), (c) => c.charCodeAt(0));
  const pt = await subtle.decrypt({ name: 'AES-GCM', iv: all.slice(0, 12) }, key, all.slice(12));
  return new TextDecoder().decode(pt);
}
