/** What every Message button shares: which text fits, whether writing is possible, and what has been sent. */

import { cairoDay } from '../../rules/time.js';
import { messageFor, seenVariant } from '../../rules/messages.js';
import { queue, useOutbox } from '../../data/outbox.js';
import { useModel } from '../useModel.js';
import { dropDraft, readDraft } from '../person/draft.js';
import { pickTrouble } from './Notes.jsx';

const SEEN_PREFIX = 'lh-seen-';

const OFF_REASONS = {
  signed_out: 'Sign in again to send messages.',
  key_refused: 'ClickUp refused the key, so nothing can be sent.',
  offline: "Lighthouse can't reach the server, so nothing can be sent.",
  clickup_down: "ClickUp isn't answering, so nothing can be sent.",
  not_set_up: "Lighthouse isn't set up yet, so nothing can be sent.",
  refused: "This account can't send messages.",
};

/** Why nothing can be sent now, or null. One part that didn't load does not stop writing. */
function offReason(status, signedOut) {
  const trouble = pickTrouble(status, signedOut);
  return trouble?.pageWide ? (OFF_REASONS[trouble.kind] ?? null) : null;
}

export function useWriting() {
  const { now, settings, status, signedOut } = useModel();
  return { now, settings, off: offReason(status, signedOut), outbox: useOutbox() };
}

// Which "not started" text the person got last, so the two take turns.

function readSeen(id) {
  try {
    return localStorage.getItem(SEEN_PREFIX + id);
  } catch {
    return null;
  }
}

function saveSeen(id, key) {
  try {
    localStorage.setItem(SEEN_PREFIX + id, key);
  } catch {
    // Without it the first text is used again.
  }
}

/** {text, complete, seen?}. `item` is the stuck book it is about. */
export function suggestText(person, item, settings, now) {
  const who = settings?.people?.[person.id];
  const fill = (key, values) => messageFor(key, who, values, now, settings);
  if (item) {
    const step = item.list?.kind === 'services' ? item.action : item.status;
    return fill('stuck', { book: item.task.name, why: item.info?.why, due: item.task.due, days: item.info?.days, step });
  }
  if (person.state === 'none' && person.red) {
    const seen = seenVariant(readSeen(person.id));
    return { ...fill(seen, {}), seen };
  }
  if (person.week?.behind > 0) return behindText(person, settings, now);
  return fill('check', {});
}

export function behindText(person, settings, now) {
  return messageFor('behind', settings?.people?.[person.id], { minutes: person.week.behind }, now, settings);
}

/** `after`: {book?, draft?, seen?, group?}. `draft` is where the typed text is kept, `group` joins one press for several. */
export function messageAction(person, text, after = {}) {
  return {
    kind: 'message',
    route: 'message',
    body: { user: person.id, text },
    label: person.name,
    after: { person: person.id, ...after },
  };
}

let isFromKeyboard = false;

/** Queues what a press asked for. After a press with the keyboard, the toast takes the focus. */
export function queueFrom(event, actions) {
  isFromKeyboard = event.detail === 0;
  actions.forEach(queue);
}

export function takeKeyboardPress() {
  const was = isFromKeyboard;
  isFromKeyboard = false;
  return was;
}

/** The last message to a person, or about a book: {state: 'waiting' | 'sent' | 'unknown', at?}, or null. Today's only. */
export function lastMessage(outbox, { person = null, book = null }, now) {
  const isIt = ({ kind, after }) =>
    kind === 'message' && (after?.book ?? null) === book && (person === null || after?.person === person);
  if (outbox.waiting.some(isIt)) return { state: 'waiting' };
  const last = outbox.results.findLast(
    (result) => isIt(result) && result.state !== 'failed' && cairoDay(result.at) === cairoDay(now),
  );
  return last ? { state: last.state, at: last.at } : null;
}

/** What a result changes on the device. A draft typed after the press stays. */
export function settle({ state, body, after }) {
  if (after?.seen && state !== 'failed') saveSeen(after.person, after.seen);
  if (after?.draft && state === 'sent' && readDraft(after.draft)?.trim() === body.text) dropDraft(after.draft);
}
