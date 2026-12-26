import { test, expect } from '@playwright/test';
import { installFakeApi, DEFAULT_NOW } from './fake-api.js';

/** Opens the page, so that everything is saved on the device. */
async function openOnce(page, overrides = {}) {
  await page.clock.install({ time: DEFAULT_NOW });
  await installFakeApi(page, overrides);
  await page.goto('/');
  await expect(page.locator('.cd h3 button')).toHaveCount(8);
  await page.waitForLoadState('networkidle');
}

/** Changes the saved rows on the device: `over` by the name of the source. Gives the names of those that are there. */
const editSaved = (page, over = {}) =>
  page.evaluate(
    (changes) =>
      new Promise((resolve, reject) => {
        const open = indexedDB.open('lighthouse-3');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const db = open.result;
          const rows = db.transaction('sources', 'readwrite').objectStore('sources');
          const all = rows.getAll();
          all.onsuccess = () => {
            for (const row of all.result) if (changes[row.name]) rows.put({ ...row, ...changes[row.name] });
          };
          rows.transaction.oncomplete = () => {
            db.close();
            resolve(all.result.map(({ name }) => name));
          };
        };
      }),
    over,
  );

/** Counts how often the page is loaded from here on. */
function countLoads(page) {
  const loads = { count: 0 };
  page.on('load', () => { loads.count += 1; });
  return loads;
}

test('a copy that an older version saved is not read', async ({ page }) => {
  const fail = {};
  await openOnce(page, { fail });
  const all = { store: 0, members: 0, timers: 0, today: 0, older: 0, leave: 0 };
  await editSaved(page, Object.fromEntries(Object.keys(all).map((name) => [name, { shape: 0 }])));
  Object.assign(fail, { store: 'offline', members: 'offline', live: 'offline' });
  await page.reload();
  await expect(page.locator('.nb')).toContainText("Can't reach the server");
  await expect(page.locator('.cd h3 button')).toHaveCount(0);
});

test('a saved copy that breaks the page is dropped once, what the lead typed stays, and the page is there again', async ({ page }) => {
  await openOnce(page);
  await page.evaluate(() => localStorage.setItem('lh-invented', 'typed'));
  await editSaved(page, { members: { data: [null] } });
  const loads = countLoads(page);
  await page.goto('/settings');
  await expect(page.locator('#n-goal')).toBeVisible();
  expect(loads.count).toBe(2);
  expect(await page.evaluate(() => localStorage.getItem('lh-invented'))).toBe('typed');
});

test('a storage that never answers does not keep the page from reading the server', async ({ page }) => {
  await page.addInitScript(() => { IDBFactory.prototype.open = () => ({}); });
  await page.clock.install({ time: DEFAULT_NOW });
  await installFakeApi(page);
  await page.goto('/');
  await expect(page.locator('.cd h3 button')).toHaveCount(8, { timeout: 15_000 });
  await page.goto('/settings');
  await expect(page.locator('#cus')).toContainText('Connected', { timeout: 15_000 });
});

test('a second broken copy, much later in the same window, is dropped as well', async ({ page }) => {
  await openOnce(page);
  await page.route('**/blank', (route) => route.fulfill({ contentType: 'text/html', body: '' }));
  const loads = countLoads(page);
  for (let i = 0; i < 2; i += 1) {
    await page.goto('/blank'); // an open Lighthouse could save a good copy over the broken one
    await editSaved(page, { members: { data: [null] } });
    loads.count = 0;
    await page.goto('/settings');
    await expect.poll(() => loads.count).toBe(2);
    await expect(page.locator('#n-goal')).toBeVisible();
    await page.waitForLoadState('networkidle');
    await page.clock.fastForward('02:00:00');
  }
});

test('a page that breaks again says so with a Reload button, and does not go round', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openOnce(page);
  await page.addInitScript(() => {
    if (sessionStorage.getItem('test-is-well')) return;
    window.MutationObserver = class { constructor() { throw new Error('Invented'); } };
  });
  const loads = countLoads(page);
  await page.reload();
  await expect(page.getByRole('heading', { name: "Lighthouse can't show this page" })).toBeVisible();
  await page.waitForTimeout(1000);
  expect(loads.count).toBe(2);
  expect(await editSaved(page)).toEqual([]);

  const button = page.getByRole('button', { name: 'Reload' });
  expect((await button.boundingBox()).height).toBeGreaterThanOrEqual(44);
  await button.click();
  await expect(page.getByRole('heading', { name: "Lighthouse can't show this page" })).toBeVisible();
  await page.waitForTimeout(1000);
  expect(loads.count).toBe(3);

  await page.evaluate(() => sessionStorage.setItem('test-is-well', '1'));
  await button.click();
  await expect(page.locator('.cd h3 button')).toHaveCount(8);
});