import { describe, it, expect } from 'vitest';
import { DEFAULT_SETTINGS } from '../../rules/settings.js';
import {
  buildAxis,
  axisTicks,
  normalizeSearch,
  matchesSearch,
  stateMeta,
  previousWorkDayInWeek,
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

  it('finds previous working day within the current week, skipping holidays and never crossing Sunday', () => {
    // 2026-12-20 is Sunday, 2026-12-24 is Thursday
    expect(previousWorkDayInWeek('2026-12-24', DEFAULT_SETTINGS)).toBe('2026-12-23');
    // Skip holiday on Wednesday 2026-12-23 -> lands on Tuesday 2026-12-22
    const withWedHoliday = {
      ...DEFAULT_SETTINGS,
      holidays: [{ day: '2026-12-23', name: 'Midweek Holiday' }],
    };
    expect(previousWorkDayInWeek('2026-12-24', withWedHoliday)).toBe('2026-12-22');
    // Sunday has no earlier day in this week -> null
    expect(previousWorkDayInWeek('2026-12-20', DEFAULT_SETTINGS)).toBeNull();
    // Monday when Sunday is a holiday -> no earlier work day in this week -> null
    const withSunHoliday = {
      ...DEFAULT_SETTINGS,
      holidays: [{ day: '2026-12-20', name: 'Sunday Holiday' }],
    };
    expect(previousWorkDayInWeek('2026-12-21', withSunHoliday)).toBeNull();
  });
});
