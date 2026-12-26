import { test, expect } from '@playwright/test';
import { DEFAULT_NOW, installFakeApi } from './fake-api.js';
import { addLook } from './data-long.js';
import { LEFT, NEWCOMER, RETURNER, settingsRoute, withTeam } from './data-settings.js';

const WIDE = { width: 1440, height: 900 };
const PHONE = { width: 390, height: 844 };
const DEFAULTS = { show: true, nameAr: '', form: '', annual: 30, home: 2 };

async function open(page, { size = WIDE, workspace = withTeam, ...overrides } = {}) {
  await page.setViewportSize(size);
  await page.clock.install({ time: DEFAULT_NOW });
  const route = settingsRoute();
  const api = await installFakeApi(page, { '/api/settings': route.handler, workspace, ...overrides });
  await page.goto('/settings');
  await expect(box(page)).toBeVisible({ timeout: 20_000 }); // the first drawing is slow on a busy machine
  return { ...api, ...route };
}

const box = (page) => page.locator('#b-people');
const rows = (page) => page.locator('.pp-row');
const row = (page, name) => rows(page).filter({ hasText: name });
const editor = (page, name) => page.getByRole('region', { name: `${name} settings` });
const field = (page, name, label) => editor(page, name).getByLabel(label, { exact: true });
const button = (page, name) => box(page).getByRole('button', { name, exact: true });
const form = (page, name) => editor(page, name).getByRole('button', { name: /^(Feminine|Masculine)$/ });
const sign = (page) => page.locator('.pp-saved');
const note = (page) => page.locator('#sv');
const dialog = (page) => page.getByRole('dialog', { name: 'Add to team' });
const toast = (page) => page.locator('#pp-toast');
const banner = (page) => page.locator('#norules');
const only = (...ids) => (ws) => {
  withTeam(ws);
  for (const [id, person] of Object.entries(ws.store.settings.people)) person.show = ids.includes(id);
};

test.describe('People: the list', () => {
  test('only the team, in the order of ClickUp, with their numbers, Arabic name and form, and nothing to type in', async ({ page }) => {
    await open(page);
    await expect(rows(page).locator('.pp-name')).toHaveText([
      'Nour Salem', 'Nour Hamed', 'Tessa Holt', 'Gavin Shaw', 'Sanaa Fikry', 'Felix Grant', 'Mina Porter', 'Eliot Marsh',
    ]);
    await expect(box(page).locator('.ph2')).toContainText('8 in team');
    await expect(box(page).locator('input, select, [role=switch]')).toHaveCount(0);
    const first = row(page, 'Nour Salem');
    await expect(first).toHaveAccessibleName(/Nour Salem.*نور سالم.*Feminine.*21 leave.*0 home/);
    await expect(first.locator('.pp-num').first()).toBeVisible();
    await expect(first.locator('.pp-nums')).toBeHidden();
    await expect(first.locator('[lang=ar]')).toHaveText('نور سالم');
  });

  test('on a phone the numbers stand under the name', async ({ page }) => {
    await open(page, { size: PHONE });
    const first = row(page, 'Nour Salem');
    await expect(first.locator('.pp-nums')).toHaveText('21 leave0 home');
    await expect(first.locator('.pp-num').first()).toBeHidden();
    await expect(first).toHaveAccessibleName(/21 leave.*0 home/);
  });

  for (const width of [1440, 820, 390]) {
    test(`Leave and Home are the only numbers, and they close up, ${width}`, async ({ page }) => {
      await open(page, { size: { width, height: 900 } });
      await expect(box(page)).not.toContainText(/sick(?! days come out of it)|annual/i);
      await expect(box(page).locator('.pp-note')).toContainText('Leave is days a year, and sick days come out of it. Home is days a month.');
      const edges = (locator) => locator.evaluateAll((all) => all.map((el) => el.getBoundingClientRect()).map(({ left, right, top }) => ({ left, right, top })));
      if (width > 640) {
        await expect(page.locator('.pp-cols')).toHaveText('LeaveHome');
        const [, leave, home, end] = await edges(page.locator('.pp-cols > span'));
        const [leaveNum, homeNum] = await edges(row(page, 'Nour Salem').locator('.pp-num'));
        const [chevron] = await edges(row(page, 'Nour Salem').locator('.pp-chev'));
        expect(Math.abs(leave.right - leaveNum.right)).toBeLessThan(1);
        expect(Math.abs(home.right - homeNum.right)).toBeLessThan(1);
        expect(Math.abs(end.right - chevron.right)).toBeLessThan(1);
        const [inside] = await edges(row(page, 'Nour Salem'));
        expect(inside.right - chevron.right).toBeLessThan(21); // no empty column at the end
      }
      await row(page, 'Nour Salem').click();
      const fields = await edges(page.locator('.pp-days > .pp-field'));
      const [days] = await edges(page.locator('.pp-days'));
      expect(fields).toHaveLength(2);
      expect(fields[0].top).toBe(fields[1].top);
      expect(Math.abs(fields[1].right - days.right)).toBeLessThan(1);
    });
  }

  test('settings saved with the old sick number load, and a save loses nothing else', async ({ page }) => {
    let before;
    const { saves } = await open(page, {
      workspace: (ws) => {
        withTeam(ws);
        before = structuredClone(ws.store.settings);
        for (const person of Object.values(ws.store.settings.people)) person.sick = 0;
      },
    });
    await row(page, 'Nour Salem').click();
    await field(page, 'Nour Salem', 'Leave').fill('40');
    await field(page, 'Nour Salem', 'Leave').press('Enter');
    await expect(note(page)).toHaveText('Saved');
    before.people['101'].annual = 40;
    expect(saves[0].settings).toEqual(before);
  });

  test('a new ClickUp person is not in the team, and one who left ClickUp breaks nothing and is kept', async ({ page }) => {
    const { saves } = await open(page);
    await expect(rows(page)).toHaveCount(8);
    await expect(row(page, NEWCOMER.name)).toHaveCount(0);
    await row(page, 'Nour Salem').click();
    await field(page, 'Nour Salem', 'Leave').fill('22');
    await field(page, 'Nour Salem', 'Leave').press('Enter');
    await expect(note(page)).toHaveText('Saved');
    expect(saves[0].settings.people[LEFT]).toEqual(DEFAULTS);
    expect(saves[0].settings.people[NEWCOMER.id]).toBeUndefined();
  });

  test('with nobody in the team it says so, and someone can be added', async ({ page }) => {
    await open(page, { workspace: only() });
    await expect(box(page).locator('.ph2')).toContainText('0 in team');
    await expect(box(page)).toContainText('Nobody is chosen yet');
    await expect(button(page, 'Add person')).toBeEnabled();
  });
});

test.describe('People: the editor', () => {
  for (const how of ['click', 'Enter', 'Space']) {
    test(`opens in place with ${how}, one at a time, and Done gives the focus back`, async ({ page }) => {
      await open(page);
      const press = (target) => (how === 'click' ? target.click() : target.press(how));
      await expect(row(page, 'Nour Salem')).toHaveAttribute('aria-expanded', 'false');
      await press(row(page, 'Nour Salem'));
      await expect(row(page, 'Nour Salem')).toHaveAttribute('aria-expanded', 'true');
      await expect(editor(page, 'Nour Salem')).toBeVisible();
      await press(row(page, 'Felix Grant'));
      await expect(editor(page, 'Felix Grant')).toBeVisible();
      await expect(page.locator('.pp-ed')).toHaveCount(1);
      await expect(row(page, 'Nour Salem')).toHaveAttribute('aria-expanded', 'false');
      await press(button(page, 'Done'));
      await expect(page.locator('.pp-ed')).toHaveCount(0);
      await expect(row(page, 'Felix Grant')).toBeFocused();
      await expect(row(page, 'Felix Grant')).toHaveAttribute('aria-expanded', 'false');
    });
  }

  test('a second press on the row, and Escape, close it and save what was typed', async ({ page }) => {
    const { saves } = await open(page);
    await row(page, 'Nour Salem').click();
    await row(page, 'Nour Salem').click();
    await expect(page.locator('.pp-ed')).toHaveCount(0);
    await row(page, 'Nour Salem').click();
    await field(page, 'Nour Salem', 'Home').fill('9');
    await page.keyboard.press('Escape');
    await expect(page.locator('.pp-ed')).toHaveCount(0);
    await expect(row(page, 'Nour Salem')).toBeFocused();
    await expect.poll(() => saves.at(-1)?.settings.people['101'].home).toBe(9);
  });

  test('saves on leaving a field, on Enter, on choosing a form, and on Done, never while typing', async ({ page }) => {
    const { saves } = await open(page);
    const saved = () => saves.at(-1)?.settings.people['103'];
    await row(page, 'Tessa Holt').click();
    await field(page, 'Tessa Holt', 'Leave').fill('21');
    await page.waitForTimeout(150);
    expect(saves).toHaveLength(0);
    await field(page, 'Tessa Holt', 'Leave').press('Tab');
    await expect.poll(saved).toMatchObject({ annual: 21 });
    await field(page, 'Tessa Holt', 'Home').fill('6');
    await field(page, 'Tessa Holt', 'Home').press('Enter');
    await expect.poll(saved).toMatchObject({ home: 6 });
    await expect(field(page, 'Tessa Holt', 'Home')).toBeFocused();
    await form(page, 'Tessa Holt').first().click();
    await expect(form(page, 'Tessa Holt').first()).toHaveAttribute('aria-pressed', 'true');
    await expect.poll(saved).toMatchObject({ form: 'f' });
    await field(page, 'Tessa Holt', 'Arabic name').fill(' تيسا ');
    await button(page, 'Done').click();
    await expect.poll(saved).toEqual({ show: true, nameAr: 'تيسا', form: 'f', annual: 21, home: 6 });
    await expect(row(page, 'Tessa Holt')).toContainText('تيسا');
  });

  test('the numbers bring up the number keyboard', async ({ page }) => {
    await open(page, { size: PHONE });
    await row(page, 'Nour Salem').click();
    for (const label of ['Leave', 'Home']) {
      await expect(field(page, 'Nour Salem', label)).toHaveAttribute('inputmode', 'numeric');
    }
    await expect(field(page, 'Nour Salem', 'Home')).toHaveAccessibleDescription('days a month');
  });

  test('a refused value stays with its reason, is announced, and nothing saves it', async ({ page }) => {
    const { saves } = await open(page);
    await row(page, 'Nour Salem').click();
    const annual = field(page, 'Nour Salem', 'Leave');
    for (const wrong of ['400', '-1', '1.5', 'ten', '']) {
      await annual.fill(wrong);
      await annual.press('Tab');
      await expect(annual).toHaveValue(wrong);
      await expect(annual).toHaveAttribute('aria-invalid', 'true');
      await expect(annual).toHaveAccessibleDescription('Must be a whole number between 0 and 365');
      await expect(editor(page, 'Nour Salem').getByRole('alert')).toHaveText('Must be a whole number between 0 and 365');
    }
    const close = await annual.boundingBox();
    const why = await editor(page, 'Nour Salem').getByRole('alert').boundingBox();
    expect(why.y - (close.y + close.height)).toBeLessThan(12);

    const arabic = field(page, 'Nour Salem', 'Arabic name');
    await arabic.fill('ن'.repeat(101));
    await arabic.press('Tab');
    await expect(arabic).toHaveAccessibleDescription('Must be up to 100 characters');

    // Done, another row and Escape all keep it open, at the first wrong field.
    await button(page, 'Done').click();
    await expect(annual).toBeFocused();
    await row(page, 'Felix Grant').click();
    await expect(annual).toBeFocused();
    await annual.press('Escape');
    await expect(annual).toBeFocused();
    expect(saves).toHaveLength(0);

    // Another change goes out without it.
    await field(page, 'Nour Salem', 'Home').fill('8');
    await field(page, 'Nour Salem', 'Home').press('Enter');
    await expect.poll(() => saves.length).toBe(1);
    expect(saves[0].settings.people['101']).toMatchObject({ annual: 21, home: 8, nameAr: 'نور سالم' });
  });

  for (const size of [WIDE, PHONE]) {
    test(`one press on a button works while a wrong value is being typed, ${size.width}`, async ({ page }) => {
      const { saves } = await open(page, { size });
      await row(page, 'Nour Salem').click();
      await field(page, 'Nour Salem', 'Leave').fill('400');
      await form(page, 'Nour Salem').last().click(); // the reason that comes up must not move it away
      await expect(form(page, 'Nour Salem').last()).toHaveAttribute('aria-pressed', 'true');
      await field(page, 'Nour Salem', 'Leave').fill('500');
      await button(page, 'Remove from team').click();
      await expect(row(page, 'Nour Salem')).toHaveCount(0);
      await expect.poll(() => saves.at(-1).settings.people['101'].show).toBe(false);
      for (const save of saves) expect(save.settings.people['101'].annual).toBe(21);
    });
  }
});

test.describe('People: the sign that it is saved', () => {
  test('comes only after the server has it, and goes away', async ({ page }) => {
    const { next } = await open(page);
    let release;
    next.answer = async () => {
      await new Promise((resolve) => { release = resolve; });
      return [200];
    };
    await row(page, 'Nour Salem').click();
    await expect(sign(page)).toHaveText('');
    await field(page, 'Nour Salem', 'Leave').fill('24');
    await field(page, 'Nour Salem', 'Leave').press('Enter');
    await expect(sign(page)).toHaveText('Saving…');
    release();
    await expect(sign(page)).toHaveText('Saved');
    await page.clock.fastForward(4000);
    await expect(sign(page)).toHaveText('');
  });

  test('never for a save that failed, until trying again saves it', async ({ page }) => {
    const { next } = await open(page);
    next.answer = () => [502, { code: 'clickup_down' }];
    await row(page, 'Nour Salem').click();
    await field(page, 'Nour Salem', 'Leave').fill('24');
    await field(page, 'Nour Salem', 'Leave').press('Enter');
    await expect(page.locator('#save-toast')).toContainText('Not saved');
    await expect(sign(page)).toHaveText('');
    await page.locator('#save-toast').getByRole('button', { name: 'Try again' }).click();
    await expect(sign(page)).toHaveText('Saved');
  });

  test('never for a change that was lost, or for one of another box', async ({ page }) => {
    const { next, workspace } = await open(page);
    await row(page, 'Nour Salem').click();
    workspace.store.version = 6;
    await field(page, 'Nour Salem', 'Leave').fill('24');
    await field(page, 'Nour Salem', 'Leave').press('Enter');
    await expect(note(page)).toHaveText('Changed on another device');
    await expect(sign(page)).toHaveText('');
    next.answer = () => [400, { code: 'bad_request', errors: [] }];
    await field(page, 'Nour Salem', 'Leave').fill('25');
    await field(page, 'Nour Salem', 'Leave').press('Enter');
    await expect(note(page)).toHaveText('Not saved');
    await expect(sign(page)).toHaveText('');
    await page.fill('#n-keep', '4');
    await page.press('#n-keep', 'Tab');
    await expect(note(page)).toHaveText('Saved');
    await expect(sign(page)).toHaveText('');
  });

  test('a refused value takes it away', async ({ page }) => {
    await open(page);
    await row(page, 'Nour Salem').click();
    await field(page, 'Nour Salem', 'Leave').fill('24');
    await field(page, 'Nour Salem', 'Leave').press('Tab');
    await expect(sign(page)).toHaveText('Saved');
    await field(page, 'Nour Salem', 'Home').fill('999');
    await field(page, 'Nour Salem', 'Home').press('Tab');
    await expect(sign(page)).toHaveText('');
  });
});

test.describe('People: finishing the setup', () => {
  test('counts who is missing something, opens the first missing field, and goes away', async ({ page }) => {
    await open(page);
    await expect(banner(page)).toContainText('Messages are off for 2 people until Arabic name and form are set.');
    await expect(row(page, 'Tessa Holt')).toContainText('Needs Arabic name and form');
    await expect(row(page, 'Gavin Shaw')).toContainText('Needs form');
    await expect(row(page, 'Nour Salem')).not.toContainText('Needs');

    await button(page, 'Finish setup').press('Enter');
    await expect(field(page, 'Tessa Holt', 'Arabic name')).toBeFocused();
    await expect(editor(page, 'Tessa Holt')).toContainText('Automatic messages stay off until Arabic name and form are set.');
    await field(page, 'Tessa Holt', 'Arabic name').fill('تيسا');
    await form(page, 'Tessa Holt').first().click();
    await expect(row(page, 'Tessa Holt')).not.toContainText('Needs');
    await expect(editor(page, 'Tessa Holt')).not.toContainText('Automatic messages');
    await expect(banner(page)).toContainText('Messages are off for Gavin Shaw until setup is finished.');

    await button(page, 'Finish setup').press('Enter');
    await expect(form(page, 'Gavin Shaw').first()).toBeFocused();
    await expect(form(page, 'Gavin Shaw').first()).toHaveAttribute('aria-pressed', 'false'); // the same Enter must not choose it
    await form(page, 'Gavin Shaw').last().click();
    await expect(banner(page)).toHaveCount(0);
    await expect(note(page)).toHaveText('Saved');
  });
});

test.describe('People: adding', () => {
  test('lists who is not in the team, searches without case or spaces, and says when nobody is found', async ({ page }) => {
    await open(page);
    await button(page, 'Add person').click();
    await expect(dialog(page)).toBeVisible();
    const search = dialog(page).getByRole('searchbox');
    await expect(search).toBeFocused();
    await expect(dialog(page).locator('li b')).toHaveText([RETURNER.name, NEWCOMER.name]);
    await expect(dialog(page)).toContainText('2 in ClickUp');
    await expect(dialog(page).locator('li', { hasText: RETURNER.name })).toContainText('Saved numbers kept');
    await expect(dialog(page).locator('li', { hasText: NEWCOMER.name })).not.toContainText('Saved numbers kept');
    await search.fill('  zAIN ');
    await expect(dialog(page).locator('li b')).toHaveText([NEWCOMER.name]);
    await expect(dialog(page)).toContainText('1 of 2 in ClickUp');
    await search.fill('nobody like this');
    await expect(dialog(page)).toContainText('Nobody found for “nobody like this”');
    await dialog(page).getByRole('button', { name: 'Clear search' }).click();
    await expect(search).toBeFocused();
    await expect(dialog(page).locator('li')).toHaveCount(2);
  });

  test('Escape, Close and a click outside close it, and the focus goes back', async ({ page }) => {
    const { saves } = await open(page);
    const closers = [
      () => page.keyboard.press('Escape'),
      () => dialog(page).getByRole('button', { name: 'Close' }).click(),
      () => page.mouse.click(20, 450),
    ];
    for (const close of closers) {
      await button(page, 'Add person').click();
      await expect(dialog(page)).toBeVisible();
      await expect(page.locator('html')).toHaveClass(/modal-open/);
      await close();
      await expect(dialog(page)).toHaveCount(0);
      await expect(button(page, 'Add person')).toBeFocused();
      await expect(page.locator('html')).not.toHaveClass(/modal-open/);
    }
    expect(saves).toHaveLength(0);
  });

  test('Back closes it and stays in Settings, and adding leaves nothing for Back', async ({ page }) => {
    await open(page);
    await page.click('header .tabs a[href="/"]');
    await expect(page.locator('.cd').first()).toBeVisible();
    await page.click('#gear');
    await button(page, 'Add person').click();
    await expect(dialog(page)).toBeVisible();
    await page.goBack();
    await expect(dialog(page)).toHaveCount(0);
    await expect(rows(page)).toHaveCount(8);
    await button(page, 'Add person').click();
    await dialog(page).getByRole('button', { name: `Add ${NEWCOMER.name} to team` }).click();
    await expect(field(page, NEWCOMER.name, 'Arabic name')).toBeFocused();
    await page.waitForTimeout(150); // a late step in the history would show here
    await page.goBack();
    await expect(page.locator('.cd').first()).toBeVisible();
  });

  test('somebody new gets the defaults, and the first missing field has the focus', async ({ page }) => {
    const { saves } = await open(page);
    await button(page, 'Add person').click();
    await dialog(page).getByRole('button', { name: `Add ${NEWCOMER.name} to team` }).press('Enter');
    await expect(dialog(page)).toHaveCount(0);
    await expect(field(page, NEWCOMER.name, 'Arabic name')).toBeFocused();
    await expect(field(page, NEWCOMER.name, 'Arabic name')).toBeInViewport();
    await expect(sign(page)).toHaveText('Saved');
    expect(saves).toHaveLength(1);
    expect(saves[0].settings.people[NEWCOMER.id]).toEqual(DEFAULTS);
    await expect(box(page).locator('.ph2')).toContainText('9 in team');
    await page.click('header .tabs a[href="/"]');
    await expect(page.locator('.cd', { hasText: 'Zain' })).toHaveCount(1);
  });

  test('somebody who comes back keeps their numbers, and the row has the focus when nothing is missing', async ({ page }) => {
    const { saves } = await open(page);
    await button(page, 'Add person').click();
    await dialog(page).getByRole('button', { name: `Add ${RETURNER.name} to team` }).click();
    await expect(row(page, RETURNER.name)).toBeFocused();
    await expect(row(page, RETURNER.name)).toHaveAttribute('aria-expanded', 'true');
    await expect(editor(page, RETURNER.name)).toContainText('Back in team with saved numbers kept.');
    await expect.poll(() => saves.at(-1)?.settings.people[RETURNER.id]).toEqual({ show: true, ...RETURNER.saved });
  });

  test('when only the form is missing it has the focus, and the key that added does not choose it', async ({ page }) => {
    const { saves } = await open(page, {
      workspace: (ws) => { withTeam(ws); ws.store.settings.people[RETURNER.id].form = ''; },
    });
    await button(page, 'Add person').press('Enter');
    await dialog(page).getByRole('button', { name: `Add ${RETURNER.name} to team` }).press('Enter');
    await expect(form(page, RETURNER.name).first()).toBeFocused();
    await expect(sign(page)).toHaveText('Saved');
    expect(saves.map((save) => save.settings.people[RETURNER.id].form)).toEqual(['']);
  });

  test('with everybody in the team it says so', async ({ page }) => {
    await open(page, {
      workspace: (ws) => {
        withTeam(ws);
        for (const id of [NEWCOMER.id, RETURNER.id]) ws.store.settings.people[id] = { ...DEFAULTS };
      },
    });
    await button(page, 'Add person').click();
    await expect(dialog(page)).toContainText('Everyone is in the team');
    await expect(dialog(page)).toContainText('All 10 people from ClickUp are already listed.');
    await expect(dialog(page).locator('li')).toHaveCount(0);
  });
});

test.describe('People: removing', () => {
  const remove = async (page, name) => {
    await row(page, name).click();
    await button(page, 'Remove from team').click();
  };

  test('hides the person and keeps their values, and Undo brings back only that', async ({ page }) => {
    const { saves } = await open(page);
    await remove(page, 'Felix Grant');
    await toast(page).hover(); // so that it stays, however slow the machine is
    await expect(row(page, 'Felix Grant')).toHaveCount(0);
    await expect(row(page, 'Mina Porter')).toBeFocused();
    await expect(toast(page)).toContainText('Removed Felix Grant');
    await expect(page.locator('#toasts[aria-live=polite] > #pp-toast')).toHaveCount(1);
    await expect.poll(() => saves.at(-1)?.settings.people['106']).toEqual({ show: false, nameAr: 'فيلكس', form: 'm', annual: 21, home: 0 });

    await row(page, 'Nour Salem').press('Enter');
    await field(page, 'Nour Salem', 'Leave').fill('25');
    await field(page, 'Nour Salem', 'Leave').press('Enter');
    await page.fill('#n-keep', '4');
    await toast(page).getByRole('button', { name: 'Undo' }).click();
    await expect(toast(page)).toHaveCount(0);
    await expect(row(page, 'Felix Grant')).toBeFocused();
    await expect.poll(() => saves.at(-1).settings.people['106'].show).toBe(true);
    expect(saves.at(-1).settings.people['101'].annual).toBe(25);
    expect(saves.at(-1).settings.leave.carryMax).toBe(4);
  });

  test('a number typed just before removing is kept', async ({ page }) => {
    const { saves } = await open(page);
    await row(page, 'Nour Salem').click();
    await field(page, 'Nour Salem', 'Leave').fill('25');
    await button(page, 'Remove from team').click();
    await expect.poll(() => saves.at(-1)?.settings.people['101']).toMatchObject({ show: false, annual: 25 });
  });

  test('the last of the list gives the focus to the one before, and Close to the heading', async ({ page }) => {
    await open(page);
    await remove(page, 'Eliot Marsh');
    await expect(row(page, 'Mina Porter')).toBeFocused();
    await toast(page).getByRole('button', { name: 'Close' }).click();
    await expect(toast(page)).toHaveCount(0);
    await expect(box(page).getByRole('heading', { name: 'People' })).toBeFocused();
  });

  test('the toast leaves by itself, but not under the pointer or with the focus', async ({ page }) => {
    await open(page);
    await expect(rows(page)).toHaveCount(8);
    await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 2000); // on a slow machine it would leave between two steps
    await remove(page, 'Felix Grant');
    await expect(toast(page)).toBeVisible();
    await page.mouse.move(0, 0);
    await page.clock.fastForward(5000);
    await expect(toast(page)).toBeVisible();
    await toast(page).hover();
    await page.clock.fastForward(60_000);
    await expect(toast(page)).toBeVisible();
    await toast(page).getByRole('button', { name: 'Undo' }).focus();
    await page.mouse.move(0, 0);
    await page.clock.fastForward(60_000);
    await expect(toast(page)).toBeVisible();
    await row(page, 'Nour Salem').focus();
    await page.clock.fastForward(9000);
    await expect(toast(page)).toHaveCount(0);
  });

  test('a removal the server did not take is not called removed', async ({ page }) => {
    const { workspace } = await open(page);
    await expect(rows(page)).toHaveCount(8); // it was read before the other device changes it
    workspace.store.version = 6;
    await remove(page, 'Felix Grant');
    await expect(page.locator('#save-toast')).toContainText('Changed on another device');
    await expect(row(page, 'Felix Grant')).toHaveCount(1);
    await expect(toast(page)).toHaveCount(0);
  });

  test('the last person can\'t be removed, and the reason is there', async ({ page }) => {
    await open(page, { workspace: only('101', '102') });
    await remove(page, 'Nour Hamed');
    await expect(rows(page)).toHaveCount(1);
    await row(page, 'Nour Salem').click();
    await expect(button(page, 'Remove from team')).toBeDisabled();
    await expect(button(page, 'Remove from team')).toHaveAccessibleDescription('At least one person must stay');
    await expect(editor(page, 'Nour Salem')).toContainText('At least one person must stay');
    await expect(box(page).locator('.ph2')).toContainText('1 in team');
  });
});

test.describe('People: loading and failing', () => {
  const noMembers = (gate) => (url) => (url.pathname === '/api/read/members' ? gate : undefined);

  test('shapes while they load, never a number', async ({ page }) => {
    let release;
    await open(page, { delay: noMembers(new Promise((resolve) => { release = resolve; })) });
    await expect(box(page).locator('[aria-busy=true] .sk').first()).toBeVisible();
    await expect(box(page).getByRole('status')).toHaveText('Loading people…');
    expect(await box(page).innerText()).not.toMatch(/\d/);
    await expect(button(page, 'Add person')).toHaveCount(0);
    release();
    await expect(rows(page)).toHaveCount(8);
  });

  test('Try again reads them again', async ({ page }) => {
    const fail = { members: 'clickup_down' };
    await open(page, { fail });
    await expect(box(page).getByRole('heading', { name: "People didn't load" })).toBeVisible();
    await expect(box(page)).not.toContainText('in team');
    delete fail.members;
    await button(page, 'Try again').click();
    await expect(rows(page)).toHaveCount(8);
    await expect(box(page).getByRole('heading', { name: 'People', exact: true })).toBeFocused();
  });

  test('without a button when trying again can\'t help', async ({ page }) => {
    await open(page, { fail: { members: 'key_refused' } });
    await expect(box(page)).toContainText("People didn't load");
    await expect(box(page).getByRole('button')).toHaveCount(0);
    await expect(box(page)).not.toContainText('Try again');
  });
});

/** Sideways scroll, what is cut, small targets, weak text and weak edges, on the page or in the window on top. */
function findProblems(isPhone) {
  const { isSeen, place, root, see, worst } = window.lhLook;
  const found = [];
  const page = document.documentElement;
  if (page.scrollWidth > page.clientWidth) found.push(`the page is ${page.scrollWidth} of ${page.clientWidth}`);
  const top = root() === document.body ? [document.querySelector('#b-people'), document.querySelector('#pp-toast')].filter(Boolean) : [root()];
  for (const el of top.flatMap((one) => [one, ...one.querySelectorAll('*')])) {
    if (!isSeen(el) || el.closest('svg')) continue;
    if (el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).display !== 'inline') found.push(`too wide: ${place(el)}`);
    if (isPhone && el.matches('button:not(:disabled),input') && el.getBoundingClientRect().height < 44) found.push(`small: ${place(el)}`);
    el.scrollIntoView({ block: 'center' });
    const color = getComputedStyle(el).color;
    const hasText = [...el.childNodes].some((node) => node.nodeType === 3 && node.data.trim());
    if (hasText || el.matches('input')) {
      const text = worst(see(el, [color]));
      if (text.ratio < 4.5) found.push(`text ${text.ratio}, ${text.colors}: ${place(el)}`);
    }
    if (el.matches('input')) {
      const edge = worst(see(el, [getComputedStyle(el).borderTopColor], { isOutside: true }));
      if (edge.ratio < 3) found.push(`edge ${edge.ratio}, ${edge.colors}: ${place(el)}`);
      // What is typed never runs under the unit that stands in the field.
      const unit = el.parentElement.querySelector('.pp-in-unit');
      if (unit && isSeen(unit)) {
        const room = unit.getBoundingClientRect().left - el.getBoundingClientRect().left - parseFloat(getComputedStyle(el).paddingLeft);
        if (room < 28) found.push(`no room for the number: ${Math.round(room)}`);
      }
    }
  }
  return found;
}

test.describe('People: every state fits and can be seen, dark and light', () => {
  const STATES = {
    'a wrong value': async (page) => {
      await row(page, 'Tessa Holt').click();
      await field(page, 'Tessa Holt', 'Leave').fill('400');
      await field(page, 'Tessa Holt', 'Leave').press('Tab');
    },
    saved: async (page) => {
      await row(page, 'Nour Salem').click();
      await field(page, 'Nour Salem', 'Leave').fill('365');
      await field(page, 'Nour Salem', 'Leave').press('Enter');
      await expect(sign(page)).toHaveText('Saved');
      await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 500); // so that the sign stays
    },
    adding: (page) => button(page, 'Add person').click(),
    'nobody found': async (page) => {
      await button(page, 'Add person').click();
      await dialog(page).getByRole('searchbox').fill('zzz');
    },
    removed: async (page) => {
      await row(page, 'Felix Grant').click();
      await button(page, 'Remove from team').click();
      await toast(page).hover(); // so that it stays
    },
  };
  for (const width of [360, 390, 820, 1100, 1440]) {
    for (const [name, act] of Object.entries(STATES)) {
      test(`${name}, ${width}`, async ({ page }) => {
        await open(page, { size: { width, height: 900 } });
        await act(page);
        await addLook(page);
        for (const mode of ['dark', 'light']) {
          await page.evaluate((value) => { document.documentElement.dataset.mode = value; }, mode);
          await page.evaluate(() => document.getAnimations().filter((one) => one instanceof CSSTransition).forEach((one) => one.finish()));
          expect.soft(await page.evaluate(findProblems, width <= 640), mode).toEqual([]);
        }
      });
    }
  }

  test('the focus is seen on every control, and nothing moves for who asked for less motion', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await open(page);
    await row(page, 'Nour Salem').press('Enter'); // no pointer: Firefox then hides the outline of what gets the focus
    await expect(editor(page, 'Nour Salem')).toBeVisible();
    const controls = box(page).locator('button, input');
    for (let i = 0; i < (await controls.count()); i += 1) {
      await page.keyboard.press('Shift'); // the focus of a keyboard, not of a pointer
      await controls.nth(i).focus();
      const outline = await controls.nth(i).evaluate((el) => `${getComputedStyle(el).outlineStyle} ${getComputedStyle(el).outlineWidth}`);
      expect(outline).toBe('solid 2px');
    }
    const moves = await box(page).evaluate((el) => [...el.querySelectorAll('*')].filter((one) => parseFloat(getComputedStyle(one).transitionDuration) > 0).length);
    expect(moves).toBe(0);
  });
});
