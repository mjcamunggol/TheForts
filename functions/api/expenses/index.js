// GET  /api/expenses -> paged list, newest first. D1: count 1 + page 1 + middleware auth.
// POST /api/expenses -> create. D1: hand-month check 1 + batch 2 + read 1 + middleware auth.
import { json, readJson } from '../../lib/http.js';
import { clientIp, requirePermission } from '../../lib/guard.js';
import { logStmt } from '../../lib/activity.js';
import { isDateKey } from '../../lib/dates.js';
import { invalid } from '../../lib/validate.js';
import { assertNotHandMonth, EXPENSE_CATEGORIES, expenseOut, parseExpense } from '../../lib/expenses.js';

const intParam = (q, name, def, max) => {
  const raw = q.get(name);
  if (raw === null) return def;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1 || n > max) throw invalid(name, `must be a whole number from 1 to ${max}`);
  return n;
};

export async function onRequestGet(context) {
  requirePermission(context, 'expenses.view');
  const db = context.env.DB;
  const q = new URL(context.request.url).searchParams;
  const from = q.get('from');
  const to = q.get('to');
  for (const [k, d] of [['from', from], ['to', to]]) if (d !== null && !isDateKey(d)) throw invalid(k, 'must be a date like 2026-12-05');
  const category = q.get('category');
  if (category !== null && (!category || category.length > 60)) throw invalid('category', 'must be a category name');
  const page = intParam(q, 'page', 1, 100_000);
  const pageSize = intParam(q, 'pageSize', 50, 200);
  const where = [from && 'expense_date >= ?', to && 'expense_date <= ?', category && 'category = ?'].filter(Boolean);
  const w = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const args = [from, to, category].filter(Boolean);
  const [count, rows] = await Promise.all([
    db.prepare(`SELECT COUNT(*) AS n FROM expenses ${w}`).bind(...args).first(),
    db.prepare(`SELECT * FROM expenses ${w} ORDER BY expense_date DESC, id DESC LIMIT ? OFFSET ?`).bind(...args, pageSize, (page - 1) * pageSize).all(),
  ]);
  return json({ items: rows.results.map(expenseOut), total: count.n, page, pageSize, categories: EXPENSE_CATEGORIES });
}

export async function onRequestPost(context) {
  const auth = requirePermission(context, 'expenses.manage');
  const { request, env } = context;
  const db = env.DB;
  const e = parseExpense(await readJson(request, { maxBytes: 8192 }));
  await assertNotHandMonth(db, e.expenseDate);
  const results = await db.batch([
    db.prepare('INSERT INTO expenses (expense_date, category, description, amount, is_recurring, created_by_user_id) VALUES (?, ?, ?, ?, ?, ?)')
      .bind(e.expenseDate, e.category, e.description, e.amount, e.isRecurring ? 1 : 0, auth.user.id),
    logStmt(db, {
      entityType: 'expense', entityIdSql: { sql: 'last_insert_rowid()' }, action: 'EXPENSE_CREATED', actor: auth.user, details: { after: e }, ip: clientIp(request),
    }),
  ]);
  const row = await db.prepare('SELECT * FROM expenses WHERE id = ?').bind(results[0].meta.last_row_id).first();
  return json({ item: expenseOut(row) }, 201);
}
