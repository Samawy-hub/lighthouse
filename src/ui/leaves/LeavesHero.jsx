import React from 'react';
import { openPerson } from '../route.js';
import { Photo, PhotoStack } from '../parts/Photo.jsx';
import { ChevIcon } from '../parts/Icons.jsx';
import { formatDateRange, formatDayLong, formatDays, formatDayShort, formatFew } from '../parts/format.js';

const unique = (list) => [...new Set(list)];

function goTo(id) {
  const el = document.getElementById(id);
  if (!el) return;
  el.scrollIntoView({ block: 'start' });
  el.querySelector('h2')?.focus({ preventScroll: true });
}

function Counter({ count, label, sub, go }) {
  const body = (
    <>
      <b>{count ?? '?'}</b>{' '}
      <span>
        {label}
        {sub ? (
          <>
            {' '}
            <small>{sub}</small>
          </>
        ) : null}
      </span>
    </>
  );
  if (!count) return <div className="q">{body}</div>;
  return (
    <button type="button" data-go={go} onClick={() => goTo(go)}>
      {body}
      <ChevIcon />
    </button>
  );
}

function NextOff({ next, person }) {
  const due = next.dueBooks?.length ?? 0;
  return (
    <li>
      <Photo person={person} size={36} />
      <div>
        <button type="button" data-open={person.id} onClick={() => openPerson(person.id)}>
          {person.first}
        </button>
        <p>{formatDateRange(next.leave.from, next.leave.to)}</p>
        <p className={due ? 'wn' : undefined}>
          {due ? `${due} ${due === 1 ? 'book' : 'books'} due while away` : `In ${formatDays(next.inDays)}`}
        </p>
      </div>
    </li>
  );
}

export default function LeavesHero({ model, byId, today, isOff, isPhone, holidays, booksNote }) {
  const { offToday, nextOff, requests, dueWhileAway, balances } = model;
  const first = (user) => byId.get(user).first;
  const few = (users) => formatFew(unique(users).map(first), isPhone);
  const losing = balances.filter((b) => b.loses > 0);
  const holiday = holidays
    .filter((h) => h.day > today)
    .sort((a, b) => (a.day < b.day ? -1 : 1))[0];

  let headline = 'Nobody is off today';
  if (isOff) headline = 'Day off';
  else if (offToday.length > 0) headline = `${offToday.length} off today`;

  return (
    <section className="hero">
      <div className="a">
        <div>
          <p className="dim">{formatDayLong(today)}</p>
          <h2>{headline}</h2>
        </div>
        {offToday.length > 0 ? (
          <div style={{ '--rg': '#1b2f86' }}>
            <PhotoStack people={offToday.map((o) => byId.get(o.user))} size={36} own />
          </div>
        ) : null}
        <div className="dim">
          {offToday
            .filter((o) => o.back)
            .map((o) => (
              <div key={o.user}>
                <b style={{ color: '#fff' }}>{first(o.user)}</b> is back {formatDayShort(o.back)}
              </div>
            ))}
        </div>
      </div>

      <div className="nx">
        <div>
          <p>Next off</p>
          <ul>
            {nextOff.slice(0, isPhone ? 3 : 4).map((next) => (
              <NextOff key={`${next.leave.id}:${next.user}`} next={next} person={byId.get(next.user)} />
            ))}
          </ul>
          {nextOff.length === 0 ? (
            <h3 style={{ fontSize: 15.5, marginTop: 6 }}>Nobody has leave booked</h3>
          ) : null}
        </div>
        <p>{holiday ? `Next holiday: ${holiday.name}, ${formatDayShort(holiday.day)}` : 'No holidays added'}</p>
      </div>

      <div className="k" style={{ '--n': 3 }} role="group" aria-label="What needs you">
        <Counter
          count={requests.length}
          label={requests.length === 1 ? 'request waiting' : 'requests waiting'}
          sub={few(requests.map((r) => r.leave.user))}
          go="req"
        />
        <Counter
          count={dueWhileAway?.length ?? null}
          label={dueWhileAway?.length === 1 ? 'book due while away' : 'books due while away'}
          sub={dueWhileAway ? few(dueWhileAway.map((d) => d.leave.user)) : booksNote}
          go="due"
        />
        <Counter
          count={losing.length}
          label={
            <>
              <span className="wf">{losing.length === 1 ? 'person ' : 'people '}</span>
              {losing.length === 1 ? 'loses' : 'lose'} days on 31 Dec
            </>
          }
          sub={few(losing.map((b) => b.user))}
          go="bal"
        />
      </div>
    </section>
  );
}
