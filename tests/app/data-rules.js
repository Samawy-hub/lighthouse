// Invented workspace and server for the standing rules. Today is Wed 23 Dec 2026. Never modifies fake-api.js.

import { cairoDay } from '../../src/rules/time.js';
import { mayWrite, ruleWriteId } from '../../src/rules/standing.js';
import { cairoMs } from './fake-api.js';
import { makeTask } from './data-books.js';
import { CHAT_LINK, withArabicNames } from './data-messages.js';
import { settingsRoute } from './data-settings.js';

export const WED = '2026-12-23';
const SUN = '2026-12-20';
const PERSON_RULES = ['seen', 'unexplained', 'behind', 'stuck'];

/**
 * Nobody has worked yet today, Eliot Marsh (108) is on leave, Nour Salem (101) is 4h 30m behind and Nour Hamed (102) 3h 18m.
 * The rules named in `rules` are on, and their trials were long ago.
 */
export function withRules(rules, more = () => {}) {
  return (ws) => {
    withArabicNames(ws);
    const { store } = ws;
    store.settings.leave = { ...store.settings.leave, formUrl: 'https://forms.clickup.com/invented' }; // one that can be saved
    const today = cairoMs(WED);
    ws.entries = ws.entries.filter((entry) => Number(entry.start) < today);
    for (const user of Object.keys(ws.timers)) ws.timers[user] = null;
    const old = store.settings.rules;
    store.settings.rules = { ...old, on: true };
    for (const [rule, own] of Object.entries(rules)) store.settings.rules[rule] = { ...old[rule], on: true, ...own };
    store.trials = [...PERSON_RULES, 'reminder'].map((rule) => ({ rule, day: '2026-12-01' }));
    more(ws);
  };
}

/** The rule's first day is today. */
export const withTrial = (rule) => (ws) => {
  ws.store.trials = ws.store.trials.map((row) => (row.rule === rule ? { rule, day: WED } : row));
};

/** Three books pass their limit today: two of Tessa Holt's (103), and one that Nour Salem and Sanaa Fikry (105) share. */
export function withNewlyStuck(ws) {
  for (const key of Object.keys(ws.tasks)) {
    if (key !== 'leave') ws.tasks[key] = [];
  }
  ws.store.actions = [];
  for (const [id, name, assignees] of [
    ['tsk_rule_one', 'The Quiet Orchard', ['103']],
    ['tsk_rule_two', 'دفتر البحر', ['103']],
    ['tsk_rule_shared', 'Paper Lighthouses', ['101', '105']],
  ]) {
    ws.tasks.digitization.push(makeTask({ id, name, listId: 'lst_dig', status: 'in progress', assignees }));
    ws.since[id] = { current_status: { total_time: { since: String(cairoMs(SUN, '09:00')) } } };
  }
}

export const messageWrite = (user, over = {}) => ({
  id: `w-${user}-${over.at ?? 0}`, kind: 'message', user, taskId: null, rule: null, trial: false, state: 'sent',
  at: cairoMs(WED, '09:00'), ...over,
});

/**
 * Stands in for the messages, the skips and the settings, with the server's own ID, limits and trial. `answers[user]` replaces
 * a yes: an object or a function (attempt) → object, where `status` makes it an error reply. `calls` holds {path, body} in
 * order, `sent` the IDs that reached ClickUp. `clock` gives the time, now or as a promise. Pages given the same store share all of it.
 */
export function rulesServer({ answers = {}, skip = null, clock } = {}) {
  const calls = [];
  const sent = [];
  const reply = (route, status, body) =>
    route.fulfill({ status, contentType: 'application/json; charset=utf-8', body: JSON.stringify(body) });
  const refuse = (route, why) => reply(route, 400, { error: { code: 'refused', why } });

  async function message(route, _url, { store }) {
    const body = route.request().postDataJSON();
    const { user, rule } = body;
    calls.push({ path: 'message', body });
    const now = await clock();
    const today = cairoDay(now);
    if (rule && rule.day !== today) return refuse(route, 'day');
    const isTrial = Boolean(rule) && store.trials.find((row) => row.rule === rule.name)?.day === today;
    const id = rule ? `${isTrial ? 'trial-' : ''}${ruleWriteId(rule.name, user, rule.day, rule.subject)}` : body.id;
    if (rule) {
      const may = mayWrite({ user, now, rule: rule.name, writes: store.writes, skips: store.skips, s: store.settings });
      if (!may.ok) return refuse(route, may.why);
    }
    const known = store.writes.find((write) => write.id === id);
    if (known) return reply(route, 200, { state: known.state, at: known.at });

    const given = answers[user];
    const attempt = calls.filter((call) => call.path === 'message' && call.body.user === user).length;
    const { status = 200, isLost = false, ...rest } = (typeof given === 'function' ? await given(attempt) : given) ?? {};
    if (status !== 200) return reply(route, status, rest);
    const answer = { state: 'sent', link: CHAT_LINK, at: now, ...rest };
    if (!isLost) {
      store.writes = [...store.writes, messageWrite(user, { id, rule: rule?.name ?? null, trial: isTrial, state: answer.state, at: now })];
    }
    if (answer.state === 'sent') sent.push(id);
    return reply(route, 200, answer);
  }

  async function skips(route, _url, { store }) {
    const body = route.request().postDataJSON();
    calls.push({ path: 'skip', body });
    if (skip?.()) return reply(route, 502, { error: { code: 'clickup_down' } });
    store.skips = [...store.skips, { user: body.user, day: body.day, rule: body.rule ?? '' }];
    return reply(route, 200, { ok: true });
  }

  const settings = settingsRoute();
  /** As the server does: a rule switched on gets its trial day. */
  async function save(route, url, ws) {
    const before = ws.store.settings.rules;
    await settings.handler(route, url, ws);
    const after = ws.store.settings.rules;
    for (const rule of [...PERSON_RULES, 'reminder']) {
      if (!(after.on && after[rule].on) || (before.on && before[rule].on)) continue;
      ws.store.trials = [...ws.store.trials.filter((row) => row.rule !== rule), { rule, day: '2026-12-24' }];
    }
  }

  return {
    calls,
    sent,
    saves: settings.saves,
    messages: () => calls.filter((call) => call.path === 'message').map((call) => call.body),
    skips: () => calls.filter((call) => call.path === 'skip').map((call) => call.body),
    routes: { '/api/message': message, '/api/rules/skip': skips, '/api/settings': save },
  };
}
