import { test, expect } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { cairoMs, installFakeApi, stopTimer, DEFAULT_NOW, LONG_BOOK_TITLE } from './fake-api.js';
import { FRIDAY_NOW, withFridayDayOff } from './data-week.js';

const SHOTS_DIR = join(process.cwd(), 'test-results', 'shots');

const SIZES = [
  { width: 1440, height: 900, narrow: false },
  { width: 820, height: 1180, narrow: true },
  { width: 390, height: 844, narrow: true },
];

async function setupClockAndApi(page, overrides = {}) {
  await page.clock.install({ time: overrides.now ?? DEFAULT_NOW });
  return installFakeApi(page, overrides);
}

test.describe('Today: blue panel, counters, people, feed, search, filters, panels', () => {
  test('shows grey shapes while loading for the first time, never zeros', async ({ page }) => {
    let release;
    const gate = new Promise((resolve) => {
      release = resolve;
    });

    await setupClockAndApi(page, {
      delay: async () => {
        await gate;
      },
    });

    await page.goto('/');

    // Loading shapes should be visible instead of real content or zeros.
    await expect(page.locator('.hero.ld[aria-busy="true"]')).toBeVisible();
    await expect(page.locator('.hero.ld .sk').first()).toBeVisible();
    await expect(page.locator('.cs[aria-busy="true"] .sk').first()).toBeVisible();
    await expect(page.locator('.hero .k button')).toHaveCount(0);

    // Release API responses and verify real content appears.
    release();
    await expect(page.locator('.cd h3 button')).toHaveCount(8);
    await expect(page.locator('.hero.ld')).toHaveCount(0);
  });

  test('renders hero, chart, five counters, 8 people cards, two Nours with full names, yesterday timer, Arabic & 200-char titles, and feed', async ({
    page,
  }) => {
    await setupClockAndApi(page);
    await page.goto('/');

    // Wait for all 8 people cards to render.
    await expect(page.locator('.cd')).toHaveCount(8);

    // One-row header
    const headerHeight = await page.evaluate(() => document.querySelector('header').offsetHeight);
    expect(headerHeight).toBeLessThan(72);

    // Blue panel date, headline, active chart, no "moved forward"
    await expect(page.locator('.hero h2')).toHaveText('4 working now');
    await expect(page.locator('.hero .ch svg path')).toHaveCount(3);
    await expect(page.locator('.hero .ch .nw')).toContainText('13:30');
    await expect(page.locator('#app')).not.toContainText('moved forward');

    // Five fixed counters, all active for default workspace
    await expect(page.locator('.hero .k > *')).toHaveCount(5);
    await expect(page.locator('.hero .k button')).toHaveCount(5);
    const counterText = await page.locator('.hero .k').innerText();
    expect(counterText).toContain('not started');
    expect(counterText).toContain('behind this week');
    expect(counterText).toContain('stuck today');
    expect(counterText).toContain('services need us');
    expect(counterText).toContain('leave requests');

    // Two people named Nour show full names in compact places (counters and feed)
    await expect(page.locator('.hero .k')).toContainText('Nour Hamed');
    await expect(page.locator('.hero .k')).toContainText('Nour Salem');

    // Timer started yesterday shows "Started yesterday, 17:05"
    const gavinCard = page.locator('.cd', { hasText: 'Gavin Shaw' });
    await expect(gavinCard).toContainText('Started yesterday, 17:05');

    // Arabic title and 200-character title render with dir="auto", and no card overflows horizontally
    const nourSalemCard = page.locator('.cd', { hasText: 'Nour Salem' });
    await expect(nourSalemCard.locator('.tt[dir="auto"]')).toHaveText(LONG_BOOK_TITLE);
    await expect(nourSalemCard).toContainText('دفتر الرياح البعيدة');

    // Action pill beside status on service book cards
    await expect(page.locator('.cd .ac')).toHaveCount(2);

    // Book details (.mt) on cards with a book today
    const cardsWithMeta = await page.locator('.cd .mt').count();
    expect(cardsWithMeta).toBeGreaterThanOrEqual(6);

    // No single day judged alone (no --none color on week mini-bars)
    const hasRedDayBar = await page.evaluate(() =>
      [...document.querySelectorAll('.wb i')].some((el) => (el.getAttribute('style') || '').includes('--none')),
    );
    expect(hasRedDayBar).toBe(false);

    // Message buttons are visible but aria-disabled until Task 20, and no Log leave button yet
    const msgButtons = page.locator('.cd [data-ms] button');
    await expect(msgButtons).toHaveCount(7); // Eliot Marsh is on leave
    for (let i = 0; i < 7; i += 1) {
      await expect(msgButtons.nth(i)).not.toHaveAttribute('aria-disabled', 'true');
      const title = await msgButtons.nth(i).getAttribute('title');
      expect(title).toBeNull();
    }
    await expect(page.locator('.cd [data-lv] button')).toHaveCount(1); // on the card of who has not started

    // Latest activity feed is rendered with events
    await expect(page.locator('#feed')).toBeVisible();
    await expect(page.locator('#feed h2')).toHaveText('Latest activity');
    const feedItems = await page.locator('#feed li').count();
    expect(feedItems).toBeGreaterThanOrEqual(4);
    await expect(page.locator('#feed')).toContainText('Nour Salem');
  });

  test('counters open list panels or navigate to /leaves, and Back / Escape / backdrop close panels with focus restored', async ({
    page,
  }) => {
    await setupClockAndApi(page);
    await page.goto('/');
    await expect(page.locator('.cd')).toHaveCount(8);

    // 1. Not started counter opens ?list=not-started
    const notStartedBtn = page.locator('.hero .k button[data-go="none"]');
    await notStartedBtn.focus();
    await notStartedBtn.click();
    await expect(page).toHaveURL(/\?list=not-started$/);
    await expect(page.locator('#tp[open]')).toBeVisible();
    await expect(page.locator('#tp')).toContainText('Nour Hamed');

    // Page does not scroll behind modal
    const htmlOverflow = await page.evaluate(() => getComputedStyle(document.documentElement).overflow);
    expect(htmlOverflow).toBe('hidden');

    // Escape closes and returns focus to opener
    await page.keyboard.press('Escape');
    await expect(page.locator('#tp[open]')).toHaveCount(0);
    await expect(page).toHaveURL(/\/$/);
    await expect(notStartedBtn).toBeFocused();

    // 2. Behind counter opens ?list=behind, and Back closes it
    await page.click('.hero .k button[data-go="week"]');
    await expect(page).toHaveURL(/\?list=behind$/);
    await expect(page.locator('#tp[open]')).toBeVisible();
    await expect(page.locator('#tp')).toContainText('Nour Salem');
    await expect(page.locator('#tp')).toContainText('Nour Hamed');
    await page.goBack();
    await expect(page.locator('#tp[open]')).toHaveCount(0);
    await expect(page).toHaveURL(/\/$/);

    // 3. Stuck counter calls openList('stuck') -> ?list=stuck
    await page.click('.hero .k button[data-go="stuck"]');
    await expect(page).toHaveURL(/\?list=stuck$/);
    await expect(page.locator('#tp[open]')).toBeVisible();
    await expect(page.locator('#tp #tph')).toHaveCount(1);
    await expect(page.locator('#tp [data-close]')).toHaveCount(1);
    // The counter counts what got stuck today, so its list starts there. A reload shows everything.
    await expect(page.locator('#tp .tdy:visible')).toHaveAttribute('aria-pressed', 'true');
    await page.reload();
    await expect(page.locator('#tp .tdy:visible')).toHaveAttribute('aria-pressed', 'false');
    await page.click('#tp [data-close]');
    await expect(page.locator('#tp[open]')).toHaveCount(0);

    // 4. Services counter calls openList('services') -> ?list=services
    await page.click('.hero .k button[data-go="svc"]');
    await expect(page).toHaveURL(/\?list=services$/);
    await expect(page.locator('#tp[open]')).toBeVisible();
    // Backdrop click closes panel
    await page.mouse.click(5, 5);
    await expect(page.locator('#tp[open]')).toHaveCount(0);

    // 5. Clicking a person card opens ?person=<id>, Back closes it
    await page.locator('.cd h3 button', { hasText: 'Mina Porter' }).click();
    await expect(page).toHaveURL(/\?person=107$/);
    await expect(page.locator('#dlg[open]')).toBeVisible();
    await page.goBack();
    await expect(page.locator('#dlg[open]')).toHaveCount(0);

    // 5b. Native dialog close without cancel event still syncs URL
    await page.click('.hero .k button[data-go="none"]');
    await expect(page).toHaveURL(/\?list=not-started$/);
    await page.evaluate(() => document.getElementById('tp').close());
    await expect(page).toHaveURL(/\/$/);
    await expect(page.locator('#tp[open]')).toHaveCount(0);

    // 6. Leave requests counter navigates to /leaves
    await page.click('.hero .k button[data-go="req"]');
    await expect(page).toHaveURL(/\/leaves$/);
    await expect(page.locator('#app #reqh')).toHaveText('Waiting for approval');
  });

  test('store failed at first load shows unknown state, never zeros or "Nothing needs you"', async ({ page }) => {
    await setupClockAndApi(page, {
      fail: { store: 'clickup_down' },
    });
    await page.goto('/');

    await expect(page.locator('.hero h2')).toHaveText('People not known');
    await expect(page.locator('.hero')).toContainText('? of ?');
    await expect(page.locator('.hero')).not.toContainText('Nothing needs you right now.');
    await expect(page.locator('.hero .k button')).toHaveCount(0);
    await expect(page.locator('.hero .k .q')).toHaveCount(5);
    for (let i = 0; i < 5; i += 1) {
      await expect(page.locator('.hero .k .q').nth(i).locator('b')).toHaveText('?');
      await expect(page.locator('.hero .k .q').nth(i)).toContainText('Not known');
    }
    await expect(page.locator('.hero .ch svg')).toHaveCount(0);
    await expect(page.locator('.fl')).toHaveCount(0);
    await expect(page.locator('.ppl .nil')).toContainText("People didn't load.");
  });

  test('members failed at first load shows unknown people state', async ({ page }) => {
    await setupClockAndApi(page, {
      fail: { members: 'clickup_down' },
    });
    await page.goto('/');

    await expect(page.locator('.hero h2')).toHaveText('People not known');
    await expect(page.locator('.hero')).not.toContainText('Nothing needs you right now.');
    await expect(page.locator('.hero .k .q', { hasText: 'not started' }).locator('b')).toHaveText('?');
    await expect(page.locator('.hero .k .q', { hasText: 'not started' })).toContainText('Not known');
    await expect(page.locator('.hero .k .q', { hasText: 'behind this week' }).locator('b')).toHaveText('?');
    await expect(page.locator('.hero .ch svg')).toHaveCount(0);
    await expect(page.locator('.fl')).toHaveCount(0);
    await expect(page.locator('.ppl .nil')).toContainText("People didn't load.");
  });

  test('today hours failed shows "Hours not known" across hero, chart, cards, and feed', async ({ page }) => {
    await setupClockAndApi(page, {
      fail: { today: 'clickup_down' },
    });
    await page.goto('/');

    await expect(page.locator('.cd')).toHaveCount(8);
    await expect(page.locator('.hero h2')).toHaveText('Hours not known');
    await expect(page.locator('.hero .ch')).toHaveAttribute('aria-label', 'Hours not known');
    await expect(page.locator('.hero .ch svg')).toHaveCount(0);

    const firstCard = page.locator('.cd').first();
    await expect(firstCard.locator('.dh b')).toHaveText('?');
    await expect(firstCard.locator('.dh')).toContainText('Hours not known');
    await expect(firstCard.locator('.tl')).toHaveAttribute('aria-label', 'Hours not known');
    await expect(firstCard.locator('.bk')).not.toContainText('No book yet today');

    await expect(page.locator('#feed')).toContainText('Not known yet');
    await expect(page.locator('#feed')).not.toContainText('Nothing yet today');
    await expect(page.locator('.hero .k .q', { hasText: 'not started' })).toContainText('Not known');
    await expect(page.locator('.hero .k .q', { hasText: 'behind this week' })).toContainText('Not known');
  });

  test('counter whose source is still in its first load shows "?" with "Loading", not "Not known"', async ({
    page,
  }) => {
    let releaseServices;
    const svcGate = new Promise((resolve) => {
      releaseServices = resolve;
    });

    await setupClockAndApi(page, {
      delay: async (url) => {
        const key = url.searchParams.get('key');
        if (['cover', 'typesetting', 'editorial', 'proofreading'].includes(key)) {
          await svcGate;
        }
      },
    });
    await page.goto('/');

    await expect(page.locator('.cd')).toHaveCount(8);
    const svcCounter = page.locator('.hero .k .q', { hasText: 'services need us' });
    await expect(svcCounter.locator('b')).toHaveText('?');
    await expect(svcCounter).toContainText('Loading');
    await expect(svcCounter).not.toContainText('Not known');

    releaseServices();
    await expect(page.locator('.hero .k button[data-go="svc"]')).toBeVisible();
  });

  test('shows "Nothing needs you right now." only when all five counters are known and 0', async ({ page }) => {
    await setupClockAndApi(page, {
      workspace: (ws) => {
        // Put everyone on track and working, clear stuck books/services needing us/waiting leaves
        ws.tasks.digitization = [];
        ws.tasks.audiobooks = [];
        ws.tasks.cover = [];
        ws.tasks.typesetting = [];
        ws.tasks.editorial = [];
        ws.tasks.proofreading = [];
        ws.tasks.leave = [];
        for (const uid of Object.keys(ws.timers)) {
          ws.timers[uid] = {
            id: `run_${uid}`,
            user: { id: Number(uid) },
            start: String(ws.now - 360 * 60_000),
            end: null,
            duration: String(-Math.floor((ws.now - 360 * 60_000) / 1000)),
            task: null,
            task_location: null,
          };
        }
        // Give all 8 people 6h on Sun–Wed so nobody is behind
        const sunToWed = ['2026-12-20', '2026-12-21', '2026-12-22', '2026-12-23'];
        let idSeq = 1;
        ws.entries = Object.keys(ws.timers).flatMap((uid) =>
          sunToWed.map((day) => {
            const start = Date.parse(`${day}T09:00:00+02:00`);
            const end = start + 360 * 60_000;
            return {
              id: `ent_ok_${idSeq++}`,
              user: { id: Number(uid) },
              start: String(start),
              end: String(end),
              duration: String(360 * 60_000),
              task: null,
              task_location: null,
            };
          }),
        );
      },
    });
    await page.goto('/');

    await expect(page.locator('.cd')).toHaveCount(8);
    await expect(page.locator('.hero .k button')).toHaveCount(0);
    await expect(page.locator('.hero .k .q')).toHaveCount(5);
    for (let i = 0; i < 5; i += 1) {
      await expect(page.locator('.hero .k .q').nth(i).locator('b')).toHaveText('0');
    }
    await expect(page.locator('.hero')).toContainText('Nothing needs you right now.');
  });

  test('without chosen people shows "Nobody is chosen yet" with link to /settings and no counters', async ({
    page,
  }) => {
    await setupClockAndApi(page, {
      workspace: (ws) => {
        for (const id of Object.keys(ws.store.settings.people)) {
          ws.store.settings.people[id].show = false;
        }
      },
    });
    await page.goto('/');

    await expect(page.locator('.nil')).toContainText('Nobody is chosen yet');
    const link = page.locator('.nil a[href="/settings"]');
    await expect(link).toBeVisible();
    await expect(page.locator('.hero .k')).toHaveCount(0);

    await link.click();
    await expect(page).toHaveURL(/\/settings$/);
  });

  test('a counter whose source failed shows "?" with "Not known", never 0', async ({ page }) => {
    await setupClockAndApi(page, {
      fail: { services: 'clickup_down' },
    });
    await page.goto('/');
    await expect(page.locator('.cd')).toHaveCount(8);

    // Services and stuck counters both depend on services source -> show "?" and "Not known"
    const svcCounter = page.locator('.hero .k .q', { hasText: 'services need us' });
    await expect(svcCounter).toBeVisible();
    await expect(svcCounter.locator('b')).toHaveText('?');
    await expect(svcCounter).toContainText('Not known');

    const stuckCounter = page.locator('.hero .k .q', { hasText: 'stuck today' });
    await expect(stuckCounter).toBeVisible();
    await expect(stuckCounter.locator('b')).toHaveText('?');
    await expect(stuckCounter).toContainText('Not known');
  });

  test('filters by status and searches by person name, task name, Arabic text, action, and tags', async ({
    page,
  }) => {
    await setupClockAndApi(page);
    await page.goto('/');
    await expect(page.locator('.cd')).toHaveCount(8);

    // Filter buttons and counts
    await expect(page.locator('.fl [data-f=""]')).toContainText('8');
    await expect(page.locator('.fl [data-f="working"]')).toContainText('4');
    await page.click('.fl [data-f="working"]');
    await expect(page.locator('.cd')).toHaveCount(4);
    await expect(page.locator('#feed')).toHaveCount(0);

    await page.click('.fl [data-f=""]');
    await expect(page.locator('.cd')).toHaveCount(8);

    // Search by task title
    await page.fill('#q', 'salt');
    await expect(page.locator('.cd')).toHaveCount(1);
    await expect(page.locator('.cd')).toContainText('Tessa Holt');

    // Search by Current Action
    await page.fill('#q', 'client feedback');
    await expect(page.locator('.cd')).toHaveCount(1);
    await expect(page.locator('.cd')).toContainText('Sanaa Fikry');

    // Search by tag
    await page.fill('#q', 'fixed layout');
    await expect(page.locator('.cd')).toHaveCount(1);
    await expect(page.locator('.cd')).toContainText('Tessa Holt');

    // Search by Arabic title
    await page.fill('#q', 'الرياح');
    await expect(page.locator('.cd')).toHaveCount(1);
    await expect(page.locator('.cd')).toContainText('Nour Salem');

    // Empty search state and clear button
    await page.fill('#q', 'zzzznotfound');
    await expect(page.locator('.cd')).toHaveCount(0);
    await expect(page.locator('.nil')).toContainText('Nobody matches');
    await page.click('[data-clr]');
    await expect(page.locator('.cd')).toHaveCount(8);
  });

  test('clock advances live durations and "Now" label via page.clock without real waiting', async ({ page }) => {
    await setupClockAndApi(page);
    await page.goto('/');
    await expect(page.locator('.cd')).toHaveCount(8);

    await expect(page.locator('.hero .ch .nw')).toContainText('13:30');
    await expect(page.locator('.cd', { hasText: 'Felix Grant' }).locator('.pl')).toContainText('On break, 25m');

    // Advance virtual clock by 5 minutes and 10 seconds: the time on the page moves in steps of 10 seconds
    await page.clock.runFor(5 * 60_000 + 10_000);
    await expect(page.locator('.hero .ch .nw')).toContainText('13:35');
    await expect(page.locator('.cd', { hasText: 'Felix Grant' }).locator('.pl')).toContainText('On break, 30m');
  });

  test('a timer that stops while the page is open says so at once, then On break after 5 minutes', async ({ page }) => {
    const { workspace } = await setupClockAndApi(page);
    await page.goto('/');
    const card = page.locator('.cd', { hasText: 'Tessa Holt' });
    const pill = card.locator('.pl');
    await expect(pill).toHaveText('Working');
    await expect(card.locator('.bk')).toContainText('Working on');
    await expect(page.locator('.fl [data-f="break"] em')).toHaveText('1');

    stopTimer(workspace, '103', DEFAULT_NOW);
    await page.clock.fastForward(31_000); // the next look at the timers
    await expect(pill).toHaveText('Stopped 13:30');
    await expect(card.locator('.hd p')).toHaveText('Started 9:10, last seen 13:30');
    await expect(card.locator('.bk')).toContainText('Last book today');
    await expect(card.locator('.bk')).not.toContainText('Working on');
    await expect(card.locator('.tl')).toHaveAttribute('aria-label', /10:35 to 13:30 on The Salt Lantern$/);
    await expect(page.locator('#feed li').first()).toContainText('stopped the timer');
    const colorOf = (name) => page.locator('.cd', { hasText: name }).locator('.pl').evaluate((el) => getComputedStyle(el).color);
    expect(await colorOf('Tessa Holt')).toBe(await colorOf('Felix Grant'));

    // Counted and shown under On break, without a button of its own, and not among who is working
    await expect(page.locator('.hero h2')).toHaveText('3 working now');
    await expect(page.locator('.fl [data-f="working"] em')).toHaveText('3');
    await expect(page.locator('.fl [data-f="break"]')).toContainText('On break 2');
    await expect(page.locator('.fl [data-f="stopped"]')).toHaveCount(0);
    await page.click('.fl [data-f="break"]');
    await expect(page.locator('.cd h3')).toHaveText(['Tessa Holt', 'Felix Grant']);

    await page.clock.fastForward(5 * 60_000);
    await expect(pill).toHaveText('On break, 5m');
  });

  test('with On break at 0 a stopped timer is on break at once, without minutes in the first one', async ({ page }) => {
    await setupClockAndApi(page, {
      workspace: (ws) => {
        ws.store.settings.live.breakAfter = 0;
        stopTimer(ws, '103', DEFAULT_NOW - 10_000);
      },
    });
    await page.goto('/');
    const pill = page.locator('.cd', { hasText: 'Tessa Holt' }).locator('.pl');
    await expect(pill).toHaveText('On break');
    await page.clock.runFor(61_000);
    await expect(pill).toHaveText('On break, 1m');
  });

  test('on a day off, who just stopped is on break in the blue panel, not finished', async ({ page }) => {
    await setupClockAndApi(page, {
      now: FRIDAY_NOW,
      workspace: (ws) => {
        withFridayDayOff(ws, { catchingUp: true });
        stopTimer(ws, '101', cairoMs('2026-12-25', '13:28'));
      },
    });
    await page.goto('/');
    await expect(page.locator('.cd', { hasText: 'Nour Salem' }).locator('.pl')).toHaveText('Stopped 13:28');
    await expect(page.locator('.hero .a')).toContainText('1 on break, 1 finished');
    await expect(page.locator('.hero .a')).not.toContainText('working now');
  });

  test('phone tabs at <=1080px, no sideways scroll at 390, 820, 1440 in dark and light, and saves screenshots', async ({
    page,
  }) => {
    mkdirSync(SHOTS_DIR, { recursive: true });
    await setupClockAndApi(page);

    for (const { width, height, narrow } of SIZES) {
      await page.setViewportSize({ width, height });
      await page.goto('/');
      await expect(page.locator('.cd')).toHaveCount(8);

      for (const mode of ['dark', 'light']) {
        await page.click(`button[data-mode="${mode}"]`);
        await expect(page.locator('html')).toHaveAttribute('data-mode', mode);

        const fit = await page.evaluate(() => {
          const noHorizontalOverflow = document.documentElement.scrollWidth <= window.innerWidth;
          const panelsFit = [...document.querySelectorAll('.pn,.hero,.cd')].every(
            (el) => el.scrollWidth <= el.clientWidth + 1,
          );
          const headerHeight = document.querySelector('header').offsetHeight;
          return { noHorizontalOverflow, panelsFit, headerHeight };
        });

        expect(fit.noHorizontalOverflow, `${width} ${mode} document overflow`).toBe(true);
        expect(fit.panelsFit, `${width} ${mode} panel overflow`).toBe(true);
        expect(fit.headerHeight, `${width} ${mode} one-row header`).toBeLessThan(72);

        if (test.info().project.name === 'chromium') await page.screenshot({
          path: join(SHOTS_DIR, `today-${width}-${mode}.png`),
          fullPage: true,
        });
      }

      if (narrow) {
        // People, Stuck, Projects, Services tabs exist and switch panels
        const tabs = page.locator('.sgm.nar button');
        await expect(tabs).toHaveCount(4);
        await expect(page.locator('[data-low="people"]')).toHaveAttribute('aria-pressed', 'true');
        await expect(page.locator('.ppl')).toBeVisible();

        await page.click('[data-low="stuck"]');
        await expect(page.locator('[data-low="stuck"]')).toHaveAttribute('aria-pressed', 'true');
        await expect(page.locator('.ppl')).toBeHidden();

        await page.click('[data-low="proj"]');
        await expect(page.locator('[data-low="proj"]')).toHaveAttribute('aria-pressed', 'true');

        await page.click('[data-low="svc"]');
        await expect(page.locator('[data-low="svc"]')).toHaveAttribute('aria-pressed', 'true');

        await page.click('[data-low="people"]');
        await expect(page.locator('.ppl')).toBeVisible();
      } else {
        await expect(page.locator('.sgm.nar')).toBeHidden();
      }
    }
  });
});
