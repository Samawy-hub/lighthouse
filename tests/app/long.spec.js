import { test, expect } from '@playwright/test';
import { PHOTO_BROKEN, PHOTO_OK, start, TITLE_200, TITLE_MIXED, withLongBooks } from './data-long.js';

const PIXEL = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

/** The photos are answered here: one is there, one is not. */
async function startLong(page, options = {}) {
  await page.route(PHOTO_OK, (route) => route.fulfill({ status: 200, contentType: 'image/png', body: PIXEL }));
  await page.route(PHOTO_BROKEN, (route) => route.fulfill({ status: 404, body: '' }));
  return start(page, { workspace: withLongBooks, ...options });
}

const noSidewaysScroll = (page) => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);

/** Whether the first letter of a title can be seen: on the right for Arabic, on the left for English. */
const showsBeginning = (locator) =>
  locator.evaluate((el) => {
    const range = document.createRange();
    const node = document.createTreeWalker(el, NodeFilter.SHOW_TEXT).nextNode();
    range.setStart(node, 0);
    range.setEnd(node, 1);
    const letter = range.getBoundingClientRect();
    let box = el.getBoundingClientRect();
    for (let one = el; one && one !== document.body; one = one.parentElement) {
      if (getComputedStyle(one).overflowX === 'visible') continue;
      box = one.getBoundingClientRect();
      break;
    }
    return letter.width > 0 && letter.left >= box.left - 1 && letter.right <= box.right + 1;
  });

for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
  test.describe(`Long and odd data, ${viewport.width} wide`, () => {
    test.use({ viewport });

    test('300 stuck books: the list is painted in under 1.5 seconds, and can be searched and closed', async ({ page }) => {
      await startLong(page);
      if (viewport.width === 390) await page.click('[data-low="stuck"]');
      await expect(page.locator('.sb [data-more]')).toContainText('300');
      const took = await page.evaluate(
        () =>
          new Promise((resolve) => {
            // The page's own clock stands still in this test, so the time is of the browser's frames.
            const from = document.timeline.currentTime;
            const look = new MutationObserver(() => {
              if (!document.querySelector('#sl .rw')) return;
              look.disconnect();
              const channel = new MessageChannel();
              const frame = document.body.animate([], { duration: 1 });
              frame.finished.then(() => channel.port1.postMessage(0));
              channel.port2.onmessage = () => resolve(document.timeline.currentTime - from);
            });
            look.observe(document.body, { subtree: true, childList: true });
            document.querySelector('.sb [data-more]').click();
          }),
      );
      expect(took).toBeGreaterThan(0);
      expect(took).toBeLessThan(1500);
      await expect(page.locator('#sl .rw')).toHaveCount(300);
      expect(await noSidewaysScroll(page)).toBe(true);
      expect(await page.locator('#sl').evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);

      await page.fill('#sq', 'Ledger 299');
      await expect(page.locator('#sl .rw')).toHaveCount(1);
      await page.fill('#sq', '');
      await expect(page.locator('#sl .rw')).toHaveCount(300);
      await page.keyboard.press('Escape');
      await expect(page.locator('#tp[open]')).toHaveCount(0);
      await expect(page.locator('.sb [data-more]')).toBeFocused();
    });

    test('a 200-character title and an Arabic one with English and numbers show their beginning everywhere', async ({ page }) => {
      expect(TITLE_200).toHaveLength(200);
      await startLong(page);
      // The timer on the card of Tessa Holt is on the long one.
      const onCard = page.locator('.cd', { hasText: 'Tessa Holt' }).getByText(TITLE_200);
      await expect(onCard.first()).toBeVisible();
      expect(await showsBeginning(onCard.first())).toBe(true);
      expect(await noSidewaysScroll(page)).toBe(true);

      await page.click('.cd [data-open="103"]');
      for (const title of [TITLE_200, TITLE_MIXED]) {
        const link = page.locator('#dlg .se a.ti', { hasText: title }).first();
        await expect(link).toBeVisible();
        await link.scrollIntoViewIfNeeded();
        expect(await showsBeginning(link), title).toBe(true);
      }
      expect(await page.locator('#dlg').evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
      await page.keyboard.press('Escape');

      await page.goto('/?list=stuck');
      await page.clock.resume();
      await expect(page.locator('#sl .rw')).toHaveCount(300);
      for (const title of [TITLE_200, TITLE_MIXED]) {
        await page.fill('#sq', title.slice(0, 20));
        const row = page.locator('#sl .rw');
        await expect(row).toHaveCount(1);
        await expect(row).toContainText(title);
        expect(await showsBeginning(row.getByText(title.slice(0, 8)).first()), title).toBe(true);
        const box = await row.boundingBox();
        expect(box.x).toBeGreaterThanOrEqual(0);
        expect(box.x + box.width).toBeLessThanOrEqual(viewport.width);
      }
      expect(await page.locator('#sl [lang=ar]').allTextContents()).toEqual(expect.arrayContaining([expect.stringContaining('دليل')]));
      expect(await noSidewaysScroll(page)).toBe(true);
    });

    test('a photo, no photo, and a photo that fails', async ({ page }) => {
      await startLong(page);
      const card = (name) => page.locator('.cd', { hasText: name });
      await expect(card('Tessa Holt').locator('img.ph')).toHaveCount(1);
      expect(await card('Tessa Holt').locator('img.ph').evaluate((img) => img.naturalWidth)).toBeGreaterThan(0);
      for (const [name, initials] of [['Gavin Shaw', 'GS'], ['Nour Salem', 'NS']]) {
        await expect(card(name).locator('img')).toHaveCount(0);
        await expect(card(name).locator('.ph-in').first()).toHaveText(initials);
        const photo = await card(name).locator('.ph-in').first().boundingBox();
        expect([Math.round(photo.width), Math.round(photo.height)]).toEqual([46, 46]); // the size of a photo
      }
      await page.goto('/week');
      await page.clock.resume();
      await expect(page.locator('.wk', { hasText: 'Gavin Shaw' }).locator('.ph-in')).toHaveText('GS');
      await expect(page.locator('.wk', { hasText: 'Tessa Holt' }).locator('img.ph')).toHaveCount(1);
    });
  });
}
