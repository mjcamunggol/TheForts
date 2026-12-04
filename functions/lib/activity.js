import { clock } from './clock.js';

// Append-only activity log. Returns a bound (unexecuted) statement so callers
// can put it in the same db.batch() as the change it records.
//   when:        { sql, params } -> insert only if the condition holds (e.g. the change applied)
//   entityIdSql: { sql, params } -> compute entity_id in SQL (e.g. the id of a row inserted earlier in the batch)
export function logStmt(db, { bookingId = null, entityType, entityId = null, entityIdSql = null, action, actor = null, details = {}, ip = null, when = null }) {
  const columns = '(booking_id, entity_type, entity_id, action, actor_user_id, actor_label, details_json, ip, created_at)';
  const tail = [
    action,
    actor?.id ?? null,
    actor ? actor.username : 'system',
    JSON.stringify(details ?? {}),
    ip,
    clock.now().toISOString(),
  ];
  if (!when && !entityIdSql) {
    return db
      .prepare(`INSERT INTO activity_log ${columns} VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .bind(bookingId, entityType, entityId == null ? null : String(entityId), ...tail);
  }
  const idPart = entityIdSql ? { sql: entityIdSql.sql, params: entityIdSql.params ?? [] } : { sql: '?', params: [entityId == null ? null : String(entityId)] };
  return db
    .prepare(`INSERT INTO activity_log ${columns} SELECT ?, ?, ${idPart.sql}, ?, ?, ?, ?, ?, ?${when ? ` WHERE ${when.sql}` : ''}`)
    .bind(bookingId, entityType, ...idPart.params, ...tail, ...(when?.params ?? []));
}

export function parseDetails(s) {
  try {
    return s ? JSON.parse(s) : {};
  } catch {
    return {};
  }
}

// Row shape shared by the global and per-booking activity endpoints.
export const activityItem = (r, details = parseDetails(r.details_json)) => ({
  id: r.id,
  action: r.action,
  actorLabel: r.actor_label,
  entityType: r.entity_type,
  entityId: r.entity_id,
  bookingId: r.booking_id,
  details,
  createdAt: r.created_at,
});
