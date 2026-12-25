import React from 'react';
import { openPerson } from '../route.js';
import Photo from '../parts/Photo.jsx';
import Text from '../parts/Text.jsx';
import { SendIcon } from '../parts/Icons.jsx';
import { formatHM } from '../parts/format.js';
import DayBars from './DayBars.jsx';

const MSG_DISABLED_TITLE = 'Sending messages will be turned on in a later step';

function renderThisWeekStatus(person, isOff, upToDay) {
  const week = person.week;
  if (!week || week.behind == null) {
    return <span className="mut">?</span>;
  }

  if (person.state === 'leave') {
    return <span className="mut">On leave</span>;
  }

  if (isOff) {
    const catchingUpToday = (person.minutesToday || 0) > 0;
    const remaining = week.target != null ? Math.max(0, week.target - week.done) : 0;
    if (catchingUpToday) {
      return remaining > 0 ? (
        <b className="warn">{formatHM(remaining)} left</b>
      ) : (
        <b className="ok">Complete</b>
      );
    }
    if (week.behind > 0) {
      return <b className="bad">{formatHM(week.behind)} behind</b>;
    }
    return remaining > 0 ? (
      <b className="ok">{formatHM(remaining)} short</b>
    ) : (
      <b className="ok">Complete</b>
    );
  }

  if (week.behind > 0) {
    return (
      <>
        <b className="bad">{formatHM(week.behind)} behind</b>
        {upToDay ? (
          <>
            {' '}
            <span className="up">up to {upToDay}</span>
          </>
        ) : null}
      </>
    );
  }

  return <b className="ok">On track</b>;
}

function renderLastWeekStatus(week) {
  if (!week || week.target == null || week.behind == null) {
    return <span className="mut">?</span>;
  }
  const shortfall = week.target - week.done;
  if (shortfall > 0) {
    return (
      <b className={week.behind > 0 ? 'bad' : 'mut'}>{formatHM(shortfall)} short</b>
    );
  }
  return <b className="ok">Complete</b>;
}

export default function WeekRow({
  person,
  readOnly,
  fallbackDays,
  settings,
  today,
  isOff,
  upToDay,
  holidayMap,
  workDaySet,
}) {
  const week = person.week;
  const statusNode = readOnly
    ? renderLastWeekStatus(week)
    : renderThisWeekStatus(person, isOff, upToDay);

  return (
    <div className={`wk${readOnly ? ' rd' : ''}`}>
      <button
        type="button"
        className="wh"
        data-open={person.id}
        onClick={() => openPerson(person.id)}
      >
        <Photo person={person} size={36} />
        <Text as="b" text={person.name} />
      </button>

      <DayBars
        days={week?.days ?? null}
        fallbackDays={fallbackDays}
        settings={settings}
        today={today}
        isLast={readOnly}
        holidayMap={holidayMap}
        workDaySet={workDaySet}
      />

      <span className="tot">
        <b>{formatHM(week?.done ?? null)}</b>
        <br /> <span className="sm mut">of {formatHM(week?.target ?? null)}</span>
      </span>

      <span className="stt">{statusNode}</span>

      {readOnly ? null : person.state === 'leave' ? (
        <span data-ms="" />
      ) : (
        <span data-ms={person.id}>
          <button
            type="button"
            className="bt ms"
            aria-disabled="true"
            title={MSG_DISABLED_TITLE}
            aria-label={`Message ${person.first}`}
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
            }}
          >
            <SendIcon />
            Message
          </button>
        </span>
      )}
    </div>
  );
}
