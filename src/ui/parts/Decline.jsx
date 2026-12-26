/** Answering a leave request, the text of a decline, and taking back leave that was logged here. */

import React, { useEffect, useRef, useState } from 'react';
import { messageFor } from '../../rules/messages.js';
import { dropDraft, readDraft, saveDraft } from '../person/draft.js';
import { offProps } from './Compose.jsx';
import { SendIcon, TickIcon } from './Icons.jsx';
import { LeaveState, LeaveWindow, WindowPerson } from './LogLeave.jsx';
import { formatDateRange, formatDays } from './format.js';
import { isLeaveReadSince, leaveOffReason, messageAction, queueFrom, useWriting } from './writing.js';

const MAX_TEXT = 2000; // the server refuses more

const WAITING = { approve: 'Approving…', decline: 'Declining…', cancel: 'Cancelling…' };
const DONE = { approve: 'Approved', decline: 'Declined', cancel: 'Cancelled' };

const whatOf = (leave, days) =>
  `${leave.type || 'Leave'}, ${formatDateRange(leave.from, leave.to)}, ${formatDays(days)}`;

/** `words` is what the press is called: approve, decline or cancel. */
function answerAction(person, leave, days, words, { pair = crypto.randomUUID(), next } = {}) {
  return {
    kind: 'leave_answer',
    route: 'leave/answer',
    body: { taskId: leave.id, answer: words === 'approve' ? 'approved' : 'rejected' },
    label: person.name,
    after: { person: person.id, request: leave.id, words, what: whatOf(leave, days), pair, next },
  };
}

/** {words, link?} instead of the buttons while the answer is on its way, and until the leave was read after it. Then null: the list decides. */
function answerState(outbox, leave, status) {
  const isIt = ({ kind, body }) => kind === 'leave_answer' && body.taskId === leave.id;
  const waiting = outbox.waiting.find(isIt);
  if (waiting) return { words: WAITING[waiting.after.words] };
  const last = outbox.results.findLast(isIt);
  if (!last || last.state === 'failed' || isLeaveReadSince(status, last)) return null;
  return last.state === 'sent' ? { words: DONE[last.after.words] } : { words: 'Not sure', link: last.link };
}

function DeclineWindow({ person, leave, days, onClose, onAnswer }) {
  const { now, settings, status, off: allOff } = useWriting();
  const off = leaveOffReason(allOff, status);
  const draftKey = `decline|${leave.id}`;
  const [draft, setDraft] = useState(() => readDraft(draftKey));
  const [reason, setReason] = useState('');
  const boxRef = useRef(null);

  const values = { from: leave.from, to: leave.to, reason };
  const suggested = messageFor('declined', settings?.people?.[person.id], values, now, settings);
  const isTyped = Boolean(draft);
  const text = draft ?? suggested.text;

  const queueDecline = (event, more) => {
    onClose();
    onAnswer?.();
    queueFrom(event, [answerAction(person, leave, days, 'decline', more)]);
  };

  const send = (event) => {
    if (off) return;
    const words = text.trim();
    if (!words || (!isTyped && !suggested.complete)) {
      boxRef.current.focus({ preventScroll: true });
      return;
    }
    const pair = crypto.randomUUID();
    const isOwn = isTyped || Boolean(reason.trim());
    if (isOwn) saveDraft(draftKey, words); // an undo or a failure must not lose the reason
    queueDecline(event, { pair, next: messageAction(person, words, { pair, ...(isOwn ? { draft: draftKey } : {}) }) });
  };

  const skip = (event) => {
    if (off) return;
    dropDraft(draftKey);
    queueDecline(event);
  };

  return (
    <LeaveWindow id="dcp" onClose={onClose} labelledBy="dch">
      <h2 id="dch">Decline {person.first}&apos;s request</h2>
      <WindowPerson person={person}>{whatOf(leave, days)}</WindowPerson>
      {isTyped ? null : (
        <label className="lgr">
          Reason, if you want to give one
          <input
            type="text"
            className="nm"
            dir="auto"
            maxLength={500}
            value={reason}
            onChange={(event) => setReason(event.target.value)}
          />
        </label>
      )}
      <div className="rw2">
        <label htmlFor="dct">Message to {person.name}</label>
        {isTyped ? (
          <button
            type="button"
            className="lk sm"
            onClick={() => {
              dropDraft(draftKey);
              setDraft(null);
              boxRef.current.focus({ preventScroll: true });
            }}
          >
            Discard
          </button>
        ) : null}
      </div>
      <textarea
        ref={boxRef}
        id="dct"
        rows={4}
        dir="auto"
        maxLength={MAX_TEXT}
        value={text}
        onChange={(event) => {
          setDraft(event.target.value);
          saveDraft(draftKey, event.target.value);
        }}
      />
      {!isTyped && !suggested.complete ? (
        <p className="hint">Add their Arabic name and form in Settings to fill this in.</p>
      ) : null}
      <p className={off ? 'warn sm' : 'hint'}>{off ?? 'It goes to your private ClickUp chat after the request is declined.'}</p>
      <div className="lgb">
        <button type="button" className="bt go" {...offProps(off)} onClick={send}>
          <SendIcon />
          Send and decline
        </button>
        <button type="button" className="bt" {...offProps(off)} onClick={skip}>
          Decline without a message
        </button>
        <button type="button" className="bt" data-close="1" onClick={onClose}>
          Close
        </button>
      </div>
    </LeaveWindow>
  );
}

/** Approve and Decline. `onAnswer` runs before the answer is queued. */
export function AnswerButtons({ person, leave, days, suggested = 'approve', onAnswer }) {
  const { status, off: allOff, outbox } = useWriting();
  const off = leaveOffReason(allOff, status);
  const [isDeclining, setIsDeclining] = useState(false);
  const state = answerState(outbox, leave, status);
  const className = (name) => `bt${suggested === name ? ' go' : ''}`;

  const approve = (event) => {
    if (off) return;
    onAnswer?.();
    queueFrom(event, [answerAction(person, leave, days, 'approve')]);
  };

  return (
    <span className="act" data-rq={leave.id}>
      {state ? (
        <LeaveState {...state} />
      ) : (
        <>
          <button
            type="button"
            className={className('approve')}
            aria-label={`Approve ${person.first}'s leave`}
            {...offProps(off)}
            onClick={approve}
          >
            <TickIcon />
            Approve
          </button>
          <button
            type="button"
            className={className('decline')}
            aria-label={`Decline ${person.first}'s leave`}
            onClick={() => setIsDeclining(true)}
          >
            Decline
          </button>
        </>
      )}
      {isDeclining && !state ? (
        <DeclineWindow
          person={person}
          leave={leave}
          days={days}
          onClose={() => setIsDeclining(false)}
          onAnswer={onAnswer}
        />
      ) : null}
    </span>
  );
}

/** For leave logged here only. Asks once. */
export function CancelLeave({ person, leave, days }) {
  const { status, off: allOff, outbox } = useWriting();
  const off = leaveOffReason(allOff, status);
  const [isAsking, setIsAsking] = useState(false);
  const slotRef = useRef(null);
  const wasAsking = useRef(false);
  const state = answerState(outbox, leave, status);

  useEffect(() => {
    // The pressed button is gone, so the focus goes to what took its place.
    if (isAsking !== wasAsking.current) slotRef.current.querySelector('button')?.focus({ preventScroll: true });
    wasAsking.current = isAsking;
  }, [isAsking]);

  const cancel = (event) => {
    if (off) return;
    setIsAsking(false);
    queueFrom(event, [answerAction(person, leave, days, 'cancel')]);
  };

  let content;
  if (state) {
    content = <LeaveState {...state} />;
  } else if (isAsking) {
    content = (
      <span className="act" role="group" aria-label="Cancel this leave?">
        <button type="button" className="bt go" {...offProps(off)} onClick={cancel}>
          Yes, cancel it
        </button>
        <button type="button" className="bt" onClick={() => setIsAsking(false)}>
          Keep it
        </button>
      </span>
    );
  } else {
    content = (
      <button
        type="button"
        className="lk"
        aria-label={`Cancel this leave, ${formatDateRange(leave.from, leave.to)}`}
        {...offProps(off)}
        onClick={() => {
          if (!off) setIsAsking(true);
        }}
      >
        Cancel this leave
      </button>
    );
  }

  return (
    <span data-rq={leave.id} ref={slotRef}>
      {content}
    </span>
  );
}
