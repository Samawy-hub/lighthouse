import { test, beforeEach, afterEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import { openD1 } from './d1.mjs';
import { openSession, SIGN_IN } from './session.mjs';
import { toEntry } from '../../src/data/normalize.js';
import worker, { LiveHub } from '../src/index.js';
import { runScheduled } from '../src/record.js';

const APP = 'https://app.example';
const KEY = 'pk_test_invented';
const NOW = Date.parse('2026-12-20T10:00Z');
const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const SEVEN = ['11', '12', '13', '14', '15', '16', '17'];
const FIELDS = ['action', 'project', 'bookTitle', 'leaveStart', 'leaveEnd', 'homeDate', 'leaveType', 'supervisor'];
const CONFIG = {
  team: '100',
  owner: '11',
  people: SEVEN,
  fields: Object.fromEntries(FIELDS.map((name) => [name, `field-${name}`])),
  lists: [
    { key: 'covers', id: '201', name: 'Covers', kind: 'services', waiting: [] },
    { key: 'fixes', id: '204', name: 'Fixes', kind: 'counts', waiting: ['open'] },
  ],
};

const realFetch = globalThis.fetch;
let env;
let cookie;
let logged;
let asked; // [{kind, user, url, at}] since the last `asked = []`
let world; // what ClickUp holds: {running: {user: raw}, entries: [raw], tasks: [raw]}, and whether it names the last page
let before; // called before an answer is made; what it gives is the answer instead
let inFlight;
let mostInFlight;
let hub;
let kept; // the promises given to state.waitUntil

beforeEach(async () => {
  mock.timers.enable({ apis: ['Date'], now: NOW });
  env = { ...SIGN_IN, DB: openD1(), CLICKUP_API_KEY: KEY, CLICKUP_CONFIG: JSON.stringify(CONFIG) };
  cookie = await openSession(env);
  logged = [];
  for (const name of ['log', 'error', 'warn']) mock.method(console, name, (line) => { logged.push(line); });
  asked = [];
  world = { running: {}, entries: [], tasks: [], saysLast: true };
  before = () => undefined;
  inFlight = 0;
  mostInFlight = 0;
  globalThis.fetch = answerAsClickUp;
  newHub();
});
afterEach(() => {
  mock.restoreAll();
  mock.timers.reset();
  globalThis.fetch = realFetch;
  const text = logged.join('\n');
  for (const hidden of [KEY, 'private', 'Nour', 'run-', 'task-', ...SEVEN.map((id) => `"${id}"`)]) {
    assert.ok(!text.includes(hidden), `${hidden} is never logged`);
  }
  assert.ok(mostInFlight <= 5, `${mostInFlight} requests at once`);
});

/** A new object, as after Cloudflare put the old one away. */
function newHub() {
  kept = [];
  hub = new LiveHub({ waitUntil: (promise) => { kept.push(promise); } }, env);
  env.LIVE = {
    idFromName: (name) => name,
    get(id) {
      assert.equal(id, 'live');
      return { fetch: (address, init) => hub.fetch(new Request(address, init)) };
    },
  };
}

function kindOf(url) {
  if (url.pathname.endsWith('/time_entries/current')) return 'timer';
  return url.pathname.endsWith('/time_entries') ? 'entries' : 'changes';
}

async function answerAsClickUp(address) {
  const url = new URL(address);
  const kind = kindOf(url);
  const request = { kind, url, at: Date.now(), user: kind === 'timer' ? url.searchParams.get('assignee') : null };
  asked.push(request);
  inFlight += 1;
  mostInFlight = Math.max(mostInFlight, inFlight);
  try {
    const other = await before(request);
    if (other !== undefined) return other instanceof Response ? other : new Response(JSON.stringify(other));
    // An answer takes a moment, so requests sent together are open together.
    await new Promise((resolve) => { setImmediate(resolve); });
    if (kind === 'timer') return new Response(JSON.stringify({ data: world.running[request.user] ?? null }));
    if (kind === 'entries') return new Response(JSON.stringify({ data: world.entries }));
    const since = Number(url.searchParams.get('date_updated_gt'));
    const tasks = world.tasks.filter((one) => !one.date_updated || Number(one.date_updated) > since);
    return new Response(JSON.stringify({ tasks: tasks.slice(0, 100), ...(world.saysLast ? { last_page: tasks.length <= 100 } : {}) }));
  } finally {
    inFlight -= 1;
  }
}

const later = (ms) => mock.timers.setTime(Date.now() + ms);
const get = (path, headers = { Cookie: cookie }) => worker.fetch(new Request(`${APP}/api/${path}`, { headers }), env);

async function live(since) {
  const res = await get(since === undefined ? 'live' : `live?since=${since}`);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('cache-control'), 'no-store');
  return res.json();
}

/** The next tick's answer. */
function next(since) {
  later(6 * SECOND);
  return live(since);
}

async function assertError(res, status, error) {
  assert.equal(res.status, status);
  assert.deepEqual(await res.json(), { error });
}

async function show(...users) {
  const body = JSON.stringify({ people: Object.fromEntries(SEVEN.map((id) => [id, { show: users.includes(id) }])) });
  await env.DB.prepare('INSERT INTO settings (id, body, version) VALUES (1, ?, 1) ON CONFLICT (id) DO UPDATE SET body = excluded.body')
    .bind(body).run();
}

const running = (id, user, start = NOW - HOUR) => ({ id, user: { id: Number(user) }, start: String(start), duration: String(-start) });
const ended = (id, user, start = NOW - HOUR, end = NOW) => (
  { id, user: { id: Number(user), username: 'Nour Adel' }, start: String(start), end: String(end), duration: String(end - start) });
const task = (id, updated = Date.now(), list = '201') => ({ id, name: 'private title', date_updated: String(updated), list: { id: list } });

const kinds = () => asked.map(({ kind }) => kind).sort();
const timersAsked = () => asked.filter(({ kind }) => kind === 'timer').map(({ user }) => user);
const ids = (list) => list?.map(({ id }) => id);
const failing = (wanted, status, headers) => {
  before = ({ kind, user }) => (wanted(kind, user) ? new Response(`private ${KEY}`, { status, headers }) : undefined);
};
const everything = () => true;

/** A promise to hold an answer back with, and a way to know that the requests have been sent. */
function gate() {
  let open;
  const opened = new Promise((resolve) => { open = resolve; });
  return { opened, open };
}
async function until(condition) {
  for (let i = 0; i < 1000 && !condition(); i += 1) await new Promise((resolve) => { setImmediate(resolve); });
  assert.ok(condition(), 'it never came');
}

// The route

test('live needs a session, a good `since` and the binding', async () => {
  await assertError(await get('live', {}), 401, { code: 'signed_out' });
  const boot = 'a'.repeat(12);
  for (const query of ['since=', 'since=1', `since=${boot}`, `since=${boot}.`, `since=${boot}.-1`, `since=${boot}.1.2`, 'since=ZZZZZZZZZZZZ.1',
    `since=${boot}.${'1'.repeat(16)}`, `since=${boot}.1%0A`, `since=${boot}.1&since=${boot}.1`, `since=${boot}.1&a=1`, 'user=11']) {
    await assertError(await get(`live?${query}`), 400, { code: 'bad_request' });
  }
  delete env.LIVE;
  await assertError(await get('live'), 500, { code: 'not_set_up' });
  assert.deepEqual(asked, []);
});

test('the inner routes of the object are not reachable from outside', async () => {
  for (const path of ['live/slow', 'live/state', 'slow', 'state', 'live/']) await assertError(await get(path), 404, { code: 'not_found' });
  const own = { Cookie: cookie, Origin: APP, 'Sec-Fetch-Site': 'same-origin', 'Content-Type': 'application/json' };
  for (const path of ['live', 'live/slow', 'slow']) {
    const res = await worker.fetch(new Request(`${APP}/api/${path}`, { method: 'POST', headers: own, body: '{}' }), env);
    await assertError(res, 404, { code: 'not_found' });
  }
  assert.equal(hub.slowUntil, 0);
});

test('a wrong configuration and an unexpected error end as everywhere else', async () => {
  env.CLICKUP_CONFIG = '{}';
  await assertError(await get('live'), 500, { code: 'not_set_up' });
  env.CLICKUP_CONFIG = JSON.stringify(CONFIG);
  mock.method(hub, 'save', () => { throw new TypeError(`private ${KEY}`); });
  await assertError(await get('live'), 502, { code: 'clickup_down' });
  const line = JSON.parse(logged.at(-1));
  assert.deepEqual([line.where, line.error], ['live', 'TypeError']);
  mock.restoreAll();
  assert.equal((await next()).error, null);
});

test('the first answer holds everything', async () => {
  world.running['12'] = running('run-1', '12');
  world.entries = [ended('run-0', '11'), running('run-1', '12')];
  world.tasks = [task('task-1', NOW - MINUTE), task('task-2', NOW - MINUTE, '204')];
  const answer = await live();
  assert.match(answer.version, /^[0-9a-f]{12}\.1$/);
  const nobody = Object.fromEntries(SEVEN.map((id) => [id, null]));
  assert.deepEqual(answer, {
    version: answer.version,
    now: NOW,
    askAgainIn: 6 * SECOND,
    day: '2026-12-20',
    users: SEVEN,
    timersAt: Object.fromEntries(SEVEN.map((id) => [id, NOW])),
    todayAt: NOW,
    todayUsers: SEVEN,
    changesAt: NOW,
    changesFrom: NOW - 2 * MINUTE,
    error: null,
    timers: { ...nobody, 12: toEntry(world.running['12']) },
    today: [toEntry(world.entries[0])],
    changes: world.tasks, // the page needs a counts list to see that a task left another one
  });
  assert.equal(answer.timers['12'].end, null);
  assert.deepEqual(kinds(), ['changes', 'entries', ...SEVEN.map(() => 'timer')]);
  assert.equal(mostInFlight, 5);
  const { searchParams } = asked.find(({ kind }) => kind === 'entries').url;
  assert.equal(searchParams.get('assignee'), SEVEN.join(','));
  assert.equal(searchParams.get('end_date'), String(Date.parse('2026-12-20T22:00Z') - 1));
});

// The ticks

test('two devices in one tick give one set of requests, and meet at the next one', async () => {
  const held = gate();
  before = () => held.opened;
  const first = live();
  await until(() => asked.length === 5);
  later(2 * SECOND);
  const second = live();
  held.open();
  const answers = await Promise.all([first, second]);
  assert.equal(asked.length, 9);
  assert.deepEqual(answers[0], answers[1]);
  assert.equal(answers[0].askAgainIn, 4 * SECOND, 'counted from the start of the tick');
});

test('before 6 s the kept answer is given, 300 ms early is enough', async () => {
  const { version } = await live();
  asked = [];
  later(5 * SECOND + 699);
  const answer = await live(version);
  assert.deepEqual(asked, []);
  assert.equal(answer.askAgainIn, SECOND, 'never less than a second');
  later(1);
  await live(version);
  assert.equal(asked.length, 6);
});

test('asking early does not make the ticks drift', async () => {
  await live();
  const starts = [];
  for (let i = 1; i <= 20; i += 1) {
    mock.timers.setTime(NOW + i * 6 * SECOND - 300);
    asked = [];
    const answer = await live();
    assert.equal(answer.askAgainIn, 6 * SECOND + 300);
    if (asked.length) starts.push(Date.now());
  }
  assert.equal(starts.length, 20);
  later(5 * SECOND + 999);
  asked = [];
  await live();
  assert.equal(asked.length, 0, '6 s after an early start is too early');
});

test('7 people take at most 60 requests a minute, with two devices', async () => {
  let { askAgainIn } = await live();
  later(askAgainIn);
  asked = [];
  for (const end = Date.now() + MINUTE; Date.now() < end; later(askAgainIn)) {
    const answers = await Promise.all([live(), live()]);
    ({ askAgainIn } = answers[0]);
  }
  assert.equal(asked.length, 60);
});

test('every timer is read again within 2 ticks', async () => {
  await live();
  asked = [];
  await next();
  assert.equal(timersAsked().length, 4);
  await next();
  assert.deepEqual([...new Set(timersAsked())].sort(), SEVEN);
});

test('people whose timer keeps failing do not hold up the others', async () => {
  await live();
  failing((kind, user) => ['11', '12', '13', '14'].includes(user), 500);
  await next();
  asked = [];
  await next();
  assert.ok(['15', '16', '17'].every((user) => timersAsked().includes(user)));
});

test('a tick reaches its end when the page that began it is gone', async () => {
  const held = gate();
  before = () => held.opened;
  live().catch(() => {}); // nobody waits for it
  await until(() => asked.length === 5);
  assert.equal(kept.length, 1);
  held.open();
  await kept[0];
  asked = [];
  assert.deepEqual((await live()).users, SEVEN);
  assert.deepEqual(asked, []);
});

test('an unexpected error is logged once, whether nobody or two pages waited', async () => {
  mock.method(hub, 'save', () => { throw new TypeError(`private ${KEY}`); });
  const answers = await Promise.all([get('live'), get('live')]);
  for (const res of answers) await assertError(res, 502, { code: 'clickup_down' });
  assert.equal(logged.length, 1);
  assert.deepEqual([JSON.parse(logged[0]).where, JSON.parse(logged[0]).error], ['live', 'TypeError']);
  later(6 * SECOND);
  hub.startTick(CONFIG, Date.now());
  await kept.at(-1);
  assert.equal(logged.length, 2);
});

// Timers and entries

test('a start, a switch and a stop are seen, with the ended entry in the same answer', async () => {
  await show('11');
  let { version } = await live();
  world.running['11'] = running('run-1', '11');
  let answer = await next(version);
  assert.equal(answer.timers['11'].id, 'run-1');
  assert.equal('today' in answer, false);

  world.running['11'] = running('run-2', '11');
  world.entries = [ended('run-1', '11')];
  answer = await next(answer.version);
  assert.equal(answer.timers['11'].id, 'run-2');
  assert.deepEqual(ids(answer.today), ['run-1']);

  delete world.running['11'];
  world.entries = [ended('run-1', '11'), ended('run-2', '11')];
  ({ version } = answer);
  answer = await next(version);
  assert.deepEqual(answer.timers, { 11: null });
  assert.deepEqual(ids(answer.today), ['run-1', 'run-2']);
});

test('the entries show the end first: the timer is read again', async () => {
  await show('11');
  world.running['11'] = running('run-1', '11');
  await live();
  world.entries = [ended('run-1', '11')];
  let reads = 0;
  before = ({ kind }) => {
    if (kind === 'timer') reads += 1;
    if (reads === 2) world.running['11'] = running('run-2', '11');
  };
  asked = [];
  assert.equal((await next()).timers['11'].id, 'run-2');
  assert.deepEqual(kinds(), ['changes', 'entries', 'timer', 'timer']);
});

test('the timer shows the end first: the entries are read again, once for all', async () => {
  await show('11', '12');
  world.running = { 11: running('run-1', '11'), 12: running('run-2', '12') };
  await live();
  world.running = {};
  let reads = 0;
  before = ({ kind }) => {
    if (kind === 'entries') reads += 1;
    if (reads === 2) world.entries = [ended('run-1', '11'), ended('run-2', '12')];
  };
  asked = [];
  const answer = await next();
  assert.equal(answer.timers['11'], null);
  assert.ok(ids(answer.today).includes('run-1'));
  assert.deepEqual(kinds(), ['changes', 'entries', 'entries', 'timer'], 'one of the two timers has its turn');
  assert.equal(answer.timers['12'], null, 'the second reading of the entries shows this end too');
});

test('an ended entry is never shown as running, however long ClickUp says so', async () => {
  world.running['17'] = running('run-1', '17');
  await live();
  world.entries = [ended('run-1', '17')];
  for (let i = 0; i < 4; i += 1) {
    const answer = await next();
    assert.equal(answer.timers['17'], null);
    assert.deepEqual(ids(answer.today), ['run-1']);
  }
});

test('someone whose second reading still gives the ended entry comes first at the next tick', async () => {
  world.running['11'] = running('run-1', '11');
  await live();
  world.entries = [ended('run-1', '11')];
  await next(); // reads 11 to 14, and 11 again
  asked = [];
  await next();
  assert.equal(timersAsked()[0], '11');
});

test('a timer without a task and one started yesterday are shown, and their end is seen', async () => {
  await show('11', '12');
  const yesterday = NOW - 13 * HOUR;
  world.running = { 11: running('run-1', '11'), 12: { ...running('run-2', '12', yesterday), task: { id: 'task-1', name: 'private title' } } };
  const first = await live();
  assert.equal(first.timers['11'].task, null);
  assert.deepEqual([first.timers['12'].start, first.timers['12'].end, first.timers['12'].task.id], [yesterday, null, 'task-1']);
  world.running = {};
  world.entries = [ended('run-1', '11'), ended('run-2', '12', yesterday)];
  const answer = await next(first.version);
  assert.deepEqual(answer.timers, { 11: null, 12: null });
  assert.deepEqual(answer.today.map(({ start }) => start), [NOW - HOUR, yesterday]);
});

test('an ended entry that is edited or deleted changes today only', async () => {
  world.entries = [ended('run-1', '11'), ended('run-2', '12')];
  const first = await live();
  world.entries[0] = ended('run-1', '11', NOW - HOUR, NOW - MINUTE);
  const edited = await next(first.version);
  assert.equal(edited.today[0].end, NOW - MINUTE);
  world.entries.shift();
  const deleted = await next(edited.version);
  assert.deepEqual(ids(deleted.today), ['run-2']);
  assert.equal('timers' in deleted, false);
});

test('todayUsers says for whom the entries were read', async () => {
  await show('11', '12');
  const { version } = await live();
  await show('11', '13');
  failing((kind) => kind === 'entries', 500);
  const failed = await next(version);
  assert.deepEqual([failed.users, failed.todayUsers, failed.today], [['11', '13'], ['11'], []]);
  before = () => undefined;
  const good = await next(failed.version);
  assert.deepEqual([good.todayUsers, good.today], [['11', '13'], []], 'the same entries, but of one more person');
  assert.notEqual(good.version, failed.version);
});

test('an entry deleted while it ran takes one more request, once', async () => {
  await show('11');
  world.running['11'] = running('run-1', '11');
  await live();
  world.running = {};
  asked = [];
  assert.equal((await next()).timers['11'], null);
  assert.equal(asked.length, 4);
  asked = [];
  await next();
  assert.equal(asked.length, 3);
});

test('a person newly shown is read at the next tick, and a person hidden is gone', async () => {
  await show('11', '12');
  world.running = { 12: running('run-2', '12'), 13: running('run-3', '13') };
  world.entries = [ended('run-0', '12')];
  const { version } = await live();
  await show('11', '13');
  failing((kind) => kind === 'entries', 500);
  asked = [];
  const answer = await next(version);
  assert.ok(timersAsked().includes('13'));
  assert.deepEqual(answer.users, ['11', '13']);
  assert.deepEqual(Object.keys(answer.timers), ['11', '13']);
  assert.deepEqual(Object.keys(answer.timersAt), ['11', '13']);
  assert.equal(answer.timers['13'].id, 'run-3');
  assert.deepEqual(answer.today, [], 'also when the entries could not be read');
});

test('with nobody shown only the changes are read', async () => {
  await show();
  const answer = await live();
  assert.deepEqual(kinds(), ['changes']);
  assert.deepEqual([answer.users, answer.timers, answer.today], [[], {}, []]);
});

// Versions

test('the same content keeps the version and is left out', async () => {
  world.running['11'] = running('run-1', '11');
  world.entries = [ended('run-0', '12'), ended('run-9', '12')];
  world.tasks = [task('task-1')];
  const { version } = await live();
  world.entries.reverse();
  const answer = await next(version);
  assert.equal(answer.version, version);
  for (const part of ['timers', 'today', 'changes']) assert.equal(part in answer, false, part);
  assert.equal(answer.todayAt, NOW + 6 * SECOND);
});

test('a device with an older version gets what changed since, and all of it after a restart', async () => {
  world.tasks = [task('task-1')];
  const first = await live();
  later(6 * SECOND);
  world.tasks.push(task('task-2'));
  const second = await live(first.version);
  assert.deepEqual(ids(second.changes), ['task-2']);
  later(6 * SECOND);
  world.tasks[0] = task('task-1');
  const third = await live(second.version);
  assert.deepEqual(ids(third.changes), ['task-1']);
  assert.equal('timers' in third, false);
  assert.deepEqual(ids((await live(first.version)).changes).sort(), ['task-1', 'task-2']);

  const [boot, number] = third.version.split('.');
  assert.equal((await live(`${boot}.${Number(number) + 1}`)).changes.length, 2, 'a number from the future');

  newHub();
  const after = await live(third.version);
  assert.notEqual(after.version.split('.')[0], boot);
  for (const part of ['timers', 'today', 'changes']) assert.ok(part in after, part);
});

// Changed tasks

const sinceAsked = () => Number(asked.find(({ kind }) => kind === 'changes').url.searchParams.get('date_updated_gt'));

test('each look begins 2 minutes before the last good one, so a change listed late is found', async () => {
  const { version } = await live();
  assert.equal(sinceAsked(), NOW - 2 * MINUTE);
  failing((kind) => kind === 'changes', 500);
  const failed = await next();
  assert.deepEqual([failed.changesAt, failed.error], [NOW, { code: 'clickup_down' }]);
  before = () => undefined;
  world.tasks = [task('task-1', NOW - 110 * SECOND)];
  asked = [];
  const answer = await next(version);
  assert.equal(sinceAsked(), NOW - 2 * MINUTE);
  assert.deepEqual(ids(answer.changes), ['task-1']);
  assert.equal(answer.changesFrom, NOW - 2 * MINUTE);
});

test('a task that comes again counts as changed by its content, unless it is older', async () => {
  const at = Date.now();
  const make = (updated, status) => ({ id: 'task-1', ...(updated ? { date_updated: String(updated) } : {}), status });
  let { version } = await live();
  const cases = [
    ['new', make(at, 'a'), true],
    ['the same', make(at, 'a'), false],
    ['equal time, other content', make(at, 'b'), true],
    ['older', make(at - 1, 'c'), false],
    ['newer', make(at + 1, 'c'), true],
    ['without a time', make(null, 'c'), true],
    ['the same without a time', make(null, 'c'), false],
    ['other content without a time', make(null, 'd'), true],
  ];
  for (const [name, one, hasChanged] of cases) {
    world.tasks = [one];
    const answer = await next(version);
    assert.deepEqual(answer.changes, hasChanged ? [one] : undefined, name);
    assert.equal(answer.version !== version, hasChanged, name);
    ({ version } = answer);
  }
});

test('a change is kept for 10 minutes', async () => {
  world.tasks = [task('task-1')];
  const { version } = await live();
  later(5 * MINUTE);
  world.tasks.push(task('task-2'));
  await live();
  later(5 * MINUTE + 1);
  const answer = await live();
  assert.deepEqual(ids(answer.changes), ['task-2']);
  assert.equal(answer.changesFrom, Date.now() - 10 * MINUTE);
  assert.deepEqual(ids((await live(version)).changes), ['task-2']);
});

test('after more than 10 minutes the set begins anew', async () => {
  world.tasks = [task('task-1')];
  const { version } = await live();
  world.tasks.push(task('task-2', NOW + 5 * MINUTE));
  later(10 * MINUTE + 1);
  world.tasks.push(task('task-3'));
  asked = [];
  const answer = await live(version);
  assert.equal(sinceAsked(), Date.now() - 2 * MINUTE);
  assert.equal(answer.changesFrom, Date.now() - 2 * MINUTE, 'the page catches up by itself');
  assert.deepEqual(ids(answer.changes), ['task-3']);
});

test('too much to parse empties the set, waits a minute, and does not meet the same burst again', async () => {
  const burst = (count, more) => Array.from({ length: count }, (_, i) => ({ ...task(`task-b${i}`), ...more }));
  const tooMuch = {
    'over 256 KB': () => { world.tasks = burst(3, { text: 'x'.repeat(100 * 1024) }); },
    'more than a page': () => { world.tasks = burst(101); },
    'a full page that does not say': () => { world.tasks = burst(100); world.saysLast = false; },
  };
  for (const [name, begin] of Object.entries(tooMuch)) {
    newHub();
    world.tasks = [task('task-1')];
    const { version } = await live();
    later(6 * SECOND);
    begin();
    const full = await live(version);
    const at = Date.now();
    assert.deepEqual([full.changesFrom, full.changesAt, full.error], [at, at, null], name);
    assert.deepEqual((await live()).changes, [], name);
    asked = [];
    for (let i = 0; i < 9; i += 1) await next();
    assert.ok(!kinds().includes('changes'), name);
    world.saysLast = true;
    world.tasks.push(task('task-late', at + SECOND));
    const answer = await next();
    assert.equal(sinceAsked(), at, name);
    assert.deepEqual([ids(answer.changes), answer.changesFrom], [['task-late'], at], name);
    for (let i = 0; i < 30; i += 1) await next();
    asked = [];
    await next();
    assert.equal(sinceAsked(), Date.now() - 6 * SECOND - 2 * MINUTE, `${name}: the usual look again`);
  }
});
test('an answer of exactly 256 KB is read, and its rest is not when it is longer', async () => {
  const text = (size) => {
    const [head, tail] = ['{"tasks":[{"id":"task-1","name":"', '"}],"last_page":true}'];
    return head + 'x'.repeat(size - head.length - tail.length) + tail;
  };
  before = ({ kind }) => (kind === 'changes' ? new Response(text(256 * 1024)) : undefined);
  assert.deepEqual(ids((await live()).changes), ['task-1']);
  let isCancelled = false;
  const endless = new ReadableStream({
    pull(controller) { controller.enqueue(new Uint8Array(64 * 1024)); },
    cancel() { isCancelled = true; },
  });
  before = ({ kind }) => (kind === 'changes' ? new Response(endless) : undefined);
  await next();
  assert.ok(isCancelled);
});

// Midnight

test('when midnight comes during a tick, the next question starts another at once', async () => {
  mock.timers.setTime(Date.parse('2026-12-20T21:59:59Z'));
  before = () => { mock.timers.setTime(Date.parse('2026-12-20T22:00:01Z')); };
  const first = await live();
  assert.deepEqual([first.day, first.askAgainIn], ['2026-12-20', SECOND]);
  before = () => undefined;
  asked = [];
  const second = await live(first.version);
  assert.equal(second.day, '2026-12-21');
  assert.ok('today' in second, 'the same entries, but of another day');
  assert.equal(asked.find(({ kind }) => kind === 'entries').url.searchParams.get('end_date'), String(Date.parse('2026-12-21T22:00Z') - 1));
  assert.equal(second.askAgainIn, 6 * SECOND);
});

// Failures

test('one failing request keeps the old data of its part only', async () => {
  await show('11', '12');
  world.running = { 11: running('run-1', '11'), 12: running('run-2', '12') };
  await live();
  world.running = { 11: running('run-1', '11'), 12: running('run-3', '12') };
  failing((kind, user) => user === '11' || kind === 'entries', 500);
  await next();
  const answer = await next();
  assert.deepEqual(answer.error, { code: 'clickup_down' });
  assert.deepEqual([answer.timers['11'].id, answer.timers['12'].id], ['run-1', 'run-3']);
  assert.equal(answer.timersAt['11'], NOW);
  assert.ok(answer.timersAt['12'] > NOW);
  assert.equal(answer.todayAt, NOW);
  assert.equal(answer.changesAt, NOW + 12 * SECOND);
  assert.equal(answer.askAgainIn, 6 * SECOND);
});

test('a person whose first reading fails is absent, not null', async () => {
  failing((kind, user) => user === '11', 500);
  const answer = await live();
  assert.deepEqual(Object.keys(answer.timers), SEVEN.slice(1));
  assert.equal('11' in answer.timersAt, false);
  before = () => undefined;
  assert.equal((await next()).timers['11'], null);
});

test('answers that make no sense are failures', async () => {
  for (const body of ['<html>', 'null', '{}', '{"data":5,"tasks":5}', '{"data":[{}]}', '{"data":[]}', '{"data":{"id":"run-1","user":{"id":99}}}']) {
    newHub();
    before = () => new Response(body);
    const answer = await live();
    assert.deepEqual(answer.error, { code: 'clickup_down' }, body);
    for (const part of ['timers', 'changes']) assert.equal(part in answer, false, `${part} ${body}`);
    assert.equal('today' in answer, body.startsWith('{"data":['), body);
  }
});

test('"slow down" stops the rest of the tick and every request until the time has passed', async () => {
  const { version } = await live();
  asked = [];
  failing((kind) => kind === 'entries', 429, { 'Retry-After': '40' });
  const answer = await next(version);
  assert.deepEqual(answer.error, { code: 'slow_down', retryAfter: 40 });
  assert.equal(answer.askAgainIn, 40 * SECOND);
  assert.equal(asked.length, 5, 'the sixth is not sent');
  before = () => undefined;
  asked = [];
  later(40 * SECOND - 1);
  assert.deepEqual((await live()).error, { code: 'slow_down', retryAfter: 1 });
  assert.deepEqual(asked, []);
  later(1);
  assert.equal((await live()).error, null);
});

test('nothing waiting is sent after "slow down"', async () => {
  failing(everything, 429, { 'Retry-After': '40' });
  await live();
  assert.equal(asked.length, 5, 'those already sent together');
});

test('after "slow down" the later parts of a tick are left out too', async () => {
  const slow = () => new Response('', { status: 429, headers: { 'Retry-After': '40' } });
  const everyone = Object.fromEntries(SEVEN.map((user) => [user, running(`run-${user}`, user)]));
  world.running = everyone;
  await live();
  world.entries = SEVEN.map((user) => ended(`run-${user}`, user));
  asked = [];
  before = () => (asked.length > 6 ? slow() : undefined);
  await next();
  assert.equal(asked.length, 6 + 5, '7 timers to read again, 5 at once');
  assert.deepEqual(timersAsked().length, 4 + 5);

  newHub();
  before = () => undefined;
  world.entries = [];
  await live();
  world.running = {};
  asked = [];
  before = ({ kind }) => (kind === 'changes' ? slow() : undefined);
  await next();
  assert.deepEqual(kinds(), ['changes', 'entries', 'timer', 'timer', 'timer'], 'the entries are not read again');
});

test('"slow down" holds for 5 minutes at most', async () => {
  failing(everything, 429, { 'Retry-After': '86400' });
  const answer = await live();
  assert.deepEqual([answer.askAgainIn, answer.error], [5 * MINUTE, { code: 'slow_down', retryAfter: 300 }]);
});

test('a refused key and "slow down" in one tick: the key is named, and its 60 s stay', async () => {
  const slow = () => new Response('', { status: 429, headers: { 'Retry-After': '5' } });
  const refused = () => new Response('', { status: 401 });
  const pause = () => new Promise((resolve) => { setTimeout(resolve, 5); });
  for (const [first, second] of [[refused, slow], [slow, refused]]) {
    newHub();
    before = async ({ kind }) => {
      if (kind === 'entries') return first();
      await pause();
      return second();
    };
    const answer = await live();
    assert.deepEqual([answer.error, answer.askAgainIn], [{ code: 'key_refused' }, MINUTE]);
  }
});

test('nothing good in a tick is a reason to wait longer, whatever the code', async () => {
  for (const [status, code] of [[404, 'not_found'], [400, 'bad_request'], [500, 'clickup_down'], [429, 'slow_down']]) {
    newHub();
    failing(everything, status, { 'Retry-After': '1' });
    const waits = [];
    for (let i = 0; i < 5; i += 1) {
      const { askAgainIn, error } = await live();
      assert.equal(error.code, code);
      waits.push(askAgainIn / SECOND);
      later(askAgainIn);
    }
    assert.deepEqual(waits, [12, 24, 48, 60, 60], code);
  }
});

test('a refused key is tried again after 60 s, and an answer without any data is still 200', async () => {
  failing(everything, 401);
  const answer = await live();
  assert.deepEqual(answer, {
    version: answer.version, now: NOW, askAgainIn: MINUTE, day: null, users: SEVEN, timersAt: {}, todayAt: null, todayUsers: null, changesAt: null,
    changesFrom: null, error: { code: 'key_refused' },
  });
  asked = [];
  later(MINUTE - 1);
  await live();
  assert.deepEqual(asked, []);
  before = () => undefined;
  later(1);
  assert.equal((await live()).error, null);
});

test('when ClickUp is down the ticks come at 12, 24, 48, 60 s, and at 6 s after a good one', async () => {
  failing(everything, 500);
  let answer = await live();
  const waits = [answer.askAgainIn];
  while (waits.length < 5) {
    later(answer.askAgainIn);
    answer = await live();
    waits.push(answer.askAgainIn);
  }
  assert.deepEqual(waits.map((ms) => ms / SECOND), [12, 24, 48, 60, 60]);
  before = () => undefined;
  later(MINUTE);
  answer = await live();
  assert.deepEqual([answer.error, answer.askAgainIn], [null, 6 * SECOND]);
  failing(everything, 500);
  assert.equal((await next()).askAgainIn, 12 * SECOND);
});

test('a store that fails is an error of the tick, and the old data stays', async () => {
  world.running['11'] = running('run-1', '11');
  await live();
  const db = env.DB;
  env.DB = { prepare: (sql) => (sql.includes('settings') ? { first: async () => { throw new Error('private'); } } : db.prepare(sql)) };
  asked = [];
  const answer = await next();
  assert.deepEqual(asked, []);
  assert.deepEqual(answer.error, { code: 'clickup_down' });
  assert.equal(answer.timers['11'].id, 'run-1');
  env.DB = db;
  assert.equal((await next()).error, null);
});

// Room for the others

test('a rule or a count makes the ticks slow for 2 minutes, reading actions does not', async () => {
  const run = (time) => worker.scheduled({ scheduledTime: time }, env, {});
  await run(NOW);
  assert.equal(hub.slowUntil, 0);

  const night = Date.parse('2026-12-19T23:10Z');
  await env.DB.prepare('INSERT OR REPLACE INTO jobs (name, last_ok) VALUES (?, ?)').bind('actions:covers', night - HOUR).run();
  before = ({ url }) => (url.pathname.startsWith('/api/v2/list/') ? { tasks: [], last_page: true } : undefined);
  await live();
  await runScheduled(env, night, async () => {});
  const waits = [];
  for (let i = 0; i < 7; i += 1) {
    const { askAgainIn } = await live();
    waits.push(askAgainIn / SECOND);
    later(askAgainIn);
  }
  assert.deepEqual(waits, [20, 20, 20, 20, 20, 20, 6]);
});

/** Asks as two pages do until `end`, always as early as is allowed. */
async function askUntil(end) {
  for (;;) {
    const [{ askAgainIn }] = await Promise.all([live(), live()]);
    const at = Date.now() + askAgainIn - 300;
    if (at >= end) break;
    mock.timers.setTime(at);
  }
  mock.timers.setTime(end);
}

function mostInAMinute() {
  const times = asked.map(({ at }) => at).sort((a, b) => a - b);
  return Math.max(...times.map((from) => times.filter((at) => at >= from && at < from + MINUTE).length));
}

test('never more than 100 requests in any 60 s, also around the burst of a count', async () => {
  const night = Date.parse('2026-12-19T23:10Z');
  const most = [];
  // ClickUp ignores the page number: the count takes all the 45 requests it may.
  before = ({ url }) => (url.pathname.startsWith('/api/v2/list/') ? { tasks: [task('task-1')], last_page: false } : undefined);
  for (let offset = 0; offset < 6; offset += 1) {
    await env.DB.prepare('DELETE FROM jobs').run();
    await env.DB.prepare('INSERT INTO jobs (name, last_ok) VALUES (?, ?)').bind('actions:covers', night - HOUR).run();
    newHub();
    asked = [];
    mock.timers.setTime(night - 3 * MINUTE - offset * SECOND);
    await askUntil(night);
    const waits = [];
    const result = await runScheduled(env, night, async (ms) => {
      waits.push(ms);
      await askUntil(Date.now() + ms);
    });
    assert.deepEqual([result.job, result.requests, waits], ['count:fixes:open', 45, [45 * SECOND]]);
    await askUntil(night + 6 * MINUTE);
    most.push(mostInAMinute());
    assert.ok(most.at(-1) <= 100, `${most.at(-1)} requests, ${offset}`);
  }
  assert.ok(Math.min(...most) > 60, String(most));
});

test('/slow says whether a tick began in the last minute, and never stops one', async () => {
  const slow = async () => (await env.LIVE.get('live').fetch('https://live/slow', { method: 'POST' })).json();
  assert.deepEqual(await slow(), { wasReading: false });
  await live();
  later(MINUTE - 1);
  assert.deepEqual(await slow(), { wasReading: true });
  later(1);
  assert.deepEqual(await slow(), { wasReading: false });
});