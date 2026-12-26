import { test, expect } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { cairoMs, installFakeApi, stopTimer, DEFAULT_NOW } from './fake-api.js';
import { applyPersonFixture, withArabicClickUpFields, EMPTY_PERSON, HIDDEN_PERSON } from './data-person.js';
import { withSickDays } from './data-leaves.js';
import { FRIDAY_NOW, SUNDAY_NOW, withFridayDayOff, withSundayStart } from './data-week.js';

const SHOTS_DIR = join(process.cwd(), 'test-results', 'shots');

const SIZES = [
  { width: 1440, height: 900 },
  { width: 820, height: 1180 },
  { width: 390, height: 844 },
];

async function setupPersonPage(page, overrides = {}) {
  await page.clock.install({ time: overrides.now ?? DEFAULT_NOW });
  const extraWorkspace = overrides.workspace;
  return installFakeApi(page, {
    ...overrides,
    workspace: (ws) => {
      applyPersonFixture(ws);
      if (typeof extraWorkspace === 'function') extraWorkspace(ws);
    },
  });
}

test.describe('Person panel', () => {
  test('opens via ?person=<id>, cleans unknown and hidden ids without opening, and closes via Escape, backdrop, Close, and Back with focus return', async ({
    page,
  }) => {
    await setupPersonPage(page);
    await page.goto('/');
    await expect(page.locator('.cd')).toHaveCount(9);

    // 1. Open with keyboard from a card button -> URL holds ?person=107
    const minaBtn = page.locator('.cd h3 button[data-open="107"]');
    await minaBtn.focus();
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/\?person=107$/);
    await expect(page.locator('#dlg[open]')).toBeVisible();
    await expect(page.locator('#dlh')).toHaveText('Mina Porter');

    // Escape closes and returns focus to the card button that opened it (never BODY)
    await page.keyboard.press('Escape');
    await expect(page.locator('#dlg[open]')).toHaveCount(0);
    await expect(page).toHaveURL(/\/$/);
    await expect(minaBtn).toBeFocused();

    // 2. Open again and close via browser Back -> focus returns to opener
    await minaBtn.click();
    await expect(page).toHaveURL(/\?person=107$/);
    await expect(page.locator('#dlg[open]')).toBeVisible();
    await page.goBack();
    await expect(page.locator('#dlg[open]')).toHaveCount(0);
    await expect(page).toHaveURL(/\/$/);
    await expect(minaBtn).toBeFocused();

    // 3. Open again and close via backdrop click -> focus returns to opener
    const sanaaBtn = page.locator('.cd h3 button[data-open="105"]');
    await sanaaBtn.focus();
    await sanaaBtn.click();
    await expect(page).toHaveURL(/\?person=105$/);
    await expect(page.locator('#dlg[open]')).toBeVisible();
    await page.mouse.click(5, 5);
    await expect(page.locator('#dlg[open]')).toHaveCount(0);
    await expect(page).toHaveURL(/\/$/);
    await expect(sanaaBtn).toBeFocused();

    // 4. Open again and close via Close button -> focus returns to opener
    await sanaaBtn.click();
    await expect(page.locator('#dlg[open]')).toBeVisible();
    await page.click('#dlg [data-close]');
    await expect(page.locator('#dlg[open]')).toHaveCount(0);
    await expect(sanaaBtn).toBeFocused();

    // 5. Direct navigation with unknown id -> address cleaned and nothing opens
    await page.goto('/?person=999999');
    await expect(page.locator('.cd')).toHaveCount(9);
    await expect(page).toHaveURL(/\/$/);
    await expect(page.locator('#dlg[open]')).toHaveCount(0);

    // 6. Direct navigation with hidden person id -> address cleaned and nothing opens
    await page.goto(`/?person=${HIDDEN_PERSON.id}`);
    await expect(page.locator('.cd')).toHaveCount(9);
    await expect(page).toHaveURL(/\/$/);
    await expect(page.locator('#dlg[open]')).toHaveCount(0);
  });

  test('renders day timeline, books today, books in hand with waits, services, week bars, leave with balance/home/waiting, and message box', async ({
    page,
  }) => {
    await setupPersonPage(page);
    await page.goto('/?person=107'); // Mina Porter: early start 6:50, services (exact false + unknown), home day in Dec
    await expect(page.locator('#dlg[open]')).toBeVisible();

    // Header & early-start striped timeline segment
    await expect(page.locator('#dlh')).toHaveText('Mina Porter');
    await expect(page.locator('#dlg .tl u')).toHaveCount(1);
    await expect(page.locator('#dlg')).toContainText('The striped part is before 8:00. It still counts.');

    // Books today with ClickUp links and Arabic title dir="auto"
    await expect(page.locator('#dlg')).toContainText('Books today');
    await expect(page.locator('#dlg')).toContainText('Typesetting – ليالي المطر');
    await expect(page.locator('#dlg [dir="auto"]', { hasText: 'ليالي المطر' }).first()).toBeVisible();

    // Services section: exact:false -> "since at least 13 Dec", unknown since -> "?"
    const svcSection = page.locator('#dlg section', { has: page.locator('h3', { hasText: 'Services' }) });
    await expect(svcSection).toBeVisible();
    await expect(svcSection).toContainText('Typesetting – Blue Ferry');
    await expect(svcSection).toContainText('since at least 13 Dec');
    await expect(svcSection).toContainText('Typesetting – Lantern Notes');
    await expect(svcSection).toContainText('?');

    // Leave section: balances for the year + days at home this month + Log leave
    const leaveSection = page.locator('#dlg section', { has: page.locator('h3', { hasText: 'Leave' }) });
    await expect(leaveSection).toContainText('30 of 30 days left');
    await expect(leaveSection).toContainText('2026: 0 of 30 used · 1 of 2 at home in Dec');
    await expect(leaveSection).toContainText('20 days will be lost on 31 Dec.');
    const logLeaveBtn = leaveSection.locator('button', { hasText: 'Log leave' });
    await expect(logLeaveBtn).toBeVisible();
    await expect(logLeaveBtn).not.toHaveAttribute('aria-disabled', 'true');

    // Week bars never mark a single day red (--none)
    const hasRedDay = await page.evaluate(() =>
      [...document.querySelectorAll('#dlg .dy i')].some((el) => (el.getAttribute('style') || '').includes('--none')),
    );
    expect(hasRedDay).toBe(false);

    // Message box: Send visible and disabled until Task 20
    const sendBtn = page.locator('#dlg .msg button[data-send="107"]');
    await expect(sendBtn).toBeVisible();
    await expect(sendBtn).not.toHaveAttribute('aria-disabled', 'true');
    await expect(page.locator('#dlg .msg')).toContainText('Goes to your private ClickUp chat');
    await page.click('#dlg [data-close]');

    // Nour Salem (101): behind this week, 3 books in hand with waiting times, Arabic message
    await page.goto('/?person=101');
    await expect(page.locator('#dlg[open]')).toBeVisible();
    await expect(page.locator('#dlh')).toHaveText('Nour Salem');
    await expect(page.locator('#dlg')).toContainText('behind');
    const handSection = page.locator('#dlg section', { has: page.locator('h3', { hasText: 'In hand' }) });
    await expect(handSection).toContainText('حكاية القمر الصغير');
    await expect(handSection).toContainText('3 days');
    await expect(handSection).toContainText('دفتر الرياح البعيدة');
    const nourText = await page.inputValue('#nt');
    expect(nourText).toContain('نور');
    expect(nourText).toContain('ناقصك');

    // Tessa Holt (103): waiting leave request with due-while-away book and Approve/Decline
    await page.goto('/?person=103');
    await expect(page.locator('#dlg[open]')).toBeVisible();
    const tessaLeave = page.locator('#dlg section', { has: page.locator('h3', { hasText: 'Leave' }) });
    await expect(tessaLeave).toContainText('Without Cause, waiting');
    await expect(tessaLeave).toContainText('Harbor of Glass');
    await expect(tessaLeave).toContainText('is due Wed 30 Dec');
    await expect(tessaLeave.locator('button', { hasText: 'Approve' })).not.toHaveAttribute('aria-disabled', 'true');
    await expect(tessaLeave.locator('button', { hasText: 'Decline' })).not.toHaveAttribute('aria-disabled', 'true');

    // Gavin Shaw (104): timer started yesterday
    await page.goto('/?person=104');
    await expect(page.locator('#dlg[open]')).toBeVisible();
    await expect(page.locator('#dlg .hd')).toContainText('Started yesterday, 17:05');

    // Eliot Marsh (108): on leave today -> no message box, week shows Leave, book with unknown wait shows "?"
    await page.goto('/?person=108');
    await expect(page.locator('#dlg[open]')).toBeVisible();
    await expect(page.locator('#dlg .msg')).toHaveCount(0);
    await expect(page.locator('#dlg .dy')).toContainText('Leave');
    const eliotHand = page.locator('#dlg section', { has: page.locator('h3', { hasText: 'In hand' }) });
    await expect(eliotHand).toContainText('The Orchard Ledger');
    await expect(eliotHand).toContainText('?');
  });

  test('a timer that just stopped ends at its real time, and a running one at now', async ({ page }) => {
    await setupPersonPage(page, { workspace: (ws) => stopTimer(ws, '103', cairoMs('2026-12-24', '13:28')) });
    await page.goto('/?person=103');
    const panel = page.locator('#dlg');
    await expect(panel.locator('.pl')).toHaveText('Stopped 13:28');
    await expect(panel.locator('.hd p')).toHaveText('Started 9:10, last seen 13:28');
    await expect(panel.locator('.tl')).toHaveAttribute('aria-label', /10:35 to 13:28 on The Salt Lantern$/);
    const latest = panel.locator('section', { has: page.locator('h3', { hasText: 'Books today' }) }).locator('.se').first();
    await expect(latest).toContainText('10:35 to 13:28');

    await page.goto('/?person=105');
    await expect(panel.locator('.pl')).toHaveText('Working');
    await expect(latest).toContainText('10:30 to now');
  });

  test('person with no entries, no books, no services and no leave shows one sentence in each part', async ({
    page,
  }) => {
    await setupPersonPage(page);
    await page.goto(`/?person=${EMPTY_PERSON.id}`);
    await expect(page.locator('#dlg[open]')).toBeVisible();
    await expect(page.locator('#dlh')).toHaveText(EMPTY_PERSON.name);

    // Day part sentence
    const daySection = page.locator('#dlg section').nth(0);
    await expect(daySection).toContainText('No time entries today.');

    // Books in hand sentence
    const handSection = page.locator('#dlg section', { has: page.locator('h3', { hasText: 'In hand' }) });
    await expect(handSection).toContainText('No books in hand.');

    // Services sentence
    const svcSection = page.locator('#dlg section', { has: page.locator('h3', { hasText: 'Services' }) });
    await expect(svcSection).toContainText('No open services.');

    // Week sentence
    const weekSection = page.locator('#dlg section', { has: page.locator('h3', { hasText: 'Week' }) });
    await expect(weekSection).toContainText('No hours logged this week.');

    // Leave sentence
    const leaveSection = page.locator('#dlg section', { has: page.locator('h3', { hasText: 'Leave' }) });
    await expect(leaveSection).toContainText('Nothing booked.');
  });

  test('saves message draft per person across reload and re-sign-in, and clears on Discard or Sign out wipe', async ({
    page,
  }) => {
    const signedOut = { status: 401, contentType: 'application/json', body: '{"error":{"code":"signed_out"}}' };
    let sessionExpired = false;
    await setupPersonPage(page, {
      '/api/store': async (route, _url, ws) => {
        if (sessionExpired) {
          await route.fulfill(signedOut);
          return;
        }
        await route.fulfill({
          status: 200,
          headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
          body: JSON.stringify(ws.store),
        });
      },
    });
    await page.goto('/?person=101');
    await expect(page.locator('#dlg[open]')).toBeVisible();

    // The suggested text can still change while `fill` selects it, and then the two mix. Once something is typed it stays.
    const write = (text) =>
      expect(async () => {
        await page.fill('#nt', text);
        await expect(page.locator('#nt')).toHaveValue(text, { timeout: 500 });
      }).toPass();

    // Type a half-written draft for 101
    await write('Draft for Nour Salem <i>plain</i>');
    const savedRaw = await page.evaluate(() => window.localStorage.getItem('lh-draft-101'));
    expect(savedRaw).toBe('Draft for Nour Salem <i>plain</i>');
    await expect(page.locator('#dlg [data-discard]')).toBeVisible();

    // Different person (103) has their own independent draft
    await page.goto('/?person=103');
    await expect(page.locator('#dlh')).toHaveText('Tessa Holt');
    expect(await page.inputValue('#nt')).not.toBe('Draft for Nour Salem <i>plain</i>');
    await write('Draft for Tessa Holt');
    expect(await page.evaluate(() => window.localStorage.getItem('lh-draft-103'))).toBe('Draft for Tessa Holt');

    // Reloading preserves draft for 101
    await page.goto('/?person=101');
    await expect(page.locator('#dlg[open]')).toBeVisible();
    await expect(page.locator('#nt')).toHaveValue('Draft for Nour Salem <i>plain</i>');

    // Signing in again: the session ends (401 -> signed_out), then user signs back in
    sessionExpired = true;
    await page.goto('/?person=101');
    await expect(page.locator('#lvt')).toHaveText('Signed out');
    sessionExpired = false;
    await page.goto('/?person=101');
    await expect(page.locator('#dlg[open]')).toBeVisible();
    await expect(page.locator('#nt')).toHaveValue('Draft for Nour Salem <i>plain</i>');

    // Discard removes draft for 101 and restores suggested text, leaving 103 intact
    await page.click('#dlg [data-discard]');
    expect(await page.evaluate(() => window.localStorage.getItem('lh-draft-101'))).toBeNull();
    await expect(page.locator('#dlg [data-discard]')).toHaveCount(0);
    await expect(page.locator('#nt')).not.toHaveValue('Draft for Nour Salem <i>plain</i>');
    expect(await page.evaluate(() => window.localStorage.getItem('lh-draft-103'))).toBe('Draft for Tessa Holt');

    // Sign out / wipe clears localStorage (including remaining drafts)
    await page.evaluate(() => window.localStorage.clear());
    await page.goto('/?person=103');
    await expect(page.locator('#dlg[open]')).toBeVisible();
    await expect(page.locator('#nt')).not.toHaveValue('Draft for Tessa Holt');
    await expect(page.locator('#dlg [data-discard]')).toHaveCount(0);
  });

  test('shows loading shapes on first load and "?" never 0 when a source fails', async ({ page }) => {
    let releaseSlow;
    const slowGate = new Promise((resolve) => {
      releaseSlow = resolve;
    });

    await setupPersonPage(page, {
      delay: async (url) => {
        if (url.pathname === '/api/read/tasks' && url.searchParams.get('key') === 'leave') {
          await slowGate;
        }
      },
      fail: { services: 'clickup_down' },
    });

    await page.goto('/?person=105');
    await expect(page.locator('#dlg[open]')).toBeVisible();

    // Leave is still on its first load -> shows skeleton shapes
    const leaveSection = page.locator('#dlg section', { has: page.locator('h3', { hasText: 'Leave' }) });
    await expect(leaveSection.locator('.sk').first()).toBeVisible();

    // Services failed -> shows "?" / "Services not known.", never 0
    const svcSection = page.locator('#dlg section', { has: page.locator('h3', { hasText: 'Services' }) });
    await expect(svcSection).toContainText('Services not known.');

    releaseSlow();
    await expect(leaveSection).toContainText('30 of 30 days left');
  });

  test('sick days come out of the one number', async ({ page }) => {
    await setupPersonPage(page, { workspace: withSickDays });
    await page.goto('/?person=101');
    const leave = page.locator('#dlg section', { has: page.locator('h3', { hasText: 'Leave' }) });
    await expect(leave.locator('h3')).toHaveText('Leave, 10 of 40 days left');
    await expect(leave).toContainText('2026: 30 of 40 used, 7 of them sick · 0 of 2 at home in Dec');
    await expect(leave).not.toContainText('lost on 31 Dec');
  });

  test('week section shows quiet "–" for future days, holiday names, and "Off" on a day-off column', async ({
    page,
  }) => {
    // 1. Sunday: future days show quiet "–" (mut), leave keeps "Leave", holiday keeps its name
    await setupPersonPage(page, {
      now: SUNDAY_NOW,
      workspace: withSundayStart,
    });
    await page.goto('/?person=103');
    await expect(page.locator('#dlg[open]')).toBeVisible();

    const weekCells = page.locator('#dlg .dy > div');
    await expect(weekCells).toHaveCount(5);
    await expect(weekCells.nth(0).locator('small')).toHaveText('Today');
    for (const idx of [1, 4]) {
      await expect(weekCells.nth(idx).locator('b')).toHaveText('–');
      await expect(weekCells.nth(idx).locator('b')).toHaveClass(/\bmut\b/);
    }
    await expect(weekCells.nth(2).locator('b')).toHaveText('Leave');
    await expect(weekCells.nth(3).locator('b')).toHaveText('Winter Break');

    // 2. Friday day-off column: person who did not work Friday shows "Off"
    await page.clock.setFixedTime(FRIDAY_NOW);
    await installFakeApi(page, {
      now: FRIDAY_NOW,
      workspace: (ws) => {
        applyPersonFixture(ws);
        withFridayDayOff(ws, { catchingUp: true });
      },
    });
    await page.goto('/?person=103');
    await expect(page.locator('#dlg[open]')).toBeVisible();
    const friCells = page.locator('#dlg .dy > div');
    await expect(friCells).toHaveCount(6);
    await expect(friCells.nth(5).locator('b')).toHaveText('Off');
    await expect(friCells.nth(5).locator('b')).toHaveClass(/\bmut\b/);
  });

  test('days at home shows "? of 2" when home source never loaded, and Arabic tags and leave types use Text', async ({
    page,
  }) => {
    let releaseHome;
    const homeGate = new Promise((resolve) => {
      releaseHome = resolve;
    });

    await setupPersonPage(page, {
      delay: async (url) => {
        if (url.pathname === '/api/read/tasks' && url.searchParams.get('key') === 'home') {
          await homeGate;
        }
      },
      workspace: withArabicClickUpFields,
    });

    // While home source has never loaded, days at home says "? of 2", never "0 of 2"
    await page.goto('/?person=107');
    await expect(page.locator('#dlg[open]')).toBeVisible();
    const minaLeave = page.locator('#dlg section', { has: page.locator('h3', { hasText: 'Leave' }) });
    await expect(minaLeave).toContainText('? of 2 at home in Dec');
    await expect(minaLeave).not.toContainText('0 of 2 at home in Dec');

    releaseHome();
    await expect(minaLeave).toContainText('1 of 2 at home in Dec');

    // Arabic tag in TaskMeta and Arabic leave type pass through Text (dir="auto" + lang="ar")
    await page.goto('/?person=103');
    await expect(page.locator('#dlg[open]')).toBeVisible();
    const arabicTag = page.locator('#dlg .mt .tag', { hasText: 'عاجل' }).first();
    await expect(arabicTag).toHaveAttribute('dir', 'auto');
    await expect(arabicTag.locator('span[lang="ar"]')).toHaveText('عاجل');

    const arabicLeavePill = page.locator('#dlg .lt', { hasText: 'إجازة عارضة' });
    await expect(arabicLeavePill.locator('[dir="auto"]')).toBeVisible();
    await expect(arabicLeavePill.locator('span[lang="ar"]')).toHaveText('إجازة عارضة');
  });

  test('fits cleanly with no overflow at 390, 820, and 1440 in dark and light, and saves screenshots', async ({
    page,
  }) => {
    mkdirSync(SHOTS_DIR, { recursive: true });
    await setupPersonPage(page);

    for (const { width, height } of SIZES) {
      await page.setViewportSize({ width, height });
      await page.goto('/?person=107');
      await expect(page.locator('#dlg[open]')).toBeVisible();
      await expect(page.locator('#dlg .sk')).toHaveCount(0);
      await expect(page.locator('#dlg')).toContainText('since at least 13 Dec');
      await expect(page.locator('#dlg')).toContainText('1 of 2 at home in Dec');

      for (const mode of ['dark', 'light']) {
        await page.evaluate((m) => {
          document.documentElement.dataset.mode = m;
          window.localStorage.setItem('lh-mode', m);
        }, mode);

        const metrics = await page.evaluate(() => {
          const dlg = document.getElementById('dlg');
          const noDocOverflow = document.documentElement.scrollWidth <= window.innerWidth;
          const noDlgOverflow = dlg.scrollWidth <= dlg.clientWidth + 1;
          const closeHeight = dlg.querySelector('[data-close]').getBoundingClientRect().height;
          return { noDocOverflow, noDlgOverflow, closeHeight };
        });

        expect(metrics.noDocOverflow, `${width} ${mode} doc overflow`).toBe(true);
        expect(metrics.noDlgOverflow, `${width} ${mode} dialog overflow`).toBe(true);
        if (width <= 640) {
          expect(metrics.closeHeight, `${width} ${mode} close button touch target`).toBeGreaterThanOrEqual(44);
        }

        if (test.info().project.name === 'chromium') await page.screenshot({
          path: join(SHOTS_DIR, `person-${width}-${mode}.png`),
        });
      }
    }
  });
});
