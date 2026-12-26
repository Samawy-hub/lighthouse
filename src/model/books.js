/**
 * Books, projects, and services view model for Today.
 *
 * booksModel(data, settings, now) →
 * {
 *   stuck: StuckItem[] | null,       // sorted newest stuckSince first, earlier due, title; null if store or any visible books/services list never loaded
 *   stuckToday: number | null,       // count of stuck items with info.stuckSince === today; null when stuck is null or may lack some
 *   stuckGaps: {                     // what `stuck` may lack, null when nothing (or when stuck is null)
 *     times: number,                 // books whose time in their step was not read; data.since[id] is null when there is none
 *     projects: boolean,             // the projects, where services take their due dates from, are not loaded
 *   } | null,
 *   isWithoutProjects: boolean,      // the same, also while `stuck` is null: the services may be shown already
 *   projects: ProjectSummary[] | null, // one item per visible 'books', 'projects', 'counts' list in config order; null without store
 *   services: {                      // null if store or any visible services list never loaded
 *     work: ServiceItem[],           // each stage sorted longest wait first (earliest since), unknown waits last
 *     send: ServiceItem[],
 *     client: ServiceItem[],
 *     reply: ServiceItem[],
 *     none: ServiceItem[],
 *     notStarted: number,            // count only
 *     hold: number,                  // count only
 *   } | null,
 *   needUs: number | null,           // services.send.length + services.reply.length; null when services is null
 * }
 *
 * StuckItem:
 * {
 *   task: Task,                      // for services, shallow copy with due resolved from findProject
 *   list: { key: string, name: string, kind: string },
 *   info: { why: 'due' | 'step', stuckSince: string, days: number | null, limit: number | null },
 *   people: [{ id: string, name: string | null, shown: boolean }],
 *                                    // shown people use disambiguated first name; hidden members use full name with shown: false
 *   status: string | null,
 *   action: string | null,
 *   since: number | null,            // ms; data.since for books, store.actions for services (null if unknown or action mismatch)
 *   exact: boolean,                  // false = "at least" (or unknown when since is null)
 *   nobody: boolean,                 // true when task has no assignees at all
 * }
 *
 * ServiceItem:
 *   All fields of StuckItem (with `info` possibly null when not stuck), plus:
 * {
 *   stage: 'work' | 'send' | 'client' | 'reply' | 'none',
 *   kindName: string,                // the services list's name
 *   project: Task | null,            // matched via findProject
 *   days: number | null,             // working days since `since`, stuck or not
 * }
 *
 * ProjectSummary:
 * {
 *   list: { key: string, name: string, kind: 'books' | 'projects' | 'counts' },
 *   open: number | null,             // open tasks excluding finished, hold, and list.waiting; null for 'counts' lists or unloaded tasks
 *   byStatus: [{ status: string, count: number, color: string | null }] | null,
 *   waiting: [{ status: string, count: number | null, day: string | null }],
 * }
 */

import { cairoDay } from '../rules/time.js';
import { DEFAULT_SETTINGS } from '../rules/settings.js';
import { openStatuses, stepLimit, stuckInfo, sortStuck, workingDaysSince } from '../rules/stuck.js';
import { serviceStage, findProject } from '../rules/services.js';

function norm(value) {
  return typeof value === 'string' ? value.trim().toLowerCase() : '';
}

function rawFirstName(member) {
  const first = typeof member.first === 'string' ? member.first.trim() : '';
  if (first) return first;
  const name = typeof member.name === 'string' ? member.name.trim() : '';
  return name ? name.split(/\s+/)[0] : '';
}

function buildPeopleLookup(members, settings) {
  const peopleCfg = settings?.people || {};
  if (!Array.isArray(members)) {
    return (id) => ({ id, name: null, shown: Boolean(peopleCfg[id]?.show) });
  }

  const memberById = new Map();
  const shownEntries = [];

  for (const member of members) {
    if (!member || member.id == null) continue;
    const id = String(member.id);
    memberById.set(id, member);
    if (peopleCfg[id]?.show) {
      shownEntries.push({
        id,
        name: typeof member.name === 'string' ? member.name : '',
        rawFirst: rawFirstName(member),
      });
    }
  }

  const firstCounts = new Map();
  for (const entry of shownEntries) {
    const key = entry.rawFirst.toLowerCase();
    if (!key) continue;
    firstCounts.set(key, (firstCounts.get(key) || 0) + 1);
  }

  const shownNameById = new Map();
  for (const entry of shownEntries) {
    const key = entry.rawFirst.toLowerCase();
    const display = key && firstCounts.get(key) > 1 ? entry.name || entry.rawFirst : entry.rawFirst;
    shownNameById.set(entry.id, display);
  }

  return (id) => {
    if (shownNameById.has(id)) {
      return { id, name: shownNameById.get(id), shown: true };
    }
    const member = memberById.get(id);
    return {
      id,
      name: member && typeof member.name === 'string' ? member.name : null,
      shown: false,
    };
  };
}

function mapAssignees(task, lookupPerson) {
  const people = [];
  const seen = new Set();

  for (const rawId of task?.assignees || []) {
    if (rawId == null) continue;
    const id = String(rawId);
    if (seen.has(id)) continue;
    seen.add(id);
    people.push(lookupPerson(id));
  }

  return { people, nobody: people.length === 0 };
}

function buildActionIndex(actions) {
  const index = new Map();
  for (const row of actions || []) {
    if (!row || row.task_id == null) continue;
    const id = String(row.task_id);
    const prev = index.get(id);
    if (!prev || (Number.isFinite(row.first_seen) && (!Number.isFinite(prev.first_seen) || row.first_seen > prev.first_seen))) {
      index.set(id, row);
    }
  }
  return index;
}

function serviceTiming(task, actionIndex) {
  const row = actionIndex.get(String(task.id));
  if (
    row &&
    row.action != null &&
    norm(row.action) === norm(task.action) &&
    Number.isFinite(row.first_seen)
  ) {
    return { since: row.first_seen, exact: Boolean(row.exact) };
  }
  return { since: null, exact: false };
}

function bookTiming(task, sinceMap) {
  if (!sinceMap || typeof sinceMap !== 'object') {
    return { since: null, exact: false };
  }
  const value = sinceMap[String(task.id)];
  if (value != null && Number.isFinite(value)) {
    return { since: value, exact: true };
  }
  return { since: null, exact: false };
}

function compareServiceItems(a, b) {
  if (a.since !== b.since) {
    if (a.since === null) return 1;
    if (b.since === null) return -1;
    return a.since - b.since;
  }

  const aDue = a.task.due || null;
  const bDue = b.task.due || null;
  if (aDue !== bDue) {
    if (aDue === null) return 1;
    if (bDue === null) return -1;
    return aDue < bDue ? -1 : 1;
  }

  return (a.task.name || '').localeCompare(b.task.name || '', 'en');
}

function buildProjects(projectConfigLists, data) {
  const countIndex = new Map();
  for (const row of data?.store?.counts || []) {
    if (!row || !row.list_key || typeof row.status !== 'string') continue;
    countIndex.set(`${row.list_key}\0${norm(row.status)}`, row);
  }

  return projectConfigLists.map((list) => {
    const listInfo = { key: list.key, name: list.name, kind: list.kind };
    const waitingStatuses = Array.isArray(list.waiting) ? list.waiting : [];
    const waiting = waitingStatuses.map((status) => {
      const row = countIndex.get(`${list.key}\0${norm(status)}`);
      if (row && typeof row.count === 'number' && Number.isFinite(row.count)) {
        return { status, count: row.count, day: row.day ?? null };
      }
      return { status, count: null, day: null };
    });

    if (list.kind === 'counts' || !Array.isArray(data?.tasks?.[list.key])) {
      return { list: listInfo, open: null, byStatus: null, waiting };
    }

    const listMetaStatuses = Array.isArray(data?.lists?.[list.key]?.statuses)
      ? data.lists[list.key].statuses
      : [];
    const metaByNorm = new Map();
    for (const meta of listMetaStatuses) {
      if (meta && typeof meta.status === 'string') {
        metaByNorm.set(norm(meta.status), meta);
      }
    }

    const countsByNorm = new Map();
    const fallbackNameByNorm = new Map();
    let open = 0;

    for (const task of data.tasks[list.key]) {
      if (!task) continue;
      if (openStatuses([{ status: task.status, type: task.statusType }], waitingStatuses).length === 0) {
        continue;
      }
      const key = norm(task.status);
      if (key === 'hold') continue;

      open += 1;
      countsByNorm.set(key, (countsByNorm.get(key) || 0) + 1);
      if (!fallbackNameByNorm.has(key)) {
        fallbackNameByNorm.set(key, typeof task.status === 'string' ? task.status : '');
      }
    }

    const byStatus = [];
    const emitted = new Set();

    for (const meta of listMetaStatuses) {
      if (!meta || typeof meta.status !== 'string') continue;
      const key = norm(meta.status);
      const count = countsByNorm.get(key);
      if (!count || emitted.has(key)) continue;
      emitted.add(key);
      byStatus.push({ status: meta.status, count, color: meta.color ?? null });
    }

    for (const [key, count] of countsByNorm) {
      if (emitted.has(key)) continue;
      const meta = metaByNorm.get(key);
      byStatus.push({
        status: meta ? meta.status : fallbackNameByNorm.get(key),
        count,
        color: meta ? (meta.color ?? null) : null,
      });
    }

    return { list: listInfo, open, byStatus, waiting };
  });
}

export function booksModel(data, settings, now) {
  const configLists = Array.isArray(data?.store?.config?.lists) ? data.store.config.lists : null;
  if (!configLists) {
    return { stuck: null, stuckToday: null, projects: null, services: null, needUs: null, stuckGaps: null, isWithoutProjects: false };
  }

  const s = settings || DEFAULT_SETTINGS;
  const today = cairoDay(now);
  const hidden = new Set(s.hiddenLists || []);
  const visibleLists = configLists.filter((l) => l && l.key && !hidden.has(l.key));

  const bookLists = visibleLists.filter((l) => l.kind === 'books');
  const serviceLists = visibleLists.filter((l) => l.kind === 'services');
  const projectTaskLists = visibleLists.filter((l) => l.kind === 'projects');
  const projectSummaryLists = visibleLists.filter(
    (l) => l.kind === 'books' || l.kind === 'projects' || l.kind === 'counts',
  );

  const projects = buildProjects(projectSummaryLists, data);

  const lookupPerson = buildPeopleLookup(data?.members, s);
  const actionIndex = buildActionIndex(data?.store?.actions);

  const projectTasks = [];
  for (const list of projectTaskLists) {
    if (Array.isArray(data?.tasks?.[list.key])) {
      for (const task of data.tasks[list.key]) {
        if (task) projectTasks.push(task);
      }
    }
  }

  const tasksLoaded = data?.tasks != null && typeof data.tasks === 'object';
  const booksLoaded = tasksLoaded && bookLists.every((l) => Array.isArray(data.tasks[l.key]));
  const servicesLoaded = tasksLoaded && serviceLists.every((l) => Array.isArray(data.tasks[l.key]));

  let services = null;
  let needUs = null;
  const stuckFromServices = [];

  if (servicesLoaded) {
    services = {
      work: [],
      send: [],
      client: [],
      reply: [],
      none: [],
      notStarted: 0,
      hold: 0,
    };

    for (const list of serviceLists) {
      const listInfo = { key: list.key, name: list.name, kind: list.kind };

      for (const rawTask of data.tasks[list.key]) {
        if (!rawTask) continue;
        const stage = serviceStage(rawTask);
        if (stage === 'finished') continue;
        if (stage === 'notStarted') {
          services.notStarted += 1;
          continue;
        }
        if (stage === 'hold') {
          services.hold += 1;
          continue;
        }

        const project = findProject(rawTask, projectTasks);
        const due = project ? (project.due ?? null) : null;
        const task = rawTask.due === due ? rawTask : { ...rawTask, due };
        const { since, exact } = serviceTiming(rawTask, actionIndex);
        const info = stuckInfo(task, { since, today }, s);
        const { people, nobody } = mapAssignees(rawTask, lookupPerson);

        const baseItem = {
          task,
          list: listInfo,
          info,
          people,
          status: rawTask.status ?? null,
          action: rawTask.action ?? null,
          since,
          exact,
          nobody,
        };

        services[stage].push({
          ...baseItem,
          stage,
          kindName: list.name,
          project,
          days: workingDaysSince(since, today, s),
        });

        if (info !== null) {
          stuckFromServices.push(baseItem);
        }
      }
    }

    for (const stage of ['work', 'send', 'client', 'reply', 'none']) {
      services[stage].sort(compareServiceItems);
    }

    needUs = services.send.length + services.reply.length;
  }

  let stuck = null;
  let stuckToday = null;
  let stuckGaps = null;
  const isWithoutProjects =
    serviceLists.length > 0 && !projectTaskLists.every((l) => Array.isArray(data.tasks[l.key]));

  if (booksLoaded && servicesLoaded) {
    const stuckItems = [...stuckFromServices];
    let times = 0;

    for (const list of bookLists) {
      const listInfo = { key: list.key, name: list.name, kind: list.kind };
      const waitingStatuses = Array.isArray(list.waiting) ? list.waiting : [];

      for (const task of data.tasks[list.key]) {
        if (!task) continue;
        if (openStatuses([{ status: task.status, type: task.statusType }], waitingStatuses).length === 0) {
          continue;
        }
        const { since, exact } = bookTiming(task, data.since);
        if (data.since?.[String(task.id)] === undefined && stepLimit(task, s) !== null) times += 1;
        const info = stuckInfo(task, { since, today }, s);
        if (info === null) continue;

        const { people, nobody } = mapAssignees(task, lookupPerson);
        stuckItems.push({
          task,
          list: listInfo,
          info,
          people,
          status: task.status ?? null,
          action: task.action ?? null,
          since,
          exact,
          nobody,
        });
      }
    }

    stuck = sortStuck(stuckItems);
    if (times > 0 || isWithoutProjects) stuckGaps = { times, projects: isWithoutProjects };
    else stuckToday = stuck.filter((item) => item.info.stuckSince === today).length;
  }

  return { stuck, stuckToday, stuckGaps, isWithoutProjects, projects, services, needUs };
}
