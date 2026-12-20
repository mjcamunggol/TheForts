# The Forts Riverside — Design System

Public guest site (`src/App.jsx`, `/track`). Direction chosen 2026-12-20: **the classic resort site**
(big photo, elegant serif title, search bar; navy, white and gold), executed at the level of an
Airbnb listing page or a leading PH resort site. No irony, no gimmicks. See PRODUCT.md for who it serves.

## Principles

1. **The booking is the product.** Price, dates and the deposit rules are always one glance away
   (rate legend over the calendar, mobile total bar, terms listed before the hold form).
2. **Say true things only.** Ratings are computed from `REVIEWS_DATA`; payment channels only show
   when a real account exists (`hasBdoAccount`). Never invent figures, reviews or photos.
3. **Quiet chrome, loud photos.** Surfaces are white or warm off-white; the photography and the
   day-to-night drone hero carry the feeling.
4. **Lists over card grids.** Rules, terms, FAQ and reviews are hairline-divided lists. Cards are
   reserved for things you choose (rooms, packages, add-ons). Never nest cards.

## Color

| Token | Hex | Use |
|---|---|---|
| Navy | `#102E46` | Text, primary buttons, dark sections (grounds, rate card, footer) |
| Deep navy | `#0C2235` | Announcement line, overlays |
| Gold | `#C2A06B` | Accents **on navy only** (≈6:1). Never as text on light surfaces |
| Bronze | `#7A5E36` | Small accent text on light surfaces (passes 4.5:1) |
| Star | `#8A6A3B` | Review stars on light surfaces |
| White | `#FFFFFF` | Page background, booking pill |
| Cream | `#F6F5F2` | Alternate section background |
| Sand | `#F1EFEA` | Alternate section, hover fills, selected states |
| Hairline | `#E3DFD7` | Borders and list dividers |
| Peak tint | `#EADFCB` @70% | Weekend/holiday days in the calendar |

Text opacity floor: navy text is never below `/80` on light; cream text is never below `/80` on navy.
Disabled controls may go lower.

## Type

- **Display:** Gilda Display 400 (`font-brand-serif`, `text-wrap: balance`). Section titles
  `text-4xl sm:text-5xl`, tracking `-0.015em`. Never bold.
- **Text/UI:** Figtree 400–700. Body `text-sm`/`text-base`; the smallest size is `text-xs` (12px).
- **Numbers:** `tabular-nums` in Figtree. Monospace (JetBrains Mono) is only for the booking ID.
- No eyebrows/kickers above headings, no section numbers, no all-caps labels.

## Layout & components

- Container `max-w-6xl`, section padding `py-20 sm:py-28 px-5 sm:px-8`; headings then a
  one-sentence deck at `max-w-xl`.
- Header: floating white pill; `scroll-padding-top: 6rem` keeps anchored headings clear of it.
- Hero: sticky day-to-night drone scroll (`150svh`/`200svh`), plain serif h1, white search pill
  (stacks below `lg`), navy CTA.
- Buttons: pill (`rounded-full`); primary navy on light, gold `forts-booking-cta` on navy.
- Dialogs: focus moves in, Tab is trapped, Escape closes, focus returns to the trigger
  (falls back to `#hold-dates-trigger`). Overlays sit at `z-[60]`, above the chatbot (`z-50`).
- Mobile booking bar: shown while `#booking-calendar` is on screen; it sets
  `--forts-bottom-bar` so the chatbot launcher moves up.
- Motion: `.reveal` fade/rise 0.55s, driven by one IntersectionObserver plus a MutationObserver
  (late or re-rendered nodes are re-observed). Reduced motion shows everything at once.
  Carousels autoplay only with a visible Pause control and pause on hover/focus.

## Accessibility floor

WCAG 2.2 AA: 4.5:1 text contrast, `:focus-visible` outline, skip link to `<main id="main">`,
labelled inputs with `autocomplete`, calendar days carry `aria-label` + `aria-pressed`,
live regions for availability status and the chatbot log.
