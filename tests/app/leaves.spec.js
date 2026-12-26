import { test, expect } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { installFakeApi, DEFAULT_NOW } from './fake-api.js';
import { withRequests, withoutRequests, withBroken, withLogged, withSickDays } from './data-leaves.js';

const SHOTS_DIR = join(process.cwd(), 'test-results', 'shots');

const WIDE = { width: 1440, height: 900 };
const TABLET = { width: 820, height: 1180 };
const PHONE = { width: 390, height: 844 };

async function openLeaves(page, { size = WIDE, ...overrides } = {}) {
  await page.setViewportSize(size);
  await page.clock.install({ time: overrides.now ?? DEFAULT_NOW });
  const api = await installFakeApi(page, { workspace: withRequests, ...overrides });
  await page.goto('/leaves');
  return api;
}

const plain = async (locator) => (await locator.innerText()).replace(/\s+/g, ' ').trim();
const topOf = (page, selector) =>
  page.locator(selector).evaluate((el) => el.getBoundingClientRect().top + window.scrollY);
const request = (page, name) => page.locator('#req .rq', { hasText: name });
const counter = (page, label) => page.locator('.hero .k > *', { hasText: label });

test.describe('Leaves', () => {
  test('first load shows shapes, never zeros', async ({ page }) => {
    let release;
    const gate = new Promise((resolve) => {
      release = resolve;
    });
    await openLeaves(page, { delay: () => gate });

    await expect(page.locator('.hero.ld[aria-busy="true"] h2')).toHaveText('Getting leave');
    await expect(page.locator('section.pn[aria-busy="true"] .lr .sk').first()).toBeVisible();
    await expect(page.locator('.hero .k > *')).toHaveCount(3);
    expect(await page.locator('#app').innerText()).not.toMatch(/\b0\b/);

    release();
    await expect(page.locator('#req .rq')).toHaveCount(2);
    await expect(page.locator('.hero.ld')).toHaveCount(0);
  });

  test('the blue panel says who is off, who is next, and the three counters', async ({ page }) => {
    await openLeaves(page);
    const hero = page.locator('.hero');
    await expect(hero.locator('h2')).toHaveText('1 off today');
    await expect(hero.locator('.a')).toContainText('Eliot is back Sun 27 Dec');

    const next = hero.locator('.nx li');
    await expect(next).toHaveCount(3);
    await expect(next.nth(0)).toContainText('due while away'); // books arrive after leave
    expect(await plain(next.nth(0))).toContain('Felix Sun 27 to Mon 28 Dec 2 books due while away');
    expect(await plain(next.nth(1))).toContain('Gavin Mon 28 to Thu 31 Dec In 4 days');
    await expect(hero.locator('.nx')).toContainText('Next holiday: Winter Holiday, Thu 7 Jan');

    expect(await plain(counter(page, 'requests waiting'))).toBe('2 requests waiting Tessa and Sanaa');
    expect(await plain(counter(page, 'books due while away'))).toBe('2 books due while away Felix');
    expect(await plain(counter(page, 'lose days'))).toBe('2 people lose days on 31 Dec Tessa and Eliot');
  });

  test('a counter goes to its part of the page', async ({ page }) => {
    await openLeaves(page, { size: PHONE });
    for (const [go, id] of [['bal', '#bal'], ['due', '#due'], ['req', '#req']]) {
      await page.click(`.hero .k button[data-go="${go}"]`);
      await expect(page.locator(`${id} h2`)).toBeFocused();
    }
  });

  test('says "Day off" on a day off, and when nobody is off or booked', async ({ page }) => {
    await openLeaves(page, {
      now: Date.parse('2026-12-25T11:30:00Z'),
      workspace: (ws) => {
        ws.tasks.leave = [];
        ws.tasks.home = [];
      },
    });
    await expect(page.locator('.hero h2')).toHaveText('Day off');
    await expect(page.locator('.nx')).toContainText('Nobody has leave booked');
    await expect(page.locator('.nx')).toContainText('No holidays added');
    await expect(page.locator('#due')).toContainText('No books due while someone is away');
  });

  for (const [name, size] of [['1440', WIDE], ['820', TABLET], ['390', PHONE]]) {
    test(`requests come before the calendar when some wait, ${name}`, async ({ page }) => {
      await openLeaves(page, { size });
      await expect(page.locator('#req .rq')).toHaveCount(2);
      const hero = await topOf(page, '.hero');
      const req = await topOf(page, '#req');
      expect(hero).toBeLessThan(req);
      expect(req).toBeLessThan(await topOf(page, '#cal'));
      if (size !== WIDE) {
        expect(await page.evaluate(() => document.querySelector('.hero').nextElementSibling.id)).toBe('req');
      }
      if (size === PHONE) {
        expect(await topOf(page, '#req .rq >> nth=0')).toBeLessThan(size.height);
      }
    });

    test(`the calendar comes first when nothing waits, ${name}`, async ({ page }) => {
      await openLeaves(page, { size, workspace: withoutRequests });
      await expect(page.locator('#req')).toContainText('No requests waiting');
      await expect(counter(page, 'requests waiting')).toHaveClass('q');
      expect(await topOf(page, '#cal')).toBeLessThan(await topOf(page, '#req'));
    });
  }

  test('a request says who, when, who else is off, and what the balance becomes', async ({ page }) => {
    await openLeaves(page);
    const tessa = await plain(request(page, 'Tessa Holt'));
    expect(tessa).toContain('Without Cause Tue 29 to Thu 31 Dec, 3 days');
    expect(tessa).toContain('3 of 8 off on Wed 30 Dec if you approve both');
    expect(tessa).toContain('Gavin is already off then. Sanaa also asked for one of these days.');
    expect(tessa).toContain('16 days left now, 13 after this. 6 days are lost on 31 Dec, approving saves 3.');
    expect(tessa).toContain('Asked Wed 23 Dec');

    const sanaa = await plain(request(page, 'Sanaa Fikry'));
    expect(sanaa).toContain('Other Wed 30 Dec, 1 day');
    expect(sanaa).toContain('3 of 8 off on Wed 30 Dec if you approve both');
    expect(sanaa).toContain('9 days left now, 8 after this. None are lost on 31 Dec.');
    expect(sanaa).toContain('Asked today');
  });

  test('Approve and Decline are on, and nothing is sent before a press', async ({ page }) => {
    await openLeaves(page);
    const writes = [];
    page.on('request', (req) => {
      if (req.method() !== 'GET') writes.push(req.url());
    });
    const tessa = request(page, 'Tessa Holt');
    for (const name of ["Approve Tessa's leave", "Decline Tessa's leave"]) {
      const button = tessa.getByRole('button', { name });
      await expect(button).toBeVisible();
      await expect(button).not.toHaveAttribute('aria-disabled', 'true');
    }
    await expect(page.locator('#req .rq')).toHaveCount(2);
    expect(writes).toEqual([]);
    await expect(tessa.getByRole('link', { name: "Open Tessa Holt's request in ClickUp" })).toHaveAttribute(
      'href',
      'https://app.clickup.com/t/lv_ask_1',
    );
  });

  test('a broken request says what is missing, links to ClickUp, has no Approve, and is in no number', async ({
    page,
  }) => {
    await openLeaves(page, { workspace: withBroken });
    await expect(page.locator('#req .rq')).toHaveCount(5);
    await expect(page.locator('#req .ph2')).toContainText('2');
    await expect(counter(page, 'requests waiting').locator('b')).toHaveText('2');

    for (const [id, missing] of [
      ['lv_no_person', 'Nobody is assigned'],
      ['lv_no_dates', 'No start date'],
      ['lv_backwards', 'It ends before it starts'],
    ]) {
      const row = page.locator('#req .rq', { has: page.locator(`a[href="https://app.clickup.com/t/${id}"]`) });
      await expect(row).toContainText(missing);
      await expect(row.getByRole('button')).toHaveCount(0);
    }
    await expect(page.locator('.lb.w')).toHaveCount(2);
  });

  test('only broken requests: they are listed, and the calendar still comes first', async ({ page }) => {
    await openLeaves(page, {
      workspace: (ws) => {
        withBroken(ws);
        ws.tasks.leave = ws.tasks.leave.filter((t) => !t.id.startsWith('lv_ask'));
      },
    });
    await expect(page.locator('#req .rq')).toHaveCount(3);
    expect(await topOf(page, '#cal')).toBeLessThan(await topOf(page, '#req'));
  });

  test('a request for days the lead logged says so and suggests Decline', async ({ page }) => {
    await openLeaves(page, { workspace: withLogged });
    const row = page.locator('#req .rq');
    await expect(row).toHaveCount(1);
    await expect(row).toContainText('Already logged by you');
    await expect(row).toContainText('Decline is suggested');
    await expect(row).not.toContainText('if you approve');
    await expect(row.locator('.bt.go')).toHaveText('Decline');
    await expect(row.getByRole('button', { name: /Approve/ })).toBeVisible();
  });

  test('days at home are apart from leave', async ({ page }) => {
    await openLeaves(page, {
      workspace: (ws) => {
        withoutRequests(ws);
        ws.tasks.home.push({ ...ws.tasks.home[0], id: 'hm_today', assignees: [{ id: 103 }] });
        ws.tasks.home.at(-1).custom_fields = ws.tasks.leave[1].custom_fields; // 23 and 24 Dec
      },
    });
    await expect(page.locator('.hero h2')).toHaveText('1 off today');
    const bars = page.locator('.lb[data-open="103"]');
    await expect(bars).toHaveText('Home, 2 days');
    await expect(page.locator('.bl', { hasText: 'Tessa Holt' })).toContainText('16 of 16 left');
    await expect(page.locator('.bl', { hasText: 'Tessa Holt' })).toContainText('0 used · 2 of 2 at home in Dec');
  });

  test('the calendar covers four weeks with approved, waiting and home bars, the holiday, and people off', async ({
    page,
  }) => {
    await openLeaves(page);
    await expect(page.locator('#cal h2')).toHaveText('20 Dec to 14 Jan');
    await expect(page.locator('.wl .wh')).toHaveCount(8);
    await expect(page.locator('.wl .d.td')).toContainText('Today');
    await expect(page.locator('.lb.w')).toHaveCount(2);
    await expect(page.locator('.lb[data-open="103"]')).toHaveText('Without Cause, 3 days, waiting');
    await expect(
      page.getByRole('button', { name: 'Tessa Holt, Without Cause, Tue 29 to Thu 31 Dec, waiting for approval' }),
    ).toBeVisible();
    await expect(page.locator('.sh.hol')).toHaveCount(1);
    await expect(page.locator('.wl')).toContainText('Holiday');
    await expect(page.locator('.wl .sh[title="Friday and Saturday"]')).toHaveCount(3);

    // The last row counts approved leave only: Wed and Thu, then Sun to Thu, then Mon to Wed in January.
    const counts = await page.locator('.wl > .sm ~ .d b').allInnerTexts();
    expect(counts).toEqual(['1', '1', '1', '2', '1', '1', '1', '1', '1', '1']);
  });

  test('two weeks at 820, opening on the week of the first request', async ({ page }) => {
    await openLeaves(page, { size: TABLET });
    await expect(page.locator('#cal h2')).toHaveText('27 Dec to 7 Jan');
    await expect(page.locator('.wl .sh[title="Friday and Saturday"]')).toHaveCount(1);
    await expect(page.locator('.wl .wh').first()).toContainText('Nour Salem');
    await expect(page.locator('.wl .wh', { hasText: 'Tessa' })).toHaveText('THTessa');
  });

  test('two weeks as a list on a phone', async ({ page }) => {
    await openLeaves(page, { size: PHONE });
    const cal = page.locator('#cal.ag');
    await expect(cal.locator('h3')).toHaveText(['Next week', 'Sun 3 to Thu 7 Jan']);
    // Leave and days at home are read apart, so either can come first.
    const shows = (words) => expect.poll(() => plain(cal)).toContain(words);
    await shows('Tessa Holt Tue 29 to Thu 31 Dec Without Cause, waiting 3 days');
    await shows('Felix Grant Wed 30 Dec Home 1 day');
    await shows('Winter Holiday Thu 7 Jan Holiday');
  });

  for (const [name, size, home, later] of [
    ['1440', WIDE, '20 Dec to 14 Jan', '27 Dec to 21 Jan'],
    ['820', TABLET, '27 Dec to 7 Jan', '3 Jan to 14 Jan'],
    ['390', PHONE, '27 Dec to 7 Jan', '10 Jan to 21 Jan'],
  ]) {
    test(`Earlier, Later and This week move the calendar, ${name}`, async ({ page }) => {
      await openLeaves(page, { size });
      const heading = page.locator('#cal h2');
      const button = (label) => page.locator('#cal').getByRole('button', { name: label });
      await expect(heading).toHaveText(home);
      await button('Later').click();
      await expect(heading).toHaveText(later);
      await button('Earlier').click();
      await expect(heading).toHaveText(home);

      await button('Earlier').click();
      if (size === PHONE) expect(await plain(page.locator('#cal'))).toContain('Sanaa Fikry Tue 15 Dec');
      if (size === TABLET) {
        await expect(heading).toHaveText('20 Dec to 31 Dec');
        await expect(button('This week')).toHaveCount(0);
        await button('Earlier').click();
      }
      await button('This week').click();
      await expect(heading).toHaveText(/^20 Dec to/);
      await expect(button('This week')).toHaveCount(0);
      await expect(button('Later')).toBeFocused();
    });
  }

  test('on a phone, leave that began before the week shown is still listed', async ({ page }) => {
    await openLeaves(page, {
      size: PHONE,
      workspace: (ws) => {
        withoutRequests(ws);
        ws.tasks.leave = ws.tasks.leave.filter((t) => t.id === 'lv_same');
        ws.tasks.leave[0].custom_fields[1].value = String(Date.parse('2026-12-17T00:00:00+02:00'));
        ws.tasks.home = [];
      },
    });
    await expect(page.locator('#cal h3').first()).toHaveText('This week');
    await expect(page.locator('#cal .rq', { hasText: 'Gavin Shaw' })).toHaveCount(2);
    await expect(page.locator('#cal')).not.toContainText('Nobody off');
  });

  test('books due while someone is away', async ({ page }) => {
    await openLeaves(page);
    const rows = page.locator('#due .rq');
    await expect(rows).toHaveCount(2);
    const first = await plain(rows.first());
    expect(first).toContain('Winter Almanac Felix is off Sun 27 to Mon 28 Dec');
    expect(first).toContain('High Due Sun 27 Dec publisher upload');
    await expect(page.getByRole('link', { name: 'Open Winter Almanac in ClickUp' })).toHaveAttribute(
      'href',
      'https://app.clickup.com/t/tsk_ab_2',
    );
  });

  test('balances: who loses days on 31 December comes first', async ({ page }) => {
    await openLeaves(page);
    await expect(page.locator('#bal h2')).toHaveText('Leave days left in 2026');
    const rows = page.locator('#bal .bl');
    await expect(rows).toHaveCount(8);
    // The days at home come from a list of their own, which can arrive later.
    await expect.poll(() => plain(rows.nth(0))).toContain('Tessa Holt 0 used · 0 of 2 at home in Dec 16 of 16 left 6 lost on 31 Dec');
    await expect.poll(() => plain(rows.nth(1))).toContain('Eliot Marsh 2 used · 0 of 2 at home in Dec 11 of 13 left 1 lost on 31 Dec');
    await expect(page.locator('#bal .warn')).toHaveCount(2);
    await expect(rows.filter({ hasText: 'Gavin Shaw' }).getByRole('img', { name: '0 days used, 4 booked' })).toBeVisible();
    await expect(page.locator('footer')).toContainText('Up to 10 unused days move to next year.');
  });

  for (const [name, size] of [['1440', WIDE], ['820', TABLET], ['390', PHONE]]) {
    test(`sick days come out of the one number, ${name}`, async ({ page }) => {
      await openLeaves(page, { size, workspace: withSickDays });
      const row = (who) => page.locator('#bal .bl', { hasText: who });
      await expect.poll(() => plain(row('Nour Salem'))).toContain('Nour Salem 30 used, 7 of them sick · 0 of 2 at home in Dec 10 of 40 left');
      await expect.poll(() => plain(row('Nour Hamed'))).toContain('Nour Hamed 28 used, 2 booked, 7 of them sick · 0 of 2 at home in Dec 10 of 40 left');
      await expect(row('Nour').locator('.warn')).toHaveCount(0);
      expect(await plain(request(page, 'Tessa Holt'))).toContain('16 days left now, 13 after this. 6 days are lost on 31 Dec, approving saves 3.');
      const cut = await page.locator('#bal, #bal .bl, #bal .bl *').evaluateAll((all) =>
        all.filter((el) => getComputedStyle(el).display !== 'inline' && el.scrollWidth > el.clientWidth + 1).map((el) => el.outerHTML.slice(0, 90)));
      expect(cut).toEqual([]);
    });
  }

  test('a name opens the person', async ({ page }) => {
    await openLeaves(page);
    await page.locator('#bal button[data-open="103"]').click();
    await expect(page).toHaveURL(/\/leaves\?person=103$/);
    await expect(page.locator('#dlg[open]')).toContainText('Tessa Holt');
  });

  test('books that did not load are "?", never 0', async ({ page }) => {
    await openLeaves(page, { fail: { services: 'clickup_down' } });
    const due = counter(page, 'books due while away');
    await expect(due.locator('b')).toHaveText('?');
    await expect(due).toContainText('Not known');
    await expect(page.locator('#due')).toContainText("Books didn't load");
    await expect(page.locator('#due')).not.toContainText('No books due');
    await expect(page.locator('.nx li').first()).not.toContainText('due while away');
    await expect(page.locator('#req .rq')).toHaveCount(2);
  });

  test('days at home that did not load are "?", never 0', async ({ page }) => {
    await openLeaves(page, { fail: { home: 'clickup_down' } });
    await expect(page.locator('#bal .bl').first()).toContainText('? of 2 at home in Dec');
  });

  test('leave that did not load says so, and Try again reads it', async ({ page }) => {
    const fail = { leave: 'clickup_down' };
    await openLeaves(page, { fail });
    await expect(page.locator('.hero.dn h2')).toHaveText("Leave didn't load");
    await expect(page.locator('#req, #cal, #bal')).toHaveCount(0);
    delete fail.leave;
    await page.locator('.hero.dn').getByRole('button', { name: 'Try again' }).click();
    await expect(page.locator('#req .rq')).toHaveCount(2);
  });

  test('without chosen people it links to Settings', async ({ page }) => {
    await openLeaves(page, {
      workspace: (ws) => {
        for (const person of Object.values(ws.store.settings.people)) person.show = false;
      },
    });
    await expect(page.locator('.nil')).toContainText('Nobody is chosen yet');
    await page.locator('.nil a[href="/settings"]').click();
    await expect(page).toHaveURL(/\/settings$/);
  });

  for (const [name, size] of [['1440', WIDE], ['820', TABLET], ['390', PHONE]]) {
    test(`nothing is wider than the page, dark and light, with screenshots, ${name}`, async ({ page }) => {
      mkdirSync(SHOTS_DIR, { recursive: true });
      await openLeaves(page, { size, workspace: withBroken });
      await expect(page.locator('#req .rq')).toHaveCount(5);
      for (const mode of ['dark', 'light']) {
        await page.click(`button[data-mode="${mode}"]`);
        await expect(page.locator('html')).toHaveAttribute('data-mode', mode);
        const fit = await page.evaluate(() => ({
          page: document.documentElement.scrollWidth <= window.innerWidth,
          tooWide: [...document.querySelectorAll('.pn,.hero')]
            .filter((el) => el.scrollWidth > el.clientWidth + 1)
            .map((el) => el.id || el.className),
        }));
        expect(fit).toEqual({ page: true, tooWide: [] });
        if (test.info().project.name === 'chromium') await page.screenshot({ path: join(SHOTS_DIR, `leaves-${name}-${mode}.png`), fullPage: true });
      }
      if (size === PHONE) {
        const small = await page
          .locator('#app .bt, #app .bl .wh')
          .evaluateAll((els) => els.filter((el) => el.getBoundingClientRect().height < 44).length);
        expect(small).toBe(0);
      }
    });
  }
});
