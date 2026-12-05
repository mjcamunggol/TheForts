# Phase 7 rehearsal: importing the Google Sheet into the preview database

Run this once the owner has shared the Sheet. Each step that changes the preview database needs the owner's OK first. Nothing here touches production; the production run is Phase 8.

**Customer data:** CSV exports, `import.sql`, `plan.json` and the reports all hold guest details. Keep them in `migration-out/`, which git ignores. Never attach them to a chat, issue or commit.

**Real guests must never hear from the rehearsal.** Preview sends real email: Gmail is configured on it, and the preview cron sends reminders, review requests and "expired" notices. The rehearsal therefore always uses `--scrub-contact`, which leaves guest emails empty. Step 5 also switches preview email off while real data is loaded. While the real data is on preview, only the owner and the developer may use the preview dashboard.

1. **Access.** The owner shares the Bookings Sheet (every tab, including archives) and its Apps Script project with the developer's Google account as **Viewer** (spec §15.1).
2. **Check the assumptions.** Read `Code.gs` and compare it with what the importer expects. **Stop and update the importer** if any of these differ:
   - The 16 columns, A–P, with these header names: BookingID, Timestamp, Status, Category, PackageID, PackageName, CheckInDate, CheckOutDate, OccupiedDates, GuestName, GuestEmail, GuestPhone, GuestCount, TotalRate, DownPayment50, Notes. The importer stops if a header row is missing any of them.
   - The statuses: Reserved, Booked, Done, Inquiry, Canceled.
   - The package ids: today's nine, plus `staycation-cozy-den`, `staycation-vista`, `staycation-hideout`, `staycation-river-loft` and `night-tour-short`.
   - The date display format: month first (M/D/YYYY) and a 24-hour time. A day-first Sheet would swap any day of 12 or less without a warning.
3. **Export.** In Google Sheets, use File → Download → Comma-separated values (.csv) on each tab. Save each file into `migration-out/`.
4. **Plan the import.** List the archive tabs first and the main tab last, so the main tab wins if a booking appears in both:
   ```powershell
   node scripts/import-sheet.mjs migration-out/archive-2025.csv migration-out/bookings.csv --scrub-contact
   ```
   This writes `migration-out/import.sql`, `plan-report.md` and `plan.json`. Read `plan-report.md`: row counts, totals, conflicts, unparseable rows, duplicates, and rows with warnings. Fix anything surprising in the Sheet export, or in the importer, then run this step again.
5. **Apply to preview (owner approval needed for each command).**
   1. Switch preview email off: remove the `GMAIL_*` secrets from the preview Pages environment and from the preview cron Worker. Note them down first so they can be restored after the rehearsal, if wanted.
   2. Migration 0008 must be on the preview database first:
      ```powershell
      npx wrangler d1 migrations apply theforts-db-preview --remote --env preview
      ```
   3. Apply the import:
      ```powershell
      npx wrangler d1 execute theforts-db-preview --remote --env preview --file migration-out/import.sql
      ```

   **Re-running before go-live is safe.** Re-running after a fresh export updates the rows the import created, and never changes bookings created in v2. **Never apply `import.sql` to production after the cutover merge:** it would overwrite changes staff made in v2 to imported bookings, including status, payments and prices.
6. **Reconcile:**
   ```powershell
   node scripts/reconcile-sheet.mjs --db theforts-db-preview --env preview --remote
   ```
   This writes `migration-out/reconcile.md` and exits with an error if anything differs. The report covers:
   - rows per status
   - TotalRate, DownPayment50 and payment totals
   - missing references
   - references already used by a v2 booking
   - 20 random rows compared field by field
   - time slots not held: any planned slot left free fails the check
   - conflicts and unparseable rows

   Run it soon after step 5. The hourly cron expires imported "Reserved" rows when their 24 hours run out, and that would show up as a status mismatch.
7. **Owner review (Phase 7 gate).** The owner reads `plan-report.md` and `reconcile.md` and either approves them or sends back what needs fixing. Note the time step 5 took: Phase 8 repeats steps 3–6 against production during the cutover window. **Without** `--scrub-contact`, and with email left on.
8. **Clean up.** Delete `migration-out/` once Phase 8 is done.

**Owner decisions to confirm before the production run:**
- **Expired-hold emails:** imported "Reserved" bookings still inside their 24 hours become PENDING (spec §15). When the hold runs out, v2 emails the guest an "expired" notice. Is that wanted for v1 guests?
- **Inquiries:** imported "Inquiry" rows hold their event date until staff act on them.
- **Old "Booked" rows:** "Booked" rows whose stay already passed (the Sheet never marked them Done) import as confirmed with a balance due. They appear under "Has unpaid balance".

**Analytics note:** months the owner enters as hand figures (`past_months`) replace system numbers in the Analytics report. So imported old bookings in those months don't change the report. Months without hand figures show the imported bookings.
