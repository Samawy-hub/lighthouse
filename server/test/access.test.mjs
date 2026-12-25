import { test, before, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { verifyAccess, resetKeys } from '../src/access.js';
import { NotSetUp } from '../src/config.js';
import worker from '../src/index.js';

const APP = 'https://app.example';
const ISS = 'https://invented-team.cloudflareaccess.com';
const CERTS = `${ISS}/cdn-cgi/access/certs`;
const AUD = 'aud-of-the-app';
const NOW = Date.parse('2026-12-20T10:00Z');
const REFUSED = { ok: false, status: 403 };
const HOUR = 3600_000;

const env = { ACCESS_TEAM: 'invented-team', ACCESS_AUD: AUD, ALLOWED_EMAIL: 'Lead@Example.com', APP_ORIGIN: APP };
const realFetch = globalThis.fetch;

let pair;
let otherPair;
let jwk;
let otherJwk;

before(async () => {
  const rsa = { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' };
  pair = await crypto.subtle.generateKey(rsa, true, ['sign', 'verify']);
  otherPair = await crypto.subtle.generateKey(rsa, true, ['sign', 'verify']);
  jwk = { ...(await crypto.subtle.exportKey('jwk', pair.publicKey)), kid: 'k1' };
  otherJwk = { ...(await crypto.subtle.exportKey('jwk', otherPair.publicKey)), kid: 'k2' };
});
beforeEach(() => resetKeys());
afterEach(() => { globalThis.fetch = realFetch; });

const b64 = (value) => Buffer.from(typeof value === 'string' ? value : JSON.stringify(value)).toString('base64url');

function claimsAt(now, changes = {}) {
  const s = Math.floor(now / 1000);
  return { iss: ISS, aud: [AUD], email: 'lead@example.com', iat: s - 60, nbf: s - 60, exp: s + 600, ...changes };
}

async function signRaw(head, payload, key = pair.privateKey) {
  const signature = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(`${head}.${payload}`));
  return `${head}.${payload}.${Buffer.from(signature).toString('base64url')}`;
}
const sign = (changes, { header = {}, now = NOW, key } = {}) =>
  signRaw(b64({ alg: 'RS256', kid: 'k1', ...header }), b64(claimsAt(now, changes)), key);

function request(token, path = '/api/health', { method = 'GET', headers = {} } = {}) {
  return new Request(APP + path, { method, headers: { ...(token ? { 'Cf-Access-Jwt-Assertion': token } : {}), ...headers } });
}

/** A key source that counts how often it is asked. */
function keySource(...keys) {
  const source = async () => {
    source.calls++;
    if (source.fails) throw new Error('unreachable');
    return source.keys;
  };
  return Object.assign(source, { calls: 0, fails: false, keys: keys.length ? keys : [jwk] });
}
const check = (token, now = NOW, source = keySource()) => verifyAccess(request(token), env, now, source);

test('no header is refused', async () => {
  assert.deepEqual(await check(null), REFUSED);
});

test('a good token passes, with the email in lower case', async () => {
  assert.deepEqual(await check(await sign({ email: 'LEAD@example.COM' })), { ok: true, email: 'lead@example.com' });
  assert.equal((await check(await sign({ aud: AUD }))).ok, true, 'aud as a string');
  assert.equal((await check(await sign({ aud: ['another', AUD] }))).ok, true, 'aud among several');
  assert.equal((await check(await sign({ nbf: undefined }))).ok, true, 'nbf is optional');
});

test('wrong claims are refused', async () => {
  const s = NOW / 1000;
  const cases = {
    'other email': { email: 'other@example.com' },
    'no email': { email: undefined },
    'email as a list': { email: ['lead@example.com'] },
    'wrong aud': { aud: ['another'] },
    'aud that only contains ours': { aud: `${AUD}-2` },
    'no aud': { aud: undefined },
    'wrong iss': { iss: 'https://other-team.cloudflareaccess.com' },
    'no iss': { iss: undefined },
    'expired by 1 s': { exp: s - 1 },
    'expiring now': { exp: s },
    'exp missing': { exp: undefined },
    'exp as text': { exp: String(s + 600) },
    'nbf in the future': { nbf: s + 1 },
    'nbf as text': { nbf: String(s - 60) },
  };
  for (const [name, changes] of Object.entries(cases)) {
    assert.deepEqual(await check(await sign(changes)), REFUSED, name);
  }
  const endless = JSON.stringify(claimsAt(NOW, { exp: 0 })).replace('"exp":0', '"exp":1e999');
  assert.deepEqual(await check(await signRaw(b64({ alg: 'RS256', kid: 'k1' }), b64(endless))), REFUSED, 'endless exp');
});

test('exp and nbf have no leeway', async () => {
  const s = NOW / 1000;
  assert.equal((await check(await sign({ exp: s + 1, nbf: s }))).ok, true);
});

test('any alg but RS256 is refused', async () => {
  for (const alg of ['none', 'None', 'HS256', 'RS512', 'rs256', undefined, ['RS256']]) {
    assert.deepEqual(await check(await sign({}, { header: { alg } })), REFUSED, String(alg));
  }
  const unsigned = `${b64({ alg: 'none', kid: 'k1' })}.${b64(claimsAt(NOW))}.`;
  assert.deepEqual(await check(unsigned), REFUSED, 'unsigned');
});

test('a changed payload or another signer is refused', async () => {
  const [head, , signature] = (await sign({ email: 'other@example.com' })).split('.');
  assert.deepEqual(await check(`${head}.${b64(claimsAt(NOW))}.${signature}`), REFUSED);
  assert.deepEqual(await check(await sign({}, { key: otherPair.privateKey })), REFUSED);
});

test('malformed tokens are refused, never thrown', async () => {
  const good = await sign({});
  const [head, payload, signature] = good.split('.');
  const bad = [
    'x', '..', '...', `${head}.${payload}`, `${good}.${signature}`, `${head}.${payload}.`, `${head}.${payload}.***`,
    `${head}.${payload}.A`, `***.${payload}.${signature}`, `${b64('not json')}.${payload}.${signature}`,
    `${b64('null')}.${payload}.${signature}`, `${good}, ${good}`,
    await signRaw(head, b64('not json')), await signRaw(head, b64('null')), await signRaw(head, '***'),
    await signRaw(head, Buffer.from([0xff, 0xfe]).toString('base64url')),
  ];
  for (const token of bad) assert.deepEqual(await check(token), REFUSED, token.slice(0, 40));
});

test('an unknown kid fetches the keys again once, and not again within a minute', async () => {
  const source = keySource();
  const good = await sign({});
  const unknown = await sign({}, { header: { kid: 'k2' }, key: otherPair.privateKey });
  assert.equal((await check(good, NOW, source)).ok, true);
  assert.equal(source.calls, 1);

  assert.deepEqual(await check(unknown, NOW, source), REFUSED);
  assert.equal(source.calls, 2);
  const third = await sign({}, { header: { kid: 'k3' } });
  assert.deepEqual(await check(third, NOW + 59_000, source), REFUSED);
  assert.equal(source.calls, 2);

  source.keys = [jwk, otherJwk];
  assert.equal((await check(unknown, NOW + 60_000, source)).ok, true, 'a new key is picked up');
  assert.equal(source.calls, 3);
});

test('a missing kid never matches a key without a kid', async () => {
  const { kid, ...noKid } = jwk;
  assert.deepEqual(await check(await sign({}, { header: { kid: undefined } }), NOW, keySource(noKid)), REFUSED);
});

test('keys are kept for an hour', async () => {
  const source = keySource();
  const token = await sign({ exp: NOW / 1000 + 9000 });
  await check(token, NOW, source);
  await check(token, NOW + HOUR - 1, source);
  assert.equal(source.calls, 1);
  assert.equal((await check(token, NOW + HOUR, source)).ok, true);
  assert.equal(source.calls, 2);
});

test('keys that cannot be fetched never open access', async () => {
  const good = await sign({ exp: NOW / 1000 + 9000 });
  const source = keySource();
  source.fails = true;
  assert.deepEqual(await check(good, NOW, source), REFUSED);
  for (const keys of [null, undefined, {}, [], [null], [{ ...jwk, kty: 'EC' }]]) {
    assert.deepEqual(await check(good, NOW, Object.assign(keySource(), { keys })), REFUSED, JSON.stringify(keys));
  }
  source.fails = false;
  assert.equal((await check(good, NOW, source)).ok, true, 'works again at once when the keys come back');
  source.fails = true;
  assert.deepEqual(await check(good, NOW + HOUR, source), REFUSED, 'keys older than an hour are not trusted');
});

test('a failed or empty refetch keeps the good keys', async () => {
  const source = keySource();
  const good = await sign({});
  const unknown = await sign({}, { header: { kid: 'k2' } });
  await check(good, NOW, source);
  source.fails = true;
  assert.deepEqual(await check(unknown, NOW, source), REFUSED);
  source.fails = false;
  source.keys = [];
  assert.deepEqual(await check(unknown, NOW + 60_000, source), REFUSED);
  assert.equal(source.calls, 3);
  assert.equal((await check(good, NOW + 60_000, source)).ok, true);
  assert.equal(source.calls, 3);
});

test('verifyAccess on its own is closed when a secret is missing', async () => {
  for (const aud of [undefined, '']) {
    const token = await sign({ aud });
    assert.deepEqual(await verifyAccess(request(token), { ...env, ACCESS_AUD: aud }, NOW, keySource()), REFUSED);
  }
});

// The router, with the keys coming from a stubbed fetch.

let asked;
function certs(status = 200) {
  asked = [];
  globalThis.fetch = async (url) => {
    asked.push(String(url));
    return new Response(JSON.stringify({ keys: [jwk] }), { status });
  };
}
const signNow = (changes) => sign(changes, { now: Date.now() });

async function assertError(res, status, code) {
  assert.equal(res.status, status);
  assert.deepEqual(await res.json(), { error: { code } });
  assert.equal(res.headers.get('cache-control'), 'no-store');
}

test('GET /api/health and GET /api/login answer the one allowed person', async () => {
  certs();
  const token = await signNow();
  const health = await worker.fetch(request(token), env);
  assert.equal(health.status, 200);
  assert.deepEqual(await health.json(), { ok: true });
  assert.equal(health.headers.get('cache-control'), 'no-store');
  assert.deepEqual(asked, [CERTS]);

  const login = await worker.fetch(request(token, '/api/login'), env);
  assert.equal(login.status, 302);
  assert.equal(login.headers.get('location'), '/');
  assert.equal(login.headers.get('cache-control'), 'no-store');
});

test('without a good token every route is refused, unknown ones and writes too', async () => {
  certs();
  const stranger = await signNow({ email: 'other@example.com' });
  for (const token of [null, stranger]) {
    for (const path of ['/api/health', '/api/login', '/api/nothing', '/']) {
      await assertError(await worker.fetch(request(token, path), env), 403, 'refused');
    }
    await assertError(await worker.fetch(request(token, '/api/health', { method: 'POST' }), env), 403, 'refused');
  }
});

test('keys that Access does not give leave the router closed', async () => {
  certs(500);
  await assertError(await worker.fetch(request(await signNow()), env), 403, 'refused');
  globalThis.fetch = async () => { throw new TypeError('fetch failed'); };
  await assertError(await worker.fetch(request(await signNow()), env), 403, 'refused');
});

test('a missing, blank or malformed Access secret answers not_set_up', async () => {
  certs();
  const token = await signNow();
  for (const name of ['ACCESS_TEAM', 'ACCESS_AUD', 'ALLOWED_EMAIL', 'APP_ORIGIN']) {
    for (const value of [undefined, '', '  ']) {
      await assertError(await worker.fetch(request(token), { ...env, [name]: value }), 500, 'not_set_up');
    }
  }
  for (const team of ['Invented-Team', 'evil.example/', 'invented-team\n', 'a b']) {
    await assertError(await worker.fetch(request(token), { ...env, ACCESS_TEAM: team }), 500, 'not_set_up');
  }
  assert.deepEqual(asked, []);
});

test('unknown routes are not found', async () => {
  certs();
  const token = await signNow();
  for (const path of ['/api/nothing', '/api/', '/api/health/', '/clickup/user', '/health']) {
    await assertError(await worker.fetch(request(token, path), env), 404, 'not_found');
  }
});

test('writes pass the guard before any route', async () => {
  certs();
  const token = await signNow();
  const own = { Origin: APP, 'Sec-Fetch-Site': 'same-origin', 'Content-Type': 'application/json' };
  for (const method of ['POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']) {
    const send = (headers) => worker.fetch(request(token, '/api/health', { method, headers }), env);
    await assertError(await send({}), 403, 'refused');
    await assertError(await send({ ...own, 'Content-Type': 'text/plain' }), 415, 'bad_request');
    await assertError(await send(own), 404, 'not_found');
  }
});

test('an unexpected error answers in JSON without its message', async () => {
  const broken = (error) => ({ ...env, get ACCESS_TEAM() { throw error; } });
  await assertError(await worker.fetch(request(null), broken(new Error('private text'))), 502, 'clickup_down');
  await assertError(await worker.fetch(request(null), broken(new NotSetUp('private text'))), 500, 'not_set_up');
});
