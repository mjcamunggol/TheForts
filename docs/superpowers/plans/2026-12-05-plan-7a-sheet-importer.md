# Plan 7a: Google Sheet Importer and Reconcile Report — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build the scripts that turn CSV exports of the v1 Bookings Sheet into an idempotent D1 import plus a reconcile report. Build them now, against the Sheet's known columns and made-up sample rows, so the Phase 7 rehearsal only needs the real export once the owner shares the Sheet.

**Architecture:**
- **Parse and plan:** pure Node modules in `scripts/lib/` read the CSV text, map each row by spec §15/§18, and decide conflicts. The output is a plain "import plan" object.
- **Import:** a CLI turns the plan into one `.sql` file of upserts keyed by reference, plus a pre-apply report. A person applies the file with `wrangler d1 execute --file`. Applying is a separate, owner-approved step.
- **Reconcile:** a second CLI reads D1 back via `wrangler d1 execute --json` and compares it with the Sheet.
- **Retired packages:** old v1 packages become inactive catalog rows, so old bookings keep a valid `package_id`.

**Tech Stack:** Node 22 ESM scripts, `node:sqlite` test DB (`test/helpers/d1.js`), `node --test`, no new dependencies.

**Spec:** `docs/superpowers/specs/2026-12-03-theforts-v2-backend-design.md` (§15 migration, §18 migrated payments). Sheet columns are from `docs/superpowers/audit/2026-12-03-repository-audit.md` §7.

## Global Constraints

- **Sheet columns A–P, in order:** BookingID, Timestamp, Status, Category, PackageID, PackageName, CheckInDate, CheckOutDate, OccupiedDates (comma-separated), GuestName, GuestEmail, GuestPhone, GuestCount, TotalRate, DownPayment50, Notes. There is no amount-paid column.
- **Status mapping (§15):**
  - Reserved → PENDING if still within 24h, otherwise EXPIRED
  - Booked → CONFIRMED
  - Done → CONFIRMED (past stay)
  - Inquiry → PENDING (no expiry)
  - Canceled → CANCELLED (note: "migrated, original status Canceled")
- **Money (§15):**
  - TotalRate → original and final price (discount 0).
  - DownPayment50 → required deposit.
  - `Notes` → customer remarks, with any "GCash/Bank Ref" extracted.
- **Migrated payments (§18):**
  - Booked → one payment of DownPayment50.
  - Done → one payment of TotalRate.
  - Both use method MIGRATED with the note "assumed from Sheet status".
  - Reserved, Inquiry and Canceled → no payment.
- **Time blocks (§15):**
  - "Future active bookings claim time blocks. **Conflicts are reported, never dropped.**"
  - Staycation (room-only) rows claim overnight blocks (PM, NT, next-day AM). A second staycation on the same night is flagged as a conflict.
- **Idempotent:** "full, idempotent upsert keyed by reference" (§15 step 4). Running the same SQL twice, or a newer export over an older import, must leave exactly one booking, one migrated payment and one MIGRATED log row per reference.
- **Reconcile report (§15 step 3):**
  - row counts per status (Sheet vs D1)
  - sums of TotalRate and DownPayment50
  - every reference present
  - 20 random rows compared field by field
  - a list of conflicts and unparseable rows
- **No remote D1 change, push or deploy without explicit owner approval.** The scripts only write local files. Applying to preview is an owner-approved step in the runbook.
- **Customer data never enters git:**
  - CSV exports, the generated `.sql` and reports live in `migration-out/`, which is gitignored.
  - Test fixtures use made-up names only.
- **D1 `execute --file` rejects `BEGIN`/`COMMIT`.** The generated SQL has no explicit transactions.
- **Free tier only. No new npm dependencies.**

## Review Focus

1. **Multi-line Notes.** Sheets exports `Notes` with quotes, commas and line breaks inside one cell. The parser must keep it as one field, so rows don't shift columns. Test in Task 2.
2. **Re-running after the Sheet changed.** For example, a row moved from Booked to Canceled between rehearsal and cutover. Re-import must release its time blocks and remove its migrated payment, not leave it holding the date. Test in Task 4.
3. **A real v2 booking with the same reference.** Both v1 and v2 use `FORTS-######`. If a preview D1 booking created in v2 shares a reference with a Sheet row, the upsert must not overwrite it, and reconcile must report it. Test in Task 4.
4. **Same reference in two tabs** (main tab and an archive tab). Keep one row and report the duplicate; never import twice. Test in Task 3.
5. **Staff opening a migrated booking on a retired package.** Detail view and the bookings list must still load. Editing guest details must not fail just because the package is inactive. Test in Task 1.

---

### Task 1: Retired v1 packages

**Files:**
- Create: `db/migrations/0008_retired_packages.sql`
- Modify: `functions/api/packages.js` (the `list` query)
- Modify: `test/unit/catalogSeed.test.js` (the "every v2 package round-trips" query)
- Test: `test/api/retiredPackages.test.js`

**Interfaces:**
- Produces: package rows with `is_active = 0` and `display_json = '{"retired":true}'`. Task 3 looks packages up by id among all rows, active or not.

- [ ] **Step 1: Write the failing tests** in `test/api/retiredPackages.test.js`:
  - `retired packages exist, inactive, with v1 rates`:
    - All five ids are present with `is_active === 0` and `JSON.parse(display_json).retired === true`.
    - `staycation-river-loft` has `weekday_rate === 5000`, `weekend_rate === 6000`, `time_slot === 'overnight'`, `category === 'resort'`.
    - `night-tour-short` has `time_slot === 'night'`, `check_in_time === '19:00'`.
  - `admin package list and public catalog hide retired packages`:
    - `GET /api/packages` as Admin returns no id from the five.
    - `GET /api/public/bootstrap` returns none.
    - `PUT /api/packages` naming `staycation-vista` returns 422 (unknown package), the same as any unknown id.
  - `a migrated booking on a retired package loads and its guest details can be edited`:
    - Insert a CONFIRMED booking row on `staycation-hideout` directly (use the `seedBooking` helper with overrides, or an INSERT).
    - `GET /api/bookings/:ref` → 200.
    - The bookings list includes it.
    - Use the existing booking-edit endpoint to change guest name/phone only → 200.
    - If that endpoint re-prices on any edit and rejects inactive packages, change it so a guest-details-only edit skips re-pricing. Note that change in the commit.
- [ ] **Step 2: Run** `node --test test/api/retiredPackages.test.js`. Expected: FAIL (ids missing).
- [ ] **Step 3: Write `0008_retired_packages.sql`.** Five `INSERT INTO packages (id, category, time_slot, name, check_in_time, check_out_time, min_pax, max_pax, weekday_rate, weekend_rate, is_active, sort_order, display_json)` rows, each with `is_active 0` and `display_json '{"retired":true}'`:

  | id | category | time_slot | name | in | out | pax | weekday | weekend | sort |
  |---|---|---|---|---|---|---|---|---|---|
  | staycation-cozy-den | resort | overnight | THE COZY DEN — Cozy Room | 14:00 | 12:00 | 2–4 | 2000 | 2500 | 901 |
  | staycation-vista | resort | overnight | THE VISTA — Overlooking Room | 14:00 | 12:00 | 2–4 | 2800 | 3300 | 902 |
  | staycation-hideout | resort | overnight | THE HIDEOUT — Small Barkada Room | 14:00 | 12:00 | 4–6 | 3000 | 3500 | 903 |
  | staycation-river-loft | resort | overnight | THE RIVER LOFT — Barkada Room | 14:00 | 12:00 | 10–15 | 5000 | 6000 | 904 |
  | night-tour-short | resort | night | Short Stay — Night Tour Promo | 19:00 | 00:00 | 1–30 | 4000 | 4500 | 905 |

  Header comment: why these rows exist (v1 bookings reference them), and that `category` is `resort` because the bookings/packages CHECK allows only `resort`/`events`.
- [ ] **Step 4: Hide retired rows from staff and public lists.**
  - In `packages.js` `list`, add `WHERE json_extract(display_json, '$.retired') IS NULL`.
  - The public catalog already filters `is_active = 1`.
  - Limit the catalogSeed round-trip query the same way, so its 9-row assertion stays true.
- [ ] **Step 5: Run** `npm test`. Expected: all pass. Also add `"0008_retired_packages.sql"` wherever a test pins the migration list, if one does.
- [ ] **Step 6: Commit** `feat(catalog): retired v1 packages for migrated bookings (migration 0008)`.

### Task 2: CSV and Sheet value parsers

**Files:**
- Create: `scripts/lib/sheetParse.mjs`
- Test: `test/unit/sheetParse.test.js`

**Interfaces:**
- Produces:
  - `parseCsv(text: string) -> string[][]`: RFC 4180. Handles quoted fields, `""` escapes, commas and CR/LF/CRLF line breaks inside quotes. Strips a leading BOM. Drops trailing fully-empty lines.
  - `SHEET_COLUMNS`: the 16 header names in A–P order, exactly as in Global Constraints.
  - `readSheetRecords(text: string, file: string) -> { records: Array<{ file, line, cells: Record<SheetColumn, string> }>, warnings: string[] }`:
    - Matches headers case-insensitively, ignoring spaces.
    - If the first row is not a header (its first cell parses with `normalizeGatepassCode`), read the columns positionally in A–P order and add the warning `"<file>: no header row, assumed columns A–P"`.
    - `line` is the 1-based CSV line where the record starts.
  - `parseSheetDate(s: string) -> 'YYYY-MM-DD' | null`: accepts `YYYY-MM-DD`, `M/D/YYYY`, and either of those followed by a time. Rejects impossible dates (`2026-02-30`), using `isDateKey` from `functions/lib/dates.js`.
  - `parseSheetTimestamp(s: string) -> ISO string | null`: `M/D/YYYY H:MM[:SS]`, `YYYY-MM-DD H:MM[:SS]` or full ISO with `Z`. Non-ISO forms are Manila wall time (UTC+8).
  - `parseMoney(s: string) -> number | null`: strips `₱`, `Php`, `PHP`, commas and spaces, then rounds to whole pesos. Blank or non-numeric (e.g. "Custom Quote") → null.
  - `extractPaymentRef(notes: string) -> string | null`: the token after a "GCash Ref", "Bank Ref" or "GCash/Bank Ref" label (case-insensitive; optional `.`/`#`/`:`). Token is `[A-Za-z0-9-]{4,40}`.

- [ ] **Step 1: Write the failing tests** (`test/unit/sheetParse.test.js`):
  - `parseCsv keeps a multi-line quoted Notes cell as one field`: input `'a,b\r\n1,"line one\nline ""two"", ok"\r\n'` → `[['a','b'],['1','line one\nline "two", ok']]`.
  - `parseCsv strips BOM and trailing blank lines`.
  - `readSheetRecords maps headers in any order and case`, and `falls back to A–P with a warning when the first row is a booking`.
  - `parseSheetDate`:
    - `'12/10/2026'` → `'2026-12-10'`.
    - `'2026-12-10'` → same.
    - `'2026-02-30'` → null.
    - `'tomorrow'` → null.
  - `parseSheetTimestamp('12/1/2026 14:05:33')` → `'2026-12-01T06:05:33.000Z'`.
  - `parseMoney`: `'₱7,999.00'` → 7999; `'Php 4,500'` → 4500; `''` → null; `'Custom Quote'` → null.
  - `extractPaymentRef('Paid. GCash Ref: 1234567890123\nSpecial Notes: none')` → `'1234567890123'`; no label → null.
- [ ] **Step 2: Run** `node --test test/unit/sheetParse.test.js`. Expected: FAIL (module missing).
- [ ] **Step 3: Implement** `scripts/lib/sheetParse.mjs`. `parseCsv` is a single-pass character state machine (in-quotes / not). No regex split.
- [ ] **Step 4: Run** the tests. Expected: PASS.
- [ ] **Step 5: Commit** `feat(migration): Sheet CSV and value parsers`.

### Task 3: Row mapping and the import plan

**Files:**
- Create: `scripts/lib/sheetImport.mjs`
- Test: `test/unit/sheetImport.test.js`, fixture `test/fixtures/sheet-sample.csv` (made-up guests only)

**Interfaces:**
- Consumes: Task 2's `readSheetRecords`, `parseSheetDate`, `parseSheetTimestamp`, `parseMoney`, `extractPaymentRef`.
  - From the codebase: `normalizeGatepassCode` (`functions/lib/gatepass.js`), `normalizePhone` (`functions/lib/phone.js`), `slotKeysFor` (`functions/lib/blocks.js`), `paymentStatusFor` (`functions/lib/money.js`), `addDays` / `manilaToday` (`functions/lib/dates.js`).
- Produces: `planImport(records, { packages, now }) -> ImportPlan`. `packages` is every package row (`SELECT * FROM packages`) and `now` is a Date.
  ```
  ImportPlan = {
    rows: ImportRow[],
    conflicts: Array<{ reference, slotKey, heldBy }>,
    unparseable: Array<{ file, line, reason }>,
    duplicates: Array<{ reference, kept: {file,line}, dropped: {file,line} }>,
  }
  ImportRow = {
    reference, sheetStatus, status, packageId, category, timeSlot,
    checkInDate, checkOutDate, checkInTime, checkOutTime, nights,
    guestName, guestEmail, guestPhone, guestCount, customerRemarks,
    totalRate, deposit, amountPaid, paymentStatus, paymentRef,
    createdAt, expiresAt, confirmedAt, cancelledAt, cancelReason, completedAt,
    slotKeys: string[], warnings: string[], file, line,
  }
  ```
- Rules the tests pin:
  - **Unparseable (not imported, listed with a reason):**
    - BookingID that `normalizeGatepassCode` rejects.
    - Status not one of Reserved/Booked/Done/Inquiry/Canceled. Case-insensitive; also accept "Cancelled".
    - PackageID not among `packages`.
    - CheckInDate that `parseSheetDate` rejects.
  - **Warnings only (row still imported):**
    - Bad GuestCount (use 1).
    - Unnormalizable phone: keep the trimmed raw value, or `''` if blank.
    - Email without `@` (use null).
    - TotalRate/DownPayment50 null (use 0).
    - Unparseable Timestamp: `createdAt` becomes the check-in date at 00:00 Manila.
  - **Dates:**
    - `nights` for overnight packages = days from CheckInDate to CheckOutDate. If that isn't ≥ 1, use the OccupiedDates count, else 1 with a warning.
    - For other packages `nights = 1`, and `checkOutDate` follows pricing: night → +1 day; day and event → same day.
    - `checkInTime`/`checkOutTime` come from the package row.
  - **Status:**
    - Reserved → PENDING with `expiresAt = createdAt + 24h` when that is after `now`, else EXPIRED.
    - Inquiry → PENDING, `expiresAt = null`.
    - Booked/Done → CONFIRMED, `confirmedAt = createdAt`.
    - Done also sets `completedAt` = check-out date + package check-out time, Manila → ISO. This is my ruling: Done means the stay finished, so the dashboard shows it as Completed, not overdue.
    - Canceled → CANCELLED, `cancelledAt = createdAt`, `cancelReason = 'migrated, original status Canceled'`.
  - **Money:**
    - `totalRate` → original and final price.
    - `deposit = DownPayment50`.
    - `amountPaid`: Booked → `min(deposit, totalRate)`; Done → `totalRate`; else 0.
    - `paymentStatus = paymentStatusFor(amountPaid, totalRate)`.
    - `paymentRef = extractPaymentRef(Notes)`.
    - `customerRemarks` = Notes trimmed, or null if blank.
  - **Duplicates:** the same reference seen twice → keep the **last** occurrence in input order (the runbook lists archive tabs first and the main tab last), and record the duplicate.
  - **Slots:**
    - Only PENDING/CONFIRMED rows with `checkOutDate >= manilaToday(now)` claim `slotKeysFor(timeSlot, checkInDate, nights)`.
    - Process claimants by `createdAt` ascending, then reference. The earlier booking keeps contested blocks.
    - A later row with any taken block claims **none** (all-or-nothing, like v2 create) and adds one `conflicts` entry per contested block: `heldBy` = the reference holding it.
    - Rows that don't claim have `slotKeys: []`.

- [ ] **Step 1: Write the fixture and failing tests.** Fixture rows (made-up names, `FORTS-9000xx` references), at least one each of:
  - Reserved fresh, Reserved stale, Booked future, Done past, Inquiry event, Canceled.
  - Two future staycations on the same night (different rooms).
  - A row with a multi-line quoted Notes containing `GCash Ref: 1234567890123`.
  - A row with PackageID `bogus`.
  - A duplicate reference.

  Tests, with `now = new Date('2026-12-05T06:00:00Z')`:
  - `maps each Sheet status per spec §15`: assert `status`, `expiresAt`, `completedAt`, `cancelReason` for each kind.
  - `migrated payment amounts follow §18`: Booked → deposit, Done → totalRate, others 0; `paymentStatus` matches.
  - `second staycation on the same night is a conflict and claims nothing`: the later one has `slotKeys: []`; `conflicts` has 3 entries (PM, NT, next-day AM) with `heldBy` = the earlier reference.
  - `past and inactive rows claim no blocks`.
  - `unknown package is unparseable with its file and line`.
  - `duplicate reference keeps the last occurrence and is reported`.
  - `extracts the GCash reference from multi-line notes`.
- [ ] **Step 2: Run** `node --test test/unit/sheetImport.test.js`. Expected: FAIL.
- [ ] **Step 3: Implement `planImport`.** Two passes: map and validate each record, then claim slots in sorted order with a `Map<slotKey, reference>`.
- [ ] **Step 4: Run** the tests. Expected: PASS.
- [ ] **Step 5: Commit** `feat(migration): map Sheet rows to bookings with conflict detection`.

### Task 4: SQL generation and the import CLI

**Files:**
- Create: `scripts/lib/sheetSql.mjs`, `scripts/import-sheet.mjs`
- Modify: `.gitignore` (add `migration-out/`)
- Test: `test/unit/sheetSql.test.js`

**Interfaces:**
- Consumes: `ImportPlan` from Task 3. `q` from `scripts/lib/cli.mjs` is the SQL literal quoter.
- Produces:
  - `MIGRATED_NOTE_PREFIX = 'Imported from Google Sheet'`.
  - `buildImportSql(plan, { now }) -> string`: per row, in this order:
    1. `INSERT INTO bookings (...) VALUES (...) ON CONFLICT(reference) DO UPDATE SET <every mapped column> = excluded.<col>, updated_at = excluded.updated_at WHERE bookings.internal_notes LIKE 'Imported from Google Sheet%'`. The guard makes a real v2 booking with the same reference untouched.
       - `internal_notes = 'Imported from Google Sheet (original status <S>, <file> line <n>)'`
       - `gatepass_code = reference`
       - `source = 'WEBSITE'`
       - `discount_amount = 0`, `base_amount = original_price = final_price = totalRate`
       - `extras_json = '{}'`
       - `created_at = createdAt`, `updated_at = now`
    2. `DELETE FROM booking_slots WHERE booking_id = (SELECT id FROM bookings WHERE reference = ? AND internal_notes LIKE 'Imported from Google Sheet%')`.
    3. For each slot key: `INSERT OR IGNORE INTO booking_slots (slot_date, block, booking_id) SELECT ?, ?, id FROM bookings WHERE reference = ? AND internal_notes LIKE 'Imported from Google Sheet%'`.
    4. If `amountPaid > 0`: `INSERT INTO payments (...)` with `idempotency_key = 'migrated:<reference>'`, kind PAYMENT, method MIGRATED, `reference = paymentRef`, `paid_on = createdAt.slice(0,10)`, `notes = 'assumed from Sheet status'`, then `ON CONFLICT(idempotency_key) DO UPDATE SET amount = excluded.amount, reference = excluded.reference`. Otherwise: `DELETE FROM payments WHERE idempotency_key = 'migrated:<reference>'`.
    5. `INSERT INTO activity_log (booking_id, entity_type, entity_id, action, actor_label, details_json, created_at) SELECT id, 'booking', reference, 'MIGRATED', 'import-sheet script', <json {sheetStatus,file,line}>, now FROM bookings WHERE reference = ? AND internal_notes LIKE ... AND NOT EXISTS (SELECT 1 FROM activity_log WHERE action = 'MIGRATED' AND booking_id = bookings.id)`.

    The file starts with a comment header saying what it is, when it was generated, and how many rows. It has no `BEGIN`/`COMMIT`.
  - `buildPlanReport(plan) -> string` (Markdown):
    - Counts per Sheet status and per mapped status.
    - Sums of TotalRate and DownPayment50.
    - Conflicts table (reference, block, held by).
    - Unparseable table (file, line, reason).
    - Duplicates.
    - Rows with warnings (reference + warning).
    - References only, no guest names.
  - CLI: `node scripts/import-sheet.mjs <csv>... [--out migration-out]`.
    - Reads the package list from the local migrations by running them into a `node:sqlite` memory DB, reusing the loader in `test/helpers/d1.js`, or a copy in `scripts/lib/` if importing a test helper from a script is awkward.
    - Writes `<out>/import.sql` and `<out>/plan-report.md`.
    - Prints counts and both paths.
    - Refuses to write outside the repo's `migration-out/` unless `--out` is given explicitly.

- [ ] **Step 1: Write the failing tests** (`test/unit/sheetSql.test.js`). Each runs the Task 3 fixture through `planImport` → `buildImportSql` → `db.exec(sql)` on `createTestDb()`:
  - `import creates one booking, payment and log row per reference`: counts match `plan.rows.length`; amounts and statuses match the plan; future staycation slots exist.
  - `applying the same SQL twice changes nothing`: counts of bookings, payments, booking_slots and MIGRATED activity rows are identical after the second `exec`.
  - `re-import after Booked→Canceled releases blocks and removes the payment`: plan again with that row's status edited, apply, then assert no `booking_slots` rows and no `migrated:` payment for it, and `status = 'CANCELLED'`.
  - `a v2 booking with the same reference is not overwritten`: seed a normal booking via `seedBooking`, then put its reference on a fixture row and apply. Assert the v2 row's `guest_name`, `final_price` and slots are unchanged.
  - `generated SQL has no BEGIN or COMMIT`.
  - `plan report lists conflicts and unparseable rows and contains no guest names`.
- [ ] **Step 2: Run** `node --test test/unit/sheetSql.test.js`. Expected: FAIL.
- [ ] **Step 3: Implement** `sheetSql.mjs` and the CLI. Add `migration-out/` to `.gitignore`.
- [ ] **Step 4: Run** the tests, then `node scripts/import-sheet.mjs test/fixtures/sheet-sample.csv --out migration-out/sample`. Expected: both files written, and counts printed that match the fixture.
- [ ] **Step 5: Commit** `feat(migration): idempotent import SQL and plan report`.

### Task 5: Reconcile report and the rehearsal runbook

**Files:**
- Create: `scripts/lib/sheetReconcile.mjs`, `scripts/reconcile-sheet.mjs`, `docs/superpowers/plans/plan-7-rehearsal.md`
- Test: `test/unit/sheetReconcile.test.js`

**Interfaces:**
- Consumes: `ImportPlan` (Task 3), `MIGRATED_NOTE_PREFIX` (Task 4).
- Produces:
  - `reconcile(plan, d1, { sample = 20, seed }) -> { ok: boolean, report: string }`.
    - `d1 = { bookings: Row[], payments: Row[], slots: Row[] }`, as returned by `SELECT * FROM bookings`, `SELECT * FROM payments WHERE idempotency_key LIKE 'migrated:%'` and `SELECT slot_date, block, booking_id FROM booking_slots`.
    - The report covers spec §15 step 3:
      - Counts per status (plan vs D1 migrated rows).
      - Sum of `totalRate` vs D1 `original_price`.
      - Sum of `deposit` vs `required_deposit`.
      - Missing references.
      - D1 rows whose `internal_notes` lacks the prefix but whose reference is in the plan (reported as "reference taken by a v2 booking").
      - `sample` rows chosen by a seeded shuffle, compared field by field over status, package_id, check_in_date, check_out_date, nights, guest_name, guest_phone, guest_count, final_price, required_deposit, amount_paid.
      - Expected slot keys not held by that booking (taken by an existing D1 booking).
      - Plus the plan's conflicts and unparseable rows.
    - `ok` is true only when counts, sums and references all match and no sampled field differs.
  - CLI: `node scripts/reconcile-sheet.mjs --db <name> [--env preview] [--remote] <csv>...`.
    - Re-plans from the CSVs with the same `now` logic.
    - Runs the three SELECTs through `npx wrangler d1 execute <db> [--env] [--remote] --json --command "<sql>"` via `execFileSync` (read-only queries).
    - Writes `migration-out/reconcile.md` and exits non-zero when `!ok`.

- [ ] **Step 1: Write the failing tests:**
  - `clean import reconciles ok`: fixture → plan → SQL applied to `createTestDb()` → read the three tables → `reconcile(...).ok === true`, and the report states 20 sampled (or all rows, if fewer).
  - `a changed final price is reported field by field`: `UPDATE` one migrated booking's `final_price`, then `ok === false` and the report names that reference and field.
  - `a missing reference and a v2-owned reference are both reported`.
  - `a block held by an existing booking is reported`: seed a v2 booking on a fixture staycation's night before applying.
- [ ] **Step 2: Run** `node --test test/unit/sheetReconcile.test.js`. Expected: FAIL.
- [ ] **Step 3: Implement** `sheetReconcile.mjs` (a small seeded PRNG for the shuffle, e.g. mulberry32) and the CLI.
- [ ] **Step 4: Write `plan-7-rehearsal.md`**, the owner/operator runbook. Short, numbered:
  1. The owner shares the Sheet + Apps Script as Viewer (spec §15.1).
  2. Download each tab as CSV into `migration-out/`, archive tabs first and the main tab last.
  3. Read `Code.gs` and compare its statuses and columns with this plan's assumptions. Stop if they differ.
  4. Run `node scripts/import-sheet.mjs migration-out/*.csv` and review `plan-report.md`.
  5. **With owner approval:** apply migration 0008, then `npx wrangler d1 execute theforts-db-preview --remote --env preview --file migration-out/import.sql`.
  6. Run `node scripts/reconcile-sheet.mjs --db theforts-db-preview --env preview --remote migration-out/*.csv`.
  7. The owner reviews `reconcile.md` (the Phase 7 gate).
  8. Delete `migration-out/` when Phase 8 is done.

  Also note that months entered as hand figures in `past_months` override system numbers in Analytics (`isHandMonth`), so imported old bookings in those months won't change the report.
- [ ] **Step 5: Run** `npm test`, `npm run lint`. Expected: all pass, lint clean.
- [ ] **Step 6: Commit** `feat(migration): reconcile report and Phase 7 rehearsal runbook`.
