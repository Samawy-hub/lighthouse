import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openD1 } from './d1.mjs';
import { latestActions } from '../src/store.js';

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
    action_history: ['task_id', 'list_key', 'action', 'first_seen', 'exact'],
    counts: ['list_key', 'status', 'count', 'day'],
    jobs: ['name', 'last_ok', 'last_error'],
    dismissed_days: ['user_id', 'day'],
    skips: ['user_id', 'day', 'rule'],
    rule_trials: ['rule', 'day'],
    writes: ['id', 'kind', 'user_id', 'task_id', 'rule', 'trial', 'state', 'error', 'day', 'created_at', 'done_at'],
    leave_locks: ['user_id', 'day', 'write_id', 'created_at'],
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
