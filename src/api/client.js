export const SERVICE_DOWN_MESSAGE = 'Booking service unavailable, please try again or message us on Facebook';

const down = (code) => ({ code: code || 'UNAVAILABLE', message: SERVICE_DOWN_MESSAGE, details: {} });

export async function api(path, { method = 'GET', body, headers } = {}) {
  const h = { ...headers };
  if (method !== 'GET') h['X-Forts-Request'] = '1';
  if (body !== undefined) h['Content-Type'] = 'application/json';
  try {
    const res = await fetch(`/api${path}`, {
      method,
      headers: h,
      credentials: 'same-origin',
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const json = (res.headers.get('content-type') || '').includes('json')
      ? await res.json().catch(() => null)
      : null;
    if (res.ok) return { ok: true, status: res.status, data: json, error: null };
    const e = json && json.error;
    const error = res.status >= 500 || !e ? down(e && e.code) : { code: e.code, message: e.message, details: e.details };
    return { ok: false, status: res.status, data: null, error };
  } catch {
    return { ok: false, status: 0, data: null, error: down() };
  }
}
