import { beforeEach, describe, expect, it, vi } from 'vitest';

// Just enough of React to call ModelProvider again and again as React does.
const hooks = vi.hoisted(() => ({ slots: [], at: 0, wake: vi.fn() }));
const same = (a, b) => a !== undefined && a.length === b.length && a.every((one, i) => Object.is(one, b[i]));

vi.mock('react', () => {
  const slot = (first) => {
    const i = hooks.at;
    hooks.at += 1;
    hooks.slots[i] ??= first();
    return hooks.slots[i];
  };
  const useMemo = (make, deps) => {
    const own = slot(() => ({}));
    if (!same(own.deps, deps)) Object.assign(own, { deps, value: make() });
    return own.value;
  };
  const useState = (first) => {
    const own = slot(() => ({ value: first }));
    return [own.value, (next) => { own.value = typeof next === 'function' ? next(own.value) : next; }];
  };
  const useEffect = (run, deps) => {
    const own = slot(() => ({}));
    if (same(own.deps, deps)) return;
    own.end?.();
    Object.assign(own, { deps, end: run() });
  };
  const useSyncExternalStore = (subscribe, read) => {
    useEffect(() => subscribe(hooks.wake), [subscribe]);
    return read();
  };
  const react = { useSyncExternalStore, createContext: () => ({}), useContext: () => null, createElement: (_type, props) => props.value, useMemo, useState, useEffect };
  return { ...react, default: react };
});
vi.mock('../../useData.js', () => ({ useData: () => page.answer }));
vi.mock('../../../model/team.js', () => ({ teamModel: vi.fn(() => page.team) }));
vi.mock('../../../model/books.js', () => ({ booksModel: vi.fn(() => ({})) }));

import { clock } from '../../../data/clock.js';
import { booksModel } from '../../../model/books.js';
import { teamModel } from '../../../model/team.js';
import { ModelProvider } from '../../useModel.js';

const START = Date.parse('2026-12-24T11:30:00Z');
const page = { answer: null, team: [] };

const data = { store: { settings: {} } };
const answer = (at, one = data) => ({ data: one, status: { timers: { at } }, signedOut: false, retry() {} });
const render = () => {
  hooks.at = 0;
  return ModelProvider({ children: null });
};

describe('when the models are computed', () => {
  let visibility;
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(START);
    hooks.slots = [];
    vi.clearAllMocks();
    clock.hear(START);
    visibility = [];
    vi.stubGlobal('document', { visibilityState: 'visible', addEventListener: (_name, fn) => visibility.push(fn), removeEventListener() {} });
    vi.stubGlobal('window', { setInterval, clearInterval });
    page.team = [{ state: 'finished' }];
    page.answer = answer(START);
    return () => { vi.unstubAllGlobals(); vi.useRealTimers(); };
  });
  const runs = () => [teamModel.mock.calls.length, booksModel.mock.calls.length];

  it('an answer without news computes nothing, and the time stands', () => {
    const { now, team } = render();
    for (let i = 1; i <= 5; i += 1) {
      vi.setSystemTime(START + i * 6000);
      page.answer = answer(START + i * 6000); // only the status is new
      expect(render()).toMatchObject({ now });
      expect(render().team).toBe(team);
    }
    expect(runs()).toEqual([1, 1]);
    vi.setSystemTime(START + 36_000);
    page.answer = answer(START + 36_000, { ...data });
    expect(render().now).toBe(START + 36_000);
    expect(runs()).toEqual([2, 2]);
  });

  it('an answer that corrects the clock moves the time at once, without new data', () => {
    render();
    clock.hear(START + 3_600_000);
    expect(hooks.wake).toHaveBeenCalledTimes(1); // React draws again
    expect(render().now).toBe(START + 3_600_000);
    expect(runs()).toEqual([2, 2]);
    vi.advanceTimersByTime(60_000);
    expect(render().now).toBe(START + 3_660_000); // the server's, not the device's
  });

  it('nobody at work: the time moves once a minute', () => {
    render();
    vi.advanceTimersByTime(59_000);
    render();
    expect(runs()).toEqual([1, 1]);
    vi.advanceTimersByTime(1000);
    expect(render().now).toBe(START + 60_000);
    expect(runs()).toEqual([2, 2]);
  });

  for (const person of [{ state: 'working' }, { state: 'stopped' }, { state: 'break' }, { state: 'leave', alsoTimer: true }]) {
    it(`${JSON.stringify(person)}: every 10 s, and the books still once a minute`, () => {
      page.team = [{ state: 'finished' }, person];
      render();
      for (let i = 0; i < 6; i += 1) {
        vi.advanceTimersByTime(10_000);
        render();
      }
      expect(runs()).toEqual([7, 2]);
    });
  }

  it('stands still while hidden, and moves at once when visible again', () => {
    page.team = [{ state: 'working' }];
    render();
    document.visibilityState = 'hidden';
    visibility.at(-1)();
    vi.advanceTimersByTime(600_000);
    expect(render().now).toBe(START);
    document.visibilityState = 'visible';
    visibility.at(-1)();
    expect(render().now).toBe(START + 600_000);
    vi.advanceTimersByTime(10_000);
    expect(render().now).toBe(START + 610_000);
  });
});
