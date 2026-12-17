import { describe, it, expect } from 'vitest';
import { getHoursBand, classifyHours, bandTargets, formatBand, hoursBandColor, hoursBandLabel } from '../hoursBand';

describe('getHoursBand', () => {
  it('uses the 6h to 6.5h defaults', () => {
    expect(getHoursBand(undefined)).toEqual({ min: 6, max: 6.5 });
  });
  it('treats an old dailyTargetHours as the maximum', () => {
    expect(getHoursBand({ dailyTargetHours: 7 })).toEqual({ min: 6, max: 7 });
  });
  it('keeps min at or below max', () => {
    expect(getHoursBand({ dailyTargetHours: 5 })).toEqual({ min: 5, max: 5 });
    expect(getHoursBand({ minDailyHours: 8, maxDailyHours: 7 })).toEqual({ min: 7, max: 7 });
  });
  it('prefers explicit min and max', () => {
    expect(getHoursBand({ minDailyHours: 5.5, maxDailyHours: 7, dailyTargetHours: 9 })).toEqual({ min: 5.5, max: 7 });
  });
  it('ignores invalid values', () => {
    expect(getHoursBand({ minDailyHours: NaN, maxDailyHours: -1 })).toEqual({ min: 6, max: 6.5 });
  });
});

describe('classifyHours boundaries (single day)', () => {
  const band = { min: 6, max: 6.5 };
  it.each([
    [0, 'under'],
    [5.99, 'under'],
    [6, 'onTarget'],
    [6.25, 'onTarget'],
    [6.5, 'onTarget'],
    [6.51, 'over'],
    [9, 'over'],
  ])('%s hours is %s', (tracked, expected) => {
    expect(classifyHours(tracked, band, 1)).toBe(expected);
  });
});

describe('classifyHours over several days and leave', () => {
  const band = { min: 6, max: 6.5 };
  it('scales by working days', () => {
    expect(classifyHours(29.99, band, 5)).toBe('under');
    expect(classifyHours(30, band, 5)).toBe('onTarget');
    expect(classifyHours(32.5, band, 5)).toBe('onTarget');
    expect(classifyHours(32.51, band, 5)).toBe('over');
  });
  it('uses leave-deducted days (5 day week, 2 days leave)', () => {
    expect(classifyHours(18, band, 3)).toBe('onTarget');
    expect(classifyHours(20, band, 3)).toBe('over');
  });
  it('supports half days', () => {
    expect(classifyHours(3, band, 0.5)).toBe('onTarget');
    expect(classifyHours(2.9, band, 0.5)).toBe('under');
  });
  it('a full leave range has no working day', () => {
    expect(classifyHours(0, band, 0)).toBe('none');
    expect(classifyHours(1, band, 0)).toBe('over');
  });
  it('treats bad input as zero tracked', () => {
    expect(classifyHours(undefined, band, 1)).toBe('under');
  });
});

describe('helpers', () => {
  it('computes targets and formats', () => {
    expect(bandTargets({ min: 6, max: 6.5 }, 2)).toEqual({ minTarget: 12, maxTarget: 13 });
    expect(formatBand({ min: 6, max: 6.5 })).toBe('6h-6.5h');
    expect(formatBand({ min: 6.5, max: 6.5 })).toBe('6.5h');
  });
  it('maps colors and labels', () => {
    expect(hoursBandColor('over')).toBe('var(--color-overtime)');
    expect(hoursBandColor('under')).toBe('var(--color-warning)');
    expect(hoursBandLabel('over')).toBe('Overtime');
    expect(hoursBandLabel('onTarget')).toBe('On target');
  });
});

import { memberHoursBand } from '../hoursBand';

describe('memberHoursBand', () => {
  it('reads min and max from the member', () => {
    const r = memberHoursBand({ tracked: 12.5, minTarget: 6, target: 6.5 }, 2);
    expect(r.state).toBe('onTarget');
    expect(r.minTarget).toBe(12);
    expect(r.maxTarget).toBe(13);
    expect(Math.round(r.percentOfMax)).toBe(96);
  });
  it('works for an old cached member with only target', () => {
    expect(memberHoursBand({ tracked: 7, target: 6.5 }).state).toBe('over');
    expect(memberHoursBand({ tracked: 5, target: 6.5 }).state).toBe('under');
  });
});
