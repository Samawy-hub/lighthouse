/**
 * Design review captures (v2 Phase 7) — not part of the Phase Gate.
 *
 * Every screen at 375 / 768 / 1440 px in both themes, with fictional mock data:
 * sign-in, dashboard (first view and full page, grid and list), header menu,
 * Needs attention and the at-risk list, member detail, overview details,
 * Leaves & WFH, mobile Feed, and every Settings tab.
 * Output: docs/audit-screens/design/ (git-ignored).
 *
 * Run: npx playwright test tests/audit/design-review.spec.js
 */
import { test } from '@playwright/test';
import path from 'path';
import fs from 'fs';
import {
  setupMockApp,
  switchView,
  clickMember,
  closeModal,
  VIEWPORTS,
} from '../fixtures/test-setup.js';
import { MOCK_SETTINGS, MOCK_LEAVES } from '../fixtures/mock-data.js';

const OUT = path.join(process.cwd(), 'docs', 'audit-screens', 'design');
fs.mkdirSync(OUT, { recursive: true });
const SIZES = { mobile: VIEWPORTS.MOBILE, tablet: VIEWPORTS.TABLET, desktop: VIEWPORTS.DESKTOP };
const THEMES = ['trueBlack', 'noirGlass'];
const DAY = 24 * 60 * 60 * 1000;

function iso(offsetDays) {
  return new Date(Date.now() + offsetDays * DAY).toISOString().slice(0, 10);
}

/** Leaves around today so the Leaves screen has something to show. */
function currentLeaves() {
  const base = MOCK_LEAVES[0];
  return [
    { ...base, id: 101, memberId: 6, clickUpId: '10000006', memberClickUpId: '10000006', memberName: 'Rima', type: 'annual',
      startDate: iso(-1), endDate: iso(2), returnDate: iso(3), requestedDays: 4 },
    { ...base, id: 102, memberId: 5, clickUpId: '10000005', memberClickUpId: '10000005', memberName: 'Ihab Omar', type: 'sick',
      startDate: iso(0), endDate: iso(0), returnDate: iso(1), requestedDays: 1 },
    { ...base, id: 103, memberId: 2, clickUpId: '10000002', memberClickUpId: '10000002', memberName: 'Amira Samir', type: 'annual',
      startDate: iso(7), endDate: iso(9), returnDate: iso(10), requestedDays: 3 },
  ];
}

/** Open tasks: one overdue, one due soon, one stuck, so the attention panel is filled. */
function openTasks() {
  const t = (id, name, assignee, initials, extra) => ({
    id, name, url: `https://app.clickup.com/t/${id}`,
    status: { status: 'in progress', type: 'custom', color: '#c9a800' },
    assignees: [{ id: assignee, username: PEOPLE.find((p) => p[0] === assignee)?.[1] || 'Member', initials }],
    date_updated: String(Date.now() - 2 * 60 * 60 * 1000),
    list: { id: 'l1', name: 'Digitization Queue' },
    ...extra,
  });
  return [
    t('r1', 'Proofread chapter 4', 10000001, 'DI', { due_date: String(Date.now() - 3 * DAY) }),
    t('r2', 'مراجعة الفهرس النهائي للكتاب', 10000002, 'AS', { due_date: String(Date.now() + 1 * DAY) }),
    t('r3', 'Cover layout, second round', 10000004, 'NA', {
      due_date: String(Date.now() + 10 * DAY), date_updated: String(Date.now() - 6 * DAY),
      time_estimate: 2 * 60 * 60 * 1000, time_spent: 3 * 60 * 60 * 1000,
    }),
  ];
}


const PEOPLE = [
  [10000001, 'Dalia Ismail', 'DI', 'working'],
  [10000002, 'Amira Samir', 'AS', 'working'],
  [10000003, 'Noha Mostafa', 'NM', 'break'],
  [10000004, 'Nour Adel', 'NA', 'offline'],
  [10000005, 'Ihab Omar', 'IO', 'quiet'],
  [10000006, 'Rima', 'RI', 'leave'],
  [10000007, 'Sara Mahmoud', 'SA', 'working'],
  [10000008, 'Mai Farid', 'MF', 'offline'],
];
const TASKS = [
  ['t1', 'Proofread chapter 4', 'Digitization Queue'],
  ['t2', 'مراجعة الفهرس النهائي للكتاب', 'Archive Digitization'],
  ['t3', 'Cover layout, second round', 'Covers'],
  ['t4', 'EPUB validation fixes', 'Manuscript Digitization'],
  ['t5', 'تنسيق الحواشي في الفصل السابع', 'Typesetting'],
  ['t6', 'Metadata for the spring catalogue', 'Publishing Services'],
];

function user(p) {
  return { id: p[0], username: p[1], initials: p[2], email: `${p[2].toLowerCase()}@example.com`, color: '#7b68ee', profilePicture: null };
}

function taskRef(i) {
  const t = TASKS[i % TASKS.length];
  return { id: t[0], name: t[1], status: { status: 'in progress', type: 'custom', color: '#c9a800' } };
}

/** A believable working day so far: blocks of work from 9:00 Cairo, some still running. */
function dayEntries() {
  const start = new Date(); start.setHours(9, 0, 0, 0);
  const dayEnd = new Date(); dayEnd.setHours(15, 30, 0, 0);
  const now = Math.min(Date.now(), dayEnd.getTime());
  const out = [];
  PEOPLE.forEach((p, idx) => {
    if (p[3] === 'leave' || p[3] === 'quiet') return;
    let t = start.getTime() + idx * 7 * 60 * 1000;
    const stopAt = p[3] === 'offline' ? Math.min(now, t + (3 + idx % 3) * 60 * 60 * 1000)
      : p[3] === 'break' ? now - 20 * 60 * 1000 : now - 30 * 60 * 1000;
    let k = 0;
    while (t < stopAt) {
      const len = Math.min((50 + ((idx * 13 + k * 17) % 60)) * 60 * 1000, stopAt - t);
      if (len < 5 * 60 * 1000) break;
      const ti = TASKS[(idx + k) % TASKS.length];
      out.push({
        id: `e${idx}-${k}`, user: user(p), task: taskRef(idx + k), billable: false,
        start: String(t), end: String(t + len), duration: String(len),
        task_location: { list_id: `l${(idx + k) % TASKS.length}`, list_name: ti[2] },
        task_url: `https://app.clickup.com/t/${ti[0]}`,
      });
      t += len + 10 * 60 * 1000;
      k += 1;
    }
  });
  return out;
}

function runningTimer(id) {
  const idx = PEOPLE.findIndex((p) => String(p[0]) === String(id));
  const p = PEOPLE[idx];
  if (!p || p[3] !== 'working') return null;
  const startedAt = Date.now() - 40 * 60 * 1000 + idx * 60 * 1000;
  const ti = TASKS[(idx + 3) % TASKS.length];
  return {
    id: `run-${idx}`, user: user(p), task: taskRef(idx + 3), start: String(startedAt), duration: String(-startedAt),
    task_location: { list_id: `l${(idx + 3) % TASKS.length}`, list_name: ti[2] }, task_url: `https://app.clickup.com/t/${ti[0]}`,
  };
}

async function routeRealisticDay(page) {
  const entries = dayEntries();
  await page.route((url) => url.href.includes('clickup.com') && url.href.includes('/time_entries'), (route) => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith('/time_entries/current')) {
      return route.fulfill({ status: 200, contentType: 'application/json',
        body: JSON.stringify({ data: runningTimer(url.searchParams.get('assignee')) }) });
    }
    // Like ClickUp: only the people asked for
    const asked = (url.searchParams.get('assignee') || '').split(',').filter(Boolean);
    const data = asked.length ? entries.filter((e) => asked.includes(String(e.user.id))) : entries;
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data }) });
  });
}

async function settle(page, ms = 500) {
  await page.waitForTimeout(ms);
}

async function openSettings(page) {
  // Desktop: header avatar menu; mobile: avatar in the bottom bar. Both open a menu with "Settings".
  await page.locator('button', { hasText: /ihab/i }).first().click();
  await settle(page, 300);
  await page.getByRole('button', { name: /Settings$/ }).last().click();
  await settle(page, 500);
}

for (const theme of THEMES) {
  for (const [sizeName, viewport] of Object.entries(SIZES)) {
    test(`design ${theme} ${sizeName}`, async ({ page, browser }) => {
      test.setTimeout(180_000);
      const settings = structuredClone(MOCK_SETTINGS.DEFAULT);
      settings.display = { ...(settings.display || {}), theme };
      const prefix = `${sizeName}-${theme}`;
      const shot = async (name, opts = {}) => {
        try {
          await page.screenshot({ path: path.join(OUT, `${prefix}-${name}.png`), fullPage: !!opts.full });
        } catch (e) {
          console.log(`skip ${prefix}-${name}: ${e.message.split('\n')[0]}`);
        }
      };
      const step = async (name, fn) => {
        try { await fn(); } catch (e) { console.log(`step ${prefix}-${name} failed: ${e.message.split('\n')[0]}`); }
      };

      // Sign-in screen in a clean context (no stored session)
      await step('login', async () => {
        const ctx = await browser.newContext({ viewport, timezoneId: 'Africa/Cairo' });
        const p = await ctx.newPage();
        await p.addInitScript((s) => localStorage.setItem('lighthouse_settings', JSON.stringify(s)), settings);
        await p.goto('/');
        await p.waitForTimeout(1500);
        await p.screenshot({ path: path.join(OUT, `${prefix}-00-login.png`), fullPage: true });
        await ctx.close();
      });

      await page.setViewportSize(viewport);
      page.setDefaultTimeout(6000);
      await setupMockApp(page, { settings, leaves: currentLeaves() });
      // Registered after the shared mock so they win; reload so the first sync uses them
      await page.route((url) => url.href.includes('clickup.com') && url.href.includes('include_closed=false'), (route) =>
        route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ tasks: openTasks(), last_page: true }) }));
      await routeRealisticDay(page);
      await page.reload();
      await page.locator('[data-testid^="overview-card"]').first().waitFor({ timeout: 25000 });
      await page.locator('[data-testid="attention-panel"]').getByText('Proofread chapter 4').first().waitFor({ timeout: 20000 }).catch(() => {});
      await settle(page, 1500);

      await shot('01-dashboard-first-view');
      await shot('02-dashboard-full', { full: true });

      await step('header-menu', async () => {
        const avatar = page.locator('button', { hasText: /ihab/i }).first();
        await avatar.click();
        await settle(page, 400);
        await shot('03-header-menu');
        await page.keyboard.press('Escape');
        await page.mouse.click(5, viewport.height - 5);
        await settle(page, 300);
      });

      await step('at-risk', async () => {
        const all = page.locator('[data-testid="attention-show-all"]');
        if (await all.isVisible({ timeout: 1500 }).catch(() => false)) {
          await all.click();
        } else {
          await page.locator('[data-testid="member-risk-badge"]').first().click();
        }
        await page.locator('[data-testid="at-risk-modal"]').waitFor({ timeout: 5000 });
        await settle(page);
        await shot('04-at-risk-list');
        await page.keyboard.press('Escape');
        await settle(page, 300);
      });

      await step('member', async () => {
        await clickMember(page, 'Dalia Ismail');
        await settle(page, 800);
        await shot('05-member-detail');
        await shot('05b-member-detail-full', { full: true });
        await closeModal(page);
      });

      await step('overview-detail', async () => {
        const card = page.locator('[data-testid^="overview-card"]').first();
        await card.click();
        await settle(page, 600);
        await shot('06-overview-detail');
        await page.keyboard.press('Escape');
        await settle(page, 300);
      });

      await step('list', async () => {
        await switchView(page, 'list');
        await settle(page, 600);
        await shot('07-dashboard-list');
        await shot('07b-dashboard-list-full', { full: true });
        await switchView(page, 'grid');
      });

      await step('leaves', async () => {
        const tab = page.getByRole('button', { name: /leave/i }).first();
        await tab.click();
        await settle(page, 800);
        await shot('08-leaves');
        await shot('08b-leaves-full', { full: true });
      });

      if (sizeName === 'mobile') {
        await step('feed', async () => {
          await page.getByRole('button', { name: /^feed$/i }).first().click();
          await settle(page, 800);
          await shot('09-feed');
        });
      }

      await step('back-to-dashboard', async () => {
        await page.getByRole('button', { name: /dashboard/i }).first().click();
        await settle(page, 600);
      });

      const tabs = [['ClickUp', '🔗'], ['Team', '👥'], ['Score', '📊'], ['Thresholds', '⏱️'], ['At-risk', '⚠️'],
        ['Sync', '🔄'], ['Calendar', '📅'], ['Display', '🎨'], ['Audit', '🔐']];
      await step('settings', async () => {
        await openSettings(page);
        for (const [i, [label, icon]] of tabs.entries()) {
          let btn = page.getByRole('button', { name: new RegExp(`^\\S*\\s*${label}$`) }).first();
          if (!(await btn.isVisible({ timeout: 500 }).catch(() => false))) {
            btn = page.getByRole('button', { name: icon, exact: true }).last();
          }
          if (!(await btn.isVisible({ timeout: 500 }).catch(() => false))) continue;
          await btn.click();
          await settle(page, 400);
          await shot(`10-settings-${String(i).padStart(2, '0')}-${label.toLowerCase()}`);
        }
        await closeModal(page);
      });
    });
  }
}
