import { test, expect } from '@playwright/test';
import { installFakeApi, TEAM } from './fake-api.js';

const WIDTHS = [
  { width: 390, height: 844, phone: true },
  { width: 820, height: 1180, phone: false },
  { width: 1440, height: 900, phone: false },
];

test.describe('new shell', () => {
  test('header shows Lighthouse, Today, Week, Leaves, and Settings with neutral defaults', async ({ page }) => {
    await installFakeApi(page);
    await page.goto('/');

    const header = page.locator('header');
    await expect(header.locator('h1')).toHaveText('Lighthouse');

    const nav = header.locator('nav.tabs[aria-label="Screens"]');
    await expect(nav.locator('a[href="/"]')).toHaveText('Today');
    await expect(nav.locator('a[href="/week"]')).toHaveText('Week');
    await expect(nav.locator('a[href="/leaves"]')).toHaveText('Leaves');
    await expect(nav.locator('a[href="/"]')).toHaveAttribute('aria-current', 'page');

    // Neutral defaults: no invented badge number and no false live claim.
    await expect(header.locator('.bdg')).toHaveCount(0);
    await expect(header.locator('.live')).not.toContainText('Live from ClickUp');

    const settingsLink = header.locator('#gear');
    await expect(settingsLink).toHaveAttribute('href', '/settings');
    await expect(settingsLink).toHaveAttribute('aria-label', 'Settings');
  });

  test('opens dark by default and keeps Light after reload', async ({ page }) => {
    await installFakeApi(page);
    await page.goto('/');

    await expect(page.locator('html')).toHaveAttribute('data-mode', 'dark');
    await expect(page.locator('button[data-mode="dark"]')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('button[data-mode="light"]')).toHaveAttribute('aria-pressed', 'false');

    const darkBg = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
    expect(darkBg).toBe('rgb(11, 11, 12)');

    await page.click('button[data-mode="light"]');
    await expect(page.locator('html')).toHaveAttribute('data-mode', 'light');
    await expect(page.locator('button[data-mode="light"]')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('button[data-mode="dark"]')).toHaveAttribute('aria-pressed', 'false');

    const storedMode = await page.evaluate(() => localStorage.getItem('lh-mode'));
    expect(storedMode).toBe('light');

    const lightBg = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
    expect(lightBg).toBe('rgb(245, 245, 245)');

    await page.reload();
    await expect(page.locator('html')).toHaveAttribute('data-mode', 'light');
    await expect(page.locator('button[data-mode="light"]')).toHaveAttribute('aria-pressed', 'true');
    const reloadedBg = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
    expect(reloadedBg).toBe('rgb(245, 245, 245)');
  });

  test('navigates between screen addresses, supports Back/Forward, and sends unknown paths to Today', async ({ page }) => {
    await installFakeApi(page);
    await page.goto('/');

    await expect(page.locator('#app h2')).toHaveText('Today');

    await page.click('header .tabs a[href="/week"]');
    await expect(page).toHaveURL(/\/week$/);
    await expect(page.locator('#app h2')).toHaveText('Week');
    await expect(page.locator('header .tabs a[href="/week"]')).toHaveAttribute('aria-current', 'page');

    await page.click('header .tabs a[href="/leaves"]');
    await expect(page).toHaveURL(/\/leaves$/);
    await expect(page.locator('#app h2')).toHaveText('Leaves');
    await expect(page.locator('header .tabs a[href="/leaves"]')).toHaveAttribute('aria-current', 'page');

    await page.click('#gear');
    await expect(page).toHaveURL(/\/settings$/);
    await expect(page.locator('#app h2')).toHaveText('Settings');
    await expect(page.locator('#gear')).toHaveAttribute('aria-current', 'page');

    await page.goBack();
    await expect(page).toHaveURL(/\/leaves$/);
    await expect(page.locator('#app h2')).toHaveText('Leaves');
    await expect(page.locator('header .tabs a[href="/leaves"]')).toHaveAttribute('aria-current', 'page');

    await page.goto('/does-not-exist');
    await expect(page.locator('#app h2')).toHaveText('Today');
    await expect(page.locator('header .tabs a[href="/"]')).toHaveAttribute('aria-current', 'page');
  });

  test('layout, bottom tabs at 390, touch targets, and zero sideways scroll at 390, 820, 1440 in dark and light', async ({ page }) => {
    await installFakeApi(page);

    for (const mode of ['dark', 'light']) {
      for (const { width, height, phone } of WIDTHS) {
        await page.setViewportSize({ width, height });
        await page.goto('/');

        if (mode === 'light') {
          await page.click('button[data-mode="light"]');
        } else {
          await page.click('button[data-mode="dark"]');
        }

        await expect(page.locator('html')).toHaveAttribute('data-mode', mode);

        const metrics = await page.evaluate(() => {
          const header = document.querySelector('header');
          const tabs = document.querySelector('header .tabs');
          const tabsRect = tabs.getBoundingClientRect();
          const controls = [
            ...document.querySelectorAll('header .tabs a'),
            ...document.querySelectorAll('header .sg button'),
            document.querySelector('#gear'),
          ].map((el) => {
            const r = el.getBoundingClientRect();
            return { tag: el.tagName, id: el.id, w: r.width, h: r.height };
          });
          return {
            scrollWidth: document.documentElement.scrollWidth,
            innerWidth: window.innerWidth,
            innerHeight: window.innerHeight,
            headerHeight: header.offsetHeight,
            tabsTop: tabsRect.top,
            tabsBottom: tabsRect.bottom,
            controls,
          };
        });

        expect(metrics.scrollWidth, `${mode} ${width}px sideways scroll`).toBeLessThanOrEqual(metrics.innerWidth);
        expect(metrics.headerHeight, `${mode} ${width}px header height`).toBeLessThan(72);

        if (phone) {
          expect(metrics.tabsTop, `${mode} ${width}px tabs at bottom`).toBeGreaterThan(metrics.innerHeight / 2);
          expect(metrics.tabsBottom, `${mode} ${width}px tabs touch bottom`).toBeGreaterThanOrEqual(metrics.innerHeight - 2);
          for (const ctrl of metrics.controls) {
            expect(ctrl.h, `${mode} ${width}px touch height for ${ctrl.tag}#${ctrl.id}`).toBeGreaterThanOrEqual(44);
          }
        } else {
          expect(metrics.tabsTop, `${mode} ${width}px tabs in top header`).toBeLessThan(72);
          expect(metrics.tabsBottom, `${mode} ${width}px tabs inside header`).toBeLessThanOrEqual(72);
        }
      }
    }
  });

  test('makes no request outside its own address except pictures and has no CSP violations', async ({ page }) => {
    await installFakeApi(page);

    const externalRequests = [];
    const cspViolations = [];
    const pageErrors = [];

    page.on('pageerror', (err) => pageErrors.push(err.message));
    await page.addInitScript(() => {
      window.__cspViolations = [];
      document.addEventListener('securitypolicyviolation', (event) => {
        window.__cspViolations.push({
          directive: event.violatedDirective,
          blockedURI: event.blockedURI,
        });
      });
    });

    await page.goto('/');
    const ownOrigin = new URL(page.url()).origin;

    page.on('request', (req) => {
      const url = req.url();
      if (url.startsWith('data:')) return;
      const parsed = new URL(url);
      if (parsed.origin !== ownOrigin && req.resourceType() !== 'image') {
        externalRequests.push(`${req.resourceType()} ${url}`);
      }
    });

    // Reload with listener attached and walk every screen.
    await page.reload();
    await page.click('header .tabs a[href="/week"]');
    await page.click('header .tabs a[href="/leaves"]');
    await page.click('#gear');
    await page.click('header .tabs a[href="/"]');

    const collectedViolations = await page.evaluate(() => window.__cspViolations);
    cspViolations.push(...collectedViolations);

    const cspMeta = await page.locator('meta[http-equiv="Content-Security-Policy"]').getAttribute('content');
    expect(cspMeta).toContain("default-src 'self'");
    expect(cspMeta).toContain("connect-src 'self'");
    expect(cspMeta).toContain("font-src 'self'");
    expect(cspMeta).toContain("img-src 'self' data: https:");
    expect(cspMeta).toContain("style-src 'self' 'unsafe-inline'");

    expect(externalRequests).toEqual([]);
    expect(cspViolations).toEqual([]);
    expect(pageErrors).toEqual([]);
  });

  test('fake-api answers /api/health and /api/store with 8 invented people and supports overrides', async ({ page }) => {
    await installFakeApi(page, {
      '/api/health': { ok: true, overridden: true },
    });
    await page.goto('/');

    const health = await page.evaluate(() => fetch('/api/health').then((r) => r.json()));
    expect(health).toEqual({ ok: true, overridden: true });

    const store = await page.evaluate(() => fetch('/api/store').then((r) => r.json()));
    expect(store.config.people).toHaveLength(8);
    expect(TEAM).toHaveLength(8);
    expect(TEAM.every((m) => typeof m.id === 'string' && m.photo === null)).toBe(true);
  });

  test('fake-api fails the test when the page requests an unknown /api address', async ({ page }) => {
    test.fail(true, 'unknown /api route must fail the test');
    await installFakeApi(page);
    await page.goto('/');
    await page.evaluate(() => fetch('/api/not-a-real-route'));
  });
});
