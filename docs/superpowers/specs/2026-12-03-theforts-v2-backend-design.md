# The Forts Riverside: v2 Backend Rebuild — Design

Date: 2026-12-03 · Status: draft for owner approval · Companion: `2026-12-03-repository-audit.md`

## 1. Intent

The resort's live site (v1) books guests into a Google Sheet through Google Apps Script, and admin work is done by editing that Sheet. A new frontend ("v2", commit `54d0283`) adds an admin portal, a caretaker board, a guest gatepass page, promos, expenses and analytics on Cloudflare D1. Its backend can't go live, though. It doesn't build, it trusts prices sent from the browser, it exposes guest data, and it has no real staff accounts or a scannable QR.

**Goal:** make v2 the new website by rebuilding everything behind its screens. That means one D1 database as the single source of truth, server-side rules, individual staff accounts with roles and Admin 2FA, a real QR gatepass, reliable email, and a verified migration off Google Sheets. All of it must run at **zero cost**.

**Who uses it:** guests on the public site and `/track`, the owner (Admin), and caretakers and other staff on phones at the gate.

## 2. Goals, non-goals, anti-goals

**Goals**
- One D1 database as the only booking record. The Sheet is retired after a verified migration.
- All prices, availability, promo, payment and gatepass decisions are made on the server.
- One login and one dashboard. What each user sees and can do comes from a role configured by Admin.
- Admin logins need an emailed 6-digit code.
- A scannable QR gatepass plus typed-code entry. Staff must explicitly accept admission, and the system records who did it.
- An activity history for every booking, and an audit log for settings, users, roles and prices.
- Keep v2's look and existing features.

**Non-goals (this version):** online payments (PayMongo stays off), Google Calendar, room-only staycations, a custom domain, guest accounts, SMS, per-room inventory, a redesign.

**Anti-goals (failure even if it "works"):**
- Anything that costs money, or that requires adding a payment method to Cloudflare.
- Two live booking databases at once.
- A guest being shown a booking that the owner never receives (v2's localStorage fallback).
- Staff seeing finance data their role doesn't allow.
- The live v1 site breaking before cutover.
- Changing prices or policy without the owner's approval.

## 3. Constraints

- **Free plans only.** Cloudflare Workers Free: 100k requests a day, **10 ms CPU per invocation**, 50 subrequests and **50 D1 queries per invocation**, 5 cron triggers. D1 Free: 500 MB per database, 5M rows read and 100k rows written per day, 7-day Time Travel. Brevo Free: 300 emails a day. Gemini free tier.
- **No custom domain.** The site stays on `theforts.pages.dev`. The API is served from the same address, so cookies are first-party.
- **D1 has no interactive transactions.** `db.batch()` is atomic: if any statement fails, the whole batch is rolled back. All concurrency safety in this design comes from **constraints that make a conflicting batch fail** (primary keys, unique indexes, CHECK constraints). It never relies on read-then-write.
- **Timezone:** Asia/Manila. Stay dates are stored as local `YYYY-MM-DD` and times as local `HH:MM`. Instants (created, expires, admitted) are stored as UTC ISO-8601 and displayed in Asia/Manila.
- **Money** is stored as integer **centavos**. Percentage discounts round half-up to the nearest peso. The UI shows whole pesos where v2 does today.
- **Git:** all work happens on a branch (`v2-backend`). Pages preview deployments, which are free, use a separate preview D1 database. **Nothing reaches `main` without the owner's approval.**
- **Frontend:** v2's colours, layout, components and flows are preserved. New screens reuse v2's existing cards, tab bar and form styles. Your girlfriend (the frontend designer) reviews the unified dashboard and any new screen before it's built.

## 4. Decisions already made (owner)

| Topic | Decision |
|---|---|
| Baseline | v2 UI is the new website. The backend is rewritten behind it. |
| Staycations | Dropped. Every booking takes the whole resort for its time slot. |
| Prices | Use the repo values, which match the Drive doc "Packages and Rates – The Forts". The brief's reference table is not used. |
| Booking statuses | PENDING, CONFIRMED, CANCELLED, EXPIRED. Event inquiries are PENDING with no price and **no expiry**. "Done" is no longer a status. |
| Payment | A ledger of payments and refunds. The payment status (UNPAID / PARTIALLY_PAID / PAID) is derived from it. |
| Confirming | Blocked until payments of at least the required deposit (50% of the final price) are recorded. Only Admin can override, and must give a reason. |
| Cost | Completely free: Cloudflare Free, Brevo free, no domain. |
| Gatepass | **One admission per booking.** Staff enter the actual headcount, and later batches of the same group are waved in by the caretaker. |
| Dashboard | One login. `/portal` and `/staff` merge into one dashboard with tabs filtered by role. Only Admin is pre-created (locked, always uses 2FA). The owner names and creates all other roles, and sets each staff member's username and password. |
| Approach | **A.** Keep v2's file-per-endpoint Pages Functions, add `_middleware.js` for auth, put business logic in plain modules, and run a separate small cron Worker. |

## 5. Approaches considered

- **A. Rewrite inside v2's Pages Functions (chosen).** No backend framework, keeps the layout the designer knows, and runs on the same address so login cookies stay simple. The cost is more files and looser routing conventions.
- **B. One catch-all function with the Hono router.** Tidier middleware and easier OpenAPI generation, but it adds a dependency and replaces the familiar layout. Too little gain for about 40 endpoints.
- **C. A separate API Worker on `workers.dev` with the site on Pages.** Rejected. Without a custom domain the two count as different websites, so session cookies become third-party and Safari blocks them.

## 6. Architecture

```
Browser (v2 React SPA)
   │  same origin: theforts.pages.dev
   ▼
Cloudflare Pages project "theforts"
   ├─ static SPA (dist/)
   └─ functions/
        ├─ api/_middleware.js      session load, CSRF check, permission gate, JSON errors
        ├─ api/public/*            guest endpoints (no login)
        ├─ api/auth/*              login, 2FA, logout, me
        ├─ api/*                   staff/admin endpoints (each declares its permission)
        └─ lib/                    pricing, availability, promos, payments, gatepass,
                                   permissions, email outbox, activity log, validation
                │
                ▼
          D1 "theforts-db"  ◄────────  Worker "theforts-cron" (hourly)
                                         expire PENDING, send/retry email outbox,
                                         pre-arrival reminders, review emails,
                                         purge old receipts & sessions
Brevo HTTP API  ◄── email outbox (sender = owner's Gmail, verified in Brevo)
Telegram Bot API ◄── owner alerts (notify-only, see §13)
Gemini API      ◄── chatbot (unchanged, server key)
```

- `functions/lib/*` modules are plain JS with no Cloudflare imports in pricing, availability, promos or permissions, so they can be unit-tested with `node --test`. The cron Worker imports the same `lib` modules, so there is one copy of every rule.
- Every mutating request is one `db.batch()` where possible. Each batch writes the activity log entry together with the change.

## 7. Data model (D1)

Every table below exists for a stated reason. The SQL in `db/migrations/0001_init.sql` (managed with `wrangler d1 migrations`) replaces v2's `db/schema.sql`.

### 7.1 Accounts and access

| Table | Why | Key columns |
|---|---|---|
| `roles` | Custom roles without code changes | `id`, `name` UNIQUE, `is_system` (Admin: can't be edited, renamed or deleted), `requires_2fa`, timestamps |
| `role_permissions` | Which actions each role may perform | PK(`role_id`, `permission_key`) |
| `users` | One account per staff member | `id`, `username` UNIQUE (case-insensitive), `display_name`, `email`, `role_id` FK, `password_hash`, `password_salt`, `password_iterations`, `is_active`, `must_change_password`, timestamps |
| `sessions` | Server-side sessions, so they can be revoked | `id` = SHA-256(token), `user_id`, `created_at`, `expires_at`, `last_seen_at`, `revoked_at`, `twofa_verified`, `ip`, `user_agent` |
| `auth_challenges` | Pending 2FA codes | `id`, `user_id`, `code_hash`, `expires_at` (+10 min), `attempts` (max 5), `consumed_at` |
| `auth_events` | Login history and brute-force counting | `user_id` NULL, `username_tried`, `ip`, `event` (LOGIN_OK, LOGIN_FAIL, LOCKED, 2FA_SENT, 2FA_OK, 2FA_FAIL, LOGOUT, REVOKED), `created_at` |

- **One role per user** (my call). Custom roles cover combinations, and it keeps the permission check to a single join. The brief's `user_roles` many-to-many is not used.
- **The permission catalog lives in code** (`lib/permissions.js`), not a table. Permissions map to endpoints that only exist in code, so a `permissions` table would just duplicate that list. The catalog is served to the UI from `GET /api/permissions`.

### 7.2 Catalog and settings

| Table | Why | Key columns |
|---|---|---|
| `packages` | Server-side pricing source; the Website Builder edits these rows | `id` TEXT (e.g. `day-tour`), `category` (resort/events), `time_slot` (day/night/overnight/event), `name`, `check_in_time`, `check_out_time`, `min_pax`, `max_pax`, `weekday_rate`, `weekend_rate`, `excess_fee_per_head`, `default_room_tier`, `allow_room_upgrade`, `extended_hour_rate`, `max_extended_hours`, `gas_fee`, `allow_extra_mattress`, `is_active`, `sort_order`, `display_json` (badge, descriptions, labels the UI shows) |
| `site_config` | Kept from v2 (CMS key/value) | adds an `is_public` column. Only public keys are served by `bootstrap`. Holds `room_tiers`, `room_upgrade_rate`, `holidays`, `banner`, `payment_accounts`, `policies`, `faqs`, `promo_system_enabled` |
| `inventory_items` | Kept from v2 | unchanged |

Seeded from `src/data/bookingData.js` and `siteContent.js` exactly as they are today. Retired staycation packages are inserted with `is_active = 0` so migrated history still links to a package.

### 7.3 Bookings and availability

**`bookings`**: one row per booking.
- **Identity and status:** `id`, `reference` UNIQUE (`FORTS-` + 6 digits, regenerated on collision; migrated references are kept), `status` CHECK (PENDING, CONFIRMED, CANCELLED, EXPIRED), `category`, `package_id` FK, `time_slot`.
- **Room tier:** `room_tier_level`, `room_tier_name`.
- **Stay:** `check_in_date`, `check_out_date`, `check_in_time`, `check_out_time`, `nights`.
- **Guest:** `guest_name`, `guest_email`, `guest_phone`, `guest_count`, `customer_remarks`, `internal_notes`.
- **Extras:** `extras_json` (mattresses, LPG, extended hours, event duration).
- **Price breakdown:** `base_amount`, `upgrade_amount`, `extras_amount`, `original_price`, `promo_code`, `discount_amount`, `final_price`, `price_overridden`, `required_deposit`.
- **Payment:** `amount_paid`, `onsite_addons_total`, `payment_status` CHECK (UNPAID, PARTIALLY_PAID, PAID).
- **Source and timing:** `source` CHECK (WEBSITE, FACEBOOK, PHONE, WALK_IN, ADMIN, OTHER), `expires_at`, `confirmed_at`, `cancelled_at`, `cancel_reason`.
- **Gatepass:** `gatepass_hash` UNIQUE, `gatepass_issued_at`.
- **Kept v2 operations fields:** `waiver_signed_at`, `waiver_signer_name`, `floater_deposit_status`, `turnover_checklist_json`.
- **Promo terms:** `promo_type` and `promo_value` copied from the code when the booking is created.
- **Gatepass storage:** `gatepass_enc` (encrypted code, see §7.5).
- **Bookkeeping:** `idempotency_key` UNIQUE NULL, `created_by_user_id`, `created_at`, `updated_at`.

`amount_paid` and `payment_status` are stored rather than computed on every read, because lists and analytics filter on them. They are recomputed in the **same batch** as every payment change.

**`booking_slots`: how double-booking is made impossible**

Each calendar date has three blocks: `AM` (00:00–12:00), `PM` (12:00–19:00) and `NT` (19:00–06:00 next day). Each booking claims blocks, one row each, with **PRIMARY KEY (`slot_date`, `block`)**. Any overlapping booking hits the primary key, the batch fails, and the API returns 409.

| Package | Claims |
|---|---|
| Day tour (8 AM–5 PM) | D.AM, D.PM |
| Night tour (8 PM–5 AM) | D.NT |
| Overnight, n nights (2 PM D → 12 NN D+n) | for each night i: Dᵢ.PM, Dᵢ.NT, Dᵢ₊₁.AM |
| Event (any duration) | D.AM, D.PM, D.NT |

This reproduces every rule in v1/v2 and the Operator Manual's Flow C (verified case by case):
- Day + Night on the same date are allowed.
- An overnight booking's checkout day blocks a Day tour or Event, but allows a Night tour or a new overnight.
- An overnight booking is blocked if the next morning has a Day tour.
- An overnight and a Night tour on the same start date conflict.
- An event conflicts with everything on its date.

Rows are inserted with the booking and deleted in the same batch when it becomes CANCELLED or EXPIRED. Public availability is just the set of taken blocks, so no booking data is exposed.

- **Lazy expiry:** before claiming blocks, the create and edit endpoints first expire any PENDING bookings whose `expires_at` has passed and that hold the requested blocks. A late cron run therefore never blocks a guest.

**`booking_addons`**: on-site POS items (`booking_id`, `item_key`, `label`, `qty`, `unit_price`, `line_total`, `added_by_user_id`, `created_at`). This replaces v2's `on_site_addons_json`, so each line records who added it. `onsite_addons_total` on the booking is updated in the same batch.

**`booking_receipts`**: guest-uploaded payment screenshots (`booking_id`, `mime`, `data` BLOB, `size`, `uploaded_at`, `purged_at`).
- Kept in a separate table so the bookings table stays small.
- The browser compresses each image to **≤150 KB** and the server rejects anything larger.
- The image is **purged 60 days after checkout**. The payment records remain.
- R2 is not used, because enabling it requires a payment method on the account.

### 7.4 Money

| Table | Why | Key columns |
|---|---|---|
| `payments` | Multiple payments and refunds per booking, never edited in place | `id`, `booking_id`, `idempotency_key` UNIQUE NULL, `kind` (PAYMENT/REFUND), `amount` (>0), `method` (GCASH, BDO, CASH, OTHER, MIGRATED), `reference`, `paid_on` (local date), `notes`, `recorded_by_user_id`, `created_at`, `voided_at`, `voided_by_user_id`, `void_reason` |
| `promo_codes` | v2 table plus a constraint | adds `id`, `CHECK (max_uses IS NULL OR current_uses <= max_uses)` |
| `promo_redemptions` | Redemption history; makes give-back on cancel safe | PK `booking_id`, `promo_code_id`, `redeemed_at`, `released_at` |
| `promos_tab` | Kept from v2 (public promo cards) | unchanged |
| `expenses` | Kept from v2 | adds `is_recurring`, `created_by_user_id`. `category` is limited to a list in code (Maintenance, Repairs, Electricity, Water, Internet, Cleaning, Staff, Pool maintenance, Equipment, Other). No receipt attachments (storage cost). |

- Refunds live in `payments` (kind = REFUND), so the brief's separate `refunds` table isn't needed.
- **Totals:** amount paid = payments − refunds, excluding voided rows. Total due = `final_price` + `onsite_addons_total`. Outstanding = due − paid. Status is UNPAID if paid ≤ 0, PAID if paid ≥ due, and PARTIALLY_PAID otherwise.
- **Over-redemption is impossible:** on confirm, `UPDATE promo_codes SET current_uses = current_uses + 1` runs in the confirm batch. At the limit, the CHECK fails and the whole confirm rolls back, and the API returns 409 with "Promo limit reached".

### 7.5 Gatepass

- **The token:** 12 characters of Crockford base32 (60 bits of randomness), shown as `K7QM-3XRP-9DTA`. The QR encodes only that text.
- **Storage:** bookings store `gatepass_hash` (SHA-256, used for lookups and the unique index) and `gatepass_enc` (AES-GCM ciphertext under the secret `GATEPASS_KEY`). The plain code is never stored, but the server can rebuild it later for confirmation and reminder emails and for Admin's "View QR". This changed after review: with the hash alone, nobody could send the QR after creation.
- **It doubles as the guest's tracker key:** `/track?code=…`. A leaked gatepass reveals nothing the holder couldn't already use to get in.
- **Emails show the QR as a hosted PNG** (see §11), never inline SVG or `data:` images, which Gmail blocks. The code is also shown as text, so staff can always type it.
- **The tracker lookup** (reference + phone) **never returns the link.** It emails the tracker link to the guest email on the booking and always answers "If the details match, we've emailed your link". So knowing a reference and phone number never gives you the gatepass.
- **`email_outbox.html`** is cleared 30 days after sending, so codes don't pile up in old email bodies.
- **`gatepass_admissions`:** `id`, `booking_id`, `action` (ACCEPTED/REJECTED), `guests_admitted`, `staff_user_id`, `reason`, `created_at`, `reversed_at`, `reversed_by_user_id`, `reverse_reason`.
  - **A unique index on (`booking_id`) WHERE action = 'ACCEPTED' AND reversed_at IS NULL** makes a double admission fail at the database level, even if two phones press Accept at the same instant.
  - Reversing an admission only fills in the `reversed_*` columns. The original row is never overwritten.
- **The QR is generated the moment the booking is made** (owner decision). Staff can only accept it while the booking is CONFIRMED; a PENDING booking's QR scans as "Not yet confirmed".
- **The gatepass is deleted** (both `gatepass_hash` and `gatepass_enc` set to NULL, so the QR and code stop working everywhere) **when any of these happens first** (owner decision):
  - staff mark the stay **completed**;
  - the booking is cancelled or expires;
  - the cron reaches **7 days after checkout** and nobody has marked it completed.

  The admission record and activity log are kept. Scanning a deleted code shows "Gatepass no longer valid".
- **Mark stay completed:** a new action, `POST /api/bookings/:ref/complete` with permission `operations.complete`. It sets `completed_at` and `completed_by_user_id` on the booking (status stays CONFIRMED), deletes the gatepass, and logs it. Reports treat `completed_at` OR checkout-in-the-past as "stay completed".
- Admin (`gatepass.regenerate`) can **view** the QR or **regenerate** it. Regenerating stops the old code working, emails the new one, and is logged.

### 7.6 Logs and email

| Table | Why | Key columns |
|---|---|---|
| `activity_log` | One append-only log for booking activity, status history and admin audit | `id`, `booking_id` NULL, `entity_type`, `entity_id`, `action`, `actor_user_id` NULL (NULL = guest or system), `actor_label`, `details_json` (before/after values, reasons), `ip`, `created_at` |
| `rate_limits` | Hourly and per-minute limits from §10 (the Workers rate-limit binding only covers 10 s or 60 s windows) | PK(`bucket`, `window_start`), `count`. Incremented with an UPSERT. Old windows are purged by cron. |
| `email_outbox` | Reliable, de-duplicated email | `id`, `dedupe_key` UNIQUE, `kind`, `booking_id`, `to_email`, `to_name`, `subject`, `html`, `status` (PENDING, SENT, FAILED, DEAD), `attempts`, `next_attempt_at`, `last_error`, `sent_at`, `created_at` |

- One log table replaces the brief's `booking_activity`, `booking_status_history` and `audit_logs`. The booking page filters by `booking_id`, and the audit view filters by `entity_type`.
- No endpoint updates or deletes `activity_log` rows.

**Indexes:**
- `bookings(status, check_in_date)`, `bookings(check_in_date)`, `bookings(guest_phone)`, `bookings(guest_email)`, `bookings(expires_at) WHERE status = 'PENDING'`
- `payments(booking_id)`, `payments(paid_on)`
- `activity_log(booking_id, created_at)`
- `auth_events(username_tried, created_at)`, `auth_events(ip, created_at)`
- `email_outbox(status, next_attempt_at)`

## 8. Booking rules

**Lifecycle**
- **New website booking (resort):** PENDING, `expires_at` = now + 24h. It claims its time blocks, and the guest's gatepass is issued.
- **New event inquiry:** PENDING, final price 0, `expires_at` NULL. It claims its blocks until Admin quotes it (edit price) and then confirms or cancels.
- **Manual booking (Create Booking):** the same endpoint and rules, with `source` chosen by staff. The status can be PENDING or CONFIRMED. If CONFIRMED, the payment entered in the same form is recorded in the same batch, and the deposit rule applies. PENDING manual bookings default to 24h expiry. Staff with `bookings.edit` can change the expiry or clear it.
- **Confirm:** requires `amount_paid ≥ required_deposit`. Otherwise a user with `bookings.override_deposit` (Admin only by default) can confirm by giving a reason. The same batch redeems the promo, stamps `confirmed_at`, clears `expires_at`, logs the change and queues emails.
- **Cancel:** from PENDING or CONFIRMED, with a reason. It frees the time blocks, gives back the promo use if one was redeemed, and logs and emails. Refunds are **never** recorded automatically.
- **Expire (cron, plus lazy expiry):** one batch.
  - `UPDATE … SET status = 'EXPIRED', updated_at = now WHERE id = ? AND status = 'PENDING' AND expires_at <= now`
  - `DELETE FROM booking_slots WHERE booking_id = ? AND (SELECT status FROM bookings WHERE id = ?) = 'EXPIRED'`
  - Log entry and outbox rows written with `INSERT … SELECT … WHERE status = 'EXPIRED'`; the outbox insert is `INSERT OR IGNORE` on `dedupe_key`.

  Every statement is conditional on the row's state, so running it twice does nothing. A D1 batch can't branch on an earlier result, so nothing relies on that.
- **Editing an existing booking (my call; you can reverse it):**
  - Changing package, dates, guests, room tier or extras **recalculates the price at current rates**.
  - The booking keeps its promo on the **terms saved when it was created** (`promo_type` and `promo_value` stored on the booking), even if the code has since been edited, switched off or used up.
  - Promo redemption counts are unaffected.
  - A price override stays in place unless staff clear it.
  - Date changes re-claim time blocks in the same batch, and a clash returns 409.
  - A CONFIRMED booking stays confirmed. The deposit rule isn't re-checked; the new balance just shows as outstanding.
  - Every change logs before and after values.
- **A promo that runs out before a booking is confirmed (my call):** confirm returns 409 "Promo limit reached". Admin can then confirm with a price override, which keeps the guest's quoted price and is logged with a reason. No redemption is counted beyond the limit.
- **Stay completed:** derived as CONFIRMED with a checkout date in the past. The review email goes out at 20:00 Manila on checkout day, as today.

**Pricing** (`lib/pricing.js`, ported exactly from v2's `App.jsx` and `dateUtils.js`; unit tests use v2's own calculator as the expected values):
- **Peak day = Friday, Saturday, Sunday, or a holiday** (built-in Philippine list plus Admin-entered `holidays`). Peak days use the weekend rate.
- **Base:** the sum of the rate for each night (single-day packages count as 1).
- **Room upgrade:** (chosen tier − minimum required tier) × `room_upgrade_rate` (₱1,000) × nights. The minimum required tier is the higher of the package's default tier and the lowest tier whose max pax covers the guest count. Downgrades below the minimum are rejected.
- **Excess guests:** guests above the package max pax × per-head fee × nights.
- **Extras:** mattresses (₱150 single / ₱200 double per night), LPG (`gas_fee` × nights), extended hours (count × `extended_hour_rate`, up to `max_extended_hours`).
- **Discount:** promo FIXED (min of value and subtotal) or PERCENT (rounded). It applies only if the promo system is ON, the code is active and within its dates, `min_spend` is met, and the category matches. The final price is never negative.
- **Events:** final price 0 until Admin sets it.
- **Required deposit:** round(final price × 50%).
- The server ignores any price fields the client sends. Staff with `bookings.override_price` can set `final_price` directly with a reason. The calculated price and the override are both recorded in the log.
- *Observation for the owner, preserved as-is:* because the minimum tier is pax-based, a large group gets the bigger room tier at no upgrade fee. For example, a Day Tour with 20 guests includes the Tier 5 rooms. Changing this is a pricing decision, not part of this rebuild.

**Promo rules**
- Validation and the discount amount come from the server's quote.
- PENDING bookings don't use up a redemption. Confirming uses one, atomically (§7.4). Cancelling a confirmed booking gives it back. Expiry never redeemed one.
- Turning a code OFF stops new quotes and creates, but doesn't touch existing bookings. Bookings that are already PENDING keep the discount they were quoted, and still redeem on confirm, subject to the limit.
- A redeemed code can't be deleted, only deactivated.

## 9. Authentication and permissions

**Passwords**
- PBKDF2-SHA256 through WebCrypto with a 16-byte salt. The iteration count is stored per user, so it can be raised later.
- **Spike first:** 100,000 iterations (the Workers maximum) will very likely exceed the Free plan's 10 ms CPU limit, so expect something like 10–20k. The spike measures it, and the owner is told the number before it's chosen. Pair this with the lockout and 2FA; it won't be lowered silently.
- Minimum 10 characters, and the password can't contain the username.

**Sessions**
- A 32-byte random token in cookie `__Host-forts_session` (HttpOnly; Secure; SameSite=Strict; Path=/). The database stores only its SHA-256 hash.
- Lifetime is **12 hours absolute** (my call; it covers a caretaker shift).
- Logout and revocation set `revoked_at`. Deactivating a user or changing their role revokes all their sessions.

**CSRF:** SameSite=Strict, plus every POST, PATCH, PUT or DELETE must have the same `Origin` as the site and an `X-Forts-Request: 1` header.

**Login flow**
1. `POST /api/auth/login {username, password}`.
   - A wrong username and a wrong password get the same error.
   - Lockout is per **username + IP pair**: 5 failures within 15 minutes locks that pair for 15 minutes. Separately, 30 failures from one IP within 15 minutes locks that IP.
   - So a stranger can't lock the owner out from their own phone just by guessing the Admin username. They can only lock themselves out. This changed after review.
2. If the user's role has `requires_2fa` (Admin always does):
   - The server creates a 6-digit code (hashed in the database, valid 10 minutes, 5 tries, single-use) and emails it **immediately**, not through the outbox delay.
   - The response is `{ step: "2fa" }`, with a 10-minute pre-auth cookie bound to the challenge.
3. `POST /api/auth/verify-2fa {code}` creates the real session with `twofa_verified = 1`.
4. **The 2FA recipient for any user in the Admin role is the env secret `ADMIN_2FA_EMAIL`** (the owner's Gmail). Other roles that turn 2FA on later use the user's own email.

**Bypass protection**
- The middleware re-checks on every request: if the user's current role requires 2FA and the session isn't `twofa_verified`, it returns 401.
- So adding 2FA to a role, or moving someone into Admin, forces a fresh 2FA login.
- There is only one login endpoint.

**Lockout recovery**
- At Admin setup, 10 one-time recovery codes are generated and shown once. They're stored hashed. Using one counts as passing 2FA and is logged.
- This matters because, if Brevo or Gmail fails, the owner would otherwise be locked out.

**First Admin:** `scripts/create-admin.mjs` prompts for the username and password **locally**, then prints the SQL, which the owner runs with `wrangler d1 execute`. There is no setup endpoint for an attacker to hit.

**Permission catalog** (`resource.action`; dashboard tabs shown in brackets):
- **[Reservations]**
  - `bookings.view`, `bookings.view_contact` (phone and email), `bookings.view_internal_notes`
  - `bookings.create`, `bookings.edit`, `bookings.confirm`, `bookings.cancel`
  - `bookings.override_price`, `bookings.override_deposit`
- **[Calendar]** `calendar.view`
- **[Payments]** `payments.view`, `payments.record`, `payments.refund`, `payments.void`
- **[Promos]** `promos.view`, `promos.manage`
- **[Website Builder]** `site.manage` (CMS, packages, prices, holidays)
- **[Analytics]** `analytics.bookings`, `analytics.finance`
- **[Expenses]** `expenses.view`, `expenses.manage`
- **[Arrivals & Checklists]** `operations.view`, `operations.update`, `operations.collectible` (see the balance to collect), `operations.complete` (mark stay completed, which deletes the gatepass)
- **[Inventory & POS]** `inventory.view`, `inventory.manage`, `pos.add`
- **[Gatepass]** `gatepass.validate` (scan or type), `gatepass.accept`, `gatepass.reject`, `gatepass.reverse`, `gatepass.regenerate`
- **[Users & Roles]** `users.manage`, `roles.manage`, `audit.view`
- **[Settings]** `settings.manage`, `exports.download`

**Money visibility:** price, discount, amount paid, the price breakdown and the payments ledger are returned only with `payments.view`. Users with `operations.collectible` see only the single "balance to collect" figure. Users with neither see no money fields at all. This applies to every booking, calendar, arrivals and gatepass response.

A tab is shown if the user has any of its permissions. Each endpoint declares the permission it requires, and the middleware returns **403** if the user doesn't have it. The UI hiding a tab is for convenience only; the server check is what enforces access.

**Roles and staff accounts are created by the owner, not seeded** (owner decision, 2026-12-03)
- Only **Admin** is seeded: every permission, `is_system`, so its permissions can't be edited and it can't be deleted.
- The owner names every other role in **Users & Roles** and ticks its permissions. Nothing like "Caretaker" or "Clerk" is pre-created.
- The owner creates each staff account by setting a **username** (letters, digits, dot, underscore; 3–32 characters; must be unique) and an **initial password**.
- A checkbox "Ask to change password at first login" is on by default and the owner can untick it.
- Staff log in on the one login page with that username and password. Staff can change their own password later. The owner can reset it, which sets a new password the owner chooses.
- The role editor shows each permission with a plain-language description, for example "Record cash or GCash collected at the gate (capped at the balance owed)". To recreate today's `/staff` board, the owner would tick: `operations.*`, `inventory.*`, `pos.add`, the `gatepass.validate`/`accept`/`reject` actions, `calendar.view`, `bookings.view`, `bookings.view_contact` and `payments.record_gate`. That combination is described in the help text but not created.

**Guardrails**
- Users can't change their own role, permissions or active status.
- The last active Admin can't be deactivated or moved out of Admin.
- A role can be deleted only when no user has it.
- Every change to a user, role or permission is written to `activity_log`.

## 10. API

**Conventions**
- JSON request and response bodies.
- **Errors** use one shape: `{ "error": { "code": "SLOT_TAKEN", "message": "…", "details": {} } }`, with status 400 (bad input), 401 (not logged in), 403 (not permitted), 404, 409 (conflict, limit or state), 422 (rule violation), 429 (rate limited) or 500.
- Lists use `?page=&pageSize=` (default 25, max 100) and return `{ items, page, pageSize, total }`.
- **Idempotency:** public booking creates and payment records accept an `Idempotency-Key` header, so a retry returns the original result. Status changes are naturally safe to repeat ("already confirmed" → 409 without side effects).

**Public** (no login)
- `GET /api/public/bootstrap` returns public CMS keys, active packages, promo cards, promo system on/off, and the time blocks taken for the next 18 months. No booking references or names.
- `GET /api/public/availability?from&to` returns the taken time blocks.
- `POST /api/public/quote {packageId, checkInDate, nights, guestCount, roomTierLevel, extras, promoCode}` returns the server's price breakdown, or the reason it can't. This replaces the broken `validate-promo`.
- `POST /api/public/bookings` takes the same fields plus guest details, `remarks` and `turnstileToken` (see §13). It returns `{ reference, trackerUrl, finalPrice, requiredDeposit, expiresAt }`. Limit: 5 per IP per hour.
- `GET /api/public/track?code=` returns the guest-safe booking view: no internal notes and no other guests' data.
- `POST /api/public/track/lookup {reference, phone}` is the fallback for guests without the link. It returns the tracker URL. Limit: 10 per IP per hour.
- `POST /api/public/track/receipt {code, image, method, reference}` and `POST /api/public/track/waiver {code, signerName}`.
- `POST /api/public/chat` is unchanged, plus a limit of 30 per IP per hour.

**Auth**
- `POST /api/auth/login`, `POST /api/auth/verify-2fa`, `POST /api/auth/recovery-code`, `POST /api/auth/logout`
- `GET /api/auth/me` returns the user, role and permission keys.
- `POST /api/auth/change-password`

**Bookings**
- `GET /api/bookings` (q = reference, name, phone or email; status, payment_status, source, date range, category)
- `GET /api/bookings/:ref`
- `POST /api/bookings` (manual)
- `PATCH /api/bookings/:ref` (details, dates, guests, extras, expiry, price override with reason, internal notes)
- `POST /api/bookings/:ref/confirm {overrideReason?}`
- `POST /api/bookings/:ref/cancel {reason}`
- `GET /api/bookings/:ref/activity`
- `GET /api/calendar?month=YYYY-MM` returns each day with its bookings (all statuses; contact details only with `bookings.view_contact`)

**Payments**
- `POST /api/bookings/:ref/payments {kind, amount, method, reference, paidOn, notes}`
- `POST /api/payments/:id/void {reason}`

**Operations**
- `GET /api/operations/arrivals?from=`
- `PATCH /api/bookings/:ref/operations {checklist?, floaterDepositStatus?}`
- `POST /api/bookings/:ref/addons {itemKey, qty}` (the price comes from the catalog, not the client)
- `GET /api/inventory`, `PATCH /api/inventory/:key`

**Gatepass**
- `POST /api/gatepass/validate {code}` returns the booking summary, a verdict (OK, NOT_FOUND, CANCELLED, EXPIRED, NOT_CONFIRMED, OUTSIDE_WINDOW, ALREADY_ADMITTED with who and when), and the collectible balance if the user is permitted. It has no side effects. Limit: 60 per user per minute.
- `POST /api/gatepass/accept {code, guestsAdmitted}` re-validates, then inserts the admission (the unique index guards it).
- `POST /api/gatepass/reject {code?, reference?, reason}`
- `POST /api/bookings/:ref/admissions/:id/reverse {reason}`
- `POST /api/bookings/:ref/gatepass/regenerate`

**Admin**
- `GET/POST/PATCH/DELETE /api/promos` and `/api/promo-cards`
- `GET/PUT /api/packages`
- `GET/PUT /api/settings`
- `GET/POST/PATCH/DELETE /api/expenses`
- `GET /api/analytics/bookings|finance|promos?from&to`
- `GET/POST/PATCH /api/users`, `POST /api/users/:id/reset-password {password, requireChange}` (the owner sets the new password), `POST /api/users/:id/revoke-sessions`, `GET /api/users/:id/logins`
- `GET/POST/PATCH/DELETE /api/roles`, `GET /api/permissions`
- `GET /api/activity?entityType&entityId`
- `GET /api/exports/bookings.csv?cursor=`, `GET /api/exports/backup.json?table=&cursor=` (all tables except secrets and receipt images)
  - These are **paged** (about 500 rows per request), and the Admin "Download backup" button stitches the pages together in the browser, so no single request exceeds the 10 ms CPU limit.
  - Analytics are limited to one date range per request and use SQL aggregates, not loops in JavaScript.

**Webhooks:** `POST /api/webhooks/telegram` requires the `X-Telegram-Bot-Api-Secret-Token` header. `paymongo.js` is deleted.

**Documentation:** `API.md` covers each endpoint (permission, request, response and errors) and is written alongside the code. A full OpenAPI file is optional and not planned.

## 11. Gatepass flow

1. **When the booking is made, the QR is generated and shown straight away** in the booking success modal and on `/track?code=…`, with a "Pending: valid for entry once confirmed" label. The guest can save or screenshot it.
2. **Every booking email includes the QR image**, plus the code in text and an "Open your gatepass" button:
   - The image is a hosted PNG from `GET /api/public/qr.png?code=…`. Gmail won't show inline or SVG images, but it does show linked PNGs.
   - The PNG is built in the Worker from the QR matrix, using the browser-standard `CompressionStream`, with no Node-only libraries. It's measured in the CPU spike.
   - The endpoint returns 404 once the gatepass is deleted. Rate limit: 60 per IP per minute.
   - On confirm, the label changes to "Confirmed: show this at the gate".
3. At the gate, staff open the **Gatepass** tab.
   - **Scan:** the camera starts only when they tap "Scan". It handles denied permission and missing cameras with clear messages, can switch cameras, and has a Stop button.
   - **Or type/paste** the code and tap **Validate**.
   - Both call `/validate`.
4. Staff see the reference, name, package, check-in and checkout date/time, booked guests, booking status, the payment balance (only with `operations.collectible` or `payments.view`) and the verdict.
5. **Admission window (my proposal):** from 2 hours before the check-in time until the checkout time, Manila time. Outside it, the verdict is OUTSIDE_WINDOW.
6. Staff enter the actual headcount and press **Accept Admission**. The server records it under the logged-in account and logs, for example: "Gatepass accepted · staff clerk1 · Juan Dela Cruz · FORTS-123456 · 10 guests · Dec 3, 2026 3:45 PM".
7. **Reject** records the staff member, time, reference (if known) and reason.
8. If an already-admitted pass is scanned again, staff see who admitted it, when and how many. There's no second Accept.

**Scanner library:** `qr-scanner` (nimiq, about 16 KB gzipped, MIT licence). It uses the browser's built-in detector where one exists, and a WebAssembly or worker fallback on iOS Safari. QR images are drawn with `qrcode` (MIT) **in the browser only** (`/track` and Admin's "View QR"). **These are the only new dependencies.**

## 12. Email

**Provider:** Brevo HTTP API, free tier (300 emails a day), with `BREVO_API_KEY` set as a secret. The sender is the owner's Gmail, verified as a Brevo sender, with Reply-To set to the owner's Gmail.
- **Expect Brevo to rewrite the visible From address** to a Brevo-owned address for free-mail senders, because of Gmail/Yahoo sender rules. Guests would see "The Forts Riverside <…@…brevosend.com>", and replies still reach the owner.
- **Deliverability is tested first** with real Gmail, Yahoo and Outlook inboxes.
- **If messages land in spam,** the $0 fallback is sending through the owner's Gmail itself with Google's mail API (OAuth refresh token as a secret). The Google OAuth app must be set to **"In production"**; in "Testing" mode the token expires every 7 days and all email, including the 2FA codes, would stop. This fallback is decided only after the test.

**Outbox flow**
- Every email is written to `email_outbox` **in the same batch** as the change that triggered it.
- The request then tries to send it right away using `waitUntil`.
- The hourly cron retries anything still PENDING or FAILED, with backoff (1h, 2h, 4h…) up to 6 attempts, then marks it DEAD. Dead emails show in Admin.
- `dedupe_key` (for example `booking:812:status:CONFIRMED:guest`) makes duplicates impossible, and a status that didn't actually change creates no email.
- A failed email never undoes a booking.
- Email addresses are validated when bookings are created. All guest-entered text is HTML-escaped in templates.

**Free-tier budget:**
- Cron: each run sends at most 30 emails, well within the 50-subrequest and 50-query limits.
- Brevo: daily volume is checked against 300, and if the limit is near, guest emails go out before owner copies.

**Messages** (adapted from v2's existing templates):

| Trigger | To guest | To owner (`OWNER_EMAIL`) |
|---|---|---|
| New booking (website or manual) | "Received, **not yet confirmed**", deposit due, payment details, tracker link | New-booking alert with full details and a dashboard link |
| Event inquiry | Inquiry received, next steps | Alert |
| Confirmed | Confirmation, price breakdown, balance, **QR gatepass** | Confirmed copy |
| Cancelled | Previous → new status, reason, rebooking info | Copy |
| Expired | Hold expired, rebooking info | Copy |
| Payment recorded | Amount, total, paid so far, balance, date, method | Copy |
| Day before check-in (09:00) | Reminder with QR | — |
| Checkout day (20:00) | Thank-you and review links | — |
| Admin login | — | 2FA code to `ADMIN_2FA_EMAIL` (sent immediately) |

Internal notes are never included in any email.

## 13. Calls I made (you can reverse any)

1. One role per user, and the permission list lives in code (§7.1).
2. One `activity_log` table instead of three, and refunds stored in `payments` (§7.4, §7.6).
3. Gatepass codes are stored as a hash plus an encrypted copy. The tracker lookup emails the link instead of showing it (§7.5).
11. Booking money fields are visible only with `payments.view`. Roles with only `operations.collectible` see just the balance to collect (§9).
12. Editing a booking recalculates at current rates and keeps its original promo terms. A promo that's run out at confirm time needs an Admin price override (§8).
4. Receipt images go in D1, capped at 150 KB and purged 60 days after checkout. R2 is avoided because it needs a payment method (§7.3).
5. Sessions last 12 hours. Recovery codes cover Admin 2FA (§9).
6. **Telegram becomes notify-only.** v2's one-tap Approve/Cancel buttons would skip the deposit rule, the 2FA and the audit trail. Alerts link to the dashboard instead.
7. **Cloudflare Turnstile** (free bot check) goes on the public booking form, because fake bookings would hold real dates for 24 hours. It adds a small widget above the submit button, which the designer must approve.
8. **Reporting periods:** confirmed revenue, discounts and promo redemptions are counted by **stay date** (`check_in_date`), as v2 does. Cash collected and refunds are counted by **payment date**. Expenses are counted by expense date. Estimated operating profit = cash collected − refunds − expenses for the period.
9. Admission window: 2 hours before check-in until checkout (§11).
10. Website Builder price changes keep working, but every change is logged with before and after values.

## 14. Frontend changes (minimum needed; designer reviews before build)

- **All pages:**
  - Delete `localStorage` fallbacks and the demo passwords.
  - API errors show v2's existing error styling ("Booking service unavailable, please try again or message us on Facebook").
  - Mutating requests send `X-Forts-Request: 1` and use cookies, not bearer tokens.
- **Public site (`App.jsx`):**
  - The live calculator stays for instant display.
  - Applying a promo, and the summary just before submit, use `/api/public/quote`. On any mismatch, the server's numbers are shown.
  - Submit uses the server response.
  - Calendar blocking uses taken time blocks.
  - Add Turnstile (if approved).
- **Tracker (`GuestTrackerPage.jsx`):**
  - Opens by `?code=`, with lookup by reference + phone as a fallback.
  - Real QR, shown only when the booking is CONFIRMED.
  - Receipt upload compresses to 150 KB.
- **Unified dashboard** (`/portal`; `/staff` redirects there):
  - Portal header and tab bar for everyone, tabs filtered by `/api/auth/me` permissions.
  - Operations tabs (Arrivals & Checklists, Inventory & POS) reuse `StaffOperationsPage` content as-is, with a new "Mark stay completed" button.
  - **New:**
    - Login with a username field and a 2FA code step.
    - **Users & Roles** tab: user list, add/edit, and a role editor with a checkbox grid.
    - **Booking detail drawer**: details, payments ledger, activity timeline, confirm and cancel.
    - **Create Booking** modal.
    - **Compact month calendar** at the top of Reservations: previous/next, status-coloured dots, click a day to list its bookings.
    - **Gatepass** tab: scanner plus code box, and an Accept/Reject panel.
  - Analytics and Expenses keep their current layout, with data from the new endpoints plus the period filters (this month, last month, this year, last year, custom).

## 15. Migration from Google Sheets

1. **Access:** the owner shares the Bookings Sheet (all tabs, including archives) and its Apps Script project with your Gmail as **Viewer**. I'll read `Code.gs` to confirm the real rules match the Operator Manual.
2. **Rehearsal:** export each tab to CSV, then run `scripts/import-sheet.mjs` against the **preview** D1 database. The mapping:
   - Reserved → PENDING if still within 24h, otherwise EXPIRED
   - Booked → CONFIRMED
   - Done → CONFIRMED (past stay)
   - Inquiry → PENDING (no expiry)
   - Canceled → CANCELLED (note: "migrated, original status Canceled")
   - Staycation rows → retired staycation packages
   - TotalRate → original and final price (discount 0)
   - DownPayment50 → required deposit
   - `Notes` → customer remarks, with any "GCash/Bank Ref" extracted
   - **Amount paid → owner decision** (see §18)
   - Future active bookings claim time blocks. **Conflicts are reported, never dropped.**
   - Future staycation (room-only) rows claim overnight blocks (PM, NT, next-day AM) so the resort can't be sold over room guests. Two staycations on the same night import with the second flagged as a conflict for the owner to resolve by hand.
   - Confirmed future bookings get gatepass tokens. Admin sends their QR emails with one button after cutover.
3. **Reconcile report:**
   - row counts per status (Sheet vs D1)
   - sums of TotalRate and DownPayment50
   - every reference present
   - 20 random rows compared field by field
   - list of conflicts and unparseable rows
   The owner approves the report.
4. **Cutover (owner approves a time, about 30 minutes):**
   - Put a "booking paused" banner on the live site by editing the Apps Script `doPost` to refuse.
   - Run a **full, idempotent upsert keyed by reference** into the production database (the Sheet has no last-modified column), then reconcile again. The rehearsal times this so the window fits.
   - Merge `v2-backend` to `main` so Pages deploys v2.
   - Smoke-test.
   - Disable Apps Script triggers and the web-app deployment.
   - The Sheet stays as a read-only archive.
5. **Cleanup** (after 2 weeks with no issues):
   - Remove `VITE_BOOKING_SCRIPT_URL` from the Pages env vars.
   - Delete the dead v1 code paths and `node_modules/` from git.
   - Confirm nothing calls `script.google.com`.

## 16. Testing and acceptance

- **Unit tests** (`node --test`, no framework):
  - Pricing matches v2's calculator for every package × weekday/weekend/holiday × tier × extras × promo type.
  - The time-block mapping covers every Flow C case.
  - Payment status, promo validity, and permission checks for every endpoint.
- **Integration tests** (`wrangler pages dev` + local D1 + script):
  - 20 parallel creates for the same slot → exactly 1 succeeds.
  - 2 parallel Accept Admission calls → exactly 1 succeeds.
  - Promo with `max_uses` = 1 and 2 parallel confirms → exactly 1 succeeds.
  - Expiry run twice → no double effect or email.
  - A role without finance permissions calling finance endpoints → 403.
  - Unverified Admin session → 401.
  - Lockout after 5 failures.
- **CPU spike first:** PBKDF2 and the heaviest endpoint (create booking) measured under the Free plan's 10 ms.
- **Email:** deliverability test (§12) before the outbox templates are finished.
- **Design preservation:** before/after screenshots of every existing v2 screen at phone and desktop widths. The designer signs off.
- **Gatepass:** the scanner is tested on an Android Chrome phone, an iPhone Safari and a laptop webcam.
- The acceptance list is §26 of the brief, adjusted for the decisions above.

## 17. Roadmap (each phase ends with a short report; approval needed where marked)

| Phase | Work | Gate |
|---|---|---|
| 0 | Owner checks Cloudflare deployments, runs `wrangler login`, shares the Sheet. Create the `v2-backend` branch, preview D1, secrets. **CPU and email-deliverability spikes.** | Spike results → owner |
| 1 | Schema and migrations, `_middleware`, sessions, login + 2FA + recovery codes, users/roles API, activity log, error format | — |
| 2 | Packages/pricing, time blocks, public bootstrap/quote/create, expiry cron, outbox + templates, promo rules | — |
| 3 | Booking management API: list/search/detail/activity, manual create, confirm/cancel, payments, calendar | — |
| 4 | Gatepass API: tokens, validate/accept/reject/reverse/regenerate | — |
| 5 | Frontend: unified dashboard, login, Users & Roles, booking drawer, Create Booking, calendar, Gatepass scanner, public-site and tracker rewiring | **Designer review of new screens before building, and sign-off after** |
| 6 | Analytics, expenses and exports on the new data, `API.md` | — |
| 7 | Migration rehearsal on preview, reconcile report | **Owner approves report** |
| 8 | Cutover, then cleanup | **Owner approves the cutover time; production deploy** |

## 18. Owner decisions (all accepted 2026-12-03)

- **Nothing is pushed to `main` until the project is finished** (owner instruction, 2026-12-03; this replaces the earlier approval of the revert).
  - All work goes to the `v2-backend` branch and its Pages preview deployments.
  - The only change to `main` is the final cutover merge in Phase 8, with the owner's approval.
  - **Known risk, accepted:** `main` still holds the broken v2 commit, so nobody should push v1 hotfixes in the meantime. If an urgent fix to the live site is ever needed, stop and decide then. The live site keeps running its last successful build.
- **Cash at the gate:** approved. New permission `payments.record_gate`, assigned to roles by the owner. Only methods CASH and GCASH, amount ≤ outstanding balance, logged under the staff account, triggers the payment email. Endpoint: `POST /api/bookings/:ref/payments` with the same validation, narrowed by permission.
- **Migrated payments:** approved. Booked → one payment of DownPayment50. Done → one payment of TotalRate. Both use method MIGRATED with the note "assumed from Sheet status". Reserved, Inquiry and Canceled → no payment.
- **Turnstile:** approved, pending the designer's sign-off on the widget's placement.
- **Telegram notify-only:** approved. The approve/cancel buttons are removed.

The original questions follow for the record.

0. **Take v2 off `main`.** Today's v2 commit is the tip of `main`, which Pages deploys to production. Until it's removed, any v1 hotfix would also ship broken v2. Proposal: a `git revert` of `54d0283` on `main` (history is kept, and the result is byte-identical to the live v1), with v2 continuing on the `v2-backend` branch. This needs the owner's approval and someone with push access. It counts as a production deploy, even though it deploys exactly what's already live.
0b. **Recording cash at the gate.** Caretakers collect the balance on arrival, but as designed they can't record it, so stays would show PARTIALLY_PAID until the owner types the payment in. Options: give the Caretaker role a "record payment collected at gate" action (method CASH or GCASH, amount capped at the balance, logged under their account), or keep recording Admin-only.
1. **Migrated amount paid.** The Sheet only records the *required* deposit, not what was actually paid. For Booked and Done rows, should the import record a payment equal to DownPayment50 (marked "assumed"), the full TotalRate for Done, or nothing?
2. **Turnstile** on the booking form (§13 item 7): approve the small widget?
3. **Telegram notify-only** (§13 item 6): OK to lose the one-tap approve?

## 19. Left to the builder

File layout inside `functions/lib`, template HTML details, exact backoff numbers, page sizes, the import script's CSV parsing approach, test file organisation, and index tuning after real queries.

## 20. Secrets and configuration

All of these are set as Pages/Worker secrets or variables, never in the repo:
- `BREVO_API_KEY`, `OWNER_EMAIL`, `ADMIN_2FA_EMAIL`, `SENDER_EMAIL`, `SENDER_NAME`
- `TURNSTILE_SECRET_KEY` (secret) and `VITE_TURNSTILE_SITE_KEY` (public)
- `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`, `TELEGRAM_WEBHOOK_SECRET`
- `GEMINI_API_KEY`, `PUBLIC_SITE_URL`

`GATEPASS_KEY` (32 random bytes, base64) is added. `ADMIN_PASSWORD`, `STAFF_PIN`, `ADMIN_JWT_SECRET`, `PAYMONGO_*` and `VITE_GEMINI_API_KEY` are removed.
