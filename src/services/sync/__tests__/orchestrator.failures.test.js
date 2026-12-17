/**
 * Regression tests for AUDIT A-001: a failed ClickUp request must never be
 * turned into "nobody worked today". The sync has to fail so the hook keeps
 * the last known state, and the next poll retries.
 */

const rateLimited = () => Object.assign(new Error('ClickUp API error: 429 - Rate limit reached'), { status: 429 });

vi.mock('../../clickup', () => ({
  clickup: {
    resetSyncCounter: vi.fn(),
    getSyncRequestCount: vi.fn(() => 0),
    getTimeEntries: vi.fn(),
    getRunningTimer: vi.fn(),
    getFilteredTeamTasks: vi.fn(async () => ({ tasks: [], hasMore: false })),
    getTaskDetails: vi.fn(async () => null),
    discoverListIds: vi.fn(() => []),
    fetchAllListTasksWithCallback: vi.fn(async () => {}),
    calculateElapsedSeconds: vi.fn(() => 60),
    delay: vi.fn(async () => {}),
  },
}));

vi.mock('../../timeEntryCacheService', () => ({
  timeEntryCache: {
    getEntries: vi.fn(),
    storeEntries: vi.fn(async () => {}),
  },
}));

vi.mock('../../taskCacheV2', () => ({
  taskCacheV2: {
    get: vi.fn(() => null),
    cache: new Map(),
    storeTasks: vi.fn(async () => {}),
    bulkLoad: vi.fn(async () => {}),
    getAll: vi.fn(() => []),
  },
}));

vi.mock('../../../db', () => ({
  db: {
    leaves: { where: () => ({ equals: () => ({ toArray: async () => [] }) }) },
  },
}));

import { clickup } from '../../clickup';
import { timeEntryCache } from '../../timeEntryCacheService';
import { syncMemberData } from '../orchestrator';

const settings = {
  thresholds: { breakMinutes: 15, offlineMinutes: 60 },
  schedule: { dailyTargetHours: 6.5, startTime: '08:00', endTime: '18:00', workDays: [0, 1, 2, 3, 4, 5, 6] },
  score: { weights: { trackedTime: 0.4, tasksWorked: 0.2, tasksDone: 0.3, compliance: 0.1 } },
};

const members = [
  { id: 1, clickUpId: '1001', name: 'Member A', status: 'working' },
  { id: 2, clickUpId: '1002', name: 'Member B', status: 'break' },
];

function todayChunk() {
  const start = new Date(); start.setHours(0, 0, 0, 0);
  const end = new Date(); end.setHours(23, 59, 59, 999);
  return { startSec: Math.floor(start / 1000), endSec: Math.floor(end / 1000) };
}

function runningEntryFor(userId) {
  const start = Date.now() - 30 * 60 * 1000;
  return {
    id: `run-${userId}`,
    user: { id: Number(userId) },
    start: String(start),
    duration: -start,
    task: { id: `task-${userId}`, name: 'Task', status: { status: 'in progress', type: 'custom' } },
  };
}

const poll = () => syncMemberData(members, 3, settings, null, null, null, { pollMode: true });

beforeEach(() => {
  vi.clearAllMocks();
  timeEntryCache.getEntries.mockResolvedValue({ cached: [], uncachedChunks: [todayChunk()] });
});

describe('sync failures keep the last known state (A-001)', () => {
  it('rejects when today’s time entries cannot be fetched', async () => {
    clickup.getTimeEntries.mockRejectedValue(rateLimited());
    clickup.getRunningTimer.mockImplementation(async (id) => runningEntryFor(id));

    await expect(poll()).rejects.toThrow(/429/);
  });

  it('rejects when a running timer cannot be fetched', async () => {
    clickup.getTimeEntries.mockResolvedValue([runningEntryFor('1001')]);
    clickup.getRunningTimer.mockImplementation(async (id) => {
      if (id === '1002') throw rateLimited();
      return runningEntryFor(id);
    });

    await expect(poll()).rejects.toThrow(/429/);
  });

  it('never reports everyone as noActivity after a failed fetch', async () => {
    clickup.getTimeEntries.mockRejectedValue(new Error('Failed to fetch'));
    clickup.getRunningTimer.mockRejectedValue(new Error('Failed to fetch'));

    const outcome = await poll().then((r) => r, (e) => e);
    if (!(outcome instanceof Error)) {
      expect(outcome.members.every((m) => m.status === 'noActivity')).toBe(false);
    }
  });

  it('still returns real statuses when every request succeeds', async () => {
    clickup.getTimeEntries.mockResolvedValue([runningEntryFor('1001')]);
    clickup.getRunningTimer.mockImplementation(async (id) => (id === '1001' ? runningEntryFor(id) : null));

    const result = await poll();
    const byId = Object.fromEntries(result.members.map((m) => [m.clickUpId, m.status]));
    expect(byId['1001']).toBe('working');
    expect(byId['1002']).toBe('noActivity');
  });

  it('releases the sync lock after a failure so the next poll can run', async () => {
    clickup.getTimeEntries.mockRejectedValueOnce(rateLimited());
    clickup.getRunningTimer.mockResolvedValue(null);
    await expect(poll()).rejects.toThrow();

    clickup.getTimeEntries.mockResolvedValue([]);
    const result = await poll();
    expect(result.skipped).toBeUndefined();
  });
});
