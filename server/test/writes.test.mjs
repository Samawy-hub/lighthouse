import { test, before, beforeEach, afterEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { openD1 } from './d1.mjs';
import { resetKeys } from '../src/access.js';
import { dayStart } from '../../src/rules/time.js';
import worker from '../src/index.js';
import { lockDays } from '../src/store.js';
import { sendMessage } from '../src/writes.js';

const APP = 'https://app.example';
const ISS = 'https://invented-team.cloudflareaccess.com';
const API = 'https://api.clickup.com/api';
const KEY = 'pk_test_invented';
const NOW = Date.parse('2026-12-20T10:00Z'); // a Sunday, noon in Cairo
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const OWNER = '770001';
const NOUR = '770002';
const OMAR = '770003'; // hidden
const GONE = '770004'; // shown, no longer in the workspace
const TEXT = 'Invented words, nobody wrote them';
const CHANNEL = 'chan-55x-1';
const TASK = 'leavetask1';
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
const OPTIONS = [{ id: 'opt-other', name: 'Other', orderindex: 0 }, { id: 'opt-sick', name: 'Sick', orderindex: 1 }];
const CHAT = `/v3/workspaces/${CONFIG.team}/chat/channels`;
const OPEN = `POST ${CHAT}/direct_message`;
const SAY = `POST ${CHAT}/${CHANNEL}/messages`;
const CHAT_LINK = `https://app.clickup.com/${CONFIG.team}/chat/r/${CHANNEL}`;
const TASK_LINK = `https://app.clickup.com/t/${TASK}`;
const TEAM = 'GET /v2/team';
const LIST = 'GET /v2/list/990205';
const FIELD = 'GET /v2/list/990205/field';
const LEAVES = 'GET /v2/list/990205/task';
const CREATE = 'POST /v2/list/990205/task';
const GET_TASK = `GET /v2/task/${TASK}`;
const PUT_TASK = `PUT /v2/task/${TASK}`;
const SUPERVISE = `POST /v2/task/${TASK}/field/field-supervisor`;

const realFetch = globalThis.fetch;
let token;
let jwk;
let env;
let asked;
let logged;
let replies;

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

/** A leave request as ClickUp sends it. */
function leaveTask({ id = TASK, users = [NOUR], from, to, status = 'new request', list = '990205', created = NOW - DAY, supervisor = OWNER } = {}) {
  const date = (day) => (day ? String(dayStart(day) + 4 * 60 * MINUTE) : undefined);
  return {
    id,
    name: 'Leave – Nour Adel',
    list: { id: list },
    status: { status },
    assignees: users.map((user) => ({ id: Number(user), username: 'Nour Adel' })),
    date_created: String(created),
    custom_fields: [
      { id: 'field-leaveStart', value: date(from) },
      { id: 'field-leaveEnd', value: date(to) },
      { id: 'field-supervisor', ...(supervisor && { value: [{ id: Number(supervisor) }] }) },
    ],
  };
}

/** ClickUp does not say whether a range holds its two ends: the stricter reading, without them. */
function inRange(tasks, query) {
  const [{ field_id: id, operator, value: [low, high] }, ...others] = JSON.parse(query.get('custom_fields'));
  assert.deepEqual([operator, others], ['RANGE', []]);
  return tasks.filter(({ custom_fields: fields }) => {
    const value = Number(fields.find((field) => field.id === id).value);
    return value > low && value < high;
  });
}

/** A leave request that can be answered. */
const request = (more) => leaveTask({ from: '2026-12-29', to: '2026-12-31', ...more });

beforeEach(async () => {
  resetKeys();
  mock.timers.enable({ apis: ['Date'], now: NOW });
  env = {
    ACCESS_TEAM: 'invented-team', ACCESS_AUD: 'aud-of-the-app', ALLOWED_EMAIL: 'lead@example.com', APP_ORIGIN: APP,
    DB: openD1(), CLICKUP_API_KEY: KEY, CLICKUP_CONFIG: JSON.stringify(CONFIG),
  };
  const people = { [OWNER]: { show: true }, [NOUR]: { show: true }, [OMAR]: { show: false }, [GONE]: { show: true } };
  await env.DB.prepare('INSERT INTO settings (id, body, version) VALUES (1, ?, 1)').bind(JSON.stringify({ people })).run();
  asked = [];
  logged = [];
  for (const name of ['log', 'error', 'warn', 'info', 'debug']) mock.method(console, name, (...args) => { logged.push(...args); });
  const user = (id, username) => ({ user: { id: Number(id), username } });
  replies = {
    [TEAM]: { teams: [{ id: CONFIG.team, members: [user(OWNER, 'Lead Person'), user(NOUR, 'Nour Adel'), user(OMAR, 'Omar Samir')] }] },
    [OPEN]: { data: { id: CHANNEL, type: 'DM' } },
    [SAY]: () => new Response('{"id":"m1"}', { status: 201 }),
    [LIST]: { statuses: [{ status: 'new request' }, { status: 'in review' }, { status: ' Approved' }, { status: 'Rejected' }] },
    [FIELD]: { fields: [{ id: 'field-leaveType', type_config: { options: OPTIONS } }] },
    [LEAVES]: { tasks: [], last_page: true },
    [CREATE]: () => leaveTask({ status: 'approved' }),
    [GET_TASK]: () => request(),
    [PUT_TASK]: {},
    [SUPERVISE]: {},
  };
  globalThis.fetch = async (address, init) => {
    if (String(address).startsWith(ISS)) return new Response(JSON.stringify({ keys: [jwk] }));
    const url = new URL(address);
    const call = `${init.method} ${url.href.slice(API.length).split('?')[0]}`;
    asked.push({ call, query: url.searchParams, body: init.body && JSON.parse(init.body), init });
    assert.ok(call in replies, `not expected: ${call}`);
    const reply = typeof replies[call] === 'function' ? await replies[call](init) : replies[call];
    if (call === LEAVES && Array.isArray(reply?.tasks)) return Response.json({ ...reply, tasks: inRange(reply.tasks, url.searchParams) });
    return reply instanceof Response ? reply : new Response(JSON.stringify(reply));
  };
});

afterEach(() => {
  mock.restoreAll();
  mock.timers.reset();
  globalThis.fetch = realFetch;
  const text = logged.join('\n');
  for (const secret of [KEY, TEXT, 'Nour', 'Omar', 'Lead', OWNER, NOUR, OMAR, GONE, TASK, CHANNEL, 'press-', CONFIG.team]) {
    assert.ok(!text.includes(secret), `logged: ${secret}`);
  }
  for (const line of logged) assert.deepEqual(Object.keys(JSON.parse(line)), ['kind', 'state', 'code']);
});

const OWN = { Origin: APP, 'Sec-Fetch-Site': 'same-origin', 'Content-Type': 'application/json' };

function post(route, body, headers = { ...OWN, 'Cf-Access-Jwt-Assertion': token }) {
  const text = typeof body === 'string' ? body : JSON.stringify(body);
  return worker.fetch(new Request(`${APP}/api/${route}`, { method: 'POST', headers, body: text }), env);
}

async function ok(route, body) {
  const res = await post(route, body);
  assert.equal(res.status, 200, JSON.stringify(body));
  assert.equal(res.headers.get('cache-control'), 'no-store');
  return res.json();
}

async function assertBad(route, bodies) {
  for (const body of bodies) {
    const res = await post(route, body);
    assert.equal(res.status, 400, JSON.stringify(body));
    assert.deepEqual(await res.json(), { error: { code: 'bad_request' } });
  }
}

const message = (more) => ({ id: 'press-0001', user: NOUR, text: TEXT, ...more });
const answer = (more) => ({ id: 'press-0001', taskId: TASK, answer: 'approved', ...more });
const log = (more) => ({ id: 'press-0001', user: NOUR, type: 'Sick', from: '2026-12-22', to: '2026-12-24', ...more });

const calls = () => asked.map(({ call }) => call);
const changes = () => calls().filter((call) => !call.startsWith('GET '));
const bodyOf = (call) => asked.find((one) => one.call === call).body;
const rows = async (table) => (await env.DB.prepare(`SELECT * FROM ${table}`).all()).results;
const status = (code, headers) => () => new Response(`{"err":"${KEY} ${TEXT}"}`, { status: code, headers });
const noAnswer = () => { throw new TypeError(`fetch failed ${KEY} ${TEXT}`); };

async function addWrite(row) {
  const full = { id: 'press-old1', kind: 'leave_log', user_id: NOUR, task_id: TASK, state: 'sent', created_at: NOW - DAY, ...row };
  const names = Object.keys(full);
  await env.DB.prepare(`INSERT INTO writes (${names}) VALUES (${names.map(() => '?')})`).bind(...Object.values(full)).run();
}

/** The store works, except for statements that match. */
function breakStore(pattern) {
  const real = env.DB;
  env.DB = {
    prepare(sql) {
      if (pattern.test(sql)) throw new Error(`D1_ERROR about ${NOUR}`);
      return real.prepare(sql);
    },
    batch: (statements) => real.batch(statements),
  };
  return () => { env.DB = real; };
}

// Every write

test('every change to ClickUp is one of the five in writes.js', () => {
  const folder = new URL('../src/', import.meta.url);
  const found = [];
  for (const file of readdirSync(folder)) {
    const source = readFileSync(new URL(file, folder), 'utf8');
    if (file !== 'clickup.js') assert.ok(!source.includes('api.clickup.com'), file);
    const calls = [...source.matchAll(/(function )?\bclickup\(([^,]+), ([^,]+), ([^,)]+)/g)];
    assert.equal(calls.length, source.split(/\bclickup\(/).length - 1, `${file}: a clickup() call this test cannot read`);
    for (const [, isDefinition, , method, path] of calls) {
      if (!isDefinition && method !== "'GET'") found.push(`${file} ${method} ${path}`);
    }
  }
  assert.deepEqual(found.sort(), [
    "writes.js 'POST' `${chat}/${channel.id}/messages`",
    "writes.js 'POST' `${chat}/direct_message`",
    "writes.js 'POST' `/list/${list.id}/task`",
    "writes.js 'POST' `/task/${task.id}/field/${fields.supervisor}`",
    "writes.js 'PUT' `/task/${taskId}`",
  ].sort());
});

const ROUTES = [['message', message], ['leave/answer', answer], ['leave/log', log]];

test('no Access, or another origin: refused, ClickUp is not asked', async () => {
  const signed = { ...OWN, 'Cf-Access-Jwt-Assertion': token };
  for (const [route, body] of [...ROUTES, ['day/dismiss', () => ({ user: NOUR, day: '2026-12-17' })]]) {
    for (const headers of [OWN, { ...signed, Origin: 'https://other.example' }, { ...signed, 'Sec-Fetch-Site': 'cross-site' }]) {
      assert.equal((await post(route, body(), headers)).status, 403, route);
    }
    assert.equal((await post(route, body(), { ...signed, 'Content-Type': 'text/plain' })).status, 415, route);
  }
  assert.deepEqual(asked, []);
  assert.deepEqual(await rows('writes'), []);
  assert.deepEqual(await rows('dismissed_days'), []);
});

test('no ID, a wrong ID, or no readable body: 400, ClickUp is not asked', async () => {
  for (const [route, body] of ROUTES) {
    const ids = [undefined, null, '', 'short-7', 'x'.repeat(81), 'with space', 'a/b/c/d/e', 12345678, ['press-0001'], 'press-0001\n', 'rule-seen-1'];
    await assertBad(route, [...ids.map((id) => body({ id })), '', '{', 'null', '[]', '"text"', '5']);
  }
  assert.deepEqual(asked, []);
  assert.deepEqual(await rows('writes'), []);
});

test('the same ID twice in a row makes one change, and the second gets the first answer', async () => {
  const setups = { message: 'sent', 'leave/answer': 'sent', 'leave/log': 'sent' };
  for (const [i, [route, body]] of ROUTES.entries()) {
    const sent = body({ id: `press-100${i}` });
    const first = await ok(route, sent);
    assert.equal(first.state, setups[route]);
    const before = asked.length;
    mock.timers.setTime(NOW + 5 * MINUTE);
    const { link, ...second } = await ok(route, sent);
    assert.equal(asked.length, before, route);
    const { link: firstLink, ...same } = first;
    assert.deepEqual(second, same, route);
    if (route !== 'message') assert.equal(link, firstLink); // the channel is not stored
    mock.timers.setTime(NOW);
  }
});

test('a failed write answers failed again with its code, and does not block a new ID', async () => {
  replies[OPEN] = status(403);
  assert.deepEqual(await ok('message', message()), { state: 'failed', code: 'key_refused', at: NOW });
  replies[OPEN] = { data: { id: CHANNEL } };
  assert.deepEqual(await ok('message', message()), { state: 'failed', code: 'key_refused', at: NOW });
  assert.deepEqual(changes(), [OPEN]);
  assert.equal((await ok('message', message({ id: 'press-0002' }))).state, 'sent');
});

test('the same ID twice at once makes one change; the second is unknown while the first runs', async () => {
  for (const [i, [route, body]] of ROUTES.entries()) {
    asked = [];
    const sent = body({ id: `press-200${i}` });
    let open;
    const gate = new Promise((resolve) => { open = resolve; });
    const team = replies[TEAM];
    replies[TEAM] = async () => { await gate; return team; };
    const answers = [ok(route, sent), ok(route, sent)];
    const early = await Promise.race(answers);
    assert.deepEqual([early.state, early.at], ['unknown', NOW], route);
    open();
    assert.deepEqual((await Promise.all(answers)).map(({ state }) => state).sort(), ['sent', 'unknown'], route);
    assert.equal(changes().length, route === 'message' ? 2 : 1, route); // a message opens its channel first
    replies[TEAM] = team;
  }
});

test('an ID still pending is unknown, for a second or for over a minute, and nothing is sent', async () => {
  await addWrite({ id: 'press-3001', kind: 'message', task_id: null, state: 'pending', created_at: NOW - 1000 });
  await addWrite({ id: 'press-3002', kind: 'message', task_id: null, state: 'pending', created_at: NOW - 61_000 });
  assert.deepEqual(await ok('message', message({ id: 'press-3001' })), { state: 'unknown', at: NOW - 1000 });
  assert.deepEqual(await ok('message', message({ id: 'press-3002' })), { state: 'unknown', at: NOW - 61_000 });
  assert.deepEqual(asked, []);
});

test('an ID used for something else is refused, and never answers "sent" for this one', async () => {
  await ok('message', message());
  const before = asked.length;
  const refused = { state: 'failed', code: 'refused', at: NOW };
  assert.deepEqual(await ok('message', message({ user: OWNER })), refused);
  assert.deepEqual(await ok('leave/log', log()), refused);
  assert.deepEqual(await ok('leave/answer', answer()), refused);
  assert.equal(asked.length, before);
  assert.equal((await rows('writes'))[0].state, 'sent');
});

test('when the store fails before the write, nothing is asked of ClickUp', async () => {
  breakStore(/INSERT INTO writes/);
  const quiet = logged;
  for (const [route, body] of ROUTES) assert.equal((await post(route, body())).status, 502);
  assert.deepEqual(asked, []);
  for (const line of quiet.splice(0)) assert.ok(!line.includes(NOUR) && !line.includes('press-'));
});

test('when the final state cannot be saved, the answer says what happened and it is never repeated', async () => {
  for (const [i, [route, body]] of ROUTES.entries()) {
    const sent = body({ id: `press-400${i}` });
    const repair = breakStore(/UPDATE writes/);
    assert.equal((await ok(route, sent)).state, 'sent', route);
    const before = asked.length;
    repair();
    assert.equal((await ok(route, sent)).state, 'unknown', route);
    assert.equal(asked.length, before, route);
  }
});

test('a write goes on to its end when the page is gone', async () => {
  const signed = { ...OWN, 'Cf-Access-Jwt-Assertion': token };
  for (const [i, [route, body]] of ROUTES.entries()) {
    const held = [];
    const ctx = { waitUntil: (promise) => { held.push(promise); } };
    const sent = JSON.stringify(body({ id: `press-gone${i}` }));
    worker.fetch(new Request(`${APP}/api/${route}`, { method: 'POST', headers: signed, body: sent }), env, ctx); // nobody waits
    assert.equal(held.length, 1, route);
    await held[0];
    assert.equal((await rows('writes')).find(({ id }) => id === `press-gone${i}`).state, 'sent', route);
  }
});

test('what waitUntil holds never rejects, and a read is not held', async () => {
  const held = [];
  const ctx = { waitUntil: (promise) => { held.push(promise); } };
  const signed = { ...OWN, 'Cf-Access-Jwt-Assertion': token };
  await worker.fetch(new Request(`${APP}/api/health`, { headers: signed }), env, ctx);
  assert.equal(held.length, 0);
  breakStore(/INSERT INTO writes/);
  worker.fetch(new Request(`${APP}/api/message`, { method: 'POST', headers: signed, body: JSON.stringify(message()) }), env, ctx);
  worker.fetch(new Request(`${APP}/api/message`, { method: 'POST', headers: signed, body: JSON.stringify(message()) }), null, ctx);
  const results = await Promise.allSettled(held);
  assert.deepEqual(results.map((one) => one.status), ['fulfilled', 'fulfilled']);
  assert.equal(results[0].value.status, 502);
  logged = []; // the general error lines have their own shape and tests
});

// A message
test('a message opens a channel with exactly that user, then posts once, as plain text', async () => {
  const text = `  ${TEXT}\n*not bold*  `;
  assert.deepEqual(await ok('message', message({ text })), { state: 'sent', at: NOW, link: CHAT_LINK });
  assert.deepEqual(calls(), [TEAM, OPEN, SAY]);
  assert.deepEqual(bodyOf(OPEN), { user_ids: [NOUR] });
  assert.deepEqual(bodyOf(SAY), { type: 'message', content: text, content_format: 'text/plain' });
  const [row] = await rows('writes');
  assert.deepEqual(row, {
    id: 'press-0001', kind: 'message', user_id: NOUR, task_id: null, rule: null, trial: 0, state: 'sent', error: null,
    day: '2026-12-20', created_at: NOW, done_at: NOW,
  });
});

test('the row is pending before ClickUp is asked', async () => {
  const seen = [];
  const team = replies[TEAM];
  replies[TEAM] = async () => { seen.push((await rows('writes'))[0].state); return team; };
  await ok('message', message());
  assert.deepEqual(seen, ['pending']);
});

test('someone hidden, unknown to Settings, or not in the workspace gets nothing', async () => {
  for (const [i, user] of [OMAR, '770009', GONE].entries()) {
    for (const [route, body] of [['message', message], ['leave/log', log]]) {
      const got = await ok(route, body({ id: `press-5${route.length}0${i}`, user }));
      assert.deepEqual(got, { state: 'failed', code: 'not_monitored', at: NOW }, `${route} ${user}`);
    }
  }
  assert.deepEqual(changes(), []);
});

test('before settings were first saved, the configured people are the monitored ones', async () => {
  await env.DB.prepare('DELETE FROM settings').run();
  assert.equal((await ok('message', message())).state, 'sent');
  assert.equal((await ok('message', message({ id: 'press-0002', user: OMAR }))).code, 'not_monitored');
});

test('a user that is not digits is 400', async () => {
  const wrong = [undefined, null, '', ' ', 'me', '1,2', Number(NOUR), [NOUR], [], {}, `${NOUR}\n`, '9'.repeat(21)];
  await assertBad('message', wrong.map((user) => message({ user })));
  await assertBad('leave/log', wrong.map((user) => log({ user })));
  assert.deepEqual(asked, []);
});

test('`toSelf` in a request is ignored', async () => {
  await ok('message', message({ toSelf: true }));
  assert.deepEqual(bodyOf(OPEN), { user_ids: [NOUR] });
  await assertBad('message', [message({ id: 'press-0002', toSelf: true, user: '' })]);
});

test('sendMessage with toSelf writes to the own chat of the owner', async () => {
  replies[OPEN] = { data: { id: CHANNEL, members: [{ id: Number(OWNER) }] } };
  const rule = { name: 'seen', day: '2026-12-20', subject: '2026-12-20' };
  const got = await sendMessage(env, NOW, { id: 'rule-seen-1', user: NOUR, text: TEXT, rule, toSelf: true });
  assert.deepEqual(got, { state: 'sent', at: NOW, link: CHAT_LINK });
  assert.deepEqual(bodyOf(OPEN), {});
  const [row] = await rows('writes');
  assert.deepEqual([row.rule, row.trial, row.user_id], ['seen', 1, NOUR]);
  // What is about the owner is no trial.
  await sendMessage(env, NOW, { id: 'rule-reminder-1', user: OWNER, text: TEXT, toSelf: true });
  assert.equal((await rows('writes')).find(({ id }) => id === 'rule-reminder-1').trial, 0);
  assert.equal((await sendMessage(env, NOW, { id: 'press-0009', user: '', text: TEXT, toSelf: true })).code, 'bad_request');
});

test('a rule message to a member is claimed only while no other message of today counts', async () => {
  const today = '2026-12-20';
  const ruled = (id, more) => ({ id, user: NOUR, text: TEXT, rule: { name: 'stuck', day: today, subject: today }, ...more });
  const send = (sent) => sendMessage(env, NOW, sent);
  const midnight = dayStart(today);
  const free = { kind: 'message', task_id: null, created_at: midnight };
  await addWrite({ ...free, id: 'free-0001', state: 'failed' });
  await addWrite({ ...free, id: 'free-0002', trial: 1 });
  await addWrite({ ...free, id: 'free-0003', created_at: midnight - 1 });
  await addWrite({ ...free, id: 'free-0004', user_id: OWNER });
  await addWrite({ ...free, id: 'free-0005', kind: 'leave_log', task_id: TASK });
  assert.equal((await send(ruled('rule-stuck-1'))).state, 'sent');
  const before = asked.length;
  assert.equal((await send(ruled('rule-stuck-1'))).state, 'sent', 'the same ID answers as before');
  for (const state of ['pending', 'sent', 'unknown']) {
    await env.DB.prepare('DELETE FROM writes').run();
    await addWrite({ ...free, id: 'lead-0001', state });
    assert.deepEqual(await send(ruled('rule-stuck-2')), { state: 'failed', code: 'today', at: NOW }, state);
    assert.equal((await rows('writes')).length, 1, 'nothing is saved');
  }
  assert.equal(asked.length, before);

  // These are claimed whatever came before.
  replies[OPEN] = { data: { id: CHANNEL } };
  const lead = await ok('message', message());
  const trial = await send(ruled('trial-rule-stuck-1', { toSelf: true }));
  await addWrite({ ...free, id: 'lead-0002', user_id: OWNER });
  const reminder = await send(ruled('rule-reminder-2', { user: OWNER, toSelf: true, rule: { name: 'reminder', day: today, subject: today } }));
  const log1 = await ok('leave/log', log({ id: 'press-0008' }));
  assert.deepEqual([lead, trial, reminder, log1].map(({ state }) => state), ['sent', 'sent', 'sent', 'sent']);
});

test('a message to the owner in person opens their own chat, by naming nobody', async () => {
  for (const [i, more] of [{}, { members: [{ id: Number(OWNER) }] }].entries()) {
    asked = [];
    replies[OPEN] = { data: { id: CHANNEL, type: 'DM', ...more } };
    assert.equal((await ok('message', message({ id: `press-000${i}`, user: OWNER }))).state, 'sent');
    assert.deepEqual(bodyOf(OPEN), {});
  }
  replies[OPEN] = { data: { id: CHANNEL, type: 'DM', members: [OWNER, NOUR] } };
  assert.equal((await ok('message', message({ id: 'press-0009', user: OWNER }))).code, 'refused');
});

test('the text: empty, only spaces, not text, or 2,001 characters is 400; 2,000 is sent', async () => {
  await assertBad('message', [undefined, null, '', '  \n\t ', 5, [TEXT], 'x'.repeat(2001), `${'x'.repeat(1999)}😀`].map((text) => message({ text })));
  assert.deepEqual(asked, []);
  assert.equal((await ok('message', message({ text: 'x'.repeat(2000) }))).state, 'sent');
  assert.equal(bodyOf(SAY).content.length, 2000);
});

test('a rule ID from the page needs a well-formed rule', async () => {
  const rule = { name: 'behind', day: '2026-12-20', subject: '2026-12-20' };
  const id = 'rule-behind-1';
  await assertBad('message', [
    message({ id }), message({ id, rule: null }), message({ id, rule: 'behind' }), message({ id, rule: [] }),
    message({ id, rule: { ...rule, name: 'other' } }), message({ id, rule: { ...rule, day: '2026-02-30' } }),
    message({ id, rule: { ...rule, subject: 5 } }),
  ]);
  assert.deepEqual(asked, []);
  const rules = { on: true, behind: { on: true, weekday: 0 } };
  const people = { [NOUR]: { show: true, nameAr: 'نور', form: 'f' } };
  await env.DB.prepare('UPDATE settings SET body = ?').bind(JSON.stringify({ people, rules })).run();
  await env.DB.prepare("INSERT INTO rule_trials (rule, day) VALUES ('behind', '2026-12-13')").run();
  assert.equal((await ok('message', message({ id, rule }))).state, 'sent');
  assert.equal((await rows('writes'))[0].rule, 'behind');
});

test('opening the channel fails: failed, nothing is posted', async () => {
  const cases = [
    [status(401), 'key_refused'], [status(429), 'slow_down'], [status(400), 'refused'], [status(404), 'refused'],
    [status(500), 'clickup_down'], [noAnswer, 'clickup_down'], [() => new Response('<html>'), 'clickup_down'],
  ];
  for (const [i, [reply, code]] of cases.entries()) {
    replies[OPEN] = reply;
    assert.deepEqual(await ok('message', message({ id: `press-600${i}` })), { state: 'failed', code, at: NOW });
  }
  assert.ok(!calls().includes(SAY));
});

test('a channel without an ID, with other members, or that is not a direct one: failed, nothing is posted', async () => {
  const members = (...ids) => ({ data: { id: CHANNEL, members: ids } });
  const wrong = [
    null, {}, { data: null }, { data: {} }, { data: { id: '' } }, { data: { id: 5 } }, { data: { id: 'a/b' } }, { data: { id: '..' } },
    { id: CHANNEL }, { data: { id: CHANNEL, type: 'CHANNEL' } }, { data: { id: CHANNEL, type: 'GROUP_DM' } },
    members(), members(OWNER), members(NOUR), members(OWNER, OMAR), members(OWNER, NOUR, OMAR), members({}, { id: NOUR }),
  ];
  for (const [i, reply] of wrong.entries()) {
    replies[OPEN] = reply;
    assert.equal((await ok('message', message({ id: `press-70${i + 10}` }))).state, 'failed', JSON.stringify(reply));
  }
  assert.ok(!calls().includes(SAY));
  const right = [members(NOUR, OWNER), members({ id: Number(OWNER) }, { id: Number(NOUR) }), members({ user: { id: OWNER } }, { user: { id: NOUR } })];
  for (const [i, reply] of right.entries()) {
    replies[OPEN] = reply;
    assert.equal((await ok('message', message({ id: `press-71${i + 10}` }))).state, 'sent', JSON.stringify(reply));
  }
});

test('when the members cannot be read, nothing is sent', async () => {
  for (const [i, reply] of [noAnswer, {}, status(500), { teams: [{ id: '1', members: [] }] }, { teams: [{ id: CONFIG.team }] }].entries()) {
    replies[TEAM] = reply;
    for (const [route, body] of ROUTES) {
      assert.equal((await ok(route, body({ id: `press-8${route.length}0${i}` }))).state, 'failed');
    }
  }
  assert.deepEqual(changes(), []);
});

test('the post gets no answer in 15 s, or a 5xx: unknown, never repeated', async () => {
  const timeout = mock.method(AbortSignal, 'timeout', () => new AbortController().signal);
  const timedOut = () => { throw new DOMException(`${KEY} timed out`, 'TimeoutError'); };
  for (const [i, reply] of [timedOut, noAnswer, status(500), status(503), status(302)].entries()) {
    replies[SAY] = reply;
    asked = [];
    const sent = message({ id: `press-900${i}` });
    assert.deepEqual(await ok('message', sent), { state: 'unknown', code: 'clickup_down', at: NOW, link: CHAT_LINK });
    assert.deepEqual(await ok('message', sent), { state: 'unknown', code: 'clickup_down', at: NOW });
    assert.deepEqual(changes(), [OPEN, SAY]);
  }
  const waits = timeout.mock.calls.filter(({ arguments: [ms] }) => ms === 15_000);
  assert.equal(waits.length, 5 * [TEAM, OPEN, SAY].length); // the others are Access's own
});

test('the post gets a 4xx: failed', async () => {
  const cases = [[400, 'refused'], [401, 'key_refused'], [403, 'key_refused'], [404, 'refused'], [429, 'slow_down']];
  for (const [i, [code, ours]] of cases.entries()) {
    replies[SAY] = status(code);
    assert.deepEqual(await ok('message', message({ id: `press-910${i}` })), { state: 'failed', code: ours, at: NOW, link: CHAT_LINK });
  }
});

test('the text of a message is not in the store, whatever happened', async () => {
  for (const [i, reply] of [{}, status(500), status(400), noAnswer].entries()) {
    replies[SAY] = reply;
    await ok('message', message({ id: `press-920${i}` }));
  }
  const { results: tables } = await env.DB.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all();
  for (const { name } of tables) assert.ok(!JSON.stringify(await rows(name)).includes(TEXT), name);
  assert.equal(logged.length, 4);
  assert.deepEqual(JSON.parse(logged[0]), { kind: 'message', state: 'sent', code: null });
});

// The answer to a leave request

test('a waiting request is answered with its status only, spelled as in ClickUp', async () => {
  for (const [i, from] of ['new request', 'in review', ' In Review ', 'something new'].entries()) {
    for (const [wanted, spelled] of [['approved', ' Approved'], ['rejected', 'Rejected']]) {
      asked = [];
      replies[GET_TASK] = request({ status: from });
      const got = await ok('leave/answer', answer({ id: `press-${wanted}-${i}`, answer: wanted }));
      assert.deepEqual(got, { state: 'sent', at: NOW, link: TASK_LINK });
      assert.deepEqual(changes(), [PUT_TASK]);
      assert.deepEqual(bodyOf(PUT_TASK), { status: spelled });
    }
  }
  const [row] = await rows('writes');
  assert.deepEqual([row.kind, row.user_id, row.task_id, row.state], ['leave_answer', NOUR, TASK, 'sent']);
});

test('what must not be answered is refused, and its status stays', async () => {
  const cases = [
    [{ list: '990201' }, 'refused'], [{ list: '990206' }, 'refused'], [{ id: 'another' }, 'refused'],
    [{ users: [] }, 'refused'], [{ users: [NOUR, OWNER] }, 'refused'],
    [{ users: [OMAR] }, 'not_monitored'], [{ users: [GONE] }, 'not_monitored'],
    [{ status: 'approved' }, 'not_waiting'], [{ status: 'Approved ' }, 'not_waiting'], [{ status: 'REJECTED' }, 'not_waiting'],
    [{ status: '' }, 'refused'], [{ status: null }, 'refused'],
  ];
  for (const [i, [task, code]] of cases.entries()) {
    replies[GET_TASK] = request(task);
    for (const wanted of ['approved', 'rejected']) {
      const got = await ok('leave/answer', answer({ id: `press-${wanted}-${i}`, answer: wanted }));
      assert.deepEqual([got.state, got.code], ['failed', code], JSON.stringify(task));
    }
  }
  for (const [i, [reply, code]] of [[status(404), 'refused'], [noAnswer, 'clickup_down'], [null, 'refused']].entries()) {
    replies[GET_TASK] = reply;
    assert.equal((await ok('leave/answer', answer({ id: `press-read-${i}` }))).code, code);
  }
  assert.deepEqual(changes(), []);
});

test('a wrong task ID or answer is 400', async () => {
  await assertBad('leave/answer', [
    ...[undefined, '', 'a/b', '../x', 5, [TASK], 'x'.repeat(41)].map((taskId) => answer({ taskId })),
    ...[undefined, '', 'Approved', 'new request', true, ['approved']].map((value) => answer({ answer: value })),
  ]);
  assert.deepEqual(asked, []);
});

test('without exactly one such status in the leave list, nothing changes', async () => {
  const wrong = [{ statuses: [{ status: 'new request' }] }, { statuses: [{ status: 'approved' }, { status: 'Approved' }] }, {}];
  for (const [i, reply] of wrong.entries()) {
    replies[LIST] = reply;
    assert.equal((await ok('leave/answer', answer({ id: `press-000${i}` }))).state, 'failed');
    assert.equal((await ok('leave/log', log({ id: `press-010${i}` }))).state, 'failed');
  }
  assert.deepEqual(changes(), []);
});

test('an approved request logged here can be rejected, and its days are free again', async () => {
  replies[CREATE] = leaveTask({ status: 'approved' });
  await ok('leave/log', log());
  assert.equal((await rows('leave_locks')).length, 3);
  asked = [];
  replies[GET_TASK] = request({ status: 'approved' });
  assert.equal((await ok('leave/answer', answer({ id: 'press-0002', answer: 'approved' }))).code, 'not_waiting');
  assert.deepEqual(changes(), []);
  assert.equal((await ok('leave/answer', answer({ id: 'press-0003', answer: 'rejected' }))).state, 'sent');
  assert.deepEqual(changes(), [PUT_TASK]);
  assert.deepEqual(await rows('leave_locks'), []);
});

test('an approved request not logged here cannot be rejected', async () => {
  replies[GET_TASK] = request({ status: 'approved' });
  await addWrite({ id: 'press-old1', state: 'unknown' });
  await addWrite({ id: 'press-old2', state: 'failed' });
  await addWrite({ id: 'press-old3', kind: 'leave_answer' });
  await addWrite({ id: 'press-old4', task_id: 'othertask' });
  assert.equal((await ok('leave/answer', answer({ answer: 'rejected' }))).code, 'not_waiting');
  assert.deepEqual(changes(), []);
});

test('an answer with a lost reply reads the request again and reports what is there', async () => {
  const cases = [['approved', 'sent', undefined], ['new request', 'failed', 'clickup_down'], [null, 'unknown', 'clickup_down']];
  for (const [i, [after, state, code]] of cases.entries()) {
    for (const [j, lost] of [noAnswer, status(502)].entries()) {
      asked = [];
      replies[PUT_TASK] = lost;
      replies[GET_TASK] = () => {
        if (!calls().includes(PUT_TASK)) return request();
        return after === null ? noAnswer() : request({ status: after });
      };
      const got = await ok('leave/answer', answer({ id: `press-${i}-${j}-x` }));
      assert.deepEqual([got.state, got.code], [state, code]);
      assert.deepEqual(changes(), [PUT_TASK]);
    }
  }
});

test('an answer ClickUp refuses is failed, without another read', async () => {
  replies[PUT_TASK] = status(400);
  assert.deepEqual(await ok('leave/answer', answer()), { state: 'failed', code: 'refused', at: NOW, link: TASK_LINK });
  assert.equal(calls().filter((call) => call === GET_TASK).length, 1);
});

test('a request with wrong days cannot be approved, only rejected', async () => {
  const wrong = [{ from: undefined }, { from: undefined, to: undefined }, { from: '2026-12-31', to: '2026-12-29' }];
  for (const [i, days] of wrong.entries()) {
    replies[GET_TASK] = request(days);
    asked = [];
    assert.deepEqual(await ok('leave/answer', answer({ id: `press-yes-${i}` })), { state: 'failed', code: 'refused', at: NOW });
    assert.deepEqual(changes(), []);
    assert.equal((await ok('leave/answer', answer({ id: `press-no-${i}x`, answer: 'rejected' }))).state, 'sent');
    assert.deepEqual(changes(), [PUT_TASK]);
  }
  replies[GET_TASK] = request({ to: undefined }); // one day long
  assert.equal((await ok('leave/answer', answer({ id: 'press-one-day' }))).state, 'sent');
});

/** Both IDs are claimed before either looks for the other: the closest two answers can come. */
function claimBothFirst() {
  const real = env.DB;
  let claims = 0;
  let go;
  const bothClaimed = new Promise((resolve) => { go = resolve; });
  env.DB = {
    batch: (statements) => real.batch(statements),
    prepare(sql) {
      if (sql.startsWith('INSERT INTO writes')) {
        claims += 1;
        if (claims === 2) setImmediate(go);
      }
      if (!sql.includes('rowid <')) return real.prepare(sql);
      return { bind: (...values) => ({ first: async () => { await bothClaimed; return real.prepare(sql).bind(...values).first(); } }) };
    },
  };
  return () => { env.DB = real; };
}

test('two answers to one request at once: one goes through, whichever comes first', { timeout: 5000 }, async () => {
  for (const [i, order] of [['approved', 'rejected'], ['rejected', 'approved']].entries()) {
    asked = [];
    const repair = claimBothFirst();
    let open;
    const gate = new Promise((resolve) => { open = resolve; });
    replies[GET_TASK] = async () => { await gate; return request(); };
    const both = order.map((value) => ok('leave/answer', answer({ id: `press-${i}-${value}`, answer: value })));
    assert.equal((await Promise.race(both)).state, 'failed'); // the other one still waits for ClickUp
    open();
    const got = await Promise.all(both);
    repair();
    assert.deepEqual((await rows('writes')).slice(-2).map(({ state }) => state), ['sent', 'failed'], 'the first claim wins');
    assert.deepEqual(got.map(({ state }) => state).sort(), ['failed', 'sent']);
    assert.equal(got.find(({ state }) => state === 'failed').code, 'not_waiting');
    assert.equal(changes().length, 1);
    assert.equal(calls().filter((call) => call === GET_TASK).length, 1, 'the refused one asks nothing');
  }
});

test('an answer still running holds its own request only, for a minute', async () => {
  const refused = { state: 'failed', code: 'not_waiting', at: NOW };
  await addWrite({ id: 'press-first', kind: 'leave_answer', state: 'pending', created_at: NOW - MINUTE + 1 });
  for (const value of ['approved', 'rejected']) {
    assert.deepEqual(await ok('leave/answer', answer({ id: `press-${value}`, answer: value })), refused);
  }
  assert.deepEqual(asked, []);
  // Those two are over, and do not hold it either.
  mock.timers.setTime(NOW + 1);
  assert.equal((await ok('leave/answer', answer({ id: 'press-later' }))).state, 'sent');

  await env.DB.prepare('DELETE FROM writes').run();
  await addWrite({ id: 'press-other', kind: 'leave_answer', task_id: 'othertask', state: 'pending', created_at: NOW });
  await addWrite({ id: 'press-alog', state: 'pending', created_at: NOW });
  assert.equal((await ok('leave/answer', answer({ id: 'press-mine' }))).state, 'sent');
});

// Logging leave
test('a log creates one approved request with everything in it', async () => {
  assert.deepEqual(await ok('leave/log', log()), { state: 'sent', at: NOW, taskId: TASK, link: TASK_LINK });
  assert.deepEqual(changes(), [CREATE]);
  assert.deepEqual(bodyOf(CREATE), {
    name: 'Leave – Nour Adel',
    assignees: [Number(NOUR)],
    status: ' Approved',
    custom_fields: [
      { id: 'field-leaveStart', value: Date.parse('2026-12-22T02:00Z') },
      { id: 'field-leaveEnd', value: Date.parse('2026-12-24T02:00Z') },
      { id: 'field-leaveType', value: 'opt-sick' },
      { id: 'field-supervisor', value: { add: [Number(OWNER)] } },
    ],
  });
  const [row] = await rows('writes');
  assert.deepEqual([row.kind, row.user_id, row.task_id, row.state, row.error], ['leave_log', NOUR, TASK, 'sent', null]);
  const store = await (await worker.fetch(new Request(`${APP}/api/store`, { headers: { 'Cf-Access-Jwt-Assertion': token } }), env)).json();
  assert.deepEqual(store.loggedLeaveIds, [TASK]);
});

test('wrong days are 400, before ClickUp is asked', async () => {
  await assertBad('leave/log', [
    log({ from: '2026-12-24', to: '2026-12-22' }),
    log({ from: '2026-12-22', to: '2027-02-20' }), // 61 days
    log({ from: '2026-12-25', to: '2026-12-26' }), // Friday and Saturday
    log({ from: '2026-10-20', to: '2026-10-22' }), // 61 days back
    log({ from: '2027-12-20', to: '2027-12-22' }), // 367 days ahead
    log({ from: '2026-02-30' }), log({ to: '2026-13-01' }), log({ from: undefined }), log({ to: null }), log({ from: NOW }), log({ from: ['2026-12-22'] }),
    ...[undefined, '', '  ', 5, ['Sick']].map((type) => log({ type })),
  ]);
  assert.deepEqual(asked, []);
  assert.deepEqual(await rows('writes'), []);
});

test('a holiday is no working day', async () => {
  const body = { people: { [NOUR]: { show: true } }, holidays: [{ day: '2026-12-24', name: 'Invented' }] };
  await env.DB.prepare('UPDATE settings SET body = ?').bind(JSON.stringify(body)).run();
  await assertBad('leave/log', [log({ from: '2026-12-24', to: '2026-12-26' })]);
});

test('the longest and the farthest days allowed are logged', async () => {
  const days = [['2026-12-22', '2027-02-19'], ['2026-10-21', '2026-10-21'], ['2027-12-21', '2027-12-21']];
  for (const [i, [from, to]] of days.entries()) {
    assert.equal((await ok('leave/log', log({ id: `press-000${i}`, from, to }))).state, 'sent', from);
  }
});

test('an unknown type is 400 and nothing is created', async () => {
  await assertBad('leave/log', [log({ type: 'Annual' }), log({ type: 'Annual' }), log({ id: 'press-0002', type: 'opt-sick' })]);
  assert.deepEqual(changes(), []);
  assert.deepEqual((await rows('writes')).map(({ state, error }) => [state, error]), [['failed', 'bad_request'], ['failed', 'bad_request']]);
  assert.deepEqual(await rows('leave_locks'), []);
});

test('the overlap read asks for that person, closed requests included', async () => {
  await ok('leave/log', log());
  const { query } = asked.find(({ call }) => call === LEAVES);
  assert.deepEqual(Object.fromEntries([...query].filter(([name]) => name !== 'custom_fields')), {
    page: '0', subtasks: 'false', include_closed: 'true', 'assignees[]': NOUR,
  });
  // By the first day only: a request without a last day is one day long, and a filter on the last day would hide it.
  assert.deepEqual(JSON.parse(query.get('custom_fields')), [
    { field_id: 'field-leaveStart', operator: 'RANGE', value: [dayStart('2025-12-21') - 1, dayStart('2027-02-24')] },
  ]);
});

test('a request that began exactly 366 days before is still found', async () => {
  const long = leaveTask({ from: '2025-12-21', to: '2026-12-22', status: 'approved' });
  long.custom_fields[0].value = String(dayStart('2025-12-21')); // the first moment of the range
  replies[LEAVES] = { tasks: [long], last_page: true };
  assert.deepEqual((await ok('leave/log', log())).days, ['2026-12-22']);
});

test('only live locks are answered, and a failure that is no conflict is thrown on', async () => {
  const lock = (day, at) => env.DB.prepare('INSERT INTO leave_locks (user_id, day, write_id, created_at) VALUES (?, ?, ?, ?)')
    .bind(NOUR, day, 'press-old1', at).run();
  await lock('2026-12-22', NOW - 10 * MINUTE);
  await lock('2026-12-23', NOW - 10 * MINUTE + 1);
  const wanted = { id: 'press-0001', user: NOUR, days: ['2026-12-22', '2026-12-23', '2026-12-24'], now: NOW, since: NOW - 10 * MINUTE };
  assert.deepEqual(await lockDays(env.DB, wanted), ['2026-12-23']);

  await env.DB.prepare("DELETE FROM leave_locks WHERE day = '2026-12-23'").run();
  const broken = { prepare: (sql) => env.DB.prepare(sql), batch: async () => { throw new Error('the store is away'); } };
  await assert.rejects(lockDays(broken, wanted), /the store is away/);
  assert.equal((await rows('leave_locks')).length, 1);
});

test('a log that overlaps a waiting or approved request is refused with the days', async () => {
  const cases = [
    [{ from: '2026-12-23', to: '2026-12-28', status: 'approved' }, ['2026-12-23', '2026-12-24']],
    [{ from: '2026-12-20', to: '2026-12-22', status: 'in review' }, ['2026-12-22']],
    [{ from: '2026-12-01', to: '2027-01-30', status: 'something new' }, ['2026-12-22', '2026-12-23', '2026-12-24']],
    [{ from: '2026-12-24' }, ['2026-12-24']],
    [{ from: '2026-12-23', to: '2026-12-23', users: [OMAR, NOUR] }, ['2026-12-23']],
  ];
  for (const [i, [task, days]] of cases.entries()) {
    replies[LEAVES] = { tasks: [leaveTask({ id: 'other', ...task })], last_page: true };
    assert.deepEqual(await ok('leave/log', log({ id: `press-000${i}` })), { state: 'failed', code: 'already_logged', days, at: NOW });
  }
  assert.deepEqual(changes(), []);
  assert.deepEqual(await rows('leave_locks'), []);
});

test('an overlap on the second page is found', async () => {
  let page = 0;
  replies[LEAVES] = () => {
    page += 1;
    if (page === 1) return { tasks: [leaveTask({ from: '2026-11-01', to: '2026-11-02' })], last_page: false };
    return { tasks: [leaveTask({ from: '2026-12-22', to: '2026-12-22' })], last_page: true };
  };
  assert.equal((await ok('leave/log', log())).code, 'already_logged');
});

test('requests that do not overlap do not stop a log', async () => {
  const tasks = [
    leaveTask({ from: '2027-01-20', to: '2027-01-21', status: 'approved' }), // the search goes this far for swapped dates
    leaveTask({ from: '2026-12-20', to: '2026-12-21', status: 'approved' }), leaveTask({ from: '2026-12-25', to: '2026-12-28' }),
    leaveTask({ from: '2026-12-22', to: '2026-12-24', status: 'Rejected' }),
    leaveTask({ from: '2026-12-22', to: '2026-12-24', users: [OMAR] }),
  ];
  replies[LEAVES] = { tasks, last_page: true };
  assert.equal((await ok('leave/log', log())).state, 'sent');
});

test('when any read before the log fails, nothing is created and the days are free', async () => {
  const usual = { ...replies };
  const endless = { tasks: [leaveTask({ from: '2026-11-01', to: '2026-11-02' })], last_page: false };
  const cases = [
    [LEAVES, noAnswer], [LEAVES, status(500)], [LEAVES, {}], [LEAVES, null], [LEAVES, endless],
    [FIELD, noAnswer], [FIELD, {}], [FIELD, { fields: [] }], [LIST, noAnswer], [TEAM, noAnswer],
  ];
  for (const [i, [call, reply]] of cases.entries()) {
    replies = { ...usual, [call]: reply };
    const got = await ok('leave/log', log({ id: `press-000${i}` }));
    assert.deepEqual(got, { state: 'failed', code: 'clickup_down', at: NOW }, `${call} ${i}`);
  }
  assert.deepEqual(changes(), []);
  assert.deepEqual(await rows('leave_locks'), []);
});

test('two logs at once for one person, 20 to 22 and 21 to 23: one is created', async () => {
  const answers = await Promise.all([
    ok('leave/log', log({ id: 'press-0001', from: '2026-12-20', to: '2026-12-22' })),
    ok('leave/log', log({ id: 'press-0002', from: '2026-12-21', to: '2026-12-23' })),
  ]);
  assert.equal(changes().length, 1);
  assert.deepEqual(answers.map(({ state }) => state).sort(), ['failed', 'sent']);
  const refused = answers.find(({ state }) => state === 'failed');
  assert.deepEqual([refused.code, refused.days], ['already_logged', ['2026-12-21', '2026-12-22']]);
  // The refused one leaves none of its own days behind.
  assert.equal((await rows('leave_locks')).length, 3);
});

test('two logs at once for two people are both created', async () => {
  const answers = await Promise.all([ok('leave/log', log()), ok('leave/log', log({ id: 'press-0002', user: OWNER }))]);
  assert.deepEqual(answers.map(({ state }) => state), ['sent', 'sent']);
});

test('the days of a log are held for 10 minutes only', async () => {
  await ok('leave/log', log());
  mock.timers.setTime(NOW + 10 * MINUTE - 1);
  assert.equal((await ok('leave/log', log({ id: 'press-0002' }))).code, 'already_logged');
  mock.timers.setTime(NOW + 10 * MINUTE);
  assert.equal((await ok('leave/log', log({ id: 'press-0003' }))).state, 'sent');
});

test('a log ClickUp refuses is failed and frees the days', async () => {
  for (const [i, [code, ours]] of [[401, 'key_refused'], [429, 'slow_down'], [400, 'refused']].entries()) {
    replies[CREATE] = status(code);
    assert.deepEqual(await ok('leave/log', log({ id: `press-000${i}` })), { state: 'failed', code: ours, at: NOW });
    assert.deepEqual(await rows('leave_locks'), []);
  }
});

test('a log with a lost reply looks for the request, and is never created again', async () => {
  const mine = { id: TASK, from: '2026-12-22', to: '2026-12-24', status: 'approved', created: NOW };
  const cases = [
    [[mine], 'sent'],
    [[], 'unknown'],
    [[{ ...mine, created: NOW - 10 * MINUTE - 1 }], 'unknown'],
    [[{ ...mine, to: '2026-12-23' }], 'unknown'],
    [[{ ...mine, users: [OMAR] }], 'unknown'],
    [[{ ...mine, status: 'new request' }], 'unknown'], // the person filed it, at the same moment
    [[mine, { ...mine, id: 'twin' }], 'unknown'],
    [null, 'unknown'],
  ];
  for (const [i, [found, state]] of cases.entries()) {
    for (const [j, lost] of [noAnswer, status(500), () => new Response('<html>'), {}].entries()) {
      asked = [];
      await env.DB.prepare('DELETE FROM leave_locks').run();
      replies[CREATE] = lost;
      replies[LEAVES] = () => {
        if (!calls().includes(CREATE)) return { tasks: [], last_page: true };
        return found ? { tasks: found.map(leaveTask), last_page: true } : noAnswer();
      };
      const got = await ok('leave/log', log({ id: `press-${i}-${j}-x` }));
      const expected = state === 'sent' ? { state, at: NOW, taskId: TASK, link: TASK_LINK } : { state, code: 'clickup_down', at: NOW };
      assert.deepEqual(got, expected, `${i} ${j}`);
      assert.deepEqual(changes(), [CREATE]);
      assert.equal((await rows('leave_locks')).length, 3, 'the days stay held: the request may be there');
    }
  }
});

test('a log that covers today skips every rule for that person today', async () => {
  await ok('leave/log', log({ from: '2026-12-21', to: '2026-12-22' }));
  await ok('leave/log', log({ id: 'press-0002', from: '2026-12-17', to: '2026-12-17' }));
  assert.deepEqual(await rows('skips'), []);
  await ok('leave/log', log({ id: 'press-0003', from: '2026-12-20', to: '2026-12-20' }));
  assert.deepEqual(await rows('skips'), [{ user_id: NOUR, day: '2026-12-20', rule: '' }]);
});

test('a log for today that may have been created skips the rules too', async () => {
  replies[CREATE] = noAnswer;
  assert.equal((await ok('leave/log', log({ from: '2026-12-20', to: '2026-12-20' }))).state, 'unknown');
  assert.equal((await rows('skips')).length, 1);
});

test('a member without a name in ClickUp gets no request', async () => {
  replies[TEAM] = { teams: [{ id: CONFIG.team, members: [{ user: { id: Number(NOUR), username: null } }] }] };
  assert.equal((await ok('leave/log', log())).code, 'refused');
  assert.deepEqual(changes(), []);
});

test('a failed log for today skips nothing', async () => {
  replies[CREATE] = status(400);
  await ok('leave/log', log({ from: '2026-12-20', to: '2026-12-20' }));
  assert.deepEqual(await rows('skips'), []);
});

test('the supervisor refused when creating is set by a second call', async () => {
  replies[CREATE] = () => (asked.at(-1).body.custom_fields.length === 4 ? status(400)() : leaveTask({ status: 'approved', supervisor: null }));
  assert.deepEqual(await ok('leave/log', log()), { state: 'sent', at: NOW, taskId: TASK, link: TASK_LINK });
  assert.deepEqual(changes(), [CREATE, CREATE, SUPERVISE]);
  assert.deepEqual(bodyOf(SUPERVISE), { value: { add: [Number(OWNER)] } });
});

test('a refused creation that left a request behind is not created again', async () => {
  replies[CREATE] = status(400);
  replies[LEAVES] = () => ({
    tasks: calls().includes(CREATE) ? [leaveTask({ from: '2026-12-22', to: '2026-12-24', status: 'approved', created: NOW, supervisor: null })] : [],
    last_page: true,
  });
  assert.equal((await ok('leave/log', log())).state, 'sent');
  assert.deepEqual(changes(), [CREATE, SUPERVISE]);
});

test('the supervisor dropped without a word is set by a second call; if that fails, the leave stands and says so', async () => {
  replies[CREATE] = leaveTask({ status: 'approved', supervisor: null });
  assert.deepEqual(await ok('leave/log', log()), { state: 'sent', at: NOW, taskId: TASK, link: TASK_LINK });
  assert.deepEqual(changes(), [CREATE, SUPERVISE]);
  replies[SUPERVISE] = status(400);
  const second = log({ id: 'press-0002', from: '2026-12-28', to: '2026-12-28' });
  const expected = { state: 'sent', code: 'no_supervisor', at: NOW, taskId: TASK, link: TASK_LINK };
  assert.deepEqual(await ok('leave/log', second), expected);
  assert.deepEqual(await ok('leave/log', second), expected);
});

test('refused with the supervisor, created without, and the supervisor fails too: the leave stands and says so', async () => {
  replies[CREATE] = () => (asked.at(-1).body.custom_fields.length === 4 ? status(400)() : leaveTask({ status: 'approved', supervisor: null }));
  replies[SUPERVISE] = status(400);
  assert.deepEqual(await ok('leave/log', log()), { state: 'sent', code: 'no_supervisor', at: NOW, taskId: TASK, link: TASK_LINK });
  assert.deepEqual(changes(), [CREATE, CREATE, SUPERVISE]);
  const [row] = await rows('writes');
  assert.deepEqual([row.state, row.error, row.task_id], ['sent', 'no_supervisor', TASK]);
});

test('after a refused creation, a lookup that fails or is not clear is unknown: no second create, the days stay held', async () => {
  const mine = { from: '2026-12-20', to: '2026-12-21', status: 'approved', created: NOW };
  const lookups = [
    status(429), status(401), status(404), status(500), noAnswer, {},
    { tasks: [leaveTask(mine), leaveTask({ ...mine, id: 'twin' })], last_page: true },
    { tasks: [leaveTask({ ...mine, id: '../x' })], last_page: true },
  ];
  replies[CREATE] = status(400);
  for (const [i, lookup] of lookups.entries()) {
    asked = [];
    for (const table of ['leave_locks', 'skips']) await env.DB.prepare(`DELETE FROM ${table}`).run();
    replies[LEAVES] = () => {
      if (!calls().includes(CREATE)) return { tasks: [], last_page: true };
      return typeof lookup === 'function' ? lookup() : lookup;
    };
    const got = await ok('leave/log', log({ id: `press-000${i}`, from: '2026-12-20', to: '2026-12-21' }));
    assert.deepEqual(got, { state: 'unknown', code: 'clickup_down', at: NOW }, `${i}`);
    assert.deepEqual(changes(), [CREATE], `${i}`);
    assert.equal((await rows('leave_locks')).length, 2, `${i}`);
    assert.deepEqual(await rows('skips'), [{ user_id: NOUR, day: '2026-12-20', rule: '' }], `${i}`);
  }
});

test('answers that are not read are cancelled, and a cancel that fails or never ends changes nothing', async () => {
  replies[CREATE] = leaveTask({ status: 'approved', supervisor: null });
  const cases = [['message', message, SAY], ['leave/answer', answer, PUT_TASK], ['leave/log', log, SUPERVISE]];
  const cancels = [() => {}, () => { throw new Error('cannot'); }, () => new Promise(() => {})];
  for (const [i, [route, body, call]] of cases.entries()) {
    for (const [j, cancel] of cancels.entries()) {
      await env.DB.prepare('DELETE FROM leave_locks').run();
      let cancelled = 0;
      replies[call] = () => new Response(new ReadableStream({ cancel() { cancelled += 1; return cancel(); } }));
      const got = await ok(route, body({ id: `press-c${i}${j}00` }));
      assert.deepEqual([got.state, got.code, cancelled], ['sent', undefined, 1], `${route} ${j}`);
    }
  }
});

// Dismissing a day
test('a past day of a monitored person is dismissed, twice is fine, ClickUp is not asked', async () => {
  for (const day of ['2026-12-17', '2026-12-17', '2026-12-19', '2026-11-29']) {
    assert.deepEqual(await ok('day/dismiss', { user: NOUR, day }), { ok: true });
  }
  assert.deepEqual((await rows('dismissed_days')).map(({ day }) => day).sort(), ['2026-11-29', '2026-12-17', '2026-12-19']);
  assert.deepEqual(asked, []);
});

test('another day, or another person, is not dismissed', async () => {
  const days = ['2026-12-20', '2026-12-21', '2026-11-28', '2026-02-30', '', undefined, 5, ['2026-12-17']];
  await assertBad('day/dismiss', [...days.map((day) => ({ user: NOUR, day })), { day: '2026-12-17' }, { user: 'me', day: '2026-12-17' }, 'null', '{']);
  assert.equal((await post('day/dismiss', { user: OMAR, day: '2026-12-17' })).status, 403);
  assert.deepEqual(await rows('dismissed_days'), []);
  assert.deepEqual(asked, []);
});
