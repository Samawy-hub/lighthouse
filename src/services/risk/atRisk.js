/**
 * At-risk tasks (Phase 4). Rule-based, no AI. Pure functions only: the data comes from
 * riskData.js and every rule can be tuned in Settings -> At-risk.
 *
 * Signals (each one gives a level and a plain-English reason):
 *   overdue        due date passed and the task is still open                  -> high
 *   dueSoonCold    due within N working days and no time tracked on it in the
 *                  last M working days                                         -> medium
 *   overEstimate   time spent >= estimateHighPercent of the estimate           -> medium
 *                  time spent >= estimateWarnPercent of the estimate           -> low
 *   stuck          same status for more than N working days                   -> low
 *                  more than 3 x N working days                                -> medium
 *                  (uses time-in-status when available, else date_updated, marked "approx.")
 *   assigneeAway   every team assignee is on approved leave for the next N working days
 *                                                                              -> medium when the task is due before they are back, else low
 * Task level = highest signal; two or more medium-or-higher signals make it high.
 * Done tasks, excluded statuses (stopped, hold, help, blocked) and the extra parked statuses
 * from Settings are never at risk.
 */

import { classifyStatus } from '../../utils/taskStatus.js';

export const RISK_LEVELS = ['high', 'medium', 'low'];
const LEVEL_RANK = { high: 3, medium: 2, low: 1 };

export const DEFAULT_RISK_SETTINGS = {
  enabled: true,
  dueSoonWorkingDays: 2,
  coldWorkingDays: 1,
  estimateWarnPercent: 80,
  estimateHighPercent: 100,
  stuckWorkingDays: 3,
  leaveLookaheadWorkingDays: 2,
  // Extra status names (any case) treated as parked, on top of the excluded statuses.
  parkedStatuses: [],
  refreshMinutes: 15,
};

function intIn(value, min, max, fallback) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(Math.max(Math.round(n), min), max);
}

/** Merge stored risk settings with defaults; bad values fall back to the default. */
export function getRiskSettings(raw) {
  const r = raw && typeof raw === 'object' ? raw : {};
  const d = DEFAULT_RISK_SETTINGS;
  const warn = intIn(r.estimateWarnPercent, 10, 500, d.estimateWarnPercent);
  const high = Math.max(intIn(r.estimateHighPercent, 10, 1000, d.estimateHighPercent), warn);
  const parked = Array.isArray(r.parkedStatuses)
    ? [...new Set(r.parkedStatuses.map((s) => String(s).trim().toLowerCase()).filter(Boolean))]
    : [];
  return {
    enabled: r.enabled === undefined ? d.enabled : Boolean(r.enabled),
    dueSoonWorkingDays: intIn(r.dueSoonWorkingDays, 0, 30, d.dueSoonWorkingDays),
    coldWorkingDays: intIn(r.coldWorkingDays, 0, 30, d.coldWorkingDays),
    estimateWarnPercent: warn,
    estimateHighPercent: high,
    stuckWorkingDays: intIn(r.stuckWorkingDays, 1, 90, d.stuckWorkingDays),
    leaveLookaheadWorkingDays: intIn(r.leaveLookaheadWorkingDays, 1, 30, d.leaveLookaheadWorkingDays),
    parkedStatuses: parked,
    refreshMinutes: intIn(r.refreshMinutes, 5, 240, d.refreshMinutes),
  };
}

// ---------------------------------------------------------------- working days

const dayKey = (d) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

const startOfDay = (ms) => {
  const d = new Date(ms);
  d.setHours(0, 0, 0, 0);
  return d;
};

export function isWorkingDay(date, schedule) {
  const workDays = new Set(schedule?.workDays ?? [0, 1, 2, 3, 4]);
  const holidays = new Set(schedule?.publicHolidays ?? []);
  return workDays.has(date.getDay()) && !holidays.has(dayKey(date));
}

/** Start of the n-th working day after (n > 0) or before (n < 0) the day of `ms`. */
export function shiftWorkingDays(ms, n, schedule) {
  const d = startOfDay(ms);
  const step = n >= 0 ? 1 : -1;
  let left = Math.abs(n);
  let guard = 0;
  while (left > 0 && guard < 3660) {
    d.setDate(d.getDate() + step);
    if (isWorkingDay(d, schedule)) left--;
    guard++;
  }
  return d;
}

/** Working days after the day of `fromMs`, up to and including the day of `toMs`. */
export function workingDaysBetween(fromMs, toMs, schedule) {
  if (!(toMs > fromMs)) return 0;
  const d = startOfDay(fromMs);
  const end = startOfDay(toMs);
  let count = 0;
  let guard = 0;
  while (d < end && guard < 3660) {
    d.setDate(d.getDate() + 1);
    if (isWorkingDay(d, schedule)) count++;
    guard++;
  }
  return count;
}

/** The next `n` working days, starting today when today is one. */
export function upcomingWorkingDays(nowMs, n, schedule) {
  const days = [];
  const d = startOfDay(nowMs);
  let guard = 0;
  while (days.length < n && guard < 3660) {
    if (isWorkingDay(d, schedule)) days.push(new Date(d));
    d.setDate(d.getDate() + 1);
    guard++;
  }
  return days;
}

// ---------------------------------------------------------------- task fields

const toMs = (v) => {
  if (v === null || v === undefined || v === '') return null;
  const n = typeof v === 'number' ? v : parseInt(v, 10);
  return Number.isFinite(n) && n > 0 ? n : null;
};

/**
 * ClickUp stores a due date without a time at a fixed hour of that day (often 04:00).
 * Such a date is treated as due at the end of the day.
 */
export function effectiveDueMs(task) {
  const due = toMs(task?.due_date);
  if (due === null) return null;
  if (task.due_date_time === true) return due;
  const d = new Date(due);
  const dateOnly = task.due_date_time === false || (d.getMinutes() === 0 && d.getSeconds() === 0 && d.getHours() <= 4);
  if (!dateOnly) return due;
  const end = startOfDay(due);
  end.setHours(23, 59, 59, 999);
  return end.getTime();
}

const fmtDay = (ms) => new Date(ms).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });

const fmtHours = (ms) => {
  const h = ms / 3600000;
  return h >= 10 ? `${Math.round(h)}h` : `${Math.round(h * 10) / 10}h`;
};

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** True when the task is open, in a working status and could be at risk. */
export function isRiskCandidate(task, riskSettings, statusRules) {
  return !isParked(task, riskSettings || getRiskSettings(), statusRules);
}

function isParked(task, riskSettings, statusRules) {
  const status = task?.status || {};
  if ((status.type || '').toLowerCase() === 'closed') return true;
  const cls = classifyStatus(status, statusRules);
  if (cls !== 'progress') return true; // done or excluded
  const name = (status.status || '').trim().toLowerCase();
  return riskSettings.parkedStatuses.includes(name);
}

// ---------------------------------------------------------------- leave

function isOnLeave(leaves, date) {
  const key = dayKey(date);
  return (leaves || []).some((l) => {
    if (!l || l.type === 'wfh') return false;
    if (l.status && !['approved', 'confirmed', 'active'].includes(String(l.status).toLowerCase())) return false;
    const start = l.startDate || l.start;
    const end = l.endDate || l.end || start;
    if (!start) return false;
    // Half days still leave half the day to work: not "away".
    if (l.dayFraction > 0 && l.dayFraction < 1) return false;
    return start <= key && key <= end;
  });
}

/** Last day of the leave that covers `date`, following back-to-back records. */
function leaveEndKey(leaves, date, schedule) {
  const d = new Date(date);
  let lastKey = dayKey(d);
  let guard = 0;
  while (guard < 400) {
    d.setDate(d.getDate() + 1);
    guard++;
    if (!isWorkingDay(d, schedule)) continue;
    if (!isOnLeave(leaves, d)) break;
    lastKey = dayKey(d);
  }
  return lastKey;
}

// ---------------------------------------------------------------- assessment

/**
 * @param {Object} task - ClickUp task (team task endpoint shape)
 * @param {Object} ctx
 * @param {number} ctx.now
 * @param {Object} ctx.riskSettings - from getRiskSettings()
 * @param {Object} [ctx.schedule] - settings.schedule
 * @param {Object} [ctx.statusRules] - settings.clickup.statusRules
 * @param {Map<string,number>} [ctx.lastTrackedAt] - task id -> last time entry end (ms)
 * @param {boolean} [ctx.trackingKnown] - true when lastTrackedAt covers the cold window
 * @param {Map<string,number>} [ctx.statusSince] - task id -> when it entered its status (ms)
 * @param {Map<string,Array>} [ctx.leavesByMember] - ClickUp user id -> leave records
 * @param {Set<string>|null} [ctx.memberIds] - monitored ClickUp user ids (null = everyone)
 * @returns {Object|null} at-risk item, or null when the task is fine or not ours
 */
export function assessTask(task, ctx) {
  if (!task || !task.id) return null;
  const rs = ctx.riskSettings || getRiskSettings();
  const { now, schedule, statusRules } = ctx;

  const assignees = (task.assignees || [])
    .filter((a) => a && a.id !== undefined && (!ctx.memberIds || ctx.memberIds.has(String(a.id))))
    .map((a) => ({
      id: String(a.id),
      name: a.username || a.email || 'Unknown',
      initials: a.initials || (a.username || '?').slice(0, 2).toUpperCase(),
      color: a.color || null,
    }));
  if (assignees.length === 0) return null;
  if (isParked(task, rs, statusRules)) return null;

  const reasons = [];
  const dueMs = effectiveDueMs(task);

  // Overdue
  if (dueMs !== null && dueMs < now) {
    const late = Math.max(workingDaysBetween(dueMs, now, schedule), 0);
    reasons.push({
      code: 'overdue',
      level: 'high',
      text: late > 0 ? `Overdue by ${plural(late, 'working day')} (due ${fmtDay(dueMs)})` : `Overdue (due ${fmtDay(dueMs)})`,
    });
  }

  // Due soon and nobody tracking time on it
  if (dueMs !== null && dueMs >= now && ctx.trackingKnown) {
    const windowEnd = shiftWorkingDays(now, rs.dueSoonWorkingDays, schedule);
    windowEnd.setHours(23, 59, 59, 999);
    if (dueMs <= windowEnd.getTime()) {
      const coldSince = rs.coldWorkingDays > 0
        ? shiftWorkingDays(now, -rs.coldWorkingDays, schedule).getTime()
        : startOfDay(now).getTime();
      const last = ctx.lastTrackedAt?.get(String(task.id)) ?? null;
      if (last === null || last < coldSince) {
        reasons.push({
          code: 'dueSoonCold',
          level: 'medium',
          text: `Due ${fmtDay(dueMs)}, no time tracked since ${fmtDay(coldSince)}`,
        });
      }
    }
  }

  // Over estimate
  const estimate = toMs(task.time_estimate);
  const spent = toMs(task.time_spent) ?? 0;
  if (estimate) {
    const pct = Math.round((spent / estimate) * 100);
    if (pct >= rs.estimateWarnPercent) {
      reasons.push({
        code: 'overEstimate',
        level: pct >= rs.estimateHighPercent ? 'medium' : 'low',
        text: `Time spent ${pct}% of estimate (${fmtHours(spent)} of ${fmtHours(estimate)})`,
      });
    }
  }

  // Stuck in one status
  const exactSince = ctx.statusSince?.get(String(task.id)) ?? null;
  const since = exactSince ?? toMs(task.date_updated);
  if (since !== null) {
    const days = workingDaysBetween(since, now, schedule);
    if (days > rs.stuckWorkingDays) {
      const statusName = task.status?.status || 'its status';
      reasons.push({
        code: 'stuck',
        level: days > rs.stuckWorkingDays * 3 ? 'medium' : 'low',
        approx: exactSince === null,
        text: exactSince === null
          ? `No change for ${plural(days, 'working day')} (approx.)`
          : `In "${statusName}" for ${plural(days, 'working day')}`,
      });
    }
  }

  // Everyone assigned is away
  if (ctx.leavesByMember) {
    const days = upcomingWorkingDays(now, rs.leaveLookaheadWorkingDays, schedule);
    const allAway = days.length > 0 && assignees.every((a) =>
      days.every((d) => isOnLeave(ctx.leavesByMember.get(a.id), d)),
    );
    if (allAway) {
      const backKeys = assignees.map((a) => leaveEndKey(ctx.leavesByMember.get(a.id), days[0], schedule));
      const lastAway = backKeys.sort()[0]; // the first one back
      const [y, m, dd] = lastAway.split('-').map(Number);
      const lastAwayEnd = new Date(y, m - 1, dd, 23, 59, 59, 999).getTime();
      const dueBeforeBack = dueMs !== null && dueMs <= lastAwayEnd;
      const who = assignees.length === 1 ? 'Assignee is' : 'All assignees are';
      reasons.push({
        code: 'assigneeAway',
        level: dueBeforeBack ? 'medium' : 'low',
        text: `${who} on leave until ${fmtDay(lastAwayEnd)}`,
      });
    }
  }

  if (reasons.length === 0) return null;

  const strong = reasons.filter((r) => LEVEL_RANK[r.level] >= LEVEL_RANK.medium).length;
  let level = reasons.reduce((best, r) => (LEVEL_RANK[r.level] > LEVEL_RANK[best] ? r.level : best), 'low');
  if (strong >= 2) level = 'high';
  reasons.sort((a, b) => LEVEL_RANK[b.level] - LEVEL_RANK[a.level]);

  return {
    id: String(task.id),
    name: task.name || 'Untitled task',
    url: task.url || `https://app.clickup.com/t/${task.id}`,
    status: task.status?.status || '',
    statusColor: task.status?.color || null,
    listName: task.list?.name || '',
    assignees,
    dueMs,
    level,
    reasons,
  };
}

/**
 * Assess many tasks; returns at-risk items sorted: level, number of reasons, earliest due date.
 */
export function assessTasks(tasks, ctx) {
  const seen = new Set();
  const items = [];
  for (const task of tasks || []) {
    if (!task?.id || seen.has(String(task.id))) continue;
    seen.add(String(task.id));
    const item = assessTask(task, ctx);
    if (item) items.push(item);
  }
  return items.sort((a, b) =>
    LEVEL_RANK[b.level] - LEVEL_RANK[a.level] ||
    b.reasons.length - a.reasons.length ||
    (a.dueMs ?? Infinity) - (b.dueMs ?? Infinity) ||
    a.name.localeCompare(b.name),
  );
}

/** Counts per level for each ClickUp user id. */
export function riskCountsByMember(items) {
  const counts = new Map();
  for (const item of items || []) {
    for (const a of item.assignees) {
      const c = counts.get(a.id) || { high: 0, medium: 0, low: 0, total: 0 };
      c[item.level]++;
      c.total++;
      counts.set(a.id, c);
    }
  }
  return counts;
}

/** Counts per level for a list of items. */
export function riskTotals(items) {
  const t = { high: 0, medium: 0, low: 0, total: 0 };
  for (const item of items || []) {
    t[item.level]++;
    t.total++;
  }
  return t;
}

/**
 * Build at-risk items from stored risk data (riskData.js) and the current settings.
 * @param {Object|null} data - fetchRiskData() result
 * @param {Object} opts
 * @param {Object} opts.settings - app settings
 * @param {Array} [opts.leaves] - db.leaves records (memberClickUpId, startDate, endDate, type, status)
 * @param {Array<string>|null} [opts.memberIds] - monitored ClickUp user ids (null = everyone)
 * @param {number} [opts.now]
 */
export function itemsFromRiskData(data, { settings, leaves = [], memberIds = null, now = Date.now() } = {}) {
  if (!data?.tasks) return [];
  const riskSettings = getRiskSettings(settings?.risk);
  if (!riskSettings.enabled) return [];
  const leavesByMember = new Map();
  for (const l of leaves) {
    const key = l?.memberClickUpId !== undefined && l?.memberClickUpId !== null ? String(l.memberClickUpId) : null;
    if (!key) continue;
    if (!leavesByMember.has(key)) leavesByMember.set(key, []);
    leavesByMember.get(key).push(l);
  }
  return assessTasks(data.tasks, {
    now,
    riskSettings,
    schedule: settings?.schedule,
    statusRules: settings?.clickup?.statusRules,
    lastTrackedAt: new Map(data.lastTracked || []),
    trackingKnown: Boolean(data.trackingKnown),
    statusSince: new Map(data.statusSince || []),
    leavesByMember,
    memberIds: memberIds && memberIds.length > 0 ? new Set(memberIds.map(String)) : null,
  });
}

export const __test = { isOnLeave, leaveEndKey };
