/** What is being sent, with five seconds to undo it, and then what the server answered. */

import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { clock as serverClock } from '../../data/clock.js';
import { discard, hold, queue, resume, sendNow, undo } from '../../data/outbox.js';
import { readLeave, readOlder, readStore, wake } from '../../data/sources.js';
import { booksModel } from '../../model/books.js';
import { preparedMessages, teamModel } from '../../model/team.js';
import { ruleDue } from '../../rules/standing.js';
import { cairoDay } from '../../rules/time.js';
import { useModel } from '../useModel.js';
import Photo, { PhotoStack } from './Photo.jsx';
import { formatDayShort, formatNames } from './format.js';
import { langOf } from './helpers.js';
import {
  isRuleDataRecent, lastRuleMessage, needsOlder, PAGE_RULES, queueFrom, RULE_REASONS, ruleAction, settle, takeKeyboardPress, useWriting,
} from './writing.js';

const SENT_MS = 2500;
const ASK_EVERY_MS = 5 * 60_000; // for new data, when a rule is due and its own is old
const HIDDEN_LOOK_MS = 60_000;
const OLD_MODEL_MS = 10_000; // the time on the page moves in such steps while someone works

/** Where toasts stand, one above the other. The one of Settings stands here too. */
export const toastPlace = document.createElement('div');
toastPlace.id = 'toasts';
// It is there before any toast is, so that a screen reader says each one that comes into it.
toastPlace.setAttribute('aria-live', 'polite');

/** The words of a leave action. `lines` is what it does, then the text that follows it. */
const leaveWords = ({ doing, done, notDone, unsure, now, title, late, hasText }) => ({
  doing: (names) => `${doing} for ${names}…`,
  done: (names) => `${done} for ${names}`,
  failed: (names) => `${notDone} for ${names}`,
  unknown: (names) => `Not sure the leave was ${unsure} for ${names}`,
  nothing: 'Nothing changed in ClickUp.',
  link: 'Open the leave',
  lines: ([{ after }]) => [after.what, after.next?.body.text ?? (hasText ? 'No message.' : null)].filter(Boolean),
  title,
  now,
  nowLabel: (name) => `${now} for ${name}`,
  discardLabel: (name) => `Discard this for ${name}`,
  reasons: { not_waiting: late, bad_request: "The server couldn't accept these days." },
});

const ANSWERED = 'This request was already answered in ClickUp.';

const ANSWER_WORDS = {
  approve: leaveWords({
    doing: 'Approving leave',
    done: 'Leave approved',
    notDone: 'Leave not approved',
    unsure: 'approved',
    now: 'Approve now',
    title: 'Approve leave',
    late: ANSWERED,
  }),
  decline: leaveWords({
    doing: 'Declining leave',
    done: 'Leave declined',
    notDone: 'Leave not declined',
    unsure: 'declined',
    now: 'Decline now',
    title: 'Decline leave',
    late: ANSWERED,
    hasText: true,
  }),
  cancel: leaveWords({
    doing: 'Cancelling leave',
    done: 'Leave cancelled',
    notDone: 'Leave not cancelled',
    unsure: 'cancelled',
    now: 'Cancel now',
    title: 'Cancel leave',
    late: 'This leave was already changed in ClickUp.',
  }),
};

/** A rule's message on its first day: the server sends it to the lead, not to the member. */
const TRIAL_WORDS = {
  doing: () => 'Sending to you only, first day…',
  done: () => 'Sent to you only, first day',
  failed: (names) => `Not sent to you, about ${names}`,
  unknown: (names) => `Not sure it was sent to you, about ${names}`,
  nothing: 'Nothing was sent.',
  link: 'Open the chat',
  lines: (items) => [`Meant for ${namesOf(items)}`, ...(items.length > 1 ? [] : [items[0].body.text])],
  now: 'Send now',
  nowLabel: (name) => `Send now to you only, about ${name}`,
  discardLabel: (name) => `Discard the message about ${name}`,
};

const WORDS = {
  leave_log: leaveWords({
    doing: 'Logging leave',
    done: 'Leave logged',
    notDone: 'Leave not logged',
    unsure: 'logged',
    now: 'Log now',
    title: 'Log leave',
    hasText: true,
  }),
  message: {
    doing: (names) => `Sending to ${names}…`,
    done: (names) => `Sent to ${names}`,
    failed: (names) => `Not sent to ${names}`,
    unknown: (names) => `Not sure it was sent to ${names}`,
    nothing: 'Nothing was sent.',
    link: 'Open the chat',
    lines: (items) => [items.length > 1 ? 'Everyone gets their own text.' : items[0].body.text],
    now: 'Send now',
    nowLabel: (name) => `Send now to ${name}`,
    discardLabel: (name) => `Discard the message to ${name}`,
  },
};

const REASONS = {
  not_monitored: "Lighthouse isn't watching this person in ClickUp.",
  refused: 'ClickUp refused it.',
  key_refused: 'ClickUp refused the key.',
  clickup_down: "ClickUp isn't answering.",
  slow_down: 'ClickUp asked us to slow down.',
  signed_out: 'Your session ended.',
  bad_request: "The server couldn't accept this text.",
};

const namesOf = (items) => formatNames(items.map((item) => item.label));
const isLeave = (item) => item.kind === 'leave_answer' || item.kind === 'leave_log';
const wordsOf = (item) => {
  if (item.after?.trial) return TRIAL_WORDS;
  return (item.kind === 'leave_answer' ? ANSWER_WORDS[item.after?.words] : WORDS[item.kind]) ?? WORDS.message;
};
// `group` is one press for several people, `pair` a leave action and the message that follows it.
const keyOf = (item) => item.after?.group ?? item.after?.pair ?? item.id;
const hasDraft = (item) => Boolean(item.after?.draft || item.after?.next?.after?.draft);

function reasonOf(item) {
  if (RULE_REASONS[item.why]) return RULE_REASONS[item.why];
  if (item.code === 'already_logged') {
    const days = item.days?.length ? formatNames(item.days.map(formatDayShort)) : 'these days';
    return `There is already leave or a request on ${days}.`;
  }
  return wordsOf(item).reasons?.[item.code] ?? REASONS[item.code] ?? "It didn't go through.";
}

// Trying these again gives the same answer.
const FINAL_CODES = ['key_refused', 'not_waiting', 'already_logged'];

/** The day the message after `Log leave` was written, when that day is over: it may say "today". */
function oldMessageDay({ kind, after }, now) {
  return kind === 'leave_log' && after.next && after.written < cairoDay(now) ? after.written : null;
}

/** The day of a rule's message, when that day is over: the server refuses it then. */
function oldRuleDay({ body }, now) {
  return body.rule && body.rule.day < cairoDay(now) ? body.rule.day : null;
}

/** Whether ClickUp's leave is not what the page shows. */
const isLeaveChanged = (item) =>
  isLeave(item) && (item.state !== 'failed' || ['not_waiting', 'already_logged'].includes(item.code));

/** A rule's message that went by itself from another device first. Nobody has to know. */
const isSentElsewhere = (item) => Boolean(item.after?.auto) && item.why === 'today';

/** The one thing to show: {mode, key, items, more}. What can still be undone comes first, then what went wrong. */
function pickView({ waiting, unsent, results }, closed) {
  const groups = new Map();
  for (const item of [...results.filter((one) => !closed.has(one.id) && !isSentElsewhere(one)), ...waiting]) {
    groups.set(keyOf(item), [...(groups.get(keyOf(item)) ?? []), item]);
  }
  const all = [...groups].map(([key, items]) => ({ key, items, has: (state) => items.some((item) => item.state === state) }));
  const undoable = all.filter((group) => group.has('waiting'));
  if (undoable.length) {
    const { key, items } = undoable.at(-1);
    const more = waiting.filter((item) => item.state === 'waiting' && keyOf(item) !== key).length;
    return { mode: 'waiting', key, items, more };
  }
  const calling = all.findLast((group) => group.has('calling'));
  if (calling) return { mode: 'calling', ...calling };
  const wrong = all.find((group) => group.has('failed') || group.has('unknown'));
  if (wrong) return { mode: 'wrong', ...wrong };
  if (all.length) return { mode: 'sent', ...all.at(-1) };
  if (unsent.length) return { mode: 'unsent', key: 'unsent', items: unsent };
  return { mode: null, key: null, items: [] };
}

/** The toasts sit in the open window, because the page behind a window can't be pressed. */
function seat() {
  const host = [...document.querySelectorAll('dialog[open]')].at(-1) ?? document.body; // the last one is on top
  if (toastPlace.parentElement === host) return;
  const focused = toastPlace.contains(document.activeElement) ? document.activeElement : null;
  host.append(toastPlace);
  focused?.focus({ preventScroll: true });
}

/** Back to the button the message came from, or the nearest thing that is still there. */
function focusSlot(items) {
  const { person, book, group, pair, request } = items[0]?.after ?? {};
  const rule = items[0]?.body?.rule?.name;
  const wanted = [
    rule && `[data-rm="${CSS.escape(`${rule}|${person}`)}"] button`,
    request && `[data-rq="${CSS.escape(request)}"] button`,
    pair && `[data-lv="${CSS.escape(person)}"] button`,
    pair && '#ux button',
    pair && '#req .act button',
    pair && '#reqh',
    group && '#bulk button',
    book && `[data-mk="${CSS.escape(book)}"] button`,
    person && `[data-ms="${CSS.escape(person)}"] button`,
    person && `[data-open="${CSS.escape(person)}"]`,
    'dialog[open] [data-close]',
    '#app',
  ];
  for (const query of wanted.filter(Boolean)) {
    for (const element of document.querySelectorAll(query)) {
      element.focus({ preventScroll: true });
      if (document.activeElement === element) return;
    }
  }
}

/**
 * Behind and Stuck by themselves: any open screen sends them at their time, each once. What the server answers is final.
 * Never from old data, because the server does not check them again: a hidden tab first reads anew, and any tab the earlier hours.
 */
function useRulesByThemselves() {
  const { now, data, status, settings, team, books } = useModel();
  const { off, outbox } = useWriting();
  const askedAt = useRef(0); // by the device's clock
  const [looks, setLooks] = useState(0);

  // The time of the page stands still in a hidden tab, and a rule must not miss its own there.
  useEffect(() => {
    const look = () => {
      if (document.visibilityState === 'hidden') setLooks((count) => count + 1);
    };
    const timer = setInterval(look, HIDDEN_LOOK_MS);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    const at = serverClock.now(); // `now` can be from before the device slept
    const trialDay = (rule) => data?.store?.trials?.find((row) => row.rule === rule)?.day;
    const due = PAGE_RULES.filter(
      (rule) => settings.rules[rule].mode === 'auto' && ruleDue(rule, at, settings, trialDay(rule)) === 'due',
    );
    const ready = due.filter((rule) => isRuleDataRecent(rule, status, at));
    // Also when nobody is prepared: someone may be behind or stuck only since the last reading.
    if (ready.length < due.length && Math.abs(Date.now() - askedAt.current) >= ASK_EVERY_MS) {
      const isWoken = wake(); // first, because a hidden tab can't ask for the hours before
      const isAsked = due.some((rule) => needsOlder(rule, status, at)) && readOlder();
      if (isWoken || isAsked) askedAt.current = Date.now();
    }
    if (off || ready.length === 0) return;
    // The same entries say something else later on: a timer that runs counts up to now.
    const isOld = Math.abs(at - now) > OLD_MODEL_MS;
    const people = isOld ? teamModel(data, settings, at) : team;
    const items = isOld ? booksModel(data, settings, at) : books;
    for (const { rule, user, text, why } of preparedMessages(people, items, data, settings, at)) {
      if (rule === 'stuck' && items?.stuckGaps) continue; // a book that is missing now could not be named today any more
      if (!ready.includes(rule) || user === null || why || lastRuleMessage(outbox, rule, user, at)) continue;
      // Left unsent today: the toast asks the lead about it.
      if (outbox.unsent.some(({ body }) => body.user === user && body.rule?.name === rule && body.rule.day === cairoDay(at))) continue;
      const person = people.find((one) => one.id === user);
      const group = `${rule}-${cairoDay(at)}`;
      sendNow(queue(ruleAction(person, rule, text, { store: data.store, settings, now: at }, { group, auto: true })));
    }
  }, [now, looks, data, status, settings, team, books, off, outbox]);
}

export default function Toast() {
  useRulesByThemselves();
  const { team } = useModel();
  const { now, off, outbox } = useWriting();
  const { waiting, results } = outbox;
  const [closed, setClosed] = useState(() => new Set());
  const [isPaused, setIsPaused] = useState(false);
  const toastRef = useRef(null);
  const undoRef = useRef(null);
  const shown = useRef({ key: null, items: [] });
  const pressedAt = useRef('');
  const isOver = useRef(false);
  const hasFocus = useRef(false);
  const isPlaced = useRef(false); // the page put the focus on Undo, so it doesn't stop the clock
  const givenBack = useRef(null); // {items, to}: where the focus went after the last toast
  const settled = useRef(0);
  const mustRead = useRef(false);

  const { mode, key, items, more } = pickView(outbox, closed);
  // The message that follows a leave action takes its place, and the leave is said under it.
  const main = items.filter((item) => item.kind === items.at(-1).kind);
  const before = items.filter((item) => item.kind !== items.at(-1).kind);
  const words = main.length ? wordsOf(main[0]) : WORDS.message;
  const personOf = (item) =>
    team?.find((person) => person.id === item.after?.person) ?? { id: item.id, name: item.label };

  /** Also puts away every "Sent" that had no turn: its button says it already. */
  const close = (gone) => {
    const done = [...gone, ...results.filter((result) => result.state === 'sent')];
    setClosed((before) => new Set([...before, ...done.map((item) => item.id)]));
  };

  const clock = () => {
    const isStopped = mode === 'waiting' && (isOver.current || (hasFocus.current && !isPlaced.current));
    if (isStopped) hold();
    else resume();
    setIsPaused(isStopped);
  };

  useEffect(() => {
    seat();
    const observer = new MutationObserver(seat);
    observer.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['open'] });
    // A toast that shows up under a resting pointer must not wait for ever, so only a real move counts.
    const remember = (event) => {
      pressedAt.current = `${event.clientX},${event.clientY}`;
    };
    document.addEventListener('click', remember, true);
    return () => {
      observer.disconnect();
      document.removeEventListener('click', remember, true);
      toastPlace.remove();
    };
  }, []);

  // Each result once: what it changes on the device, then the store is read again when nothing is on its way.
  useEffect(() => {
    const fresh = results.slice(settled.current);
    settled.current = results.length;
    fresh.forEach(settle);
    if (fresh.some(isLeaveChanged)) readLeave(); // the store too
    if (!fresh.every(isLeaveChanged)) mustRead.current = true;
    if (!mustRead.current || waiting.some((item) => item.state === 'calling')) return;
    mustRead.current = false;
    readStore();
  }, [results, waiting]);

  useEffect(() => {
    if (mode !== 'sent') return undefined;
    const timer = setTimeout(() => close(items), SENT_MS);
    return () => clearTimeout(timer);
  }, [mode, key]);

  // The focus and the clock follow what is shown.
  useEffect(() => {
    seat();
    const last = shown.current;
    shown.current = { key, items };
    isOver.current = false;
    isPlaced.current = false;
    if (mode === 'waiting' && takeKeyboardPress()) {
      isPlaced.current = true;
      undoRef.current?.focus({ preventScroll: true });
    } else if (hasFocus.current) {
      const isGoingOn = last.key === key && ['calling', 'wrong', 'unsent'].includes(mode);
      if (!isGoingOn) {
        hasFocus.current = false;
        focusSlot(last.items);
        givenBack.current = { items: last.items, to: document.activeElement };
      } else if (!toastRef.current.contains(document.activeElement)) {
        toastRef.current.focus({ preventScroll: true });
      }
    }
    clock();
  }, [mode, key, items.length]);

  // `Log leave` goes away once the leave is read, and the focus with it.
  useEffect(() => {
    const { items: from, to } = givenBack.current ?? {};
    if (!to || to.isConnected) return;
    givenBack.current = null;
    if (document.activeElement === document.body) focusSlot(from);
  }, [team]);

  if (mode === null) return createPortal(null, toastPlace);

  const onPointerMove = (event) => {
    if (event.pointerType !== 'mouse' || isOver.current) return;
    if (`${event.clientX},${event.clientY}` === pressedAt.current) return;
    isOver.current = true;
    clock();
  };
  const onPointerLeave = () => {
    isOver.current = false;
    clock();
  };
  const onFocus = () => {
    hasFocus.current = true;
    clock();
  };
  const onBlur = (event) => {
    if (document.activeElement === event.target) return; // another window took over, not another control
    if (event.currentTarget.contains(event.relatedTarget)) return;
    hasFocus.current = false;
    isPlaced.current = false;
    clock();
  };

  const failed = items.filter((item) => item.state === 'failed');
  const unknown = items.filter((item) => item.state === 'unknown');
  const sent = items.filter((item) => item.state === 'sent');

  const tryAgain = (event) => {
    if (off) return;
    close(items);
    const today = serverClock.now();
    queueFrom(
      event,
      failed.map((item) => (oldMessageDay(item, today) ? { ...item, after: { ...item.after, next: undefined } } : item)),
    );
  };

  let content;
  if (mode === 'unsent') {
    content = (
      <div>
        <b>{items.some(isLeave) ? 'Not done' : 'Not sent'}: the page was closed or asleep</b>
        <ul>
          {items.map((item) => (
            <li key={item.id}>
              <Photo person={personOf(item)} size={28} />
              <div>
                <b>{item.label}</b>
                {wordsOf(item)
                  .lines([item])
                  .slice(0, oldMessageDay(item, now) ? 1 : undefined)
                  .map((line, i) => (
                    <p key={line} dir="auto" lang={langOf(line)}>
                      {i === 0 && wordsOf(item).title ? `${wordsOf(item).title}: ` : ''}
                      {line}
                    </p>
                  ))}
                {oldMessageDay(item, now) ? (
                  <p>The message is from {formatDayShort(oldMessageDay(item, now))} and will not be sent.</p>
                ) : null}
                {oldRuleDay(item, now) ? (
                  <p>From {formatDayShort(oldRuleDay(item, now))}, so it can no longer be sent.</p>
                ) : (
                  <button
                    type="button"
                    aria-label={wordsOf(item).nowLabel(item.label)}
                    aria-disabled={off ? 'true' : undefined}
                    title={off ?? undefined}
                    onClick={() => {
                      if (!off) sendNow(item.id, { alone: oldMessageDay(item, serverClock.now()) !== null });
                    }}
                  >
                    {wordsOf(item).now}
                  </button>
                )}
                <button type="button" aria-label={wordsOf(item).discardLabel(item.label)} onClick={() => discard(item.id)}>
                  Discard
                </button>
              </div>
            </li>
          ))}
        </ul>
      </div>
    );
  } else if (mode === 'wrong') {
    const reasons = [...new Set(failed.map(reasonOf))];
    // A rule's message is offered again on Today, if it can still go.
    const canTry = failed.length > 0 && failed.every((item) => !item.body.rule && !FINAL_CODES.includes(item.code));
    content = (
      <>
        <PhotoStack people={[...failed, ...unknown].map(personOf).slice(0, 3)} size={32} />
        <div>
          <b>{failed.length ? words.failed(namesOf(failed)) : words.unknown(namesOf(unknown))}</b>
          {reasons.length > 1 ? (
            failed.map((item) => (
              <p key={item.id}>
                {item.label}: {reasonOf(item)}
              </p>
            ))
          ) : failed.length ? (
            <p>
              {reasons[0]} {failed.some(hasDraft) ? 'Your text is kept.' : words.nothing}
            </p>
          ) : null}
          {failed.length && unknown.length ? <p>{words.unknown(namesOf(unknown))}.</p> : null}
          {canTry && failed.some((item) => oldMessageDay(item, now)) ? (
            <p>The message is from {formatDayShort(oldMessageDay(failed[0], now))} and will not be sent.</p>
          ) : null}
          {unknown.some((item) => item.after?.next) ? <p>The message was not sent.</p> : null}
          {unknown.map((item) => (
            <a key={item.id} href={item.link ?? 'https://app.clickup.com'} target="_blank" rel="noopener noreferrer">
              {item.link ? words.link : 'Open ClickUp'}
              {unknown.length > 1 ? `, ${item.label}` : ''}
            </a>
          ))}
          {sent.length ? <p>{wordsOf(sent[0]).done(namesOf(sent))}.</p> : null}
        </div>
        {canTry ? (
          <button
            type="button"
            data-again="1"
            aria-disabled={off ? 'true' : undefined}
            title={off ?? undefined}
            onClick={tryAgain}
          >
            Try again
          </button>
        ) : null}
        <button type="button" data-hush="1" onClick={() => close(items)}>
          Close
        </button>
      </>
    );
  } else {
    content = (
      <>
        <PhotoStack people={main.map(personOf).slice(0, 3)} size={32} />
        <div>
          <b>{mode === 'sent' ? words.done(namesOf(main)) : words.doing(namesOf(main))}</b>
          <span className="pzt"> Paused</span>
          {words.lines(main).map((line) => (
            <p key={line} dir="auto" lang={langOf(line)}>
              {line}
            </p>
          ))}
          {before.length ? <p>{wordsOf(before[0]).done(namesOf(before))}.</p> : null}
          {items.some((item) => item.code === 'no_supervisor') ? <p>Its supervisor is empty in ClickUp.</p> : null}
          {more ? <p>{more} more {more === 1 ? 'is' : 'are'} waiting</p> : null}
        </div>
        {mode === 'waiting' ? (
          <button ref={undoRef} type="button" data-undo="1" onClick={() => items.forEach((item) => undo(item.id))}>
            Undo
          </button>
        ) : null}
      </>
    );
  }

  return createPortal(
    <div
      id="toast"
      ref={toastRef}
      className={isPaused ? 'pz' : undefined}
      role={mode === 'wrong' ? 'alert' : undefined}
      aria-atomic="true"
      tabIndex={-1}
      style={{ '--rg': 'transparent' }}
      onPointerMove={onPointerMove}
      onPointerLeave={onPointerLeave}
      onFocus={onFocus}
      onBlur={onBlur}
    >
      {content}
    </div>,
    toastPlace,
  );
}
