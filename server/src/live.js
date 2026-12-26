/**
 * Live updates. One Durable Object reads ClickUp once for all open devices and keeps the last answer in memory.
 * Only a question from a page makes it read: with no page open, ClickUp is not asked.
 */

import { toEntry } from '../../src/data/normalize.js';
import { cairoDay } from '../../src/rules/time.js';
import { clickup, ClickUpError } from './clickup.js';
import { readConfig } from './config.js';
import { fail, json } from './guard.js';
import { failFor, logError, parsed, requestFor, settingsFor } from './read.js';
import { readSettings } from './store.js';
import { countRequest, isShown } from './writes.js';

const SECOND_MS = 1000;
const MINUTE_MS = 60 * SECOND_MS;
const TICK_MS = 6 * SECOND_MS;
const EARLY_MS = 300; // a page's timer may fire a little early
const SLOW_TICK_MS = 20 * SECOND_MS;
const SLOW_FOR_MS = 2 * MINUTE_MS;
const MIN_ASK_MS = SECOND_MS;
const KEY_REFUSED_MS = MINUTE_MS;
const MAX_HOLD_MS = 5 * MINUTE_MS; // however long ClickUp says to wait
const DOWN_MS = [12, 24, 48, 60].map((seconds) => seconds * SECOND_MS);
const MAX_AT_ONCE = 5; // Cloudflare lets 6 connections wait
const LOOK_BACK_MS = 2 * MINUTE_MS; // ClickUp may list a change late
const KEEP_MS = 10 * MINUTE_MS;
const MAX_BYTES = 256 * 1024; // more takes too much of the 10 ms of processor time
const FULL_PAUSE_MS = MINUTE_MS;
const PAGE_SIZE = 100;
const SLOW_CALL_MS = 2 * SECOND_MS;

const VERSION = /^[0-9a-f]{12}\.[0-9]{1,15}$/;

// The Worker's side. The object gets an address made here, never the page's own request, so /slow is out of a page's reach.

const HUB = 'https://live';
const hubOf = ({ LIVE }) => LIVE.get(LIVE.idFromName('live'));

/** GET /api/live?since=<version> */
export async function askLive(request, env) {
  const params = [...new URL(request.url).searchParams];
  if (params.length > 1 || params.some(([name, value]) => name !== 'since' || !VERSION.test(value))) return fail('bad_request');
  if (!env.LIVE) return fail('not_set_up');
  return hubOf(env).fetch(`${HUB}/state${params.length ? `?since=${params[0][1]}` : ''}`);
}

/**
 * Leaves room for a burst of other requests. True when ClickUp was read in the last minute, so the burst should wait.
 * Never throws, also without the binding: the job matters more.
 */
export async function goSlowly(env) {
  try {
    const res = await hubOf(env).fetch(`${HUB}/slow`, { method: 'POST', signal: AbortSignal.timeout(SLOW_CALL_MS) });
    return (await res.json()).wasReading === true;
  } catch {
    return false; // at worst ClickUp says "slow down" to one of the two
  }
}

// Reading the answers of ClickUp

const unclear = (res) => new ClickUpError('clickup_down', res.status);

async function timerIn(res, user) {
  const data = (await parsed(res))?.data;
  if (data === null) return null;
  if (typeof data !== 'object' || Array.isArray(data)) throw unclear(res);
  if (data.id == null) return null;
  const entry = toEntry(data);
  if (entry.user !== null && entry.user !== user) throw unclear(res);
  return { ...entry, end: null };
}

/** The ended entries only: what runs is known from the timers. */
async function entriesIn(res) {
  const data = (await parsed(res))?.data;
  if (!Array.isArray(data)) throw unclear(res);
  return data.filter((raw) => raw && !(Number(raw.duration) < 0)).map(toEntry).filter((entry) => entry && entry.end !== null);
}

/** The body as text, or null when it is too long. The rest is then not read. */
async function shortText(res) {
  const reader = res.body?.getReader();
  const decoder = new TextDecoder();
  let bytes = 0;
  let text = '';
  try {
    while (reader) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > MAX_BYTES) {
        await reader.cancel().catch(() => {});
        return null;
      }
      text += decoder.decode(value, { stream: true });
    }
  } catch {
    throw unclear(res);
  }
  return text + decoder.decode();
}

/** The changed tasks, or null when there are too many to follow. */
async function tasksIn(res) {
  const text = await shortText(res);
  if (text === null) return null;
  let body = null;
  try {
    body = JSON.parse(text);
  } catch {
    // The parser's message quotes the answer, so it is dropped.
  }
  if (!Array.isArray(body?.tasks)) throw unclear(res);
  const isWhole = body.last_page === true || (body.last_page !== false && body.tasks.length < PAGE_SIZE);
  return isWhole ? body.tasks : null;
}

// One tick. `run` is {config, now, day, requests, good, errors, stop}: `stop` is the error after which nothing more is sent.

/** Runs the jobs, a few at a time. Waits for all of them even when one throws, so nothing of a tick outlives it. */
async function inTurn(jobs) {
  const waiting = [...jobs];
  const work = async () => {
    while (waiting.length) await waiting.shift()();
  };
  const ends = await Promise.allSettled(Array.from({ length: MAX_AT_ONCE }, work));
  const broken = ends.find(({ status }) => status === 'rejected');
  if (broken) throw broken.reason;
}

/** What `work` gives, or undefined when ClickUp failed: that part keeps its old data and the rest goes on. */
async function attempt(run, work) {
  try {
    const result = await work();
    run.good += 1;
    return result;
  } catch (error) {
    if (!(error instanceof ClickUpError)) throw error;
    run.errors.push(error);
    return undefined;
  }
}

/** Whether ClickUp gives a task otherwise than it is kept. The looks overlap, so most tasks come again as they were. */
function isChanged(task, kept) {
  const newer = Number(task.date_updated ?? NaN) - Number(kept.date_updated ?? NaN);
  if (newer) return newer > 0;
  return JSON.stringify(task) !== JSON.stringify(kept); // the same time, or none
}

const idsOf = (entries) => new Set(entries.map(({ id }) => id));

/** An ended entry wins over a timer that still shows it running. Gives the users whose timer was cleared. */
function clearEnded(timers, ended) {
  const cleared = [...timers].filter(([, { entry }]) => entry && ended.has(entry.id));
  for (const [user, { at }] of cleared) timers.set(user, { entry: null, at });
  return cleared.map(([user]) => user);
}

export class LiveHub {
  constructor(state, env) {
    this.state = state;
    this.env = env;
    this.boot = crypto.randomUUID().slice(-12); // the numbers begin anew with every object
    this.number = 0;

    this.tick = null; // the promise of the tick that runs
    this.startedAt = null;
    this.holdUntil = 0; // after an error
    this.slowUntil = 0;
    this.downs = 0; // ticks in a row in which nothing was good
    this.hasDayPassed = false; // midnight came during the last tick
    this.error = null;

    this.users = [];
    this.timers = new Map(); // user → {entry, at}
    this.askedAt = new Map(); // user → when their timer was last asked for, also without an answer
    this.timersText = null; // the content as it was last compared; null = never read
    this.timersVersion = 0;
    this.today = null; // {day, at, users, entries}
    this.todayText = null;
    this.todayVersion = 0;

    this.changes = new Map(); // task ID → {task, version, seenAt}
    this.changesAt = null; // when the last good look began
    this.changesFrom = null;
    this.lostVersion = 0; // the newest version of a change that is no longer kept
    this.lookAgainAt = 0;
    this.lookFrom = 0; // no look goes back beyond the last time there was too much
  }

  async fetch(request) {
    const { pathname, searchParams } = new URL(request.url);
    if (pathname === '/slow') {
      const now = Date.now();
      this.slowUntil = now + SLOW_FOR_MS;
      return json(200, { wasReading: this.tick !== null || (this.startedAt !== null && now - this.startedAt < MINUTE_MS) });
    }
    try {
      return json(200, await this.answer(searchParams.get('since')));
    } catch (error) {
      return failFor(error, 'live');
    }
  }

  async answer(since) {
    const config = readConfig(this.env);
    const now = Date.now();
    if (!this.tick && now >= this.holdUntil && now >= this.dueAt() - EARLY_MS) this.startTick(config, now);
    if (this.tick) await this.tick;
    return this.view(since, Date.now());
  }

  /** When the next tick is due, errors aside. */
  dueAt() {
    if (this.startedAt === null || this.hasDayPassed) return 0;
    return Math.max(this.startedAt + TICK_MS, Math.min(this.startedAt + SLOW_TICK_MS, this.slowUntil));
  }

  startTick(config, now) {
    this.startedAt = Math.max(now, this.dueAt()); // one that is early does not bring the next one forward
    this.tick = this.runTick(config, now).finally(() => { this.tick = null; });
    this.state.waitUntil(this.tick.catch(() => {})); // logged already. The page that asked may be gone before the end
  }

  async runTick(config, now) {
    const run = { config, now, day: cairoDay(now), requests: 0, good: 0, errors: [], stop: null };
    try {
      const users = await this.readUsers(config);
      if (users) this.save(run, users, await this.read(run, users));
    } catch (error) {
      logError(error, 'live'); // here, as any number of pages may wait for this tick
      this.error = { code: 'clickup_down' };
      throw new ClickUpError('clickup_down');
    } finally {
      this.hasDayPassed = cairoDay(Date.now()) !== run.day;
    }
  }

  /** The people shown, or null when the store fails. */
  async readUsers(config) {
    try {
      const settings = settingsFor(config, await readSettings(this.env.DB));
      return Object.keys(settings.people).filter((user) => isShown(settings, user));
    } catch (error) {
      logError(error, 'live');
      this.error = { code: 'clickup_down' };
      return null;
    }
  }

  // Reading. Nothing kept changes here except the times that pace the requests, so an answer never holds half a tick.

  async ask(run, name, params) {
    if (run.stop) throw run.stop;
    const request = requestFor(name, params, run.config, run.now);
    if (!request) throw new ClickUpError('bad_request');
    countRequest(run);
    try {
      return await clickup(this.env, 'GET', request.path, { query: request.query });
    } catch (error) {
      if (error.code === 'slow_down') this.hold(Math.min(error.retryAfter * SECOND_MS, MAX_HOLD_MS));
      // A refused key says more, whichever of the two comes first.
      if (error.code === 'key_refused' || (error.code === 'slow_down' && !run.stop)) run.stop = error;
      throw error;
    }
  }

  /** No request for this long, or longer when that was already so. */
  hold(ms) {
    this.holdUntil = Math.max(this.holdUntil, Date.now() + ms);
  }

  /** Everyone not known yet, and the half of the others that was asked for longest ago. */
  usersToRead(users) {
    const askedAt = (user) => this.askedAt.get(user) ?? 0;
    const known = users.filter((user) => this.timers.has(user)).sort((a, b) => askedAt(a) - askedAt(b));
    return [...users.filter((user) => !this.timers.has(user)), ...known.slice(0, Math.ceil(known.length / 2))];
  }

  /** {timers, today, look}. `look` is {from, isFirst, tasks}, or undefined when there was none. */
  async read(run, users) {
    const timers = new Map(users.filter((user) => this.timers.has(user)).map((user) => [user, this.timers.get(user)]));
    let { today } = this;
    let look;

    const readTimer = (user) => async () => {
      const at = Date.now();
      if (!run.stop) this.askedAt.set(user, at);
      const entry = await attempt(run, async () => timerIn(await this.ask(run, 'timer', { user }), user));
      if (entry === undefined) return false;
      timers.set(user, { entry, at });
      return true;
    };
    const readToday = async () => {
      const at = Date.now();
      const query = { from: run.day, to: run.day, users: users.join(',') };
      const entries = await attempt(run, async () => entriesIn(await this.ask(run, 'entries', query)));
      if (entries) today = { day: run.day, at, users, entries };
    };
    const readChanges = async () => { look = await attempt(run, () => this.lookForChanges(run)); };

    const jobs = users.length ? [readToday] : [];
    if (run.now >= this.lookAgainAt - EARLY_MS) jobs.push(readChanges);
    await inTurn([...jobs, ...this.usersToRead(users).map(readTimer)]);
    if (!users.length) return { timers, today: { day: run.day, at: run.now, users, entries: [] }, look };

    // The timers and the entries were read at slightly different moments: settle where they disagree.
    const ended = () => idsOf(today?.entries ?? []);
    const beFirstNext = (user) => this.askedAt.delete(user);
    await inTurn(clearEnded(timers, ended()).map((user) => async () => {
      if (!(await readTimer(user)())) beFirstNext(user);
    }));
    clearEnded(timers, ended()).forEach(beFirstNext);

    const hasUnseenEnd = users.some((user) => {
      const before = this.timers.get(user)?.entry;
      return before && timers.get(user).entry?.id !== before.id && !ended().has(before.id);
    });
    if (hasUnseenEnd) {
      await readToday();
      clearEnded(timers, ended()).forEach(beFirstNext);
    }
    return { timers, today, look };
  }

  async lookForChanges(run) {
    const isFirst = this.changesAt === null || run.now - this.changesAt > KEEP_MS;
    const from = Math.max((isFirst ? run.now : this.changesAt) - LOOK_BACK_MS, this.lookFrom);
    return { from, isFirst, tasks: await tasksIn(await this.ask(run, 'changes', { since: String(from), page: '0' })) };
  }

  // Keeping what a tick read, in one go

  save(run, users, { timers, today, look }) {
    this.users = users;
    for (const user of this.askedAt.keys()) if (!users.includes(user)) this.askedAt.delete(user);
    const next = this.number + 1;

    this.timers = timers;
    const inOrder = [...users].sort().filter((user) => timers.has(user));
    const timersText = JSON.stringify(inOrder.map((user) => [user, timers.get(user).entry]));
    const areKnown = timers.size > 0 || !users.length || this.timersText !== null;
    if (areKnown && timersText !== this.timersText) {
      this.timersText = timersText;
      this.timersVersion = next;
      this.number = next;
    }

    // Also when today's read failed: a person just hidden goes at once.
    const isShownNow = (user) => users.includes(user);
    this.today = today && {
      ...today, users: today.users.filter(isShownNow), entries: today.entries.filter(({ user }) => isShownNow(user)),
    };
    const todayText = today && JSON.stringify([today.day, [...this.today.users].sort(), [...this.today.entries].sort((a, b) => (a.id < b.id ? -1 : 1))]);
    if (todayText !== this.todayText) {
      this.todayText = todayText;
      this.todayVersion = next;
      this.number = next;
    }

    if (this.saveChanges(run.now, look, next)) this.number = next;
    this.saveErrors(run);
  }

  forgetChanges(isOver) {
    for (const [id, change] of this.changes) {
      if (!isOver(change)) continue;
      this.changes.delete(id);
      this.lostVersion = Math.max(this.lostVersion, change.version);
    }
  }

  /** True when a task changed. */
  saveChanges(now, look, version) {
    if (look) {
      const isFull = look.tasks === null;
      if (isFull || look.isFirst) {
        this.forgetChanges(() => true);
        this.changesFrom = isFull ? now : look.from;
      }
      this.changesAt = now;
      this.lookAgainAt = isFull ? now + FULL_PAUSE_MS : 0;
      if (isFull) this.lookFrom = now;
    }
    this.forgetChanges(({ seenAt }) => now - seenAt > KEEP_MS);
    if (this.changesFrom !== null) this.changesFrom = Math.max(this.changesFrom, now - KEEP_MS);

    let hasChanged = false;
    for (const task of look?.tasks ?? []) {
      if (task?.id == null) continue;
      const id = String(task.id);
      const kept = this.changes.get(id)?.task;
      if (kept && !isChanged(task, kept)) continue;
      this.changes.set(id, { task, version, seenAt: now });
      hasChanged = true;
    }
    return hasChanged;
  }

  /** The error that says most, and how long to leave ClickUp alone. */
  saveErrors({ good, errors, stop }) {
    const error = stop ?? errors[0];
    this.error = error ? { code: error.code } : null;
    if (stop?.code === 'key_refused') this.hold(KEY_REFUSED_MS);
    if (good) {
      this.downs = 0;
    } else if (errors.length) {
      this.hold(DOWN_MS[Math.min(this.downs, DOWN_MS.length - 1)]);
      this.downs += 1;
    }
  }

  // The answer

  /** The number in `since`, or null when the page needs everything. */
  knownNumber(since) {
    const [boot, text] = (since ?? '').split('.');
    const number = Number(text);
    return boot === this.boot && number >= this.lostVersion && number <= this.number ? number : null;
  }

  view(since, now) {
    const { users, timers, today, error } = this;
    const number = this.knownNumber(since);
    const isNew = (version) => number === null || version > number;
    const ofKnown = (pick) => Object.fromEntries(users.filter((user) => timers.has(user)).map((user) => [user, pick(timers.get(user))]));
    const wait = Math.max(this.dueAt(), this.holdUntil) - now;
    const retryAfter = Math.max(1, Math.ceil((this.holdUntil - now) / SECOND_MS));

    const answer = {
      version: `${this.boot}.${this.number}`,
      now,
      askAgainIn: Math.max(MIN_ASK_MS, wait),
      day: today?.day ?? null,
      users,
      timersAt: ofKnown(({ at }) => at),
      todayAt: today?.at ?? null,
      todayUsers: today?.users ?? null, // someone shown but not in here is not known, which is not "no entries"
      changesAt: this.changesAt,
      changesFrom: this.changesFrom,
      error: error?.code === 'slow_down' ? { ...error, retryAfter } : error,
    };
    if (this.timersText !== null && isNew(this.timersVersion)) answer.timers = ofKnown(({ entry }) => entry);
    if (today && isNew(this.todayVersion)) answer.today = today.entries;
    const changes = [...this.changes.values()].filter(({ version }) => isNew(version)).map(({ task }) => task);
    if (this.changesAt !== null && (number === null || changes.length)) answer.changes = changes;
    return answer;
  }
}
