/** PUT /api/settings. Nothing here is logged: the settings hold names and message texts. */

import { validateSettings } from '../../src/rules/settings.js';
import { RULES, trialDayFor } from '../../src/rules/standing.js';
import { cairoDay } from '../../src/rules/time.js';
import { clickup, ClickUpError } from './clickup.js';
import { readConfig } from './config.js';
import { fail, json } from './guard.js';
import { ourTeam, settingsFor } from './read.js';
import { readSettingsRow, saveSettings } from './store.js';

const MAX_BYTES = 64 * 1024;

const refuse = (path, reason) => fail('bad_request', { errors: [{ path, reason }] });

/** {version, settings}, or null when the body is too long or is not JSON. */
async function readBody(request) {
  if (Number(request.headers.get('Content-Length')) > MAX_BYTES) return null;
  const bytes = await request.arrayBuffer();
  if (bytes.byteLength > MAX_BYTES) return null;
  try {
    return JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    return null;
  }
}

/** Without the whole workspace a new person cannot be checked, whatever the cause. */
async function workspaceIds(env, config) {
  try {
    const { team } = await ourTeam(await clickup(env, 'GET', '/team'), config);
    if (Array.isArray(team.members)) return new Set(team.members.map((member) => String(member?.user?.id)));
  } catch (error) {
    if (!(error instanceof ClickUpError)) throw error;
  }
  return null;
}

/** Everything that decides on which days, and when, a rule runs. */
const timesOf = ({ rules, hours, holidays }, rule) => JSON.stringify([
  rules[rule].at, rules[rule].weekday, [...hours.workDays].sort(), holidays.map(({ day }) => day).sort(),
]);

/**
 * The rules whose trial starts with this save, each with its day: those switched on, those that were prepared and are now to
 * send by themselves, and those whose times change before their trial day is over. Otherwise the old trial day could pass
 * without a run, and the next one would write to the team.
 */
function startedRules({ settings: before, trials }, after, now) {
  const today = cairoDay(now);
  const isOn = ({ rules }, rule) => rules.on && rules[rule].on;
  const isStarted = (rule) => {
    if (!isOn(after, rule)) return false;
    const trialDay = trials.find((row) => row.rule === rule)?.day;
    if (!isOn(before, rule) || !trialDay) return true;
    if (before.rules[rule].mode === 'prepared' && after.rules[rule].mode === 'auto') return true;
    return trialDay >= today && timesOf(before, rule) !== timesOf(after, rule);
  };
  return RULES.filter(isStarted).map((rule) => ({ rule, day: trialDayFor(rule, now, after) }));
}

export async function putSettings(request, env, now) {
  const body = await readBody(request);
  if (!body || typeof body !== 'object') return refuse('', 'must be JSON of at most 64 KB');
  if (!Number.isInteger(body.version) || body.version < 0) return refuse('version', 'must be a whole number');
  const checked = validateSettings(body.settings);
  if (!checked.ok) return fail('bad_request', { errors: checked.errors });

  const config = readConfig(env);
  const conflict = ({ saved, version }) => fail('conflict', { settings: settingsFor(config, saved), version });
  const before = await readSettingsRow(env.DB);
  if (before.version !== body.version) return conflict(before);
  const old = settingsFor(config, before.saved);
  const added = Object.keys(checked.value.people).filter((id) => !Object.hasOwn(old.people, id));
  if (added.length) {
    const known = await workspaceIds(env, config);
    if (!known) return fail('clickup_down');
    const strangers = added.filter((id) => !known.has(id));
    if (strangers.length) {
      return fail('bad_request', { errors: strangers.map((id) => ({ path: `people.${id}`, reason: 'is not in the workspace' })) });
    }
  }

  const started = startedRules({ settings: old, trials: before.trials }, checked.value, now);
  const version = await saveSettings(env.DB, checked.value, body.version, { started, today: cairoDay(now) });
  // Another save may have come in between.
  return version === null ? conflict(await readSettingsRow(env.DB)) : json(200, { version });
}
