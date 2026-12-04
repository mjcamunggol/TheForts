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

export const needsSignIn = (res) => res.status === 401;
