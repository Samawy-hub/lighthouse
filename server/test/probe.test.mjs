import { test, beforeEach, afterEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import {
  COMMANDS, GAP_MS, createLeaveRequest, makeAsk, makeSend, messageRequest, ownChatRequest, readPrivateConfig,
  resultLine, statusRequest, Stop, supervisorRequest,
} from '../scripts/probe.mjs';
import { checkRead, sendRead } from '../src/read.js';

const KEY = 'pk_test_invented';
const NAME = 'Nour Invented';
const EMAIL = 'nour@example.com';
const REPO = resolve(import.meta.dirname, '../..');
const V2 = 'https://api.clickup.com/api/v2';
const CHAT = 'https://api.clickup.com/api/v3/workspaces/100/chat/channels';
const FIELDS = ['action', 'project', 'bookTitle', 'leaveStart', 'leaveEnd', 'homeDate', 'leaveType', 'supervisor'];
const CONFIG = {
  team: '100',
  owner: '1',
  people: ['1', '2', '3'],
  fields: Object.fromEntries(FIELDS.map((name) => [name, `field-${name}`])),
  lists: [
    { key: 'covers', id: '201', name: 'Covers', kind: 'services', waiting: [] },
    { key: 'leave', id: '301', name: 'Leave', kind: 'leave', waiting: [] },
  ],
};
const START = Date.UTC(2035, 0, 9, 2); // 04:00 in Cairo
const END = Date.UTC(2035, 0, 10, 2);
const DAY = 86_400_000;

const realFetch = globalThis.fetch;
let sent;
let said;
let asked;
beforeEach(() => { sent = []; said = []; asked = []; });
afterEach(() => { globalThis.fetch = realFetch; mock.timers.reset(); });

const writes = () => sent.filter(({ method }) => method !== 'GET');
const printed = () => said.join('\n');

/** `answer(call)` gives an object to send as JSON, a Response, or throws like a lost connection. */
function stubFetch(answer) {
  globalThis.fetch = async (address, init) => {
    const call = { url: new URL(address), method: init.method, body: init.body && JSON.parse(init.body), init };
    sent.push(call);
    const result = await answer(call);
    return result instanceof Response ? result : new Response(JSON.stringify(result));
  };
}

/** Runs one command with the given typed answers. A question with no answer left is an error. */
async function run(name, answers, answer) {
  stubFetch(answer);
  const ask = async (question, options = {}) => {
    asked.push({ question, ...options });
    assert.ok(answers.length, 'one question too many');
    return answers.shift();
  };
  const say = (line) => said.push(line);
  await COMMANDS[name]({ config: CONFIG, ask, say, send: makeSend(KEY, async () => {}) });
}

const failure = (status, body = {}) => new Response(JSON.stringify(body), { status });

// The requests

test('opening the own chat names nobody', () => {
  assert.deepEqual(ownChatRequest(CONFIG), { method: 'POST', url: `${CHAT}/direct_message`, body: {} });
});

test('the message is fixed plain text to the channel ClickUp returned', () => {
  const { method, url, body } = messageRequest(CONFIG, 'abc-1');
  assert.equal(method, 'POST');
  assert.equal(url, `${CHAT}/abc-1/messages`);
  assert.deepEqual(body, { type: 'message', content_format: 'text/plain', content: 'رسالة تجربة من Lighthouse. مش محتاجة رد.' });
});

test('the leave request is for the owner only, far ahead, with every field', () => {
  const fields = [
    { id: 'field-leaveStart', value: START },
    { id: 'field-leaveEnd', value: END },
    { id: 'field-leaveType', value: 'opt-o' },
  ];
  const supervisor = { id: 'field-supervisor', value: { add: [1] } };
  const base = { name: 'Lighthouse test', assignees: [1], status: 'approved' };
  assert.deepEqual(createLeaveRequest(CONFIG, { status: 'approved', typeId: 'opt-o' }), {
    method: 'POST', url: `${V2}/list/301/task`, body: { ...base, custom_fields: [...fields, supervisor] },
  });
  assert.deepEqual(createLeaveRequest(CONFIG, { status: 'approved', typeId: 'opt-o', withSupervisor: false }), {
    method: 'POST', url: `${V2}/list/301/task`, body: { ...base, custom_fields: fields },
  });
});

test('the supervisor and the status are set on the one task given', () => {
  assert.deepEqual(supervisorRequest(CONFIG, 't9'), {
    method: 'POST', url: `${V2}/task/t9/field/field-supervisor`, body: { value: { add: [1] } },
  });
  assert.deepEqual(statusRequest('t9', 'rejected'), { method: 'PUT', url: `${V2}/task/t9`, body: { status: 'rejected' } });
});

// Sending

test('a request carries the key and a time limit, and starts are spaced under 60 a minute', async () => {
  const pauses = [];
  stubFetch(() => ({ ok: 1 }));
  const send = makeSend(KEY, async (ms) => { pauses.push(ms); });
  await send({ method: 'GET', url: `${V2}/list/301` });
  await send({ method: 'GET', url: `${V2}/list/301` });
  await send({ method: 'GET', url: `${V2}/list/301` });
  assert.ok(60_000 / GAP_MS < 60);
  assert.ok(pauses[1] > GAP_MS - 1000 && pauses[1] <= GAP_MS);
  assert.ok(pauses[2] > pauses[1], 'the waits add up when requests are quick');
  assert.equal(sent[0].init.headers.Authorization, KEY);
  assert.equal(sent[0].init.redirect, 'manual');
  assert.ok(sent[0].init.signal instanceof AbortSignal);
});

test('a lost connection is an answer without a status, and is not tried again', async () => {
  stubFetch(() => { throw new Error(`${KEY} ${EMAIL}`); });
  const answer = await makeSend(KEY, async () => {})({ method: 'GET', url: `${V2}/list/301` });
  assert.equal(answer.status, null);
  assert.equal(sent.length, 1);
  assert.ok(!JSON.stringify(answer).includes(KEY));
});

// What is printed

test('a printed line holds nothing from a hostile answer', () => {
  for (const hostile of [KEY, NAME, EMAIL, 'NOUR', 'pk_1', { a: KEY }, [EMAIL], `OAUTH_019 ${EMAIL}`, `${NAME}\nOAUTH_019`]) {
    const line = resultLine('leave', { status: 400, ok: false, data: { ECODE: hostile, err: `${KEY} ${EMAIL}`, message: NAME } });
    assert.equal(line, 'leave: 400');
  }
  assert.equal(resultLine('leave', { status: 401, ok: false, data: { ECODE: 'OAUTH_019' } }), 'leave: 401 OAUTH_019');
  assert.match(resultLine('leave', { status: null, ok: false, data: null }), /^leave: /);
});

test('no command prints names, emails, IDs or the key from hostile answers', async () => {
  const hostile = {
    id: 'secretid7', name: NAME, email: EMAIL, type: 'DM', err: KEY, ECODE: EMAIL, last_page: true,
    status: { status: NAME }, statuses: [{ status: 'approved' }, { status: 'rejected' }],
    list: { id: '201' }, assignees: [{ id: 1, username: NAME, email: EMAIL }], date_updated: NAME,
    fields: [
      { id: 'field-leaveType', type: 'drop_down', type_config: { options: [{ id: 'opt-o', name: NAME }] } },
      { id: 'field-supervisor', type: 'users' },
    ],
    custom_fields: [{ id: 'field-leaveStart', value: EMAIL }, { id: 'field-leaveEnd', value: KEY }],
    tasks: [{ id: 'secretid7', name: NAME, assignees: [{ id: 1, email: EMAIL }], custom_fields: [] }],
    data: [{ id: 'secretid7', name: NAME, type: 'DM', user: { id: 1, username: NAME, email: EMAIL } }],
  };
  const headers = { 'x-ratelimit-limit': `${KEY} ${EMAIL}` };
  for (const status of [200, 400, 500]) {
    for (const name of Object.keys(COMMANDS)) {
      const answers = ['yes', 'secretid7', '', '', '', ''];
      await run(name, answers, () => new Response(JSON.stringify(hostile), { status, headers }))
        .catch((error) => { assert.ok(error instanceof Stop, `${name}: ${error.stack}`); said.push(error.message); });
    }
  }
  for (const secret of [KEY, NAME, 'Nour', EMAIL, 'secretid7', 'field-', '201', '301', 'Covers']) {
    assert.ok(!printed().includes(secret), secret);
  }
});

// No typed yes, no write

test('anything but a typed yes sends no write', async () => {
  for (const name of ['chat', 'leave', 'action']) {
    for (const reply of ['no', '', 'y', 'نعم']) {
      sent = [];
      await run(name, [reply], leaveServer());
      assert.deepEqual(writes(), [], `${name}: "${reply}"`);
    }
  }
});

test('the commands that only read ask nothing and send only GET', async () => {
  for (const name of ['limits', 'overlap', 'rules']) {
    await run(name, [], () => ({ data: [], tasks: [], last_page: true })).catch((error) => assert.ok(error instanceof Stop));
  }
  assert.ok(sent.length > 0);
  assert.deepEqual(writes(), []);
});

// limits

const NOW = Date.parse('2026-12-20T10:00:00Z'); // noon in Cairo
const YESTERDAY = Date.parse('2026-12-18T22:00Z'); // its first moment in Cairo
const line = (start) => {
  const found = said.filter((one) => one.startsWith(start));
  assert.equal(found.length, 1, `${start}\n${printed()}`);
  return found[0].slice(start.length);
};
const isCurrent = (url) => url.pathname.endsWith('/time_entries/current');

/** A running timer as ClickUp gives it. */
const timer = (user, id = `entry-${user}`, more = {}) => ({
  id, user: { id: Number(user), username: NAME, email: EMAIL }, duration: -NOW, start: String(NOW - 60_000), task: { id: 'secrettask', name: NAME }, ...more,
});

/**
 * Runs `limits` a second per request. `now` gives the running timers by person, as first read; `later` when read again.
 * `ranged` and `openEnded` are what the two time_entries requests give: entries, or a Response.
 */
async function runLimits({ now, later = now, ranged = Object.values(now), openEnded = ranged, headers = () => ({}) }) {
  sent = []; said = [];
  mock.timers.reset();
  mock.timers.enable({ apis: ['Date'], now: NOW });
  const reads = {};
  await run('limits', [], ({ url }) => {
    mock.timers.tick(1000);
    const people = url.searchParams.get('assignee').split(',');
    let data;
    if (!isCurrent(url)) data = url.searchParams.has('end_date') ? ranged : openEnded;
    else if (people.length > 1) data = Object.values(now);
    else {
      reads[people[0]] = (reads[people[0]] ?? 0) + 1;
      data = (reads[people[0]] === 1 ? now : later)[people[0]] ?? null;
    }
    return data instanceof Response ? data : new Response(JSON.stringify({ data }), { headers: headers(sent.length) });
  });
  assert.deepEqual(writes(), []);
  for (const secret of [KEY, 'Nour', EMAIL, 'entry-', 'secrettask']) assert.ok(!printed().includes(secret), secret);
}
const RANGED = 'time_entries بتاريخ نهاية، ';
const OPEN_ENDED = 'time_entries من غير تاريخ نهاية، ';
const two = () => ({ 1: timer('1'), 2: timer('2') });

test('limits: tells whether timers come for several people in one request', async () => {
  const server = (together) => ({ url }) => {
    const people = url.searchParams.get('assignee').split(',');
    const ids = people.length > 1 ? together : people.filter((id) => id !== '3');
    return new Response(JSON.stringify({ data: ids.map((id) => timer(id)) }), { headers: { 'x-ratelimit-limit': '100' } });
  };
  await run('limits', [], server(['1', '2']));
  assert.match(printed(), /100/);
  assert.equal(line('طلب واحد يكفي الكل'), ': نعم');
  said = [];
  await run('limits', [], server(['1']));
  assert.equal(line('طلب واحد يكفي الكل'), ': لا');
  await runLimits({ now: { 1: timer('1') } });
  assert.match(line('طلب واحد يكفي الكل'), /مش معروف/);
});

test('limits: every running timer in one time_entries request is enough', async () => {
  await runLimits({ now: two() });
  for (const label of [RANGED, OPEN_ENDED]) {
    assert.equal(line(`${label}رجع شغال`), ': 2 من 2');
    assert.equal(line(`${label}طلب واحد يكفي`), ': نعم');
  }
  assert.equal(sent.length, 6, 'nobody is read again');
  const [ranged, openEnded] = sent.slice(-2).map(({ url }) => Object.fromEntries(url.searchParams));
  const wanted = { assignee: '1,2,3', start_date: String(YESTERDAY), include_location_names: 'true' };
  assert.deepEqual(ranged, { ...wanted, end_date: String(YESTERDAY + 2 * DAY - 1) });
  assert.deepEqual(openEnded, wanted);
  assert.match(line('حجم الرد بتاريخ نهاية'), /^: \d+\.\d كيلوبايت$/);
});

test('limits: a timer counts only as the same entry, of the same person, still running', async () => {
  const wrong = [[], [timer('2', 'entry-other')], [timer('3', 'entry-2')], [timer('2', 'entry-2', { duration: 60_000 })]];
  for (const others of wrong) {
    await runLimits({ now: two(), ranged: [timer('1'), ...others], openEnded: Object.values(two()) });
    assert.equal(line(`${RANGED}رجع شغال`), ': 1 من 2');
    assert.equal(line(`${RANGED}طلب واحد يكفي`), ': لا');
    assert.equal(line(`${OPEN_ENDED}طلب واحد يكفي`), ': نعم');
    assert.equal(sent.length, 7, 'only the missing one is read again');
  }
  await runLimits({ now: two(), ranged: [] });
  assert.equal(line(`${RANGED}رجع شغال`), ': 0 من 2');
  assert.equal(line(`${OPEN_ENDED}طلب واحد يكفي`), ': لا');
});

test('limits: a timer that changed in between is left out of the comparison', async () => {
  const now = { ...two(), 3: timer('3') };
  for (const changed of [timer('3', 'entry-new'), null]) {
    await runLimits({ now, later: { ...now, 3: changed }, ranged: Object.values(two()) });
    assert.equal(line('تايمرات اتغيرت أو ما اتأكدناش منها، فسبناها بره المقارنة'), ': 1');
    assert.equal(line(`${RANGED}رجع شغال`), ': 2 من 2');
    assert.equal(line(`${RANGED}طلب واحد يكفي`), ': نعم');
  }
  await runLimits({ now: two(), later: { 1: timer('1') }, ranged: [timer('1')] });
  assert.match(line(`${RANGED}طلب واحد يكفي`), /مش معروف.*تايمرين/, 'one is left');
});

test('limits: a failed time_entries request is not an answer', async () => {
  await runLimits({ now: two(), ranged: failure(500), openEnded: Object.values(two()) });
  assert.match(line(`${RANGED}طلب واحد يكفي`), /مش معروف/);
  assert.equal(line(`${OPEN_ENDED}طلب واحد يكفي`), ': نعم');
  assert.equal(sent.length, 6);
});

test('limits: says how many timers have no task, and how many started before today', async () => {
  const midnight = YESTERDAY + DAY;
  await runLimits({ now: {
    1: timer('1', 'entry-1', { task: undefined, start: String(midnight - 1) }),
    2: timer('2', 'entry-2', { task: '0', start: String(midnight) }),
    3: timer('3'),
  } });
  assert.equal(line('منها من غير مهمة'), ': 2');
  assert.equal(line('منها بدأت قبل النهارده'), ': 1');
});

test('limits: tells a reset that stays from one that moves, and says when headers are absent', async () => {
  const reset = 'x-ratelimit-reset اتحرك بين أول وآخر طلب';
  const seconds = NOW / 1000;
  const withReset = (resetAt) => (count) => ({ 'x-ratelimit-remaining': String(100 - count), 'x-ratelimit-reset': String(resetAt(count)) });
  await runLimits({ now: two(), headers: withReset(() => seconds + 60) });
  assert.equal(line('x-ratelimit-remaining موجود'), ': نعم');
  assert.equal(line('x-ratelimit-reset موجود'), ': نعم');
  assert.equal(line(reset), ': لا، 0 ثانية في مدة 5 ثانية');
  await runLimits({ now: two(), headers: withReset((count) => seconds + 60 + count) });
  assert.equal(line(reset), ': نعم، 5 ثانية في مدة 5 ثانية');
  for (const headers of [() => ({}), () => ({ 'x-ratelimit-remaining': EMAIL, 'x-ratelimit-reset': `${KEY} 5` })]) {
    await runLimits({ now: two(), headers });
    assert.equal(line('حد الطلبات في الدقيقة (x-ratelimit-limit)'), ': مش موجود');
    assert.equal(line('x-ratelimit-remaining موجود'), ': لا');
    assert.equal(line('x-ratelimit-reset موجود'), ': لا');
    assert.equal(line(reset), ': مش معروف');
  }
});

// fresh

const STEPS = ['تشغيل التايمر', 'نقل التايمر', 'وقف التايمر', 'تغيير الحالة', 'تغيير Current Action', 'إضافة تعليق'];
const [STARTED, SWITCHED, STOPPED, STATUS, ACTION, COMMENT] = STEPS;
const HOUR = 3_600_000;

/**
 * Runs `fresh` against an invented ClickUp whose clock is an hour ahead of this computer's. `steps` gives by name what the
 * owner does after pressing Enter: 's', nothing, or { task, lag, moves, entry, ends }. The change is made 2 seconds after
 * the key; `task` appears `lag` ms later unless that is Infinity; `entry` is the timer then running, or null.
 * `answer(call)` may answer in place of the server.
 */
async function runFresh(steps, { pasted = ['secreta', 'secretb'], answer = () => null, task = {}, date = true } = {}) {
  sent = []; said = []; asked = [];
  mock.timers.reset();
  mock.timers.enable({ apis: ['Date'], now: NOW });
  const starts = [];
  const old = NOW - DAY;
  const tasks = new Map(['secreta', 'secretb', 'secretother'].map((id) => [id, { updated: old, seenFrom: 0 }]));
  let running = null;
  const ended = [];
  const clock = () => Date.now() + HOUR;
  const due = []; // changes on their way
  const settle = () => {
    for (const one of due.splice(0)) {
      if (one.at > clock()) due.push(one);
      else one.make();
    }
  };
  const taskJson = (id) => ({ id, name: NAME, list: { id: '201', name: NAME }, date_updated: String(tasks.get(id).updated), ...task });

  stubFetch((call) => {
    mock.timers.tick(200);
    starts.push(Date.now());
    settle();
    const { url } = call;
    const headers = date ? { date: new Date(clock()).toUTCString() } : {};
    const reply = (body) => new Response(JSON.stringify(body), { headers });
    const other = answer(call);
    if (other) return other;
    const path = url.pathname.replace('/api/v2', '');
    if (path === '/team/100/task') {
      const since = Number(url.searchParams.get('date_updated_gt'));
      return reply({ tasks: [...tasks].filter(([, { updated, seenFrom }]) => updated > since && clock() >= seenFrom).map(([id]) => taskJson(id)) });
    }
    if (isCurrent(url)) return reply({ data: running && timer('1', running) });
    if (path === '/team/100/time_entries') return reply({ data: ended.map((id) => timer('1', id, { duration: 60_000 })) });
    return reply(taskJson(path.split('/').at(-1)));
  });

  const typed = [...pasted];
  const ask = async (question, options = {}) => {
    asked.push({ question, ...options });
    if (typed.length) return typed.shift();
    const step = steps[STEPS.find((name) => question.startsWith(name))];
    mock.timers.tick(5000);
    if (step === 's') return 's';
    if (step) {
      const at = clock() + 2000;
      due.push({ at, make() {
        if (step.task) tasks.set(step.task, { updated: at, seenFrom: at + (step.lag ?? 0) });
        if (step.entry !== undefined) {
          if (running && step.lists !== false) ended.push(running);
          running = step.entry;
        }
      } });
    }
    return '';
  };
  try {
    await COMMANDS.fresh({
      config: CONFIG, ask, say: (one) => said.push(one), send: makeSend(KEY, async (ms) => { mock.timers.tick(ms); }),
    });
  } finally {
    assert.deepEqual(writes(), []);
    for (let i = 1; i < starts.length; i += 1) assert.ok(starts[i] - starts[i - 1] >= GAP_MS, 'the pace is kept');
    for (const secret of [KEY, 'Nour', EMAIL, 'secret', '201', 'entry-']) assert.ok(!printed().includes(secret), secret);
  }
}
const SKIP = Object.fromEntries(STEPS.map((name) => [name, 's']));
const APPEARED = '، ظهر مع اللي اتغير';
const MOVED = '، date_updated اتحرك في المهمة نفسها';
const LISTED = '، الوقت اللي خلص كان في time_entries أول ما التايمر اتغير';
const secondsIn = (text) => Number(/حوالي (\d+) ثانية/.exec(text)[1]);
const polls = () => sent.filter(({ url }) => url.pathname === '/api/v2/team/100/task');

test('fresh: asks exactly as the changes source does', async () => {
  await runFresh({ ...SKIP, [STATUS]: { task: 'secreta' } });
  const asProbe = polls()[0].url;
  const since = asProbe.searchParams.get('date_updated_gt');
  const env = { CLICKUP_API_KEY: KEY, CLICKUP_CONFIG: JSON.stringify(CONFIG) };
  sent = [];
  stubFetch(() => ({ tasks: [] }));
  await sendRead(env, checkRead(env, Number(since), 'changes', new URLSearchParams({ since, page: '0' })));
  const sorted = (url) => [url.origin + url.pathname, ...[...url.searchParams].map(String).sort()];
  assert.deepEqual(sorted(asProbe), sorted(sent[0].url));
});

test('fresh: each change appears, with its delay by the clock of ClickUp', async () => {
  await runFresh({
    [STARTED]: { task: 'secreta', entry: 'entry-1' },
    [SWITCHED]: { task: 'secretb', entry: 'entry-2' },
    [STOPPED]: { task: 'secretb', entry: null, lists: false },
    [STATUS]: { task: 'secreta', lag: 20_000 },
    [ACTION]: { task: 'secreta' },
    [COMMENT]: { task: 'secreta' },
  });
  for (const name of STEPS) assert.match(line(name + APPEARED), /^: نعم/);
  assert.ok(secondsIn(line(ACTION + APPEARED)) <= 2);
  const slow = secondsIn(line(STATUS + APPEARED));
  assert.ok(slow >= 19 && slow <= 22, String(slow));
  assert.equal(line(SWITCHED + LISTED), ': نعم');
  assert.equal(line(STOPPED + LISTED), ': لا');
  assert.match(said.at(-1), new RegExp(`^الخلاصة: أطول تأخير: حوالي ${slow} ثانية`));
  assert.ok(said.at(-1).includes(`اتحرك مع: ${STEPS.join('، ')}. وما اتحركش مع: مفيش`));
  assert.ok(said.some((one) => one.includes('رجع الحالة')));
  assert.deepEqual(asked.slice(0, 2).map(({ hidden }) => hidden), [true, true]);
});

test('fresh: gives up after 45 seconds, and tells a late change from one that moved nothing', async () => {
  await runFresh({ ...SKIP, [STATUS]: { task: 'secreta', lag: Infinity }, [COMMENT]: {} });
  for (const name of [STATUS, COMMENT]) assert.equal(line(name + APPEARED), ': لا، في 45 ثانية');
  assert.equal(line(STATUS + MOVED), ': نعم');
  assert.equal(line(COMMENT + MOVED), ': لا');
  assert.ok(polls().length <= 2 * Math.ceil(45_000 / GAP_MS));
  assert.match(said.at(-1), /أطول تأخير: مش معروف/);
  assert.ok(said.at(-1).includes(`وما اتحركش مع: ${COMMENT}`));
  assert.ok(said.at(-1).includes(`واتحرك بس ما ظهرش في 45 ثانية: ${STATUS}`));
});

test("fresh: somebody else's change is not taken for the owner's", async () => {
  await runFresh({ ...SKIP, [STATUS]: { task: 'secretother' } });
  assert.equal(line(STATUS + APPEARED), ': لا، في 45 ثانية');
  assert.equal(line(STATUS + MOVED), ': لا');
});

test('fresh: a skipped step asks for no changes, and nothing has to be put back', async () => {
  await runFresh(SKIP);
  assert.equal(polls().length, 0);
  assert.equal(said.filter((one) => one.endsWith(': اتعدت')).length, STEPS.length);
  assert.ok(!said.some((one) => one.includes('رجع الحالة')));
});

test('fresh: with one task there is no switch, and without a running timer the entry is not known', async () => {
  await runFresh({ ...SKIP, [STOPPED]: { task: 'secreta' } }, { pasted: ['secreta', ''] });
  assert.ok(!asked.some(({ question }) => question.startsWith(SWITCHED)));
  assert.match(line(STOPPED + APPEARED), /^: نعم/);
  assert.match(line(STOPPED + LISTED), /مش معروف/);
});

test('fresh: a timer that never changed is said so', async () => {
  await runFresh({ ...SKIP, [STARTED]: { task: 'secreta', entry: 'entry-1' }, [STOPPED]: { task: 'secreta' } });
  assert.match(line(STOPPED + APPEARED), /^: نعم/);
  assert.match(line(STOPPED + LISTED), /مش معروف، التايمر ما اتغيرش/);
});

test('fresh: failed requests are not a "no"', async () => {
  let reads = 0;
  const answer = ({ url }) => {
    if (url.pathname === '/api/v2/team/100/task') return failure(429, { err: EMAIL });
    reads += 1;
    return reads > 4 ? failure(500) : null; // the two tasks and the two timer reads come first
  };
  await runFresh({ ...SKIP, [STATUS]: { task: 'secreta' } }, { answer });
  assert.match(line(STATUS + APPEARED), /مش معروف/);
  assert.equal(line(STATUS + MOVED), ': مش معروف');
  assert.ok(said.at(-1).includes(`ومش معروف مع: ${STATUS}`));
});

test('fresh: takes a link, and a custom ID with the workspace it belongs to', async () => {
  await runFresh(SKIP, { pasted: ['https://app.clickup.com/t/secreta?comment=5', ''] });
  assert.equal(sent[0].url.href, `${V2}/task/secreta`);
  await runFresh(SKIP, { pasted: ['https://app.clickup.com/t/100/ABC-7', ''], answer: ({ url }) => (
    url.pathname.endsWith('/ABC-7') ? new Response(JSON.stringify({ id: 'secreta', list: { id: '201' }, date_updated: '5000' }), { headers: { date: new Date().toUTCString() } }) : null
  ) });
  assert.equal(sent[0].url.href, `${V2}/task/ABC-7?custom_task_ids=true&team_id=100`);
});

test('fresh: stops before the steps when the task or the clock cannot be used', async () => {
  const cases = [
    [{ pasted: ['not a link'] }, /رابط/],
    [{ pasted: [''] }, /رابط/],
    [{ pasted: ['secreta', 'secreta'] }, /نفس المهمة/],
    [{ pasted: ['secreta'], task: { list: { id: '999' } } }, /القوايم/],
    [{ pasted: ['secreta'], task: { parent: 'secretb' } }, /فرعية/],
    [{ pasted: ['secreta', ''], date: false }, /الوقت/],
    [{ pasted: ['secreta'], answer: () => failure(404, { err: NAME }) }, /404/],
  ];
  for (const [options, message] of cases) {
    await assert.rejects(runFresh(SKIP, options), (error) => error instanceof Stop && message.test(error.message));
    assert.equal(polls().length, 0);
  }
});

test('fresh: stopping in the middle still asks to put the status back', async () => {
  const steps = { ...SKIP, [STATUS]: { task: 'secreta' } };
  Object.defineProperty(steps, ACTION, { get() { throw new Stop('stopped'); } });
  await assert.rejects(runFresh(steps), Stop);
  assert.match(said.at(-1), /رجع الحالة/);
});

// chat

test('chat: one yes, then the own chat, then one message', async () => {
  await run('chat', ['yes'], ({ url }) => (url.pathname.endsWith('/direct_message') ? { data: { id: 'c1', type: 'DM' } } : { data: [] }));
  assert.deepEqual(writes().map(({ url }) => url.href), [`${CHAT}/direct_message`, `${CHAT}/c1/messages`]);
});

test('chat: a lost answer is never repeated, and a channel that is not private gets nothing', async () => {
  const lostAt = (end) => ({ method, url }) => {
    if (method === 'POST' && url.pathname.endsWith(end)) throw new Error('lost');
    return { data: { id: 'c1', type: 'DM' } };
  };
  await assert.rejects(run('chat', ['yes'], lostAt('/messages')), Stop);
  assert.equal(writes().length, 2);
  sent = [];
  await assert.rejects(run('chat', ['yes'], lostAt('/direct_message')), Stop);
  assert.equal(writes().length, 1);
  sent = [];
  await assert.rejects(run('chat', ['yes'], () => ({ data: { id: 'c1', type: 'CHANNEL' } })), Stop);
  assert.equal(writes().length, 1);
});

test('chat: a channel the server would refuse gets no message, and the difference is said', async () => {
  const good = { id: 'c1', type: 'DM' };
  const wrong = {
    'not inside data': good,
    'no ID': { data: { type: 'DM' } },
    'someone else in it': { data: { ...good, members: [{ id: 1 }, { id: 2 }] } },
    'only someone else in it': { data: { ...good, members: [{ user: { id: 2 } }] } },
    'members in another shape': { data: { ...good, members: { 1: true } } },
  };
  for (const [name, answer] of Object.entries(wrong)) {
    sent = [];
    await assert.rejects(run('chat', ['yes'], () => answer), (error) => error instanceof Stop && /شكل/.test(error.message)
      && /مفيش رسالة اتبعتت/.test(error.message), name);
    assert.equal(writes().length, 1, name);
  }
  sent = [];
  await run('chat', ['yes'], () => ({ data: { ...good, members: [{ id: 1 }] } }));
  assert.equal(writes().length, 2);
});

// leave

/** An invented leave list holding at most one task. `create(body, count)` may answer in place of creating. */
function leaveServer({ create = () => null, keepSupervisor = true, readTask = () => null } = {}) {
  let task = null;
  let count = 0;
  const value = (body, id) => body.custom_fields.find((field) => field.id === id)?.value;
  return ({ method, url, body }) => {
    const path = url.pathname.replace('/api/v2', '');
    if (path === '/list/301/field') {
      return { fields: [
        { id: 'field-leaveType', type: 'drop_down', type_config: { options: [{ id: 'opt-s', name: 'Sick' }, { id: 'opt-o', name: 'Other' }] } },
      ] };
    }
    if (path === '/list/301') return { statuses: [{ status: 'new request' }, { status: 'Approved' }, { status: 'Rejected' }] };
    if (method === 'POST' && path === '/list/301/task') {
      count += 1;
      const other = create(body, count);
      if (other) return other;
      const supervisor = keepSupervisor && value(body, 'field-supervisor') ? [{ id: 1 }] : undefined;
      task = {
        id: 't9', status: { status: body.status }, assignees: body.assignees.map((id) => ({ id })),
        custom_fields: [
          { id: 'field-leaveStart', value: String(value(body, 'field-leaveStart')) },
          { id: 'field-leaveEnd', value: String(value(body, 'field-leaveEnd')) },
          { id: 'field-leaveType', value: 1, type_config: { options: [{ id: 'opt-s', orderindex: 0 }, { id: 'opt-o', orderindex: 1 }] } },
          { id: 'field-supervisor', value: supervisor },
        ],
      };
      return { id: 't9' };
    }
    if (method === 'POST' && path === '/task/t9/field/field-supervisor') {
      task.custom_fields[3].value = [{ id: 1 }];
      return {};
    }
    if (method === 'PUT' && path === '/task/t9') {
      task.status.status = body.status;
      return {};
    }
    if (path === '/task/t9') return readTask() ?? task;
    return { data: [] };
  };
}
const paths = () => writes().map(({ method, url }) => `${method} ${url.pathname.replace('/api/v2', '')}`);
const CREATE = 'POST /list/301/task';
const SUPERVISE = 'POST /task/t9/field/field-supervisor';
const REJECT = 'PUT /task/t9';

test('leave: creates one, reads it back, then rejects it', async () => {
  await run('leave', ['yes'], leaveServer());
  assert.deepEqual(paths(), [CREATE, REJECT]);
  assert.equal(writes()[0].body.status, 'Approved');
  assert.equal(writes()[0].body.custom_fields[2].value, 'opt-o');
  assert.deepEqual(writes()[1].body, { status: 'Rejected' });
  assert.ok(!printed().includes('لا\n'), printed());
  assert.equal(said.filter((line) => line.endsWith('نعم')).length, 7);
});

test('leave: a supervisor that was dropped is set by a second call', async () => {
  await run('leave', ['yes'], leaveServer({ keepSupervisor: false }));
  assert.deepEqual(paths(), [CREATE, SUPERVISE, REJECT]);
});

test('leave: a refused creation is tried without the supervisor only after another yes', async () => {
  const create = (body, count) => (count === 1 ? failure(400, { ECODE: 'FIELD_011' }) : null);
  await run('leave', ['yes', 'yes'], leaveServer({ create }));
  assert.deepEqual(paths(), [CREATE, CREATE, SUPERVISE, REJECT]);
  assert.ok(!JSON.stringify(writes()[1].body).includes('field-supervisor'));
  assert.match(printed(), /400 FIELD_011/);
  sent = [];
  await run('leave', ['yes', 'no'], leaveServer({ create }));
  assert.deepEqual(paths(), [CREATE]);
});

test('leave: nothing is repeated after a lost answer, a 5xx or another refusal', async () => {
  const lost = () => { throw new Error('lost'); };
  for (const create of [lost, () => failure(502), () => failure(401), () => failure(429), () => ({ id: '../x' })]) {
    sent = [];
    await assert.rejects(run('leave', ['yes'], leaveServer({ create })), Stop);
    assert.deepEqual(paths(), [CREATE]);
  }
});

test('leave: is still rejected when it cannot be read back', async () => {
  await run('leave', ['yes'], leaveServer({ readTask: () => failure(500) }));
  assert.deepEqual(paths(), [CREATE, REJECT]);
});

// action

test('action: says whether the changed service came back, and writes nothing', async () => {
  const service = (action, updated) => ({
    id: 's1', list: { id: '201' }, date_updated: String(updated), custom_fields: [{ id: 'field-action', value: action }],
  });
  for (const [returned, word] of [[true, 'نعم'], [false, 'لا']]) {
    let reads = 0;
    said = []; asked = []; sent = [];
    await run('action', ['yes', 's1', '', ''], ({ url }) => {
      if (url.pathname.endsWith('/list/201/task')) return { tasks: returned ? [{ id: 's1' }] : [], last_page: true };
      reads += 1;
      return reads === 1 ? service(0, 5000) : service(1, 6000);
    });
    assert.deepEqual(writes(), []);
    assert.ok(said.some((line) => line.includes('date_updated_gt') && line.endsWith(word)), printed());
    const { searchParams } = sent.find(({ url }) => url.pathname.endsWith('/list/201/task')).url;
    assert.equal(searchParams.get('date_updated_gt'), '5000');
    assert.equal(asked[1].hidden, true, 'the ID is not shown, because the screen gets copied');
  }
});

test('action: a failure after the change still asks to put the action back', async () => {
  let reads = 0;
  const server = () => {
    reads += 1;
    return reads === 1 ? { id: 's1', list: { id: '201' }, date_updated: '5000' } : failure(500);
  };
  await assert.rejects(run('action', ['yes', 's1', ''], server), Stop);
  assert.match(said.at(-1), /رجع Current Action/);
});

test('action: a task outside the services lists is refused', async () => {
  await assert.rejects(run('action', ['yes', 's1'], () => ({ id: 's1', list: { id: '999' } })), Stop);
  assert.equal(sent.length, 1);
});

// overlap

test('overlap: asks as the server does, by the first day only, and compares with the full list', async () => {
  const leave = (id, start, end, type = 'closed') => ({
    id, status: { type }, assignees: [{ id: 2 }],
    custom_fields: [{ id: 'field-leaveStart', value: String(start) }, { id: 'field-leaveEnd', value: end && String(end) }],
  });
  const late = leave('late', START + 70 * DAY, END + 70 * DAY);
  const old = leave('old', START - 400 * DAY, END - 400 * DAY, 'open');
  // Over before the days in question, or without a last day: the search returns them, and the server checks the days.
  const inside = [leave('a', START, END), leave('b', END, END + DAY, 'open'), leave('c', START), leave('d', START - 90 * DAY, END - 90 * DAY, 'open'),
    leave('e', START + 40 * DAY, END + 40 * DAY)]; // later: the search goes on for dates that are swapped
  const all = [late, ...inside, old];
  // Applies the range without its two ends, unless told what to find.
  const search = (query) => {
    const [{ value: [low, high] }] = JSON.parse(query.get('custom_fields'));
    return all.filter((task) => Number(task.custom_fields[0].value) > low && Number(task.custom_fields[0].value) < high);
  };
  const server = (found) => ({ url }) => ({
    tasks: url.searchParams.has('custom_fields') ? found ?? search(url.searchParams) : all, last_page: true,
  });
  await run('overlap', [], server());
  const { searchParams } = sent.find(({ url }) => url.searchParams.has('custom_fields')).url;
  assert.deepEqual(searchParams.getAll('assignees[]'), ['2']);
  assert.equal(searchParams.get('include_closed'), 'true');
  assert.deepEqual(JSON.parse(searchParams.get('custom_fields')), [
    { field_id: 'field-leaveStart', operator: 'RANGE', value: [Date.parse('2034-01-07T22:00Z') - 1, Date.parse('2035-03-12T22:00Z')] },
  ]);
  assert.match(said.at(-1), /نعم$/);
  for (const [i, one] of inside.entries()) {
    await run('overlap', [], server(inside.filter((task) => task !== one)));
    assert.match(said.at(-1), /لا$/, `${i} is missing`);
  }
  for (const one of [late, old]) {
    await run('overlap', [], server([...inside, one]));
    assert.match(said.at(-1), /لا$/, `${one.id} is outside the dates`);
  }
});
// rules

test('rules: five reads for each person', async () => {
  await run('rules', [], () => ({ data: [], tasks: [], last_page: true }));
  assert.equal(sent.length, 15);
});

// The typed answers

function terminal(chunks) {
  const input = Object.assign(new EventEmitter(), {
    isTTY: true, raw: [], setRawMode(on) { this.raw.push(on); }, setEncoding() {}, pause() {},
    resume() { chunks.forEach((chunk) => queueMicrotask(() => this.emit('data', chunk))); },
  });
  const output = { text: '', write(part) { this.text += part; } };
  return { input, output };
}

test('a hidden answer shows nothing, and the terminal is put back', async () => {
  const { input, output } = terminal(['pk_test_', 'inventedX\u007f', '\r']);
  assert.equal(await makeAsk(input, output)('key?', { hidden: true }), KEY);
  assert.equal(output.text, 'key? \n');
  assert.deepEqual(input.raw, [true, false]);
  assert.equal(input.listenerCount('data'), 0);
});

test('a visible answer is shown, and Ctrl+C stops', async () => {
  const typed = terminal(['yes\r']);
  assert.equal(await makeAsk(typed.input, typed.output)('sure?'), 'yes');
  assert.equal(typed.output.text, 'sure? yes\n');
  const stopped = terminal(['pk_\u0003']);
  await assert.rejects(makeAsk(stopped.input, stopped.output)('key?', { hidden: true }), Stop);
  assert.deepEqual(stopped.input.raw, [true, false]);
});

test('without a real terminal the key is not asked for, because it could show', async () => {
  const { input, output } = terminal([]);
  input.isTTY = false;
  await assert.rejects(makeAsk(input, output)('key?', { hidden: true }), Stop);
});

// The private file

test('the private file is refused inside the repo, and read outside it', () => {
  const folder = mkdtempSync(join(tmpdir(), 'probe-'));
  try {
    for (const path of [join(REPO, 'package.json'), join(REPO, 'not-there.json'), join(REPO, 'server', '..', 'x.json')]) {
      assert.throws(() => readPrivateConfig(path), (error) => error instanceof Stop && /المستودع/.test(error.message));
    }
    const file = join(folder, 'config.json');
    writeFileSync(file, `\ufeff${JSON.stringify(CONFIG)}`);
    assert.deepEqual(readPrivateConfig(file), CONFIG);

    const wrong = [`{"team": "${NAME}`, '{}', JSON.stringify({ ...CONFIG, owner: EMAIL }), JSON.stringify({ ...CONFIG, lists: [] })];
    for (const text of wrong) {
      writeFileSync(file, text);
      assert.throws(() => readPrivateConfig(file), (error) => error instanceof Stop && !/Nour|nour@/.test(error.message));
    }
    // Another clone, or the project's main folder, is a repo too.
    writeFileSync(join(folder, '.git'), '');
    writeFileSync(file, JSON.stringify(CONFIG));
    assert.throws(() => readPrivateConfig(file), Stop);
  } finally {
    rmSync(folder, { recursive: true });
  }
});
