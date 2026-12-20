// DEV-ONLY fixed data for the admin UI preview (/portal?preview=1). Not used in production builds.
import { manilaDate } from './portal.js';

export const PREVIEW_ME = {
  user: { id: 0, name: 'Preview User', email: 'preview@local' },
  role: 'Owner',
  permissions: ['bookings.view', 'bookings.view_contact', 'bookings.view_internal_notes', 'payments.view', 'calendar.view', 'gatepass.validate', 'operations.view', 'inventory.view', 'promos.view', 'site.manage', 'analytics.finance', 'users.manage', 'roles.manage'],
};

const shift = (n) => {
  const d = new Date(manilaDate() + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

const mk = (i, name, status, inOff, nights, price, paid, extra = {}) => ({
  reference: `FORTS-10${String(i).padStart(4, '0')}`,
  status, overdue: false, category: 'resort', packageId: 1, packageName: 'Riverside Day Stay',
  timeSlot: 'DAY', roomTierLevel: 1, roomTierName: 'Standard',
  checkInDate: shift(inOff), checkOutDate: shift(inOff + nights),
  checkInTime: '14:00', checkOutTime: '12:00', nights,
  guestName: name, guestCount: 4 + i, source: i % 2 ? 'WEBSITE' : 'FACEBOOK',
  expiresAt: status === 'PENDING' ? new Date(Date.now() + 36e5 * 5).toISOString() : null,
  confirmedAt: null, cancelledAt: null, cancelReason: null, completedAt: null,
  createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
  prep: { rooms: [], addons: [] },
  guestPhone: '0917 123 456' + i, guestEmail: `guest${i}@example.com`, internalNotes: '',
  money: {
    finalPrice: price, amountPaid: paid,
    paymentStatus: paid >= price ? 'PAID' : paid > 0 ? 'PARTIALLY_PAID' : 'UNPAID',
    outstanding: price - paid, onsiteAddonsTotal: 0, priceOverridden: false,
  },
  ...extra,
});

export const PREVIEW_BOOKINGS = [
  mk(1, 'Maria Santos', 'PENDING', 3, 1, 8500, 0),
  mk(2, 'Juan dela Cruz', 'CONFIRMED', 0, 1, 12000, 6000),
  mk(3, 'Ana Reyes', 'CONFIRMED', 2, 2, 18500, 18500),
  mk(4, 'Pedro Garcia', 'CONFIRMED', 5, 1, 9500, 4750),
  mk(5, 'Liza Mendoza', 'CANCELLED', 7, 1, 7000, 0),
  mk(6, 'Carlo Bautista', 'CONFIRMED', 9, 3, 26000, 13000),
];

export function previewApi(path) {
  const ok = (data) => ({ ok: true, status: 200, data, error: null });
  const [p, qs = ''] = path.split('?');
  if (p === '/auth/me') return ok(PREVIEW_ME);
  if (p === '/bookings') {
    const q = new URLSearchParams(qs);
    const s = q.get('status');
    const items = PREVIEW_BOOKINGS.filter((b) => (!s || b.status === s) && !q.get('ended'));
    return ok({ items, page: 1, pageSize: 25, total: items.length });
  }
  if (p === '/calendar') {
    const month = new URLSearchParams(qs).get('month');
    const bookings = {};
    const byDate = {};
    for (const b of PREVIEW_BOOKINGS) {
      bookings[b.reference] = b;
      for (let d = b.checkInDate; d <= b.checkOutDate; d = new Date(Date.parse(d) + 864e5).toISOString().slice(0, 10)) {
        if (d.startsWith(month)) (byDate[d] ||= []).push(b.reference);
      }
    }
    const days = Object.keys(byDate).sort().map((date) => ({ date, refs: byDate[date] }));
    return ok({ month, days, bookings });
  }
  return { ok: false, status: 404, data: null, error: { code: 'PREVIEW', message: 'No preview data for this tab yet', details: {} } };
}
