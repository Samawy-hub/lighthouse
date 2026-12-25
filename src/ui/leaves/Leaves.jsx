import React, { useEffect, useMemo, useRef, useState } from 'react';
import { addDays, cairoDay, eachDay, weekStart } from '../../rules/time.js';
import { isWorkDay } from '../../rules/hours.js';
import { leavesModel, leaveCalendar } from '../../model/leaves.js';
import { useModel } from '../useModel.js';
import LeavesHero from './LeavesHero.jsx';
import Requests from './Requests.jsx';
import Calendar from './Calendar.jsx';
import DueBooks from './DueBooks.jsx';
import Balances from './Balances.jsx';
import { LeavesFailed, LeavesShapes, NobodyChosen } from './States.jsx';

// What this screen cannot be drawn without: source, its place in `data`, its name while loading.
const NEEDED = [
  ['store', 'store', 'settings'],
  ['members', 'members', 'people'],
  ['leave', 'leaves', 'leave'],
];

function useMediaMatches(query) {
  const [matches, setMatches] = useState(() => window.matchMedia(query).matches);
  useEffect(() => {
    const mq = window.matchMedia(query);
    const update = () => setMatches(mq.matches);
    update();
    mq.addEventListener('change', update);
    return () => mq.removeEventListener('change', update);
  }, [query]);
  return matches;
}

/** Where the page opens: requests on top when some wait, and the calendar on the first one if it would be out of sight. */
function openingLayout(requests, today, weeks) {
  const start = weekStart(today);
  const first = requests[0]?.leave.from;
  const week = first > start ? Math.floor((eachDay(start, first).length - 1) / 7) : 0;
  return { requestsFirst: requests.length > 0, week: weeks === 2 || week >= weeks ? week : 0, weeks };
}

function Screen({ model, team, data, settings, status, today }) {
  const isPhone = useMediaMatches('(max-width: 640px)');
  const isNarrow = useMediaMatches('(max-width: 1080px)');
  const weeks = isNarrow ? 2 : 4;

  // Kept while the lead answers, so nothing jumps when a request leaves the list.
  const layout = useRef(null);
  if (
    layout.current === null ||
    layout.current.weeks !== weeks ||
    (!layout.current.requestsFirst && model.requests.length > 0)
  ) {
    layout.current = openingLayout(model.requests, today, weeks);
  }
  const [moved, setMoved] = useState(null);
  const week = moved ?? layout.current.week;

  const calendar = useMemo(
    () => leaveCalendar(data, settings, addDays(weekStart(today), week * 7), weeks),
    [data, settings, today, week, weeks],
  );
  const byId = useMemo(() => new Map(team.map((p) => [p.id, p])), [team]);

  const booksLoading = ['books', 'services', 'projects'].some(
    (name) => status[name]?.state === 'loading' && status[name].at == null,
  );
  const booksNote = booksLoading ? 'Loading' : 'Not known';

  const requestsBox = (
    <Requests key="req" requests={model.requests} broken={model.broken} byId={byId} today={today} />
  );
  const dueBox = <DueBooks key="due" due={model.dueWhileAway} note={booksNote} byId={byId} today={today} />;
  const calendarBox = (
    <Calendar
      key="cal"
      calendar={calendar}
      byId={byId}
      today={today}
      settings={settings}
      week={week}
      weeks={weeks}
      isPhone={isPhone}
      onMove={setMoved}
    />
  );
  const columns = (left) => (
    <section className="lo" key="lo">
      <div className="lc">{left}</div>
      <Balances balances={model.balances} byId={byId} today={today} homeKnown={status.home?.at != null} />
    </section>
  );

  let parts;
  if (!layout.current.requestsFirst) parts = [calendarBox, columns([requestsBox, dueBox])];
  else if (isNarrow) parts = [requestsBox, calendarBox, columns(dueBox)];
  else parts = [columns([requestsBox, dueBox]), calendarBox];

  return (
    <>
      <LeavesHero
        model={model}
        byId={byId}
        today={today}
        isOff={!isWorkDay(today, settings)}
        isPhone={isPhone}
        holidays={settings.holidays}
        booksNote={booksNote}
      />
      {parts}
      <footer>
        Up to {settings.leave.carryMax} unused days move to next year. The orange part is lost on 31 December. Days
        already booked are taken off.
      </footer>
    </>
  );
}

export default function Leaves() {
  const { now, data, status, settings, team, retry } = useModel();
  const today = cairoDay(now);
  const model = useMemo(() => leavesModel(data, settings, now), [data, settings, now]);

  if (model.requests === null) {
    const missing = NEEDED.filter(([, key]) => data?.[key] == null);
    const failed = missing.map(([name]) => status[name]).filter((s) => s?.state === 'failed');
    if (failed.length > 0) {
      return <LeavesFailed today={today} offline={failed.some((s) => s.code === 'offline')} onRetry={retry} />;
    }
    const step = { name: missing[0]?.[2] ?? 'leave', at: NEEDED.length - missing.length + 1, of: NEEDED.length };
    return <LeavesShapes today={today} team={team} step={step} />;
  }
  if (team.length === 0) return <NobodyChosen />;
  return (
    <Screen model={model} team={team} data={data} settings={settings} status={status} today={today} />
  );
}
