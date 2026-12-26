/**
 * What the lead has pressed and ClickUp has not been told yet. Every action waits five seconds, so it can be undone.
 *
 * An action is {kind, route, body, label, after?}. `after` is plain data, saved with the action and given back with its
 * result. `after.next` is an action that goes by itself, at once, when the server said yes to this one.
 * An item is an action with {id, state, owner, beat}: `waiting`, `calling`, or `unsent` when its page was closed or it
 * stood still for too long.
 * `began` is when its first request went. It stays `calling`, and is asked about again, until the server knows how it ended.
 * A result is an item whose state is `sent`, `failed` or `unknown`, with {at, cameAt, code, why, link, days}. `why` comes with a refused rule message.
 * `at` is when the write began, by the server's clock. `cameAt` is when this page heard of its end, by `pageNow`.
 */

import { useSyncExternalStore } from 'react';
import { api } from './api.js';
import { clock, pageNow as thisPage } from './clock.js';

export const OUTBOX_KEY = 'lh-outbox';

const WAIT_MS = 5000;
const LEAST_MS = 900; // what is left after a pause is never shorter
const LATE_MS = 30_000; // a page that slept past its time by more than this does not send any more
const HELD_MS = 2 * 60_000; // nor does an action that stood still for longer than this
const ASK_AGAIN_MS = 2 * 60_000; // later, nobody expects the message to go out
const ASK_EVERY_MS = 3000;
const BEAT_MS = 1000;
const GONE_MS = 3000; // a page that has not said it is open for this long is closed

const ANSWER_STATES = ['sent', 'failed', 'unknown', 'pending'];

const isSaved = (item) => typeof item?.id === 'string' && typeof item.route === 'string' && Boolean(item.body);

const isSame = (a, b) => a.kind === b.kind && a.route === b.route && JSON.stringify(a.body) === JSON.stringify(b.body);

/** `isUnsaved`: the server failed before it saved this write. On a repeat, the first request may still go. */
function readAnswer(answer, isRepeat) {
  if (!ANSWER_STATES.includes(answer?.state)) return { state: 'unknown', code: 'clickup_down' };
  return answer.isUnsaved && isRepeat ? { ...answer, state: 'unknown' } : answer;
}

/**
 * `offline`: no answer came, so it is asked about again. `clickup_down`: the request may have arrived.
 * Every other code means the server refused it before writing. But a refused repeat says nothing about the first request, which
 * may still be on its way. Only `today` does: another message counts, so the first one is refused as well.
 */
function readError(error, isRepeat) {
  const code = error?.code ?? 'clickup_down';
  const why = error?.body?.error?.why;
  if (code === 'offline') return { state: 'pending', code };
  const isUnclear = code === 'clickup_down' || (isRepeat && why !== 'today');
  return { state: isUnclear ? 'unknown' : 'failed', code, why };
}

/**
 * `now` is the device's clock, which every wait and what two tabs say to each other go by. `serverNow` may jump when an
 * answer sets it, so it only gives the time of a result. `pageNow` is the one the reads of the page are timed by.
 */
export function createOutbox({ send, storage, now, serverNow = now, pageNow = now, setTimer, clearTimer, newId, onChange }) {
  const owner = newId(); // this page: two open tabs share the storage
  const mine = new Map(); // id → {item, left, from, timer, isStored}. `from` is when its clock last started or stopped.
  let results = [];
  let isHeld = false;
  let beatTimer = null;
  let current = null;

  // The device

  function readSaved() {
    try {
      const list = JSON.parse(storage.getItem(OUTBOX_KEY));
      return Array.isArray(list) ? list.filter(isSaved) : [];
    } catch {
      return [];
    }
  }

  /** False when the device refuses to keep it: the action still works while the page is open. */
  function writeSaved(list) {
    try {
      if (list.length) storage.setItem(OUTBOX_KEY, JSON.stringify(list));
      else storage.removeItem(OUTBOX_KEY);
      return true;
    } catch {
      return false;
    }
  }

  function save(item) {
    const list = readSaved();
    const isKnown = list.some((one) => one.id === item.id);
    return writeSaved(isKnown ? list.map((one) => (one.id === item.id ? item : one)) : [...list, item]);
  }

  const forget = (id) => writeSaved(readSaved().filter((item) => item.id !== id));

  function changed() {
    current = {
      waiting: [...mine.values()].map(({ item }) => item),
      unsent: readSaved().filter((item) => item.state === 'unsent'),
      results,
    };
    onChange?.(current);
  }

  /** Tells other tabs that this page is still open, for as long as it has something to send. */
  function beat() {
    if (beatTimer !== null || mine.size === 0) return;
    beatTimer = setTimer(() => {
      beatTimer = null;
      if (mine.size === 0) return;
      writeSaved(readSaved().map((item) => (item.owner === owner && mine.has(item.id) ? { ...item, beat: now() } : item)));
      beat();
    }, BEAT_MS);
  }

  // Sending

  async function call(item) {
    const calling = { ...item, state: 'calling', owner, beat: now(), began: item.began ?? now() };
    // Saved before the request: a page closed from here on must not list it as unsent.
    const entry = { item: calling, isStored: save(calling) };
    mine.set(item.id, entry);
    beat();
    changed();
    const isRepeat = item.began != null;
    let answer;
    try {
      answer = readAnswer(await send(item.route, { ...item.body, id: item.id }), isRepeat);
    } catch (error) {
      answer = readError(error, isRepeat);
    }
    if (answer.state === 'pending') setTimer(() => askAgain(entry, answer.code), ASK_EVERY_MS);
    else finish(entry, answer);
  }

  /**
   * With the same ID, so it can't go twice. One that never arrived goes now, which is right only while it is recent. Without a
   * `code` the server itself said "pending": it has the write, and ends that after a minute.
   */
  function askAgain(entry, code) {
    const { item } = entry;
    if (isTakenOver(entry)) drop(item.id);
    else if (!code || isRecent(item)) call(item);
    else finish(entry, { state: 'unknown', code, at: beganAt(item) });
  }

  /** Whoever has the item now tells how it ended. */
  function drop(id) {
    mine.delete(id);
    changed();
  }

  function finish(entry, answer) {
    const { item } = entry;
    if (isTakenOver(entry)) {
      drop(item.id);
      return;
    }
    mine.delete(item.id);
    forget(item.id);
    const { state, code = null, why = null, link = null, days = null, trial = false, at = serverNow() } = answer;
    // The page may still think that the trial was another day.
    const after = trial ? { ...item.after, trial } : item.after;
    results = [...results, { ...item, after, state, code, why, link, days, at, cameAt: pageNow() }];
    const next = item.after?.next;
    if (next && state === 'sent') call(next);
    else changed();
  }

  function stop(entry) {
    if (entry.timer == null) return;
    clearTimer(entry.timer);
    entry.timer = null;
  }

  /** By the clock and not the timer, which stands still while the device sleeps. */
  const isLate = (entry) => now() - entry.from - entry.left > LATE_MS;

  /** By another tab, or the device was wiped. */
  const isTakenOver = ({ item, isStored }) =>
    isStored && !readSaved().some((one) => one.id === item.id && one.owner === owner && one.state === item.state);

  function keepUnsent(entry) {
    const { item } = entry;
    mine.delete(item.id);
    if (isTakenOver(entry) || save({ ...item, state: 'unsent' })) return;
    // The device keeps nothing, so it can't be listed. It must not vanish without a word.
    results = [...results, { ...item, state: 'failed', code: null, link: null, at: serverNow(), cameAt: pageNow() }];
  }

  function leave(id) {
    const entry = mine.get(id);
    if (isTakenOver(entry)) drop(id);
    else call(entry.item);
  }

  function run(entry) {
    if (isHeld || entry.timer != null || entry.item.state !== 'waiting') return;
    entry.from = now();
    entry.timer = setTimer(() => {
      entry.timer = null;
      if (isLate(entry)) {
        keepUnsent(entry);
        changed();
      } else {
        leave(entry.item.id);
      }
    }, entry.left);
  }

  /** A time that is missing or in the future tells nothing, so it is not recent. */
  const isRecent = ({ began }) => now() >= began && now() - began < ASK_AGAIN_MS;

  /** By the server's clock, for a result that nobody answered. */
  const beganAt = ({ began }) => serverNow() - (now() - (began ?? now()));

  /** What closed pages left behind. The items of a page that is still open are looked at again later. */
  function lookBehind() {
    let isAnotherOpen = false;
    for (const item of readSaved()) {
      if (item.state === 'unsent' || mine.has(item.id)) continue;
      if (now() - item.beat < GONE_MS) isAnotherOpen = true;
      // Its five seconds were over. The server answers an ID it knows without writing twice.
      else if (item.state === 'calling' && isRecent(item)) call(item);
      else if (item.state === 'calling') {
        forget(item.id);
        results = [...results, { ...item, state: 'unknown', code: null, link: null, at: beganAt(item), cameAt: pageNow() }];
      } else save({ ...item, state: 'unsent' });
    }
    if (isAnotherOpen) setTimer(lookBehind, GONE_MS);
    changed();
  }

  // What the page can do

  function queue({ kind, route, body, label, after = null }) {
    // The one that follows gets its ID now, so it can't go twice when the page closes in between.
    const next = after?.next && { ...after.next, id: newId() };
    const pressed = { kind, route, body, label, after: next ? { ...after, next } : after };
    const twin = [...mine.values()].find(({ item }) => isSame(item, pressed));
    if (twin) return twin.item.id;
    const item = { ...pressed, id: newId(), state: 'waiting', owner, beat: now() };
    const entry = { item, left: WAIT_MS, from: now(), timer: null, isStored: save(item) };
    mine.set(item.id, entry);
    run(entry);
    beat();
    changed();
    return item.id;
  }

  function undo(id) {
    const entry = mine.get(id);
    if (entry?.item.state !== 'waiting') return false;
    stop(entry);
    mine.delete(id);
    forget(id);
    changed();
    return true;
  }

  /** `alone` leaves out what would follow an unsent action. */
  function sendNow(id, { alone = false } = {}) {
    const entry = mine.get(id);
    if (entry) {
      if (entry.item.state !== 'waiting') return;
      stop(entry);
      leave(id);
      return;
    }
    const item = readSaved().find((one) => one.id === id && one.state === 'unsent');
    if (item) call(alone ? { ...item, after: { ...item.after, next: undefined } } : item);
    else changed();
  }

  function discard(id) {
    if (readSaved().some((item) => item.id === id && item.state === 'unsent')) forget(id);
    changed();
  }

  function hold() {
    if (isHeld) return;
    isHeld = true;
    for (const entry of mine.values()) {
      if (entry.timer == null) continue;
      stop(entry);
      if (isLate(entry)) keepUnsent(entry); // the page woke up under the pointer, before its timer
      else entry.left = Math.max(LEAST_MS, entry.left - (now() - entry.from));
      entry.from = now();
    }
    changed();
  }

  function resume() {
    isHeld = false;
    const old = [...mine.values()].filter(
      ({ item, timer, from }) => item.state === 'waiting' && timer == null && now() - from > HELD_MS,
    );
    old.forEach(keepUnsent);
    mine.forEach(run);
    if (old.length) changed();
  }

  /** The page is closing: what still waits becomes unsent, and the next opening need not guess that this page is gone. */
  function close() {
    for (const entry of [...mine.values()]) {
      const { item } = entry;
      const isGone = isTakenOver(entry); // signing out wiped the device: nothing goes back on it
      if (item.state === 'waiting') {
        stop(entry);
        mine.delete(item.id);
        if (!isGone) save({ ...item, state: 'unsent' });
      } else if (!isGone) {
        save({ ...item, beat: 0 });
      }
    }
    changed();
  }

  lookBehind();

  return { queue, undo, sendNow, discard, hold, resume, close, refresh: changed, snapshot: () => current };
}

// The one outbox of this page

const listeners = new Set();

const shared = createOutbox({
  send: (route, body) => api.send(route, body),
  storage: globalThis.localStorage ?? null,
  now: () => Date.now(),
  serverNow: clock.now,
  pageNow: thisPage,
  setTimer: (fn, ms) => setTimeout(fn, ms),
  clearTimer: (timer) => clearTimeout(timer),
  newId: () => crypto.randomUUID(),
  onChange: () => listeners.forEach((listener) => listener()),
});

if (typeof window !== 'undefined') {
  window.addEventListener('pagehide', shared.close);
  window.addEventListener('storage', (event) => {
    if (event.key === OUTBOX_KEY || event.key === null) shared.refresh();
  });
}

export const { queue, undo, sendNow, discard, hold, resume } = shared;

function subscribe(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** {waiting, unsent, results}: this page's own actions, those a closed page left, and what the server answered. */
export function useOutbox() {
  return useSyncExternalStore(subscribe, shared.snapshot, shared.snapshot);
}
