import { test, expect } from '@playwright/test';
import { installFakeApi, DEFAULT_NOW } from './fake-api.js';
import { leaveServer, withLeave, withUnexplained } from './data-leave-writes.js';
import { withThreeBehind } from './data-messages.js';

const SIZES = [
  { width: 390, height: 844 },
  { width: 1440, height: 900 },
];

async function start(page, path, { workspace = withLeave, ready = '.cd' } = {}) {
  await page.clock.install({ time: DEFAULT_NOW });
  const server = leaveServer();
  await installFakeApi(page, { workspace, ...server.routes });
  await page.goto(path);
  await expect(page.locator(ready).first()).toBeVisible();
  return server;
}

/** Three behind, and one of them (103) has no Arabic name, so the window offers to write to them. */
function withOneNameless(ws) {
  withThreeBehind(ws);
  delete ws.store.settings.people['103'].nameAr;
}

const tab = (page, path) => page.click(`header .tabs a[href="${path}"]`);

/** Today with the week before it, so that one Back too many is seen. */
async function startToday(page, options) {
  await start(page, '/week', { ready: '.wk [data-open]', ...options });
  await tab(page, '/');
  await expect(page.locator('.cd').first()).toBeVisible();
}

const at = (page, path) =>
  expect.poll(() => page.evaluate(() => location.pathname + location.search + location.hash)).toBe(path);
/** As the browser's own button does it. In Firefox page.reload() adds an entry to the history. */
async function reload(page) {
  const isLoaded = page.waitForEvent('load');
  await page.evaluate(() => { setTimeout(() => window.location.reload(), 0); });
  await isLoaded;
}

const windows = (page) => page.locator('dialog[open]');
const person = (page) => page.locator('#dlg[open]');
const list = (page) => page.locator('#tp[open]');
const logLeave = (page) => page.locator('#lgp[open]');
const openCard = (page, id = '101') => page.click(`.cd h3 [data-open="${id}"]`);
const isLocked = (page) => page.evaluate(() => document.documentElement.classList.contains('modal-open'));

/** Nothing is open at this address, and it stays so: a late step in the history would show here. */
async function isPlain(page, path) {
  await at(page, path);
  await expect(windows(page)).toHaveCount(0);
  await page.waitForTimeout(150);
  await at(page, path);
  await expect(windows(page)).toHaveCount(0);
  expect(await isLocked(page)).toBe(false);
}

async function back(page, path) {
  await page.goBack();
  await isPlain(page, path);
}

/** Presses without bringing it into view first, which would scroll the page. Several are pressed in the same moment. */
const press = (page, ...queries) =>
  page.evaluate((all) => all.forEach((query) => document.querySelector(query).click()), queries);

async function scrollTo(page, y) {
  await page.evaluate((to) => window.scrollTo(0, to), y);
  await staysAt(page, y);
}

/** In the very moment the window is gone, before the history has come back: scrolls the page there, or presses this. */
const whenClosed = (page, { scroll, press: query }) =>
  page.evaluate(([y, selector]) => {
    const root = document.documentElement;
    const observer = new MutationObserver(() => {
      if (root.classList.contains('modal-open')) return;
      observer.disconnect();
      if (selector) document.querySelector(selector).click();
      else window.scrollTo(0, y);
    });
    observer.observe(root, { attributes: true, attributeFilter: ['class'] });
  }, [scroll, query]);
/** Also a little later: the browser puts a page back only after the step in the history. */
async function staysAt(page, y) {
  const isThere = async () => expect(Math.abs((await page.evaluate(() => window.scrollY)) - y)).toBeLessThan(1.5);
  await expect(isThere).toPass({ timeout: 3000 });
  await page.waitForTimeout(150);
  await isThere();
}
const CLOSE = {
  button: (page) => page.locator('dialog[open]').last().locator('[data-close]').click(),
  Escape: (page) => page.keyboard.press('Escape'),
  'a click outside': (page) => page.mouse.click(3, 3),
};

for (const viewport of SIZES) {
  test.describe(`Back at ${viewport.width}`, () => {
    test.use({ viewport });

    for (const [name, close] of Object.entries(CLOSE)) {
      test(`a person and a list closed by ${name} are gone from Back`, async ({ page }) => {
        await startToday(page);
        // On a phone a person fills the screen, so there is no outside.
        if (viewport.width > 460 || name !== 'a click outside') {
          await openCard(page);
          await expect(person(page)).toBeVisible();
          await at(page, '/?person=101');
          await close(page);
          await isPlain(page, '/');
          await back(page, '/week');

          await tab(page, '/');
        }
        await page.click('.hero .k [data-go="none"]');
        await expect(list(page)).toBeVisible();
        await close(page);
        await isPlain(page, '/');
        await back(page, '/week');
      });

      test(`a plain dialog closed by ${name} leaves nothing for Back`, async ({ page }) => {
        await startToday(page);
        await page.click('.cd [data-lv="102"] button');
        await expect(logLeave(page)).toBeVisible();
        await close(page);
        await isPlain(page, '/');
        await back(page, '/week');
      });
    }

    test('Back from a person returns to the list, and closing the person closes both', async ({ page }) => {
      await startToday(page);
      const openBoth = async () => {
        await page.click('.hero .k [data-go="none"]');
        await expect(list(page)).toBeVisible();
        await page.click('#tp .wh');
        await expect(person(page)).toBeVisible();
        await expect(list(page)).toHaveCount(0);
      };
      await openBoth();
      await page.goBack();
      await expect(list(page)).toBeVisible();
      await expect(person(page)).toHaveCount(0);
      await at(page, '/?list=not-started');
      await back(page, '/');

      await openBoth();
      await page.click('#dlg [data-close]');
      await isPlain(page, '/');
      await back(page, '/week');
    });

    for (const [path, box] of [['/?person=101', '#dlg'], ['/?list=not-started', '#tp']]) {
      test(`opened on ${path}, closing stays in the app`, async ({ page }) => {
        await start(page, path);
        await expect(page.locator(`${box}[open]`)).toBeVisible();
        await page.click(`${box} [data-close]`);
        await isPlain(page, '/');
        await tab(page, '/leaves');
        await at(page, '/leaves');
        await back(page, '/');
      });
    }

    test('opened on a list, closing a person from it stays in the app', async ({ page }) => {
      await start(page, '/?list=not-started');
      await page.click('#tp .wh');
      await expect(person(page)).toBeVisible();
      await page.click('#dlg [data-close]');
      await isPlain(page, '/');
      await tab(page, '/leaves');
      await back(page, '/');
    });

    test('Back closes only the dialog on a screen, which stays where it was', async ({ page }) => {
      await startToday(page);
      const opener = page.locator('.cd [data-lv="102"] button');
      await opener.evaluate((el) => el.scrollIntoView({ block: 'center' }));
      const scroll = await page.evaluate(() => window.scrollY);
      await opener.click();
      await expect(logLeave(page)).toBeVisible();
      await at(page, '/');
      expect(await isLocked(page)).toBe(true);
      await back(page, '/');
      await expect(opener).toBeFocused();
      expect(Math.abs((await page.evaluate(() => window.scrollY)) - scroll)).toBeLessThan(1); // Firefox restores parts of a pixel

      // Forward does not open it again, and the way back is as it was.
      await page.goForward();
      await isPlain(page, '/');
      expect(Math.abs((await page.evaluate(() => window.scrollY)) - scroll)).toBeLessThan(1); // Firefox restores parts of a pixel
      await back(page, '/week');
    });

    test('Back closes a dialog above a person, then the person', async ({ page }) => {
      await startToday(page);
      await openCard(page);
      await page.click('#dlg [data-lv] button');
      await expect(logLeave(page)).toBeVisible();
      await page.goBack();
      await expect(logLeave(page)).toHaveCount(0);
      await expect(person(page)).toBeVisible();
      await expect(page.locator('#dlg [data-lv] button')).toBeFocused();
      await at(page, '/?person=101');
      expect(await isLocked(page)).toBe(true);
      await page.goForward();
      await page.waitForTimeout(150);
      await expect(logLeave(page)).toHaveCount(0);
      await expect(person(page)).toBeVisible();
      await back(page, '/');
      await back(page, '/week');
    });

    test('a dialog above a dialog: one Back each', async ({ page }) => {
      await startToday(page, { workspace: withUnexplained });
      await page.click('#ux > .lk');
      await page.locator('#uxp [data-lv] button').first().click();
      await expect(windows(page)).toHaveCount(2);
      await page.goBack();
      await expect(windows(page)).toHaveCount(1);
      await expect(page.locator('#uxp[open]')).toBeVisible();
      await back(page, '/');
      await back(page, '/week');
    });

    test('a person opened from a dialog takes its place', async ({ page }) => {
      await startToday(page, { workspace: withUnexplained });
      await page.click('#ux > .lk');
      await page.locator('#uxp').getByRole('button', { name: /^Ask / }).first().click();
      await expect(person(page)).toBeVisible();
      await expect(windows(page)).toHaveCount(1);
      await expect(page.locator('#nt')).toBeFocused();
      await back(page, '/');
      await back(page, '/week');
    });

    test('a dialog that is done leaves nothing for Back', async ({ page }) => {
      await startToday(page);
      await page.click('.cd [data-lv="102"] button');
      await page.click('#lgp [data-type="Sick"]');
      await expect(page.locator('#toast')).toContainText('Logging leave');
      await isPlain(page, '/');
      await back(page, '/week');
    });

    test('a decline closes its dialog and the person, and Back opens neither', async ({ page }) => {
      await startToday(page);
      await openCard(page, '103');
      await page.locator('#dlg').getByRole('button', { name: "Decline Tessa's leave" }).click();
      await page.locator('#dcp').getByRole('button', { name: 'Decline without a message' }).click();
      await expect(page.locator('#toast')).toContainText('Declining leave');
      await isPlain(page, '/');
      await back(page, '/week');
    });

    test('a message sent from a person closes it for good', async ({ page }) => {
      await startToday(page);
      await openCard(page);
      await page.click('#dlg .msg [data-own]');
      await expect(page.locator('#toast')).toContainText('Sending to Nour Salem');
      await isPlain(page, '/');
      await back(page, '/week');
    });

    test('leaving a dialog for another screen or a person ends there', async ({ page }) => {
      await start(page, '/', { workspace: withOneNameless });
      await tab(page, '/week');
      await page.click('[data-bulk]');
      await page.click('#tp [data-at="b-msg"]');
      await isPlain(page, '/settings#b-msg');
      await expect(page.locator('#b-msg')).toBeInViewport();
      await back(page, '/week');

      await page.click('[data-bulk]');
      await page.locator('#tp').getByRole('button', { name: 'Write to Tessa' }).click();
      await expect(person(page)).toBeVisible();
      await expect(windows(page)).toHaveCount(1);
      await at(page, '/week?person=103');
      await page.waitForTimeout(150);
      await expect(person(page)).toBeVisible();
      await page.click('#dlg [data-close]');
      await isPlain(page, '/week');
      await back(page, '/');
    });

    test('what is opened in the same moment as something closes stays open', async ({ page }) => {
      await startToday(page);
      const stays = async (box) => {
        await page.waitForTimeout(150);
        await expect(windows(page)).toHaveCount(1);
        await expect(box).toBeVisible();
      };

      await openCard(page);
      await press(page, '#dlg [data-close]', '.cd [data-lv="102"] button'); // a person, then a dialog
      await stays(logLeave(page));
      await at(page, '/');
      await press(page, '#lgp [data-close]', '.cd h3 [data-open="105"]'); // a dialog, then a person
      await stays(person(page));
      await at(page, '/?person=105');
      await press(page, '#dlg [data-close]', '.cd h3 [data-open="101"]'); // a person, then another
      await stays(person(page));
      await at(page, '/?person=101');
      await press(page, '#dlg [data-close]', 'header a[href="/leaves"]'); // a person, then a screen
      await isPlain(page, '/leaves');
      await back(page, '/');
      await back(page, '/week');
    });

    test('Sign out: Back closes the question', async ({ page }) => {
      await start(page, '/');
      await page.click('#gear');
      const signOut = page.getByRole('button', { name: 'Sign out' });
      await signOut.click();
      await expect(list(page)).toBeVisible();
      await back(page, '/settings');
      await expect(signOut).toBeFocused();
      await signOut.click();
      await page.locator('#tp').getByRole('button', { name: 'Cancel' }).click();
      await isPlain(page, '/settings');
      await back(page, '/');
    });

    test('a reload with a dialog open gives the plain screen', async ({ page }) => {
      await startToday(page);
      await page.click('.cd [data-lv="102"] button');
      await expect(logLeave(page)).toBeVisible();
      await reload(page);
      await expect(page.locator('.cd').first()).toBeVisible();
      await isPlain(page, '/');
      await back(page, '/week');
    });

    test('a reload with a dialog above a person keeps the person', async ({ page }) => {
      await startToday(page);
      await openCard(page);
      await page.click('#dlg [data-lv] button');
      await expect(logLeave(page)).toBeVisible();
      await reload(page);
      await expect(person(page)).toBeVisible();
      await expect(logLeave(page)).toHaveCount(0);
      await page.waitForTimeout(150);
      await page.click('#dlg [data-close]');
      await isPlain(page, '/');
      await back(page, '/week');
    });

    test('screens keep their Back and Forward, and Forward opens a person again', async ({ page }) => {
      await start(page, '/');
      await tab(page, '/week');
      await tab(page, '/leaves');
      await back(page, '/week');
      await back(page, '/');
      await page.goForward();
      await isPlain(page, '/week');
      await page.click('.wk [data-open="101"]');
      await expect(person(page)).toBeVisible();
      await back(page, '/week');
      await page.goForward();
      await expect(person(page)).toBeVisible();
      await at(page, '/week?person=101');
      await page.click('#dlg [data-close]');
      await isPlain(page, '/week');
      await back(page, '/');
    });

    test('a person who is not there leaves nothing for Back', async ({ page }) => {
      await start(page, '/?person=999999');
      await isPlain(page, '/');
      await tab(page, '/week');
      await back(page, '/');
    });

    // The page is scrolled as the window closes, as an app does that shows what was just made.
    const WINDOWS = {
      'a plain dialog': { open: '.cd [data-lv="102"] button', closes: { ...CLOSE, 'its own button': (page) => page.click('#lgp [data-type="Sick"]') } },
      'a person': { open: '.cd h3 [data-open="101"]', closes: { ...CLOSE, 'its own button': (page) => page.click('#dlg .msg [data-own]') } },
      'a list': { open: '.hero .k [data-go="none"]', closes: CLOSE },
    };
    for (const [what, { open, closes }] of Object.entries(WINDOWS)) {
      for (const [name, close] of Object.entries(closes)) {
        // On a phone a person fills the screen, so there is no outside.
        if (what === 'a person' && name === 'a click outside' && viewport.width <= 460) continue;
        test(`${what} closed by ${name} does not move the page`, async ({ page }) => {
          await startToday(page);
          await scrollTo(page, 150);
          await press(page, open);
          await expect(windows(page)).toHaveCount(1);
          await staysAt(page, 150);
          await whenClosed(page, { scroll: 320 });
          await close(page);
          await isPlain(page, '/');
          await staysAt(page, 320);
          if (!CLOSE[name]) return; // what it did took its button away

          await press(page, open);
          await expect(windows(page)).toHaveCount(1);
          await close(page);
          await isPlain(page, '/');
          await staysAt(page, 320);
        });
      }
    }

    for (const what of Object.keys(WINDOWS)) {
      test(`Back that closes ${what} leaves the page where it is`, async ({ page }) => {
        await startToday(page);
        await scrollTo(page, 150);
        await press(page, WINDOWS[what].open);
        await expect(windows(page)).toHaveCount(1);
        await page.evaluate(() => window.scrollTo(0, 320)); // the app may do this behind the window
        await back(page, '/');
        await staysAt(page, 320);
      });
    }

    const leaveAndReturn = async (page, y) => {
      await scrollTo(page, y);
      await press(page, 'header a[href="/leaves"]');
      await expect(page.locator('#req')).toBeVisible();
      await staysAt(page, 0);
      await scrollTo(page, 90);
      await back(page, '/');
      await staysAt(page, y);
      await page.goForward();
      await isPlain(page, '/leaves');
      await staysAt(page, 90);
      await back(page, '/');
      await staysAt(page, y);
    };

    test('Back and Forward between screens return to the old place', async ({ page }) => {
      await startToday(page);
      await leaveAndReturn(page, 300);
    });

    for (const [what, { open }] of Object.entries(WINDOWS)) {
      test(`Back and Forward between screens return to the old place after ${what} was open there`, async ({ page }) => {
        await startToday(page);
        await press(page, open);
        await expect(windows(page)).toHaveCount(1);
        await CLOSE.button(page);
        await isPlain(page, '/');
        await leaveAndReturn(page, 200);
        await press(page, open);
        await expect(windows(page)).toHaveCount(1);
        await back(page, '/');
        await leaveAndReturn(page, 340);
      });
    }

    test('a screen left in the moment a window closes is found again where it was', async ({ page }) => {
      await startToday(page);
      for (const { open } of Object.values(WINDOWS)) {
        await scrollTo(page, 260);
        await press(page, open);
        await expect(windows(page)).toHaveCount(1);
        await whenClosed(page, { press: 'header a[href="/leaves"]' });
        await CLOSE.button(page);
        await isPlain(page, '/leaves');
        await staysAt(page, 0);
        await back(page, '/');
        await staysAt(page, 260);
      }
    });

    test('a screen left from inside a dialog is found again where it was', async ({ page }) => {
      await page.setViewportSize({ width: viewport.width, height: 420 }); // the week is short
      await start(page, '/week', { workspace: withOneNameless, ready: '[data-bulk]' });
      await scrollTo(page, 100);
      await press(page, '[data-bulk]');
      await expect(list(page)).toBeVisible();
      await press(page, '#tp [data-at="b-msg"]');
      await isPlain(page, '/settings#b-msg');
      await expect(page.locator('#b-msg h2')).toBeInViewport();
      await back(page, '/week');
      await staysAt(page, 100);
    });
  });
}
