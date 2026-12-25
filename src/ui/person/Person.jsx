import React, { useEffect, useMemo, useRef, useState } from 'react';
import { addDays, cairoDay, cairoMinutes, dayStart, eachDay, weekStart, weekday } from '../../rules/time.js';
import { isWorkDay } from '../../rules/hours.js';
import { messageFor } from '../../rules/messages.js';
import { useModel } from '../useModel.js';
import { usePanel, usePath, screenForPath, closePanel } from '../route.js';
import Panel from '../parts/Panel.jsx';
import Photo from '../parts/Photo.jsx';
import { StatusPill, ActionPill, StatePill, statusColor } from '../parts/Pill.jsx';
import Text from '../parts/Text.jsx';
import { Bar } from '../parts/Shapes.jsx';
import { SendIcon, TickIcon, ExtIcon, FlagIcon, CalIcon } from '../parts/Icons.jsx';
import DayBars from '../week/DayBars.jsx';
import {
  formatHM,
  clockFromMinutes,
  formatClock,
  formatDayShort,
  formatDateRange,
  formatDays,
  formatDue,
  formatNames,
  weekdayShort,
} from '../parts/format.js';
import {
  buildAxis,
  axisTicks,
  segmentMinutes,
  stateMeta,
  previousWorkDayInWeek,
} from '../today/axis.js';
import { readDraft, saveDraft, dropDraft } from './draft.js';
import { personLeave } from './personLeave.js';
import { personItems } from './personItems.js';

const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const PRIORITY_COLORS = {
  urgent: ['Urgent', 'var(--none)'],
  high: ['High', 'light-dark(#946200,#ffcc00)'],
  normal: ['Normal', 'var(--mut)'],
  low: ['Low', 'var(--mut)'],
};

const STAGE_LABELS = {
  work: 'In work',
  send: 'Ready to send',
  client: 'With the client',
  reply: 'Client replied',
  none: 'No Current Action',
};

function priorityInfo(raw) {
  if (!raw) return null;
  return PRIORITY_COLORS[String(raw).trim().toLowerCase()] || null;
}

function preventDisabled(event) {
  event.preventDefault();
  event.stopPropagation();
}

function stripPersonParam() {
  const params = new URLSearchParams(window.location.search);
  if (!params.has('person')) return;
  params.delete('person');
  const query = params.toString();
  const target = `${window.location.pathname}${query ? `?${query}` : ''}${window.location.hash}`;
  window.history.replaceState(null, '', target);
  window.dispatchEvent(new PopStateEvent('popstate'));
}

function formatSinceAtLeast(sinceMs) {
  if (sinceMs == null || !Number.isFinite(sinceMs)) return '?';
  const day = cairoDay(sinceMs);
  const parts = day.split('-').map(Number);
  if (parts.length !== 3) return '?';
  return `since at least ${parts[2]} ${MONTHS_SHORT[parts[1] - 1] || ''}`;
}

function formatWait(since, exact, days) {
  if (since == null) return '?';
  if (!exact) return formatSinceAtLeast(since);
  if (days == null) return '?';
  return days === 0 ? 'Today' : formatDays(days);
}

function leaveTone(type) {
  return typeof type === 'string' && type.trim().toLowerCase() === 'sick'
    ? 'var(--sick)'
    : 'var(--leave)';
}

function subtitleFor(person, today, todayStart, backOn) {
  if (person.firstAt != null) {
    let startText;
    if (person.firstAt < todayStart) {
      const startDay = cairoDay(person.firstAt);
      const dayPart = startDay === addDays(today, -1) ? 'yesterday' : formatDayShort(startDay);
      startText = `Started ${dayPart}, ${formatClock(person.firstAt)}`;
    } else {
      startText = `Started ${formatClock(person.firstAt)}`;
    }
    if (person.state === 'working') return startText;
    if (person.lastAt != null) return `${startText}, last seen ${formatClock(person.lastAt)}`;
    return startText;
  }
  if (person.state === 'leave') {
    if (person.alsoTimer) return 'On leave, timer running';
    return backOn ? `Back ${formatDayShort(backOn)}` : 'On leave today';
  }
  if (person.state === 'off') return 'Day off';
  if (person.state === null || person.timeline === null) return 'Hours not known';
  return 'No start yet';
}

function TaskMeta({ task, today, isService = false, showTags = true }) {
  if (!task) return null;
  const prio = isService ? null : priorityInfo(task.priority);
  const dueText = task.due ? formatDue(task.due, today, isService) : '';
  const dueLate = Boolean(task.due && task.due <= today);
  const tags = showTags && Array.isArray(task.tags) ? task.tags : [];
  if (!prio && !dueText && tags.length === 0) return null;

  return (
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
  );
}

function TaskTitle({ task }) {
  if (!task || !task.name) {
    return <span className="tt mut">No task</span>;
  }
  if (task.url) {
    return (
      <a className="ti" href={task.url} target="_blank" rel="noopener noreferrer">
        <Text className="tt" text={task.name} />
        <ExtIcon />
        <span className="vh">, open in ClickUp</span>
      </a>
    );
  }
  return <Text className="tt" text={task.name} />;
}

function PersonBody({ person, team, books, data, status, settings, now, screen }) {
  const dwRef = useRef(null);
  const textareaRef = useRef(null);
  const [draftText, setDraftText] = useState(() => readDraft(person.id));

  useEffect(() => {
    const dlg = dwRef.current?.parentElement;
    if (dlg && dlg.tagName === 'DIALOG') {
      dlg.scrollTop = 0;
    }
  }, [person.id]);

  const today = cairoDay(now);
  const todayStart = dayStart(today);
  const tomorrowStart = dayStart(addDays(today, 1));
  const nowMin = cairoMinutes(now);
  const isOff = !isWorkDay(today, settings);

  const listStatusColors = useMemo(() => {
    const map = new Map();
    for (const [listKey, meta] of Object.entries(data?.lists || {})) {
      for (const s of meta?.statuses || []) {
        if (s?.status && s?.color) {
          map.set(`${listKey}\0${s.status.toLowerCase()}`, s.color);
        }
      }
    }
    return map;
  }, [data?.lists]);

  const serviceKeys = useMemo(() => {
    const set = new Set();
    for (const l of data?.store?.config?.lists || []) {
      if (l?.kind === 'services' && l.key) set.add(l.key);
    }
    return set;
  }, [data?.store?.config?.lists]);

  const sharedAxis = useMemo(() => {
    const allSegments = (team || []).flatMap((p) =>
      (p.timeline || []).map((seg) => segmentMinutes(seg, todayStart, tomorrowStart)),
    );
    return buildAxis(allSegments, settings.hours.from, settings.hours.to);
  }, [team, todayStart, tomorrowStart, settings.hours.from, settings.hours.to]);

  const items = useMemo(
    () => personItems(person.id, data, books, settings, now),
    [person.id, data, books, settings, now],
  );

  const leaveInfo = useMemo(
    () => personLeave(person.id, data?.leaves, items.openTasks, today, settings),
    [person.id, data?.leaves, items.openTasks, today, settings],
  );

  const { color, pill } = stateMeta(person, now);
  const hoursKnown = person.state !== null && person.timeline !== null;
  const hoursLoading =
    !hoursKnown &&
    (status?.today?.state === 'loading' ||
      status?.older?.state === 'loading' ||
      status?.timers?.state === 'loading');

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

  const ticks = axisTicks(sharedAxis, 6);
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

  const booksLoading = items.booksInHand === null && status?.books?.state === 'loading';
  const servicesLoading = items.services === null && status?.services?.state === 'loading';
  const weekLoading =
    person.week === null &&
    (status?.today?.state === 'loading' || status?.older?.state === 'loading');
  const leaveLoading = leaveInfo === null && status?.leave?.state === 'loading';
  const homeKnown = status?.home?.at != null;

  const workDaySet = useMemo(
    () => new Set(settings?.hours?.workDays || [0, 1, 2, 3, 4]),
    [settings?.hours?.workDays],
  );
  const holidayMap = useMemo(
    () => new Map((settings?.holidays || []).map((h) => [h.day, h.name])),
    [settings?.holidays],
  );
  const fallbackDays = useMemo(() => {
    const start = weekStart(today);
    return eachDay(start, addDays(start, 6)).filter((d) => workDaySet.has(weekday(d)));
  }, [today, workDaySet]);

  const handStatusCounts = useMemo(() => {
    if (!items.booksInHand) return [];
    const counts = new Map();
    for (const item of items.booksInHand) {
      if (!item.status) continue;
      counts.set(item.status, (counts.get(item.status) || 0) + 1);
    }
    return [...counts.entries()];
  }, [items.booksInHand]);

  const prevWorkDay = previousWorkDayInWeek(today, settings);
  const upToDay = prevWorkDay ? weekdayShort(prevWorkDay) : null;

  const suggested = useMemo(() => {
    const personCfg = settings?.people?.[person.id] || { nameAr: '', form: '' };
    if (person.state === 'none' && person.red) {
      return messageFor('seenA', personCfg, {}, now, settings);
    }
    if (person.week?.behind > 0) {
      return messageFor('behind', personCfg, { minutes: person.week.behind }, now, settings);
    }
    return messageFor('check', personCfg, {}, now, settings);
  }, [person.id, person.state, person.red, person.week?.behind, now, settings]);

  const hasDraft = draftText !== null && draftText.length > 0;
  const displayedText = draftText !== null ? draftText : suggested.text;

  const handleDraftChange = (event) => {
    const next = event.target.value;
    setDraftText(next);
    saveDraft(person.id, next);
  };

  const handleDiscard = () => {
    dropDraft(person.id);
    setDraftText(null);
    textareaRef.current?.focus({ preventScroll: true });
  };

  const leaveSection = (
    <section>
      <div className="rw2" style={{ alignItems: 'center', marginBottom: 11 }}>
        <h3 style={{ marginBottom: 0 }}>
          Leave
          {leaveInfo
            ? `, ${leaveInfo.balance.annual.left} of ${leaveInfo.balance.annual.total} days left`
            : leaveLoading
              ? ''
              : ', ?'}
        </h3>
        <button
          type="button"
          className="bt"
          aria-disabled="true"
          title="Logging leave will be turned on in a later step"
          onClick={preventDisabled}
        >
          Log leave
        </button>
      </div>
      {leaveLoading ? (
        <div className="kg">
          <Bar width="75%" height={14} />
          <Bar width="90%" height={12} />
        </div>
      ) : leaveInfo === null ? (
        <p className="mut sm">Leave not known.</p>
      ) : (
        <>
          <p className="sm mut" style={{ marginBottom: 10 }}>
            {leaveInfo.year}: {leaveInfo.balance.annual.used} of {leaveInfo.balance.annual.total} annual
            {' · '}
            {leaveInfo.balance.sick.left} of {leaveInfo.balance.sick.total} sick left
            {' · '}
            {homeKnown ? leaveInfo.balance.home.used : '?'} of {leaveInfo.balance.home.total} at home in{' '}
            {leaveInfo.monthShort}
          </p>
          {leaveInfo.upcoming.length === 0 ? (
            <p className="mut sm">Nothing booked.</p>
          ) : (
            leaveInfo.upcoming.map(({ leave, days, dueBooks }) => (
              <div className="se" key={`${leave.id || leave.from}-${leave.to}`}>
                <div>
                  <span
                    className={`lt${leave.state === 'waiting' ? ' w' : ''}`}
                    style={{ '--c': leaveTone(leave.type) }}
                  >
                    <Text text={`${leave.type || 'Leave'}${leave.state === 'waiting' ? ', waiting' : ''}`} />
                  </span>
                  <span>{formatDateRange(leave.from, leave.to)}</span>
                  {dueBooks.map((t) => (
                    <span key={t.id} className="sm warn">
                      <Text as="bdi" text={t.name} /> is due {formatDayShort(t.due)}
                    </span>
                  ))}
                  {leave.state === 'waiting' ? (
                    <div className="act">
                      <button
                        type="button"
                        className="bt go"
                        aria-disabled="true"
                        title="Answering leave requests will be turned on in a later step"
                        aria-label={`Approve ${person.first}'s leave`}
                        onClick={preventDisabled}
                      >
                        <TickIcon />
                        Approve
                      </button>
                      <button
                        type="button"
                        className="bt"
                        aria-disabled="true"
                        title="Answering leave requests will be turned on in a later step"
                        aria-label={`Decline ${person.first}'s leave`}
                        onClick={preventDisabled}
                      >
                        Decline
                      </button>
                    </div>
                  ) : null}
                </div>
                <div>
                  <b>{formatDays(days)}</b>
                </div>
              </div>
            ))
          )}
          {leaveInfo.balance.loses > 0 ? (
            <p className="sm warn" style={{ marginTop: 6 }}>
              {formatDays(leaveInfo.balance.loses)} will be lost on 31 Dec.
            </p>
          ) : null}
        </>
      )}
    </section>
  );

  return (
    <div ref={dwRef} className="dw" style={{ '--c': color }} data-id={person.id}>
      <div className="hd">
        <span
          className="rn"
          title={hoursKnown ? `${Math.round(ringPct)}% of today's hours` : 'Hours not known'}
          style={{ '--p': `${ringPct}%` }}
        >
          <Photo person={person} size={46} />
        </span>
        <div>
          <h2 id="dlh">{person.name}</h2>
          <p>{subtitleFor(person, today, todayStart, leaveInfo?.backOn || null)}</p>
          <StatePill label={pill} />
        </div>
        <button type="button" className="bt" data-close="1" onClick={closePanel}>
          Close
        </button>
      </div>

      {screen === 'leaves' ? leaveSection : null}

      <section>
        <div className="rw2">
          <h3>
            {hoursLoading
              ? 'Today'
              : !hoursKnown
                ? 'Today, ?'
                : person.state === 'leave'
                  ? person.alsoTimer
                    ? `On leave, ${formatHM(person.minutesToday)} on timer`
                    : 'On leave'
                  : `Today, ${formatHM(person.minutesToday)}`}
          </h3>
          {breakMinutes > 0 ? (
            <span className="sm mut">{formatHM(breakMinutes)} in breaks</span>
          ) : null}
        </div>
        {hoursLoading ? (
          <div className="kg">
            <Bar width="100%" height={26} />
            <Bar width="55%" height={12} />
          </div>
        ) : !hoursKnown ? (
          <p className="mut sm">Hours not known.</p>
        ) : (
          <>
            <div
              className={`tl${person.state === 'leave' && segments.length === 0 ? ' lv' : ''}`}
              style={{ '--th': '26px' }}
              role="img"
              aria-label={timelineLabel}
            >
              {person.state === 'leave' && segments.length === 0 ? null : (
                <>
                  {segments.length > 0 && segments[0].a < settings.hours.from ? (
                    <u style={{ left: 0, width: `${sharedAxis.at(settings.hours.from)}%` }} />
                  ) : null}
                  {segments.length > 0 && segments[segments.length - 1].b > settings.hours.to ? (
                    <u style={{ left: `${sharedAxis.at(settings.hours.to)}%`, right: 0 }} />
                  ) : null}
                  {segments.map((seg, i) => {
                    const statusKey = seg.task?.status?.toLowerCase() || '';
                    const customColor = seg.task?.listKey
                      ? listStatusColors.get(`${seg.task.listKey}\0${statusKey}`)
                      : null;
                    const [bg] = statusColor(seg.task?.status, customColor);
                    return (
                      <i
                        key={`${seg.a}-${seg.b}-${i}`}
                        title={`${seg.task?.name || 'Work'}, ${clockFromMinutes(seg.a)} to ${clockFromMinutes(seg.b)}`}
                        style={{
                          '--b': bg,
                          left: `${sharedAxis.at(seg.a)}%`,
                          width: `${Math.max(0, sharedAxis.at(seg.b) - sharedAxis.at(seg.a))}%`,
                        }}
                      />
                    );
                  })}
                  {nowMin >= sharedAxis.a && nowMin <= sharedAxis.b ? (
                    <s style={{ left: `${sharedAxis.at(nowMin)}%` }} title="Now" />
                  ) : null}
                </>
              )}
            </div>
            <div className="ax" aria-hidden="true">
              {ticks.map((m) => (
                <span key={m} style={{ left: `${sharedAxis.at(m)}%` }}>
                  {clockFromMinutes(m)}
                </span>
              ))}
            </div>
            {segments.length > 0 && segments[0].a < settings.hours.from ? (
              <p className="sm mut" style={{ marginTop: 6 }}>
                The striped part is before {clockFromMinutes(settings.hours.from)}. It still counts.
              </p>
            ) : null}
            {segments.length === 0 ? (
              <p className="mut sm" style={{ marginTop: 6 }}>
                {person.state === 'leave' ? 'On leave today.' : 'No time entries today.'}
              </p>
            ) : null}
          </>
        )}
      </section>

      {hoursKnown && segments.length > 0 ? (
        <section>
          <h3>Books today</h3>
          {[...segments].reverse().map((seg, i) => {
            const task = seg.task;
            const isSvc = Boolean(task?.listKey && serviceKeys.has(task.listKey));
            const statusColorVal =
              task?.listKey && task?.status
                ? listStatusColors.get(`${task.listKey}\0${task.status.toLowerCase()}`)
                : null;
            return (
              <div className="se" key={`${seg.a}-${seg.b}-${i}`}>
                <div>
                  <TaskTitle task={task} />
                  {task?.status || task?.action || task?.listName ? (
                    <span className="ln">
                      {task.status ? <StatusPill name={task.status} color={statusColorVal} /> : null}
                      {task.action ? <ActionPill name={task.action} /> : null}
                      {task.listName ? <span className="sm mut">{task.listName}</span> : null}
                    </span>
                  ) : null}
                  <TaskMeta task={task} today={today} isService={isSvc} />
                </div>
                <div>
                  <b>{formatHM(seg.b - seg.a)}</b>
                  <span className="sm mut">
                    {clockFromMinutes(seg.a)} to{' '}
                    {person.state === 'working' && i === 0 ? 'now' : clockFromMinutes(seg.b)}
                  </span>
                </div>
              </div>
            );
          })}
        </section>
      ) : null}

      <section>
        <h3>In hand</h3>
        {booksLoading ? (
          <div className="kg">
            <Bar width="55%" height={14} />
            <Bar width="85%" height={12} />
          </div>
        ) : items.booksInHand === null ? (
          <p className="mut sm">Books not known.</p>
        ) : items.booksInHand.length === 0 ? (
          <p className="mut sm">No books in hand.</p>
        ) : (
          <>
            {handStatusCounts.length > 0 ? (
              <div className="ln" style={{ marginBottom: 10 }}>
                {handStatusCounts.map(([stName, count]) => (
                  <StatusPill key={stName} name={stName} count={count} />
                ))}
              </div>
            ) : null}
            {items.booksInHand.map((item) => {
              const statusColorVal = item.status
                ? listStatusColors.get(`${item.list.key}\0${item.status.toLowerCase()}`)
                : null;
              const waitText = formatWait(item.since, item.exact, item.days);
              return (
                <div className="se" key={item.task.id}>
                  <div>
                    <TaskTitle task={item.task} />
                    <span className="ln">
                      {item.status ? <StatusPill name={item.status} color={statusColorVal} /> : null}
                      <span className="sm mut">{item.list.name}</span>
                    </span>
                    <TaskMeta task={item.task} today={today} />
                  </div>
                  <div>
                    <b className={item.stuck ? 'bad' : item.since == null ? 'mut' : undefined}>
                      {waitText}
                    </b>
                    {item.stuck && item.info?.why === 'step' && item.info.limit != null ? (
                      <span className="sm mut">limit {formatDays(item.info.limit)}</span>
                    ) : null}
                  </div>
                </div>
              );
            })}
          </>
        )}
      </section>

      <section>
        <h3>Services</h3>
        {servicesLoading ? (
          <div className="kg">
            <Bar width="55%" height={14} />
            <Bar width="85%" height={12} />
          </div>
        ) : items.services === null ? (
          <p className="mut sm">Services not known.</p>
        ) : items.services.length === 0 ? (
          <p className="mut sm">No open services.</p>
        ) : (
          items.services.map((svc) => {
            const statusColorVal =
              svc.list?.key && svc.status
                ? listStatusColors.get(`${svc.list.key}\0${svc.status.toLowerCase()}`)
                : null;
            const waitText = formatWait(svc.since, svc.exact, svc.days);
            return (
              <div className="se" key={svc.task.id}>
                <div>
                  <TaskTitle task={svc.task} />
                  <span className="ln">
                    {svc.status ? <StatusPill name={svc.status} color={statusColorVal} /> : null}
                    {svc.action ? <ActionPill name={svc.action} /> : null}
                    <span className="sm mut">{svc.kindName}</span>
                  </span>
                  <TaskMeta task={svc.task} today={today} isService showTags={false} />
                </div>
                <div>
                  <b className={svc.info ? 'bad' : svc.since == null ? 'mut' : undefined}>
                    {waitText}
                  </b>
                  <span className="sm mut">{STAGE_LABELS[svc.stage] || ''}</span>
                </div>
              </div>
            );
          })
        )}
      </section>

      <section>
        <h3>
          {weekLoading ? (
            'Week'
          ) : person.week === null ? (
            'Week, ? of ?'
          ) : (
            <>
              Week, {formatHM(person.week.done)} of {formatHM(person.week.target)}
              {person.week.behind != null && person.week.behind > 0 ? (
                <>
                  , <span className="bad">{formatHM(person.week.behind)} behind</span>
                  {!isOff && upToDay ? <span className="up"> up to {upToDay}</span> : null}
                </>
              ) : null}
            </>
          )}
        </h3>
        {weekLoading ? (
          <div className="kg">
            <Bar width="100%" height={34} />
          </div>
        ) : person.week === null ? (
          <p className="mut sm">Hours not known.</p>
        ) : (
          <>
            <DayBars
              days={person.week.days}
              fallbackDays={fallbackDays}
              settings={settings}
              today={today}
              isLast={false}
              holidayMap={holidayMap}
              workDaySet={workDaySet}
            />
            {person.week.done === 0 && person.week.days.every((d) => !d.leave) ? (
              <p className="mut sm" style={{ marginTop: 8 }}>
                No hours logged this week.
              </p>
            ) : null}
          </>
        )}
      </section>

      {screen === 'leaves' ? null : leaveSection}

      {person.state === 'leave' ? null : (
        <section className="msg">
          <div className="rw2" style={{ alignItems: 'center', marginBottom: 8 }}>
            <h3 className="ln" style={{ marginBottom: 0 }}>
              <Photo person={person} size={24} />
              <label htmlFor="nt">Message to {person.name}</label>
            </h3>
            {hasDraft ? (
              <button
                type="button"
                className="lk sm"
                data-discard="1"
                onClick={handleDiscard}
              >
                Discard
              </button>
            ) : null}
          </div>
          <textarea
            ref={textareaRef}
            id="nt"
            rows={3}
            dir="auto"
            value={displayedText}
            onChange={handleDraftChange}
          />
          {!hasDraft && !suggested.complete ? (
            <p className="hint" style={{ marginBottom: 8 }}>
              Add their Arabic name and form in Settings to fill this in.
            </p>
          ) : null}
          <div className="rw2">
            <span className="hint">Goes to your private ClickUp chat</span>
            <button
              type="button"
              className="bt go"
              data-send={person.id}
              data-own="1"
              aria-disabled="true"
              title="Sending messages will be turned on in a later step"
              onClick={preventDisabled}
            >
              <SendIcon />
              Send
            </button>
          </div>
        </section>
      )}
    </div>
  );
}

export default function Person() {
  const { now, data, status, settings, team, books } = useModel();
  const panel = usePanel();
  const path = usePath();
  const screen = screenForPath(path);

  const isPersonRoute = panel?.kind === 'person';
  const teamLoaded = data?.store != null && Array.isArray(team);
  const person =
    isPersonRoute && teamLoaded ? team.find((p) => p.id === panel.id) || null : null;

  useEffect(() => {
    if (isPersonRoute && teamLoaded && !person) {
      stripPersonParam();
    }
  }, [isPersonRoute, teamLoaded, person]);

  const open = Boolean(person);

  return (
    <Panel open={open} onClose={closePanel} kind="drawer" labelledBy="dlh">
      {person ? (
        <PersonBody
          key={person.id}
          person={person}
          team={team}
          books={books}
          data={data}
          status={status}
          settings={settings}
          now={now}
          screen={screen}
        />
      ) : null}
    </Panel>
  );
}
