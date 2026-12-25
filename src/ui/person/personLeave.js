import { addDays, weekStart } from '../../rules/time.js';
import { isWorkDay } from '../../rules/hours.js';
import { balance, workDaysIn, dueWhileAway } from '../../rules/leave.js';
import { DEFAULT_SETTINGS } from '../../rules/settings.js';

const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

function isDay(value) {
  return typeof value === 'string' && DAY_RE.test(value);
}

export function personLeave(userId, leaves, openTasks, today, settings) {
  if (!Array.isArray(leaves) || userId == null || userId === '' || !isDay(today)) {
    return null;
  }

  const s = settings || DEFAULT_SETTINGS;
  const uid = String(userId);
  const year = today.slice(0, 4);
  const monthIdx = Number(today.slice(5, 7)) - 1;
  const monthShort = MONTHS_SHORT[monthIdx] || '';

  const bal = balance(uid, leaves, today, s);
  const tasks = Array.isArray(openTasks) ? openTasks : [];

  // What Lighthouse logged for the days of the quiet line stays, so it can still be cancelled.
  const keptFrom = addDays(weekStart(today), -7);
  const upcoming = [];
  let currentLeaveEnd = null;

  for (const lv of leaves) {
    if (!lv || lv.problem || lv.home) continue;
    if (lv.user == null || String(lv.user) !== uid) continue;
    if (lv.state !== 'approved' && lv.state !== 'waiting') continue;
    if (!isDay(lv.from) || !isDay(lv.to) || lv.from > lv.to) continue;

    if (lv.state === 'approved' && lv.from <= today && lv.to >= today) {
      if (currentLeaveEnd === null || lv.to > currentLeaveEnd) {
        currentLeaveEnd = lv.to;
      }
    }

    if (lv.state === 'waiting' || lv.to >= today || (lv.loggedHere && lv.to >= keptFrom)) {
      upcoming.push({
        leave: lv,
        days: workDaysIn(lv, s),
        dueBooks: dueWhileAway(lv, tasks),
      });
    }
  }

  upcoming.sort((a, b) => {
    if (a.leave.from !== b.leave.from) return a.leave.from < b.leave.from ? -1 : 1;
    if (a.leave.to !== b.leave.to) return a.leave.to < b.leave.to ? -1 : 1;
    return String(a.leave.id || '').localeCompare(String(b.leave.id || ''), 'en');
  });

  let backOn = null;
  if (currentLeaveEnd !== null) {
    let next = addDays(currentLeaveEnd, 1);
    for (let guard = 0; guard < 400; guard += 1) {
      if (!isWorkDay(next, s)) {
        next = addDays(next, 1);
        continue;
      }
      const continues = leaves.some(
        (lv) =>
          lv &&
          !lv.problem &&
          !lv.home &&
          String(lv.user) === uid &&
          lv.state === 'approved' &&
          isDay(lv.from) &&
          isDay(lv.to) &&
          lv.from <= next &&
          lv.to >= next,
      );
      if (!continues) {
        backOn = next;
        break;
      }
      next = addDays(next, 1);
    }
  }

  return {
    year,
    monthShort,
    balance: bal,
    upcoming,
    backOn,
  };
}
