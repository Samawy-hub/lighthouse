import React from 'react';
import { addDays, cairoMinutes, eachDay, weekStart, weekday } from '../../rules/time.js';
import { isWorkDay } from '../../rules/hours.js';
import { openList, navigate } from '../route.js';
import { PhotoStack } from '../parts/Photo.jsx';
import { ChevIcon } from '../parts/Icons.jsx';
import {
  formatHM,
  clockFromMinutes,
  formatDayLong,
  formatDayShort,
  formatFew,
  weekdayShort,
} from '../parts/format.js';
import { axisTicks, filterOf, segmentMinutes } from './axis.js';
import { openStuckWith } from './StuckList.jsx';
import { openServicesWith } from './ServiceList.jsx';

function nextWorkDay(today, settings) {
  let d = addDays(today, 1);
  for (let i = 0; i < 14; i += 1) {
    if (isWorkDay(d, settings)) return d;
    d = addDays(d, 1);
  }
  return d;
}

function unknownSub(sourceKeys, status) {
  const entries = sourceKeys.map((k) => status?.[k]);
  if (entries.some((s) => s?.state === 'failed' && s?.at == null)) return 'Not known';
  if (entries.some((s) => s?.state === 'loading' && s?.at == null)) return 'Loading';
  return 'Not known';
}

function CounterCell({ count, label, sub, go, onClick }) {
  const clickable = Boolean(onClick && typeof count === 'number' && count > 0);
  if (clickable) {
    return (
      <button type="button" data-go={go} onClick={onClick}>
        <b>{count}</b>{' '}
        <span>
          {label}
          {sub ? (
            <>
              {' '}
              <small>{sub}</small>
            </>
          ) : null}
        </span>
        <ChevIcon />
      </button>
    );
  }
  return (
    <div className="q">
      <b>{count}</b>{' '}
      <span>
        {label}
        {sub ? (
          <>
            {' '}
            <small>{sub}</small>
          </>
        ) : null}
      </span>
    </div>
  );
}

function ActivityChart({ team, teamLoaded, hoursKnown, todayStart, tomorrowStart, nowMin, axis, isPhone }) {
  if (!teamLoaded) {
    return (
      <div className="ch" role="img" aria-label="People not known">
        <span style={{ left: 0, top: 0 }}>People not known</span>
      </div>
    );
  }

  if (!hoursKnown) {
    return (
      <div className="ch" role="img" aria-label="Hours not known">
        <span style={{ left: 0, top: 0 }}>Hours not known</span>
      </div>
    );
  }

  const allSegments = team.flatMap((p) =>
    (p.timeline || []).map((seg) => segmentMinutes(seg, todayStart, tomorrowStart)),
  );
  const clampedNow = Math.max(axis.a, Math.min(nowMin, axis.b));
  // Now, only a running timer counts: who stopped in this same minute is not working.
  const runningNow = team.filter((p) => p.state === 'working' || p.alsoTimer).length;
  const countAt = (m) =>
    m === clampedNow ? runningNow : allSegments.filter((e) => e.a <= m && m < e.b).length;

  const points = [];
  let maxActive = 0;
  for (let m = axis.a; m <= clampedNow; m += 10) {
    const v = countAt(m);
    if (v > maxActive) maxActive = v;
    points.push([m, v]);
  }
  if (points.length === 0 || points[points.length - 1][0] < clampedNow) {
    const v = countAt(clampedNow);
    if (v > maxActive) maxActive = v;
    points.push([clampedNow, v]);
  }

  const y = (v) => 100 - (v / (maxActive + 0.4)) * 100;
  let pathD = `M${axis.at(points[0][0])} ${y(points[0][1])}`;
  for (let i = 1; i < points.length; i += 1) {
    const [mPrev, vPrev] = points[i - 1];
    const [mCur, vCur] = points[i];
    const midX = (axis.at(mPrev) + axis.at(mCur)) / 2;
    pathD += `C${midX} ${y(vPrev)} ${midX} ${y(vCur)} ${axis.at(mCur)} ${y(vCur)}`;
  }

  const nowX = axis.at(clampedNow);
  const ticks = axisTicks(axis, isPhone ? 4 : 7);

  return (
    <div className="ch" role="img" aria-label={`People working through the day, highest ${maxActive}`}>
      {maxActive > 0 ? (
        <span style={{ left: 0, top: 0 }}>
          <span className="wf">People working, up</span>
          <span className="ws">Up</span> to {maxActive} at once
        </span>
      ) : null}
      <svg viewBox="0 0 100 100" preserveAspectRatio="none">
        <defs>
          <linearGradient id="g" x1="0" y1="0" x2="0" y2="1">
            <stop stopColor="#fff" stopOpacity=".42" />
            <stop offset="1" stopColor="#fff" stopOpacity=".03" />
          </linearGradient>
        </defs>
        <path d={`${pathD}L${nowX} 100L0 100Z`} fill="url(#g)" />
        <path d={pathD} fill="none" stroke="#fff" strokeWidth="2" vectorEffect="non-scaling-stroke" />
        <path d="M0 100H100" stroke="#ffffff55" vectorEffect="non-scaling-stroke" />
      </svg>
      <span className={`nw${nowX > 80 ? ' l' : ''}`} style={{ left: `${nowX}%` }}>
        Now, {clockFromMinutes(nowMin)}
      </span>
      {ticks.map((m, i) => (
        <span
          key={m}
          className={`x${i === ticks.length - 1 ? ' e' : ''}`}
          style={{ left: `${axis.at(m)}%`, transform: i === 0 ? 'none' : undefined }}
        >
          {clockFromMinutes(m)}
        </span>
      ))}
    </div>
  );
}

function WeekBars({ team, teamLoaded, today, settings }) {
  const workDaySet = new Set(settings?.hours?.workDays || [0, 1, 2, 3, 4]);
  const start = weekStart(today);
  const fallbackDays = eachDay(start, addDays(start, 6))
    .filter((d) => workDaySet.has(weekday(d)))
    .map((day) => ({ day }));

  const days = teamLoaded && team[0]?.week?.days?.length ? team[0].week.days : fallbackDays;
  if (days.length === 0) return <div className="wkb" />;

  const totals = days.map((_, idx) => {
    if (!teamLoaded) return null;
    let sum = 0;
    for (const p of team) {
      const m = p.week?.days?.[idx]?.minutes;
      if (m == null || !Number.isFinite(m)) return null;
      sum += m;
    }
    return sum;
  });

  const knownTotals = totals.filter((v) => v != null);
  const maxVal = Math.max(1, ...knownTotals);

  return (
    <div
      className="wkb"
      style={{ gridTemplateColumns: `repeat(${days.length},minmax(0,1fr))` }}
      role="img"
      aria-label={knownTotals.length === totals.length ? 'Team hours each day this week' : 'Hours not known'}
    >
      <p className="dim">Team hours this week</p>
      {days.map((d, i) => {
        const val = totals[i];
        return (
          <div key={d.day}>
            <b>
              {val == null ? (
                '?'
              ) : (
                <>
                  <span className="wf">{formatHM(val)}</span>
                  <span className="ws">{Math.round(val / 60)}h</span>
                </>
              )}
            </b>
            {val == null ? <span /> : <i style={{ height: `${(val / maxVal) * 100}%` }} />}
            <span>{weekdayShort(d.day)}</span>
          </div>
        );
      })}
    </div>
  );
}

export default function Hero({
  team,
  teamLoaded,
  books,
  data,
  status,
  settings,
  now,
  today,
  todayStart,
  tomorrowStart,
  axis,
  isOff,
  isPhone,
}) {
  const nowMin = cairoMinutes(now);
  const working = teamLoaded ? team.filter((p) => p.state === 'working') : [];
  const hoursKnown = teamLoaded && team.every((p) => p.state !== null && p.timeline !== null);
  const catchingUp = teamLoaded && isOff ? team.filter((p) => (p.minutesToday || 0) > 0) : [];
  const onBreakCatchingUp = catchingUp.filter((p) => filterOf(p.state) === 'break').length;
  const finishedCatchingUp =
    catchingUp.length - onBreakCatchingUp - catchingUp.filter((p) => p.state === 'working').length;
  const anyWorkedToday = teamLoaded && team.some((p) => (p.minutesToday || 0) > 0);

  const statesKnown = teamLoaded && team.every((p) => p.state !== null);
  const notStarted = isOff || !statesKnown ? [] : team.filter((p) => p.state === 'none' && p.red);

  const behindKnown = teamLoaded && team.every((p) => p.week !== null && p.week.behind !== null);
  const behindList = !behindKnown ? [] : team.filter((p) => p.state !== 'leave' && p.week.behind > 0);

  const stuckKnown = teamLoaded && books?.stuckToday != null && books?.stuck != null;
  const servicesKnown = books?.needUs != null && books?.services != null;
  const leavesKnown = data?.store != null && Array.isArray(data?.leaves);

  const byId = new Map((team || []).map((p) => [p.id, p]));
  const waitingLeaves = [];
  if (leavesKnown) {
    const seenIds = new Set();
    for (const lv of data.leaves) {
      if (!lv || lv.home || lv.problem || lv.state !== 'waiting') continue;
      if (teamLoaded && lv.user != null && !byId.has(lv.user)) continue;
      const key = lv.id ? `${lv.id}:${lv.user}` : `${lv.user}:${lv.from}`;
      if (seenIds.has(key)) continue;
      seenIds.add(key);
      waitingLeaves.push(lv);
    }
  }
  const waitingPeopleNames = [
    ...new Set(waitingLeaves.map((lv) => byId.get(lv.user)?.first).filter(Boolean)),
  ];

  const counters = [
    !teamLoaded || (!isOff && !statesKnown)
      ? {
          key: 'none',
          count: '?',
          label: 'not started',
          sub: unknownSub(['store', 'members', 'today', 'older', 'timers', 'leave'], status),
          go: 'none',
        }
      : {
          key: 'none',
          count: notStarted.length,
          label: 'not started',
          sub: isOff ? "It's a day off" : formatFew(notStarted.map((p) => p.first), isPhone),
          go: 'none',
          onClick: () => openList('not-started'),
        },
    !behindKnown
      ? {
          key: 'week',
          count: '?',
          label: 'behind this week',
          sub: unknownSub(['store', 'members', 'today', 'older', 'leave'], status),
          go: 'week',
        }
      : {
          key: 'week',
          count: behindList.length,
          label: 'behind this week',
          sub: formatFew(behindList.map((p) => p.first), isPhone),
          go: 'week',
          onClick: () => openList('behind'),
        },
    !stuckKnown
      ? {
          key: 'stuck',
          count: '?',
          label: 'stuck today',
          sub: unknownSub(['store', 'books', 'services', 'projects'], status),
          go: 'stuck',
        }
      : {
          key: 'stuck',
          count: books.stuckToday,
          label: 'stuck today',
          sub: books.stuck.length ? `${books.stuck.length} in all` : '',
          go: 'stuck',
          onClick: () => openStuckWith({ td: true }),
        },
    !servicesKnown
      ? {
          key: 'svc',
          count: '?',
          label: 'services need us',
          sub: unknownSub(['store', 'services'], status),
          go: 'svc',
        }
      : {
          key: 'svc',
          count: books.needUs,
          label: books.needUs === 1 ? 'service needs us' : 'services need us',
          sub: books.needUs
            ? `${books.services.send.length} to send, ${books.services.reply.length} replied`
            : '',
          go: 'svc',
          onClick: () => openServicesWith('need'),
        },
    !leavesKnown
      ? {
          key: 'req',
          count: '?',
          label: 'leave requests',
          sub: unknownSub(['store', 'leave'], status),
          go: 'req',
        }
      : {
          key: 'req',
          count: waitingLeaves.length,
          label: waitingLeaves.length === 1 ? 'leave request' : 'leave requests',
          sub: formatFew(waitingPeopleNames, isPhone),
          go: 'req',
          onClick: () => navigate('/leaves'),
        },
  ];

  const allZero = teamLoaded && team.length > 0 && counters.every((c) => c.count === 0);

  const minutesKnown = teamLoaded && team.every((p) => p.minutesToday !== null);
  const weekKnown = teamLoaded && team.every((p) => p.week !== null && p.week.target !== null);

  let barDone = null;
  let barGoal = null;
  let barLabel = 'team hours today';
  if (isOff) {
    barLabel = 'this week';
    if (weekKnown) {
      barDone = team.reduce((s, p) => s + p.week.done, 0);
      barGoal = team.reduce((s, p) => s + p.week.target, 0);
    }
  } else if (minutesKnown) {
    barDone = team.reduce((s, p) => s + p.minutesToday, 0);
    const activeTeam = team.filter((p) => p.state !== 'leave');
    barGoal = activeTeam.reduce((s, p) => s + p.share, 0);
  }
  const barPct = barDone != null && barGoal ? Math.min(100, (barDone / barGoal) * 100) : 0;

  let headline = 'Nobody has started yet';
  if (!teamLoaded) headline = 'People not known';
  else if (isOff) headline = 'Day off';
  else if (working.length > 0) headline = `${working.length} working now`;
  else if (!hoursKnown) headline = 'Hours not known';
  else if (anyWorkedToday) headline = 'Nobody is working now';

  const stackPeople = isOff ? catchingUp : working;
  const beamPos = Math.max(0, Math.min(1, axis.at(nowMin) / 100)).toFixed(4);

  return (
    <section className="hero" style={isOff || !teamLoaded || !hoursKnown ? undefined : { '--e': beamPos }}>
      <div className="a">
        <div>
          <p className="dim">{formatDayLong(today)}</p>
          <h2>{headline}</h2>
          {teamLoaded && isOff ? (
            <p className="dim" style={{ marginTop: 6 }}>
              {catchingUp.length > 0 ? (
                <>
                  {[
                    working.length ? `${working.length} working now` : '',
                    onBreakCatchingUp ? `${onBreakCatchingUp} on break` : '',
                    finishedCatchingUp ? `${finishedCatchingUp} finished` : '',
                  ]
                    .filter(Boolean)
                    .join(', ')}
                  <br />
                </>
              ) : null}
              Work starts again {formatDayShort(nextWorkDay(today, settings))}
            </p>
          ) : null}
          {allZero ? (
            <p className="dim" style={{ marginTop: 6 }}>
              Nothing needs you right now.
            </p>
          ) : null}
        </div>

        {stackPeople.length > 0 ? (
          <div style={{ '--rg': '#1b2f86' }}>
            <PhotoStack people={stackPeople} size={36} own />
          </div>
        ) : null}

        <div>
          <b>{formatHM(barDone)}</b>{' '}
          <span className="dim">
            of {formatHM(barGoal)} {barLabel}
          </span>
          <div className="pb" aria-hidden="true">
            <i style={{ width: `${barPct}%` }} />
          </div>
        </div>
      </div>

      {isOff && teamLoaded ? (
        <WeekBars team={team} teamLoaded={teamLoaded} today={today} settings={settings} />
      ) : (
        <ActivityChart
          team={team}
          teamLoaded={teamLoaded}
          hoursKnown={hoursKnown}
          todayStart={todayStart}
          tomorrowStart={tomorrowStart}
          nowMin={nowMin}
          axis={axis}
          isPhone={isPhone}
        />
      )}

      <div className="k" role="group" aria-label="What needs you">
        {counters.map((c) => (
          <CounterCell
            key={c.key}
            count={c.count}
            label={c.label}
            sub={c.sub}
            go={c.go}
            onClick={c.onClick}
          />
        ))}
      </div>
    </section>
  );
}
