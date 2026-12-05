export const SESSION_ENDED = 'Your session ended. Please sign in again.';

export const TABS = [
  { id: 'reservations', label: 'Reservations', any: ['bookings.view'] },
  { id: 'gatepass', label: 'Gate pass', any: ['gatepass.validate'] },
  { id: 'arrivals', label: 'Arrivals', any: ['operations.view'] },
  { id: 'inventory', label: 'Inventory', any: ['inventory.view'] },
  { id: 'promos', label: 'Promos', any: ['promos.view'] },
  { id: 'builder', label: 'Site builder', any: ['site.manage'] },
  { id: 'analytics', label: 'Analytics', any: ['analytics.finance', 'analytics.bookings'] },
  { id: 'users', label: 'Users', any: ['users.manage', 'roles.manage'] },
];

export const visibleTabs = (permissions) => TABS.filter((t) => t.any.some((p) => permissions.includes(p)));

export function groupPermissions(items) {
  const groups = [];
  for (const it of items) {
    let g = groups.find((x) => x.tab === it.tab);
    if (!g) groups.push(g = { tab: it.tab, items: [] });
    g.items.push(it);
  }
  return groups;
}

// Category checkbox: checks every box in the group, or clears them all when every one is already checked.
export const toggleGroup = (perms, keys) => (keys.every((k) => perms.includes(k))
  ? perms.filter((k) => !keys.includes(k))
  : [...perms, ...keys.filter((k) => !perms.includes(k))]);

export const needsSignIn = (res) => res.status === 401;

// Ruling: 403 FORBIDDEN gets the plain text; every other error shows the server's message. Callers handle 401 themselves.
export const errorText = (res) => (res.status === 403 && res.error.code === 'FORBIDDEN' ? "You don't have permission to do that." : res.error.message);

export const manilaDate = (d = new Date()) => d.toLocaleDateString('en-CA', { timeZone: 'Asia/Manila' });
export const manilaMonth = (d = new Date()) => manilaDate(d).slice(0, 7);
// crypto.randomUUID needs iOS 15.4+; older staff phones get 32 random hex digits instead.
export const newKey = () => (crypto.randomUUID
  ? crypto.randomUUID()
  : Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join(''));
