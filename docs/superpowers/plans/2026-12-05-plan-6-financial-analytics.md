# Plan 6: Financial Analytics Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the placeholder Analytics tab with a working finance report (board 9), hand entry for months before the system (board 10), a real expenses API, and the bookings CSV and backup exports.

**Architecture:**
- **Server:** four new Pages Functions areas: `/api/past-months`, `/api/expenses`, `/api/analytics/finance` and `/api/exports/*`. They sit on migration `0006`. Each write is one `db.batch()` with its `logStmt` row, as in Plans 1–4.
- **Report:** the finance endpoint returns every month of the requested range in one response. The page filters, sums and charts it with pure helpers in `src/admin/lib/finance.js`, so clicking bars and switching filters never sends another request.
- **Cleanup:** the old v1 `functions/api/admin/analytics.js` and `functions/lib/auth.js` are deleted.

**Tech Stack:** Cloudflare Pages Functions + D1 (SQLite), React 19 + Vite + Tailwind, `node --test`.

**Spec:**
- `docs/superpowers/specs/2026-12-05-plan-5b-staff-dashboard-design.md` §6.2 past months, §6.3 finance report, §6.5 expenses, §7 calls 4–9, boards 9–10. Owner-approved 2026-12-05.
- `docs/superpowers/specs/2026-12-03-theforts-v2-backend-design.md` §10 API list (expenses, exports), §13.8 reporting periods, roadmap phase 6.
- Boards: `docs/superpowers/mockups/plan-5b/AnalyticsFilter.dc.html` (board 9) and `PastMonths.dc.html` (board 10).

## Global Constraints

- **STRICTLY PRESERVE THE CURRENT DESIGN.** `src/admin/tabs/AnalyticsTab.jsx` keeps its markup and classes:
  - header card with "Official Financial Statement", the **Export CSV** and **Print / Save PDF** buttons;
  - four cards (the fourth on navy);
  - the monthly bar chart;
  - "Revenue Breakdown by Resort Package" table;
  - "Log Resort Expense (For Net Profit)" form.

  Only the data, the filter row and the board 9/10 additions change.
- **Copy from the boards, verbatim:**
  - `+ Add past month (revenue & expenses)`, `All time`, `Custom dates`, `From`, `To`, `Show`;
  - card labels: `Gross Confirmed Revenue`, `Upgrades & POS Add-Ons`, `Logged Resort Expenses`, `True Net Profit` with the subline `Revenue + add-ons − expenses`;
  - board 10: `← Back to reports`, `Past records`, `Add a past month`, `For months before the new system. Enter the month's totals; they show in the reports next to the real bookings.`, `Month`, `Revenue ₱`, `Packages booked this month`, `bookings`, `Expenses ₱`, `Save month`, `Past months entered`, `One entry per month. Saving a month that's already here replaces it.`
- **True Net Profit = revenue + pos − expenses.** Upgrades are already inside revenue and are never added again (design §6.3; board 9's sample adds them twice, and the build must not).
- **The server decides money.** The page never computes a figure that is sent to the server. Revenue and expense totals come from `/api/analytics/finance`.
- **Expense categories, exactly and in this order:** `Maintenance`, `Repairs`, `Electricity`, `Water`, `Internet`, `Cleaning`, `Staff`, `Pool maintenance`, `Equipment`, `Other`. They are defined once in `functions/lib/expenses.js` and served to the page; the page never keeps its own copy.
- **Months are Manila months.** Use `manilaToday()` on the server and `manilaMonth()` (`src/admin/lib/portal.js`) in the browser. Never `toISOString()` for a date key.
- **Errors use the 5b ruling:**
  - 401 → `onSignedOut(true)`;
  - 403 with code FORBIDDEN → "You don't have permission to do that.";
  - anything else → the server's `error.message`, via `errorText(res)` from `src/admin/lib/portal.js`.
  - Never `alert()`.
- **All requests go through `api()`** in `src/api/client.js`: cookies only. No localStorage, sessionStorage or Authorization headers.
- **Busy state:** every button that changes data disables itself while its request is in flight.
- **Free tier only.** No new npm packages. Exports are paged at 500 rows per request, so no request exceeds the 10 ms CPU budget (main spec §10).
- **Git:** commit on `v2-backend`. Never push, never touch `main`, never run `wrangler d1 … --remote`, never deploy.
- **Tests:** `npm test` passes after every task. `npm run lint` and `npm run build` pass after every task that touches `src/`.

## Review Focus

1. **A month with both a hand entry and confirmed bookings** (a backdated booking added later): the report must count only the hand entry and say how many bookings it ignored. Nothing is counted twice. Test: Task 3 `hand month wins and reports ignoredBookings`.
2. **Year boundaries and the current partial month:**
   - "All time" ends at the current Manila month, even on Jan 1 at 07:00 Manila (still Dec 31 in UTC).
   - A custom range of Dec 15 – Jan 10 becomes Dec–Jan.

   Tests: Task 5 `allTimeRange`, `roundToMonths`; Task 3 `range ends at the Manila month`.
3. **Hand-entering the current or a future month, or a month that already has confirmed bookings,** is refused with a clear message. Test: Task 1 `PUT refuses current month`, `PUT refuses MONTH_HAS_BOOKINGS`.
4. **CSV cells that start with `=`, `+`, `-` or `@`** (a guest named "=HYPERLINK(…)") must not run as formulas in Excel or Sheets. Also, a role without `bookings.view_contact` or `payments.view` must not get those columns. Tests: Task 4 `csvCell neutralises formulas`, `bookings.csv omits contact and money without permission`.
5. **The backup never contains secrets:** password hashes, sessions, recovery codes, auth challenges, rate limits and receipt image bytes. Test: Task 4 `backup.json never returns secrets`.

---

## File map

| File | Task | Responsibility |
|---|---|---|
| `db/migrations/0006_past_months.sql` | 1 | `past_months`, `past_month_packages` (design §6.2 SQL verbatim) |
| `functions/lib/permissions.js` | 1 | adds `analytics.past_months` |
| `functions/lib/pastMonths.js` | 1 | validation, `pastMonthOut`, `isHandMonth(db, month)` |
| `functions/api/past-months/index.js`, `[month].js` | 1 | GET list; PUT/DELETE one month |
| `functions/lib/expenses.js` | 2 | `EXPENSE_CATEGORIES`, field spec, `expenseOut` |
| `functions/api/expenses/index.js`, `[id].js` | 2 | GET/POST; PATCH/DELETE |
| `functions/lib/finance.js` | 3 | `financeReport(db, {from, to})` |
| `functions/api/analytics/finance.js` | 3 | the endpoint |
| `functions/lib/csv.js` | 4 | `csvCell`, `csvRow` |
| `functions/api/exports/bookings.csv.js`, `backup.json.js` | 4 | paged exports |
| `src/admin/lib/finance.js` | 5 | pure report helpers for the page |
| `src/admin/tabs/AnalyticsTab.jsx` | 6 | board 9 on the new data |
| `src/admin/tabs/PastMonthsView.jsx` | 7 | board 10 |
| `API.md`, `docs/superpowers/plans/plan-6-smoke.md` | 8 | docs and the owner smoke list |

Deleted in Task 3: `functions/api/admin/analytics.js` and `functions/lib/auth.js` (its only caller).

---

### Task 1: Past months (migration 0006 + API)

**Files:**
- Create: `db/migrations/0006_past_months.sql`, `functions/lib/pastMonths.js`, `functions/api/past-months/index.js`, `functions/api/past-months/[month].js`, `test/api/pastMonths.test.js`
- Modify: `functions/lib/permissions.js`, `test/unit/permissions.test.js`, `src/admin/lib/portal.js` (the analytics tab's `any` list gains `analytics.past_months`)

**Interfaces:**
- Produces:
  - `isHandMonth(db, month: 'YYYY-MM') → Promise<boolean>`, used by Task 2.
  - The `past_months` / `past_month_packages` tables, used by Task 3.
  - `GET /api/past-months` → `{ items: [{ month, revenue, expenses, bookings, packages: [{ packageId, name, bookings }], updatedAt }], packages: [{ id, name, isActive }] }`. `items` are newest month first; `bookings` = sum of the package counts. `packages` is every package, inactive included, for the form's checkboxes, because `/api/packages` needs `site.manage`. Used by Task 7.
  - `PUT /api/past-months/:month {revenue, expenses, packages: [{packageId, bookings}]}` → `{ item }` in the same shape.
  - `DELETE /api/past-months/:month` → `{ ok: true }`.
- Permission: `p('analytics.past_months', 'Analytics', 'Enter past months', 'Enter revenue, bookings and expenses for months before the new system')`, placed right after `analytics.finance`. The system role gets it automatically (`session.js` skips the permission lookup for `is_system`).

- [ ] **Step 1: Write the failing tests** in `test/api/pastMonths.test.js`. Use `createTestDb`, `staffCookie` and `fixedClock('2026-12-06T02:00:00.000Z')`:
  - `PUT creates a month and GET lists it`:
    - PUT `2025-07` `{revenue: 182000, expenses: 41000, packages: [{packageId: <seeded id>, bookings: 6}, {packageId: <another>, bookings: 3}]}` → 200.
    - GET returns `items[0]` with `month: '2025-07'`, `bookings: 9`, and both packages with their names. GET's `packages` includes an inactive package.
  - `PUT again replaces the month`: the second PUT with one package leaves exactly one `past_month_packages` row, and `created_by_user_id` is unchanged.
  - `PUT refuses current month`: `2026-12` → 422 `VALIDATION`, `details.field === 'month'`.
  - `PUT refuses future, malformed and impossible months`: `2027-01`, `2025-13` and `July` each → 422.
  - `PUT refuses MONTH_HAS_BOOKINGS`: seed a CONFIRMED booking with check-in `2025-08-10`, then PUT `2025-08` → 409 `MONTH_HAS_BOOKINGS` with message `This month already has bookings in the system`. A PENDING or CANCELLED booking does not block.
  - `PUT validates numbers and packages`:
    - `revenue: -1`, `revenue: 1.5`, or a `bookings: 0` package → 422.
    - An unknown packageId → 422 with `details.field === 'packages'`.
    - A duplicate packageId → 422.
    - An inactive package is accepted.
  - `DELETE removes the month and logs it`: 200, the row is gone, and `activity_log` has `PAST_MONTH_DELETED`. DELETE of a missing month → 404.
  - `PUT logs before and after`: `activity_log` gets `PAST_MONTH_SAVED`, with `details.before` null on create and the old values on replace.
  - `needs analytics.past_months`: a cookie with only `analytics.finance` → 403 on GET, PUT and DELETE.
- [ ] **Step 2: Run** `node --test test/api/pastMonths.test.js`. Expected: FAIL (module not found).
- [ ] **Step 3: Implement.**
  - Write the migration exactly as in design §6.2.
  - `pastMonths.js` validates with `v` from `functions/lib/validate.js`:
    - `revenue` and `expenses`: integers 0–100,000,000;
    - `packages`: an array of at most 30 entries; each `bookings` is an integer 1–10,000.
    - The month must match `^\d{4}-(0[1-9]|1[0-2])$` and be `< manilaToday().slice(0, 7)`.
  - PUT reads the existing row and the package names, checks MONTH_HAS_BOOKINGS with `status = 'CONFIRMED' AND check_in_date BETWEEN 'YYYY-MM-01' AND 'YYYY-MM-31'`, then runs one batch:
    1. upsert `past_months`;
    2. delete that month's packages;
    3. insert the packages;
    4. `logStmt` with entityType `past_month`, entityId = the month, and details `{before, after}`.
  - `isHandMonth` is one `SELECT 1 FROM past_months WHERE month = ?`.
  - Put the D1 statement count in each handler's header comment, as other handlers do.
  - Update `permissions.test.js`'s expected list and `portal.js`'s analytics tab `any`.
- [ ] **Step 4: Run** `npm test`. Expected: all pass.
- [ ] **Step 5: Commit** `feat(analytics): past months table and API`.

### Task 2: Expenses API

**Files:**
- Create: `functions/lib/expenses.js`, `functions/api/expenses/index.js`, `functions/api/expenses/[id].js`, `test/api/expenses.test.js`

**Interfaces:**
- Consumes: `isHandMonth` (Task 1).
- Produces:
  - `EXPENSE_CATEGORIES` (Global Constraints list).
  - `GET /api/expenses?from=YYYY-MM-DD&to=YYYY-MM-DD&page=&pageSize=` → `{ items: [{ id, expenseDate, category, description, amount, isRecurring }], total, page, pageSize, categories }`. Permission `expenses.view`; newest date first; pageSize defaults to 50, max 200. `categories` is `EXPENSE_CATEGORIES`, so the page's dropdown comes from the server.
  - `POST /api/expenses {expenseDate, category, description?, amount, isRecurring?}` → `{ item }` (201).
  - `PATCH /api/expenses/:id` (partial) → `{ item }`.
  - `DELETE /api/expenses/:id` → `{ ok: true }`.
  - Writes need `expenses.manage`. Used by Task 6.

- [ ] **Step 1: Write the failing tests** in `test/api/expenses.test.js`, with a fixed clock of `2026-12-06T02:00:00.000Z`:
  - `POST creates and GET lists newest first`: two expenses → GET returns them by `expenseDate` descending, plus `total: 2` and `categories` equal to the exact list.
  - `POST validates`, each → 422 with the right `details.field`:
    - category `Utilities / Meralco` (an old name);
    - amount `0`, `-5`, `1.5` or `10000001`;
    - a bad date;
    - date `2026-12-07` (after Manila today);
    - a description over 200 characters.
  - `POST refuses MONTH_ENTERED_BY_HAND`: create past month `2025-07`, then POST an expense dated `2025-07-15` → 409 `MONTH_ENTERED_BY_HAND` with message `This month was entered by hand; change its Expenses total instead`.
  - `PATCH moving an expense into a hand month is refused`: same 409. A PATCH of amount only on an expense outside hand months → 200.
  - `DELETE removes and logs`: logs `EXPENSE_DELETED`. POST logs `EXPENSE_CREATED`; PATCH logs `EXPENSE_UPDATED` with `{before, after}`.
  - `permissions`: a cookie with only `expenses.view` → GET 200, POST 403.
  - `GET filters by from/to`.
- [ ] **Step 2: Run** `node --test test/api/expenses.test.js`. Expected: FAIL.
- [ ] **Step 3: Implement** with the same structure as `functions/api/promos/[id].js` (load → validate → one batch with `logStmt`, entityType `expense`). Write `created_by_user_id` from the session.
- [ ] **Step 4: Run** `npm test`. Expected: all pass.
- [ ] **Step 5: Commit** `feat(analytics): expenses API with categories and hand-month guard`.

### Task 3: Finance report endpoint

**Files:**
- Create: `functions/lib/finance.js`, `functions/api/analytics/finance.js`, `test/api/finance.test.js`
- Delete: `functions/api/admin/analytics.js`, `functions/lib/auth.js` (grep first; their only callers are each other)

**Interfaces:**
- Consumes: the Task 1 tables and the `expenses` table.
- Produces: `GET /api/analytics/finance[?from=YYYY-MM&to=YYYY-MM]`, permission `analytics.finance`. Used by Tasks 5–6. Response:
  ```
  { years: number[],            // years with any data, newest first
    months: [{ month, source: 'system'|'hand', revenue, upgrades, pos, expenses, expenseCount,
               bookings, ignoredBookings, packages: [{ packageId, name, bookings, revenue }] }] }
  ```
  - `months` is oldest first, with one entry for **every** month from `from` to `to` (months with no data count as `system` zeros).
  - Without params: `from` = the first month with any data (a confirmed booking's check-in, an expense, or a past month). `to` = the current Manila month. With no data at all: `{years: [], months: []}`.
  - Give both params or neither (422 otherwise). `from <= to`, and the span is at most 120 months.
  - **System month** (main spec §13.8, status `CONFIRMED`, by check-in month):
    - `revenue` = Σ`final_price`, `upgrades` = Σ`upgrade_amount`, `pos` = Σ`onsite_addons_total`;
    - `bookings` = COUNT;
    - `expenses` = Σ`expenses.amount` by `expense_date` month, and `expenseCount` = their count;
    - `ignoredBookings` = 0;
    - `packages` from bookings grouped by package, with revenue.
  - **Hand month** (a `past_months` row exists):
    - `revenue` and `expenses` come from the row;
    - `upgrades`, `pos` and `expenseCount` are `null`;
    - `bookings` = Σ package counts;
    - `packages` come from `past_month_packages`, with `revenue: null`;
    - `ignoredBookings` = the confirmed bookings in that month, which are not counted. Expense rows in that month are ignored too.
  - **Net profit is not in the response.** The page computes it (Task 5).

- [ ] **Step 1: Write the failing tests** in `test/api/finance.test.js`, with fixed clock `2026-12-06T02:00:00.000Z`. Seed through the real create, confirm and payments endpoints or the `seedBooking` helper, never raw price numbers:
  - `system month sums confirmed bookings by check-in month`: two CONFIRMED bookings in 2026-11 and one PENDING. The 2026-11 entry has `revenue` = the two `final_price`s, `bookings: 2`, `upgrades` and `pos` summed, and two package rows.
  - `expenses land in their expense_date month`.
  - `hand month wins and reports ignoredBookings`:
    1. Create past month `2025-07` (revenue 182000, expenses 41000).
    2. Then insert a CONFIRMED booking with check-in `2025-07-20` directly. A later backdated booking is exactly this case.
    3. The report's 2025-07 entry has `source: 'hand'`, `revenue: 182000`, `upgrades: null`, and `ignoredBookings: 1`.
  - `fills empty months and lists years`: data in 2025-07 and 2026-11 only. With no params, the report runs from 2025-07 to 2026-12, which is 18 entries, and `years` is `[2026, 2025]`.
  - `range ends at the Manila month`: clock `2026-12-31T17:00:00.000Z` (Jan 1 01:00 Manila) → the last entry is `2027-01`.
  - `no data`: `{years: [], months: []}`.
  - `validates params`: only `from`, `from > to`, `2026-13`, or a span over 120 months → 422.
  - `needs analytics.finance`: `analytics.bookings` alone → 403.
  - `queryCount`: the endpoint uses at most 8 D1 statements, including middleware. Follow `test/api/queryCount.test.js`.
- [ ] **Step 2: Run** `node --test test/api/finance.test.js`. Expected: FAIL.
- [ ] **Step 3: Implement** `financeReport(db, {from, to})` as one `db.batch` of aggregate queries:
  - bookings by month;
  - bookings by month and package, joined to `packages` for the name;
  - expenses by month;
  - past months;
  - past month packages, with names.

  Then merge them in JS over the month list. When params are absent, a first query finds the earliest month (MIN over the three sources with UNION ALL). Use `BETWEEN 'YYYY-MM-01' AND 'YYYY-MM-31'` bounds on `check_in_date` and `expense_date` so the existing indexes apply. Delete the two old files and run `grep -rn "admin/analytics\|lib/auth.js" functions src test`; it must return nothing.
- [ ] **Step 4: Run** `npm test`. Expected: all pass.
- [ ] **Step 5: Commit** `feat(analytics): finance report endpoint; remove v1 analytics`.

### Task 4: Exports (bookings CSV and backup)

**Files:**
- Create: `functions/lib/csv.js`, `functions/api/exports/bookings.csv.js`, `functions/api/exports/backup.json.js`, `test/unit/csv.test.js`, `test/api/exports.test.js`

**Interfaces:**
- Produces:
  - **`csvCell(value) → string`:**
    - `null`/`undefined` → `''`;
    - a cell containing `,`, `"`, CR or LF is quoted, with `"` doubled;
    - a cell starting with `=`, `+`, `-`, `@`, tab or CR gets a leading `'`.
  - **`csvRow(values) → string`:** the cells joined with `,`, ending in `\r\n`.
  - **`GET /api/exports/bookings.csv?cursor=`:** permission `exports.download`. Returns `text/csv; charset=utf-8`, 500 rows by booking `id` ascending, all statuses.
    - The header row is only on the first page (no cursor). The `X-Next-Cursor` header is set when more rows remain.
    - Columns, in order: `reference, status, source, created_at, check_in_date, check_out_date, package, room_tier, guest_count, completed_at`.
    - With `bookings.view_contact`, add `guest_name, guest_phone, guest_email`. The name is always included; `guest_name` is in the base set.
    - With `payments.view`, add `final_price, amount_paid, outstanding, payment_status, promo_code, discount_amount`.

    Read the exact column names from `functions/lib/bookingView.js` and the schema. Use the same redaction rules as `bookingOut`.
  - **`GET /api/exports/backup.json?table=&cursor=`:** for the **system role only** (`auth.role.is_system`, otherwise 403 FORBIDDEN). Returns `{ table, rows, nextCursor }` with 500 rows by `rowid`.
    - Allowed tables: `roles, role_permissions, users, auth_events, packages, site_config, inventory_items, promo_codes, promos_tab, bookings, booking_slots, booking_addons, booking_receipts, payments, promo_redemptions, expenses, past_months, past_month_packages, gatepass_admissions, activity_log, email_outbox`.
    - Any other table name → 422 `VALIDATION` (`details.field: 'table'`).
    - `users` never includes `password_hash`.
    - `booking_receipts` selects only `id, booking_id, mime, size, uploaded_at, purged_at`. The `data` column is never read.
  - Used by Task 6.

- [ ] **Step 1: Write the failing tests.**
  - `csv.test.js`:
    - `csvCell neutralises formulas`: `'=HYPERLINK("x")'` → `"'=HYPERLINK(""x"")"` (prefixed, then quoted because of the `"`).
    - `'+63917'` → `'+63917` with the `'` prefix.
    - `'-5'` → `'-5` with the prefix.
    - `'a,b'` → `"a,b"`; `null` → `''`; `12500` → `12500`.
  - `exports.test.js`:
    - `bookings.csv pages at 500`: seed 501 bookings with a loop of direct inserts through `seedBooking`. Page 1 has the header plus 500 rows and an `X-Next-Cursor` header; page 2 has 1 row, no header and no next cursor.
    - `bookings.csv omits contact and money without permission`: with only `exports.download`, the header has no `guest_phone` and no `final_price`.
    - `bookings.csv neutralises a formula guest name`.
    - `backup.json never returns secrets`:
      - `table=sessions`, `recovery_codes`, `auth_challenges` and `rate_limits` → 422;
      - `table=users` rows have no `password_hash`;
      - `table=booking_receipts` rows have no `data`.
    - `backup.json is Admin only`: a non-system role that has `exports.download` → 403.
    - `backup.json pages by rowid`.
- [ ] **Step 2: Run** `node --test test/unit/csv.test.js test/api/exports.test.js`. Expected: FAIL.
- [ ] **Step 3: Implement.** The file name `bookings.csv.js` routes to `/api/exports/bookings.csv`, the same way `functions/api/public/qr.png.js` already does.
- [ ] **Step 4: Run** `npm test`. Expected: all pass.
- [ ] **Step 5: Commit** `feat(exports): paged bookings CSV and Admin backup`.

### Task 5: Report helpers for the page

**Files:**
- Create: `src/admin/lib/finance.js`, `test/unit/finance.test.js`

**Interfaces:**
- Consumes: the Task 3 response shape.
- Produces, used by Task 6:
  - **`allTimeRange(months) → {from, to} | null`:** the first and last month of the response. `null` when it is empty.
  - **`yearRange(year: number, nowMonth: string) → {from, to}`:** `YYYY-01` to `YYYY-12`, capped at `nowMonth` for the current year.
  - **`roundToMonths(fromDate: 'YYYY-MM-DD', toDate) → {from, to}`:** whole months; it swaps the two if they are reversed.
  - **`monthsIn(months, {from, to}) → month[]`.**
  - **`summarize(months) → { revenue, upgradesAndPos: number|null, expenses, net, bookings, ignoredBookings, allHand: boolean, packages: [{ name, bookings, revenue: number|null }] }`:**
    - `net = revenue + Σpos − expenses`, where null `pos` counts as 0. Upgrades are never added.
    - `upgradesAndPos` is null when every month is hand-entered.
    - `packages` are merged by `packageId` and sorted by bookings descending. A package's revenue is null if any merged month had null revenue for it.
  - **`bars(months) → [{ month, label: 'Jul', yearLabel: '2025', revenue, hand: boolean }]`.**

- [ ] **Step 1: Write the failing tests** in `test/unit/finance.test.js`:
  - `net never adds upgrades twice`:
    - `summarize([{revenue: 100000, upgrades: 8000, pos: 5000, expenses: 30000, …}]).net === 75000`.
    - Board 9's sample would give 83000, and that is wrong.
  - `all-hand range shows no upgrades`: `upgradesAndPos === null`, `allHand === true`.
  - `mixed range`: one hand and one system month. `upgradesAndPos` is the system month's upgrades + pos, and `ignoredBookings` is summed.
  - `yearRange caps the current year`: `yearRange(2026, '2026-12')` → `2026-01..2026-12`; `yearRange(2027, '2027-01')` → `2027-01..2027-01`.
  - `roundToMonths`: `('2025-12-15', '2026-01-10')` → `2025-12..2026-01`, and the reversed input gives the same result.
  - `allTimeRange([])` → `null`.
  - `packages merge across months`, including a null revenue from a hand month.
- [ ] **Step 2: Run** `node --test test/unit/finance.test.js`. Expected: FAIL.
- [ ] **Step 3: Implement** the pure functions. They have no React or `api()` imports.
- [ ] **Step 4: Run** `npm test`. Expected: all pass.
- [ ] **Step 5: Commit** `feat(analytics): pure report helpers`.

### Task 6: Analytics tab on the new data (board 9)

**Files:**
- Modify: `src/admin/tabs/AnalyticsTab.jsx`, `src/admin/AdminPortal.jsx` (pass `{session, onSignedOut, flash}`)
- Reference: `AnalyticsFilter.dc.html`

**Interfaces:**
- Consumes: `/api/analytics/finance` (Task 3), `POST /api/expenses` and `GET /api/expenses?pageSize=1` for `categories` (Task 2), the exports (Task 4) and the helpers (Task 5).
- Produces: `onPastMonths()`, which switches the tab to `PastMonthsView` (Task 7). That view's `onBack()` returns here and refetches the report.

- [ ] **Step 1: Load the report and filter it.**
  - Make one `GET /api/analytics/finance` (no params) on mount and after each save.
  - Board 9's filter row replaces the old Year/Month selects: an **All time** pill, a **Year** `<select>` filled from `years`, and **Custom dates** (`From`/`To` date inputs plus **Show**, rounded with `roundToMonths`).
  - The default view is the current year if it has data, otherwise All time.
  - The chosen range filters the cached months with `monthsIn`. Changing it never refetches.
  - A **Refresh** button (owner request 2026-12-05) sits in the header card beside Export CSV, in the same button style. It refetches the report, keeps the chosen range and selected bar when that month still exists, disables itself and reads `Refreshing…` while loading, and on failure shows the error and keeps the old numbers on screen.
- [ ] **Step 2: Clickable bars.**
  - The chart shows `bars(monthsInView)`. Each bar is a `<button>` with `aria-pressed`.
  - The selected bar turns gold `#C8AD7F` and the others dim, as on board 9. Clicking the selected bar again clears it.
  - With a bar selected, the cards and the package table show `summarize([thatMonth])`. Otherwise they show the whole range.
  - Hand-entered months show `—` for **Upgrades & POS Add-Ons** and the note `Entered as one total per month` under expenses.
  - When `ignoredBookings > 0`, show `N bookings in this month aren't counted because it was entered by hand` in the existing amber notice style.
- [ ] **Step 3: Cards and table.** The four cards take `summarize(...)` with the Global Constraints labels. The package table lists `packages` (revenue `—` when null). The "Official Financial Statement" header names the period, e.g. `All time`, `2026` or `Jul 2025`.
- [ ] **Step 4: Expense form.**
  - Keep the "Log Resort Expense (For Net Profit)" markup. The category `<select>` comes from the server's `categories`.
  - **Record Expense** POSTs `{expenseDate, category, description, amount}`, and the date defaults to Manila today.
  - On success: `flash('Expense recorded')`, clear the amount and description, and refetch the report.
  - A 409 `MONTH_ENTERED_BY_HAND` shows its message beside the form.
  - Hide the form without `expenses.manage`.
- [ ] **Step 5: Exports and the past-months link.**
  - **Export CSV** (`exports.download`) fetches `/api/exports/bookings.csv` pages by following `X-Next-Cursor`, joins them, and saves `forts-bookings-YYYY-MM-DD.csv` through a Blob link.
    - `api()` parses JSON, so fetch the CSV with `fetch('/api/exports/bookings.csv?…', {credentials: 'same-origin', headers: {'X-Forts-Request': '1'}})`.
    - Treat a non-200 the same way `api()` errors are treated.
    - This is the one place a raw `fetch` is allowed. Say so in a one-line comment.
  - **Download backup** (shown only when `session.role.isSystem`), next to Export CSV, in the same button style. It loops over the Task 4 allowed tables, follows `nextCursor` for each, and saves one `forts-backup-YYYY-MM-DD.json` shaped `{ exportedAt, tables: { name: rows[] } }`.
  - Both buttons disable while running and show `Preparing…`.
  - **+ Add past month (revenue & expenses)** (`analytics.past_months`) calls `onPastMonths()`.
  - Remove the old "Coming in the next update" notes and the 401 "not connected" special case; a 401 now signs out normally.
- [ ] **Step 6: Verify** `npm test && npm run lint && npm run build`. Then do a local browser check if possible (`npx wrangler d1 migrations apply theforts-db --local`, `npx wrangler pages dev dist --port 8799`), and record what was and wasn't checked.
- [ ] **Step 7: Commit** `feat(analytics): board 9 report with period filter and clickable months`.

### Task 7: Past months screen (board 10)

**Files:**
- Create: `src/admin/tabs/PastMonthsView.jsx`
- Modify: `src/admin/tabs/AnalyticsTab.jsx` (render it when chosen)
- Reference: `PastMonths.dc.html`

**Interfaces:**
- Consumes:
  - `GET/PUT/DELETE /api/past-months` (Task 1).
  - The package checkboxes come from the same GET's `packages`.
- Produces: `onBack()`.

- [ ] **Step 1: Form**, with board 10's copy:
  - a **Month** input (`type="month"`, `max` = the month before `manilaMonth()`);
  - **Revenue ₱**;
  - **Packages booked this month**: one checkbox per package, each with a `bookings` count input that is enabled only when ticked;
  - a read-only **Total bookings** = the sum of the ticked counts;
  - **Expenses ₱**;
  - **Save month**, which PUTs the month.

  Picking a month that is already entered fills the form from the list. On success, flash `Saved <Mon YYYY>`. Server errors (MONTH_HAS_BOOKINGS, validation) show beside Save.
- [ ] **Step 2: List.** The "Past months entered" table has columns Month / Revenue / Bookings / Expenses, an **Edit** button that loads the row into the form, and a **Delete** button that asks `Delete <Mon YYYY>? Its totals leave the reports.` before sending. The footnote is `One entry per month. Saving a month that's already here replaces it.`
- [ ] **Step 3:** **← Back to reports** calls `onBack()`.
- [ ] **Step 4: Verify** `npm test && npm run lint && npm run build`, and run the local browser check if possible.
- [ ] **Step 5: Commit** `feat(analytics): board 10 past months entry`.

### Task 8: API docs and owner smoke list

**Files:**
- Create: `docs/superpowers/plans/plan-6-smoke.md`
- Create or modify: `API.md` at the repo root (main spec roadmap phase 6)

- [ ] **Step 1: `API.md`.** Give one section per endpoint group from Plans 1–6, from the handler files' header comments and the main spec §10: method, path, permission, body, response and error codes. Keep it to a reference list, not prose. Grep `functions/api` so every route is listed.
- [ ] **Step 2: Smoke list.** One plain-language line per check, each with an action and the expected result:
  - first line: migration `0006` must be applied to the preview D1 before testing;
  - board 9: every filter, a bar click, hand-month `—`, the ignored-bookings note, net profit = revenue + add-ons − expenses;
  - the expense form, including the hand-month refusal;
  - Export CSV opens in Sheets with no formula running;
  - Download backup (Admin only);
  - board 10: add, edit, replace and delete a month; the current month and a month with bookings are refused;
  - Review Focus 1–5.
- [ ] **Step 3: Run** `npm test && npm run lint && npm run build`. Expected: all pass.
- [ ] **Step 4: Commit** `docs(plan-6): API reference and preview smoke list`.
