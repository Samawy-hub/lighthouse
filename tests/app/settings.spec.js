import { test, expect } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { installFakeApi, DEFAULT_NOW } from './fake-api.js';
import { LEFT, NEWCOMER, settingsRoute, withArabicNames, withLastRun, withNewcomer } from './data-settings.js';

const SHOTS_DIR = join(process.cwd(), 'test-results', 'shots');

const WIDE = { width: 1440, height: 900 };
const TABLET = { width: 820, height: 1180 };
const PHONE = { width: 390, height: 844 };
const SIZES = [['1440', WIDE], ['820', TABLET], ['390', PHONE]];

async function openSettings(page, { size = WIDE, ...overrides } = {}) {
  await page.setViewportSize(size);
  await page.clock.install({ time: DEFAULT_NOW });
  const route = settingsRoute();
  const api = await installFakeApi(page, { '/api/settings': route.handler, ...overrides });
  await page.goto('/settings');
  return { ...api, ...route };
}

const plain = async (locator) => (await locator.innerText()).replace(/\s+/g, ' ').trim();
const box = (page, title) => page.locator('.pn', { has: page.getByRole('heading', { name: title, exact: true }) });
const person = (page, name) => page.locator('.pp-row', { hasText: name });
async function addPerson(page, name) {
  await page.getByRole('button', { name: 'Add person' }).click();
  await page.getByRole('button', { name: `Add ${name} to team` }).click();
}
async function removePerson(page, name) {
  await person(page, name).click();
  await page.getByRole('button', { name: 'Remove from team' }).click();
}
const note = (page) => page.locator('#sv');
const again = (page) => page.getByRole('button', { name: /^Try (again|now)$/ });

async function type(page, selector, value) {
  await page.fill(selector, value);
  await page.press(selector, 'Tab');
}

test.describe('Settings', () => {
  test('the boxes of the page, in order', async ({ page }) => {
    await openSettings(page);
    await expect(page.locator('#app .bar h2')).toHaveText('Settings');
    await expect(note(page)).toHaveText('Changes save on their own');
    await expect(page.locator('#app .ph2 h2')).toHaveText([
      'Working hours', 'When a book is stuck', 'Messages', 'Rules', 'People', 'Live status', 'Leave and holidays', 'ClickUp', 'Account',
    ]);
  });

  test('first load shows shapes, never numbers', async ({ page }) => {
    let release;
    const gate = new Promise((resolve) => { release = resolve; });
    await openSettings(page, { delay: () => gate });
    await expect(page.locator('#app [aria-busy="true"] .sk').first()).toBeVisible();
    expect(await page.locator('#app').innerText()).not.toMatch(/\d/);
    release();
    await expect(page.locator('#n-goal')).toHaveValue('30');
    await expect(page.locator('#app [aria-busy="true"]')).toHaveCount(0);
  });

  test('settings that did not load say so, and the note at the top reads them again', async ({ page }) => {
    const fail = { store: 'clickup_down' };
    await openSettings(page, { fail });
    await expect(page.locator('.hero.dn h2')).toHaveText("Settings didn't load");
    await expect(page.locator('.hero.dn')).not.toContainText(/answer|internet/);
    await expect(again(page)).toHaveCount(1);
    delete fail.store;
    await again(page).click();
    await expect(page.locator('#n-goal')).toBeVisible();
  });

  test('the weekly target saves, says what it is a day, and Today uses it at once', async ({ page }) => {
    const { saves } = await openSettings(page);
    await expect(page.locator('#gd')).toHaveText('6h a day, 5 days');
    await type(page, '#n-goal', '35');
    await expect(page.locator('#gd')).toHaveText('7h a day, 5 days');
    await expect(note(page)).toHaveText('Saved');
    expect(saves).toHaveLength(1);
    expect(saves[0].version).toBe(1);
    expect(saves[0].settings.hours.weekly).toBe(35);
    await page.click('header .tabs a[href="/"]');
    await expect(page.locator('.cd').first()).toContainText('of 7h today');
    await page.reload();
    await page.click('#gear');
    await expect(page.locator('#n-goal')).toHaveValue('35');
  });

  test('working day: 24-hour clock, and the start is always before the end', async ({ page }) => {
    const { saves } = await openSettings(page);
    await expect(page.locator('#t-from')).toBeVisible();
    await expect(page.locator('input[type=time]')).toHaveCount(0);
    const from = await page.locator('#t-from option').allTextContents();
    const to = await page.locator('#t-to option').allTextContents();
    expect(to).toContain('18:00');
    expect(to).toContain('24:00');
    expect([...from, ...to].join()).not.toMatch(/[ap]m\b/i);
    expect(from.at(-1)).toBe('17:30');
    expect(to[0]).toBe('8:30');
    await page.selectOption('#t-to', '1020');
    await expect(page.locator('#t-to')).toHaveValue('1020');
    await expect(note(page)).toHaveText('Saved');
    expect(saves[0].settings.hours.to).toBe(1020);
  });

  test('working days: each is a switch, and the last one cannot go', async ({ page }) => {
    const { saves } = await openSettings(page);
    const day = (name) => page.locator('.wd').getByRole('button', { name, exact: true });
    await day('Fri').click();
    await expect(day('Fri')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('#gd')).toHaveText('5h a day, 6 days');
    for (const name of ['Sun', 'Mon', 'Tue', 'Wed', 'Thu']) await day(name).click();
    await expect(page.locator('#gd')).toHaveText('30h a day, 1 day');
    await expect(note(page)).toHaveText('Saved');
    const count = saves.length;
    await day('Fri').click();
    await expect(day('Fri')).toHaveAttribute('aria-pressed', 'true');
    await expect(box(page, 'Working hours').locator('.bad')).toBeVisible();
    expect(saves).toHaveLength(count);
    expect(saves.at(-1).settings.hours.workDays).toEqual([5]);
  });

  test('Ramadan is off by default, and saves only when both days are chosen', async ({ page }) => {
    const { saves } = await openSettings(page);
    const ramadan = page.getByRole('switch', { name: 'Ramadan hours' });
    await expect(ramadan).toHaveAttribute('aria-checked', 'false');
    await expect(box(page, 'Working hours')).toContainText('Off, the normal target is used');
    await ramadan.click();
    await expect(ramadan).toHaveAttribute('aria-checked', 'true');
    await expect(ramadan).toBeFocused();
    await expect(box(page, 'Working hours')).toContainText('Choose both days');
    await page.fill('#r-a', '2027-03-09');
    await page.fill('#r-b', '2027-02-09');
    await page.press('#r-b', 'Tab');
    await expect(box(page, 'Working hours').locator('.bad')).toBeVisible();
    await expect(page.locator('#r-b')).toHaveValue('2027-02-09');
    expect(saves).toHaveLength(0);
    await page.fill('#r-a', '2027-02-08');
    await expect(note(page)).toHaveText('Saved');
    await expect(page.locator('#r-a')).toBeFocused(); // still typing in it
    expect(saves[0].settings.ramadan).toEqual({ on: true, from: '2027-02-08', to: '2027-02-09', weekly: 25 });
    await expect(box(page, 'Working hours')).toContainText('A smaller target, Mon 8 Feb to Tue 9 Feb 2027');
    await type(page, '#n-ram', '20');
    await expect.poll(() => saves.at(-1).settings.ramadan.weekly).toBe(20);
    await ramadan.click();
    await expect.poll(() => saves.at(-1).settings.ramadan.on).toBe(false);
  });

  test('limits: ten for services, each list by its own name, none for Files Exceptions', async ({ page }) => {
    const { saves } = await openSettings(page);
    const limits = box(page, 'When a book is stuck');
    await expect(limits.locator('.fr.col > b')).toHaveText(['Digitization Queue', 'Audiobooks Queue', 'Services']);
    await expect(limits.locator('.ac')).toHaveText([
      'Working on it', 'Ready for Review', 'Ready for Client', 'Client Feedback Received', 'Awaiting Client',
      'Revisions Required', 'Applying Revisions', 'Applying Client Feedback', 'Approved', 'Ready To Package',
    ]);
    await expect(limits.locator('.st')).toHaveCount(6);
    await expect(limits).not.toContainText('Exceptions');
    const words = await limits.locator('.lim label').evaluateAll((labels) =>
      labels.every((l) => (l.querySelector('input').value === '1') === (l.querySelector('[data-u]').innerText === 'day')));
    expect(words).toBe(true);

    const awaiting = limits.getByLabel('Services, Awaiting Client, days');
    await expect(awaiting).toHaveValue('7');
    await expect(awaiting).toHaveAttribute('min', '1');
    await expect(awaiting).toHaveAttribute('max', '365');
    await awaiting.fill('1');
    await awaiting.press('Tab');
    await expect(limits.locator('.lim label', { hasText: 'Awaiting Client' }).locator('[data-u]')).toHaveText('day');
    await expect(note(page)).toHaveText('Saved');
    expect(saves[0].settings.limits.services['Awaiting Client']).toBe(1);
  });

  test('a wrong value keeps what was typed, says why, and is not sent', async ({ page }) => {
    const { saves } = await openSettings(page);
    const help = page.getByLabel('Digitization Queue, help, days');
    for (const wrong of ['0', '366', '1.5', '']) {
      await help.fill(wrong);
      await help.press('Tab');
      await expect(help).toHaveValue(wrong);
      await expect(help).toHaveAttribute('aria-invalid', 'true');
      await expect(box(page, 'When a book is stuck').locator('.bad')).toContainText('between 1 and 365');
    }
    expect(saves).toHaveLength(0);
    // Another change goes out without it.
    await type(page, '#n-keep', '5');
    await expect(note(page)).toHaveText('Saved');
    expect(saves).toHaveLength(1);
    expect(saves[0].settings.limits.digitization.help).toBe(1);
    await expect(help).toHaveValue('');
    await help.fill('2');
    await help.press('Tab');
    await expect(help).not.toHaveAttribute('aria-invalid', 'true');
    await expect.poll(() => saves.at(-1).settings.limits.digitization.help).toBe(2);
  });

  test('messages: two forms each, right to left, filled in, and one box for the reminder', async ({ page }) => {
    await openSettings(page);
    const messages = box(page, 'Messages');
    await expect(messages.locator('textarea')).toHaveCount(19);
    const keys = ['seenA', 'seenB', 'unexplained', 'behind', 'stuck', 'check', 'sickLogged', 'leaveLogged', 'declined'];
    for (const key of keys) {
      for (const form of ['f', 'm']) {
        await expect(page.locator(`#m-${key}-${form}`)).toHaveAttribute('dir', 'rtl');
        const preview = page.locator(`#v-${key}-${form}`);
        await expect(preview).toHaveAttribute('dir', 'rtl');
        await expect(preview).toContainText(form === 'f' ? 'نور' : 'عمر');
        await expect(preview).not.toContainText(/[{}…]/);
      }
    }
    await expect(page.locator('#v-behind-f')).toHaveText('مساء الفل يا نور\nناقصك ٤ ساعات في الأسبوع ده لحد دلوقتي\nلو فيه حاجة معطلاكي قوليلي نحلها سوا');
    await expect(page.locator('#v-stuck-m')).toContainText('أخبار "قهوة الصباح" إيه؟ بقاله ٤ أيام في in progress');
    await expect(page.locator('#m-reminder-m')).toBeVisible();
    await expect(page.locator('#m-reminder-f')).toHaveCount(0);
    await expect(page.locator('#v-reminder-m')).toContainText('عندك ٣ طلبات إجازة مستنية رد');
  });

  test('a text of your own: live preview as plain text, saved for that form only, and a way back', async ({ page }) => {
    const { saves } = await openSettings(page);
    const text = page.locator('#m-behind-m');
    const back = page.getByRole('button', { name: 'Bring back the original text, When someone is behind, masculine' });
    const original = await text.inputValue();
    await expect(back).toHaveCount(0);
    await text.fill('أهلا {name} <b>، {hours}');
    await expect(page.locator('#v-behind-m')).toHaveText('أهلا عمر <b>، ٤ ساعات');
    await expect(page.locator('#v-behind-m b')).toHaveCount(0);
    expect(saves).toHaveLength(0);
    await text.press('Tab');
    await expect(note(page)).toHaveText('Saved');
    expect(saves[0].settings.texts).toEqual({ behind: { m: 'أهلا {name} <b>، {hours}' } });
    await page.reload();
    await expect(text).toHaveValue('أهلا {name} <b>، {hours}');
    await back.click();
    await expect(text).toHaveValue(original);
    await expect(text).toBeFocused();
    await expect(back).toHaveCount(0);
    await expect.poll(() => saves.at(-1).settings.texts).toEqual({});
  });

  test('an empty text goes back to the original, and the reminder is saved as one text', async ({ page }) => {
    const { saves } = await openSettings(page);
    const original = await page.locator('#m-check-f').inputValue();
    await type(page, '#m-check-f', '   ');
    await expect(page.locator('#m-check-f')).toHaveValue(original);
    expect(saves).toHaveLength(0);
    await type(page, '#m-reminder-m', 'عندك {requests}');
    await expect(note(page)).toHaveText('Saved');
    expect(saves[0].settings.texts).toEqual({ reminder: { m: 'عندك {requests}' } });
  });

  test('a word with no value for that message is named, and does not block the save', async ({ page }) => {
    const { saves } = await openSettings(page);
    const part = page.locator('.txf', { has: page.locator('#m-check-f') });
    await expect(part.locator('.warn')).toHaveCount(0);
    await page.fill('#m-check-f', 'أهلا {name}، {hours} و{step}');
    await expect(part.locator('.warn')).toHaveText('No value here for {hours} and {step}');
    await page.press('#m-check-f', 'Tab');
    await expect(note(page)).toHaveText('Saved');
    expect(saves).toHaveLength(1);
  });

  test('a text over 2,000 characters stays, says why, and is not sent', async ({ page }) => {
    const { saves } = await openSettings(page);
    await type(page, '#m-check-f', 'ا'.repeat(2001));
    await expect(page.locator('.txf', { has: page.locator('#m-check-f') }).locator('.bad')).toContainText('2000');
    expect((await page.locator('#m-check-f').inputValue()).length).toBe(2001);
    expect(saves).toHaveLength(0);
  });

  test('people: a new member is not in the team until added, and whoever left is nowhere', async ({ page }) => {
    const { saves } = await openSettings(page, { workspace: withNewcomer });
    await expect(page.locator('.pp-row')).toHaveCount(8);
    await expect(person(page, NEWCOMER.name)).toHaveCount(0);
    await expect(box(page, 'People').locator('.ph2')).toContainText('8 in team');
    await addPerson(page, NEWCOMER.name);
    await expect(person(page, NEWCOMER.name)).toHaveCount(1);
    await expect(note(page)).toHaveText('Saved');
    expect(saves[0].settings.people[NEWCOMER.id]).toEqual({ show: true, nameAr: '', form: '', annual: 30, sick: 10, home: 2 });
    expect(saves[0].settings.people[LEFT].show).toBe(true);
    await page.click('header .tabs a[href="/"]');
    await expect(page.locator('.cd', { hasText: 'Zain' })).toHaveCount(1);
  });

  test('someone just switched on is not known until their hours are read, never 0h, not started or behind', async ({ page }) => {
    const fail = {};
    await openSettings(page, { workspace: withNewcomer, fail });
    const cards = page.locator('.cd');
    const card = page.locator('.cd', { hasText: NEWCOMER.name });
    const unknownCards = page.locator('.cd', { hasText: 'Not known' });
    await page.click('header .tabs a[href="/"]');
    await expect(cards).toHaveCount(8);
    await expect(unknownCards).toHaveCount(0); // everyone's hours were read
    await page.click('#gear');
    fail.older = 'clickup_down';
    await addPerson(page, NEWCOMER.name);
    await expect(note(page)).toHaveText('Saved');
    await expect(page.locator('.nb')).toContainText("Earlier hours didn't load");

    await page.click('header .tabs a[href="/"]');
    await expect(cards).toHaveCount(9);
    await expect(card).toContainText('Not known');
    await expect(card).not.toContainText(/\b0h|Not started|No start yet|behind|On track/);
    await expect(unknownCards).toHaveCount(1);
    await expect(page.locator('.hero')).toContainText('? of ? team hours today');

    await page.click('header .tabs a[href="/week"]');
    const row = page.locator('.wk', { hasText: NEWCOMER.name });
    const unknownRows = page.locator('.wk', { has: page.locator('.tot b', { hasText: '?' }) });
    await expect(row.locator('.tot')).toHaveText('? of ?');
    await expect(row).not.toContainText(/0h|behind|On track/);
    await expect(unknownRows).toHaveCount(1);
    await page.click('button[data-lw="1"]');
    await expect(row.locator('.tot')).toHaveText('? of ?');
    await expect(unknownRows).toHaveCount(1);

    delete fail.older;
    await again(page).click();
    await expect(row.locator('.tot')).toHaveText('0h of 30h');
    await page.click('header .tabs a[href="/"]');
    await expect(card).toContainText('Not started');
    await expect(card).toContainText('behind');
  });

  test('someone switched on from another device is asked for at once, and not known until then', async ({ page }) => {
    let release;
    let gate = null;
    const { workspace } = await openSettings(page, {
      workspace: withNewcomer,
      delay: (url) => (url.pathname === '/api/read/entries' ? gate : null),
    });
    await page.click('header .tabs a[href="/"]');
    await expect(page.locator('.cd')).toHaveCount(8);
    // The grey shapes are eight cards too: only when the hours of today and of the week are there can the next reading be held.
    await expect(page.locator('.hero')).toContainText(/\dh.* team hours today/);
    await expect(page.locator('.hero .k button[data-go="week"] b')).toHaveText(/^\d+$/);
    await expect(page.locator('.cd', { hasText: 'Not known' })).toHaveCount(0);

    gate = new Promise((resolve) => { release = resolve; });
    workspace.store.settings.people[NEWCOMER.id] = { show: true, nameAr: '', form: '', annual: 30, sick: 10, home: 2 };
    workspace.store.version += 1;
    await page.clock.fastForward(60_000);
    const card = page.locator('.cd', { hasText: NEWCOMER.name });
    await expect(card).toContainText('Not known');
    await expect(card).not.toContainText(/\b0h|Not started|behind/);
    await expect(page.locator('.cd', { hasText: 'Not known' })).toHaveCount(1);
    release();
    await expect(card).toContainText('Not started');
  });

  test('people: numbers, the Arabic name and the form are saved', async ({ page }) => {
    const { saves } = await openSettings(page);
    await person(page, 'Tessa Holt').click();
    const row = page.getByRole('region', { name: 'Tessa Holt settings' });
    for (const [label, value] of [['Annual', '21'], ['Sick', '7'], ['Home', '3']]) {
      await row.getByLabel(label).fill(value);
      await row.getByLabel(label).press('Tab');
    }
    await row.getByLabel('Arabic name').fill(' تيسا ');
    await row.getByLabel('Arabic name').press('Tab');
    await row.getByRole('button', { name: 'Feminine' }).click();
    await expect.poll(() => saves.at(-1).settings.people['103']).toEqual({ show: true, nameAr: 'تيسا', form: 'f', annual: 21, sick: 7, home: 3 });
    await expect(row.getByLabel('Arabic name')).toHaveAttribute('dir', 'rtl');
    await row.getByLabel('Home').fill('32');
    await row.getByLabel('Home').press('Tab');
    await expect(row.locator('.bad')).toContainText('between 0 and 31');
    await row.getByLabel('Sick').fill('8');
    await row.getByLabel('Sick').press('Tab');
    await expect.poll(() => saves.at(-1).settings.people['103'].sick).toBe(8);
    await expect(row.locator('.bad')).toContainText('between 0 and 31');
  });

  test('people without an Arabic name or a form are listed for the rules, if they are shown', async ({ page }) => {
    await openSettings(page, { workspace: withArabicNames });
    const list = page.locator('#norules');
    await expect(list).toContainText('Messages are off for Tessa Holt until setup is finished.');
    await removePerson(page, 'Tessa Holt');
    await expect(list).toHaveCount(0);
  });

  test('people removed from the team leave the other screens, and the last one cannot go', async ({ page }) => {
    const { saves } = await openSettings(page);
    await removePerson(page, 'Tessa Holt');
    await expect(note(page)).toHaveText('Saved');
    await page.click('header .tabs a[href="/"]');
    await expect(page.locator('.cd')).toHaveCount(7);
    await expect(page.locator('#app')).not.toContainText('Tessa');
    await page.click('#gear');
    const rows = page.locator('.pp-row');
    for (let left = 7; left > 1; left -= 1) {
      await expect(rows).toHaveCount(left);
      await rows.first().click();
      await page.getByRole('button', { name: 'Remove from team' }).click();
    }
    await expect(rows).toHaveCount(1);
    await rows.first().click();
    await expect(page.getByRole('button', { name: 'Remove from team' })).toBeDisabled();
    await expect(note(page)).toHaveText('Saved');
    expect(Object.values(saves.at(-1).settings.people).filter((p) => p.show)).toHaveLength(1);
  });

  test('people that did not load are not known, never 0', async ({ page }) => {
    await openSettings(page, { fail: { members: 'clickup_down' } });
    const people = box(page, 'People');
    await expect(people).not.toContainText('in team');
    await expect(people).toContainText("People didn't load");
    await expect(people).not.toContainText('under ClickUp');
    await expect(people.locator('.pp-row')).toHaveCount(0);
    await expect(again(page)).toHaveCount(2); // the note at the top, and the box itself
  });

  test('live status saves, and Finished must come after On break', async ({ page }) => {
    const { saves } = await openSettings(page);
    await type(page, '#n-brk', '10');
    await expect(note(page)).toHaveText('Saved');
    expect(saves[0].settings.live).toEqual({ breakAfter: 10, finishedAfter: 60 });
    await type(page, '#n-fin', '10');
    await expect(page.locator('#n-fin')).toHaveAttribute('aria-invalid', 'true');
    expect(saves).toHaveLength(1);
  });

  test('On break takes 0, keeps it after a reload, and refuses less', async ({ page }) => {
    const { saves } = await openSettings(page);
    const field = page.locator('#n-brk');
    await expect(box(page, 'Live status')).toContainText('Minutes after the timer stops. 0 = at once');
    await type(page, '#n-brk', '-1');
    await expect(box(page, 'Live status').getByRole('alert')).toHaveText('Must be a whole number between 0 and 1439');
    expect(saves).toHaveLength(0);

    await field.click();
    await field.press('ControlOrMeta+a');
    await field.pressSequentially('0');
    await field.press('Tab');
    await expect(note(page)).toHaveText('Saved');
    await expect(field).not.toHaveAttribute('aria-invalid', 'true');
    expect(saves).toHaveLength(1);
    expect(saves[0].settings.live).toEqual({ breakAfter: 0, finishedAfter: 60 });
    await page.reload();
    await expect(field).toHaveValue('0');
  });

  test('holidays are added, listed by day as plain text, and removed', async ({ page }) => {
    const { saves } = await openSettings(page);
    const leave = box(page, 'Leave and holidays');
    for (const [day, name] of [['2027-01-07', 'Winter day'], ['2026-12-28', 'Team <i>day']]) {
      await page.fill('#h-d', day);
      await page.fill('#h-n', name);
      await page.click('#hf button');
      await expect(leave).toContainText(name);
      await expect(page.locator('#h-d')).toHaveValue('');
      await expect(page.locator('#h-d')).toBeFocused();
    }
    const text = await plain(leave);
    expect(text.indexOf('Team <i>day Mon 28 Dec 2026')).toBeGreaterThan(-1);
    expect(text.indexOf('Team <i>day')).toBeLessThan(text.indexOf('Winter day Thu 7 Jan 2027'));
    await expect.poll(() => saves.at(-1).settings.holidays).toEqual([
      { day: '2026-12-28', name: 'Team <i>day' }, { day: '2027-01-07', name: 'Winter day' },
    ]);
    await page.click('header .tabs a[href="/leaves"]');
    await expect(page.locator('.nx')).toContainText('Team <i>day, Mon 28 Dec');
    await page.click('#gear');
    await page.getByRole('button', { name: 'Remove Team <i>day' }).click();
    await expect(leave).not.toContainText('Team <i>day');
    await expect.poll(() => saves.at(-1).settings.holidays).toHaveLength(1);
  });

  test("leave: the word follows the number, ClickUp's four types, and only ClickUp's form link", async ({ page }) => {
    const { saves } = await openSettings(page);
    const leave = box(page, 'Leave and holidays');
    await type(page, '#n-keep', '1');
    await expect(leave.locator('.fr', { has: page.locator('#n-keep') }).locator('[data-u]')).toHaveText('day');
    await expect(leave).toContainText('Sick, Without Cause, Family Affairs, Other');
    await expect(leave).not.toContainText(/Bonus/);
    await type(page, '#n-form', 'https://example.com/form');
    await expect(leave.locator('.bad')).toContainText('https://forms.clickup.com/');
    await expect(page.locator('#n-form')).toHaveValue('https://example.com/form');
    await type(page, '#n-form', 'https://forms.clickup.com/invented');
    await expect.poll(() => saves.at(-1).settings.leave.formUrl).toBe('https://forms.clickup.com/invented');
    await expect(page.locator('#v-seenA-f')).toContainText('https://forms.clickup.com/invented');
  });

  test('ClickUp: lists switch off, long lists once a day, three things, connected', async ({ page }) => {
    const { saves } = await openSettings(page);
    const clickup = page.locator('#b-cu');
    await expect(page.locator('#cus')).toHaveText('Connected, read at 13:30');
    await expect(clickup.getByRole('switch')).toHaveCount(7);
    await expect(clickup).toContainText('once a day');
    await expect(clickup).toContainText('only three things');
    await expect(clickup).not.toContainText('once an hour');
    const read = clickup.getByRole('switch', { name: 'Read Files Exceptions' });
    await expect(read).toHaveAttribute('aria-checked', 'true');
    await read.click();
    await expect(read).toHaveAttribute('aria-checked', 'false');
    await expect(note(page)).toHaveText('Saved');
    expect(saves[0].settings.hiddenLists).toEqual(['exceptions']);
    await read.click();
    await expect.poll(() => saves.at(-1).settings.hiddenLists).toEqual([]);
  });

  for (const [minutes, text, isBad] of [[20, '13:10', false], [180, '10:30', false], [181, '10:29', true], [1500, 'Wed 23 Dec, 12:30', true]]) {
    test(`the last good recording run, ${minutes} minutes ago`, async ({ page }) => {
      await openSettings(page, { workspace: withLastRun(minutes) });
      await expect(page.locator('#lastrun')).toHaveText(text);
      if (isBad) await expect(page.locator('#lastrun')).toHaveClass(/\bbad\b/);
      else await expect(page.locator('#lastrun')).not.toHaveClass(/\bbad\b/);
    });
  }

  test('no good recording run yet is said in red', async ({ page }) => {
    await openSettings(page, { workspace: (ws) => { ws.store.jobs = []; } });
    await expect(page.locator('#lastrun')).toHaveText('No good run yet');
    await expect(page.locator('#lastrun')).toHaveClass(/\bbad\b/);
  });

  test('a refused key gives the steps, with the name of the secret', async ({ page }) => {
    await openSettings(page, { fail: Object.fromEntries(['members', 'timers', 'entries', 'tasks', 'list'].map((s) => [s, 'key_refused'])) });
    const clickup = page.locator('#b-cu');
    await expect(page.locator('#cus')).toContainText('Key refused');
    await expect(clickup.locator('ol')).toContainText('CLICKUP_API_KEY');
    await expect(clickup.locator('ol')).toContainText(
      'from the project\'s server folder, run npx wrangler@4 secret put CLICKUP_API_KEY --config wrangler.local.toml',
    );
    await expect(clickup.locator('ol')).not.toContainText(/settings file|Restart/);
    await expect(clickup.locator('ol li').last()).toHaveText('Reload this page.');
    await expect(page.getByText('Lighthouse needs a new ClickUp key')).toHaveCount(1);
    await expect(again(page)).toHaveCount(0);
  });

  test('trouble is told once: the note at the top has the only button, the ClickUp box a short line', async ({ page }) => {
    const fail = { services: 'clickup_down' };
    await openSettings(page, { fail });
    await expect(page.locator('#cus')).toHaveText("Connected, services didn't load");
    await expect(page.locator('#b-cu .rst')).toHaveCount(0);
    await expect(again(page)).toHaveCount(1);
    delete fail.services;
    await again(page).click();
    await expect(page.locator('#cus')).toHaveText('Connected, read at 13:30');
    await expect(again(page)).toHaveCount(0);

    // Nothing answers any more: what was read stays, and it is still told once.
    Object.assign(fail, Object.fromEntries(['store', 'members', 'live', 'entries', 'tasks', 'list', 'changes'].map((s) => [s, 'clickup_down'])));
    await page.clock.fastForward(3_600_000);
    await expect(page.locator('.nb')).toHaveCount(1); // its words depend on whether a request was on its way
    await expect(page.locator('#cus')).toHaveText('Not answering since 13:30');
    await expect(page.locator('#b-cu .rst')).toHaveCount(0);
    await expect(again(page)).toHaveCount(1);
  });

  test('a save refused by another device brings its settings and says so', async ({ page }) => {
    const { saves, workspace } = await openSettings(page);
    await expect(page.locator('#n-goal')).toHaveValue('30');
    workspace.store.settings.hours.weekly = 28;
    workspace.store.settings.leave.carryMax = 4;
    workspace.store.version = 6;
    await type(page, '#n-goal', '35');
    await expect(note(page)).toHaveText('Changed on another device');
    await expect(page.locator('#save-toast')).toContainText('Changed on another device');
    await expect(page.locator('#n-goal')).toHaveValue('28');
    await expect(page.locator('#n-keep')).toHaveValue('4');
    expect(saves).toHaveLength(1);
    expect(workspace.store.settings.hours.weekly).toBe(28);
    await type(page, '#n-goal', '35');
    await expect(note(page)).toHaveText('Saved');
    await expect(page.locator('#save-toast')).toHaveCount(0);
    expect(saves[1]).toMatchObject({ version: 6, settings: { hours: { weekly: 35 }, leave: { carryMax: 4 } } });
  });

  test('one request at a time, and the last change wins', async ({ page }) => {
    const { saves, next } = await openSettings(page);
    let release;
    next.answer = async () => {
      await new Promise((resolve) => { release = resolve; });
      return [200];
    };
    await type(page, '#n-keep', '1');
    await expect.poll(() => saves.length).toBe(1);
    await type(page, '#n-keep', '2');
    await type(page, '#n-keep', '3');
    await expect(note(page)).toHaveText('Saving…');
    expect(saves).toHaveLength(1);
    release();
    await expect(note(page)).toHaveText('Saved');
    expect(saves.map((s) => [s.version, s.settings.leave.carryMax])).toEqual([[1, 1], [2, 3]]);
    await expect(page.locator('#n-keep')).toHaveValue('3');
  });

  test('a save without an answer keeps the change and can be tried again', async ({ page }) => {
    const { saves, next } = await openSettings(page);
    next.answer = () => [502, { code: 'clickup_down' }];
    await type(page, '#n-goal', '35');
    await expect(note(page)).toHaveText('Not saved');
    await expect(page.locator('#n-goal')).toHaveValue('35');
    await page.locator('#save-toast').getByRole('button', { name: 'Try again' }).click();
    await expect(note(page)).toHaveText('Saved');
    await expect(page.locator('#save-toast')).toHaveCount(0);
    expect(saves).toHaveLength(2);
  });

  for (const [name, size] of SIZES) {
    test(`a message that was not sent and a save that failed are both readable and pressable, ${name}`, async ({ page }) => {
      mkdirSync(SHOTS_DIR, { recursive: true });
      await page.addInitScript(() => {
        const item = (id, user, label) => ({
          kind: 'message', route: 'message', body: { user, text: 'One line\nand another' }, label, after: { person: user },
          id, state: 'unsent', owner: 'closed-page', beat: 0,
        });
        localStorage.setItem('lh-outbox', JSON.stringify([item('left-one', '105', 'Sanaa Fikry'), item('left-two', '106', 'Felix Grant')]));
      });
      const { next } = await openSettings(page, { size });
      const message = page.locator('#toast');
      const trouble = page.locator('#save-toast');
      await expect(message).toContainText('Not sent: the page was closed');
      next.answer = () => [502, { code: 'clickup_down' }];
      await type(page, '#n-goal', '35');
      await expect(trouble).toContainText('Your change is kept here');

      const problems = () => page.evaluate(() => {
        const found = [];
        const [a, b] = ['toast', 'save-toast'].map((id) => document.getElementById(id).getBoundingClientRect());
        if (a.top < b.bottom && b.top < a.bottom) found.push('one covers the other');
        if (Math.abs(a.width - b.width) > 1) found.push('not the same width');
        for (const r of [a, b]) {
          if (r.top < 0 || r.left < 0 || r.right > innerWidth || r.bottom > innerHeight) found.push('outside the page');
        }
        for (const el of document.querySelectorAll('#toast b, #toast button, #save-toast p, #save-toast button')) {
          const r = el.getBoundingClientRect();
          const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
          if (!el.contains(top)) found.push(`covered: ${el.textContent}`);
        }
        return found;
      });
      for (const mode of ['dark', 'light']) {
        await page.click(`button[data-mode="${mode}"]`);
        expect(await problems(), mode).toEqual([]);
        if (test.info().project.name === 'chromium') await page.screenshot({ path: join(SHOTS_DIR, `settings-two-toasts-${name}-${mode}.png`) });
      }

      // An open window makes the page behind it dead, so both go into it.
      // With the keyboard: on a phone the end of the page is under the toasts.
      await box(page, 'Account').getByRole('button', { name: 'Sign out' }).press('Enter');
      await expect(page.locator('#tp[open]')).toBeVisible();
      expect(await problems(), 'in a window').toEqual([]);
      await message.getByRole('button', { name: /Discard.*Felix/ }).click();
      await expect(message.locator('li')).toHaveCount(1);
      await page.locator('#tp').getByRole('button', { name: 'Cancel' }).click();

      await trouble.getByRole('button', { name: 'Try again' }).click();
      await expect(note(page)).toHaveText('Saved');
      await expect(trouble).toHaveCount(0);
      await message.getByRole('button', { name: /Discard/ }).click();
      await expect(message).toHaveCount(0);
    });
  }

  /** What is kept on the device: the names of the stored sources, and of the local values. */
  const kept = (page) => page.evaluate(async () => {
    const isThere = (await indexedDB.databases()).some(({ name }) => name === 'lighthouse-3');
    const sources = !isThere ? [] : await new Promise((resolve, reject) => {
      const opening = indexedDB.open('lighthouse-3');
      opening.onerror = () => reject(opening.error);
      opening.onsuccess = () => {
        const db = opening.result;
        const reading = db.transaction('sources').objectStore('sources').getAllKeys();
        reading.onsuccess = () => { db.close(); resolve(reading.result); };
        reading.onerror = () => { db.close(); reject(reading.error); };
      };
    });
    return { sources, storage: Object.keys(localStorage).sort() };
  });

  /** Opens Settings with data kept on the device, then the question. `calls` is what the server was asked. */
  async function askToSignOut(page, answer = (route) => route.fallback()) {
    const calls = [];
    await openSettings(page);
    await page.route('**/api/logout', async (route) => {
      calls.push([route.request().method(), route.request().headers()['content-type']]);
      await answer(route, calls.length);
    });
    await page.click('button[data-mode="light"]');
    await expect(page.locator('#cus')).toHaveText('Connected, read at 13:30');
    await expect.poll(async () => (await kept(page)).sources).toContain('store');
    const signOut = box(page, 'Account').getByRole('button', { name: 'Sign out' });
    await signOut.click();
    const panel = page.locator('#tp');
    return { calls, signOut, panel, press: panel.getByRole('button', { name: 'Sign out' }) };
  }

  async function expectSignedOut(page) {
    await expect(page).toHaveURL((url) => url.pathname === '/' && url.search === '');
    await expect(page.locator('.nb b')).toHaveText('Sign in to Lighthouse');
    expect(await kept(page)).toEqual({ sources: [], storage: [] });
  }

  test('Sign out asks once, ends the session, wipes the device and opens the first page', async ({ page }) => {
    const { calls, signOut, panel, press } = await askToSignOut(page);
    await panel.getByRole('button', { name: 'Cancel' }).click();
    await expect(page.locator('#tp[open]')).toHaveCount(0);
    await expect(signOut).toBeFocused();
    expect((await kept(page)).storage).not.toEqual([]);
    expect(calls).toEqual([]);

    await signOut.click();
    await press.click();
    await expectSignedOut(page);
    expect(calls).toEqual([['POST', 'application/json']]);
  });

  for (const [name, refuse] of [
    ['the server refuses', (route) => route.fulfill({ status: 502, contentType: 'application/json', body: '{"error":{"code":"clickup_down"}}' })],
    ['has no connection', (route) => route.abort('failed')],
  ]) {
    test(`a sign-out that ${name} wipes nothing, the page still works, and a second press signs out`, async ({ page }) => {
      const { calls, panel, press } = await askToSignOut(page, (route, nth) => (nth === 1 ? refuse(route) : route.fallback()));
      const before = await kept(page);
      await press.click();
      await expect(panel.getByRole('alert')).toHaveText("Lighthouse couldn't sign you out. Check your connection and try again.");
      await expect(page).toHaveURL(/\/settings$/);
      const after = await kept(page);
      expect(after.storage).toEqual(before.storage);
      expect(after.sources).toEqual(expect.arrayContaining(before.sources)); // more can have arrived meanwhile

      await panel.getByRole('button', { name: 'Cancel' }).click();
      await type(page, '#n-goal', '35');
      await expect(note(page)).toHaveText('Saved');

      await box(page, 'Account').getByRole('button', { name: 'Sign out' }).click();
      await expect(panel.getByRole('alert')).toHaveCount(0);
      await press.click();
      await expectSignedOut(page);
      expect(calls).toHaveLength(2);
    });
  }

  test('data that could not be removed is told apart, and a second press removes it, without a connection too', async ({ page }) => {
    const { calls, panel, press } = await askToSignOut(page, (route, nth) => (nth === 1 ? route.fallback() : route.abort('failed')));
    await page.evaluate(() => {
      const real = IDBFactory.prototype.deleteDatabase;
      IDBFactory.prototype.deleteDatabase = () => {
        IDBFactory.prototype.deleteDatabase = real;
        throw new DOMException('Invented', 'UnknownError');
      };
    });
    await press.click();
    await expect(panel.getByRole('alert')).toHaveText("You are signed out, but the data on this device couldn't be removed. Try again.");
    await expect(page).toHaveURL(/\/settings$/);
    await press.click();
    await expectSignedOut(page);
    expect(calls).toHaveLength(1);
  });

  test('a storage that never answers does not keep Sign out busy, and a second press works', async ({ page }) => {
    const { calls, panel, press } = await askToSignOut(page);
    await page.evaluate(() => {
      const real = IDBFactory.prototype.deleteDatabase;
      IDBFactory.prototype.deleteDatabase = () => {
        IDBFactory.prototype.deleteDatabase = real;
        return {};
      };
    });
    await press.click();
    await expect(press).toHaveAttribute('aria-disabled', 'true');
    await expect(panel.getByRole('alert')).toHaveText("You are signed out, but the data on this device couldn't be removed. Try again.", { timeout: 15_000 });
    await expect(press).not.toHaveAttribute('aria-disabled');
    await expect(page).toHaveURL(/\/settings$/);
    await press.click();
    await expectSignedOut(page);
    expect(calls).toHaveLength(1);
  });

  test('closing the window while the sign-out runs leaves a button that works', async ({ page }) => {
    let release;
    const gate = new Promise((resolve) => { release = resolve; });
    const { calls, signOut, panel, press } = await askToSignOut(page, async (route, nth) => {
      if (nth > 1) return route.fallback();
      await gate;
      return route.abort('failed');
    });
    await press.click();
    await expect(press).toHaveAttribute('aria-disabled', 'true');
    // The browser itself closes a window on a second Escape, whatever the page says.
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    await expect(page.locator('#tp[open]')).toHaveCount(0);
    await signOut.click();
    await expect(page.locator('#tp[open]')).toBeVisible();
    release();
    await expect(panel.getByRole('alert')).toContainText("couldn't sign you out");
    await press.click();
    await expectSignedOut(page);
    expect(calls).toHaveLength(2);
  });

  test('pressing Sign out twice asks the server once', async ({ page }) => {
    let release;
    const gate = new Promise((resolve) => { release = resolve; });
    const { calls, press } = await askToSignOut(page, async (route) => { await gate; await route.fallback(); });
    await press.evaluate((button) => { button.click(); button.click(); });
    await expect(press).toHaveAttribute('aria-disabled', 'true');
    await press.press('Enter');
    release();
    await expectSignedOut(page);
    expect(calls).toHaveLength(1);
  });

  test.describe('what is left after a sign-out', () => {
    // The new page must come from the network, where a test can answer for it.
    test.use({ serviceWorkers: 'block' });
    const isCleanPage = (url) => url.search === '?signed-out';
    const NOTE = 'Sign in to Lighthouse';

    /** Puts back what a late writer could: a source, a draft, and a message whose request had begun. */
    const writeLate = (page) => page.evaluate(async () => {
      const now = Date.now();
      localStorage.setItem('lh-draft-101', 'Late');
      localStorage.setItem('lh-outbox', JSON.stringify([{
        id: 'late-one', kind: 'message', route: 'message', body: { user: '101', text: 'Late' }, label: 'Late', state: 'calling', owner: 'gone', beat: 0, began: now,
      }]));
      await new Promise((resolve, reject) => {
        const opening = indexedDB.open('lighthouse-3', 10);
        opening.onupgradeneeded = () => {
          if (!opening.result.objectStoreNames.contains('sources')) opening.result.createObjectStore('sources', { keyPath: 'name' });
        };
        opening.onerror = () => reject(opening.error);
        opening.onsuccess = () => {
          const db = opening.result;
          const writing = db.transaction('sources', 'readwrite');
          writing.objectStore('sources').put({ name: 'store', data: { version: 1 }, at: now });
          writing.oncomplete = () => { db.close(); resolve(); };
          writing.onerror = () => { db.close(); reject(writing.error); };
        };
      });
    });

    test('data written after the wipe is gone before the new page reads or sends anything', async ({ page }) => {
      const { press } = await askToSignOut(page);
      const messages = [];
      page.on('request', (request) => { if (request.url().endsWith('/api/message')) messages.push(request.url()); });
      let asked = 0;
      // 204: the old page stays for as long as the late writer needs.
      await page.route(isCleanPage, (route) => { asked += 1; return route.fulfill({ status: 204 }); });
      await page.evaluate(() => window.addEventListener('pagehide', () => localStorage.setItem('lh-seen-101', 'late')));
      await press.click();
      await expect.poll(() => asked).toBe(1);
      await writeLate(page);
      expect(await kept(page)).toEqual({ sources: ['store'], storage: ['lh-draft-101', 'lh-outbox'] });
      await page.unroute(isCleanPage);
      await page.goto('/?signed-out');
      await expectSignedOut(page);
      await expect(page.locator('#toast')).toHaveCount(0);
      expect(messages).toEqual([]);
    });

    test('the wipe deletes the whole database, and the page left behind reloads when the browser brings it back', async ({ page }) => {
      const { press } = await askToSignOut(page);
      let asked = 0;
      // 204: the browser stays on the old page, as if it had kept it.
      await page.route(isCleanPage, (route) => { asked += 1; return route.fulfill({ status: 204 }); });
      const comeBack = (persisted) => page.evaluate((value) => {
        window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: value }));
      }, persisted);
      let loads = 0;
      page.on('domcontentloaded', () => { loads += 1; });
      await comeBack(true); // before the sign-out it is only a page that came back
      await press.click();
      await expect.poll(() => asked).toBe(1);
      expect(await page.evaluate(async () => (await indexedDB.databases()).map((db) => db.name))).toEqual([]);
      expect(await page.evaluate(() => localStorage.length)).toBe(0);
      await comeBack(false);
      expect(loads).toBe(0);
      await comeBack(true);
      await expect.poll(() => loads).toBe(1);
      await expect(page).toHaveURL(/\/settings$/);
      await expect(page.locator('.nb b')).toHaveText(NOTE);
    });

    for (const [name, breakIt] of [
      ['fails', () => { IDBFactory.prototype.deleteDatabase = () => { throw new DOMException('Invented', 'UnknownError'); }; }],
      ['never ends', () => { IDBFactory.prototype.deleteDatabase = () => ({}); }],
    ]) {
      test(`a new page whose cleaning ${name} still starts`, async ({ page }) => {
        await page.addInitScript(breakIt);
        await installFakeApi(page, { signedOut: true });
        await page.goto('/?signed-out');
        await expect(page.locator('.nb b')).toHaveText(NOTE, { timeout: 15_000 });
        expect(new URL(page.url()).search).toBe('');
      });
    }

    test('every other open tab leaves the data too, once', async ({ context }) => {
      await context.clock.install({ time: DEFAULT_NOW });
      await installFakeApi(context);
      const [one, two] = [await context.newPage(), await context.newPage()];
      await two.goto('/');
      await expect(two.locator('.cd h3 button')).toHaveCount(8);
      await one.goto('/settings');
      const loads = [0, 0];
      await box(one, 'Account').getByRole('button', { name: 'Sign out' }).click();
      [one, two].forEach((page, i) => page.on('domcontentloaded', () => { loads[i] += 1; }));
      await one.locator('#tp').getByRole('button', { name: 'Sign out' }).click();
      await expectSignedOut(one);
      await expectSignedOut(two);
      await expect(two.locator('.cd h3 button')).toHaveCount(0);
      await one.waitForTimeout(1000); // time for a loop to show itself
      expect(loads).toEqual([1, 1]);
    });

    test('a browser without BroadcastChannel signs out all the same', async ({ page }) => {
      await page.addInitScript(() => { delete window.BroadcastChannel; });
      const { press } = await askToSignOut(page);
      expect(await page.evaluate(() => 'BroadcastChannel' in window)).toBe(false);
      await press.click();
      await expectSignedOut(page);
    });
  });

  test('when Settings did not load, signing out is still there', async ({ page }) => {
    let release;
    const gate = new Promise((resolve) => { release = resolve; });
    await openSettings(page, { fail: { store: 'clickup_down' }, delay: () => gate });
    await expect(page.locator('#app [aria-busy="true"]')).toBeVisible();
    await expect(box(page, 'Account')).toHaveCount(0);
    release();
    await expect(page.locator('.hero.dn h2')).toHaveText("Settings didn't load");
    await box(page, 'Account').getByRole('button', { name: 'Sign out' }).click();
    await page.locator('#tp').getByRole('button', { name: 'Sign out' }).click();
    await expect(page).toHaveURL((url) => url.pathname === '/' && url.search === '');
    await expect.poll(() => kept(page)).toEqual({ sources: [], storage: [] });
  });

  test('when the session is already over, the data is removed without asking the server', async ({ page }) => {
    await openSettings(page);
    await expect.poll(async () => (await kept(page)).sources).toContain('store');
    await page.route('**/api/**', (route) => route.fulfill({ status: 401, json: { error: { code: 'signed_out' } } }));
    await page.clock.fastForward(31_000);
    await expect(page.locator('.nb b')).toHaveText('Your session ended');
    let calls = 0;
    await page.route('**/api/logout', (route) => { calls += 1; return route.abort('failed'); });
    await box(page, 'Account').getByRole('button', { name: 'Sign out' }).click();
    await page.locator('#tp').getByRole('button', { name: 'Sign out' }).click();
    await expectSignedOut(page);
    expect(calls).toBe(0);
  });

  test('a sign-out that succeeded is remembered when Settings is left and opened again', async ({ page }) => {
    const { calls, panel, press } = await askToSignOut(page, (route, nth) => (nth === 1 ? route.fulfill({ json: { ok: true } }) : route.abort('failed')));
    await page.evaluate(() => {
      const real = IDBFactory.prototype.deleteDatabase;
      IDBFactory.prototype.deleteDatabase = () => {
        IDBFactory.prototype.deleteDatabase = real;
        throw new DOMException('Invented', 'UnknownError');
      };
    });
    await press.click();
    await expect(panel.getByRole('alert')).toContainText('You are signed out');
    await panel.getByRole('button', { name: 'Cancel' }).click();
    await page.click('header .tabs a[href="/week"]');
    await expect(box(page, 'Account')).toHaveCount(0);
    await page.click('#gear');
    await box(page, 'Account').getByRole('button', { name: 'Sign out' }).click();
    await press.click();
    await expect(page).toHaveURL((url) => url.pathname === '/' && url.search === '');
    expect(calls).toHaveLength(1);
  });
  for (const [name, size] of SIZES) {
    test(`everything fits, dark and light, with screenshots, ${name}`, async ({ page }) => {
      mkdirSync(SHOTS_DIR, { recursive: true });
      await openSettings(page, { size, workspace: withNewcomer });
      await expect(page.locator('.pp-row')).toHaveCount(8);
      await person(page, 'Tessa Holt').click();
      await page.getByRole('switch', { name: 'Ramadan hours' }).click();
      for (const mode of ['dark', 'light']) {
        await page.click(`button[data-mode="${mode}"]`);
        const fit = await page.evaluate(() => ({
          page: document.documentElement.scrollWidth <= window.innerWidth,
          tooWide: [...document.querySelectorAll('.pn,.fr,.pp-row,.pp-ed')]
            .filter((el) => el.scrollWidth > el.clientWidth + 1)
            .map((el) => el.innerText.slice(0, 40)),
          stepNames: [...document.querySelectorAll('.lim label')].every(
            (el) =>
              el.querySelector('.st,.ac').getBoundingClientRect().right <= el.querySelector('.ct').getBoundingClientRect().left &&
              el.offsetHeight < 48,
          ),
        }));
        expect(fit).toEqual({ page: true, tooWide: [], stepNames: true });
        if (test.info().project.name === 'chromium') await page.screenshot({ path: join(SHOTS_DIR, `settings-${name}-${mode}.png`), fullPage: true, animations: 'disabled' });
      }
      const unnamed = await page.locator('#app input, #app select, #app textarea, #app button').evaluateAll((els) =>
        els.filter((el) => !(el.getAttribute('aria-label') || el.labels?.length || el.innerText.trim())).map((el) => el.outerHTML));
      expect(unnamed).toEqual([]);
      if (size === PHONE) {
        const small = await page.locator('#app button, #app input, #app select').evaluateAll((els) =>
          els.filter((el) => el.getBoundingClientRect().height < 44).map((el) => el.outerHTML.slice(0, 90)));
        expect(small).toEqual([]);
        await expect(person(page, 'Nour Salem').locator('.pp-nums')).toHaveText('30 annual10 sick2 home');
      }
    });
  }
});
