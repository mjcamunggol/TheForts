# The Forts Riverside v2 — Upgraded Codebase (Cloudflare D1 + Friendly Booking UX + Admin/Staff Portals)

All changed and newly added files for **The Forts Riverside Private Resort** have been generated in this folder (`/home/antigravity/theforts-v2`) without modifying your connected GitHub repository directly.

## Quick Route Map
- **`/`** — Redesigned Friendly 3-Step Booking Website, `#promos` Tab, `#rooms` Upgradeable Cards, AI Concierge
- **`/track?ref=FORTS-XXXXXX`** — Self-Service Guest QR Gate Pass, Zero-Fee GCash/BDO Receipt Uploader & Pre-Arrival Digital Waiver
- **`/staff`** *(Hidden • PIN-Protected)* — Caretaker Daily Operations, Turnover Checklists, On-Site Add-On Mini-POS & Consumables Stock Counter *(zero financial revenue totals exposed)*
- **`/portal`** *(Hidden • Password-Protected)* — Owner Website Builder (Live CMS), Promo Code Master & Individual ON/OFF Switches, Reservations Manager & Monthly/Yearly Financial Analytics (CSV + Printable PDF)

## v2 backend (local)
Copy `.dev.vars.example` to `.dev.vars` (gitignored) and set `GATEPASS_KEY`. The local dev command starts both Vite and the Pages Functions runtime, overrides Workers AI so no Cloudflare API token is needed, and sets `ENVIRONMENT=local`. Chat uses `GEMINI_API_KEY` when set and otherwise falls back to built-in answers. Without `GMAIL_*` credentials, emails are only logged as `[mailer:local]`.
```bash
npm ci
npx wrangler d1 migrations apply theforts-db --local
npm run dev                            # http://localhost:5173
node scripts/smoke-booking.mjs         # in a second terminal; leaves a PENDING booking in the local DB
```
**Which local D1 does `pages dev` serve?** Verified on wrangler 4.170: with `preview_database_id = "REPLACE_IN_PLAN_2"` set, plain `wrangler d1 migrations apply theforts-db --local` and plain `wrangler pages dev dist` both use the same local DB (`.wrangler/state`), so the commands above work as written, no `--d1 DB=...` override needed. If Task 15 changes `preview_database_id`, re-verify. To use a throwaway DB, add the same `--persist-to .wrangler/smoke-state` to the migrate and `pages dev` commands.

Gotcha: `0001_init.sql` was edited in place before the first remote apply, so a local DB migrated from an older copy is stale (e.g. `email_outbox.subject` NOT NULL silently drops outbox rows). If emails never appear, migrate into a fresh `--persist-to` directory.

Public booking creation is rate limited to 5 per IP per hour and the smoke script makes 2 creates per run, so run it at most twice an hour per local DB.

Cron dry-run (expiry, email outbox, purges). The cron Worker's config has no `preview_database_id`, so it gets its own local DB, not the one `pages dev` serves; migrate that one first:
```bash
npx wrangler d1 execute theforts-db --local -c workers/cron/wrangler.toml --file db/migrations/0001_init.sql
npx wrangler d1 execute theforts-db --local -c workers/cron/wrangler.toml --file db/migrations/0002_catalog_seed.sql
npx wrangler dev -c workers/cron/wrangler.toml --test-scheduled --local --var ENVIRONMENT:local   # then, in a second terminal:
curl "http://localhost:8787/__scheduled"
```
Deploying (D1 create, remote migrations, secrets, cron Worker) is a separate, owner-approved step.
