import { test, beforeEach, afterEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import { openD1 } from './d1.mjs';
import { clickup, ClickUpError } from '../src/clickup.js';
import { countStatus, pickJob, recordActions, runScheduled } from '../src/record.js';
import { latestActions } from '../src/store.js';
import { withDefaults } from '../../src/rules/settings.js';
import worker from '../src/index.js';

const KEY = 'pk_test_invented';
const HOUR = 3600_000;
const RUN = 600_000;
const NOON = Date.parse('2026-12-20T09:20Z'); // 11:20 in Cairo
const NIGHT = Date.parse('2026-12-19T23:10Z'); // 01:10 in Cairo on the 20th
const FIELDS = ['action', 'project', 'bookTitle', 'leaveStart', 'leaveEnd', 'homeDate', 'leaveType', 'supervisor'];
const CONFIG = {
  team: '100',
  owner: '1',
  people: ['1', '2'],
  fields: Object.fromEntries(FIELDS.map((name) => [name, `field-${name}`])),
  lists: [
    { key: 'covers', id: '201', name: 'Covers', kind: 'services', waiting: [] },
    { key: 'layout', id: '202', name: 'Layout', kind: 'services', waiting: [] },
    { key: 'editing', id: '203', name: 'Editing', kind: 'services', waiting: [] },
    { key: 'scans', id: '204', name: 'Scans', kind: 'books', waiting: ['backlog', 'files waiting'] },
    { key: 'fixes', id: '205', name: 'Fixes', kind: 'counts', waiting: ['open'] },
  ],
};
const [COVERS, LAYOUT, , SCANS] = CONFIG.lists;

const realFetch = globalThis.fetch;
let env;
let asked;
let logged;

beforeEach(() => {
  env = { DB: openD1(), CLICKUP_API_KEY: KEY, CLICKUP_CONFIG: JSON.stringify(CONFIG) };
  asked = [];
  logged = [];
  for (const name of ['log', 'error', 'warn']) mock.method(console, name, (line) => { logged.push(line); });
});
afterEach(() => {
  mock.restoreAll();
  globalThis.fetch = realFetch;
  assert.ok(!logged.join('\n').includes(KEY), 'the key is never logged');
});

/** `answer(url, init)` gives a Response, or an object to send as JSON. */
function stubFetch(answer) {
  globalThis.fetch = async (address, init) => {
    const url = new URL(address);
    asked.push({ url, init });
    const result = await answer(url, init);
    return result instanceof Response ? result : new Response(JSON.stringify(result));
  };
}

const OPTIONS = [
  { id: 'opt-w', name: 'Working on it', orderindex: 0 },
  { id: 'opt-c', name: 'Ready for Client', orderindex: 1 },
  { id: 'opt-a', name: 'Awaiting Client', orderindex: 2 },
];

function service(id, value, status = 'in progress', options = OPTIONS) {
  return {
    id,
    status: { status },
    custom_fields: [
      { id: 'field-project', value: 'opt-w' },
      { id: 'field-action', type_config: { options }, ...(value === undefined ? {} : { value }) },
    ],
  };
}

function page(tasks, number) {
  return { tasks: tasks.slice(number * 100, number * 100 + 100), last_page: tasks.length <= number * 100 + 100 };
}
const serve = (tasks) => stubFetch((url) => page(tasks, Number(url.searchParams.get('page'))));

async function record(tasks, now, list = COVERS) {
  serve(tasks);
  await recordActions(env, now, list);
}

const rows = async () => (await env.DB.prepare('SELECT * FROM action_history ORDER BY first_seen, task_id').all()).results;
const job = (name) => env.DB.prepare('SELECT last_ok, last_error FROM jobs WHERE name = ?').bind(name).first();
const row = (task_id, action, first_seen, exact, list_key = 'covers') => ({ task_id, list_key, action, first_seen, exact });

// Recording actions

test('the first read of a list writes one row per open service, not exact', async () => {
  await record([
    service('t1', 'opt-c'), service('t2', 0), service('t3'), service('t4', null),
    service('t5', 'opt-w', 'final'), service('t6', 'opt-w', 'Delivered'),
  ], NOON);
  assert.deepEqual(await rows(), [
    row('t1', 'Ready for Client', NOON, 0), row('t2', 'Working on it', NOON, 0), row('t3', '', NOON, 0), row('t4', '', NOON, 0),
  ]);
  assert.deepEqual(await job('actions:covers'), { last_ok: NOON, last_error: null });
  const { url, init } = asked[0];
  assert.equal(asked.length, 1);
  assert.equal(init.method, 'GET');
  assert.equal(url.origin + url.pathname, 'https://api.clickup.com/api/v2/list/201/task');
  assert.equal(url.searchParams.get('include_closed'), 'false');
  assert.equal(url.searchParams.get('subtasks'), 'false');
});

test('an action is read by option ID and by position number', async () => {
  const shuffled = [OPTIONS[2], OPTIONS[0], OPTIONS[1]];
  await record([
    service('t1', 'opt-a'), service('t2', 2, 'qc', shuffled), service('t3', 1, 'qc'),
  ], NOON);
  assert.deepEqual((await rows()).map(({ action }) => action), ['Awaiting Client', 'Awaiting Client', 'Ready for Client']);
});

test('a position given as text is read in reordered options', async () => {
  await record([service('t1', '2', 'qc', [OPTIONS[2], OPTIONS[0], OPTIONS[1]])], NOON);
  assert.equal((await rows())[0].action, 'Awaiting Client');
});

test('a deleted option is no action, not the option now in its place', async () => {
  await record([service('t1', 1, 'qc', [OPTIONS[0], OPTIONS[2]])], NOON);
  assert.equal((await rows())[0].action, '');
});

test('the same actions an hour later write nothing', async () => {
  const tasks = [service('t1', 'opt-c'), service('t2')];
  await record(tasks, NOON);
  await record(tasks, NOON + HOUR);
  assert.equal((await rows()).length, 2);
  assert.equal((await job('actions:covers')).last_ok, NOON + HOUR);
});

test('a changed action is exact only when the last good read is under 3 hours old', async () => {
  for (const [gap, exact] of [[HOUR, 1], [3 * HOUR - 1, 1], [3 * HOUR, 0], [5 * HOUR, 0]]) {
    env.DB = openD1();
    await record([service('t1', 'opt-w')], NOON);
    await record([service('t1', 'opt-c')], NOON + gap);
    assert.deepEqual(await rows(), [row('t1', 'Working on it', NOON, 0), row('t1', 'Ready for Client', NOON + gap, exact)]);
  }
});

test('a failed read in between does not count as a good one', async () => {
  await record([service('t1', 'opt-w')], NOON);
  stubFetch(() => new Response('', { status: 500 }));
  await assert.rejects(recordActions(env, NOON + 4 * HOUR, COVERS));
  await record([service('t1', 'opt-c')], NOON + 5 * HOUR);
  assert.equal((await rows())[1].exact, 0);
});

test('a new service in a list read before is exact, also when the list was empty', async () => {
  await record([], NOON);
  await record([service('t1', 'opt-w')], NOON + HOUR);
  assert.deepEqual(await rows(), [row('t1', 'Working on it', NOON + HOUR, 1)]);
});

test('an emptied action writes an empty text', async () => {
  await record([service('t1', 'opt-w')], NOON);
  await record([service('t1')], NOON + HOUR);
  assert.deepEqual((await rows())[1], row('t1', '', NOON + HOUR, 1));
});

test('a service that left the open ones gets NULL once, and a new row when it comes back', async () => {
  const [open, final] = [service('t1', 'opt-w'), service('t1', 'opt-w', 'final')];
  await record([open, service('t2', 'opt-w')], NOON);
  await record([final], NOON + HOUR);
  await record([final], NOON + 2 * HOUR);
  await record([open], NOON + 4 * HOUR);
  assert.deepEqual((await rows()).slice(2), [
    row('t1', null, NOON + HOUR, 1), row('t2', null, NOON + HOUR, 1), row('t1', 'Working on it', NOON + 4 * HOUR, 1),
  ]);
});

test('a service that was missing for under 3 hours keeps its old row when its action is the same', async () => {
  const others = [service('t2', 'opt-a'), service('t3')];
  await record([service('t1', 'opt-w'), ...others], NOON);
  await record([service('t1', 'opt-c'), ...others], NOON + HOUR);
  const before = await rows();
  await record([], NOON + 2 * HOUR);
  assert.equal((await rows()).length, before.length + 3);
  await record([service('t1', 'opt-c'), ...others], NOON + 5 * HOUR - 1);
  assert.deepEqual(await rows(), before);
  assert.equal((await job('actions:covers')).last_ok, NOON + 5 * HOUR - 1);
});

test('a service that comes back with another action, even an older one, gets a new row', async () => {
  await record([service('t1', 'opt-w'), service('t2', 'opt-w')], NOON);
  await record([service('t1', 'opt-c'), service('t2', 'opt-w')], NOON + HOUR);
  await record([], NOON + 2 * HOUR);
  const before = await rows();
  await record([service('t1', 'opt-w'), service('t2')], NOON + 3 * HOUR);
  assert.deepEqual(await rows(), [
    ...before, row('t1', 'Working on it', NOON + 3 * HOUR, 1), row('t2', '', NOON + 3 * HOUR, 1),
  ]);
});

test('a NULL row is removed together with the save or not at all, in two trips to the store', async () => {
  await record([service('t1', 'opt-w')], NOON);
  await record([], NOON + HOUR);
  const before = await rows();
  await env.DB.prepare("CREATE TRIGGER broken BEFORE INSERT ON action_history WHEN NEW.task_id = 't2' BEGIN SELECT RAISE(ABORT, 'private'); END").run();
  serve([service('t1', 'opt-w'), service('t2', 'opt-w')]);
  await assert.rejects(recordActions(env, NOON + 2 * HOUR, COVERS));
  assert.deepEqual(await rows(), before);
  await env.DB.prepare('DROP TRIGGER broken').run();
  const batch = mock.method(env.DB, 'batch');
  await recordActions(env, NOON + 2 * HOUR, COVERS);
  assert.equal(batch.mock.callCount(), 2);
  assert.deepEqual(await rows(), [before[0], row('t2', 'Working on it', NOON + 2 * HOUR, 1)]);
});

test('services on hold, blocked or done with an action that waits for us are noted beside the history, which stays as it is', async () => {
  const typed = (id, status, type, value = 'opt-c') => ({ ...service(id, value), status: { status, type } });
  const idle = async () => Object.fromEntries((await env.DB.prepare('SELECT * FROM idle_services').all()).results
    .map((one) => [one.list_key, JSON.parse(one.task_ids)]));
  const usual = [typed('t1', 'in progress', 'custom'), typed('t2', 'qc', 'done'), typed('t3', 'author review', 'done')];
  await record(usual, NOON);
  const before = await rows();
  assert.deepEqual(await idle(), { covers: [] });
  await record([
    typed('t1', ' Hold ', 'custom'), typed('t2', 'blocked', 'custom'), typed('t3', 'printed', 'done'), typed('t4', 'hold', 'custom', 'opt-a'),
  ], NOON + HOUR);
  await record([typed('t9', 'hold', 'custom')], NOON + HOUR, LAYOUT);
  assert.deepEqual(await idle(), { covers: ['t1', 't2', 't3'], layout: ['t9'] });
  await record(usual, NOON + 24 * HOUR);
  assert.deepEqual((await idle()).covers, []);
  assert.deepEqual((await rows()).filter(({ task_id: id }) => ['t1', 't2', 't3'].includes(id)), before, 'no time restarted');
});

test('a service on two pages of one read is noted by its last status only', async () => {
  const typed = (id, status) => ({ ...service(id, 'opt-c'), status: { status, type: 'custom' } });
  const others = Array.from({ length: 97 }, (_, i) => service(`f${i}`, 'opt-w'));
  await record([
    typed('t1', 'hold'), typed('t2', 'qc'), typed('t3', 'hold'), ...others, typed('t1', 'qc'), typed('t2', 'hold'), typed('t3', 'hold'),
  ], NOON);
  const { task_ids: idle } = await env.DB.prepare('SELECT task_ids FROM idle_services').first();
  assert.deepEqual(JSON.parse(idle).sort(), ['t2', 't3']);
});

test('a service that moved to another list is not marked as gone there', async () => {
  await record([service('t1', 'opt-w')], NOON);
  await record([], NOON, LAYOUT);
  await record([service('t1', 'opt-w')], NOON + HOUR, LAYOUT);
  await record([], NOON + HOUR + RUN);
  assert.deepEqual(await latestActions(env.DB), [row('t1', 'Working on it', NOON + HOUR, 1, 'layout')]);
});

test('every page is read', async () => {
  await record(Array.from({ length: 250 }, (_, i) => service(`t${i}`, 'opt-w')), NOON);
  assert.equal((await rows()).length, 250);
  assert.deepEqual(asked.map(({ url }) => url.searchParams.get('page')), ['0', '1', '2']);
});

test('page 2 fails: nothing is written for the list', async () => {
  await record([service('t0', 'opt-w')], NOON);
  const many = Array.from({ length: 150 }, (_, i) => service(`t${i}`, 'opt-c'));
  const second = {
    clickup_down: () => new Response('', { status: 500 }),
    slow_down: () => new Response('', { status: 429 }),
    'no tasks': () => ({ err: 'private text' }),
    'cut off': () => new Response('{"tasks":[{"id":"private te'),
  };
  for (const [name, answer] of Object.entries(second)) {
    stubFetch((url) => (url.searchParams.get('page') === '0' ? page(many, 0) : answer()));
    const code = name === 'slow_down' ? 'slow_down' : 'clickup_down';
    await assert.rejects(recordActions(env, NOON + HOUR, COVERS), (error) => {
      assert.ok(error instanceof ClickUpError);
      assert.ok(!`${error.stack} ${error.cause}`.includes('private'));
      return error.code === code;
    });
    assert.deepEqual(await rows(), [row('t0', 'Working on it', NOON, 0)], name);
    assert.deepEqual(await job('actions:covers'), { last_ok: NOON, last_error: code }, name);
  }
  await record([service('t0', 'opt-w')], NOON + HOUR);
  assert.deepEqual(await job('actions:covers'), { last_ok: NOON + HOUR, last_error: null });
});

test('a store that fails while writing leaves no half list', async () => {
  await env.DB.prepare("CREATE TRIGGER broken BEFORE INSERT ON action_history WHEN NEW.task_id = 't2' BEGIN SELECT RAISE(ABORT, 'private'); END").run();
  serve([service('t1', 'opt-w'), service('t2', 'opt-w')]);
  await assert.rejects(recordActions(env, NOON, COVERS));
  assert.deepEqual(await rows(), []);
  assert.deepEqual(await job('actions:covers'), { last_ok: null, last_error: 'internal' });
});

// Counting

const count = (list = 'scans', status = 'backlog') =>
  env.DB.prepare('SELECT count, day FROM counts WHERE list_key = ? AND status = ?').bind(list, status).first();

test('a count is exact and takes few requests', async () => {
  const most = { 0: 1, 1: 3, 99: 3, 100: 3, 101: 4, 5581: 15 };
  for (const [total, requests] of Object.entries(most)) {
    asked = [];
    serve(Array.from({ length: Number(total) }, (_, i) => ({ id: `t${i}` })));
    await countStatus(env, NIGHT, SCANS, 'backlog');
    assert.deepEqual(await count(), { count: Number(total), day: '2026-12-20' }, total);
    assert.ok(asked.length <= requests, `${total}: ${asked.length} requests`);
  }
  const { url } = asked[0];
  assert.equal(url.pathname, '/api/v2/list/204/task');
  assert.deepEqual(url.searchParams.getAll('statuses[]'), ['backlog']);
  assert.equal(url.searchParams.get('include_closed'), 'true');
  assert.equal(url.searchParams.get('subtasks'), 'false');
  assert.deepEqual(await job('count:scans:backlog'), { last_ok: NIGHT, last_error: null });
});

test('every way of writing an empty page counts 0', async () => {
  for (const body of ['{"tasks":[],"last_page":true}', '{ "tasks": [ ], "last_page": true }', '{"last_page":true,"tasks":[]}', '{"tasks"\n:\t[\r\n]}']) {
    await env.DB.prepare('DELETE FROM counts').run();
    stubFetch(() => new Response(body));
    await countStatus(env, NIGHT, SCANS, 'backlog');
    assert.equal((await count()).count, 0, body);
  }
});

/** A body sent `size` bytes at a time, which remembers how much was taken and whether it was cancelled. */
function chunked(text, size) {
  const bytes = new TextEncoder().encode(text);
  const seen = { sent: 0, cancelled: false };
  const body = new ReadableStream({
    pull(controller) {
      if (seen.sent >= bytes.length) return controller.close();
      controller.enqueue(bytes.slice(seen.sent, seen.sent + size));
      seen.sent += size;
    },
    cancel() { seen.cancelled = true; },
  });
  return { response: new Response(body), seen };
}

test('a chunk may end anywhere, and the rest of a page is not read', async () => {
  const tail = `{"id":"t1","name":"${'x'.repeat(5000)}"}]}`;
  for (const size of [1, 2, 3, 5, 7]) {
    const first = chunked(`{"note":"كتاب 📚", "tasks" : [ ${tail}`, size);
    const answers = [first.response, chunked('{"note":"كتاب 📚", "tasks" : [ ]}', size).response, new Response('{"tasks":[{"id":"t1"}]}')];
    stubFetch(() => answers.shift());
    await countStatus(env, NIGHT, SCANS, 'backlog');
    assert.equal((await count()).count, 1);
    assert.ok(first.seen.cancelled);
    assert.ok(first.seen.sent < 100, `${first.seen.sent} bytes`);
  }
});

test('a very long answer without tasks is given up early', async () => {
  const long = chunked(`{"note":"${'x'.repeat(300_000)}"}`, 1000);
  stubFetch(() => long.response);
  await assert.rejects(countStatus(env, NIGHT, SCANS, 'backlog'), { code: 'clickup_down' });
  assert.ok(long.seen.sent < 10_000, `${long.seen.sent} bytes`);
  assert.ok(long.seen.cancelled);
  assert.equal(await count(), null);
});

test('when ClickUp ignores the page number, the run ends before the limit of requests', async () => {
  const tasks = Array.from({ length: 100 }, (_, i) => service(`t${i}`, 'opt-w'));
  const jobs = {
    'actions:covers': (run) => recordActions(env, NOON, COVERS, run),
    'count:scans:backlog': (run) => countStatus(env, NIGHT, SCANS, 'backlog', run),
  };
  for (const [name, work] of Object.entries(jobs)) {
    asked = [];
    stubFetch(() => {
      if (asked.length > 100) throw new Error('the loop does not end');
      return { tasks, last_page: false };
    });
    const run = { requests: 0 };
    await assert.rejects(work(run), (error) => error instanceof ClickUpError && error.code === 'clickup_down');
    assert.equal(asked.length, 45, name);
    assert.equal(run.requests, 45, name);
    assert.deepEqual(await job(name), { last_ok: null, last_error: 'clickup_down' }, name);
  }
  assert.deepEqual(await rows(), []);
  assert.equal(await count(), null);
});

test('an answer that is no page throws and keeps the old count', async () => {
  serve([{ id: 't1' }]);
  await countStatus(env, NIGHT - 24 * HOUR, SCANS, 'backlog');
  const answers = {
    'error body': () => new Response('{"err":"private text"}'),
    'no tasks': () => new Response('{"last_page":true}'),
    'cut before the first character': () => new Response('{"tasks":['),
    'not a list of tasks': () => new Response('{"tasks":[1]}'),
    'nothing at all': () => new Response(null),
    'status 500': () => new Response('{"tasks":[]}', { status: 500 }),
    'breaks while reading': () => new Response(new ReadableStream({ pull(c) { c.error(new Error('private text')); } })),
  };
  for (const [name, answer] of Object.entries(answers)) {
    stubFetch(answer);
    await assert.rejects(countStatus(env, NIGHT, SCANS, 'backlog'), (error) => {
      assert.ok(!`${error.stack} ${error.cause}`.includes('private'), name);
      return error instanceof ClickUpError && error.code === 'clickup_down';
    }, name);
    assert.deepEqual(await count(), { count: 1, day: '2026-12-19' }, name);
    assert.deepEqual(await job('count:scans:backlog'), { last_ok: NIGHT - 24 * HOUR, last_error: 'clickup_down' }, name);
  }
});

// Choosing the job

const jobRow = (name, last_ok, last_error = null) => ({ name, last_ok, last_error });
const counted = (day) => [['scans', 'backlog'], ['scans', 'files waiting'], ['fixes', 'open']]
  .map(([list_key, status]) => ({ list_key, status, count: 1, day }));
const pick = (now, { jobs = [], counts = [], config = CONFIG } = {}) => {
  const chosen = pickJob(now, { config, jobs, counts });
  return chosen && [chosen.job, chosen.list.key, chosen.status].filter(Boolean).join(':');
};
const READ = [jobRow('actions:covers', NOON - 2 * RUN), jobRow('actions:layout', NOON - 3 * RUN), jobRow('actions:editing', NOON - RUN)];

const readAt = (time) => ['covers', 'layout', 'editing'].map((key) => jobRow(`actions:${key}`, time));

test('pickJob counts at night what was not counted today, oldest first', () => {
  const jobs = readAt(NIGHT - 2 * HOUR);
  assert.equal(pick(NIGHT, { jobs, counts: counted('2026-12-19') }), 'count:scans:backlog');
  assert.deepEqual(pickJob(NIGHT, { config: CONFIG, jobs, counts: [] }), { job: 'count', list: SCANS, status: 'backlog' });
  const counts = counted('2026-12-19');
  counts[1].day = '2026-12-17';
  assert.equal(pick(NIGHT, { jobs, counts }), 'count:scans:files waiting');
  assert.equal(pick(NIGHT, { jobs, counts: counts.slice(0, 2) }), 'count:fixes:open', 'never counted comes first');
});

test('pickJob reads actions before counting when a list was last read over 2 hours ago, or never', () => {
  const jobs = readAt(NIGHT - HOUR);
  assert.equal(pick(NIGHT, { jobs: jobs.slice(0, 2) }), 'actions:editing');
  jobs[1].last_ok = NIGHT - 2 * HOUR - 1;
  assert.equal(pick(NIGHT, { jobs }), 'actions:layout');
});

test('pickJob reads actions at night once all counts are done today', () => {
  assert.equal(pick(NIGHT, { counts: counted('2026-12-20') }), 'actions:covers');
});

test('pickJob reads the services list with the oldest last_ok by day', () => {
  assert.equal(pick(NOON, { jobs: READ, counts: counted('2026-12-19') }), 'actions:layout');
  assert.equal(pick(NOON, { jobs: READ.slice(0, 2) }), 'actions:editing', 'never read comes first');
});

test('pickJob counts from 01:00 up to 05:00', () => {
  const at = (time) => {
    const now = Date.parse(`2026-12-20T${time}+02:00`);
    return pick(now, { jobs: readAt(now - HOUR) }).split(':')[0];
  };
  assert.deepEqual(['00:50', '01:00', '04:59', '05:00'].map(at), ['actions', 'count', 'count', 'actions']);
});

test('pickJob has nothing to do without services', () => {
  assert.equal(pickJob(NOON, { config: { ...CONFIG, lists: [SCANS] }, jobs: [], counts: [] }), null);
});

test('pickJob gives a due rule before any other job, in the order of the rules, until it is finished', () => {
  const auto = { on: true, at: 660, mode: 'auto' };
  const settings = withDefaults({
    rules: { on: true, seen: auto, unexplained: auto, behind: { ...auto, weekday: 0 }, stuck: auto, reminder: { on: true, at: 660 } },
  });
  const trials = ['seen', 'unexplained', 'behind', 'stuck', 'reminder'].map((rule) => ({ rule, day: '2026-12-01' }));
  const now = NOON - RUN; // 11:10 in Cairo
  const next = (jobs, more) => pickJob(now, { config: CONFIG, counts: [], jobs, settings, trials, ...more });
  assert.deepEqual(next([]), { job: 'rule', rule: 'seen' });
  assert.deepEqual(next([jobRow('rule:seen', now - 24 * HOUR)]), { job: 'rule', rule: 'seen' }, 'finished yesterday only');
  const done = [jobRow('rule:seen', now - RUN)];
  assert.deepEqual(next(done), { job: 'rule', rule: 'unexplained' });
  done.push(jobRow('rule:unexplained', now - RUN));
  assert.deepEqual(next(done), { job: 'rule', rule: 'reminder' }, 'behind and stuck belong to the page');
  done.push(jobRow('rule:reminder', now - RUN));
  assert.equal(next(done).job, 'actions');
  assert.equal(next([], { trials: [] }).job, 'actions');
  assert.equal(pickJob(now - HOUR, { config: CONFIG, counts: [], jobs: [], settings, trials }).job, 'actions');
  const prepared = withDefaults({ rules: { on: true, seen: { on: true, at: 660, mode: 'prepared' } } });
  assert.equal(next([], { settings: prepared }).job, 'actions');
});

test('a rule that keeps failing leaves the runs to the others; when all fail, they take turns', () => {
  const auto = { on: true, at: 660, mode: 'auto' };
  const settings = withDefaults({ rules: { on: true, seen: auto, unexplained: auto, reminder: { on: true, at: 660 } } });
  const trials = ['seen', 'unexplained', 'reminder'].map((rule) => ({ rule, day: '2026-12-01' }));
  const start = NOON - 2 * RUN; // 11:00 in Cairo
  const picks = (failing) => {
    const jobs = new Map();
    return [0, 1, 2, 3].map((i) => {
      const now = start + i * RUN;
      const { job: kind, rule } = pickJob(now, { config: CONFIG, counts: [], jobs: [...jobs.values()], settings, trials });
      if (kind !== 'rule') return kind;
      const name = `rule:${rule}`;
      jobs.set(name, failing.includes(rule) ? jobRow(name, null, 'clickup_down') : jobRow(name, now));
      return rule;
    });
  };
  assert.deepEqual(picks([]), ['seen', 'unexplained', 'reminder', 'actions']);
  assert.deepEqual(picks(['seen']), ['seen', 'unexplained', 'reminder', 'seen']);
  assert.deepEqual(picks(['seen', 'unexplained']).slice(0, 3), ['seen', 'unexplained', 'reminder']);
  const all = ['seen', 'unexplained', 'reminder'];
  const jobs = all.map((rule) => jobRow(`rule:${rule}`, null, 'clickup_down'));
  const turns = [0, 1, 2].map((i) => pickJob(start + i * RUN, { config: CONFIG, counts: [], jobs, settings, trials }).rule);
  assert.deepEqual(turns.sort(), all.sort());
});

/** Runs `pickJob` every 10 minutes, with some jobs failing always. Returns the picks. */
function simulate(start, runs, failing, { config = CONFIG, read = [] } = {}) {
  const jobs = new Map(read.map((row) => [row.name, row]));
  const counts = new Map();
  const picks = [];
  for (let now = start; picks.length < runs; now += RUN) {
    const chosen = pickJob(now, { config, jobs: [...jobs.values()], counts: [...counts.values()] });
    const name = [chosen.job === 'count' ? 'count' : 'actions', chosen.list.key, chosen.status].filter(Boolean).join(':');
    picks.push(name);
    if (failing(name)) {
      jobs.set(name, jobRow(name, jobs.get(name)?.last_ok ?? null, 'clickup_down'));
    } else {
      jobs.set(name, jobRow(name, now));
      if (chosen.status) counts.set(name, { list_key: chosen.list.key, status: chosen.status, count: 1, day: '2026-12-20' });
    }
  }
  return picks;
}
const noRepeats = (picks) => picks.every((name, i) => name !== picks[i - 1]);

test('a list that fails is tried again but does not hold up the others', () => {
  const picks = simulate(NOON, 24, (name) => name === 'actions:covers');
  assert.equal(picks[0], 'actions:covers');
  assert.ok(noRepeats(picks), picks.join(' '));
  for (const key of ['covers', 'layout', 'editing']) {
    assert.ok(picks.filter((name) => name === `actions:${key}`).length >= 6, `${key}: ${picks.join(' ')}`);
  }
});

test('counts that fail all night block neither the other counts nor the actions', () => {
  const failing = ['count:scans:backlog', 'count:scans:files waiting', 'actions:covers'];
  const picks = simulate(NIGHT, 23, (name) => failing.includes(name), { read: readAt(NIGHT - HOUR) });
  assert.ok(picks.indexOf('count:fixes:open') < 4, picks.join(' '));
  assert.ok(noRepeats(picks), picks.join(' '));
  for (const name of [...failing, 'actions:layout', 'actions:editing']) {
    assert.ok(picks.filter((other) => other === name).length >= 3, `${name}: ${picks.join(' ')}`);
  }
});

test('a night of many counts leaves no services list unread for 3 hours', () => {
  const waiting = Array.from({ length: 40 }, (_, i) => `step ${i}`);
  const config = { ...CONFIG, lists: [...CONFIG.lists.slice(0, 3), { ...SCANS, waiting }] };
  const picks = simulate(NIGHT, 23, () => false, { config, read: readAt(NIGHT - HOUR) });
  for (const key of ['covers', 'layout', 'editing']) {
    const times = [-6, ...picks.flatMap((name, i) => (name === `actions:${key}` ? [i] : [])), 23];
    assert.ok(times.every((time, i) => i === 0 || time - times[i - 1] < 18), `${key}: ${picks.join(' ')}`);
  }
  assert.ok(picks.filter((name) => name.startsWith('count:')).length >= 15, picks.join(' '));
});

test('a services list that fails all night and is long unread does not keep the counts waiting', () => {
  const picks = simulate(NIGHT, 23, (name) => name === 'actions:covers', { read: readAt(NIGHT - HOUR).slice(1) });
  assert.equal(picks[0], 'actions:covers');
  assert.ok(picks.indexOf('count:fixes:open') < 8, picks.join(' '));
  assert.ok(picks.filter((name) => name === 'actions:covers').length >= 6, picks.join(' '));
});

test('when everything fails, everything still gets its turn', () => {
  const picks = simulate(NOON, 12, () => true);
  assert.ok(noRepeats(picks));
  assert.equal(new Set(picks.slice(3)).size, 3);
});

// The run

const lastLine = () => JSON.parse(logged.at(-1));

test('scheduled does one job and logs one line about it', async () => {
  serve([service('t1', 'opt-w')]);
  await worker.scheduled({ scheduledTime: NOON }, env, {});
  assert.equal((await rows()).length, 1);
  assert.equal(logged.length, 1);
  assert.deepEqual(lastLine(), { where: 'scheduled', job: 'actions:covers', ok: true, code: null, requests: 1 });

  serve([]);
  await env.DB.batch(readAt(NIGHT - HOUR).map(({ name, last_ok }) => env.DB
    .prepare('INSERT OR REPLACE INTO jobs (name, last_ok) VALUES (?, ?)').bind(name, last_ok)));
  await worker.scheduled({ scheduledTime: NIGHT }, env, {});
  assert.deepEqual(await count(), { count: 0, day: '2026-12-20' });
  assert.deepEqual(lastLine(), { where: 'scheduled', job: 'count:scans:backlog', ok: true, code: null, requests: 1 });
});

test('a count asks the live object to go slowly, and goes on when that is missing or fails', async () => {
  await env.DB.batch(readAt(NIGHT - HOUR).map(({ name, last_ok }) => env.DB
    .prepare('INSERT INTO jobs (name, last_ok) VALUES (?, ?)').bind(name, last_ok)));
  const told = [];
  const binding = (fetch) => ({ idFromName: (name) => name, get: () => ({ fetch }) });
  const bindings = {
    good: binding(async (address, { method }) => { told.push([method, address, asked.length]); return Response.json({ wasReading: true }); }),
    'no page is open': binding(async () => Response.json({ wasReading: false })),
    missing: undefined,
    'fails at once': { idFromName() { throw new Error(`private ${KEY}`); } },
    'does not answer': binding(async () => { throw new Error(`private ${KEY}`); }),
    'answers with an error': binding(async () => Response.json({ error: {} }, { status: 500 })),
    'answers with nonsense': binding(async () => new Response('private')),
  };
  serve([]);
  for (const [name, LIVE] of Object.entries(bindings)) {
    await env.DB.prepare('DELETE FROM counts').run();
    asked = [];
    const waits = [];
    const wait = async (ms) => { waits.push([ms, asked.length]); };
    assert.deepEqual(await runScheduled({ ...env, LIVE }, NIGHT, wait), { job: 'count:scans:backlog', ok: true, code: null, requests: 1 }, name);
    assert.deepEqual(waits, name === 'good' ? [[45_000, 0]] : [], name);
    assert.equal((await job('count:scans:backlog')).last_ok, NIGHT + (name === 'good' ? 45_000 : 0), name);
  }
  assert.deepEqual(told, [['POST', 'https://live/slow', 0]], 'before the first request');
  assert.deepEqual(logged, []);
  await runScheduled({ ...env, LIVE: bindings.good }, NOON, () => assert.fail('no wait'));
  assert.equal(told.length, 1, 'reading actions is no burst');
});

test('a run that fails says so and never throws', async () => {
  const many = Array.from({ length: 150 }, (_, i) => service(`t${i}`, 'opt-w'));
  stubFetch((url) => (url.searchParams.get('page') === '0' ? page(many, 0) : new Response(KEY, { status: 401 })));
  assert.deepEqual(await runScheduled(env, NOON), { job: 'actions:covers', ok: false, code: 'key_refused', requests: 2 });
  assert.equal((await job('actions:covers')).last_error, 'key_refused');
  await worker.scheduled({ scheduledTime: NOON + RUN }, { ...env, CLICKUP_CONFIG: 'private text' }, {});
  assert.deepEqual(lastLine(), { where: 'scheduled', job: null, ok: false, code: 'not_set_up', requests: 0 });
  await worker.scheduled({ scheduledTime: NOON + RUN }, { ...env, DB: undefined }, {});
  assert.deepEqual(lastLine(), { where: 'scheduled', job: null, ok: false, code: 'internal', requests: 0 });
});

test('an unexpected error in fetch leaves its name and place, never its message', async () => {
  const broken = { ...env, get GOOGLE_CLIENT_ID() { throw new TypeError(`private text\n    at secret (private.js:1:2)\n${KEY}`); } };
  const res = await worker.fetch(new Request('https://app.example/api/health'), broken);
  assert.equal(res.status, 502);
  assert.equal(logged.length, 1);
  const line = lastLine();
  assert.deepEqual(Object.keys(line), ['where', 'error', 'at']);
  assert.equal(line.where, 'fetch');
  assert.equal(line.error, 'TypeError');
  assert.match(line.at, /^record\.test\.mjs:\d+$/);
});

test('a missing setting is answered, not logged', async () => {
  const res = await worker.fetch(new Request('https://app.example/api/health'), {});
  assert.equal(res.status, 500);
  assert.deepEqual(logged, []);
});

// The ClickUp client

test('clickup builds the address, the key and the body', async () => {
  const timeout = mock.method(AbortSignal, 'timeout');
  stubFetch(() => ({}));
  const res = await clickup(env, 'GET', '/list/201/task', { query: { page: 0, 'statuses[]': ['in progress', 'a&b'] } });
  assert.deepEqual(await res.json(), {});
  const { url, init } = asked[0];
  assert.equal(url.origin + url.pathname, 'https://api.clickup.com/api/v2/list/201/task');
  assert.deepEqual([...url.searchParams], [['page', '0'], ['statuses[]', 'in progress'], ['statuses[]', 'a&b']]);
  assert.equal(new Headers(init.headers).get('authorization'), KEY);
  assert.equal(init.redirect, 'manual');
  assert.equal(init.body, undefined);
  assert.deepEqual(timeout.mock.calls[0].arguments, [15_000]);
  assert.equal(init.signal, timeout.mock.calls[0].result);

  await clickup(env, 'POST', '/v3/workspaces/100/chat', { body: { a: 1 } });
  const second = asked[1];
  assert.equal(second.url.href, 'https://api.clickup.com/api/v3/workspaces/100/chat');
  assert.equal(second.init.method, 'POST');
  assert.equal(second.init.body, '{"a":1}');
  assert.equal(new Headers(second.init.headers).get('content-type'), 'application/json');
});

test('clickup names every failure by its code, without the key, the address or the body', async () => {
  const codes = {
    301: 'clickup_down', 302: 'clickup_down', 400: 'bad_request', 401: 'key_refused', 403: 'key_refused',
    404: 'not_found', 422: 'bad_request', 429: 'slow_down', 500: 'clickup_down', 503: 'clickup_down',
  };
  const failure = async () => {
    const error = await clickup(env, 'GET', '/list/201/task').then(() => null, (thrown) => thrown);
    assert.ok(error instanceof ClickUpError);
    const text = `${error.message} ${error.stack.split('\n')[0]} ${error.cause} ${JSON.stringify(error)}`;
    for (const hidden of [KEY, 'private', '201', 'api.clickup']) assert.ok(!text.includes(hidden), text);
    return error;
  };
  for (const [status, code] of Object.entries(codes)) {
    stubFetch(() => new Response(`private ${KEY}`, { status: Number(status), headers: { location: 'https://private.example' } }));
    const error = await failure();
    assert.deepEqual([error.code, error.status], [code, Number(status)]);
  }
  for (const name of ['TypeError', 'TimeoutError']) {
    stubFetch(() => { throw Object.assign(new Error(`private ${KEY}`), { name }); });
    const error = await failure();
    assert.deepEqual([error.code, error.status], ['clickup_down', null]);
  }
});

test('slow_down says how many seconds to wait', async () => {
  mock.method(Date, 'now', () => NOON + 500);
  const reset = String(NOON / 1000 + 40);
  const cases = [
    [{ 'retry-after': '12', 'x-ratelimit-reset': reset }, 12],
    [{ 'x-ratelimit-reset': reset }, 40],
    [{ 'x-ratelimit-reset': String(NOON / 1000 - 5) }, 1],
    [{ 'retry-after': 'soon' }, 60],
    [{}, 60],
  ];
  for (const [headers, retryAfter] of cases) {
    stubFetch(() => new Response('', { status: 429, headers }));
    await assert.rejects(clickup(env, 'GET', '/team'), { code: 'slow_down', status: 429, retryAfter });
  }
});
