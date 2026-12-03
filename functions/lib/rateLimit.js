// D1-backed fixed-window rate limits and login lockout.
const LOCK_WINDOW_MS = 15 * 60 * 1000;
const PAIR_LIMIT = 5;
const IP_LIMIT = 30;

// 1 atomic UPSERT + 1 read.
export async function hit(db, bucket, windowSeconds, limit) {
  const windowStart = Math.floor(Date.now() / 1000 / windowSeconds) * windowSeconds;
  await db.prepare(
    'INSERT INTO rate_limits (bucket, window_start, count) VALUES (?, ?, 1) ON CONFLICT(bucket, window_start) DO UPDATE SET count = count + 1'
  ).bind(bucket, windowStart).run();
  const count = await db.prepare('SELECT count FROM rate_limits WHERE bucket = ? AND window_start = ?').bind(bucket, windowStart).first('count');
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
