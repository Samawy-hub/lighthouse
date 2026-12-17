/**
 * AUDIT A-001: ClickUp helpers must report failures instead of
 * returning empty data that looks like "nobody worked".
 */
import ClickUpService from '../clickup';

function service() {
  const s = new ClickUpService();
  s.initialize('pk_YOUR_KEY', '1');
  return s;
}

function respond(status, body = {}) {
  return Promise.resolve({
    ok: status >= 200 && status < 300,
    status,
    statusText: status === 429 ? 'Too Many Requests' : 'Error',
    json: () => Promise.resolve(body),
  });
}

afterEach(() => vi.unstubAllGlobals());

describe('ClickUp helpers report failures (A-001)', () => {
  it('getTimeEntries rejects on 429 with the status attached', async () => {
    vi.stubGlobal('fetch', vi.fn(() => respond(429, { err: 'Rate limit reached' })));
    await expect(service().getTimeEntries(0, 1, ['1'])).rejects.toMatchObject({ status: 429 });
  });

  it('getTimeEntries rejects on a network error', async () => {
    vi.stubGlobal('fetch', vi.fn(() => Promise.reject(new TypeError('Failed to fetch'))));
    await expect(service().getTimeEntries(0, 1, ['1'])).rejects.toThrow('Failed to fetch');
  });

  it('getRunningTimer rejects on 500', async () => {
    vi.stubGlobal('fetch', vi.fn(() => respond(500)));
    await expect(service().getRunningTimer('1')).rejects.toMatchObject({ status: 500 });
  });

  it('getRunningTimer returns null only when ClickUp says no timer runs', async () => {
    vi.stubGlobal('fetch', vi.fn(() => respond(200, { data: null })));
    await expect(service().getRunningTimer('1')).resolves.toBeNull();
  });

  it('getTimeEntries returns an empty list when ClickUp has no entries', async () => {
    vi.stubGlobal('fetch', vi.fn(() => respond(200, { data: [] })));
    await expect(service().getTimeEntries(0, 1, ['1'])).resolves.toEqual([]);
  });
});
