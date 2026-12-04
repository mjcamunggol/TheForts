// Staff-side smoke test against a deployed site (default: the v2-backend preview).
// Usage: node scripts/smoke-staff.mjs   (optional env SMOKE_BASE; SMOKE_KEEP=1 skips the final cancel)
// Prompts in the terminal for the admin username, password (hidden) and the 2FA code or a recovery code.
// Nothing secret is printed. Creates one walk-in booking, uploads a receipt, signs the waiver, records the
// deposit, sells 1 charcoal on it (each run lowers preview charcoal stock by 1; cancelling does not restore stock), confirms, exercises the gate and operations endpoints, edits the notes, then cancels it, so it leaves no dates blocked.
import { createInterface } from 'node:readline';
import { randomUUID } from 'node:crypto';

const BASE = process.env.SMOKE_BASE || 'https://v2-backend.theforts.pages.dev';
const ORIGIN = new URL(BASE).origin;
const jar = new Map();

async function call(method, path, body, extraHeaders = {}) {
  const headers = { Origin: ORIGIN, 'X-Forts-Request': '1', Accept: 'application/json', ...extraHeaders };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (jar.size) headers.Cookie = [...jar].map(([k, v]) => `${k}=${v}`).join('; ');
  const t0 = Date.now();
  const res = await fetch(BASE + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const ms = Date.now() - t0;
  for (const sc of res.headers.getSetCookie()) {
    const [pair, ...attrs] = sc.split(';');
    const i = pair.indexOf('=');
    const name = pair.slice(0, i).trim();
    const value = pair.slice(i + 1).trim();
    if (attrs.some((a) => /^\s*max-age=0\s*$/i.test(a)) || value === '') jar.delete(name); else jar.set(name, value);
  }
  const type = res.headers.get('content-type') || '';
  let data = null;
  if (type.includes('json')) { try { data = await res.json(); } catch { /* empty */ } } else data = new Uint8Array(await res.arrayBuffer());
  return { status: res.status, data, type, ms, headers: res.headers };
}

let failed = 0;
function check(label, cond, res) {
  if (cond) return console.log(`PASS ${label} (${res?.ms ?? '-'} ms)`);
  failed++;
  // Error bodies carry codes, not secrets; booking bodies are not printed.
  console.error(`FAIL ${label} (status ${res?.status}, error ${JSON.stringify(res?.data?.error ?? null)})`);
}

function ask(question, { hidden = false } = {}) {
  const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
  if (hidden) rl._writeToOutput = (s) => { if (s.includes(question)) process.stdout.write(s); };
  return new Promise((resolve) => rl.question(question, (a) => { rl.close(); if (hidden) process.stdout.write('\n'); resolve(a.trim()); }));
}

// 60-330 days ahead (random so reruns don't collide), Manila date.
const checkInDate = new Date(Date.now() + 8 * 3600e3 + (60 + Math.floor(Math.random() * 270)) * 86400e3).toISOString().slice(0, 10);
// Smallest JPEG-shaped payload: the server checks the FF D8 FF magic bytes, not that the image renders.
const jpeg = new Uint8Array(1024).fill(0x20); jpeg.set([0xff, 0xd8, 0xff, 0xe0]);
const image = 'data:image/jpeg;base64,' + Buffer.from(jpeg).toString('base64');

console.log(`Staff smoke against ${BASE}`);
const username = await ask('Admin username: ');
const password = await ask('Admin password (hidden): ', { hidden: true });
let r = await call('POST', '/api/auth/login', { username, password });
// 503 EMAIL_FAILED still sets the 2FA cookie, so a recovery code can finish the login.
const emailFailed = r.status === 503 && r.data?.error?.code === 'EMAIL_FAILED';
check('login asks for 2FA', (r.status === 200 && r.data?.step === '2fa') || emailFailed, r);
if (emailFailed) console.log('     the login email was not sent: use a recovery code below');
else if (r.status !== 200) process.exit(1);
const code = await ask('Code from the login email (6 digits) or a recovery code: ');
r = /^\d{6}$/.test(code.replace(/\s+/g, ''))
  ? await call('POST', '/api/auth/verify-2fa', { code })
  : await call('POST', '/api/auth/recovery-code', { code });
check('2FA completes login', r.status === 200 && r.data?.step === 'done', r);
if (r.status !== 200) process.exit(1);
const guestEmail = await ask('Guest email for the test emails (Enter to skip): ');

const createKey = randomUUID();
const createBody = {
  packageId: 'overnight-family', checkInDate, nights: 1, guestCount: 8,
  guestName: 'Staff Smoke', guestPhone: '09170000000', guestEmail: guestEmail || undefined, source: 'OTHER',
};
r = await call('POST', '/api/bookings', createBody, { 'Idempotency-Key': createKey });
check('manual create → 201 PENDING', r.status === 201 && r.data?.status === 'PENDING' && !!r.data?.gatepassCode, r);
const ref = r.data?.reference;
const gatepass = r.data?.gatepassCode;
const deposit = r.data?.money?.requiredDeposit;
if (!ref) process.exit(1);
console.log(`     booking ${ref} on ${checkInDate}`);
r = await call('POST', '/api/bookings', createBody, { 'Idempotency-Key': createKey });
check('manual create retry → 200 same booking', r.status === 200 && r.data?.reference === ref, r);

r = await call('GET', `/api/bookings/${ref}`);
check('booking detail', r.status === 200 && r.data?.booking?.reference === ref, r);

r = await call('POST', '/api/public/track/receipt', { code: gatepass, image, method: 'GCASH', reference: 'SMOKE' });
check('guest receipt upload → 201', r.status === 201 && r.data?.receiptsUploaded === 1, r);
r = await call('GET', `/api/bookings/${ref}`);
const receiptId = r.data?.receipts?.[0]?.id;
r = receiptId ? await call('GET', `/api/bookings/${ref.toLowerCase()}/receipts/${receiptId}`) : r;
check('staff receipt view returns the same bytes', r.status === 200 && r.type === 'image/jpeg' && r.data?.length === jpeg.length
  && r.data.every((b, i) => b === jpeg[i]) && r.headers.get('x-content-type-options') === 'nosniff', r);

r = await call('POST', '/api/public/track/waiver', { code: gatepass, signerName: 'Staff Smoke' });
check('guest waiver → 200', r.status === 200 && !!r.data?.waiverSignedAt, r);

const payKey = randomUUID();
r = await call('POST', `/api/bookings/${ref}/payments`, { amount: deposit, method: 'CASH', notes: 'smoke test' }, { 'Idempotency-Key': payKey });
check('record deposit → 201', r.status === 201 && r.data?.payment?.amount === deposit, r);
const paymentId = r.data?.payment?.id;
r = await call('POST', `/api/bookings/${ref}/payments`, { amount: deposit, method: 'CASH', notes: 'smoke test' }, { 'Idempotency-Key': payKey });
check('payment retry → 200 same payment', r.status === 200 && r.data?.payment?.id === paymentId, r);

r = await call('POST', `/api/bookings/${ref}/confirm`, {});
check('confirm → CONFIRMED', r.status === 200 && r.data?.status === 'CONFIRMED', r);

r = await call('POST', '/api/gatepass/validate', { code: ref });
check('gatepass validate → OUTSIDE_WINDOW', r.status === 200 && r.data?.verdict === 'OUTSIDE_WINDOW', r);
r = await call('GET', `/api/public/qr.png?code=${ref}`);
check('qr.png → 200 image/png', r.status === 200 && r.type.startsWith('image/png'), r);
r = await call('GET', `/api/operations/arrivals?from=${checkInDate}`);
check('arrivals lists the booking', r.status === 200 && Array.isArray(r.data?.items) && r.data.items.some((i) => i.reference === ref), r);
r = await call('PATCH', `/api/bookings/${ref}/operations`, { floaterDepositStatus: 'held' });
check('floater deposit → held', r.status === 200 && r.data?.floaterDepositStatus === 'held', r);
r = await call('POST', `/api/bookings/${ref}/addons`, { itemKey: 'charcoal', qty: 1 });
check('add-on charcoal → 201', r.status === 201, r);
r = await call('POST', `/api/bookings/${ref}/complete`, {});
check('complete future stay → 422 NOT_STARTED', r.status === 422 && r.data?.error?.code === 'NOT_STARTED', r);

r = await call('PATCH', `/api/bookings/${ref}`, { internalNotes: 'Staff smoke test booking' });
check('edit notes → 200', r.status === 200 && r.data?.booking?.reference === ref, r);

r = await call('GET', `/api/bookings/${ref}/activity`);
check('activity history', r.status === 200 && Array.isArray(r.data?.items) && r.data.items.length >= 5, r);

// SMOKE_KEEP=1 leaves the booking CONFIRMED so the emailed QR still loads (for the phone-scan check).
const keep = !!process.env.SMOKE_KEEP;
if (!keep) {
  r = await call('POST', `/api/bookings/${ref}/cancel`, { reason: 'Smoke test cleanup' });
  check('cancel → CANCELLED', r.status === 200 && r.data?.status === 'CANCELLED', r);
  r = await call('GET', `/api/public/qr.png?code=${ref}`);
  check('qr.png after cancel → 404', r.status === 404, r);
  r = await call('POST', '/api/gatepass/validate', { code: ref });
  check('validate after cancel → NOT_FOUND', r.status === 200 && r.data?.verdict === 'NOT_FOUND', r);
}

r = await call('GET', '/api/email-outbox');
check('dead-email list readable', r.status === 200 && Array.isArray(r.data?.items), r);

r = await call('POST', '/api/auth/logout', {});
check('logout', r.status === 200 || r.status === 204, r);

console.log(failed ? `${failed} check(s) failed.`
  : keep ? `All checks passed. Booking ${ref} is kept CONFIRMED (SMOKE_KEEP) and blocks ${checkInDate} on preview.`
    : `All checks passed. Booking ${ref} is cancelled; its dates are free.`);
process.exit(failed ? 1 : 0);
