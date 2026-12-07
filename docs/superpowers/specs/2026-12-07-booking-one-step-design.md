# Booking page: visit, schedule, guests and dates on one step (short design)

Owner approved 2026-12-07.

## Why
Today step 1 shows Overnight / Day Tour / Night Tour before the guest has said whether it's a resort stay or an event, so the page assumes "resort". Asking "What kind of visit are you planning?" first, on the same screen as the calendar, fixes that and cuts the wizard from 3 steps to 2. Guests still see free dates right away.

## Design (owner's order)
Step 1, "1. Visit, Dates & Guests", top to bottom:
1. "What kind of visit are you planning?" with the two visit cards (Resort Stay / Event), as they look today.
2. After a card is picked: its choices. Resort shows the 22-Hr Overnight / Day Tour / Night Tour pills (booked-on-this-date state kept). Event shows the event-type pills.
3. After a card is picked: the guest counter with its preset chips (owner: above the calendar).
4. The calendar card, always visible, so free dates show before anything is picked (dates-first stays).
5. The "not free for this schedule" warning, when it applies (no "Choose another date" button: the calendar is on this screen).
6. Continue button: "Choose Your Visit" until a card is picked, then "Pick a Date & Schedule" until a stay is picked, then "Continue to Room & Extras".

Step 2, "2. Room & Extras": today's step 3, unchanged. Back goes to step 1. Hold opens only on step 2 with everything done; the not-ready label reads "Finish Steps 1–2 First".

Progress pills: two instead of three. Promo cards jump to step 2, room and package cards to step 1, as today.

## Approaches
- **Merge into one step (chosen):** owner's request, fewest clicks, keeps the calendar on the first screen.
- Keep three steps and only reorder: still asks schedule before visit type on step 1; rejected.

## Not changing
Colours, card styles, buttons, pricing, availability rules, the Room & Extras step, the chatbot.
