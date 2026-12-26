import { cairoDay, cairoMinutes, dayStart, addDays } from './time.js';
import { isWorkDay } from './hours.js';

const MS_PER_MINUTE = 60_000;

export function liveState({ now, entries, onLeave }, s) {
  const today = cairoDay(now);
  const todayStart = dayStart(today);
  const tomorrowStart = dayStart(addDays(today, 1));

  let firstAt = null;
  let lastAt = null;
  let hasRunning = false;

  for (const entry of entries || []) {
    if (!entry || !Number.isFinite(entry.start)) continue;
    const { start, end } = entry;

    if (end == null) {
      if (start >= tomorrowStart) continue;
      hasRunning = true;
    } else {
      if (!Number.isFinite(end) || end < start) continue;
      // An entry touches today's Cairo day only if some part of [start, end) falls inside it.
      if (end <= todayStart || start >= tomorrowStart) continue;
      if (lastAt === null || end > lastAt) lastAt = end;
    }

    if (firstAt === null || start < firstAt) firstAt = start;
  }

  if (onLeave) {
    return {
      state: 'leave',
      alsoTimer: hasRunning,
      red: false,
      firstAt,
      lastAt,
    };
  }

  if (hasRunning) {
    return {
      state: 'working',
      alsoTimer: false,
      red: false,
      firstAt,
      lastAt,
    };
  }

  if (lastAt !== null) {
    const gapMs = Math.max(0, now - lastAt); // the clocks of ClickUp and the device differ a little
    const breakMs = s.live.breakAfter * MS_PER_MINUTE;
    const finishedMs = s.live.finishedAfter * MS_PER_MINUTE;

    let state = 'finished';
    if (gapMs < breakMs) state = 'stopped';
    else if (gapMs < finishedMs) state = 'break';

    return {
      state,
      alsoTimer: false,
      red: false,
      firstAt,
      lastAt,
    };
  }

  if (!isWorkDay(today, s)) {
    return {
      state: 'off',
      alsoTimer: false,
      red: false,
      firstAt: null,
      lastAt: null,
    };
  }

  return {
    state: 'none',
    alsoTimer: false,
    red: cairoMinutes(now) >= s.hours.from + 60,
    firstAt: null,
    lastAt: null,
  };
}
