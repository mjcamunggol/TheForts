# Website Builder smoke checklist

**Before you start:** the preview needs migration `0009` applied to `theforts-db-preview`, and the free photo storage (a KV namespace called PHOTOS) created. The developer does both after you approve. Until then, photo upload shows "Photo storage is not set up yet." If you see that message, stop here and tell the developer.

Use a phone for most of this. Keep one Admin account and one non-Admin staff account to hand. Have ready: one landscape JPEG under 1.5 MB, one large phone photo over 1.5 MB, and a second device or browser that is not signed in.

## Write down the originals first
1. Before you edit anything, write down (or take a screenshot of) these current values:
   - The Vista room: Name, Subtitle, Tagline and Capacity.
   - The Kitchen & LPG Cooking Area amenity: Title, Tag and Description.
   - The Day Tour package: Time label, Guests label, Min Pax, Excess ₱/head (150), Extra hour ₱ and Gas fee ₱.
   - The mattress prices: Extra Single Mattress (150) and Extra Double Mattress (200).

   Expected: you have a written or saved copy of all of these. You will need them in steps 23–25.

## Open the tab
2. Sign in as Admin. Tap the **Website Builder (Live CMS)** tab in the portal menu.
   Expected: the page heading reads "Live Website Content & Rate Builder". You see the sections "Top Announcement Bar & Upgrade Rate", "Photos & Text" and "Packages, Rates & Guest Capacities".

## Photos: replace
3. In "Photos & Text", find the **Cover photo** card. Tap **Replace photo** and choose a landscape JPEG under 1.5 MB.
   Expected: a "Photo updated on the website." message shows, and the card shows the new photo. No Save is needed for photos.
4. On the **THE VISTA** card (room names are shown in capitals), tap **Replace photo** and choose the large phone photo over 1.5 MB.
   Expected: it is shrunk automatically and the "Photo updated on the website." message shows. If the photo still cannot fit, you see "This photo is still too large after shrinking. Please choose a smaller one." and the old photo stays.
5. On the **Swimming Pool Area** card, tap **Replace photo** and try a non-image file.
   Expected: the file picker only offers images, so you cannot pick a text file. If you pick a file that is not a usable picture, you see "This photo can't be opened here. Please choose a JPEG or PNG." and the old photo stays.

## Text: room and amenity
6. On the **THE VISTA** card, change Name, Subtitle, Tagline and Capacity to test values, such as "THE VISTA TEST", "Test subtitle", "Test tagline" and "6". The cards are always open, so you do not need to open anything.
   Expected: the fields accept the text.
7. On the **Kitchen & LPG Cooking Area** card, change Title, Tag and Description to test values.
   Expected: the fields accept the text.
8. Tap **Save & Publish to Website**.
   Expected: "Website Builder changes saved and live on the website!" shows.

## Packages: the six fields
9. In "Packages, Rates & Guest Capacities", find **Day Tour Package (Exclusive)**. Change these to test values:
   - Time label: "9 Hrs TEST"
   - Guests label: "10 guests TEST"
   - Min Pax: 2
   - Excess ₱/head: 160 (must differ from the original 150)
   - Extra hour ₱: 300
   - Gas fee ₱: 100

   Expected: all six fields accept the values. Note: Event packages hide the rate and fee inputs, so only the packages without that restriction show them. Night Tour stays at its original 200, because only Day Tour is edited here.
10. Tap **Save & Publish to Website**.
    Expected: "Website Builder changes saved and live on the website!" shows.

## Mattress prices
11. In "Top Announcement Bar & Upgrade Rate", set **Extra Single Mattress (PHP/night)** to 175 and **Extra Double Mattress (PHP/night)** to 225.
    Expected: both fields show the new values.
12. Tap **Save & Publish to Website**.
    Expected: "Website Builder changes saved and live on the website!" shows.

## Public site, before restoring anything
13. Open the public website on the phone, signed out. Look at the cover, the room cards and the amenity cards.
    Expected: the new cover photo shows, and the new Vista photo shows (if step 4 succeeded). The Kitchen and Vista text shows the test values.
14. On a second phone or browser that is not signed in, open the public site.
    Expected: the new cover photo from step 3 shows there too. If you still see the old photo, wait a minute and reload before telling the developer (the new photo can take about a minute to show on another device).
15. Open the booking form, pick **22-Hour Overnight**, and go to step "3. Room & Extras" ("Optional Extras (Kitchen LPG, Extra Mattresses, Extended Hours)"). Mattress options only appear for overnight packages.
    Expected: the mattress labels show 175 and 225.
    Then pick **Day Tour** and open the house rules. Expected: the house rules show Day Tour extra-guest fee of 160 per head, and Night Tour extra-guest fee still at 200.
16. On the booking form with **Day Tour** picked, add an extra hour and a gas fee add-on.
    Expected: the on-page estimate changes when you pick these, showing the new extra hour (300) and gas fee (100). Note: the house rules, FAQs and chatbot take their extra-hour (₱500) and LPG (₱400) prices from the 22-Hour Overnight package, so editing only Day Tour leaves them unchanged. That is expected, not a failure. The Kitchen amenity's "+₱400/night" (Tag and Description) also follows the 22-Hour Overnight gas fee, and each package's "Upgradeable at +₱1,000/tier" line follows the room upgrade fee (needs migration 0011). In the portal these fields show {gasFee} and {upgradeRate}; leave those as they are unless you want fixed text.
17. On the booking form with **22-Hour Overnight** picked, add two mattresses and look at the price shown in the estimate.
    Expected: the estimate includes 175 and 225 per mattress. Do NOT submit the booking. Submitting creates a real reservation hold. Compare the estimate with the server quote only if the form shows one without submitting.
18. Open the add-ons FAQ.
    Expected: it states the mattress prices 175 and 225.
19. Open the chatbot. Ask "How much is an extra mattress?" and then "How much is an extra guest on Day Tour?"
    Expected: the answers state 175 and 225 for mattresses and 160 for the Day Tour extra guest. They do not show the old 150, 200 or 150-per-head figures. Without a Gemini key the chatbot gives built-in answers, and the second question may get the general package list instead; that answer shows no extra-guest fee, which is fine as long as no old figure appears.

## Staff account check
20. Sign out. Sign in with a non-Admin staff account.
    Expected: the **Website Builder (Live CMS)** tab does not appear in the portal menu.
21. Sign out of the staff account and sign in as Admin again for the restore steps.

## Restore the originals
22. In "Photos & Text", tap **Use original** on the cover photo and the THE VISTA card. Tap it on any other photo you replaced; the Swimming Pool Area card shows it only if step 5 changed that photo.
    Expected: "Original photo restored." shows for each, and the card shows the original photo.
23. Type your written originals from step 1 back into the Vista room fields (Name, Subtitle, Tagline, Capacity) and the Kitchen amenity fields (Title, Tag, Description). There is no reset button for text.
    Expected: the fields show the original wording again.
24. In the Day Tour package, type back the original values from step 1 (Time label, Guests label, Min Pax, Excess ₱/head 150, Extra hour ₱, Gas fee ₱).
    Expected: the fields show the original values.
25. Type the mattress prices back: Extra Single Mattress 150 and Extra Double Mattress 200.
    Expected: both fields show 150 and 200.
26. Tap **Save & Publish to Website**.
    Expected: "Website Builder changes saved and live on the website!" shows.
27. Check the public site and the booking form once more.
    Expected: the original photos, room and amenity text, mattress labels (150 and 200), and Day Tour extra-guest fee (150) all show again.

## If something does not match
Note the step number, what you saw, and the phone and browser you used. Send that to the developer. Do not try to fix it on the public site.
