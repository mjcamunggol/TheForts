# Plan 5b — Staff Dashboard Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** One `/portal` dashboard, signed in with per-person accounts, runs the resort through the v2 API: reservations, gatepass, arrivals, inventory, promos, website builder, and users & roles.

**Architecture:**
- **Shell:** `src/admin/AdminPortal.jsx` keeps its header and tab bar and becomes the shell. It handles the session (`/api/auth/me`), sign-in, and a tab list filtered by permission. Every tab is its own file in `src/admin/tabs/`.
- **Pure logic:** badges, warnings, query strings, calendar grid and promo summary live in plain `.js` modules under `src/admin/lib/`, tested with `node --test`.
- **JSX:** uses the existing portal classes and is checked on the preview.
- **Server:** two small changes. The promo days limit with the check-in-date rule (design §6.1), and two bookings-list filters plus the POS catalog on arrivals (design §6.4).

**Tech Stack:** React 19, Vite, Tailwind classes already used by the portal, `lucide-react` icons, `qr-scanner` (the only new dependency), Pages Functions + D1, `node --test`.

**Spec:**
- `docs/superpowers/specs/2026-12-05-plan-5b-staff-dashboard-design.md` (the "design", approved 2026-12-05).
- Main spec `docs/superpowers/specs/2026-12-03-theforts-v2-backend-design.md`: §9 permissions, §10 API, §11 gatepass, §14 frontend.
- **Mockups:** `docs/superpowers/mockups/plan-5b/*.dc.html`, one file per board. Open them in a text editor: the markup gives layout and exact wording; the `<script>` gives behaviour. They use inline styles. **The build uses the portal's Tailwind classes, not those styles.**

**Scope:**
- **In:** design §5 boards 1–8, the Website Builder and Inventory & POS rewiring, design §6.1 and §6.4, and the Plan 5a handoffs (delete `localStoreFallback.js`, the demo PIN text and "API unreachable" text; `client.js` 204).
- **Out:** Plan 6 (boards 9–10, analytics, past months, expenses, exports), Turnstile, and the Sheet migration.

**Additions to the design:**
- `posCatalog` on the arrivals response (Task 2). Caretakers need the POS item list, and `GET /api/settings` requires `site.manage`. This adds no new permission and no new money exposure: `pos.add` already sees prices when it adds an item.
- **Migration `0005` reaches the preview D1** only through `wrangler d1 migrations apply --remote` for the preview database. That happens in the owner-approved push step, not in any task.

## Global Constraints

- **STRICTLY PRESERVE THE CURRENT DESIGN** (owner brief).
  - New screens reuse the portal's existing patterns, copied from `AdminPortal.jsx`:
    - page `min-h-screen bg-[#FAF8F5] text-slate-800`;
    - header `bg-[#0B3553] text-white … border-b-2 border-[#C8AD7F]` with a gold uppercase eyebrow and a `font-brand-serif` title;
    - tab bar `bg-white p-2 rounded-2xl border border-[#E6DBC8]`, active tab `bg-[#0B3553] text-white`;
    - card `bg-white rounded-3xl border border-[#E6DBC8]`;
    - table head `bg-[#F5EFE6] text-[#0B3553] uppercase font-extrabold`;
    - status pills `bg-emerald-100 text-emerald-800` / `bg-amber-100 text-amber-800` / `bg-rose-100 text-rose-800`;
    - success banner `bg-emerald-50 border-emerald-200`;
    - primary button `bg-[#0B3553] text-white`;
    - danger button `bg-rose-50 text-rose-700 border border-rose-200`.
  - Existing tabs (Website Builder, Promo Codes & Promos Tab, Arrivals, Inventory) keep their markup and classes. Only their data calls and the fields they read change.
- **Header copy** (board 2): eyebrow `The Forts Riverside • Staff Dashboard`, title = the active tab's name, right side `Signed in as <username> · <role name>`, plus the existing **View Live Site** and **Sign Out** controls.
- **Tab labels and order** (board 2):
  1. `Reservations (N)`
  2. `Gatepass`
  3. `Arrivals & Checklists`
  4. `Inventory & POS`
  5. `Promo Codes & Promos Tab`
  6. `Website Builder (Live CMS)`
  7. `Financial Analytics & Reports`
  8. `Users & Roles`
- **All requests go through `api()` in `src/api/client.js`.**
  - Cookies, not tokens. `X-Forts-Request: 1` is added automatically.
  - No `sessionStorage` tokens, no `Authorization` headers, no `localStorage` data.
- **Errors:** show `error.message` from `api()` in the screen's existing notice element, never `alert()`.
  - A 401 from any call returns to sign-in (`needsSignIn`).
  - A 403 shows "You don't have permission to do that."
- **Busy state:** every button that changes data disables itself while its request is in flight. Two taps must never send two requests.
- **The server decides:** never trust the browser for prices, permissions or statuses. Money shows only when the response contains it. The UI never computes a price that is sent to the server.
- **Free tier only.** `qr-scanner` is the only new package (approved in main spec §11).
- **Git:** commit on `v2-backend`. Never push, and never touch `main`. No `wrangler d1 … --remote` and no deploys; pushing is a separate owner-approved step.
- **Tests:** `npm test` (= `node --test "test/**/*.test.js"`) passes after every task. `npm run build` and `npm run lint` pass after every task that touches `src/`.

## Review Focus

1. **The session expires mid-shift** (12 h limit). Any 401 must drop the user to sign-in with the message "Your session ended. Please sign in again.", not a blank tab or "service unavailable". Test: `needsSignIn` (Task 3).
2. **A caretaker role** (`operations.*`, `gatepass.*`, `inventory.view`, `pos.add`, `payments.record_gate`) sees only Gatepass, Arrivals & Checklists and Inventory & POS. It must never see a money column, a contact field or a tab it can't use. Test: `visibleTabs` with that set (Task 3).
3. **Gate payment input** such as `2250.50`, `0`, `-5`, empty or above the balance gets a clear message before any request. The server re-checks anyway. Test: `gateAmountError` (Task 3).
4. **A promo with days on a Sunday stay** (ISO weekday 7, where JavaScript's `getDay()` is 0) and a stay on the `valid_until` day itself must be judged correctly. Tests: `isoWeekday`, and the `checkPromo` boundary cases (Task 1).
5. **Calendar months that start on a Sunday or span a year change** (`2027-01` after `2026-12`; February 2027). The grid must not shift or drop a day. Test: `monthGrid` / `shiftMonth` (Task 3).

---

### Task 1: Promo days limit, checked on the check-in date (design §6.1)

**Files:**
- Create: `db/migrations/0005_promo_days.sql`, `functions/lib/promoDays.js`, `test/unit/promoDays.test.js`
- Modify:
  - `functions/lib/promos.js` (`checkPromo`)
  - `functions/lib/pricing.js:136` (caller)
  - `functions/lib/promoAdmin.js` (`PROMO_SPEC`, `promoOut`)
  - `test/unit/promos.test.js`, `test/unit/pricing.test.js`, `test/helpers/v2Price.js` (callers' new argument)
  - `test/api/promosAdmin.test.js`
- Test: `test/unit/schema.test.js` (column exists)

**Interfaces:**
- Produces:
  - `parseValidDays(x: number[]|null) -> string|null`
  - `validDaysOut(s: string|null) -> number[]|null`
  - `isoWeekday(dateKey: string) -> 1..7`
  - API field `validDays: number[]|null` on `/api/promos` GET/POST/PATCH.
  - `checkPromo(promo, { stayDate, category, subtotal, enabled, isEvent })`: `today` is renamed `stayDate`.

- [ ] **Step 1: Write the failing tests**

`test/unit/promoDays.test.js`:
```js
assert.equal(parseValidDays([4, 1, 2, 3]), '1,2,3,4');
assert.equal(parseValidDays(null), null);
for (const bad of [[], [0], [8], [1, 1], [1.5], 'MON', {}]) assert.throws(() => parseValidDays(bad), (e) => e.status === 422 && e.details.field === 'validDays');
assert.deepEqual(validDaysOut('1,2,3,4'), [1, 2, 3, 4]);
assert.equal(validDaysOut(null), null);
assert.equal(isoWeekday('2026-12-06'), 7); // Sunday
assert.equal(isoWeekday('2026-12-07'), 1); // Monday
```

In `test/unit/promos.test.js`, the `ctx()` helper uses `stayDate: '2026-12-01'` (a Tuesday) instead of `today`. Add:
```js
assert.deepEqual(checkPromo(promo({ valid_days: '1,2,3,4' }), ctx({ stayDate: '2026-12-06' })), { ok: false, message: "This promo code isn't valid for that day." });
assert.deepEqual(checkPromo(promo({ valid_days: '1,2,3,4' }), ctx({ stayDate: '2026-12-03' })), { ok: true });
assert.deepEqual(checkPromo(promo({ valid_until: '2026-12-01' }), ctx({ stayDate: '2026-12-01' })), { ok: true });
assert.deepEqual(checkPromo(promo({ valid_until: '2026-12-01' }), ctx({ stayDate: '2026-12-02' })), { ok: false, message: 'This promo code has expired.' });
```

In `test/api/promosAdmin.test.js`, add three tests:
- `validDays: [5,6,7]` is created, listed back as `[5,6,7]`, and logged in `PROMO_CREATED` details.
- PATCH `validDays: null` clears it.
- `validDays: []` returns 422.

Then add a quote test:
- a promo with `validDays: [1]` quoted for a Tuesday check-in returns PROMO_INVALID with the new message;
- the same promo quoted for a Monday check-in passes, **even when today is not a Monday**.

In `test/unit/schema.test.js`, assert that `promo_codes` has a `valid_days` column.

- [ ] **Step 2: Run the tests and confirm they fail**

Run: `node --test test/unit/promoDays.test.js test/unit/promos.test.js test/api/promosAdmin.test.js test/unit/schema.test.js`
Expected: FAIL (module not found, or missing column).

- [ ] **Step 3: Implement**
  - Migration `0005_promo_days.sql`: `ALTER TABLE promo_codes ADD COLUMN valid_days TEXT;`
  - `promoDays.js` throws `new ApiError(422, 'VALIDATION', 'validDays must be 1 to 7 different weekdays (1 = Monday … 7 = Sunday)', { field: 'validDays' })`. `isoWeekday` uses `new Date(dateKey + 'T00:00:00Z').getUTCDay()`, mapping 0 to 7.
  - `PROMO_SPEC.validDays = ['valid_days', parseValidDays, null]`, and `promoOut` adds `validDays: validDaysOut(r.valid_days)`.
  - **Check the PATCH path.** `parseFields` compares `next[key] !== current[key]`, and `current` is built by `promoOut`, so the array must be compared as its CSV. Either feed `parseFields` a `current` whose `validDays` is the CSV string, or compare with `JSON.stringify`. Whichever way, a PATCH that resends the same days must log no change.
  - `checkPromo` compares `valid_from`/`valid_until` against `stayDate`. Add the days check after the date checks: `if (promo.valid_days && !promo.valid_days.split(',').map(Number).includes(isoWeekday(stayDate))) return fail("This promo code isn't valid for that day.")`.
  - Update the comment that cites D5 to "stay date (Plan 5b design §6.1, reverses D5)".
  - `pricing.js` passes `stayDate: checkInDate`.

- [ ] **Step 4: Run the full suite**

Run: `npm test`
Expected: PASS. All existing callers have been updated to `stayDate`.

- [ ] **Step 5: Commit**

```bash
git add db/migrations/0005_promo_days.sql functions/lib/promoDays.js functions/lib/promos.js functions/lib/pricing.js functions/lib/promoAdmin.js test
git commit -m "feat(promos): days-of-week limit; date limits check the stay date"
```

### Task 2: Bookings list filters and POS catalog on arrivals (design §6.4)

**Files:**
- Modify: `functions/api/bookings/index.js` (GET), `functions/api/operations/arrivals.js`
- Test: `test/api/bookingsRead.test.js`, `test/api/operations.test.js`, and `test/api/queryCount.test.js` if it pins the arrivals count

**Interfaces:**
- Produces:
  - `GET /api/bookings?completed=1` and `?unpaid=1`.
  - `GET /api/operations/arrivals` adds `posCatalog: [{itemKey, label, unitPrice}]` only when the caller has `pos.add`.

- [ ] **Step 1: Write the failing tests**
  - **`bookingsRead.test.js`:** seed four CONFIRMED bookings with the fixed clock at Manila 2026-12-10:
    - A: completed, owes ₱2,250;
    - B: check-in 2026-12-09, not completed, owes ₱1,000;
    - C: check-in 2026-12-20, owes the deposit balance;
    - D: completed, fully paid.
  - **Assert:**
    - `?completed=1` returns A and D;
    - `?unpaid=1` returns A and B, not C or D;
    - `?unpaid=1` as a user without `payments.view` returns 403 `FORBIDDEN`;
    - `?completed=2` returns 422 `VALIDATION` with field `completed`.
  - **`operations.test.js`:**
    - with `pos.add`, `posCatalog` deep-equals the seeded `pos_catalog` mapped to `{itemKey, label, unitPrice}`;
    - without it, the key is absent.

- [ ] **Step 2: Run the tests and confirm they fail**

Run: `node --test test/api/bookingsRead.test.js test/api/operations.test.js`
Expected: FAIL.

- [ ] **Step 3: Implement**
  - `completed` and `unpaid` accept only `'1'`; an empty value or missing parameter is ignored.
  - `completed=1` → `b.completed_at IS NOT NULL`.
  - `unpaid=1`:
    - checks `can(auth, 'payments.view')` first, else throws 403 `FORBIDDEN`;
    - SQL: `b.status = 'CONFIRMED' AND b.final_price + b.onsite_addons_total - b.amount_paid > 0 AND (b.completed_at IS NOT NULL OR b.check_in_date <= ?)`, bound to `manilaToday(clock.now())`.
    - An accepted admission always happens on or after the check-in date, so the design's admission clause is covered by the date clause. Add that sentence as a code comment.
  - **Arrivals** reads `site_config` `pos_catalog` only when `can(auth, 'pos.add')`, keeping the D1 statement count unchanged for other roles. Update the statement-count header comment.

- [ ] **Step 4: Run the full suite**

Run: `npm test`
Expected: PASS.

- [ ] **Step 5: Commit** with the message `feat(api): completed/unpaid list filters; POS catalog on arrivals`.

### Task 3: Pure dashboard logic, and 204 in the client

**Files:**
- Create:
  - `src/admin/lib/portal.js`, `src/admin/lib/bookings.js`, `src/admin/lib/calendar.js`, `src/admin/lib/promos.js`
  - `test/unit/staffPortal.test.js`
- Modify: `src/api/client.js`, `test/unit/frontendClient.test.js`

**Interfaces** (all pure; later tasks import these exact names):
- **`portal.js`:**
  - `TABS: {id, label, any: string[]}[]` in the board order:
    - `reservations` → `['bookings.view']`
    - `gatepass` → `['gatepass.validate']`
    - `arrivals` → `['operations.view']`
    - `inventory` → `['inventory.view']`
    - `promos` → `['promos.view']`
    - `builder` → `['site.manage']`
    - `analytics` → `['analytics.finance', 'analytics.bookings']`
    - `users` → `['users.manage', 'roles.manage']`
  - `visibleTabs(permissions: string[]) -> TABS subset`
  - `groupPermissions(items: {key, tab, label, description}[]) -> {tab, items}[]`, groups in first-seen order.
  - `needsSignIn(res) -> boolean`, true iff `res.status === 401`.
  - `SESSION_ENDED = 'Your session ended. Please sign in again.'`
- **`bookings.js`** (each takes a booking item as returned by the list, detail or arrivals endpoints):
  - `outstandingOf(item) -> number|null`, from `money.outstanding`, else `collectible`, else null.
  - `stayBadge(item) -> {label, tone}|null`:
    - `completedAt` → `{label: 'Completed', tone: 'done'}`;
    - `admission` → `` {label: `Arrived · ${admission.guestsAdmitted} guests`, tone: 'in'} ``;
    - otherwise null.
  - `payBadge(item) -> {label, tone}|null`:
    - outstanding null → null;
    - ≤ 0 → `{label: 'Paid', tone: 'ok'}`;
    - else if `money.amountPaid > 0` → `` `Partially paid · ${formatPHP(o)} due` `` (tone `due`);
    - else `` `${formatPHP(o)} due` `` (tone `due`).
  - `paidLine(item) -> string|null`: completed with outstanding > 0 → `` `Paid ${formatPHP(money.amountPaid)} · ${formatPHP(o)} unpaid` ``.
  - `completeWarning(item) -> string|null`: outstanding > 0 → `` `${formatPHP(o)} is still unpaid. Complete anyway?` ``.
  - `gateAmountError(text: string, due: number) -> string|null`:
    - not `/^\d+$/` or < 1 → `'Enter an amount in whole pesos.'`;
    - more than `due` → `` `The most you can record is ${formatPHP(due)}.` ``.
  - `REJECT_REASONS = ['Wrong date', 'More guests than booked', 'Balance not paid', 'Code not found', 'Other']`
  - `rejectReason(chip, details) -> string`: `chip` alone, or `` `${chip}: ${details.trim()}` ``, cut to 500 characters.
  - `listQuery({status, q, from, to, page}) -> string`:
    - status `'COMPLETED'` → `completed=1`;
    - `'UNPAID'` → `unpaid=1`;
    - other values → `status=<value>`;
    - empty values are left out;
    - leading `?` included.
- **`calendar.js`:**
  - `monthGrid('YYYY-MM') -> (string|null)[][]`: Monday-first weeks, `null` padding.
  - `shiftMonth('YYYY-MM', n) -> 'YYYY-MM'`
  - `monthLabel('YYYY-MM') -> 'December 2026'`
- **`promos.js`:**
  - `DAY_NAMES = ['Monday', …, 'Sunday']`
  - `promoSummary({maxUses, validFrom, validUntil, validDays}) -> string`
  - `usedLabel({currentUses, maxUses}) -> 'Used 12×' | 'Used 40 of 40'`

- [ ] **Step 1: Write the failing tests** in `test/unit/staffPortal.test.js`:

```js
const CARETAKER = ['operations.view', 'operations.update', 'operations.collectible', 'operations.complete', 'gatepass.validate', 'gatepass.accept', 'gatepass.reject', 'inventory.view', 'pos.add', 'payments.record_gate'];
assert.deepEqual(visibleTabs(CARETAKER).map((t) => t.id), ['gatepass', 'arrivals', 'inventory']);
assert.deepEqual(visibleTabs(PERMISSIONS.map((p) => p.key)).map((t) => t.id), ['reservations', 'gatepass', 'arrivals', 'inventory', 'promos', 'builder', 'analytics', 'users']);
assert.equal(needsSignIn({ status: 401 }), true); assert.equal(needsSignIn({ status: 403 }), false);
assert.deepEqual(groupPermissions(PERMISSIONS).map((g) => g.tab).slice(0, 3), ['Reservations', 'Calendar', 'Payments']);

const done = { completedAt: 'x', money: { amountPaid: 4750, outstanding: 2250 } };
assert.deepEqual(stayBadge(done), { label: 'Completed', tone: 'done' });
assert.deepEqual(stayBadge({ admission: { guestsAdmitted: 18 } }), { label: 'Arrived · 18 guests', tone: 'in' });
assert.deepEqual(payBadge(done), { label: 'Partially paid · ₱2,250 due', tone: 'due' });
assert.deepEqual(payBadge({ collectible: 0 }), { label: 'Paid', tone: 'ok' });
assert.equal(payBadge({}), null);
assert.equal(paidLine(done), 'Paid ₱4,750 · ₱2,250 unpaid');
assert.equal(completeWarning(done), '₱2,250 is still unpaid. Complete anyway?');
assert.equal(completeWarning({ collectible: 0 }), null);
for (const t of ['', '0', '-5', '2250.50', 'abc']) assert.equal(gateAmountError(t, 2250), 'Enter an amount in whole pesos.');
assert.equal(gateAmountError('2251', 2250), 'The most you can record is ₱2,250.');
assert.equal(gateAmountError('1000', 2250), null);
assert.equal(rejectReason('Wrong date', '  Came on Dec 13.  '), 'Wrong date: Came on Dec 13.');
assert.equal(rejectReason('Other', ''), 'Other');
assert.equal(rejectReason('Other', 'x'.repeat(600)).length, 500);
assert.equal(listQuery({ status: 'UNPAID', q: '', page: 2 }), '?unpaid=1&page=2');
assert.equal(listQuery({ status: 'COMPLETED' }), '?completed=1');
assert.equal(listQuery({ status: 'PENDING', q: 'Reyes' }), '?status=PENDING&q=Reyes');

const dec = monthGrid('2026-12');
assert.equal(dec.length, 5); assert.deepEqual(dec[0], [null, '2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05', '2026-12-06']);
assert.deepEqual(dec[4], ['2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31', null, null, null]);
assert.equal(monthGrid('2027-02').flat().filter(Boolean).length, 28);
assert.equal(monthGrid('2026-11')[0][6], '2026-11-01'); // month starting on a Sunday
assert.equal(shiftMonth('2026-12', 1), '2027-01'); assert.equal(shiftMonth('2026-01', -1), '2025-12');
assert.equal(monthLabel('2026-12'), 'December 2026');

assert.equal(promoSummary({ maxUses: 50, validFrom: '2026-12-01', validUntil: '2026-12-31', validDays: [1, 2, 3, 4] }),
  'This code works for: first 50 bookings · stays checking in Dec 1–31, 2026 · check-in on Monday, Tuesday, Wednesday, Thursday.');
assert.equal(promoSummary({ maxUses: null, validFrom: '2026-04-01', validUntil: '2026-05-31', validDays: null }), 'This code works for: stays checking in Apr 1 – May 31, 2026.');
assert.equal(promoSummary({ maxUses: null, validFrom: '2026-12-01', validUntil: '2027-01-31', validDays: null }), 'This code works for: stays checking in Dec 1, 2026 – Jan 31, 2027.');
assert.equal(promoSummary({ maxUses: null, validFrom: null, validUntil: '2027-03-31', validDays: null }), 'This code works for: stays checking in until Mar 31, 2027.');
assert.equal(promoSummary({ maxUses: null, validFrom: null, validUntil: null, validDays: null }), 'No limits: this code works any day until you turn it off.');
assert.equal(usedLabel({ currentUses: 12, maxUses: null }), 'Used 12×'); assert.equal(usedLabel({ currentUses: 40, maxUses: 40 }), 'Used 40 of 40');
```

In `frontendClient.test.js`: a stubbed `fetch` returning `new Response(null, { status: 204 })` gives `{ ok: true, status: 204, data: null, error: null }`.

- [ ] **Step 2: Run the tests and confirm they fail**

Run: `node --test test/unit/staffPortal.test.js test/unit/frontendClient.test.js`
Expected: FAIL.

- [ ] **Step 3: Implement the four modules and the 204 branch**
  - `client.js`: `if (res.status === 204) return { ok: true, status: 204, data: null, error: null };` before the JSON check.
  - `PERMISSIONS` for the test is imported from `functions/lib/permissions.js`.
  - `formatPHP` comes from `src/utils/dateUtils.js`.
  - Month names come from `toLocaleString('en-US', …)` with `timeZone: 'UTC'`.

- [ ] **Step 4: Run the full suite**

Run: `npm test && npm run lint`
Expected: PASS.

- [ ] **Step 5: Commit** with the message `feat(portal): pure dashboard helpers; client handles 204`.

### Task 4: Dashboard shell and sign-in (board 1), and `/staff` redirect

**Files:**
- Modify: `src/admin/AdminPortal.jsx` (shell only; tab bodies move out in later tasks), `src/RootRouter.jsx`
- Create:
  - `src/admin/SignIn.jsx`
  - `src/admin/tabs/LegacyTabs.jsx`, a temporary holder: the untouched builder, promos and analytics JSX moved out verbatim, removed tab by tab in Tasks 9 and 12.
- Reference: `docs/superpowers/mockups/plan-5b/Login.dc.html`, `Main.dc.html` (header and tab bar)

**Interfaces:**
- Consumes: `visibleTabs`, `needsSignIn`, `SESSION_ENDED` (Task 3); `/api/auth/login|verify-2fa|recovery-code|me|logout|change-password`.
- Produces:
  - Shell state `session = { user, role: {id, name, isSystem}, permissions }`.
  - Each tab component gets the props `{ session, onSignedOut, flash }`:
    - `flash(msg)` shows the existing green banner for 3.5 s;
    - `onSignedOut(msg?)` returns to sign-in with an optional notice.
- The shell renders the active tab through one `switch (activeTab)`. Each later task adds its own `case` in `AdminPortal.jsx`. A visible tab not built yet renders nothing.

- [ ] **Step 1: Shell.**
  - **On mount:** `api('/auth/me')`. 401 shows `SignIn`; success stores `session`.
  - **Header and tab bar:** per Global Constraints. The active tab defaults to the first visible tab.
  - **Sign Out** calls `POST /auth/logout`, then shows `SignIn`.
  - Keep the `noindex` meta effect. The document title is `Staff Dashboard — The Forts Riverside`.
  - Delete the `adminToken`/`sessionStorage` code and the "Owner Control Center" copy.
- [ ] **Step 2: `SignIn.jsx`.** Board 1 shows the layout and copy.
  - **Step 1:** username + password, then `POST /auth/login`.
    - `{step: 'done'}` refetches `/auth/me`.
    - `{step: '2fa', sentTo}` shows step 2.
  - **Step 2:** a 6-digit code box with the note "We emailed a code to {sentTo}", then `POST /auth/verify-2fa {code}`.
    - The link "Use a recovery code" swaps in a 16-character box that posts to `/auth/recovery-code`.
  - Under the form: "After 5 wrong tries, sign-in pauses for 15 minutes."
  - When `user.mustChangePassword` is true, show the change-password form (`current`, `new`, `confirm`) and post `/auth/change-password` before the dashboard. Read `functions/api/auth/change-password.js` for the field names.
  - Server errors show in the card's error line.
  - The submit button is disabled while busy.
- [ ] **Step 3: Router.**
  - `/staff` and `#forts-staff`: `window.history.replaceState({}, '', '/portal')`, then render `AdminPortal`.
  - Remove the `StaffOperationsPage` lazy import. The file itself is deleted in Task 10.
- [ ] **Step 4: Verify**

Run: `npm test && npm run lint && npm run build`
Expected: PASS.

Then run `npx wrangler pages dev dist --port 8799` with the local D1 seeded by `scripts/create-admin.mjs`, as in Plan 1's smoke test. Check:
  - sign-in with 2FA works;
  - a wrong password shows "Wrong username or password";
  - the tab bar shows all eight tabs for Admin;
  - `/staff` lands on `/portal`.
- [ ] **Step 5: Commit** with the message `feat(portal): unified dashboard shell with account sign-in and 2FA`.

### Task 5: Reservations tab with month calendar (board 2)

**Files:**
- Create: `src/admin/tabs/ReservationsTab.jsx`, `src/admin/MonthCalendar.jsx`
- Modify: `src/admin/AdminPortal.jsx` (mount the tab and remove the old bookings JSX and handlers)
- Reference: `Main.dc.html`

**Interfaces:**
- Consumes: `listQuery`, `paidLine`, `monthGrid`, `shiftMonth`, `monthLabel` (Task 3); `GET /api/bookings`, `GET /api/calendar?month=`.
- Produces:
  - The `onOpenBooking(reference)` callback that Task 6's drawer plugs into.
  - The `onCreate()` callback that Task 7 plugs into, shown as "+ New booking" only with `bookings.create`.

- [ ] **Step 1: Calendar.**
  - Shown only with `calendar.view`.
  - `‹ December 2026 ›` navigation, Mon–Sun header, one cell per date with status-coloured dots from `/api/calendar`.
  - Clicking a day lists that day's bookings under the grid. Each row opens the drawer.
- [ ] **Step 2: Table.** Keep today's table markup: columns Ref / Status, Guest, Package & Room, Dates, Financials, Quick Actions.
  - **Field mapping** to v2 items: `reference`, `status`, `guestName`, `guestCount`, `guestPhone`/`guestEmail` (only if present), `packageName`, `roomTierName`, dates and times, `money.finalPrice`, `money.amountPaid`.
  - **Status pill:** emerald for CONFIRMED, amber for PENDING, rose for CANCELLED/EXPIRED.
  - **Financials:** `paidLine(item)` in `text-orange-600 font-bold` when non-null. Otherwise `Total: …` and `Paid: …`.
  - **Quick Actions:** a single **Open** button that opens the drawer. Confirm and Cancel move into the drawer.
  - The header link "Open Caretaker Mobile Board (/staff)" is removed.
- [ ] **Step 3: Filters row** above the table:
  - search box (reference, name, phone, email);
  - status select: `All`, `Pending`, `Confirmed`, `Cancelled`, `Expired`, `Completed`, `Has unpaid balance`. The last option is shown only with `payments.view`; values `''|PENDING|CONFIRMED|CANCELLED|EXPIRED|COMPLETED|UNPAID`;
  - from and to dates.

  Results are paged at 25 with Previous/Next. The tab label count is `total` from the list response.
- [ ] **Step 4: Verify** with `npm test && npm run lint && npm run build`. Then, on `wrangler pages dev`:
  - create two bookings through the public site;
  - the calendar shows their dots;
  - each filter returns the right rows;
  - a role without `payments.view` sees no money column contents and no "Has unpaid balance" option.
- [ ] **Step 5: Commit** with the message `feat(portal): reservations list with filters and month calendar`.

### Task 6: Booking drawer (board 3)

**Files:**
- Create: `src/admin/BookingDrawer.jsx`
- Modify: `src/admin/tabs/ReservationsTab.jsx` (open and close it)
- Reference: `BookingDrawer.dc.html`

**Interfaces:**
- Consumes:
  - `GET /api/bookings/:ref` (includes `payments`, `receipts`, `addons`, `admissions`)
  - `GET /api/bookings/:ref/activity`
  - `GET /api/bookings/:ref/receipts/:id` (image)
  - `POST /api/bookings/:ref/payments`, `/confirm {overrideReason?}`, `/cancel {reason}`, `/complete`
  - `PATCH /api/bookings/:ref {internalNotes}`
  - `POST /api/payments/:id/void {reason}`
  - helpers `completeWarning`, `formatPHP`
- Produces: the `onChanged()` callback, which the list refetches on.

- [ ] **Step 1:** A right-side panel over the list: full width on phones, `max-w-xl` from `sm`. Sections follow board 3:
  - **Details:** guest, package, dates, guests, source, remarks.
  - **Money:** shown only if `money` is present. Total, paid, outstanding, the payment ledger, and **Record payment**:
    - `kind`, `amount`, `method` (GCASH, BDO, CASH, OTHER), `reference`, `paidOn`, `notes`;
    - refund kind only with `payments.refund`; Void only with `payments.void`, which asks for a reason.
  - **Receipts:** thumbnails that open the image from the receipts endpoint.
  - **Internal notes:** only if present, editable with `bookings.edit`.
  - **Activity timeline.**
- [ ] **Step 2: Actions.**
  - **Confirm** (`bookings.confirm`). On `DEPOSIT_NOT_PAID` (read `confirm.js` for the exact code), and only with `bookings.override_deposit`, offer a reason box and resend with `overrideReason`.
  - **Cancel** (`bookings.cancel`) requires a reason.
  - **Mark stay completed** (`operations.complete`) uses the same warn-then-allow dialog as Task 10. Build the dialog once in `src/admin/CompleteStay.jsx` here; Task 10 reuses it.
  - Each action refetches the booking and calls `onChanged()`.
- [ ] **Step 3: Verify** on the preview, with `npm test && npm run lint && npm run build` first:
  - confirm a paid booking;
  - cancel with a reason;
  - record and void a payment;
  - complete a stay that owes money: the warning appears, and the list row then reads "Paid ₱… · ₱… unpaid".
- [ ] **Step 4: Commit** with the message `feat(portal): booking drawer with payments, receipts, activity and actions`.

### Task 7: Create Booking modal (board 5)

**Files:**
- Create: `src/admin/CreateBookingModal.jsx`
- Modify: `src/admin/tabs/ReservationsTab.jsx`
- Reference: `CreateBooking.dc.html`

**Interfaces:**
- Consumes:
  - `GET /api/packages` (or `/api/public/bootstrap` packages when the user lacks `site.manage`; use bootstrap always if simpler, since it is public)
  - `POST /api/public/quote` for the live price
  - `POST /api/bookings`. Read `functions/api/bookings/index.js` `onRequestPost` for the body fields; it shares `parseBookingInput` with the public create.

- [ ] **Step 1: Form**, as board 5:
  - package, date, nights (overnight only), guests, room tier, extras, promo code;
  - guest name, phone and email;
  - **Booked through:** Facebook, Phone, Walk-in, Other, sending `source` FACEBOOK | PHONE | WALK_IN | OTHER;
  - remarks and internal notes.

  The price panel shows the quote's breakdown. It refreshes with a 400 ms debounce after any change; a quote error appears in the panel.
- [ ] **Step 2: Price override** (`bookings.override_price`): a checkbox, a "Final price" input and a required reason. Send whatever fields the create endpoint defines for an override; read it.
  - A **Record a payment now** section (`payments.record`): amount, method and reference, sent as the create body's payment.
  - On success, close the modal, flash "Booking FORTS-… created", and open its drawer.
- [ ] **Step 3: Verify** on the preview (after `npm test && npm run lint && npm run build`):
  - a 22-Hour Stay (9–15) on a weekday quotes ₱10,999 with a ₱5,500 deposit;
  - creating a booking shows it in the list and calendar;
  - SLOT_TAKEN shows its server message.
- [ ] **Step 4: Commit** with the message `feat(portal): create booking modal with live server quote`.

### Task 8: Users & Roles tab (board 6)

**Files:**
- Create: `src/admin/tabs/UsersRolesTab.jsx`
- Reference: `UsersRoles.dc.html`

**Interfaces:**
- Consumes:
  - `/api/users` (GET/POST/PATCH), `/api/users/:id/reset-password`, `/revoke-sessions`, `/logins`
  - `/api/roles` (GET/POST/PATCH/DELETE)
  - `/api/permissions`
  - `groupPermissions`

- [ ] **Step 1: Staff table** (`users.manage`): username, name, email, role, active, last sign-in.
  - Actions: edit, turn on/off, reset password (new password + "must change at next sign-in"), sign out everywhere, sign-in history.
  - A user whose role `isSystem` is true shows a lock and "Resort owner" and has no actions, unless `session.role.isSystem`. The server enforces this too.
  - **Add staff** form: username, display name, email, role, starting password.
- [ ] **Step 2: Role editor** (`roles.manage`):
  - a role list (Admin locked, "can't be changed");
  - name and "requires 2FA";
  - checkboxes grouped by `groupPermissions`, each with its label and the description as helper text;
  - save, create and delete. Delete is refused by the server while users have the role; show its message.
- [ ] **Step 3: Verify** on the preview (after `npm test && npm run lint && npm run build`):
  - create a "Caretaker" role with the Review Focus 2 permission set and a user in it;
  - sign in as that user: only Gatepass, Arrivals & Checklists and Inventory & POS appear.
- [ ] **Step 4: Commit** with the message `feat(portal): users and roles management`.

### Task 9: Promo Codes and Website Builder tabs on the v2 API (board 7)

**Files:**
- Create: `src/admin/tabs/PromosTab.jsx`, `src/admin/tabs/BuilderTab.jsx`, each moved out of `LegacyTabs.jsx`
- Modify: `src/admin/tabs/LegacyTabs.jsx`, which now keeps only analytics
- Reference: `PromoCodes.dc.html`

**Interfaces:**
- Consumes:
  - `/api/promos` (GET → `{items, systemEnabled}`, POST, PATCH `/:id`, DELETE `/:id`), `PUT /api/promos/system {enabled}`
  - `/api/promo-cards` (GET/POST/PATCH/DELETE)
  - `/api/settings` (GET `{items}`, PUT `{key, value}`)
  - `/api/packages` (GET `{items}`, PUT `{packages}`)
  - `promoSummary`, `usedLabel`, `DAY_NAMES`

- [ ] **Step 1: Promos.** Keep the existing markup: master switch, the code form, the code list, the card form and the card list. Switch the field names to the v2 API's camelCase (`discountType`, `discountValue`, `minSpend`, `validUntil`, `isActive`, `badgeLabel`, `promoCode`).
  - **Add the Limits block from board 7** to the code form. There are three checkboxes:
    - **Number of uses:** sends `maxUses`.
    - **Date range:** sends `validFrom` and `validUntil`.
    - **Days:** a single "Every" label, then Monday–Sunday toggle chips, multi-select. Sends `validDays` as ISO numbers.
  - An unticked limit sends `null`.
  - The live line under the block is `promoSummary(form)`.
  - Each code row shows `` `${usedLabel(p)} · ${promoSummary(p)}` `` and the ON/OFF pill.
  - The row toggle is a PATCH `isActive`. Delete is the existing button, now calling DELETE, which the server refuses for used codes; show its message.
- [ ] **Step 2: Builder.** Keep the markup.
  - Banner highlight, `room_upgrade_rate` and `payment_accounts` save through `PUT /api/settings` (one call per changed key).
  - The package grid reads `GET /api/packages` and saves changed packages with `PUT /api/packages`.
  - **Delete the PayMongo toggle** (main spec §10: PayMongo is removed).
- [ ] **Step 3: Verify** on the preview (after `npm test && npm run lint && npm run build`):
  - create a code with days Mon–Thu: the summary line matches board 7's wording, and a Sunday-check-in quote on the public site rejects it with "This promo code isn't valid for that day.";
  - change a weekday rate: the public site shows it.
- [ ] **Step 4: Commit** with the message `feat(portal): promos with day limits and builder on the v2 API`.

### Task 10: Arrivals & Checklists and Inventory & POS tabs (board 8)

**Files:**
- Create:
  - `src/admin/tabs/ArrivalsTab.jsx`, `src/admin/tabs/InventoryTab.jsx`: markup moved from `StaffOperationsPage.jsx`'s two tabs.
- Modify:
  - `src/admin/CompleteStay.jsx` (reuse from Task 6)
  - `src/admin/AdminPortal.jsx`: `onCheckIn` sets `activeTab = 'gatepass'` and a `gatepassCode` state passed to the Gatepass tab as `initialCode`.
- Delete: `src/pages/StaffOperationsPage.jsx`
- Reference: `Arrivals.dc.html`

**Interfaces:**
- Consumes:
  - `GET /api/operations/arrivals?from=` (items + `posCatalog`)
  - `PATCH /api/bookings/:ref/operations {checklist?, floaterDepositStatus?}`
  - `POST /api/bookings/:ref/addons {itemKey, qty}`
  - `POST /api/bookings/:ref/payments` (gate payment: `{kind: 'PAYMENT', amount, method: 'CASH'|'GCASH', reference?, paidOn: today}`)
  - `POST /api/bookings/:ref/complete`
  - `GET /api/inventory`, `PATCH /api/inventory/:key`
  - `stayBadge`, `payBadge`, `outstandingOf`, `gateAmountError`, `completeWarning`
- Produces: `onCheckIn(reference)`, which switches to the Gatepass tab with the code box filled (Task 11).

- [ ] **Step 1: Arrivals.** Keep the existing card layout. Each card shows `stayBadge` and `payBadge` side by side, as on board 8.
  - The old **Check In Guest** button becomes **Check in at gate** and calls `onCheckIn(reference)`. It is hidden once `admission` exists.
  - The checklist, floater deposit and POS buttons call the endpoints above. The POS buttons are built from `posCatalog`.
- [ ] **Step 2: Gate payment** (`payments.record_gate`, or `payments.record`; shown when the outstanding balance is > 0). Board 8 has the layout.
  - **+ Record gate payment** opens a form with:
    - an amount field labelled `` `Amount (part payment is fine, up to ${formatPHP(due)})` ``;
    - Cash/GCash;
    - a GCash reference field (GCash only).
  - Validate with `gateAmountError` before sending.
- [ ] **Step 3: Mark stay completed** (`operations.complete`), via `CompleteStay`.
  - If `completeWarning(item)` is non-null, show it in an `role="alertdialog"` with **Complete anyway** and **Go back**.
  - Otherwise complete straight away.
  - Server `NOT_STARTED` shows "This stay has not started yet."
- [ ] **Step 4: Inventory.** Keep the markup. ± stock calls `PATCH /api/inventory/:key {stockCount}`; read `functions/api/inventory/[key].js` for the field names. Delete `StaffOperationsPage.jsx` and its PIN copy.
- [ ] **Step 5: Verify** on the preview at 390 px wide (after `npm test && npm run lint && npm run build`):
  - a caretaker records a ₱1,000 cash part payment, and the badge becomes "Partially paid · ₱… due";
  - completing with a balance shows the warning;
  - after completing, the card shows "Completed".
- [ ] **Step 6: Commit** with the message `feat(portal): arrivals with gate payments and completion; inventory on v2 API`.

### Task 11: Gatepass tab: scan, check, admit, turn away (boards 4a–4c)

**Files:**
- Create: `src/admin/tabs/GatepassTab.jsx`
- Modify: `package.json` / `package-lock.json` (`npm install qr-scanner`)
- Reference: `GatepassScan.dc.html`, `GatepassResult.dc.html`, `GatepassReject.dc.html`

**Interfaces:**
- Consumes:
  - `POST /api/gatepass/validate {code}`
  - `POST /api/gatepass/accept {code, guestsAdmitted}`
  - `POST /api/gatepass/reject {code, reason}`
  - `REJECT_REASONS`, `rejectReason`, `formatPHP`
  - `initialCode` prop (from `onCheckIn`)

- [ ] **Step 1: Scan screen (4a).**
  - A **Scan** button starts `qr-scanner` (lazy `import('qr-scanner')`) on a `<video>`. Show a switch-camera control if more than one camera exists, and a **Stop** button.
  - A denied permission shows "Camera access was blocked. Allow it in the browser settings, or type the code below." No camera shows "No camera found. Type the code below."
  - A code box plus **Validate**.
  - A scan result or Validate calls `/validate`. The camera always stops when the tab unmounts.
- [ ] **Step 2: Result screen (4b).**
  - The verdict banner uses board 4b's colours: green **Valid: OK to admit**. ALREADY_ADMITTED shows who, when and how many.
  - Booking facts follow.
  - **Balance to collect** shows only when the response carries it.
  - The headcount stepper (−/+ and input, 1–200, default = booked guests) and **Accept Admission** call `/accept`. Success flashes "Admitted N guests · FORTS-…" and returns to the scan screen.
  - **Reject…** opens 4c.
- [ ] **Step 3: Turn-away sheet (4c).** A bottom sheet over the result screen with:
  - the title **Turn guests away**;
  - the line "This records who, when and why. It does not cancel the booking.";
  - `REJECT_REASONS` as single-select chips;
  - a **Details** textarea;
  - **Turn away & record**, which calls `/reject` with `rejectReason(chip, details)`;
  - **Go back**.

  An OUTSIDE_WINDOW or NOT_FOUND verdict shows the amber **Not valid today** / **Code not found** banner, and Reject is offered.
- [ ] **Step 4: Verify** on a phone browser against the preview (after `npm test && npm run lint && npm run build`):
  - scan a confirmed booking's tracker QR and admit 18;
  - a second scan shows "already admitted by …";
  - an unknown code can be turned away with a reason, and the booking's activity log shows the rejection.
- [ ] **Step 5: Commit** with the message `feat(portal): gatepass scanner with admit and turn-away`.

### Task 12: Cleanup and final checks

**Files:**
- Delete: `src/utils/localStoreFallback.js`
- Modify:
  - `src/admin/tabs/LegacyTabs.jsx` → rename to `src/admin/tabs/AnalyticsTab.jsx`. The old analytics JSX stays unchanged; it calls `api('/admin/analytics?…')` and shows `error.message` in the existing notice until Plan 6 replaces it (design §7 item 6).
  - `src/admin/AdminPortal.jsx`, the remaining imports.

- [ ] **Step 1: Confirm nothing remains.**
  - `grep -rn "localStoreFallback\|apiFetchWithFallback\|getLocalDemoState\|246810\|STAFF_PIN\|theforts_admin_token\|API unreachable" src` returns nothing.
  - `grep -rn "Authorization" src` returns nothing.
- [ ] **Step 2: Run the full check**

Run: `npm test && npm run lint && npm run build`
Expected: all PASS, and the build has no warnings about missing modules.

- [ ] **Step 3: Preview smoke list for the owner.**

Write `docs/superpowers/plans/plan-5b-smoke.md`. It has one line per board, each with the action and the expected result from Tasks 4–11, plus the Review Focus items 1–5. The owner runs it after the owner-approved push to `v2-backend`.
- [ ] **Step 4: Commit** with the message `chore(portal): remove demo fallback; analytics tab awaits Plan 6`.
