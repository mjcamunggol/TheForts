# Phase 8: going live with v2

This runbook moves the live site from v1 (Google Sheet and Apps Script) to v2 (Cloudflare D1). It collects the production steps from every plan into one list.

**Rules:**
- Every step that changes production needs the owner's OK at the time, even though this runbook is approved.
- The owner runs every command that takes a secret value. No secret passes through chat.
- Everything stays on free plans. Nothing here adds a domain, changes DNS or changes billing.

State on 2026-12-05:
- Production has no D1 database, no photo KV namespace, no cron Worker and no Pages secrets.
- `wrangler.toml` and `workers/cron/wrangler.toml` hold placeholder ids.

## A. Before scheduling the cutover (gates)

All of these must be done first:

1. **Phase 7 approved.** The Sheet rehearsal has run on preview (`plan-7-rehearsal.md`), and the owner has approved `plan-report.md` and `reconcile.md`. Note how long the import took: it sets the size of the cutover window.
2. **Smoke checklists passed on preview:**
   - `plan-5b-smoke.md`
   - `plan-6-smoke.md`
   - `website-builder-smoke.md`
3. **Design sign-off.** The spec asks the designer to sign off on the new screens, with before/after screenshots at phone and desktop widths. The owner waived the review gate during the build, but the sign-off is still outstanding.
4. **Owner decisions:**
   - the three questions at the end of `plan-7-rehearsal.md` (expired-hold emails to v1 guests, inquiries holding dates, past "Booked" rows with a balance);
   - **Which automatic emails imported guests may get.** From the first hourly run (C.7), v2 emails imported guests on its own: "expired" notices when an imported hold runs out, stay reminders from 09:00 Manila, and review requests from 20:00. Pages requests also expire holds. There is no switch for this today: any "no" here needs a code change (for example, an importer option) built and tested before C.
   - RIVERSIDE500: the card says Monday–Thursday, but the seeded code has no allowed days set, so the server accepts it on a Sunday. Set its days in the portal or change the card.
   - Gatepass emails for imported bookings: the spec planned a one-button send, but it was never built. Imported bookings keep the v1 BookingID as their gate code, which guests already have. Decide whether that is enough, or build the button before go-live.
5. **Seeded content reviewed.** The production database starts from the seed, not from the preview. Check the seeded promo codes and promo cards (owner decision 2026-12-07: delete **every** promo code and promo card, RIVERSIDE500 and FORTSEARLY10 included; no test or preview booking goes to production; keep the past financial months the owner sends. Still to confirm with the owner: whether real bookings from the old Sheet, such as guests already booked for upcoming dates, are imported in step C), payment account numbers, holidays and package prices. Fix them in the seed (a new migration) **before** B.1, or in the portal right after go-live. Editing a migration after B.1 has applied it does nothing, and the migrations must not change between B.1 and C.3, because the importer reads package ids from them.
6. **Production Turnstile widget.** Create it in the Cloudflare dashboard (free, Invisible mode) for the hostnames `theforts.pages.dev` **and** `v2-backend.theforts.pages.dev`. Keep its site key (public) and secret key (private) ready.

## B. Preparation (days before; nothing live changes)

These create production resources that the live v1 site never uses. Each step needs the owner's OK.

1. **Production database:**
   ```powershell
   npx wrangler d1 create theforts-db
   ```
   Put the printed id in `database_id` in both `wrangler.toml` (top level) and `workers/cron/wrangler.toml` (top level). Then:
   ```powershell
   npx wrangler d1 migrations apply theforts-db --remote
   ```
2. **Photo storage:**
   ```powershell
   npx wrangler kv namespace create theforts-photos
   ```
   Put the id in the top-level `[[kv_namespaces]]` in `wrangler.toml`, replacing `REPLACE_WITH_YOUR_KV_ID`.
3. **Production settings (not secret).** Add a top-level `[vars]` block to `wrangler.toml`:
   ```toml
   [vars]
   ENVIRONMENT = "production"
   PUBLIC_SITE_URL = "https://theforts.pages.dev"
   SENDER_NAME = "The Forts Riverside"
   ```
   In `workers/cron/wrangler.toml`, add a `[vars]` table with `PUBLIC_SITE_URL` and `SENDER_NAME`, placed **above** `[[d1_databases]]`. Keys pasted below another table header land inside that table.
   - Without `PUBLIC_SITE_URL`, links in emails sent by the outbox are broken.
   - Commit these to `v2-backend`. Preview keeps its own `[env.preview]` values; it does not inherit top-level vars or bindings.
   - **Turnstile site key: not in `[vars]`.** It is read by Vite at build time, and Cloudflare does not promise that `[vars]` reach the build. With `wrangler.toml` in use, the dashboard build variables are read-only too. Commit it as a public value in `.env.production` instead: `VITE_TURNSTILE_SITE_KEY=<site key from A.6>`. Preview builds use it as well, so at the same time set the preview's `TURNSTILE_SECRET_KEY` to the real secret. Then preview tests the real widget before the cutover, instead of during it. Check: the preview's `index-*.js` no longer contains `1x00000000000000000000BB`, and a test booking on preview succeeds.
4. **Pages secrets.** The owner runs each command; it asks for the value without showing it:
   ```powershell
   npx wrangler pages secret put TURNSTILE_SECRET_KEY --project-name theforts
   ```
   Repeat for `GMAIL_CLIENT_ID`, `GMAIL_CLIENT_SECRET`, `GMAIL_REFRESH_TOKEN`, `OWNER_EMAIL`, `ADMIN_2FA_EMAIL` and `SENDER_EMAIL`.
   - Optional: `TELEGRAM_BOT_TOKEN` and `TELEGRAM_CHAT_ID` for the notify-only alerts.
   - Optional: `GEMINI_API_KEY`. Without it, the chatbot gives its built-in answers. v1 put its Gemini key in the browser bundle, so that key is public. If it is reused, make a new one in Google AI Studio first.
   - The v1 site ignores these secrets, so adding them early is safe.
5. **Cron Worker secrets.** The owner runs:
   ```powershell
   npx wrangler secret put GMAIL_CLIENT_ID -c workers/cron/wrangler.toml
   ```
   Repeat for `GMAIL_CLIENT_SECRET`, `GMAIL_REFRESH_TOKEN`, `SENDER_EMAIL` and `OWNER_EMAIL`.
   - Wrangler may offer to create the Worker on the first secret. That is fine: it has no schedule until the deploy in C.7.
6. **First Admin account:**
   ```powershell
   node scripts/create-admin.mjs
   ```
   ```powershell
   npx wrangler d1 execute theforts-db --remote --file=admin-bootstrap.sql
   ```
   Then delete `admin-bootstrap.sql`. Keep the recovery codes offline.
7. **Push `v2-backend`** with the ids and `[vars]`. This only rebuilds preview. Confirm preview still works.

## C. Cutover window (about 30–45 minutes at a quiet hour; the owner picks the time)

1. **Freeze the Sheet.** The owner edits the Apps Script `doPost` to refuse new bookings **and** disables its time triggers. Staff stop editing the Sheet by hand until the window ends. Otherwise the Sheet can still change after the C.2 export, and those changes would be lost.
2. **Final export.** Download every tab, archives included, as CSV into `migration-out/`.
3. **Plan the import, with real contact details** (no `--scrub-contact`). List archive tabs first and the main tab last:
   ```powershell
   node scripts/import-sheet.mjs migration-out/archive-2025.csv migration-out/bookings.csv
   ```
   Read `migration-out/plan-report.md`. Compare its counts with the approved rehearsal report.
4. **Import into production:**
   ```powershell
   npx wrangler d1 execute theforts-db --remote --file migration-out/import.sql
   ```
5. **Reconcile.** It must pass before going on:
   ```powershell
   node scripts/reconcile-sheet.mjs --db theforts-db --remote
   ```
6. **Merge `v2-backend` into `main` and push.** This is the production deploy and needs the owner's OK at that moment. Wait until Pages shows the production deployment as active.
7. **Start the hourly jobs:**
   ```powershell
   npx wrangler deploy -c workers/cron/wrangler.toml
   ```
8. **Smoke test on https://theforts.pages.dev:**
   - The site loads, and the photos, prices and promos look right.
   - **Turnstile is the real key.** The page's `index-*.js` must not contain `1x00000000000000000000BB`. If it does, the build did not get `VITE_TURNSTILE_SITE_KEY` from `.env.production`, and every booking fails: roll back (section D). B.3 proves this on preview first.
   - Make a real test booking, check the guest and owner emails arrive, then cancel it in the dashboard.
   - Admin login works, and the 2FA email arrives at `ADMIN_2FA_EMAIL`.
   - `/api/settings` returns JSON 401 when signed out.
   - Open the tracker page for an imported booking.
   - Scan one gatepass QR with a phone.
9. **Imported gate codes.** Type one imported booking's v1 BookingID into the gatepass scanner's manual entry and check it finds the booking. No QR emails go to imported guests unless the button from A.4 was built.
10. **Retire v1.** Disable the Apps Script web-app deployment (its triggers are already off since C.1). The Sheet stays as a read-only archive.
11. **Never apply `import.sql` again.** Staff now change bookings in v2, and a re-import would overwrite those changes.

## D. Rollback (decide before starting)

If the smoke test fails and can't be fixed within 15 minutes:

1. In the Cloudflare dashboard, go to Pages → theforts → Deployments, and use **Rollback** on the last v1 production deployment. This is instant and changes no code.
2. Stop the v2 hourly jobs so guests don't get v2 emails:
   ```powershell
   npx wrangler delete -c workers/cron/wrangler.toml
   ```
3. Undo the `doPost` pause and turn the Apps Script triggers back on, so v1 takes bookings again. If the web-app deployment was already disabled (C.10), redeploy it first.
4. Copy any booking made in v2 during the window into the Sheet by hand. The dashboard lists them by creation time.
5. Revert the merge on `main` before anyone pushes again. Otherwise the next push redeploys v2. This is a production deploy too, so it needs the owner's OK.

The production D1 database can stay; v1 never reads it. D1 Time Travel keeps 7 days of restore points if an import needs undoing.

## E. First two weeks

- **CPU.** Watch Pages Functions errors in the dashboard. Free Workers allow 10 ms of CPU per request. Login (about 23 ms, password hashing) and the first email send in a new isolate (about 26 ms) went over in the spike; see `docs/superpowers/spikes/2026-12-spike-results.md`. If requests start failing, move email sending to the cron run.
- **Email.** Watch the outbox for failed sends. A personal Gmail account can send about 500 emails a day.
- **Usage.** Check D1 usage against the free limits: 5M rows read and 100k rows written a day.

## F. Cleanup (after two weeks with no issues)

- Remove the v1 Pages variables: `VITE_BOOKING_SCRIPT_URL`, `VITE_GEMINI_API_KEY`, `ADMIN_PASSWORD`, `STAFF_PIN`, `ADMIN_JWT_SECRET`, `BREVO_API_KEY` and `PAYMONGO_*`, if present. With `wrangler.toml` in use the dashboard may show them read-only: secrets go with `npx wrangler pages secret delete <NAME> --project-name theforts`, and plain variables may need the dashboard's settings or a Cloudflare support article. Check before promising a date. Revoke the old Gemini key if a new one was made.
- Delete the dead v1 code paths.
- Confirm nothing calls `script.google.com`.
- Delete `migration-out/`; it holds guest details.
