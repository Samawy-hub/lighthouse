/**
 * Data for at-risk tasks (Phase 4).
 *
 * Every refresh (default every 15 minutes, Settings -> At-risk) costs about:
 *   - 1 request per 100 open tasks assigned to the team (capped at MAX_PAGES),
 *   - 1 request per 100 active tasks for "time in status" (capped at MAX_STATUS_CALLS;
 *     when the ClickApp is off the app falls back to the last update, marked "approx."),
 *   - 1 request for time entries in the "cold" window.
 * All requests are GET. The result is kept in IndexedDB so a reload shows the last list
 * at once and does not refetch before the refresh time.
 */

import { db } from '../../db/index.js';
import { logger } from '../../utils/logger.js';
import { getRiskSettings, shiftWorkingDays, isRiskCandidate } from './atRisk.js';

export const MAX_PAGES = 20;
export const MAX_STATUS_CALLS = 5;
const STORAGE_KEY = 'riskData';

/** Keep only what the rules and the UI need. */
export function slimTask(t) {
  return {
    id: String(t.id),
    name: t.name || '',
    url: t.url || null,
    status: t.status ? { status: t.status.status, type: t.status.type, color: t.status.color } : null,
    assignees: (t.assignees || []).map((a) => ({
      id: a.id,
      username: a.username || null,
      initials: a.initials || null,
      color: a.color || null,
    })),
    due_date: t.due_date || null,
    due_date_time: t.due_date_time,
    time_estimate: t.time_estimate || null,
    time_spent: t.time_spent || null,
    date_updated: t.date_updated || null,
    list: t.list ? { id: t.list.id, name: t.list.name } : null,
  };
}

/**
 * When each task entered its current status. Accepts the REST shape
 * (`current_status.total_time.since`) and the flat shape (`current_status.since`).
 * @returns {Array<[string, number]>}
 */
export function statusSinceEntries(response) {
  const out = [];
  const map = response?.tasks && typeof response.tasks === 'object' && !Array.isArray(response.tasks)
    ? response.tasks
    : response;
  if (!map || typeof map !== 'object') return out;
  for (const [id, info] of Object.entries(map)) {
    const cur = info?.current_status;
    const raw = cur?.total_time?.since ?? cur?.since;
    const ms = parseInt(raw, 10);
    if (Number.isFinite(ms) && ms > 0) out.push([String(id), ms]);
  }
  return out;
}

/**
 * Latest moment someone tracked time on each task. A running timer counts as now.
 * @returns {Array<[string, number]>}
 */
export function lastTrackedEntries(timeEntries, now) {
  const last = new Map();
  for (const e of timeEntries || []) {
    const id = e?.task?.id;
    if (!id) continue;
    const start = parseInt(e.start, 10);
    const duration = parseInt(e.duration, 10);
    let end = parseInt(e.end, 10);
    if (duration < 0) end = now; // running timer
    else if (!Number.isFinite(end) || end <= 0) end = Number.isFinite(start) && duration > 0 ? start + duration : start;
    if (!Number.isFinite(end)) continue;
    const key = String(id);
    if (!last.has(key) || last.get(key) < end) last.set(key, end);
  }
  return [...last.entries()];
}

/**
 * Fetch everything the at-risk rules need. Read-only.
 *
 * @param {Object} opts
 * @param {Object} opts.client - ClickUp service (getOpenTeamTasksPage, getBulkTimeInStatus, getTimeEntries)
 * @param {Array<string>} opts.assigneeIds - team ClickUp user IDs
 * @param {Object} opts.settings - app settings
 * @param {number} [opts.now]
 * @param {AbortSignal} [opts.signal]
 */
export async function fetchRiskData({ client, assigneeIds, settings, now = Date.now(), signal }) {
  const rs = getRiskSettings(settings?.risk);
  const statusRules = settings?.clickup?.statusRules;
  const ids = (assigneeIds || []).map(String);

  // 1. Open tasks assigned to the team
  const tasks = [];
  let truncated = false;
  for (let page = 0; page < MAX_PAGES; page++) {
    if (signal?.aborted) throw new Error('aborted');
    const { tasks: pageTasks, hasMore } = await client.getOpenTeamTasksPage(ids, page);
    tasks.push(...pageTasks.map(slimTask));
    if (!hasMore) break;
    if (page === MAX_PAGES - 1) truncated = true;
  }

  // 2. Time in status for tasks that can be stuck
  const candidates = tasks.filter((t) => isRiskCandidate(t, rs, statusRules)).map((t) => t.id);
  let statusSince = [];
  let statusSinceAvailable = candidates.length > 0;
  for (let i = 0; i < candidates.length && i < MAX_STATUS_CALLS * 100; i += 100) {
    if (signal?.aborted) throw new Error('aborted');
    try {
      const resp = await client.getBulkTimeInStatus(candidates.slice(i, i + 100));
      statusSince = statusSince.concat(statusSinceEntries(resp));
    } catch (err) {
      // Usually the "Total time in Status" ClickApp is off: fall back to the last update.
      logger.warn('Time in status unavailable, stuck tasks use the last update:', err?.message);
      statusSinceAvailable = false;
      break;
    }
  }

  // 3. Time tracked in the cold window
  let lastTracked = [];
  let trackingKnown = false;
  try {
    const from = rs.coldWorkingDays > 0 ? shiftWorkingDays(now, -rs.coldWorkingDays, settings?.schedule) : new Date(now);
    if (rs.coldWorkingDays === 0) from.setHours(0, 0, 0, 0);
    const entries = await client.getTimeEntries(Math.floor(from.getTime() / 1000), Math.floor(now / 1000), ids);
    lastTracked = lastTrackedEntries(entries, now);
    trackingKnown = true;
  } catch (err) {
    logger.warn('Could not load recent time entries for at-risk tasks:', err?.message);
  }

  return {
    fetchedAt: now,
    assigneeKey: [...ids].sort().join(','),
    tasks,
    truncated,
    statusSince,
    statusSinceAvailable,
    lastTracked,
    trackingKnown,
  };
}

export async function loadStoredRiskData() {
  try {
    const row = await db.taskSyncMeta.get(STORAGE_KEY);
    return row?.value || null;
  } catch (err) {
    logger.warn('Could not read stored at-risk data:', err?.message);
    return null;
  }
}

export async function storeRiskData(data) {
  try {
    await db.taskSyncMeta.put({ key: STORAGE_KEY, value: data });
  } catch (err) {
    logger.warn('Could not store at-risk data:', err?.message);
  }
}

/** True when stored data is still fresh for this team. */
export function isRiskDataFresh(data, { now = Date.now(), refreshMinutes, assigneeIds }) {
  if (!data?.fetchedAt) return false;
  if (assigneeIds && data.assigneeKey !== [...assigneeIds].map(String).sort().join(',')) return false;
  return now - data.fetchedAt < refreshMinutes * 60 * 1000;
}
