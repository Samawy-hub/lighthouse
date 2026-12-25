import { describe, it, expect } from 'vitest';
import { withDefaults } from '../settings.js';
import { dayStart } from '../time.js';
import { isWorkDay, dayShare, weekTarget, minutesByDay, behind } from '../hours.js';

const base = withDefaults();

describe('hours rules', () => {
  describe('isWorkDay, dayShare, and weekTarget', () => {
    it('normal week: target 1800, share 360', () => {
      // 2026-12-20 is a Sunday
      expect(isWorkDay('2026-12-20', base)).toBe(true);
      expect(isWorkDay('2026-12-25', base)).toBe(false); // Friday
      expect(isWorkDay('2026-12-26', base)).toBe(false); // Saturday
      expect(dayShare('2026-12-20', base)).toBe(360);
      expect(weekTarget('2026-12-20', new Set(), base)).toBe(1800);
    });

    it('Thursday 2027-01-07 is a holiday: target 1440, share still 360', () => {
      const s = withDefaults({
        holidays: [{ day: '2027-01-07', name: 'Winter Holiday' }],
      });
      expect(isWorkDay('2027-01-07', s)).toBe(false);
      expect(dayShare('2027-01-03', s)).toBe(360);
      expect(dayShare('2027-01-07', s)).toBe(360);
      expect(weekTarget('2027-01-03', new Set(), s)).toBe(1440);
    });

    it('Ramadan from Tuesday 2027-02-09, 25 h: week target 720 + 900 = 1620', () => {
      const s = withDefaults({
        ramadan: { on: true, from: '2027-02-09', to: '2027-03-10', weekly: 25 },
      });
      expect(dayShare('2027-02-07', s)).toBe(360); // Sunday before Ramadan
      expect(dayShare('2027-02-08', s)).toBe(360); // Monday before Ramadan
      expect(dayShare('2027-02-09', s)).toBe(300); // Tuesday in Ramadan
      expect(weekTarget('2027-02-07', new Set(), s)).toBe(1620);
    });

    it('ignores Ramadan dates when ramadan.on is false', () => {
      const s = withDefaults({
        ramadan: { on: false, from: '2027-02-09', to: '2027-03-10', weekly: 25 },
      });
      expect(dayShare('2027-02-09', s)).toBe(360);
      expect(weekTarget('2027-02-07', new Set(), s)).toBe(1800);
    });
  });

  describe('behind', () => {
    it('Sun to Wed 1200 done, today Thursday 0 -> behind 240', () => {
      const done = {
        '2026-12-20': 300,
        '2026-12-21': 300,
        '2026-12-22': 300,
        '2026-12-23': 300,
      };
      expect(behind({ today: '2026-12-24', done, leaveDays: new Set() }, base)).toBe(240);
    });

    it('Sun to Wed 1200 done, 600 done today Thursday -> behind 0', () => {
      const done = {
        '2026-12-20': 300,
        '2026-12-21': 300,
        '2026-12-22': 300,
        '2026-12-23': 300,
        '2026-12-24': 600,
      };
      expect(behind({ today: '2026-12-24', done, leaveDays: new Set() }, base)).toBe(0);
    });

    it('300 a day Sun to Tue, today Wednesday, 0 today -> behind 180', () => {
      const done = {
        '2026-12-20': 300,
        '2026-12-21': 300,
        '2026-12-22': 300,
      };
      expect(behind({ today: '2026-12-23', done, leaveDays: new Set() }, base)).toBe(180);
    });

    it('shortfall of 60 gives 60, shortfall of 59 gives 0', () => {
      expect(
        behind({ today: '2026-12-21', done: { '2026-12-20': 300 }, leaveDays: new Set() }, base),
      ).toBe(60);
      expect(
        behind({ today: '2026-12-21', done: { '2026-12-20': 301 }, leaveDays: new Set() }, base),
      ).toBe(0);
    });

    it('approved leave Monday, nothing done Monday, rest on share -> behind 0', () => {
      const done = {
        '2026-12-20': 360,
        '2026-12-22': 360,
      };
      const leaveDays = new Set(['2026-12-21']);
      expect(behind({ today: '2026-12-23', done, leaveDays }, base)).toBe(0);
    });

    it('on leave today with a shortfall of 5 h -> 0', () => {
      const done = {
        '2026-12-20': 60, // 300 min (5 h) short
      };
      const leaveDays = new Set(['2026-12-21']);
      expect(behind({ today: '2026-12-21', done, leaveDays }, base)).toBe(0);
    });

    it('Friday, week total 1500, then 200 done on Friday -> 300, then 100', () => {
      const doneBefore = {
        '2026-12-20': 360,
        '2026-12-21': 360,
        '2026-12-22': 360,
        '2026-12-23': 360,
        '2026-12-24': 60, // total 1500
      };
      expect(behind({ today: '2026-12-25', done: doneBefore, leaveDays: new Set() }, base)).toBe(300);

      const doneWithFriday = { ...doneBefore, '2026-12-25': 200 };
      expect(behind({ today: '2026-12-25', done: doneWithFriday, leaveDays: new Set() }, base)).toBe(100);
    });

    it('Sunday, nothing done -> 0', () => {
      expect(behind({ today: '2026-12-20', done: {}, leaveDays: new Set() }, base)).toBe(0);
    });

    it('a day at home changes nothing', () => {
      // Days at home are not in leaveDays and do not reduce target or finished shares
      const done = { '2026-12-20': 360 }; // worked Sun, 0 on Mon (at home)
      expect(weekTarget('2026-12-20', new Set(), base)).toBe(1800);
      expect(behind({ today: '2026-12-22', done, leaveDays: new Set() }, base)).toBe(360);
    });
  });

  describe('minutesByDay', () => {
    it('running since yesterday 17:05, now 09:00 -> yesterday 415, today 540', () => {
      // Winter Cairo (UTC+2): 2026-12-20 17:05 = 15:05Z; 2026-12-21 09:00 = 07:00Z
      const start = Date.parse('2026-12-20T15:05Z');
      const now = Date.parse('2026-12-21T07:00Z');
      const entries = [{ id: 'e1', user: '101', start, end: null, task: null }];
      expect(minutesByDay(entries, now)).toEqual({
        '101': {
          '2026-12-20': 415,
          '2026-12-21': 540,
        },
      });
    });

    it('adds milliseconds per day before rounding down once at the end', () => {
      // Four 45-second entries on the same day = 180 seconds = 3 minutes (not 0)
      const t0 = dayStart('2026-12-20') + 9 * 3600_000;
      const entries = [
        { id: 'e1', user: '101', start: t0, end: t0 + 45_000, task: null },
        { id: 'e2', user: '101', start: t0 + 60_000, end: t0 + 105_000, task: null },
        { id: 'e3', user: '101', start: t0 + 120_000, end: t0 + 165_000, task: null },
        { id: 'e4', user: '101', start: t0 + 180_000, end: t0 + 225_000, task: null },
      ];
      expect(minutesByDay(entries, t0 + 300_000)).toEqual({
        '101': { '2026-12-20': 3 },
      });
    });

    it('handles multiple users and ignores non-positive durations', () => {
      const t0 = dayStart('2026-12-20') + 8 * 3600_000;
      const entries = [
        { id: 'e1', user: '101', start: t0, end: t0 + 90 * 60_000, task: null },
        { id: 'e2', user: '102', start: t0, end: t0, task: null },
        { id: 'e3', user: '102', start: t0 + 10_000, end: t0, task: null },
        { id: 'e4', user: '103', start: t0, end: t0 + 30 * 60_000, task: null },
      ];
      expect(minutesByDay(entries, t0 + 120 * 60_000)).toEqual({
        '101': { '2026-12-20': 90 },
        '103': { '2026-12-20': 30 },
      });
    });
  });
});
