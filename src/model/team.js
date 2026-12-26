/**
 * Team view model for Today, Week, and the Person panel.
 *
 * teamModel(data, settings, now) → PersonModel[] | null
 *   Returns null when `data.members` has never loaded.
 *   Otherwise returns one entry per monitored workspace member (settings.people[id].show
 *   and present in data.members), in `data.members` order.
 *   Hours and timers load person by person: someone who is not in `data.hoursFor` has no entries yet, and
 *   someone without a key in `data.running` has no timer answer yet. `hoursFor` undefined means everyone.
 *
 * PersonModel:
 * {
 *   id: string,
 *   name: string,
 *   first: string,             // First name, or full name when two shown people share a first name
 *   photo: string | null,
 *   state: 'leave' | 'working' | 'stopped' | 'break' | 'finished' | 'none' | 'off' | null,
 *                              // 'working': a timer runs; 'stopped': it stopped less than live.breakAfter minutes ago
 *                              // null when their entries or running timer never loaded, or when leaves never loaded and state would be 'none'
 *   alsoTimer: boolean,        // true only when state === 'leave' and a timer is running
 *   red: boolean,              // true only when state === 'none' and past hours.from + 60
 *   firstAt: number | null,    // ms; may be before today's midnight if a timer started yesterday
 *   lastAt: number | null,     // ms; latest completed entry end today
 *   minutesToday: number | null, // whole minutes worked today; null without entries
 *   share: number,             // today's daily share in minutes
 *   week: {                    // current week (weekStart(today)); null without entries
 *     done: number,            // whole minutes worked this week
 *     target: number | null,   // week target in minutes; null without leaves
 *     behind: number | null,   // shortfall in minutes (0 if < 60); null without leaves
 *     days: [{
 *       day: string,           // 'YYYY-MM-DD' Cairo day (all workDays + Fri/Sat if any shown person worked)
 *       minutes: number,       // whole minutes worked on that day
 *       leave: 'annual' | 'sick' | null, // approved leave kind; null if none or leaves not loaded
 *       home: boolean | null,  // approved work-from-home day; null when leaves never loaded
 *     }],
 *   } | null,
 *   task: {                    // running (else today's last) entry task joined with open Task; null if untasked/none
 *     id: string | null,
 *     name: string,
 *     url: string | null,
 *     listKey: string | null,
 *     listName: string | null,
 *     status: string | null,
 *     action: string | null,
 *     due: string | null,
 *     priority: string | null,
 *     tags: string[],
 *   } | null,
 *   hand: { [status: string]: number } | null, // open books & services by status; null if books or services never loaded
 *   timeline: [{               // today only, clipped to today's midnight, touching same-task pieces joined; null without entries
 *     from: number,
 *     to: number,
 *     task: PersonModel['task'],
 *   }] | null,
 * }
 */

import { cairoDay, cairoMinutes, dayStart, addDays, weekday, weekStart, eachDay } from '../rules/time.js';
import { DEFAULT_SETTINGS } from '../rules/settings.js';
import { isWorkDay, dayShare, weekTarget, minutesByDay, behind } from '../rules/hours.js';
import { liveState } from '../rules/live.js';
import { openStatuses } from '../rules/stuck.js';
import { serviceStage, findProject } from '../rules/services.js';
import { leaveDaysOf, overlapping, unexplained } from '../rules/leave.js';
import { messageFor } from '../rules/messages.js';
import { mayWrite, messagesTo, ruleDue, ruleSubject, RULES } from '../rules/standing.js';

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

function norm(value) {
  return typeof value === 'string' ? value.trim().toLowerCase() : '';
}

function isDay(value) {
  return typeof value === 'string' && DAY_RE.test(value);
}

function rawFirstName(member) {
  const first = typeof member.first === 'string' ? member.first.trim() : '';
  if (first) return first;
  const name = typeof member.name === 'string' ? member.name.trim() : '';
  return name ? name.split(/\s+/)[0] : '';
}

/** Whether this person's entries were read. */
function hasHours(data, id) {
  return Array.isArray(data.entries) && (data.hoursFor === undefined || (data.hoursFor ?? []).includes(id));
}

function selectShownMembers(members, settings) {
  const peopleCfg = settings?.people || {};
  const shown = [];

  for (const member of members) {
    if (!member || member.id == null) continue;
    const id = String(member.id);
    if (!peopleCfg[id]?.show) continue;
    shown.push({
      id,
      name: typeof member.name === 'string' ? member.name : '',
      rawFirst: rawFirstName(member),
      photo: member.photo ?? null,
    });
  }

  const firstCounts = new Map();
  for (const person of shown) {
    const key = person.rawFirst.toLowerCase();
    if (!key) continue;
    firstCounts.set(key, (firstCounts.get(key) || 0) + 1);
  }

  return shown.map(({ id, name, rawFirst, photo }) => {
    const key = rawFirst.toLowerCase();
    const first = key && firstCounts.get(key) > 1 ? name || rawFirst : rawFirst;
    return { id, name, first, photo };
  });
}

function mergeUserEntries(entries, runEntry, userId) {
  const out = [];
  const runId = runEntry && runEntry.id != null ? String(runEntry.id) : null;

  for (const entry of entries || []) {
    if (!entry || entry.user == null || String(entry.user) !== userId) continue;
    if (runId !== null && entry.id != null && String(entry.id) === runId) continue;
    out.push(entry);
  }

  if (runEntry && Number.isFinite(runEntry.start)) {
    out.push(
      String(runEntry.user) === userId && runEntry.end == null
        ? runEntry
        : { ...runEntry, user: userId, end: null },
    );
  }

  return out;
}

function touchesToday(entry, todayStart, tomorrowStart) {
  if (!entry || !Number.isFinite(entry.start)) return false;
  if (entry.end == null) return entry.start < tomorrowStart;
  if (!Number.isFinite(entry.end) || entry.end <= entry.start) return false;
  return entry.end > todayStart && entry.start < tomorrowStart;
}

function pickLastCompletedEntry(todayEntries) {
  let best = null;
  for (const entry of todayEntries) {
    if (entry.end == null) continue;
    if (
      best === null ||
      entry.end > best.end ||
      (entry.end === best.end && entry.start > best.start)
    ) {
      best = entry;
    }
  }
  return best;
}

function buildTaskLookups(data, settings) {
  const openTasksById = new Map();
  const listNamesByKey = new Map();
  const projectTasks = [];
  const hidden = new Set(settings?.hiddenLists || []);
  const configLists = Array.isArray(data?.store?.config?.lists) ? data.store.config.lists : null;

  if (configLists) {
    for (const list of configLists) {
      if (!list || !list.key) continue;
      listNamesByKey.set(list.key, list.name ?? null);
      if (list.kind === 'projects' && !hidden.has(list.key) && Array.isArray(data?.tasks?.[list.key])) {
        for (const task of data.tasks[list.key]) {
          if (task) projectTasks.push(task);
        }
      }
    }
  }

  if (data?.tasks && typeof data.tasks === 'object') {
    for (const listTasks of Object.values(data.tasks)) {
      if (!Array.isArray(listTasks)) continue;
      for (const task of listTasks) {
        if (task && task.id != null) {
          openTasksById.set(String(task.id), task);
        }
      }
    }
  }

  return { openTasksById, listNamesByKey, projectTasks };
}

function resolveEntryTask(entryTask, lookups) {
  if (!entryTask || typeof entryTask !== 'object') return null;

  const taskId = entryTask.id != null ? String(entryTask.id) : null;
  const open = taskId !== null ? lookups.openTasksById.get(taskId) : null;

  if (open) {
    let due = open.due ?? null;
    if (open.listKind === 'services') {
      const project = findProject(open, lookups.projectTasks);
      due = project ? (project.due ?? null) : null;
    }
    return {
      id: String(open.id),
      name: open.name || entryTask.name || '',
      url: open.url ?? null,
      listKey: open.listKey ?? null,
      listName: lookups.listNamesByKey.get(open.listKey) ?? entryTask.listName ?? null,
      status: open.status ?? entryTask.status ?? null,
      action: open.action ?? null,
      due,
      priority: open.priority ?? null,
      tags: Array.isArray(open.tags) ? [...open.tags] : [],
    };
  }

  return {
    id: taskId,
    name: typeof entryTask.name === 'string' ? entryTask.name : '',
    url: null,
    listKey: null,
    listName: entryTask.listName ?? null,
    status: entryTask.status ?? null,
    action: null,
    due: null,
    priority: null,
    tags: [],
  };
}

function sameTimelineTask(a, b) {
  if (a === null && b === null) return true;
  if (a === null || b === null) return false;
  return a.id !== null && a.id === b.id;
}

function buildTimeline(todayEntries, now, todayStart, tomorrowStart, lookups) {
  const pieces = [];

  for (const entry of todayEntries) {
    const start = entry.start;
    const end = entry.end == null ? now : entry.end;
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) continue;

    const from = Math.max(start, todayStart);
    const to = Math.min(end, tomorrowStart);
    if (to <= from) continue;

    pieces.push({
      from,
      to,
      task: resolveEntryTask(entry.task, lookups),
    });
  }

  pieces.sort((a, b) => a.from - b.from || a.to - b.to);

  const joined = [];
  for (const piece of pieces) {
    const prev = joined[joined.length - 1];
    if (prev && piece.from <= prev.to && sameTimelineTask(prev.task, piece.task)) {
      if (piece.to > prev.to) prev.to = piece.to;
    } else {
      joined.push(piece);
    }
  }

  return joined;
}

function homeDaysInWeek(userId, leaves, weekDays, s) {
  const weekSet = new Set(weekDays);
  const homeDays = new Set();

  for (const leave of leaves) {
    if (!leave || leave.problem || !leave.home) continue;
    if (leave.state !== 'approved') continue;
    if (leave.user == null || String(leave.user) !== userId) continue;
    if (!isDay(leave.from) || !isDay(leave.to) || leave.from > leave.to) continue;

    for (const day of weekSet) {
      if (day >= leave.from && day <= leave.to && isWorkDay(day, s)) {
        homeDays.add(day);
      }
    }
  }

  return homeDays;
}

function buildHands(shown, data, settings) {
  if (!data?.tasks || typeof data.tasks !== 'object') return null;

  const configLists = Array.isArray(data?.store?.config?.lists) ? data.store.config.lists : null;
  if (!configLists) return null;

  const hidden = new Set(settings?.hiddenLists || []);
  const targetLists = configLists.filter(
    (l) => l && (l.kind === 'books' || l.kind === 'services') && !hidden.has(l.key),
  );
  for (const list of targetLists) {
    if (!Array.isArray(data.tasks[list.key])) return null;
  }

  const byUser = new Map(shown.map((p) => [p.id, {}]));

  for (const list of targetLists) {
    for (const task of data.tasks[list.key]) {
      if (!task) continue;
      if (openStatuses([{ status: task.status, type: task.statusType }], list.waiting).length === 0) {
        continue;
      }
      const statusNorm = norm(task.status);
      if (statusNorm === 'hold' || statusNorm === 'blocked') continue;

      if (list.kind === 'services') {
        const stage = serviceStage(task);
        if (stage === 'finished' || stage === 'notStarted' || stage === 'hold') continue;
      }

      if (!Array.isArray(task.assignees) || task.assignees.length === 0) continue;
      const statusName = typeof task.status === 'string' ? task.status : '';
      if (!statusName) continue;

      const seenAssignees = new Set();
      for (const rawId of task.assignees) {
        if (rawId == null) continue;
        const uid = String(rawId);
        if (seenAssignees.has(uid)) continue;
        seenAssignees.add(uid);
        const counts = byUser.get(uid);
        if (counts) {
          counts[statusName] = (counts[statusName] || 0) + 1;
        }
      }
    }
  }

  return byUser;
}

export function teamModel(data, settings, now) {
  if (!data || !Array.isArray(data.members)) return null;

  const s = settings || DEFAULT_SETTINGS;
  const today = cairoDay(now);
  const todayStart = dayStart(today);
  const tomorrowStart = dayStart(addDays(today, 1));
  const share = dayShare(today, s);

  const shown = selectShownMembers(data.members, s);
  const leavesLoaded = Array.isArray(data.leaves);

  const mergedByUser = new Map(); // only the people whose entries were read
  const allMerged = [];
  for (const person of shown) {
    if (!hasHours(data, person.id)) continue;
    const merged = mergeUserEntries(data.entries, data.running?.[person.id] ?? null, person.id);
    mergedByUser.set(person.id, merged);
    for (const entry of merged) allMerged.push(entry);
  }

  const doneByUser = minutesByDay(allMerged, now);

  const weekFirstDay = weekStart(today);
  const allWeekDays = eachDay(weekFirstDay, addDays(weekFirstDay, 6));
  const workDaySet = new Set(s.hours.workDays);
  const visibleWeekDays = allWeekDays.filter(
    (day) =>
      workDaySet.has(weekday(day)) ||
      shown.some((p) => (doneByUser[p.id]?.[day] || 0) > 0),
  );

  const lookups = buildTaskLookups(data, s);
  const handsByUser = buildHands(shown, data, s);

  return shown.map((person) => {
    const entriesLoaded = mergedByUser.has(person.id);
    const runningLoaded = data.running != null && Object.hasOwn(data.running, person.id);
    const runEntry = runningLoaded ? data.running[person.id] : null;
    const merged = mergedByUser.get(person.id) || [];
    const todayEntries = entriesLoaded
      ? merged.filter((e) => touchesToday(e, todayStart, tomorrowStart))
      : [];

    const leaveDays = leavesLoaded ? leaveDaysOf(person.id, data.leaves, s) : null;
    const homeDays =
      leavesLoaded && entriesLoaded
        ? homeDaysInWeek(person.id, data.leaves, visibleWeekDays, s)
        : null;

    let live =
      entriesLoaded && runningLoaded
        ? liveState({ now, entries: todayEntries, onLeave: leaveDays ? leaveDays.has(today) : false }, s)
        : { state: null, alsoTimer: false, red: false, firstAt: null, lastAt: null };
    if (!leavesLoaded && live.state === 'none') {
      // Missing leave data must never show a person who may be on leave as "not started".
      live = { ...live, state: null, red: false };
    }

    const userDone = entriesLoaded ? doneByUser[person.id] || {} : null;
    const minutesToday = entriesLoaded ? userDone[today] || 0 : null;

    let week = null;
    if (entriesLoaded) {
      let done = 0;
      for (const day of allWeekDays) {
        done += userDone[day] || 0;
      }
      week = {
        done,
        target: leavesLoaded ? weekTarget(weekFirstDay, leaveDays, s) : null,
        behind: leavesLoaded ? behind({ today, done: userDone, leaveDays }, s) : null,
        days: visibleWeekDays.map((day) => ({
          day,
          minutes: userDone[day] || 0,
          leave: leaveDays ? (leaveDays.get(day) ?? null) : null,
          home: homeDays ? homeDays.has(day) : null,
        })),
      };
    }

    let activeEntry = null;
    if (runEntry && Number.isFinite(runEntry.start) && runEntry.start < tomorrowStart) {
      activeEntry = runEntry;
    } else if (entriesLoaded) {
      activeEntry = pickLastCompletedEntry(todayEntries);
    }

    return {
      id: person.id,
      name: person.name,
      first: person.first,
      photo: person.photo,
      state: live.state,
      alsoTimer: live.alsoTimer,
      red: live.red,
      firstAt: live.firstAt,
      lastAt: live.lastAt,
      minutesToday,
      share,
      week,
      task: activeEntry ? resolveEntryTask(activeEntry.task, lookups) : null,
      hand: handsByUser ? handsByUser.get(person.id) : null,
      timeline: entriesLoaded
        ? buildTimeline(todayEntries, now, todayStart, tomorrowStart, lookups)
        : null,
    };
  });
}

const WEEK_NOT_KNOWN = Object.freeze({ done: null, target: null, behind: null, days: null });

/**
 * lastWeekModel(data, settings, now) → [{ id, name, first, photo, week: { done, target, behind, days } }] | null
 *   null while members or entries never loaded, or the hours were read for nobody shown.
 *   Someone whose hours were not read has a week of nulls.
 */
export function lastWeekModel(data, settings, now) {
  if (!data || !Array.isArray(data.members) || !Array.isArray(data.entries)) return null;

  const s = settings || DEFAULT_SETTINGS;
  const today = cairoDay(now);
  const shown = selectShownMembers(data.members, s);
  const known = shown.filter((person) => hasHours(data, person.id));
  if (shown.length > 0 && known.length === 0) return null;
  const leavesLoaded = Array.isArray(data.leaves);

  const allMerged = [];
  for (const person of known) {
    for (const entry of mergeUserEntries(data.entries, data.running?.[person.id] ?? null, person.id)) {
      allMerged.push(entry);
    }
  }

  const doneByUser = minutesByDay(allMerged, now);

  const lastWeekFirstDay = addDays(weekStart(today), -7);
  const allLastWeekDays = eachDay(lastWeekFirstDay, addDays(lastWeekFirstDay, 6));
  const workDaySet = new Set(s.hours.workDays);
  const visibleDays = allLastWeekDays.filter(
    (day) =>
      workDaySet.has(weekday(day)) ||
      shown.some((p) => (doneByUser[p.id]?.[day] || 0) > 0),
  );

  return shown.map((person) => {
    if (!known.includes(person)) return { ...person, week: WEEK_NOT_KNOWN };
    const userDone = doneByUser[person.id] || {};
    const leaveDays = leavesLoaded ? leaveDaysOf(person.id, data.leaves, s) : null;

    let done = 0;
    for (const day of allLastWeekDays) {
      done += userDone[day] || 0;
    }

    const target = leavesLoaded ? weekTarget(lastWeekFirstDay, leaveDays, s) : null;
    const shortfall = target != null ? target - done : null;

    return {
      id: person.id,
      name: person.name,
      first: person.first,
      photo: person.photo,
      week: {
        done,
        target,
        behind: shortfall != null ? (shortfall >= 60 ? shortfall : 0) : null,
        days: visibleDays.map((day) => ({
          day,
          minutes: userDone[day] || 0,
          leave: leaveDays ? (leaveDays.get(day) ?? null) : null,
        })),
      },
    };
  });
}

// The standing rules, as the page shows them

const MINUTE = 60_000;
const PERSON_RULES = RULES.filter((rule) => rule !== 'reminder');
const SERVER_RULES = ['seen', 'unexplained', 'reminder']; // by itself, these are the server's
const CLIENT_STAGES = ['send', 'client', 'reply'];

const trialDayOf = (rule, store) => store.trials?.find((row) => row.rule === rule)?.day ?? null;
const isBySelf = (rule, s) => rule === 'reminder' || s.rules[rule].mode === 'auto';
const isOnLeave = (user, day, data, s) => leaveDaysOf(user, data.leaves, s).has(day);
/** Leave that is approved or waiting. */
const hasLeave = (user, day, data) => overlapping({ user, from: day, to: day }, data.leaves).length > 0;
const isOfToday = (write, rule, now) =>
  write.kind === 'message' && write.rule === rule && cairoDay(write.at) === cairoDay(now);

/** Whether the book became stuck since the previous working day's run, and not only that this is seen today. */
function isNewlyStuck({ info, since }, user, store, s, now) {
  const today = cairoDay(now);
  if (info.stuckSince === today) return true;
  const before = ruleSubject('unexplained', today, s); // the previous working day
  if (!before || info.stuckSince < before) return false;
  const ranAt = dayStart(before) + s.rules.stuck.at * MINUTE;
  if (Math.max(dayStart(info.stuckSince), since ?? 0) <= ranAt) return false;
  // A book that only moved on that afternoon may have been in that day's message already.
  return info.stuckSince > before
    || !store.writes.some((write) => write.user === user && write.rule === 'stuck' && cairoDay(write.at) === before);
}

/** Who a rule is about at this moment, whatever the limits say: [{rule, user, text, books?}]. Nobody when something is missing. */
function ruleItems(rule, team, books, data, s, now) {
  if (!Array.isArray(data.leaves)) return [];
  const { store } = data;
  const today = cairoDay(now);
  const fill = (key, user, values) => messageFor(key, s.people[user], values, now, s).text;
  const known = team.filter(({ state }) => state !== null);

  if (rule === 'seen') {
    return known
      .filter(({ id, state }) => state === 'none' && !hasLeave(id, today, data))
      .map(({ id }) => {
        const before = messagesTo(id, store.writes).filter((write) => write.rule === 'seen').length;
        return { rule, user: id, text: fill(before % 2 ? 'seenB' : 'seenA', id, {}) };
      });
  }

  if (rule === 'unexplained') {
    const day = ruleSubject(rule, today, s);
    const users = known.map(({ id }) => id).filter((id) => !hasLeave(id, today, data));
    const timers = users.map((id) => data.running[id]).filter(Boolean);
    const minutes = minutesByDay([...data.entries, ...timers], now);
    const done = Object.fromEntries(users.map((id) => [id, minutes[id] ?? {}]));
    const wasAsked = (user) =>
      messagesTo(user, store.writes).some((write) => write.rule === rule && String(write.id).endsWith(`-${day}`));
    return unexplained({ users, today, done, leaves: data.leaves, dismissed: store.dismissed }, s)
      .filter((one) => one.day === day && !wasAsked(one.user))
      .map(({ user }) => ({ rule, user, text: fill(rule, user, { day }) }));
  }

  if (rule === 'behind') {
    return known
      .filter(({ state, week }) => state !== 'leave' && state !== 'off' && week?.behind > s.rules.behind.over)
      .map(({ id, week }) => ({ rule, user: id, text: fill(rule, id, { minutes: week.behind }) }));
  }

  const isThere = ({ id, shown }) => shown && team.some((person) => person.id === id) && !isOnLeave(id, today, data, s);
  const own = new Map();
  const shared = [];
  for (const item of books?.stuck ?? []) {
    if (item.list.kind === 'services' && CLIENT_STAGES.includes(serviceStage(item.task))) continue;
    if (!isNewlyStuck(item, item.people[0]?.id, store, s, now)) continue;
    const people = item.people.filter(isThere);
    if (people.length === 0) continue;
    if (item.people.length > 1) shared.push({ rule, user: null, text: '', books: [{ ...item, people }] });
    else own.set(people[0].id, [...(own.get(people[0].id) ?? []), item]);
  }
  const mine = [...own].map(([user, items]) => {
    const lines = items.map(({ task, list, info, status, action }) => ({
      title: task.name, why: info.why, days: info.days, due: task.due, step: list.kind === 'services' ? action : status,
    }));
    return { rule, user, text: fill(rule, user, { books: lines }), books: items };
  });
  return [...mine, ...shared];
}

/** What became of this rule's message today ('sent', 'failed', 'unknown'), else a `why` of mayWrite, or null. */
export function whyNotNow(rule, user, data, s, now) {
  const { writes, skips } = data.store;
  const own = writes.findLast((write) => write.user === user && isOfToday(write, rule, now));
  if (own) return ['sent', 'failed'].includes(own.state) ? own.state : 'unknown';
  const may = mayWrite({ user, now, rule, writes, skips, s });
  return may.ok ? null : may.why;
}

/**
 * The messages the page may send now → [{rule, user, text, books?, why?}]
 *   `why` is there when it may not be sent (see whyNotNow). `user` is null for a book of two people: its `people` are those to
 *   choose from. What the server sends by itself is left out, unless the person can't be written to at all.
 */
export function preparedMessages(team, books, data, settings, now) {
  if (!data?.store || !Array.isArray(team)) return [];
  const s = settings || DEFAULT_SETTINGS;
  const named = new Set();
  const out = [];
  for (const rule of PERSON_RULES) {
    const due = ruleDue(rule, now, s, trialDayOf(rule, data.store));
    const bySelf = isBySelf(rule, s);
    if (due === 'no' || (bySelf && due === 'missed')) continue;
    for (const item of ruleItems(rule, team, books, data, s, now)) {
      if (item.user === null) {
        const people = item.books[0].people.filter(({ id }) => whyNotNow(rule, id, data, s, now) !== 'skipped');
        if (people.length) out.push({ ...item, books: [{ ...item.books[0], people }] });
        continue;
      }
      if (named.has(item.user)) continue;
      const why = whyNotNow(rule, item.user, data, s, now);
      if (why === 'sent' || why === 'skipped') continue;
      named.add(item.user);
      if (bySelf && SERVER_RULES.includes(rule) && why !== 'week' && why !== 'form') continue;
      out.push(why ? { ...item, why } : item);
    }
  }
  return out;
}

/** `now` moved to the time of the rule. */
const timeOf = (rule, s, now) => now + (s.rules[rule].at - cairoMinutes(now)) * MINUTE;

/** The rules that write to people later today, the first one first. None before the working day starts. */
export function laterRules(store, s, now) {
  const minutes = cairoMinutes(now);
  if (minutes < s.hours.from) return [];
  return PERSON_RULES
    .filter((rule) => minutes < s.rules[rule].at && ruleDue(rule, timeOf(rule, s, now), s, trialDayOf(rule, store)) === 'due')
    .sort((a, b) => s.rules[a].at - s.rules[b].at);
}

/** Who a rule may write to later today → [{rule, user, at}], `at` in minutes of the day. */
export function comingMessages(team, books, data, settings, now) {
  if (!data?.store || !Array.isArray(team)) return [];
  const s = settings || DEFAULT_SETTINGS;
  const out = [];
  for (const rule of laterRules(data.store, s, now)) {
    for (const { user } of ruleItems(rule, team, books, data, s, now)) {
      if (user === null || out.some((one) => one.user === user)) continue;
      if (whyNotNow(rule, user, data, s, timeOf(rule, s, now)) === null) out.push({ rule, user, at: s.rules[rule].at });
    }
  }
  return out;
}

/** The rules that should have written by themselves today and did not run → [rule]. */
export function missedRules(team, books, data, settings, now) {
  if (!data?.store || !Array.isArray(team)) return [];
  const s = settings || DEFAULT_SETTINGS;
  const { store } = data;
  return RULES.filter((rule) => {
    if (!isBySelf(rule, s) || ruleDue(rule, now, s, trialDayOf(rule, store)) !== 'missed') return false;
    if (store.writes.some((write) => isOfToday(write, rule, now))) return false;
    if (SERVER_RULES.includes(rule)) {
      return !store.jobs.some((job) => job.name === `rule:${rule}` && job.last_ok && cairoDay(job.last_ok) === cairoDay(now));
    }
    // The page keeps no note of a run, so it is missed only when there was somebody to write to.
    return ruleItems(rule, team, books, data, s, now).some(({ user }) => user && whyNotNow(rule, user, data, s, now) === null);
  });
}
