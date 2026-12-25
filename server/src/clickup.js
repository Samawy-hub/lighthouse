/** Every request to ClickUp goes through here. An error holds a code and a status, never the key, the address or the answer. */

const TIMEOUT_MS = 15_000;
const WAIT_SECONDS = 60; // when ClickUp says "slow down" without saying for how long

const CODES = { 401: 'key_refused', 403: 'key_refused', 404: 'not_found', 429: 'slow_down' };

export class ClickUpError extends Error {
  /** `status` is null when no answer came. `retryAfter` is in seconds, with `slow_down` only. */
  constructor(code, status = null, retryAfter = undefined) {
    super(`${code} (${status ?? 'no answer'})`);
    this.name = 'ClickUpError';
    this.code = code;
    this.status = status;
    if (retryAfter !== undefined) this.retryAfter = retryAfter;
  }
}

function secondsToWait(headers) {
  const after = parseInt(headers.get('retry-after'), 10);
  if (after >= 0) return Math.max(1, after);
  const reset = parseInt(headers.get('x-ratelimit-reset'), 10);
  if (reset >= 0) return Math.max(1, Math.ceil(reset - Date.now() / 1000));
  return WAIT_SECONDS;
}

function errorFor({ status, headers }) {
  const code = CODES[status] ?? (status >= 400 && status < 500 ? 'bad_request' : 'clickup_down');
  return new ClickUpError(code, status, code === 'slow_down' ? secondsToWait(headers) : undefined);
}

/** `path` is under v2, or a full v3 path. A list in `query` repeats its name. */
export async function clickup(env, method, path, { query = {}, body } = {}) {
  const url = new URL(`https://api.clickup.com/api${path.startsWith('/v3/') ? '' : '/v2'}${path}`);
  for (const [name, value] of Object.entries(query)) {
    for (const one of [].concat(value)) url.searchParams.append(name, one);
  }
  const init = {
    method,
    headers: { Authorization: env.CLICKUP_API_KEY },
    redirect: 'manual',
    signal: AbortSignal.timeout(TIMEOUT_MS),
  };
  if (body !== undefined) {
    init.headers['Content-Type'] = 'application/json';
    init.body = JSON.stringify(body);
  }
  let res;
  try {
    res = await fetch(url, init);
  } catch {
    throw new ClickUpError('clickup_down'); // the original error may hold the address
  }
  if (res.ok) return res;
  await res.body?.cancel().catch(() => {});
  throw errorFor(res);
}
