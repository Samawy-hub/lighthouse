import React, { useEffect, useMemo, useState } from 'react';
import { addDays, cairoDay, dayStart } from '../../rules/time.js';
import { isWorkDay } from '../../rules/hours.js';
import { useModel } from '../useModel.js';
import { usePanel, openPerson, closePanel, navigate } from '../route.js';
import { TodayShapes } from '../parts/Shapes.jsx';
import Panel from '../parts/Panel.jsx';
import Photo from '../parts/Photo.jsx';
import { formatHM } from '../parts/format.js';
import { buildAxis, segmentMinutes } from './axis.js';
import Hero from './Hero.jsx';
import People from './People.jsx';
import Unexplained from './Unexplained.jsx';
import Ready from './Ready.jsx';
import Coming from './Coming.jsx';
import Stuck from './Stuck.jsx';
import Projects from './Projects.jsx';
import Services from './Services.jsx';

const LOAD_STEPS = [
  ['store', 'settings'],
  ['members', 'people'],
  ['today', 'hours'],
  ['books', 'books'],
  ['services', 'services'],
  ['leave', 'leave'],
];

function useMediaMatches(query) {
  const [matches, setMatches] = useState(() =>
    typeof window !== 'undefined' && window.matchMedia ? window.matchMedia(query).matches : false,
  );

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return undefined;
    const mq = window.matchMedia(query);
    const update = () => setMatches(mq.matches);
    update();
    mq.addEventListener('change', update);
    return () => mq.removeEventListener('change', update);
  }, [query]);

  return matches;
}

function ListPanel({ panel, team, teamLoaded, books }) {
  const open = panel?.kind === 'list';
  const name = open ? panel.name : null;

  let title = '';
  let body = null;

  if (name === 'not-started') {
    if (!teamLoaded) {
      title = 'Not started, ?';
      body = <p className="mut sm">People didn&apos;t load.</p>;
    } else {
      const list = team.filter((p) => p.state === 'none' && p.red);
      title = `Not started, ${list.length}`;
      body =
        list.length > 0 ? (
          <ul className="sl">
            {list.map((p) => (
              <li key={p.id}>
                <Photo person={p} size={30} />
                <div>
                  <button type="button" className="wh" onClick={() => openPerson(p.id)}>
                    <b>{p.name}</b>
                  </button>
                  <p>No timer started today</p>
                </div>
                <span className="bad">Not started</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="mut sm">Everyone has started.</p>
        );
    }
  } else if (name === 'behind') {
    if (!teamLoaded) {
      title = 'Behind this week, ?';
      body = <p className="mut sm">People didn&apos;t load.</p>;
    } else {
      const list = team
        .filter((p) => p.state !== 'leave' && p.week?.behind > 0)
        .sort((a, b) => (b.week?.behind || 0) - (a.week?.behind || 0));
      title = `Behind this week, ${list.length}`;
      body =
        list.length > 0 ? (
          <ul className="sl">
            {list.map((p) => (
              <li key={p.id}>
                <Photo person={p} size={30} />
                <div>
                  <button type="button" className="wh" onClick={() => openPerson(p.id)}>
                    <b>{p.name}</b>
                  </button>
                  <p>
                    {formatHM(p.week?.done ?? null)} of {formatHM(p.week?.target ?? null)} this week
                  </p>
                </div>
                <span className="bad">{formatHM(p.week?.behind ?? null)} behind</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="mut sm">Everyone is on track.</p>
        );
    }
  } else if (name === 'stuck') {
    const count = books?.stuck ? books.stuck.length : '?';
    title = `Stuck books, ${count}`;
    body = <p className="hint">Stuck book details arrive in the next step.</p>;
  } else if (name === 'services') {
    const count = books?.needUs ?? '?';
    title = `Services that need us, ${count}`;
    body = <p className="hint">Service list details arrive in the next step.</p>;
  }

  return (
    <Panel open={open} onClose={closePanel} kind="list" labelledBy="tph">
      <div className="rw2 dt">
        <h2 id="tph">{title}</h2>
        <button type="button" className="bt" data-close="1" onClick={closePanel}>
          Close
        </button>
      </div>
      {body}
    </Panel>
  );
}

export default function Today() {
  const { now, data, status, settings, team, books } = useModel();
  const panel = usePanel();
  const isPhone = useMediaMatches('(max-width: 640px)');
  const [lowTab, setLowTab] = useState('people');

  const today = cairoDay(now);
  const todayStart = dayStart(today);
  const tomorrowStart = dayStart(addDays(today, 1));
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

  const teamLoaded = data?.store != null && Array.isArray(team);
  const storeOrMembersFailed =
    (status?.store?.state === 'failed' && data?.store == null) ||
    (status?.members?.state === 'failed' && data?.members == null);
  const hoursFailed =
    (status?.today?.state === 'failed' && data?.entries == null) ||
    (status?.older?.state === 'failed' && data?.entries == null) ||
    (status?.timers?.state === 'failed' && data?.running == null);

  const coreLoading =
    !storeOrMembersFailed &&
    (!teamLoaded
      ? status?.store?.state === 'loading' || status?.members?.state === 'loading'
      : team.length > 0 &&
        !hoursFailed &&
        team.every((p) => p.minutesToday === null) &&
        (status?.today?.state === 'loading' ||
          status?.older?.state === 'loading' ||
          status?.timers?.state === 'loading'));

  if (coreLoading) {
    const doneSteps = LOAD_STEPS.filter(([key]) => status?.[key]?.state !== 'loading').length;
    const activeStep = LOAD_STEPS.find(([key]) => status?.[key]?.state === 'loading') || LOAD_STEPS[0];
    const stepNumber = Math.min(LOAD_STEPS.length, doneSteps + 1);
    return (
      <TodayShapes
        today={today}
        stepText={`Reading ${activeStep[1]}, ${stepNumber} of ${LOAD_STEPS.length}`}
        progress={(stepNumber / LOAD_STEPS.length) * 100}
        count={team?.length || 6}
      />
    );
  }

  if (teamLoaded && team.length === 0) {
    return (
      <div className="nil pn">
        <b>Nobody is chosen yet</b>
        <p>Choose who to watch in Settings to see today&apos;s activity.</p>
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

  const safeTeam = teamLoaded ? team : [];
  const allSegments = safeTeam.flatMap((p) =>
    (p.timeline || []).map((seg) => segmentMinutes(seg, todayStart, tomorrowStart)),
  );
  const sharedAxis = buildAxis(allSegments, settings.hours.from, settings.hours.to);

  const catchingUpCount = !teamLoaded
    ? '?'
    : isOff
      ? safeTeam.every((p) => p.minutesToday !== null)
        ? safeTeam.filter((p) => p.minutesToday > 0).length
        : '?'
      : safeTeam.length;
  const stuckCount = books?.stuck ? books.stuck.length : '?';
  const projectsCount = books?.projects ? books.projects.length : '';
  const servicesCount = books?.services
    ? books.services.work.length +
      books.services.send.length +
      books.services.client.length +
      books.services.reply.length +
      books.services.none.length
    : '';

  return (
    <>
      <Hero
        team={safeTeam}
        teamLoaded={teamLoaded}
        books={books}
        data={data}
        status={status}
        settings={settings}
        now={now}
        today={today}
        todayStart={todayStart}
        tomorrowStart={tomorrowStart}
        axis={sharedAxis}
        isOff={isOff}
        isPhone={isPhone}
      />

      <Unexplained />
      <Ready />
      <Coming />

      <div className="sgm nar" role="group" aria-label="Show">
        <button
          type="button"
          data-low="people"
          aria-pressed={lowTab === 'people'}
          onClick={() => setLowTab('people')}
        >
          People <em>{catchingUpCount}</em>
        </button>
        <button
          type="button"
          data-low="stuck"
          aria-pressed={lowTab === 'stuck'}
          onClick={() => setLowTab('stuck')}
        >
          Stuck <em>{stuckCount}</em>
        </button>
        <button
          type="button"
          data-low="proj"
          aria-pressed={lowTab === 'proj'}
          onClick={() => setLowTab('proj')}
        >
          Projects{projectsCount === '' ? '' : <> <em>{projectsCount}</em></>}
        </button>
        <button
          type="button"
          data-low="svc"
          aria-pressed={lowTab === 'svc'}
          onClick={() => setLowTab('svc')}
        >
          Services{servicesCount === '' ? '' : <> <em>{servicesCount}</em></>}
        </button>
      </div>

      <People
        team={safeTeam}
        teamLoaded={teamLoaded}
        books={books}
        settings={settings}
        now={now}
        today={today}
        todayStart={todayStart}
        tomorrowStart={tomorrowStart}
        axis={sharedAxis}
        isOff={isOff}
        listStatusColors={listStatusColors}
        serviceKeys={serviceKeys}
        hidden={lowTab !== 'people'}
      />

      <section className={`lo${lowTab === 'people' ? ' off' : ''}`} id="lo">
        <Stuck active={lowTab === 'stuck'} />
        <Projects active={lowTab === 'proj'} />
        <Services active={lowTab === 'svc'} />
      </section>

      <ListPanel panel={panel} team={safeTeam} teamLoaded={teamLoaded} books={books} />
    </>
  );
}
