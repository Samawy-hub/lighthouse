import { test, expect } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { installFakeApi, DEFAULT_NOW, cairoMs } from './fake-api.js';
import { nextMorning } from './data-long.js';
import { leaveServer, withLeave, withLoggedLeave, withoutHours, withUnexplained } from './data-leave-writes.js';

const SHOTS_DIR = join(process.cwd(), 'test-results', 'shots');

const SIZES = [
  { width: 1440, height: 900 },
  { width: 820, height: 1180 },
  { width: 390, height: 844 },
];

const ANSWER = '/api/leave/answer';
const LOG = '/api/leave/log';
const MESSAGE = '/api/message';
const DISMISS = '/api/day/dismiss';

const SICK_TODAY = 'ألف سلامة عليكي يا نور حامد\nسجلتلك إجازة النهاردة، ارتاحي';
const LEAVE_TODAY = 'تمام يا نور حامد، سجلتلك إجازة النهاردة\nلو فيه حاجة غلط قوليلي';
const LEAVE_RANGE = 'تمام يا نور حامد، سجلتلك إجازة من ٢٧ لـ ٢٨ ديسمبر\nلو فيه حاجة غلط قوليلي';
const DECLINED = 'معلش يا تيسا، مش هينفع الإجازة من ٢٩ لـ ٣١ ديسمبر\nشوفي أيام تانية وابعتيهالي';
const REASON = 'فيه حد تاني إجازة في نفس الأيام';
const DECLINED_WHY = `معلش يا تيسا، مش هينفع الإجازة من ٢٩ لـ ٣١ ديسمبر\n${REASON}\nشوفي أيام تانية وابعتيهالي`;
const ASK_SUNDAY =
  'مساء الفل يا نور حامد\nيوم الأحد مالوش ساعات ولا إجازة عندي\nكنتي إجازة ولا نسيتي التايمر؟\nلو إجازة سجليها من هنا: https://forms.example.test/leave';

const ALL_READS = ['store', 'members', 'live', 'entries', 'list', 'tasks', 'changes', 'since'];

/** Waits until the page is drawn, then stops its clock: from here on time passes only with `pass`. */
async function settle(page, ready) {
  await page.clock.resume();
  await expect(page.locator(ready).first()).toBeVisible();
  await page.waitForLoadState('networkidle');
  await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 2000);
}

async function start(page, { path = '/', ready = '.cd', workspace = withLeave, answers, fail, delay, routes, serverAhead } = {}) {
  await page.clock.install({ time: DEFAULT_NOW });
  const server = leaveServer(answers);
  const api = await installFakeApi(page, { workspace, fail, delay, serverAhead, ...server.routes, ...routes });
  await page.goto(path);
  await settle(page, ready);
  return { ...server, ws: api.workspace };
}

const startLeaves = (page, options) => start(page, { path: '/leaves', ready: '#req', ...options });
const startPerson = (page, id, options) => start(page, { path: `/?person=${id}`, ready: '#dlg[open]', ...options });

/**
 * The waits are for the answers of what was asked: real time, because the page's clock stands.
 * In small steps, so that no request on its way is given up as too slow.
 */
const pass = async (page, ms) => {
  for (let left = ms; left > 0; left -= 5000) {
    await page.clock.runFor(Math.min(left, 5000));
    await page.waitForTimeout(100);
  }
};
const toast = (page) => page.locator('#toast');
const title = (page) => page.locator('#toast b').first();
const undo = (page) => page.click('#toast [data-undo]');
const textIn = (locator) => locator.evaluate((el) => el.textContent);
const request = (page, name) => page.locator('#req .rq', { hasText: name });
const card = (page, id) => page.locator('.cd', { has: page.locator(`[data-open="${id}"]`) });
const press = (within, name) => within.getByRole('button', { name }).click();
const menu = (page) => page.locator('#lgp');
const window_ = (page) => page.locator('#dcp');
const line = (page) => page.locator('#ux');
const paths = (calls) => calls.map((call) => call.path);

test.describe('Answering a request', () => {
  test('Approve is one press, waits five seconds, and Undo brings it back', async ({ page }) => {
    const { calls } = await startLeaves(page);
    const tessa = request(page, 'Tessa Holt');
    await press(tessa, "Approve Tessa's leave");
    await expect(title(page)).toHaveText('Approving leave for Tessa Holt…');
    await expect(toast(page)).toContainText('Without Cause, Tue 29 to Thu 31 Dec, 3 days');
    await expect(tessa).toContainText('Approving…');
    await expect(tessa.getByRole('button')).toHaveCount(0);
    await pass(page, 4900);
    expect(calls).toEqual([]);
    await undo(page);
    await expect(toast(page)).toBeHidden();
    await pass(page, 10_000);
    expect(calls).toEqual([]);

    await press(tessa, "Approve Tessa's leave");
    await pass(page, 5100);
    await expect(title(page)).toHaveText('Leave approved for Tessa Holt');
    expect(calls).toMatchObject([{ path: ANSWER, body: { taskId: 'lv_ask_1', answer: 'approved' } }]);
    await pass(page, 1000);
    await expect(tessa).toHaveCount(0);
    await expect(page.locator('#req .rq')).toHaveCount(1);
    await expect(page.locator('.lb.w')).toHaveCount(1);
    expect(paths(calls)).toEqual([ANSWER]); // an approval sends no message
  });

  test('nothing on the screen changes before the server says yes', async ({ page }) => {
    let answer;
    const gate = new Promise((resolve) => { answer = resolve; });
    await startLeaves(page, { answers: { [ANSWER]: async () => { await gate; return {}; } } });
    await press(request(page, 'Tessa Holt'), "Approve Tessa's leave");
    await pass(page, 9000);
    await expect(title(page)).toHaveText('Approving leave for Tessa Holt…');
    await expect(page.locator('#req .rq')).toHaveCount(2);
    await expect(page.locator('.hero .k > *').first().locator('b')).toHaveText('2');
    answer();
    await expect(title(page)).toHaveText('Leave approved for Tessa Holt');
    await pass(page, 1000);
    await expect(page.locator('#req .rq')).toHaveCount(1);
  });

  test('reads leave and the store again after a yes', async ({ page }) => {
    await startLeaves(page);
    await press(request(page, 'Tessa Holt'), "Approve Tessa's leave");
    const asked = [];
    await pass(page, 4900);
    page.on('request', (one) => {
      const { pathname } = new URL(one.url());
      if (pathname !== '/api/live') asked.push(pathname); // it is asked every 6 seconds anyway
    });
    await pass(page, 200);
    await expect(title(page)).toHaveText('Leave approved for Tessa Holt');
    await expect(page.locator('#req .rq')).toHaveCount(1); // the clock has not moved
    expect(asked[0]).toBe(ANSWER);
    expect(asked.slice(1).sort()).toEqual(['/api/read/changes', '/api/store']); // each once, and nothing else
  });

  test('an approved request leaves the list at once, also when a read was on its way', async ({ page }) => {
    let release;
    const gate = new Promise((resolve) => { release = resolve; });
    let reads = 0;
    const changes = async (route, url, ws) => {
      reads += 1;
      const body = JSON.stringify({ tasks: ws.changes, last_page: true }); // as it was when it was asked for
      if (reads === 1) await gate;
      await route.fulfill({ status: 200, headers: { 'content-type': 'application/json' }, body });
    };
    // The live answers would bring the change too, so they hang.
    let isLiveHeld = false;
    const delay = (url) => (isLiveHeld && url.pathname === '/api/live' ? new Promise(() => {}) : null);
    await startLeaves(page, { delay, routes: { '/api/read/changes': changes } });
    isLiveHeld = true;
    const other = page.locator('#req .rq').filter({ hasNotText: 'Tessa Holt' });
    await other.getByRole('button', { name: /^Approve/ }).click(); // its answer makes the page look for changes
    await pass(page, 5100);
    await expect.poll(() => reads).toBe(1);
    await press(request(page, 'Tessa Holt'), "Approve Tessa's leave");
    await pass(page, 5100);
    await expect(title(page)).toHaveText('Leave approved for Tessa Holt');
    await expect(request(page, 'Tessa Holt')).toContainText('Approved');
    release();
    await expect(request(page, 'Tessa Holt')).toHaveCount(0); // the clock has not moved
    expect(reads).toBe(2);
  });

  test('Decline shows the text with the days and the reason; the message goes only after the status changed', async ({ page }) => {
    let answer;
    const gate = new Promise((resolve) => { answer = resolve; });
    const { calls } = await startLeaves(page, { answers: { [ANSWER]: async () => { await gate; return {}; } } });
    await press(request(page, 'Tessa Holt'), "Decline Tessa's leave");
    const box = window_(page);
    await expect(box.locator('h2')).toHaveText("Decline Tessa's request");
    await expect(box).toContainText('Tessa Holt');
    await expect(box.locator('.ph')).toHaveAttribute('title', 'Tessa Holt');
    await expect(box.locator('textarea')).toHaveValue(DECLINED);
    await box.getByLabel('Reason').fill(REASON);
    await expect(box.locator('textarea')).toHaveValue(DECLINED_WHY);
    await press(box, 'Send and decline');
    await expect(page.locator('dialog[open]')).toHaveCount(0);
    await expect(title(page)).toHaveText('Declining leave for Tessa Holt…');
    expect(await textIn(toast(page).locator('p').nth(1))).toBe(DECLINED_WHY);
    await pass(page, 9000);
    expect(paths(calls)).toEqual([ANSWER]);
    await expect(page.locator('#req .rq')).toHaveCount(2);
    answer();
    await expect(title(page)).toHaveText('Sent to Tessa Holt'); // at once: the clock has not moved
    await expect(toast(page)).toContainText('Leave declined for Tessa Holt.');
    expect(calls).toMatchObject([
      { path: ANSWER, body: { taskId: 'lv_ask_1', answer: 'rejected' } },
      { path: MESSAGE, body: { user: '103', text: DECLINED_WHY } },
    ]);
    expect(calls[0].body.id).not.toBe(calls[1].body.id);
    await pass(page, 2600);
    await expect(toast(page)).toBeHidden();
    await expect(page.locator('#req .rq')).toHaveCount(1);
  });

  test('Undo of a decline sends neither, and typed text is still there', async ({ page }) => {
    const { calls } = await startLeaves(page);
    await press(request(page, 'Tessa Holt'), "Decline Tessa's leave");
    await window_(page).locator('textarea').fill('My own words');
    await press(window_(page), 'Send and decline');
    await undo(page);
    await pass(page, 10_000);
    expect(calls).toEqual([]);
    await press(request(page, 'Tessa Holt'), "Decline Tessa's leave");
    await expect(window_(page).locator('textarea')).toHaveValue('My own words');
  });

  test('Decline without a message', async ({ page }) => {
    const { calls } = await startLeaves(page);
    await press(request(page, 'Sanaa Fikry'), "Decline Sanaa's leave");
    await window_(page).getByLabel('Reason').fill('Not needed');
    await press(window_(page), 'Decline without a message');
    await expect(toast(page)).toContainText('No message.');
    await pass(page, 5100);
    await expect(title(page)).toHaveText('Leave declined for Sanaa Fikry');
    await pass(page, 10_000);
    expect(calls).toMatchObject([{ path: ANSWER, body: { taskId: 'lv_ask_2', answer: 'rejected' } }]);
    expect(calls).toHaveLength(1);
    expect(await page.evaluate(() => Object.keys(localStorage).filter((key) => key.startsWith('lh-draft')))).toEqual([]);
  });

  test('a refused decline sends no message and keeps the text', async ({ page }) => {
    const { calls } = await startLeaves(page, { answers: { [ANSWER]: { state: 'failed', code: 'not_waiting' } } });
    await press(request(page, 'Tessa Holt'), "Decline Tessa's leave");
    await window_(page).locator('textarea').fill('My own words');
    await press(window_(page), 'Send and decline');
    await pass(page, 5100);
    await expect(title(page)).toHaveText('Leave not declined for Tessa Holt');
    await expect(toast(page)).toContainText('This request was already answered in ClickUp. Your text is kept.');
    await expect(page.locator('#toast [data-again]')).toHaveCount(0);
    await pass(page, 10_000);
    expect(paths(calls)).toEqual([ANSWER]);
    await expect(page.locator('#req .rq')).toHaveCount(2);
    await page.click('#toast [data-hush]');
    await press(request(page, 'Tessa Holt'), "Decline Tessa's leave");
    await expect(window_(page).locator('textarea')).toHaveValue('My own words');
  });

  test('declined, but the message failed: it says both, and Try again sends only the message', async ({ page }) => {
    const { calls } = await startLeaves(page, {
      answers: { [MESSAGE]: (attempt) => (attempt === 1 ? { state: 'failed', code: 'refused' } : {}) },
    });
    await press(request(page, 'Tessa Holt'), "Decline Tessa's leave");
    await press(window_(page), 'Send and decline');
    await pass(page, 5100);
    await expect(title(page)).toHaveText('Not sent to Tessa Holt');
    await expect(toast(page)).toContainText('Leave declined for Tessa Holt.');
    await page.click('#toast [data-again]');
    await pass(page, 5100);
    await expect(title(page)).toHaveText('Sent to Tessa Holt');
    expect(paths(calls)).toEqual([ANSWER, MESSAGE, MESSAGE]);
  });

  test('without an Arabic name the text waits to be completed, and declining without it still works', async ({ page }) => {
    const { calls } = await startLeaves(page, {
      workspace: (ws) => {
        withLeave(ws);
        ws.store.settings.people['103'].nameAr = '';
      },
    });
    await press(request(page, 'Tessa Holt'), "Decline Tessa's leave");
    await expect(window_(page)).toContainText('Add their Arabic name and form in Settings');
    await press(window_(page), 'Send and decline');
    await expect(window_(page).locator('textarea')).toBeFocused();
    await expect(toast(page)).toBeHidden();
    await press(window_(page), 'Decline without a message');
    await pass(page, 5100);
    expect(paths(calls)).toEqual([ANSWER]);
  });

  test('from the person panel: Approve closes it, and Escape in the text keeps it open', async ({ page }) => {
    const { calls } = await startPerson(page, '103');
    const panel = page.locator('#dlg');
    await press(panel, "Decline Tessa's leave");
    await expect(window_(page)).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(window_(page)).toHaveCount(0);
    await expect(page.locator('#dlg[open]')).toBeVisible();
    await press(panel, "Approve Tessa's leave");
    await expect(page.locator('dialog[open]')).toHaveCount(0);
    await pass(page, 5100);
    await expect(title(page)).toHaveText('Leave approved for Tessa Holt');
    expect(paths(calls)).toEqual([ANSWER]);
  });

  test('with the keyboard: focus goes to Undo, and to the next request when it is over', async ({ page }) => {
    await startLeaves(page);
    await request(page, 'Tessa Holt').getByRole('button', { name: /Approve/ }).focus();
    await page.keyboard.press('Enter');
    await expect(page.locator('#toast [data-undo]')).toBeFocused();
    await pass(page, 5100);
    await expect(title(page)).toHaveText('Leave approved for Tessa Holt');
    await expect(request(page, 'Sanaa Fikry').getByRole('button', { name: /Approve/ })).toBeFocused();
  });
});

test.describe('Until leave was read again after an answer', () => {
  const DOWN = { live: 'clickup_down', changes: 'clickup_down' }; // all that brings what changed
  const LINK = 'https://app.clickup.com/t/lv_ask_1';
  const heal = (fail) => { for (const key of Object.keys(fail)) delete fail[key]; };

  test('Approved stays in place of the buttons, for as long as it takes', async ({ page }) => {
    const fail = {};
    const { calls } = await startLeaves(page, { fail });
    const tessa = request(page, 'Tessa Holt');
    await press(tessa, "Approve Tessa's leave");
    Object.assign(fail, DOWN);
    await pass(page, 5100);
    await expect(tessa).toContainText('Approved');
    await pass(page, 240_000);
    await expect(tessa).toContainText('Approved');
    await expect(tessa.getByRole('button')).toHaveCount(0);
    heal(fail);
    await pass(page, 70_000);
    await expect(tessa).toHaveCount(0);
    expect(paths(calls)).toEqual([ANSWER]);
  });

  test('Not sure, with the link, then the buttons again when the list says it still waits', async ({ page }) => {
    const fail = {};
    const { calls } = await startLeaves(page, { fail, answers: { [ANSWER]: { state: 'unknown', code: 'clickup_down', link: LINK } } });
    const tessa = request(page, 'Tessa Holt');
    await press(tessa, "Approve Tessa's leave");
    Object.assign(fail, DOWN);
    const looked = page.waitForRequest((one) => new URL(one.url()).pathname === '/api/read/changes');
    await pass(page, 5100);
    await looked; // it asks at once what became of it
    await expect(tessa).toContainText('Not sure');
    await expect(tessa.getByRole('link', { name: 'Open the leave' })).toHaveAttribute('href', LINK);
    await pass(page, 180_000);
    await expect(tessa.getByRole('button')).toHaveCount(0);
    heal(fail);
    await pass(page, 100_000);
    await expect(tessa.getByRole('button')).toHaveCount(2);
    await expect(tessa).not.toContainText('Not sure');
    expect(paths(calls)).toEqual([ANSWER]);
  });

  for (const [state, words] of [['sent', 'Logged'], ['unknown', 'Not sure']]) {
    test(`Log leave, ${state}: ${words} stays in place of the button`, async ({ page }) => {
      const fail = {};
      const { calls } = await start(page, { fail, answers: state === 'sent' ? {} : { [LOG]: { state, code: 'clickup_down' } } });
      await press(card(page, '102'), 'Log leave for Nour Hamed');
      Object.assign(fail, DOWN);
      await menu(page).locator('[data-type="Sick"]').click();
      await pass(page, 5100);
      const slot = card(page, '102').locator('[data-lv]');
      await expect(slot).toHaveText(words);
      await pass(page, 180_000);
      await expect(slot).toHaveText(words);
      await expect(slot.getByRole('button')).toHaveCount(0);
      heal(fail);
      await pass(page, 100_000);
      if (state === 'sent') await expect(card(page, '102')).toContainText('On leave');
      else await expect(slot.getByRole('button', { name: 'Log leave for Nour Hamed' })).toBeVisible();
      expect(paths(calls).filter((path) => path === LOG)).toEqual([LOG]);
    });
  }

  /** Reads of leave that hang while `isHeld`: if they failed, nothing could be sent at all. */
  const holdReads = () => {
    const held = { is: false };
    const isRead = ({ pathname, searchParams }) =>
      ['/api/live', '/api/read/changes'].includes(pathname) || (pathname === '/api/read/tasks' && searchParams.get('key') === 'leave');
    return { held, delay: (url) => (held.is && isRead(url) ? new Promise(() => {}) : null) };
  };

  const HOUR = 3_600_000;
  for (const [state, serverAhead] of [['sent', 0], ['sent', HOUR], ['sent', -HOUR], ['unknown', 0], ['unknown', HOUR]]) {
    test(`a slow write, ${state}, server ${serverAhead / HOUR} h ahead: what was read before it ended does not count`, async ({ page }) => {
      let end;
      const { held, delay } = holdReads();
      const slow = () => new Promise((resolve) => { end = () => resolve(state === 'sent' ? {} : { state, code: 'clickup_down' }); });
      const { calls } = await startLeaves(page, { delay, serverAhead, answers: { [ANSWER]: slow } });
      const tessa = request(page, 'Tessa Holt');
      const live = [];
      page.on('response', (one) => { if (one.url().includes('/api/live')) live.push(one); });
      await press(tessa, "Approve Tessa's leave");
      await pass(page, 5100);
      await expect(tessa).toContainText('Approving…');
      await pass(page, 35_000);
      expect(live.length).toBeGreaterThan(3); // each says that nothing changed
      held.is = true;
      end();
      const words = state === 'sent' ? 'Approved' : 'Not sure';
      await expect(tessa).toContainText(words);
      await pass(page, 1000);
      await expect(tessa).toContainText(words);
      await expect(tessa.getByRole('button')).toHaveCount(0);
      held.is = false;
      await pass(page, 100_000); // the questions that hang are given up first
      if (state === 'sent') await expect(tessa).toHaveCount(0);
      else await expect(tessa.getByRole('button')).toHaveCount(2);
      expect(paths(calls)).toEqual([ANSWER]);
    });
  }

  test('after a reload the kept list can not be answered until leave was read', async ({ page }) => {
    const { held, delay } = holdReads();
    const { calls } = await startLeaves(page, { delay });
    held.is = true;
    await press(request(page, 'Tessa Holt'), "Approve Tessa's leave");
    await pass(page, 5100);
    await expect(request(page, 'Tessa Holt')).toContainText('Approved');
    await page.clock.resume();
    await page.reload();
    const again = request(page, 'Tessa Holt').getByRole('button', { name: "Approve Tessa's leave" });
    await expect(again).toHaveAttribute('aria-disabled', 'true');
    await expect(again).toHaveAttribute('title', 'Leave is still being read.');
    await again.click({ force: true });
    await expect(toast(page)).toBeHidden();
    held.is = false;
    await page.reload();
    await expect(request(page, 'Sanaa Fikry').getByRole('button', { name: "Approve Sanaa's leave" })).not.toHaveAttribute('aria-disabled', 'true');
    await expect(request(page, 'Tessa Holt')).toHaveCount(0);
    expect(paths(calls)).toEqual([ANSWER]);
  });

  test('Log leave, other dates: days that may be logged already can not be logged a second time', async ({ page }) => {
    let isHeld = false; // the reads hang: if they failed, nothing could be sent at all
    const delay = (url) => (isHeld && ['/api/live', '/api/read/changes'].includes(url.pathname) ? new Promise(() => {}) : null);
    const { calls } = await start(page, { delay, answers: { [LOG]: { state: 'unknown', code: 'clickup_down' } } });
    const choose = async (from, to) => {
      await press(card(page, '102'), 'Log leave for Nour Hamed');
      await menu(page).getByRole('button', { name: 'Other dates' }).click();
      await menu(page).getByLabel('To').fill(to);
      await menu(page).getByLabel('From').fill(from);
    };
    await choose('2026-12-27', '2026-12-28');
    isHeld = true;
    await menu(page).locator('[data-type="Sick"]').click();
    await pass(page, 5100);
    await choose('2026-12-28', '2026-12-29'); // today is not one of the days, so the button is there
    await expect(menu(page)).toContainText('Not sure if leave on these days was logged. Wait until leave is read again.');
    await expect(menu(page).locator('[data-type="Sick"]')).toHaveAttribute('aria-disabled', 'true');
    await menu(page).locator('[data-type="Sick"]').click({ force: true });
    await menu(page).getByLabel('To').fill('2026-12-30');
    await menu(page).getByLabel('From').fill('2026-12-29');
    await expect(menu(page).locator('[data-type="Sick"]')).not.toHaveAttribute('aria-disabled', 'true');
    await pass(page, 10_000);
    expect(paths(calls)).toEqual([LOG]);
  });
});

test.describe('Logging leave', () => {
  test('on a card that has not started: today, Sick, and after five seconds it says On leave', async ({ page }) => {
    const { calls } = await start(page);
    await expect(page.getByRole('button', { name: /^Log leave/ })).toHaveCount(1); // the only one not started
    await press(card(page, '102'), 'Log leave for Nour Hamed');
    await expect(menu(page).locator('h2')).toHaveText('Log leave for Nour Hamed');
    await expect(menu(page).locator('.ph')).toHaveAttribute('title', 'Nour Hamed');
    await expect(menu(page).getByRole('button', { name: 'Today' })).toHaveAttribute('aria-pressed', 'true');
    await expect(menu(page).locator('[data-type]')).toHaveText(['Sick', 'Without Cause', 'Family Affairs', 'Other']);
    await expect(menu(page).getByRole('switch')).toHaveAttribute('aria-checked', 'true');
    expect(await menu(page).locator('p[dir="auto"]').evaluateAll((all) => all.map((p) => p.textContent))).toEqual([SICK_TODAY, LEAVE_TODAY]);
    await menu(page).locator('[data-type="Sick"]').click();
    await expect(page.locator('dialog[open]')).toHaveCount(0);
    await expect(title(page)).toHaveText('Logging leave for Nour Hamed…');
    await expect(toast(page)).toContainText('Sick, Thu 24 Dec');
    await expect(card(page, '102')).toContainText('Logging…');
    await expect(card(page, '102')).toContainText('No start yet');
    await pass(page, 4900);
    expect(calls).toEqual([]);
    await pass(page, 200);
    await expect(title(page)).toHaveText('Sent to Nour Hamed');
    await expect(toast(page)).toContainText('Leave logged for Nour Hamed.');
    await pass(page, 500);
    await expect(card(page, '102').locator('.dh b')).toHaveText('On leave');
    expect(calls).toMatchObject([
      { path: LOG, body: { user: '102', type: 'Sick', from: '2026-12-24', to: '2026-12-24' } },
      { path: MESSAGE, body: { user: '102', text: SICK_TODAY } },
    ]);
    await expect(page.getByRole('button', { name: /^Log leave/ })).toHaveCount(0);
  });

  test('Undo logs nothing', async ({ page }) => {
    const { calls } = await start(page);
    await press(card(page, '102'), 'Log leave for Nour Hamed');
    await menu(page).locator('[data-type="Other"]').click();
    await undo(page);
    await pass(page, 10_000);
    expect(calls).toEqual([]);
    await expect(card(page, '102').getByRole('button', { name: 'Log leave for Nour Hamed' })).toBeVisible();
  });

  test('the switch skips the message', async ({ page }) => {
    const { calls } = await start(page);
    await press(card(page, '102'), 'Log leave for Nour Hamed');
    await menu(page).getByRole('switch').click();
    await expect(menu(page).getByRole('switch')).toHaveAttribute('aria-checked', 'false');
    await menu(page).locator('[data-type="Family Affairs"]').click();
    await expect(toast(page)).toContainText('No message.');
    await pass(page, 5100);
    await expect(title(page)).toHaveText('Leave logged for Nour Hamed');
    await pass(page, 10_000);
    expect(paths(calls)).toEqual([LOG]);
  });

  test('without an Arabic name or form the switch is off and says why', async ({ page }) => {
    const { calls } = await startPerson(page, '107');
    await press(page.locator('#dlg'), 'Log leave for Mina Porter');
    const toggle = menu(page).getByRole('switch');
    await expect(toggle).toHaveAttribute('aria-checked', 'false');
    await expect(toggle).toHaveAttribute('aria-disabled', 'true');
    await expect(menu(page)).toContainText('No message: add their Arabic name and form in Settings.');
    await toggle.click({ force: true });
    await expect(toggle).toHaveAttribute('aria-checked', 'false');
    await menu(page).locator('[data-type="Other"]').click();
    await pass(page, 5100);
    await expect(title(page)).toHaveText('Leave logged for Mina Porter');
    expect(paths(calls)).toEqual([LOG]);
  });

  test('other dates, in the person panel: the text follows them, and dates that cannot be are refused first', async ({ page }) => {
    const { calls } = await startPerson(page, '102');
    await press(page.locator('#dlg'), 'Log leave for Nour Hamed');
    await press(menu(page), 'Other dates');
    const from = menu(page).getByLabel('From');
    const to = menu(page).getByLabel('To', { exact: true });
    const other = menu(page).locator('[data-type="Other"]');
    for (const [a, b, reason] of [
      ['2026-12-28', '2026-12-27', 'The last day is before the first.'],
      ['2026-12-25', '2026-12-26', 'There is no working day in these dates.'],
      ['2026-12-27', '2027-03-01', 'Leave can be 60 days at most.'],
      ['2026-10-01', '2026-10-01', 'Days more than 60 days back are logged in ClickUp.'],
      ['2028-02-01', '2028-02-01', 'Days more than a year ahead are logged in ClickUp.'],
      ['2026-12-27', '', 'Choose both dates.'],
    ]) {
      await from.fill(a);
      await to.fill(b);
      await expect(menu(page)).toContainText(reason);
      await expect(other).toHaveAttribute('aria-disabled', 'true');
      await other.click({ force: true });
      await expect(menu(page)).toBeVisible();
    }
    await to.fill('2026-12-28');
    await expect(other).not.toHaveAttribute('aria-disabled', 'true');
    expect(await textIn(menu(page).locator('p[dir="auto"]').nth(1))).toBe(LEAVE_RANGE);
    await other.click();
    await expect(page.locator('#dlg[open]')).toBeVisible();
    await expect(page.locator('#dlg #toast')).toBeVisible();
    await pass(page, 5100);
    await expect(title(page)).toHaveText('Sent to Nour Hamed');
    expect(calls).toMatchObject([
      { path: LOG, body: { user: '102', type: 'Other', from: '2026-12-27', to: '2026-12-28' } },
      { path: MESSAGE, body: { text: LEAVE_RANGE } },
    ]);
    await pass(page, 500);
    await expect(page.locator('#dlg')).toContainText('Sun 27 to Mon 28 Dec');
  });

  test('days that already have leave: the refusal names them, and no message goes', async ({ page }) => {
    const { calls } = await start(page, {
      answers: { [LOG]: { state: 'failed', code: 'already_logged', days: ['2026-12-24', '2026-12-27'] } },
    });
    await press(card(page, '102'), 'Log leave for Nour Hamed');
    await menu(page).locator('[data-type="Sick"]').click();
    await pass(page, 5100);
    await expect(title(page)).toHaveText('Leave not logged for Nour Hamed');
    await expect(toast(page)).toContainText('There is already leave or a request on Thu 24 Dec and Sun 27 Dec. Nothing changed in ClickUp.');
    await expect(page.locator('#toast [data-again]')).toHaveCount(0);
    await pass(page, 10_000);
    expect(paths(calls)).toEqual([LOG]);
    await expect(card(page, '102')).toContainText('No start yet');
  });

  test('not sure it was logged: says so, sends no message and is never sent again', async ({ page }) => {
    const { calls } = await start(page, { answers: { [LOG]: { state: 'unknown', code: 'clickup_down' } } });
    await press(card(page, '102'), 'Log leave for Nour Hamed');
    await menu(page).locator('[data-type="Sick"]').click();
    await pass(page, 5100);
    await expect(title(page)).toHaveText('Not sure the leave was logged for Nour Hamed');
    await expect(toast(page)).toContainText('The message was not sent.');
    await expect(page.locator('#toast a')).toHaveAttribute('href', 'https://app.clickup.com');
    await expect(page.locator('#toast [data-again]')).toHaveCount(0);
    await pass(page, 60_000);
    expect(paths(calls)).toEqual([LOG]);
  });

  test('a page closed in the five seconds: the next opening asks, in the words of leave', async ({ page }) => {
    const { calls } = await start(page);
    await press(card(page, '102'), 'Log leave for Nour Hamed');
    await menu(page).locator('[data-type="Sick"]').click();
    await pass(page, 3000);
    await page.reload();
    await settle(page, '.cd');
    await pass(page, 12_000);
    expect(calls).toEqual([]);
    await expect(title(page)).toHaveText('Not done: the page was closed or asleep');
    const left = toast(page).locator('li');
    await expect(left).toContainText('Log leave: Sick, Thu 24 Dec');
    await expect(left).toContainText('سجلتلك إجازة النهاردة');
    await press(left, 'Log now for Nour Hamed');
    await expect(title(page)).toHaveText('Sent to Nour Hamed');
    expect(paths(calls)).toEqual([LOG, MESSAGE]);
  });

  test('done on a later day: the leave is logged, and its message, which says today, is not sent', async ({ page }) => {
    const { calls } = await start(page);
    await press(card(page, '102'), 'Log leave for Nour Hamed');
    await menu(page).locator('[data-type="Sick"]').click();
    await pass(page, 3000);
    await page.reload();
    await settle(page, '.cd');
    await pass(page, 4000);
    const left = toast(page).locator('li');
    await expect(left).toContainText(SICK_TODAY.split('\n')[1]);
    await nextMorning(page);
    await expect(left).toContainText('Log leave: Sick, Thu 24 Dec');
    await expect(left).toContainText('The message is from Thu 24 Dec and will not be sent.');
    await expect(left).not.toContainText(SICK_TODAY.split('\n')[1]);
    await press(left, 'Log now for Nour Hamed');
    await expect(title(page)).toHaveText('Leave logged for Nour Hamed');
    await expect(toast(page)).toContainText('No message.');
    await pass(page, 10_000);
    expect(calls).toMatchObject([{ path: LOG, body: { from: '2026-12-24', to: '2026-12-24' } }]);
    expect(calls).toHaveLength(1);
  });

  test('a decline done on a later day still sends its message', async ({ page }) => {
    const { calls } = await startLeaves(page);
    await press(request(page, 'Tessa Holt'), "Decline Tessa's leave");
    await press(window_(page), 'Send and decline');
    await page.reload();
    await settle(page, '#req');
    await pass(page, 4000);
    await nextMorning(page);
    await press(toast(page), 'Decline now for Tessa Holt');
    await expect(title(page)).toHaveText('Sent to Tessa Holt');
    expect(paths(calls)).toEqual([ANSWER, MESSAGE]);
  });

  test('a page closed while the answer was on its way, opened later: not sure', async ({ page }) => {
    await page.addInitScript((began) => {
      const item = {
        kind: 'leave_answer', route: 'leave/answer', body: { taskId: 'lv_ask_1', answer: 'approved' }, label: 'Tessa Holt',
        after: { person: '103', words: 'approve', what: 'Other, Wed 30 Dec, 1 day' },
        id: 'closed-while-answering', state: 'calling', owner: 'closed-page', beat: 0, began,
      };
      localStorage.setItem('lh-outbox', JSON.stringify([item]));
    }, DEFAULT_NOW - 5 * 60_000);
    const { calls } = await startLeaves(page);
    await expect(title(page)).toHaveText('Not sure the leave was approved for Tessa Holt');
    await pass(page, 10_000);
    expect(calls).toEqual([]);
  });
});

test.describe('Cancelling leave', () => {
  test('only on leave logged here, asks once, and answers rejected', async ({ page }) => {
    const { calls } = await startPerson(page, '104', { workspace: withLoggedLeave });
    const rows = page.locator('#dlg .se', { has: page.locator('.lt') });
    await expect(rows).toHaveCount(3); // 15 Dec and 11 Jan logged here, 28 to 31 Dec filed
    const cancel = page.locator('#dlg').getByRole('button', { name: /^Cancel this leave/ });
    await expect(cancel).toHaveCount(2);
    await expect(rows.filter({ hasText: 'Mon 28 to Thu 31 Dec' }).getByRole('button')).toHaveCount(0);

    const row = rows.filter({ hasText: 'Mon 11 Jan' });
    await press(row, /^Cancel this leave/);
    await expect(toast(page)).toBeHidden();
    await press(row, 'Keep it');
    await press(row, /^Cancel this leave/);
    await press(row, 'Yes, cancel it');
    await expect(title(page)).toHaveText('Cancelling leave for Gavin Shaw…');
    await expect(row).toContainText('Cancelling…');
    await pass(page, 5100);
    await expect(title(page)).toHaveText('Leave cancelled for Gavin Shaw');
    expect(calls).toMatchObject([{ path: ANSWER, body: { taskId: 'lv_here', answer: 'rejected' } }]);
    await pass(page, 500);
    await expect(row).toHaveCount(0);
    expect(calls).toHaveLength(1);
  });
});

test.describe('Unexplained days', () => {
  const texts = (page) => line(page).locator('[data-ux] > span:first-child');

  test('a quiet line: newest first, three at most, and the rest in a list', async ({ page }) => {
    await start(page, { workspace: withUnexplained });
    await expect(texts(page)).toHaveText([
      'Tessa, Wed 23 Dec: no hours, no leave',
      'Nour Hamed, Tue 22 Dec: no hours, no leave',
      'Tessa, Mon 21 Dec: no hours, no leave',
    ]);
    await expect(page.locator('.hero .k > *')).toHaveCount(5); // not a sixth counter
    const hero = await page.locator('.hero').boundingBox();
    const box = await line(page).boundingBox();
    expect(box.y).toBeGreaterThanOrEqual(hero.y + hero.height);
    await press(line(page), 'and 4 more');
    const list = page.locator('#uxp[open]');
    await expect(list.locator('[data-ux]')).toHaveCount(7);
    await expect(list.locator('[data-ux]').last()).toContainText('Nour Hamed, Sun 13 Dec');
    await page.keyboard.press('Escape');
    await expect(list).toHaveCount(0);
    await expect(line(page).getByRole('button', { name: 'and 4 more' })).toBeFocused();
  });

  test('nothing when every day is explained', async ({ page }) => {
    await start(page);
    await expect(line(page)).toHaveCount(0);
  });

  for (const source of ['older', 'today', 'leave', 'home', 'timers']) {
    test(`nothing while a source is missing: ${source}`, async ({ page }) => {
      await start(page, { workspace: withUnexplained, fail: { [source]: 'clickup_down' }, ready: '.hero' });
      await pass(page, 1000);
      await expect(line(page)).toHaveCount(0);
    });
  }

  test('Log leave has that day chosen, and the line goes when the leave arrives', async ({ page }) => {
    const { calls } = await start(page, {
      workspace: (ws) => {
        withLeave(ws);
        withoutHours(ws, [['102', '2026-12-20']]);
      },
    });
    await press(line(page), 'Log leave for Nour Hamed, Sun 20 Dec');
    await expect(menu(page).getByRole('button', { name: 'Sun 20 Dec' })).toHaveAttribute('aria-pressed', 'true');
    await menu(page).locator('[data-type="Without Cause"]').click();
    await expect(line(page)).toContainText('Logging…');
    await pass(page, 5100);
    await expect(title(page)).toHaveText('Sent to Nour Hamed');
    expect(calls[0]).toMatchObject({ path: LOG, body: { user: '102', type: 'Without Cause', from: '2026-12-20', to: '2026-12-20' } });
    await pass(page, 500);
    await expect(line(page)).toHaveCount(0);
  });

  test('Ask opens the text about that day', async ({ page }) => {
    const { calls } = await start(page, {
      workspace: (ws) => {
        withLeave(ws);
        withoutHours(ws, [['102', '2026-12-20']]);
      },
    });
    await press(line(page), 'Ask Nour Hamed about Sun 20 Dec');
    await expect(page.locator('#dlh')).toHaveText('Nour Hamed');
    await expect(page.locator('#nt')).toHaveValue(ASK_SUNDAY);
    await expect(page.locator('#nt')).toBeFocused();
    await page.click('#dlg [data-send]');
    await pass(page, 5100);
    await expect(title(page)).toHaveText('Sent to Nour Hamed');
    expect(calls).toMatchObject([{ path: MESSAGE, body: { user: '102', text: ASK_SUNDAY } }]);
    await expect(line(page)).toContainText('Asked 13:30');
    // The usual text is back when the panel is opened another way.
    await page.click('.cd h3 button[data-open="102"]');
    await expect(page.locator('#nt')).not.toHaveValue(ASK_SUNDAY);
  });

  test('Ask from the full list closes it first', async ({ page }) => {
    await start(page, { workspace: withUnexplained });
    await press(line(page), 'and 4 more');
    await press(page.locator('#uxp'), 'Ask Nour Hamed about Sun 13 Dec');
    await expect(page.locator('dialog[open]')).toHaveCount(1);
    await expect(page.locator('#nt')).toBeFocused();
  });

  test('Dismiss goes at once, says so in the line, and the day does not come back', async ({ page }) => {
    const { calls } = await start(page, { workspace: withUnexplained });
    await press(line(page), 'Dismiss Tessa Holt, Wed 23 Dec');
    await expect(line(page)).toContainText('Tessa, Wed 23 Dec: dismissed');
    await expect(toast(page)).toBeHidden();
    expect(calls).toEqual([{ path: DISMISS, body: { user: '103', day: '2026-12-23' } }]);
    await pass(page, 2600);
    await expect(line(page)).not.toContainText('Wed 23 Dec');
    await expect(line(page)).toContainText('and 3 more');
    await page.reload();
    await settle(page, '#ux');
    await expect(line(page)).not.toContainText('Wed 23 Dec');
  });

  test('a refused Dismiss says so and leaves the day', async ({ page }) => {
    await start(page, { workspace: withUnexplained, answers: { [DISMISS]: { status: 502, error: { code: 'clickup_down' } } } });
    await press(line(page), 'Dismiss Tessa Holt, Wed 23 Dec');
    await expect(line(page)).toContainText('Not dismissed. Try again.');
    await pass(page, 5000);
    await expect(line(page).getByRole('button', { name: 'Dismiss Tessa Holt, Wed 23 Dec' })).toBeVisible();
  });

  test('goes by itself when hours arrive', async ({ page }) => {
    const { ws } = await start(page, {
      workspace: (one) => {
        withLeave(one);
        withoutHours(one, [['102', '2026-12-20']]);
      },
    });
    await expect(line(page)).toBeVisible();
    const from = cairoMs('2026-12-20', '09:00');
    ws.entries.push({
      id: 'ent_late', user: { id: 102 }, start: String(from), end: String(from + 3_600_000), duration: '3600000', task: null, task_location: null,
    });
    await page.clock.fastForward('01:01:00'); // earlier hours are read every hour
    await pass(page, 1000);
    await expect(line(page)).toHaveCount(0);
  });
});

test('writing is off with a reason, for every leave button', async ({ page }) => {
  const fail = {};
  const { calls } = await start(page, { workspace: withUnexplained, fail });
  const reason = "ClickUp isn't answering, so nothing can be sent.";
  await press(card(page, '102'), 'Log leave for Nour Hamed');
  for (const source of ALL_READS) fail[source] = 'clickup_down';
  const sick = menu(page).locator('[data-type="Sick"]');
  await expect(async () => {
    await pass(page, 10_000);
    await expect(sick).toHaveAttribute('aria-disabled', 'true', { timeout: 200 });
  }).toPass({ timeout: 20_000 });
  await expect(menu(page)).toContainText(reason);
  await sick.click({ force: true });
  await expect(menu(page)).toBeVisible();
  await page.keyboard.press('Escape');
  const button = card(page, '102').getByRole('button', { name: 'Log leave for Nour Hamed' });
  await expect(button).toHaveAttribute('title', reason);
  await button.click({ force: true });
  await expect(menu(page)).toHaveCount(0);

  await page.click('.tabs a:has-text("Leaves"), .tabs button:has-text("Leaves")');
  const approve = request(page, 'Tessa Holt').getByRole('button', { name: /Approve/ });
  await expect(approve).toHaveAttribute('aria-disabled', 'true');
  await expect(approve).toHaveAttribute('title', reason);
  await approve.click({ force: true });
  // Decline still opens, so the text can be typed, but nothing in it sends.
  await press(request(page, 'Tessa Holt'), "Decline Tessa's leave");
  await expect(window_(page)).toContainText(reason);
  for (const name of ['Send and decline', 'Decline without a message']) {
    await window_(page).getByRole('button', { name }).click({ force: true });
    await expect(window_(page)).toBeVisible();
  }
  await expect(toast(page)).toBeHidden();
  await pass(page, 10_000);
  expect(calls).toEqual([]);
});

for (const size of SIZES) {
  for (const mode of ['dark', 'light']) {
    test(`leave writes fit and can be read at ${size.width}, ${mode}`, async ({ page }) => {
      mkdirSync(SHOTS_DIR, { recursive: true });
      await page.setViewportSize(size);
      await page.addInitScript((value) => localStorage.setItem('lh-mode', value), mode);
      await start(page, {
        workspace: (ws) => {
          withUnexplained(ws);
          ws.tasks.leave.find((one) => one.id === 'lv_same').id = 'lv_here';
          ws.store.loggedLeaveIds = ['lv_here'];
        },
        answers: { [LOG]: { state: 'failed', code: 'already_logged', days: ['2026-12-24'] } },
      });

      const check = async (name) => {
        const problems = await page.evaluate((isPhone) => {
          const found = [];
          const rgb = (text) => {
            const canvas = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
            canvas.fillStyle = text;
            canvas.fillRect(0, 0, 1, 1);
            return [...canvas.getImageData(0, 0, 1, 1).data];
          };
          const light = ([r, g, b]) => [r, g, b]
            .map((v) => v / 255)
            .map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
            .reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
          const behind = (el) => {
            for (let up = el; up; up = up.parentElement) {
              const color = rgb(getComputedStyle(up).backgroundColor);
              if (color[3] === 255) return color;
            }
            return [0, 0, 0, 255];
          };
          if (document.documentElement.scrollWidth > innerWidth) found.push('page scrolls sideways');
          for (const box of document.querySelectorAll('#toast, #lgp, #dcp, #uxp')) {
            const r = box.getBoundingClientRect();
            if (r.left < 0 || r.right > innerWidth || r.bottom > innerHeight || r.top < 0) found.push(`${box.id} outside`);
            if (box.scrollWidth > box.clientWidth) found.push(`${box.id} scrolls sideways`);
          }
          for (const el of document.querySelectorAll(
            '#toast button, #lgp button, #lgp input, #dcp button, #dcp input, #ux button, #uxp button, .cd .two button, .act button, .se .lk, .ask button',
          )) {
            const r = el.getBoundingClientRect();
            if (!r.width) continue;
            if (isPhone && (r.height < 44 || r.width < 44)) found.push(`${el.textContent || el.id}: ${Math.round(r.width)} by ${Math.round(r.height)}`);
            if (el.tagName === 'BUTTON' && el.scrollWidth > el.clientWidth + 1) found.push(`${el.textContent}: cut`);
          }
          for (const el of document.querySelectorAll('#lgp *, #dcp *, #ux *, #uxp *, .cd .two *')) {
            const own = [...el.childNodes].some((node) => node.nodeType === 3 && node.textContent.trim());
            if (!own || !el.getBoundingClientRect().width) continue;
            const [a, b] = [light(rgb(getComputedStyle(el).color)), light(behind(el))].sort((x, y) => y - x);
            if ((a + 0.05) / (b + 0.05) < 4.5) found.push(`${el.textContent.slice(0, 20)}: contrast ${((a + 0.05) / (b + 0.05)).toFixed(2)}`);
          }
          return found;
        }, size.width === 390);
        expect(problems, name).toEqual([]);
        if (test.info().project.name === 'chromium') await page.screenshot({ path: join(SHOTS_DIR, `leave-${name}-${size.width}-${mode}.png`) });
      };

      await line(page).scrollIntoViewIfNeeded();
      await check('line');
      await press(line(page), 'and 4 more');
      await check('list');
      await page.keyboard.press('Escape');
      await card(page, '102').scrollIntoViewIfNeeded();
      await check('card');
      await press(card(page, '102'), 'Log leave for Nour Hamed');
      await check('menu');
      await press(menu(page), 'Other dates');
      await check('dates');
      await press(menu(page), 'Today');
      await menu(page).locator('[data-type="Sick"]').click();
      await check('logging');
      await pass(page, 5100);
      await expect(title(page)).toHaveText('Leave not logged for Nour Hamed');
      await check('refused');
      await page.click('#toast [data-hush]');

      await page.click('.cd h3 button[data-open="104"]');
      const cancel = page.locator('#dlg').getByRole('button', { name: /^Cancel this leave/ });
      await cancel.scrollIntoViewIfNeeded();
      await check('cancel');
      await cancel.click();
      await check('cancel-asks');
      await page.click('#dlg [data-close]');

      await page.goto('/leaves');
      await settle(page, '#req .rq');
      await check('requests');
      await press(request(page, 'Tessa Holt'), "Decline Tessa's leave");
      await check('decline');
      await press(window_(page), 'Send and decline');
      await check('declining');
    });
  }
}
