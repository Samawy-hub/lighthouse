import React, { useMemo, useState } from 'react';
import { getStatusRules } from '../../utils/taskStatus';

const TYPE_OPTIONS = [
  { value: 'closed', label: 'Closed' },
  { value: 'done', label: 'Done (review / QC steps)' },
  { value: 'custom', label: 'Custom (active)' },
  { value: 'open', label: 'Open (not started)' },
];

const CLASS_OPTIONS = [
  { value: '', label: 'Automatic' },
  { value: 'done', label: 'Done' },
  { value: 'progress', label: 'In progress' },
  { value: 'excluded', label: 'Excluded' },
];

const box = {
  padding: '16px',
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

/**
 * Settings editor for how task statuses count in the score and project cards.
 * Status names seen in the current data are listed so the admin can map them.
 *
 * @param {Object} props.value - settings.clickup.statusRules
 * @param {Function} props.onChange - receives the new statusRules object
 * @param {string[]} props.seenStatuses - status names seen in synced data
 */
const StatusRulesEditor = ({ value, onChange, seenStatuses = [] }) => {
  const rules = getStatusRules(value);
  const [newName, setNewName] = useState('');

  const names = useMemo(() => {
    const all = new Set([...seenStatuses.map((s) => String(s).trim().toLowerCase()), ...Object.keys(rules.statuses)]);
    all.delete('');
    all.delete('unknown');
    return [...all].sort();
  }, [seenStatuses, rules.statuses]);

  const setType = (type, checked) => {
    const doneTypes = checked
      ? [...new Set([...rules.doneTypes, type])]
      : rules.doneTypes.filter((t) => t !== type);
    onChange({ ...rules, doneTypes });
  };

  const setStatus = (name, cls) => {
    const statuses = { ...rules.statuses };
    if (cls) statuses[name] = cls;
    else delete statuses[name];
    onChange({ ...rules, statuses });
  };

  const addName = () => {
    const name = newName.trim().toLowerCase();
    if (!name) return;
    setStatus(name, rules.statuses[name] || 'done');
    setNewName('');
  };

  return (
    <div style={box} data-testid="status-rules-editor">
      <div style={{ fontSize: '14px', fontWeight: '600', color: 'var(--color-text)' }}>Task statuses</div>
      <p style={{ margin: '4px 0 12px', fontSize: '12px', color: 'var(--color-text-secondary)', lineHeight: 1.5 }}>
        Which statuses count as done in the score and in project cards. Stopped, hold, help and blocked are
        excluded automatically (they do not lower completion).
      </p>

      <div style={{ fontSize: '12px', fontWeight: '600', color: 'var(--color-text-muted)', marginBottom: '6px' }}>
        ClickUp status types that count as done
      </div>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '12px', marginBottom: '14px' }}>
        {TYPE_OPTIONS.map((t) => (
          <label key={t.value} style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '13px', color: 'var(--color-text)' }}>
            <input
              type="checkbox"
              checked={rules.doneTypes.includes(t.value)}
              onChange={(e) => setType(t.value, e.target.checked)}
            />
            {t.label}
          </label>
        ))}
      </div>

      <div style={{ fontSize: '12px', fontWeight: '600', color: 'var(--color-text-muted)', marginBottom: '6px' }}>
        Per-status choice
      </div>
      {names.length === 0 && (
        <p style={{ margin: '0 0 8px', fontSize: '12px', color: 'var(--color-text-muted)' }}>
          Statuses appear here after the first sync.
        </p>
      )}
      <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', maxHeight: '220px', overflowY: 'auto' }}>
        {names.map((name) => (
          <div key={name} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' }}>
            <span style={{ fontSize: '13px', color: 'var(--color-text)' }}>{name}</span>
            <select
              aria-label={`Count status ${name} as`}
              value={rules.statuses[name] || ''}
              onChange={(e) => setStatus(name, e.target.value)}
              style={control}
            >
              {CLASS_OPTIONS.map((o) => (
                <option key={o.value} value={o.value}>{o.label}</option>
              ))}
            </select>
          </div>
        ))}
      </div>

      <div style={{ display: 'flex', gap: '8px', marginTop: '10px' }}>
        <input
          type="text"
          placeholder="Add a status name"
          value={newName}
          onChange={(e) => setNewName(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && addName()}
          style={{ ...control, flex: 1 }}
        />
        <button type="button" onClick={addName} style={{ ...control, cursor: 'pointer' }}>Add</button>
      </div>
    </div>
  );
};

export default StatusRulesEditor;
