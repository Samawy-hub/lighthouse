import { cairoDay, addDays } from '../../rules/time.js';
import { isWorkDay } from '../../rules/hours.js';
import { openStatuses, stuckInfo } from '../../rules/stuck.js';
import { DEFAULT_SETTINGS } from '../../rules/settings.js';

const SERVICE_STAGES = ['send', 'reply', 'work', 'client', 'none'];

function norm(value) {
  return typeof value === 'string' ? value.trim().toLowerCase() : '';
}

function workingDaysSince(sinceMs, today, s) {
  if (sinceMs == null || !Number.isFinite(sinceMs)) return null;
  if (!s?.hours?.workDays?.length) return null;

  let arrival = cairoDay(sinceMs);
  let guard = 0;
  while (!isWorkDay(arrival, s) && guard < 400) {
    arrival = addDays(arrival, 1);
    guard += 1;
  }

  let days = 0;
  for (let d = addDays(arrival, 1); d <= today; d = addDays(d, 1)) {
    if (isWorkDay(d, s)) days += 1;
  }
  return days;
}

function compareBooks(a, b) {
  if (a.stuck !== b.stuck) return a.stuck ? -1 : 1;
  if (a.stuck && b.stuck && a.info.stuckSince !== b.info.stuckSince) {
    return a.info.stuckSince > b.info.stuckSince ? -1 : 1;
  }
  if (a.since !== b.since) {
    if (a.since === null) return 1;
    if (b.since === null) return -1;
    return a.since - b.since;
  }
  return (a.task.name || '').localeCompare(b.task.name || '', 'en');
}

export function personItems(userId, data, books, settings, now) {
  if (userId == null || userId === '') {
    return { booksInHand: null, services: null, openTasks: [] };
  }

  const uid = String(userId);
  const s = settings || DEFAULT_SETTINGS;
  const today = cairoDay(now);
  const configLists = Array.isArray(data?.store?.config?.lists) ? data.store.config.lists : null;
  const hidden = new Set(s.hiddenLists || []);

  const stuckById = new Map();
  for (const item of books?.stuck || []) {
    if (item?.task?.id != null) {
      stuckById.set(String(item.task.id), item);
    }
  }

  let booksInHand = null;
  if (configLists && data?.tasks && typeof data.tasks === 'object') {
    const bookLists = configLists.filter((l) => l && l.kind === 'books' && !hidden.has(l.key));
    if (bookLists.every((l) => Array.isArray(data.tasks[l.key]))) {
      booksInHand = [];
      const sinceMap = data.since && typeof data.since === 'object' ? data.since : null;

      for (const list of bookLists) {
        const listInfo = { key: list.key, name: list.name, kind: list.kind };
        const waiting = Array.isArray(list.waiting) ? list.waiting : [];

        for (const task of data.tasks[list.key]) {
          if (!task || !Array.isArray(task.assignees)) continue;
          if (!task.assignees.some((a) => a != null && String(a) === uid)) continue;
          if (openStatuses([{ status: task.status, type: task.statusType }], waiting).length === 0) {
            continue;
          }
          const stNorm = norm(task.status);
          if (stNorm === 'hold' || stNorm === 'blocked') continue;

          const stuckItem = stuckById.get(String(task.id)) || null;
          const rawSince = sinceMap ? sinceMap[String(task.id)] : null;
          const since =
            stuckItem?.since ?? (rawSince != null && Number.isFinite(rawSince) ? rawSince : null);
          const exact = stuckItem ? stuckItem.exact : since != null;
          const info = stuckItem ? stuckItem.info : stuckInfo(task, { since, today }, s);
          const days = info?.days ?? workingDaysSince(since, today, s);

          booksInHand.push({
            task,
            list: listInfo,
            status: task.status ?? null,
            since,
            exact,
            days,
            info,
            stuck: info !== null,
          });
        }
      }

      booksInHand.sort(compareBooks);
    }
  }

  let services = null;
  if (books?.services) {
    services = [];
    for (const stage of SERVICE_STAGES) {
      for (const item of books.services[stage] || []) {
        if (!item?.people?.some((p) => p && String(p.id) === uid)) continue;
        const days = item.info?.days ?? workingDaysSince(item.since, today, s);
        services.push({
          ...item,
          days,
        });
      }
    }
  }

  const openTasks = [
    ...(booksInHand ? booksInHand.map((x) => x.task) : []),
    ...(services ? services.map((x) => x.task) : []),
  ];

  return { booksInHand, services, openTasks };
}
