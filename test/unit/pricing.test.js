import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { createTestDb } from '../helpers/d1.js';
import { v2Price } from '../helpers/v2Price.js';
import { serializePackage } from '../../functions/lib/catalog.js';
import { BUILTIN_PH_HOLIDAYS } from '../../functions/lib/holidays.js';
import { addDays } from '../../functions/lib/dates.js';
import { checkPromo } from '../../functions/lib/promos.js';
import { priceBooking, matchOvernightPackage, EVENT_DURATIONS, MAX_EXTRA_HEADS, MAX_OVERNIGHT_NIGHTS } from '../../functions/lib/pricing.js';
import { discountFor } from '../../functions/lib/promos.js';
import { PACKAGES_DATA } from '../../src/data/bookingData.js';

const TODAY = '2026-12-01';
const CUSTOM = { '2027-02-10': 'Resort Anniversary' };
const HOLIDAYS = { ...CUSTOM, ...BUILTIN_PH_HOLIDAYS };
const UPGRADE_RATE = 1000;

let rows, tiers, rooms, addons, promos, byId;
before(async () => {
  const db = await createTestDb();
  rows = (await db.prepare('SELECT * FROM packages WHERE is_active = 1 ORDER BY sort_order').all()).results;
  const cfg = async (k) => JSON.parse(await db.prepare('SELECT config_json FROM site_config WHERE config_key = ?').bind(k).first('config_json'));
  tiers = await cfg('room_tiers');
  rooms = await cfg('rooms');
  addons = await cfg('addons');
  promos = Object.fromEntries((await db.prepare('SELECT * FROM promo_codes').all()).results.map((p) => [p.code, p]));
  byId = Object.fromEntries(rows.map((r) => [r.id, r]));
});

const base = (id, over = {}) => ({
  pkg: byId[id], packages: rows, tiers, rooms, addons, holidays: HOLIDAYS, today: TODAY,
  checkInDate: '2026-12-03', nights: 1, guestCount: byId[id].min_pax, extras: {}, promo: null, promoEnabled: true, ...over,
});
const rejects = (input, code) => assert.throws(() => priceBooking(input), (e) => e.status === 422 && e.code === code, code);

test('constants', () => {
  assert.deepEqual(EVENT_DURATIONS, { 8: ['09:00', '17:00'], 12: ['09:00', '21:00'], 22: ['09:00', '07:00'] });
  assert.equal(MAX_OVERNIGHT_NIGHTS, 2);
  assert.equal(MAX_EXTRA_HEADS, 60);
});

test('matches v2 calculator across the grid', () => {
  assert.equal(rows.length, PACKAGES_DATA.length);
  const dates = ['2026-12-03', '2026-12-04', '2026-12-06', '2026-12-07', '2026-12-08', '2026-12-30', '2026-12-31', '2027-01-01', '2027-02-10', '2027-03-24'];
  let cases = 0;
  for (const p of PACKAGES_DATA) {
    const row = byId[p.id];
    assert.ok(row, p.id);
    const v2pkg = serializePackage(row);
    const overnight = row.time_slot === 'overnight';
    for (const checkInDate of dates) {
      for (const nights of overnight ? [1, 2] : [1]) {
        const dts = overnight ? Array.from({ length: nights + 1 }, (_, i) => addDays(checkInDate, i)) : [checkInDate];
        for (const guestCount of [row.min_pax, row.max_pax, row.max_pax + 5]) {
          if (overnight && matchOvernightPackage(rows, guestCount).id !== row.id) continue;
          const extraSets = [{}, { extendedHours: row.max_extended_hours }];
          for (const extras of extraSets) {
            const q = priceBooking(base(row.id, { checkInDate, nights, guestCount, extras }));
            const o = v2Price({ pkg: v2pkg, tiers, upgradeRate: UPGRADE_RATE, customHolidays: CUSTOM, dates: dts, guestCount,
              selectedTier: 1, extendedHours: extras.extendedHours || 0, promoSystemEnabled: true });
            const label = JSON.stringify({ id: row.id, checkInDate, nights, guestCount, extras });
            assert.equal(q.finalPrice, o.total, label);
            assert.equal(q.requiredDeposit, o.downPayment50, label);
            if (row.time_slot !== 'event') {
              assert.equal(q.baseAmount, o.baseRate, label);
              assert.equal(q.excessAmount, o.excessFee, label);
              assert.equal(q.extendedAmount, o.extendedFee, label);
            }
            cases++;
          }
        }
      }
    }
  }
  assert.ok(cases > 300, `ran ${cases} cases`);
});

const roomName = (id) => rooms.find((r) => r.id === id).name;

test('pinned: overnight-family 2 nights comes with its fixed rooms', () => {
  const q = priceBooking(base('overnight-family', { nights: 2, guestCount: 8 }));
  assert.equal(q.baseAmount, 16998);
  assert.equal(q.finalPrice, 16998);
  assert.equal(q.requiredDeposit, 8499);
  assert.equal(q.balance, 8499);
  assert.equal(q.checkOutDate, '2026-12-05');
  assert.equal(q.promo, null);
  assert.equal(q.nightly.length, 2);
  assert.equal(q.roomTierLevel, 3);
  assert.deepEqual(q.includedRooms, [{ id: 'room-hideout', name: roomName('room-hideout') }, { id: 'room-cozy-den', name: roomName('room-cozy-den') }]);
  assert.equal(q.roomTierName, `${roomName('room-hideout')} + ${roomName('room-cozy-den')}`);
  assert.deepEqual(q.roomLines, []);
  assert.equal(q.upgradeAmount, 0);
});

test('extra rooms are priced per room per night at the owner prices', () => {
  const q = priceBooking(base('overnight-family', { nights: 2, guestCount: 8, extras: { rooms: ['room-vista', 'room-river-loft'] } }));
  assert.deepEqual(q.roomLines, [
    { id: 'room-vista', name: roomName('room-vista'), price: 1500, nights: 2, amount: 3000 },
    { id: 'room-river-loft', name: roomName('room-river-loft'), price: 1800, nights: 2, amount: 3600 },
  ]);
  assert.equal(q.upgradeAmount, 6600);
  assert.equal(q.originalPrice, 16998 + 6600);
  assert.deepEqual(q.extras.rooms, ['room-vista', 'room-river-loft']);
  const day = priceBooking(base('day-tour', { extras: { rooms: ['room-hideout'] } }));
  assert.deepEqual(day.roomLines.map((r) => r.amount), [1200]);
  // Day Tour includes The Vista (owner's rate sheet, 2026-12-07).
  assert.deepEqual(day.includedRooms.map((r) => r.id), ['room-vista']);
});

test('the promo discounts the package only', () => {
  const input = base('overnight-family', { nights: 2, guestCount: 8, extras: { rooms: ['room-vista'], addons: { 'lpg-cooking': 1 } } });
  const plain = priceBooking(input);
  const pr = priceBooking({ ...input, promo: promos.FORTSEARLY10 });
  assert.equal(pr.discountAmount, discountFor('PERCENT', 10, 16998));
  assert.equal(pr.finalPrice, plain.originalPrice - pr.discountAmount);
  assert.deepEqual(pr.promo, { code: 'FORTSEARLY10', type: 'PERCENT', value: 10 });
  const fixed = priceBooking({ ...input, fixedPromo: { code: 'X', type: 'FIXED', value: 999999 } });
  assert.equal(fixed.discountAmount, 16998);
  assert.equal(fixed.finalPrice, plain.originalPrice - 16998);
});

test('the promo minimum spend is checked against the package price', () => {
  const promo = { ...promos.RIVERSIDE500, min_spend: 5000 };
  rejects(base('day-tour', { checkInDate: '2026-12-03', promo }), 'PROMO_INVALID');
  rejects(base('day-tour', { checkInDate: '2026-12-03', promo, extras: { rooms: ['room-river-loft'] } }), 'PROMO_INVALID');
  assert.equal(priceBooking(base('day-tour', { checkInDate: '2026-12-05', promo })).discountAmount, 500);
});

test('add-ons: per night items follow the nights, per stay items do not', () => {
  const extras = { addons: { 'mattress-single': 2, 'mattress-double': 1, 'lpg-cooking': 1, charcoal: 3 }, extendedHours: 2 };
  const one = priceBooking(base('overnight-barkada', { checkInDate: '2026-12-07', guestCount: 12, extras }));
  assert.deepEqual(one.addonLines.map((l) => [l.key, l.qty, l.unitPrice, l.per, l.nights, l.amount]), [
    ['lpg-cooking', 1, 400, 'night', 1, 400], ['mattress-single', 2, 150, 'night', 1, 300],
    ['mattress-double', 1, 200, 'night', 1, 200], ['charcoal', 3, 20, 'stay', 1, 60],
  ]);
  assert.equal(one.addonLines[0].label, 'Kitchen LPG');
  assert.equal(one.addonLines[0].prep, 'Hook a filled LPG tank to the kitchen stove.');
  assert.equal(one.extendedAmount, 1000);
  assert.equal(one.extrasAmount, one.excessAmount + 960 + 1000);
  assert.equal(one.finalPrice, 10999 + 960 + 1000);
  assert.deepEqual(one.extras, { rooms: [], addons: { 'lpg-cooking': 1, 'mattress-single': 2, 'mattress-double': 1, charcoal: 3 }, extendedHours: 2 });
  const two = priceBooking(base('overnight-barkada', { checkInDate: '2026-12-07', nights: 2, guestCount: 12, extras }));
  assert.equal(two.addonLines.reduce((s, l) => s + l.amount, 0), 2 * 900 + 60);
});

test('add-on rules: online and enabled only, within max, mattresses only where allowed, nothing on events', () => {
  rejects(base('day-tour', { extras: { addons: { 'mattress-single': 1 } } }), 'EXTRAS_NOT_ALLOWED');
  assert.equal(priceBooking(base('day-tour', { extras: { addons: { charcoal: 2 } } })).addonLines[0].amount, 40);
  rejects(base('day-tour', { extras: { addons: { 'pool-floater': 1 } } }), 'EXTRAS_NOT_ALLOWED');
  rejects(base('day-tour', { extras: { addons: { nope: 1 } } }), 'EXTRAS_NOT_ALLOWED');
  rejects(base('day-tour', { extras: { addons: { 'lpg-cooking': 2 } } }), 'EXTRAS_NOT_ALLOWED');
  rejects(base('day-tour', { extras: { addons: { charcoal: 1.5 } } }), 'EXTRAS_NOT_ALLOWED');
  rejects(base('day-tour', { extras: { addons: { constructor: 1 } } }), 'EXTRAS_NOT_ALLOWED');
  const off = addons.map((i) => (i.itemKey === 'charcoal' ? { ...i, enabled: false } : i));
  rejects(base('day-tour', { addons: off, extras: { addons: { charcoal: 1 } } }), 'EXTRAS_NOT_ALLOWED');
  rejects(base('event-birthday', { guestCount: 50, extras: { addons: { charcoal: 1 } } }), 'EXTRAS_NOT_ALLOWED');
  const zero = priceBooking(base('day-tour', { extras: { addons: { charcoal: 0 } } }));
  assert.deepEqual([zero.addonLines, zero.extras.addons], [[], {}]);
});

test('room rules: no included, unknown or repeated rooms, none on events', () => {
  rejects(base('day-tour', { extras: { rooms: ['room-vista'] } }), 'ROOM_NOT_ALLOWED');
  rejects(base('day-tour', { extras: { rooms: ['room-nope'] } }), 'ROOM_NOT_ALLOWED');
  rejects(base('day-tour', { extras: { rooms: ['room-hideout', 'room-hideout'] } }), 'ROOM_NOT_ALLOWED');
  rejects(base('overnight-wholeresort', { guestCount: 30, extras: { rooms: ['room-vista'] } }), 'ROOM_NOT_ALLOWED');
  rejects(base('event-birthday', { guestCount: 50, extras: { rooms: ['room-vista'] } }), 'ROOM_NOT_ALLOWED');
});

test('old client fields are ignored, never charged', () => {
  const plain = priceBooking(base('overnight-family', { guestCount: 8 }));
  const stale = priceBooking(base('overnight-family', { guestCount: 8, roomTierLevel: 5, extras: { singleMattresses: 2, includeGas: true } }));
  assert.equal(stale.finalPrice, plain.finalPrice);
  assert.equal(stale.roomTierLevel, plain.roomTierLevel);
});

test('pinned: day-tour on a holiday with extra guests', () => {
  const q = priceBooking(base('day-tour', { checkInDate: '2026-12-08', guestCount: 35 }));
  assert.deepEqual(q.nightly[0], { date: '2026-12-08', rate: 5000, peak: true, holidayName: 'Feast of the Immaculate Conception' });
  assert.equal(q.excessGuests, 5);
  assert.equal(q.excessAmount, 500, '₱100/head Day Tour excess (0018)');
  assert.equal(q.finalPrice, 5500);
  assert.equal(q.requiredDeposit, 2750);
  assert.deepEqual(q.includedRooms.map((r) => r.id), ['room-vista']);
});

test('pinned: night tour spans midnight', () => {
  const q = priceBooking(base('night-tour', { checkInDate: '2026-12-05' }));
  assert.equal(q.checkOutDate, '2026-12-06');
  assert.equal(q.checkInTime, '20:00');
  assert.equal(q.checkOutTime, '05:00');
  assert.deepEqual(q.includedRooms.map((r) => r.id), ['room-vista']);
});

test('pinned: event inquiry is free', () => {
  const q = priceBooking(base('event-birthday', { checkInDate: '2026-12-05', guestCount: 50, extras: { eventDuration: 12 } }));
  for (const k of ['baseAmount', 'upgradeAmount', 'excessAmount', 'extrasAmount', 'originalPrice', 'discountAmount', 'finalPrice', 'requiredDeposit', 'balance']) assert.equal(q[k], 0, k);
  assert.equal(q.checkInTime, '09:00');
  assert.equal(q.checkOutTime, '21:00');
  assert.equal(q.checkOutDate, '2026-12-05');
  assert.equal(q.roomTierLevel, null);
  assert.equal(q.roomTierName, null);
  assert.deepEqual(q.includedRooms, []);
  assert.equal(q.extras.eventDuration, 12);
  assert.equal(priceBooking(base('event-birthday', { guestCount: 50 })).extras.eventDuration, 8);
});

test('event 22 hours and custom hours end the next day when the end is not after the start', () => {
  const ev = (extras) => priceBooking(base('event-birthday', { checkInDate: '2026-12-05', guestCount: 50, extras }));
  const q22 = ev({ eventDuration: 22 });
  assert.deepEqual([q22.checkInTime, q22.checkOutTime, q22.checkOutDate], ['09:00', '07:00', '2026-12-06']);
  const c = ev({ eventStart: '15:30', eventEnd: '09:00' });
  assert.deepEqual([c.checkInTime, c.checkOutTime, c.checkOutDate], ['15:30', '09:00', '2026-12-06']);
  assert.deepEqual(c.extras, { rooms: [], addons: {}, extendedHours: 0, eventStart: '15:30', eventEnd: '09:00' });
  const same = ev({ eventStart: '10:00', eventEnd: '16:00' });
  assert.equal(same.checkOutDate, '2026-12-05');
  assert.equal(ev({ eventStart: '09:00', eventEnd: '07:00' }).checkOutTime, '07:00', '22 hours is the most');
});

test('matchOvernightPackage picks smallest fitting, else largest', () => {
  assert.equal(matchOvernightPackage(rows, 8).id, 'overnight-family');
  assert.equal(matchOvernightPackage(rows, 12).id, 'overnight-barkada');
  assert.equal(matchOvernightPackage(rows, 80).id, 'overnight-wholeresort');
});

test('rejections', () => {
  rejects(base('overnight-family', { guestCount: 20 }), 'PACKAGE_MISMATCH');
  rejects(base('overnight-family', { guestCount: 8, nights: 3 }), 'INVALID_DATES');
  rejects(base('overnight-family', { guestCount: 8, nights: 0 }), 'INVALID_DATES');
  rejects(base('day-tour', { nights: 2 }), 'INVALID_DATES');
  rejects(base('day-tour', { checkInDate: '2026-11-30' }), 'INVALID_DATES');
  rejects(base('day-tour', { checkInDate: addDays(TODAY, 549) }), 'INVALID_DATES');
  priceBooking(base('day-tour', { checkInDate: addDays(TODAY, 548) }));
  priceBooking(base('day-tour', { checkInDate: TODAY }));
  rejects(base('day-tour', { checkInDate: '2026-13-01' }), 'INVALID_DATES');
  rejects(base('event-birthday', { guestCount: 50, extras: { extendedHours: 1 } }), 'EXTRAS_NOT_ALLOWED');
  rejects(base('event-birthday', { guestCount: 50, extras: { eventDuration: 'constructor' } }), 'EXTRAS_NOT_ALLOWED');
  rejects(base('event-birthday', { guestCount: 50, extras: { eventDuration: '12' } }), 'EXTRAS_NOT_ALLOWED');
  rejects(base('event-birthday', { guestCount: 50, extras: { eventDuration: 7 } }), 'EXTRAS_NOT_ALLOWED');
  rejects(base('event-birthday', { guestCount: 50, extras: { eventDuration: 6 } }), 'EXTRAS_NOT_ALLOWED');
  rejects(base('event-birthday', { guestCount: 50, extras: { eventStart: '09:00', eventEnd: '07:30' } }), 'EXTRAS_NOT_ALLOWED');
  rejects(base('event-birthday', { guestCount: 50, extras: { eventStart: '09:00', eventEnd: '09:30' } }), 'EXTRAS_NOT_ALLOWED');
  rejects(base('event-birthday', { guestCount: 50, extras: { eventStart: '09:00', eventEnd: '09:00' } }), 'EXTRAS_NOT_ALLOWED');
  rejects(base('event-birthday', { guestCount: 50, extras: { eventStart: '9:00', eventEnd: '17:00' } }), 'EXTRAS_NOT_ALLOWED');
  rejects(base('event-birthday', { guestCount: 50, extras: { eventStart: '09:15', eventEnd: '17:00' } }), 'EXTRAS_NOT_ALLOWED');
  rejects(base('event-birthday', { guestCount: 50, extras: { eventStart: '09:00' } }), 'EXTRAS_NOT_ALLOWED');
  rejects(base('overnight-family', { guestCount: 8, extras: { extendedHours: 3 } }), 'EXTRAS_NOT_ALLOWED');
  rejects(base('day-tour', { guestCount: 91 }), 'GUEST_COUNT_OUT_OF_RANGE');
  rejects(base('day-tour', { guestCount: 0 }), 'GUEST_COUNT_OUT_OF_RANGE');
  rejects(base('day-tour', { guestCount: 1.5 }), 'GUEST_COUNT_OUT_OF_RANGE');
  rejects(base('day-tour', { pkg: { ...byId['day-tour'], is_active: 0 } }), 'INVALID_PACKAGE');
  rejects(base('day-tour', { packages: rows.filter((r) => r.id !== 'day-tour') }), 'INVALID_PACKAGE');
  rejects(base('day-tour', { promo: promos.RIVERSIDE500, promoEnabled: false }), 'PROMO_INVALID');
  rejects(base('event-birthday', { guestCount: 50, promo: promos.RIVERSIDE500 }), 'PROMO_INVALID');
  rejects(base('day-tour', { promo: promos.FORTSEARLY10 }), 'PROMO_INVALID');
});

test('an extra room with no price set is refused, never free', () => {
  const noPrice = rooms.map((r) => (r.id === 'room-vista' ? { ...r, addonPrice: undefined } : r));
  rejects(base('day-tour', { rooms: noPrice, extras: { rooms: ['room-vista'] } }), 'ROOM_NOT_ALLOWED');
});
