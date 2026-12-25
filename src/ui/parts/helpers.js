/** Small things several screens need. */

import { addDays, weekStart } from '../../rules/time.js';
import { isWorkDay } from '../../rules/hours.js';

const NO_RETRY_CODES = new Set(['key_refused', 'not_set_up', 'refused', 'signed_out']);

const PRIORITIES = {
  urgent: ['Urgent', 'var(--none)'],
  high: ['High', 'light-dark(#946200,#ffcc00)'],
  normal: ['Normal', 'var(--mut)'],
  low: ['Low', 'var(--mut)'],
};

/** For `lang`: a message in Arabic is read aloud as Arabic. */
export function langOf(text) {
  return /[\u0600-\u06FF]/.test(text) ? 'ar' : undefined;
}

export function canOfferRetry(status, signedOut) {
  if (signedOut) return false;
  for (const entry of Object.values(status || {})) {
    if (NO_RETRY_CODES.has(entry?.code)) return false;
  }
  return true;
}

/** The colour of each status, by `list key + \0 + status in small letters`. */
export function buildListStatusColors(lists) {
  const map = new Map();
  for (const [listKey, meta] of Object.entries(lists || {})) {
    for (const s of meta?.statuses || []) {
      if (s?.status && s?.color) {
        map.set(`${listKey}\0${s.status.toLowerCase()}`, s.color);
      }
    }
  }
  return map;
}

/** [name, colour] of a ClickUp priority, or null. */
export function priorityInfo(raw) {
  if (!raw) return null;
  return PRIORITIES[String(raw).trim().toLowerCase()] || null;
}

/** The last working day before today in the same week, or null. */
export function previousWorkDayInWeek(today, settings) {
  const start = weekStart(today);
  let d = addDays(today, -1);
  while (d >= start) {
    if (isWorkDay(d, settings)) return d;
    d = addDays(d, -1);
  }
  return null;
}
