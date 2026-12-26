/**
 * Leaves view model.
 *
 * leavesModel(data, settings, now) →
 * {
 *   offToday: [{ user, leave, back: Day | null }],     // approved leave today; back = next working day not on leave
 *   nextOff: [{ user, leave, inDays, dueBooks: Task[] | null }], // approved leave that starts after today, soonest first
 *   requests: [{                                       // waiting leave, soonest first; never home, never broken
 *     leave,
 *     days: number,                                    // working days asked for
 *     othersOff: [{ user, days: [Day] }],              // approved leave of others on the same days
 *     alsoAsked: [user],                               // others whose waiting request touches the same days
 *     crowd: { people, day, allDays, waiting } | null, // fullest working day if everything that waits is approved
 *     before: number,                                  // days left now, in the same year as `after`
 *     after: { left },
 *     lost: number | null,                             // days lost on 31 December now; null unless this year
 *     saves: number | null,                            // how many of them approving saves
 *     dueBooks: Task[] | null,
 *     alreadyLogged: boolean,                          // the lead already logged every working day of it
 *   }],
 *   broken: [Leave],                                   // waiting requests with a problem; in no number
 *   calendar,                                          // leaveCalendar for 28 days from this week's Sunday
 *   dueWhileAway: [{ leave, task }],                   // open books due inside approved leave that is not over
 *   balances: [{ user, annual, booked, sick, home, loses }], // most lost first; booked = part of annual.used after today,
 *                                                      // sick.used = part of annual.used that is Sick, booked or not
 * }
 *
 * Only people shown in settings. Every part is null while members, leave or the store never loaded;
 * dueWhileAway and dueBooks are also null while a book, service or project list never loaded.
 */

import { cairoDay, addDays, eachDay, weekStart } from '../rules/time.js';
import { DEFAULT_SETTINGS } from '../rules/settings.js';
import { isWorkDay } from '../rules/hours.js';
import { openStatuses } from '../rules/stuck.js';
import { serviceStage, findProject } from '../rules/services.js';
import {
  balance,
  balanceAfter,
  dueWhileAway,
  leaveDaysOf,
  othersOff,
  overlapping,
  workDaysIn,
} from '../rules/leave.js';

const NOT_KNOWN = Object.freeze({
  offToday: null,
  nextOff: null,
  requests: null,
  broken: null,
  calendar: null,
  dueWhileAway: null,
  balances: null,
});

const PARKED = new Set(['backlog', 'blocked', 'hold']);

const covers = (leave, day) => leave.from <= day && day <= leave.to;

function byStart(a, b) {
  if (a.from !== b.from) return a.from < b.from ? -1 : 1;
  return (a.filedAt || 0) - (b.filedAt || 0);
}

/** Shown people and their usable leave, or null while a source never loaded. */
function readLeaves(data, s) {
  if (!data?.store || !Array.isArray(data.members) || !Array.isArray(data.leaves)) return null;
  const users = data.members
    .filter((m) => m && m.id != null && s.people?.[String(m.id)]?.show)
    .map((m) => String(m.id));
  const shown = new Set(users);
  const leaves = data.leaves.filter((l) => l && !l.problem && l.from && l.to && shown.has(l.user)).sort(byStart);
  return { users, shown, leaves };
}

/** Open books and services with their due date, or null while one of the lists never loaded. */
function openBooks(data, s) {
  const hidden = new Set(s.hiddenLists || []);
  const lists = (data.store.config?.lists || []).filter((l) => l && !hidden.has(l.key));
  const ofKind = (kind) => lists.filter((l) => l.kind === kind);
  const books = ofKind('books');
  const services = ofKind('services');
  const projects = services.length > 0 ? ofKind('projects') : [];
  if (![...books, ...services, ...projects].every((l) => Array.isArray(data.tasks?.[l.key]))) return null;

  const isOpen = (task, list) =>
    openStatuses([{ status: task.status, type: task.statusType }], list.waiting).length > 0 &&
    !PARKED.has(String(task.status || '').trim().toLowerCase());
  const projectTasks = projects.flatMap((l) => data.tasks[l.key]);

  return [
    ...books.flatMap((l) => data.tasks[l.key].filter((t) => isOpen(t, l))),
    ...services.flatMap((l) =>
      data.tasks[l.key]
        .filter((t) => !['finished', 'notStarted', 'hold'].includes(serviceStage(t)))
        // A service takes its due date from its project.
        .map((t) => ({ ...t, due: findProject(t, projectTasks)?.due ?? null })),
    ),
  ];
}

function backOn(user, leaves, today, s) {
  const away = leaveDaysOf(user, leaves, s);
  // Bounded, because settings may name no working day at all.
  return eachDay(addDays(today, 1), addDays(today, 366)).find((d) => isWorkDay(d, s) && !away.has(d)) ?? null;
}

function fullestDay(leave, live, s) {
  const days = eachDay(leave.from, leave.to)
    .filter((day) => isWorkDay(day, s))
    .map((day) => {
      const off = live.filter((l) => covers(l, day));
      return {
        day,
        people: new Set(off.map((l) => l.user)).size,
        waiting: off.filter((l) => l.state === 'waiting').length,
      };
    });
  if (days.length === 0) return null;

  const people = Math.max(...days.map((d) => d.people));
  const same = days.length > 1 && days.every((d) => d.people === people);
  const first = days.find((d) => d.people === people);
  return {
    people,
    day: first.day,
    allDays: same ? days.length : null,
    waiting: same ? Math.max(...days.map((d) => d.waiting)) : first.waiting,
  };
}

function isAlreadyLogged(leave, leaves, s) {
  const logged = leaveDaysOf(leave.user, leaves.filter((l) => l.loggedHere), s);
  const days = eachDay(leave.from, leave.to).filter((day) => isWorkDay(day, s));
  return days.length > 0 && days.every((day) => logged.has(day));
}

function toRequest(leave, { leaves, live, books, today, s }) {
  const after = balanceAfter(leave, leaves, today, s);
  // The balance of the year the leave starts in, the same year balanceAfter counts.
  const now = balance(leave.user, leaves, leave.from, s);
  const before = now.annual.left;
  const countsThisYear = leave.from.slice(0, 4) === today.slice(0, 4);
  const touching = live.filter(
    (l) => l.state === 'waiting' && l.user !== leave.user && l.from <= leave.to && l.to >= leave.from,
  );
  return {
    leave,
    days: workDaysIn(leave, s),
    othersOff: othersOff(leave, leaves),
    alsoAsked: [...new Set(touching.map((l) => l.user))],
    crowd: fullestDay(leave, live, s),
    before,
    after,
    lost: countsThisYear ? now.loses : null,
    saves: countsThisYear ? Math.min(now.loses, before - after.left) : null,
    dueBooks: books && dueWhileAway(leave, books),
    alreadyLogged: isAlreadyLogged(leave, leaves, s),
  };
}

function toBalance(user, leaves, today, s) {
  const { annual, sick, home, loses } = balance(user, leaves, today, s);
  const booked = [...leaveDaysOf(user, leaves, s).keys()].filter(
    (day) => day > today && day.slice(0, 4) === today.slice(0, 4),
  ).length;
  return { user, annual, booked, sick, home, loses };
}

function dueList(booked, books, today) {
  const seen = new Set();
  const out = [];
  for (const leave of booked) {
    if (leave.to < today) continue;
    const due = dueWhileAway(leave, books).sort((a, b) => (a.due < b.due ? -1 : a.due > b.due ? 1 : 0));
    for (const task of due) {
      const key = `${leave.user}:${task.id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ leave, task });
    }
  }
  return out;
}

/**
 * leaveCalendar(data, settings, start, weeks = 4) →
 * {
 *   days: [{ day, holiday: string | null, off: number }],  // off = people on approved leave
 *   rows: [{ user, bars: [{ from, to, kind: 'approved' | 'waiting' | 'home', leave, days }] }],
 * } | null
 * Bars are cut at the calendar's edges; `days` is the working days of the whole leave.
 */
export function leaveCalendar(data, settings, start, weeks = 4) {
  const s = settings || DEFAULT_SETTINGS;
  const read = readLeaves(data, s);
  if (!read) return null;

  const end = addDays(start, weeks * 7 - 1);
  const visible = read.leaves.filter((l) => l.state !== 'rejected' && l.from <= end && l.to >= start);
  const booked = visible.filter((l) => l.state === 'approved' && !l.home);

  return {
    days: eachDay(start, end).map((day) => ({
      day,
      holiday: (s.holidays || []).find((h) => h.day === day)?.name ?? null,
      off: new Set(booked.filter((l) => covers(l, day)).map((l) => l.user)).size,
    })),
    rows: read.users.map((user) => ({
      user,
      bars: visible
        .filter((l) => l.user === user)
        .map((leave) => ({
          from: leave.from < start ? start : leave.from,
          to: leave.to > end ? end : leave.to,
          kind: leave.state === 'waiting' ? 'waiting' : leave.home ? 'home' : 'approved',
          leave,
          days: workDaysIn(leave, s),
        })),
    })),
  };
}

export function leavesModel(data, settings, now) {
  const s = settings || DEFAULT_SETTINGS;
  const read = readLeaves(data, s);
  if (!read) return { ...NOT_KNOWN };

  const today = cairoDay(now);
  const { users, shown, leaves } = read;
  const live = leaves.filter((l) => !l.home && l.state !== 'rejected');
  const booked = live.filter((l) => l.state === 'approved');
  const books = openBooks(data, s);

  const offToday = new Map();
  for (const leave of booked) {
    if (covers(leave, today) && !offToday.has(leave.user)) {
      offToday.set(leave.user, { user: leave.user, leave, back: backOn(leave.user, leaves, today, s) });
    }
  }

  return {
    offToday: [...offToday.values()],
    nextOff: booked
      .filter((l) => l.from > today)
      .map((leave) => ({
        user: leave.user,
        leave,
        inDays: eachDay(today, leave.from).length - 1,
        dueBooks: books && dueWhileAway(leave, books),
      })),
    requests: live
      .filter((l) => l.state === 'waiting')
      .map((leave) => toRequest(leave, { leaves, live, books, today, s })),
    broken: data.leaves.filter(
      (l) => l && l.problem && !l.home && l.state === 'waiting' && (l.user == null || shown.has(l.user)),
    ),
    calendar: leaveCalendar(data, s, weekStart(today)),
    dueWhileAway: books && dueList(booked, books, today),
    balances: users
      .map((user) => toBalance(user, leaves, today, s))
      .sort((a, b) => b.loses - a.loses || b.annual.left - a.annual.left),
  };
}
