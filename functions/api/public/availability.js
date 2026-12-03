import { loadTakenBlocks } from '../../lib/catalog.js';
import { clock } from '../../lib/clock.js';
import { isDateKey, addDays } from '../../lib/dates.js';
import { ApiError, json } from '../../lib/http.js';
import { HORIZON_DAYS } from './bootstrap.js';

const bad = (field, msg) => new ApiError(422, 'VALIDATION', `${field} ${msg}`, { field });

export async function onRequestGet({ request, env }) {
  const q = new URL(request.url).searchParams;
  const from = q.get('from');
  const to = q.get('to');
  if (!isDateKey(from)) throw bad('from', 'must be a date (YYYY-MM-DD)');
  if (!isDateKey(to)) throw bad('to', 'must be a date (YYYY-MM-DD)');
  if (to < from) throw bad('to', 'must not be before from');
  if (to > addDays(from, HORIZON_DAYS)) throw bad('to', `must be within ${HORIZON_DAYS} days of from`);
  const takenBlocks = await loadTakenBlocks(env.DB, { from, to, now: clock.now().toISOString() });
  return json({ takenBlocks });
}
