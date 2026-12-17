import React, { useEffect, useMemo, useState } from 'react';
import { useAppStore } from '../../stores/useAppStore';
import { getFontFamily } from '../../utils/typography';
import ModalShell, { EmptyState } from '../modals/ModalShell';
import RiskTaskRow from './RiskTaskRow';
import { RISK_LEVEL_STYLE, ageLabel } from './riskStyle';

const PAGE = 50;

const SIGNALS = [
  { code: 'all', label: 'All reasons' },
  { code: 'overdue', label: 'Overdue' },
  { code: 'dueSoonCold', label: 'Due soon, no tracking' },
  { code: 'overEstimate', label: 'Over estimate' },
  { code: 'stuck', label: 'Stuck' },
  { code: 'assigneeAway', label: 'Assignee on leave' },
];

/**
 * Every at-risk task, with filters by level, reason and member (Phase 4).
 */
const AtRiskModal = ({ isOpen, onClose, theme, memberId = null }) => {
  const atRisk = useAppStore((s) => s.atRisk);
  const [level, setLevel] = useState('all');
  const [signal, setSignal] = useState('all');
  const [member, setMember] = useState(memberId ? String(memberId) : 'all');
  const [shown, setShown] = useState(PAGE);

  useEffect(() => {
    if (isOpen) {
      setMember(memberId ? String(memberId) : 'all');
      setShown(PAGE);
    }
  }, [isOpen, memberId]);

  const people = useMemo(() => {
    const map = new Map();
    for (const item of atRisk.items) for (const a of item.assignees) if (!map.has(a.id)) map.set(a.id, a.name);
    return [...map.entries()].sort((a, b) => a[1].localeCompare(b[1]));
  }, [atRisk.items]);

  const filtered = useMemo(() => atRisk.items.filter((item) =>
    (level === 'all' || item.level === level) &&
    (signal === 'all' || item.reasons.some((r) => r.code === signal)) &&
    (member === 'all' || item.assignees.some((a) => a.id === member)),
  ), [atRisk.items, level, signal, member]);

  const selectClass = 'bg-[var(--color-inner-bg)] border border-[var(--color-border)] rounded-md px-2 py-1 text-[12px] text-[var(--color-text)]';

  return (
    <ModalShell isOpen={isOpen} onClose={onClose} title="At-risk tasks" icon="⚠️" theme={theme} maxWidth="960px" testId="at-risk-modal">
      <div className="flex items-center gap-2 flex-wrap mb-3" style={{ fontFamily: getFontFamily('english') }}>
        <div className="flex gap-1" role="group" aria-label="Level">
          {['all', 'high', 'medium', 'low'].map((l) => (
            <button
              key={l}
              type="button"
              onClick={() => { setLevel(l); setShown(PAGE); }}
              aria-pressed={level === l}
              className="px-3 py-1 rounded-full text-[12px] font-semibold border cursor-pointer"
              style={{
                color: l === 'all' ? 'var(--color-text)' : RISK_LEVEL_STYLE[l].color,
                background: level === l ? (l === 'all' ? 'var(--color-subtle-bg)' : RISK_LEVEL_STYLE[l].bg) : 'transparent',
                borderColor: level === l ? 'currentColor' : 'var(--color-border)',
              }}
            >
              {l === 'all' ? `All ${atRisk.totals.total}` : `${RISK_LEVEL_STYLE[l].label} ${atRisk.totals[l]}`}
            </button>
          ))}
        </div>
        <select aria-label="Reason" value={signal} onChange={(e) => { setSignal(e.target.value); setShown(PAGE); }} className={selectClass}>
          {SIGNALS.map((s) => <option key={s.code} value={s.code}>{s.label}</option>)}
        </select>
        <select aria-label="Member" value={member} onChange={(e) => { setMember(e.target.value); setShown(PAGE); }} className={selectClass} data-testid="at-risk-member-filter">
          <option value="all">Everyone</option>
          {people.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
        </select>
        <span className="ml-auto text-[11px] text-[var(--color-text-muted)]">Checked {ageLabel(atRisk.fetchedAt)}</span>
      </div>

      {(atRisk.approxStuck || atRisk.truncated || (atRisk.fetchedAt && !atRisk.trackingKnown)) && (
        <ul className="m-0 mb-3 pl-4 text-[11px] text-[var(--color-text-muted)]">
          {atRisk.approxStuck && <li>Time in status is off in ClickUp, so "stuck" uses the last change to the task (approx.).</li>}
          {atRisk.truncated && <li>The team has more open tasks than one check reads; the oldest pages were left out.</li>}
          {atRisk.fetchedAt && !atRisk.trackingKnown && <li>Recent tracked time could not be read, so "due soon, no tracking" is skipped this time.</li>}
        </ul>
      )}

      {filtered.length === 0 ? (
        <EmptyState theme={theme} icon="✅" title="No tasks match" subtitle="Try another level, reason or member" />
      ) : (
        <div className="grid gap-2" data-testid="at-risk-list">
          {filtered.slice(0, shown).map((item) => <RiskTaskRow key={item.id} item={item} />)}
          {filtered.length > shown && (
            <button
              type="button"
              onClick={() => setShown(shown + PAGE)}
              className="mt-1 bg-transparent border border-[var(--color-border)] rounded-md px-3 py-2 text-[12px] text-[var(--color-text-secondary)] cursor-pointer"
            >
              Show {Math.min(PAGE, filtered.length - shown)} more of {filtered.length - shown}
            </button>
          )}
        </div>
      )}
    </ModalShell>
  );
};

export default AtRiskModal;
