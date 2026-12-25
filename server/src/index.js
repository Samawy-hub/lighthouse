/** The Lighthouse Worker. Only signing in and out work without a session: every other request is checked first. */

import { ClickUpError } from './clickup.js';
import { NotSetUp } from './config.js';
import { fail, guardWrite, json } from './guard.js';
import { readSource, storeForPage } from './read.js';
import { runScheduled } from './record.js';
import { postSkip, sendRuleMessage } from './rules.js';
import { putSettings } from './settings.js';
import { endSession, finishLogin, readSession, signInIsSetUp, startLogin } from './signin.js';
import { postDismiss, postLeaveAnswer, postLeaveLog, postMessage } from './writes.js';

const ROUTES = {
  'GET /api/health': () => json(200, { ok: true }),
  'POST /api/message': (request, env, now) => postMessage(request, env, now, sendRuleMessage),
  'POST /api/leave/answer': postLeaveAnswer,
  'POST /api/leave/log': postLeaveLog,
  'POST /api/day/dismiss': postDismiss,
  'POST /api/rules/skip': postSkip,
  'PUT /api/settings': putSettings,
};

const READ = '/api/read/';

async function handle(request, env) {
  if (!signInIsSetUp(env)) return fail('not_set_up');
  const { pathname, searchParams } = new URL(request.url);
  const called = `${request.method} ${pathname}`;
  if (called === 'GET /api/login') return startLogin(env);
  if (called === 'GET /api/callback') return finishLogin(request, env, Date.now());
  if (called === 'POST /api/logout') return guardWrite(request, env) ?? endSession(request, env);
  const session = await readSession(request, env, Date.now());
  if (!session.ok) return fail('signed_out');
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    const refusal = guardWrite(request, env);
    if (refusal) return refusal;
  } else if (pathname === '/api/store') {
    return storeForPage(env, Date.now());
  } else if (pathname.startsWith(READ)) {
    return readSource(env, Date.now(), pathname.slice(READ.length), searchParams);
  }
  const route = ROUTES[called];
  return route ? route(request, env, Date.now()) : fail('not_found');
}

/** `file:line` of the first stack frame. The message comes before the frames and is skipped: it may hold data. */
function placeOf({ stack = '', message = '' }) {
  const frames = stack.slice(stack.indexOf(message) + message.length);
  return /^\s+at .*?([^/\\\s()]+:\d+):\d+\)?$/m.exec(frames)?.[1] ?? null;
}

/** Never rejects. */
async function answerTo(request, env) {
  try {
    return await handle(request, env);
  } catch (error) {
    if (error instanceof NotSetUp) return fail('not_set_up');
    if (error instanceof ClickUpError) return fail(error.code, { retryAfter: error.retryAfter });
    console.log(JSON.stringify({ where: 'fetch', error: error.name, at: placeOf(error) }));
    return fail('clickup_down');
  }
}

export default {
  async fetch(request, env, ctx) {
    const answer = answerTo(request, env);
    // Cloudflare stops a request whose page is gone: a write must still reach its end.
    if (request.method !== 'GET' && request.method !== 'HEAD') ctx?.waitUntil(answer);
    return answer;
  },

  async scheduled(event, env) {
    console.log(JSON.stringify({ where: 'scheduled', ...(await runScheduled(env, event.scheduledTime)) }));
  },
};
