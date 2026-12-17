import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkAccess, sha256Hex, timingSafeEqual, bearerToken, createFailureLimiter } from '../src/auth.js';

const req = (auth) => new Request('https://api.example/clickup/user', { headers: auth ? { Authorization: auth } : {} });

test('sha256Hex matches a known value', async () => {
  assert.equal(await sha256Hex('abc'), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
});

test('timingSafeEqual compares whole strings', () => {
  assert.equal(timingSafeEqual('abcd', 'abcd'), true);
  assert.equal(timingSafeEqual('abcd', 'abce'), false);
  assert.equal(timingSafeEqual('abcd', 'abc'), false);
  assert.equal(timingSafeEqual('', ''), true);
});

test('bearerToken reads only a Bearer header', () => {
  assert.equal(bearerToken(req('Bearer lh_x')), 'lh_x');
  assert.equal(bearerToken(req('pk_raw_key')), null);
  assert.equal(bearerToken(req()), null);
});

test('checkAccess accepts the right token and refuses others', async () => {
  const env = { ACCESS_TOKEN_SHA256: await sha256Hex('lh_right') };
  assert.deepEqual(await checkAccess(req('Bearer lh_right'), env), { ok: true });
  assert.equal((await checkAccess(req('Bearer lh_wrong'), env)).status, 401);
  assert.equal((await checkAccess(req(), env)).status, 401);
});

test('checkAccess fails closed when the server has no token hash', async () => {
  assert.equal((await checkAccess(req('Bearer anything'), {})).status, 500);
  assert.equal((await checkAccess(req('Bearer anything'), { ACCESS_TOKEN_SHA256: 'short' })).status, 500);
});

test('failure limiter blocks after max failures inside the window', () => {
  const l = createFailureLimiter({ max: 3, windowMs: 1000 });
  for (let i = 0; i < 3; i++) l.fail('ip', 0);
  assert.equal(l.blocked('ip', 500), true);
  assert.equal(l.blocked('other', 500), false);
  assert.equal(l.blocked('ip', 1500), false);
});
