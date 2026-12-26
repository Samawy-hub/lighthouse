import { describe, it, expect } from 'vitest';
import { withDefaults } from '../settings.js';
import { dayStart } from '../time.js';
import { liveState } from '../live.js';

const base = withDefaults();

// 2026-12-20 is Sunday (working day, winter UTC+2); 2026-12-25 is Friday (day off).
const sun = (hh, mm, ss = 0, ms = 0) =>
  dayStart('2026-12-20') + ((hh * 60 + mm) * 60 + ss) * 1000 + ms;
const fri = (hh, mm, ss = 0, ms = 0) =>
  dayStart('2026-12-25') + ((hh * 60 + mm) * 60 + ss) * 1000 + ms;

const entry = (start, end, id = 'e1') => ({
  id,
  user: '101',
  start,
  end,
  task: null,
});

describe('liveState', () => {
  it('returns working when a timer is running', () => {
    const start = sun(9, 0);
    const now = sun(10, 15);
    expect(liveState({ now, entries: [entry(start, null)], onLeave: false }, base)).toEqual({
      state: 'working',
      alsoTimer: false,
      red: false,
      firstAt: start,
      lastAt: null,
    });
  });

  it('returns stopped when last timer stopped 4:59 ago', () => {
    const start = sun(9, 0);
    const end = sun(10, 0);
    const now = sun(10, 4, 59);
    expect(liveState({ now, entries: [entry(start, end)], onLeave: false }, base)).toEqual({
      state: 'stopped',
      alsoTimer: false,
      red: false,
      firstAt: start,
      lastAt: end,
    });
  });

  it('returns break when last timer stopped exactly 5:00 ago', () => {
    const start = sun(9, 0);
    const end = sun(10, 0);
    const now = sun(10, 5, 0);
    expect(liveState({ now, entries: [entry(start, end)], onLeave: false }, base)).toEqual({
      state: 'break',
      alsoTimer: false,
      red: false,
      firstAt: start,
      lastAt: end,
    });
  });

  it('returns break when last timer stopped 59:59 ago', () => {
    const start = sun(9, 0);
    const end = sun(10, 0);
    const now = sun(10, 59, 59);
    expect(liveState({ now, entries: [entry(start, end)], onLeave: false }, base)).toEqual({
      state: 'break',
      alsoTimer: false,
      red: false,
      firstAt: start,
      lastAt: end,
    });
  });

  it('returns finished when last timer stopped exactly 60:00 ago', () => {
    const start = sun(9, 0);
    const end = sun(10, 0);
    const now = sun(11, 0, 0);
    expect(liveState({ now, entries: [entry(start, end)], onLeave: false }, base)).toEqual({
      state: 'finished',
      alsoTimer: false,
      red: false,
      firstAt: start,
      lastAt: end,
    });
  });

  it('compares gap in milliseconds using settings.live limits', () => {
    const custom = withDefaults({ live: { breakAfter: 10, finishedAfter: 90 } });
    const start = sun(9, 0);
    const end = sun(10, 0);
    expect(
      liveState({ now: end + 10 * 60_000 - 1, entries: [entry(start, end)], onLeave: false }, custom)
        .state,
    ).toBe('stopped');
    expect(
      liveState({ now: end + 10 * 60_000, entries: [entry(start, end)], onLeave: false }, custom)
        .state,
    ).toBe('break');
    expect(
      liveState({ now: end + 90 * 60_000 - 1, entries: [entry(start, end)], onLeave: false }, custom)
        .state,
    ).toBe('break');
    expect(
      liveState({ now: end + 90 * 60_000, entries: [entry(start, end)], onLeave: false }, custom)
        .state,
    ).toBe('finished');
  });

  it('returns stopped the moment a timer stops, and working again with a new timer', () => {
    const start = sun(9, 0);
    const end = sun(10, 0);
    const stateOf = (entries, now) => liveState({ now, entries, onLeave: false }, base).state;
    expect(stateOf([entry(start, null)], end)).toBe('working');
    expect(stateOf([entry(start, end)], end)).toBe('stopped');
    expect(stateOf([entry(start, end), entry(end + 60_000, null, 'e2')], end + 60_000)).toBe('working');
  });

  it('never returns stopped with breakAfter 0: on break at once', () => {
    const atOnce = withDefaults({ live: { breakAfter: 0 } });
    const end = sun(10, 0);
    const stateAt = (now) => liveState({ now, entries: [entry(sun(9, 0), end)], onLeave: false }, atOnce).state;
    expect(stateAt(end)).toBe('break');
    expect(stateAt(end + 1)).toBe('break');
    expect(stateAt(end + 60 * 60_000 - 1)).toBe('break');
    expect(stateAt(end + 60 * 60_000)).toBe('finished');
  });

  it('counts an end slightly in the future as just ended, also with breakAfter 0', () => {
    const now = sun(10, 0);
    const entries = [entry(sun(9, 0), now + 20_000)];
    expect(liveState({ now, entries, onLeave: false }, base)).toMatchObject({ state: 'stopped', lastAt: now + 20_000 });
    const atOnce = withDefaults({ live: { breakAfter: 0 } });
    expect(liveState({ now, entries, onLeave: false }, atOnce).state).toBe('break');
  });

  it('returns none and not red before hours.from and at from+59', () => {
    // Default hours.from = 480 (08:00), so red starts at 540 (09:00)
    expect(liveState({ now: sun(7, 30), entries: [], onLeave: false }, base)).toEqual({
      state: 'none',
      alsoTimer: false,
      red: false,
      firstAt: null,
      lastAt: null,
    });
    expect(liveState({ now: sun(8, 59, 59), entries: [], onLeave: false }, base)).toEqual({
      state: 'none',
      alsoTimer: false,
      red: false,
      firstAt: null,
      lastAt: null,
    });
  });

  it('returns none and red at hours.from+60', () => {
    expect(liveState({ now: sun(9, 0), entries: [], onLeave: false }, base)).toEqual({
      state: 'none',
      alsoTimer: false,
      red: true,
      firstAt: null,
      lastAt: null,
    });
  });

  it('returns off with no timer on Friday or on a listed holiday', () => {
    expect(liveState({ now: fri(11, 0), entries: [], onLeave: false }, base)).toEqual({
      state: 'off',
      alsoTimer: false,
      red: false,
      firstAt: null,
      lastAt: null,
    });

    const holidaySettings = withDefaults({
      holidays: [{ day: '2026-12-20', name: 'Winter Holiday' }],
    });
    expect(liveState({ now: sun(11, 0), entries: [], onLeave: false }, holidaySettings)).toEqual({
      state: 'off',
      alsoTimer: false,
      red: false,
      firstAt: null,
      lastAt: null,
    });
  });

  it('returns leave with alsoTimer true only when a timer is running now', () => {
    const runningStart = sun(9, 30);
    expect(
      liveState({ now: sun(10, 0), entries: [entry(runningStart, null)], onLeave: true }, base),
    ).toEqual({
      state: 'leave',
      alsoTimer: true,
      red: false,
      firstAt: runningStart,
      lastAt: null,
    });

    const stoppedStart = sun(9, 0);
    const stoppedEnd = sun(9, 58);
    expect(
      liveState(
        { now: sun(10, 0), entries: [entry(stoppedStart, stoppedEnd)], onLeave: true },
        base,
      ),
    ).toEqual({
      state: 'leave',
      alsoTimer: false,
      red: false,
      firstAt: stoppedStart,
      lastAt: stoppedEnd,
    });

    expect(liveState({ now: sun(10, 0), entries: [], onLeave: true }, base)).toEqual({
      state: 'leave',
      alsoTimer: false,
      red: false,
      firstAt: null,
      lastAt: null,
    });
  });

  it('returns break when on break on a Friday', () => {
    const start = fri(9, 0);
    const end = fri(10, 0);
    const now = fri(10, 15);
    expect(liveState({ now, entries: [entry(start, end)], onLeave: false }, base)).toEqual({
      state: 'break',
      alsoTimer: false,
      red: false,
      firstAt: start,
      lastAt: end,
    });
  });

  it('keeps real firstAt before midnight for a timer running since yesterday', () => {
    const yesterdayStart = Date.parse('2026-12-19T15:05Z'); // 2026-12-19 17:05 Cairo
    const now = sun(9, 0);
    expect(
      liveState({ now, entries: [entry(yesterdayStart, null)], onLeave: false }, base),
    ).toEqual({
      state: 'working',
      alsoTimer: false,
      red: false,
      firstAt: yesterdayStart,
      lastAt: null,
    });
  });

  it('ignores an entry that ended yesterday (or right at midnight)', () => {
    const yStart = Date.parse('2026-12-19T08:00Z');
    const yEnd = Date.parse('2026-12-19T16:00Z');
    const midnight = dayStart('2026-12-20');
    const now = sun(9, 30);

    expect(
      liveState(
        {
          now,
          entries: [entry(yStart, yEnd, 'e1'), entry(yEnd, midnight, 'e2')],
          onLeave: false,
        },
        base,
      ),
    ).toEqual({
      state: 'none',
      alsoTimer: false,
      red: true,
      firstAt: null,
      lastAt: null,
    });
  });

  it('tracks firstAt across multiple entries and lastAt as the latest ended entry', () => {
    const e1 = entry(sun(8, 30), sun(9, 15), 'e1');
    const e2 = entry(sun(9, 30), sun(10, 0), 'e2');
    const e3 = entry(sun(10, 10), null, 'e3');
    // Unsorted order to ensure min/max rather than array index assumptions
    expect(liveState({ now: sun(10, 20), entries: [e3, e1, e2], onLeave: false }, base)).toEqual({
      state: 'working',
      alsoTimer: false,
      red: false,
      firstAt: sun(8, 30),
      lastAt: sun(10, 0),
    });
  });
});
