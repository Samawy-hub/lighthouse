import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openD1 } from './d1.mjs';
import { claimWrite, latestActions, readStore } from '../src/store.js';

const JOB = 'INSERT INTO jobs (name, last_ok, last_error) VALUES (?, ?, ?)';
const ACTION = 'INSERT INTO action_history (task_id, list_key, action, first_seen, exact) VALUES (?, ?, ?, ?, ?)';

test('the stand-in answers in the shapes of D1', async () => {
  const db = openD1();
  const written = await db.prepare(JOB).bind('a', 5, null).run();
  assert.deepEqual(written, { success: true, results: [], meta: { changes: 1 } });
  const read = await db.prepare('SELECT * FROM jobs WHERE name = ?').bind('a').all();
  assert.deepEqual(read, { success: true, results: [{ name: 'a', last_ok: 5, last_error: null }], meta: { changes: 0 } });
  assert.deepEqual(await db.prepare('SELECT name FROM jobs').first(), { name: 'a' });
  assert.equal(await db.prepare('SELECT last_ok FROM jobs').first('last_ok'), 5);
  assert.equal(await db.prepare('SELECT * FROM jobs WHERE name = ?').bind('b').first(), null);
});

test('the stand-in refuses what D1 refuses', async () => {
  const db = openD1();
  assert.throws(() => db.prepare(JOB).bind('a', undefined, null), /D1_TYPE_ERROR/);
  await assert.rejects(db.prepare(JOB).bind('a').run(), /D1_ERROR/);
  await assert.rejects(db.prepare('SELECT * FROM nothing').all(), /D1_ERROR/);
});

test('a batch is written wholly or not at all', async () => {
  const db = openD1();
  const add = (name) => db.prepare(JOB).bind(name, 1, null);
  await assert.rejects(db.batch([add('a'), add('b'), add('a')]), /D1_ERROR/);
  assert.equal(await db.prepare('SELECT COUNT(*) AS n FROM jobs').first('n'), 0);
  const results = await db.batch([add('a'), db.prepare('SELECT name FROM jobs')]);
  assert.deepEqual(results.map((result) => result.results), [[], [{ name: 'a' }]]);
});

test('the migration makes every table of the plan', async () => {
  const db = openD1();
  const columns = {
    settings: ['id', 'body', 'version'],
    sessions: ['token_hash', 'email', 'expires_at'],
    action_history: ['task_id', 'list_key', 'action', 'first_seen', 'exact'],
    counts: ['list_key', 'status', 'count', 'day'],
    jobs: ['name', 'last_ok', 'last_error'],
    dismissed_days: ['user_id', 'day'],
    skips: ['user_id', 'day', 'rule'],
    rule_trials: ['rule', 'day'],
    writes: ['id', 'kind', 'user_id', 'task_id', 'rule', 'trial', 'state', 'error', 'day', 'created_at', 'done_at', 'press_id'],
    leave_locks: ['user_id', 'day', 'write_id', 'created_at'],
    rule_checks: ['rule', 'day', 'user_id'],
    idle_services: ['list_key', 'task_ids'],
  };
  const tables = (await db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all()).results;
  assert.deepEqual(tables.map((table) => table.name).sort(), Object.keys(columns).sort());
  for (const [table, names] of Object.entries(columns)) {
    const { results } = await db.prepare(`SELECT name FROM pragma_table_info('${table}')`).all();
    assert.deepEqual(results.map((column) => column.name), names, table);
  }
  const settings = (id) => db.prepare('INSERT INTO settings (id, body, version) VALUES (?, ?, ?)').bind(id, '{}', 1).run();
  await settings(1);
  await assert.rejects(settings(2), /D1_ERROR/, 'settings holds one row');
});

test('latestActions gives the newest row of each task', async () => {
  const db = openD1();
  assert.deepEqual(await latestActions(db), []);
  const add = (...values) => db.prepare(ACTION).bind(...values);
  await db.batch([
    add('t1', 'covers', 'Awaiting Client', 200, 1),
    add('t1', 'covers', 'Working on it', 100, 0),
    add('t2', 'covers', '', 100, 0),
    add('t3', 'covers', 'Approved', 100, 0),
    add('t3', 'layout', null, 300, 1),
  ]);
  const rows = (await latestActions(db)).sort((a, b) => a.task_id.localeCompare(b.task_id));
  assert.deepEqual(rows, [
    { task_id: 't1', list_key: 'covers', action: 'Awaiting Client', first_seen: 200, exact: 1 },
    { task_id: 't2', list_key: 'covers', action: '', first_seen: 100, exact: 0 },
    { task_id: 't3', list_key: 'layout', action: null, first_seen: 300, exact: 1 },
  ]);
});

test('readStore gives everything the page needs, in one batch', async () => {
  const db = openD1();
  const NOW = 1_000_000;
  const insert = (table, row) => db.prepare(
    `INSERT INTO ${table} (${Object.keys(row)}) VALUES (${Object.keys(row).map(() => '?')})`,
  ).bind(...Object.values(row));
  const action = { task_id: 't1', list_key: 'covers', action: 'Approved', first_seen: 200, exact: 1 };
  const count = { list_key: 'scans', status: 'backlog', count: 7, day: '2026-12-20' };
  const job = { name: 'actions:covers', last_ok: 5, last_error: 'slow_down' };
  const message = { id: 'w1', kind: 'message', user_id: '2', task_id: null, rule: 'seen', trial: 1, state: 'failed', created_at: NOW };
  const log = { id: 'w2', kind: 'leave_log', user_id: '1', task_id: 'l1', rule: null, trial: 0, state: 'sent', created_at: NOW + 1 };
  await db.batch([
    insert('settings', { id: 1, body: '{"hiddenLists":["scans"]}', version: 3 }),
    insert('action_history', { ...action, action: 'Working on it', first_seen: 100 }),
    insert('action_history', action),
    insert('counts', count),
    insert('jobs', job),
    insert('dismissed_days', { user_id: '1', day: '2026-12-17' }),
    insert('skips', { user_id: '1', day: '2026-12-19', rule: '' }),
    insert('skips', { user_id: '1', day: '2026-12-20', rule: '' }),
    insert('rule_trials', { rule: 'seen', day: '2026-12-21' }),
    insert('rule_checks', { rule: 'seen', day: '2026-12-19', user_id: '1' }),
    insert('rule_checks', { rule: 'seen', day: '2026-12-20', user_id: '1' }),
    insert('writes', { ...message, error: 'private text', day: '2026-12-20', done_at: NOW + 9 }),
    insert('writes', log),
    insert('writes', { ...message, id: 'w0', created_at: NOW - 1 }),
    insert('writes', { ...log, id: 'old', task_id: 'l0', created_at: 1 }),
    insert('writes', { ...log, id: 'f', task_id: 'l2', state: 'failed', created_at: 2 }),
    insert('writes', { ...log, id: 'u', task_id: 'l3', state: 'unknown', created_at: 3 }),
    insert('writes', { ...log, id: 'a', task_id: 'l4', kind: 'leave_answer', created_at: 4 }),
  ]);

  // Only a batch may run: a statement run on its own would be one more trip to the store.
  const alone = async () => { throw new Error('run on its own'); };
  const guarded = (one) => ({ ...one, bind: (...values) => guarded(one.bind(...values)), run: alone, all: alone, first: alone });
  let batches = 0;
  const watched = {
    prepare: (sql) => guarded(db.prepare(sql)),
    batch: (statements) => { batches += 1; return db.batch(statements); },
  };
  const store = await readStore(watched, { today: '2026-12-20', writesFrom: NOW });
  assert.equal(batches, 1);
  assert.deepEqual(store, {
    saved: { hiddenLists: ['scans'] },
    version: 3,
    actions: [action],
    counts: [count],
    jobs: [job],
    dismissed: [{ user: '1', day: '2026-12-17' }],
    skips: [{ user: '1', day: '2026-12-20', rule: '' }],
    trials: [{ rule: 'seen', day: '2026-12-21' }],
    checks: [{ rule: 'seen', day: '2026-12-20', user: '1' }],
    writes: [
      { id: 'w1', kind: 'message', user: '2', taskId: null, rule: 'seen', trial: true, state: 'failed', at: NOW },
      { id: 'w2', kind: 'leave_log', user: '1', taskId: 'l1', rule: null, trial: false, state: 'sent', at: NOW + 1 },
    ],
    loggedLeaveIds: ['l0', 'l1'],
  });
});

test('readStore on an empty store has no saved settings and version 0', async () => {
  const { saved, version } = await readStore(openD1(), { today: '2026-12-20', writesFrom: 0 });
  assert.equal(saved, null);
  assert.equal(version, 0);
});

test('only a failed write of a rule is taken over, with the new time and without the old error', async () => {
  const db = openD1();
  const add = db.prepare(`INSERT INTO writes (id, kind, user_id, rule, trial, state, error, day, created_at, done_at)
    VALUES (?, 'message', '1', ?, ?, ?, 'clickup_down', '2026-12-20', 5, 6)`);
  const claim = (id, rule, more) => claimWrite(db, {
    id, kind: 'message', user: '1', taskId: null, rule, trial: id.startsWith('trial'), day: '2026-12-21', now: 100, ...more,
  });
  const rowOf = (id) => db.prepare('SELECT state, error, day, created_at, done_at FROM writes WHERE id = ?').bind(id).first();
  for (const [id, rule] of [['rule-1', 'seen'], ['trial-1', 'seen'], ['press-1', null]]) {
    for (const state of ['pending', 'sent', 'unknown', 'failed']) {
      await db.prepare('DELETE FROM writes').run();
      await add.bind(id, rule, id.startsWith('trial') ? 1 : 0, state).run();
      const got = await claim(id, rule);
      if (state === 'failed' && rule) {
        assert.equal(got, null, id);
        assert.deepEqual(await rowOf(id), { state: 'pending', error: null, day: '2026-12-21', created_at: 100, done_at: null });
        assert.equal((await claim(id, rule)).state, 'pending', 'taken over once');
      } else {
        assert.deepEqual([got.state, got.at], [state, 5], `${id} ${state}`);
        assert.equal((await rowOf(id)).state, state);
      }
    }
  }
});

test('a write keeps the press it came from, and one that is taken over holds the new press', async () => {
  const db = openD1();
  const claim = (press) => claimWrite(db, {
    id: 'rule-1', kind: 'message', user: '1', taskId: null, rule: 'seen', trial: false, day: '2026-12-20', now: 100, press,
  });
  assert.equal(await claim('press-a'), null);
  assert.equal((await claim('press-b')).press, 'press-a');
  await db.prepare("UPDATE writes SET state = 'failed'").run();
  assert.equal(await claim('press-b'), null);
  assert.equal((await claim('press-a')).press, 'press-b');
  await db.prepare("UPDATE writes SET state = 'failed'").run();
  assert.equal((await claim('press-b')).state, 'failed', 'the same press does not go again');
  assert.equal(await claim(null), null, 'a scheduled run may');
  await db.prepare("UPDATE writes SET state = 'failed'").run();
  assert.equal(await claim('press-b'), null);
});

test('a failed write of a rule is not taken over once another message counts; a reminder is none', async () => {
  const db = openD1();
  const add = db.prepare("INSERT INTO writes (id, kind, user_id, rule, trial, state, created_at) VALUES (?, 'message', '1', ?, 0, ?, 5)");
  const claim = () => claimWrite(db, {
    id: 'rule-1', kind: 'message', user: '1', taskId: null, rule: 'seen', trial: false, day: '2026-12-20', now: 100, aloneSince: 5,
  });
  await add.bind('rule-1', 'seen', 'failed').run();
  await add.bind('press-1', null, 'sent').run();
  assert.deepEqual(await claim(), { isTaken: true });
  assert.equal(await db.prepare("SELECT state FROM writes WHERE id = 'rule-1'").first('state'), 'failed');
  await db.prepare("UPDATE writes SET rule = 'reminder' WHERE id = 'press-1'").run();
  assert.equal(await claim(), null);
});
