import React, { useState } from 'react';
import { fetchWorkspaceHierarchy } from '../../utils/clickupHelpers';
import {
  normalizeTrackedProjects,
  projectLabel,
  DEFAULT_PROJECT_COLOR,
} from '../../utils/trackedProjects';

const box = {
  padding: '12px',
  background: 'var(--color-inner-bg)',
  borderRadius: '10px',
  border: '1px solid var(--color-border)',
};

const control = {
  padding: '6px 8px',
  background: 'var(--color-inner-bg)',
  border: '1px solid var(--color-border)',
  borderRadius: '6px',
  color: 'var(--color-text)',
  fontSize: '13px',
};

const smallButton = {
  ...control,
  cursor: 'pointer',
  whiteSpace: 'nowrap',
};

/**
 * Settings editor for the ClickUp lists and folders the dashboard groups work under.
 * Loading the workspace uses read-only GET requests only.
 *
 * @param {Array} props.value - settings.clickup.projectsToTrack
 * @param {Function} props.onChange - receives the new projectsToTrack array
 * @param {string} props.apiKey
 * @param {string} props.teamId
 */
const TrackedProjectsEditor = ({ value, onChange, apiKey, teamId }) => {
  const projects = normalizeTrackedProjects(value);
  const [hierarchy, setHierarchy] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [filter, setFilter] = useState('');

  const isTracked = (type, id) => projects.some((p) => p.type === type && p.id === String(id));

  const add = (type, item) => {
    if (isTracked(type, item.id)) return;
    onChange([...projects, { id: String(item.id), type, name: item.name, displayName: '', color: '' }]);
  };

  const update = (index, patch) => {
    onChange(projects.map((p, i) => (i === index ? { ...p, ...patch } : p)));
  };

  const remove = (index) => {
    onChange(projects.filter((_, i) => i !== index));
  };

  const load = async () => {
    if (!apiKey || !teamId) {
      setError('API key and Team ID required');
      return;
    }
    setLoading(true);
    setError(null);
    try {
      setHierarchy(await fetchWorkspaceHierarchy(apiKey, teamId));
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  };

  const q = filter.trim().toLowerCase();
  const matches = (name) => !q || String(name || '').toLowerCase().includes(q);

  const row = (type, item, depth, extra = null) => {
    const tracked = isTracked(type, item.id);
    return (
      <div
        key={`${type}:${item.id}`}
        style={{ display: 'flex', alignItems: 'center', gap: '8px', padding: '4px 0', paddingLeft: `${depth * 16}px` }}
      >
        <span style={{ fontSize: '13px' }}>{type === 'folder' ? '📁' : '📄'}</span>
        <span style={{ flex: 1, fontSize: '13px', color: 'var(--color-text)' }}>{item.name}</span>
        {extra}
        <button
          type="button"
          style={{ ...smallButton, opacity: tracked ? 0.5 : 1 }}
          disabled={tracked}
          onClick={() => add(type, item)}
          aria-label={`Add ${type} ${item.name}`}
        >
          {tracked ? 'Added' : 'Add'}
        </button>
      </div>
    );
  };

  return (
    <div data-testid="tracked-projects-editor" style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
      {projects.length === 0 ? (
        <div style={{ ...box, fontSize: '13px', color: 'var(--color-text-secondary)' }}>
          No projects added yet. The dashboard groups work by ClickUp list name until you add lists or folders here.
        </div>
      ) : (
        <div style={{ ...box, display: 'flex', flexDirection: 'column', gap: '8px' }}>
          {projects.map((p, i) => (
            <div key={`${p.type}:${p.id}`} data-testid="tracked-project" style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
              <input
                type="color"
                value={p.color || DEFAULT_PROJECT_COLOR}
                onChange={(e) => update(i, { color: e.target.value })}
                aria-label={`Color for ${projectLabel(p)}`}
                style={{ width: '32px', height: '28px', padding: 0, border: 'none', background: 'transparent', cursor: 'pointer' }}
              />
              <input
                type="text"
                value={p.displayName}
                placeholder={p.name || `List ${p.id}`}
                onChange={(e) => update(i, { displayName: e.target.value })}
                aria-label={`Display name for ${projectLabel(p)}`}
                style={{ ...control, flex: 1, minWidth: '140px' }}
              />
              <span style={{ fontSize: '12px', color: 'var(--color-text-muted)' }}>
                {p.type === 'folder' ? 'Folder' : 'List'}{p.name ? ` · ${p.name}` : ''}
              </span>
              <button type="button" style={smallButton} onClick={() => remove(i)} aria-label={`Remove ${projectLabel(p)}`}>
                Remove
              </button>
            </div>
          ))}
          <div style={{ fontSize: '12px', color: 'var(--color-text-muted)' }}>
            Work in lists that are not added here shows under “Other”.
          </div>
        </div>
      )}

      <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
        <button type="button" style={smallButton} onClick={load} disabled={loading}>
          {loading ? 'Loading…' : hierarchy ? 'Reload workspace' : 'Add list or folder'}
        </button>
        {hierarchy && (
          <input
            type="text"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            placeholder="Search lists and folders"
            aria-label="Search lists and folders"
            style={{ ...control, flex: 1, minWidth: '160px' }}
          />
        )}
      </div>

      {error && (
        <div style={{ padding: '8px 12px', borderRadius: '6px', fontSize: '13px', background: 'rgba(239,68,68,0.1)', color: '#EF4444' }}>
          {error}
        </div>
      )}

      {hierarchy && (
        <div data-testid="workspace-hierarchy" style={{ ...box, maxHeight: 'min(320px, 45vh)', overflowY: 'auto' }}>
          {hierarchy.map((space) => {
            const folders = space.folders
              .map((f) => ({ ...f, shownLists: matches(f.name) ? f.lists : f.lists.filter((l) => matches(l.name)) }))
              .filter((f) => matches(f.name) || f.shownLists.length > 0);
            const lists = space.lists.filter((l) => matches(l.name));
            if (folders.length === 0 && lists.length === 0) return null;
            return (
              <div key={space.id} style={{ marginBottom: '8px' }}>
                <div style={{ fontSize: '12px', fontWeight: 600, color: 'var(--color-text-secondary)', padding: '4px 0' }}>
                  {space.name}
                </div>
                {folders.map((folder) => (
                  <React.Fragment key={folder.id}>
                    {row('folder', folder, 1)}
                    {folder.shownLists.map((list) =>
                      row('list', list, 2, (
                        <span style={{ fontSize: '12px', color: 'var(--color-text-muted)' }}>{list.task_count} tasks</span>
                      ))
                    )}
                  </React.Fragment>
                ))}
                {lists.map((list) =>
                  row('list', list, 1, (
                    <span style={{ fontSize: '12px', color: 'var(--color-text-muted)' }}>{list.task_count} tasks</span>
                  ))
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};

export default TrackedProjectsEditor;
