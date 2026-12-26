const DEFAULT_TIMEOUT_MS = 20_000;
const WRITE_TIMEOUT_MS = 60_000; // the server may need several calls to ClickUp for one write
const COMMA_JOIN_PARAMS = new Set(['users', 'ids']);

export class ApiError extends Error {
  constructor(code, retryAfterOrOpts) {
    super(code);
    this.name = 'ApiError';
    this.code = code;
    if (typeof retryAfterOrOpts === 'number') {
      this.retryAfter = retryAfterOrOpts;
      this.status = null;
      this.body = null;
    } else if (retryAfterOrOpts && typeof retryAfterOrOpts === 'object') {
      this.retryAfter = retryAfterOrOpts.retryAfter ?? null;
      this.status = retryAfterOrOpts.status ?? null;
      this.body = retryAfterOrOpts.body ?? null;
    } else {
      this.retryAfter = null;
      this.status = null;
      this.body = null;
    }
  }
}

function statusToCode(status) {
  if (status === 400) return 'bad_request';
  if (status === 401) return 'signed_out';
  if (status === 403) return 'refused';
  if (status === 404) return 'not_found';
  if (status === 409) return 'conflict';
  if (status === 429) return 'slow_down';
  return 'clickup_down';
}

function parseRetryAfter(res, body) {
  const fromBody = Number(body?.error?.retryAfter);
  if (Number.isFinite(fromBody) && fromBody > 0) return fromBody;
  const header = res?.headers?.get?.('retry-after');
  if (header != null && header !== '') {
    const num = Number(header);
    if (Number.isFinite(num) && num > 0) return num;
  }
  return null;
}

/** How long ago the server asked ClickUp for this answer, in ms. */
function ageOf(res) {
  const age = Number(res.headers?.get?.('x-read-age'));
  return Number.isFinite(age) && age >= 0 ? age : 0;
}

function buildReadUrl(source, params) {
  const base = `/api/read/${encodeURIComponent(String(source))}`;
  if (!params || typeof params !== 'object') return base;
  const qs = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null) continue;
    if (Array.isArray(value)) {
      if (COMMA_JOIN_PARAMS.has(key)) {
        if (value.length > 0) qs.set(key, value.map(String).join(','));
      } else {
        for (const item of value) {
          if (item !== undefined && item !== null) qs.append(key, String(item));
        }
      }
    } else {
      qs.set(key, String(value));
    }
  }
  const query = qs.toString();
  return query ? `${base}?${query}` : base;
}

function normalizeRoute(route) {
  const s = String(route || '');
  if (s.startsWith('/api/')) return s;
  if (s.startsWith('/')) return `/api${s}`;
  return `/api/${s}`;
}

function readJsonWithSignal(res, signal) {
  if (signal.aborted) return Promise.reject(new ApiError('offline'));
  return new Promise((resolve, reject) => {
    const onAbort = () => reject(new ApiError('offline'));
    signal.addEventListener('abort', onAbort, { once: true });
    Promise.resolve()
      .then(() => res.json())
      .then(
        (val) => {
          signal.removeEventListener('abort', onAbort);
          resolve(val);
        },
        (err) => {
          signal.removeEventListener('abort', onAbort);
          if (err instanceof SyntaxError) reject(err);
          else reject(new ApiError('offline'));
        },
      );
  });
}

export function createApi(fetchFn = (...args) => globalThis.fetch(...args), { timeoutMs = DEFAULT_TIMEOUT_MS, writeTimeoutMs = WRITE_TIMEOUT_MS } = {}) {
  async function request(url, init = {}, { limitMs = timeoutMs, onResponse } = {}) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), limitMs);
    try {
      let res;
      try {
        res = await fetchFn(url, {
          ...init,
          redirect: 'manual',
          cache: 'no-store',
          credentials: 'same-origin',
          signal: controller.signal,
        });
      } catch {
        throw new ApiError('offline');
      }

      if (res.type === 'opaqueredirect' || (res.status >= 300 && res.status < 400)) {
        throw new ApiError('signed_out');
      }

      if (!res.ok) {
        let body = null;
        try {
          body = await readJsonWithSignal(res, controller.signal);
        } catch (err) {
          if (err instanceof ApiError) throw err;
          body = null;
        }
        const code = typeof body?.error?.code === 'string' ? body.error.code : statusToCode(res.status);
        const retryAfter = code === 'slow_down' ? parseRetryAfter(res, body) : null;
        throw new ApiError(code, { retryAfter, status: res.status, body });
      }

      try {
        const answer = await readJsonWithSignal(res, controller.signal);
        onResponse?.(res);
        return answer;
      } catch (err) {
        if (err instanceof ApiError) throw err;
        throw new ApiError('clickup_down', { status: res.status });
      }
    } finally {
      clearTimeout(timer);
    }
  }

  return {
    /** `onAge` hears how old the answer is, in ms, before it is given. */
    read(source, params, { onAge } = {}) {
      return request(buildReadUrl(source, params), { method: 'GET' }, { onResponse: (res) => onAge?.(ageOf(res)) });
    },
    store() {
      return request('/api/store', { method: 'GET' });
    },
    /** `since` is the version of the last answer; null asks for everything. */
    live(since = null) {
      return request(since === null ? '/api/live' : `/api/live?since=${encodeURIComponent(since)}`, { method: 'GET' });
    },
    send(route, body, { method = 'POST' } = {}) {
      return request(normalizeRoute(route), {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }, { limitMs: writeTimeoutMs });
    },
  };
}

export const api = createApi();
export const read = (source, params, opts) => api.read(source, params, opts);
export const store = () => api.store();
export const send = (route, body, opts) => api.send(route, body, opts);
