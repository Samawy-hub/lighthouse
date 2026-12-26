import { toEntry } from '../../src/data/normalize.js';
import { withDefaults } from '../../src/rules/settings.js';
import { cairoDay } from '../../src/rules/time.js';

export const TEAM = Object.freeze([
  { id: '101', name: 'Nour Salem', first: 'Nour', photo: null },
  { id: '102', name: 'Nour Hamed', first: 'Nour', photo: null },
  { id: '103', name: 'Tessa Holt', first: 'Tessa', photo: null },
  { id: '104', name: 'Gavin Shaw', first: 'Gavin', photo: null },
  { id: '105', name: 'Sanaa Fikry', first: 'Sanaa', photo: null },
  { id: '106', name: 'Felix Grant', first: 'Felix', photo: null },
  { id: '107', name: 'Mina Porter', first: 'Mina', photo: null },
  { id: '108', name: 'Eliot Marsh', first: 'Eliot', photo: null },
]);

export const DEFAULT_NOW = Date.parse('2026-12-24T11:30:00Z'); // Thu 24 Dec 2026 13:30 Africa/Cairo

export const LONG_BOOK_TITLE =
  'Chronicle of the Southern Observatory and the Cartographers Who Mapped Every Coastal Village Between the Winter Solstice and the Spring Equinox Across Seven Generations of Careful Recordkeeping Vol 12';

const FIELDS = Object.freeze({
  action: 'fld_action',
  project: 'fld_project',
  bookTitle: 'fld_book_title',
  leaveStart: 'fld_leave_start',
  leaveEnd: 'fld_leave_end',
  homeDate: 'fld_home_date',
  leaveType: 'fld_leave_type',
  supervisor: 'fld_supervisor',
});

const ACTION_OPTIONS = [
  'Working on it',
  'Ready for Review',
  'Ready for Client',
  'Client Feedback Received',
  'Awaiting Client',
  'Revisions Required',
  'Applying Revisions',
  'Applying Client Feedback',
  'Approved',
  'On Hold',
  'Ready To Package',
].map((name, idx) => ({ id: `opt_act_${idx}`, name, orderindex: idx }));

const LEAVE_TYPE_OPTIONS = ['Sick', 'Without Cause', 'Family Affairs', 'Other'].map((name, idx) => ({
  id: `opt_lv_${idx}`,
  name,
  orderindex: idx,
}));

export function cairoMs(day, hhmm = '00:00') {
  return Date.parse(`${day}T${hhmm}:00+02:00`);
}

function actionField(name) {
  if (!name) return null;
  const opt = ACTION_OPTIONS.find((o) => o.name === name);
  return {
    id: FIELDS.action,
    name: 'Current Action',
    value: opt ? opt.id : null,
    type_config: { options: ACTION_OPTIONS },
  };
}

function projectField(projectId) {
  if (!projectId) return null;
  return {
    id: FIELDS.project,
    name: 'Project',
    value: [{ id: projectId }],
  };
}

function bookTitleField(title) {
  if (!title) return null;
  return {
    id: FIELDS.bookTitle,
    name: 'Book Title',
    value: title,
  };
}

function leaveFields({ type, from, to }) {
  const out = [];
  if (type) {
    const opt = LEAVE_TYPE_OPTIONS.find((o) => o.name === type);
    out.push({
      id: FIELDS.leaveType,
      name: 'Leave Type',
      value: opt ? opt.id : null,
      type_config: { options: LEAVE_TYPE_OPTIONS },
    });
  }
  if (from) {
    out.push({
      id: FIELDS.leaveStart,
      name: 'Start Date',
      value: String(cairoMs(from, '00:00')),
    });
  }
  if (to) {
    out.push({
      id: FIELDS.leaveEnd,
      name: 'End Date',
      value: String(cairoMs(to, '00:00')),
    });
  }
  return out;
}

function homeFields(day) {
  return day ? [{ id: FIELDS.homeDate, name: 'Home Date', value: String(cairoMs(day, '00:00')) }] : [];
}

function rawTask({
  id,
  name,
  listId,
  status,
  statusType = 'custom',
  assignees = [],
  due = null,
  priority = null,
  tags = [],
  action = null,
  projectId = null,
  bookTitle = null,
  updatedAt = DEFAULT_NOW - 10 * 60_000,
  extraFields = [],
}) {
  const custom_fields = [
    actionField(action),
    projectField(projectId),
    bookTitleField(bookTitle),
    ...extraFields,
  ].filter(Boolean);

  return {
    id,
    name,
    url: `https://app.clickup.com/t/${id}`,
    list: { id: listId },
    status: { status, type: statusType },
    assignees: assignees.map((uid) => ({ id: Number(uid) })),
    due_date: due ? String(cairoMs(due, '12:00')) : null,
    priority: priority ? { priority } : null,
    tags: tags.map((t) => ({ name: t })),
    custom_fields,
    date_updated: String(updatedAt),
    date_created: String(updatedAt - 86_400_000),
  };
}

function rawEntry({ id, user, start, end, task }) {
  const running = end == null;
  const duration = running ? -Math.floor(start / 1000) : end - start;
  return {
    id,
    user: { id: Number(user) },
    start: String(start),
    end: running ? null : String(end),
    duration: String(duration),
    task: task
      ? {
          id: task.id,
          name: task.name,
          status: { status: task.status },
        }
      : null,
    task_location: task ? { list_name: task.listName } : null,
  };
}

/** `task` is {id, name, status, listName}. */
export function startTimer(ws, user, start, task) {
  ws.timers[user] = rawEntry({ id: `run_${user}_${start}`, user, start, end: null, task });
}

/** The status of a task changes, or a task is added: ClickUp lists it among the changed ones from then on. */
export function changeTask(ws, key, task, at) {
  const changed = { ...task, list: { id: ws.store.config.lists.find((list) => list.key === key).id }, date_updated: String(at) };
  ws.tasks[key] = [...ws.tasks[key].filter(({ id }) => id !== task.id), changed];
  ws.changes = [...ws.changes.filter(({ id }) => id !== task.id), changed];
}

/** The running timer of `user` stops at `end`: it becomes one of the entries. */
export function stopTimer(ws, user, end) {
  const timer = ws.timers[user];
  ws.timers[user] = null;
  ws.entries.push({ ...timer, end: String(end), duration: String(end - Number(timer.start)) });
}

export function createDefaultStore(now = DEFAULT_NOW) {
  const people = Object.fromEntries(
    TEAM.map((member) => [
      member.id,
      { show: true, nameAr: '', form: '', annual: 30, sick: 10, home: 2 },
    ]),
  );

  return {
    now,
    settings: withDefaults({ people }),
    version: 1,
    config: {
      team: '9001',
      owner: '100',
      people: TEAM.map((member) => member.id),
      fields: { ...FIELDS },
      lists: [
        { key: 'digitization', id: 'lst_dig', name: 'Digitization Queue', kind: 'books', waiting: ['backlog'] },
        { key: 'audiobooks', id: 'lst_ab', name: 'Audiobooks Queue', kind: 'books', waiting: ['backlog'] },
        { key: 'cover', id: 'lst_cov', name: 'Cover Design', kind: 'services', waiting: [] },
        { key: 'typesetting', id: 'lst_ts', name: 'Typesetting', kind: 'services', waiting: [] },
        { key: 'editorial', id: 'lst_ed', name: 'Editorial', kind: 'services', waiting: [] },
        { key: 'proofreading', id: 'lst_pr', name: 'Proofreading', kind: 'services', waiting: [] },
        { key: 'projects', id: 'lst_proj', name: 'Projects', kind: 'projects', waiting: [] },
        { key: 'exceptions', id: 'lst_exc', name: 'Files Exceptions', kind: 'counts', waiting: ['waiting'] },
        { key: 'leave', id: 'lst_lv', name: 'Leave Requests', kind: 'leave', waiting: [] },
        { key: 'home', id: 'lst_hm', name: 'Work From Home', kind: 'home', waiting: [] },
      ],
    },
    actions: [
      { task_id: 'tsk_cov_1', list_key: 'cover', action: 'Ready for Client', first_seen: cairoMs('2026-12-22', '10:00'), exact: 1 },
      { task_id: 'tsk_cov_2', list_key: 'cover', action: 'Applying Client Feedback', first_seen: cairoMs('2026-12-24', '09:00'), exact: 1 },
      { task_id: 'tsk_ts_1', list_key: 'typesetting', action: 'Awaiting Client', first_seen: cairoMs('2026-12-13', '10:00'), exact: 0 },
      { task_id: 'tsk_ts_2', list_key: 'typesetting', action: 'Working on it', first_seen: cairoMs('2026-12-23', '10:00'), exact: 1 },
      { task_id: 'tsk_ed_1', list_key: 'editorial', action: 'Ready for Client', first_seen: cairoMs('2026-12-23', '11:00'), exact: 1 },
      { task_id: 'tsk_pr_1', list_key: 'proofreading', action: 'Client Feedback Received', first_seen: cairoMs('2026-12-23', '09:30'), exact: 1 },
    ],
    counts: [
      { list_key: 'digitization', status: 'backlog', count: 412, day: '2026-12-24' },
      { list_key: 'audiobooks', status: 'backlog', count: 95, day: '2026-12-24' },
      { list_key: 'exceptions', status: 'waiting', count: 1208, day: '2026-12-24' },
    ],
    jobs: [
      { name: 'actions:cover', last_ok: now - 20 * 60_000, last_error: null },
      { name: 'actions:typesetting', last_ok: now - 30 * 60_000, last_error: null },
      { name: 'actions:editorial', last_ok: now - 40 * 60_000, last_error: null },
      { name: 'actions:proofreading', last_ok: now - 50 * 60_000, last_error: null },
    ],
    dismissed: [],
    skips: [],
    trials: [],
    writes: [],
    loggedLeaveIds: [],
  };
}

export function createWorkspace(now = DEFAULT_NOW) {
  const store = createDefaultStore(now);

  const members = {
    team: {
      id: '9001',
      members: TEAM.map((m) => ({
        user: {
          id: Number(m.id),
          username: m.name,
          profilePicture: m.photo,
        },
      })),
    },
  };

  const lists = {
    digitization: {
      id: 'lst_dig',
      name: 'Digitization Queue',
      statuses: [
        { status: 'backlog', color: '#87909e', type: 'open' },
        { status: 'in progress', color: '#c9a800', type: 'custom' },
        { status: 'qc', color: '#0070e8', type: 'done' },
        { status: 'help', color: '#7c3aed', type: 'custom' },
        { status: 'hold', color: '#c4353b', type: 'custom' },
        { status: 'complete', color: '#00753f', type: 'closed' },
      ],
    },
    audiobooks: {
      id: 'lst_ab',
      name: 'Audiobooks Queue',
      statuses: [
        { status: 'backlog', color: '#87909e', type: 'open' },
        { status: 'in production', color: '#475569', type: 'custom' },
        { status: 'in progress', color: '#c9a800', type: 'custom' },
        { status: 'pending review', color: '#d32f2f', type: 'custom' },
        { status: 'qc', color: '#0070e8', type: 'done' },
        { status: 'complete', color: '#00753f', type: 'closed' },
      ],
    },
    cover: {
      id: 'lst_cov',
      name: 'Cover Design',
      statuses: [
        { status: 'blocked', color: '#87909e', type: 'open' },
        { status: 'sample', color: '#5f55ee', type: 'custom' },
        { status: 'in progress', color: '#c9a800', type: 'custom' },
        { status: 'qc', color: '#0070e8', type: 'done' },
        { status: 'author review', color: '#0a7a53', type: 'done' },
        { status: 'hold', color: '#c4353b', type: 'custom' },
        { status: 'final', color: '#00753f', type: 'closed' },
      ],
    },
    typesetting: {
      id: 'lst_ts',
      name: 'Typesetting',
      statuses: [
        { status: 'blocked', color: '#87909e', type: 'open' },
        { status: 'in progress', color: '#c9a800', type: 'custom' },
        { status: 'author review', color: '#0a7a53', type: 'done' },
        { status: 'hold', color: '#c4353b', type: 'custom' },
        { status: 'delivered', color: '#00753f', type: 'closed' },
      ],
    },
    editorial: {
      id: 'lst_ed',
      name: 'Editorial',
      statuses: [
        { status: 'in progress', color: '#c9a800', type: 'custom' },
        { status: 'author review', color: '#0a7a53', type: 'done' },
        { status: 'delivered', color: '#00753f', type: 'closed' },
      ],
    },
    proofreading: {
      id: 'lst_pr',
      name: 'Proofreading',
      statuses: [
        { status: 'in progress', color: '#c9a800', type: 'custom' },
        { status: 'author review', color: '#0a7a53', type: 'done' },
        { status: 'delivered', color: '#00753f', type: 'closed' },
      ],
    },
    projects: {
      id: 'lst_proj',
      name: 'Projects',
      statuses: [
        { status: 'paid', color: '#b45309', type: 'custom' },
        { status: 'in execution', color: '#5f55ee', type: 'custom' },
        { status: 'author review', color: '#0a7a53', type: 'done' },
        { status: 'complete', color: '#00753f', type: 'closed' },
      ],
    },
  };

  const tasks = {
    projects: [
      rawTask({ id: 'tsk_proj_1', name: 'The Cedar Press — Rami Nabil', listId: 'lst_proj', status: 'in execution', due: '2026-12-28' }),
      rawTask({ id: 'tsk_proj_2', name: 'Sand and Ink — Huda Kamal', listId: 'lst_proj', status: 'in execution', due: '2026-12-29' }),
      rawTask({ id: 'tsk_proj_3', name: 'Blue Ferry — Youssef Amin', listId: 'lst_proj', status: 'author review', due: '2026-12-30' }),
    ],
    digitization: [
      rawTask({
        id: 'tsk_dig_1',
        name: 'حكاية القمر الصغير',
        listId: 'lst_dig',
        status: 'help',
        assignees: ['101'],
        due: '2026-12-23',
        priority: 'high',
        tags: ['publisher upload'],
      }),
      rawTask({
        id: 'tsk_dig_2',
        name: 'دفتر الرياح البعيدة',
        listId: 'lst_dig',
        status: 'in progress',
        assignees: ['101'],
        due: '2026-12-27',
        priority: 'normal',
        tags: ['publisher upload'],
      }),
      rawTask({
        id: 'tsk_dig_3',
        name: LONG_BOOK_TITLE,
        listId: 'lst_dig',
        status: 'in progress',
        assignees: ['101'],
        due: '2026-12-28',
        priority: 'normal',
        tags: ['publisher upload'],
      }),
      rawTask({
        id: 'tsk_dig_4',
        name: 'أوراق الميناء القديم',
        listId: 'lst_dig',
        status: 'qc',
        assignees: ['102'],
        due: '2026-12-29',
        priority: 'normal',
        tags: ['publisher upload'],
      }),
      rawTask({
        id: 'tsk_dig_5',
        name: 'Harbor of Glass',
        listId: 'lst_dig',
        status: 'in progress',
        assignees: ['103'],
        due: '2026-12-30',
        priority: 'normal',
        tags: ['fixed layout'],
      }),
      rawTask({
        id: 'tsk_dig_6',
        name: 'The Salt Lantern',
        listId: 'lst_dig',
        status: 'in progress',
        assignees: ['103'],
        due: '2026-12-24',
        priority: 'urgent',
        tags: ['fixed layout'],
      }),
      rawTask({
        id: 'tsk_dig_7',
        name: 'Copper Bridges',
        listId: 'lst_dig',
        status: 'qc',
        statusType: 'done',
        assignees: ['104'],
        due: '2026-12-24',
        priority: 'high',
        tags: ['publisher upload'],
      }),
      rawTask({
        id: 'tsk_dig_8',
        name: 'The Orchard Ledger',
        listId: 'lst_dig',
        status: 'in progress',
        assignees: ['108'],
        due: '2026-12-28',
        priority: 'low',
        tags: ['publisher upload'],
      }),
    ],
    audiobooks: [
      rawTask({
        id: 'tsk_ab_1',
        name: 'Voices of the Valley',
        listId: 'lst_ab',
        status: 'in progress',
        assignees: ['106'],
        due: '2026-12-28',
        priority: 'normal',
        tags: ['publisher upload'],
      }),
      rawTask({
        id: 'tsk_ab_2',
        name: 'Winter Almanac',
        listId: 'lst_ab',
        status: 'in progress',
        assignees: ['106'],
        due: '2026-12-27',
        priority: 'high',
        tags: ['publisher upload'],
      }),
    ],
    cover: [
      rawTask({
        id: 'tsk_cov_1',
        name: 'Cover – The Cedar Press',
        listId: 'lst_cov',
        status: 'author review',
        statusType: 'done',
        assignees: ['105'],
        action: 'Ready for Client',
        projectId: 'tsk_proj_1',
        tags: ['paid service', 'cover'],
      }),
      rawTask({
        id: 'tsk_cov_2',
        name: 'Cover – Sand and Ink',
        listId: 'lst_cov',
        status: 'sample',
        assignees: ['105'],
        action: 'Applying Client Feedback',
        projectId: 'tsk_proj_2',
        tags: ['paid service', 'cover'],
      }),
      rawTask({
        id: 'tsk_cov_3',
        name: 'Cover – Quiet Harbor',
        listId: 'lst_cov',
        status: 'blocked',
        assignees: ['105'],
        action: 'Working on it',
      }),
    ],
    typesetting: [
      rawTask({
        id: 'tsk_ts_1',
        name: 'Typesetting – Blue Ferry',
        listId: 'lst_ts',
        status: 'author review',
        statusType: 'done',
        assignees: ['107'],
        action: 'Awaiting Client',
        projectId: 'tsk_proj_3',
        tags: ['paid service'],
      }),
      rawTask({
        id: 'tsk_ts_2',
        name: 'Typesetting – ليالي المطر',
        listId: 'lst_ts',
        status: 'in progress',
        assignees: ['107'],
        action: 'Working on it',
        tags: ['paid service'],
      }),
      rawTask({
        id: 'tsk_ts_3',
        name: 'Typesetting – Lantern Notes',
        listId: 'lst_ts',
        status: 'author review',
        statusType: 'done',
        assignees: ['107'],
        action: null,
      }),
      rawTask({
        id: 'tsk_ts_4',
        name: 'Typesetting – Paused Folio',
        listId: 'lst_ts',
        status: 'hold',
        assignees: ['107'],
        action: 'On Hold',
      }),
    ],
    editorial: [
      rawTask({
        id: 'tsk_ed_1',
        name: 'Editorial – Winter Almanac',
        listId: 'lst_ed',
        status: 'author review',
        statusType: 'done',
        assignees: ['105'],
        action: 'Ready for Client',
        tags: ['paid service'],
      }),
    ],
    proofreading: [
      rawTask({
        id: 'tsk_pr_1',
        name: 'Proofreading – Copper Bridges',
        listId: 'lst_pr',
        status: 'author review',
        statusType: 'done',
        assignees: ['107'],
        action: 'Client Feedback Received',
        tags: ['paid service'],
      }),
    ],
    leave: [
      rawTask({
        id: 'lv_approved_today',
        name: 'Eliot Marsh Leave',
        listId: 'lst_lv',
        status: 'approved',
        statusType: 'closed',
        assignees: ['108'],
        extraFields: leaveFields({ type: 'Family Affairs', from: '2026-12-23', to: '2026-12-24' }),
      }),
      rawTask({
        id: 'lv_approved_sick',
        name: 'Felix Grant Sick Leave',
        listId: 'lst_lv',
        status: 'approved',
        statusType: 'closed',
        assignees: ['106'],
        extraFields: leaveFields({ type: 'Sick', from: '2026-12-14', to: '2026-12-14' }),
      }),
      rawTask({
        id: 'lv_waiting_1',
        name: 'Tessa Holt Leave',
        listId: 'lst_lv',
        status: 'new request',
        statusType: 'open',
        assignees: ['103'],
        extraFields: leaveFields({ type: 'Without Cause', from: '2026-12-29', to: '2026-12-31' }),
      }),
      rawTask({
        id: 'lv_waiting_2',
        name: 'Sanaa Fikry Leave',
        listId: 'lst_lv',
        status: 'in review',
        statusType: 'custom',
        assignees: ['105'],
        extraFields: leaveFields({ type: 'Other', from: '2026-12-30', to: '2026-12-30' }),
      }),
      rawTask({
        id: 'lv_rejected_1',
        name: 'Gavin Shaw Leave',
        listId: 'lst_lv',
        status: 'rejected',
        statusType: 'closed',
        assignees: ['104'],
        extraFields: leaveFields({ type: 'Family Affairs', from: '2026-12-10', to: '2026-12-10' }),
      }),
      rawTask({
        id: 'lv_broken_no_person',
        name: 'Unassigned Leave Request',
        listId: 'lst_lv',
        status: 'new request',
        statusType: 'open',
        assignees: [],
        extraFields: leaveFields({ type: 'Other', from: '2026-12-28', to: '2026-12-28' }),
      }),
    ],
    home: [
      rawTask({
        id: 'hm_1',
        name: 'Mina Porter WFH',
        listId: 'lst_hm',
        status: 'approved',
        statusType: 'closed',
        assignees: ['107'],
        extraFields: homeFields('2026-12-21'),
      }),
    ],
  };

  const since = {
    tsk_dig_1: { current_status: { total_time: { since: String(cairoMs('2026-12-21', '10:00')) } } },
    tsk_dig_2: { current_status: { total_time: { since: String(cairoMs('2026-12-17', '10:00')) } } },
    tsk_dig_3: { current_status: { total_time: { since: String(cairoMs('2026-12-23', '09:00')) } } },
    tsk_dig_4: { current_status: { total_time: { since: String(cairoMs('2026-12-20', '10:00')) } } },
    tsk_dig_5: { current_status: { total_time: { since: String(cairoMs('2026-12-23', '10:00')) } } },
    tsk_dig_6: { current_status: { total_time: { since: String(cairoMs('2026-12-23', '09:00')) } } },
    tsk_dig_7: { current_status: { total_time: { since: String(cairoMs('2026-12-23', '14:00')) } } },
    tsk_ab_1: { current_status: { total_time: { since: String(cairoMs('2026-12-23', '09:00')) } } },
    tsk_ab_2: { current_status: { total_time: { since: String(cairoMs('2026-12-20', '09:00')) } } },
  };

  const timers = {
    '101': rawEntry({
      id: 'run_101',
      user: '101',
      start: cairoMs('2026-12-24', '12:49'),
      end: null,
      task: { id: 'tsk_dig_3', name: LONG_BOOK_TITLE, status: 'in progress', listName: 'Digitization Queue' },
    }),
    '102': null,
    '103': rawEntry({
      id: 'run_103',
      user: '103',
      start: cairoMs('2026-12-24', '10:35'),
      end: null,
      task: { id: 'tsk_dig_6', name: 'The Salt Lantern', status: 'in progress', listName: 'Digitization Queue' },
    }),
    '104': rawEntry({
      id: 'run_104',
      user: '104',
      start: cairoMs('2026-12-23', '17:05'),
      end: null,
      task: { id: 'tsk_dig_7', name: 'Copper Bridges', status: 'qc', listName: 'Digitization Queue' },
    }),
    '105': rawEntry({
      id: 'run_105',
      user: '105',
      start: cairoMs('2026-12-24', '10:30'),
      end: null,
      task: { id: 'tsk_cov_2', name: 'Cover – Sand and Ink', status: 'sample', listName: 'Cover Design' },
    }),
    '106': null,
    '107': null,
    '108': null,
  };

  const weekDaysEarlier = ['2026-12-20', '2026-12-21', '2026-12-22', '2026-12-23'];
  const olderHoursByUser = {
    '101': [4.5, 4.5, 4.5, 4.5],
    '102': [4.8, 4.9, 5.0, 4.8],
    '103': [6.1, 6.2, 6.0, 6.1],
    '104': [6.0, 6.0, 6.0, 4.0],
    '105': [6.2, 6.2, 6.2, 6.2],
    '106': [6.0, 6.0, 6.0, 6.0],
    '107': [6.2, 6.2, 6.2, 6.2],
    '108': [6.1, 6.1, 6.1, 0],
  };

  const entries = [];
  let seq = 1;
  for (const [uid, hrs] of Object.entries(olderHoursByUser)) {
    hrs.forEach((h, i) => {
      if (h <= 0) return;
      const day = weekDaysEarlier[i];
      const start = cairoMs(day, '09:00');
      const end = start + Math.round(h * 60) * 60_000;
      entries.push(
        rawEntry({
          id: `ent_old_${seq++}`,
          user: uid,
          start,
          end,
          task: { id: 'tsk_dig_2', name: 'دفتر الرياح البعيدة', status: 'in progress', listName: 'Digitization Queue' },
        }),
      );
    });
  }

  // Last week entries (Dec 13–17) so older reads also have last week data.
  const lastWeekDays = ['2026-12-13', '2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17'];
  for (const m of TEAM) {
    for (const day of lastWeekDays) {
      if (m.id === '106' && day === '2026-12-14') continue; // Felix sick leave
      const start = cairoMs(day, '09:00');
      entries.push(
        rawEntry({
          id: `ent_lw_${seq++}`,
          user: m.id,
          start,
          end: start + 360 * 60_000,
          task: { id: 'tsk_dig_5', name: 'Harbor of Glass', status: 'in progress', listName: 'Digitization Queue' },
        }),
      );
    }
  }

  // Today's completed entries (Thu 2026-12-24)
  const todayEntries = [
    rawEntry({
      id: 'ent_td_101_a',
      user: '101',
      start: cairoMs('2026-12-24', '09:30'),
      end: cairoMs('2026-12-24', '11:30'),
      task: { id: 'tsk_dig_1', name: 'حكاية القمر الصغير', status: 'help', listName: 'Digitization Queue' },
    }),
    rawEntry({
      id: 'ent_td_101_b',
      user: '101',
      start: cairoMs('2026-12-24', '11:40'),
      end: cairoMs('2026-12-24', '12:40'),
      task: { id: 'tsk_dig_2', name: 'دفتر الرياح البعيدة', status: 'in progress', listName: 'Digitization Queue' },
    }),
    rawEntry({
      id: 'ent_td_103_a',
      user: '103',
      start: cairoMs('2026-12-24', '09:10'),
      end: cairoMs('2026-12-24', '10:20'),
      task: { id: 'tsk_dig_5', name: 'Harbor of Glass', status: 'in progress', listName: 'Digitization Queue' },
    }),
    rawEntry({
      id: 'ent_td_105_a',
      user: '105',
      start: cairoMs('2026-12-24', '09:05'),
      end: cairoMs('2026-12-24', '10:15'),
      task: { id: 'tsk_cov_1', name: 'Cover – The Cedar Press', status: 'author review', listName: 'Cover Design' },
    }),
    rawEntry({
      id: 'ent_td_106_a',
      user: '106',
      start: cairoMs('2026-12-24', '08:55'),
      end: cairoMs('2026-12-24', '10:25'),
      task: { id: 'tsk_ab_1', name: 'Voices of the Valley', status: 'in progress', listName: 'Audiobooks Queue' },
    }),
    rawEntry({
      id: 'ent_td_106_b',
      user: '106',
      start: cairoMs('2026-12-24', '10:45'),
      end: cairoMs('2026-12-24', '13:05'),
      task: { id: 'tsk_ab_2', name: 'Winter Almanac', status: 'in progress', listName: 'Audiobooks Queue' },
    }),
    rawEntry({
      id: 'ent_td_107_a',
      user: '107',
      start: cairoMs('2026-12-24', '06:50'),
      end: cairoMs('2026-12-24', '08:10'),
      task: { id: 'tsk_ts_1', name: 'Typesetting – Blue Ferry', status: 'author review', listName: 'Typesetting' },
    }),
    rawEntry({
      id: 'ent_td_107_b',
      user: '107',
      start: cairoMs('2026-12-24', '09:00'),
      end: cairoMs('2026-12-24', '12:10'),
      task: { id: 'tsk_ts_2', name: 'Typesetting – ليالي المطر', status: 'in progress', listName: 'Typesetting' },
    }),
  ];

  entries.push(...todayEntries);

  return {
    now,
    health: { ok: true },
    store,
    members,
    lists,
    tasks,
    since,
    timers,
    entries,
    changes: [],
  };
}

export const DEFAULT_STORE = createDefaultStore();
export const DEFAULT_HEALTH = { ok: true };

const CODE_STATUS = {
  signed_out: 401,
  bad_request: 400,
  refused: 403,
  not_found: 404,
  conflict: 409,
  slow_down: 429,
  not_set_up: 500,
  key_refused: 502,
  clickup_down: 502,
};

function jsonResponse(route, status, body) {
  return route.fulfill({
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
    },
    body: JSON.stringify(body),
  });
}

function failSpec(spec) {
  if (typeof spec === 'string') {
    const status = CODE_STATUS[spec] || 502;
    return { status, body: { error: { code: spec } } };
  }
  if (spec && typeof spec === 'object') {
    const code = spec.code || 'clickup_down';
    const status = spec.status || CODE_STATUS[code] || 502;
    const error = { code };
    if (spec.retryAfter != null) error.retryAfter = spec.retryAfter;
    return { status, body: { error } };
  }
  return null;
}

function matchFail(failMap, url, ws) {
  if (!failMap || typeof failMap !== 'object') return null;
  const path = url.pathname;
  const full = `${path}${url.search}`;
  if (failMap[full]) return failMap[full];
  if (failMap[path]) return failMap[path];

  if (path.startsWith('/api/read/')) {
    const source = path.slice('/api/read/'.length);
    if (failMap[source]) return failMap[source];
    if (source === 'tasks' || source === 'list') {
      const key = url.searchParams.get('key');
      if (key && failMap[key]) return failMap[key];
      const listCfg = ws.store?.config?.lists?.find((l) => l.key === key);
      if (listCfg && failMap[listCfg.kind]) return failMap[listCfg.kind];
    }
    if (source === 'entries' && failMap.older) return failMap.older;
  }
  if (path === '/api/live' && failMap.live) return failMap.live;
  if (path === '/api/store' && failMap.store) return failMap.store;
  return null;
}

/** Entries that touch these days or the day before, as ClickUp gives them. */
function entriesBetween(ws, from, to, users) {
  const fromMs = from ? cairoMs(from, '00:00') - 86_400_000 : -Infinity;
  const toMs = to ? cairoMs(to, '23:59') + 60_000 : Infinity;
  return ws.entries.filter((e) => {
    if (users && !users.includes(String(e.user?.id ?? ''))) return false;
    const start = Number(e.start);
    const end = e.end != null ? Number(e.end) : ws.now;
    return end >= fromMs && start <= toMs;
  });
}

const LIVE_BOOT = '0123456789ab';

/**
 * GET /api/live from the same workspace, as server/src/live.js answers it: a part that did not change since `since` is
 * left out, and a part named in `fail` keeps what it had, next to the error. A test may change the workspace meanwhile.
 */
function createLive(ws, failMap) {
  let number = 0;
  const texts = {};
  const versions = {};
  const changes = new Map(); // task ID → {text, version}
  const kept = { timers: {}, timersAt: {}, today: null, changesAt: null, changesFrom: null };

  const note = (name, value) => {
    const text = JSON.stringify(value);
    if (text === texts[name]) return;
    number += 1;
    texts[name] = text;
    versions[name] = number;
  };

  function read(name, work) {
    const failure = failSpec(failMap?.[name]);
    if (failure) return failure.body.error;
    work();
    return null;
  }

  return (since, now) => {
    const day = cairoDay(now);
    const people = withDefaults(ws.store.settings).people;
    const users = Object.keys(people).filter((user) => people[user].show);
    const ofShown = (map) => Object.fromEntries(users.filter((user) => user in map).map((user) => [user, map[user]]));

    const errors = [
      read('timers', () => {
        for (const user of users) {
          const raw = ws.timers[user] ?? null;
          kept.timers[user] = raw && { ...toEntry(raw), end: null };
          kept.timersAt[user] = now;
        }
      }),
      read('today', () => {
        const entries = entriesBetween(ws, day, day, users).map(toEntry).filter((entry) => entry.end !== null);
        kept.today = { day, at: now, users, entries };
      }),
      read('changes', () => {
        for (const task of ws.changes) {
          const text = JSON.stringify(task);
          if (changes.get(task.id)?.text === text) continue;
          number += 1;
          changes.set(task.id, { text, version: number });
        }
        kept.changesFrom = Math.max(kept.changesFrom ?? now - 2 * 60_000, now - 10 * 60_000);
        kept.changesAt = now;
      }),
    ].filter(Boolean);
    const timers = ofShown(kept.timers);
    if (Object.keys(timers).length > 0 || users.length === 0) note('timers', timers);
    if (kept.today) note('today', [kept.today.day, kept.today.users, kept.today.entries]);

    const known = since?.startsWith(LIVE_BOOT) ? Number(since.split('.')[1]) : null;
    const isNew = (version) => version !== undefined && (known === null || version > known);
    const changed = [...changes.values()].filter(({ version }) => isNew(version)).map(({ text }) => JSON.parse(text));
    return {
      version: `${LIVE_BOOT}.${number}`,
      now,
      askAgainIn: 6000,
      day: kept.today?.day ?? null,
      users,
      timersAt: ofShown(kept.timersAt),
      todayAt: kept.today?.at ?? null,
      todayUsers: kept.today?.users ?? null,
      changesAt: kept.changesAt,
      changesFrom: kept.changesFrom,
      error: errors[0] ?? null,
      ...(isNew(versions.timers) ? { timers } : {}),
      ...(isNew(versions.today) ? { today: kept.today.entries } : {}),
      ...(kept.changesAt !== null && (known === null || changed.length > 0) ? { changes: changed } : {}),
    };
  };
}

/**
 * Intercepts every /api/** request on a Playwright page with a full invented workspace.
 * Fails the test if the page asks an address not known to the fake.
 *
 * `overrides` accepts:
 * - Route keys starting with '/api/' (object, {status, body}, or function(route, url))
 * - Optional keys: `now`, `fail` ({ [sourceOrPath]: code | {status, code, retryAfter} }). `timers`, `today` and `changes`
 *   fail inside the answer of /api/live, `live` is the route itself, and the code `offline` is a request that gets lost,
 *   `serverAhead` (ms the server's clock is ahead of the page's; both move together, and a test may change `serverAhead` of the workspace),
 *   `signedOut` (true: there is no session, as after POST /api/logout),
 *   `delay` (ms or async gate function(url)), `workspace` (function(ws) to mutate workspace).
 */
export async function installFakeApi(page, overrides = {}) {
  const unknownRequests = [];
  const now = overrides.now ?? DEFAULT_NOW;
  const ws = createWorkspace(now);
  ws.serverAhead = overrides.serverAhead ?? 0;
  if (typeof overrides.workspace === 'function') {
    overrides.workspace(ws);
  }
  if (overrides['/api/store'] && typeof overrides['/api/store'] === 'object' && !('status' in overrides['/api/store'])) {
    ws.store = overrides['/api/store'];
  }

  const routeOverrides = {};
  for (const [k, v] of Object.entries(overrides)) {
    if (k.startsWith('/api/')) routeOverrides[k] = v;
  }

  const failMap = overrides.fail || null;
  const delayOpt = overrides.delay || null;
  let signedOut = Boolean(overrides.signedOut);
  const live = createLive(ws, failMap);
  /** The server has the time of the page, which a test may move. */
  const serverNow = async (route) => {
    let now = ws.now;
    try {
      const target = page.evaluate ? page : route.request().frame(); // `page` may be a whole context
      now = await target.evaluate(() => Date.now());
    } catch {
      // The page is closing: nobody reads the answer.
    }
    return now + ws.serverAhead;
  };

  await page.route('**/api/**', async (route) => {
    const url = new URL(route.request().url());
    const key = url.pathname;

    if (typeof delayOpt === 'function') {
      await delayOpt(url, route.request());
    } else if (typeof delayOpt === 'number' && delayOpt > 0) {
      await new Promise((r) => setTimeout(r, delayOpt));
    }

    const spec = matchFail(failMap, url, ws);
    if (spec === 'offline') {
      await route.abort('internetdisconnected');
      return;
    }
    const failure = failSpec(spec);
    if (failure) {
      await jsonResponse(route, failure.status, failure.body);
      return;
    }

    if (key === '/api/store') ws.store.now = await serverNow(route);

    if (Object.prototype.hasOwnProperty.call(routeOverrides, key)) {
      const handler = routeOverrides[key];
      if (typeof handler === 'function') {
        await handler(route, url, ws);
        return;
      }
      if (handler && typeof handler === 'object' && 'status' in handler && 'body' in handler) {
        await jsonResponse(route, handler.status, handler.body);
        return;
      }
      await jsonResponse(route, 200, handler);
      return;
    }

    if (key === '/api/logout' && route.request().method() === 'POST') {
      signedOut = true;
      await jsonResponse(route, 200, { ok: true });
      return;
    }

    if (signedOut) {
      await jsonResponse(route, 401, { error: { code: 'signed_out' } });
      return;
    }

    if (key === '/api/health') {
      await jsonResponse(route, 200, ws.health);
      return;
    }

    if (key === '/api/store') {
      await jsonResponse(route, 200, ws.store);
      return;
    }

    if (key === '/api/read/members') {
      await jsonResponse(route, 200, ws.members);
      return;
    }

    if (key === '/api/live') {
      await jsonResponse(route, 200, live(url.searchParams.get('since'), await serverNow(route)));
      return;
    }

    if (key === '/api/read/entries') {
      const from = url.searchParams.get('from');
      const to = url.searchParams.get('to');
      const usersParam = url.searchParams.get('users');
      await jsonResponse(route, 200, { data: entriesBetween(ws, from, to, usersParam?.split(',')) });
      return;
    }

    if (key === '/api/read/list') {
      const listKey = url.searchParams.get('key');
      const meta = ws.lists[listKey];
      if (!meta) {
        await jsonResponse(route, 400, { error: { code: 'bad_request' } });
        return;
      }
      await jsonResponse(route, 200, meta);
      return;
    }

    if (key === '/api/read/tasks') {
      const listKey = url.searchParams.get('key');
      const pageNum = Number(url.searchParams.get('page') || 0);
      const statuses = url.searchParams.getAll('status').map((s) => s.toLowerCase());
      const all = ws.tasks[listKey];
      if (!all) {
        await jsonResponse(route, 400, { error: { code: 'bad_request' } });
        return;
      }
      if (pageNum > 0) {
        await jsonResponse(route, 200, { tasks: [], last_page: true });
        return;
      }
      const filtered = statuses.length
        ? all.filter((t) => statuses.includes(String(t.status?.status || '').toLowerCase()))
        : all;
      await jsonResponse(route, 200, { tasks: filtered, last_page: true });
      return;
    }

    if (key === '/api/read/changes') {
      const pageNum = Number(url.searchParams.get('page') || 0);
      await jsonResponse(route, 200, {
        tasks: pageNum === 0 ? ws.changes : [],
        last_page: true,
      });
      return;
    }

    if (key === '/api/read/since') {
      const idsParam = url.searchParams.get('ids') || '';
      const ids = idsParam.split(',').filter(Boolean);
      const body = {};
      for (const id of ids) {
        if (ws.since[id]) body[id] = ws.since[id];
      }
      await jsonResponse(route, 200, body);
      return;
    }

    unknownRequests.push(`${route.request().method()} ${url.pathname}${url.search}`);
    await jsonResponse(route, 500, {
      error: { code: 'unknown_fake_route', path: url.pathname },
    });
    throw new Error(`Fake API does not know ${route.request().method()} ${url.pathname}${url.search}`);
  });

  return {
    team: TEAM,
    store: ws.store,
    workspace: ws,
    unknownRequests,
  };
}
