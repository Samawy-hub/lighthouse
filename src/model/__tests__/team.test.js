import { describe, it, expect } from 'vitest';
import { withDefaults } from '../../rules/settings.js';
import { dayStart } from '../../rules/time.js';
import { booksModel } from '../books.js';
import { comingMessages, missedRules, preparedMessages, teamModel } from '../team.js';

const HOUR = 3_600_000;
const MIN = 60_000;
const at = (day, h, m = 0) => dayStart(day) + h * HOUR + m * MIN;

function deepFreeze(value) {
  if (value && typeof value === 'object') {
    Object.freeze(value);
    for (const v of Object.values(value)) deepFreeze(v);
  }
  return value;
}

const baseConfigLists = [
  { key: 'digitization', id: 'L1', name: 'Digitization', kind: 'books', waiting: ['backlog'] },
  { key: 'audiobooks', id: 'L2', name: 'Audiobooks', kind: 'books', waiting: ['backlog'] },
  { key: 'projects', id: 'L3', name: 'Projects', kind: 'projects', waiting: [] },
  { key: 'filesExceptions', id: 'L4', name: 'Files Exceptions', kind: 'counts', waiting: ['waiting for fix'] },
  { key: 'covers', id: 'L5', name: 'Cover Design', kind: 'services', waiting: [] },
  { key: 'leave', id: 'L6', name: 'Leave', kind: 'leave', waiting: [] },
];

const baseMembers = [
  { id: '101', name: 'Nour Adel', first: 'Nour', photo: 'https://example.test/101.png' },
  { id: '102', name: 'Sara Amin', first: 'Sara', photo: 'https://example.test/102.png' },
  { id: '103', name: 'Hani Farid', first: 'Hani', photo: null },
];

const baseSettings = () =>
  withDefaults({
    people: {
      '101': { show: true, nameAr: 'نور', form: 'f', annual: 30, sick: 10, home: 2 },
      '102': { show: true, nameAr: 'سارة', form: 'f', annual: 30, sick: 10, home: 2 },
      '103': { show: false, nameAr: 'هاني', form: 'm', annual: 30, sick: 10, home: 2 },
      '105': { show: true, nameAr: 'طارق', form: 'm', annual: 30, sick: 10, home: 2 }, // departed
    },
  });

const makeTask = (overrides = {}) => ({
  id: 't1',
  name: 'The Quiet Port',
  url: 'https://app.clickup.com/t/t1',
  listKey: 'digitization',
  listKind: 'books',
  status: 'in progress',
  statusType: 'custom',
  assignees: ['101'],
  due: '2026-12-24',
  priority: 'normal',
  tags: ['arabic'],
  action: null,
  projectId: null,
  bookTitle: null,
  updatedAt: at('2026-12-21', 8),
  ...overrides,
});

const baseData = (overrides = {}) => ({
  members: baseMembers,
  running: { '101': null, '102': null, '103': null },
  entries: [],
  tasks: {
    digitization: [],
    audiobooks: [],
    projects: [],
    covers: [],
  },
  leaves: [],
  since: {},
  lists: {},
  store: {
    now: at('2026-12-21', 10),
    config: {
      owner: '999',
      people: ['101', '102'],
      fields: {},
      lists: baseConfigLists,
    },
    actions: [],
    counts: [],
    dismissed: [],
    skips: [],
    writes: [],
    jobs: [],
  },
  ...overrides,
});

describe('teamModel', () => {
  it('returns null when members never loaded', () => {
    const now = at('2026-12-21', 10);
    expect(teamModel(baseData({ members: null }), baseSettings(), now)).toBeNull();
    expect(teamModel({}, baseSettings(), now)).toBeNull();
  });

  it('includes only shown workspace members in members order, hiding hidden and departed people', () => {
    const now = at('2026-12-21', 10);
    const members = [
      { id: '102', name: 'Sara Amin', first: 'Sara', photo: 'https://example.test/102.png' },
      { id: '103', name: 'Hani Farid', first: 'Hani', photo: null },
      { id: '101', name: 'Nour Adel', first: 'Nour', photo: 'https://example.test/101.png' },
    ];
    const team = teamModel(baseData({ members }), baseSettings(), now);
    expect(team.map((p) => p.id)).toEqual(['102', '101']);
    expect(team.map((p) => p.first)).toEqual(['Sara', 'Nour']);
  });

  it('uses full name for first when two shown people share a first name, ignoring hidden people', () => {
    const now = at('2026-12-21', 10);
    const members = [
      { id: '101', name: 'Nour Adel', first: 'Nour', photo: null },
      { id: '102', name: 'Sara Amin', first: 'Sara', photo: null },
      { id: '103', name: 'Nour Badr', first: 'Nour', photo: null },
      { id: '104', name: 'Sara Kamal', first: 'Sara', photo: null },
    ];
    const settings = withDefaults({
      people: {
        '101': { show: true },
        '102': { show: true },
        '103': { show: true },
        '104': { show: false }, // hidden Sara does not disambiguate shown Sara
      },
    });
    const team = teamModel(baseData({ members }), settings, now);
    expect(team.map((p) => ({ id: p.id, first: p.first }))).toEqual([
      { id: '101', first: 'Nour Adel' },
      { id: '102', first: 'Sara' },
      { id: '103', first: 'Nour Badr' },
    ]);
  });

  it('merges running and completed entries once per person and computes live state, minutesToday, share, and week', () => {
    // Monday 2026-12-21 at 11:00 Cairo (Sunday 12-20 was first day of week)
    const now = at('2026-12-21', 11, 0);
    const openBook = makeTask({ id: 'b1', name: 'Harbor Notes', status: 'in progress' });
    const data = baseData({
      running: {
        '101': {
          id: 'r1',
          user: '101',
          start: at('2026-12-21', 10, 0),
          end: null,
          task: { id: 'b1', name: 'Harbor Notes', listName: 'Digitization', status: 'in progress' },
        },
        '102': null,
      },
      entries: [
        // 101 worked 5h Sunday, 1h earlier Monday (08:00-09:00)
        { id: 'e1', user: '101', start: at('2026-12-20', 9, 0), end: at('2026-12-20', 14, 0), task: null },
        { id: 'e2', user: '101', start: at('2026-12-21', 8, 0), end: at('2026-12-21', 9, 0), task: null },
        // 102 stopped 10 minutes ago -> on break; worked 3h Sunday (shortfall 180 on Sun, 0 today -> behind 180)
        { id: 'e3', user: '102', start: at('2026-12-20', 9, 0), end: at('2026-12-20', 12, 0), task: null },
        {
          id: 'e4',
          user: '102',
          start: at('2026-12-21', 9, 50),
          end: at('2026-12-21', 10, 50),
          task: { id: 'b1', name: 'Harbor Notes', listName: 'Digitization', status: 'in progress' },
        },
      ],
      tasks: {
        digitization: [openBook],
        audiobooks: [],
        projects: [],
        covers: [],
      },
    });

    const [p1, p2] = teamModel(data, baseSettings(), now);

    expect(p1.state).toBe('working');
    expect(p1.alsoTimer).toBe(false);
    expect(p1.red).toBe(false);
    expect(p1.firstAt).toBe(at('2026-12-21', 8, 0));
    expect(p1.lastAt).toBe(at('2026-12-21', 9, 0));
    expect(p1.minutesToday).toBe(120); // 60 completed + 60 running
    expect(p1.share).toBe(360);
    expect(p1.week.done).toBe(420); // 300 Sun + 120 Mon
    expect(p1.week.target).toBe(1800);
    expect(p1.week.behind).toBe(60); // finishedTarget 360 - 300 = 60
    expect(p1.week.days.map((d) => d.day)).toEqual([
      '2026-12-20',
      '2026-12-21',
      '2026-12-22',
      '2026-12-23',
      '2026-12-24',
    ]);
    expect(p1.week.days[0]).toEqual({ day: '2026-12-20', minutes: 300, leave: null, home: false });
    expect(p1.week.days[1]).toEqual({ day: '2026-12-21', minutes: 120, leave: null, home: false });

    expect(p2.state).toBe('break');
    expect(p2.minutesToday).toBe(60);
    expect(p2.week.behind).toBe(180);
  });

  it('says stopped as soon as the timer is gone, with the real end on the timeline and the last book kept', () => {
    const end = at('2026-12-21', 11, 0);
    const data = baseData({
      entries: [{ id: 'e1', user: '101', start: at('2026-12-21', 9, 2), end, task: { id: 'b1', name: 'Harbor Notes' } }],
    });
    const [person] = teamModel(data, baseSettings(), end + 2 * MIN);
    expect(person).toMatchObject({ state: 'stopped', lastAt: end, minutesToday: 118, task: { name: 'Harbor Notes' } });
    expect(person.timeline.at(-1).to).toBe(end);

    const today = { id: 'lv', user: '101', type: 'Sick', from: '2026-12-21', to: '2026-12-21', state: 'approved', home: false, problem: null };
    expect(teamModel({ ...data, leaves: [today] }, baseSettings(), end + 2 * MIN)[0]).toMatchObject({ state: 'leave', alsoTimer: false });
    expect(teamModel({ ...data, leaves: null }, baseSettings(), end + 2 * MIN)[0].state).toBe('stopped');
  });

  it('handles a timer running since yesterday: firstAt before todayStart, today minutes only, timeline clipped to midnight', () => {
    const now = at('2026-12-21', 9, 0);
    const runningSinceYesterday = {
      id: 'r-cross',
      user: '101',
      start: at('2026-12-20', 17, 5),
      end: null,
      task: { id: 'ext1', name: 'Late Task', listName: 'Other', status: 'in progress' },
    };
    const data = baseData({
      running: { '101': runningSinceYesterday, '102': null },
      entries: [],
    });

    const [p1] = teamModel(data, baseSettings(), now);
    expect(p1.state).toBe('working');
    expect(p1.firstAt).toBe(at('2026-12-20', 17, 5));
    expect(p1.firstAt).toBeLessThan(dayStart('2026-12-21'));
    expect(p1.minutesToday).toBe(540); // 00:00 to 09:00
    expect(p1.week.days[0].minutes).toBe(415); // 17:05 to 24:00
    expect(p1.week.days[1].minutes).toBe(540);
    expect(p1.week.done).toBe(955);
    expect(p1.timeline).toHaveLength(1);
    expect(p1.timeline[0].from).toBe(dayStart('2026-12-21'));
    expect(p1.timeline[0].to).toBe(now);
  });

  it('joins touching timeline pieces on the same task and keeps gaps or different tasks separate', () => {
    const now = at('2026-12-21', 12, 0);
    const taskA = { id: 'a1', name: 'River Atlas', listName: 'Digitization', status: 'in progress' };
    const taskB = { id: 'b2', name: 'Desert Lantern', listName: 'Digitization', status: 'qc' };
    const data = baseData({
      running: {
        '101': { id: 'e3', user: '101', start: at('2026-12-21', 10, 0), end: null, task: taskA },
        '102': null,
      },
      entries: [
        // Yesterday entry must not appear in today's timeline
        { id: 'e0', user: '101', start: at('2026-12-20', 10, 0), end: at('2026-12-20', 12, 0), task: taskA },
        // Two touching pieces on taskA (08:00-09:00 and 09:00-09:30)
        { id: 'e1', user: '101', start: at('2026-12-21', 8, 0), end: at('2026-12-21', 9, 0), task: taskA },
        { id: 'e2', user: '101', start: at('2026-12-21', 9, 0), end: at('2026-12-21', 9, 30), task: taskA },
        // Touching piece on DIFFERENT taskB (09:30-10:00)
        { id: 'e2b', user: '101', start: at('2026-12-21', 9, 30), end: at('2026-12-21', 10, 0), task: taskB },
        // Same taskA again at 10:00-12:00 (via running) -> separated by taskB, so not joined with 08:00-09:30
      ],
    });

    const [p1] = teamModel(data, baseSettings(), now);
    expect(p1.timeline.map((s) => ({ from: s.from, to: s.to, id: s.task?.id }))).toEqual([
      { from: at('2026-12-21', 8, 0), to: at('2026-12-21', 9, 30), id: 'a1' },
      { from: at('2026-12-21', 9, 30), to: at('2026-12-21', 10, 0), id: 'b2' },
      { from: at('2026-12-21', 10, 0), to: at('2026-12-21', 12, 0), id: 'a1' },
    ]);
  });

  it('resolves task from open tasks, keeps name for tasks outside every list, and returns null for untasked timers', () => {
    const now = at('2026-12-21', 11, 0);
    const project = makeTask({
      id: 'p1',
      name: 'The Quiet Port — Author One',
      listKey: 'projects',
      listKind: 'projects',
      due: '2026-12-28',
    });
    const svc = makeTask({
      id: 's1',
      name: 'Cover – The Quiet Port',
      url: 'https://app.clickup.com/t/s1',
      listKey: 'covers',
      listKind: 'services',
      status: 'in progress',
      action: 'Working on it',
      due: null,
      priority: 'high',
      tags: ['rush'],
      projectId: 'p1',
    });
    const members = [
      { id: '101', name: 'Nour Adel', first: 'Nour', photo: null },
      { id: '102', name: 'Sara Amin', first: 'Sara', photo: null },
      { id: '103', name: 'Hani Farid', first: 'Hani', photo: null },
    ];
    const settings = withDefaults({
      people: {
        '101': { show: true },
        '102': { show: true },
        '103': { show: true },
      },
    });
    const data = baseData({
      members,
      running: {
        '101': {
          id: 'r1',
          user: '101',
          start: at('2026-12-21', 10, 0),
          end: null,
          task: { id: 's1', name: 'Cover – The Quiet Port', listName: 'Cover Design', status: 'in progress' },
        },
        '102': {
          id: 'r2',
          user: '102',
          start: at('2026-12-21', 10, 0),
          end: null,
          task: { id: 'outside99', name: 'Admin Errand', listName: 'General', status: 'open' },
        },
        '103': {
          id: 'r3',
          user: '103',
          start: at('2026-12-21', 10, 0),
          end: null,
          task: null,
        },
      },
      tasks: {
        digitization: [],
        audiobooks: [],
        projects: [project],
        covers: [svc],
      },
    });

    const [p1, p2, p3] = teamModel(data, settings, now);

    // Known service task gets full fields + project due date
    expect(p1.task).toEqual({
      id: 's1',
      name: 'Cover – The Quiet Port',
      url: 'https://app.clickup.com/t/s1',
      listKey: 'covers',
      listName: 'Cover Design',
      status: 'in progress',
      action: 'Working on it',
      due: '2026-12-28',
      priority: 'high',
      tags: ['rush'],
    });

    // Task outside every list keeps its name, id, listName, status
    expect(p2.task).toEqual({
      id: 'outside99',
      name: 'Admin Errand',
      url: null,
      listKey: null,
      listName: 'General',
      status: 'open',
      action: null,
      due: null,
      priority: null,
      tags: [],
    });

    // Timer without a task has task: null
    expect(p3.task).toBeNull();
  });

  it('includes Friday/Saturday in week.days only when a shown person worked on it, and marks leave and home days', () => {
    const now = at('2026-12-25', 14, 0); // Friday 2026-12-25
    const data = baseData({
      entries: [
        // Shown person 101 worked Friday
        { id: 'e1', user: '101', start: at('2026-12-25', 10, 0), end: at('2026-12-25', 12, 0), task: null },
        // Hidden person 103 worked Saturday -> must NOT add Saturday column
        { id: 'e2', user: '103', start: at('2026-12-26', 10, 0), end: at('2026-12-26', 12, 0), task: null },
      ],
      leaves: [
        {
          id: 'lv1',
          url: 'https://app.clickup.com/t/lv1',
          user: '101',
          type: 'Sick',
          from: '2026-12-21',
          to: '2026-12-21',
          state: 'approved',
          filedAt: at('2026-12-20', 9),
          home: false,
          loggedHere: false,
          problem: null,
        },
        {
          id: 'hm1',
          url: 'https://app.clickup.com/t/hm1',
          user: '102',
          type: null,
          from: '2026-12-22',
          to: '2026-12-22',
          state: 'approved',
          filedAt: at('2026-12-20', 9),
          home: true,
          loggedHere: false,
          problem: null,
        },
      ],
    });

    const [p1, p2] = teamModel(data, baseSettings(), now);
    const expectedDays = [
      '2026-12-20',
      '2026-12-21',
      '2026-12-22',
      '2026-12-23',
      '2026-12-24',
      '2026-12-25',
    ];
    expect(p1.week.days.map((d) => d.day)).toEqual(expectedDays);
    expect(p2.week.days.map((d) => d.day)).toEqual(expectedDays);

    expect(p1.week.days[1]).toEqual({ day: '2026-12-21', minutes: 0, leave: 'sick', home: false });
    expect(p1.week.days[5]).toEqual({ day: '2026-12-25', minutes: 120, leave: null, home: false });
    expect(p1.week.target).toBe(1440); // 4 working days left after Monday Sick leave

    expect(p2.week.days[2]).toEqual({ day: '2026-12-22', minutes: 0, leave: null, home: true });
    expect(p2.week.days[5]).toEqual({ day: '2026-12-25', minutes: 0, leave: null, home: false });
    expect(p2.week.target).toBe(1800); // home day does not reduce target
  });

  it('counts open books and services in hand by status, excluding hidden lists, finished, waiting, hold, and blocked', () => {
    const now = at('2026-12-21', 10);
    const settings = withDefaults({
      people: {
        '101': { show: true },
        '102': { show: true },
      },
      hiddenLists: ['audiobooks'],
    });
    const data = baseData({
      tasks: {
        digitization: [
          makeTask({ id: 't1', status: 'in progress', assignees: ['101'] }),
          makeTask({ id: 't2', status: 'in progress', assignees: ['101'] }),
          makeTask({ id: 't3', status: 'qc', statusType: 'done', assignees: ['101'] }),
          makeTask({ id: 't4', status: 'complete', statusType: 'closed', assignees: ['101'] }),
          makeTask({ id: 't5', status: 'backlog', assignees: ['101'] }),
          makeTask({ id: 't6', status: 'hold', assignees: ['101'] }),
        ],
        audiobooks: [
          makeTask({ id: 'a1', listKey: 'audiobooks', status: 'in progress', assignees: ['101'] }),
        ],
        projects: [],
        covers: [
          makeTask({
            id: 's1',
            listKey: 'covers',
            listKind: 'services',
            status: 'author review',
            statusType: 'done',
            action: 'Ready for Client',
            assignees: ['101'],
          }),
          makeTask({
            id: 's2',
            listKey: 'covers',
            listKind: 'services',
            status: 'in progress',
            action: 'On Hold',
            assignees: ['101'],
          }),
          makeTask({
            id: 's3',
            listKey: 'covers',
            listKind: 'services',
            status: 'blocked',
            action: 'Working on it',
            assignees: ['101'],
          }),
        ],
      },
    });

    const [p1, p2] = teamModel(data, settings, now);
    expect(p1.hand).toEqual({ 'in progress': 2, qc: 1, 'author review': 1 });
    expect(p2.hand).toEqual({});
  });

  it('returns null for parts whose source never loaded, never 0, [], or {}', () => {
    const now = at('2026-12-21', 10);

    // No entries loaded -> minutesToday, state, week, timeline are null
    const noEntries = teamModel(baseData({ entries: null }), baseSettings(), now);
    expect(noEntries[0].minutesToday).toBeNull();
    expect(noEntries[0].state).toBeNull();
    expect(noEntries[0].week).toBeNull();
    expect(noEntries[0].timeline).toBeNull();

    // No running timers loaded -> state is null, entries-only parts still work
    const noRunning = teamModel(
      baseData({
        running: null,
        entries: [{ id: 'e1', user: '101', start: at('2026-12-21', 8), end: at('2026-12-21', 9), task: null }],
      }),
      baseSettings(),
      now,
    );
    expect(noRunning[0].state).toBeNull();
    expect(noRunning[0].minutesToday).toBe(60);
    expect(noRunning[0].week.done).toBe(60);

    // No leaves loaded -> leave-dependent facts (week.target, week.behind, day.leave, day.home) are null;
    // 'none' becomes state null with red false, while factual states (working, break, finished, off) stay as-is
    const noLeaves = teamModel(
      baseData({
        leaves: null,
        running: {
          '101': { id: 'r1', user: '101', start: at('2026-12-21', 9), end: null, task: null },
          '102': null,
        },
      }),
      baseSettings(),
      now, // 10:00 Cairo (past hours.from + 60, so 'none' would have been red)
    );
    expect(noLeaves[0].state).toBe('working');
    expect(noLeaves[0].week.done).toBe(60);
    expect(noLeaves[0].week.target).toBeNull();
    expect(noLeaves[0].week.behind).toBeNull();
    expect(noLeaves[0].week.days[0].leave).toBeNull();
    expect(noLeaves[0].week.days[0].home).toBeNull();

    expect(noLeaves[1].state).toBeNull();
    expect(noLeaves[1].red).toBe(false);
    expect(noLeaves[1].week.days[0].home).toBeNull();

    // break, finished, and off stay as-is when leaves are unknown
    const noLeavesBreakFinished = teamModel(
      baseData({
        leaves: null,
        entries: [
          { id: 'eb', user: '101', start: at('2026-12-21', 8, 0), end: at('2026-12-21', 9, 50), task: null },
          { id: 'ef', user: '102', start: at('2026-12-21', 8, 0), end: at('2026-12-21', 8, 30), task: null },
        ],
      }),
      baseSettings(),
      now,
    );
    expect(noLeavesBreakFinished[0].state).toBe('break');
    expect(noLeavesBreakFinished[1].state).toBe('finished');

    const noLeavesOff = teamModel(baseData({ leaves: null }), baseSettings(), at('2026-12-25', 10));
    expect(noLeavesOff[0].state).toBe('off');

    // Services list failed to load -> hand is null
    const noServices = teamModel(
      baseData({
        tasks: { digitization: [], audiobooks: [], projects: [], covers: null },
      }),
      baseSettings(),
      now,
    );
    expect(noServices[0].hand).toBeNull();

    // No store -> hand is null
    const noStore = teamModel(baseData({ store: null }), baseSettings(), now);
    expect(noStore[0].hand).toBeNull();
  });

  it('reports state leave with alsoTimer true when on approved leave today with a running timer, and keeps task null when running timer is untasked', () => {
    const now = at('2026-12-21', 11, 0);
    const data = baseData({
      running: {
        '101': { id: 'r1', user: '101', start: at('2026-12-21', 10, 30), end: null, task: null },
        '102': null,
      },
      entries: [
        {
          id: 'e1',
          user: '101',
          start: at('2026-12-21', 8, 0),
          end: at('2026-12-21', 9, 0),
          task: { id: 't1', name: 'The Quiet Port', listName: 'Digitization', status: 'in progress' },
        },
      ],
      leaves: [
        {
          id: 'lv1',
          url: 'https://app.clickup.com/t/lv1',
          user: '101',
          type: 'Family Affairs',
          from: '2026-12-21',
          to: '2026-12-21',
          state: 'approved',
          filedAt: at('2026-12-20', 9),
          home: false,
          loggedHere: false,
          problem: null,
        },
      ],
    });

    const [p1] = teamModel(data, baseSettings(), now);
    expect(p1.state).toBe('leave');
    expect(p1.alsoTimer).toBe(true);
    expect(p1.task).toBeNull(); // running untasked timer does not fall back to earlier entry's task
  });

  it('uses Ramadan daily share and week target during Ramadan dates', () => {
    const now = at('2027-02-09', 10, 0); // Tuesday inside Ramadan week (Sun 2027-02-07..Thu 2027-02-11)
    const settings = withDefaults({
      people: { '101': { show: true } },
      ramadan: { on: true, from: '2027-02-09', to: '2027-03-10', weekly: 25 },
    });
    const [p1] = teamModel(baseData(), settings, now);
    expect(p1.share).toBe(300);
    expect(p1.week.target).toBe(1620); // Sun+Mon 360*2 + Tue..Thu 300*3
  });

  it('never mutates input data or settings', () => {
    const now = at('2026-12-21', 10);
    const data = deepFreeze(
      baseData({
        running: {
          '101': {
            id: 'r1',
            user: '101',
            start: at('2026-12-21', 9),
            end: null,
            task: { id: 't1', name: 'The Quiet Port', listName: 'Digitization', status: 'in progress' },
          },
        },
        tasks: {
          digitization: [makeTask()],
          audiobooks: [],
          projects: [],
          covers: [],
        },
      }),
    );
    const settings = deepFreeze(baseSettings());

    expect(() => teamModel(data, settings, now)).not.toThrow();
  });

  describe('someone whose hours were not read', () => {
    const now = at('2026-12-22', 14);
    const entries = [
      { id: 'e1', user: '101', start: at('2026-12-21', 9), end: at('2026-12-21', 15), task: null },
      { id: 'e2', user: '101', start: at('2026-12-22', 9), end: at('2026-12-22', 13, 55), task: null },
    ];
    const everyone = baseData({ entries, running: { '101': null, '102': null } });
    const unknown = { state: null, alsoTimer: false, red: false, firstAt: null, lastAt: null, minutesToday: null, week: null, timeline: null, task: null };

    it('is not known, never 0, not started or behind, and the others stay as they are', () => {
      const [nour, sara] = teamModel(everyone, baseSettings(), now);
      expect(sara).toMatchObject({ state: 'none', red: true, minutesToday: 0 });
      expect(sara.week.behind).toBeGreaterThan(0);

      const [known, notRead] = teamModel({ ...everyone, hoursFor: ['101'] }, baseSettings(), now);
      expect(notRead).toMatchObject(unknown);
      expect(notRead.hand).toEqual({});
      expect(known).toEqual(nour);
    });

    it('hoursFor: undefined means everyone, null means nobody', () => {
      expect(teamModel({ ...everyone, hoursFor: undefined }, baseSettings(), now)).toEqual(teamModel(everyone, baseSettings(), now));
      for (const person of teamModel({ ...everyone, hoursFor: null }, baseSettings(), now)) expect(person).toMatchObject(unknown);
    });

    it('without a key in running, only that person has no state', () => {
      const [nour, sara] = teamModel({ ...everyone, running: { '101': null } }, baseSettings(), now);
      expect(nour.state).toBe('break');
      expect(sara).toMatchObject({ state: null, red: false, firstAt: null });
    });

    it('their old entries do not open a Friday column for the others', () => {
      const friday = { id: 'f', user: '102', start: at('2026-12-25', 9), end: at('2026-12-25', 10), task: null };
      const data = { ...everyone, entries: [...entries, friday] };
      const days = (hoursFor) => teamModel({ ...data, hoursFor }, baseSettings(), at('2026-12-25', 12))[0].week.days.length;
      expect(days(['101', '102'])).toBe(6);
      expect(days(['101'])).toBe(5);
    });
  });
});

describe('the standing rules', () => {
  const SUN = '2026-12-20';
  const WED = '2026-12-23';
  const THU = '2026-12-24';
  const OLD_TRIALS = ['seen', 'unexplained', 'behind', 'stuck'].map((rule) => ({ rule, day: '2026-12-01' }));

  const entry = (user, day, minutes, from = 9 * 60) => ({
    id: `${user}-${day}-${from}`, user, start: at(day, 0, from), end: at(day, 0, from + minutes), task: null,
  });
  const write = (over = {}) => ({
    id: 'w', kind: 'message', user: '101', taskId: null, rule: null, trial: false, state: 'sent', at: at(WED, 9), ...over,
  });

  const ruleSettings = (rules = {}, more = {}) => ({
    ...baseSettings(),
    ...withDefaults({ people: baseSettings().people, rules: { on: true, ...rules }, ...more }),
  });
  const ON = { on: true, mode: 'prepared' };

  /** Everybody worked six hours on each earlier day of the week. `store` is laid over the store. */
  function setup({ now, rules, more, store = {}, ...data }) {
    const s = ruleSettings(rules, more);
    const base = baseData();
    const worked = ['101', '102'].flatMap((user) => [SUN, '2026-12-21', '2026-12-22', WED].map((day) => entry(user, day, 360)));
    const all = deepFreeze({
      ...base,
      entries: worked.filter((one) => one.end <= now),
      ...data,
      store: { ...base.store, trials: OLD_TRIALS, ...store },
    });
    const model = [teamModel(all, s, now), booksModel(all, s, now), all, s, now];
    return {
      prepared: () => preparedMessages(...model),
      coming: () => comingMessages(...model),
      missed: () => missedRules(...model),
    };
  }

  const behindBy = (minutes) => [entry('101', SUN, 360), entry('101', '2026-12-21', 360), entry('101', '2026-12-22', 360 - minutes),
    ...[SUN, '2026-12-21', '2026-12-22'].map((day) => entry('102', day, 360))];
  const users = (list) => list.map((one) => one.user);

  it('gives nothing with the rules off, or before anything loaded', () => {
    expect(setup({ now: at(WED, 11), rules: { on: false, behind: ON }, entries: behindBy(300) }).prepared()).toEqual([]);
    expect(setup({ now: at(WED, 11), entries: behindBy(300) }).prepared()).toEqual([]);
    const s = ruleSettings({ behind: ON });
    expect(preparedMessages(null, null, { store: null }, s, at(WED, 11))).toEqual([]);
    expect(comingMessages(null, null, { store: null }, s, at(WED, 9))).toEqual([]);
    expect(missedRules(null, null, { store: null }, s, at(WED, 13))).toEqual([]);
  });

  describe('behind', () => {
    const run = (now, minutes, over = {}) => setup({ now, rules: { behind: ON }, entries: behindBy(minutes), ...over });

    it('is prepared on Wednesday from 11:00, for more than three hours', () => {
      const [one, ...others] = run(at(WED, 11), 181).prepared();
      expect(others).toEqual([]);
      expect(one).toMatchObject({ rule: 'behind', user: '101' });
      expect(one.why).toBeUndefined();
      expect(one.text).toContain('نور');
      expect(one.text).toContain('٣ ساعات');
      expect(run(at(WED, 10, 59), 300).prepared()).toEqual([]);
      expect(run(at(WED, 11), 180).prepared()).toEqual([]);
      expect(run(at('2026-12-22', 11), 300).prepared()).toEqual([]);
      expect(users(run(at(WED, 14, 30), 300).prepared())).toEqual(['101']);
    });

    it('follows the hours of the settings', () => {
      expect(users(run(at(WED, 11), 120, { rules: { behind: { ...ON, over: 90 } } }).prepared())).toEqual(['101']);
    });

    it('leaves out who is on leave today, and says nothing without hours or leave', () => {
      const leave = { id: 'lv', user: '101', type: 'Sick', from: WED, to: WED, state: 'approved', home: false, problem: null };
      expect(run(at(WED, 11), 300, { leaves: [leave] }).prepared()).toEqual([]);
      expect(run(at(WED, 11), 300, { leaves: null }).prepared()).toEqual([]);
      expect(run(at(WED, 11), 300, { entries: null }).prepared()).toEqual([]);
      expect(run(at(WED, 11), 300, { hoursFor: ['102'] }).prepared()).toEqual([]);
    });

    it('is not repeated once written, in its trial too', () => {
      for (const trial of [false, true]) {
        const store = { writes: [write({ rule: 'behind', trial, at: at(WED, 11, 5) })] };
        expect(run(at(WED, 11, 30), 300, { store }).prepared()).toEqual([]);
      }
      const unsure = { writes: [write({ rule: 'behind', state: 'unknown', at: at(WED, 11, 5) })] };
      expect(run(at(WED, 11, 30), 300, { store: unsure }).prepared()).toMatchObject([{ user: '101', why: 'unknown' }]);
    });
  });

  it('says why somebody may not be written to', () => {
    const run = (store, over = {}) =>
      setup({ now: at(WED, 11), rules: { behind: ON }, entries: behindBy(300), store, ...over }).prepared().map((one) => one.why);
    expect(run({ writes: [write()] })).toEqual(['today']);
    const two = [SUN, '2026-12-21'].map((day, i) => write({ id: `w${i}`, rule: 'seen', at: at(day, 10, 30) }));
    expect(run({ writes: two })).toEqual(['week']);
    expect(run({}, { more: { people: { ...baseSettings().people, '101': { show: true, nameAr: '', form: 'f' } } } })).toEqual(['form']);
    expect(run({}, { now: at(WED, 15, 1) })).toEqual(['hours']);
    expect(run({ skips: [{ user: '101', day: WED, rule: 'behind' }] })).toEqual([]);
    expect(run({ skips: [{ user: '101', day: WED, rule: '' }] })).toEqual([]);
  });

  describe('stuck', () => {
    // `in progress` has a limit of three working days, so a book from Sunday passes it on Wednesday.
    const book = (id, over = {}) => makeTask({ id, name: `Book ${id}`, due: null, ...over });
    const run = (now, tasks, over = {}) =>
      setup({
        now,
        rules: { stuck: ON },
        tasks: { digitization: tasks, audiobooks: [], projects: [], covers: [] },
        since: Object.fromEntries(tasks.map((task) => [task.id, at(SUN, 9)])),
        ...over,
      });

    it('is prepared once, on the day the book passes its limit', () => {
      expect(run(at('2026-12-22', 12), [book('a')]).prepared()).toEqual([]);
      expect(run(at(WED, 10, 59), [book('a')]).prepared()).toEqual([]);
      const [one] = run(at(WED, 11), [book('a')]).prepared();
      expect(one).toMatchObject({ rule: 'stuck', user: '101', books: [{ task: { id: 'a' } }] });
      expect(one.text).toContain('"Book a"');
      expect(run(at(THU, 12), [book('a')]).prepared()).toEqual([]);
    });

    it('is one message for two books of one person', () => {
      const list = run(at(WED, 11), [book('a'), book('b'), book('c', { assignees: ['102'] })]).prepared();
      expect(users(list)).toEqual(['101', '102']);
      expect(list[0].books.map((item) => item.task.id).sort()).toEqual(['a', 'b']);
      expect(list[0].text).toContain('Book a');
      expect(list[0].text).toContain('Book b');
    });

    it('counts a due date that passed today, or on the days off before today', () => {
      const due = (day, now, since = SUN) =>
        run(now, [book('a', { due: day, status: 'sample' })], { since: { a: at(since, 9) } }).prepared().length;
      expect(due(WED, at(WED, 11))).toBe(1);
      expect(due('2026-12-22', at(WED, 11))).toBe(0);
      expect(due('2026-12-25', at('2026-12-27', 11))).toBe(1);
      expect(due(THU, at('2026-12-27', 11))).toBe(0);
    });

    it('counts a book that became stuck yesterday after 11:00, unless that person was written to then', () => {
      const tasks = [book('a', { due: '2026-12-22', status: 'sample' })];
      const since = (h) => ({ since: { a: at('2026-12-22', h) } });
      expect(run(at(WED, 11), tasks, since(14)).prepared()).toHaveLength(1);
      expect(run(at(WED, 11), tasks, since(9)).prepared()).toHaveLength(0);
      const store = { writes: [write({ rule: 'stuck', at: at('2026-12-22', 11, 1) })] };
      expect(run(at(WED, 11), tasks, { ...since(14), store }).prepared()).toHaveLength(0);
    });

    it('gives a book of two people to nobody, and leaves out who was skipped or is on leave', () => {
      const tasks = [book('a', { assignees: ['101', '102'] })];
      const [one, ...others] = run(at(WED, 11), tasks).prepared();
      expect(others).toEqual([]);
      expect(one).toMatchObject({ rule: 'stuck', user: null, text: '', books: [{ people: [{ id: '101' }, { id: '102' }] }] });
      const store = { skips: [{ user: '101', day: WED, rule: '' }] };
      expect(run(at(WED, 11), tasks, { store }).prepared()[0].books[0].people).toMatchObject([{ id: '102' }]);
      const leaves = ['101', '102'].map((user) => (
        { id: user, user, type: 'Sick', from: WED, to: WED, state: 'approved', home: false, problem: null }));
      expect(run(at(WED, 11), tasks, { leaves }).prepared()).toEqual([]);
    });

    it('never goes to a member for a service that waits for us or for the client', () => {
      const actions = { work: 'Applying Client Feedback', send: 'Ready for Client', client: 'Awaiting Client', reply: 'Client Feedback Received' };
      const service = (action) => book('v', { listKey: 'covers', listKind: 'services', action, projectId: 'p' });
      const stuckOn = (action) =>
        run(at(WED, 11), [], {
          tasks: {
            digitization: [], audiobooks: [], covers: [service(action)],
            projects: [makeTask({ id: 'p', name: 'Project', listKey: 'projects', listKind: 'projects', due: WED })],
          },
        }).prepared().length;
      expect(stuckOn(actions.work)).toBe(1);
      expect([actions.send, actions.client, actions.reply].map(stuckOn)).toEqual([0, 0, 0]);
    });

    it('says nothing when a list never loaded', () => {
      expect(run(at(WED, 11), [book('a')], { tasks: { digitization: [book('a')] } }).prepared()).toEqual([]);
      expect(run(at(WED, 11), [book('a')], { leaves: null }).prepared()).toEqual([]);
    });
  });

  describe('not started, and unexplained days', () => {
    const waiting = { id: 'lv', user: '101', type: 'Other', from: WED, to: WED, state: 'waiting', home: false, problem: null };
    const started = [entry('102', WED, 60)];

    it('is prepared from its time when it is not sent by itself, and the two texts take turns', () => {
      const run = (now, over = {}) => setup({ now, rules: { seen: ON }, entries: started, ...over });
      expect(run(at(WED, 10, 29)).prepared()).toEqual([]);
      const [one] = run(at(WED, 10, 30)).prepared();
      expect(one).toMatchObject({ rule: 'seen', user: '101' });
      expect(one.text).toContain('لسه ما ظهرتيش');
      const [again] = run(at(WED, 10, 30), { store: { writes: [write({ rule: 'seen', at: at(SUN, 10, 30) })] } }).prepared();
      expect(again.text).toContain('فينك النهاردة');
      expect(run(at(WED, 10, 30), { leaves: [waiting] }).prepared()).toEqual([]);
      expect(run(at(WED, 10, 30), { leaves: null }).prepared()).toEqual([]);
      expect(run(at(WED, 10, 30), { running: { '102': null } }).prepared()).toEqual([]);
      expect(run(at(WED, 10, 30), { rules: { seen: { on: true, mode: 'auto' } } }).prepared()).toEqual([]);
    });

    it('asks about the working day before, once', () => {
      const entries = [...[SUN, '2026-12-21', '2026-12-22'].map((day) => entry('102', day, 360)), entry('101', SUN, 360)];
      const run = (over = {}) => setup({ now: at(WED, 11), rules: { unexplained: ON }, entries, ...over }).prepared();
      const [one, ...others] = run();
      expect(others).toEqual([]);
      expect(one).toMatchObject({ rule: 'unexplained', user: '101' });
      expect(one.text).toContain('التلات');
      expect(run({ store: { dismissed: [{ user: '101', day: '2026-12-22' }] } })).toEqual([]);
      const asked = write({ id: 'rule-unexplained-101-2026-12-22-2026-12-22', rule: 'unexplained', at: at('2026-12-22', 11) });
      expect(run({ store: { writes: [asked] } })).toEqual([]);
      expect(run({ leaves: [waiting] })).toEqual([]);
    });
  });

  it('gives a person one message, of the first rule in the order', () => {
    const rules = { seen: ON, behind: ON };
    const list = setup({ now: at(WED, 11), rules, entries: behindBy(300) }).prepared();
    expect(list.filter((one) => one.user === '101')).toMatchObject([{ rule: 'seen' }]);
    const store = { skips: [{ user: '101', day: WED, rule: 'seen' }] };
    const after = setup({ now: at(WED, 11), rules, entries: behindBy(300), store }).prepared();
    expect(after.filter((one) => one.user === '101')).toMatchObject([{ rule: 'behind' }]);
  });

  describe('what is coming', () => {
    const run = (now, over = {}) => setup({ now, rules: { seen: { on: true, mode: 'auto' } }, entries: [entry('102', WED, 60, 8 * 60)], ...over });

    it('names who has not started, from the start of the working day until 10:30', () => {
      expect(run(at(WED, 9, 30)).coming()).toEqual([{ rule: 'seen', user: '101', at: 630 }]);
      expect(run(at(WED, 7, 59)).coming()).toEqual([]);
      expect(run(at(WED, 10, 30)).coming()).toEqual([]);
      expect(run(at('2026-12-25', 9, 30)).coming()).toEqual([]);
      expect(run(at(WED, 9, 30), { leaves: null }).coming()).toEqual([]);
    });

    it('leaves out who is skipped, already written to, or may not be written to', () => {
      expect(run(at(WED, 9, 30), { store: { skips: [{ user: '101', day: WED, rule: 'seen' }] } }).coming()).toEqual([]);
      expect(run(at(WED, 9, 30), { store: { skips: [{ user: '101', day: WED, rule: '' }] } }).coming()).toEqual([]);
      expect(run(at(WED, 9, 30), { store: { writes: [write()] } }).coming()).toEqual([]);
    });

    it('names a person once, with the message that goes first', () => {
      const rules = { seen: ON, behind: { ...ON, at: 610 } };
      const list = setup({ now: at(WED, 9, 30), rules, entries: behindBy(300) }).coming();
      expect(list.filter((one) => one.user === '101')).toEqual([{ rule: 'behind', user: '101', at: 610 }]);
    });
  });

  describe('a rule that did not run', () => {
    const seen = { seen: { on: true, mode: 'auto' } };
    const run = (now, over = {}) => setup({ now, rules: seen, entries: [], ...over }).missed();

    it('is one of the server that is over without a run and without a message', () => {
      expect(run(at(WED, 11, 15))).toEqual([]);
      expect(run(at(WED, 11, 16))).toEqual(['seen']);
      expect(run(at(WED, 13), { store: { jobs: [{ name: 'rule:seen', last_ok: at(WED, 10, 40), last_error: null }] } })).toEqual([]);
      expect(run(at(WED, 13), { store: { jobs: [{ name: 'rule:seen', last_ok: at(SUN, 10, 40), last_error: 'x' }] } })).toEqual(['seen']);
      expect(run(at(WED, 13), { store: { writes: [write({ rule: 'seen', at: at(WED, 10, 40) })] } })).toEqual([]);
      expect(run(at(WED, 13), { store: { trials: [{ rule: 'seen', day: THU }] } })).toEqual([]);
      expect(run(at(WED, 13), { rules: { seen: ON } })).toEqual([]);
      expect(run(at(WED, 13), { rules: { reminder: { on: true } }, store: { trials: [{ rule: 'reminder', day: SUN }] } })).toEqual(['reminder']);
    });

    it('is one of the page only when it had somebody to write to', () => {
      const auto = { behind: { on: true, mode: 'auto' } };
      expect(run(at(WED, 11, 46), { rules: auto, entries: behindBy(300) })).toEqual(['behind']);
      expect(run(at(WED, 11, 46), { rules: auto, entries: behindBy(60) })).toEqual([]);
      expect(run(at(WED, 11, 45), { rules: auto, entries: behindBy(300) })).toEqual([]);
      expect(setup({ now: at(WED, 11, 46), rules: auto, entries: behindBy(300) }).prepared()).toEqual([]);
    });
  });
});