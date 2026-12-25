import { cairoDay, addDays, weekStart } from '../rules/time.js';
import { withDefaults } from '../rules/settings.js';
import { openStatuses } from '../rules/stuck.js';
import { ApiError } from './api.js';
import { toEntry, toTask, toLeave, toMember } from './normalize.js';

const SOURCE_NAMES = [
  'timers',
  'today',
  'older',
  'books',
  'services',
  'projects',
  'leave',
  'home',
  'members',
  'store',
];

const LIST_KINDS = ['books', 'services', 'projects', 'leave', 'home'];
const TASK_KINDS = ['books', 'services', 'projects'];
const USER_JOBS = ['timers', 'today', 'older']; // ask for the people shown

const INTERVALS = {
  timers: 30_000,
  today: 30_000,
  store: 60_000,
  changes: 60_000,
  older: 3_600_000,
  books: 3_600_000,
  services: 3_600_000,
  projects: 3_600_000,
  leave: 3_600_000,
  home: 3_600_000,
  members: 3_600_000,
};

/** How often a source is read anew. What changed in ClickUp is asked every minute, and brings every list up to date. */
export const readEvery = (name) => (LIST_KINDS.includes(name) ? INTERVALS.changes : INTERVALS[name]);

const AWAKE_MS = 2 * 60_000;
const MAX_IN_FLIGHT = 4;
const MAX_BACKOFF_MS = 300_000;
const CHANGES_LOOKBACK_MS = 5 * 60_000;
const CHANGES_MAX_WINDOW_MS = 2 * 3_600_000;
const SINCE_BATCH_SIZE = 100;
const SINCE_EMPTY_RETRY_MS = 10 * 60_000;
const MAX_PAGES = 1000;

class CancelledError extends Error {
  constructor() {
    super('cancelled');
    this.name = 'CancelledError';
  }
}

function normStatus(value) {
  return typeof value === 'string' ? value.trim().toLowerCase() : '';
}

function shouldKeepBookTask(task, list, listStatuses) {
  const taskStatus = normStatus(task?.status);
  const known = Array.isArray(listStatuses) ? listStatuses : [];
  const knownNames = new Set(known.map((s) => normStatus(s?.status)).filter(Boolean));

  if (knownNames.has(taskStatus)) {
    const openSet = new Set(openStatuses(known, list?.waiting).map(normStatus));
    return openSet.has(taskStatus);
  }

  return openStatuses([{ status: task?.status, type: task?.statusType }], list?.waiting).length > 0;
}

function mergeEntries(olderList, todayList) {
  const byId = new Map();
  for (const e of olderList || []) {
    if (e && e.id) byId.set(e.id, e);
  }
  for (const e of todayList || []) {
    if (e && e.id) byId.set(e.id, e);
  }
  return [...byId.values()];
}

/** The people in both lists; null when either is not known. */
function usersInBoth(a, b) {
  return a !== null && b !== null ? a.filter((id) => b.includes(id)) : null;
}

/** Hours kept on the device: {entries, users}. Kept before without the users, they were read for nobody known. */
function keptHours(data) {
  if (Array.isArray(data)) return { entries: data, users: null };
  return Array.isArray(data?.entries) && Array.isArray(data.users) ? data : null;
}

function toMs(v) {
  if (v == null || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function dedupeByLatestUpdate(rawTasks) {
  const latestById = new Map();
  for (const raw of rawTasks) {
    const id = raw?.id != null ? String(raw.id) : null;
    if (!id) continue;
    const prev = latestById.get(id);
    if (!prev) {
      latestById.set(id, raw);
    } else {
      const prevUpd = toMs(prev.date_updated) ?? -Infinity;
      const nextUpd = toMs(raw.date_updated) ?? -Infinity;
      if (nextUpd >= prevUpd) latestById.set(id, raw);
    }
  }
  return [...latestById.values()];
}

function extractMembers(raw, teamId) {
  const team = raw?.team;
  // On the first opening the members may arrive before the store, which names the configured team.
  const isOurs = teamId == null || String(team?.id) === String(teamId);
  if (!isOurs || !Array.isArray(team?.members)) {
    throw new ApiError('clickup_down');
  }
  const seen = new Set();
  const out = [];
  for (const item of team.members) {
    const m = toMember(item);
    if (m && !seen.has(m.id)) {
      seen.add(m.id);
      out.push(m);
    }
  }
  return out;
}

function normalizeStorePayload(raw) {
  if (!raw || typeof raw !== 'object') return null;
  return {
    ...raw,
    settings: withDefaults(raw.settings),
  };
}

let current = null; // the sources last started

/** Puts settings the server has just saved, or answered with, into the shared data. */
export function applySettings(settings, version) {
  current?.applySettings(settings, version);
}

/** Reads the store again at once, after something was written. ClickUp is not asked any sooner. */
export function readStore() {
  current?.readStore();
}

/** Reads the store and what changed in ClickUp again at once, after leave was written. */
export function readLeave() {
  current?.readLeave();
}

/** Reads what is due for 2 minutes although the tab is hidden. True when that begins now. */
export function wake() {
  return current?.wake() ?? false;
}

export function createSources({
  api,
  device,
  now = () => Date.now(),
  setTimer = (fn, ms) => globalThis.setTimeout(fn, ms),
  clearTimer = (id) => globalThis.clearTimeout(id),
  onChange = () => {},
  isVisible = () => (typeof document === 'undefined' ? true : document.visibilityState !== 'hidden'),
  random: _random,
}) {
  let started = false;
  let visible = Boolean(isVisible());
  let awakeUntil = 0; // until when a hidden tab reads, see wake
  let gen = 0;
  let hydrated = false;
  let storeBootstrapped = false;

  let signedOut = false;
  let keyRefused = false;
  let slowDownUntil = 0;
  let lastChangesAt = null;
  let serverAhead = 0; // the server's clock less this device's, which can be wrong
  let tickTimerId = null;

  // Normalized in-memory state (null = never loaded)
  let storeData = null;
  let settingsEdits = 0; // counts applySettings, to know a store answer asked for before it
  let shownEdits = 0; // counts the times someone was newly shown
  let storeAsks = 0; // counts readStore, to know a store answer asked for before it
  let leaveAsks = 0; // counts readLeave, to know an answer about leave asked for before it
  let membersData = null;
  let runningData = null;
  let todayEntries = null;
  let todayEntriesDay = null;
  let todayUsers = null; // for whom todayEntries were read; null = not known
  let olderEntries = null;
  let olderUsers = null;
  let tasksByKind = { books: {}, services: {}, projects: {} };
  let leavesByKind = { leave: null, home: null };
  let leaveUpdatedAt = new Map();
  let sinceData = {};
  let sinceEmptyAt = new Map();
  let listsData = {};

  const status = {};
  for (const name of SOURCE_NAMES) {
    status[name] = { at: null, state: 'loading', code: null };
  }

  const fullReadOk = {
    books: false,
    services: false,
    projects: false,
    leave: false,
    home: false,
  };

  const nextDue = {};
  const failures = {};
  const active = new Map();

  // Concurrency pool (never more than MAX_IN_FLIGHT requests in flight)
  let inFlight = 0;
  const waitQueue = [];

  function buildTasksMap() {
    return {
      ...tasksByKind.books,
      ...tasksByKind.services,
      ...tasksByKind.projects,
    };
  }

  function buildSnapshot() {
    const statusCopy = {};
    for (const name of SOURCE_NAMES) {
      statusCopy[name] = { ...status[name] };
    }
    return {
      data: {
        members: membersData !== null ? [...membersData] : null,
        running: runningData !== null ? { ...runningData } : null,
        entries:
          todayEntries !== null && olderEntries !== null
            ? mergeEntries(olderEntries, todayEntries)
            : null,
        hoursFor: usersInBoth(olderUsers, todayUsers),
        tasks: buildTasksMap(),
        leaves:
          leavesByKind.leave !== null
            ? [...leavesByKind.leave, ...(leavesByKind.home || [])]
            : null,
        since: { ...sinceData },
        store: storeData,
        lists: { ...listsData },
      },
      status: statusCopy,
      signedOut,
    };
  }

  let currentSnapshot = buildSnapshot();

  function emit() {
    currentSnapshot = buildSnapshot();
    onChange(currentSnapshot);
  }

  function clearTick() {
    if (tickTimerId != null) {
      clearTimer(tickTimerId);
      tickTimerId = null;
    }
  }

  const canRead = () => visible || now() < awakeUntil;

  function canRunRequest(myGen, isClickUp) {
    if (!started || myGen !== gen || !canRead() || signedOut) return false;
    if (now() < slowDownUntil) return false;
    if (isClickUp && keyRefused) return false;
    return true;
  }

  function drainQueue() {
    while (waitQueue.length > 0) {
      const head = waitQueue[0];
      if (!canRunRequest(head.myGen, head.isClickUp)) {
        waitQueue.shift();
        head.reject(new CancelledError());
        continue;
      }
      if (inFlight >= MAX_IN_FLIGHT) break;
      waitQueue.shift();
      inFlight += 1;
      head.resolve();
    }
  }

  async function runRequest(myGen, isClickUp, fn) {
    if (!canRunRequest(myGen, isClickUp)) throw new CancelledError();
    await new Promise((resolve, reject) => {
      waitQueue.push({ myGen, isClickUp, resolve, reject });
      drainQueue();
    });
    try {
      return await fn();
    } catch (err) {
      const code = err?.code;
      if (code === 'signed_out') {
        signedOut = true;
        clearTick();
      } else if (code === 'key_refused' && isClickUp) {
        keyRefused = true;
      } else if (code === 'slow_down') {
        const secs = Number(err?.retryAfter);
        const waitMs = (Number.isFinite(secs) && secs > 0 ? secs : 60) * 1000;
        slowDownUntil = Math.max(slowDownUntil, now() + waitMs);
        clearTick();
      }
      throw err;
    } finally {
      inFlight = Math.max(0, inFlight - 1);
      drainQueue();
    }
  }

  async function safeSave(name, data, at) {
    if (!device || typeof device.saveSource !== 'function') return;
    try {
      await device.saveSource(name, data, at);
    } catch {
      // Storage errors must never break live reads.
    }
  }

  function monitoredUsers() {
    const people = storeData?.settings?.people || {};
    const shown = Object.entries(people)
      .filter(([, cfg]) => Boolean(cfg && cfg.show))
      .map(([id]) => String(id));
    if (Array.isArray(membersData) && membersData.length > 0) {
      const known = new Set(membersData.map((m) => m.id));
      return shown.filter((id) => known.has(id));
    }
    return shown;
  }

  /** Asks at once for the hours of anyone who was not in `shownBefore`. Before the first store answer all is asked anyway. */
  function readNewlyShown(shownBefore) {
    if (!storeBootstrapped || monitoredUsers().every((id) => shownBefore.includes(id))) return;
    shownEdits += 1;
    for (const job of USER_JOBS) nextDue[job] = now();
    if (started && canRead()) schedule();
  }

  function listsOfKind(kind) {
    const lists = storeData?.config?.lists;
    if (!Array.isArray(lists)) return [];
    return lists.filter((l) => l && l.kind === kind);
  }

  function loggedLeaveSet() {
    const ids = storeData?.loggedLeaveIds;
    return new Set(Array.isArray(ids) ? ids.map(String) : []);
  }

  function refreshLoggedHereFlags() {
    const logged = loggedLeaveSet();
    for (const kind of ['leave', 'home']) {
      if (Array.isArray(leavesByKind[kind])) {
        leavesByKind[kind] = leavesByKind[kind].map((lv) => ({
          ...lv,
          loggedHere: logged.has(lv.id),
        }));
      }
    }
  }

  function rolloverDayIfNeeded(t) {
    const currentDay = cairoDay(t);
    if (todayEntries === null || todayEntriesDay === null || todayEntriesDay === currentDay) {
      return;
    }
    if (olderEntries !== null) {
      olderEntries = mergeEntries(olderEntries, todayEntries);
      olderUsers = usersInBoth(olderUsers, todayUsers);
    }
    todayEntries = null;
    todayEntriesDay = null;
    todayUsers = null;
    if (storeBootstrapped) {
      nextDue.older = t;
      nextDue.today = Math.min(nextDue.today ?? t, t);
    }
    emit();
  }

  function needsSinceFetch(id, at) {
    if (sinceData[id] != null) return false;
    const emptyAt = sinceEmptyAt.get(id);
    return emptyAt == null || at - emptyAt >= SINCE_EMPTY_RETRY_MS;
  }

  async function fetchListStatuses(myGen, listKey) {
    const rawList = await runRequest(myGen, true, () => api.read('list', { key: listKey }));
    if (!rawList || typeof rawList !== 'object' || !Array.isArray(rawList.statuses)) {
      throw new ApiError('clickup_down');
    }
    const listAt = now();
    const statuses = rawList.statuses.map((s) => ({
      status: typeof s?.status === 'string' ? s.status : '',
      color: typeof s?.color === 'string' ? s.color : '',
      type: typeof s?.type === 'string' ? s.type : '',
    }));
    return { statuses, at: listAt };
  }

  async function fetchPaged(myGen, fetchPage) {
    const collected = [];
    for (let page = 0; page < MAX_PAGES; page += 1) {
      const res = await runRequest(myGen, true, () => fetchPage(page));
      if (!res || typeof res !== 'object' || !Array.isArray(res.tasks)) {
        throw new ApiError('clickup_down');
      }
      const items = res.tasks;
      if (items.length === 0) break;
      collected.push(...items);
      if (res.last_page === true) break;
    }
    return collected;
  }

  async function fetchSinceForIds(myGen, ids) {
    const unique = [...new Set(ids.filter(Boolean))];
    if (unique.length === 0) return;
    let changed = false;
    try {
      for (let i = 0; i < unique.length; i += SINCE_BATCH_SIZE) {
        const batch = unique.slice(i, i + SINCE_BATCH_SIZE);
        const res = await runRequest(myGen, true, () =>
          api.read('since', { ids: batch.join(',') }),
        );
        if (!started || myGen !== gen) return;
        if (!res || typeof res !== 'object' || Array.isArray(res)) {
          throw new ApiError('clickup_down');
        }
        const checkedAt = now();
        for (const taskId of batch) {
          const info = res[taskId];
          const ms = toMs(info?.current_status?.total_time?.since);
          if (ms != null) {
            sinceData[String(taskId)] = ms;
            sinceEmptyAt.delete(String(taskId));
            changed = true;
          } else {
            sinceEmptyAt.set(String(taskId), checkedAt);
          }
        }
      }
    } finally {
      if (changed) {
        await safeSave('since', sinceData, now());
      }
    }
  }

  function enableDependentSources(t) {
    if (storeBootstrapped) return;
    storeBootstrapped = true;
    for (const job of ['timers', 'today', 'older', 'books', 'services', 'projects', 'leave', 'home']) {
      if (nextDue[job] == null) nextDue[job] = t;
    }
    lastChangesAt = t;
    nextDue.changes = t + INTERVALS.changes;
  }

  async function runStore(myGen) {
    let editsBefore;
    const raw = await runRequest(myGen, false, () => {
      editsBefore = settingsEdits;
      return api.store();
    });
    if (!started || myGen !== gen) return;
    const at = now();
    if (Number.isFinite(raw?.now)) serverAhead = raw.now - at;
    const shownBefore = monitoredUsers();
    const { settings, version } = storeData ?? {};
    storeData = normalizeStorePayload(raw);
    if (storeData && editsBefore !== settingsEdits) storeData = { ...storeData, settings, version };
    refreshLoggedHereFlags();
    status.store = { at, state: 'ok', code: null };
    failures.store = 0;
    nextDue.store = at + INTERVALS.store;
    readNewlyShown(shownBefore);
    enableDependentSources(at);
    await safeSave('store', storeData, at);
    emit();
  }

  async function runMembers(myGen) {
    const raw = await runRequest(myGen, true, () => api.read('members'));
    if (!started || myGen !== gen) return;
    const parsed = extractMembers(raw, storeData?.config?.team);
    const at = now();
    const shownBefore = monitoredUsers();
    membersData = parsed;
    status.members = { at, state: 'ok', code: null };
    failures.members = 0;
    nextDue.members = at + INTERVALS.members;
    readNewlyShown(shownBefore);
    await safeSave('members', membersData, at);
    emit();
  }

  async function runTimers(myGen) {
    const users = monitoredUsers();
    const nextRunning = {};
    if (users.length > 0) {
      const results = await Promise.all(
        users.map(async (user) => {
          const raw = await runRequest(myGen, true, () => api.read('timer', { user }));
          if (!raw || typeof raw !== 'object' || !Object.prototype.hasOwnProperty.call(raw, 'data')) {
            throw new ApiError('clickup_down');
          }
          let entry = null;
          if (raw.data !== null) {
            if (typeof raw.data !== 'object') throw new ApiError('clickup_down');
            entry = raw.data.id != null ? toEntry(raw.data) : null;
            if (entry) entry.end = null;
          }
          return [user, entry];
        }),
      );
      if (!started || myGen !== gen) return;
      for (const [user, entry] of results) nextRunning[user] = entry;
    }
    const at = now();
    runningData = nextRunning;
    status.timers = { at, state: 'ok', code: null };
    failures.timers = 0;
    nextDue.timers = at + INTERVALS.timers;
    await safeSave('timers', runningData, at);
    emit();
  }

  async function runToday(myGen) {
    const users = monitoredUsers();
    const todayDay = cairoDay(now());
    let entries = [];
    if (users.length > 0) {
      const raw = await runRequest(myGen, true, () =>
        api.read('entries', { from: todayDay, to: todayDay, users: users.join(',') }),
      );
      if (!started || myGen !== gen) return;
      if (!raw || typeof raw !== 'object' || !Array.isArray(raw.data)) {
        throw new ApiError('clickup_down');
      }
      entries = raw.data
        .filter((item) => item && !(toMs(item.duration) != null && toMs(item.duration) < 0))
        .map((item) => toEntry(item))
        .filter((e) => e && e.end != null);
    }
    const at = now();
    const endDay = cairoDay(at);
    rolloverDayIfNeeded(at);
    if (todayDay !== endDay) {
      if (olderEntries !== null) {
        olderEntries = mergeEntries(olderEntries, entries);
        olderUsers = usersInBoth(olderUsers, users);
      }
      todayEntries = null;
      todayEntriesDay = null;
      todayUsers = null;
      nextDue.older = at;
      nextDue.today = at;
      status.today = { at: status.today.at, state: 'loading', code: null };
      emit();
      return;
    }
    todayEntries = entries;
    todayEntriesDay = endDay;
    todayUsers = users;
    nextDue.today = at + INTERVALS.today;
    status.today = { at, state: 'ok', code: null };
    failures.today = 0;
    await safeSave('today', { entries, users }, at);
    emit();
  }

  async function runOlder(myGen) {
    const users = monitoredUsers();
    let entries = [];
    if (users.length > 0) {
      const todayDay = cairoDay(now());
      const from = addDays(weekStart(todayDay), -7);
      const to = addDays(todayDay, -1);
      const raw = await runRequest(myGen, true, () =>
        api.read('entries', { from, to, users: users.join(',') }),
      );
      if (!started || myGen !== gen) return;
      if (!raw || typeof raw !== 'object' || !Array.isArray(raw.data)) {
        throw new ApiError('clickup_down');
      }
      entries = raw.data
        .filter((item) => item && !(toMs(item.duration) != null && toMs(item.duration) < 0))
        .map((item) => toEntry(item))
        .filter((e) => e && e.end != null);
    }
    const at = now();
    olderEntries = entries;
    olderUsers = users;
    status.older = { at, state: 'ok', code: null };
    failures.older = 0;
    nextDue.older = at + INTERVALS.older;
    await safeSave('older', { entries, users }, at);
    emit();
  }

  async function runBooks(myGen) {
    const lists = listsOfKind('books');
    const fields = storeData?.config?.fields || {};
    const nextBooks = {};
    const nextLists = {};

    for (const list of lists) {
      const listMeta = await fetchListStatuses(myGen, list.key);
      if (!started || myGen !== gen) return;
      nextLists[list.key] = listMeta;

      const openNames = openStatuses(listMeta.statuses, list.waiting);
      let rawTasks = [];
      if (listMeta.statuses.length === 0 || openNames.length > 0) {
        rawTasks = await fetchPaged(myGen, (page) =>
          openNames.length > 0
            ? api.read('tasks', { key: list.key, page, status: openNames })
            : api.read('tasks', { key: list.key, page }),
        );
      }
      if (!started || myGen !== gen) return;

      nextBooks[list.key] = rawTasks
        .map((raw) => toTask(raw, list.key, fields, 'books'))
        .filter((t) => shouldKeepBookTask(t, list, listMeta.statuses));
    }

    const prevById = new Map();
    for (const arr of Object.values(tasksByKind.books)) {
      for (const t of arr) prevById.set(t.id, t);
    }

    const at = now();
    const liveBookIds = new Set();
    const needSince = [];
    for (const arr of Object.values(nextBooks)) {
      for (const t of arr) {
        liveBookIds.add(t.id);
        const prev = prevById.get(t.id);
        if (prev && prev.status !== t.status) {
          delete sinceData[t.id];
          sinceEmptyAt.delete(t.id);
          needSince.push(t.id);
        } else if (needsSinceFetch(t.id, at)) {
          needSince.push(t.id);
        }
      }
    }
    for (const id of Object.keys(sinceData)) {
      if (!liveBookIds.has(id)) delete sinceData[id];
    }
    for (const id of [...sinceEmptyAt.keys()]) {
      if (!liveBookIds.has(id)) sinceEmptyAt.delete(id);
    }

    tasksByKind.books = nextBooks;
    listsData = { ...listsData, ...nextLists };
    fullReadOk.books = true;
    nextDue.books = at + INTERVALS.books;
    await safeSave('books', tasksByKind.books, at);
    await safeSave('lists', listsData, at);

    if (needSince.length > 0) {
      try {
        await fetchSinceForIds(myGen, needSince);
        if (!started || myGen !== gen) return;
      } catch (err) {
        if (err instanceof CancelledError || !started || myGen !== gen) return;
        const code = typeof err?.code === 'string' ? err.code : 'clickup_down';
        status.books = { at, state: 'failed', code };
        emit();
        return;
      }
    }

    status.books = { at, state: 'ok', code: null };
    failures.books = 0;
    emit();
  }

  async function runTaskKind(myGen, kind) {
    const lists = listsOfKind(kind);
    const fields = storeData?.config?.fields || {};
    const nextMap = {};
    const nextLists = {};

    for (const list of lists) {
      const listMeta = await fetchListStatuses(myGen, list.key);
      if (!started || myGen !== gen) return;
      nextLists[list.key] = listMeta;

      const rawTasks = await fetchPaged(myGen, (page) =>
        api.read('tasks', { key: list.key, page }),
      );
      if (!started || myGen !== gen) return;
      nextMap[list.key] = rawTasks
        .map((raw) => toTask(raw, list.key, fields, kind))
        .filter((t) => t.statusType.toLowerCase() !== 'closed');
    }

    const at = now();
    tasksByKind[kind] = nextMap;
    listsData = { ...listsData, ...nextLists };
    fullReadOk[kind] = true;
    status[kind] = { at, state: 'ok', code: null };
    failures[kind] = 0;
    nextDue[kind] = at + INTERVALS[kind];
    await safeSave(kind, tasksByKind[kind], at);
    await safeSave('lists', listsData, at);
    emit();
  }

  async function runLeaveKind(myGen, kind) {
    const lists = listsOfKind(kind);
    const fields = storeData?.config?.fields || {};
    const logged = loggedLeaveSet();
    const collected = [];
    const updatedMap = new Map();

    for (const list of lists) {
      const rawTasks = await fetchPaged(myGen, (page) =>
        api.read('tasks', { key: list.key, page }),
      );
      if (!started || myGen !== gen) return;
      for (const raw of dedupeByLatestUpdate(rawTasks)) {
        const id = raw?.id != null ? String(raw.id) : '';
        const upd = toMs(raw?.date_updated);
        if (id && upd != null) updatedMap.set(id, upd);
        collected.push(
          ...toLeave(raw, {
            fields,
            home: kind === 'home',
            loggedHere: logged.has(id),
          }),
        );
      }
    }

    const at = now();
    leavesByKind[kind] = collected;
    for (const [id, upd] of updatedMap) leaveUpdatedAt.set(id, upd);
    fullReadOk[kind] = true;
    status[kind] = { at, state: 'ok', code: null };
    failures[kind] = 0;
    nextDue[kind] = at + INTERVALS[kind];
    await safeSave(kind, leavesByKind[kind], at);
    emit();
  }

  function findExistingUpdatedAt(id) {
    let best = null;
    for (const kind of TASK_KINDS) {
      for (const arr of Object.values(tasksByKind[kind])) {
        const found = arr.find((t) => t.id === id);
        if (found && found.updatedAt != null && (best == null || found.updatedAt > best)) {
          best = found.updatedAt;
        }
      }
    }
    const lvUpd = leaveUpdatedAt.get(id);
    if (lvUpd != null && (best == null || lvUpd > best)) best = lvUpd;
    return best;
  }

  function removeTaskFromOtherLists(id, targetKind, targetKey, touched) {
    for (const kind of TASK_KINDS) {
      for (const [listKey, arr] of Object.entries(tasksByKind[kind])) {
        if (kind === targetKind && listKey === targetKey) continue;
        const idx = arr.findIndex((t) => t.id === id);
        if (idx >= 0) {
          const next = [...arr];
          next.splice(idx, 1);
          tasksByKind[kind][listKey] = next;
          touched.add(kind);
          if (kind === 'books') {
            delete sinceData[id];
            sinceEmptyAt.delete(id);
          }
        }
      }
    }
    for (const kind of ['leave', 'home']) {
      if (kind === targetKind) continue;
      if (Array.isArray(leavesByKind[kind]) && leavesByKind[kind].some((lv) => lv.id === id)) {
        leavesByKind[kind] = leavesByKind[kind].filter((lv) => lv.id !== id);
        touched.add(kind);
      }
    }
  }

  async function runChanges(myGen) {
    const lookStartedAt = now();
    const base = lastChangesAt != null ? lastChangesAt : lookStartedAt;
    const since = Math.max(lookStartedAt - CHANGES_MAX_WINDOW_MS, base - CHANGES_LOOKBACK_MS);

    // The server refuses a time that is not near its own.
    const askedSince = since + serverAhead;
    const rawTasks = await fetchPaged(myGen, (page) =>
      api.read('changes', { since: askedSince, page }),
    );
    if (!started || myGen !== gen) return;

    const lists = Array.isArray(storeData?.config?.lists) ? storeData.config.lists : [];
    const listById = new Map(lists.map((l) => [String(l.id), l]));
    const fields = storeData?.config?.fields || {};
    const logged = loggedLeaveSet();
    const touched = new Set();
    const needSince = [];

    for (const raw of dedupeByLatestUpdate(rawTasks)) {
      const id = raw?.id != null ? String(raw.id) : '';
      if (!id) continue;
      const rawUpd = toMs(raw?.date_updated);
      const existingUpd = findExistingUpdatedAt(id);
      if (existingUpd != null && rawUpd != null && rawUpd < existingUpd) {
        continue;
      }

      const listId = raw?.list?.id != null ? String(raw.list.id) : null;
      const list = listId ? listById.get(listId) : null;

      removeTaskFromOtherLists(id, list?.kind ?? null, list?.key ?? null, touched);

      if (!list || list.kind === 'counts') continue;

      if (list.kind === 'books' || list.kind === 'services' || list.kind === 'projects') {
        const bucket = tasksByKind[list.kind];
        if (!Array.isArray(bucket[list.key])) continue;
        const task = toTask(raw, list.key, fields, list.kind);
        const current = [...bucket[list.key]];
        const idx = current.findIndex((t) => t.id === task.id);
        const existing = idx >= 0 ? current[idx] : null;

        const keep =
          list.kind === 'books'
            ? shouldKeepBookTask(task, list, listsData[list.key]?.statuses)
            : task.statusType.toLowerCase() !== 'closed';

        if (!keep) {
          if (idx >= 0) {
            current.splice(idx, 1);
            bucket[list.key] = current;
            touched.add(list.kind);
          }
          if (list.kind === 'books') {
            delete sinceData[task.id];
            sinceEmptyAt.delete(task.id);
          }
        } else {
          if (idx >= 0) current[idx] = task;
          else current.push(task);
          bucket[list.key] = current;
          touched.add(list.kind);

          if (list.kind === 'books') {
            if (existing && existing.status !== task.status) {
              delete sinceData[task.id];
              sinceEmptyAt.delete(task.id);
              needSince.push(task.id);
            } else if (!existing || needsSinceFetch(task.id, lookStartedAt)) {
              needSince.push(task.id);
            }
          }
        }
      } else if (list.kind === 'leave' || list.kind === 'home') {
        if (leavesByKind[list.kind] === null) continue;
        if (rawUpd != null) leaveUpdatedAt.set(id, rawUpd);
        const nextItems = toLeave(raw, {
          fields,
          home: list.kind === 'home',
          loggedHere: logged.has(id),
        });
        const filtered = leavesByKind[list.kind].filter((lv) => lv.id !== id);
        leavesByKind[list.kind] = [...filtered, ...nextItems];
        touched.add(list.kind);
      }
    }

    // Include all open books currently missing a `since` (subject to the 10-min empty cooldown).
    for (const arr of Object.values(tasksByKind.books)) {
      for (const t of arr) {
        if (needsSinceFetch(t.id, lookStartedAt)) needSince.push(t.id);
      }
    }

    // After a long gap this look does not reach back to the last reading, so only a full read makes the list new.
    const isUpToDate = (kind) => fullReadOk[kind] && status[kind].at >= since;

    const at = now();
    lastChangesAt = lookStartedAt;
    failures.changes = 0;
    nextDue.changes = at + INTERVALS.changes;

    for (const kind of LIST_KINDS) {
      if (kind !== 'books' && isUpToDate(kind)) {
        status[kind] = { at: lookStartedAt, state: 'ok', code: null };
      }
    }

    for (const kind of touched) {
      if (kind === 'books' || kind === 'services' || kind === 'projects') {
        await safeSave(kind, tasksByKind[kind], lookStartedAt);
      } else if (kind === 'leave' || kind === 'home') {
        await safeSave(kind, leavesByKind[kind], lookStartedAt);
      }
    }

    if (needSince.length > 0) {
      try {
        await fetchSinceForIds(myGen, needSince);
        if (!started || myGen !== gen) return;
        if (isUpToDate('books')) {
          status.books = { at: lookStartedAt, state: 'ok', code: null };
        }
      } catch (err) {
        if (err instanceof CancelledError || !started || myGen !== gen) return;
        const code = typeof err?.code === 'string' ? err.code : 'clickup_down';
        status.books = { at: status.books.at, state: 'failed', code };
      }
    } else if (isUpToDate('books')) {
      status.books = { at: lookStartedAt, state: 'ok', code: null };
    }

    emit();
  }

  function handleJobError(job, err) {
    if (err instanceof CancelledError) return;
    const code = typeof err?.code === 'string' ? err.code : 'clickup_down';
    const currentNow = now();

    if (Object.prototype.hasOwnProperty.call(fullReadOk, job)) {
      fullReadOk[job] = false;
    }

    if (Object.prototype.hasOwnProperty.call(status, job)) {
      status[job] = { at: status[job].at, state: 'failed', code };
    } else if (job === 'changes') {
      for (const kind of LIST_KINDS) {
        if (status[kind].at !== null && (fullReadOk[kind] || status[kind].state !== 'failed')) {
          status[kind] = { at: status[kind].at, state: 'failed', code };
        }
      }
    }

    if (job === 'store' && storeData != null && code !== 'signed_out' && code !== 'slow_down') {
      enableDependentSources(currentNow);
    }

    if (code === 'signed_out') {
      signedOut = true;
      clearTick();
      emit();
      return;
    }

    if (code === 'slow_down') {
      const secs = Number(err?.retryAfter);
      const waitMs = (Number.isFinite(secs) && secs > 0 ? secs : 60) * 1000;
      slowDownUntil = Math.max(slowDownUntil, currentNow + waitMs);
      nextDue[job] = slowDownUntil;
      emit();
      return;
    }

    if (code === 'key_refused' && job !== 'store') {
      keyRefused = true;
      emit();
      return;
    }

    if (code === 'clickup_down' || code === 'offline') {
      const count = (failures[job] || 0) + 1;
      failures[job] = count;
      const base = Math.min(INTERVALS[job], 60_000);
      const waitMs = Math.min(MAX_BACKOFF_MS, base * 2 ** (count - 1));
      nextDue[job] = currentNow + waitMs;
    } else {
      nextDue[job] = currentNow + INTERVALS[job];
    }

    emit();
  }

  function launchJob(job, myGen) {
    if (active.has(job)) return;
    active.set(job, myGen);
    const shownAtStart = shownEdits;
    const asksAtStart = storeAsks;
    const leaveAsksAtStart = leaveAsks;
    const runner = async () => {
      try {
        if (job === 'store') await runStore(myGen);
        else if (job === 'members') await runMembers(myGen);
        else if (job === 'timers') await runTimers(myGen);
        else if (job === 'today') await runToday(myGen);
        else if (job === 'older') await runOlder(myGen);
        else if (job === 'books') await runBooks(myGen);
        else if (job === 'services' || job === 'projects') await runTaskKind(myGen, job);
        else if (job === 'leave' || job === 'home') await runLeaveKind(myGen, job);
        else if (job === 'changes') await runChanges(myGen);
        // It read the hours of the people shown before.
        if (shownAtStart !== shownEdits && USER_JOBS.includes(job)) nextDue[job] = now();
        if (asksAtStart !== storeAsks && job === 'store') nextDue.store = now();
        // A full read of leave that began before the write brings the old leave back.
        if (leaveAsksAtStart !== leaveAsks && ['changes', 'leave', 'home'].includes(job)) nextDue.changes = now();
      } catch (err) {
        if (started && myGen === gen) handleJobError(job, err);
      } finally {
        if (active.get(job) === myGen) active.delete(job);
        if (started && myGen === gen) schedule();
      }
    };
    runner();
  }

  function eligibleJobs() {
    if (keyRefused) return ['store'];
    if (!storeBootstrapped) return ['store', 'members'];
    return [
      'store',
      'timers',
      'today',
      'changes',
      'older',
      'books',
      'services',
      'projects',
      'leave',
      'home',
      'members',
    ];
  }

  function schedule() {
    clearTick();
    if (!started || !canRead() || signedOut) return;

    const myGen = gen;
    const readsUntil = visible ? Infinity : awakeUntil; // no timer for later than this
    const t = now();
    rolloverDayIfNeeded(t);

    if (t < slowDownUntil) {
      if (slowDownUntil >= readsUntil) return;
      tickTimerId = setTimer(() => {
        tickTimerId = null;
        if (started && myGen === gen) schedule();
      }, slowDownUntil - t);
      return;
    }

    let earliest = Infinity;
    for (const job of eligibleJobs()) {
      if (active.has(job)) continue;
      const due = nextDue[job];
      if (due == null) continue;
      if (due <= t) {
        launchJob(job, myGen);
      } else if (due < earliest) {
        earliest = due;
      }
    }

    if (earliest < readsUntil && tickTimerId == null && started && canRead() && !signedOut) {
      tickTimerId = setTimer(() => {
        tickTimerId = null;
        if (started && myGen === gen) schedule();
      }, Math.max(0, earliest - now()));
    }
  }

  async function hydrateFromDevice(myGen) {
    if (hydrated) return;
    if (!device || typeof device.loadAll !== 'function') {
      hydrated = true;
      return;
    }
    let cached = null;
    try {
      cached = await device.loadAll();
    } catch {
      if (started && myGen === gen) hydrated = true;
      return;
    }
    if (!started || myGen !== gen) return;
    hydrated = true;
    if (!cached || typeof cached !== 'object') return;

    let restoredAny = false;
    if (cached.store?.data) {
      storeData = normalizeStorePayload(cached.store.data);
      status.store = { at: cached.store.at ?? null, state: 'loading', code: null };
      restoredAny = true;
    }
    if (Array.isArray(cached.members?.data)) {
      membersData = cached.members.data;
      status.members = { at: cached.members.at ?? null, state: 'loading', code: null };
      restoredAny = true;
    }
    const currentDay = cairoDay(now());
    if (cached.timers?.data && typeof cached.timers.data === 'object') {
      const cachedDay = cached.timers.at != null ? cairoDay(cached.timers.at) : null;
      if (cachedDay == null || cachedDay === currentDay) {
        runningData = cached.timers.data;
        status.timers = { at: cached.timers.at ?? null, state: 'loading', code: null };
        restoredAny = true;
      }
    }
    const keptOlder = keptHours(cached.older?.data);
    if (keptOlder) {
      olderEntries = keptOlder.entries;
      olderUsers = keptOlder.users;
      status.older = { at: cached.older.at ?? null, state: 'loading', code: null };
      restoredAny = true;
    }
    const keptToday = keptHours(cached.today?.data);
    if (keptToday) {
      const cachedDay = cached.today.at != null ? cairoDay(cached.today.at) : null;
      if (cachedDay != null && cachedDay !== currentDay) {
        if (olderEntries !== null) {
          olderEntries = mergeEntries(olderEntries, keptToday.entries);
          olderUsers = usersInBoth(olderUsers, keptToday.users);
          restoredAny = true;
        }
        todayEntries = null;
        todayEntriesDay = null;
        todayUsers = null;
      } else {
        todayEntries = keptToday.entries;
        todayUsers = keptToday.users;
        todayEntriesDay = cachedDay ?? currentDay;
        status.today = { at: cached.today.at ?? null, state: 'loading', code: null };
        restoredAny = true;
      }
    }
    for (const kind of TASK_KINDS) {
      if (cached[kind]?.data && typeof cached[kind].data === 'object') {
        tasksByKind[kind] = cached[kind].data;
        status[kind] = { at: cached[kind].at ?? null, state: 'loading', code: null };
        restoredAny = true;
      }
    }
    for (const kind of ['leave', 'home']) {
      if (Array.isArray(cached[kind]?.data)) {
        leavesByKind[kind] = cached[kind].data;
        status[kind] = { at: cached[kind].at ?? null, state: 'loading', code: null };
        restoredAny = true;
      }
    }
    if (cached.since?.data && typeof cached.since.data === 'object') {
      sinceData = cached.since.data;
    }
    if (cached.lists?.data && typeof cached.lists.data === 'object') {
      listsData = cached.lists.data;
    }

    if (restoredAny) emit();
  }

  function start() {
    if (started) return;
    started = true;
    gen += 1;
    const myGen = gen;
    visible = Boolean(isVisible());

    const t = now();
    if (nextDue.store == null) nextDue.store = t;
    if (nextDue.members == null) nextDue.members = t;

    (async () => {
      await hydrateFromDevice(myGen);
      if (!started || myGen !== gen) return;
      schedule();
    })();
  }

  function stop() {
    if (!started) return;
    started = false;
    awakeUntil = 0;
    gen += 1;
    clearTick();
    active.clear();
    drainQueue();
  }

  function visibility(nextVisible) {
    const v = Boolean(nextVisible);
    if (v === visible) return;
    visible = v;
    awakeUntil = 0;
    if (!visible) {
      clearTick();
      drainQueue();
      return;
    }
    if (!started || signedOut) return;
    const t = now();
    if (nextDue.store != null) nextDue.store = Math.min(nextDue.store, t);
    if (storeBootstrapped) {
      for (const fast of ['timers', 'today', 'changes']) {
        if (nextDue[fast] != null) nextDue[fast] = Math.min(nextDue[fast], t);
      }
    }
    schedule();
  }

  function wakeHere() {
    if (!started || signedOut || canRead()) return false;
    awakeUntil = now() + AWAKE_MS;
    schedule();
    return true;
  }

  function retry() {
    signedOut = false;
    keyRefused = false;
    slowDownUntil = 0;
    const t = now();
    for (const key of Object.keys(failures)) failures[key] = 0;

    if (nextDue.store != null) nextDue.store = t;
    if (nextDue.members != null && status.members.state === 'failed') nextDue.members = t;
    for (const name of SOURCE_NAMES) {
      if (status[name].state === 'failed') {
        status[name] = { at: status[name].at, state: 'loading', code: null };
        if (!Object.prototype.hasOwnProperty.call(fullReadOk, name) || !fullReadOk[name]) {
          nextDue[name] = t;
        }
      }
    }
    if (storeBootstrapped) {
      for (const fast of ['timers', 'today', 'changes']) {
        nextDue[fast] = t;
      }
    }
    emit();
    if (started && canRead()) schedule();
  }

  function snapshot() {
    return currentSnapshot;
  }

  function applySettingsHere(settings, version) {
    if (storeData === null) return;
    const shownBefore = monitoredUsers();
    settingsEdits += 1;
    storeData = { ...storeData, settings: withDefaults(settings), version };
    safeSave('store', storeData, status.store.at);
    emit();
    readNewlyShown(shownBefore);
  }

  function readStoreHere() {
    storeAsks += 1;
    nextDue.store = now();
    if (started && canRead()) schedule();
  }

  function readLeaveHere() {
    leaveAsks += 1;
    if (storeBootstrapped) nextDue.changes = now(); // before that, leave was not read at all yet
    readStoreHere();
  }

  const sources = {
    start() {
      current = sources;
      start();
    },
    stop,
    visibility,
    wake: wakeHere,
    retry,
    snapshot,
    applySettings: applySettingsHere,
    readStore: readStoreHere,
    readLeave: readLeaveHere,
  };
  return sources;
}
