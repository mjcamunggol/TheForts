# Plan 5a — Guest-Side Frontend Rewiring Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The public booking site and the guest tracker talk only to the real v2 API, with the design left exactly as it is.

**Architecture:**
- New pieces:
  - a small fetch wrapper, `src/api/client.js`;
  - pure adapters, `src/api/guest.js`, that turn API shapes into the shapes the existing JSX already reads;
  - a Turnstile helper, `src/api/turnstile.js`.
- `App.jsx` and `GuestTrackerPage.jsx` change their data calls and a few derived values, and almost no markup.
- The frontend imports the server's pure modules (`functions/lib/blocks.js` `slotKeysFor`, `functions/lib/qr.js` `qrMatrix`), so the calendar blocking and the QR are the same code the server runs.

**Tech Stack:** React 19, Vite, Tailwind classes already in the markup, and `node --test` for the pure modules.

**Spec:** `docs/superpowers/specs/2026-12-03-theforts-v2-backend-design.md`: §14 (frontend changes), §11 (gatepass), §8 (booking rules), §16 (design preservation).

**Scope:**
- **In:** `src/App.jsx`, `src/pages/GuestTrackerPage.jsx`, `src/components/QrCodeSvg.jsx`, new `src/api/*`, and the demo-password removal in `src/admin/AdminPortal.jsx`.
- **Out (Plan 5b):**
  - the portal, `/staff`, `StaffOperationsPage.jsx`, and everything else in `AdminPortal.jsx`;
  - deleting `src/utils/localStoreFallback.js`. The portal still imports it until 5b replaces the portal.
- **Out (later):** the tracker's "re-email my link" form (`/api/public/track/lookup`). The reference is the code now (Plan 4), so the existing search box already finds a booking by reference.

## Global Constraints

- **STRICTLY PRESERVE THE CURRENT DESIGN** (owner brief).
  - Do not change any `className`, colour, font, spacing, icon, animation or element order, except where a task step names the change.
  - New error text goes into the error and notice elements that already exist.
- API errors use the spec's copy verbatim: `Booking service unavailable, please try again or message us on Facebook`. This applies when the API is unreachable, returns non-JSON, or returns 5xx. A 4xx shows the server's `error.message`.
- Every mutating request sends `X-Forts-Request: 1` and uses cookies (`credentials: 'same-origin'`). It never sends a bearer token.
- Never trust the client for prices: the server ignores client price fields. The frontend never sends `totalRate`, `downPayment50`, `discountAmount`, `occupiedDates` or `status`.
- No new npm dependencies. Turnstile loads from `https://challenges.cloudflare.com/turnstile/v0/api.js`.
- Guest pages must not import `src/utils/localStoreFallback.js` after this plan, and must never show demo data.
- `npm test`, `npm run lint` and `npm run build` pass after every task.
- Free tier only. Never push `main`. Push `v2-backend` only with the owner's "yes".

## Decisions (the implementer cannot make these alone)

1. **P5a-D1 Turnstile: invisible.**
   - Placement is still waiting for the designer, so the widget is rendered with `execution: 'execute'` and `appearance: 'interaction-only'` into an off-screen container.
   - The guest sees nothing unless Cloudflare demands an interaction.
   - Site key: `import.meta.env.VITE_TURNSTILE_SITE_KEY || '1x00000000000000000000BB'`, Cloudflare's always-pass invisible test key, which matches preview's always-pass test secret.
   - A production build without the real key fails closed: no booking is created. Plan 8's cutover sets the real key.
2. **P5a-D2 Status labels.** The tracker JSX keeps its existing labels and styles. The adapter maps:
   - PENDING → `Reserved`, or `Inquiry` when the category is `events`;
   - CONFIRMED → `Booked`;
   - CANCELLED → `Canceled`;
   - EXPIRED → `Expired`. This is a new label and uses the existing neutral pill style.
3. **P5a-D3 QR only when CONFIRMED (spec §14).**
   - In the tracker, the QR block renders only when `raw_status === 'CONFIRMED'` and a `gatepass_code` exists. Otherwise the same column shows the reference text in the existing mono style.
   - The post-submit success screen never has a confirmed booking, so its `<QrCodeSvg>` is removed and the reference stays visible in the success copy.
   - The owner can reverse this; it is listed in the handoff.
4. **P5a-D4 Money shown is the server's.**
   - The live calculator stays for instant display.
   - Two places always use `/api/public/quote`: applying a promo, and opening the booking modal (the summary just before submit).
   - The modal's price lines show the server quote's `finalPrice`, `requiredDeposit` and `discountAmount` whenever a quote is loaded.
   - The success screen uses the create response's `finalPrice` and `requiredDeposit`.
5. **P5a-D5 Remarks.** The create body's `remarks` = `remarksFor({ paymentRef, eventLabel, notes })`.
   - It joins the non-empty pieces with ` | `.
   - `paymentRef` is prefixed `Payment ref: `.
   - `eventLabel` (events only) is prefixed `Event duration: `.
   - The server stores the room, mattress and gas selections itself, so they are not repeated.
6. **P5a-D6 Idempotency.**
   - Opening the booking modal creates one `crypto.randomUUID()` key.
   - Every submit attempt from that modal reuses it, so a double-click or retry gets the same booking back (the server replays it).
   - Closing the modal discards it.
7. **P5a-D7 Old links.** The tracker reads `?code=` first, then `?ref=`, because v1 emails and the old success screen used `?ref=`. The success screen links to `/track?code=<reference>`.
8. **P5a-D8 Balance.** The tracker's "remaining balance" is the server's `balance` (final + add-ons − paid). The client no longer computes total − deposit + add-ons.

## Review Focus

1. **Double-click or a network retry on Submit** → exactly one booking (P5a-D6). Pinned by Task 4's `bookingRequest` key test and by the server's replay.
2. **Dates taken between page load and submit** → the server returns 409 `SLOT_TAKEN`. The modal shows its message, and the site reloads bootstrap so those dates grey out. Pinned in Task 4, Step 3.
3. **A 5–12 MB phone photo as a receipt** → shrunk to ≤ 153,600 bytes before upload. If it can't get under, the guest sees a clear message and never gets a raw 413. Pinned by Task 2's `compressToLimit` tests.
4. **Old `?ref=` links** still open the tracker (P5a-D7). Pinned by Task 2's `trackerCodeFromSearch` tests.
5. **API down, or Pages returning an HTML 404** → the spec's unavailable message, never demo data. Pinned by Task 1's tests.

---

### Before Task 1 (controller, not an implementer)

- Capture "before" screenshots of the current preview (`https://v2-backend.theforts.pages.dev`) at 375×812 and 1280×800 with the built-in browser:
  - home;
  - the booking wizard at steps 1–3;
  - the booking modal;
  - `/track` empty.
- Save them under `E:\Claude\theForts-audit\screenshots\plan-5a\before\`, outside the repo.
- They are the reference for Task 7's design check (spec §16).

### Task 1: API client

**Files:**
- Create: `src/api/client.js`
- Test: `test/unit/frontendClient.test.js`

**Interfaces:**
- Produces: `SERVICE_DOWN_MESSAGE` (string, exact copy above); `api(path, { method = 'GET', body, headers } = {}) → Promise<{ ok, status, data, error }>`.
  - `path` is relative to `/api` (`api('/public/bootstrap')` fetches `/api/public/bootstrap`).
  - `body`, when given, is JSON-encoded.
  - Non-GET adds `X-Forts-Request: 1`. A JSON body adds `Content-Type: application/json`.
  - `data` is the parsed JSON on 2xx, otherwise `null`.
  - `error` is `null` on 2xx.
    - On 4xx it is the server's `{ code, message, details }`.
    - On 5xx, non-JSON, or a thrown fetch it is `{ code, message: SERVICE_DOWN_MESSAGE, details: {} }`. The code is the server's, or `'UNAVAILABLE'` if there is none.
- No import of `src/config.js`. The `/api` base is fixed, because `VITE_API_BASE_URL` is never set in any environment.

- [ ] **Step 1: Write the failing tests.** Stub `globalThis.fetch` per test. Tests:
  - `GET returns data and no X-Forts-Request header`;
  - `POST sends X-Forts-Request: 1, JSON body, credentials same-origin`;
  - `422 returns the server error object, data null`;
  - `500 JSON returns SERVICE_DOWN_MESSAGE with the server code`;
  - `HTML 404 (text/html) returns UNAVAILABLE + SERVICE_DOWN_MESSAGE`;
  - `fetch throwing returns status 0, UNAVAILABLE`.
- [ ] **Step 2:** Run `node --test test/unit/frontendClient.test.js` and expect FAIL (module not found).
- [ ] **Step 3:** Implement `src/api/client.js`.
- [ ] **Step 4:** Run the file's tests and expect PASS. Then `npm test && npm run lint`.
- [ ] **Step 5:** Commit: `feat(frontend): API client with the spec's unavailable message`.

### Task 2: Guest adapters

**Files:**
- Create: `src/api/guest.js`
- Test: `test/unit/guestAdapters.test.js`

**Interfaces:**
- Consumes: `slotKeysFor(timeSlot, checkInDate, nights)` from `functions/lib/blocks.js` (import it by relative path).
- Produces:
  - `statusLabel(status, category) → string` (P5a-D2).
  - `toTrackerBooking(t) → object`. `t` is the `GET /api/public/track` body. The output uses exactly the names `GuestTrackerPage.jsx` already reads:
    - `{ booking_id: t.reference, status: statusLabel(t.status, t.category), raw_status: t.status, category, package_name, check_in_date, check_in_time, check_out_date, check_out_time, guest_name, guest_count, room_tier_name }`;
    - `total_rate: t.breakdown.finalPrice`, `down_payment_50: t.breakdown.requiredDeposit`;
    - `balance: t.balance`, `amount_paid: t.amountPaid`, `has_receipt: t.receiptsUploaded > 0`;
    - `waiver_signed_at`, `waiver_signer_name`, `gatepass_code: t.gatepassCode`.
  - `isSlotFree(taken: Set<string>, timeSlot, checkInDate, nights = 1) → boolean`: true when none of `slotKeysFor(...)` is in `taken`.
  - `bookingRequest(sel) → object`. `sel = { packageId, isEvent, checkInDate, nights, guestCount, roomTierLevel, singleMattresses, doubleMattresses, extendedHours, includeGas, eventDuration, promoCode }`. Returns the quote/create body:
    - `roomTierLevel` is omitted for events;
    - `extras` holds `singleMattresses`, `doubleMattresses`, `extendedHours` and `includeGas`, plus `eventDuration` for events only;
    - `promoCode` is included only when it is non-empty after trimming;
    - `nights` is 1 for non-overnight bookings.
  - `eventDurationHours(label) → 6 | 8 | 12`: the leading integer of `'8 Hours (9:00 AM – 5:00 PM)'`.
  - `remarksFor({ paymentRef, eventLabel, notes }) → string | undefined` (P5a-D5). `undefined` when every piece is empty.
  - `trackerCodeFromSearch(search: string) → string`: `?code=`, else `?ref=`, trimmed and upper-cased, or `''`.
  - `compressToLimit(encode, limit = 153600) → Promise<Blob | null>`.
    - `encode(maxSide, quality) → Promise<Blob>`.
    - It tries, in order: `[1600, 0.8]`, `[1600, 0.6]`, `[1200, 0.6]`, `[1000, 0.5]`, `[800, 0.45]`.
    - It returns the first blob whose `size <= limit`, else `null`.

- [ ] **Step 1: Write the failing tests:**
  - `statusLabel` for all four statuses, plus PENDING with category `events`.
  - `toTrackerBooking` maps a full track body, using a fixture copied from `functions/api/public/track/index.js`'s output keys, with `has_receipt` false at 0 receipts.
  - `isSlotFree`:
    - overnight on D is blocked by `D+1:AM`;
    - day on D is free when only `D:NT` is taken;
    - night on D is free when only `D:AM` is taken;
    - event on D is blocked by `D:NT`.
  - `bookingRequest`:
    - an event omits `roomTierLevel` and keeps `eventDuration`;
    - a resort booking drops `eventDuration`;
    - a blank `promoCode` (`'  '`) is omitted.
  - `eventDurationHours` gives 6, 8 and 12 for the three labels in `App.jsx`.
  - `remarksFor` gives `'Payment ref: GC123 | hello'`, or `undefined` when all pieces are empty.
  - `trackerCodeFromSearch`:
    - `'?code=forts-482910'` → `'FORTS-482910'`;
    - `'?ref=FORTS-1'` → `'FORTS-1'`;
    - `''` → `''`.
  - `compressToLimit`:
    - returns the first small-enough blob and stops calling `encode`;
    - returns `null` when every try is too big (a fake `encode` returns `{ size }`).
- [ ] **Step 2:** Run it and expect FAIL.
- [ ] **Step 3:** Implement `src/api/guest.js`.
- [ ] **Step 4:** Run it and expect PASS. Then `npm test && npm run lint && npm run build`. The build proves Vite can bundle `functions/lib/blocks.js` → `dates.js` → `clock.js`.
- [ ] **Step 5:** Commit: `feat(frontend): guest adapters shared with server block mapping`.

### Task 3: Public site — bootstrap and calendar blocking

**Files:**
- Modify: `src/App.jsx`. Only these parts change:
  - the bootstrap fetch (`fetchBootstrapPayload` / `applyBootstrapPayload`, about lines 119–170);
  - `getDateBookingStatus` (about 315–372);
  - `hasCheckoutMorningClash` (about 503–515);
  - the imports.

**Interfaces:**
- Consumes: `api`, `isSlotFree`.
- Produces: a state value `takenBlocks: Set<string>` and a function `refreshBootstrap()`. `refreshBootstrap` is today's `fetchBootstrapData`, renamed; keep its call sites. Task 4 uses both.

- [ ] **Step 1:** Replace the bootstrap fetch with `api('/public/bootstrap')`.
  - On ok, apply `siteConfig`, `promosTab` and `promoSystemEnabled` exactly as today, and set `takenBlocks` to `new Set(data.takenBlocks)`.
  - On error, leave the defaults that are already in place (the static `PACKAGES_DATA` etc.) and set a page-level `bootstrapError` to `error.message`.
  - Show it only in the booking area's existing notice element (`dateLimitNotice`'s element). Add no new element.
  - Remove `sheetBookings`.
- [ ] **Step 2:** `getDateBookingStatus(dateKey, pkg)` becomes `isSlotFree(takenBlocks, pkg.timeSlot, dateKey, 1)`.
  - It returns `{ isBlocked, statusLabel: isBlocked ? 'Booked' : null }`.
  - Overnight packages from the API carry `timeSlot`. For static fallback packages, keep `getPackageTimeSlot` as the fallback.
- [ ] **Step 3:** Delete `hasCheckoutMorningClash`. `isSlotFree` on each night already covers the next-morning `AM` block. `allAvailable` becomes `nightlyDetails.every((n) => n.available)`.
- [ ] **Step 4:** Remove the `getLocalDemoState` and `saveLocalDemoState` uses from the bootstrap path. Keep the import only if Task 4's code still uses it; Task 4 removes the rest.
- [ ] **Step 5: Verify.**
  - `npm run lint && npm run build && npm test` pass.
  - `npx wrangler pages dev` against a local D1 with one CONFIRMED overnight booking on date D. Seed it with `node scripts/smoke-booking.mjs` and confirm it through the local staff API, or insert the row with `wrangler d1 execute --local`.
  - On the calendar: D is greyed for overnight; D+1 is greyed for day tour and events but free for night tour.
- [ ] **Step 6:** Commit: `feat(frontend): calendar blocks from server taken blocks`.

### Task 4: Public site — promo, summary quote, submit, Turnstile

**Files:**
- Create: `src/api/turnstile.js`
- Modify: `src/App.jsx`:
  - `applyPromoCodeByString` (about 601–650);
  - the booking-modal open handler;
  - the submit handler (about 700–830);
  - the modal's price lines;
  - the success screen (about 2683 and 2741).

**Interfaces:**
- Consumes: `api`, `bookingRequest`, `eventDurationHours`, `remarksFor`, and `refreshBootstrap` / `takenBlocks` from Task 3.
- Produces: `getTurnstileToken() → Promise<string>`.
  - It loads the script once with `?render=explicit`.
  - It renders into a `div` appended to `document.body` with `style="position:fixed;left:-10000px;top:0"`, using `{ sitekey, execution: 'execute', appearance: 'interaction-only' }` (P5a-D1).
  - It calls `turnstile.execute`, then resolves on `callback` and rejects on `error-callback`, or after 15 s.
  - It calls `turnstile.reset` after each token, because tokens are single-use.

- [ ] **Step 1: Promo.**
  - `applyPromoCodeByString(code)` POSTs `/public/quote` with `bookingRequest({...current selection, promoCode: code})`.
  - On ok: `setAppliedPromo({ code: q.promo.code, discountType: q.promo.type, discountValue: q.promo.value })`. These are the names the local calculator already reads; check `priceBreakdown` and adjust the names to match it. Keep today's feedback text.
  - On error: `setAppliedPromo(null)` and set feedback to `error.message`.
- [ ] **Step 2: Summary quote.**
  - Opening the booking modal POSTs `/public/quote` without the promo in progress. Send `appliedPromo?.code` if there is one.
  - Store `serverQuote` (`data.quote`) and `serverAvailable` (`data.available`).
  - Create the idempotency key (P5a-D6).
  - While a quote is loaded, the modal's existing total, deposit and discount lines render the server's numbers (P5a-D4).
  - `available === false` shows `Those dates were just booked. Please choose another date.` in the modal's existing error element, and calls `refreshBootstrap()`.
- [ ] **Step 3: Submit.**
  - Get a Turnstile token. If that fails, show `Could not verify you're not a robot. Please refresh the page and try again.` in the existing error element.
  - Then POST `/public/bookings` with:
    - `bookingRequest(...)`;
    - `guestName`, `guestEmail`, and `guestPhone` (from `guestContact`);
    - `remarks: remarksFor({ paymentRef, eventLabel: isEvent ? eventTimePreference : '', notes: guestNotes })`;
    - `turnstileToken`;
    - header `Idempotency-Key`.
  - On ok: `setBookingSubmitResult({ status: 'success', bookingId: data.reference, isEvent, downPayment50: data.requiredDeposit, finalPrice: data.finalPrice, paymongoCheckoutUrl: null })`.
  - On error:
    - show `error.message`;
    - if `error.code === 'SLOT_TAKEN'`, also call `refreshBootstrap()`;
    - for 422 `VALIDATION` with `details.field === 'guestPhone'` the server message is already guest-readable, so show it as is.
  - Delete the local-fallback branch and the old payload fields.
- [ ] **Step 4: Success screen.**
  - Remove `<QrCodeSvg value={bookingSubmitResult.bookingId} size={124} />` (P5a-D3) and its import if it's unused.
  - The tracker link becomes `/track?code=${encodeURIComponent(bookingId)}`.
  - Any amount shown comes from `bookingSubmitResult`.
- [ ] **Step 5:** `grep -n "localStoreFallback\|getLocalDemoState\|apiFetchWithFallback" src/App.jsx` prints nothing.
- [ ] **Step 6: Verify.**
  - `npm run lint && npm run build && npm test` pass.
  - Under `wrangler pages dev` (`.dev.vars` has the always-pass test secret):
    - book an overnight stay with a valid promo; the modal's total equals the server quote, and the success reference opens `/track?code=…`;
    - submit twice with the same key; the same reference comes back;
    - book the same dates from a second tab; you get the `SLOT_TAKEN` message and the dates grey out.
- [ ] **Step 7:** Commit: `feat(frontend): quote-backed promo and summary, real booking submit with Turnstile`.

### Task 5: Guest tracker

**Files:**
- Modify: `src/pages/GuestTrackerPage.jsx`, `src/components/QrCodeSvg.jsx`.

**Interfaces:**
- Consumes: `api`, `toTrackerBooking`, `trackerCodeFromSearch`, `compressToLimit`, and `qrMatrix(text) → boolean[][]` from `functions/lib/qr.js`. `qrMatrix` is pure and encodes uppercase alphanumerics, version 1-M, ≤ 20 characters. A reference fits.

- [ ] **Step 1: `QrCodeSvg`.**
  - Keep the props, the wrapper `div`, the caption `span` and all classes.
  - The grid becomes `qrMatrix(value)` (21 × 21) plus a 4-module quiet zone. So `viewBox` is `0 0 29 29`, and the white `rect` fills it.
  - Each dark module is a `rect` at its position + 4.
  - Delete the hash and fake-finder code.
- [ ] **Step 2: Lookup.**
  - `initialRef` becomes `trackerCodeFromSearch(window.location.search)`.
  - `fetchBookingByRef(code)` calls `api('/public/track?code=' + encodeURIComponent(code))`. On ok, `setBooking(toTrackerBooking(data))`; on error, `setErrorMsg(error.message)`.
  - The search box keeps its look and calls the same function.
- [ ] **Step 3: Status and QR.**
  - The status pill keeps its JSX. The labels now come from the adapter, and `Expired` falls into the existing neutral style.
  - The QR column renders `<QrCodeSvg value={booking.gatepass_code} size={136} />` and its caption only when `booking.raw_status === 'CONFIRMED' && booking.gatepass_code` (P5a-D3).
  - Otherwise the column shows `booking.booking_id` in the caption's existing mono classes, plus the line `Your QR gate pass appears here once your booking is confirmed.` in the existing caption `p` style.
  - The `booking.status === 'Reserved'` deposit section is unchanged.
  - `remainingBalance` becomes `booking.balance` (P5a-D8).
- [ ] **Step 4: Receipt.**
  - `handleFileChange` keeps the `File`.
  - On submit, `compressToLimit((maxSide, q) => encodeJpeg(file, maxSide, q))`.
    - `encodeJpeg` is a local helper: `createImageBitmap`, then a canvas scaled so the longer side is at most `maxSide`, then `canvas.toBlob(…, 'image/jpeg', q)`.
    - `null` shows `This photo is too large. Please send a screenshot of the receipt instead.`
  - Otherwise POST `/public/track/receipt` with:
    - `{ code: booking.booking_id, image: <data URL of the blob>, method }`, where `method` maps the existing select values `GCash`→`GCASH` and `BDO`→`BDO`;
    - `reference: paymentRef || undefined`.
  - On ok, show the existing success notice and set `has_receipt` true. On error, show `error.message` in the same notice element.
- [ ] **Step 5: Waiver.**
  - POST `/public/track/waiver` with `{ code: booking.booking_id, signerName }`.
  - On ok, set `waiver_signed_at` from `data.waiverSignedAt` and `waiver_signer_name`. Keep the existing notice text.
- [ ] **Step 6:** `grep -n "localStoreFallback\|getLocalDemoState\|apiFetchWithFallback" src/pages/GuestTrackerPage.jsx` prints nothing.
- [ ] **Step 7: Verify.**
  - `npm run lint && npm run build && npm test` pass.
  - Under `wrangler pages dev`, with a PENDING and a CONFIRMED booking:
    - the PENDING tracker shows no QR;
    - the CONFIRMED QR decodes with `jsqr` to the reference: render the page and screenshot, or run `qrMatrix` through `test/helpers/qrDecode.js`;
    - `?ref=` also opens the tracker;
    - a 4 MB test JPEG uploads, and the server stores ≤ 153,600 bytes.
- [ ] **Step 8:** Commit: `feat(frontend): tracker on the real API with real QR and receipt compression`.

### Task 6: Remove the portal's demo passwords

**Files:**
- Modify: `src/admin/AdminPortal.jsx` (`handleLogin`, about lines 168–193 only).

- [ ] **Step 1:** Delete the fallback handler passed to `apiFetchWithFallback` in `handleLogin`. That is the block comparing `passwordInput` with `'fortsadmin2026'` / `'admin123'`.
  - Login then fails with the existing `Invalid admin password.` path until Plan 5b replaces this screen.
  - Change nothing else in the portal.
- [ ] **Step 2:** `grep -rn "fortsadmin2026\|admin123" src` prints nothing. `npm run lint && npm run build` pass.
- [ ] **Step 3:** Commit: `fix(portal): remove demo passwords`.

### Task 7: Preview check (owner-gated; controller)

Each sub-step needs the owner's "yes" in chat.

- [ ] Push `refs/heads/v2-backend`. Wait for the Pages preview build for the new HEAD.
- [ ] **"After" screenshots** at the same widths and pages as "Before Task 1", saved to `…\plan-5a\after\`.
  - Compare each pair. Any difference not named in this plan's steps is a defect: fix it before sign-off.
  - Send the owner the pairs for the designer.
- [ ] **On preview:**
  - book an overnight stay and an event inquiry;
  - apply a promo;
  - open the tracker from the success link and from the email's link;
  - upload a phone-camera receipt from a real phone;
  - sign the waiver.
- [ ] Confirm one of those bookings via the staff API (`node scripts/smoke-staff.mjs` creates its own; or confirm the guest booking with the owner's login). The tracker then shows the QR, and the phone scans it.
- [ ] **Report to the owner:**
  - the screenshot pairs for the designer's sign-off (spec §17, Phase 5 gate);
  - the success-screen QR removal (P5a-D3) as a reversible call;
  - the production Turnstile key as a Plan 8 cutover item.
