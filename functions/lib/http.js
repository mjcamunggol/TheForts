export class ApiError extends Error {
  constructor(status, code, message, details = {}) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export function json(data, status = 200, headers) {
  const h = new Headers(headers);
  h.set('Content-Type', 'application/json');
  return new Response(JSON.stringify(data), { status, headers: h });
}

export function errorResponse(err) {
  if (err instanceof ApiError) {
    return json({ error: { code: err.code, message: err.message, details: err.details ?? {} } }, err.status);
  }
  console.error(err);
  return json({ error: { code: 'INTERNAL', message: 'Something went wrong', details: {} } }, 500);
}

export async function readJson(request, { maxBytes = 65536 } = {}) {
  const declared = Number(request.headers.get('Content-Length'));
  if (Number.isFinite(declared) && declared > maxBytes) throw new ApiError(413, 'BAD_REQUEST', 'Body too large');
  const text = await request.text();
  if (new TextEncoder().encode(text).length > maxBytes) throw new ApiError(413, 'BAD_REQUEST', 'Body too large');
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    throw new ApiError(400, 'BAD_REQUEST', 'Invalid JSON body');
  }
  if (body === null || typeof body !== 'object' || Array.isArray(body)) {
    throw new ApiError(400, 'BAD_REQUEST', 'Invalid JSON body');
  }
  return body;
}
