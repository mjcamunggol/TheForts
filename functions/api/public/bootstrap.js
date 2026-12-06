import { parseAddons, publicAddons } from '../../lib/addons.js';
import { loadCatalog } from '../../lib/catalog.js';
import { clock } from '../../lib/clock.js';
import { manilaToday, addDays } from '../../lib/dates.js';
import { json } from '../../lib/http.js';

export const HORIZON_DAYS = 548;

export async function onRequestGet({ env }) {
  const now = clock.now();
  const from = manilaToday(now);
  const c = await loadCatalog(env.DB, { from, to: addDays(from, HORIZON_DAYS), now: now.toISOString() });
  return json({
    siteConfig: { ...c.siteConfig, addons: publicAddons(parseAddons(c.siteConfig.addons)), packages: c.packages },
    promosTab: c.promosTab,
    promoSystemEnabled: c.promoSystemEnabled,
    takenBlocks: c.takenBlocks,
  });
}
