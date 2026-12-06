# Part B: included rooms, extra rooms, booking add-ons, promo on the package only

Owner approved on 2026-12-06 ("Yes, approve Part B"). The owner's answers:

- When the guest count reaches the next package's range, the package switches automatically. The extra-person fee applies only outside every package's range.
- Prices for extra rooms, per night:
  - Family Room (The Vista): ₱1,500
  - Barkada Room, no CR (The Hideout): ₱1,200
  - Big Barkada (The River Loft): ₱1,800
  - Cozy Room (The Cozy Den): ₱1,000

## Why

- **Rooms:** customers can now only move the whole booking up one room "tier" at a time. The owner wants fixed included rooms plus any extra rooms, each picked and priced separately.
- **Add-ons and stock:**
  - Supplies like LPG, mattresses, ice and charcoal should be picked when booking and shown on the gate pass, so the caretaker can prepare them.
  - Stock counting isn't needed. Purchases go to Expenses.
- **Promo discounts** apply to the package price only.

## Goals

### 1. Guests and packages
- Unchanged rule: overnight stays auto-match by guest count (≤8, 9–15, 16–20, 21–30).
- Unchanged rule: guests above a package's `max_pax` pay `excess_fee_per_head × nights`. For overnight stays this only happens above 30.
- Booking page: the group presets set the guest count to the package maximum (8 / 15 / 20 / 30).
- Picking Day Tour or Night Tour sets the count to that package's maximum.
- Extra guests show as their own line ("Extra guests (N × ₱X)").

### 2. Rooms
- **Included rooms:** a package's included rooms are the `roomIds` of the `room_tiers` entry whose `tierLevel` equals `packages.default_room_tier`. They show as fixed ("Included").
- **Extra rooms:**
  - Any other room can be added, several at once.
  - Each costs `rooms[].addonPrice × nights`; a day or night tour counts as 1 night.
  - Events get no rooms.
- **Room prices:**
  - Stored as `addonPrice` on each entry of the `rooms` site_config.
  - Edited in the Website Builder's Rooms section.
  - Seeded with the owner's prices.
- **Removed:**
  - the tier upgrade
  - the minimum tier forced by guest count
  - the `room_upgrade_rate` field in the Builder (the row stays; the chatbot reads it)
- **Stored on new bookings:**
  - `room_tier_level` = the package's default tier.
  - `room_tier_name` = the included room names joined with " + ".
  - `upgrade_amount` = extra-room total (analytics shows it as "Extra rooms").
  - `extras_json.rooms = { included: [ids], added: [{ id, name, price, nights, amount }] }`.

### 3. Add-ons (one list)
- **Storage:** a new public site_config key `addons`, an array of items.
- **Item fields:**
  - `itemKey` (lowercase key)
  - `label`
  - `description` (the prep note shown to staff)
  - `unitPrice`
  - `per`: `night` or `stay`
  - `maxQty`: 1–50
  - `online`: customers can add it when booking
  - `walkIn`: staff can sell it at the gate
  - `enabled`
  - `mattress`: offered only on packages with `allow_extra_mattress`
- **Seed (migration 0014):**
  - Kitchen LPG: online + walk-in, per night, max 1. Price from overnight-family `gas_fee`.
  - Extra single and double mattress: online only, per night, max 20, mattress-only. Prices from `mattress_fees`.
  - Ice pack, charcoal and ice box: online + walk-in, per stay.
  - Pool floater rental, walk-in extra guest (day and night) and extended stay hour: walk-in only.
  - POS prices are taken from the existing `pos_catalog`.
  - `pos_catalog` is deleted after copying.
- **Booking:**
  - `addons: { [itemKey]: qty }` on quote, public create, staff create and PATCH.
  - Allowed: enabled + online items only, qty 1..maxQty, mattress items only where allowed, none on events.
  - Line amount = `unitPrice × qty × (per === 'night' ? nights : 1)`.
  - Stored in `extras_json.addons = [{ key, label, prep, qty, unitPrice, per, nights, amount }]`.
- **Walk-in POS** (`POST /bookings/:ref/addons`, Arrivals) reads `addons` where `enabled && walkIn`. Stock is no longer deducted.
- **The "Inventory & POS" tab becomes "Add-ons":**
  - It edits the list through `GET/PUT /api/addons`.
  - `inventory.view` is needed to see it, `inventory.manage` to edit.
  - Saving also writes `mattress_fees` and every package's `gas_fee` from the mattress and LPG items, so price tokens and the chatbot's stored fees stay right without touching chatbot code.
  - The stock list and `/api/inventory` are removed. The `inventory_items` table stays for history and backups.
- **Extended hours** stay a package option, as today.

### 4. Promo on the package only
- `discountFor(type, value, baseAmount)`, where `baseAmount` is the sum of the package's nightly rates.
- The minimum spend is checked against `baseAmount`.
- `discount_amount` never exceeds `baseAmount`.
- `original_price` = base + rooms + extra guests + add-ons + extended hours.
- `final_price` = original − discount.

### 5. One breakdown everywhere
- **Lines:** `priceLines(row)` (server, pure) turns a booking row into `[{ kind, label, amount }]` in this order:
  - package (nightly total)
  - promo discount
  - each extra room
  - extra guests
  - each add-on
  - extended hours
- **Old bookings:** their stored fields (upgradeAmount, mattressAmount, gasAmount) map to the "Room upgrade", "Extra mattresses" and "Kitchen LPG" lines.
- **Prep:** `prepOf(row)` returns `{ rooms: [names], addons: [{ label, qty, prep }] }`, with no money.
- **Used by:**
  - **Staff:** the booking drawer (Money lines + Prep), the gate pass scan result, and Arrivals prep notes.
  - **Guest:** the tracking page (lines + prep), and the guest emails for received and confirmed (lines).
  - **Booking page:** the live summary computes the same lines in the browser. The server quote stays the authority.
- **Staff create modal:** included rooms shown, extra-room checkboxes, and add-on quantity inputs in place of the tier select, mattresses and gas.

### 6. Site copy
- New price token `{roomFrom}` = the lowest `addonPrice`.
- Migration 0014 rewrites the seeded tier-upgrade text (only where unedited, using `replace()`) to extra-room wording:
  - the banner subtext2
  - the package `includedRooms` lines
  - the room features
  - the FAQ
- `src/data` defaults change to match.
- `src/data/chatbotData.js` and `functions/api/public/chat.js` are NOT touched (owner: chatbot is hands-off). The chatbot may still mention tier upgrades.

## Non-goals
- Room availability per room. The resort is booked whole, so rooms never clash.
- Stock tracking.
- Changing old bookings' stored prices.

## Constraints
- Free tier: 50 D1 queries per invocation.
- Preserve the current design: same cards, colours and fonts. New UI reuses the existing classes.
- The server prices everything. Client totals are only a preview.
- No push or remote D1 change without owner approval.
- Don't touch the chatbot.

## Approaches
- **Add-on catalog:**
  - **Chosen: one `addons` list with online and walk-in switches.**
  - Rejected: two lists (booking add-ons + POS). The owner asked to avoid duplicates, and charcoal and ice packs belong in both.
- **Storing booking add-ons:**
  - **Chosen: `extras_json` lines.**
  - Rejected: the `booking_addons` table. It holds on-site sales whose totals feed `onsite_addons_total` and the POS analytics, and mixing them in would double count.
- **Rooms:**
  - **Chosen: keep `room_tiers` as the source of included rooms, with an extra-room price on `rooms`.**
  - Rejected: a new package→rooms table. It's more schema for the same data.

## My calls (owner can correct)
- Room prices are per night.
- The promo minimum spend is checked against the package price.
- Existing bookings keep their stored discount. If staff edit a booking's stay, it re-prices under the new rules.
- Big Day Tour groups no longer get bigger rooms free; only the included room comes with the package.
- Mattresses are overnight-only, and events get no add-ons, as today.
- The banner reads "Add Extra Rooms from {roomFrom}/night".
- The staff-created booking form offers the same online add-ons as the customer page.

Builder check: self-reviewed (no separate reviewer), to keep this round moving. Every field above names its storage and its consumers.
