# Phase 7 rehearsal: importing the Google Sheet into the preview database

Run this once the owner has shared the Sheet. Each step that changes the preview database needs the owner's OK first. Nothing here touches production; the production run is Phase 8.

**Customer data:** CSV exports, `import.sql`, `plan.json` and the reports all hold guest details. Keep them in `migration-out/`, which git ignores. Never attach them to a chat, issue or commit.

1. **Access.** The owner shares the Bookings Sheet (every tab, including archives) and its Apps Script project with the developer's Google account as **Viewer** (spec §15.1).
2. **Check the assumptions.** Read `Code.gs` and compare it with what the importer expects. **Stop and update the importer** if any of these differ:
   - The 16 columns, A–P: BookingID, Timestamp, Status, Category, PackageID, PackageName, CheckInDate, CheckOutDate, OccupiedDates, GuestName, GuestEmail, GuestPhone, GuestCount, TotalRate, DownPayment50, Notes.
   - The statuses: Reserved, Booked, Done, Inquiry, Canceled.
   - The package ids: today's nine, plus `staycation-cozy-den`, `staycation-vista`, `staycation-hideout`, `staycation-river-loft` and `night-tour-short`.
3. **Export.** In Google Sheets, use File → Download → Comma-separated values (.csv) on each tab. Save each file into `migration-out/`.
4. **Plan the import.** List the archive tabs first and the main tab last, so the main tab wins if a booking appears in both:
   ```powershell
   node scripts/import-sheet.mjs migration-out/archive-2025.csv migration-out/bookings.csv
   ```
   This writes `migration-out/import.sql`, `plan-report.md` and `plan.json`. Read `plan-report.md`: row counts, totals, conflicts, unparseable rows, duplicates, and rows with warnings. Fix anything surprising in the Sheet export, or in the importer, then run this step again.
5. **Apply to preview (owner approval needed).** Migration 0008 must be on the preview database first:
   ```powershell
   npx wrangler d1 migrations apply theforts-db-preview --remote --env preview
   ```
   ```powershell
   npx wrangler d1 execute theforts-db-preview --remote --env preview --file migration-out/import.sql
   ```
   The import is safe to run again. Re-running after a fresh export updates rows the import created, and never changes bookings made in v2.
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
   - time slots not held
   - conflicts and unparseable rows
7. **Owner review (Phase 7 gate).** The owner reads `plan-report.md` and `reconcile.md` and either approves them or sends back what needs fixing. Note the time step 5 took: Phase 8 repeats steps 3–6 against production during the cutover window.
8. **Clean up.** Delete `migration-out/` once Phase 8 is done.

**Analytics note:** months the owner enters as hand figures (`past_months`) replace system numbers in the Analytics report. So imported old bookings in those months don't change the report. Months without hand figures show the imported bookings.
