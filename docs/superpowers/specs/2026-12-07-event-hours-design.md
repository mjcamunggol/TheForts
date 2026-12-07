# Event hours: 8 / 12 / 22 / Custom (owner approved 2026-12-07)

## Why
The owner wants event guests to pick longer or exact event times, and to be told up front when those hours collide with another booking. The 6-hour option goes away.

## What the guest sees (booking page, step 2, event box)
- Choices: **8 Hours (9:00 AM – 5:00 PM)**, **12 Hours (9:00 AM – 9:00 PM)**, **22 Hours (9:00 AM – 7:00 AM next day)**, **Custom Hours**.
- Custom Hours: a Start time and an End time dropdown in 30-minute steps. End earlier than (or equal to) start means the next day. A line shows the length ("6 hours"). Allowed: 1 to 22 hours (owner: max 22; minimum 1 is my call).
- Note in the box, always: "Our rooms and beds can accommodate a maximum of 30 guests only." (owner request)
- Conflict error (red, under the box) when the hours reach a part of the next day that is already booked: "Your event hours run until 7:00 AM on Tue, Dec 9, which conflicts with another booking. Please choose an earlier end time or another date." The Request button stays off until fixed.

## Calendar rule
- An event still takes its whole day (morning, afternoon, night) — owner choice.
- If it ends the next day, it also takes the next day's parts it reaches, using the cut-offs the packages already use: morning after 5:00 AM, afternoon after 12:00 NN, night after 8:00 PM.

## Server
- `extras.eventDuration` ∈ {8, 12, 22} (default 8), or `extras.eventStart` + `extras.eventEnd` ('HH:MM', :00/:30) for custom; custom wins when given.
- Quote/check-out: times from the preset or custom pair; check-out date is the next day when end ≤ start.
- `slotKeysFor(timeSlot, date, nights, checkOutDate, checkOutTime)` adds the next-day keys for events; every caller passes the quote's / row's check-out.
- Old stored `eventDuration: 6` is no longer accepted on a re-price (only preview test data has it).

## Also
- Staff Create Booking: 8 / 12 / 22 / Custom (start + end).
- Event package cards: "6, 8, or 12 Hours" → "8, 12 or 22 Hours, or Custom" (seed + migration 0017).
- Chatbot text still says 6/8/12 — left alone (owner rule).

## Approaches considered
1. Hour-level availability (block only the event's hours) — owner declined: an event takes the whole day.
2. Whole day + next-day parts it reaches (chosen) — fits the existing 3-part-per-day slots, no schema change.
