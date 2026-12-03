// Local end-to-end auth smoke test against `wrangler pages dev` (default http://127.0.0.1:8788).
// Env: SMOKE_USERNAME, SMOKE_PASSWORD (Admin), SMOKE_CODE (2FA code from the dev-server log) or
// SMOKE_RECOVERY_CODE (a bootstrap recovery code; preferred). Optional: SMOKE_BASE.
// Cookies are managed manually because the __Host- cookies are Secure and http://127.0.0.1 would drop them.
import { createInterface } from 'node:readline/promises';

const BASE = process.env.SMOKE_BASE || 'http://127.0.0.1:8788';
const ORIGIN = new URL(BASE).origin;

function makeClient() {
  const jar = new Map();
  return async function request(method, path, body) {
    const headers = { Origin: ORIGIN, 'X-Forts-Request': '1', Accept: 'application/json' };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (jar.size) headers.Cookie = [...jar].map(([k, v]) => `${k}=${v}`).join('; ');
    const res = await fetch(BASE + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    for (const sc of res.headers.getSetCookie()) {
      const [pair, ...attrs] = sc.split(';');
      const i = pair.indexOf('=');
      const name = pair.slice(0, i).trim();
      const value = pair.slice(i + 1).trim();
      const expired = attrs.some((a) => /^\s*max-age=0\s*$/i.test(a)) || value === '';
      if (expired) jar.delete(name); else jar.set(name, value);
    }
    let data = null;
    try { data = await res.json(); } catch { /* no body */ }
    return { status: res.status, data };
  };
}

let step = 0;
function check(label, cond, res) {
  step++;
  if (!cond) {
    console.error(`FAIL step ${step}: ${label} (status ${res?.status}, body ${JSON.stringify(res?.data)})`);
    process.exit(1);
  }
  console.log(`ok   ${step}. ${label}`);
}

async function main() {
  const { SMOKE_USERNAME: adminUser, SMOKE_PASSWORD: adminPw } = process.env;
  if (!adminUser || !adminPw) throw new Error('Set SMOKE_USERNAME and SMOKE_PASSWORD');
  const admin = makeClient();

  let r = await admin('POST', '/api/auth/login', { username: adminUser, password: adminPw });
  check('admin login requires 2fa', r.status === 200 && r.data?.step === '2fa', r);

  if (process.env.SMOKE_RECOVERY_CODE) {
    r = await admin('POST', '/api/auth/recovery-code', { code: process.env.SMOKE_RECOVERY_CODE });
  } else {
    let code = process.env.SMOKE_CODE;
    if (!code) {
      const rl = createInterface({ input: process.stdin, output: process.stdout });
      code = (await rl.question('2FA code from the wrangler console: ')).trim();
      rl.close();
    }
    r = await admin('POST', '/api/auth/verify-2fa', { code });
  }
  check('2fa completes login', r.status === 200 && r.data?.step === 'done', r);

  const perms = await admin('GET', '/api/permissions');
  check('permission catalog readable', perms.status === 200 && Array.isArray(perms.data?.items), perms);
  const keys = perms.data.items.map((p) => p.key);
  r = await admin('GET', '/api/auth/me');
  check('me returns every permission key', r.status === 200 && keys.length > 0 && keys.every((k) => r.data.permissions.includes(k)), r);

  r = await admin('POST', '/api/roles', { name: 'Smoke Role', permissions: ['gatepass.validate'] });
  check('create Smoke Role', r.status === 201 && r.data?.id, r);
  const roleId = r.data.id;
  r = await admin('POST', '/api/roles', { name: 'Smoke Role', permissions: ['gatepass.validate'] });
  check('duplicate role name -> 409 ROLE_NAME_TAKEN', r.status === 409 && r.data?.error?.code === 'ROLE_NAME_TAKEN', r);

  const smokePw = process.env.SMOKE_USER_PASSWORD || 'smoke-Pass-' + Math.random().toString(36).slice(2, 10);
  r = await admin('POST', '/api/users', { username: 'smoke.user', displayName: 'Smoke User', roleId, password: smokePw, requireChange: false });
  check('create smoke.user', r.status === 201, r);
  r = await admin('POST', '/api/users', { username: 'Smoke.User', displayName: 'Smoke User', roleId, password: smokePw, requireChange: false });
  check('duplicate username (other case) -> 409 USERNAME_TAKEN', r.status === 409 && r.data?.error?.code === 'USERNAME_TAKEN', r);

  const smoke = makeClient();
  r = await smoke('POST', '/api/auth/login', { username: 'smoke.user', password: smokePw });
  check('smoke.user login done (no 2fa)', r.status === 200 && r.data?.step === 'done', r);
  r = await smoke('GET', '/api/users');
  check('smoke.user GET /api/users -> 403', r.status === 403, r);

  console.log('PASS');
}

main().catch((e) => { console.error('FAIL', e.message ?? e); process.exit(1); });
