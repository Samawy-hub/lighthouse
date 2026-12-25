// Reused single formatter: creating Intl.DateTimeFormat per call is too slow for the Worker 10 ms budget.
const CAIRO_FMT = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Africa/Cairo',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
});

const MS_PER_MINUTE = 60_000;
const MS_PER_HOUR = 3_600_000;

function cairoParts(ms) {
  let year = '';
  let month = '';
  let day = '';
  let hour = 0;
  let minute = 0;
  let second = 0;
  for (const part of CAIRO_FMT.formatToParts(ms)) {
    if (part.type === 'year') year = part.value;
    else if (part.type === 'month') month = part.value;
    else if (part.type === 'day') day = part.value;
    else if (part.type === 'hour') hour = Number(part.value) % 24;
    else if (part.type === 'minute') minute = Number(part.value);
    else if (part.type === 'second') second = Number(part.value);
  }
  return { day: `${year}-${month}-${day}`, hour, minute, second };
}

function parseDay(day) {
  const [y, m, d] = day.split('-').map(Number);
  return [y, m, d];
}

function formatUtcDay(ms) {
  const dt = new Date(ms);
  const y = String(dt.getUTCFullYear()).padStart(4, '0');
  const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const d = String(dt.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function cairoDay(ms) {
  return cairoParts(ms).day;
}

export function cairoMinutes(ms) {
  const { hour, minute } = cairoParts(ms);
  return hour * 60 + minute;
}

export function dayStart(day) {
  const [y, m, d] = parseDay(day);
  const utcMid = Date.UTC(y, m - 1, d);

  // Fast path covers standard UTC+2, summer UTC+3, and midnight DST jumps in 2-3 formatter calls.
  const t = utcMid - 2 * MS_PER_HOUR;
  const p = cairoParts(t);
  if (p.day === day) {
    const offsetSec = (p.hour * 60 + p.minute) * 60 + p.second;
    if (offsetSec === 0) {
      if (cairoDay(t - 1) !== day) return t;
    } else {
      const earlier = t - offsetSec * 1000;
      if (cairoDay(earlier) === day && cairoDay(earlier - 1) !== day) return earlier;
      // On spring-forward Friday 00:00 does not exist, so t (01:00) is the first instant of the day.
      if (cairoDay(earlier) !== day && cairoDay(t - 1) !== day) return t;
    }
  }

  // General fallback for any unusual offset or transition.
  let lo = utcMid - 14 * MS_PER_HOUR;
  let hi = utcMid + 14 * MS_PER_HOUR;
  while (hi - lo > 1000) {
    const mid = Math.floor((lo + hi) / 2000) * 1000;
    if (cairoDay(mid) >= day) hi = mid;
    else lo = mid;
  }
  return hi;
}

export function addDays(day, n) {
  const [y, m, d] = parseDay(day);
  return formatUtcDay(Date.UTC(y, m - 1, d + n));
}

export function weekday(day) {
  const [y, m, d] = parseDay(day);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

export function weekStart(day) {
  return addDays(day, -weekday(day));
}

export function eachDay(from, to) {
  if (from > to) return [];
  const [fy, fm, fd] = parseDay(from);
  const [ty, tm, td] = parseDay(to);
  const endMs = Date.UTC(ty, tm - 1, td);
  const out = [];
  for (let offset = 0; ; offset += 1) {
    const cur = Date.UTC(fy, fm - 1, fd + offset);
    if (cur > endMs) break;
    out.push(formatUtcDay(cur));
  }
  return out;
}

export function splitByDay(startMs, endMs) {
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) return [];

  const totalMin = Math.floor((endMs - startMs) / MS_PER_MINUTE);
  if (totalMin <= 0) return [];

  const slices = [];
  let cursor = startMs;
  let day = cairoDay(cursor);
  while (cursor < endMs) {
    const nextDay = addDays(day, 1);
    const boundary = dayStart(nextDay);
    const sliceEnd = boundary < endMs ? boundary : endMs;
    const ms = sliceEnd - cursor;
    slices.push({
      day,
      minutes: Math.floor(ms / MS_PER_MINUTE),
      rem: ms % MS_PER_MINUTE,
    });
    cursor = sliceEnd;
    day = nextDay;
  }

  // Distribute any sub-minute remainder across midnight so a whole-minute entry never loses a minute.
  let leftover = totalMin - slices.reduce((sum, s) => sum + s.minutes, 0);
  if (leftover > 0) {
    const order = slices.map((s, i) => ({ i, rem: s.rem })).sort((a, b) => b.rem - a.rem || a.i - b.i);
    for (let k = 0; k < leftover && k < order.length; k += 1) {
      slices[order[k].i].minutes += 1;
    }
  }

  return slices.filter((s) => s.minutes > 0).map(({ day: d, minutes }) => ({ day: d, minutes }));
}
