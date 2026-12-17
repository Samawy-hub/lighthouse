import React from 'react';
import CardShell from './CardShell';
import { getTextFontStyle, tabularNumberStyle, safeText } from '../../../utils/typography';
import { formatHoursToHM, formatMinutesToHM } from '../../../utils/timeFormat';
import { useAppStore } from '../../../stores/useAppStore';

// Utility to detect RTL text (Arabic)
const isRTL = (text) => /[\u0600-\u06FF]/.test(text);

// Format time elapsed
const formatTimeElapsed = (minutes) => {
  if (!minutes || minutes === 0) return 'now';
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  const mins = minutes % 60;
  if (mins === 0) return `${hours}h ago`;
  return `${hours}h ${mins}m ago`;
};

// Format last-seen minutes back to "Sun 10 Jan"
const formatLastSeenDate = (minutes) => {
  if (!minutes) return null;
  const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const d = new Date(Date.now() - minutes * 60000);
  return `${DAYS[d.getDay()]} ${d.getDate()} ${MONTHS[d.getMonth()]}`;
};

// Hardcoded hex constants for offline gradient (avoids theme.offlineLight/theme.offline hex suffix pattern)
const OFFLINE_LIGHT = '#9CA3AF';
const OFFLINE = '#6B7280';

/**
 * OfflineCard - Member card for "offline" status
 * Features: gray border, 70% opacity, last seen info
 */
const OfflineCard = ({ member, theme, onClick, workingDays = 1 }) => {
  const dateRange = useAppStore(state => state.dateRange);
  const isToday = !dateRange?.startDate || dateRange?.preset === 'today';

  const {
    task: rawTask,
    taskStatus: rawTaskStatus,
    taskStatusColor,
    location: rawLocation,
    project: rawProject,
    tracked,
    tasks,
    done,
    breaks,
    startTime,
    endTime,
    lastSeen,
    publisher: rawPublisher,
    genre: rawGenre,
    assignees = [],
    tags = [],
    score,
  } = member;

  // Coerce text fields to safe strings — guards against legacy IndexedDB data
  // storing raw ClickUp objects (list/status) which would crash React (#31).
  const task = safeText(rawTask);
  const taskStatus = safeText(rawTaskStatus);
  const location = safeText(rawLocation);
  const project = safeText(rawProject);
  const publisher = safeText(rawPublisher);
  const genre = safeText(rawGenre);


  // Hardcoded hex constants — avoids theme.offlineLight/offline hex suffix pattern
  const timerStyle = {
    background: `linear-gradient(135deg, ${OFFLINE_LIGHT} 0%, ${OFFLINE} 100%)`,
    backgroundClip: 'text',
    WebkitBackgroundClip: 'text',
    WebkitTextFillColor: 'transparent',
    MozBackgroundClip: 'text',
    MozTextFillColor: 'transparent',
    display: 'inline-block',
  };

  return (
    <CardShell
      member={member}
      theme={theme}
      onClick={onClick}
      statusTime={isToday ? (endTime ? `Started ${startTime} – lasted ${endTime}` : (startTime ? `Started ${startTime}` : '—')) : null}
      opacity={0.75}
      avatarFilter="grayscale(30%)"
      workingDays={workingDays}
    >
      {/* Inner Content Area - Glass morphism nested card */}
      <div className="m-4 p-4 rounded-xl border border-white/[0.08]" style={{ background: 'var(--color-inner-bg)' }}>
        {/* Session Header + Timer */}
        <div className="flex items-start justify-between mb-3">
          <div className="flex-1">
            <div className="text-[10px] font-semibold mb-1 uppercase tracking-wider" style={{ color: 'var(--color-text-muted)' }}>
              Last Activity
            </div>
            <div className="text-xl font-bold leading-tight min-h-[24px]" style={timerStyle}>
              {isToday
                ? `Offline ${formatTimeElapsed(lastSeen)}`
                : `Stopped ${formatLastSeenDate(lastSeen) || '—'}`}
            </div>
            {/* Previous tracked time */}
            {member.previousTimer && (
              <div className="text-[11px] font-medium mt-1" style={{ color: 'var(--color-text-muted)' }}>
                Previous: {member.previousTimer}
              </div>
            )}
          </div>
        </div>

        {/* Task Info Box - Last task */}
        <div className="p-3 rounded-lg border" style={{ background: 'var(--color-subtle-bg)', borderColor: 'var(--color-border-light)' }}>
          {/* Location + Status Badge — same line */}
          {((location || project) || taskStatus) && (
            <div className="flex items-center justify-between gap-2 mb-2.5">
              {(location || project) ? (
                <div
                  className="text-[10px] font-bold truncate"
                  style={{
                    color: 'var(--color-text-muted)',
                    ...getTextFontStyle(location || project),
                    direction: isRTL(location || project) ? 'rtl' : 'ltr',
                  }}
                >
                  {location || project}
                </div>
              ) : <div />}
              {taskStatus && (
                <div
                  className="shrink-0 px-2 py-0.5 rounded-md text-[9px] font-bold uppercase tracking-tight"
                  style={{
                    background: taskStatusColor || '#64748b',
                    color: '#fff',
                  }}
                >
                  {taskStatus}
                </div>
              )}
            </div>
          )}

          {/* Task Name */}
          <div
            className="text-[13px] font-semibold leading-snug"
            style={{
              color: 'var(--color-text)',
              ...getTextFontStyle(task || ''),
              direction: isRTL(task || '') ? 'rtl' : 'ltr',
            }}
          >
            {task || '—'}
          </div>
        </div>

        {/* Publisher/Genre - Separate boxes */}
        {(publisher || genre) && (
          <div
            className="flex gap-3 mt-3"
            style={{ direction: isRTL(publisher || genre || '') ? 'rtl' : 'ltr' }}
          >
            {publisher && (
              <div
                className="flex-1 p-3 rounded-lg border"
                style={{
                  // theme.type check — no CSS var equivalent, keep inline
                  background: theme.type === 'dark' ? 'rgba(255,255,255,0.02)' : 'rgba(0,0,0,0.02)',
                  borderColor: 'var(--color-border-light)',
                }}
              >
                <div className="text-[8px] font-bold mb-1 uppercase tracking-wide" style={{ color: 'var(--color-text-muted)' }}>
                  Publisher
                </div>
                <div
                  className="text-[11px] font-semibold"
                  style={{ color: 'var(--color-text)', ...getTextFontStyle(publisher) }}
                >
                  {publisher}
                </div>
              </div>
            )}
            {genre && (
              <div
                className="flex-1 p-3 rounded-lg border"
                style={{
                  background: theme.type === 'dark' ? 'rgba(255,255,255,0.02)' : 'rgba(0,0,0,0.02)',
                  borderColor: 'var(--color-border-light)',
                }}
              >
                <div className="text-[8px] font-bold mb-1 uppercase tracking-wide" style={{ color: 'var(--color-text-muted)' }}>
                  Genre
                </div>
                <div
                  className="text-[11px] font-semibold"
                  style={{ color: 'var(--color-text)', ...getTextFontStyle(genre) }}
                >
                  {genre}
                </div>
              </div>
            )}
          </div>
        )}

        {/* Assignees + Tags Row */}
        {((assignees && assignees.length > 0) || (tags && tags.length > 0)) && (
          <>
            <div
              className="h-px my-3"
              style={{
                background: `linear-gradient(90deg, transparent 0%, var(--color-border-light) 50%, transparent 100%)`,
              }}
            />
            <div className="flex items-center justify-between gap-2 flex-wrap">
              {assignees && assignees.length > 0 && (
                <div className="flex items-center gap-1">
                  {assignees.slice(0, 2).map((assignee, i) => (
                    <div
                      key={i}
                      className="w-[22px] h-[22px] rounded-full flex items-center justify-center text-[9px] font-bold border-2"
                      style={{
                        background: assignee.profilePicture
                          ? `url(${assignee.profilePicture}) center/cover no-repeat`
                          : assignee.color || '#6B7280',
                        color: '#fff',
                        // theme.cardBg as gradient border — keep inline (avatarRing pattern)
                        borderColor: theme.cardBg,
                      }}
                      title={assignee.name}
                    >
                      {!assignee.profilePicture && (assignee.initials || assignee.name?.charAt(0) || '?')}
                    </div>
                  ))}
                  {assignees.length > 2 && (
                    <div
                      className="w-[22px] h-[22px] rounded-full flex items-center justify-center text-[9px] font-bold"
                      style={{
                        background: 'var(--color-border-light)',
                        color: 'var(--color-text-muted)',
                      }}
                    >
                      +{assignees.length - 2}
                    </div>
                  )}
                </div>
              )}
              {tags && tags.length > 0 && (
                <div className="flex items-center gap-1 flex-wrap">
                  {tags.slice(0, 2).map((tag, i) => (
                    <span
                      key={i}
                      className="px-1.5 py-0.5 rounded text-[9px] font-semibold border"
                      style={{
                        // Dynamic tag colors with hex suffix — keep inline
                        background: tag.color ? `${tag.color}20` : 'var(--color-subtle-bg)',
                        color: tag.color || 'var(--color-text-secondary)',
                        borderColor: tag.color ? `${tag.color}40` : 'var(--color-border-light)',
                      }}
                    >
                      #{safeText(tag?.name ?? tag)}
                    </span>
                  ))}
                </div>
              )}
            </div>
          </>
        )}
      </div>
    </CardShell>
  );
};

export default OfflineCard;
