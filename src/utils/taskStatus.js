/**
 * Task status classification
 *
 * Decides whether a ClickUp task status counts as done, in progress or excluded
 * (outside the member's control). Order:
 *   1. a per-status choice from Settings (status name, case-insensitive)
 *   2. excluded words (stopped, hold, help, blocked) as whole words
 *   3. a status named exactly "complete", "completed", "done" or "closed" is done
 *   4. the ClickUp status type: types listed in doneTypes count as done
 *   5. only when the type is missing: names containing "complete", "done" or "ready"
 *   6. otherwise in progress
 */

export const STATUS_CLASSES = ['done', 'progress', 'excluded'];

export const DEFAULT_STATUS_RULES = {
  // ClickUp status types that mean the member's part is finished.
  // "done" covers review/QC steps after the member hands work over.
  doneTypes: ['closed', 'done'],
  // Per-status choices, keyed by lower-case status name. Edited in Settings.
  statuses: {},
};

const EXCLUDED_WORDS = /\b(stop|stopped|hold|on hold|help|block|blocked)\b/;
const DONE_NAMES = new Set(['complete', 'completed', 'done', 'closed']);
const DONE_NAME_FALLBACK = /\b(complete|completed|done|ready)\b/;

/**
 * Merge stored rules with defaults (stored values win, bad values are ignored).
 */
export function getStatusRules(rules) {
  const r = rules && typeof rules === 'object' ? rules : {};
  const doneTypes = Array.isArray(r.doneTypes)
    ? r.doneTypes.map((t) => String(t).toLowerCase())
    : DEFAULT_STATUS_RULES.doneTypes;
  const statuses = {};
  if (r.statuses && typeof r.statuses === 'object') {
    for (const [name, cls] of Object.entries(r.statuses)) {
      if (STATUS_CLASSES.includes(cls)) statuses[String(name).trim().toLowerCase()] = cls;
    }
  }
  return { doneTypes, statuses };
}

/**
 * @param {{status?: string, type?: string}|string} status - ClickUp status object or name
 * @param {Object} [rules] - settings.clickup.statusRules
 * @returns {'done'|'progress'|'excluded'}
 */
export function classifyStatus(status, rules) {
  const { doneTypes, statuses } = getStatusRules(rules);
  const name = (typeof status === 'string' ? status : status?.status || '').trim().toLowerCase();
  const type = (typeof status === 'string' ? '' : status?.type || '').toLowerCase();

  if (name && statuses[name]) return statuses[name];
  if (name && EXCLUDED_WORDS.test(name)) return 'excluded';
  if (DONE_NAMES.has(name)) return 'done';
  if (type) return doneTypes.includes(type) ? 'done' : 'progress';
  if (name && DONE_NAME_FALLBACK.test(name)) return 'done';
  return 'progress';
}

export const isDoneStatus = (status, rules) => classifyStatus(status, rules) === 'done';
