/**
 * A failed history fetch must not be stored as the team baseline (AUDIT A-001 family).
 */
const store = new Map();

vi.mock('../../db', () => ({
  db: {
    baselines: {
      get: vi.fn(async (key) => (store.has(key) ? { key, value: store.get(key) } : undefined)),
      put: vi.fn(async ({ key, value }) => { store.set(key, value); }),
    },
  },
}));

vi.mock('../clickup', () => ({
  clickup: { getTimeEntries: vi.fn() },
}));

import { clickup } from '../clickup';
import { refreshBaseline } from '../baselineService';

beforeEach(() => {
  store.clear();
  vi.clearAllMocks();
});

describe('baseline refresh on failure', () => {
  it('keeps the stored baseline and does not mark it fresh', async () => {
    store.set('avgTasksPerMember', 4.2);
    store.set('lastUpdated', 1);
    clickup.getTimeEntries.mockRejectedValue(Object.assign(new Error('429'), { status: 429 }));

    await expect(refreshBaseline(['1', '2'])).resolves.toBe(4.2);
    expect(store.get('avgTasksPerMember')).toBe(4.2);
    expect(store.get('lastUpdated')).toBe(1);
  });

  it('stores a new baseline when the fetch succeeds', async () => {
    const day = Date.UTC(2026, 11, 14, 8);
    clickup.getTimeEntries.mockResolvedValue([
      { user: { id: 1 }, task: { id: 'a' }, start: String(day) },
      { user: { id: 1 }, task: { id: 'b' }, start: String(day) },
    ]);

    const value = await refreshBaseline(['1']);
    expect(value).toBe(2);
    expect(store.get('avgTasksPerMember')).toBe(2);
  });
});

describe('baseline groups work by local day', () => {
  it('counts tasks done just after midnight Cairo time on the same local day', async () => {
    // 00:30 and 10:00 Cairo on Dec 14 are one local day (00:30 Cairo is still Dec 13 in UTC)
    const early = new Date(2026, 11, 14, 0, 30).getTime();
    const late = new Date(2026, 11, 14, 10, 0).getTime();
    clickup.getTimeEntries.mockResolvedValue([
      { user: { id: 1 }, task: { id: 'a' }, start: String(early) },
      { user: { id: 1 }, task: { id: 'b' }, start: String(late) },
    ]);
    await expect(refreshBaseline(['1'])).resolves.toBe(2);
  });
});
