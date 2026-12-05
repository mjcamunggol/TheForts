// PATCH  /api/expenses/:id -> partial edit. D1: read 1 + hand-month check 1 + batch 2 + re-read 1 + middleware auth.
// DELETE /api/expenses/:id -> D1: read 1 + batch 2 + middleware auth.
import { ApiError, json, readJson } from '../../lib/http.js';
import { clientIp, requirePermission } from '../../lib/guard.js';
import { logStmt } from '../../lib/activity.js';
import { parseId } from '../../lib/users.js';
import { assertNotHandMonth, expenseOut, parseExpense } from '../../lib/expenses.js';

const load = async (db, id) => {
  const row = await db.prepare('SELECT * FROM expenses WHERE id = ?').bind(id).first();
  if (!row) throw new ApiError(404, 'NOT_FOUND', 'Expense not found');
  return row;
};

export async function onRequestPatch(context) {
  const auth = requirePermission(context, 'expenses.manage');
  const { request, env } = context;
  const db = env.DB;
  const id = parseId(context.params, 'Expense');
  const before = expenseOut(await load(db, id));
  const base = { ...before, id: undefined };
  const e = parseExpense(await readJson(request, { maxBytes: 8192 }), base);
  await assertNotHandMonth(db, e.expenseDate);
  await db.batch([
    db.prepare('UPDATE expenses SET expense_date = ?, category = ?, description = ?, amount = ?, is_recurring = ? WHERE id = ?')
      .bind(e.expenseDate, e.category, e.description, e.amount, e.isRecurring ? 1 : 0, id),
    logStmt(db, {
      entityType: 'expense', entityId: id, action: 'EXPENSE_UPDATED', actor: auth.user, details: { before: base, after: e }, ip: clientIp(request),
      when: { sql: 'changes() > 0', params: [] },
    }),
  ]);
  return json({ item: expenseOut(await load(db, id)) });
}

export async function onRequestDelete(context) {
  const auth = requirePermission(context, 'expenses.manage');
  const { request, env } = context;
  const db = env.DB;
  const id = parseId(context.params, 'Expense');
  const before = { ...expenseOut(await load(db, id)), id: undefined };
  await db.batch([
    db.prepare('DELETE FROM expenses WHERE id = ?').bind(id),
    logStmt(db, {
      entityType: 'expense', entityId: id, action: 'EXPENSE_DELETED', actor: auth.user, details: { before }, ip: clientIp(request),
      when: { sql: 'changes() > 0', params: [] },
    }),
  ]);
  return json({ ok: true });
}
