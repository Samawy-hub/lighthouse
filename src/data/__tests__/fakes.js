/** Invented data and stand-ins for the clock, the device and the server, for the tests of src/data. */

import { cairoDay } from '../../rules/time.js';
import { toEntry } from '../normalize.js';
import { createSources } from '../sources.js';

/** When every test begins. The times of tasks count from here. */
export const START = Date.parse('2026-12-20T09:00:00Z');

export const FIELDS = {
  action: 'fld_action',
  project: 'fld_project',
  bookTitle: 'fld_book_title',
  leaveStart: 'fld_leave_start',
  leaveEnd: 'fld_leave_end',
  homeDate: 'fld_home_date',
  leaveType: 'fld_leave_type',
};

export function makeStore({ peopleIds = ['101', '102'], lists } = {}) {
  const people = {};
  for (const id of peopleIds) {
    people[id] = { show: true, nameAr: '', form: '', annual: 30, sick: 10, home: 2 };
  }
  return {
    now: START,
    version: 1,
    settings: { people },
    config: {
      team: 'team-1',
      owner: '100',
      people: peopleIds,
      fields: FIELDS,
      lists: lists || [
        { key: 'digitization', id: 'L-dig', name: 'Digitization', kind: 'books', waiting: ['backlog'] },
        { key: 'covers', id: 'L-cov', name: 'Covers', kind: 'services', waiting: [] },
        { key: 'projects', id: 'L-prj', name: 'Projects', kind: 'projects', waiting: [] },
        { key: 'exceptions', id: 'L-exc', name: 'Exceptions', kind: 'counts', waiting: ['waiting'] },
        { key: 'leave', id: 'L-lv', name: 'Leave', kind: 'leave', waiting: [] },
        { key: 'home', id: 'L-hm', name: 'Home', kind: 'home', waiting: [] },
      ],
    },
    actions: [],
    counts: [],
    jobs: [],
    dismissed: [],
    skips: [],
    trials: [],
    writes: [],
    loggedLeaveIds: [],
  };
}

export function makeMembers(ids) {
  return {
    team: {
      id: 'team-1',
      members: ids.map((id, i) => ({
        user: { id: Number(id), username: `Person${i + 1} Test`, profilePicture: null },
      })),
    },
  };
}

export function makeRawTask(id, listId, { status = 'in progress', statusType = 'custom', updatedAt = 1000, extra = {} } = {}) {
  return {
    id,
    name: `Task ${id}`,
    url: `https://app.clickup.com/t/${id}`,
    status: { status, type: statusType },
    assignees: [{ id: 101 }],
    due_date: null,
    priority: null,
    tags: [],
    date_updated: String(START + updatedAt),
    list: { id: listId },
    custom_fields: [],
    ...extra,
  };
}

export function makeRawLeave(id, { status = 'new request', userId = 101, startMs, endMs, updatedAt = 1000 } = {}) {
  const s = startMs ?? Date.parse('2026-12-21T04:00:00Z');
  const e = endMs ?? Date.parse('2026-12-22T04:00:00Z');
  return {
    id,
    name: `Leave ${id}`,
    url: `https://app.clickup.com/t/${id}`,
    status: { status, type: status === 'approved' ? 'closed' : 'open' },
    assignees: [{ id: userId }],
    date_created: String(Date.parse('2026-12-19T08:00:00Z')),
    date_updated: String(START + updatedAt),
    list: { id: 'L-lv' },
    custom_fields: [
      { id: FIELDS.leaveStart, type: 'date', value: String(s) },
      { id: FIELDS.leaveEnd, type: 'date', value: String(e) },
      {
        id: FIELDS.leaveType,
        type: 'drop_down',
        type_config: { options: [{ id: 'opt-s', name: 'Sick', orderindex: 0 }] },
        value: 'opt-s',
      },
    ],
  };
}

export function makeClock(startMs = START) {
  let current = startMs;
  let nextId = 1;
  const timers = new Map();

  async function flushMicrotasks(rounds = 5) {
    for (let i = 0; i < rounds; i += 1) {
      await new Promise((resolve) => setImmediate(resolve));
    }
  }

  return {
    now: () => current,
    pending: () => timers.size,
    setTimer(fn, ms) {
      const id = nextId++;
      timers.set(id, { at: current + Math.max(0, ms), fn });
      return id;
    },
    clearTimer(id) {
      timers.delete(id);
    },
    async flush() {
      await flushMicrotasks();
    },
    /** Someone moves the device's clock. Its timers do not notice. */
    jump(ms) {
      current += ms;
      for (const timer of timers.values()) timer.at += ms;
    },
    async advance(ms) {
      const target = current + ms;
      while (true) {
        let earliestId = null;
        let earliestAt = Infinity;
        for (const [id, entry] of timers) {
          if (entry.at <= target && entry.at < earliestAt) {
            earliestAt = entry.at;
            earliestId = id;
          }
        }
        if (earliestId == null) break;
        const entry = timers.get(earliestId);
        timers.delete(earliestId);
        current = entry.at;
        entry.fn();
        await flushMicrotasks();
      }
      current = target;
      await flushMicrotasks();
    },
  };
}

export function makeMemoryDevice(initial = {}) {
  const saved = new Map(Object.entries(initial));
  return {
    saved,
    async saveSource(name, data, at) {
      saved.set(name, { data: structuredClone(data), at });
    },
    async loadAll() {
      const out = {};
      for (const [k, v] of saved) out[k] = structuredClone(v);
      return out;
    },
    async wipe() {
      saved.clear();
    },
  };
}

const pick = (from, keys) => Object.fromEntries(keys.map((key) => [key, from[key]]));

/**
 * The live route as server/src/live.js answers it: it reads through the same handlers the page's own reads use, leaves
 * out what did not change since `since`, and puts a failure of ClickUp in the answer. `users()` are the people shown.
 */
export function makeHub({ handlers, users, now }) {
  const boot = 'abcdef012345';
  let number = 0;
  const parts = { timers: { text: null, version: 0 }, today: { text: null, version: 0 } };
  let timers = {};
  let timersAt = {};
  let today = null;
  let changesAt = null;
  let changesFrom = null;
  const changes = new Map();

  function note(name, value) {
    const text = JSON.stringify(value);
    if (text === parts[name].text) return;
    number += 1;
    parts[name] = { text, version: number };
  }

  return async function live(since) {
    const at = now();
    const day = cairoDay(at);
    const shown = users();
    let error = null;
    const attempt = async (work) => {
      try {
        await work();
      } catch (failure) {
        if (failure?.code === 'signed_out') throw failure;
        error = failure?.code === 'slow_down' ? { code: failure.code, retryAfter: failure.retryAfter } : { code: failure?.code ?? 'clickup_down' };
      }
    };
    timers = pick(timers, shown.filter((user) => user in timers));
    timersAt = pick(timersAt, shown.filter((user) => user in timersAt));
    for (const user of shown) {
      await attempt(async () => {
        const { data } = handlers.timer ? await handlers.timer({ user }) : { data: null };
        timers[user] = data && { ...toEntry(data), end: null };
        timersAt[user] = at;
      });
    }
    await attempt(async () => {
      const { data } = handlers.entries ? await handlers.entries({ from: day, to: day, users: shown.join(',') }) : { data: [] };
      today = { at, day, users: shown, entries: data.filter((raw) => !(Number(raw.duration) < 0)).map(toEntry) };
    });
    await attempt(async () => {
      const from = changesAt === null ? at - 120_000 : changesAt - 120_000;
      const tasks = [];
      for (let page = 0, isLast = false; !isLast; page += 1) {
        const answer = handlers.changes ? await handlers.changes({ since: from, page, isLive: true }) : { tasks: [], last_page: true };
        tasks.push(...answer.tasks);
        isLast = answer.last_page !== false;
      }
      changesFrom ??= from;
      changesFrom = Math.max(changesFrom, at - 600_000);
      changesAt = at;
      const fresh = tasks.filter((task) => JSON.stringify(changes.get(task.id)?.task) !== JSON.stringify(task));
      if (fresh.length > 0) number += 1;
      for (const task of fresh) changes.set(task.id, { task, version: number });
    });
    note('timers', timers);
    if (today) note('today', [today.day, today.users, today.entries]);

    const known = since?.startsWith(`${boot}.`) ? Number(since.split('.')[1]) : null;
    const isNew = (version) => known === null || version > known;
    const newChanges = [...changes.values()].filter(({ version }) => isNew(version)).map(({ task }) => task);
    return structuredClone({
      version: `${boot}.${number}`,
      now: now(),
      askAgainIn: 6000,
      day: today?.day ?? null,
      users: shown,
      timersAt,
      todayAt: today?.at ?? null,
      todayUsers: today?.users ?? null,
      changesAt,
      changesFrom,
      error,
      ...(isNew(parts.timers.version) && { timers }),
      ...(today && isNew(parts.today.version) && { today: today.entries }),
      ...(changesAt !== null && (known === null || newChanges.length > 0) && { changes: newChanges }),
    });
  };
}

/**
 * The page's side of the server. `now` is the server's clock. `handlers[source]` answers one read in another way, and
 * `handlers.live(since)` the whole live route. `ageOf(source, params)` is how old the answer of a read is, in ms; undefined = it does not say.
 */
export function makeStubApi({ storeData, membersData, handlers = {}, now = () => START, ageOf = () => 0 } = {}) {
  const calls = [];
  let inFlight = 0;
  let maxInFlight = 0;
  const shown = () => Object.entries(storeData?.settings?.people ?? {}).filter(([, person]) => person.show).map(([id]) => id);
  const live = handlers.live ?? makeHub({ handlers, users: shown, now });

  async function track(fn) {
    inFlight += 1;
    if (inFlight > maxInFlight) maxInFlight = inFlight;
    try {
      await Promise.resolve();
      return await fn();
    } finally {
      inFlight -= 1;
    }
  }

  function answerOf(source, params) {
    if (handlers[source]) return handlers[source](params);
    if (source === 'members') return structuredClone(membersData);
    if (source === 'entries') return { data: [] };
    if (source === 'list') {
      return {
        statuses: [
          { status: 'in progress', color: '#3b82f6', type: 'custom' },
          { status: 'qc', color: '#a855f7', type: 'done' },
          { status: 'backlog', color: '#9ca3af', type: 'open' },
          { status: 'complete', color: '#22c55e', type: 'closed' },
        ],
      };
    }
    if (source === 'tasks' || source === 'changes') return { tasks: [], last_page: true };
    if (source === 'since') return {};
    throw new Error(`Unexpected source: ${source}`);
  }

  return {
    calls,
    /** Of the reads that share the pool; the live route is not one of them. */
    get maxInFlight() {
      return maxInFlight;
    },
    async live(since) {
      calls.push({ source: 'live', params: { since }, clickup: false });
      await Promise.resolve();
      return live(since);
    },
    async store() {
      calls.push({ source: 'store', params: {}, clickup: false });
      return track(async () => {
        const answer = await (handlers.store ? handlers.store() : { ...structuredClone(storeData), now: now() });
        return answer; // as many steps as a read, so that the two come in the order they went
      });
    },
    async read(source, params = {}, { onAge } = {}) {
      calls.push({ source, params: structuredClone(params), clickup: true });
      return track(async () => {
        const age = ageOf(source, params);
        const answer = await answerOf(source, params);
        if (age !== undefined) onAge?.(age);
        return answer;
      });
    },
  };
}

/** Sources on these stand-ins, not started yet. */
export function makeSources({ clock = makeClock(), device = makeMemoryDevice(), onChange = () => {}, isVisible = () => true, ...rest }) {
  const api = rest.api ?? makeStubApi({ now: clock.now, ...rest });
  const sources = createSources({
    api, device, onChange, isVisible, now: clock.now, setTimer: clock.setTimer, clearTimer: clock.clearTimer,
  });
  return { clock, device, api, sources };
}
