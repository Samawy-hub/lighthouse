import { test, beforeEach, afterEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import { openD1 } from './d1.mjs';
import { openSession, SIGN_IN } from './session.mjs';
import { addDays, dayStart } from '../../src/rules/time.js';
import { ruleWriteId } from '../../src/rules/standing.js';
import { runScheduled } from '../src/record.js';
import { runRule } from '../src/rules.js';
import worker from '../src/index.js';

const APP = 'https://app.example';
const API = 'https://api.clickup.com/api';
const KEY = 'pk_test_invented';
const HOUR = 3600_000;
const MINUTE = 60_000;
const OWNER = '770001';
const NOUR = '770002';
const OMAR = '770003';
const SELF = 'chan-self';
const TODAY = '2026-12-20'; // a Sunday
const THURSDAY = '2026-12-17';
const LONG_AGO = '2026-12-01';
const at = (time, day = TODAY, zone = '+02:00') => Date.parse(`${day}T${time}${zone}`);
const SEEN = at('10:30');
const ELEVEN = at('11:00');
const NOON = at('12:00');

const FIELDS = ['action', 'project', 'bookTitle', 'leaveStart', 'leaveEnd', 'homeDate', 'leaveType', 'supervisor'];
const CONFIG = {
  team: '880100',
  owner: OWNER,
  people: [OWNER, NOUR],
  fields: Object.fromEntries(FIELDS.map((name) => [name, `field-${name}`])),
  lists: [
    { key: 'covers', id: '990201', name: 'Covers', kind: 'services', waiting: [] },
    { key: 'leave', id: '990205', name: 'Leave', kind: 'leave', waiting: [] },
    { key: 'home', id: '990206', name: 'Home', kind: 'home', waiting: [] },
  ],
};
const TIMER = `/v2/team/${CONFIG.team}/time_entries/current`;
const ENTRIES = `/v2/team/${CONFIG.team}/time_entries`;
const LEAVES = '/v2/list/990205/task';
const HOME = '/v2/list/990206/task';
const SERVICES = '/v2/list/990201/task';
const CHAT = `/v3/workspaces/${CONFIG.team}/chat/channels`;

const realFetch = globalThis.fetch;
let cookie;
let env;
let asked; // [{method, path, query, body}]
let sent; // [{to, text}]
let logged;
let team; // what ClickUp holds
let timers;
let entries;
let leaves;
let homes;
let broken; // path -> (user) => Response | undefined

const person = (more) => ({ show: true, nameAr: 'نور', form: 'f', ...more });
const entry = (user, start, end) => ({ id: 'e1', user: { id: Number(user) }, start: String(start), end: String(end), duration: String(end - start) });
const running = (user, start) => ({ id: 'e9', user: { id: Number(user) }, start: String(start), duration: String(-start) });

function leaveTask(user, from, to, status = 'approved') {
  const date = (day) => (day ? String(dayStart(day) + 4 * HOUR) : undefined);
  return {
    id: `leave-${from}`,
    status: { status },
    assignees: user ? [{ id: Number(user) }] : [],
    date_created: '1',
    custom_fields: [{ id: 'field-leaveStart', value: date(from) }, { id: 'field-leaveEnd', value: date(to) }],
  };
}

/** ClickUp's own filter on the first day. Whether a range holds its two ends is not known: here it does not. */
function inRange(tasks, query) {
  if (!query.has('custom_fields')) return tasks;
  const [{ field_id: id, value: [low, high] }] = JSON.parse(query.get('custom_fields'));
  return tasks.filter(({ custom_fields: fields }) => {
    const value = Number(fields.find((field) => field.id === id).value);
    return value > low && value < high;
  });
}

async function clickup(method, path, query, body) {
  const user = query.get('assignee') ?? query.get('assignees[]');
  const own = await broken[path]?.(user, query);
  if (own) return own;
  if (path === '/v2/team') {
    return Response.json({ teams: [{ id: CONFIG.team, members: team.map(([id, username]) => ({ user: { id: Number(id), username } })) }] });
  }
  if (path === TIMER) return Response.json({ data: timers[user] ?? null });
  if (path === ENTRIES) {
    const [from, to] = [Number(query.get('start_date')), Number(query.get('end_date'))];
    return Response.json({ data: entries.filter((one) => String(one.user.id) === user && one.start >= from && one.start <= to) });
  }
  if (path === LEAVES || path === HOME) {
    const all = path === LEAVES ? leaves : homes;
    const tasks = user ? all.filter((task) => task.assignees.some(({ id }) => String(id) === user)) : all;
    return Response.json({ tasks: inRange(tasks, query), last_page: true });
  }
  if (method === 'POST' && path === `${CHAT}/direct_message`) {
    return Response.json({ data: { id: body.user_ids ? `chan-${body.user_ids[0]}` : SELF, type: 'DM' } });
  }
  const channel = new RegExp(`^${CHAT}/([^/]+)/messages$`).exec(path)?.[1];
  assert.ok(method === 'POST' && channel, `not expected: ${method} ${path}`);
  sent.push({ to: channel === SELF ? 'self' : channel.slice('chan-'.length), text: body.content });
  return Response.json({ id: 'm1' }, { status: 201 });
}

beforeEach(async () => {
  mock.timers.enable({ apis: ['Date'], now: SEEN });
  env = {
    ...SIGN_IN, DB: openD1(), CLICKUP_API_KEY: KEY, CLICKUP_CONFIG: JSON.stringify(CONFIG),
  };
  cookie = await openSession(env);
  asked = [];
  sent = [];
  logged = [];
  timers = {};
  entries = [];
  leaves = [];
  homes = [];
  broken = {};
  team = [[OWNER, 'Lead Person'], [NOUR, 'Nour Adel'], [OMAR, 'Omar Samir']];
  for (const name of ['log', 'error', 'warn', 'info', 'debug']) mock.method(console, name, (...args) => { logged.push(...args); });
  globalThis.fetch = async (address, init) => {
    const url = new URL(address);
    const path = url.pathname.slice('/api'.length);
    assert.ok(url.href.startsWith(API));
    const body = init.body && JSON.parse(init.body);
    asked.push({ method: init.method, path, query: url.searchParams, body });
    return clickup(init.method, path, url.searchParams, body);
  };
  await save();
});

afterEach(() => {
  mock.restoreAll();
  mock.timers.reset();
  globalThis.fetch = realFetch;
  const text = logged.join('\n');
  for (const secret of [KEY, 'Nour', 'Omar', 'Lead', 'نور', 'عمر', '7700', 'chan-', 'leave-', 'rule-', 'trial-', CONFIG.team]) {
    assert.ok(!text.includes(secret), `logged: ${secret}`);
  }
  for (const line of logged) {
    const keys = Object.keys(JSON.parse(line)).join();
    assert.ok(['kind,state,code', 'where,job,ok,code,requests'].includes(keys), keys);
  }
});

// The store

const insert = (table, row) => env.DB.prepare(
  `INSERT OR REPLACE INTO ${table} (${Object.keys(row)}) VALUES (${Object.keys(row).map(() => '?')})`,
).bind(...Object.values(row)).run();
const rows = async (table) => (await env.DB.prepare(`SELECT * FROM ${table}`).all()).results;
const checks = async (rule = 'seen') => (await rows('rule_checks')).filter((row) => row.rule === rule).map((row) => row.user_id).sort();
const jobRow = async (name) => (await rows('jobs')).find((row) => row.name === name);
const clearDay = () => env.DB.batch(['writes', 'rule_checks', 'jobs', 'skips'].map((name) => env.DB.prepare(`DELETE FROM ${name}`)));

/** Every rule is on, and past its trial, unless `trial` says otherwise. */
async function save({ people = { [NOUR]: person() }, rules = {}, trial = LONG_AGO, ...more } = {}) {
  const on = { on: true };
  const body = { people, rules: { on: true, seen: on, unexplained: on, behind: on, stuck: on, reminder: on, ...rules }, ...more };
  await insert('settings', { id: 1, body: JSON.stringify(body), version: 1 });
  for (const rule of ['seen', 'unexplained', 'behind', 'stuck', 'reminder']) await insert('rule_trials', { rule, day: trial });
}

/** What a finished trial of a server's rule leaves behind. Without it a scheduled run starts the trial again. */
const trialHappened = async (day = LONG_AGO) => {
  for (const rule of ['seen', 'unexplained']) await insert('jobs', { name: `rule:${rule}`, last_ok: at('10:30', day), last_error: null });
};

const addWrite = (more) => insert('writes', {
  id: `press-${Math.random()}`, kind: 'message', user_id: NOUR, rule: null, trial: 0, state: 'sent', created_at: SEEN - HOUR, ...more,
});

/** Eight people, the most one run checks. */
function manyPeople(count = 8) {
  const ids = Array.from({ length: count }, (_, i) => String(770010 + i));
  team = [[OWNER, 'Lead Person'], ...ids.map((id) => [id, `Person ${id}`])];
  return { ids, people: Object.fromEntries(ids.map((id) => [id, person()])) };
}

const paths = () => asked.map(({ path }) => path);
const posts = () => asked.filter(({ method }) => method !== 'GET');
const fails = (status) => () => new Response('{}', { status });

/** Nothing went out, and the person is left for the next run. */
async function assertLeft(name, rule = 'seen') {
  assert.deepEqual(posts(), [], name);
  assert.deepEqual(await rows('writes'), [], name);
  assert.deepEqual(await checks(rule), [], name);
  assert.equal((await jobRow(`rule:${rule}`))?.last_ok ?? null, null, name);
}

// Nobody seen

test('someone with no timer, no hours and no leave gets one message, and the rule is finished for the day', async () => {
  await runRule(env, SEEN, 'seen');
  assert.equal(sent.length, 1);
  assert.equal(sent[0].to, NOUR);
  assert.match(sent[0].text, /^صباح الفل يا نور\nلسه ما ظهرتيش النهاردة/);
  const [write] = await rows('writes');
  assert.deepEqual([write.id, write.user_id, write.rule, write.trial, write.state], [ruleWriteId('seen', NOUR, TODAY, TODAY), NOUR, 'seen', 0, 'sent']);
  assert.deepEqual(await rows('rule_checks'), [{ rule: 'seen', day: TODAY, user_id: NOUR }]);
  assert.deepEqual(await jobRow('rule:seen'), { name: 'rule:seen', last_ok: SEEN, last_error: null });
});

test('the reads come right before the message, in their order, about that person and day', async () => {
  await runRule(env, SEEN, 'seen');
  assert.deepEqual(paths(), ['/v2/team', TIMER, ENTRIES, LEAVES, `${CHAT}/direct_message`, `${CHAT}/chan-${NOUR}/messages`]);
  const [, timer, hours, leave] = asked;
  assert.equal(timer.query.get('assignee'), NOUR);
  assert.equal(hours.query.get('assignee'), NOUR);
  assert.equal(Number(hours.query.get('start_date')), dayStart(TODAY) - 24 * HOUR);
  assert.equal(Number(hours.query.get('end_date')), dayStart('2026-12-21') - 1);
  assert.equal(leave.query.get('assignees[]'), NOUR);
  assert.equal(leave.query.get('include_closed'), 'true');
});

test('someone who starts one minute before gets nothing', async () => {
  const cases = {
    'a running timer': () => { timers[NOUR] = running(NOUR, SEEN - MINUTE); },
    'a short entry': () => { entries = [entry(NOUR, SEEN - MINUTE, SEEN - 1000)]; },
    'work that crossed midnight': () => { entries = [entry(NOUR, dayStart(TODAY) - HOUR, dayStart(TODAY) + HOUR)]; },
  };
  for (const [name, start] of Object.entries(cases)) {
    await clearDay();
    timers = {};
    entries = [];
    start();
    await runRule(env, SEEN, 'seen');
    assert.deepEqual(sent, [], name);
    assert.deepEqual(await checks(), [NOUR], name);
  }
});

test('hours of yesterday, up to midnight, are not hours of today', async () => {
  entries = [entry(NOUR, dayStart(TODAY) - HOUR, dayStart(TODAY))];
  await runRule(env, SEEN, 'seen');
  assert.equal(sent.length, 1);
});

test('approved or waiting leave today, skipped, hidden, no form, or gone from the workspace: nothing', async () => {
  const cases = {
    approved: () => { leaves = [leaveTask(NOUR, TODAY, TODAY)]; },
    waiting: () => { leaves = [leaveTask(NOUR, '2026-12-15', '2026-12-22', 'new request')]; },
    'in review': () => { leaves = [leaveTask(NOUR, TODAY, null, 'in review')]; },
    'its two dates swapped': () => { leaves = [leaveTask(NOUR, '2026-12-22', THURSDAY, 'new request')]; },
    'the longest leave, its two dates swapped': () => { leaves = [leaveTask(NOUR, addDays(TODAY, 59), TODAY)]; },
    'skipped, every rule': () => insert('skips', { user_id: NOUR, day: TODAY, rule: '' }),
    'skipped, this rule': () => insert('skips', { user_id: NOUR, day: TODAY, rule: 'seen' }),
    hidden: () => save({ people: { [NOUR]: person({ show: false }) } }),
    'no form': () => save({ people: { [NOUR]: person({ form: '' }) } }),
    'no Arabic name': () => save({ people: { [NOUR]: person({ nameAr: ' ' }) } }),
    'a text that is not complete': () => save({ texts: { seenA: { f: '{greeting} {book}' } } }),
    'gone from the workspace': () => { team = team.filter(([id]) => id !== NOUR); },
  };
  for (const [name, change] of Object.entries(cases)) {
    await clearDay();
    await save();
    leaves = [];
    await change();
    await runRule(env, SEEN, 'seen');
    assert.deepEqual(posts(), [], name);
    assert.equal((await jobRow('rule:seen')).last_ok, SEEN, name);
  }
});

test('rejected leave, leave on other days, leave of others and a day at home stop nothing', async () => {
  leaves = [leaveTask(NOUR, TODAY, TODAY, 'rejected'), leaveTask(NOUR, '2026-12-21', '2026-12-22'), leaveTask(OMAR, TODAY, TODAY)];
  homes = [leaveTask(NOUR, TODAY, TODAY)];
  broken[LEAVES] = () => Response.json({ tasks: leaves, last_page: true });
  await runRule(env, SEEN, 'seen');
  assert.equal(sent.length, 1);
  assert.ok(!paths().includes(HOME));
});

const UNREAD = [
  [TIMER, 'timer 500', fails(500)],
  [TIMER, 'timer 204', () => new Response(null, { status: 204 })],
  [TIMER, 'timer 201', () => Response.json({ data: null }, { status: 201 })],
  [TIMER, 'timer without data', () => Response.json({})],
  [TIMER, 'timer not an entry', () => Response.json({ data: [] })],
  [TIMER, 'timer of someone else', () => Response.json({ data: running(OMAR, SEEN - HOUR) })],
  [ENTRIES, 'entries 429', fails(429)],
  [ENTRIES, 'entries 201', () => Response.json({ data: [] }, { status: 201 })],
  [ENTRIES, 'entries without data', () => Response.json({ err: 'x' })],
  [ENTRIES, 'entries null', () => Response.json({ data: null })],
  [ENTRIES, 'entries cut off', () => new Response('{"data":[')],
  [ENTRIES, 'entries of someone else', () => Response.json({ data: [entry(OMAR, SEEN - HOUR, SEEN)] })],
  [ENTRIES, 'an entry without a start', () => Response.json({ data: [{ id: 'e1', user: { id: NOUR } }] })],
  [LEAVES, 'leave 500', fails(500)],
  [LEAVES, 'leave without tasks', () => Response.json({})],
  [LEAVES, 'leave page 2', (user, query) => (query.get('page') === '0' ? Response.json({ tasks: [leaveTask(NOUR, LONG_AGO, LONG_AGO)] }) : fails(500)())],
  ['/v2/team', 'members 500', fails(500)],
  ['/v2/team', 'members missing', () => Response.json({ teams: [{ id: CONFIG.team }] })],
];

test('when timers, entries, leave or members cannot be read in full, nothing goes, and the next run tries again', async () => {
  for (const rule of ['seen', 'unexplained']) {
    for (const [path, name, answer] of UNREAD) {
      await clearDay();
      asked = [];
      broken = { [path]: answer };
      const now = rule === 'seen' ? SEEN : ELEVEN;
      await assert.rejects(runRule(env, now, rule), { name: 'ClickUpError' }, name);
      await assertLeft(`${rule}: ${name}`, rule);
      broken = {};
      await runRule(env, now + 10 * MINUTE, rule);
      assert.equal(sent.splice(0).length, 1, `${rule}: ${name}`);
    }
  }
});

test('one person who cannot be read does not stop the others', async () => {
  await save({ people: { [NOUR]: person(), [OMAR]: person({ nameAr: 'عمر', form: 'm' }) } });
  broken[TIMER] = (user) => (user === NOUR ? fails(500)() : undefined);
  await assert.rejects(runRule(env, SEEN, 'seen'));
  assert.deepEqual(sent.map(({ to }) => to), [OMAR]);
  assert.deepEqual(await checks(), [OMAR]);
  broken = {};
  await runRule(env, SEEN + 10 * MINUTE, 'seen');
  assert.deepEqual(sent.map(({ to }) => to), [OMAR, NOUR]);
});

test('after "slow down" or a refused key nobody else is tried, and the next run goes on there', async () => {
  const { ids, people } = manyPeople(4);
  for (const [path, status, code] of [[TIMER, 429, 'slow_down'], [LEAVES, 403, 'key_refused'], [`${CHAT}/direct_message`, 429, 'slow_down']]) {
    await clearDay();
    await save({ people });
    await trialHappened();
    sent = [];
    asked = [];
    let calls = 0;
    broken = { [path]: () => { calls += 1; return calls > 1 ? fails(status)() : undefined; } };
    const { job, ok, code: named } = await runScheduled(env, SEEN);
    assert.deepEqual([job, ok, named], ['rule:seen', false, code], path);
    assert.equal(calls, 2, path);
    assert.equal(paths().at(-1), path, 'nothing is asked after it');
    assert.deepEqual([sent.map(({ to }) => to), await checks()], [ids.slice(0, 1), ids.slice(0, 1)], path);
    assert.equal((await jobRow('rule:seen')).last_error, code);
    broken = {};
    await runScheduled(env, SEEN + 10 * MINUTE);
    assert.deepEqual(sent.map(({ to }) => to), ids, path);
  }
});

test('two runs at once send one message each', async () => {
  const { ids, people } = manyPeople(3);
  await save({ people });
  // Each run waits at its last read until the other is there too.
  const waiting = new Map();
  broken[LEAVES] = async (user) => {
    if (!waiting.has(user)) {
      const gate = {};
      gate.both = new Promise((resolve) => { gate.open = resolve; });
      waiting.set(user, gate);
      await gate.both;
    } else waiting.get(user).open();
  };
  await Promise.all([runRule(env, SEEN, 'seen'), runRule(env, SEEN, 'seen')]);
  assert.equal(paths().filter((path) => path === LEAVES).length, 6, 'both runs read everyone');
  assert.deepEqual(sent.map(({ to }) => to).sort(), ids);
  assert.equal((await rows('writes')).length, 3);
});

test('a second run in the window sends nothing more', async () => {
  await runRule(env, SEEN, 'seen');
  asked = [];
  await runRule(env, SEEN + 10 * MINUTE, 'seen');
  assert.deepEqual(asked, []);
  // Also when the first run could not note whom it had checked.
  await env.DB.batch(['rule_checks', 'jobs'].map((name) => env.DB.prepare(`DELETE FROM ${name}`)));
  await runRule(env, SEEN + 20 * MINUTE, 'seen');
  assert.deepEqual(posts(), []);
  assert.equal(sent.length, 1);
});

test('a run cut off after 3 of 8 people: the next run sends the other 5', async () => {
  const { ids, people } = manyPeople();
  await save({ people });
  let reached;
  const cut = new Promise((resolve) => { reached = resolve; });
  broken[TIMER] = (user) => (user === ids[3] ? new Promise(() => { reached(); }) : undefined);
  runRule(env, SEEN, 'seen'); // never ends
  await cut;
  assert.deepEqual(sent.map(({ to }) => to), ids.slice(0, 3));
  broken = {};
  await runRule(env, SEEN + 10 * MINUTE, 'seen');
  assert.deepEqual(sent.map(({ to }) => to), ids);
  assert.equal((await jobRow('rule:seen')).last_ok, SEEN + 10 * MINUTE);
});

test('one run checks at most 8 people, within 45 requests, and is not finished before the last', async () => {
  const { ids, people } = manyPeople(10);
  await save({ people });
  await runRule(env, SEEN, 'seen');
  assert.deepEqual(sent.map(({ to }) => to), ids.slice(0, 8));
  assert.ok(asked.length <= 45, String(asked.length));
  assert.equal(await jobRow('rule:seen'), undefined);
  await runRule(env, SEEN + 10 * MINUTE, 'seen');
  assert.deepEqual(sent.map(({ to }) => to), ids);
});

test('when more than 45 requests are needed, the run stops before the limit and goes on in the next', async () => {
  const { ids, people } = manyPeople();
  await save({ people });
  // Two pages of leave for each: 6 requests a person.
  broken[LEAVES] = (user, query) => Response.json({ tasks: [leaveTask(user, LONG_AGO, LONG_AGO)], last_page: query.get('page') === '1' });
  await runRule(env, SEEN, 'seen');
  assert.equal(asked.length, 1 + 7 * 6);
  assert.deepEqual(sent.map(({ to }) => to), ids.slice(0, 7));
  assert.deepEqual(await checks(), ids.slice(0, 7));
  assert.equal(await jobRow('rule:seen'), undefined, 'not finished');
  await runRule(env, SEEN + 10 * MINUTE, 'seen');
  assert.deepEqual(sent.map(({ to }) => to), ids);
});

test('when the reads of a person use up the requests, no message is begun', async () => {
  const run = { requests: 38 };
  broken[LEAVES] = (user, query) => Response.json({ tasks: [leaveTask(user, LONG_AGO, LONG_AGO)], last_page: query.get('page') === '2' });
  await runRule(env, SEEN, 'seen', run); // 38, the members, 5 reads: one is left, and a message needs two
  assert.equal(run.requests, 44);
  await assertLeft('one request left');
});

test('the store is asked fewer than 50 times in the longest run', async () => {
  const { people } = manyPeople();
  const real = env.DB;
  let statements = 0;
  const counting = (one) => ({
    ...one,
    bind: (...values) => counting(one.bind(...values)),
    ...Object.fromEntries(['run', 'all', 'first'].map((name) => [name, (...args) => { statements += 1; return one[name](...args); }])),
  });
  const auto = { on: true, mode: 'auto' };
  const cases = {
    'every trial happened': async () => { await save({ people }); await trialHappened(); },
    'four trials to move': () => save({ people, rules: { seen: auto, unexplained: auto, behind: auto, stuck: auto } }),
  };
  for (const [name, start] of Object.entries(cases)) {
    env.DB = real;
    await clearDay();
    sent = [];
    await start();
    statements = 0;
    env.DB = { prepare: (sql) => counting(real.prepare(sql)), batch: (list) => { statements += list.length; return real.batch(list); } };
    assert.equal((await runScheduled(env, SEEN)).ok, true, name);
    assert.equal(sent.length, 8, name);
    assert.equal((await rows('rule_trials')).filter(({ day }) => day === LONG_AGO).length, name === 'four trials to move' ? 1 : 5, name);
    assert.ok(statements < 50, `${name}: ${statements}`);
  }
});

test('a person who could not be read still fails the run when the requests run out after them', async () => {
  const { ids, people } = manyPeople(4);
  await save({ people });
  broken[TIMER] = (user) => (user === ids[0] ? fails(500)() : undefined);
  const run = { requests: 32 }; // enough for the members, the failure and two more people
  await assert.rejects(runRule(env, SEEN, 'seen', run), { code: 'clickup_down' });
  assert.deepEqual(sent.map(({ to }) => to), ids.slice(1, 3));
  assert.deepEqual(await checks(), ids.slice(1, 3));
});

test('the entries are read from the midnight before, also after a day of 25 hours', async () => {
  const friday = '2027-10-29';
  await save({ hours: { workDays: [0, 1, 2, 3, 4, 5] } });
  entries = [entry(NOUR, dayStart('2027-10-28') + 30 * MINUTE, dayStart(friday) + MINUTE)];
  await runRule(env, at('10:30', friday), 'seen');
  assert.equal(Number(asked.find(({ path }) => path === ENTRIES).query.get('start_date')), dayStart('2027-10-28'));
  assert.deepEqual(posts(), []);
});

// A message that did not go

const OPEN_CHAT = `${CHAT}/direct_message`;
const SAY = `${CHAT}/chan-${NOUR}/messages`;

test('a message that failed for a while is sent once by the next run, on the trial day too', async () => {
  const causes = [
    [OPEN_CHAT, fails(500), 'clickup_down'], [OPEN_CHAT, fails(429), 'slow_down'], [OPEN_CHAT, fails(401), 'key_refused'],
    [OPEN_CHAT, () => { throw new TypeError('fetch failed'); }, 'clickup_down'], [SAY, fails(429), 'slow_down'],
  ];
  for (const trial of [LONG_AGO, TODAY]) {
    const [to, prefix, lastOk] = trial === TODAY ? ['self', 'trial-', null] : [NOUR, '', at('10:30', LONG_AGO)];
    for (const [path, answer, code] of causes) {
      await clearDay();
      await save({ trial });
      if (trial === LONG_AGO) await trialHappened();
      sent = [];
      broken = { [trial === TODAY ? path.replace(`chan-${NOUR}`, SELF) : path]: answer };
      assert.deepEqual([(await runScheduled(env, SEEN)).code, sent], [code, []]);
      assert.deepEqual((await rows('writes')).map(({ state, error }) => [state, error]), [['failed', code]]);
      assert.deepEqual([await checks(), await jobRow('rule:seen')], [[], { name: 'rule:seen', last_ok: lastOk, last_error: code }]);

      broken = { [SERVICES]: () => Response.json({ tasks: [], last_page: true }) };
      for (const minutes of [10, 20]) await runScheduled(env, SEEN + minutes * MINUTE);
      assert.deepEqual(sent.map((one) => one.to), [to], code);
      const [write, ...others] = await rows('writes');
      assert.deepEqual([write.id, write.state, write.error, write.created_at, others],
        [`${prefix}${ruleWriteId('seen', NOUR, TODAY, TODAY)}`, 'sent', null, SEEN + 10 * MINUTE, []]);
      assert.deepEqual([await checks(), (await jobRow('rule:seen')).last_ok], [[NOUR], SEEN + 10 * MINUTE]);
    }
  }
});

test('one message that fails does not stop those of the others', async () => {
  await save({ people: { [NOUR]: person(), [OMAR]: person({ nameAr: 'عمر', form: 'm' }) } });
  let calls = 0;
  broken[OPEN_CHAT] = () => { calls += 1; return calls === 1 ? fails(500)() : undefined; };
  await assert.rejects(runRule(env, SEEN, 'seen'), { code: 'clickup_down' });
  assert.deepEqual([sent.map(({ to }) => to), await checks()], [[OMAR], [OMAR]]);
});

test('a message ClickUp refuses is not tried again by the run, but a press on the page sends it once', async () => {
  broken[OPEN_CHAT] = fails(400);
  await runRule(env, SEEN, 'seen');
  assert.deepEqual([await checks(), (await jobRow('rule:seen')).last_ok], [[NOUR], SEEN]);
  broken = {};
  await runRule(env, SEEN + 10 * MINUTE, 'seen');
  assert.deepEqual(sent, []);
  mock.timers.setTime(SEEN + 20 * MINUTE);
  assert.equal((await press({ name: 'seen' })).body.state, 'sent');
  assert.deepEqual(await press({ name: 'seen' }), refusedAs('today'));
  assert.equal(sent.length, 1);
});

test('a message that may have gone is never sent again, by a run or from the page', async () => {
  broken[SAY] = fails(500);
  await runRule(env, SEEN, 'seen');
  assert.equal((await rows('writes'))[0].state, 'unknown');
  assert.deepEqual([await checks(), (await jobRow('rule:seen')).last_ok], [[NOUR], SEEN]);
  broken = {};
  await env.DB.batch(['rule_checks', 'jobs'].map((name) => env.DB.prepare(`DELETE FROM ${name}`)));
  await runRule(env, SEEN + 10 * MINUTE, 'seen');
  mock.timers.setTime(SEEN + 20 * MINUTE);
  assert.deepEqual(await press({ name: 'seen' }), refusedAs('today'));
  assert.deepEqual(sent, []);
});

test('two runs at once after a failure send the message once', async () => {
  broken[OPEN_CHAT] = fails(500);
  await assert.rejects(runRule(env, SEEN, 'seen'));
  let open;
  const both = new Promise((resolve) => { open = resolve; });
  let arrived = 0;
  broken = { [LEAVES]: async () => { arrived += 1; if (arrived === 2) open(); await both; } };
  await Promise.all([1, 2].map(() => runRule(env, SEEN + 10 * MINUTE, 'seen')));
  assert.equal(arrived, 2);
  assert.equal(sent.length, 1);
});

test('after a failure, a message of the lead right before the second try keeps the rule quiet', async () => {
  broken[OPEN_CHAT] = fails(500);
  await assert.rejects(runRule(env, SEEN, 'seen'));
  broken = {};
  asked = [];
  mock.timers.setTime(SEEN + 10 * MINUTE);
  leadIsFaster();
  await runRule(env, SEEN + 10 * MINUTE, 'seen');
  assert.deepEqual(posts(), []);
  assert.deepEqual([await checks(), (await jobRow('rule:seen')).last_ok], [[NOUR], SEEN + 10 * MINUTE]);
});

test('limits: a message of the lead or a rule today, or two of rules this week', async () => {
  const day = 24 * HOUR;
  const wednesday = at('10:30', '2026-12-23');
  const today = { created_at: wednesday - HOUR };
  const week = (more) => [{ rule: 'stuck', created_at: wednesday - day }, { rule: 'seen', created_at: wednesday - 2 * day, ...more }];
  const cases = [
    ['the lead today', [today], 0],
    ['a rule today', [{ ...today, rule: 'stuck' }], 0],
    ['unknown today', [{ ...today, state: 'unknown' }], 0],
    ['failed today', [{ ...today, state: 'failed' }], 1],
    ['trial today', [{ ...today, rule: 'stuck', trial: 1 }], 1],
    ['two rules this week', week(), 0],
    ['two rules this week, one unknown', week({ state: 'unknown' }), 0],
    ['two rules this week, one failed', week({ state: 'failed' }), 1],
    ['two rules this week, one a trial', week({ trial: 1 }), 1],
    ['a rule and the lead this week', week({ rule: null }), 1],
    ['one of them last week', week({ created_at: wednesday - 5 * day }), 1],
  ];
  for (const [name, writes, expected] of cases) {
    await clearDay();
    sent = [];
    asked = [];
    for (const write of writes) await addWrite(write);
    await runRule(env, wednesday, 'seen');
    assert.equal(sent.length, expected, name);
    if (!expected) assert.deepEqual(asked, [], `${name}: ClickUp is not asked`);
    assert.deepEqual(await checks(), [NOUR], name);
  }
});

test('what the lead does while the run reads still counts', async () => {
  const cases = {
    'a message': () => addWrite({}),
    'skip today': () => insert('skips', { user_id: NOUR, day: TODAY, rule: '' }),
    'the main switch': () => save({ rules: { on: false } }),
    hidden: () => save({ people: { [NOUR]: person({ show: false }) } }),
  };
  for (const [name, act] of Object.entries(cases)) {
    await clearDay();
    await save();
    broken[LEAVES] = async () => { await act(); };
    await runRule(env, SEEN, 'seen');
    assert.deepEqual(posts(), [], name);
  }
});

test('the two texts take turns, person by person', async () => {
  const second = '2026-12-13';
  await runRule(env, at('10:30', second), 'seen');
  await runRule(env, SEEN, 'seen');
  await runRule(env, at('10:30', '2026-12-27'), 'seen');
  assert.deepEqual(sent.map(({ text }) => text.includes('فينك')), [false, true, false]);
});

// Unexplained day

test('unexplained on Sunday asks about Thursday, also when they are working today', async () => {
  timers[NOUR] = running(NOUR, ELEVEN - HOUR);
  entries = [entry(NOUR, dayStart(TODAY) + 8 * HOUR, dayStart(TODAY) + 9 * HOUR)];
  await runRule(env, ELEVEN, 'unexplained');
  assert.equal(sent.length, 1);
  assert.match(sent[0].text, /يوم الخميس مالوش ساعات/);
  assert.equal((await rows('writes'))[0].id, ruleWriteId('unexplained', NOUR, TODAY, THURSDAY));
  const hours = asked.find(({ path }) => path === ENTRIES).query;
  assert.equal(Number(hours.get('start_date')), dayStart(THURSDAY) - 24 * HOUR);
  assert.equal(Number(hours.get('end_date')), dayStart('2026-12-18') - 1);
});

test('unexplained on Monday, working today, and Sunday still has nothing: sent', async () => {
  timers[NOUR] = running(NOUR, at('10:00', '2026-12-21'));
  await runRule(env, at('11:00', '2026-12-21'), 'unexplained');
  assert.match(sent[0].text, /يوم الأحد مالوش ساعات/);
});

test('unexplained: logged hours, leave for that day or today, or a dismissed day: nothing', async () => {
  const cases = {
    hours: () => { entries = [entry(NOUR, dayStart(THURSDAY) + 9 * HOUR, dayStart(THURSDAY) + 10 * HOUR)]; },
    'an entry that crosses midnight into it': () => { entries = [entry(NOUR, dayStart(THURSDAY) - HOUR, dayStart(THURSDAY) + MINUTE)]; },
    'a timer running since that day': () => { timers[NOUR] = running(NOUR, dayStart(THURSDAY) + 20 * HOUR); },
    'approved leave that day': () => { leaves = [leaveTask(NOUR, THURSDAY, THURSDAY)]; },
    'waiting leave that day': () => { leaves = [leaveTask(NOUR, '2026-12-16', THURSDAY, 'new request')]; },
    'off today': () => { leaves = [leaveTask(NOUR, TODAY, '2026-12-21')]; },
    dismissed: () => insert('dismissed_days', { user_id: NOUR, day: THURSDAY }),
  };
  for (const [name, change] of Object.entries(cases)) {
    await clearDay();
    timers = {};
    entries = [];
    leaves = [];
    await change();
    await runRule(env, ELEVEN, 'unexplained');
    assert.deepEqual(posts(), [], name);
    assert.deepEqual(await checks('unexplained'), [NOUR], name);
  }
});

test('unexplained: leave on the weekend between the two days stops nothing', async () => {
  leaves = [leaveTask(NOUR, '2026-12-18', '2026-12-19')];
  await runRule(env, ELEVEN, 'unexplained');
  assert.equal(sent.length, 1);
});

test('unexplained goes once for one missed day, also when the day after became a holiday', async () => {
  await runRule(env, ELEVEN, 'unexplained');
  await save({ holidays: [{ day: TODAY, name: 'Invented' }] });
  await runRule(env, at('11:00', '2026-12-21'), 'unexplained'); // Thursday is again the working day before
  assert.equal(sent.length, 1);
});

test('seen and unexplained both fit: only seen', async () => {
  await save({ rules: { seen: { on: true, at: 660 } } }); // both at 11:00
  await trialHappened();
  for (let run = 0; run < 3; run += 1) await runScheduled(env, ELEVEN + run * 10 * MINUTE);
  assert.equal(sent.length, 1);
  assert.deepEqual((await rows('writes')).map(({ rule }) => rule), ['seen']);
  assert.deepEqual(await checks('unexplained'), [NOUR]);
});

// Trial

test('on the trial day the message goes to the owner, with the full name on top, and does not count', async () => {
  await save({ trial: TODAY });
  await runRule(env, SEEN, 'seen');
  assert.equal(sent.length, 1);
  assert.equal(sent[0].to, 'self');
  assert.match(sent[0].text, /^Nour Adel\nصباح الفل يا نور\n/);
  assert.deepEqual(posts()[0].body, {});
  const [write] = await rows('writes');
  assert.deepEqual([write.id, write.trial, write.user_id], [`trial-${ruleWriteId('seen', NOUR, TODAY, TODAY)}`, 1, NOUR]);
  // Another rule, past its trial, may still write to the member today.
  await insert('rule_trials', { rule: 'unexplained', day: LONG_AGO });
  await runRule(env, ELEVEN, 'unexplained');
  assert.equal(sent[1].to, NOUR);
});

test('the working day after the trial, it goes to the member', async () => {
  await save({ trial: TODAY });
  await runRule(env, SEEN, 'seen');
  await runRule(env, at('10:30', '2026-12-21'), 'seen');
  assert.deepEqual(sent.map(({ to }) => to), ['self', NOUR]);
});

/** Saves from the page, with only `seen` on, at that minute of the day. */
async function putSeen(version, minutes) {
  const settings = { people: { [NOUR]: person() }, rules: { on: true, seen: { on: true, at: minutes } } };
  const headers = {
    Origin: APP, 'Sec-Fetch-Site': 'same-origin', 'Content-Type': 'application/json', Cookie: cookie,
  };
  const body = JSON.stringify({ version, settings });
  assert.equal((await worker.fetch(new Request(`${APP}/api/settings`, { method: 'PUT', headers, body }), env)).status, 200);
}

test('switched on at 11:00 for 10:30: nothing at 11:10, the next working day to the owner, the day after to the member', async () => {
  await save({ rules: { seen: { on: false }, unexplained: { on: false } } });
  broken['/v2/list/990201/task'] = () => Response.json({ tasks: [], last_page: true });
  mock.timers.setTime(ELEVEN);
  await putSeen(1, 630);
  const jobs = [];
  for (const now of [ELEVEN + 10 * MINUTE, at('10:30', '2026-12-21'), at('10:30', '2026-12-22')]) jobs.push((await runScheduled(env, now)).job);
  assert.deepEqual(jobs, ['actions:covers', 'rule:seen', 'rule:seen']);
  assert.deepEqual(sent.map(({ to }) => to), ['self', NOUR]);
});

test('switched on for 14:00, then moved to 10:30 at 13:00: the next working day to the owner, the day after to the member', async () => {
  await save({ rules: { seen: { on: false }, unexplained: { on: false } } });
  mock.timers.setTime(ELEVEN);
  await putSeen(1, 840);
  mock.timers.setTime(at('13:00'));
  await putSeen(2, 630);
  for (const day of [TODAY, '2026-12-21', '2026-12-22']) {
    for (const time of ['10:30', '14:00']) await runRule(env, at(time, day), 'seen');
  }
  assert.deepEqual(sent.map(({ to }) => to), ['self', NOUR]);
});

test('a trial repeated the same day sends nothing twice', async () => {
  await save({ rules: { seen: { on: false }, unexplained: { on: false } } });
  mock.timers.setTime(at('10:00'));
  await putSeen(1, 630);
  await runRule(env, SEEN, 'seen');
  mock.timers.setTime(ELEVEN);
  await putSeen(2, 840);
  await runRule(env, at('14:00'), 'seen');
  assert.equal((await jobRow('rule:seen')).last_ok, at('14:00'), 'it ran again');
  await runRule(env, at('14:00', '2026-12-21'), 'seen');
  assert.deepEqual(sent.map(({ to }) => to), ['self', NOUR]);
});

// A trial that did not happen moves on

const MONDAY = '2026-12-21';
const TUESDAY = '2026-12-22';
const trialOf = async (rule) => (await rows('rule_trials')).find((row) => row.rule === rule).day;
const to = () => sent.map((one) => one.to);
const nothingToRecord = () => { broken[SERVICES] = () => Response.json({ tasks: [], last_page: true }); };

/** Every run of the cron in the 45 minutes of the rule. */
async function runAll(time, day) {
  for (let i = 0; i < 5; i += 1) await runScheduled(env, at(time, day) + i * 10 * MINUTE);
}

/** Only this rule is on, and sends by itself. */
const only = (rule, more = {}) => ({
  rules: { ...Object.fromEntries(['seen', 'unexplained', 'behind', 'stuck', 'reminder'].map((name) => [name, { on: false }])), [rule]: { on: true, mode: 'auto', ...more } },
});

test('ClickUp down on the whole trial day: the next working day is the trial, for both rules of the server', async () => {
  for (const [rule, time] of [['seen', '10:30'], ['unexplained', '11:00']]) {
    await clearDay();
    sent = [];
    await save({ ...only(rule), trial: TODAY });
    broken = { [TIMER]: fails(500) };
    nothingToRecord();
    await runAll(time, TODAY);
    assert.deepEqual([to(), (await jobRow(`rule:${rule}`)).last_ok], [[], null], rule);
    broken = {};
    nothingToRecord();
    await runAll(time, MONDAY);
    assert.deepEqual([to(), await trialOf(rule)], [['self'], MONDAY], rule);
    await runAll(time, TUESDAY);
    assert.deepEqual([to(), await trialOf(rule)], [['self', NOUR], MONDAY], rule);
  }
});

test('a trial that happened is not moved, also when it had nobody to write about', async () => {
  nothingToRecord();
  await save({ ...only('seen'), trial: TODAY });
  timers[NOUR] = running(NOUR, SEEN - HOUR);
  await runAll('10:30', TODAY);
  timers = {};
  await runAll('10:30', MONDAY);
  assert.deepEqual([to(), await trialOf('seen')], [[NOUR], TODAY]);
});

test('an untested rule is not tested late: when its time is over, the trial is on the next day', async () => {
  nothingToRecord();
  await save({ ...only('seen'), trial: TODAY });
  await runScheduled(env, at('11:16', MONDAY));
  assert.equal(await trialOf('seen'), TUESDAY);
});

test('a holiday right after the missed trial day is passed over', async () => {
  nothingToRecord();
  await save({ ...only('seen'), trial: TODAY, holidays: [{ day: MONDAY, name: 'Invented' }] });
  await runAll('10:30', MONDAY);
  assert.deepEqual([to(), await trialOf('seen')], [[], TUESDAY]);
  await runAll('10:30', TUESDAY);
  await runAll('10:30', '2026-12-23');
  assert.deepEqual(to(), ['self', NOUR]);
});

const pressOn = (name, day, subject = day) => {
  mock.timers.setTime(at('11:10', day));
  return press({ name, day, subject });
};

test('no page open on the trial day, or nobody stuck: the first press after it goes to the owner, the next day to the member', async () => {
  // The second time no run came in between, as when the cron stood still.
  for (const cron of [true, false]) {
    await clearDay();
    sent = [];
    nothingToRecord();
    await save({ ...only('stuck'), trial: TODAY });
    if (cron) await runAll('11:00', MONDAY);
    assert.equal(await trialOf('stuck'), cron ? MONDAY : TODAY);
    assert.equal((await pressOn('stuck', MONDAY)).body.state, 'sent');
    assert.equal(await trialOf('stuck'), MONDAY);
    assert.equal((await pressOn('stuck', TUESDAY)).body.state, 'sent');
    assert.deepEqual(to(), ['self', NOUR]);
  }
});

test('a trial message counts when it was sent or may have been, not when it failed or came before the trial day', async () => {
  const sunday = { rule: 'stuck', trial: 1, day: TODAY, created_at: ELEVEN };
  const cases = [
    [{ ...sunday }, NOUR], [{ ...sunday, state: 'unknown' }, NOUR], [{ ...sunday, state: 'failed' }, 'self'],
    [{ ...sunday, state: 'pending' }, NOUR], // its end could not be saved
    [{ ...sunday, day: THURSDAY }, 'self'], [{ ...sunday, rule: 'behind' }, 'self'], [{ ...sunday, trial: 0, user_id: OMAR }, 'self'],
  ];
  for (const [write, expected] of cases) {
    await clearDay();
    sent = [];
    await save({ ...only('stuck'), trial: TODAY });
    await addWrite(write);
    assert.equal((await pressOn('stuck', MONDAY)).body.state, 'sent');
    assert.deepEqual(to(), [expected], JSON.stringify(write));
  }
});

test('behind has its trial on its own weekday only', async () => {
  const [wednesday, second, third] = ['2026-12-23', '2026-12-30', '2027-01-06'];
  nothingToRecord();
  await save({ ...only('behind'), trial: wednesday });
  await runScheduled(env, at('09:00', '2026-12-24'));
  assert.equal(await trialOf('behind'), second);
  assert.equal((await pressOn('behind', second, '2026-12-27')).body.state, 'sent');
  assert.equal((await pressOn('behind', third, '2027-01-03')).body.state, 'sent');
  assert.deepEqual([to(), await trialOf('behind')], [['self', NOUR], second]);
});

test('settings saved after a trial day that did not happen: still to the owner first', async () => {
  nothingToRecord();
  await save({ ...only('seen'), trial: TODAY });
  mock.timers.setTime(at('09:00', MONDAY));
  await putSeen(1, 840);
  assert.equal(await trialOf('seen'), TODAY, 'a save does not look at a day that is over');
  await runAll('14:00', MONDAY);
  await runAll('14:00', TUESDAY);
  assert.deepEqual(to(), ['self', NOUR]);
});

test('a save that starts the trial again right before it is moved wins', async () => {
  nothingToRecord();
  await save({ ...only('seen'), trial: TODAY });
  const real = env.DB;
  let times = 0;
  env.DB = {
    ...real,
    prepare(sql) {
      if (/^UPDATE rule_trials/.test(sql)) {
        times += 1;
        insert('rule_trials', { rule: 'seen', day: '2026-12-23' });
      }
      return real.prepare(sql);
    },
  };
  await runScheduled(env, SEEN + 24 * HOUR);
  assert.deepEqual([times, await trialOf('seen'), sent], [1, '2026-12-23', []]);
});

test('two runs at once after a missed trial day: one trial message', async () => {
  await save({ ...only('seen'), trial: TODAY });
  const got = await Promise.all([1, 2].map(() => runScheduled(env, SEEN + 24 * HOUR)));
  assert.deepEqual(got.map(({ job, ok }) => [job, ok]), [['rule:seen', true], ['rule:seen', true]]);
  assert.deepEqual([to(), await trialOf('seen')], [['self'], MONDAY]);
});

/** The first run opens the chat, a second run comes and goes, and then ClickUp fails for the first. Gives what the second left. */
async function overlap(now, rule) {
  let left;
  broken[OPEN_CHAT] = async () => {
    delete broken[OPEN_CHAT];
    const { job, ok } = await runScheduled(env, now);
    left = [job, ok, await checks(rule), (await jobRow(`rule:${rule}`))?.last_ok ?? null];
    return fails(500)();
  };
  assert.equal((await runScheduled(env, now)).code, 'clickup_down');
  return left;
}

test('a run that meets a message still on its way decides nothing: when that fails, the trial has not happened', async () => {
  nothingToRecord();
  await save({ ...only('seen'), trial: TODAY });
  assert.deepEqual(await overlap(SEEN, 'seen'), ['rule:seen', true, [], null]);
  assert.deepEqual([await checks(), (await jobRow('rule:seen')).last_ok, sent], [[], null, []]);
  await runAll('10:30', MONDAY);
  await runAll('10:30', TUESDAY);
  assert.deepEqual(to(), ['self', NOUR]);
});

test('a reminder still on its way in another run does not finish the rule: when it fails, the next run sends it', async () => {
  await save(only('reminder'));
  await action('s1', 'Approved');
  assert.deepEqual(await overlap(NOON, 'reminder'), ['rule:reminder', true, [], null]);
  assert.deepEqual(sent, []);
  await runRule(env, NOON + 10 * MINUTE, 'reminder');
  assert.deepEqual(to(), ['self']);
});

test('prepared rules, the reminder and rules that are off keep their old trial day', async () => {
  nothingToRecord();
  const prepared = { on: true, mode: 'prepared' };
  await save({ rules: { seen: prepared, unexplained: { on: false }, behind: prepared, stuck: prepared } });
  await runScheduled(env, SEEN);
  assert.deepEqual([...new Set((await rows('rule_trials')).map(({ day }) => day))], [LONG_AGO]);
  assert.equal((await pressOn('stuck', TODAY)).body.state, 'sent');
  assert.deepEqual(to(), [NOUR]);
});

// A save in the middle of a run

/** `act` runs once, when that ClickUp path is asked. */
function once(path, act) {
  broken[path] = async () => { delete broken[path]; await act(); };
}

/** `act` runs once, after the run's last look at the store and right before it marks the rule finished. */
function beforeFinish(act) {
  const real = env.DB;
  let isNext = false;
  env.DB = {
    ...real,
    prepare(sql) {
      if (/^INSERT INTO jobs/.test(sql)) isNext = true;
      return real.prepare(sql);
    },
    async batch(list) {
      if (isNext) {
        env.DB = real;
        await act();
      }
      return real.batch(list);
    },
  };
}

const otherSave = () => env.DB.prepare('UPDATE settings SET version = version + 1').run();

test('a trial moved to later the same day while the rule runs: it runs then, and the member hears only the day after', async () => {
  const cases = {
    'a person who is off is read': [(act) => { leaves = [leaveTask(NOUR, TODAY, TODAY)]; once(LEAVES, act); }, 0],
    'the message is being sent': [(act) => once(`${CHAT}/direct_message`, act), 1],
    'the rule is being finished': [beforeFinish, 1],
  };
  for (const [name, [during, copies]] of Object.entries(cases)) {
    await clearDay();
    await save({ rules: { seen: { on: false }, unexplained: { on: false } } });
    sent = [];
    leaves = [];
    mock.timers.setTime(at('10:00'));
    await putSeen(1, 630);
    let isSaved = false;
    during(async () => {
      mock.timers.setTime(SEEN + MINUTE);
      await putSeen(2, 840);
      isSaved = true;
    });
    await runRule(env, SEEN, 'seen');
    assert.ok(isSaved, name);
    assert.equal(sent.length, copies, name);
    assert.deepEqual([await checks(), await jobRow('rule:seen')], [[], undefined], name);

    leaves = [];
    await runRule(env, at('14:00'), 'seen');
    assert.deepEqual([await checks(), (await jobRow('rule:seen')).last_ok], [[NOUR], at('14:00')], name);
    assert.deepEqual(sent.map(({ to }) => to), ['self'], name);
    await runRule(env, at('14:00', '2026-12-21'), 'seen');
    assert.deepEqual(sent.map(({ to }) => to), ['self', NOUR], name);
  }
});

test('any save while the rule runs: nobody is marked, and the next run marks them without a second message', async () => {
  const people = { [NOUR]: person(), [OMAR]: person({ nameAr: 'عمر', form: 'm' }) };
  for (const [trial, to] of [[LONG_AGO, [NOUR, OMAR]], [TODAY, ['self', 'self']]]) {
    await clearDay();
    await save({ people, trial });
    sent = [];
    once(`${CHAT}/direct_message`, otherSave); // the first message is on its way
    await runRule(env, SEEN, 'seen');
    assert.deepEqual(sent.map((one) => one.to), to);
    assert.deepEqual([await checks(), await jobRow('rule:seen')], [[], undefined]);
    await runRule(env, SEEN + 10 * MINUTE, 'seen');
    assert.equal(sent.length, 2, 'no second message');
    assert.equal((await rows('writes')).length, 2);
    assert.deepEqual([await checks(), (await jobRow('rule:seen')).last_ok], [[NOUR, OMAR], SEEN + 10 * MINUTE]);
  }
});

test('a save while the rule runs: someone the store alone rules out is not marked either', async () => {
  await addWrite({});
  const real = env.DB;
  env.DB = {
    ...real,
    prepare(sql) {
      if (!/^SELECT user_id FROM rule_checks/.test(sql)) return real.prepare(sql);
      env.DB = real;
      otherSave(); // the fake store runs it at once
      return real.prepare(sql);
    },
  };
  await runRule(env, SEEN, 'seen');
  assert.equal((await rows('settings'))[0].version, 2);
  assert.deepEqual([await checks(), await jobRow('rule:seen')], [[], undefined]);
  await runRule(env, SEEN + 10 * MINUTE, 'seen');
  assert.deepEqual([posts(), await checks()], [[], [NOUR]]);
});

test('a save while the reminder runs: the next run finishes it without a second reminder', async () => {
  await insert('action_history', { task_id: 's1', list_key: 'covers', action: 'Approved', first_seen: 1, exact: 1 });
  once(LEAVES, otherSave);
  await runRule(env, NOON, 'reminder');
  assert.equal(await jobRow('rule:reminder'), undefined);
  await runRule(env, NOON + 10 * MINUTE, 'reminder');
  assert.equal((await jobRow('rule:reminder')).last_ok, NOON + 10 * MINUTE);
  assert.equal(sent.length, 1);
});

test('on the trial day the reads and checks are as usual', async () => {
  await save({ trial: TODAY });
  timers[NOUR] = running(NOUR, SEEN - MINUTE);
  await runRule(env, SEEN, 'seen');
  assert.deepEqual(posts(), []);
  await clearDay();
  broken[TIMER] = fails(500);
  await assert.rejects(runRule(env, SEEN, 'seen'));
  assert.deepEqual(posts(), []);
});

test('a trial about the owner, shown like anyone else, is a trial too', async () => {
  await save({ people: { [OWNER]: person() }, trial: TODAY });
  await runRule(env, SEEN, 'seen');
  assert.match(sent[0].text, /^Lead Person\n/);
  assert.equal((await rows('writes'))[0].trial, 1);
});

test('the reminder does not use up the limits of the owner as a member', async () => {
  await save({ people: { [OWNER]: person() } });
  const reminder = { user_id: OWNER, rule: 'reminder' };
  for (const day of [TODAY, '2026-12-21', '2026-12-22']) await addWrite({ ...reminder, created_at: at('10:00', day) });
  await runRule(env, at('10:30', '2026-12-22'), 'seen');
  assert.equal(sent.length, 1);
});

test('the lead is not written to as a member unless shown', async () => {
  await save({ people: { [OWNER]: person({ show: false }) } });
  await runRule(env, SEEN, 'seen');
  assert.deepEqual(asked, []);
});

// The run

test('a rule that is not due, or not for the server, asks ClickUp nothing', async () => {
  const cases = [
    ['early', at('10:20'), 'seen'], ['missed', at('11:16'), 'seen'], ['Friday', at('10:30', '2026-12-25'), 'seen'],
    ['behind', at('11:00', '2026-12-23'), 'behind'], ['stuck', ELEVEN, 'stuck'],
  ];
  const auto = { on: true, mode: 'auto' };
  await save({ rules: { behind: auto, stuck: auto } });
  for (const [name, now, rule] of cases) {
    await runRule(env, now, rule);
    assert.deepEqual([asked, await rows('jobs')], [[], []], name);
  }
  await save({ trial: '2026-12-21' });
  await runRule(env, SEEN, 'seen');
  await save({ rules: { seen: { on: true, mode: 'prepared' } } });
  await runRule(env, SEEN, 'seen');
  await env.DB.prepare('DELETE FROM rule_trials').run();
  await save({ trial: null });
  await runRule(env, SEEN, 'seen');
  assert.deepEqual(asked, []);
});

test('both clock changes: the cron of 10:30 in Cairo sends, those an hour off do not', async () => {
  const days = [['2027-04-29', '08:30Z'], ['2027-05-02', '07:30Z'], ['2027-10-28', '07:30Z'], ['2027-10-31', '08:30Z']];
  for (const [day, time] of days) {
    const now = Date.parse(`${day}T${time}`);
    sent = [];
    await runRule(env, now - HOUR, 'seen');
    await runRule(env, now + HOUR, 'seen');
    assert.deepEqual(sent, [], day);
    await runRule(env, now, 'seen');
    assert.equal(sent.length, 1, day);
  }
});

test('both clock changes: hours in the first and the last minute of the missed day count', async () => {
  // Sunday asks about the Thursday before: 24 hours in April, 25 in October.
  for (const [thursday, next, sunday] of [['2027-04-29', '2027-04-30', '2027-05-02T08:00Z'], ['2027-10-28', '2027-10-29', '2027-10-31T09:00Z']]) {
    const now = Date.parse(sunday);
    const [first, last] = [dayStart(thursday), dayStart(next)];
    const cases = [[first, first + MINUTE, 0], [last - MINUTE, last, 0], [first - MINUTE, first, 1], [last, last + MINUTE, 1]];
    for (const [start, end, expected] of cases) {
      await clearDay();
      sent = [];
      entries = [entry(NOUR, start, end)];
      await runRule(env, now, 'unexplained');
      assert.equal(sent.length, expected, `${thursday} ${new Date(start).toISOString()}`);
    }
  }
});

test('the scheduled run does the rule first, then the ordinary jobs, and logs rule, state and code only', async () => {
  await trialHappened();
  await worker.scheduled({ scheduledTime: SEEN }, env, {});
  assert.deepEqual(logged.map((line) => JSON.parse(line)), [
    { kind: 'message', state: 'sent', code: null },
    { where: 'scheduled', job: 'rule:seen', ok: true, code: null, requests: 6 },
  ]);
  broken['/v2/list/990201/task'] = () => Response.json({ tasks: [], last_page: true });
  assert.equal((await runScheduled(env, SEEN + 10 * MINUTE)).job, 'actions:covers');
});

test('a run of a rule that fails keeps its code, and the next run takes the rule again', async () => {
  await trialHappened();
  broken[TIMER] = fails(500);
  assert.deepEqual(await runScheduled(env, SEEN), { job: 'rule:seen', ok: false, code: 'clickup_down', requests: 2 });
  assert.deepEqual(await jobRow('rule:seen'), { name: 'rule:seen', last_ok: at('10:30', LONG_AGO), last_error: 'clickup_down' });
  broken = {};
  assert.equal((await runScheduled(env, SEEN + 10 * MINUTE)).job, 'rule:seen');
  assert.equal((await jobRow('rule:seen')).last_error, null);
  assert.equal(sent.length, 1);
});

test('checks older than 30 days are deleted when a rule is finished', async () => {
  await insert('rule_checks', { rule: 'stuck', day: '2026-11-19', user_id: NOUR });
  await insert('rule_checks', { rule: 'stuck', day: '2026-11-20', user_id: NOUR });
  await runRule(env, SEEN, 'seen');
  assert.deepEqual((await rows('rule_checks')).map(({ day }) => day).sort(), ['2026-11-20', TODAY]);
});

// Reminder

const action = (task_id, name, first_seen = 1) => insert('action_history', { task_id, list_key: 'covers', action: name, first_seen, exact: 1 });

test('the reminder goes to the owner only, and counts what waits', async () => {
  await save({ people: { [NOUR]: person(), [OMAR]: person({ show: false }) }, trial: TODAY });
  leaves = [
    leaveTask(NOUR, '2026-12-28', '2026-12-29', 'new request'), leaveTask(NOUR, '2026-12-30', '2026-12-30', 'in review'),
    leaveTask(NOUR, TODAY, TODAY, 'Approved'), leaveTask(NOUR, TODAY, TODAY, 'rejected'),
    leaveTask(null, '2026-12-28', '2026-12-29', 'new request'), leaveTask(NOUR, null, null, 'new request'), // in no number
    leaveTask(OMAR, '2026-12-28', '2026-12-29', 'new request'), // hidden: not on the page either
  ];
  homes = [leaveTask(NOUR, '2026-12-24', '2026-12-24', 'new request')]; // in no number of the page
  await action('s1', 'Working on it');
  await action('s1', ' ready for client', 2);
  await action('s2', 'Client Feedback Received');
  await action('s3', 'Approved');
  await action('s4', 'Approved');
  await action('s4', 'Awaiting Client', 2);
  await action('s5', 'Approved');
  await action('s5', null, 2);
  await action('s6', '');
  await runRule(env, NOON, 'reminder');
  assert.deepEqual(sent, [{ to: 'self', text: 'عندك طلبين إجازة مستنية رد\nو٣ خدمات جاهزة تتبعت للعميل' }]);
  const [write] = await rows('writes');
  assert.deepEqual([write.id, write.user_id, write.rule], [ruleWriteId('reminder', OWNER, TODAY, TODAY), OWNER, 'reminder']);
  assert.equal((await jobRow('rule:reminder')).last_ok, NOON);
  await runRule(env, NOON + 10 * MINUTE, 'reminder');
  assert.equal(sent.length, 1);
  assert.ok(!paths().includes(HOME));
});

test('the reminder counts no service whose status is not ours, by the last read of its own list', async () => {
  for (const id of ['s1', 's2', 's3']) await action(id, 'Approved');
  await insert('idle_services', { list_key: 'covers', task_ids: JSON.stringify(['s1', 'other']) });
  await insert('idle_services', { list_key: 'layout', task_ids: JSON.stringify(['s2']) }); // where it was before
  await runRule(env, NOON, 'reminder');
  assert.match(sent[0].text, /^خدمتين/);
});

test('services of a list that is hidden, no longer in the config or of another kind are not counted for the reminder', async () => {
  const layout = { key: 'layout', id: '990202', name: 'Layout', kind: 'services', waiting: [] };
  env.CLICKUP_CONFIG = JSON.stringify({ ...CONFIG, lists: [...CONFIG.lists, layout] });
  await save({ hiddenLists: ['covers'] });
  const lists = ['covers', 'gone', 'home', 'layout', 'layout'];
  for (const [i, key] of lists.entries()) {
    await insert('action_history', { task_id: `s${i}`, list_key: key, action: 'Approved', first_seen: 1, exact: 1 });
  }
  await runRule(env, NOON, 'reminder');
  assert.match(sent[0].text, /^خدمتين/);
});

test('every page of the lists is counted for the reminder', async () => {
  broken[LEAVES] = (user, query) => Response.json({
    tasks: [leaveTask(NOUR, `2026-12-2${query.get('page')}`, null, 'new request')], last_page: query.get('page') === '2',
  });
  await runRule(env, NOON, 'reminder');
  assert.match(sent[0].text, /^عندك ٣ طلبات إجازة/);
});

test('nothing waits: no reminder, and the rule is finished', async () => {
  await action('s1', 'Awaiting Client');
  await runRule(env, NOON, 'reminder');
  assert.deepEqual(posts(), []);
  assert.equal((await jobRow('rule:reminder')).last_ok, NOON);
});

test('when leave cannot be read, no reminder goes, and the next run tries again', async () => {
  await action('s1', 'Approved');
  broken = { [LEAVES]: fails(500) };
  await assert.rejects(runRule(env, NOON, 'reminder'), { name: 'ClickUpError' });
  await assertLeft(LEAVES, 'reminder');
  broken = {};
  await runRule(env, NOON + 10 * MINUTE, 'reminder');
  assert.equal(sent.length, 1);
});

test('a reminder that failed for a while is sent once by the next run; one refused or unclear is not', async () => {
  const own = `${CHAT}/${SELF}/messages`;
  for (const [path, status, sentLater] of [[OPEN_CHAT, 500, 1], [own, 429, 1], [OPEN_CHAT, 400, 0], [own, 500, 0]]) {
    await clearDay();
    await env.DB.prepare('DELETE FROM action_history').run(); // the ordinary jobs below write to it too
    await action('s1', 'Approved');
    sent = [];
    broken = { [path]: fails(status) };
    const { ok } = await runScheduled(env, NOON);
    assert.equal(ok, !sentLater, `${path} ${status}`);
    broken = { [SERVICES]: () => Response.json({ tasks: [], last_page: true }) };
    for (const minutes of [10, 20]) await runScheduled(env, NOON + minutes * MINUTE);
    assert.equal(sent.length, sentLater, `${path} ${status}`);
  }
});

test('two reminder runs at once send one', async () => {
  await action('s1', 'Approved');
  let open;
  const both = new Promise((resolve) => { open = resolve; });
  let arrived = 0;
  broken[LEAVES] = async () => { arrived += 1; if (arrived === 2) open(); await both; };
  await Promise.all([runRule(env, NOON, 'reminder'), runRule(env, NOON, 'reminder')]);
  assert.equal(arrived, 2);
  assert.equal(sent.length, 1);
});

// The page

const TEXT = 'Invented words, nobody wrote them';

function post(route, body) {
  const headers = {
    Origin: APP, 'Sec-Fetch-Site': 'same-origin', 'Content-Type': 'application/json', Cookie: cookie,
  };
  return worker.fetch(new Request(`${APP}/api/${route}`, { method: 'POST', headers, body: JSON.stringify(body) }), env);
}

let presses = 0;

/** Every press has its own ID, unless `more` gives one. */
async function press(rule, more = {}) {
  presses += 1;
  const res = await post('message', { id: `press-n${1000 + presses}`, user: NOUR, text: TEXT, rule: { day: TODAY, subject: TODAY, ...rule }, ...more });
  return { status: res.status, body: await res.json() };
}

const refusedAs = (why) => ({ status: 400, body: { error: { code: 'refused', why } } });

async function assertRefused(why, rule, more) {
  asked = [];
  assert.deepEqual(await press(rule, more), refusedAs(why));
  assert.deepEqual(asked, [], `${why}: ClickUp is not asked`);
}

test('a rule message pressed on the page: the server builds the ID, and keeps the one of the press beside it', async () => {
  mock.timers.setTime(NOON);
  const { status, body } = await press({ name: 'stuck' }, { id: 'press-mine' });
  assert.equal(status, 200);
  assert.equal(body.state, 'sent');
  assert.deepEqual(sent, [{ to: NOUR, text: TEXT }]);
  const [write] = await rows('writes');
  assert.deepEqual([write.id, write.rule, write.trial, write.press_id], [ruleWriteId('stuck', NOUR, TODAY, TODAY), 'stuck', 0, 'press-mine']);
  await assertRefused('today', { name: 'stuck' });
});

test('behind from the page is about the first day of the week', async () => {
  mock.timers.setTime(at('14:00', '2026-12-23')); // long after its time: a press may come later
  const wednesday = { name: 'behind', day: '2026-12-23' };
  await assertRefused('day', { ...wednesday, subject: '2026-12-23' });
  assert.equal((await press({ ...wednesday, subject: TODAY })).body.state, 'sent');
  assert.equal((await rows('writes'))[0].id, ruleWriteId('behind', NOUR, '2026-12-23', TODAY));
});

test('a rule message from the page with another day or subject is refused', async () => {
  mock.timers.setTime(NOON);
  for (const rule of [{ name: 'stuck', day: '2026-12-21', subject: '2026-12-21' }, { name: 'stuck', subject: THURSDAY },
    { name: 'stuck', subject: undefined }, { name: 'unexplained', subject: TODAY }, { name: 'unexplained', subject: '2026-12-16' }]) {
    await assertRefused('day', rule);
  }
  assert.deepEqual(await rows('writes'), []);
});

test('a rule message from the page that is not well formed is 400', async () => {
  mock.timers.setTime(NOON);
  const wrong = [
    [{ name: 'reminder' }], [{ name: 'other' }], [{ name: 'stuck', day: 'today' }], [{ name: 'stuck', subject: 5 }],
    ...[undefined, 'short-7', 'rule-of-my-own', 'trial-of-my-own', ['press-0001']].map((id) => [{ name: 'stuck' }, { id }]),
    [{ name: 'stuck' }, { user: '1,2' }], [{ name: 'stuck' }, { text: '  ' }], [{ name: 'stuck' }, { text: 'x'.repeat(2001) }],
  ];
  for (const [rule, more] of wrong) assert.deepEqual(await press(rule, more), { status: 400, body: { error: { code: 'bad_request' } } });
  assert.deepEqual(asked, []);
  // On a trial day too, where a name would come before the empty text.
  await save({ trial: TODAY });
  assert.equal((await press({ name: 'stuck' }, { text: ' ' })).body.error.code, 'bad_request');
});

test('the page is held to the limits, the skip, the form and the hours', async () => {
  mock.timers.setTime(NOON);
  const stuck = { name: 'stuck' };
  await addWrite({});
  await assertRefused('today', stuck);
  await clearDay();
  await insert('skips', { user_id: NOUR, day: TODAY, rule: 'stuck' });
  await assertRefused('skipped', stuck);
  await clearDay();
  await save({ people: { [NOUR]: person({ form: '' }) } });
  await assertRefused('form', stuck);
  await save({ people: { [NOUR]: person({ show: false }) } });
  await assertRefused('hidden', stuck);
  await save();
  const wednesday = { name: 'stuck', day: '2026-12-23', subject: '2026-12-23' };
  for (const day of ['2026-12-21', '2026-12-22']) await addWrite({ rule: 'seen', created_at: at('10:30', day) });
  mock.timers.setTime(at('12:00', '2026-12-23'));
  await assertRefused('week', wednesday);
  await clearDay();
  mock.timers.setTime(at('15:01', '2026-12-23'));
  await assertRefused('hours', wednesday);
  mock.timers.setTime(at('12:00', '2026-12-25'));
  await assertRefused('hours', { name: 'stuck', day: '2026-12-25', subject: '2026-12-25' });
  assert.deepEqual(sent, []);
});

test('behind and stuck from the page look at the leave of today right before sending', async () => {
  const day = '2026-12-23';
  mock.timers.setTime(at('12:00', day));
  for (const rule of [{ name: 'behind', day, subject: TODAY }, { name: 'stuck', day, subject: day }]) {
    const away = {
      approved: leaveTask(NOUR, '2026-12-22', day),
      waiting: leaveTask(NOUR, day, '2026-12-24', 'new request'),
      'its two dates swapped': leaveTask(NOUR, addDays(day, 40), day, 'new request'),
    };
    for (const [name, leave] of Object.entries(away)) {
      asked = [];
      leaves = [leave];
      assert.deepEqual(await press(rule), refusedAs('not_needed'), `${rule.name}: ${name}`);
      assert.deepEqual(paths(), ['/v2/team', LEAVES]);
    }
    for (const answer of [fails(500), () => Response.json({})]) {
      broken[LEAVES] = answer;
      assert.deepEqual(await press(rule), { status: 200, body: { state: 'failed', code: 'clickup_down', isUnsaved: true, at: Date.now() } });
    }
    assert.deepEqual([posts(), await rows('writes')], [[], []]);
    broken = {};
    leaves = [leaveTask(NOUR, TODAY, '2026-12-22'), leaveTask(NOUR, day, day, 'rejected'), leaveTask(NOUR, '2026-12-24', '2026-12-24')];
    assert.equal((await press(rule)).body.state, 'sent', rule.name);
    await clearDay();
  }
});

test('the page cannot send for a rule that is off, not yet due, before its trial, or without one', async () => {
  const stuck = { name: 'stuck' };
  mock.timers.setTime(at('10:50'));
  await assertRefused('off', stuck);
  mock.timers.setTime(NOON);
  await save({ rules: { on: false } });
  await assertRefused('off', stuck);
  await save({ rules: { stuck: { on: false } } });
  await assertRefused('off', stuck);
  await save({ trial: '2026-12-21' });
  await assertRefused('off', stuck);
  await save({ trial: null });
  await assertRefused('off', stuck);
});

test('a rule that sends by itself from the page is not sent late, a prepared one may be', async () => {
  mock.timers.setTime(at('11:46'));
  await save({ rules: { stuck: { on: true, mode: 'auto' } } });
  await addWrite({ rule: 'stuck', trial: 1, day: LONG_AGO, created_at: at('11:00', LONG_AGO) });
  await assertRefused('missed', { name: 'stuck' });
  mock.timers.setTime(at('11:45'));
  assert.equal((await press({ name: 'stuck' })).body.state, 'sent');
});

test('two devices at once send a rule message once: one hears that it went, the other is refused as for today', async () => {
  mock.timers.setTime(NOON);
  for (const trial of [LONG_AGO, TODAY]) {
    await clearDay();
    await save({ trial });
    sent = [];
    let open;
    const both = new Promise((resolve) => { open = resolve; });
    let arrived = 0;
    broken['/v2/team'] = async () => { arrived += 1; if (arrived === 2) open(); await both; };
    const answers = await Promise.all([press({ name: 'stuck' }), press({ name: 'stuck' })]);
    assert.equal(arrived, 2);
    assert.equal(sent.length, 1);
    answers.sort((a, b) => a.status - b.status);
    assert.deepEqual([answers[0].status, answers[0].body.state], [200, 'sent'], trial);
    assert.deepEqual(answers[1], refusedAs('today'), trial);
  }
});

/** Presses `stuck` and stops while the message is on its way, until `finish` is called. */
async function pressAndWait(id) {
  let finish;
  const gate = new Promise((resolve) => { finish = resolve; });
  let answer;
  await new Promise((resolve) => {
    const hold = async () => { resolve(); await gate; };
    broken = { [SAY]: hold, [`${CHAT}/${SELF}/messages`]: hold };
    answer = press({ name: 'stuck' }, { id });
  });
  return async () => { finish(); return answer; };
}

test('the same press asked again hears how it stands; another press is refused, also while the first runs', async () => {
  for (const trial of [LONG_AGO, TODAY]) {
    mock.timers.setTime(NOON);
    await clearDay();
    await save({ trial });
    const again = (id) => press({ name: 'stuck' }, { id });
    const more = trial === TODAY ? { trial: true } : {};
    const finish = await pressAndWait('press-first');
    asked = [];
    assert.deepEqual(await again('press-first'), { status: 200, body: { state: 'pending', at: NOON, ...more } });
    assert.deepEqual(asked, [], 'ClickUp is not asked');
    assert.deepEqual(await again('press-other'), refusedAs('today'));
    assert.deepEqual(posts(), []);
    asked = [];
    mock.timers.setTime(NOON + MINUTE);
    assert.deepEqual(await again('press-first'), { status: 200, body: { state: 'unknown', at: NOON, ...more } });
    assert.equal((await finish()).body.state, 'sent');
    // Whatever was changed since does not matter any more.
    await save({ trial, rules: { on: false } });
    await insert('skips', { user_id: NOUR, day: TODAY, rule: '' });
    assert.deepEqual(await again('press-first'), { status: 200, body: { state: 'sent', at: NOON, ...more } });
    assert.deepEqual(asked, []);
    await save({ trial });
    await env.DB.prepare('DELETE FROM skips').run();
    assert.deepEqual(await again('press-other'), refusedAs('today'));
    assert.equal((await rows('writes')).length, 1);
  }
});

test('the same press asked again after a message that may have gone, or did not go', async () => {
  mock.timers.setTime(NOON);
  const again = (id) => press({ name: 'stuck' }, { id });
  broken[SAY] = fails(500);
  assert.equal((await again('press-first')).body.state, 'unknown');
  assert.equal((await again('press-first')).body.state, 'unknown');
  assert.deepEqual(await again('press-other'), refusedAs('today'));

  await clearDay();
  broken[SAY] = fails(429);
  assert.equal((await again('press-first')).body.code, 'slow_down');
  broken = {};
  assert.deepEqual((await again('press-first')).body, { state: 'failed', code: 'slow_down', at: NOON });
  assert.deepEqual(sent, []);
  assert.equal((await again('press-other')).body.state, 'sent');
  assert.deepEqual((await rows('writes')).map((write) => write.press_id), ['press-other']);
  assert.equal((await again('press-other')).body.state, 'sent');
  assert.deepEqual(await again('press-first'), refusedAs('today'));
  assert.equal(sent.length, 1);
});

test('two requests of the same press on their way together: the second never says that it was not sent', async () => {
  mock.timers.setTime(NOON);
  const late = {
    'ClickUp fails for it': () => fails(500)(),
    'the person is off by then': () => { leaves = [leaveTask(NOUR, TODAY, TODAY)]; },
    'nothing changed': () => {},
  };
  for (const [name, act] of Object.entries(late)) {
    await clearDay();
    sent = [];
    leaves = [];
    let calls = 0;
    let first;
    let arrive;
    const secondIsThere = new Promise((resolve) => { arrive = resolve; });
    broken['/v2/team'] = async () => {
      calls += 1;
      if (calls === 1) {
        await secondIsThere;
        return undefined;
      }
      arrive();
      await first;
      return act();
    };
    first = press({ name: 'stuck' }, { id: 'press-first' });
    const second = press({ name: 'stuck' }, { id: 'press-first' });
    assert.deepEqual([(await first).body.state, (await second).body.state], ['sent', 'sent'], name);
    assert.equal(calls, 2, name);
    assert.equal(sent.length, 1, name);
  }
});

/** Both requests have looked at everything before either is saved. `beforeSecond` holds the later one longer. */
function claimTogether(beforeSecond = async () => {}) {
  const real = env.DB;
  let open;
  const both = new Promise((resolve) => { open = resolve; });
  let arrived = 0;
  const hold = async () => {
    arrived += 1;
    if (arrived === 1) return both;
    open();
    return beforeSecond();
  };
  env.DB = {
    ...real,
    prepare(sql) {
      if (!/^INSERT INTO writes/.test(sql)) return real.prepare(sql);
      return { bind: (...values) => ({ all: async () => { await hold(); return real.prepare(sql).bind(...values).all(); } }) };
    },
  };
  return () => { env.DB = real; return arrived; };
}

test('two requests of one press that are saved at the same moment: one message, and none is told that it was not sent', async () => {
  mock.timers.setTime(NOON);
  const finish = claimTogether();
  const answers = await Promise.all([1, 2].map(() => press({ name: 'stuck' }, { id: 'press-first' })));
  assert.equal(finish(), 2);
  assert.deepEqual(answers.map(({ body }) => body.state).sort(), ['pending', 'sent']);
  assert.equal(sent.length, 1);
});

test('two requests of one press: after the first was reported as failed, the second does not send', async () => {
  mock.timers.setTime(NOON);
  broken[SAY] = () => { delete broken[SAY]; return fails(429)(); };
  let answers = [];
  const finish = claimTogether(() => Promise.race(answers));
  answers = [1, 2].map(() => press({ name: 'stuck' }, { id: 'press-first' }));
  const got = await Promise.all(answers);
  assert.equal(finish(), 2);
  assert.deepEqual(got.map(({ body }) => [body.state, body.code]), Array(2).fill(['failed', 'slow_down']));
  assert.deepEqual(sent, []);
  assert.equal((await press({ name: 'stuck' }, { id: 'press-other' })).body.state, 'sent');
});

test('a rule message whose time or day ends while ClickUp is read does not go', async () => {
  const auto = { rules: { stuck: { on: true, mode: 'auto' } } };
  const cases = [
    ['missed', auto, '11:45', at('11:46')], ['hours', {}, '15:00', at('15:01')], ['day', {}, '12:00', at('12:00', MONDAY)],
  ];
  for (const [why, settings, from, then] of cases) {
    await clearDay();
    await save(settings);
    await addWrite({ rule: 'stuck', trial: 1, day: LONG_AGO, created_at: at('11:00', LONG_AGO) });
    mock.timers.setTime(at(from));
    once(LEAVES, async () => { mock.timers.setTime(then); });
    assert.deepEqual(await press({ name: 'stuck' }), refusedAs(why));
    assert.deepEqual(posts(), [], why);
  }
});

test('a rule message is saved with the time it was claimed at, after the reads', async () => {
  mock.timers.setTime(NOON);
  once(LEAVES, async () => { mock.timers.setTime(NOON + 50_000); });
  let again;
  broken[OPEN_CHAT] = async () => {
    delete broken[OPEN_CHAT];
    mock.timers.setTime(NOON + 70_000);
    again = await press({ name: 'stuck' }, { id: 'press-first' });
  };
  assert.equal((await press({ name: 'stuck' }, { id: 'press-first' })).body.state, 'sent');
  assert.deepEqual(again.body, { state: 'pending', at: NOON + 50_000 });

  await clearDay();
  await save(); // the press moved the trial of `seen`, which had never run
  mock.timers.setTime(SEEN);
  once(LEAVES, async () => { mock.timers.setTime(SEEN + 3 * MINUTE); });
  await runRule(env, SEEN, 'seen');
  assert.equal((await rows('writes'))[0].created_at, SEEN + 3 * MINUTE);
});

test('the answer says when a rule message went to the owner as a trial, whatever the page thinks', async () => {
  const id = 'press-first';
  for (const state of ['sent', 'unknown']) {
    await clearDay();
    await save({ ...only('stuck'), trial: TODAY }); // the page read this, and Sunday had no trial
    broken = state === 'unknown' ? { [`${CHAT}/${SELF}/messages`]: fails(500) } : {};
    mock.timers.setTime(at('11:10', MONDAY));
    for (const time of ['first', 'again']) {
      const { body } = await press({ name: 'stuck', day: MONDAY, subject: MONDAY }, { id });
      assert.deepEqual([body.state, body.trial], [state, true], time);
    }
  }
  assert.equal('trial' in (await pressOn('stuck', TUESDAY)).body, false);
});

test('two rules pressed at once from two devices: one message, and the other is refused as for today', async () => {
  const day = '2026-12-23';
  mock.timers.setTime(at('12:00', day));
  let open;
  const both = new Promise((resolve) => { open = resolve; });
  let arrived = 0;
  broken['/v2/team'] = async () => { arrived += 1; if (arrived === 2) open(); await both; };
  const answers = await Promise.all([press({ name: 'stuck', day, subject: day }), press({ name: 'behind', day, subject: TODAY })]);
  assert.equal(arrived, 2);
  assert.equal(sent.length, 1);
  assert.equal((await rows('writes')).length, 1);
  assert.deepEqual(answers.map(({ status }) => status).sort(), [200, 400]);
  assert.deepEqual(answers.find(({ status }) => status === 400), refusedAs('today'));
});

/** The lead's message is saved after the rule's last look at the store, right before its claim. */
function leadIsFaster() {
  const real = env.DB;
  let times = 0;
  env.DB = {
    ...real,
    prepare(sql) {
      if (/^INSERT INTO writes/.test(sql)) {
        times += 1;
        addWrite({ id: 'press-lead1', state: 'pending', created_at: Date.now() });
      }
      return real.prepare(sql);
    },
  };
  return () => times;
}

test("the lead's message saved right before a rule's claim: only that one, in the run and from the page", async () => {
  let times = leadIsFaster();
  await runRule(env, SEEN, 'seen');
  assert.equal(times(), 1);
  assert.deepEqual(posts(), []);
  assert.deepEqual((await rows('writes')).map(({ id }) => id), ['press-lead1']);
  assert.deepEqual([await checks(), (await jobRow('rule:seen')).last_ok], [[NOUR], SEEN]);

  await clearDay();
  mock.timers.setTime(NOON);
  times = leadIsFaster();
  assert.deepEqual(await press({ name: 'stuck' }), refusedAs('today'));
  assert.ok(times() > 0);
  assert.deepEqual(posts(), []);
});

test('on the trial day a press on the page goes to the owner with the name on top', async () => {
  mock.timers.setTime(NOON);
  await save({ trial: TODAY });
  assert.equal((await press({ name: 'stuck' })).body.state, 'sent');
  assert.deepEqual(sent, [{ to: 'self', text: `Nour Adel\n${TEXT}` }]);
  const [write] = await rows('writes');
  assert.deepEqual([write.id, write.trial], [`trial-${ruleWriteId('stuck', NOUR, TODAY, TODAY)}`, 1]);
});

test('seen and unexplained from the page make the same reads right before sending', async () => {
  const prepared = { on: true, mode: 'prepared' };
  await save({ rules: { seen: prepared, unexplained: prepared } });
  mock.timers.setTime(NOON);
  for (const rule of [{ name: 'seen' }, { name: 'unexplained', subject: THURSDAY }]) {
    await clearDay();
    asked = [];
    broken = {};
    leaves = [leaveTask(NOUR, TODAY, TODAY)];
    assert.deepEqual(await press(rule), refusedAs('not_needed'));
    leaves = [];
    broken[ENTRIES] = fails(500);
    assert.deepEqual(await press(rule), { status: 200, body: { state: 'failed', code: 'clickup_down', isUnsaved: true, at: NOON } });
    assert.deepEqual([posts(), await rows('writes')], [[], []]);
    broken = {};
    asked = [];
    assert.equal((await press(rule)).body.state, 'sent');
    assert.deepEqual(paths().slice(0, 4), ['/v2/team', TIMER, ENTRIES, LEAVES]);
  }
  await clearDay();
  await insert('dismissed_days', { user_id: NOUR, day: THURSDAY });
  await assertRefused('dismissed', { name: 'unexplained', subject: THURSDAY });
});

test('someone gone from the workspace gets nothing from the page either', async () => {
  mock.timers.setTime(NOON);
  team = team.filter(([id]) => id !== NOUR);
  assert.deepEqual(await press({ name: 'stuck' }), { status: 200, body: { state: 'failed', code: 'not_monitored', isUnsaved: true, at: NOON } });
  assert.deepEqual(posts(), []);
});

test('an ID of a rule or a trial without a rule stays refused', async () => {
  for (const id of ['rule-seen-1', 'trial-rule-seen-1']) {
    assert.equal((await post('message', { id, user: NOUR, text: TEXT })).status, 400);
  }
  assert.deepEqual(asked, []);
});

test('skip: one rule or all, today only, twice is fine', async () => {
  const skip = async (body) => (await post('rules/skip', { user: NOUR, day: TODAY, ...body })).status;
  assert.equal(await skip({ rule: 'seen' }), 200);
  assert.equal(await skip({ rule: 'seen' }), 200);
  assert.equal(await skip({}), 200);
  assert.deepEqual((await rows('skips')).map(({ user_id: user, day, rule }) => [user, day, rule]), [[NOUR, TODAY, 'seen'], [NOUR, TODAY, '']]);
  for (const wrong of [{ day: THURSDAY }, { day: '2026-12-21' }, { day: undefined }, { user: '' }, { user: Number(NOUR) }, { rule: 'reminder' },
    { rule: '' }, { rule: ['seen'] }]) {
    assert.equal(await skip(wrong), 400, JSON.stringify(wrong));
  }
  assert.equal(await skip({ user: OMAR }), 403);
  assert.equal((await rows('skips')).length, 2);
  assert.deepEqual(asked, []);
  await runRule(env, SEEN, 'seen');
  assert.deepEqual(asked, []);
});

test('skip needs a session and our own origin', async () => {
  const body = JSON.stringify({ user: NOUR, day: TODAY });
  const own = { Origin: APP, 'Sec-Fetch-Site': 'same-origin', 'Content-Type': 'application/json' };
  for (const [headers, status] of [[own, 401], [{ ...own, Cookie: cookie, Origin: 'https://other.example' }, 403]]) {
    assert.equal((await worker.fetch(new Request(`${APP}/api/rules/skip`, { method: 'POST', headers, body }), env)).status, status);
  }
  assert.deepEqual(await rows('skips'), []);
});

test("the page's store tells about today's checks, trials, skips, writes and rule jobs", async () => {
  await insert('rule_checks', { rule: 'seen', day: THURSDAY, user_id: NOUR });
  await runRule(env, SEEN, 'seen');
  await insert('skips', { user_id: NOUR, day: TODAY, rule: 'stuck' });
  const res = await worker.fetch(new Request(`${APP}/api/store`, { headers: { Cookie: cookie } }), env);
  const store = await res.json();
  assert.deepEqual(store.checks, [{ rule: 'seen', day: TODAY, user: NOUR }]);
  assert.deepEqual(store.trials.find(({ rule }) => rule === 'seen'), { rule: 'seen', day: LONG_AGO });
  assert.deepEqual(store.skips, [{ user: NOUR, day: TODAY, rule: 'stuck' }]);
  assert.deepEqual(store.writes.map(({ rule, trial }) => [rule, trial]), [['seen', false]]);
  assert.deepEqual(store.jobs, [{ name: 'rule:seen', last_ok: SEEN, last_error: null }]);
});
