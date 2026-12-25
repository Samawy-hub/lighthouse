import { addDays, weekStart, eachDay } from './time.js';
import { isWorkDay } from './hours.js';
import { DEFAULT_SETTINGS, withDefaults } from './settings.js';

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const DEFAULT_PERSON = withDefaults({ people: { _: {} } }).people._;

function isDay(value) {
  return typeof value === 'string' && DAY_RE.test(value);
}

function isUsableLeave(leave) {
  if (!leave || typeof leave !== 'object') return false;
  if (leave.problem) return false;
  if (leave.user == null || leave.user === '') return false;
  if (!isDay(leave.from) || !isDay(leave.to)) return false;
  if (leave.from > leave.to) return false;
  return true;
}

function leaveKind(type) {
  return typeof type === 'string' && type.trim().toLowerCase() === 'sick' ? 'sick' : 'annual';
}

function personQuotas(user, s) {
  const key = user == null ? '' : String(user);
  const p =
    key && s && s.people && Object.prototype.hasOwnProperty.call(s.people, key)
      ? s.people[key]
      : null;
  return {
    annual: p && typeof p.annual === 'number' ? p.annual : DEFAULT_PERSON.annual,
    sick: p && typeof p.sick === 'number' ? p.sick : DEFAULT_PERSON.sick,
    home: p && typeof p.home === 'number' ? p.home : DEFAULT_PERSON.home,
  };
}

export function leaveDaysOf(user, leaves, s) {
  const days = new Map();
  if (user == null || user === '') return days;
  const uid = String(user);

  for (const leave of leaves || []) {
    if (!isUsableLeave(leave)) continue;
    if (String(leave.user) !== uid) continue;
    if (leave.state !== 'approved' || leave.home) continue;

    const kind = leaveKind(leave.type);
    for (const day of eachDay(leave.from, leave.to)) {
      if (!isWorkDay(day, s)) continue;
      if (!days.has(day) || kind === 'sick') {
        days.set(day, kind);
      }
    }
  }
  return days;
}

export function workDaysIn(leave, s) {
  if (!isUsableLeave(leave)) return 0;
  let count = 0;
  for (const day of eachDay(leave.from, leave.to)) {
    if (isWorkDay(day, s)) count += 1;
  }
  return count;
}

export function overlapping(leave, leaves) {
  if (!isUsableLeave(leave) || leave.home) return [];
  const uid = String(leave.user);
  const selfId = leave.id == null ? null : String(leave.id);
  const out = [];

  for (const other of leaves || []) {
    if (!isUsableLeave(other)) continue;
    if (other === leave) continue;
    if (selfId !== null && other.id != null && String(other.id) === selfId) continue;
    if (String(other.user) !== uid) continue;
    if (other.home) continue;
    if (other.state !== 'approved' && other.state !== 'waiting') continue;
    if (other.from <= leave.to && other.to >= leave.from) {
      out.push(other);
    }
  }
  return out;
}

export function balance(user, leaves, today, s) {
  const year = isDay(today) ? today.slice(0, 4) : '';
  const month = isDay(today) ? today.slice(0, 7) : '';
  const quotas = personQuotas(user, s);
  const uid = user == null || user === '' ? null : String(user);

  let annualUsed = 0;
  let sickUsed = 0;
  if (uid !== null && year) {
    for (const [day, kind] of leaveDaysOf(uid, leaves, s)) {
      if (day.slice(0, 4) !== year) continue;
      if (kind === 'sick') sickUsed += 1;
      else annualUsed += 1;
    }
  }

  const homeDays = new Set();
  if (uid !== null && month) {
    for (const leave of leaves || []) {
      if (!isUsableLeave(leave)) continue;
      if (String(leave.user) !== uid) continue;
      if (leave.state !== 'approved' || !leave.home) continue;
      for (const day of eachDay(leave.from, leave.to)) {
        if (day.slice(0, 7) === month && isWorkDay(day, s)) {
          homeDays.add(day);
        }
      }
    }
  }

  const annualLeft = quotas.annual - annualUsed;
  const sickLeft = quotas.sick - sickUsed;
  const carryMax =
    s && s.leave && typeof s.leave.carryMax === 'number'
      ? s.leave.carryMax
      : DEFAULT_SETTINGS.leave.carryMax;

  return {
    annual: { total: quotas.annual, used: annualUsed, left: annualLeft },
    sick: { total: quotas.sick, used: sickUsed, left: sickLeft },
    home: { total: quotas.home, used: homeDays.size },
    loses: Math.max(0, annualLeft - carryMax),
  };
}

export function balanceAfter(leave, leaves, today, s) {
  const kind = leaveKind(leave && leave.type);
  if (!isUsableLeave(leave)) {
    return { kind, left: balance(leave && leave.user, leaves, today, s)[kind].left };
  }

  const year = leave.from.slice(0, 4);
  const days = leaveDaysOf(leave.user, leaves, s);
  if (!leave.home) {
    for (const day of eachDay(leave.from, leave.to)) {
      if (!isWorkDay(day, s)) continue;
      if (!days.has(day) || kind === 'sick') {
        days.set(day, kind);
      }
    }
  }

  let used = 0;
  for (const [day, dayKind] of days) {
    if (day.slice(0, 4) === year && dayKind === kind) {
      used += 1;
    }
  }

  const quotas = personQuotas(leave.user, s);
  return { kind, left: quotas[kind] - used };
}

export function unexplained({ users, today, done, leaves, dismissed }, s) {
  if (!isDay(today) || !Array.isArray(users) || users.length === 0) return [];

  const start = addDays(weekStart(today), -7);
  const end = addDays(today, -1);
  const workDays = eachDay(start, end)
    .filter((day) => isWorkDay(day, s))
    .reverse();
  if (workDays.length === 0) return [];

  const loadedUsers = [];
  const seenUsers = new Set();
  for (const u of users) {
    if (u == null || u === '') continue;
    const uid = String(u);
    if (seenUsers.has(uid)) continue;
    seenUsers.add(uid);
    // Missing done[user] means hours were not loaded for this person.
    if (done && Object.prototype.hasOwnProperty.call(done, uid) && done[uid] && typeof done[uid] === 'object') {
      loadedUsers.push(uid);
    }
  }
  if (loadedUsers.length === 0) return [];

  const excusedByUser = new Map();
  for (const leave of leaves || []) {
    if (!isUsableLeave(leave) || leave.home) continue;
    if (leave.state !== 'approved' && leave.state !== 'waiting') continue;
    if (leave.to < start || leave.from > end) continue;

    const uid = String(leave.user);
    if (!seenUsers.has(uid)) continue;
    let set = excusedByUser.get(uid);
    if (!set) {
      set = new Set();
      excusedByUser.set(uid, set);
    }
    const from = leave.from < start ? start : leave.from;
    const to = leave.to > end ? end : leave.to;
    for (const day of eachDay(from, to)) {
      set.add(day);
    }
  }

  const dismissedKeys = new Set();
  for (const item of dismissed || []) {
    if (!item || item.user == null || !isDay(item.day)) continue;
    dismissedKeys.add(`${String(item.user)}\0${item.day}`);
  }

  const out = [];
  for (const day of workDays) {
    for (const uid of loadedUsers) {
      if ((done[uid][day] || 0) > 0) continue;
      const excused = excusedByUser.get(uid);
      if (excused && excused.has(day)) continue;
      if (dismissedKeys.has(`${uid}\0${day}`)) continue;
      out.push({ user: uid, day });
    }
  }
  return out;
}

export function dueWhileAway(leave, tasks) {
  if (!isUsableLeave(leave) || leave.home) return [];
  const uid = String(leave.user);
  const out = [];

  for (const task of tasks || []) {
    if (!task || !Array.isArray(task.assignees)) continue;
    if (!isDay(task.due)) continue;
    if (task.due < leave.from || task.due > leave.to) continue;
    if (task.assignees.some((a) => a != null && String(a) === uid)) {
      out.push(task);
    }
  }
  return out;
}

export function othersOff(leave, leaves) {
  if (!isUsableLeave(leave) || leave.home) return [];
  const uid = String(leave.user);
  const byUser = new Map();

  for (const other of leaves || []) {
    if (!isUsableLeave(other)) continue;
    const otherUid = String(other.user);
    if (otherUid === uid) continue;
    if (other.state !== 'approved' || other.home) continue;

    const start = other.from > leave.from ? other.from : leave.from;
    const end = other.to < leave.to ? other.to : leave.to;
    if (start > end) continue;

    let days = byUser.get(otherUid);
    if (!days) {
      days = new Set();
      byUser.set(otherUid, days);
    }
    for (const day of eachDay(start, end)) {
      days.add(day);
    }
  }

  const out = [];
  for (const [user, days] of byUser) {
    out.push({ user, days: [...days].sort() });
  }
  return out;
}
