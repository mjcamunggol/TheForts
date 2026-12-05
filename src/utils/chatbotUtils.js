import { fillPrices } from '../../functions/lib/priceText.js';

export function getLocalFallbackAnswer(userText, prices) {
  return fillPrices(buildFallbackAnswer(userText), prices);
}

function buildFallbackAnswer(userText) {
  const q = userText.toLowerCase();

  if (
    q.includes('upgrade') ||
    q.includes('room') ||
    q.includes('vista') ||
    q.includes('cozy') ||
    q.includes('hideout') ||
    q.includes('loft') ||
    q.includes('tier')
  ) {
    return `Room Selection & Upgrades (+{upgradeRate} per tier up PER NIGHT):\n• Tier 1: The Cozy Den (up to 4 pax)\n• Tier 2: The Vista Overlooking Room (up to 5 pax)\n• Tier 3: Hideout + Family Room (up to 8 pax)\n• Tier 4: The River Loft Barkada Room (10–15 pax)\n• Tier 5: Barkada + Family Room (16–20 pax)\n• Tier 6: ALL 4 Resort Rooms (21–30 pax)\n\nNote: You can upgrade to any higher tier (+{upgradeRate}/night per tier), while downgrades below your guest count are locked for comfort!`;
  }
  if (q.includes('promo') || q.includes('discount') || q.includes('code')) {
    return `Check the "Promos" tab at the top of our website to view active seasonal deals! Click "Apply Promo & Book" on any offer or enter your Promo Code in Step 3 of the booking calculator to deduct your discount automatically.`;
  }
  if (
    q.includes('exclusive') ||
    q.includes('day tour') ||
    q.includes('night tour') ||
    q.includes('whole resort') ||
    q.includes('rate') ||
    q.includes('package')
  ) {
    return `Exclusive Resort Packages (Weekday Mon–Thu / Weekend Fri–Sun & Hol):\n• Day Tour (8AM–5PM, w/ Tier 1 Room): ₱4,500 / ₱5,000\n• Night Tour (8PM–5AM, w/ Tier 2 Family Room): ₱7,000 / ₱7,500\n• 22-Hr Stay (1–8 pax, Hideout + Family Room): ₱7,999 / ₱8,999\n• 22-Hr Stay (9–15 pax, The River Loft): ₱10,999 / ₱11,999\n• 22-Hr Stay (16–20 pax, Barkada + Family Room): ₱13,999 / ₱14,999\n• Whole Resort (21–30 pax, ALL 4 Rooms): ₱15,999 / ₱16,499`;
  }
  if (
    q.includes('extra') ||
    q.includes('excess') ||
    q.includes('mattress') ||
    q.includes('add-on') ||
    q.includes('lpg') ||
    q.includes('gas') ||
    q.includes('floater') ||
    q.includes('ice') ||
    q.includes('charcoal')
  ) {
    return `Official Add-On & Extra Guest Rates:\n• Extra Guest: {excessDay}/head (Day Tour) | {excessNight}/head/night (Night & 22-Hr)\n• Room Upgrade: +{upgradeRate} per tier up per night\n• Extra Single Mattress: {mattressSingle}/night | Extra Double Mattress: {mattressDouble}/night\n• Kitchen LPG Cooking: {gasFee}/night (Zero corkage on food!)\n• Pool Floater: ₱75/stay (+₱100 refundable deposit)\n• Ice Box (6 packs): ₱210 | Ice Pack (5kg): ₱35 | Charcoal: ₱20`;
  }
  if (q.includes('event') || q.includes('venue') || q.includes('birthday') || q.includes('reunion')) {
    return `Events & Celebrations Venue Rentals (31–100 pax) are available for:\n• 6 Hours (9:00 AM – 3:00 PM)\n• 8 Hours (9:00 AM – 5:00 PM)\n• 12 Hours (8:00 AM – 8:00 PM)\n\nIncludes Pavilion, designated pool area, and 1 changing/rest room. Choose "Events & Celebrations" in Step 1 of our booking guide to request your custom quote!`;
  }
  if (
    q.includes('pay') ||
    q.includes('down') ||
    q.includes('cancel') ||
    q.includes('resched') ||
    q.includes('rule') ||
    q.includes('policy')
  ) {
    return `Booking & House Policies:\n• 50% down payment within 24 hours locks your dates (upload receipt directly on your Digital Gate Pass page!); remaining 50% is paid on arrival.\n• Down payments are non-refundable; 1 reschedule allowed at least 7 days before check-in.\n• Karaoke ends strictly at 10:00 PM, no smoking inside AC rooms, and zero corkage on food!`;
  }

  return `Hi! Welcome to The Forts Riverside Private Resort in Bustos, Bulacan. We offer Exclusive Resort Bookings (Day Tour, Night Tour & 22-Hr Stays from ₱4,500–₱16,499 with +{upgradeRate}/night room tier upgrades) and Event Venue Rentals (31–100 pax). How can I help plan your visit?`;
}
