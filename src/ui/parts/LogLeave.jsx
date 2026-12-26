/** Logging leave for a person: which days, whether they get a text, and the type, which sends it. */

import React, { useState } from 'react';
import { createPortal } from 'react-dom';
import { isWorkDay } from '../../rules/hours.js';
import { messageFor } from '../../rules/messages.js';
import { addDays, cairoDay, eachDay } from '../../rules/time.js';
import { offProps } from './Compose.jsx';
import Panel from './Panel.jsx';
import Photo from './Photo.jsx';
import { formatDateRange, formatDayShort } from './format.js';
import { langOf } from './helpers.js';
import { isLeaveReadSince, leaveOffReason, messageAction, queueFrom, useWriting } from './writing.js';

// As they are named in ClickUp. The server looks the name up in the list's own options.
const TYPES = ['Sick', 'Without Cause', 'Family Affairs', 'Other'];

// The server accepts no more than this.
const MAX_DAYS = 60;
const MAX_BACK = 60;
const MAX_AHEAD = 366;

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

/** A window that may open above the person's panel, and closes without closing it. */
export function LeaveWindow({ id, onClose, labelledBy, children }) {
  return createPortal(
    <div className="lgw" onCancel={(event) => event.stopPropagation()}>
      <Panel open onClose={onClose} id={id} labelledBy={labelledBy}>
        {children}
      </Panel>
    </div>,
    document.body,
  );
}

export function WindowPerson({ person, children }) {
  return (
    <div className="rw2 to">
      <Photo person={person} size={32} />
      <div>
        <b>{person.name}</b>
        <span className="hint">{children}</span>
      </div>
    </div>
  );
}

/** Stands where the buttons were. `link` is the leave in ClickUp, when the server knows it. */
export function LeaveState({ words, link = null }) {
  return (
    <>
      <span className="bt wt">{words}</span>
      {link ? (
        <a className="lk" href={link} target="_blank" rel="noopener noreferrer">
          Open the leave
        </a>
      ) : null}
    </>
  );
}

const isLogOf = (person, { kind, body }) => kind === 'leave_log' && body.user === person.id;

/** The last leave logged for any of these days that the leave on the page can't show yet, or null. */
function unreadLog(outbox, person, from, to, status) {
  const isIt = (item) => isLogOf(person, item) && item.body.from <= to && from <= item.body.to;
  const last = outbox.results.findLast((item) => isIt(item) && item.state !== 'failed');
  return outbox.waiting.find(isIt) ?? (last && !isLeaveReadSince(status, last) ? last : null);
}

/** {words, link?} instead of the button, or null. Leave for any days that is on its way takes its place, unless it is for one `day`. */
function logState(outbox, person, day, today, status) {
  if (day === null && outbox.waiting.some((item) => isLogOf(person, item))) return { words: 'Logging…' };
  const log = unreadLog(outbox, person, day ?? today, day ?? today, status);
  if (log === null) return null;
  if (log.state === 'sent') return { words: 'Logged' };
  return log.state === 'unknown' ? { words: 'Not sure', link: log.link } : { words: 'Logging…' };
}

/** Why these days can't be logged, or null. */
function problemWith(from, to, today, settings) {
  if (!DAY_RE.test(from) || !DAY_RE.test(to)) return 'Choose both dates.';
  if (to < from) return 'The last day is before the first.';
  if (from < addDays(today, -MAX_BACK)) return `Days more than ${MAX_BACK} days back are logged in ClickUp.`;
  if (to > addDays(today, MAX_AHEAD)) return 'Days more than a year ahead are logged in ClickUp.';
  if (to > addDays(from, MAX_DAYS - 1)) return `Leave can be ${MAX_DAYS} days at most.`;
  if (!eachDay(from, to).some((day) => isWorkDay(day, settings))) return 'There is no working day in these dates.';
  return null;
}

function LogWindow({ person, day, onClose }) {
  const { now, settings, status, off: allOff, outbox } = useWriting();
  const off = leaveOffReason(allOff, status);
  const today = cairoDay(now);
  const first = day ?? today;
  const [isOther, setIsOther] = useState(false);
  const [dates, setDates] = useState({ from: first, to: first });
  const [isTold, setIsTold] = useState(true);

  const { from, to } = isOther ? dates : { from: first, to: first };
  const unread = unreadLog(outbox, person, from, to, status);
  const problem =
    problemWith(from, to, today, settings) ??
    (unread && `${unread.state === 'unknown' ? 'Not sure if leave on these days was logged' : 'Leave on these days was just logged'}. Wait until leave is read again.`);
  const textFor = (type) =>
    messageFor(type === 'Sick' ? 'sickLogged' : 'leaveLogged', settings?.people?.[person.id], { from, to }, now, settings);
  const texts = problem ? null : { sick: textFor('Sick'), other: textFor('Other') };
  const canTell = texts === null || (texts.sick.complete && texts.other.complete);
  const willTell = isTold && canTell;

  const log = (event, type) => {
    if (off || problem) return;
    const pair = crypto.randomUUID();
    const next = willTell ? messageAction(person, textFor(type).text, { pair }) : undefined;
    onClose();
    queueFrom(event, [
      {
        kind: 'leave_log',
        route: 'leave/log',
        body: { user: person.id, type, from, to },
        label: person.name,
        after: { person: person.id, what: `${type}, ${formatDateRange(from, to)}`, pair, next, written: today },
      },
    ]);
  };

  const setDate = (key) => (event) => setDates({ ...dates, [key]: event.target.value });

  return (
    <LeaveWindow id="lgp" onClose={onClose} labelledBy="lgh">
      <h2 id="lgh">Log leave for {person.name}</h2>
      <WindowPerson person={person}>{problem ? 'Choose the days' : formatDateRange(from, to)}</WindowPerson>
      <div className="sgm" role="group" aria-label="Which days">
        <button type="button" aria-pressed={!isOther} onClick={() => setIsOther(false)}>
          {first === today ? 'Today' : formatDayShort(first)}
        </button>
        <button type="button" aria-pressed={isOther} onClick={() => setIsOther(true)}>
          Other dates
        </button>
      </div>
      {isOther ? (
        <div className="lgd">
          <label>
            From
            <input type="date" className="nm" value={dates.from} onChange={setDate('from')} />
          </label>
          <label>
            To
            <input type="date" className="nm" value={dates.to} onChange={setDate('to')} />
          </label>
        </div>
      ) : null}
      {problem ? <p className="warn sm">{problem}</p> : null}
      <div className="rw2 lgs">
        <div>
          <b id="lgt">Send a message after it is logged</b>
          <span className="hint" id="lgn">
            {canTell ? 'Goes to your private ClickUp chat.' : 'No message: add their Arabic name and form in Settings.'}
          </span>
        </div>
        <button
          type="button"
          className="sw"
          role="switch"
          aria-checked={willTell}
          aria-labelledby="lgt"
          aria-describedby="lgn"
          aria-disabled={canTell ? undefined : 'true'}
          onClick={() => {
            if (canTell) setIsTold(!isTold);
          }}
        />
      </div>
      {willTell && texts ? (
        <div className="lgm">
          <span className="hint">For Sick</span>
          <p dir="auto" lang={langOf(texts.sick.text)}>{texts.sick.text}</p>
          <span className="hint">For the other types</span>
          <p dir="auto" lang={langOf(texts.other.text)}>{texts.other.text}</p>
        </div>
      ) : null}
      {off ? <p className="warn sm">{off}</p> : null}
      <h3>Choose the type to log it</h3>
      <div className="lgy">
        {TYPES.map((type) => (
          <button
            key={type}
            type="button"
            className="bt ms"
            data-type={type}
            {...offProps(off ?? problem)}
            onClick={(event) => log(event, type)}
          >
            {type}
          </button>
        ))}
      </div>
      <button type="button" className="bt" data-close="1" onClick={onClose}>
        Close
      </button>
    </LeaveWindow>
  );
}

/** `day` is the one already chosen in the window, when it is not today. */
export default function LogLeave({ person, day = null }) {
  const { now, status, off: allOff, outbox } = useWriting();
  const off = leaveOffReason(allOff, status);
  const [isOpen, setIsOpen] = useState(false);
  const state = logState(outbox, person, day, cairoDay(now), status);

  return (
    <span data-lv={person.id}>
      {state ? (
        <LeaveState {...state} />
      ) : (
        <button
          type="button"
          className="bt"
          aria-label={`Log leave for ${person.name}${day ? `, ${formatDayShort(day)}` : ''}`}
          {...offProps(off)}
          onClick={() => {
            if (!off) setIsOpen(true);
          }}
        >
          Log leave
        </button>
      )}
      {isOpen ? <LogWindow person={person} day={day} onClose={() => setIsOpen(false)} /> : null}
    </span>
  );
}
