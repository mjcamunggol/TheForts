import { signRoleToken, timingSafeEqualStr } from '../../lib/auth.js';

export async function onRequestPost({ request, env }) {
  try {
    const { password = '' } = await request.json();
    if (!env.ADMIN_PASSWORD || !env.ADMIN_JWT_SECRET) {
      return Response.json(
        { status: 'error', message: 'Server secrets ADMIN_PASSWORD and ADMIN_JWT_SECRET are not configured yet.' },
        { status: 500 }
      );
    }

    if (!timingSafeEqualStr(String(password), String(env.ADMIN_PASSWORD))) {
      return Response.json({ status: 'error', message: 'Invalid admin password.' }, { status: 401 });
    }

    const token = await signRoleToken('admin', env.ADMIN_JWT_SECRET, 12);
    return Response.json({ status: 'success', token });
  } catch (err) {
    return Response.json({ status: 'error', message: err.message }, { status: 500 });
  }
}
