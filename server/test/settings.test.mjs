import { test, before, beforeEach, afterEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import { openD1 } from './d1.mjs';
import { resetKeys } from '../src/access.js';
import { withDefaults } from '../../src/rules/settings.js';
import worker from '../src/index.js';

const APP = 'https://app.example';
const ISS = 'https://invented-team.cloudflareaccess.com';
const KEY = 'pk_test_invented';
const NOW = Date.parse('2026-12-20T10:00Z');
const OWNER = '770001';
const NOUR = '770002';
const NEW = '770003'; // in the workspace, not in the settings yet
const GONE = '770004'; // saved, no longer in the workspace
const STRANGER = '770009';
const FIELDS = ['action', 'project', 'bookTitle', 'leaveStart', 'leaveEnd', 'leaveType', 'supervisor'];
const CONFIG = {
  team: '880100',
  owner: OWNER,
  people: [OWNER, NOUR],
  fields: Object.fromEntries(FIELDS.map((name) => [name, `field-${name}`])),
  lists: [{ key: 'covers', id: '990201', name: 'Covers', kind: 'services', waiting: [] }],
};
const OWN = { Origin: APP, 'Sec-Fetch-Site': 'same-origin', 'Content-Type': 'application/json' };

const realFetch = globalThis.fetch;
let token;
let jwk;
let env;
let asked;
let teams;

const b64 = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');

before(async () => {
  const rsa = { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' };
  const pair = await crypto.subtle.generateKey(rsa, true, ['sign', 'verify']);
  jwk = { ...(await crypto.subtle.exportKey('jwk', pair.publicKey)), kid: 'k1' };
  const claims = { iss: ISS, aud: ['aud-of-the-app'], email: 'lead@example.com', exp: NOW / 1000 + 3600 };
  const signed = `${b64({ alg: 'RS256', kid: 'k1' })}.${b64(claims)}`;
  const signature = await crypto.subtle.sign(rsa.name, pair.privateKey, new TextEncoder().encode(signed));
  token = `${signed}.${Buffer.from(signature).toString('base64url')}`;
});

beforeEach(async () => {
  resetKeys();
  mock.timers.enable({ apis: ['Date'], now: NOW });
  env = {
    ACCESS_TEAM: 'invented-team', ACCESS_AUD: 'aud-of-the-app', ALLOWED_EMAIL: 'lead@example.com', APP_ORIGIN: APP,
    DB: openD1(), CLICKUP_API_KEY: KEY, CLICKUP_CONFIG: JSON.stringify(CONFIG),
  };
  asked = [];
  const members = [OWNER, NOUR, NEW].map((id) => ({ user: { id: Number(id), username: 'Invented Person' } }));
  teams = () => Response.json({ teams: [{ id: CONFIG.team, members }] });
  globalThis.fetch = async (address, init) => {
    if (String(address).startsWith(ISS)) return Response.json({ keys: [jwk] });
    asked.push(`${init.method} ${new URL(address).pathname}`);
    return teams();
  };
});

afterEach(() => {
  mock.restoreAll();
  mock.timers.reset();
  globalThis.fetch = realFetch;
});

const PEOPLE = { [OWNER]: { show: true }, [NOUR]: { show: true }, [GONE]: { show: true } };
const settings = (more = {}) => withDefaults({ people: PEOPLE, ...more });

async function put(body, headers = { ...OWN, 'Cf-Access-Jwt-Assertion': token }) {
  const text = typeof body === 'string' ? body : JSON.stringify(body);
  const res = await worker.fetch(new Request(`${APP}/api/settings`, { method: 'PUT', headers, body: text }), env);
  return { status: res.status, body: await res.json() };
}

const saveRow = (version = 1, body = settings()) => env.DB
  .prepare('INSERT INTO settings (id, body, version) VALUES (1, ?, ?)').bind(JSON.stringify(body), version).run();

async function saved() {
  const row = await env.DB.prepare('SELECT body, version FROM settings').first();
  return row && { settings: JSON.parse(row.body), version: row.version };
}

const weekly = (hours) => settings({ hours: { weekly: hours } });

test('a save answers with the next version, first save included, and asks ClickUp nothing', async () => {
  const first = withDefaults({ people: { [OWNER]: { show: true }, [NOUR]: { show: true } } });
  assert.deepEqual(await put({ version: 0, settings: first }), { status: 200, body: { version: 1 } });
  assert.deepEqual(await saved(), { settings: first, version: 1 });
  const next = { ...first, hours: { ...first.hours, weekly: 35 } };
  assert.deepEqual(await put({ version: 1, settings: next }), { status: 200, body: { version: 2 } });
  assert.deepEqual(await saved(), { settings: next, version: 2 });
  assert.deepEqual(asked, []);
});

test('the page then reads what was saved', async () => {
  await saveRow();
  await put({ version: 1, settings: weekly(35) });
  const res = await worker.fetch(new Request(`${APP}/api/store`, { headers: { 'Cf-Access-Jwt-Assertion': token } }), env);
  const store = await res.json();
  assert.equal(store.settings.hours.weekly, 35);
  assert.equal(store.version, 2);
});

test('bad settings are refused with every path, and nothing is saved', async () => {
  await saveRow();
  const bad = settings();
  bad.hours.weekly = 200;
  bad.hours.workDays = [];
  bad.limits.services['Awaiting Client'] = 0;
  // withDefaults repairs working days, so the raw object is sent.
  const { status, body } = await put({ version: 1, settings: bad });
  assert.equal(status, 400);
  assert.equal(body.error.code, 'bad_request');
  assert.deepEqual(body.error.errors.map((error) => error.path), ['hours.weekly', 'hours.workDays', 'limits.services.Awaiting Client']);
  assert.ok(body.error.errors.every((error) => typeof error.reason === 'string' && error.reason));
  assert.deepEqual(await saved(), { settings: settings(), version: 1 });
});

test('a body that is not {version, settings} is refused', async () => {
  await saveRow();
  const good = settings();
  for (const body of ['', 'not json', 'null', '[]', { settings: good }, { version: '1', settings: good }, { version: -1, settings: good },
    { version: 1.5, settings: good }, { version: 1 }, { version: 1, settings: null }]) {
    const answer = await put(body);
    assert.equal(answer.status, 400, JSON.stringify(body).slice(0, 40));
    assert.equal(answer.body.error.code, 'bad_request');
    assert.ok(Array.isArray(answer.body.error.errors) && answer.body.error.errors.length > 0);
  }
  assert.equal((await saved()).version, 1);
});

test('a body of up to 64 KB passes, counted in bytes, and a longer one is refused', async () => {
  await saveRow();
  const LIMIT = 64 * 1024;
  const fill = (text, bytes) => text + ' '.repeat(bytes - Buffer.byteLength(text));
  const text = JSON.stringify({ version: 1, settings: settings({ texts: { check: { f: 'أهلا' } } }) });
  assert.equal((await put(fill(text, LIMIT + 1))).status, 400);
  // Under the limit in characters, over it in bytes.
  const arabic = JSON.stringify({ version: 1, settings: settings(), note: 'ع'.repeat(33_000) });
  assert.ok(arabic.length < LIMIT);
  assert.equal((await put(arabic)).status, 400);
  assert.equal((await saved()).version, 1);
  assert.equal((await put(fill(text, LIMIT))).status, 200);
});

test('an old version is a conflict with the current settings, and nothing is saved', async () => {
  await saveRow(4, weekly(28));
  for (const version of [0, 3, 5]) {
    const { status, body } = await put({ version, settings: weekly(35) });
    assert.equal(status, 409);
    assert.deepEqual(body, { error: { code: 'conflict', settings: weekly(28), version: 4 } });
  }
  assert.deepEqual(await saved(), { settings: weekly(28), version: 4 });
});

test('a version from before the store was emptied is a conflict too', async () => {
  const { status, body } = await put({ version: 3, settings: weekly(35) });
  assert.equal(status, 409);
  assert.equal(body.error.version, 0);
  assert.deepEqual(Object.keys(body.error.settings.people), CONFIG.people);
  assert.equal(await saved(), null);
});

for (const start of [0, 1]) {
  test(`two saves at once from version ${start}: one wins, the other gets the winner's settings`, async () => {
    if (start) await saveRow(start);
    const people = { [OWNER]: { show: true }, [NOUR]: { show: true } };
    const one = withDefaults({ people, hours: { weekly: 20 } });
    const two = withDefaults({ people, hours: { weekly: 40 } });
    const answers = await Promise.all([one, two].map((body) => put({ version: start, settings: body })));
    assert.deepEqual(answers.map((answer) => answer.status).sort(), [200, 409]);
    const winner = answers[0].status === 200 ? one : two;
    assert.deepEqual(answers.find((answer) => answer.status === 409).body.error, { code: 'conflict', settings: winner, version: start + 1 });
    assert.deepEqual(await saved(), { settings: winner, version: start + 1 });
  });
}

test('the version is checked by the statement that saves: only one statement writes', async () => {
  await saveRow();
  const real = env.DB;
  const writes = [];
  env.DB = { ...real, prepare: (sql) => { if (!/^\s*SELECT/i.test(sql)) writes.push(sql); return real.prepare(sql); } };
  assert.equal((await put({ version: 1, settings: weekly(35) })).status, 200);
  assert.equal(writes.length, 1);
  assert.match(writes[0], /version/);
});

test('a new person in the workspace is saved after one look at it', async () => {
  await saveRow();
  const next = settings({ people: { ...PEOPLE, [NEW]: { show: true } } });
  assert.equal((await put({ version: 1, settings: next })).status, 200);
  assert.deepEqual(asked, ['GET /api/v2/team']);
  assert.equal((await saved()).settings.people[NEW].show, true);
});

test('a new person who is not in the workspace is refused by name of the path', async () => {
  await saveRow();
  const next = settings({ people: { ...PEOPLE, [NEW]: {}, [STRANGER]: { show: false } } });
  const { status, body } = await put({ version: 1, settings: next });
  assert.equal(status, 400);
  assert.equal(body.error.code, 'bad_request');
  assert.deepEqual(body.error.errors.map((error) => error.path), [`people.${STRANGER}`]);
  assert.equal((await saved()).version, 1);
});

test('someone saved who left the workspace blocks nothing', async () => {
  await saveRow();
  assert.equal((await put({ version: 1, settings: weekly(35) })).status, 200);
  const next = settings({ people: { ...PEOPLE, [NEW]: {} } });
  assert.equal((await put({ version: 2, settings: next })).status, 200, 'also beside a new person');
});

test('when the workspace cannot be read, a new person is not saved and the rest is', async () => {
  await saveRow();
  const next = settings({ people: { ...PEOPLE, [NEW]: {} } });
  const answers = [
    () => new Response('{}', { status: 500 }),
    () => new Response('{}', { status: 401 }),
    () => new Response('{}', { status: 429 }),
    () => { throw new TypeError('fetch failed'); },
    () => Response.json({ teams: [] }),
    () => Response.json({ teams: [{ id: CONFIG.team }] }),
  ];
  for (const answer of answers) {
    teams = answer;
    assert.deepEqual(await put({ version: 1, settings: next }), { status: 502, body: { error: { code: 'clickup_down' } } });
  }
  assert.equal((await saved()).version, 1);
  assert.equal((await put({ version: 1, settings: weekly(35) })).status, 200);
});

test('another origin, no session and a body that is not JSON are refused', async () => {
  await saveRow();
  const body = { version: 1, settings: weekly(35) };
  const access = { 'Cf-Access-Jwt-Assertion': token };
  assert.equal((await put(body, { ...OWN, ...access, Origin: 'https://evil.example' })).status, 403);
  assert.equal((await put(body, { ...OWN, ...access, 'Sec-Fetch-Site': 'cross-site' })).status, 403);
  assert.equal((await put(body, OWN)).status, 403);
  assert.equal((await put(body, { ...OWN, ...access, 'Content-Type': 'text/plain' })).status, 415);
  assert.equal((await saved()).version, 1);
  assert.deepEqual(asked, []);
});

test('what is not a setting is dropped', async () => {
  await saveRow();
  assert.equal((await put({ version: 1, settings: { ...settings(), extra: 'x' } })).status, 200);
  assert.equal('extra' in (await saved()).settings, false);
});
