# Staff Dashboard Part A: promo holds, walk-in add-ons, calendar layout

Approved by the owner 2026-12-06 ("Yes, start Part A"). Part B (rooms, guest count, booking add-ons, promo only on the package) is separate and waits on an owner pricing decision.

## Why

- A 1-use promo was applied by three bookings. Uses were counted only at confirm, so the other two got stuck at confirm with "Promo limit reached".
- A walk-in add-on tap saves a sale at once, with no way to undo a mistaken tap.
- The None / Held / Refunded buttons (the ₱100 floater deposit) don't say what they mean.
- The To-do list grows taller than the calendar, and New booking sits far from the calendar.

## Goals

1. **Promo holds work like date holds.**
   - A booking that applies a promo takes one use when it is created. This covers public and staff-created bookings.
   - Pending bookings keep the use while their hold is live.
   - Confirming keeps it for good.
   - Expiry (an overdue hold, the same rule as dates: `overdueSql`) gives it back. So does cancelling.
   - A price override gives it back, and clearing the override takes it again.
   - The server enforces the limit with the existing `promo_codes` CHECK (`current_uses <= max_uses`) inside the create batch. So two simultaneous bookings can't both get the last use: the second gets 409 PROMO_LIMIT, "Promo limit reached".
   - An overdue hold must not block a new customer. When the price is checked, a promo's overdue holds don't count. The create batch expires overdue bookings that hold the same promo, as well as those holding the same dates.
   - The Promos tab shows used (confirmed) and on hold (pending) separately.
   - Migration 0013 counts existing live pending bookings that use a promo, oldest first, up to the promo's remaining limit. A booking that doesn't fit still fails at confirm, as it does today.
2. **Walk-in add-ons have a "to add" list.**
   - Tapping an item adds it to a per-booking list with − / + / ✕.
   - **Save add-ons** records each line (one POST per line, with qty and the existing Idempotency-Key per booking+item).
   - A failed line stays in the list with the error shown.
   - The floater buttons read **Not collected / Holding / Returned**, with a one-line hint. The stored values stay none / held / refunded.
3. **Calendar area:**
   - The To-do list's height follows the calendar's height. It stays fixed when side by side, and is capped at that height when stacked on phones. Only its list of items scrolls.
   - **+ New booking** moves into the right column, directly above the Pick a Day panel, at the same width.
   - It stays in the Live Reservations header only for users without calendar access.

## Non-goals

- Removing saved add-ons.
- Inventory changes (Part B).
- Redesigning the panels.

## Approaches considered

- **Promo counting:**
  - **Chosen: reuse the `current_uses` counter and the `promo_redemptions` rows**, taken at create. This is atomic through the existing CHECK and needs no new table.
  - Rejected: count live bookings on demand. That has no atomic guard against two bookings at once.
- **To-do height:**
  - **Chosen: measure the calendar with ResizeObserver** and set the To-do height to match.
  - Rejected: pure CSS. The existing flex-wrap layout gives no way to tie one sibling's height to another's.

## Builder notes (my calls)

- `redeemPromoStmts` becomes idempotent:
  - It only increments when the booking has no unreleased redemption.
  - It upserts the redemption row, clearing `released_at`.
  - This fixes the old double count when a promo was released and then taken again.
- Confirm no longer pre-checks the limit. It redeems through the same idempotent statements, so bookings from before the migration still get counted.
