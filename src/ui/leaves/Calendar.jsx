import React, { useRef } from 'react';
import { addDays, weekday } from '../../rules/time.js';
import { openPerson } from '../route.js';
import Photo from '../parts/Photo.jsx';
import Text from '../parts/Text.jsx';
import { CalIcon } from '../parts/Icons.jsx';
import { formatDateMonth, formatDateRange, formatDayLong, formatDays, formatDayShort, formatNames, weekdayShort } from '../parts/format.js';
import LeaveTag from './LeaveTag.jsx';
import { leaveColor, leaveName } from './words.js';

const barKey = (bar) => `${bar.leave.id}:${bar.leave.user}`;

function Head({ from, to, week, step, onMove }) {
  const later = useRef(null);
  return (
    <div className="ph2">
      <h2>
        {formatDateMonth(from)} to {formatDateMonth(to)}
      </h2>
      <span className="ln" style={{ marginInlineStart: 'auto', flexWrap: 'nowrap' }}>
        {week !== 0 ? (
          <button
            type="button"
            className="bt"
            onClick={() => {
              // This button leaves the page, so the focus moves to one that stays.
              later.current?.focus();
              onMove(0);
            }}
          >
            This week
          </button>
        ) : null}
        <button type="button" className="bt" onClick={() => onMove(week - step)}>
          Earlier
        </button>
        <button type="button" className="bt" ref={later} onClick={() => onMove(week + step)}>
          Later
        </button>
      </span>
    </div>
  );
}

function Bar({ bar, person, row, days, columnOf }) {
  const seen = days.filter((d) => bar.from <= d.day && d.day <= bar.to);
  if (seen.length === 0) return null; // only days off
  const { leave } = bar;
  const type = leaveName(leave);
  const waiting = bar.kind === 'waiting';
  const first = seen[0].day;
  const last = seen[seen.length - 1].day;
  const long = bar.days > 1 && last > first;
  const label = `${person.name}, ${type}, ${formatDateRange(leave.from, leave.to)}${
    waiting ? ', waiting for approval' : ''
  }`;
  return (
    <button
      type="button"
      className={`lb${waiting ? ' w' : ''}${first === last ? ' o' : ''}`}
      data-open={person.id}
      title={label}
      aria-label={label}
      style={{
        '--r': row,
        '--c': leaveColor(leave),
        gridColumn: `${columnOf(first)}/${columnOf(last) + 1}`,
      }}
      onClick={() => openPerson(person.id)}
    >
      <Text text={type} />
      {long ? `, ${formatDays(bar.days)}${waiting ? ', waiting' : ''}` : ''}
    </button>
  );
}

/** The calendar as a grid: a column per working day, a thin one between two weeks. */
function Wall({ calendar, byId, today, workDays, weeks }) {
  const perWeek = workDays.length;
  const columns = new Map();
  const days = [];
  calendar.days.forEach((d, i) => {
    const at = workDays.indexOf(weekday(d.day));
    if (at < 0) return;
    columns.set(d.day, 2 + Math.floor(i / 7) * (perWeek + 1) + at);
    days.push(d);
  });
  const columnOf = (day) => columns.get(day);
  const offNames = calendar.days
    .slice(0, 7)
    .filter((d) => !columns.has(d.day))
    .map((d) => formatDayLong(d.day).split(',')[0]);
  const lastRow = calendar.rows.length + 2;

  return (
    <div
      className="wl"
      style={{
        gridTemplateColumns: `minmax(118px,${weeks > 2 ? 190 : 140}px) ${Array(weeks)
          .fill(`repeat(${perWeek},minmax(0,1fr))`)
          .join(' 10px ')}`,
        gridTemplateRows: `58px repeat(${lastRow - 1},46px)`,
      }}
    >
      {days
        .filter((d) => d.day === today || d.holiday)
        .map((d) => (
          <i key={d.day} className={`sh ${d.day === today ? 'td' : 'hol'}`} style={{ gridColumn: columnOf(d.day) }} />
        ))}
      {Array.from({ length: weeks - 1 }, (_, i) => (
        <i
          key={i}
          className="sh"
          style={{ gridColumn: 2 + perWeek + i * (perWeek + 1) }}
          title={formatNames(offNames) || undefined}
        />
      ))}
      {days.map((d, i) => {
        const newMonth = i === 0 || d.day.slice(0, 7) !== days[i - 1].day.slice(0, 7);
        return (
          <span
            key={d.day}
            className={`d${d.day === today ? ' td' : ''}`}
            style={{ '--r': 1, gridColumn: columnOf(d.day) }}
          >
            <b>{newMonth ? formatDateMonth(d.day) : Number(d.day.slice(8))}</b>
            {d.day === today ? 'Today' : weekdayShort(d.day)}
          </span>
        );
      })}
      {calendar.rows.map(({ user, bars }, i) => {
        const person = byId.get(user);
        const row = i + 2;
        return (
          <React.Fragment key={user}>
            <i className="rl" style={{ '--r': row }} />
            <button
              type="button"
              className="wh"
              data-open={user}
              style={{ '--r': row, gridColumn: 1 }}
              onClick={() => openPerson(user)}
            >
              <Photo person={person} size={28} />
              <span>{weeks > 2 ? person.name : person.first}</span>
            </button>
            {bars.map((bar) => (
              <Bar key={barKey(bar)} bar={bar} person={person} row={row} days={days} columnOf={columnOf} />
            ))}
          </React.Fragment>
        );
      })}
      <i className="rl" style={{ '--r': lastRow }} />
      <span className="sm mut" style={{ '--r': lastRow, gridColumn: 1 }}>
        People off
      </span>
      {days.map((d) => (
        <span key={d.day} className="d" style={{ '--r': lastRow, gridColumn: columnOf(d.day) }}>
          {d.holiday ? 'Holiday' : d.off > 0 ? <b>{d.off}</b> : null}
        </span>
      ))}
    </div>
  );
}

function weekName(week, days, workDays) {
  if (week === 0) return 'This week';
  if (week === 1) return 'Next week';
  if (week === -1) return 'Last week';
  const working = days.filter((d) => workDays.includes(weekday(d.day)));
  return formatDateRange(working[0].day, working[working.length - 1].day);
}

/** The calendar as a list, for a phone. */
function Agenda({ calendar, byId, week, weeks, workDays }) {
  return Array.from({ length: weeks }, (_, i) => {
    const days = calendar.days.slice(i * 7, i * 7 + 7);
    const from = days[0].day;
    const to = days[6].day;
    const bars = calendar.rows
      .flatMap((r) => r.bars)
      .filter((b) => b.from <= to && b.to >= from)
      .sort((a, b) => (a.leave.from < b.leave.from ? -1 : a.leave.from > b.leave.from ? 1 : 0));
    const holidays = days.filter((d) => d.holiday);
    return (
      <React.Fragment key={from}>
        <h3>{weekName(week + i, days, workDays)}</h3>
        {bars.map((bar) => {
          const person = byId.get(bar.leave.user);
          return (
            <div className="rq" key={barKey(bar)}>
              <Photo person={person} size={36} />
              <div>
                <button
                  type="button"
                  className="wh"
                  style={{ minHeight: 0 }}
                  data-open={person.id}
                  onClick={() => openPerson(person.id)}
                >
                  <b>{person.name}</b>
                </button>
                <p>{formatDateRange(bar.leave.from, bar.leave.to)}</p>
              </div>
              <div style={{ justifyItems: 'end' }}>
                <LeaveTag leave={bar.leave} waiting={bar.kind === 'waiting'} />
                <span className="sm mut">{formatDays(bar.days)}</span>
              </div>
            </div>
          );
        })}
        {holidays.map((d) => (
          <div className="rq" key={d.day}>
            <span className="cico">
              <CalIcon />
            </span>
            <div>
              <b>{d.holiday}</b>
              <p>{formatDayShort(d.day)}</p>
            </div>
            <span className="sm mut">Holiday</span>
          </div>
        ))}
        {bars.length + holidays.length === 0 ? (
          <p className="mut" style={{ padding: '2px 16px 8px' }}>
            Nobody off
          </p>
        ) : null}
      </React.Fragment>
    );
  });
}

/** `week`: the first week shown, counted from this one. */
export default function Calendar({ calendar, byId, today, settings, week, weeks, isPhone, onMove }) {
  const workDays = [...settings.hours.workDays].sort((a, b) => a - b);
  const start = calendar.days[0].day;
  const lastWeek = addDays(start, (weeks - 1) * 7);
  return (
    <section className={`pn${isPhone ? ' ag' : ''}`} id="cal" style={isPhone ? { paddingBottom: 10 } : undefined}>
      <Head
        from={addDays(start, workDays[0])}
        to={addDays(lastWeek, workDays[workDays.length - 1])}
        week={week}
        step={isPhone ? weeks : 1}
        onMove={onMove}
      />
      {isPhone ? (
        <Agenda calendar={calendar} byId={byId} week={week} weeks={weeks} workDays={workDays} />
      ) : (
        <Wall calendar={calendar} byId={byId} today={today} workDays={workDays} weeks={weeks} />
      )}
    </section>
  );
}
