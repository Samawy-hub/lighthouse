/**
 * Half-day leave detection (AUDIT A-014).
 */
vi.mock('../../clickup', () => ({ clickup: { getTasks: vi.fn() } }));
vi.mock('../../timeEntryCacheService', () => ({ timeEntryCache: {} }));
vi.mock('../../taskCacheV2', () => ({ taskCacheV2: { get: () => null, cache: new Map() } }));
vi.mock('../../../db', () => ({ db: {} }));

import { clickup } from '../../clickup';
import { syncLeaveAndWfh } from '../orchestrator';

const members = [{ id: 1, name: 'Dalia Ismail', clickUpId: '1001' }];
const day = new Date(2026, 1, 16, 10).getTime();

const leaveTask = (overrides = {}) => ({
  id: 'L1',
  name: 'Leave',
  assignees: [{ id: 1001 }],
  start_date: String(day),
  due_date: String(day),
  status: { status: 'approved' },
  custom_fields: [],
  tags: [],
  ...overrides,
});

const settings = { clickup: { leaveListId: '900000000001' } };

describe('syncLeaveAndWfh half days', () => {
  it('marks a full day by default', async () => {
    clickup.getTasks.mockResolvedValueOnce([leaveTask()]);
    const [leave] = await syncLeaveAndWfh(settings, members);
    expect(leave.dayFraction).toBe(1);
  });

  it('reads "Requested Days" below 1 as a part day', async () => {
    clickup.getTasks.mockResolvedValueOnce([
      leaveTask({ custom_fields: [{ name: 'Requested Days', value: '0.5', type: 'number' }] }),
    ]);
    const [leave] = await syncLeaveAndWfh(settings, members);
    expect(leave.dayFraction).toBe(0.5);
  });

  it('reads a "half" request type or tag', async () => {
    clickup.getTasks.mockResolvedValueOnce([
      leaveTask({ custom_fields: [{ name: 'Request Type', value: 'Half day', type: 'short_text' }] }),
      leaveTask({ id: 'L2', tags: [{ name: 'half day' }] }),
    ]);
    const leaves = await syncLeaveAndWfh(settings, members);
    expect(leaves.map(l => l.dayFraction)).toEqual([0.5, 0.5]);
  });

  it('a several-day leave is never a half day', async () => {
    clickup.getTasks.mockResolvedValueOnce([
      leaveTask({ due_date: String(day + 2 * 86400000), tags: [{ name: 'half day' }] }),
    ]);
    const [leave] = await syncLeaveAndWfh(settings, members);
    expect(leave.dayFraction).toBe(1);
  });
});
