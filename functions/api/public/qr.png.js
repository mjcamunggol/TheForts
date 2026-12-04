// GET /api/public/qr.png?code=FORTS-######: the gatepass QR for a live booking, as a PNG for email <img>.
import { clientIp } from '../../lib/guard.js';
import { normalizeGatepassCode } from '../../lib/gatepass.js';
import { ApiError } from '../../lib/http.js';
import { hit } from '../../lib/rateLimit.js';
import { qrMatrix, qrPng } from '../../lib/qr.js';

export async function onRequestGet({ request, env }) {
  const code = normalizeGatepassCode(new URL(request.url).searchParams.get('code') || '');
  if (!code) throw new ApiError(404, 'NOT_FOUND', 'Not found');
  if (!(await hit(env.DB, `pub-qr:${clientIp(request)}`, 60, 60)).allowed) {
    throw new ApiError(429, 'RATE_LIMITED', 'Too many requests. Please try again later.');
  }
  const row = await env.DB.prepare("SELECT 1 AS ok FROM bookings WHERE gatepass_code = ? AND status IN ('PENDING','CONFIRMED')").bind(code).first();
  if (!row) throw new ApiError(404, 'NOT_FOUND', 'Not found');
  return new Response(await qrPng(qrMatrix(code)), {
    headers: { 'Content-Type': 'image/png', 'Cache-Control': 'public, max-age=3600', 'X-Content-Type-Options': 'nosniff' },
  });
}
