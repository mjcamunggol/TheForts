# Booking one-step Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Merge booking steps 1 (Schedule & Dates) and 2 (Occasion & Guests) into one step, in the order the owner approved.

**Architecture:** Layout only, inside `src/App.jsx`. The wizard goes from 3 to 2 values (`wizardStep` 1 | 2). No state, pricing or API changes.

**Tech Stack:** React 19, Tailwind, Vite.

**Spec:** docs/superpowers/specs/2026-12-07-booking-one-step-design.md

## Global Constraints
- Keep every existing class, colour and card style ("STRICTLY PRESERVE THE CURRENT DESIGN"); only order and grouping change.
- Must work on iPhone and Android widths (375px).
- Do not touch the chatbot files.

## Review Focus
- Picking Event after Resort (and back) keeps the dates normalised (`handleSwitchBookingType` unchanged) and the pills follow the type.
- A partly booked date tapped before a schedule is chosen still switches to a free schedule.
- Promo card claim lands on step 2; room and package cards land on step 1 with the visit already set to Resort.
- Hold button stays disabled until step 2 with a stay, an occasion and an available price.
- The step pills: tapping "2" before step 1 is done shows step 2 with its own not-ready labels, as today.

---

### Task 1: One step for visit, schedule, guests and dates

**Files:**
- Modify: `src/App.jsx` (progress pills ~1050–1110; step 2 block ~1116–1283; step 1 block ~1285–1499; step 3 block and its Back button; `readyToHold`; promo claim `setWizardStep(3)`; "Finish Steps 1–3 First")

- [ ] **Step 1: Restructure step 1** in the spec's order: visit heading + cards; when `occasionChosen`, the schedule pills (resort) or event-type pills (events), then the guest counter; then the calendar card; then the not-free warning without its button; then the Continue button (`disabled={!(stayPicked && occasionChosen)}`, labels "Choose Your Visit" / "Pick a Date & Schedule" / "Continue to Room & Extras", goes to step 2).
- [ ] **Step 2: Renumber** old step 3 to `wizardStep === 2`; its Back goes to 1; `readyToHold` checks `wizardStep === 2`; promo claim goes to 2; "Finish Steps 1–2 First"; two progress pills ("1. Visit, Dates & Guests", "2. Room & Extras", `grid-cols-2`); intro copy follows the new order.
- [ ] **Step 3: Verify:** `npm test` → all pass; `npx eslint src/App.jsx` → no new errors; `npx vite build` → built. Browser at 1280px and 375px: nothing picked → calendar visible, Continue reads "Choose Your Visit"; pick Resort → pills + guests appear above the calendar; pick Overnight + a date → Continue → step 2 → Hold enabled once available; pick Event → event pills, guests min 31.
- [ ] **Step 4: Commit** `src/App.jsx`, the spec and this plan.
