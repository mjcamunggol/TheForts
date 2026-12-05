# The Forts API reference

Terse route list, built from `functions/api/**` handler headers and spec section 10 (`docs/superpowers/specs/2026-12-03-theforts-v2-backend-design.md`). Plan 6 added `/api/analytics/finance`, `/api/expenses`, `/api/exports/*` and `/api/past-months`.

## Conventions

- **Session.** Staff sign in with `POST /api/auth/login`. The server sets an HttpOnly, Secure, SameSite=Strict cookie `__Host-forts_session`. Send it with every staff request (browser: `credentials: same-origin`). No Authorization header or browser storage is used. The 2FA step uses a short-lived `__Host-forts_2fa` cookie.
- **CSRF.** Every `POST`, `PUT`, `PATCH` and `DELETE` under `/api/` (except `/api/webhooks/`) must carry `Origin` equal to the site origin and the header `X-Forts-Request: 1`. Otherwise: 403 `CSRF_FAILED`. `GET` needs neither.
- **Bodies.** JSON in and out. Invalid JSON, or a body that is not an object: 400 `BAD_REQUEST`. Too large: 413 `BAD_REQUEST`.
- **Errors.** `{ "error": { "code", "message", "details" } }`. Statuses: 400, 401, 403, 404, 409, 422, 429, 500, 503.
- **Common errors on every staff route.** 401 `UNAUTHENTICATED` (no session). 403 `FORBIDDEN` (missing permission). 403 `PASSWORD_CHANGE_REQUIRED` (only `me`, `change-password`, `logout` work until the password is changed). 422 `VALIDATION` (bad input; `details.field`). 500 `INTERNAL`. These are not repeated below.
- **Lists.** `?page=&pageSize=`, returning `{ items, page, pageSize, total }` unless noted.
- **Idempotency.** `Idempotency-Key` header on public booking create, staff booking create and payment record. A retry returns the original result. A reused key with different input: 409 `IDEMPOTENCY_CONFLICT`.
- **Money.** Whole pesos (integers). The server computes every price and total.
- **Dates.** Day keys `YYYY-MM-DD`, months `YYYY-MM`, all Manila time.

Permission "Admin" below means the system role (`role.isSystem`).

## Public (no login)

| Route | Body / query | Response | Errors |
|---|---|---|---|
| `GET /api/public/bootstrap` | none | public CMS keys, active packages, promo cards, promo on/off, taken blocks (18 months) | |
| `GET /api/public/availability` | `?from&to` | `{ takenBlocks }` | 422 |
| `GET /api/public/photos/:slot/:id` | none | the stored photo bytes (immutable cache) | 404 `NOT_FOUND` (also when photo storage is not set up) |
| `POST /api/public/quote` | `{ packageId, checkInDate, nights, guestCount, roomTierLevel, extras, promoCode }` | `{ quote, available }` | 422 `PROMO_INVALID`, `TOO_SOON` (stay starts in under 24 h), 429 `RATE_LIMITED` |
| `POST /api/public/bookings` | quote fields + guest details, `remarks`, `turnstileToken`; optional `Idempotency-Key` | 201 `{ reference, trackerUrl, finalPrice, requiredDeposit, expiresAt }` | 403 `BOT_CHECK_FAILED`, 422 `TOO_SOON`, 409 `SLOT_TAKEN`, `PROMO_LIMIT`, `IDEMPOTENCY_CONFLICT`, 429 `RATE_LIMITED` |
| `GET /api/public/track` | `?code=FORTS-######` | guest-safe booking view | 429 |
| `POST /api/public/track/lookup` | `{ reference, phone }` | `{ message }` (same answer whether or not matched; re-emails tracker link) | 429 `RATE_LIMITED` |
| `POST /api/public/track/receipt` | `{ code, image, method, reference? }` | 201 `{ receiptsUploaded }` | 409 `RECEIPT_LIMIT`, 413 `RECEIPT_TOO_LARGE`, 429 |
| `POST /api/public/track/waiver` | `{ code, signerName }` | `{ waiverSignedAt }` | 409 `ALREADY_SIGNED`, 429 |
| `GET /api/public/qr.png` | `?code=FORTS-######` | PNG of the gatepass QR (live bookings only) | 429 |
| `POST /api/public/chat` | `{ messages, fallbackSystemPrompt }` | `{ status: 'success', reply }`, or `{ status: 'no_key' }` / `{ status: 'error' }` | 429 `RATE_LIMITED` |

## Auth

| Route | Permission | Body | Response | Errors |
|---|---|---|---|---|
| `POST /api/auth/login` | none | `{ username, password }` | session cookie, or `{ step: '2fa', sentTo }` plus the 2FA cookie | 401 `INVALID_CREDENTIALS`, 429 `LOCKED`, 503 `EMAIL_FAILED` (2FA cookie still set, recovery code works) |
| `POST /api/auth/verify-2fa` | 2FA cookie | `{ code }` | signs in | 401 `INVALID_CODE`, 422 |
| `POST /api/auth/recovery-code` | 2FA cookie | `{ code }` | signs in; the code is used up | 401 `INVALID_CODE`, 422 |
| `POST /api/auth/logout` | none | none | `{ ok }`; always 200, clears the cookie | |
| `GET /api/auth/me` | signed in | none | `{ user, role: { id, name, isSystem }, permissions }` | |
| `POST /api/auth/change-password` | signed in | `{ currentPassword, newPassword }` | `{ ok }` | 401 `INVALID_CREDENTIALS`, 429 `LOCKED` (a wrong current password counts as a failed login; sign-in is rate-limited) |

## Bookings

| Route | Permission | Body / query | Response | Errors |
|---|---|---|---|---|
| `GET /api/bookings` | `bookings.view` | `?q&status&paymentStatus&source&category&from&to&completed=1&unpaid=1&ended=1&page&pageSize` (`ended=1`: confirmed, not completed, checking out by today) | `{ items, page, pageSize, total }`; money only with `payments.view` | |
| `POST /api/bookings` | `bookings.create` (+ gate per optional field: `bookings.confirm`, `payments.record`, `bookings.override_price`, `bookings.view_internal_notes`, `bookings.edit`, `bookings.override_deposit`) | staff create; optional `Idempotency-Key` | 201 booking (200 on replay) | 403, 409 `SLOT_TAKEN`, `PROMO_LIMIT`, `IDEMPOTENCY_CONFLICT`, 422 `DEPOSIT_REQUIRED`, `EVENT_NOT_QUOTED` |
| `GET /api/bookings/:ref` | `bookings.view` | none | booking; payments, receipts and promo redemption with `payments.view` | 404 |
| `PATCH /api/bookings/:ref` | `bookings.edit` (+ field gates as above) | any of details, dates, guests, extras, expiry, price override with reason, internal notes | `{ booking }` | 404, 409 `CONFLICT`, `INVALID_STATE`, `PROMO_LIMIT`, `SLOT_TAKEN`, 422 `NO_CHANGES` |
| `POST /api/bookings/:ref/confirm` | `bookings.confirm` | `{ overrideReason? }` | `{ reference, status, confirmedAt }` | 403, 404, 409 `CONFLICT`, `INVALID_STATE`, `PROMO_LIMIT`, 422 `DEPOSIT_REQUIRED`, `EVENT_NOT_QUOTED` |
| `POST /api/bookings/:ref/cancel` | `bookings.cancel` | `{ reason }` | `{ reference, status }` | 404, 409 `CONFLICT`, `INVALID_STATE` |
| `POST /api/bookings/:ref/complete` | `operations.complete` | none | `{ reference, completedAt }` | 409 `ALREADY_COMPLETED`, `INVALID_STATE`, 422 `NOT_STARTED` |
| `GET /api/bookings/:ref/activity` | `bookings.view` | `?page` | `{ items, page, pageSize, total }`; details redacted per permission | 404 |
| `GET /api/calendar` | `calendar.view` | `?month=YYYY-MM` | `{ month, days, bookings }` | |

## Payments and add-ons

| Route | Permission | Body | Response | Errors |
|---|---|---|---|---|
| `POST /api/bookings/:ref/payments` | `payments.record`, or `payments.record_gate` (cash/GCash, not refunds); refunds need `payments.refund` | `{ kind, amount, method, reference, paidOn, notes }` | 201 payment and totals (200 on replay) | 403, 404, 409 `INVALID_STATE`, `CONFLICT`, `IDEMPOTENCY_CONFLICT`, 422 `AMOUNT_EXCEEDS_BALANCE`, `REFUND_EXCEEDS_PAID`, `METHOD_NOT_ALLOWED` |
| `POST /api/payments/:id/void` | `payments.void` | `{ reason }` | `{ reference, ...totals }` | 404, 409 `ALREADY_VOIDED` |
| `GET /api/bookings/:ref/receipts/:id` | `payments.view` | none | the receipt image | 404 |
| `POST /api/bookings/:ref/addons` | `pos.add` | `{ itemKey, qty }` (price from the server catalog); optional `Idempotency-Key` header | 201 `{ addon, ...totals }`; a repeated key returns the first sale with 200 | 409 `INVALID_STATE`, 409 `IDEMPOTENCY_CONFLICT`, 422 `UNKNOWN_ITEM` |

## Operations, inventory and gatepass

| Route | Permission | Body / query | Response | Errors |
|---|---|---|---|---|
| `GET /api/operations/arrivals` | `operations.view` | `?from=YYYY-MM-DD` | the week's live bookings | |
| `PATCH /api/bookings/:ref/operations` | `operations.update` | `{ checklist?, floaterDepositStatus? }` | `{ reference, checklist, floaterDepositStatus }` | 409 `INVALID_STATE`, 422 `INVALID_INPUT` |
| `GET /api/inventory` | `inventory.view` | none | `{ items }` | |
| `PATCH /api/inventory/:key` | `inventory.manage` | `{ stockCount?, lowStockThreshold?, itemName?, unitLabel? }`, or `{ stockChange }` alone (whole number −1000…1000, not 0; added to the current count, never below 0) | the item | 404, 409 `BUSY`, 422 `INVALID_INPUT` |
| `POST /api/gatepass/validate` | `gatepass.validate` | `{ code }` | verdict, booking summary, collectible balance if permitted; no side effects | 429 |
| `POST /api/gatepass/accept` | `gatepass.accept` | `{ code, guestsAdmitted }` | 201 `{ admission, booking }` | 404, 409 `ALREADY_ADMITTED`, `INVALID_STATE`, 422 `INVALID_INPUT`, `OUTSIDE_WINDOW` |
| `POST /api/gatepass/reject` | `gatepass.reject` | `{ code?, reference?, reason }` | 201 `{ rejected, reference }` | 422 `INVALID_INPUT` |
| `POST /api/bookings/:ref/admissions/:id/reverse` | `gatepass.reverse` | `{ reason }` | `{ admissionId, reversedAt }` | 404, 409 `ALREADY_REVERSED`, 422 `INVALID_INPUT` |

## Site admin

| Route | Permission | Body | Response | Errors |
|---|---|---|---|---|
| `GET /api/packages` | `site.manage` | none | `{ items }` (inactive included) | |
| `PUT /api/packages` | `site.manage` | edited prices and content | `{ items }` | 422 `UNKNOWN_PACKAGE` |
| `GET /api/settings` | `site.manage` | none | `{ items: { key: value } }` | |
| `PUT /api/settings` | `site.manage` | `{ key, value }` | `{ key, value }` | 422 `UNKNOWN_SETTING` (incl. `site_photos`), `USE_PROMOS_ENDPOINT`. `rooms`: all 4 room ids; only name (1-200), subtitle, tagline (0-200), capacity (text, 0-200 chars) change. `amenities`: all 6 ids; title (1-80), tag (0-80), description (1-500). `mattress_fees`: `{single,double}` ints 0-10000 |
| `POST /api/photos/:slot` | `site.manage` | raw JPEG, PNG or WebP bytes, at most 1.5 MB | `{ slot, key, url }` | 404 `NOT_FOUND`, 413 `PHOTO_TOO_LARGE`, 422 `VALIDATION`, 503 `PHOTOS_UNAVAILABLE` |
| `DELETE /api/photos/:slot` | `site.manage` | none | `{ slot }` (restores the built-in photo; empty slot is a no-op) | 404 `NOT_FOUND`, 503 `PHOTOS_UNAVAILABLE` |
| `GET /api/promos` | `promos.view` | none | codes (with redeemed flag) and the global switch | |
| `POST /api/promos` | `promos.manage` | promo fields | 201 `{ id }` | 409 `PROMO_CODE_TAKEN` |
| `PATCH /api/promos/:id` | `promos.manage` | any promo field | `{ ok }` | 404, 409 `PROMO_CODE_TAKEN`, `PROMO_REDEEMED`, 422 `PROMO_REDEEMED` |
| `DELETE /api/promos/:id` | `promos.manage` | none | `{ ok }` (a redeemed code is never deleted) | 404, 409 `PROMO_REDEEMED` |
| `PUT /api/promos/system` | `promos.manage` | `{ enabled }` | `{ enabled }` | |
| `GET /api/promo-cards` | `promos.view` | none | `{ items }` | |
| `POST /api/promo-cards` | `promos.manage` | card fields | 201 `{ id }` | 422 `UNKNOWN_PROMO` |
| `PATCH /api/promo-cards/:id` | `promos.manage` | any card field | `{ ok }` | 404 |
| `DELETE /api/promo-cards/:id` | `promos.manage` | none | `{ ok }` | 404 |
| `GET /api/email-outbox` | `settings.manage` | `?page` | emails that gave up (DEAD) or are out of attempts | |

## Users and roles

| Route | Permission | Body | Response | Errors |
|---|---|---|---|---|
| `GET /api/users` | `users.manage` | none | users with role and last login | |
| `POST /api/users` | `users.manage` | new user fields | 201 `{ id }` | 409 `USERNAME_TAKEN` |
| `PATCH /api/users/:id` | `users.manage` | `{ displayName?, email?, roleId?, isActive? }` | `{ ok }`; role or active change revokes the user's sessions | 403 `SELF_CHANGE`, 404, 409 `LAST_ADMIN` |
| `POST /api/users/:id/reset-password` | `users.manage` | `{ password, requireChange = true }` | `{ ok }` | 404 |
| `POST /api/users/:id/revoke-sessions` | `users.manage` | none | `{ revoked }` | 404 |
| `GET /api/users/:id/logins` | `users.manage` | `?page` | login history | 404 |
| `GET /api/roles` | `roles.manage` | none | roles with permissions and user counts | |
| `POST /api/roles` | `roles.manage` | `{ name, requires2fa?, permissions }` | 201 `{ id }` | 409 `ROLE_NAME_TAKEN`, 422 `UNKNOWN_PERMISSION` |
| `PATCH /api/roles/:id` | `roles.manage` | `{ name?, requires2fa?, permissions? }` | `{ ok }` | 403 `SYSTEM_ROLE`, `SELF_CHANGE`, 404, 409 `ROLE_NAME_TAKEN` |
| `DELETE /api/roles/:id` | `roles.manage` | none | `{ ok }` | 403 `SYSTEM_ROLE`, 404, 409 `ROLE_IN_USE` |
| `GET /api/permissions` | `roles.manage` | none | `{ items }` (the catalog) | |
| `GET /api/activity` | `audit.view` | `?entityType&entityId&bookingId&page` | `{ items, page, pageSize, total }` | |

## Finance (Plan 6)

### `GET /api/analytics/finance`
- Permission: `analytics.finance`.
- Query: `?from=YYYY-MM&to=YYYY-MM`. Both or neither (neither returns every month with data). At most 120 months. `from` must not be after `to`.
- Response: `{ years: [number], months: [month] }`.
  - `years` lists every year with data, newest first, whatever range was asked for.
  - Each month is one of two shapes: `source: 'system'` or `source: 'hand'`.
    - `system`: `{ month, source, revenue, upgrades, pos, expenses, expenseCount, bookings, ignoredBookings: 0, packages: [{ packageId, name, bookings, revenue }] }`. Revenue counts CONFIRMED bookings by check-in month. Upgrades are already inside revenue.
    - `hand`: same keys, but `upgrades`, `pos` and `expenseCount` are `null`, and each package's `revenue` is `null`. `ignoredBookings` is the number of confirmed bookings in that month that were not counted.
  - A hand-entered month replaces the system figures for that month. It is never added to them.
  - The range ends at the current Manila month when `to` is omitted.
  - With no data and no `from`, the response is `{ years: [], months: [] }`.
- Net profit is computed by the page as revenue + pos - expenses.
- Errors: 422 `VALIDATION` (`from` or `to` not a month, one missing, reversed, or over 120 months).

### `GET /api/expenses`
- Permission: `expenses.view`.
- Query: `?from=YYYY-MM-DD&to=YYYY-MM-DD&page&pageSize` (pageSize up to 200, default 50).
- Response: `{ items: [{ id, expenseDate, category, description, amount, isRecurring }], total, page, pageSize, categories }`. Newest first. `categories` is the single list the page uses: Maintenance, Repairs, Electricity, Water, Internet, Cleaning, Staff, Pool maintenance, Equipment, Other.
- Errors: 422 `VALIDATION`.

### `POST /api/expenses`
- Permission: `expenses.manage`.
- Body: `{ expenseDate, category, description?, amount, isRecurring? }`. `expenseDate` is not in the future (Manila). `category` is one of the list. `description` up to 200 characters. `amount` is a whole number from 1 to 10,000,000.
- Response: 201 `{ item }`.
- Errors: 409 `MONTH_ENTERED_BY_HAND` (that month holds a hand-entered total; change its Expenses total instead), 422 `VALIDATION`.

### `PATCH /api/expenses/:id`
- Permission: `expenses.manage`. Body: any of the POST fields, validated the same way. Response: `{ item }`.
- Errors: 404 `NOT_FOUND`, 409 `MONTH_ENTERED_BY_HAND`, 422 `VALIDATION`.

### `DELETE /api/expenses/:id`
- Permission: `expenses.manage`. Response: `{ ok }`. Errors: 404 `NOT_FOUND`.

### `GET /api/exports/bookings.csv`
- Permission: `exports.download`.
- Query: `?cursor=<last id>`. 500 bookings per request, id ascending.
- Response: `text/csv`, `Cache-Control: no-store`. The header row is only in the first page (no cursor). When more pages remain the response header `X-Next-Cursor` holds the cursor for the next request. Cells that start with `=`, `+`, `-` or `@` are neutralised.
- Columns: reference, guest_name, status, source, created_at, check_in_date, check_out_date, package, room_tier, guest_count, completed_at. Plus guest_phone and guest_email with `bookings.view_contact`. Plus final_price, amount_paid, outstanding, payment_status, promo_code, discount_amount with `payments.view`.

### `GET /api/exports/backup.json`
- Admin only (system role). Not a permission key. Others get 403 `FORBIDDEN`.
- No query: `{ tables: [names] }`.
- `?table=<name>&cursor=<last rowid>`: `{ table, rows, nextCursor }`, 500 rows per request. `nextCursor` is `null` on the last page. Unknown table: 422 `VALIDATION`.
- Never includes sessions, recovery codes, auth challenges, rate limits, password hashes or receipt image bytes.

### Past months (hand-entered months)
No page uses these in the staff dashboard. The routes remain for the owner's one-time loading of old-month figures.

| Route | Permission | Body | Response | Errors |
|---|---|---|---|---|
| `GET /api/past-months` | `analytics.past_months` | none | `{ items: [{ month, revenue, expenses, bookings, packages: [{ packageId, name, bookings }], updatedAt }], packages: [{ id, name, isActive }] }` | |
| `PUT /api/past-months/:month` | `analytics.past_months` | `{ revenue, expenses, packages: [{ packageId, bookings }] }`. Revenue and expenses 0 to 100,000,000. At most 30 packages, none repeated, bookings 1 to 10,000 | `{ item }`. Creates or replaces the month | 409 `MONTH_HAS_BOOKINGS`, 422 `VALIDATION` (month not before the current Manila month, or an unknown package) |
| `DELETE /api/past-months/:month` | `analytics.past_months` | none | `{ ok }` | 404 `NOT_FOUND` |

## Webhooks

`POST /api/webhooks/telegram` requires the `X-Telegram-Bot-Api-Secret-Token` header and is exempt from the CSRF rule. Its handler is not in `functions/api` at this commit.
