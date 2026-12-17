import React, { useState } from 'react';
import { getRiskSettings } from '../../services/risk/atRisk';

const box = {
  padding: '16px',
  background: 'var(--color-inner-bg)',
  borderRadius: '10px',
  border: '1px solid var(--color-border)',
};

const control = {
  width: '80px',
  padding: '6px 8px',
  background: 'var(--color-inner-bg)',
  border: '1px solid var(--color-border)',
  borderRadius: '6px',
  color: 'var(--color-text)',
  fontSize: '13px',
};

const label = { fontSize: '13px', fontWeight: 600, color: 'var(--color-text)' };
const hint = { fontSize: '11px', color: 'var(--color-text-muted)', marginTop: '4px' };

const FIELDS = [
  { key: 'dueSoonWorkingDays', title: 'Due soon window', unit: 'working days', min: 0, max: 30,
    hint: 'A task due within this many working days counts as "due soon".' },
  { key: 'coldWorkingDays', title: 'No tracking for', unit: 'working days', min: 0, max: 30,
    hint: 'A due-soon task is at risk when nobody tracked time on it in this many working days (0 = today only).' },
  { key: 'estimateWarnPercent', title: 'Estimate warning at', unit: '% of estimate', min: 10, max: 500,
    hint: 'Low risk when time spent reaches this share of the time estimate.' },
  { key: 'estimateHighPercent', title: 'Over estimate at', unit: '% of estimate', min: 10, max: 1000,
    hint: 'Medium risk when time spent reaches this share of the time estimate.' },
  { key: 'stuckWorkingDays', title: 'Stuck after', unit: 'working days', min: 1, max: 90,
    hint: 'Same status for longer than this is "stuck". Three times longer raises it to medium.' },
  { key: 'leaveLookaheadWorkingDays', title: 'Leave look-ahead', unit: 'working days', min: 1, max: 30,
    hint: 'Flag open tasks when everyone assigned is on approved leave for this many working days from today.' },
  { key: 'refreshMinutes', title: 'Check ClickUp every', unit: 'minutes', min: 5, max: 240,
    hint: 'Each check reads about one request per 100 open team tasks. Lower means fresher but busier.' },
];

// Keeps what is typed until the field loses focus, then saves the clamped value
const NumberField = ({ value, min, max, title, onCommit }) => {
  const [draft, setDraft] = useState(null);
  return (
    <input
      type="number"
      min={min}
      max={max}
      value={draft ?? value}
      aria-label={title}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => {
        if (draft !== null && draft !== '') onCommit(Number(draft));
        setDraft(null);
      }}
      onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }}
      style={control}
    />
  );
};

/**
 * Settings -> At-risk (Phase 4).
 * @param {Object} props.value - settings.risk
 * @param {Function} props.onChange - receives the new risk settings
 * @param {string[]} props.seenStatuses - status names seen in synced data
 */
const RiskSettingsEditor = ({ value, onChange, seenStatuses = [] }) => {
  const risk = getRiskSettings(value);
  const [newStatus, setNewStatus] = useState('');
  const set = (patch) => onChange(getRiskSettings({ ...risk, ...patch }));

  const addParked = (name) => {
    const clean = String(name || '').trim().toLowerCase();
    if (!clean || risk.parkedStatuses.includes(clean)) return;
    set({ parkedStatuses: [...risk.parkedStatuses, clean] });
    setNewStatus('');
  };

  const suggestions = [...new Set(seenStatuses.map((s) => String(s).toLowerCase()))]
    .filter((s) => !risk.parkedStatuses.includes(s))
    .sort();

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }} data-testid="risk-settings">
      <div style={box}>
        <label style={{ display: 'flex', alignItems: 'center', gap: '10px', ...label }}>
          <input type="checkbox" checked={risk.enabled} onChange={(e) => set({ enabled: e.target.checked })} />
          Show at-risk tasks
        </label>
        <div style={hint}>
          Rules only, no AI. Done tasks and excluded statuses (stopped, hold, help, blocked) are never at risk.
        </div>
      </div>

      {FIELDS.map((f) => (
        <div key={f.key} style={box}>
          <div style={label}>{f.title}</div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginTop: '8px' }}>
            <NumberField
              value={risk[f.key]}
              min={f.min}
              max={f.max}
              title={f.title}
              onCommit={(n) => set({ [f.key]: n })}
            />
            <span style={{ fontSize: '12px', color: 'var(--color-text-secondary)' }}>{f.unit}</span>
          </div>
          <div style={hint}>{f.hint}</div>
        </div>
      ))}

      <div style={box}>
        <div style={label}>Parked statuses</div>
        <div style={hint}>
          Tasks in these statuses wait on someone outside the team (for example a publisher) and are never at risk.
        </div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', marginTop: '10px' }} data-testid="parked-statuses">
          {risk.parkedStatuses.length === 0 && (
            <span style={{ fontSize: '12px', color: 'var(--color-text-muted)' }}>None yet.</span>
          )}
          {risk.parkedStatuses.map((s) => (
            <span key={s} style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', padding: '3px 8px', borderRadius: '999px', border: '1px solid var(--color-border)', fontSize: '12px', color: 'var(--color-text)' }}>
              {s}
              <button
                type="button"
                aria-label={`Remove ${s}`}
                onClick={() => set({ parkedStatuses: risk.parkedStatuses.filter((p) => p !== s) })}
                style={{ background: 'transparent', border: 'none', cursor: 'pointer', color: 'var(--color-text-muted)' }}
              >
                ✕
              </button>
            </span>
          ))}
        </div>
        <div style={{ display: 'flex', gap: '8px', marginTop: '10px' }}>
          <input
            list="risk-status-suggestions"
            value={newStatus}
            placeholder="Status name"
            onChange={(e) => setNewStatus(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') addParked(newStatus); }}
            style={{ ...control, width: '220px' }}
          />
          <datalist id="risk-status-suggestions">
            {suggestions.map((s) => <option key={s} value={s} />)}
          </datalist>
          <button
            type="button"
            onClick={() => addParked(newStatus)}
            style={{ padding: '6px 12px', borderRadius: '6px', border: '1px solid var(--color-border)', background: 'transparent', color: 'var(--color-text)', cursor: 'pointer', fontSize: '12px' }}
          >
            Add
          </button>
        </div>
      </div>
    </div>
  );
};

export default RiskSettingsEditor;
