/**
 * Tracked projects (Settings → ClickUp → Projects to Track).
 *
 * A tracked project is a ClickUp list or folder that the dashboard groups
 * work under. Each entry carries an editable display name and color, so the
 * product never needs project names in code (PLAN 3.2).
 *
 * Shape: { id, type: 'list' | 'folder', name, displayName, color }
 *   name        - the ClickUp name at the time it was added (fallback label)
 *   displayName - optional label chosen in Settings
 *   color       - optional hex color chosen in Settings
 *
 * Older versions stored a plain array of list IDs. normalizeTrackedProjects
 * turns those into list entries so nothing is lost after an update.
 */

export const DEFAULT_PROJECT_COLOR = '#3b82f6';
export const OTHER_PROJECT_NAME = 'Other';

const HEX_COLOR = /^#[0-9a-f]{3}([0-9a-f]{3})?$/i;

/**
 * @param {Array<string|Object>} raw
 * @returns {Array<{id:string,type:'list'|'folder',name:string,displayName:string,color:string}>}
 */
export function normalizeTrackedProjects(raw) {
  if (!Array.isArray(raw)) return [];
  const seen = new Set();
  const out = [];
  for (const item of raw) {
    let entry = null;
    if (typeof item === 'string' || typeof item === 'number') {
      const id = String(item).trim();
      if (id) entry = { id, type: 'list', name: '', displayName: '', color: '' };
    } else if (item && typeof item === 'object' && item.id != null && String(item.id).trim()) {
      entry = {
        id: String(item.id).trim(),
        type: item.type === 'folder' ? 'folder' : 'list',
        name: typeof item.name === 'string' ? item.name : '',
        displayName: typeof item.displayName === 'string' ? item.displayName : '',
        color: typeof item.color === 'string' && HEX_COLOR.test(item.color) ? item.color : '',
      };
    }
    if (!entry) continue;
    const key = `${entry.type}:${entry.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(entry);
  }
  return out;
}

/** Label shown in the dashboard for a tracked project. */
export function projectLabel(project) {
  if (!project) return OTHER_PROJECT_NAME;
  return (project.displayName || '').trim() || (project.name || '').trim() || `List ${project.id}`;
}

/**
 * Build a resolver that maps a time entry / task location to a tracked project.
 * A list match wins over a folder match, so a list can be split out of its folder.
 *
 * @param {Array} trackedProjects - normalized or raw settings value
 * @returns {null | ((location: {listId?:string, folderId?:string, listName?:string}) => {key:string,label:string,color:string,tracked:boolean})}
 *          null when nothing is configured (the dashboard then groups by list name, as before).
 */
export function createProjectResolver(trackedProjects) {
  const projects = normalizeTrackedProjects(trackedProjects);
  if (projects.length === 0) return null;

  const byList = new Map();
  const byFolder = new Map();
  for (const p of projects) {
    (p.type === 'folder' ? byFolder : byList).set(p.id, p);
  }

  return ({ listId, folderId, listName } = {}) => {
    const match = (listId != null && byList.get(String(listId)))
      || (folderId != null && byFolder.get(String(folderId)))
      || null;
    if (!match) {
      return { key: OTHER_PROJECT_NAME, label: OTHER_PROJECT_NAME, color: '', tracked: false };
    }
    // Lists migrated from plain IDs have no stored name: use the name ClickUp sends with the entry
    const hasOwnName = (match.displayName || '').trim() || (match.name || '').trim();
    const label = !hasOwnName && match.type === 'list' && listName ? listName : projectLabel(match);
    return { key: label, label, color: match.color || '', tracked: true };
  };
}

/**
 * Read list / folder ids from a ClickUp time entry, with the cached task as fallback.
 */
export function entryLocation(entry, cachedTask) {
  const loc = entry?.task_location || {};
  return {
    listId: loc.list_id ?? cachedTask?.list?.id ?? null,
    folderId: loc.folder_id ?? cachedTask?.folder?.id ?? null,
    listName: loc.list_name ?? cachedTask?.list?.name ?? null,
  };
}
