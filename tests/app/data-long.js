// What the quality specs share: every screen and state to look at, how to measure them, and long invented data.
// Never modifies fake-api.js.

import { expect } from '@playwright/test';
import { cairoMs, DEFAULT_NOW, installFakeApi } from './fake-api.js';
import { makeTask, withRichBooks, withStaleRecording } from './data-books.js';
import { leaveServer, withLeave, withLoggedLeave, withUnexplained } from './data-leave-writes.js';
import { withStuckBooks, withThreeBehind } from './data-messages.js';
import { rulesServer, WED, withNewlyStuck, withRules, withTrial } from './data-rules.js';
import { settingsRoute } from './data-settings.js';

/** Waits until everything was read, then stops the page's clock: from here on time passes only with `pass`. */
export async function settle(page, ready, { isQuiet = true } = {}) {
  await page.clock.resume();
  await expect(page.locator(ready).first()).toBeVisible();
  if (isQuiet) await page.waitForLoadState('networkidle');
  await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 2000);
}

/** In small steps, so that no request on its way is given up as too slow. */
export async function pass(page, ms) {
  for (let left = ms; left > 0; left -= 10_000) {
    await page.clock.runFor(Math.min(left, 10_000));
    await page.waitForTimeout(100);
  }
}

/** The same page, 20 hours later. A read on its way at the jump is given up as too slow, and is asked again as time goes on. */
export async function nextMorning(page) {
  await page.clock.fastForward('20:00:00');
  await pass(page, 100);
  const cannotReach = page.locator('[title*="can\'t reach the server"]');
  for (let i = 0; i < 12 && (await cannotReach.count()) > 0; i += 1) await pass(page, 5000);
}

// A card or a row with a person in it, because the shapes of loading are cards too.
export async function start(page, options = {}) {
  const { path = '/', ready = '.cd [data-open]', now = DEFAULT_NOW, workspace = withLeave, answers, fail = {}, routes, delay, isQuiet } = options;
  await page.clock.install({ time: now });
  const server = leaveServer(answers);
  const save = settingsRoute();
  const api = await installFakeApi(page, {
    now, workspace, fail, delay, ...server.routes, '/api/settings': save.handler, ...routes,
  });
  await page.goto(path);
  await settle(page, ready, { isQuiet });
  return { ...server, saves: save.saves, store: api.store, fail };
}

// Every screen, panel, window and state

const all = (...changes) => (ws) => changes.forEach((change) => change(ws));
const never = () => new Promise(() => {});
const ALL_READS = ['store', 'members', 'timer', 'entries', 'list', 'tasks', 'changes', 'since'];
const failing = (code) => Object.fromEntries(ALL_READS.map((source) => [source, code]));
const click = (selector) => (page) => page.locator(selector).first().click();
/** The tabs of Today are there only when the window is narrow. */
const tab = (name) => async (page) => {
  const button = page.locator(`.sgm.nar [data-low="${name}"]`);
  if (page.viewportSize().width > 1080) return;
  await button.click();
  await expect(button).toHaveAttribute('aria-pressed', 'true');
};
/** The page says that its data is old after some readings have failed. */
const untilOld = async (page) => {
  const old = page.locator('html[data-stale="1"]');
  for (let i = 0; i < 30 && !(await old.count()); i += 1) await pass(page, 10_000);
  await expect(old).toHaveCount(1);
};
const press = (selector) => async (page) => {
  await page.locator(selector).first().click();
  await pass(page, 5100);
};
const ruleView = (workspace, more = {}) => ({
  now: cairoMs(WED, '11:05'),
  workspace,
  routes: rulesServer({ clock: () => cairoMs(WED, '11:05') }).routes,
  ...more,
});
const PREPARED = { mode: 'prepared' };
const loading = (path, delay = never) => ({ path, ready: '.sk', isQuiet: false, delay });
const withNobody = (ws) => { for (const person of Object.values(ws.store.settings.people)) person.show = false; };

/** name → what `start` takes, and `open`: the steps from there. */
export const VIEWS = {
  today: { workspace: all(withUnexplained, withRichBooks) },
  'today, stuck': { workspace: all(withLeave, withRichBooks), open: tab('stuck') },
  'today, projects': { workspace: all(withLeave, withRichBooks), open: tab('proj') },
  'today, services': { workspace: all(withLeave, withRichBooks, withStaleRecording), open: tab('svc') },
  'today, a day off': { now: cairoMs('2026-12-25', '12:00') },
  'today, nobody chosen': { ready: '.nil', workspace: withNobody },
  'who to ask': {
    workspace: withStuckBooks,
    open: async (page) => { await tab('stuck')(page); await page.click('[data-mk="tsk_msg_two"] button'); },
  },
  person: { path: '/?person=101', ready: '#dlg[open]' },
  'person, a draft': { path: '/?person=102', ready: '#dlg[open]', open: (page) => page.fill('#nt', 'نص جديد') },
  'person, on leave': { path: '/?person=108', ready: '#dlg[open]' },
  'person, leave logged here': { path: '/?person=104', ready: '#dlg[open]', workspace: withLoggedLeave },
  'list, not started': { path: '/?list=not-started', ready: '#tp[open]' },
  'list, behind': { path: '/?list=behind', ready: '#tp[open]' },
  'list, stuck': { path: '/?list=stuck', ready: '#tp[open]', workspace: all(withLeave, withRichBooks) },
  'list, services': { path: '/?list=services', ready: '#tp[open]', workspace: all(withLeave, withRichBooks, withStaleRecording) },
  'unexplained days': { workspace: withUnexplained, open: click('#ux > .lk') },
  'log leave': {
    open: async (page) => { await page.click('[data-lv="102"] button'); await page.click('#lgp .sgm button >> nth=1'); },
  },
  week: { path: '/week', ready: '.wk [data-open]' },
  'last week': { path: '/week?last=1', ready: '.wk [data-open]' },
  'message everyone behind': { path: '/week', ready: '.wk [data-open]', workspace: withThreeBehind, open: click('[data-bulk]') },
  leaves: { path: '/leaves', ready: '#req' },
  decline: { path: '/leaves', ready: '#req', open: click('#req .act .bt >> nth=1') },
  settings: { path: '/settings', ready: '#b-hours' },
  'settings, wrong values': {
    path: '/settings',
    ready: '#b-hours',
    open: async (page) => {
      await page.getByRole('switch', { name: 'Ramadan hours' }).click();
      const field = page.locator('.nm[type=number]').first();
      await field.fill('-4');
      await field.blur();
    },
  },
  'settings, someone not shown': { path: '/settings', ready: '#b-hours', workspace: (ws) => { ws.store.settings.people['104'].show = false; } },
  'settings, not saved': {
    path: '/settings',
    ready: '#b-hours',
    routes: { '/api/settings': { status: 502, body: { error: { code: 'clickup_down' } } } },
    open: async (page) => { await page.getByRole('switch', { name: 'Ramadan hours' }).click(); await page.fill('#r-a', '2027-02-08'); await page.fill('#r-b', '2027-03-09'); await pass(page, 3000); },
  },
  'sign out': { path: '/settings', ready: '#b-hours', open: (page) => page.getByRole('button', { name: 'Sign out' }).click() },
  'ready to send': ruleView(withRules({ behind: PREPARED, stuck: PREPARED }, withNewlyStuck)),
  'what is coming': ruleView(withRules({ seen: PREPARED }), {
    now: cairoMs(WED, '09:40'), routes: rulesServer({ clock: () => cairoMs(WED, '09:40') }).routes, ready: '#coming',
  }),
  'rules in settings': ruleView(withRules({ behind: PREPARED, seen: { mode: 'auto' } }), { path: '/settings', ready: '#b-rules' }),
  'toast, first day': ruleView(withRules({ behind: PREPARED }, withTrial('behind')), { open: click('#ready .bt.go') }),
  'toast, waiting': { open: click('[data-ms="105"] button') },
  'toast, sent': { open: press('[data-ms="105"] button') },
  'toast, failed': { answers: { '/api/message': { state: 'failed', code: 'clickup_down' } }, open: press('[data-ms="105"] button') },
  'toast, not sure': { answers: { '/api/message': { state: 'unknown' } }, open: press('[data-ms="105"] button') },
  'toast, page was closed': {
    open: async (page) => {
      await page.click('[data-ms="105"] button');
      await page.reload();
      await settle(page, '.cd [data-open]');
      await pass(page, 4000);
      await expect(page.locator('#toast li')).toHaveCount(1);
    },
  },
  'today, loading': loading('/'),
  'today, books loading': loading('/', (url) => (url.pathname === '/api/read/tasks' ? never() : undefined)),
  'person, loading': loading('/?person=101', (url) => (url.searchParams.get('key') === 'leave' ? never() : undefined)),
  'week, loading': loading('/week'),
  'leaves, loading': loading('/leaves'),
  'settings, loading': loading('/settings'),
  'one source failed': { ready: '.nb', fail: { services: 'clickup_down' }, open: tab('svc') },
  'hours failed': { ready: '.nb', fail: { today: 'clickup_down', older: 'clickup_down', timers: 'clickup_down' } },
  'today, all failed': { ready: '.nb', fail: failing('clickup_down') },
  'week, all failed': { path: '/week', ready: '.nb', fail: failing('clickup_down') },
  'leaves, all failed': { path: '/leaves', ready: '.nb', fail: failing('clickup_down') },
  'settings, all failed': { path: '/settings', ready: '.nb', fail: failing('clickup_down') },
  'key refused': { ready: '.nb', fail: failing('key_refused') },
  'not set up': { ready: '.nb', fail: failing('not_set_up') },
  offline: { ready: '.nb', fail: failing('offline') },
  'signed out': { ready: '.nb', fail: failing('signed_out') },
  'old data': {
    workspace: all(withLeave, withRichBooks),
    open: async (page, { fail }) => { Object.assign(fail, failing('clickup_down')); await untilOld(page); await tab('stuck')(page); },
  },
  'old data, projects': {
    workspace: all(withLeave, withRichBooks),
    open: async (page, { fail }) => { Object.assign(fail, failing('signed_out')); await untilOld(page); await tab('proj')(page); },
  },
};

export async function openView(page, name) {
  const { open, ...options } = VIEWS[name];
  const started = await start(page, options);
  await open?.(page, started);
  await page.evaluate(() => document.fonts.ready.then(() => null));
}

/** Puts `window.lhLook` in the page: colours as they are seen, with every transparent layer blended. */
export function addLook(page) {
  return page.evaluate(() => {
    const context = Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).getContext('2d', { willReadFrequently: true });
    const known = new Map();
    /** Any CSS colour as [r, g, b, alpha]. */
    const parse = (text) => {
      if (!known.has(text)) {
        context.clearRect(0, 0, 1, 1);
        context.fillStyle = '#000';
        context.fillStyle = text;
        context.fillRect(0, 0, 1, 1);
        const [r, g, b, a] = context.getImageData(0, 0, 1, 1).data;
        known.set(text, [r, g, b, a / 255]);
      }
      return known.get(text);
    };
    const over = ([r, g, b, a], under) => [r, g, b].map((v, i) => v * a + under[i] * (1 - a));
    const light = (color) => {
      const [r, g, b] = color.map((v) => v / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const ratio = (a, b) => (Math.max(light(a), light(b)) + 0.05) / (Math.min(light(a), light(b)) + 0.05);
    const COLOR = /(?:rgba?|hsla?|color|oklab|oklch|lab|lch)\([^()]*\)|#[0-9a-f]{3,8}\b|transparent/gi;

    const same = (list) => [...new Map(list.map((color) => [color.map(Math.round).join(), color])).values()];
    /** What one element paints over each of `under`. A gradient gives every one of its colours. */
    const paint = (style, under) => {
      let out = under.map((color) => over(parse(style.backgroundColor), color));
      for (const gradient of style.backgroundImage.split(/,\s*(?=(?:repeating-)?(?:linear|radial|conic)-gradient)/).reverse()) {
        const stops = gradient.match(COLOR);
        if (stops) out = same(out.flatMap((color) => stops.map((stop) => over(stop === 'transparent' ? [0, 0, 0, 0] : parse(stop), color))));
      }
      return out;
    };
    const gray = (color, amount) => {
      const y = 0.2126 * color[0] + 0.7152 * color[1] + 0.0722 * color[2];
      return color.map((v) => v + (y - v) * amount);
    };

    /** What is under the middle of an element, from the page up to the element itself. */
    const chainOf = (el, box) => {
      const stack = document.elementsFromPoint(box.x + box.width / 2, box.y + box.height / 2);
      const at = stack.indexOf(el);
      if (at >= 0) return stack.slice(at).reverse();
      const chain = [];
      for (let one = el; one; one = one.parentElement) chain.unshift(one);
      return chain;
    };

    /** The colours that can be behind an element, and how `color` looks on them. `isOutside` leaves the element's own out. */
    const see = (el, colors, { isOutside = false, box = el.getBoundingClientRect() } = {}) => {
      const root = [parse(getComputedStyle(document.body).backgroundColor).slice(0, 3)];
      let under = root;
      const groups = [];
      for (const one of chainOf(el, box)) {
        const style = getComputedStyle(one);
        const isAround = one.contains(el);
        const opacity = isAround ? Number(style.opacity) : 1;
        const grayscale = isAround ? Number(/grayscale\(([\d.]+)\)/.exec(style.filter)?.[1] ?? 0) : 0;
        if (opacity < 1 || grayscale) groups.push({ opacity, grayscale, under });
        if (one !== el || !isOutside) under = paint(style, under);
      }
      let pairs = under.flatMap((back) => colors.map((color) => [over(parse(color), back), back]));
      for (const { opacity, grayscale, under: behind } of groups.reverse()) {
        pairs = pairs.flatMap(([a, b]) => behind.map((back) => [a, b].map((color) => over([...gray(color, grayscale), opacity], back))));
      }
      return pairs;
    };
    const hex = (color) => `#${color.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')}`;
    /** The worst case of a pair, with its colours in words. */
    const worst = (pairs) => {
      const [a, b] = pairs.reduce((low, pair) => (ratio(...pair) < ratio(...low) ? pair : low));
      return { ratio: Number(ratio(a, b).toFixed(2)), colors: `${hex(a)} on ${hex(b)}` };
    };
    const isSeen = (el) => {
      const box = el.getBoundingClientRect();
      const style = getComputedStyle(el);
      return el.getClientRects().length > 0 && box.width > 1 && box.height > 1 && style.visibility !== 'hidden' && style.clipPath === 'none';
    };
    const nameOf = (el) => `${el.tagName.toLowerCase()}${el.id ? `#${el.id}` : ''}${[...el.classList].map((name) => `.${name}`).join('')}`;
    const place = (el) => [el.parentElement?.closest('[class],[id]'), el].filter(Boolean).map(nameOf).join(' ');
    /** A custom property of an element as a colour. */
    const variable = (el, name) => {
      const probe = document.createElement('span');
      probe.style.color = `var(${name})`;
      el.append(probe);
      const { color } = getComputedStyle(probe);
      probe.remove();
      return color;
    };
    window.lhLook = { parse, over, ratio, see, worst, isSeen, place, variable, root: () => document.querySelector('dialog[open]:last-of-type') ?? document.body };
  });
}

// Long and odd data

export const TITLE_200 = 'The Lantern Keepers of the Northern Shore and Everything They Wrote Down About the Weather, the Ships, the Birds and One Another in the Long Winters Before the Bridge Was Built, Volumes Two and Twelve';
export const TITLE_MIXED = 'دليل PostScript 3 للخطاط العربي (Vol. 12, 2nd ed.) الطبعة ٤';
export const PHOTO_OK = 'https://photos.example.test/tessa.png';
export const PHOTO_BROKEN = 'https://photos.example.test/gavin.png';

/** 300 stuck books. The first two have the long and the mixed title, and are with Tessa Holt. Tessa has a photo, Gavin Shaw's doesn't load. */
export function withLongBooks(ws) {
  const users = ws.store.config.people;
  for (const key of Object.keys(ws.tasks)) if (key !== 'leave') ws.tasks[key] = [];
  ws.store.actions = [];
  ws.since = {};
  for (let i = 0; i < 300; i += 1) {
    const id = `tsk_long_${i}`;
    const name = [TITLE_200, TITLE_MIXED][i] ?? `Harbor Ledger ${i}`;
    ws.tasks.digitization.push(
      makeTask({ id, name, listId: 'lst_dig', status: 'in progress', assignees: [i < 2 ? '103' : users[i % users.length]], due: '2026-12-20' }),
    );
    ws.since[id] = { current_status: { total_time: { since: String(cairoMs('2026-12-01', '09:00') + i * 60_000) } } };
  }
  const timer = ws.timers['103'];
  timer.task = { id: 'tsk_long_0', name: TITLE_200, status: { status: 'in progress' } };
  for (const { user } of ws.members.team.members) {
    if (user.id === 103) user.profilePicture = PHOTO_OK;
    if (user.id === 104) user.profilePicture = PHOTO_BROKEN;
  }
}
