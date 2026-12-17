/**
 * One way to reach ClickUp for the whole app (PLAN 5.3).
 *
 *   VITE_API_MODE=direct (default)  the browser calls api.clickup.com with the personal ClickUp key.
 *   VITE_API_MODE=proxy             the browser calls the Lighthouse API (server/) with an access token;
 *                                   the ClickUp key never reaches the browser. Needs VITE_API_URL.
 *
 * Every call is a GET: Lighthouse is read-only toward ClickUp.
 */
import { logger } from '../utils/logger';

export const CLICKUP_DIRECT_BASE = 'https://api.clickup.com/api/v2';

/** Reads the mode from build-time env. A proxy without an address falls back to direct. */
export function readApiConfig(env = import.meta.env) {
  const wanted = String(env?.VITE_API_MODE || 'direct').trim().toLowerCase();
  const proxyUrl = String(env?.VITE_API_URL || '').trim().replace(/\/+$/, '');
  if (wanted === 'proxy' && /^https?:\/\/[^\s/]+/.test(proxyUrl)) {
    return { mode: 'proxy', proxyUrl };
  }
  if (wanted === 'proxy') {
    logger.warn('VITE_API_MODE is proxy but VITE_API_URL is missing; using direct mode');
  }
  return { mode: 'direct', proxyUrl: '' };
}

let config = readApiConfig();

export function getApiConfig() {
  return config;
}

/** Tests only: switch mode without a rebuild. Pass nothing to go back to the build's mode. */
export function setApiConfigForTests(next) {
  config = next ? { mode: next.mode, proxyUrl: (next.proxyUrl || '').replace(/\/+$/, '') } : readApiConfig();
}

export function isProxyMode() {
  return config.mode === 'proxy';
}

/** Full URL for a ClickUp v2 path such as `/team/123/task?page=0`. */
export function clickUpUrl(path) {
  return isProxyMode() ? `${config.proxyUrl}/clickup${path}` : `${CLICKUP_DIRECT_BASE}${path}`;
}

/**
 * Only Authorization is sent (plus the safelisted Accept), so the proxy's CORS rules stay small.
 * @param {string} credential ClickUp key (direct) or Lighthouse access token (proxy)
 */
export function authHeaders(credential) {
  return {
    Authorization: isProxyMode() ? `Bearer ${credential}` : credential,
    Accept: 'application/json',
  };
}

function assertGet(init) {
  const method = String(init?.method || 'GET').toUpperCase();
  if (method !== 'GET') {
    throw new Error(`Lighthouse is read-only toward ClickUp: ${method} is not allowed`);
  }
}

/**
 * GET a ClickUp path and return the raw Response (callers keep their own error handling).
 * @param {string} path ClickUp v2 path, starting with `/`
 * @param {string} credential
 * @param {{ signal?: AbortSignal, method?: string }} [init]
 */
export function fetchClickUp(path, credential, init = {}) {
  assertGet(init);
  return fetch(clickUpUrl(path), {
    method: 'GET',
    signal: init.signal,
    headers: authHeaders(credential),
  });
}

/**
 * Proxy mode: ask the Lighthouse API which workspace it serves (also checks the token).
 * @returns {Promise<{ ok: boolean, teamId?: string, error?: string }>}
 */
export async function fetchProxyConfig(token) {
  if (!isProxyMode()) return { ok: false, error: 'Not in proxy mode' };
  try {
    const res = await fetch(`${config.proxyUrl}/api/config`, { method: 'GET', headers: authHeaders(token) });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      const error = res.status === 401 ? 'Wrong access token' : body.err || `Server error: ${res.status}`;
      return { ok: false, error };
    }
    return { ok: true, teamId: String(body.teamId || '') };
  } catch (error) {
    return { ok: false, error: `Lighthouse server could not be reached: ${error.message}` };
  }
}
