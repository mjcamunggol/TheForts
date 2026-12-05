**Before you start: the preview database needs migration 0005 (promo days) applied, or the promo day checks will fail.**

# Plan 5b staff dashboard: preview smoke list

Run this on the preview after the owner-approved push to `v2-backend`. Nothing in Plan 5b has been tried in a browser yet, so every line is a real check. Tick each line: action, then what you should see.

## Sign-in and shell
- [ ] Open `/staff`. You land on `/portal`.
- [ ] Sign in with a wrong password. You see "Wrong username or password".
- [ ] Sign in as Admin with the emailed 6-digit code. The dashboard opens.
- [ ] On the code step, tap "Use a recovery code". A 16-character box appears. Try a valid recovery code and it signs you in.
- [ ] Sign in as a user who must change their password. The change-password form shows first and, once saved, the dashboard opens. The form has a "Sign out" link that returns to sign-in, also when the session has already expired.
- [ ] Admin sees all eight tabs in this order: Reservations (N), Gatepass, Arrivals & Checklists, Inventory & POS, Promo Codes & Promos Tab, Website Builder (Live CMS), Financial Analytics & Reports, Users & Roles.
- [ ] The header reads "Signed in as <username> · <role name>", and the title matches the open tab.
- [ ] Sign out, then sign in again. Sign-in works both times.
- [ ] Session expiry: sign in, wait for the 12-hour limit (or clear the cookie in another tab), then tap any tab. You go to sign-in with "Your session ended. Please sign in again." (no blank tab, no "service unavailable").

- [ ] A plain 403 anywhere shows "You don't have permission to do that." (for example: while a staffer is signed in on one device, untick one of their role's permissions on another; their next action on that tab is refused with this message until they reload).
- [ ] A role with no tabs at all sees "Your role has no dashboard tabs yet. Ask the owner." and can still Sign Out.

## Reservations
- [ ] Make two bookings on the public site. Each shows as an amber "Reserved" bar from check-in to check-out on the calendar, both appear in "To do · Pending" (soonest hold first), and the tab label count goes up. Two stays sharing a day stack, one above the other.
- [ ] Tap a day. The right-hand panel lists that day's bookings with guest, package, room, stay times, total and paid; "Open full booking" opens the drawer. Tap a to-do card: the calendar jumps to its check-in day.
- [ ] A booked stay whose check-out time has passed, and that is not completed, shows in "To do · Pending" as "Stay ended · mark it completed". One checking out later today does not show yet. Tapping it opens the booking; after "Mark stay completed" it leaves the list.
- [ ] The list puts the nearest upcoming stay on top, then past stays (latest first).
- [ ] Each filter (search, status, from, to) returns the right rows. Paging shows 25 at a time with Previous/Next.
- [ ] The calendar for December 2026 then January 2027 shows every day, with no day missing or shifted. February 2027 also looks right.
- [ ] Sign in as a role without payment viewing: no money in the list or in the day panel. (The "Has unpaid balance" filter was removed on 2026-12-06 at the owner's request.)

## Booking drawer
- [ ] Internal notes in the drawer save. Receipt thumbnails load.
- [ ] Open a booking: guest, package, dates, guests, source, remarks, receipts and the activity timeline show.
- [ ] Confirm a paid booking. Its status turns Confirmed.
- [ ] Confirm a booking with no deposit as Admin. It asks for an override reason, and then confirms.
- [ ] Cancel a booking. It will not cancel without a reason.
- [ ] Record a payment, then void it (Void asks for a reason). The totals update each time.
- [ ] Complete a stay that still owes money. A warning appears. "Complete anyway" completes it. The list row then reads "Paid ₱… · ₱… unpaid".
- [ ] Open a cancelled booking as a user who can refund. A refund can be recorded.

## Create booking
- [ ] Price override, payment at creation and internal notes all work. Double-tapping Create makes only one booking.
- [ ] Quote a 22-Hour Stay (9 to 15) on a weekday. It shows ₱10,999 with a ₱5,500 deposit.
- [ ] Create the booking. It appears in the list and on the calendar.
- [ ] Book a slot that is already taken. You see the server's "slot taken" message.

## Gatepass (use a phone)
- [ ] Scan a confirmed booking's tracker QR. The check result shows.
- [ ] Admit 18 guests. It confirms the admit.
- [ ] Scan the same code again. It shows "Already admitted" with "Admitted by …" underneath.
- [ ] Scan or type an unknown code. A "Code not found" banner shows and Reject is offered.
- [ ] Tap "Turn away & record": pick a reason chip, add details, save. The booking's activity log now shows the rejection.
- [ ] A booking outside its valid day shows "Not valid today".
- [ ] The camera asks for permission, and typing a code by hand also works.
- [ ] Leave Gatepass while the camera is on (switch tab). The camera light goes off.
- [ ] Clear the headcount box and type 5. It reads 5, not 15. Accept shows only with the accept permission and Reject only with the reject permission.
- [ ] Clear the headcount box (or type 0). Accept greys out and "Enter how many guests are arriving." shows until a real number is in.
- [ ] After a result, tap "Scan another". The code box is empty.

## Arrivals & Checklists (use a phone, 390 px wide)
- [ ] A caretaker records a ₱1,000 cash part payment. The badge becomes "Partially paid · ₱… due".
- [ ] Try a payment of 0, -5, nothing, or more than the balance. A clear message shows before anything is sent. 2250.50 shows "Enter an amount in whole pesos.".
- [ ] Complete a stay with a balance. A warning shows. After completing, the card shows "Completed".
- [ ] Complete a stay that has not started. You see "This stay has not started yet." This includes a stay checking in later today: completing opens 2 hours before its check-in time, the same as the gate.
- [ ] An error on one booking shows inside that booking only.
- [ ] "Check in at gate" opens Gatepass with the code filled in.
- [ ] Checklist ticks and the floater deposit buttons save and stay after a refresh.

## Inventory & POS
- [ ] The plus and minus stock buttons change the count and it stays after a refresh.
- [ ] Open Inventory on two devices. On one, log an Ice Pack add-on in Arrivals; on the other (not refreshed) tap plus on Ice Pack. The count goes up by one from the real count, not from the stale one, so the add-on's deduction is kept.
- [ ] Add a POS item to a booking. It appears on that booking.

## Promo Codes & Promos Tab
- [ ] The master switch and each code's ON/OFF toggle work. Deleting a code that was used is refused with the server's message. Adding and hiding a promo card works.
- [ ] Existing promo codes' date ranges now mean check-in (stay) dates, not booking dates. Re-check every live code.
- [ ] Create a code limited to Mon to Thu. The summary line matches the design wording.
- [ ] Tick a limit but leave it blank. Save Code stays off and the line says "Fill in or untick: …".
- [ ] On the public site, quote that code with a Sunday check-in. It is rejected with "This promo code isn't valid for that day."
- [ ] A code is accepted on its last valid day itself.

## Website Builder (Live CMS)
- [ ] Banner text and the GCash and BDO numbers save. The PayMongo toggle is gone.
- [ ] Change a weekday rate. The public site shows the new rate.

## Financial Analytics & Reports
- [ ] Covered by `plan-6-smoke.md` (Plan 6 connected the report, expenses and exports).

## Users & Roles
- [ ] Add a staff user. Create, edit and delete a role. Deleting a role is refused while users still have it.
- [ ] Create a "Caretaker" role with: operations, gatepass, inventory view, POS add, and gate payments. Create a user in that role.
- [ ] Sign in as that user. Only Gatepass, Arrivals & Checklists and Inventory & POS are visible. No money columns and no contact fields (phone, email) anywhere.
- [ ] Reset a password, turn a user off, and view history. Each works. You cannot change your own role or switch yourself off.
- [ ] A user with only user management (not role management) can add staff: the role picker lists every role except Admin. They can't edit or reset an Admin account (the server refuses with its own message).

## For the owner to accept
Task 10 made these mobile tweaks. Say if any should go back.
- Arrivals card padding p-5 became p-4 sm:p-6.
- The search placeholder is now "Find reference or guest...".
- The floater and stock plus/minus buttons are larger.
- Amount text is right-aligned only from the sm size up.
- Inventory cards no longer show a unit price (it is not in the v2 inventory data). POS buttons still show prices.
- "Mark stay completed" finishes in one tap when nothing is owed.
