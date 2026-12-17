/**
 * Audit screenshots (v2 Phase 1.6) — not part of the Phase Gate.
 *
 * Captures the main screens at 375 / 768 / 1440 px in both themes, using
 * fictional mock data. Output: docs/audit-screens/ (git-ignored).
 *
 * Run: npx playwright test tests/audit/screens.spec.js
 */
import { test } from '@playwright/test';
import path from 'path';
import {
  setupMockApp,
  switchView,
  clickMember,
  closeModal,
  openSettingsModal,
  VIEWPORTS,
} from '../fixtures/test-setup.js';
import { MOCK_SETTINGS } from '../fixtures/mock-data.js';

const OUT = path.join(process.cwd(), 'docs', 'audit-screens');
const SIZES = { mobile: VIEWPORTS.MOBILE, tablet: VIEWPORTS.TABLET, desktop: VIEWPORTS.DESKTOP };
const THEMES = ['trueBlack', 'noirGlass'];

for (const theme of THEMES) {
  for (const [sizeName, viewport] of Object.entries(SIZES)) {
    test(`screens ${theme} ${sizeName}`, async ({ page }) => {
      test.setTimeout(90_000);
      await page.setViewportSize(viewport);
      const settings = structuredClone(MOCK_SETTINGS.DEFAULT);
      settings.display = { ...(settings.display || {}), theme };
      await setupMockApp(page, { settings });
      const shot = (name) => page.screenshot({
        path: path.join(OUT, `${sizeName}-${theme}-${name}.png`),
        fullPage: true,
      });

      await shot('01-dashboard-grid');

      await switchView(page, 'list');
      await shot('02-dashboard-list');
      await switchView(page, 'grid');

      await clickMember(page, 'Dalia Ismail');
      await page.waitForTimeout(600);
      await shot('03-member-modal');
      await closeModal(page);

      await openSettingsModal(page).catch(() => {});
      await page.waitForTimeout(400);
      await shot('04-settings');
      await closeModal(page);

      const leavesTab = page.getByRole('button', { name: /leave/i }).first();
      if (await leavesTab.isVisible({ timeout: 1500 }).catch(() => false)) {
        await leavesTab.click();
        await page.waitForTimeout(600);
        await shot('05-leaves');
      }
    });
  }
}
