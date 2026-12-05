// Fills {mattressSingle} {mattressDouble} {excessDay} {excessNight} in site copy. Shared by browser and server.
export const PRICE_DEFAULTS = { mattressSingle: 150, mattressDouble: 200, excessDay: 150, excessNight: 200 };

const money = (v, d) => '₱' + Number(Number.isFinite(v) ? v : d).toLocaleString('en-US');

export function fillPrices(text, prices = {}) {
  if (typeof text !== 'string') return text;
  return text.replace(/\{(mattressSingle|mattressDouble|excessDay|excessNight)\}/g, (_, k) => money(prices?.[k], PRICE_DEFAULTS[k]));
}

export function pricesFrom({ mattress_fees: fees, packages } = {}) {
  const fee = (id) => (Array.isArray(packages) ? packages.find((p) => p?.id === id)?.excessFeePerHead : undefined);
  return { mattressSingle: fees?.single, mattressDouble: fees?.double, excessDay: fee('day-tour'), excessNight: fee('night-tour') };
}
