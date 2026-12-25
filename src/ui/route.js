import { useSyncExternalStore } from 'react';

const SCREEN_PATHS = {
  today: '/',
  week: '/week',
  leaves: '/leaves',
  settings: '/settings',
};

const PATH_SCREENS = {
  '/': 'today',
  '/week': 'week',
  '/leaves': 'leaves',
  '/settings': 'settings',
};

export function screenForPath(rawPath) {
  const pathOnly = String(rawPath || '/').split(/[?#]/)[0];
  const normalized = pathOnly.replace(/\/+$/, '') || '/';
  return PATH_SCREENS[normalized] || 'today';
}

export function pathForScreen(screen) {
  return SCREEN_PATHS[screen] || '/';
}

export function panelFromSearch(rawSearch) {
  const params = new URLSearchParams(rawSearch || '');
  const person = params.get('person');
  if (person) return { kind: 'person', id: person };
  const list = params.get('list');
  if (list) return { kind: 'list', name: list };
  return null;
}

/*
 * The history. Each entry's state says what lies under it: `up` is how many entries it is above the plain screen, and
 * `dialogs` how many of those are plain dialogs, which have no address. Closing goes back over the entries instead of
 * adding one. Going back is asynchronous: `view` is what the page shows and changes at once, and whatever is asked
 * before the history has landed waits in `queue`.
 *
 * The browser puts the page back where it was when an entry was left, and does so after `popstate`. Between screens that
 * is right. When a window closes it would undo what was scrolled since the window opened, so every entry under a window
 * is `manual`, which is kept with the entry, and `auto` again once the page is back on it. Safari looks at that and
 * scrolls only when `popstate` is over, so what waits in `queue` waits for that too.
 */
const LAND_MS = 2000; // the browser gives no sign when it has nowhere to go

const isBrowser = typeof window !== 'undefined';
const listeners = new Set();
const dialogs = []; // the close of each open plain dialog, the top one last
const queue = [];
let landing = null; // while the history is on its way back: {then, timer, isThere}
let isMatching = false;

const readAddress = () => ({
  path: window.location.pathname,
  search: window.location.search,
  hash: window.location.hash,
});
const addressOf = ({ path, search, hash }) => path + search + hash;
const entry = () => ({ up: 0, dialogs: 0, ...window.history.state });

let view = isBrowser ? readAddress() : { path: '/', search: '', hash: '' };

function show(next) {
  if (addressOf(next) === addressOf(view)) return;
  view = next;
  for (const fn of listeners) fn();
}

/** An entry for a window, over the one the page is on. */
function pushOver(state, target) {
  window.history.scrollRestoration = 'manual';
  window.history.pushState(state, '', target);
  window.history.scrollRestoration = 'auto'; // the new entry took it over
}

function goUp(steps, then) {
  landing = { then, timer: setTimeout(() => land(true), LAND_MS) };
  window.history.go(-steps);
}

function land(isStuck = false) {
  const { then } = landing;
  landing = null;
  if (isStuck) window.history.replaceState(null, '');
  then?.();
  drain();
}

function drain() {
  while (!landing && queue.length) queue.shift()();
  if (landing) return;
  show(readAddress());
  matchSoon();
}

function run(step) {
  queue.push(step);
  drain();
}

/** One entry for each open dialog, no more and no less. */
function match() {
  if (landing) return;
  const { up, dialogs: count } = entry();
  if (count > dialogs.length) {
    goUp(count - dialogs.length);
    return;
  }
  for (let i = 1; i <= dialogs.length - count; i += 1) {
    pushOver({ up: up + i, dialogs: count + i });
  }
}

/** After React has drawn what was just asked, so a dialog that opens as another closes takes over its entry. */
function matchSoon() {
  if (isMatching) return;
  isMatching = true;
  queueMicrotask(() => {
    isMatching = false;
    match();
  });
}

/** Not a timer: those are slowed down in a hidden tab. */
function afterThisEvent(callback) {
  const { port1, port2 } = new MessageChannel();
  port1.onmessage = () => {
    port1.close();
    callback();
  };
  port2.postMessage(null);
}

function onPop() {
  if (landing) {
    if (landing.isThere) return;
    landing.isThere = true;
    clearTimeout(landing.timer);
  }
  const isOurs = landing !== null;
  afterThisEvent(() => {
    window.history.scrollRestoration = 'auto';
    if (isOurs) land();
  });
  if (isOurs) return;
  const { dialogs: count } = entry();
  while (dialogs.length > count) {
    const close = dialogs.at(-1);
    close();
    if (dialogs.at(-1) === close) {
      // It stays open, so its place in the history is made again.
      if (addressOf(readAddress()) !== addressOf(view)) window.history.pushState(null, '', addressOf(view));
      match();
      return;
    }
  }
  drain();
}

if (isBrowser) {
  window.addEventListener('popstate', onPop);
  matchSoon(); // a reload closes the dialogs but keeps their entries
}

/** For a dialog without an address: Back calls `close`, which must have closed it when it returns, or it stays. */
export function openDialog(close) {
  dialogs.push(close);
  matchSoon();
  return () => {
    dialogs.splice(dialogs.indexOf(close), 1);
    matchSoon();
  };
}

/** What is opened from a dialog takes its place: the step is done on the entry under the dialogs. */
function runUnderDialogs(step) {
  run(() => {
    const { dialogs: count } = entry();
    if (count > 0) goUp(count, step);
    else step();
  });
}

export function navigate(path) {
  const target = path || '/';
  runUnderDialogs(() => {
    if (addressOf(readAddress()) === target) return;
    window.history.pushState(null, '', target);
    window.scrollTo(0, 0);
  });
}

/** The address with this panel open, or none. */
function withPanel(name, value) {
  const params = new URLSearchParams(window.location.search);
  params.delete('person');
  params.delete('list');
  if (name) params.set(name, String(value));
  const query = params.toString();
  return { ...readAddress(), search: query ? `?${query}` : '' };
}

function openPanel(name, value) {
  runUnderDialogs(() => {
    const target = addressOf(withPanel(name, value));
    if (addressOf(readAddress()) !== target) pushOver({ up: entry().up + 1 }, target);
  });
}

export function openPerson(id) {
  if (id == null || id === '') return;
  openPanel('person', id);
}

export function openList(name) {
  if (!name) return;
  openPanel('list', name);
}

/** Closes everything down to the plain screen. */
export function closePanel() {
  if (!panelFromSearch(view.search)) return;
  // The app can have been opened on this address, and then there is no plain screen under it.
  const strip = () => {
    if (panelFromSearch(window.location.search)) window.history.replaceState(null, '', addressOf(withPanel(null)));
  };
  show(withPanel(null));
  run(() => {
    const { up } = entry();
    if (up > 0) goUp(up, strip);
    else strip();
  });
}

function subscribe(callback) {
  listeners.add(callback);
  return () => listeners.delete(callback);
}

export function usePath() {
  return useSyncExternalStore(subscribe, () => view.path, () => '/');
}

export function usePanel() {
  return panelFromSearch(useSyncExternalStore(subscribe, () => view.search, () => ''));
}
