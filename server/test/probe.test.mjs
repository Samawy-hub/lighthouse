import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import {
  COMMANDS, GAP_MS, createLeaveRequest, makeAsk, makeSend, messageRequest, ownChatRequest, readPrivateConfig,
  resultLine, statusRequest, Stop, supervisorRequest,
} from '../scripts/probe.mjs';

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
afterEach(() => { globalThis.fetch = realFetch; });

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

test('limits: tells whether timers come for several people in one request', async () => {
  const running = (ids) => ({ data: ids.map((id) => ({ user: { id: Number(id) } })) });
  const headers = { 'x-ratelimit-limit': '100' };
  const server = (together) => ({ url }) => {
    const people = url.searchParams.get('assignee').split(',');
    const ids = people.length > 1 ? together : people.filter((id) => id !== '3');
    return new Response(JSON.stringify(running(ids)), { headers });
  };
  await run('limits', [], server(['1', '2']));
  assert.match(printed(), /100/);
  assert.match(said.at(-1), /نعم$/);
  await run('limits', [], server(['1']));
  assert.match(said.at(-1), /لا$/);
  await run('limits', [], ({ url }) => running(url.searchParams.get('assignee') === '1' ? ['1'] : []));
  assert.match(said.at(-1), /مش معروف/);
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
