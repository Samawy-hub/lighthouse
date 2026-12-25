import { cairoDay, dayStart, addDays, weekday, weekStart, eachDay } from './time.js';

const MS_PER_MINUTE = 60_000;

export function isWorkDay(day, s) {
  if (!s.hours.workDays.includes(weekday(day))) return false;
  if (Array.isArray(s.holidays) && s.holidays.some((h) => h.day === day)) return false;
  return true;
}

export function dayShare(day, s) {
  const workDayCount = s.hours.workDays.length;
  if (workDayCount === 0) return 0;
  const ram = s.ramadan;
  const inRamadan = Boolean(
    ram && ram.on && ram.from && ram.to && ram.from <= ram.to && day >= ram.from && day <= ram.to,
  );
  const weekly = inRamadan ? ram.weekly : s.hours.weekly;
  return Math.round((weekly * 60) / workDayCount);
}

export function weekTarget(week, leaveDays, s) {
  const start = weekStart(week);
  const days = eachDay(start, addDays(start, 6));
  let total = 0;
  for (const day of days) {
    if (isWorkDay(day, s) && !(leaveDays && leaveDays.has(day))) {
      total += dayShare(day, s);
    }
  }
  return total;
}

export function minutesByDay(entries, now) {
  const msByUser = new Map();
  for (const entry of entries || []) {
    if (!entry || entry.user == null || entry.user === '') continue;
    const start = entry.start;
    const end = entry.end == null ? now : entry.end;
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) continue;

    const user = String(entry.user);
    let userDays = msByUser.get(user);
    if (!userDays) {
      userDays = new Map();
      msByUser.set(user, userDays);
    }
    let cursor = start;
    let day = cairoDay(cursor);
    while (cursor < end) {
      const nextDay = addDays(day, 1);
      const boundary = dayStart(nextDay);
      const sliceEnd = boundary < end ? boundary : end;
      userDays.set(day, (userDays.get(day) || 0) + (sliceEnd - cursor));
      cursor = sliceEnd;
      day = nextDay;
    }
  }

  const out = {};
  for (const [user, userDays] of msByUser) {
    const mins = {};
    let hasAny = false;
    for (const [day, ms] of userDays) {
      const m = Math.floor(ms / MS_PER_MINUTE);
      if (m > 0) {
        mins[day] = m;
        hasAny = true;
      }
    }
    if (hasAny) out[user] = mins;
  }
  return out;
}

export function behind({ today, done, leaveDays }, s) {
  if (leaveDays && leaveDays.has(today)) return 0;

  const start = weekStart(today);
  const days = eachDay(start, addDays(start, 6));
  const doneMap = done || {};

  let finishedTarget = 0;
  let doneBeforeToday = 0;
  let doneThisWeek = 0;

  for (const day of days) {
    const worked = doneMap[day] || 0;
    if (day < today) {
      doneBeforeToday += worked;
      if (isWorkDay(day, s) && !(leaveDays && leaveDays.has(day))) {
        finishedTarget += dayShare(day, s);
      }
    }
    if (day <= today) {
      doneThisWeek += worked;
    }
  }

  const target = weekTarget(start, leaveDays, s);
  const shortfall = Math.min(finishedTarget - doneBeforeToday, target - doneThisWeek);
  return shortfall >= 60 ? shortfall : 0;
}
