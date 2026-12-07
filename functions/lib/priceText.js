// Fills price tokens in site copy the owner can't edit in the portal. Shared by browser and server.
// {gasFee} and {extendedRate} follow the 22-hour family package, which the copy describes.
export const PRICE_DEFAULTS = {
  mattressSingle: 150, mattressDouble: 200, excessDay: 100, excessNight: 150, upgradeRate: 1000, gasFee: 400, extendedRate: 500, roomFrom: 1000,
};

const TOKEN_RE = new RegExp(`\{(${Object.keys(PRICE_DEFAULTS).join('|')})\}`, 'g');
const money = (v, d) => '₱' + Number(Number.isFinite(v) ? v : d).toLocaleString('en-US');

export function fillPrices(text, prices = {}) {
  if (typeof text !== 'string') return text;
  return text.replace(TOKEN_RE, (_, k) => money(prices?.[k], PRICE_DEFAULTS[k]));
}

export function pricesFrom({ mattress_fees: fees, room_upgrade_rate: upgradeRate, packages, rooms } = {}) {
  const roomPrices = Array.isArray(rooms) ? rooms.map((r) => r?.addonPrice).filter(Number.isFinite) : [];
  const pkg = (id) => (Array.isArray(packages) ? packages.find((p) => p?.id === id) : undefined);
  return {
    mattressSingle: fees?.single, mattressDouble: fees?.double,
    excessDay: pkg('day-tour')?.excessFeePerHead, excessNight: pkg('night-tour')?.excessFeePerHead,
    upgradeRate, gasFee: pkg('overnight-family')?.gasFeeOption, extendedRate: pkg('overnight-family')?.extendedHourRate,
    roomFrom: roomPrices.length ? Math.min(...roomPrices) : undefined,
  };
}
