import { test, beforeEach, afterEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { openD1 } from './d1.mjs';
import { openSession, SIGN_IN } from './session.mjs';
import { NotSetUp } from '../src/config.js';
import { readSession, signInIsSetUp } from '../src/signin.js';
import worker from '../src/index.js';

const APP = SIGN_IN.APP_ORIGIN;
const NOW = Date.parse('2026-12-20T10:00Z');
const DAY = 24 * 3600_000;
const GOOGLE = 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN = 'https://oauth2.googleapis.com/token';
const CODE = 'invented-code/1';
const OTHER = 'other@example.com';
const OWN = { Origin: APP, 'Sec-Fetch-Site': 'same-origin', 'Content-Type': 'application/json' };
const ATTRIBUTES = 'Secure; HttpOnly; SameSite=Lax; Path=/';
const LOGIN_CLEARED = `__Host-lh_login=; ${ATTRIBUTES}; Max-Age=0`;
const SESSION_CLEARED = `__Host-lh_session=; ${ATTRIBUTES}; Max-Age=0`;
const FAILED = "Sign-in didn't work";
const WRONG_ACCOUNT = "This Google account can't open Lighthouse";

const realFetch = globalThis.fetch;
let env;
let asked; // what went to Google
let logged;
let secrets; // what may never be in a log line or an error answer

beforeEach(() => {
  mock.timers.enable({ apis: ['Date'], now: NOW });
  env = { ...SIGN_IN, ALLOWED_EMAIL: ' Lead@Example.com ', DB: openD1() };
  asked = [];
  logged = [];
  secrets = [CODE, encodeURIComponent(CODE), SIGN_IN.GOOGLE_CLIENT_SECRET, SIGN_IN.GOOGLE_CLIENT_ID, 'private', '@example', '@Example'];
  for (const name of ['log', 'error', 'warn', 'info', 'debug']) mock.method(console, name, (...args) => { logged.push(...args); });
  globalThis.fetch = async (url) => { throw new Error(`not expected: ${url}`); };
});
afterEach(() => {
  mock.restoreAll();
  mock.timers.reset();
  globalThis.fetch = realFetch;
  assertNoSecret(logged.join('\n'), 'log');
});

function assertNoSecret(text, note) {
  for (const secret of secrets) assert.ok(!text.includes(secret), `${note}: ${secret}`);
}

const b64 = (value) => Buffer.from(typeof value === 'string' ? value : JSON.stringify(value)).toString('base64url');
const hashOf = (text) => createHash('sha256').update(text).digest('base64url');
const rows = async () => (await env.DB.prepare('SELECT * FROM sessions').all()).results;
const get = (path, cookie, more = {}) =>
  worker.fetch(new Request(APP + path, { ...more, headers: { ...(cookie && { Cookie: cookie }), ...more.headers } }), env);
const health = async (cookie) => (await get('/api/health', cookie)).status;

async function assertError(res, status, code, note) {
  assert.equal(res.status, status, note);
  assert.deepEqual(await res.json(), { error: { code } }, note);
  assert.equal(res.headers.get('cache-control'), 'no-store', note);
}

/** Opens /api/login: the address it leads to, and what its cookie holds. */
async function startLogin() {
  const res = await get('/api/login');
  assert.equal(res.status, 302);
  assert.equal(res.headers.get('cache-control'), 'no-store');
  const [setCookie, ...others] = res.headers.getSetCookie();
  assert.deepEqual(others, []);
  const [, value, attributes] = /^__Host-lh_login=([^;]+); (.+)$/.exec(setCookie);
  assert.equal(attributes, `${ATTRIBUTES}; Max-Age=600`);
  const [state, nonce, verifier] = value.split('.');
  secrets.push(state, nonce, verifier);
  return { url: new URL(res.headers.get('location')), cookie: `__Host-lh_login=${value}`, state, nonce, verifier };
}

const claimsFor = (login, changes = {}) => ({
  iss: 'https://accounts.google.com', aud: SIGN_IN.GOOGLE_CLIENT_ID, exp: NOW / 1000 + 3600, nonce: login.nonce,
  email: 'lead@example.com', email_verified: true, sub: 'private-sub', ...changes,
});
const idToken = (payload) => `${b64({ alg: 'RS256' })}.${b64(payload)}.invented-signature`;

/** `answer` is a Response, an object to send as JSON, or a function giving one of them. */
function googleGives(answer) {
  asked = [];
  globalThis.fetch = async (url, init) => {
    asked.push({ url: String(url), init });
    const result = typeof answer === 'function' ? await answer(init) : answer;
    return result instanceof Response ? result : Response.json(result);
  };
}
const googleSays = (claims) => googleGives({ access_token: 'private-token', id_token: idToken(claims) });

const callback = (query, cookie) => get(`/api/callback?${new URLSearchParams(query)}`, cookie);
const comeBack = (login) => callback({ state: login.state, code: CODE }, login.cookie);

async function assertPage(res, isOtherAccount, note) {
  assert.equal(res.status, isOtherAccount ? 403 : 400, note);
  assert.deepEqual(res.headers.getSetCookie(), [LOGIN_CLEARED], note);
  assert.equal(res.headers.get('content-type'), 'text/html; charset=utf-8');
  assert.equal(res.headers.get('cache-control'), 'no-store');
  assert.equal(res.headers.get('referrer-policy'), 'no-referrer');
  assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(res.headers.get('content-security-policy'),
    "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'");
  const page = await res.text();
  assertNoSecret(page, note);
  assert.ok(page.includes(isOtherAccount ? WRONG_ACCOUNT : FAILED), note);
  assert.ok(!page.includes(isOtherAccount ? FAILED : WRONG_ACCOUNT), note);
  assert.deepEqual([...page.matchAll(/<a [^>]*href="([^"]*)"[^>]*>([^<]*)</g)].map(([, href, text]) => [href, text]),
    [['/api/login', isOtherAccount ? 'Use another account' : 'Try again']], note);
  assert.deepEqual(await rows(), [], note);
  return page;
}

/** One failure: its page, and one line with one word at most. */
async function assertFails(res, note, isOtherAccount = false) {
  await assertPage(res, isOtherAccount, note);
  assert.equal(logged.length, 1, note);
  const line = JSON.parse(logged[0]);
  assert.deepEqual(Object.keys(line), ['where', 'why'], note);
  assert.equal(line.where, 'signin');
  assert.match(line.why, /^[a-z_]+$/, note);
  logged = [];
}

// The secrets

test('each secret missing or malformed gives not_set_up on every route, before anything else', async () => {
  const cookie = await openSession(env);
  const wrong = {
    GOOGLE_CLIENT_ID: ['invented', '.apps.googleusercontent.com', 'a b.apps.googleusercontent.com', 'a.b.apps.googleusercontent.com',
      `${SIGN_IN.GOOGLE_CLIENT_ID}\n`, ` ${SIGN_IN.GOOGLE_CLIENT_ID}`, `${SIGN_IN.GOOGLE_CLIENT_ID}.evil.example`, 'aXappsXgoogleusercontentXcom'],
    GOOGLE_CLIENT_SECRET: ['two words', 'line\n', ' lead'],
    ALLOWED_EMAIL: ['lead', 'lead@', '@example.com', 'lead@example.com,other@example.com', 'lead@example.com other@example.com',
      'lead@example.com;other@example.com', 'lead@@example.com', 'Lead <lead@example.com>'],
    APP_ORIGIN: ['app.example', 'http://app.example', `${APP}/`, `${APP}/page`, `${APP}?a`, ` ${APP}`, 'https://APP.example', `${APP}:443`,
      'https://user@app.example', 'null'],
  };
  for (const [name, values] of Object.entries(wrong)) {
    for (const value of [undefined, null, '', '  ', 7, ...values]) {
      const broken = { ...env, [name]: value };
      assert.equal(signInIsSetUp(broken), false, `${name}: ${value}`);
      for (const [method, path] of [['GET', '/api/login'], ['GET', '/api/callback'], ['POST', '/api/logout'], ['GET', '/api/health'], ['POST', '/api/message']]) {
        const res = await worker.fetch(new Request(APP + path, { method, headers: { Cookie: cookie } }), broken);
        await assertError(res, 500, 'not_set_up', `${name}: ${value} ${path}`);
      }
    }
  }
  assert.equal(signInIsSetUp(env), true);
  assert.deepEqual(asked, []);
});

test('an unexpected error answers in JSON without its message', async () => {
  const broken = (error) => ({ ...env, get GOOGLE_CLIENT_ID() { throw error; } });
  await assertError(await worker.fetch(new Request(`${APP}/api/health`), broken(new Error('private text'))), 502, 'clickup_down');
  await assertError(await worker.fetch(new Request(`${APP}/api/health`), broken(new NotSetUp('private text'))), 500, 'not_set_up');
});

// Going to Google

test('login leads to Google with everything it needs, and never tells who may enter', async () => {
  const { url, state, nonce, verifier } = await startLogin();
  assert.equal(url.origin + url.pathname, GOOGLE);
  assert.deepEqual(Object.fromEntries(url.searchParams), {
    response_type: 'code',
    client_id: SIGN_IN.GOOGLE_CLIENT_ID,
    scope: 'openid email',
    redirect_uri: `${APP}/api/callback`,
    state,
    nonce,
    code_challenge: hashOf(verifier),
    code_challenge_method: 'S256',
    prompt: 'select_account',
  });
  assert.doesNotMatch(decodeURIComponent(url.href), /lead@|login_hint/i);
  assert.ok(!url.href.includes(verifier));
  assert.deepEqual(asked, []);
});

test('state, nonce and verifier are 32 random bytes each, new for every login', async () => {
  const logins = [await startLogin(), await startLogin()];
  const values = logins.flatMap(({ state, nonce, verifier }) => [state, nonce, verifier]);
  assert.equal(new Set(values).size, 6);
  for (const value of values) {
    assert.match(value, /^[A-Za-z0-9_-]{43}$/);
    assert.equal(Buffer.from(value, 'base64url').length, 32);
  }
});

test('login and callback answer GET only', async () => {
  const cookie = await openSession(env);
  for (const path of ['/api/login', '/api/callback']) {
    for (const method of ['HEAD', 'POST', 'PUT', 'DELETE']) {
      assert.equal((await get(path, null, { method })).status, 401, `${method} ${path}`);
      assert.equal((await get(path, cookie, { method, headers: OWN })).status, 404, `${method} ${path}`);
    }
  }
});

// Coming back from Google

test('the right account gets in: the session is kept, both cookies are exact, and the page opens', async () => {
  const login = await startLogin();
  googleSays(claimsFor(login));
  const res = await comeBack(login);
  assert.equal(res.status, 302);
  assert.equal(res.headers.get('location'), '/');
  assert.equal(res.headers.get('cache-control'), 'no-store');

  assert.equal(asked.length, 1);
  const [{ url, init }] = asked;
  assert.equal(url, TOKEN);
  assert.equal(init.method, 'POST');
  assert.equal(init.redirect, 'manual');
  const sent = new Request(url, { ...init, signal: undefined });
  assert.match(sent.headers.get('content-type'), /^application\/x-www-form-urlencoded/);
  assert.deepEqual(Object.fromEntries(new URLSearchParams(await sent.text())), {
    code: CODE,
    client_id: SIGN_IN.GOOGLE_CLIENT_ID,
    client_secret: SIGN_IN.GOOGLE_CLIENT_SECRET,
    redirect_uri: `${APP}/api/callback`,
    grant_type: 'authorization_code',
    code_verifier: login.verifier,
  });
  assert.equal(login.url.searchParams.get('code_challenge'), hashOf(login.verifier));

  const cookies = res.headers.getSetCookie();
  assert.equal(cookies.length, 2);
  assert.ok(cookies.includes(LOGIN_CLEARED));
  const [, token, attributes] = /^__Host-lh_session=([^;]+); (.+)$/.exec(cookies.find((one) => one !== LOGIN_CLEARED));
  assert.equal(attributes, `${ATTRIBUTES}; Max-Age=2592000`);
  assert.match(token, /^[A-Za-z0-9_-]{43}$/);
  assert.equal(await health(`__Host-lh_session=${token}`), 200);

  assert.deepEqual(await rows(), [{ token_hash: hashOf(token), email: 'lead@example.com', expires_at: NOW + 30 * DAY }]);
  const { results: tables } = await env.DB.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all();
  for (const { name } of tables) {
    const { results } = await env.DB.prepare(`SELECT * FROM ${name}`).all();
    assert.ok(!JSON.stringify(results).includes(token), `the raw token is in ${name}`);
  }
  assert.deepEqual(logged, []);
});

test('the email is compared trimmed and in lower case, and Google may write its name in two ways', async () => {
  for (const changes of [{ email: ' LEAD@example.COM ' }, { iss: 'accounts.google.com' }, { exp: NOW / 1000 + 1 }]) {
    const login = await startLogin();
    googleSays(claimsFor(login, changes));
    assert.equal((await comeBack(login)).status, 302, JSON.stringify(changes));
  }
  assert.deepEqual((await rows()).map(({ email }) => email), Array(3).fill('lead@example.com'));
});

test('two sign-ins give two different sessions, and a new one removes those that are over', async () => {
  await openSession(env, { token: 'over'.padEnd(43, 'a'), expiresAt: NOW });
  await openSession(env, { token: 'open'.padEnd(43, 'b'), expiresAt: NOW + 1 });
  for (let i = 0; i < 2; i += 1) {
    const login = await startLogin();
    googleSays(claimsFor(login));
    assert.equal((await comeBack(login)).status, 302);
  }
  const hashes = (await rows()).map((row) => row.token_hash);
  assert.equal(new Set(hashes).size, 3);
  assert.ok(!hashes.includes(hashOf('over'.padEnd(43, 'a'))));
  assert.ok(hashes.includes(hashOf('open'.padEnd(43, 'b'))));
});

test('Google is not asked when the way back is wrong', async () => {
  const login = await startLogin();
  const other = await startLogin();
  googleSays(claimsFor(login));
  const good = { state: login.state, code: CODE };
  const value = login.cookie.split('=')[1];
  const cases = {
    'no state': [{ code: CODE }, login.cookie],
    'empty state': [{ ...good, state: '' }, login.cookie],
    'state of another login': [{ ...good, state: other.state }, login.cookie],
    'state in other letters': [{ ...good, state: `${login.state}x` }, login.cookie],
    'no code': [{ state: login.state }, login.cookie],
    'empty code': [{ ...good, code: '' }, login.cookie],
    'an error': [{ state: login.state, error: 'access_denied private' }, login.cookie],
    'an error beside a code': [{ ...good, error: 'private' }, login.cookie],
    'an empty error': [{ ...good, error: '' }, login.cookie],
    'nothing at all': [{}, null],
    'no cookie': [good, null],
    'cookie of another login': [good, other.cookie],
    'empty cookie': [{ ...good, state: '' }, '__Host-lh_login='],
    'undefined twice': [{ code: CODE, state: 'undefined' }, '__Host-lh_login=undefined'],
    'two parts': [good, `__Host-lh_login=${value.split('.').slice(0, 2).join('.')}`],
    'four parts': [good, `${login.cookie}.${login.state}`],
    'a short part': [good, login.cookie.slice(0, -1)],
    'a wrong letter': [good, `${login.cookie.slice(0, -1)}!`],
    'quotes': [good, `__Host-lh_login="${value}"`],
    'another name': [good, `lh_login=${value}`],
    'a name that ends like ours': [good, `x${login.cookie}`],
    'the cookie twice': [good, `${login.cookie}; ${login.cookie}`],
    'two cookies': [good, `${login.cookie}; a=b; ${other.cookie}`],
  };
  for (const [name, [query, cookie]] of Object.entries(cases)) await assertFails(await callback(query, cookie), name);
  assert.deepEqual(asked, []);
  assert.equal((await comeBack(login)).status, 302, 'and with everything right it is');
});

test('each claim that is wrong alone keeps the door closed', async () => {
  const s = NOW / 1000;
  const cases = {
    'wrong iss': { iss: 'https://accounts.google.com.evil.example' },
    'iss over http': { iss: 'http://accounts.google.com' },
    'no iss': { iss: undefined },
    'iss as a list': { iss: ['https://accounts.google.com'] },
    'wrong aud': { aud: 'another.apps.googleusercontent.com' },
    'aud as a list': { aud: [SIGN_IN.GOOGLE_CLIENT_ID] },
    'no aud': { aud: undefined },
    'expired by 1 s': { exp: s - 1 },
    'expiring now': { exp: s },
    'no exp': { exp: undefined },
    'exp as text': { exp: String(s + 600) },
    'wrong nonce': { nonce: 'a'.repeat(43) },
    'no nonce': { nonce: undefined },
    'email not verified': { email_verified: false },
    'email verified as text': { email_verified: 'true' },
    'email verified as a number': { email_verified: 1 },
    'nothing about the email being verified': { email_verified: undefined },
    'no email': { email: undefined },
    'empty email': { email: ' ' },
    'email as a list': { email: ['lead@example.com'] },
    'another account, not verified': { email: OTHER, email_verified: false },
    'another account, wrong nonce': { email: OTHER, nonce: 'a'.repeat(43) },
  };
  for (const [name, changes] of Object.entries(cases)) {
    const login = await startLogin();
    googleSays(claimsFor(login, changes));
    await assertFails(await comeBack(login), name);
    assert.equal(asked.length, 1, name);
  }
  const login = await startLogin();
  googleGives({ id_token: idToken(JSON.stringify(claimsFor(login, { exp: 0 })).replace('"exp":0', '"exp":1e999')) });
  await assertFails(await comeBack(login), 'endless exp');
});

test('another Google account is told so, and nothing more', async () => {
  for (const email of [OTHER, 'lead@example.com.evil.example', 'xlead@example.com', 'le.ad@example.com']) {
    const login = await startLogin();
    googleSays(claimsFor(login, { email }));
    await assertFails(await comeBack(login), email, true);
  }
});

test('Google down, redirecting, refusing or answering nonsense keeps the door closed', async () => {
  const login = await startLogin();
  const token = idToken(claimsFor(login));
  const [head, payload, signature] = token.split('.');
  const good = JSON.stringify({ id_token: token });
  const cases = {
    'no connection': () => { throw new TypeError('private text'); },
    'redirect': new Response(null, { status: 302, headers: { Location: 'https://evil.example/private' } }),
    '201': new Response(good, { status: 201 }),
    '400': new Response('{"error":"invalid_grant","error_description":"private"}', { status: 400 }),
    '500': new Response(good, { status: 500 }),
    'not JSON': new Response('<html>private</html>'),
    'empty': new Response(''),
    'null': new Response('null'),
    'no id_token': { access_token: 'private' },
    'id_token as a number': { id_token: 7 },
    'id_token as a list': { id_token: [token] },
    'two parts': { id_token: `${head}.${payload}` },
    'four parts': { id_token: `${token}.${signature}` },
    'payload not base64url': { id_token: `${head}.***.${signature}` },
    'payload not JSON': { id_token: `${head}.${b64('private')}.${signature}` },
    'payload null': { id_token: `${head}.${b64('null')}.${signature}` },
    'body that breaks': () => new Response(new ReadableStream({ pull(controller) { controller.error(new Error('private')); } })),
  };
  for (const [name, answer] of Object.entries(cases)) {
    googleGives(answer);
    await assertFails(await comeBack(login), name);
    assert.equal(asked.length, 1, name);
  }
});

test('a byte that is not UTF-8 closes the door, with every claim right', async () => {
  const login = await startLogin();
  const withByte = (byte) => {
    const bytes = Buffer.from(JSON.stringify(claimsFor(login, { extra: '#' })));
    bytes[bytes.lastIndexOf('#')] = byte;
    return { id_token: `a.${bytes.toString('base64url')}.c` };
  };
  googleGives(withByte(0xff));
  await assertFails(await comeBack(login));
  googleGives(withByte(0x41));
  assert.equal((await comeBack(login)).status, 302);
});

test('the body of a refused answer is cancelled', async () => {
  const login = await startLogin();
  let cancelled = 0;
  googleGives(() => new Response(new ReadableStream({ cancel() { cancelled += 1; } }), { status: 503 }));
  await assertFails(await comeBack(login));
  assert.equal(cancelled, 1);
});

test('a slow Google is given up after 5 s, its body too', async () => {
  const login = await startLogin();
  const slowBody = (signal) => new Response(new ReadableStream({
    start(controller) { signal.addEventListener('abort', () => controller.error(signal.reason)); },
  }));
  const noAnswer = (signal) => new Promise((resolve, reject) => { signal.addEventListener('abort', () => reject(signal.reason)); });
  for (const slow of [noAnswer, slowBody]) {
    const timer = new AbortController();
    const timeout = mock.method(AbortSignal, 'timeout', () => timer.signal);
    googleGives((init) => {
      assert.equal(init.signal, timer.signal);
      setTimeout(() => timer.abort(new DOMException('private', 'TimeoutError')), 5);
      return slow(init.signal);
    });
    await assertFails(await comeBack(login), slow.name);
    assert.deepEqual(timeout.mock.calls.map((call) => call.arguments), [[5000]]);
    timeout.mock.restore();
  }
});

test('a session that could not be stored is not a sign-in', async () => {
  const login = await startLogin();
  googleSays(claimsFor(login));
  await env.DB.prepare('ALTER TABLE sessions RENAME COLUMN email TO mail').run();
  await assertFails(await comeBack(login));
});

// The session

test('readSession knows only an open session of the one allowed email', async () => {
  const read = (cookie, now = NOW) => readSession(new Request(APP, { headers: cookie ? { Cookie: cookie } : {} }), env, now);
  const closed = { ok: false };
  const cookie = await openSession(env, { expiresAt: NOW + 1000 });
  const token = cookie.split('=')[1];
  assert.deepEqual(await read(cookie), { ok: true, email: 'lead@example.com' });
  assert.deepEqual(await read(`a=b; ${cookie}; c="d"`), { ok: true, email: 'lead@example.com' });
  assert.equal((await read(`x${cookie}; ${cookie}`)).ok, true, 'beside a name that ends like ours');
  assert.equal((await read(cookie, NOW + 999)).ok, true);
  assert.deepEqual(await read(cookie, NOW + 1000), closed, 'over');
  const wrong = {
    'no cookie': null,
    'unknown': `__Host-lh_session=${'u'.repeat(43)}`,
    'one letter changed': `${cookie.slice(0, -1)}y`,
    'one letter more': `${cookie}x`,
    'one letter less': cookie.slice(0, -1),
    'its hash': `__Host-lh_session=${hashOf(token)}`,
    'empty': '__Host-lh_session=',
    'quotes': `__Host-lh_session="${token}"`,
    'another name': `lh_session=${token}`,
    'a name that ends like ours': `x${cookie}`,
    'the name in small letters': `__host-lh_session=${token}`,
    'twice the same': `${cookie}; ${cookie}`,
    'beside a wrong one': `${cookie}; __Host-lh_session=x`,
    'beside an empty one': `__Host-lh_session=; ${cookie}`,
  };
  for (const [name, value] of Object.entries(wrong)) assert.deepEqual(await read(value), closed, name);

  env.ALLOWED_EMAIL = OTHER;
  assert.deepEqual(await read(cookie), closed, 'its email is no longer allowed');
});

test('the session ends 30 days after the sign-in, however much it is used', async () => {
  const cookie = await openSession(env);
  mock.timers.setTime(NOW + 30 * DAY - 1);
  assert.equal(await health(cookie), 200);
  mock.timers.setTime(NOW + 30 * DAY);
  assert.equal(await health(cookie), 401);
});

test('every route is 401 without a session, unknown ones and writes too', async () => {
  const over = await openSession(env, { expiresAt: NOW });
  const stranger = await openSession(env, { token: 'stranger'.padEnd(43, 'x'), email: OTHER });
  const routes = [
    'GET /api/health', 'GET /api/store', 'GET /api/read/members', 'GET /api/read/timer?user=1', 'GET /api/read/nothing',
    'POST /api/message', 'POST /api/leave/answer', 'POST /api/leave/log', 'POST /api/day/dismiss', 'POST /api/rules/skip', 'PUT /api/settings',
    'GET /api/logout', 'PUT /api/logout', 'GET /api/nothing', 'GET /api/login/', 'GET /api/callback/', 'DELETE /api/health', 'GET /',
    'HEAD /api/store', 'HEAD /api/read/members', 'OPTIONS /api/store',
  ];
  for (const cookie of [null, over, stranger, '__Host-lh_session=x']) {
    for (const route of routes) {
      const [method, path] = route.split(' ');
      const isRead = method === 'GET' || method === 'HEAD';
      const headers = isRead ? {} : OWN;
      await assertError(await get(path, cookie, { method, headers, ...(!isRead && { body: '{}' }) }), 401, 'signed_out', `${route} ${cookie}`);
    }
  }
  assert.deepEqual(asked, []);
});

test('with a session, health answers, unknown routes are not found, and writes pass the guard before any route', async () => {
  const cookie = await openSession(env);
  const res = await get('/api/health', cookie);
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { ok: true });
  assert.equal(res.headers.get('cache-control'), 'no-store');
  for (const path of ['/api/nothing', '/api/', '/api/health/', '/clickup/user', '/health']) {
    await assertError(await get(path, cookie), 404, 'not_found', path);
  }
  for (const method of ['POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']) {
    const send = (headers) => get('/api/health', cookie, { method, headers });
    await assertError(await send({}), 403, 'refused');
    await assertError(await send({ ...OWN, 'Content-Type': 'text/plain' }), 415, 'bad_request');
    await assertError(await send(OWN), 404, 'not_found');
  }
});

test('a store that fails lets nobody in', async () => {
  const cookie = await openSession(env);
  env.DB = { prepare() { throw new Error(`private ${cookie}`); } };
  secrets.push(cookie.split('=')[1]);
  await assertError(await get('/api/health', cookie), 502, 'clickup_down');
});

// Signing out

const signOut = (cookie, headers = OWN) => get('/api/logout', cookie, { method: 'POST', headers, body: '{}' });

async function assertSignedOut(res, note) {
  assert.equal(res.status, 200, note);
  assert.deepEqual(await res.json(), { ok: true }, note);
  assert.deepEqual(res.headers.getSetCookie(), [SESSION_CLEARED], note);
  assert.equal(res.headers.get('cache-control'), 'no-store', note);
}

test('signing out makes the old cookie useless, and leaves the other device alone', async () => {
  const cookie = await openSession(env);
  const other = await openSession(env, { token: 'other-device'.padEnd(43, 'x') });
  await assertSignedOut(await signOut(cookie));
  assert.equal(await health(cookie), 401);
  assert.equal(await health(other), 200);
  assert.equal((await rows()).length, 1);
});

test('signing out works without a valid session', async () => {
  const over = await openSession(env, { expiresAt: NOW });
  for (const cookie of [null, '__Host-lh_session=x', `__Host-lh_session=${'u'.repeat(43)}`, over]) {
    await assertSignedOut(await signOut(cookie), String(cookie));
  }
  assert.deepEqual(await rows(), []);
});

test('another site cannot sign anyone out', async () => {
  const cookie = await openSession(env);
  for (const [status, changes] of [[403, { Origin: 'https://evil.example' }], [403, { 'Sec-Fetch-Site': 'cross-site' }], [415, { 'Content-Type': 'text/plain' }]]) {
    const res = await signOut(cookie, { ...OWN, ...changes });
    assert.equal(res.status, status);
    assert.deepEqual(res.headers.getSetCookie(), []);
  }
  assert.equal(await health(cookie), 200);
});

test('a session that could not be removed is an error, and the cookie stays', async () => {
  const cookie = await openSession(env);
  const real = env.DB;
  env.DB = { prepare() { throw new Error('private text'); } };
  const res = await signOut(cookie);
  assert.deepEqual(res.headers.getSetCookie(), []);
  await assertError(res, 502, 'clickup_down');
  env.DB = real;
  assert.equal(await health(cookie), 200);
});
