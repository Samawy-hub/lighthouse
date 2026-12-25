// Invented data for the Settings screen, on top of fake-api.js. Today is Thu 24 Dec 2026, 13:30.
import { withDefaults } from '../../src/rules/settings.js';

/** In the workspace, never chosen. */
export const NEWCOMER = { id: '109', name: 'Zain Lowell' };

/** Saved in the settings, no longer in the workspace. */
export const LEFT = '110';

export function withNewcomer(ws) {
  ws.members.team.members.push({ user: { id: Number(NEWCOMER.id), username: NEWCOMER.name, profilePicture: null } });
  ws.store.settings.people[LEFT] = { show: true, nameAr: '', form: '', annual: 30, sick: 10, home: 2 };
}

/** Everyone can get a rule's message but Tessa, who has no form. */
export function withArabicNames(ws) {
  for (const person of Object.values(ws.store.settings.people)) {
    person.nameAr = 'نور';
    person.form = 'f';
  }
  ws.store.settings.people['103'].form = '';
}

/** The last good run was `minutes` ago. */
export function withLastRun(minutes) {
  return (ws) => {
    ws.store.jobs = [
      { name: 'actions:cover', last_ok: ws.now - minutes * 60_000, last_error: null },
      { name: 'actions:typesetting', last_ok: ws.now - (minutes + 90) * 60_000, last_error: 'clickup_down' },
      { name: 'actions:editorial', last_ok: null, last_error: 'clickup_down' },
    ];
  };
}

/**
 * PUT /api/settings as the server answers it: the version is checked, the store changes, and the next read has it.
 * `saves` holds every body. Put a function in `next.answer` to answer one save in another way.
 */
export function settingsRoute() {
  const saves = [];
  const next = { answer: null };
  const reply = (route, status, body) =>
    route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

  async function handler(route, _url, ws) {
    const request = route.request();
    if (request.method() !== 'PUT') throw new Error(`Not a save: ${request.method()}`);
    const body = request.postDataJSON();
    saves.push(body);
    const { store } = ws;
    if (next.answer) {
      const answer = next.answer;
      next.answer = null;
      const [status, error] = await answer(ws, body);
      if (status !== 200) return reply(route, status, { error });
    }
    if (body.version !== store.version) {
      return reply(route, 409, { error: { code: 'conflict', settings: store.settings, version: store.version } });
    }
    store.settings = withDefaults(body.settings);
    store.version += 1;
    return reply(route, 200, { version: store.version });
  }

  return { saves, next, handler };
}
