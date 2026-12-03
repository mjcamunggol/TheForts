// Append-only activity log. Returns a bound (unexecuted) statement so callers
// can put it in the same db.batch() as the change it records.
export function logStmt(db, { bookingId = null, entityType, entityId, action, actor = null, details = {}, ip = null }) {
  return db
    .prepare(
      `INSERT INTO activity_log
         (booking_id, entity_type, entity_id, action, actor_user_id, actor_label, details_json, ip, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(
      bookingId,
      entityType,
      entityId == null ? null : String(entityId),
      action,
      actor?.id ?? null,
      actor ? actor.username : 'system',
      JSON.stringify(details ?? {}),
      ip,
      new Date().toISOString()
    );
}
