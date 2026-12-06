# Part B Implementation Plan: rooms, add-ons, promo on package

> Executed natively (inline) in the same session as Part A. Spec: `docs/superpowers/specs/2026-12-06-dashboard-part-b-design.md`.

**Goal:** Price included rooms plus per-room extras, one add-on catalog shared by booking and the gate POS, and a promo that discounts only the package. Show the same price lines everywhere.

**Architecture:**
- `priceBooking` stays the single pricing authority.
- `loadPricingContext` adds `rooms` and `addons` from site_config.
- A new pure `functions/lib/priceLines.js` turns a booking row into display lines and prep notes. The drawer, tracker, emails and gate all render from it.

## Global constraints
- Free tier only.
- At most 50 D1 statements per invocation.
- No chatbot edits (`FortsAIChatbot.jsx`, `functions/api/public/chat.js`, `src/data/chatbotData.js`, `src/utils/chatbotUtils.js`).
- Keep the current design classes.
- No push and no remote D1 work without owner approval.

## Rulings made while planning
- **Where the new booking inputs go.** Spec: `addedRooms`/`addons` replace the old fields. Ruling: the new inputs live inside `extras` as `extras.rooms: [roomId]` and `extras.addons: { key: qty }`. That way PATCH's existing `extras` field, the stored echo and the adapters carry them with no new plumbing.
  - Old fields (`roomTierLevel`, `singleMattresses`, `doubleMattresses`, `includeGas`) are ignored on input.
  - Exception: when a STAY edit re-prices an old booking, `extrasInput(stored)` maps them to add-ons: `mattress-single`, `mattress-double` and `lpg-cooking` ×1.
- **Item keys.** Mattress keys are `mattress-single` and `mattress-double`. The LPG key stays `lpg-cooking`, the existing POS key, so existing gate sales keep their key.

## Tasks

### Task 1 — Catalog and settings (server)
- **Migration `0014_rooms_addons.sql`:**
  - Insert `addons` (public). The seed is listed in the spec; prices come from `pos_catalog`, `mattress_fees` and overnight-family `gas_fee`, read with `json_extract`.
  - Set `addonPrice` on each room in `rooms` (1000/1500/1200/1800).
  - Delete `pos_catalog`.
  - Rewrite the tier-upgrade copy with `replace()`.
- **`functions/lib/addons.js`:**
  - `parseAddons(json) -> item[]`
  - `ADDON_KEYS`
  - `addonsValidator(x)`, used by `settings.js` and `/api/addons`
- **`functions/api/addons.js`:**
  - GET needs `inventory.view`.
  - PUT needs `inventory.manage`. It saves the list and, in the same batch, writes `mattress_fees` and every package's `gas_fee` from the mattress and LPG items.
- Delete `functions/api/inventory/*` and `inventoryOut`.
- **POS sale and arrivals:**
  - `bookings/[ref]/addons.js` and `operations/arrivals.js` read `addons` filtered to `enabled && walkIn`.
  - POS no longer deducts stock.
- **`settings.js` `rooms()`:** accept `addonPrice`, an integer from 0 to 100000.
- **`priceText.js`:** add `roomFrom` (minimum `addonPrice`, default 1000).
- **Tests:**
  - migration: seeded prices; copy rewrite only where unedited
  - addons PUT: validation, permissions, fee sync
  - POS: an online-only item is rejected; no stock change
  - priceText: `roomFrom`

### Task 2 — Pricing
- **`priceBooking({ pkg, packages, tiers, rooms, addons, holidays, today, checkInDate, nights, guestCount, extras, promo, promoEnabled, fixedPromo })`:**
  - Included rooms come from the package's default tier.
  - Each added room is priced at `addonPrice × nights`.
  - Each add-on line is `unitPrice × qty × (per night ? nights : 1)`.
  - `upgradeAmount` = the rooms total.
  - `extrasAmount` = excess + add-ons + extended.
  - The discount is taken on `baseAmount`, and the promo min spend is checked against `baseAmount`.
- **Rejects:**
  - `ROOM_NOT_ALLOWED`: the room is unknown, already included, a duplicate, or the booking is an event.
  - `EXTRAS_NOT_ALLOWED`: the add-on is unknown, disabled or not online; the qty is out of range; a mattress on a package that doesn't allow one; any add-on on an event.
- **Quote fields:**
  - `roomTierLevel` = `pkg.default_room_tier`
  - `roomTierName` = the included room names
  - `includedRooms: [{id, name}]`
  - `roomLines`
  - `addonLines`
  - `extras: { rooms, addons, extendedHours[, eventDuration] }`
- **Other changes:**
  - `quote.js` `parseExtras` reads `rooms` (array of ≤ 4 strings) and `addons` (object of ≤ 20 integers).
  - `quoteColumns` stores `{ ...extras, rooms: { included, added: roomLines }, addons: addonLines, excessGuests, excessAmount, extendedAmount }`. In that object, `rooms` and `addons` are the priced lines, not the inputs.
  - `extrasInput(stored)` turns them back into inputs for PATCH.
- Rewrite `test/unit/pricing.test.js`. The v2 parity matrix is dropped (v2 rules are gone).
- Update the callers' tests.

### Task 3 — Display lines (server)
- **`priceLines(row)`** returns `[{ kind, label, amount }]` for both new and old bookings.
- **`prepOf(row)`** returns `{ rooms: [names], addons: [{ label, qty, prep }] }`.
- **Wiring:**
  - `bookingOut`: `money.lines` (when the viewer can see payments) and `prep` (always, including `full: false`).
  - track: guest lines and prep.
  - emails: lines.
  - gatepass validate: prep.
  - arrivals: prep.

### Task 4 — Customer booking page (`src/App.jsx`)
- `RoomAddonSelector` replaces `RoomUpgradeSelector`.
- Optional Extras renders the online add-ons.
- Guest presets set the package max.
- The local breakdown mirrors the server lines.
- `src/api/guest.js` sends `extras.rooms` and `extras.addons`.

### Task 5 — Staff UI
- **CreateBookingModal:** included rooms, extra-room checkboxes, add-on quantities.
- **BookingDrawer:** money lines and prep.
- **AddonsTab** replaces InventoryTab (tab label "Add-ons").
- **Arrivals and Gatepass:** show prep.
- **BuilderTab:** per-room price; drop the upgrade-rate, mattress-fee and gas fields.
- **AnalyticsTab:** "Extra rooms".
- **GuestTrackerPage:** lines and prep.

### Task 6 — Verify
- Full `npm test`, lint and build.
- Apply 0014 locally.
- Browser check: customer booking with an extra room and add-ons plus a promo; staff drawer; gate scan; Add-ons tab.
- Final review on the most capable model.

## Review focus
1. **Old bookings** (with `mattressAmount`, `gasAmount` or tier `upgradeAmount`) must still show correct totals in the drawer, tracker and emails.
2. **A STAY edit on an old booking** must not silently drop its mattresses or LPG.
3. **A client sending stale fields** (`roomTierLevel`, `includeGas`) gets a server price without them: never a mismatch error and never a free extra.
4. **Disabling an add-on** after a booking used it must leave that booking's stored lines intact; only new quotes reject it.
5. **The promo minimum spend**, now checked against the package price, can stop a code that used to apply. Tests must pin this.
