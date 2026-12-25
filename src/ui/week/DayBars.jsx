import React from 'react';
import { weekday } from '../../rules/time.js';
import { dayShare } from '../../rules/hours.js';
import { formatHM, weekdayShort } from '../parts/format.js';
import Text from '../parts/Text.jsx';

export default function DayBars({
  days,
  fallbackDays,
  settings,
  today,
  isLast,
  holidayMap,
  workDaySet,
}) {
  if (!Array.isArray(days)) {
    const cols = fallbackDays.length;
    return (
      <div
        className="dy"
        style={cols !== 5 ? { gridTemplateColumns: `repeat(${cols},minmax(0,1fr))` } : undefined}
      >
        {fallbackDays.map((day) => (
          <div key={day}>
            <b className="mut">?</b>
            <i aria-hidden="true" style={{ '--h': '0%' }} />
            <small>{weekdayShort(day)}</small>
          </div>
        ))}
      </div>
    );
  }

  const cols = days.length;

  return (
    <div
      className="dy"
      style={cols !== 5 ? { gridTemplateColumns: `repeat(${cols},minmax(0,1fr))` } : undefined}
    >
      {days.map(({ day, minutes, leave }) => {
        const isScheduledWorkDay = workDaySet.has(weekday(day));
        const holiday = holidayMap.get(day) || null;
        const isTodayCell = !isLast && day === today;
        const share = dayShare(day, settings);
        const pct = share > 0 ? Math.min(100, (minutes / share) * 100) : 0;

        // Approved leave day: never 0, never Today, never red.
        if (leave) {
          return (
            <div key={day}>
              <b>Leave</b>
              <i aria-hidden="true" style={{ '--h': '0%', '--c': 'var(--leave)' }} />
              <small>{weekdayShort(day)}</small>
            </div>
          );
        }

        // Day-off column (Fri/Sat) where this person did not work.
        if (!isScheduledWorkDay && minutes === 0) {
          return (
            <div key={day}>
              <b className="mut">Off</b>
              <i aria-hidden="true" style={{ '--h': '0%' }} />
              <small>{weekdayShort(day)}</small>
            </div>
          );
        }

        // Listed holiday where this person did not work: show by its name, never 0.
        if (holiday && minutes === 0) {
          return (
            <div key={day}>
              <Text as="b" className="mut one" title={holiday} text={holiday} />
              <i aria-hidden="true" style={{ '--h': '0%' }} />
              <small>{weekdayShort(day)}</small>
            </div>
          );
        }

        // Day that has not come yet: quiet en dash with an empty bar.
        if (!isLast && day > today && minutes === 0) {
          return (
            <div key={day}>
              <b className="mut">–</b>
              <i aria-hidden="true" style={{ '--h': '0%' }} />
              <small>{weekdayShort(day)}</small>
            </div>
          );
        }

        const barColor = isTodayCell ? 'var(--ac)' : 'var(--off)';

        return (
          <div key={day}>
            <b>{formatHM(minutes)}</b>
            <i aria-hidden="true" style={{ '--h': `${pct}%`, '--c': barColor }} />
            {isTodayCell ? (
              <small className="nwd">Today</small>
            ) : (
              <small title={holiday || undefined}>{weekdayShort(day)}</small>
            )}
          </div>
        );
      })}
    </div>
  );
}
