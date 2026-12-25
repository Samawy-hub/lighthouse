import { describe, it, expect } from 'vitest';
import {
  cairoDay,
  cairoMinutes,
  dayStart,
  addDays,
  weekday,
  weekStart,
  eachDay,
  splitByDay,
} from '../time.js';

describe('time rules (Africa/Cairo)', () => {
  describe('plan test table', () => {
    it('maps UTC instants to Cairo days across midnight', () => {
      expect(cairoDay(Date.parse('2026-12-19T22:00Z'))).toBe('2026-12-20');
      expect(cairoDay(Date.parse('2026-12-19T21:59:59.999Z'))).toBe('2026-12-19');
    });

    it('finds dayStart on Cairo DST spring-forward Friday when 00:00-01:00 does not exist', () => {
      expect(dayStart('2027-04-30')).toBe(Date.parse('2027-04-29T22:00Z'));
    });

    it('finds dayStart after Cairo DST fall-back Thursday (25-hour day)', () => {
      expect(dayStart('2027-10-29')).toBe(Date.parse('2027-10-28T22:00Z'));
    });

    it('splits the 25-hour fall-back Thursday into 1500 minutes', () => {
      expect(splitByDay(dayStart('2027-10-28'), dayStart('2027-10-29'))).toEqual([
        { day: '2027-10-28', minutes: 1500 },
      ]);
    });

    it('splits an entry crossing Cairo midnight into both days', () => {
      expect(
        splitByDay(Date.parse('2026-12-20T21:30Z'), Date.parse('2026-12-20T23:00Z')),
      ).toEqual([
        { day: '2026-12-20', minutes: 30 },
        { day: '2026-12-21', minutes: 60 },
      ]);
    });

    it('computes Sunday-based weekStart', () => {
      expect(weekStart('2026-12-25')).toBe('2026-12-20');
    });

    it('adds days across a year boundary', () => {
      expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    });
  });

  describe('cairoDay and cairoMinutes', () => {
    it('handles winter (UTC+2) and summer (UTC+3) boundaries', () => {
      expect(cairoMinutes(Date.parse('2026-12-19T22:00Z'))).toBe(0);
      expect(cairoMinutes(Date.parse('2026-12-20T21:59Z'))).toBe(1439);
      expect(cairoDay(Date.parse('2027-07-01T21:00Z'))).toBe('2027-07-02');
      expect(cairoMinutes(Date.parse('2027-07-01T21:00Z'))).toBe(0);
      expect(cairoMinutes(Date.parse('2027-07-01T07:30Z'))).toBe(630);
    });

    it('reports 01:00 (60) at the first instant of spring-forward Friday', () => {
      const start = dayStart('2027-04-30');
      expect(cairoDay(start)).toBe('2027-04-30');
      expect(cairoMinutes(start)).toBe(60);
    });
  });

  describe('dayStart', () => {
    it('always returns the first instant whose cairoDay equals the given day', () => {
      const days = [
        '2026-12-20',
        '2027-04-29',
        '2027-04-30',
        '2027-05-01',
        '2027-07-15',
        '2027-10-28',
        '2027-10-29',
        '2027-10-30',
      ];
      for (const d of days) {
        const start = dayStart(d);
        expect(cairoDay(start)).toBe(d);
        expect(cairoDay(start - 1)).toBe(addDays(d, -1));
      }
    });

    it('gives UTC+3 midnight for summer days', () => {
      expect(dayStart('2027-05-01')).toBe(Date.parse('2027-04-30T21:00Z'));
      expect(dayStart('2027-10-28')).toBe(Date.parse('2027-10-27T21:00Z'));
    });
  });

  describe('day arithmetic', () => {
    it('adds positive, negative, zero, and leap-year days', () => {
      expect(addDays('2026-12-20', 0)).toBe('2026-12-20');
      expect(addDays('2027-01-01', -1)).toBe('2026-12-31');
      expect(addDays('2028-02-28', 1)).toBe('2028-02-29');
      expect(addDays('2028-02-28', 2)).toBe('2028-03-01');
    });

    it('returns 0 for Sunday through 6 for Saturday', () => {
      expect(weekday('2026-12-20')).toBe(0);
      expect(weekday('2026-12-21')).toBe(1);
      expect(weekday('2026-12-24')).toBe(4);
      expect(weekday('2026-12-25')).toBe(5);
      expect(weekday('2026-12-26')).toBe(6);
    });

    it('returns the Sunday starting the week', () => {
      expect(weekStart('2026-12-20')).toBe('2026-12-20');
      expect(weekStart('2026-12-26')).toBe('2026-12-20');
      expect(weekStart('2027-01-01')).toBe('2026-12-27');
    });

    it('enumerates inclusive day ranges and returns [] when from > to', () => {
      expect(eachDay('2026-12-30', '2027-01-02')).toEqual([
        '2026-12-30',
        '2026-12-31',
        '2027-01-01',
        '2027-01-02',
      ]);
      expect(eachDay('2026-12-20', '2026-12-20')).toEqual(['2026-12-20']);
      expect(eachDay('2026-12-21', '2026-12-20')).toEqual([]);
    });
  });

  describe('splitByDay', () => {
    it('returns [] when end <= start or duration is under 1 minute', () => {
      const t = Date.parse('2026-12-20T10:00Z');
      expect(splitByDay(t, t)).toEqual([]);
      expect(splitByDay(t + 60_000, t)).toEqual([]);
      expect(splitByDay(t, t + 59_999)).toEqual([]);
    });

    it('splits the 23-hour spring-forward Friday into 1380 minutes', () => {
      expect(splitByDay(dayStart('2027-04-30'), dayStart('2027-05-01'))).toEqual([
        { day: '2027-04-30', minutes: 1380 },
      ]);
    });

    it('never loses or adds a minute for whole-minute entries crossing midnight with seconds', () => {
      // 23:45:30 to 00:15:30 Cairo (winter UTC+2 => 21:45:30Z to 22:15:30Z) = 30 min exact
      const equalRem = splitByDay(
        Date.parse('2026-12-20T21:45:30Z'),
        Date.parse('2026-12-20T22:15:30Z'),
      );
      expect(equalRem.reduce((sum, x) => sum + x.minutes, 0)).toBe(30);
      expect(equalRem.map((x) => x.day)).toEqual(['2026-12-20', '2026-12-21']);

      // 23:45:20 (14m40s) to 00:15:20 (15m20s) = 30 min exact
      const firstLarger = splitByDay(
        Date.parse('2026-12-20T21:45:20Z'),
        Date.parse('2026-12-20T22:15:20Z'),
      );
      expect(firstLarger).toEqual([
        { day: '2026-12-20', minutes: 15 },
        { day: '2026-12-21', minutes: 15 },
      ]);

      // 23:45:40 (14m20s) to 00:15:40 (15m40s) = 30 min exact
      const secondLarger = splitByDay(
        Date.parse('2026-12-20T21:45:40Z'),
        Date.parse('2026-12-20T22:15:40Z'),
      );
      expect(secondLarger).toEqual([
        { day: '2026-12-20', minutes: 14 },
        { day: '2026-12-21', minutes: 16 },
      ]);
    });

    it('leaves out zero-minute days when a 1-minute entry straddles midnight', () => {
      const result = splitByDay(
        Date.parse('2026-12-20T21:59:30Z'),
        Date.parse('2026-12-20T22:00:30Z'),
      );
      expect(result).toHaveLength(1);
      expect(result[0].minutes).toBe(1);
    });

    it('splits a multi-day span across three days', () => {
      const result = splitByDay(
        Date.parse('2026-12-20T21:00Z'), // 23:00 Cairo on Dec 20
        Date.parse('2026-12-22T00:00Z'), // 02:00 Cairo on Dec 22
      );
      expect(result).toEqual([
        { day: '2026-12-20', minutes: 60 },
        { day: '2026-12-21', minutes: 1440 },
        { day: '2026-12-22', minutes: 120 },
      ]);
    });
  });
});
