import { test, expect } from '@playwright/test';
import { cairoMs, changeTask, DEFAULT_NOW, installFakeApi, startTimer, stopTimer } from './fake-api.js';
import { leaveTask, withRequests } from './data-leaves.js';

const HOUR = 3_600_000;
const NEXT_LOOK = 6500; // the page asks every 6 seconds

const pill = (page, name) => page.locator('.cd', { hasText: name }).locator('.pl');
const card = (page, name) => page.locator('.cd', { hasText: name });

/** Opens the page and keeps what it asks for. While `held.isOn` the live route does not answer. */
async function open(page, { path = '/', ahead = 0, ...overrides } = {}) {
  const held = { isOn: false, waiting: [] };
  const fail = {};
  await page.clock.install({ time: DEFAULT_NOW + ahead });
  const { workspace } = await installFakeApi(page, {
    fail,
    serverAhead: -ahead,
    delay: (url) => (held.isOn && url.pathname === '/api/live' ? new Promise((resolve) => held.waiting.push(resolve)) : null),
    ...overrides,
  });
  const asked = [];
  page.on('request', (request) => {
    const url = new URL(request.url());
    if (url.pathname.startsWith('/api/')) asked.push(url);
  });
  await page.goto(path);
  const release = () => {
    held.isOn = false;
    held.waiting.splice(0).forEach((resolve) => resolve());
  };
  return { workspace, fail, held, release, asked, live: () => asked.filter(({ pathname }) => pathname === '/api/live').length };
}

async function show(page, isShown) {
  await page.evaluate((state) => {
    Object.defineProperty(document, 'visibilityState', { value: state, configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
  }, isShown ? 'visible' : 'hidden');
}

test.describe('What a member does in ClickUp shows by itself', () => {
  test('a timer that starts, one that stops and one that goes to another book', async ({ page }) => {
    const { workspace, asked } = await open(page);
    await expect(pill(page, 'Tessa Holt')).toHaveText('Working');
    await expect(pill(page, 'Nour Hamed')).not.toHaveText('Working');
    await page.waitForLoadState('networkidle');
    asked.length = 0;

    startTimer(workspace, '102', DEFAULT_NOW, { id: 'tsk_dig_5', name: 'Harbor of Glass', status: 'in progress', listName: 'Digitization Queue' });
    stopTimer(workspace, '103', DEFAULT_NOW);
    stopTimer(workspace, '105', DEFAULT_NOW);
    startTimer(workspace, '105', DEFAULT_NOW, { id: 'tsk_dig_6', name: 'The Salt Lantern', status: 'in progress', listName: 'Digitization Queue' });
    await page.clock.fastForward(NEXT_LOOK);

    await expect(pill(page, 'Nour Hamed')).toHaveText('Working');
    await expect(card(page, 'Nour Hamed').locator('.bk')).toContainText('Harbor of Glass');
    await expect(pill(page, 'Tessa Holt')).toHaveText('Stopped 13:30');
    await expect(pill(page, 'Sanaa Fikry')).toHaveText('Working');
    await expect(card(page, 'Sanaa Fikry').locator('.bk')).toContainText('The Salt Lantern');
    const others = asked.map(({ pathname }) => pathname).filter((path) => ['/api/read/timer', '/api/read/entries', '/api/read/changes'].includes(path));
    expect(others).toEqual([]); // the live route alone brought it
  });

  test('the old reads of the timers and of today are gone', async ({ page }) => {
    const { asked } = await open(page);
    await expect(page.locator('.cd')).toHaveCount(8);
    await page.waitForLoadState('networkidle');
    for (let i = 0; i < 12; i += 1) {
      await page.clock.runFor(10_000);
      await page.waitForTimeout(50);
    }
    expect(asked.filter(({ pathname }) => pathname === '/api/read/timer')).toEqual([]);
    const ranges = asked.filter(({ pathname }) => pathname === '/api/read/entries').map(({ searchParams }) => searchParams.get('to'));
    expect(ranges).toEqual(['2026-12-23']);
    expect(asked.filter(({ pathname }) => pathname === '/api/read/changes')).toEqual([]);
  });

  test('a book whose status changes is no longer stuck', async ({ page }) => {
    const { workspace } = await open(page, { path: '/?list=stuck' });
    const title = 'دفتر الرياح البعيدة';
    const row = page.locator('#sl .rw', { hasText: title });
    await expect(row).toHaveCount(1);
    await page.waitForLoadState('networkidle');

    const book = workspace.tasks.digitization.find(({ id }) => id === 'tsk_dig_2');
    changeTask(workspace, 'digitization', { ...book, status: { status: 'qc', type: 'custom' } }, DEFAULT_NOW);
    workspace.since.tsk_dig_2 = { current_status: { total_time: { since: String(DEFAULT_NOW) } } };
    await page.clock.fastForward(NEXT_LOOK);
    await expect(row).toHaveCount(0);
  });

  test('a leave request arrives', async ({ page }) => {
    const { workspace } = await open(page, { path: '/leaves', workspace: withRequests });
    const requests = page.locator('#req .rq');
    await expect(requests).toHaveCount(2);
    await page.waitForLoadState('networkidle');
    changeTask(workspace, 'leave', leaveTask({ id: 'lv_new', user: '101', from: '2026-12-30', status: 'new request', asked: '2026-12-24' }), DEFAULT_NOW);
    await page.clock.fastForward(NEXT_LOOK);
    await expect(requests).toHaveCount(3);
    await expect(requests.filter({ has: page.locator('b', { hasText: 'Nour Salem' }) })).toHaveCount(1);
  });
});

test.describe('A timer that nobody confirmed', () => {
  test('one kept on the device is not shown as running until the first answer', async ({ page }) => {
    const { held, release } = await open(page);
    await expect(pill(page, 'Tessa Holt')).toHaveText('Working');
    await expect(pill(page, 'Nour Hamed')).toHaveText('Not started');
    await page.waitForLoadState('networkidle');

    held.isOn = true;
    await page.reload();
    await expect(pill(page, 'Tessa Holt')).toHaveText('Not known');
    await expect(pill(page, 'Nour Hamed')).toHaveText('Not started'); // a kept "no timer" stays
    release();
    await expect(pill(page, 'Tessa Holt')).toHaveText('Working');
  });

  test('back from hidden: nothing was asked meanwhile, and the state is new at once', async ({ page }) => {
    const { workspace, held, release, live } = await open(page);
    await expect(pill(page, 'Tessa Holt')).toHaveText('Working');
    await page.waitForLoadState('networkidle');
    await show(page, false);
    const count = live();
    stopTimer(workspace, '103', DEFAULT_NOW + 60_000);
    await page.clock.fastForward(180_000);
    await page.waitForTimeout(200);
    expect(live()).toBe(count);

    held.isOn = true;
    await show(page, true);
    await expect(pill(page, 'Tessa Holt')).toHaveText('Not known');
    release();
    await expect(pill(page, 'Tessa Holt')).toHaveText('Stopped 13:31');
    expect(live()).toBe(count + 1);
  });

  test('back from hidden with a timer that still runs: it is not known for a moment, then runs again', async ({ page }) => {
    const { held, release, asked } = await open(page);
    await expect(pill(page, 'Tessa Holt')).toHaveText('Working');
    await page.waitForLoadState('networkidle');
    await show(page, false);
    await page.clock.fastForward(180_000);
    held.isOn = true;
    await show(page, true);
    await expect(pill(page, 'Tessa Holt')).toHaveText('Not known');
    const question = asked.filter(({ pathname }) => pathname === '/api/live').at(-1);
    expect(question.search).toBe(''); // with the version, the unchanged timers would be left out
    release();
    await expect(pill(page, 'Tessa Holt')).toHaveText('Working');
  });
});

test('a page that opens on copies from 4 minutes ago shows what changed since only after one look of its own', async ({ page }) => {
  const copied = (body) => (route, url, ws) => route.fulfill({ status: 200, headers: { 'x-read-age': '240000' }, json: body(url.searchParams, ws) });
  const title = 'دفتر الرياح البعيدة';
  const book = page.locator('#sl .rw', { hasText: title });
  let copy;
  let changed; // no live answer has it: the server lost it before this page came
  let release;
  const answered = new Promise((resolve) => { release = resolve; });
  const { asked } = await open(page, {
    path: '/?list=stuck',
    workspace: (ws) => {
      copy = structuredClone(ws.tasks);
      const other = structuredClone(ws);
      const before = other.tasks.digitization.find(({ id }) => id === 'tsk_dig_2');
      changeTask(other, 'digitization', { ...before, status: { status: 'qc', type: 'custom' } }, DEFAULT_NOW - 180_000);
      changed = other.changes.at(-1);
    },
    '/api/read/list': copied((params, ws) => ws.lists[params.get('key')]),
    '/api/read/tasks': copied((params) => ({ tasks: params.get('page') === '0' ? copy[params.get('key')] : [], last_page: true })),
    '/api/read/changes': async (route, url, ws) => {
      await answered;
      ws.since.tsk_dig_2 = { current_status: { total_time: { since: changed.date_updated } } };
      await route.fulfill({ json: { tasks: [changed], last_page: true } });
    },
  });
  await expect(book).toHaveCount(1);
  await page.waitForLoadState('networkidle');
  const count = (path) => asked.filter(({ pathname }) => pathname === path).length;
  await page.clock.fastForward(NEXT_LOOK); // the next live answer does not reach back to the copies
  await expect.poll(() => count('/api/read/changes')).toBe(1);
  await expect(book).toHaveCount(1);
  release();
  await expect(book).toHaveCount(0);
  for (let i = 0; i < 2; i += 1) {
    const before = count('/api/live');
    await expect.poll(async () => {
      await page.clock.fastForward(NEXT_LOOK); // again when the page had not taken the last answer yet
      return count('/api/live');
    }).toBeGreaterThan(before);
  }
  expect(count('/api/read/changes')).toBe(1); // one look is enough
  const lists = asked.filter(({ pathname }) => pathname === '/api/read/list').map(({ search }) => search);
  expect(new Set(lists).size).toBe(lists.length); // no list was read twice
});

test('offline keeps what is known with a note, and back online everything is new at once', async ({ page }) => {
  const { workspace, fail } = await open(page);
  await expect(pill(page, 'Tessa Holt')).toHaveText('Working');
  await page.waitForLoadState('networkidle');
  await expect(page.locator('.nb')).toHaveCount(0);

  Object.assign(fail, { live: 'offline', store: 'offline' });
  await page.clock.fastForward(NEXT_LOOK);
  await page.waitForTimeout(200);
  await expect(page.locator('.nb')).toHaveCount(0); // one lost request says nothing
  await page.clock.fastForward(31_000);
  await expect(page.locator('.nb')).toHaveCount(1);
  await expect(pill(page, 'Tessa Holt')).toHaveText('Working');

  stopTimer(workspace, '103', DEFAULT_NOW);
  delete fail.live;
  delete fail.store;
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await expect(pill(page, 'Tessa Holt')).toHaveText('Stopped 13:30');
  await expect(page.locator('.nb')).toHaveCount(0);
});

for (const [words, ahead] of [['fast', HOUR], ['slow', -HOUR]]) {
  test(`a device clock that is one hour ${words} changes nothing on the screen`, async ({ page }) => {
    const { workspace } = await open(page, { ahead });
    await expect(page.locator('.hero .ch .nw')).toContainText('13:30');
    await expect(pill(page, 'Felix Grant')).toContainText('On break, 25m');
    await expect(page.locator('.nb')).toHaveCount(0);
    await page.waitForLoadState('networkidle');
    stopTimer(workspace, '103', cairoMs('2026-12-24', '13:30'));
    await page.clock.fastForward(NEXT_LOOK);
    await expect(pill(page, 'Tessa Holt')).toHaveText('Stopped 13:30');
    await page.clock.runFor(60_000);
    await expect(page.locator('.hero .ch .nw')).toContainText('13:31');
    await expect(page.locator('.nb')).toHaveCount(0);
  });
}
