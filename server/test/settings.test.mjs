import { test, beforeEach, afterEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import { openD1 } from './d1.mjs';
import { openSession, SIGN_IN } from './session.mjs';
import { withDefaults } from '../../src/rules/settings.js';
import worker from '../src/index.js';

const APP = 'https://app.example';
const KEY = 'pk_test_invented';
const NOW = Date.parse('2026-12-20T10:00Z');
const OWNER = '770001';
const NOUR = '770002';
const NEW = '770003'; // in the workspace, not in the settings yet
const GONE = '770004'; // saved, no longer in the workspace
const STRANGER = '770009';
const FIELDS = ['action', 'project', 'bookTitle', 'leaveStart', 'leaveEnd', 'homeDate', 'leaveType', 'supervisor'];
const CONFIG = {
  team: '880100',
  owner: OWNER,
  people: [OWNER, NOUR],
  fields: Object.fromEntries(FIELDS.map((name) => [name, `field-${name}`])),
  lists: [{ key: 'covers', id: '990201', name: 'Covers', kind: 'services', waiting: [] }],
};
const OWN = { Origin: APP, 'Sec-Fetch-Site': 'same-origin', 'Content-Type': 'application/json' };

const realFetch = globalThis.fetch;
let cookie;
let env;
let asked;
let teams;

beforeEach(async () => {
  mock.timers.enable({ apis: ['Date'], now: NOW });
  env = {
    ...SIGN_IN, DB: openD1(), CLICKUP_API_KEY: KEY, CLICKUP_CONFIG: JSON.stringify(CONFIG),
  };
  cookie = await openSession(env);
  asked = [];
  const members = [OWNER, NOUR, NEW].map((id) => ({ user: { id: Number(id), username: 'Invented Person' } }));
  teams = () => Response.json({ teams: [{ id: CONFIG.team, members }] });
  globalThis.fetch = async (address, init) => {
    asked.push(`${init.method} ${new URL(address).pathname}`);
    return teams();
  };
});

afterEach(() => {
  mock.restoreAll();
  mock.timers.reset();
  globalThis.fetch = realFetch;
});

const PEOPLE = { [OWNER]: { show: true }, [NOUR]: { show: true }, [GONE]: { show: true } };
const settings = (more = {}) => withDefaults({ people: PEOPLE, ...more });

async function put(body, headers = { ...OWN, Cookie: cookie }) {
  const text = typeof body === 'string' ? body : JSON.stringify(body);
  const res = await worker.fetch(new Request(`${APP}/api/settings`, { method: 'PUT', headers, body: text }), env);
  return { status: res.status, body: await res.json() };
}

const saveRow = (version = 1, body = settings()) => env.DB
  .prepare('INSERT INTO settings (id, body, version) VALUES (1, ?, ?)').bind(JSON.stringify(body), version).run();

async function saved() {
  const row = await env.DB.prepare('SELECT body, version FROM settings').first();
  return row && { settings: JSON.parse(row.body), version: row.version };
}

const weekly = (hours) => settings({ hours: { weekly: hours } });

test('a save answers with the next version, first save included, and asks ClickUp nothing', async () => {
  const first = withDefaults({ people: { [OWNER]: { show: true }, [NOUR]: { show: true } } });
  assert.deepEqual(await put({ version: 0, settings: first }), { status: 200, body: { version: 1 } });
  assert.deepEqual(await saved(), { settings: first, version: 1 });
  const next = { ...first, hours: { ...first.hours, weekly: 35 } };
  assert.deepEqual(await put({ version: 1, settings: next }), { status: 200, body: { version: 2 } });
  assert.deepEqual(await saved(), { settings: next, version: 2 });
  assert.deepEqual(asked, []);
});

test('the page then reads what was saved', async () => {
  await saveRow();
  await put({ version: 1, settings: weekly(35) });
  const res = await worker.fetch(new Request(`${APP}/api/store`, { headers: { Cookie: cookie } }), env);
  const store = await res.json();
  assert.equal(store.settings.hours.weekly, 35);
  assert.equal(store.version, 2);
});

test('bad settings are refused with every path, and nothing is saved', async () => {
  await saveRow();
  const bad = settings();
  bad.hours.weekly = 200;
  bad.hours.workDays = [];
  bad.limits.services['Awaiting Client'] = 0;
  // withDefaults repairs working days, so the raw object is sent.
  const { status, body } = await put({ version: 1, settings: bad });
  assert.equal(status, 400);
  assert.equal(body.error.code, 'bad_request');
  assert.deepEqual(body.error.errors.map((error) => error.path), ['hours.weekly', 'hours.workDays', 'limits.services.Awaiting Client']);
  assert.ok(body.error.errors.every((error) => typeof error.reason === 'string' && error.reason));
  assert.deepEqual(await saved(), { settings: settings(), version: 1 });
});

test('the old sick number, saved or sent, is accepted and checked, and is gone after the save; the rest stays', async () => {
  const now = settings({ hours: { weekly: 28 }, texts: { check: { f: 'أهلا' } } });
  now.people[NOUR] = { ...now.people[NOUR], nameAr: 'نور', form: 'f', annual: 40, home: 3 };
  const old = structuredClone(now);
  for (const person of Object.values(old.people)) person.sick = 0;
  await saveRow(1, old);
  const read = await worker.fetch(new Request(`${APP}/api/store`, { headers: { Cookie: cookie } }), env);
  assert.deepEqual((await read.json()).settings, now);

  assert.deepEqual(await put({ version: 1, settings: old }), { status: 200, body: { version: 2 } });
  assert.deepEqual(await saved(), { settings: now, version: 2 });

  old.people[NOUR].sick = 400;
  const refused = await put({ version: 2, settings: old });
  assert.equal(refused.status, 400);
  assert.deepEqual(refused.body.error.errors.map((error) => error.path), [`people.${NOUR}.sick`]);
});

test('on break at once (0 minutes) is saved, and a time below 0 is refused', async () => {
  await saveRow();
  const live = (breakAfter) => ({ ...settings(), live: { breakAfter, finishedAfter: 60 } });
  const refused = await put({ version: 1, settings: live(-1) });
  assert.equal(refused.status, 400);
  assert.deepEqual(refused.body.error.errors.map((error) => error.path), ['live.breakAfter']);
  assert.equal((await put({ version: 1, settings: live(0) })).status, 200);
  assert.deepEqual((await saved()).settings.live, { breakAfter: 0, finishedAfter: 60 });
});

test('a body that is not {version, settings} is refused', async () => {
  await saveRow();
  const good = settings();
  for (const body of ['', 'not json', 'null', '[]', { settings: good }, { version: '1', settings: good }, { version: -1, settings: good },
    { version: 1.5, settings: good }, { version: 1 }, { version: 1, settings: null }]) {
    const answer = await put(body);
    assert.equal(answer.status, 400, JSON.stringify(body).slice(0, 40));
    assert.equal(answer.body.error.code, 'bad_request');
    assert.ok(Array.isArray(answer.body.error.errors) && answer.body.error.errors.length > 0);
  }
  assert.equal((await saved()).version, 1);
});

test('a body of up to 64 KB passes, counted in bytes, and a longer one is refused', async () => {
  await saveRow();
  const LIMIT = 64 * 1024;
  const fill = (text, bytes) => text + ' '.repeat(bytes - Buffer.byteLength(text));
  const text = JSON.stringify({ version: 1, settings: settings({ texts: { check: { f: 'أهلا' } } }) });
  assert.equal((await put(fill(text, LIMIT + 1))).status, 400);
  // Under the limit in characters, over it in bytes.
  const arabic = JSON.stringify({ version: 1, settings: settings(), note: 'ع'.repeat(33_000) });
  assert.ok(arabic.length < LIMIT);
  assert.equal((await put(arabic)).status, 400);
  assert.equal((await saved()).version, 1);
  assert.equal((await put(fill(text, LIMIT))).status, 200);
});

test('an old version is a conflict with the current settings, and nothing is saved', async () => {
  await saveRow(4, weekly(28));
  for (const version of [0, 3, 5]) {
    const { status, body } = await put({ version, settings: weekly(35) });
    assert.equal(status, 409);
    assert.deepEqual(body, { error: { code: 'conflict', settings: weekly(28), version: 4 } });
  }
  assert.deepEqual(await saved(), { settings: weekly(28), version: 4 });
});

test('a version from before the store was emptied is a conflict too', async () => {
  const { status, body } = await put({ version: 3, settings: weekly(35) });
  assert.equal(status, 409);
  assert.equal(body.error.version, 0);
  assert.deepEqual(Object.keys(body.error.settings.people), CONFIG.people);
  assert.equal(await saved(), null);
});

for (const start of [0, 1]) {
  test(`two saves at once from version ${start}: one wins, the other gets the winner's settings`, async () => {
    if (start) await saveRow(start);
    const people = { [OWNER]: { show: true }, [NOUR]: { show: true } };
    const one = withDefaults({ people, hours: { weekly: 20 } });
    const two = withDefaults({ people, hours: { weekly: 40 } });
    const answers = await Promise.all([one, two].map((body) => put({ version: start, settings: body })));
    assert.deepEqual(answers.map((answer) => answer.status).sort(), [200, 409]);
    const winner = answers[0].status === 200 ? one : two;
    assert.deepEqual(answers.find((answer) => answer.status === 409).body.error, { code: 'conflict', settings: winner, version: start + 1 });
    assert.deepEqual(await saved(), { settings: winner, version: start + 1 });
  });
}

test('the version is checked by the statement that saves: only one statement writes', async () => {
  await saveRow();
  const real = env.DB;
  const writes = [];
  env.DB = { ...real, prepare: (sql) => { if (!/^\s*SELECT/i.test(sql)) writes.push(sql); return real.prepare(sql); } };
  assert.equal((await put({ version: 1, settings: weekly(35) })).status, 200);
  assert.equal(writes.length, 1);
  assert.match(writes[0], /version/);
});

test('a new person in the workspace is saved after one look at it', async () => {
  await saveRow();
  const next = settings({ people: { ...PEOPLE, [NEW]: { show: true } } });
  assert.equal((await put({ version: 1, settings: next })).status, 200);
  assert.deepEqual(asked, ['GET /api/v2/team']);
  assert.equal((await saved()).settings.people[NEW].show, true);
});

test('a new person who is not in the workspace is refused by name of the path', async () => {
  await saveRow();
  const next = settings({ people: { ...PEOPLE, [NEW]: {}, [STRANGER]: { show: false } } });
  const { status, body } = await put({ version: 1, settings: next });
  assert.equal(status, 400);
  assert.equal(body.error.code, 'bad_request');
  assert.deepEqual(body.error.errors.map((error) => error.path), [`people.${STRANGER}`]);
  assert.equal((await saved()).version, 1);
});

test('someone saved who left the workspace blocks nothing', async () => {
  await saveRow();
  assert.equal((await put({ version: 1, settings: weekly(35) })).status, 200);
  const next = settings({ people: { ...PEOPLE, [NEW]: {} } });
  assert.equal((await put({ version: 2, settings: next })).status, 200, 'also beside a new person');
});

test('when the workspace cannot be read, a new person is not saved and the rest is', async () => {
  await saveRow();
  const next = settings({ people: { ...PEOPLE, [NEW]: {} } });
  const answers = [
    () => new Response('{}', { status: 500 }),
    () => new Response('{}', { status: 401 }),
    () => new Response('{}', { status: 429 }),
    () => { throw new TypeError('fetch failed'); },
    () => Response.json({ teams: [] }),
    () => Response.json({ teams: [{ id: CONFIG.team }] }),
  ];
  for (const answer of answers) {
    teams = answer;
    assert.deepEqual(await put({ version: 1, settings: next }), { status: 502, body: { error: { code: 'clickup_down' } } });
  }
  assert.equal((await saved()).version, 1);
  assert.equal((await put({ version: 1, settings: weekly(35) })).status, 200);
});

test('another origin, no session and a body that is not JSON are refused', async () => {
  await saveRow();
  const body = { version: 1, settings: weekly(35) };
  const session = { Cookie: cookie };
  assert.equal((await put(body, { ...OWN, ...session, Origin: 'https://evil.example' })).status, 403);
  assert.equal((await put(body, { ...OWN, ...session, 'Sec-Fetch-Site': 'cross-site' })).status, 403);
  assert.equal((await put(body, OWN)).status, 401);
  assert.equal((await put(body, { ...OWN, ...session, 'Content-Type': 'text/plain' })).status, 415);
  assert.equal((await saved()).version, 1);
  assert.deepEqual(asked, []);
});

test('what is not a setting is dropped', async () => {
  await saveRow();
  assert.equal((await put({ version: 1, settings: { ...settings(), extra: 'x' } })).status, 200);
  assert.equal('extra' in (await saved()).settings, false);
});

// Trial days of the rules. NOW is Sunday, 12:00 in Cairo.

const trials = async () => Object.fromEntries((await env.DB.prepare('SELECT rule, day FROM rule_trials').all()).results
  .map(({ rule, day }) => [rule, day]));
const at = (minutes, more) => ({ on: true, at: minutes, ...more });
const ruled = (rules) => settings({ rules: { on: true, ...rules } });

test('a rule switched on gets its trial day: today while its time is ahead, else the next working day', async () => {
  await saveRow();
  mock.timers.setTime(Date.parse('2026-12-20T09:00Z')); // 11:00
  assert.equal((await put({ version: 1, settings: ruled({ seen: at(630), reminder: at(720) }) })).status, 200);
  assert.deepEqual(await trials(), { seen: '2026-12-21', reminder: '2026-12-20' });
});

test('on means the main switch and its own: the main switch starts a trial for every rule that is on', async () => {
  await saveRow();
  await put({ version: 1, settings: settings({ rules: { on: false, seen: at(630) } }) });
  await put({ version: 2, settings: settings({ rules: { on: true, seen: { on: false } } }) });
  assert.deepEqual(await trials(), {});
  await put({ version: 3, settings: ruled({ seen: at(630), stuck: at(780) }) });
  assert.deepEqual(await trials(), { seen: '2026-12-21', stuck: '2026-12-20' });
});

/** Saves these settings over the last ones, `minutes` after 12:00 on the Sunday. */
async function putNext(body, minutes = 0) {
  mock.timers.setTime(NOW + minutes * 60_000);
  assert.equal((await put({ version: (await saved()).version, settings: body })).status, 200);
}

const setTrial = (rule, day) => env.DB.prepare('INSERT OR REPLACE INTO rule_trials (rule, day) VALUES (?, ?)').bind(rule, day).run();

/** Notes that the rule has run today, and gives a look at whether that is still noted. */
async function markRun(rule) {
  await env.DB.batch([
    env.DB.prepare("INSERT INTO rule_checks (rule, day, user_id) VALUES (?, '2026-12-20', ?)").bind(rule, NOUR),
    env.DB.prepare('INSERT INTO jobs (name, last_ok) VALUES (?, ?)').bind(`rule:${rule}`, NOW),
  ]);
  const count = (table) => env.DB.prepare(`SELECT COUNT(*) AS n FROM ${table}`).first('n');
  return async () => [await count('rule_checks'), await count('jobs')];
}

test('off and on again is a new trial; preparing it, another text or person is not', async () => {
  await saveRow();
  await putNext(ruled({ seen: at(840) }));
  assert.deepEqual(await trials(), { seen: '2026-12-20' });
  const marks = await markRun('seen');
  // At 14:30, when a trial worked out again would be tomorrow.
  await putNext(ruled({ seen: at(840, { mode: 'prepared' }) }), 150);
  await putNext({ ...ruled({ seen: at(840, { mode: 'prepared' }) }), texts: { check: { f: 'x' } }, people: { ...PEOPLE, [NOUR]: { show: false } } }, 150);
  assert.deepEqual([await trials(), await marks()], [{ seen: '2026-12-20' }, [1, 1]]);
  await putNext(ruled({ seen: { on: false } }), 150);
  assert.deepEqual(await trials(), { seen: '2026-12-20' });
  await putNext(ruled({ seen: at(840) }), 150);
  assert.deepEqual([await trials(), await marks()], [{ seen: '2026-12-21' }, [0, 0]]);
});

test('a prepared rule that is to send by itself starts its trial again; the other way round it does not', async () => {
  const both = (mode) => ruled({ seen: at(630, { mode }), stuck: at(780, { mode }) });
  await saveRow(1, both('prepared'));
  await setTrial('seen', '2026-12-17');
  await setTrial('stuck', '2026-12-20');
  const marks = await markRun('seen');
  await putNext(both('auto'));
  assert.deepEqual([await trials(), await marks()], [{ seen: '2026-12-21', stuck: '2026-12-20' }, [0, 0]]);
  await setTrial('seen', '2026-12-17');
  await putNext(both('prepared'), 120);
  assert.deepEqual(await trials(), { seen: '2026-12-17', stuck: '2026-12-20' });
  await putNext(both('auto'), 120); // 14:00: the time of both is over
  assert.deepEqual(await trials(), { seen: '2026-12-21', stuck: '2026-12-21' });
});

test('the main switch off and on again is a new trial for a rule that stayed on', async () => {
  await saveRow(1, ruled({ seen: at(630) }));
  await setTrial('seen', '2026-12-17');
  await putNext(settings({ rules: { on: false, seen: at(630) } }));
  assert.deepEqual(await trials(), { seen: '2026-12-17' });
  await putNext(ruled({ seen: at(630) }));
  assert.deepEqual(await trials(), { seen: '2026-12-21' });
});

test('a time moved before the trial was seen works the trial day out again, and begins the day anew', async () => {
  await saveRow();
  await putNext(ruled({ seen: at(840), stuck: at(840) }));
  const marks = await markRun('seen');
  await putNext(ruled({ seen: at(630), stuck: at(840) }), 60); // at 13:00, from 14:00 to 10:30
  assert.deepEqual([await trials(), await marks()], [{ seen: '2026-12-21', stuck: '2026-12-20' }, [0, 0]]);
  await putNext(ruled({ seen: at(870), stuck: at(840) }), 60);
  assert.deepEqual(await trials(), { seen: '2026-12-20', stuck: '2026-12-20' });
});

test('another weekday, a holiday or other work days before the trial work its day out again', async () => {
  await saveRow();
  const behind = (weekday, more) => settings({ rules: { on: true, behind: at(660, { weekday }) }, ...more });
  await putNext(behind(3));
  assert.deepEqual(await trials(), { behind: '2026-12-23' });
  await putNext(behind(2));
  assert.deepEqual(await trials(), { behind: '2026-12-22' });
  await putNext(behind(2, { holidays: [{ day: '2026-12-22', name: 'Invented' }] }));
  assert.deepEqual(await trials(), { behind: '2026-12-29' });
  await putNext(behind(2));
  assert.deepEqual(await trials(), { behind: '2026-12-22' });
  await putNext(behind(2, { hours: { workDays: [0, 1, 3, 4] } }));
  assert.deepEqual(await trials(), { behind: null }); // it can never run
  await putNext(behind(2));
  assert.deepEqual(await trials(), { behind: '2026-12-22' });
});

test('a holiday added on the trial day itself moves the trial', async () => {
  await saveRow();
  await putNext(ruled({ seen: at(840) }));
  await putNext({ ...ruled({ seen: at(840) }), holidays: [{ day: '2026-12-20', name: 'Invented' }] }, 30);
  assert.deepEqual(await trials(), { seen: '2026-12-21' });
});

test('a rule that has had its trial keeps it, whatever changes', async () => {
  await saveRow(1, ruled({ seen: at(630), behind: at(660) }));
  await setTrial('seen', '2026-12-17');
  await setTrial('behind', '2026-12-16');
  const marks = await markRun('seen');
  const next = ruled({ seen: at(840), behind: at(700, { weekday: 1 }) });
  await putNext({ ...next, holidays: [{ day: '2026-12-21', name: 'Invented' }], hours: { ...next.hours, workDays: [0, 1, 2] } });
  assert.deepEqual([await trials(), await marks()], [{ seen: '2026-12-17', behind: '2026-12-16' }, [1, 1]]);
});

test('a rule that is on without a trial day gets one with the next save', async () => {
  await saveRow(1, ruled({ seen: at(630) }));
  await putNext(ruled({ seen: at(630) }));
  assert.deepEqual(await trials(), { seen: '2026-12-21' });
});

test('a rule finished today and switched on again for later today starts its day anew', async () => {
  await saveRow();
  const check = env.DB.prepare('INSERT INTO rule_checks (rule, day, user_id) VALUES (?, ?, ?)');
  const job = env.DB.prepare('INSERT INTO jobs (name, last_ok) VALUES (?, ?)');
  await env.DB.batch([
    check.bind('seen', '2026-12-20', NOUR), check.bind('seen', '2026-12-17', NOUR), check.bind('stuck', '2026-12-20', NOUR),
    job.bind('rule:seen', NOW), job.bind('rule:reminder', NOW),
  ]);
  await put({ version: 1, settings: ruled({ seen: at(840) }) });
  assert.deepEqual(await trials(), { seen: '2026-12-20' });
  const { results: checks } = await env.DB.prepare('SELECT rule, day FROM rule_checks ORDER BY rule').all();
  assert.deepEqual(checks, [{ rule: 'seen', day: '2026-12-17' }, { rule: 'stuck', day: '2026-12-20' }]);
  assert.deepEqual((await env.DB.prepare('SELECT name FROM jobs').all()).results, [{ name: 'rule:reminder' }]);
});

test('a save that loses changes no trial', async () => {
  await saveRow(4);
  assert.equal((await put({ version: 3, settings: ruled({ seen: at(630) }) })).status, 409);
  assert.deepEqual(await trials(), {});
  const both = [ruled({ seen: at(630) }), ruled({ stuck: at(630) })];
  const answers = await Promise.all(both.map((body) => put({ version: 4, settings: body })));
  assert.deepEqual(answers.map(({ status }) => status).sort(), [200, 409]);
  const winner = answers[0].status === 200 ? 'seen' : 'stuck';
  assert.deepEqual(await trials(), { [winner]: '2026-12-21' });
});

test('a save that loses after its version was checked changes no trial, no check and no job', async () => {
  await saveRow();
  await env.DB.batch([
    env.DB.prepare("INSERT INTO rule_trials (rule, day) VALUES ('seen', '2026-12-10')"),
    env.DB.prepare("INSERT INTO rule_checks (rule, day, user_id) VALUES ('seen', '2026-12-20', ?)").bind(NOUR),
    env.DB.prepare("INSERT INTO jobs (name, last_ok) VALUES ('rule:seen', 1)"),
  ]);
  const workspace = teams;
  teams = async () => {
    await env.DB.prepare('UPDATE settings SET version = 2').run(); // the other device saves meanwhile
    return workspace();
  };
  const next = settings({ people: { ...PEOPLE, [NEW]: {} }, rules: { on: true, seen: at(630) } });
  assert.equal((await put({ version: 1, settings: next })).status, 409);
  assert.deepEqual(await trials(), { seen: '2026-12-10' });
  for (const table of ['rule_checks', 'jobs']) assert.equal(await env.DB.prepare(`SELECT COUNT(*) AS n FROM ${table}`).first('n'), 1);
});

test('the trial day and the settings are saved together or not at all', async () => {
  await saveRow();
  await env.DB.prepare("CREATE TRIGGER no_save BEFORE UPDATE ON settings BEGIN SELECT RAISE(ABORT, 'no'); END").run();
  mock.method(console, 'log', () => {});
  assert.equal((await put({ version: 1, settings: ruled({ seen: at(630) }) })).status, 502);
  assert.deepEqual(await trials(), {});
});
