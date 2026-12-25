import { test, before, beforeEach, afterEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import { openD1 } from './d1.mjs';
import { resetKeys } from '../src/access.js';
import { DEFAULT_SETTINGS, withDefaults } from '../../src/rules/settings.js';
import worker from '../src/index.js';

const APP = 'https://app.example';
const ISS = 'https://invented-team.cloudflareaccess.com';
const V2 = 'https://api.clickup.com/api/v2';
const KEY = 'pk_test_invented';
const NOW = Date.parse('2026-12-20T10:00Z');
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const FIELDS = ['action', 'project', 'bookTitle', 'leaveStart', 'leaveEnd', 'homeDate', 'leaveType', 'supervisor'];
const CONFIG = {
  team: '100',
  owner: '1',
  people: ['1', '2'],
  fields: Object.fromEntries(FIELDS.map((name) => [name, `field-${name}`])),
  lists: [
    { key: 'covers', id: '201', name: 'Covers', kind: 'services', waiting: [] },
    { key: 'scans', id: '202', name: 'Scans', kind: 'books', waiting: ['backlog'] },
    { key: 'works', id: '203', name: 'Works', kind: 'projects', waiting: [] },
    { key: 'fixes', id: '204', name: 'Fixes', kind: 'counts', waiting: ['open'] },
    { key: 'leave', id: '205', name: 'Leave', kind: 'leave', waiting: [] },
    { key: 'home', id: '206', name: 'Home', kind: 'home', waiting: [] },
  ],
};

const realFetch = globalThis.fetch;
let token;
let jwk;
let env;
let asked;
let logged;

const b64 = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');

before(async () => {
  const rsa = { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' };
  const pair = await crypto.subtle.generateKey(rsa, true, ['sign', 'verify']);
  jwk = { ...(await crypto.subtle.exportKey('jwk', pair.publicKey)), kid: 'k1' };
  const claims = { iss: ISS, aud: ['aud-of-the-app'], email: 'lead@example.com', exp: (NOW + DAY) / 1000 };
  const signed = `${b64({ alg: 'RS256', kid: 'k1' })}.${b64(claims)}`;
  const signature = await crypto.subtle.sign(rsa.name, pair.privateKey, new TextEncoder().encode(signed));
  token = `${signed}.${Buffer.from(signature).toString('base64url')}`;
});

beforeEach(() => {
  resetKeys();
  mock.timers.enable({ apis: ['Date'], now: NOW });
  env = {
    ACCESS_TEAM: 'invented-team', ACCESS_AUD: 'aud-of-the-app', ALLOWED_EMAIL: 'lead@example.com', APP_ORIGIN: APP,
    DB: openD1(), CLICKUP_API_KEY: KEY, CLICKUP_CONFIG: JSON.stringify(CONFIG),
  };
  asked = [];
  logged = [];
  for (const name of ['log', 'error', 'warn']) mock.method(console, name, (line) => { logged.push(line); });
  clickupGives({});
});
afterEach(() => {
  mock.restoreAll();
  mock.timers.reset();
  globalThis.fetch = realFetch;
  assert.ok(!logged.join('\n').includes(KEY), 'the key is never logged');
});

/** `answer` is a Response, an object to send as JSON, or a function giving one of them. */
function clickupGives(answer) {
  globalThis.fetch = async (address, init) => {
    if (String(address).startsWith(ISS)) return new Response(JSON.stringify({ keys: [jwk] }));
    asked.push({ url: String(address), init });
    const result = typeof answer === 'function' ? await answer(init) : answer;
    return result instanceof Response ? result : new Response(JSON.stringify(result));
  };
}

function send(path, { method = 'GET', headers = {} } = {}) {
  return worker.fetch(new Request(`${APP}/api/${path}`, { method, headers: { 'Cf-Access-Jwt-Assertion': token, ...headers } }), env);
}

async function assertError(res, status, error, note) {
  assert.equal(res.status, status, note);
  assert.equal(res.headers.get('cache-control'), 'no-store', note);
  assert.deepEqual(await res.json(), { error }, note);
}

async function assertAsks(path, address) {
  asked = [];
  const res = await send(path);
  assert.equal(res.status, 200, path);
  assert.deepEqual(asked.map(({ url }) => url), [V2 + address], path);
  assert.equal(asked[0].init.method, 'GET');
  assert.equal(asked[0].init.headers.Authorization, KEY);
}

async function assertBad(paths) {
  for (const path of paths) await assertError(await send(path), 400, { code: 'bad_request' }, path);
  assert.deepEqual(asked, [], 'ClickUp is not asked');
}

const many = (n, make = (i) => i + 1) => Array.from({ length: n }, (_, i) => make(i));

// The address of each source

test('members asks for the workspaces and passes on the configured one only', async () => {
  const ours = { id: '100', name: 'Ours', members: [{ user: { id: 1, username: 'Nour Adel' } }] };
  clickupGives({ teams: [{ id: '99', name: 'Another' }, ours] });
  await assertAsks('read/members', '/team');
  const res = await send('read/members');
  assert.equal(res.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await res.json(), { team: ours });
});

test('members without the configured workspace, or without a readable answer, is clickup_down', async () => {
  for (const answer of [{ teams: [{ id: '99' }] }, { teams: [] }, { teams: [null] }, {}, null, () => new Response('<html>')]) {
    clickupGives(answer);
    await assertError(await send('read/members'), 502, { code: 'clickup_down' }, JSON.stringify(answer));
  }
});

test('timer asks for the running timer of one person', async () => {
  await assertAsks('read/timer?user=7', '/team/100/time_entries/current?assignee=7');
  await assertAsks(`read/timer?user=${'9'.repeat(20)}`, `/team/100/time_entries/current?assignee=${'9'.repeat(20)}`);
});

test('entries asks from a day before `from` to the last ms of `to`, in Cairo days', async () => {
  const address = (start, end, users) => `/team/100/time_entries?start_date=${Date.parse(start)}&end_date=${Date.parse(end) - 1}`
    + `&assignee=${users}&include_location_names=true`;
  await assertAsks('read/entries?from=2026-12-20&to=2026-12-20&users=1,2,3',
    address('2026-12-18T22:00Z', '2026-12-20T22:00Z', '1%2C2%2C3'));
  await assertAsks('read/entries?from=2026-12-05&to=2026-12-20&users=1', address('2026-12-03T22:00Z', '2026-12-20T22:00Z', '1'));
  // The clock goes forward on 2027-04-30.
  await assertAsks('read/entries?from=2027-04-29&to=2027-04-30&users=1', address('2027-04-27T22:00Z', '2027-04-30T21:00Z', '1'));
  const fifty = many(50);
  await assertAsks(`read/entries?from=2026-12-20&to=2026-12-20&users=${fifty}`,
    address('2026-12-18T22:00Z', '2026-12-20T22:00Z', fifty.join('%2C')));
});

test('list asks for one configured list', async () => {
  await assertAsks('read/list?key=covers', '/list/201');
  await assertAsks('read/list?key=fixes', '/list/204');
});

test('tasks asks for one page, with closed tasks for leave and home only', async () => {
  const address = (id, page, closed) => `/list/${id}/task?page=${page}&subtasks=false&include_closed=${closed}`;
  await assertAsks('read/tasks?key=covers&page=0', address(201, 0, false));
  await assertAsks('read/tasks?key=scans&page=200', address(202, 200, false));
  await assertAsks('read/tasks?key=works&page=3', address(203, 3, false));
  await assertAsks('read/tasks?key=leave&page=1', address(205, 1, true));
  await assertAsks('read/tasks?key=home&page=0', address(206, 0, true));
  await assertAsks('read/tasks?key=fixes&page=0&status=open', `${address(204, 0, false)}&statuses%5B%5D=open`);
  await assertAsks('read/tasks?key=scans&page=0&status=in%20progress&status=a%26b',
    `${address(202, 0, false)}&statuses%5B%5D=in+progress&statuses%5B%5D=a%26b`);
  const fifty = many(50, (i) => `${i}`.padStart(60, 'x'));
  await assertAsks(`read/tasks?key=scans&page=0${fifty.map((name) => `&status=${name}`).join('')}`,
    address(202, 0, false) + fifty.map((name) => `&statuses%5B%5D=${name}`).join(''));
});

test('changes asks for every configured list', async () => {
  const address = (since, page) => `/team/100/task?page=${page}${CONFIG.lists.map(({ id }) => `&list_ids%5B%5D=${id}`).join('')}`
    + `&date_updated_gt=${since}&include_closed=true&subtasks=false&order_by=updated`;
  // A page that was away for long asks for exactly 2 hours, and its request takes a moment: a minute is allowed both ways.
  for (const since of [NOW - 5 * MINUTE, NOW - 2 * HOUR, NOW - 2 * HOUR - MINUTE, NOW, NOW + MINUTE]) {
    await assertAsks(`read/changes?since=${since}&page=0`, address(since, 0));
  }
  await assertAsks(`read/changes?since=${NOW}&page=2`, address(NOW, 2));
});

test('since asks the bulk route for several tasks and the single one for one', async () => {
  await assertAsks('read/since?ids=a1,b_2-C', '/task/bulk_time_in_status/task_ids?task_ids=a1&task_ids=b_2-C');
  const hundred = many(100, (i) => `t${i}`);
  await assertAsks(`read/since?ids=${hundred}`,
    `/task/bulk_time_in_status/task_ids?${hundred.map((id) => `task_ids=${id}`).join('&')}`);

  const answer = { current_status: { status: 'qc', total_time: { since: '5' } } };
  clickupGives(answer);
  await assertAsks('read/since?ids=a1', '/task/a1/time_in_status');
  const res = await send('read/since?ids=a1');
  assert.equal(res.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await res.json(), { a1: answer });
  clickupGives(() => new Response('<html>'));
  await assertError(await send('read/since?ids=a1'), 502, { code: 'clickup_down' });
});

// What is refused before ClickUp is asked

test('an unknown source is not found', async () => {
  for (const path of ['read/nothing', 'read/', 'read', 'read/constructor', 'read/members/', 'read/list/201', 'read/%6Dembers', 'store/']) {
    await assertError(await send(path), 404, { code: 'not_found' }, path);
  }
  assert.deepEqual(asked, []);
});

test('only GET and HEAD read', async () => {
  const own = { Origin: APP, 'Sec-Fetch-Site': 'same-origin', 'Content-Type': 'application/json' };
  for (const path of ['read/members', 'read/list?key=covers', 'store']) {
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']) {
      await assertError(await send(path, { method, headers: own }), 404, { code: 'not_found' }, `${method} ${path}`);
    }
  }
  assert.deepEqual(asked, []);
  assert.equal((await send('read/list?key=covers', { method: 'HEAD' })).status, 200);
  assert.deepEqual(asked.map(({ url }) => url), [`${V2}/list/201`]);
  assert.equal((await send('store', { method: 'HEAD' })).status, 200);
});

test('reading needs Access', async () => {
  for (const path of ['read/members', 'store']) {
    await assertError(await worker.fetch(new Request(`${APP}/api/${path}`), env), 403, { code: 'refused' });
  }
  assert.deepEqual(asked, []);
});

test('wrong users are refused', async () => {
  const entries = 'read/entries?from=2026-12-20&to=2026-12-20&users=';
  await assertBad([
    'read/timer', 'read/timer?user=', 'read/timer?user=1,2', 'read/timer?user=me', 'read/timer?user=1%0A',
    `read/timer?user=${'9'.repeat(21)}`,
    entries, `${entries}1,`, `${entries}1,a`, `${entries}1,%202`, `${entries}1,2,1`, `${entries}${many(51)}`,
    'read/entries?from=2026-12-20&to=2026-12-20',
  ]);
});

test('wrong days are refused', async () => {
  const entries = (from, to) => `read/entries?from=${from}&to=${to}&users=1`;
  await assertBad([
    entries('2026-12-04', '2026-12-20'), // 17 days
    entries('2026-12-20', '2026-12-19'),
    entries('2026-02-30', '2026-03-02'), entries('2026-12-20', '2026-13-01'), entries('20-12-2026', '2026-12-20'),
    entries('', '2026-12-20'), entries(NOW, NOW), 'read/entries?to=2026-12-20&users=1', 'read/entries?from=2026-12-20&users=1',
  ]);
});

test('wrong keys, pages and statuses are refused', async () => {
  await assertBad([
    'read/list', 'read/list?key=', 'read/list?key=nothing', 'read/list?key=201', 'read/list?key=constructor',
    'read/tasks?key=nothing&page=0', 'read/tasks?page=0', 'read/tasks?key=covers',
    'read/tasks?key=fixes&page=0', // a counts list is read by status only
    ...['-1', '201', '1.5', '1e1', '', 'a', '%2B1', '01', '%201'].map((page) => `read/tasks?key=covers&page=${page}`),
    `read/changes?since=${NOW}&page=-1`, `read/changes?since=${NOW}&page=201`,
    'read/tasks?key=covers&page=0&status=', `read/tasks?key=covers&page=0&status=${'x'.repeat(61)}`,
    'read/tasks?key=covers&page=0&status=qc&status=',
    `read/tasks?key=covers&page=0${'&status=qc'.repeat(51)}`,
  ]);
});

test('a wrong `since` is refused', async () => {
  const wrong = [NOW - 2 * HOUR - MINUTE - 1, NOW + MINUTE + 1, '', 'a', -1, '1e12', `${NOW}.5`, '2026-12-20'];
  await assertBad([...wrong.map((since) => `read/changes?since=${since}&page=0`), 'read/changes?page=0', `read/changes?since=${NOW}`]);
});

test('wrong task IDs are refused', async () => {
  await assertBad([
    'read/since', 'read/since?ids=', 'read/since?ids=a,', `read/since?ids=${many(101)}`, `read/since?ids=${'a'.repeat(41)}`,
    'read/since?ids=a/b', 'read/since?ids=a%2Fb', 'read/since?ids=a,b%2Fc', 'read/since?ids=..', 'read/since?ids=a%3Fb', 'read/since?ids=a%0A',
  ]);
});

test('an unknown or repeated parameter is refused', async () => {
  await assertBad([
    'read/members?team=99', 'read/timer?user=1&team=99', 'read/timer?user=1&user=2', 'read/list?key=covers&key=scans',
    'read/list?key=covers&status=qc', 'read/tasks?key=covers&page=0&page=1', 'read/tasks?key=covers&page=0&include_closed=true',
    'read/entries?from=2026-12-20&to=2026-12-20&users=1&users=2', 'read/entries?from=2026-12-20&from=2026-12-19&to=2026-12-20&users=1',
    `read/changes?since=${NOW}&page=0&list_ids[]=9`, `read/changes?since=${NOW}&since=${NOW}&page=0`, 'read/since?ids=a&ids=b',
  ]);
});

// The answer

test('an answer is passed through as it comes, with our own headers only', async () => {
  const text = '{ "tasks" : [ not even JSON';
  const headers = { 'Content-Type': 'text/html', 'X-RateLimit-Remaining': '9', 'Set-Cookie': 'a=b', ETag: 'x', 'Cache-Control': 'public' };
  clickupGives(() => new Response(text, { status: 203, headers }));
  const paths = ['timer?user=1', 'entries?from=2026-12-20&to=2026-12-20&users=1', 'list?key=covers', 'tasks?key=covers&page=0',
    `changes?since=${NOW}&page=0`, 'since?ids=a,b'];
  for (const path of paths) {
    const res = await send(`read/${path}`);
    assert.equal(res.status, 200, path);
    assert.deepEqual(Object.fromEntries(res.headers), {
      'content-type': 'application/json', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff',
    }, path);
    assert.equal(await res.text(), text, path);
  }
});

test('an answer is streamed: it starts before ClickUp has finished', async () => {
  let upstream;
  clickupGives(() => new Response(new ReadableStream({ start(controller) { upstream = controller; } })));
  const res = await send('read/tasks?key=covers&page=0');
  const reader = res.body.getReader();
  upstream.enqueue(new TextEncoder().encode('{"tasks":'));
  assert.equal(new TextDecoder().decode((await reader.read()).value), '{"tasks":');
  upstream.enqueue(new TextEncoder().encode('[]}'));
  upstream.close();
  assert.equal(new TextDecoder().decode((await reader.read()).value), '[]}');
  assert.equal((await reader.read()).done, true);
});

test('an error of ClickUp becomes our code, without its text', async () => {
  const cases = [
    [401, {}, 502, { code: 'key_refused' }],
    [404, {}, 404, { code: 'not_found' }],
    [429, { 'Retry-After': '40' }, 429, { code: 'slow_down', retryAfter: 40 }],
    [429, { 'X-RateLimit-Reset': String(NOW / 1000 + 25) }, 429, { code: 'slow_down', retryAfter: 25 }],
    [500, {}, 502, { code: 'clickup_down' }],
  ];
  for (const path of ['read/members', 'read/list?key=covers', 'read/since?ids=a']) {
    for (const [status, headers, ours, error] of cases) {
      clickupGives(() => new Response(`{"err":"about ${KEY}"}`, { status, headers }));
      await assertError(await send(path), ours, error, `${path} ${status}`);
    }
    clickupGives(() => { throw new TypeError(`fetch failed with ${KEY}`); });
    await assertError(await send(path), 502, { code: 'clickup_down' }, `${path} network`);
  }
});

test('no answer in 15 s is clickup_down', async () => {
  const timer = new AbortController();
  const timeout = mock.method(AbortSignal, 'timeout', () => timer.signal);
  clickupGives((init) => new Promise((resolve, reject) => {
    assert.equal(init.signal, timer.signal);
    timer.signal.addEventListener('abort', () => reject(timer.signal.reason));
    timer.abort();
  }));
  await assertError(await send('read/list?key=covers'), 502, { code: 'clickup_down' });
  assert.deepEqual(timeout.mock.calls.at(-1).arguments, [15_000]);
});

test('without a good configuration nothing is read', async () => {
  env.CLICKUP_CONFIG = '{}';
  for (const path of ['read/members', 'store']) await assertError(await send(path), 500, { code: 'not_set_up' });
  assert.deepEqual(asked, []);
});

// The store

test('/api/store on an empty store gives the defaults and shows the configured people', async () => {
  const res = await send('store');
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('cache-control'), 'no-store');
  const person = { show: true, nameAr: '', form: '', annual: 30, sick: 10, home: 2 };
  assert.deepEqual(await res.json(), {
    now: NOW,
    settings: { ...DEFAULT_SETTINGS, people: { 1: person, 2: person } },
    version: 0,
    config: CONFIG,
    actions: [], counts: [], jobs: [], dismissed: [], skips: [], trials: [], checks: [], writes: [], loggedLeaveIds: [],
  });
  assert.deepEqual(asked, [], 'ClickUp is not asked');
});

test('/api/store gives the saved settings with the defaults filled in, and does not add people', async () => {
  const saved = { hours: { weekly: 25 }, people: { 2: { show: false, form: 'f' } }, unknown: 1 };
  await env.DB.prepare('INSERT INTO settings (id, body, version) VALUES (1, ?, 4)').bind(JSON.stringify(saved)).run();
  const { settings, version } = await (await send('store')).json();
  assert.equal(version, 4);
  assert.deepEqual(settings, withDefaults(saved));
  assert.deepEqual(Object.keys(settings.people), ['2']);
});

test('/api/store never gives a secret, even one left in the configuration', async () => {
  const lists = CONFIG.lists.map((list) => ({ ...list, note: KEY }));
  env.CLICKUP_CONFIG = JSON.stringify({ ...CONFIG, token: KEY, lists });
  const text = await (await send('store')).text();
  assert.deepEqual(JSON.parse(text).config, CONFIG);
  for (const secret of [KEY, env.ACCESS_AUD, env.ALLOWED_EMAIL, env.ACCESS_TEAM]) assert.ok(!text.includes(secret));
});

test("/api/store gives today's skips by the Cairo day, and writes of the last 14 days", async () => {
  mock.timers.setTime(Date.parse('2026-12-20T22:30Z')); // 00:30 in Cairo on the 21st
  const now = Date.now();
  const skip = env.DB.prepare('INSERT INTO skips (user_id, day, rule) VALUES (?, ?, ?)');
  const write = env.DB.prepare("INSERT INTO writes (id, kind, user_id, task_id, state, created_at) VALUES (?, 'leave_log', '1', ?, 'sent', ?)");
  await env.DB.batch([
    skip.bind('1', '2026-12-20', ''), skip.bind('2', '2026-12-21', 'seen'),
    write.bind('w1', 't1', now - 14 * DAY - 1), write.bind('w2', 't2', now - 14 * DAY),
  ]);
  const store = await (await send('store')).json();
  assert.deepEqual(store.skips, [{ user: '2', day: '2026-12-21', rule: 'seen' }]);
  assert.deepEqual(store.writes.map(({ id }) => id), ['w2']);
  assert.deepEqual(store.loggedLeaveIds, ['t1', 't2']);
});
