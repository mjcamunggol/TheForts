# Plan 5b staff dashboard: preview smoke list

Run this on the preview after the owner-approved push to `v2-backend`. Nothing in Plan 5b has been tried in a browser yet, so every line is a real check. Tick each line: action, then what you should see.

**Before you start:** the preview database needs migration 0005 (promo days) applied, or the promo day checks will fail.

## Sign-in and shell
- [ ] Open `/staff`. You land on `/portal`.
- [ ] Sign in with a wrong password. You see "Wrong username or password".
- [ ] Sign in as Admin with the emailed 6-digit code. The dashboard opens.
- [ ] On the code step, tap "Use a recovery code". A 16-character box appears. Try a valid recovery code and it signs you in.
- [ ] Sign in as a user who must change their password. The change-password form shows first and, once saved, the dashboard opens.
- [ ] Admin sees all eight tabs in this order: Reservations (N), Gatepass, Arrivals & Checklists, Inventory & POS, Promo Codes & Promos Tab, Website Builder (Live CMS), Financial Analytics & Reports, Users & Roles.
- [ ] The header reads "Signed in as <username> · <role name>", and the title matches the open tab.
- [ ] Sign out, then sign in again. Sign-in works both times.
- [ ] Session expiry: sign in, wait for the 12-hour limit (or clear the cookie in another tab), then tap any tab. You go to sign-in with "Your session ended. Please sign in again." (no blank tab, no "service unavailable").

## Reservations
- [ ] Make two bookings on the public site. The calendar shows a dot on each stay date, and the tab label count goes up.
- [ ] Each filter (search, status, from, to) returns the right rows. Paging shows 25 at a time with Previous/Next.
- [ ] The calendar for December 2026 then January 2027 shows every day, with no day missing or shifted. February 2027 also looks right.
- [ ] Sign in as a role without payment viewing: no money in the list and no "Has unpaid balance" option.

## Booking drawer
- [ ] Open a booking: guest, package, dates, guests, source, remarks, receipts and the activity timeline show.
- [ ] Confirm a paid booking. Its status turns Confirmed.
- [ ] Confirm a booking with no deposit as Admin. It asks for an override reason, and then confirms.
- [ ] Cancel a booking. It will not cancel without a reason.
- [ ] Record a payment, then void it (Void asks for a reason). The totals update each time.
- [ ] Complete a stay that still owes money. A warning appears. "Complete anyway" completes it. The list row then reads "Paid ₱… · ₱… unpaid".
- [ ] Open a cancelled booking as a user who can refund. A refund can be recorded.

## Create booking
- [ ] Quote a 22-Hour Stay (9 to 15) on a weekday. It shows ₱10,999 with a ₱5,500 deposit.
- [ ] Create the booking. It appears in the list and on the calendar.
- [ ] Book a slot that is already taken. You see the server's "slot taken" message.

## Gatepass (use a phone)
- [ ] Scan a confirmed booking's tracker QR. The check result shows.
- [ ] Admit 18 guests. It confirms the admit.
- [ ] Scan the same code again. It says "already admitted by …".
- [ ] Scan or type an unknown code. A "Code not found" banner shows and Reject is offered.
- [ ] Tap "Turn away & record": pick a reason chip, add details, save. The booking's activity log now shows the rejection.
- [ ] A booking outside its valid day shows "Not valid today".
- [ ] The camera asks for permission, and typing a code by hand also works.

## Arrivals & Checklists (use a phone, 390 px wide)
- [ ] A caretaker records a ₱1,000 cash part payment. The badge becomes "Partially paid · ₱… due".
- [ ] Try a payment of 0, -5, nothing, or more than the balance. A clear message shows before anything is sent. 2250.50 is accepted.
- [ ] Complete a stay with a balance. A warning shows. After completing, the card shows "Completed".
- [ ] Complete a stay that has not started. You see "This stay has not started yet."
- [ ] An error on one booking shows inside that booking only.

## Inventory & POS
- [ ] The plus and minus stock buttons change the count and it stays after a refresh.
- [ ] Add a POS item to a booking. It appears on that booking.

## Promo Codes & Promos Tab
- [ ] Create a code limited to Mon to Thu. The summary line matches the design wording.
- [ ] Tick a limit but leave it blank. Save Code stays off and the line says "Fill in or untick: …".
- [ ] On the public site, quote that code with a Sunday check-in. It is rejected with "This promo code isn't valid for that day."
- [ ] A code is accepted on its last valid day itself.

## Website Builder (Live CMS)
- [ ] Change a weekday rate. The public site shows the new rate.

## Financial Analytics & Reports
- [ ] Open the tab. The layout shows. Export CSV is greyed out, and the expense form is greyed out with "Coming in the next update".
- [ ] Today the report may show a notice that analytics is not connected to the new sign-in yet. That is expected until Plan 6. You must not be signed out.

## Users & Roles
- [ ] Create a "Caretaker" role with: operations, gatepass, inventory view, POS add, and gate payments. Create a user in that role.
- [ ] Sign in as that user. Only Gatepass, Arrivals & Checklists and Inventory & POS are visible. No money columns and no contact fields (phone, email) anywhere.
- [ ] Reset a password, turn a user off, and view history. Each works. You cannot change your own role or switch yourself off.
- [ ] A user with only user management (not role management) sees no role picker. The server still blocks forbidden changes with its own message.
