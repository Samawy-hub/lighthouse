import { describe, expect, it, vi } from 'vitest';
import { ApiError } from '../api.js';
import { applySettings, readLeave } from '../sources.js';
import { makeClock, makeMembers, makeMemoryDevice, makeRawLeave, makeRawTask, makeSources, makeStore, START } from './fakes.js';

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const DAY = '2026-12-20';

const entry = (id, user, start, end = null) => ({ id, user, start, end, task: null });

/**
 * A page on a live route that says what the test tells it to. `set` changes what the server has: a part in it is new and
 * gets the next version. `next` is thrown or given once instead of the answer.
 */
function open({ people = ['101'], device, handlers = {}, clock = makeClock(), started = true, first = {}, isVisible } = {}) {
  const storeData = makeStore({ peopleIds: people });
  const server = {
    version: 1,
    versions: { timers: 1, today: 1, changes: 1 },
    timers: Object.fromEntries(people.map((id) => [id, null])),
    today: [],
    changes: [],
    day: DAY,
    error: null,
    askAgainIn: 6000,
    timersAt: null, // null = now
    todayAt: null,
    changesAt: null,
    changesFrom: null,
    skew: 0,
    ...first,
  };
  const asked = [];
  const set = (parts) => {
    server.version += 1;
    for (const name of Object.keys(parts)) if (name in server.versions) server.versions[name] = server.version;
    Object.assign(server, parts);
  };
  const answer = (since) => {
    const now = clock.now() + server.skew;
    const known = since === null ? 0 : Number(since.split('.')[1]);
    const out = {
      version: `abcdef012345.${server.version}`,
      now,
      askAgainIn: server.askAgainIn,
      day: server.day,
      users: people,
      timersAt: Object.fromEntries(Object.keys(server.timers).map((id) => [id, server.timersAt?.[id] ?? now])),
      todayAt: server.todayAt ?? now,
      todayUsers: server.todayUsers ?? people,
      changesAt: server.changesAt ?? now,
      changesFrom: server.changesFrom ?? now - 2 * MINUTE,
      error: server.error,
    };
    for (const name of ['timers', 'today', 'changes']) if (server.versions[name] > known) out[name] = server[name];
    return structuredClone(out);
  };
  const live = vi.fn(async (since) => {
    asked.push({ at: clock.now(), since });
    if (server.isDown) throw offline();
    const { next } = server;
    server.next = null;
    if (next instanceof Error) throw next;
    return next ? next(since, answer) : answer(since);
  });
  const emitted = [];
  const page = makeSources({
    clock, device, isVisible, storeData, now: () => clock.now() + server.skew, membersData: makeMembers(people), handlers: { ...handlers, live }, onChange: (snap) => emitted.push(snap),
  });
  if (started) page.sources.start();
  const snap = () => page.sources.snapshot();
  return { ...page, storeData, server, set, asked, emitted, answer, snap, reads: (source) => page.api.calls.filter((call) => call.source === source) };
}

const offline = () => new ApiError('offline');

describe('the live stream', () => {
  it('goes out with the first store and members reads, and a full pool never holds it up', async () => {
    const never = () => new Promise(() => {});
    const { api, clock, asked, sources } = open({ handlers: { tasks: never, list: never, entries: never } });
    await clock.flush();
    expect(api.calls.slice(0, 3).map(({ source }) => source).sort()).toEqual(['live', 'members', 'store']);
    expect(asked).toEqual([{ at: START, since: null }]);
    await clock.advance(12 * SECOND);
    expect(asked).toHaveLength(3); // four list reads hang meanwhile
    sources.stop();
  });

  it('sends the version of the last answer, and waits as long as each answer says', async () => {
    const { clock, server, set, asked, sources } = open();
    await clock.flush();
    server.askAgainIn = 20_000;
    set({ today: [entry('a', '101', START - MINUTE, START)] });
    await clock.advance(6000);
    await clock.advance(19_999);
    expect(asked.map(({ since }) => since)).toEqual([null, 'abcdef012345.1']);
    await clock.advance(1);
    expect(asked.at(-1)).toEqual({ at: START + 26_000, since: 'abcdef012345.2' });
    sources.stop();
  });

  it('shows all parts of one answer in one go; the time in status follows', async () => {
    const { clock, set, emitted, snap, sources } = open({
      handlers: {
        tasks: ({ key }) => ({ tasks: key === 'digitization' ? [makeRawTask('b1', 'L-dig')] : [], last_page: true }),
        since: ({ ids }) => Object.fromEntries(ids.split(',').map((id) => [id, { current_status: { total_time: { since: '1700000000000' } } }])),
      },
    });
    await clock.flush();
    emitted.length = 0;
    set({
      timers: { 101: entry('run', '101', START) },
      today: [entry('a', '101', START - MINUTE, START)],
      changes: [makeRawTask('b1', 'L-dig', { status: 'qc', updatedAt: 5000 }), makeRawLeave('lv', { updatedAt: 5000 })],
    });
    await clock.advance(6000);
    expect(emitted).toHaveLength(2);
    const [{ data }] = emitted;
    expect(data.running['101'].id).toBe('run');
    expect(data.entries.map(({ id }) => id)).toEqual(['a']);
    expect(data.tasks.digitization[0].status).toBe('qc');
    expect(data.leaves.map(({ id }) => id)).toEqual(['lv']);
    expect(data.since).toEqual({}); // of the status before
    expect(snap().data.since).toEqual({ b1: 1700000000000 });
    sources.stop();
  });

  it('ignores the answer to a question that another one replaced, and its version', async () => {
    const { clock, server, set, asked, snap, sources } = open();
    await clock.flush();
    let release;
    server.next = (since, answer) => new Promise((resolve) => { release = () => resolve(answer(since)); });
    set({ timers: { 101: entry('old', '101', START) } });
    await clock.advance(6000);
    const late = release;
    sources.comeBack();
    await clock.flush();
    set({ timers: { 101: null } });
    late();
    await clock.flush();
    expect(snap().data.running['101'].id).toBe('old'); // from the second question
    await clock.advance(6000);
    expect(asked.map(({ since }) => since)).toEqual([null, 'abcdef012345.1', 'abcdef012345.1', 'abcdef012345.2']);
    expect(snap().data.running['101']).toBeNull();
    sources.stop();
  });

  it('does not keep the version of an answer it could not use', async () => {
    const { clock, server, asked, snap, sources } = open();
    await clock.flush();
    for (const broken of [null, {}, 'text', { version: 7 }]) {
      server.next = () => broken;
      await clock.advance(6000);
      sources.retry();
      await clock.flush();
    }
    expect(new Set(asked.slice(1).map(({ since }) => since))).toEqual(new Set(['abcdef012345.1']));
    expect(snap().data.running).toEqual({ 101: null });
    sources.stop();
  });

  it('stopped and started again, it takes no answer from before', async () => {
    const { clock, server, set, snap, sources } = open();
    await clock.flush();
    let release;
    server.next = (since, answer) => new Promise((resolve) => { release = () => resolve(answer(since)); });
    await clock.advance(6000);
    sources.stop();
    sources.start();
    await clock.flush();
    set({ timers: { 101: entry('x', '101', START) } });
    release();
    await clock.flush();
    expect(snap().data.running['101']).toBeNull();
    sources.stop();
    expect(clock.pending()).toBe(0);
  });
});

describe('what an answer says about people', () => {
  it('someone missing from the timers or from today is not known, which is not "nothing"', async () => {
    const { clock, set, snap, sources } = open({ people: ['101', '102'], first: { timers: { 101: null }, todayUsers: ['102'] } });
    await clock.flush();
    expect(snap().data.running).toEqual({ 101: null });
    expect(snap().data.hoursFor).toEqual(['102']);
    set({ timers: { 101: null, 102: null }, today: [], todayUsers: ['101', '102'] });
    await clock.advance(6000);
    expect(snap().data.running).toEqual({ 101: null, 102: null });
    expect(snap().data.hoursFor).toEqual(['101', '102']);
    sources.stop();
  });

  it('the age of the timers is that of the oldest one shown', async () => {
    const { clock, server, snap, sources } = open({ people: ['101', '102'] });
    await clock.flush();
    server.timersAt = { 101: START + 50 * SECOND, 102: START + 20 * SECOND };
    await clock.advance(60 * SECOND);
    expect(snap().status.timers).toEqual({ at: START + 20 * SECOND, state: 'ok', code: null });
    sources.stop();
  });

  it('asks at once when someone is newly shown, also while a question is under way', async () => {
    const { clock, server, storeData, asked, sources } = open();
    await clock.flush();
    server.next = () => new Promise(() => {});
    await clock.advance(6000);
    applySettings({ ...storeData.settings, people: { 101: { show: true }, 102: { show: true } } }, 2);
    await clock.flush();
    expect(asked).toHaveLength(2); // 102 is not in the workspace
    applySettings({ ...storeData.settings, people: { 101: { show: true } } }, 3);
    await clock.flush();
    expect(asked).toHaveLength(2);
    sources.stop();

    const other = open({ people: ['101', '102'] });
    other.storeData.settings.people['102'].show = false;
    await other.clock.flush();
    applySettings({ ...other.storeData.settings, people: { 101: { show: true }, 102: { show: true } } }, 2);
    await other.clock.flush();
    expect(other.asked).toHaveLength(2);
    other.sources.stop();
  });
});

describe('midnight in Cairo', () => {
  const at = Date.parse('2026-12-20T21:59:50Z'); // 23:59:50
  const done = entry('a', '101', at - MINUTE, at - SECOND);

  it('an answer that is still about yesterday never fills today, and the new day comes when the server has it', async () => {
    const { clock, server, set, asked, snap, sources } = open({ clock: makeClock(at), first: { today: [done] } });
    await clock.flush();
    expect(snap().data.entries).toEqual([done]);
    await clock.advance(12 * SECOND); // 00:00:02, and the server still has yesterday
    expect(snap().data.entries).toBeNull();
    expect(snap().data.hoursFor).toBeNull();
    expect(asked.at(-1).since).toBeNull(); // yesterday is no longer held, so the version is forgotten
    await clock.advance(6 * SECOND);
    expect(asked.at(-1).since).not.toBeNull(); // a day that is over is not wanted again
    expect(snap().data.entries).toBeNull();

    const fresh = entry('b', '101', at + 10 * SECOND, at + 15 * SECOND);
    set({ day: '2026-12-21', today: [fresh] });
    server.todayAt = null;
    await clock.advance(6 * SECOND);
    expect(snap().data.entries).toEqual([fresh]); // the full read of the older days replaced the rest
    expect(snap().status.today.state).toBe('ok');
    sources.stop();
  });

  it('an answer already about tomorrow is asked for again in full', async () => {
    const { clock, set, asked, snap, sources } = open({ clock: makeClock(at), first: { today: [done] } });
    await clock.flush();
    const fresh = entry('b', '101', at + 9 * SECOND, at + 9 * SECOND + 500);
    set({ day: '2026-12-21', today: [fresh] });
    await clock.advance(6 * SECOND); // 23:59:56 here
    expect(snap().data.entries).toEqual([done]);
    await clock.advance(6 * SECOND);
    expect(asked.at(-1).since).toBeNull();
    expect(snap().data.entries.map(({ id }) => id)).toContain('b');
    sources.stop();
  });

  it('a read of the older days that midnight overtook is done again', async () => {
    let release = null;
    const ranges = [];
    const { clock, sources } = open({
      clock: makeClock(at),
      handlers: {
        entries: ({ to }) => {
          ranges.push(to);
          return ranges.length > 1 ? { data: [] } : new Promise((resolve) => { release = () => resolve({ data: [] }); });
        },
      },
    });
    await clock.flush();
    await clock.advance(15 * SECOND);
    release();
    await clock.flush();
    expect(ranges).toEqual(['2026-12-19', '2026-12-20']);
    sources.stop();
  });
});

describe('when nothing changed', () => {
  it('the data keeps its identity, and a newer time alone wakes the page at most every 30 s', async () => {
    const { clock, api, emitted, snap, sources } = open({
      handlers: {
        tasks: ({ key }) => ({
          tasks: key === 'digitization' ? [makeRawTask('b1', 'L-dig')] : key === 'leave' ? [makeRawLeave('lv')] : [], last_page: true,
        }),
      },
    });
    await clock.flush();
    const { data } = snap();
    emitted.length = 0;
    const woken = [];
    for (let i = 0; i < 100; i += 1) {
      const before = emitted.length;
      await clock.advance(6000);
      if (emitted.length > before) woken.push(clock.now());
    }
    expect(api.calls.filter(({ source }) => source === 'store').length).toBeGreaterThan(9); // its answers are no news either
    expect(emitted.every((one) => one.data === data)).toBe(true);
    expect(emitted.length).toBeGreaterThan(15);
    expect(emitted.length).toBeLessThanOrEqual(20);
    expect(Math.min(...woken.slice(1).map((time, i) => time - woken[i]))).toBeGreaterThanOrEqual(30_000);
    sources.stop();
  });

  it('a part that comes again as it was is no news', async () => {
    const { clock, set, snap, sources } = open({
      handlers: { tasks: ({ key }) => ({ tasks: key === 'leave' ? [makeRawLeave('lv')] : [], last_page: true }) },
      first: { timers: { 101: entry('run', '101', START) }, today: [entry('a', '101', 1, 2)] },
    });
    await clock.flush();
    const { data } = snap();
    set({ timers: { 101: entry('run', '101', START) }, today: [entry('a', '101', 1, 2)], changes: [makeRawLeave('lv')] });
    await clock.advance(6000);
    expect(snap().data).toBe(data);
    sources.stop();
  });

  it('saves a part when its content changed, and its newer time once a minute', async () => {
    const device = makeMemoryDevice();
    const save = vi.spyOn(device, 'saveSource');
    const { clock, set, sources } = open({ device });
    await clock.flush();
    const saves = (name) => save.mock.calls.filter(([one]) => one === name);
    expect([saves('timers').length, saves('today').length]).toEqual([1, 1]);
    await clock.advance(54 * SECOND);
    expect([saves('timers').length, saves('today').length]).toEqual([1, 1]);
    await clock.advance(6 * SECOND);
    expect([saves('timers').length, saves('today').length]).toEqual([2, 2]);
    expect(device.saved.get('today').at).toBe(START + MINUTE);
    set({ timers: { 101: entry('run', '101', START) } });
    await clock.advance(6 * SECOND);
    expect([saves('timers').length, saves('today').length]).toEqual([3, 2]);
    expect(saves('leave')).toHaveLength(1); // the full read
    sources.stop();
  });
});

describe('changed tasks', () => {
  const cases = [
    ['books', 'digitization', makeRawTask('t', 'L-dig'), makeRawTask('t', 'L-dig', { status: 'complete', statusType: 'closed', updatedAt: 9000 })],
    ['services', 'covers', makeRawTask('t', 'L-cov'), makeRawTask('t', 'L-cov', { status: 'done', statusType: 'closed', updatedAt: 9000 })],
    ['leave', 'leave', makeRawLeave('t'), makeRawLeave('t', { status: 'approved', updatedAt: 9000 })],
  ];
  const shownOf = (data, kind, key) => (kind === 'leave' ? data.leaves?.map(({ state }) => state) : data.tasks[key]?.map(({ id }) => id));

  for (const [kind, key, before, after] of cases) {
    const result = kind === 'leave' ? ['approved'] : [];

    it(`${kind}: a full read that began before a change and ends after it does not bring the old task back`, async () => {
      let isHeld = false;
      let release = null;
      const { clock, set, snap, sources } = open({
        handlers: {
          tasks: async (params) => {
            if (params.key !== key) return { tasks: [], last_page: true };
            if (isHeld) await new Promise((resolve) => { release = resolve; });
            return { tasks: [before], last_page: true };
          },
        },
      });
      await clock.flush();
      expect(shownOf(snap().data, kind, key)).toHaveLength(1);
      isHeld = true;
      await clock.advance(60 * MINUTE);
      expect(release).not.toBeNull();
      set({ changes: [after] });
      await clock.advance(3 * MINUTE); // it comes once, long before the read ends
      expect(shownOf(snap().data, kind, key)).toEqual(result);
      release();
      await clock.flush();
      expect(shownOf(snap().data, kind, key)).toEqual(result);
      sources.stop();
    });

    it(`${kind}: a change that comes before the store names the lists is not lost`, async () => {
      let release = null;
      const { clock, storeData, snap, sources } = open({
        first: { changes: [after] },
        handlers: {
          store: () => new Promise((resolve) => { release = () => resolve({ ...storeData, now: clock.now() }); }),
          tasks: (params) => ({ tasks: params.key === key ? [before] : [], last_page: true }), // ClickUp's list is a little behind
        },
      });
      await clock.flush();
      expect(snap().data.running).toEqual({ 101: null });
      release();
      await clock.flush();
      expect(shownOf(snap().data, kind, key)).toEqual(result);
      sources.stop();
    });
  }

  it('a change older than the full read does not bring back a task that has left the list', async () => {
    const { clock, server, snap, sources } = open({
      first: {
        changes: [
          makeRawTask('gone', 'L-cov', { updatedAt: -8 * MINUTE }),
          makeRawLeave('gone-leave', { updatedAt: -8 * MINUTE }),
          makeRawTask('new', 'L-cov', { updatedAt: -MINUTE }),
        ],
      },
    });
    await clock.flush();
    expect(snap().data.tasks.covers.map(({ id }) => id)).toEqual(['new']);
    expect(snap().data.leaves).toEqual([]);
    // Nor when the server gives all it kept again, long after.
    server.version = 5;
    server.versions.changes = 5;
    await clock.advance(6000);
    expect(snap().data.tasks.covers.map(({ id }) => id)).toEqual(['new']);
    sources.stop();
  });

  it('a change received more than a minute before the full read began is not put back after it', async () => {
    let hasLeft = false;
    const { clock, set, snap, sources } = open({
      handlers: { tasks: ({ key }) => ({ tasks: key === 'covers' && !hasLeft ? [makeRawTask('t', 'L-cov')] : [], last_page: true }) },
    });
    await clock.flush();
    await clock.advance(57 * MINUTE);
    set({ changes: [makeRawTask('t', 'L-cov', { status: 'qc', updatedAt: 57 * MINUTE })] });
    await clock.advance(MINUTE);
    expect(snap().data.tasks.covers[0].status).toBe('qc');
    hasLeft = true;
    await clock.advance(3 * MINUTE);
    expect(snap().data.tasks.covers).toEqual([]);
    sources.stop();
  });

  it('an own look that began before a change does not open a closed book again', async () => {
    let release = null;
    const old = makeRawTask('t', 'L-dig', { status: 'qc', updatedAt: 3000 });
    const { clock, set, snap, sources } = open({
      handlers: {
        tasks: ({ key }) => ({ tasks: key === 'digitization' ? [makeRawTask('t', 'L-dig')] : [], last_page: true }),
        changes: () => new Promise((resolve) => { release = () => resolve({ tasks: [old], last_page: true }); }),
      },
    });
    await clock.flush();
    readLeave();
    await clock.flush();
    set({ changes: [makeRawTask('t', 'L-dig', { status: 'complete', statusType: 'closed', updatedAt: 9000 })] });
    await clock.advance(6000);
    expect(snap().data.tasks.digitization).toEqual([]);
    release();
    await clock.flush();
    expect(snap().data.tasks.digitization).toEqual([]);
    sources.stop();
  });

  it('a time in status that was asked for before the status changed is not kept', async () => {
    const held = [];
    const { clock, set, snap, sources } = open({
      handlers: {
        tasks: ({ key }) => ({ tasks: key === 'digitization' ? [makeRawTask('b', 'L-dig')] : [], last_page: true }),
        since: () => new Promise((resolve) => { held.push((since) => resolve({ b: { current_status: { total_time: { since: String(since) } } } })); }),
      },
    });
    await clock.flush();
    set({ changes: [makeRawTask('b', 'L-dig', { status: 'qc', updatedAt: 5000 })] });
    await clock.advance(6000);
    held[0](111);
    await clock.flush();
    expect(snap().data.since).toEqual({});
    await clock.advance(6000);
    held[1](222);
    await clock.flush();
    expect(snap().data.since).toEqual({ b: 222 });
    sources.stop();
  });

  it('a time in status that fails is asked for once a minute, not with every answer', async () => {
    const { clock, reads, snap, sources } = open({
      handlers: {
        tasks: ({ key }) => ({ tasks: key === 'digitization' ? [makeRawTask('b', 'L-dig')] : [], last_page: true }),
        since: () => { throw new ApiError('clickup_down'); },
      },
    });
    await clock.flush();
    await clock.advance(10 * MINUTE);
    expect(reads('since')).toHaveLength(11);
    expect(snap().status.books).toMatchObject({ state: 'failed', code: 'clickup_down' });
    expect(snap().status.services.state).toBe('ok');
    sources.stop();
  });
});

describe('a gap in the changes', () => {
  it('the lists move with changesAt while there is none', async () => {
    const { clock, server, reads, snap, sources } = open();
    await clock.flush();
    server.changesAt = START + 55 * SECOND;
    await clock.advance(1.5 * MINUTE); // the page hears of a newer time every 30 s
    for (const kind of ['books', 'services', 'projects', 'leave', 'home']) {
      expect(snap().status[kind], kind).toMatchObject({ at: START + 55 * SECOND, state: 'ok', code: null });
    }
    expect(reads('changes')).toEqual([]);
    sources.stop();
  });

  it('back from hidden with the same version, the page asks itself for what the server did not see', async () => {
    const { clock, asked, reads, snap, sources } = open({
      handlers: { changes: () => ({ tasks: [makeRawLeave('missed', { updatedAt: 10 * MINUTE })], last_page: true }) },
    });
    await clock.flush();
    sources.visibility(false);
    await clock.advance(20 * MINUTE); // the server looked at nothing meanwhile: changesFrom is 2 minutes back
    sources.visibility(true);
    await clock.flush();
    expect(asked.at(-1).since).toBe('abcdef012345.1');
    expect(reads('changes').map(({ params }) => params)).toEqual([{ since: START - 5 * MINUTE - SECOND, page: 0 }]); // the device's clock may be a second fast
    expect(snap().data.leaves.map(({ id }) => id)).toEqual(['missed']);
    expect(snap().status.leave).toMatchObject({ at: clock.now(), state: 'ok', code: null });
    await clock.advance(MINUTE);
    expect(reads('changes')).toHaveLength(1);
    sources.stop();
  });

  it('the lists do not move before the own look is done, and a failed one backs off', async () => {
    let isDown = true;
    const { clock, server, reads, snap, sources } = open({
      handlers: { changes: () => { if (isDown) throw new ApiError('clickup_down'); return { tasks: [], last_page: true }; } },
    });
    await clock.flush();
    server.changesFrom = START + 3 * SECOND;
    await clock.advance(6 * SECOND);
    expect(snap().status.leave).toMatchObject({ at: START, state: 'failed', code: 'clickup_down' });
    await clock.advance(7 * MINUTE); // after 60 s, 120 s, 240 s
    expect(reads('changes')).toHaveLength(4);
    expect(snap().status.leave.at).toBe(START);
    isDown = false;
    await clock.advance(5 * MINUTE);
    expect(reads('changes')).toHaveLength(5);
    expect(snap().status.leave.state).toBe('ok');
    sources.stop();
  });

  it('a server that loses changes again and again causes one look a minute', async () => {
    const { clock, server, reads, sources } = open();
    await clock.flush();
    const overflow = () => { server.changesFrom = clock.now() + 1; server.changesAt = clock.now() + 1; };
    for (let i = 0; i < 100; i += 1) {
      overflow();
      await clock.advance(6000);
    }
    expect(reads('changes').length).toBeGreaterThanOrEqual(9);
    expect(reads('changes').length).toBeLessThanOrEqual(11);
    sources.stop();
  });
});

describe('errors', () => {
  const states = (snap) => ['timers', 'today', 'leave'].map((name) => snap().status[name].state);

  it('one lost request says nothing; the parts fail once they are older than 30 s, and keep what they had', async () => {
    const { clock, server, snap, sources, asked } = open();
    await clock.flush();
    server.next = offline();
    await clock.advance(6000);
    expect(states(snap)).toEqual(['ok', 'ok', 'ok']);
    await clock.advance(6000);
    expect(snap().status.timers.at).toBe(START); // the page hears of a newer time every 30 s

    const fail = () => { server.next = offline(); };
    const lastGood = clock.now();
    const count = asked.length;
    for (let i = 0; i < 30; i += 1) {
      fail();
      await clock.advance(SECOND);
    }
    expect(states(snap)).toEqual(['ok', 'ok', 'ok']);
    fail();
    await clock.advance(SECOND); // not only when the next question fails
    expect(states(snap)).toEqual(['failed', 'failed', 'failed']);
    expect(snap().status.timers).toEqual({ at: lastGood, state: 'failed', code: 'offline' });
    expect(snap().data.running).toEqual({ 101: null });
    expect(asked.slice(count).map(({ at }) => (at - lastGood) / SECOND)).toEqual([6, 12, 24]);

    server.next = null;
    await clock.advance(MINUTE);
    expect(states(snap)).toEqual(['ok', 'ok', 'ok']);
    sources.stop();
  });

  it('never loaded fails at the first failure', async () => {
    const { snap, clock, sources, server } = open({ started: false });
    server.next = offline();
    sources.start();
    await clock.flush();
    expect(snap().status.timers).toEqual({ at: null, state: 'failed', code: 'offline' });
    sources.stop();
  });

  it('a part without an error may be older than 30 s, and with one only the old part fails', async () => {
    const { clock, server, snap, sources } = open();
    await clock.flush();
    server.timersAt = { 101: START };
    await clock.advance(MINUTE);
    expect(states(snap)).toEqual(['ok', 'ok', 'ok']);
    server.error = { code: 'clickup_down' };
    await clock.advance(6000);
    expect(states(snap)).toEqual(['failed', 'ok', 'ok']);
    server.error = null;
    await clock.advance(6000);
    expect(states(snap)).toEqual(['ok', 'ok', 'ok']);
    sources.stop();
  });

  it('a list that is still being read for the first time does not fail with the live route', async () => {
    const { clock, server, snap, sources } = open({
      device: makeMemoryDevice({ leave: { data: [], at: START - 60 * MINUTE } }),
      handlers: { tasks: () => new Promise(() => {}) },
    });
    server.error = { code: 'clickup_down' };
    await clock.flush();
    expect(snap().status.leave).toMatchObject({ at: START - 60 * MINUTE, state: 'loading' });
    sources.stop();
  });

  it('a failing store or a route that is not set up says so at once', async () => {
    const { clock, server, snap, sources } = open();
    await clock.flush();
    server.next = new ApiError('not_set_up');
    await clock.advance(6000);
    expect(snap().status.timers).toMatchObject({ state: 'failed', code: 'not_set_up' });
    sources.stop();
  });

  it('slow_down of the route holds the stream only; slow_down in an answer holds the others only', async () => {
    const { clock, server, asked, api, sources } = open();
    await clock.flush();
    server.next = new ApiError('slow_down', 90);
    await clock.advance(6000);
    const count = asked.length;
    await clock.advance(60 * SECOND);
    expect(asked).toHaveLength(count);
    expect(api.calls.filter(({ source }) => source === 'store')).toHaveLength(2);
    sources.comeBack(); // nothing but the lead goes past it
    await clock.flush();
    expect(asked).toHaveLength(count);
    sources.retry();
    await clock.flush();
    expect(asked).toHaveLength(count + 1);

    server.error = { code: 'slow_down', retryAfter: 100 };
    await clock.advance(6000);
    server.error = null;
    api.calls.length = 0;
    await clock.advance(99 * SECOND);
    expect(new Set(api.calls.map(({ source }) => source))).toEqual(new Set(['live']));
    await clock.advance(SECOND);
    expect(api.calls.map(({ source }) => source)).toContain('store');
    sources.stop();
  });

  it('key_refused says so at once and stops the other reads of ClickUp; the stream goes on and everything resumes by itself', async () => {
    const { clock, server, api, asked, snap, sources } = open();
    await clock.flush();
    Object.assign(server, { error: { code: 'key_refused' }, askAgainIn: MINUTE });
    await clock.advance(6000);
    expect(states(snap)).toEqual(['failed', 'failed', 'failed']);
    expect(snap().status.timers.code).toBe('key_refused');
    api.calls.length = 0;
    const count = asked.length;
    readLeave();
    await clock.advance(60 * MINUTE);
    expect(api.calls.filter(({ clickup }) => clickup)).toEqual([]);
    expect(asked).toHaveLength(count + 60);

    Object.assign(server, { error: null, askAgainIn: 6000 });
    await clock.advance(MINUTE);
    expect(states(snap)).toEqual(['ok', 'ok', 'ok']);
    expect(new Set(api.calls.map(({ source }) => source))).toEqual(new Set(['live', 'store', 'members', 'entries', 'list', 'tasks', 'changes']));
    sources.stop();
  });

  it('a key that is refused for one list only does not make that list be asked with every answer', async () => {
    const { clock, api, sources } = open({
      handlers: { tasks: ({ key }) => { if (key === 'covers') throw new ApiError('key_refused'); return { tasks: [], last_page: true }; } },
    });
    await clock.flush();
    await clock.advance(10 * MINUTE);
    const asked = api.calls.filter(({ source, params }) => source === 'tasks' && params.key === 'covers');
    expect(asked.length).toBeLessThanOrEqual(5);
    sources.stop();
  });

  it('signed_out stops everything until retry(), which asks at once', async () => {
    const { clock, server, api, asked, snap, sources } = open();
    await clock.flush();
    server.next = new ApiError('signed_out');
    await clock.advance(6000);
    expect(snap().signedOut).toBe(true);
    const count = api.calls.length;
    await clock.advance(10 * MINUTE);
    sources.comeBack();
    await clock.flush();
    expect(api.calls).toHaveLength(count);
    const questions = asked.length;
    sources.retry();
    await clock.flush();
    expect(asked).toHaveLength(questions + 1);
    expect(snap().signedOut).toBe(false);
    sources.stop();
  });
});

describe('when to ask', () => {
  it('hidden it asks nothing; several events of one return make one request, which replaces the one that hangs', async () => {
    const { clock, server, asked, snap, sources } = open();
    await clock.flush();
    server.next = () => new Promise(() => {});
    await clock.advance(6000);
    expect(asked).toHaveLength(2);
    sources.visibility(false);
    await clock.advance(MINUTE);
    expect(asked).toHaveLength(2);
    sources.visibility(true);
    sources.comeBack();
    await clock.flush();
    sources.comeBack();
    await clock.advance(300);
    sources.comeBack();
    await clock.flush();
    expect(asked).toHaveLength(3);
    expect(snap().status.timers.at).toBe(START + 66 * SECOND);
    await clock.advance(6000);
    expect(asked).toHaveLength(4);
    sources.stop();
  });

  it('online right after a question that failed is asked at once', async () => {
    const { clock, server, asked, sources } = open();
    await clock.flush();
    sources.visibility(false);
    await clock.advance(MINUTE);
    server.next = offline();
    sources.visibility(true);
    await clock.advance(400);
    sources.comeBack();
    await clock.flush();
    expect(asked).toHaveLength(3);
    sources.stop();
  });

  it('back online, the store and the lists that were lost are read again at once', async () => {
    let isLost = true;
    const { clock, snap, sources } = open({
      handlers: { tasks: () => { if (isLost) throw offline(); return { tasks: [], last_page: true }; } },
    });
    await clock.flush();
    await clock.advance(10 * MINUTE + 1);
    expect(snap().status.leave).toMatchObject({ state: 'failed', code: 'offline' });
    isLost = false;
    sources.comeBack();
    await clock.flush();
    expect(snap().status.leave.state).toBe('ok');
    sources.stop();
  });
});

describe('a running timer that no answer confirmed', () => {
  const kept = () => makeMemoryDevice({
    timers: { data: { 101: entry('run', '101', START - MINUTE), 102: null }, at: START - MINUTE },
  });

  it('is not shown when the page opens; a kept "no timer" is', async () => {
    const { clock, server, asked, snap, sources } = open({ people: ['101', '102'], device: kept(), started: false });
    server.next = offline();
    sources.start();
    await clock.flush();
    expect(snap().data.running).toEqual({ 102: null });
    expect(asked[0].since).toBeNull();
    sources.stop();
  });

  it('is dropped after more than 2 minutes hidden, and comes back although it did not change', async () => {
    const running = { 101: entry('run', '101', START), 102: null };
    const { clock, server, asked, snap, sources } = open({ people: ['101', '102'], first: { timers: running } });
    await clock.flush();
    sources.visibility(false);
    await clock.advance(2 * MINUTE);
    sources.visibility(true);
    expect(snap().data.running).toEqual(running);
    await clock.flush();

    sources.visibility(false);
    await clock.advance(2 * MINUTE + 1);
    let release;
    server.next = (since, answer) => new Promise((resolve) => { release = () => resolve(answer(since)); });
    sources.visibility(true);
    await clock.flush();
    expect(snap().data.running).toEqual({ 102: null });
    expect(asked.at(-1).since).toBeNull(); // or the server would say "unchanged" for ever
    release();
    await clock.flush();
    expect(snap().data.running).toEqual(running);
    sources.stop();
  });

  it('stays when a hidden tab had just asked', async () => {
    const running = { 101: entry('run', '101', START) };
    const { clock, snap, sources } = open({ first: { timers: running } });
    await clock.flush();
    sources.visibility(false);
    await clock.advance(10 * MINUTE);
    sources.wake();
    await clock.advance(MINUTE);
    sources.visibility(true);
    expect(snap().data.running).toEqual(running);
    sources.stop();
  });

  it('stays with the note while the page is open and the server fails', async () => {
    const running = { 101: entry('run', '101', START) };
    const { clock, server, snap, sources } = open({ first: { timers: running } });
    await clock.flush();
    server.isDown = true;
    await clock.advance(10 * MINUTE);
    expect(snap().data.running).toEqual(running);
    expect(snap().status.timers.state).toBe('failed');
    sources.stop();
  });
});

describe('a device clock that is wrong', () => {
  for (const hours of [1, -1]) {
    it(`by ${hours} h: the times, the day and the looks are the server's`, async () => {
      const device = makeMemoryDevice();
      const clock = makeClock(START + hours * 60 * MINUTE);
      const { snap, reads, sources } = open({ clock, device, first: { skew: -hours * 60 * MINUTE }, started: false });
      // The store and the members answer first, by a clock that nobody has set yet.
      sources.start();
      await clock.flush();
      const { status } = snap();
      for (const name of ['timers', 'today', 'leave', 'books']) expect(status[name], name).toMatchObject({ at: START, state: 'ok' });
      expect(status.members.at).toBe(START);
      expect(reads('entries')[0].params).toMatchObject({ to: '2026-12-19' });
      await clock.advance(MINUTE);
      expect(reads('changes')).toEqual([]); // no gap was seen where there was none
      sources.stop();
    });
  }

  it('near midnight the page takes the day of the server', async () => {
    const clock = makeClock(Date.parse('2026-12-20T22:30:00Z')); // 00:30 on the 21st here, 23:30 on the 20th there
    const done = entry('a', '101', START, START + MINUTE);
    const { snap, sources } = open({ clock, first: { skew: -60 * MINUTE, today: [done] } });
    await clock.flush();
    expect(snap().data.entries).toEqual([done]);
    sources.stop();
  });
});

describe('after the reviews', () => {
  const HOUR = 60 * MINUTE;
  /** The device's clock is moved, and the server's time goes on as before. */
  const move = ({ clock, server }, ms) => {
    clock.jump(ms);
    server.skew -= ms;
  };

  it('a person whose timer fails with every answer makes the timers fail after 30 s', async () => {
    const { clock, server, set, snap, sources } = open({ people: ['101', '102'] });
    await clock.flush();
    set({ timers: { 101: null } }); // 102 has no time any more
    await clock.advance(MINUTE);
    expect(snap().status.timers).toEqual({ at: START, state: 'ok', code: null }); // without an error nothing failed
    server.error = { code: 'clickup_down' };
    await clock.advance(6000);
    expect(snap().status.timers).toEqual({ at: START, state: 'failed', code: 'clickup_down' });
    expect(snap().status.today.state).toBe('ok');
    sources.stop();

    const never = open({ people: ['101', '102'], first: { timers: { 101: null }, error: { code: 'clickup_down' } } });
    await never.clock.flush();
    expect(never.snap().status.timers).toEqual({ at: null, state: 'failed', code: 'clickup_down' });
    never.sources.stop();
  });

  describe('the device clock is put back an hour', () => {
    it('the store is still read every minute', async () => {
      const page = open();
      await page.clock.flush();
      move(page, -HOUR);
      await page.clock.advance(3 * MINUTE);
      expect(page.reads('store').length).toBeGreaterThanOrEqual(3);
      page.sources.stop();
    });

    it('a "slow down" of the route and of ClickUp ends in time', async () => {
      const page = open();
      const { clock, server, asked, api, sources } = page;
      await clock.flush();
      server.next = new ApiError('slow_down', 90);
      await clock.advance(6000);
      const count = asked.length;
      move(page, -HOUR);
      await clock.advance(3 * MINUTE);
      expect(asked.length).toBeGreaterThan(count);

      server.error = { code: 'slow_down', retryAfter: 90 };
      await clock.advance(6000);
      server.error = null;
      api.calls.length = 0;
      move(page, -HOUR);
      await clock.advance(2 * MINUTE);
      expect(page.reads('store').length).toBeGreaterThanOrEqual(1);
      sources.stop();
    });

    it('a hidden tab that was woken stops after its 2 minutes', async () => {
      const page = open();
      const { clock, asked, sources } = page;
      await clock.flush();
      sources.visibility(false);
      await clock.advance(5 * MINUTE);
      sources.wake();
      await clock.advance(6000);
      const count = asked.length;
      move(page, -HOUR);
      await clock.advance(10 * MINUTE);
      expect(asked.length - count).toBeLessThanOrEqual(20);
      sources.stop();
    });

    it('a gap is closed within a minute, and an empty time in status is asked for again after ten', async () => {
      const page = open({
        handlers: { tasks: ({ key }) => ({ tasks: key === 'digitization' ? [makeRawTask('b', 'L-dig')] : [], last_page: true }) },
      });
      const { clock, server, reads, sources } = page;
      await clock.flush();
      readLeave();
      await clock.flush();
      expect([reads('changes').length, reads('since').length]).toEqual([1, 1]);
      move(page, -HOUR);
      server.changesFrom = START + 5 * SECOND;
      await clock.advance(2 * MINUTE);
      expect(reads('changes')).toHaveLength(2);
      await clock.advance(9 * MINUTE);
      expect(reads('since')).toHaveLength(2);
      sources.stop();
    });
  });

  it('what was noted while the device clock was an hour ahead comes down to now', async () => {
    let gate = null; // the store tells the server's time as well, so it waits
    const page = open({
      handlers: { store: async () => { await gate; return { ...structuredClone(page.storeData), now: page.clock.now() + page.server.skew }; } },
    });
    const { clock, server, emitted, snap, sources } = page;
    await clock.flush();
    move(page, HOUR);
    let release;
    gate = new Promise((resolve) => { release = resolve; });
    expect(sources.readOlder()).toBe(true); // begins while the clock is ahead
    await clock.flush();
    expect(emitted.some(({ status }) => status.older.at === START + HOUR)).toBe(true);
    release();
    await clock.advance(6000);
    expect(snap().status.older.at).toBeLessThanOrEqual(clock.now() + server.skew);
    expect(snap().status.older.at).toBeGreaterThanOrEqual(START);
    sources.stop();
  });

  it('an answer whose parts have not their shape changes nothing, and its version is not kept', async () => {
    const running = { 101: entry('run', '101', START) };
    const { clock, server, set, asked, snap, answer, sources } = open();
    await clock.flush();
    const { data } = snap();
    set({ timers: running, today: [entry('a', '101', 1, 2)], changes: [makeRawLeave('lv')] });
    for (const broken of [
      { timers: [] }, { timers: 'none' }, { timersAt: [] }, { timersAt: 7 }, { today: {} }, { today: 'none' },
      { todayUsers: '101' }, { users: {} }, { changes: {} }, { changes: 'none' }, { error: 'clickup_down' },
    ]) {
      server.next = (since) => ({ ...answer(since), ...broken });
      sources.retry();
      await clock.flush();
      expect(snap().data, JSON.stringify(broken)).toBe(data);
      expect(asked.at(-1).since).toBe('abcdef012345.1');
    }
    sources.retry();
    await clock.flush();
    expect(snap().data.running).toEqual(running);
    expect(snap().data.leaves.map(({ id }) => id)).toEqual(['lv']);
    sources.stop();
  });

  it('an askAgainIn that is not a number counts as absent', async () => {
    const { clock, server, asked, sources } = open();
    await clock.flush();
    for (const [i, askAgainIn] of ['soon', null, {}, undefined].entries()) {
      server.askAgainIn = askAgainIn;
      sources.retry();
      await clock.flush();
      const count = asked.length;
      await clock.advance(5999);
      expect(asked, String(i)).toHaveLength(count);
      await clock.advance(1);
      expect(asked, String(i)).toHaveLength(count + 1);
    }
    sources.stop();
  });

  it('after too many changes one look is enough, also when the clocks differ by half a second', async () => {
    const { clock, server, reads, snap, sources } = open({ first: { skew: 500 } });
    await clock.flush();
    server.changesFrom = START + 6500; // the server's now when it lost them
    await clock.advance(6000);
    expect(reads('changes')).toHaveLength(1);
    await clock.advance(36 * SECOND);
    expect(snap().status.leave.at).toBeGreaterThan(START + 6500);
    await clock.advance(5 * MINUTE);
    expect(reads('changes')).toHaveLength(1);
    sources.stop();
  });

  it('retry() closes a gap at once', async () => {
    const { clock, server, reads, sources } = open();
    await clock.flush();
    server.changesFrom = START + 5000;
    await clock.advance(6000);
    await clock.advance(6000);
    expect(reads('changes')).toHaveLength(1);
    server.changesFrom = START + 60 * MINUTE; // a new gap, within the minute after the last look
    sources.retry();
    await clock.flush();
    expect(reads('changes')).toHaveLength(2);
    sources.stop();
  });

  describe('changed tasks', () => {
    const closed = makeRawTask('t', 'L-dig', { status: 'complete', statusType: 'closed', updatedAt: 5000 });
    const oneBook = ({ key }) => ({ tasks: key === 'digitization' ? [makeRawTask('t', 'L-dig')] : [], last_page: true });
    const books = (snap) => snap().data.tasks.digitization.map(({ status }) => status);

    it('one without a date does not replace one that has it', async () => {
      const { clock, set, snap, sources } = open({ handlers: { tasks: oneBook } });
      await clock.flush();
      set({ changes: [closed] });
      await clock.advance(6000);
      expect(books(snap)).toEqual([]);
      set({ changes: [makeRawTask('t', 'L-dig', { extra: { date_updated: null } })] });
      await clock.advance(6000);
      expect(books(snap)).toEqual([]);
      sources.stop();
    });

    it('they are kept for as long as an own look runs', async () => {
      let release;
      const { clock, set, snap, sources } = open({
        handlers: {
          tasks: oneBook,
          changes: () => new Promise((resolve) => { release = () => resolve({ tasks: [makeRawTask('t', 'L-dig', { updatedAt: 3000 })], last_page: true }); }),
        },
      });
      await clock.flush();
      readLeave();
      await clock.flush();
      set({ changes: [closed] });
      await clock.advance(2 * MINUTE);
      set({ changes: [makeRawTask('other', 'L-cov', { updatedAt: 2 * MINUTE })] });
      await clock.advance(6000);
      release();
      await clock.flush();
      expect(books(snap)).toEqual([]);
      sources.stop();
    });

    it('one that came before a full read began does not replace what the read brought with the same date', async () => {
      let status = 'in progress';
      let state = 'new request';
      const updatedAt = 59 * MINUTE;
      const { clock, set, snap, sources } = open({
        handlers: {
          tasks: ({ key }) => ({
            tasks: key === 'digitization' ? [makeRawTask('t', 'L-dig', { status, updatedAt })] : key === 'leave' ? [makeRawLeave('lv', { status: state, updatedAt })] : [],
            last_page: true,
          }),
        },
      });
      await clock.flush();
      await clock.advance(59.5 * MINUTE);
      set({ changes: [makeRawTask('t', 'L-dig', { updatedAt }), makeRawLeave('lv', { updatedAt })].map((raw) => ({ ...raw, name: 'As it was' })) });
      await clock.advance(6000);
      status = 'qc';
      state = 'approved';
      await clock.advance(30 * SECOND);
      expect(books(snap)).toEqual(['qc']);
      expect(snap().data.leaves.map((leave) => leave.state)).toEqual(['approved']);
      sources.stop();
    });
  });

  it('a first answer that is already about tomorrow is asked for again in full', async () => {
    const at = Date.parse('2026-12-20T21:59:55Z'); // 23:59:55
    const fresh = entry('b', '101', at + 5500, at + 5800);
    const { clock, asked, snap, sources } = open({ clock: makeClock(at), first: { day: '2026-12-21', today: [fresh] } });
    await clock.flush();
    expect(snap().data.entries).toBeNull();
    await clock.advance(6000); // 00:00:01
    expect(asked.map(({ since }) => since)).toEqual([null, null]);
    expect(snap().data.entries).toEqual([fresh]);
    sources.stop();
  });

  for (const hours of [1, -1]) {
    it(`what came before the first answer moves along when the device clock is ${hours} h off`, async () => {
      let answerStore;
      let answerLive;
      const { clock, storeData, server, snap, sources } = open({
        clock: makeClock(START + hours * HOUR),
        started: false,
        first: { skew: -hours * HOUR },
        handlers: { store: () => new Promise((resolve) => { answerStore = () => resolve({ ...storeData, now: clock.now() + server.skew }); }) },
      });
      server.next = (since, answer) => new Promise((resolve) => { answerLive = () => resolve(answer(since)); });
      sources.start();
      await clock.flush();
      expect(snap().status.members).toMatchObject({ at: START + hours * HOUR, state: 'ok' });
      await clock.advance(2000);
      answerLive();
      await clock.flush();
      expect(snap().status.members).toMatchObject({ at: START, state: 'ok' });
      answerStore();
      await clock.flush();
      expect(snap().status.store.at).toBe(START + 2000);
      sources.stop();
    });
  }
});