const ALWAYS_OPEN = new Set(['qc', 'author review']);
const FINISHED_STATUSES = new Set(['final', 'delivered', 'complete', 'closed']);
const WORK_FALLBACK_STATUSES = new Set(['in progress', 'sample', 'qc']);

const ACTION_STAGES = Object.freeze({
  'working on it': 'work',
  'ready for review': 'work',
  'revisions required': 'work',
  'applying revisions': 'work',
  'applying client feedback': 'work',
  'ready to package': 'work',
  'ready for client': 'send',
  'awaiting client': 'client',
  'client feedback received': 'reply',
  approved: 'reply',
});

const MARKS_RE = /[\u200E\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g;
const SERVICE_PREFIX_RE =
  /^(?:Cover|Typesetting|Editorial|Proofreading)(?:\s*:\s*|\s+[\u2013\u2014-]\s+)/i;

function norm(value) {
  return typeof value === 'string' ? value.trim().toLowerCase() : '';
}

function cleanMarksAndSpaces(text) {
  if (typeof text !== 'string') return '';
  return text.replace(MARKS_RE, '').replace(/\s+/g, ' ').trim();
}

function dropProjectAuthor(cleanedName) {
  const idx = Math.max(
    cleanedName.lastIndexOf(' \u2014 '),
    cleanedName.lastIndexOf(' \u2013 '),
  );
  return idx >= 0 ? cleanedName.slice(0, idx).trim() : cleanedName;
}

export function serviceStage(task) {
  if (!task) return 'none';

  const status = norm(task.status);
  const statusType = norm(task.statusType);
  const action = norm(task.action);

  if (
    FINISHED_STATUSES.has(status) ||
    statusType === 'closed' ||
    (statusType === 'done' && !ALWAYS_OPEN.has(status))
  ) {
    return 'finished';
  }

  if (status === 'blocked') return 'notStarted';
  if (status === 'hold' || action === 'on hold') return 'hold';

  if (action) return ACTION_STAGES[action] || 'none';

  return WORK_FALLBACK_STATUSES.has(status) ? 'work' : 'none';
}

/** Whether it waits for us to send it or to answer the client. */
export const isOurTurn = (task) => ['send', 'reply'].includes(serviceStage(task));

export function cleanTitle(text) {
  return cleanMarksAndSpaces(text).replace(SERVICE_PREFIX_RE, '').trim();
}

export function findProject(service, projects) {
  if (!service || !Array.isArray(projects) || projects.length === 0) return null;

  const pid = service.projectId != null ? String(service.projectId).trim() : '';
  if (pid !== '') {
    const byId = projects.filter(
      (p) => p && p.id != null && String(p.id).trim() === pid,
    );
    if (byId.length === 1) return byId[0];
    if (byId.length > 1) return null;
  }

  const targetBook = cleanMarksAndSpaces(service.bookTitle);
  if (targetBook !== '') {
    const byBook = projects.filter(
      (p) => p && cleanMarksAndSpaces(p.bookTitle) === targetBook,
    );
    if (byBook.length === 1) return byBook[0];
    if (byBook.length > 1) return null;
  }

  const targetName = cleanTitle(service.name);
  if (targetName === '') return null;

  const byWholeName = projects.filter(
    (p) => p && cleanMarksAndSpaces(p.name) === targetName,
  );
  if (byWholeName.length === 1) return byWholeName[0];
  if (byWholeName.length > 1) return null;

  const byShortName = projects.filter(
    (p) => p && dropProjectAuthor(cleanMarksAndSpaces(p.name)) === targetName,
  );
  return byShortName.length === 1 ? byShortName[0] : null;
}
