import { signRoleToken, timingSafeEqualStr } from '../../lib/auth.js';

export async function onRequestPost({ request, env }) {
  try {
    const { pin = '' } = await request.json();
    if (!env.STAFF_PIN || !env.ADMIN_JWT_SECRET) {
      return Response.json(
        { status: 'error', message: 'STAFF_PIN and ADMIN_JWT_SECRET secrets are not configured yet.' },
        { status: 500 }
      );
    }

    if (!timingSafeEqualStr(String(pin), String(env.STAFF_PIN))) {
      return Response.json({ status: 'error', message: 'Invalid caretaker PIN.' }, { status: 401 });
    }

    const token = await signRoleToken('staff', env.ADMIN_JWT_SECRET, 16);
    return Response.json({ status: 'success', token });
  } catch (err) {
    return Response.json({ status: 'error', message: err.message }, { status: 500 });
  }
}
