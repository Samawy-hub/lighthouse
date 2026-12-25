/** The Lighthouse Worker. Every request it handles is checked before any route is looked up. */

import { accessIsSetUp, verifyAccess } from './access.js';
import { NotSetUp } from './config.js';
import { fail, guardWrite, json } from './guard.js';

/** The page sends the person here to sign in again: Access asks for the code, then this leads back to the page. */
function backToPage() {
  return new Response(null, { status: 302, headers: { Location: '/', 'Cache-Control': 'no-store' } });
}

const ROUTES = {
  'GET /api/health': () => json(200, { ok: true }),
  'GET /api/login': backToPage,
};

async function handle(request, env) {
  if (!accessIsSetUp(env)) return fail('not_set_up');
  const access = await verifyAccess(request, env, Date.now());
  if (!access.ok) return fail('refused');
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    const refusal = guardWrite(request, env);
    if (refusal) return refusal;
  }
  const route = ROUTES[`${request.method} ${new URL(request.url).pathname}`];
  return route ? route() : fail('not_found');
}

export default {
  async fetch(request, env) {
    try {
      return await handle(request, env);
    } catch (error) {
      return fail(error instanceof NotSetUp ? 'not_set_up' : 'clickup_down');
    }
  },
};
