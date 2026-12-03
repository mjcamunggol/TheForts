# The Forts v2 Backend — Plan 1: Foundation, Auth & Free-Tier Spikes — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a tested backend foundation on the `v2-backend` branch:
- the full D1 schema;
- the error format and CSRF middleware;
- password hashing and server-side sessions;
- one login with Admin email 2FA and recovery codes;
- the users, roles, permissions and activity-log APIs;
- a script to create the first Admin;
- spikes that settle the free-plan CPU budget and email deliverability.

**Architecture:**
- Cloudflare Pages Functions, keeping v2's file-per-endpoint layout under `functions/api/`.
- One `functions/api/_middleware.js` for JSON errors, CSRF and session loading.
- Business logic lives in plain ESM modules under `functions/lib/`.
- Tests run on Node 26's built-in test runner, against a small D1 stand-in built on `node:sqlite`, plus one smoke test through `wrangler pages dev`.

**Tech Stack:**
- JavaScript (ESM), Cloudflare Pages Functions, D1 (SQLite), WebCrypto.
- Tests: Node 26 (`node --test`, `node:sqlite`).
- `wrangler` (dev dependency only).
- Brevo HTTP API (2FA email).

**Spec:** `E:\Claude\theForts-audit\2026-12-03-theforts-v2-backend-design.md`. Executors read the spec. Sections are cited as §n.

**Plan series:**
- **This is Plan 1 of 7.**
- **Later plans:** 2 Booking core (packages, pricing, time blocks, public booking, expiry cron, email outbox, promos), 3 Booking management & payments, 4 Gatepass, 5 Frontend integration, 6 Analytics/expenses/exports, 7 Migration & cutover.
- **When they get written:** after Task 3's spike report, because the CPU budget can change their designs.

## Global Constraints

- **Free plans only.** Cloudflare Workers/Pages Free, D1 Free, Brevo free. Do not create anything that requires a payment method. (§3)
- **Never push to `main`.** All commits go to branch `v2-backend`. Do not push the branch in this plan at all; pushing is decided in Plan 2 with the owner.
- **No new runtime dependencies in this plan.** `wrangler` is a devDependency. Use WebCrypto only (no bcrypt/argon libraries).
- **Per-invocation limits:** 10 ms CPU, 50 D1 queries and 50 subrequests on Free. No endpoint in this plan may use more than 10 D1 queries.
- **Cookies:**
  - session cookie `__Host-forts_session`
  - 2FA challenge cookie `__Host-forts_2fa`
  - both `HttpOnly; Secure; SameSite=Strict; Path=/`
- **Session lifetime:** 12 hours absolute. (§9)
- **2FA code:** 6 digits, valid 10 minutes, at most 5 attempts, single-use, stored as a SHA-256 hash.
- **2FA recipient:** `env.ADMIN_2FA_EMAIL` for users whose role `is_system = 1`, otherwise `users.email`.
- **Lockout:** 5 failed logins per (username, IP) within 15 min → that pair locked 15 min. 30 failures per IP within 15 min → that IP locked. (§9 as amended)
- **Usernames:** stored lowercase and trimmed, must match `^[a-z0-9._]{3,32}$`, unique.
- **Passwords:** at least 10 characters, and must not contain the username (case-insensitive).
- **PBKDF2-SHA256:** 16-byte salt. The iteration count comes from `env.PBKDF2_ITERATIONS` (value set by Task 3) and is stored per user.
- **CSRF:** every POST/PUT/PATCH/DELETE under `/api/` (except `/api/webhooks/`) needs an `Origin` header equal to the request URL's origin AND the header `X-Forts-Request: 1`. Otherwise → 403 `CSRF_FAILED`.
- **Error shape:** `{ "error": { "code": "...", "message": "...", "details": {} } }`, with status 400/401/403/404/409/422/429/500/503. (§10)
- **Timestamps** are UTC ISO-8601 strings (`new Date().toISOString()`).
- **Roles:** only the role `Admin` (`is_system = 1`, `requires_2fa = 1`) is seeded. No other roles are seeded. Role names are chosen by the owner. (§9 owner decision)
- **Logging:** every create/update/delete of a user, role or permission set, and every login-related security event, writes `activity_log` / `auth_events` in the same `db.batch()` as the change.

## Review Focus

1. **Username variants** (`" Owner "`, `"OWNER"`) must resolve to the same account at login, and must be rejected as duplicates at creation. → Task 6, Task 11.
2. **Brevo failing while sending an Admin 2FA code** (non-2xx or network error) → login answers 503 `EMAIL_FAILED`, no session exists, and the recovery-code path still completes the login. → Task 10.
3. **A live session whose user was deactivated, or whose role was switched to require 2FA after login** → the very next request is 401. → Task 8.
4. **Two requests that would each remove a different "last" active Admin, run back to back** → the second is refused with 409 `LAST_ADMIN`, so at least one active Admin always remains. → Task 11.
5. **A malformed or non-JSON request body**, or an over-long field (username of 500 chars) → 400 `BAD_REQUEST` / 422 `VALIDATION`, never 500. → Task 5, Task 10.

---

### Task 1: Durable workspace, branch, test harness

**Files:**
- Create: `E:\Claude\theForts\` (fresh clone; the scratchpad clone is not durable)
- Modify: `package.json` (scripts, devDependencies)
- Modify: `.gitignore` (already lists `node_modules`, no change; just stop tracking it)
- Create: `test/helpers/d1.js`
- Create: `test/helpers/d1.test.js`
- Create: `docs/superpowers/specs/2026-12-03-theforts-v2-backend-design.md` (copy of the spec)
- Create: `docs/superpowers/plans/2026-12-03-plan-1-foundation-auth.md` (copy of this plan)
- Create: `docs/superpowers/audit/2026-12-03-repository-audit.md` (copy)

**Interfaces:**
- Produces:
  - `createTestDb({ migrations = true } = {}) -> D1Like`
  - `D1Like` behaves like the D1 binding:
    - `prepare(sql) -> Stmt`
    - `Stmt.bind(...values) -> Stmt`
    - `Stmt.first(column?) -> Promise<row|value|null>`
    - `Stmt.all() -> Promise<{ results: row[], meta: { changes } }>`
    - `Stmt.run() -> Promise<{ meta: { changes, last_row_id } }>`
    - `batch(stmts) -> Promise<result[]>`, atomic: it runs in `BEGIN`/`COMMIT`, and on any error it rolls back and rethrows
    - `exec(sql) -> Promise<void>`
  - When `migrations` is true it applies every `db/migrations/*.sql` in filename order.

- [ ] **Step 1: Clone and branch**

Run:
```
git clone https://github.com/ptmjfortin-creator/theForts.git E:/Claude/theForts
cd E:/Claude/theForts && git checkout -b v2-backend
```
Expected: `Switched to a new branch 'v2-backend'`.

- [ ] **Step 2: Stop tracking `node_modules`, add wrangler, add test script**

Run: `git rm -r --cached node_modules -q && npm install && npm install -D wrangler@4`.

In `package.json` scripts add:
- `"test": "node --test \"test/**/*.test.js\""`
- `"build:functions": "wrangler pages functions build --outdir .wrangler/fn-check"`

Expected: `npm ls wrangler` prints a 4.x version.

- [ ] **Step 3: Copy the spec, audit and this plan into `docs/superpowers/` (paths above)**

- [ ] **Step 4: Write the failing test `test/helpers/d1.test.js`**

```js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createTestDb } from './d1.js';

test('batch is atomic: a failing statement rolls back earlier ones', async () => {
  const db = createTestDb({ migrations: false });
  await db.exec('CREATE TABLE t (id INTEGER PRIMARY KEY, v TEXT UNIQUE)');
  await assert.rejects(db.batch([
    db.prepare('INSERT INTO t (v) VALUES (?)').bind('a'),
    db.prepare('INSERT INTO t (v) VALUES (?)').bind('a'),
  ]));
  assert.equal(await db.prepare('SELECT COUNT(*) AS n FROM t').first('n'), 0);
});

test('run() reports changes and last_row_id; all() returns results', async () => {
  const db = createTestDb({ migrations: false });
  await db.exec('CREATE TABLE t (id INTEGER PRIMARY KEY, v TEXT)');
  const r = await db.prepare('INSERT INTO t (v) VALUES (?)').bind('x').run();
  assert.equal(r.meta.changes, 1);
  assert.equal(r.meta.last_row_id, 1);
  const { results } = await db.prepare('SELECT v FROM t').all();
  assert.deepEqual(results, [{ v: 'x' }]);
  assert.equal(await db.prepare('SELECT v FROM t WHERE id = ?').bind(99).first(), null);
});
```

- [ ] **Step 5: Run it. Expected: FAIL, "Cannot find module './d1.js'"**

Run: `node --test test/helpers/d1.test.js`

- [ ] **Step 6: Implement `createTestDb` in `test/helpers/d1.js`**

- Use `node:sqlite` `DatabaseSync(':memory:')`.
- Run `PRAGMA foreign_keys = ON`.
- Rows are returned as plain objects (spread `{...row}` so `deepEqual` works).

- [ ] **Step 7: Run `npm test`. Expected: 2 passing**

- [ ] **Step 8: Commit**

```
git add -A && git commit -m "chore: v2-backend branch setup, untrack node_modules, D1 test harness"
```

---

### Task 2: Make the v2 Functions bundle build again

v2 imports `sendTelegramOwnerAlert` from `functions/lib/telegramService.js`, but that file is a copy of `emailService.js`, so the bundle fails (audit B1). Per §13.6 Telegram becomes notify-only, and per §10 the PayMongo webhook is deleted.

**Files:**
- Modify (replace whole file): `functions/lib/telegramService.js`
- Delete: `functions/api/webhooks/paymongo.js`, `functions/api/webhooks/telegram.js`
- Modify: `functions/api/bookings/create.js:209-242` (remove the PayMongo block; keep `paymongoCheckoutUrl: null` in the response so the v2 UI is unchanged)
- Test: `test/unit/telegram.test.js`

**Interfaces:**
- Produces: `sendTelegramOwnerAlert(env, booking, title) -> Promise<void>`
  - Resolves silently when `env.TELEGRAM_BOT_TOKEN` or `env.TELEGRAM_CHAT_ID` is missing.
  - Otherwise POSTs `https://api.telegram.org/bot<TOKEN>/sendMessage` with `{ chat_id, text, disable_web_page_preview: true }`.
  - `text` contains the title, `booking.booking_id`, `booking.guest_name`, `booking.package_name` and `booking.check_in_date`.
  - **No inline keyboard.** Never throws: errors are swallowed and logged with `console.error`.

- [ ] **Step 1: Failing test `test/unit/telegram.test.js`**

```js
test('no-ops without Telegram secrets', async () => {
  let called = false; globalThis.fetch = async () => { called = true; };
  await sendTelegramOwnerAlert({}, { booking_id: 'FORTS-1' }, 'T');
  assert.equal(called, false);
});
test('sends notify-only message without buttons', async () => {
  let body; globalThis.fetch = async (_u, init) => { body = JSON.parse(init.body); return new Response('{}'); };
  await sendTelegramOwnerAlert({ TELEGRAM_BOT_TOKEN: 'x', TELEGRAM_CHAT_ID: '9' },
    { booking_id: 'FORTS-123456', guest_name: 'Juan', package_name: 'Day Tour', check_in_date: '2026-12-20' }, 'NEW');
  assert.equal(body.chat_id, '9');
  assert.match(body.text, /FORTS-123456/);
  assert.equal(body.reply_markup, undefined);
});
test('swallows network errors', async () => {
  globalThis.fetch = async () => { throw new Error('down'); };
  await sendTelegramOwnerAlert({ TELEGRAM_BOT_TOKEN: 'x', TELEGRAM_CHAT_ID: '9' }, { booking_id: 'F' }, 'T');
});
```

- [ ] **Step 2: Run `node --test test/unit/telegram.test.js`. Expected: FAIL (export missing)**

- [ ] **Step 3: Replace `telegramService.js` with the notify-only implementation; delete the two webhook files; remove the PayMongo block in `create.js`**

- [ ] **Step 4: Run `npm test`. Expected: all pass**

- [ ] **Step 5: Run `npm run build:functions`. Expected: exit 0 and "Compiled Worker successfully"**

- [ ] **Step 6: Commit** `git commit -am "fix: notify-only Telegram service so Functions bundle builds; drop PayMongo/Telegram webhooks"` (include the deletions with `git add -A`).

---

### Task 3: Spikes: Free-plan CPU budget and email deliverability (GATE)

Both spikes need the owner. Do this task with the owner present.
- The owner runs `npx wrangler login` in their own terminal. Credentials never pass through chat.
- Deploying a throwaway Worker named `theforts-spike` to `workers.dev` is a free, deletable change to their Cloudflare account. **Ask the owner for an explicit yes before deploying it.**
- The Brevo account and API key belong to the owner. They paste the key into `wrangler secret put` themselves.

**Files (outside the repo, not committed):**
- `E:\Claude\theForts-spikes\cpu\wrangler.toml`
- `E:\Claude\theForts-spikes\cpu\worker.js`

**Files (committed):**
- `docs/superpowers/spikes/2026-12-spike-results.md`

**Interfaces:**
- Produces:
  - The value of `PBKDF2_ITERATIONS`, recorded in the results doc and used as the default in Task 6.
  - A go/no-go for server-built QR PNGs (Plan 4).
  - A go/no-go for Brevo, or a switch to the Gmail API fallback (Plan 2).

- [ ] **Step 1: Write the spike worker `worker.js`**

It has three routes:
- `GET /hash?iter=N`: PBKDF2-SHA256, 16-byte salt, 32-byte output; returns elapsed ms.
- `GET /qr?text=K7QM-3XRP-9DTA`: build a QR matrix with a minimal pure-JS encoder (copy `qrcode-generator`'s MIT core in, or `npm i qrcode-generator` in the spike folder only), deflate a 1-bit PNG with `CompressionStream('deflate')`, return `image/png`.
- `GET /noop`

`wrangler.toml`:
- `name = "theforts-spike"`
- `main = "worker.js"`
- `compatibility_date = "2026-11-01"`
- `[observability] enabled = true`

- [ ] **Step 2: Owner says yes. Run `npx wrangler deploy` in the spike folder. Expected: a `https://theforts-spike.<account>.workers.dev` URL**

- [ ] **Step 3: Measure**

For each N in 5000, 10000, 20000, 40000, 100000, call `/hash?iter=N` 20 times and read the CPU time per invocation in Cloudflare dashboard → Workers → theforts-spike → Observability (`$workers.cpuTimeMs`). Call `/qr` 20 times the same way.

Record the p50/p95 CPU and any `exceededCpu` / Error 1102 outcomes.

**Pick `PBKDF2_ITERATIONS`** = the largest N whose p95 CPU is ≤ 6 ms. That leaves 4 ms for the rest of the login request. If no N ≥ 5000 fits, stop and report to the owner (§9: never lowered silently).

- [ ] **Step 4: Email deliverability**

The owner:
- creates or uses a Brevo free account;
- verifies the owner Gmail as a sender;
- runs `npx wrangler secret put BREVO_API_KEY` against the spike worker.

Add route `POST /mail {to}` to the spike, sending one booking-style HTML email through `https://api.brevo.com/v3/smtp/email` with sender = the owner Gmail and replyTo = the owner Gmail. Send to one Gmail, one Yahoo and one Outlook inbox the owner controls.

Record for each inbox: Inbox or Spam, and the visible From address (§12 expects a Brevo-rewritten address).

- [ ] **Step 5: Write `docs/superpowers/spikes/2026-12-spike-results.md`**

It contains:
- the table of N against p50/p95 CPU;
- the chosen `PBKDF2_ITERATIONS`;
- QR p95 CPU and a go/no-go;
- the email table;
- the recommendation: Brevo, or the Gmail API fallback (§12).

Commit: `git add docs/superpowers/spikes && git commit -m "docs: free-tier CPU and email spike results"`.

- [ ] **Step 6: Delete the spike worker**

The owner says yes, then run `npx wrangler delete theforts-spike`. Expected: "Successfully deleted".

- [ ] **Step 7: GATE**

Report the results doc to the owner. Continue to Task 4 only after the owner acknowledges `PBKDF2_ITERATIONS`.

---

### Task 4: D1 schema migration

**Files:**
- Create: `db/migrations/0001_init.sql`
- Delete: `db/schema.sql` (v2's schema, superseded)
- Modify: `wrangler.toml`
  - add `migrations_dir = "db/migrations"` under the `[[d1_databases]]` block
  - add `preview_database_id = "REPLACE_IN_PLAN_2"`
- Delete: `wrangler.cron.toml` (the cron Worker gets its own config in Plan 2)
- Test: `test/unit/schema.test.js`

**Interfaces:**
- Produces: every table and index in §7.1–§7.6 with exactly the column names listed there. Additions:
  - from the review: `bookings.promo_type`, `bookings.promo_value`, `bookings.gatepass_enc`, `bookings.completed_at`, `bookings.completed_by_user_id`, `payments.idempotency_key`, table `rate_limits`;
  - plus `recovery_codes(id INTEGER PK, user_id INTEGER NOT NULL REFERENCES users(id), code_hash TEXT NOT NULL UNIQUE, used_at TEXT)`.
- The migration ends with the single seed row:
  `INSERT INTO roles (name, is_system, requires_2fa, created_at, updated_at) VALUES ('Admin', 1, 1, strftime('%Y-%m-%dT%H:%M:%fZ','now'), strftime('%Y-%m-%dT%H:%M:%fZ','now'));`
- Constraints later plans rely on (names fixed here):
  - `booking_slots` PRIMARY KEY (`slot_date`, `block`), with `block` CHECK IN ('AM','PM','NT')
  - `promo_codes` CHECK (`max_uses IS NULL OR current_uses <= max_uses`)
  - `CREATE UNIQUE INDEX ux_admission_active ON gatepass_admissions(booking_id) WHERE action = 'ACCEPTED' AND reversed_at IS NULL`
  - `email_outbox.dedupe_key` UNIQUE
  - `bookings.reference` UNIQUE
  - `bookings.gatepass_hash` UNIQUE
  - `bookings.idempotency_key` UNIQUE
  - `users.username` UNIQUE COLLATE NOCASE
  - `roles.name` UNIQUE COLLATE NOCASE
  - status/payment_status/source CHECK lists exactly as in §7.3

- [ ] **Step 1: Failing test `test/unit/schema.test.js`**

```js
test('only the Admin role is seeded', async () => {
  const db = createTestDb();
  const { results } = await db.prepare('SELECT name, is_system, requires_2fa FROM roles').all();
  assert.deepEqual(results, [{ name: 'Admin', is_system: 1, requires_2fa: 1 }]);
});
test('booking_slots rejects a second claim on the same date+block', async () => { /* insert two bookings (minimal valid rows), claim ('2026-12-20','PM') twice in one batch -> rejects; count 0 */ });
test('promo current_uses cannot exceed max_uses', async () => { /* insert promo max_uses=1,current_uses=1; UPDATE +1 rejects */ });
test('only one active ACCEPTED admission per booking; reversed one frees the slot', async () => { /* insert ACCEPTED, second ACCEPTED rejects; set reversed_at on first, second ACCEPTED succeeds */ });
test('email_outbox dedupe_key is unique (INSERT OR IGNORE changes=0)', async () => { /* ... */ });
test('usernames are unique case-insensitively', async () => { /* insert 'owner' then 'OWNER' rejects */ });
test('bookings.status rejects values outside PENDING/CONFIRMED/CANCELLED/EXPIRED', async () => { /* 'Booked' rejects */ });
```

Each `/* … */` test asserts with `assert.rejects` on the conflicting statement and checks the row count afterwards. The insert helper uses only the NOT NULL columns.

- [ ] **Step 2: Run `node --test test/unit/schema.test.js`. Expected: FAIL (no migrations dir)**

- [ ] **Step 3: Write `0001_init.sql`**

Tables in FK order: roles, role_permissions, users, sessions, auth_challenges, recovery_codes, auth_events, rate_limits, packages, site_config, inventory_items, promo_codes, promos_tab, bookings, booking_slots, booking_addons, booking_receipts, payments, promo_redemptions, expenses, gatepass_admissions, activity_log, email_outbox. Then the indexes from §7.6, then the Admin seed.

`site_config` and `inventory_items` keep v2's columns, plus `site_config.is_public INTEGER NOT NULL DEFAULT 0`.

- [ ] **Step 4: Run `npm test`. Expected: all pass**

- [ ] **Step 5: Run `npx wrangler d1 migrations apply theforts-db --local`. Expected: "1 migration applied" (or `✅ 0001_init.sql`)**

- [ ] **Step 6: Commit** `git add -A && git commit -m "feat(db): D1 schema migration 0001 with concurrency constraints"`

---

### Task 5: HTTP helpers and input validation

**Files:**
- Create: `functions/lib/http.js`, `functions/lib/validate.js`
- Test: `test/unit/http.test.js`, `test/unit/validate.test.js`

**Interfaces:**
- Produces (`http.js`):
  - `class ApiError extends Error { constructor(status: number, code: string, message: string, details?: object) }`
  - `json(data: any, status = 200, headers?: HeadersInit) -> Response`
  - `errorResponse(err: unknown) -> Response`: an `ApiError` maps to its status and the §10 shape. Anything else maps to 500 `INTERNAL` with message "Something went wrong", and is logged with `console.error`.
  - `readJson(request, { maxBytes = 65536 } = {}) -> Promise<object>`: throws `ApiError(400,'BAD_REQUEST','Invalid JSON body')` on a parse error or a non-object body, and `ApiError(413,'BAD_REQUEST','Body too large')` over `maxBytes`.
- Produces (`validate.js`): `v.string(value, field, { min=1, max=200, pattern? })`, `v.email(value, field)`, `v.int(value, field, { min, max })`, `v.bool(value, field)`, `v.oneOf(value, field, list)`.
  - Each returns the cleaned value: strings are trimmed; email is lowercased.
  - Otherwise throws `ApiError(422,'VALIDATION', '<field> …', { field })`.

- [ ] **Step 1: Failing tests**

```js
test('errorResponse maps ApiError to its status and shape', async () => {
  const r = errorResponse(new ApiError(409, 'SLOT_TAKEN', 'Taken', { date: 'x' }));
  assert.equal(r.status, 409);
  assert.deepEqual(await r.json(), { error: { code: 'SLOT_TAKEN', message: 'Taken', details: { date: 'x' } } });
});
test('unknown errors become 500 INTERNAL without leaking the message', async () => {
  const r = errorResponse(new Error('secret db detail'));
  assert.equal(r.status, 500);
  assert.equal((await r.json()).error.message, 'Something went wrong');
});
test('readJson rejects malformed JSON with 400', async () => {
  await assert.rejects(readJson(new Request('http://x', { method: 'POST', body: '{bad' })), (e) => e.status === 400 && e.code === 'BAD_REQUEST');
});
test('readJson rejects arrays and oversize bodies', async () => { /* body '[]' -> 400; 70 KB body -> 413 */ });
test('v.string trims and enforces max length', () => {
  assert.equal(v.string('  a  ', 'name'), 'a');
  assert.throws(() => v.string('x'.repeat(500), 'username', { max: 32 }), (e) => e.status === 422 && e.details.field === 'username');
});
test('v.email lowercases and rejects invalid', () => { /* 'A@B.co' -> 'a@b.co'; 'nope' throws 422 */ });
```

- [ ] **Step 2: Run them. Expected: FAIL (modules missing)**
- [ ] **Step 3: Implement both modules**
- [ ] **Step 4: Run `npm test`. Expected: pass**
- [ ] **Step 5: Commit** `git commit -am "feat(lib): JSON error format and input validation"` (with `git add functions/lib test/unit`)

---

### Task 6: Crypto primitives

**Files:**
- Create: `functions/lib/crypto.js`
- Test: `test/unit/crypto.test.js`

**Interfaces:**
- Produces:
  - `randomToken(bytes = 32) -> string` (base64url, no padding)
  - `sha256Hex(text: string) -> Promise<string>`
  - `timingSafeEqual(a: string, b: string) -> boolean`
  - `hashPassword(password: string, iterations: number) -> Promise<{ hash: string, salt: string, iterations: number }>`: base64 hash and salt, 16-byte salt, PBKDF2-SHA256, 32-byte key
  - `verifyPassword(password: string, rec: { password_hash, password_salt, password_iterations }) -> Promise<boolean>`
  - `sixDigitCode() -> string`: uniform 000000–999999 via `crypto.getRandomValues` with rejection sampling
  - `recoveryCode() -> string`: format `XXXX-XXXX`, Crockford base32 alphabet `0123456789ABCDEFGHJKMNPQRSTVWXYZ`
  - `DEFAULT_PBKDF2_ITERATIONS`: the number chosen in Task 3 (constant). `iterationsFrom(env) -> number` returns `Number(env.PBKDF2_ITERATIONS) || DEFAULT_PBKDF2_ITERATIONS`.

- [ ] **Step 1: Failing tests**

```js
test('hash/verify round-trip; wrong password fails; salts differ', async () => {
  const a = await hashPassword('correct horse 1', 1000);
  const b = await hashPassword('correct horse 1', 1000);
  assert.notEqual(a.salt, b.salt);
  assert.equal(await verifyPassword('correct horse 1', { password_hash: a.hash, password_salt: a.salt, password_iterations: 1000 }), true);
  assert.equal(await verifyPassword('wrong', { password_hash: a.hash, password_salt: a.salt, password_iterations: 1000 }), false);
});
test('sixDigitCode is 6 digits', () => { for (let i = 0; i < 200; i++) assert.match(sixDigitCode(), /^\d{6}$/); });
test('recoveryCode format', () => assert.match(recoveryCode(), /^[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}$/));
test('sha256Hex known vector', async () => assert.equal(await sha256Hex('abc'), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'));
test('timingSafeEqual', () => { assert.equal(timingSafeEqual('a', 'a'), true); assert.equal(timingSafeEqual('a', 'ab'), false); });
```

- [ ] **Step 2: Run. Expected: FAIL**
- [ ] **Step 3: Implement with `globalThis.crypto.subtle` only (works in Workers and Node 26)**
- [ ] **Step 4: Run `npm test`. Expected: pass**
- [ ] **Step 5: Commit** `git commit -m "feat(lib): PBKDF2 password hashing and token helpers"`

---

### Task 7: Permission catalog and activity log

**Files:**
- Create: `functions/lib/permissions.js`, `functions/lib/activity.js`
- Test: `test/unit/permissions.test.js`, `test/unit/activity.test.js`

**Interfaces:**
- Produces (`permissions.js`):
  - `PERMISSIONS: Array<{ key: string, tab: string, label: string, description: string }>`. It contains exactly the keys in §9's catalog, plus `operations.complete` and `payments.record_gate`.
  - `tab` is one of: `Reservations`, `Calendar`, `Payments`, `Promos`, `Website Builder`, `Analytics`, `Expenses`, `Arrivals & Checklists`, `Inventory & POS`, `Gatepass`, `Users & Roles`, `Settings`.
  - Descriptions are plain language, for example `payments.record_gate` → "Record cash or GCash collected at the gate (capped at the balance owed)".
  - `isKnownPermission(key) -> boolean`
  - `effectivePermissions(role: { is_system }, keys: string[]) -> string[]`: a system role gets every catalog key; otherwise the intersection of `keys` with the catalog.
  - `can(auth, key) -> boolean`, where `auth = { permissions: string[] }`
- Produces (`activity.js`):
  - `logStmt(db, { bookingId = null, entityType, entityId, action, actor = null, details = {}, ip = null }) -> D1PreparedStatement`
  - `actor` is `{ id, username } | null`. When null, `actor_label = 'system'`; otherwise `actor_label = actor.username`. `details` is stored as `JSON.stringify`.

- [ ] **Step 1: Failing tests**

```js
test('catalog has every spec key exactly once', () => {
  const expected = ['bookings.view','bookings.view_contact','bookings.view_internal_notes','bookings.create','bookings.edit','bookings.confirm','bookings.cancel','bookings.override_price','bookings.override_deposit','calendar.view','payments.view','payments.record','payments.refund','payments.void','payments.record_gate','promos.view','promos.manage','site.manage','analytics.bookings','analytics.finance','expenses.view','expenses.manage','operations.view','operations.update','operations.collectible','operations.complete','inventory.view','inventory.manage','pos.add','gatepass.validate','gatepass.accept','gatepass.reject','gatepass.reverse','gatepass.regenerate','users.manage','roles.manage','audit.view','settings.manage','exports.download'];
  assert.deepEqual(PERMISSIONS.map((p) => p.key).sort(), expected.sort());
});
test('system role gets everything; custom role is filtered to known keys', () => {
  assert.equal(effectivePermissions({ is_system: 1 }, []).length, PERMISSIONS.length);
  assert.deepEqual(effectivePermissions({ is_system: 0 }, ['gatepass.accept', 'made.up']), ['gatepass.accept']);
});
test('logStmt writes an append-only row with actor label', async () => {
  const db = createTestDb();
  await logStmt(db, { entityType: 'user', entityId: 7, action: 'USER_CREATED', actor: { id: 1, username: 'owner' }, details: { username: 'clerk1' } }).run();
  const row = await db.prepare('SELECT actor_label, details_json FROM activity_log').first();
  assert.equal(row.actor_label, 'owner');
  assert.deepEqual(JSON.parse(row.details_json), { username: 'clerk1' });
});
```

- [ ] **Step 2: Run. Expected: FAIL**
- [ ] **Step 3: Implement both modules**
- [ ] **Step 4: Run `npm test`. Expected: pass**
- [ ] **Step 5: Commit** `git commit -m "feat(lib): permission catalog and activity log"`

---

### Task 8: Sessions, rate limits and login lockout

**Files:**
- Create: `functions/lib/session.js`, `functions/lib/rateLimit.js`
- Test: `test/unit/session.test.js`, `test/unit/rateLimit.test.js`

Keep v2's `functions/lib/auth.js` for now. The old v2 endpoints still import it, and they're replaced in later plans.

**Interfaces:**
- Consumes: `randomToken`, `sha256Hex` (Task 6); `effectivePermissions` (Task 7)
- Produces (`session.js`):
  - `SESSION_COOKIE = '__Host-forts_session'`, `SESSION_HOURS = 12`
  - `cookieHeader(name, value, maxAgeSeconds) -> string`: `HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=…`
  - `readCookie(request, name) -> string | null`
  - `createSessionStmts(db, { userId, twofaVerified, ip, userAgent }) -> Promise<{ token: string, stmts: D1PreparedStatement[] }>`: `expires_at` = now + 12 h, stores `sha256Hex(token)`
  - `loadAuth(db, request) -> Promise<Auth | null>`
    - `Auth = { sessionId, user: { id, username, display_name, email, must_change_password }, role: { id, name, is_system, requires_2fa }, permissions: string[] }`
    - Returns null when there is no cookie, the session is unknown, revoked or expired, the user is inactive, or `(role.requires_2fa || role.is_system) && !session.twofa_verified`.
    - Updates `last_seen_at` at most once per 5 minutes.
  - `revokeUserSessionsStmt(db, userId) -> D1PreparedStatement`
- Produces (`rateLimit.js`):
  - `hit(db, bucket: string, windowSeconds: number, limit: number) -> Promise<{ allowed: boolean, count: number }>`: an UPSERT on `rate_limits(bucket, window_start)`, where `window_start = floor(now / window) * window`
  - `loginLocked(db, username: string, ip: string) -> Promise<boolean>`: counts `auth_events` with `event = 'LOGIN_FAIL'` in the last 15 minutes. True when the (username_tried, ip) count is ≥ 5, or the ip count is ≥ 30.

- [ ] **Step 1: Failing tests**

```js
test('session loads for active user and is null after revoke', async () => { /* seed role+user via SQL; create session; loadAuth -> user.id; run revokeUserSessionsStmt; loadAuth -> null */ });
test('deactivated user session is rejected on next request', async () => { /* create session; UPDATE users SET is_active=0; loadAuth -> null */ });
test('role switched to requires_2fa invalidates non-2FA session', async () => { /* custom role requires_2fa=0, session twofa_verified=0 -> loads; UPDATE roles SET requires_2fa=1 -> null */ });
test('expired session is rejected', async () => { /* UPDATE sessions SET expires_at to past -> null */ });
test('cookie attributes', () => assert.match(cookieHeader(SESSION_COOKIE, 't', 60), /^__Host-forts_session=t; HttpOnly; Secure; SameSite=Strict; Path=\/; Max-Age=60$/));
test('lockout per username+ip at 5 failures; other ip unaffected', async () => { /* insert 5 LOGIN_FAIL for ('owner','1.1.1.1') -> locked; ('owner','2.2.2.2') -> not locked */ });
test('ip lockout at 30 failures across usernames', async () => { /* 30 fails with varied usernames same ip -> locked for a new username */ });
test('hit() allows up to limit within a window', async () => { /* 3x hit(limit 2) -> allowed true,true,false */ });
```

The `/* … */` bodies are the setup described in each comment. Seed rows with direct SQL.

- [ ] **Step 2: Run. Expected: FAIL**
- [ ] **Step 3: Implement both modules**
- [ ] **Step 4: Run `npm test`. Expected: pass**
- [ ] **Step 5: Commit** `git commit -m "feat(lib): server-side sessions, rate limits, login lockout"`

---

### Task 9: API middleware and guards

**Files:**
- Create: `functions/api/_middleware.js`, `functions/lib/guard.js`
- Create: `test/helpers/ctx.js`
- Test: `test/api/middleware.test.js`

**Interfaces:**
- Consumes: `errorResponse`, `ApiError` (Task 5); `loadAuth` (Task 8); `can` (Task 7)
- Produces:
  - `_middleware.js` exports `onRequest = [handleErrors, checkCsrf, attachAuth]`:
    - `handleErrors` wraps `next()` and returns `errorResponse(err)` on a throw.
    - `checkCsrf` enforces the Global Constraints CSRF rule, with `/api/webhooks/` exempt.
    - `attachAuth` sets `context.data.auth = await loadAuth(env.DB, request)`. It never blocks by itself.
  - `guard.js`:
    - `requireAuth(context) -> Auth`: throws `ApiError(401,'UNAUTHENTICATED','Please log in')`. If `auth.user.must_change_password` is set and the path isn't `/api/auth/me`, `/api/auth/change-password` or `/api/auth/logout`, it throws `ApiError(403,'PASSWORD_CHANGE_REQUIRED','Please change your password')`.
    - `requirePermission(context, key) -> Auth`: `requireAuth`, then throws `ApiError(403,'FORBIDDEN','You do not have permission')` unless `can(auth, key)`.
    - `clientIp(request) -> string`: `CF-Connecting-IP` or `'0.0.0.0'`.
  - `test/helpers/ctx.js`: `makeContext({ method='GET', url='https://theforts.pages.dev/api/x', body, headers={}, cookies={}, env, params={} }) -> context`, including `data: {}`, `waitUntil: (p) => p`, and `next`. For mutating methods it adds `Origin` and `X-Forts-Request: 1` unless `headers` overrides them.

- [ ] **Step 1: Failing tests**

```js
test('POST without X-Forts-Request is 403 CSRF_FAILED', async () => { /* run onRequest chain with next returning 200; header removed -> 403 CSRF_FAILED */ });
test('POST from another Origin is 403', async () => { /* Origin https://evil.example -> 403 */ });
test('webhooks are exempt from CSRF', async () => { /* POST /api/webhooks/telegram without headers -> next() reached */ });
test('thrown ApiError becomes JSON error', async () => { /* next throws ApiError(404,'NOT_FOUND','x') -> 404 shape */ });
test('requirePermission: 401 without session, 403 without permission, passes with it', async () => { /* use createTestDb + seeded user/session */ });
test('must_change_password blocks other endpoints but not /api/auth/change-password', async () => { /* … */ });
```

- [ ] **Step 2: Run. Expected: FAIL**
- [ ] **Step 3: Implement**
- [ ] **Step 4: Run `npm test`. Expected: pass**
- [ ] **Step 5: Commit** `git commit -m "feat(api): middleware for errors, CSRF, sessions; permission guards"`

---

### Task 10: Login, Admin 2FA, recovery codes, logout, me, change password

**Files:**
- Create: `functions/lib/mailer.js`
- Create: `functions/api/auth/login.js`, `verify-2fa.js`, `recovery-code.js`, `logout.js`, `me.js`, `change-password.js`
- Create: `test/helpers/fetchStub.js`
- Test: `test/api/auth.test.js`

**Interfaces:**
- Consumes: Tasks 5–9
- Produces (`mailer.js`): `sendNow(env, { to, toName, subject, html }) -> Promise<void>`
  - POSTs to `https://api.brevo.com/v3/smtp/email` with `sender: { email: env.SENDER_EMAIL, name: env.SENDER_NAME }` and `replyTo: { email: env.SENDER_EMAIL }`.
  - Throws `ApiError(503,'EMAIL_FAILED','Could not send email')` on a non-2xx response or a network error.
  - If `env.ENVIRONMENT === 'local'` and `env.BREVO_API_KEY` is unset, it `console.log`s the message instead. That branch must not run for any other environment value.
  - (The outbox mailer for booking emails comes in Plan 2. This one is only for 2FA codes.)
- `fetchStub.js`: `stubFetch(handler) -> { calls: Array<{url, init}>, restore() }`
- Endpoint contracts:

| Endpoint | Request | Success | Failures |
|---|---|---|---|
| `POST /api/auth/login` | `{ username, password }` | Role without 2FA: 200 `{ step: 'done', user: { id, username, displayName, mustChangePassword } }` + session cookie. Role with 2FA: 200 `{ step: '2fa', sentTo: 'o***@gmail.com' }` + `__Host-forts_2fa` cookie (600 s); the challenge row has `expires_at` = now + 10 min. | 429 `LOCKED` (checked before verifying the password; still logs `LOGIN_FAIL`). 401 `INVALID_CREDENTIALS` with message "Wrong username or password" for an unknown user, wrong password or inactive user. 503 `EMAIL_FAILED` if the 2FA email fails (challenge kept so a recovery code can finish). |
| `POST /api/auth/verify-2fa` | `{ code }` + 2FA cookie | 200 `{ step: 'done', user }`, session with `twofa_verified = 1`, 2FA cookie cleared, `auth_events` `2FA_OK` | 401 `INVALID_CODE` (attempts + 1). 401 `CHALLENGE_EXPIRED` if missing, expired, consumed, or attempts ≥ 5 (a 6th attempt fails even with the correct code). |
| `POST /api/auth/recovery-code` | `{ code }` + 2FA cookie | Same as verify-2fa; marks `recovery_codes.used_at`, logs `RECOVERY_CODE_USED` | 401 `INVALID_CODE` |
| `POST /api/auth/logout` | — | 200 `{ ok: true }`, `revoked_at` set, cookie cleared with Max-Age=0 | — |
| `GET /api/auth/me` | — | 200 `{ user, role: { id, name, isSystem }, permissions: [...] }` | 401 |
| `POST /api/auth/change-password` | `{ currentPassword, newPassword }` | 200; rehash with `iterationsFrom(env)`; `must_change_password = 0`; other sessions of this user revoked, current kept; activity `PASSWORD_CHANGED` | 401 `INVALID_CREDENTIALS`, 422 `VALIDATION` (fewer than 10 characters, or contains the username) |

- Login also:
  - normalizes the username with `trim().toLowerCase()` before lookup;
  - logs every outcome in `auth_events` (`LOGIN_OK`, `LOGIN_FAIL`, `LOCKED`, `2FA_SENT`);
  - uses at most 6 D1 queries.
- The 2FA email subject is `The Forts — your login code`. The body contains the 6-digit code, "valid for 10 minutes", and "If this wasn't you, change your password."

- [ ] **Step 1: Failing tests `test/api/auth.test.js`**

Setup helper: `seedUser(db, { username, password, roleName='Admin'|custom, requires2fa, active })`, which hashes with 1000 iterations.

```js
test('non-2FA role logs in directly with case/space-variant username', async () => { /* custom role, username 'clerk1'; login ' CLERK1 ' -> step done + Set-Cookie __Host-forts_session */ });
test('wrong password -> 401 same message as unknown user', async () => { /* both messages equal 'Wrong username or password' */ });
test('Admin login sends code to ADMIN_2FA_EMAIL and returns step 2fa', async () => { /* stubFetch 201; body.to[0].email === env.ADMIN_2FA_EMAIL; no session row */ });
test('verify-2fa with right code creates verified session', async () => { /* capture code from stub html via /\b\d{6}\b/ */ });
test('6th attempt fails even with the correct code', async () => { /* 5 wrong -> then correct -> 401 CHALLENGE_EXPIRED */ });
test('Brevo failure -> 503 EMAIL_FAILED, no session; recovery code completes login', async () => { /* stub returns 500; then recovery-code with a seeded code -> step done; code marked used; reuse -> 401 */ });
test('5 failures lock the username from that IP only', async () => { /* 5 bad from 1.1.1.1 -> 6th (even correct) 429; correct from 2.2.2.2 -> ok */ });
test('malformed JSON body -> 400, overlong username -> 422/401 not 500', async () => { /* '{bad' -> 400; 'x'.repeat(500) -> 401 or 422 */ });
test('logout revokes the session', async () => { /* me -> 200, logout, me -> 401 */ });
test('change-password enforces rules and clears must_change_password', async () => { /* 'short' -> 422; contains username -> 422; valid -> 200, flag 0 */ });
test('me returns all permissions for Admin', async () => { /* permissions.length === PERMISSIONS.length */ });
```

- [ ] **Step 2: Run `node --test test/api/auth.test.js`. Expected: FAIL (modules missing)**
- [ ] **Step 3: Implement `mailer.js` and the six endpoints (`onRequestPost` / `onRequestGet` exports)**
- [ ] **Step 4: Run `npm test`. Expected: pass**
- [ ] **Step 5: Run `npm run build:functions`. Expected: exit 0**
- [ ] **Step 6: Commit** `git commit -m "feat(auth): login, Admin email 2FA, recovery codes, sessions, password change"`

---

### Task 11: Users API (owner sets usernames and passwords)

**Files:**
- Create: `functions/api/users/index.js` (GET list, POST create)
- Create: `functions/api/users/[id].js` (PATCH)
- Create: `functions/api/users/[id]/reset-password.js`, `functions/api/users/[id]/revoke-sessions.js`, `functions/api/users/[id]/logins.js`
- Create: `functions/lib/users.js` (shared checks)
- Test: `test/api/users.test.js`

**Interfaces:**
- Consumes: Tasks 5–9
- Produces:
  - `lib/users.js`:
    - `normalizeUsername(raw) -> string`: trims and lowercases, then validates `^[a-z0-9._]{3,32}$`, else 422.
    - `checkPasswordRules(password, username)`: throws 422.
    - `deactivateOrDemoteStmt(db, { userId, set: { is_active?, role_id? } }) -> D1PreparedStatement`: one conditional UPDATE that only applies when at least one OTHER active user with a system role would remain, if the target is currently an active system-role user.
- All endpoints require `users.manage`.

| Endpoint | Request | Response / rules |
|---|---|---|
| `GET /api/users` | — | `{ items: [{ id, username, displayName, email, role: { id, name }, isActive, mustChangePassword, lastLoginAt }] }` (`lastLoginAt` from `auth_events` LOGIN_OK/2FA_OK) |
| `POST /api/users` | `{ username, displayName, email?, roleId, password, requireChange = true }` | 201 `{ id }`. 409 `USERNAME_TAKEN` (case-insensitive). 422 bad username/password/unknown role. Activity `USER_CREATED` (no password in details). |
| `PATCH /api/users/:id` | any of `{ displayName, email, roleId, isActive }` | 200. 403 `SELF_CHANGE` if `:id` is the caller and `roleId` or `isActive` is present. 409 `LAST_ADMIN` when the conditional UPDATE changes 0 rows because of the last-Admin rule. Role or active change → revoke that user's sessions in the same batch. Activity `USER_UPDATED` with before/after. |
| `POST /api/users/:id/reset-password` | `{ password, requireChange = true }` | 200; rehash; revoke sessions; activity `PASSWORD_RESET` |
| `POST /api/users/:id/revoke-sessions` | — | 200 `{ revoked: n }`; activity `SESSIONS_REVOKED` |
| `GET /api/users/:id/logins` | `?page=` | `{ items: [{ event, ip, userAgent?, createdAt }], page, pageSize: 25, total }` from `auth_events` |

- [ ] **Step 1: Failing tests**

```js
test('owner creates a user with chosen username/password; it can log in', async () => { /* POST as Admin session -> 201; login as that user works */ });
test('duplicate username in another case -> 409 USERNAME_TAKEN', async () => { /* 'clerk1' then 'Clerk1' */ });
test('invalid usernames -> 422', async () => { /* 'ab', 'has space', 'x'.repeat(33) */ });
test('non-Admin without users.manage -> 403', async () => { /* custom role with only gatepass.accept */ });
test('cannot change own role or deactivate self -> 403 SELF_CHANGE', async () => { /* … */ });
test('last active Admin cannot be deactivated; two back-to-back removals leave one Admin', async () => { /* steps listed under the code block */ });
test('deactivation revokes sessions immediately', async () => { /* target session -> me 401 after PATCH isActive false */ });
test('activity log never contains passwords', async () => { /* scan details_json for the plaintext */ });
```

For the last-Admin test, write it concretely like this: seed Admins A and B and custom-role user X. Then:
1. Using A's session, PATCH B `{isActive:false}` → 200.
2. Using A's session, PATCH A `{isActive:false}` → 403 `SELF_CHANGE`.
3. Directly call `deactivateOrDemoteStmt` for A twice in sequence → the first `.run()` changes 0 rows.
4. Assert the count of active system-role users is still 1.

- [ ] **Step 2: Run. Expected: FAIL**
- [ ] **Step 3: Implement `lib/users.js` and the endpoints**
- [ ] **Step 4: Run `npm test`. Expected: pass**
- [ ] **Step 5: Commit** `git commit -m "feat(api): staff user management with last-Admin and self-change guards"`

---

### Task 12: Roles, permission catalog and audit APIs

**Files:**
- Create: `functions/api/roles/index.js` (GET, POST), `functions/api/roles/[id].js` (PATCH, DELETE)
- Create: `functions/api/permissions.js` (GET)
- Create: `functions/api/activity.js` (GET)
- Test: `test/api/roles.test.js`

**Interfaces:**
- Consumes: `PERMISSIONS`, `isKnownPermission` (Task 7); guards (Task 9)

| Endpoint | Permission | Request | Response / rules |
|---|---|---|---|
| `GET /api/permissions` | `roles.manage` | — | `{ items: PERMISSIONS }` (grouped by `tab` in the UI, not the API) |
| `GET /api/roles` | `roles.manage` | — | `{ items: [{ id, name, isSystem, requires2fa, permissions: string[], userCount }] }`. A system role lists every key. |
| `POST /api/roles` | `roles.manage` | `{ name, requires2fa = false, permissions: string[] }` | 201 `{ id }`. Name 1–40 characters, trimmed. 409 `ROLE_NAME_TAKEN` (case-insensitive). 422 `UNKNOWN_PERMISSION` listing the bad keys. Activity `ROLE_CREATED`. |
| `PATCH /api/roles/:id` | `roles.manage` | any of `{ name, requires2fa, permissions }` | 403 `SYSTEM_ROLE` for the Admin role. Replacing permissions is one batch: DELETE all, INSERT each, log. Turning on `requires2fa` revokes that role's sessions without `twofa_verified` (so Review Focus item 3 holds). 403 `SELF_CHANGE` if the caller's own role is being edited. Activity `ROLE_UPDATED` with before/after permission lists. |
| `DELETE /api/roles/:id` | `roles.manage` | — | 403 `SYSTEM_ROLE`. 409 `ROLE_IN_USE` with `{ userCount }` if any user has it. Activity `ROLE_DELETED`. |
| `GET /api/activity` | `audit.view` | `?entityType=&entityId=&bookingId=&page=` | `{ items: [{ id, action, actorLabel, entityType, entityId, bookingId, details, createdAt }], page, pageSize: 25, total }`, newest first |

- [ ] **Step 1: Failing tests**

```js
test('owner creates a custom-named role and assigns it', async () => { /* POST {name:'Gate Staff', permissions:['gatepass.validate','gatepass.accept']} -> 201; GET shows userCount 0 */ });
test('unknown permission keys are rejected', async () => { /* ['gatepass.accept','fly'] -> 422 UNKNOWN_PERMISSION details.keys ['fly'] */ });
test('Admin role cannot be edited or deleted', async () => { /* PATCH/DELETE -> 403 SYSTEM_ROLE */ });
test('role in use cannot be deleted', async () => { /* assign to user -> DELETE 409 ROLE_IN_USE */ });
test('permission change takes effect on the next request', async () => { /* user with role lacking users.manage -> GET /api/users 403; PATCH role add users.manage -> 200 */ });
test('turning on requires2fa logs out unverified sessions of that role', async () => { /* … me -> 401 */ });
test('activity endpoint lists role changes newest first and needs audit.view', async () => { /* … */ });
```

- [ ] **Step 2: Run. Expected: FAIL**
- [ ] **Step 3: Implement**
- [ ] **Step 4: Run `npm test`. Expected: pass**
- [ ] **Step 5: Commit** `git commit -m "feat(api): owner-defined roles, permission catalog, audit log endpoint"`

---

### Task 13: First-Admin script and local end-to-end smoke test

**Files:**
- Create: `scripts/create-admin.mjs`
- Create: `scripts/smoke-auth.mjs`
- Create: `.dev.vars.example` with `ENVIRONMENT=local`, `ADMIN_2FA_EMAIL=owner@example.com`, `SENDER_EMAIL=owner@example.com`, `SENDER_NAME=The Forts Riverside`, `PBKDF2_ITERATIONS=<Task 3 value>` (`.dev.vars` itself is gitignored; check `.gitignore` has `.dev.vars` and add it if not)
- Test: `test/unit/create-admin.test.js`

**Interfaces:**
- Consumes: `hashPassword`, `recoveryCode`, `sha256Hex` (Task 6); `normalizeUsername`, `checkPasswordRules` (Task 11)
- Produces:
  - `buildAdminSql({ username, displayName, email, password, iterations }) -> Promise<{ sql: string, recoveryCodes: string[] }>`, exported from `create-admin.mjs`.
    - Inserts one user with the Admin role (selected by `name = 'Admin' AND is_system = 1`).
    - Inserts 10 `recovery_codes` rows (hashed).
    - Inserts an `activity_log` row `ADMIN_BOOTSTRAPPED`.
    - Values are single-quoted with `'` doubled.
  - Run with no import (`node scripts/create-admin.mjs`), it:
    - prompts on stdin for username, display name, email, password and repeat password;
    - writes the SQL to `admin-bootstrap.sql` (gitignored);
    - prints the 10 recovery codes **once**, with "Store these offline";
    - prints the next command: `npx wrangler d1 execute theforts-db --local --file=admin-bootstrap.sql` (or `--remote` later);
    - deletes nothing.

- [ ] **Step 1: Failing test**

```js
test('generated SQL creates a working Admin with 10 single-use recovery codes', async () => {
  const db = createTestDb();
  const { sql, recoveryCodes } = await buildAdminSql({ username: ' Owner ', displayName: "O'Brien", email: 'o@x.co', password: 'a-strong-pass-1', iterations: 1000 });
  await db.exec(sql);
  assert.equal(recoveryCodes.length, 10);
  const u = await db.prepare("SELECT username, display_name FROM users").first();
  assert.deepEqual({ ...u }, { username: 'owner', display_name: "O'Brien" });
  assert.equal(await db.prepare('SELECT COUNT(*) n FROM recovery_codes WHERE used_at IS NULL').first('n'), 10);
});
test('rejects weak password and bad username', async () => { /* 'short' -> throws; 'a b' -> throws */ });
```

- [ ] **Step 2: Run. Expected: FAIL**
- [ ] **Step 3: Implement `create-admin.mjs`**
- [ ] **Step 4: Run `npm test`. Expected: pass**
- [ ] **Step 5: Write `smoke-auth.mjs`**

Against `http://127.0.0.1:8788` it:
1. Logs in as the Admin → expects `step: '2fa'`.
2. Reads the 2FA code from the wrangler console log, which it is given via the `SMOKE_CODE` env var or a prompt.
3. Calls verify-2fa, then `/api/auth/me` → expects every permission key.
4. Creates role "Smoke Role" with `['gatepass.validate']`.
5. Creates user `smoke.user`, logs in as them → `step: 'done'`.
6. As `smoke.user`, calls `GET /api/users` → expects 403.
7. Prints PASS or the first failing step.

It sends the `Origin` and `X-Forts-Request` headers and keeps cookies between requests.

- [ ] **Step 6: Run the local smoke test**

```
npx wrangler d1 migrations apply theforts-db --local
node scripts/create-admin.mjs          # enter test credentials, local only
npx wrangler d1 execute theforts-db --local --file=admin-bootstrap.sql
npm run build && npx wrangler pages dev dist --d1 DB=theforts-db
node scripts/smoke-auth.mjs            # in a second terminal
```

Expected: `PASS`. Stop the dev server afterwards.

- [ ] **Step 7: Commit** `git add -A && git commit -m "feat(scripts): first-Admin bootstrap and local auth smoke test"`

- [ ] **Step 8: Phase report to the owner**

Report what was completed, the files changed, the database changes (migration 0001), the tests run with their pass count, the spike results, remaining issues, and the decisions needed for Plan 2 (pushing `v2-backend` for preview builds, creating the preview D1 database). **Do not push.**
