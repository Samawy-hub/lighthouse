import { cairoMinutes } from '../../rules/time.js';
import { formatClock, formatHM } from '../parts/format.js';

export const STATE_LABELS = {
  working: ['Working', 'work'],
  stopped: ['Stopped', 'break'],
  break: ['On break', 'break'],
  finished: ['Finished', 'off'],
  none: ['Not started', 'none'],
  leave: ['On leave', 'leave'],
  off: ['Day off', 'off'],
};

/** The People filter a state is under: who just stopped is with who is on break. */
export const filterOf = (state) => (state === 'stopped' ? 'break' : state);

export function segmentMinutes(seg, todayStart, tomorrowStart) {
  const a = seg.from <= todayStart ? 0 : cairoMinutes(seg.from);
  const b = seg.to >= tomorrowStart ? 1440 : cairoMinutes(seg.to);
  return { a, b: Math.max(a, b), task: seg.task };
}

export function buildAxis(segments, from = 480, to = 1080) {
  let a = Math.min(from, ...segments.map((x) => Math.floor(x.a / 60) * 60));
  const b = Math.max(to, ...segments.map((x) => Math.ceil(x.b / 60) * 60));
  const step = [120, 180, 240].find((t) => Math.ceil((b - a) / t) < 6) || 240;
  const range = Math.max(60, Math.ceil((b - a) / step) * step);
  a = Math.max(0, Math.min(a, 1440 - range));
  return {
    a,
    b: a + range,
    at: (m) => ((m - a) / range) * 100,
  };
}

export function axisTicks(ax, max) {
  const range = ax.b - ax.a;
  const out = [];
  let step = 60;
  while (step < range && (range % step !== 0 || range / step >= max)) {
    step += 60;
  }
  for (let m = ax.a; m <= ax.b; m += step) {
    out.push(m);
  }
  return out;
}

export function normalizeSearch(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/[\u064b-\u0652\u0640]/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

export function matchesSearch(query, fields) {
  const k = normalizeSearch(query);
  if (!k) return false;
  const needle = /[\u0600-\u06ff]/.test(k) ? k : ` ${k}`;
  return fields.some((field) => field && ` ${normalizeSearch(field)}`.includes(needle));
}

export function stateMeta(person, now) {
  const st = person?.state;
  if (!st || !STATE_LABELS[st]) {
    return { label: 'Not known', color: 'var(--off)', pill: 'Not known' };
  }
  const [label, tone] = STATE_LABELS[st];
  const color = st === 'none' && !person.red ? 'var(--off)' : `var(--${tone})`;
  let pill = label;
  if (st === 'stopped' && person.lastAt != null) {
    pill = `Stopped ${formatClock(person.lastAt)}`;
  } else if (st === 'break' && person.lastAt != null) {
    const mins = Math.floor((now - person.lastAt) / 60_000);
    if (mins >= 1) pill = `On break, ${formatHM(mins)}`;
  } else if (st === 'leave' && person.alsoTimer) {
    pill = 'On leave · timer';
  }
  return { label, color, pill };
}
