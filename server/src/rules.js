/**
 * The standing rules: messages nobody presses. One cannot be taken back, so whatever is missing, unclear or half read
 * means that nothing goes.
 */

import { toEntry, toLeave } from '../../src/data/normalize.js';
import { overlapping } from '../../src/rules/leave.js';
import { messageFor } from '../../src/rules/messages.js';
import { isOurTurn } from '../../src/rules/services.js';
import { mayWrite, messagesTo, nextTrialDay, ruleDue, ruleSubject, ruleWriteId } from '../../src/rules/standing.js';
import { addDays, cairoDay, dayStart, weekStart } from '../../src/rules/time.js';
import { clickup, ClickUpError } from './clickup.js';
import { listsOfKind, readConfig } from './config.js';
import { fail, json } from './guard.js';
import { parsed, settingsFor } from './read.js';
import {
  findPress, finishRule, moveTrial, pastTrials, readChecked, readRuleState, saveCheck, saveSkip, waitingActions,
} from './store.js';
import {
  codeOf, countRequest, isMessageText, isOneDay, isOneUser, isPageId, isRule, isShown, MAX_REQUESTS, PERSON_RULES, readAllTasks,
  readBody, readLeaves, readMembers, repeated, respond, sendMessage, settingsNow,
} from './writes.js';

const SERVER_RULES = ['seen', 'unexplained', 'reminder']; // the others need the books and hours the page holds
const MAX_PEOPLE = 8; // a run
const PERSON_REQUESTS = 6; // a timer, entries, up to two pages of leave, and two for the message
const MESSAGE_REQUESTS = 2;
const PASSING = ['clickup_down', 'slow_down', 'key_refused']; // causes that may be gone at the next run
const FOR_ALL = ['slow_down', 'key_refused']; // causes that the next person would meet too
const KEEP_CHECKS_DAYS = 30;

export const ruleJob = (rule) => `rule:${rule}`;

const trialDayOf = (rule, trials) => trials.find((row) => row.rule === rule)?.day ?? null;

/** Whether the server itself should run this rule now. */
export function isServerDue(rule, now, settings, trials) {
  if (!SERVER_RULES.includes(rule)) return false;
  if (rule !== 'reminder' && settings.rules[rule].mode !== 'auto') return false;
  return ruleDue(rule, now, settings, trialDayOf(rule, trials)) === 'due';
}

/**
 * The trial day of a rule that sends by itself moves on until its trial happened: before that it must not reach a member. The
 * server's rules had it when they finished that day. Those of the page had it when the lead got a message: nobody else knows
 * whether a page was open.
 */
export async function settleTrials(env, now) {
  const hasHappened = ({ rule, day, lastOk, wasSent }) => (SERVER_RULES.includes(rule)
    ? lastOk !== null && cairoDay(lastOk) >= day
    : wasSent === 1);
  const missed = (await pastTrials(env.DB, cairoDay(now))).filter((trial) => trial.rule !== 'reminder' && !hasHappened(trial));
  if (!missed.length) return;
  const settings = await settingsNow(env, readConfig(env));
  for (const { rule, day } of missed) {
    const { on, mode } = settings.rules[rule];
    const next = settings.rules.on && on && mode === 'auto' ? nextTrialDay(rule, now, settings) : null;
    if (next) await moveTrial(env.DB, { rule, from: day, to: next });
  }
}

/** {settings, version, trials, writes, skips, dismissed}: what the store says now about these people. */
async function stateOf(env, now, config, users) {
  const today = cairoDay(now);
  const { saved, ...rest } = await readRuleState(env.DB, { users, today, writesFrom: dayStart(weekStart(today)) });
  return { settings: settingsFor(config, saved), ...rest };
}

/** Why the store alone forbids this message, or null. */
function whyNot(state, { rule, user, now, subject }) {
  const { settings, writes, skips, dismissed } = state;
  if (!isShown(settings, user)) return 'hidden';
  const may = mayWrite({ user, now, rule, writes, skips, s: settings });
  if (!may.ok) return may.why;
  if (rule !== 'unexplained') return null;
  if (dismissed.some((row) => row.user === user && row.day === subject)) return 'dismissed';
  // A holiday added late can make the same day the last working day twice.
  const wasAsked = messagesTo(user, writes).some((write) => write.rule === rule && write.id.endsWith(`-${subject}`));
  return wasAsked ? 'asked' : null;
}

// What ClickUp says about one person right before a message. An answer that is not complete throws.

const unclear = () => new ClickUpError('clickup_down');

async function readData(res) {
  const body = res.status === 200 ? await parsed(res) : null;
  if (body?.data === undefined) throw unclear();
  return body.data;
}

/** Throws when the entry is not of this person or has no start. */
function entryOf(user, raw) {
  const entry = toEntry(raw);
  if (entry?.user !== user || entry.start === null) throw unclear();
  return entry;
}

async function readTimer(env, config, run, user) {
  countRequest(run);
  const data = await readData(await clickup(env, 'GET', `/team/${config.team}/time_entries/current`, { query: { assignee: user } }));
  return data === null ? null : entryOf(user, data);
}

/** The person's entries that touch the day. */
async function readEntries(env, config, run, user, day) {
  const from = dayStart(day);
  const to = dayStart(addDays(day, 1));
  countRequest(run);
  // From the day before: an entry may cross midnight.
  const query = { start_date: dayStart(addDays(day, -1)), end_date: to - 1, assignee: user };
  const data = await readData(await clickup(env, 'GET', `/team/${config.team}/time_entries`, { query }));
  if (!Array.isArray(data)) throw unclear();
  return data.map((raw) => entryOf(user, raw))
    .filter(({ start, end }) => start < to && (start >= from || end === null || end > from));
}

/** Two dates in the wrong order still say when the person is away. */
const inOrder = (leave) => (leave.from && leave.to && leave.to < leave.from
  ? { ...leave, from: leave.to, to: leave.from, problem: null }
  : leave);

/** Whether approved or waiting leave holds one of the two days. */
async function isAway(env, config, run, user, from, to) {
  const leaves = (await readLeaves(env, config, { user, from, to }, run)).map(inOrder);
  return [from, to].some((day) => overlapping({ user, from: day, to: day }, leaves).length);
}

/** False when they were there, or are off. `day` is today for `seen`, and the missed day for `unexplained`. */
async function isNeeded(env, now, config, run, { rule, user, day }) {
  const timer = await readTimer(env, config, run, user);
  if (timer && (rule === 'seen' || timer.start < dayStart(addDays(day, 1)))) return false;
  if ((await readEntries(env, config, run, user, day)).length) return false;
  return !(await isAway(env, config, run, user, day, cairoDay(now)));
}

/**
 * Throws when the message did not go, but may at the next run. False while another run is still sending it. Any other answer
 * is final, also when nobody knows.
 */
function isFinal({ state, code }) {
  if (state === 'failed' && PASSING.includes(code)) throw new ClickUpError(code);
  return state !== 'pending';
}

const trialId = (id) => `trial-${id}`;

/** Sends to the member, or on the trial day to the owner with the member's name on top. */
function deliver(env, now, run, { rule, user, subject, text, member, isTrial, press = null }) {
  const day = cairoDay(now);
  const id = ruleWriteId(rule, user, day, subject);
  const about = { user, rule: { name: rule, day, subject }, press, member, run };
  if (!isTrial) return sendMessage(env, now, { ...about, id, text });
  return sendMessage(env, now, { ...about, id: trialId(id), text: `${member.username.trim()}\n${text}`, toSelf: true });
}

const hasFullName = (member) => typeof member.username === 'string' && member.username.trim() !== '';

// The run

function textFor(rule, user, subject, now, { settings, writes }) {
  const person = settings.people[user];
  if (rule === 'unexplained') return messageFor(rule, person, { day: subject }, now, settings);
  const before = messagesTo(user, writes).filter((write) => write.rule === 'seen').length;
  return messageFor(before % 2 ? 'seenB' : 'seenA', person, {}, now, settings);
}

/** True when the person is decided for today, false when the next run must look again, as after an error. */
async function checkPerson(env, now, config, run, { rule, user, subject, member, clock }) {
  if (!member) return true;
  if (!(await isNeeded(env, now, config, run, { rule, user, day: subject }))) return true;

  // The reads took a moment, in which the lead may have written, skipped the person or switched the rule off.
  const state = await stateOf(env, now, config, [user]);
  if (!isServerDue(rule, now, state.settings, state.trials)) return false;
  if (ruleSubject(rule, cairoDay(now), state.settings) !== subject) return false;
  if (whyNot(state, { rule, user, now, subject })) return true;
  const { text, complete } = textFor(rule, user, subject, now, state);
  if (!complete) return true;
  const isTrial = trialDayOf(rule, state.trials) === cairoDay(now);
  if (isTrial && !hasFullName(member)) throw unclear();
  if (MAX_REQUESTS - run.requests < MESSAGE_REQUESTS) return false;
  return isFinal(await deliver(env, clock(), run, { rule, user, subject, text, member, isTrial }));
}

/** True when nobody is left to decide about today. Throws when it went wrong for someone, after trying the others if they may go well. */
async function checkPeople(env, now, config, run, { rule, settings, version, clock }) {
  const today = cairoDay(now);
  const subject = ruleSubject(rule, today, settings);
  if (!subject) return true;
  const checked = new Set(await readChecked(env.DB, rule, today));
  const undecided = Object.keys(settings.people).filter((user) => isShown(settings, user) && !checked.has(user));
  if (!undecided.length) return true;

  const chosen = undecided.slice(0, MAX_PEOPLE);
  const state = await stateOf(env, now, config, chosen);
  const open = [];
  for (const user of chosen) {
    if (whyNot(state, { rule, user, now, subject })) await saveCheck(env.DB, { rule, day: today, user, version });
    else open.push(user);
  }

  let isDone = chosen.length === undecided.length;
  let failure = null;
  const members = open.length ? await readMembers(env, config, run) : [];
  for (const user of open) {
    if (MAX_REQUESTS - run.requests < PERSON_REQUESTS) {
      isDone = false;
      break;
    }
    const member = members.find(({ id }) => String(id) === user);
    try {
      const isDecided = await checkPerson(env, now, config, run, { rule, user, subject, member, clock });
      if (isDecided) await saveCheck(env.DB, { rule, day: today, user, version });
      else isDone = false;
    } catch (error) {
      if (!(error instanceof ClickUpError)) throw error;
      failure = error;
      if (FOR_ALL.includes(error.code)) break;
    }
  }
  if (failure) throw failure;
  return isDone;
}

/** Leave requests that wait, as the page counts them: shown people, nothing with a problem, and no days at home. */
async function countWaiting(env, config, run, settings) {
  let count = 0;
  for (const list of listsOfKind(config, 'leave')) {
    const tasks = await readAllTasks(env, run, list, { subtasks: 'false', include_closed: 'false' }); // what waits is open
    count += tasks.filter((task) => toLeave(task, { fields: config.fields })
      .some((leave) => leave.state === 'waiting' && !leave.problem && isShown(settings, leave.user))).length;
  }
  return count;
}

/** False when another run is still sending it. */
async function remind(env, now, config, run, { settings, clock }) {
  const requests = await countWaiting(env, config, run, settings);
  // As on the page: the history also holds lists that are no longer in the config.
  const lists = listsOfKind(config, 'services').map(({ key }) => key).filter((key) => !settings.hiddenLists.includes(key));
  const services = (await waitingActions(env.DB)).filter((row) => lists.includes(row.list_key) && isOurTurn(row)).length;
  if (!requests && !services) return true;
  const { text, complete } = messageFor('reminder', null, { requests, services }, now, settings);
  if (!complete) return true;
  const today = cairoDay(now);
  return isFinal(await sendMessage(env, clock(), {
    id: ruleWriteId('reminder', config.owner, today, today),
    user: config.owner,
    text,
    rule: { name: 'reminder', day: today, subject: today },
    toSelf: true,
    run,
  }));
}

/**
 * One run of one rule. It is marked finished for the day only once nobody is left to decide about. After a save in the middle it
 * marks nothing more, and the next run looks again: the message IDs and the limits keep that from writing twice.
 */
export async function runRule(env, now, rule, run = { requests: 0 }) {
  const config = readConfig(env);
  const { settings, version, trials } = await stateOf(env, now, config, []);
  if (!isServerDue(rule, now, settings, trials)) return;
  // A write is saved with the time it is then: the reads before it may take minutes.
  const began = Date.now();
  const clock = () => now + Date.now() - began;
  const isDone = rule === 'reminder'
    ? await remind(env, now, config, run, { settings, clock })
    : await checkPeople(env, now, config, run, { rule, settings, version, clock });
  if (!isDone) return;
  await finishRule(env.DB, { job: ruleJob(rule), now, keepFrom: addDays(cairoDay(now), -KEEP_CHECKS_DAYS), version });
}

// The page

const refuse = (why) => json(400, { error: { code: 'refused', why } });

/** The store's side of a message from the page: why it is refused, or null. */
function whyRefused(state, { rule, user, now, subject }) {
  const why = whyNot(state, { rule, user, now, subject });
  if (why) return why;
  const due = ruleDue(rule, now, state.settings, trialDayOf(rule, state.trials));
  if (due === 'no') return 'off';
  // A prepared message waits for a press. One that goes by itself is skipped when late, also from the page.
  return due === 'missed' && state.settings.rules[rule].mode === 'auto' ? 'missed' : null;
}

/** For a message that failed before it was saved: an earlier request of the same press may still send it. */
const unsaved = (code, at) => json(200, { state: 'failed', code, isUnsaved: true, at });

/** {no}, the answer when this message must not go, or {member, isTrial, at}. `at` is the time of the last look. */
async function judge(env, now, config, run, { user, rule }) {
  const { name, day, subject } = rule;
  const today = cairoDay(now);
  const refusalAt = (state, time) => {
    if (day !== cairoDay(time) || subject !== ruleSubject(name, day, state.settings)) return 'day';
    return whyRefused(state, { rule: name, user, now: time, subject });
  };
  const early = refusalAt(await stateOf(env, now, config, [user]), now);
  if (early) return { no: refuse(early) };

  let member;
  try {
    member = (await readMembers(env, config, run)).find(({ id }) => String(id) === user);
    if (member) {
      const isWanted = SERVER_RULES.includes(name)
        ? await isNeeded(env, now, config, run, { rule: name, user, day: subject })
        : !(await isAway(env, config, run, user, today, today));
      if (!isWanted) return { no: refuse('not_needed') };
    }
  } catch (error) {
    if (!(error instanceof ClickUpError)) throw error;
    return { no: unsaved(codeOf(error), now) };
  }
  if (!member) return { no: unsaved('not_monitored', now) };

  // The reads may take most of a minute, in which the rule's time or the day may end.
  const at = Date.now();
  const state = await stateOf(env, at, config, [user]);
  const late = refusalAt(state, at);
  if (late) return { no: refuse(late) };
  const isTrial = trialDayOf(name, state.trials) === day;
  if (isTrial && !hasFullName(member)) return { no: unsaved('refused', at) };
  return { member, isTrial, at };
}

/**
 * POST /api/message with a `rule`. The ID, the limits and the trial are the server's, whatever the page says. The page's own ID
 * only tells one press from another: the same press asked again hears how its message went.
 */
export async function sendRuleMessage(env, now, { id: press, user, text, rule }) {
  const isGood = isPageId(press) && isRule(rule) && PERSON_RULES.includes(rule.name) && isOneUser(user) && isMessageText(text);
  if (!isGood) return fail('bad_request');
  const { name, day, subject } = rule;
  const id = ruleWriteId(name, user, day, subject);
  const answered = async () => {
    const row = await findPress(env.DB, press, [id, trialId(id)]);
    return row && respond(repeated(row, { kind: 'message', user, taskId: null }, Date.now()));
  };
  const before = await answered();
  if (before) return before;

  await settleTrials(env, now);
  const run = { requests: 0 };
  const { no, member, isTrial, at } = await judge(env, now, readConfig(env), run, { user, rule });
  // An earlier request of this press may have sent it in the meantime, and may be the very reason for the "no".
  if (no) return (await answered()) ?? no;
  const result = await deliver(env, at, run, { rule: name, user, subject, text, member, isTrial, press });
  return result.code === 'today' ? refuse('today') : respond(result); // another message was faster
}

/** POST /api/rules/skip: one rule for this person today, or every rule. */
export async function postSkip(request, env, now) {
  const { user, day, rule = null } = await readBody(request);
  if (!isOneUser(user) || !isOneDay(day) || day !== cairoDay(now)) return fail('bad_request');
  if (rule !== null && !PERSON_RULES.includes(rule)) return fail('bad_request');
  if (!isShown(await settingsNow(env, readConfig(env)), user)) return fail('refused');
  await saveSkip(env.DB, { user, day, rule: rule ?? '' });
  return json(200, { ok: true });
}
