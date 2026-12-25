/**
 * Checks the signed header Cloudflare Access adds to every request, so that a mistake in the Access setup
 * does not open the data. Anything unclear is refused.
 */

const KEYS_LIVE_MS = 60 * 60 * 1000;
const REFETCH_GAP_MS = 60 * 1000;
const RETRY_GAP_MS = 5 * 1000;
const FETCH_LIMIT_MS = 5 * 1000;
const RS256 = { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' };

let keys = null;
let keysAt = 0;
let nextRefetchAt = -Infinity;

/** For tests: forget the kept keys. */
export function resetKeys() {
  keys = null;
  keysAt = 0;
  nextRefetchAt = -Infinity;
}

const isText = (value) => typeof value === 'string' && value.trim() !== '';

export function accessIsSetUp(env) {
  return [env.ACCESS_TEAM, env.ACCESS_AUD, env.ALLOWED_EMAIL, env.APP_ORIGIN].every(isText)
    && /^[a-z0-9-]+$/.test(env.ACCESS_TEAM);
}

const issuer = (env) => `https://${env.ACCESS_TEAM}.cloudflareaccess.com`;

async function fetchAccessKeys(env) {
  const res = await fetch(`${issuer(env)}/cdn-cgi/access/certs`, {
    redirect: 'manual',
    signal: AbortSignal.timeout(FETCH_LIMIT_MS),
  });
  if (!res.ok) {
    await res.body?.cancel();
    throw new Error('Access keys not available');
  }
  return (await res.json()).keys;
}

/** `use`, `alg` and `key_ops` are optional in a key, but when present they must allow checking RS256. */
function isUsable(key) {
  return key?.kty === 'RSA' && [key.kid, key.n, key.e].every(isText)
    && (key.use === undefined || key.use === 'sig')
    && (key.alg === undefined || key.alg === 'RS256')
    && (key.key_ops === undefined || (Array.isArray(key.key_ops) && key.key_ops.includes('verify')));
}

/** Throws before touching the kept keys when the answer is of no use. */
async function loadKeys(env, now, fetchKeys) {
  const answer = await fetchKeys(env);
  const usable = Array.isArray(answer) ? answer.filter(isUsable) : [];
  if (!usable.length) throw new Error('No usable Access keys');
  keys = usable;
  keysAt = now;
}

async function findKey(kid, env, now, fetchKeys) {
  const byKid = (key) => key.kid === kid;
  if (!keys || now - keysAt >= KEYS_LIVE_MS) {
    await loadKeys(env, now, fetchKeys);
  } else if (!keys.some(byKid) && now >= nextRefetchAt) {
    // Set before the fetch, so requests arriving meanwhile do not fetch too.
    nextRefetchAt = now + RETRY_GAP_MS;
    await loadKeys(env, now, fetchKeys);
    nextRefetchAt = now + REFETCH_GAP_MS;
  }
  return keys.find(byKid);
}

function decode(part) {
  if (!/^[A-Za-z0-9_-]+$/.test(part)) throw new Error('Not base64url');
  const binary = atob(part.replaceAll('-', '+').replaceAll('_', '/'));
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}

const decodeJson = (part) => JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(decode(part)));

async function readEmail(token, env, now, fetchKeys) {
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [head, payload, signature] = parts;

  const { alg, kid } = decodeJson(head);
  if (alg !== 'RS256' || !isText(kid)) return null;
  const jwk = await findKey(kid, env, now, fetchKeys);
  if (!jwk) return null;
  const key = await crypto.subtle.importKey('jwk', { kty: 'RSA', n: jwk.n, e: jwk.e }, RS256, false, ['verify']);
  const signed = new TextEncoder().encode(`${head}.${payload}`);
  if (!(await crypto.subtle.verify(RS256.name, key, decode(signature), signed))) return null;

  const claims = decodeJson(payload);
  if (claims.iss !== issuer(env)) return null;
  if (![].concat(claims.aud).includes(env.ACCESS_AUD)) return null;
  if (!Number.isFinite(claims.exp) || claims.exp * 1000 <= now) return null;
  if (claims.nbf !== undefined && !(Number.isFinite(claims.nbf) && claims.nbf * 1000 <= now)) return null;
  if (!isText(claims.email)) return null;
  const email = claims.email.toLowerCase();
  return email === env.ALLOWED_EMAIL.trim().toLowerCase() ? email : null;
}

/** `now` is in milliseconds. `fetchKeys(env)` resolves to the list of public keys (JWK). */
export async function verifyAccess(request, env, now, fetchKeys = fetchAccessKeys) {
  let email = null;
  try {
    const token = request.headers.get('cf-access-jwt-assertion');
    if (token && accessIsSetUp(env)) email = await readEmail(token, env, now, fetchKeys);
  } catch {
    email = null;
  }
  return email ? { ok: true, email } : { ok: false, status: 403 };
}
