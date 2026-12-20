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
    return `Rooms & Extra Rooms:\n• The Cozy Den: up to 4 guests, private bathroom\n• The Vista: up to 5 guests, private bathroom\n• The Hideout: 4–8 guests, shared bathroom\n• The River Loft: 10–15 guests, private bathroom\n\nEvery exclusive package includes rooms matched to your group size. You can add any other room as an extra, priced per room per night (from {roomFrom}/night). Each room's price is shown when you pick it in Step 2 of the booking form.`;
  }
  if (q.includes('promo') || q.includes('discount') || q.includes('code')) {
    return `Active deals appear in the Promos section of our website whenever one is running. Click "Apply Promo & Book" on a deal, or open "Have a promo code?" in the Rate Breakdown while booking, and the discount is deducted automatically.`;
  }
  if (
    q.includes('exclusive') ||
    q.includes('day tour') ||
    q.includes('night tour') ||
    q.includes('whole resort') ||
    q.includes('rate') ||
    q.includes('package')
  ) {
    return `Exclusive Resort Packages (Weekday Mon–Thu / Weekend Fri–Sun & Hol):\n• Day Tour (8AM–5PM, w/ The Vista): ₱4,500 / ₱5,000\n• Night Tour (8PM–5AM, w/ The Vista): ₱7,000 / ₱7,500\n• Overnight Stay (1–8 pax, The Hideout + The Cozy Den): ₱7,999 / ₱8,999\n• Overnight Stay (9–15 pax, The River Loft): ₱10,999 / ₱11,999\n• Overnight Stay (16–20 pax, The River Loft + The Vista): ₱13,999 / ₱14,999\n• Whole Resort (21–30 pax, ALL 4 Rooms): ₱15,999 / ₱16,499`;
  }
  if (
    q.includes('extra') ||
    q.includes('excess') ||
    q.includes('mattress') ||
    q.includes('add-on') ||
    q.includes('lpg') ||
    q.includes('gas') ||
    q.includes('ice') ||
    q.includes('charcoal')
  ) {
    return `Official Add-On & Extra Guest Rates:\n• Extra Guest: {excessDay}/head (Day Tour) | {excessNight}/head/night (Night & Overnight)\n• Extra Room: from {roomFrom}/night\n• Extra Single Mattress: {mattressSingle}/night | Extra Double Mattress: {mattressDouble}/night\n• Kitchen LPG Cooking: {gasFee}/night (Zero corkage on food!)\n• Ice Box (6 packs): ₱210 | Ice Pack (5kg): ₱35 | Charcoal: ₱20\n• Extended Stay: {extendedRate}/hour (max 2 hours, subject to availability)`;
  }
  if (q.includes('event') || q.includes('venue') || q.includes('birthday') || q.includes('reunion')) {
    return `Events & Celebrations Venue Rentals (31–100 pax) are available for:\n• 8 Hours (9:00 AM – 5:00 PM)\n• 12 Hours (9:00 AM – 9:00 PM)\n• 22 Hours (9:00 AM – 7:00 AM next day)\n• Or a custom start and end, up to 22 hours\n\nIncludes Pavilion, designated pool area, and 1 changing/rest room. Overnight arrangements are agreed with the owner for each event. Choose "Events & Celebrations" in Step 1 of our booking form to request your custom quote!`;
  }
  if (
    q.includes('pay') ||
    q.includes('down') ||
    q.includes('cancel') ||
    q.includes('resched') ||
    q.includes('rule') ||
    q.includes('policy')
  ) {
    return `Booking & House Policies:\n• Booking places a 24-hour hold: pay the 50% down payment and upload the receipt on your Digital Gate Pass page; the remaining 50% (plus on-site add-ons) is paid on arrival.\n• Down payments are non-refundable; 1 reschedule allowed at least 7 days before check-in.\n• Karaoke ends strictly at 10:00 PM, no smoking inside AC rooms, and zero corkage on food!`;
  }
  if (
    q.includes('who made') ||
    q.includes('who built') ||
    q.includes('who created') ||
    q.includes('who designed') ||
    q.includes('developer') ||
    q.includes('designer') ||
    q.includes('creator')
  ) {
    return `This website was designed and developed by:\n• mjcamunggol — https://mjcamunggol.com\n• JP Crisostomo (jrmcrsstm) — https://www.linkedin.com/in/jpcrisostomo02/`;
  }

  return `Hi! Welcome to The Forts Riverside Private Resort in Bustos, Bulacan. We offer Exclusive Resort Bookings (Day Tour, Night Tour & Overnight Stays from ₱4,500–₱16,499; add extra rooms from {roomFrom}/night) and Event Venue Rentals (31–100 pax). How can I help plan your visit?`;
}
