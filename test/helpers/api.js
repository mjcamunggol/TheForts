// Shared helpers for API tests: env, user seeding, calling endpoints through the real middleware chain.
import { onRequest as middleware } from '../../functions/api/_middleware.js';
import { runChain } from './ctx.js';
import { hashPassword } from '../../functions/lib/crypto.js';
import { createSessionStmts, SESSION_COOKIE } from '../../functions/lib/session.js';

export const BASE = 'https://theforts.pages.dev';
export const NOW = '2026-01-01T00:00:00.000Z';

export function makeEnv(db, extra = {}) {
  return {
    DB: db,
    PBKDF2_ITERATIONS: '1000',
    ENVIRONMENT: 'test',
    GMAIL_CLIENT_ID: 'cid',
    GMAIL_CLIENT_SECRET: 'csecret',
    GMAIL_REFRESH_TOKEN: 'rtoken',
    SENDER_EMAIL: 'sender@example.com',
    SENDER_NAME: 'The Forts Riverside',
    ADMIN_2FA_EMAIL: 'owner@gmail.com',
    ...extra,
  };
}

export async function seedUser(db, { username, password, roleName = 'Admin', requires2fa = false, active = true, email = null, mustChange = false }) {
  let role = await db.prepare('SELECT id FROM roles WHERE name = ?').bind(roleName).first();
  if (!role) {
    const r = await db.prepare('INSERT INTO roles (name, is_system, requires_2fa, created_at, updated_at) VALUES (?,0,?,?,?)')
      .bind(roleName, requires2fa ? 1 : 0, NOW, NOW).run();
    role = { id: r.meta.last_row_id };
  }
  const h = await hashPassword(password, 1000);
  const r = await db.prepare(
    `INSERT INTO users (username, display_name, email, role_id, password_hash, password_salt, password_iterations, is_active, must_change_password, created_at, updated_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?)`
  ).bind(username, `Name of ${username}`, email, role.id, h.hash, h.salt, h.iterations, active ? 1 : 0, mustChange ? 1 : 0, NOW, NOW).run();
  return r.meta.last_row_id;
}

// Like call(), but also returns settle() to await the request's context.waitUntil tasks.
export function callWithTasks(handler, { path, method = 'POST', body, env, cookies = {}, ip = '1.1.1.1', headers = {}, params = {} }) {
  return runChain(middleware, {
    method, url: BASE + path, body, env, cookies, params,
    headers: { 'CF-Connecting-IP': ip, 'User-Agent': 'test-agent', ...headers },
    handler,
  }).then(({ res, settle }) => ({ res, settle }));
}

export function call(handler, opts) {
  return callWithTasks(handler, opts).then((r) => r.res);
}

// Creates a live, 2FA-verified session directly (skips the login flow) and returns its cookie token.
export async function sessionFor(db, userId) {
  const { token, stmts } = await createSessionStmts(db, { userId, twofaVerified: true, ip: '1.1.1.1', userAgent: 'test-agent' });
  await db.batch(stmts);
  return token;
}

export const cookieOf = (token) => ({ [SESSION_COOKIE]: token });

// A non-system role `role-<username>` holding exactly `permissions`, plus a user and live session; returns cookies.
export async function staffCookie(db, permissions, username = 'staff1') {
  const id = await seedUser(db, { username, password: 'a-long-password-1', roleName: `role-${username}` });
  const role = await db.prepare('SELECT id FROM roles WHERE name = ?').bind(`role-${username}`).first('id');
  for (const k of permissions) await db.prepare('INSERT INTO role_permissions (role_id, permission_key) VALUES (?, ?)').bind(role, k).run();
  return cookieOf(await sessionFor(db, id));
}
