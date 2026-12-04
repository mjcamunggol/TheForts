// D1-backed fixed-window rate limits and login lockout.
import { clock } from './clock.js';
import { ApiError } from './http.js';
const LOCK_WINDOW_MS = 15 * 60 * 1000;
const PAIR_LIMIT = 5;
const IP_LIMIT = 30;

// 1 atomic UPSERT that returns the new count.
export async function hit(db, bucket, windowSeconds, limit) {
  const windowStart = Math.floor(clock.now().getTime() / 1000 / windowSeconds) * windowSeconds;
  const count = await db.prepare(
    `INSERT INTO rate_limits (bucket, window_start, count) VALUES (?, ?, 1)
     ON CONFLICT(bucket, window_start) DO UPDATE SET count = count + 1 RETURNING count`
  ).bind(bucket, windowStart).first('count');
  return { allowed: count <= limit, count };
}

// username must already be normalized (lowercase, trimmed) by the caller. 1 query.
// Wrong passwords (LOGIN_FAIL) and wrong 2FA/recovery codes (2FA_FAIL) both count.
export async function loginLocked(db, username, ip) {
  const since = new Date(Date.now() - LOCK_WINDOW_MS).toISOString();
  const row = await db.prepare(
    `SELECT COALESCE(SUM(CASE WHEN username_tried = ? THEN 1 ELSE 0 END), 0) AS pair_count, COUNT(*) AS ip_count
       FROM auth_events WHERE event IN ('LOGIN_FAIL','2FA_FAIL') AND ip = ? AND created_at >= ?`
  ).bind(username, ip, since).first();
  return row.pair_count >= PAIR_LIMIT || row.ip_count >= IP_LIMIT;
}

// Shared miss-only bucket for guessable gatepass references (P4-R7): only lookups that find nothing count,
// so live passes never consume it. guessCheck runs before the lookup (read-only), guessMiss after a miss.
const GUESS_LIMIT = 30;
const GUESS_WINDOW = 3600;
const guessBucket = (ip) => `pub-guess:${ip}`;
const tooMany = () => new ApiError(429, 'RATE_LIMITED', 'Too many requests. Please try again later.');

export async function guessCheck(db, ip) {
  const windowStart = Math.floor(clock.now().getTime() / 1000 / GUESS_WINDOW) * GUESS_WINDOW;
  const count = await db.prepare('SELECT count FROM rate_limits WHERE bucket = ? AND window_start = ?').bind(guessBucket(ip), windowStart).first('count');
  if (count > GUESS_LIMIT) throw tooMany();
}

// Returns the 404 for the caller to throw, or throws 429 when this miss pushes the IP over the limit.
export async function guessMiss(db, ip, message) {
  if (!(await hit(db, guessBucket(ip), GUESS_WINDOW, GUESS_LIMIT)).allowed) throw tooMany();
  return new ApiError(404, 'NOT_FOUND', message);
}
