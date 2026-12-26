import { describe, expect, it } from 'vitest';
import { readLeave } from '../sources.js';
import { makeClock, makeMembers, makeMemoryDevice, makeRawLeave, makeRawTask, makeSources, makeStore, makeStubApi, START } from './fakes.js';

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const LISTS = ['books', 'services', 'projects', 'leave', 'home'];

/**
 * A page whose reads are copies. `server` may be changed: `age` (ms, or a function of source and params), `changes` come
 * with the next live answer only, `changesFrom` is null for 10 minutes back. `hold(name)` keeps the answers of 'live' or
 * of a source back until `release(name)`.
 */
function open({ server: first = {}, tasks = () => [], handlers = {}, device = makeMemoryDevice(), started = true } = {}) {
  const clock = makeClock();
  const server = { age: 0, changes: [], changesFrom: null, number: 0, ...first };
  const held = new Map();
  const hold = (name) => held.set(name, []);
  const release = async (name) => {
    const waiting = held.get(name);
    held.delete(name);
    waiting.forEach((go) => go());
    await clock.flush();
  };
  const pass = (name) => (held.has(name) ? new Promise((resolve) => { held.get(name).push(resolve); }) : null);

  const live = async () => {
    await pass('live');
    const now = clock.now();
    server.number += 1;
    const { changes } = server;
    server.changes = [];
    return structuredClone({
      version: `abcdef012345.${server.number}`, now, askAgainIn: 6000, day: '2026-12-20', users: ['101'],
      timers: { 101: null }, timersAt: { 101: now }, today: [], todayAt: now, todayUsers: ['101'],
      changes, changesAt: server.changesAt ?? now, changesFrom: server.changesFrom ?? now - 10 * MINUTE, error: null,
    });
  };
  const emitted = [];
  const page = makeSources({
    clock,
    device,
    onChange: (next) => emitted.push(next),
    storeData: makeStore({ peopleIds: ['101'] }),
    membersData: makeMembers(['101']),
    ageOf: (source, params) => (typeof server.age === 'function' ? server.age(source, params) : server.age),
    handlers: {
      live,
      tasks: async (params) => {
        await pass(`${params.key} ${params.page}`);
        const answer = tasks(params);
        return Array.isArray(answer) ? { tasks: answer, last_page: true } : answer;
      },
      ...handlers,
    },
  });
  if (started) page.sources.start();
  const snap = () => page.sources.snapshot();
  return {
    ...page,
    emitted,
    server,
    hold,
    release,
    device,
    data: () => snap().data,
    status: (name) => snap().status[name],
    reads: (source, key) => page.api.calls.filter((call) => call.source === source && (key === undefined || call.params.key === key)),
  };
}

const only = (key, ...found) => (params) => (params.key === key ? found : []);
const covers = (page) => page.data().tasks.covers.map(({ id, status }) => `${id} ${status}`);

describe('a full read that is a copy', () => {
  it('everything is as new as the copy, and new after a live answer that reaches back far enough', async () => {
    const page = open({
      server: { age: 4 * MINUTE },
      tasks: ({ key }) => (key === 'digitization' ? [makeRawTask('b', 'L-dig')] : key === 'leave' ? [makeRawLeave('lv')] : []),
      started: false,
    });
    page.hold('live');
    page.sources.start();
    await page.clock.flush();
    const then = START - 4 * MINUTE;
    for (const name of [...LISTS, 'members', 'older']) {
      expect(page.status(name), name).toMatchObject({ at: then, state: 'ok' });
      expect(page.device.saved.get(name).at, name).toBe(then);
    }
    expect(page.status('leave').from).toBeNull(); // what an earlier page wrote may be missing
    expect(page.data().lists.covers.at).toBe(then);
    expect(page.device.saved.get('lists').at).toBe(then);

    await page.release('live');
    for (const name of LISTS) expect(page.status(name), name).toMatchObject({ at: START, state: 'ok' });
    expect(page.status('leave').from).toBe(START);
    expect(page.status('members').at).toBe(then); // no live answer is about them
    expect(page.status('older').at).toBe(then);
    expect(page.reads('changes')).toEqual([]);
    page.sources.stop();
  });

  it('the next full read is an hour after the copy was read, and the one after a new read an hour later', async () => {
    const page = open({ server: { age: 4 * MINUTE } });
    await page.clock.flush();
    page.server.age = 0;
    const count = () => ['members', 'entries', 'tasks', 'list'].map((source) => page.reads(source).length);
    const before = count();
    await page.clock.advance(56 * MINUTE - 1);
    expect(count()).toEqual(before);
    await page.clock.advance(1);
    expect(count()).toEqual(before.map((n) => 2 * n));
    await page.clock.advance(HOUR - 1);
    expect(count()).toEqual(before.map((n) => 2 * n));
    page.sources.stop();
  });

  it('the oldest piece counts, in a list and among lists', async () => {
    const page = open({
      server: { age: (source, { page: n }) => (source === 'list' ? 20 * SECOND : 10 * SECOND * (n + 1)) },
      tasks: ({ key, page: n }) => ({ tasks: key === 'covers' ? [makeRawTask(`t${n}`, 'L-cov')] : [], last_page: n === 2 }),
      started: false,
    });
    page.hold('live');
    page.sources.start();
    await page.clock.flush();
    expect(page.status('services').at).toBe(START - 30 * SECOND);
    expect(page.status('books').at).toBe(START - 20 * SECOND);
    page.sources.stop();
  });

  it('a task that changed 5 minutes ago and is not in the copy from 4 minutes ago has not left the list', async () => {
    const page = open({ server: { age: 4 * MINUTE, changes: [makeRawTask('t', 'L-cov', { updatedAt: -5 * MINUTE })] } });
    await page.clock.flush();
    expect(covers(page)).toEqual(['t in progress']);
    page.sources.stop();
  });

  it('without an age all is as when it was read now', async () => {
    const page = open({ server: { age: undefined }, started: false });
    page.hold('live');
    page.sources.start();
    await page.clock.flush();
    for (const name of [...LISTS, 'members', 'older']) expect(page.status(name), name).toMatchObject({ at: START, state: 'ok' });
    page.sources.stop();
  });
});

describe('what changed since the copy', () => {
  const old = (id) => makeRawTask(id, 'L-cov', { updatedAt: -HOUR });
  const change = () => makeRawTask('t', 'L-cov', { status: 'qc', updatedAt: -2 * MINUTE });
  const twoPages = ({ key, page }) => {
    if (key !== 'covers') return [];
    return { tasks: page === 0 ? [old('t')] : [old('other')], last_page: page === 1 };
  };
  const both = ['other in progress', 't qc'];

  it('shows when the live answer comes before the lists', async () => {
    const page = open({ server: { age: 4 * MINUTE, changes: [change()] }, tasks: twoPages, started: false });
    page.hold('covers 0');
    page.sources.start();
    await page.clock.flush();
    expect(page.server.number).toBe(1);
    await page.release('covers 0');
    expect(covers(page).sort()).toEqual(both);
    await page.clock.advance(10 * MINUTE);
    expect(covers(page).sort()).toEqual(both);
    expect(page.reads('changes')).toEqual([]);
    page.sources.stop();
  });

  it('shows when the live answer comes after the lists', async () => {
    const page = open({ server: { age: 4 * MINUTE, changes: [change()] }, tasks: twoPages, started: false });
    page.hold('live');
    page.sources.start();
    await page.clock.flush();
    expect(covers(page).sort()).toEqual(['other in progress', 't in progress']);
    expect(page.status('services').at).toBe(START - 4 * MINUTE);
    await page.release('live');
    expect(covers(page).sort()).toEqual(both);
    expect(page.reads('changes')).toEqual([]);
    page.sources.stop();
  });

  it('shows when the live answer comes between two pages', async () => {
    const page = open({ server: { age: 4 * MINUTE, changes: [change()] }, tasks: twoPages, started: false });
    page.hold('live');
    page.hold('covers 1');
    page.sources.start();
    await page.clock.flush();
    await page.release('live');
    await page.release('covers 1');
    expect(covers(page).sort()).toEqual(both);
    expect(page.reads('changes')).toEqual([]);
    page.sources.stop();
  });

  for (const isLiveFirst of [true, false]) {
    it(`is looked for once when the live answers do not reach back to the copy (${isLiveFirst ? 'live first' : 'lists first'})`, async () => {
      const page = open({
        server: { age: 4 * MINUTE, changesFrom: START - MINUTE },
        tasks: only('covers', old('t')),
        handlers: { changes: () => new Promise((resolve) => { page.answerLook = () => resolve({ tasks: [change()], last_page: true }); }) },
        started: false,
      });
      if (!isLiveFirst) page.hold('live');
      else page.hold('covers 0');
      page.sources.start();
      await page.clock.flush();
      await page.release(isLiveFirst ? 'covers 0' : 'live');
      await page.clock.advance(20 * SECOND);
      expect(page.reads('changes').map(({ params }) => params)).toEqual([{ since: START - 9 * MINUTE, page: 0 }]);
      expect(covers(page)).toEqual(['t in progress']);
      for (const name of LISTS) expect(page.status(name).at, name).toBe(START - 4 * MINUTE);
      expect(page.status('leave').from).toBeNull();

      page.answerLook();
      await page.clock.flush();
      expect(covers(page)).toEqual(['t qc']);
      await page.clock.advance(10 * MINUTE);
      for (const name of LISTS) expect(page.status(name).at, name).toBeGreaterThan(START + 9 * MINUTE);
      expect(page.reads('changes')).toHaveLength(1);
      page.sources.stop();
    });
  }

  it('a look under way does not jump over the hole before it when a copy from before it comes', async () => {
    const looks = [];
    const page = open({
      server: { age: (source, { key }) => (key === 'covers' ? 4 * MINUTE + 50 * SECOND : 0), changesFrom: START - MINUTE },
      tasks: only('covers', old('t')),
      handlers: { changes: () => new Promise((resolve) => { looks.push((...tasks) => resolve({ tasks, last_page: true })); }) },
      started: false,
    });
    page.hold('covers 0');
    page.sources.start();
    await page.clock.flush();
    await page.clock.advance(30 * SECOND);
    readLeave();
    await page.clock.flush();
    expect(looks).toHaveLength(1);
    const then = START - 4 * MINUTE - 50 * SECOND;
    expect(page.reads('changes').at(-1).params.since).toBeGreaterThan(then);
    await page.release('covers 0');
    looks[0]();
    await page.clock.flush();
    expect(looks).toHaveLength(2); // at once
    expect(page.reads('changes').at(-1).params.since).toBeLessThan(then);
    expect(page.status('services').at).toBe(then);
    looks[1](change());
    await page.clock.flush();
    expect(covers(page)).toEqual(['t qc']);
    expect(page.status('services').at).toBe(START + 30 * SECOND);
    await page.clock.advance(10 * MINUTE);
    expect(looks).toHaveLength(2);
    page.sources.stop();
  });

  it('after more than 2 hours one look is enough, although it cannot reach back', async () => {
    const page = open();
    await page.clock.flush();
    page.sources.visibility(false);
    await page.clock.advance(3 * HOUR);
    page.server.changesFrom = START + 3 * HOUR - MINUTE;
    page.server.age = 4 * MINUTE;
    page.sources.visibility(true);
    await page.clock.flush();
    await page.clock.advance(10 * MINUTE);
    expect(page.reads('changes')).toHaveLength(1);
    for (const name of LISTS) expect(page.status(name).at, name).toBeGreaterThan(START + 3 * HOUR + 9 * MINUTE);
    page.sources.stop();
  });

  it('is kept until an answer on its way has come, which may be a copy from before it', async () => {
    let answered = Promise.resolve();
    const page = open({ tasks: only('covers', old('t')), handlers: { list: async () => { await answered; return { statuses: [] }; } } });
    await page.clock.flush();
    await page.clock.advance(54 * MINUTE);
    page.server.changes = [makeRawTask('t', 'L-cov', { status: 'qc', updatedAt: 54 * MINUTE })];
    await page.clock.advance(5 * MINUTE);
    page.server.age = 5 * MINUTE;
    let release;
    answered = new Promise((resolve) => { release = resolve; });
    await page.clock.advance(MINUTE + 7 * SECOND); // the hourly read goes
    page.server.changes = [makeRawTask('new', 'L-cov', { updatedAt: 60 * MINUTE })]; // forgets what is too old
    await page.clock.advance(6 * SECOND);
    release();
    await page.clock.flush();
    expect(covers(page).sort()).toEqual(['new in progress', 't qc']);
    page.sources.stop();
  });

  it('a look that the page has made already is not made again for a copy that came later', async () => {
    const page = open({ handlers: { changes: () => ({ tasks: [change()], last_page: true }) }, tasks: only('covers', old('t')) });
    await page.clock.flush();
    await page.clock.advance(56 * MINUTE);
    page.server.changesFrom = page.clock.now() + 3 * SECOND; // the server lost some
    await page.clock.advance(MINUTE);
    expect(page.reads('changes')).toHaveLength(1);
    page.server.age = 4 * MINUTE;
    await page.clock.advance(3 * MINUTE); // the hourly read gets a copy from before the loss
    expect(page.reads('tasks', 'covers')).toHaveLength(2);
    await page.clock.advance(2 * MINUTE);
    expect(page.reads('changes')).toHaveLength(1);
    expect(page.status('services').at).toBeGreaterThan(START + 61 * MINUTE);
    page.sources.stop();
  });

  it('a page open for an hour that gets a copy from 4 minutes ago keeps what came 3 minutes ago', async () => {
    const page = open({ tasks: only('covers', old('t')) });
    await page.clock.flush();
    await page.clock.advance(57 * MINUTE);
    page.server.changes = [makeRawTask('t', 'L-cov', { status: 'qc', updatedAt: 57 * MINUTE })];
    await page.clock.advance(2 * MINUTE);
    page.server.changes = [makeRawTask('new', 'L-cov', { updatedAt: 59 * MINUTE })]; // forgets what is too old
    await page.clock.advance(30 * SECOND);
    page.server.age = 4 * MINUTE;
    await page.clock.advance(30 * SECOND);
    expect(page.reads('tasks', 'covers')).toHaveLength(2);
    expect(covers(page).sort()).toEqual(['new in progress', 't qc']);
    expect(page.reads('changes')).toEqual([]);
    page.sources.stop();
  });
});

describe('a leave approved a minute ago, and a copy from 3 minutes ago', () => {
  const waiting = makeRawLeave('lv', { updatedAt: -HOUR });
  const approved = makeRawLeave('lv', { status: 'approved', updatedAt: -MINUTE });
  const states = (page) => page.data().leaves?.map(({ state }) => state);
  const cameAt = START - MINUTE; // when the result of the write came

  for (const isLiveFirst of [true, false]) {
    it(`is never shown as waiting once the changes are in (${isLiveFirst ? 'live first' : 'lists first'})`, async () => {
      const page = open({ server: { age: 3 * MINUTE, changes: [approved] }, tasks: only('leave', waiting), started: false });
      const other = isLiveFirst ? 'leave 0' : 'live';
      page.hold(other);
      page.sources.start();
      await page.clock.flush();
      expect(states(page)).toEqual(isLiveFirst ? undefined : ['waiting']);
      expect(page.status('leave').from).toBeNull(); // not read since the write
      await page.release(other);
      expect(states(page)).toEqual(['approved']);
      if (isLiveFirst) expect(page.status('leave').from).toBeNull();
      expect(page.status('leave').at).toBe(isLiveFirst ? START - 3 * MINUTE : START);
      await page.clock.advance(6 * SECOND);
      expect(states(page)).toEqual(['approved']);
      expect(page.status('leave').from).toBeGreaterThan(cameAt);
      page.sources.stop();
    });
  }

  for (const isLiveFirst of [true, false]) {
    it(`the page hears at once that leave can be written, also with a copy 1 minute old (${isLiveFirst ? 'live first' : 'lists first'})`, async () => {
      const page = open({ server: { age: MINUTE }, tasks: only('leave', waiting), started: false });
      const other = isLiveFirst ? 'leave 0' : 'live';
      page.hold(other);
      page.sources.start();
      await page.clock.flush();
      expect(page.emitted.every(({ status }) => status.leave.from === null)).toBe(true);
      await page.release(other);
      await page.clock.advance(6 * SECOND); // the next live answer
      expect(page.emitted.at(-1).status.leave.from).toBeGreaterThanOrEqual(START);
      const count = page.emitted.length;
      await page.clock.advance(12 * SECOND);
      expect(page.emitted).toHaveLength(count); // a time that only got newer waits
      page.sources.stop();
    });
  }

  it('a live answer from before this page does not make it writable either; a read of now does at once', async () => {
    const page = open({ server: { age: 3 * MINUTE, changesAt: START - 5 * SECOND }, tasks: only('leave', waiting) });
    await page.clock.flush();
    expect(page.status('leave').from).toBeNull();
    page.server.changesAt = null;
    await page.clock.advance(6 * SECOND);
    expect(page.status('leave').from).toBe(START + 6 * SECOND);
    page.sources.stop();

    const fresh = open({ tasks: only('leave', waiting), started: false });
    fresh.hold('live');
    fresh.sources.start();
    await fresh.clock.flush();
    expect(fresh.status('leave').from).toBe(START);
    fresh.sources.stop();
  });

  it('written on this page: the look after it and a copy from before it show it approved', async () => {
    const page = open({
      server: { age: 3 * MINUTE },
      tasks: only('leave', waiting),
      handlers: { changes: () => ({ tasks: [makeRawLeave('lv', { status: 'approved', updatedAt: 55 * MINUTE })], last_page: true }) },
    });
    await page.clock.flush();
    await page.clock.advance(55 * MINUTE);
    readLeave();
    await page.clock.advance(MINUTE);
    expect(states(page)).toEqual(['approved']);
    const before = page.status('leave').from;
    await page.clock.advance(MINUTE); // the hourly read, 57 minutes after the start
    expect(page.reads('tasks', 'leave')).toHaveLength(2);
    expect(states(page)).toEqual(['approved']);
    expect(page.status('leave').from).toBeGreaterThanOrEqual(before);
    page.sources.stop();
  });
});

describe('a list whose pieces are far apart', () => {
  const pages = ({ key, page }) => (key === 'covers' ? { tasks: [makeRawTask(`t${page}`, 'L-cov')], last_page: page === 1 } : []);
  const pieces = (page) => [page.reads('list', 'covers').length, page.reads('tasks', 'covers').length];

  it('is read again from the start, once, and that one counts', async () => {
    let round = 0;
    const page = open({
      server: {
        age: (source, { key, page: n }) => {
          if (key !== 'covers') return 0;
          if (source === 'list') round += 1;
          return source === 'tasks' && n === 1 && round === 1 ? 31 * SECOND : 0;
        },
      },
      tasks: pages,
      started: false,
    });
    page.hold('live');
    page.sources.start();
    await page.clock.flush();
    expect(pieces(page)).toEqual([2, 4]);
    expect(covers(page)).toEqual(['t0 in progress', 't1 in progress']);
    expect(page.status('services').at).toBe(START);
    page.sources.stop();
  });

  it('is taken as it is when the second one is no better', async () => {
    for (const apart of ['list', 'tasks']) {
      const page = open({ server: { age: (source) => (source === apart ? 2 * MINUTE : 0) }, tasks: pages, started: false });
      page.hold('live');
      page.sources.start();
      await page.clock.flush();
      expect(pieces(page)).toEqual([2, 4]);
      expect(page.status('services')).toMatchObject({ at: START - 2 * MINUTE, state: 'ok' });
      page.sources.stop();
    }
  });

  it('a task that moves from one page to the next meanwhile is there once, as it is newest', async () => {
    const moved = (key, listId, n) => ({
      tasks: [makeRawTask(key, listId, { status: n === 0 ? 'in progress' : 'qc', updatedAt: n * SECOND })], last_page: n === 1,
    });
    const page = open({ tasks: ({ key, page: n }) => (key === 'covers' ? moved('t', 'L-cov', n) : key === 'digitization' ? moved('b', 'L-dig', n) : []) });
    await page.clock.flush();
    expect(covers(page)).toEqual(['t qc']);
    expect(page.data().tasks.digitization.map(({ id, status }) => `${id} ${status}`)).toEqual(['b qc']);
    page.sources.stop();
  });

  it('30 seconds apart is together, and one list has nothing to do with another', async () => {
    const page = open({
      server: { age: (source, { key, page: n }) => (key === 'leave' ? 4 * MINUTE : n === 1 ? 30 * SECOND : 0) }, tasks: pages,
    });
    await page.clock.flush();
    expect(pieces(page)).toEqual([1, 2]);
    expect(page.reads('tasks', 'leave')).toHaveLength(1);
    page.sources.stop();
  });
});

it('the stand-in tells an age as api.js does: when the answer has come, and not of a failure', async () => {
  const told = [];
  const onAge = (age) => told.push(age);
  let answer;
  const handlers = { list: () => new Promise((resolve) => { answer = resolve; }), tasks: async () => { throw new Error('down'); } };
  const api = makeStubApi({ handlers, ageOf: () => 5 });
  const reading = api.read('list', {}, { onAge });
  await new Promise((resolve) => { setImmediate(resolve); });
  expect(told).toEqual([]);
  answer({});
  await reading;
  expect(told).toEqual([5]);
  await expect(api.read('tasks', {}, { onAge })).rejects.toThrow('down');
  expect(told).toEqual([5]);
});
