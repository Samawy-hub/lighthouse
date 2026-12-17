import { describe, it, expect, vi, afterEach } from 'vitest';
import {
  readApiConfig,
  setApiConfigForTests,
  clickUpUrl,
  authHeaders,
  fetchClickUp,
  fetchProxyConfig,
  isProxyMode,
} from '../apiTransport';
import { clickup } from '../clickup';
import { validateAndAuthenticate } from '../authService';

function okJson(body) {
  return { ok: true, status: 200, json: async () => body, headers: new Headers() };
}

afterEach(() => {
  setApiConfigForTests(null);
  vi.unstubAllGlobals();
});

describe('readApiConfig', () => {
  it('defaults to direct', () => {
    expect(readApiConfig({})).toEqual({ mode: 'direct', proxyUrl: '' });
  });
  it('uses proxy only with an address, without a trailing slash', () => {
    expect(readApiConfig({ VITE_API_MODE: 'proxy', VITE_API_URL: 'https://api.example/' }))
      .toEqual({ mode: 'proxy', proxyUrl: 'https://api.example' });
    expect(readApiConfig({ VITE_API_MODE: 'proxy' }).mode).toBe('direct');
    expect(readApiConfig({ VITE_API_MODE: 'proxy', VITE_API_URL: 'not a url' }).mode).toBe('direct');
  });
});

describe('direct mode', () => {
  it('calls ClickUp with the key as is', async () => {
    const fetchMock = vi.fn(async () => okJson({}));
    vi.stubGlobal('fetch', fetchMock);
    expect(isProxyMode()).toBe(false);
    await fetchClickUp('/user', 'pk_YOUR_KEY');
    expect(fetchMock).toHaveBeenCalledWith('https://api.clickup.com/api/v2/user', expect.objectContaining({
      method: 'GET',
      headers: { Authorization: 'pk_YOUR_KEY', Accept: 'application/json' },
    }));
  });
});

describe('proxy mode', () => {
  it('calls the Lighthouse API with a Bearer token and never the ClickUp host', async () => {
    setApiConfigForTests({ mode: 'proxy', proxyUrl: 'https://api.example/' });
    expect(clickUpUrl('/team/1/task?page=0')).toBe('https://api.example/clickup/team/1/task?page=0');
    expect(authHeaders('lh_token').Authorization).toBe('Bearer lh_token');

    const fetchMock = vi.fn(async () => okJson({ user: { id: 1, username: 'Dalia Ismail' } }));
    vi.stubGlobal('fetch', fetchMock);
    clickup.initialize('lh_token', '20000001');
    await clickup.request('/user');
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('https://api.example/clickup/user');
    expect(init.headers.Authorization).toBe('Bearer lh_token');
    expect(fetchMock.mock.calls.every(([u]) => !String(u).includes('api.clickup.com'))).toBe(true);
  });

  it('sign-in goes through the proxy too', async () => {
    setApiConfigForTests({ mode: 'proxy', proxyUrl: 'https://api.example' });
    const fetchMock = vi.fn(async (url) => (String(url).endsWith('/user')
      ? okJson({ user: { id: 10000001, username: 'Dalia Ismail' } })
      : okJson({ team: { members: [{ user: { id: 10000001, role: 2 } }] } })));
    vi.stubGlobal('fetch', fetchMock);
    const result = await validateAndAuthenticate('lh_token', '20000001');
    expect(result.authenticated).toBe(true);
    expect(result.role).toBe('admin');
    expect(fetchMock.mock.calls.map(([u]) => u)).toEqual([
      'https://api.example/clickup/user',
      'https://api.example/clickup/team/20000001',
    ]);
  });

  it('fetchProxyConfig returns the workspace or a clear error', async () => {
    setApiConfigForTests({ mode: 'proxy', proxyUrl: 'https://api.example' });
    vi.stubGlobal('fetch', vi.fn(async () => okJson({ teamId: '20000001' })));
    expect(await fetchProxyConfig('lh_token')).toEqual({ ok: true, teamId: '20000001' });

    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 401, json: async () => ({ err: 'Wrong access token' }) })));
    expect(await fetchProxyConfig('lh_wrong')).toEqual({ ok: false, error: 'Wrong access token' });

    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('offline'); }));
    expect((await fetchProxyConfig('lh_token')).error).toMatch(/could not be reached/);
  });
});

describe('read-only guard', () => {
  it('refuses any method other than GET before sending', () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
      expect(() => fetchClickUp('/task/abc', 'pk_YOUR_KEY', { method })).toThrow(/read-only/);
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
