import { createHash } from 'node:crypto';
import { defineConfig, devices } from '@playwright/test';

// Each working copy gets its own port, so several can run their tests at the same time.
const port = 4200 + (createHash('sha256').update(process.cwd().toLowerCase()).digest().readUInt16BE(0) % 800);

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
    baseURL: `http://localhost:${port}`,
    timezoneId: 'Africa/Cairo',
    reducedMotion: 'reduce',
    trace: 'on-first-retry',
    screenshot: 'only-on-failure',
    video: 'on-first-retry',
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
    },
  ],
  webServer: {
    command: `npm run build && npx vite preview --port ${port} --strictPort`,
    url: `http://localhost:${port}`,
    reuseExistingServer: false,
    timeout: 120 * 1000,
  },
  timeout: 30000,
  expect: {
    timeout: 5000,
  },
});
