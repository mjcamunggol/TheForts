// GET /api/public/photos/:slot/:id -> the stored photo bytes. No D1; 1 KV read on a cache miss.
import { ApiError } from '../../../../lib/http.js';
import { PHOTO_SLOTS } from '../../../../lib/sitePhotos.js';

export async function onRequestGet(context) {
  const { request, env, params } = context;
  const { slot, id } = params;
  const notFound = () => new ApiError(404, 'NOT_FOUND', 'Photo not found');
  if (!PHOTO_SLOTS.includes(slot) || !/^[0-9a-f-]{36}$/.test(id) || !env.PHOTOS) throw notFound();
  const cache = globalThis.caches?.default;
  const hit = await cache?.match(request);
  if (hit) return hit;
  const { value, metadata } = await env.PHOTOS.getWithMetadata(`${slot}/${id}`, 'arrayBuffer');
  if (!value) throw notFound();
  const res = new Response(value, {
    headers: { 'Content-Type': metadata?.contentType || 'application/octet-stream', 'Cache-Control': 'public, max-age=31536000, immutable', 'X-Content-Type-Options': 'nosniff' },
  });
  if (cache) context.waitUntil(cache.put(request, res.clone()));
  return res;
}
