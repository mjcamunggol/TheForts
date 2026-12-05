# Website Builder: photos, room and amenity text, package details, fees — Design

Status: draft for owner approval (2026-12-05). Main spec: `docs/superpowers/specs/2026-12-03-theforts-v2-backend-design.md`.

## 1. Intent

The resort owner wants to change what guests see on the public site without asking a developer each time. Today the admin portal's **Website Builder (Live CMS)** tab (`src/admin/tabs/BuilderTab.jsx`, Admin only, permission `site.manage`) can only change:

- the announcement bar,
- the room upgrade fee,
- the GCash/BDO numbers,
- per package: name, weekday and weekend rates, max guests, and included rooms.

Everything else is hard-coded: every photo, room and amenity text, the other package labels and fees, and the extra-mattress price. Success means the owner can replace a photo or fix a description from a phone, and the site shows it within a minute, at no cost.

## 2. Goals, non-goals, anti-goals

**Goals:**

- **Photos.** The admin can replace these site photos, and restore the built-in photo:
  - the cover (hero banner) photo,
  - the 4 room photos (Rooms & Upgrades section),
  - the 6 amenity photos (pool, balcony, function space, kitchen, recreation, garden).
- **Room text.** The admin can edit each room's name, subtitle, tagline and capacity text.
- **Amenity text.** The admin can edit each amenity's title, tag and description.
- **Package details.** For the 9 existing packages, the admin can also edit:
  - time label (`timeLabel`),
  - guest-count label (`paxLabel`),
  - min guests (`minPax`),
  - extra-guest fee per head (`excessFeePerHead`),
  - extended-hour rate (`extendedHourRate`),
  - gas fee (`gasFeeOption`).

  These are added to what the tab already edits (name, rates, max guests, included rooms).
- **Mattress prices.** The admin can edit the extra-mattress prices (single ₱150 and double ₱200 per night today). These are currently hard-coded in `functions/lib/pricing.js` and in `src/App.jsx`.
- **No leftover files.** A replaced or restored photo is deleted from storage.

**Non-goals (owner decision 2026-12-05):**

- No creating packages.
- No deleting packages.
- No hiding or showing packages.
- No adding or removing rooms or amenities. They are fixed slots.
- No package photos: package cards have none today, and adding them is a layout change.
- Room tier links, room pax ranges and package time slots are not editable. They drive pricing and availability.

**Anti-goals:**

- Any visible change to the public site's layout or styling. Only the photo and text inside existing elements change ("STRICTLY PRESERVE THE CURRENT DESIGN").
- Any paid Cloudflare product, or anything that needs a card on file.
- Prices computed or trusted from the browser. The server stays the authority (main spec §3).
- An upload path that lets a non-Admin, or a script without a session, write to storage.

## 3. Constraints

- **Free tier only.**
  - The owner chose Cloudflare **KV** over R2 because R2 needs a card on file.
  - KV free limits: 1 GB stored, 100,000 reads/day, 1,000 writes/day, 1,000 deletes/day, 25 MiB per value.
- **Cloudflare resources need approval.** Creating the KV namespaces (preview now, production at cutover) is a Cloudflare resource change and needs explicit owner approval. Each push to `v2-backend` also needs approval. Nothing goes to `main` before Phase 8.
- **Server-side checks.** All writes go through `requirePermission(context, 'site.manage')` and are logged with `logStmt` in the same D1 batch, following the existing settings and packages endpoints.
- **Fallbacks.** The public site must keep working if KV is empty or unreachable: it falls back to the built-in photos, which still ship in `public/`.

## 4. Approaches considered

| Approach | Trade-off | Verdict |
|---|---|---|
| **KV for photo bytes, D1 `site_config` for which photo fills which slot, text in `site_config`** | Free with no card. A small server route serves photos. Upload keys are unique per upload, so photos can be cached forever. | **Chosen** |
| Photos as base64 inside D1 `site_config` | Every public page load would carry megabytes. D1 caps rows near 2 MB. The settings PUT caps values at 32 KB. | Rejected |
| Cloudflare R2 | The natural fit for files, but it needs a card on file. | Rejected by owner |
| Commit photos to the repo | Needs a developer and a deploy for each change, which is the problem being solved. | Rejected |

## 5. Design

### 5.1 Photo slots and storage

- **The slots** are a fixed list in one shared module (`functions/lib/sitePhotos.js`), used by both server and browser: `cover`, `room-cozy-den`, `room-vista`, `room-hideout`, `room-river-loft`, `amenity-pool`, `amenity-balcony`, `amenity-function`, `amenity-kitchen`, `amenity-recreation`, `amenity-garden`.
  - The ids match the existing `ROOMS_DATA` and `AMENITIES_GALLERY` ids. The builder confirms the amenity ids in `src/data/siteContent.js`.
- **Which photo fills which slot** lives in a new `site_config` key `site_photos`, a JSON object `{ "<slot>": "<photoKey>" }`. It is public (`is_public = 1`), so the existing public bootstrap returns it.
  - A slot that is absent uses the built-in photo.
  - It is written only by the photo endpoints below, never by `PUT /api/settings`.
- **KV namespace binding:** `PHOTOS`. The photo key is `<slot>/<random id>`, for example `room-vista/3f9c…`.
  - The bytes are the value. The KV metadata holds `{ contentType }`.

### 5.2 Endpoints

- **`POST /api/photos/:slot`** (`site.manage`). The body is the raw image bytes, with `Content-Type` set to the image type.
  - **Checks:**
    - The slot is in the fixed list.
    - The body is at most 1.5 MB.
    - The type is detected from the first bytes, not the header:
      - JPEG: `FF D8 FF`
      - PNG: `89 50 4E 47`
      - WebP: `RIFF....WEBP`
    - Anything else gets 422 `VALIDATION`. **SVG is refused**, because it can carry script.
  - **Order of work:**
    1. Put the new KV value.
    2. In one D1 batch, update `site_photos` (read, set the slot, write) and write an activity log entry (`PHOTO_REPLACED`, details `{ slot, before, after }`).
    3. Delete the old KV key, if any.
  - **If the D1 batch fails:** delete the new KV value and return the error, so nothing is left behind.
  - Returns `{ slot, key, url }`.
- **`DELETE /api/photos/:slot`** (`site.manage`). Restores the built-in photo.
  - Removes the slot from `site_photos` in a D1 batch with a `PHOTO_RESTORED` log entry, then deletes the KV key.
- **`GET /api/public/photos/:slot/:id`** (public).
  - Serves the KV value with its stored content type and `Cache-Control: public, max-age=31536000, immutable`.
  - It also uses the Workers Cache API (`caches.default`), so repeat views at the same Cloudflare location don't read KV.
  - Unknown key → 404.
  - The response also sets `X-Content-Type-Options: nosniff`.
- **The middleware's CSRF and auth rules apply as for other staff writes.** The builder confirms how `_middleware` treats a non-JSON body: the existing CSRF check, and `readJson`'s size cap, which doesn't apply to raw bytes.

### 5.3 Text content

- **Rooms.** The existing `rooms` `site_config` key already exists and is public, and the site already prefers it over `ROOMS_DATA` (`src/App.jsx`, `cmsConfig.rooms`). Its validator today is a bare `array`.
  - It becomes a strict validator. It accepts the same 4 room ids in any order, and only lets these fields change: `name`, `subtitle`, `tagline`, `capacity` (plain strings, max 200 characters each).
  - Every other field is kept from the stored value. The builder decides whether the merge happens in the endpoint or the Builder tab sends the full object.
- **Amenities.** A new public `site_config` key `amenities`: `[{ id, title, tag, description }]` for the 6 fixed ids.
  - Strings: title max 80, tag max 80, description max 500 characters.
  - The site merges it over `AMENITIES_GALLERY` by id. The icon and highlights stay built-in.
  - The key is seeded by a migration with today's text, so the editor starts filled in.
- **Mattress prices.** A new `site_config` key `mattress_fees`: `{ single, double }`, integers 0–10,000. It is public and seeded with `{ "single": 150, "double": 200 }`.
  - `loadPricingContext` reads it, and `priceBooking` uses it instead of the constants. The constants stay as the fallback if the key is missing.
  - `src/App.jsx` uses it for the on-page estimate and the "+₱150/night" labels.
- **Package details.** `PUT /api/packages` already accepts all of these. Only the Builder tab changes: `timeLabel`, `paxLabel`, `minPax`, `excessFeePerHead`, `extendedHourRate`, `gasFeeOption`.

### 5.4 Public site

- **Photos:** wherever the site uses a built-in photo today, a slot with an entry in `site_photos` uses `/api/public/photos/<key>` instead. The covered places are:
  - the hero `SmartResortImage`,
  - the room cards and room data,
  - the amenity gallery and its lightbox.
- **Failure falls back.** If the uploaded photo fails to load, the existing `SmartResortImage` fallback chain falls back to the built-in photo, then to the current Unsplash fallback.
- **Text:** room text comes from `rooms`, amenity text from `amenities` merged over the built-ins, and mattress prices from `mattress_fees`.
- No markup, class or layout changes.

### 5.5 Admin: Website Builder tab

- **Same tab, same card styles,** following the existing sections.
- **Package cards:** the existing card per package gets the new inputs, using the existing small-label input style.
- **A "Photos & Text" section** with one card per slot. Each card has:
  - the current photo,
  - a **Replace photo** button (file picker, phones included),
  - a **Use original** button (shown only when an upload is active),
  - for rooms and amenities, the text fields.
- **"Extra mattress prices":** two number inputs, next to the room upgrade fee.
- **Shrinking photos before upload.** The browser draws the chosen file onto a canvas, at most 1600 px on the long side, and exports WebP at quality 0.82. If WebP isn't supported, it exports JPEG.
  - The upload is refused before sending if the result is still over 1.5 MB.
  - Phone photos in HEIC: whatever the browser can decode works. Otherwise, a clear message asks for a JPEG or PNG.
- **Saving.** Photos save immediately on upload. Text and fees save with the tab's existing Save button, through the existing settings and packages PUTs.
- **Admin layout is the developer's call.** It follows the tab's existing patterns, and the designer reviews it before release (main spec §17 Phase 5 rule).

### 5.6 Prices written into text

Editable fees also appear in written copy. Without this section, changing a fee in the portal would leave old prices in text the owner cannot edit. Every place below reads the current values instead of a hard-coded number:

| Where | What it states today |
|---|---|
| Booking form add-on labels (`src/App.jsx`, "+₱150/night" / "+₱200/night") | mattress prices |
| `extraMattressNote` on the rooms that have one (`src/data/bookingData.js` and the seeded `rooms` value in `0002_catalog_seed.sql`) | mattress prices |
| The FAQ answer listing add-ons (`src/data/siteContent.js` ~line 270, and the seeded `faqs` value) | mattress prices |
| The house rules (`src/data/siteContent.js` ~line 118) | extra-guest fee per head, Day Tour vs Night/Overnight |
| The AI concierge's built-in instructions (`src/data/chatbotData.js`) and its offline answers (`src/utils/chatbotUtils.js`) | mattress prices and extra-guest fees |

How:
- **Tokens in the copy.** The text uses tokens: `{mattressSingle}`, `{mattressDouble}`, `{excessDay}` (the Day Tour package's `excessFeePerHead`) and `{excessNight}` (the Night Tour package's `excessFeePerHead`).
- **One helper fills them in.** A small shared helper, `fillPrices(text, prices)`, replaces each token with the peso-formatted value at render time.
- **Seeded database text.** A migration rewrites the stored `rooms` and `faqs` values to use the tokens.
- **The AI concierge.** `functions/api/public/chat.js` fills the tokens into the system prompt from D1 before calling Gemini, the same way it already appends active promo codes.
- **The offline answers** use the bootstrap values.

If a value is missing, the helper uses today's defaults (150 / 200 / the package's current fee), so the text never shows a raw `{token}`.

## 6. Calls I made (owner can reverse any)

- **Fixed slots:** 1 cover, 4 rooms, 6 amenities.
- **What text is editable:**
  - Rooms: name, subtitle, tagline, capacity. Bed lists and feature lists stay built-in.
  - Amenities: title, tag, description. Highlights stay built-in.
- **Photo handling:** shrink to 1600 px, WebP; 1.5 MB server limit; SVG refused.
- **A "Use original" button** instead of keeping a history of old uploads. Replaced photos are deleted, as the owner asked.
- **Mattress prices move into settings,** so all fees are editable in one place.
- **Fees written into text update automatically** everywhere the site or the AI concierge states them (§5.6). The cheaper option was to leave the text alone. But the owner can't edit that text in the portal, so it would quietly drift from the real prices.

## 7. Left to the builder

- File layout inside `functions/lib` and the Builder tab's component split.
- Exact error copy, following the existing tone.
- The tests:
  - permission 401/403;
  - bad magic bytes, SVG, oversize body, unknown slot;
  - replace deletes the old key;
  - restore deletes the key;
  - D1 failure removes the new KV value;
  - public GET headers and 404;
  - pricing uses `mattress_fees`, and falls back to the constants when it's missing;
  - the rooms validator keeps non-editable fields;
  - an amenities validator.
- **The KV binding in `wrangler.toml`.** Preview needs a namespace id, created with owner approval. Production stays a placeholder until Phase 8, like `database_id`.
- **The test helper** needs an in-memory KV stub (`get`, `getWithMetadata`, `put`, `delete`).
