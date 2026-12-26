import { cairoDay, addDays } from './time.js';
import { isWorkDay } from './hours.js';

const ALWAYS_OPEN = new Set(['qc', 'author review']);
const FINISHED_STATUSES = new Set(['final', 'delivered', 'complete', 'closed']);
const PARKED_STATUSES = new Set(['backlog', 'blocked', 'hold']);

function norm(value) {
  return typeof value === 'string' ? value.trim().toLowerCase() : '';
}

function lookupLimit(limitMap, key) {
  if (!limitMap || typeof limitMap !== 'object' || !key) return null;
  for (const [k, v] of Object.entries(limitMap)) {
    if (norm(k) === key) {
      return typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : null;
    }
  }
  return null;
}

export function openStatuses(listStatuses, waiting = []) {
  const waitingSet = new Set((waiting || []).map(norm).filter(Boolean));
  const out = [];

  for (const item of listStatuses || []) {
    if (!item || typeof item.status !== 'string') continue;
    const name = norm(item.status);
    const type = norm(item.type);

    if (ALWAYS_OPEN.has(name)) {
      out.push(item.status);
      continue;
    }
    if (
      type === 'closed' ||
      type === 'done' ||
      FINISHED_STATUSES.has(name) ||
      waitingSet.has(name)
    ) {
      continue;
    }
    out.push(item.status);
  }

  return out;
}

/** Whether a task is one that can be stuck at all: a book or a service that is neither finished nor parked. */
function isMoving(task) {
  if (task?.listKind !== 'books' && task?.listKind !== 'services') return false;
  const status = norm(task.status);
  const statusType = norm(task.statusType);
  if (!ALWAYS_OPEN.has(status) && (statusType === 'closed' || statusType === 'done' || FINISHED_STATUSES.has(status))) {
    return false;
  }
  return !PARKED_STATUSES.has(status) && norm(task.action) !== 'on hold';
}

/** The working days a task may stay in the step it is in, or null when nothing limits it there. */
export function stepLimit(task, s) {
  if (!isMoving(task)) return null;
  return task.listKind === 'services'
    ? lookupLimit(s?.limits?.services, norm(task.action))
    : lookupLimit(s?.limits?.[task.listKey], norm(task.status));
}

/** The day itself, or the next working day: waiting begins there. */
function firstWorkDay(day, s) {
  let first = day;
  for (let guard = 0; !isWorkDay(first, s) && guard < 400; guard += 1) first = addDays(first, 1);
  return first;
}

/** How many working days came after `since`, or null when that is not known. */
export function workingDaysSince(since, today, s) {
  if (since == null || !Number.isFinite(since) || !s?.hours?.workDays?.length) return null;
  let days = 0;
  for (let d = addDays(firstWorkDay(cairoDay(since), s), 1); d <= today; d = addDays(d, 1)) {
    if (isWorkDay(d, s)) days += 1;
  }
  return days;
}

export function stuckInfo(task, { since, today }, s) {
  if (!isMoving(task)) return null;
  const limit = stepLimit(task, s);

  const dueStuckSince =
    typeof task.due === 'string' && task.due !== '' && task.due <= today ? task.due : null;

  let days = null;
  let stepStuckSince = null;
  if (since != null && Number.isFinite(since) && s?.hours?.workDays?.length > 0) {
    days = 0;
    for (let d = addDays(firstWorkDay(cairoDay(since), s), 1); d <= today; d = addDays(d, 1)) {
      if (isWorkDay(d, s)) {
        days += 1;
        if (limit !== null && stepStuckSince === null && days >= limit) {
          stepStuckSince = d;
        }
      }
    }
  }

  if (dueStuckSince === null && stepStuckSince === null) return null;

  let why;
  let stuckSince;
  if (dueStuckSince !== null && stepStuckSince !== null) {
    // Earlier day wins; on a tie, due wins.
    if (stepStuckSince < dueStuckSince) {
      why = 'step';
      stuckSince = stepStuckSince;
    } else {
      why = 'due';
      stuckSince = dueStuckSince;
    }
  } else if (dueStuckSince !== null) {
    why = 'due';
    stuckSince = dueStuckSince;
  } else {
    why = 'step';
    stuckSince = stepStuckSince;
  }

  return { why, stuckSince, days, limit };
}

export function sortStuck(list) {
  return [...(list || [])].sort((a, b) => {
    if (a.info.stuckSince !== b.info.stuckSince) {
      return a.info.stuckSince > b.info.stuckSince ? -1 : 1;
    }

    const aDue = a.task.due || null;
    const bDue = b.task.due || null;
    if (aDue !== bDue) {
      if (aDue === null) return 1;
      if (bDue === null) return -1;
      return aDue < bDue ? -1 : 1;
    }

    return (a.task.name || '').localeCompare(b.task.name || '', 'en');
  });
}
