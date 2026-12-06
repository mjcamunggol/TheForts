const p = (key, tab, label, description) => ({ key, tab, label, description });

export const PERMISSIONS = [
  p('bookings.view', 'Reservations', 'See bookings', 'Open the bookings list and see each booking\'s details'),
  p('bookings.view_contact', 'Reservations', 'See guest phone and email', 'See the guest\'s phone number and email address on a booking'),
  p('bookings.view_internal_notes', 'Reservations', 'See internal notes', 'Read the private staff notes on a booking (guests never see these)'),
  p('bookings.create', 'Reservations', 'Create bookings', 'Make a new booking for a guest (for example a walk-in or phone booking)'),
  p('bookings.edit', 'Reservations', 'Edit bookings', 'Change a booking\'s dates, guests, package, extras, notes or expiry'),
  p('bookings.confirm', 'Reservations', 'Confirm bookings', 'Confirm a booking once the required deposit has been paid'),
  p('bookings.cancel', 'Reservations', 'Cancel bookings', 'Cancel a pending or confirmed booking, with a reason'),
  p('bookings.override_price', 'Reservations', 'Override the price', 'Set a booking\'s final price by hand instead of the calculated price, with a reason'),
  p('bookings.override_deposit', 'Reservations', 'Confirm without the full deposit', 'Confirm a booking even though the required deposit has not been paid, with a reason'),
  p('calendar.view', 'Calendar', 'See the calendar', 'See which dates and time blocks are booked'),
  p('payments.view', 'Payments', 'See payments and prices', 'See prices, discounts, amounts paid and the payments list'),
  p('payments.record', 'Payments', 'Record payments', 'Record a payment received for a booking'),
  p('payments.refund', 'Payments', 'Record refunds', 'Record money given back to a guest (refunds are never recorded automatically)'),
  p('payments.void', 'Payments', 'Void payments', 'Cancel a wrongly recorded payment, with a reason'),
  p('payments.record_gate', 'Payments', 'Record gate payments', 'Record cash or GCash collected at the gate (capped at the balance owed)'),
  p('promos.view', 'Promos', 'See promo codes', 'See promo codes and how many times each has been used'),
  p('promos.manage', 'Promos', 'Manage promo codes', 'Create, edit, switch on or off, and deactivate promo codes'),
  p('site.manage', 'Website Builder', 'Manage the website', 'Edit website content, packages, prices and holidays'),
  p('analytics.bookings', 'Analytics', 'See booking reports', 'See booking numbers and trends (no money figures)'),
  p('analytics.finance', 'Analytics', 'See finance reports', 'See income and money reports'),
  p('exports.download', 'Analytics', 'Download exports', 'Use Export CSV and Download backup on the Analytics tab'),
  p('analytics.past_months', 'Analytics', 'Enter past months', 'Enter revenue, bookings and expenses for months before the new system'),
  p('expenses.view', 'Expenses', 'See expenses', 'See the list of recorded expenses'),
  p('expenses.manage', 'Expenses', 'Manage expenses', 'Add, edit and delete expenses'),
  p('operations.view', 'Arrivals & Checklists', 'See arrivals and checklists', 'See today\'s arrivals and each stay\'s checklist'),
  p('operations.update', 'Arrivals & Checklists', 'Update checklists', 'Tick checklist items and update arrival details'),
  p('operations.collectible', 'Arrivals & Checklists', 'See the balance to collect', 'See the single balance figure to collect from a guest (no other money details)'),
  p('operations.complete', 'Arrivals & Checklists', 'Mark a stay completed', 'Mark a stay as completed, which also deletes the guest\'s gatepass QR code'),
  p('inventory.view', 'Add-ons & POS', 'See add-ons', 'See the add-on list and its prices'),
  p('inventory.manage', 'Add-ons & POS', 'Manage add-ons', 'Add, edit, price and switch off add-ons'),
  p('pos.add', 'Add-ons & POS', 'Add POS sales', 'Add items sold or used to a guest\'s bill'),
  p('gatepass.validate', 'Gatepass', 'Scan or type gatepass codes', 'Scan a guest\'s QR code or type their code to check it'),
  p('gatepass.accept', 'Gatepass', 'Let guests in', 'Accept a valid gatepass and record the guests\' entry'),
  p('gatepass.reject', 'Gatepass', 'Turn guests away', 'Reject a gatepass, with a reason'),
  p('gatepass.reverse', 'Gatepass', 'Undo an entry', 'Reverse an entry that was recorded by mistake (the original record is kept)'),
  p('users.manage', 'Users & Roles', 'Manage staff accounts', 'Create staff accounts, reset passwords, and turn accounts on or off'),
  p('roles.manage', 'Users & Roles', 'Manage roles', 'Create roles and choose what each role is allowed to do'),
  p('audit.view', 'Users & Roles', 'See the activity log', 'See the log of who changed what and when'),
  p('settings.manage', 'Settings', 'Manage settings', 'Change resort settings such as deposit rules, notifications and switches'),
];

// No screen in the dashboard uses these (API only, for Admin), so the role editor does not offer them.
export const NO_SCREEN = new Set(['analytics.bookings', 'analytics.past_months', 'gatepass.reverse', 'audit.view', 'settings.manage']);

const KEYS = new Set(PERMISSIONS.map((x) => x.key));

export const isKnownPermission = (key) => KEYS.has(key);

export function effectivePermissions(role, keys) {
  if (role?.is_system) return PERMISSIONS.map((x) => x.key);
  return [...new Set(keys ?? [])].filter((k) => KEYS.has(k));
}

export const can = (auth, key) => !!auth?.permissions?.includes(key);
