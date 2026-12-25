import { describe, it, expect } from 'vitest';
import { DEFAULT_SETTINGS } from '../../../rules/settings.js';
import { formatDateMonth } from '../format.js';
import { buildListStatusColors, canOfferRetry, previousWorkDayInWeek, priorityInfo } from '../helpers.js';

describe('helpers shared by the screens', () => {
  it('finds previous working day within the current week, skipping holidays and never crossing Sunday', () => {
    // 2026-12-20 is Sunday, 2026-12-24 is Thursday
    expect(previousWorkDayInWeek('2026-12-24', DEFAULT_SETTINGS)).toBe('2026-12-23');
    // Skip holiday on Wednesday 2026-12-23 -> lands on Tuesday 2026-12-22
    const withWedHoliday = {
      ...DEFAULT_SETTINGS,
      holidays: [{ day: '2026-12-23', name: 'Midweek Holiday' }],
    };
    expect(previousWorkDayInWeek('2026-12-24', withWedHoliday)).toBe('2026-12-22');
    // Sunday has no earlier day in this week -> null
    expect(previousWorkDayInWeek('2026-12-20', DEFAULT_SETTINGS)).toBeNull();
    // Monday when Sunday is a holiday -> no earlier work day in this week -> null
    const withSunHoliday = {
      ...DEFAULT_SETTINGS,
      holidays: [{ day: '2026-12-20', name: 'Sunday Holiday' }],
    };
    expect(previousWorkDayInWeek('2026-12-21', withSunHoliday)).toBeNull();
  });

  it('has the name and colour of a priority, however it is written, and nothing for an unknown one', () => {
    expect(priorityInfo(' Urgent ')).toEqual(['Urgent', 'var(--none)']);
    expect(priorityInfo('high')[0]).toBe('High');
    expect(priorityInfo('low')).toEqual(['Low', 'var(--mut)']);
    for (const none of [null, undefined, '', 'someday']) expect(priorityInfo(none)).toBeNull();
  });

  it('finds the colour of a status by its list and its name in small letters', () => {
    const colors = buildListStatusColors({
      books: { statuses: [{ status: 'QC', color: '#0070e8' }, { status: 'help', color: '' }] },
      covers: { statuses: [{ status: 'qc', color: '#123456' }] },
      empty: null,
    });
    expect([...colors]).toEqual([['books\0qc', '#0070e8'], ['covers\0qc', '#123456']]);
    expect(buildListStatusColors(null).size).toBe(0);
  });

  it('offers to try again only when that can help', () => {
    const status = (code) => ({ books: { code }, store: { code: null } });
    expect(canOfferRetry(status('clickup_down'), false)).toBe(true);
    expect(canOfferRetry(null, false)).toBe(true);
    expect(canOfferRetry(status('clickup_down'), true)).toBe(false);
    for (const code of ['key_refused', 'not_set_up', 'refused', 'signed_out']) {
      expect(canOfferRetry(status(code), false), code).toBe(false);
    }
  });

  it('writes a day as its number and short month', () => {
    expect(formatDateMonth('2027-01-03')).toBe('3 Jan');
    expect(formatDateMonth('2026-12-24')).toBe('24 Dec');
    expect(formatDateMonth(null)).toBe('?');
  });
});
