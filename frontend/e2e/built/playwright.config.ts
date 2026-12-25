import { defineConfig } from '@playwright/test';
import browser from '../../playwright.config';

// The motion spec, and Process's swipe, at phone size against a production build, as the web app and the iPhone app ship, rather than the dev
// server the rest of the browser specs run on: a build rewrites the stylesheets, 200ms as .2s among them, and code that
// read a duration without its unit drew nothing anyone could see there, while every spec passed. The Mac app's run of the
// screens (electron/playwright.config.ts) covers a build at desktop size. --mode e2e is the release build plus the hooks
// the specs seed records through (src/main.tsx).
const port = Number(process.env.E2E_PORT) || 5184;
const out = '.vite/e2e';

export default defineConfig({
  ...browser,
  testDir: '..',
  testMatch: ['motion.spec.ts', 'process-swipe.spec.ts'],
  outputDir: '../../test-results/built',
  use: { ...browser.use, baseURL: `http://localhost:${port}` },
  webServer: {
    command: `npx vite build --mode e2e --outDir ${out} --emptyOutDir --logLevel warn && npx vite preview --outDir ${out} --port ${port} --strictPort`,
    cwd: '../..',
    url: `http://localhost:${port}`,
    // Never a dev server that happens to be on the port.
    reuseExistingServer: false,
  },
  projects: browser.projects!.filter((p) => p.name === 'phone'),
});
