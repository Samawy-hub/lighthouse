import React, { useState } from 'react';
import { useAppStore } from '../../stores/useAppStore';
import { tabularNumberStyle } from '../../utils/typography';
import AtRiskModal from './AtRiskModal';
import { RISK_LEVEL_STYLE } from './riskStyle';

/**
 * Small "N at risk" badge on a member card (Phase 4). Counts high and medium tasks only,
 * so low signals do not crowd the cards. Opens the at-risk list for this member.
 */
const MemberRiskBadge = ({ clickUpId, theme }) => {
  const counts = useAppStore((s) => (clickUpId ? s.atRisk.byMember[String(clickUpId)] : null));
  const [open, setOpen] = useState(false);
  const shown = counts ? counts.high + counts.medium : 0;
  if (!shown) return null;
  const style = counts.high > 0 ? RISK_LEVEL_STYLE.high : RISK_LEVEL_STYLE.medium;
  return (
    <>
      <button
        type="button"
        data-testid="member-risk-badge"
        onClick={(e) => { e.stopPropagation(); setOpen(true); }}
        title={`${counts.high} high, ${counts.medium} medium, ${counts.low} low at-risk tasks`}
        className="inline-flex items-center gap-1 mt-1 px-2 py-[1px] rounded-full text-[10px] font-semibold border-none cursor-pointer"
        style={{ color: style.color, background: style.bg, ...tabularNumberStyle }}
      >
        ⚠ {shown} at risk
      </button>
      {open && (
        <span onClick={(e) => e.stopPropagation()}>
          <AtRiskModal isOpen={open} onClose={() => setOpen(false)} theme={theme} memberId={clickUpId} />
        </span>
      )}
    </>
  );
};

export default MemberRiskBadge;
