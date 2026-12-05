# Website Builder smoke checklist

**Before you start:** the preview needs migration `0009` applied to `theforts-db-preview`, and the free photo storage (a KV namespace called PHOTOS) created. The developer does both after you approve. Until then, photo upload shows "Photo storage is not set up yet." If you see that message, stop here and tell the developer.

Use a phone for most of this. Keep one Admin account and one non-Admin staff account to hand. Have a few photos ready: one landscape JPEG under 1.5 MB, one large photo over 1.5 MB, and one SVG or text file.

## Open the tab
1. Sign in as Admin. Open the admin portal and tap the **Website Builder** tab.
   Expected: the tab opens with the sections "Photos & Text", package settings, and mattress prices.

## Photos: replace and restore
2. Under Photos, find the cover (hero banner). Tap **Replace** and choose a landscape JPEG under 1.5 MB.
   Expected: the new photo appears in the preview straight away, with no "Save" needed. The label shows it is changed.
3. Repeat step 2 for one room photo (Cozy Den) and one amenity photo (Pool).
   Expected: each shows its new photo, and the page does not need a reload to show it.
4. Choose a large photo over 1.5 MB, for the Vista room.
   Expected: it is shrunk automatically and saved. If it still cannot fit, you see a clear size message and the old photo stays.
5. Try to upload the SVG or text file for the Hideout room.
   Expected: it is refused with a message that only JPEG, PNG or WebP photos are allowed. The old photo stays.
6. Tap **Use original** on the cover, the Cozy Den room and the Pool amenity.
   Expected: each returns to its original photo at once.

## Text: rooms and amenities
7. In "Photos & Text", open River Loft. Change its name, subtitle, tagline and capacity to test values such as "River Loft TEST", "Test subtitle", "Test tagline", "6".
   Expected: the fields accept the text. Nothing is public until step 9.
8. Open the Kitchen amenity. Change its title, tag and description to test values.
   Expected: the fields accept the text.
9. Tap **Save & Publish to Website**.
   Expected: a "Saved" confirmation shows. The text is now live.

## Packages: the six new fields
10. Open one package (for example Day Tour). Change the time label, guest label, minimum guests, extra-guest fee per head, extended-hour rate and gas fee to test values, such as 9 hours, 10 guests, 2, 150, 300 and 100.
    Expected: all six fields accept the values.
11. Tap **Save & Publish to Website**.
    Expected: "Saved" shows, and the Day Tour page shows the new time label and guest label.

## Mattress prices
12. Next to the room upgrade fee, set "Extra Single Mattress (PHP/night)" to 200 and "Extra Double Mattress (PHP/night)" to 250.
13. Tap **Save & Publish to Website**.
    Expected: "Saved" shows.

## Public site
14. Open the public website on the phone (not signed in). Check the cover, the four rooms and the six amenities.
    Expected: the new photos and the test text show. The Cozy Den photo is back to the original (step 6).
15. Open the booking form. Pick a room with mattresses and look at the mattress labels.
    Expected: the labels show 200 and 250 per night.
16. On the same booking form, add two mattresses and check the on-page estimate.
    Expected: the estimate includes 200 and 250 for each mattress added.
17. Still on the booking form, submit a quote with mattresses.
    Expected: the server quote matches the estimate from step 16.
18. Open the house rules.
    Expected: the Day Tour and Night Tour extra-guest fees match the new values from step 10.
19. Open the add-ons FAQ.
    Expected: it states the current mattress prices (200 and 250) and the extra-guest fee.
20. Open the chatbot. Ask "How much is an extra mattress?" and then "How much is an extra guest?"
    Expected: the answers state 200 and 250 for mattresses and the current extra-guest fee. They do not show the old 150 and 200.

## Second device check
21. On a second phone or a different browser (not signed in), open the public site.
    Expected: the photo uploaded in step 2 shows there too. If it does not, tell the developer.

## Staff account check
22. Sign out. Sign in with a non-Admin staff account.
    Expected: the **Website Builder** tab does not appear in the menu. If you type the tab's web address, you see a "You don't have permission to do that." message and no content.

## Restore the originals (at the end)
23. Sign in as Admin. Open Website Builder.
    - Set both mattress prices back to **150** (single) and **200** (double).
    - Restore any changed text to its original wording (or tap any "Use original" option you see).
    - Tap **Use original** on every photo you replaced.
    - Restore the package fields you changed in step 10.
    - Tap **Save & Publish to Website**.
    Expected: the public site shows the original photos, text and prices again, and "Saved" shows.
24. Check the booking form and the house rules once more.
    Expected: mattress labels show 150 and 200, and the house rules show the original extra-guest fees.

## If something does not match
Note the step number, what you saw, and the phone and browser you used. Send that to the developer. Do not try to fix it on the public site.
