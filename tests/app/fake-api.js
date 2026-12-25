import { withDefaults } from '../../src/rules/settings.js';

export const TEAM = Object.freeze([
  { id: '101', name: 'Clara Vance', first: 'Clara', photo: null },
  { id: '102', name: 'Owen Mercer', first: 'Owen', photo: null },
  { id: '103', name: 'Tessa Holt', first: 'Tessa', photo: null },
  { id: '104', name: 'Gavin Shaw', first: 'Gavin', photo: null },
  { id: '105', name: 'Nadia Brooks', first: 'Nadia', photo: null },
  { id: '106', name: 'Felix Grant', first: 'Felix', photo: null },
  { id: '107', name: 'Mina Porter', first: 'Mina', photo: null },
  { id: '108', name: 'Eliot Marsh', first: 'Eliot', photo: null },
]);

export const DEFAULT_NOW = Date.parse('2026-12-24T11:30:00Z'); // Thu 13:30 Africa/Cairo

export function createDefaultStore() {
  const people = Object.fromEntries(
    TEAM.map((member) => [
      member.id,
      { show: true, nameAr: '', form: '', annual: 30, sick: 10, home: 2 },
    ]),
  );

  return {
    now: DEFAULT_NOW,
    settings: withDefaults({ people }),
    version: 1,
    config: {
      team: '9001',
      owner: '100',
      people: TEAM.map((member) => member.id),
      fields: {
        action: 'fld_action',
        project: 'fld_project',
        bookTitle: 'fld_book_title',
        leaveStart: 'fld_leave_start',
        leaveEnd: 'fld_leave_end',
        leaveType: 'fld_leave_type',
        supervisor: 'fld_supervisor',
      },
      lists: [
        { key: 'digitization', id: 'lst_dig', name: 'Digitization Queue', kind: 'books', waiting: ['backlog'] },
        { key: 'audiobooks', id: 'lst_ab', name: 'Audiobooks Queue', kind: 'books', waiting: ['backlog'] },
        { key: 'cover', id: 'lst_cov', name: 'Cover Design', kind: 'services', waiting: [] },
        { key: 'typesetting', id: 'lst_ts', name: 'Typesetting', kind: 'services', waiting: [] },
        { key: 'projects', id: 'lst_proj', name: 'Projects', kind: 'projects', waiting: [] },
        { key: 'exceptions', id: 'lst_exc', name: 'Files Exceptions', kind: 'counts', waiting: ['waiting'] },
        { key: 'leave', id: 'lst_lv', name: 'Leave Requests', kind: 'leave', waiting: [] },
        { key: 'home', id: 'lst_hm', name: 'Work From Home', kind: 'home', waiting: [] },
      ],
    },
    actions: [],
    counts: [],
    jobs: [],
    dismissed: [],
    skips: [],
    trials: [],
    writes: [],
    loggedLeaveIds: [],
  };
}

export const DEFAULT_STORE = createDefaultStore();
export const DEFAULT_HEALTH = { ok: true };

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

/**
 * Intercepts every /api/** request on a Playwright page.
 * Fails the test if the page asks an address not known to the fake.
 */
export async function installFakeApi(page, overrides = {}) {
  const unknownRequests = [];
  const defaults = {
    '/api/health': DEFAULT_HEALTH,
    '/api/store': createDefaultStore(),
  };
  const routes = { ...defaults, ...overrides };

  await page.route('**/api/**', async (route) => {
    const url = new URL(route.request().url());
    const key = url.pathname;

    if (!Object.prototype.hasOwnProperty.call(routes, key)) {
      unknownRequests.push(`${route.request().method()} ${url.pathname}${url.search}`);
      await jsonResponse(route, 500, {
        error: { code: 'unknown_fake_route', path: url.pathname },
      });
      throw new Error(`Fake API does not know ${route.request().method()} ${url.pathname}${url.search}`);
    }

    const handler = routes[key];
    if (typeof handler === 'function') {
      await handler(route, url);
      return;
    }
    if (handler && typeof handler === 'object' && 'status' in handler && 'body' in handler) {
      await jsonResponse(route, handler.status, handler.body);
      return;
    }
    await jsonResponse(route, 200, handler);
  });

  return {
    team: TEAM,
    store: routes['/api/store'],
    unknownRequests,
  };
}
