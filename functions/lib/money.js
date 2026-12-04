export const paymentStatusFor = (paid, due) => (paid <= 0 ? 'UNPAID' : paid >= due ? 'PAID' : 'PARTIALLY_PAID');

export const totals = (row) => {
  const due = row.final_price + row.onsite_addons_total;
  return { due, paid: row.amount_paid, outstanding: due - row.amount_paid };
};

// Two statements, in order: amount_paid first, then payment_status derived from it.
export function recomputePaidStmts(db, { whereSql, params = [], now }) {
  return [
    db.prepare(`UPDATE bookings SET amount_paid = (SELECT COALESCE(SUM(CASE WHEN kind = 'PAYMENT' THEN amount ELSE -amount END), 0)
      FROM payments WHERE booking_id = bookings.id AND voided_at IS NULL), updated_at = ? WHERE ${whereSql}`).bind(now, ...params),
    db.prepare(`UPDATE bookings SET payment_status = CASE WHEN amount_paid <= 0 THEN 'UNPAID'
      WHEN amount_paid >= final_price + onsite_addons_total THEN 'PAID' ELSE 'PARTIALLY_PAID' END WHERE ${whereSql}`).bind(...params),
  ];
}
