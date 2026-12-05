**Before testing: apply migration `0006` to the preview D1 database. Without it the Financial Analytics tab will not load.**

# Plan 6 financial analytics: preview smoke list

Run this on the preview after the owner-approved push to `v2-backend`. Tick each line: action, then what you should see. Have a few confirmed bookings, a POS add-on and an upgrade on at least one of them, and a couple of expenses to hand.

## Report and period
- [ ] Open Financial Analytics & Reports as Admin. The page loads with no sign-out. The four cards, the monthly bars and "Revenue Breakdown by Resort Package" show.
- [ ] The first load shows "Annual Financial Report — <this year>" when the current year has data (otherwise "All-Time Financial Report (…)").
- [ ] Tap "All time". The heading reads "All-Time Financial Report (…)" with the first and last month in brackets, and the last month is the current Manila month.
- [ ] Tap the Year drop-down and pick 2026. The heading reads "Annual Financial Report — 2026" and the bars show Jan to Dec.
- [ ] Tap "Custom dates". Under Show, set From to 15 Dec 2025 and To to 10 Jan 2026, then tap Show. The heading reads "Dec 2025 – Jan 2026 Financial Report" (whole months). Months after the current month never show in the report.
- [ ] Click one bar. The heading becomes "<Month Year> Financial Report", the cards switch to that month, and a "Show all of 2026" (or "Show all time" / "Show the whole range") chip appears. Tap the chip to go back.
- [ ] Hover a bar. The tooltip shows the month and revenue. A hand-entered month adds "(entered by hand)".
- [ ] Tap Refresh. It reads "Refreshing…" and then returns, keeping the period you had chosen.
- [ ] Stop the connection (offline) and reload the tab. You see an error banner and a Refresh button. Reconnect and tap Refresh. The report loads.

## The four cards
- [ ] Gross Confirmed Revenue equals the sum of confirmed bookings checking in during the period. Pending and cancelled bookings are not in it.
- [ ] Upgrades & POS Add-Ons shows "Upgrades: ₱… • POS: ₱…" for a month with both.
- [ ] Logged Resort Expenses matches the expenses you logged, with "N expenses logged".
- [ ] True Net Profit (the navy card, subline "Revenue + add-ons − expenses") equals revenue + POS add-ons − expenses. Upgrades are already inside revenue, so check they are not added a second time.

## Expense form
- [ ] Sign in as a role with both expenses.view and expenses.manage. "Log Resort Expense (For Net Profit)" shows. A role missing either one does not see the form.
- [ ] The category list reads Maintenance, Repairs, Electricity, Water, Internet, Cleaning, Staff, Pool maintenance, Equipment, Other, in that order.
- [ ] Record an expense (today, Water, a note, ₱1,000). You see "Expense recorded", the amount and note clear, and Logged Resort Expenses and True Net Profit update.
- [ ] Try a future date. The form shows the server's message that the date cannot be in the future.
- [ ] While recording, the button and fields are disabled, and a double-tap saves only one expense.
- [ ] Try to log an expense in a hand-entered month (once old-month data is loaded). It is refused with "This month was entered by hand; change its Expenses total instead".

## Hand-entered months
Once the owner's old-month figures have been loaded by Claude:
- [ ] A hand-entered month shows in the report and the bars, counted once. Its cards show "—" for Upgrades & POS Add-Ons, and its package rows show "—" for revenue.
- [ ] Pick a period that holds only hand-entered months. Upgrades & POS Add-Ons shows "—" with "Not recorded for hand-entered months", and expenses read "Entered as one total per month".
- [ ] If a booking was later backdated into a hand-entered month, a note reads "N bookings in this month aren't counted because it was entered by hand", and net profit does not include that booking.

## Export and backup
- [ ] Sign in as a role with exports.download. Export CSV is available. A role without it sees no Export CSV button.
- [ ] Tap Export CSV. The button reads "Preparing…" and a file named forts-bookings-<date>.csv downloads.
- [ ] Open the CSV in Google Sheets. Add a test booking with the guest name `=1+1` first. That cell shows the text `'=1+1` or `=1+1` as plain text, not 2. No formula runs anywhere in the sheet.
- [ ] Open the CSV in Excel. A guest name with ñ (for example Peña) shows correctly.
- [ ] Open the CSV as a role without contact or payment viewing. The phone, email and money columns are missing.
- [ ] As Admin, "Download backup" shows. Tap it. A file named forts-backup-<date>.json downloads.
- [ ] Open the backup. It has tables for bookings, payments, expenses and so on. It has no sessions, recovery codes, password hashes or receipt images.
- [ ] Sign in as a non-Admin role. "Download backup" does not show.
- [ ] Print / Save PDF opens the print dialog. The filter row and expense form are hidden in the print preview.

## Errors
- [ ] A plain 403 on any action here shows "You don't have permission to do that."
- [ ] Let the session expire and tap Refresh. You go to sign-in with "Your session ended. Please sign in again."

## Review Focus 1–5
- [ ] 1. A month with both a hand entry and confirmed bookings counts only the hand entry and says how many bookings it ignored. Nothing is counted twice.
- [ ] 2. Around New Year, "All time" still ends at the current Manila month. A 15 Dec 2025 – 10 Jan 2026 custom range shows as Dec 2025 – Jan 2026.
- [ ] 3. Hand-entering the current month, a future month, or a month that already has confirmed bookings is refused with a clear message. (Loading is done by Claude, so confirm this with the owner's first data load.)
- [ ] 4. A guest named `=HYPERLINK("http://example.com","x")` does not become a clickable formula in the CSV. A role without contact or payment viewing does not get those columns.
- [ ] 5. The backup file never contains password hashes, sessions, recovery codes, sign-in codes, rate-limit records or receipt image data.
