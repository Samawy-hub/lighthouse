/** The quiet line under the blue panel: past working days without hours and without leave. */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../../data/api.js';
import { readStore } from '../../data/sources.js';
import { minutesByDay } from '../../rules/hours.js';
import { unexplained } from '../../rules/leave.js';
import { cairoDay } from '../../rules/time.js';
import { useModel } from '../useModel.js';
import { offProps, openCompose } from '../parts/Compose.jsx';
import LogLeave, { LeaveWindow } from '../parts/LogLeave.jsx';
import { formatClock, formatDayShort } from '../parts/format.js';
import { useWriting } from '../parts/writing.js';

const MOST = 3;
const SAID_MS = 2500;

const keyOf = ({ user, day }) => `${user}|${day}`;

/** The unexplained days, or [] until everything that could explain one was read today. */
function findDays({ data, status, team, settings, now }) {
  const today = cairoDay(now);
  // Yesterday's copy on the device does not know yesterday's last hours.
  const isRead = ['today', 'older', 'timers', 'leave', 'home'].every(
    (name) => status?.[name]?.at != null && cairoDay(status[name].at) === today,
  );
  if (!isRead || !data?.store || !data.entries || !data.leaves || !Array.isArray(team)) return [];
  const users = team.map((person) => person.id);
  if (!users.every((user) => data.hoursFor?.includes(user) && Object.hasOwn(data.running ?? {}, user))) return [];

  const timers = users.map((user) => data.running[user]).filter(Boolean);
  const minutes = minutesByDay([...data.entries, ...timers], now);
  const done = Object.fromEntries(users.map((user) => [user, minutes[user] ?? {}]));
  return unexplained({ users, today, done, leaves: data.leaves, dismissed: data.store.dismissed }, settings);
}

/** What became of the question about this day: Sending…, or when it was asked. */
function askedText(outbox, { user, day }) {
  const isIt = ({ kind, after }) => kind === 'message' && after?.person === user && after.day === day;
  if (outbox.waiting.some(isIt)) return 'Sending…';
  const last = outbox.results.findLast((result) => isIt(result) && result.state !== 'failed');
  return last ? `${last.state === 'sent' ? 'Asked' : 'Not sure'} ${formatClock(last.at)}` : null;
}

function Days({ days, states, onDismiss, onAsk, byId }) {
  const { off, outbox } = useWriting();
  return (
    <ul>
      {days.map((one) => {
        const person = byId.get(one.user);
        const when = formatDayShort(one.day);
        const state = states[keyOf(one)];
        if (state === 'done') {
          return (
            <li key={keyOf(one)} data-ux={one.day}>
              <span role="status">
                {person.first}, {when}: dismissed
              </span>
            </li>
          );
        }
        const asked = askedText(outbox, one);
        return (
          <li key={keyOf(one)} data-ux={one.day}>
            <span>
              {person.first}, {when}: no hours, no leave
            </span>
            {state === 'failed' ? (
              <span className="sm bad" role="alert">
                Not dismissed. Try again.
              </span>
            ) : null}
            <span className="act">
              <LogLeave person={person} day={one.day} />
              {asked === 'Sending…' ? (
                <span className="bt wt">{asked}</span>
              ) : (
                <button
                  type="button"
                  className={asked ? 'bt as' : 'bt'}
                  aria-label={`${asked ? `${asked}. Ask` : 'Ask'} ${person.name} about ${when}${asked ? ' again' : ''}`}
                  onClick={() => onAsk(one)}
                >
                  {asked ?? 'Ask'}
                </button>
              )}
              <button
                type="button"
                className="bt"
                aria-label={`Dismiss ${person.name}, ${when}`}
                {...offProps(off)}
                onClick={() => {
                  if (!off && state !== 'sending') onDismiss(one);
                }}
              >
                Dismiss
              </button>
            </span>
          </li>
        );
      })}
    </ul>
  );
}

export default function Unexplained() {
  const { now, data, status, settings, team } = useModel();
  const [states, setStates] = useState({}); // key → sending, failed, done (being said) or over
  const [said, setSaid] = useState([]); // dismissed days that are still in the line
  const [isOpen, setIsOpen] = useState(false);
  const lineRef = useRef(null);
  const mustFocus = useRef(false);

  const found = useMemo(
    () => findDays({ data, status, team, settings, now }),
    [data, status, team, settings, now],
  );
  const left = found.filter((one) => !['done', 'over'].includes(states[keyOf(one)]));
  const byId = new Map((team ?? []).map((person) => [person.id, person]));
  const days = [...left, ...said.filter((one) => byId.has(one.user))].sort((a, b) => (a.day < b.day ? 1 : a.day > b.day ? -1 : 0));
  const more = days.length - MOST;

  // The pressed Dismiss is gone, so the focus goes to the next thing in the line.
  useEffect(() => {
    if (!mustFocus.current) return;
    mustFocus.current = false;
    if (document.activeElement !== document.body) return;
    const list = document.getElementById('uxp') ?? lineRef.current;
    (list?.querySelector('button') ?? document.getElementById('app'))?.focus({ preventScroll: true });
  });

  const mark = (one, state) => setStates((before) => ({ ...before, [keyOf(one)]: state }));

  const dismiss = async (one) => {
    mark(one, 'sending');
    try {
      await api.send('day/dismiss', { user: one.user, day: one.day });
    } catch {
      mark(one, 'failed');
      return;
    }
    mustFocus.current = true;
    mark(one, 'done');
    setSaid((before) => [...before, one]);
    readStore();
    setTimeout(() => {
      mark(one, 'over');
      setSaid((before) => before.filter((other) => other !== one));
    }, SAID_MS);
  };

  const ask = ({ user, day }) => {
    setIsOpen(false);
    openCompose(user, { day });
  };

  if (days.length === 0) return null;
  const shared = { states, byId, onDismiss: dismiss, onAsk: ask };

  return (
    <section className="pn" id="ux" aria-label="Unexplained days" ref={lineRef}>
      <Days days={days.slice(0, MOST)} {...shared} />
      {more > 0 ? (
        <button type="button" className="lk" onClick={() => setIsOpen(true)}>
          and {more} more
        </button>
      ) : null}
      {isOpen ? (
        <LeaveWindow id="uxp" onClose={() => setIsOpen(false)} labelledBy="uxh">
          <div className="rw2">
            <h2 id="uxh">No hours, no leave</h2>
            <button type="button" className="bt" data-close="1" onClick={() => setIsOpen(false)}>
              Close
            </button>
          </div>
          <Days days={days} {...shared} />
        </LeaveWindow>
      ) : null}
    </section>
  );
}
