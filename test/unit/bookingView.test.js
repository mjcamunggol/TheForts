import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createTestDb } from '../helpers/d1.js';
import { bookingEnv, fixedClock, seedBooking } from '../helpers/booking.js';
import { countStatements } from '../helpers/countDb.js';
import { findBooking, bookingOr404, bookingOut, redactDetails } from '../../functions/lib/bookingView.js';

const row = {
  reference: 'TF-1', status: 'PENDING', category: 'resort', package_id: 'p', package_name: 'P', time_slot: 'day',
  check_in_date: '2026-12-10', check_out_date: '2026-12-10', check_in_time: '08:00', check_out_time: '17:00', nights: 1,
  guest_name: 'A', guest_phone: '0917', guest_email: 'a@x.com', guest_count: 2, source: 'WEBSITE', expires_at: '2026-12-04T00:00:00.000Z',
  internal_notes: 'secret', customer_remarks: 'hi', final_price: 4000, onsite_addons_total: 500, amount_paid: 1000, required_deposit: 2000, payment_status: 'PARTIALLY_PAID',
  price_overridden: 1, base_amount: 3000, extras_json: '{"singleMattresses":2,"gasAmount":300,"excessAmount":7}',
};
const now = '2026-12-05T00:00:00.000Z';
const out = (perms, opts) => bookingOut(row, { permissions: perms }, { now, ...opts });

test('bookingOut gating matrix', () => {
  let o = out(['bookings.view']);
  for (const k of ['money', 'collectible', 'guestPhone', 'guestEmail', 'internalNotes']) assert.equal(k in o, false);
  assert.equal(o.overdue, true);
  assert.deepEqual(o.extras, { rooms: [], addons: { 'mattress-single': 2 }, extendedHours: undefined, eventDuration: undefined, eventStart: undefined, eventEnd: undefined }, 'old fields read as add-ons');
  o = out(['operations.collectible']);
  assert.equal(o.collectible, 3500);
  assert.equal('money' in o, false);
  o = out(['payments.view', 'operations.collectible']);
  assert.equal(o.money.outstanding, 3500);
  assert.equal(o.money.priceOverridden, true);
  assert.deepEqual(o.money.lines.find((l) => l.label === 'Kitchen LPG'), { kind: 'addon', label: 'Kitchen LPG', amount: 300 });
  assert.equal('collectible' in o, false);
  o = out(['bookings.view_contact', 'bookings.view_internal_notes']);
  assert.equal(o.guestPhone, '0917'); assert.equal(o.internalNotes, 'secret');
  o = out(['payments.view'], { full: false });
  for (const k of ['customerRemarks', 'extras']) assert.equal(k in o, false);
  assert.equal('baseAmount' in o.money, false);
});

test('bookingOut tolerates bad extras_json', () => {
  assert.doesNotThrow(() => bookingOut({ ...row, extras_json: 'nope' }, { permissions: [] }, { now }));
});

test('redactDetails', () => {
  const d = { before: { finalPrice: 1, internalNotes: 'x', guestName: 'A' }, after: { amount: 5 } };
  assert.deepEqual(redactDetails(d, { permissions: ['bookings.view'] }), { before: { guestName: 'A' }, after: {} });
  assert.deepEqual(redactDetails(d, { permissions: ['payments.view', 'bookings.view_internal_notes'] }), d);
});

test('findBooking rejects bad refs without querying; bookingOr404 throws', async () => {
  const { db, counter } = countStatements(createTestDb());
  assert.equal(await findBooking(db, "x' OR 1=1"), null);
  assert.equal(counter.n, 0);
  assert.equal(await findBooking(db, ' tf-nope '), null);
  assert.equal(counter.n, 1);
  await assert.rejects(bookingOr404(db, 'TF-NOPE'), (e) => e.status === 404 && e.code === 'NOT_FOUND');
});

test('redactDetails drops nested money keys but keeps non-money extras', () => {
  const d = { after: { extras: { gasAmount: 1, singleMattresses: 2 } } };
  assert.deepEqual(redactDetails(d, { permissions: ['bookings.view'] }), { after: { extras: { singleMattresses: 2 } } });
});

test('findBooking normalises case and padding and returns package_name', async () => {
  const db = createTestDb();
  const restore = fixedClock('2026-12-04T02:00:00.000Z');
  try {
    const { reference } = await seedBooking(db, bookingEnv(db));
    const r = await findBooking(db, `  ${reference.toLowerCase()} `);
    assert.equal(r.reference, reference);
    assert.ok(r.package_name);
  } finally { restore(); }
});

test('Part B: prep for every viewer, price lines only with payments.view', async () => {
  const { bookingOut } = await import('../../functions/lib/bookingView.js');
  const r = { status: 'CONFIRMED', nights: 1, base_amount: 4500, extras_json: JSON.stringify({ rooms: ['room-vista'], addons: { charcoal: 2 },
    includedRooms: [{ id: 'room-cozy-den', name: 'THE COZY DEN' }], roomLines: [{ id: 'room-vista', name: 'THE VISTA', price: 1500, nights: 1, amount: 1500 }],
    addonLines: [{ key: 'charcoal', label: 'Charcoal', prep: 'By the grill', qty: 2, per: 'stay', nights: 1, amount: 40 }] }) };
  const gate = bookingOut(r, { permissions: ['gatepass.validate'] }, { full: false });
  assert.deepEqual(gate.prep, { rooms: ['THE COZY DEN'], extraRooms: ['THE VISTA'], addons: [{ label: 'Charcoal', qty: 2, prep: 'By the grill' }] });
  assert.equal(gate.money, undefined);
  const staff = bookingOut(r, { permissions: ['payments.view'] });
  assert.deepEqual(staff.money.lines.map((l) => l.amount), [4500, 1500, 40]);
  assert.deepEqual(staff.extras, { rooms: ['room-vista'], addons: { charcoal: 2 }, extendedHours: undefined, eventDuration: undefined, eventStart: undefined, eventEnd: undefined });
});
