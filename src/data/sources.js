import { cairoDay, addDays, weekStart } from '../rules/time.js';
import { withDefaults } from '../rules/settings.js';
import { openStatuses } from '../rules/stuck.js';
import { ApiError } from './api.js';
import { createClock, neverBack } from './clock.js';
import { createLive } from './live.js';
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

const LIVE_PARTS = ['timers', 'today']; // the lists follow the live answers too, once each was read in full
const LIST_KINDS = ['books', 'services', 'projects', 'leave', 'home'];
const TASK_KINDS = ['books', 'services', 'projects'];

// `changes` and `since` have no time of their own: they run when something calls for them.
const INTERVALS = {
  store: 60_000,
  changes: 60_000,
  since: 60_000,
  older: 3_600_000,
  books: 3_600_000,
  services: 3_600_000,
  projects: 3_600_000,
  leave: 3_600_000,
  home: 3_600_000,
  members: 3_600_000,
};

const OLD_MS = 30_000; // with an error, a part older than this is said to have failed
const STATUS_STEP_MS = 30_000; // how often the page hears of times that only got newer
const SAVE_STEP_MS = 60_000; // and the device
const LONGEST_LOAD_MS = 3000; // an iPhone's storage may never answer: then the page starts without the saved copy

/** How old a source on the page may be when all goes well. The live answers keep the timers, today and every list new. */
export const readEvery = (name) => ([...LIVE_PARTS, ...LIST_KINDS].includes(name) ? STATUS_STEP_MS : INTERVALS[name]);

const AWAKE_MS = 2 * 60_000;
const UNSURE_MS = 2 * 60_000; // a timer last confirmed before this may have stopped while nobody looked
const MAX_IN_FLIGHT = 4;
const MAX_BACKOFF_MS = 300_000;
const CHANGES_LOOKBACK_MS = 5 * 60_000;
const CHANGES_MAX_WINDOW_MS = 2 * 3_600_000;
const CHANGES_EVERY_MS = 60_000; // at most, when the server goes on losing changes
const READ_MARGIN_MS = 60_000; // a full read may miss what changed this long before it began
const OLDEST_COPY_MS = 5 * 60_000; // the server may answer a full read with a copy up to this old
const TOGETHER_MS = 30_000; // the pieces of one list that were read further apart may not fit together
const LATE_CHANGE_MS = 2 * 60_000; // ClickUp may list a change late
const OFF_MS = 1000; // clock.js leaves a difference up to this as it is, so the page may be this far ahead of the server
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

const isPlain = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);

/** Throws unless every part of a live answer has its shape. A part may be left out. */
function checkLive(answer) {
  const isMissing = (name) => answer[name] === undefined || answer[name] === null;
  const isGood =
    typeof answer?.version === 'string' &&
    ['timers', 'timersAt', 'error'].every((name) => isMissing(name) || isPlain(answer[name])) &&
    ['users', 'today', 'todayUsers', 'changes'].every((name) => isMissing(name) || Array.isArray(answer[name]));
  if (!isGood) throw new ApiError('clickup_down');
}

const same = (a, b) => a === b || JSON.stringify(a) === JSON.stringify(b);

const updatedAt = (raw) => toMs(raw?.date_updated);

/** Gives its last result again for as long as it is given the same parts, so that a screen sees what did not change. */
function kept(make) {
  let last = null;
  let result;
  return (...parts) => {
    if (last === null || parts.some((part, i) => part !== last[i])) {
      last = parts;
      result = make(...parts);
    }
    return result;
  };
}

const listOr = (value) => (Array.isArray(value) ? value : []);
const plainOr = (value) => (isPlain(value) ? value : {});

/** Every field that the page reads is there, with an empty value of its type when the store has none. */
function normalizeStorePayload(raw) {
  if (!isPlain(raw)) return null;
  const config = plainOr(raw.config);
  return {
    ...raw,
    settings: withDefaults(raw.settings),
    version: Number.isFinite(raw.version) ? raw.version : 0,
    config: {
      ...config,
      team: config.team ?? null,
      owner: config.owner ?? null,
      people: listOr(config.people),
      fields: plainOr(config.fields),
      lists: listOr(config.lists),
    },
    actions: listOr(raw.actions),
    counts: listOr(raw.counts),
    jobs: listOr(raw.jobs),
    dismissed: listOr(raw.dismissed),
    skips: listOr(raw.skips),
    trials: listOr(raw.trials),
    writes: listOr(raw.writes),
    loggedLeaveIds: listOr(raw.loggedLeaveIds),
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

/** Reads the earlier hours again at once. False when that is not possible now, or a read is on its way or waits after a failure. */
export function readOlder() {
  return current?.readOlder() ?? false;
}

/** Reads what is due for 2 minutes although the tab is hidden. True when that begins now. */
export function wake() {
  return current?.wake() ?? false;
}

export function createSources({
  api,
  device,
  now: deviceNow = () => Date.now(),
  pageNow = neverBack(deviceNow), // for the waits, and for what came before what
  clock = createClock(deviceNow), // the server's, for all that is compared with times from there
  setTimer = (fn, ms) => globalThis.setTimeout(fn, ms),
  clearTimer = (id) => globalThis.clearTimeout(id),
  onChange = () => {},
  isVisible = () => (typeof document === 'undefined' ? true : document.visibilityState !== 'hidden'),
}) {
  const now = pageNow;
  let started = false;
  let openedAt = null; // when this page first started, by `now`
  let visible = Boolean(isVisible());
  let hiddenAt = null;
  let awakeUntil = 0; // until when a hidden tab reads, see wake
  let gen = 0;
  let hydrated = false;
  let storeBootstrapped = false;

  let signedOut = false;
  let keyRefused = false;
  let slowDownUntil = 0;
  let tickTimerId = null;
  let loadTimerId = null;

  // Normalized in-memory state (null = never loaded). Never changed in place: the snapshot sees what is new by identity.
  let storeData = null;
  let settingsEdits = 0; // counts applySettings, to know a store answer asked for before it
  let shownEdits = 0; // counts the times someone was newly shown
  let storeAsks = 0; // counts readStore, to know a store answer asked for before it
  let leaveAsks = 0; // counts readLeave, to know a look asked for before it
  let membersData = null;
  let runningData = null;
  let hasHeard = false; // whether an answer has set the clock
  let pageDay = null; // today, as this page last saw it
  let todayEntries = null;
  let todayEntriesDay = null;
  let todayUsers = null; // for whom todayEntries were read; null = not known
  let olderEntries = null;
  let olderUsers = null;
  let tasksByKind = { books: {}, services: {}, projects: {} };
  let leavesByKind = { leave: null, home: null };
  const leaveUpdatedAt = new Map();
  let leaveFrom = null; // when the read began that the leave on the page is as new as, by `now`; null = nothing from after this page started
  let sinceData = {};
  const sinceEmptyAt = new Map();
  let sinceError = null; // why the last read of the time in status failed
  let listsData = {};

  // Live
  let liveError = null; // {code, isAtOnce} of the last answer or question, null when it was good
  let confirmedAt = null; // when the last live answer came, by the device's clock
  let judgeTimerId = null;

  // Changed tasks
  const received = new Map(); // task ID → {raw, at}: those that came lately, `at` by the device's clock
  let knownTo = null; // every change up to this moment, in the server's time, has reached the page
  let lookedAt = null; // when the page last looked for changes itself, by the device's clock
  let heardFrom = 0; // `changesFrom` of the last answer
  let coveredFrom = null; // every change from here up to `knownTo` has reached the page; null = no answer yet
  const readFrom = {}; // list kind → when its last good full read began, in the server's time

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
  // job → {gen, from, at}: when it began, by the device's clock and in the server's time. A copy makes that earlier.
  const active = new Map();
  const savedAt = {};

  // Concurrency pool (never more than MAX_IN_FLIGHT requests in flight)
  let inFlight = 0;
  const waitQueue = [];

  const entriesOf = kept((older, today) => (older !== null && today !== null ? mergeEntries(older, today) : null));
  const hoursForOf = kept(usersInBoth);
  const tasksOf = kept(({ books, services, projects }) => ({ ...books, ...services, ...projects }));
  const leavesOf = kept(({ leave, home }) => (leave !== null ? [...leave, ...(home || [])] : null));
  const dataOf = kept((members, running, entries, hoursFor, tasks, leaves, since, store, lists) => ({
    members, running, entries, hoursFor, tasks, leaves, since, store, lists,
  }));

  function buildSnapshot() {
    const statusCopy = {};
    for (const name of SOURCE_NAMES) {
      statusCopy[name] = { ...status[name] };
    }
    statusCopy.leave.from = leaveFrom;
    return {
      data: dataOf(
        membersData,
        runningData,
        entriesOf(olderEntries, todayEntries),
        hoursForOf(olderUsers, todayUsers),
        tasksOf(tasksByKind),
        leavesOf(leavesByKind),
        sinceData,
        storeData,
        listsData,
      ),
      status: statusCopy,
      signedOut,
    };
  }

  let currentSnapshot = buildSnapshot();
  let emittedAt = null;

  /** Wakes the page when something is new. Times that only got newer wait for their turn. */
  function emit() {
    const next = buildSnapshot();
    const isOther = (key) => SOURCE_NAMES.some((name) => next.status[name][key] !== currentSnapshot.status[name][key]);
    const isNews =
      next.data !== currentSnapshot.data || next.signedOut !== currentSnapshot.signedOut || isOther('state') || isOther('code') ||
      (next.status.leave.from !== null && currentSnapshot.status.leave.from === null); // leave can be written now
    // After a long time without reading, or a corrected clock, the page hears of it at once: a rule may be waiting.
    const wasFarOff = SOURCE_NAMES.some((name) => Math.abs(next.status[name].at - currentSnapshot.status[name].at) > UNSURE_MS);
    const isTooSoon = emittedAt !== null && Math.abs(now() - emittedAt) < STATUS_STEP_MS && !wasFarOff;
    if (!isNews && (!isOther('at') || isTooSoon)) return;
    emittedAt = now();
    currentSnapshot = next;
    onChange(currentSnapshot);
  }

  function clearTick() {
    if (tickTimerId != null) {
      clearTimer(tickTimerId);
      tickTimerId = null;
    }
  }

  /** Not before the saved copy is on the page: it would take the place of what was read. */
  const canRead = () => hydrated && (visible || now() < awakeUntil);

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

  /** Never awaited: a storage may never answer, and what was read must not wait for it. */
  async function safeSave(name, data, at) {
    if (!device || typeof device.saveSource !== 'function') return;
    try {
      await device.saveSource(name, data, at);
    } catch {
      // Storage errors must never break live reads.
    }
  }

  /** For a part that comes every few seconds: its content when that changed, a newer time alone once a minute. */
  function saveLive(name, data, isChanged) {
    if (!isChanged && savedAt[name] != null && Math.abs(now() - savedAt[name]) < SAVE_STEP_MS) return;
    savedAt[name] = now();
    safeSave(name, data, status[name].at);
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
    nextDue.older = now();
    if (!started || !canRead()) return;
    live.askNow({ isForced: true });
    schedule();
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
      const leaves = leavesByKind[kind];
      if (!Array.isArray(leaves) || leaves.every((lv) => lv.loggedHere === logged.has(lv.id))) continue;
      leavesByKind = { ...leavesByKind, [kind]: leaves.map((lv) => ({ ...lv, loggedHere: logged.has(lv.id) })) };
    }
  }

  /** Sets the clock. What was noted before the first answer came from the device's clock, so it moves along. */
  function hear(serverNow, askedAt) {
    const before = clock.now();
    clock.hear(serverNow, askedAt);
    if (!Number.isFinite(serverNow)) return;
    const shift = hasHeard ? 0 : clock.now() - before;
    hasHeard = true;
    // Later on, what was noted while the device's clock was ahead comes down to now.
    const moved = (at, by = shift) => Math.min(at + by, clock.now());
    if (knownTo !== null) knownTo = knownTo >= heardFrom ? Math.max(moved(knownTo), heardFrom) : moved(knownTo); // a closed gap stays closed
    if (coveredFrom !== null) coveredFrom += shift;
    for (const kind of Object.keys(readFrom)) readFrom[kind] = moved(readFrom[kind]);
    for (const job of active.values()) job.at = moved(job.at);
    for (const name of SOURCE_NAMES) {
      const { at, state } = status[name];
      if (at !== null) status[name] = { ...status[name], at: moved(at, state === 'ok' ? shift : 0) }; // else it is a kept one
    }
  }

  /** At midnight in Cairo yesterday's entries join the older ones. True when the day changed. */
  function rollover() {
    const day = cairoDay(clock.now());
    if (day === pageDay) return false;
    const isFirst = pageDay === null;
    pageDay = day;
    if (todayEntries !== null && todayEntriesDay !== day) {
      if (olderEntries !== null) {
        olderEntries = mergeEntries(olderEntries, todayEntries);
        olderUsers = usersInBoth(olderUsers, todayUsers);
      }
      todayEntries = null;
      todayEntriesDay = null;
      todayUsers = null;
      live.forget();
    }
    if (storeBootstrapped && !isFirst) nextDue.older = now();
    return !isFirst;
  }

  /** One piece of a job. `times` gets when the server asked ClickUp for it, by `now`. */
  function readPiece(myGen, times, source, params) {
    return runRequest(myGen, true, () => {
      const i = times.push(now()) - 1;
      return api.read(source, params, { onAge: (age) => { times[i] -= age; } });
    });
  }

  /** The job counts as begun when its oldest piece was read. */
  function beganWith(job, times) {
    const earlier = Math.max(0, job.from - Math.min(...times));
    job.from -= earlier;
    job.at -= earlier;
  }

  /** One list: what `read(ask)` gives. Pieces that are too far apart are read again from the start, once. */
  async function readTogether(myGen, job, read) {
    for (let isAgain = false; ; isAgain = true) {
      const times = [];
      const result = await read((source, params) => readPiece(myGen, times, source, params));
      if (!isAgain && Math.max(...times) - Math.min(...times) > TOGETHER_MS) continue;
      beganWith(job, times);
      return result;
    }
  }

  async function fetchListStatuses(ask, listKey) {
    const rawList = await ask('list', { key: listKey });
    if (!rawList || typeof rawList !== 'object' || !Array.isArray(rawList.statuses)) {
      throw new ApiError('clickup_down');
    }
    return rawList.statuses.map((s) => ({
      status: typeof s?.status === 'string' ? s.status : '',
      color: typeof s?.color === 'string' ? s.color : '',
      type: typeof s?.type === 'string' ? s.type : '',
    }));
  }

  /** The statuses of each list as they are kept: {statuses, at}. */
  const withTime = (statusesByKey, at) =>
    Object.fromEntries(Object.entries(statusesByKey).map(([key, statuses]) => [key, { statuses, at }]));

  async function fetchPaged(fetchPage) {
    const collected = [];
    for (let page = 0; page < MAX_PAGES; page += 1) {
      const res = await fetchPage(page);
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

  // The time in status of the open books

  const openBooks = () => Object.values(tasksByKind.books).flat();
  const bookStatuses = () => new Map(openBooks().map((task) => [task.id, task.status]));

  /** Forgets the times of books that left, or whose status is no longer the one in `before`. */
  function settleSince(before) {
    const statuses = bookStatuses();
    const isOver = (id) => !statuses.has(id) || (before.has(id) && before.get(id) !== statuses.get(id));
    const old = Object.keys(sinceData).filter(isOver);
    if (old.length > 0) {
      sinceData = { ...sinceData };
      for (const id of old) delete sinceData[id];
    }
    for (const id of [...sinceEmptyAt.keys()]) if (isOver(id)) sinceEmptyAt.delete(id);
  }

  function booksWithoutSince() {
    const isDue = (id) => !sinceEmptyAt.has(id) || now() - sinceEmptyAt.get(id) >= SINCE_EMPTY_RETRY_MS;
    return openBooks().map(({ id }) => id).filter((id) => id && sinceData[id] == null && isDue(id));
  }

  /** Reads the times that are missing, unless that failed less than a minute ago or a read of the books will do it. */
  function wantSince() {
    if (nextDue.since != null || active.has('since') || active.has('books')) return;
    if (booksWithoutSince().length > 0) nextDue.since = now();
  }

  async function fetchSinceForIds(myGen, ids) {
    const unique = [...new Set(ids)];
    let changed = false;
    try {
      for (let i = 0; i < unique.length; i += SINCE_BATCH_SIZE) {
        const batch = unique.slice(i, i + SINCE_BATCH_SIZE);
        let asked;
        const res = await runRequest(myGen, true, () => {
          asked = bookStatuses();
          return api.read('since', { ids: batch.join(',') });
        });
        if (!started || myGen !== gen) return;
        if (!res || typeof res !== 'object' || Array.isArray(res)) {
          throw new ApiError('clickup_down');
        }
        const statuses = bookStatuses();
        const next = { ...sinceData };
        for (const id of batch) {
          if (statuses.get(id) !== asked.get(id)) continue; // the answer is about the status it had
          const ms = toMs(res[id]?.current_status?.total_time?.since);
          if (ms != null) {
            next[id] = ms;
            sinceEmptyAt.delete(id);
            changed = true;
          } else {
            sinceEmptyAt.set(id, now());
            if (next[id] !== null) changed = true;
            next[id] = null; // asked, and there is none: not the same as not known
          }
        }
        if (changed) sinceData = next;
      }
      sinceError = null;
      nextDue.since = null;
    } finally {
      if (changed) {
        safeSave('since', sinceData, clock.now());
      }
    }
  }

  function sinceFailed(code) {
    sinceError = code;
    nextDue.since = now() + INTERVALS.since;
    status.books = { at: status.books.at, state: 'failed', code };
  }

  async function runSince(myGen) {
    await fetchSinceForIds(myGen, booksWithoutSince());
    if (!started || myGen !== gen) return;
    if (fullReadOk.books) status.books = { at: status.books.at, state: 'ok', code: null };
    emit();
  }

  function enableDependentSources(t) {
    if (storeBootstrapped) return;
    storeBootstrapped = true;
    for (const job of ['older', ...LIST_KINDS]) {
      if (nextDue[job] == null) nextDue[job] = t;
    }
    knownTo = clock.now() - OFF_MS; // every full read begins after this, or takes it back: see settleFullRead
  }

  const withoutNow = ({ now: _now, ...rest }) => rest;

  async function runStore(myGen) {
    let editsBefore;
    let askedAt;
    const raw = await runRequest(myGen, false, () => {
      editsBefore = settingsEdits;
      askedAt = deviceNow();
      return api.store();
    });
    if (!started || myGen !== gen) return;
    hear(raw?.now, askedAt);
    rollover();
    const at = clock.now();
    const shownBefore = monitoredUsers();
    const { settings, version } = storeData ?? {};
    let next = normalizeStorePayload(raw);
    if (next && editsBefore !== settingsEdits) next = { ...next, settings, version };
    if (!next || !storeData || !same(withoutNow(next), withoutNow(storeData))) storeData = next;
    refreshLoggedHereFlags();
    status.store = { at, state: 'ok', code: null };
    failures.store = 0;
    nextDue.store = now() + INTERVALS.store;
    readNewlyShown(shownBefore);
    enableDependentSources(now());
    safeSave('store', storeData, at);
    emit();
  }

  async function runMembers(myGen) {
    const job = active.get('members');
    const times = [];
    const raw = await readPiece(myGen, times, 'members');
    if (!started || myGen !== gen) return;
    beganWith(job, times);
    const parsed = extractMembers(raw, storeData?.config?.team);
    const { from, at } = job;
    const shownBefore = monitoredUsers();
    membersData = parsed;
    status.members = { at, state: 'ok', code: null };
    failures.members = 0;
    nextDue.members = from + INTERVALS.members;
    readNewlyShown(shownBefore);
    safeSave('members', membersData, at);
    emit();
  }

  async function runOlder(myGen) {
    const job = active.get('older');
    const users = monitoredUsers();
    const today = cairoDay(clock.now());
    let entries = [];
    if (users.length > 0) {
      const from = addDays(weekStart(today), -7);
      const to = addDays(today, -1);
      const times = [];
      const raw = await readPiece(myGen, times, 'entries', { from, to, users: users.join(',') });
      if (!started || myGen !== gen) return;
      beganWith(job, times);
      if (!raw || typeof raw !== 'object' || !Array.isArray(raw.data)) {
        throw new ApiError('clickup_down');
      }
      entries = raw.data
        .filter((item) => item && !(toMs(item.duration) != null && toMs(item.duration) < 0))
        .map((item) => toEntry(item))
        .filter((e) => e && e.end != null);
    }
    rollover();
    if (today !== pageDay) {
      nextDue.older = now(); // the day that has just ended is not in it
      emit();
      return;
    }
    const { at } = job;
    olderEntries = entries;
    olderUsers = users;
    status.older = { at, state: 'ok', code: null };
    failures.older = 0;
    nextDue.older = job.from + INTERVALS.older;
    safeSave('older', { entries, users }, at);
    emit();
  }

  /** What was read before this page started may miss what an earlier page wrote, so it does not count. */
  function leaveReadFrom(from) {
    if (leaveFrom !== null || from >= openedAt) leaveFrom = Math.max(leaveFrom ?? from, from);
  }

  /** What a full read of `kind` missed: it may have begun before a change that is on the page already. */
  function settleFullRead(kind) {
    const { from, at } = active.get(kind);
    readFrom[kind] = at;
    // A copy from before all that has come: the next live answer reaches back to it, or the page looks itself.
    if (knownTo !== null && (coveredFrom === null || at < coveredFrom)) knownTo = Math.min(knownTo, at);
    const items = leavesByKind[kind] ?? Object.values(tasksByKind[kind] ?? {}).flat();
    const brought = new Set(items.map(({ id }) => id));
    // One that came before the read began, and that the read brought as well, is no newer than the read.
    const isIn = ({ raw, at: cameAt }) =>
      cameAt < from && brought.has(String(raw.id)) && findExistingUpdatedAt(String(raw.id), [kind]) === updatedAt(raw);
    const late = [...received.values()].filter((one) => one.at >= from - READ_MARGIN_MS && !isIn(one));
    applyChanges(late.map(({ raw }) => raw), [kind]);
  }

  async function runBooks(myGen) {
    const job = active.get('books');
    const lists = listsOfKind('books');
    const fields = storeData?.config?.fields || {};
    const nextBooks = {};
    const nextStatuses = {};

    for (const list of lists) {
      const { statuses, rawTasks } = await readTogether(myGen, job, async (ask) => {
        const found = await fetchListStatuses(ask, list.key);
        const openNames = openStatuses(found, list.waiting);
        const isAnyOpen = found.length === 0 || openNames.length > 0;
        const status = openNames.length > 0 ? { status: openNames } : {};
        const pages = isAnyOpen ? await fetchPaged((page) => ask('tasks', { key: list.key, page, ...status })) : [];
        return { statuses: found, rawTasks: pages };
      });
      if (!started || myGen !== gen) return;
      nextStatuses[list.key] = statuses;
      nextBooks[list.key] = dedupeByLatestUpdate(rawTasks) // one may have moved to the next page meanwhile
        .map((raw) => toTask(raw, list.key, fields, 'books'))
        .filter((t) => shouldKeepBookTask(t, list, statuses));
    }

    const before = bookStatuses();
    const { from, at } = job;
    tasksByKind = { ...tasksByKind, books: nextBooks };
    listsData = { ...listsData, ...withTime(nextStatuses, at) };
    settleFullRead('books');
    settleSince(before);
    nextDue.books = from + INTERVALS.books;
    safeSave('books', tasksByKind.books, at);
    safeSave('lists', listsData, at);

    let code = null;
    try {
      await fetchSinceForIds(myGen, booksWithoutSince());
    } catch (err) {
      if (err instanceof CancelledError) nextDue.since = now(); // hidden, or told to wait: the books are good
      else code = typeof err?.code === 'string' ? err.code : 'clickup_down';
    }
    if (!started || myGen !== gen) return;

    fullReadOk.books = true;
    failures.books = 0;
    status.books = { at, state: 'ok', code: null };
    if (code !== null) sinceFailed(code);
    emit();
  }

  async function runTaskKind(myGen, kind) {
    const job = active.get(kind);
    const lists = listsOfKind(kind);
    const fields = storeData?.config?.fields || {};
    const nextMap = {};
    const nextStatuses = {};

    for (const list of lists) {
      const { statuses, rawTasks } = await readTogether(myGen, job, async (ask) => ({
        statuses: await fetchListStatuses(ask, list.key),
        rawTasks: await fetchPaged((page) => ask('tasks', { key: list.key, page })),
      }));
      if (!started || myGen !== gen) return;
      nextStatuses[list.key] = statuses;
      nextMap[list.key] = dedupeByLatestUpdate(rawTasks)
        .map((raw) => toTask(raw, list.key, fields, kind))
        .filter((t) => t.statusType.toLowerCase() !== 'closed');
    }

    const { from, at } = job;
    tasksByKind = { ...tasksByKind, [kind]: nextMap };
    listsData = { ...listsData, ...withTime(nextStatuses, at) };
    settleFullRead(kind);
    fullReadOk[kind] = true;
    status[kind] = { at, state: 'ok', code: null };
    failures[kind] = 0;
    nextDue[kind] = from + INTERVALS[kind];
    safeSave(kind, tasksByKind[kind], at);
    safeSave('lists', listsData, at);
    emit();
  }

  async function runLeaveKind(myGen, kind) {
    const job = active.get(kind);
    const lists = listsOfKind(kind);
    const fields = storeData?.config?.fields || {};
    const collected = [];
    const updatedMap = new Map();

    for (const list of lists) {
      const rawTasks = await readTogether(myGen, job, (ask) => fetchPaged((page) => ask('tasks', { key: list.key, page })));
      if (!started || myGen !== gen) return;
      for (const raw of dedupeByLatestUpdate(rawTasks)) {
        const id = raw?.id != null ? String(raw.id) : '';
        const upd = updatedAt(raw);
        if (id && upd != null) updatedMap.set(id, upd);
        collected.push(
          ...toLeave(raw, {
            fields,
            home: kind === 'home',
            loggedHere: loggedLeaveSet().has(id),
          }),
        );
      }
    }

    const { from, at } = job;
    leavesByKind = { ...leavesByKind, [kind]: collected };
    for (const [id, upd] of updatedMap) leaveUpdatedAt.set(id, upd);
    settleFullRead(kind);
    if (kind === 'leave') leaveReadFrom(from);
    fullReadOk[kind] = true;
    status[kind] = { at, state: 'ok', code: null };
    failures[kind] = 0;
    nextDue[kind] = from + INTERVALS[kind];
    safeSave(kind, leavesByKind[kind], at);
    emit();
  }

  // Changed tasks. Each comes once in a live answer, so those that came lately are kept for a full read that began before, or that gets a copy.

  /** Keeps the tasks and gives those that are new. One that no list could take yet waits here for the full read. */
  function receive(rawTasks) {
    const fresh = [];
    for (const raw of dedupeByLatestUpdate(rawTasks)) {
      const id = String(raw.id);
      const before = received.get(id);
      const isOld = before && ((updatedAt(raw) ?? -Infinity) < (updatedAt(before.raw) ?? -Infinity) || same(raw, before.raw));
      if (isOld) continue; // a full read may have brought something newer since
      received.set(id, { raw, at: now() });
      fresh.push(raw);
    }
    const began = [...active].filter(([job]) => job === 'changes' || LIST_KINDS.includes(job)).map(([, { from }]) => from);
    const oldest = Math.min(now(), ...began) - OLDEST_COPY_MS - READ_MARGIN_MS;
    for (const [id, { at }] of received) if (at < oldest) received.delete(id);
    return fresh;
  }

  function findExistingUpdatedAt(id, kinds = LIST_KINDS) {
    let best = null;
    for (const kind of TASK_KINDS.filter((one) => kinds.includes(one))) {
      for (const arr of Object.values(tasksByKind[kind])) {
        const found = arr.find((t) => t.id === id);
        if (found && found.updatedAt != null && (best == null || found.updatedAt > best)) {
          best = found.updatedAt;
        }
      }
    }
    const isLeave = kinds.some((kind) => leavesByKind[kind]?.some((lv) => lv.id === id));
    const lvUpd = isLeave || kinds === LIST_KINDS ? leaveUpdatedAt.get(id) : null;
    if (lvUpd != null && (best == null || lvUpd > best)) best = lvUpd;
    return best;
  }

  function setTasks(kind, key, tasks) {
    tasksByKind = { ...tasksByKind, [kind]: { ...tasksByKind[kind], [key]: tasks } };
  }

  function removeFromOtherLists(id, target, kinds, touched) {
    for (const kind of TASK_KINDS.filter((one) => kinds.includes(one))) {
      for (const [key, tasks] of Object.entries(tasksByKind[kind])) {
        if ((kind === target?.kind && key === target.key) || !tasks.some((t) => t.id === id)) continue;
        setTasks(kind, key, tasks.filter((t) => t.id !== id));
        touched.add(kind);
      }
    }
    for (const kind of ['leave', 'home'].filter((one) => kinds.includes(one) && one !== target?.kind)) {
      if (!leavesByKind[kind]?.some((lv) => lv.id === id)) continue;
      leavesByKind = { ...leavesByKind, [kind]: leavesByKind[kind].filter((lv) => lv.id !== id) };
      touched.add(kind);
    }
  }

  /** A full read that began well after the change would have the task, so it has left the list since. */
  const hasLeftSince = (raw, kind) =>
    readFrom[kind] != null && updatedAt(raw) !== null && updatedAt(raw) < readFrom[kind] - LATE_CHANGE_MS;

  /** Puts changed tasks where they belong now, in the lists of `kinds` only. Gives the kinds whose content changed. */
  function applyChanges(rawTasks, kinds = LIST_KINDS) {
    const lists = Array.isArray(storeData?.config?.lists) ? storeData.config.lists : [];
    const listById = new Map(lists.map((l) => [String(l.id), l]));
    const fields = storeData?.config?.fields || {};
    const logged = loggedLeaveSet();
    const touched = new Set();
    if (lists.length === 0) return touched; // the store has not named the lists yet

    for (const raw of rawTasks) {
      const id = String(raw.id);
      const existingUpd = findExistingUpdatedAt(id);
      if (existingUpd != null && (updatedAt(raw) ?? -Infinity) < existingUpd) continue;

      const list = listById.get(String(raw.list?.id)) ?? null;
      removeFromOtherLists(id, list, kinds, touched);
      if (!list || !kinds.includes(list.kind)) continue; // also of the kind `counts`

      if (TASK_KINDS.includes(list.kind)) {
        const tasks = tasksByKind[list.kind][list.key];
        if (!Array.isArray(tasks)) continue;
        const task = toTask(raw, list.key, fields, list.kind);
        const existing = tasks.find((t) => t.id === id);
        const keep =
          list.kind === 'books'
            ? shouldKeepBookTask(task, list, listsData[list.key]?.statuses)
            : task.statusType.toLowerCase() !== 'closed';
        if (existing ? keep && same(existing, task) : !keep || hasLeftSince(raw, list.kind)) continue;
        if (!keep) setTasks(list.kind, list.key, tasks.filter((t) => t.id !== id));
        else setTasks(list.kind, list.key, existing ? tasks.map((t) => (t.id === id ? task : t)) : [...tasks, task]);
        touched.add(list.kind);
      } else {
        const leaves = leavesByKind[list.kind];
        if (leaves === null) continue;
        const items = toLeave(raw, { fields, home: list.kind === 'home', loggedHere: logged.has(id) });
        const existing = leaves.filter((lv) => lv.id === id);
        if (same(existing, items) || (existing.length === 0 && hasLeftSince(raw, list.kind))) continue;
        if (updatedAt(raw) != null) leaveUpdatedAt.set(id, updatedAt(raw));
        leavesByKind = { ...leavesByKind, [list.kind]: [...leaves.filter((lv) => lv.id !== id), ...items] };
        touched.add(list.kind);
      }
    }
    return touched;
  }

  /** Changes that have just come, from either route. Gives the kinds whose content changed. */
  function takeChanges(rawTasks) {
    if (rawTasks.length === 0) return new Set();
    const before = bookStatuses();
    const touched = applyChanges(receive(rawTasks));
    if (touched.has('books')) settleSince(before);
    return touched;
  }

  /**
   * The lists that were read in full are as new as `at`, when the changes that came reach back to what each had.
   * After a longer gap only a full read makes a list new. `from` is when the look for them began, by `now`.
   */
  function moveLists(at, reachesTo, from) {
    for (const kind of LIST_KINDS) {
      if (!fullReadOk[kind]) continue;
      const own = status[kind].at;
      status[kind] = { at: own >= reachesTo ? Math.max(own, at) : own, state: 'ok', code: null };
      if (kind === 'leave' && own >= reachesTo) leaveReadFrom(from);
      if (kind === 'books' && sinceError !== null) status.books = { ...status.books, state: 'failed', code: sinceError };
    }
  }

  function saveLists(touched) {
    for (const kind of touched) safeSave(kind, tasksByKind[kind] ?? leavesByKind[kind], status[kind].at);
  }

  /** The page's own look for what changed: after a gap in the live answers, and after a leave was written. */
  async function runChanges(myGen) {
    const lookAt = clock.now();
    lookedAt = now();
    const from = lookedAt; // a retry clears the other
    const gapTo = heardFrom; // the server said so before this look, whatever the clocks say
    const knownBefore = knownTo;
    const since = Math.max(lookAt - CHANGES_MAX_WINDOW_MS, (knownTo ?? lookAt) - CHANGES_LOOKBACK_MS);
    const rawTasks = await fetchPaged((page) => runRequest(myGen, true, () => api.read('changes', { since, page })));
    if (!started || myGen !== gen) return;

    const touched = takeChanges(rawTasks);
    const isJoined = coveredFrom !== null && knownTo !== null && knownTo >= since; // no gap between what was known and this look
    // A copy that came meanwhile may be from before `since`: what lies between is looked for at once.
    const hasHole = knownTo < knownBefore && knownTo < since;
    if (!hasHole) {
      coveredFrom = isJoined ? Math.min(coveredFrom, since) : since;
      knownTo = Math.max(knownTo ?? 0, lookAt - OFF_MS, gapTo);
    }
    failures.changes = 0;
    nextDue.changes = hasHole ? now() : null;
    moveLists(lookAt, since, from);
    wantSince();
    emit();
    saveLists(touched);
  }

  // The live answers

  const isOld = (at) => at === null || Math.abs(clock.now() - at) > OLD_MS;

  /** One question that got lost, or one part that ClickUp did not give, says nothing while what is shown is new. */
  const isPatient = () => ['offline', 'clickup_down', 'slow_down'].includes(liveError.code) || !liveError.isAtOnce;

  /** With an error, the parts that the live answers keep new are failed once they are old. */
  function judge() {
    clearJudge();
    if (liveError === null) return;
    const lists = LIST_KINDS.filter((kind) => status[kind].at !== null && (fullReadOk[kind] || !isPatient()));
    const names = [...LIVE_PARTS, ...lists];
    for (const name of names) {
      if (!isPatient() || isOld(status[name].at)) {
        status[name] = { at: status[name].at, state: 'failed', code: liveError.code };
      }
    }
    // Those that are still new get old before the next answer may come.
    const ages = names.filter((name) => status[name].state !== 'failed').map((name) => clock.now() - status[name].at);
    if (ages.length === 0 || !started || !visible) return;
    judgeTimerId = setTimer(() => {
      judgeTimerId = null;
      judge();
      emit();
    }, OLD_MS + 1 - Math.max(...ages));
  }

  function clearJudge() {
    if (judgeTimerId !== null) clearTimer(judgeTimerId);
    judgeTimerId = null;
  }

  /** Puts all parts of an answer on the page together. A part that is left out did not change. */
  function applyLive(answer, { askedAt, from }) {
    checkLive(answer);
    hear(answer.now, askedAt);
    rollover();
    confirmedAt = deviceNow();
    const { error } = answer;
    const timersAt = answer.timersAt ?? {};
    const notAhead = (at) => Math.min(at, clock.now()); // the two clocks differ by up to a second
    const setPart = (name, at, isLoaded) => {
      status[name] = { at: at ?? status[name].at, state: isLoaded ? 'ok' : 'loading', code: null };
    };

    const hasNewTimers = Boolean(answer.timers) && !same(answer.timers, runningData);
    if (hasNewTimers) runningData = answer.timers;
    if (Object.keys(timersAt).some((user) => !Object.hasOwn(runningData ?? {}, user))) live.forget();
    const shown = storeData === null ? (answer.users ?? []) : monitoredUsers();
    // With nobody shown: when the server last could read who is.
    const times = shown.length > 0 ? shown.map((user) => timersAt[user]) : [answer.todayAt];
    // While someone shown has no time, the timers as a whole get no newer.
    const isRead = runningData !== null && times.every(Number.isFinite);
    setPart('timers', isRead ? notAhead(Math.min(...times)) : null, runningData !== null);

    let hasNewToday = false;
    if (answer.day === pageDay) {
      hasNewToday = Array.isArray(answer.today) && !(todayEntries !== null && same(answer.today, todayEntries));
      if (hasNewToday) todayEntries = answer.today;
      if (todayEntries === null) live.forget();
      else todayEntriesDay = pageDay;
      if (!same(answer.todayUsers ?? null, todayUsers)) {
        todayUsers = answer.todayUsers ?? null;
        hasNewToday = true;
      }
      setPart('today', notAhead(answer.todayAt), todayEntries !== null);
    } else {
      if (answer.day > pageDay) live.forget(); // it holds a day that this page will want in a moment
      setPart('today', null, false);
    }

    let touched = new Set();
    if (Number.isFinite(answer.changesAt)) {
      touched = takeChanges(answer.changes ?? []);
      heardFrom = answer.changesFrom ?? 0;
      if (knownTo === null || coveredFrom === null) coveredFrom = heardFrom;
      if (knownTo !== null && knownTo < answer.changesFrom) {
        if (nextDue.changes == null && !active.has('changes')) {
          nextDue.changes = lookedAt === null ? now() : Math.max(now(), lookedAt + CHANGES_EVERY_MS);
        }
      } else if (knownTo !== null) {
        knownTo = Math.max(knownTo, answer.changesAt);
        // The server may give a look from before the question. Its age is by one clock, so no other clock matters.
        const lookFrom = from - Math.max(0, answer.now - answer.changesAt);
        coveredFrom = Math.min(coveredFrom, heardFrom);
        moveLists(notAhead(answer.changesAt), coveredFrom, lookFrom);
      }
    }
    wantSince();

    keyRefused = error?.code === 'key_refused';
    if (error?.code === 'slow_down') slowDownUntil = Math.max(slowDownUntil, now() + (error.retryAfter > 0 ? error.retryAfter : 60) * 1000);
    liveError = error ? { code: error.code, isAtOnce: keyRefused } : null;
    judge();

    emit();
    if (runningData !== null) saveLive('timers', runningData, hasNewTimers);
    if (todayEntries !== null) saveLive('today', { entries: todayEntries, users: todayUsers }, hasNewToday);
    saveLists(touched);
    schedule();
  }

  function liveFailed(code) {
    if (code === 'signed_out') {
      signedOut = true;
      clearTick();
    }
    rollover();
    liveError = { code, isAtOnce: true };
    judge();
    emit();
  }

  const live = createLive({
    ask: (version) => api.live(version),
    now,
    setTimer,
    clearTimer,
    readsUntil: () => {
      if (!started || signedOut || !hydrated) return 0;
      return visible ? Infinity : awakeUntil;
    },
    onAsk: () => {
      if (rollover()) {
        emit();
        schedule();
      }
      return { askedAt: deviceNow(), from: now() };
    },
    onAnswer: applyLive,
    onError: liveFailed,
  });

  /** A running timer that no answer confirmed may have stopped: that person is not known until the next answer. */
  function dropRunning() {
    const known = Object.entries(runningData ?? {}).filter(([, entry]) => entry === null);
    if (runningData === null || known.length === Object.keys(runningData).length) return;
    runningData = Object.fromEntries(known);
    live.forget();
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
    } else if (job === 'since') {
      sinceFailed(code);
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

    if (code === 'key_refused' && job !== 'store') keyRefused = true; // until a live answer is good again

    if (['clickup_down', 'offline', 'key_refused'].includes(code)) {
      const count = (failures[job] || 0) + 1;
      failures[job] = count;
      const base = Math.min(INTERVALS[job], 60_000);
      const waitMs = job === 'since' ? INTERVALS.since : Math.min(MAX_BACKOFF_MS, base * 2 ** (count - 1));
      nextDue[job] = currentNow + waitMs;
    } else {
      nextDue[job] = currentNow + INTERVALS[job];
    }

    emit();
  }

  function launchJob(job, myGen) {
    if (active.has(job)) return;
    active.set(job, { gen: myGen, from: now(), at: clock.now() });
    const shownAtStart = shownEdits;
    const asksAtStart = storeAsks;
    const leaveAsksAtStart = leaveAsks;
    const runner = async () => {
      try {
        if (job === 'store') await runStore(myGen);
        else if (job === 'members') await runMembers(myGen);
        else if (job === 'older') await runOlder(myGen);
        else if (job === 'books') await runBooks(myGen);
        else if (job === 'services' || job === 'projects') await runTaskKind(myGen, job);
        else if (job === 'leave' || job === 'home') await runLeaveKind(myGen, job);
        else if (job === 'changes') await runChanges(myGen);
        else if (job === 'since') await runSince(myGen);
        // It read the hours of the people shown before.
        if (shownAtStart !== shownEdits && job === 'older') nextDue.older = now();
        if (asksAtStart !== storeAsks && job === 'store') nextDue.store = now();
        // It may have looked before the leave was there.
        if (leaveAsksAtStart !== leaveAsks && job === 'changes') nextDue.changes = now();
      } catch (err) {
        if (started && myGen === gen) handleJobError(job, err);
      } finally {
        if (active.get(job)?.gen === myGen) active.delete(job);
        if (started && myGen === gen) schedule();
      }
    };
    runner();
  }

  function eligibleJobs() {
    if (keyRefused) return ['store'];
    if (!storeBootstrapped) return ['store', 'members'];
    return ['store', 'changes', 'since', 'older', ...LIST_KINDS, 'members'];
  }

  function schedule() {
    clearTick();
    if (!started || !canRead() || signedOut) return;

    const myGen = gen;
    const readsUntil = visible ? Infinity : awakeUntil; // no timer for later than this
    const t = now();
    if (rollover()) emit();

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

  /** The saved copy, or null when it takes too long. One that comes later is ignored. */
  async function loadInTime() {
    const loading = device.loadAll();
    let timerId;
    const limit = new Promise((resolve) => { timerId = setTimer(() => resolve(null), LONGEST_LOAD_MS); });
    loadTimerId = timerId;
    try {
      return await Promise.race([loading, limit]);
    } finally {
      clearTimer(timerId); // its own: a new start may have set another meanwhile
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
      cached = await loadInTime();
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
    pageDay = cairoDay(clock.now());
    const currentDay = pageDay;
    if (cached.timers?.data && typeof cached.timers.data === 'object') {
      const cachedDay = cached.timers.at != null ? cairoDay(cached.timers.at) : null;
      if (cachedDay == null || cachedDay === currentDay) {
        runningData = cached.timers.data;
        dropRunning();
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
        tasksByKind = { ...tasksByKind, [kind]: cached[kind].data };
        status[kind] = { at: cached[kind].at ?? null, state: 'loading', code: null };
        restoredAny = true;
      }
    }
    for (const kind of ['leave', 'home']) {
      if (Array.isArray(cached[kind]?.data)) {
        leavesByKind = { ...leavesByKind, [kind]: cached[kind].data };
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
    openedAt ??= t;
    if (nextDue.store == null) nextDue.store = t;
    if (nextDue.members == null) nextDue.members = t;

    (async () => {
      await hydrateFromDevice(myGen);
      if (!started || myGen !== gen) return;
      schedule();
      live.askNow({ isForced: true });
    })();
  }

  function stop() {
    if (!started) return;
    started = false;
    awakeUntil = 0;
    gen += 1;
    clearTick();
    clearJudge();
    if (loadTimerId !== null) clearTimer(loadTimerId);
    loadTimerId = null;
    live.stop();
    active.clear();
    drainQueue();
  }

  function visibility(nextVisible) {
    const v = Boolean(nextVisible);
    if (v === visible) return;
    visible = v;
    awakeUntil = 0;
    if (!visible) {
      hiddenAt = deviceNow();
      clearTick();
      clearJudge();
      live.pause();
      drainQueue();
      return;
    }
    const isUnsure = (at) => at === null || Math.abs(deviceNow() - at) > UNSURE_MS;
    if (isUnsure(hiddenAt) && isUnsure(confirmedAt)) {
      dropRunning();
      emit();
    }
    if (!started) return;
    if (signedOut) {
      askForSession();
      return;
    }
    if (nextDue.store != null) nextDue.store = Math.min(nextDue.store, now());
    comeBack();
    schedule();
  }

  let sessionAsk = null; // {gen, isAgain}: the question under way, and whether the page came back since it went

  /** Someone may have signed in meanwhile, on an iPhone in a sheet over the page. One question for each return, one at a time. */
  async function askForSession() {
    if (sessionAsk?.gen === gen) {
      sessionAsk.isAgain = true;
      return;
    }
    const own = { gen, isAgain: false };
    sessionAsk = own;
    let isThere = false;
    try {
      await api.store();
      isThere = true;
    } catch {
      // Still signed out, or not reached: the next return asks again.
    }
    if (sessionAsk !== own) return;
    sessionAsk = null;
    if (!started || own.gen !== gen || !signedOut) return;
    if (isThere) retry();
    else if (own.isAgain && visible) askForSession();
  }

  /** The page is on the screen or on the network again: what it shows may be old, and what failed may work now. */
  function comeBack() {
    if (!started || signedOut || !canRead() || !live.askNow()) return;
    for (const job of Object.keys(nextDue)) {
      const wasLost = status[job]?.state === 'failed' && status[job].code === 'offline' && !fullReadOk[job];
      const isBehind = job === 'changes' && failures.changes > 0 && nextDue.changes != null;
      if (job === 'store' || wasLost || isBehind) nextDue[job] = Math.min(nextDue[job], now());
    }
    schedule();
  }

  function wakeHere() {
    if (!started || signedOut || !hydrated || canRead()) return false;
    awakeUntil = now() + AWAKE_MS;
    live.askNow();
    schedule();
    return true;
  }

  function retry() {
    signedOut = false;
    keyRefused = false;
    slowDownUntil = 0;
    liveError = null;
    sinceError = null;
    lookedAt = null; // a gap may be closed at once
    clearJudge();
    live.reset();
    const t = now();
    for (const key of Object.keys(failures)) failures[key] = 0;

    if (nextDue.store != null) nextDue.store = t;
    if (nextDue.members != null && status.members.state === 'failed') nextDue.members = t;
    for (const name of SOURCE_NAMES) {
      if (status[name].state === 'failed') {
        status[name] = { at: status[name].at, state: 'loading', code: null };
        if (!LIVE_PARTS.includes(name) && !fullReadOk[name]) nextDue[name] = t;
      }
    }
    for (const job of ['changes', 'since']) if (nextDue[job] != null) nextDue[job] = t;
    emit();
    if (!started || !canRead()) return;
    live.askNow({ isForced: true });
    schedule();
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

  function readOlderHere() {
    if (!started || !storeBootstrapped || !canRead() || active.has('older') || failures.older > 0) return false;
    nextDue.older = now();
    schedule();
    return true;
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
    comeBack,
    wake: wakeHere,
    retry,
    snapshot,
    applySettings: applySettingsHere,
    readStore: readStoreHere,
    readLeave: readLeaveHere,
    readOlder: readOlderHere,
  };
  return sources;
}
