// POST /api/photos/:slot (raw image body) -> { slot, key, url }. KV 1 put (+1 delete of the old value) + D1: 1 read + batch of 2 (+ middleware auth).
// DELETE /api/photos/:slot -> { slot }; restores the built-in photo. D1: 1 read + batch of 2 (nothing if the slot is empty) + 1 KV delete.
import { ApiError, json } from '../../lib/http.js';
import { clientIp, requirePermission } from '../../lib/guard.js';
import { logStmt } from '../../lib/activity.js';
import { clock } from '../../lib/clock.js';
import { imageTypeOf } from '../../lib/imageType.js';
import { MAX_PHOTO_BYTES, PHOTO_SLOTS, photoUrl } from '../../lib/sitePhotos.js';

function guard(context) {
  const auth = requirePermission(context, 'site.manage');
  const { slot } = context.params;
  if (!PHOTO_SLOTS.includes(slot)) throw new ApiError(404, 'NOT_FOUND', 'Unknown photo slot');
  if (!context.env.PHOTOS) throw new ApiError(503, 'PHOTOS_UNAVAILABLE', 'Photo storage is not set up yet.');
  return { auth, slot, db: context.env.DB, kv: context.env.PHOTOS };
}
const current = async (db, slot) => (await db.prepare("SELECT json_extract(config_json, ?) AS k FROM site_config WHERE config_key = 'site_photos'").bind(`$."${slot}"`).first())?.k ?? null;
const tooLarge = () => new ApiError(413, 'PHOTO_TOO_LARGE', 'Photo must be 1.5 MB or smaller');

export async function onRequestPost(context) {
  const { auth, slot, db, kv } = guard(context);
  const { request } = context;
  if (Number(request.headers.get('Content-Length')) > MAX_PHOTO_BYTES) throw tooLarge();
  const bytes = new Uint8Array(await request.arrayBuffer());
  if (bytes.length > MAX_PHOTO_BYTES) throw tooLarge();
  const contentType = bytes.length ? imageTypeOf(bytes) : null;
  if (!contentType) throw new ApiError(422, 'VALIDATION', 'Photo must be a JPEG, PNG or WebP image', { field: 'photo' });

  const key = `${slot}/${crypto.randomUUID()}`;
  await kv.put(key, bytes, { metadata: { contentType } });
  try {
    const before = await current(db, slot);
    const path = `$."${slot}"`;
    // shortcut: two uploads to the SAME slot at the same instant can orphan one KV value; fine for one Admin, revisit if several staff edit photos.
    await db.batch([
      db.prepare(
        `INSERT INTO site_config (config_key, config_json, updated_at, is_public) VALUES ('site_photos', json_object(?, ?), ?, 1)
         ON CONFLICT(config_key) DO UPDATE SET config_json = json_set(config_json, ?, ?), updated_at = excluded.updated_at`
      ).bind(slot, key, clock.now().toISOString(), path, key),
      logStmt(db, { entityType: 'site_photo', entityId: slot, action: 'PHOTO_REPLACED', actor: auth.user, details: { slot, before, after: key }, ip: clientIp(request) }),
    ]);
    if (before) await kv.delete(before).catch(() => {});
  } catch (e) {
    await kv.delete(key).catch(() => {});
    throw e;
  }
  return json({ slot, key, url: photoUrl({ [slot]: key }, slot) });
}

export async function onRequestDelete(context) {
  const { auth, slot, db, kv } = guard(context);
  const before = await current(db, slot);
  if (!before) return json({ slot });
  await db.batch([
    db.prepare("UPDATE site_config SET config_json = json_remove(config_json, ?), updated_at = ? WHERE config_key = 'site_photos'").bind(`$."${slot}"`, clock.now().toISOString()),
    logStmt(db, { entityType: 'site_photo', entityId: slot, action: 'PHOTO_RESTORED', actor: auth.user, details: { slot, before }, ip: clientIp(context.request) }),
  ]);
  await kv.delete(before).catch(() => {});
  return json({ slot });
}
