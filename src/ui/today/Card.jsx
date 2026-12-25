import React from 'react';
import { addDays, cairoDay, cairoMinutes } from '../../rules/time.js';
import { openPerson } from '../route.js';
import { useModel } from '../useModel.js';
import Photo from '../parts/Photo.jsx';
import { StatusPill, ActionPill, StatePill, statusColor } from '../parts/Pill.jsx';
import Text from '../parts/Text.jsx';
import { FlagIcon, CalIcon } from '../parts/Icons.jsx';
import { MessageButton, SkipButton } from '../parts/Compose.jsx';
import LogLeave from '../parts/LogLeave.jsx';
import {
  formatHM,
  clockFromMinutes,
  formatClock,
  formatDayShort,
  formatDue,
  formatNames,
  weekdayShort,
} from '../parts/format.js';
import { axisTicks, segmentMinutes, stateMeta, previousWorkDayInWeek } from './axis.js';

const PRIORITY_COLORS = {
  urgent: ['Urgent', 'var(--none)'],
  high: ['High', 'light-dark(#946200,#ffcc00)'],
  normal: ['Normal', 'var(--mut)'],
  low: ['Low', 'var(--mut)'],
};

function priorityInfo(raw) {
  if (!raw) return null;
  return PRIORITY_COLORS[String(raw).trim().toLowerCase()] || null;
}

function subtitleFor(person, today, todayStart) {
  if (person.firstAt != null) {
    let startText;
    if (person.firstAt < todayStart) {
      const startDay = cairoDay(person.firstAt);
      const dayPart =
        startDay === addDays(today, -1) ? 'yesterday' : formatDayShort(startDay);
      startText = `Started ${dayPart}, ${formatClock(person.firstAt)}`;
    } else {
      startText = `Started ${formatClock(person.firstAt)}`;
    }

    if (person.state === 'working') return startText;
    if (person.lastAt != null) return `${startText}, last seen ${formatClock(person.lastAt)}`;
    return startText;
  }

  if (person.state === 'leave') {
    return person.alsoTimer ? 'On leave, timer running' : 'On leave today';
  }
  if (person.state === 'off') return 'Day off';
  if (person.state === null || person.timeline === null) return 'Hours not known';
  return 'No start yet';
}

/** While a rule is on: stops every rule for this person until midnight. */
function SkipToday({ person, today }) {
  const { data, settings } = useModel();
  const { on, seen, unexplained, behind, stuck } = settings.rules;
  if (!on || ![seen, unexplained, behind, stuck].some((rule) => rule.on)) return null;
  const isSkipped = data.store.skips.some((skip) => skip.user === person.id && skip.day === today && skip.rule === '');
  return (
    <div data-sk={person.id}>
      <span className="mut">Rules</span>
      <span className="ln">
        {isSkipped ? (
          <span>Skipped today</span>
        ) : (
          <SkipButton
            person={person}
            className="lk"
            label={`Skip today for ${person.name}`}
            onDone={() => document.querySelector(`[data-open="${person.id}"]`)?.focus({ preventScroll: true })}
          >
            Skip today
          </SkipButton>
        )}
      </span>
    </div>
  );
}

export default function Card({
  person,
  now,
  today,
  todayStart,
  tomorrowStart,
  axis,
  settings,
  listStatusColors,
  serviceKeys,
  isOff,
}) {
  const { color, pill } = stateMeta(person, now);
  const nowMin = cairoMinutes(now);
  const hoursKnown = person.state !== null && person.timeline !== null;

  const segments = hoursKnown
    ? person.timeline.map((seg) => segmentMinutes(seg, todayStart, tomorrowStart))
    : [];

  let breakMinutes = 0;
  for (let i = 1; i < segments.length; i += 1) {
    const gap = segments[i].a - segments[i - 1].b;
    if (gap > 0) breakMinutes += gap;
  }

  const ringPct =
    !hoursKnown || person.state === 'leave' || person.minutesToday == null || !person.share
      ? 0
      : Math.min(100, (person.minutesToday / person.share) * 100);

  const lastSeg = segments.length > 0 ? segments[segments.length - 1] : null;
  const prevSeg = segments.length > 1 ? segments[segments.length - 2] : null;

  const task = person.task;
  const taskIsService = Boolean(task?.listKey && serviceKeys.has(task.listKey));
  const prio = priorityInfo(task?.priority);
  const dueText = task?.due ? formatDue(task.due, today, taskIsService) : '';
  const dueLate = Boolean(task?.due && task.due <= today);
  const tags = Array.isArray(task?.tags) ? task.tags : [];
  const hasMeta = Boolean(prio || dueText || tags.length > 0);

  const timelineLabel = !hoursKnown
    ? 'Hours not known'
    : person.state === 'leave'
      ? 'On leave'
      : segments.length > 0
        ? `Worked ${formatNames(
            segments.map(
              (s) =>
                `${clockFromMinutes(s.a)} to ${clockFromMinutes(s.b)}${
                  s.task?.name ? ` on ${s.task.name}` : ''
                }`,
            ),
          )}`
        : 'No timer yet';

  const ticks = axisTicks(axis, 6);
  const weekDays = person.week?.days || [];
  const prevWorkDay = previousWorkDayInWeek(today, settings);
  const upToDay = prevWorkDay ? weekdayShort(prevWorkDay) : null;
  const handEntries = person.hand ? Object.entries(person.hand) : null;

  return (
    <article className="cd pn" style={{ '--c': color }}>
      <div className="hd">
        <span
          className="rn"
          title={hoursKnown ? `${Math.round(ringPct)}% of today's hours` : 'Hours not known'}
          style={{ '--p': `${ringPct}%` }}
        >
          <Photo person={person} size={46} />
        </span>
        <div>
          <h3>
            <button type="button" data-open={person.id} onClick={() => openPerson(person.id)}>
              {person.name}
            </button>
          </h3>
          <p>{subtitleFor(person, today, todayStart)}</p>
        </div>
        <StatePill label={pill} />
      </div>

      <div>
        <div className="dh">
          <b>{!hoursKnown ? '?' : person.state === 'leave' ? 'On leave' : formatHM(person.minutesToday)}</b>
          <span className="mut sm">
            {!hoursKnown
              ? 'Hours not known'
              : person.state === 'leave'
                ? person.alsoTimer
                  ? `${formatHM(person.minutesToday)} on timer`
                  : ''
                : isOff
                  ? 'on a day off'
                  : `of ${formatHM(person.share)} today`}
          </span>
          <span className="mut sm">{breakMinutes > 0 ? `${formatHM(breakMinutes)} in breaks` : ''}</span>
        </div>

        <div
          className={`tl${hoursKnown && person.state === 'leave' && segments.length === 0 ? ' lv' : ''}`}
          style={{ '--th': '12px' }}
          role="img"
          aria-label={timelineLabel}
        >
          {!hoursKnown || (person.state === 'leave' && segments.length === 0) ? null : (
            <>
              {segments.length > 0 && segments[0].a < settings.hours.from ? (
                <u style={{ left: 0, width: `${axis.at(settings.hours.from)}%` }} />
              ) : null}
              {segments.length > 0 && segments[segments.length - 1].b > settings.hours.to ? (
                <u style={{ left: `${axis.at(settings.hours.to)}%`, right: 0 }} />
              ) : null}
              {segments.map((seg, i) => {
                const statusKey = seg.task?.status?.toLowerCase() || '';
                const customColor =
                  seg.task?.listKey ? listStatusColors.get(`${seg.task.listKey}\0${statusKey}`) : null;
                const [bg] = statusColor(seg.task?.status, customColor);
                return (
                  <i
                    key={`${seg.a}-${seg.b}-${i}`}
                    title={`${seg.task?.name || 'Work'}, ${clockFromMinutes(seg.a)} to ${clockFromMinutes(seg.b)}`}
                    style={{
                      '--b': bg,
                      left: `${axis.at(seg.a)}%`,
                      width: `${Math.max(0, axis.at(seg.b) - axis.at(seg.a))}%`,
                    }}
                  />
                );
              })}
              {nowMin >= axis.a && nowMin <= axis.b ? (
                <s style={{ left: `${axis.at(nowMin)}%` }} title="Now" />
              ) : null}
            </>
          )}
        </div>

        <div className="ax" aria-hidden="true">
          {ticks.map((m) => (
            <span key={m} style={{ left: `${axis.at(m)}%` }}>
              {clockFromMinutes(m)}
            </span>
          ))}
        </div>
      </div>

      <div className="bk">
        <div>
          {task ? (
            <>
              <div className="rw2 sm mut">
                <span>{person.state === 'working' ? 'Working on' : 'Last book today'}</span>
                <span>{lastSeg ? formatHM(lastSeg.b - lastSeg.a) : ''}</span>
              </div>
              <Text className="tt" text={task.name} />
              <div className="ln">
                {task.status ? (
                  <StatusPill
                    name={task.status}
                    color={
                      task.listKey
                        ? listStatusColors.get(`${task.listKey}\0${task.status.toLowerCase()}`)
                        : null
                    }
                  />
                ) : null}
                {task.action ? <ActionPill name={task.action} /> : null}
                {task.listName ? <span className="sm mut">{task.listName}</span> : null}
              </div>
              {hasMeta ? (
                <div className="mt">
                  {prio ? (
                    <span style={{ color: prio[1] }}>
                      <FlagIcon />
                      {prio[0]}
                    </span>
                  ) : null}
                  {dueText ? (
                    <span className={dueLate ? 'bad' : 'mut'}>
                      <CalIcon />
                      {dueText}
                    </span>
                  ) : null}
                  {tags.map((tag) => (
                    <Text key={tag} className="tag" text={tag} />
                  ))}
                </div>
              ) : null}
            </>
          ) : (
            <div className="rw2 sm mut">
              <span>
                {!hoursKnown
                  ? 'Hours not known'
                  : person.state === 'leave'
                    ? 'On leave today'
                    : 'No book yet today'}
              </span>
            </div>
          )}
        </div>
      </div>

      <div className="mr">
        {prevSeg?.task?.name ? (
          <div>
            <span className="mut">Before that</span>
            <span className="rw2">
              <Text className="one" text={prevSeg.task.name} />
              <span className="mut">{formatHM(prevSeg.b - prevSeg.a)}</span>
            </span>
          </div>
        ) : null}
        <div>
          <span className="mut">In hand</span>
          <span className="ln">
            {handEntries === null ? (
              <span className="mut">?</span>
            ) : handEntries.length > 0 ? (
              handEntries.map(([stName, count]) => <StatusPill key={stName} name={stName} count={count} />)
            ) : (
              <span>No books. The next one comes from the backlog.</span>
            )}
          </span>
        </div>
        {isOff || person.state === 'leave' ? null : <SkipToday person={person} today={today} />}
      </div>

      <div className={`ft${person.state === 'none' ? ' two' : ''}`}>
        <span className="wb" aria-hidden="true">
          {weekDays.map((d) => {
            const barColor = d.leave
              ? 'var(--leave)'
              : d.day === today
                ? 'var(--ac)'
                : 'var(--off)';
            const barHeight = d.leave
              ? 14
              : person.share
                ? Math.min(100, (d.minutes / person.share) * 100)
                : 0;
            return <i key={d.day} style={{ '--c': barColor, '--h': `${barHeight}%` }} />;
          })}
        </span>
        <p>
          <b>{formatHM(person.week?.done ?? null)}</b>{' '}
          <span className="mut">
            of {formatHM(person.week?.target ?? null)}
            <span className="wf"> this week</span>
          </span>
          <br />
          {person.week?.behind == null ? (
            <span className="mut">?</span>
          ) : person.week.behind > 0 ? (
            <>
              <b className="bad">{formatHM(person.week.behind)} behind</b>
              {!isOff && upToDay ? <span className="up"> up to {upToDay}</span> : null}
            </>
          ) : person.state === 'leave' ? (
            <span className="mut">On leave</span>
          ) : (
            <span className="ok">On track</span>
          )}
        </p>
        {person.state === 'leave' ? null : (
          <span data-ms={person.id}>
            <MessageButton person={person} />
          </span>
        )}
        {person.state === 'none' ? <LogLeave person={person} /> : null}
      </div>
    </article>
  );
}
