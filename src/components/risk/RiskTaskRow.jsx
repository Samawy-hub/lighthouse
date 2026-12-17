import React from 'react';
import { getAdaptiveFontFamily, getFontFamily } from '../../utils/typography';
import { RISK_LEVEL_STYLE } from './riskStyle';

/**
 * One at-risk task: level, name (opens in ClickUp in a new tab), who, and the reasons.
 */
const RiskTaskRow = ({ item, compact = false }) => {
  const style = RISK_LEVEL_STYLE[item.level] || RISK_LEVEL_STYLE.low;
  const reasons = compact ? item.reasons.slice(0, 2) : item.reasons;
  return (
    <div
      className="flex items-start gap-3 px-3 py-[10px] rounded-[10px] border border-[var(--color-border-light)] bg-[var(--color-inner-bg)]"
      data-testid="risk-task-row"
      data-risk-level={item.level}
    >
      <span
        className="shrink-0 mt-[2px] text-[10px] font-bold uppercase tracking-[0.5px] px-2 py-[2px] rounded-full"
        style={{ color: style.color, background: style.bg, fontFamily: getFontFamily('english') }}
      >
        {style.label}
      </span>
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2 min-w-0">
          <a
            href={item.url}
            target="_blank"
            rel="noopener noreferrer"
            className="text-[13px] font-semibold text-[var(--color-text)] no-underline overflow-hidden text-ellipsis whitespace-nowrap hover:underline"
            style={{ fontFamily: getAdaptiveFontFamily(item.name) }}
            title={`${item.name} (opens in ClickUp)`}
          >
            {item.name}
          </a>
          {item.status && (
            <span
              className="shrink-0 text-[10px] uppercase tracking-[0.4px] px-[6px] py-[1px] rounded"
              style={{ color: item.statusColor || 'var(--color-text-muted)', border: `1px solid ${item.statusColor || 'var(--color-border)'}` }}
            >
              {item.status}
            </span>
          )}
        </div>
        <ul className="m-0 mt-1 p-0 list-none">
          {reasons.map((r) => (
            <li key={r.code} className="text-[11px] text-[var(--color-text-secondary)]" style={{ fontFamily: getFontFamily('english') }}>
              {r.text}
            </li>
          ))}
          {compact && item.reasons.length > reasons.length && (
            <li className="text-[11px] text-[var(--color-text-muted)]">+{item.reasons.length - reasons.length} more</li>
          )}
        </ul>
      </div>
      <div className="shrink-0 flex -space-x-1" title={item.assignees.map((a) => a.name).join(', ')}>
        {item.assignees.slice(0, 3).map((a) => (
          <span
            key={a.id}
            className="w-6 h-6 rounded-full flex items-center justify-center text-[9px] font-semibold border border-[var(--color-card-bg)]"
            style={a.color
              ? { background: a.color, color: '#fff' }
              : { background: 'var(--color-subtle-bg)', color: 'var(--color-text)' }}
          >
            {a.initials}
          </span>
        ))}
      </div>
    </div>
  );
};

export default RiskTaskRow;
