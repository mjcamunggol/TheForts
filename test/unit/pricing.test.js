import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { createTestDb } from '../helpers/d1.js';
import { v2Price } from '../helpers/v2Price.js';
import { serializePackage } from '../../functions/lib/catalog.js';
import { BUILTIN_PH_HOLIDAYS } from '../../functions/lib/holidays.js';
import { addDays } from '../../functions/lib/dates.js';
import { checkPromo } from '../../functions/lib/promos.js';
import { priceBooking, matchOvernightPackage, EVENT_DURATIONS, MAX_EXTRA_HEADS, MAX_MATTRESSES, MAX_OVERNIGHT_NIGHTS } from '../../functions/lib/pricing.js';
import { PACKAGES_DATA } from '../../src/data/bookingData.js';

const TODAY = '2026-12-01';
const CUSTOM = { '2027-02-10': 'Resort Anniversary' };
const HOLIDAYS = { ...CUSTOM, ...BUILTIN_PH_HOLIDAYS };
const UPGRADE_RATE = 1000;

let rows, tiers, promos, byId;
before(async () => {
  const db = await createTestDb();
  rows = (await db.prepare('SELECT * FROM packages WHERE is_active = 1 ORDER BY sort_order').all()).results;
  tiers = JSON.parse(await db.prepare("SELECT config_json FROM site_config WHERE config_key = 'room_tiers'").first('config_json'));
  promos = Object.fromEntries((await db.prepare('SELECT * FROM promo_codes').all()).results.map((p) => [p.code, p]));
  byId = Object.fromEntries(rows.map((r) => [r.id, r]));
});

const base = (id, over = {}) => ({
  pkg: byId[id], packages: rows, tiers, upgradeRate: UPGRADE_RATE, holidays: HOLIDAYS, today: TODAY,
  checkInDate: '2026-12-03', nights: 1, guestCount: byId[id].min_pax, extras: {}, promo: null, promoEnabled: true, ...over,
});
const rejects = (input, code) => assert.throws(() => priceBooking(input), (e) => e.status === 422 && e.code === code, code);

test('constants', () => {
  assert.deepEqual(EVENT_DURATIONS, { 6: ['09:00', '15:00'], 8: ['09:00', '17:00'], 12: ['08:00', '20:00'] });
  assert.equal(MAX_OVERNIGHT_NIGHTS, 2);
  assert.equal(MAX_EXTRA_HEADS, 60);
  assert.equal(MAX_MATTRESSES, 60);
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
          const minTier = row.time_slot === 'event' ? null : priceBooking(base(row.id, { checkInDate, nights, guestCount })).minRoomTierLevel;
          const tierChoices = minTier === null ? [undefined] : tiers.map((t) => t.tierLevel).filter((l) => l >= minTier && (row.allow_room_upgrade || l === minTier));
          for (const tier of tierChoices) {
            const extraSets = [{}, {
              singleMattresses: row.allow_extra_mattress ? 2 : 0, doubleMattresses: row.allow_extra_mattress ? 1 : 0,
              includeGas: true, extendedHours: row.max_extended_hours,
            }];
            for (const extras of extraSets) {
              for (const code of [null, 'RIVERSIDE500', 'FORTSEARLY10']) {
                const input = base(row.id, { checkInDate, nights, guestCount, roomTierLevel: tier, extras, promo: code ? promos[code] : null });
                const oracle = (promo) => v2Price({
                  pkg: v2pkg, tiers, upgradeRate: UPGRADE_RATE, customHolidays: CUSTOM, dates: dts, guestCount,
                  selectedTier: tier ?? 1, single: extras.singleMattresses || 0, double: extras.doubleMattresses || 0,
                  gas: !!extras.includeGas, extendedHours: extras.extendedHours || 0,
                  appliedPromo: promo ? { code: promo.code, discountType: promo.discount_type, discountValue: promo.discount_value, minSpend: promo.min_spend } : null,
                  promoSystemEnabled: true,
                });
                if (code) {
                  const sub = oracle(null).subtotal;
                  if (!checkPromo(promos[code], { stayDate: checkInDate, category: row.category, subtotal: sub, enabled: true, isEvent: row.time_slot === 'event' }).ok) continue;
                }
                const q = priceBooking(input);
                const o = oracle(code ? promos[code] : null);
                const label = JSON.stringify({ id: row.id, checkInDate, nights, guestCount, tier, extras, code });
                assert.equal(q.finalPrice, o.total, label);
                assert.equal(q.requiredDeposit, o.downPayment50, label);
                assert.equal(q.discountAmount, o.promoDiscount, label);
                if (row.time_slot === 'event') { assert.equal(q.extrasAmount + q.baseAmount + q.upgradeAmount, 0, label); cases++; continue; }
                assert.equal(q.baseAmount, o.baseRate, label);
                assert.equal(q.upgradeAmount, o.roomUpgradeFee, label);
                assert.equal(q.excessAmount, o.excessFee, label);
                assert.equal(q.mattressAmount, o.mattressFee, label);
                assert.equal(q.gasAmount, o.gasFee, label);
                assert.equal(q.extendedAmount, o.extendedFee, label);
                assert.equal(q.originalPrice, o.subtotal, label);
                cases++;
              }
            }
          }
        }
      }
    }
  }
  assert.ok(cases > 1000, `ran ${cases} cases`);
});

test('pinned: overnight-family 2 nights', () => {
  const q = priceBooking(base('overnight-family', { nights: 2, guestCount: 8 }));
  assert.equal(q.baseAmount, 16998);
  assert.equal(q.finalPrice, 16998);
  assert.equal(q.requiredDeposit, 8499);
  assert.equal(q.balance, 8499);
  assert.equal(q.checkOutDate, '2026-12-05');
  assert.equal(q.nights, 2);
  assert.equal(q.promo, null);
  assert.equal(q.nightly.length, 2);
  const up = priceBooking(base('overnight-family', { nights: 2, guestCount: 8, roomTierLevel: 5 }));
  assert.equal(up.upgradeAmount, 4000);
  assert.equal(up.finalPrice, 20998);
  assert.equal(up.requiredDeposit, 10499);
  assert.equal(up.roomTierName, tiers.find((t) => t.tierLevel === 5).name);
  const pr = priceBooking(base('overnight-family', { nights: 2, guestCount: 8, roomTierLevel: 5, promo: promos.FORTSEARLY10 }));
  assert.equal(pr.discountAmount, 2100);
  assert.equal(pr.finalPrice, 18898);
  assert.equal(pr.requiredDeposit, 9449);
  assert.deepEqual(pr.promo, { code: 'FORTSEARLY10', type: 'PERCENT', value: 10 });
});

test('pinned: day-tour on a holiday with excess', () => {
  const q = priceBooking(base('day-tour', { checkInDate: '2026-12-08', guestCount: 35 }));
  assert.deepEqual(q.nightly[0], { date: '2026-12-08', rate: 5000, peak: true, holidayName: 'Feast of the Immaculate Conception' });
  assert.equal(q.minRoomTierLevel, 6);
  assert.equal(q.excessAmount, 750);
  assert.equal(q.finalPrice, 5750);
  assert.equal(q.requiredDeposit, 2875);
});

test('pinned: overnight-barkada extras', () => {
  const q = priceBooking(base('overnight-barkada', {
    checkInDate: '2026-12-07', guestCount: 12,
    extras: { singleMattresses: 2, doubleMattresses: 1, includeGas: true, extendedHours: 2 },
  }));
  assert.equal(q.mattressAmount, 500);
  assert.equal(q.gasAmount, 400);
  assert.equal(q.extendedAmount, 1000);
  assert.equal(q.extrasAmount, q.excessAmount + 500 + 400 + 1000);
  assert.equal(q.finalPrice, 12899);
  assert.equal(q.requiredDeposit, 6450);
  assert.deepEqual(q.extras, { singleMattresses: 2, doubleMattresses: 1, includeGas: true, extendedHours: 2 });
});

test('pinned: night tour spans midnight', () => {
  const q = priceBooking(base('night-tour', { checkInDate: '2026-12-05' }));
  assert.equal(q.checkOutDate, '2026-12-06');
  assert.equal(q.checkInTime, '20:00');
  assert.equal(q.checkOutTime, '05:00');
});

test('pinned: event inquiry is free', () => {
  const q = priceBooking(base('event-birthday', { checkInDate: '2026-12-05', guestCount: 50, extras: { eventDuration: 12 } }));
  for (const k of ['baseAmount', 'upgradeAmount', 'excessAmount', 'extrasAmount', 'originalPrice', 'discountAmount', 'finalPrice', 'requiredDeposit', 'balance']) assert.equal(q[k], 0, k);
  assert.equal(q.checkInTime, '08:00');
  assert.equal(q.checkOutTime, '20:00');
  assert.equal(q.checkOutDate, '2026-12-05');
  assert.equal(q.roomTierLevel, null);
  assert.equal(q.roomTierName, null);
  assert.equal(q.extras.eventDuration, 12);
  assert.equal(priceBooking(base('event-birthday', { guestCount: 50 })).extras.eventDuration, 8);
});

test('default tier is the min tier', () => {
  const q = priceBooking(base('overnight-family', { guestCount: 8 }));
  assert.equal(q.roomTierLevel, q.minRoomTierLevel);
  assert.equal(q.upgradeTiers, 0);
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
  rejects(base('overnight-barkada', { guestCount: 12, roomTierLevel: 3 }), 'ROOM_TIER_NOT_ALLOWED');
  rejects(base('overnight-wholeresort', { guestCount: 30, roomTierLevel: 7 }), 'ROOM_TIER_NOT_ALLOWED');
  rejects(base('event-birthday', { guestCount: 50, extras: { singleMattresses: 1 } }), 'EXTRAS_NOT_ALLOWED');
  rejects(base('event-birthday', { guestCount: 50, extras: { extendedHours: 1 } }), 'EXTRAS_NOT_ALLOWED');
  rejects(base('event-birthday', { guestCount: 50, extras: { eventDuration: 'constructor' } }), 'EXTRAS_NOT_ALLOWED');
  rejects(base('event-birthday', { guestCount: 50, extras: { eventDuration: '12' } }), 'EXTRAS_NOT_ALLOWED');
  const noUp = { ...byId['overnight-family'], allow_room_upgrade: 0 };
  const noUpList = rows.map((r) => (r.id === noUp.id ? noUp : r));
  rejects(base('overnight-family', { pkg: noUp, packages: noUpList, guestCount: 8, roomTierLevel: 4 }), 'ROOM_TIER_NOT_ALLOWED');
  assert.equal(priceBooking(base('overnight-family', { pkg: noUp, packages: noUpList, guestCount: 8 })).upgradeAmount, 0);
  rejects(base('day-tour', { extras: { singleMattresses: 1 } }), 'EXTRAS_NOT_ALLOWED');
  rejects(base('overnight-family', { guestCount: 8, extras: { extendedHours: 3 } }), 'EXTRAS_NOT_ALLOWED');
  rejects(base('overnight-family', { guestCount: 8, extras: { singleMattresses: 61 } }), 'EXTRAS_NOT_ALLOWED');
  rejects(base('overnight-family', { guestCount: 8, extras: { singleMattresses: -1 } }), 'EXTRAS_NOT_ALLOWED');
  rejects(base('event-birthday', { guestCount: 50, extras: { eventDuration: 7 } }), 'EXTRAS_NOT_ALLOWED');
  rejects(base('day-tour', { guestCount: 91 }), 'GUEST_COUNT_OUT_OF_RANGE');
  rejects(base('day-tour', { guestCount: 0 }), 'GUEST_COUNT_OUT_OF_RANGE');
  rejects(base('day-tour', { guestCount: 1.5 }), 'GUEST_COUNT_OUT_OF_RANGE');
  rejects(base('day-tour', { pkg: { ...byId['day-tour'], is_active: 0 } }), 'INVALID_PACKAGE');
  rejects(base('day-tour', { packages: rows.filter((r) => r.id !== 'day-tour') }), 'INVALID_PACKAGE');
  rejects(base('day-tour', { promo: promos.RIVERSIDE500, promoEnabled: false }), 'PROMO_INVALID');
  rejects(base('event-birthday', { guestCount: 50, promo: promos.RIVERSIDE500 }), 'PROMO_INVALID');
  rejects(base('day-tour', { promo: promos.FORTSEARLY10 }), 'PROMO_INVALID');
});

test('fixedPromo applies stored terms even when the code is off', () => {
  const input = base('overnight-family', { guestCount: 4, promoEnabled: false, promo: null });
  const plain = priceBooking(input);
  const q = priceBooking({ ...input, fixedPromo: { code: 'X', type: 'PERCENT', value: 10 } });
  assert.equal(q.discountAmount, Math.round(plain.originalPrice * 0.1));
  assert.deepEqual(q.promo, { code: 'X', type: 'PERCENT', value: 10 });
  assert.equal(q.finalPrice, plain.originalPrice - q.discountAmount);
});

test('events ignore includeGas', () => {
  const q = priceBooking(base('event-birthday', { guestCount: 40, extras: { includeGas: true } }));
  assert.equal(q.extras.includeGas, false);
});

test('mattress fees come from input, constants when absent', () => {
  const input = { checkInDate: '2026-12-07', guestCount: 12, extras: { singleMattresses: 2, doubleMattresses: 1 } };
  assert.equal(priceBooking(base('overnight-barkada', input)).mattressAmount, 500);
  assert.equal(priceBooking({ ...base('overnight-barkada', input), mattressFees: { single: 200, double: 250 } }).mattressAmount, 650);
});
