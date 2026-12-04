# The Forts v2: Staff Dashboard (Plans 5b and 6) — Design

**Status:** draft for owner approval. The designer has not reviewed the screens yet. Her changes to look and layout fold in without changing this design, unless she changes what a screen does.

**Builds on:** `2026-12-03-theforts-v2-backend-design.md` (the "main spec"), especially §7 (data model), §9 (permissions), §10 (API), §11 (gatepass), §13 (calls) and §14 (frontend).

**Mockups:** the design canvas https://claude.ai/artifact/5UTSHGmiehtX6aYzSKywXS, boards 1–10. "Board N" below means that canvas board. The boards are mockups: the build reuses the existing portal's components and classes, not the boards' inline styles.

## 1. Intent

Staff run the whole resort from one dashboard at `/portal`, backed only by the v2 API.
- **Today:** the owner's portal (`src/admin/AdminPortal.jsx`, 1,525 lines) and the caretaker page (`src/pages/StaffOperationsPage.jsx`) still run on v2's password/PIN login and `localStoreFallback`.
- **After:** one sign-in with per-person accounts and 2FA for Admin. Tabs appear by permission. Every screen reads and writes D1 through the API that Plans 1–4 built.

The owner reviewed boards 1–10 on 2026-12-04 and 2026-12-05 and added five things not in the main spec:
- promo limits by days of the week (board 7);
- a gate "turn away" screen with reasons (board 4c);
- gate part payments, plus completing a stay that still owes money (board 8);
- click-a-month analytics with All time / Year / Custom filters (board 9);
- hand entry of past months from before the system (board 10).

## 2. Goals, non-goals, anti-goals

**Goals**
- Every board works against the real API, with the permission rules of main spec §9 enforced by the server.
- Close the Plan 5a handoffs:
  - delete `src/utils/localStoreFallback.js`, the demo PIN text and the "API unreachable" demo text;
  - make `src/api/client.js` treat a 204 response as success.
- The caretaker's phone flow (Arrivals, Gatepass, Inventory & POS) is usable one-handed on a 390 px screen.

**Non-goals**
- No change to the public site or the tracker. That was Plan 5a.
- Turnstile stays out of this plan; it waits on the designer.
- No migration from the Google Sheet. That is Phase 7.
- No per-night promo counting for multi-night stays. The owner deferred it.

**Anti-goals (a failure even if it works)**
- The portal no longer looks like the designer's portal: different colours, fonts, header, tab bar or card style.
- A screen trusts a price, a permission or a status sent by the browser.
- Hand-entered past months and real bookings are both counted for the same month.

## 3. Constraints

- **STRICTLY PRESERVE THE CURRENT DESIGN** (owner brief). New screens reuse the portal's existing header, tab bar, cards, inputs and buttons. The boards show the intended layout.
- **Free tier only.**
  - No new paid services.
  - One new dependency, `qr-scanner`, already approved in main spec §11.
- **Workers limits:** about 10 ms CPU per request on the free plan. Reports use SQL aggregates, one request per view.
- **Git:** work on `v2-backend` only. Each push needs the owner's approval, nothing goes to `main`, and there are no remote D1 changes without approval.
- Tests run under `node --test`. The frontend has no test runner: pure logic goes in plain `.js` modules with `node --test` tests, and JSX is checked in the browser on the preview.

## 4. Approaches

1. **Rewire the existing portal in place (chosen).**
   - `AdminPortal.jsx` becomes the unified dashboard shell: header, tab bar, sign-in.
   - Each tab moves into its own file under `src/admin/tabs/` as it is rewired.
   - The new screens become new components in the same folder, using the same classes.
   - `StaffOperationsPage.jsx`'s two tabs move in as tabs, and `/staff` redirects to `/portal`.
   - This keeps the design by construction and matches main spec §14.
2. **Build a fresh dashboard from the board HTML.** Rejected: the boards use inline styles, so the result would drift from the designer's components. That breaks the main constraint.
3. **Keep two portals (`/portal` for the owner, `/staff` for caretakers).** Rejected: main spec §14 decided on one dashboard, and permissions already decide what each person sees.

## 5. Screens and what each needs

"Exists" means the endpoint was built in Plans 1–4. "New" is specified in §6.

| Board | Screen | Server | Notes |
|---|---|---|---|
| 1 | Sign in + 2FA code | exists: `/api/auth/login`, `verify-2fa`, `recovery-code`, `me`, `logout`, `change-password` | Copy: "After 5 wrong tries, sign-in pauses for 15 minutes." A forced password change shows when `mustChangePassword` is set. "Use a recovery code" swaps the 6-digit box for the recovery code box. Recovery codes are created only by `scripts/create-admin.mjs`, as today; there is no dashboard screen for them. |
| 2 | Reservations + month calendar | exists: `GET /api/calendar?month=`, `GET /api/bookings`. New: filters `completed` and `unpaid` | The status filter offers Pending, Confirmed, Cancelled, Expired, **Completed** and **Has unpaid balance**. "Completed" is a filter on `completed_at`, not a status. A row shows "Completed · ₱X unpaid" in the orange `paidStyle` when completed with an outstanding balance. |
| 3 | Booking drawer | exists: `GET /api/bookings/:ref` (already includes the payment ledger, receipts list, add-ons and admissions), `GET .../activity`, `GET .../receipts/:id` (image), `POST .../payments`, `/confirm`, `/cancel`, `PATCH`, `POST /api/payments/:id/void` | Money only with `payments.view`, contact only with `bookings.view_contact`, notes only with `bookings.view_internal_notes`. The server already redacts; the UI hides empty sections. |
| 4a–4c | Gatepass (phone) | exists: `/api/gatepass/validate`, `/accept`, `/reject` | The scanner is `qr-scanner`, started only on "Scan". Reject sends `reason = "<chip>: <details>"`, 3–500 characters. Turning guests away never cancels the booking. |
| 5 | Create Booking | exists: `POST /api/bookings`, `POST /api/public/quote` for the live price | "Booked through" maps to `source` FACEBOOK, PHONE, WALK_IN, OTHER. A price override needs a reason and `bookings.override_price`. |
| 6 | Users & Roles | exists: `/api/users`, `/api/roles`, `/api/permissions`, reset-password, revoke-sessions, logins | Users in the system role (Admin) show as locked to anyone not in that role, matching the server rule. The permission grid is grouped by each permission's `tab`. |
| 7 | Promo codes with limits | exists: `/api/promos`. New: the `valid_days` column and a change to the date check | See §6.1. |
| 8 | Arrivals (phone) | exists: `GET /api/operations/arrivals`, `POST /api/bookings/:ref/payments`, `POST /api/bookings/:ref/complete`, `PATCH .../operations`, `/addons` | Stay badge (Arrived / Completed) and payment badge (Partially paid · ₱X due / Paid) are separate. Gate payments are CASH or GCASH up to the balance (`payments.record_gate`, enforced by the server). "Mark stay completed" with a balance owed asks "₱X is still unpaid. Complete anyway?" and then completes. |
| 9 | Analytics | New: `GET /api/analytics/finance` | See §6.3. |
| 10 | Add a past month | New: `/api/past-months` | See §6.2. |
| — | Website Builder, Inventory & POS | exists: `/api/packages`, `/api/settings`, `/api/promo-cards`, `/api/inventory` | No new screens. Rewire only. |

## 6. Server changes

### 6.1 Promo days and check-in date (Plan 5b)

- **Migration `0005`:** `ALTER TABLE promo_codes ADD COLUMN valid_days TEXT`.
  - NULL means every day.
  - Otherwise a comma list of ISO weekdays, e.g. `1,2,3,4` = Monday–Thursday (1 = Monday … 7 = Sunday).
  - The API validates it: unique values 1–7, sorted, and at least one.
- **`checkPromo` gets the check-in date.**
  - The date range and the days are both checked against the stay's **check-in date** (Manila).
  - This reverses Plan 2 decision D5 (booking date); see §7, item 1.
  - New message: "This promo code isn't valid for that day."
  - The check runs where `checkPromo` runs today: `/api/public/quote`, public create, staff create, and an edit that recalculates. All of these already know the check-in date.
  - Bookings that already carry promo terms keep them, per main spec §13.12.
  - The public site's UI doesn't change; it just shows the new message in its existing promo error.
- **Three limits, each optional:** number of uses (`max_uses`), date range (`valid_from`/`valid_until`) and days (`valid_days`). They combine: a code must pass every limit that is set.
- **The board's summary line** ("Valid every Mon, Tue … from Dec 1 to Dec 31, up to 50 uses") is built by a pure function shared by the board and the promo list.

### 6.2 Past months (Plan 6)

**Migration `0006`:**
```sql
CREATE TABLE past_months (
  month TEXT PRIMARY KEY,                -- 'YYYY-MM'
  revenue INTEGER NOT NULL CHECK (revenue >= 0),
  expenses INTEGER NOT NULL CHECK (expenses >= 0),
  created_by_user_id INTEGER REFERENCES users(id),
  updated_by_user_id INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE TABLE past_month_packages (
  month TEXT NOT NULL REFERENCES past_months(month) ON DELETE CASCADE,
  package_id TEXT NOT NULL REFERENCES packages(id),
  bookings INTEGER NOT NULL CHECK (bookings > 0),
  PRIMARY KEY (month, package_id)
);
```

**Endpoints:** permission `analytics.past_months` (new: "Enter past months", Analytics group).
- `GET /api/past-months` lists every entered month, newest first.
- `PUT /api/past-months/:month {revenue, expenses, packages: [{packageId, bookings}]}` creates or replaces the month in one batch, and is logged with before and after values.
- `DELETE /api/past-months/:month` is logged.

**Rules:**
- The month must be a real month before the current Manila month.
- Packages may be inactive, since old packages count. Total bookings is the sum of the package counts, and is not stored.
- **No double counting:** saving is refused (409 `MONTH_HAS_BOOKINGS`, "This month already has bookings in the system") if any booking with `status = 'CONFIRMED'` has a check-in date in that month. That includes Sheet bookings migrated in Phase 7.
- The reverse also holds: the Phase 7 import reports any month that has both, for the owner to pick one.
- **If a month has both anyway** (say a backdated booking is added later), **the hand entry wins.**
  - The report uses only the `past_months` row for that month, so nothing is counted twice.
  - The response adds `ignoredBookings: N`, and the page shows "N bookings in this month aren't counted because it was entered by hand".
  - The bookings endpoints (Plans 2–3) are not changed.
- **Expenses dated in a hand-entered month** are refused by `POST`/`PATCH /api/expenses`: 409 `MONTH_ENTERED_BY_HAND`, "This month was entered by hand; change its Expenses total instead". The report rule above covers anything older.

### 6.3 Finance report (Plan 6)

`GET /api/analytics/finance?from=YYYY-MM&to=YYYY-MM` (permission `analytics.finance`) returns:
```
{ years: [2026, 2025],             // every year that has data, newest first; drives the Year dropdown
  months: [{ month, source: 'system'|'hand', revenue, upgrades, pos, expenses,
             expenseCount, bookings, packages: [{ packageId, name, bookings, revenue|null }] }] }
```

**How a system month is counted** (main spec §13.8): confirmed bookings by check-in month.
- `revenue` = Σ `final_price`. It already includes upgrades and extras.
- `upgrades` = Σ `upgrade_amount`. Shown as a part of revenue, never added again.
- `pos` = Σ `onsite_addons_total`.
- `expenses` = Σ `expenses.amount` by `expense_date` month.

**Hand months** come from `past_months`, with `upgrades`/`pos` null and package revenue null.

**The page computes everything else from that one response**, with no further request:
- the four cards for the whole range or one clicked month;
- the bar chart;
- the package table.

**Cards:**
- Gross Confirmed Revenue = revenue.
- Upgrades & POS = upgrades + pos. It shows "—" when every month in view is hand-entered.
- Expenses = expenses.
- **True Net Profit = revenue + pos − expenses.** Upgrades are already inside revenue. The board 9 sample adds them twice; the build must not.

**Filters:**
- **All time:** from the first month with data to the current month.
- **Year:** a dropdown filled from `years`. 2027 appears by itself once it has data.
- **Custom dates:** the range is rounded out to whole months.
- "This month" and "Last month" are gone; clicking a bar replaces them.

**Cost:** a single `GROUP BY` month (and month, package) over at most about 30 months. Index `bookings(status, check_in_date)` exists.

The old `functions/api/admin/analytics.js` (v2 statuses) is deleted in Plan 6, along with the old Analytics tab code that calls it. The current, partial month counts in every view.

### 6.4 Bookings list filters (Plan 5b)

`GET /api/bookings` adds two filters:
- `completed=1`: `completed_at IS NOT NULL`.
- `unpaid=1`: stays that have **started or finished** and still owe money. That is `status = 'CONFIRMED'` and `final_price + onsite_addons_total - amount_paid > 0`, and at least one of these:
  - `completed_at IS NOT NULL`;
  - an unreversed ACCEPTED admission exists;
  - the check-in date is on or before today (Manila).

  Future bookings that have only paid the deposit are not "unpaid"; that is normal.

Both need `bookings.view`, and `unpaid` also needs `payments.view` (403 otherwise). List items already carry `completedAt` and `money.outstanding`.

### 6.5 Expenses (Plan 6)

`GET/POST/PATCH/DELETE /api/expenses` as in main spec §10, with categories from the code list in §7.4.

The existing "Log Resort Expense" form stays as it is. Its category list switches to the spec's list: Maintenance, Repairs, Electricity, Water, Internet, Cleaning, Staff, Pool maintenance, Equipment, Other.

## 7. Calls I made (the owner can reverse any)

1. **Promo date checks use the check-in date**, reversing D5. A December-only promo should mean December stays, and the days limit only makes sense on the stay date.
2. **"Completed" and "Has unpaid balance" are list filters, not statuses.** Statuses stay PENDING, CONFIRMED, CANCELLED and EXPIRED, so nothing in Plans 2–4 changes.
3. **Completing with money owed is warn-then-allow** (owner chose B on 2026-12-04). The warning lives in the page; the server's complete endpoint is unchanged.
4. **Past months:** one entry per month, and saving again replaces it. Total bookings is the sum of the package counts. A month with real confirmed bookings can't be hand-entered.
5. **Net profit keeps today's card formula** (revenue + POS − expenses), not main spec §13.8's cash-based estimate. The card is the designer's, and hand months have no payment data. Cash collected stays available in the CSV export.
6. **Plan split:**
   - **Plan 5b** is the dashboard shell, sign-in, boards 1–8, Website Builder and Inventory & POS rewiring, and §6.1 and §6.4.
   - **Plan 6** is boards 9–10, §6.2, §6.3, §6.5 and exports.
   - Between the two, the Analytics tab shows the existing error notice on the preview. Nothing reaches production until Phase 8.
7. **New permission `analytics.past_months`.** It is separate from `expenses.manage`, because past months include revenue. Admin has it automatically.
8. **"Has unpaid balance" means stays that started or finished owing money**, not every booking with a deposit-only balance (§6.4).
9. **A hand-entered month always wins over system data for that month.** Expenses can't be logged into one (§6.2).

## 8. Questions for the owner

1. **RIVERSIDE500:** its card says Mon–Thu, but the code currently has no day limit. Should it get days Mon–Thu (`1,2,3,4`), or should the card text change?
2. **Which months does the Google Sheet already cover?** Months covered by the Sheet will come in through the Phase 7 import and can't also be hand-entered (§6.2). Hand entry is only for months before the Sheet.

## 9. Left to the builder

- File split inside `src/admin/tabs/`.
- Component names.
- How the calendar dots group statuses.
- The scanner's camera-switch control.
- Exact validation messages, other than those quoted here.
- Page sizes, and the order of tabs for roles with partial access.
