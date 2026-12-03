# The Forts Riverside v2 — Upgraded Codebase (Cloudflare D1 + Friendly Booking UX + Admin/Staff Portals)

All changed and newly added files for **The Forts Riverside Private Resort** have been generated in this folder (`/home/antigravity/theforts-v2`) without modifying your connected GitHub repository directly.

## Quick Route Map
- **`/`** — Redesigned Friendly 3-Step Booking Website, `#promos` Tab, `#rooms` Upgradeable Cards, AI Concierge
- **`/track?ref=FORTS-XXXXXX`** — Self-Service Guest QR Gate Pass, Zero-Fee GCash/BDO Receipt Uploader & Pre-Arrival Digital Waiver
- **`/staff`** *(Hidden • PIN-Protected)* — Caretaker Daily Operations, Turnover Checklists, Floater Deposit Tracker, On-Site Add-On Mini-POS & Consumables Stock Counter *(zero financial revenue totals exposed)*
- **`/portal`** *(Hidden • Password-Protected)* — Owner Website Builder (Live CMS), Promo Code Master & Individual ON/OFF Switches, Reservations Manager & Monthly/Yearly Financial Analytics (CSV + Printable PDF)

## One-Time Cloudflare D1 & Free Automation Deployment
1. **Create D1 Database:**
   ```bash
   npx wrangler d1 create theforts-db
   ```
   Paste the returned `database_id` into both `wrangler.toml` and `wrangler.cron.toml`.

2. **Initialize D1 Tables & Seed Inventory:**
   ```bash
   npx wrangler d1 execute theforts-db --remote --file=./db/schema.sql
   ```

3. **Set Free Secrets in Cloudflare Pages (`theforts` -> Settings -> Environment Variables):**
   - `ADMIN_PASSWORD` — Owner password for `/portal`
   - `STAFF_PIN` — Caretaker PIN for `/staff`
   - `ADMIN_JWT_SECRET` — Any 32+ character random secret string
   - `BREVO_API_KEY` — Free Brevo API key (300 emails/day FREE; works immediately with verified `ptmjfortin@gmail.com` before buying a custom domain!)
   - `ADMIN_EMAIL` & `SENDER_EMAIL` — `ptmjfortin@gmail.com` (swap `SENDER_EMAIL` to `bookings@theforts.ph` later if you purchase a domain)
   - `GEMINI_API_KEY` — Server-side AI Concierge key
   - *(Optional Free)* `TELEGRAM_BOT_TOKEN` & `TELEGRAM_CHAT_ID` — Instant 1-tap phone notifications when guests reserve or upload payment receipts

4. **Deploy Hourly Cron Worker (24h Unpaid Expiry + Pre-Arrival Reminder + 8 PM Review Email):**
   ```bash
   npx wrangler deploy -c wrangler.cron.toml
   ```
