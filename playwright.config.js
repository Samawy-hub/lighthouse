import { createHash } from 'node:crypto';
import { defineConfig, devices } from '@playwright/test';

// Each working copy gets its own port, so several can run their tests at the same time.
const port = 4200 + (createHash('sha256').update(process.cwd().toLowerCase()).digest().readUInt16BE(0) % 800);

const BROWSERS = {
  chromium: devices['Desktop Chrome'],
  // In WebKit a request that goes through the service worker never reaches page.route, so not the fake API either.
  webkit: { ...devices['Desktop Safari'], serviceWorkers: 'block' },
  firefox: devices['Desktop Firefox'],
};

// LH_BROWSERS=chromium (a comma list) is for a machine that doesn't have the others.
const names = (process.env.LH_BROWSERS || Object.keys(BROWSERS).join(',')).split(',').map((name) => name.trim());
const unknown = names.filter((name) => !BROWSERS[name]);
if (unknown.length) throw new Error(`LH_BROWSERS: not a browser: ${unknown.join(', ')}`);

export default defineConfig({
  testDir: './tests/app',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  workers: process.env.CI ? 1 : 2,
  reporter: [
    ['html', { open: 'never' }],
    ['list'],
  ],
  use: {
    baseURL: `http://127.0.0.1:${port}`, // not localhost: Firefox tries ::1 too, and is sometimes refused there
    timezoneId: 'Africa/Cairo',
    reducedMotion: 'reduce',
    trace: 'on-first-retry',
    screenshot: 'only-on-failure',
    video: 'on-first-retry',
  },
  projects: names.map((name) => ({ name, use: { ...BROWSERS[name] } })),
  webServer: {
    command: `npm run build && npx vite preview --host 127.0.0.1 --port ${port} --strictPort`,
    url: `http://127.0.0.1:${port}`,
    reuseExistingServer: false,
    timeout: 120 * 1000,
  },
  timeout: 30000,
  expect: {
    timeout: 5000,
  },
});
