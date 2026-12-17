import { describe, it, expect } from 'vitest';
import {
  assessTask,
  assessTasks,
  effectiveDueMs,
  getRiskSettings,
  riskCountsByMember,
  riskTotals,
  shiftWorkingDays,
  upcomingWorkingDays,
  workingDaysBetween,
  DEFAULT_RISK_SETTINGS,
} from '../atRisk.js';

// Tests run with TZ=Africa/Cairo. Work week Sunday to Thursday.
const at = (y, m, d, h = 0, min = 0) => new Date(y, m - 1, d, h, min).getTime();
const NOW = at(2026, 12, 15, 10); // Tuesday 15 Dec 2026, 10:00
const schedule = { workDays: [0, 1, 2, 3, 4], publicHolidays: [] };

const member = { id: 10000001, username: 'Member One', initials: 'MO' };
const other = { id: 10000002, username: 'Member Two', initials: 'MT' };

const task = (over = {}) => ({
  id: 't1',
  name: 'Typeset book',
  url: 'https://app.clickup.com/t/t1',
  status: { status: 'in progress', type: 'custom', color: '#c9a800' },
  assignees: [member],
  date_updated: String(NOW - 60 * 60 * 1000),
  ...over,
});

const ctx = (over = {}) => ({
  now: NOW,
  schedule,
  riskSettings: getRiskSettings(),
  statusRules: undefined,
  lastTrackedAt: new Map(),
  trackingKnown: true,
  statusSince: new Map(),
  leavesByMember: new Map(),
  memberIds: null,
  ...over,
});

describe('working days', () => {
  it('counts working days after the start day up to today', () => {
    // Sun 13 -> Tue 15: Mon, Tue
    expect(workingDaysBetween(at(2026, 12, 13, 9), NOW, schedule)).toBe(2);
    // Thu 10 -> Tue 15: Sun, Mon, Tue (Fri and Sat are off)
    expect(workingDaysBetween(at(2026, 12, 10, 9), NOW, schedule)).toBe(3);
    expect(workingDaysBetween(NOW, NOW, schedule)).toBe(0);
  });

  it('skips public holidays', () => {
    const s = { ...schedule, publicHolidays: ['2026-12-14'] };
    expect(workingDaysBetween(at(2026, 12, 13, 9), NOW, s)).toBe(1);
  });

  it('shifts across the weekend', () => {
    const thu = at(2026, 12, 17, 12);
    expect(shiftWorkingDays(thu, 1, schedule).getDate()).toBe(20); // Sunday
    expect(shiftWorkingDays(at(2026, 12, 20, 9), -1, schedule).getDate()).toBe(17); // Thursday
  });

  it('lists upcoming working days from today', () => {
    const days = upcomingWorkingDays(at(2026, 12, 17, 9), 2, schedule);
    expect(days.map((d) => d.getDate())).toEqual([17, 20]);
    // Starting on a Friday, today is not a working day
    expect(upcomingWorkingDays(at(2026, 12, 18, 9), 1, schedule)[0].getDate()).toBe(20);
  });
});

describe('effectiveDueMs', () => {
  it('treats a date-only due date as the end of that day', () => {
    const due = at(2026, 12, 15, 4); // ClickUp's 04:00 for date-only due dates
    const end = effectiveDueMs({ due_date: String(due) });
    expect(new Date(end).getHours()).toBe(23);
    expect(new Date(end).getDate()).toBe(15);
  });

  it('keeps a due date that has a time', () => {
    const due = at(2026, 12, 15, 14, 30);
    expect(effectiveDueMs({ due_date: String(due) })).toBe(due);
    expect(effectiveDueMs({ due_date: String(at(2026, 12, 15, 0)), due_date_time: true })).toBe(at(2026, 12, 15, 0));
  });

  it('returns null without a due date', () => {
    expect(effectiveDueMs({})).toBeNull();
    expect(effectiveDueMs({ due_date: null })).toBeNull();
  });
});

describe('settings', () => {
  it('uses defaults and clamps bad values', () => {
    expect(getRiskSettings()).toEqual({ ...DEFAULT_RISK_SETTINGS });
    const s = getRiskSettings({ stuckWorkingDays: -4, estimateWarnPercent: 120, estimateHighPercent: 90, parkedStatuses: [' Processing ', 'processing', ''] });
    expect(s.stuckWorkingDays).toBe(1);
    expect(s.estimateHighPercent).toBe(120); // never below the warning
    expect(s.parkedStatuses).toEqual(['processing']);
  });
});

describe('assessTask signals', () => {
  it('returns null for a healthy task', () => {
    expect(assessTask(task(), ctx())).toBeNull();
  });

  it('flags an overdue task as high', () => {
    const item = assessTask(task({ due_date: String(at(2026, 12, 13, 4)) }), ctx());
    expect(item.level).toBe('high');
    expect(item.reasons[0].code).toBe('overdue');
    expect(item.reasons[0].text).toMatch(/Overdue by 2 working days/);
  });

  it('does not call a date-only task due today overdue', () => {
    expect(assessTask(task({ due_date: String(at(2026, 12, 15, 4)) }), ctx({
      lastTrackedAt: new Map([['t1', NOW - 1000]]),
    }))).toBeNull();
  });

  it('flags due soon with no recent tracking as medium', () => {
    const due = String(at(2026, 12, 17, 4)); // Thursday, 2 working days ahead
    const item = assessTask(task({ due_date: due }), ctx());
    expect(item.level).toBe('medium');
    expect(item.reasons.map((r) => r.code)).toEqual(['dueSoonCold']);
  });

  it('does not flag due soon when someone tracked time yesterday', () => {
    const due = String(at(2026, 12, 17, 4));
    const tracked = new Map([['t1', at(2026, 12, 14, 15)]]); // Monday afternoon
    expect(assessTask(task({ due_date: due }), ctx({ lastTrackedAt: tracked }))).toBeNull();
  });

  it('skips the cold check when tracking data is missing', () => {
    const due = String(at(2026, 12, 17, 4));
    expect(assessTask(task({ due_date: due }), ctx({ trackingKnown: false }))).toBeNull();
  });

  it('does not flag a due date beyond the window', () => {
    const due = String(at(2026, 12, 20, 4)); // Sunday is 3 working days ahead
    expect(assessTask(task({ due_date: due }), ctx())).toBeNull();
  });

  it('warns at 80% of the estimate and raises at 100%', () => {
    const hour = 3600000;
    const warn = assessTask(task({ time_estimate: 10 * hour, time_spent: 8 * hour }), ctx());
    expect(warn.level).toBe('low');
    expect(warn.reasons[0].text).toBe('Time spent 80% of estimate (8h of 10h)');
    const over = assessTask(task({ time_estimate: 10 * hour, time_spent: 12 * hour }), ctx());
    expect(over.level).toBe('medium');
    expect(assessTask(task({ time_estimate: 10 * hour, time_spent: 7 * hour }), ctx())).toBeNull();
  });

  it('uses time in status when available', () => {
    const since = new Map([['t1', at(2026, 12, 8, 9)]]); // Tue 8 -> Tue 15 = 5 working days
    const item = assessTask(task(), ctx({ statusSince: since }));
    expect(item.level).toBe('low');
    expect(item.reasons[0]).toMatchObject({ code: 'stuck', approx: false });
    expect(item.reasons[0].text).toBe('In "in progress" for 5 working days');
  });

  it('falls back to the last update and says approx.', () => {
    const item = assessTask(task({ date_updated: String(at(2026, 12, 8, 9)) }), ctx());
    expect(item.reasons[0]).toMatchObject({ code: 'stuck', approx: true });
    expect(item.reasons[0].text).toMatch(/\(approx\.\)$/);
  });

  it('is not stuck at exactly the limit', () => {
    const since = new Map([['t1', at(2026, 12, 10, 9)]]); // 3 working days
    expect(assessTask(task(), ctx({ statusSince: since }))).toBeNull();
  });

  it('makes a long-stuck task medium', () => {
    const since = new Map([['t1', at(2026, 11, 1, 9)]]);
    expect(assessTask(task(), ctx({ statusSince: since })).level).toBe('medium');
  });

  it('flags a task whose only assignee is on leave', () => {
    const leaves = new Map([['10000001', [{ type: 'annual', status: 'approved', startDate: '2026-12-15', endDate: '2026-12-21' }]]]);
    const low = assessTask(task(), ctx({ leavesByMember: leaves }));
    expect(low.level).toBe('low');
    expect(low.reasons[0].code).toBe('assigneeAway');
    expect(low.reasons[0].text).toMatch(/on leave until Mon/);
    const due = String(at(2026, 12, 17, 4));
    const medium = assessTask(task({ due_date: due }), ctx({ leavesByMember: leaves, trackingKnown: false }));
    expect(medium.level).toBe('medium');
  });

  it('ignores pending leave, half days, WFH and tasks with someone still at work', () => {
    const pending = new Map([['10000001', [{ type: 'annual', status: 'pending', startDate: '2026-12-15', endDate: '2026-12-21' }]]]);
    expect(assessTask(task(), ctx({ leavesByMember: pending }))).toBeNull();
    const half = new Map([['10000001', [{ type: 'annual', status: 'approved', startDate: '2026-12-15', endDate: '2026-12-15', dayFraction: 0.5 }]]]);
    expect(assessTask(task(), ctx({ leavesByMember: half }))).toBeNull();
    const wfh = new Map([['10000001', [{ type: 'wfh', status: 'approved', startDate: '2026-12-15', endDate: '2026-12-21' }]]]);
    expect(assessTask(task(), ctx({ leavesByMember: wfh }))).toBeNull();
    const away = new Map([['10000001', [{ type: 'annual', status: 'approved', startDate: '2026-12-15', endDate: '2026-12-21' }]]]);
    expect(assessTask(task({ assignees: [member, other] }), ctx({ leavesByMember: away }))).toBeNull();
  });

  it('needs leave for the whole lookahead', () => {
    const oneDay = new Map([['10000001', [{ type: 'annual', status: 'approved', startDate: '2026-12-15', endDate: '2026-12-15' }]]]);
    expect(assessTask(task(), ctx({ leavesByMember: oneDay }))).toBeNull();
  });

  it('two medium signals make a task high', () => {
    const hour = 3600000;
    const item = assessTask(task({ due_date: String(at(2026, 12, 17, 4)), time_estimate: hour, time_spent: 2 * hour }), ctx());
    expect(item.level).toBe('high');
    expect(item.reasons).toHaveLength(2);
  });
});

describe('what is never at risk', () => {
  const overdue = { due_date: String(at(2026, 12, 1, 4)) };

  it('skips done, closed and excluded statuses', () => {
    expect(assessTask(task({ ...overdue, status: { status: 'complete', type: 'closed' } }), ctx())).toBeNull();
    expect(assessTask(task({ ...overdue, status: { status: 'qc', type: 'done' } }), ctx())).toBeNull();
    for (const s of ['stopped', 'hold', 'help', 'blocked']) {
      expect(assessTask(task({ ...overdue, status: { status: s, type: 'custom' } }), ctx())).toBeNull();
    }
  });

  it('skips parked statuses from Settings and per-status choices', () => {
    const rs = getRiskSettings({ parkedStatuses: ['Processing'] });
    expect(assessTask(task({ ...overdue, status: { status: 'processing', type: 'custom' } }), ctx({ riskSettings: rs }))).toBeNull();
    const rules = { statuses: { 'added to console': 'excluded' } };
    expect(assessTask(task({ ...overdue, status: { status: 'added to console', type: 'custom' } }), ctx({ statusRules: rules }))).toBeNull();
  });

  it('skips tasks with no monitored assignee', () => {
    expect(assessTask(task({ ...overdue, assignees: [] }), ctx())).toBeNull();
    expect(assessTask(task(overdue), ctx({ memberIds: new Set(['10000002']) }))).toBeNull();
    const item = assessTask(task({ ...overdue, assignees: [member, other] }), ctx({ memberIds: new Set(['10000002']) }));
    expect(item.assignees.map((a) => a.id)).toEqual(['10000002']);
  });
});

describe('assessTasks and counts', () => {
  const hour = 3600000;
  const tasks = [
    task({ id: 'a', name: 'Low one', time_estimate: 10 * hour, time_spent: 9 * hour }),
    task({ id: 'b', name: 'High one', due_date: String(at(2026, 12, 10, 4)) }),
    task({ id: 'c', name: 'Medium one', due_date: String(at(2026, 12, 16, 4)), assignees: [other] }),
    task({ id: 'b', name: 'Duplicate', due_date: String(at(2026, 12, 10, 4)) }),
    task({ id: 'd', name: 'Fine' }),
  ];

  it('sorts by level and drops duplicates', () => {
    const items = assessTasks(tasks, ctx());
    expect(items.map((i) => i.id)).toEqual(['b', 'c', 'a']);
  });

  it('counts per member and in total', () => {
    const items = assessTasks(tasks, ctx());
    const counts = riskCountsByMember(items);
    expect(counts.get('10000001')).toEqual({ high: 1, medium: 0, low: 1, total: 2 });
    expect(counts.get('10000002')).toEqual({ high: 0, medium: 1, low: 0, total: 1 });
    expect(riskTotals(items)).toEqual({ high: 1, medium: 1, low: 1, total: 3 });
  });
});
