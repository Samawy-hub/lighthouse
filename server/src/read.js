/** The named reads. The page names a source; the ClickUp address is built here, from checked parameters only. */

import { addDays, cairoDay, dayStart } from '../../src/rules/time.js';
import { withDefaults } from '../../src/rules/settings.js';
import { clickup, ClickUpError } from './clickup.js';
import { listByKey, NotSetUp, readConfig } from './config.js';
import { fail, json } from './guard.js';
import { readStore } from './store.js';

const MINUTE_MS = 60 * 1000;
const DAY_MS = 24 * 60 * MINUTE_MS;
const SINCE_MS = 2 * 60 * MINUTE_MS;
const LEEWAY_MS = MINUTE_MS; // the device's clock may be a little off, and its request takes a moment
const WRITES_MS = 14 * DAY_MS;
const MAX_DAYS = 16;
const MAX_USERS = 50;
const MAX_IDS = 100;
const MAX_PAGE = 200;
const MAX_STATUSES = 50;
const MAX_STATUS_LENGTH = 60;

// Checks

export const isUser = (text) => /^[0-9]{1,20}$/.test(text);
export const isTaskId = (text) => /^[A-Za-z0-9_-]{1,40}$/.test(text);
const isPage = (text) => /^(0|[1-9][0-9]{0,2})$/.test(text) && Number(text) <= MAX_PAGE;
export const isDay = (text) => /^\d{4}-\d{2}-\d{2}$/.test(text) && addDays(text, 0) === text;
const isStatus = (text) => text.length >= 1 && text.length <= MAX_STATUS_LENGTH;

function areUsers(users) {
  return users.length <= MAX_USERS && users.every(isUser) && new Set(users).size === users.length;
}

function isRecent(text, now) {
  return /^[0-9]{1,15}$/.test(text) && Number(text) >= now - SINCE_MS - LEEWAY_MS && Number(text) <= now + LEEWAY_MS;
}

/** Null when a parameter is unknown, missing, or given twice without being the `repeated` one. */
function takeParams(search, { names, repeated }) {
  const params = {};
  for (const name of search.keys()) {
    if (name !== repeated && !names.includes(name)) return null;
  }
  for (const name of names) {
    const values = search.getAll(name);
    if (values.length !== 1) return null;
    [params[name]] = values;
  }
  if (repeated) params[repeated] = search.getAll(repeated);
  return params;
}

// Errors

/** `file:line` of the first stack frame. The message comes before the frames and is skipped: it may hold data. */
function placeOf({ stack = '', message = '' }) {
  const frames = stack.slice(stack.indexOf(message) + message.length);
  return /^\s+at .*?([^/\\\s()]+:\d+):\d+\)?$/m.exec(frames)?.[1] ?? null;
}

export function logError(error, where) {
  console.log(JSON.stringify({ where, error: error.name, at: placeOf(error) }));
}

/** The answer to a request that threw. Only an error nobody expected is logged. */
export function failFor(error, where) {
  if (error instanceof NotSetUp) return fail('not_set_up');
  if (error instanceof ClickUpError) return fail(error.code, { retryAfter: error.retryAfter });
  logError(error, where);
  return fail('clickup_down');
}

// Answers that are not passed through as they come

export async function parsed(res) {
  try {
    return await res.json();
  } catch {
    throw new ClickUpError('clickup_down', res.status); // the parser's message quotes the answer
  }
}

/** The key may see other workspaces: they stay here. */
export async function ourTeam(res, config) {
  const teams = (await parsed(res))?.teams;
  const team = Array.isArray(teams) ? teams.find((one) => String(one?.id) === config.team) : null;
  if (!team) throw new ClickUpError('clickup_down', res.status);
  return { team };
}

// The sources. `ask` gives {path, query, answer?}, or null when a value is not allowed.

const SOURCES = {
  members: {
    names: [],
    ask: () => ({ path: '/team', answer: ourTeam }),
  },

  timer: {
    names: ['user'],
    ask: ({ user }, config) => (isUser(user)
      ? { path: `/team/${config.team}/time_entries/current`, query: { assignee: user } }
      : null),
  },

  entries: {
    names: ['from', 'to', 'users'],
    ask({ from, to, users }, config) {
      if (!isDay(from) || !isDay(to) || to < from || to > addDays(from, MAX_DAYS - 1)) return null;
      if (!areUsers(users.split(','))) return null;
      return {
        path: `/team/${config.team}/time_entries`,
        query: {
          start_date: dayStart(from) - DAY_MS, // for entries that cross midnight
          end_date: dayStart(addDays(to, 1)) - 1,
          assignee: users,
          include_location_names: 'true',
        },
      };
    },
  },

  list: {
    names: ['key'],
    ask({ key }, config) {
      const list = listByKey(config, key);
      return list ? { path: `/list/${list.id}` } : null;
    },
  },

  tasks: {
    names: ['key', 'page'],
    repeated: 'status',
    ask({ key, page, status }, config) {
      const list = listByKey(config, key);
      if (!list || !isPage(page) || status.length > MAX_STATUSES || !status.every(isStatus)) return null;
      if (list.kind === 'counts' && !status.length) return null; // too long to read whole
      // Approved leave is a closed status.
      const closed = list.kind === 'leave' || list.kind === 'home';
      return {
        path: `/list/${list.id}/task`,
        query: { page, subtasks: 'false', include_closed: closed, 'statuses[]': status },
      };
    },
  },

  changes: {
    names: ['since', 'page'],
    ask({ since, page }, config, now) {
      if (!isRecent(since, now) || !isPage(page)) return null;
      return {
        path: `/team/${config.team}/task`,
        query: {
          page,
          'list_ids[]': config.lists.map((list) => list.id),
          date_updated_gt: since,
          include_closed: 'true',
          subtasks: 'false',
          order_by: 'updated',
        },
      };
    },
  },

  since: {
    names: ['ids'],
    ask(params) {
      const ids = params.ids.split(',');
      if (ids.length > MAX_IDS || !ids.every(isTaskId)) return null;
      if (ids.length > 1) return { path: '/task/bulk_time_in_status/task_ids', query: { task_ids: ids } };
      return { path: `/task/${ids[0]}/time_in_status`, answer: async (res) => ({ [ids[0]]: await parsed(res) }) };
    },
  },
};

/** What a source asks ClickUp: {path, query, answer?}, or null when a value is not allowed. Every value in `params` is text. */
export const requestFor = (name, params, config, now) => SOURCES[name].ask(params, config, now);

/** Not parsed: a full page would take more than the 10 ms of processor time a request has. */
function passOn(res) {
  return new Response(res.body, {
    status: 200,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' },
  });
}

/** What a page's question asks ClickUp: {request, config}, or {refusal}. `search` is its URLSearchParams. */
export function checkRead(env, now, name, search) {
  if (!Object.hasOwn(SOURCES, name)) return { refusal: fail('not_found') };
  const config = readConfig(env);
  const params = takeParams(search, SOURCES[name]);
  const request = params && requestFor(name, params, config, now);
  return request ? { request, config } : { refusal: fail('bad_request') };
}

/** Throws ClickUpError. */
export async function sendRead(env, { request, config }) {
  const res = await clickup(env, 'GET', request.path, { query: request.query });
  return request.answer ? json(200, await request.answer(res, config)) : passOn(res);
}

/** Field by field, so that nothing else in the secret reaches the page. */
function publicConfig({ team, owner, people, fields, lists }) {
  return {
    team,
    owner,
    people,
    fields,
    lists: lists.map(({ key, id, name, kind, waiting }) => ({ key, id, name, kind, waiting })),
  };
}

/** `saved` is null before settings were first saved: then the configured people are shown. */
export function settingsFor(config, saved) {
  return withDefaults(saved ?? { people: Object.fromEntries(config.people.map((id) => [id, { show: true }])) });
}

export async function storeForPage(env, now) {
  const config = readConfig(env);
  const { saved, ...rest } = await readStore(env.DB, { today: cairoDay(now), writesFrom: now - WRITES_MS });
  return json(200, { now, settings: settingsFor(config, saved), config: publicConfig(config), ...rest });
}
