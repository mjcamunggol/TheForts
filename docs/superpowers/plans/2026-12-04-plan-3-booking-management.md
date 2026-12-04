# The Forts v2 Backend — Plan 3: Booking Management & Payments — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Staff can find, read, create, edit, confirm and cancel bookings and record payments, refunds and voids. Each action is permission-checked, logged and emailed. Guests can upload a payment receipt and sign the waiver from their tracker. The hourly cron sends day-before reminders and review requests, and purges old receipt images.

**Architecture:**
- Same layout as Plans 1–2: one file per endpoint under `functions/api/`, and plain ESM logic under `functions/lib/`.
- Every state change is a single `db.batch()` of conditional SQL. The same batch writes the activity log and the outbox rows.
- Emails render at send time (Plan 2 D1).
- All money and contact gating happens in one serializer, `lib/bookingView.js`, so each endpoint has a single place that decides what a role sees.

**Tech Stack:**
- JavaScript (ESM), Cloudflare Pages Functions, the cron Worker, D1 (SQLite) and WebCrypto.
- Tests: `node --test` with the `node:sqlite` D1 stand-in.

**Spec:** `docs/superpowers/specs/2026-12-03-theforts-v2-backend-design.md` (cited as §n). Also read:
- `docs/superpowers/plans/2026-12-04-plan-2-booking-core.md` (its Global Constraints and D1–D14 still hold)
- `E:\Claude\theForts-audit\plans\2026-12-04-plan-2-ledger.md` (Rulings A–Y)
- `E:\Claude\theForts-audit\plans\2026-12-04-plan-1-followups.md`

**Plan series:** Plan 3 of 7.
- **4** Gatepass & operations: tokens, validate/accept/reject/reverse/regenerate, arrivals, checklists, POS add-ons, inventory and its seed, mark stay completed, the 7-day gatepass purge.
- **5** Frontend integration.
- **6** Analytics/expenses/exports/API.md.
- **7** Migration & cutover.

## Global Constraints

**Accounts, deployment and dependencies**
- **Free plans only.** Nothing that needs a payment method. (§3)
- **Never push to `main`.**
  - Push `refs/heads/v2-backend` only in Task 15, after the owner approves that push in chat.
  - No deploys, no remote D1 changes and no Cloudflare resource or secret changes outside Task 15, and inside it only per-step owner approval.
- **No new runtime dependencies.**
- **Do not modify anything under `src/`** (Plan 5).

**Limits and data formats**
- **Per-request D1 statement budget.** Each `prepare().run/first/all` counts 1, each statement in `db.batch()` counts 1, and the middleware's `loadAuth` (up to 3) is included. Asserted with `test/helpers/countDb.js`. The `waitUntil` email delivery is excluded.
  - Staff reads (list, detail, activity, calendar, receipt image, email outbox): ≤ 10.
  - Confirm, cancel, payment, void, receipt upload, waiver: ≤ 15.
  - Manual create and edit: ≤ 25.
  - One cron run: ≤ 45.
- **Time:** "today" is Asia/Manila (UTC+8). Date keys are `YYYY-MM-DD`. Timestamps are UTC ISO from `clock.now()`; never `new Date()` or `Date.now()` in new code.
- **Money:** integer pesos (Ruling T).
  - Due = `final_price + onsite_addons_total`.
  - Paid = Σ PAYMENT − Σ REFUND, excluding voided rows.
  - Outstanding = due − paid.
  - Status: `UNPAID` if paid ≤ 0, `PAID` if paid ≥ due, else `PARTIALLY_PAID` (§7.4).
  - `amount_paid` and `payment_status` are recomputed **in the same batch** as every payment change, and `payment_status` also whenever `final_price` changes.
- **Errors:** `{ error: { code, message, details } }` via `ApiError`. Status codes per §10: 403 missing permission, 404 unknown reference, 409 state, conflict or limit, 422 rule violation.
- **Lists:** `?page=&pageSize=` (default 25, max 100) → `{ items, page, pageSize, total }` (§10).
- **SQL:** `?name` placeholders in this plan are for readability only; bind positionally.
- **Logging:** every booking change writes `activity_log` in the same batch, with `entity_type='booking'`, `entity_id=String(id)` and `booking_id=id`. Payment rows use `entity_type='payment'`, `entity_id=String(payment id)` and `booking_id` set.
  - Detail keys are camelCase and drawn from the names in `lib/bookingView.js` `REDACT_KEYS`, so redaction works.
  - Guest actions log `actor_label='guest'` by passing `actor = { id: null, username: 'guest' }` to `logStmt`.
- **Commits:** `git -c user.name=Claude -c user.email=noreply@anthropic.com commit`, with the trailer `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

**Permissions** (§9; keys already exist in `lib/permissions.js`)
- Every endpoint calls `requirePermission(context, key)` first.
- **Money visibility** (§9):
  - With `payments.view`: price, discount, paid amount, breakdown and payments ledger.
  - With `operations.collectible` but not `payments.view`: only `collectible` (= outstanding).
  - With neither: no money fields at all.
  - This applies to every booking, calendar and activity response.
- Phone and email need `bookings.view_contact`. Internal notes need `bookings.view_internal_notes`.
- Recording money (§18):
  - A `PAYMENT` needs `payments.record`, or `payments.record_gate`. The gate path is limited to methods `CASH`/`GCASH` and amount ≤ outstanding.
  - A `REFUND` needs `payments.refund`.
  - A void needs `payments.void`.

**Lifecycle** (§8)
- Confirm only from PENDING. It needs `amount_paid ≥ required_deposit`, unless the user has `bookings.override_deposit` and gives a reason.
- The confirm batch redeems the promo, sets `confirmed_at`, clears `expires_at`, logs and queues emails.
- Cancel from PENDING or CONFIRMED with a reason. It frees the blocks, gives back a redeemed promo use, clears `gatepass_hash`/`gatepass_enc` (§7.5), logs and emails. **Refunds are never automatic.**
- Repeating a status change returns 409 with no side effects (§10).
- Editing re-prices at current rates with the promo terms stored on the booking. An override stays until it is cleared. A CONFIRMED booking stays confirmed. Before/after values are logged.
- `promo_codes` CHECK `current_uses <= max_uses` is the over-redemption guard. Its violation maps to 409 `PROMO_LIMIT` "Promo limit reached" (§7.4).

**Email** (§12): Plan 2's outbox rules hold.
- Internal notes never appear in emails, and guest text is always escaped.
- No QR image: the code is shown as text plus the tracker link (Plan 2 D2).

## Decisions this plan makes (owner can reverse; each is cheap to change before cutover)

1. **P3-D1 — scope split.** Operations move to Plan 4 with the gatepass, because they share the gate staff, the collectible figure and "mark completed deletes the gatepass". That covers arrivals, checklists, POS add-ons, inventory and the `inventory_items` seed (Plan 2 D14 had put the seed here).
   - `functions/api/staff/operations.js` is deleted in Plan 4.
   - `functions/api/admin/analytics.js` is deleted in Plan 6.
   - This plan deletes `admin/bookings.js` and `lib/emailService.js` (D14). The legacy portal's expense calls 404 until Plan 6, like Rulings M and R.
2. **P3-D2 — payment emails need the payment.** Migration `0003` adds `email_outbox.payment_id`. The payment email shows that payment's amount, method and date, not just the latest payment.
3. **P3-D3 — receipt fields.** Migration `0003` adds `booking_receipts.method` and `booking_receipts.reference`, because §10's upload sends them and `0001` has nowhere to store them.
4. **P3-D4 — a price-overridden booking does not redeem a promo on confirm.** The override replaces the promo price, which is §8's escape hatch for a code that has run out ("no redemption is counted beyond the limit").
5. **P3-D5 — an event must be quoted before confirm.** An event with `price_overridden = 0` (price still 0) gets 422 `EVENT_NOT_QUOTED`.
6. **P3-D6 — statement budgets** as listed in the Global Constraints. Writes get more than Plan 2's ≤ 10, and every budget stays well under the platform's 50.
7. **P3-D7 — re-pricing needs check-in ≥ today (Manila).** A stay already in progress can't be re-priced with a stay edit (422 `INVALID_DATES`). Staff use a price override, or Plan 4's POS add-ons.
8. **P3-D8 — only gate payments are capped.** Payments recorded with `payments.record` may exceed the outstanding balance, and outstanding then shows negative. A refund is capped at the amount paid (422 `REFUND_EXCEEDS_PAID`).
9. **P3-D9 — payment emails.**
   - A payment or a refund queues `GUEST_PAYMENT` + `OWNER_PAYMENT`. The template words it as "Payment received" or "Refund recorded".
   - A void sends nothing.
   - A manual CONFIRMED create sends `GUEST_CONFIRMED`, not a separate payment email.
10. **P3-D10 — the cancel email shows the reason.** The previous status is kept only in the log, because emails render from the current row.
11. **P3-D11 — reminder and review dedupe keys include the date** (`:YYYY-MM-DD`). A booking moved to new dates gets a new reminder.
12. **P3-D12 — manual bookings may have no guest email** (walk-ins). Without one, no guest emails are queued (`enqueueStmt` already skips NULL).
13. **P3-D13 — edit concurrency.** PATCH guards on the `updated_at` it read. A stale edit gets 409 `CONFLICT` "This booking was changed by someone else. Reload and try again."
14. **P3-D14 — an overdue but unswept PENDING booking can still be confirmed.** It is still PENDING and still holds its blocks; the batch conditions on `status='PENDING'`, so a concurrent expiry wins cleanly.
15. **P3-D15 — dead-email view.** `GET /api/email-outbox` needs `settings.manage`. It lists `status='DEAD'` and rows with `attempts ≥ 6` that are still PENDING/FAILED (Plan 2 CARRY).
16. **P3-D16 — a staff action sends no Telegram alert.** Telegram stays notify-only for new public bookings.
17. **P3-D17 — review links** are v2's Google Maps and Facebook review URLs, copied from `lib/emailService.js` before it is deleted.

## Review Focus

1. **Two confirms race for a promo with one use left** (two PENDING bookings, `max_uses = 1`). Exactly one confirms; the other gets 409 `PROMO_LIMIT`, and `current_uses` never exceeds 1. → Task 7.
2. **A payment voided after confirm** recomputes `amount_paid`/`payment_status`. The booking stays CONFIRMED, and no email is sent. → Task 9.
3. **A gate-only role** (`payments.record_gate` + `operations.collectible`) sending BDO, more than the balance, or a REFUND gets 422/403. Its responses carry `collectible` and no other money field. → Task 9.
4. **An edit moving dates onto another booking's blocks** returns 409 `SLOT_TAKEN`. The original slots, price and `updated_at` are unchanged (the batch rolled back). → Task 11.
5. **A role without `payments.view` / `bookings.view_internal_notes`** reading detail, list, calendar or activity sees no price or note. That includes activity `details` (`finalPrice`, `internalNotes`, `amount`). → Task 4.

---

## File Structure

| File | Responsibility | Task |
|---|---|---|
| `db/migrations/0003_booking_management.sql` | `email_outbox.payment_id`, `booking_receipts.method/reference` | 1 |
| `functions/lib/outbox.js` (modify) | `enqueueStmt` `latestPayment` option; payment join; gatepass kinds | 1 |
| `functions/lib/emailTemplates.js` (modify) | 8 new kinds | 2 |
| `functions/lib/money.js` | `paymentStatusFor`, `totals`, `recomputePaidStmts` | 3 |
| `functions/lib/bookingView.js` | `BOOKING_SELECT`, `findBooking`, `bookingOut`, `redactDetails`, `REDACT_KEYS` | 3 |
| `functions/api/bookings/index.js` | GET list (4), POST manual create (10) | 4, 10 |
| `functions/api/bookings/[ref].js` | GET detail (4), PATCH edit (11) | 4, 11 |
| `functions/api/bookings/[ref]/activity.js` | booking activity | 4 |
| `functions/api/calendar.js` | month view | 5 |
| `functions/lib/createBooking.js` | `insertBooking` (shared create loop) | 6 |
| `functions/lib/bookings.js` (modify) | `guestKind` option; `constraintOf` new kinds | 6, 7, 9 |
| `functions/lib/lifecycle.js` | `redeemPromoStmts`, `releasePromoStmts` | 7, 8 |
| `functions/api/bookings/[ref]/confirm.js`, `cancel.js` | status changes | 7, 8 |
| `functions/lib/payments.js` | `parsePaymentInput`, `paymentInsertStmt` | 9 |
| `functions/api/bookings/[ref]/payments.js`, `functions/api/payments/[id]/void.js` | money | 9 |
| `functions/lib/pricing.js` (modify) | `fixedPromo` input; events ignore `includeGas` | 11 |
| `functions/api/public/track/receipt.js`, `track/waiver.js`, `track/index.js` (modify) | guest uploads | 12 |
| `functions/api/bookings/[ref]/receipts/[id].js` | staff receipt image | 12 |
| `functions/lib/dates.js` (modify) | `manilaHour` | 13 |
| `workers/cron/index.js` (modify) | reminders, reviews, receipt purge | 13 |
| `functions/api/email-outbox.js` | dead-email view | 13 |
| `test/helpers/api.js`, `test/helpers/booking.js` (modify) | `staffCookie`, `seedBooking` | 4, 6 |

Deleted in Task 14: `functions/api/admin/bookings.js`, `functions/lib/emailService.js`.

---

### Task 1: Migration 0003 and outbox payment support

**Files:**
- Create: `db/migrations/0003_booking_management.sql`
- Modify: `functions/lib/outbox.js`
- Test: `test/unit/schema.test.js`, `test/unit/outbox.test.js` (modify)

**Interfaces:**
- Produces:
  - `email_outbox.payment_id INTEGER REFERENCES payments(id)` (nullable).
  - `booking_receipts.method TEXT CHECK (method IS NULL OR method IN ('GCASH','BDO','OTHER'))`.
  - `booking_receipts.reference TEXT`.
  - `enqueueStmt(db, { …existing, latestPayment = false })`. When true:
    - `payment_id` = `(SELECT MAX(id) FROM payments WHERE booking_id = b.id)`;
    - the dedupe key becomes `'booking:' || b.id || ':' || kind || ':' || <that id>`, ignoring `dedupeSuffix`.
  - `deliverDue` rows gain `payment_kind, payment_amount, payment_method, payment_paid_on, payment_reference` (via `LEFT JOIN payments p ON p.id = o.payment_id`).
  - `GATEPASS_KINDS` = `GUEST_RECEIVED, GUEST_TRACKER_LINK, GUEST_CONFIRMED, GUEST_REMINDER`.
- Consumes: `createTestDb()` already applies every `db/migrations/*.sql` in order.

- [ ] **Step 1: Write the failing tests.**
  - `schema.test.js`: `0003 adds outbox payment_id and receipt method/reference`. `PRAGMA table_info` shows the three columns. Inserting a receipt with `method='CASH'` throws (CHECK).
  - `outbox.test.js`: `latestPayment enqueue links the newest payment`. Seed a booking and two payments (ids p1 < p2). The enqueue stores `payment_id = p2` and `dedupe_key = 'booking:<id>:GUEST_PAYMENT:<p2>'`. Running it again inserts nothing. (The payment join in `deliverDue` is tested in Task 2, once a template reads it.)
- [ ] **Step 2: Run** `npm test`. Expected: the new tests FAIL.
- [ ] **Step 3: Implement.**
  - The migration uses three `ALTER TABLE … ADD COLUMN` statements.
  - `outbox.js` changes as in Interfaces. Keep `ON CONFLICT(dedupe_key) DO NOTHING`.
- [ ] **Step 4: Run** `npm test`. Expected: all PASS (283 + new).
- [ ] **Step 5: Commit**: `feat(db): 0003 payment-linked outbox rows and receipt payment fields`.

### Task 2: Email templates for confirm, cancel, payment, reminder, review

**Files:**
- Modify: `functions/lib/emailTemplates.js`
- Test: `test/unit/emailTemplates.test.js`, `test/unit/outbox.test.js`

**Interfaces:**
- Produces new `KINDS`: `GUEST_CONFIRMED, OWNER_CONFIRMED, GUEST_CANCELLED, OWNER_CANCELLED, GUEST_PAYMENT, OWNER_PAYMENT, GUEST_REMINDER, GUEST_REVIEW`.
- `renderEmail(kind, row, { siteUrl, gatepassCode })` handles each. `row` is the `deliverDue` row: booking columns, `package_name`, `payment_accounts_json`, `payment_*`.
- Exact subjects:
  - `GUEST_CONFIRMED`: `Booking confirmed [${reference}]`
  - `OWNER_CONFIRMED`: `Confirmed: ${reference}`
  - `GUEST_CANCELLED`: `Booking cancelled [${reference}]`
  - `OWNER_CANCELLED`: `Cancelled: ${reference}`
  - `GUEST_PAYMENT`: `Payment received [${reference}]`, or `Refund recorded [${reference}]` when `payment_kind === 'REFUND'`
  - `OWNER_PAYMENT`: `${payment_kind === 'REFUND' ? 'Refund' : 'Payment'} ₱${amount}: ${reference}`
  - `GUEST_REMINDER`: `See you tomorrow [${reference}]`
  - `GUEST_REVIEW`: `Thank you for staying with us [${reference}]`
- Bodies reuse `wrap`, `summary` and `line`.
  - **Confirmed:** "Confirmed: show this at the gate" above the gatepass block (code + "Open your gatepass" link, as `guestReceived`); final price, paid (`amount_paid`), balance (`final_price + onsite_addons_total − amount_paid`).
  - **Cancelled:** the `cancel_reason` (escaped) and the `contactBlock` for rebooking.
  - **Payment:** amount, method, date (`formatDateLabel(payment_paid_on)`), total due, paid so far, balance.
  - **Reminder:** the check-in date and time, the gatepass block, and the balance to bring.
  - **Review:** the two links from P3-D17:
    - `https://www.google.com/maps/search/?api=1&query=The+Forts+Riverside+Private+Resort+Bustos+Bulacan`
    - `https://www.facebook.com/theforts.ph/reviews`
  - Owner kinds use `ownerBody` with the headlines `Booking confirmed`, `Booking cancelled`, `Payment recorded` / `Refund recorded`.

- [ ] **Step 1: Write the failing tests.**
  - One test per kind asserts the exact subject, and that the HTML contains the reference and the money line values (`₱1,500` style via `money`).
  - `guest text is escaped in new kinds`: `guest_name = '<script>x</script>'` and `cancel_reason = '<a href=x>'` appear only escaped in `GUEST_CANCELLED` and `OWNER_CANCELLED`.
  - `internal notes never rendered`: `internal_notes = 'SECRET-NOTE'` is absent from all 8 outputs.
  - `confirmed and reminder show the gatepass`: with `gatepassCode: 'K7QM-3XRP-9DTA'`, the HTML contains it and `/track?code=K7QM3XRP9DTA`.
  - `outbox.test.js` `deliverDue renders the linked payment`: a booking with a ₱2,500 GCASH payment and a `GUEST_PAYMENT` row enqueued with `latestPayment: true`. `deliverDue` with a Brevo stub sends HTML containing `₱2,500` and the method.
- [ ] **Step 2: Run** `node --test test/unit/emailTemplates.test.js`. Expected: FAIL (unknown kind).
- [ ] **Step 3: Implement** the templates per Interfaces.
- [ ] **Step 4: Run** `npm test`. Expected: PASS.
- [ ] **Step 5: Commit**: `feat(email): confirm, cancel, payment, reminder and review templates`.

### Task 3: Money and booking view helpers

**Files:**
- Create: `functions/lib/money.js`, `functions/lib/bookingView.js`
- Test: `test/unit/money.test.js`, `test/unit/bookingView.test.js`

**Interfaces:**
- `money.js`:
  - `paymentStatusFor(paid, due) → 'UNPAID'|'PARTIALLY_PAID'|'PAID'`, per the Global Constraints (the UNPAID test comes first).
  - `totals(row) → { due, paid, outstanding }`.
  - `recomputePaidStmts(db, { whereSql, params, now }) → [stmt, stmt]`, in this order:
    ```sql
    UPDATE bookings SET amount_paid = (SELECT COALESCE(SUM(CASE WHEN kind = 'PAYMENT' THEN amount ELSE -amount END), 0)
      FROM payments WHERE booking_id = bookings.id AND voided_at IS NULL), updated_at = ?now WHERE <whereSql>;
    UPDATE bookings SET payment_status = CASE WHEN amount_paid <= 0 THEN 'UNPAID'
      WHEN amount_paid >= final_price + onsite_addons_total THEN 'PAID' ELSE 'PARTIALLY_PAID' END WHERE <whereSql>;
    ```
- `bookingView.js`:
  - `BOOKING_SELECT` = `SELECT b.*, p.name AS package_name FROM bookings b JOIN packages p ON p.id = b.package_id`.
  - `findBooking(db, ref) → row | null`. `ref` is trimmed and upper-cased; anything not matching `/^[A-Z0-9-]{1,40}$/` → null (migrated references are kept, §7.3). 1 statement.
  - `bookingOr404(db, ref) → row` throws 404 `NOT_FOUND` "Booking not found".
  - `bookingOut(row, auth, { now, full = true }) → object`. Always present:
    - `reference, status, overdue` (PENDING with `expires_at <= now`)
    - `category, packageId, packageName, timeSlot, roomTierLevel, roomTierName`
    - `checkInDate, checkOutDate, checkInTime, checkOutTime, nights`
    - `guestName, guestCount, source, expiresAt, confirmedAt, cancelledAt, cancelReason, completedAt, createdAt, updatedAt`
  - When `full`, it also has `customerRemarks`, `waiverSignedAt`, `waiverSignerName`, `floaterDepositStatus`, and `extras`. `extras` is `extras_json` reduced to `singleMattresses, doubleMattresses, includeGas, extendedHours, eventDuration`.
  - The rest is gated:
    - `bookings.view_contact` → `guestPhone`, `guestEmail`.
    - `bookings.view_internal_notes` → `internalNotes`.
    - `payments.view` → `money`:
      - `finalPrice, amountPaid, paymentStatus, outstanding`, plus `onsiteAddonsTotal` (needed for the Global Constraints' due figure);
      - and when `full`: `baseAmount, upgradeAmount, extrasAmount, originalPrice, promoCode, promoType, promoValue, discountAmount, priceOverridden (bool), requiredDeposit`, and `breakdown` from `extras_json`: `upgradeTiers, excessGuests, excessAmount, mattressAmount, gasAmount, extendedAmount`.
    - Without `payments.view` but with `operations.collectible` → `collectible` = outstanding.
  - `REDACT_KEYS`:
    - `money`: `baseAmount, upgradeAmount, extrasAmount, originalPrice, promoCode, promoType, promoValue, discountAmount, finalPrice, calculatedPrice, requiredDeposit, amountPaid, outstanding, paymentStatus, amount, method, priceReason`
    - `contact`: `guestPhone, guestEmail`
    - `notes`: `internalNotes`
  - `redactDetails(details, auth) → copy` removes those keys at any depth when the matching permission is missing.

- [ ] **Step 1: Write the failing tests.**
  - `paymentStatusFor`: `(0,0)→UNPAID`, `(-100,1000)→UNPAID`, `(500,1000)→PARTIALLY_PAID`, `(1000,1000)→PAID`, `(1200,1000)→PAID`.
  - `recomputePaidStmts`: payments +3000, +2000, REFUND 1000, and a voided +500 on a booking with `final_price 4000` → `amount_paid 4000, payment_status 'PAID'`. Void the 2000 → `2000, PARTIALLY_PAID`.
  - `bookingOut` matrix over auth `{ permissions: [...] }`:
    - `['bookings.view']` → no `money`, `collectible`, `guestPhone`, `guestEmail` or `internalNotes` keys at all (`assert.equal('money' in out, false)` etc.).
    - `+operations.collectible` → `collectible` only.
    - `+payments.view` → `money.outstanding = final + addons − paid`, and no `collectible`.
    - `full:false` omits `customerRemarks`, `extras` and `money.baseAmount`.
  - `redactDetails`: `{ before: { finalPrice: 1, internalNotes: 'x', guestName: 'A' }, after: { amount: 5 } }` with `['bookings.view']` → `{ before: { guestName: 'A' }, after: {} }`.
  - `findBooking` returns null for `"x' OR 1=1"` without querying (a counted DB shows 0 statements).
- [ ] **Step 2: Run** the two test files. Expected: FAIL (modules missing).
- [ ] **Step 3: Implement** per Interfaces.
- [ ] **Step 4: Run** `npm test`. Expected: PASS.
- [ ] **Step 5: Commit**: `feat(bookings): money totals and permission-gated booking view`.

### Task 4: Booking list, detail and activity

**Files:**
- Create: `functions/api/bookings/index.js` (GET), `functions/api/bookings/[ref].js` (GET), `functions/api/bookings/[ref]/activity.js`
- Modify: `test/helpers/api.js` (add `staffCookie`), `test/helpers/booking.js` (add `seedBooking`)
- Test: `test/api/bookingsRead.test.js`

**Interfaces:**
- Consumes: Task 3 (`findBooking`, `bookingOut`, `redactDetails`), `createBookingStmts`, `priceBooking`, `loadPricingContext`.
- Produces:
  - `staffCookie(db, permissions: string[], username = 'staff1') → cookies`. It creates a role named `role-<username>` with those `role_permissions`, a user and a session.
  - `seedBooking(db, env, { status = 'PENDING', amountPaid = 0, body = {}, promoCode = null } = {}) → { id, reference, code }`.
    - It prices `bookingBody(body)` with `loadPricingContext` + `priceBooking` and inserts it with `createBookingStmts`.
    - For CONFIRMED it then sets `status`, `confirmed_at` and `expires_at=NULL` directly; for `amountPaid` it inserts a CASH payment and runs `recomputePaidStmts`.
    - Clean-up outbox rows are allowed to stay.
  - `GET /api/bookings` (`bookings.view`):
    - Query: `q, status, paymentStatus, source, category, from, to, page, pageSize`.
    - Each value is validated: `status` ∈ the four statuses; `paymentStatus` ∈ the three; `source` ∈ the six; `category` ∈ `resort|events`; `from`/`to` are date keys filtering `check_in_date`. Otherwise 422 `VALIDATION`.
    - `q` (≤ 100 chars):
      - matches `^FORTS-\d{6}$` (case-insensitive) → `reference = ?`;
      - else contains `@` → `guest_email = ?` (lower-cased);
      - else `normalizePhone(q)` is non-null → `guest_phone = ?`;
      - else `guest_name LIKE ? ESCAPE '\'` with `%`/`_` escaped.
    - Email and phone search need `bookings.view_contact` (403 `FORBIDDEN` otherwise).
    - Sorted `check_in_date DESC, id DESC`. Items are `bookingOut(row, auth, { full: false })`. 2 statements.
  - `GET /api/bookings/:ref` (`bookings.view`) → `{ booking: bookingOut(row, auth), payments?, receipts?, redemption? }`.
    - With `payments.view`, one batch adds:
      - `payments` (all rows, newest first, as `{ id, kind, amount, method, reference, paidOn, notes, recordedBy (username), createdAt, voidedAt, voidReason }`);
      - `receipts` (`{ id, mime, size, method, reference, uploadedAt, purged }`, no data);
      - `redemption` (`{ promoCode, redeemedAt, releasedAt }` or null).
    - ≤ 5 statements.
  - `GET /api/bookings/:ref/activity?page=` (`bookings.view`) → the `functions/api/activity.js` item shape for `booking_id = row.id`, with `details` passed through `redactDetails`. Page size 25.

- [ ] **Step 1: Write the failing tests** (`bookingsRead.test.js`, clock fixed at `2026-12-04T02:00:00.000Z`).
  - `list requires bookings.view` → 401 without a cookie, 403 with `staffCookie(db, ['calendar.view'])`.
  - `list filters and pages`:
    - 3 bookings seeded on different dates;
    - `?status=PENDING&pageSize=2` → `total 3`, 2 items, ordered by `checkInDate` desc;
    - `?q=<reference>` → 1 item;
    - `?q=juan` → name match;
    - `?q=09170000000` with `['bookings.view']` → 403, and with `+bookings.view_contact` → items.
  - `list rejects bad filters`: `?status=DONE` → 422; `?pageSize=101` → 422; `?from=2026-13-01` → 422.
  - `detail gates money, contact and notes` (Review Focus 5):
    - `internal_notes` set by SQL;
    - `['bookings.view']` → no `money`, `payments`, `guestPhone` or `internalNotes`;
    - Admin → all present, with `money.finalPrice === <seeded final>`.
  - `activity redacts details` (Review Focus 5): the seeded BOOKING_CREATED row holds `finalPrice`; `['bookings.view']` → its `details` has no `finalPrice`.
  - `unknown reference` → 404 `NOT_FOUND`.
  - `statement budgets`: list ≤ 10, detail ≤ 10 (Admin) and activity ≤ 10, via `countStatements`.
- [ ] **Step 2: Run** `node --test test/api/bookingsRead.test.js`. Expected: FAIL.
- [ ] **Step 3: Implement** the helpers and the three endpoints per Interfaces.
- [ ] **Step 4: Run** `npm test`. Expected: PASS.
- [ ] **Step 5: Commit**: `feat(api): staff booking list, detail and activity`.

### Task 5: Calendar

**Files:**
- Create: `functions/api/calendar.js`
- Test: `test/api/calendar.test.js`

**Interfaces:**
- `GET /api/calendar?month=YYYY-MM` (`calendar.view`). `month` is required and must match `^\d{4}-(0[1-9]|1[0-2])$`; otherwise 422.
- Rows are bookings of **all statuses** with `check_in_date <= monthEnd AND check_out_date >= monthStart`, `ORDER BY check_in_date, check_in_time`, `LIMIT 500`. 1 statement.
- Response: `{ month, days: [{ date, refs: [reference…] }], bookings: { [reference]: bookingOut(row, auth, { full: false }) } }`.
  - `days` lists only the dates in the month that have bookings.
  - A booking appears on every date from `check_in_date` to `check_out_date`, clipped to the month.

- [ ] **Step 1: Write the failing tests.**
  - `calendar needs calendar.view` → 403 with `['bookings.view']`.
  - `overnight spans its dates`: a 2-night booking from `2026-12-10` → `days` has `2026-12-10`, `-11` and `-12`, each listing its reference.
  - `month edge clipping`: a booking from `2026-11-30` to `2026-12-01` appears only under `2026-12-01` for `month=2026-12`.
  - `all statuses included`: a CANCELLED booking is listed with `status: 'CANCELLED'`.
  - `contact gated`: no `guestPhone` without `bookings.view_contact`.
  - `bad month` → 422 for `2026-13` and `2026-1`.
  - Budget ≤ 10.
- [ ] **Step 2: Run** `node --test test/api/calendar.test.js`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npm test`. Expected: PASS.
- [ ] **Step 5: Commit**: `feat(api): month calendar`.

### Task 6: Shared create path

**Files:**
- Create: `functions/lib/createBooking.js`
- Modify: `functions/lib/bookings.js`, `functions/api/public/bookings.js`
- Test: `test/unit/createBooking.test.js`; `test/api/publicBookings.test.js` must stay green unchanged

**Interfaces:**
- `createBookingStmts(db, { …existing, guestKind = null, extraStmts = [] })`:
  - `guestKind` overrides the guest email kind; the default is unchanged (INQUIRY for events, RECEIVED otherwise).
  - `extraStmts` are appended after the owner outbox row; `.bookingIndex` is unchanged.
- `constraintOf(err)` also returns `'promo_limit'` when the message contains `current_uses` (the `promo_codes` CHECK).
- `insertBooking(env, { base, slotKeys, ownerEmail, actor = null, ip = null, guestKind = null, extraStmts = (reference) => [] }) → { reference, code, bookingId } | { replay: true }`. It owns the loop that `public/bookings.js` has today:
  - new reference + gatepass code;
  - `encryptGatepass`/`gatepassHash`;
  - the batch;
  - `slot` → 409 `SLOT_TAKEN` (same message);
  - `reference` on the first attempt → retry once;
  - `idempotency` → `{ replay: true }`;
  - `promo_limit` → 409 `PROMO_LIMIT` "Promo limit reached";
  - anything else rethrows.
- `public/bookings.js` calls `insertBooking` and keeps its own `replay()`, Telegram alert, `waitUntil(deliverDue)` and response.

- [ ] **Step 1: Write the failing tests** (`createBooking.test.js`).
  - `guestKind override`: `guestKind: 'GUEST_CONFIRMED'` queues `GUEST_CONFIRMED` and no `GUEST_RECEIVED`.
  - `extraStmts run in the same batch`: an extra statement that violates a CHECK rolls back the booking (no row with that reference).
  - `promo_limit maps to 409`: an extra `UPDATE promo_codes SET current_uses = max_uses + 1` → `ApiError` 409 `PROMO_LIMIT`.
  - `reference collision retries once`: stub `refs.next` to return a taken reference, then a free one → success.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement**, then refactor `public/bookings.js` onto `insertBooking`.
- [ ] **Step 4: Run** `npm test`. Expected: PASS, including every existing `publicBookings.test.js` case and its ≤ 20 budget.
- [ ] **Step 5: Commit**: `refactor(bookings): shared insertBooking for public and manual create`.

### Task 7: Confirm

**Files:**
- Create: `functions/lib/lifecycle.js`, `functions/api/bookings/[ref]/confirm.js`
- Test: `test/api/confirmCancel.test.js`

**Interfaces:**
- `redeemPromoStmts(db, { cond: { sql, params }, promoId, now }) → [stmt, stmt]`. `cond` is a WHERE clause over `bookings`:
  ```sql
  UPDATE promo_codes SET current_uses = current_uses + 1 WHERE id = ?promoId AND EXISTS (SELECT 1 FROM bookings WHERE <cond>);
  INSERT INTO promo_redemptions (booking_id, promo_code_id, redeemed_at) SELECT id, ?promoId, ?now FROM bookings WHERE <cond>
    ON CONFLICT(booking_id) DO NOTHING;
  ```
- `POST /api/bookings/:ref/confirm { overrideReason? }` (`bookings.confirm`):
  1. Read the booking with `LEFT JOIN promo_codes pc ON pc.code = b.promo_code`. It yields `promo_id, max_uses, current_uses`. 1 statement.
  2. Reject in this order:
     - 404;
     - `status !== 'PENDING'` → 409 `INVALID_STATE` "This booking is <status>." `{ status }`;
     - an event with `price_overridden = 0` → 422 `EVENT_NOT_QUOTED` "Set the event price before confirming.";
     - `overrideReason` present (string, 3–500 chars) without `bookings.override_deposit` → 403;
     - `amount_paid < required_deposit` and no `overrideReason` → 422 `DEPOSIT_REQUIRED` "The required deposit has not been paid.";
     - redeeming (promo present, `promo_id` non-null, `price_overridden = 0`) with `max_uses != null && current_uses >= max_uses` → 409 `PROMO_LIMIT` "Promo limit reached".
  3. `cond` = `id = ? AND status = 'PENDING' AND (amount_paid >= required_deposit OR ?override)`, where override is 1 when a reason was accepted. It is used by every mutating statement.
  4. One batch, in this order:
     - the redeem statements (only when redeeming);
     - `UPDATE bookings SET status='CONFIRMED', confirmed_at=?now, expires_at=NULL, updated_at=?now WHERE <cond>`;
     - `logStmt` BOOKING_CONFIRMED with `when: status='CONFIRMED' AND confirmed_at=?now`, details `{ overrideReason, amountPaid, requiredDeposit, promoRedeemed }`;
     - outbox `GUEST_CONFIRMED`, `OWNER_CONFIRMED` (`whereSql: b.id = ? AND b.status = 'CONFIRMED'`).
  5. Errors and response:
     - The booking UPDATE had 0 changes → 409 `CONFLICT` "This booking was changed by someone else. Reload and try again."
     - `constraintOf(err) === 'promo_limit'` → 409 `PROMO_LIMIT`.
     - Then `waitUntil(deliverDue(env, { bookingId, limit: 2 }))` and 200 `{ reference, status: 'CONFIRMED', confirmedAt }`.
  6. Budget ≤ 15.

- [ ] **Step 1: Write the failing tests** (`confirmCancel.test.js`, Admin unless stated).
  - `confirm with deposit paid`:
    - `seedBooking(…, { amountPaid: <requiredDeposit> })` → 200;
    - the row is CONFIRMED, `expires_at` NULL, `confirmed_at` set;
    - BOOKING_CONFIRMED logged;
    - outbox has `GUEST_CONFIRMED` + `OWNER_CONFIRMED`.
  - `confirm twice` → the second gets 409 `INVALID_STATE`; one log row; outbox unchanged.
  - `deposit rule`:
    - unpaid → 422 `DEPOSIT_REQUIRED`;
    - with `overrideReason` but a role with `['bookings.confirm']` → 403;
    - Admin with `overrideReason: 'Paid in cash, receipt to follow'` → 200, and the log details hold the reason.
  - `promo redeemed on confirm`: a booking with `promoCode` → `current_uses` +1 and one `promo_redemptions` row.
  - `two confirms race for a promo with one use left` (Review Focus 1):
    - code `max_uses 1`; two PENDING bookings with it, both paid;
    - `Promise.all` of both confirms → statuses sorted `[200, 409]`;
    - `current_uses === 1`; exactly one CONFIRMED.
  - `price-overridden booking skips redemption` (P3-D4): set `price_overridden=1` by SQL with the code at its limit → 200, `current_uses` unchanged, no redemption row.
  - `event not quoted` → 422 `EVENT_NOT_QUOTED` (`seedBooking` body `{ packageId: 'event-birthday', nights: 1 }` with a `guestCount` inside that package's seeded `min_pax`..`max_pax`).
  - `needs bookings.confirm` → 403 for `['bookings.view']`.
  - Budget ≤ 15.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npm test`. Expected: PASS.
- [ ] **Step 5: Commit**: `feat(api): confirm booking with deposit rule and atomic promo redemption`.

### Task 8: Cancel

**Files:**
- Modify: `functions/lib/lifecycle.js`
- Create: `functions/api/bookings/[ref]/cancel.js`
- Test: `test/api/confirmCancel.test.js`

**Interfaces:**
- `releasePromoStmts(db, { bookingId, cond: { sql, params }, now }) → [stmt, stmt]`:
  ```sql
  UPDATE promo_codes SET current_uses = current_uses - 1
    WHERE id = (SELECT promo_code_id FROM promo_redemptions WHERE booking_id = ?id AND released_at IS NULL)
      AND EXISTS (SELECT 1 FROM bookings WHERE <cond>);
  UPDATE promo_redemptions SET released_at = ?now WHERE booking_id = ?id AND released_at IS NULL
      AND EXISTS (SELECT 1 FROM bookings WHERE <cond>);
  ```
- `POST /api/bookings/:ref/cancel { reason }` (`bookings.cancel`; `reason` 3–500 characters):
  1. Read the booking; 404; status not PENDING/CONFIRMED → 409 `INVALID_STATE`.
  2. `cond` = `id = ? AND status IN ('PENDING','CONFIRMED')`.
  3. One batch, in this order:
     - the release statements;
     - `UPDATE bookings SET status='CANCELLED', cancelled_at=?now, cancel_reason=?, expires_at=NULL, gatepass_hash=NULL, gatepass_enc=NULL, updated_at=?now WHERE <cond>`;
     - `DELETE FROM booking_slots WHERE booking_id = ? AND (SELECT status FROM bookings WHERE id = ?) = 'CANCELLED'`;
     - log BOOKING_CANCELLED (`when` status CANCELLED and `cancelled_at = ?now`) with details `{ from: <read status>, reason }`;
     - outbox `GUEST_CANCELLED` + `OWNER_CANCELLED`.
  4. 0 changes → 409 `CONFLICT`. Then `waitUntil(deliverDue)` and 200 `{ reference, status: 'CANCELLED' }`.
  5. Budget ≤ 15.

- [ ] **Step 1: Write the failing tests.**
  - `cancel frees blocks and gatepass`:
    - after cancel there are no `booking_slots` rows for it, `gatepass_hash` and `gatepass_enc` are NULL, and `/api/public/track?code=<code>` → 404;
    - a new `seedBooking` on the same dates succeeds.
  - `cancel releases a redeemed promo`: confirm, then cancel → `current_uses` back to its old value and `released_at` set. Cancelling a PENDING booking with a promo leaves `current_uses` unchanged.
  - `payments untouched`: a CONFIRMED booking with ₱3000 paid → still `amount_paid 3000` after cancel; no REFUND row.
  - `cancel twice` → 409 `INVALID_STATE`; `cancel EXPIRED` → 409.
  - `reason required` → 422 for `''` and `'ab'`.
  - `emails queued`: `GUEST_CANCELLED` + `OWNER_CANCELLED`.
  - Budget ≤ 15.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npm test`. Expected: PASS.
- [ ] **Step 5: Commit**: `feat(api): cancel booking, release promo, free blocks and gatepass`.

### Task 9: Payments, refunds and voids

**Files:**
- Create: `functions/lib/payments.js`, `functions/api/bookings/[ref]/payments.js`, `functions/api/payments/[id]/void.js`
- Modify: `functions/lib/bookings.js` (`constraintOf` → `'payment_idempotency'` when the message contains `payments.idempotency_key`)
- Test: `test/api/payments.test.js`

**Interfaces:**
- `parsePaymentInput(body, { today }) → { kind, amount, method, reference, paidOn, notes }`:
  - `kind` ∈ `PAYMENT|REFUND` (default `PAYMENT`);
  - `amount` int 1–10,000,000;
  - `method` ∈ `GCASH|BDO|CASH|OTHER` (`MIGRATED` is import-only);
  - `reference` ≤ 100 or null;
  - `paidOn` is a date key ≤ `today` and ≥ `addDays(today, -365)`, defaulting to `today`;
  - `notes` ≤ 500 or null.
- `paymentInsertStmt(db, { bookingIdSql: { sql, params }, input, userId, idempotencyKey, now })` → `INSERT INTO payments … SELECT …`. `bookingIdSql` lets manual create use `(SELECT id FROM bookings WHERE reference = ?)`.
- `POST /api/bookings/:ref/payments` (optional `Idempotency-Key`, same regex as public create):
  1. Permission, after parsing:
     - REFUND needs `payments.refund`.
     - PAYMENT with `payments.record` → full path.
     - PAYMENT with only `payments.record_gate` → gate path: method must be `CASH|GCASH` (422 `METHOD_NOT_ALLOWED`), and `amount ≤ outstanding` (422 `AMOUNT_EXCEEDS_BALANCE`).
     - Otherwise 403.
  2. State:
     - PAYMENT needs status PENDING or CONFIRMED (409 `INVALID_STATE`).
     - REFUND is allowed in any status, but `amount ≤ amount_paid` (422 `REFUND_EXCEEDS_PAID`).
  3. One batch:
     - the insert;
     - `recomputePaidStmts` (`id = ?`);
     - log `PAYMENT_RECORDED` / `REFUND_RECORDED` (`entity_type 'payment'`, `entityIdSql` = `(SELECT MAX(id) FROM payments WHERE booking_id = ?)`) with details `{ kind, amount, method, paidOn, gate }`;
     - outbox `GUEST_PAYMENT` + `OWNER_PAYMENT` with `latestPayment: true`;
     - a final `SELECT amount_paid, payment_status, final_price + onsite_addons_total - amount_paid AS outstanding, (SELECT MAX(id) FROM payments WHERE booking_id = ?) AS payment_id FROM bookings WHERE id = ?`.
  4. `payment_idempotency` → replay:
     - read `payments` by key; if it belongs to this booking → 200 with the same response shape;
     - else 409 `IDEMPOTENCY_CONFLICT`.
  5. Response 201:
     - `{ payment: { id, kind, amount, method, reference, paidOn, notes } }`;
     - plus `{ amountPaid, paymentStatus, outstanding }` with `payments.view`, or `{ collectible }` with only `operations.collectible`.
  6. Budget ≤ 15.
- `POST /api/payments/:id/void { reason }` (`payments.void`; reason 3–500):
  1. Read the payment joined to its booking; 404; already voided → 409 `ALREADY_VOIDED`.
  2. One batch:
     - `UPDATE payments SET voided_at=?now, voided_by_user_id=?, void_reason=? WHERE id=? AND voided_at IS NULL`;
     - recompute;
     - log `PAYMENT_VOIDED` (`when voided_at = ?now`) with `{ kind, amount, method, reason }`;
     - the totals SELECT.
  3. 0 changes → 409 `ALREADY_VOIDED`. No email (P3-D9). Response 200 `{ reference, amountPaid, paymentStatus, outstanding }`.
  4. Budget ≤ 15.

- [ ] **Step 1: Write the failing tests** (`payments.test.js`).
  - `record payment updates totals and emails`:
    - ₱2000 GCASH on a ₱X booking → 201, `amountPaid 2000`, `paymentStatus 'PARTIALLY_PAID'`;
    - outbox `GUEST_PAYMENT` with `payment_id` = the new id;
    - the rendered email (call `deliverDue` with a Brevo stub) contains `₱2,000`.
  - `full payment → PAID`; `refund 500 → amountPaid 1500` and the guest email subject starts `Refund recorded`.
  - `refund over paid` → 422 `REFUND_EXCEEDS_PAID`.
  - `void recomputes and keeps CONFIRMED` (Review Focus 2):
    - confirm with the deposit paid, then void that payment → `amountPaid 0`, `UNPAID`, status still CONFIRMED;
    - no new outbox row;
    - voiding again → 409 `ALREADY_VOIDED`.
  - `gate-only role` (Review Focus 3), with `['bookings.view','payments.record_gate','operations.collectible']`:
    - BDO → 422 `METHOD_NOT_ALLOWED`;
    - amount = outstanding + 1 → 422 `AMOUNT_EXCEEDS_BALANCE`;
    - REFUND → 403;
    - CASH = outstanding → 201 with `collectible: 0` and no `amountPaid` key.
  - `idempotent retry`: the same `Idempotency-Key` twice → the second is 200 with the same `payment.id`, one payments row, one GUEST_PAYMENT row. The same key on another booking → 409.
  - `payment on CANCELLED` → 409 `INVALID_STATE`; `paidOn` tomorrow → 422.
  - Budgets ≤ 15.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npm test`. Expected: PASS.
- [ ] **Step 5: Commit**: `feat(api): payments, refunds, voids and gate collection`.

### Task 10: Manual create

**Files:**
- Modify: `functions/api/bookings/index.js` (add POST)
- Test: `test/api/manualCreate.test.js`

**Interfaces:**
- `POST /api/bookings` (`bookings.create`; optional `Idempotency-Key`). Body:
  - The booking fields come from `parseBookingInput(body)` (packageId, checkInDate, nights, guestCount, roomTierLevel, extras, promoCode).
  - Guest fields:
    - `guestName` 2–100;
    - `guestEmail` optional (blank → null, else `v.email`);
    - `guestPhone` via `normalizePhone` (required; 422 as in public create);
    - `remarks` ≤ 1000.
  - `internalNotes` ≤ 2000 needs `bookings.view_internal_notes`.
  - `source` ∈ `FACEBOOK|PHONE|WALK_IN|ADMIN|OTHER` (default `ADMIN`).
  - `status` ∈ `PENDING|CONFIRMED` (default `PENDING`). `CONFIRMED` needs `bookings.confirm`.
  - `expiresAt` (PENDING only) needs `bookings.edit`. It is an ISO string `> now` or `null` (no expiry). The default is now + 24 h (events: null).
  - `priceOverride { finalPrice int 0–10,000,000, reason 3–500 }` needs `bookings.override_price`.
  - `payment` (the Task 9 input, PAYMENT kind only) needs `payments.record`.
  - `overrideReason` (deposit, CONFIRMED only) needs `bookings.override_deposit`.
- Rules:
  - Price via `priceBooking` (promo checked as in public).
  - With `priceOverride`: `final_price` = the override, `price_overridden = 1`, `required_deposit = round(final × 0.5)`.
  - A CONFIRMED event without `priceOverride` → 422 `EVENT_NOT_QUOTED`.
  - CONFIRMED with `(payment?.amount ?? 0) < required_deposit` and no accepted `overrideReason` → 422 `DEPOSIT_REQUIRED`.
  - `amount_paid` and `payment_status` are written in the INSERT (`paymentStatusFor`).
  - CONFIRMED sets `confirmed_at = now` and `expires_at = null`.
- Batch: `insertBooking` with `actor = auth.user`, `guestKind` = `GUEST_CONFIRMED` when CONFIRMED, and `extraStmts(ref)` =
  - the payment insert (`bookingIdSql` by reference) + log `PAYMENT_RECORDED`, when a payment was given;
  - `redeemPromoStmts` (`cond: reference = ? AND status = 'CONFIRMED'`), when CONFIRMED with a promo and no override.
- The BOOKING_CREATED details add `{ calculatedPrice, priceReason }` when overridden.
- Replay: `SELECT … WHERE idempotency_key = ? AND created_by_user_id = ?` → 200 with the same body, else 409 `IDEMPOTENCY_CONFLICT`.
- Response 201: `{ reference, status, trackerUrl, gatepassCode, expiresAt }`, plus `money` (`finalPrice, requiredDeposit, amountPaid, paymentStatus`) with `payments.view`. `waitUntil(deliverDue(…, { limit: 3 }))`. Budget ≤ 25.

- [ ] **Step 1: Write the failing tests** (`manualCreate.test.js`).
  - `walk-in pending without email`: `source 'WALK_IN'`, no `guestEmail` → 201 PENDING, `expires_at` = now + 24 h, `created_by_user_id` = the staff id, no guest outbox row, owner row present.
  - `confirmed with deposit payment`:
    - `status CONFIRMED`, `payment { amount: requiredDeposit, method: 'CASH' }`;
    - → CONFIRMED, `amount_paid = deposit`, `PARTIALLY_PAID`;
    - one payments row with `recorded_by_user_id`;
    - outbox `GUEST_CONFIRMED` and no `GUEST_RECEIVED`.
  - `confirmed without deposit` → 422 `DEPOSIT_REQUIRED`; Admin with `overrideReason` → 201.
  - `permission matrix` (role `['bookings.create']`):
    - `status CONFIRMED` → 403;
    - `payment` → 403;
    - `priceOverride` → 403;
    - `internalNotes` → 403;
    - `expiresAt: null` → 403.
  - `price override`: `finalPrice 5000` → `final_price 5000`, `required_deposit 2500`, `price_overridden 1`; the log has `calculatedPrice`.
  - `confirmed with promo redeems`: `current_uses` +1.
  - `slot clash` → 409 `SLOT_TAKEN`, with no payment row left behind.
  - `client price fields ignored`: a body with `finalPrice: 1` (top level) → the stored price equals the computed quote.
  - Budget ≤ 25.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npm test`. Expected: PASS.
- [ ] **Step 5: Commit**: `feat(api): manual booking create with optional confirm and payment`.

### Task 11: Edit booking

**Files:**
- Modify: `functions/lib/pricing.js`, `functions/api/bookings/[ref].js` (add PATCH)
- Test: `test/unit/pricing.test.js`, `test/api/bookingEdit.test.js`

**Interfaces:**
- `priceBooking(input)` accepts `fixedPromo: { code, type, value } | null`. When it is set:
  - `promo` and `promoEnabled` are ignored;
  - `discountAmount = discountFor(type, value, originalPrice)`;
  - `promo = fixedPromo`;
  - no `checkPromo` runs.
- Events always return `extras.includeGas = false` (Plan 2 CARRY).
- `PATCH /api/bookings/:ref` (`bookings.edit` for any PATCH). Accepted fields:
  - **Guest:** `guestName`; `guestPhone`, `guestEmail` (both need `bookings.view_contact`; email may be null); `customerRemarks` (null allowed).
  - **Notes:** `internalNotes` (needs `bookings.view_internal_notes`; null allowed).
  - **Stay:** `packageId, checkInDate, nights, guestCount, roomTierLevel, extras`. Any one present triggers a re-price, and the missing ones come from the row (extras from `extras_json`).
  - **Expiry:** `expiresAt` (PENDING only, else 422 `VALIDATION`; ISO > now or null).
  - **Price:**
    - `priceOverride { finalPrice, reason }` or `clearPriceOverride: true` (both need `bookings.override_price`; sending both → 422).
    - Clearing triggers a re-price.
  - An empty change set → 422 `NO_CHANGES`.
  - Status must be PENDING or CONFIRMED (409 `INVALID_STATE`).
- Re-price:
  - `loadPricingContext(db, { packageId, promoCode: null })`, then `priceBooking({ …, fixedPromo: row.promo_code ? { code: row.promo_code, type: row.promo_type, value: row.promo_value } : null })`.
  - Write the quote columns (`quoteColumns`).
  - While overridden and not cleared, keep `final_price` and `required_deposit = round(final × 0.5)`.
- Batch, in this order:
  1. When the slot keys changed: `expireStmts(db, { now, ownerEmail, slotKeys: newKeys })`.
  2. `UPDATE bookings SET <changed columns>, updated_at = ?now WHERE id = ? AND status IN ('PENDING','CONFIRMED') AND updated_at = ?readUpdatedAt`.
  3. When the slot keys changed:
     - `DELETE FROM booking_slots WHERE booking_id = ? AND (SELECT updated_at FROM bookings WHERE id = ?) = ?now`;
     - insert the new slots via `json_each` with the same guard.
  4. The payment-status statement (the second of `recomputePaidStmts`).
  5. Log BOOKING_UPDATED (`when updated_at = ?now`) with `{ before: {changed camelCase}, after: {…}, priceReason? }`.
  6. `BOOKING_SELECT … WHERE b.id = ?` for the response.
- Errors:
  - The booking UPDATE had 0 changes → 409 `CONFLICT` (P3-D13).
  - `constraintOf === 'slot'` → 409 `SLOT_TAKEN`.
- Response 200 `{ booking: bookingOut(row, auth) }`. No email. Budget ≤ 25.

- [ ] **Step 1: Write the failing tests.**
  - `pricing.test.js`:
    - `fixedPromo applies stored terms even when the code is off`: `promoEnabled: false`, `promo: null`, `fixedPromo { code: 'X', type: 'PERCENT', value: 10 }` → `discountAmount = round(original × 0.1)`.
    - `events ignore includeGas` → `extras.includeGas === false`.
  - `bookingEdit.test.js`:
    - `guest count change re-prices with stored promo`:
      - a booking with a 10% promo; the code is then deactivated by SQL;
      - PATCH `guestCount` +2 → the new `final_price` = the new original − 10%;
      - `promo_code` kept; `current_uses` unchanged.
    - `date move re-claims blocks`: move `checkInDate` to `2026-12-20` → slots only on the new dates; the old dates are bookable by `seedBooking`.
    - `date move onto taken blocks` (Review Focus 4): another booking holds `2026-12-20` → 409 `SLOT_TAKEN`; the original slots, `final_price` and `updated_at` are unchanged.
    - `override kept across re-price`: `priceOverride 7000`, then a guest-count PATCH → `final_price` still 7000 and the breakdown updated. `clearPriceOverride` → `final_price` = calculated, `price_overridden 0`.
    - `stale edit`: wrap `env.DB` so that `batch()` first runs `UPDATE bookings SET updated_at = '2000-01-01T00:00:00.000Z' WHERE reference = ?` and then delegates → PATCH `guestName` returns 409 `CONFLICT`, and `guest_name` is unchanged.
    - `permission gates`:
      - `['bookings.view','bookings.edit']` sending `guestPhone` → 403, `internalNotes` → 403, `priceOverride` → 403.
      - Without `bookings.edit` → 403.
    - `CONFIRMED stays confirmed`, and a paid booking whose price rises shows `PARTIALLY_PAID`.
    - `expiresAt on CONFIRMED` → 422; `{}` → 422 `NO_CHANGES`.
    - Budget ≤ 25.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npm test`. Expected: PASS.
- [ ] **Step 5: Commit**: `feat(api): edit booking with re-pricing, block re-claim and override`.

### Task 12: Receipt upload, waiver and staff receipt view

**Files:**
- Create: `functions/api/public/track/receipt.js`, `functions/api/public/track/waiver.js`, `functions/api/bookings/[ref]/receipts/[id].js`
- Modify: `functions/api/public/track/index.js`
- Test: `test/api/trackUploads.test.js`; `test/api/track.test.js` (new fields)

**Interfaces:**
- `POST /api/public/track/receipt { code, image, method, reference? }`:
  1. Rate limit `pub-receipt:<ip>` 10/hour (429).
  2. `readJson(request, { maxBytes: 220000 })`.
  3. Validate:
     - `image` must match `^data:image/(jpeg|png|webp);base64,` (422 `VALIDATION`). Decode it with `atob` (failure → 422).
     - Decoded size > 153,600 bytes → 413 `RECEIPT_TOO_LARGE`.
     - The magic bytes must match the declared type (JPEG `FF D8 FF`; PNG `89 50 4E 47`; WebP `RIFF`…`WEBP` at bytes 8–11), else 422.
     - `method` ∈ `GCASH|BDO|OTHER`; `reference` ≤ 100.
  4. Booking by `gatepass_hash` with status PENDING/CONFIRMED and not overdue, else 404 `NOT_FOUND`. The same SELECT counts unpurged receipts; ≥ 5 → 409 `RECEIPT_LIMIT`.
  5. Batch: `INSERT INTO booking_receipts (booking_id, mime, data, size, method, reference, uploaded_at)` with `data` bound as a `Uint8Array`, plus log RECEIPT_UPLOADED with actor `{ id: null, username: 'guest' }`.
  6. 201 `{ receiptsUploaded }`. Budget ≤ 15.
- `POST /api/public/track/waiver { code, signerName }`:
  1. Rate limit `pub-waiver:<ip>` 20/hour.
  2. `signerName` 2–100.
  3. Booking found as above.
  4. Already signed → 409 `ALREADY_SIGNED`.
  5. Batch:
     - `UPDATE bookings SET waiver_signed_at=?now, waiver_signer_name=?, updated_at=?now WHERE id=? AND waiver_signed_at IS NULL`;
     - log WAIVER_SIGNED (guest actor, `when waiver_signed_at = ?now`).
  6. 0 changes → 409. 200 `{ waiverSignedAt }`.
- `GET /api/public/track` gains `waiverSignedAt`, `waiverSignerName` and `receiptsUploaded`, still in 1 statement (subquery count of unpurged receipts).
- `GET /api/bookings/:ref/receipts/:id` (`payments.view`):
  - `SELECT r.mime, r.data FROM booking_receipts r JOIN bookings b ON b.id = r.booking_id WHERE r.id = ? AND b.reference = ? AND r.purged_at IS NULL` → 404 if none.
  - Returns `new Response(new Uint8Array(row.data), { headers: { 'Content-Type': mime, 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' } })`. D1 returns BLOBs as number arrays and node:sqlite as `Uint8Array`; `new Uint8Array(x)` handles both.

- [ ] **Step 1: Write the failing tests.**
  - `receipt upload stores the image`:
    - a 1 KB JPEG (bytes `FF D8 FF E0` + filler) as a data URL → 201 `{ receiptsUploaded: 1 }`;
    - the staff GET returns identical bytes with `Content-Type: image/jpeg` and `nosniff`.
  - `receipt rejects`:
    - 153,601 bytes → 413;
    - PNG header declared as jpeg → 422;
    - `data:text/html;base64,…` → 422;
    - `method 'CASH'` → 422;
    - unknown code → 404;
    - the 6th receipt → 409 `RECEIPT_LIMIT`.
  - `receipt on cancelled booking` → 404.
  - `staff receipt view needs payments.view` → 403 with `['bookings.view']`; a purged row → 404.
  - `waiver`: the first sign → 200 and the track GET shows `waiverSignerName`; the second → 409 `ALREADY_SIGNED`; a 1-character name → 422.
  - `guest actor label`: the RECEIPT_UPLOADED log row has `actor_label 'guest'` and `actor_user_id` NULL.
  - Budgets ≤ 15 (uploads) and ≤ 10 (staff view).
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npm test`. Expected: PASS.
- [ ] **Step 5: Commit**: `feat(api): guest receipt upload and waiver; staff receipt view`.

### Task 13: Cron reminders, reviews, receipt purge; dead-email view

**Files:**
- Modify: `functions/lib/dates.js`, `workers/cron/index.js`
- Create: `functions/api/email-outbox.js`
- Test: `test/unit/dates.test.js`, `test/unit/cron.test.js`, `test/api/emailOutbox.test.js`

**Interfaces:**
- `manilaHour(date = clock.now()) → 0..23`.
- `runCron(env)` adds statements **before** `deliverDue`, in one extra batch:
  - `manilaHour ≥ 9` → `enqueueStmt` `GUEST_REMINDER`, guest, `whereSql: b.status = 'CONFIRMED' AND b.check_in_date = ? AND b.completed_at IS NULL`, params `[tomorrow]`, `dedupeSuffix: ':' + tomorrow`.
  - `manilaHour ≥ 20` → `GUEST_REVIEW`, `whereSql: b.status = 'CONFIRMED' AND b.check_out_date = ?`, params `[today]`, `dedupeSuffix: ':' + today`.
  - Always: `UPDATE booking_receipts SET data = NULL, purged_at = ?now WHERE purged_at IS NULL AND booking_id IN (SELECT id FROM bookings WHERE check_out_date < ?cutoff)`, with `cutoff = addDays(today, -60)` (§7.3).
- `runCron` returns `{ expired, sent, failed, reminders, reviews, receiptsPurged }`, taken from the statement `meta.changes`.
- `GET /api/email-outbox?page=` (`settings.manage`):
  - Rows `WHERE status = 'DEAD' OR (status IN ('PENDING','FAILED') AND attempts >= 6)`, newest first, 25 per page.
  - Items: `{ id, kind, reference, toEmail, attempts, lastError, createdAt, status: 'DEAD' }`. 2 statements.

- [ ] **Step 1: Write the failing tests.**
  - `manilaHour`: `2026-12-04T01:00:00Z` → 9; `2026-12-04T15:59:00Z` → 23; `2026-12-04T16:00:00Z` → 0.
  - `cron.test.js`:
    - `reminder at 09:00 Manila`:
      - a CONFIRMED booking checking in `2026-12-05`;
      - at `2026-12-04T00:30Z` (08:30 Manila) → 0 reminders;
      - at `01:00Z` → 1 `GUEST_REMINDER` with dedupe `…:GUEST_REMINDER:2026-12-05`;
      - a second run → still 1 row;
      - a PENDING booking gets none.
    - `moved booking gets a new reminder` (P3-D11): change `check_in_date` to `2026-12-06` by SQL, run at `2026-12-05T01:00Z` → a second reminder row.
    - `review at 20:00 Manila on checkout day` → 1 `GUEST_REVIEW`.
    - `receipt purge after 60 days`: a receipt on a booking with checkout `2026-10-01`, run at `2026-12-04` → `data` NULL, `purged_at` set; a booking with checkout `2026-10-10` is untouched.
    - `cron budget ≤ 45` with 15 due emails, using the existing budget test pattern.
  - `emailOutbox.test.js`:
    - 403 without `settings.manage`;
    - lists a `DEAD` row and a `FAILED` row with `attempts 6`;
    - excludes a `FAILED` row with `attempts 2`.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npm test`. Expected: PASS.
- [ ] **Step 5: Commit**: `feat(cron): day-before reminders, review requests, receipt purge; dead-email view`.

### Task 14: Remove the legacy booking admin

**Files:**
- Delete: `functions/api/admin/bookings.js`, `functions/lib/emailService.js`
- Modify: `README.md` (the staff booking endpoints in its API list, if it has one; otherwise skip)

**Interfaces:**
- Consumes: Task 2 has already ported the review links (P3-D17).
- `functions/lib/auth.js` stays: `admin/analytics.js` (Plan 6) and `staff/operations.js` (Plan 4) still import it.

- [ ] **Step 1: Check the deletion is safe.** Run `grep -rn "emailService\|admin/bookings" functions workers scripts test`. Expected: only the two files themselves.
- [ ] **Step 2: Delete them.**
- [ ] **Step 3: Verify.**
  - `npm test` → all PASS.
  - `npx eslint functions workers scripts` → 0 errors.
  - `npm run build:functions` → success.
- [ ] **Step 4: Commit**: `chore: remove legacy admin bookings endpoint and email service`.

### Task 15: Preview check (owner-gated; each numbered step needs the owner's "yes" in chat)

**Files:** `docs/superpowers/spikes/2026-12-spike-results.md` (append), `E:\Claude\theForts-audit\plans\2026-12-04-plan-1-followups.md` (append)

- [ ] **Step 1: Apply `0003` to the preview D1.** Owner approval needed: it changes a remote database.
  ```
  CLOUDFLARE_ACCOUNT_ID=a1b4a8ff49189be6de6e497aeef04d59 npx wrangler d1 migrations apply theforts-db-preview --remote
  ```
  Expected: `0003_booking_management.sql` applied. The owner runs it with `npx.cmd` in PowerShell, or approves Claude running it.
- [ ] **Step 2: Push `refs/heads/v2-backend`.** Owner approval needed. Expected: the Pages preview build succeeds.
- [ ] **Step 3: Redeploy the cron Worker to preview.** The owner runs:
  ```
  npx.cmd wrangler deploy --env preview
  ```
  from `workers/cron`, so the reminder, review and purge code is live.
- [ ] **Step 4: Smoke.**
  - `node scripts/smoke-booking.mjs https://v2-backend.theforts.pages.dev` still passes (public flow).
  - The staff endpoints need an Admin login, which needs the 2FA email (not configured) or a recovery code.
  - Ask the owner whether to spend one recovery code. If yes, the owner logs in from the browser and runs confirm, payment and cancel on a smoke booking while `wrangler pages deployment tail` records `cpuTime`.
- [ ] **Step 5: Record** the CPU p50/p95 for confirm, payment, manual create and edit in the spike results, and the outcome in the follow-ups. Over 10 ms is reported to the owner, not fixed silently (as with Ruling Y).

---

## Self-review notes (for the executor)

- **Spec §10 Bookings and Payments endpoints:**
  - list → T4
  - detail → T4
  - manual create → T10
  - PATCH → T11
  - confirm → T7
  - cancel → T8
  - activity → T4
  - calendar → T5
  - payments → T9
  - void → T9
- **§10 tracker receipt/waiver** → T12.
- **§12 messages:**
  - confirmed, cancelled, payment → T2/T7/T8/T9
  - reminder, review → T2/T13
- **§7.3 receipt purge** → T13.
- **§18 gate cash** → T9.
- **Plan 2 CARRY:**
  - attempts ≥ 6 dead → T13
  - maxUses guard on confirm → T7 (pre-check plus CHECK mapping)
  - includeGas on events → T11
  - redeem on confirm → T7
  - legacy deletion → T14
- **Not in this plan (by design):** gatepass, operations and inventory (Plan 4); analytics, expenses and exports (Plan 6); frontend (Plan 5).
