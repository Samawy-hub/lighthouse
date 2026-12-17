import { describe, it, expect } from 'vitest';
import { classifyStatus, getStatusRules, isDoneStatus } from '../taskStatus';

describe('classifyStatus defaults', () => {
  it.each([
    [{ status: 'ready', type: 'closed' }, 'done'],
    [{ status: 'published', type: 'closed' }, 'done'],
    [{ status: 'author review', type: 'done' }, 'done'],
    [{ status: 'qc', type: 'done' }, 'done'],
    [{ status: 'in progress', type: 'custom' }, 'progress'],
    [{ status: 'processing', type: 'custom' }, 'progress'],
    [{ status: 'backlog', type: 'open' }, 'progress'],
    [{ status: 'needs fix', type: 'open' }, 'progress'],
    [{ status: 'stopped', type: 'custom' }, 'excluded'],
    [{ status: 'hold', type: 'custom' }, 'excluded'],
    [{ status: 'On Hold', type: 'custom' }, 'excluded'],
    [{ status: 'help', type: 'custom' }, 'excluded'],
    [{ status: 'blocked', type: 'open' }, 'excluded'],
  ])('%o is %s', (status, expected) => {
    expect(classifyStatus(status)).toBe(expected);
  });

  it('matches excluded words as whole words only', () => {
    expect(classifyStatus({ status: 'helpdesk triage', type: 'custom' })).toBe('progress');
    expect(classifyStatus({ status: 'household', type: 'custom' })).toBe('progress');
  });

  it('a done-sounding custom status is in progress when its type says so', () => {
    expect(classifyStatus({ status: 'ready for qc', type: 'custom' })).toBe('progress');
  });

  it('falls back to the name only when there is no type', () => {
    expect(classifyStatus('Complete')).toBe('done');
    expect(classifyStatus({ status: 'done' })).toBe('done');
    expect(classifyStatus({ status: 'working' })).toBe('progress');
    expect(classifyStatus(undefined)).toBe('progress');
  });
});

describe('classifyStatus with Settings', () => {
  it('a per-status choice wins', () => {
    const rules = { statuses: { 'author review': 'progress', 'Ready For QC': 'done', stopped: 'progress' } };
    expect(classifyStatus({ status: 'Author Review', type: 'done' }, rules)).toBe('progress');
    expect(classifyStatus({ status: 'ready for qc', type: 'custom' }, rules)).toBe('done');
    expect(classifyStatus({ status: 'stopped', type: 'custom' }, rules)).toBe('progress');
  });
  it('doneTypes can be narrowed', () => {
    expect(isDoneStatus({ status: 'qc', type: 'done' }, { doneTypes: ['closed'] })).toBe(false);
  });
  it('ignores invalid choices', () => {
    expect(getStatusRules({ statuses: { x: 'maybe' }, doneTypes: 'closed' })).toEqual({ doneTypes: ['closed', 'done'], statuses: {} });
  });
});
