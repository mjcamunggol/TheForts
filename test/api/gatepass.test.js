import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { onRequestPost as validate } from '../../functions/api/gatepass/validate.js';
import { onRequestPost as accept } from '../../functions/api/gatepass/accept.js';
import { onRequestPost as reject } from '../../functions/api/gatepass/reject.js';
import { onRequestPost as reverse } from '../../functions/api/bookings/[ref]/admissions/[id]/reverse.js';
import { createTestDb } from '../helpers/d1.js';
import { countStatements } from '../helpers/countDb.js';
import { call, staffCookie } from '../helpers/api.js';
import { bookingEnv, fixedClock, seedBooking } from '../helpers/booking.js';

let restore;
beforeEach(() => { restore = fixedClock('2026-12-10T01:00:00.000Z'); }); // 09:00 Manila
afterEach(() => restore());

const day = { packageId: 'day-tour', checkInDate: '2026-12-10', nights: 1, guestCount: 4 };
async function setup(perms = ['gatepass.validate'], status = 'CONFIRMED') {
  const db = createTestDb();
  const env = bookingEnv(db);
  const b = await seedBooking(db, env, { status, amountPaid: 1000, body: day });
  return { db, env, b, cookies: await staffCookie(db, perms, 'gate1') };
}
const post = (env, cookies, code, extra = {}) => call(validate, { path: '/api/gatepass/validate', body: { code }, env, cookies, ...extra });

test('validate OK for a confirmed booking in the window', async () => {
  const { env, b, cookies } = await setup();
  const res = await post(env, cookies, b.code);
  assert.equal(res.status, 200);
  const out = await res.json();
  assert.equal(out.verdict, 'OK');
  assert.equal(out.booking.reference, b.reference);
  assert.equal(out.admission, null);
  assert.deepEqual(out.window, { opensAt: '2026-12-09T22:00:00.000Z', closesAt: '2026-12-10T09:00:00.000Z' });
});

test('accepts a loosely typed code', async () => {
  const { env, b, cookies } = await setup();
  assert.equal((await (await post(env, cookies, b.reference.slice(6))).json()).verdict, 'OK');
});

test('validate reports an active admission', async () => {
  const { db, env, b, cookies } = await setup();
  const uid = await db.prepare('SELECT id FROM users WHERE username = ?').bind('gate1').first('id');
  await db.prepare("INSERT INTO gatepass_admissions (booking_id, action, guests_admitted, staff_user_id, created_at) VALUES (?, 'ACCEPTED', 3, ?, '2026-12-10T00:30:00.000Z')").bind(b.id, uid).run();
  const out = await (await post(env, cookies, b.code)).json();
  assert.equal(out.verdict, 'ALREADY_ADMITTED');
  assert.deepEqual(out.admission, { id: 1, staffUsername: 'gate1', at: '2026-12-10T00:30:00.000Z', guestsAdmitted: 3 });
});

test('NOT_CONFIRMED for PENDING', async () => {
  const { env, b, cookies } = await setup(undefined, 'PENDING');
  assert.equal((await (await post(env, cookies, b.code)).json()).verdict, 'NOT_CONFIRMED');
});

test('NOT_FOUND for garbage and for a cancelled booking\'s reference', async () => {
  const { env, b, cookies } = await setup(undefined, 'CANCELLED');
  for (const code of ['hello', '', null, b.reference]) {
    const out = await (await post(env, cookies, code)).json();
    assert.equal(out.verdict, 'NOT_FOUND');
    assert.equal(out.booking, null);
    assert.equal(out.window, null);
  }
});

test('collectible-only role sees collectible, no money', async () => {
  const { db, env, b } = await setup();
  const cookies = await staffCookie(db, ['gatepass.validate', 'operations.collectible'], 'gate2');
  const out = (await (await post(env, cookies, b.code)).json()).booking;
  assert.equal(typeof out.collectible, 'number');
  assert.equal(out.money, undefined);
  assert.equal(out.guestPhone, undefined);
});

test('no permission is 403, no session is 401', async () => {
  const { db, env, b } = await setup();
  assert.equal((await post(env, await staffCookie(db, ['bookings.view'], 'nogate'), b.code)).status, 403);
  assert.equal((await post(env, {}, b.code)).status, 401);
});

test('61st validate in a minute is 429', async () => {
  const { env, b, cookies } = await setup();
  for (let i = 0; i < 60; i++) assert.equal((await post(env, cookies, b.code)).status, 200);
  const res = await post(env, cookies, b.code);
  assert.equal(res.status, 429);
  assert.equal((await res.json()).error.code, 'RATE_LIMITED');
});

test('validate writes only the rate-limit row and stays within budget', async () => {
  const { db, env, b, cookies } = await setup();
  const before = await db.prepare('SELECT (SELECT COUNT(*) FROM activity_log) a, (SELECT COUNT(*) FROM gatepass_admissions) g, (SELECT COUNT(*) FROM bookings WHERE updated_at IS NOT NULL) b').first();
  const { db: counted, counter } = countStatements(db);
  assert.equal((await post(bookingEnv(counted), cookies, b.code)).status, 200);
  assert.ok(counter.n <= 10, `validate used ${counter.n}`);
  assert.deepEqual(await db.prepare('SELECT (SELECT COUNT(*) FROM activity_log) a, (SELECT COUNT(*) FROM gatepass_admissions) g, (SELECT COUNT(*) FROM bookings WHERE updated_at IS NOT NULL) b').first(), before);
});

const acc = (env, cookies, code, guestsAdmitted = 3) => call(accept, { path: '/api/gatepass/accept', body: { code, guestsAdmitted }, env, cookies });
const PERMS = ['gatepass.validate', 'gatepass.accept'];

test('accept records who and how many', async () => {
  const { db, env, b, cookies } = await setup(PERMS);
  const res = await acc(env, cookies, b.code, 3);
  assert.equal(res.status, 201);
  const out = await res.json();
  assert.equal(out.admission.staffUsername, 'gate1');
  assert.equal(out.admission.guestsAdmitted, 3);
  assert.equal(out.booking.reference, b.reference);
  const uid = await db.prepare('SELECT id FROM users WHERE username = ?').bind('gate1').first('id');
  const rows = (await db.prepare('SELECT * FROM gatepass_admissions').all()).results;
  assert.equal(rows.length, 1);
  assert.equal(rows[0].staff_user_id, uid);
  assert.equal(rows[0].guests_admitted, 3);
  const log = (await db.prepare("SELECT details_json FROM activity_log WHERE action = 'GATEPASS_ACCEPTED'").all()).results;
  assert.equal(log.length, 1);
  assert.deepEqual(JSON.parse(log[0].details_json), { guestsAdmitted: 3, bookedGuests: 4 });
});

test('parallel accepts: exactly one wins', async () => {
  const { env, b, cookies } = await setup(PERMS);
  const rs = await Promise.all([acc(env, cookies, b.code, 2), acc(env, cookies, b.code, 2)]);
  assert.deepEqual(rs.map((r) => r.status).sort(), [201, 409]);
  const loser = await rs.find((r) => r.status === 409).json();
  assert.equal(loser.error.code, 'ALREADY_ADMITTED');
  assert.equal(loser.error.details.staffUsername, 'gate1');
});

test('second accept later is 409 with who and when', async () => {
  const { db, env, b, cookies } = await setup(PERMS);
  await acc(env, cookies, b.code, 2);
  const res = await acc(env, cookies, b.code, 2);
  assert.equal(res.status, 409);
  const e = (await res.json()).error;
  assert.equal(e.code, 'ALREADY_ADMITTED');
  assert.deepEqual(e.details, { staffUsername: 'gate1', at: '2026-12-10T01:00:00.000Z', guestsAdmitted: 2 });
  assert.equal(await db.prepare('SELECT COUNT(*) n FROM gatepass_admissions').first('n'), 1);
});

test('accept PENDING is 409 INVALID_STATE', async () => {
  const { env, b, cookies } = await setup(PERMS, 'PENDING');
  const res = await acc(env, cookies, b.code);
  assert.equal(res.status, 409);
  const e = (await res.json()).error;
  assert.equal(e.code, 'INVALID_STATE');
  assert.equal(e.details.verdict, 'NOT_CONFIRMED');
});

test('accept unknown code is 404', async () => {
  const { env, cookies } = await setup(PERMS);
  assert.equal((await acc(env, cookies, 'hello')).status, 404);
});

test('accept outside the window is 422', async () => {
  const { env, b, cookies } = await setup(PERMS);
  restore();
  restore = fixedClock('2026-12-09T01:00:00.000Z');
  const res = await acc(env, cookies, b.code);
  assert.equal(res.status, 422);
  assert.equal((await res.json()).error.code, 'OUTSIDE_WINDOW');
});

test('guestsAdmitted outside 1-200 or non-integer is 422', async () => {
  const { env, b, cookies } = await setup(PERMS);
  for (const g of [0, 201, 1.5, '3', null]) {
    const res = await acc(env, cookies, b.code, g);
    assert.equal(res.status, 422, String(g));
    assert.equal((await res.json()).error.code, 'INVALID_INPUT');
  }
});

test('accept without permission is 403', async () => {
  const { db, env, b } = await setup(PERMS);
  assert.equal((await acc(env, await staffCookie(db, ['gatepass.validate'], 'nogate'), b.code)).status, 403);
});

test('accept stays within the statement budget', async () => {
  const { db, env, b, cookies } = await setup(PERMS);
  const { db: counted, counter } = countStatements(db);
  assert.equal((await acc(bookingEnv(counted), cookies, b.code)).status, 201);
  assert.ok(counter.n <= 15, `accept used ${counter.n}`);
});

// Runs `before` once, just ahead of the real batch, to simulate a rival acting after our pre-read.
const rivalEnv = (db, before) => bookingEnv({ prepare: (s) => db.prepare(s), exec: (s) => db.exec(s), batch: async (st) => { await before(); return db.batch(st); } });
const rivalRow = (db, bookingId) => db.prepare("INSERT INTO gatepass_admissions (booking_id, action, guests_admitted, staff_user_id, created_at) VALUES (?, 'ACCEPTED', 5, (SELECT id FROM users WHERE username = 'gate1'), '2026-12-10T01:00:00.000Z')").bind(bookingId).run();

test('a rival admission landing before our batch hits the unique index: 409 naming the rival, no log', async () => {
  const { db, env, b, cookies } = await setup(PERMS);
  const res = await acc(rivalEnv(db, () => rivalRow(db, b.id)), cookies, b.code, 2);
  assert.equal(res.status, 409);
  const e = (await res.json()).error;
  assert.equal(e.code, 'ALREADY_ADMITTED');
  assert.deepEqual(e.details, { staffUsername: 'gate1', at: '2026-12-10T01:00:00.000Z', guestsAdmitted: 5 });
  assert.equal(await db.prepare('SELECT COUNT(*) n FROM gatepass_admissions').first('n'), 1);
  assert.equal(await db.prepare("SELECT COUNT(*) n FROM activity_log WHERE action = 'GATEPASS_ACCEPTED'").first('n'), 0);
});

test('a 0-row insert never logs, even with a same-millisecond rival admission', async () => {
  const { db, env, b, cookies } = await setup(PERMS);
  const res = await acc(rivalEnv(db, async () => {
    await db.prepare('UPDATE bookings SET gatepass_code = NULL WHERE id = ?').bind(b.id).run();
    await rivalRow(db, b.id);
  }), cookies, b.code, 2);
  assert.equal(res.status, 409);
  assert.equal(await db.prepare("SELECT COUNT(*) n FROM activity_log WHERE action = 'GATEPASS_ACCEPTED'").first('n'), 0);
});

const REJ = ['gatepass.reject'];
const rej = (env, cookies, body) => call(reject, { path: '/api/gatepass/reject', body, env, cookies });
const rev = (env, cookies, ref, id, reason = 'wrong party') => call(reverse, { path: `/api/bookings/${ref}/admissions/${id}/reverse`, body: { reason }, env, cookies, params: { ref, id: String(id) } });
const count = (db, sql) => db.prepare(sql).first('n');

test('reject: an empty code does not shadow a valid reference', async () => {
  const { db, env, b, cookies } = await setup(REJ);
  assert.equal((await rej(env, cookies, { code: '', reference: b.reference, reason: 'Wrong date' })).status, 201);
  assert.equal((await db.prepare('SELECT booking_id FROM gatepass_admissions').first()).booking_id, b.id);
});

test('reject known booking: one REJECTED row, logged', async () => {
  const { db, env, b, cookies } = await setup(REJ);
  const res = await rej(env, cookies, { code: b.code, reason: 'Wrong date' });
  assert.equal(res.status, 201);
  assert.deepEqual(await res.json(), { rejected: true, reference: b.reference });
  const row = await db.prepare('SELECT * FROM gatepass_admissions').first();
  assert.equal(row.action, 'REJECTED');
  assert.equal(row.reason, 'Wrong date');
  assert.equal(row.booking_id, b.id);
  const log = await db.prepare("SELECT booking_id, details_json FROM activity_log WHERE action = 'GATEPASS_REJECTED'").first();
  assert.equal(log.booking_id, b.id);
  assert.deepEqual(JSON.parse(log.details_json), { reason: 'Wrong date' });
});

test('reject unknown reference: no admission row, one log row with NULL booking_id', async () => {
  const { db, env, cookies } = await setup(REJ);
  const res = await rej(env, cookies, { reference: 'forts-999999', reason: 'Not ours' });
  assert.equal(res.status, 201);
  assert.deepEqual(await res.json(), { rejected: true, reference: null });
  assert.equal(await count(db, 'SELECT COUNT(*) n FROM gatepass_admissions'), 0);
  const log = (await db.prepare("SELECT booking_id, details_json FROM activity_log WHERE action = 'GATEPASS_REJECTED'").all()).results;
  assert.equal(log.length, 1);
  assert.equal(log[0].booking_id, null);
  assert.deepEqual(JSON.parse(log[0].details_json), { reference: 'FORTS-999999', reason: 'Not ours' });
});

test('reject needs a code or reference and a 3-500 char reason', async () => {
  const { env, b, cookies } = await setup(REJ);
  assert.equal((await rej(env, cookies, { reason: 'no code' })).status, 422);
  assert.equal((await rej(env, cookies, { code: b.code, reason: 'ab' })).status, 422);
  assert.equal((await rej(env, cookies, { code: b.code, reason: 'x'.repeat(501) })).status, 422);
});

test('reject without permission is 403 and stays within budget', async () => {
  const { db, env, b, cookies } = await setup(REJ);
  assert.equal((await rej(env, await staffCookie(db, ['gatepass.accept'], 'nope'), { code: b.code, reason: 'abc' })).status, 403);
  const { db: counted, counter } = countStatements(db);
  assert.equal((await rej(bookingEnv(counted), cookies, { code: b.code, reason: 'abc' })).status, 201);
  assert.ok(counter.n <= 15, `reject used ${counter.n}`);
});

test('reverse with a non-numeric admission id is 404', async () => {
  const { env, b, cookies } = await setup(['gatepass.reverse']);
  assert.equal((await rev(env, cookies, b.reference, 'abc')).status, 404);
});

test('reverse then accept again succeeds; the original row is kept', async () => {
  const { db, env, b, cookies } = await setup([...PERMS, 'gatepass.reverse']);
  assert.equal((await acc(env, cookies, b.code)).status, 201);
  const orig = await db.prepare('SELECT * FROM gatepass_admissions WHERE id = 1').first();
  const res = await rev(env, cookies, b.reference, 1);
  assert.equal(res.status, 200);
  const out = await res.json();
  assert.equal(out.admissionId, 1);
  const after = await db.prepare('SELECT * FROM gatepass_admissions WHERE id = 1').first();
  assert.equal(after.reversed_at, out.reversedAt);
  assert.equal(after.reverse_reason, 'wrong party');
  assert.equal(after.created_at, orig.created_at);
  assert.equal(after.staff_user_id, orig.staff_user_id);
  assert.equal(await count(db, "SELECT COUNT(*) n FROM activity_log WHERE action = 'ADMISSION_REVERSED'"), 1);
  assert.equal((await acc(env, cookies, b.code)).status, 201);
});

test('reverse twice is 409 ALREADY_REVERSED; other booking or missing id is 404; bad reason 422', async () => {
  const { db, env, b, cookies } = await setup([...PERMS, 'gatepass.reverse']);
  await acc(env, cookies, b.code);
  assert.equal((await rev(env, cookies, b.reference, 1, 'ab')).status, 422);
  assert.equal((await rev(env, cookies, b.reference, 1)).status, 200);
  const again = await rev(env, cookies, b.reference, 1);
  assert.equal(again.status, 409);
  assert.equal((await again.json()).error.code, 'ALREADY_REVERSED');
  assert.equal(await count(db, "SELECT COUNT(*) n FROM activity_log WHERE action = 'ADMISSION_REVERSED'"), 1);
  const other = await seedBooking(db, env, { status: 'CONFIRMED', amountPaid: 1000, body: { ...day, checkInDate: '2026-12-12' } });
  assert.equal((await rev(env, cookies, other.reference, 1)).status, 404);
  assert.equal((await rev(env, cookies, b.reference, 99)).status, 404);
});

test('reverse without permission is 403 and stays within budget', async () => {
  const { db, env, b, cookies } = await setup([...PERMS, 'gatepass.reverse']);
  await acc(env, cookies, b.code);
  assert.equal((await rev(env, await staffCookie(db, ['gatepass.accept'], 'nope'), b.reference, 1)).status, 403);
  const { db: counted, counter } = countStatements(db);
  assert.equal((await rev(bookingEnv(counted), cookies, b.reference, 1)).status, 200);
  assert.ok(counter.n <= 15, `reverse used ${counter.n}`);
});
