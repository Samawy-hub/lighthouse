import { cairoDay, cairoMinutes, weekday } from '../../rules/time.js';

const DAYS_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const DAYS_LONG = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
export const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MONTHS_LONG = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

function parseDayParts(day) {
  if (typeof day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return null;
  const [y, m, d] = day.split('-').map(Number);
  return { y, m, d };
}

function dayNumber(day) {
  const p = parseDayParts(day);
  if (!p) return null;
  return Date.UTC(p.y, p.m - 1, p.d) / 86_400_000;
}

export function formatHM(minutes) {
  if (minutes == null || !Number.isFinite(minutes)) return '?';
  const m = Math.max(0, Math.round(minutes));
  const h = Math.floor(m / 60);
  const rem = m % 60;
  if (h > 0) return rem ? `${h}h ${String(rem).padStart(2, '0')}m` : `${h}h`;
  return rem ? `${rem}m` : '0h';
}

export function clockFromMinutes(totalMinutes) {
  if (totalMinutes == null || !Number.isFinite(totalMinutes)) return '?';
  const m = Math.max(0, Math.round(totalMinutes));
  const h = Math.floor(m / 60);
  const rem = m % 60;
  return `${h}:${String(rem).padStart(2, '0')}`;
}

export function formatClock(ms) {
  if (ms == null || !Number.isFinite(ms)) return '?';
  return clockFromMinutes(cairoMinutes(ms));
}

export function weekdayShort(day) {
  if (!parseDayParts(day)) return '?';
  return DAYS_SHORT[weekday(day)];
}

export function formatDayShort(day) {
  const p = parseDayParts(day);
  if (!p) return '?';
  return `${DAYS_SHORT[weekday(day)]} ${p.d} ${MONTHS_SHORT[p.m - 1]}`;
}

/** Without the weekday: 24 Dec. */
export function formatDateMonth(day) {
  const p = parseDayParts(day);
  return p ? `${p.d} ${MONTHS_SHORT[p.m - 1]}` : '?';
}

export function formatDayLong(day) {
  const p = parseDayParts(day);
  if (!p) return '?';
  return `${DAYS_LONG[weekday(day)]}, ${p.d} ${MONTHS_LONG[p.m - 1]}`;
}

export function formatDateRange(from, to) {
  const a = parseDayParts(from);
  const b = parseDayParts(to);
  if (!a || !b) return '?';
  if (from === to) return formatDayShort(from);
  const startPart =
    a.m === b.m && a.y === b.y
      ? `${DAYS_SHORT[weekday(from)]} ${a.d}`
      : `${DAYS_SHORT[weekday(from)]} ${a.d} ${MONTHS_SHORT[a.m - 1]}`;
  return `${startPart} to ${formatDayShort(to)}`;
}

export function formatAgo(atMs, nowMs) {
  if (atMs == null || !Number.isFinite(atMs) || !Number.isFinite(nowMs)) return '';
  const diffMin = Math.max(0, Math.floor((nowMs - atMs) / 60_000));
  if (diffMin < 1) return 'just now';
  if (diffMin < 60) return `${diffMin} min ago`;
  const hours = Math.floor(diffMin / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  return `${days}d ago`;
}

export function formatDays(n) {
  if (n == null || !Number.isFinite(n)) return '?';
  return `${n} ${n === 1 ? 'day' : 'days'}`;
}

/** How long something waits: `days` are working days since `since`, and not `exact` means it can be longer. */
export function formatWait({ since, exact, days }) {
  if (since == null) return '?';
  if (!exact) return `since at least ${formatDateMonth(cairoDay(since))}`;
  return days === 0 ? 'Today' : formatDays(days);
}

export function formatDue(dueDay, todayDay, isService = false) {
  if (!dueDay) return '';
  const d = dayNumber(dueDay);
  const t = dayNumber(todayDay);
  if (d == null || t == null) return '';
  const diff = t - d;
  if (diff === 0) return 'Due today';
  if (diff > 0) return `${formatDays(diff)} late`;
  return `${isService ? 'Project due ' : 'Due '}${formatDayShort(dueDay)}`;
}

export function formatNames(list) {
  if (!Array.isArray(list) || list.length === 0) return '';
  if (list.length === 1) return list[0];
  return `${list.slice(0, -1).join(', ')} and ${list[list.length - 1]}`;
}

export function formatFew(list, narrow = false) {
  if (!Array.isArray(list) || list.length === 0) return '';
  if (narrow && list.length > 2) return `${list[0]} and ${list.length - 1} more`;
  if (list.length < 4) return formatNames(list);
  return `${list[0]}, ${list[1]} and ${list.length - 2} more`;
}

export function initialsOf(name) {
  const clean = String(name || '').trim();
  if (!clean) return '?';
  const parts = clean.split(/\s+/);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
  }
  return clean.slice(0, 2).toUpperCase();
}
