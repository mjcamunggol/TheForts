import {
  Clock,
  Users,
  Sun,
  Utensils,
  Car,
  Waves,
  ShieldCheck,
  AlertCircle,
  Trees,
  Mic2,
  BedDouble
} from 'lucide-react';
import { FALLBACK_IMAGES, SITE_IMAGES } from './bookingData.js';

export const DEFAULT_ANNOUNCEMENT_BANNER = {
  highlight: 'Now Open for Exclusive Resort & Event Bookings!',
  subtext1: '100% Private Pool, Pavilion & Riverside Access',
  subtext2: 'Add Extra Rooms from {roomFrom}/night'
};

// The original seed shipped a sequential placeholder BDO number. Treat it as "no BDO account"
// until the owner saves a real one in the admin portal.
const PLACEHOLDER_BDO_DIGITS = '001234567890';
export const hasBdoAccount = (accounts) => {
  const digits = String(accounts?.bdoCopyValue || accounts?.bdoNumber || '').replace(/\D/g, '');
  return digits.length >= 10 && digits !== PLACEHOLDER_BDO_DIGITS;
};

export const DEFAULT_PAYMENT_ACCOUNTS = {
  gcashNumber: '0960 503 8082',
  gcashCopyValue: '09605038082',
  gcashAccountName: 'Therese Fortin',
  // No verified BDO account yet: leave blank so guests are never shown a placeholder.
  bdoNumber: '',
  bdoCopyValue: '',
  bdoAccountName: 'Therese Fortin',
  contactPhone: '0960 503 8082',
  facebookUrl: 'https://www.facebook.com/theforts.ph/'
};

export const AMENITIES_GALLERY = [
  {
    id: 'amenity-pool',
    title: 'Swimming Pool Area',
    tag: 'Private Resort Access',
    localSrc: SITE_IMAGES.swimmingPoolArea,
    fallbackSrc: FALLBACK_IMAGES.swimmingPoolArea,
    icon: Waves,
    description:
      'Refreshing blue-tiled swimming pool with dedicated adult and kiddie sections, overhead sun-shade canopy, and warm string lighting for relaxing swims.',
    highlights: ['Overhead Shade Canopy', 'Kiddie & Adult Sections', 'Warm Night String Lights']
  },
  {
    id: 'amenity-balcony',
    title: 'Riverside Balcony Area',
    tag: 'Direct Angat River & Sunset View',
    localSrc: SITE_IMAGES.riversideBalconyArea,
    fallbackSrc: FALLBACK_IMAGES.riversideBalconyArea,
    icon: Sun,
    description:
      'Our signature elevated deck overlooking the tranquil Angat River. The best spot at the resort for morning coffee, golden-hour sunset photos, and cool breezes.',
    highlights: ['Unobstructed River View', 'Golden-Hour Photo Spot', 'Breezy Open-Air Deck']
  },
  {
    id: 'amenity-function',
    title: 'Function Space & Karaoke Area',
    tag: 'Karaoke Included (Until 10 PM)',
    localSrc: SITE_IMAGES.functionSpace,
    fallbackSrc: FALLBACK_IMAGES.functionSpace,
    icon: Mic2,
    description:
      'Spacious, well-ventilated covered pavilion right beside the pool—equipped with karaoke use (until 10:00 PM) and Wi-Fi access for dining, celebrations, and bonding.',
    highlights: ['Karaoke Included (Until 10 PM)', 'Free Wi-Fi Access', 'Covered Dining Pavilion']
  },
  {
    id: 'amenity-kitchen',
    title: 'Kitchen & LPG Cooking Area',
    tag: 'Optional LPG Add-On (+{gasFee}/night)',
    localSrc: SITE_IMAGES.kitchenArea,
    fallbackSrc: FALLBACK_IMAGES.kitchenArea,
    icon: Utensils,
    description:
      'Prepare hot meals with ease. Includes prep counter, sink, and zero corkage on outside food and drinks (optional +{gasFee}/night LPG cooking use).',
    highlights: ['Optional LPG (+{gasFee}/night)', 'Prep Counter & Sink', 'No Corkage on Food']
  },
  {
    id: 'amenity-recreation',
    title: 'Recreational & Parking Court',
    tag: 'Free On-Site Parking',
    localSrc: SITE_IMAGES.recreationalArea,
    fallbackSrc: FALLBACK_IMAGES.recreationalArea,
    icon: Car,
    description:
      'Wide gated concrete court where guests can play outdoor games or park private vehicles securely inside the resort grounds.',
    highlights: ['Included Parking Space', 'Badminton & Outdoor Games', 'Secure Gated Grounds']
  },
  {
    id: 'amenity-garden',
    title: 'Riverside Garden & Common Areas',
    tag: 'Nature & Relaxation',
    localSrc: SITE_IMAGES.gardenArea,
    fallbackSrc: FALLBACK_IMAGES.gardenArea,
    icon: Trees,
    description:
      'Surrounded by lush trees and tropical plants along the riverbank, featuring shaded umbrella seating where you can unwind in nature.',
    highlights: ['Shaded Umbrella Seating', 'Riverside Access', 'Peaceful Nature Vibe']
  }
];

export const STAYCATION_POLICIES_PDF = [
  {
    num: '01',
    title: 'Check-in & Check-out Schedules',
    icon: Clock,
    items: [
      'Overnight Stay: Check-in 2:00 PM | Check-out 12:00 NN. Book up to 2 nights (3 days).',
      'Day Tour: 8:00 AM – 5:00 PM (9 hrs) | Night Tour: 8:00 PM – 5:00 AM (9 hrs).',
      'Extended stay is subject to availability at {extendedRate}/hour (max 2 hours).'
    ]
  },
  {
    num: '02',
    title: 'Guest Capacity & Excess Head Fees',
    icon: Users,
    items: [
      'Only registered guests are allowed. Additional guests beyond package max capacity: {excessDay}/head (Day Tour) or {excessNight}/head per night (Night Tour & Overnight Stay).',
      'Events Venue Rental accommodates 31–100+ guests under a customized event quotation.'
    ]
  },
  {
    num: '03',
    title: 'Rooms & Extra Rooms',
    icon: BedDouble,
    items: [
      'Every package comes with its rooms included, matched to your group size.',
      'Any other room can be added as an extra, priced per room per night (from {roomFrom}/night).'
    ]
  },
  {
    num: '04',
    title: 'Swimming Pool Rules',
    icon: Waves,
    items: [
      'Guests swim at their own risk; children must be supervised by a responsible adult at all times.',
      'Strictly no food, drinks, glass containers, or pets inside the swimming pool.'
    ]
  },
  {
    num: '05',
    title: 'Karaoke & Quiet Hours',
    icon: Mic2,
    items: [
      'Karaoke is included with Exclusive Resort bookings and strictly ends at 10:00 PM.',
      'Please keep outdoor sound at a neighbor-friendly volume after 10:00 PM.'
    ]
  },
  {
    num: '06',
    title: 'Kitchen, Cooking & Zero Corkage',
    icon: Utensils,
    items: [
      'Outside food and drinks are welcome with ZERO corkage fee.',
      'LPG cooking use is available for +{gasFee}/night. Turn off LPG valves after cooking and keep kitchen counters tidy.'
    ]
  },
  {
    num: '07',
    title: 'Property Care & Cleanliness',
    icon: ShieldCheck,
    items: [
      'Do not move mattresses or furniture between rooms without staff permission.'
    ]
  },
  {
    num: '08',
    title: 'Safety & Prohibited Activities',
    icon: AlertCircle,
    items: [
      'Strictly no smoking or vaping inside air-conditioned rooms.',
      'No illegal substances, firearms, or hazardous fireworks on resort premises.'
    ]
  }
];

export const PAYMENT_CANCELLATION_PDF = [
  {
    title: '1. Reservation Hold & 50% Down Payment',
    items: [
      'Submitting a reservation places a 24-hour hold on your dates. Unpaid holds automatically expire after 24 hours.',
      'Settle the 50% down payment via GCash or BDO and upload your payment screenshot directly on your Booking Tracker / Gate Pass page.',
      'The remaining 50% balance (plus any on-site add-ons) is settled upon arrival.'
    ]
  },
  {
    title: '2. Cancellation & No-Show Policy',
    items: [
      'Down payments are non-refundable for guest-initiated cancellations or no-shows.',
      'Please inform management as early as possible if your plans change.'
    ]
  },
  {
    title: '3. Rescheduling Policy (7-Day Rule)',
    items: [
      'One reschedule is allowed if requested at least 7 days before check-in, subject to calendar availability.',
      'Any rate difference (e.g., moving from Weekday to Weekend/Holiday) must be settled by the guest.'
    ]
  },
  {
    title: '4. Cancellation by the Resort & Agreement',
    items: [
      'If The Forts must cancel due to force majeure, guests may choose a full refund or free reschedule.',
      'Settling the 50% deposit confirms acceptance of all house rules and policies.'
    ]
  }
];

export const REVIEWS_DATA = [
  {
    id: 'rev-1',
    name: 'Joe Baluyut',
    stayType: 'Google Review',
    date: 'October 2025',
    rating: 5,
    highlight: 'Love the river view!',
    comment: 'Recommended for family and friends events. Super fun!'
  },
  {
    id: 'rev-2',
    name: 'Zyrah Red',
    stayType: 'Google Review',
    date: 'September 2025',
    rating: 5,
    highlight: 'Place is huge with good ambiance.',
    comment: 'Nice Place to visit with your Family & Friends.'
  },
  {
    id: 'rev-3',
    name: 'Mary Christine Recto',
    stayType: 'Facebook Review',
    date: 'September 2026',
    rating: 5,
    highlight: 'Would definitely come back!',
    comment: 'Clean place, nice staff, and a relaxing stay.'
  },
  {
    id: 'rev-4',
    name: 'Therese David',
    stayType: 'Facebook Review',
    date: 'July 2025',
    rating: 5,
    highlight:
      'Whether you’re looking to unwind, reconnect, or simply escape the noise of the city—this resort is worth every peso.',
    comment:
      'Highly recommended! Just had the most amazing stay with our SFC Family at this private resort! Ideal for family getaways and barkada trips.'
  }
];

export const FAQS_DATA = [
  {
    question: 'What are the two ways to book The Forts Riverside?',
    answer:
      'We offer (1) Exclusive Resort Bookings for 1–30 guests (choose Day Tour 8AM–5PM, Night Tour 8PM–5AM, or Overnight Stay 2PM–12NN with private access to pools, pavilion, riverside balcony & rooms) and (2) Events & Celebrations Venue Rental for 31–100 guests (8, 12, or 22 hours, or custom hours).'
  },
  {
    question: 'Which rooms are included, and can I add more?',
    answer:
      "Every Exclusive Resort package comes with fixed rooms matched to your group size. You can add any other room as an extra, priced per room per night (from {roomFrom}/night). Each room's price is shown when you pick it."
  },
  {
    question: 'How do Promo Codes work?',
    answer:
      'Active deals appear in the Promos section of this page whenever one is running. Click "Apply Promo & Book" on a deal, or open "Have a promo code?" in the Rate Breakdown while booking. The discount comes off your total and your 50% down payment right away.'
  },
  {
    question: 'How many nights can we book, and what are the add-on prices?',
    answer:
      'Overnight exclusive stays can be booked for up to 3 Days & 2 Nights. Optional add-ons include Kitchen LPG cooking (+{gasFee}/night), Extra Single Mattress (+{mattressSingle}/night), Extra Double Mattress (+{mattressDouble}/night), Ice Box (₱210), Ice Pack (₱35), and Charcoal (₱20).'
  },
  {
    question: 'How do I confirm my 24-hour reservation hold?',
    answer:
      'Once you submit your reservation, you receive a unique Reference ID (e.g., FORTS-482910) and Digital Gate Pass link where you can upload your 50% GCash/BDO payment screenshot directly online within 24 hours.'
  }
];

export const DEFAULT_PROMOS_TAB = [
  {
    id: 1,
    title: 'Weekday Barkada & Family Escape',
    badge_label: '₱500 OFF',
    description:
      'Enjoy ₱500 OFF on any Exclusive Overnight Stay from Monday to Thursday! Automatically applies to your rate breakdown.',
    promo_code: 'RIVERSIDE500',
    target_package_id: 'overnight-family',
    valid_until: '2027-03-31',
    is_active: 1
  },
  {
    id: 2,
    title: 'Early Bird 10% Resort Saver',
    badge_label: '10% OFF',
    description:
      'Planning a big family celebration or Whole Resort takeover? Apply code FORTSEARLY10 on bookings ₱10,000 and up!',
    promo_code: 'FORTSEARLY10',
    target_package_id: 'overnight-wholeresort',
    valid_until: '2027-06-30',
    is_active: 1
  }
];

export const DEFAULT_PROMO_CODES = [
  {
    code: 'RIVERSIDE500',
    description: '₱500 OFF Exclusive Resort Bookings (Min ₱7,000)',
    discount_type: 'FIXED',
    discount_value: 500,
    min_spend: 7000,
    applicable_category: 'resort',
    valid_from: null,
    valid_until: '2027-03-31',
    max_uses: 100,
    current_uses: 0,
    is_active: 1
  },
  {
    code: 'FORTSEARLY10',
    description: '10% OFF Resort Stays ₱10,000+',
    discount_type: 'PERCENT',
    discount_value: 10,
    min_spend: 10000,
    applicable_category: 'resort',
    valid_from: null,
    valid_until: '2027-06-30',
    max_uses: 50,
    current_uses: 0,
    is_active: 1
  }
];

export const TURNOVER_CHECKLIST_ITEMS = [
  { key: 'pool_skimmed', label: 'Swimming pool skimmed & water clarity checked' },
  { key: 'rooms_ac_linens', label: 'Assigned rooms sanitized, fresh linens & AC pre-cooled' },
  { key: 'cr_sanitized', label: 'Bathrooms / CR cleaned & tissue/soap restocked' },
  { key: 'karaoke_wifi', label: 'Karaoke microphones & Wi-Fi router tested' },
  { key: 'lpg_kitchen', label: 'Kitchen counter cleaned & LPG valve safety checked' },
  { key: 'checkout_inspection', label: 'Post-stay room inspection cleared' }
];
