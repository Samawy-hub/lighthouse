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

describe('request budget and 429 back-off (A-030)', () => {
  it('stops sending after a 429 until ClickUp’s reset time', async () => {
    const headers = { get: (h) => (h === 'retry-after' ? '30' : null) };
    const fetchMock = vi.fn(() => Promise.resolve({
      ok: false, status: 429, statusText: 'Too Many Requests', headers, json: () => Promise.resolve({}),
    }));
    vi.stubGlobal('fetch', fetchMock);
    const s = service();

    await expect(s.getRunningTimer('1')).rejects.toMatchObject({ status: 429 });
    await expect(s.getRunningTimer('2')).rejects.toMatchObject({ status: 429 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('sends again once the back-off time has passed', async () => {
    vi.stubGlobal('fetch', vi.fn(() => respond(200, { data: null })));
    const s = service();
    s.blockedUntil = Date.now() - 1;
    await expect(s.getRunningTimer('1')).resolves.toBeNull();
  });

  it('fails fast instead of stalling when the minute budget is spent', async () => {
    const fetchMock = vi.fn(() => respond(200, { data: null }));
    vi.stubGlobal('fetch', fetchMock);
    const s = service();
    s.recentRequests = Array(s.maxPerMinute).fill(Date.now());

    await expect(s.getRunningTimer('1')).rejects.toMatchObject({ status: 429 });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('waits briefly when the budget frees up soon', async () => {
    vi.stubGlobal('fetch', vi.fn(() => respond(200, { data: null })));
    const s = service();
    s.delay = vi.fn(async () => { s.recentRequests = []; });
    s.recentRequests = Array(s.maxPerMinute).fill(Date.now() - 59000);

    await expect(s.getRunningTimer('1')).resolves.toBeNull();
    expect(s.delay).toHaveBeenCalledTimes(1);
  });
});

describe('at-risk requests (Phase 4)', () => {
  it('getOpenTeamTasksPage asks for open tasks of the team and throws on failure', async () => {
    const fetchMock = vi.fn(() => respond(200, { tasks: [{ id: 'a' }], last_page: false }));
    vi.stubGlobal('fetch', fetchMock);
    const result = await service().getOpenTeamTasksPage(['7', '8'], 2);
    const url = decodeURIComponent(fetchMock.mock.calls[0][0]);
    expect(url).toContain('/team/1/task?assignees[]=7&assignees[]=8&include_closed=false&subtasks=true&page=2');
    expect(fetchMock.mock.calls[0][1].method).toBeUndefined();
    expect(result).toEqual({ tasks: [{ id: 'a' }], hasMore: true });

    vi.stubGlobal('fetch', vi.fn(() => respond(429, { err: 'Rate limit reached' })));
    await expect(service().getOpenTeamTasksPage(['7'], 0)).rejects.toMatchObject({ status: 429 });
  });

  it('getBulkTimeInStatus sends at most 100 ids', async () => {
    const fetchMock = vi.fn(() => respond(200, {}));
    vi.stubGlobal('fetch', fetchMock);
    const ids = Array.from({ length: 120 }, (_, i) => `t${i}`);
    await service().getBulkTimeInStatus(ids);
    const url = fetchMock.mock.calls[0][0];
    expect(url).toContain('/task/bulk_time_in_status/task_ids?');
    expect(url.match(/task_ids=/g)).toHaveLength(100);
    expect(await service().getBulkTimeInStatus([])).toEqual({});
  });
});
