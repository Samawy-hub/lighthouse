import React, { useMemo } from 'react';
import { addDays, cairoDay, eachDay, weekStart, weekday } from '../../rules/time.js';
import { isWorkDay } from '../../rules/hours.js';
import { lastWeekModel } from '../../model/team.js';
import { useModel } from '../useModel.js';
import { navigate, usePanel } from '../route.js';
import { SendIcon } from '../parts/Icons.jsx';
import { formatDateRange, formatHM, weekdayShort } from '../parts/format.js';
import WeekRow from './WeekRow.jsx';
import WeekShapes from './WeekShapes.jsx';

const MSG_DISABLED_TITLE = 'Sending messages will be turned on in a later step';

function weekRangeDays(firstDay, settings) {
  const wds = settings?.hours?.workDays;
  if (!Array.isArray(wds) || wds.length === 0) {
    return [firstDay, addDays(firstDay, 4)];
  }
  const sorted = [...wds].sort((a, b) => a - b);
  return [addDays(firstDay, sorted[0]), addDays(firstDay, sorted[sorted.length - 1])];
}

function defaultWorkDays(firstDay, settings) {
  const workSet = new Set(settings?.hours?.workDays || [0, 1, 2, 3, 4]);
  return eachDay(firstDay, addDays(firstDay, 6)).filter((d) => workSet.has(weekday(d)));
}

function previousWorkDay(today, settings) {
  const start = weekStart(today);
  let d = addDays(today, -1);
  while (d >= start) {
    if (isWorkDay(d, settings)) return d;
    d = addDays(d, -1);
  }
  return null;
}

function sortByNeed(rows) {
  return [...rows].sort((a, b) => {
    const ab = a.week?.behind ?? -1;
    const bb = b.week?.behind ?? -1;
    if (bb !== ab) return bb - ab;
    return a.name.localeCompare(b.name);
  });
}

export default function Week() {
  const { now, data, status, settings, team } = useModel();
  // Subscribes to window.location.search changes (navigate, Header links, popstate).
  usePanel();

  const isLast =
    typeof window !== 'undefined' &&
    new URLSearchParams(window.location.search).get('last') === '1';

  const lastWeek = useMemo(() => lastWeekModel(data, settings, now), [data, settings, now]);

  const today = cairoDay(now);
  const thisWeekStart = weekStart(today);
  const lastWeekStart = addDays(thisWeekStart, -7);
  const shownWeekStart = isLast ? lastWeekStart : thisWeekStart;
  const [rangeStart, rangeEnd] = weekRangeDays(shownWeekStart, settings);
  const rangeText = formatDateRange(rangeStart, rangeEnd);
  const fallbackDays = useMemo(
    () => defaultWorkDays(shownWeekStart, settings),
    [shownWeekStart, settings],
  );

  const workDaySet = useMemo(
    () => new Set(settings?.hours?.workDays || [0, 1, 2, 3, 4]),
    [settings?.hours?.workDays],
  );
  const holidayMap = useMemo(
    () => new Map((settings?.holidays || []).map((h) => [h.day, h.name])),
    [settings?.holidays],
  );

  const isOff = !isWorkDay(today, settings);
  const prevWorkDay = previousWorkDay(today, settings);
  const upToDay = prevWorkDay ? weekdayShort(prevWorkDay) : null;

  const teamLoaded = data?.store != null && Array.isArray(team);
  const storeOrMembersFailed =
    (status?.store?.state === 'failed' && data?.store == null) ||
    (status?.members?.state === 'failed' && data?.members == null);
  const entriesFailed =
    (status?.older?.state === 'failed' && data?.entries == null) ||
    (status?.today?.state === 'failed' && data?.entries == null);

  const weekToggle = (
    <div className="sgm" role="group" aria-label="Which week">
      <button
        type="button"
        data-lw="1"
        aria-pressed={isLast}
        onClick={() => navigate('/week?last=1')}
      >
        Last week
      </button>
      <button
        type="button"
        data-lw="0"
        aria-pressed={!isLast}
        onClick={() => navigate('/week')}
      >
        This week
      </button>
    </div>
  );

  const targetButton = (
    <button
      type="button"
      className="lk"
      data-view="settings"
      data-at="b-hours"
      onClick={() => navigate('/settings#b-hours')}
    >
      Target {formatHM(settings.hours.weekly * 60)} a week
    </button>
  );

  const firstLoadPending =
    !storeOrMembersFailed &&
    (!teamLoaded
      ? status?.store?.state === 'loading' || status?.members?.state === 'loading'
      : team.length > 0 &&
        !entriesFailed &&
        (isLast
          ? lastWeek === null &&
            (status?.older?.state === 'loading' || status?.today?.state === 'loading')
          : team.every((p) => p.week === null) &&
            (status?.today?.state === 'loading' || status?.older?.state === 'loading')));

  if (firstLoadPending) {
    const statusText = isLast
      ? "Loading last week's hours…"
      : !teamLoaded
        ? 'Loading team and hours…'
        : "Loading this week's hours…";
    return (
      <WeekShapes
        isLast={isLast}
        rangeText={data?.store ? rangeText : ''}
        toggleNode={weekToggle}
        targetNode={data?.store ? targetButton : null}
        statusText={statusText}
        progress={teamLoaded ? 65 : 30}
        people={teamLoaded ? team : null}
        fallbackDays={fallbackDays}
      />
    );
  }

  if (storeOrMembersFailed) {
    return (
      <>
        <div className="bar">
          <h2>
            {isLast ? 'Last week' : 'This week'} <span>{rangeText}</span>
          </h2>
          {weekToggle}
        </div>
        <section className="pn">
          <div className="nil">
            <b>People didn&apos;t load.</b>
            <p>Weekly hours can&apos;t be shown until the team loads.</p>
          </div>
        </section>
      </>
    );
  }

  if (teamLoaded && team.length === 0) {
    return (
      <div className="nil pn">
        <b>Nobody is chosen yet</b>
        <p>Choose who to watch in Settings to see weekly hours.</p>
        <a
          href="/settings"
          className="bt go"
          onClick={(e) => {
            if (e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey) {
              e.preventDefault();
              navigate('/settings');
            }
          }}
        >
          Open Settings
        </a>
      </div>
    );
  }

  if (isLast) {
    const rawRows = Array.isArray(lastWeek)
      ? lastWeek
      : (team || []).map((p) => ({
          id: p.id,
          name: p.name,
          first: p.first,
          photo: p.photo,
          week: null,
        }));
    const sortedRows = sortByNeed(rawRows);
    const hoursKnown = Array.isArray(lastWeek);
    const targetsKnown = hoursKnown && sortedRows.every((p) => p.week?.target != null);
    const teamDone = hoursKnown ? sortedRows.reduce((sum, p) => sum + p.week.done, 0) : null;
    const teamTarget = targetsKnown ? sortedRows.reduce((sum, p) => sum + p.week.target, 0) : null;

    return (
      <>
        <div className="bar">
          <h2>
            Last week <span>{rangeText}</span>
          </h2>
          {weekToggle}
          {targetButton}
          {!hoursKnown ? <span className="mut sm">Hours not known</span> : null}
        </div>

        <section className="pn">
          {sortedRows.map((person) => (
            <WeekRow
              key={person.id}
              person={person}
              readOnly
              fallbackDays={fallbackDays}
              settings={settings}
              today={today}
              isOff={false}
              upToDay={null}
              holidayMap={holidayMap}
              workDaySet={workDaySet}
            />
          ))}
        </section>

        <footer>
          {hoursKnown
            ? `This week is finished, so these are the final hours. The team did ${formatHM(teamDone)} of ${formatHM(teamTarget)}.`
            : 'This week is finished, so these are the final hours. Hours not known.'}
        </footer>
      </>
    );
  }

  const sortedRows = sortByNeed(team || []);
  const hoursKnown = sortedRows.every((p) => p.week !== null);
  const behindKnown = sortedRows.every((p) => p.week !== null && p.week.behind !== null);
  const behindPeople = behindKnown
    ? sortedRows.filter((p) => p.state !== 'leave' && p.week.behind > 0)
    : [];
  const catchingUpWithLeft =
    behindKnown && isOff
      ? sortedRows.filter(
          (p) =>
            p.state !== 'leave' &&
            (p.minutesToday || 0) > 0 &&
            p.week.target != null &&
            p.week.target - p.week.done > 0,
        )
      : [];

  return (
    <>
      <div className="bar">
        <h2>
          This week <span>{rangeText}</span>
        </h2>
        {weekToggle}
        {targetButton}
        {!hoursKnown ? (
          <span className="mut sm">Hours not known</span>
        ) : !behindKnown ? null : behindPeople.length === 0 && catchingUpWithLeft.length === 0 ? (
          <b className="ok">Everyone {isOff ? 'finished the week' : 'is on track'}</b>
        ) : catchingUpWithLeft.length > 0 ? (
          <b className="warn">
            {catchingUpWithLeft.length}{' '}
            {catchingUpWithLeft.length === 1 ? 'person has' : 'people have'} hours left
          </b>
        ) : null}
        <span id="bulk">
          {behindPeople.length > 0 ? (
            <button
              type="button"
              className="bt go"
              data-bulk="1"
              aria-disabled="true"
              title={MSG_DISABLED_TITLE}
              onClick={(e) => {
                e.preventDefault();
              }}
            >
              <SendIcon />
              Message {behindPeople.length} behind
            </button>
          ) : null}
        </span>
      </div>

      <section className="pn">
        {sortedRows.map((person) => (
          <WeekRow
            key={person.id}
            person={person}
            readOnly={false}
            fallbackDays={fallbackDays}
            settings={settings}
            today={today}
            isOff={isOff}
            upToDay={upToDay}
            holidayMap={holidayMap}
            workDaySet={workDaySet}
          />
        ))}
      </section>

      <footer>
        {isOff
          ? 'The week is over, so behind counts all five days. Hours worked on a day off count too.'
          : 'Behind is counted up to yesterday, so nobody looks late in the middle of the day.'}
      </footer>
    </>
  );
}
