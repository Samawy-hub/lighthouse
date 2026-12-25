import { describe, it, expect } from 'vitest';
import {
  formatHM,
  clockFromMinutes,
  formatClock,
  formatDayShort,
  formatDayLong,
  formatAgo,
  formatDays,
  formatDue,
  formatNames,
  formatFew,
  initialsOf,
} from './format.js';

describe('format helpers', () => {
  it('formats hours and minutes, returning "?" for null', () => {
    expect(formatHM(null)).toBe('?');
    expect(formatHM(undefined)).toBe('?');
    expect(formatHM(0)).toBe('0h');
    expect(formatHM(25)).toBe('25m');
    expect(formatHM(60)).toBe('1h');
    expect(formatHM(65)).toBe('1h 05m');
    expect(formatHM(387)).toBe('6h 27m');
  });

  it('formats Cairo clock times from minutes and epoch ms', () => {
    expect(clockFromMinutes(480)).toBe('8:00');
    expect(clockFromMinutes(570)).toBe('9:30');
    expect(clockFromMinutes(1025)).toBe('17:05');
    // 2026-12-23T15:05Z is 17:05 Africa/Cairo (UTC+2 in winter)
    expect(formatClock(Date.parse('2026-12-23T15:05:00Z'))).toBe('17:05');
    // Summer Cairo (UTC+3): 2026-07-10T07:05Z is 10:05 Africa/Cairo
    expect(formatClock(Date.parse('2026-07-10T07:05:00Z'))).toBe('10:05');
    expect(formatClock(null)).toBe('?');
  });

  it('formats short and long Cairo dates', () => {
    expect(formatDayShort('2026-12-20')).toBe('Sun 20 Dec');
    expect(formatDayShort('2026-12-24')).toBe('Thu 24 Dec');
    expect(formatDayLong('2026-12-24')).toBe('Thursday, 24 December');
    expect(formatDayShort(null)).toBe('?');
  });

  it('formats relative age ("3 min ago")', () => {
    const now = Date.parse('2026-12-24T11:30:00Z');
    expect(formatAgo(now - 10_000, now)).toBe('just now');
    expect(formatAgo(now - 60_000, now)).toBe('1 min ago');
    expect(formatAgo(now - 3 * 60_000, now)).toBe('3 min ago');
    expect(formatAgo(now - 75 * 60_000, now)).toBe('1h ago');
    expect(formatAgo(null, now)).toBe('');
  });

  it('formats day counts, due dates, name lists, and initials', () => {
    expect(formatDays(1)).toBe('1 day');
    expect(formatDays(4)).toBe('4 days');
    expect(formatDays(null)).toBe('?');

    expect(formatDue('2026-12-24', '2026-12-24', false)).toBe('Due today');
    expect(formatDue('2026-12-23', '2026-12-24', false)).toBe('1 day late');
    expect(formatDue('2026-12-27', '2026-12-24', false)).toBe('Due Sun 27 Dec');
    expect(formatDue('2026-12-27', '2026-12-24', true)).toBe('Project due Sun 27 Dec');

    expect(formatNames(['Nour Salem'])).toBe('Nour Salem');
    expect(formatNames(['Nour Salem', 'Nour Hamed'])).toBe('Nour Salem and Nour Hamed');
    expect(formatNames(['A', 'B', 'C'])).toBe('A, B and C');

    expect(formatFew(['A', 'B', 'C', 'D'], false)).toBe('A, B and 2 more');
    expect(formatFew(['A', 'B', 'C'], true)).toBe('A and 2 more');

    expect(initialsOf('Nour Salem')).toBe('NS');
    expect(initialsOf('Tessa')).toBe('TE');
    expect(initialsOf('')).toBe('?');
  });
});
