/**
 * Sign in with Google, for the one allowed email, and the session kept afterwards. Anything unclear is refused.
 */

import { json } from './guard.js';

const GOOGLE_LOGIN = 'https://accounts.google.com/o/oauth2/v2/auth';
const GOOGLE_TOKEN = 'https://oauth2.googleapis.com/token';
const GOOGLE_NAMES = ['https://accounts.google.com', 'accounts.google.com'];
const GOOGLE_LIMIT_MS = 5 * 1000;

const LOGIN_COOKIE = '__Host-lh_login';
const SESSION_COOKIE = '__Host-lh_session';
const LOGIN_SECONDS = 10 * 60;
const SESSION_SECONDS = 30 * 24 * 60 * 60;

const isText = (value) => typeof value === 'string' && value.trim() !== '';

function isOrigin(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && url.origin === value;
  } catch {
    return false;
  }
}

export function signInIsSetUp(env) {
  const { GOOGLE_CLIENT_ID: id, GOOGLE_CLIENT_SECRET: secret, ALLOWED_EMAIL: email, APP_ORIGIN: origin } = env;
  return [id, secret, email, origin].every(isText)
    && /^[A-Za-z0-9_-]+\.apps\.googleusercontent\.com$/.test(id)
    && !/\s/.test(secret)
    && /^[^\s@,;<>]+@[^\s@,;<>]+$/.test(email.trim())
    && isOrigin(origin);
}

const plainEmail = (email) => email.trim().toLowerCase();
const callbackOf = (env) => `${env.APP_ORIGIN}/api/callback`;

// Random values, hashes and cookies

const toBase64url = (bytes) => btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
const randomText = () => toBase64url(crypto.getRandomValues(new Uint8Array(32)));

async function sha256(text) {
  return toBase64url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))));
}

const cookie = (name, value, seconds) => `${name}=${value}; Secure; HttpOnly; SameSite=Lax; Path=/; Max-Age=${seconds}`;

/** Null when the cookie is missing or there twice: then it is not known which one is ours. */
function readCookie(request, name) {
  const found = (request.headers.get('cookie') ?? '').split(';').map((part) => part.trim()).filter((part) => part.startsWith(`${name}=`));
  return found.length === 1 ? found[0].slice(name.length + 1) : null;
}

function redirect(location, cookies) {
  const headers = new Headers({ Location: location, 'Cache-Control': 'no-store' });
  for (const one of cookies) headers.append('Set-Cookie', one);
  return new Response(null, { status: 302, headers });
}

// Going to Google

export async function startLogin(env) {
  const [state, nonce, verifier] = [randomText(), randomText(), randomText()];
  const query = new URLSearchParams({
    response_type: 'code',
    client_id: env.GOOGLE_CLIENT_ID,
    scope: 'openid email',
    redirect_uri: callbackOf(env),
    state,
    nonce,
    code_challenge: await sha256(verifier),
    code_challenge_method: 'S256',
    prompt: 'select_account',
  });
  return redirect(`${GOOGLE_LOGIN}?${query}`, [cookie(LOGIN_COOKIE, `${state}.${nonce}.${verifier}`, LOGIN_SECONDS)]);
}

// Coming back from Google

/** What this way back gives, or null when it does not belong to a login begun in this browser. */
function readWayBack(request) {
  const [, state, nonce, verifier] = /^([\w-]{43})\.([\w-]{43})\.([\w-]{43})$/.exec(readCookie(request, LOGIN_COOKIE) ?? '') ?? [];
  const { searchParams } = new URL(request.url);
  const code = searchParams.get('code');
  if (!state || searchParams.get('state') !== state || !code || searchParams.has('error')) return null;
  return { code, nonce, verifier };
}

function readClaims(idToken) {
  const parts = idToken.split('.');
  if (parts.length !== 3) throw new Error('Not an ID token');
  const binary = atob(parts[1].replaceAll('-', '+').replaceAll('_', '/'));
  const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
  return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
}

/** The claims of the ID token Google gives for the code. Throws when there is none. */
async function askGoogle(env, { code, verifier }) {
  const res = await fetch(GOOGLE_TOKEN, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code,
      client_id: env.GOOGLE_CLIENT_ID,
      client_secret: env.GOOGLE_CLIENT_SECRET,
      redirect_uri: callbackOf(env),
      grant_type: 'authorization_code',
      code_verifier: verifier,
    }).toString(),
    redirect: 'manual',
    signal: AbortSignal.timeout(GOOGLE_LIMIT_MS),
  });
  if (res.status !== 200) {
    await res.body?.cancel();
    throw new Error('Google refused');
  }
  // The signature is not checked: OpenID Connect Core 3.1.3.7 allows that for a token that comes straight from the token
  // endpoint over TLS. Never read a token that came any other way with this.
  return readClaims((await res.json()).id_token);
}

function areGood(claims, env, nonce, now) {
  return GOOGLE_NAMES.includes(claims.iss)
    && claims.aud === env.GOOGLE_CLIENT_ID
    && Number.isFinite(claims.exp) && claims.exp * 1000 > now
    && claims.nonce === nonce
    && claims.email_verified === true
    && isText(claims.email);
}

/** Gives the token for the cookie, once its row is stored. */
async function createSession(env, email, now) {
  const token = randomText();
  await env.DB.batch([
    env.DB.prepare('DELETE FROM sessions WHERE expires_at <= ?').bind(now),
    env.DB.prepare('INSERT INTO sessions (token_hash, email, expires_at) VALUES (?, ?, ?)')
      .bind(await sha256(token), email, now + SESSION_SECONDS * 1000),
  ]);
  return token;
}

/** {token} of the new session, or {why}: one fixed word for the log. */
async function signIn(request, env, now) {
  let why = 'way_back';
  try {
    const wayBack = readWayBack(request);
    if (!wayBack) return { why };
    why = 'google';
    const claims = await askGoogle(env, wayBack);
    why = 'claims';
    if (!areGood(claims, env, wayBack.nonce, now)) return { why };
    const email = plainEmail(claims.email);
    if (email !== plainEmail(env.ALLOWED_EMAIL)) return { why: 'other_account' };
    why = 'store';
    return { token: await createSession(env, email, now) };
  } catch {
    return { why }; // the error is not logged: it may hold what Google sent
  }
}

const PAGE_HEADERS = {
  'Content-Type': 'text/html; charset=utf-8',
  'Cache-Control': 'no-store',
  'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
};

const page = (title, link) => `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Lighthouse</title>
<style>
:root { color-scheme: light dark; --back: #fff; --text: #1b1b1f; --button: #1b1b1f; --on-button: #fff }
@media (prefers-color-scheme: dark) { :root { --back: #0b0b0c; --text: #f2f2f4; --button: #f2f2f4; --on-button: #0b0b0c } }
body { margin: 0; min-height: 100vh; display: grid; place-content: center; justify-items: center; gap: 24px; padding: 24px;
  box-sizing: border-box; background: var(--back); color: var(--text); font: 16px/1.5 system-ui, sans-serif; text-align: center }
h1 { margin: 0; font-size: 22px; line-height: 1.3 }
a { display: inline-flex; align-items: center; min-height: 44px; padding: 0 20px; border-radius: 10px; background: var(--button);
  color: var(--on-button); font-weight: 600; text-decoration: none }
a:focus-visible { outline: 3px solid var(--text); outline-offset: 3px }
</style>
</head>
<body>
<h1>${title}</h1>
<a href="/api/login">${link}</a>
</body>
</html>
`;

export async function finishLogin(request, env, now) {
  const { token, why } = await signIn(request, env, now);
  const loginOver = cookie(LOGIN_COOKIE, '', 0);
  if (token) return redirect('/', [loginOver, cookie(SESSION_COOKIE, token, SESSION_SECONDS)]);
  console.log(JSON.stringify({ where: 'signin', why }));
  const isOther = why === 'other_account';
  const body = isOther ? page("This Google account can't open Lighthouse", 'Use another account') : page("Sign-in didn't work", 'Try again');
  return new Response(body, { status: isOther ? 403 : 400, headers: { ...PAGE_HEADERS, 'Set-Cookie': loginOver } });
}

// The session

function readToken(request) {
  const token = readCookie(request, SESSION_COOKIE);
  return token && /^[\w-]{43}$/.test(token) ? token : null;
}

/** {ok:true, email} or {ok:false}. A changed ALLOWED_EMAIL ends the sessions of the email before it. */
export async function readSession(request, env, now) {
  const token = readToken(request);
  if (!token) return { ok: false };
  const row = await env.DB.prepare('SELECT email, expires_at FROM sessions WHERE token_hash = ?').bind(await sha256(token)).first();
  const isOpen = row && row.expires_at > now && row.email === plainEmail(env.ALLOWED_EMAIL);
  return isOpen ? { ok: true, email: row.email } : { ok: false };
}

/** Rejects when the row could not be deleted, so the cookie is not cleared. */
export async function endSession(request, env) {
  const token = readToken(request);
  if (token) await env.DB.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(await sha256(token)).run();
  const res = json(200, { ok: true });
  res.headers.append('Set-Cookie', cookie(SESSION_COOKIE, '', 0));
  return res;
}
