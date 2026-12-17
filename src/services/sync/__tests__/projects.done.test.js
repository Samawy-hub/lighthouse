import { describe, it, expect, vi } from 'vitest';

vi.mock('../../taskCacheV2', () => ({ taskCacheV2: { get: () => null, cache: new Map() } }));

import { calculateFastProjectBreakdown } from '../projects';

const entry = (id, status, type) => ({
  id: `e-${id}`,
  duration: '3600000',
  start: '1765782000000',
  end: '1765785600000',
  user: { id: 1001, username: 'Dalia Ismail' },
  task: { id, name: `Task ${id}`, status: { status, type, color: '#10b981' } },
  task_location: { list_name: 'Sample Project' },
});

describe('calculateFastProjectBreakdown done count (A-010 / A-061)', () => {
  const entries = [
    entry('t1', 'ready', 'closed'),
    entry('t2', 'author review', 'done'),
    entry('t3', 'processing', 'custom'),
    entry('t4', 'stopped', 'custom'),
  ];

  it('uses the same done rule as member cards', () => {
    const result = calculateFastProjectBreakdown(entries, {}, null);
    expect(result['Sample Project'].completedTasks).toBe(2);
  });

  it('follows the Settings mapping', () => {
    const rules = { statuses: { 'author review': 'progress' } };
    const result = calculateFastProjectBreakdown(entries, {}, null, rules);
    expect(result['Sample Project'].completedTasks).toBe(1);
  });
});
