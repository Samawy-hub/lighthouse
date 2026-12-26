import { describe, it, expect } from 'vitest';
import { withDefaults } from '../../rules/settings.js';
import { dayStart } from '../../rules/time.js';
import { booksModel } from '../books.js';

const HOUR = 3_600_000;
const at = (day, h) => dayStart(day) + h * HOUR;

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
  { key: 'filesExceptions', id: 'L4', name: 'Files Exceptions', kind: 'counts', waiting: ['waiting for fix', 'needs check'] },
  { key: 'covers', id: 'L5', name: 'Cover Design', kind: 'services', waiting: [] },
  { key: 'typesetting', id: 'L6', name: 'Typesetting', kind: 'services', waiting: [] },
  { key: 'leave', id: 'L7', name: 'Leave', kind: 'leave', waiting: [] },
];

const baseMembers = [
  { id: '101', name: 'Nour Adel', first: 'Nour', photo: null },
  { id: '102', name: 'Sara Amin', first: 'Sara', photo: null },
  { id: '103', name: 'Hani Farid', first: 'Hani', photo: null },
];

const baseSettings = () =>
  withDefaults({
    people: {
      '101': { show: true },
      '102': { show: true },
      '103': { show: false },
    },
  });

const makeBook = (overrides = {}) => ({
  id: 'b1',
  name: 'The Quiet Port',
  url: 'https://app.clickup.com/t/b1',
  listKey: 'digitization',
  listKind: 'books',
  status: 'in progress',
  statusType: 'custom',
  assignees: ['101'],
  due: null,
  priority: null,
  tags: [],
  action: null,
  projectId: null,
  bookTitle: null,
  updatedAt: at('2026-12-20', 10),
  ...overrides,
});

const makeService = (overrides = {}) => ({
  id: 's1',
  name: 'Cover – The Quiet Port',
  url: 'https://app.clickup.com/t/s1',
  listKey: 'covers',
  listKind: 'services',
  status: 'in progress',
  statusType: 'custom',
  assignees: ['101'],
  due: null,
  priority: null,
  tags: [],
  action: 'Working on it',
  projectId: null,
  bookTitle: null,
  updatedAt: at('2026-12-20', 10),
  ...overrides,
});

const makeProject = (overrides = {}) => ({
  id: 'p1',
  name: 'The Quiet Port — Author One',
  url: 'https://app.clickup.com/t/p1',
  listKey: 'projects',
  listKind: 'projects',
  status: 'in progress',
  statusType: 'custom',
  assignees: [],
  due: '2026-12-25',
  priority: null,
  tags: [],
  action: null,
  projectId: null,
  bookTitle: null,
  updatedAt: at('2026-12-20', 10),
  ...overrides,
});

const baseData = (overrides = {}) => ({
  members: baseMembers,
  running: {},
  entries: [],
  tasks: {
    digitization: [],
    audiobooks: [],
    projects: [],
    covers: [],
    typesetting: [],
  },
  leaves: [],
  since: {},
  lists: {
    digitization: {
      statuses: [
        { status: 'backlog', color: '#999', type: 'open' },
        { status: 'in progress', color: '#2266ee', type: 'custom' },
        { status: 'qc', color: '#aa44cc', type: 'done' },
        { status: 'help', color: '#dd4422', type: 'custom' },
        { status: 'hold', color: '#888', type: 'custom' },
        { status: 'complete', color: '#22aa44', type: 'closed' },
      ],
      at: at('2026-12-21', 9),
    },
  },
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

describe('booksModel', () => {
  it('returns all null parts when store never loaded', () => {
    const now = at('2026-12-21', 10);
    expect(booksModel(baseData({ store: null }), baseSettings(), now)).toEqual({
      stuck: null,
      stuckToday: null,
      projects: null,
      services: null,
      needUs: null,
      stuckGaps: null,
      isWithoutProjects: false,
    });
  });

  it('builds stuck list with exact item shape, deduplicates multi-assignee books, marks hidden assignees and unassigned books, and counts stuckToday', () => {
    // Today Monday 2026-12-21
    const now = at('2026-12-21', 10);
    const members = [
      { id: '101', name: 'Nour Adel', first: 'Nour', photo: null },
      { id: '102', name: 'Nour Badr', first: 'Nour', photo: null },
      { id: '103', name: 'Hani Farid', first: 'Hani', photo: null },
    ];
    const settings = withDefaults({
      people: {
        '101': { show: true },
        '102': { show: true },
        '103': { show: false },
      },
    });
    const bookShared = makeBook({
      id: 'b-shared',
      name: 'Harbor Notes',
      status: 'help', // limit 1: arrived Sun 12-20 -> stuck Mon 12-21 (today!)
      assignees: ['101', '102'],
    });
    const bookHiddenAssignee = makeBook({
      id: 'b-hidden-person',
      name: 'Desert Lantern',
      status: 'help', // arrived Thu 12-17 -> stuck Sun 12-20 (yesterday)
      assignees: ['103'],
    });
    const bookNobody = makeBook({
      id: 'b-nobody',
      name: 'Salt & Wind',
      status: 'in progress',
      due: '2026-12-21', // due today -> stuckToday!
      assignees: [],
    });

    const data = baseData({
      members,
      tasks: {
        digitization: [bookShared, bookHiddenAssignee, bookNobody],
        audiobooks: [],
        projects: [],
        covers: [],
        typesetting: [],
      },
      since: {
        'b-shared': at('2026-12-20', 12),
        'b-hidden-person': at('2026-12-17', 12),
        'b-nobody': at('2026-12-21', 8),
      },
    });

    const res = booksModel(data, settings, now);

    expect(res.stuckToday).toBe(2);
    // Order: stuckSince 12-21 first (b-nobody has due 12-21 before b-shared with due null), then 12-20 (b-hidden-person)
    expect(res.stuck.map((item) => item.task.id)).toEqual([
      'b-nobody',
      'b-shared',
      'b-hidden-person',
    ]);

    // Multi-assignee book appears once, naming both (full names because two Nours are shown)
    const sharedItem = res.stuck[1];
    expect(sharedItem).toEqual({
      task: bookShared,
      list: { key: 'digitization', name: 'Digitization', kind: 'books' },
      info: { why: 'step', stuckSince: '2026-12-21', days: 1, limit: 1 },
      people: [
        { id: '101', name: 'Nour Adel', shown: true },
        { id: '102', name: 'Nour Badr', shown: true },
      ],
      status: 'help',
      action: null,
      since: at('2026-12-20', 12),
      exact: true,
      nobody: false,
    });

    // Hidden person's book has shown: false and nobody: false
    const hiddenItem = res.stuck[2];
    expect(hiddenItem.people).toEqual([{ id: '103', name: 'Hani Farid', shown: false }]);
    expect(hiddenItem.nobody).toBe(false);

    // Unassigned book has people: [] and nobody: true
    const nobodyItem = res.stuck[0];
    expect(nobodyItem.people).toEqual([]);
    expect(nobodyItem.nobody).toBe(true);
  });

  it('excludes lists switched off in settings.hiddenLists from stuck, projects, and services', () => {
    const now = at('2026-12-21', 10);
    const settings = withDefaults({
      people: { '101': { show: true } },
      hiddenLists: ['audiobooks', 'typesetting'],
    });
    const data = baseData({
      tasks: {
        digitization: [],
        audiobooks: [
          makeBook({ id: 'a1', listKey: 'audiobooks', due: '2026-12-19', assignees: ['101'] }),
        ],
        projects: [],
        covers: [],
        typesetting: [
          makeService({
            id: 'ts1',
            listKey: 'typesetting',
            action: 'Ready for Client',
            assignees: ['101'],
          }),
        ],
      },
      store: {
        ...baseData().store,
        actions: [
          { task_id: 'ts1', list_key: 'typesetting', action: 'Ready for Client', first_seen: at('2026-12-17', 10), exact: 1 },
        ],
      },
    });

    const res = booksModel(data, settings, now);
    expect(res.stuck).toEqual([]);
    expect(res.stuckToday).toBe(0);
    expect(res.projects.map((p) => p.list.key)).toEqual(['digitization', 'projects', 'filesExceptions']);
    expect(res.services.send).toEqual([]);
    expect(res.needUs).toBe(0);
  });

  it('builds projects in config order for books, projects, and counts only, with open/byStatus/waiting', () => {
    const now = at('2026-12-21', 10);
    const data = baseData({
      tasks: {
        digitization: [
          makeBook({ id: 'b1', status: 'in progress' }),
          makeBook({ id: 'b2', status: 'in progress' }),
          makeBook({ id: 'b3', status: 'qc', statusType: 'done' }),
          makeBook({ id: 'b4', status: 'brand new step', statusType: 'custom' }),
          makeBook({ id: 'b5', status: 'hold' }),
          makeBook({ id: 'b6', status: 'backlog' }),
          makeBook({ id: 'b7', status: 'complete', statusType: 'closed' }),
        ],
        audiobooks: [],
        projects: [makeProject({ id: 'p1', status: 'in progress' })],
        covers: [],
        typesetting: [],
      },
      store: {
        ...baseData().store,
        counts: [
          { list_key: 'digitization', status: 'backlog', count: 5581, day: '2026-12-21' },
          { list_key: 'filesExceptions', status: 'waiting for fix', count: 42, day: '2026-12-20' },
          // audiobooks backlog and filesExceptions 'needs check' intentionally missing -> count null
        ],
      },
    });

    const res = booksModel(data, baseSettings(), now);
    expect(res.projects.map((p) => p.list.key)).toEqual([
      'digitization',
      'audiobooks',
      'projects',
      'filesExceptions',
    ]);

    // Digitization: leaves out hold, backlog (waiting), complete (finished); keeps qc and brand new step
    expect(res.projects[0]).toEqual({
      list: { key: 'digitization', name: 'Digitization', kind: 'books' },
      open: 4,
      byStatus: [
        { status: 'in progress', count: 2, color: '#2266ee' },
        { status: 'qc', count: 1, color: '#aa44cc' },
        { status: 'brand new step', count: 1, color: null },
      ],
      waiting: [{ status: 'backlog', count: 5581, day: '2026-12-21' }],
    });

    // Audiobooks: no count yet -> count null
    expect(res.projects[1]).toEqual({
      list: { key: 'audiobooks', name: 'Audiobooks', kind: 'books' },
      open: 0,
      byStatus: [],
      waiting: [{ status: 'backlog', count: null, day: null }],
    });

    // Files Exceptions (counts list): open/byStatus null, waiting populated with missing status as null
    expect(res.projects[3]).toEqual({
      list: { key: 'filesExceptions', name: 'Files Exceptions', kind: 'counts' },
      open: null,
      byStatus: null,
      waiting: [
        { status: 'waiting for fix', count: 42, day: '2026-12-20' },
        { status: 'needs check', count: null, day: null },
      ],
    });
  });

  it('groups services by stage, resolves project and due date via findProject, reads waiting times with exact flag, sorts longest wait first with unknown last, and computes needUs and counts', () => {
    const now = at('2026-12-21', 10);
    const projQuiet = makeProject({
      id: 'p1',
      name: 'The Quiet Port — Author One',
      due: '2026-12-21', // due today!
    });
    const projHarbor = makeProject({
      id: 'p2',
      name: 'Harbor Notes — Author Two',
      due: '2026-12-28',
    });

    const sSendExact = makeService({
      id: 's-send-1',
      name: 'Cover – The Quiet Port',
      listKey: 'covers',
      action: 'Ready for Client',
      assignees: ['101'],
    });
    const sSendApprox = makeService({
      id: 's-send-2',
      name: 'Typesetting – Harbor Notes',
      listKey: 'typesetting',
      action: 'Ready for Client',
      assignees: ['102'],
    });
    const sSendStaleAction = makeService({
      id: 's-send-3',
      name: 'Cover – Unmatched Book',
      listKey: 'covers',
      action: 'Ready for Client',
      assignees: ['101'],
    });
    const sReply = makeService({
      id: 's-reply',
      name: 'Cover – Desert Lantern',
      listKey: 'covers',
      action: 'Approved',
      assignees: ['102'],
    });
    const sWork = makeService({
      id: 's-work',
      name: 'Typesetting – River Atlas',
      listKey: 'typesetting',
      action: 'Working on it',
      assignees: ['101'],
    });
    const sClient = makeService({
      id: 's-client',
      name: 'Cover – Salt & Wind',
      listKey: 'covers',
      action: 'Awaiting Client',
      assignees: ['101'],
    });
    const sNone = makeService({
      id: 's-none',
      name: 'Cover – Mystery',
      listKey: 'covers',
      status: 'author review',
      statusType: 'done',
      action: null,
      assignees: ['101'],
    });
    const sBlocked = makeService({
      id: 's-blocked',
      listKey: 'covers',
      status: 'blocked',
      action: 'Working on it',
    });
    const sHold1 = makeService({
      id: 's-hold-1',
      listKey: 'covers',
      status: 'hold',
      action: 'Awaiting Client',
    });
    const sHold2 = makeService({
      id: 's-hold-2',
      listKey: 'typesetting',
      status: 'in progress',
      action: 'On Hold',
    });
    const sFinished = makeService({
      id: 's-fin',
      listKey: 'covers',
      status: 'delivered',
      action: 'Ready for Client',
    });

    const data = baseData({
      tasks: {
        digitization: [],
        audiobooks: [],
        projects: [projQuiet, projHarbor],
        covers: [sSendExact, sSendStaleAction, sReply, sClient, sNone, sBlocked, sHold1, sFinished],
        typesetting: [sSendApprox, sWork, sHold2],
      },
      store: {
        ...baseData().store,
        actions: [
          // sSendApprox has older first_seen (Dec 16) with exact: 0 ("at least")
          { task_id: 's-send-2', list_key: 'typesetting', action: 'Ready for Client', first_seen: at('2026-12-16', 10), exact: 0 },
          // sSendExact has newer first_seen (Dec 20) with exact: 1
          { task_id: 's-send-1', list_key: 'covers', action: 'Ready for Client', first_seen: at('2026-12-20', 10), exact: 1 },
          // sSendStaleAction's stored action differs from task.action -> unknown (since: null)
          { task_id: 's-send-3', list_key: 'covers', action: 'Working on it', first_seen: at('2026-12-15', 10), exact: 1 },
          { task_id: 's-reply', list_key: 'covers', action: 'Approved', first_seen: at('2026-12-20', 11), exact: 1 },
        ],
      },
    });

    const res = booksModel(data, baseSettings(), now);

    // send sorted: longest wait first (s-send-2 Dec 16), then s-send-1 Dec 20, then unknown (s-send-3 null) last
    expect(res.services.send.map((i) => i.task.id)).toEqual([
      's-send-2',
      's-send-1',
      's-send-3',
    ]);

    // Non-exact waiting time has exact: false
    expect(res.services.send[0]).toMatchObject({
      stage: 'send',
      kindName: 'Typesetting',
      project: projHarbor,
      since: at('2026-12-16', 10),
      exact: false,
      action: 'Ready for Client',
    });
    expect(res.services.send[0].task.due).toBe('2026-12-28');

    // Exact waiting time + matched project due date today
    expect(res.services.send[1]).toMatchObject({
      stage: 'send',
      kindName: 'Cover Design',
      project: projQuiet,
      since: at('2026-12-20', 10),
      exact: true,
    });
    expect(res.services.send[1].task.due).toBe('2026-12-21');
    expect(res.services.send[1].info).toEqual({
      why: 'due',
      stuckSince: '2026-12-21',
      days: 1,
      limit: 1,
    });

    // Mismatched stored action -> since: null, exact: false, no project -> due: null
    expect(res.services.send[2]).toMatchObject({
      since: null,
      exact: false,
      project: null,
    });
    expect(res.services.send[2].task.due).toBeNull();

    expect(res.services.reply).toHaveLength(1);
    expect(res.services.work).toHaveLength(1);
    expect(res.services.client).toHaveLength(1);
    expect(res.services.none).toHaveLength(1);
    expect(res.services.notStarted).toBe(1);
    expect(res.services.hold).toBe(2);
    expect(res.needUs).toBe(4); // 3 send + 1 reply
  });

  it('returns null for failed sources without blanking healthy ones', () => {
    const now = at('2026-12-21', 10);

    // Services failed to load while books loaded
    const servicesFailed = booksModel(
      baseData({
        tasks: {
          digitization: [makeBook({ id: 'b1' })],
          audiobooks: [],
          projects: [],
          covers: null,
          typesetting: [],
        },
      }),
      baseSettings(),
      now,
    );
    expect(servicesFailed.services).toBeNull();
    expect(servicesFailed.needUs).toBeNull();
    expect(servicesFailed.stuck).toBeNull();
    expect(servicesFailed.stuckToday).toBeNull();
    // Digitization project counts still work!
    expect(servicesFailed.projects[0].open).toBe(1);

    // Digitization failed while audiobooks and services loaded
    const booksFailed = booksModel(
      baseData({
        tasks: {
          digitization: null,
          audiobooks: [makeBook({ id: 'a1', listKey: 'audiobooks' })],
          projects: [],
          covers: [makeService({ id: 's1', action: 'Ready for Client' })],
          typesetting: [],
        },
      }),
      baseSettings(),
      now,
    );
    expect(booksFailed.projects[0].open).toBeNull();
    expect(booksFailed.projects[0].byStatus).toBeNull();
    expect(booksFailed.projects[1].open).toBe(1);
    expect(booksFailed.services.send).toHaveLength(1);
    expect(booksFailed.needUs).toBe(1);
    expect(booksFailed.stuck).toBeNull();
    expect(booksFailed.stuckToday).toBeNull();
  });

  it('judges books by due date only when data.since is null, and uses the latest store.actions row per service', () => {
    const now = at('2026-12-21', 10);
    const data = baseData({
      since: null,
      tasks: {
        digitization: [
          makeBook({ id: 'b-due', due: '2026-12-21', assignees: ['999'] }), // departed user not in members
          makeBook({ id: 'b-nodue', due: null, assignees: ['101'] }),
        ],
        audiobooks: [],
        projects: [],
        covers: [
          makeService({ id: 's1', action: 'Ready for Client', assignees: ['101'] }),
        ],
        typesetting: [],
      },
      store: {
        ...baseData().store,
        actions: [
          { task_id: 's1', list_key: 'covers', action: 'Working on it', first_seen: at('2026-12-10', 10), exact: 1 },
          { task_id: 's1', list_key: 'covers', action: 'Ready for Client', first_seen: at('2026-12-20', 10), exact: 1 },
        ],
      },
    });

    const res = booksModel(data, baseSettings(), now);
    expect(res.stuck.map((i) => i.task.id)).toEqual(['b-due', 's1']);
    expect(res.stuck[0]).toMatchObject({
      since: null,
      exact: false,
      people: [{ id: '999', name: null, shown: false }],
      nobody: false,
    });
    expect(res.services.send[0]).toMatchObject({
      since: at('2026-12-20', 10),
      exact: true,
    });
  });

  describe('stuckGaps: what the stuck list may lack', () => {
    const now = at('2026-12-21', 10);
    const withTasks = (tasks, more = {}) => baseData({ tasks: { ...baseData().tasks, ...tasks }, ...more });
    const model = (data) => booksModel(data, baseSettings(), now);

    it('names the books whose time in their step was never read, and keeps the known stuck ones', () => {
      const res = model(withTasks(
        { digitization: [makeBook({ id: 'b1', due: '2026-12-20' }), makeBook({ id: 'b2' }), makeBook({ id: 'b3' })] },
        { since: { b3: at('2026-12-20', 10) } },
      ));
      expect(res.stuck.map((item) => item.task.id)).toEqual(['b1']);
      expect(res.stuckGaps).toEqual({ times: 2, projects: false });
      expect(res.stuckToday).toBeNull();
    });

    it('a book for which the server answered that there is no time is judged by its due date alone', () => {
      const res = model(withTasks({ digitization: [makeBook({ id: 'b1' })] }, { since: { b1: null } }));
      expect(res).toMatchObject({ stuck: [], stuckToday: 0, stuckGaps: null });
    });

    it('a book whose time could change nothing is not missed', () => {
      const books = [makeBook({ id: 'b1', status: 'hold' }), makeBook({ id: 'b2', status: 'a step without a limit' })];
      expect(model(withTasks({ digitization: books })).stuckGaps).toBeNull();
    });

    it('names the projects while they are not loaded, but only where services take their due dates from them', () => {
      expect(model(withTasks({ projects: undefined })).stuckGaps).toEqual({ times: 0, projects: true });
      const data = withTasks({ projects: undefined });
      const settings = withDefaults({ hiddenLists: ['covers', 'typesetting'] });
      expect(booksModel(data, settings, now).stuckGaps).toBeNull();
    });

    it('is null while the stuck list itself is not known', () => {
      expect(model(withTasks({ digitization: undefined })).stuckGaps).toBeNull();
    });

    it('says that the projects are missing also while the books are, because the services are shown already', () => {
      expect(model(withTasks({ digitization: undefined, projects: undefined }))).toMatchObject({ stuckGaps: null, isWithoutProjects: true });
      expect(model(withTasks({ digitization: undefined })).isWithoutProjects).toBe(false);
    });
  });

  it('counts how long a service waits in working days, stuck or not', () => {
    const waiting = (day) => ({
      ...baseData().store,
      actions: [{ task_id: 's1', list_key: 'covers', action: 'Working on it', first_seen: at(day, 10), exact: 1 }],
    });
    const daysOf = (firstDay, today) => {
      const data = baseData({ tasks: { ...baseData().tasks, covers: [makeService()] }, store: waiting(firstDay) });
      const [item] = booksModel(data, baseSettings(), at(today, 10)).services.work;
      return [item.days, item.info !== null];
    };
    // From Thursday on: the weekend is no work, so the number never jumps back when the service gets stuck.
    expect(daysOf('2026-12-17', '2026-12-17')).toEqual([0, false]);
    expect(daysOf('2026-12-17', '2026-12-20')).toEqual([1, false]);
    const later = daysOf('2026-12-17', '2026-12-31');
    expect(later).toEqual([10, true]);

    const unknown = booksModel(baseData({ tasks: { ...baseData().tasks, covers: [makeService()] } }), baseSettings(), at('2026-12-21', 10));
    expect(unknown.services.work[0].days).toBeNull();
  });

  it('never mutates input data or settings', () => {
    const now = at('2026-12-21', 10);
    const data = deepFreeze(
      baseData({
        tasks: {
          digitization: [makeBook({ id: 'b1', due: '2026-12-20' })],
          audiobooks: [],
          projects: [makeProject()],
          covers: [makeService()],
          typesetting: [],
        },
        since: { b1: at('2026-12-10', 10) },
      }),
    );
    const settings = deepFreeze(baseSettings());

    expect(() => booksModel(data, settings, now)).not.toThrow();
  });
});
