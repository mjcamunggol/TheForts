// Local booking smoke test against `wrangler pages dev` (default http://localhost:8788). Usage: node scripts/smoke-booking.mjs
// The booking it creates stays in the local DB.
const BASE = process.env.BASE || 'http://localhost:8788';
const ORIGIN = new URL(BASE).origin;

async function call(method, path, body) {
  const headers = { Origin: ORIGIN, 'X-Forts-Request': '1', Accept: 'application/json' };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(BASE + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  let data = null;
  try { data = await res.json(); } catch { /* no body */ }
  return { status: res.status, data };
}

let failed = false;
function check(label, cond, res) {
  if (cond) return console.log(`PASS ${label}`);
  failed = true;
  console.error(`FAIL ${label} (status ${res?.status}, body ${JSON.stringify(res?.data)})`);
}

// 30-330 days ahead (random, so reruns do not collide with earlier smoke bookings), Manila date (UTC+8)
const checkInDate = new Date(Date.now() + 8 * 3600e3 + (30 + Math.floor(Math.random() * 300)) * 86400e3).toISOString().slice(0, 10);
const stay = { packageId: 'overnight-family', checkInDate, nights: 1, guestCount: 8 };

const boot = await call('GET', '/api/public/bootstrap');
check('bootstrap returns 9 packages', boot.status === 200 && boot.data?.siteConfig?.packages?.length === 9, boot);

const quote = await call('POST', '/api/public/quote', stay);
check('quote is available with a positive price', quote.status === 200 && quote.data?.available === true && quote.data?.quote?.finalPrice > 0, quote);

const create = { ...stay, guestName: 'Smoke Test', guestEmail: 'smoke@example.com', guestPhone: '09170000000', turnstileToken: 'XXXX.DUMMY.TOKEN.XXXX' };
const made = await call('POST', '/api/public/bookings', create);
check('create returns 201 PENDING with a gatepass code', made.status === 201 && made.data?.status === 'PENDING' && !!made.data?.gatepassCode, made);

const code = made.data?.gatepassCode;
const track = code ? await call('GET', `/api/public/track?code=${encodeURIComponent(code)}`) : null;
check('track shows PENDING', track?.status === 200 && track.data?.status === 'PENDING', track);

const again = await call('POST', '/api/public/bookings', create);
check('second identical create is 409 SLOT_TAKEN', again.status === 409 && again.data?.error?.code === 'SLOT_TAKEN', again);

console.log(`Booking ${made.data?.reference ?? '(none)'} was left in the local DB.`);
process.exit(failed ? 1 : 0);
