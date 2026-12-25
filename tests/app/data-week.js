import { cairoMs, TEAM } from './fake-api.js';

export const FRIDAY_NOW = cairoMs('2026-12-25', '13:30'); // Fri 25 Dec 2026 13:30 Cairo (day off)
export const SUNDAY_NOW = cairoMs('2026-12-20', '13:30'); // Sun 20 Dec 2026 13:30 Cairo (start of week)

function makeRawEntry(id, user, day, startHHMM, durationMinutes) {
  const start = cairoMs(day, startHHMM);
  const end = start + durationMinutes * 60_000;
  return {
    id,
    user: { id: Number(user) },
    start: String(start),
    end: String(end),
    duration: String(durationMinutes * 60_000),
    task: {
      id: 'tsk_dig_5',
      name: 'Harbor of Glass',
      status: { status: 'in progress' },
    },
    task_location: { list_name: 'Digitization Queue' },
  };
}

function makeRunningEntry(id, user, day, startHHMM) {
  const start = cairoMs(day, startHHMM);
  return {
    id,
    user: { id: Number(user) },
    start: String(start),
    end: null,
    duration: String(-Math.floor(start / 1000)),
    task: {
      id: 'tsk_dig_5',
      name: 'Harbor of Glass',
      status: { status: 'in progress' },
    },
    task_location: { list_name: 'Digitization Queue' },
  };
}

/**
 * Customizes last week (Sun 2026-12-13 to Thu 2026-12-17) so rows cover:
 * - behind >= 60m (101 Nour Salem: 3h short; 102 Nour Hamed: 1h 30m short)
 * - slightly short < 60m (103 Tessa Holt: 30m short -> muted, behind=0)
 * - approved Sick leave (106 Felix Grant: Mon 2026-12-14 leave, 24h of 24h -> Complete)
 * - complete (104, 105, 107, 108: 30h of 30h -> Complete)
 */
export function withLastWeekShortfalls(ws) {
  const lwStart = cairoMs('2026-12-13', '00:00');
  const lwEnd = cairoMs('2026-12-19', '23:59') + 60_000;
  ws.entries = ws.entries.filter((e) => Number(e.start) < lwStart || Number(e.start) > lwEnd);

  const days = ['2026-12-13', '2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17'];
  const minutesByUser = {
    '101': [300, 300, 360, 300, 360], // 1620m = 27h (3h short, bad)
    '102': [360, 330, 360, 300, 360], // 1710m = 28h 30m (1h 30m short, bad)
    '103': [360, 360, 360, 330, 360], // 1770m = 29h 30m (30m short, mut)
    '104': [360, 360, 360, 360, 360], // 1800m = 30h (Complete)
    '105': [360, 360, 360, 360, 360], // 1800m = 30h (Complete)
    '106': [360, 0, 360, 360, 360],   // 1440m = 24h of 24h (Mon Sick leave, Complete)
    '107': [360, 360, 360, 360, 360], // 1800m = 30h (Complete)
    '108': [360, 360, 360, 360, 360], // 1800m = 30h (Complete)
  };

  let seq = 1;
  for (const [uid, mins] of Object.entries(minutesByUser)) {
    mins.forEach((m, i) => {
      if (m > 0) {
        ws.entries.push(makeRawEntry(`lw_var_${seq++}`, uid, days[i], '09:00', m));
      }
    });
  }
}

/**
 * Adds a Saturday work entry in last week for one shown person so Saturday column appears.
 */
export function withLastWeekSaturday(ws, userId = '104', minutes = 120) {
  ws.entries.push(makeRawEntry('lw_sat_1', userId, '2026-12-19', '10:00', minutes));
}

/**
 * Sets up Friday 2026-12-25 (a day off).
 * When `catchingUp` is false: nobody works Friday (all timers stopped on Thu).
 * When `catchingUp` is true: Nour Salem (101, working) and Nour Hamed (102, finished) work on Friday.
 */
export function withFridayDayOff(ws, { catchingUp = false } = {}) {
  for (const uid of Object.keys(ws.timers)) {
    ws.timers[uid] = null;
  }
  // Finish Thursday entries for everyone who had running timers on Thu
  ws.entries.push(makeRawEntry('thu_fin_101', '101', '2026-12-24', '12:49', 41));
  ws.entries.push(makeRawEntry('thu_fin_103', '103', '2026-12-24', '10:35', 175));
  ws.entries.push(makeRawEntry('thu_fin_104', '104', '2026-12-24', '09:00', 360));
  ws.entries.push(makeRawEntry('thu_fin_105', '105', '2026-12-24', '10:30', 180));

  if (catchingUp) {
    ws.entries.push(makeRawEntry('fri_101_a', '101', '2026-12-25', '10:00', 120));
    ws.timers['101'] = makeRunningEntry('fri_run_101', '101', '2026-12-25', '12:15');
    ws.entries.push(makeRawEntry('fri_102_a', '102', '2026-12-25', '09:15', 180));
  }
}

/**
 * Adds a listed holiday to settings and removes entries on that day.
 */
export function withHoliday(ws, day, name) {
  ws.store.settings.holidays = [...(ws.store.settings.holidays || []), { day, name }];
  const start = cairoMs(day, '00:00');
  const end = cairoMs(day, '23:59') + 60_000;
  ws.entries = ws.entries.filter((e) => Number(e.start) < start || Number(e.start) > end);
}

/**
 * Changes the weekly target hours in settings.
 */
export function withWeeklyTarget(ws, weeklyHours) {
  ws.store.settings.hours.weekly = weeklyHours;
}

/**
 * Leaves only the given user ID shown in settings.
 */
export function withOnlyShown(ws, keepId) {
  for (const m of TEAM) {
    ws.store.settings.people[m.id].show = m.id === keepId;
  }
}

/**
 * Sets up Sunday 2026-12-20 with Mon-Thu still in the future:
 * - removes entries after Sun 2026-12-20
 * - Tessa (103) has approved leave on Tue 2026-12-22
 * - Wed 2026-12-23 is a listed holiday ("Winter Break")
 */
export function withSundayStart(ws) {
  const monStart = cairoMs('2026-12-21', '00:00');
  ws.entries = ws.entries.filter((e) => Number(e.start) < monStart);
  for (const uid of Object.keys(ws.timers)) {
    ws.timers[uid] = null;
  }
  ws.timers['103'] = makeRunningEntry('sun_run_103', '103', '2026-12-20', '11:00');
  ws.store.settings.holidays = [
    ...(ws.store.settings.holidays || []),
    { day: '2026-12-23', name: 'Winter Break' },
  ];
  ws.tasks.leave.push({
    id: 'lv_sun_tue_103',
    name: 'Tessa Holt Tuesday Leave',
    url: 'https://app.clickup.com/t/lv_sun_tue_103',
    list: { id: 'lst_lv' },
    status: { status: 'approved', type: 'closed' },
    assignees: [{ id: 103 }],
    due_date: null,
    priority: null,
    tags: [],
    custom_fields: [
      {
        id: 'fld_leave_type',
        name: 'Leave Type',
        value: 'opt_lv_2',
        type_config: {
          options: [
            { id: 'opt_lv_0', name: 'Sick', orderindex: 0 },
            { id: 'opt_lv_1', name: 'Without Cause', orderindex: 1 },
            { id: 'opt_lv_2', name: 'Family Affairs', orderindex: 2 },
            { id: 'opt_lv_3', name: 'Other', orderindex: 3 },
          ],
        },
      },
      { id: 'fld_leave_start', name: 'Start Date', value: String(cairoMs('2026-12-22', '00:00')) },
      { id: 'fld_leave_end', name: 'End Date', value: String(cairoMs('2026-12-22', '00:00')) },
    ],
    date_updated: String(SUNDAY_NOW - 60_000),
    date_created: String(SUNDAY_NOW - 86_400_000),
  });
}
