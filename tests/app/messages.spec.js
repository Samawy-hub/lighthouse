import { test, expect } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { installFakeApi, DEFAULT_NOW } from './fake-api.js';
import { CHAT_LINK, messageServer, withArabicNames, withStuckBooks, withThreeBehind } from './data-messages.js';

const SHOTS_DIR = join(process.cwd(), 'test-results', 'shots');

const SIZES = [
  { width: 1440, height: 900 },
  { width: 820, height: 1180 },
  { width: 390, height: 844 },
];

const NOT_STARTED = 'مساء الفل يا نور حامد\nلسه ما ظهرتيش النهاردة، كله تمام؟\nلو إجازة سجليها من هنا: https://forms.example.test/leave';
const NOT_STARTED_B = 'مساء الفل يا نور حامد، فينك النهاردة؟\nلو فيه حاجة قوليلي، ولو إجازة سجليها من هنا: https://forms.example.test/leave';
const BEHIND = 'مساء الفل يا نور سالم\nناقصك ٦ ساعات في الأسبوع ده لحد دلوقتي\nلو فيه حاجة معطلاكي قوليلي نحلها سوا';
const CHECK = 'مساء الفل يا سناء\nأخبارك إيه؟ الدنيا ماشية معاكي؟\nلو محتاجة حاجة أنا موجود';

const ALL_READS = ['store', 'members', 'live', 'entries', 'list', 'tasks', 'changes', 'since'];

/** Waits until the page is drawn, then stops its clock: from here on time passes only with `pass`. The shapes of loading are cards too, without a person. */
async function settle(page, ready = '.cd [data-open]') {
  await page.clock.resume();
  await expect(page.locator(ready).first()).toBeVisible();
  await page.waitForLoadState('networkidle');
  await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 2000);
}

async function start(page, { path = '/', ready, workspace = withArabicNames, answers, fail } = {}) {
  await page.clock.install({ time: DEFAULT_NOW });
  const server = messageServer(answers);
  await installFakeApi(page, { workspace, fail, '/api/message': server.handler });
  await page.goto(path);
  await settle(page, ready);
  return server;
}

// Never 20 seconds at once: a request on its way would then be given up as too slow.
/** The wait is for the answers of what was asked: real time, because the page's clock stands. */
const pass = async (page, ms) => {
  await page.clock.runFor(ms);
  await page.waitForTimeout(100);
};
const toast = (page) => page.locator('#toast');
const title = (page) => page.locator('#toast b').first();
const slot = (page, id) => page.locator(`[data-ms="${id}"]`);
const undo = (page) => page.click('#toast [data-undo]');
const textIn = (locator) => locator.evaluate((el) => el.textContent);

async function openTabIfNarrow(page, tabName) {
  const button = page.locator(`.sgm.nar button[data-low="${tabName}"]`);
  if (await button.isVisible()) await button.click();
}

test.describe('Messages', () => {
  test('the reason picks the text, one press starts it, and Undo brings everything back', async ({ page }) => {
    const { calls } = await start(page);
    const texts = [['102', 'Nour Hamed', NOT_STARTED], ['105', 'Sanaa Fikry', CHECK], ['101', 'Nour Salem', BEHIND]];
    for (const [id, name, text] of texts) {
      await slot(page, id).locator('button').click();
      await expect(title(page)).toHaveText(`Sending to ${name}…`);
      await expect(toast(page).locator('.ph')).toHaveAttribute('title', name);
      expect(await textIn(toast(page).locator('p').first())).toBe(text);
      await expect(slot(page, id)).toHaveText('Sending…');
      await expect(page.locator('dialog[open]')).toHaveCount(0);
      await undo(page);
      await expect(toast(page)).toBeHidden();
      await expect(slot(page, id)).toHaveText('Message');
    }
    await pass(page, 10_000);
    expect(calls).toEqual([]);
  });

  for (const [part, what] of [['leave', 'leave'], ['timers', 'the running timers'], ['older', 'the earlier hours']]) {
    test(`while ${what} did not load, one press sends nothing and opens the text`, async ({ page }) => {
      const { calls } = await start(page, { fail: { [part]: 'clickup_down' } });
      for (const path of ['/', '/week']) {
        if (path !== '/') await page.click(`header .tabs a[href="${path}"]`);
        const button = slot(page, '105').locator('button');
        if (path !== '/' && (await button.count()) === 0) continue; // the week can't be drawn without its hours
        await button.click();
        await expect(page.locator('#dlg[open]')).toBeVisible();
        await expect(page.locator('#nt')).toBeFocused();
        await expect(page.locator('#nt')).toHaveValue(CHECK);
        await expect(toast(page)).toBeHidden();
        await page.keyboard.press('Escape');
        await expect(page.locator('#dlg[open]')).toHaveCount(0);
      }
      await pass(page, 10_000);
      expect(calls).toEqual([]);
    });
  }

  test('five seconds, stopped by the pointer and by a focus the person moved there', async ({ page }) => {
    const { calls } = await start(page);
    await slot(page, '101').locator('button').click();
    await pass(page, 1000);
    await page.hover('#toast p');
    await expect(page.locator('#toast .pzt')).toBeVisible();
    await pass(page, 12_000);
    await expect(title(page)).toHaveText('Sending to Nour Salem…');
    await page.mouse.move(2, 2);
    await expect(page.locator('#toast .pzt')).toBeHidden();
    await pass(page, 3900);
    expect(calls).toEqual([]);
    await pass(page, 200);
    await expect(title(page)).toHaveText('Sent to Nour Salem');
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ user: '101', text: BEHIND });
    await expect(page.locator('#toast button')).toHaveCount(0);
    await expect(slot(page, '101')).toContainText('Sent 13:30');
    await pass(page, 2600);
    await expect(toast(page)).toBeHidden();

    await slot(page, '105').locator('button').click();
    await page.focus('#toast [data-undo]');
    await pass(page, 12_000);
    await expect(title(page)).toHaveText('Sending to Sanaa Fikry…');
    await page.evaluate(() => document.activeElement.blur());
    await pass(page, 5100);
    await expect(title(page)).toHaveText('Sent to Sanaa Fikry');
  });

  test('with the keyboard: focus goes to Undo without stopping the clock, and back to the button after', async ({ page }) => {
    const { calls } = await start(page);
    await slot(page, '105').locator('button').focus();
    await page.keyboard.press('Enter');
    await expect(page.locator('#toast [data-undo]')).toBeFocused();
    await pass(page, 4900);
    await expect(title(page)).toHaveText('Sending to Sanaa Fikry…');
    await pass(page, 200);
    await expect(title(page)).toHaveText('Sent to Sanaa Fikry');
    await expect(slot(page, '105').locator('button')).toBeFocused();
    await pass(page, 2600);
    await expect(toast(page)).toBeHidden();
    await expect(slot(page, '105').locator('button')).toBeFocused();

    await slot(page, '106').locator('button').focus();
    await page.keyboard.press('Enter');
    await page.keyboard.press('Enter');
    await expect(toast(page)).toBeHidden();
    await expect(slot(page, '106').locator('button')).toBeFocused();
    expect(calls).toHaveLength(1);
  });

  test('several in a row keep their own five seconds, and the toast says how many wait', async ({ page }) => {
    const { calls } = await start(page);
    await slot(page, '105').locator('button').click();
    await pass(page, 2000);
    await slot(page, '106').locator('button').click();
    await expect(title(page)).toHaveText('Sending to Felix Grant…');
    await expect(toast(page)).toContainText('1 more is waiting');
    await pass(page, 3100);
    expect(calls.map((call) => call.user)).toEqual(['105']);
    await expect(title(page)).toHaveText('Sending to Felix Grant…');
    await expect(toast(page)).not.toContainText('waiting');
    await undo(page);
    await pass(page, 10_000);
    expect(calls.map((call) => call.user)).toEqual(['105']);
    await expect(slot(page, '105')).toContainText('Sent 13:30');
  });

  test('says Sent only after the server does', async ({ page }) => {
    let answer;
    const gate = new Promise((resolve) => { answer = resolve; });
    await start(page, { answers: { 105: async () => { await gate; return { state: 'sent', link: CHAT_LINK }; } } });
    await slot(page, '105').locator('button').click();
    await pass(page, 9000);
    await expect(title(page)).toHaveText('Sending to Sanaa Fikry…');
    await expect(page.locator('#toast [data-undo]')).toHaveCount(0);
    await expect(slot(page, '105')).toHaveText('Sending…');
    answer();
    await expect(title(page)).toHaveText('Sent to Sanaa Fikry');
    await expect(slot(page, '105')).toContainText('Sent 13:30');
  });

  test('reads the store again after a result, and asks ClickUp nothing', async ({ page }) => {
    await start(page);
    await slot(page, '105').locator('button').click();
    await pass(page, 4000);
    await page.waitForLoadState('networkidle'); // the first load is over
    const asked = [];
    page.on('request', (request) => {
      const { pathname } = new URL(request.url());
      if (pathname.startsWith('/api/')) asked.push(pathname);
    });
    const read = page.waitForRequest((request) => request.url().endsWith('/api/store'));
    await pass(page, 1100);
    await expect(title(page)).toHaveText('Sent to Sanaa Fikry');
    await pass(page, 100);
    await read;
    await pass(page, 100);
    expect(asked).toEqual(['/api/message', '/api/store']);
  });

  test('a page that slept through the five seconds sends nothing when it wakes', async ({ page }) => {
    const { calls } = await start(page);
    await slot(page, '102').locator('button').click();
    await pass(page, 1000);
    await page.clock.fastForward('02:00:00');
    await expect(title(page)).toHaveText('Not sent: the page was closed or asleep');
    await expect(toast(page).locator('li')).toContainText('Nour Hamed');
    await expect(slot(page, '102')).toHaveText('Message');
    await pass(page, 10_000);
    expect(calls).toEqual([]);
  });

  test('a page closed while sending, opened later: not sure, and nothing is sent', async ({ page }) => {
    await page.addInitScript((began) => {
      const item = {
        kind: 'message', route: 'message', body: { user: '105', text: 'Hello' }, label: 'Sanaa Fikry', after: { person: '105' },
        id: 'closed-while-sending', state: 'calling', owner: 'closed-page', beat: 0, began,
      };
      localStorage.setItem('lh-outbox', JSON.stringify([item]));
    }, DEFAULT_NOW - 5 * 60_000);
    const { calls } = await start(page);
    await expect(title(page)).toHaveText('Not sure it was sent to Sanaa Fikry');
    await expect(slot(page, '105')).toContainText('Not sure 13:25');
    await pass(page, 10_000);
    expect(calls).toEqual([]);
  });

  test('the panel: same texts, the full name and photo beside Send, and typed text is kept until it is sent', async ({ page }) => {
    const { calls } = await start(page);
    const openPanel = async (id) => page.click(`.cd h3 button[data-open="${id}"]`);
    for (const [id, name, text] of [['102', 'Nour Hamed', NOT_STARTED], ['101', 'Nour Salem', BEHIND], ['105', 'Sanaa Fikry', CHECK]]) {
      await openPanel(id);
      await expect(page.locator('#nt')).toHaveValue(text);
      const beside = page.locator('#dlg .msg .to');
      await expect(beside).toContainText(name);
      await expect(beside.locator('.ph')).toHaveAttribute('title', name);
      await expect(beside.locator('[data-send]')).toBeVisible();
      await expect(beside).toContainText('Goes to your private ClickUp chat');
      await page.click('#dlg [data-close]');
    }
    await openPanel('108');
    await expect(page.locator('#dlg .msg')).toHaveCount(0);
    await page.click('#dlg [data-close]');

    const own = 'Own <i>words</i>';
    await openPanel('105');
    await page.fill('#nt', '   ');
    await page.click('#dlg [data-send]');
    await expect(page.locator('#nt')).toBeFocused();
    await expect(toast(page)).toBeHidden();
    await page.fill('#nt', own);
    await page.click('#dlg [data-send]');
    await expect(page.locator('dialog[open]')).toHaveCount(0);
    expect(await textIn(toast(page).locator('p').first())).toBe(own);
    await undo(page);
    await openPanel('105');
    await expect(page.locator('#nt')).toHaveValue(own);
    await page.click('#dlg [data-close]');

    // The card's button sends the usual text and leaves the typed one alone.
    await slot(page, '105').locator('button').click();
    expect(await textIn(toast(page).locator('p').first())).toBe(CHECK);
    await undo(page);
    await openPanel('105');
    await expect(page.locator('#nt')).toHaveValue(own);
    await page.click('#dlg [data-send]');
    await pass(page, 5100);
    await expect(title(page)).toHaveText('Sent to Sanaa Fikry');
    expect(calls.map((call) => call.text)).toEqual([own]);
    await pass(page, 2600);

    // "Message again" opens the box, with the usual text.
    await slot(page, '105').locator('button').click();
    await expect(page.locator('#nt')).toBeFocused();
    await expect(page.locator('#nt')).toHaveValue(CHECK);
    await expect(page.locator('#dlg .msg')).toContainText('Sent 13:30');
  });

  test('not started: the two texts take turns', async ({ page }) => {
    const { calls } = await start(page);
    await slot(page, '102').locator('button').click();
    await undo(page);
    await slot(page, '102').locator('button').click();
    await pass(page, 5100);
    await expect(slot(page, '102')).toContainText('Sent 13:30');
    expect(calls[0].text).toBe(NOT_STARTED);
    await page.reload();
    await settle(page);
    await slot(page, '102').locator('button').click();
    expect(await textIn(toast(page).locator('p').first())).toBe(NOT_STARTED_B);
  });

  test('a failure gives the reason and keeps the text, and Try again uses a new ID', async ({ page }) => {
    const { calls } = await start(page, {
      answers: { 105: (attempt) => (attempt === 1 ? { state: 'failed', code: 'clickup_down' } : { state: 'sent' }) },
    });
    await page.click('.cd h3 button[data-open="105"]');
    await page.fill('#nt', 'My words');
    await page.click('#dlg [data-send]');
    await pass(page, 5100);
    await expect(title(page)).toHaveText('Not sent to Sanaa Fikry');
    await expect(toast(page)).toHaveAttribute('role', 'alert');
    await expect(toast(page)).toContainText("ClickUp isn't answering. Your text is kept.");
    await expect(slot(page, '105')).toHaveText('Message');
    expect(await page.evaluate(() => localStorage.getItem('lh-draft-105'))).toBe('My words');
    await pass(page, 12_000);
    await expect(title(page)).toHaveText('Not sent to Sanaa Fikry');
    await page.click('#toast [data-again]');
    await expect(title(page)).toHaveText('Sending to Sanaa Fikry…');
    await pass(page, 5100);
    await expect(title(page)).toHaveText('Sent to Sanaa Fikry');
    expect(calls.map((call) => call.text)).toEqual(['My words', 'My words']);
    expect(calls[0].id).not.toBe(calls[1].id);
    expect(await page.evaluate(() => localStorage.getItem('lh-draft-105'))).toBeNull();
  });

  test('a refused key: no Try again, and Close puts it away', async ({ page }) => {
    await start(page, { answers: { 105: { state: 'failed', code: 'key_refused' } } });
    await slot(page, '105').locator('button').click();
    await pass(page, 5100);
    await expect(toast(page)).toContainText('ClickUp refused the key. Nothing was sent.');
    await expect(page.locator('#toast [data-again]')).toHaveCount(0);
    await page.click('#toast [data-hush]');
    await expect(toast(page)).toBeHidden();
  });

  test('not sure it was sent: links to the chat and is never sent again', async ({ page }) => {
    const { calls } = await start(page, { answers: { 105: { state: 'unknown', code: 'clickup_down', link: CHAT_LINK } } });
    await slot(page, '105').locator('button').click();
    await pass(page, 5100);
    await expect(title(page)).toHaveText('Not sure it was sent to Sanaa Fikry');
    await expect(page.locator('#toast a')).toHaveAttribute('href', CHAT_LINK);
    await expect(page.locator('#toast [data-again]')).toHaveCount(0);
    await page.click('#toast [data-hush]');
    await expect(slot(page, '105')).toContainText('Not sure 13:30');
    await page.reload();
    await settle(page);
    await pass(page, 12_000);
    await expect(toast(page)).toBeHidden();
    expect(calls).toHaveLength(1);
  });

  for (const [code, reason] of [
    ['clickup_down', "ClickUp isn't answering, so nothing can be sent."],
    ['key_refused', 'ClickUp refused the key, so nothing can be sent.'],
    ['signed_out', 'Sign in again to send messages.'],
    ['offline', "Lighthouse can't reach the server, so nothing can be sent."],
  ]) {
    test(`writing is off, with a reason, and typed text stays: ${code}`, async ({ page }) => {
      const fail = {};
      const { calls } = await start(page, { fail });
      for (const source of ALL_READS) fail[source] = code;
      const button = slot(page, '101').locator('button');
      await expect(async () => {
        await pass(page, 10_000);
        await expect(button).toHaveAttribute('title', reason, { timeout: 200 });
      }).toPass({ timeout: 20_000 });
      await expect(button).toHaveAttribute('aria-disabled', 'true');
      await button.click({ force: true });
      await expect(toast(page)).toBeHidden();
      await page.click('.cd h3 button[data-open="101"]');
      await expect(page.locator('#dlg .msg')).toContainText(reason);
      await page.fill('#nt', 'Kept');
      await page.click('#dlg [data-send]', { force: true });
      await expect(page.locator('#dlg[open]')).toBeVisible();
      await pass(page, 10_000);
      expect(calls).toEqual([]);
      expect(await page.evaluate(() => localStorage.getItem('lh-draft-101'))).toBe('Kept');
    });
  }
  test('writing goes off in the preview for several people too', async ({ page }) => {
    const fail = {};
    const { calls } = await start(page, { path: '/week', ready: '.wk', fail });
    await page.click('[data-bulk]');
    for (const source of ALL_READS) fail[source] = 'clickup_down';
    const send = page.locator('[data-bulkgo]');
    await expect(async () => {
      await pass(page, 10_000);
      await expect(send).toHaveAttribute('aria-disabled', 'true', { timeout: 200 });
    }).toPass({ timeout: 20_000 });
    await expect(page.locator('#tp')).toContainText("ClickUp isn't answering, so nothing can be sent.");
    await send.click({ force: true });
    await expect(page.locator('#tp[open]')).toBeVisible();
    await page.click('#tp .bt[data-close]');
    await expect(page.locator('[data-bulk]')).toHaveAttribute('aria-disabled', 'true');
    await pass(page, 10_000);
    expect(calls).toEqual([]);
  });

  test('without an Arabic name and form the text opens to be completed', async ({ page }) => {
    const { calls } = await start(page);
    await slot(page, '107').locator('button').click();
    await expect(page.locator('#dlh')).toHaveText('Mina Porter');
    await expect(page.locator('#nt')).toBeFocused();
    await expect(page.locator('#dlg .msg')).toContainText('Add their Arabic name and form in Settings');
    await expect(toast(page)).toBeHidden();
    await page.click('#dlg [data-send]');
    await expect(page.locator('#dlg[open]')).toBeVisible();
    await page.fill('#nt', 'مساء الفل يا مينا');
    await page.click('#dlg [data-send]');
    await pass(page, 5100);
    expect(calls).toMatchObject([{ user: '107', text: 'مساء الفل يا مينا' }]);
  });

  test('a stuck book: one assignee, two who asks, and none', async ({ page }) => {
    const { calls } = await start(page, { workspace: withStuckBooks });
    await openTabIfNarrow(page, 'stuck');
    const row = (name) => page.locator('.sb .rw', { hasText: name });

    const one = row('The Quiet Orchard');
    await one.locator('[data-mk] button').click();
    const text = await textIn(toast(page).locator('p').first());
    expect(text).toMatch(/^مساء الفل يا تيسا\nأخبار "The Quiet Orchard" إيه؟ بقاله .+ في in progress\n/);
    await expect(one).toContainText('Sending…');
    await undo(page);
    await expect(one.locator('[data-mk]')).toHaveText('Message');
    await one.locator('.wh').click();
    await expect(page.locator('#nt')).toHaveValue(text);
    await page.click('#dlg [data-close]');
    await one.locator('[data-mk] button').click();
    await pass(page, 5100);
    await expect(one).toContainText('Asked 13:30');
    await pass(page, 2600);
    await one.locator('[data-mk] button').click();
    await expect(page.locator('#nt')).toHaveValue(text);
    await expect(page.locator('#dlg .msg')).toContainText('Asked 13:30');
    await page.click('#dlg [data-close]');
    // Asking about a book is not the person's own message.
    await openTabIfNarrow(page, 'people');
    await expect(slot(page, '103')).toHaveText('Message');
    await openTabIfNarrow(page, 'stuck');

    const two = row('Paper Lighthouses');
    await two.locator('[data-mk] button').click();
    const who = two.getByRole('group', { name: 'Who gets the message?' });
    await expect(who.locator('[data-ask]')).toHaveText([/Nour Salem/, /Tessa Holt/]);
    await expect(toast(page)).toBeHidden();
    await who.locator('[data-ask="101"]').click();
    await expect(title(page)).toHaveText('Sending to Nour Salem…');
    await pass(page, 5100);
    await expect(two).toContainText('Asked 13:30');
    expect(calls.map((call) => call.user)).toEqual(['103', '101']);

    const none = row('Unclaimed Tides');
    await expect(none).toContainText('No one assigned');
    await expect(none.locator('.do button')).toHaveCount(0);
  });

  test('the toast can be pressed while the full list is open', async ({ page }) => {
    const { calls } = await start(page, { workspace: withStuckBooks, path: '/?list=stuck', ready: '#sl .rw' });
    const button = page.locator('#sl .rw', { hasText: 'The Quiet Orchard' }).locator('[data-mk] button');
    await button.click();
    await expect(page.locator('dialog[open] #toast')).toBeVisible();
    await undo(page);
    await expect(toast(page)).toBeHidden();
    await expect(button).toBeFocused();
    await pass(page, 10_000);
    expect(calls).toEqual([]);
  });

  test('several people: a preview, one message each, and Undo for all', async ({ page }) => {
    const { calls } = await start(page, { path: '/week', ready: '.wk' });
    await expect(page.locator('#bulk')).toHaveText('Message 2 behind');
    await page.click('[data-bulk]');
    await expect(page.locator('#tph')).toHaveText('Message 2 people behind');
    await expect(page.locator('#tp')).toContainText("Each text goes to that person's private ClickUp chat");
    const items = page.locator('#tp .bk2 li');
    await expect(items).toHaveCount(2);
    await expect(items.nth(0)).toContainText('Nour Salem');
    await expect(items.nth(0)).toContainText('6h behind');
    expect(await textIn(items.nth(0).locator('p'))).toBe(BEHIND);
    await expect(items.nth(1)).toContainText('Nour Hamed');
    await expect(items.locator('.ph')).toHaveCount(2);
    await expect(page.locator('[data-bulkgo]')).toHaveText('Send 2 messages');
    await page.click('#tp .bt[data-close]');
    await expect(toast(page)).toBeHidden();

    await page.click('[data-bulk]');
    await page.click('[data-bulkgo]');
    await expect(title(page)).toHaveText('Sending to Nour Salem and Nour Hamed…');
    await expect(toast(page)).toContainText('Everyone gets their own text.');
    await expect(page.locator('.wt')).toHaveCount(2);
    await expect(page.locator('[data-bulk]')).toHaveCount(0);
    await undo(page);
    await expect(page.locator('#bulk')).toHaveText('Message 2 behind');

    // Whoever got a message is left out.
    await slot(page, '102').locator('button').click();
    await pass(page, 5100);
    await expect(page.locator('#bulk')).toHaveText('Message 1 behind');
    await page.click('[data-bulk]');
    await expect(page.locator('#tph')).toHaveText('Message 1 person behind');
    await expect(page.locator('[data-bulkgo]')).toHaveText('Send message');
    await page.click('[data-bulkgo]');
    await pass(page, 5100);
    await expect(title(page)).toHaveText('Sent to Nour Salem');
    await expect(page.locator('[data-bulk]')).toHaveCount(0);
    expect(calls.map((call) => call.user)).toEqual(['102', '101']);
  });

  test('three people where one fails: the result names that one, and only that one is tried again', async ({ page }) => {
    const { calls } = await start(page, {
      path: '/week',
      ready: '.wk',
      workspace: withThreeBehind,
      answers: { 102: (attempt) => (attempt === 1 ? { state: 'failed', code: 'not_monitored' } : { state: 'sent' }) },
    });
    await page.click('[data-bulk]');
    await page.click('[data-bulkgo]');
    await pass(page, 5100);
    await expect(title(page)).toHaveText('Not sent to Nour Hamed');
    await expect(toast(page)).toContainText('Sent to Tessa Holt and Nour Salem.');
    await expect(slot(page, '101')).toContainText('Sent 13:30');
    await expect(slot(page, '102')).toHaveText('Message');
    expect(calls.map((call) => call.user).sort()).toEqual(['101', '102', '103']);
    expect(new Set(calls.map((call) => call.id)).size).toBe(3);
    await page.click('#toast [data-again]');
    await expect(title(page)).toHaveText('Sending to Nour Hamed…');
    await pass(page, 5100);
    await expect(title(page)).toHaveText('Sent to Nour Hamed');
    expect(calls).toHaveLength(4);
  });

  test('several people: someone without a name and form is not sent a half text', async ({ page }) => {
    const { calls } = await start(page, {
      path: '/week',
      ready: '.wk',
      workspace: (ws) => {
        withArabicNames(ws);
        ws.store.settings.people['102'].nameAr = '';
      },
    });
    await page.click('[data-bulk]');
    const half = page.locator('#tp .bk2 li', { hasText: 'Nour Hamed' });
    await expect(half).toContainText('Not included');
    await expect(page.locator('[data-bulkgo]')).toHaveText('Send message');
    await half.locator('button').click();
    await expect(page.locator('#dlh')).toHaveText('Nour Hamed');
    await expect(page.locator('#nt')).toBeFocused();
    await page.click('#dlg [data-close]');
    await page.click('[data-bulk]');
    await page.click('[data-bulkgo]');
    await pass(page, 5100);
    await expect(title(page)).toHaveText('Sent to Nour Salem');
    expect(calls.map((call) => call.user)).toEqual(['101']);
  });

  test('a page closed in the five seconds: the next opening asks, and sends nothing by itself', async ({ page }) => {
    const { calls } = await start(page);
    await slot(page, '105').locator('button').click();
    await slot(page, '106').locator('button').click();
    await pass(page, 3000);
    const ids = await page.evaluate(() => JSON.parse(localStorage.getItem('lh-outbox')).map((item) => item.id));
    await page.reload();
    await settle(page);
    await pass(page, 12_000);
    expect(calls).toEqual([]);
    await expect(title(page)).toHaveText('Not sent: the page was closed or asleep');
    const left = toast(page).locator('li');
    await expect(left).toHaveCount(2);
    await expect(left.nth(0)).toContainText('Sanaa Fikry');
    await expect(left.nth(0).locator('.ph')).toHaveCount(1);
    await left.nth(1).getByRole('button', { name: /Discard/ }).click();
    await expect(left).toHaveCount(1);
    await left.nth(0).getByRole('button', { name: /Send now/ }).click();
    await expect(title(page)).toHaveText('Sent to Sanaa Fikry');
    expect(calls).toMatchObject([{ user: '105', text: CHECK, id: ids[0] }]);
    await pass(page, 2600);
    await expect(toast(page)).toBeHidden();
    await page.reload();
    await settle(page);
    await expect(toast(page)).toBeHidden();
  });

  test('code in a text stays text', async ({ page }) => {
    await start(page, {
      workspace: (ws) => {
        withArabicNames(ws);
        ws.store.settings.texts.behind = { f: '<img src=x onerror=window.bad=1> {name} {nothing}', m: '' };
      },
    });
    await slot(page, '101').locator('button').click();
    await expect(toast(page).locator('p').first()).toHaveText('<img src=x onerror=window.bad=1> نور سالم {nothing}');
    await expect(toast(page).locator('p img')).toHaveCount(0);
    expect(await page.evaluate(() => window.bad)).toBeUndefined();
  });

  for (const size of SIZES) {
    for (const mode of ['dark', 'light']) {
      test(`fits and can be read at ${size.width}, ${mode}`, async ({ page }) => {
        mkdirSync(SHOTS_DIR, { recursive: true });
        await page.setViewportSize(size);
        await page.addInitScript((value) => localStorage.setItem('lh-mode', value), mode);
        await start(page, {
          workspace: withStuckBooks,
          answers: { 101: { state: 'unknown', code: 'clickup_down', link: CHAT_LINK }, 105: { state: 'failed', code: 'refused' } },
        });

        const check = async (name) => {
          const problems = await page.evaluate((isPhone) => {
            const found = [];
            const box = document.querySelector('#toast')?.getBoundingClientRect();
            if (box && (box.left < 0 || box.right > innerWidth || box.bottom > innerHeight || box.top < 0)) found.push('toast outside');
            if (document.documentElement.scrollWidth > innerWidth) found.push('page scrolls sideways');
            for (const el of document.querySelectorAll('#toast button, #toast a, .ask button, .msg .to button, #bulk button, #tp button')) {
              const r = el.getBoundingClientRect();
              if (r.width && isPhone && r.height < 44) found.push(`${el.textContent}: ${Math.round(r.height)} high`);
              if (r.width && el.scrollWidth > el.clientWidth + 1) found.push(`${el.textContent}: cut`);
            }
            return found;
          }, size.width === 390);
          expect(problems, name).toEqual([]);
          if (test.info().project.name === 'chromium') await page.screenshot({ path: join(SHOTS_DIR, `messages-${name}-${size.width}-${mode}.png`) });
        };

        await slot(page, '105').locator('button').click();
        await slot(page, '106').locator('button').click();
        await check('sending');
        await pass(page, 5100);
        await expect(title(page)).toHaveText('Not sent to Sanaa Fikry');
        await check('failed');
        await page.click('#toast [data-hush]');
        await slot(page, '101').locator('button').click();
        await pass(page, 5100);
        await expect(title(page)).toHaveText('Not sure it was sent to Nour Salem');
        const heading = await title(page).boundingBox();
        const chat = await page.locator('#toast a').boundingBox();
        expect(chat.y, 'the link is on its own line').toBeGreaterThanOrEqual(heading.y + heading.height - 1);
        await check('unknown');
        await page.click('#toast [data-hush]');

        await page.click('.cd h3 button[data-open="103"]');
        await check('panel');
        await page.click('#dlg [data-close]');

        await openTabIfNarrow(page, 'stuck');
        const two = page.locator('.sb .rw', { hasText: 'Paper Lighthouses' });
        await two.locator('[data-mk] button').click();
        await two.scrollIntoViewIfNeeded();
        await check('who');
        await two.locator('[data-ask="103"]').click();
        await page.reload();
        await settle(page, '.hero');
        await expect(title(page)).toHaveText('Not sent: the page was closed or asleep');
        await check('unsent');
        await page.getByRole('button', { name: /Discard/ }).click();

        await page.goto('/week');
        await settle(page, '.wk');
        await page.click('[data-bulk]');
        await check('bulk');
      });
    }
  }
});
