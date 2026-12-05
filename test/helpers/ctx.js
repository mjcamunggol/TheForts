import { json } from '../../functions/lib/http.js';

const MUTATING = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

export function makeContext({ method = 'GET', url = 'https://theforts.pages.dev/api/x', body, headers = {}, cookies = {}, env = {}, params = {}, handler } = {}) {
  const h = new Headers();
  if (MUTATING.has(method)) {
    h.set('Origin', new URL(url).origin);
    h.set('X-Forts-Request', '1');
  }
  for (const [k, v] of Object.entries(headers)) {
    if (v === null || v === undefined) h.delete(k);
    else h.set(k, v);
  }
  const cookie = Object.entries(cookies).map(([k, v]) => `${k}=${v}`).join('; ');
  if (cookie) h.set('Cookie', cookie);
  let payload;
  if (body !== undefined) {
    const raw = body instanceof Uint8Array || body instanceof ArrayBuffer;
    payload = raw || typeof body === 'string' ? body : JSON.stringify(body);
    if (!h.has('Content-Type')) h.set('Content-Type', raw ? 'application/octet-stream' : 'application/json');
  }
  const request = new Request(url, { method, headers: h, body: payload });
  const context = { request, env, params, data: {}, waitUntil: (p) => p };
  context.next = async () => (handler ? handler(context) : json({ ok: true }));
  return context;
}

// Runs a middleware array then `handler`, like Pages does. Returns { res, context, settle }:
// settle() awaits every promise the request passed to context.waitUntil.
export function runChain(chain, options = {}) {
  const context = makeContext(options);
  const tasks = [];
  context.waitUntil = (p) => { tasks.push(p); };
  const final = options.handler || (async () => json({ ok: true }));
  let i = 0;
  context.next = async () => (i < chain.length ? chain[i++](context) : final(context));
  return context.next().then((res) => ({ res, context, settle: () => Promise.all(tasks) }));
}
