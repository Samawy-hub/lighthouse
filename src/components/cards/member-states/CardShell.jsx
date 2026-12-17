import React from 'react';
import Avatar from '../../ui/Avatar';
import StatusBadge from '../../ui/StatusBadge';
import { getTextFontStyle, tabularNumberStyle } from '../../../utils/typography';
import { formatHoursToHM, formatMinutesToHM } from '../../../utils/timeFormat';
import { memberHoursBand, hoursBandColor, hoursBandLabel } from '../../../utils/hoursBand';
import MemberRiskBadge from '../../risk/MemberRiskBadge';

// '08:00' -> '8:00 AM' (Settings store the work window in 24 h format)
const formatClock = (hhmm) => {
  const [h, m] = String(hhmm).split(':').map(Number);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return hhmm;
  const period = h >= 12 ? 'PM' : 'AM';
  const hour12 = h % 12 === 0 ? 12 : h % 12;
  return `${hour12}:${String(m).padStart(2, '0')} ${period}`;
};

/**
 * CardShell - Shared wrapper for all member card states
 * Provides consistent border, avatar, name, status badge, footer, and click handling
 */
const CardShell = ({
  member,
  theme,
  onClick,
  statusTime,
  children,
  opacity = 1,
  avatarFilter = 'none',
  hideFooter = false,
  workingDays = 1, // Number of working days for multi-day ranges
}) => {
  const { name, status, profilePicture, clickUpColor, tracked, tasks, done, breaks, score } = member;

  // Use per-member leave-deducted workingDays if available, else fall back to team-level prop
  const memberWorkingDays = member.workingDays ?? workingDays;
  // Hours band (min..max per day) over this member's working days
  const hours = memberHoursBand(member, memberWorkingDays);
  const progressPercent = hours.percentOfMax;
  const bandColor = hoursBandColor(hours.state);
  const minMarkerPercent = hours.maxTarget > 0 ? (hours.minTarget / hours.maxTarget) * 100 : 0;

  // Get score color based on percentage
  const getScoreColor = (percent) => {
    if (percent >= 80) return 'var(--color-success)';
    if (percent >= 60) return 'var(--color-warning)';
    return 'var(--color-danger)';
  };

  return (
    <div
      onClick={() => onClick && onClick(member)}
      data-testid="member-card"
      className="relative rounded-card border cursor-pointer transition-all duration-200 overflow-hidden flex flex-col w-full"
      style={{
        background: 'var(--color-card-bg)',
        backdropFilter: 'var(--effect-backdrop-blur)',
        WebkitBackdropFilter: 'var(--effect-backdrop-blur)',
        borderColor: 'var(--color-border)',
        boxShadow: 'var(--effect-card-shadow)',
        opacity,
        height: '100%',
      }}
      onMouseEnter={(e) => {
        if (onClick) {
          e.currentTarget.style.transform = 'translateY(-2px)';
          // hex opacity suffix — keep inline
          e.currentTarget.style.boxShadow = `0 4px 16px ${theme.border}60`;
        }
      }}
      onMouseLeave={(e) => {
        if (onClick) {
          e.currentTarget.style.transform = 'translateY(0)';
          e.currentTarget.style.boxShadow = 'var(--effect-card-shadow)';
        }
      }}
    >
      {/* Header Row: Avatar + Name + Status */}
      <div className="p-4 flex gap-3 items-start">
        <div style={{ filter: avatarFilter }}>
          <Avatar
            name={name}
            status={status}
            theme={theme}
            size={40}
            profilePicture={profilePicture}
            clickUpColor={clickUpColor}
          />
        </div>

        <div className="flex-1 min-w-0">
          <div
            className="text-sm font-bold mb-0.5"
            style={{
              color: 'var(--color-text)',
              ...getTextFontStyle(name),
            }}
          >
            {name}
          </div>
          {statusTime && (
            <div
              className="text-[10px] font-medium"
              style={{ color: 'var(--color-text-muted)' }}
            >
              {statusTime}
            </div>
          )}
          <MemberRiskBadge clickUpId={member.clickUpId} theme={theme} />
        </div>

        <StatusBadge status={status} theme={theme} size="small" />
      </div>

      {/* Divider */}
      <div
        className="h-px mx-4"
        style={{
          background: `linear-gradient(90deg, transparent 0%, var(--color-border-light) 50%, transparent 100%)`,
        }}
      />

      {/* Content - passed as children (flex-1 to push footer down) */}
      <div className="flex-1">
        {children}
      </div>

      {/* Fixed Footer: Progress Bar + Bottom Metrics (hidden for compact cards) */}
      {!hideFooter && (
        <div className="mt-auto">
          {/* Progress Bar - Goal (Daily or Multi-Day) */}
          <div className="px-4 pb-4">
            <div className="flex items-center justify-between mb-1.5">
              <span className="text-[10px] font-semibold" style={{ color: 'var(--color-text-muted)' }}>
                {memberWorkingDays > 1 ? `${memberWorkingDays}-Day Goal` : 'Daily Goal'}
              </span>
              <span className="text-[11px] font-bold" style={tabularNumberStyle}>
                <span style={{ color: 'var(--color-text)' }}>{formatHoursToHM(tracked)}</span>{' '}
                <span style={{ color: 'var(--color-text-muted)' }}>
                  / {hours.minTarget === hours.maxTarget
                    ? formatHoursToHM(hours.maxTarget)
                    : `${formatHoursToHM(hours.minTarget)}–${formatHoursToHM(hours.maxTarget)}`}
                </span>{' '}
                <span data-testid="hours-band" data-band={hours.state} style={{ color: bandColor }}>
                  {hours.state === 'over' || hours.state === 'none'
                    ? hoursBandLabel(hours.state)
                    : `${Math.round(progressPercent)}%`}
                </span>
              </span>
            </div>

            {/* Progress Bar */}
            <div
              className="w-full h-1.5 rounded overflow-hidden relative"
              style={{
                // theme.type check — no CSS var equivalent, keep inline
                background: theme.type === 'dark' ? 'rgba(255,255,255,0.05)' : 'rgba(0,0,0,0.08)',
              }}
            >
              <div
                className="h-full rounded transition-all duration-500"
                style={{
                  width: `${Math.min(progressPercent, 100)}%`,
                  background: bandColor,
                }}
              />
              {minMarkerPercent > 0 && minMarkerPercent < 100 && (
                <div
                  aria-hidden="true"
                  className="absolute top-0 h-full"
                  style={{ left: `${minMarkerPercent}%`, width: '1px', background: 'var(--color-text-muted)', opacity: 0.6 }}
                />
              )}
            </div>

            {/* Target Time */}
            <div className="mt-1">
              <span className="text-[9px] font-medium" style={{ color: 'var(--color-text-muted)' }}>
                Work hours: {formatClock(member?.workWindow?.start || '08:00')} – {formatClock(member?.workWindow?.end || '18:00')}
              </span>
            </div>
          </div>

          {/* Bottom Metrics (4 columns) */}
          <div className="grid grid-cols-4 border-t" style={{ borderColor: 'var(--color-border-light)' }}>
            {[
              {
                label: 'SPAN',
                value: formatMinutesToHM(Math.round(tracked * 60 + (breaks?.total || 0))),
                color: 'var(--color-text)',
              },
              {
                label: 'BREAKS',
                value: formatMinutesToHM(breaks?.total || 0),
                color: 'var(--color-break)',
              },
              {
                label: 'TASKS',
                doneCount: done,
                totalCount: tasks,
              },
              {
                label: 'SCORE',
                scorePercent: score ?? 0,
              },
            ].map((metric, i) => (
              <div
                key={i}
                className="py-3 px-2 text-center border-r last:border-r-0"
                style={{ borderColor: 'var(--color-border-light)' }}
              >
                <div className="text-[9px] font-bold mb-1 uppercase tracking-wide" style={{ color: 'var(--color-text-muted)' }}>
                  {metric.label}
                </div>
                <div
                  className="text-[13px] font-bold"
                  style={{
                    color: metric.label === 'SCORE' && metric.scorePercent !== undefined
                      ? getScoreColor(metric.scorePercent)
                      : metric.color || 'var(--color-text)',
                    ...tabularNumberStyle,
                  }}
                >
                  {metric.label === 'TASKS' && metric.doneCount !== undefined && metric.totalCount !== undefined ? (
                    <>
                      <span style={{ color: 'var(--color-success)' }}>{metric.doneCount}</span>
                      <span style={{ color: 'var(--color-text-muted)' }}>/</span>
                      <span>{metric.totalCount}</span>
                    </>
                  ) : metric.label === 'SCORE' && metric.scorePercent !== undefined ? (
                    `${Math.round(metric.scorePercent)}%`
                  ) : (
                    metric.value
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};

export default CardShell;
