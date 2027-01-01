// The apps' updater, in the page a browser can give it: the website never asks for its code, and an app whose page has
// gone wrong still takes the update that puts it right. The Mac app's side of the bridge is stood in for here; what the
// real one does with a release is electron/e2e/desktop.spec.ts's.

import type { Page } from '@playwright/test';
import { expect, onMac, test } from './platform';
import { openSeeded, settled } from './seed';

test.skip(onMac, 'the browser stands in for the app, to fail as it starts');

const FEED = 'https://release.example.test';
const CODE = '**/src/core/updates.ts*';
const FILE = 'a'.repeat(64);
const MANIFEST = JSON.stringify({ version: '0.2.0-bbbbbbb', build: 200, shell: { electron: 'e', ios: 'i' }, files: [{ path: 'index.html', sha256: FILE, size: 3 }] });

/** Opens the page as the Mac app does, with an update out, but with nothing behind its bridge except the updater's part. */
async function openApp(page: Page) {
  await page.route(`${FEED}/**`, (route) =>
    route.fulfill({
      headers: { 'access-control-allow-origin': '*' },
      ...(route.request().url().endsWith('/desktop/release.json') ? { json: { manifest: MANIFEST, signature: 'sig' } } : { body: '<p>' }),
    }),
  );
  await page.addInitScript((releaseUrl) => {
    const installed: unknown[] = [];
    Object.assign(window, {
      installed,
      multiscaleElectron: { updates: { staged: async () => null, rolledBack: async () => null, ready: () => {}, apply: async () => {}, install: async ({ manifest }: { manifest: string }) => void installed.push(manifest) } },
    });
    // Vite's dev server sets the build's config on the window.
    let config = {};
    Object.defineProperty(window, '__APP_CONFIG__', {
      get: () => config,
      set: (built: object) => (config = { ...built, releaseUrl, version: '0.1.0-aaaaaaa', build: 100, shell: { electron: 'e', ios: 'i' } }),
    });
  }, FEED);
  await page.clock.install();
  await page.goto('/');
}
const installed = (page: Page) => page.evaluate(() => (window as unknown as { installed: unknown[] }).installed);

test('the website never asks for the updater, whichever screen it opens', async ({ page }) => {
  const asked: string[] = [];
  page.on('request', (request) => asked.push(new URL(request.url()).pathname));
  await openSeeded(page);
  await settled(page);
  await page.evaluate(() => (window as unknown as { multiscaleLoadScreens(): Promise<void> }).multiscaleLoadScreens());
  expect(asked.filter((path) => /screens\/settings\/index/.test(path)).length).toBeGreaterThan(0);
  expect(asked.filter((path) => /core\/updates|release\.json/.test(path))).toEqual([]);
});

test("an app whose data doesn't open still takes an update", async ({ page }) => {
  await openApp(page);
  await expect(page.getByText("Couldn't open your data. Restart the app to try again.")).toBeVisible();
  expect(await installed(page)).toEqual([]);
  await page.clock.runFor(10_000);
  await expect.poll(() => installed(page)).toEqual([MANIFEST]);
});

test("an app whose page doesn't start at all still takes an update", async ({ page }) => {
  await page.route('/', async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, body: (await response.text()).replace('<div id="root"></div>', '') });
  });
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await openApp(page);
  await expect.poll(() => errors.length).toBeGreaterThan(0);
  await page.clock.runFor(10_000);
  await expect.poll(() => installed(page)).toEqual([MANIFEST]);
});

// Safari's engine, which the phone's run is in, never asks again for a file that failed in the same page.
test("an app whose updater doesn't load asks for its other copy, says so in the diagnostic log, and takes the update", async ({ page }) => {
  const asked: string[] = [];
  await page.route(CODE, (route) => {
    asked.push(new URL(route.request().url()).search);
    return asked.length === 1 ? route.abort() : route.continue();
  });
  await openApp(page);
  await expect.poll(() => asked).toEqual(['']);
  // Saved a second after it's said.
  await expect.poll(async () => (await page.clock.runFor(1_000), page.evaluate(() => localStorage.getItem('multiscale.diagnostic-log')))).toContain("The updater didn't load");
  await expect.poll(() => asked).toEqual(['', '?again']);
  await page.clock.runFor(10_000);
  await expect.poll(() => installed(page)).toEqual([MANIFEST]);
});
