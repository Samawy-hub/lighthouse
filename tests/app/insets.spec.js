import { test, expect } from '@playwright/test';
import { installFakeApi, DEFAULT_NOW } from './fake-api.js';
import { leaveServer, withLeave } from './data-leave-writes.js';

// The parts of an iPhone's screen that the clock, the camera and the home bar take, in an installed app.
const PORTRAIT = { size: { width: 393, height: 852 }, top: 59, bottom: 34, left: 0, right: 0 };
const LANDSCAPE = { size: { width: 852, height: 393 }, top: 0, bottom: 21, left: 59, right: 59 };

/** Every list is longer than the screen: more books and services, and more people in ClickUp than in the team. */
function withLongLists(ws) {
  withLeave(ws);
  for (const key of Object.keys(ws.tasks).filter((one) => one !== 'leave')) {
    const tasks = ws.tasks[key];
    ws.tasks[key] = tasks.flatMap((task) => [task, ...Array.from({ length: 8 }, (_, n) => ({ ...task, id: `${task.id}_${n}` }))]);
    for (const { id } of tasks) for (let n = 0; n < 8; n += 1) if (ws.since?.[id]) ws.since[`${id}_${n}`] = ws.since[id];
  }
  for (let n = 1; n <= 20; n += 1) {
    ws.members.team.members.push({ user: { id: 900 + n, username: `Newcomer ${n}`, profilePicture: null } });
  }
}

/** No browser here has insets, so the variables that app.css sets from env() are set by hand. */
async function open(page, { size, ...insets }, path = '/', ready = '.cd [data-open]') {
  await page.setViewportSize(size);
  await page.clock.install({ time: DEFAULT_NOW });
  await installFakeApi(page, { workspace: withLongLists, ...leaveServer().routes });
  await page.goto(path);
  await expect(page.locator(ready).first()).toBeVisible();
  await page.evaluate((all) => {
    for (const [side, px] of Object.entries(all)) document.documentElement.style.setProperty(`--sa${side[0]}`, `${px}px`);
  }, insets);
}

/** What can be read or pressed inside `where` and lies under an inset, or under the tabs. Only what is on the screen counts, and there must be some. */
const covered = (page, screen, where) =>
  page.evaluate(
    ({ where, top, bottom, left, right }) => {
      const tabs = document.querySelector('header .tabs');
      const isInDialog = Boolean(document.querySelector('dialog[open]'));
      const tabsTop = !isInDialog && getComputedStyle(tabs).position === 'fixed' ? tabs.getBoundingClientRect().top : Infinity;
      const out = [];
      let seen = 0;
      for (const el of document.querySelectorAll(where)) {
        const r = el.getBoundingClientRect();
        if (!r.width || r.bottom <= 0 || r.top >= innerHeight || el.closest('.vh, .lvl')) continue;
        seen += 1;
        const isTab = tabs.contains(el);
        const problems = [
          top > 0 && r.top < top - 0.5 && 'top', // without an inset it has only scrolled away
          r.bottom > innerHeight - bottom + 0.5 && 'bottom',
          !isTab && r.bottom > tabsTop + 0.5 && 'tabs',
          r.left < left - 0.5 && 'left',
          r.right > innerWidth - right + 0.5 && 'right',
        ].filter(Boolean);
        if (problems.length) out.push(`${el.tagName} "${el.textContent.trim().slice(0, 20)}": ${problems.join(', ')} ${JSON.stringify(r)}`);
      }
      return seen > 0 ? out : [`nothing on the screen: ${where}`];
    },
    { where, ...screen },
  );

const all = (box) => ['a', 'button', 'input', 'select', 'textarea', 'h1', 'h2', 'p'].map((tag) => `${box} ${tag}`).join(', ');
/** Rows that were never on the screen have only a guessed height, so the end moves while it scrolls. */
const toEnd = (locator) =>
  locator.evaluate(async (el) => {
    for (let last = -1; last !== el.scrollTop; ) {
      last = el.scrollTop;
      el.scrollTop = el.scrollHeight;
      await new Promise((resolve) => { requestAnimationFrame(() => requestAnimationFrame(resolve)); });
    }
  });

for (const [name, screen] of [['portrait', PORTRAIT], ['landscape', LANDSCAPE]]) {
  test.describe(`an installed iPhone, ${name}`, () => {
    test('the header, the end of each screen, and a toast', async ({ page }) => {
      await open(page, screen);
      expect(await covered(page, screen, all('header'))).toEqual([]);
      for (const path of ['/week', '/leaves', '/settings', '/']) {
        await page.locator(`header a[href="${path}"]`).click();
        await page.evaluate(() => scrollTo(0, 0));
        expect(await covered(page, { ...screen, bottom: 0 }, all('header')), path).toEqual([]);
        await page.waitForLoadState('networkidle');
        await toEnd(page.locator('html'));
        expect(await covered(page, { ...screen, top: 0 }, '#app > *'), path).toEqual([]);
        // What scrolls under the clock is not seen there.
        const over = await page.evaluate(() => getComputedStyle(document.body, '::before').height);
        expect(over, path).toBe(`${screen.top}px`);
      }
      await page.evaluate(() => scrollTo(0, 0));
      await page.locator('[data-ms="105"] button').click();
      await expect(page.locator('#toast')).toBeVisible();
      expect(await covered(page, screen, '#toast, #toast *')).toEqual([]);
    });

    test('the person panel and its message box', async ({ page }) => {
      await open(page, screen, '/?person=103', '#dlg[open]');
      const panel = page.locator('#dlg');
      expect(await covered(page, screen, '#dlg .hd *, #dlg .msg *')).toEqual([]);
      const sides = { ...screen, top: 0, bottom: -Infinity }; // the rest goes on below the screen, until it is scrolled
      expect(await covered(page, sides, all('#dlg'))).toEqual([]);
      await toEnd(panel);
      const box = await page.locator('#dlg .msg').boundingBox();
      expect(box.y + box.height).toBeCloseTo(screen.size.height, 0); // it goes down to the edge, its content does not
      expect(await covered(page, screen, '#dlg .msg *')).toEqual([]);
    });

    test('the person panel without a message box, for someone on leave', async ({ page }) => {
      await open(page, screen, '/?person=108', '#dlg[open] .hd');
      await page.waitForLoadState('networkidle');
      await expect(page.locator('#dlg .msg')).toHaveCount(0);
      await toEnd(page.locator('#dlg'));
      expect(await covered(page, { ...screen, top: 0 }, '#dlg .dw > *')).toEqual([]);
    });

    test('a toast over the person panel', async ({ page }) => {
      await open(page, screen);
      await page.waitForLoadState('networkidle'); // before all is read, Message opens the panel
      await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 2000); // so that the toast stays
      await page.locator('[data-ms="105"] button').click();
      await page.locator('.cd h3 button[data-open="103"]').click();
      await expect(page.locator('#dlg #toast')).toBeVisible();
      expect(await covered(page, screen, '#toast, #toast *')).toEqual([]);
    });

    for (const [list, end] of [['stuck', '#sl'], ['services', '#svl']]) {
      test(`the whole list of ${list}`, async ({ page }) => {
        await open(page, screen, `/?list=${list}`, '#tp[open]');
        expect(await covered(page, screen, all('#tp .sfh'))).toEqual([]);
        // Again when rows came, or got their real height, only after that. What an inset covers stays covered.
        await expect(async () => {
          await toEnd(page.locator(end));
          await expect(page.locator(`${end} li, ${end} .rw`).last()).toBeInViewport({ timeout: 300 });
          expect(await page.locator(end).evaluate((el) => el.scrollTop)).toBeGreaterThan(0); // else it ends above the inset by itself
          expect(await covered(page, { ...screen, top: 0 }, `${end} :is(a, button, p, .mt)`)).toEqual([]);
        }).toPass({ timeout: 5000 });
      });
    }

    test('adding a person', async ({ page }) => {
      await open(page, screen, '/settings', '#n-goal');
      await page.getByRole('button', { name: 'Add person' }).first().click();
      await expect(page.locator('#pp-add[open]')).toBeVisible();
      expect(await covered(page, screen, all('#pp-add .pp-add-head'))).toEqual([]);
      await expect(page.locator('.pp-choice button').first()).toBeVisible();
      await toEnd(page.locator('#pp-add .pp-choice'));
      await expect(page.locator('.pp-choice button').last()).toBeInViewport();
      expect(await covered(page, { ...screen, top: 0 }, '.pp-choice button')).toEqual([]);
    });

    test('the windows of leave', async ({ page }) => {
      await open(page, screen);
      await page.getByRole('button', { name: 'Log leave for Nour Hamed' }).first().click();
      expect(await covered(page, screen, '#lgp')).toEqual([]);
      await page.keyboard.press('Escape');
      await page.locator('header a[href="/leaves"]').click();
      await page.getByRole('button', { name: "Decline Tessa's leave" }).click();
      expect(await covered(page, screen, '#dcp')).toEqual([]);
    });
  });
}

/** Where things stood before there were insets: [left, top, right, bottom], the last two from the right and the bottom edge. */
const edges = (page, selector) =>
  page.locator(selector).first().evaluate((el) => {
    const r = el.getBoundingClientRect();
    return [r.left, r.top, innerWidth - r.right, innerHeight - r.bottom].map((px) => Math.round(px));
  });

for (const [name, size, before] of [
  ['393', PORTRAIT.size, {
    title: [16, 17], tabs: [0, 795, 0], main: [16, 64, 16], body: '62px', toast: [16, 16, 76],
    panel: [0, 0, 0, 0], panelHead: [24, 24, 24], message: '14px 24px 18px', list: [0, 0, 0, 0], listHead: '10px 16px 8px',
  }],
  ['1440', { width: 1440, height: 900 }, {
    title: [39, 17], tabs: [157, 12, 852], main: [39, 64, 39], body: '0px', toast: [470, 470, 22],
    panel: [980, 0, 0, 0], panelHead: [1004, 24, 24], message: '14px 24px 18px', list: [330, 45, 330, 45], listHead: '18px 24px 12px',
  }],
]) {
  test(`without insets nothing moved, ${name}`, async ({ page }) => {
    await page.setViewportSize(size);
    await page.clock.install({ time: DEFAULT_NOW });
    await installFakeApi(page, { workspace: withLeave });
    const at = {};
    await page.goto('/');
    await expect(page.locator('.cd [data-open]').first()).toBeVisible();
    await page.waitForLoadState('networkidle'); // before all is read things still move, and Message opens the panel
    at.title = (await edges(page, 'h1')).slice(0, 2);
    at.tabs = (await edges(page, 'header .tabs')).filter((_, i) => i !== 2); // its width grows with the number of requests
    at.main = (await edges(page, '#app > *')).slice(0, 3);
    at.body = await page.evaluate(() => getComputedStyle(document.body).paddingBottom);
    await page.locator('[data-ms="105"] button').click();
    at.toast = (await edges(page, '#toast')).filter((_, i) => i !== 1);
    await page.click('#toast [data-undo]');
    await page.goto('/?person=103');
    await expect(page.locator('#dlg[open]')).toBeVisible();
    at.panel = await edges(page, '#dlg');
    at.panelHead = (await edges(page, '#dlg .hd')).slice(0, 3);
    at.message = await page.locator('#dlg .msg').evaluate((el) => getComputedStyle(el).padding);
    await page.goto('/?list=stuck');
    await expect(page.locator('#tp[open]')).toBeVisible();
    at.list = await edges(page, '#tp');
    at.listHead = await page.locator('#tp .sfh').evaluate((el) => getComputedStyle(el).padding);
    expect(at).toEqual(before);
  });
}