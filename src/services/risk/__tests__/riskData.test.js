import { describe, it, expect, vi } from 'vitest';

vi.mock('../../../db/index.js', () => ({ db: { taskSyncMeta: { get: vi.fn(), put: vi.fn() } } }));

import {
  fetchRiskData,
  isRiskDataFresh,
  lastTrackedEntries,
  slimTask,
  statusSinceEntries,
  MAX_PAGES,
} from '../riskData.js';
import { itemsFromRiskData } from '../atRisk.js';

const at = (y, m, d, h = 0) => new Date(y, m - 1, d, h).getTime();
const NOW = at(2026, 12, 15, 10); // Tuesday

const rawTask = (id, over = {}) => ({
  id,
  name: `Task ${id}`,
  url: `https://app.clickup.com/t/${id}`,
  status: { status: 'in progress', type: 'custom', color: '#c9a800', orderindex: 2 },
  assignees: [{ id: 10000001, username: 'Member One', email: 'x@example.com', initials: 'MO', color: '#fff' }],
  date_updated: String(NOW - 1000),
  description: 'long text',
  custom_fields: [{ id: 'f' }],
  list: { id: 'l1', name: 'List one', access: true },
  ...over,
});

function fakeClient({ pages, statusFails = false, entriesFail = false } = {}) {
  return {
    getOpenTeamTasksPage: vi.fn(async (ids, page) => pages[page] || { tasks: [], hasMore: false }),
    getBulkTimeInStatus: vi.fn(async (ids) => {
      if (statusFails) throw new Error('ClickUp API error: 400 - Time in status not enabled');
      return Object.fromEntries(ids.map((id) => [id, { current_status: { status: 'in progress', total_time: { by_minute: 10, since: String(at(2026, 12, 1, 9)) } } }]));
    }),
    getTimeEntries: vi.fn(async () => {
      if (entriesFail) throw new Error('boom');
      return [{ task: { id: 'a' }, start: String(at(2026, 12, 14, 9)), end: String(at(2026, 12, 14, 11)), duration: '7200000' }];
    }),
  };
}

describe('slimTask', () => {
  it('keeps only what the rules and the screen need', () => {
    const s = slimTask(rawTask('a'));
    expect(s).not.toHaveProperty('description');
    expect(s).not.toHaveProperty('custom_fields');
    expect(s.assignees[0]).not.toHaveProperty('email');
    expect(s.list).toEqual({ id: 'l1', name: 'List one' });
  });
});

describe('parsers', () => {
  it('reads both time-in-status shapes', () => {
    expect(statusSinceEntries({ a: { current_status: { total_time: { since: '100' } } } })).toEqual([['a', 100]]);
    expect(statusSinceEntries({ tasks: { b: { current_status: { since: '200' } } } })).toEqual([['b', 200]]);
    expect(statusSinceEntries(null)).toEqual([]);
  });

  it('keeps the latest tracking per task and counts a running timer as now', () => {
    const entries = [
      { task: { id: 'a' }, start: '100', end: '200', duration: '100' },
      { task: { id: 'a' }, start: '300', end: '400', duration: '100' },
      { task: { id: 'b' }, start: '500', duration: '-500' },
      { task: null, start: '1', end: '2' },
    ];
    expect(new Map(lastTrackedEntries(entries, 9999))).toEqual(new Map([['a', 400], ['b', 9999]]));
  });
});

describe('fetchRiskData', () => {
  it('pages until the last page and asks time in status only for active tasks', async () => {
    const client = fakeClient({
      pages: [
        { tasks: [rawTask('a'), rawTask('b', { status: { status: 'hold', type: 'custom' } })], hasMore: true },
        { tasks: [rawTask('c')], hasMore: false },
      ],
    });
    const data = await fetchRiskData({ client, assigneeIds: [10000001], settings: {}, now: NOW });
    expect(client.getOpenTeamTasksPage).toHaveBeenCalledTimes(2);
    expect(client.getBulkTimeInStatus).toHaveBeenCalledWith(['a', 'c']);
    expect(data.tasks.map((t) => t.id)).toEqual(['a', 'b', 'c']);
    expect(data.statusSinceAvailable).toBe(true);
    expect(data.trackingKnown).toBe(true);
    expect(data.truncated).toBe(false);
    // Cold window starts at the previous working day (Monday)
    const [fromSec] = client.getTimeEntries.mock.calls[0];
    expect(new Date(fromSec * 1000).getDate()).toBe(14);
  });

  it('stops at the page cap and says so', async () => {
    const pages = Array.from({ length: MAX_PAGES + 2 }, (_, i) => ({ tasks: [rawTask(`p${i}`)], hasMore: true }));
    const client = fakeClient({ pages });
    const data = await fetchRiskData({ client, assigneeIds: ['1'], settings: {}, now: NOW });
    expect(client.getOpenTeamTasksPage).toHaveBeenCalledTimes(MAX_PAGES);
    expect(data.truncated).toBe(true);
  });

  it('falls back when time in status or time entries fail', async () => {
    const client = fakeClient({ pages: [{ tasks: [rawTask('a')], hasMore: false }], statusFails: true, entriesFail: true });
    const data = await fetchRiskData({ client, assigneeIds: ['1'], settings: {}, now: NOW });
    expect(data.statusSinceAvailable).toBe(false);
    expect(data.statusSince).toEqual([]);
    expect(data.trackingKnown).toBe(false);
  });

  it('lets a failed task request fail the refresh', async () => {
    const client = fakeClient({ pages: [] });
    client.getOpenTeamTasksPage.mockRejectedValueOnce(new Error('429'));
    await expect(fetchRiskData({ client, assigneeIds: ['1'], settings: {}, now: NOW })).rejects.toThrow('429');
  });

  it('feeds the rules end to end', async () => {
    const client = fakeClient({ pages: [{ tasks: [rawTask('a'), rawTask('d', { due_date: String(at(2026, 12, 16, 4)) })], hasMore: false }] });
    const data = await fetchRiskData({ client, assigneeIds: ['10000001'], settings: {}, now: NOW });
    const items = itemsFromRiskData(data, { settings: {}, now: NOW });
    // 'a' is stuck since Dec 1 (exact), 'd' too, and 'd' is due tomorrow with no tracking
    const byId = Object.fromEntries(items.map((i) => [i.id, i]));
    expect(byId.a.reasons.map((r) => r.code)).toEqual(['stuck']);
    expect(byId.a.reasons[0].approx).toBe(false);
    expect(byId.d.reasons.map((r) => r.code).sort()).toEqual(['dueSoonCold', 'stuck']);
    expect(items[0].id).toBe('d');
  });
});

describe('itemsFromRiskData', () => {
  const data = { tasks: [slimTask(rawTask('a', { due_date: String(at(2026, 12, 1, 4)) }))], lastTracked: [], statusSince: [], trackingKnown: true };

  it('returns nothing when turned off', () => {
    expect(itemsFromRiskData(data, { settings: { risk: { enabled: false } }, now: NOW })).toEqual([]);
    expect(itemsFromRiskData(null, { settings: {} })).toEqual([]);
  });

  it('uses leave records by ClickUp id and the monitored members', () => {
    const leaves = [{ memberClickUpId: 10000001, type: 'annual', status: 'approved', startDate: '2026-12-15', endDate: '2026-12-31' }];
    const items = itemsFromRiskData(data, { settings: {}, leaves, now: NOW });
    expect(items[0].reasons.map((r) => r.code)).toContain('assigneeAway');
    expect(itemsFromRiskData(data, { settings: {}, memberIds: ['10000009'], now: NOW })).toEqual([]);
  });
});

describe('isRiskDataFresh', () => {
  it('is fresh within the refresh time for the same team', () => {
    const data = { fetchedAt: NOW - 5 * 60000, assigneeKey: '1,2' };
    expect(isRiskDataFresh(data, { now: NOW, refreshMinutes: 15, assigneeIds: ['2', '1'] })).toBe(true);
    expect(isRiskDataFresh(data, { now: NOW, refreshMinutes: 4, assigneeIds: ['1', '2'] })).toBe(false);
    expect(isRiskDataFresh(data, { now: NOW, refreshMinutes: 15, assigneeIds: ['1'] })).toBe(false);
    expect(isRiskDataFresh(null, { now: NOW, refreshMinutes: 15 })).toBe(false);
  });
});
