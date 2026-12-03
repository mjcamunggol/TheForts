import { ApiError, errorResponse } from '../lib/http.js';
import { loadAuth } from '../lib/session.js';

const MUTATING = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

async function handleErrors(context) {
  try {
    return await context.next();
  } catch (err) {
    return errorResponse(err);
  }
}

async function checkCsrf(context) {
  const { request } = context;
  const { pathname, origin } = new URL(request.url);
  if (MUTATING.has(request.method) && pathname.startsWith('/api/') && !pathname.startsWith('/api/webhooks/')) {
    if (request.headers.get('Origin') !== origin || request.headers.get('X-Forts-Request') !== '1') {
      throw new ApiError(403, 'CSRF_FAILED', 'Request rejected');
    }
  }
  return context.next();
}

async function attachAuth(context) {
  context.data.auth = await loadAuth(context.env.DB, context.request);
  return context.next();
}

export const onRequest = [handleErrors, checkCsrf, attachAuth];
