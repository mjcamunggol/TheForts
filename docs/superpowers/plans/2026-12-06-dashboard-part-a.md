# Dashboard Part A Implementation Plan

> **For agentic workers:** Use superpowers:executing-plans (native, owner's usual choice). Steps use checkbox syntax.

**Goal:** Promo uses are held from booking creation like date holds; walk-in add-ons can be undone before saving; the To-do list and New booking button sit as the owner asked.

**Architecture:** Promo holds reuse `promo_codes.current_uses` and `promo_redemptions` with the existing CHECK as the atomic guard; expiry releases holds in the same set-based statements that free dates. Frontend changes stay inside ArrivalsTab, ReservationsTab, MonthCalendar and PromosTab.

**Tech Stack:** Cloudflare Pages Functions + D1, React 19, node --test.

**Spec:** docs/superpowers/specs/2026-12-06-dashboard-part-a-design.md

## Global Constraints

- Free tier: ≤ 50 D1 queries per invocation; keep the statement-count comments at the top of touched endpoints true.
- Preserve the current design (classes, colours, card styles); no redesign.
- Never trust the client for promo use: the server owns the count.
- Migration runs locally only; preview D1 and push need owner approval.
- Do not touch the chatbot files.

## Review Focus

1. Two bookings racing for the last use: the second must get 409 PROMO_LIMIT and leave no booking row.
2. An overdue unpaid hold on a different date must not make a new customer see "Promo limit reached".
3. Release → re-take on the same booking must not double count (old bug).
4. Pending bookings that paid the deposit past their expiry keep their hold (same rule as dates).
5. Statement counts stay under 50 for manual create with the reference retry.

---

### Task 1: Idempotent redeem/release and expiry release (server)

**Files:** Modify `functions/lib/lifecycle.js`, `functions/lib/expiry.js`, `functions/lib/catalog.js` (loadPricingContext). Test: `test/unit/promoHolds.test.js` (new, real D1 via createTestDb).

**Interfaces — Produces:**
- `redeemPromoStmts(db, { cond, promoId, now })` — increments only if the booking has no unreleased redemption; upserts the row (`released_at = NULL`).
- `expireStmts(db, { now, ownerEmail, slotKeys = null, promoCode = null })` — the filter becomes `slot match OR promo_code = ?`; adds two statements that release the due bookings' redemptions before the status UPDATE.
- `loadPricingContext(db, { packageId, promoCode, now })` — `promo.current_uses` excludes overdue unreleased holds.

- [ ] Tests (RED): redeem twice → current_uses 1; release then redeem → 1 and row unreleased; expireStmts releases an overdue hold (current_uses back to 0, released_at set) but not a deposit-paid overdue one; promoCode filter expires an overdue holder on other dates; loadPricingContext reports uses minus overdue holds.
- [ ] Implement; run `node --test test/unit/promoHolds.test.js` → PASS; full `npm test`.
- [ ] Commit.

### Task 2: Take the hold at create, drop it on override, migration 0013

**Files:** `functions/api/public/bookings.js`, `functions/api/bookings/index.js`, `functions/api/bookings/[ref].js`, `functions/api/bookings/[ref]/confirm.js`, `functions/lib/createBooking.js` (pass promoCode to expiry), `functions/lib/bookings.js`, `db/migrations/0013_promo_holds.sql`. Tests: extend `test/api/publicBookings.test.js`, `test/api/manualCreate.test.js`, `test/api/confirmCancel.test.js`, `test/api/bookingEdit.test.js`, `test/unit/siteContentMigration.test.js`-style migration test.

- [ ] Tests (RED): public create with a 1-use promo → current_uses 1; a second public booking with it → 409 PROMO_LIMIT and no booking row; cancel the first → 0 and the second create succeeds; confirm a holding booking with max_uses 1 → 200 (no false limit); price override on a pending holder → 0, clear → 1; expired hold frees the use for a new booking; migration backfills oldest-first up to the limit.
- [ ] Implement; update existing tests whose expectations assumed confirm-time counting.
- [ ] `npm test` all green; commit.

### Task 3: Promos tab shows used vs on hold

**Files:** `functions/lib/promoAdmin.js` (`heldUses` = unreleased redemptions whose booking is PENDING), `src/admin/lib/promos.js` `usedLabel`, PromosTab if needed; `functions/api/promos/[id].js` message. Tests: `test/api/promosAdmin.test.js`, `test/unit/staffPortal.test.js` (usedLabel).

- [ ] `usedLabel({ currentUses: 3, heldUses: 1, maxUses: 5 })` → `Used 2 of 5 · 1 on hold`; no holds → unchanged text.
- [ ] Implement, test, commit.

### Task 4: Walk-in add-on list + floater labels (ArrivalsTab)

**Files:** `src/admin/tabs/ArrivalsTab.jsx`, `src/admin/lib/bookings.js` if a pure helper is needed. Test: `test/unit/staffPortal.test.js` for any pure helper.

- [ ] Tap adds to `cart[ref][itemKey]`; − / + (1–50) / ✕; Save posts one line at a time with qty and Idempotency-Key; failed line stays with error; key dropped when qty changes.
- [ ] Floater: labels Not collected / Holding / Returned + hint; values unchanged.
- [ ] Build, browser-check locally, commit.

### Task 5: To-do height and New booking placement (ReservationsTab, MonthCalendar)

- [ ] MonthCalendar accepts `ref` on its root; ReservationsTab measures it (ResizeObserver) and sets the To-do `height` when on the same row, `maxHeight` when stacked; To-do item list `overflow-y-auto`.
- [ ] Right column wrapper (DayPanel's flex classes) holds the full-width **+ New booking** button above DayPanel; header button only when calendar access is off.
- [ ] Build, browser-check desktop and 375 px, commit.
