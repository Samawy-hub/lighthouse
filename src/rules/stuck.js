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

export function stuckInfo(task, { since, today }, s) {
  if (!task) return null;
  if (task.listKind !== 'books' && task.listKind !== 'services') return null;

  const status = norm(task.status);
  const statusType = norm(task.statusType);
  const action = norm(task.action);

  if (!ALWAYS_OPEN.has(status)) {
    if (statusType === 'closed' || statusType === 'done' || FINISHED_STATUSES.has(status)) {
      return null;
    }
  }
  if (PARKED_STATUSES.has(status) || action === 'on hold') return null;

  const limit =
    task.listKind === 'services'
      ? lookupLimit(s?.limits?.services, action)
      : lookupLimit(s?.limits?.[task.listKey], status);

  const dueStuckSince =
    typeof task.due === 'string' && task.due !== '' && task.due <= today ? task.due : null;

  let days = null;
  let stepStuckSince = null;
  if (since != null && Number.isFinite(since) && s?.hours?.workDays?.length > 0) {
    let arrivalDay = cairoDay(since);
    let guard = 0;
    while (!isWorkDay(arrivalDay, s) && guard < 400) {
      arrivalDay = addDays(arrivalDay, 1);
      guard += 1;
    }

    days = 0;
    for (let d = addDays(arrivalDay, 1); d <= today; d = addDays(d, 1)) {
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
