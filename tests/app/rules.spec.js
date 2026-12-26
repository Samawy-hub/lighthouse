import { test, expect } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { cairoMs, installFakeApi, startTimer } from './fake-api.js';
import { withRichBooks } from './data-books.js';
import { messageWrite, rulesServer, WED, withNewlyStuck, withRules, withTrial } from './data-rules.js';

const SHOTS_DIR = join(process.cwd(), 'test-results', 'shots');

const SIZES = [
  { width: 1440, height: 900 },
  { width: 820, height: 1180 },
  { width: 390, height: 844 },
];

const SUN = '2026-12-20';
const PREPARED = { mode: 'prepared' };
const AUTO = { mode: 'auto' };
const BEHIND = 'صباح الفل يا نور سالم\nناقصك ٤ ساعات في الأسبوع ده لحد دلوقتي\nلو فيه حاجة معطلاكي قوليلي نحلها سوا';
const TWO_BOOKS =
  'صباح الفل يا تيسا\n- "The Quiet Orchard": بقاله ٣ أيام في in progress\n- "دفتر البحر": بقاله ٣ أيام في in progress\nقوليلي وصلتي لفين، ولو مستنية حد عرفيني';
const BEHIND_RULE = { name: 'behind', day: WED, subject: SUN };

/** Waits until everything was read, then stops the page's clock: from here on time passes only with `pass`. */
async function settle(page, ready = '.cd') {
  await page.clock.resume();
  await expect(page.locator(ready).first()).toBeVisible();
  await page.waitForLoadState('networkidle');
  await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 2000);
  await page.waitForTimeout(50);
}

/** `time` is on Wednesday. `shared` is another page's server and store. */
async function start(page, { time = '11:05', path = '/', ready, workspace, answers, skip, fail, shared } = {}) {
  const at = cairoMs(WED, time);
  await page.clock.install({ time: at });
  let api = null;
  const serverNow = async () => (await page.evaluate(() => Date.now())) + (api?.workspace.serverAhead ?? 0);
  const server = shared?.server ?? rulesServer({ answers, skip, clock: serverNow });
  api = await installFakeApi(page, {
    now: at, workspace, fail, ...server.routes, ...(shared ? { '/api/store': shared.store } : {}),
  });
  await page.goto(path);
  await settle(page, ready);
  return { ...server, server, store: api.store, workspace: api.workspace };
}

/** In small steps, so that no request on its way is given up as too slow. */
async function pass(page, ms) {
  for (let left = ms; left > 0; left -= 10_000) {
    await page.clock.runFor(Math.min(left, 10_000));
    await page.waitForTimeout(100);
  }
}

const hide = (page) =>
  page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
  });

const ready = (page) => page.locator('#ready');
const coming = (page) => page.locator('#coming');
const row = (page, name) => ready(page).locator('.rq', { hasText: name });
const card = (page, id) => page.locator('.cd', { has: page.locator(`[data-open="${id}"]`) });
const toast = (page) => page.locator('#toast');
const title = (page) => page.locator('#toast b').first();
const press = (within, name) => within.getByRole('button', { name }).click();
const textIn = (locator) => locator.evaluate((el) => el.textContent);
const names = (list) => list.locator('.rq > div > b, li b').allTextContents();

test.describe('Ready to send', () => {
  test('nothing of the rules shows while they are off', async ({ page }) => {
    await start(page, { workspace: withRules({ behind: PREPARED }, (ws) => { ws.store.settings.rules.on = false; }) });
    await expect(ready(page)).toHaveCount(0);
    await expect(coming(page)).toHaveCount(0);
    await expect(page.getByRole('button', { name: /Skip today/ })).toHaveCount(0);
  });

  test('behind is ready from 11:00 and not before, and goes with its rule after five seconds', async ({ page }) => {
    const { messages } = await start(page, { time: '10:58', workspace: withRules({ behind: PREPARED }) });
    await expect(ready(page)).toHaveCount(0);
    await pass(page, 150_000);
    await expect(row(page, 'Nour Salem')).toContainText('4h 30m behind this week');
    expect(await names(ready(page))).toEqual(['Nour Salem', 'Nour Hamed']);
    expect(await textIn(row(page, 'Nour Salem').locator('p[dir]'))).toBe(BEHIND);

    await press(row(page, 'Nour Salem'), 'Send to Nour Salem');
    await expect(title(page)).toHaveText('Sending to Nour Salem…');
    await expect(row(page, 'Nour Salem')).toContainText('Sending…');
    await pass(page, 4900);
    expect(messages()).toEqual([]);
    await pass(page, 200);
    await expect(title(page)).toHaveText('Sent to Nour Salem');
    expect(messages()).toMatchObject([{ user: '101', text: BEHIND, rule: BEHIND_RULE }]);
    await expect(row(page, 'Nour Salem')).toHaveCount(0);
    await expect(row(page, 'Nour Hamed')).toHaveCount(1);
    await expect(card(page, '101')).toContainText('Sent 11:');
    await page.reload();
    await settle(page);
    expect(await names(ready(page))).toEqual(['Nour Hamed']);
  });

  test('Undo brings it back, and the text can be edited first', async ({ page }) => {
    const { messages } = await start(page, { workspace: withRules({ behind: PREPARED }) });
    const nour = row(page, 'Nour Salem');
    await press(nour, 'Send to Nour Salem');
    await page.click('#toast [data-undo]');
    await expect(nour.getByRole('button', { name: 'Send to Nour Salem' })).toBeVisible();

    await press(nour, 'Edit the text to Nour Salem');
    const box = nour.getByRole('textbox', { name: 'Message to Nour Salem' });
    await expect(box).toBeFocused();
    await expect(box).toHaveValue(BEHIND);
    await box.fill('   ');
    await press(nour, 'Send to Nour Salem');
    await expect(toast(page)).toBeHidden();
    await box.fill('نص جديد');
    await press(nour, 'Send to Nour Salem');
    await pass(page, 5100);
    expect(messages()).toMatchObject([{ user: '101', text: 'نص جديد', rule: BEHIND_RULE }]);
  });

  test('Skip is for this rule today, and a skip that failed says so', async ({ page }) => {
    let isDown = true;
    const { skips } = await start(page, { workspace: withRules({ behind: PREPARED }), skip: () => isDown });
    const nour = row(page, 'Nour Salem');
    await press(nour, /^Skip/);
    await expect(nour.getByRole('alert')).toHaveText('Not skipped. Try again.');
    isDown = false;
    await press(nour, /^Skip/);
    await expect(nour).toHaveCount(0);
    expect(skips().at(-1)).toEqual({ user: '101', day: WED, rule: 'behind' });
    await expect(page.locator('#rdh')).toBeFocused();
    await expect(card(page, '101')).not.toContainText('Skipped today');
  });

  test('a person who may not be written to has the reason and no Send', async ({ page }) => {
    const seenOn = (day) => messageWrite('102', { rule: 'seen', at: cairoMs(day, '10:30') });
    await start(page, {
      workspace: withRules({ behind: { ...PREPARED, over: 60 } }, (ws) => {
        ws.store.writes = [messageWrite('101'), seenOn(SUN), seenOn('2026-12-21')];
        ws.entries = ws.entries.filter((entry) => String(entry.user.id) !== '107');
      }),
    });
    await expect(row(page, 'Nour Salem')).toContainText('Already written to today');
    await expect(row(page, 'Nour Hamed')).toContainText('Two messages this week. Better to talk in person');
    await expect(row(page, 'Mina Porter')).toContainText('Needs an Arabic name and form');
    await expect(ready(page).getByRole('button', { name: /^(Send|Edit)/ })).toHaveCount(0);
    await press(row(page, 'Mina Porter'), 'Open Settings');
    await expect(page.locator('#app .bar h2')).toHaveText('Settings');
  });

  test('after 15:00 nothing can be sent any more', async ({ page }) => {
    await start(page, { time: '15:05', workspace: withRules({ behind: PREPARED }) });
    await expect(row(page, 'Nour Salem')).toContainText('Rules write between 10:00 and 15:00');
    await expect(ready(page).getByRole('button', { name: /^Send/ })).toHaveCount(0);
  });

  test('two stuck books of one person are one message, and a shared book asks who', async ({ page }) => {
    const { messages } = await start(page, { workspace: withRules({ stuck: PREPARED }, withNewlyStuck) });
    const tessa = row(page, 'Tessa Holt');
    await expect(tessa).toHaveCount(1);
    expect(await textIn(tessa.locator('p[dir]').last())).toBe(TWO_BOOKS);
    const shared = row(page, 'Paper Lighthouses');
    await expect(shared).toContainText('Choose who');
    await expect(shared.getByRole('button', { name: /^Send/ })).toHaveCount(0);
    await press(shared, 'Sanaa Fikry');
    const sanaa = row(page, 'Sanaa Fikry');
    await expect(sanaa).toContainText('Paper Lighthouses');
    await expect(sanaa.getByRole('button', { name: 'Send to Sanaa Fikry' })).toBeFocused();
    await press(sanaa, 'Send to Sanaa Fikry');
    await pass(page, 5100);
    expect(messages()).toMatchObject([{ user: '105', rule: { name: 'stuck', day: WED, subject: WED } }]);
    expect(messages()[0].text).toContain('"Paper Lighthouses"');
  });

  test('hours or books that did not load are not known, and prepare nothing', async ({ page }) => {
    const fail = { older: 'clickup_down', books: 'clickup_down' };
    await start(page, { fail, workspace: withRules({ behind: PREPARED, stuck: PREPARED }, withNewlyStuck) });
    await expect(ready(page)).toContainText("Behind: not known. Earlier hours didn't load.");
    await expect(ready(page)).toContainText("Stuck: not known. Books didn't load.");
    await expect(ready(page).locator('.rq')).toHaveCount(0);
  });

  test('not started, prepared: from 10:30, for who has not', async ({ page }) => {
    const { messages } = await start(page, { time: '10:35', workspace: withRules({ seen: PREPARED }) });
    await expect(row(page, 'Tessa Holt')).toContainText('Not started today');
    await expect(row(page, 'Eliot Marsh')).toHaveCount(0);
    await press(row(page, 'Tessa Holt'), 'Send to Tessa Holt');
    await pass(page, 5100);
    expect(messages()).toMatchObject([{ user: '103', rule: { name: 'seen', day: WED, subject: WED } }]);
  });

  test('a rule that did not run says so, unless the server noted a run', async ({ page }) => {
    const run = (last_ok) => (ws) => { ws.store.jobs.push({ name: 'rule:unexplained', last_ok, last_error: null }); };
    await start(page, { time: '13:00', workspace: withRules({ seen: AUTO, unexplained: AUTO }, run(cairoMs(WED, '11:00'))) });
    await expect(ready(page)).toContainText('Not started: did not run at 10:30');
    await expect(ready(page)).not.toContainText('did not run at 11:00');
  });
});

test.describe('What is coming', () => {
  test('before 10:30 it names who has not started, and Cancel stops that rule for them', async ({ page }) => {
    const { skips } = await start(page, { time: '09:30', workspace: withRules({ seen: AUTO }) });
    const lines = coming(page).locator('li');
    await expect(lines).toHaveCount(6); // everybody but Mina Porter, without a form, and Eliot Marsh, on leave
    const tessa = lines.filter({ hasText: 'Tessa Holt' });
    await expect(tessa).toContainText('10:30');
    await expect(tessa).toContainText('Not started');
    await press(tessa, 'Cancel the message to Tessa Holt');
    await expect(lines).toHaveCount(5);
    await expect(tessa).toHaveCount(0);
    expect(skips()).toEqual([{ user: '103', day: WED, rule: 'seen' }]);
    await expect(page.locator('#cmh')).toBeFocused();
  });

  test('Skip today hides the person from both lists, and the card says so', async ({ page }) => {
    const { skips } = await start(page, { time: '10:10', workspace: withRules({ seen: AUTO, behind: { ...PREPARED, at: 600 } }) });
    await expect(ready(page)).toContainText('Nour Salem');
    await expect(coming(page)).toContainText('Tessa Holt');
    await press(card(page, '101'), /Skip today/);
    await expect(card(page, '101')).toContainText('Skipped today');
    await expect(ready(page)).not.toContainText('Nour Salem');
    await press(card(page, '103'), /Skip today/);
    await expect(coming(page)).not.toContainText('Tessa Holt');
    expect(skips()).toEqual([{ user: '101', day: WED }, { user: '103', day: WED }]);
  });
});

test.describe('A trial', () => {
  test('goes to the lead only, and nothing says it went to the member', async ({ page }) => {
    const { sent } = await start(page, { workspace: withRules({ behind: PREPARED }, withTrial('behind')) });
    await expect(ready(page)).toContainText('To you only today');
    await press(row(page, 'Nour Salem'), 'Send to you only, about Nour Salem');
    await expect(title(page)).toHaveText('Sending to you only, first day…');
    await pass(page, 5100);
    await expect(title(page)).toHaveText('Sent to you only, first day');
    await expect(toast(page)).toContainText('Meant for Nour Salem');
    await expect(card(page, '101')).toContainText('Sent to you only');
    await expect(page.locator('body')).not.toContainText('Sent to Nour Salem');
    await expect(row(page, 'Nour Salem')).toHaveCount(0);
    expect(sent).toEqual([`trial-rule-behind-101-${WED}-${SUN}`]);
  });
});

test.describe('By itself', () => {
  test('sends at its time without five seconds, once, on any screen', async ({ page }) => {
    const { messages, sent } = await start(page, {
      time: '10:58', path: '/settings', ready: '#n-goal', workspace: withRules({ behind: AUTO }),
    });
    await pass(page, 50_000);
    expect(messages()).toEqual([]);
    await pass(page, 100_000);
    await expect.poll(() => messages().map((body) => body.user)).toEqual(['101', '102']);
    expect(messages()[0]).toMatchObject({ text: BEHIND, rule: BEHIND_RULE });
    await pass(page, 180_000);
    expect(sent).toHaveLength(2);
    expect(messages()).toHaveLength(2);
    await page.reload();
    await settle(page, '#n-goal');
    await pass(page, 60_000);
    expect(messages()).toHaveLength(2);
  });

  test.describe('hidden since 08:30, so at 11:00 all it knows is old', () => {
    /** Hides the page at 08:30, then `change` is what happens in ClickUp, and it is 10:58. */
    async function startHidden(page, change) {
      const fail = {};
      const all = await start(page, { time: '08:30', fail, workspace: withRules({ behind: AUTO }) });
      await hide(page);
      change(all.workspace, fail);
      await page.clock.fastForward('02:28:00');
      expect(all.messages()).toEqual([]);
      return all;
    }
    const isOf = (user, day) => (entry) => String(entry.user.id) === user && Number(entry.start) >= cairoMs(day);
    const users = (messages) => messages().map((body) => body.user);

    test('who is no longer behind gets nothing', async ({ page }) => {
      const { messages } = await startHidden(page, (ws) => {
        const start = cairoMs('2026-12-22', '15:00');
        ws.entries.push({
          id: 'added', user: { id: 101 }, start: String(start), end: String(start + 5 * 3_600_000), duration: String(5 * 3_600_000), task: null,
        });
      });
      await pass(page, 600_000);
      expect(users(messages)).toEqual(['102']); // still behind, so the page did read and send
    });

    test('who is still behind gets it once, with the new hours', async ({ page }) => {
      const { messages } = await startHidden(page, (ws) => {
        ws.entries = ws.entries.filter((entry) => !isOf('101', '2026-12-22')(entry));
      });
      await pass(page, 600_000);
      expect(users(messages)).toEqual(['101', '102']);
      expect(messages()[0]).toMatchObject({ text: BEHIND.replace('٤', '٩'), rule: BEHIND_RULE });
    });

    test('nothing goes when the reading fails', async ({ page }) => {
      const { messages } = await startHidden(page, (_ws, fail) => { fail.older = 'clickup_down'; });
      await pass(page, 600_000);
      expect(messages()).toEqual([]);
    });

    test('a device clock that is put back an hour meanwhile does not stop the reading', async ({ page }) => {
      let failing;
      const { messages, workspace } = await startHidden(page, (_ws, fail) => {
        failing = fail;
        fail.older = 'clickup_down';
      });
      await pass(page, 180_000); // it read at 11:00, in vain
      await page.clock.setSystemTime((await page.evaluate(() => Date.now())) - 3_600_000);
      workspace.serverAhead = 3_600_000;
      await pass(page, 20_000);
      delete failing.older;
      await pass(page, 480_000);
      expect(users(messages)).toEqual(['101', '102']);
    });

    test('who is behind only in the new answer gets it', async ({ page }) => {
      const { messages } = await startHidden(page, (ws) => {
        ws.entries = ws.entries.filter((entry) => !isOf('103', SUN)(entry));
      });
      await pass(page, 600_000);
      expect(users(messages)).toEqual(['101', '102', '103']);
    });
  });

  test('hidden for 2 minutes: whose running timer has made up for it since gets nothing', async ({ page }) => {
    const { messages } = await start(page, {
      time: '10:58',
      workspace: withRules({ behind: AUTO }, (ws) => {
        // 3h 1m of the week left at 10:58 and 2h 59m at 11:00: the rule writes from 3h. The hours of today are invented for that.
        for (const [i, minutes] of [250, 250, 251].entries()) {
          const from = cairoMs(WED, '04:00');
          ws.entries.push({
            id: `today_${i}`, user: { id: 101 }, start: String(from), end: String(from + minutes * 60_000), duration: String(minutes * 60_000), task: null,
          });
        }
        startTimer(ws, '101', cairoMs(WED, '10:00'), null);
      }),
    });
    await hide(page);
    await pass(page, 180_000);
    expect(messages().map((body) => body.user)).toEqual(['102']); // so the rule did run
  });

  test('what another device already sent has no toast, and its row says why', async ({ page }) => {
    const { messages } = await start(page, {
      workspace: withRules({ behind: AUTO }),
      answers: { 101: { status: 400, error: { code: 'refused', why: 'today' } }, 102: { status: 400, error: { code: 'refused', why: 'today' } } },
    });
    await expect.poll(() => messages().length).toBe(2);
    await expect(row(page, 'Nour Salem')).toContainText('Already written to today');
    await expect(toast(page)).toHaveCount(0);
  });

  test('sends nothing when the page opens after the 45 minutes, and says it did not run', async ({ page }) => {
    const { messages } = await start(page, { time: '11:46', workspace: withRules({ behind: AUTO }) });
    await expect(ready(page)).toContainText('Behind: did not run at 11:00');
    await pass(page, 70_000);
    expect(messages()).toEqual([]);
    await expect(ready(page).locator('.rq')).toHaveCount(0);
  });

  test('hours added for yesterday a few minutes ago count, although the earlier hours are read once an hour', async ({ page }) => {
    const { messages, workspace } = await start(page, { time: '10:50', workspace: withRules({ behind: AUTO }) });
    const from = cairoMs('2026-12-22', '15:00');
    workspace.entries.push({
      id: 'added', user: { id: 101 }, start: String(from), end: String(from + 5 * 3_600_000), duration: String(5 * 3_600_000), task: null,
    });
    await pass(page, 660_000);
    expect(messages().map((body) => body.user)).toEqual(['102']); // so the rule did run
  });

  test('when the new read of the earlier hours fails nothing goes, and it is not asked again and again', async ({ page }) => {
    const fail = {};
    let reads = 0;
    const { messages } = await start(page, { time: '10:52', fail, workspace: withRules({ behind: AUTO }) });
    page.on('request', (one) => {
      if (new URL(one.url()).pathname === '/api/read/entries') reads += 1;
    });
    fail.older = 'clickup_down';
    await pass(page, 1_080_000); // until 11:10
    expect(messages()).toEqual([]);
    expect(reads).toBeGreaterThan(0);
    expect(reads).toBeLessThanOrEqual(4); // each wait after a failure is twice as long
    delete fail.older;
    await pass(page, 310_000);
    expect(messages().map((body) => body.user)).toEqual(['101', '102']);
  });

  test('Stuck sends nothing while the projects, where due dates come from, are not known', async ({ page }) => {
    const { messages } = await start(page, { fail: { projects: 'clickup_down' }, workspace: withRules({ stuck: AUTO }, withNewlyStuck) });
    await pass(page, 40_000);
    expect(messages()).toEqual([]);
    await expect(ready(page)).toContainText("Stuck: not known. Projects didn't load.");
  });

  test('sends nothing when the hours did not load', async ({ page }) => {
    const { messages } = await start(page, { fail: { older: 'clickup_down' }, workspace: withRules({ behind: AUTO }) });
    await pass(page, 40_000);
    expect(messages()).toEqual([]);
    await expect(ready(page)).toContainText('Behind: not known.');
  });

  test('what was left unsent today waits for the lead', async ({ page }) => {
    const left = {
      id: 'left', kind: 'message', route: 'message', label: 'Nour Salem', state: 'unsent', owner: 'closed', beat: 0,
      body: { user: '101', text: BEHIND, rule: BEHIND_RULE }, after: { person: '101', rule: 'behind' },
    };
    await page.addInitScript((item) => localStorage.setItem('lh-outbox', JSON.stringify([item])), left);
    const { messages } = await start(page, { workspace: withRules({ behind: AUTO }) });
    await expect.poll(() => messages().map((body) => body.user)).toContain('102');
    await pass(page, 60_000);
    expect(messages().map((body) => body.user)).toEqual(['102']);
    await expect(toast(page).getByRole('button', { name: 'Send now to Nour Salem' })).toBeVisible();
  });

  test('a book of two people goes to nobody by itself', async ({ page }) => {
    const { messages } = await start(page, { workspace: withRules({ stuck: AUTO }, withNewlyStuck) });
    await expect.poll(() => messages().map((body) => body.user)).toEqual(['103']);
    await expect(row(page, 'Paper Lighthouses')).toContainText('Choose who');
  });

  test('not sure, or refused: shown, and never tried again', async ({ page }) => {
    const { messages } = await start(page, {
      workspace: withRules({ behind: AUTO }),
      answers: {
        101: { state: 'unknown', code: 'clickup_down', isLost: true },
        102: { status: 400, error: { code: 'refused', why: 'off' } },
      },
    });
    await expect(row(page, 'Nour Salem')).toContainText('Not sure it was sent');
    await expect(row(page, 'Nour Salem').getByRole('button', { name: /^Send/ })).toHaveCount(0);
    await expect(row(page, 'Nour Hamed')).toContainText('This rule is switched off');
    await expect(toast(page)).toContainText('Not sent to Nour Hamed');
    await expect(toast(page).locator('[data-again]')).toHaveCount(0);
    await pass(page, 180_000);
    expect(messages()).toHaveLength(2);
  });

  test('two open pages send once', async ({ page, context }) => {
    const first = await start(page, { time: '10:58', workspace: withRules({ behind: AUTO }) });
    const other = await context.newPage();
    await start(other, { time: '10:58', workspace: withRules({ behind: AUTO }), shared: first });
    await Promise.all([pass(page, 150_000), pass(other, 150_000)]);
    await expect.poll(() => first.sent.length).toBe(2);
    await Promise.all([pass(page, 120_000), pass(other, 120_000)]);
    expect([...first.sent].sort()).toEqual(['101', '102'].map((user) => `rule-behind-${user}-${WED}-${SUN}`));
    expect(first.store.writes).toHaveLength(2);
  });
});

test.describe('What the server decides', () => {
  const REASONS = {
    day: 'This message is from another day.',
    hidden: 'This person is hidden in Settings.',
    off: 'This rule is switched off, or it is not its time.',
    missed: 'More than 45 minutes late, so it is skipped.',
    asked: 'This day was already asked about.',
    dismissed: 'This day was dismissed.',
    not_needed: 'Not needed any more: there are hours or leave now.',
    skipped: 'Skipped today.',
    today: 'Already written to today.',
    week: 'Two messages this week. Better to talk in person.',
    form: 'Needs an Arabic name and form.',
    hours: 'Rules write between 10:00 and 15:00.',
  };

  test('each refusal has its plain sentence, and no Try again', async ({ page }) => {
    test.slow(); // twelve reloads
    let why;
    await start(page, {
      workspace: withRules({ behind: PREPARED }),
      answers: { 101: () => ({ status: 400, error: { code: 'refused', why } }) },
    });
    for (const [code, sentence] of Object.entries(REASONS)) {
      why = code;
      await press(row(page, 'Nour Salem'), 'Send to Nour Salem');
      await pass(page, 5100);
      await expect(title(page)).toHaveText('Not sent to Nour Salem');
      await expect(toast(page)).toContainText(`${sentence} Nothing was sent.`);
      await expect(toast(page).locator('[data-again]')).toHaveCount(0);
      await page.click('#toast [data-hush]');
      await page.reload(); // a refused message is not offered again until then
      await settle(page);
    }
  });

  test('a failed read on the server sent nothing, and it can be pressed again', async ({ page }) => {
    const { sent } = await start(page, {
      workspace: withRules({ behind: PREPARED }),
      answers: { 101: (attempt) => (attempt === 1 ? { state: 'failed', code: 'clickup_down', isLost: true } : {}) },
    });
    await press(row(page, 'Nour Salem'), 'Send to Nour Salem');
    await pass(page, 5100);
    await expect(toast(page)).toContainText("ClickUp isn't answering. Nothing was sent.");
    await page.click('#toast [data-hush]');
    await press(row(page, 'Nour Salem'), 'Send to Nour Salem');
    await pass(page, 5100);
    await expect(title(page)).toHaveText('Sent to Nour Salem');
    expect(sent).toHaveLength(1);
  });

  test('a rule message left unsent: today it can go, on a later day only Discard', async ({ page }) => {
    const left = (id, name, day) => ({
      id, kind: 'message', route: 'message', label: name, state: 'unsent', owner: 'closed', beat: 0,
      body: { user: id, text: `نص ${name}`, rule: { name: 'behind', day, subject: day } },
      after: { person: id, rule: 'behind' },
    });
    const items = [left('101', 'Nour Salem', '2026-12-16'), left('102', 'Nour Hamed', WED)];
    await page.addInitScript((list) => localStorage.setItem('lh-outbox', JSON.stringify(list)), items);
    await start(page, { workspace: withRules({}) });
    const old = toast(page).locator('li', { hasText: 'Nour Salem' });
    await expect(old).toContainText('From Wed 16 Dec, so it can no longer be sent.');
    await expect(old.getByRole('button')).toHaveText(['Discard']);
    await expect(toast(page).locator('li', { hasText: 'Nour Hamed' }).getByRole('button')).toHaveText(['Send now', 'Discard']);
    await old.getByRole('button').click();
    await expect(old).toHaveCount(0);
  });
});

test.describe('The Rules box', () => {
  const box = (page) => page.locator('#b-rules');
  const rule = (page, name) => box(page).locator('.fr', { has: page.getByText(name, { exact: true }) });
  const openBox = (page, options) => start(page, { path: '/settings', ready: '#b-rules', ...options });

  test('the rules in their order, all off, and turning one on says who gets the first day', async ({ page }) => {
    const { saves } = await openBox(page, {
      workspace: (ws) => { ws.store.trials = []; },
    });
    await expect(box(page).locator('.fr .lbl > b')).toHaveText([
      'All rules', 'Not started', 'Unexplained day', 'Behind', 'Stuck', 'Waiting for you',
    ]);
    for (const one of await box(page).getByRole('switch').all()) await expect(one).toHaveAttribute('aria-checked', 'false');
    await expect(box(page)).not.toContainText('First day');

    await rule(page, 'Behind').getByRole('switch').click();
    await expect(rule(page, 'Behind')).toContainText('First day: to you only');
    await rule(page, 'All rules').getByRole('switch').click();
    await expect(rule(page, 'Behind')).toContainText('First day: to you only, Thu 24 Dec');
    expect(saves.at(-1).settings.rules).toMatchObject({ on: true, behind: { on: true }, seen: { on: false } });
    await expect(page.locator('dialog[open]')).toHaveCount(0);
  });

  test('the time, the way of sending and the hours of Behind', async ({ page }) => {
    const { saves } = await openBox(page, { workspace: withRules({ behind: PREPARED }) });
    const behind = rule(page, 'Behind');
    const times = await behind.getByRole('combobox', { name: 'Behind, time' }).locator('option').allTextContents();
    expect([times[0], times.at(-1)]).toEqual(['10:00', '14:15']);
    await expect(behind).not.toContainText('Only while this page is open');
    await behind.getByRole('combobox', { name: 'Behind, time' }).selectOption('690');
    await behind.getByRole('combobox', { name: 'Behind, way of sending' }).selectOption('auto');
    await expect(behind).toContainText('Only while this page is open');
    await page.fill('#n-over', '4.5');
    await page.press('#n-over', 'Tab');
    await expect.poll(() => saves.at(-1)?.settings.rules.behind).toMatchObject({ at: 690, mode: 'auto', over: 270 });
    await page.fill('#n-over', '0');
    await page.press('#n-over', 'Tab');
    await expect(behind.getByRole('alert')).toBeVisible();
    expect(saves.at(-1).settings.rules.behind.over).toBe(270);
    await expect(rule(page, 'Waiting for you').getByRole('combobox')).toHaveCount(1);
    await expect(rule(page, 'Not started')).not.toContainText('Only while this page is open');
  });
});

test.describe('A rule that ran says nothing about recording', () => {
  const onlyRulesRan = (ws) => {
    ws.store.jobs = [
      { name: 'actions:cover', last_ok: ws.now - 5 * 3_600_000, last_error: null },
      { name: 'rule:seen', last_ok: ws.now - 60_000, last_error: null },
    ];
  };

  test('Last recording in Settings', async ({ page }) => {
    await start(page, { time: '11:05', path: '/settings', ready: '#lastrun', workspace: onlyRulesRan });
    await expect(page.locator('#lastrun')).toHaveText('6:05');
    await expect(page.locator('#lastrun')).toHaveClass(/\bbad\b/);
  });

  test('the note of the services list', async ({ page }) => {
    await start(page, {
      path: '/?list=services',
      ready: '#tp[open]',
      workspace: (ws) => {
        withRichBooks(ws);
        ws.store.jobs = [{ name: 'rule:seen', last_ok: ws.now - 60_000, last_error: null }];
      },
    });
    await expect(page.locator('#tp .sv-rec')).toContainText("Waiting times haven't been recorded yet.");
  });
});

for (const size of SIZES) {
  for (const mode of ['dark', 'light']) {
    test(`the rules fit and can be read at ${size.width}, ${mode}`, async ({ page }) => {
      mkdirSync(SHOTS_DIR, { recursive: true });
      await page.setViewportSize(size);
      await page.addInitScript((value) => localStorage.setItem('lh-mode', value), mode);
      const rules = { behind: { ...PREPARED, at: 600 }, stuck: { ...PREPARED, at: 600 }, unexplained: AUTO };
      await start(page, {
        time: '10:20',
        workspace: withRules(rules, (ws) => {
          withNewlyStuck(ws);
          withTrial('stuck')(ws);
          ws.store.writes = [messageWrite('102')];
          ws.entries = ws.entries.filter(
            (entry) => !(['104', '106'].includes(String(entry.user.id)) && Number(entry.start) > cairoMs('2026-12-22')),
          );
        }),
      });

      const check = async (name, where) => {
        const problems = await page.evaluate(({ isPhone, where }) => {
          const found = [];
          if (document.documentElement.scrollWidth > innerWidth) found.push('page scrolls sideways');
          const canvas = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
          const rgb = (color) => {
            canvas.clearRect(0, 0, 1, 1);
            canvas.fillStyle = color;
            canvas.fillRect(0, 0, 1, 1);
            return [...canvas.getImageData(0, 0, 1, 1).data];
          };
          const light = ([r, g, b]) => {
            const [x, y, z] = [r, g, b].map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
            return 0.2126 * x + 0.7152 * y + 0.0722 * z;
          };
          for (const el of document.querySelectorAll(where)) {
            const r = el.getBoundingClientRect();
            if (!r.width) continue;
            const words = el.textContent.trim().slice(0, 30);
            if (isPhone && el.matches('button, select, input') && r.height < 44) found.push(`${words}: ${Math.round(r.height)} high`);
            if (el.matches('button') && el.scrollWidth > el.clientWidth + 1) found.push(`${words}: cut`);
            if (![...el.childNodes].some((node) => node.nodeType === 3 && node.data.trim())) continue;
            let under = el;
            while (under && rgb(getComputedStyle(under).backgroundColor)[3] < 255) under = under.parentElement;
            const [a, b] = [light(rgb(getComputedStyle(el).color)), light(rgb(getComputedStyle(under).backgroundColor))];
            const contrast = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
            if (contrast < 4.5) found.push(`${words}: contrast ${contrast.toFixed(2)}`);
          }
          return found;
        }, { isPhone: size.width === 390, where });
        expect(problems, name).toEqual([]);
        if (test.info().project.name === 'chromium') await page.screenshot({ path: join(SHOTS_DIR, `rules-${name}-${size.width}-${mode}.png`), fullPage: true });
      };

      await expect(ready(page)).toBeVisible();
      await expect(coming(page)).toBeVisible();
      await check('today', '#ready *, #coming *, [data-sk] *');
      await press(row(page, 'Nour Salem').first(), 'Edit the text to Nour Salem');
      await check('edit', '#ready *');
      await page.goto('/settings');
      await settle(page, '#b-rules');
      await check('box', '#b-rules *');
    });
  }
}
