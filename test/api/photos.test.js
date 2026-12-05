import { test } from 'node:test';
import assert from 'node:assert/strict';
import { onRequestPost as upload, onRequestDelete as restore } from '../../functions/api/photos/[slot].js';
import { onRequestGet as serve } from '../../functions/api/public/photos/[slot]/[id].js';
import { MAX_PHOTO_BYTES } from '../../functions/lib/sitePhotos.js';
import { createTestDb } from '../helpers/d1.js';
import { createKv } from '../helpers/kv.js';
import { call, makeEnv, seedUser, sessionFor, cookieOf, staffCookie, BASE } from '../helpers/api.js';

const pad = (head, n = 1024) => { const b = new Uint8Array(n); b.set(head); return b; };
const JPEG = pad([0xff, 0xd8, 0xff, 0xe0]);
const PNG = pad([0x89, 0x50, 0x4e, 0x47]);
const WEBP = pad([...'RIFF'].map((c) => c.charCodeAt(0)).concat([0, 0, 0, 0], [...'WEBP'].map((c) => c.charCodeAt(0))));
const H = { Origin: BASE, 'X-Forts-Request': '1', 'Content-Type': 'image/jpeg' };

async function setup(extraEnv = true) {
  const db = createTestDb();
  const kv = createKv();
  const cookies = cookieOf(await sessionFor(db, await seedUser(db, { username: 'owner', password: 'a-long-password-1' })));
  return { db, kv, cookies, env: makeEnv(db, extraEnv ? { PHOTOS: kv } : {}) };
}
const up = (s, slot, body, headers = {}) => call(upload, { path: `/api/photos/${slot}`, body, env: s.env, cookies: s.cookies, params: { slot }, headers: { ...H, ...headers } });
const del = (s, slot) => call(restore, { path: `/api/photos/${slot}`, method: 'DELETE', env: s.env, cookies: s.cookies, params: { slot } });
const photos = async (db) => JSON.parse((await db.prepare("SELECT config_json FROM site_config WHERE config_key = 'site_photos'").first())?.config_json ?? 'null');
const logs = (db, action) => db.prepare('SELECT * FROM activity_log WHERE action = ?').bind(action).all().then((r) => r.results);

test('upload: 401 without session, 403 without site.manage, 200 for Admin', async () => {
  const s = await setup();
  const o = { path: '/api/photos/cover', body: JPEG, env: s.env, params: { slot: 'cover' }, headers: H };
  assert.equal((await call(upload, o)).status, 401);
  assert.equal((await call(upload, { ...o, cookies: await staffCookie(s.db, []) })).status, 403);
  assert.equal((await call(upload, { ...o, cookies: s.cookies })).status, 200);
});

test('upload stores bytes in KV, sets site_photos, logs PHOTO_REPLACED', async () => {
  const s = await setup();
  const res = await up(s, 'cover', JPEG);
  const body = await res.json();
  assert.match(body.key, /^cover\/[0-9a-f-]{36}$/);
  assert.deepEqual(body, { slot: 'cover', key: body.key, url: `/api/public/photos/${body.key}` });
  assert.deepEqual(s.kv.data.get(body.key).metadata, { contentType: 'image/jpeg' });
  assert.deepEqual(await photos(s.db), { cover: body.key });
  const l = await logs(s.db, 'PHOTO_REPLACED');
  assert.equal(l.length, 1);
  assert.deepEqual(JSON.parse(l[0].details_json), { slot: 'cover', before: null, after: body.key });
});

test('PNG and WebP are accepted with their own type', async () => {
  const s = await setup();
  const a = await (await up(s, 'cover', PNG)).json();
  const b = await (await up(s, 'room-vista', WEBP)).json();
  assert.equal(s.kv.data.get(a.key).metadata.contentType, 'image/png');
  assert.equal(s.kv.data.get(b.key).metadata.contentType, 'image/webp');
});

test('replace deletes the old key', async () => {
  const s = await setup();
  const first = await (await up(s, 'room-vista', JPEG)).json();
  const second = await (await up(s, 'room-vista', PNG)).json();
  assert.deepEqual([...s.kv.data.keys()], [second.key]);
  const l = await logs(s.db, 'PHOTO_REPLACED');
  assert.equal(JSON.parse(l[1].details_json).before, first.key);
});

test('two slots in a row both stick', async () => {
  const s = await setup();
  const a = await (await up(s, 'cover', JPEG)).json();
  const b = await (await up(s, 'amenity-pool', JPEG)).json();
  assert.deepEqual(await photos(s.db), { cover: a.key, 'amenity-pool': b.key });
});

test('refuses unknown slot, SVG, text and empty body; nothing written', async () => {
  const s = await setup();
  const e404 = await up(s, 'nope', JPEG);
  assert.equal(e404.status, 404);
  assert.equal((await e404.json()).error.code, 'NOT_FOUND');
  for (const body of [new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"></svg>'), new TextEncoder().encode('hello'), new Uint8Array(0)]) {
    const res = await up(s, 'cover', body);
    assert.equal(res.status, 422);
    assert.equal((await res.json()).error.code, 'VALIDATION');
  }
  assert.equal(s.kv.data.size, 0);
});

test('oversize body is 413 even when Content-Length is missing or small', async () => {
  const s = await setup();
  const big = pad(JPEG, MAX_PHOTO_BYTES + 1);
  for (const headers of [{}, { 'Content-Length': '10' }]) {
    const res = await up(s, 'cover', big, headers);
    assert.equal(res.status, 413);
    assert.equal((await res.json()).error.code, 'PHOTO_TOO_LARGE');
  }
  assert.equal(s.kv.data.size, 0);
});

test('D1 failure removes the new KV value', async () => {
  const s = await setup();
  const old = await (await up(s, 'cover', JPEG)).json();
  const db = Object.create(s.db);
  db.batch = async () => { throw new Error('boom'); };
  s.env.DB = db;
  const res = await up(s, 'cover', PNG);
  assert.equal(res.status, 500);
  assert.deepEqual([...s.kv.data.keys()], [old.key]);
  assert.deepEqual(await photos(s.db), { cover: old.key });
});

test('no PHOTOS binding: upload 503 PHOTOS_UNAVAILABLE, public GET 404', async () => {
  const s = await setup(false);
  const res = await up(s, 'cover', JPEG);
  assert.equal(res.status, 503);
  assert.equal((await res.json()).error.code, 'PHOTOS_UNAVAILABLE');
  const id = '00000000-0000-0000-0000-000000000000';
  assert.equal((await call(serve, { path: `/api/public/photos/cover/${id}`, method: 'GET', env: s.env, params: { slot: 'cover', id } })).status, 404);
});

test('restore removes slot and KV key and logs; empty slot is 200 with no log', async () => {
  const s = await setup();
  const a = await (await up(s, 'cover', JPEG)).json();
  const b = await (await up(s, 'room-vista', JPEG)).json();
  assert.equal((await del(s, 'cover')).status, 200);
  assert.deepEqual(await photos(s.db), { 'room-vista': b.key });
  assert.deepEqual([...s.kv.data.keys()], [b.key]);
  const l = await logs(s.db, 'PHOTO_RESTORED');
  assert.deepEqual(JSON.parse(l[0].details_json), { slot: 'cover', before: a.key });
  assert.equal((await del(s, 'cover')).status, 200);
  assert.equal((await logs(s.db, 'PHOTO_RESTORED')).length, 1);
});

test('public GET serves bytes with stored type, immutable cache and nosniff; unknown and malformed ids 404', async () => {
  const s = await setup();
  const { key } = await (await up(s, 'cover', PNG)).json();
  const [slot, id] = key.split('/');
  const get = (sl, i) => call(serve, { path: `/api/public/photos/${sl}/${i}`, method: 'GET', env: s.env, params: { slot: sl, id: i } });
  const res = await get(slot, id);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('Content-Type'), 'image/png');
  assert.equal(res.headers.get('Cache-Control'), 'public, max-age=31536000, immutable');
  assert.equal(res.headers.get('X-Content-Type-Options'), 'nosniff');
  assert.deepEqual(new Uint8Array(await res.arrayBuffer()), PNG);
  assert.equal((await get(slot, '11111111-1111-1111-1111-111111111111')).status, 404);
  await s.kv.put('cover/../x', PNG, { metadata: { contentType: 'image/png' } });
  await s.kv.put('nope/' + id, PNG, { metadata: { contentType: 'image/png' } });
  assert.equal((await get(slot, '../x')).status, 404);
  assert.equal((await get('nope', id)).status, 404);
});
