import { describe, it, expect } from 'vitest';
import { withDefaults } from '../../rules/settings.js';
import { dayStart } from '../../rules/time.js';
import { lastWeekModel } from '../team.js';

const HOUR = 3_600_000;
const MIN = 60_000;
const at = (day, h, m = 0) => dayStart(day) + h * HOUR + m * MIN;

// Thursday 2026-12-24 13:30 Cairo -> This week starts Sun 2026-12-20, Last week is Sun 2026-12-13 .. Sat 2026-12-19
const NOW = at('2026-12-24', 13, 30);

const baseMembers = [
  { id: '101', name: 'Nour Salem', first: 'Nour', photo: 'https://example.test/101.png' },
  { id: '102', name: 'Nour Hamed', first: 'Nour', photo: null },
  { id: '103', name: 'Tessa Holt', first: 'Tessa', photo: 'https://example.test/103.png' },
  { id: '104', name: 'Gavin Shaw', first: 'Gavin', photo: null },
];

const baseSettings = (overrides = {}) =>
  withDefaults({
    people: {
      '101': { show: true, nameAr: '', form: '', annual: 30, sick: 10, home: 2 },
      '102': { show: true, nameAr: '', form: '', annual: 30, sick: 10, home: 2 },
      '103': { show: true, nameAr: '', form: '', annual: 30, sick: 10, home: 2 },
      '104': { show: false, nameAr: '', form: '', annual: 30, sick: 10, home: 2 }, // hidden
      '105': { show: true, nameAr: '', form: '', annual: 30, sick: 10, home: 2 }, // departed
    },
    ...overrides,
  });

function entry(id, user, day, minutes, startHour = 9) {
  const start = at(day, startHour, 0);
  return { id, user, start, end: start + minutes * MIN, task: null };
}

function baseData(overrides = {}) {
  return {
    members: baseMembers,
    running: { '101': null, '102': null, '103': null, '104': null },
    entries: [],
    leaves: [],
    ...overrides,
  };
}

describe('lastWeekModel', () => {
  it('returns null while members or older entries have never loaded', () => {
    expect(lastWeekModel(null, baseSettings(), NOW)).toBeNull();
    expect(lastWeekModel(baseData({ members: null }), baseSettings(), NOW)).toBeNull();
    expect(lastWeekModel(baseData({ entries: null }), baseSettings(), NOW)).toBeNull();
    expect(lastWeekModel(baseData({ entries: undefined }), baseSettings(), NOW)).toBeNull();
  });

  it('selects the same shown members as teamModel, preserves members order, and disambiguates shared first names', () => {
    const res = lastWeekModel(baseData(), baseSettings(), NOW);
    expect(res).toHaveLength(3);
    expect(res.map((p) => ({ id: p.id, name: p.name, first: p.first, photo: p.photo }))).toEqual([
      { id: '101', name: 'Nour Salem', first: 'Nour Salem', photo: 'https://example.test/101.png' },
      { id: '102', name: 'Nour Hamed', first: 'Nour Hamed', photo: null },
      { id: '103', name: 'Tessa Holt', first: 'Tessa', photo: 'https://example.test/103.png' },
    ]);
  });

  it('computes done, target, behind (>= 60m else 0), and 5 working days for last week only', () => {
    const lwDays = ['2026-12-13', '2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17'];
    const entries = [
      // 101: 300m * 5 = 1500m -> target 1800 -> shortfall 300 -> behind 300
      ...lwDays.map((d, i) => entry(`e1_${i}`, '101', d, 300)),
      // 102: 360m * 4 + 301m = 1741m -> shortfall 59 -> behind 0
      ...lwDays.slice(0, 4).map((d, i) => entry(`e2_${i}`, '102', d, 360)),
      entry('e2_4', '102', lwDays[4], 301),
      // 103: 360m * 4 + 300m = 1740m -> shortfall 60 -> behind 60
      ...lwDays.slice(0, 4).map((d, i) => entry(`e3_${i}`, '103', d, 360)),
      entry('e3_4', '103', lwDays[4], 300),
      // Entry from THIS week must be ignored
      entry('e_this_week', '101', '2026-12-20', 360),
      // Entry from TWO weeks ago must be ignored
      entry('e_older', '101', '2026-12-12', 360),
    ];

    const [p1, p2, p3] = lastWeekModel(baseData({ entries }), baseSettings(), NOW);

    expect(p1.week).toEqual({
      done: 1500,
      target: 1800,
      behind: 300,
      days: lwDays.map((day) => ({ day, minutes: 300, leave: null })),
    });

    expect(p2.week.done).toBe(1741);
    expect(p2.week.target).toBe(1800);
    expect(p2.week.behind).toBe(0);

    expect(p3.week.done).toBe(1740);
    expect(p3.week.target).toBe(1800);
    expect(p3.week.behind).toBe(60);
  });

  it('reduces target for approved leave and marks leave days, ignoring home, waiting, rejected, and broken leave', () => {
    const lwDays = ['2026-12-13', '2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17'];
    const entries = [
      // 101 works 4 days (Mon is Sick leave) -> 1440 of 1440 -> behind 0
      entry('a0', '101', '2026-12-13', 360),
      entry('a2', '101', '2026-12-15', 360),
      entry('a3', '101', '2026-12-16', 360),
      entry('a4', '101', '2026-12-17', 360),
      // 102 works 5 days (has WFH + waiting leave + rejected leave -> none reduce target)
      ...lwDays.map((d, i) => entry(`b${i}`, '102', d, 360)),
    ];
    const leaves = [
      { id: 'l1', user: '101', type: 'Sick', from: '2026-12-14', to: '2026-12-14', state: 'approved', home: false, problem: null },
      { id: 'l2', user: '102', type: 'Other', from: '2026-12-14', to: '2026-12-14', state: 'approved', home: true, problem: null },
      { id: 'l3', user: '102', type: 'Family Affairs', from: '2026-12-15', to: '2026-12-15', state: 'waiting', home: false, problem: null },
      { id: 'l4', user: '102', type: 'Family Affairs', from: '2026-12-16', to: '2026-12-16', state: 'rejected', home: false, problem: null },
      { id: 'l5', user: '103', type: 'Family Affairs', from: '2026-12-13', to: '2026-12-13', state: 'approved', home: false, problem: 'dates' },
    ];

    const [p1, p2, p3] = lastWeekModel(baseData({ entries, leaves }), baseSettings(), NOW);

    expect(p1.week.target).toBe(1440);
    expect(p1.week.done).toBe(1440);
    expect(p1.week.behind).toBe(0);
    expect(p1.week.days[1]).toEqual({ day: '2026-12-14', minutes: 0, leave: 'sick' });

    expect(p2.week.target).toBe(1800);
    expect(p2.week.days.every((d) => d.leave === null)).toBe(true);

    expect(p3.week.target).toBe(1800);
    expect(p3.week.days[0].leave).toBeNull();
  });

  it('includes a Friday or Saturday column only when a shown person worked on it, and counts those hours in done', () => {
    const entries = [
      // Shown person 101 worked 120m on Friday 2026-12-18
      entry('f1', '101', '2026-12-18', 120),
      // Hidden person 104 worked on Saturday 2026-12-19 -> must NOT add a Saturday column
      entry('s1', '104', '2026-12-19', 180),
    ];

    const [p1, p2] = lastWeekModel(baseData({ entries }), baseSettings(), NOW);
    expect(p1.week.days.map((d) => d.day)).toEqual([
      '2026-12-13',
      '2026-12-14',
      '2026-12-15',
      '2026-12-16',
      '2026-12-17',
      '2026-12-18',
    ]);
    expect(p1.week.days[5]).toEqual({ day: '2026-12-18', minutes: 120, leave: null });
    expect(p1.week.done).toBe(120);
    expect(p2.week.days[5]).toEqual({ day: '2026-12-18', minutes: 0, leave: null });
  });

  it('sets target and behind to null when leaves have never loaded, while keeping done and day minutes', () => {
    const entries = [entry('e1', '101', '2026-12-13', 240)];
    const [p1] = lastWeekModel(baseData({ entries, leaves: null }), baseSettings(), NOW);

    expect(p1.week.done).toBe(240);
    expect(p1.week.target).toBeNull();
    expect(p1.week.behind).toBeNull();
    expect(p1.week.days[0]).toEqual({ day: '2026-12-13', minutes: 240, leave: null });
  });

  it('handles holidays and Ramadan partial weeks in last week target', () => {
    // Now is Thu 2027-02-18 -> Last week is Sun 2027-02-07 .. Thu 2027-02-11
    // Ramadan starts Tue 2027-02-09 (25h -> 300m/day); Sun 07 & Mon 08 are 360m/day; Thu 11 is a holiday
    // Target: Sun 360 + Mon 360 + Tue 300 + Wed 300 + Thu 0 (holiday) = 1320
    const febNow = at('2027-02-18', 12, 0);
    const settings = baseSettings({
      ramadan: { on: true, from: '2027-02-09', to: '2027-03-10', weekly: 25 },
      holidays: [{ day: '2027-02-11', name: 'Winter Holiday' }],
    });
    const entries = [
      entry('r1', '101', '2027-02-07', 360),
      entry('r2', '101', '2027-02-08', 360),
      entry('r3', '101', '2027-02-09', 300),
      entry('r4', '101', '2027-02-10', 300),
    ];

    const [p1] = lastWeekModel(baseData({ entries }), settings, febNow);
    expect(p1.week.target).toBe(1320);
    expect(p1.week.done).toBe(1320);
    expect(p1.week.behind).toBe(0);
    expect(p1.week.days).toHaveLength(5);
    expect(p1.week.days[4]).toEqual({ day: '2027-02-11', minutes: 0, leave: null });
  });

  it('someone whose hours were not read is not known, never 0 or behind, and the others stay as they are', () => {
    const data = baseData({
      entries: [entry('e1', '101', '2026-12-14', 300), entry('f1', '102', '2026-12-18', 60)],
    });
    const all = lastWeekModel({ ...data, hoursFor: undefined }, baseSettings(), NOW);
    expect(all[1].week.days).toHaveLength(6);

    const [p1, p2, p3] = lastWeekModel({ ...data, hoursFor: ['101', '103'] }, baseSettings(), NOW);
    expect(p2.week).toEqual({ done: null, target: null, behind: null, days: null });
    expect(p1.week).toEqual({ ...all[0].week, days: all[0].week.days.slice(0, 5) });
    expect(p3.week.behind).toBe(all[2].week.behind);
  });

  it('returns null when the hours were read for nobody shown', () => {
    expect(lastWeekModel(baseData({ hoursFor: null }), baseSettings(), NOW)).toBeNull();
    expect(lastWeekModel(baseData({ hoursFor: ['104'] }), baseSettings(), NOW)).toBeNull();
  });
});
