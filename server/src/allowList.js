/**
 * The only ClickUp paths the proxy forwards (all GET, all read-only).
 * `{team}` must be the workspace this server is set up for.
 * Keep this list in step with the calls in src/services/clickup.js and src/utils/clickupHelpers.js.
 */
const ID = '[0-9]{1,20}';
const TASK_ID = '[A-Za-z0-9_-]{1,40}';

const RULES = [
  { name: 'user', pattern: '^/user$' },
  { name: 'team', pattern: '^/team/(?<team>ID)$' },
  { name: 'teamSpaces', pattern: '^/team/(?<team>ID)/space$' },
  { name: 'teamTasks', pattern: '^/team/(?<team>ID)/task$' },
  { name: 'timeEntries', pattern: '^/team/(?<team>ID)/time_entries$' },
  { name: 'runningTimer', pattern: '^/team/(?<team>ID)/time_entries/current$' },
  { name: 'spaceFolders', pattern: '^/space/ID/folder$' },
  { name: 'spaceLists', pattern: '^/space/ID/list$' },
  { name: 'list', pattern: '^/list/ID$' },
  { name: 'listTasks', pattern: '^/list/ID/task$' },
  { name: 'listFields', pattern: '^/list/ID/field$' },
  { name: 'bulkTimeInStatus', pattern: '^/task/bulk_time_in_status/task_ids$' },
  { name: 'task', pattern: '^/task/TASK_ID$' },
].map((rule) => ({
  name: rule.name,
  regex: new RegExp(rule.pattern.replace(/TASK_ID/g, TASK_ID).replace(/ID/g, ID)),
}));

/**
 * @param {string} path ClickUp path after /api/v2, without the query string
 * @param {string} teamId the workspace this server serves
 * @returns {{ ok: true, name: string } | { ok: false, status: number, error: string }}
 */
export function matchAllowedPath(path, teamId) {
  if (typeof path !== 'string' || path.length > 200 || path.includes('..') || path.includes('//')) {
    return { ok: false, status: 404, error: 'Not an allowed ClickUp path' };
  }
  for (const rule of RULES) {
    const m = rule.regex.exec(path);
    if (!m) continue;
    const team = m.groups?.team;
    if (team !== undefined && team !== String(teamId)) {
      return { ok: false, status: 403, error: 'Workspace not served by this server' };
    }
    return { ok: true, name: rule.name };
  }
  return { ok: false, status: 404, error: 'Not an allowed ClickUp path' };
}

export const ALLOWED_RULE_NAMES = RULES.map((r) => r.name);
