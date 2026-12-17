import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { handleRequest, __resetForTests } from '../src/index.js';
import { sha256Hex } from '../src/auth.js';

const APP = 'https://app.example';
const TOKEN = 'lh_test_token';
let env;
let calls;
const realFetch = globalThis.fetch;

function upstream(status = 200, body = { ok: 1 }, headers = {}) {
  globalThis.fetch = async (url, init) => {
    calls.push({ url: String(url), init });
    return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });
  };
}

function get(path, { token = TOKEN, origin = APP, method = 'GET', headers = {} } = {}) {
  const h = { ...headers };
  if (token) h.Authorization = `Bearer ${token}`;
  if (origin) h.Origin = origin;
  return handleRequest(new Request(`https://api.example${path}`, { method, headers: h }), env);
}

beforeEach(async () => {
  __resetForTests();
  calls = [];
  env = {
    CLICKUP_API_KEY: 'pk_YOUR_KEY',
    ACCESS_TOKEN_SHA256: await sha256Hex(TOKEN),
    CLICKUP_TEAM_ID: '20000001',
    ALLOWED_ORIGINS: `${APP}, https://other.example/`,
    CACHE_SECONDS: '10',
  };
  upstream();
});
afterEach(() => { globalThis.fetch = realFetch; });

test('forwards an allowed GET with the server key, not the browser token', async () => {
  const res = await get('/clickup/team/20000001/time_entries?start_date=1&end_date=2', {
    headers: { Cookie: 'x=1', 'X-Extra': 'y' },
  });
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { ok: 1 });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://api.clickup.com/api/v2/team/20000001/time_entries?start_date=1&end_date=2');
  assert.equal(calls[0].init.method, 'GET');
  assert.deepEqual(Object.keys(calls[0].init.headers).sort(), ['Accept', 'Authorization']);
  assert.equal(calls[0].init.headers.Authorization, 'pk_YOUR_KEY');
  assert.equal(res.headers.get('access-control-allow-origin'), APP);
});

test('refuses writes, unknown paths, other workspaces and missing tokens without calling ClickUp', async () => {
  for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
    assert.equal((await get('/clickup/task/abc', { method })).status, 405, method);
  }
  assert.equal((await get('/clickup/task/abc/comment')).status, 404);
  assert.equal((await get('/clickup/team/30000003/task')).status, 403);
  assert.equal((await get('/clickup/user', { token: null })).status, 401);
  assert.equal((await get('/clickup/user', { token: 'lh_wrong' })).status, 401);
  assert.equal(calls.length, 0);
});

test('CORS: preflight for the app, 403 for other sites, no CORS header without Origin', async () => {
  const pre = await get('/clickup/user', { method: 'OPTIONS', token: null });
  assert.equal(pre.status, 204);
  assert.equal(pre.headers.get('access-control-allow-origin'), APP);
  assert.match(pre.headers.get('access-control-allow-headers'), /Authorization/);

  const trailingSlashOrigin = await get('/health', { origin: 'https://other.example' });
  assert.equal(trailingSlashOrigin.status, 200);

  assert.equal((await get('/clickup/user', { origin: 'https://evil.example' })).status, 403);
  const noOrigin = await get('/clickup/user', { origin: null });
  assert.equal(noOrigin.status, 200);
  assert.equal(noOrigin.headers.get('access-control-allow-origin'), null);
});

test('/api/config returns the workspace ID only after sign-in', async () => {
  assert.equal((await get('/api/config', { token: null })).status, 401);
  const res = await get('/api/config');
  assert.deepEqual(await res.json(), { teamId: '20000001' });
});

test('/health says whether the server is set up and needs no token', async () => {
  assert.deepEqual(await (await get('/health', { token: null })).json(), { ok: true, setUp: true });
  env.CLICKUP_API_KEY = '';
  assert.deepEqual(await (await get('/health', { token: null })).json(), { ok: true, setUp: false });
  assert.equal((await get('/clickup/user')).status, 500);
});

test('passes ClickUp errors and rate-limit headers through, and does not cache them', async () => {
  upstream(429, { err: 'Rate limit reached' }, { 'retry-after': '30', 'x-ratelimit-remaining': '0' });
  const res = await get('/clickup/user');
  assert.equal(res.status, 429);
  assert.equal(res.headers.get('retry-after'), '30');
  assert.equal(res.headers.get('x-ratelimit-remaining'), '0');
  await get('/clickup/user');
  assert.equal(calls.length, 2);
});

test('maps a network failure to 502', async () => {
  globalThis.fetch = async () => { throw new TypeError('fetch failed'); };
  const res = await get('/clickup/user');
  assert.equal(res.status, 502);
});

test('identical requests share one ClickUp answer for CACHE_SECONDS', async () => {
  await get('/clickup/team/20000001/time_entries/current?assignee=1');
  const second = await get('/clickup/team/20000001/time_entries/current?assignee=1');
  assert.equal(second.headers.get('x-lighthouse-cache'), 'hit');
  await get('/clickup/team/20000001/time_entries/current?assignee=2');
  assert.equal(calls.length, 2);
  env.CACHE_SECONDS = '0';
  await get('/clickup/team/20000001/time_entries/current?assignee=3');
  await get('/clickup/team/20000001/time_entries/current?assignee=3');
  assert.equal(calls.length, 4);
});

test('blocks an address after repeated wrong tokens', async () => {
  for (let i = 0; i < 10; i++) await get('/clickup/user', { token: 'lh_wrong', headers: { 'cf-connecting-ip': '198.51.100.7' } });
  const res = await get('/clickup/user', { headers: { 'cf-connecting-ip': '198.51.100.7' } });
  assert.equal(res.status, 429);
});
