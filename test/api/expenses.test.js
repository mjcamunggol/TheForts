import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { onRequestGet as list, onRequestPost as create } from '../../functions/api/expenses/index.js';
import { onRequestPatch as patch, onRequestDelete as del } from '../../functions/api/expenses/[id].js';
import { EXPENSE_CATEGORIES } from '../../functions/lib/expenses.js';
import { createTestDb } from '../helpers/d1.js';
import { call, staffCookie } from '../helpers/api.js';
import { bookingEnv, fixedClock } from '../helpers/booking.js';

let restore = () => {};
afterEach(() => restore());

async function setup(perms = ['expenses.view', 'expenses.manage']) {
  restore = fixedClock('2026-12-06T02:00:00.000Z');
  const db = createTestDb();
  return { db, cookies: await staffCookie(db, perms), env: bookingEnv(db) };
}
const ok = (extra = {}) => ({ expenseDate: '2026-12-01', category: 'Water', description: 'Bill', amount: 1200, ...extra });
const GET = ({ env, cookies }, qs = '') => call(list, { path: `/api/expenses${qs}`, method: 'GET', env, cookies });
const POST = ({ env, cookies }, body) => call(create, { path: '/api/expenses', method: 'POST', body, env, cookies });
const PATCH = ({ env, cookies }, id, body) => call(patch, { path: `/api/expenses/${id}`, method: 'PATCH', body, env, cookies, params: { id: String(id) } });
const DEL = ({ env, cookies }, id) => call(del, { path: `/api/expenses/${id}`, method: 'DELETE', env, cookies, params: { id: String(id) } });
const logs = (db) => db.prepare("SELECT action, details_json FROM activity_log WHERE entity_type = 'expense' ORDER BY id").all().then((r) => r.results);
const handMonth = (db, month) => db.prepare('INSERT INTO past_months (month, revenue, expenses, created_at, updated_at) VALUES (?, 1, 1, ?, ?)').bind(month, 'x', 'x').run();

test('POST creates and GET lists newest first', async () => {
  const s = await setup();
  const a = await POST(s, ok({ expenseDate: '2026-11-03' }));
  assert.equal(a.status, 201);
  assert.equal((await a.json()).item.amount, 1200);
  await POST(s, ok({ expenseDate: '2026-12-02', isRecurring: true }));
  const res = await (await GET(s)).json();
  assert.deepEqual(res.items.map((i) => i.expenseDate), ['2026-12-02', '2026-11-03']);
  assert.equal(res.items[0].isRecurring, true);
  assert.equal(res.total, 2);
  assert.equal(res.pageSize, 50);
  assert.deepEqual(res.categories, EXPENSE_CATEGORIES);
  assert.equal((await s.db.prepare('SELECT created_by_user_id AS u FROM expenses').first()).u > 0, true);
});

test('POST validates', async () => {
  const s = await setup();
  const cases = [
    ['category', { category: 'Utilities / Meralco' }],
    ['amount', { amount: 0 }], ['amount', { amount: -5 }], ['amount', { amount: 1.555 }], ['amount', { amount: 0.001 }], ['amount', { amount: '59.20' }], ['amount', { amount: 10000001 }],
    ['expenseDate', { expenseDate: '2026-13-40' }],
    ['expenseDate', { expenseDate: '2026-12-07' }],
    ['description', { description: 'x'.repeat(201) }],
  ];
  for (const [field, extra] of cases) {
    const res = await POST(s, ok(extra));
    assert.equal(res.status, 422, JSON.stringify(extra));
    const j = await res.json();
    assert.equal(j.error.code, 'VALIDATION');
    assert.equal(j.error.details.field, field);
  }
});

test('POST refuses MONTH_ENTERED_BY_HAND', async () => {
  const s = await setup();
  await handMonth(s.db, '2025-07');
  const res = await POST(s, ok({ expenseDate: '2025-07-15' }));
  assert.equal(res.status, 409);
  const j = await res.json();
  assert.equal(j.error.code, 'MONTH_ENTERED_BY_HAND');
  assert.equal(j.error.message, 'This month was entered by hand; change its Expenses total instead');
});

test('PATCH into a hand month is refused; amount-only PATCH works', async () => {
  const s = await setup();
  await handMonth(s.db, '2025-07');
  const id = (await (await POST(s, ok())).json()).item.id;
  const bad = await PATCH(s, id, { expenseDate: '2025-07-15' });
  assert.equal(bad.status, 409);
  assert.equal((await bad.json()).error.code, 'MONTH_ENTERED_BY_HAND');
  const res = await PATCH(s, id, { amount: 99 });
  assert.equal(res.status, 200);
  const item = (await res.json()).item;
  assert.equal(item.amount, 99);
  assert.equal(item.category, 'Water');
  assert.equal((await PATCH(s, 9999, { amount: 5 })).status, 404);
});

test('writes are logged', async () => {
  const s = await setup();
  const id = (await (await POST(s, ok())).json()).item.id;
  await PATCH(s, id, { amount: 99 });
  assert.equal((await DEL(s, id)).status, 200);
  assert.equal((await s.db.prepare('SELECT COUNT(*) AS n FROM expenses').first()).n, 0);
  const l = await logs(s.db);
  assert.deepEqual(l.map((x) => x.action), ['EXPENSE_CREATED', 'EXPENSE_UPDATED', 'EXPENSE_DELETED']);
  const u = JSON.parse(l[1].details_json);
  assert.equal(u.before.amount, 1200);
  assert.equal(u.after.amount, 99);
  assert.equal((await DEL(s, id)).status, 404);
});

test('permissions: view only can read, not write', async () => {
  const s = await setup(['expenses.view']);
  assert.equal((await GET(s)).status, 200);
  assert.equal((await POST(s, ok())).status, 403);
});

test('GET filters by from/to and pages', async () => {
  const s = await setup();
  for (const d of ['2026-10-01', '2026-11-01', '2026-12-01']) await POST(s, ok({ expenseDate: d }));
  const r = await (await GET(s, '?from=2026-11-01&to=2026-11-30')).json();
  assert.deepEqual(r.items.map((i) => i.expenseDate), ['2026-11-01']);
  assert.equal(r.total, 1);
  const p = await (await GET(s, '?pageSize=2&page=2')).json();
  assert.deepEqual(p.items.map((i) => i.expenseDate), ['2026-10-01']);
  assert.equal(p.total, 3);
  assert.equal((await GET(s, '?pageSize=201')).status, 422);
  assert.equal((await GET(s, '?from=bad')).status, 422);
});

test('GET filters by category within a date range', async () => {
  const s = await setup();
  for (const b of [ok({ category: 'Water', amount: 100 }), ok({ category: 'Staff', amount: 900 }), ok({ category: 'Water', expenseDate: '2026-11-30' })]) {
    assert.equal((await POST(s, b)).status, 201);
  }
  const body = await (await GET(s, '?from=2026-12-01&to=2026-12-31&category=Water')).json();
  assert.deepEqual(body.items.map((e) => [e.category, e.amount]), [['Water', 100]]);
  assert.equal(body.total, 1);
  assert.equal((await GET(s, '?category=' + 'x'.repeat(61))).status, 422);
});

test('amounts take centavos (2 decimals)', async () => {
  const s = await setup();
  const res = await POST(s, ok({ amount: 59.2 }));
  assert.equal(res.status, 201);
  const { item } = await res.json();
  assert.equal(item.amount, 59.2);
  assert.equal((await (await PATCH(s, item.id, { amount: 0.01 })).json()).item.amount, 0.01);
});
