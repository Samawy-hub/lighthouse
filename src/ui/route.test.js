import { afterEach, describe, it, expect, vi } from 'vitest';
import { screenForPath, pathForScreen, panelFromSearch } from './route.js';

describe('route helpers', () => {
  it('maps known paths to their screen names', () => {
    expect(screenForPath('/')).toBe('today');
    expect(screenForPath('/week')).toBe('week');
    expect(screenForPath('/week/')).toBe('week');
    expect(screenForPath('/leaves')).toBe('leaves');
    expect(screenForPath('/settings')).toBe('settings');
  });

  it('falls back to today for unknown or empty paths', () => {
    expect(screenForPath('')).toBe('today');
    expect(screenForPath('/unknown')).toBe('today');
    expect(screenForPath('/week/extra')).toBe('today');
    expect(screenForPath('/signin')).toBe('today');
  });

  it('maps screen names to canonical paths', () => {
    expect(pathForScreen('today')).toBe('/');
    expect(pathForScreen('week')).toBe('/week');
    expect(pathForScreen('leaves')).toBe('/leaves');
    expect(pathForScreen('settings')).toBe('/settings');
  });

  it('reads open panel state from URL search params', () => {
    expect(panelFromSearch('')).toBeNull();
    expect(panelFromSearch('?person=104')).toEqual({ kind: 'person', id: '104' });
    expect(panelFromSearch('?list=stuck')).toEqual({ kind: 'list', name: 'stuck' });
    expect(panelFromSearch('?list=not-started')).toEqual({ kind: 'list', name: 'not-started' });
    expect(panelFromSearch('?person=101&list=stuck')).toEqual({ kind: 'person', id: '101' });
  });
});

/** A browser's history: going back is asynchronous, and going too far does nothing. */
function fakeWindow(start) {
  const entries = [{ url: start, state: null, scroll: 'auto' }];
  let index = 0;
  let onPop;
  const url = () => new URL(entries[index].url, 'https://app.test');
  const put = (state, target) => ({ state, url: target ?? entries[index].url, scroll: entries[index].scroll });
  return {
    entries,
    address: () => entries[index].url,
    index: () => index,
    location: {
      get pathname() { return url().pathname; },
      get search() { return url().search; },
      get hash() { return url().hash; },
    },
    history: {
      get state() { return entries[index].state; },
      get scrollRestoration() { return entries[index].scroll; },
      set scrollRestoration(value) { entries[index].scroll = value; },
      pushState(state, _, target) {
        entries.splice(index + 1, Infinity, put(state, target));
        index += 1;
      },
      replaceState(state, _, target) {
        entries[index] = put(state, target);
      },
      go(steps) {
        setTimeout(() => {
          if (!entries[index + steps]) return;
          index += steps;
          onPop();
        }, 5);
      },
    },
    addEventListener: (_, callback) => { onPop = callback; },
    scrollTo: () => {},
  };
}

describe('the history', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  async function open(start) {
    vi.useFakeTimers();
    vi.resetModules();
    const win = fakeWindow(start);
    vi.stubGlobal('window', win);
    vi.stubGlobal('MessageChannel', class {
      port1 = { close: () => {} };
      port2 = { postMessage: () => setTimeout(() => this.port1.onmessage(), 0) };
    });
    const route = await import('./route.js');
    const wait = () => vi.advanceTimersByTimeAsync(40);
    const back = async (steps = 1) => {
      win.history.go(-steps);
      await wait();
    };
    return { win, route, wait, back };
  }

  /** A dialog as Panel.jsx has it, that closes only while `canClose`. */
  function dialog(route) {
    const one = { canClose: true, isOpen: true, asked: 0 };
    const release = route.openDialog(() => {
      one.asked += 1;
      if (one.canClose) one.close();
    });
    one.close = () => {
      one.isOpen = false;
      release();
    };
    return one;
  }

  it('a dialog that refuses to close keeps its place, however often Back is pressed', async () => {
    const { win, route, wait, back } = await open('/week');
    route.navigate('/');
    route.openPerson('101');
    const one = dialog(route);
    await wait();
    expect(win.index()).toBe(3);

    one.canClose = false;
    await back();
    await back();
    expect(one).toMatchObject({ isOpen: true, asked: 2 });
    expect([win.index(), win.address()]).toEqual([3, '/?person=101']);

    one.canClose = true;
    await back();
    expect(one.isOpen).toBe(false);
    expect([win.index(), win.address()]).toEqual([2, '/?person=101']);
    route.closePanel();
    await wait();
    expect([win.index(), win.address()]).toEqual([1, '/']);
  });

  it('a refusing dialog brings its address back when several steps were taken at once', async () => {
    const { win, route, wait, back } = await open('/week');
    route.navigate('/');
    route.openPerson('101');
    const one = dialog(route);
    await wait();
    one.canClose = false;
    await back(3);
    expect(win.address()).toBe('/?person=101');
    one.close();
    route.closePanel();
    await wait();
    expect(win.address()).toBe('/');
  });

  it('what is asked while the history is on its way back comes after it', async () => {
    const { win, route, wait } = await open('/');
    route.openList('stuck');
    route.openPerson('101');
    route.closePanel();
    route.navigate('/leaves');
    expect(win.address()).toBe('/?person=101');
    await wait();
    expect(win.entries.map((entry) => entry.url)).toEqual(['/', '/leaves']);
    expect(win.address()).toBe('/leaves');
  });

  it('the browser does not scroll on the way back to what is under a window, and does again between screens', async () => {
    const { win, route, wait, back } = await open('/');
    const modes = () => win.entries.map((entry) => entry.scroll);
    route.openList('stuck');
    route.openPerson('101');
    const one = dialog(route);
    await wait();
    expect(modes()).toEqual(['manual', 'manual', 'manual', 'auto']);
    one.close();
    await wait();
    expect(modes().slice(0, 3)).toEqual(['manual', 'manual', 'auto']);
    await back();
    expect(modes().slice(0, 2)).toEqual(['manual', 'auto']);
    route.closePanel();
    route.navigate('/leaves'); // in the same moment
    await wait();
    expect(modes()).toEqual(['auto', 'auto']);
  });

  it('what is opened from a dialog above a dialog takes the place of both', async () => {
    const { win, route, wait } = await open('/');
    const all = [dialog(route), dialog(route)];
    await wait();
    for (const one of all) one.close();
    route.navigate('/settings');
    await wait();
    expect(win.entries.map((entry) => [entry.url, entry.scroll])).toEqual([['/', 'auto'], ['/settings', 'auto']]);
  });

  it('a dialog that opens as another closes takes over its entry', async () => {
    const { win, route, wait } = await open('/');
    const one = dialog(route);
    await wait();
    one.close();
    const two = dialog(route);
    await wait();
    expect(two.isOpen).toBe(true);
    expect([win.index(), win.entries.length]).toEqual([1, 2]);
    two.close();
    await wait();
    expect(win.index()).toBe(0);
  });

  it('does not wait for ever when the browser has nowhere to go back to', async () => {
    const { win, route } = await open('/');
    win.history.replaceState({ up: 1 }, '', '/?person=101'); // as in a tab that lost its history
    route.openPerson('102');
    win.history.go = () => {};
    route.closePanel();
    route.navigate('/leaves');
    await vi.advanceTimersByTimeAsync(3000);
    expect(win.address()).toBe('/leaves');
  });
});
