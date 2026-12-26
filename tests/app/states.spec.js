import { test, expect } from '@playwright/test';
import { installFakeApi, DEFAULT_NOW } from './fake-api.js';

async function setup(page, overrides = {}) {
  await page.clock.install({ time: overrides.now ?? DEFAULT_NOW });
  return installFakeApi(page, overrides);
}

test.describe('Trouble notes, failed sources, and stale data', () => {
  test('single failed source (services) marks only its section with "?" and "Not known", shows one compact note, and Try again recovers', async ({
    page,
  }) => {
    let failServices = true;
    await page.clock.install({ time: DEFAULT_NOW });
    await installFakeApi(page, {
      '/api/read/tasks': async (route, url, ws) => {
        const key = url.searchParams.get('key');
        const listCfg = ws.store.config.lists.find((l) => l.key === key);
        if (failServices && listCfg?.kind === 'services') {
          await route.fulfill({
            status: 502,
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ error: { code: 'clickup_down' } }),
          });
          return;
        }
        const pageNum = Number(url.searchParams.get('page') || 0);
        const statuses = url.searchParams.getAll('status').map((s) => s.toLowerCase());
        const all = ws.tasks[key] || [];
        const filtered =
          pageNum > 0
            ? []
            : statuses.length
              ? all.filter((t) => statuses.includes(String(t.status?.status || '').toLowerCase()))
              : all;
        await route.fulfill({
          status: 200,
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ tasks: filtered, last_page: true }),
        });
      },
    });

    await page.goto('/');
    await expect(page.locator('.cd')).toHaveCount(8);

    // One compact note at the top of #app naming Services
    const nb = page.locator('.nb');
    await expect(nb).toHaveCount(1);
    await expect(nb).toContainText("Services didn't load");
    const isFirst = await page.evaluate(() =>
      document.querySelector('#app').firstElementChild.classList.contains('nb'),
    );
    expect(isFirst).toBe(true);

    // Services section shows "?" and "Not known", never 0; People and Projects stay healthy (not grey)
    await expect(page.locator('html')).not.toHaveAttribute('data-stale', '1');
    await expect(page.locator('.svs .ph2')).toContainText('?');
    await expect(page.locator('.svs')).toContainText("Services didn't load");
    await expect(page.locator('.svs')).toContainText('Not known');
    await expect(page.locator('.pjs .pj', { hasText: 'Digitization Queue' })).toContainText('open');

    // Try again recovers
    failServices = false;
    await nb.locator('[data-try]').click();
    await expect(page.locator('.nb')).toHaveCount(0);
    await expect(page.locator('.svs')).toContainText('services open');
  });

  test('old data turns grey with its time on outage, shows note on all screens, and recovers on Try now', async ({
    page,
  }) => {
    const fail = {};
    await setup(page, { fail });

    // First load live so IndexedDB stores the good snapshot at 13:30
    await page.goto('/');
    await expect(page.locator('.cd h3 button')).toHaveCount(8);
    await expect(page.locator('.svs .sgs')).toBeVisible();
    await expect(page.locator('.nb')).toHaveCount(0);

    // Record live green dot color on a working card
    const liveDotColor = await page.evaluate(() => {
      const card = [...document.querySelectorAll('.cd')].find((c) => c.textContent.includes('Nour Salem'));
      return getComputedStyle(card.querySelector('.pl .dot')).backgroundColor;
    });

    // The outage. After 31 s the next question to the live route fails, and what is shown is older than 30 s.
    Object.assign(fail, { store: 'clickup_down', live: 'clickup_down', older: 'clickup_down' });
    await page.clock.fastForward(31_000);

    const nb = page.locator('.nb');
    await expect(nb).toHaveCount(1);
    await expect(nb).toContainText("ClickUp isn't answering");
    await expect(nb).toContainText('13:30');
    await expect(nb.locator('[data-try]')).toBeVisible();

    // Old data turns grey (working card dot matches finished/off grey)
    await expect(page.locator('html')).toHaveAttribute('data-stale', '1');
    const colors = await page.evaluate(() => {
      const cards = [...document.querySelectorAll('.cd')];
      const working = cards.find((c) => c.textContent.includes('Nour Salem'));
      const finished = cards.find((c) => c.textContent.includes('Mina Porter'));
      return {
        workingDot: getComputedStyle(working.querySelector('.pl .dot')).backgroundColor,
        finishedDot: getComputedStyle(finished.querySelector('.pl .dot')).backgroundColor,
      };
    });
    expect(colors.workingDot).toBe(colors.finishedDot);
    expect(colors.workingDot).not.toBe(liveDotColor);

    // Note shows on Week and Leaves too
    await page.click('header .tabs a[href="/week"]');
    await expect(page.locator('.nb')).toContainText("ClickUp isn't answering");
    await expect(page.locator('.nb')).toContainText('13:30');

    await page.click('header .tabs a[href="/leaves"]');
    await expect(page.locator('.nb')).toContainText("ClickUp isn't answering");

    // Back to Today and click Try now after recovery
    await page.click('header .tabs a[href="/"]');
    for (const key of Object.keys(fail)) delete fail[key];
    await page.click('.nb [data-try]');
    await expect(page.locator('.nb')).toHaveCount(0);
    await expect(page.locator('html')).not.toHaveAttribute('data-stale', '1');
  });

  test('offline and clickup_down each have their own distinct plain-English sentence', async ({ page }) => {
    // 1. offline (network failure)
    await page.clock.install({ time: DEFAULT_NOW });
    await page.route('**/api/**', (route) => route.abort('failed'));
    await page.goto('/');

    const offlineNb = page.locator('.nb');
    await expect(offlineNb).toHaveCount(1);
    const offlineText = await offlineNb.innerText();
    expect(offlineText).toMatch(/can't reach|offline|internet/i);
    await expect(offlineNb.locator('[data-try]')).toBeVisible();

    // 2. clickup_down (502 from ClickUp)
    await page.unroute('**/api/**');
    await installFakeApi(page, {
      fail: { members: 'clickup_down', live: 'clickup_down', older: 'clickup_down' }, // the store is the server's own
    });
    await page.goto('/');

    const downNb = page.locator('.nb');
    await expect(downNb).toHaveCount(1);
    const downText = await downNb.innerText();
    expect(downText).toMatch(/ClickUp isn't answering/i);
    expect(downText).not.toBe(offlineText);
  });

  test('slow_down says it tries again by itself, and names no time it does not know', async ({ page }) => {
    await setup(page, {
      fail: {
        store: { code: 'slow_down', status: 429, retryAfter: 45 },
        members: { code: 'slow_down', status: 429, retryAfter: 45 },
        live: { code: 'slow_down', status: 429, retryAfter: 45 },
      },
    });
    await page.goto('/');

    const nb = page.locator('.nb');
    await expect(nb).toHaveCount(1);
    await expect(nb).toContainText(/slow down/i);
    await expect(nb).toContainText('Lighthouse will try again by itself.');
    await expect(nb).not.toContainText(/\d/);
  });

  test('key_refused shows red note with server-secret steps and no Try again button on any screen', async ({
    page,
  }) => {
    await setup(page, {
      fail: { members: 'key_refused', books: 'key_refused', services: 'key_refused' },
    });
    await page.goto('/');

    const nb = page.locator('.nb.red');
    await expect(nb).toHaveCount(1);
    await expect(nb).toContainText(/new ClickUp key/i);
    await expect(nb.locator('ol li')).toHaveCount(2);
    const stepsText = await nb.locator('ol').innerText();
    expect(stepsText).toMatch(/make a new key in ClickUp/i);
    expect(stepsText).toMatch(/save it as the server's secret/i);

    // Visually red icon color
    const isRed = await page.evaluate(() => {
      const svg = document.querySelector('.nb.red svg');
      const ctx = document.createElement('canvas').getContext('2d');
      ctx.fillStyle = getComputedStyle(svg).color;
      ctx.fillRect(0, 0, 1, 1);
      const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
      return r > g + 50 && r > b + 50;
    });
    expect(isRed).toBe(true);

    // No Try again / Try now button on Today, Week, Leaves, Settings
    for (const href of ['/', '/week', '/leaves', '/settings']) {
      await page.click(`header a[href="${href}"]`);
      await expect(page.locator('.nb.red')).toHaveCount(1);
      await expect(page.locator('.nb [data-try]')).toHaveCount(0);
    }
  });

  test('refused and not_set_up each show a plain-English note', async ({ page }) => {
    await setup(page, {
      fail: { store: 'refused', members: 'refused' },
    });
    await page.goto('/');
    await expect(page.locator('.nb')).toHaveCount(1);
    await expect(page.locator('.nb')).toContainText(/refused|not allowed/i);

    await page.unroute('**/api/**');
    await installFakeApi(page, {
      fail: { store: 'not_set_up', members: 'not_set_up' },
    });
    await page.goto('/');
    await expect(page.locator('.nb')).toHaveCount(1);
    await expect(page.locator('.nb')).toContainText(/set up|configuration/i);
  });

  test('the first visit on a device asks to sign in, with a link that stays in the same window', async ({ page, context }) => {
    await setup(page, { signedOut: true });
    await page.goto('/');

    const nb = page.locator('.nb');
    await expect(nb).toHaveCount(1);
    await expect(nb.locator('b')).toHaveText('Sign in to Lighthouse');
    await expect(nb.locator('p')).toHaveText('Use your Google account to continue.');
    await expect(nb.locator('[data-try]')).toHaveCount(0);
    const link = nb.locator('a');
    await expect(link).toHaveText('Sign in');
    expect(await link.evaluate((a) => a.getAttributeNames().sort())).toEqual(['class', 'href']);

    await page.route('**/api/login', (route) => route.fulfill({ contentType: 'text/html', body: '<h1>Google</h1>' }));
    await link.click();
    await expect(page).toHaveURL(/\/api\/login$/);
    await expect(page.locator('h1')).toHaveText('Google');
    expect(context.pages()).toHaveLength(1);
  });

  test('a session that ended shows "Sign in again" linking to /api/login, and keeps the last data', async ({ page }) => {
    const fail = {};
    await setup(page, { fail });
    await page.goto('/');
    await expect(page.locator('.cd h3 button')).toHaveCount(8);
    await expect(page.locator('.nb')).toHaveCount(0);

    Object.assign(fail, { store: 'signed_out', live: 'signed_out' });
    await page.clock.fastForward(31_000);
    const check = async () => {
      const nb = page.locator('.nb');
      await expect(nb).toHaveCount(1);
      await expect(nb.locator('b')).toHaveText('Your session ended');
      await expect(nb.locator('p')).toHaveText('Sign in again to keep updating Lighthouse.');
      const link = nb.locator('a[href="/api/login"]');
      await expect(link).toHaveText('Sign in again');
      expect(await link.getAttribute('target')).toBeNull();
      await expect(nb.locator('[data-try]')).toHaveCount(0);
      await expect(page.locator('.cd h3 button')).toHaveCount(8);
    };
    await check();
    await page.reload();
    await check();
  });

  test('one note at a time for the whole page, worst first (key_refused beats clickup_down)', async ({
    page,
  }) => {
    await setup(page, {
      fail: {
        books: 'clickup_down',
        services: 'key_refused',
      },
    });
    await page.goto('/');

    await expect(page.locator('.nb')).toHaveCount(1);
    await expect(page.locator('.nb.red')).toHaveCount(1);
    await expect(page.locator('.nb')).toContainText(/new ClickUp key/i);
  });
});

test.describe('The words beside the live dot', () => {
  const EVERYTHING = ['store', 'members', 'live', 'older', 'books', 'services', 'projects', 'leave', 'home'];
  const down = (code) => Object.fromEntries(EVERYTHING.map((name) => [name, code]));

  const expectWords = async (page, long, short) => {
    await expect(page.locator('#lvt')).toHaveText(long);
    await expect(page.locator('#lvs')).toHaveText(short);
  };

  test('all well', async ({ page }) => {
    await setup(page);
    await page.goto('/');
    await expectWords(page, 'Live from ClickUp', 'Live');
  });

  test('one part failed', async ({ page }) => {
    await setup(page, { fail: { services: 'clickup_down' } });
    await page.goto('/');
    await expect(page.locator('.nb')).toHaveCount(1);
    await expectWords(page, 'Live, some data missing', 'Partly live');
  });

  test('ClickUp is down and the server is not: the store alone is not live', async ({ page }) => {
    await setup(page, { fail: { ...down('clickup_down'), store: undefined } });
    await page.goto('/');
    await expect(page.locator('.nb')).toContainText("ClickUp isn't answering");
    await expectWords(page, 'Not connected', 'Offline');
  });

  test('the first start is offline', async ({ page }) => {
    await setup(page, { fail: down('offline') });
    await page.goto('/');
    await expect(page.locator('.nb')).toHaveCount(1);
    await expectWords(page, 'Not connected', 'Offline');
  });

  test('saved data with a server that does not answer', async ({ page }) => {
    const fail = {};
    await setup(page, { fail });
    await page.goto('/');
    await expect(page.locator('.svs .sgs')).toBeVisible();
    await expect(page.locator('#lvt')).toHaveText('Live from ClickUp');
    Object.assign(fail, down('clickup_down'));
    await page.reload();
    await expect(page.locator('.cd h3 button')).toHaveCount(8);
    await expect(page.locator('.nb')).toHaveCount(1);
    await expectWords(page, 'Not connected', 'Offline');
  });

  for (const [code, note] of [['signed_out', 'Sign in to Lighthouse'], ['key_refused', 'Lighthouse needs a new ClickUp key']]) {
    test(`Leaves does not blame ClickUp's answer: ${code}`, async ({ page }) => {
      await setup(page, { fail: { ...down(code), store: code === 'signed_out' ? code : undefined } });
      await page.goto('/leaves');
      await expect(page.locator('.nb b').first()).toHaveText(note);
      await expect(page.locator('#app > *')).toHaveCount(1);
      await expect(page.locator('#app')).not.toContainText("ClickUp didn't answer");
    });
  }
});

test('signed out, and signed in somewhere over the page: the return asks once and goes on', async ({ page }) => {
  const fail = { store: 'signed_out', members: 'signed_out', live: 'signed_out' };
  await setup(page, { fail });
  let asked = 0;
  page.on('request', (one) => {
    if (one.url().includes('/api/')) asked += 1;
  });
  await page.goto('/');
  await expect(page.locator('.nb b')).toHaveText('Sign in to Lighthouse');
  const comeBack = async () => {
    for (const state of ['hidden', 'visible']) {
      await page.evaluate((value) => {
        Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => value });
        document.dispatchEvent(new Event('visibilitychange'));
      }, state);
    }
  };
  asked = 0;
  await comeBack();
  await page.clock.runFor(60_000);
  await expect.poll(() => asked).toBe(1);
  await expect(page.locator('.nb b')).toHaveText('Sign in to Lighthouse');

  for (const key of Object.keys(fail)) delete fail[key];
  await comeBack();
  await expect(page.locator('.cd h3 button')).toHaveCount(8);
  await expect(page.locator('.nb')).toHaveCount(0);
});