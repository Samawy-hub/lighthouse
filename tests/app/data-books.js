import { cairoMs, DEFAULT_NOW } from './fake-api.js';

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

function makeActionField(name) {
  if (!name) return null;
  const opt = ACTION_OPTIONS.find((o) => o.name === name);
  if (opt) {
    return {
      id: 'fld_action',
      name: 'Current Action',
      value: opt.id,
      type_config: { options: ACTION_OPTIONS },
    };
  }
  const extraOpt = { id: `opt_act_custom_${name}`, name, orderindex: ACTION_OPTIONS.length };
  return {
    id: 'fld_action',
    name: 'Current Action',
    value: extraOpt.id,
    type_config: { options: [...ACTION_OPTIONS, extraOpt] },
  };
}

export function makeTask({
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
  updatedAt = DEFAULT_NOW - 10 * 60_000,
}) {
  const custom_fields = [];
  const actField = makeActionField(action);
  if (actField) custom_fields.push(actField);
  if (projectId) {
    custom_fields.push({
      id: 'fld_project',
      name: 'Project',
      value: [{ id: projectId }],
    });
  }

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

/**
 * Enriches the default workspace with:
 * - Sunday counts ("counted Sunday") and a missing count ("?")
 * - Hidden workspace member 109 (show: false) assigned to a stuck book
 * - Unassigned stuck book ("Nobody assigned")
 * - Multi-assignee stuck book (appears once, naming both)
 * - Arabic titles for letter-normalization search tests
 * - Extra services in `send` (>5 so "See all" shows) and an unknown action ("Printing") in `none`
 */
export function withRichBooks(ws) {
  // Add hidden member 109 (show: false)
  ws.members.team.members.push({
    user: { id: 109, username: 'Kareem Nader', profilePicture: null },
  });
  ws.store.settings.people['109'] = {
    show: false,
    nameAr: '',
    form: '',
    annual: 30,
    sick: 10,
    home: 2,
  };

  // Counts: Digitization backlog and Files Exceptions waiting counted Sunday 2026-12-20;
  // Audiobooks backlog intentionally missing so it shows "?"
  ws.store.counts = [
    { list_key: 'digitization', status: 'backlog', count: 5581, day: '2026-12-20' },
    { list_key: 'exceptions', status: 'waiting', count: 1208, day: '2026-12-20' },
  ];

  // Add rich stuck books to Digitization & Audiobooks
  ws.tasks.digitization.push(
    makeTask({
      id: 'tsk_dig_ar1',
      name: 'رسائل إلى صديق',
      listId: 'lst_dig',
      status: 'qc',
      statusType: 'done',
      assignees: ['102'],
      due: null,
      priority: 'normal',
      tags: ['publisher upload'],
    }),
    makeTask({
      id: 'tsk_dig_ar2',
      name: 'ظلال المدينة',
      listId: 'lst_dig',
      status: 'qc',
      statusType: 'done',
      assignees: ['103'],
      due: '2026-12-24',
      priority: 'urgent',
      tags: ['fixed layout'],
    }),
    makeTask({
      id: 'tsk_dig_ar3',
      name: 'ضوء آخر النهار',
      listId: 'lst_dig',
      status: 'help',
      assignees: ['101', '103'], // two assignees
      due: null,
      priority: 'high',
      tags: ['publisher upload'],
    }),
    makeTask({
      id: 'tsk_dig_hidden',
      name: 'Hidden Shelf Ledger',
      listId: 'lst_dig',
      status: 'help',
      assignees: ['109'], // hidden person
      due: null,
      priority: 'normal',
      tags: ['publisher upload'],
    }),
    makeTask({
      id: 'tsk_dig_nobody',
      name: 'Unclaimed Harbor Notes',
      listId: 'lst_dig',
      status: 'help',
      assignees: [], // nobody assigned
      due: null,
      priority: 'low',
      tags: ['fixed layout'],
    }),
  );

  ws.tasks.audiobooks.push(
    makeTask({
      id: 'tsk_ab_pr',
      name: 'Northern Ferry Audio',
      listId: 'lst_ab',
      status: 'pending review',
      assignees: ['106'],
      due: null,
      priority: 'high',
      tags: ['publisher upload'],
    }),
    makeTask({
      id: 'tsk_ab_qc',
      name: 'Salt Marsh Chronicles',
      listId: 'lst_ab',
      status: 'qc',
      statusType: 'done',
      assignees: ['106'],
      due: null,
      priority: 'normal',
      tags: ['publisher upload'],
    }),
  );

  ws.since.tsk_dig_ar1 = { current_status: { total_time: { since: String(cairoMs('2026-12-20', '09:00')) } } };
  ws.since.tsk_dig_ar2 = { current_status: { total_time: { since: String(cairoMs('2026-12-23', '09:00')) } } };
  ws.since.tsk_dig_ar3 = { current_status: { total_time: { since: String(cairoMs('2026-12-22', '09:00')) } } };
  ws.since.tsk_dig_hidden = { current_status: { total_time: { since: String(cairoMs('2026-12-22', '10:00')) } } };
  ws.since.tsk_dig_nobody = { current_status: { total_time: { since: String(cairoMs('2026-12-21', '10:00')) } } };
  ws.since.tsk_ab_pr = { current_status: { total_time: { since: String(cairoMs('2026-12-20', '10:00')) } } };
  ws.since.tsk_ab_qc = { current_status: { total_time: { since: String(cairoMs('2026-12-20', '11:00')) } } };

  // Add extra services in `send` so total `send` > 5 (triggers "See all")
  for (let i = 1; i <= 5; i += 1) {
    const id = `tsk_cov_extra_${i}`;
    ws.tasks.cover.push(
      makeTask({
        id,
        name: `Cover – Coastal Folio ${i}`,
        listId: 'lst_cov',
        status: 'author review',
        statusType: 'done',
        assignees: ['105'],
        action: 'Ready for Client',
        tags: ['paid service', 'cover'],
      }),
    );
    ws.store.actions.push({
      task_id: id,
      list_key: 'cover',
      action: 'Ready for Client',
      first_seen: cairoMs('2026-12-23', '10:00'),
      exact: 1,
    });
  }

  // Add a service with an unknown action ("Printing") -> lands under No Current Action and keeps its name
  ws.tasks.typesetting.push(
    makeTask({
      id: 'tsk_ts_unknown_act',
      name: 'Typesetting – Amber Almanac',
      listId: 'lst_ts',
      status: 'author review',
      statusType: 'done',
      assignees: ['107'],
      action: 'Printing',
    }),
  );
}

/**
 * Populates 300 stuck books and 300 open services for performance & smooth-scroll checks.
 */
export function with300BooksAndServices(ws) {
  ws.tasks.digitization = [];
  ws.tasks.audiobooks = [];
  ws.tasks.cover = [];
  ws.tasks.typesetting = [];
  ws.tasks.editorial = [];
  ws.tasks.proofreading = [];
  ws.store.actions = [];
  ws.since = {};

  const users = ['101', '102', '103', '104', '105', '106', '107', '108'];

  // 300 stuck books in Digitization & Audiobooks
  for (let i = 1; i <= 300; i += 1) {
    const isDig = i % 2 === 1;
    const id = `tsk_perf_b_${i}`;
    const num = String(i).padStart(3, '0');
    const assignee = i % 15 === 0 ? [] : [users[i % users.length]];
    const status = isDig ? (i % 3 === 0 ? 'help' : i % 3 === 1 ? 'in progress' : 'qc') : 'in progress';
    const task = makeTask({
      id,
      name: `Harbor Ledger Vol ${num}`,
      listId: isDig ? 'lst_dig' : 'lst_ab',
      status,
      statusType: status === 'qc' ? 'done' : 'custom',
      assignees: assignee,
      due: i <= 5 ? '2026-12-24' : null,
      priority: i % 4 === 0 ? 'high' : 'normal',
      tags: [i % 5 === 0 ? 'fixed layout' : 'publisher upload'],
    });
    if (isDig) ws.tasks.digitization.push(task);
    else ws.tasks.audiobooks.push(task);

    ws.since[id] = {
      current_status: {
        total_time: {
          since: String(cairoMs(i <= 5 ? '2026-12-23' : '2026-12-15', '09:00')),
        },
      },
    };
  }

  // 300 open services across send (150) and reply (150) — all in "need us" (no stuck due/step so stuck count stays clean or known)
  const svcLists = [
    ['cover', 'lst_cov', 'Cover'],
    ['typesetting', 'lst_ts', 'Typesetting'],
    ['editorial', 'lst_ed', 'Editorial'],
    ['proofreading', 'lst_pr', 'Proofreading'],
  ];

  for (let i = 1; i <= 300; i += 1) {
    const [key, listId, prefix] = svcLists[i % svcLists.length];
    const id = `tsk_perf_s_${i}`;
    const num = String(i).padStart(3, '0');
    const action = i <= 150 ? 'Ready for Client' : 'Client Feedback Received';
    const task = makeTask({
      id,
      name: `${prefix} – Folio Note ${num}`,
      listId,
      status: 'author review',
      statusType: 'done',
      assignees: [users[i % users.length]],
      action,
      tags: ['paid service'],
    });
    ws.tasks[key].push(task);
    // first_seen today so they are open services needing us without inflating the 300 stuck books
    ws.store.actions.push({
      task_id: id,
      list_key: key,
      action,
      first_seen: cairoMs('2026-12-24', '09:00'),
      exact: 1,
    });
  }
}

/**
 * Sets all recording jobs (store.jobs) to > 3 hours old (4 hours ago).
 */
export function withStaleRecording(ws) {
  const fourHoursAgo = ws.now - 4 * 3_600_000;
  ws.store.jobs = [
    { name: 'actions:cover', last_ok: fourHoursAgo, last_error: 'clickup_down' },
    { name: 'actions:typesetting', last_ok: fourHoursAgo - 10 * 60_000, last_error: 'clickup_down' },
    { name: 'actions:editorial', last_ok: fourHoursAgo - 20 * 60_000, last_error: 'clickup_down' },
    { name: 'actions:proofreading', last_ok: fourHoursAgo - 30 * 60_000, last_error: 'clickup_down' },
  ];
}

/**
 * Sets a service with non-exact waiting time starting 3 Jan 2027 ("since at least 3 Jan").
 */
export function withNonExactJan3(ws) {
  ws.store.actions = ws.store.actions.map((row) =>
    row.task_id === 'tsk_ts_1'
      ? { ...row, first_seen: cairoMs('2027-01-03', '10:00'), exact: 0 }
      : row,
  );
}

/**
 * Clears stuck books and needing-us services for the quiet / empty state checks.
 */
export function withQuietBooks(ws) {
  ws.tasks.digitization = [];
  ws.tasks.audiobooks = [];
  ws.tasks.cover = [];
  ws.tasks.typesetting = [];
  ws.tasks.editorial = [];
  ws.tasks.proofreading = [];
  ws.store.actions = [];
}
