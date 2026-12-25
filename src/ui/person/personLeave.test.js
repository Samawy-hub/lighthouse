import { describe, it, expect } from 'vitest';
import { personLeave } from './personLeave.js';
import { withDefaults } from '../../rules/settings.js';

const TODAY = '2026-12-24';

function makeSettings(overrides = {}) {
  return withDefaults({
    people: {
      '101': { show: true, annual: 30, sick: 10, home: 2 },
      '103': { show: true, annual: 20, sick: 8, home: 2 },
      '108': { show: true, annual: 30, sick: 10, home: 2 },
    },
    holidays: [{ day: '2026-12-27', name: 'Sample Holiday' }],
    leave: { carryMax: 10, formUrl: '' },
    ...overrides,
  });
}

describe('personLeave', () => {
  it('returns null when leaves have not loaded', () => {
    expect(personLeave('101', null, [], TODAY, makeSettings())).toBeNull();
    expect(personLeave('101', undefined, [], TODAY, makeSettings())).toBeNull();
  });

  it('returns year balances, monthly home count, and carry-over loss from rules/leave.js', () => {
    const leaves = [
      // Past approved annual leave (3 working days: Sun 2026-12-13..Tue 2026-12-15)
      { id: 'l1', user: '101', type: 'Family Affairs', from: '2026-12-13', to: '2026-12-15', state: 'approved', home: false, problem: null },
      // Past approved sick leave (1 day)
      { id: 'l2', user: '101', type: 'Sick', from: '2026-12-16', to: '2026-12-16', state: 'approved', home: false, problem: null },
      // Home day this month (Dec)
      { id: 'h1', user: '101', type: 'Other', from: '2026-12-21', to: '2026-12-21', state: 'approved', home: true, problem: null },
      // Home day last month (Nov) - must not count in Dec
      { id: 'h2', user: '101', type: 'Other', from: '2026-11-15', to: '2026-11-15', state: 'approved', home: true, problem: null },
      // Rejected leave - must not count or show in upcoming
      { id: 'l3', user: '101', type: 'Other', from: '2026-12-28', to: '2026-12-29', state: 'rejected', home: false, problem: null },
      // Broken leave - ignored everywhere
      { id: 'l4', user: '101', type: 'Other', from: null, to: null, state: 'waiting', home: false, problem: 'dates' },
    ];

    const res = personLeave('101', leaves, [], TODAY, makeSettings());
    expect(res.year).toBe('2026');
    expect(res.monthShort).toBe('Dec');
    expect(res.balance).toEqual({
      annual: { total: 30, used: 3, left: 27 },
      sick: { total: 10, used: 1, left: 9 },
      home: { total: 2, used: 1 },
      loses: 17,
    });
    expect(res.upcoming).toEqual([]);
    expect(res.backOn).toBeNull();
  });

  it('keeps past leave logged here for the days of the quiet line, and no other past leave', () => {
    const past = (id, day, loggedHere) => ({ id, user: '101', type: 'Sick', from: day, to: day, state: 'approved', home: false, problem: null, loggedHere });
    const leaves = [past('here', '2026-12-13', true), past('older', '2026-12-10', true), past('filed', '2026-12-14', false)];
    const res = personLeave('101', leaves, [], TODAY, makeSettings());
    expect(res.upcoming.map(({ leave }) => leave.id)).toEqual(['here']);
  });
  it('lists coming approved and waiting leaves sorted by date with working days and due books', () => {
    const leaves = [
      { id: 'lw2', user: '103', type: 'Without Cause', from: '2026-12-29', to: '2026-12-31', state: 'waiting', home: false, problem: null },
      { id: 'la1', user: '103', type: 'Other', from: '2026-12-28', to: '2026-12-28', state: 'approved', home: false, problem: null },
      // Another person's leave is excluded
      { id: 'other', user: '101', type: 'Other', from: '2026-12-29', to: '2026-12-30', state: 'waiting', home: false, problem: null },
    ];
    const tasks = [
      { id: 'b1', name: 'Harbor of Glass', assignees: ['103'], due: '2026-12-30' },
      { id: 'b2', name: 'Other Book', assignees: ['101'], due: '2026-12-30' },
    ];

    const res = personLeave('103', leaves, tasks, TODAY, makeSettings());
    expect(res.upcoming).toHaveLength(2);
    expect(res.upcoming[0].leave.id).toBe('la1');
    expect(res.upcoming[0].days).toBe(1);
    expect(res.upcoming[0].dueBooks).toEqual([]);

    expect(res.upcoming[1].leave.id).toBe('lw2');
    expect(res.upcoming[1].days).toBe(3);
    expect(res.upcoming[1].dueBooks.map((t) => t.id)).toEqual(['b1']);
  });

  it('computes backOn skipping weekends and holidays when on approved leave today', () => {
    // Today is Thu 2026-12-24; Fri 25 & Sat 26 are weekend; Sun 27 is a holiday -> back Mon 2026-12-28
    const leaves = [
      { id: 'cur', user: '108', type: 'Family Affairs', from: '2026-12-23', to: '2026-12-24', state: 'approved', home: false, problem: null },
    ];
    const res = personLeave('108', leaves, [], TODAY, makeSettings());
    expect(res.backOn).toBe('2026-12-28');
    expect(res.upcoming).toHaveLength(1);
    expect(res.upcoming[0].days).toBe(2);
  });

  it('preserves negative remaining balance when more days were used than quota', () => {
    const leaves = [
      { id: 'over', user: '103', type: 'Other', from: '2026-12-20', to: '2026-12-24', state: 'approved', home: false, problem: null },
    ];
    const s = makeSettings({ people: { '103': { show: true, annual: 3, sick: 5, home: 2 } } });
    const res = personLeave('103', leaves, [], TODAY, s);
    expect(res.balance.annual.left).toBe(-2);
    expect(res.balance.loses).toBe(0);
  });
});
