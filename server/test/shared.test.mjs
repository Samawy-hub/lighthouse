/** The full reads of the pages, shared through the LiveHub object. */

import { test, beforeEach, afterEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import { openD1 } from './d1.mjs';
import { openSession, SIGN_IN } from './session.mjs';
import { createApi } from '../../src/data/api.js';
import { createClock } from '../../src/data/clock.js';
import { createSources } from '../../src/data/sources.js';
import { makeMemoryDevice } from '../../src/data/__tests__/fakes.js';
import worker, { LiveHub } from '../src/index.js';

const APP = 'https://app.example';
const KEY = 'pk_test_invented';
const NOW = Date.parse('2026-12-20T10:00Z');
const SECOND = 1000;
const MINUTE = 60 * SECOND;
const MB = 1024 * 1024;
const SEVEN = ['11', '12', '13', '14', '15', '16', '17'];
const FIELDS = ['action', 'project', 'bookTitle', 'leaveStart', 'leaveEnd', 'homeDate', 'leaveType', 'supervisor'];
const service = (n) => ({ key: `service${n}`, id: `21${n}`, name: `Service ${n}`, kind: 'services', waiting: [] });
const CONFIG = {
  team: '100',
  owner: '11',
  people: SEVEN,
  fields: Object.fromEntries(FIELDS.map((name) => [name, `field-${name}`])),
  lists: [
    { key: 'scans', id: '201', name: 'Scans', kind: 'books', waiting: ['backlog'] },
    { key: 'covers', id: '202', name: 'Covers', kind: 'services', waiting: [] },
    ...[1, 2, 3, 4, 5].map(service),
    { key: 'works', id: '203', name: 'Works', kind: 'projects', waiting: [] },
    { key: 'leave', id: '205', name: 'Leave', kind: 'leave', waiting: [] },
    { key: 'home', id: '206', name: 'Home', kind: 'home', waiting: [] },
  ],
};

const realFetch = globalThis.fetch;
let env;
let cookie;
let logged;
let asked; // [{path, url, at}] since the last `asked = []`
let before; // called before an answer is made; what it gives is the answer instead
let hub;
let kept;
let sleepers; // [{at, wake}]: requests that wait for their turn

beforeEach(async () => {
  mock.timers.enable({ apis: ['Date'], now: NOW });
  env = { ...SIGN_IN, DB: openD1(), CLICKUP_API_KEY: KEY, CLICKUP_CONFIG: JSON.stringify(CONFIG) };
  cookie = await openSession(env);
  logged = [];
  for (const name of ['log', 'error', 'warn']) mock.method(console, name, (line) => { logged.push(line); });
  asked = [];
  before = () => undefined;
  globalThis.fetch = answerAsClickUp;
  newHub();
});
afterEach(() => {
  mock.restoreAll();
  mock.timers.reset();
  globalThis.fetch = realFetch;
  assert.deepEqual(logged, []);
});

function newHub() {
  kept = [];
  hub = new LiveHub({ waitUntil: (promise) => { kept.push(promise); } }, env);
  sleepers = [];
  hub.sleep = (ms) => new Promise((wake) => { sleepers.push({ at: Date.now() + ms, wake }); });
  env.LIVE = { idFromName: (name) => name, get: () => ({ fetch: (address, init) => hub.fetch(new Request(address, init)) }) };
}

async function answerAsClickUp(address) {
  const url = new URL(address);
  const path = url.pathname.replace('/api/v2', '');
  const request = { path, url, at: Date.now() };
  asked.push(request);
  const other = await before(request);
  if (other !== undefined) return other instanceof Response ? other : new Response(JSON.stringify(other));
  await new Promise((resolve) => { setImmediate(resolve); });
  if (path.endsWith('/time_entries/current')) return new Response('{"data":null}');
  if (path.endsWith('/time_entries')) return new Response('{"data":[]}');
  if (path === '/team') return new Response(JSON.stringify({ teams: [{ id: '100', members: SEVEN.map((id) => ({ user: { id: Number(id), username: `Person ${id}` } })) }] }));
  if (/^\/list\/\d+$/.test(path)) return new Response('{"statuses":[{"status":"qc","type":"custom"}]}');
  return new Response(JSON.stringify({ tasks: [], last_page: true, number: asked.length }));
}

const later = (ms) => mock.timers.setTime(Date.now() + ms);
const get = (path, headers = { Cookie: cookie }) => worker.fetch(new Request(`${APP}/api/${path}`, { headers }), env);
const read = (path) => get(`read/${path}`);
const ageOf = (res) => res.headers.get('x-read-age');
const ENTRIES = 'entries?from=2026-12-07&to=2026-12-19&users=11,12';
const slow = (seconds) => new Response('', { status: 429, headers: { 'Retry-After': String(seconds) } });

/** What ClickUp is asked while `work` runs. */
async function askedBy(work) {
  const from = asked.length;
  await work();
  return asked.length - from;
}

function gate() {
  let open;
  const opened = new Promise((resolve) => { open = resolve; });
  return { opened, open };
}
async function until(condition) {
  for (let i = 0; i < 1000 && !condition(); i += 1) await new Promise((resolve) => { setImmediate(resolve); });
  assert.ok(condition(), 'it never came');
}

/** Asks, and lets the question reach the object before the time goes on. */
async function readNow(path) {
  const { fetch } = hub;
  let hasCome = false;
  hub.fetch = (request) => { hasCome = true; return fetch.call(hub, request); };
  const answer = read(path);
  await until(() => hasCome);
  hub.fetch = fetch;
  return { answer };
}

/** Moves the time from one waiting request to the next, until none waits. */
async function wakeAll() {
  while (sleepers.length) {
    sleepers.sort((a, b) => a.at - b.at);
    const { at, wake } = sleepers.shift();
    mock.timers.setTime(Math.max(Date.now(), at));
    wake();
    for (let i = 0; i < 5; i += 1) await new Promise((resolve) => { setImmediate(resolve); });
  }
}
const mostIn = (ms) => {
  const times = asked.map(({ at }) => at);
  return Math.max(...times.map((from) => times.filter((at) => at >= from && at < from + ms).length));
};
/** A read that reaches the object at once, so that the order is known. */
const direct = (path) => hub.fetch(new Request(`https://live/read/${path}`));
const timersOf = (count, from) => Promise.all(Array.from({ length: count }, (_, i) => direct(`timer?user=${from + i}`)));

async function assertError(res, status, error) {
  assert.equal(res.status, status);
  assert.deepEqual(await res.json(), { error });
}

// Who may ask

test('the inner route is not reachable from outside, and a read needs a session and the binding', async () => {
  for (const path of ['live/read/members', 'live/read/list?key=covers', 'read/live/state', 'read/../slow', 'slow', 'read/slow']) {
    await assertError(await get(path), 404, { code: 'not_found' });
  }
  await assertError(await get('read/members', {}), 401, { code: 'signed_out' });
  await assertError(await read('list?key=covers&id=9'), 400, { code: 'bad_request' });
  delete env.LIVE;
  await assertError(await read('list?key=covers&id=9'), 400, { code: 'bad_request' });
  await assertError(await read('list?key=covers'), 500, { code: 'not_set_up' });
  assert.deepEqual(asked, []);
});

// Sharing

test('equal questions under way share one answer, each with its own age', async () => {
  for (const path of ['members', 'list?key=covers', 'tasks?key=covers&page=0', ENTRIES]) {
    const held = gate();
    before = () => held.opened;
    asked = [];
    const first = read(path);
    await until(() => asked.length === 1);
    later(3 * SECOND);
    const second = await readNow(path);
    later(2 * SECOND);
    const third = await readNow(path);
    held.open();
    const answers = await Promise.all([first, second.answer, third.answer]);
    assert.deepEqual(answers.map(ageOf), ['0', '3000', '5000'], path);
    const texts = await Promise.all(answers.map((res) => res.text()));
    assert.equal(new Set(texts).size, 1);
    assert.equal(asked.length, 1, path);
  }
});

test('a copy is given until 5 minutes after its question went, the entries until 1 minute', async () => {
  for (const [path, keepMs] of [['members', 5 * MINUTE], ['list?key=covers', 5 * MINUTE], ['tasks?key=covers&page=0', 5 * MINUTE], [ENTRIES, MINUTE]]) {
    newHub();
    const text = await (await read(path)).text();
    later(keepMs - 1);
    const copy = await read(path);
    assert.equal(ageOf(copy), String(keepMs - 1), path);
    assert.equal(await copy.text(), text);
    later(1);
    let res;
    assert.equal(await askedBy(async () => { res = await read(path); }), 1, path);
    assert.equal(ageOf(res), '0');
  }
});

test('the age counts from when ClickUp was asked, not from its answer', async () => {
  before = () => { later(4 * SECOND); };
  assert.equal(ageOf(await read('members')), '0');
  assert.equal(ageOf(await read('members')), '4000');
});

test('a timer, the changes and the times in status are never shared', async () => {
  for (const path of ['timer?user=11', `changes?since=${NOW}&page=0`, 'since?ids=a,b', 'since?ids=a']) {
    const held = gate();
    before = () => held.opened;
    asked = [];
    const two = [read(path), read(path)];
    await until(() => asked.length === 2);
    held.open();
    for (const res of await Promise.all(two)) assert.equal(ageOf(res), '0');
    await read(path);
    assert.equal(asked.length, 3, path);
  }
});

test('entries of a day that is not over are neither joined nor kept', async () => {
  const path = ENTRIES.replace('to=2026-12-19', 'to=2026-12-20');
  const held = gate();
  before = () => held.opened;
  const two = [read(path), read(path)];
  await until(() => asked.length === 2);
  held.open();
  await Promise.all(two);
  assert.equal(await askedBy(() => read(path)), 1);
  mock.timers.setTime(Date.parse('2026-12-20T21:59:59.999Z')); // the last moment of the day in Cairo
  assert.equal(await askedBy(async () => { await read(path); await read(path); }), 2);
  later(1);
  assert.equal(await askedBy(async () => { await read(path); await read(path); }), 1);
});

test('only the order of users and of statuses may differ', async () => {
  const same = [
    [ENTRIES, ENTRIES.replace('11,12', '12,11')],
    ['tasks?key=scans&page=0&status=qc&status=a', 'tasks?status=a&key=scans&status=qc&page=0'],
  ];
  for (const [one, other] of same) assert.equal(await askedBy(async () => { await read(one); await read(other); }), 1, other);

  const others = [
    ENTRIES.replace('11,12', '11'), ENTRIES.replace('11,12', '1,112'), ENTRIES.replace('12-07', '12-08'), ENTRIES.replace('12-19', '12-18'),
    'tasks?key=scans&page=0', 'tasks?key=scans&page=0&status=qc', 'tasks?key=scans&page=1&status=qc&status=a', 'tasks?key=scans&page=0&status=qc,a',
    'tasks?key=covers&page=0', 'tasks?key=leave&page=0', 'list?key=scans', 'list?key=covers', 'members',
  ];
  for (const path of others) assert.equal(await askedBy(() => read(path)), 1, path);
});

// The pages of one list

test('a page that is missing after 30 seconds begins the group again, and page 0 is then new too', async () => {
  const page = (n, status = '') => `tasks?key=covers&page=${n}${status}`;
  await read(page(0));
  await read(page(0, '&status=qc'));
  later(10 * SECOND);
  await read(page(1));
  later(20 * SECOND);
  assert.equal(await askedBy(() => read(page(2))), 1, '30 seconds are not more than 30 seconds');
  assert.equal(await askedBy(() => read(page(0))), 0);
  later(1);
  assert.equal(await askedBy(() => read(page(3))), 1);
  assert.equal(await askedBy(async () => { await read(page(3)); await read(page(0, '&status=qc')); }), 0, 'another group stays');
  assert.equal(await askedBy(async () => { await read(page(0)); await read(page(1)); await read(page(2)); }), 3);
});

test('no page is given longer than the oldest one of its group', async () => {
  await read('tasks?key=covers&page=0');
  later(20 * SECOND);
  await read('tasks?key=covers&page=1');
  later(4 * MINUTE + 40 * SECOND - 1);
  assert.equal(await askedBy(() => read('tasks?key=covers&page=1')), 0);
  later(1);
  assert.equal(await askedBy(() => read('tasks?key=covers&page=1')), 1);
});

// Failures

test('a failure is not kept, and those who waited get the same one', async () => {
  const held = gate();
  before = async () => { await held.opened; return new Response('', { status: 500 }); };
  const both = [read('list?key=covers'), read('list?key=covers')];
  await until(() => asked.length === 1);
  held.open();
  for (const res of await Promise.all(both)) await assertError(res, 502, { code: 'clickup_down' });
  assert.equal(asked.length, 1);
  before = () => undefined;
  const res = await read('list?key=covers');
  assert.equal(res.status, 200);
  assert.equal(ageOf(res), '0');
});

test('an answer that breaks off is a failure, and is not kept', async () => {
  before = () => new Response(new ReadableStream({ pull(controller) { controller.error(new Error('gone')); } }));
  await assertError(await read('tasks?key=covers&page=0'), 502, { code: 'clickup_down' });
  before = () => undefined;
  assert.equal((await read('tasks?key=covers&page=0')).status, 200);
});

test('when the first device leaves, the read goes on for the others and the copy is kept', async () => {
  const held = gate();
  before = () => held.opened;
  read('members').catch(() => {}); // nobody waits for it
  await until(() => asked.length === 1);
  assert.equal(kept.length, 1, 'the object stays until the end of the read');
  const second = read('members');
  held.open();
  await kept[0];
  assert.equal((await second).status, 200);
  await read('members');
  assert.equal(asked.length, 1);
});

// The pace

test('"slow down" to a page stops the ticks and the reads until the time has passed, and copies are still given', async () => {
  await read('members');
  before = () => slow(40);
  await assertError(await read('list?key=covers'), 429, { code: 'slow_down', retryAfter: 40 });
  before = () => undefined;
  asked = [];
  later(10 * SECOND + 1);
  for (const path of ['list?key=covers', 'timer?user=11', 'tasks?key=covers&page=0']) {
    await assertError(await read(path), 429, { code: 'slow_down', retryAfter: 30 });
  }
  assert.equal((await read('members')).status, 200);
  const live = await (await get('live')).json();
  assert.deepEqual([live.error, live.askAgainIn], [{ code: 'slow_down', retryAfter: 30 }, 30 * SECOND - 1]);
  assert.deepEqual(asked, []);
  later(30 * SECOND - 1);
  assert.equal((await read('list?key=covers')).status, 200);
  assert.equal((await (await get('live')).json()).error, null);
});

test('a page that is missing while ClickUp must be left alone does not cost the copies of the others', async () => {
  await read('tasks?key=covers&page=0');
  later(2 * MINUTE);
  before = () => slow(40);
  await read('members');
  assert.equal((await read('tasks?key=covers&page=1')).status, 429);
  assert.equal((await read('tasks?key=covers&page=0')).status, 200);
});

test('"slow down" to a page stops the tick that is under way, and to a tick stops the pages', async () => {
  const held = gate();
  before = async ({ path }) => {
    if (path === '/team') return slow(40);
    await held.opened;
    return undefined;
  };
  const live = get('live');
  await until(() => asked.length === 5);
  await read('members');
  held.open();
  assert.equal((await (await live).json()).error.code, 'slow_down');
  assert.equal(asked.length, 6, 'nothing more of the tick is sent');

  newHub();
  before = () => slow(20);
  await get('live');
  asked = [];
  await assertError(await read('members'), 429, { code: 'slow_down', retryAfter: 20 });
  assert.deepEqual(asked, []);
});

test('while ClickUp must be left alone a live answer says so, unless the key is refused', async () => {
  for (const [status, error] of [[500, { code: 'slow_down', retryAfter: 40 }], [401, { code: 'key_refused' }]]) {
    newHub();
    before = () => new Response('', { status });
    await get('live');
    before = () => slow(40);
    await read('members');
    assert.deepEqual((await (await get('live')).json()).error, error);
  }
});

test('95 requests a minute: a burst waits for its turn, in order, and all are answered', async () => {
  await get('live');
  for (let i = 0; i < 7; i += 1) {
    await timersOf(5, 100);
    later(500);
  }
  for (let i = 0; asked.length < 74; i += 1) {
    await timersOf(1, 100);
    later(SECOND);
  }
  mock.timers.setTime(NOW + 50 * SECOND);
  await get('live');
  assert.ok(asked.length >= 80 && asked.length < 95, `${asked.length} so far`);
  mock.timers.setTime(NOW + 55 * SECOND);
  const from = asked.length;
  const burst = timersOf(40, 1000);
  await wakeAll();
  for (const res of await burst) {
    assert.equal(res.status, 200);
    assert.equal(ageOf(res), '0');
  }
  assert.deepEqual(asked.slice(from).map(({ url }) => Number(url.searchParams.get('assignee'))), Array.from({ length: 40 }, (_, i) => 1000 + i));
  assert.equal(mostIn(61 * SECOND), 95, 'a second more than a minute, as a request may be late');
});

test('one that would wait more than 10 s is refused, and neither the ticks nor the copies pay for it', async () => {
  await read('tasks?key=covers&page=0');
  await timersOf(94, 100);
  later(50 * SECOND);
  asked = [];
  await assertError(await read('tasks?key=covers&page=1'), 429, { code: 'slow_down', retryAfter: 11 });
  assert.equal((await read('tasks?key=covers&page=0')).status, 200, 'the group did not begin again');
  const live = await (await get('live')).json();
  assert.deepEqual(live.error, { code: 'slow_down', retryAfter: 11 });
  assert.deepEqual([hub.toldUntil, hub.holdUntil], [0, 0]);
  assert.deepEqual(asked, []);
  later(SECOND);
  assert.equal((await (await get('live')).json()).error.retryAfter, 10);
  const answer = direct('members');
  assert.deepEqual(sleepers.map(({ at }) => at), [NOW + 61 * SECOND]);
  await wakeAll();
  assert.equal((await answer).status, 200);
  assert.equal(ageOf(await read('members')), '10000', 'the age counts from the question');
});

test('"slow down" during the wait: nothing that waits is sent, of a page or of a tick', async () => {
  await timersOf(94, 100);
  later(55 * SECOND);
  const held = gate();
  before = async () => { await held.opened; return slow(40); };
  const last = direct('timer?user=11');
  const waiting = direct('members');
  const live = get('live');
  await until(() => sleepers.length === 6);
  asked = [];
  held.open();
  await assertError(await last, 429, { code: 'slow_down', retryAfter: 40 });
  await wakeAll();
  await assertError(await waiting, 429, { code: 'slow_down', retryAfter: 34 });
  assert.equal((await (await live).json()).error.code, 'slow_down');
  assert.deepEqual(asked, []);
  assert.equal(hub.sentAt.length, 95, 'the turns that were not used are given back');
  assert.ok(hub.sentAt.every((at) => at <= NOW + 55 * SECOND));
  later(34 * SECOND);
  before = () => undefined;
  assert.equal((await direct('members')).status, 200);
});

test('a new turn is never before one that waits, also when others were given back', async () => {
  const sent = [];
  let isStopped = false;
  const turn = (name, check = () => {}) => hub.takeTurn(check, async () => { sent.push(name); });
  for (let i = 0; i < 95; i += 1) {
    await turn('early');
    later(100);
  }
  mock.timers.setTime(NOW + 55 * SECOND);
  sent.length = 0;
  const stopped = () => { if (isStopped) throw new Error('stop'); };
  const back = [turn('a', stopped), turn('b', stopped)].map((one) => assert.rejects(one, /stop/));
  const third = turn('third');
  const thirdAt = sleepers[2].at;
  isStopped = true;
  for (const { at, wake } of sleepers.splice(0, 2)) {
    mock.timers.setTime(at);
    wake();
  }
  await Promise.all(back);
  const fourth = turn('fourth');
  assert.ok(sleepers[1]?.at >= thirdAt, 'the fourth waits as long');
  await wakeAll();
  await Promise.all([third, fourth]);
  assert.deepEqual(sent, ['third', 'fourth']);
});

test('a request whose turn is now goes in the same step', async () => {
  const answers = [direct('timer?user=11'), direct('members')];
  assert.equal(asked.length, 2);
  await Promise.all(answers);
});

test('the time left is that of "slow down", not the longer wait after "down"', async () => {
  before = () => new Response('', { status: 500 });
  await get('live');
  before = () => slow(5);
  await read('members');
  const { error, askAgainIn } = await (await get('live')).json();
  assert.deepEqual([error, askAgainIn], [{ code: 'slow_down', retryAfter: 5 }, 12 * SECOND]);
});

test('the waits after "down" and after a refused key do not stop the pages', async () => {
  for (const status of [500, 401]) {
    newHub();
    before = () => new Response('', { status });
    assert.ok((await (await get('live')).json()).askAgainIn > 6 * SECOND);
    before = () => undefined;
    assert.equal((await read('members')).status, 200);
  }
});

test('more than 15 reads within a minute make the ticks slow for the next minute, and never shorten a longer time', async () => {
  const many = async (count) => { for (let i = 0; i < count; i += 1) await read('timer?user=11'); };
  await many(15);
  assert.equal(hub.slowUntil, 0);
  later(MINUTE);
  await many(15);
  assert.equal(hub.slowUntil, 0, 'those of a minute ago no longer count');
  await many(1);
  assert.equal(hub.slowUntil, Date.now() + MINUTE);
  assert.equal((await (await get('live')).json()).askAgainIn, 20 * SECOND);
  await hub.fetch(new Request('https://live/slow', { method: 'POST' }));
  const until2 = hub.slowUntil;
  await many(1);
  assert.equal(hub.slowUntil, until2);
});

test('/slow says that a page read was sent in the last minute; a copy is no read', async () => {
  const ask = async () => (await (await hub.fetch(new Request('https://live/slow', { method: 'POST' }))).json()).wasReading;
  assert.equal(await ask(), false);
  await read('members');
  later(MINUTE - 1);
  assert.equal(await ask(), true);
  await read('members');
  later(1);
  assert.equal(await ask(), false);
});

// The bytes and the memory

test('the bytes are those of ClickUp, and a page of tasks is not parsed', async () => {
  const bytes = new Uint8Array([0xef, 0xbb, 0xbf, 0x7b, 0x20, 0xd9, 0x85, 0xff, 0x00, 0x7d]); // a mark, Arabic, and what is no text
  before = () => new Response(bytes);
  for (const [name, path] of [['tasks', 'tasks?key=covers&page=0'], ['list', 'list?key=covers'], ['entries', ENTRIES], ['changes', `changes?since=${NOW}&page=0`]]) {
    for (let i = 0; i < 2; i += 1) assert.deepEqual(new Uint8Array(await (await read(path)).arrayBuffer()), bytes, name);
  }
  newHub();
  before = () => new Response('{"tasks":[{"id":"private"}]}');
  const texts = [];
  const { parse } = JSON;
  mock.method(JSON, 'parse', (text, ...rest) => { texts.push(String(text)); return parse(text, ...rest); });
  const json = mock.method(Response.prototype, 'json');
  const text = mock.method(Response.prototype, 'text');
  await read('tasks?key=covers&page=0');
  await read('tasks?key=covers&page=0');
  assert.ok(!texts.some((one) => one.includes('private')));
  assert.equal(json.mock.callCount() + text.mock.callCount(), 0);
});

test('all copies together stay under 32 MB, the oldest group goes first, and a larger answer is passed on', async () => {
  let size = 12 * MB;
  before = () => new Response(new Uint8Array(size));
  const sizeOf = async (path) => (await (await read(path)).arrayBuffer()).byteLength;
  await read('tasks?key=service1&page=0');
  later(SECOND);
  await read('tasks?key=service2&page=0');
  later(SECOND);
  size = 6 * MB;
  await read('tasks?key=service1&page=1');
  assert.equal(await askedBy(() => read('tasks?key=service1&page=0')), 0, '30 MB fit');
  later(SECOND);
  await read('tasks?key=service3&page=0');
  assert.equal(await askedBy(async () => { await read('tasks?key=service2&page=0'); await read('tasks?key=service3&page=0'); }), 0);
  size = MB;
  assert.equal(await askedBy(async () => { await read('tasks?key=service1&page=0'); await read('tasks?key=service1&page=1'); }), 2, 'the whole group went');

  size = 33 * MB;
  assert.equal(await askedBy(async () => { for (let i = 0; i < 2; i += 1) assert.equal(await sizeOf('tasks?key=service4&page=0'), size); }), 2);
  assert.equal(await askedBy(() => read('tasks?key=service3&page=0')), 0, 'it pushed nothing out');
});

test('copies that are over leave the memory with the next request', async () => {
  await read('members');
  await read('tasks?key=covers&page=0');
  assert.equal(hub.shared.groups.size, 2);
  later(5 * MINUTE);
  await get('live');
  assert.equal(hub.shared.groups.size, 0);
});

// The whole of it

test('4 devices open at the same moment and reload 3 times: never more than 95 requests in any 60 s, each list page once', async (t) => {
  const task = (id, list) => ({ id, name: 'Invented', status: { status: 'qc', type: 'custom' }, date_updated: String(NOW - 20 * MINUTE), list: { id: list }, custom_fields: [] });
  before = ({ path, url }) => {
    const list = /^\/list\/(\d+)\/task$/.exec(path)?.[1];
    if (list) {
      const page = Number(url.searchParams.get('page'));
      const pages = ['201', '202', '211', '212', '213', '203', '205'].includes(list) ? 2 : 1;
      return { tasks: list === '201' && page > 0 ? [] : [task(`t${list}p${page}`, list)], last_page: page === pages - 1 };
    }
    if (path.endsWith('/time_in_status')) return { current_status: { total_time: { since: String(NOW) } } };
    return undefined;
  };

  // The pages run on the real Date, which the test moves from timer to timer.
  const timers = new Map();
  let nextTimer = 0;
  const setTimer = (run, ms) => { nextTimer += 1; timers.set(nextTimer, { at: Date.now() + Math.max(0, ms), run }); return nextTimer; };
  let sleeping = 0;
  let longest = 0;
  hub.sleep = (ms) => new Promise((resolve) => {
    sleeping += 1;
    longest = Math.max(longest, ms);
    setTimer(() => { sleeping -= 1; resolve(); }, ms);
  });
  const calls = { read: 0, done: 0, inHub: 0 };
  const { fetch } = hub;
  hub.fetch = async (request) => {
    calls.inHub += 1;
    try {
      return await fetch.call(hub, request);
    } finally {
      calls.inHub -= 1;
    }
  };
  /** Until all is answered, or only waits for its turn in the object. */
  const settle = async () => {
    for (let quiet = 0; quiet < 5; quiet += 1) {
      const count = calls.read + calls.done + asked.length;
      await new Promise((resolve) => { setImmediate(resolve); });
      const open = calls.read - calls.done - (sleeping ? calls.inHub : 0);
      if (count !== calls.read + calls.done + asked.length || open) quiet = -1;
    }
  };
  const runUntil = async (end) => {
    for (;;) {
      await settle();
      const [id, timer] = [...timers].sort(([, a], [, b]) => a.at - b.at)[0] ?? [];
      if (!timer || timer.at > end) break;
      timers.delete(id);
      mock.timers.setTime(Math.max(Date.now(), timer.at));
      timer.run();
    }
    mock.timers.setTime(end);
  };
  const open = (device) => {
    const api = createApi(async (path) => {
      calls.read += 1;
      try {
        return await worker.fetch(new Request(APP + path, { headers: { Cookie: cookie } }), env);
      } finally {
        calls.done += 1;
      }
    });
    const page = createSources({
      api,
      device,
      now: Date.now,
      clock: createClock(Date.now),
      isVisible: () => true,
      setTimer,
      clearTimer: (id) => timers.delete(id),
    });
    page.start();
    return page;
  };

  // The ticks have been going at their full pace for one open page.
  const first = open(makeMemoryDevice());
  await runUntil(NOW + 10 * MINUTE - 1);
  const start = Date.now();
  const devices = Array.from({ length: 4 }, () => makeMemoryDevice());
  let pages = devices.map(open);
  for (const after of [15, 30, 45]) {
    await runUntil(start + after * SECOND);
    pages.forEach((page) => page.stop());
    pages = devices.map(open);
  }
  await runUntil(start + 4 * MINUTE);

  for (const page of [first, ...pages]) {
    const { status } = page.snapshot();
    for (const [name, { state }] of Object.entries(status)) assert.equal(state, 'ok', name);
    page.stop();
  }
  const listPages = asked.filter(({ path, at }) => at >= start && path.startsWith('/list/')).map(({ url }) => url.href);
  assert.equal(listPages.length, 25);
  assert.equal(new Set(listPages).size, listPages.length, 'each page once');
  const most = mostIn(MINUTE);
  t.diagnostic(`at most ${most} requests in 60 s, the longest wait ${longest} ms`);
  assert.ok(most <= 95, `${most} requests`);
  assert.ok(most > 60, `${most} requests: the ticks were going on`);
});
