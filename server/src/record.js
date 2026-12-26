/** The run every 10 minutes: a standing rule when one is due, else one small job: changes of Current Action, or a long list to count. */

import { optionName } from '../../src/rules/option.js';
import { isOurTurn } from '../../src/rules/services.js';
import { RULES } from '../../src/rules/standing.js';
import { cairoDay, cairoMinutes } from '../../src/rules/time.js';
import { clickup, ClickUpError } from './clickup.js';
import { listsOfKind, NotSetUp, readConfig } from './config.js';
import { goSlowly } from './live.js';
import { settingsFor } from './read.js';
import { isServerDue, ruleJob, runRule, settleTrials } from './rules.js';
import { readRecorded, readRunState, saveActions, saveCount, saveFailure } from './store.js';
import { countRequest } from './writes.js';

const RUN_MS = 10 * 60 * 1000;
// The live ticks of the last minute and a burst are more than ClickUp's 100 requests a minute. A run may last 15 minutes:
// https://developers.cloudflare.com/workers/platform/limits/#wall-time-limits-by-invocation-type
const BURST_WAIT_MS = 45 * 1000;
const EXACT_MS = 3 * 60 * 60 * 1000;
const FALSE_GAP_MS = 3 * 60 * 60 * 1000;
const STALE_MS = 2 * 60 * 60 * 1000;
const COUNT_FROM = 60; // 01:00 in Cairo
const COUNT_TO = 300; // 05:00
const PAGE_SIZE = 100;
const MAX_SEARCH = 4096; // characters. "tasks" is the first key in ClickUp's answer
const FINISHED = ['final', 'delivered'];

const actionsJob = (list) => `actions:${list.key}`;
const countJob = (list, status) => `count:${list.key}:${status}`;
function jobName({ job, list, status, rule }) {
  if (job === 'rule') return ruleJob(rule);
  return job === 'count' ? countJob(list, status) : actionsJob(list);
}

function codeOf(error) {
  if (error instanceof ClickUpError) return error.code;
  return error instanceof NotSetUp ? 'not_set_up' : 'internal';
}

// Choosing the job

const oldestFirst = (choices) => choices
  .sort((a, b) => (a.age < b.age ? -1 : Number(a.age > b.age)))
  .map(({ choice }) => choice);

function countChoices(now, { config, counts }) {
  const minutes = cairoMinutes(now);
  if (minutes < COUNT_FROM || minutes >= COUNT_TO) return [];
  const today = cairoDay(now);
  const dayOf = (list, status) => counts.find((row) => row.list_key === list.key && row.status === status)?.day ?? '';
  return oldestFirst(config.lists
    .flatMap((list) => list.waiting.map((status) => ({ choice: { job: 'count', list, status }, age: dayOf(list, status) })))
    .filter(({ age }) => age !== today));
}

/**
 * The first rule that is due and not yet finished today. One whose last try failed lets the others go first, and when all
 * have failed they take turns by the clock.
 */
function dueRule(now, { jobs, settings, trials }) {
  const today = cairoDay(now);
  const rowOf = (rule) => jobs.find(({ name }) => name === ruleJob(rule));
  const isFinished = (rule) => {
    const at = rowOf(rule)?.last_ok ?? null;
    return at !== null && cairoDay(at) === today;
  };
  const due = RULES.filter((rule) => isServerDue(rule, now, settings, trials) && !isFinished(rule));
  return due.find((rule) => !rowOf(rule)?.last_error) ?? due[Math.floor(now / RUN_MS) % due.length];
}

/**
 * `state` is {config, jobs, counts, settings, trials}, without rules when the last two are left out. Null when there is
 * nothing to do. A rule has only 45 minutes, so it comes first.
 * A job whose last try failed waits until another job went well, so it never holds up the others. The table keeps no
 * time of a failed try, but a last_ok from the run just before says that that run did not fail.
 */
export function pickJob(now, state) {
  const rule = state.settings && dueRule(now, state);
  if (rule) return { job: 'rule', rule };
  const rowOf = (choice) => state.jobs.find((row) => row.name === jobName(choice));
  const hasFailed = (choice) => Boolean(rowOf(choice)?.last_error);
  const counts = countChoices(now, state);
  const actions = oldestFirst(listsOfKind(state.config, 'services')
    .map((list) => ({ choice: { job: 'actions', list }, age: rowOf({ job: 'actions', list })?.last_ok ?? -Infinity })));

  const failed = [...counts, ...actions].filter(hasFailed);
  const goodCounts = counts.filter((choice) => !hasFailed(choice));
  const goodActions = actions.filter((choice) => !hasFailed(choice));
  // Counting takes hours, and an action read too rarely loses its exact time. Failed lists have their own turns below.
  const isStale = goodActions.length > 0 && now - (rowOf(goodActions[0])?.last_ok ?? -Infinity) > STALE_MS;
  const good = goodCounts.length && !isStale ? goodCounts : goodActions;

  const lastRunWasGood = state.jobs.some((row) => row.last_ok !== null && now - row.last_ok < 1.5 * RUN_MS);
  if (failed.length && (lastRunWasGood || !good.length)) {
    // They take turns by the clock: every run, or every second run while good jobs run in between.
    failed.sort((a, b) => (jobName(a) < jobName(b) ? -1 : 1));
    return failed[Math.floor(now / (good.length ? 2 * RUN_MS : RUN_MS)) % failed.length];
  }
  return good[0] ?? null;
}

// Reading ClickUp. `run.requests` counts the requests for the log.

function askPage(env, run, list, page, query) {
  countRequest(run);
  return clickup(env, 'GET', `/list/${list.id}/task`, { query: { ...query, subtasks: 'false', page } });
}

async function readPage(res) {
  let body = null;
  try {
    body = await res.json();
  } catch {
    // The parser's message quotes the answer, so it is dropped.
  }
  if (!Array.isArray(body?.tasks)) throw new ClickUpError('clickup_down', res.status);
  return body;
}

/** Reads only up to the first character of the first task: a whole page takes too much processor time. */
async function hasTasks(res) {
  const reader = res.body?.getReader();
  const decoder = new TextDecoder();
  let text = '';
  let first;
  try {
    while (reader && !first) {
      const { done, value } = await reader.read();
      if (done) break;
      text += decoder.decode(value, { stream: true });
      first = /"tasks"\s*:\s*\[\s*(\S)/.exec(text)?.[1];
      if (!first && text.length > MAX_SEARCH) break;
    }
  } catch {
    // The connection broke: `first` is still unknown.
  }
  await reader?.cancel().catch(() => {});
  if (first !== '{' && first !== ']') throw new ClickUpError('clickup_down', res.status);
  return first === '{';
}

/** Runs one job. A failure leaves its code in `jobs` and is thrown on. */
async function recorded(env, job, work) {
  try {
    await work();
  } catch (error) {
    await saveFailure(env.DB, job, codeOf(error)).catch(() => {}); // the first error says more
    throw error;
  }
}

function actionOf(task, fieldId) {
  return optionName(task.custom_fields?.find(({ id }) => id === fieldId)) ?? '';
}

/** {open: Map of ID to action, idle: Set of the IDs whose action waits for us and whose status does not}. */
async function readOpenActions(env, run, list, fieldId) {
  const open = new Map();
  const idle = new Set();
  for (let page = 0; ; page += 1) {
    const { tasks, last_page: last } = await readPage(await askPage(env, run, list, page, { include_closed: 'false' }));
    for (const task of tasks) {
      const { status, type } = task.status;
      if (FINISHED.includes(status.trim().toLowerCase())) continue;
      const action = actionOf(task, fieldId);
      open.set(task.id, action);
      // A task can slip onto a second page while they are read: its last status counts, as its last action does.
      if (isOurTurn({ action }) && !isOurTurn({ action, status, statusType: type })) idle.add(task.id);
      else idle.delete(task.id);
    }
    if (last === true || !tasks.length) return { open, idle };
  }
}

/** Notes every Current Action of one services list that changed since the last read. */
export async function recordActions(env, now, list, run = { requests: 0 }) {
  const job = actionsJob(list);
  await recorded(env, job, async () => {
    const { open, idle } = await readOpenActions(env, run, list, readConfig(env).fields.action);
    const { lastOk, latest } = await readRecorded(env.DB, job, list.key);
    const before = new Map(latest.map((row) => [row.task_id, row]));
    const changes = [];
    const falseGaps = [];
    for (const [id, action] of open) {
      const row = before.get(id);
      // A service can slip between two pages while they are read: then it was never gone.
      const wasMissed = row?.action === null && row.previous === action && now - row.first_seen < FALSE_GAP_MS;
      if (wasMissed) falseGaps.push({ task_id: id, first_seen: row.first_seen });
      else if (row?.action !== action) changes.push({ task_id: id, action });
    }
    for (const [id, { action }] of before) {
      if (action !== null && !open.has(id)) changes.push({ task_id: id, action: null });
    }
    const exact = lastOk !== null && now - lastOk < EXACT_MS ? 1 : 0;
    await saveActions(env.DB, { job, listKey: list.key, now, exact, changes, falseGaps, idle: [...idle] });
  });
}

/** ClickUp gives no count per status: find the last page by halving, then count its tasks. */
async function countTasks(env, run, list, status) {
  const query = { include_closed: 'true', 'statuses[]': [status] };
  const isFull = async (page) => hasTasks(await askPage(env, run, list, page, query));
  if (!(await isFull(0))) return 0;
  let full = 0;
  let empty = 1;
  while (await isFull(empty)) {
    full = empty;
    empty *= 2;
  }
  while (empty - full > 1) {
    const middle = Math.floor((full + empty) / 2);
    if (await isFull(middle)) full = middle;
    else empty = middle;
  }
  const { tasks } = await readPage(await askPage(env, run, list, full, query));
  return full * PAGE_SIZE + tasks.length;
}

export async function countStatus(env, now, list, status, run = { requests: 0 }) {
  const job = countJob(list, status);
  await recorded(env, job, async () => {
    const count = await countTasks(env, run, list, status);
    await saveCount(env.DB, { job, listKey: list.key, status, count, day: cairoDay(now), now });
  });
}

const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

/** Never throws: the answer is what the log line says. `wait` is replaced in tests. */
export async function runScheduled(env, startedAt, wait = sleep) {
  let now = startedAt;
  const run = { requests: 0 };
  let job = null;
  try {
    const config = readConfig(env);
    await settleTrials(env, now);
    const { saved, ...state } = await readRunState(env.DB);
    const chosen = pickJob(now, { config, settings: settingsFor(config, saved), ...state });
    if (chosen) {
      job = jobName(chosen);
      // These two may send 45 requests in a burst.
      if (chosen.job !== 'actions' && await goSlowly(env)) {
        await wait(BURST_WAIT_MS);
        now += BURST_WAIT_MS;
      }
      if (chosen.job === 'rule') await recorded(env, job, () => runRule(env, now, chosen.rule, run));
      else if (chosen.job === 'count') await countStatus(env, now, chosen.list, chosen.status, run);
      else await recordActions(env, now, chosen.list, run);
    }
    return { job, ok: true, code: null, requests: run.requests };
  } catch (error) {
    return { job, ok: false, code: codeOf(error), requests: run.requests };
  }
}
