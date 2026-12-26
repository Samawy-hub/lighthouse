/**
 * The only changes Lighthouse makes in ClickUp: a private message, the answer to a leave request, and a new approved
 * leave request. Nothing else in the Worker may send anything but a GET. What is not clear is refused.
 */

import { isWorkDay } from '../../src/rules/hours.js';
import { overlapping } from '../../src/rules/leave.js';
import { RULES } from '../../src/rules/standing.js';
import { addDays, cairoDay, dayStart, eachDay } from '../../src/rules/time.js';
import { toLeave } from '../../src/data/normalize.js';
import { clickup, ClickUpError } from './clickup.js';
import { listsOfKind, NotSetUp, readConfig } from './config.js';
import { fail, json } from './guard.js';
import { isDay, isTaskId, isUser, ourTeam, parsed, settingsFor } from './read.js';
import { claimWrite, dismissDay, finishWrite, findLeaveLog, isBeingAnswered, lockDays, readSettings } from './store.js';

const MINUTE_MS = 60 * 1000; // also how long a write may still be running: the page waits no longer for its answer
const RECENT_MS = 10 * MINUTE_MS; // how long days stay held, and how old a request found after a lost reply may be
const LEAVE_HOUR_MS = 4 * 60 * MINUTE_MS;
const MAX_TEXT = 2000;
const MAX_LEAVE_DAYS = 60;
const MAX_DAYS_BACK = 60;
const MAX_DAYS_AHEAD = 366;
const OVERLAP_DAYS_BACK = 366;
const MAX_DISMISS_DAYS = 21;
const MAX_PAGES = 10;
export const MAX_REQUESTS = 45; // Cloudflare's free plan stops a run at 50, and then the failure could not be saved
export const PERSON_RULES = RULES.filter((rule) => rule !== 'reminder');

/** `run.requests` counts what one run asks of ClickUp. */
export function countRequest(run) {
  if (run.requests >= MAX_REQUESTS) throw new ClickUpError('clickup_down');
  run.requests += 1;
}

// Checks of a body. JSON can hold any type, and a pattern alone would accept ['123'].

const isText = (value) => typeof value === 'string' && value.trim() !== '';
export const isOneUser = (value) => isText(value) && isUser(value);
const isOneTask = (value) => isText(value) && isTaskId(value);
export const isOneDay = (value) => isText(value) && isDay(value);
const isWriteId = (value) => isText(value) && /^[A-Za-z0-9_-]{8,80}$/.test(value);
export const isMessageText = (value) => isText(value) && value.length <= MAX_TEXT;
export const isRule = (rule) => RULES.includes(rule?.name) && isOneDay(rule.day) && (rule.subject == null || isText(rule.subject));

export async function readBody(request) {
  try {
    return (await request.json()) ?? {};
  } catch {
    return {}; // every check refuses it
  }
}

/** The IDs of rules and their trials are built by the server only. */
export const isPageId = (id) => isWriteId(id) && !/^(rule|trial)/.test(id);

// Results: {state, code?, link?, taskId?, days?, trial?}. `trial` is true when a rule's message went to the owner instead.
// `user`, `skipDay` and `unlock` are for the store only.

const failed = (code, more) => ({ state: 'failed', code, ...more });

/** `clickup_down` also stands for what was not expected. `bad_request` is kept for the page's own mistakes. */
export function codeOf(error) {
  if (!(error instanceof ClickUpError)) return 'clickup_down';
  return ['bad_request', 'not_found'].includes(error.code) ? 'refused' : error.code;
}

/** After a request that changes something: without a clear answer, nobody knows whether it was done. */
function afterWrite(error, more) {
  const code = codeOf(error);
  return { state: code === 'clickup_down' ? 'unknown' : 'failed', code, ...more };
}

/** An answer nobody reads holds one of the six connections a Worker has. Not awaited: ClickUp has already said yes. */
function discard(res) {
  res.body?.cancel().catch(() => {});
}

const linkToTask = (id) => `https://app.clickup.com/t/${id}`;

/** The answer to an ID that was used before. */
export function repeated(row, { kind, user, taskId }, now) {
  const isSame = row.kind === kind && (user === null || row.user === user) && (taskId === null || row.taskId === taskId);
  if (!isSame) return { ...failed('refused'), at: now };
  const state = row.state === 'pending' && now - row.at >= MINUTE_MS ? 'unknown' : row.state;
  const result = { state, at: row.at };
  if (row.code) result.code = row.code;
  if (row.trial && state !== 'failed') result.trial = true;
  if (kind === 'leave_log' && row.taskId) result.taskId = row.taskId;
  if (kind !== 'message' && row.taskId && state !== 'failed') result.link = linkToTask(row.taskId);
  return result;
}

/** Runs `work` once per ID: the ID is saved before ClickUp is asked. What `work` throws came before its write. */
async function once(env, now, write, work) {
  const row = await claimWrite(env.DB, { ...write, day: cairoDay(now), now });
  // The ID of a rule's message is the same for every press: only the one that sent it may hear how it went.
  if (row && (row.isTaken || row.press !== (write.press ?? null))) return { ...failed('today'), at: now };
  if (row) return repeated(row, write, now);
  let result;
  try {
    result = await work();
  } catch (error) {
    result = failed(codeOf(error));
  }
  const { user = write.user, skipDay = null, unlock = null, ...answer } = result;
  const { state, code = null, taskId = write.taskId } = answer;
  try {
    const freed = state === 'failed' ? write.id : unlock;
    await finishWrite(env.DB, { id: write.id, state, code, user, taskId, skipDay, unlock: freed, now: Date.now() });
  } catch {
    // ClickUp has already answered: say what happened. The row stays pending, so this ID is never used again.
  }
  console.log(JSON.stringify({ kind: write.kind, state, code }));
  return { ...answer, ...(write.trial && state !== 'failed' && { trial: true }), at: now };
}

// What is read before a write

export const settingsNow = async (env, config) => settingsFor(config, await readSettings(env.DB));

export const isShown = (settings, user) => settings.people[user]?.show === true;

/** Everyone in the workspace now. */
export async function readMembers(env, config, run = { requests: 0 }) {
  countRequest(run);
  const { team } = await ourTeam(await clickup(env, 'GET', '/team'), config);
  if (!Array.isArray(team.members)) throw new ClickUpError('clickup_down');
  return team.members.flatMap((member) => member?.user ?? []);
}

/** The person as the workspace has them now, or undefined. */
async function readMember(env, config, user) {
  return (await readMembers(env, config)).find(({ id }) => String(id) === user);
}

function leaveListOf(config) {
  const [list] = listsOfKind(config, 'leave');
  if (!list) throw new NotSetUp('Missing or wrong: a list of kind leave');
  return list;
}

const sameName = (a, b) => isText(a) && a.trim().toLowerCase() === b.trim().toLowerCase();

/** The status as ClickUp spells it. */
async function readStatus(env, list, name) {
  const statuses = (await parsed(await clickup(env, 'GET', `/list/${list.id}`)))?.statuses;
  const found = (statuses ?? []).filter((one) => sameName(one?.status, name));
  if (found.length !== 1) throw new ClickUpError('clickup_down');
  return found[0].status;
}

// Message

const memberId = (member) => String(member?.user?.id ?? member?.id ?? member);

/** A direct chat with exactly the `expected` people, as far as ClickUp's answer says. */
export function isRightChannel(channel, expected) {
  if (!isText(channel?.id) || !/^[A-Za-z0-9_-]{1,100}$/.test(channel.id)) return false;
  if (channel.type !== undefined && channel.type !== 'DM') return false;
  if (channel.members === undefined) return true;
  if (!Array.isArray(channel.members)) return false;
  const members = new Set(channel.members.map(memberId));
  return members.size === expected.size && [...expected].every((id) => members.has(id));
}

/**
 * `toSelf` sends it to the owner's own chat, and `user` is then only who it is about. It never comes from a request.
 * `press` is the page's own ID of a rule's message, whose `id` the server builds.
 * `member` is the person as the workspace has them, from a caller that has just checked that they may be written to.
 * A rule's message to a member fails with `today` when any other message to them today counts.
 */
export async function sendMessage(env, now, { id, user, text, rule = null, press = null, toSelf = false, member = null, run = { requests: 0 } }) {
  const isGood = isWriteId(id) && isOneUser(user) && isMessageText(text) && (rule === null || isRule(rule));
  if (!isGood) return { ...failed('bad_request'), at: now };
  const config = readConfig(env);
  const isPersonRule = PERSON_RULES.includes(rule?.name);
  const trial = toSelf && (user !== config.owner || isPersonRule);
  const aloneSince = isPersonRule && !trial ? dayStart(cairoDay(now)) : null;
  const write = { id, kind: 'message', user, taskId: null, rule: rule?.name ?? null, trial, aloneSince, press };
  return once(env, now, write, async () => {
    if (!toSelf && !member) {
      if (!isShown(await settingsNow(env, config), user)) return failed('not_monitored');
      if (!(await readMember(env, config, user))) return failed('not_monitored');
    }
    const chat = `/v3/workspaces/${config.team}/chat/channels`;
    // ClickUp opens the key owner's own chat when no user IDs are given at all.
    const toOwner = toSelf || user === config.owner;
    countRequest(run);
    const opened = await clickup(env, 'POST', `${chat}/direct_message`, { body: toOwner ? {} : { user_ids: [user] } });
    const channel = (await parsed(opened))?.data;
    if (!isRightChannel(channel, new Set(toOwner ? [config.owner] : [config.owner, user]))) return failed('refused');
    const link = `https://app.clickup.com/${config.team}/chat/r/${channel.id}`;
    countRequest(run);
    try {
      const body = { type: 'message', content: text, content_format: 'text/plain' };
      discard(await clickup(env, 'POST', `${chat}/${channel.id}/messages`, { body }));
    } catch (error) {
      return afterWrite(error, { link });
    }
    return { state: 'sent', link };
  });
}

// Answer to a leave request

const readTask = async (env, taskId) => parsed(await clickup(env, 'GET', `/task/${taskId}`));

function answerLeave(env, now, { id, taskId, answer }) {
  const config = readConfig(env);
  const list = leaveListOf(config);
  return once(env, now, { id, kind: 'leave_answer', user: null, taskId, rule: null, trial: false }, async () => {
    // Another tab may be answering: whoever claimed first goes on, and this one asks nothing.
    if (await isBeingAnswered(env.DB, { id, taskId, since: now - MINUTE_MS })) return failed('not_waiting');
    const task = await readTask(env, taskId);
    if (task?.id !== taskId || String(task.list?.id) !== list.id) return failed('refused');
    if (task.assignees?.length !== 1 || !isText(task.status?.status)) return failed('refused');
    const [{ user, state, problem }] = toLeave(task, { fields: config.fields });
    if (!user) return failed('refused');

    const refused = (code) => failed(code, { user });
    if (!isShown(await settingsNow(env, config), user)) return refused('not_monitored');
    // Leave logged from here may be cancelled.
    const logId = state === 'approved' && answer === 'rejected' ? await findLeaveLog(env.DB, taskId) : null;
    if (state !== 'waiting' && !logId) return refused('not_waiting');
    if (answer === 'approved' && problem) return refused('refused');
    const [member, status] = await Promise.all([readMember(env, config, user), readStatus(env, list, answer)]);
    if (!member) return refused('not_monitored');

    const link = linkToTask(taskId);
    const done = { state: 'sent', link, user, unlock: logId };
    try {
      discard(await clickup(env, 'PUT', `/task/${taskId}`, { body: { status } }));
      return done;
    } catch (error) {
      const result = afterWrite(error, { link, user });
      if (result.state !== 'unknown') return result;
      const after = await readTask(env, taskId).catch(() => null);
      if (!isText(after?.status?.status)) return result;
      return sameName(after.status.status, answer) ? done : { ...result, state: 'failed' };
    }
  });
}

// Logging leave

/**
 * ClickUp's filter for leave that may touch `from` to `to`: first day from 366 days before to 61 days after. By the first
 * day only: a request without a last day is one day long, and a filter on the last day would hide it. With its two dates
 * swapped a request has its last day there, so the range goes on for the longest leave: whoever asks must check the days.
 * ClickUp does not say whether a range holds its ends, so both are outside it.
 */
export function overlapFilter(config, { from, to }) {
  const range = [dayStart(addDays(from, -OVERLAP_DAYS_BACK)) - 1, dayStart(addDays(to, 2 + MAX_LEAVE_DAYS))];
  return JSON.stringify([{ field_id: config.fields.leaveStart, operator: 'RANGE', value: range }]);
}

/** Every task of the list that fits, or it throws. */
export async function readAllTasks(env, run, list, query) {
  const tasks = [];
  for (let page = 0; page < MAX_PAGES; page += 1) {
    countRequest(run);
    const res = await clickup(env, 'GET', `/list/${list.id}/task`, { query: { page, ...query } });
    const body = await parsed(res);
    if (!Array.isArray(body?.tasks)) break;
    tasks.push(...body.tasks);
    if (body.last_page === true || !body.tasks.length) return tasks;
  }
  throw new ClickUpError('clickup_down'); // not read to the end: something could be missed
}

export async function readLeaves(env, config, { user, from, to }, run = { requests: 0 }) {
  const query = {
    subtasks: 'false',
    include_closed: 'true', // approved is a closed status
    'assignees[]': user,
    custom_fields: overlapFilter(config, { from, to }),
  };
  const tasks = await readAllTasks(env, run, leaveListOf(config), query);
  return tasks.flatMap((task) => toLeave(task, { fields: config.fields }).map((leave) => ({ ...leave, task })));
}

function sharedDays({ from, to }, leaves) {
  const days = leaves.flatMap((leave) => eachDay(leave.from > from ? leave.from : from, leave.to < to ? leave.to : to));
  return [...new Set(days)].sort();
}

/** Undefined when there is no such type. */
async function readTypeId(env, config, name) {
  const fields = (await parsed(await clickup(env, 'GET', `/list/${leaveListOf(config).id}/field`)))?.fields;
  const options = fields?.find?.((field) => field?.id === config.fields.leaveType)?.type_config?.options;
  if (!Array.isArray(options)) throw new ClickUpError('clickup_down');
  const found = options.filter((option) => sameName(option?.name, name));
  return found.length === 1 ? found[0].id : undefined;
}

/** The request this log made, or undefined when there is none. Throws when that is not clear. */
async function findCreated(env, now, config, wanted) {
  const { user, from, to } = wanted;
  const found = (await readLeaves(env, config, wanted)).filter((leave) => leave.user === user && leave.from === from
    && leave.to === to && leave.state === 'approved' && leave.filedAt >= now - RECENT_MS);
  if (!found.length) return undefined;
  if (found.length > 1 || !isOneTask(found[0].task.id)) throw new ClickUpError('clickup_down');
  return found[0].task;
}

async function createLeave(env, now, config, wanted, { name, status, typeId }) {
  const { fields } = config;
  const list = leaveListOf(config);
  const create = async (customFields) => {
    const body = { name: `Leave – ${name}`, assignees: [Number(wanted.user)], status, custom_fields: customFields };
    const task = await parsed(await clickup(env, 'POST', `/list/${list.id}/task`, { body }));
    if (!isOneTask(task?.id)) throw new ClickUpError('clickup_down');
    return task;
  };
  const main = [
    { id: fields.leaveStart, value: dayStart(wanted.from) + LEAVE_HOUR_MS },
    { id: fields.leaveEnd, value: dayStart(wanted.to) + LEAVE_HOUR_MS },
    { id: fields.leaveType, value: typeId },
  ];
  try {
    return await create([...main, { id: fields.supervisor, value: { add: [Number(config.owner)] } }]);
  } catch (error) {
    if (error.status !== 400) throw error;
    // The supervisor may be what was refused. Look first, so that there are never two requests. When the lookup itself
    // fails, for whatever reason, nobody knows whether there is one: that is a lost reply, not a refusal.
    const made = await findCreated(env, now, config, wanted).catch(() => { throw new ClickUpError('clickup_down'); });
    return made ?? create(main);
  }
}

/** Gives `no_supervisor` when the field stays empty. */
async function setSupervisor(env, { fields, owner }, task) {
  const value = task.custom_fields?.find?.((field) => field?.id === fields.supervisor)?.value;
  if (Array.isArray(value) && value.some((one) => String(one?.id) === owner)) return undefined;
  try {
    const body = { value: { add: [Number(owner)] } };
    discard(await clickup(env, 'POST', `/task/${task.id}/field/${fields.supervisor}`, { body }));
    return undefined;
  } catch {
    return 'no_supervisor';
  }
}

function logLeave(env, now, settings, { id, user, type, from, to }) {
  const config = readConfig(env);
  const list = leaveListOf(config);
  const wanted = { user, from, to };
  return once(env, now, { id, kind: 'leave_log', user, taskId: null, rule: null, trial: false }, async () => {
    if (!isShown(settings, user)) return failed('not_monitored');
    const taken = await lockDays(env.DB, { id, user, days: eachDay(from, to), now, since: now - RECENT_MS });
    if (taken.length) return failed('already_logged', { days: taken });

    const [member, status, typeId, leaves] = await Promise.all([
      readMember(env, config, user), readStatus(env, list, 'approved'), readTypeId(env, config, type), readLeaves(env, config, wanted),
    ]);
    if (!member) return failed('not_monitored');
    if (!typeId) return failed('bad_request');
    if (!isText(member.username)) return failed('refused');
    const days = sharedDays(wanted, overlapping(wanted, leaves));
    if (days.length) return failed('already_logged', { days });

    const today = cairoDay(now);
    const skipDay = from <= today && today <= to ? today : null;
    let task;
    try {
      task = await createLeave(env, now, config, wanted, { name: member.username.trim(), status, typeId });
    } catch (error) {
      const result = afterWrite(error, { skipDay });
      if (result.state !== 'unknown') return failed(result.code);
      task = await findCreated(env, now, config, wanted).catch(() => undefined);
      if (!task) return result;
    }
    const code = await setSupervisor(env, config, task);
    return { state: 'sent', ...(code && { code }), taskId: task.id, link: linkToTask(task.id), skipDay };
  });
}

function areLeaveDays({ from, to }, now, settings) {
  if (!isOneDay(from) || !isOneDay(to) || to < from) return false;
  const today = cairoDay(now);
  if (to > addDays(from, MAX_LEAVE_DAYS - 1)) return false;
  if (from < addDays(today, -MAX_DAYS_BACK) || to > addDays(today, MAX_DAYS_AHEAD)) return false;
  return eachDay(from, to).some((day) => isWorkDay(day, settings));
}

// The routes

export const respond = (result) => (result.code === 'bad_request' ? fail('bad_request') : json(200, result));

/** `sendRuleMessage` is handed in: rules.js is built on this file. */
export async function postMessage(request, env, now, sendRuleMessage) {
  const { id, user, text, rule = null } = await readBody(request);
  if (rule !== null) return sendRuleMessage(env, now, { id, user, text, rule });
  if (!isPageId(id)) return fail('bad_request');
  return respond(await sendMessage(env, now, { id, user, text }));
}

export async function postLeaveAnswer(request, env, now) {
  const { id, taskId, answer } = await readBody(request);
  if (!isPageId(id) || !isOneTask(taskId) || !['approved', 'rejected'].includes(answer)) return fail('bad_request');
  return respond(await answerLeave(env, now, { id, taskId, answer }));
}

export async function postLeaveLog(request, env, now) {
  const { id, user, type, from, to } = await readBody(request);
  if (!isPageId(id) || !isOneUser(user) || !isText(type)) return fail('bad_request');
  const settings = await settingsNow(env, readConfig(env));
  if (!areLeaveDays({ from, to }, now, settings)) return fail('bad_request');
  return respond(await logLeave(env, now, settings, { id, user, type, from, to }));
}

export async function postDismiss(request, env, now) {
  const { user, day } = await readBody(request);
  const today = cairoDay(now);
  if (!isOneUser(user) || !isOneDay(day) || day >= today || day < addDays(today, -MAX_DISMISS_DAYS)) return fail('bad_request');
  if (!isShown(await settingsNow(env, readConfig(env)), user)) return fail('refused');
  await dismissDay(env.DB, user, day);
  return json(200, { ok: true });
}
