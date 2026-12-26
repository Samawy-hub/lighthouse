import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { ApiError, createApi } from '../api.js';

function makeResponse({
  ok = true,
  status = 200,
  type = 'basic',
  body = {},
  headers = {},
} = {}) {
  const headerMap = new Map(
    Object.entries(headers).map(([k, v]) => [k.toLowerCase(), String(v)]),
  );
  return {
    ok,
    status,
    type,
    headers: {
      get: (name) => headerMap.get(String(name).toLowerCase()) ?? null,
    },
    json: async () => body,
  };
}

describe('api', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('sends required fetch options and encodes read query parameters', async () => {
    const fetchMock = vi.fn(async () => makeResponse({ body: { tasks: [] } }));
    const api = createApi(fetchMock);

    const out = await api.read('tasks', {
      key: 'books-alpha',
      page: 2,
      status: ['in progress', 'qc'],
      users: ['101', '102'],
      skip: undefined,
    });

    expect(out).toEqual({ tasks: [] });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe(
      '/api/read/tasks?key=books-alpha&page=2&status=in+progress&status=qc&users=101%2C102',
    );
    expect(init.method).toBe('GET');
    expect(init.redirect).toBe('manual');
    expect(init.cache).toBe('no-store');
    expect(init.credentials).toBe('same-origin');
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  it('tells the age of a read; a missing or senseless one is 0', async () => {
    const ages = [];
    for (const [text, age] of [['240000', 240_000], ['0', 0], [undefined, 0], ['', 0], ['old', 0], ['-5', 0], ['Infinity', 0], ['NaN', 0]]) {
      const api = createApi(async () => makeResponse({ body: { tasks: [] }, headers: text === undefined ? {} : { 'X-Read-Age': text } }));
      expect(await api.read('tasks', { key: 'covers', page: 0 }, { onAge: (ms) => ages.push(ms) })).toEqual({ tasks: [] });
      expect(ages.pop(), text).toBe(age);
      expect(await api.read('members')).toEqual({ tasks: [] });
    }
  });

  it('asks the live route, with the version when there is one', async () => {
    const fetchMock = vi.fn(async () => makeResponse({ body: { version: 'abcdef012345.7' } }));
    const api = createApi(fetchMock);

    expect(await api.live()).toEqual({ version: 'abcdef012345.7' });
    await api.live('abcdef012345.7');
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual(['/api/live', '/api/live?since=abcdef012345.7']);
    expect(fetchMock.mock.calls[1][1]).toMatchObject({ method: 'GET', redirect: 'manual', cache: 'no-store', credentials: 'same-origin' });
  });

  it('calls GET /api/store with required fetch options', async () => {
    const fetchMock = vi.fn(async () => makeResponse({ body: { version: 3 } }));
    const api = createApi(fetchMock);

    const out = await api.store();
    expect(out).toEqual({ version: 3 });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('/api/store');
    expect(init.method).toBe('GET');
    expect(init.redirect).toBe('manual');
    expect(init.cache).toBe('no-store');
    expect(init.credentials).toBe('same-origin');
  });

  it('sends JSON POST (and optional PUT) through api.send', async () => {
    const fetchMock = vi.fn(async () => makeResponse({ body: { state: 'sent' } }));
    const api = createApi(fetchMock);

    await api.send('/api/message', { id: 'w1', user: '101', text: 'hi' });
    const [url1, init1] = fetchMock.mock.calls[0];
    expect(url1).toBe('/api/message');
    expect(init1.method).toBe('POST');
    expect(init1.headers['Content-Type']).toBe('application/json');
    expect(JSON.parse(init1.body)).toEqual({ id: 'w1', user: '101', text: 'hi' });
    expect(init1.redirect).toBe('manual');
    expect(init1.cache).toBe('no-store');
    expect(init1.credentials).toBe('same-origin');

    await api.send('settings', { version: 1, settings: {} }, { method: 'PUT' });
    const [url2, init2] = fetchMock.mock.calls[1];
    expect(url2).toBe('/api/settings');
    expect(init2.method).toBe('PUT');
  });

  it('turns opaqueredirect into ApiError signed_out', async () => {
    const fetchMock = vi.fn(async () =>
      makeResponse({ ok: false, status: 0, type: 'opaqueredirect' }),
    );
    const api = createApi(fetchMock);

    await expect(api.store()).rejects.toMatchObject({
      name: 'ApiError',
      code: 'signed_out',
    });
  });

  it('turns 401 into ApiError signed_out, also when its body cannot be read', async () => {
    const broken = { ...makeResponse({ ok: false, status: 401 }), json: async () => { throw new SyntaxError('not JSON'); } };
    const answers = [makeResponse({ ok: false, status: 401, body: { error: { code: 'signed_out' } } }), makeResponse({ ok: false, status: 401 }), broken];
    for (const answer of answers) {
      await expect(createApi(async () => answer).store()).rejects.toMatchObject({ name: 'ApiError', code: 'signed_out', status: 401 });
    }
  });

  it('turns 403 refused into ApiError refused (not signed_out)', async () => {
    const fetchMock = vi.fn(async () =>
      makeResponse({
        ok: false,
        status: 403,
        body: { error: { code: 'refused' } },
      }),
    );
    const api = createApi(fetchMock);

    await expect(api.read('members')).rejects.toMatchObject({
      name: 'ApiError',
      code: 'refused',
    });
  });

  it('maps server error codes and retryAfter for slow_down', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        makeResponse({
          ok: false,
          status: 429,
          body: { error: { code: 'slow_down', retryAfter: 40 } },
        }),
      )
      .mockResolvedValueOnce(
        makeResponse({
          ok: false,
          status: 502,
          body: { error: { code: 'key_refused' } },
        }),
      )
      .mockResolvedValueOnce(
        makeResponse({
          ok: false,
          status: 502,
          body: { error: { code: 'clickup_down' } },
        }),
      );
    const api = createApi(fetchMock);

    try {
      await api.read('members');
      expect.unreachable();
    } catch (err) {
      expect(err).toBeInstanceOf(ApiError);
      expect(err.code).toBe('slow_down');
      expect(err.retryAfter).toBe(40);
    }

    await expect(api.read('members')).rejects.toMatchObject({ code: 'key_refused' });
    await expect(api.read('members')).rejects.toMatchObject({ code: 'clickup_down' });
  });

  it('turns network failures into ApiError offline', async () => {
    const fetchMock = vi.fn(async () => {
      throw new TypeError('Failed to fetch');
    });
    const api = createApi(fetchMock);

    await expect(api.read('members')).rejects.toMatchObject({
      name: 'ApiError',
      code: 'offline',
    });
  });

  it('aborts after 20 seconds and throws ApiError offline', async () => {
    const fetchMock = vi.fn(
      (_url, { signal }) =>
        new Promise((_resolve, reject) => {
          signal.addEventListener('abort', () => {
            reject(new DOMException('Aborted', 'AbortError'));
          });
        }),
    );
    const api = createApi(fetchMock);

    const pending = api.read('members');
    const assertion = expect(pending).rejects.toMatchObject({
      name: 'ApiError',
      code: 'offline',
    });
    await vi.advanceTimersByTimeAsync(20_000);
    await assertion;
  });

  it('gives a write 60 seconds, because the server may still be working on it', async () => {
    const api = createApi((_url, { signal }) => new Promise((_resolve, reject) => {
      signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
    }));
    let error = null;
    api.send('message', { id: 'w1' }).catch((one) => { error = one; });
    await vi.advanceTimersByTimeAsync(59_999);
    expect(error).toBe(null);
    await vi.advanceTimersByTimeAsync(1);
    expect(error).toMatchObject({ name: 'ApiError', code: 'offline' });
  });
  it('keeps the 20 s timeout running while reading the body and maps hanging/broken body to offline', async () => {
    const fetchHangingBody = vi.fn(async () => ({
      ok: true,
      status: 200,
      type: 'basic',
      headers: { get: () => null },
      json: () => new Promise(() => {}),
    }));
    const api1 = createApi(fetchHangingBody);

    const pending = api1.read('members');
    const assertion = expect(pending).rejects.toMatchObject({
      name: 'ApiError',
      code: 'offline',
    });
    await vi.advanceTimersByTimeAsync(20_000);
    await assertion;

    const fetchBrokenBody = vi.fn(async () => ({
      ok: true,
      status: 200,
      type: 'basic',
      headers: { get: () => null },
      json: async () => {
        throw new TypeError('terminated');
      },
    }));
    const api2 = createApi(fetchBrokenBody);
    await expect(api2.read('members')).rejects.toMatchObject({
      name: 'ApiError',
      code: 'offline',
    });
  });
});
