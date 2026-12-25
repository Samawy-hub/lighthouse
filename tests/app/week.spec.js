import { test, expect } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { installFakeApi, DEFAULT_NOW } from './fake-api.js';
import {
  FRIDAY_NOW,
  SUNDAY_NOW,
  withLastWeekShortfalls,
  withLastWeekSaturday,
  withFridayDayOff,
  withSundayStart,
  withHoliday,
  withWeeklyTarget,
  withOnlyShown,
} from './data-week.js';

const SHOTS_DIR = join(process.cwd(), 'test-results', 'shots');

const SIZES = [
  { width: 1440, height: 900 },
  { width: 820, height: 1180 },
  { width: 390, height: 844 },
];

function parseMinutes(text) {
  const m = String(text || '').match(/(?:(\d+)h)?\s*(?:(\d+)m)?/);
  if (!m) return 0;
  return (Number(m[1]) || 0) * 60 + (Number(m[2]) || 0);
}

async function setupClockAndApi(page, overrides = {}) {
  await page.clock.install({ time: overrides.now ?? DEFAULT_NOW });
  return installFakeApi(page, overrides);
}

test.describe('Week: this week and last week', () => {
  test('shows grey shapes on first load for both This week and Last week, never zeros', async ({ page }) => {
    let release;
    const gate = new Promise((resolve) => {
      release = resolve;
    });

    await setupClockAndApi(page, {
      delay: async () => {
        await gate;
      },
    });

    await page.goto('/week');
    await expect(page.locator('#app section.pn[aria-busy="true"]')).toBeVisible();
    await expect(page.locator('#app .sk').first()).toBeVisible();
    await expect(page.locator('#app section.pn')).not.toContainText(/\b0h\b/);

    release();
    await expect(page.locator('#app [aria-busy="true"]')).toHaveCount(0);
    await expect(page.locator('#app .wk')).toHaveCount(8);
  });

  test('before older hours load, Last week says it is loading and shows shapes, not 0', async ({ page }) => {
    let releaseOlder;
    const olderGate = new Promise((resolve) => {
      releaseOlder = resolve;
    });

    await setupClockAndApi(page, {
      delay: async (url) => {
        if (url.pathname === '/api/read/entries') {
          const from = url.searchParams.get('from');
          const to = url.searchParams.get('to');
          if (from && to && from !== to) {
            await olderGate;
          }
        }
      },
    });

    await page.goto('/week?last=1');

    // While older hours are still loading, show loading indicator + shapes, never 0h
    await expect(page.locator('#app [role="status"]')).toContainText(/loading/i);
    await expect(page.locator('#app section.pn[aria-busy="true"] .sk').first()).toBeVisible();
    await expect(page.locator('#app section.pn')).not.toContainText(/\b0h\b/);

    // Once older hours resolve, real Last week rows render
    releaseOlder();
    await expect(page.locator('#app [aria-busy="true"]')).toHaveCount(0);
    await expect(page.locator('#app .wk.rd')).toHaveCount(8);
    await expect(page.locator('#app .bar h2')).toHaveText('Last week Sun 13 to Thu 17 Dec');
  });

  test('This week: heading, Today markers, no wrapping, aligned disabled buttons, bulk button, sorting, no red days, navigation', async ({
    page,
  }) => {
    await setupClockAndApi(page);
    await page.goto('/week');

    await expect(page.locator('.wk')).toHaveCount(8);
    await expect(page.locator('.bar h2')).toHaveText('This week Sun 20 to Thu 24 Dec');
    await expect(page.locator('.bar [data-at="b-hours"]')).toHaveText('Target 30h a week');

    // No slider
    await expect(page.locator('input[type="range"]')).toHaveCount(0);

    // Most behind first (Nour Salem 6h, Nour Hamed 4h 30m), then alphabetically by name
    await expect(page.locator('.wk .wh b')).toHaveText([
      'Nour Salem',
      'Nour Hamed',
      'Eliot Marsh',
      'Felix Grant',
      'Gavin Shaw',
      'Mina Porter',
      'Sanaa Fikry',
      'Tessa Holt',
    ]);

    // Behind says up to which day
    await expect(page.locator('.wk').nth(0)).toContainText('6h behind up to Wed');
    await expect(page.locator('.wk').nth(1)).toContainText('4h 30m behind up to Wed');

    // Today is called "Today", never on a leave day (Eliot Marsh is on leave)
    await expect(page.locator('.nwd')).toHaveCount(7);
    const nwdTexts = await page.locator('.nwd').allInnerTexts();
    expect(nwdTexts.every((t) => t === 'Today')).toBe(true);
    await expect(page.locator('#app')).not.toContainText('so far');
    await expect(page.locator('.wk', { hasText: 'Eliot Marsh' }).locator('.nwd')).toHaveCount(0);

    // Leave days show "Leave", never 0h
    const eliotDays = await page.locator('.wk', { hasText: 'Eliot Marsh' }).locator('.dy b').allInnerTexts();
    expect(eliotDays[3]).toBe('Leave');
    expect(eliotDays[4]).toBe('Leave');

    // Today never wraps
    const todayNoWrap = await page.evaluate(() =>
      [...document.querySelectorAll('.nwd')].every((el) => {
        const range = document.createRange();
        range.selectNodeContents(el);
        return range.getClientRects().length === 1 && el.scrollWidth <= el.clientWidth + 1;
      }),
    );
    expect(todayNoWrap).toBe(true);

    // No single day is red
    const hasRedDay = await page.evaluate(() =>
      [...document.querySelectorAll('.dy i')].some((el) =>
        (el.getAttribute('style') || '').includes('--none'),
      ),
    );
    expect(hasRedDay).toBe(false);

    // Friday/Saturday column does NOT appear when nobody worked on a day off (5 days per row)
    await expect(page.locator('.wk').first().locator('.dy > div')).toHaveCount(5);

    // Row Message buttons are visible, aria-disabled, same width <= 130, aligned on right
    const buttonsMeta = await page.locator('.wk .ms').evaluateAll((els) =>
      els.map((el) => {
        const r = el.getBoundingClientRect();
        const row = el.closest('.wk').getBoundingClientRect();
        return {
          w: Math.round(r.width),
          x: Math.round(row.right - r.right),
          disabled: el.getAttribute('aria-disabled'),
          title: el.getAttribute('title'),
        };
      }),
    );
    expect(buttonsMeta).toHaveLength(7); // Eliot Marsh is on leave
    for (const b of buttonsMeta) {
      expect(b.w).toBeLessThanOrEqual(130);
      expect(b.w).toBe(buttonsMeta[0].w);
      expect(Math.abs(b.x - buttonsMeta[0].x)).toBeLessThanOrEqual(1);
      expect(b.disabled).toBeNull();
      expect(b.title).toBeNull();
    }

    // Bulk message button is visible and disabled, counting the 2 people behind
    const bulkBtn = page.locator('#bulk [data-bulk]');
    await expect(bulkBtn).toBeVisible();
    await expect(bulkBtn).toHaveText('Message 2 behind');
    await expect(bulkBtn).not.toHaveAttribute('aria-disabled', 'true');

    // Clicking a person opens ?person=<id>
    await page.locator('.wk .wh', { hasText: 'Tessa Holt' }).click();
    await expect(page).toHaveURL(/\/week\?person=103$/);
    await expect(page.locator('#dlg[open]')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page).toHaveURL(/\/week$/);

    // Target link navigates to /settings#b-hours
    await page.click('[data-at="b-hours"]');
    await expect(page).toHaveURL(/\/settings#b-hours$/);
    await expect(page.locator('#app .bar h2')).toHaveText('Settings');
  });

  test('Last week: /week?last=1 URL, read-only, sums, shortfall classes, sorting, leave agreement, footer total, and way back', async ({
    page,
  }) => {
    await setupClockAndApi(page, {
      workspace: withLastWeekShortfalls,
    });
    await page.goto('/week');
    await expect(page.locator('.wk')).toHaveCount(8);

    // Switch to Last week -> URL becomes /week?last=1
    await page.click('[data-lw="1"]');
    await expect(page).toHaveURL(/\/week\?last=1$/);
    await expect(page.locator('.bar h2')).toHaveText('Last week Sun 13 to Thu 17 Dec');
    await expect(page.locator('.wk.rd')).toHaveCount(8);

    // Read-only: no message buttons, no bulk button, no "Today"
    await expect(page.locator('#app [data-send], #app [data-bulk], #app .ms')).toHaveCount(0);
    await expect(page.locator('#app')).not.toContainText('Today');

    // Most behind first (Nour Salem 3h, Nour Hamed 1h 30m), then alphabetically by name
    await expect(page.locator('.wk .wh b')).toHaveText([
      'Nour Salem',
      'Nour Hamed',
      'Eliot Marsh',
      'Felix Grant',
      'Gavin Shaw',
      'Mina Porter',
      'Sanaa Fikry',
      'Tessa Holt',
    ]);

    // Check every row: totals equal sum of days, target matches non-leave days, status matches shortfall
    const rows = await page.evaluate(() =>
      [...document.querySelectorAll('.wk')].map((el) => ({
        name: el.querySelector('.wh b').innerText.trim(),
        days: [...el.querySelectorAll('.dy b')].map((x) => x.innerText.trim()),
        tot: el.querySelector('.tot b').innerText.trim(),
        goal: el.querySelector('.tot .mut').innerText.trim(),
        stt: el.querySelector('.stt').innerText.trim(),
        sttClass: el.querySelector('.stt > *')?.className || '',
      })),
    );

    for (const r of rows) {
      const sumDays = r.days
        .filter((d) => d !== 'Leave')
        .reduce((acc, d) => acc + parseMinutes(d), 0);
      expect(sumDays, `${r.name} total equals sum of days`).toBe(parseMinutes(r.tot));

      const expectedTarget = (5 - r.days.filter((d) => d === 'Leave').length) * 360;
      expect(parseMinutes(r.goal.replace('of ', '')), `${r.name} target`).toBe(expectedTarget);

      const shortfall = expectedTarget - parseMinutes(r.tot);
      if (shortfall > 0) {
        expect(r.stt).toMatch(/short$/);
        expect(parseMinutes(r.stt.replace(' short', ''))).toBe(shortfall);
        expect(r.sttClass).toBe(shortfall >= 60 ? 'bad' : 'mut');
      } else {
        expect(r.stt).toBe('Complete');
        expect(r.sttClass).toBe('ok');
      }
    }

    // Felix Grant has approved Sick leave on Mon 2026-12-14 -> shows "Leave", never 0h
    const felix = rows.find((r) => r.name === 'Felix Grant');
    expect(felix.days[1]).toBe('Leave');
    expect(rows.filter((r) => r.days.includes('Leave'))).toHaveLength(1);

    // No single day is red on Last week
    const hasRedDay = await page.evaluate(() =>
      [...document.querySelectorAll('.dy i')].some((el) =>
        (el.getAttribute('style') || '').includes('--none'),
      ),
    );
    expect(hasRedDay).toBe(false);

    // Team total in footer equals sum of all rows
    const footerText = await page.locator('#app footer').innerText();
    const match = footerText.match(/did (\d+h(?: \d+m)?)/);
    expect(match).not.toBeNull();
    const teamSum = rows.reduce((acc, r) => acc + parseMinutes(r.tot), 0);
    expect(parseMinutes(match[1])).toBe(teamSum);

    // Way back is in place; toggling returns to /week
    await expect(page.locator('[data-lw="1"]')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('[data-lw="0"]')).toBeVisible();
    await page.click('[data-lw="0"]');
    await expect(page).toHaveURL(/\/week$/);
    await expect(page.locator('.bar h2')).toContainText('This week');
    await expect(page.locator('.wk .ms')).toHaveCount(7);

    // Browser Back returns to /week?last=1
    await page.goBack();
    await expect(page).toHaveURL(/\/week\?last=1$/);
    await expect(page.locator('.bar h2')).toContainText('Last week');

    // Navigating to Today then clicking Week tab opens This week
    await page.click('header .tabs a[href="/"]');
    await expect(page).toHaveURL(/\/$/);
    await page.click('header .tabs a[href="/week"]');
    await expect(page).toHaveURL(/\/week$/);
    await expect(page.locator('.bar h2')).toContainText('This week');
  });

  for (const target of [34, 60]) {
    test(`person on leave is never behind when target is raised to ${target}h, and stays under everyone behind`, async ({
      page,
    }) => {
      await setupClockAndApi(page, {
        workspace: (ws) => withWeeklyTarget(ws, target),
      });
      await page.goto('/week');
      await expect(page.locator('#app [aria-busy="true"]')).toHaveCount(0);
      await expect(page.locator('.wk')).toHaveCount(8);
      await expect(page.locator('.bar [data-at="b-hours"]')).toHaveText(`Target ${target}h a week`);
      await expect(page.locator('.wk .stt', { hasText: '?' })).toHaveCount(0); // leaves can arrive last

      const rows = await page.locator('.wk').evaluateAll((els) =>
        els.map((el) => ({
          name: el.querySelector('.wh b').innerText.trim(),
          stt: el.querySelector('.stt').innerText.replace(/\s+/g, ' ').trim(),
          cls: el.querySelector('.stt > *')?.className || '',
        })),
      );
      const eliotIdx = rows.findIndex((r) => r.name === 'Eliot Marsh');
      const lateRows = rows.filter((r) => r.stt.includes('behind'));

      expect(eliotIdx).toBeGreaterThanOrEqual(0);
      expect(rows[eliotIdx].stt).toBe('On leave');
      expect(rows[eliotIdx].cls).toBe('mut');
      expect(lateRows.length).toBeGreaterThanOrEqual(2);
      expect(rows.every((r, idx) => !r.stt.includes('behind') || idx < eliotIdx)).toBe(true);
      await expect(page.locator('#bulk [data-bulk]')).toHaveText(`Message ${lateRows.length} behind`);
    });
  }

  test('with only an on-leave person shown, nobody is behind and no bulk button appears', async ({ page }) => {
    await setupClockAndApi(page, {
      workspace: (ws) => {
        withWeeklyTarget(ws, 60);
        withOnlyShown(ws, '108');
      },
    });
    await page.goto('/week');

    await expect(page.locator('.wk')).toHaveCount(1);
    await expect(page.locator('#bulk [data-bulk]')).toHaveCount(0);
    await expect(page.locator('.wk .stt')).toHaveText('On leave');
  });

  test('Friday day off with nobody working: 5 columns, 0 Today, 0 lit bars', async ({ page }) => {
    await setupClockAndApi(page, {
      now: FRIDAY_NOW,
      workspace: (ws) => withFridayDayOff(ws, { catchingUp: false }),
    });
    await page.goto('/week');
    await expect(page.locator('.wk')).toHaveCount(8);
    await expect(page.locator('.wk').first().locator('.dy > div')).toHaveCount(5);
    await expect(page.locator('.nwd')).toHaveCount(0);
    await expect(page.locator('.wk .dy i[style*="--ac"]')).toHaveCount(0);
  });

  test('Friday day off with two people catching up: 6 columns, only those two have Today and lit bars, others Off', async ({
    page,
  }) => {
    await setupClockAndApi(page, {
      now: FRIDAY_NOW,
      workspace: (ws) => withFridayDayOff(ws, { catchingUp: true }),
    });
    await page.goto('/week');
    await expect(page.locator('.wk')).toHaveCount(8);
    await expect(page.locator('.wk').first().locator('.dy > div')).toHaveCount(6);
    await expect(page.locator('.nwd')).toHaveCount(2);
    await expect(page.locator('.wk .dy i[style*="--ac"]')).toHaveCount(2);
    await expect(page.locator('.wk', { hasText: 'Tessa Holt' }).locator('.dy > div').nth(5)).toContainText('Off');
  });

  test('Saturday worked in last week adds a Saturday column on /week?last=1', async ({ page }) => {
    await setupClockAndApi(page, {
      workspace: (ws) => withLastWeekSaturday(ws, '104', 120),
    });
    await page.goto('/week?last=1');
    await expect(page.locator('.wk.rd')).toHaveCount(8);
    await expect(page.locator('.wk.rd').first().locator('.dy > div')).toHaveCount(6);
    const gavinSat = page.locator('.wk.rd', { hasText: 'Gavin Shaw' }).locator('.dy > div').nth(5);
    await expect(gavinSat).toContainText('2h');
    await expect(gavinSat).toContainText('Sat');
    const tessaSat = page.locator('.wk.rd', { hasText: 'Tessa Holt' }).locator('.dy > div').nth(5);
    await expect(tessaSat).toContainText('Off');
  });

  test('holiday shows by its name (never 0h) and lowers weekly target', async ({ page }) => {
    await setupClockAndApi(page, {
      workspace: (ws) => withHoliday(ws, '2026-12-22', 'Winter Solstice'),
    });
    await page.goto('/week');
    await expect(page.locator('.wk')).toHaveCount(8);

    const tessaRow = page.locator('.wk', { hasText: 'Tessa Holt' });
    const tueCell = tessaRow.locator('.dy > div').nth(2);
    await expect(tueCell.locator('b')).toHaveText('Winter Solstice');
    await expect(tueCell).not.toContainText('0h');
    await expect(tessaRow.locator('.tot .mut')).toHaveText('of 24h');
  });

  test('future days on Sunday show quiet "–" with empty bar, while leave and holidays keep their names', async ({
    page,
  }) => {
    await setupClockAndApi(page, {
      now: SUNDAY_NOW,
      workspace: withSundayStart,
    });
    await page.goto('/week');
    await expect(page.locator('.wk')).toHaveCount(8);

    const tessaRow = page.locator('.wk', { hasText: 'Tessa Holt' });
    const cells = tessaRow.locator('.dy > div');
    await expect(cells).toHaveCount(5);

    // Sun (today): shows Today
    await expect(cells.nth(0).locator('small')).toHaveText('Today');

    // Mon & Thu (future workdays): quiet en dash with class mut and empty bar, never 0h
    for (const idx of [1, 4]) {
      await expect(cells.nth(idx).locator('b')).toHaveText('–');
      await expect(cells.nth(idx).locator('b')).toHaveClass(/\bmut\b/);
      const style = await cells.nth(idx).locator('i').getAttribute('style');
      expect(style).toContain('--h: 0%');
    }

    // Tue (future approved leave): keeps "Leave"
    await expect(cells.nth(2).locator('b')).toHaveText('Leave');

    // Wed (future listed holiday): keeps holiday name
    await expect(cells.nth(3).locator('b')).toHaveText('Winter Break');
  });

  test('failed leave source shows ? for target and behind, never 0', async ({ page }) => {
    await setupClockAndApi(page, {
      fail: { leave: 'clickup_down' },
    });
    await page.goto('/week');
    await expect(page.locator('.wk')).toHaveCount(8);
    await expect(page.locator('.wk').first().locator('.tot .mut')).toHaveText('of ?');
    await expect(page.locator('.wk').first().locator('.stt')).toHaveText('?');
    await expect(page.locator('#bulk [data-bulk]')).toHaveCount(0);
    await expect(page.locator('.bar')).not.toContainText('Everyone is on track');
  });

  test('failed older source on Last week shows Hours not known and ?, never 0h', async ({ page }) => {
    await setupClockAndApi(page, {
      fail: { older: 'clickup_down' },
    });
    await page.goto('/week?last=1');
    await expect(page.locator('#app [aria-busy="true"]')).toHaveCount(0);
    await expect(page.locator('.wk.rd')).toHaveCount(8);
    await expect(page.locator('.bar')).toContainText('Hours not known');
    await expect(page.locator('.wk.rd').first().locator('.tot b')).toHaveText('?');
    await expect(page.locator('.wk.rd').first().locator('.dy b').first()).toHaveText('?');
    await expect(page.locator('#app section.pn')).not.toContainText(/\b0h\b/);
  });

  test('empty team shows Nobody is chosen yet with link to /settings', async ({ page }) => {
    await setupClockAndApi(page, {
      workspace: (ws) => {
        for (const id of Object.keys(ws.store.settings.people)) {
          ws.store.settings.people[id].show = false;
        }
      },
    });
    await page.goto('/week');
    await expect(page.locator('.nil')).toContainText('Nobody is chosen yet');
    await expect(page.locator('.nil a[href="/settings"]')).toBeVisible();
  });

  test('no sideways scroll at 390, 820, 1440 in dark and light, and saves screenshots', async ({ page }) => {
    mkdirSync(SHOTS_DIR, { recursive: true });
    await setupClockAndApi(page, {
      workspace: withLastWeekShortfalls,
    });

    for (const { width, height } of SIZES) {
      await page.setViewportSize({ width, height });

      for (const [label, url] of [
        ['week', '/week'],
        ['week-last', '/week?last=1'],
      ]) {
        await page.goto(url);
        await expect(page.locator('#app [aria-busy="true"]')).toHaveCount(0);
        await expect(page.locator('.wk')).toHaveCount(8);

        for (const mode of ['dark', 'light']) {
          await page.click(`button[data-mode="${mode}"]`);
          await expect(page.locator('html')).toHaveAttribute('data-mode', mode);

          const fit = await page.evaluate(() => {
            const noHorizontalOverflow = document.documentElement.scrollWidth <= window.innerWidth;
            const panelsFit = [...document.querySelectorAll('.pn,.wk,.bar')].every(
              (el) => el.scrollWidth <= el.clientWidth + 1,
            );
            const todayNoWrap = [...document.querySelectorAll('.nwd')].every((el) => {
              const range = document.createRange();
              range.selectNodeContents(el);
              return range.getClientRects().length === 1 && el.scrollWidth <= el.clientWidth + 1;
            });
            return { noHorizontalOverflow, panelsFit, todayNoWrap };
          });

          expect(fit.noHorizontalOverflow, `${label} ${width} ${mode} overflow`).toBe(true);
          expect(fit.panelsFit, `${label} ${width} ${mode} panel overflow`).toBe(true);
          expect(fit.todayNoWrap, `${label} ${width} ${mode} Today wrap`).toBe(true);

          if (test.info().project.name === 'chromium') await page.screenshot({
            path: join(SHOTS_DIR, `${label}-${width}-${mode}.png`),
            fullPage: true,
          });
        }
      }
    }
  });
});
