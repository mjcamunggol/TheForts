# Website Builder Content Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let the Admin replace 11 site photos, edit room and amenity text, edit 6 more package fields and the mattress prices from the Website Builder tab, with fees in written copy following the real values.

**Architecture:** Photo bytes live in a Cloudflare KV namespace bound as `PHOTOS`. The D1 `site_config` key `site_photos` maps each fixed slot to its KV key. New public keys `amenities` and `mattress_fees` sit beside the existing `rooms`, so the public bootstrap carries them with no new read. One shared helper, `fillPrices`, replaces price tokens in copy for the browser, the seed generator and the chat endpoint.

**Tech Stack:** Cloudflare Pages Functions + D1 + KV, React 19 + Vite + Tailwind, `node --test` (615 tests before this plan).

**Spec:** `docs/superpowers/specs/2026-12-05-website-builder-content-design.md` (approved 2026-12-05). Main spec: `docs/superpowers/specs/2026-12-03-theforts-v2-backend-design.md`.

## Global Constraints

- "STRICTLY PRESERVE THE CURRENT DESIGN": no markup, class or layout change on the public site; only photo `src` and text inside existing elements change.
- Free tier only. No paid product, nothing that needs a card on file.
- Creating any KV namespace needs explicit owner approval. Each push to `v2-backend` needs approval. Nothing goes to `main`.
- Prices are never computed or trusted from the browser; `priceBooking` stays the authority.
- Every write goes through `requirePermission(context, 'site.manage')` and logs with `logStmt` in the same D1 batch.
- Slots, exactly: `cover`, `room-cozy-den`, `room-vista`, `room-hideout`, `room-river-loft`, `amenity-pool`, `amenity-balcony`, `amenity-function`, `amenity-kitchen`, `amenity-recreation`, `amenity-garden`. Room and amenity slot ids equal the existing `ROOMS_DATA` / `AMENITIES_GALLERY` ids.
- Photo limit 1,500,000 bytes. Types are detected from magic bytes only: JPEG `FF D8 FF`, PNG `89 50 4E 47`, WebP `RIFF....WEBP`. SVG and anything else is refused.
- Public photo responses: `Cache-Control: public, max-age=31536000, immutable` and `X-Content-Type-Options: nosniff`.
- Text limits: room `name`, `subtitle`, `tagline`, `capacity` max 200; amenity `title` 80, `tag` 80, `description` 500. Mattress fees: integers 0–10,000, seeded single 150 / double 200.
- Price tokens: `{mattressSingle}`, `{mattressDouble}`, `{excessDay}` (package `day-tour` `excessFeePerHead`), `{excessNight}` (package `night-tour` `excessFeePerHead`). Missing values use 150 / 200 / 150 / 200, so a raw token never shows.
- Browser shrink: long side at most 1600 px, WebP quality 0.82, JPEG at 0.82 if the browser can't make WebP.
- Migrations are immutable: `0002_catalog_seed.sql` must stay byte-identical. New schema/data goes in `0009_site_content.sql`.
- Files are often CRLF: edit with the Edit tool, not sed. Commit with `git -c user.name=Claude -c user.email=noreply@anthropic.com commit` and the trailer `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Never push.

## Review Focus

1. **Photo storage not set up** (no `PHOTOS` binding: preview before the owner approves the namespace, and production until Phase 8). Upload returns 503 `PHOTOS_UNAVAILABLE` with a plain message, the public photo route returns 404 (not 500), and the site keeps its built-in photos. Tests in Task 1.
2. **Two slots changed close together** (replace the cover, then a room; or replace one while restoring another). Both changes stick, because each write edits only its own slot with `json_set`/`json_remove`. `PUT /api/settings` can't overwrite `site_photos`. Tests in Task 1 and Task 3.
3. **Copy with no tokens, unknown tokens or missing fees.** `fillPrices` leaves `{other}` text alone, returns non-strings unchanged, and falls back to defaults when `mattress_fees` or a package is missing. Test in Task 2.
4. **An upload whose size header lies** (small or no `Content-Length`, big body). The server counts the real bytes and returns 413. Test in Task 1.
5. **0009 runs on a database where the owner already edited the seeded text.** `replace()` finds nothing and leaves the row as it is, and existing keys are not overwritten (`INSERT OR IGNORE`). Test in Task 2.

---

### Task 1: Photo slots, KV stub and photo endpoints

**Files:**
- Create: `functions/lib/sitePhotos.js`, `functions/lib/imageType.js`, `functions/api/photos/[slot].js`, `functions/api/public/photos/[slot]/[id].js`, `test/helpers/kv.js`, `test/api/photos.test.js`
- Modify: `functions/api/public/track/receipt.js:13-18,37` (use `imageTypeOf`), `test/helpers/ctx.js:18-21` (send raw bytes), `wrangler.toml` (top-level KV placeholder), `API.md`

**Interfaces:**
- Produces (`functions/lib/sitePhotos.js`, imported by browser and server):
  - `PHOTO_SLOTS: string[]` (the 11 slots, in the Global Constraints order)
  - `ROOM_IDS: string[]` (the 4 `room-*` slots) and `AMENITY_IDS: string[]` (the 6 `amenity-*` slots)
  - `MAX_PHOTO_BYTES = 1_500_000`
  - `photoUrl(sitePhotos: object|null|undefined, slot: string) -> string|null`: `/api/public/photos/<key>` when the slot has a key, else `null`
- Produces (`functions/lib/imageType.js`): `imageTypeOf(bytes: Uint8Array) -> 'image/jpeg'|'image/png'|'image/webp'|null`
- Produces (`test/helpers/kv.js`): `createKv() -> { get(key, type), getWithMetadata(key, type), put(key, value, { metadata }), delete(key), data: Map<string, { value: Uint8Array, metadata }> }`. `type` `'arrayBuffer'` returns an ArrayBuffer; a missing key gives `null` / `{ value: null, metadata: null }`.
- Produces (HTTP): `POST /api/photos/:slot` → `{ slot, key, url }`; `DELETE /api/photos/:slot` → `{ slot }`; `GET /api/public/photos/:slot/:id` → the bytes.
- `test/helpers/ctx.js`: a `Uint8Array`/`ArrayBuffer` body is passed to `Request` as is (no JSON), with the caller's `Content-Type` header or `application/octet-stream`.

- [ ] **Step 1: Write the failing tests** in `test/api/photos.test.js`. Use `call`, `makeEnv(db, { PHOTOS: kv })`, `seedUser`/`sessionFor`/`cookieOf`, `staffCookie`. Send the photo body with `headers: { Origin: BASE, 'X-Forts-Request': '1', 'Content-Type': 'image/jpeg' }` and `params: { slot }` (and `params: { slot, id }` for the public GET). Bytes: `JPEG = [0xff,0xd8,0xff,...]`, `PNG = [0x89,0x50,0x4e,0x47,...]`, `WEBP = 'RIFF' + 4 bytes + 'WEBP'`, padded to 1024 bytes.
  - `upload: 401 without session, 403 without site.manage, 200 for Admin`
  - `upload stores bytes in KV, sets site_photos, logs PHOTO_REPLACED`: response `{ slot: 'cover', key: /^cover\/[0-9a-f-]{36}$/, url: '/api/public/photos/' + key }`; `kv.data.get(key).metadata` is `{ contentType: 'image/jpeg' }`; `site_photos` in D1 is `{ cover: key }`; one `PHOTO_REPLACED` log with details `{ slot: 'cover', before: null, after: key }`.
  - `replace deletes the old key`: upload twice to `room-vista`; `kv.data` holds only the second key; log `before` is the first key.
  - `two slots in a row both stick`: upload `cover` then `amenity-pool`; `site_photos` has both keys.
  - `refuses unknown slot (404 NOT_FOUND), SVG and text (422 VALIDATION), empty body (422)`; `kv.data.size` stays 0.
  - `oversize body is 413 PHOTO_TOO_LARGE even when Content-Length is missing or small`: body of `MAX_PHOTO_BYTES + 1` bytes, once with `'Content-Length': '10'`; nothing written to KV.
  - `D1 failure removes the new KV value`: `env.DB = Object.create(db)` with `batch` throwing; status 500; `kv.data.size === 0`; `site_photos` unchanged.
  - `no PHOTOS binding: upload 503 PHOTOS_UNAVAILABLE, public GET 404`.
  - `restore: DELETE removes slot and KV key, logs PHOTO_RESTORED; DELETE of an empty slot is 200 and logs nothing`.
  - `public GET serves bytes with stored type, immutable cache and nosniff; unknown id 404; malformed id 404`.
  - `receipt upload still checks magic bytes` is covered by the existing `test/api/trackUploads.test.js`; run it in Step 4.

- [ ] **Step 2: Run to see them fail**

Run: `node --test test/api/photos.test.js`
Expected: FAIL, cannot find module `functions/api/photos/[slot].js`.

- [ ] **Step 3: Implement**
  - `test/helpers/ctx.js`: raw-byte bodies as described in Interfaces. `test/helpers/kv.js`: the stub.
  - `functions/lib/imageType.js`: move the `MAGIC` checks out of `receipt.js`; `receipt.js` then checks `imageTypeOf(bytes) === 'image/' + m[1]`.
  - `functions/lib/sitePhotos.js`: as in Interfaces.
  - `functions/api/photos/[slot].js`, header comment with D1 statement counts like the other endpoints:
    - `onRequestPost`: `requirePermission(context, 'site.manage')`. Slot not in `PHOTO_SLOTS` → 404 `NOT_FOUND`. No `env.PHOTOS` → 503 `PHOTOS_UNAVAILABLE` "Photo storage is not set up yet." Declared `Content-Length` over the limit → 413 before reading. Read `await request.arrayBuffer()`; real length over the limit → 413 `PHOTO_TOO_LARGE` "Photo must be 1.5 MB or smaller". Empty body, or `imageTypeOf` is `null` → 422 `VALIDATION` "Photo must be a JPEG, PNG or WebP image". Key is `${slot}/${crypto.randomUUID()}`.
    - Order: `PHOTOS.put(key, bytes, { metadata: { contentType } })`; read `before` from `site_photos`; then one `db.batch` of the upsert below and `logStmt` (`entityType: 'site_photo'`, `entityId: slot`, action `PHOTO_REPLACED`, details `{ slot, before, after: key }`). If the batch throws, `await PHOTOS.delete(key)` and rethrow. After success, delete `before` if set (a failed delete is caught and ignored: the upload already succeeded).
    - Upsert that touches only this slot (bind `path = '$."' + slot + '"'`; the slot is from the fixed list):
      ```sql
      INSERT INTO site_config (config_key, config_json, updated_at, is_public) VALUES ('site_photos', json_object(?, ?), ?, 1)
      ON CONFLICT(config_key) DO UPDATE SET config_json = json_set(config_json, ?, ?), updated_at = excluded.updated_at
      ```
      Add `// shortcut: two uploads to the SAME slot at the same instant can orphan one KV value; fine for one Admin, revisit if several staff edit photos.`
    - `onRequestDelete`: same permission, slot and binding checks. No key set → `json({ slot })`, no log. Else one batch of `UPDATE site_config SET config_json = json_remove(config_json, ?), updated_at = ? WHERE config_key = 'site_photos'` and `logStmt` (`PHOTO_RESTORED`, details `{ slot, before }`), then delete the KV key.
  - `functions/api/public/photos/[slot]/[id].js` `onRequestGet`: slot not in the list, `id` not matching `/^[0-9a-f-]{36}$/`, no binding, or no value → 404 `NOT_FOUND`. Before reading KV, return `await globalThis.caches?.default?.match(request)` if it hits. Build the `Response` with the stored type and the two Global Constraints headers; when `caches.default` exists, `context.waitUntil(cache.put(request, res.clone()))`.
  - `wrangler.toml`: top-level `[[kv_namespaces]] binding = "PHOTOS"`, `id = "REPLACE_WITH_YOUR_KV_ID"`, with a comment that production stays a placeholder until Phase 8 and that preview gets its id in Task 8 (owner approval). Do **not** add `env.preview` KV yet.
  - `API.md`: three rows for the new routes, with the error codes above.

- [ ] **Step 4: Run to see them pass**

Run: `node --test test/api/photos.test.js test/api/trackUploads.test.js`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add functions/lib/sitePhotos.js functions/lib/imageType.js "functions/api/photos/[slot].js" "functions/api/public/photos/[slot]/[id].js" functions/api/public/track/receipt.js test/helpers/kv.js test/helpers/ctx.js test/api/photos.test.js wrangler.toml API.md
git commit -m "feat(site): photo slots stored in KV with replace, restore and public serve"
```

---

### Task 2: Price tokens, seeded content and migration 0009

**Files:**
- Create: `functions/lib/priceText.js`, `db/migrations/0009_site_content.sql`, `test/unit/priceText.test.js`, `test/unit/siteContentMigration.test.js`
- Modify: `src/data/bookingData.js:468,516` (`extraMattressNote`), `src/data/siteContent.js:118` (excess-guest rule) and `:270` (add-ons FAQ), `src/data/chatbotData.js:15,37`, `src/utils/chatbotUtils.js:39`, `scripts/gen-catalog-seed.mjs`, `test/unit/catalogSeed.test.js:49-66`

**Interfaces:**
- Produces (`functions/lib/priceText.js`, imported by browser and server):
  - `PRICE_DEFAULTS = { mattressSingle: 150, mattressDouble: 200, excessDay: 150, excessNight: 200 }`
  - `fillPrices(text: any, prices?: Partial<typeof PRICE_DEFAULTS>) -> any`: non-strings come back unchanged; each known token becomes `₱` + `Number(n).toLocaleString('en-US')`, using the default when the value is not a finite number; unknown `{...}` is untouched.
  - `pricesFrom({ mattress_fees, packages }) -> prices`: `mattress_fees.single/double` and the `excessFeePerHead` of packages `day-tour` / `night-tour` (serialized package objects, as the bootstrap returns them).
- Produces (D1, after 0009): public keys `site_photos` = `{}`, `mattress_fees` = `{"single":150,"double":200}`, `amenities` = the 6 `AMENITIES_GALLERY` entries as `{ id, title, tag, description }`; `rooms` and `faqs` rows rewritten to the token text.

- [ ] **Step 1: Write the failing tests**
  - `test/unit/priceText.test.js`:
    - `fills all four tokens`: `fillPrices('{mattressSingle}/{mattressDouble}/{excessDay}/{excessNight}', { mattressSingle: 1500, mattressDouble: 0, excessDay: 175, excessNight: 250 })` equals `'₱1,500/₱0/₱175/₱250'`.
    - `defaults, unknown tokens and non-strings`: `fillPrices('{mattressSingle} {other}', {})` equals `'₱150 {other}'`; `fillPrices('{excessNight}', { excessNight: 'x' })` equals `'₱200'`; `fillPrices(null)` is `null`.
    - `pricesFrom reads fees and the two tour packages`: `{ mattressSingle: 160, mattressDouble: 210, excessDay: 150, excessNight: 200 }` from `{ mattress_fees: { single: 160, double: 210 }, packages: [{ id: 'day-tour', excessFeePerHead: 150 }, { id: 'night-tour', excessFeePerHead: 200 }] }`; `pricesFrom({})` returns an object for which `fillPrices` gives the defaults.
    - `filled copy equals today's text`: `fillPrices(JSON.stringify(ROOMS_DATA), {})` contains `+₱150 single / +₱200 double`, and the same for the FAQ, house rule and chatbot strings. This pins that the token edits keep the copy the same at default prices.
  - `test/unit/catalogSeed.test.js` `site_config seeds match v2`: the key list gains `amenities`, `mattress_fees`, `site_photos`; add `assert.deepEqual(cfg.amenities, AMENITIES_GALLERY.map(({ id, title, tag, description }) => ({ id, title, tag, description })))`, `assert.deepEqual(cfg.mattress_fees, { single: 150, double: 200 })`, `assert.deepEqual(cfg.site_photos, {})`. The existing `cfg.rooms` / `cfg.faqs` deep-equals now compare against the tokenized `ROOMS_DATA` / `FAQS_DATA`, which proves 0009's `replace()` matches the source edits.
  - `test/unit/siteContentMigration.test.js` `0009 leaves owner-edited text alone`: `createTestDb({ upTo: '0008_retired_packages.sql' })`, set `faqs` to `[{"question":"q","answer":"Extra Single Mattress costs 999"}]` and `mattress_fees` to `{"single":1,"double":2}`, then apply 0009 with `db.exec(readFileSync(...))`; both rows are unchanged.

- [ ] **Step 2: Run to see them fail**

Run: `node --test test/unit/priceText.test.js test/unit/catalogSeed.test.js test/unit/siteContentMigration.test.js`
Expected: FAIL, cannot find module `functions/lib/priceText.js`.

- [ ] **Step 3: Implement**
  - `functions/lib/priceText.js` as in Interfaces.
  - Swap the hard-coded numbers in the listed source strings for tokens, keeping every other character (for example `+{mattressSingle} single / +{mattressDouble} double per night`, `{excessDay}/head (Day Tour) or {excessNight}/head per night`). In `chatbotUtils.js`, `getLocalFallbackAnswer(userText, prices)` returns `fillPrices(<the answer it builds today>, prices)`.
  - `scripts/gen-catalog-seed.mjs`: run the `rooms` and `faqs` JSON through `fillPrices(text, {})`, so `0002_catalog_seed.sql` stays byte-identical (the `committed 0002 equals buildCatalogSeedSql()` test must still pass).
  - `0009_site_content.sql`:
    - `INSERT OR IGNORE` of the three new keys with `is_public = 1` (amenity text copied exactly from `AMENITIES_GALLERY`, SQL-quoted).
    - `UPDATE site_config SET config_json = replace(config_json, '<old>', '<new>') WHERE config_key = 'rooms'` for the `extraMattressNote` text, and the same for `faqs` with the add-ons sentence. The `<old>` strings are the exact substrings in 0002.

- [ ] **Step 4: Run to see them pass**

Run: `node --test test/unit/priceText.test.js test/unit/catalogSeed.test.js test/unit/siteContentMigration.test.js`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add functions/lib/priceText.js db/migrations/0009_site_content.sql src/data/bookingData.js src/data/siteContent.js src/data/chatbotData.js src/utils/chatbotUtils.js scripts/gen-catalog-seed.mjs test/unit/priceText.test.js test/unit/catalogSeed.test.js test/unit/siteContentMigration.test.js
git commit -m "feat(site): price tokens in copy, seeded amenities, mattress fees and photo map"
```

---

### Task 3: Strict settings validators for rooms, amenities and mattress fees

**Files:**
- Modify: `functions/api/settings.js:62-71,88-95`, `test/api/catalogAdmin.test.js`, `API.md`

**Interfaces:**
- Consumes: `ROOM_IDS`, `AMENITY_IDS` from `functions/lib/sitePhotos.js` (Task 1); the 0009 keys (Task 2).
- Produces: `VALIDATORS[key](value, prev)`, where `prev` is the stored value or `null`. `onRequestPut` reads `prev` before validating. `GET /api/settings` returns the new keys with no change.
  - `rooms(x, prev)`: `x` is an array of exactly the 4 `ROOM_IDS`, any order, no duplicates. `prev` must be a stored array (else 422 "Rooms are not set up"). The result is `prev` in its stored order, each room with `name` (1–200), `subtitle`, `tagline`, `capacity` (0–200) taken from `x`. Every other field comes from `prev`; extra fields in `x` are ignored.
  - `amenities(x)`: exactly the 6 `AMENITY_IDS`, any order; returns `{ id, title (1–80), tag (0–80), description (1–500) }` in `AMENITY_IDS` order; other fields dropped.
  - `mattress_fees(x)`: `{ single, double }`, each `v.int` 0–10,000; only those two keys returned.
  - `site_photos` stays absent from `VALIDATORS`, so a PUT gets 422 `UNKNOWN_SETTING`.

- [ ] **Step 1: Write the failing tests** in `test/api/catalogAdmin.test.js`:
  - `rooms PUT changes only the four text fields`: GET, change room-vista `name` to `'THE VISTA SUITE'`, set its `tierLevel: 9`, `minPax: 99` and `beds: []`, add a field `hack: 1`, PUT; stored room-vista has the new name and its original `tierLevel`, `minPax`, `beds`, no `hack`; order unchanged.
  - `rooms PUT rejects a missing, duplicate or unknown id, and a 201-character tagline` (422 `VALIDATION`).
  - `amenities PUT stores title/tag/description only; rejects 5 items, unknown id, an 81-character title or a 501-character description`.
  - `mattress_fees PUT: {single:175,double:250} ok; -1, 10001, 1.5, "150" rejected`.
  - `site_photos cannot be written through settings` → 422 `UNKNOWN_SETTING`.

- [ ] **Step 2: Run to see them fail**

Run: `node --test test/api/catalogAdmin.test.js`
Expected: FAIL on the new tests (the bare `array` validator accepts `hack`; `amenities` is `UNKNOWN_SETTING`).

- [ ] **Step 3: Implement** the three validators and the `prev`-before-validate reorder in `functions/api/settings.js`. The statement count stays the same (one read plus the batch). Update the settings row in `API.md` with the new keys and limits.

- [ ] **Step 4: Run to see them pass**

Run: `node --test test/api/catalogAdmin.test.js test/api/queryCount.test.js`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add functions/api/settings.js test/api/catalogAdmin.test.js API.md
git commit -m "feat(site): strict rooms, amenities and mattress fee settings"
```

---

### Task 4: Server pricing uses `mattress_fees`

**Files:**
- Modify: `functions/lib/pricing.js:12-13,28-32,122`, `functions/lib/catalog.js:102-124`, `test/unit/pricing.test.js`, `test/api/catalogAdmin.test.js`

**Interfaces:**
- Produces: `loadPricingContext(...)` also returns `mattressFees: { single: number, double: number }`: the stored value when both are integers, else `{ single: 150, double: 200 }`. `priceBooking(input)` reads `input.mattressFees` with the same fallback. All four callers already spread `...ctx`, so they need no change; check each with `grep -rn "priceBooking(" functions`.

- [ ] **Step 1: Write the failing tests**
  - `test/unit/pricing.test.js` `mattress fees come from input, constants when absent`: the same overnight input with 2 single and 1 double for 1 night gives `mattressAmount` 500 with no `mattressFees`, and 650 with `mattressFees: { single: 200, double: 250 }`.
  - `test/api/catalogAdmin.test.js` `mattress_fees setting changes the next quote`: PUT `mattress_fees` `{ single: 300, double: 400 }`, then quote an overnight package that allows mattresses with `extras: { singleMattresses: 1, doubleMattresses: 1 }`; `mattressAmount` is 700 per night. Delete the row and quote again: back to 350.

- [ ] **Step 2: Run to see them fail**

Run: `node --test test/unit/pricing.test.js test/api/catalogAdmin.test.js`
Expected: FAIL (650 and 700 expected, 500 and 350 received).

- [ ] **Step 3: Implement**: add `'mattress_fees'` to the `site_config` `IN (...)` list in `loadPricingContext` (no new statement), and use `mattressFees` in place of the constants, which stay as the fallback.

- [ ] **Step 4: Run to see them pass**

Run: `npm test`
Expected: PASS, the whole suite.

- [ ] **Step 5: Commit**

```bash
git add functions/lib/pricing.js functions/lib/catalog.js test/unit/pricing.test.js test/api/catalogAdmin.test.js
git commit -m "feat(pricing): extra mattress prices come from site settings"
```

---

### Task 5: AI concierge states the current fees

**Files:**
- Modify: `functions/api/public/chat.js:19-61`, `src/components/FortsAIChatbot.jsx:7,49,53`, `test/api/chat.test.js`

**Interfaces:**
- Consumes: `fillPrices`, `PRICE_DEFAULTS` (Task 2); `getLocalFallbackAnswer(userText, prices)` (Task 2).
- Produces: `FortsAIChatbot({ prices })` passes `prices` to both `getLocalFallbackAnswer` calls. Task 6 passes the prop.

- [ ] **Step 1: Write the failing test** in `test/api/chat.test.js`: `system prompt states the stored fees`. Set `mattress_fees` to `{"single":175,"double":225}` and `day-tour` `excess_fee_per_head` to 160 in D1, send one message, and read the system text from the stubbed fetch body. It includes `₱175`, `₱225` and `₱160`, and does not include `{mattress` or `{excess`.

- [ ] **Step 2: Run to see it fail**

Run: `node --test test/api/chat.test.js`
Expected: FAIL, the prompt still contains `{mattressSingle}`.

- [ ] **Step 3: Implement**: in the same `try` that reads promos, read `mattress_fees` and the `excess_fee_per_head` of `day-tour` and `night-tour` (one `db.batch` of two statements), build the prices object, and send `fillPrices(RESORT_SYSTEM_PROMPT, prices) + promoContext`. If the read fails, fill with `{}` (defaults). `FortsAIChatbot` gets the `prices` prop.

- [ ] **Step 4: Run to see it pass**

Run: `node --test test/api/chat.test.js`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add functions/api/public/chat.js src/components/FortsAIChatbot.jsx test/api/chat.test.js
git commit -m "feat(chat): concierge prompt and offline answers use the current fees"
```

---

### Task 6: Public site shows uploaded photos, edited text and current fees

**Files:**
- Modify: `src/components/SiteImages.jsx:21-37`, `src/App.jsx` (lines 102-103, 439-440, 921-923, 1818-1881, 1495, 1524, 2002-2015, 2079-2090, 2328, 2479-2497, 2733)

**Interfaces:**
- Consumes: `photoUrl` (Task 1); `fillPrices`, `pricesFrom` (Task 2); the bootstrap `siteConfig` keys `site_photos`, `amenities`, `mattress_fees`, `rooms` (Task 2); `FortsAIChatbot({ prices })` (Task 5).
- Produces: `SmartResortImage({ uploadedSrc, localSrc, fallbackSrc, alt, className })`. It tries `uploadedSrc`, then `localSrc`, then `fallbackSrc`, moving on at each `onError`, and starts again when `uploadedSrc` changes. Existing callers that don't pass `uploadedSrc` behave as before.

No new automated test: this task is JSX wiring with no pure logic of its own. The bootstrap already carries the 0009 keys, because `catalogSeed` asserts every seeded key is `is_public = 1`. It is verified by build and browser checks in Step 2.

- [ ] **Step 1: Implement the wiring in `src/App.jsx`** (no class or markup changes):
  - Near line 102: `sitePrices = pricesFrom(cmsConfig || {})`. `activeRoomsData` items get `uploadedSrc: photoUrl(cmsConfig?.site_photos, room.id)`. `activeAmenities` = `AMENITIES_GALLERY` with the matching `cmsConfig.amenities` entry's `title`/`tag`/`description` merged in by id, plus `uploadedSrc`. Hero: `uploadedSrc={photoUrl(cmsConfig?.site_photos, 'cover')}`.
  - Room cards and the amenity grid and lightbox pass `uploadedSrc`. The grid maps `activeAmenities`, so the lightbox item carries the merged text.
  - Wrap with `fillPrices(…, sitePrices)`: `room.extraMattressNote` (line 1881), each FAQ answer (line 2328), each house-rule line in `STAYCATION_POLICIES_PDF` (line 2079 block), and the two mattress labels (`+{mattressSingle}/night`, `+{mattressDouble}/night`).
  - Estimate (line 439): `extraSingleMattresses * sitePrices.mattressSingle + extraDoubleMattresses * sitePrices.mattressDouble`.
  - `<FortsAIChatbot prices={sitePrices} />`.

- [ ] **Step 2: Verify**

Run: `npm test` and `npm run build`
Expected: both pass.

Then run the dev server (`.claude/launch.json` lives at `E:\Claude\.claude\launch.json`) and check in the built-in browser with a seeded local D1:
  - the page looks unchanged at default values;
  - after setting `mattress_fees` to 175/225 in local D1, the booking form labels, a room's mattress note, the add-ons FAQ and the estimate all show 175/225;
  - an amenity title edited in local D1 shows in the grid and the lightbox.

- [ ] **Step 3: Commit**

```bash
git add src/components/SiteImages.jsx src/App.jsx
git commit -m "feat(site): public pages use uploaded photos, edited text and current fees"
```

---

### Task 7: Website Builder tab: package fields, mattress prices, Photos & Text

**Files:**
- Create: `src/admin/lib/photoUpload.js`, `src/admin/tabs/BuilderPhotos.jsx`
- Modify: `src/api/client.js:5-15` (Blob bodies), `src/admin/tabs/BuilderTab.jsx`, `test/unit/frontendClient.test.js`

**Interfaces:**
- Consumes: `PHOTO_SLOTS`, `ROOM_IDS`, `AMENITY_IDS`, `MAX_PHOTO_BYTES`, `photoUrl` (Task 1); the photo endpoints (Task 1); the settings keys and validators (Task 3).
- Produces:
  - `api(path, { method, body: Blob })` sends the Blob as is, with `Content-Type: body.type`, and still sets `X-Forts-Request: 1` and same-origin credentials. JSON bodies are unchanged.
  - `shrinkPhoto(file: File) -> Promise<Blob>` (`src/admin/lib/photoUpload.js`): `createImageBitmap(file)`, draw at most 1600 px on the long side, `toBlob('image/webp', 0.82)`. If the result's `type` is not `image/webp`, encode `image/jpeg` at 0.82. Throws `Error('UNREADABLE')` when the file can't be decoded, and `Error('TOO_LARGE')` when the result is over `MAX_PHOTO_BYTES`. Reuse the canvas pattern in `src/pages/GuestTrackerPage.jsx:18-27`.
  - `BuilderPhotos({ settings, setSettings, photos, onReplace, onRestore, busySlot })`: one card per slot in the existing card styles. Each card shows the current photo (uploaded URL or the built-in `localSrc`), a **Replace photo** file input (`accept="image/*"`), a **Use original** button only when the slot has an upload, and, for rooms and amenities, the text inputs bound to `settings.rooms` / `settings.amenities`.

- [ ] **Step 1: Write the failing test** in `test/unit/frontendClient.test.js`: `Blob body is sent raw with its own type`. `api('/photos/cover', { method: 'POST', body: new Blob([new Uint8Array([1, 2])], { type: 'image/webp' }) })` makes fetch receive the same Blob, `Content-Type: image/webp` and `X-Forts-Request: 1`.

- [ ] **Step 2: Run to see it fail**

Run: `node --test test/unit/frontendClient.test.js`
Expected: FAIL, the body was JSON-stringified.

- [ ] **Step 3: Implement**
  - `client.js`: the Blob branch.
  - `BuilderTab.jsx`:
    - `SETTING_KEYS` gains `rooms`, `amenities`, `mattress_fees`. Keep `site_photos` in its own state, loaded from the same GET and never sent through the PUT. When a key is missing, fall back to `{ single: 150, double: 200 }` and to `AMENITIES_GALLERY` projected to `{ id, title, tag, description }`.
    - The "Top Announcement Bar & Upgrade Rate" card gets two number inputs, "Extra Single Mattress (PHP/night)" and "Extra Double Mattress (PHP/night)", in the room-upgrade input's style.
    - Each package card gets text inputs for `timeLabel` and `paxLabel` (all packages), and number inputs in the existing `pkgNum` style for `minPax`, `excessFeePerHead`, `extendedHourRate` and `gasFeeOption` (non-event packages, in a second `grid-cols-3`/`grid-cols-4` row). The package PUT body adds those six fields.
    - Upload handler: `shrinkPhoto`, then `api('/photos/' + slot, { method: 'POST', body: blob })`, then set `site_photos[slot]` from the response and flash "Photo updated on the website." `UNREADABLE` shows "This photo can't be opened here. Please choose a JPEG or PNG." `TOO_LARGE` shows "This photo is still too large after shrinking. Please choose a smaller one." Restore calls `DELETE` and clears the slot. A 401 goes to `onSignedOut(true)`, like `fail`.
    - Update the header copy so it no longer promises FAQ editing (it isn't in the tab).

- [ ] **Step 4: Verify**

Run: `npm test` and `npm run build`
Expected: both pass.

Then check in the built-in browser against the local dev server with a local KV (`wrangler pages dev` binds a local namespace for the top-level placeholder):
  - replace the cover with a phone-size JPEG, and the site shows it;
  - "Use original" brings the built-in photo back, and the KV key is gone;
  - edit a room name, an amenity description, a package's `paxLabel` and the mattress prices, Save, then reload: the values stay, and the public page shows them;
  - an SVG renamed to `.jpg` is refused with the readable message.

- [ ] **Step 5: Commit**

```bash
git add src/api/client.js src/admin/lib/photoUpload.js src/admin/tabs/BuilderPhotos.jsx src/admin/tabs/BuilderTab.jsx test/unit/frontendClient.test.js
git commit -m "feat(admin): Website Builder edits photos, room and amenity text, package details and mattress prices"
```

---

### Task 8: Smoke checklist and the owner-gated preview KV step

**Files:**
- Create: `docs/superpowers/plans/website-builder-smoke.md`
- Modify (only after owner approval): `wrangler.toml` (`[[env.preview.kv_namespaces]]`)

**Interfaces:**
- Consumes: everything above.

- [ ] **Step 1: Write `website-builder-smoke.md`**, a checklist for the owner on the preview, in the style of `plan-6-smoke.md`. It covers:
  - replacing and restoring one photo of each kind (cover, room, amenity) from a phone;
  - editing room text, amenity text, one package's six new fields and the mattress prices;
  - checking the public page, a quote with mattresses, the add-ons FAQ and the chatbot's fee answer;
  - confirming a non-Admin staff account can't see or use the tab.

- [ ] **Step 2: Commit the checklist**

```bash
git add docs/superpowers/plans/website-builder-smoke.md
git commit -m "docs: Website Builder smoke checklist"
```

- [ ] **Step 3: STOP: owner approval needed.** Ask the owner to approve creating the free preview namespace. Only after a clear yes:
  1. Run `npx wrangler kv namespace create PHOTOS --env preview`.
  2. Add `[[env.preview.kv_namespaces]] binding = "PHOTOS"` with the returned id to `wrangler.toml`.
  3. Commit.

  The push itself (migration 0009 to `theforts-db-preview` first, then `git push origin v2-backend`) follows the usual preview push procedure, and is a separate approval.
