/** What every Message button shares: which text fits, whether writing is possible, and what has been sent. */

import { cairoDay } from '../../rules/time.js';
import { messageFor, seenVariant } from '../../rules/messages.js';
import { ruleSubject } from '../../rules/standing.js';
import { queue, useOutbox } from '../../data/outbox.js';
import { readEvery } from '../../data/sources.js';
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
  return { now, settings, status, off: offReason(status, signedOut), outbox: useOutbox() };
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

/** Whether all that picks the text for a person is known now. If not, the lead reads the text before it goes. */
export function isTextKnown(person, status) {
  return (
    person.state !== null &&
    person.week?.behind != null &&
    ['today', 'older', 'timers', 'leave'].every((name) => status?.[name]?.state === 'ok')
  );
}

/** Whether the read of the leave on the page began after this result came, so that it shows what became of it. */
export const isLeaveReadSince = (status, { cameAt }) => status?.leave?.from > cameAt;

/**
 * Why leave can't be written now, or null. `off` is why nothing can be sent.
 * What an earlier page wrote is not known here, so its saved list is not enough.
 */
export function leaveOffReason(off, status) {
  if (off || status?.leave?.from != null) return off;
  return status?.leave?.state === 'failed' ? NOT_LOADED.leave : 'Leave is still being read.';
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

// The standing rules

export const RULE_NAMES = {
  seen: 'Not started',
  unexplained: 'Unexplained day',
  behind: 'Behind',
  stuck: 'Stuck',
  reminder: 'Waiting for you',
};

/** Behind and Stuck need the page's books and hours, so by itself only an open page sends them. */
export const PAGE_RULES = ['behind', 'stuck'];

/** Why a rule's message does not go: `why` of the server's refusal, of mayWrite, or what became of it today. */
export const RULE_REASONS = {
  today: 'Already written to today.',
  week: 'Two messages this week. Better to talk in person.',
  form: 'Needs an Arabic name and form.',
  hours: 'Rules write between 10:00 and 15:00.',
  skipped: 'Skipped today.',
  day: 'This message is from another day.',
  hidden: 'This person is hidden in Settings.',
  off: 'This rule is switched off, or it is not its time.',
  missed: 'More than 45 minutes late, so it is skipped.',
  asked: 'This day was already asked about.',
  dismissed: 'This day was dismissed.',
  not_needed: 'Not needed any more: there are hours or leave now.',
  unknown: 'Not sure it was sent. It will not be sent again.',
  failed: 'It was not sent today.',
};

const HOURS = ['today', 'older', 'timers', 'leave'];
const RULE_SOURCES = {
  seen: ['today', 'timers', 'leave'],
  unexplained: HOURS,
  behind: HOURS,
  stuck: ['books', 'services', 'projects', 'leave'],
};
const NOT_LOADED = {
  store: "Settings didn't load.",
  members: "People didn't load.",
  today: "Today's hours didn't load.",
  older: "Earlier hours didn't load.",
  timers: "Running timers didn't load.",
  leave: "Leave didn't load.",
  books: "Books didn't load.",
  services: "Services didn't load.",
  projects: "Projects didn't load.",
};

const LATE_MS = 3 * 60_000;
const OLDER_MS = 5 * 60_000; // read once an hour, but hours may be added to an earlier day at any time
const sourcesOf = (rule) => ['store', 'members', ...RULE_SOURCES[rule]];

function isRecent(name, status, now) {
  const { state, at } = status?.[name] ?? {};
  const oldest = name === 'older' ? OLDER_MS : readEvery(name) + LATE_MS;
  return state === 'ok' && at !== null && at <= now && now - at <= oldest;
}

/** Whether all that a rule rests on is as new as the page keeps it, and the earlier hours newer. Nothing goes by itself without this. */
export const isRuleDataRecent = (rule, status, now) => sourcesOf(rule).every((name) => isRecent(name, status, now));

/** Whether a rule waits for a new read of the earlier hours. */
export const needsOlder = (rule, status, now) => sourcesOf(rule).includes('older') && !isRecent('older', status, now);

/** Null when all that a rule rests on was read today. Otherwise which part failed, or '' while it is still being read. */
export function ruleTrouble(rule, status, now) {
  const names = sourcesOf(rule);
  const failed = names.find((name) => status?.[name]?.state === 'failed');
  if (failed) return NOT_LOADED[failed];
  const isRead = (name) => status?.[name]?.state === 'ok' && cairoDay(status[name].at) === cairoDay(now);
  return names.every(isRead) ? null : '';
}

/** On a rule's first day the server sends to the lead, not to the member. */
export function isTrialDay(rule, store, now) {
  return Boolean(store?.trials?.some((row) => row.rule === rule && row.day === cairoDay(now)));
}

export function ruleAction(person, rule, text, { store, settings, now }, after = {}) {
  const day = cairoDay(now);
  const action = messageAction(person, text, { trial: isTrialDay(rule, store, now), ...after });
  return { ...action, body: { ...action.body, rule: { name: rule, day, subject: ruleSubject(rule, day, settings) } } };
}

/** This page's own message of the rule to the person today, on its way or answered, or null. */
export function lastRuleMessage(outbox, rule, user, now) {
  const isIt = ({ body }) => body.user === user && body.rule?.name === rule && body.rule.day === cairoDay(now);
  return outbox.waiting.find(isIt) ?? outbox.results.findLast(isIt) ?? null;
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

/** The last message to a person, or about a book: {state: 'waiting' | 'sent' | 'unknown', at?, trial?}, or null. Today's only. */
export function lastMessage(outbox, { person = null, book = null }, now) {
  const isIt = ({ kind, after }) =>
    kind === 'message' && (after?.book ?? null) === book && (person === null || after?.person === person);
  if (outbox.waiting.some(isIt)) return { state: 'waiting' };
  const last = outbox.results.findLast(
    (result) => isIt(result) && result.state !== 'failed' && cairoDay(result.at) === cairoDay(now),
  );
  return last ? { state: last.state, at: last.at, trial: Boolean(last.after?.trial) } : null;
}

/** What a result changes on the device. A draft typed after the press stays. */
export function settle({ state, body, after }) {
  if (after?.seen && state !== 'failed') saveSeen(after.person, after.seen);
  if (after?.draft && state === 'sent' && readDraft(after.draft)?.trim() === body.text) dropDraft(after.draft);
}
