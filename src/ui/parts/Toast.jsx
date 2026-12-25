/** What is being sent, with five seconds to undo it, and then what the server answered. */

import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { discard, hold, resume, sendNow, undo } from '../../data/outbox.js';
import { readStore } from '../../data/sources.js';
import { useModel } from '../useModel.js';
import Photo, { PhotoStack } from './Photo.jsx';
import { formatNames } from './format.js';
import { queueFrom, settle, takeKeyboardPress, useWriting } from './writing.js';

const SENT_MS = 2500;

/** Where toasts stand, one above the other. The one of Settings stands here too. */
export const toastPlace = document.createElement('div');
toastPlace.id = 'toasts';

const WORDS = {
  message: {
    doing: (names) => `Sending to ${names}…`,
    done: (names) => `Sent to ${names}`,
    failed: (names) => `Not sent to ${names}`,
    unknown: (names) => `Not sure it was sent to ${names}`,
    nothing: 'Nothing was sent.',
    link: 'Open the chat',
    text: (items) => (items.length > 1 ? 'Everyone gets their own text.' : items[0].body.text),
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
const reasonOf = (item) => REASONS[item.code] ?? "It didn't go through.";
const keyOf = (item) => item.after?.group ?? item.id;

/** The one thing to show: {mode, key, items, more}. What can still be undone comes first, then what went wrong. */
function pickView({ waiting, unsent, results }, closed) {
  const groups = new Map();
  for (const item of [...results.filter((result) => !closed.has(result.id)), ...waiting]) {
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
  const host = document.querySelector('dialog[open]') ?? document.body;
  if (toastPlace.parentElement === host) return;
  const focused = toastPlace.contains(document.activeElement) ? document.activeElement : null;
  host.append(toastPlace);
  focused?.focus({ preventScroll: true });
}

/** Back to the button the message came from, or the nearest thing that is still there. */
function focusSlot(items) {
  const { person, book, group } = items[0]?.after ?? {};
  const wanted = [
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

export default function Toast() {
  const { team } = useModel();
  const { off, outbox } = useWriting();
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
  const settled = useRef(0);
  const mustRead = useRef(false);

  const { mode, key, items, more } = pickView(outbox, closed);
  const words = WORDS[items[0]?.kind] ?? WORDS.message;
  const people = items.map(
    (item) => team?.find((person) => person.id === item.after?.person) ?? { id: item.id, name: item.label },
  );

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
    if (fresh.length) mustRead.current = true;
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
    const before = shown.current;
    shown.current = { key, items };
    isOver.current = false;
    isPlaced.current = false;
    if (mode === 'waiting' && takeKeyboardPress()) {
      isPlaced.current = true;
      undoRef.current?.focus({ preventScroll: true });
    } else if (hasFocus.current) {
      const isGoingOn = before.key === key && ['calling', 'wrong', 'unsent'].includes(mode);
      if (!isGoingOn) {
        hasFocus.current = false;
        focusSlot(before.items);
      } else if (!toastRef.current.contains(document.activeElement)) {
        toastRef.current.focus({ preventScroll: true });
      }
    }
    clock();
  }, [mode, key, items.length]);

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
    queueFrom(event, failed);
  };

  let content;
  if (mode === 'unsent') {
    content = (
      <div>
        <b>Not sent: the page was closed</b>
        <ul>
          {items.map((item, i) => (
            <li key={item.id}>
              <Photo person={people[i]} size={28} />
              <div>
                <b>{item.label}</b>
                <p dir="auto">{words.text([item])}</p>
                <button
                  type="button"
                  aria-label={`Send now to ${item.label}`}
                  aria-disabled={off ? 'true' : undefined}
                  title={off ?? undefined}
                  onClick={() => {
                    if (!off) sendNow(item.id);
                  }}
                >
                  Send now
                </button>
                <button type="button" aria-label={`Discard the message to ${item.label}`} onClick={() => discard(item.id)}>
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
    const canTry = failed.length > 0 && failed.every((item) => item.code !== 'key_refused');
    content = (
      <>
        <PhotoStack people={people.filter((_, i) => items[i].state !== 'sent').slice(0, 3)} size={32} />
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
              {reasons[0]} {failed.some((item) => item.after?.draft) ? 'Your text is kept.' : words.nothing}
            </p>
          ) : null}
          {failed.length && unknown.length ? <p>{words.unknown(namesOf(unknown))}.</p> : null}
          {unknown.map((item) => (
            <a key={item.id} href={item.link ?? 'https://app.clickup.com'} target="_blank" rel="noopener noreferrer">
              {item.link ? words.link : 'Open ClickUp'}
              {unknown.length > 1 ? `, ${item.label}` : ''}
            </a>
          ))}
          {sent.length ? <p>{words.done(namesOf(sent))}.</p> : null}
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
        <PhotoStack people={people.slice(0, 3)} size={32} />
        <div>
          <b>{mode === 'sent' ? words.done(namesOf(items)) : words.doing(namesOf(items))}</b>
          <span className="pzt"> Paused</span>
          <p dir="auto">{words.text(items)}</p>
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
      role={mode === 'wrong' ? 'alert' : 'status'}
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
