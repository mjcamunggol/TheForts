import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PERMISSIONS, isKnownPermission, effectivePermissions, can } from '../../functions/lib/permissions.js';

test('catalog has every spec key exactly once', () => {
  const expected = ['bookings.view','bookings.view_contact','bookings.view_internal_notes','bookings.create','bookings.edit','bookings.confirm','bookings.cancel','bookings.override_price','bookings.override_deposit','calendar.view','payments.view','payments.record','payments.refund','payments.void','payments.record_gate','promos.view','promos.manage','site.manage','analytics.bookings','analytics.finance','analytics.past_months','expenses.view','expenses.manage','operations.view','operations.update','operations.collectible','operations.complete','inventory.view','inventory.manage','pos.add','gatepass.validate','gatepass.accept','gatepass.reject','gatepass.reverse','users.manage','roles.manage','audit.view','settings.manage','exports.download'];
  assert.deepEqual(PERMISSIONS.map((p) => p.key).sort(), expected.sort());
});
test('every entry has a valid tab, label and description', () => {
  const tabs = ['Reservations','Reservations: Payments','Gatepass','Arrivals & Checklists','Add-ons & POS','Promo Codes & Promos','Website Builder','Financial Analytics & Reports','Users & Roles','Settings'];
  for (const p of PERMISSIONS) {
    assert.ok(tabs.includes(p.tab), p.key);
    assert.ok(p.label && p.description, p.key);
  }
});
test('system role gets everything; custom role is filtered to known keys', () => {
  assert.equal(effectivePermissions({ is_system: 1 }, []).length, PERMISSIONS.length);
  assert.deepEqual(effectivePermissions({ is_system: 0 }, ['gatepass.accept', 'made.up']), ['gatepass.accept']);
  assert.deepEqual(effectivePermissions({ is_system: 0 }, ['gatepass.accept', 'gatepass.accept']), ['gatepass.accept']);
});
test('isKnownPermission and can', () => {
  assert.equal(isKnownPermission('pos.add'), true);
  assert.equal(isKnownPermission('nope'), false);
  assert.equal(can({ permissions: ['pos.add'] }, 'pos.add'), true);
  assert.equal(can({ permissions: [] }, 'pos.add'), false);
  assert.equal(can(null, 'pos.add'), false);
});

test('gatepass.regenerate is gone', () => {
  assert.equal(isKnownPermission('gatepass.regenerate'), false);
});
