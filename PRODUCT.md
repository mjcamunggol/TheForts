# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

- **Families and reunions:** extended families renting the whole resort for a birthday, reunion or holiday overnight.
- **Barkadas:** friend groups booking an overnight hangout with swimming, inuman and karaoke.

They usually plan as a group: one person finds the resort, checks the date and the price, then shares it with the family or barkada group chat before anyone pays. Most browse on a phone.

Secondary: event bookers (debuts, christenings, company outings, 31–100 guests) using the venue rental.

## Product Purpose

The public site at `/` lets a group pick a package, see a real price for a real date, and place a 24-hour reservation hold, then pay a 50% deposit by GCash (or bank transfer) and track it at `/track`. Success means a group can go from "where should we go?" to a held date without messaging the owner, and arrives knowing the rules.

## Positioning

A private resort beside the Angat River in Bustos, Bulacan, rented to one group at a time. The river is the reason for the name and the lead selling point, according to the owner.

## Operating Context

- Guests compare resorts on Facebook and Google, then decide in a group chat.
- Payment is manual: a GCash or bank deposit, then a screenshot uploaded on the Booking Tracker. Unpaid holds expire after 24 hours.
- Staff and owner run operations in `/staff` and `/portal` (not covered by this file's public-site scope).

## Capabilities and Constraints

- Packages: Day Tour (8AM–5PM), Night Tour (8PM–5AM), Overnight Stay (2PM–12NN, up to 2 nights) in group-size bands up to 30 guests, and Events for 31–100 guests.
- Rooms: The Cozy Den, The Vista, The Hideout, The River Loft. Each package includes fixed rooms; others can be added per night.
- Weekday (Mon–Thu) and weekend/holiday (Fri–Sun, holidays) rates differ.
- Content (prices, rooms, FAQs, payment accounts, photos) can be overridden by the owner's CMS; the code holds fallbacks.
- Rules guests must see before paying: the 50% deposit is non-refundable; one reschedule at least 7 days before check-in; karaoke ends at 10PM.
- Open: a verified BDO account number. The seeded one is a placeholder and is hidden until the owner saves a real one.

## Brand Commitments

- Name: The Forts Riverside (Private Resort).
- The scroll-driven day-to-night hero stays. It maps to the Day and Night Tour products.
- Look: the classic resort site (big photography, serif headline, navy and gold), chosen on purpose by the owner on 2026-12-20. The craft bar is the Airbnb listing page and the leading Philippine resorts (Balesin, The Farm at San Benito, Shangri-La Boracay). Conventions are embraced, executed well, never parodied.
- Voice: warm English with natural Taglish and local terms (barkada, inuman, CR, 12NN). Friendly and direct, never stiff or legalistic.

## Evidence on Hand

- Photos in `public/`: day and night drone shots of the resort (`herobg.jpg`, `herobg_night.jpg`), pool (`swimming.jpg`), balcony (`balcony.jpg`), garden swing (`garden.jpg`), pavilion (`function.jpg`), kitchen (`kitchen.jpg`), and the four rooms.
- No dedicated river photo yet. Do not fake one.
- Four real guest reviews (Google and Facebook) in `src/data/siteContent.js`. Do not invent more reviews, ratings or counts.

## Product Principles

1. Show the real price for the real date before asking for anything.
2. Say the rules that cost money (non-refundable deposit, hold expiry) where the guest commits, not only in a policy tab.
3. Built for the group decision: everything a guest needs to share with the group chat is one tap away.
4. Honest states: when something can't load, say so and give a way to reach a person.

## Accessibility & Inclusion

WCAG 2.2 AA for text contrast, labels and keyboard use. Phone-first layouts with thumb-reachable booking actions.
