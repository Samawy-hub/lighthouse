import { describe, it, expect, vi } from 'vitest';
import { applySettings, createSources, readLeave, readOlder, readStore, wake } from '../sources.js';
import { ApiError } from '../api.js';
import { cairoDay as cairoDayOf } from '../../rules/time.js';
import { makeClock, makeHub, makeMembers, makeMemoryDevice, makeRawLeave, makeRawTask, makeSources, makeStore, makeStubApi, START } from './fakes.js';

describe('sources', () => {
  it('takes members only as {team} of the configured workspace; anything else is clickup_down', async () => {
    const { team } = makeMembers(['101']);
    const cases = [
      [{ team }, 'ok', null],
      [{ team: { ...team, id: 'team-2' } }, 'failed', 'clickup_down'],
      [{ team: { id: 'team-1' } }, 'failed', 'clickup_down'],
      [{ teams: [team] }, 'failed', 'clickup_down'],
      [{}, 'failed', 'clickup_down'],
      [null, 'failed', 'clickup_down'],
    ];
    for (const [answer, state, code] of cases) {
      const clock = makeClock();
      // The saved store is there first, so the configured workspace is known when the members arrive.
      const storeData = makeStore({ peopleIds: ['101'] });
      const sources = createSources({
        api: makeStubApi({ now: clock.now, storeData, membersData: answer }),
        device: makeMemoryDevice({ store: { data: storeData, at: clock.now() } }),
        now: clock.now,
        setTimer: clock.setTimer,
        clearTimer: clock.clearTimer,
        isVisible: () => true,
      });
      sources.start();
      await clock.flush();
      const { data, status } = sources.snapshot();
      expect(status.members, JSON.stringify(answer)).toMatchObject({ state, code });
      expect(data.members?.map((m) => m.id) ?? null).toEqual(state === 'ok' ? ['101'] : null);
      sources.stop();
    }
  });

  it('follows reading times: live as the server says, store 60s, older/full lists/members hourly, changes never without a gap; max 4 in flight; never reads counts lists', async () => {
    const clock = makeClock();
    const storeData = makeStore({ peopleIds: ['101', '102'] });
    const api = makeStubApi({ now: clock.now, storeData, membersData: makeMembers(['101', '102']) });
    const device = makeMemoryDevice();

    const sources = createSources({
      api,
      device,
      now: clock.now,
      setTimer: clock.setTimer,
      clearTimer: clock.clearTimer,
      onChange: () => {},
      isVisible: () => true,
    });

    sources.start();
    await clock.flush();

    expect(api.maxInFlight).toBeLessThanOrEqual(4);
    // counts list is never requested
    expect(api.calls.some((c) => c.params?.key === 'exceptions')).toBe(false);

    const countSince = (startIdx, pred) => api.calls.slice(startIdx).filter(pred).length;

    const afterStart = api.calls.length;
    await clock.advance(30_000);
    expect(countSince(afterStart, (c) => c.source === 'live')).toBe(5);
    expect(countSince(afterStart, () => true)).toBe(5);

    const after30s = api.calls.length;
    await clock.advance(30_000);
    expect(countSince(after30s, (c) => c.source === 'live')).toBe(5);
    expect(countSince(after30s, (c) => c.source === 'store')).toBe(1);
    expect(countSince(after30s, () => true)).toBe(6);

    // Advance to 59 minutes: no hourly re-reads yet
    const beforeHourly = api.calls.length;
    await clock.advance(58 * 60_000);
    expect(countSince(beforeHourly, (c) => c.source === 'members')).toBe(0);
    expect(countSince(beforeHourly, (c) => c.source === 'tasks')).toBe(0);

    // Advance 1 more minute (59:00 -> 60:00): hourly sources re-read
    const atHour = api.calls.length;
    await clock.advance(60_000);
    expect(countSince(atHour, (c) => c.source === 'members')).toBe(1);
    expect(countSince(atHour, (c) => c.source === 'tasks')).toBeGreaterThanOrEqual(5);
    expect(countSince(atHour, (c) => c.source === 'entries' && c.params.from !== c.params.to)).toBe(1);
    // The live answers hold the timers, today and the changes, so nothing else ever asks for them.
    expect(countSince(0, (c) => c.source === 'timer' || c.source === 'changes')).toBe(0);
    expect(countSince(0, (c) => c.source === 'entries' && c.params.from === c.params.to)).toBe(0);

    sources.stop();
  });

  it('asks ClickUp nothing itself after the first minute (10 minutes, 8 people, normal data): the server does, once for every page', async () => {
    const clock = makeClock();
    const eight = ['101', '102', '103', '104', '105', '106', '107', '108'];
    const storeData = makeStore({ peopleIds: eight });
    const bookTasks = [
      makeRawTask('b1', 'L-dig', { updatedAt: 1000 }),
      makeRawTask('b2', 'L-dig', { updatedAt: 1000 }),
    ];
    const api = makeStubApi({
      now: clock.now,
      storeData,
      membersData: makeMembers(eight),
      handlers: {
        tasks: ({ key }) => {
          if (key === 'digitization') return { tasks: bookTasks, last_page: true };
          return { tasks: [], last_page: true };
        },
        since: () => ({
          b1: { current_status: { total_time: { since: '1700000000000' } } },
          b2: { current_status: { total_time: { since: '1700000000000' } } },
        }),
      },
    });
    const device = makeMemoryDevice();

    const sources = createSources({
      api,
      device,
      now: clock.now,
      setTimer: clock.setTimer,
      clearTimer: clock.clearTimer,
      onChange: () => {},
      isVisible: () => true,
    });

    sources.start();
    await clock.flush();
    // Advance through first minute (just under 60s so minute 1 completes)
    await clock.advance(59_999);
    const afterFirstMinute = api.calls.length;

    // Now measure each of the next 9 minutes (minutes 2..10)
    const perMinute = [];
    for (let m = 0; m < 9; m += 1) {
      const start = api.calls.length;
      await clock.advance(60_000);
      const clickupCount = api.calls.slice(start).filter((c) => c.clickup).length;
      perMinute.push(clickupCount);
    }

    expect(api.maxInFlight).toBeLessThanOrEqual(4);
    expect(perMinute).toEqual([0, 0, 0, 0, 0, 0, 0, 0, 0]);
    expect(api.calls.slice(afterFirstMinute).filter((c) => c.source === 'live')).toHaveLength(90);

    sources.stop();
  });

  it('makes no requests while tab is hidden and reads at once when shown again', async () => {
    const clock = makeClock();
    const storeData = makeStore({ peopleIds: ['101'] });
    const api = makeStubApi({ now: clock.now, storeData, membersData: makeMembers(['101']) });
    const device = makeMemoryDevice();

    const sources = createSources({
      api,
      device,
      now: clock.now,
      setTimer: clock.setTimer,
      clearTimer: clock.clearTimer,
      onChange: () => {},
      isVisible: () => true,
    });

    sources.start();
    await clock.flush();

    sources.visibility(false);
    const beforeHidden = api.calls.length;
    await clock.advance(5 * 60_000);
    expect(api.calls.length).toBe(beforeHidden);

    sources.visibility(true);
    await clock.flush();
    expect(api.calls.length).toBeGreaterThan(beforeHidden);
    expect(api.calls.slice(beforeHidden).filter((c) => c.source === 'live')).toHaveLength(1);

    sources.stop();
  });

  it('stops all other reads for retryAfter seconds when a live answer says slow_down, and keeps data age', async () => {
    const clock = makeClock();
    const storeData = makeStore({ peopleIds: ['101'] });
    let shouldSlowDown = false;
    const api = makeStubApi({
      now: clock.now,
      storeData,
      membersData: makeMembers(['101']),
      handlers: {
        timer: () => {
          if (shouldSlowDown) throw new ApiError('slow_down', 40);
          return { data: null };
        },
      },
    });
    const device = makeMemoryDevice();

    const sources = createSources({
      api,
      device,
      now: clock.now,
      setTimer: clock.setTimer,
      clearTimer: clock.clearTimer,
      onChange: () => {},
      isVisible: () => true,
    });

    sources.start();
    await clock.flush();
    const initialAt = sources.snapshot().status.timers.at;
    expect(initialAt).toBe(clock.now());

    shouldSlowDown = true;
    await clock.advance(36_000);
    expect(sources.snapshot().status.timers.state).toBe('failed');
    expect(sources.snapshot().status.timers.code).toBe('slow_down');
    expect(sources.snapshot().status.timers.at).toBe(initialAt);

    // The last such answer came now, so the store that is due at 60 s waits until 76 s.
    shouldSlowDown = false;
    const others = () => api.calls.filter((c) => c.source !== 'live').length;
    const callsAtSlowDown = others();
    await clock.advance(39_999);
    expect(others()).toBe(callsAtSlowDown);
    expect(sources.snapshot().status.timers.state).toBe('ok'); // the stream went on

    await clock.advance(1);
    expect(others()).toBeGreaterThan(callsAtSlowDown);

    sources.stop();
  });

  it('handles changes: removes book now complete, replaces waiting leave with approved, paginates 100 tasks, keeps newer updatedAt, asks since from 5 min before what it knows', async () => {
    const clock = makeClock();
    const storeData = makeStore({ peopleIds: ['101'] });
    let changeStep = 0;
    const seenChangeParams = [];

    const api = makeStubApi({
      now: clock.now,
      storeData,
      membersData: makeMembers(['101']),
      handlers: {
        tasks: ({ key }) => {
          if (key === 'digitization') {
            return {
              tasks: [
                makeRawTask('b1', 'L-dig', { status: 'in progress', updatedAt: 1000 }),
                makeRawTask('b2', 'L-dig', { status: 'in progress', updatedAt: 5000 }),
              ],
              last_page: true,
            };
          }
          if (key === 'leave') {
            return {
              tasks: [makeRawLeave('lv-1', { status: 'new request', updatedAt: 1000 })],
              last_page: true,
            };
          }
          return { tasks: [], last_page: true };
        },
        changes: ({ isLive, ...params }) => {
          if (isLive) return { tasks: [], last_page: true }; // the page's own look is tested here
          seenChangeParams.push(params);
          if (changeStep === 0) {
            if (params.page === 0) {
              // 100 tasks on page 0 -> must read page 1 too
              const page0 = Array.from({ length: 100 }, (_, i) =>
                makeRawTask(`svc-${i}`, 'L-cov', { updatedAt: 2000 }),
              );
              return { tasks: page0, last_page: false };
            }
            return {
              tasks: [
                // b1 becomes complete -> leaves open books (even if a stale copy arrives after it)
                makeRawTask('b1', 'L-dig', { status: 'complete', statusType: 'closed', updatedAt: 6000 }),
                makeRawTask('b1', 'L-dig', { status: 'in progress', statusType: 'custom', updatedAt: 3000 }),
                // older copy of b2 must NOT overwrite newer b2 (updatedAt 5000)
                makeRawTask('b2', 'L-dig', { status: 'qc', updatedAt: 4000 }),
                // lv-1 becomes approved -> replaces waiting leave
                makeRawLeave('lv-1', { status: 'approved', updatedAt: 6000 }),
              ],
              last_page: true,
            };
          }
          return { tasks: [], last_page: true };
        },
        since: () => ({
          b1: { current_status: { total_time: { since: '1700000001000' } } },
          b2: { current_status: { total_time: { since: '1700000002000' } } },
        }),
      },
    });
    const device = makeMemoryDevice();

    const sources = createSources({
      api,
      device,
      now: clock.now,
      setTimer: clock.setTimer,
      clearTimer: clock.clearTimer,
      onChange: () => {},
      isVisible: () => true,
    });

    const startTime = clock.now();
    sources.start();
    await clock.flush();

    expect(sources.snapshot().data.tasks.digitization.map((t) => t.id)).toEqual(['b1', 'b2']);
    expect(sources.snapshot().data.leaves[0].state).toBe('waiting');

    await clock.advance(60_000);
    readLeave();
    await clock.flush();
    changeStep = 1;

    // The last live answer came a minute after the start.
    expect(seenChangeParams[0].since).toBe(startTime + 60_000 - 5 * 60_000);
    expect(seenChangeParams.map((p) => p.page)).toEqual([0, 1]);

    // b1 left open books; b2 kept its newer status ('in progress', not overwritten by older 'qc')
    expect(sources.snapshot().data.tasks.digitization.map((t) => t.id)).toEqual(['b2']);
    expect(sources.snapshot().data.tasks.digitization[0].status).toBe('in progress');

    // 100 services from page 0 merged
    expect(sources.snapshot().data.tasks.covers).toHaveLength(100);

    // Waiting leave replaced with approved
    expect(sources.snapshot().data.leaves).toHaveLength(1);
    expect(sources.snapshot().data.leaves[0].id).toBe('lv-1');
    expect(sources.snapshot().data.leaves[0].state).toBe('approved');

    sources.stop();
  });

  for (const [name, wrongBy] of [['10 minutes fast', 10 * 60_000], ['10 minutes slow', -10 * 60_000]]) {
    it(`asks what changed in the server's time when the clock of the device is ${name}`, async () => {
      const clock = makeClock();
      const serverNow = () => clock.now() - wrongBy;
      const storeData = makeStore({ peopleIds: ['101'] });
      const asked = [];
      const sources = createSources({
        api: makeStubApi({
          now: serverNow,
          storeData,
          membersData: makeMembers(['101']),
          handlers: {
            changes: ({ since, isLive }) => {
              if (!isLive) asked.push(serverNow() - since);
              return { tasks: [], last_page: true };
            },
          },
        }),
        device: makeMemoryDevice(),
        now: clock.now,
        setTimer: clock.setTimer,
        clearTimer: clock.clearTimer,
        isVisible: () => true,
      });
      sources.start();
      await clock.flush();
      for (let look = 0; look < 2; look += 1) {
        await clock.advance(60_000);
        readLeave();
        await clock.flush();
      }
      // Each look reaches back 5 minutes before the live answer that has just come.
      expect(asked).toEqual([5 * 60_000, 5 * 60_000]);
      // So does the age of what is shown: it is compared with the server's times.
      const { leave } = sources.snapshot().status;
      expect(leave.state).toBe('ok');
      expect(serverNow() - leave.at).toBeGreaterThanOrEqual(0);
      expect(serverNow() - leave.at).toBeLessThanOrEqual(30_000);
      expect(sources.snapshot().status.members.at).toBe(serverNow() - 120_000); // read before the store told the time
      sources.stop();
    });
  }

  it('keeps last good leave data when page 3 of leave fails, while other sources go on', async () => {
    const clock = makeClock();
    const storeData = makeStore({ peopleIds: ['101'] });
    const cachedLeaves = [
      {
        id: 'lv-old',
        url: 'https://app.clickup.com/t/lv-old',
        user: '101',
        type: 'Sick',
        from: '2026-12-20',
        to: '2026-12-20',
        state: 'approved',
        filedAt: 1000,
        home: false,
        loggedHere: false,
        problem: null,
      },
    ];
    const device = makeMemoryDevice({
      leave: { data: cachedLeaves, at: 500 },
    });

    const api = makeStubApi({
      now: clock.now,
      storeData,
      membersData: makeMembers(['101']),
      handlers: {
        tasks: ({ key, page }) => {
          if (key === 'leave') {
            if (page === 0 || page === 1) {
              const items = Array.from({ length: 100 }, (_, i) =>
                makeRawLeave(`lv-p${page}-${i}`),
              );
              return { tasks: items, last_page: false };
            }
            throw new ApiError('clickup_down');
          }
          if (key === 'digitization') {
            return { tasks: [makeRawTask('b1', 'L-dig')], last_page: true };
          }
          return { tasks: [], last_page: true };
        },
        since: () => ({ b1: { current_status: { total_time: { since: '1700000001000' } } } }),
      },
    });

    const sources = createSources({
      api,
      device,
      now: clock.now,
      setTimer: clock.setTimer,
      clearTimer: clock.clearTimer,
      onChange: () => {},
      isVisible: () => true,
    });

    sources.start();
    await clock.flush();

    const snap = sources.snapshot();
    expect(snap.status.leave.state).toBe('failed');
    expect(snap.status.leave.code).toBe('clickup_down');
    expect(snap.status.leave.at).toBe(500);
    expect(snap.data.leaves).toEqual(cachedLeaves);

    // Other sources succeeded
    expect(snap.status.books.state).toBe('ok');
    expect(snap.data.tasks.digitization).toHaveLength(1);
    expect(snap.status.timers.state).toBe('ok');

    sources.stop();
  });

  it('asks time in status only for new tasks and tasks whose status changed, 100 at a time', async () => {
    const clock = makeClock();
    const storeData = makeStore({ peopleIds: ['101'] });
    const sinceCalls = [];
    let nextChangeTasks = [];

    const initialBooks = Array.from({ length: 120 }, (_, i) =>
      makeRawTask(`b-${i}`, 'L-dig', { status: 'in progress', updatedAt: 1000 }),
    );

    const api = makeStubApi({
      now: clock.now,
      storeData,
      membersData: makeMembers(['101']),
      handlers: {
        tasks: ({ key, page }) => {
          if (key === 'digitization') {
            const slice = initialBooks.slice(page * 100, (page + 1) * 100);
            return { tasks: slice, last_page: (page + 1) * 100 >= initialBooks.length };
          }
          return { tasks: [], last_page: true };
        },
        changes: () => ({ tasks: nextChangeTasks, last_page: true }),
        since: ({ ids }) => {
          const idList = String(ids).split(',');
          sinceCalls.push(idList);
          const out = {};
          for (const id of idList) {
            out[id] = { current_status: { total_time: { since: String(clock.now() - 1000) } } };
          }
          return out;
        },
      },
    });

    const device = makeMemoryDevice();
    const sources = createSources({
      api,
      device,
      now: clock.now,
      setTimer: clock.setTimer,
      clearTimer: clock.clearTimer,
      onChange: () => {},
      isVisible: () => true,
    });

    sources.start();
    await clock.flush();

    // 120 books -> 2 batches: 100 and 20
    expect(sinceCalls).toHaveLength(2);
    expect(sinceCalls[0]).toHaveLength(100);
    expect(sinceCalls[1]).toHaveLength(20);
    expect(sources.snapshot().data.since['b-0']).toBeTypeOf('number');

    // Change 1: b-0 updated WITHOUT status change, b-1 changed status, b-new is brand new
    sinceCalls.length = 0;
    nextChangeTasks = [
      makeRawTask('b-0', 'L-dig', { status: 'in progress', updatedAt: 2000 }),
      makeRawTask('b-1', 'L-dig', { status: 'qc', updatedAt: 2000 }),
      makeRawTask('b-new', 'L-dig', { status: 'in progress', updatedAt: 2000 }),
    ];
    await clock.advance(60_000);

    expect(sinceCalls).toHaveLength(1);
    expect(sinceCalls[0].sort()).toEqual(['b-1', 'b-new']);

    // Next minute with no changes -> 0 since calls
    sinceCalls.length = 0;
    nextChangeTasks = [];
    await clock.advance(60_000);
    expect(sinceCalls).toHaveLength(0);

    sources.stop();
  });

  it('never saves raw project emails, phones, or prices to device storage', async () => {
    const clock = makeClock();
    const storeData = makeStore({ peopleIds: ['101'] });
    const api = makeStubApi({
      now: clock.now,
      storeData,
      membersData: makeMembers(['101']),
      handlers: {
        tasks: ({ key }) => {
          if (key === 'projects') {
            return {
              tasks: [
                makeRawTask('p1', 'L-prj', {
                  extra: {
                    description: 'client@example.test / +201112223334 / 9900 EGP',
                    custom_fields: [
                      { id: 'fld_email', value: 'client@example.test' },
                      { id: 'fld_phone', value: '+201112223334' },
                      { id: 'fld_price', value: '9900' },
                    ],
                  },
                }),
              ],
              last_page: true,
            };
          }
          return { tasks: [], last_page: true };
        },
      },
    });
    const device = makeMemoryDevice();

    const sources = createSources({
      api,
      device,
      now: clock.now,
      setTimer: clock.setTimer,
      clearTimer: clock.clearTimer,
      onChange: () => {},
      isVisible: () => true,
    });

    sources.start();
    await clock.flush();

    const dumped = JSON.stringify([...device.saved.entries()]);
    expect(dumped).not.toContain('client@example.test');
    expect(dumped).not.toContain('+201112223334');
    expect(dumped).not.toContain('9900');

    sources.stop();
  });

  it('handles a member in settings who left the workspace without throwing', async () => {
    const clock = makeClock();
    const storeData = makeStore({ peopleIds: ['101', '999'] }); // 999 left the workspace
    const api = makeStubApi({
      now: clock.now,
      storeData,
      membersData: makeMembers(['101']),
    });
    const device = makeMemoryDevice();

    const sources = createSources({
      api,
      device,
      now: clock.now,
      setTimer: clock.setTimer,
      clearTimer: clock.clearTimer,
      onChange: () => {},
      isVisible: () => true,
    });

    sources.start();
    await clock.flush();

    const snap = sources.snapshot();
    expect(snap.data.members.map((m) => m.id)).toEqual(['101']);
    expect(snap.data.members.find((m) => m.id === '999')).toBeUndefined();
    expect(snap.status.members.state).toBe('ok');

    sources.stop();
  });

  it('shows last cached data immediately on reload with its time, then updates with new data', async () => {
    const clock = makeClock();
    const cachedAt = clock.now() - 10 * 60_000;
    const cachedMembers = [{ id: '101', name: 'Old Name', first: 'Old', photo: null }];
    const device = makeMemoryDevice({
      members: { data: cachedMembers, at: cachedAt },
    });

    let resolveMembers;
    const storeData = makeStore({ peopleIds: ['101'] });
    const api = makeStubApi({
      now: clock.now,
      storeData,
      membersData: makeMembers(['101']),
      handlers: {
        members: () =>
          new Promise((resolve) => {
            resolveMembers = resolve;
          }),
      },
    });

    const snapshots = [];
    const sources = createSources({
      api,
      device,
      now: clock.now,
      setTimer: clock.setTimer,
      clearTimer: clock.clearTimer,
      onChange: (snap) => snapshots.push(structuredClone(snap)),
      isVisible: () => true,
    });

    sources.start();
    await clock.flush();

    // Cached data shown immediately with its old timestamp while fresh data is still loading
    const duringLoad = sources.snapshot();
    expect(duringLoad.data.members).toEqual(cachedMembers);
    expect(duringLoad.status.members.at).toBe(cachedAt);
    expect(duringLoad.status.members.state).toBe('loading');

    // Now fresh data arrives
    resolveMembers(makeMembers(['101', '102']));
    await clock.flush();

    const afterLoad = sources.snapshot();
    expect(afterLoad.data.members.map((m) => m.id)).toEqual(['101', '102']);
    expect(afterLoad.status.members.at).toBe(clock.now());
    expect(afterLoad.status.members.state).toBe('ok');

    sources.stop();
  });

  it('ignores negative-duration running entries in today (timers source owns them)', async () => {
    const clock = makeClock();
    const storeData = makeStore({ peopleIds: ['101'] });
    const start = clock.now() - 30 * 60_000;
    const end = clock.now() - 10 * 60_000;
    const api = makeStubApi({
      now: clock.now,
      storeData,
      membersData: makeMembers(['101']),
      handlers: {
        timer: () => ({
          data: { id: 'e-run', user: { id: 101 }, start: String(end), duration: String(-end), task: '0' },
        }),
        entries: ({ from, to }) => {
          if (from === to) {
            return {
              data: [
                { id: 'e-done', user: { id: 101 }, start: String(start), end: String(end), duration: String(end - start), task: '0' },
                { id: 'e-run', user: { id: 101 }, start: String(end), duration: String(-end), task: '0' },
              ],
            };
          }
          return { data: [] };
        },
      },
    });
    const device = makeMemoryDevice();

    const sources = createSources({
      api,
      device,
      now: clock.now,
      setTimer: clock.setTimer,
      clearTimer: clock.clearTimer,
      onChange: () => {},
      isVisible: () => true,
    });

    sources.start();
    await clock.flush();

    const snap = sources.snapshot();
    expect(snap.data.running['101'].id).toBe('e-run');
    expect(snap.data.running['101'].end).toBeNull();
    expect(snap.data.entries.map((e) => e.id)).toEqual(['e-done']);

    sources.stop();
  });

  it('stops everything on signed_out until retry(), and stops only ClickUp reads on key_refused while continuing store', async () => {
    const clock = makeClock();
    const storeData = makeStore({ peopleIds: ['101'] });
    let mode = 'signed_out';
    const api = makeStubApi({
      now: clock.now,
      storeData,
      membersData: makeMembers(['101']),
      handlers: {
        store: () => {
          if (mode === 'signed_out') throw new ApiError('signed_out');
          return structuredClone(storeData);
        },
        timer: () => {
          if (mode === 'key_refused') throw new ApiError('key_refused');
          return { data: null };
        },
      },
    });
    const device = makeMemoryDevice();

    const sources = createSources({
      api,
      device,
      now: clock.now,
      setTimer: clock.setTimer,
      clearTimer: clock.clearTimer,
      onChange: () => {},
      isVisible: () => true,
    });

    sources.start();
    await clock.flush();
    expect(sources.snapshot().signedOut).toBe(true);

    const callsWhenSignedOut = api.calls.length;
    await clock.advance(5 * 60_000);
    expect(api.calls.length).toBe(callsWhenSignedOut);

    // Retry with key_refused on ClickUp
    mode = 'key_refused';
    sources.retry();
    await clock.flush();
    expect(sources.snapshot().signedOut).toBe(false);
    expect(sources.snapshot().status.timers.code).toBe('key_refused');

    const callsAfterKeyRefused = api.calls.length;
    await clock.advance(2 * 60_000);
    const later = api.calls.slice(callsAfterKeyRefused);
    expect(later.filter((c) => c.source === 'store').length).toBe(2);
    expect(later.filter((c) => c.clickup).length).toBe(0);

    // Retry once key is fixed
    mode = 'ok';
    sources.retry();
    await clock.flush();
    expect(sources.snapshot().status.timers.state).toBe('ok');

    sources.stop();
  });

  it('backs off on errors: the live route up to 1 minute, the other reads up to 5', async () => {
    const clock = makeClock();
    const storeData = makeStore({ peopleIds: ['101'] });
    const asked = { live: [], members: [] };
    const fail = (source, code) => () => {
      asked[source].push(clock.now());
      throw new ApiError(code);
    };
    const api = makeStubApi({
      now: clock.now,
      storeData,
      handlers: { live: fail('live', 'offline'), members: fail('members', 'clickup_down') },
    });
    const device = makeMemoryDevice();

    const sources = createSources({
      api,
      device,
      now: clock.now,
      setTimer: clock.setTimer,
      clearTimer: clock.clearTimer,
      onChange: () => {},
      isVisible: () => true,
    });

    sources.start();
    await clock.flush();
    await clock.advance(20 * 60_000);

    const gaps = (times) => times.slice(1).map((time, i) => (time - times[i]) / 1000);
    expect(gaps(asked.live).slice(0, 7)).toEqual([6, 12, 24, 48, 60, 60, 60]);
    expect(gaps(asked.members)).toEqual([60, 120, 240, 300, 300]);

    sources.stop();
  });

  it('1. distinguishes never loaded (null / absent) from loaded and empty ([] / {})', async () => {
    const clock = makeClock();
    const storeData = makeStore({ peopleIds: ['101'] });
    let resolveOlder;
    let resolveLeave;
    const api = makeStubApi({
      now: clock.now,
      storeData,
      membersData: { team: { id: 'team-1', members: [] } },
      handlers: {
        entries: ({ from, to }) => {
          if (from !== to) {
            return new Promise((r) => {
              resolveOlder = r;
            });
          }
          return { data: [] };
        },
        tasks: ({ key }) => {
          if (key === 'leave') {
            return new Promise((r) => {
              resolveLeave = r;
            });
          }
          if (key === 'home') {
            return { tasks: [makeRawLeave('hm-1', { status: 'approved' })], last_page: true };
          }
          return { tasks: [], last_page: true };
        },
      },
    });
    const device = makeMemoryDevice();
    const sources = createSources({
      api,
      device,
      now: clock.now,
      setTimer: clock.setTimer,
      clearTimer: clock.clearTimer,
      onChange: () => {},
      isVisible: () => true,
    });

    // Before start: everything unloaded is null, tasks/lists have no keys
    const initial = sources.snapshot().data;
    expect(initial.members).toBeNull();
    expect(initial.running).toBeNull();
    expect(initial.entries).toBeNull();
    expect(initial.leaves).toBeNull();
    expect(initial.store).toBeNull();
    expect(initial.tasks).toEqual({});
    expect(initial.lists).toEqual({});

    sources.start();
    await clock.flush();

    // today loaded, older still pending -> entries must still be null
    // home loaded, leave still pending -> leaves must still be null
    const partial = sources.snapshot().data;
    expect(partial.entries).toBeNull();
    expect(partial.leaves).toBeNull();
    expect(partial.members).toEqual([]);
    expect(partial.tasks.digitization).toEqual([]);

    // Finish older and leave (empty leave, home has 1 row)
    resolveOlder({ data: [] });
    resolveLeave({ tasks: [], last_page: true });
    await clock.flush();

    const loaded = sources.snapshot().data;
    expect(loaded.entries).toEqual([]);
    expect(loaded.leaves).toHaveLength(1);
    expect(loaded.leaves[0].home).toBe(true);

    sources.stop();
  });

  it('2. treats 200 answers missing expected data as clickup_down and keeps last good data', async () => {
    const clock = makeClock();
    const storeData = makeStore({ peopleIds: ['101'] });
    let corrupt = false;
    const start = clock.now() - 60_000;
    const api = makeStubApi({
      now: clock.now,
      storeData,
      membersData: makeMembers(['101']),
      handlers: {
        members: () => (corrupt ? { team: null } : makeMembers(['101'])),
        timer: () => ({ data: { id: 'run-1', user: { id: 101 }, start: String(start), duration: String(-start), task: '0' } }),
        entries: () =>
          corrupt
            ? { ok: true }
            : { data: [{ id: 'e1', user: { id: 101 }, start: String(start - 60_000), end: String(start), duration: '60000', task: '0' }] },
        tasks: ({ key }) => {
          if (key === 'digitization') {
            return corrupt ? { last_page: true } : { tasks: [makeRawTask('b1', 'L-dig')], last_page: true };
          }
          return { tasks: [], last_page: true };
        },
        since: () => ({ b1: { current_status: { total_time: { since: '1700000000000' } } } }),
      },
    });
    const device = makeMemoryDevice();
    const sources = createSources({
      api,
      device,
      now: clock.now,
      setTimer: clock.setTimer,
      clearTimer: clock.clearTimer,
      onChange: () => {},
      isVisible: () => true,
    });

    sources.start();
    await clock.flush();

    expect(sources.snapshot().data.running['101'].id).toBe('run-1');
    expect(sources.snapshot().data.entries).toHaveLength(1);
    expect(sources.snapshot().data.members).toHaveLength(1);
    expect(sources.snapshot().data.tasks.digitization).toHaveLength(1);

    corrupt = true;
    api.live = async () => ({}); // the server checks what ClickUp gives; the page checks the server
    await clock.advance(60 * 60_000);

    const snap = sources.snapshot();
    expect(snap.status.timers.state).toBe('failed');
    expect(snap.status.timers.code).toBe('clickup_down');
    expect(snap.data.running['101'].id).toBe('run-1');
    expect(snap.status.today.state).toBe('failed');
    expect(snap.status.today.code).toBe('clickup_down');
    expect(snap.data.entries).toHaveLength(1);
    expect(snap.status.members.state).toBe('failed');
    expect(snap.status.members.code).toBe('clickup_down');
    expect(snap.data.members).toHaveLength(1);
    expect(snap.status.books.state).toBe('failed');
    expect(snap.status.books.code).toBe('clickup_down');
    expect(snap.data.tasks.digitization).toHaveLength(1);

    sources.stop();
  });

  it('3. fetchPaged stops only on last_page === true or an empty page, never on a short page', async () => {
    const clock = makeClock();
    const storeData = makeStore({ peopleIds: ['101'] });
    const leavePagesSeen = [];
    const servicesPagesSeen = [];
    const api = makeStubApi({
      now: clock.now,
      storeData,
      membersData: makeMembers(['101']),
      handlers: {
        tasks: ({ key, page }) => {
          if (key === 'leave') {
            leavePagesSeen.push(page);
            // Short page (2 tasks < 100) with last_page: false -> must keep reading until last_page: true
            if (page === 0) return { tasks: [makeRawLeave('lv-1'), makeRawLeave('lv-2')], last_page: false };
            return { tasks: [makeRawLeave('lv-3')], last_page: true };
          }
          if (key === 'covers') {
            servicesPagesSeen.push(page);
            // Short page with last_page: false -> must read page 1 which is empty and stops
            if (page === 0) return { tasks: [makeRawTask('s1', 'L-cov')], last_page: false };
            return { tasks: [], last_page: false };
          }
          return { tasks: [], last_page: true };
        },
      },
    });
    const device = makeMemoryDevice();
    const sources = createSources({
      api,
      device,
      now: clock.now,
      setTimer: clock.setTimer,
      clearTimer: clock.clearTimer,
      onChange: () => {},
      isVisible: () => true,
    });

    sources.start();
    await clock.flush();

    expect(leavePagesSeen).toEqual([0, 1]);
    expect(sources.snapshot().data.leaves.map((l) => l.id)).toEqual(['lv-1', 'lv-2', 'lv-3']);
    expect(servicesPagesSeen).toEqual([0, 1]);
    expect(sources.snapshot().data.tasks.covers.map((t) => t.id)).toEqual(['s1']);

    sources.stop();
  });

  it('4. sets today to null across Cairo midnight and stale cache (ignoring stale timers), moves yesterday entries into older, and reads older at once', async () => {
    // 2026-12-20 21:59:30Z = 2026-12-20 23:59:30 Africa/Cairo
    const clock = makeClock(Date.parse('2026-12-20T21:59:30Z'));
    const storeData = makeStore({ peopleIds: ['101'] });
    const eStart = Date.parse('2026-12-20T10:00:00Z');
    const eEnd = Date.parse('2026-12-20T11:00:00Z');
    const day1Entry = {
      id: 'e-day1',
      user: { id: 101 },
      start: String(eStart),
      end: String(eEnd),
      duration: String(eEnd - eStart),
      task: '0',
    };

    let olderCallsAfterMidnight = 0;
    let holdAfterMidnight = false;
    let resolveToday;
    let resolveOlder;
    const api = makeStubApi({
      now: clock.now,
      storeData,
      membersData: makeMembers(['101']),
      handlers: {
        entries: ({ from, to }) => {
          if (from === to) {
            if (holdAfterMidnight && from === '2026-12-21') {
              return new Promise((r) => {
                resolveToday = r;
              });
            }
            return { data: from === '2026-12-20' ? [day1Entry] : [] };
          }
          if (holdAfterMidnight) {
            olderCallsAfterMidnight += 1;
            return new Promise((r) => {
              resolveOlder = r;
            });
          }
          return { data: [] };
        },
      },
    });
    const device = makeMemoryDevice();
    const sources = createSources({
      api,
      device,
      now: clock.now,
      setTimer: clock.setTimer,
      clearTimer: clock.clearTimer,
      onChange: () => {},
      isVisible: () => true,
    });

    sources.start();
    await clock.flush();
    expect(sources.snapshot().data.entries.map((e) => e.id)).toEqual(['e-day1']);

    // Cross Cairo midnight (2026-12-21 00:00:00 Cairo) while holding both new-day today and older
    holdAfterMidnight = true;
    await clock.advance(30_000);

    // Before new-day today is read, data.entries MUST be null (not [] -> nobody looks "not started")
    expect(olderCallsAfterMidnight).toBe(1); // before the live answer is there
    expect(sources.snapshot().data.entries).toBeNull();

    // Once new-day today arrives (even while older is still pending), moved day1 entry is present!
    resolveToday({ data: [] });
    await clock.flush();
    expect(sources.snapshot().data.entries.map((e) => e.id)).toEqual(['e-day1']);

    resolveOlder({ data: [day1Entry] });
    await clock.flush();
    expect(sources.snapshot().data.entries.map((e) => e.id)).toEqual(['e-day1']);
    sources.stop();

    // Device reload when saved `today` and `timers` are from an earlier Cairo day
    const nextDayClock = makeClock(Date.parse('2026-12-21T07:00:00Z'));
    const staleDevice = makeMemoryDevice({
      older: { data: [], at: Date.parse('2026-12-20T15:00:00Z') },
      today: {
        data: [{ id: 'e-prev', user: '101', start: eStart, end: eEnd, task: null }],
        at: Date.parse('2026-12-20T18:00:00Z'),
      },
      timers: {
        data: { '101': { id: 'old-run', user: '101', start: eStart, end: null, task: null } },
        at: Date.parse('2026-12-20T18:00:00Z'),
      },
    });
    let resolveFreshToday;
    const api2 = makeStubApi({
      now: nextDayClock.now,
      storeData,
      membersData: makeMembers(['101']),
      handlers: {
        entries: ({ from, to }) => {
          if (from === to) {
            return new Promise((r) => {
              resolveFreshToday = r;
            });
          }
          return new Promise(() => {});
        },
      },
    });
    const sources2 = createSources({
      api: api2,
      device: staleDevice,
      now: nextDayClock.now,
      setTimer: nextDayClock.setTimer,
      clearTimer: nextDayClock.clearTimer,
      onChange: () => {},
      isVisible: () => true,
    });
    sources2.start();
    await nextDayClock.flush();
    expect(sources2.snapshot().data.entries).toBeNull();
    expect(sources2.snapshot().data.running).toBeNull();

    // Once today resolves for the new day, moved yesterday entry appears even before older finishes
    resolveFreshToday({ data: [] });
    await nextDayClock.flush();
    expect(sources2.snapshot().data.entries.map((e) => e.id)).toEqual(['e-prev']);
    expect(sources2.snapshot().data.running).toEqual({ '101': null });
    sources2.stop();
  });

  it('5. propagates changes failure and recovery to loaded list kinds without masking a failed full read', async () => {
    const clock = makeClock();
    const storeData = makeStore({ peopleIds: ['101'] });
    let failChanges = false;
    let failLeave = true;

    const api = makeStubApi({
      now: clock.now,
      storeData,
      membersData: makeMembers(['101']),
      handlers: {
        tasks: ({ key }) => {
          if (key === 'leave' && failLeave) throw new ApiError('clickup_down');
          return { tasks: [], last_page: true };
        },
        changes: () => {
          if (failChanges) throw new ApiError('offline');
          return { tasks: [], last_page: true };
        },
      },
    });
    const device = makeMemoryDevice();
    const sources = createSources({
      api,
      device,
      now: clock.now,
      setTimer: clock.setTimer,
      clearTimer: clock.clearTimer,
      onChange: () => {},
      isVisible: () => true,
    });

    const t0 = clock.now();
    sources.start();
    await clock.flush();

    expect(sources.snapshot().status.books.state).toBe('ok');
    expect(sources.snapshot().status.services.state).toBe('ok');
    expect(sources.snapshot().status.projects.state).toBe('ok');
    expect(sources.snapshot().status.home.state).toBe('ok');
    expect(sources.snapshot().status.leave.state).toBe('failed');

    // The server no longer gets the changes -> loaded kinds become failed once what they show is older than 30 s
    failChanges = true;
    await clock.advance(30_000);
    for (const k of ['books', 'services', 'projects', 'home']) expect(sources.snapshot().status[k]).toMatchObject({ at: t0, state: 'ok' });
    await clock.advance(6000);
    const failedSnap = sources.snapshot();
    for (const k of ['books', 'services', 'projects', 'home']) {
      expect(failedSnap.status[k].state).toBe('failed');
      expect(failedSnap.status[k].code).toBe('offline');
      expect(failedSnap.status[k].at).toBe(t0);
    }
    expect(failedSnap.status.leave.state).toBe('failed');

    // The next good answer -> kinds whose full read was good become ok with its changesAt; failed leave stays failed
    failChanges = false;
    const lookTime = clock.now() + 6000;
    await clock.advance(6000);
    const recoveredSnap = sources.snapshot();
    for (const k of ['books', 'services', 'projects', 'home']) {
      expect(recoveredSnap.status[k].state).toBe('ok');
      expect(recoveredSnap.status[k].code).toBeNull();
      expect(recoveredSnap.status[k].at).toBe(lookTime);
    }
    expect(recoveredSnap.status.leave.state).toBe('failed');

    sources.stop();
  });

  it('6. removes a task from every other configured list when changes shows it moved', async () => {
    const clock = makeClock();
    const storeData = makeStore({ peopleIds: ['101'] });
    let moved = false;

    const api = makeStubApi({
      now: clock.now,
      storeData,
      membersData: makeMembers(['101']),
      handlers: {
        tasks: ({ key }) => {
          if (key === 'digitization') {
            return { tasks: [makeRawTask('t-move', 'L-dig', { updatedAt: 1000 })], last_page: true };
          }
          return { tasks: [], last_page: true };
        },
        changes: () => {
          return { tasks: moved ? [makeRawTask('t-move', 'L-cov', { updatedAt: 2000 })] : [], last_page: true };
        },
        since: () => ({ 't-move': { current_status: { total_time: { since: '1700000000000' } } } }),
      },
    });
    const device = makeMemoryDevice();
    const sources = createSources({
      api,
      device,
      now: clock.now,
      setTimer: clock.setTimer,
      clearTimer: clock.clearTimer,
      onChange: () => {},
      isVisible: () => true,
    });

    sources.start();
    await clock.flush();
    expect(sources.snapshot().data.tasks.digitization.map((t) => t.id)).toEqual(['t-move']);
    expect(sources.snapshot().data.tasks.covers).toEqual([]);

    moved = true;
    await clock.advance(6000);
    expect(sources.snapshot().data.tasks.digitization).toEqual([]);
    expect(sources.snapshot().data.tasks.covers.map((t) => t.id)).toEqual(['t-move']);

    sources.stop();
  });

  it('7. survives React StrictMode start -> stop -> start without skipping hydration or clearing new active jobs', async () => {
    const clock = makeClock();
    const cachedMembers = [{ id: '101', name: 'Saved Person', first: 'Saved', photo: null }];
    const cachedAt = clock.now() - 10_000;
    const device = makeMemoryDevice({
      members: { data: cachedMembers, at: cachedAt },
    });

    const storeResolvers = [];
    const storeData = makeStore({ peopleIds: ['101'] });
    const api = makeStubApi({
      now: clock.now,
      storeData,
      membersData: makeMembers(['101']),
      handlers: {
        members: () => new Promise(() => {}),
        store: () =>
          new Promise((resolve) => {
            storeResolvers.push(resolve);
          }),
      },
    });

    const sources = createSources({
      api,
      device,
      now: clock.now,
      setTimer: clock.setTimer,
      clearTimer: clock.clearTimer,
      onChange: () => {},
      isVisible: () => true,
    });

    // StrictMode mount -> unmount -> remount synchronously before loadAll settles
    sources.start();
    sources.stop();
    sources.start();
    await clock.flush();

    // Saved data MUST have been hydrated by the second start
    expect(sources.snapshot().data.members).toEqual(cachedMembers);
    expect(sources.snapshot().status.members.at).toBe(cachedAt);

    // Now test old in-flight job's finally not clearing the new job's active flag
    sources.stop();
    sources.start();
    await clock.flush();
    expect(storeResolvers.length).toBeGreaterThanOrEqual(2);

    const storeCallsBeforeOldResolves = api.calls.filter((c) => c.source === 'store').length;
    // Resolve the OLD (gen 2) store call while NEW (gen 3) store call is still pending
    storeResolvers[0](structuredClone(storeData));
    await clock.flush();
    // Triggering visibility or advance should NOT launch a duplicate store call while gen 3 is still active
    sources.visibility(false);
    sources.visibility(true);
    await clock.flush();
    expect(api.calls.filter((c) => c.source === 'store').length).toBe(storeCallsBeforeOldResolves);

    // Finish the current store call
    storeResolvers[storeResolvers.length - 1](structuredClone(storeData));
    await clock.flush();
    expect(sources.snapshot().status.store.state).toBe('ok');

    sources.stop();
  });

  it('9. uses openStatuses from rules/stuck.js and keeps unknown new book statuses unless closed or done (except qc/author review)', async () => {
    const clock = makeClock();
    const storeData = makeStore({ peopleIds: ['101'] });
    let sentBookStatuses = null;
    let changed = false;

    const api = makeStubApi({
      now: clock.now,
      storeData,
      membersData: makeMembers(['101']),
      handlers: {
        list: ({ key }) => {
          if (key === 'digitization') {
            return {
              statuses: [
                { status: 'In Progress', color: '#3b82f6', type: 'custom' },
                { status: 'QC', color: '#a855f7', type: 'done' },
                { status: 'Author Review', color: '#f59e0b', type: 'done' },
                { status: 'Backlog', color: '#9ca3af', type: 'open' },
                { status: 'Done Other', color: '#10b981', type: 'done' },
                { status: 'Complete', color: '#22c55e', type: 'closed' },
              ],
            };
          }
          return { statuses: [{ status: 'in progress', color: '#3b82f6', type: 'custom' }] };
        },
        tasks: ({ key, status }) => {
          if (key === 'digitization') {
            sentBookStatuses = status;
            return {
              tasks: [
                makeRawTask('b-ip', 'L-dig', { status: ' in progress ', statusType: 'custom' }),
                makeRawTask('b-qc', 'L-dig', { status: 'qc', statusType: 'done' }),
                makeRawTask('b-ar', 'L-dig', { status: 'author review', statusType: 'done' }),
                makeRawTask('b-done', 'L-dig', { status: 'Done Other', statusType: 'done' }),
              ],
              last_page: true,
            };
          }
          return { tasks: [], last_page: true };
        },
        changes: () => {
          if (changed) {
            return {
              tasks: [
                makeRawTask('b-brand-new-status', 'L-dig', { status: 'Brand New Step', statusType: 'custom', updatedAt: 2000 }),
                makeRawTask('b-known-done', 'L-dig', { status: ' done other ', statusType: 'custom', updatedAt: 2000 }),
                makeRawTask('b-unknown-closed', 'L-dig', { status: 'Archived', statusType: 'closed', updatedAt: 2000 }),
                makeRawTask('b-unknown-done', 'L-dig', { status: 'Wrapped Up', statusType: 'done', updatedAt: 2000 }),
              ],
              last_page: true,
            };
          }
          return { tasks: [], last_page: true };
        },
        since: ({ ids }) => {
          const out = {};
          for (const id of String(ids).split(',')) {
            out[id] = { current_status: { total_time: { since: '1700000000000' } } };
          }
          return out;
        },
      },
    });
    const device = makeMemoryDevice();
    const sources = createSources({
      api,
      device,
      now: clock.now,
      setTimer: clock.setTimer,
      clearTimer: clock.clearTimer,
      onChange: () => {},
      isVisible: () => true,
    });

    sources.start();
    await clock.flush();

    expect(sentBookStatuses).toEqual(['In Progress', 'QC', 'Author Review']);
    expect(sources.snapshot().data.tasks.digitization.map((t) => t.id)).toEqual([
      'b-ip',
      'b-qc',
      'b-ar',
    ]);

    changed = true;
    await clock.advance(6000);
    expect(sources.snapshot().data.tasks.digitization.map((t) => t.id)).toEqual([
      'b-ip',
      'b-qc',
      'b-ar',
      'b-brand-new-status',
    ]);

    sources.stop();
  });

  it('10. reads lists (statuses with colours) hourly for books, services and projects, never for counts, leave or home', async () => {
    const clock = makeClock();
    const storeData = makeStore({ peopleIds: ['101'] });
    const api = makeStubApi({ now: clock.now, storeData, membersData: makeMembers(['101']) });
    const device = makeMemoryDevice();

    const sources = createSources({
      api,
      device,
      now: clock.now,
      setTimer: clock.setTimer,
      clearTimer: clock.clearTimer,
      onChange: () => {},
      isVisible: () => true,
    });

    sources.start();
    await clock.flush();

    const listKeysCalled = api.calls.filter((c) => c.source === 'list').map((c) => c.params.key).sort();
    expect(listKeysCalled).toEqual(['covers', 'digitization', 'projects']);

    const listsSnap = sources.snapshot().data.lists;
    expect(Object.keys(listsSnap).sort()).toEqual(['covers', 'digitization', 'projects']);
    expect(listsSnap.covers.statuses[0]).toEqual({ status: 'in progress', color: '#3b82f6', type: 'custom' });

    // Never called for counts, leave, or home
    expect(listKeysCalled).not.toContain('exceptions');
    expect(listKeysCalled).not.toContain('leave');
    expect(listKeysCalled).not.toContain('home');

    // Hourly: re-read at 60 min, not before
    const afterStart = api.calls.length;
    await clock.advance(59 * 60_000);
    expect(api.calls.slice(afterStart).filter((c) => c.source === 'list')).toHaveLength(0);

    const beforeHour = api.calls.length;
    await clock.advance(60_000);
    const hourListKeys = api.calls
      .slice(beforeHour)
      .filter((c) => c.source === 'list')
      .map((c) => c.params.key)
      .sort();
    expect(hourListKeys).toEqual(['covers', 'digitization', 'projects']);

    sources.stop();
  });

  it('11. fails books on since error, retries missing since once a minute, and throttles empty since answers to once per 10 min', async () => {
    const clock = makeClock();
    const storeData = makeStore({ peopleIds: ['101'] });
    const sinceRequests = [];
    let sinceMode = 'fail';
    let nextChanges = [];

    const api = makeStubApi({
      now: clock.now,
      storeData,
      membersData: makeMembers(['101']),
      handlers: {
        tasks: ({ key }) => {
          if (key === 'digitization') {
            return {
              tasks: [
                makeRawTask('b1', 'L-dig', { status: 'in progress', updatedAt: 1000 }),
                makeRawTask('b-empty', 'L-dig', { status: 'in progress', updatedAt: 1000 }),
              ],
              last_page: true,
            };
          }
          return { tasks: [], last_page: true };
        },
        changes: () => ({ tasks: nextChanges, last_page: true }),
        since: ({ ids }) => {
          const idList = String(ids).split(',').sort();
          sinceRequests.push({ at: clock.now(), ids: idList });
          if (sinceMode === 'fail') throw new ApiError('clickup_down');
          const out = {};
          for (const id of idList) {
            if (id !== 'b-empty') {
              out[id] = { current_status: { total_time: { since: '1700000000000' } } };
            }
          }
          return out;
        },
      },
    });
    const device = makeMemoryDevice();
    const sources = createSources({
      api,
      device,
      now: clock.now,
      setTimer: clock.setTimer,
      clearTimer: clock.clearTimer,
      onChange: () => {},
      isVisible: () => true,
    });

    sources.start();
    await clock.flush();

    // Initial since failed -> books is failed with 'clickup_down', but tasks stay
    expect(sources.snapshot().status.books.state).toBe('failed');
    expect(sources.snapshot().status.books.code).toBe('clickup_down');
    expect(sources.snapshot().data.tasks.digitization.map((t) => t.id)).toEqual(['b1', 'b-empty']);
    expect(sources.snapshot().data.since).toEqual({}); // not known, for either
    expect(sinceRequests).toHaveLength(1);

    // A minute later: b2 came with the changes, since still fails -> asks b1, b-empty, b2; books stays failed
    nextChanges = [makeRawTask('b2', 'L-dig', { status: 'in progress', updatedAt: 2000 })];
    await clock.advance(60_000);
    expect(sinceRequests).toHaveLength(2);
    expect(sinceRequests[1].ids).toEqual(['b-empty', 'b1', 'b2']);
    expect(sources.snapshot().status.books.state).toBe('failed');

    // Another minute: since succeeds, answering b1 and b2, nothing for b-empty
    nextChanges = [];
    sinceMode = 'ok';
    await clock.advance(60_000);
    expect(sinceRequests).toHaveLength(3);
    expect(sinceRequests[2].ids).toEqual(['b-empty', 'b1', 'b2']);
    // books goes back to ok even though b-empty had no answer
    expect(sources.snapshot().status.books.state).toBe('ok');
    expect(sources.snapshot().status.books.code).toBeNull();
    expect(sources.snapshot().data.since.b1).toBe(1700000000000);
    expect(sources.snapshot().data.since.b2).toBe(1700000000000);
    expect(sources.snapshot().data.since['b-empty']).toBeNull(); // asked, and there is none

    // Next 9 minutes (minutes 3..11): b-empty must NOT be asked again
    await clock.advance(9 * 60_000);
    expect(sinceRequests).toHaveLength(3);
    expect(sources.snapshot().status.books.state).toBe('ok');

    // At 10 minutes after the empty answer (minute 12): b-empty is asked again once
    await clock.advance(60_000);
    expect(sinceRequests).toHaveLength(4);
    expect(sinceRequests[3].ids).toEqual(['b-empty']);
    expect(sources.snapshot().status.books.state).toBe('ok');

    sources.stop();
  });

  describe('applySettings', () => {
    function startWith(handlers = {}) {
      const clock = makeClock();
      const storeData = makeStore({ peopleIds: ['101'] });
      const device = makeMemoryDevice();
      const api = makeStubApi({ now: clock.now, storeData, membersData: makeMembers(['101', '102']), handlers });
      const onChange = vi.fn();
      const sources = createSources({
        api,
        device,
        onChange,
        now: clock.now,
        setTimer: clock.setTimer,
        clearTimer: clock.clearTimer,
        isVisible: () => true,
      });
      sources.start();
      return { clock, storeData, device, api, onChange, sources };
    }

    it('puts saved settings into the shared data and on the device at once', async () => {
      const { clock, device, onChange, sources } = startWith();
      await clock.flush();
      const before = sources.snapshot().data.store;
      onChange.mockClear();

      // The page has no hold on the instance, so it goes through the module.
      applySettings({ ...before.settings, hours: { ...before.settings.hours, weekly: 35 } }, 2);
      expect(onChange).toHaveBeenCalledTimes(1);
      const { store } = sources.snapshot().data;
      expect(store.settings.hours.weekly).toBe(35);
      expect(store.version).toBe(2);
      expect(store.config).toEqual(before.config);
      await clock.flush();
      expect(device.saved.get('store').data).toMatchObject({ version: 2, settings: { hours: { weekly: 35 } } });
      sources.stop();
    });

    it('reads the hours of someone newly shown at once, and nothing extra for other changes', async () => {
      const { clock, storeData, api, sources } = startWith();
      await clock.flush();
      const { settings } = sources.snapshot().data.store;

      api.calls.length = 0;
      applySettings({ ...settings, leave: { ...settings.leave, carryMax: 5 } }, 2);
      await clock.flush();
      expect(api.calls).toEqual([]);

      storeData.settings.people['102'] = { show: true }; // it was saved, so the server knows
      applySettings({ ...settings, people: { ...settings.people, 102: { show: true } } }, 3);
      await clock.flush();
      expect(api.calls.map((c) => c.source).sort()).toEqual(['entries', 'live']);
      expect(api.calls.find((c) => c.source === 'entries').params.users).toBe('101,102');
      expect(sources.snapshot().data.running).toEqual({ 101: null, 102: null });
      expect(sources.snapshot().data.hoursFor).toEqual(['101', '102']);
      sources.stop();
    });

    it('someone shown while the hours are being read is read right after', async () => {
      const { clock, api, sources } = startWith();
      await clock.flush();
      const { settings } = sources.snapshot().data.store;
      const show = (...ids) => ({ ...settings, people: Object.fromEntries(ids.map((id) => [id, { show: true }])) });
      api.calls.length = 0;
      applySettings(show('102'), 2);
      applySettings(show('101', '102'), 3);
      await clock.flush();
      const asked = api.calls.filter((c) => c.source === 'entries').map((c) => c.params.users);
      expect(asked.sort()).toEqual(['101,102', '102']);
      expect(api.calls.filter((c) => c.source === 'live')).toHaveLength(2); // the first may have been before the save
      sources.stop();
    });

    it('a store answer asked for before the save does not bring the old settings back', async () => {
      let release = null;
      let hold = false;
      const { clock, storeData, sources } = startWith({
        store: async () => {
          const answer = structuredClone(storeData);
          if (hold) await new Promise((resolve) => { release = resolve; });
          return { ...answer, dismissed: hold ? [{ user: '101', day: '2026-12-17' }] : [] };
        },
      });
      await clock.flush();
      hold = true;
      await clock.advance(60_000);
      const { settings } = sources.snapshot().data.store;
      applySettings({ ...settings, hours: { ...settings.hours, weekly: 35 } }, 2);
      release();
      await clock.flush();
      const { store } = sources.snapshot().data;
      expect([store.settings.hours.weekly, store.version]).toEqual([35, 2]);
      expect(store.dismissed).toHaveLength(1);

      // The next answer is newer than the save, so it is taken as it comes.
      hold = false;
      await clock.advance(60_000);
      expect(sources.snapshot().data.store.version).toBe(1);
      sources.stop();
    });
  });

  describe('readStore', () => {
    function startWith(handlers = {}) {
      const clock = makeClock();
      const storeData = makeStore({ peopleIds: ['101'] });
      const api = makeStubApi({ now: clock.now, storeData, membersData: makeMembers(['101']), handlers });
      const sources = createSources({
        api,
        device: makeMemoryDevice(),
        now: clock.now,
        setTimer: clock.setTimer,
        clearTimer: clock.clearTimer,
        isVisible: () => true,
      });
      sources.start();
      const asked = () => api.calls.map((c) => c.source);
      return { clock, storeData, api, sources, asked };
    }

    it('reads the store at once, and nothing else', async () => {
      const { clock, api, sources, asked } = startWith();
      await clock.flush();
      await clock.advance(5000);
      api.calls.length = 0;
      readStore();
      await clock.flush();
      expect(asked()).toEqual(['store']);
      sources.stop();
    });

    it('reads it once more when it was already being read', async () => {
      let release = null;
      let hold = false;
      const { clock, storeData, api, sources, asked } = startWith({
        store: async () => {
          if (hold) await new Promise((resolve) => { release = resolve; });
          return structuredClone(storeData);
        },
      });
      await clock.flush();
      hold = true;
      api.calls.length = 0;
      await clock.advance(60_000);
      readStore();
      hold = false;
      release();
      await clock.flush();
      expect(asked().filter((source) => source === 'store')).toHaveLength(2);
      sources.stop();
    });

    it('does not end the wait after slow_down', async () => {
      let isSlow = false;
      const { clock, api, sources, asked } = startWith({
        timer: async () => {
          if (isSlow) throw new ApiError('slow_down', 40);
          return { data: null };
        },
      });
      await clock.flush();
      isSlow = true;
      await clock.advance(36_000);
      expect(sources.snapshot().status.timers.code).toBe('slow_down');
      isSlow = false;
      api.calls.length = 0;
      readStore();
      await clock.advance(39_000);
      expect(asked().filter((source) => source !== 'live')).toEqual([]);
      await clock.advance(1000);
      expect(asked()).toContain('store');
      sources.stop();
    });

    it('asks ClickUp nothing after key_refused', async () => {
      let isRefused = false;
      const { clock, api, sources, asked } = startWith({
        timer: async () => {
          if (isRefused) throw new ApiError('key_refused');
          return { data: null };
        },
      });
      await clock.flush();
      isRefused = true;
      await clock.advance(30_000);
      api.calls.length = 0;
      readStore();
      await clock.flush();
      expect(asked()).toEqual(['store']);
      expect(sources.snapshot().status.timers.code).toBe('key_refused');
      sources.stop();
    });
  });

  describe('readLeave', () => {
    const asked = (api) => api.calls.map((c) => c.source);

    function startWith(handlers = {}) {
      const clock = makeClock();
      const api = makeStubApi({ now: clock.now, storeData: makeStore({ peopleIds: ['101'] }), membersData: makeMembers(['101']), handlers });
      const sources = createSources({
        api,
        device: makeMemoryDevice(),
        now: clock.now,
        setTimer: clock.setTimer,
        clearTimer: clock.clearTimer,
        isVisible: () => true,
      });
      sources.start();
      return { clock, api, sources };
    }

    it('reads the store and the changes at once, and nothing else', async () => {
      const { clock, api, sources } = startWith();
      await clock.flush();
      await clock.advance(5000);
      api.calls.length = 0;
      readLeave();
      await clock.flush();
      expect(asked(api).sort()).toEqual(['changes', 'store']);
      sources.stop();
    });

    it('takes a new, an answered and a cancelled leave from the changes', async () => {
      let isWritten = false;
      const { clock, sources } = startWith({
        tasks: ({ key }) => ({
          tasks: key === 'leave' ? [makeRawLeave('asked'), makeRawLeave('logged', { status: 'approved' })] : [],
          last_page: true,
        }),
        changes: () => ({
          tasks: isWritten
            ? [
                makeRawLeave('asked', { status: 'approved', updatedAt: 2000 }),
                makeRawLeave('logged', { status: 'rejected', updatedAt: 2000 }),
                makeRawLeave('new', { status: 'approved', updatedAt: 2000 }),
              ]
            : [],
          last_page: true,
        }),
      });
      await clock.flush();
      isWritten = true;
      readLeave();
      await clock.flush();
      const states = Object.fromEntries(sources.snapshot().data.leaves.map(({ id, state }) => [id, state]));
      expect(states).toEqual({ asked: 'approved', logged: 'rejected', new: 'approved' });
      sources.stop();
    });

    it('reads the changes once more, and only once, when they were already being read', async () => {
      let release = null;
      let hold = false;
      const { clock, api, sources } = startWith({
        changes: async ({ isLive }) => {
          if (hold && !isLive) await new Promise((resolve) => { release = resolve; });
          return { tasks: [], last_page: true };
        },
      });
      await clock.flush();
      hold = true;
      api.calls.length = 0;
      readLeave();
      await clock.flush();
      readLeave();
      await clock.flush();
      hold = false;
      release();
      await clock.flush();
      expect(asked(api).filter((source) => source === 'changes')).toHaveLength(2);
      sources.stop();
    });

    it('a full read of leave that began before the write does not bring the old leave back', async () => {
      let release = null;
      let hold = false;
      let isWritten = false;
      const { clock, sources } = startWith({
        tasks: async ({ key }) => {
          if (hold && key === 'leave') await new Promise((resolve) => { release = resolve; });
          return { tasks: key === 'leave' ? [makeRawLeave('asked')] : [], last_page: true };
        },
        changes: () => ({
          tasks: isWritten ? [makeRawLeave('asked', { status: 'approved', updatedAt: 2000 })] : [],
          last_page: true,
        }),
      });
      await clock.flush();
      hold = true;
      await clock.advance(3_600_000);
      expect(release).not.toBeNull();
      isWritten = true;
      readLeave();
      await clock.flush();
      release();
      await clock.flush();
      expect(sources.snapshot().data.leaves).toMatchObject([{ id: 'asked', state: 'approved' }]);
      sources.stop();
    });

    it('does not end the wait after slow_down', async () => {
      let isSlow = false;
      const { clock, api, sources } = startWith({
        timer: async () => {
          if (isSlow) throw new ApiError('slow_down', 40);
          return { data: null };
        },
      });
      await clock.flush();
      isSlow = true;
      await clock.advance(36_000);
      isSlow = false;
      api.calls.length = 0;
      readLeave();
      await clock.advance(39_000);
      expect(asked(api).filter((source) => source !== 'live')).toEqual([]);
      await clock.advance(1000);
      expect(asked(api)).toEqual(expect.arrayContaining(['store', 'changes']));
      sources.stop();
    });

    it('asks ClickUp nothing after key_refused', async () => {
      let isRefused = false;
      const { clock, api, sources } = startWith({
        timer: async () => {
          if (isRefused) throw new ApiError('key_refused');
          return { data: null };
        },
      });
      await clock.flush();
      isRefused = true;
      await clock.advance(30_000);
      api.calls.length = 0;
      readLeave();
      await clock.flush();
      expect(asked(api)).toEqual(['store']);
      expect(sources.snapshot().status.timers.code).toBe('key_refused');
      sources.stop();
    });
  });

  describe('for whom the hours were read', () => {
    const shown = (...ids) => Object.fromEntries(ids.map((id) => [id, { show: true }]));
    const isToday = ({ from, to }) => from === to;

    function startWith({ storeData = makeStore({ peopleIds: ['101'] }), device = makeMemoryDevice(), handlers = {}, members = ['101', '102'], at } = {}) {
      const clock = makeClock(at);
      const membersData = makeMembers(members);
      const api = makeStubApi({ now: clock.now, storeData, membersData, handlers });
      const sources = createSources({
        api,
        device,
        now: clock.now,
        setTimer: clock.setTimer,
        clearTimer: clock.clearTimer,
        isVisible: () => true,
      });
      sources.start();
      const asked = () => api.calls.filter((c) => c.source === 'entries').map((c) => [isToday(c.params) ? 'today' : 'older', c.params.users]).sort();
      return { clock, storeData, membersData, device, api, sources, asked, hoursFor: () => sources.snapshot().data.hoursFor };
    }

    it('is null until both today and older were read, then the people of both', async () => {
      const held = {};
      const { clock, sources, hoursFor } = startWith({
        handlers: { entries: (params) => new Promise((resolve) => { held[isToday(params) ? 'today' : 'older'] = resolve; }) },
      });
      await clock.flush();
      expect(hoursFor()).toBeNull();
      held.today({ data: [] });
      await clock.flush();
      expect(hoursFor()).toBeNull();
      held.older({ data: [] });
      await clock.flush();
      expect(hoursFor()).toEqual(['101']);
      sources.stop();
    });

    it('someone newly shown joins only when both reads have them, not while one fails', async () => {
      let isDown = false;
      const { clock, storeData, sources, hoursFor } = startWith({
        handlers: {
          entries: (params) => {
            if (isDown && !isToday(params)) throw new ApiError('clickup_down');
            return { data: [] };
          },
        },
      });
      await clock.flush();
      isDown = true;
      storeData.settings.people = shown('101', '102');
      applySettings({ people: shown('101', '102') }, 2);
      expect(hoursFor()).toEqual(['101']);
      await clock.flush();
      expect(sources.snapshot().status.older.state).toBe('failed');
      expect(hoursFor()).toEqual(['101']);
      isDown = false;
      sources.retry();
      await clock.flush();
      expect(hoursFor()).toEqual(['101', '102']);
      sources.stop();
    });

    it('someone who comes with a store answer is asked for at once; someone who goes is not', async () => {
      const { clock, storeData, api, sources, asked, hoursFor } = startWith();
      await clock.flush();
      api.calls.length = 0;
      await clock.advance(59_000);
      expect(asked().filter(([job]) => job === 'older')).toEqual([]);

      storeData.settings.people = shown('101', '102');
      api.calls.length = 0;
      await clock.advance(1_000);
      expect(asked()).toContainEqual(['older', '101,102']);
      expect(hoursFor()).toEqual(['101', '102']);
      expect(sources.snapshot().data.running).toEqual({ 101: null, 102: null });

      storeData.settings.people = shown('102');
      api.calls.length = 0;
      await clock.advance(60_000);
      expect(asked().filter(([job]) => job === 'older')).toEqual([]);
      sources.stop();
    });

    it('someone who was shown before they joined the workspace is asked for when the members have them', async () => {
      const { clock, membersData, api, sources, asked, hoursFor } = startWith({
        storeData: makeStore({ peopleIds: ['101', '102'] }),
        members: ['101'],
      });
      await clock.flush();
      expect(hoursFor()).toEqual(['101']);
      membersData.team.members.push(makeMembers(['102']).team.members[0]);
      await clock.advance(3_600_000);
      expect(hoursFor()).toEqual(['101', '102']);
      expect(asked()).toContainEqual(['older', '101,102']);
      expect(api.maxInFlight).toBeLessThanOrEqual(4);
      sources.stop();
    });

    it('the first opening asks once, with and without a kept store', async () => {
      const kept = makeStore({ peopleIds: ['101'] });
      for (const device of [makeMemoryDevice(), makeMemoryDevice({ store: { data: kept, at: 1 } })]) {
        const { clock, api, sources, asked } = startWith({ storeData: makeStore({ peopleIds: ['101', '102'] }), device });
        await clock.flush();
        expect(asked()).toEqual([['older', '101,102']]);
        expect(api.calls.filter((c) => c.source === 'live')).toHaveLength(1);
        sources.stop();
      }
    });

    it('is kept on the device with the hours, and a second opening knows it before any answer', async () => {
      const first = startWith();
      await first.clock.flush();
      first.sources.stop();

      const never = () => new Promise(() => {});
      const second = startWith({ device: first.device, handlers: { store: never, members: never } });
      await second.clock.flush();
      expect(second.sources.snapshot().data.entries).toEqual([]);
      expect(second.hoursFor()).toEqual(['101']);
      second.sources.stop();
    });

    it('hours kept before without the people count as read for nobody', async () => {
      const at = Date.parse('2026-12-20T08:00:00Z');
      const never = () => new Promise(() => {});
      const { clock, sources, hoursFor } = startWith({
        device: makeMemoryDevice({ older: { data: [], at }, today: { data: [], at } }),
        handlers: { store: never, members: never },
      });
      await clock.flush();
      expect(sources.snapshot().data.entries).toEqual([]);
      expect(hoursFor()).toBeNull();
      sources.stop();
    });

    it('after midnight nobody is known who was not in both reads of the day before', async () => {
      const held = [];
      let isHeld = false;
      const { clock, storeData, sources, hoursFor } = startWith({
        at: Date.parse('2026-12-20T21:50:00Z'), // 23:50 in Cairo
        storeData: makeStore({ peopleIds: ['101', '102'] }),
        handlers: {
          entries: (params) => {
            if (isHeld && !isToday(params)) return new Promise((resolve) => held.push(resolve));
            return { data: [] };
          },
        },
      });
      await clock.flush();
      expect(hoursFor()).toEqual(['101', '102']);

      storeData.settings.people = shown('101');
      await clock.advance(5 * 60_000);
      expect(hoursFor()).toEqual(['101']); // today was read without 102, older still has them
      isHeld = true;
      await clock.advance(6 * 60_000);
      expect(cairoDayOf(clock.now())).toBe('2026-12-21');
      storeData.settings.people = shown('101', '102');
      applySettings({ people: shown('101', '102') }, 2);
      await clock.flush();
      expect(hoursFor()).toEqual(['101']); // yesterday is not known for 102, only today
      isHeld = false;
      for (const resolve of held) resolve({ data: [] });
      await clock.flush();
      expect(hoursFor()).toEqual(['101', '102']);
      sources.stop();
    });
  });
});

describe('wake', () => {
  const MIN = 60_000;

  /** Everything was read, then the tab was hidden for `hidden` ms. `since(n)` counts the requests of each source after the n-th. */
  async function openHidden({ hidden = 3 * 60 * MIN, handlers } = {}) {
    const clock = makeClock();
    const api = makeStubApi({ now: clock.now, storeData: makeStore({ peopleIds: ['101'] }), membersData: makeMembers(['101']), handlers });
    const sources = createSources({
      api, device: makeMemoryDevice(), now: clock.now, setTimer: clock.setTimer, clearTimer: clock.clearTimer, isVisible: () => true,
    });
    sources.start();
    await clock.flush();
    sources.visibility(false);
    const asked = api.calls.length;
    await clock.advance(hidden);
    expect(api.calls).toHaveLength(asked);
    const since = (n) => {
      const counts = {};
      for (const { source } of api.calls.slice(n)) counts[source] = (counts[source] ?? 0) + 1;
      return counts;
    };
    return { clock, api, sources, since, asked };
  }

  it('reads everything that is due while the tab is hidden, on schedule for 2 minutes, then nothing', async () => {
    const { clock, api, sources, since, asked } = await openHidden();
    const at = clock.now();
    sources.wake();
    await clock.flush();
    expect(since(asked)).toEqual({ store: 1, members: 1, live: 1, entries: 1, list: 3, tasks: 5, changes: 1 });
    for (const name of ['store', 'members', 'timers', 'today', 'older', 'books', 'services', 'leave']) {
      expect(sources.snapshot().status[name], name).toMatchObject({ at, state: 'ok' });
    }
    const first = api.calls.length;
    await clock.advance(2 * MIN);
    expect(since(first)).toEqual({ store: 1, live: 19 });
    expect(clock.pending()).toBe(0);
    const last = api.calls.length;
    await clock.advance(3 * 60 * MIN);
    expect(api.calls).toHaveLength(last);

    sources.wake();
    await clock.flush();
    expect(api.calls.length).toBeGreaterThan(last);
    sources.stop();
  });

  it('does not read what is not due', async () => {
    const { clock, sources, since, asked } = await openHidden({ hidden: 45_000 });
    sources.wake();
    await clock.flush();
    expect(since(asked)).toEqual({ live: 1 });
    sources.stop();
  });

  it('a second call inside the window adds no request and no time', async () => {
    const { clock, api, sources, asked } = await openHidden();
    sources.wake();
    wake(); // the shared one is the same
    await clock.flush();
    expect(api.calls.slice(asked).filter((call) => call.source === 'store')).toHaveLength(1);
    await clock.advance(MIN);
    const before = api.calls.length;
    sources.wake();
    await clock.flush();
    expect(api.calls).toHaveLength(before);
    await clock.advance(MIN);
    const after = api.calls.length;
    await clock.advance(5 * MIN);
    expect(api.calls).toHaveLength(after);
    sources.stop();
  });

  it('asks nothing when visible, signed out, stopped, or told to slow down', async () => {
    const shown = await openHidden();
    shown.sources.visibility(true);
    await shown.clock.flush();
    const calls = shown.api.calls.length;
    shown.sources.wake();
    await shown.clock.flush();
    expect(shown.api.calls).toHaveLength(calls);
    shown.sources.visibility(false); // the call before left nothing open
    await shown.clock.advance(5 * MIN);
    expect(shown.api.calls).toHaveLength(calls);
    shown.sources.stop();
    shown.sources.wake();
    await shown.clock.advance(5 * MIN);
    expect(shown.api.calls).toHaveLength(calls);

    for (const [code, retryAfter] of [['signed_out'], ['slow_down', 600]]) {
      let error = null;
      const { clock, api, sources } = await openHidden({ handlers: { timer: () => { if (error) throw error; return { data: null }; } } });
      error = new ApiError(code, retryAfter);
      sources.visibility(true);
      await clock.flush();
      sources.visibility(false);
      const before = api.calls.length;
      sources.wake();
      await clock.advance(5 * MIN);
      // Told to slow down, only the live route goes on: the server leaves ClickUp alone by itself.
      expect(api.calls.slice(before).filter((call) => code === 'signed_out' || call.source !== 'live'), code).toEqual([]);
      expect(clock.pending(), code).toBe(0);
      sources.stop();
    }
  });

  it('with a refused key it reads the store and asks the live route only', async () => {
    let isRefused = false;
    const { clock, sources, api, since } = await openHidden({
      handlers: { timer: () => { if (isRefused) throw new ApiError('key_refused'); return { data: null }; } },
    });
    isRefused = true;
    sources.visibility(true);
    await clock.flush();
    sources.visibility(false);
    await clock.advance(5 * MIN);
    const before = api.calls.length;
    sources.wake();
    await clock.advance(5 * MIN);
    expect(Object.keys(since(before)).sort()).toEqual(['live', 'store']);
    sources.stop();
  });

  it('becoming visible or stopping inside the window ends it', async () => {
    const { clock, api, sources } = await openHidden();
    sources.wake();
    await clock.flush();
    sources.visibility(true);
    await clock.flush();
    sources.visibility(false);
    let before = api.calls.length;
    await clock.advance(5 * MIN);
    expect(api.calls).toHaveLength(before);

    sources.wake();
    await clock.flush();
    sources.stop();
    before = api.calls.length;
    expect(clock.pending()).toBe(0);
    await clock.advance(5 * MIN);
    expect(api.calls).toHaveLength(before);
  });

  it('what changed in the last 2 hours does not make books and leave new after a longer gap', async () => {
    let isHeld = false;
    const release = [];
    const { clock, sources } = await openHidden({
      handlers: {
        tasks: async () => {
          if (isHeld) await new Promise((resolve) => { release.push(resolve); });
          return { tasks: [], last_page: true };
        },
      },
    });
    const before = sources.snapshot().status;
    isHeld = true;
    sources.wake();
    await clock.flush();
    for (const name of ['books', 'services', 'leave']) expect(sources.snapshot().status[name].at, name).toBe(before[name].at);
    isHeld = false;
    for (const go of release) go();
    await clock.flush();
    for (const name of ['books', 'services', 'leave']) expect(sources.snapshot().status[name].at, name).toBe(clock.now());
    sources.stop();
  });
});

describe('after the second review', () => {
  const SECOND = 1000;
  const MINUTE = 60 * SECOND;
  const raw = (extra = {}, options = {}) => makeRawTask('t', 'L-dig', { ...options, extra });

  /** A page on a live route whose answers the test sets: `server.answer` goes over the usual one. `skew`: the server is ahead. */
  function open({ people = ['101'], skew = 0, answer = {}, handlers = {} } = {}) {
    const clock = makeClock();
    const server = { answer, changes: [], number: 0 };
    const live = async () => {
      const now = clock.now() + skew;
      server.number += 1;
      return structuredClone({
        version: `abcdef012345.${server.number}`, now, askAgainIn: 6000, day: '2026-12-20', users: people,
        timers: Object.fromEntries(people.map((id) => [id, null])), timersAt: Object.fromEntries(people.map((id) => [id, now])),
        today: [], todayAt: now, todayUsers: people,
        changes: server.changes, changesAt: now, changesFrom: now - 2 * MINUTE, error: null, ...server.answer,
      });
    };
    const page = makeSources({
      clock, now: () => clock.now() + skew, storeData: makeStore({ peopleIds: people }), membersData: makeMembers(people), handlers: { live, ...handlers },
    });
    page.sources.start();
    return {
      ...page,
      server,
      status: (name) => page.sources.snapshot().status[name],
      looks: () => page.api.calls.filter(({ source }) => source === 'changes'),
      books: () => page.sources.snapshot().data.tasks.digitization.map(({ status }) => status),
    };
  }

  /** The books list gives what `read()` says, the others nothing. */
  const booksFrom = (read) => async ({ key }) => ({ tasks: key === 'digitization' ? await read() : [], last_page: true });

  describe('a device clock 0.9 s fast', () => {
    const lost = { changes: () => ({ tasks: [raw({}, { status: 'qc', updatedAt: 2500 })], last_page: true }), tasks: booksFrom(() => [raw()]) };

    it('what the server lost just after the page opened is read', async () => {
      const { clock, server, looks, books, sources } = open({ skew: -900, handlers: lost });
      await clock.flush();
      server.answer = { changesFrom: START - 400 }; // the server's time when the lists were read: START - 900
      await clock.advance(6000);
      expect(looks()).toHaveLength(1);
      expect(books()).toEqual(['qc']);
      await clock.advance(5 * MINUTE);
      expect(looks()).toHaveLength(1);
      sources.stop();
    });

    it('what the server lost just after the page looked itself is read', async () => {
      const { clock, server, looks, sources } = open({ skew: -900, handlers: lost });
      await clock.flush();
      await clock.advance(3000);
      readLeave(); // looks at START + 2100 of the server
      await clock.flush();
      expect(looks()).toHaveLength(1);
      server.answer = { changesFrom: START + 2600 };
      await clock.advance(2 * MINUTE);
      expect(looks()).toHaveLength(2);
      await clock.advance(5 * MINUTE);
      expect(looks()).toHaveLength(2);
      sources.stop();
    });
  });

  for (const skew of [-900, 0, 900]) {
    it(`an ordinary open looks for no changes itself, and once when the server lost some just then (server ${skew} ms ahead)`, async () => {
      const ordinary = open({ skew });
      await ordinary.clock.flush();
      await ordinary.clock.advance(10 * MINUTE);
      expect(ordinary.looks()).toHaveLength(0);
      ordinary.sources.stop();

      const { clock, looks, sources } = open({ skew, answer: { changesFrom: START + skew } });
      await clock.flush();
      await clock.advance(10 * MINUTE);
      expect(looks()).toHaveLength(1);
      sources.stop();
    });
  }

  it('a closed gap stays closed when the device clock is 0.9 s slow and an answer sets the time', async () => {
    const { clock, server, looks, sources } = open({ skew: 900 });
    await clock.flush();
    server.answer = { changesFrom: START + 6900 };
    await clock.advance(6000);
    expect(looks()).toHaveLength(1);
    readStore();
    await clock.flush();
    await clock.advance(5 * MINUTE);
    expect(looks()).toHaveLength(1);
    sources.stop();
  });

  it('a gap that is still open is not closed by the time of an answer', async () => {
    let isDown = true;
    const { clock, server, looks, status, sources } = open({
      handlers: { changes: () => { if (isDown) throw new ApiError('clickup_down'); return { tasks: [], last_page: true }; } },
    });
    await clock.flush();
    server.answer = { changesFrom: START + 5000 };
    await clock.advance(12 * SECOND);
    expect(looks()).toHaveLength(1);
    expect(status('leave')).toMatchObject({ state: 'failed', at: START });
    isDown = false;
    await clock.advance(MINUTE);
    expect(looks()).toHaveLength(2);
    expect(status('leave').state).toBe('ok');
    sources.stop();
  });

  describe('with nobody shown', () => {
    const down = { code: 'clickup_down' };

    it('the timers were never read when the server could not read the people', async () => {
      const { clock, status, sources } = open({
        people: [],
        answer: { timers: undefined, today: undefined, todayAt: null, todayUsers: null, day: null, changes: undefined, changesAt: null, changesFrom: null, error: down },
        handlers: { store: () => { throw new ApiError('clickup_down'); } },
      });
      await clock.flush();
      expect(status('timers')).toEqual({ at: null, state: 'failed', code: 'clickup_down' });
      await clock.advance(MINUTE);
      expect(status('timers')).toEqual({ at: null, state: 'failed', code: 'clickup_down' });
      sources.stop();
    });

    it('they are as new as the last time it could, and fail after 30 s', async () => {
      const { clock, server, status, sources } = open({ people: [] });
      await clock.flush();
      expect(status('timers')).toEqual({ at: START, state: 'ok', code: null });
      server.answer = { todayAt: START, error: down };
      await clock.advance(24 * SECOND);
      expect(status('timers')).toEqual({ at: START, state: 'ok', code: null });
      await clock.advance(12 * SECOND);
      expect(status('timers')).toEqual({ at: START, state: 'failed', code: 'clickup_down' });
      sources.stop();
    });

    it('timers that never came have no time', async () => {
      const { clock, status, sources } = open({ people: [], answer: { timers: undefined } });
      await clock.flush();
      expect(status('timers')).toEqual({ at: null, state: 'loading', code: null });
      sources.stop();
    });
  });

  it('a change that comes a second time does not replace what a full read brought meanwhile', async () => {
    const updatedAt = 59 * MINUTE;
    let status = 'in progress';
    const { clock, server, books, sources } = open({ handlers: { tasks: booksFrom(() => [raw({}, { status, updatedAt })]) } });
    await clock.flush();
    await clock.advance(59.5 * MINUTE);
    server.changes = [raw({ name: 'As it was' }, { updatedAt })];
    await clock.advance(6000);
    server.changes = [];
    status = 'qc';
    await clock.advance(30 * SECOND);
    expect(books()).toEqual(['qc']);
    server.changes = [raw({ name: 'As it was' }, { updatedAt })];
    await clock.advance(6000);
    expect(books()).toEqual(['qc']);
    sources.stop();
  });

  it('a change that came before the store named the lists reaches the page with the full read, also when it came twice', async () => {
    let answerStore;
    const { clock, server, books, sources } = open({
      handlers: {
        store: () => new Promise((resolve) => { answerStore = () => resolve({ ...makeStore({ peopleIds: ['101'] }), now: clock.now() }); }),
        tasks: booksFrom(() => [raw()]),
      },
    });
    server.changes = [raw({}, { status: 'qc', updatedAt: 3000 })];
    await clock.flush();
    await clock.advance(12 * SECOND);
    expect(server.number).toBe(3);
    answerStore();
    await clock.flush();
    expect(books()).toEqual(['qc']);
    sources.stop();
  });

  it('a change that came while its list was not loaded reaches the page with the full read, also when it came twice', async () => {
    let answerBooks;
    const { clock, server, books, sources } = open({
      handlers: { tasks: booksFrom(() => new Promise((resolve) => { answerBooks = () => resolve([raw()]); })) },
    });
    await clock.flush();
    server.changes = [raw({}, { status: 'qc', updatedAt: 3000 })];
    await clock.advance(3 * MINUTE);
    answerBooks();
    await clock.flush();
    expect(books()).toEqual(['qc']);
    sources.stop();
  });

  describe('a changed task without a date', () => {
    const undated = { date_updated: null };

    it('does not replace one on the page that has it', async () => {
      const { clock, server, books, sources } = open({ handlers: { tasks: booksFrom(() => [raw()]) } });
      await clock.flush();
      server.changes = [raw(undated, { status: 'qc' })];
      await clock.advance(6000);
      expect(books()).toEqual(['in progress']);
      sources.stop();
    });

    it('that came before a full read began does not replace the copy without a date that the read brought', async () => {
      let status = 'in progress';
      const { clock, server, books, sources } = open({ handlers: { tasks: booksFrom(() => [raw(undated, { status })]) } });
      await clock.flush();
      await clock.advance(59.5 * MINUTE);
      server.changes = [raw({ ...undated, name: 'As it was' })];
      await clock.advance(6000);
      server.changes = [];
      status = 'qc';
      await clock.advance(30 * SECOND);
      expect(books()).toEqual(['qc']);
      sources.stop();
    });

    it('that the full read did not bring is put on the page again', async () => {
      const { clock, server, books, sources } = open();
      await clock.flush();
      await clock.advance(59.5 * MINUTE);
      server.changes = [raw(undated)];
      await clock.advance(6000);
      expect(books()).toEqual(['in progress']);
      server.changes = [];
      await clock.advance(30 * SECOND);
      expect(books()).toEqual(['in progress']);
      sources.stop();
    });
  });
});

describe('a store without some of its fields', () => {
  const EMPTY = {
    version: 0, actions: [], counts: [], jobs: [], dismissed: [], skips: [], trials: [], writes: [], loggedLeaveIds: [],
    config: { team: null, owner: null, people: [], fields: {}, lists: [] },
  };

  for (const [name, kept] of [
    ['none of them', {}],
    ['fields of the wrong type', { version: 'x', actions: {}, counts: null, jobs: 3, writes: 'no', config: { lists: {}, fields: [], people: null } }],
    ['a config that is no object', { config: [] }],
  ]) {
    it(`has an empty value of the right type for each: ${name}`, async () => {
      const device = makeMemoryDevice({ store: { data: kept, at: START - 1000 } });
      const { clock, sources } = makeSources({ device, handlers: { store: () => new Promise(() => {}) } });
      sources.start();
      await clock.flush();
      const { settings, ...rest } = sources.snapshot().data.store;
      expect(rest).toEqual(EMPTY);
      expect(settings.people).toEqual({});
      sources.stop();
    });
  }

  it('keeps every field that is there', async () => {
    const store = makeStore();
    const { clock, sources } = makeSources({ storeData: store, membersData: makeMembers(['101', '102']) });
    sources.start();
    await clock.flush();
    const { settings: _settings, ...rest } = store;
    expect(sources.snapshot().data.store).toMatchObject(rest);
    sources.stop();
  });
});

describe('readOlder', () => {
  const MIN = 60_000;
  const olderReads = (api) => api.calls.filter(({ source }) => source === 'entries').length;

  async function open(handlers = {}) {
    const all = makeSources({ storeData: makeStore({ peopleIds: ['101'] }), membersData: makeMembers(['101']), handlers });
    all.sources.start();
    await all.clock.flush();
    return all;
  }

  it('reads the earlier hours at once, and nothing else', async () => {
    const { clock, api, sources } = await open();
    await clock.advance(20 * MIN);
    const before = api.calls.length;
    expect(readOlder()).toBe(true); // of the sources last started
    await clock.flush();
    expect(api.calls.slice(before).map(({ source }) => source)).toEqual(['entries']);
    expect(sources.snapshot().status.older).toEqual({ at: clock.now(), state: 'ok', code: null });
    sources.stop();
  });

  it('asks once while a read is on its way', async () => {
    let answer;
    let isHeld = false;
    const entries = () => (isHeld ? new Promise((resolve) => { answer = resolve; }) : { data: [] });
    const { clock, api, sources } = await open({ entries });
    isHeld = true;
    const before = olderReads(api);
    expect(sources.readOlder()).toBe(true);
    await clock.flush();
    expect(sources.readOlder()).toBe(false);
    answer({ data: [] });
    await clock.flush();
    expect(olderReads(api) - before).toBe(1);
    sources.stop();
  });

  it('leaves the wait after a failed read as it is', async () => {
    let isDown = false;
    const entries = () => {
      if (isDown) throw new ApiError('clickup_down');
      return { data: [] };
    };
    const { clock, api, sources } = await open({ entries });
    isDown = true;
    sources.readOlder();
    await clock.flush();
    expect(sources.snapshot().status.older.state).toBe('failed');
    const before = olderReads(api);
    expect(sources.readOlder()).toBe(false);
    await clock.flush();
    expect(olderReads(api)).toBe(before);
    sources.stop();
  });

  it('does nothing in a hidden tab, or before the store named the people', async () => {
    const { clock, api, sources } = await open();
    sources.visibility(false);
    const before = api.calls.length;
    expect(sources.readOlder()).toBe(false);
    await clock.flush();
    expect(api.calls).toHaveLength(before);
    sources.stop();

    const { clock: other, sources: early } = makeSources({ handlers: { store: () => new Promise(() => {}) } });
    early.start();
    await other.flush();
    expect(early.readOlder()).toBe(false);
    early.stop();
  });
});

describe('signed out, and on the screen again', () => {
  /** Signed out from the start. `session.is` is what the server says from then on: a code, or null for a good session. */
  async function open() {
    const session = { is: 'signed_out' };
    const store = makeStore({ peopleIds: ['101'] });
    const guard = (answer) => () => {
      if (session.is) throw new ApiError(session.is);
      return answer();
    };
    const all = makeSources({
      storeData: store,
      membersData: makeMembers(['101']),
      handlers: { store: guard(() => structuredClone(store)), members: guard(() => makeMembers(['101'])), timer: guard(() => ({ data: null })) },
    });
    all.sources.start();
    await all.clock.flush();
    expect(all.sources.snapshot().signedOut).toBe(true);
    const comeBack = async () => {
      all.sources.visibility(false);
      all.sources.visibility(true);
      await all.clock.flush();
    };
    return { ...all, session, comeBack };
  }

  it('asks the server once at each return, and stays signed out while there is no session', async () => {
    const { clock, api, sources, comeBack } = await open();
    for (let i = 0; i < 2; i += 1) {
      const before = api.calls.length;
      await comeBack();
      await clock.advance(10 * 60_000);
      expect(api.calls.slice(before).map(({ source }) => source)).toEqual(['store']);
      expect(sources.snapshot().signedOut).toBe(true);
    }
    sources.stop();
  });

  it('goes on when there is a session now', async () => {
    const { sources, session, comeBack } = await open();
    session.is = null;
    await comeBack();
    expect(sources.snapshot().signedOut).toBe(false);
    for (const name of ['store', 'members', 'timers', 'leave']) expect(sources.snapshot().status[name].state, name).toBe('ok');
    sources.stop();
  });

  it('stays signed out when the question gets lost, and asks again at the next return', async () => {
    const { sources, session, comeBack } = await open();
    session.is = 'offline';
    await comeBack();
    expect(sources.snapshot().signedOut).toBe(true);
    session.is = null;
    await comeBack();
    expect(sources.snapshot().signedOut).toBe(false);
    sources.stop();
  });
});
describe('when the leave on the page was read', () => {
  const HOUR = 3_600_000;
  const people = { storeData: makeStore({ peopleIds: ['101'] }), membersData: makeMembers(['101']) };
  const readAt = (sources) => sources.snapshot().status.leave.from;

  it('is when the full read began, not when it ended', async () => {
    let release;
    const tasks = async ({ key }) => {
      if (key === 'leave') await new Promise((resolve) => { release = resolve; });
      return { tasks: [], last_page: true };
    };
    const { clock, sources } = makeSources({ ...people, handlers: { tasks, live: () => new Promise(() => {}) } });
    sources.start();
    await clock.flush();
    expect(readAt(sources)).toBeNull();
    await clock.advance(9000);
    release();
    await clock.flush();
    expect(sources.snapshot().status.leave).toMatchObject({ at: START + 9000, from: START });
    sources.stop();
  });

  for (const skew of [0, HOUR, -HOUR]) {
    it(`by the page's own time, also when an answer brings nothing new (server ${skew} ms ahead)`, async () => {
      const clock = makeClock();
      const now = () => clock.now() + skew;
      const hub = makeHub({ handlers: {}, users: () => ['101'], now });
      let lookedAt = null; // the server gives an old look for as long as this is set
      const api = makeStubApi({ ...people, now, handlers: { live: async (since) => ({ ...(await hub(since)), ...(lookedAt && { changesAt: lookedAt }) }) } });
      const { sources } = makeSources({ clock, api });
      sources.start();
      await clock.flush();
      await clock.advance(12_000);
      lookedAt = now();
      await clock.advance(60_000);
      expect(readAt(sources)).toBeLessThanOrEqual(START + 12_000);
      lookedAt = null;
      await clock.advance(60_000);
      expect(readAt(sources)).toBeGreaterThan(START + 72_000);
      expect(readAt(sources)).toBeLessThanOrEqual(clock.now());
      sources.stop();
    });
  }

  it('is no later than the question, however long the answer takes', async () => {
    let isSlow = false;
    const all = makeSources({ ...people });
    const { live } = all.api;
    all.api.live = async (since) => {
      if (isSlow) await new Promise((resolve) => { all.clock.setTimer(resolve, 15_000); });
      return live(since);
    };
    all.sources.start();
    await all.clock.flush();
    isSlow = true;
    await all.clock.advance(6000 + 15_000 + 21_000); // two slow ones, the second asked at 27 s
    const { at, from } = all.sources.snapshot().status.leave;
    expect(at - from).toBeGreaterThanOrEqual(15_000);
    all.sources.stop();
  });

  it('goes on when the clock of the device is put back', async () => {
    const clock = makeClock();
    let ahead = 0;
    const { sources } = makeSources({ clock, api: makeStubApi({ ...people, now: () => clock.now() + ahead }) });
    sources.start();
    await clock.flush();
    await clock.advance(60_000);
    const before = readAt(sources);
    clock.jump(-HOUR);
    ahead = HOUR; // the server's own time goes on
    await clock.advance(60_000);
    expect(readAt(sources)).toBeGreaterThan(before + 20_000);
    sources.stop();
  });
});

describe('while the saved copy is being read', () => {
  const store = makeStore({ peopleIds: ['101'] });

  function openSlowly(isVisible = () => true) {
    const device = makeMemoryDevice({
      store: { data: store, at: START - 1000 },
      members: { data: [{ id: '9', name: 'Old Person', first: 'Old', photo: null }], at: START - 1000 },
      leave: { data: [], at: START - 1000 },
    });
    const { loadAll } = device;
    let release;
    device.loadAll = async () => {
      await new Promise((resolve) => { release = resolve; });
      return loadAll();
    };
    const all = makeSources({ device, isVisible, storeData: store, membersData: makeMembers(['101']) });
    all.sources.start();
    return { ...all, release: async () => { release(); await all.clock.flush(); } };
  }

  it('nothing is asked, whatever the page is told, and then all is read once', async () => {
    const { clock, api, sources, release } = openSlowly();
    await clock.flush();
    sources.visibility(false);
    sources.visibility(true);
    sources.comeBack();
    sources.retry();
    readStore();
    await clock.advance(2000);
    expect(api.calls).toEqual([]);
    await release();
    const { data, status } = sources.snapshot();
    expect(data.members.map(({ id }) => id)).toEqual(['101']);
    for (const name of Object.keys(status)) expect(status[name].state, name).toBe('ok');
    expect(api.calls.filter(({ source }) => source === 'members')).toHaveLength(1);
    sources.stop();
  });

  it('a page that comes on the screen meanwhile reads afterwards', async () => {
    const { clock, sources, release } = openSlowly(() => false);
    await clock.flush();
    sources.visibility(true);
    await release();
    expect(sources.snapshot().status.leave.state).toBe('ok');
    expect(sources.snapshot().status.timers.state).toBe('ok');
    sources.stop();
  });

  it('a hidden page is not woken, and stays unread', async () => {
    const { clock, api, sources, release } = openSlowly(() => false);
    await clock.flush();
    expect(sources.wake()).toBe(false);
    await release();
    expect(api.calls).toEqual([]);
    sources.stop();
  });
});

describe('signed out, and the question about the session takes long', () => {
  /** Every question to the store waits in `open` until the test answers it. */
  async function start() {
    const store = makeStore({ peopleIds: ['101'] });
    const open = [];
    let isFirst = true;
    const all = makeSources({
      storeData: store,
      membersData: makeMembers(['101']),
      handlers: {
        store: () => {
          if (isFirst) {
            isFirst = false;
            throw new ApiError('signed_out');
          }
          return new Promise((resolve, reject) => {
            open.push({ yes: () => resolve(structuredClone(store)), no: () => reject(new ApiError('signed_out')) });
          });
        },
      },
    });
    all.sources.start();
    await all.clock.flush();
    expect(all.sources.snapshot().signedOut).toBe(true);
    const comeBack = async () => {
      all.sources.visibility(false);
      all.sources.visibility(true);
      await all.clock.flush();
    };
    return { ...all, open, comeBack };
  }

  it('a return meanwhile is asked about once when that one ends, and then no more', async () => {
    const { clock, sources, open, comeBack } = await start();
    await comeBack();
    await comeBack();
    await comeBack();
    expect(open).toHaveLength(1);
    open[0].no();
    await clock.flush();
    expect(open).toHaveLength(2);
    open[1].no();
    await clock.advance(10 * 60_000);
    expect(open).toHaveLength(2);
    expect(sources.snapshot().signedOut).toBe(true);
    sources.stop();
  });

  it('a page that is hidden again asks at its next return only', async () => {
    const { clock, sources, open, comeBack } = await start();
    await comeBack();
    await comeBack();
    sources.visibility(false);
    open[0].no();
    await clock.flush();
    expect(open).toHaveLength(1);
    sources.visibility(true);
    await clock.flush();
    expect(open).toHaveLength(2);
    sources.stop();
  });

  it('an answer after a stop or a new start changes nothing, and the new start asks for itself', async () => {
    const { clock, sources, open, comeBack } = await start();
    await comeBack();
    sources.stop();
    sources.start();
    await clock.flush();
    open[0].yes();
    await clock.flush();
    expect(sources.snapshot().signedOut).toBe(true);
    await comeBack();
    expect(open).toHaveLength(2);
    open[1].yes();
    await clock.flush();
    expect(sources.snapshot().signedOut).toBe(false);
    sources.stop();
  });
});