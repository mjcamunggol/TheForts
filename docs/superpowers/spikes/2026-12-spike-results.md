# Spike results: Workers Free CPU budget (Plan 1, Task 3)

Date: 2026-12-03/04. Throwaway Worker `theforts-spike` was deployed to the collaborator's own Cloudflare account (Workers Free, `workers.dev`), with approval. It lived outside the repo, in `E:\Claude\theForts-spikes\cpu`.

Method: each route was called 20 times, one request at a time, from Manila. CPU time per invocation comes from `wrangler tail --format json` (`cpuTime`, in ms). Percentiles are nearest-rank.

## PBKDF2-SHA256 (16-byte salt, 32-byte key)

| Iterations | CPU p50 | CPU p95 | CPU max | Outcome |
|---:|---:|---:|---:|---|
| 5,000 | 1 | 2 | 3 | ok |
| **10,000** | **2–3** | **4–5** | **6** | ok (two runs) |
| 20,000 | 6 | 11 | 12 | ok |
| 40,000 | 9 | 20 | 25 | ok |
| 60,000 | 12 | 30 | 47 | ok |
| 80,000 | 19 | 42 | 50 | ok |
| 100,000 | 22 | 46 | 50 | ok |

The rule was: choose the largest N whose p95 is ≤ 6 ms, which leaves 4 ms for the rest of the login request.

**Chosen: `PBKDF2_ITERATIONS = 10000`.** This is the same value as the provisional default, so no stored hash changes. The value is now validated (an integer from 1 to 100000) in `functions/lib/crypto.js`.

Every run had outcome `ok`, even above 10 ms, so the Free limit is not enforced hard on each request. We do not rely on that.

### Change-password (two derivations in one request)

| Iterations | CPU p50 | CPU p95 | CPU max |
|---:|---:|---:|---:|
| 10,000 | 5 | 9 | 9 |
| 20,000 | 8 | 13 | 21 |
| 40,000 | 23 | 49 | 51 |
| 50,000 | 25 | 51 | 56 |

At 10,000 iterations change-password uses about 9 ms at p95, which is close to the limit. Do not raise the iteration count without re-measuring this endpoint.

## Server-built QR PNG (Plan 4 input)

| Route | What it does | CPU p50 | CPU p95 | CPU max |
|---|---|---:|---:|---:|
| `/qrmatrix` | `qrcode-generator` matrix only (no PNG) | 8 | 16 | 22 |
| `/qr` | matrix plus a 1-bit PNG, simple CRC | 13–20 | 32–50 | 56–65 |
| `/qr2` | matrix plus PNG, table CRC and row copy | 11 | 30 | 31 |

**Verdict: NO-GO for rendering QR PNGs on the server on Workers Free.**

The QR encoder alone, without any PNG work, uses about 8 ms at p50, mostly on mask selection. An optimised PNG writer still reaches about 30 ms at p95.

Options for Plan 4, cheapest first:
1. Render the QR in the browser on the booking confirmation and tracker pages. This uses no server CPU.
2. Emails carry the 12-character manual gatepass code in large type, plus a link to the tracker page that shows the QR. There is no QR image in the email.
3. If a QR image in the email is required, use an encoder with a fixed mask, which skips the 8-mask evaluation. Generate the image once per booking, then cache it in D1. Re-measure before adopting this.

## Email deliverability (Brevo)

**Not run.** The owner was unavailable and the collaborator chose to skip it. Brevo versus the Gmail API fallback (§12) is still open. It must be settled with the owner before Plan 2's email outbox ships.

## Cleanup

- The spike Worker is to be deleted after these results, with approval.
- Deploying registered the free `workers.dev` subdomain `theforts-spike` on the collaborator's account. Wrangler chose this name automatically. It costs nothing and can be renamed under Workers & Pages → Subdomain.

## Plan 2 preview CPU (Task 15 step 6)

Date: 2026-12-04. Preview deployment `b94af733` (branch `v2-backend` @ `d136bb7`) on the resort account, backed by D1 `theforts-db-preview`. Method: `wrangler pages deployment tail --format json` while sending 20 bootstrap GETs, 20 quote POSTs and two runs of `scripts/smoke-booking.mjs` from Manila. CPU in ms, nearest-rank percentiles. Every outcome was `ok`.

| Route | n | CPU p50 | CPU p95 | CPU max |
|---|---:|---:|---:|---:|
| `GET /api/public/bootstrap` | 22 | 2 | 7 | 10 |
| `POST /api/public/quote` | 22 | 5 | 12 | 15 |
| `GET /api/public/track` | 2 | 2 | 3 | 3 |
| `POST /api/public/bookings` (201 created) | 2 | 7 | 11 | 11 |
| `POST /api/public/bookings` (409 slot taken) | 2 | 3 | 5 | 5 |

The highest quote values came from the first requests of the run, when the isolate was still warming up (11, 10, 9 ms); later quotes were mostly 2–6 ms, with one 15 ms outlier. Booking create is capped by its own rate limit (5 per IP per hour), so only two successful creates were measured; both were the first create in their run.

**Verdict: create's p95 is 11 ms, above the 10 ms rule in the plan.** The sample is too small to separate warm-up from steady state. As in the Plan 1 spike, Cloudflare did not reject any request (all `ok`). Stop and decide before Plan 3 (see the Plan 2 follow-ups).

The cron Worker run was not measured in this pass (it runs on the hour; measure with `wrangler tail theforts-cron-preview --env preview`).

## Plan 3 preview staff smoke and CPU (Task 15 step 4–5)

Date: 2026-12-04. Preview deployment `4505463f` (branch `v2-backend` @ `3c36e2d`), D1 `theforts-db-preview`, email through the Gmail API (Task 17). Method: `node scripts/smoke-staff.mjs` run once by the owner (admin login with the emailed 2FA code), while `wrangler pages deployment tail --format json` recorded events. All 16 checks passed: manual create plus idempotent retry, detail, guest receipt upload, staff receipt view (same bytes, `nosniff`), waiver, deposit plus idempotent retry, confirm, notes edit, activity, cancel, dead-email list, logout. All 8 outbox emails for the booking (guest and owner: received, payment, confirmed, cancelled) were `SENT` through Gmail, and the 2FA email arrived.

The tail captured 13 of the 16 requests (confirm, cancel, the dead-email list and logout were not captured). CPU in ms, one sample each:

| Route | CPU | Wall |
|---|---:|---:|
| `POST /api/auth/login` (PBKDF2 + 2FA email) | 23 | 1194 |
| `POST /api/auth/verify-2fa` | 12 | 80 |
| `POST /api/bookings` (create, sends 2 emails in waitUntil) | 26 | 2240 |
| `POST /api/bookings` (idempotent replay) | 3 | 219 |
| `GET /api/bookings/:ref` | 3–4 | 240–273 |
| `POST /api/public/track/receipt` | 4 | 355 |
| `GET /api/bookings/:ref/receipts/:id` | 2 | 187 |
| `POST /api/public/track/waiver` | 2 | 221 |
| `POST /api/bookings/:ref/payments` (record, sends 2 emails) | 8 | 1771 |
| `POST /api/bookings/:ref/payments` (replay) | 3 | 312 |
| `PATCH /api/bookings/:ref` | 4 | 246 |
| `GET /api/bookings/:ref/activity` | 3 | 222 |

**Verdict:** every outcome was `ok`, and reads and plain writes are 2–4 ms. Three requests went over the 10 ms rule:
- login at 23 ms, which is password hashing, known from the Plan 1 spike;
- verify-2fa at 12 ms;
- the first manual create at 26 ms. It was the first Gmail send in that isolate (token fetch plus MIME/base64 work in `waitUntil`), and the payment that sent 2 emails afterwards used 8 ms.

The sample is one run, so warm-up can't be separated from steady state. Reported to the owner, not changed. Re-measure after more traffic, and consider moving email sending to the cron run if create stays over 10 ms.
