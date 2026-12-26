// Invented workspace and server for the leave writes. Today is Thu 24 Dec 2026, 13:30. Never modifies fake-api.js.

import { cairoMs, DEFAULT_NOW } from './fake-api.js';
import { leaveTask, withRequests } from './data-leaves.js';
import { CHAT_LINK, withArabicNames } from './data-messages.js';

/** Tessa Holt (103) and Sanaa Fikry (105) wait for an answer. Nour Hamed (102) has not started. */
export function withLeave(ws) {
  withRequests(ws);
  withArabicNames(ws);
  ws.tasks.leave.push(leaveTask({ id: 'lv_monday', user: '106', type: 'Sick', from: '2026-12-14' })); // else that day is unexplained
}

/** Takes the hours of these days away: [['102', '2026-12-20'], …]. */
export function withoutHours(ws, days) {
  for (const [user, day] of days) {
    const from = cairoMs(day);
    ws.entries = ws.entries.filter(
      (entry) => String(entry.user.id) !== user || Number(entry.start) < from || Number(entry.start) >= from + 86_400_000,
    );
  }
}

/** Seven unexplained days of three people. */
export function withUnexplained(ws) {
  withLeave(ws);
  withoutHours(ws, [
    ['103', '2026-12-23'],
    ['102', '2026-12-22'],
    ['103', '2026-12-21'],
    ['102', '2026-12-20'],
    ['107', '2026-12-17'],
    ['103', '2026-12-16'],
    ['102', '2026-12-13'],
  ]);
}

/** One leave logged from Lighthouse and one that was filed, both Tessa's, and a logged one that is over. */
export function withLoggedLeave(ws) {
  withLeave(ws);
  ws.tasks.leave.push(
    leaveTask({ id: 'lv_here', user: '104', type: 'Sick', from: '2027-01-11' }),
    leaveTask({ id: 'lv_here_past', user: '104', from: '2026-12-15' }),
  );
  ws.store.loggedLeaveIds = ['lv_here', 'lv_here_past'];
}

const PATHS = ['/api/leave/answer', '/api/leave/log', '/api/day/dismiss', '/api/message'];

/**
 * Stands in for the writes, and changes the workspace as ClickUp would. `answers[path]` replaces a yes: an object or
 * a function (attempt) → object, where `status` makes it an error reply. `calls` holds {path, body} in order.
 */
export function leaveServer(answers = {}) {
  const calls = [];

  function change(ws, task) {
    task.list = { id: 'lst_lv' };
    task.date_updated = String(DEFAULT_NOW + calls.length);
    ws.changes = [...ws.changes.filter((one) => one.id !== task.id), task];
  }

  const APPLY = {
    '/api/leave/answer': ({ taskId, answer }, ws) => {
      const task = ws.tasks.leave.find((one) => one.id === taskId);
      task.status = { status: answer, type: 'closed' };
      change(ws, task);
      return { link: task.url };
    },
    '/api/leave/log': ({ user, type, from, to }, ws) => {
      const task = leaveTask({ id: `lv_new_${calls.length}`, user, type, from, to });
      ws.tasks.leave.push(task);
      ws.store.loggedLeaveIds = [...ws.store.loggedLeaveIds, task.id];
      change(ws, task);
      return { link: task.url, taskId: task.id };
    },
    '/api/message': () => ({ link: CHAT_LINK }),
  };

  const handler = async (route, url, ws) => {
    const path = url.pathname;
    const body = route.request().postDataJSON();
    calls.push({ path, body });
    const given = answers[path];
    const attempt = calls.filter((call) => call.path === path).length;
    // When the write began, by the server's clock, as server/src/writes.js answers it. ClickUp has it only at the end.
    const at = (await route.request().frame().evaluate(() => Date.now())) + (ws.serverAhead ?? 0);
    const answer = typeof given === 'function' ? await given(attempt) : given;
    const { status = 200, ...rest } = answer ?? {};
    let reply;
    if (path === '/api/day/dismiss') {
      if (status === 200) ws.store.dismissed = [...ws.store.dismissed, { user: body.user, day: body.day }];
      reply = status === 200 ? { ok: true } : rest;
    } else if (status !== 200) reply = rest;
    else if (rest.state && rest.state !== 'sent') reply = { at, ...rest };
    else reply = { state: 'sent', at, ...APPLY[path](body, ws), ...rest };
    await route.fulfill({
      status,
      headers: { 'content-type': 'application/json; charset=utf-8' },
      body: JSON.stringify(reply),
    });
  };

  return { calls, routes: Object.fromEntries(PATHS.map((path) => [path, handler])) };
}
