import { defineConfig, devices } from '@playwright/test';
import { assertInstalled } from './scripts/installed';

// A node_modules behind package-lock.json stops the run here, saying so, rather than failing tests as if the app had.
assertInstalled(import.meta.dirname);

// Screens run against the browser build: its database is on OPFS in desktop Chromium, and in memory and IndexedDB in
// phone WebKit, whose ephemeral contexts have no OPFS. storage.spec.ts opens a profile on disk to reach OPFS in both.
// Each test gets a fresh browser context, so it starts from an empty, first-run app.
// E2E_PORT gives a run its own dev server, so runs side by side don't share one.
const port = Number(process.env.E2E_PORT) || 5183;
export default defineConfig({
  testDir: 'e2e',
  // Those sign in to a backend, check a deployment, need two builds or a seeded five-year account, or time the app, and
  // run from their own configs. Proposed specs fail by design until the owner decides on the behaviour they describe.
  testIgnore: ['**/e2e/stack/**', '**/e2e/deployed/**', '**/e2e/compat/**', '**/e2e/history/**', '**/e2e/perf/**', '**/e2e/proposed/**'],
  fullyParallel: true,
  // The reference page's screenshots are drawn on Linux, as CI runs, so other systems skip comparing them.
  ignoreSnapshots: !process.env.CI && process.platform !== 'linux',
  // CI also writes an HTML report, which it keeps when a run fails.
  reporter: process.env.CI ? [['line'], ['html', { open: 'never' }]] : 'line',
  use: { baseURL: `http://localhost:${port}`, trace: 'retain-on-failure' },
  webServer: {
    command: `npx vite --port ${port} --strictPort`,
    // Not watching the files, so an edit during a run can't change the pages under a test (vite.config.ts).
    env: { E2E_DEV_SERVER: '1' },
    url: `http://localhost:${port}`,
    reuseExistingServer: true,
  },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'], viewport: { width: 1360, height: 1000 } } },
    { name: 'phone', use: { ...devices['iPhone 13'], viewport: { width: 390, height: 844 } } },
  ],
});
