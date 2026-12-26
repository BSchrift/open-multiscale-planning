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

/** Each Mac test's app, by its page, for what only the app can do, such as choosing from macOS's own menu. */
const apps = new WeakMap<Page, ElectronApplication>();

/** The Mac test's app behind a page, for a spec that checks what the main process did. Undefined in the browser. */
export const macApp = (page: Page): ElectronApplication | undefined => apps.get(page);

/**
 * The item the next menu the Mac app draws as macOS's own will choose, by its label, since a test can't click that menu.
 * In the browser, the app's own menu is drawn on the page instead, and this does nothing.
 */
export async function chooseFromMenu(page: Page, label: string) {
  await apps.get(page)?.evaluate((_, l) => void ((globalThis as { menuChoice?: string | null }).menuChoice = l), label);
}

/** What the last menu the Mac app drew as macOS's own held: each item's label, a submenu as its label and items, '-' a separator. */
export async function menuShown(page: Page): Promise<unknown[] | undefined> {
  return apps.get(page)?.evaluate(() => (globalThis as { menuShown?: unknown[] }).menuShown);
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
    await app.evaluate(({ Menu, Notification, shell }) => {
      const g = globalThis as { menuChoice?: string | null; menuShown?: unknown[]; browserUrls?: string[] };
      // Stands in for macOS's menu: it keeps what it was asked to draw, then chooses the item chooseFromMenu named, once,
      // else closes with no choice.
      Menu.prototype.popup = function (this: Electron.Menu, options?: Electron.PopupOptions) {
        const said = (items: Electron.MenuItem[]): unknown[] => items.map((i) => (i.type === 'separator' ? '-' : i.submenu ? { [i.label]: said(i.submenu.items) } : i.label));
        g.menuShown = said(this.items);
        const label = g.menuChoice;
        g.menuChoice = null;
        this.items.flatMap((i) => [i, ...(i.submenu?.items ?? [])]).find((i) => i.label === label)?.click();
        options?.callback?.();
      };
      // A link the app hands to the system's browser is kept for the test rather than opened on this computer, and a
      // reminder isn't shown on its screen: desktop.spec.ts checks both reach macOS.
      g.browserUrls = [];
      shell.openExternal = async (url: string) => void g.browserUrls!.push(url);
      Notification.prototype.show = () => undefined;
    });
    // The window's own size stands in for a browser context's viewport, set and read as the specs do, rather than an
    // emulated one. It can't go below the app's smallest, 900 by 600. A size the screen can't hold, as a laptop's can't
    // hold 1000 tall, is emulated over the largest window it can, so a spec runs the same on any Mac; CI's screen holds
    // every size the specs ask for.
    let size = viewport;
    let emulated = false;
    const emulate = page.setViewportSize.bind(page);
    page.viewportSize = () => size;
    page.setViewportSize = async (next) => {
      if (next.width < 900 || next.height < 600) throw new Error(`The Mac app's window is never smaller than 900 by 600, so not ${next.width} by ${next.height}`);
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

/** A page coming in or a page left, while the screen changes: pages slide as it does (app/motion.ts). */
const sliding = (page: Page) => page.locator('.pane[data-enter], .pane[data-leave]').first();

/**
 * Every click, and every check that waits, holds until a change of screen has come to rest. Playwright presses a button
 * once two frames in a row draw it in one place, which on a busy machine it can be part way across the screen, so the
 * press landed beside it. A read that doesn't wait, such as boundingBox, still needs seed.ts's screenStill first.
 */
export const test = (onMac ? (mac as unknown as typeof base) : base).extend<{ blur: boolean }>({
  blur: [false, { option: true }],
  page: async ({ page, blur }, use) => {
    // As with the iPhone's Reduce Transparency on, which keeps the ground solid under the phone's tab bar. WebKit on Linux
    // draws the blur there without a graphics card, which took a third longer over every phone test. tab-bar.spec.ts has
    // the blur.
    if (!blur) await page.addInitScript(() => addEventListener('DOMContentLoaded', () => document.documentElement.toggleAttribute('data-solid', true)));
    await page.addLocatorHandler(sliding(page), async () => {});
    await use(page);
  },
});

/** Lets a test press and check a page while it slides, for one about the slide itself or about taps in quick succession. */
export const actMidSlide = (page: Page) => page.removeLocatorHandler(sliding(page));

export { expect };
