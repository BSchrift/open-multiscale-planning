// Where a shared spec runs: the browser build by default, or the Mac app when E2E_PLATFORM is mac, which
// electron/playwright.config.ts sets for the specs it shares with the browser. On the Mac, each test gets the real app
// on a data folder of its own, so it starts at first-run setup as a browser context does. Every shared spec takes test
// and expect from here, so the same file runs in both.

import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { _electron as electron, expect, test as base } from '@playwright/test';
import type { ElectronApplication, Locator, Page, TestInfo } from '@playwright/test';

export const onMac = process.env.E2E_PLATFORM === 'mac';

/** The app's home page: the dev server's root in the browser, the app's own scheme on the Mac. */
export const home = onMac ? 'multiscale-app://app/' : '/';

// Always the unpackaged app: the packaged one has its inspector fuse off, so Playwright can't attach to it.
const ROOT = join(import.meta.dirname, '..');
const KEYCHAIN = process.platform === 'linux' ? ['-r', join(import.meta.dirname, '../electron/e2e/linux-keychain.cjs')] : [];

/** Each Mac test's app, by its page, for what only the app can do, such as resizing its window. */
const apps = new WeakMap<Page, ElectronApplication>();

/** The Mac test's app behind a page, for a spec that checks what the main process did. Undefined in the browser. */
export const macApp = (page: Page): ElectronApplication | undefined => apps.get(page);

/**
 * Opens the app's own Capture from the keyboard: its shortcut in the browser. In the Mac app that shortcut opens the panel,
 * so there it's the sidebar's button.
 */
export async function pressCaptureKey(page: Page) {
  if (!apps.has(page)) return page.keyboard.press('Shift+Meta+Space');
  await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'Capture' }).press('Enter');
}

/**
 * The capture shortcut, pressed with the app in front. On the Mac, macOS hands it to the main process, which a test can't
 * press, so this sends what the press sends there, once the page listens for it.
 */
export async function pressCaptureKey(page: Page) {
  const app = apps.get(page);
  if (!app) return page.keyboard.press('Shift+Meta+Space');
  await expect.poll(() => app.evaluate(({ Menu }) => Menu.getApplicationMenu()?.getMenuItemById('capture')?.enabled)).toBe(true);
  await app.evaluate(({ app: a, BrowserWindow }) => {
    // In front, as macOS would say: a test can't count on taking the keyboard from whatever else is open.
    BrowserWindow.getAllWindows().find((w) => !w.webContents.getURL().endsWith('capture.html'))!.isFocused = () => true;
    a.emit('capture-key');
  });
}

/** The addresses the Mac app handed to the system's browser, in order. */
export async function openedInBrowser(page: Page): Promise<string[]> {
  return (await apps.get(page)?.evaluate(() => (globalThis as { browserUrls?: string[] }).browserUrls ?? [])) ?? [];
}

/**
 * Clicks a link that opens outside the app: in the browser, a new tab, which this returns; in the Mac app, the system's
 * browser, which the test stands in for, so this checks the link's address reached it.
 */
export async function opensOutside(page: Page, link: Locator): Promise<Page | undefined> {
  if (!apps.has(page)) {
    const opened = page.waitForEvent('popup');
    await link.click();
    return opened;
  }
  const href = await link.getAttribute('href');
  await link.click();
  await expect.poll(() => openedInBrowser(page)).toContain(href);
  return undefined;
}

/**
 * Clicks what downloads a file and returns the file's name and text. Electron asks where with a save dialog, which a test
 * can't answer, so in the Mac app the test sets the place, as the person would pick it.
 */
export async function downloads(page: Page, click: () => Promise<void>, info: TestInfo): Promise<{ name: string; text: string }> {
  const app = apps.get(page);
  if (!app) {
    const [download] = await Promise.all([page.waitForEvent('download'), click()]);
    return { name: download.suggestedFilename(), text: readFileSync((await download.path())!, 'utf8') };
  }
  const path = info.outputPath('download');
  const saved = app.evaluate(
    ({ session }, to) =>
      new Promise<string>((resolve) => {
        session.defaultSession.once('will-download', (_event, item) => {
          item.setSavePath(to);
          item.once('done', () => resolve(item.getFilename()));
        });
      }),
    path,
  );
  await click();
  return { name: await saved, text: readFileSync(path, 'utf8') };
}

/**
 * Waits for the Mac app's hidden capture window, which the app makes once its main page is up, to load. page.clock
 * reaches every window, so a clock installed before then misses it, or throws if the window turns up part way through.
 * Every launch that might install a clock waits on this first.
 */
export async function captureLoaded(app: ElectronApplication) {
  await expect.poll(() => app.windows().some((w) => w.url().endsWith('capture.html'))).toBe(true);
  await app.windows().find((w) => w.url().endsWith('capture.html'))!.waitForLoadState();
}

const mac = base.extend<{ electronApp: ElectronApplication }>({
  // The test's time zone, colour scheme and locale reach the app as they reach a browser context.
  electronApp: async ({ timezoneId, colorScheme, locale }, use, info) => {
    const dir = mkdtempSync(join(tmpdir(), 'multiscale-e2e-'));
    // A packaged app registers itself as a login item on first run, which a test shouldn't do to this Mac.
    writeFileSync(join(dir, 'login-item-set'), '');
    const app = await electron.launch({
      // The mock keychain keeps an unattended run from stopping at a keychain prompt. Linux has none, see linux-keychain.cjs.
      args: [...KEYCHAIN, ROOT, `--user-data-dir=${dir}`, '--use-mock-keychain'],
      env: { ...process.env, ELECTRON_RUN_AS_NODE: '', ...(timezoneId ? { TZ: timezoneId } : {}) },
      // The capture window's policy has no eval, which page.clock needs in every window. desktop.spec.ts checks the
      // policy itself, without this.
      bypassCSP: true,
      ...(timezoneId ? { timezoneId } : {}),
      ...(colorScheme ? { colorScheme } : {}),
      ...(locale ? { locale } : {}),
    });
    await app.context().tracing.start({ screenshots: true, snapshots: true });
    await use(app);
    // As the browser's trace: retain-on-failure keeps it.
    const failed = info.status !== info.expectedStatus;
    await app.context().tracing.stop(failed ? { path: info.outputPath('trace.zip') } : {});
    // A test can end with an editor's changes not saved, on which quitting asks first, as desktop.spec.ts checks. Here
    // it quits anyway, as the e2e build's stand-in for that dialog answers.
    await app.evaluate(() => void (process.env.MULTISCALE_E2E_ANSWER = '1'));
    await app.close();
    rmSync(dir, { recursive: true, force: true });
  },
  context: async ({ electronApp }, use) => {
    await use(electronApp.context());
  },
  page: async ({ electronApp, viewport, baseURL }, use) => {
    const app = electronApp;
    const page = await app.firstWindow();
    apps.set(page, app);
    // Nothing touches the app until its window is up, with its first frame on screen, which has an entry of its own. On a
    // machine that hasn't run it yet, the page can be ready seconds before Chromium draws, and no animation starts until
    // then, so none ends. And the first call into the main process, made while the window makes its first request, can
    // leave it on Chromium's error page (electron/e2e/offline.spec.ts).
    await page.waitForFunction(() => document.getElementById('root')?.childElementCount && performance.getEntriesByName('first-contentful-paint').length);
    // A size set before the app shows its window is cut to the screen's as it shows.
    await app.evaluate(({ BrowserWindow }) => {
      const main = BrowserWindow.getAllWindows().find((w) => !w.webContents.getURL().endsWith('capture.html'))!;
      return main.isVisible() ? undefined : new Promise<void>((resolve) => main.once('show', () => resolve()));
    });
    await app.evaluate(({ Notification, shell }) => {
      const g = globalThis as { browserUrls?: string[] };
      // A link the app hands to the system's browser is kept for the test rather than opened on this computer, and a
      // reminder isn't shown on its screen: desktop.spec.ts checks both reach macOS.
      g.browserUrls = [];
      shell.openExternal = async (url: string) => void g.browserUrls!.push(url);
      Notification.prototype.show = () => undefined;
    });
    // The window's own size stands in for a browser context's viewport, set and read as the specs do, rather than an
    // emulated one. It can't go below the app's smallest, 720 by 600. A size the screen can't hold, as a laptop's can't
    // hold 1000 tall, is emulated over the largest window it can, so a spec runs the same on any Mac; CI's screen holds
    // every size the specs ask for.
    let size = viewport;
    let emulated = false;
    const emulate = page.setViewportSize.bind(page);
    page.viewportSize = () => size;
    page.setViewportSize = async (next) => {
      if (next.width < 720 || next.height < 600) throw new Error(`The Mac app's window is never smaller than 720 by 600, so not ${next.width} by ${next.height}`);
      const { took, zoom } = await app.evaluate(({ BrowserWindow }, { width, height }) => {
        const main = BrowserWindow.getAllWindows().find((w) => !w.webContents.getURL().endsWith('capture.html'))!;
        main.setContentSize(width, height);
        return { took: main.getContentSize(), zoom: main.webContents.getZoomFactor() };
      }, next);
      if (emulated || took[0] !== next.width || took[1] !== next.height) {
        await emulate(next);
        emulated = true;
      }
      // In CSS pixels, which a zoom from the View menu makes larger.
      const shown = () => page.evaluate((z) => [Math.round(innerWidth * z), Math.round(innerHeight * z)], zoom);
      await expect.poll(shown, { message: 'the window took the size' }).toEqual([next.width, next.height]);
      size = next;
    };
    if (viewport) await page.setViewportSize(viewport);
    // Electron takes no baseURL, so a relative address resolves against the project's here, as in a browser context.
    const goto = page.goto.bind(page);
    page.goto = (url, options) => goto(baseURL ? new URL(url, baseURL).href : url, options);
    await captureLoaded(app);
    await use(page);
  },
});

export const test = onMac ? (mac as unknown as typeof base) : base;
export { expect };
