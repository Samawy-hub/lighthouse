import { test } from 'node:test';
import assert from 'node:assert/strict';
import { guardWrite, json, fail } from '../src/guard.js';
import { readConfig, listByKey, listsOfKind, NotSetUp } from '../src/config.js';

const APP = 'https://app.example';
const own = { Origin: APP, 'Sec-Fetch-Site': 'same-origin', 'Content-Type': 'application/json' };

function guard(changes = {}, env = { APP_ORIGIN: APP }) {
  const headers = Object.entries({ ...own, ...changes }).filter(([, value]) => value !== undefined);
  return guardWrite(new Request(`${APP}/api/message`, { method: 'POST', headers, body: '{}' }), env);
}

test('a write from the app itself passes', () => {
  assert.equal(guard(), null);
  assert.equal(guard({ 'Content-Type': 'application/json; charset=utf-8' }), null);
  assert.equal(guard({ 'Content-Type': 'Application/JSON' }), null);
});

test('a write from anywhere else is refused', async () => {
  const cases = [
    { Origin: 'https://evil.example' }, { Origin: undefined }, { Origin: 'null' }, { Origin: `${APP}/` },
    { Origin: `${APP}.evil.example` }, { Origin: 'http://app.example' },
    { 'Sec-Fetch-Site': 'cross-site' }, { 'Sec-Fetch-Site': 'same-site' }, { 'Sec-Fetch-Site': 'none' },
    { 'Sec-Fetch-Site': undefined },
  ];
  for (const changes of cases) {
    const res = guard(changes);
    assert.equal(res?.status, 403, JSON.stringify(changes));
    assert.deepEqual(await res.json(), { error: { code: 'refused' } });
  }
  assert.equal(guard({ Origin: undefined }, {}).status, 403, 'no APP_ORIGIN');
});

test('a write that is not JSON is refused', () => {
  for (const type of ['text/plain', 'text/plain; application/json', 'application/jsonp', 'application/x-www-form-urlencoded', '']) {
    assert.equal(guard({ 'Content-Type': type })?.status, 415, type);
  }
  const bare = new Request(`${APP}/api/message`, { method: 'POST', headers: { Origin: APP, 'Sec-Fetch-Site': 'same-origin' } });
  assert.equal(guardWrite(bare, { APP_ORIGIN: APP }).status, 415);
});

test('json and fail answer with the agreed codes and are never stored', async () => {
  const ok = json(200, { a: 1 });
  assert.equal(ok.status, 200);
  assert.match(ok.headers.get('content-type'), /^application\/json/);
  assert.equal(ok.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await ok.json(), { a: 1 });

  const statuses = {
    signed_out: 401, refused: 403, bad_request: 400, not_found: 404, conflict: 409,
    slow_down: 429, key_refused: 502, clickup_down: 502, not_set_up: 500,
  };
  for (const [code, status] of Object.entries(statuses)) {
    const res = fail(code);
    assert.equal(res.status, status, code);
    assert.equal(res.headers.get('cache-control'), 'no-store');
    assert.deepEqual(await res.json(), { error: { code } });
  }
  assert.deepEqual(await fail('slow_down', { retryAfter: 40 }).json(), { error: { code: 'slow_down', retryAfter: 40 } });
});

const FIELDS = ['action', 'project', 'bookTitle', 'leaveStart', 'leaveEnd', 'homeDate', 'leaveType', 'supervisor'];

function goodConfig() {
  return {
    team: '100',
    owner: '1',
    people: ['1', '2'],
    fields: Object.fromEntries(FIELDS.map((name) => [name, `field-${name}`])),
    lists: [
      { key: 'covers', id: '201', name: 'Covers', kind: 'services', waiting: [] },
      { key: 'layout', id: '202', name: 'Layout', kind: 'services', waiting: ['backlog'] },
      { key: 'leave', id: '203', name: 'Leave', kind: 'leave', waiting: [] },
    ],
  };
}
const envWith = (config) => ({ CLICKUP_API_KEY: 'pk_test_key', CLICKUP_CONFIG: JSON.stringify(config) });

test('readConfig returns a good configuration', () => {
  const config = readConfig(envWith(goodConfig()));
  assert.deepEqual(config, goodConfig());
  assert.equal(listByKey(config, 'layout').id, '202');
  assert.equal(listByKey(config, 'nothing'), undefined);
  assert.deepEqual(listsOfKind(config, 'services').map((list) => list.key), ['covers', 'layout']);
  assert.deepEqual(listsOfKind(config, 'books'), []);
  for (const kind of ['books', 'services', 'projects', 'counts', 'leave', 'home']) {
    const other = goodConfig();
    other.lists[0].kind = kind;
    assert.equal(readConfig(envWith(other)).lists[0].kind, kind);
  }
});

test('readConfig refuses anything missing or of the wrong kind', () => {
  const changes = {
    team: (c) => { delete c.team; },
    'team as a number': (c) => { c.team = 100; },
    owner: (c) => { c.owner = ' '; },
    people: (c) => { delete c.people; },
    'a person as a number': (c) => { c.people = [1]; },
    fields: (c) => { delete c.fields; },
    lists: (c) => { delete c.lists; },
    'no lists': (c) => { c.lists = []; },
    'an empty list': (c) => { c.lists[0] = null; },
    'unknown kind': (c) => { c.lists[0].kind = 'other'; },
    'inherited kind': (c) => { c.lists[0].kind = 'constructor'; },
    'no waiting': (c) => { delete c.lists[0].waiting; },
    'waiting as text': (c) => { c.lists[0].waiting = 'backlog'; },
    'waiting with a number': (c) => { c.lists[0].waiting = [1]; },
    'the same key twice': (c) => { c.lists[1].key = 'covers'; },
  };
  for (const name of FIELDS) changes[`field ${name}`] = (c) => { delete c.fields[name]; };
  for (const name of ['key', 'id', 'name']) changes[`list ${name}`] = (c) => { delete c.lists[0][name]; };
  for (const [name, change] of Object.entries(changes)) {
    const config = goodConfig();
    change(config);
    assert.throws(() => readConfig(envWith(config)), NotSetUp, name);
  }
  for (const text of [undefined, '', 'null', '[]', '"text"']) {
    assert.throws(() => readConfig({ ...envWith(goodConfig()), CLICKUP_CONFIG: text }), NotSetUp, String(text));
  }
  for (const key of [undefined, '', ' ']) {
    assert.throws(() => readConfig({ ...envWith(goodConfig()), CLICKUP_API_KEY: key }), NotSetUp);
  }
});

test('NotSetUp never holds a value', () => {
  const hidden = 'hidden-value';
  const wrongKind = goodConfig();
  wrongKind.lists[0].kind = hidden;
  const sameKey = goodConfig();
  sameKey.lists[0].key = sameKey.lists[1].key = hidden;
  for (const text of [hidden, `{"team": ${hidden}}`, JSON.stringify(wrongKind), JSON.stringify(sameKey)]) {
    assert.throws(() => readConfig({ CLICKUP_API_KEY: hidden, CLICKUP_CONFIG: text }), (error) => {
      assert.ok(error instanceof NotSetUp);
      assert.ok(!`${error.message} ${error.stack} ${error.cause}`.includes(hidden));
      return true;
    });
  }
});
