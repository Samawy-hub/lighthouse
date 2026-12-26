import { describe, it, expect } from 'vitest';
import { DEFAULT_SETTINGS } from '../../rules/settings.js';
import {
  buildAxis,
  axisTicks,
  filterOf,
  normalizeSearch,
  matchesSearch,
  stateMeta,
} from './axis.js';

describe('today axis and search helpers', () => {
  it('stretches axis for early start and produces evenly spaced ticks', () => {
    const ax = buildAxis([{ a: 410, b: 810 }], 480, 1080);
    expect(ax.a).toBe(360); // 6:00
    expect(ax.b).toBeGreaterThanOrEqual(1080);
    expect(ax.at(ax.a)).toBe(0);
    expect(ax.at(ax.b)).toBe(100);
    const ticks = axisTicks(ax, 6);
    expect(ticks[0]).toBe(ax.a);
    expect(ticks[ticks.length - 1]).toBe(ax.b);
    expect(ticks.length).toBeLessThanOrEqual(6);
  });

  it('matches English word starts and Arabic normalized substrings', () => {
    expect(normalizeSearch('أوراق الميناء')).toBe('اوراق الميناء');
    expect(matchesSearch('salt', ['The Salt Lantern'])).toBe(true);
    expect(matchesSearch('alt', ['The Salt Lantern'])).toBe(false);
    expect(matchesSearch('الرياح', ['دفتر الرياح البعيدة'])).toBe(true);
    expect(matchesSearch('client feedback', ['Applying Client Feedback'])).toBe(true);
  });

  it('derives state colors and break durations cleanly', () => {
    const now = Date.parse('2026-12-24T11:30:00Z');
    expect(stateMeta({ state: 'working' }, now)).toEqual({
      label: 'Working',
      color: 'var(--work)',
      pill: 'Working',
    });
    expect(stateMeta({ state: 'none', red: false }, now).color).toBe('var(--off)');
    expect(stateMeta({ state: 'none', red: true }, now).color).toBe('var(--none)');
    expect(stateMeta({ state: 'break', lastAt: now - 25 * 60_000 }, now).pill).toBe('On break, 25m');
    expect(stateMeta({ state: 'leave', alsoTimer: true }, now).pill).toBe('On leave · timer');
    expect(stateMeta({ state: null }, now).pill).toBe('Not known');
  });

  it('shows when a timer stopped, in the colour of On break and under its filter', () => {
    const now = Date.parse('2026-12-24T09:02:00Z');
    expect(stateMeta({ state: 'stopped', lastAt: Date.parse('2026-12-24T09:00:00Z') }, now)).toEqual({
      label: 'Stopped',
      color: 'var(--break)',
      pill: 'Stopped 11:00',
    });
    expect(['stopped', 'break', 'working', 'finished', null].map(filterOf)).toEqual(['break', 'break', 'working', 'finished', null]);
  });

  it('gives a break no minutes until there is one', () => {
    const now = Date.parse('2026-12-24T11:30:00Z');
    const pillAfter = (ms) => stateMeta({ state: 'break', lastAt: now - ms }, now).pill;
    expect(pillAfter(-20_000)).toBe('On break');
    expect(pillAfter(0)).toBe('On break');
    expect(pillAfter(59_999)).toBe('On break');
    expect(pillAfter(60_000)).toBe('On break, 1m');
  });
});
