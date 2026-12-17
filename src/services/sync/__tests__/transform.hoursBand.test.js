import { describe, it, expect } from 'vitest';
import { transformMember } from '../transform';
import { DEFAULT_SETTINGS } from '../../../constants/defaults';

const HOUR = 3600000;
const member = { id: 1, name: 'Dalia Ismail', initials: 'DI', clickUpId: '1001' };

// One completed entry of `hours` starting at 09:00 local on 2026-12-15
function entries(hours) {
  const start = new Date(2026, 11, 15, 9, 0, 0).getTime();
  return [{
    id: 'e1',
    start: String(start),
    end: String(start + hours * HOUR),
    duration: String(Math.round(hours * HOUR)),
    task: { id: 't1', name: 'Task', status: { status: 'in progress', type: 'custom' } },
  }];
}

const run = (hours, days = 1, settings = DEFAULT_SETTINGS) =>
  transformMember(member, null, null, entries(hours), {}, 3, settings, days);

describe('transformMember hours band', () => {
  it('exposes the daily band on the member', () => {
    const m = run(6);
    expect(m.target).toBe(6.5);
    expect(m.minTarget).toBe(6);
  });

  it.each([
    [5.99, 'under', false],
    [6, 'onTarget', false],
    [6.5, 'onTarget', false],
    [6.51, 'over', true],
  ])('%s h in one day is %s', (hours, band, over) => {
    const m = run(hours);
    expect(m.hoursBand).toBe(band);
    expect(m.isOverworking).toBe(over);
  });

  it('does not flag a normal week as overwork (A-012)', () => {
    const m = run(31, 5);
    expect(m.hoursBand).toBe('onTarget');
    expect(m.isOverworking).toBe(false);
    expect(m.overtimeMinutes).toBe(0);
  });

  it('counts overtime against max x working days', () => {
    const m = run(34, 5);
    expect(m.isOverworking).toBe(true);
    expect(m.overtimeMinutes).toBe(90);
  });

  it('uses leave-deducted working days', () => {
    expect(run(18, 3).hoursBand).toBe('onTarget');
    expect(run(17, 3).hoursBand).toBe('under');
  });

  it('honours a custom band from settings', () => {
    const settings = { ...DEFAULT_SETTINGS, schedule: { ...DEFAULT_SETTINGS.schedule, minDailyHours: 7, maxDailyHours: 8, dailyTargetHours: 8 } };
    expect(run(6.6, 1, settings).hoursBand).toBe('under');
    expect(run(8, 1, settings).hoursBand).toBe('onTarget');
    expect(run(8, 1, settings).target).toBe(8);
  });
});
