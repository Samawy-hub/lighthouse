/** The Lighthouse Worker. Every request it handles is checked before any route is looked up. */

import { accessIsSetUp, verifyAccess } from './access.js';
import { ClickUpError } from './clickup.js';
import { NotSetUp } from './config.js';
import { fail, guardWrite, json } from './guard.js';
import { readSource, storeForPage } from './read.js';
import { runScheduled } from './record.js';

/** The page sends the person here to sign in again: Access asks for the code, then this leads back to the page. */
function backToPage() {
  return new Response(null, { status: 302, headers: { Location: '/', 'Cache-Control': 'no-store' } });
}

const ROUTES = {
  'GET /api/health': () => json(200, { ok: true }),
  'GET /api/login': backToPage,
};

const READ = '/api/read/';

async function handle(request, env) {
  if (!accessIsSetUp(env)) return fail('not_set_up');
  const access = await verifyAccess(request, env, Date.now());
  if (!access.ok) return fail('refused');
  const { pathname, searchParams } = new URL(request.url);
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    const refusal = guardWrite(request, env);
    if (refusal) return refusal;
  } else if (pathname === '/api/store') {
    return storeForPage(env, Date.now());
  } else if (pathname.startsWith(READ)) {
    return readSource(env, Date.now(), pathname.slice(READ.length), searchParams);
  }
  const route = ROUTES[`${request.method} ${pathname}`];
  return route ? route() : fail('not_found');
}

/** `file:line` of the first stack frame. The message comes before the frames and is skipped: it may hold data. */
function placeOf({ stack = '', message = '' }) {
  const frames = stack.slice(stack.indexOf(message) + message.length);
  return /^\s+at .*?([^/\\\s()]+:\d+):\d+\)?$/m.exec(frames)?.[1] ?? null;
}

export default {
  async fetch(request, env) {
    try {
      return await handle(request, env);
    } catch (error) {
      if (error instanceof NotSetUp) return fail('not_set_up');
      if (error instanceof ClickUpError) return fail(error.code, { retryAfter: error.retryAfter });
      console.log(JSON.stringify({ where: 'fetch', error: error.name, at: placeOf(error) }));
      return fail('clickup_down');
    }
  },

  async scheduled(event, env) {
    console.log(JSON.stringify({ where: 'scheduled', ...(await runScheduled(env, event.scheduledTime)) }));
  },
};
