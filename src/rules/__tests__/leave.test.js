import { describe, it, expect } from 'vitest';
import { withDefaults } from '../settings.js';
import {
  leaveDaysOf,
  workDaysIn,
  overlapping,
  balance,
  balanceAfter,
  unexplained,
  dueWhileAway,
  othersOff,
} from '../leave.js';

const base = withDefaults();

function mkLeave(overrides = {}) {
  return {
    id: 'lv-1',
    url: 'https://example.test/t/lv-1',
    user: '101',
    type: 'Family Affairs',
    from: '2026-12-20',
    to: '2026-12-20',
    state: 'approved',
    filedAt: 1700000000000,
    home: false,
    loggedHere: false,
    problem: null,
    ...overrides,
  };
}

function mkTask(overrides = {}) {
  return {
    id: 'bk-1',
    name: 'The Quiet Port',
    url: 'https://example.test/t/bk-1',
    listKey: 'digitization',
    listKind: 'books',
    status: 'in progress',
    statusType: 'custom',
    assignees: ['101'],
    due: '2026-12-21',
    priority: null,
    tags: [],
    action: null,
    projectId: null,
    bookTitle: null,
    updatedAt: 1700000000000,
    ...overrides,
  };
}

describe('leave rules', () => {
  describe('workDaysIn and leaveDaysOf', () => {
    it('2026-12-29 to 2027-01-04 splits into 3 working days in 2026 and 2 in 2027', () => {
      const leave = mkLeave({ from: '2026-12-29', to: '2027-01-04' });
      expect(workDaysIn(leave, base)).toBe(5);

      const days = leaveDaysOf('101', [leave], base);
      expect([...days.keys()]).toEqual([
        '2026-12-29',
        '2026-12-30',
        '2026-12-31',
        '2027-01-03',
        '2027-01-04',
      ]);
      expect(balance('101', [leave], '2026-12-25', base).annual.used).toBe(3);
      expect(balance('101', [leave], '2027-01-10', base).annual.used).toBe(2);
    });

    it('Thursday to Sunday counts 2 working days (and skips holidays)', () => {
      // 2026-12-24 Thu, 25 Fri, 26 Sat, 27 Sun
      const leave = mkLeave({ from: '2026-12-24', to: '2026-12-27' });
      expect(workDaysIn(leave, base)).toBe(2);

      const days = leaveDaysOf('101', [leave], base);
      expect([...days.keys()]).toEqual(['2026-12-24', '2026-12-27']);

      const withHoliday = withDefaults({
        holidays: [{ day: '2026-12-27', name: 'Winter Holiday' }],
      });
      expect(workDaysIn(leave, withHoliday)).toBe(1);
      expect([...leaveDaysOf('101', [leave], withHoliday).keys()]).toEqual(['2026-12-24']);
    });

    it('two requests on one day, one of them Sick -> one day, Sick (in either order)', () => {
      const annual = mkLeave({ id: 'lv-a', type: 'Family Affairs', from: '2026-12-21', to: '2026-12-21' });
      const sick = mkLeave({ id: 'lv-s', type: 'Sick', from: '2026-12-21', to: '2026-12-21' });

      const map1 = leaveDaysOf('101', [annual, sick], base);
      expect(map1.size).toBe(1);
      expect(map1.get('2026-12-21')).toBe('sick');

      const map2 = leaveDaysOf('101', [sick, annual], base);
      expect(map2.size).toBe(1);
      expect(map2.get('2026-12-21')).toBe('sick');

      const bal = balance('101', [annual, sick], '2026-12-25', base);
      expect(bal.annual.used).toBe(1);
      expect(bal.sick).toEqual({ used: 1 });
    });

    it('compares type names trimmed and lower-cased; only sick is sick, and every type is used from the one number', () => {
      const leaves = [
        mkLeave({ id: '1', type: 'Family Affairs', from: '2026-12-20', to: '2026-12-20' }),
        mkLeave({ id: '2', type: 'Other', from: '2026-12-21', to: '2026-12-21' }),
        mkLeave({ id: '3', type: 'Without Cause', from: '2026-12-22', to: '2026-12-22' }),
        mkLeave({ id: '4', type: 'Mystery Type', from: '2026-12-23', to: '2026-12-23' }),
        mkLeave({ id: '5', type: null, from: '2026-12-24', to: '2026-12-24' }),
        mkLeave({ id: '6', type: '  SiCk  ', from: '2026-12-27', to: '2026-12-27' }),
      ];

      const map = leaveDaysOf('101', leaves, base);
      expect(map.get('2026-12-20')).toBe('annual');
      expect(map.get('2026-12-21')).toBe('annual');
      expect(map.get('2026-12-22')).toBe('annual');
      expect(map.get('2026-12-23')).toBe('annual');
      expect(map.get('2026-12-24')).toBe('annual');
      expect(map.get('2026-12-27')).toBe('sick');

      const bal = balance('101', leaves, '2026-12-25', base);
      expect(bal.annual.used).toBe(6);
      expect(bal.sick.used).toBe(1);
    });

    it('waiting, rejected, and home requests are excluded from leaveDaysOf and leave balance', () => {
      const leaves = [
        mkLeave({ id: '1', state: 'waiting', from: '2026-12-20', to: '2026-12-21' }),
        mkLeave({ id: '2', state: 'rejected', type: 'Sick', from: '2026-12-22', to: '2026-12-22' }),
        mkLeave({ id: '3', state: 'approved', home: true, from: '2026-12-23', to: '2026-12-23' }),
      ];

      expect(leaveDaysOf('101', leaves, base).size).toBe(0);
      const bal = balance('101', leaves, '2026-12-25', base);
      expect(bal.annual.used).toBe(0);
      expect(bal.sick.used).toBe(0);
      expect(bal.home.used).toBe(1);
    });
  });

  describe('balance', () => {
    it('30 days a year, 3 used, carry 10 -> left 27, loses 17', () => {
      const leaves = [mkLeave({ from: '2026-12-20', to: '2026-12-22' })];
      const bal = balance('101', leaves, '2026-12-25', base);
      expect(bal).toEqual({
        annual: { total: 30, used: 3, left: 27 },
        sick: { used: 0 },
        home: { total: 2, used: 0 },
        loses: 17,
      });
    });

    it('40 days, 23 used and 7 sick -> 30 used, 10 left, none lost', () => {
      const s = withDefaults({ people: { '101': { show: true, annual: 40 } } });
      const leaves = [
        mkLeave({ id: '1', from: '2026-03-01', to: '2026-03-31' }), // 23 working days
        mkLeave({ id: '2', type: 'Sick', from: '2026-05-03', to: '2026-05-11' }), // 7 working days
      ];
      expect(balance('101', leaves, '2026-12-25', s)).toEqual({
        annual: { total: 40, used: 30, left: 10 },
        sick: { used: 7 },
        home: { total: 2, used: 0 },
        loses: 0,
      });
    });

    it('30 days, 25 used -> left 5, loses 0', () => {
      // 5 full work weeks in 2026 (25 working days)
      const leaves = [
        mkLeave({ id: '1', from: '2026-01-04', to: '2026-01-08' }),
        mkLeave({ id: '2', from: '2026-02-01', to: '2026-02-05' }),
        mkLeave({ id: '3', from: '2026-03-01', to: '2026-03-05' }),
        mkLeave({ id: '4', from: '2026-04-05', to: '2026-04-09' }),
        mkLeave({ id: '5', from: '2026-05-03', to: '2026-05-07' }),
      ];
      const bal = balance('101', leaves, '2026-12-25', base);
      expect(bal.annual).toEqual({ total: 30, used: 25, left: 5 });
      expect(bal.loses).toBe(0);
    });

    it('more used than allowed -> left is negative, shown as it is, loses 0', () => {
      const s = withDefaults({
        people: { '101': { show: true, annual: 2, home: 2 } },
      });
      const leaves = [
        mkLeave({ id: '1', type: 'Other', from: '2026-12-20', to: '2026-12-23' }), // 4 days
        mkLeave({ id: '2', type: 'Sick', from: '2026-12-27', to: '2026-12-29' }), // 3 sick
      ];
      const bal = balance('101', leaves, '2026-12-25', s);
      expect(bal.annual).toEqual({ total: 2, used: 7, left: -5 });
      expect(bal.sick).toEqual({ used: 3 });
      expect(bal.loses).toBe(0);
    });

    it('includes future booked approved days in the same year and counts home only in today month', () => {
      const s = withDefaults({
        people: { '101': { show: true, annual: 21, home: 3 } },
      });
      const leaves = [
        mkLeave({ id: '1', from: '2026-11-01', to: '2026-11-02' }), // 2 days in Nov 2026
        mkLeave({ id: '2', from: '2026-12-27', to: '2026-12-28' }), // 2 booked days after today in Dec 2026
        mkLeave({ id: '3', home: true, from: '2026-11-10', to: '2026-11-10' }), // home in Nov -> excluded
        mkLeave({ id: '4', home: true, from: '2026-12-20', to: '2026-12-21' }), // 2 home days in Dec
        mkLeave({ id: '5', home: true, from: '2026-12-21', to: '2026-12-21' }), // duplicate day -> still 2
        mkLeave({ id: '6', home: true, state: 'waiting', from: '2026-12-22', to: '2026-12-22' }), // waiting -> excluded
        mkLeave({ id: '7', home: true, from: '2026-12-25', to: '2026-12-26' }), // Fri-Sat -> 0 work days
      ];
      const bal = balance('101', leaves, '2026-12-15', s);
      expect(bal.annual).toEqual({ total: 21, used: 4, left: 17 });
      expect(bal.sick).toEqual({ used: 0 });
      expect(bal.home).toEqual({ total: 3, used: 2 });
      expect(bal.loses).toBe(7);
    });

    it('uses default person numbers when user is missing from settings.people', () => {
      const bal = balance('999', [], '2026-12-25', base);
      expect(bal).toEqual({
        annual: { total: 30, used: 0, left: 30 },
        sick: { used: 0 },
        home: { total: 2, used: 0 },
        loses: 20,
      });
    });
  });

  describe('balanceAfter', () => {
    it('computes remaining balance in the calendar year of the request first day', () => {
      const existing = [
        mkLeave({ id: '1', from: '2026-12-20', to: '2026-12-21' }), // 2 annual in 2026
      ];
      // Waiting request crosses 2026 -> 2027 (3 working days in 2026, 2 in 2027)
      const req = mkLeave({ id: '2', state: 'waiting', from: '2026-12-29', to: '2027-01-04' });
      expect(balanceAfter(req, [...existing, req], '2026-12-25', base)).toEqual({
        left: 25, // 30 - (2 + 3)
      });

      // Waiting request starting in 2027 uses 2027's balance, not 2026's
      const nextYearReq = mkLeave({ id: '3', state: 'waiting', from: '2027-01-03', to: '2027-01-05' });
      expect(balanceAfter(nextYearReq, [...existing, nextYearReq], '2026-12-25', base)).toEqual({
        left: 27, // 30 - 3
      });
    });

    it('does not count days already covered by approved leave twice, of whatever type', () => {
      const approvedAnnual = mkLeave({ id: '1', type: 'Other', from: '2026-12-20', to: '2026-12-21' });
      const approvedSick = mkLeave({ id: '2', type: 'Sick', from: '2026-12-22', to: '2026-12-22' });

      // Annual request overlapping approved annual (21) and approved sick (22) plus new day (23)
      const reqAnnual = mkLeave({
        id: '3',
        state: 'waiting',
        type: 'Family Affairs',
        from: '2026-12-21',
        to: '2026-12-23',
      });
      // Days in 2026 become: 20, 21, 22, 23 -> 4 used -> 26 left
      expect(balanceAfter(reqAnnual, [approvedAnnual, approvedSick, reqAnnual], '2026-12-25', base)).toEqual({
        left: 26,
      });

      // Sick request for days that are approved already (20-21) takes nothing more: 20, 21, 22
      const reqSick = mkLeave({
        id: '4',
        state: 'waiting',
        type: '  sick ',
        from: '2026-12-20',
        to: '2026-12-21',
      });
      expect(balanceAfter(reqSick, [approvedAnnual, approvedSick, reqSick], '2026-12-25', base)).toEqual({
        left: 27, // 30 - 3
      });
    });
  });

  describe('overlapping', () => {
    it('returns same-person waiting or approved non-home leaves sharing calendar days, excluding self', () => {
      const req = mkLeave({ id: 'req', state: 'waiting', from: '2026-12-21', to: '2026-12-23' });
      const approvedOverlap = mkLeave({ id: 'a1', state: 'approved', from: '2026-12-20', to: '2026-12-21' });
      const waitingOverlap = mkLeave({ id: 'w1', state: 'waiting', from: '2026-12-23', to: '2026-12-24' });
      const rejectedOverlap = mkLeave({ id: 'r1', state: 'rejected', from: '2026-12-22', to: '2026-12-22' });
      const homeOverlap = mkLeave({ id: 'h1', state: 'approved', home: true, from: '2026-12-22', to: '2026-12-22' });
      const otherPerson = mkLeave({ id: 'o1', user: '102', state: 'approved', from: '2026-12-22', to: '2026-12-22' });
      const nonOverlap = mkLeave({ id: 'n1', state: 'approved', from: '2026-12-24', to: '2026-12-24' });

      const all = [req, approvedOverlap, waitingOverlap, rejectedOverlap, homeOverlap, otherPerson, nonOverlap];
      expect(overlapping(req, all)).toEqual([approvedOverlap, waitingOverlap]);
    });
  });

  describe('unexplained', () => {
    // 2026-12-25 is Friday; this week starts Sun 2026-12-20; last week starts Sun 2026-12-13; yesterday is Thu 2026-12-24.
    const today = '2026-12-25';

    it('lists past working days with 0 minutes and no leave/holiday, newest first', () => {
      const done = {
        '101': {
          '2026-12-13': 360,
          '2026-12-14': 360,
          '2026-12-15': 0, // explicit 0 -> listed
          '2026-12-16': 360,
          '2026-12-17': 360,
          '2026-12-20': 360,
          '2026-12-21': 360,
          '2026-12-22': 360,
          // 2026-12-23 missing key -> 0 minutes -> listed
          '2026-12-24': 360,
        },
      };

      expect(
        unexplained({ users: ['101'], today, done, leaves: [], dismissed: [] }, base),
      ).toEqual([
        { user: '101', day: '2026-12-23' },
        { user: '101', day: '2026-12-15' },
      ]);
    });

    it('excludes waiting/approved leave, dismissed, 1 minute, today, holidays, and days before last week', () => {
      const s = withDefaults({
        holidays: [{ day: '2026-12-20', name: 'Holiday' }],
      });
      // Today is Wed 2026-12-23; start of last week = Sun 2026-12-13; yesterday = Tue 2026-12-22.
      const done = {
        '101': {
          // 2026-12-10 Thu (before start of last week) -> not listed
          '2026-12-13': 1, // 1 minute -> not listed
          '2026-12-14': 360,
          '2026-12-15': 360,
          '2026-12-16': 360,
          // 2026-12-17: waiting leave -> not listed
          // 2026-12-20: holiday -> not listed
          // 2026-12-21: dismissed -> not listed
          // 2026-12-22: approved leave -> not listed
          // 2026-12-23: today with 0 minutes -> not listed
        },
      };
      const leaves = [
        mkLeave({ id: 'w1', state: 'waiting', from: '2026-12-17', to: '2026-12-17' }),
        mkLeave({ id: 'a1', state: 'approved', from: '2026-12-22', to: '2026-12-22' }),
      ];
      const dismissed = [{ user: '101', day: '2026-12-21' }];

      expect(
        unexplained({ users: ['101'], today: '2026-12-23', done, leaves, dismissed }, s),
      ).toEqual([]);
    });

    it('does not list a user whose hours are not loaded (done[user] missing)', () => {
      const done = {
        '102': {
          '2026-12-13': 360,
          '2026-12-14': 360,
          '2026-12-15': 360,
          '2026-12-16': 360,
          '2026-12-17': 360,
          '2026-12-20': 360,
          '2026-12-21': 360,
          '2026-12-22': 360,
          '2026-12-23': 360,
          // 2026-12-24 missing -> listed for 102
        },
      };
      expect(
        unexplained({ users: ['101', '102'], today, done, leaves: [], dismissed: [] }, base),
      ).toEqual([{ user: '102', day: '2026-12-24' }]);
    });

    it('lists a day at home with 0 hours and a rejected leave with 0 hours', () => {
      const done = {
        '101': {
          '2026-12-13': 360,
          '2026-12-14': 360,
          '2026-12-15': 360,
          '2026-12-16': 360,
          '2026-12-17': 360,
          '2026-12-20': 360,
          '2026-12-21': 360,
          // 2026-12-22: approved home day, 0 hours -> listed
          // 2026-12-23: rejected leave, 0 hours -> listed
          '2026-12-24': 360,
        },
      };
      const leaves = [
        mkLeave({ id: 'h1', state: 'approved', home: true, from: '2026-12-22', to: '2026-12-22' }),
        mkLeave({ id: 'r1', state: 'rejected', from: '2026-12-23', to: '2026-12-23' }),
      ];

      expect(
        unexplained({ users: ['101'], today, done, leaves, dismissed: [] }, base),
      ).toEqual([
        { user: '101', day: '2026-12-23' },
        { user: '101', day: '2026-12-22' },
      ]);
    });
  });

  describe('dueWhileAway', () => {
    it('returns tasks of that person whose due day is inside the leave, ends included', () => {
      const leave = mkLeave({ user: '101', from: '2026-12-20', to: '2026-12-23' });
      const tStart = mkTask({ id: 't1', due: '2026-12-20' });
      const tMid = mkTask({ id: 't2', due: '2026-12-22', assignees: ['102', '101'] });
      const tEnd = mkTask({ id: 't3', due: '2026-12-23' });
      const tBefore = mkTask({ id: 't4', due: '2026-12-19' });
      const tAfter = mkTask({ id: 't5', due: '2026-12-24' });
      const tNoDue = mkTask({ id: 't6', due: null });
      const tOther = mkTask({ id: 't7', due: '2026-12-21', assignees: ['102'] });

      expect(
        dueWhileAway(leave, [tStart, tMid, tEnd, tBefore, tAfter, tNoDue, tOther]),
      ).toEqual([tStart, tMid, tEnd]);
    });
  });

  describe('othersOff', () => {
    it('returns other people with approved non-home leave sharing calendar days, ordered, one row per person', () => {
      const leave = mkLeave({ id: 'req', user: '101', state: 'waiting', from: '2026-12-20', to: '2026-12-24' });
      const leaves = [
        leave,
        mkLeave({ id: 'self', user: '101', state: 'approved', from: '2026-12-21', to: '2026-12-22' }),
        // User 102 has two approved leaves out of order overlapping the request
        mkLeave({ id: 'b2', user: '102', state: 'approved', from: '2026-12-23', to: '2026-12-26' }),
        mkLeave({ id: 'b1', user: '102', state: 'approved', from: '2026-12-19', to: '2026-12-21' }),
        // User 103 has waiting and home only -> excluded
        mkLeave({ id: 'c1', user: '103', state: 'waiting', from: '2026-12-20', to: '2026-12-22' }),
        mkLeave({ id: 'c2', user: '103', state: 'approved', home: true, from: '2026-12-20', to: '2026-12-22' }),
        // User 104 has approved single shared day
        mkLeave({ id: 'd1', user: '104', state: 'approved', from: '2026-12-22', to: '2026-12-22' }),
        // User 105 has rejected -> excluded
        mkLeave({ id: 'e1', user: '105', state: 'rejected', from: '2026-12-21', to: '2026-12-21' }),
      ];

      expect(othersOff(leave, leaves)).toEqual([
        { user: '102', days: ['2026-12-20', '2026-12-21', '2026-12-23', '2026-12-24'] },
        { user: '104', days: ['2026-12-22'] },
      ]);
    });
  });

  describe('broken requests (problem set or missing user/from/to)', () => {
    it('counts nowhere and never throws across every function', () => {
      const broken = [
        mkLeave({ id: 'p1', problem: 'person', user: null }),
        mkLeave({ id: 'p2', problem: 'dates', from: null, to: null }),
        mkLeave({ id: 'p3', problem: 'dates', from: '2026-12-24', to: '2026-12-20' }),
        mkLeave({ id: 'p4', problem: null, user: null }),
        mkLeave({ id: 'p5', problem: null, from: null }),
        mkLeave({ id: 'p6', problem: null, to: null }),
        mkLeave({ id: 'p7', problem: null, from: '2026-12-24', to: '2026-12-20' }),
        mkLeave({ id: 'p8', problem: 'person', user: '101', from: '2026-12-21', to: '2026-12-21' }),
      ];
      const valid = mkLeave({ id: 'ok', user: '101', from: '2026-12-21', to: '2026-12-21' });

      expect(leaveDaysOf('101', broken, base).size).toBe(0);
      expect(balance('101', broken, '2026-12-25', base)).toEqual({
        annual: { total: 30, used: 0, left: 30 },
        sick: { used: 0 },
        home: { total: 2, used: 0 },
        loses: 20,
      });

      for (const b of broken) {
        expect(workDaysIn(b, base)).toBe(0);
        expect(overlapping(b, [valid, ...broken])).toEqual([]);
        expect(overlapping(valid, [b])).toEqual([]);
        expect(balanceAfter(b, [valid, ...broken], '2026-12-25', base)).toEqual({
          left: b.user === '101' ? 29 : 30,
        });
        expect(dueWhileAway(b, [mkTask()])).toEqual([]);
        expect(othersOff(b, [valid])).toEqual([]);
        expect(othersOff(valid, [b])).toEqual([]);
      }

      // A broken leave covering 2026-12-21 does not excuse an unexplained day
      const done = {
        '101': {
          '2026-12-13': 360,
          '2026-12-14': 360,
          '2026-12-15': 360,
          '2026-12-16': 360,
          '2026-12-17': 360,
          '2026-12-20': 360,
          // 2026-12-21 missing -> broken leave p8 does not excuse it
          '2026-12-22': 360,
          '2026-12-23': 360,
          '2026-12-24': 360,
        },
      };
      expect(
        unexplained({ users: ['101'], today: '2026-12-25', done, leaves: broken, dismissed: [] }, base),
      ).toEqual([{ user: '101', day: '2026-12-21' }]);
    });
  });
});
