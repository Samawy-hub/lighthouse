// Invented leave for the Leaves screen, on top of fake-api.js. Today is Thu 24 Dec 2026.
import { cairoMs } from './fake-api.js';

const TYPES = ['Sick', 'Without Cause', 'Family Affairs', 'Other'].map((name, idx) => ({
  id: `opt_lv_${idx}`,
  name,
  orderindex: idx,
}));

export function leaveTask({ id, user = null, type = 'Family Affairs', from = null, to = from, status = 'approved', asked = '2026-12-10' }) {
  const date = (fieldId, day) => ({ id: fieldId, value: day ? String(cairoMs(day)) : null });
  return {
    id,
    name: `Request ${id}`,
    url: `https://app.clickup.com/t/${id}`,
    status: { status, type: status === 'new request' ? 'open' : 'closed' },
    assignees: user ? [{ id: Number(user) }] : [],
    custom_fields: [
      { id: 'fld_leave_type', value: TYPES.find((t) => t.name === type)?.id ?? null, type_config: { options: TYPES } },
      date('fld_leave_start', from),
      date('fld_leave_end', to),
    ],
    date_created: String(cairoMs(asked, '10:00')),
    date_updated: String(cairoMs(asked, '10:00')),
  };
}

const APPROVED = [
  leaveTask({ id: 'lv_past', user: '105', from: '2026-12-15' }),
  leaveTask({ id: 'lv_today', user: '108', from: '2026-12-23', to: '2026-12-24' }),
  leaveTask({ id: 'lv_next', user: '106', type: 'Other', from: '2026-12-27', to: '2026-12-28' }),
  leaveTask({ id: 'lv_same', user: '104', from: '2026-12-28', to: '2026-12-31' }),
  leaveTask({ id: 'lv_january', user: '101', type: 'Sick', from: '2027-01-04', to: '2027-01-06' }),
];

const WAITING = [
  leaveTask({ id: 'lv_ask_1', user: '103', type: 'Without Cause', from: '2026-12-29', to: '2026-12-31', status: 'new request', asked: '2026-12-23' }),
  leaveTask({ id: 'lv_ask_2', user: '105', type: 'Other', from: '2026-12-30', status: 'new request', asked: '2026-12-24' }),
];

const BROKEN = [
  leaveTask({ id: 'lv_no_person', from: '2026-12-28', status: 'new request' }),
  leaveTask({ id: 'lv_no_dates', user: '102', status: 'new request' }),
  leaveTask({ id: 'lv_backwards', user: '107', from: '2026-12-30', to: '2026-12-28', status: 'new request' }),
];

function base(ws) {
  const { settings } = ws.store;
  for (const person of Object.values(settings.people)) person.annual = 10;
  settings.people['103'].annual = 16;
  settings.people['108'].annual = 13;
  settings.holidays = [{ day: '2027-01-07', name: 'Winter Holiday' }];
  // Copies, so a test that edits its workspace never changes the next one.
  ws.tasks.leave = structuredClone(APPROVED);
  ws.tasks.home = [
    leaveTask({ id: 'hm_past', user: '107', from: '2026-12-21' }),
    leaveTask({ id: 'hm_next', user: '106', from: '2026-12-30' }),
  ];
}

/** Two requests wait. */
export function withRequests(ws) {
  base(ws);
  ws.tasks.leave.push(...structuredClone(WAITING));
}

/** Nothing waits. */
export function withoutRequests(ws) {
  base(ws);
}

/** Sick days come out of the one number. Nour Salem: 23 days and 7 sick of 40. Nour Hamed: the same, with 2 days still to come. */
export function withSickDays(ws) {
  base(ws);
  const { people } = ws.store.settings;
  people['101'].annual = 40;
  people['102'].annual = 40;
  ws.tasks.leave.push(
    leaveTask({ id: 'lv_spring_1', user: '101', from: '2026-03-01', to: '2026-03-31' }), // 23 working days
    leaveTask({ id: 'lv_sick_1', user: '101', type: 'Sick', from: '2026-05-03', to: '2026-05-11' }), // 7
    leaveTask({ id: 'lv_spring_2', user: '102', from: '2026-03-01', to: '2026-03-29' }), // 21
    leaveTask({ id: 'lv_sick_2', user: '102', type: 'Sick', from: '2026-05-03', to: '2026-05-11' }), // 7
    leaveTask({ id: 'lv_booked_2', user: '102', from: '2026-12-28', to: '2026-12-29' }), // 2
    leaveTask({ id: 'lv_ask_sick', user: '103', type: 'Sick', from: '2026-12-29', to: '2026-12-31', status: 'new request' }),
  );
}

/** Two good requests and three that miss something. */
export function withBroken(ws) {
  withRequests(ws);
  ws.tasks.leave.push(...structuredClone(BROKEN));
}

/** Someone asks for a day the lead already logged. */
export function withLogged(ws) {
  base(ws);
  ws.tasks.leave.push(
    leaveTask({ id: 'lv_logged', user: '102', from: '2026-12-23' }),
    leaveTask({ id: 'lv_filed_late', user: '102', from: '2026-12-23', status: 'new request', asked: '2026-12-24' }),
  );
  ws.store.loggedLeaveIds = ['lv_logged'];
}
