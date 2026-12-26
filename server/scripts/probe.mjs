#!/usr/bin/env node
/**
 * Answers the open questions about ClickUp (task 3 of the plan), one command per question:
 *   node server/scripts/probe.mjs <limits|fresh|chat|leave|action|overlap|rules> --config <private JSON file outside the repo>
 *
 * The key is typed at a hidden prompt and stays in memory. No file is written. What is printed is statuses, counts and
 * yes/no only: nothing ClickUp sends is ever printed as it came, because the output is pasted in public notes.
 * Every request that is not a GET is built in "The writes" below, and is sent only after a typed "yes".
 */

import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { addDays, dayStart } from '../../src/rules/time.js';
import { isRightChannel, overlapFilter } from '../src/writes.js';

const V2 = 'https://api.clickup.com/api/v2';
const V3 = 'https://api.clickup.com/api/v3';
const TIMEOUT_MS = 15_000;
export const GAP_MS = 1_100; // between two starts: at most 55 requests a minute
const DAY_MS = 86_400_000;
const MAX_PAGES = 30;
const WATCH_MS = 45_000; // how long `fresh` waits for one change to appear
const BEFORE_MS = 5_000; // how far before a step `fresh` asks from

// 9 and 10 January 2035, 04:00 in Cairo: far ahead, so the test never meets real leave.
const LEAVE_START = Date.UTC(2035, 0, 9, 2);
const LEAVE_END = Date.UTC(2035, 0, 10, 2);

/** Ends the command. Its message is printed, so it is always one of our own sentences. */
export class Stop extends Error {}

// ---------------------------------------------------------------- The writes

/** With no user IDs ClickUp opens the chat of the key's owner with themselves. */
export function ownChatRequest(config) {
  return { method: 'POST', url: `${V3}/workspaces/${config.team}/chat/channels/direct_message`, body: {} };
}

export function messageRequest(config, channelId) {
  return {
    method: 'POST',
    url: `${V3}/workspaces/${config.team}/chat/channels/${encodeURIComponent(channelId)}/messages`,
    body: { type: 'message', content_format: 'text/plain', content: 'رسالة تجربة من Lighthouse. مش محتاجة رد.' },
  };
}

/** The assignee and the supervisor are both the owner. */
export function createLeaveRequest(config, { status, typeId, withSupervisor = true }) {
  const { fields } = config;
  const owner = Number(config.owner);
  const custom = [
    { id: fields.leaveStart, value: LEAVE_START },
    { id: fields.leaveEnd, value: LEAVE_END },
    { id: fields.leaveType, value: typeId },
  ];
  if (withSupervisor) custom.push({ id: fields.supervisor, value: { add: [owner] } });
  return {
    method: 'POST',
    url: `${V2}/list/${leaveList(config).id}/task`,
    body: { name: 'Lighthouse test', assignees: [owner], status, custom_fields: custom },
  };
}

export function supervisorRequest(config, taskId) {
  return {
    method: 'POST',
    url: `${V2}/task/${encodeURIComponent(taskId)}/field/${config.fields.supervisor}`,
    body: { value: { add: [Number(config.owner)] } },
  };
}

export function statusRequest(taskId, status) {
  return { method: 'PUT', url: `${V2}/task/${encodeURIComponent(taskId)}`, body: { status } };
}

// ----------------------------------------------------------------- The reads

/** A list in `query` repeats its name. */
function get(address, query = {}) {
  const url = new URL(address);
  for (const [name, value] of Object.entries(query)) {
    for (const one of [].concat(value)) url.searchParams.append(name, one);
  }
  return { method: 'GET', url: url.href };
}

const taskRequest = (taskId) => get(`${V2}/task/${encodeURIComponent(taskId)}`);
const channelsRequest = (config) => get(`${V3}/workspaces/${config.team}/chat/channels`, { limit: 100 });
const timersRequest = (config, users) => get(`${V2}/team/${config.team}/time_entries/current`, { assignee: users.join(',') });
const entriesRequest = (config, user, from, to) => get(`${V2}/team/${config.team}/time_entries`, {
  assignee: user, start_date: from, end_date: to,
});
/** Yesterday and today in Cairo, for several people, as the server's `entries` source asks. */
function teamEntriesRequest(config, users, now, { withEnd = true } = {}) {
  const today = cairoDay(now);
  return get(`${V2}/team/${config.team}/time_entries`, {
    assignee: users.join(','),
    start_date: dayStart(addDays(today, -1)),
    ...(withEnd && { end_date: dayStart(addDays(today, 1)) - 1 }),
    include_location_names: 'true',
  });
}
/** The first page of the server's `changes` source. A test compares the two. */
const changesRequest = (config, since) => get(`${V2}/team/${config.team}/task`, {
  page: 0, 'list_ids[]': config.lists.map((list) => list.id), date_updated_gt: since,
  include_closed: 'true', subtasks: 'false', order_by: 'updated',
});
const changedRequest = (listId, since, page) => get(`${V2}/list/${listId}/task`, {
  date_updated_gt: since, order_by: 'updated', include_closed: 'true', page,
});
const leaveOfRequest = (config, users, page, more = {}) => get(`${V2}/list/${leaveList(config).id}/task`, {
  'assignees[]': users, include_closed: 'true', page, ...more,
});

/** The server's own overlap read: leave whose first day is from 366 days before `from` to 61 days after `to` (ms). */
function overlapRequest(config, user, from, to, page) {
  const filter = overlapFilter(config, { from: cairoDay(from), to: cairoDay(to) });
  return leaveOfRequest(config, [user], page, { subtasks: 'false', custom_fields: filter });
}

const leaveList = (config) => config.lists.find((list) => list.kind === 'leave');

// ------------------------------------------------------------------- Sending

/**
 * One request, tried once. The answer is { status, ok, data, limit, remaining, reset, date, bytes, ms }; status is null
 * when no answer came. `date` is ClickUp's own clock in ms, in whole seconds, or null.
 * The original error is dropped, because it may hold the address.
 */
export function makeSend(key, pause = (ms) => new Promise((done) => { setTimeout(done, ms); })) {
  let nextStart = 0;
  return async ({ method, url, body }) => {
    const wait = Math.max(0, nextStart - Date.now());
    nextStart = Date.now() + wait + GAP_MS;
    await pause(wait);

    const headers = { Authorization: key };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const began = performance.now();
    let res;
    try {
      res = await fetch(url, {
        method, headers, body: body && JSON.stringify(body), redirect: 'manual', signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch {
      return {
        status: null, ok: false, data: null, limit: null, remaining: null, reset: null, date: null, bytes: 0, ms: performance.now() - began,
      };
    }
    const text = await res.text().catch(() => '');
    return {
      status: res.status,
      ok: res.ok,
      data: parsed(text),
      limit: res.headers.get('x-ratelimit-limit'),
      remaining: res.headers.get('x-ratelimit-remaining'),
      reset: res.headers.get('x-ratelimit-reset'),
      date: Date.parse(res.headers.get('date') ?? '') || null,
      bytes: Buffer.byteLength(text),
      ms: performance.now() - began,
    };
  };
}

function parsed(text) {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

// ------------------------------------------------------------------ Printing

const yesNo = (value) => (value ? 'نعم' : 'لا');

/** The status and ClickUp's own error code. Anything that does not look exactly like such a code is left out. */
export function resultLine(label, { status, ok, data }) {
  if (status === null) return `${label}: مفيش رد`;
  const code = !ok && typeof data?.ECODE === 'string' && /^[A-Z]{2,20}_\d{1,4}$/.test(data.ECODE) ? ` ${data.ECODE}` : '';
  return `${label}: ${status}${code}`;
}

const wholeNumber = (text) => (/^\d{1,7}$/.test(text ?? '') ? text : 'مش موجود');

// ----------------------------------------------------- What the commands share

/** A read the command cannot go on without. */
async function mustRead({ send }, label, request) {
  const answer = await send(request);
  if (!answer.ok || !answer.data) throw new Stop(resultLine(label, answer));
  return answer.data;
}

async function readPages(tools, label, requestOf) {
  const all = [];
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const { tasks, last_page: last } = await mustRead(tools, label, requestOf(page));
    if (!Array.isArray(tasks)) throw new Stop(`${label}: الرد ناقص`);
    all.push(...tasks);
    if (last === true || !tasks.length) return all;
  }
  throw new Stop(`${label}: الصفحات أكتر من ${MAX_PAGES}، مش هكمل`);
}

const saidYes = async ({ ask }) => (await ask('للموافقة اكتب yes واضغط Enter، ولأي حاجة تانية اضغط Enter بس:')).toLowerCase() === 'yes';

/** After a lost answer or a 5xx nobody knows whether the write happened. */
const isUnknown = ({ status }) => status === null || status >= 500;

const isId = (value) => typeof value === 'string' && /^[\w-]{1,80}$/.test(value);
const fieldOf = (task, id) => (Array.isArray(task?.custom_fields) ? task.custom_fields.find((field) => field?.id === id) : undefined);
const hasUser = (people, user) => Array.isArray(people) && people.some((person) => String(person?.id) === user);
const sameText = (a, b) => typeof a === 'string' && a.trim().toLowerCase() === b.trim().toLowerCase();
const entriesOf = ({ data }) => [data?.data ?? []].flat();
const isRead = ({ ok, data }) => ok && data !== null;

/** The person's running timer, from an answer of `time_entries/current`. */
const timerOf = (answer, user) => entriesOf(answer).find((entry) => String(entry?.user?.id) === user && entry.id != null);
/** The same entry, of the same person, with a duration that passes. A running timer has a negative one. */
const hasEntry = (answer, user, id, isRight) => entriesOf(answer).some((entry) => String(entry?.id) === id
  && String(entry?.user?.id) === user && isRight(Number(entry.duration ?? NaN)));

// ---------------------------------------------------------------- limits (4)

async function limits({ config, say, send: sendOne }) {
  const good = []; // the headers of the normal answers, in order
  const send = async (request) => {
    const answer = await sendOne(request);
    if (answer.ok) good.push({ remaining: answer.remaining, reset: answer.reset, at: Date.now() });
    return answer;
  };

  const running = [];
  let failed = 0;
  let limit = null;
  for (const user of config.people) {
    const answer = await send(timersRequest(config, [user]));
    limit = answer.limit ?? limit;
    const timer = timerOf(answer, user);
    if (!answer.ok) failed += 1;
    else if (timer) running.push({ user, id: String(timer.id), timer });
  }
  const together = await send(timersRequest(config, config.people));
  const found = running.filter(({ user }) => timerOf(together, user)).length;

  const now = Date.now();
  const ranged = await send(teamEntriesRequest(config, config.people, now));
  const openEnded = await send(teamEntriesRequest(config, config.people, now, { withEnd: false }));
  const compared = await stillRunning({ config, send }, running, [ranged, openEnded].filter(isRead));

  say(`حد الطلبات في الدقيقة (x-ratelimit-limit): ${wholeNumber(together.limit ?? limit)}`);
  say(`طلب لكل شخص: ${config.people.length} طلب، فشل منهم ${failed}`);
  say(`تايمرات شغالة دلوقتي: ${running.length}`);
  say(resultLine('طلب واحد لكل الناس', together));
  if (running.length < 2) say(`طلب واحد يكفي الكل: ${TOO_FEW}`);
  else {
    say(`رجع منهم في الطلب الواحد: ${found}`);
    say(`طلب واحد يكفي الكل: ${yesNo(together.ok && found === running.length)}`);
  }

  say('');
  say('هل طلب time_entries واحد بيرجع التايمرات الشغالة كمان؟');
  say(`تايمرات اتغيرت أو ما اتأكدناش منها، فسبناها بره المقارنة: ${running.length - compared.length}`);
  say(`تايمرات في المقارنة: ${compared.length}`);
  say(`منها من غير مهمة: ${compared.filter(({ timer }) => !hasTask(timer)).length}`);
  say(`منها بدأت قبل النهارده: ${compared.filter(({ timer }) => Number(timer.start ?? NaN) < dayStart(cairoDay(now))).length}`);
  sayWhatCameBack(say, 'time_entries بتاريخ نهاية', ranged, compared);
  say(`حجم الرد بتاريخ نهاية: ${ranged.ok ? `${(ranged.bytes / 1024).toFixed(1)} كيلوبايت` : 'مش معروف'}`);
  sayWhatCameBack(say, 'time_entries من غير تاريخ نهاية', openEnded, compared);

  say('');
  sayHeaders(say, good);
}

const TOO_FEW = 'مش معروف. جرب تاني لما يكون فيه تايمرين شغالين على الأقل';
const hasTask = (entry) => entry.task?.id != null;
const isBack = (answer, { user, id }) => hasEntry(answer, user, id, (duration) => duration < 0);

/** Without the timers that were missing from an answer because they stopped or changed in between. */
async function stillRunning({ config, send }, running, answers) {
  const still = [];
  for (const one of running) {
    if (!answers.every((answer) => isBack(answer, one))) {
      const again = await send(timersRequest(config, [one.user]));
      if (!isRead(again) || String(timerOf(again, one.user)?.id) !== one.id) continue;
    }
    still.push(one);
  }
  return still;
}

function sayWhatCameBack(say, label, answer, compared) {
  say(resultLine(label, answer));
  const enough = `${label}، طلب واحد يكفي`;
  if (!isRead(answer)) return say(`${enough}: مش معروف، الطلب نفسه فشل`);
  const back = compared.filter((one) => isBack(answer, one)).length;
  say(`${label}، رجع شغال: ${back} من ${compared.length}`);
  return say(`${enough}: ${compared.length < 2 ? TOO_FEW : yesNo(back === compared.length)}`);
}

/** A reset that stays, or jumps by about 60, is a fixed minute. One that moves as much as the time that passed is sliding. */
function sayHeaders(say, good) {
  const isNumber = (text) => /^\d{1,13}$/.test(text ?? '');
  const resets = good.filter(({ reset }) => isNumber(reset));
  say(`x-ratelimit-remaining موجود: ${yesNo(good.some(({ remaining }) => isNumber(remaining)))}`);
  say(`x-ratelimit-reset موجود: ${yesNo(resets.length > 0)}`);
  const label = 'x-ratelimit-reset اتحرك بين أول وآخر طلب';
  if (resets.length < 2) return say(`${label}: مش معروف`);
  const [first, last] = [resets[0], resets.at(-1)];
  const moved = Number(last.reset) - Number(first.reset);
  return say(`${label}: ${yesNo(moved !== 0)}، ${moved} ثانية في مدة ${Math.round((last.at - first.at) / 1000)} ثانية`);
}

// ------------------------------------------- fresh (how soon a change appears)

const FRESH_STEPS = [
  { name: 'تشغيل التايمر', todo: 'شغل التايمر على المهمة الأولى' },
  { name: 'نقل التايمر', todo: 'شغل التايمر على المهمة التانية من غير ما توقف الأول', needsSecond: true, endsTimer: true },
  { name: 'وقف التايمر', todo: 'وقف التايمر', endsTimer: true },
  { name: 'تغيير الحالة', todo: 'غير حالة المهمة الأولى', toPutBack: true },
  { name: 'تغيير Current Action', todo: 'غير Current Action (أو أي خانة تانية) في المهمة الأولى', toPutBack: true },
  { name: 'إضافة تعليق', todo: 'اكتب تعليق على المهمة الأولى' },
];

async function fresh(tools) {
  const { config, ask, say } = tools;
  // ClickUp's clock against this computer's. Its Date header is cut to whole seconds and arrives late, so every answer
  // puts it a little behind, and the answer that puts it least behind is the nearest.
  let ahead = -Infinity;
  const send = async (request) => {
    const answer = await tools.send(request);
    if (answer.date !== null) ahead = Math.max(ahead, answer.date - Date.now());
    return answer;
  };
  const reading = { config, say, send, clickupNow: () => Date.now() + ahead };

  say('هنشوف التغيير بيظهر بعد قد إيه. محتاج مهمة تجربة (والأحسن اتنين) في القوايم المتابعة. الأداة بتقرا بس، ومش بتغير حاجة.');
  say('إنت اللي بتغير بإيدك في ClickUp: في كل خطوة اضغط Enter الأول، وبعدها غير على طول. ولو عايز تعدي الخطوة اكتب s واضغط Enter.');

  // Hidden, because the screen is copied into public notes.
  const first = await ask('الصق رابط مهمة التجربة أو رقمها (مش هيظهر) واضغط Enter:', { hidden: true });
  const tasks = [await readTestTask(reading, first)];
  const second = await ask('الصق رابط المهمة التانية (مش هيظهر)، أو اضغط Enter بس لو مفيش:', { hidden: true });
  if (second) tasks.push(await readTestTask(reading, second));
  if (tasks[0].id === tasks[1]?.id) throw new Stop('المهمتين دول نفس المهمة. شغل الأمر تاني بمهمتين مختلفتين.');
  if (ahead === -Infinity) throw new Stop('ClickUp ما بعتش الوقت بتاعه، فمش هعرف أقيس.');

  const results = [];
  let toPutBack = false;
  try {
    for (const step of FRESH_STEPS) {
      say('');
      if (step.needsSecond && tasks.length < 2) {
        say(`${step.name}: اتعدت، محتاجة مهمة تانية`);
        continue;
      }
      // Read before the question, while the timer that is about to end is surely the one running.
      const timer = step.endsTimer ? timerOf(await send(timersRequest(config, [config.owner])), config.owner) : undefined;
      const reply = await ask(`${step.name}: اضغط Enter، وبعدها على طول ${step.todo}:`);
      if (['s', 'س'].includes(reply.toLowerCase())) {
        say(`${step.name}: اتعدت`);
        continue;
      }
      toPutBack ||= Boolean(step.toPutBack);
      results.push(await watchStep(reading, step, tasks, timer && String(timer.id)));
    }
  } finally {
    // Also after Ctrl+C.
    if (toPutBack) say('دلوقتي رجع الحالة وCurrent Action زي ما كانوا، بإيدك في ClickUp.');
  }
  say('');
  sayFreshSummary(say, results);
}

/** A task the changes source can return, as { id, seen }: `seen` is the last date_updated we know of. */
async function readTestTask(tools, text) {
  const { config } = tools;
  const label = 'قراءة مهمة التجربة';
  const id = text.split(/[?#]/)[0].split('/').filter(Boolean).at(-1);
  if (!isId(id)) throw new Stop('ده مش شكل رابط مهمة أو رقمها.');
  // Only a custom ID has a dash, and ClickUp wants to be told.
  const request = id.includes('-')
    ? get(`${V2}/task/${encodeURIComponent(id)}`, { custom_task_ids: 'true', team_id: config.team })
    : taskRequest(id);
  const task = await mustRead(tools, label, request);
  if (!config.lists.some((list) => list.id === String(task.list?.id))) throw new Stop('المهمة دي مش في القوايم المتابعة.');
  if (task.parent) throw new Stop('دي مهمة فرعية، والمهام الفرعية مش بترجع مع اللي اتغير. اختار مهمة عادية.');
  const seen = Number(task.date_updated ?? NaN);
  if (!isId(task.id) || !Number.isSafeInteger(seen)) throw new Stop(`${label}: الرد ناقص`);
  return { id: task.id, seen };
}

/**
 * Asks for changes until one of the test tasks appears, and for at most WATCH_MS. When a timer ends in the step, its reads
 * take turns with these at the same pace, so there the seconds are a little less exact.
 * Gives { name, moved, appeared, delay }: `moved` and `delay` are null when not known.
 */
async function watchStep({ config, say, send, clickupNow }, step, tasks, timerId) {
  const { owner } = config;
  const start = clickupNow();
  const until = Date.now() + WATCH_MS;
  /** The times of the changes made since the step began. Another person's task is not looked at. */
  const takeNew = (found) => tasks.flatMap((task) => {
    const updated = Number(found.find((one) => one?.id === task.id)?.date_updated ?? NaN);
    if (!(updated > start && updated > task.seen)) return [];
    task.seen = updated;
    return [updated];
  });

  let appeared = null; // { delay }, in seconds, or null seconds when that answer had no Date
  let answered = 0;
  let failed = 0;
  let listed = timerId ? 'waiting' : null; // whether the ended entry was in time_entries; null is not known
  for (let round = 0; round < WATCH_MS / GAP_MS && Date.now() + GAP_MS <= until; round += 1) {
    if (!appeared) {
      const answer = await send(changesRequest(config, start - BEFORE_MS));
      if (isRead(answer)) answered += 1;
      else failed += 1;
      const times = isRead(answer) ? takeNew([answer.data.tasks ?? []].flat()) : [];
      if (times.length) {
        appeared = { delay: answer.date === null ? null : Math.max(0, Math.round((answer.date - Math.min(...times)) / 1000)) };
      }
    }
    if (listed === 'waiting') {
      const current = await send(timersRequest(config, [owner]));
      if (isRead(current) && String(timerOf(current, owner)?.id) !== timerId) {
        const entries = await send(teamEntriesRequest(config, [owner], Date.now()));
        listed = isRead(entries) ? hasEntry(entries, owner, timerId, (duration) => duration >= 0) : null;
      }
    }
    if (appeared && listed !== 'waiting') break;
  }

  let moved = true;
  const label = `${step.name}، ظهر مع اللي اتغير`;
  if (appeared) {
    say(`${label}: نعم، بعد ${appeared.delay === null ? 'وقت مش معروف' : `حوالي ${appeared.delay} ثانية`}`);
  } else {
    say(`${label}: ${answered ? `لا، في ${WATCH_MS / 1000} ثانية` : 'مش معروف، الطلبات فشلت'}`);
    // The task itself tells a change that is late from one that never moves date_updated.
    const answers = [];
    for (const { id } of tasks) answers.push(await send(taskRequest(id)));
    if (!takeNew(answers.filter(isRead).map(({ data }) => data)).length) moved = answers.every(isRead) ? false : null;
    say(`${step.name}، date_updated اتحرك في المهمة نفسها: ${moved === null ? 'مش معروف' : yesNo(moved)}`);
  }
  if (failed) say(`${step.name}، طلبات فشلت: ${failed}`);
  if (step.endsTimer) {
    const listedLine = `${step.name}، الوقت اللي خلص كان في time_entries أول ما التايمر اتغير`;
    if (!timerId) say(`${listedLine}: مش معروف، ما لقيتش تايمر شغال قبل الخطوة`);
    else if (listed === 'waiting') say(`${listedLine}: مش معروف، التايمر ما اتغيرش`);
    else say(`${listedLine}: ${listed === null ? 'مش معروف' : yesNo(listed)}`);
  }
  return { name: step.name, moved, appeared: appeared !== null, delay: appeared?.delay ?? null };
}

function sayFreshSummary(say, results) {
  const namesOf = (isRight) => results.filter(isRight).map(({ name }) => name).join('، ') || 'مفيش';
  const delays = results.map(({ delay }) => delay).filter((delay) => delay !== null);
  const parts = [
    `أطول تأخير: ${delays.length ? `حوالي ${Math.max(...delays)} ثانية` : 'مش معروف'}`,
    `date_updated اتحرك مع: ${namesOf(({ moved }) => moved === true)}`,
    `وما اتحركش مع: ${namesOf(({ moved }) => moved === false)}`,
  ];
  if (results.some(({ moved }) => moved === null)) parts.push(`ومش معروف مع: ${namesOf(({ moved }) => moved === null)}`);
  if (results.some(({ moved, appeared }) => moved && !appeared)) {
    parts.push(`واتحرك بس ما ظهرش في ${WATCH_MS / 1000} ثانية: ${namesOf(({ moved, appeared }) => moved && !appeared)}`);
  }
  say(`الخلاصة: ${parts.join('. ')}.`);
}

// ------------------------------------------------------------ chat (2 and 6)

async function chat(tools) {
  const { config, say, send } = tools;
  const channels = await send(channelsRequest(config));
  say(resultLine('قراءة قنوات الشات', channels));
  if (channels.ok) say(`عدد القنوات في أول صفحة: ${entriesOf(channels).length}`);

  say('');
  say('هفتح الشات بتاعك إنت مع نفسك في ClickUp، وأبعت فيه رسالة تجربة واحدة. محدش غيرك هيشوفها.');
  if (!(await saidYes(tools))) return say('تمام، مفيش حاجة اتبعتت.');

  const opened = await send(ownChatRequest(config));
  say(resultLine('فتح الشات بتاعك', opened));
  if (!opened.ok) throw new Stop('الشات بتاعك ما اتفتحش، فمفيش رسالة اتبعتت.');
  // As sendMessage in writes.js reads it.
  const channel = opened.data?.data;
  if (!isRightChannel(channel, new Set([config.owner]))) {
    throw new Stop('ClickUp رد، بس شكل الشات أو الناس اللي فيه مش زي ما Lighthouse مستني، فمفيش رسالة اتبعتت. ابعت الجملة دي للمدير قبل أول رسالة حقيقية.');
  }

  const message = await send(messageRequest(config, channel.id));
  say(resultLine('إرسال الرسالة', message));
  if (isUnknown(message)) throw new Stop('مش معروف الرسالة وصلت ولا لأ. بص في الشات بتاعك في ClickUp قبل ما تجرب تاني.');
  if (!message.ok) throw new Stop('الرسالة ما اتبعتتش.');
  say('الرسالة اتبعتت. بص على موبايلك: جالك إشعار بيها؟ اكتب الإجابة للمدير.');
}

// ----------------------------------------------------------------- leave (3)

const cairoDay = (ms) => new Date(Number(ms)).toLocaleDateString('en-CA', { timeZone: 'Africa/Cairo' });
const hasSupervisor = (config, task) => hasUser(fieldOf(task, config.fields.supervisor)?.value, config.owner);

function sayWhatWasSaved({ config, say }, task, { status, typeId }) {
  const { fields } = config;
  const sameDay = (id, ms) => cairoDay(fieldOf(task, id)?.value) === cairoDay(ms);
  const type = fieldOf(task, fields.leaveType);
  const option = [type?.type_config?.options ?? []].flat().find((one) => one?.id === typeId);
  const typeSaved = type?.value !== undefined && [typeId, option?.orderindex].includes(type.value);
  say(`الحالة اتحفظت: ${yesNo(sameText(task.status?.status, status))}`);
  say(`الشخص اتحفظ: ${yesNo(hasUser(task.assignees, config.owner))}`);
  say(`أول يوم اتحفظ: ${yesNo(sameDay(fields.leaveStart, LEAVE_START))}`);
  say(`آخر يوم اتحفظ: ${yesNo(sameDay(fields.leaveEnd, LEAVE_END))}`);
  say(`النوع اتحفظ: ${yesNo(typeSaved)}`);
  say(`المشرف اتحفظ مع الإنشاء: ${yesNo(hasSupervisor(config, task))}`);
}

/** The status names and the type option, read from the list itself. */
async function readLeaveChoices(tools) {
  const { config } = tools;
  const address = `${V2}/list/${leaveList(config).id}`;
  const list = await mustRead(tools, 'قراءة قائمة الإجازات', get(address));
  const { fields } = await mustRead(tools, 'قراءة خانات الإجازات', get(`${address}/field`));
  const nameOf = (wanted) => [list.statuses ?? []].flat().find((one) => sameText(one?.status, wanted))?.status;
  const options = [fieldOf({ custom_fields: fields }, config.fields.leaveType)?.type_config?.options ?? []].flat();
  const choices = {
    approved: nameOf('approved'),
    rejected: nameOf('rejected'),
    typeId: (options.find((option) => sameText(option?.name, 'Other')) ?? options[0])?.id,
  };
  if (!choices.approved || !choices.rejected || !choices.typeId) {
    throw new Stop('مش لاقي حالة الموافقة أو الرفض أو أنواع الإجازة في القائمة. مفيش حاجة اتعملت.');
  }
  return choices;
}

/** The new task's ID, or null when the owner stopped after a refusal. */
async function createLeave(tools, choices) {
  const { config, say, send } = tools;
  const wanted = { status: choices.approved, typeId: choices.typeId };
  let created = await send(createLeaveRequest(config, wanted));
  say(resultLine('إنشاء الطلب', created));

  // A 400 is a clear refusal, so nothing exists yet. A lost answer never gets here.
  if (created.status === 400) {
    say('ClickUp رفض الطلب. ممكن السبب خانة المشرف. أقدر أعمل نفس الطلب من غير المشرف، وبعدها أضيفه لوحده.');
    if (!(await saidYes(tools))) return null;
    created = await send(createLeaveRequest(config, { ...wanted, withSupervisor: false }));
    say(resultLine('إنشاء الطلب من غير المشرف', created));
  }

  if (!created.ok && !isUnknown(created)) throw new Stop('الطلب ما اتعملش.');
  if (!created.ok || !isId(created.data?.id)) {
    throw new Stop('مش معروف الطلب اتعمل ولا لأ. افتح قائمة الإجازات في ClickUp، ولو لقيت Lighthouse test ارفضه بإيدك. ما تجربش تاني قبلها.');
  }
  return created.data.id;
}

async function leave(tools) {
  const { config, say, send } = tools;
  const choices = await readLeaveChoices(tools);

  say('هعمل طلب إجازة واحد باسمك إنت، يومي 9 و10 يناير 2035، بحالة موافق عليه.');
  say('هقراه وأتأكد إنه اتحفظ صح. لو المشرف ناقص هضيفه (إنت المشرف). وبعدها هحول الطلب لمرفوض.');
  say('ممكن يوصلك إشعار من ClickUp بالطلب ده، وده طبيعي.');
  if (!(await saidYes(tools))) return say('تمام، مفيش حاجة اتعملت.');

  const taskId = await createLeave(tools, choices);
  if (taskId === null) return say('تمام، وقفت. مفيش طلب اتعمل.');

  // Whatever happens from here, the command goes on to the rejection.
  const saved = await send(taskRequest(taskId));
  say(resultLine('قراءة الطلب', saved));
  if (saved.ok && saved.data) {
    sayWhatWasSaved(tools, saved.data, { status: choices.approved, typeId: choices.typeId });
    if (!hasSupervisor(config, saved.data)) {
      say(resultLine('إضافة المشرف لوحده', await send(supervisorRequest(config, taskId))));
      const again = await send(taskRequest(taskId));
      say(`المشرف اتحفظ بالطلب التاني: ${again.ok ? yesNo(hasSupervisor(config, again.data)) : 'مش معروف'}`);
    }
  }

  say(resultLine('تحويل الطلب لمرفوض', await send(statusRequest(taskId, choices.rejected))));
  const last = await send(taskRequest(taskId));
  const rejected = last.ok && sameText(last.data?.status?.status, choices.rejected);
  say(`الطلب بقى مرفوض: ${last.ok ? yesNo(rejected) : 'مش معروف'}`);
  if (!rejected) say('افتح الطلب Lighthouse test في قائمة الإجازات في ClickUp، ولو مش مرفوض ارفضه بإيدك.');
}

// ------------------------------------------------- action (a changed action)

async function action(tools) {
  const { config, ask, say } = tools;
  const label = 'قراءة الخدمة';
  say('هنشوف ClickUp بياخد باله لما خانة Current Action تتغير لوحدها. أنا هقرا بس، وإنت اللي هتغير وترجع بإيدك.');
  say('اختار خدمة واحدة ينفع تغيرها دقيقة.');
  if (!(await saidYes(tools))) return say('تمام، وقفت.');

  // Hidden, because the screen is copied into public notes.
  const taskId = await ask('الصق رقم الخدمة (مش هيظهر) واضغط Enter:', { hidden: true });
  if (!isId(taskId)) throw new Stop('ده مش شكل رقم خدمة. الرقم هو آخر جزء في رابط الخدمة.');
  const actionOf = (task) => JSON.stringify(fieldOf(task, config.fields.action)?.value ?? null);

  const before = await mustRead(tools, label, taskRequest(taskId));
  const list = config.lists.find(({ id, kind }) => kind === 'services' && id === String(before.list?.id));
  if (!list) throw new Stop('المهمة دي مش في قوايم الخدمات.');
  const since = Number(before.date_updated);
  if (!Number.isSafeInteger(since)) throw new Stop(`${label}: وقت آخر تعديل مش موجود`);

  say('افتكر القيمة اللي في Current Action دلوقتي، وبعدها غيرها في ClickUp. ما تغيرش أي حاجة تانية.');
  try {
    await ask('لما تخلص اضغط Enter:');
    const after = await mustRead(tools, label, taskRequest(taskId));
    const changed = actionOf(after) !== actionOf(before);
    say(`الخانة اتغيرت: ${yesNo(changed)}`);
    if (changed) {
      const tasks = await readPages(tools, 'قراءة اللي اتغير', (page) => changedRequest(list.id, since, page));
      say(`وقت آخر تعديل اتحرك: ${yesNo(Number(after.date_updated) > since)}`);
      say(`الخدمة رجعت مع اللي اتغير (date_updated_gt): ${yesNo(tasks.some((task) => task?.id === before.id))}`);
    } else say('شغل الأمر تاني، وغير الخانة قبل ما تضغط Enter.');
  } finally {
    // Also after a failure or Ctrl+C: the service must not stay with the wrong action.
    say('دلوقتي رجع Current Action زي ما كانت، بإيدك في ClickUp.');
  }
  await ask('لما ترجعها اضغط Enter:');
  const last = await mustRead(tools, label, taskRequest(taskId));
  say(`الخانة رجعت زي الأول: ${yesNo(actionOf(last) === actionOf(before))}`);
}

// ----------------------------------------------- overlap (the overlap search)

async function overlap(tools) {
  const { config, say } = tools;
  const datesOf = (task) => [config.fields.leaveStart, config.fields.leaveEnd]
    .map((id) => Number(fieldOf(task, id)?.value ?? NaN));
  const startsIn = (task, from, to) => {
    const [start] = datesOf(task);
    return start >= from && start <= to;
  };
  const isClosed = (task) => task?.status?.type === 'closed';

  // A real request to look for, closed if possible: approved leave is closed in ClickUp. The earliest, so that later ones
  // are there to be left out.
  const { tasks } = await mustRead(tools, 'قراءة الإجازات', leaveOfRequest(config, config.people, 0));
  const usable = [tasks ?? []].flat().filter((task) => datesOf(task).every(Number.isFinite)
    && config.people.some((user) => hasUser(task.assignees, user)))
    .sort((a, b) => datesOf(a)[0] - datesOf(b)[0]);
  const sample = usable.find(isClosed) ?? usable[0];
  if (!sample) throw new Stop('مفيش طلب إجازة بتاريخين أجرب عليه.');
  const user = config.people.find((one) => hasUser(sample.assignees, one));
  const [from, to] = datesOf(sample);

  const all = await readPages(tools, 'قراءة كل إجازات الشخص', (page) => leaveOfRequest(config, [user], page));
  const found = await readPages(tools, 'البحث بالتاريخ', (page) => overlapRequest(config, user, from, to, page));
  const foundIds = new Set(found.map((task) => task?.id));
  const expected = all.filter((task) => startsIn(task, from - 366 * DAY_MS, to + 60 * DAY_MS));
  const missing = expected.filter((task) => !foundIds.has(task.id)).length;
  // The search is one day wider, and ClickUp may compare whole days: two days is still a good answer.
  const outside = found.filter((task) => !startsIn(task, from - 368 * DAY_MS, to + 62 * DAY_MS)).length;

  say(`كل طلبات الشخص: ${all.length}`);
  say(`المفروض يرجع: ${expected.length}، منهم مقفول ${expected.filter(isClosed).length}`);
  say(`رجع: ${found.length}، ناقص ${missing}، وبره التواريخ ${outside}`);
  if (all.length === expected.length) return say('البحث شغال صح: مش معروف. كل طلبات الشخص جوه فترة البحث، فالتجربة مش كفاية');
  say(`البحث شغال صح: ${yesNo(expected.length > 0 && missing === 0 && outside === 0)}`);
}

// ----------------------------------------------------------------- rules (7)

/** A rule makes three reads and two chat requests per person. Here the chat ones are replaced by reads. */
async function rules({ config, say, send }) {
  const now = Date.now();
  const perPerson = [];
  let failed = 0;
  for (const user of config.people) {
    const requests = [
      timersRequest(config, [user]),
      entriesRequest(config, user, now - DAY_MS, now),
      overlapRequest(config, user, now - DAY_MS, now, 0),
      channelsRequest(config),
      channelsRequest(config),
    ];
    let ms = 0;
    for (const request of requests) {
      const answer = await send(request);
      if (!answer.ok) failed += 1;
      ms += answer.ms;
    }
    perPerson.push(ms);
  }
  const total = perPerson.reduce((sum, ms) => sum + ms, 0);
  const seconds = (ms) => (ms / 1000).toFixed(1);
  say(`عدد الناس: ${perPerson.length}، عدد الطلبات: ${perPerson.length * 5}، فشل منهم ${failed}`);
  say(`وقت الفريق كله بالثواني: ${seconds(total)} (من غير وقت الانتظار بين الطلبات)`);
  say(`أبطأ شخص بالثواني: ${seconds(Math.max(...perPerson))}`);
}

export const COMMANDS = { limits, fresh, chat, leave, action, overlap, rules };

// ---------------------------------------------------------- What is typed in

/** Asks one question at a time, key by key, so that a hidden answer never reaches the screen. */
export function makeAsk(input, output) {
  return (question, { hidden = false } = {}) => new Promise((done, stop) => {
    if (!input.isTTY) {
      stop(new Stop('شغل الأمر من نافذة PowerShell عادية.'));
      return;
    }
    let text = '';
    const finish = (settle, value) => {
      input.off('data', onData);
      input.setRawMode(false);
      input.pause();
      output.write('\n');
      settle(value);
    };
    function onData(chunk) {
      // Arrow keys, and the marks some terminals put around pasted text, are not part of the answer.
      for (const char of chunk.replace(/\u001b(\[[0-9;?]*[A-Za-z~]|O[A-Z])/g, '')) {
        if (char === '\u0003') return finish(stop, new Stop('وقفت.'));
        if (char === '\r' || char === '\n') return finish(done, text.trim());
        if (char === '\u007f' || char === '\b') {
          if (text && !hidden) output.write('\b \b');
          text = text.slice(0, -1);
        } else if (char >= ' ') {
          text += char;
          if (!hidden) output.write(char);
        }
      }
      return undefined;
    }
    output.write(`${question} `);
    input.setRawMode(true);
    input.setEncoding('utf8');
    input.on('data', onData);
    input.resume();
  });
}

function realPath(path) {
  try {
    return realpathSync.native(path);
  } catch {
    return resolve(path); // it does not exist
  }
}

function isInsideRepo(path) {
  const fromRepo = relative(realPath(join(import.meta.dirname, '../..')), path);
  if (!fromRepo.startsWith('..') && !isAbsolute(fromRepo)) return true;
  for (let folder = dirname(path); ; folder = dirname(folder)) {
    if (existsSync(join(folder, '.git'))) return true;
    if (folder === dirname(folder)) return false;
  }
}

/** The same JSON as the CLICKUP_CONFIG secret. Its content is never quoted in an error. */
export function readPrivateConfig(givenPath) {
  const path = realPath(givenPath);
  if (isInsideRepo(path)) throw new Stop('الملف الخاص جوه المستودع. انقله لفولدر بره المشروع وجرب تاني.');
  let config;
  try {
    config = JSON.parse(readFileSync(path, 'utf8').replace(/^\ufeff/, ''));
  } catch {
    throw new Stop('مش عارف أقرا الملف الخاص. اتأكد من المكان، وإن المحتوى منسوخ كامل.');
  }
  const isNumber = (value) => typeof value === 'string' && /^\d+$/.test(value);
  const fields = ['action', 'leaveStart', 'leaveEnd', 'leaveType', 'supervisor'];
  const lists = Array.isArray(config?.lists) ? config.lists : [];
  const isGood = isNumber(config?.team) && isNumber(config.owner)
    && Array.isArray(config.people) && config.people.length > 0 && config.people.every(isNumber)
    && fields.every((name) => isId(config.fields?.[name]))
    && lists.every((list) => isNumber(list?.id)) && leaveList({ lists });
  if (!isGood) throw new Stop('الملف الخاص ناقص أو فيه قيمة غلط. ابعت للمدير الجملة دي.');
  return config;
}

// ----------------------------------------------------------------- The start

const USAGE = `الأوامر: ${Object.keys(COMMANDS).join(' ')}
اكتب الأمر كده:
node server/scripts/probe.mjs limits --config C:\\lighthouse-private\\clickup-config.json`;

function readArguments(argv) {
  try {
    const { values, positionals } = parseArgs({ args: argv, options: { config: { type: 'string' } }, allowPositionals: true });
    if (positionals.length === 1 && Object.hasOwn(COMMANDS, positionals[0]) && values.config) {
      return { command: COMMANDS[positionals[0]], path: values.config };
    }
  } catch {
    // The usage below says enough.
  }
  throw new Stop(USAGE);
}

async function main() {
  const say = (line) => { console.log(line); };
  try {
    const { command, path } = readArguments(process.argv.slice(2));
    const config = readPrivateConfig(path);
    const ask = makeAsk(process.stdin, process.stdout);
    const key = await ask('الصق مفتاح ClickUp (مش هيظهر) واضغط Enter:', { hidden: true });
    if (!/^pk_[\x21-\x7e]+$/.test(key)) throw new Stop('ده مش شكل مفتاح ClickUp. المفتاح بيبدأ بـ pk_');
    await command({ config, ask, say, send: makeSend(key) });
  } catch (error) {
    say(error instanceof Stop ? error.message : 'حصل خطأ مش متوقع في الأداة. وقف وابعت الجملة دي للمدير.');
    process.exitCode = 1;
  }
}

if (process.argv[1] && pathToFileURL(realPath(process.argv[1])).href === import.meta.url) await main();
