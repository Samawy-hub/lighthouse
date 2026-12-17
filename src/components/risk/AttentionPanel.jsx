import React, { useState } from 'react';
import { useAppStore } from '../../stores/useAppStore';
import { getFontFamily, tabularNumberStyle } from '../../utils/typography';
import RiskTaskRow from './RiskTaskRow';
import AtRiskModal from './AtRiskModal';
import { RISK_LEVEL_STYLE, ageLabel } from './riskStyle';

const TOP_N = 5;

/**
 * Top of the dashboard: the tasks that most need attention now (Phase 4).
 * Shows the top 5 at-risk tasks and opens the full list.
 */
const AttentionPanel = ({ theme, enabled = true }) => {
  const atRisk = useAppStore((s) => s.atRisk);
  const requestRefresh = useAppStore((s) => s.requestAtRiskRefresh);
  const [showAll, setShowAll] = useState(false);

  if (!enabled) return null;

  const { items, totals, fetchedAt, loading, error } = atRisk;
  const top = items.slice(0, TOP_N);

  return (
    <section
      className="mb-4 bg-[var(--color-card-bg)] border border-[var(--color-border)] rounded-card p-4"
      data-testid="attention-panel"
      aria-label="Tasks that need attention"
    >
      <div className="flex items-center justify-between gap-3 flex-wrap mb-3">
        <div className="flex items-center gap-3 flex-wrap">
          <h2 className="m-0 text-sm font-bold text-[var(--color-text)]" style={{ fontFamily: getFontFamily('english') }}>
            Needs attention
          </h2>
          {['high', 'medium', 'low'].map((level) => (
            <span
              key={level}
              className="text-[11px] font-semibold px-2 py-[2px] rounded-full"
              style={{ color: RISK_LEVEL_STYLE[level].color, background: RISK_LEVEL_STYLE[level].bg, ...tabularNumberStyle }}
              data-testid={`attention-count-${level}`}
            >
              {totals[level]} {RISK_LEVEL_STYLE[level].label}
            </span>
          ))}
        </div>
        <div className="flex items-center gap-3 text-[11px] text-[var(--color-text-muted)]" style={{ fontFamily: getFontFamily('english') }}>
          <span>{loading ? 'Checking ClickUp…' : `Checked ${ageLabel(fetchedAt)}`}</span>
          <button
            type="button"
            onClick={requestRefresh}
            disabled={loading}
            className="bg-transparent border border-[var(--color-border)] rounded-md px-2 py-1 text-[11px] text-[var(--color-text-secondary)] cursor-pointer disabled:opacity-50"
          >
            Refresh
          </button>
          {items.length > TOP_N && (
            <button
              type="button"
              onClick={() => setShowAll(true)}
              className="bg-transparent border border-[var(--color-accent-border)] rounded-md px-2 py-1 text-[11px] text-[var(--color-accent)] cursor-pointer"
              data-testid="attention-show-all"
            >
              Show all {items.length}
            </button>
          )}
        </div>
      </div>

      {error && (
        <div className="text-[11px] text-[var(--color-warning)] mb-2" role="status">{error}</div>
      )}

      {top.length === 0 ? (
        <div className="text-[12px] text-[var(--color-text-muted)] py-2" data-testid="attention-empty">
          {fetchedAt ? 'Nothing at risk right now.' : 'At-risk tasks appear here after the first check.'}
        </div>
      ) : (
        <div className="grid gap-2" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))' }}>
          {top.map((item) => <RiskTaskRow key={item.id} item={item} compact />)}
        </div>
      )}

      <AtRiskModal isOpen={showAll} onClose={() => setShowAll(false)} theme={theme} />
    </section>
  );
};

export default AttentionPanel;
