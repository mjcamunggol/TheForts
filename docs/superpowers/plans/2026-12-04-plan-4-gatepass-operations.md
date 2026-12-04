# The Forts v2 Backend — Plan 4: Gatepass & Operations — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Gate staff can scan or type a guest's gatepass, see a verdict, and accept, reject or reverse an admission. Caretakers get arrivals, checklists, the floater deposit, POS add-ons and inventory. Staff can mark a stay completed. Guest emails carry a real QR code. The booking reference (`FORTS-######`) is the gatepass.

**Architecture:**
- Same layout as Plans 1–3: one file per endpoint under `functions/api/`, and plain ESM logic under `functions/lib/`.
- Every state change is one `db.batch()` of conditional SQL, with its activity log row (and outbox rows, if any) in the same batch.
- The QR image is built by a small fixed-size encoder (`lib/qr.js`) that uses the platform's `CompressionStream`. There is no image library.
- Money and contact gating stays in `lib/bookingView.js`.

**Tech Stack:**
- JavaScript (ESM), Cloudflare Pages Functions, the cron Worker, D1 (SQLite) and WebCrypto.
- Tests: `node --test` (Node 26) with the `node:sqlite` D1 stand-in.
- One new **devDependency**, `jsqr` (Apache-2.0), used only to decode the QR in tests.

**Spec:** `docs/superpowers/specs/2026-12-03-theforts-v2-backend-design.md` (cited as §n). Also read:
- `docs/superpowers/plans/2026-12-04-plan-3-booking-management.md` (its Global Constraints and P3-D1…D17 still hold)
- `E:\Claude\theForts-audit\plans\2026-12-04-plan-3-ledger.md` (Rulings P1–P16)

**Plan series:** Plan 4 of 7. Next: **5** Frontend integration, **6** Analytics/expenses/exports/API.md, **7** Migration & cutover.

## Global Constraints

Plan 3's Global Constraints apply unchanged, including:
- free plans only;
- never push to `main`, and push `refs/heads/v2-backend` only inside Task 12 with the owner's approval;
- no deploys or remote D1 changes outside Task 12;
- nothing under `src/` is modified;
- the money rules and the `{ error: { code, message, details } }` format;
- `clock.now()` in new code;
- the commit identity and trailer.

These are added or changed:
- **Dependencies:** no new runtime dependencies. `jsqr` is allowed as a devDependency only.
- **Statement budgets** (middleware `loadAuth` included, asserted with `test/helpers/countDb.js`):
  - reads (`validate`, arrivals, inventory list, booking detail, `qr.png`, tracker): ≤ 10;
  - writes (accept, reject, reverse, complete, operations PATCH, add-on, inventory PATCH): ≤ 15;
  - one cron run: ≤ 45.
- **CPU:** Workers Free allows 10 ms of CPU per request. `GET /api/public/qr.png` must stay under it at p95. Task 12 measures this, and a miss is reported to the owner, not fixed silently.
- **The gatepass is the booking reference** (P4-D1). `bookings.gatepass_code` holds the reference while the pass is live and is NULL once the pass is deleted. Every "delete the gatepass" sets it to NULL.
- **Permissions** (§9): `gatepass.validate`, `gatepass.accept`, `gatepass.reject`, `gatepass.reverse`, `operations.view`, `operations.update`, `operations.collectible`, `operations.complete`, `inventory.view`, `inventory.manage`, `pos.add`. `gatepass.regenerate` is removed (P4-D1).
- **Money in operations responses:**
  - with `payments.view`: everything;
  - with `operations.collectible` but not `payments.view`: only `collectible`;
  - with neither: nothing. Add-on `unitPrice`/`lineTotal` count as money (P4-D11).

## Decisions this plan makes (owner can reverse; each is cheap to change before cutover)

1. **P4-D1 — the reference is the gatepass** (owner decision, 2026-12-04; the guessing risk was explained and accepted).
   - The QR, the tracker link `/track?code=FORTS-######` and the gate all use the reference.
   - Migration `0004`:
     - renames `bookings.gatepass_hash` to `gatepass_code`;
     - sets `gatepass_code = reference` where it was not NULL;
     - drops `gatepass_enc`.
   - `GATEPASS_KEY` is no longer read. The owner may delete the secret after Task 12.
   - Regenerating is meaningless, so `POST /api/bookings/:ref/gatepass/regenerate` is not built. The `gatepass.regenerate` permission is removed, along with its `role_permissions` rows.
   - The tracker lookup (`track/lookup.js`) still emails the link, so a guest who lost the email can get it again.
2. **P4-D2 — a QR image in the emails** (owner decision, 2026-12-04: our own small encoder).
   - The encoder is fixed to QR version 1 (21×21), error-correction level M, alphanumeric mode and mask 0. This skips the 8-mask search that made the Plan 1 spike too slow.
   - The PNG is 1-bit greyscale with 8 px per module and a 4-module quiet zone, so 232×232 px.
   - Served by `GET /api/public/qr.png?code=` and linked from the emails as an `<img>`.
3. **P4-D3 — §7.5's "`email_outbox.html` cleared after 30 days" is moot.** The outbox has no html column, because emails render at send time (Plan 2 D1).
4. **P4-D4 — the POS price list** is a new `site_config` key, `pos_catalog` (`is_public = 0`), seeded from v2's `ON_SITE_ADDONS_CATALOG`.
   - The owner edits it through `PUT /api/settings`.
   - `inventory_items.unit_price` is kept but unused: one price per POS item.
5. **P4-D5 — code input.** `normalizeGatepassCode` takes `FORTS-482910`, `forts 482910`, `FORTS482910` or `482910` and returns `FORTS-482910`. Anything else returns null.
   - `validate` answers an unreadable code with 200 and verdict `NOT_FOUND`, because a scanner may read any QR.
6. **P4-D6 — verdict order.** The first match wins:
   1. no live pass → `NOT_FOUND` (this covers deleted passes: "Gatepass no longer valid");
   2. CANCELLED → `CANCELLED`;
   3. EXPIRED, or an overdue PENDING → `EXPIRED`;
   4. PENDING → `NOT_CONFIRMED`;
   5. an active ACCEPTED admission → `ALREADY_ADMITTED`, with `{ staffUsername, at, guestsAdmitted }`;
   6. outside the admission window → `OUTSIDE_WINDOW`;
   7. otherwise → `OK`.

   The **window** runs from (check-in date + time, Manila) − 2 h until (check-out date + time, Manila), both ends included (§11.5).
7. **P4-D7 — gate rate limit.** `validate`, `accept` and `reject` share the bucket `gate:<userId>`: 60 per 60 s (§10). Over the limit → 429 `RATE_LIMITED`.
8. **P4-D8 — rejecting an unknown pass.** If the code or reference matches no booking, the rejection is only an activity row (`booking_id` NULL, `entity_type 'gatepass'`), with details `{ reference, reason }`. A known booking also gets a `REJECTED` admission row.
9. **P4-D9 — marking a stay completed** needs status CONFIRMED, `completed_at IS NULL` and check-in ≤ today (Manila).
   - Completing a future stay by mistake would delete its pass, so that returns 422 `NOT_STARTED`.
   - Completing does not free the slots.
10. **P4-D10 — POS add-ons.**
    - Only on CONFIRMED bookings.
    - Each item's price comes from `pos_catalog`, never from the client.
    - An item with an `inventoryKey` lowers that stock in the same batch, clamped at 0 as in v2.
    - A wrong line cannot be removed (the spec has no endpoint for it). Admin corrects the bill with a price override.
11. **P4-D11 — add-on money.** `unitPrice` and `lineTotal` are added to `REDACT_KEYS.money`, and add-on lines show them only with `payments.view`.
12. **P4-D12 — tracker rate limit.** References are guessable (P4-D1), so `GET /api/public/track` gets `pub-track:<ip>`: 120 per hour. `qr.png` gets `pub-qr:<ip>`: 60 per 60 s (§11).
13. **P4-D13 — the cron deletes a pass** when `status = 'CONFIRMED' AND completed_at IS NULL AND check_out_date <= today − 7`, logging `GATEPASS_PURGED` as `system`.
14. **P4-D14 — arrivals** are PENDING (not overdue) and CONFIRMED bookings with `check_out_date >= from` and `check_in_date <= from + 6`, ordered by check-in date then time, limit 100. `from` defaults to today (Manila).
15. **P4-D15 — inputs:**
    - `guestsAdmitted` is an integer 1–200;
    - `qty` is 1–50;
    - `reason` is 3–500 characters;
    - `stockCount` is 0–100,000 (set absolutely, as v2's adjust did);
    - `lowStockThreshold` is 0–100,000.
16. **P4-D16 — checklist keys** are v2's `TURNOVER_CHECKLIST_ITEMS` keys: `pool_skimmed`, `rooms_ac_linens`, `cr_sanitized`, `karaoke_wifi`, `lpg_kitchen`, `checkout_inspection`. They are copied into `lib/operations.js`, because functions don't import `src/`. `floaterDepositStatus` is one of `none`, `held` or `refunded`.

## Review Focus

1. **Two phones press Accept at the same instant.** One gets 201. The other gets 409 `ALREADY_ADMITTED` with who and when, and there is exactly one active ACCEPTED row (the unique index). After a reverse, a new Accept succeeds. → Task 5.
2. **A night stay crosses midnight** (night tour 20:00 → 05:00 the next day). Accepting at 01:00 on the check-out date is `OK`; at 05:01 it is `OUTSIDE_WINDOW`; at 17:59 on the check-in date it is `OUTSIDE_WINDOW`; at 18:00 it is `OK`. → Task 4.
3. **A collectible-only role** (`gatepass.validate` + `operations.collectible` + `pos.add`) sees `collectible` on validate, arrivals and add-on responses, and never `money`, `unitPrice` or `lineTotal`. That includes the `POS_ADDED` activity details. → Tasks 4, 8.
4. **A POS add-on on a fully PAID booking** turns it PARTIALLY_PAID in the same batch, and `collectible` rises by the line total. → Task 8.
5. **A deleted pass** (cancelled, expired, completed or purged by the cron) gets verdict `NOT_FOUND` from `validate`, 404 from `qr.png` and `/api/public/track`, and accept → 409 `INVALID_STATE`. → Tasks 1, 3, 4, 10.

---

## File Structure

| File | Responsibility | Task |
|---|---|---|
| `db/migrations/0004_gatepass_operations.sql` | rename/drop gatepass columns, add-on index, permission cleanup, inventory + `pos_catalog` seed | 1 |
| `functions/lib/gatepass.js` (rewrite) | `normalizeGatepassCode` only | 1 |
| `functions/lib/createBooking.js`, `bookings.js`, `expiry.js`, `trackBooking.js`, `outbox.js`, `api/bookings/index.js`, `api/bookings/[ref]/cancel.js`, `api/public/bookings.js`, `api/public/track/index.js`, `track/lookup.js`, `permissions.js` (modify) | follow the rename and drop | 1 |
| `functions/lib/qr.js` | `qrMatrix(text)`, `qrPng(matrix)` | 2 |
| `functions/api/public/qr.png.js` | the QR image | 3 |
| `functions/lib/emailTemplates.js` (modify) | QR `<img>` in the gatepass block | 3 |
| `functions/lib/gate.js` | `admissionWindow`, `verdictFor`, `findPass` | 4 |
| `functions/api/gatepass/validate.js`, `accept.js` | gate | 4, 5 |
| `functions/api/gatepass/reject.js`, `functions/api/bookings/[ref]/admissions/[id]/reverse.js` | gate | 6 |
| `functions/lib/operations.js` | checklist keys, floater statuses, `addonOut`, `admissionOut` | 7 |
| `functions/api/operations/arrivals.js`, `functions/api/bookings/[ref]/operations.js` | operations | 7 |
| `functions/api/bookings/[ref].js` (modify GET) | `addons` and `admissions` in the detail | 7 |
| `functions/api/bookings/[ref]/addons.js`, `functions/api/settings.js` (modify) | POS and the `pos_catalog` validator | 8 |
| `functions/api/inventory/index.js`, `functions/api/inventory/[key].js` | inventory | 9 |
| `functions/api/bookings/[ref]/complete.js`, `workers/cron/index.js` (modify) | completion and the 7-day purge | 10 |
| delete `functions/api/staff/operations.js`; `scripts/smoke-staff.mjs` (modify) | cleanup and smoke | 11 |

---

### Task 1: The reference becomes the gatepass

**Files:**
- Create: `db/migrations/0004_gatepass_operations.sql`
- Rewrite: `functions/lib/gatepass.js`
- Modify: every caller listed in the File Structure row for Task 1; `test/helpers/booking.js` (`seedBooking`), `scripts/smoke-booking.mjs`, `scripts/smoke-staff.mjs`, `workers/cron/wrangler.toml` (drop any `GATEPASS_KEY` note)
- Test: `test/unit/gatepass.test.js` (rewrite), `test/unit/schema.test.js`, `test/unit/permissions.test.js` (its expected key list drops `gatepass.regenerate`), plus the existing suites that touch the gatepass

**Interfaces:**
- Produces: `normalizeGatepassCode(input: unknown) → 'FORTS-######' | null` (P4-D5).
- Produces: `bookings.gatepass_code TEXT UNIQUE`, which equals `reference` while live and is NULL once deleted. The old `gatepass_enc` column is gone.
- `newGatepassCode`, `gatepassHash`, `encryptGatepass` and `decryptGatepass` are deleted. Code that returned a decrypted code now returns `row.gatepass_code`.
- Migration `0004`, in this order:
  ```sql
  ALTER TABLE bookings RENAME COLUMN gatepass_hash TO gatepass_code;
  UPDATE bookings SET gatepass_code = reference WHERE gatepass_code IS NOT NULL;
  ALTER TABLE bookings DROP COLUMN gatepass_enc;
  CREATE INDEX idx_addons_booking ON booking_addons(booking_id);
  DELETE FROM role_permissions WHERE permission_key = 'gatepass.regenerate';
  -- seeds: 5 inventory_items rows (v2 DEFAULT_INVENTORY in src/utils/localStoreFallback.js) and
  -- site_config ('pos_catalog', <v2 ON_SITE_ADDONS_CATALOG as JSON>, is_public 0)
  ```
  - The `UNIQUE` on the renamed column survives the rename. If D1 refuses `DROP COLUMN` because of an index, drop that index first (none exists on `gatepass_enc` today).
  - The seed JSON items are `{ itemKey, label, unitPrice, inventoryKey }`, exactly v2's eight entries.
- `GET /api/public/track` adds the `pub-track:<ip>` limit (P4-D12), and its `gatepassCode` field returns the reference.
- `outbox.js` passes `gatepassCode: row.gatepass_code` to the templates for `GATEPASS_KINDS` (no decrypt).
- `permissions.js` removes the `gatepass.regenerate` entry.

- [ ] **Step 1: Write the failing tests.**
  - `normalizeGatepassCode`:
    - `'FORTS-482910'`, `' forts 482910 '`, `'FORTS482910'` and `'482910'` → `'FORTS-482910'`;
    - `'FORTS-48291'`, `'K7QM-3XRP-9DTA'`, `''`, `null` and `123456` (a number) → null.
  - schema:
    - `gatepass_code` exists, `gatepass_hash` and `gatepass_enc` do not;
    - the `inventory_items` rows equal v2 `DEFAULT_INVENTORY` (import it from `src/utils/localStoreFallback.js`; reading `src/` in a test is fine);
    - `pos_catalog` parses to v2 `ON_SITE_ADDONS_CATALOG` (`itemKey`, `label`, `unitPrice`, `inventoryKey`).
  - migration on existing data: build a DB with `0001–0003`, insert a booking with a `gatepass_hash`, apply `0004` → `gatepass_code` = its reference. A second booking with NULL stays NULL.
  - `public create returns the reference as gatepassCode`, and `/api/public/track?code=<reference>` → 200, while `?code=482910` (digits only) → 200 for the same booking.
  - `track rate limit`: the 121st call from one IP in an hour → 429.
  - `cancel clears gatepass_code`; `expiry clears gatepass_code`. Update the existing assertions to the new column name.
  - `GATEPASS_KEY` unset → public create still 201 (the key is no longer needed).
  - `permissions`: `isKnownPermission('gatepass.regenerate')` is false.
- [ ] **Step 2: Run** `npm test`. Expected: the new tests FAIL.
- [ ] **Step 3: Implement.** First run `grep -rn "gatepass_hash\|gatepass_enc\|GatepassCode\|crypt.*Gatepass\|gatepassHash\|GATEPASS_KEY" functions workers scripts test`, and make every hit follow the rename.
- [ ] **Step 4: Run** `npm test`, `npx eslint functions workers scripts test` and `npm run build:functions`. Expected: all PASS, 0 errors.
- [ ] **Step 5: Commit**: `feat(gatepass): the booking reference is the gatepass; migration 0004 with inventory and POS seed`.

### Task 2: QR encoder and PNG writer

**Files:**
- Create: `functions/lib/qr.js`
- Modify: `package.json` (devDependency `jsqr`)
- Test: `test/unit/qr.test.js`

**Interfaces:**
- `qrMatrix(text: string) → Uint8Array(441)`, row-major 21×21, where 1 = dark.
  - It throws `RangeError` unless `text` matches `^[0-9A-Z $%*+\-./:]{1,20}$`, the alphanumeric capacity of version 1-M.
- `qrPng(matrix: Uint8Array) → Promise<Uint8Array>`.
- Pinned values (the implementer writes the algorithm; these are the choices it can't infer):
  - Version 1, EC level M: 16 data codewords and 10 EC codewords (one block).
  - Mode indicator `0010`, a 9-bit character count, and 11 bits per character pair (6 for an odd last character).
  - Terminator up to 4 zero bits, then pad to a byte, then pad codewords `0xEC 0x11` alternating.
  - Reed–Solomon over GF(256) with primitive polynomial `0x11D`, using the generator polynomial for 10 EC codewords.
  - Mask 0: invert where `(row + col) % 2 === 0`, on data modules only.
  - The 15-bit format string for M + mask 0 is `101010000010010`. Place both copies, plus the dark module at (13, 8).
  - PNG: signature; `IHDR` 232×232, bit depth 1, colour type 0; one `IDAT`, deflated with `new CompressionStream('deflate')` (zlib-wrapped); `IEND`.
    - Each row is filter byte 0 followed by 29 bytes. Dark = bit 0, light = bit 1.
    - Scale 8, with a 4-module light border.
    - CRC-32 uses a 256-entry table built once at module load.

- [ ] **Step 1: Write the failing tests.**
  - `round trip with jsQR`: for `'FORTS-482910'`, `'FORTS-100000'` and `'FORTS-999999'`, build an RGBA image from `qrMatrix` (scale 4, 4-module border) → `jsQR(data, w, h).data === text`.
  - `rejects`: lowercase, 21 characters and `''` → `RangeError`.
  - `png`:
    - starts with the 8-byte PNG signature, and `IHDR` says 232×232, depth 1, type 0;
    - every chunk's CRC equals `zlib.crc32(type + data)`;
    - inflating `IDAT` with `node:zlib` `inflateSync` gives 232 rows of 30 bytes, and pixel (16 + 8c, 16 + 8r) is dark exactly when `matrix[r * 21 + c] === 1`.
- [ ] **Step 2: Run.** Expected: FAIL (module missing).
- [ ] **Step 3: Implement** `qr.js`, and `npm i -D jsqr`.
- [ ] **Step 4: Run** `npm test`. Expected: PASS.
- [ ] **Step 5: Commit**: `feat(qr): fixed version-1 QR encoder and 1-bit PNG writer`.

### Task 3: QR image endpoint and QR in emails

**Files:**
- Create: `functions/api/public/qr.png.js`
- Modify: `functions/lib/emailTemplates.js` (`gatepassBlock`)
- Test: `test/api/qrPng.test.js`, `test/unit/emailTemplates.test.js`

**Interfaces:**
- `GET /api/public/qr.png?code=…` (public; the file name `qr.png.js` should serve the path `/api/public/qr.png`. Confirm it in the routes that `npm run build:functions` prints. If the dot isn't routed, use `functions/api/public/qr.js` (path `/api/public/qr`) and change the email `<img>` to match. Email clients go by the `Content-Type`, not the extension):
  1. `normalizeGatepassCode`. If invalid → 404.
  2. Apply `pub-qr:<ip>` 60/60 s → 429.
  3. One read: `SELECT 1 FROM bookings WHERE gatepass_code = ? AND status IN ('PENDING','CONFIRMED')`. If there is no row → 404 (a JSON error).
  4. Respond 200 with `Content-Type: image/png`, `Cache-Control: public, max-age=3600` and `X-Content-Type-Options: nosniff`. The body is `qrPng(qrMatrix(code))`.
  5. Budget ≤ 10 (expect 2 statements; public paths do no `loadAuth`).
- `gatepassBlock(gatepassCode, siteUrl)` adds, above the code text:
  `<img src="{siteUrl}/api/public/qr.png?code={code}" width="200" height="200" alt="Gatepass QR code for {code}" style="display:block;margin:0 auto;">`
  - The label text above the code becomes "Your gatepass".
  - The tracker link is `{siteUrl}/track?code={code}`, using the reference.

- [ ] **Step 1: Write the failing tests.**
  - `qr.png for a live booking`: 200, `image/png`, and the body decodes (jsQR, via inflating it as in Task 2) to the reference.
  - `qr.png after cancel` → 404; `garbage code` → 404; the 61st call in a minute → 429; budget ≤ 10.
  - email: rendering `GUEST_CONFIRMED` contains the `<img` with `/api/public/qr.png?code=FORTS-` and the alt text. `GUEST_EXPIRED` contains no `<img`.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npm test`. Expected: PASS.
- [ ] **Step 5: Commit**: `feat(gatepass): hosted QR image and QR in guest emails`.

### Task 4: Gate validation

**Files:**
- Create: `functions/lib/gate.js`, `functions/api/gatepass/validate.js`
- Test: `test/unit/gate.test.js`, `test/api/gatepass.test.js`

**Interfaces:**
- `admissionWindow(row) → { opensAt: ISO, closesAt: ISO }`:
  - `opensAt` = `Date.parse(`${check_in_date}T${check_in_time}:00+08:00`) − 2 h`;
  - `closesAt` = `Date.parse(`${check_out_date}T${check_out_time}:00+08:00`)`.
- `findPass(db, code) → row | null`. One statement: `BOOKING_SELECT` columns plus the active admission (`a.id AS admission_id, a.created_at AS admitted_at, a.guests_admitted, u.username AS admitted_by`) via `LEFT JOIN gatepass_admissions a ON a.booking_id = b.id AND a.action = 'ACCEPTED' AND a.reversed_at IS NULL LEFT JOIN users u ON u.id = a.staff_user_id`, `WHERE b.gatepass_code = ?`.
- `verdictFor(row | null, nowIso) → 'OK' | 'NOT_FOUND' | 'CANCELLED' | 'EXPIRED' | 'NOT_CONFIRMED' | 'ALREADY_ADMITTED' | 'OUTSIDE_WINDOW'` (order per P4-D6; overdue via `isOverdue`).
- `POST /api/gatepass/validate { code }` (`gatepass.validate`):
  - gate rate limit (P4-D7);
  - response 200:
    ```
    { verdict,
      booking: bookingOut(row, auth, { full: false }) | null,
      admission: { id, staffUsername, at, guestsAdmitted } | null,
      window: { opensAt, closesAt } | null }
    ```
  - no writes besides the rate-limit row; budget ≤ 10.

- [ ] **Step 1: Write the failing tests.**
  - `gate.test.js`: every verdict, one test each, in P4-D6 order. Review Focus 2 night-tour times: use `fixedClock` with the times in Manila converted to UTC.
  - `gatepass.test.js`:
    - `validate OK for a confirmed booking in the window`;
    - `NOT_CONFIRMED for PENDING`;
    - `NOT_FOUND for garbage and for a cancelled booking's reference` (Review Focus 5);
    - `collectible-only role sees collectible, no money` (Review Focus 3);
    - `no permission → 403`;
    - `61st validate in a minute → 429`;
    - budget ≤ 10.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npm test`. Expected: PASS.
- [ ] **Step 5: Commit**: `feat(gatepass): validate with verdicts and admission window`.

### Task 5: Accept admission

**Files:**
- Create: `functions/api/gatepass/accept.js`
- Modify: `functions/lib/bookings.js` (`constraintOf` → `'admission_active'` when the message names `ux_admission_active`, or `gatepass_admissions.booking_id` on node:sqlite)
- Test: `test/api/gatepass.test.js`

**Interfaces:**
- `POST /api/gatepass/accept { code, guestsAdmitted }` (`gatepass.accept`):
  1. Gate rate limit. Parse `guestsAdmitted` (P4-D15) → 422 `INVALID_INPUT`.
  2. `findPass` + `verdictFor`:
     - `NOT_FOUND` → 404 `NOT_FOUND`;
     - `ALREADY_ADMITTED` → 409 `ALREADY_ADMITTED` with `details: { staffUsername, at, guestsAdmitted }`;
     - `OUTSIDE_WINDOW` → 422 `OUTSIDE_WINDOW`;
     - any other non-OK verdict → 409 `INVALID_STATE` with `details: { verdict }`.
  3. One batch:
     - `INSERT INTO gatepass_admissions (booking_id, action, guests_admitted, staff_user_id, created_at) SELECT id, 'ACCEPTED', ?, ?, ? FROM bookings WHERE id = ? AND status = 'CONFIRMED' AND gatepass_code = ?`;
     - log `GATEPASS_ACCEPTED` (`when` an active admission with `created_at = ?now` exists) with details `{ guestsAdmitted, bookedGuests }`.
  4. Error handling:
     - `admission_active` → re-read with `findPass` → 409 `ALREADY_ADMITTED` with who and when;
     - 0 rows inserted → 409 `INVALID_STATE`.
  5. Response 201 `{ admission: { id, staffUsername, at, guestsAdmitted }, booking: bookingOut(…, { full: false }) }`.
  6. Budget ≤ 15.

- [ ] **Step 1: Write the failing tests.**
  - `accept records who and how many`: 201; one row with `staff_user_id` = the caller; one activity row `GATEPASS_ACCEPTED`.
  - `parallel accepts` (Review Focus 1): `Promise.all` of two accepts → exactly one 201 and one 409 `ALREADY_ADMITTED`, and `details.staffUsername` is set.
  - `second accept later → 409 with who/when`.
  - `accept PENDING → 409 INVALID_STATE`; `outside window → 422`; `guestsAdmitted 0 or 201 → 422`; `no permission → 403`; budget ≤ 15.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npm test`. Expected: PASS.
- [ ] **Step 5: Commit**: `feat(gatepass): accept admission guarded by the unique index`.

### Task 6: Reject and reverse

**Files:**
- Create: `functions/api/gatepass/reject.js`, `functions/api/bookings/[ref]/admissions/[id]/reverse.js`
- Test: `test/api/gatepass.test.js`

**Interfaces:**
- `POST /api/gatepass/reject { code?, reference?, reason }` (`gatepass.reject`):
  1. Gate rate limit. At least one of `code`/`reference` → else 422. Both go through `normalizeGatepassCode` (they are the same format now).
  2. Look the booking up by `reference` (any status).
  3. Write:
     - found → one batch: insert a `REJECTED` row (`reason`, `staff_user_id`) + log `GATEPASS_REJECTED` `{ reason }`;
     - not found → only the log row (P4-D8) with `{ reference: <normalized or raw ≤ 40 chars>, reason }`.
  4. Response 201 `{ rejected: true, reference: <found reference or null> }`. Budget ≤ 15.
- `POST /api/bookings/:ref/admissions/:id/reverse { reason }` (`gatepass.reverse`):
  1. `bookingOr404`.
  2. One batch:
     - `UPDATE gatepass_admissions SET reversed_at = ?, reversed_by_user_id = ?, reverse_reason = ? WHERE id = ? AND booking_id = ? AND action = 'ACCEPTED' AND reversed_at IS NULL`;
     - log `ADMISSION_REVERSED` (`when` `reversed_at = ?now`) with `{ admissionId, reason }`.
  3. If 0 changes, check that the admission exists for that booking → else 404, or 409 `ALREADY_REVERSED`.
  4. Response 200 `{ admissionId, reversedAt }`. Budget ≤ 15.

- [ ] **Step 1: Write the failing tests.**
  - `reject known booking`: one REJECTED row, logged.
  - `reject unknown reference`: no admission row, one activity row with `booking_id` NULL.
  - `reject without code and reference → 422`; `reason 'ab' → 422`.
  - `reverse then accept again succeeds` (Review Focus 1), and the original row still has its `created_at` and `staff_user_id`.
  - `reverse twice → 409 ALREADY_REVERSED`; `admission of another booking → 404`; `no permission → 403`; budgets ≤ 15.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npm test`. Expected: PASS.
- [ ] **Step 5: Commit**: `feat(gatepass): reject and reverse admissions`.

### Task 7: Arrivals, checklists and the floater deposit

**Files:**
- Create: `functions/lib/operations.js`, `functions/api/operations/arrivals.js`, `functions/api/bookings/[ref]/operations.js`
- Modify: `functions/api/bookings/[ref].js` (GET adds `addons` and `admissions`), `functions/lib/bookingView.js` (`REDACT_KEYS.money` += `unitPrice`, `lineTotal`)
- Test: `test/api/operations.test.js`, `test/api/bookingsRead.test.js`

**Interfaces:**
- `lib/operations.js` exports:
  - `CHECKLIST_KEYS` (P4-D16);
  - `FLOATER_STATUSES = ['none','held','refunded']`;
  - `parseChecklist(x) → object` (only known keys, boolean values; else 422);
  - `addonOut(r, auth) → { id, itemKey, label, qty, addedBy, createdAt, unitPrice?, lineTotal? }` (money only with `payments.view`);
  - `admissionOut(r) → { id, action, guestsAdmitted, staffUsername, reason, createdAt, reversedAt, reversedBy, reverseReason }`.
- `GET /api/operations/arrivals?from=` (`operations.view`), with scope per P4-D14:
  - items: `{ ...bookingOut(row, auth, { full: true }), checklist, admission, addons }`;
  - one bookings query (active admission joined in), plus one `booking_addons` query for all listed ids (`booking_id IN (SELECT value FROM json_each(?))`);
  - budget ≤ 10.
- `PATCH /api/bookings/:ref/operations { checklist?, floaterDepositStatus? }` (`operations.update`):
  - at least one field → else 422;
  - status PENDING/CONFIRMED → else 409 `INVALID_STATE`;
  - one batch: `UPDATE … WHERE id = ? AND status IN ('PENDING','CONFIRMED')`, plus log `OPERATIONS_UPDATED` `{ before, after }` (only the changed fields);
  - response 200 `{ reference, checklist, floaterDepositStatus }`;
  - budget ≤ 15.
- Booking detail GET adds `addons` (`addonOut`) and `admissions` (all rows, newest first, `admissionOut`) in its existing batch. Budget still ≤ 10.

- [ ] **Step 1: Write the failing tests.**
  - `arrivals window`: bookings on from−1 (checkout = from, so included), from+6 (included) and from+7 (excluded); an overdue PENDING is excluded and a CANCELLED is excluded.
  - `arrivals shows checklist, admission and add-ons`; `collectible-only role` (Review Focus 3): `collectible` is present, and there is no `money` and no `unitPrice`.
  - `patch checklist and floater`: saved, logged, and an unknown key → 422; `floaterDepositStatus 'lost' → 422`; `CANCELLED → 409`.
  - `detail includes addons and admissions`; budgets.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npm test`. Expected: PASS.
- [ ] **Step 5: Commit**: `feat(ops): arrivals, checklists and floater deposit`.

### Task 8: POS add-ons and the POS price list

**Files:**
- Create: `functions/api/bookings/[ref]/addons.js`
- Modify: `functions/api/settings.js` (a `pos_catalog` validator)
- Test: `test/api/addons.test.js`, `test/api/catalogAdmin.test.js` (settings)

**Interfaces:**
- `POST /api/bookings/:ref/addons { itemKey, qty }` (`pos.add`):
  1. `bookingOr404`; status CONFIRMED → else 409 `INVALID_STATE`.
  2. Read `pos_catalog` (1 statement). An unknown `itemKey` → 422 `UNKNOWN_ITEM`.
  3. One batch, all conditioned on `id = ? AND status = 'CONFIRMED'`:
     - `INSERT INTO booking_addons … SELECT …`;
     - `UPDATE bookings SET onsite_addons_total = onsite_addons_total + ?lineTotal, updated_at = ?`;
     - `recomputePaidStmts` (the due amount changed);
     - if there is an `inventoryKey`: `UPDATE inventory_items SET stock_count = MAX(0, stock_count - ?qty), updated_at = ? WHERE item_key = ?`;
     - log `POS_ADDED` `{ itemKey, label, qty, unitPrice, lineTotal }`.
  4. Response 201 `{ addon: addonOut(…), money | collectible }`, using the same gating as payments (Plan 3 Task 9 response).
  5. Budget ≤ 15.
- `pos_catalog` validator:
  - an array of 1–50 `{ itemKey: /^[a-z0-9-]{1,40}$/, label: 1–80 characters, unitPrice: int 0–100000, inventoryKey: /^[a-z0-9-]{1,40}$/ | null }`;
  - `itemKey` values are unique.

- [ ] **Step 1: Write the failing tests.**
  - `add ice box ×2`: 201, a line of ₱420, `onsite_addons_total` +420, and `ice-box` stock 10 → 8.
  - `PAID booking becomes PARTIALLY_PAID` (Review Focus 4): a booking paid in full, then add `charcoal` → `payment_status 'PARTIALLY_PAID'`, and `collectible` = 20 for a collectible-only role.
  - `client price ignored`: a body with `unitPrice: 1` still charges the catalog price.
  - `stock clamps at 0`; `item without inventory key changes no stock`.
  - `PENDING → 409`; `unknown item → 422`; `qty 51 → 422`; `no permission → 403`.
  - `activity redaction`: the `POS_ADDED` details seen through `/api/bookings/:ref/activity` by a role without `payments.view` have no `unitPrice`/`lineTotal`.
  - settings: `PUT pos_catalog` with a duplicate `itemKey` → 422; with a valid list → saved, and the next add uses the new price.
  - Budget ≤ 15.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npm test`. Expected: PASS.
- [ ] **Step 5: Commit**: `feat(ops): POS add-ons priced from the server catalog`.

### Task 9: Inventory

**Files:**
- Create: `functions/api/inventory/index.js`, `functions/api/inventory/[key].js`
- Test: `test/api/inventory.test.js`

**Interfaces:**
- `GET /api/inventory` (`inventory.view`) → `{ items: [{ itemKey, itemName, unitLabel, stockCount, lowStockThreshold, low: stockCount <= lowStockThreshold, updatedAt }] }`, ordered by `item_name`. Budget ≤ 10.
- `PATCH /api/inventory/:key { stockCount?, lowStockThreshold?, itemName?, unitLabel? }` (`inventory.manage`):
  - at least one field; ranges per P4-D15; `itemName` 1–80 characters and `unitLabel` 1–20;
  - an unknown key → 404;
  - one batch: the update + log `INVENTORY_UPDATED` (`entity_type 'inventory'`, `entity_id` = key) `{ before, after }`;
  - 200 with the item. Budget ≤ 15.

- [ ] **Step 1: Write the failing tests.** List seeded (5 items, `low` computed); patch stock → logged; `-1 → 422`; `unknown → 404`; a `pos.add`-only role → 403 on both; budgets.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npm test`. Expected: PASS.
- [ ] **Step 5: Commit**: `feat(ops): inventory list and stock updates`.

### Task 10: Mark a stay completed, and the 7-day purge

**Files:**
- Create: `functions/api/bookings/[ref]/complete.js`
- Modify: `workers/cron/index.js`
- Test: `test/api/complete.test.js`, `test/unit/cron.test.js`

**Interfaces:**
- `POST /api/bookings/:ref/complete` (`operations.complete`), rules per P4-D9:
  - the checks: not CONFIRMED → 409 `INVALID_STATE`; already completed → 409 `ALREADY_COMPLETED`; future check-in → 422 `NOT_STARTED`;
  - one batch:
    - `UPDATE bookings SET completed_at = ?, completed_by_user_id = ?, gatepass_code = NULL, updated_at = ? WHERE id = ? AND status = 'CONFIRMED' AND completed_at IS NULL`;
    - log `BOOKING_COMPLETED` (`when completed_at = ?now`);
  - 0 changes → 409 `ALREADY_COMPLETED`;
  - 200 `{ reference, completedAt }`. Budget ≤ 15.
- Cron (P4-D13): add these two statements, in this order, to the existing mail/purge batch:
  1. `INSERT INTO activity_log … SELECT b.id, 'booking', CAST(b.id AS TEXT), 'GATEPASS_PURGED', NULL, 'system', '{}', NULL, ? FROM bookings b WHERE <due>`
  2. `UPDATE bookings SET gatepass_code = NULL, updated_at = ? WHERE <due>`

  `<due>` = `status = 'CONFIRMED' AND completed_at IS NULL AND gatepass_code IS NOT NULL AND check_out_date <= ?(today − 7)`. Return `gatepassesPurged` in `runCron`'s result. The cron budget stays ≤ 45.

- [ ] **Step 1: Write the failing tests.**
  - `complete deletes the pass`: then `validate` → `NOT_FOUND`, `qr.png` → 404 and track → 404 (Review Focus 5). The admission row and the log are kept, and the status is still CONFIRMED.
  - `complete twice → 409`; `future stay → 422 NOT_STARTED`; `PENDING → 409`; `no permission → 403`; budget.
  - cron:
    - checkout today−7 → purged and logged once;
    - today−6 → kept;
    - completed or CANCELLED rows are not touched;
    - a second run purges nothing more;
    - the run stays ≤ 45 statements.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npm test`. Expected: PASS.
- [ ] **Step 5: Commit**: `feat(ops): mark stay completed; cron deletes passes 7 days after checkout`.

### Task 11: Remove the legacy staff endpoint; extend the staff smoke

**Files:**
- Delete: `functions/api/staff/operations.js`
- Modify: `scripts/smoke-staff.mjs`

**Interfaces:**
- `functions/lib/auth.js` stays: `admin/analytics.js` (Plan 6) still imports it. v2's `/staff` page calls fail until Plan 5, as Plan 3's Rulings M and R accepted for other legacy calls.
- The smoke adds, in order, after "confirm":
  1. `validate` by reference → 200 `OUTSIDE_WINDOW` (the stay is 60+ days ahead);
  2. `GET /api/public/qr.png?code=<ref>` → 200 `image/png`;
  3. `GET /api/operations/arrivals?from=<checkInDate>` → the booking is listed;
  4. `PATCH …/operations { floaterDepositStatus: 'held' }` → 200;
  5. `POST …/addons { itemKey: 'charcoal', qty: 1 }` → 201;
  6. `POST …/complete` → 422 `NOT_STARTED`.

  After "cancel": `qr.png` → 404 and `validate` → `NOT_FOUND`. The smoke still prints no secrets.

- [ ] **Step 1: Check the deletion is safe.** Run `grep -rn "staff/operations" functions workers scripts test`. Expected: no hits outside the file itself.
- [ ] **Step 2: Delete it and extend the smoke.**
- [ ] **Step 3: Verify.** Run `npm test`, `npx eslint functions workers scripts test` and `npm run build:functions`. Expected: all PASS, 0 errors.
- [ ] **Step 4: Commit**: `chore: remove legacy staff operations endpoint; gatepass and ops smoke checks`.

### Task 12: Preview check (owner-gated; each numbered step needs the owner's "yes" in chat)

**Files:** `docs/superpowers/spikes/2026-12-spike-results.md` (append)

- [ ] **Step 1: Apply `0004` to the preview D1.** It changes a remote database.
  ```
  npx.cmd wrangler d1 migrations apply theforts-db-preview --remote --env preview
  ```
  Expected: `0004_gatepass_operations.sql` applied.
- [ ] **Step 2: Push `refs/heads/v2-backend`.** Expected: the Pages preview build succeeds.
- [ ] **Step 3: Redeploy the cron Worker** from `workers/cron`: `npx.cmd wrangler deploy --env preview`.
- [ ] **Step 4: Smoke.**
  - Run `node scripts/smoke-booking.mjs` and `node scripts/smoke-staff.mjs` (the owner types the login) while `wrangler pages deployment tail` records `cpuTime`.
  - Fetch `qr.png` 20 more times for the CPU sample.
- [ ] **Step 5: Phone check.** The owner opens a guest email from the smoke on a phone and scans its QR with a second phone's camera. Expected: it reads `FORTS-######`.
- [ ] **Step 6: Record** the CPU p50/p95 for `qr.png`, `validate`, add-on and arrivals in the spike results.
  - `qr.png` over 10 ms at p95 → stop and report to the owner (P4-D2).
  - Tell the owner that `GATEPASS_KEY` can now be deleted from the Pages and Worker secrets.

---

## Self-review notes (for the executor)

- **Spec §10, operations endpoints:**
  - arrivals → T7
  - operations PATCH → T7
  - add-ons → T8
  - inventory → T9
- **Spec §10, gatepass endpoints:**
  - validate → T4
  - accept → T5
  - reject and reverse → T6
  - regenerate → dropped (P4-D1)
- **§7.5:**
  - the deletion triggers: complete → T10; cancel and expiry → T1; 7 days → T10
  - the unique-index guard → T5
  - the `html` clearing → moot (P4-D3)
- **§11:**
  - the QR in emails and `qr.png` → T2/T3
  - the admission window → T4
  - re-scan shows who and when → T4/T5
- **§16:** "2 parallel Accept Admission calls → exactly 1 succeeds" → T5.
- **P3-D1:** the legacy `staff/operations.js` deletion and the inventory seed → T11/T1.
- **Not in this plan:**
  - the scanner, `/track` QR and dashboard screens (Plan 5);
  - removing a wrong POS line, and adding new inventory items (not in the spec; the owner can ask);
  - analytics (Plan 6).
