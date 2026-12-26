import { test, expect } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { installFakeApi, DEFAULT_NOW, cairoMs } from './fake-api.js';
import {
  withRichBooks,
  with300BooksAndServices,
  withStaleRecording,
  withNonExactJan3,
  withQuietBooks,
} from './data-books.js';

const SHOTS_DIR = join(process.cwd(), 'test-results', 'shots');

const SIZES = [
  { width: 1440, height: 900, narrow: false },
  { width: 820, height: 1180, narrow: true },
  { width: 390, height: 844, narrow: true },
];

async function setup(page, overrides = {}) {
  await page.clock.install({ time: overrides.now ?? DEFAULT_NOW });
  return installFakeApi(page, overrides);
}

async function openTabIfNarrow(page, tabName) {
  const btn = page.locator(`.sgm.nar button[data-low="${tabName}"]`);
  if (await btn.isVisible()) {
    await btn.click();
  }
}

// Wall-clock time, measured while other specs run beside it: alone it takes about 400 ms.
const LIST_OPENS_WITHIN_MS = 1500;

/** The best of up to three times a list opens, in ms: other tests on the same machine can slow one of them. */
async function timeOpening(page, button, rows) {
  let best = Infinity;
  for (let i = 0; i < 3 && best >= LIST_OPENS_WITHIN_MS; i += 1) {
    if (i > 0) {
      await page.click('#tp [data-close]');
      await expect(page.locator('#tp[open]')).toHaveCount(0);
    }
    const started = Date.now();
    await button.click();
    await expect(page.locator('#tp[open]')).toBeVisible();
    await expect(rows).toHaveCount(300);
    best = Math.min(best, Date.now() - started);
  }
  return best;
}

/** One open book, inside its limit until the 28th. */
function withOneBook(ws) {
  const book = ws.tasks.digitization.find(({ id }) => id === 'tsk_dig_3');
  withQuietBooks(ws);
  ws.tasks.digitization = [book];
}

/** The tab is hidden, or on the screen again. */
const setHidden = (page, isHidden) =>
  page.evaluate((state) => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state });
    document.dispatchEvent(new Event('visibilitychange'));
  }, isHidden ? 'hidden' : 'visible');

test.describe('Today: stuck books, projects, and services', () => {
  test('short stuck list, hidden/unassigned/multi-assignee rows, and full StuckList search and filters', async ({
    page,
  }) => {
    await setup(page, { workspace: withRichBooks });
    await page.goto('/');
    await expect(page.locator('.cd')).toHaveCount(8);

    // Short stuck list (.sb) shows first 5 rows with project names and "See all N"
    await openTabIfNarrow(page, 'stuck');
    const shortRows = page.locator('.sb .rw');
    await expect(shortRows).toHaveCount(5);
    const shortProjects = await page
      .locator('.sb .rw .pw span:first-child')
      .allInnerTexts();
    for (const pj of shortProjects) {
      expect([
        'Digitization Queue',
        'Audiobooks Queue',
        'Cover Design',
        'Typesetting',
        'Editorial',
        'Proofreading',
      ]).toContain(pj);
    }

    // Disabled Message buttons in stuck rows match Task 13 style
    const firstMsgBtn = page.locator('.sb .rw [data-mk] button').first();
    await expect(firstMsgBtn).not.toHaveAttribute('aria-disabled', 'true');
    await expect(firstMsgBtn).not.toHaveAttribute('title', /.+/);

    // Open full stuck list via "See all N" -> ?list=stuck
    const moreBtn = page.locator('.sb [data-more]');
    const totalMatch = (await moreBtn.innerText()).match(/See all (\d+)/);
    expect(totalMatch).not.toBeNull();
    const totalCount = Number(totalMatch[1]);
    expect(totalCount).toBeGreaterThan(10);

    await moreBtn.click();
    await expect(page).toHaveURL(/\?list=stuck$/);
    await expect(page.locator('#tp[open]')).toBeVisible();
    await expect(page.locator('#sl .rw')).toHaveCount(totalCount);
    await expect(page.locator('#sn')).toHaveText(`${totalCount} books, newest first`);
    await expect(page.locator('.sfn .lk')).toBeHidden();

    // Multi-assignee book appears once and names both assignees
    const sharedRows = page.locator('#sl .rw', { hasText: 'ضوء آخر النهار' });
    await expect(sharedRows).toHaveCount(1);
    await expect(sharedRows.first()).toContainText('Nour Salem');
    await expect(sharedRows.first()).toContainText('Tessa');

    // Hidden assignee shows "Assigned to someone not shown" and no Message button
    const hiddenRow = page.locator('#sl .rw', { hasText: 'Hidden Shelf Ledger' });
    await expect(hiddenRow).toHaveCount(1);
    await expect(hiddenRow).toContainText('Assigned to someone not shown');
    await expect(hiddenRow.locator('[data-mk] button')).toHaveCount(0);

    // Search by book title, person, project, step, tag
    await page.fill('#sq', 'salt lantern');
    await expect(page.locator('#sl .rw')).toHaveCount(1);
    await expect(page.locator('#sl .rw')).toContainText('The Salt Lantern');
    await expect(page.locator('#sn')).toHaveText(`1 of ${totalCount} match`);

    await page.fill('#sq', 'felix');
    const felixCount = await page.locator('#sl .rw').count();
    expect(felixCount).toBeGreaterThanOrEqual(2);

    await page.fill('#sq', 'audiobooks');
    const abRows = await page.locator('#sl .rw .pw span:first-child').allInnerTexts();
    expect(abRows.length).toBeGreaterThanOrEqual(3);
    expect(abRows.every((x) => x === 'Audiobooks Queue')).toBe(true);

    await page.fill('#sq', 'pending review');
    await expect(page.locator('#sl .rw')).toHaveCount(1);
    await expect(page.locator('#sl .rw')).toContainText('Northern Ferry Audio');

    await page.fill('#sq', 'fixed layout');
    const flCount = await page.locator('#sl .rw').count();
    expect(flCount).toBeGreaterThanOrEqual(2);

    // Arabic letter normalization (إ→ا, ى→ي, ة→ه, آ→ا)
    await page.fill('#sq', 'رسائل الي صديق');
    await expect(page.locator('#sl .rw')).toHaveCount(1);
    await expect(page.locator('#sl .rw')).toContainText('رسائل إلى صديق');

    await page.fill('#sq', 'المدينه');
    await expect(page.locator('#sl .rw')).toHaveCount(1);
    await expect(page.locator('#sl .rw')).toContainText('ظلال المدينة');

    await page.fill('#sq', 'اخر النهار');
    await expect(page.locator('#sl .rw')).toHaveCount(1);
    await expect(page.locator('#sl .rw')).toContainText('ضوء آخر النهار');

    // Empty search -> "No stuck book matches", Clear filters resets and focuses #sq
    await page.fill('#sq', 'zzz <b>');
    await expect(page.locator('#sl')).toContainText('No stuck book matches');
    await expect(page.locator('#sn')).toHaveText(`0 of ${totalCount} match`);
    await page.click('#sl [data-sclr]');
    await expect(page.locator('#sl .rw')).toHaveCount(totalCount);
    await expect(page.locator('#sq')).toHaveValue('');
    await expect(page.locator('#sq')).toBeFocused();

    // Filters: Nobody assigned, combined 3 filters, Clear filters link, Stuck today toggle
    await page.selectOption('#sf-who', '-');
    await expect(page.locator('#sl .rw')).toHaveCount(1);
    await expect(page.locator('#sl .rw')).toContainText('Unclaimed Harbor Notes');
    await expect(page.locator('#sl .rw')).toContainText('Nobody assigned');

    await page.selectOption('#sf-who', '106');
    await page.selectOption('#sf-pj', 'Audiobooks Queue');
    await page.selectOption('#sf-st', 'qc');
    await expect(page.locator('#sl .rw')).toHaveCount(1);
    await expect(page.locator('#sl .rw')).toContainText('Salt Marsh Chronicles');
    await expect(page.locator('#sn')).toHaveText(`1 of ${totalCount} match`);

    await page.click('.sfn .lk');
    await expect(page.locator('#sl .rw')).toHaveCount(totalCount);
    await expect(page.locator('#sf-who')).toHaveValue('');
    await expect(page.locator('.sfn .lk')).toBeHidden();

    // Stuck today button + search
    await page.locator('.tdy:visible').click();
    await expect(async () => {
      const todayRows = await page.locator('#sl .rw .who').allTextContents();
      expect(todayRows.length).toBeGreaterThanOrEqual(2);
      expect(todayRows.every((t) => t.includes('Stuck today'))).toBe(true);
    }).toPass({ timeout: 5000 });

    await page.fill('#sq', 'tessa');
    await expect(page.locator('#sl .rw')).toContainText(['The Salt Lantern']);

    // Close and reopen -> opens clean
    await page.click('#tp [data-close]');
    await expect(page.locator('#tp[open]')).toHaveCount(0);
    await page.click('.sb [data-more]');
    await expect(page.locator('#sl .rw')).toHaveCount(totalCount);
    await page.click('#tp [data-close]');
  });

  test('Projects: open counts, bar, step count drilldown, "counted Sunday", "?" for missing count, Files Exceptions counts only', async ({
    page,
  }) => {
    await setup(page, { workspace: withRichBooks });
    await page.goto('/');
    await expect(page.locator('.cd')).toHaveCount(8);

    await openTabIfNarrow(page, 'proj');
    const pjs = page.locator('.pjs');
    await expect(pjs).toBeVisible();
    await expect(pjs.locator('.pj')).toHaveCount(4);

    // Digitization Queue: backlog count 5,581 says "counted Sunday"
    const digRow = pjs.locator('.pj', { hasText: 'Digitization Queue' });
    await expect(digRow).toContainText('5,581');
    await expect(digRow).toContainText('counted Sunday');
    await expect(digRow.locator('.mx i').first()).toBeVisible();

    // Audiobooks Queue: missing backlog count shows "?", never 0
    const abRow = pjs.locator('.pj', { hasText: 'Audiobooks Queue' });
    const abBacklogPill = abRow.locator('.st', { hasText: 'backlog' });
    await expect(abBacklogPill.locator('em')).toHaveText('?');

    // Projects list shows "3 projects open"
    const projRow = pjs.locator('.pj', { hasText: /^Projects/ });
    await expect(projRow).toContainText('3 projects open');

    // Files Exceptions: counts only — no bar (.mx), no stuck buttons ([data-cut]), shows count and "counted Sunday"
    const feRow = pjs.locator('.pj', { hasText: 'Files Exceptions' });
    await expect(feRow).toContainText('Counts only');
    await expect(feRow).toContainText('1,208');
    await expect(feRow).toContainText('counted Sunday');
    await expect(feRow.locator('.mx')).toHaveCount(0);
    await expect(feRow.locator('[data-cut]')).toHaveCount(0);

    // Footer note explains books stuck here vs Services
    await expect(pjs.locator('.pjn')).toContainText('books are stuck here');
    await expect(pjs.locator('.pjn')).toContainText('in Services');

    // Clicking a step count button opens StuckList pre-filtered to that project and step
    const cutBtn = page.locator('[data-cut="Digitization Queue|help"]');
    const cutMatch = (await cutBtn.innerText()).match(/(\d+) stuck/);
    expect(cutMatch).not.toBeNull();
    const expectedCut = Number(cutMatch[1]);
    await cutBtn.click();

    await expect(page).toHaveURL(/\?list=stuck$/);
    await expect(page.locator('#sl .rw')).toHaveCount(expectedCut);
    await expect(page.locator('#sf-pj')).toHaveValue('Digitization Queue');
    await expect(page.locator('#sf-st')).toHaveValue('help');
    await page.click('#tp [data-close]');
  });

  test('Services: 4 stages, "Our turn." emphasis, "See all" only when hidden, No Current Action with unknown action name, and ServiceList filters', async ({
    page,
  }) => {
    await setup(page, { workspace: withRichBooks });
    await page.goto('/');
    await expect(page.locator('.cd')).toHaveCount(8);

    await openTabIfNarrow(page, 'svc');
    const svs = page.locator('.svs');
    await expect(svs).toBeVisible();
    await expect(svs).toContainText('services open');
    await expect(svs).toContainText('1 not started');
    await expect(svs).toContainText('1 on hold');

    // Four stages, "Our turn." bold and neutral on Ready to send and Client replied
    const stageInfo = await page.evaluate(() =>
      [...document.querySelectorAll('.sgc')].map((el) => {
        const b = el.querySelector('.sh2 span b');
        return {
          our: b ? b.innerText : '',
          color: b ? getComputedStyle(b).color : '',
          weight: b ? Number(getComputedStyle(b).fontWeight) : 0,
        };
      }),
    );
    expect(stageInfo).toHaveLength(4);
    expect(stageInfo.map((x) => x.our)).toEqual(['', 'Our turn.', '', 'Our turn.']);
    for (const s of stageInfo.filter((x) => x.our)) {
      expect(s.weight).toBeGreaterThanOrEqual(600);
      const [r, , b] = s.color.match(/[\d.]+/g).map(Number);
      expect(Math.abs(r - b)).toBeLessThanOrEqual(20);
    }

    // "See all" only when something is hidden (send has 7 > 5 -> "See all 7"; work/client/reply <= limit -> no "See all")
    const seeAllOk = await page.evaluate(() =>
      [...document.querySelectorAll('.sgc')].every((el) => {
        const total = Number(el.querySelector('.sh2 b').innerText);
        const shown = el.querySelectorAll('.sl li:not(.no)').length;
        const more = el.querySelector('.more');
        return more ? total > shown && more.innerText === `See all ${total}` : total === shown;
      }),
    );
    expect(seeAllOk).toBe(true);

    // No Current Action bar -> clicking "See them" opens ServiceList showing unknown action "Printing" by name
    await expect(svs.locator('.svn')).toContainText('2 services have no Current Action');
    await svs.locator('.svn [data-sa="none"]').click();
    await expect(page).toHaveURL(/\?list=services$/);
    await expect(page.locator('#tp[open]')).toBeVisible();
    await expect(page.locator('#tp')).toContainText('No Current Action, 2');
    await expect(page.locator('#tp')).toContainText('Printing');
    await page.click('#tp [data-close]');

    // Hero services counter opens ServiceList grouped as "Services that need us" with search & filters
    await page.click('.hero .k button[data-go="svc"]');
    await expect(page).toHaveURL(/\?list=services$/);
    await expect(page.locator('#tp')).toContainText('Services that need us');
    await expect(page.locator('#tp .gh3')).toHaveCount(2);

    // Filter inside ServiceList by search and project/kind
    await page.fill('#svq', 'cedar');
    await expect(page.locator('#svl li:not(.no)')).toHaveCount(1);
    await expect(page.locator('#svl')).toContainText('The Cedar Press');

    await page.fill('#svq', '');
    await page.selectOption('#svf-kind', 'Proofreading');
    await expect(page.locator('#svl li:not(.no)')).toHaveCount(1);
    await expect(page.locator('#svl')).toContainText('Copper Bridges');

    await page.click('#tp [data-close]');
  });

  test('non-exact waiting time shows "since at least 3 Jan", and stale recording run (>3h) shows a note beside waiting times', async ({
    page,
  }) => {
    const nowJan = cairoMs('2027-01-06', '13:30');
    await setup(page, {
      now: nowJan,
      workspace: (ws) => {
        withNonExactJan3(ws);
        withStaleRecording(ws);
      },
    });
    await page.goto('/');
    await expect(page.locator('.cd')).toHaveCount(8);

    await openTabIfNarrow(page, 'svc');
    const svs = page.locator('.svs');
    // Non-exact waiting time shows "since at least 3 Jan"
    await expect(svs).toContainText('since at least 3 Jan');

    // Note beside services waiting times when last good recording run is > 3 hours old
    await expect(svs.locator('.sv-rec')).toBeVisible();
    await expect(svs.locator('.sv-rec')).toContainText(/waiting times/i);

    // Also appears in ServiceList dialog
    await page.click('.hero .k button[data-go="svc"]');
    await expect(page.locator('#tp .sv-rec')).toBeVisible();
    await page.click('#tp [data-close]');
  });

  test('quiet workspace shows "Nothing is stuck" and 0 in waiting stages', async ({ page }) => {
    await setup(page, { workspace: withQuietBooks });
    await page.goto('/');
    await expect(page.locator('.cd')).toHaveCount(8);

    await openTabIfNarrow(page, 'stuck');
    await expect(page.locator('.sb')).toContainText('Nothing is stuck');

    await openTabIfNarrow(page, 'svc');
    const stageCounts = await page.locator('.sh2 > b').allInnerTexts();
    expect(stageCounts).toEqual(['0', '0', '0', '0']);
  });

  test('while how long books are in their step is not known, no list, number or green text says that nothing is stuck', async ({ page }) => {
    const fail = { since: 'clickup_down' };
    await setup(page, { workspace: withOneBook, fail });
    await page.goto('/');
    await expect(page.locator('.cd')).toHaveCount(8);
    await openTabIfNarrow(page, 'stuck');
    const box = page.locator('.sb');
    await expect(box).toContainText('Not known if a book is stuck');
    await expect(box).toContainText('Not known: how long 1 book has been in its step.');
    await expect(box).not.toContainText('Nothing is stuck');
    await expect(box.locator('.ph2 .mut')).toHaveText(/^\?/);
    await expect(page.locator('.hero .k > *', { hasText: 'stuck today' }).locator('b')).toHaveText('?');

    delete fail.since;
    await box.locator('[data-try]').click();
    await expect(box).toContainText('Nothing is stuck');
  });

  test('known stuck books stay on the page while other times are not known, under a count that says so', async ({ page }) => {
    await setup(page, { fail: { since: 'clickup_down' } });
    await page.goto('/');
    await expect(page.locator('.cd')).toHaveCount(8);
    await openTabIfNarrow(page, 'stuck');
    const box = page.locator('.sb');
    await expect(box).toContainText('Copper Bridges'); // due today
    await expect(box.locator('.ph2 .mut')).toContainText('?, newest first');
    await expect(box.locator('.sbn')).toContainText('Not known: how long');

    await page.goto('/?list=stuck');
    await expect(page.locator('#sn')).toHaveText('? books, newest first');
    await expect(page.locator('#tp')).toContainText('Copper Bridges');
    await expect(page.locator('#tp .sfh')).toContainText('Not known: how long');
    await expect(page.locator('.tdy:visible em').first()).toHaveText('?');
  });

  test('a tab that is hidden before the times came does not say that nothing is stuck', async ({ page }) => {
    let release;
    const held = new Promise((resolve) => { release = resolve; });
    let isHeld = true;
    await setup(page, {
      workspace: withOneBook,
      delay: (url) => (isHeld && url.pathname === '/api/read/since' ? held : undefined),
    });
    await page.goto('/');
    await expect(page.locator('.cd')).toHaveCount(8);
    await openTabIfNarrow(page, 'stuck');
    await setHidden(page, true);
    isHeld = false;
    release();
    await expect(page.locator('.sb .ph2 .mut')).toHaveText('?');
    await expect(page.locator('.sb')).not.toContainText('Nothing is stuck');
    await setHidden(page, false);
    await expect(page.locator('.sb')).toContainText('Nothing is stuck');
  });

  test('without the projects, the due dates of services are not known, so the stuck list is not complete', async ({ page }) => {
    await setup(page, { workspace: withQuietBooks, fail: { projects: 'clickup_down' } });
    await page.goto('/');
    await expect(page.locator('.cd')).toHaveCount(8);
    await openTabIfNarrow(page, 'stuck');
    await expect(page.locator('.sb')).toContainText('Not known: the due dates of services.');
    await expect(page.locator('.sb')).not.toContainText('Nothing is stuck');
  });

  test('stuck services are a least count while the projects are missing, also before the books are there', async ({ page }) => {
    await setup(page, { fail: { projects: 'clickup_down', books: 'clickup_down' } });
    await page.goto('/');
    await expect(page.locator('.cd')).toHaveCount(8);
    await openTabIfNarrow(page, 'svc');
    const counts = page.locator('.svs .sh2 em');
    await expect(counts.first()).toHaveText(/^at least \d+ stuck$/);
    for (const text of await counts.allInnerTexts()) expect(text).toMatch(/^at least \d+ stuck$/);
  });

  for (const [missing, here, services] of [
    ['since', /^At least \d+ books? (is|are) stuck here\. \d+ more (is|are) in Services\.$/, /^\d+ stuck$/],
    ['projects', /^\d+ books? (is|are) stuck here\. At least \d+ more (is|are) in Services\.$/, /^at least \d+ stuck$/],
  ]) {
    test(`without ${missing}, only the stuck count that rests on it is a least count`, async ({ page }) => {
      await setup(page, { workspace: withRichBooks, fail: { [missing]: 'clickup_down' } });
      await page.goto('/');
      await expect(page.locator('.cd')).toHaveCount(8);
      await openTabIfNarrow(page, 'proj');
      await expect(page.locator('.pjs .pjn')).toHaveText(here);
      await expect(page.locator('.pjs .ps small').first()).toHaveText(missing === 'since' ? /^at least \d+ stuck$/ : /^\d+ stuck$/);
      await openTabIfNarrow(page, 'svc');
      await expect(page.locator('.svs .sh2 em').first()).toHaveText(services);
    });
  }

  test('a search while some are not known says that only the known ones were searched', async ({ page }) => {
    await setup(page, { fail: { since: 'clickup_down' } });
    await page.goto('/?list=stuck');
    await page.fill('#sq', 'copper');
    await expect(page.locator('#sn')).toHaveText('2 match among the known ones');
    await page.fill('#sq', 'no such book');
    await expect(page.locator('#sn')).toHaveText('0 match among the known ones');
  });

  test('a service has one waiting time, in working days, on Today and in the panel of its person', async ({ page }) => {
    // From Thursday 17 to Sunday 20: four days by the calendar, one working day. Its limit is 3.
    await setup(page, {
      now: cairoMs('2026-12-20', '13:30'),
      workspace: (ws) => {
        ws.store.actions = ws.store.actions.map((row) =>
          row.task_id === 'tsk_ts_2' ? { ...row, first_seen: cairoMs('2026-12-17', '10:00') } : row);
      },
    });
    await page.goto('/');
    await expect(page.locator('.cd')).toHaveCount(8);
    await openTabIfNarrow(page, 'svc');
    const row = page.locator('.svs li', { hasText: 'ليالي المطر' });
    await expect(row.locator('> span').last()).toHaveText('1 day');
    await page.goto('/?person=107');
    await expect(page.locator('#dlg .se', { hasText: 'ليالي المطر' }).locator('b').last()).toHaveText('1 day');
  });

  test('300 stuck books and 300 services open fast and scroll smoothly', async ({ page }) => {
    await setup(page, { workspace: with300BooksAndServices });
    await page.goto('/');
    await expect(page.locator('.cd h3 button')).toHaveCount(8);

    // Wait for both 300-item sources to finish loading before timing the dialog open
    await openTabIfNarrow(page, 'stuck');
    const moreBtn = page.locator('.sb [data-more]');
    await expect(moreBtn).toBeVisible();
    const svcCounter = page.locator('.hero .k button[data-go="svc"]');
    await expect(svcCounter).toBeVisible();

    // 300 stuck books open fast and scroll smoothly
    expect(await timeOpening(page, moreBtn, page.locator('#sl .rw'))).toBeLessThan(LIST_OPENS_WITHIN_MS);

    const stuckScrolled = await page.evaluate(() => {
      const el = document.getElementById('sl');
      el.scrollTop = el.scrollHeight;
      return { scrollTop: el.scrollTop, scrollHeight: el.scrollHeight, clientHeight: el.clientHeight };
    });
    expect(stuckScrolled.scrollHeight).toBeGreaterThan(stuckScrolled.clientHeight);
    expect(stuckScrolled.scrollTop).toBeGreaterThan(0);
    await page.click('#tp [data-close]');

    // 300 services open fast and scroll smoothly
    expect(await timeOpening(page, svcCounter, page.locator('#svl li:not(.no)'))).toBeLessThan(LIST_OPENS_WITHIN_MS);

    const svcScrolled = await page.evaluate(() => {
      const el = document.getElementById('svl');
      el.scrollTop = el.scrollHeight;
      return { scrollTop: el.scrollTop, scrollHeight: el.scrollHeight, clientHeight: el.clientHeight };
    });
    expect(svcScrolled.scrollHeight).toBeGreaterThan(svcScrolled.clientHeight);
    expect(svcScrolled.scrollTop).toBeGreaterThan(0);
    await page.click('#tp [data-close]');
  });

  test('no sideways scroll and panels fit at 390, 820, 1440 in dark and light; saves screenshots', async ({
    page,
  }) => {
    test.slow(); // three sizes in two modes
    mkdirSync(SHOTS_DIR, { recursive: true });
    await setup(page, { workspace: withRichBooks });

    for (const { width, height, narrow } of SIZES) {
      await page.setViewportSize({ width, height });
      await page.goto('/');
      await expect(page.locator('.cd h3 button')).toHaveCount(8);
      if (!narrow) {
        await expect(page.locator('.sb .rw').first()).toBeVisible();
        await expect(page.locator('.svs .sgs')).toBeVisible();
      } else {
        await expect(page.locator('.hero .k button[data-go="svc"]')).toBeVisible();
      }

      for (const mode of ['dark', 'light']) {
        await page.click(`button[data-mode="${mode}"]`);
        await expect(page.locator('html')).toHaveAttribute('data-mode', mode);

        if (narrow) {
          for (const tab of ['stuck', 'proj', 'svc']) {
            await page.click(`.sgm.nar button[data-low="${tab}"]`);
            const fit = await page.evaluate(() => ({
              docFit: document.documentElement.scrollWidth <= window.innerWidth,
              pnFit: [...document.querySelectorAll('.pn,.hero,.cd')].every(
                (el) => el.offsetParent === null || el.scrollWidth <= el.clientWidth + 1,
              ),
            }));
            expect(fit.docFit, `${width} ${mode} ${tab} doc overflow`).toBe(true);
            expect(fit.pnFit, `${width} ${mode} ${tab} panel overflow`).toBe(true);
          }
          await page.click('.sgm.nar button[data-low="stuck"]');
          if (test.info().project.name === 'chromium') await page.screenshot({
            path: join(SHOTS_DIR, `books-stuck-${width}-${mode}.png`),
            fullPage: true,
          });
          await page.click('.sgm.nar button[data-low="svc"]');
          if (test.info().project.name === 'chromium') await page.screenshot({
            path: join(SHOTS_DIR, `books-svc-${width}-${mode}.png`),
            fullPage: true,
          });
        } else {
          const fit = await page.evaluate(() => ({
            docFit: document.documentElement.scrollWidth <= window.innerWidth,
            pnFit: [...document.querySelectorAll('.pn,.hero,.cd')].every(
              (el) => el.scrollWidth <= el.clientWidth + 1,
            ),
          }));
          expect(fit.docFit, `${width} ${mode} doc overflow`).toBe(true);
          expect(fit.pnFit, `${width} ${mode} panel overflow`).toBe(true);

          if (test.info().project.name === 'chromium') await page.screenshot({
            path: join(SHOTS_DIR, `books-${width}-${mode}.png`),
            fullPage: true,
          });
        }
      }
    }
  });
});
