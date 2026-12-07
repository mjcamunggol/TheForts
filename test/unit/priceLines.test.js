// One price breakdown everywhere (spec 2026-12-06 Part B §5).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { priceLines, prepOf, extrasInput } from '../../functions/lib/priceLines.js';

const NEW = {
  nights: 2, base_amount: 16998, upgrade_amount: 3000, discount_amount: 1700, promo_code: 'FORTSEARLY10', room_tier_name: 'THE HIDEOUT + THE COZY DEN',
  extras_json: JSON.stringify({
    rooms: ['room-vista'], addons: { 'lpg-cooking': 1, charcoal: 3 }, extendedHours: 1,
    includedRooms: [{ id: 'room-hideout', name: 'THE HIDEOUT' }, { id: 'room-cozy-den', name: 'THE COZY DEN' }],
    roomLines: [{ id: 'room-vista', name: 'THE VISTA', price: 1500, nights: 2, amount: 3000 }],
    addonLines: [
      { key: 'lpg-cooking', label: 'Kitchen LPG', prep: 'Hook a tank', qty: 1, unitPrice: 400, per: 'night', nights: 2, amount: 800 },
      { key: 'charcoal', label: 'Charcoal', prep: '', qty: 3, unitPrice: 20, per: 'stay', nights: 1, amount: 60 },
    ],
    excessGuests: 0, excessAmount: 0, extendedAmount: 500,
  }),
};
const OLD = {
  nights: 1, base_amount: 10999, upgrade_amount: 1000, discount_amount: 0, promo_code: null, room_tier_name: 'Tier 5 • Barkada + Family Room',
  extras_json: JSON.stringify({ singleMattresses: 2, doubleMattresses: 1, includeGas: true, extendedHours: 0, upgradeTiers: 1, excessGuests: 2, excessAmount: 400, mattressAmount: 500, gasAmount: 400, extendedAmount: 0 }),
};

test('new booking: package, promo, extra room, add-ons, extended hours', () => {
  assert.deepEqual(priceLines(NEW), [
    { kind: 'package', label: 'Package (2 nights)', amount: 16998 },
    { kind: 'discount', label: 'Promo FORTSEARLY10 (package only)', amount: -1700 },
    { kind: 'room', label: 'Extra room: THE VISTA (₱1,500 × 2 nights)', amount: 3000 },
    { kind: 'addon', label: 'Kitchen LPG × 1 (2 nights)', amount: 800 },
    { kind: 'addon', label: 'Charcoal × 3', amount: 60 },
    { kind: 'extended', label: 'Extended stay (1 hr)', amount: 500 },
  ]);
});

test('old booking: tier upgrade, extra guests, mattresses and LPG keep their stored amounts', () => {
  assert.deepEqual(priceLines(OLD), [
    { kind: 'package', label: 'Package', amount: 10999 },
    { kind: 'room', label: 'Room upgrade', amount: 1000 },
    { kind: 'guests', label: 'Extra guests (2)', amount: 400 },
    { kind: 'addon', label: 'Extra mattresses', amount: 500 },
    { kind: 'addon', label: 'Kitchen LPG', amount: 400 },
  ]);
});

test('prep lists rooms and add-ons without money', () => {
  assert.deepEqual(prepOf(NEW), {
    rooms: ['THE HIDEOUT', 'THE COZY DEN'], extraRooms: ['THE VISTA'],
    addons: [{ label: 'Kitchen LPG', qty: 1, prep: 'Hook a tank' }, { label: 'Charcoal', qty: 3, prep: '' }],
  });
  assert.deepEqual(prepOf(OLD), {
    rooms: ['Tier 5 • Barkada + Family Room'], extraRooms: [],
    addons: [{ label: 'Extra Single Mattress', qty: 2, prep: '' }, { label: 'Extra Double Mattress', qty: 1, prep: '' }, { label: 'Kitchen LPG', qty: 1, prep: '' }],
  });
  assert.deepEqual(prepOf({ extras_json: 'not json' }), { rooms: [], extraRooms: [], addons: [] });
});

test('extrasInput turns stored extras back into inputs, old fields included', () => {
  assert.deepEqual(extrasInput(JSON.parse(NEW.extras_json)), { rooms: ['room-vista'], addons: { 'lpg-cooking': 1, charcoal: 3 }, extendedHours: 1, eventDuration: undefined, eventStart: undefined, eventEnd: undefined });
  assert.deepEqual(extrasInput(JSON.parse(OLD.extras_json)), { rooms: [], addons: { 'mattress-single': 2, 'mattress-double': 1, 'lpg-cooking': 1 }, extendedHours: 0, eventDuration: undefined, eventStart: undefined, eventEnd: undefined });
});

test('a staff-set price shows as its own line so the lines add up to the total', () => {
  const lines = priceLines({ ...NEW, price_overridden: 1, original_price: 21358, final_price: 18000 });
  assert.deepEqual(lines.at(-1), { kind: 'override', label: 'Price set by the resort', amount: 18000 - (21358 - 1700) });
  assert.equal(lines.reduce((s, l) => s + l.amount, 0), 18000);
  const event = priceLines({ nights: 1, base_amount: 0, discount_amount: 0, extras_json: '{}', price_overridden: 1, original_price: 0, final_price: 25000 });
  assert.deepEqual(event, [{ kind: 'override', label: 'Price set by the resort', amount: 25000 }]);
  assert.equal(priceLines({ ...NEW, price_overridden: 0, original_price: 21358, final_price: 19658 }).some((l) => l.kind === 'override'), false);
});

test('an old promo booking is not labelled package only (its discount was on the whole stay)', () => {
  const lines = priceLines({ ...OLD, discount_amount: 1100, promo_code: 'SAVE10' });
  assert.deepEqual(lines[1], { kind: 'discount', label: 'Promo SAVE10', amount: -1100 });
});
