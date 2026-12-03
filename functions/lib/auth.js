const encoder = new TextEncoder();

function toBase64Url(str) {
  return btoa(str).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(b64) {
  const padded = b64.replace(/-/g, '+').replace(/_/g, '/');
  return atob(padded);
}

export function timingSafeEqualStr(a = '', b = '') {
  const strA = String(a);
  const strB = String(b);
  if (strA.length !== strB.length) return false;
  let diff = 0;
  for (let i = 0; i < strA.length; i++) {
    diff |= strA.charCodeAt(i) ^ strB.charCodeAt(i);
  }
  return diff === 0;
}

export async function signRoleToken(role, secret, ttlHours = 12) {
  const payload = {
    role,
    iat: Date.now(),
    exp: Date.now() + ttlHours * 3600 * 1000
  };
  const encodedPayload = toBase64Url(JSON.stringify(payload));
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sigBuf = await crypto.subtle.sign('HMAC', key, encoder.encode(encodedPayload));
  const sigBytes = String.fromCharCode(...new Uint8Array(sigBuf));
  return `${encodedPayload}.${toBase64Url(sigBytes)}`;
}

export async function verifyRoleRequest(request, env, allowedRoles = ['admin']) {
  const authHeader = request.headers.get('Authorization') || '';
  const token = authHeader.replace(/^Bearer\s+/i, '').trim();
  if (!token || !env.ADMIN_JWT_SECRET) return null;

  const parts = token.split('.');
  if (parts.length !== 2) return null;

  try {
    const [encodedPayload, providedSig] = parts;
    const key = await crypto.subtle.importKey(
      'raw',
      encoder.encode(env.ADMIN_JWT_SECRET),
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['sign']
    );
    const expectedSigBuf = await crypto.subtle.sign('HMAC', key, encoder.encode(encodedPayload));
    const expectedSig = toBase64Url(String.fromCharCode(...new Uint8Array(expectedSigBuf)));

    if (!timingSafeEqualStr(providedSig, expectedSig)) return null;

    const payload = JSON.parse(fromBase64Url(encodedPayload));
    if (!payload.exp || payload.exp <= Date.now()) return null;
    if (!allowedRoles.includes(payload.role)) return null;

    return payload;
  } catch {
    return null;
  }
}
