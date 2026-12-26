import { describe, it, expect } from 'vitest';
import { withDefaults } from '../../rules/settings.js';
import { dayStart } from '../../rules/time.js';
import { leavesModel, leaveCalendar } from '../leaves.js';

// Thu 24 Dec 2026, 13:30 in Cairo. The week starts on Sun 20 Dec.
const NOW = dayStart('2026-12-24') + 13.5 * 3_600_000;

const LISTS = [
  { key: 'digitization', name: 'Digitization', kind: 'books', waiting: ['backlog'] },
  { key: 'covers', name: 'Cover Design', kind: 'services', waiting: [] },
  { key: 'projects', name: 'Projects', kind: 'projects', waiting: [] },
  { key: 'leave', name: 'Leave', kind: 'leave', waiting: [] },
];

const MEMBERS = [
  { id: '1', name: 'Nour Adel', first: 'Nour', photo: null },
  { id: '2', name: 'Tessa Holt', first: 'Tessa', photo: null },
  { id: '3', name: 'Gavin Shaw', first: 'Gavin', photo: null },
  { id: '4', name: 'Hidden Person', first: 'Hidden', photo: null },
];

const settingsWith = (over = {}) =>
  withDefaults({
    people: {
      1: { show: true, annual: 30, home: 2 },
      2: { show: true, annual: 16, home: 2 },
      3: { show: true, annual: 10, home: 2 },
      4: { show: false, annual: 30, home: 2 },
      9: { show: true }, // left the workspace
    },
    ...over,
  });

let seq = 0;
const leave = (user, from, to, over = {}) => ({
  id: `lv${(seq += 1)}`,
  url: 'https://app.clickup.com/t/lv',
  user,
  type: 'Family Affairs',
  from,
  to,
  state: 'approved',
  filedAt: NOW,
  home: false,
  loggedHere: false,
  problem: null,
  ...over,
});
const waiting = (user, from, to, over = {}) => leave(user, from, to, { state: 'waiting', ...over });

const task = (id, assignees, due, over = {}) => ({
  id,
  name: `Book ${id}`,
  url: '',
  listKey: 'digitization',
  listKind: 'books',
  status: 'in progress',
  statusType: 'custom',
  assignees,
  due,
  priority: null,
  tags: [],
  action: null,
  projectId: null,
  bookTitle: null,
  updatedAt: 0,
  ...over,
});

const dataWith = (leaves, over = {}) => ({
  members: MEMBERS,
  leaves,
  tasks: { digitization: [], covers: [], projects: [] },
  store: { config: { lists: LISTS } },
  ...over,
});

const model = (leaves, over = {}, settings = settingsWith()) =>
  leavesModel(dataWith(leaves, over), settings, NOW);

describe('leavesModel: what is not known', () => {
  const PARTS = ['offToday', 'requests', 'broken', 'calendar', 'dueWhileAway', 'balances'];

  it('has every part the plan names', () => {
    const m = model([]);
    for (const part of PARTS) expect(m[part], part).not.toBeNull();
  });

  it.each([
    ['leaves', { leaves: null }],
    ['members', { members: null }],
    ['store', { store: null }],
  ])('every part is null when %s never loaded', (_name, over) => {
    const m = model([], over);
    for (const part of PARTS) expect(m[part], part).toBeNull();
  });

  it('handles no data at all', () => {
    expect(leavesModel(null, settingsWith(), NOW).requests).toBeNull();
  });

  it.each(['digitization', 'covers', 'projects'])(
    'books due are null, not empty, when %s never loaded; the rest stays known',
    (key) => {
      const tasks = { digitization: [], covers: [], projects: [] };
      delete tasks[key];
      const m = model([waiting('1', '2026-12-28', '2026-12-28')], { tasks });
      expect(m.dueWhileAway).toBeNull();
      expect(m.requests).toHaveLength(1);
      expect(m.requests[0].dueBooks).toBeNull();
      expect(m.balances).toHaveLength(3);
    },
  );
});

describe('leavesModel: who is shown', () => {
  it('leaves out people hidden in settings and people who left the workspace', () => {
    const m = model([
      leave('4', '2026-12-24', '2026-12-24'),
      waiting('4', '2026-12-28', '2026-12-28'),
      waiting('9', '2026-12-28', '2026-12-28'),
      waiting('4', null, null, { problem: 'dates' }),
    ]);
    expect(m.offToday).toEqual([]);
    expect(m.requests).toEqual([]);
    expect(m.broken).toEqual([]);
    expect(m.calendar.rows.map((r) => r.user)).toEqual(['1', '2', '3']);
    expect(m.balances.map((b) => b.user).sort()).toEqual(['1', '2', '3']);
  });

  it('a hidden person is not among those off on the same days', () => {
    const m = model([leave('4', '2026-12-28', '2026-12-28'), waiting('1', '2026-12-28', '2026-12-28')]);
    expect(m.requests[0].othersOff).toEqual([]);
    expect(m.requests[0].crowd.people).toBe(1);
  });
});

describe('leavesModel: off today and next', () => {
  it('names who is off today and the working day they are back', () => {
    const m = model([leave('1', '2026-12-23', '2026-12-24')]);
    expect(m.offToday).toMatchObject([{ user: '1', back: '2026-12-27' }]);
  });

  it('back skips a holiday and leave that follows on', () => {
    const settings = settingsWith({ holidays: [{ day: '2026-12-27', name: 'Rest Day' }] });
    const m = model(
      [leave('1', '2026-12-24', '2026-12-24'), leave('1', '2026-12-28', '2026-12-28')],
      {},
      settings,
    );
    expect(m.offToday[0].back).toBe('2026-12-29');
  });

  it('a day at home, a waiting and a rejected request are not "off"', () => {
    const m = model([
      leave('1', '2026-12-24', '2026-12-24', { home: true }),
      waiting('2', '2026-12-24', '2026-12-24'),
      leave('3', '2026-12-24', '2026-12-24', { state: 'rejected' }),
    ]);
    expect(m.offToday).toEqual([]);
  });

  it('two requests on one day are one person off', () => {
    const m = model([leave('1', '2026-12-24', '2026-12-24'), leave('1', '2026-12-23', '2026-12-24')]);
    expect(m.offToday).toHaveLength(1);
  });

  it('lists approved leave ahead, soonest first, with the days until it', () => {
    const m = model([
      leave('2', '2027-01-04', '2027-01-05'),
      leave('1', '2026-12-27', '2026-12-28'),
      leave('3', '2026-12-29', '2026-12-29', { home: true }),
      waiting('3', '2026-12-30', '2026-12-30'),
    ]);
    expect(m.nextOff.map((n) => [n.leave.user, n.inDays])).toEqual([
      ['1', 3],
      ['2', 11],
    ]);
  });
});

describe('leavesModel: requests', () => {
  it('lists only waiting leave, soonest first; days at home are apart', () => {
    const m = model([
      waiting('2', '2026-12-30', '2026-12-30'),
      waiting('1', '2026-12-28', '2026-12-28'),
      waiting('3', '2026-12-28', '2026-12-28', { home: true }),
      leave('3', '2026-12-28', '2026-12-28'),
      leave('3', '2026-12-29', '2026-12-29', { state: 'rejected' }),
    ]);
    expect(m.requests.map((r) => r.leave.user)).toEqual(['1', '2']);
  });

  it('says who is off, who also asked, the days and the balance after', () => {
    const m = model([
      leave('3', '2026-12-28', '2026-12-31'),
      waiting('2', '2026-12-29', '2026-12-31'),
      waiting('1', '2026-12-30', '2026-12-30'),
    ]);
    const [tessa, nour] = m.requests;
    expect(tessa.days).toBe(3);
    expect(tessa.othersOff).toEqual([{ user: '3', days: ['2026-12-29', '2026-12-30', '2026-12-31'] }]);
    expect(tessa.alsoAsked).toEqual(['1']);
    expect(tessa.before).toBe(16);
    expect(tessa.after).toEqual({ left: 13 });
    expect(tessa.lost).toBe(6);
    expect(tessa.saves).toBe(3);
    expect(tessa.crowd).toEqual({ people: 3, day: '2026-12-30', allDays: null, waiting: 2 });
    expect(nour.crowd).toEqual({ people: 3, day: '2026-12-30', allDays: null, waiting: 2 });
  });

  it('says when every day of a request is equally full', () => {
    const m = model([leave('3', '2026-12-28', '2026-12-29'), waiting('1', '2026-12-28', '2026-12-29')]);
    expect(m.requests[0].crowd).toEqual({ people: 2, day: '2026-12-28', allDays: 2, waiting: 1 });
  });

  it('a request on days off only has no crowd', () => {
    const m = model([waiting('1', '2026-12-25', '2026-12-26')]);
    expect(m.requests[0].days).toBe(0);
    expect(m.requests[0].crowd).toBeNull();
    expect(m.requests[0].alreadyLogged).toBe(false);
  });

  it('saves no more than what would be lost', () => {
    const settings = settingsWith({ people: { 1: { show: true, annual: 11, home: 2 } } });
    const m = model([waiting('1', '2026-12-28', '2026-12-30')], {}, settings);
    expect(m.requests[0]).toMatchObject({ lost: 1, saves: 1 });
  });

  it('sick leave comes out of the same number, and can save days too', () => {
    const m = model([waiting('1', '2026-12-28', '2026-12-28', { type: 'Sick' })]);
    expect(m.requests[0]).toMatchObject({
      before: 30,
      after: { left: 29 },
      lost: 20,
      saves: 1,
    });
  });

  it('leave next year is counted in next year and says nothing about this 31 December', () => {
    const m = model([leave('1', '2026-12-23', '2026-12-24'), waiting('1', '2027-01-04', '2027-01-05')]);
    expect(m.requests[0]).toMatchObject({
      before: 30,
      after: { left: 28 },
      lost: null,
      saves: null,
    });
  });

  it('has the books due inside the request', () => {
    const tasks = {
      digitization: [task('a', ['1'], '2026-12-28'), task('b', ['1'], '2026-12-31'), task('c', ['2'], '2026-12-28')],
      covers: [],
      projects: [],
    };
    const m = model([waiting('1', '2026-12-28', '2026-12-29')], { tasks });
    expect(m.requests[0].dueBooks.map((t) => t.id)).toEqual(['a']);
  });
});

describe('leavesModel: already logged by the lead', () => {
  const asked = () => waiting('1', '2026-12-23', '2026-12-27');
  const logged = (from, to, over = {}) => leave('1', from, to, { loggedHere: true, ...over });

  it.each([
    ['one logged leave covers every working day', [['2026-12-23', '2026-12-27', {}]], true],
    ['two logged leaves cover them together', [['2026-12-23', '2026-12-24', {}], ['2026-12-27', '2026-12-27', {}]], true],
    ['one working day is not covered', [['2026-12-23', '2026-12-24', {}]], false],
    ['approved, but not logged here', [['2026-12-23', '2026-12-27', { loggedHere: false }]], false],
    ['logged here, then cancelled', [['2026-12-23', '2026-12-27', { state: 'rejected' }]], false],
    ['logged as a day at home', [['2026-12-23', '2026-12-27', { home: true }]], false],
    ['logged for someone else', [['2026-12-23', '2026-12-27', { user: '2' }]], false],
  ])('%s → %s', (_name, list, expected) => {
    const m = model([asked(), ...list.map(([from, to, over]) => logged(from, to, over))]);
    expect(m.requests).toHaveLength(1);
    expect(m.requests[0].alreadyLogged).toBe(expected);
  });

  it('uses no more balance', () => {
    const m = model([asked(), logged('2026-12-23', '2026-12-27')]);
    expect(m.requests[0].before).toBe(27);
    expect(m.requests[0].after.left).toBe(27);
  });
});

describe('leavesModel: broken requests', () => {
  it('are listed apart and are in no number', () => {
    const noPerson = waiting(null, '2026-12-28', '2026-12-28', { problem: 'person' });
    const noDates = waiting('1', null, null, { problem: 'dates' });
    const backwards = waiting('2', '2026-12-30', '2026-12-28', { problem: 'dates' });
    const m = model([noPerson, noDates, backwards]);
    expect(m.broken).toEqual([noPerson, noDates, backwards]);
    expect(m.requests).toEqual([]);
    expect(m.calendar.rows.flatMap((r) => r.bars)).toEqual([]);
    expect(m.balances.map((b) => b.annual.used)).toEqual([0, 0, 0]);
  });

  it('only while they wait, and not for days at home', () => {
    const m = model([
      leave(null, null, null, { problem: 'person', state: 'rejected' }),
      leave(null, null, null, { problem: 'person', state: 'approved' }),
      waiting(null, null, null, { problem: 'person', home: true }),
    ]);
    expect(m.broken).toEqual([]);
  });
});

describe('leavesModel: calendar', () => {
  it('covers 28 days from the Sunday of this week, one row per person', () => {
    const { calendar } = model([]);
    expect(calendar.days).toHaveLength(28);
    expect(calendar.days[0].day).toBe('2026-12-20');
    expect(calendar.days[27].day).toBe('2027-01-16');
    expect(calendar.rows).toEqual([
      { user: '1', bars: [] },
      { user: '2', bars: [] },
      { user: '3', bars: [] },
    ]);
  });

  it('has approved, waiting and home bars, cut at the edges, and no rejected ones', () => {
    const early = leave('1', '2026-12-17', '2026-12-21');
    const ask = waiting('1', '2026-12-28', '2026-12-29');
    const home = leave('1', '2027-01-04', '2027-01-04', { home: true });
    const late = leave('1', '2027-01-14', '2027-01-20');
    const { calendar } = model([
      late,
      home,
      ask,
      early,
      leave('1', '2027-01-05', '2027-01-05', { state: 'rejected' }),
      leave('1', '2026-12-10', '2026-12-10'),
    ]);
    expect(calendar.rows[0].bars).toEqual([
      { from: '2026-12-20', to: '2026-12-21', kind: 'approved', leave: early, days: 3 },
      { from: '2026-12-28', to: '2026-12-29', kind: 'waiting', leave: ask, days: 2 },
      { from: '2027-01-04', to: '2027-01-04', kind: 'home', leave: home, days: 1 },
      { from: '2027-01-14', to: '2027-01-16', kind: 'approved', leave: late, days: 5 },
    ]);
  });

  it('names holidays and counts the people off each day', () => {
    const settings = settingsWith({ holidays: [{ day: '2027-01-07', name: 'Winter Holiday' }] });
    const { calendar } = model(
      [
        leave('1', '2026-12-28', '2026-12-29'),
        leave('2', '2026-12-28', '2026-12-28'),
        waiting('3', '2026-12-28', '2026-12-28'),
        leave('3', '2026-12-29', '2026-12-29', { home: true }),
      ],
      {},
      settings,
    );
    const on = (day) => calendar.days.find((d) => d.day === day);
    expect(on('2026-12-28')).toEqual({ day: '2026-12-28', holiday: null, off: 2 });
    expect(on('2026-12-29').off).toBe(1);
    expect(on('2026-12-30').off).toBe(0);
    expect(on('2027-01-07').holiday).toBe('Winter Holiday');
  });

  it('can start in another week and cover two', () => {
    const past = leave('1', '2026-12-08', '2026-12-08');
    const calendar = leaveCalendar(dataWith([past]), settingsWith(), '2026-12-06', 2);
    expect(calendar.days).toHaveLength(14);
    expect(calendar.rows[0].bars).toHaveLength(1);
    expect(leaveCalendar(dataWith(null), settingsWith(), '2026-12-06', 2)).toBeNull();
  });
});

describe('leavesModel: books due while away', () => {
  it('has open books and services due inside approved leave that is not over', () => {
    const tasks = {
      digitization: [
        task('in', ['1'], '2026-12-28'),
        task('late', ['1'], '2026-12-30'),
        task('done', ['1'], '2026-12-28', { status: 'complete', statusType: 'closed' }),
        task('parked', ['1'], '2026-12-28', { status: 'hold' }),
        task('list', ['1'], '2026-12-28', { status: 'backlog' }),
        task('over', ['3'], '2026-12-21'),
      ],
      covers: [
        task('svc', ['1'], null, { listKey: 'covers', listKind: 'services', action: 'Working on it', projectId: 'p1' }),
        task('sent', ['1'], null, { listKey: 'covers', listKind: 'services', status: 'final', projectId: 'p1' }),
      ],
      projects: [task('p1', [], '2026-12-27', { listKey: 'projects', listKind: 'projects' })],
    };
    const m = model(
      [
        leave('1', '2026-12-27', '2026-12-29'),
        leave('3', '2026-12-21', '2026-12-21'),
        waiting('1', '2026-12-30', '2026-12-30'),
        leave('1', '2026-12-30', '2026-12-30', { home: true }),
      ],
      { tasks },
    );
    expect(m.dueWhileAway.map((d) => [d.leave.user, d.task.id, d.task.due])).toEqual([
      ['1', 'svc', '2026-12-27'],
      ['1', 'in', '2026-12-28'],
    ]);
    expect(m.nextOff[0].dueBooks).toHaveLength(2);
  });

  it('a book under two leaves of one person is one book', () => {
    const tasks = { digitization: [task('in', ['1'], '2026-12-28')], covers: [], projects: [] };
    const m = model([leave('1', '2026-12-28', '2026-12-28'), leave('1', '2026-12-27', '2026-12-28')], { tasks });
    expect(m.dueWhileAway).toHaveLength(1);
  });

  it('leaves out lists hidden in settings', () => {
    const tasks = { digitization: [task('in', ['1'], '2026-12-28')], projects: [] };
    const settings = settingsWith({ hiddenLists: ['digitization', 'covers'] });
    expect(model([leave('1', '2026-12-28', '2026-12-28')], { tasks }, settings).dueWhileAway).toEqual([]);
  });
});

describe('leavesModel: balances', () => {
  it('shows used, booked, sick, home and what is lost, most lost first', () => {
    const m = model([
      leave('1', '2026-12-23', '2026-12-24'),
      leave('1', '2026-12-28', '2026-12-30'),
      leave('1', '2026-12-14', '2026-12-14', { type: 'Sick' }),
      leave('1', '2026-12-21', '2026-12-21', { home: true }),
      leave('1', '2027-01-04', '2027-01-04'),
      waiting('2', '2026-12-29', '2026-12-31'),
    ]);
    expect(m.balances.map((b) => [b.user, b.loses])).toEqual([
      ['1', 14],
      ['2', 6],
      ['3', 0],
    ]);
    expect(m.balances[0]).toEqual({
      user: '1',
      annual: { total: 30, used: 6, left: 24 },
      booked: 3,
      sick: { used: 1 },
      home: { total: 2, used: 1 },
      loses: 14,
    });
  });

  it('40 days, 23 used and 7 sick, two of those still to come: 30 used, 10 left, none lost', () => {
    const settings = settingsWith({ people: { 1: { show: true, annual: 40 } } });
    const m = model([
      leave('1', '2026-03-01', '2026-03-31'), // 23 working days
      leave('1', '2026-05-03', '2026-05-07', { type: 'Sick' }),
      leave('1', '2026-12-28', '2026-12-29', { type: 'Sick' }),
    ], {}, settings);
    expect(m.balances).toEqual([{
      user: '1',
      annual: { total: 40, used: 30, left: 10 },
      booked: 2,
      sick: { used: 7 },
      home: { total: 2, used: 0 },
      loses: 0,
    }]);
  });
});
