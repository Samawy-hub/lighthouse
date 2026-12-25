import { test, expect } from '@playwright/test';
import { cairoMs, DEFAULT_NOW } from './fake-api.js';
import { withLeave } from './data-leave-writes.js';
import { addLook, nextMorning, openView, pass, settle, start, VIEWS } from './data-long.js';
import { withThreeBehind } from './data-messages.js';

const PHONE = { width: 390, height: 844 };
const CONTROLS = 'button,a[href],input,select,textarea';

/** On the page or in the window on top: what a finger can't press well, what has no name, and Arabic that isn't marked. */
function findProblems(controls) {
  const { isSeen, place, root } = window.lhLook;
  const found = new Set();
  /** Its words that can be seen, without what a screen reader leaves out. */
  const wordsIn = (el) => {
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    let words = '';
    while (walker.nextNode()) {
      const { parentElement: around, data } = walker.currentNode;
      if (!around.closest('[aria-hidden=true]') && getComputedStyle(around).display !== 'none') words += data;
    }
    return words;
  };
  const nameOf = (el) => {
    const by = el.getAttribute('aria-labelledby')?.split(' ').map((id) => document.getElementById(id)?.textContent).join(' ');
    return (by || el.getAttribute('aria-label') || el.labels?.[0]?.innerText || (el.matches('input,select,textarea') ? '' : wordsIn(el)) || '').trim();
  };
  const isInSentence = (el) =>
    el.matches('a,button') && getComputedStyle(el).display === 'inline' && [...el.parentElement.childNodes].some((node) => node.nodeType === 3 && node.data.trim().length > 2);

  /** From the middle outwards, how far a press still reaches the control. */
  const reach = (el) => {
    el.scrollIntoView({ block: 'center', inline: 'center' });
    const box = el.getBoundingClientRect();
    const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
    const isHit = (px, py) => {
      const hit = document.elementFromPoint(px, py);
      return Boolean(hit) && (el.contains(hit) || hit.closest('label')?.control === el);
    };
    const go = (dx, dy) => {
      let i = 0;
      for (const step of [1, 0.25]) while (i < 46 && isHit(x + dx * (i + step), y + dy * (i + step))) i += step;
      return i;
    };
    return isHit(x, y) ? [go(-1, 0) + go(1, 0), go(0, -1) + go(0, 1)].map(Math.round) : [0, 0];
  };

  for (const el of root().querySelectorAll(controls)) {
    if (!isSeen(el)) continue;
    if (!nameOf(el)) found.add(`no name: ${place(el)}`);
    if (el.disabled || isInSentence(el)) continue;
    const [width, height] = reach(el);
    if (Math.min(width, height) < 44) found.add(`small: ${place(el)} "${nameOf(el).slice(0, 24)}" ${width}x${height}`);
  }
  for (const el of root().querySelectorAll('img')) if (!el.hasAttribute('alt')) found.add(`no alt: ${place(el)}`);
  // A chart says in words what it shows, or it stands beside those words and is hidden.
  for (const el of root().querySelectorAll('.tl,.ch,.bb,.mx,.pb,.rn,.wb,.dy i,.wkb,.dot,svg.ic,.ph-in')) {
    if (el.closest('[aria-hidden=true],[role=img][aria-label]:not([aria-label=""])')) continue;
    if (!el.closest('button[aria-label],a[aria-label]') && !el.textContent.trim()) found.add(`says nothing: ${place(el)}`);
  }
  const texts = document.createTreeWalker(root(), NodeFilter.SHOW_TEXT);
  for (let node = texts.nextNode(); node; node = texts.nextNode()) {
    const el = node.parentElement;
    if (/[\u0600-\u06ff]/.test(node.data) && !el.closest('script,style,textarea,option,[lang=ar]')) found.add(`Arabic not marked: ${place(el)}`);
  }
  const headings = [...document.querySelectorAll('h1')].filter((el) => el.getClientRects().length).length;
  if (headings !== 1) found.add(`${headings} h1`);
  return [...found];
}

/** What makes the page scroll sideways, or is cut at its side where nothing can bring it into view. */
function findTooWide() {
  const { isSeen, place, root } = window.lhLook;
  const found = new Set();
  const page = document.documentElement;
  if (page.scrollWidth > page.clientWidth) found.add(`the page is ${page.scrollWidth} of ${page.clientWidth}`);
  const top = root();
  if (top !== document.body && top.scrollWidth > top.clientWidth) found.add(`the window is ${top.scrollWidth} of ${top.clientWidth}`);
  for (const el of top.querySelectorAll('*')) {
    if (el.children.length && !el.matches('button,a')) continue;
    const box = el.getBoundingClientRect();
    if (!isSeen(el) || (box.right <= page.clientWidth + 1 && box.left >= -1)) continue;
    let around = el.parentElement;
    while (around && around !== document.body && getComputedStyle(around).overflowX === 'visible') around = around.parentElement;
    if (!around || around === document.body || around === top) found.add(`cut: ${place(el)} ${Math.round(box.left)} to ${Math.round(box.right)}`);
  }
  return [...found];
}

function doubleText() {
  const all = [...document.body.querySelectorAll('*')].map((el) => [el, parseFloat(getComputedStyle(el).fontSize)]);
  for (const [el, size] of all) el.style.setProperty('font-size', `${size * 2}px`, 'important');
}

test.describe('On a phone everything can be pressed, has a name, and fits', () => {
  test.use({ viewport: PHONE });
  for (const name of Object.keys(VIEWS)) {
    test(name, async ({ page }) => {
      await openView(page, name);
      await addLook(page);
      expect.soft(await page.evaluate(findProblems, CONTROLS), 'at 390').toEqual([]);
      await page.setViewportSize({ width: 320, height: 700 });
      expect.soft(await page.evaluate(findTooWide), 'at 320').toEqual([]);
      await page.setViewportSize(PHONE);
      await page.evaluate(doubleText);
      expect.soft(await page.evaluate(findTooWide), 'with text doubled').toEqual([]);
    });
  }
});

test('the cards still fit when a phone is turned or a window is made narrow', async ({ page }) => {
  await page.setViewportSize({ width: 844, height: 390 });
  await openView(page, 'today');
  const columns = () => page.locator('#cs').evaluate((el) => new Set([...el.querySelectorAll('.cd')].map((card) => Math.round(card.getBoundingClientRect().left))).size);
  await expect.poll(columns).toBe(2);
  await page.setViewportSize(PHONE);
  await expect.poll(columns).toBe(1);
  await addLook(page);
  expect(await page.evaluate(findTooWide)).toEqual([]);
});

/** Waits for the last of the data. What arrives above the focus moves it, and Safari doesn't scroll along. */
async function waitUntilStill(page) {
  let before = '';
  for (let same = 0, tries = 0; same < 4 && tries < 50; tries += 1) {
    const after = await page.evaluate(() => document.body.innerHTML);
    same = after === before ? same + 1 : 0;
    before = after;
    await page.waitForTimeout(100);
  }
}

/** Marks what Tab should reach: every control on the page or in the window on top. Gives back how many. */
function markControls(controls) {
  const { isSeen, root } = window.lhLook;
  const all = [...root().querySelectorAll(controls)].filter((el) => isSeen(el) && !el.disabled && el.tabIndex >= 0);
  all.forEach((el) => el.setAttribute('data-want', ''));
  return all.length;
}

/** What is wrong with how the focus shows now, and marks its place as reached. */
function lookAtFocus() {
  const { see, worst, place } = window.lhLook;
  const el = document.activeElement;
  if (!el || el === document.body || el.matches('dialog')) return null;
  el.removeAttribute('data-want');
  const style = getComputedStyle(el);
  const box = el.getBoundingClientRect();
  if (style.outlineStyle === 'none' || parseFloat(style.outlineWidth) < 2) return `no outline: ${place(el)}`;
  const seen = worst(see(el, [style.outlineColor], { isOutside: parseFloat(style.outlineOffset) >= 0 }));
  if (seen.ratio < 3) return `outline ${seen.ratio}, ${seen.colors}: ${place(el)}`;
  const points = [0.1, 0.5, 0.9].flatMap((x) => [0.2, 0.5, 0.8].map((y) => [box.x + box.width * x, box.y + box.height * y]));
  const isUncovered = points.some(([x, y]) => el.contains(document.elementFromPoint(x, y)));
  return isUncovered ? null : `covered: ${place(el)}`;
}

test.describe('Tab reaches everything, and the focus is always seen', () => {
  for (const [size, viewport] of Object.entries({ wide: { width: 1440, height: 900 }, phone: PHONE })) {
    test.describe(size, () => {
      test.use({ viewport });
      // One of each screen, panel and window. Their other states have the same controls.
      const names = [
        'today', 'today, stuck', 'today, projects', 'today, services', 'who to ask', 'person', 'person, leave logged here', 'list, not started',
        'list, stuck', 'list, services', 'unexplained days', 'log leave', 'week', 'last week', 'message everyone behind', 'leaves', 'decline',
        'settings', 'sign out', 'ready to send', 'toast, waiting', 'toast, not sure', 'toast, page was closed', 'today, all failed',
      ];
      for (const name of names) {
        test(name, async ({ page, browserName }) => {
          test.slow();
          await openView(page, name);
          await waitUntilStill(page);
          await addLook(page);
          // Safari's own settings say whether Tab stops at links, so there it is asked only of the other controls.
          const controls = browserName === 'webkit' ? CONTROLS.replace('a[href],', '') : CONTROLS;
          const key = browserName === 'webkit' ? 'Alt+Tab' : 'Tab';
          const problems = new Set();
          const count = await page.evaluate(markControls, controls);
          expect(count).toBeGreaterThan(0);
          const countMissed = () => page.locator('[data-want]').count();
          // On from where the focus is, then back: at the end of the page Firefox doesn't start again from the top.
          for (let i = 0; i < 2 * (count + 12) && (i < count + 12 || (await countMissed()) > 0); i += 1) {
            await page.keyboard.press(i < count + 12 ? key : `Shift+${key}`);
            let problem = await page.evaluate(lookAtFocus);
            for (let tries = 0; tries < 20 && problem?.startsWith('covered'); tries += 1) {
              await page.waitForTimeout(100); // the scrolling can come a little later
              problem = await page.evaluate(lookAtFocus);
            }
            if (problem) problems.add(problem);
          }
          const missed = await page.evaluate(() => [...document.querySelectorAll('[data-want]')].filter((el) => el.isConnected && window.lhLook.isSeen(el)).map(window.lhLook.place));
          expect.soft([...problems]).toEqual([]);
          expect.soft(missed, 'never reached').toEqual([]);
        });
      }
    });
  }
});

test.describe('Every window gives the focus back to what opened it', () => {
  const OPENERS = {
    'a person, from a card': ['today', '.cd [data-open="101"]', '#dlg'],
    'the not started list': ['today', '.k [data-go="none"]', '#tp'],
    'the stuck list': ['today, stuck', '.sb [data-more]', '#tp'],
    'the services list': ['today, services', '.k [data-go="svc"]', '#tp'],
    'the unexplained days': ['today', '#ux > .lk', '#uxp'],
    'Log leave': ['today', '.cd [data-lv="102"] button', '#lgp'],
    'a person, from the week': ['week', '.wk [data-open="101"]', '#dlg'],
    'Message everyone behind': ['toWeek', '[data-bulk]', '#tp'],
    Decline: ['leaves', '#req .act .bt >> nth=1', '#dcp'],
    'a person, from the calendar': ['leaves', '.wl .lb >> nth=0', '#dlg'],
    'a person, from the balances': ['leaves', '#bal [data-open="101"]', '#dlg'],
    'Sign out': ['settings', 'button:text-is("Sign out")', '#tp'],
  };
  for (const [name, [view, opener, window_]] of Object.entries(OPENERS)) {
    test(name, async ({ page }) => {
      if (view === 'toWeek') await start(page, { path: '/week', ready: '.wk [data-open]', workspace: withThreeBehind });
      else await openView(page, view);
      const button = page.locator(opener).first();
      const box = page.locator(`${window_}[open]`);
      for (const [open, close] of [['key', 'Escape'], ['key', 'button'], ['mouse', 'Escape'], ['mouse', 'button']]) {
        if (open === 'mouse') await button.click();
        else await button.press('Enter');
        await expect(box).toBeVisible();
        await expect.poll(() => page.evaluate(() => Boolean(document.activeElement.closest('dialog[open]'))), 'the focus is in the window').toBe(true);
        if (close === 'Escape') await page.keyboard.press('Escape');
        else await box.locator('[data-close],button:text-is("Cancel")').first().press('Enter');
        await expect(box).toHaveCount(0);
        await expect(button, `${open}, ${close}`).toBeFocused();
      }
    });
  }
});

test.describe('By keyboard alone', () => {
  /** Enter on something; five seconds later what was asked has gone out, and the focus is not lost. */
  const goesOut = async (page) => {
    await expect(page.locator('#toast [data-undo]')).toBeFocused();
    await pass(page, 5100);
  };
  const isLost = (page) => page.evaluate(() => document.activeElement === document.body);

  test('send from the panel of a person', async ({ page }) => {
    const { calls } = await start(page);
    await page.locator('.cd [data-open="105"]').press('Enter');
    await page.locator('#nt').press('End');
    await page.keyboard.type(' .');
    await page.locator('#dlg .msg .bt.go').press('Enter');
    await goesOut(page);
    expect(calls.filter((call) => call.path === '/api/message')).toHaveLength(1);
    expect(await isLost(page)).toBe(false);
  });

  test('message everyone behind', async ({ page }) => {
    const { calls } = await start(page, { path: '/week', ready: '.wk [data-open]', workspace: withThreeBehind });
    await page.locator('[data-bulk]').press('Enter');
    await page.locator('[data-bulkgo]').press('Enter');
    await goesOut(page);
    await pass(page, 3000);
    expect(calls.filter((call) => call.path === '/api/message').length).toBeGreaterThan(1);
    expect(await isLost(page)).toBe(false);
  });

  test('approve one request and decline the other', async ({ page }) => {
    const { calls } = await start(page, { path: '/leaves', ready: '#req .rq' });
    await page.locator('#req .act .bt >> nth=0').press('Enter');
    await goesOut(page);
    expect(await isLost(page)).toBe(false);
    await page.locator('#req .act .bt >> nth=1').press('Enter');
    await page.locator('#dcp .lgb .bt >> nth=0').press('Enter');
    await goesOut(page);
    expect(await isLost(page)).toBe(false);
    expect(calls.filter((call) => call.path === '/api/leave/answer')).toHaveLength(2);
  });

  test('log leave for today', async ({ page }) => {
    const { calls } = await start(page);
    await page.locator('.cd [data-lv="102"] button').press('Enter');
    await page.locator('#lgp .lgy button >> nth=0').press('Enter');
    await goesOut(page);
    expect(calls.filter((call) => call.path === '/api/leave/log')).toHaveLength(1);
    expect(await isLost(page)).toBe(false);
  });

  test('filters, search, tabs, weeks, a switch and a rule keep the focus', async ({ page }) => {
    await page.setViewportSize({ width: 820, height: 900 });
    await start(page);
    const filter = page.locator('.fl [data-f] >> nth=1');
    await filter.press('Enter');
    await expect(filter).toBeFocused();
    await expect(filter).toHaveAttribute('aria-pressed', 'true');
    await page.locator('.fl [data-f=""]').press('Space');
    await page.locator('#q').press('N');
    await expect(page.locator('#q')).toBeFocused();
    await page.locator('#q').fill('');
    for (const low of ['stuck', 'proj', 'svc', 'people']) {
      const button = page.locator(`[data-low="${low}"]`);
      await button.press('Enter');
      await expect(button).toBeFocused();
      await expect(button).toHaveAttribute('aria-pressed', 'true');
    }
    await page.locator('nav a', { hasText: 'Week' }).press('Enter');
    await page.locator('[data-lw="1"]').press('Enter');
    await expect(page.locator('[data-lw="1"]')).toBeFocused();
    await page.locator('#gear').press('Enter');
    const ramadan = page.getByRole('switch', { name: 'Ramadan hours' });
    await ramadan.press('Space');
    await expect(ramadan).toHaveAttribute('aria-checked', 'true');
    await expect(ramadan).toBeFocused();
  });
});

test.describe('A toast is announced', () => {
  test('its place is there before it, on the page and in a window, and what went wrong is an alert', async ({ page }) => {
    await start(page, { answers: { '/api/message': { state: 'failed', code: 'clickup_down' } } });
    const place = page.locator('#toasts');
    await expect(place).toHaveAttribute('aria-live', 'polite');
    await expect(place.locator('> *')).toHaveCount(0);
    await place.evaluate((el) => { el.dataset.first = ''; });
    await page.locator('[data-ms="105"] button').click();
    await expect(page.locator('#toasts[data-first] > #toast[aria-atomic=true]')).toContainText('Sending to');
    await expect(page.locator('#toast[role]')).toHaveCount(0); // its place says it, once
    await pass(page, 5100);
    await expect(page.getByRole('alert')).toContainText('Not sent to');
    await page.locator('[data-hush]').click();
    await page.locator('.cd [data-open="105"]').click();
    await expect(page.locator('#dlg #toasts[data-first][aria-live=polite]')).toHaveCount(1);
  });
});

test.describe('What is not known is said', () => {
  /** Felix Grant is switched on from another device while the hours can't be read, so only his are not known. */
  async function startWithoutFelix(page, path, ready, more = () => {}) {
    const fail = {};
    const { store } = await start(page, {
      path,
      ready,
      fail,
      workspace: (ws) => {
        ws.store.settings.people['106'].show = false;
        more(ws);
      },
    });
    Object.assign(fail, { today: 'clickup_down', older: 'clickup_down', timers: 'clickup_down' });
    store.settings.people['106'].show = true;
    await pass(page, 70_000);
  }

  test('last week: one person without hours makes the hours of the team "?"', async ({ page }) => {
    await startWithoutFelix(page, '/week?last=1', '.wk [data-open]');
    await expect(page.locator('.wk', { hasText: 'Felix Grant' })).toContainText('?');
    await expect(page.locator('.wk', { hasText: 'Tessa Holt' })).toContainText('30h');
    await expect(page.locator('footer')).toContainText('The team did ? of');
  });

  test('not started: names who is not known, next to who has not', async ({ page }) => {
    await startWithoutFelix(page, '/?list=not-started', '#tp[open]');
    await expect(page.locator('#tph')).toHaveText('Not started, ?');
    await expect(page.locator('#tp li')).toHaveCount(1);
    await expect(page.locator('#tp li')).toContainText('Nour Hamed');
    await expect(page.locator('#tp')).toContainText('Not known for Felix Grant.');
  });

  test('not started: "Everyone has started" is not said of someone who is not known', async ({ page }) => {
    await startWithoutFelix(page, '/?list=not-started', '#tp[open]', (ws) => {
      ws.timers['102'] = { ...ws.timers['101'], id: 'run_102', user: { id: 102 } };
    });
    await expect(page.locator('#tp')).toContainText('Not known for Felix Grant.');
    await expect(page.locator('#tp li')).toHaveCount(0);
    await expect(page.locator('#tp')).not.toContainText('Everyone');
  });

  test('behind: names who is not known, and "Everyone is on track" is not said of them', async ({ page }) => {
    await startWithoutFelix(page, '/?list=behind', '#tp[open]');
    await expect(page.locator('#tph')).toHaveText('Behind this week, ?');
    await expect(page.locator('#tp li').first()).toContainText('Nour Salem');
    await expect(page.locator('#tp')).toContainText('Not known for Felix Grant.');
  });

  test('behind: nobody known to be behind', async ({ page }) => {
    await startWithoutFelix(page, '/?list=behind', '#tp[open]', (ws) => {
      ws.store.settings.hours.weekly = 5;
    });
    await expect(page.locator('#tp')).toContainText('Not known for Felix Grant.');
    await expect(page.locator('#tp li')).toHaveCount(0);
    await expect(page.locator('#tp')).not.toContainText('Everyone');
  });

  test('with everybody known nothing changes', async ({ page }) => {
    await start(page, { path: '/?list=behind', ready: '#tp[open]', workspace: (ws) => { ws.store.settings.hours.weekly = 5; } });
    await expect(page.locator('#tph')).toHaveText('Behind this week, 0');
    await expect(page.locator('#tp')).toContainText('Everyone is on track.');
    await expect(page.locator('#tp')).not.toContainText('Not known');
  });
});

test.describe('A link to a box of Settings', () => {
  const expectAt = async (page, id, title) => {
    const heading = page.locator(`#${id} h2`);
    await expect(heading).toHaveText(title);
    await expect(heading).toBeFocused();
    await expect(heading).toBeInViewport();
  };

  test('opened by its address', async ({ page }) => {
    await start(page, { path: '/settings#b-msg', ready: '#b-msg' });
    await expectAt(page, 'b-msg', 'Messages');
  });

  test('the target on Week goes to Working hours', async ({ page }) => {
    await start(page, { path: '/week', ready: '.wk [data-open]' });
    await page.click('[data-at="b-hours"]');
    await expectAt(page, 'b-hours', 'Working hours');
  });

  test('"Change this text" goes to Messages, and the window that closes does not take the focus back', async ({ page }) => {
    await start(page, { path: '/week', ready: '.wk [data-open]', workspace: withThreeBehind });
    await page.click('[data-bulk]');
    await page.click('[data-at="b-msg"]');
    await expectAt(page, 'b-msg', 'Messages');
  });

  test('without a box in the address nothing takes the focus', async ({ page }) => {
    await start(page, { path: '/settings', ready: '#b-hours' });
    await expect(page.locator('h2:focus')).toHaveCount(0);
  });
});

test.describe('A leave that failed and is tried again on a later day', () => {
  const LOG = '/api/leave/log';

  test('is logged without its message, which says today, and the toast says so', async ({ page }) => {
    const { calls } = await start(page, {
      answers: { [LOG]: (attempt) => (attempt === 1 ? { state: 'failed', code: 'clickup_down' } : {}) },
    });
    await page.getByRole('button', { name: 'Log leave for Nour Hamed' }).click();
    await page.locator('#lgp [data-type="Sick"]').click();
    await pass(page, 5100);
    const toast = page.locator('#toast');
    await expect(toast.locator('b').first()).toHaveText('Leave not logged for Nour Hamed');
    await expect(toast).not.toContainText('will not be sent');
    await nextMorning(page);
    await expect(toast).toContainText('The message is from Thu 24 Dec and will not be sent.');
    await page.click('#toast [data-again]');
    await expect(toast).toContainText('No message.');
    await pass(page, 5100);
    await expect(toast.locator('b').first()).toHaveText('Leave logged for Nour Hamed');
    await pass(page, 10_000);
    expect(calls.map((call) => call.path)).toEqual([LOG, LOG]);
    expect(calls[1].body).toMatchObject({ from: '2026-12-24', to: '2026-12-24' });
  });

  test('on the same day its message still goes', async ({ page }) => {
    const { calls } = await start(page, {
      answers: { [LOG]: (attempt) => (attempt === 1 ? { state: 'failed', code: 'clickup_down' } : {}) },
    });
    await page.getByRole('button', { name: 'Log leave for Nour Hamed' }).click();
    await page.locator('#lgp [data-type="Sick"]').click();
    await pass(page, 5100);
    await page.click('#toast [data-again]');
    await pass(page, 5100);
    await expect(page.locator('#toast b').first()).toHaveText('Sent to Nour Hamed');
    expect(calls.map((call) => call.path)).toEqual([LOG, LOG, '/api/message']);
  });
});
