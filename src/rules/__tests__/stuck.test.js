import { describe, it, expect } from 'vitest';
import { withDefaults } from '../settings.js';
import { dayStart } from '../time.js';
import { openStatuses, stuckInfo, sortStuck } from '../stuck.js';

const base = withDefaults();

// Noon Cairo on a given Day
const noon = (day) => dayStart(day) + 12 * 3_600_000;

const book = (overrides = {}) => ({
  id: 't1',
  name: 'The Quiet Port',
  url: 'https://app.clickup.com/t/t1',
  listKey: 'digitization',
  listKind: 'books',
  status: 'in progress',
  statusType: 'custom',
  assignees: ['101'],
  due: null,
  priority: null,
  tags: [],
  action: null,
  projectId: null,
  bookTitle: null,
  updatedAt: noon('2026-12-20'),
  ...overrides,
});

const service = (overrides = {}) => ({
  id: 's1',
  name: 'Cover – The Quiet Port',
  url: 'https://app.clickup.com/t/s1',
  listKey: 'covers',
  listKind: 'services',
  status: 'in progress',
  statusType: 'custom',
  assignees: ['101'],
  due: null,
  priority: null,
  tags: [],
  action: 'Working on it',
  projectId: null,
  bookTitle: null,
  updatedAt: noon('2026-12-20'),
  ...overrides,
});

describe('openStatuses', () => {
  it('excludes closed, waiting, done, final, delivered, complete, but always keeps qc and author review', () => {
    const listStatuses = [
      { status: 'backlog', type: 'open' },
      { status: 'in progress', type: 'custom' },
      { status: 'qc', type: 'done' },
      { status: 'Author Review', type: 'done' },
      { status: 'sample', type: 'custom' },
      { status: 'hold', type: 'custom' },
      { status: 'blocked', type: 'custom' },
      { status: 'Final', type: 'custom' },
      { status: 'delivered', type: 'custom' },
      { status: 'ready done', type: 'done' },
      { status: 'complete', type: 'closed' },
      { status: 'closed', type: 'custom' },
    ];
    expect(openStatuses(listStatuses, ['Backlog'])).toEqual([
      'in progress',
      'qc',
      'Author Review',
      'sample',
      'hold',
      'blocked',
    ]);
  });
});

describe('stuckInfo', () => {
  describe('step limits and working-day counting', () => {
    it('arrived Thursday 12-17 with limit 1 -> stuckSince 12-20', () => {
      const task = book({ status: 'help' }); // digitization.help = 1
      expect(
        stuckInfo(task, { since: noon('2026-12-17'), today: '2026-12-19' }, base),
      ).toBeNull();
      expect(
        stuckInfo(task, { since: noon('2026-12-17'), today: '2026-12-20' }, base),
      ).toEqual({
        why: 'step',
        stuckSince: '2026-12-20',
        days: 1,
        limit: 1,
      });
    });

    it('arrived Friday 12-18 (day off) with limit 1 -> arrives Sunday 12-20, stuckSince 12-21', () => {
      const task = book({ status: 'help' }); // limit 1
      expect(
        stuckInfo(task, { since: noon('2026-12-18'), today: '2026-12-20' }, base),
      ).toBeNull();
      expect(
        stuckInfo(task, { since: noon('2026-12-18'), today: '2026-12-21' }, base),
      ).toEqual({
        why: 'step',
        stuckSince: '2026-12-21',
        days: 1,
        limit: 1,
      });
    });

    it('arrived Sunday 12-13 with limit 3 -> stuckSince 12-16', () => {
      const task = book({ status: 'in progress' }); // digitization['in progress'] = 3
      expect(
        stuckInfo(task, { since: noon('2026-12-13'), today: '2026-12-15' }, base),
      ).toBeNull();
      expect(
        stuckInfo(task, { since: noon('2026-12-13'), today: '2026-12-16' }, base),
      ).toEqual({
        why: 'step',
        stuckSince: '2026-12-16',
        days: 3,
        limit: 3,
      });
      expect(
        stuckInfo(task, { since: noon('2026-12-13'), today: '2026-12-20' }, base),
      ).toEqual({
        why: 'step',
        stuckSince: '2026-12-16',
        days: 5,
        limit: 3,
      });
    });

    it('skips a listed holiday inside the working-day count', () => {
      const s = withDefaults({
        holidays: [{ day: '2026-12-15', name: 'Midweek Holiday' }],
      });
      const task = book({ status: 'in progress' }); // limit 3
      // Arrived Sun 12-13: Mon 12-14 (1), Tue 12-15 (holiday), Wed 12-16 (2), Thu 12-17 (3)
      expect(stuckInfo(task, { since: noon('2026-12-13'), today: '2026-12-16' }, s)).toBeNull();
      expect(stuckInfo(task, { since: noon('2026-12-13'), today: '2026-12-17' }, s)).toEqual({
        why: 'step',
        stuckSince: '2026-12-17',
        days: 3,
        limit: 3,
      });
    });

    it('treats qc and author review (type done) as not finished for books and services', () => {
      const qcBook = book({ status: 'QC', statusType: 'done' }); // digitization.qc = 2
      expect(
        stuckInfo(qcBook, { since: noon('2026-12-13'), today: '2026-12-15' }, base),
      ).toEqual({
        why: 'step',
        stuckSince: '2026-12-15',
        days: 2,
        limit: 2,
      });

      const arService = service({
        status: 'Author Review',
        statusType: 'done',
        action: 'Ready for Review', // limit 2
      });
      expect(
        stuckInfo(arService, { since: noon('2026-12-13'), today: '2026-12-15' }, base),
      ).toEqual({
        why: 'step',
        stuckSince: '2026-12-15',
        days: 2,
        limit: 2,
      });
    });
  });

  describe('due dates and combining reasons', () => {
    it('due today -> stuckSince today, why due (even on a day off)', () => {
      const task = book({ due: '2026-12-20' });
      expect(
        stuckInfo(task, { since: noon('2026-12-20'), today: '2026-12-20' }, base),
      ).toEqual({
        why: 'due',
        stuckSince: '2026-12-20',
        days: 0,
        limit: 3,
      });

      const fridayDue = book({ due: '2026-12-25' });
      expect(
        stuckInfo(fridayDue, { since: noon('2026-12-24'), today: '2026-12-25' }, base),
      ).toEqual({
        why: 'due',
        stuckSince: '2026-12-25',
        days: 0,
        limit: 3,
      });
    });

    it('due yesterday and over its limit since Sunday -> earlier day wins (Sunday, step)', () => {
      // Today Tuesday 12-22; due Monday 12-21; arrived Thu 12-17 with limit 1 -> step stuck since Sun 12-20
      const task = book({ status: 'help', due: '2026-12-21' });
      expect(
        stuckInfo(task, { since: noon('2026-12-17'), today: '2026-12-22' }, base),
      ).toEqual({
        why: 'step',
        stuckSince: '2026-12-20',
        days: 3,
        limit: 1,
      });
    });

    it('on the same day, due wins over step', () => {
      const task = book({ status: 'help', due: '2026-12-20' });
      expect(
        stuckInfo(task, { since: noon('2026-12-17'), today: '2026-12-20' }, base),
      ).toEqual({
        why: 'due',
        stuckSince: '2026-12-20',
        days: 1,
        limit: 1,
      });
    });

    it('when since is unknown (null), judges by due date only', () => {
      expect(
        stuckInfo(book({ due: null }), { since: null, today: '2026-12-20' }, base),
      ).toBeNull();
      expect(
        stuckInfo(book({ due: '2026-12-19' }), { since: null, today: '2026-12-20' }, base),
      ).toEqual({
        why: 'due',
        stuckSince: '2026-12-19',
        days: null,
        limit: 3,
      });
    });
  });

  describe('excluded statuses, no-limit steps, and services', () => {
    it('returns null when overdue on hold, backlog, blocked, or service action On Hold', () => {
      const ctx = { since: noon('2026-12-01'), today: '2026-12-20' };
      expect(stuckInfo(book({ status: 'hold', due: '2026-12-10' }), ctx, base)).toBeNull();
      expect(stuckInfo(book({ status: 'backlog', due: '2026-12-10' }), ctx, base)).toBeNull();
      expect(stuckInfo(book({ status: 'blocked', due: '2026-12-10' }), ctx, base)).toBeNull();
      expect(
        stuckInfo(service({ action: 'On Hold', due: '2026-12-10' }), ctx, base),
      ).toBeNull();
    });

    it('returns null for finished statuses (final, delivered, complete, closed, other done) and counts lists', () => {
      const ctx = { since: noon('2026-12-01'), today: '2026-12-20' };
      expect(
        stuckInfo(service({ status: 'final', due: '2026-12-10' }), ctx, base),
      ).toBeNull();
      expect(
        stuckInfo(service({ status: 'delivered', due: '2026-12-10' }), ctx, base),
      ).toBeNull();
      expect(
        stuckInfo(book({ status: 'complete', statusType: 'closed', due: '2026-12-10' }), ctx, base),
      ).toBeNull();
      expect(
        stuckInfo(book({ status: 'published', statusType: 'done', due: '2026-12-10' }), ctx, base),
      ).toBeNull();
      expect(
        stuckInfo(
          book({ listKey: 'filesExceptions', listKind: 'counts', due: '2026-12-10' }),
          ctx,
          base,
        ),
      ).toBeNull();
    });

    it('in production: overdue -> due; 60 days with no due date -> null', () => {
      const audio = (overrides = {}) =>
        book({
          listKey: 'audiobooks',
          status: 'in production',
          ...overrides,
        });

      expect(
        stuckInfo(
          audio({ due: '2026-12-19' }),
          { since: noon('2026-10-01'), today: '2026-12-20' },
          base,
        ),
      ).toMatchObject({
        why: 'due',
        stuckSince: '2026-12-19',
        limit: null,
      });

      expect(
        stuckInfo(
          audio({ due: null }),
          { since: noon('2026-10-01'), today: '2026-12-20' },
          base,
        ),
      ).toBeNull();
    });

    it('a status with no limit (missing or null) -> null unless due', () => {
      const s = {
        ...base,
        limits: {
          ...base.limits,
          digitization: { ...base.limits.digitization, 'new step': null },
        },
      };
      const unknownStatus = book({ status: 'brand new status', due: null });
      const nullLimitStatus = book({ status: 'new step', due: null });
      const ctx = { since: noon('2026-12-01'), today: '2026-12-20' };

      expect(stuckInfo(unknownStatus, ctx, s)).toBeNull();
      expect(stuckInfo(nullLimitStatus, ctx, s)).toBeNull();
      expect(
        stuckInfo(book({ status: 'brand new status', due: '2026-12-20' }), ctx, s),
      ).toMatchObject({ why: 'due', stuckSince: '2026-12-20', limit: null });
    });

    it('a service uses limits.services by Current Action (trimmed, case-insensitive) and has none with no action', () => {
      // Ready for Client limit is 1; arrived Sun 12-20 -> stuck Mon 12-21
      const sTask = service({ action: ' ready for client ' });
      expect(
        stuckInfo(sTask, { since: noon('2026-12-20'), today: '2026-12-21' }, base),
      ).toEqual({
        why: 'step',
        stuckSince: '2026-12-21',
        days: 1,
        limit: 1,
      });

      // No action -> no step limit, unless due
      const noAction = service({ action: null, due: null });
      expect(
        stuckInfo(noAction, { since: noon('2026-12-01'), today: '2026-12-21' }, base),
      ).toBeNull();
      expect(
        stuckInfo(
          service({ action: null, due: '2026-12-21' }),
          { since: noon('2026-12-01'), today: '2026-12-21' },
          base,
        ),
      ).toMatchObject({ why: 'due', stuckSince: '2026-12-21', limit: null });
    });
  });
});

describe('sortStuck', () => {
  it('orders by stuckSince newest first, then earlier due, then title, without mutating input', () => {
    const items = [
      {
        task: book({ id: 'a', name: 'Zebra', due: null }),
        info: { why: 'step', stuckSince: '2026-12-16', days: 5, limit: 3 },
      },
      {
        task: book({ id: 'b', name: 'Beta', due: '2026-12-22' }),
        info: { why: 'step', stuckSince: '2026-12-20', days: 1, limit: 1 },
      },
      {
        task: book({ id: 'c', name: 'Alpha', due: '2026-12-22' }),
        info: { why: 'step', stuckSince: '2026-12-20', days: 1, limit: 1 },
      },
      {
        task: book({ id: 'd', name: 'Gamma', due: '2026-12-20' }),
        info: { why: 'due', stuckSince: '2026-12-20', days: 1, limit: 1 },
      },
      {
        task: book({ id: 'e', name: 'Delta', due: null }),
        info: { why: 'step', stuckSince: '2026-12-20', days: 1, limit: 1 },
      },
    ];
    const snapshot = items.map((x) => x.task.id);
    const sorted = sortStuck(items);

    expect(sorted).not.toBe(items);
    expect(items.map((x) => x.task.id)).toEqual(snapshot);
    // 12-20 group first: due 12-20 (d), then due 12-22 Alpha (c) before Beta (b), then no due (e); then 12-16 (a)
    expect(sorted.map((x) => x.task.id)).toEqual(['d', 'c', 'b', 'e', 'a']);
  });
});
