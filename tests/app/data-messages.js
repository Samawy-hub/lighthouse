// Invented workspace fixtures for the message e2e tests. Never modifies tests/app/fake-api.js.

import { cairoMs, DEFAULT_NOW } from './fake-api.js';
import { makeTask } from './data-books.js';

export const CHAT_LINK = 'https://app.clickup.com/900/chat/r/chan-1';

const NAMES = {
  101: ['نور سالم', 'f'],
  102: ['نور حامد', 'f'],
  103: ['تيسا', 'f'],
  104: ['جافن', 'm'],
  105: ['سناء', 'f'],
  106: ['فيليكس', 'm'],
};

/** Everybody can be written to, except Mina Porter (107): no Arabic name and no form. */
export function withArabicNames(ws) {
  for (const [id, [nameAr, form]] of Object.entries(NAMES)) {
    ws.store.settings.people[id] = { ...ws.store.settings.people[id], nameAr, form };
  }
  ws.store.settings.leave = { ...ws.store.settings.leave, formUrl: 'https://forms.example.test/leave' };
}

/** Tessa Holt (103) logged nothing before today, so three people are behind: 101, 102 and 103. */
export function withThreeBehind(ws) {
  withArabicNames(ws);
  const today = cairoMs('2026-12-24');
  ws.entries = ws.entries.filter((entry) => String(entry.user?.id) !== '103' || Number(entry.start) >= today);
}

/** Three stuck books and nothing else stuck: one assignee, two assignees, and none. */
export function withStuckBooks(ws) {
  withArabicNames(ws);
  for (const key of Object.keys(ws.tasks)) {
    if (key !== 'leave') ws.tasks[key] = [];
  }
  ws.store.actions = [];
  const book = (id, name, assignees, since) => {
    ws.tasks.digitization.push(makeTask({ id, name, listId: 'lst_dig', status: 'in progress', assignees }));
    ws.since[id] = { current_status: { total_time: { since: String(cairoMs(since, '09:00')) } } };
  };
  book('tsk_msg_one', 'The Quiet Orchard', ['103'], '2026-12-15');
  book('tsk_msg_two', 'Paper Lighthouses', ['101', '103'], '2026-12-14');
  book('tsk_msg_none', 'Unclaimed Tides', [], '2026-12-13');
}

/**
 * Stands in for /api/message. `answers` gives the answer for a user ID: an object, or a function (attempt) → object.
 * An answer with `status` is an error reply. Everything else is sent. `calls` holds the bodies in order.
 */
export function messageServer(answers = {}) {
  const calls = [];
  const handler = async (route) => {
    const body = route.request().postDataJSON();
    calls.push(body);
    const given = answers[body.user];
    const attempt = calls.filter((call) => call.user === body.user).length;
    const answer = (typeof given === 'function' ? await given(attempt) : given) ?? { state: 'sent', link: CHAT_LINK };
    const { status = 200, ...rest } = answer;
    await route.fulfill({
      status,
      headers: { 'content-type': 'application/json; charset=utf-8' },
      body: JSON.stringify(status === 200 ? { at: DEFAULT_NOW, ...rest } : rest),
    });
  };
  return { calls, handler };
}
