import { defineConfig } from '@playwright/test';
import { join } from 'node:path';
import { assertInstalled } from '../scripts/installed';

// A node_modules behind package-lock.json stops the run here, saying so, rather than failing tests as if the app had.
assertInstalled(join(import.meta.dirname, '..'));

// The browser's specs, which take test from e2e/platform.ts, run on the Mac app from here. Workers read this file too.
process.env.E2E_PLATFORM = 'mac';

// One worker: the global shortcut belongs to whichever instance registered it first, which the mac project's checks
// need, and two apps on one display take the window focus from each other, which ends a drag part way. CI splits the
// desktop project across runners instead (.github/workflows/ci.yml).
export default defineConfig({
  outputDir: '../test-results/electron',
  workers: 1,
  // CI also writes an HTML report, which it keeps when a run fails: in frontend/playwright-report, where it looks.
  reporter: process.env.CI ? [['line'], ['html', { open: 'never', outputFolder: '../playwright-report' }]] : 'line',
  timeout: 60_000,
  // The app's own window size, unless a project sets one (e2e/platform.ts).
  use: { viewport: null },
  projects: [
    // The shell and what only the Mac app has: its windows, tray, shortcut, keychain and notifications.
    { name: 'mac', testDir: 'e2e' },
    // The browser's journeys, each from an empty first run through days and weeks of use, on the Mac app.
    { name: 'journeys', testDir: '../e2e/journeys' },
    // The browser's screen specs, at the browser's desktop size. Named desktop, so each spec takes the branches it takes
    // in the browser's desktop project. The ignored folders are the browser config's, and the journeys run above.
    {
      name: 'desktop',
      testDir: '../e2e',
      testIgnore: ['**/e2e/stack/**', '**/e2e/deployed/**', '**/e2e/compat/**', '**/e2e/history/**', '**/e2e/perf/**', '**/e2e/proposed/**', '**/e2e/journeys/**'],
      use: { viewport: { width: 1360, height: 1000 }, baseURL: 'multiscale-app://app/' },
    },
  ],
});
