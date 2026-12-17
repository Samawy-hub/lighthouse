/**
 * Lighthouse API: a small read-only proxy between the Lighthouse app and ClickUp (Cloudflare Worker).
 *
 * Routes
 *   GET /health                 no auth, says the server runs and whether it is set up
 *   GET /api/config             auth, returns { teamId } so the app needs no workspace ID of its own
 *   GET /clickup/<path>?<query> auth, forwards an allow-listed GET to https://api.clickup.com/api/v2/<path>
 *
 * Settings (see docs/DEPLOY.md)
 *   secret CLICKUP_API_KEY       the ClickUp personal key; never leaves the server
 *   secret ACCESS_TOKEN_SHA256   SHA-256 (hex) of the access token typed in the app
 *   secret CLICKUP_TEAM_ID       the ClickUp workspace ID
 *   var    ALLOWED_ORIGINS       comma-separated app origins, e.g. https://samawy-hub.github.io
 *   var    CACHE_SECONDS         how long identical requests share one ClickUp answer (default 10, 0 = off)
 */

import { matchAllowedPath } from './allowList.js';
import { checkAccess, createFailureLimiter } from './auth.js';
import { createMicroCache } from './cache.js';

export const CLICKUP_BASE = 'https://api.clickup.com/api/v2';
const PASS_HEADERS = ['retry-after', 'x-ratelimit-limit', 'x-ratelimit-remaining', 'x-ratelimit-reset'];

const limiter = createFailureLimiter();
const cache = createMicroCache();

/** For tests: forget cached answers and failed tries. */
export function __resetForTests() {
  cache.clear();
  limiter.reset();
}

function allowedOrigins(env) {
  return String(env.ALLOWED_ORIGINS || '')
    .split(',')
    .map((o) => o.trim().replace(/\/+$/, ''))
    .filter(Boolean);
}

function corsHeaders(origin, env) {
  if (!origin || !allowedOrigins(env).includes(origin)) return {};
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': 'GET, OPTIONS',
    'Access-Control-Allow-Headers': 'Authorization',
    'Access-Control-Expose-Headers': PASS_HEADERS.join(', '),
    'Access-Control-Max-Age': '600',
  };
}

function json(status, body, extra = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      Vary: 'Origin',
      ...extra,
    },
  });
}

function isSetUp(env) {
  return Boolean(env.CLICKUP_API_KEY && env.ACCESS_TOKEN_SHA256 && env.CLICKUP_TEAM_ID && allowedOrigins(env).length);
}

async function forwardToClickUp(path, search, env, cors) {
  const target = `${CLICKUP_BASE}${path}${search}`;
  const ttlMs = Math.max(0, Number(env.CACHE_SECONDS ?? 10)) * 1000;
  const cached = ttlMs ? cache.get(target) : null;
  if (cached) {
    return new Response(cached.body, { status: 200, headers: { ...cached.headers, ...cors, 'X-Lighthouse-Cache': 'hit' } });
  }

  let upstream;
  try {
    upstream = await fetch(target, {
      method: 'GET',
      headers: { Authorization: env.CLICKUP_API_KEY, Accept: 'application/json' },
    });
  } catch {
    return json(502, { err: 'ClickUp could not be reached' }, cors);
  }

  const body = await upstream.text();
  const headers = {
    'Content-Type': upstream.headers.get('content-type') || 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    Vary: 'Origin',
  };
  for (const name of PASS_HEADERS) {
    const value = upstream.headers.get(name);
    if (value) headers[name] = value;
  }
  if (upstream.ok && ttlMs) cache.set(target, { body, headers }, ttlMs);
  return new Response(body, { status: upstream.status, headers: { ...headers, ...cors } });
}

export async function handleRequest(request, env) {
  const url = new URL(request.url);
  const origin = request.headers.get('origin');
  const cors = corsHeaders(origin, env);

  // A browser request from a site that is not the app gets nothing.
  if (origin && !cors['Access-Control-Allow-Origin']) {
    return json(403, { err: 'Origin not allowed' });
  }
  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: { ...cors, Vary: 'Origin' } });
  }
  if (request.method !== 'GET') {
    return json(405, { err: 'Only GET is allowed: Lighthouse is read-only' }, { ...cors, Allow: 'GET, OPTIONS' });
  }

  if (url.pathname === '/health') {
    return json(200, { ok: true, setUp: isSetUp(env) }, cors);
  }

  const isConfig = url.pathname === '/api/config';
  const isClickUp = url.pathname.startsWith('/clickup/');
  if (!isConfig && !isClickUp) return json(404, { err: 'Not found' }, cors);

  if (!isSetUp(env)) return json(500, { err: 'Server is not set up (see docs/DEPLOY.md)' }, cors);

  const client = request.headers.get('cf-connecting-ip') || 'unknown';
  if (limiter.blocked(client)) return json(429, { err: 'Too many wrong tokens, try again later' }, { ...cors, 'retry-after': '600' });
  const access = await checkAccess(request, env);
  if (!access.ok) {
    if (access.status === 401) limiter.fail(client);
    return json(access.status, { err: access.error }, cors);
  }

  if (isConfig) return json(200, { teamId: String(env.CLICKUP_TEAM_ID) }, cors);

  const path = url.pathname.slice('/clickup'.length);
  const allowed = matchAllowedPath(path, env.CLICKUP_TEAM_ID);
  if (!allowed.ok) return json(allowed.status, { err: allowed.error }, cors);
  return forwardToClickUp(path, url.search, env, cors);
}

export default {
  fetch(request, env) {
    return handleRequest(request, env);
  },
};
