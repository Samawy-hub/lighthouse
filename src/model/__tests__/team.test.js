import { describe, it, expect } from 'vitest';
import { withDefaults } from '../../rules/settings.js';
import { dayStart } from '../../rules/time.js';
import { teamModel } from '../team.js';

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
