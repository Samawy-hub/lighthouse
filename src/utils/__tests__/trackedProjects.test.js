import { describe, it, expect } from 'vitest';
import {
  normalizeTrackedProjects,
  createProjectResolver,
  projectLabel,
  entryLocation,
  OTHER_PROJECT_NAME,
} from '../trackedProjects';
import { calculateFastProjectBreakdown } from '../../services/sync/projects';
import { sanitizeSettings } from '../settingsValidation';
import { DEFAULT_SETTINGS } from '../../constants/defaults';

describe('normalizeTrackedProjects', () => {
  it('migrates old plain list IDs to list entries', () => {
    expect(normalizeTrackedProjects(['111', 222])).toEqual([
      { id: '111', type: 'list', name: '', displayName: '', color: '' },
      { id: '222', type: 'list', name: '', displayName: '', color: '' },
    ]);
  });

  it('keeps folder entries, drops duplicates, invalid colors and empty ids', () => {
    const out = normalizeTrackedProjects([
      { id: 'f1', type: 'folder', name: 'Covers', displayName: 'Cover design', color: '#ff0000' },
      { id: 'f1', type: 'folder', name: 'dup' },
      { id: '', type: 'list' },
      { id: 'l1', name: 'Typesetting', color: 'red' },
      null,
    ]);
    expect(out).toHaveLength(2);
    expect(out[0]).toMatchObject({ id: 'f1', type: 'folder', displayName: 'Cover design', color: '#ff0000' });
    expect(out[1]).toMatchObject({ id: 'l1', type: 'list', color: '' });
  });

  it('returns [] for anything that is not an array', () => {
    expect(normalizeTrackedProjects(undefined)).toEqual([]);
    expect(normalizeTrackedProjects('abc')).toEqual([]);
  });
});

describe('projectLabel', () => {
  it('prefers display name, then ClickUp name, then the id', () => {
    expect(projectLabel({ id: '1', name: 'A', displayName: 'B' })).toBe('B');
    expect(projectLabel({ id: '1', name: 'A', displayName: '  ' })).toBe('A');
    expect(projectLabel({ id: '1', name: '', displayName: '' })).toBe('List 1');
  });
});

describe('createProjectResolver', () => {
  it('returns null when nothing is configured (old grouping by list name)', () => {
    expect(createProjectResolver([])).toBeNull();
    expect(createProjectResolver(undefined)).toBeNull();
  });

  it('matches a list before its folder and sends the rest to Other', () => {
    const resolve = createProjectResolver([
      { id: 'f1', type: 'folder', name: 'Publishing services', color: '#00aa00' },
      { id: 'l9', type: 'list', name: 'Rush jobs', displayName: 'Urgent' },
    ]);
    expect(resolve({ listId: 'l1', folderId: 'f1' })).toEqual({ key: 'Publishing services', label: 'Publishing services', color: '#00aa00', tracked: true });
    expect(resolve({ listId: 'l9', folderId: 'f1' }).label).toBe('Urgent');
    expect(resolve({ listId: 'x', folderId: 'y' })).toMatchObject({ key: OTHER_PROJECT_NAME, tracked: false });
  });
});

describe('entryLocation', () => {
  it('reads ids from the time entry and falls back to the cached task', () => {
    expect(entryLocation({ task_location: { list_id: 'l1', folder_id: 'f1', list_name: 'L' } })).toEqual({ listId: 'l1', folderId: 'f1', listName: 'L' });
    expect(entryLocation({}, { list: { id: 'l2', name: 'M' }, folder: { id: 'f2' } })).toEqual({ listId: 'l2', folderId: 'f2', listName: 'M' });
  });
});

describe('calculateFastProjectBreakdown with tracked projects', () => {
  const entry = (taskId, listId, folderId, listName, status = 'in progress', type = 'custom') => ({
    duration: String(60 * 60 * 1000),
    task: { id: taskId, name: `Task ${taskId}`, status: { status, type } },
    task_location: { list_id: listId, folder_id: folderId, list_name: listName },
    user: { id: 1, username: 'Dalia Ismail' },
  });
  const entries = [
    entry('t1', 'l1', 'f1', 'Cover queue A'),
    entry('t2', 'l2', 'f1', 'Cover queue B', 'complete', 'closed'),
    entry('t3', 'l3', 'f2', 'Typesetting'),
    entry('t4', 'l4', 'f3', 'Misc'),
  ];

  it('groups by list name when nothing is tracked (unchanged behaviour)', () => {
    const out = calculateFastProjectBreakdown(entries, {}, null, null, []);
    expect(Object.keys(out).sort()).toEqual(['Cover queue A', 'Cover queue B', 'Misc', 'Typesetting']);
  });

  it('groups a folder under one display name and color, untracked under Other', () => {
    const out = calculateFastProjectBreakdown(entries, {}, null, null, [
      { id: 'f1', type: 'folder', name: 'Covers', displayName: 'Cover design', color: '#123456' },
      { id: 'l3', type: 'list', name: 'Typesetting' },
    ]);
    expect(Object.keys(out).sort()).toEqual(['Cover design', OTHER_PROJECT_NAME, 'Typesetting']);
    expect(out['Cover design'].totalTasks).toBe(2);
    expect(out['Cover design'].completedTasks).toBe(1);
    expect(out['Cover design'].color).toBe('#123456');
    expect(out['Cover design'].trackedToday).toBeCloseTo(2);
    expect(out[OTHER_PROJECT_NAME].tracked).toBe(false);
    expect(out.Typesetting.tracked).toBe(true);
  });

  it('migrated plain list IDs still group the same work', () => {
    const settings = sanitizeSettings({ clickup: { projectsToTrack: ['l3'] } }, DEFAULT_SETTINGS);
    const out = calculateFastProjectBreakdown(entries, {}, null, null, settings.clickup.projectsToTrack);
    expect(out.Typesetting.totalTasks).toBe(1);
    expect(out[OTHER_PROJECT_NAME].totalTasks).toBe(3);
  });
});
