export const SERVICE_DOWN_MESSAGE = 'Booking service unavailable, please try again or message us on Facebook';

// Server messages can start with the API field name ("expenseDate cannot be in the future"); people see plain words.
const plain = (message, field) => {
  if (typeof field !== 'string' || !field || !message.startsWith(field)) return message;
  const w = field.split('.').pop().replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase();
  return w.charAt(0).toUpperCase() + w.slice(1) + message.slice(field.length);
};

const down = (code) => ({ code: code || 'UNAVAILABLE', message: SERVICE_DOWN_MESSAGE, details: {} });

export async function api(path, { method = 'GET', body, headers, timeoutMs } = {}) {
  if (import.meta.env?.DEV && typeof location !== 'undefined' && new URLSearchParams(location.search).has('preview')) {
    const { previewApi } = await import('../admin/lib/previewData.js');
    return previewApi(path);
  }
  const h = { ...headers };
  if (method !== 'GET') h['X-Forts-Request'] = '1';
  const raw = typeof Blob !== 'undefined' && body instanceof Blob;
  if (raw) h['Content-Type'] = body.type;
  else if (body !== undefined) h['Content-Type'] = 'application/json';
  // Optional timeout so a hung backend fails fast instead of leaving a spinner forever.
  const controller = timeoutMs && typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
  try {
    const res = await fetch(`/api${path}`, {
      method,
      signal: controller?.signal,
      headers: h,
      credentials: 'same-origin',
      body: body === undefined || raw ? body : JSON.stringify(body),
    });
    if (res.status === 204) return { ok: true, status: 204, data: null, error: null };
    const json = (res.headers.get('content-type') || '').includes('json')
      ? await res.json().catch(() => undefined)
      : undefined;
    if (json === undefined) return { ok: false, status: res.status, data: null, error: down() };
    if (res.ok) return { ok: true, status: res.status, data: json, error: null };
    const e = json && json.error;
    const usable = res.status < 500 && e && typeof e.message === 'string' && e.message;
    const error = usable ? { code: e.code, message: plain(e.message, e.details && e.details.field), details: e.details || {} } : down(e && e.code);
    return { ok: false, status: res.status, data: null, error };
  } catch {
    return { ok: false, status: 0, data: null, error: down(controller?.signal.aborted ? 'TIMEOUT' : undefined) };
  } finally {
    if (timer) clearTimeout(timer);
  }
}
