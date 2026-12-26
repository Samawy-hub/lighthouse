/** The standing rules: when each one runs, and whom it may write to. Used by the server and by the page. */

import { isWorkDay } from './hours.js';
import { addDays, cairoDay, cairoMinutes, dayStart, weekday, weekStart } from './time.js';

/** In order of priority. */
export const RULES = ['seen', 'unexplained', 'behind', 'stuck', 'reminder'];

const FIRST_MINUTE = 10 * 60;
const LAST_MINUTE = 15 * 60;
const LATE_MINUTES = 45;
const RULES_A_WEEK = 2;
const MAX_LOOK = 366; // days

/** The nearest day after `day` (`step` 1) or before it (-1) that fits, or null when there is none in a year. */
function nearestDay(day, step, fits) {
  for (let i = 1; i <= MAX_LOOK; i += 1) {
    const other = addDays(day, i * step);
    if (fits(other)) return other;
  }
  return null;
}

const runsOn = (rule, day, s) => isWorkDay(day, s) && (rule !== 'behind' || weekday(day) === s.rules.behind.weekday);

/** By the clock, the settings and the trial day only: 'no' | 'due' | 'missed'. */
export function ruleDue(rule, now, s, trialDay) {
  const { on, at } = s.rules[rule];
  const today = cairoDay(now);
  if (!s.rules.on || !on || !trialDay || today < trialDay || !runsOn(rule, today, s)) return 'no';
  const minutes = cairoMinutes(now);
  if (minutes < at) return 'no';
  return minutes <= Math.min(at + LATE_MINUTES, LAST_MINUTE) ? 'due' : 'missed';
}

/** The first day a rule switched on at `now` can run. For `behind` that is on its weekday: any other day would be no trial. */
export function trialDayFor(rule, now, s) {
  const today = cairoDay(now);
  if (runsOn(rule, today, s) && cairoMinutes(now) < s.rules[rule].at) return today;
  return nearestDay(today, 1, (day) => runsOn(rule, day, s));
}

/** The trial day in place of one that passed without a trial: today counts until the rule's time is over. */
export function nextTrialDay(rule, now, s) {
  const today = cairoDay(now);
  return ruleDue(rule, now, s, today) === 'due' ? today : trialDayFor(rule, now, s);
}

/** The messages that reached the person, or may have. The reminder is the owner's own, and counts for nobody. */
export function messagesTo(user, writes) {
  return writes.filter((write) => write.kind === 'message' && write.user === user && write.rule !== 'reminder'
    && !write.trial && write.state !== 'failed');
}

let lastStarts = {};

/** When the day and its week began, in ms. Kept from call to call: a run asks for one person after another. */
function startsOf(today) {
  if (lastStarts.today !== today) lastStarts = { today, day: dayStart(today), week: dayStart(weekStart(today)) };
  return lastStarts;
}

/** `writes` and `skips` as in the store. {ok: true} or {ok: false, why}. */
export function mayWrite({ user, now, rule, writes, skips, s }) {
  const no = (why) => ({ ok: false, why });
  const today = cairoDay(now);
  if (skips.some((skip) => skip.user === user && skip.day === today && (skip.rule === '' || skip.rule === rule))) return no('skipped');

  const messages = messagesTo(user, writes);
  const starts = startsOf(today);
  if (messages.some(({ at }) => at >= starts.day)) return no('today');
  if (messages.filter(({ rule: name, at }) => name && at >= starts.week).length >= RULES_A_WEEK) return no('week');

  const person = s.people[user];
  if (!person?.nameAr.trim() || !person.form) return no('form');

  const minutes = cairoMinutes(now);
  if (!isWorkDay(today, s) || minutes < FIRST_MINUTE || minutes > LAST_MINUTE) return no('hours');
  return { ok: true };
}

/** What a message of this rule is about today, as a day. Null when there is no working day to ask about. */
export function ruleSubject(rule, today, s) {
  if (rule === 'behind') return weekStart(today);
  if (rule === 'unexplained') return nearestDay(today, -1, (day) => isWorkDay(day, s));
  return today;
}

export function ruleWriteId(rule, user, day, subject) {
  return `rule-${rule}-${user}-${day}-${subject}`;
}
