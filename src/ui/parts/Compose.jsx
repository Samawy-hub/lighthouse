/** Writing a message: the box in a person's panel, and the Message buttons of the screens. */

import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { api } from '../../data/api.js';
import { clock } from '../../data/clock.js';
import { readStore } from '../../data/sources.js';
import { messageFor } from '../../rules/messages.js';
import { cairoDay } from '../../rules/time.js';
import { closePanel, navigate, openPerson } from '../route.js';
import { dropDraft, readDraft, saveDraft } from '../person/draft.js';
import { SendIcon, TickIcon } from './Icons.jsx';
import Panel from './Panel.jsx';
import Photo from './Photo.jsx';
import { formatClock, formatHM } from './format.js';
import { langOf } from './helpers.js';
import { behindText, isTextKnown, lastMessage, messageAction, queueFrom, suggestText, useWriting } from './writing.js';

const MAX_TEXT = 2000; // the server refuses more

let opened = null;

/** Opens a person's panel at the message box. `item` is the stuck book to write about, `day` the unexplained day. */
export function openCompose(person, { item = null, day = null, focus = true } = {}) {
  opened = { person, item, day, focus };
  openPerson(person);
}

export const offProps = (off) => (off ? { 'aria-disabled': 'true', title: off } : {});

const lastWords = (last, done) =>
  `${last.state !== 'sent' ? 'Not sure' : last.trial ? 'Sent to you only' : done} ${formatClock(last.at)}`;

export default function Compose({ person }) {
  const { now, settings, off, outbox } = useWriting();
  const [{ item, day, focus }] = useState(() =>
    opened?.person === person.id ? opened : { item: null, day: null, focus: false },
  );
  const book = item?.task.id ?? null;
  const about = book ?? day;
  const draftKey = about ? `${person.id}|${about}` : person.id;
  const [draft, setDraft] = useState(() => readDraft(draftKey));
  const boxRef = useRef(null);

  // The panel opens after this, and a dialog gives the focus to what asks for it.
  useLayoutEffect(() => {
    if (focus) boxRef.current.setAttribute('autofocus', '');
  }, [focus]);

  useEffect(
    () => () => {
      opened = null;
    },
    [],
  );

  const suggested = useMemo(
    () =>
      day
        ? messageFor('unexplained', settings?.people?.[person.id], { day }, now, settings)
        : suggestText(person, item, settings, now),
    [person, item, day, settings, now],
  );
  const last = lastMessage(outbox, { person: person.id, book }, now);
  const isTyped = Boolean(draft);
  const text = draft ?? suggested.text;
  const focusBox = () => boxRef.current?.focus({ preventScroll: true });

  const send = (event) => {
    if (off) return;
    const words = text.trim();
    if (!words || (!isTyped && !suggested.complete)) {
      focusBox();
      return;
    }
    const after = isTyped ? { draft: draftKey } : { seen: suggested.seen };
    closePanel();
    queueFrom(event, [messageAction(person, words, { book, ...(day ? { day } : {}), ...after })]);
  };

  return (
    <section className="msg">
      <div className="rw2" style={{ alignItems: 'center', marginBottom: 8 }}>
        <h3 style={{ marginBottom: 0 }}>
          <label htmlFor="nt">Message to {person.name}</label>
        </h3>
        {last?.at ? <span className="sm mut">{lastWords(last, book ? 'Asked' : 'Sent')}</span> : null}
        {isTyped ? (
          <button
            type="button"
            className="lk sm"
            data-discard="1"
            onClick={() => {
              dropDraft(draftKey);
              setDraft(null);
              focusBox();
            }}
          >
            Discard
          </button>
        ) : null}
      </div>
      <textarea
        ref={boxRef}
        id="nt"
        rows={3}
        dir="auto"
        maxLength={MAX_TEXT}
        value={text}
        onChange={(event) => {
          setDraft(event.target.value);
          saveDraft(draftKey, event.target.value);
        }}
      />
      {!isTyped && !suggested.complete ? (
        <p className="hint" style={{ marginBottom: 8 }}>
          Add their Arabic name and form in Settings to fill this in.
        </p>
      ) : null}
      <div className="rw2 to">
        <Photo person={person} size={30} />
        <div>
          <b>{person.name}</b>
          <span className="hint">{off ?? 'Goes to your private ClickUp chat'}</span>
        </div>
        <button type="button" className="bt go" data-send={person.id} data-own="1" {...offProps(off)} onClick={send}>
          <SendIcon />
          Send
        </button>
      </div>
    </section>
  );
}

/** A person's button: Message, then Sending, then Sent with a way to write again. */
export function MessageButton({ person }) {
  const { now, settings, status, off, outbox } = useWriting();
  const last = lastMessage(outbox, { person: person.id }, now);

  if (last?.state === 'waiting') return <span className="bt wt">Sending…</span>;
  if (last) {
    const words = lastWords(last, 'Sent');
    return (
      <button
        type="button"
        className="bt sd"
        data-wr={person.id}
        aria-label={`${words}. Message ${person.first} again`}
        onClick={() => openCompose(person.id)}
      >
        <small>
          {last.state === 'sent' ? <TickIcon /> : null}
          {words}
        </small>
        Message again
      </button>
    );
  }

  const press = (event) => {
    if (off) return;
    const { text, complete, seen } = suggestText(person, null, settings, now);
    if (complete && isTextKnown(person, status)) queueFrom(event, [messageAction(person, text, { seen })]);
    else openCompose(person.id);
  };

  return (
    <button
      type="button"
      className="bt ms"
      data-send={person.id}
      aria-label={`Message ${person.first}`}
      {...offProps(off)}
      onClick={press}
    >
      <SendIcon />
      Message
    </button>
  );
}

/** Stops one rule for a person today, or without `rule` all of them. What it stood on goes away with the next store answer. */
export function SkipButton({ person, rule = null, className = 'bt', label, onDone, children }) {
  const { off } = useWriting();
  const [state, setState] = useState(null);

  const skip = async () => {
    if (off || state === 'sending') return;
    setState('sending');
    try {
      await api.send('rules/skip', { user: person.id, day: cairoDay(clock.now()), ...(rule ? { rule } : {}) });
    } catch {
      setState('failed');
      return;
    }
    onDone?.();
    readStore();
  };

  return (
    <>
      {state === 'failed' ? (
        <span className="sm bad" role="alert">
          Not skipped. Try again.
        </span>
      ) : null}
      <button type="button" className={className} aria-label={label} {...offProps(off)} onClick={skip}>
        {children}
      </button>
    </>
  );
}

/** The button of a stuck book. With two people on the book it first asks who. */
export function AskButton({ item, people }) {
  const { now, settings, off, outbox } = useWriting();
  const [isAsking, setIsAsking] = useState(false);
  const slotRef = useRef(null);
  const wasAsking = useRef(false);
  const book = item.task.id;
  const last = lastMessage(outbox, { book }, now);

  useEffect(() => {
    // The pressed button is gone, so the focus goes to what took its place.
    if (isAsking !== wasAsking.current) slotRef.current?.querySelector('button')?.focus({ preventScroll: true });
    wasAsking.current = isAsking;
  }, [isAsking]);

  const ask = (event, person) => {
    setIsAsking(false);
    const { text, complete } = suggestText(person, item, settings, now);
    const isAgain = lastMessage(outbox, { person: person.id, book }, now) !== null;
    if (complete && !isAgain) queueFrom(event, [messageAction(person, text, { book })]);
    else openCompose(person.id, { item });
  };

  const press = (event) => {
    if (off && !last) return;
    if (people.length > 1) setIsAsking(true);
    else ask(event, people[0]);
  };

  let content;
  if (last?.state === 'waiting') {
    content = <span className="bt wt">Sending…</span>;
  } else if (isAsking) {
    content = (
      <span className="ask" role="group" aria-label="Who gets the message?">
        <span className="sm mut" aria-hidden="true">
          Who?
        </span>
        {people.map((person) => (
          <button
            key={person.id}
            type="button"
            className="bt"
            data-ask={person.id}
            {...offProps(off)}
            onClick={(event) => {
              if (!off) ask(event, person);
            }}
          >
            <Photo person={person} size={22} />
            {person.name}
          </button>
        ))}
        <button type="button" className="lk" onClick={() => setIsAsking(false)}>
          Cancel
        </button>
      </span>
    );
  } else {
    const who = people.map((person) => person.first).join(' or ');
    const words = last ? lastWords(last, 'Asked') : 'Message';
    content = (
      <button
        type="button"
        className={last ? 'bt as' : 'bt ms'}
        aria-label={last ? `${words}. Message ${who} again about ${item.task.name}` : `Message ${who} about ${item.task.name}`}
        {...(last ? {} : offProps(off))}
        onClick={press}
      >
        {last ? last.state === 'sent' && <TickIcon /> : <SendIcon />}
        {words}
      </button>
    );
  }

  return (
    <span data-mk={book} ref={slotRef}>
      {content}
    </span>
  );
}

/** One press for everybody who is behind. Only this one has a preview: who, and the text each one gets. */
export function BulkMessage({ people }) {
  const { now, settings, off, outbox } = useWriting();
  const [isOpen, setIsOpen] = useState(false);
  // What a rule sent on its first day went to the lead, not to them.
  const left = people.filter((person) => {
    const last = lastMessage(outbox, { person: person.id }, now);
    return !last || last.trial;
  });
  const drafts = left.map((person) => ({ person, ...behindText(person, settings, now) }));
  const ready = drafts.filter((one) => one.complete);
  const close = () => setIsOpen(false);

  const send = (event) => {
    if (off || !ready.length) return;
    const group = crypto.randomUUID();
    close();
    queueFrom(event, ready.map(({ person, text }) => messageAction(person, text, { group })));
  };

  return (
    <>
      <span id="bulk">
        {left.length ? (
          <button
            type="button"
            className="bt go"
            data-bulk="1"
            {...offProps(off)}
            onClick={() => {
              if (!off) setIsOpen(true);
            }}
          >
            <SendIcon />
            Message {left.length} behind
          </button>
        ) : null}
      </span>
      <Panel open={isOpen} onClose={close} labelledBy="tph">
        <h2 id="tph">Message {left.length === 1 ? '1 person' : `${left.length} people`} behind</h2>
        <p className="mut">Each text goes to that person&apos;s private ClickUp chat. Nobody sees who else got one.</p>
        <ul className="bk2">
          {drafts.map(({ person, text, complete }) => (
            <li key={person.id}>
              <Photo person={person} size={32} />
              <div>
                <b>{person.name}</b> <span className="sm mut">{formatHM(person.week.behind)} behind</span>
                {complete ? (
                  <p dir="auto" lang={langOf(text)}>{text}</p>
                ) : (
                  <div className="sm warn">
                    Not included: no Arabic name and form in Settings yet.{' '}
                    <button
                      type="button"
                      className="lk"
                      onClick={() => {
                        close();
                        openCompose(person.id);
                      }}
                    >
                      Write to {person.first}
                    </button>
                  </div>
                )}
              </div>
            </li>
          ))}
        </ul>
        {off ? <p className="warn sm">{off}</p> : null}
        <div className="ln">
          <button
            type="button"
            className="lk"
            data-view="settings"
            data-at="b-msg"
            style={{ marginInlineEnd: 'auto' }}
            onClick={() => {
              close();
              navigate('/settings#b-msg');
            }}
          >
            Change this text
          </button>
          <button type="button" className="bt" data-close="1" onClick={close}>
            Cancel
          </button>
          <button
            type="button"
            className="bt go"
            data-bulkgo="1"
            {...offProps(off ?? (ready.length ? null : 'No text is ready to send.'))}
            onClick={send}
          >
            <SendIcon />
            {ready.length > 1 ? `Send ${ready.length} messages` : 'Send message'}
          </button>
        </div>
      </Panel>
    </>
  );
}
