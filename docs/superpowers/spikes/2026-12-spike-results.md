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
