import React, { useEffect, useMemo, useRef, useState } from 'react';
import { PhotoStack } from '../parts/Photo.jsx';
import { FindIcon } from '../parts/Icons.jsx';
import { formatDue } from '../parts/format.js';
import { STATE_LABELS, filterOf, matchesSearch } from './axis.js';
import Card from './Card.jsx';
import Feed from './Feed.jsx';

const FILTER_ORDER = ['working', 'break', 'finished', 'none', 'leave', 'off'];

function needRank(person, stuckTodayUserIds) {
  if (person.state === 'leave') return 4;
  if (person.state === 'none') return 0;
  if (person.week?.behind > 0) return 1;
  if (stuckTodayUserIds.has(person.id)) return 2;
  return 3;
}

export default function People({
  team,
  teamLoaded,
  books,
  settings,
  now,
  today,
  todayStart,
  tomorrowStart,
  axis,
  isOff,
  listStatusColors,
  serviceKeys,
  hidden,
}) {
  const [filter, setFilter] = useState('');
  const [query, setQuery] = useState('');
  const gridRef = useRef(null);
  const [feedSpan, setFeedSpan] = useState(1);

  const safeTeam = teamLoaded ? team : [];
  const hoursKnown = teamLoaded && safeTeam.every((p) => p.state !== null && p.timeline !== null);

  const stuckTodayUserIds = useMemo(() => {
    const ids = new Set();
    for (const item of books?.stuck || []) {
      if (item?.info?.stuckSince !== today) continue;
      for (const p of item.people || []) {
        if (p?.id) ids.add(p.id);
      }
    }
    return ids;
  }, [books, today]);

  const sortedTeam = useMemo(() => {
    return [...safeTeam].sort(
      (a, b) => needRank(a, stuckTodayUserIds) - needRank(b, stuckTodayUserIds),
    );
  }, [safeTeam, stuckTodayUserIds]);

  const catchingUp = useMemo(
    () => (isOff ? sortedTeam.filter((p) => (p.minutesToday || 0) > 0) : []),
    [isOff, sortedTeam],
  );

  const trimmedQuery = query.trim();
  const filtered = useMemo(() => {
    return sortedTeam.filter((person) => {
      if (filter && filterOf(person.state) !== filter) return false;
      if (!trimmedQuery) return true;
      const task = person.task;
      const isService = Boolean(task?.listKey && serviceKeys.has(task.listKey));
      const fields = [
        person.name,
        task?.name,
        ...(person.timeline || []).map((seg) => seg.task?.name),
        task?.action,
        task?.due ? formatDue(task.due, today, isService) : '',
        task?.priority,
        ...(task?.tags || []),
      ];
      return matchesSearch(trimmedQuery, fields);
    });
  }, [sortedTeam, filter, trimmedQuery, serviceKeys, today]);

  const showFeed = teamLoaded && !isOff && !filter && !trimmedQuery;
  const visibleCards = isOff ? catchingUp : filtered;

  useEffect(() => {
    const grid = gridRef.current;
    if (!grid || !showFeed) return undefined;

    const updateSpan = () => {
      // A feed wider than the grid adds columns of its own, so it is one column while they are counted.
      const feed = grid.lastElementChild;
      const { gridColumn } = feed.style;
      feed.style.gridColumn = 'auto';
      const cols = getComputedStyle(grid).gridTemplateColumns.split(' ').filter(Boolean).length || 1;
      feed.style.gridColumn = gridColumn;
      const sp = cols - (visibleCards.length % cols);
      setFeedSpan(sp);
    };

    updateSpan();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(updateSpan);
    ro.observe(grid);
    return () => ro.disconnect();
  }, [showFeed, visibleCards.length, hidden]);

  if (!teamLoaded) {
    return (
      <div className={`ppl${hidden ? ' off' : ''}`}>
        <div className="nil pn">
          <b>People didn&apos;t load.</b>
        </div>
      </div>
    );
  }

  const byState = (k) => safeTeam.filter((p) => filterOf(p.state) === k);
  const searchSummary = trimmedQuery
    ? `${filtered.length} ${filtered.length === 1 ? 'person' : 'people'}`
    : '';

  const wrapperClass = `ppl${isOff && catchingUp.length === 0 ? ' nar1' : ''}${hidden ? ' off' : ''}`;

  if (isOff) {
    return (
      <div className={wrapperClass}>
        {catchingUp.length > 0 ? (
          <>
            <div className="bar">
              <h2>Catching up today</h2>
            </div>
            <section className="cs" id="cs" ref={gridRef}>
              {catchingUp.map((person) => (
                <Card
                  key={person.id}
                  person={person}
                  now={now}
                  today={today}
                  todayStart={todayStart}
                  tomorrowStart={tomorrowStart}
                  axis={axis}
                  settings={settings}
                  listStatusColors={listStatusColors}
                  serviceKeys={serviceKeys}
                  isOff
                />
              ))}
              <Feed
                team={catchingUp}
                hoursKnown={hoursKnown}
                todayStart={todayStart}
                tomorrowStart={tomorrowStart}
              />
            </section>
          </>
        ) : !hoursKnown ? (
          <div className="nil pn">
            <b>Hours not known</b>
          </div>
        ) : (
          <div className="nil pn">
            <b>Nobody is working today</b>
            <p>Anyone who works on a day off shows up here.</p>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className={wrapperClass}>
      <div className="fl flq">
        <div className="fl fr1" role="group" aria-label="Filter by status">
          <button
            type="button"
            className="f"
            data-f=""
            aria-pressed={!filter}
            onClick={() => setFilter('')}
          >
            Everyone <em>{safeTeam.length}</em>
          </button>
          {FILTER_ORDER.filter((k) => byState(k).length > 0 || filter === k).map((k) => {
            const group = byState(k);
            return (
              <button
                key={k}
                type="button"
                className="f"
                data-f={k}
                aria-pressed={filter === k}
                onClick={() => setFilter(k)}
              >
                <PhotoStack people={group.slice(0, 5)} size={26} />
                {STATE_LABELS[k][0]} <em>{group.length}</em>
              </button>
            );
          })}
        </div>
        <div className="sr">
          <FindIcon />
          <input
            id="q"
            type="search"
            dir="auto"
            aria-label="Search people"
            placeholder="Person, book, tag"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
      </div>

      <p className="sm mut" id="qn" role="status">
        {searchSummary}
      </p>

      <section className="cs" id="cs" ref={gridRef}>
        {filtered.length > 0 ? (
          filtered.map((person) => (
            <Card
              key={person.id}
              person={person}
              now={now}
              today={today}
              todayStart={todayStart}
              tomorrowStart={tomorrowStart}
              axis={axis}
              settings={settings}
              listStatusColors={listStatusColors}
              serviceKeys={serviceKeys}
              isOff={false}
            />
          ))
        ) : (
          <div className="nil pn">
            <b>
              {trimmedQuery ? (
                <>
                  Nobody matches <bdi>{trimmedQuery}</bdi>
                </>
              ) : (
                `Nobody is ${(STATE_LABELS[filter]?.[0] || filter).toLowerCase()} right now`
              )}
            </b>
            {trimmedQuery ? (
              <p>Search looks at people, their books today, actions and tags.</p>
            ) : null}
            <button
              type="button"
              className="bt"
              data-clr="1"
              onClick={() => {
                setQuery('');
                setFilter('');
              }}
            >
              Show everyone
            </button>
          </div>
        )}

        {showFeed ? (
          <Feed
            team={sortedTeam}
            hoursKnown={hoursKnown}
            todayStart={todayStart}
            tomorrowStart={tomorrowStart}
            style={{ gridColumn: `span ${feedSpan}`, '--n': feedSpan }}
          />
        ) : null}
      </section>
    </div>
  );
}
