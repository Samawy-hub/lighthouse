/**
 * Single-user access: the browser sends `Authorization: Bearer <token>`; the server keeps only the
 * token's SHA-256 (secret ACCESS_TOKEN_SHA256) and compares in constant time.
 */

const encoder = new TextEncoder();

export async function sha256Hex(text) {
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Compares two strings without returning early on the first difference. */
export function timingSafeEqual(a, b) {
  const x = encoder.encode(String(a));
  const y = encoder.encode(String(b));
  let diff = x.length ^ y.length;
  const len = Math.max(x.length, y.length);
  for (let i = 0; i < len; i++) {
    diff |= (x[i % (x.length || 1)] || 0) ^ (y[i % (y.length || 1)] || 0);
  }
  return diff === 0;
}

export function bearerToken(request) {
  const header = request.headers.get('authorization') || '';
  const m = /^Bearer\s+(\S{1,512})$/i.exec(header.trim());
  return m ? m[1] : null;
}

/**
 * @returns {Promise<{ ok: true } | { ok: false, status: number, error: string }>}
 */
export async function checkAccess(request, env) {
  const expected = String(env.ACCESS_TOKEN_SHA256 || '').trim().toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(expected)) {
    return { ok: false, status: 500, error: 'Server is not set up: ACCESS_TOKEN_SHA256 is missing' };
  }
  const token = bearerToken(request);
  if (!token) return { ok: false, status: 401, error: 'Missing access token' };
  const actual = await sha256Hex(token);
  if (!timingSafeEqual(actual, expected)) return { ok: false, status: 401, error: 'Wrong access token' };
  return { ok: true };
}

/**
 * Slows down token guessing: after `max` failures from one address in `windowMs`, refuse for the
 * rest of the window. In memory per Worker instance, so it is a speed bump, not a lock.
 */
export function createFailureLimiter({ max = 10, windowMs = 10 * 60 * 1000 } = {}) {
  const failures = new Map();
  return {
    blocked(key, now = Date.now()) {
      const f = failures.get(key);
      if (!f) return false;
      if (now - f.start > windowMs) { failures.delete(key); return false; }
      return f.count >= max;
    },
    fail(key, now = Date.now()) {
      const f = failures.get(key);
      if (!f || now - f.start > windowMs) failures.set(key, { start: now, count: 1 });
      else f.count++;
      if (failures.size > 1000) failures.delete(failures.keys().next().value);
    },
    reset() { failures.clear(); },
  };
}
