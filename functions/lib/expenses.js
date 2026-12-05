import { ApiError } from './http.js';
import { v, invalid, blank } from './validate.js';
import { isDateKey, manilaToday } from './dates.js';
import { isHandMonth } from './pastMonths.js';

export const EXPENSE_CATEGORIES = ['Maintenance', 'Repairs', 'Electricity', 'Water', 'Internet', 'Cleaning', 'Staff', 'Pool maintenance', 'Equipment', 'Other'];

export const expenseOut = (r) => ({
  id: r.id, expenseDate: r.expense_date, category: r.category, description: r.description, amount: r.amount, isRecurring: !!r.is_recurring,
});

// Validates a full body (POST) or the given keys merged over `base` (PATCH). Returns the complete next expense.
export function parseExpense(body, base = {}) {
  if (body === null || typeof body !== 'object' || Array.isArray(body)) throw invalid('body', 'must be an object');
  const b = { ...base, ...body };
  const expenseDate = b.expenseDate;
  if (typeof expenseDate !== 'string' || !isDateKey(expenseDate)) throw invalid('expenseDate', 'must be a date like 2026-12-05');
  if (expenseDate > manilaToday()) throw invalid('expenseDate', 'cannot be in the future');
  return {
    expenseDate,
    category: v.oneOf(b.category, 'category', EXPENSE_CATEGORIES),
    description: blank(b.description) ? null : v.string(b.description, 'description', { max: 200 }),
    amount: v.int(b.amount, 'amount', { min: 1, max: 10_000_000 }),
    isRecurring: b.isRecurring === undefined ? false : v.bool(b.isRecurring, 'isRecurring'),
  };
}

export async function assertNotHandMonth(db, expenseDate) {
  if (await isHandMonth(db, expenseDate.slice(0, 7))) {
    throw new ApiError(409, 'MONTH_ENTERED_BY_HAND', 'This month was entered by hand; change its Expenses total instead');
  }
}
