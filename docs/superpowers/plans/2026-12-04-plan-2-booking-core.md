# The Forts v2 Backend — Plan 2: Booking Core — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Guests can see availability, get a server-computed quote and place a booking that holds its time blocks for 24 hours. The guest gets a gatepass code, tracker link and emails. An hourly cron expires unpaid holds and retries email. Staff with the right permission can edit packages, site settings, promo codes and promo cards.

**Architecture:**
- Same layout as Plan 1: file-per-endpoint Pages Functions under `functions/api/`, and plain ESM business logic under `functions/lib/` with no Cloudflare imports.
- A separate Worker, `workers/cron/`, imports the same `lib` modules for the hourly job.
- Every state change is one `db.batch()` with conditional SQL. That batch also writes its activity-log rows and its outbox rows.
- Emails are rendered when they are **sent**, not when they are queued. The outbox stores only the kind, the booking and the recipient. This lets set-based SQL (expiry) queue emails, and plain gatepass codes never sit in stored email bodies.

**Tech Stack:**
- JavaScript (ESM), Cloudflare Pages Functions, a Cloudflare Worker with Cron Trigger, D1 (SQLite), WebCrypto (AES-GCM, SHA-256).
- Brevo HTTP API through the existing `lib/mailer.js` `sendNow`.
- Cloudflare Turnstile siteverify.
- Tests: Node 26 `node --test` with the `node:sqlite` D1 stand-in from Plan 1.

**Spec:** `docs/superpowers/specs/2026-12-03-theforts-v2-backend-design.md` (§n below). Also read:
- `E:\Claude\theForts-audit\plans\2026-12-04-plan-1-followups.md` (Rulings 1–18)
- `docs/superpowers/spikes/2026-12-spike-results.md`

**Plan series:** Plan 2 of 7.
- **3** Booking management & payments: staff list/detail, manual create, confirm/cancel with promo redeem/release, payments, calendar, receipts/waiver, reminder and review emails.
- **4** Gatepass.
- **5** Frontend integration.
- **6** Analytics/expenses/exports/API.md.
- **7** Migration & cutover.

## Global Constraints

**Accounts, deployment and dependencies**
- **Free plans only.** Nothing that needs a payment method. (§3)
- **No `git push` at all, and never to `main`.** Do not deploy (Pages preview or Worker), and do not create Cloudflare resources (D1, Turnstile widget, secrets), except in Task 15 after the user approves each step in chat.
- **No new runtime dependencies.** `wrangler` stays a devDependency.
- **Do not modify anything under `src/`.** Plan 5 rewires the frontend; tests may *import* `src/data/*.js` and `src/utils/dateUtils.js` read-only.

**Limits and data formats**
- **Per-request D1 budget:** each `prepare().run/first/all` counts as 1, and each statement inside `db.batch()` counts as 1.
  - Public create: ≤ 20 on the normal path.
  - Every other endpoint: ≤ 10.
  - One cron run: ≤ 45 (hard platform limit is 50).
  - Asserted with `test/helpers/countDb.js`.
- **Time:** all "today" logic uses Asia/Manila (UTC+8, no DST). Date keys are `YYYY-MM-DD`. Stored timestamps are UTC ISO-8601 (`toISOString()`). All new code reads the time through `clock.now()` (Task 2), never `new Date()` / `Date.now()` directly.
- **Money:** integer pesos everywhere.
- **Errors:** the Plan 1 shape `{ error: { code, message, details } }`, thrown as `ApiError` from `lib/http.js`.
- **SQL in this plan:** names such as `?now` and `?kind` are only for readability. Bind them positionally (`?`) in the order they appear.
- **Logging:** every booking state change writes `activity_log` in the same batch, with `entity_type = 'booking'`, `entity_id = String(bookings.id)` and `booking_id = bookings.id`. Every admin catalog change logs before/after values.
- **Commits:** `git -c user.name=Claude -c user.email=noreply@anthropic.com commit`, with the trailer `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

**Pricing** (§8, ported from v2 `App.jsx` and `dateUtils.js`)
- **Peak day** = Fri/Sat/Sun, or a date in built-in holidays ∪ `site_config.holidays`.
- **Base** = Σ the rate of each night (single-day packages count 1 night).
- **Upgrade** = (chosen tier − min tier) × `room_upgrade_rate` × nights.
  - min tier = max(package default tier, lowest tier whose `maxPax ≥ guests`, else the highest tier).
- **Excess** = max(0, guests − `max_pax`) × `excess_fee_per_head` × nights.
- **Mattress** = (single × 150 + double × 200) × nights.
- **LPG** = `gas_fee` × nights.
- **Extended** = hours × (`extended_hour_rate` || 500).
- **Discount**:
  - FIXED = min(value, subtotal).
  - PERCENT = `Math.round(subtotal × value / 100)`.
- **Final** = max(0, subtotal − discount).
- **Deposit** = `Math.round(final × 0.5)`.
- **Events:** every amount is 0.

**Stay rules**
- **Overnight** stays are 1–2 nights (v2 cap "3 Days & 2 Nights").
- **Guest count** ≤ `max_pax + 60` (v2 `MAX_ADDITIONAL_HEADS`). Mattresses are 0–60 each (v2 `MAX_EXTRA_MATTRESSES`).

**Time blocks** (§7.3)
- Day tour D: `D:AM`, `D:PM`.
- Night tour D: `D:NT`.
- Overnight with n nights: for each night i, `Dᵢ:PM`, `Dᵢ:NT` and `Dᵢ₊₁:AM`.
- Event D: `D:AM`, `D:PM`, `D:NT`.
- A *slot key* is the string `'YYYY-MM-DD:BLOCK'`.

**Lifecycle**
- A website resort booking is PENDING with `expires_at` = now + 24 h.
- An event inquiry is PENDING with `expires_at` NULL and price 0.
- Expiry sets EXPIRED, frees the blocks and clears `gatepass_hash`/`gatepass_enc` (§7.5).

**Gatepass** (§7.5)
- 12 Crockford base32 characters (`0123456789ABCDEFGHJKMNPQRSTVWXYZ`), shown as `XXXX-XXXX-XXXX`.
- `gatepass_hash` = `sha256Hex` of the hyphenated canonical form.
- `gatepass_enc` = base64(12-byte IV ‖ AES-GCM ciphertext) under `env.GATEPASS_KEY` (base64 of 32 bytes).

**Rate limits** (§10): public bookings 5 per IP per hour; tracker lookup 10 per IP per hour.

**Email outbox** (§12)
- `dedupe_key` UNIQUE.
- After a failed attempt k (1-based), retry after 2^(k−1) hours. After the 6th failed attempt the row becomes DEAD.
- At most 15 emails per cron run. Daily cap: 270 SENT per UTC day for all emails, and 240 for owner copies. This leaves room for 2FA mail on Brevo's 300 per day.
- Internal notes never appear in any email. All guest-entered text is HTML-escaped.
- A failed email never undoes a booking.

## Decisions this plan makes (owner can reverse; each is cheap to change before cutover)

1. **D1 — emails render at send time.** `email_outbox.html` is dropped and `subject` becomes nullable (filled in on send). This edits `0001_init.sql` in place, which Ruling 9 allows until the first remote apply (Task 15 closes that window). It makes §7.5's "clear html after 30 days" unnecessary.
2. **D2 — no QR image in emails.** The spike made server PNGs a NO-GO. Emails carry the code as large text plus a tracker link. Plan 4 decides the QR (spike option 1 or 2).
3. **D3 — night tour checkout date.** `check_out_date` is check-in + 1 day, because the stay ends at 05:00 next day. v2 stored the same day, which would break Plan 4's admission window.
4. **D4 — overnight package must match the guest count.** An overnight booking must use the package v2 auto-selects for its guest count (the first active overnight package by `max_pax` with `guests ≤ max_pax`, else the largest). Otherwise a crafted request could book 20 guests on the 8-pax package for ₱3,600 less.
5. **D5 — promo date window.** `valid_from`/`valid_until` are checked against **today in Manila** (the booking date), not the stay date.
6. **D6 — seeded promos.** v2's demo promo codes and cards (`siteContent.js`) are seeded **active**, as the v2 site shows them. The owner must review them before production (Task 15 checklist).
7. **D7 — create statement budget.** Public create's budget is 20 statements, because lazy expiry, insert, log and outbox share one batch. This is still well under the hard limit of 50.
8. **D8 — email transport.** It stays `mailer.sendNow` (Brevo). Ruling 18 (Brevo vs Gmail API) blocks only production email, not this plan; switching later changes `mailer.js` only.
9. **D9 — Telegram alert.** A new booking sends a notify-only Telegram alert (§13.6) when `TELEGRAM_*` is set.
10. **D10 — package editing.** Packages can be edited and toggled through the API, not created or deleted, because new time slots need code.
11. **D11 — cron purges:**
    - `rate_limits` windows older than 2 h
    - sessions expired more than 7 days ago
    - `auth_challenges` expired more than 1 day ago
    - `auth_events` older than 180 days
12. **D12 — bootstrap names.** Bootstrap keeps v2's response names (`siteConfig`, `siteConfig.packages` in v2's camelCase shape, `promosTab`, `promoSystemEnabled`). This keeps Plan 5's UI changes small. `bookings` is replaced by `takenBlocks`.
13. **D13 — tracker lookup.** It emails at most one tracker link per booking per hour (dedupe key includes the hour).
14. **D14 — deferred work:**
    - Plan 3: receipt/waiver tracker endpoints, reminder/review emails, confirm/cancel/payment templates, `inventory_items` seed, receipt purge.
    - Plan 4: the gatepass 7-day purge.
    - Plan 3 also deletes `lib/emailService.js` with the legacy `admin/bookings.js`, which still imports it.
    - Plan 7: retired staycation packages.

## Review Focus

1. **Crafted overnight request** (8-pax package, 20 guests, or 3 nights) → 422 `PACKAGE_MISMATCH` / `INVALID_DATES`, never a cheaper price. → Task 3.
2. **The same booking submitted twice** (double tap, or a network retry with the same `Idempotency-Key`) → one booking, one set of emails; the retry returns the original reference. → Task 9.
3. **Brevo down or timing out while a guest books** → the booking is still 201 and holds its blocks; the outbox row is FAILED with a retry scheduled. → Task 9.
4. **Guest name/remarks containing `<script>` or `<a href>`** → escaped in every email, guest and owner. → Task 5.
5. **Booking just after midnight Manila** (00:30 Manila = 16:30 UTC the previous day) for "today" → accepted, because "today" is Manila's date, not UTC's. → Task 8.

---

## File Structure

| File | Responsibility | Task |
|---|---|---|
| `db/migrations/0001_init.sql` (modify) | outbox: drop `html`, `subject` nullable | 1 |
| `db/migrations/0002_catalog_seed.sql` (generated, committed) | packages, site_config, promo codes and cards from v2 data | 1 |
| `scripts/gen-catalog-seed.mjs` | `buildCatalogSeedSql()`, writes 0002 | 1 |
| `functions/lib/catalog.js` | `serializePackage`, `PACKAGE_DISPLAY_KEYS`, `loadCatalog`, `loadPricingContext` | 1, 7, 8 |
| `functions/lib/clock.js` | `clock.now()` (mutable in tests) | 2 |
| `functions/lib/dates.js` | Manila dates, date-key arithmetic, labels | 2 |
| `functions/lib/holidays.js` | `BUILTIN_PH_HOLIDAYS` (copy of v2 list) | 2 |
| `functions/lib/blocks.js` | slot keys per package, taken-blocks map | 2 |
| `functions/lib/promos.js` | normalize, check, discount | 3 |
| `functions/lib/pricing.js` | `priceBooking`, `matchOvernightPackage`, `EVENT_DURATIONS` | 3 |
| `functions/lib/gatepass.js` | code, format/normalize, hash, AES-GCM | 4 |
| `functions/lib/emailTemplates.js` | `escapeHtml`, `renderEmail` | 5 |
| `functions/lib/outbox.js` | `enqueueStmt`, `deliverDue` | 5 |
| `functions/lib/expiry.js` | `expireStmts` (set-based, idempotent) | 6 |
| `functions/lib/phone.js` | `normalizePhone` | 9 |
| `functions/lib/turnstile.js` | `verifyTurnstile` | 9 |
| `functions/lib/bookings.js` | `refs`, `createBookingStmts`, `constraintOf` | 9 |
| `functions/lib/rateLimit.js` (modify) | `hit()` → one `UPSERT … RETURNING` | 9 |
| `functions/lib/telegramService.js` (modify) | `reference` instead of legacy `booking_id` | 9 |
| `functions/api/public/bootstrap.js` (rewrite), `availability.js` | public catalog and blocks | 7 |
| `functions/api/public/quote.js` | price breakdown | 8 |
| `functions/api/public/bookings.js` | public create | 9 |
| `functions/api/public/track/index.js`, `track/lookup.js` | tracker; delete `public/track.js` | 10 |
| `functions/api/public/chat.js` (modify) | 30/IP/hour limit; no error-text leak | 10 |
| `workers/cron/index.js`, `workers/cron/wrangler.toml` | hourly job; delete `workers/cron-auto-updater.js` | 11 |
| `functions/api/packages.js`, `functions/api/settings.js` | Website Builder API | 12 |
| `functions/api/promos/index.js`, `promos/[id].js`, `promos/system.js`, `promo-cards/index.js`, `promo-cards/[id].js` | promos API; delete `admin/promos.js`, `admin/site-config.js` | 13 |
| `test/helpers/booking.js` | `bookingEnv`, `bookingBody`, `fixedClock` | 8 |
| `test/helpers/v2Price.js` | v2 calculator transcribed as the oracle | 3 |
| `scripts/smoke-booking.mjs`, `.dev.vars.example`, `README.md` | local smoke and docs | 14 |

Also deleted in Task 9: `functions/api/bookings/create.js` and `functions/api/public/validate-promo.js` (replaced by `public/bookings.js` and `public/quote.js`).

---

### Task 1: Outbox schema edit and catalog seed

**Files:**
- Modify: `db/migrations/0001_init.sql`
- Create: `scripts/gen-catalog-seed.mjs`, `db/migrations/0002_catalog_seed.sql`, `functions/lib/catalog.js`
- Test: `test/unit/catalogSeed.test.js`; modify `test/unit/schema.test.js`

**Interfaces:**
- Produces:
  - `serializePackage(row) → object` in v2 camelCase: `id, category, bookingType, timeSlot, name, checkInTime, checkOutTime, isOvernightMultiDay, isEvent, defaultRoomTier, allowRoomUpgrade, minPax, maxPax, weekdayRate, weekendRate, excessFeePerHead, allowExtraMattress, gasFeeOption, maxExtendedHours, extendedHourRate, isActive, sortOrder`, then `...JSON.parse(display_json)` spread **last**.
  - `PACKAGE_DISPLAY_KEYS`: `['bookingType','subGroup','shortName','timeLabel','duration','checkInTime','checkOutTime','paxLabel','badge','includedRooms','description','gasIncluded']`.
  - `buildCatalogSeedSql() → string`.
  - Seeded `site_config` keys, all `is_public = 1`: `banner, payment_accounts, room_tiers, room_upgrade_rate, rooms, faqs, holidays, promo_system_enabled`.

- [ ] **Step 1: Write the failing tests.**
  - `test/unit/catalogSeed.test.js`:
    - `committed 0002 equals buildCatalogSeedSql()`. Reads the file and compares it to the function output (drift guard).
    - `every v2 package round-trips through the DB`. Using `createTestDb()` (which now applies 0002):
      - For each `PACKAGES_DATA` entry `p` and each key `k` of `p` except `icon`, `assert.deepEqual(serializePackage(row)[k], p[k])`.
      - There are 9 rows, all `is_active = 1`.
      - Stored `check_in_time`/`check_out_time` are 24-hour `HH:MM`: day-tour `08:00`/`17:00`, night-tour `20:00`/`05:00`, overnight `14:00`/`12:00`, events `09:00`/`17:00`.
    - `site_config seeds match v2`:
      - `JSON.parse(config_json)` deep-equals the source for `banner`, `payment_accounts`, `room_tiers`, `rooms`, `faqs` (with every `icon` key removed).
      - `room_upgrade_rate = 1000`, `holidays = {}`, `promo_system_enabled = true`.
    - `promo seeds`: `promo_codes` equal `DEFAULT_PROMO_CODES` on `code, discount_type, discount_value, min_spend, applicable_category, valid_until, max_uses`. `promos_tab` has 2 rows matching `DEFAULT_PROMOS_TAB` on `title, badge_label, promo_code, target_package_id, valid_until`.
  - `schema.test.js`: `email_outbox has no html column and subject is nullable`. Uses `PRAGMA table_info(email_outbox)`.
- [ ] **Step 2: Run** `npm test`. Expected: the new tests FAIL (no 0002, `catalog.js` missing).
- [ ] **Step 3: Implement.**
  - **0001:** remove `html TEXT,` and change `subject TEXT NOT NULL` to `subject TEXT`.
  - **`gen-catalog-seed.mjs`:**
    - Import `PACKAGES_DATA`, `ROOM_TIERS`, `ROOMS_DATA`, `ROOM_UPGRADE_RATE_PER_TIER` from `src/data/bookingData.js`, and `DEFAULT_ANNOUNCEMENT_BANNER`, `DEFAULT_PAYMENT_ACCOUNTS`, `FAQS_DATA`, `DEFAULT_PROMOS_TAB`, `DEFAULT_PROMO_CODES` from `src/data/siteContent.js`.
    - Strip `icon` keys recursively.
    - Map v2 fields to columns: `gasFeeOption → gas_fee`; `isEvent`/`isOvernightMultiDay` are derived, not stored. Event packages get `default_room_tier NULL, allow_room_upgrade 0, allow_extra_mattress 0`.
    - Convert `'8:00 AM'`-style labels to 24-hour times. `'5:00 AM (Next Day)'` → `05:00`; `'12:00 NN'` → `12:00`.
    - Put the `PACKAGE_DISPLAY_KEYS` values into `display_json`.
    - Emit `INSERT` statements with SQL-escaped literals, in a stable order, with a header comment "generated by scripts/gen-catalog-seed.mjs — do not edit".
    - `node scripts/gen-catalog-seed.mjs` writes the file. `buildCatalogSeedSql` is exported for the test, and `main` runs only when the script is invoked directly.
  - **`catalog.js`:** `serializePackage` as specified (booleans from 0/1 ints; `isOvernightMultiDay = time_slot === 'overnight'`; `isEvent = time_slot === 'event'`).
- [ ] **Step 4: Run** `node scripts/gen-catalog-seed.mjs && npm test`. Expected: all PASS (146 + new).
- [ ] **Step 5: Commit**: `feat(db): seed packages, site settings and promos from v2 data; outbox renders at send time`.

### Task 2: Clock, Manila dates, holidays, time blocks

**Files:**
- Create: `functions/lib/clock.js`, `functions/lib/dates.js`, `functions/lib/holidays.js`, `functions/lib/blocks.js`
- Test: `test/unit/dates.test.js`, `test/unit/blocks.test.js`

**Interfaces:**
- `clock.js`: `export const clock = { now: () => new Date() }`.
- `dates.js`:
  - `manilaToday(date = clock.now()) → 'YYYY-MM-DD'`
  - `isDateKey(s) → boolean` (real calendar date)
  - `addDays(key, n) → key` (UTC arithmetic)
  - `dayOfWeek(key) → 0..6` (0 = Sunday)
  - `formatDateLabel(key) → 'Dec 5, 2026'`
  - `formatManilaDateTime(iso) → 'Dec 5, 2026 2:00 PM'`
  - `formatTimeLabel('14:00') → '2:00 PM'`. Also `'12:00' → '12:00 NN'` and `'00:00' → '12:00 AM'`.
- `holidays.js`: `BUILTIN_PH_HOLIDAYS` (an object identical to v2 `DEFAULT_PH_HOLIDAYS`).
- `blocks.js`:
  - `slotKeysFor(timeSlot, checkInDate, nights) → string[]`
  - `takenBlocksMap(rows: {slot_date, block}[]) → { [date]: string[] }`

- [ ] **Step 1: Write the failing tests.**
  - `manilaToday`: `2026-12-04T16:30:00Z` → `'2026-12-05'`; `2026-12-04T15:59:59Z` → `'2026-12-04'`.
  - `isDateKey('2027-02-29') === false`; `addDays('2026-12-31', 1) === '2027-01-01'`; `dayOfWeek('2026-12-04') === 5`.
  - Label formats exactly as in the interface.
  - `BUILTIN_PH_HOLIDAYS` deep-equals `DEFAULT_PH_HOLIDAYS` imported from `src/data/bookingData.js` (drift guard).
  - `slotKeysFor`:
    - `('day','2026-12-05',1)` → `['2026-12-05:AM','2026-12-05:PM']`.
    - `('night',…)` → `['2026-12-05:NT']`.
    - `('event',…)` → AM, PM, NT.
    - `('overnight','2026-12-05',2)` → `['2026-12-05:PM','2026-12-05:NT','2026-12-06:AM','2026-12-06:PM','2026-12-06:NT','2026-12-07:AM']`.
  - **Flow C** (`intersects(a,b)` is a local helper in the test):
    - day + night on the same date are disjoint.
    - overnight D (1 night) intersects a day tour on D+1 and an event on D+1.
    - overnight D does not intersect a night tour on D+1, nor an overnight starting D+1.
    - overnight D intersects a night tour on D.
    - an event intersects day, night and overnight on its date.
  - `takenBlocksMap` groups and sorts blocks in AM, PM, NT order.
- [ ] **Step 2: Run** `node --test test/unit/dates.test.js test/unit/blocks.test.js`. Expected: FAIL (modules missing).
- [ ] **Step 3: Implement** the four modules. Manila = UTC + 8 h applied to the epoch. Date keys use `Date.UTC` only, never local time.
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Commit**: `feat(lib): Manila dates, holidays and time-block mapping`.

### Task 3: Pricing and promo rules

**Files:**
- Create: `functions/lib/promos.js`, `functions/lib/pricing.js`, `test/helpers/v2Price.js`
- Test: `test/unit/pricing.test.js`, `test/unit/promos.test.js`

**Interfaces:**
- Consumes: `dates.js`, `holidays.js` (Task 2); package rows in DB shape and `serializePackage` (Task 1).
- `promos.js`:
  - `normalizePromoCode(s) → string|null` (trim, uppercase; `/^[A-Z0-9_-]{3,32}$/` or null).
  - `checkPromo(promo, { today, category, subtotal, enabled, isEvent }) → { ok: true } | { ok: false, message }`. `promo` is the `promo_codes` row or null. Rules are checked in the order of the messages below.
  - `discountFor(type, value, subtotal) → int`.
- `pricing.js`:
  - `EVENT_DURATIONS = { 6: ['09:00','15:00'], 8: ['09:00','17:00'], 12: ['08:00','20:00'] }`.
  - `MAX_OVERNIGHT_NIGHTS = 2`, `MAX_EXTRA_HEADS = 60`, `MAX_MATTRESSES = 60`.
  - `matchOvernightPackage(packages, guestCount) → row`.
  - `priceBooking(input) → quote`, where `input = { pkg, packages, tiers, upgradeRate, holidays, today, checkInDate, nights, guestCount, roomTierLevel, extras: { singleMattresses, doubleMattresses, includeGas, extendedHours, eventDuration }, promo, promoEnabled }`.
    - `packages` = all active packages.
    - `holidays` = merged built-in + custom.
    - `roomTierLevel` is optional; it defaults to the min tier.
    - `extras` fields are optional and default to 0/false/8.
  - `quote = { packageId, category, timeSlot, checkInDate, checkOutDate, checkInTime, checkOutTime, nights, roomTierLevel, roomTierName, minRoomTierLevel, nightly: [{ date, rate, peak, holidayName }], baseAmount, upgradeTiers, upgradeAmount, excessGuests, excessAmount, mattressAmount, gasAmount, extendedAmount, extrasAmount, originalPrice, discountAmount, finalPrice, requiredDeposit, balance, promo: { code, type, value } | null, extras }`.
    - `extrasAmount = excess + mattress + gas + extended`.
    - `originalPrice` = v2's subtotal.
    - `extras` is the normalized input plus `eventDuration` for events.
    - For events `roomTierLevel`/`roomTierName` are null.
- Errors (`ApiError` 422) and their codes:
  - `INVALID_PACKAGE`: inactive, or the package is not in `packages`.
  - `PACKAGE_MISMATCH`: an overnight package that is not `matchOvernightPackage(packages, guests)`.
  - `GUEST_COUNT_OUT_OF_RANGE`: `guests < min_pax` or `> max_pax + 60`.
  - `INVALID_DATES`:
    - nights not 1 for non-overnight, or overnight nights outside 1..2;
    - check-in before `today` or after `today + 548`;
    - not a date key.
  - `ROOM_TIER_NOT_ALLOWED`: below the min tier, above the min when `allow_room_upgrade = 0`, or not in `tiers`.
  - `EXTRAS_NOT_ALLOWED`:
    - mattresses when `allow_extra_mattress = 0`, or outside 0..60;
    - extended hours > `max_extended_hours`;
    - `eventDuration` not in `EVENT_DURATIONS` for events.
  - `PROMO_INVALID`: `message` = `checkPromo`'s message.

- [ ] **Step 1: Write the failing tests.**
  - **`v2Price.js`:**
    - Transcribe `src/App.jsx` lines 256–263 (`minRequiredRoomTier`), 266 (`effectiveRoomTierLevel`) and 479–547 (`priceBreakdown`) verbatim into `v2Price({ pkg /*v2 shape*/, tiers, upgradeRate, customHolidays, dates /*selectedDates*/, guestCount, selectedTier, single, double, gas, extendedHours, appliedPromo, promoSystemEnabled }) → { total, downPayment50, subtotal, promoDiscount, roomUpgradeFee, excessFee, mattressFee, gasFee, extendedFee, baseRate }`.
    - Call v2's real `getDayRateInfo` and `addDaysToKey` from `src/utils/dateUtils.js`.
    - Drop the availability lines (`getDateBookingStatus`, `hasCheckoutMorningClash`).
    - Keep v2's event rule from line 762: events → total and deposit 0.
    - Add a header comment citing the line numbers.
  - **`pricing.test.js` golden test, `matches v2 calculator across the grid`.** Iterate:
    - packages: every `PACKAGES_DATA` entry, using the seeded DB rows, with the `serializePackage` shape for the oracle;
    - check-in dates: `2026-12-03, 2026-12-04, 2026-12-06, 2026-12-07, 2026-12-08, 2026-12-30, 2026-12-31, 2027-01-01, 2027-02-10, 2027-03-24`, with custom holidays `{ '2027-02-10': 'Resort Anniversary' }` and `today = '2026-12-01'`;
    - nights: 1 and 2 for overnight, else 1;
    - guests: `min_pax`, `max_pax`, `max_pax + 5`, kept only where `matchOvernightPackage` agrees for overnight;
    - tiers: every allowed tier from min to 6;
    - extras: `{}` and `{ single 2, double 1, gas true, extended max }` (mattresses only where allowed);
    - promos: none, `RIVERSIDE500` row, `FORTSEARLY10` row (each with `applicable_category 'resort'`), skipping combos where `checkPromo` fails.
    - Assert `finalPrice === total`, `requiredDeposit === downPayment50`, `originalPrice === subtotal` (non-event), `discountAmount === promoDiscount`.
  - **`pricing.test.js` pinned examples** (`today = '2026-12-01'`):
    - `overnight-family`, `2026-12-03`, 2 nights, 8 guests, default tier: `baseAmount 16998` (7999 + 8999), `finalPrice 16998`, `requiredDeposit 8499`, `checkOutDate '2026-12-05'`.
    - Same at tier 5: `upgradeAmount 4000`, `finalPrice 20998`, `requiredDeposit 10499`. With `FORTSEARLY10`: `discountAmount 2100`, `finalPrice 18898`, `requiredDeposit 9449`.
    - `day-tour` on `2026-12-08` (holiday Tuesday), 35 guests: `nightly[0] { rate 5000, peak true, holidayName 'Feast of the Immaculate Conception' }`, `minRoomTierLevel 6`, `excessAmount 750`, `finalPrice 5750`, `requiredDeposit 2875`.
    - `overnight-barkada`, `2026-12-07`, 1 night, 12 guests, single 2, double 1, gas, extended 2: `mattressAmount 500`, `gasAmount 400`, `extendedAmount 1000`, `finalPrice 12899`, `requiredDeposit 6450`.
    - `night-tour` on `2026-12-05`: `checkOutDate '2026-12-06'`, `checkInTime '20:00'`, `checkOutTime '05:00'`.
    - `event-birthday` on `2026-12-05`, 50 guests, `eventDuration 12`: every amount 0, times `08:00`/`20:00`, `roomTierLevel null`.
  - **`pricing.test.js` rejections** (`code` asserted):
    - `overnight-family` with 20 guests → `PACKAGE_MISMATCH`;
    - overnight with 3 nights → `INVALID_DATES`;
    - day tour with nights 2 → `INVALID_DATES`;
    - check-in `2026-11-30` → `INVALID_DATES`;
    - check-in `today + 549` → `INVALID_DATES`;
    - `overnight-barkada` at tier 3 → `ROOM_TIER_NOT_ALLOWED`;
    - `overnight-wholeresort` at a tier above 6 or with an upgrade → `ROOM_TIER_NOT_ALLOWED`;
    - day tour with a mattress → `EXTRAS_NOT_ALLOWED`;
    - extended 3 → `EXTRAS_NOT_ALLOWED`;
    - 91 guests on day tour → `GUEST_COUNT_OUT_OF_RANGE`;
    - inactive package → `INVALID_PACKAGE`.
  - **`promos.test.js`** (exact messages):
    - system off → `'Promo codes are currently turned off.'`
    - null or inactive → `'Invalid or inactive promo code.'`
    - event → `'Promo codes do not apply to event inquiries.'`
    - `today < valid_from` → `'This promo code is not valid yet.'`
    - `today > valid_until` → `'This promo code has expired.'`
    - `applicable_category` not `'all'` and ≠ category → `'This promo code does not apply to this package.'`
    - `max_uses` set and `current_uses >= max_uses` → `'Promo limit reached'`
    - subtotal < `min_spend` → `'Minimum subtotal of ₱7,000 required for RIVERSIDE500.'` (`toLocaleString('en-PH')`)
    - `discountFor('FIXED', 500, 300) === 300`; `discountFor('PERCENT', 10, 20998) === 2100`.
    - `normalizePromoCode(' riverside500 ') === 'RIVERSIDE500'`.
- [ ] **Step 2: Run** `node --test test/unit/pricing.test.js test/unit/promos.test.js`. Expected: FAIL.
- [ ] **Step 3: Implement** `promos.js` and `pricing.js` to the interfaces above. Night *i*'s rate uses date `addDays(checkIn, i)`. The checkout day is never charged.
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Commit**: `feat(lib): server-side pricing and promo rules matching v2's calculator`.

### Task 4: Gatepass codes

**Files:**
- Create: `functions/lib/gatepass.js`
- Modify: `functions/lib/crypto.js` (export `CROCKFORD`)
- Test: `test/unit/gatepass.test.js`

**Interfaces:**
- `newGatepassCode() → 'XXXX-XXXX-XXXX'`. Unbiased: `byte & 31`, the same as `recoveryCode`.
- `normalizeGatepassCode(input) → canonical | null`:
  - case-insensitive;
  - strips everything but letters and digits;
  - maps `O→0`, `I→1`, `L→1`;
  - requires 12 Crockford characters.
- `gatepassHash(canonical) → Promise<hex>` (`sha256Hex`).
- `encryptGatepass(env, canonical) → Promise<base64>`.
- `decryptGatepass(env, enc) → Promise<canonical>`.
- A missing key, or one that does not decode to 32 bytes, throws `ApiError(503, 'CONFIG', 'Gatepass key is not configured')`.

- [ ] **Step 1: Write the failing tests:**
  - format regex `/^[0-9A-HJKMNP-TV-Z]{4}(-[0-9A-HJKMNP-TV-Z]{4}){2}$/`;
  - 200 codes are all distinct;
  - `normalizeGatepassCode('k7qm 3xrp 9dta') === 'K7QM-3XRP-9DTA'`;
  - `normalizeGatepassCode('OIL0-0000-0000') === '0110-0000-0000'`;
  - 11 or 13 characters → null; `'U'` → null;
  - encrypt→decrypt round-trip;
  - two encryptions of the same code differ;
  - decrypt under a different key rejects;
  - missing or 16-byte key → `code 'CONFIG'`.
- [ ] **Step 2: Run** `node --test test/unit/gatepass.test.js`. Expected: FAIL.
- [ ] **Step 3: Implement** with `crypto.subtle.importKey('raw', …, 'AES-GCM')`, a random 12-byte IV, and `btoa`/`atob` for base64.
- [ ] **Step 4: Run** the test command. Expected: PASS. Also run `npm test` (the crypto export must not break Plan 1 tests).
- [ ] **Step 5: Commit**: `feat(lib): gatepass code generation, hashing and encryption`.

### Task 5: Email templates and outbox

**Files:**
- Create: `functions/lib/emailTemplates.js`, `functions/lib/outbox.js`
- Test: `test/unit/emailTemplates.test.js`, `test/unit/outbox.test.js`

**Interfaces:**
- Consumes:
  - `sendNow(env, { to, toName, subject, html })` (throws `ApiError` on failure) from `lib/mailer.js`;
  - `decryptGatepass`, `normalizeGatepassCode` (Task 4);
  - `formatDateLabel`, `formatManilaDateTime`, `formatTimeLabel` (Task 2);
  - `clock` (Task 2).
- `KINDS`:
  - guest: `GUEST_RECEIVED`, `GUEST_INQUIRY`, `GUEST_EXPIRED`, `GUEST_TRACKER_LINK`
  - owner: `OWNER_NEW_BOOKING`, `OWNER_EXPIRED`
  - Owner kinds start with `OWNER_`.
- `escapeHtml(s)` escapes `& < > " '`.
- `renderEmail(kind, row, { siteUrl, gatepassCode }) → { subject, html }`.
  - `row` = a booking row joined with `package_name` and `payment_accounts_json`. `gatepassCode` = canonical or null.
  - Subjects:
    - `GUEST_RECEIVED`: `Booking received – not yet confirmed [FORTS-123456]`
    - `GUEST_INQUIRY`: `Event inquiry received [FORTS-123456]`
    - `GUEST_EXPIRED`: `Your booking hold has expired [FORTS-123456]`
    - `GUEST_TRACKER_LINK`: `Your booking link [FORTS-123456]`
    - `OWNER_NEW_BOOKING`: `New booking FORTS-123456 – {package_name}` (event: `New event inquiry …`)
    - `OWNER_EXPIRED`: `Expired: FORTS-123456`
  - Every email includes the reference, package name, dates and times as labels, and guest count.
  - `GUEST_RECEIVED` adds: "not yet confirmed", required deposit, expiry as a Manila time, GCash/BDO details from `payment_accounts_json`, and, when `gatepassCode` is set, the code in large text plus the link `${siteUrl}/track?code=${code without hyphens}`.
  - Owner emails add guest phone/email and the price lines, plus a `${siteUrl}/portal` link.
  - Styling is adapted from `lib/emailService.js` (colours `#0B3553`/`#E6DBC8`).
- `enqueueStmt(db, { kind, recipient: 'guest' | 'owner', ownerEmail, whereSql, params, now, dedupeSuffix = '' }) → stmt`. The statement:

  ```sql
  INSERT OR IGNORE INTO email_outbox (dedupe_key, kind, booking_id, to_email, to_name, created_at, next_attempt_at)
  SELECT 'booking:' || b.id || ':' || ?kind || ?suffix, ?kind, b.id, <guest: b.guest_email | owner: ?ownerEmail>, <guest: b.guest_name | owner: 'The Forts Riverside'>, ?now, ?now
  FROM bookings b WHERE (<whereSql>) <guest: AND b.guest_email IS NOT NULL>
  ```

  It returns `null` for `recipient: 'owner'` when `ownerEmail` is falsy; callers filter nulls.
- `deliverDue(env, { bookingId = null, limit = 15 }) → Promise<{ sent, failed }>`. It uses `2 + claimed` statements:
  1. **Claim** with `.all()`:

     ```sql
     UPDATE email_outbox SET attempts = attempts + 1, next_attempt_at = ?lease
     WHERE id IN (SELECT id FROM email_outbox
       WHERE status IN ('PENDING','FAILED') AND next_attempt_at <= ?now [AND booking_id = ?bid]
         AND (SELECT COUNT(*) FROM email_outbox WHERE status = 'SENT' AND sent_at >= ?utcDayStart)
             < CASE WHEN kind LIKE 'OWNER\_%' ESCAPE '\' THEN 240 ELSE 270 END
       ORDER BY (kind LIKE 'OWNER\_%' ESCAPE '\'), id LIMIT ?limit)
     RETURNING id, attempts
     ```

     `lease` = now + 10 min, so a crashed run retries later and a concurrent run skips these rows.
  2. **Details** for the claimed ids (`json_each`): outbox columns, `b.*`, `p.name AS package_name`, and `(SELECT config_json FROM site_config WHERE config_key = 'payment_accounts') AS payment_accounts_json`.
  3. **Send and record.** For each row, decrypt the gatepass if `gatepass_enc` is set, render, and `sendNow`. A decrypt or render error counts as a failure with `last_error 'RENDER_FAILED'`. Then run one batch of result updates:
     - success: `status 'SENT', sent_at, subject, last_error NULL`;
     - failure: `status = CASE WHEN attempts >= 6 THEN 'DEAD' ELSE 'FAILED' END`, `next_attempt_at = now + 2^(attempts-1) h`, `last_error` = error code or `'RENDER_FAILED'` (never the content), and `subject` when rendered.
  - `siteUrl` = `env.PUBLIC_SITE_URL` (no trailing slash).

- [ ] **Step 1: Write the failing tests.**
  - **Templates:**
    - guest name `<script>alert(1)</script>` and remarks `<a href="x">` appear only escaped in every kind;
    - `internal_notes 'SECRET-NOTE'` never appears in any kind;
    - `GUEST_RECEIVED` with a code contains `K7QM-3XRP-9DTA` and `https://theforts.pages.dev/track?code=K7QM3XRP9DTA`, and the deposit as `₱8,499`;
    - without a code there is no `/track` link;
    - the subjects are exact.
  - **Outbox**, on a `createTestDb()` with a seeded booking helper defined in the test:
    - `enqueue is idempotent`: running a guest and owner enqueue twice gives 2 rows.
    - `guest row skipped without email`; `owner row skipped without OWNER_EMAIL`.
    - `deliverDue sends and marks SENT`: Brevo is stubbed with `stubFetch` to return 201; 2 fetch calls to `api.brevo.com`; rows are SENT with subject set; statements counted = 4.
    - `failure schedules backoff`: Brevo returns 500 → FAILED, `attempts 1`, `next_attempt_at = now + 1h`. Five more failed runs, with `clock.now` advanced past each `next_attempt_at`, end in DEAD after attempt 6.
    - `concurrent deliverDue sends each row once`: `Promise.all` of two calls → Brevo is called exactly once per row.
    - `daily caps`: with 270 SENT rows `sent_at` today, a PENDING guest row is not claimed. With 240, a PENDING owner row is not claimed but a guest row is.
    - `render failure is recorded`: a corrupt `gatepass_enc` → FAILED, `last_error 'RENDER_FAILED'`, and no fetch.
- [ ] **Step 2: Run** `node --test test/unit/emailTemplates.test.js test/unit/outbox.test.js`. Expected: FAIL.
- [ ] **Step 3: Implement** both modules to the interfaces above.
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Commit**: `feat(lib): email outbox with send-time rendering, backoff and daily caps`.

### Task 6: Expiry

**Files:**
- Create: `functions/lib/expiry.js`
- Test: `test/unit/expiry.test.js`

**Interfaces:**
- Consumes: `enqueueStmt` (Task 5).
- `expireStmts(db, { now, ownerEmail, slotKeys = null }) → stmt[]`. It returns 5 statements in this order (4 without `ownerEmail`). With `due` = `b.status = 'PENDING' AND b.expires_at IS NOT NULL AND b.expires_at <= ?now`, plus, when `slotKeys` is given, `AND b.id IN (SELECT booking_id FROM booking_slots WHERE slot_date || ':' || block IN (SELECT value FROM json_each(?slotKeysJson)))`:
  1. **Log:** `INSERT INTO activity_log (booking_id, entity_type, entity_id, action, actor_user_id, actor_label, details_json, ip, created_at) SELECT b.id, 'booking', CAST(b.id AS TEXT), 'BOOKING_EXPIRED', NULL, 'system', json_object('expiresAt', b.expires_at), NULL, ?now FROM bookings b WHERE <due>`
  2. `enqueueStmt(GUEST_EXPIRED, guest, whereSql: due)`
  3. `enqueueStmt(OWNER_EXPIRED, owner, …)` when `ownerEmail` is set
  4. `UPDATE bookings AS b SET status = 'EXPIRED', updated_at = ?now, gatepass_hash = NULL, gatepass_enc = NULL WHERE <due>`
  5. `DELETE FROM booking_slots WHERE booking_id IN (SELECT id FROM bookings WHERE status IN ('EXPIRED','CANCELLED'))`
- These are statements, not a runner; callers put them in their own batch (create in Task 9, cron in Task 11).

- [ ] **Step 1: Write the failing tests** (seed bookings and slots directly with SQL in the test):
  - `expires an overdue hold once`: run `db.batch(expireStmts(...))` twice. Result: status EXPIRED, gatepass columns NULL, slots gone, exactly 1 `BOOKING_EXPIRED` log, and 2 outbox rows (guest and owner).
  - `leaves others alone`: a not-yet-due PENDING, a CONFIRMED booking with a past `expires_at`, and an event with `expires_at` NULL are all unchanged and keep their slots.
  - `slot filter`: two overdue holds on different dates with `slotKeys` for one → only that one expires.
  - `statement count`: 5 with an owner email, 4 without.
- [ ] **Step 2: Run** `node --test test/unit/expiry.test.js`. Expected: FAIL.
- [ ] **Step 3: Implement** `expireStmts` with exactly the SQL above.
- [ ] **Step 4: Run** the test. Expected: PASS.
- [ ] **Step 5: Commit**: `feat(lib): idempotent set-based expiry of unpaid holds`.

### Task 7: Public bootstrap and availability

**Files:**
- Rewrite: `functions/api/public/bootstrap.js`
- Create: `functions/api/public/availability.js`
- Modify: `functions/lib/catalog.js`
- Test: `test/api/publicCatalog.test.js`

**Interfaces:**
- `loadCatalog(db, { from, to, now }) → { siteConfig, packages, promosTab, promoSystemEnabled, takenBlocks }`. One `db.batch` of 4 SELECTs:
  - `site_config WHERE is_public = 1`;
  - `packages WHERE is_active = 1 ORDER BY sort_order, id`;
  - `promos_tab WHERE is_active = 1 ORDER BY sort_order, id DESC`;
  - `booking_slots s JOIN bookings b ON b.id = s.booking_id WHERE s.slot_date BETWEEN ? AND ? AND b.status IN ('PENDING','CONFIRMED') AND NOT (b.status = 'PENDING' AND b.expires_at IS NOT NULL AND b.expires_at <= ?now)`.
- `GET /api/public/bootstrap` → `200 { siteConfig: { ...publicKeys, packages: serializePackage[] }, promosTab, promoSystemEnabled, takenBlocks }`.
  - `takenBlocks` covers `manilaToday` to `+548` days.
  - `promosTab` rows expose only `id, title, badge_label, description, promo_code, target_package_id, valid_until, sort_order`.
  - `promoSystemEnabled` is `siteConfig.promo_system_enabled !== false`.
- `GET /api/public/availability?from=YYYY-MM-DD&to=YYYY-MM-DD` → `200 { takenBlocks }`. It is 422 `VALIDATION` if either date is invalid, `to < from`, or the span is > 548 days. It uses a 1-statement query: the 4th SELECT alone.

- [ ] **Step 1: Write the failing tests** (via `call()` from `test/helpers/api.js`, method GET; set `clock.now` to a fixed instant):
  - bootstrap shape:
    - 9 packages, each with `serializePackage` keys;
    - `siteConfig.room_upgrade_rate === 1000`;
    - `promosTab.length === 2`;
    - `promoSystemEnabled === true`;
    - a non-public `site_config` key inserted by the test is absent.
  - Deactivating a package removes it.
  - `takenBlocks` includes a CONFIRMED and a live PENDING booking's blocks. It excludes an overdue PENDING, a CANCELLED and an EXPIRED booking, and dates before today.
  - The body JSON contains no `FORTS-` and no guest name.
  - Bootstrap statement count = 4.
  - Availability validation returns 422 in all three cases.
  - Neither endpoint queries `sessions` when no cookie is sent: `counter.sql` has no `sessions`.
- [ ] **Step 2: Run** `node --test test/api/publicCatalog.test.js`. Expected: FAIL.
- [ ] **Step 3: Implement** to the interfaces above. Replace the legacy bootstrap completely (it queried old columns and leaked `err.message`).
- [ ] **Step 4: Run** the test. Expected: PASS.
- [ ] **Step 5: Commit**: `feat(api): public bootstrap and availability from packages and time blocks`.

### Task 8: Quote endpoint

**Files:**
- Create: `functions/api/public/quote.js`, `test/helpers/booking.js`
- Modify: `functions/lib/catalog.js`
- Delete: `functions/api/public/validate-promo.js`
- Test: `test/api/quote.test.js`

**Interfaces:**
- `loadPricingContext(db, { packageId, promoCode }) → { pkg, packages, tiers, upgradeRate, holidays /*merged with BUILTIN*/, promoEnabled, promo }`. One `db.batch` of 3 SELECTs:
  - all active packages (`pkg` = the requested one, or the inactive row fetched in the same SELECT via `OR id = ?`);
  - `site_config` keys `room_tiers, room_upgrade_rate, holidays, promo_system_enabled`;
  - `promo_codes WHERE code = ?`, skipped by binding NULL when there is no code.
- `parseBookingInput(body) → normalized` (exported from `quote.js` for reuse by Task 9; validate with `v` from `lib/validate.js`):
  - `packageId` string ≤ 40;
  - `checkInDate` date key;
  - `nights` int 1..2 (default 1);
  - `guestCount` int 1..200;
  - `roomTierLevel` int 1..20 (optional);
  - `extras` object (optional) with ints and a boolean as in Task 3;
  - `promoCode` (optional, via `normalizePromoCode`; an invalid format → 422 `PROMO_INVALID` `'Invalid or inactive promo code.'`).
  - Unknown body keys are ignored. Price fields sent by the client are never read.
- `POST /api/public/quote` → `200 { quote, available }`.
  - `available` = no taken (live) block among `slotKeysFor(...)`: one more SELECT, using the same exclusion rules as Task 7's taken-blocks query.
  - Budget: 4 statements.
- `test/helpers/booking.js`:
  - `bookingEnv(db, extra)` = `makeEnv(db, { GATEPASS_KEY: <fixed 32-byte base64>, TURNSTILE_SECRET_KEY: 'test-secret', OWNER_EMAIL: 'owner@example.com', PUBLIC_SITE_URL: 'https://theforts.pages.dev', ...extra })`;
  - `bookingBody(overrides)` = a valid overnight-family body for 8 guests on `2026-12-10` with guest details and `turnstileToken: 'tok'`;
  - `fixedClock(iso)` sets `clock.now` and returns a restore function.

- [ ] **Step 1: Write the failing tests** (clock fixed at `2026-12-04T02:00:00Z`):
  - The quote for `bookingBody()` equals `priceBooking` for the same input. Sending `finalPrice: 1` changes nothing. `available === true`.
  - After a CONFIRMED booking's slots are inserted for `2026-12-10:PM`, `available === false`.
  - Errors:
    - promo `RIVERSIDE500` on a weekday day tour → 422 `PROMO_INVALID` with the min-spend message;
    - unknown package → 422 `INVALID_PACKAGE`;
    - `checkInDate '2026-12-03'` → 422 `INVALID_DATES`.
  - **Manila midnight:** with the clock at `2026-12-04T16:30:00Z`, `checkInDate '2026-12-05'` is accepted.
  - Statement count = 4.
  - Missing `X-Forts-Request` → 403 `CSRF_FAILED` (public POSTs keep CSRF).
- [ ] **Step 2: Run** `node --test test/api/quote.test.js`. Expected: FAIL.
- [ ] **Step 3: Implement**, and delete `validate-promo.js` (it was a copy of the legacy bootstrap).
- [ ] **Step 4: Run** `npm test`. Expected: PASS.
- [ ] **Step 5: Commit**: `feat(api): server-side quote replaces validate-promo`.

### Task 9: Public booking create

**Files:**
- Create: `functions/api/public/bookings.js`, `functions/lib/bookings.js`, `functions/lib/turnstile.js`, `functions/lib/phone.js`
- Modify: `functions/lib/rateLimit.js`, `functions/lib/telegramService.js`, `test/helpers/ctx.js`, `test/helpers/api.js`, `test/unit/rateLimit.test.js`, `test/unit/telegram.test.js`
- Delete: `functions/api/bookings/create.js`
- Test: `test/api/publicBookings.test.js`, `test/unit/phone.test.js`

**Interfaces:**
- `hit(db, bucket, windowSeconds, limit)` keeps its signature and return value. It becomes one statement:

  ```sql
  INSERT … ON CONFLICT(bucket, window_start) DO UPDATE SET count = count + 1 RETURNING count
  ```

  (via `.first('count')`).
- `normalizePhone(s) → '09XXXXXXXXX' | null`:
  - strip everything except digits;
  - `63` + 10 digits → `0` + 10 digits;
  - the result must match `/^09\d{9}$/`.
- `verifyTurnstile(env, token, ip) → Promise<void>`:
  - POSTs form data `secret, response, remoteip` to `https://challenges.cloudflare.com/turnstile/v0/siteverify` with `AbortSignal.timeout(5000)`;
  - `success !== true`, a network error or a timeout → `ApiError(403, 'BOT_CHECK_FAILED', 'Please complete the security check and try again')`;
  - no `TURNSTILE_SECRET_KEY`: if `ENVIRONMENT === 'local'`, return (log once); else `ApiError(503, 'CONFIG', 'Bot check is not configured')`.
- `bookings.js`:
  - `export const refs = { next: () => 'FORTS-' + <6 digits from crypto.getRandomValues, 100000–999999> }`.
  - `constraintOf(err) → 'slot' | 'reference' | 'idempotency' | null`, matched on the message substrings `booking_slots.`, `bookings.reference`, `bookings.idempotency_key`.
  - `createBookingStmts(db, { booking, slotKeys, now, ownerEmail, actor = null, ip = null }) → stmt[]`:
    - `...expireStmts(db, { now, ownerEmail, slotKeys })`;
    - `INSERT INTO bookings (...)` with every priced column from the quote;
    - `INSERT INTO booking_slots (slot_date, block, booking_id) SELECT substr(value,1,10), substr(value,12), (SELECT id FROM bookings WHERE reference = ?) FROM json_each(?)`;
    - the log row as a direct `INSERT INTO activity_log (...) SELECT b.id, 'booking', CAST(b.id AS TEXT), 'BOOKING_CREATED', ?actorId, ?actorLabel, ?details, ?ip, ?now FROM bookings b WHERE b.reference = ?`, with details `{ source, status, finalPrice }`. `logStmt` can't be used here, because it binds `booking_id` as a value and the id doesn't exist until the insert;
    - guest enqueue (`GUEST_INQUIRY` for events, else `GUEST_RECEIVED`) and owner enqueue (`OWNER_NEW_BOOKING`), both `whereSql: 'b.reference = ?'`.
- `POST /api/public/bookings`:
  - **Input:** `parseBookingInput` (Task 8) plus `guestName` (2–100), `guestEmail` (`v.email`, required), `guestPhone` (`normalizePhone`, else 422 `VALIDATION` field `guestPhone`), `remarks` (optional, ≤ 1000), `turnstileToken` (string ≤ 2048). Optional header `Idempotency-Key` matching `/^[A-Za-z0-9_-]{8,100}$/` (else 422).
  - **Order:**
    1. parse;
    2. `hit(db, 'pub-book:' + ip, 3600, 5)` → 429 `RATE_LIMITED`;
    3. `verifyTurnstile`;
    4. `loadPricingContext` and `priceBooking`;
    5. new gatepass code, its hash and `gatepass_enc`;
    6. one batch of `createBookingStmts`.
  - **Booking row:**
    - `status 'PENDING'`, `source 'WEBSITE'`, `payment_status 'UNPAID'`, `amount_paid 0`;
    - `expires_at` = now + 24 h for resort, NULL for events;
    - `extras_json` = `quote.extras` plus the computed fees;
    - `guest_email` stored lowercase;
    - `customer_remarks` = `remarks`;
    - `gatepass_issued_at` = now;
    - `created_at` = `updated_at` = now.
  - **Batch errors:**
    - `slot` → 409 `SLOT_TAKEN` (`'Those dates were just booked. Please choose another date.'`);
    - `reference` → retry once with a new reference and code;
    - `idempotency` → SELECT the existing booking by key and return the replay response.
  - **Success:**
    - `201 { reference, status, trackerUrl, gatepassCode, finalPrice, requiredDeposit, expiresAt }`, where `trackerUrl` = `${PUBLIC_SITE_URL || request origin}/track?code=<12 chars>`;
    - a replay returns `200` with the same body, the code decrypted from `gatepass_enc`;
    - then `context.waitUntil(deliverDue(env, { bookingId, limit: 5 }).catch(() => {}))`;
    - and, when configured, `context.waitUntil(sendTelegramOwnerAlert(env, { reference, guest_name, package_name, check_in_date }, 'New booking'))`.
  - **Budget:** ≤ 20 statements on the normal path.
- **Test helper changes:**
  - `runChain` collects `waitUntil` promises and returns `{ res, context, settle }`, where `settle = () => Promise.all(promises)`.
  - `callWithTasks(handler, opts) → { res, settle }` in `api.js`.
  - `call()` keeps its behaviour.

- [ ] **Step 1: Write the failing tests** (clock fixed; `stubFetch` routes Turnstile → `{ success: true }`, Brevo → 201, Telegram → 200):
  - `creates a pending booking`:
    - 201 with reference matching `/^FORTS-\d{6}$/` and a `trackerUrl` that contains the code without hyphens;
    - `expiresAt = now + 24h`;
    - the DB row's price columns equal the quote's, and `gatepass_hash` equals the hash of `gatepassCode`;
    - 6 slots for 2 nights;
    - one `BOOKING_CREATED` log;
    - after `settle()`: 2 outbox rows SENT and 2 Brevo calls (guest and owner);
    - the statement count ≤ 20.
  - `event inquiry`: `event-birthday` with 50 guests → `finalPrice 0`, `expiresAt null`, guest kind `GUEST_INQUIRY`, 3 slots.
  - `client price fields are ignored`.
  - `20 parallel creates → exactly one 201`: `Promise.all` of 20 requests with different IPs and the same blocks; the rest are 409 `SLOT_TAKEN`; 1 booking row.
  - `lazy expiry frees an overdue hold`:
    - seed a PENDING booking with `expires_at` in the past holding `2026-12-10:PM`;
    - the create succeeds;
    - the old booking is EXPIRED with its `GUEST_EXPIRED` row queued.
  - `idempotent retry`: the same `Idempotency-Key` twice → the second is 200 with the same `reference` and `gatepassCode`; 1 booking; 2 outbox rows total.
  - `Brevo down still books`: Brevo returns 500 → 201, and the outbox rows are FAILED with `attempts 1`.
  - `Turnstile`:
    - `{ success: false }` → 403 `BOT_CHECK_FAILED` and no booking row;
    - no secret with `ENVIRONMENT 'test'` → 503 `CONFIG`;
    - no secret with `ENVIRONMENT 'local'` → 201.
  - `rate limit`: the 6th request from one IP within the hour → 429 `RATE_LIMITED`.
  - `validation`: bad email → 422; phone `'0917 123 4567'` stored as `'09171234567'`; `'+63 917 123 4567'` → `'09171234567'`; `'12345'` → 422.
  - `reference collision retries`: `refs.next` returns a taken reference once, then a fresh one → 201.
  - `phone.test.js` covers the normalisation cases. Update `rateLimit.test.js` to assert `hit` uses 1 statement, and `telegram.test.js` for the `reference` field.
- [ ] **Step 2: Run** `node --test test/api/publicBookings.test.js test/unit/phone.test.js test/unit/rateLimit.test.js test/unit/telegram.test.js`. Expected: FAIL.
- [ ] **Step 3: Implement** to the interfaces above. Delete the legacy `functions/api/bookings/create.js` (its PayMongo block was already removed; it targets the old schema).
- [ ] **Step 4: Run** `npm test && npm run build:functions`. Expected: all PASS; the functions build succeeds.
- [ ] **Step 5: Commit**: `feat(api): public booking create with lazy expiry, idempotency, Turnstile and outbox`.

### Task 10: Guest tracker, lookup and chat limit

**Files:**
- Create: `functions/api/public/track/index.js`, `functions/api/public/track/lookup.js`
- Modify: `functions/api/public/chat.js` (§10: "unchanged, plus a limit of 30 per IP per hour")
- Delete: `functions/api/public/track.js`
- Test: `test/api/track.test.js`, `test/api/chat.test.js`

**Interfaces:**
- `GET /api/public/track?code=…`:
  - `normalizeGatepassCode`, then SELECT by `gatepass_hash` joined with the package name. Invalid or unknown → 404 `NOT_FOUND` `'Booking not found'`.
  - Returns `200 { reference, status, packageName, category, timeSlot, checkInDate, checkOutDate, checkInTime, checkOutTime, nights, guestName, guestCount, roomTierName, breakdown: { baseAmount, upgradeAmount, extrasAmount, originalPrice, discountAmount, finalPrice, requiredDeposit }, promoCode, amountPaid, balance, paymentStatus, expiresAt, gatepassCode }`.
  - `status` is reported as `'EXPIRED'` when PENDING and past `expires_at`.
  - `balance = finalPrice + onsite_addons_total − amount_paid`.
  - `gatepassCode` is the formatted canonical code.
  - Never returns `internal_notes`, `idempotency_key`, `gatepass_*`, `guest_email` or `guest_phone`.
  - Budget: 1 statement plus middleware.
- `POST /api/public/track/lookup { reference, phone }`:
  1. `hit('pub-lookup:' + ip, 3600, 10)` → 429.
  2. The response is always `200 { message: "If the details match, we've emailed your link." }`.
  3. On a match (reference uppercase and trimmed, `normalizePhone(phone) = guest_phone`, `guest_email` NOT NULL, `gatepass_enc` NOT NULL, status PENDING or CONFIRMED), run one batch: `enqueueStmt(GUEST_TRACKER_LINK, guest, whereSql: 'b.id = ?', dedupeSuffix: ':' + now.toISOString().slice(0, 13))` plus `logStmt` action `TRACKER_LINK_REQUESTED`.
  4. Then `waitUntil(deliverDue(env, { bookingId, limit: 1 }))`.
- `POST /api/public/chat`:
  - First `hit('pub-chat:' + ip, 3600, 30)` → 429 `RATE_LIMITED`.
  - The 500 and 502 branches return the fixed message `'AI error'` instead of `err.message` or Gemini's error text (Plan 1 deferred M7).
  - Everything else, including the `{ status, reply }` response shape the v2 UI reads, stays unchanged.

- [ ] **Step 1: Write the failing tests:**
  - **Chat** (`chat.test.js`, Gemini stubbed with `stubFetch`): the 31st request from one IP within the hour → 429. Gemini returning `{ error: { message: 'key leaked?' } }` → 502 with a body that does not contain `'key leaked?'`.
  - GET with the formatted code, the compact lowercase code, and `O`/`0` confusion all return the same booking. Asserting `Object.keys` of the body equals the documented list (so no extra fields can leak).
  - An overdue PENDING booking reports `'EXPIRED'`. Unknown → 404; empty → 404.
  - Lookup:
    - a match sends 1 Brevo email containing the tracker URL, and the body equals the generic message;
    - a wrong phone gives the same body and no outbox row;
    - a second match in the same hour adds no outbox row;
    - a booking without email gives the same body and no row;
    - the 11th request per IP per hour → 429.
- [ ] **Step 2: Run** `node --test test/api/track.test.js test/api/chat.test.js`. Expected: FAIL.
- [ ] **Step 3: Implement**, and delete the legacy `track.js`.
- [ ] **Step 4: Run** `npm test && npm run build:functions`. Expected: PASS.
- [ ] **Step 5: Commit**: `feat(api): guest tracker by gatepass code, emailed-link lookup, chat rate limit`.

### Task 11: Cron Worker

**Files:**
- Create: `workers/cron/index.js`, `workers/cron/wrangler.toml`
- Delete: `workers/cron-auto-updater.js`
- Test: `test/unit/cron.test.js`

**Interfaces:**
- `runCron(env) → Promise<{ expired, sent, failed }>`. Steps:
  1. `db.batch(expireStmts(db, { now, ownerEmail: env.OWNER_EMAIL }))`; `expired` = changes of the UPDATE statement.
  2. `deliverDue(env, { limit: 15 })`.
  3. One purge batch:
     - `DELETE FROM rate_limits WHERE window_start < ?(epochSeconds − 7200)`
     - `DELETE FROM sessions WHERE expires_at < ?(now − 7 d)`
     - `DELETE FROM auth_challenges WHERE expires_at < ?(now − 1 d)`
     - `DELETE FROM auth_events WHERE created_at < ?(now − 180 d)`
- `export default { scheduled(event, env, ctx) { ctx.waitUntil(runCron(env)); } }`.
- `wrangler.toml`:
  - `name = "theforts-cron"`, `main = "index.js"`, `compatibility_date = "2026-01-01"`, `[triggers] crons = ["0 * * * *"]`;
  - D1 binding `DB` → `theforts-db` with `database_id = "REPLACE_WITH_YOUR_D1_DATABASE_ID"`;
  - `[env.preview]` with its own D1 binding → `theforts-db-preview` with `database_id = "REPLACE_IN_TASK_15"`.
  - Secrets: `BREVO_API_KEY`, `GATEPASS_KEY`. Vars: `SENDER_EMAIL`, `SENDER_NAME`, `OWNER_EMAIL`, `PUBLIC_SITE_URL`. List them in a comment; no values.

- [ ] **Step 1: Write the failing tests:**
  - `runCron expires, emails and purges`:
    - seed 1 overdue hold, 1 old `rate_limits` row, 1 long-expired session and 1 old `auth_events` row;
    - after `runCron`: the hold is EXPIRED, 2 Brevo calls, and the purged rows are gone. Fresh rows remain (a current session, a recent `auth_event`, a current rate-limit window).
  - `second run does nothing new`: no extra log or outbox rows, and no Brevo calls.
  - `budget`: with 20 PENDING outbox rows and 3 overdue holds, statements ≤ 45 and at most 15 sends.
  - `scheduled hands runCron to waitUntil`: call `default.scheduled({}, env, ctx)` with a ctx that captures the promise, then await it.
- [ ] **Step 2: Run** `node --test test/unit/cron.test.js`. Expected: FAIL.
- [ ] **Step 3: Implement**, and delete the legacy cron file. It targeted old statuses and columns, and was the only importer of `emailService.js` besides `admin/bookings.js`.
- [ ] **Step 4: Run** `npm test && npx wrangler deploy --dry-run -c workers/cron/wrangler.toml --outdir .wrangler/cron-check`. Expected: PASS, and the dry-run bundles without errors. **Dry-run only; no deploy.**
- [ ] **Step 5: Commit**: `feat(cron): hourly worker for expiry, email retries and purges`.

### Task 12: Website Builder API (packages and settings)

**Files:**
- Create: `functions/api/packages.js`, `functions/api/settings.js`
- Delete: `functions/api/admin/site-config.js`
- Test: `test/api/catalogAdmin.test.js`

**Interfaces:**
- Both endpoints use `requirePermission(context, 'site.manage')` (Plan 1 `lib/guard.js`).
- `GET /api/packages` → `{ items: serializePackage[] }`, all packages including inactive.
- `PUT /api/packages { packages: [{ id, name?, weekdayRate?, weekendRate?, excessFeePerHead?, minPax?, maxPax?, extendedHourRate?, maxExtendedHours?, gasFee?, isActive?, sortOrder?, display? }] }`. At most 20 entries.
  - **Validation:**
    - numbers are ints 0..1,000,000; pax is 1..500;
    - after the merge, `minPax ≤ maxPax`;
    - `name` is 1–120 characters;
    - `display` keys must be in `PACKAGE_DISPLAY_KEYS`, with string values ≤ 500 (or a boolean for `gasIncluded`).
  - **Errors:** an unknown id → 422 `UNKNOWN_PACKAGE`; any other bad field → 422 `VALIDATION`.
  - **Write:** one batch with an `UPDATE` per changed package, plus `logStmt` `PACKAGE_UPDATED`, `entity_type 'package'`, details `{ before, after }` holding only the changed fields. With no changes there is no write and no log. Returns `{ items }`.
- `GET /api/settings` → `{ items: { [key]: value } }` for all `site_config` keys except `promo_system_enabled`.
- `PUT /api/settings { key, value }`:
  - **Per-key validators:**
    - `room_upgrade_rate`: int 0..100000.
    - `holidays`: an object of `isDateKey` → string 1–80, at most 200 entries.
    - `room_tiers`: an array of 1–10 objects with `tierLevel` ints 1..20 (unique), `maxPax`/`minPax` ints 1..500 (`minPax ≤ maxPax`), `name` string 1–120. Other string fields are kept if they are strings.
    - `banner`, `payment_accounts`: objects of string → string ≤ 500.
    - `rooms`, `faqs`: arrays. The JSON must be ≤ 32 KB.
  - **Errors:**
    - `promo_system_enabled` → 422 `USE_PROMOS_ENDPOINT`;
    - an unknown key → 422 `UNKNOWN_SETTING`.
  - **Write:** an UPSERT with `updated_at` and `logStmt` `SETTING_UPDATED`, `entity_type 'setting'`, `entity_id key`, details `{ before, after }`.

- [ ] **Step 1: Write the failing tests:**
  - no session → 401; a role without `site.manage` → 403; Admin → 200.
  - PUT `day-tour` `weekdayRate 4800` → the next quote (Task 8) uses 4800. The log has `before { weekdayRate 4500 } after { weekdayRate 4800 }`. A second identical PUT → no new log.
  - `minPax 40, maxPax 30` → 422; `display.foo` → 422; id `'nope'` → 422 `UNKNOWN_PACKAGE`.
  - PUT `holidays { '2027-02-10': 'Resort Anniversary' }` → quote nightly `peak true` on that Wednesday.
  - PUT `holidays { '2027-02-30': 'x' }` → 422. Duplicate `tierLevel` → 422. `promo_system_enabled` → 422 `USE_PROMOS_ENDPOINT`.
  - Statement count for each endpoint ≤ 10.
- [ ] **Step 2: Run** `node --test test/api/catalogAdmin.test.js`. Expected: FAIL.
- [ ] **Step 3: Implement**, and delete the legacy `admin/site-config.js`.
- [ ] **Step 4: Run** `npm test && npm run build:functions`. Expected: PASS.
- [ ] **Step 5: Commit**: `feat(api): Website Builder endpoints for packages and site settings`.

### Task 13: Promos and promo cards API

**Files:**
- Create: `functions/api/promos/index.js`, `functions/api/promos/[id].js`, `functions/api/promos/system.js`, `functions/api/promo-cards/index.js`, `functions/api/promo-cards/[id].js`
- Delete: `functions/api/admin/promos.js`
- Test: `test/api/promosAdmin.test.js`

**Interfaces:**
- Permissions: `promos.view` for GET; `promos.manage` for everything else.
- `GET /api/promos` → `{ items: [{ id, code, description, discountType, discountValue, minSpend, applicableCategory, validFrom, validUntil, maxUses, currentUses, isActive, redeemed /*bool: a promo_redemptions row exists*/ }], systemEnabled }`.
- `POST /api/promos` → 201 `{ id }`. Field rules:
  - `code`: `normalizePromoCode`;
  - `discountType`: FIXED or PERCENT;
  - `discountValue`: FIXED 1..1,000,000, PERCENT 1..100;
  - `minSpend`: 0..1,000,000;
  - `applicableCategory`: `all`, `resort` or `events`;
  - `validFrom`/`validUntil`: date keys or null, with from ≤ until;
  - `maxUses`: null or 1..100,000;
  - `isActive`: bool;
  - `description`: ≤ 200.
  - A duplicate code → 409 `PROMO_CODE_TAKEN`.
- `PATCH /api/promos/:id`: the same fields, partial.
  - `maxUses < current_uses` → 422 `VALIDATION`, checked before the UPDATE so the CHECK never surfaces as a 500.
  - The code cannot be changed once `redeemed`: 422 `PROMO_REDEEMED`.
- `DELETE /api/promos/:id`: `redeemed` → 409 `PROMO_REDEEMED` (`'This code has been used. Deactivate it instead.'`).
- `PUT /api/promos/system { enabled }` → UPSERT `site_config promo_system_enabled` (`is_public 1`), plus the log.
- Promo cards:
  - `GET/POST /api/promo-cards`, `PATCH/DELETE /api/promo-cards/:id`.
  - Fields:
    - `title` 1–120;
    - `badgeLabel` 1–40;
    - `description` 1–500;
    - `promoCode` (null, or an existing code; else 422 `UNKNOWN_PROMO`);
    - `targetPackageId` (null, or an existing package; else 422 `UNKNOWN_PACKAGE`);
    - `validUntil` (a date key or null);
    - `isActive`, `sortOrder` (int 0..1000).
- Every write logs with `entity_type` `'promo'` / `'promo_card'`, actions `PROMO_CREATED|PROMO_UPDATED|PROMO_DELETED|PROMO_SYSTEM_TOGGLED|PROMO_CARD_CREATED|PROMO_CARD_UPDATED|PROMO_CARD_DELETED`, with before/after in the same batch.

- [ ] **Step 1: Write the failing tests:**
  - Permission matrix: 401 / 403 for a role with only `promos.view` on writes / 200.
  - Create `SUMMER20` PERCENT 20 → the quote with that code discounts 20%. `'summer20'` duplicate → 409.
  - PERCENT 150 → 422.
  - Seed `current_uses 5`, PATCH `maxUses 3` → 422.
  - Insert a `promo_redemptions` row → DELETE 409 `PROMO_REDEEMED`; PATCH `isActive false` → 200.
  - `PUT /api/promos/system { enabled: false }` → the quote with a code returns `PROMO_INVALID` `'Promo codes are currently turned off.'`, and bootstrap has `promoSystemEnabled false`.
  - Card CRUD round-trip; an unknown package → 422. Bootstrap `promosTab` reflects an `isActive false` card.
  - Statements ≤ 10 for each endpoint.
- [ ] **Step 2: Run** `node --test test/api/promosAdmin.test.js`. Expected: FAIL.
- [ ] **Step 3: Implement**, and delete the legacy `admin/promos.js`.
- [ ] **Step 4: Run** `npm test && npm run build:functions`. Expected: PASS.
- [ ] **Step 5: Commit**: `feat(api): promo codes, promo cards and promo on/off switch`.

### Task 14: Local smoke test and docs

**Files:**
- Create: `scripts/smoke-booking.mjs`
- Modify: `.dev.vars.example`, `README.md`

**Interfaces:**
- **`smoke-booking.mjs`** takes `BASE` (default `http://localhost:8788`) and runs:
  1. `GET /api/public/bootstrap` (9 packages);
  2. `POST /api/public/quote` for an overnight booking 30 days ahead;
  3. `POST /api/public/bookings` with `turnstileToken 'XXXX.DUMMY.TOKEN.XXXX'`;
  4. `GET /api/public/track?code=` from the response (status PENDING);
  5. a second identical create → 409 `SLOT_TAKEN`.
  - It sends `Origin` and `X-Forts-Request: 1`, prints PASS/FAIL per step, and exits non-zero on failure.
  - The booking it creates is left in the local DB and the script says so.
- **`.dev.vars.example`** adds:
  - `OWNER_EMAIL=owner@example.com`
  - `PUBLIC_SITE_URL=http://localhost:8788`
  - `TURNSTILE_SECRET_KEY=1x0000000000000000000000000000000AA` (Cloudflare's documented always-pass test secret)
  - `GATEPASS_KEY=` with a comment: generate with `node -e "console.log(Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64'))"`.
- **`README.md`:** replace the stale `db/schema.sql` / `wrangler.cron.toml` references with a short "v2 backend (local)" section:
  - `npm ci`
  - `npx wrangler d1 migrations apply theforts-db --local`
  - `npm run build`
  - `npx wrangler pages dev dist`
  - `node scripts/smoke-booking.mjs`
  - and the cron dry-run.

- [ ] **Step 1:** Write the script and the docs.
- [ ] **Step 2: Run** locally:
  - `npx wrangler d1 migrations apply theforts-db --local`
  - `npm run build`
  - start `npx wrangler pages dev dist` in the background (`.dev.vars` has `ENVIRONMENT=local` and no `BREVO_API_KEY`, so the mailer only logs emails)
  - `node scripts/smoke-booking.mjs`

  Expected: all steps PASS, and the dev-server log shows the `[mailer:local]` guest and owner emails.
- [ ] **Step 3:** Stop the dev server, then run `npm test` (all PASS) and `npm run lint` (no new errors in `functions/`, `workers/`, `scripts/`).
- [ ] **Step 4: Commit**: `docs: local booking smoke test and v2 backend setup`.

### Task 15: Owner-gated preview environment — STOP before each step

Nothing in this task runs without the user's explicit "yes" in chat **for that step**. Ask with the exact command, what it changes, and that it is free. The user runs any command that takes a secret value themselves, so no secret passes through chat.

1. **Push** `v2-backend` (never `main`) so Cloudflare Pages builds a preview deployment. This is also when commit authorship is settled (Ruling 4).
2. **Create the preview D1:** `npx wrangler d1 create theforts-db-preview`. Put its id in `wrangler.toml` `preview_database_id` and in `workers/cron/wrangler.toml` `[env.preview]`. Then `npx wrangler d1 migrations apply theforts-db-preview --remote`. **This closes Ruling 9's in-place edit window for `0001`**: record it in the follow-ups file.
3. **Preview environment variables.** The user runs `npx wrangler pages secret put <NAME> --env preview` for `GATEPASS_KEY` and `TURNSTILE_SECRET_KEY`, and sets the vars `OWNER_EMAIL`, `PUBLIC_SITE_URL`, `ENVIRONMENT=preview`, `ADMIN_2FA_EMAIL`, `SENDER_EMAIL`, `SENDER_NAME`. Remove `ADMIN_PASSWORD`, `STAFF_PIN`, `ADMIN_JWT_SECRET` and `PAYMONGO_*` from Production and Preview (Plan 1 checklist).
4. **Turnstile widget** (free): the owner creates it in the dashboard for the Pages hostnames. The site key waits for Plan 5 and the designer's sign-off on placement.
5. **Cron Worker preview:** `npx wrangler deploy -c workers/cron/wrangler.toml --env preview`, plus its secrets.
6. **CPU check:** `npx wrangler pages deployment tail` while running `smoke-booking.mjs` against the preview URL. Record the `cpuTime` p50/p95 for create, quote and bootstrap, and for the cron run, in `docs/superpowers/spikes/2026-12-spike-results.md`. If create's p95 is over 10 ms, stop and report before Plan 3.
7. **Before production (record only; do not do):**
   - The owner reviews the seeded promo codes and cards (Decision 6), payment account numbers and holidays.
   - Brevo vs Gmail API is decided (Ruling 18).

- [ ] **Step 1:** Ask the user about steps 1–6 one at a time, and run only the approved ones.
- [ ] **Step 2:** Append the results and any new rulings to `E:\Claude\theForts-audit\plans\2026-12-04-plan-1-followups.md` under a "Plan 2" heading. Commit the spike-results update: `docs: Plan 2 preview CPU measurements`.
