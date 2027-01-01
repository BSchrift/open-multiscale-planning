// Drives the real app: real main process, real preload, real SQLite file. A launch with an empty folder is a first
// run, and a second launch on the same folder is a restart.

import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { _electron as electron, expect, test } from '@playwright/test';
import type { ElectronApplication, Page } from '@playwright/test';
import electronPath from 'electron';
import { captureLoaded } from '../../e2e/platform';
import { pastSetup } from '../../e2e/setup';
import type { CrashReport } from '../../src/core/crashes';
import type { ElectronBridge } from '../bridge';

declare global {
  var firedNotifications: Electron.Notification[];
  var closedNotifications: string[];
  var browserUrls: string[];
  var trayMenu: Electron.Menu;
  var poppedMenu: unknown;
  var poppedKeys: unknown;
  var menuChoice: string | null;
}

// Always the unpackaged app: the packaged one has its inspector fuse off, so Playwright can't attach to it.
const ROOT = join(import.meta.dirname, '../..');
const KEYCHAIN = process.platform === 'linux' ? ['-r', join(import.meta.dirname, 'linux-keychain.cjs')] : [];

let dataDir: string;
let app: ElectronApplication | undefined;

async function launch(env: Record<string, string> = {}, options: { bypassCSP?: boolean } = {}): Promise<{ app: ElectronApplication; page: Page }> {
  app = await electron.launch({
    // The mock keychain keeps an unattended run from stopping at a keychain prompt. Linux has none, see linux-keychain.cjs.
    args: [...KEYCHAIN, ROOT, `--user-data-dir=${dataDir}`, '--use-mock-keychain'],
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '', ...env },
    ...options,
  });
  const page = await app.firstWindow();
  await page.waitForFunction(() => document.getElementById('root')?.childElementCount);
  await captureLoaded(app);
  return { app, page };
}

const inbox = (page: Page) =>
  page.evaluate(() =>
    (window.multiscaleElectron as ElectronBridge).db.all("SELECT title FROM task WHERE kind = 'inbox'", []),
  );

const visibleWindows = (electronApp: ElectronApplication) =>
  electronApp.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().filter((w) => w.isVisible()).length);

/** The capture window, which the app makes hidden once its page is up. */
async function captureWindow(electronApp: ElectronApplication): Promise<Page> {
  await expect.poll(() => electronApp.windows().some((w) => w.url().endsWith('capture.html'))).toBe(true);
  await electronApp.evaluate(({ app: a }) => void a.emit('capture-shortcut'));
  return electronApp.windows().find((w) => w.url().endsWith('capture.html'))!;
}

test.beforeEach(() => {
  dataDir = mkdtempSync(join(tmpdir(), 'multiscale-e2e-'));
  // A packaged app registers itself as a login item on first run, which a test shouldn't do to this Mac.
  writeFileSync(join(dataDir, 'login-item-set'), '');
});

test.afterEach(async () => {
  await app?.close();
  app = undefined;
  rmSync(dataDir, { recursive: true, force: true });
});

test('launches to first-run setup with the page isolated from Node', async () => {
  const errors: string[] = [];
  const { page } = await launch();
  page.on('pageerror', (e) => errors.push(e.message));
  await expect(page.getByRole('heading', { name: 'Welcome' })).toBeVisible();
  expect(await page.evaluate(() => typeof (globalThis as { require?: unknown }).require)).toBe('undefined');
  expect(await page.evaluate(() => typeof (globalThis as { process?: unknown }).process)).toBe('undefined');
  expect(await page.evaluate(() => Object.keys(window.multiscaleElectron as object).includes('ipcRenderer'))).toBe(false);
  expect(new URL(page.url()).protocol).toBe('multiscale-app:');
  const csp = await page.evaluate(() => fetch(location.href).then((r) => r.headers.get('content-security-policy')));
  expect(csp).toContain("script-src 'self'");
  // Its SQL reaches only the app's own database, not another file.
  const attach = page.evaluate(() => (window.multiscaleElectron as ElectronBridge).db.exec("ATTACH DATABASE ':memory:' AS other"));
  await expect(attach).rejects.toThrow(/Bad SQL call/);
  // It uses nothing a browser asks permission for, so every request and check is refused.
  expect(await page.evaluate(() => Notification.requestPermission())).toBe('denied');
  expect(await page.evaluate(() => navigator.permissions.query({ name: 'geolocation' }).then((s) => s.state))).toBe('denied');
  expect(errors).toEqual([]);
});

test('runs a downloaded web bundle only when its signed release checks out', async () => {
  // The next build for this app's native code, written to the downloads folder with no signed release beside it.
  const info = JSON.parse(readFileSync(join(ROOT, 'dist', 'version.json'), 'utf8')) as { build: number };
  const dropped = join(dataDir, 'web', String(info.build + 1));
  mkdirSync(dropped, { recursive: true });
  writeFileSync(join(dropped, 'version.json'), JSON.stringify({ ...info, build: info.build + 1 }));
  // Its page says it started, which would end its trial, so only the check at launch keeps it from running.
  writeFileSync(join(dropped, 'index.html'), '<!doctype html><title>Dropped</title><script src="app.js" defer></script>');
  writeFileSync(join(dropped, 'app.js'), "multiscaleElectron.updates.ready(); document.body.innerHTML = '<div id=\"root\"><p>Dropped</p></div>';");
  const { page } = await launch();
  await expect(page.getByRole('heading', { name: 'Welcome' })).toBeVisible();
  expect(await page.title()).not.toBe('Dropped');
});

test('data survives a restart', async () => {
  let { app: first, page } = await launch();
  await pastSetup(page);
  await page.evaluate(() =>
    (window.multiscaleElectron as ElectronBridge).db.run("INSERT INTO meta (key, value) VALUES ('e2e', 'kept')", []),
  );
  await first.close();

  ({ page } = await launch());
  const rows = await page.evaluate(() =>
    (window.multiscaleElectron as ElectronBridge).db.all("SELECT value FROM meta WHERE key = 'e2e'", []),
  );
  expect(rows).toEqual([{ value: 'kept' }]);
  // Past setup, because that answer is in the database too.
  await expect(page.getByRole('heading', { name: 'Welcome' })).toBeHidden();
});

test('the shortcut opens a one-field window that saves to the Inbox, and it survives a restart', async () => {
  const { app: running, page } = await launch();
  // shortcut: registration is checked here; the OS key press itself isn't reachable from Playwright, so the test sends
  // the event the shortcut's callback sends. A real press is on the manual checklist.
  expect(await running.evaluate(({ globalShortcut }) => globalShortcut.isRegistered('Shift+Command+Space'))).toBe(true);
  // Loaded and hidden before the first press, which then only has to show it.
  await expect.poll(() => running.windows().length).toBe(2);
  expect(await running.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().filter((w) => w.isVisible()).length)).toBe(1);

  const capture = await captureWindow(running);
  const field = capture.getByRole('textbox', { name: 'Capture' });
  await expect(field).toBeFocused();
  // This window gets no database of its own.
  expect(await capture.evaluate(() => Object.keys((window as unknown as { multiscaleCapture: object }).multiscaleCapture))).toEqual(['save', 'open', 'dismiss']);
  expect(await capture.evaluate(() => 'multiscaleElectron' in window)).toBe(false);
  // Served by the app's own scheme, as the main page is, from a folder of its own, and its CSP still holds.
  expect(capture.url()).toBe('multiscale-app://capture/capture.html');
  expect(await capture.evaluate(() => document.styleSheets[0]?.cssRules.length)).toBeGreaterThan(0);
  const inlineRan = await capture.evaluate(() => {
    const script = Object.assign(document.createElement('script'), { textContent: 'window.inlineRan = true' });
    document.head.append(script);
    return 'inlineRan' in window;
  });
  expect(inlineRan).toBe(false);

  await field.fill('   ');
  await field.press('Enter');
  await expect(capture.getByRole('alert')).toBeHidden();
  expect(await inbox(page)).toEqual([]);

  await field.fill('Paint the fence');
  await field.press('Enter');
  await expect.poll(() => inbox(page)).toEqual([{ title: 'Paint the fence' }]);
  await expect.poll(() => running.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().filter((w) => w.isVisible()).length)).toBe(1);

  // Opens again with an empty field. Esc puts it away and keeps what was typed, which the next press brings back.
  await running.evaluate(({ app: a }) => void a.emit('capture-shortcut'));
  await expect(field).toHaveValue('');
  await field.fill('Half a thought');
  await field.press('Escape');
  await expect.poll(() => running.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().filter((w) => w.isVisible()).length)).toBe(1);
  await running.evaluate(({ app: a }) => void a.emit('capture-shortcut'));
  await expect(field).toHaveValue('Half a thought');
  await field.fill('');
  await field.press('Escape');

  const outbox = await page.evaluate(() =>
    (window.multiscaleElectron as ElectronBridge).db.all("SELECT field FROM outbox WHERE field = 'title'", []),
  );
  expect(outbox).toEqual([{ field: 'title' }]);

  await running.close();
  const again = await launch();
  expect(await inbox(again.page)).toEqual([{ title: 'Paint the fence' }]);
});

test("the capture shortcut opens the app's own Capture with its window in front, and the window's from anywhere else or over a dialog", async () => {
  const { app: running, page } = await launch();
  await expect.poll(() => running.windows().some((w) => w.url().endsWith('capture.html'))).toBe(true);
  const panel = running.windows().find((w) => w.url().endsWith('capture.html'))!.getByRole('textbox', { name: 'Capture' });
  // In front or not, as macOS would say: a test can't count on taking the keyboard from whatever else is open.
  const inFront = (on: boolean) => running.evaluate(({ BrowserWindow }, answer) => void (BrowserWindow.getAllWindows().find((w) => !w.webContents.getURL().endsWith('capture.html'))!.isFocused = () => answer), on);
  // As the global shortcut's callback does.
  const press = () => running.evaluate(({ app: a }) => void a.emit('capture-key'));
  const own = page.getByRole('dialog', { name: 'Capture', exact: true });
  // In setup there's no Capture to open yet.
  await inFront(true);
  await press();
  await expect(panel).toBeFocused();
  await panel.press('Escape');
  await pastSetup(page);

  await press();
  await expect(own.getByRole('combobox', { name: 'Capture to Inbox' })).toBeFocused();
  await expect.poll(() => running.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().filter((w) => w.isVisible()).length)).toBe(1);
  // Pressed again, it's already there.
  await press();
  await expect(own).toHaveCount(1);
  await page.keyboard.press('Escape');
  await expect(own).toHaveCount(0);

  await inFront(false);
  await press();
  await expect(panel).toBeFocused();
  await expect(own).toHaveCount(0);
  await panel.press('Escape');

  // Over a dialog, opening the app's own would close it and lose what's in it.
  await inFront(true);
  await page.keyboard.press('ControlOrMeta+k');
  const search = page.getByRole('dialog', { name: 'Search' });
  await expect(search).toBeVisible();
  await press();
  await expect(panel).toBeFocused();
  await expect(search).toBeVisible();
  await expect(own).toHaveCount(0);
});

test("⌥Enter in the capture window opens the app's own Capture on its words, with Make it a…'s list open, and saves nothing itself", async () => {
  const { app: running, page } = await launch();
  const capture = await captureWindow(running);
  const field = capture.getByRole('textbox', { name: 'Capture' });
  await field.fill('Repaint the hallway');
  // In setup there's no Capture to open yet: the window says so and keeps the words.
  await field.press('Alt+Enter');
  await expect(capture.getByRole('alert')).toHaveText("Couldn't open");
  await expect(field).toHaveValue('Repaint the hallway');
  await field.press('Escape');
  await pastSetup(page);
  await running.evaluate(({ app: a }) => void a.emit('capture-shortcut'));
  await field.press('Alt+Enter');
  const sheet = page.getByRole('dialog', { name: 'Capture', exact: true });
  await expect(sheet.getByRole('combobox', { name: 'Capture to Inbox' })).toHaveValue('Repaint the hallway');
  await expect(page.getByRole('menuitem', { name: 'Goal' })).toBeVisible();
  // The window has gone, and the app's own is in front.
  await expect.poll(() => running.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().filter((w) => w.isVisible()).map((w) => w.webContents.getURL().endsWith('capture.html')))).toEqual([false]);
  expect(await inbox(page)).toEqual([]);
  for (const key of ['ArrowUp', 'Enter', 'Enter']) await page.keyboard.press(key);
  await expect(page.locator('.toast')).toContainText('Added goal Repaint the hallway.');
  // Empty again for the next, with nothing typed it opens the same.
  await running.evaluate(({ app: a }) => void a.emit('capture-shortcut'));
  await expect(field).toHaveValue('');
  await field.press('Alt+Enter');
  await expect(page.getByRole('menuitem', { name: 'Goal' })).toBeVisible();
  await expect(sheet.getByRole('combobox', { name: 'Capture to Inbox' })).toHaveValue('');
});

test("a tag typed at the end of a capture window line becomes the task's tag when someone has it, and other #words stay", async () => {
  const { app: running, page } = await launch();
  // A note tagged #errands, so the tag is one someone has.
  await begin(page);
  await page.evaluate(async () => {
    const db = (window.multiscaleElectron as ElectronBridge).db;
    await db.run("INSERT INTO records (id, type, data, clocks) VALUES ('n1', 'memo', ?, '{}')", [JSON.stringify({ title: 'Shops on the high street', tags: ['errands'] })]);
    await db.exec('COMMIT');
  });
  const capture = await captureWindow(running);
  const field = capture.getByRole('textbox', { name: 'Capture' });
  await field.fill('Buy milk #Errands');
  await field.press('Enter');
  const tagged = () =>
    page.evaluate(() => (window.multiscaleElectron as ElectronBridge).db.all("SELECT title, tags FROM task WHERE kind = 'inbox' ORDER BY title", []));
  await expect.poll(tagged).toEqual([{ title: 'Buy milk', tags: '["errands"]' }]);

  await running.evaluate(({ app: a }) => void a.emit('capture-shortcut'));
  await field.fill('Post the parcel #town');
  await field.press('Enter');
  await expect.poll(tagged).toEqual([
    { title: 'Buy milk', tags: '["errands"]' },
    { title: 'Post the parcel #town', tags: null },
  ]);
});

test('a save that fails keeps the text and says so', async () => {
  const { app: running, page } = await launch();
  // In a transaction of its own, so the page's startup one can't end around the drop and undo it.
  await begin(page);
  await page.evaluate(async () => {
    const db = (window.multiscaleElectron as ElectronBridge).db;
    await db.run('DROP TABLE outbox', []);
    await db.exec('COMMIT');
  });
  const capture = await captureWindow(running);
  const field = capture.getByRole('textbox', { name: 'Capture' });
  await field.fill('Paint the fence');
  await field.press('Enter');
  await expect(capture.getByRole('alert')).toBeVisible();
  await expect(field).toHaveValue('Paint the fence');
});

/**
 * Begins a transaction on the page's connection. The page's startup may hold one of its own for a moment, and these
 * calls skip the queue the page's own work waits in, so this waits for the moment it ends.
 */
const begin = (page: Page) =>
  expect
    .poll(
      () =>
        page.evaluate(async () => {
          try {
            await (window.multiscaleElectron as ElectronBridge).db.exec('BEGIN IMMEDIATE');
            return true;
          } catch {
            return false;
          }
        }),
      { timeout: 5000 },
    )
    .toBe(true);

test('a page reloading mid-transaction leaves no open transaction behind', async () => {
  const { page } = await launch();
  await begin(page);
  await page.evaluate(() => (window.multiscaleElectron as ElectronBridge).db.run("INSERT INTO meta (key, value) VALUES ('half', 'done')", []));
  await page.reload();
  await page.waitForFunction(() => document.getElementById('root')?.childElementCount);
  // One the old page left open would never end.
  await begin(page);
  await page.evaluate(() => (window.multiscaleElectron as ElectronBridge).db.exec('COMMIT'));
  const rows = await page.evaluate(() => (window.multiscaleElectron as ElectronBridge).db.all("SELECT value FROM meta WHERE key = 'half'", []));
  expect(rows).toEqual([]);
});

test('a page that begins a transaction as it is replaced leaves none open for the next one', async () => {
  const { page } = await launch();
  // A page being replaced keeps running until the next one commits, after the navigation started: it can still begin
  // one then, as its own work would, and never end it.
  await page.evaluate(() =>
    addEventListener('pagehide', () => {
      const db = (window.multiscaleElectron as ElectronBridge).db;
      void db.exec('BEGIN IMMEDIATE').then(() => db.run("INSERT INTO meta (key, value) VALUES ('late', 'begun')", []));
    }),
  );
  await page.reload();
  await page.waitForFunction(() => document.getElementById('root')?.childElementCount);
  // Left open, it fails the new page's first sync, which then reads as signed in, so setup offers no Skip.
  await expect(page.getByRole('button', { name: 'Skip' })).toBeVisible();
  await begin(page);
  await page.evaluate(() => (window.multiscaleElectron as ElectronBridge).db.exec('COMMIT'));
  const rows = await page.evaluate(() => (window.multiscaleElectron as ElectronBridge).db.all("SELECT value FROM meta WHERE key = 'late'", []));
  expect(rows).toEqual([]);
});

test('tokens are stored encrypted and survive a restart', async () => {
  const { app: running, page } = await launch();
  await page.evaluate(() => (window.multiscaleElectron as ElectronBridge).tokens.set('auth.session', 'e2e-secret-value'));
  await running.close();
  expect(readFileSync(join(dataDir, 'tokens.json'), 'utf8')).not.toContain('e2e-secret-value');
  const again = await launch();
  expect(await again.page.evaluate(() => (window.multiscaleElectron as ElectronBridge).tokens.get('auth.session'))).toBe('e2e-secret-value');
});

test('a reminder fires from the main process, its action reaches the page, and the page can close it', async () => {
  const { app: running, page } = await launch();
  await running.evaluate(({ Notification }) => {
    globalThis.firedNotifications = [];
    globalThis.closedNotifications = [];
    // Shared by every notification, so the main process's own instances are recorded too.
    const shared = (new Notification({ title: '' }) as unknown as { __proto__: Electron.Notification }).__proto__;
    const show = shared.show;
    shared.show = function (this: Electron.Notification) {
      globalThis.firedNotifications.push(this);
      show.call(this);
    };
    const close = shared.close;
    shared.close = function (this: Electron.Notification) {
      globalThis.closedNotifications.push(this.title);
      close.call(this);
    };
  });
  const at = new Date(Date.now() + 500).toISOString();
  await page.evaluate(
    (reminderAt) => {
      const api = window.multiscaleElectron as ElectronBridge;
      (window as unknown as { responses: unknown[] }).responses = [];
      api.notifications.onResponse((r) => (window as unknown as { responses: unknown[] }).responses.push(r));
      return api.notifications.replaceAll([
        { id: 'r1', kind: 'block_start', block_id: 'b1', at: reminderAt, title: 'Paint the fence', actions: [{ id: 'start', title: 'Start' }] },
      ]);
    },
    at,
  );
  await expect
    .poll(() => running.evaluate(() => globalThis.firedNotifications.map((n) => n.title)))
    .toEqual(['Paint the fence']);
  expect(await page.evaluate(() => (window.multiscaleElectron as ElectronBridge).notifications.scheduled())).toEqual([]);

  await running.evaluate(() => void globalThis.firedNotifications[0]!.emit('action', {}, 0));
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { responses: unknown[] }).responses))
    .toEqual([{ reminder_id: 'r1', block_id: 'b1', action_id: 'start' }]);

  // As the page does once the reminder's block is answered, moved or deleted.
  expect(await running.evaluate(() => globalThis.closedNotifications)).toEqual([]);
  await page.evaluate(() => (window.multiscaleElectron as ElectronBridge).notifications.cancel(['r1']));
  expect(await running.evaluate(() => globalThis.closedNotifications)).toEqual(['Paint the fence']);
});

test('a heads-up shows with no buttons and a softer sound, and closes at the start it came before', async () => {
  const { app: running, page } = await launch();
  await running.evaluate(({ Notification }) => {
    globalThis.firedNotifications = [];
    globalThis.closedNotifications = [];
    const shared = (new Notification({ title: '' }) as unknown as { __proto__: Electron.Notification }).__proto__;
    const show = shared.show;
    shared.show = function (this: Electron.Notification) {
      globalThis.firedNotifications.push(this);
      show.call(this);
    };
    const close = shared.close;
    shared.close = function (this: Electron.Notification) {
      globalThis.closedNotifications.push(this.title);
      close.call(this);
    };
  });
  // As core/reminders.ts writes it: the block's name, then the time it starts.
  await page.evaluate(
    ([at, until]) =>
      (window.multiscaleElectron as ElectronBridge).notifications.replaceAll([
        { id: 'h1', kind: 'before_start', block_id: 'b1', at: at!, until, title: 'Write chapter one', body: 'Starts at 2pm', actions: [] },
      ]),
    [new Date(Date.now() + 500).toISOString(), new Date(Date.now() + 2500).toISOString()],
  );
  await expect
    .poll(() => running.evaluate(() => globalThis.firedNotifications.map((n) => [n.title, n.body, n.actions.length, n.sound])))
    .toEqual([['Write chapter one', 'Starts at 2pm', 0, 'Tink']]);
  expect(await running.evaluate(() => globalThis.closedNotifications)).toEqual([]);
  await expect.poll(() => running.evaluate(() => globalThis.closedNotifications)).toEqual(['Write chapter one']);
});

test("a block's end reminder keeps Mark done off the button beside Close, and answering it leaves the window shut", async () => {
  const { app: running, page } = await launch();
  await running.evaluate(({ Notification }) => {
    globalThis.firedNotifications = [];
    const shared = (new Notification({ title: '' }) as unknown as { __proto__: Electron.Notification }).__proto__;
    const show = shared.show;
    shared.show = function (this: Electron.Notification) {
      globalThis.firedNotifications.push(this);
      show.call(this);
    };
  });
  await running.evaluate(({ BrowserWindow }) => BrowserWindow.fromId(1)!.close());
  await expect.poll(() => running.evaluate(({ BrowserWindow }) => BrowserWindow.fromId(1)!.isVisible())).toBe(false);
  // The end-of-block reminder as the page hands it over (core/reminders.ts: END_ACTIONS, whose order its unit test holds).
  await page.evaluate(
    (reminderAt) => {
      const api = window.multiscaleElectron as ElectronBridge;
      (window as unknown as { responses: unknown[] }).responses = [];
      api.notifications.onResponse((r) => (window as unknown as { responses: unknown[] }).responses.push(r));
      return api.notifications.replaceAll([
        {
          id: 'r1',
          kind: 'block_end',
          block_id: 'b1',
          at: reminderAt,
          title: 'Block ended',
          body: '1h spent. Is Paint the fence done?',
          actions: [
            { id: 'still_going', title: 'Still going' },
            { id: 'task_finished', title: 'Mark done' },
            { id: 'partly', title: 'Partly', opens_app: true },
            { id: 'not_done', title: 'Not done' },
          ],
        },
      ]);
    },
    new Date(Date.now() + 500).toISOString(),
  );
  await expect.poll(() => running.evaluate(() => globalThis.firedNotifications.length)).toBe(1);

  // macOS shows the first action as the button beside Close, and the rest in its menu.
  expect(await running.evaluate(() => globalThis.firedNotifications[0]!.actions.map((a) => a.text))).toEqual(['Still going', 'Mark done', 'Partly', 'Not done']);
  await running.evaluate(() => void globalThis.firedNotifications[0]!.emit('action', {}, 1));
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { responses: unknown[] }).responses))
    .toEqual([{ reminder_id: 'r1', block_id: 'b1', action_id: 'task_finished' }]);
  expect(await running.evaluate(({ BrowserWindow }) => BrowserWindow.fromId(1)!.isVisible())).toBe(false);
});

test('the page syncs when the computer wakes from sleep or its screen unlocks', async () => {
  const { app: running, page } = await launch();
  // Signed out, a sync fails at once and records why, so the record coming back shows that one ran.
  const syncError = () =>
    page.evaluate(() => (window.multiscaleElectron as ElectronBridge).db.all("SELECT value FROM meta WHERE key = 'last_sync_error'", []));
  await expect.poll(syncError).toEqual([{ value: 'sign_in_expired' }]);
  for (const event of ['resume', 'unlock-screen'] as const) {
    await page.evaluate(() => (window.multiscaleElectron as ElectronBridge).db.run("DELETE FROM meta WHERE key = 'last_sync_error'", []));
    await running.evaluate(({ powerMonitor }, name) => void powerMonitor.emit(name), event);
    await expect.poll(syncError, { message: event }).toEqual([{ value: 'sign_in_expired' }]);
  }
});

test('Edit › Find… opens Search, showing ⌘K, which the page takes and a text field keeps for a link', async () => {
  const { app: running, page } = await launch();
  await pastSetup(page);
  const find = await running.evaluate(({ Menu }) => {
    const item = Menu.getApplicationMenu()?.getMenuItemById('find');
    return item && { label: item.label, accelerator: item.accelerator, registered: item.registerAccelerator, menu: item.menu?.items.some((i) => i.role === 'copy') };
  });
  expect(find).toEqual({ label: 'Find…', accelerator: 'CmdOrCtrl+K', registered: false, menu: true });
  await running.evaluate(({ Menu }) => Menu.getApplicationMenu()?.getMenuItemById('find')?.click());
  const search = page.getByRole('dialog', { name: 'Search' });
  await expect(search).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(search).toHaveCount(0);
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+k' : 'Control+k');
  await expect(search).toBeVisible();
});

test('a sign-in return reaches the page, a foreign link does not, and links open only in the browser', async () => {
  const { app: running, page } = await launch();
  const scheme = (await page.evaluate(() => (window.multiscaleElectron as ElectronBridge).signInRedirectUri)).split('://')[0];
  await page.evaluate(() => {
    (window as unknown as { links: string[] }).links = [];
    (window.multiscaleElectron as ElectronBridge).onDeepLink((u) => (window as unknown as { links: string[] }).links.push(u));
  });
  for (const url of ['https://example.com/', `${scheme}://auth/callback?code=c`]) {
    await running.evaluate(({ app: a }, u) => void a.emit('open-url', { preventDefault: () => undefined }, u), url);
  }
  await expect.poll(() => page.evaluate(() => (window as unknown as { links: string[] }).links)).toEqual([`${scheme}://auth/callback?code=c`]);

  // The system browser is stood in for. A real one can outlive the app, as on Linux, where it keeps the app's output
  // open and so its close waiting.
  await running.evaluate(({ shell }) => {
    globalThis.browserUrls = [];
    shell.openExternal = async (url: string) => void globalThis.browserUrls.push(url);
  });
  await expect(page.evaluate(() => (window.multiscaleElectron as ElectronBridge).openExternal('file:///etc/passwd'))).rejects.toThrow();
  // A window.open goes to the browser, or to mail from a description's mailto: link, and a navigation goes nowhere.
  await page.evaluate(() => void window.open('https://example.com/'));
  await page.evaluate(() => void window.open('mailto:sam@example.com'));
  await page.evaluate(() => void window.open('file:///etc/passwd'));
  await page.evaluate(() => void (location.href = 'https://example.com/'));
  await page.waitForTimeout(300);
  expect(new URL(page.url()).protocol).toBe('multiscale-app:');
  expect(await running.evaluate(() => globalThis.browserUrls)).toEqual(['https://example.com/', 'mailto:sam@example.com']);
  // This app's policy reaches attachments' storage, so the page offers photos.
  expect(await page.evaluate(() => (window.multiscaleElectron as ElectronBridge).attachments)).toBe(true);
  // The app's window and its hidden capture window, and nothing else.
  expect(running.windows().map((w) => new URL(w.url()).pathname.split('/').pop()).sort()).toEqual(['', 'capture.html']);
});

test("a right-click's menu: macOS draws the items the page gives, and the page hears which was chosen", async () => {
  const { app: running, page } = await launch();
  // Stands in for macOS's menu, which a test can't click: it keeps what it was asked to draw, then chooses the item
  // labelled menuChoice, if any, and closes.
  await running.evaluate(({ Menu }) => {
    Menu.prototype.popup = function (this: Electron.Menu, options?: Electron.PopupOptions) {
      const said = (items: Electron.MenuItem[]): unknown[] => items.map((i) => (i.type === 'separator' ? '-' : i.submenu ? { [i.label]: said(i.submenu.items) } : i.label));
      globalThis.poppedMenu = said(this.items);
      globalThis.poppedKeys = this.items.filter((i) => i.accelerator).map((i) => [i.label, i.accelerator, i.registerAccelerator]);
      this.items.flatMap((i) => [i, ...(i.submenu?.items ?? [])]).find((i) => i.label === globalThis.menuChoice)?.click();
      options?.callback?.();
    };
  });
  const choose = (label: string | null) => running.evaluate((_, l) => void (globalThis.menuChoice = l), label);
  const show = (items: unknown) => page.evaluate((i) => (window.multiscaleElectron as ElectronBridge).showMenu!(i as never), items);
  const menu = [{ id: 'done', label: 'Done' }, { type: 'separator' }, { id: 'move', label: 'Move to', submenu: [{ id: 'move:tomorrow', label: 'Tomorrow, 4pm' }] }];

  await choose('Tomorrow, 4pm');
  expect(await show(menu)).toBe('move:tomorrow');
  expect(await running.evaluate(() => globalThis.poppedMenu)).toEqual(['Done', '-', { 'Move to': ['Tomorrow, 4pm'] }]);
  // Closed without a choice.
  await choose(null);
  expect(await show(menu)).toBeNull();
  // A choice's key shows in the menu, and isn't registered: the page handles it.
  await choose('Delete…');
  expect(await show([{ id: 'delete', label: 'Delete…', shortcut: 'Alt+D' }])).toBe('delete');
  expect(await running.evaluate(() => globalThis.poppedKeys)).toEqual([['Delete…', 'Alt+D', false]]);
  // Anything but labelled choices is refused before macOS sees it, such as an item with a role of its own.
  await expect(show([{ id: 'quit', label: 'Quit', role: 'quit' }])).rejects.toThrow(/Bad menu/);
});

test('closing the window keeps the app running in the tray, and it comes back', async () => {
  const { app: running, page } = await launch();
  // The app's window is the first one made; the capture window comes after it.
  await running.evaluate(({ BrowserWindow }) => BrowserWindow.fromId(1)!.close());
  await expect.poll(() => running.evaluate(({ BrowserWindow }) => BrowserWindow.fromId(1)!.isVisible())).toBe(false);
  await running.evaluate(({ app: a }) => void a.emit('activate'));
  await expect.poll(() => running.evaluate(({ BrowserWindow }) => BrowserWindow.fromId(1)!.isVisible())).toBe(true);
  expect(await page.evaluate(() => 1 + 1)).toBe(2);
});

// How telemetry knows the Mac app's own version (platform/electron.ts), on apps from before anything else said it.
test("the page's user agent holds the Mac app's version, before Chrome's", async () => {
  const { app: running, page } = await launch();
  const version = await running.evaluate(({ app: a }) => a.getVersion());
  expect(/\/(\S+) Chrome\//.exec(await page.evaluate(() => navigator.userAgent))?.[1]).toBe(version);
});

test("the page reads each process's CPU and idle wakeups and the power source, for telemetry, with the window closed too", async () => {
  const { app: running, page } = await launch();
  const sample = () => page.evaluate(() => (window.multiscaleElectron as ElectronBridge).energy!.sample());
  const first = await sample();
  // The GPU process isn't there on every machine.
  expect(first.processes!.map((p) => p.process)).toEqual(expect.arrayContaining(['main', 'renderer']));
  for (const p of first.processes!) {
    expect(p.cpuPercent).toBeGreaterThanOrEqual(0);
    expect(p.idleWakeupsPerSecond).toBeGreaterThanOrEqual(0);
  }
  expect(typeof first.power.charging).toBe('boolean');
  expect(['unknown', 'nominal', 'fair', 'serious', 'critical']).toContain(first.power.thermal);
  expect(first.windowVisible).toBe(true);
  await running.evaluate(({ BrowserWindow }) => BrowserWindow.fromId(1)!.close());
  await expect.poll(async () => (await sample()).windowVisible).toBe(false);
});


test('Appearance in Settings sets the native theme, the window background and quick capture, and the next launch keeps it', async () => {
  let { app: running, page } = await launch();
  const native = (electronApp: ElectronApplication) =>
    electronApp.evaluate(({ BrowserWindow, nativeTheme }) => ({
      source: nativeTheme.themeSource,
      background: BrowserWindow.fromId(1)!.getBackgroundColor().toLowerCase(),
    }));
  await pastSetup(page);
  await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'Settings' }).click();
  const appearance = page.getByRole('group', { name: 'Appearance' });
  expect((await native(running)).source).toBe('system');

  await appearance.getByRole('button', { name: 'Dark' }).click();
  await expect.poll(() => native(running)).toEqual({ source: 'dark', background: '#16130f' });
  await appearance.getByRole('button', { name: 'Light' }).click();
  await expect.poll(() => native(running)).toEqual({ source: 'light', background: '#efece8' });
  await appearance.getByRole('button', { name: 'Dark' }).click();
  await expect.poll(() => native(running)).toEqual({ source: 'dark', background: '#16130f' });
  // Read while it's hidden, as it is until its shortcut: what it says when a save fails is all that Blue changes there.
  // Playwright has each page in light unless told to leave it to the app.
  const failing = async (electronApp: ElectronApplication) => {
    const capture = electronApp.windows().find((w) => w.url().endsWith('capture.html'));
    await capture?.emulateMedia({ colorScheme: null });
    return capture?.locator('[data-problem]').evaluate((e) => getComputedStyle(e).color);
  };
  await expect.poll(() => failing(running)).toBe('rgb(248, 149, 157)');
  await page.getByRole('group', { name: 'Colors' }).getByRole('button', { name: 'Blue' }).click();
  await expect.poll(() => failing(running)).toBe('rgb(249, 150, 144)');
  await running.close();

  ({ app: running, page } = await launch());
  await expect.poll(() => native(running)).toEqual({ source: 'dark', background: '#16130f' });
  expect(await page.evaluate(() => ({ ...document.documentElement.dataset }))).toMatchObject({ theme: 'dark', colors: 'blue' });
  await expect.poll(() => failing(running)).toBe('rgb(249, 150, 144)');
});

test("Export diagnostic log in Settings saves the file where it's put, as a download Electron asks about", async () => {
  const { app: running, page } = await launch();
  await pastSetup(page);
  const saveTo = join(dataDir, 'diagnostics.json');
  // Electron asks where with a save dialog for any download whose place the app doesn't set. A test can't answer a
  // native dialog, so it sets the place, as the person would pick it.
  const saved = running.evaluate(
    ({ session }, path) =>
      new Promise<string>((resolve) => {
        session.defaultSession.once('will-download', (_event, item) => {
          item.setSavePath(path);
          item.once('done', (_done, state) => resolve(`${item.getFilename()} ${state}`));
        });
      }),
    saveTo,
  );
  await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'Settings' }).click();
  await page.getByRole('region', { name: 'Diagnostics' }).getByRole('button', { name: 'Export diagnostic log' }).click();
  expect(await saved).toMatch(/^multiscale-diagnostics-\d{4}-\d{2}-\d{2}\.json completed$/);
  const file = JSON.parse(readFileSync(saveTo, 'utf8'));
  expect(file).toMatchObject({ file: 'multiscale-diagnostic-log', device: { platform: 'electron', database: 'better-sqlite3 in the main process' } });
  expect(file.entries).toContainEqual(expect.objectContaining({ source: 'app', message: expect.stringMatching(/^Started version /) }));
});

test('a new capture shortcut from Settings replaces the old one, shows in the tray menu, and a restart keeps it', async () => {
  let { app: running, page } = await launch();
  await pastSetup(page);
  // The tray's menu is made again for a new shortcut: kept here so the test can read and click it as the menu bar would.
  await running.evaluate(({ Tray }) => {
    const set = Tray.prototype.setContextMenu;
    Tray.prototype.setContextMenu = function (this: Electron.Tray, menu: Electron.Menu) {
      globalThis.trayMenu = menu;
      set.call(this, menu);
    };
  });
  const registered = (electronApp: ElectronApplication) =>
    electronApp.evaluate(({ globalShortcut }) => [globalShortcut.isRegistered('Control+Alt+Shift+K'), globalShortcut.isRegistered('Shift+Command+Space')]);
  const settings = async () => {
    await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'Settings' }).click();
    return page.getByRole('region', { name: 'Capture shortcut' });
  };

  let section = await settings();
  await expect(section.getByText('Opens capture from anywhere: ⇧⌘Space')).toBeVisible();
  await section.getByRole('button', { name: 'Change' }).click();
  // Escape leaves it as it was.
  await section.getByRole('button', { name: 'Press the new keys, or Escape' }).press('Escape');
  await section.getByRole('button', { name: 'Change' }).click();
  await section.getByRole('button', { name: 'Press the new keys, or Escape' }).press('Control+Alt+Shift+KeyK');
  await expect(section.getByRole('status')).toHaveText('Capture opens with ⌃⌥⇧K now.');
  await expect(section.getByText('Opens capture from anywhere: ⌃⌥⇧K')).toBeVisible();
  expect(await registered(running)).toEqual([true, false]);

  const items = await running.evaluate(() => globalThis.trayMenu.items.map((i) => ({ label: i.label, accelerator: i.accelerator ?? null, role: i.role ?? null })));
  expect(items.find((i) => i.label === 'Capture')?.accelerator).toBe('Control+Alt+Shift+K');
  expect(items.find((i) => i.label === 'Quit')?.role).toBe('quit');
  // Its items open capture, and bring back the window once it's closed.
  await running.evaluate(() => globalThis.trayMenu.items.find((i) => i.label === 'Capture')!.click());
  const capture = running.windows().find((w) => w.url().endsWith('capture.html'))!;
  await expect(capture.getByRole('textbox', { name: 'Capture' })).toBeFocused();
  await capture.getByRole('textbox', { name: 'Capture' }).press('Escape');
  await running.evaluate(({ BrowserWindow }) => BrowserWindow.fromId(1)!.close());
  await expect.poll(() => visibleWindows(running)).toBe(0);
  await running.evaluate(() => globalThis.trayMenu.items.find((i) => i.label.startsWith('Open '))!.click());
  await expect.poll(() => running.evaluate(({ BrowserWindow }) => BrowserWindow.fromId(1)!.isVisible())).toBe(true);
  await running.close();

  ({ app: running, page } = await launch());
  expect(await registered(running)).toEqual([true, false]);
  section = await settings();
  await expect(section.getByText('Opens capture from anywhere: ⌃⌥⇧K')).toBeVisible();
  await section.getByRole('button', { name: 'Use ⇧⌘Space' }).click();
  await expect(section.getByRole('status')).toHaveText('Capture opens with ⇧⌘Space now.');
  expect(await registered(running)).toEqual([false, true]);
});

test('closing the window keeps the edits not yet saved in an open task, for when it comes back', async () => {
  const { app: running, page } = await launch();
  const popup = await unsavedEdit(page);

  // Close hides the window, as its red button does; the page and its popup stay as they were.
  await running.evaluate(({ BrowserWindow }) => BrowserWindow.fromId(1)!.close());
  await expect.poll(() => running.evaluate(({ BrowserWindow }) => BrowserWindow.fromId(1)!.isVisible())).toBe(false);
  await running.evaluate(({ app: a }) => void a.emit('activate'));
  await expect.poll(() => running.evaluate(({ BrowserWindow }) => BrowserWindow.fromId(1)!.isVisible())).toBe(true);
  await expect(popup.getByLabel('Description')).toHaveValue('Two are overdue');
  await popup.getByRole('button', { name: 'Save' }).click();
  await expect(page.locator('.toast')).toContainText('Saved Return the books.');
  const notes = await page.evaluate(() => (window.multiscaleElectron as ElectronBridge).db.all("SELECT notes FROM task WHERE title = 'Return the books'", []));
  expect(notes).toEqual([{ notes: 'Two are overdue' }]);
});

test('the menu bar is the app menu, Edit, View and Window, with no reload or developer tools', async () => {
  const { app: running } = await launch();
  const menu = await running.evaluate(({ app: a, Menu }) => {
    const items = Menu.getApplicationMenu()?.items ?? [];
    const roles = (item?: Electron.MenuItem): string[] =>
      item?.submenu?.items.flatMap((i) => [i.role?.toLowerCase() ?? '', ...roles(i)]).filter(Boolean) ?? [];
    return {
      name: a.getName(),
      top: items.map((i) => i.label),
      app: roles(items[0]),
      edit: roles(items.find((i) => i.label === 'Edit')),
      view: roles(items.find((i) => i.label === 'View')),
      window: roles(items.find((i) => i.label === 'Window')),
      all: items.flatMap((i) => [i.role?.toLowerCase() ?? '', ...roles(i)]),
    };
  });
  expect(menu.top).toEqual([menu.name, 'Edit', 'View', 'Window']);
  expect(menu.app).toEqual(['about', 'services', 'hide', 'hideothers', 'unhide', 'quit']);
  // Without these, ⌘Z, ⌘X, ⌘C, ⌘V and ⌘A do nothing in a field on the Mac. Undo is the app's own, below.
  expect(menu.edit).toEqual(expect.arrayContaining(['redo', 'cut', 'copy', 'paste', 'selectall']));
  // Zoom stays, for larger text, as Electron's own menu had it.
  expect(menu.view).toEqual(['resetzoom', 'zoomin', 'zoomout', 'togglefullscreen']);
  expect(menu.window).toEqual(['minimize', 'zoom', 'close', 'front']);
  // A release build, as this e2e build is: only a build against the dev server has them.
  for (const role of ['reload', 'forcereload', 'toggledevtools']) expect(menu.all).not.toContain(role);
});

test('Edit › Undo undoes typing in a text field, and outside one the newest change', async () => {
  const { app: running, page } = await launch();
  await pastSetup(page);
  // Today drawn with its data before typing: Chromium ends a field's undo step when anything leaves the page, as Today's
  // empty placeholder does once its data arrives, and Undo then took back only what was typed after it.
  await expect(page.getByRole('region', { name: 'Today' }).getByRole('heading', { name: 'Today', level: 1 })).toBeVisible();
  // As chosen from the menu, or by ⌘Z where the page leaves it alone, which names the window in front.
  const undo = () => running.evaluate(({ BrowserWindow, Menu }) => void Menu.getApplicationMenu()!.getMenuItemById('undo')!.click(undefined, BrowserWindow.fromId(1)));
  const items = () => page.evaluate(() => (window.multiscaleElectron as ElectronBridge).db.all("SELECT title FROM task WHERE kind = 'inbox' AND deleted_at IS NULL", []));
  await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: /Capture/ }).click();
  const field = page.getByRole('dialog', { name: 'Capture' }).getByRole('combobox', { name: 'Capture to Inbox' });
  await field.pressSequentially('Return the books');
  await undo();
  await expect(field).toHaveValue('');

  await field.pressSequentially('Return the books');
  await page.keyboard.press('Enter');
  await expect.poll(items).toEqual([{ title: 'Return the books' }]);
  // Capture says it saved once the save is done, and only then does closing it hand the save to the app's toast. The
  // row is in the database a moment before that, so Escape as soon as it's there could close Capture with no toast.
  await expect(page.getByRole('dialog', { name: 'Capture' }).getByRole('status')).toContainText('Saved to Inbox');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', { name: 'Capture' })).toHaveCount(0);
  // Capture's toast, which puts the save in the undo history as Capture goes. Undo before it, on a slow runner, found
  // nothing to undo.
  await expect(page.locator('.toast')).toContainText('Saved to Inbox');
  await undo();
  await expect.poll(items).toEqual([]);
});

test('Edit › Undo names the change it would undo, is greyed out with none, and is plain Undo in a text field', async () => {
  const { app: running, page } = await launch();
  await pastSetup(page);
  const item = () =>
    running.evaluate(({ Menu }) => {
      const undo = Menu.getApplicationMenu()!.getMenuItemById('undo')!;
      return { label: undo.label, enabled: undo.enabled };
    });
  await expect.poll(item).toEqual({ label: 'Undo', enabled: false });

  await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'One offs' }).click();
  const form = page.getByRole('form', { name: 'Add a one off' });
  await form.getByLabel('Title').fill('Return the drill');
  await expect.poll(item).toEqual({ label: 'Undo', enabled: true });
  await form.getByRole('button', { name: 'Add one off' }).click();
  await page.getByRole('checkbox', { name: 'Return the drill done' }).click();
  await expect(page.locator('.toast')).toContainText('Marked Return the drill done.');
  await expect.poll(item).toEqual({ label: 'Undo Mark Done', enabled: true });
  await page.screenshot({ path: test.info().outputPath('edit-undo-named.png') });

  // The capture window's field has its own undo, whatever the page has.
  await expect.poll(() => running.windows().some((w) => w.url().endsWith('capture.html'))).toBe(true);
  await running.evaluate(({ BrowserWindow }) => void BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().endsWith('capture.html'))!.emit('focus'));
  await expect.poll(item).toEqual({ label: 'Undo', enabled: true });
  await running.evaluate(({ BrowserWindow }) => void BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().endsWith('capture.html'))!.emit('blur'));
  await expect.poll(item).toEqual({ label: 'Undo Mark Done', enabled: true });

  await running.evaluate(({ BrowserWindow, Menu }) => void Menu.getApplicationMenu()!.getMenuItemById('undo')!.click(undefined, BrowserWindow.fromId(1)));
  await expect(page.getByRole('checkbox', { name: 'Return the drill done' })).not.toBeChecked();
  await expect.poll(item).toEqual({ label: 'Undo', enabled: false });
});

test('a reminder clicked, not one of its buttons, brings the window back and tells the page', async () => {
  const { app: running, page } = await launch();
  await running.evaluate(({ Notification }) => {
    globalThis.firedNotifications = [];
    const shared = (new Notification({ title: '' }) as unknown as { __proto__: Electron.Notification }).__proto__;
    const show = shared.show;
    shared.show = function (this: Electron.Notification) {
      globalThis.firedNotifications.push(this);
      show.call(this);
    };
  });
  await running.evaluate(({ BrowserWindow }) => BrowserWindow.fromId(1)!.close());
  await expect.poll(() => running.evaluate(({ BrowserWindow }) => BrowserWindow.fromId(1)!.isVisible())).toBe(false);
  await page.evaluate(
    (reminderAt) => {
      const api = window.multiscaleElectron as ElectronBridge;
      (window as unknown as { responses: unknown[] }).responses = [];
      api.notifications.onResponse((r) => (window as unknown as { responses: unknown[] }).responses.push(r));
      return api.notifications.replaceAll([
        { id: 'r1', kind: 'block_end', block_id: 'b1', at: reminderAt, title: 'How did Paint the fence go?', actions: [{ id: 'done', title: 'Done' }] },
      ]);
    },
    new Date(Date.now() + 500).toISOString(),
  );
  await expect.poll(() => running.evaluate(() => globalThis.firedNotifications.length)).toBe(1);
  await running.evaluate(() => void globalThis.firedNotifications[0]!.emit('click', {}));
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { responses: unknown[] }).responses))
    .toEqual([{ reminder_id: 'r1', block_id: 'b1', action_id: null }]);
  await expect.poll(() => running.evaluate(({ BrowserWindow }) => BrowserWindow.fromId(1)!.isVisible())).toBe(true);
});

/** Opens a new Inbox task's popup and types a description into it, without saving. */
async function unsavedEdit(page: Page) {
  await pastSetup(page);
  const nav = page.getByRole('navigation', { name: 'Main' });
  await nav.getByRole('button', { name: /Capture/ }).click();
  await page.getByRole('dialog', { name: 'Capture' }).getByRole('combobox', { name: 'Capture to Inbox' }).fill('Return the books');
  await page.keyboard.press('Enter');
  await nav.getByRole('button', { name: /^Inbox/ }).click();
  await page.locator('.pane:visible .inboxrow').getByRole('button', { name: 'Return the books', exact: true }).click();
  const popup = page.getByRole('dialog', { name: 'Return the books' });
  await popup.getByLabel('Description').fill('Two are overdue');
  return popup;
}

const dialogsSaid = (electronApp: ElectronApplication) =>
  electronApp.evaluate(() => (globalThis as unknown as { multiscaleE2eDialogs?: string[] }).multiscaleE2eDialogs ?? []);
const UNSAVED_ON_QUIT = "Your changes aren't saved";

test('quitting with edits not yet saved in an open task asks first, and Cancel keeps the app and the edits', async () => {
  // The test answers macOS's dialog: Cancel.
  const { app: running, page } = await launch({ MULTISCALE_E2E_ANSWER: '0' });
  const popup = await unsavedEdit(page);
  // Quit from the tray, with the window closed: it comes back, to show what isn't saved.
  await running.evaluate(({ BrowserWindow }) => BrowserWindow.fromId(1)!.close());
  await expect.poll(() => running.evaluate(({ BrowserWindow }) => BrowserWindow.fromId(1)!.isVisible())).toBe(false);
  await running.evaluate(({ app: a }) => a.quit());
  await expect.poll(() => dialogsSaid(running)).toEqual([UNSAVED_ON_QUIT]);
  expect(await running.evaluate(({ BrowserWindow }) => BrowserWindow.fromId(1)!.isVisible())).toBe(true);
  await expect(popup.getByLabel('Description')).toHaveValue('Two are overdue');
  // Not left half quit: closing the window hides it again, and capture still opens.
  await running.evaluate(({ BrowserWindow }) => BrowserWindow.fromId(1)!.close());
  await expect.poll(() => running.evaluate(({ BrowserWindow }) => BrowserWindow.fromId(1)!.isVisible())).toBe(false);
  await running.evaluate(({ app: a }) => void a.emit('activate'));
  await running.evaluate(({ app: a }) => void a.emit('capture-shortcut'));
  await expect.poll(() => running.windows().some((w) => w.url().endsWith('capture.html'))).toBe(true);
  const capture = running.windows().find((w) => w.url().endsWith('capture.html'))!;
  await expect(capture.getByRole('textbox', { name: 'Capture' })).toBeFocused();

  await popup.getByRole('button', { name: 'Save' }).click();
  await expect(page.locator('.toast')).toContainText('Saved Return the books.');
  // Saved, it quits without asking: asked, the test's Cancel would keep it open.
  const closed = running.waitForEvent('close');
  await running.evaluate(({ app: a }) => a.quit());
  await closed;
  app = undefined;
});

test('quitting with edits not yet saved, Quit Anyway quits', async () => {
  const { app: running, page } = await launch({ MULTISCALE_E2E_ANSWER: '1' });
  await unsavedEdit(page);
  const closed = running.waitForEvent('close');
  await running.evaluate(({ app: a }) => a.quit());
  await closed;
  app = undefined;
});

// A temporary copy macOS made of the app, which can't replace itself: an e2e build stands in for the path, and answers
// macOS's dialogs as the test says, printing what they'd have said.
const TRANSLOCATED = '/private/var/folders/xx/AppTranslocation/0A1B/d/Multiscale.app';

test('started from a temporary copy, it offers to move to Applications, and Not Now opens it where it is, with no login item', async () => {
  app = await electron.launch({
    args: [...KEYCHAIN, ROOT, `--user-data-dir=${dataDir}`, '--use-mock-keychain'],
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '', MULTISCALE_E2E_APP_PATH: TRANSLOCATED, MULTISCALE_E2E_ANSWER: '1' },
  });
  const page = await app.firstWindow();
  await page.waitForFunction(() => document.getElementById('root')?.childElementCount);
  const said = await app.evaluate(() => (globalThis as unknown as { multiscaleE2eDialogs?: string[] }).multiscaleE2eDialogs ?? []);
  expect(said).toEqual(["Move Multiscale Local to Applications? macOS is running it from a temporary copy, so it can't keep itself up to date or open when you log in. Moving it takes a moment, then it opens again."]);
  expect(await app.evaluate(({ app: a }) => a.getLoginItemSettings().openAtLogin)).toBe(false);
});

const mainVisible = (electronApp: ElectronApplication) => electronApp.evaluate(({ BrowserWindow }) => BrowserWindow.fromId(1)!.isVisible());

test('a clock installed as soon as launch() returns reaches the hidden capture window too', async () => {
  const { app: running, page } = await launch();
  const time = new Date(2026, 5, 1, 9).getTime();
  await page.clock.install({ time });
  // Each clock call runs in every window, so once the capture window is up, the next one throws there if the install
  // missed it.
  await captureLoaded(running);
  await page.clock.runFor(1000);
  const capture = running.windows().find((w) => w.url().endsWith('capture.html'))!;
  const ahead = await capture.evaluate((t) => Date.now() - t, time);
  expect(ahead).toBeGreaterThanOrEqual(1000);
  expect(ahead).toBeLessThan(60_000);
});

/** Each main area's tab on desktop, by the start of its name. */
const TABS = ['Today', 'Inbox', 'Week', 'Plan', 'One offs', 'Notes', 'Analytics', 'Done', 'Settings'];

test('the window keeps to 900 by 600 at its smallest, and every main screen fits it without scrolling sideways', async () => {
  // Past the content security policy, as the screen specs run, for the clock's stand-in.
  const { app: running, page } = await launch({}, { bypassCSP: true });
  const today = (h: number) => {
    const d = new Date();
    d.setHours(h, 0, 0, 0);
    return d.toISOString();
  };
  // At 9am, before today's blocks, so none has gone by unanswered, whenever the test runs.
  await page.clock.install({ time: today(9) });
  await pastSetup(page);
  // Something on each screen, with titles long enough to wrap: a goal with a project and milestones, tasks in the Inbox
  // and on today's calendar, a one off and a practice.
  const long = 'Write up the findings from the quarterly review for the whole team';
  await page.evaluate(
    (records) => (window as unknown as { multiscaleSeed(r: unknown[]): Promise<void> }).multiscaleSeed(records),
    [
      { type: 'objective', id: 'g1', fields: { title: 'Get the team ready for next year', state: 'active' } },
      { type: 'project', id: 'p1', fields: { objective_id: 'g1', title: long, state: 'active', start: '2026-01-01', end: '2027-12-31' } },
      { type: 'milestone', id: 'm1', fields: { project_id: 'p1', title: 'First draft to the leads', due: '2027-06-30' } },
      { type: 'task', id: 't1', fields: { kind: 'project', project_id: 'p1', milestone_id: 'm1', title: long, estimate_min: 120 } },
      { type: 'task', id: 'i1', fields: { kind: 'inbox', title: `Ask about ${long}`, order: 1 } },
      { type: 'task', id: 'o1', fields: { kind: 'one_off', title: 'Renew the parking permit before the end of the month', estimate_min: 30 } },
      { type: 'practice', id: 'pr', fields: { title: 'Piano practice', target_min: 30, per: 'day', state: 'active' } },
      { type: 'time_block', id: 'b1', fields: { task_id: 't1', start: today(10), end: today(12), tz: Intl.DateTimeFormat().resolvedOptions().timeZone } },
      { type: 'time_block', id: 'b2', fields: { task_id: 'o1', start: today(14), end: today(15), tz: Intl.DateTimeFormat().resolvedOptions().timeZone } },
    ],
  );
  // Smaller than it allows, as dragging its corner past the limit would.
  await running.evaluate(({ BrowserWindow }) => BrowserWindow.fromId(1)!.setSize(600, 400));
  await expect.poll(() => running.evaluate(({ BrowserWindow }) => BrowserWindow.fromId(1)!.getSize())).toEqual([900, 600]);
  const nav = page.getByRole('navigation', { name: 'Main' });
  for (const name of TABS) {
    await nav.getByRole('button', { name: new RegExp(`^${name}`) }).click();
    await expect(page.locator(`.pane[aria-label='${name}']:visible`).getByRole('heading').first()).toBeVisible();
    const sideways = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    expect(sideways, `${name} scrolls sideways`).toBe(0);
  }
});

test('opening the app again while it runs brings its window back, and the second copy quits', async () => {
  const { app: running } = await launch();
  await running.evaluate(({ BrowserWindow }) => BrowserWindow.fromId(1)!.close());
  await expect.poll(() => mainVisible(running)).toBe(false);
  // As a second open from the Dock or Finder: the same app on the same data folder.
  // On Linux without the sandbox, as Playwright starts the first.
  const sandbox = process.platform === 'linux' ? ['--no-sandbox'] : [];
  const second = spawn(electronPath as unknown as string, [...sandbox, ...KEYCHAIN, ROOT, `--user-data-dir=${dataDir}`, '--use-mock-keychain'], {
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '' },
    stdio: ['ignore', 'ignore', 'pipe'],
  });
  let said = '';
  second.stderr.on('data', (chunk: Buffer) => (said += chunk.toString()));
  const [code, signal] = await new Promise<[number | null, string | null]>((resolve) => second.on('exit', (...end) => resolve(end)));
  expect({ code, signal }, said).toEqual({ code: 0, signal: null });
  await expect.poll(() => mainVisible(running)).toBe(true);
});

test('a sign-in return while the window is closed brings it back, and reaches the page', async () => {
  const { app: running, page } = await launch();
  const scheme = (await page.evaluate(() => (window.multiscaleElectron as ElectronBridge).signInRedirectUri)).split('://')[0];
  await page.evaluate(() => {
    (window as unknown as { links: string[] }).links = [];
    (window.multiscaleElectron as ElectronBridge).onDeepLink((u) => (window as unknown as { links: string[] }).links.push(u));
  });
  await running.evaluate(({ BrowserWindow }) => BrowserWindow.fromId(1)!.close());
  await expect.poll(() => mainVisible(running)).toBe(false);
  await running.evaluate(({ app: a }, u) => void a.emit('open-url', { preventDefault: () => undefined }, u), `${scheme}://auth/callback?code=c`);
  await expect.poll(() => mainVisible(running)).toBe(true);
  await expect.poll(() => page.evaluate(() => (window as unknown as { links: string[] }).links)).toEqual([`${scheme}://auth/callback?code=c`]);
});

test('a page that crashes is loaded again, and the transaction it left open is rolled back', async () => {
  const { app: running, page } = await launch();
  await begin(page);
  await page.evaluate(() => (window.multiscaleElectron as ElectronBridge).db.run("INSERT INTO meta (key, value) VALUES ('crash', 'half')", []));
  const crashed = page.waitForEvent('crash');
  await running.evaluate(({ BrowserWindow }) => BrowserWindow.fromId(1)!.webContents.forcefullyCrashRenderer());
  await crashed;
  // Playwright gives up on a page that crashed, so the page loaded in its place is reached through the main process.
  const inPage = (script: string) => running.evaluate(({ BrowserWindow }, js) => BrowserWindow.fromId(1)!.webContents.executeJavaScript(js), script);
  await expect.poll(() => inPage("document.querySelector('h1')?.textContent ?? ''")).toBe('Welcome');
  // One the crashed page left open would never end. The new page's startup may hold one of its own for a moment.
  const db = 'window.multiscaleElectron.db';
  await expect.poll(() => inPage(`${db}.exec('BEGIN IMMEDIATE').then(() => true, () => false)`)).toBe(true);
  await inPage(`${db}.exec('COMMIT')`);
  expect(await inPage(`${db}.all("SELECT value FROM meta WHERE key = 'crash'", [])`)).toEqual([]);
});

// The dump Electron's own reporter writes, read and deleted. What it says then goes with telemetry (core/telemetry.test.ts).
test('a page that crashes is kept for telemetry, by what and where and never by what it held, and not with Diagnostics off', async () => {
  // The first launch's page is running before it says Diagnostics is on, so the reporter starts with the next.
  let { app: running } = await launch();
  const inPage = (script: string) => running.evaluate(({ BrowserWindow }, js) => BrowserWindow.fromId(1)!.webContents.executeJavaScript(js) as Promise<unknown>, script);
  const waiting = () => inPage('window.multiscaleElectron.crashes.waiting()').catch(() => null) as Promise<CrashReport[] | null>;
  const dumps = () => (existsSync(join(dataDir, 'Crashes')) ? readdirSync(join(dataDir, 'Crashes'), { recursive: true }).filter((file) => String(file).endsWith('.dmp')).length : 'no folder');
  /** By a fault of its own, which leaves a dump, and the page loaded again in its place. */
  const crash = async () => {
    await running.evaluate(
      ({ BrowserWindow }) =>
        new Promise<void>((resolve) => {
          const page = BrowserWindow.fromId(1)!.webContents;
          page.once('render-process-gone', () => resolve());
          void page.loadURL('chrome://crash').catch(() => undefined);
        }),
    );
    await expect.poll(() => inPage("document.querySelector('h1')?.textContent ?? ''").catch(() => '')).toBe('Welcome');
  };

  await expect.poll(dumps).toBe(0);
  await running.close();
  ({ app: running } = await launch());
  await expect.poll(waiting).toEqual([]);
  await crash();
  await expect.poll(async () => (await waiting())?.length, { timeout: 15_000 }).toBe(1);
  const [report] = (await waiting())!;
  expect(report).toMatchObject({ id: expect.stringMatching(/^[0-9a-f]{12}$/), kind: 'crash' });
  const fields = ['id', 'kind', 'process', 'exception', 'code', 'version', 'build', 'os', 'day', 'stack'];
  expect(Object.keys(report!).filter((key) => !fields.includes(key))).toEqual([]);
  // The dump's form is a Mac's. Linux's says less.
  if (process.platform === 'darwin') expect(report).toMatchObject({ process: 'renderer', exception: expect.any(Number), stack: [{ binary: expect.stringContaining('Framework'), offset: expect.any(Number) }] });
  expect(dumps()).toBe(0);

  await inPage('window.multiscaleElectron.crashes.keep(false)');
  expect(await waiting()).toEqual([]);
  expect(dumps()).toBe('no folder');
});

test('clicking away from the capture window hides it, and keeps what was typed for the next press', async () => {
  const { app: running } = await launch();
  const capture = await captureWindow(running);
  const field = capture.getByRole('textbox', { name: 'Capture' });
  await field.fill('Call the plumber about');
  // The app's own window takes the keyboard, as a click on it would.
  await running.evaluate(({ BrowserWindow }) => BrowserWindow.fromId(1)!.focus());
  await expect.poll(() => visibleWindows(running)).toBe(1);
  await running.evaluate(({ app: a }) => void a.emit('capture-shortcut'));
  await expect(field).toBeFocused();
  await expect(field).toHaveValue('Call the plumber about');
});

test("every main screen keeps to the app's content security policy", async () => {
  const { page } = await launch();
  await pastSetup(page);
  await page.evaluate(() => {
    const said: string[] = ((window as unknown as { violations: string[] }).violations = []);
    document.addEventListener('securitypolicyviolation', (e) => said.push(`${e.effectiveDirective} ${e.blockedURI}`));
  });
  const nav = page.getByRole('navigation', { name: 'Main' });
  for (const name of TABS) {
    await nav.getByRole('button', { name: new RegExp(`^${name}`) }).click();
    await expect(page.locator(`.pane[aria-label='${name}']:visible`).getByRole('heading').first()).toBeVisible();
  }
  await nav.getByRole('button', { name: /Capture/ }).click();
  await expect(page.getByRole('dialog', { name: 'Capture' })).toBeVisible();
  // Every screen's code, which the app otherwise loads as each opens.
  await page.evaluate(() => (window as unknown as { multiscaleLoadScreens(): Promise<void> }).multiscaleLoadScreens());
  expect(await page.evaluate(() => (window as unknown as { violations: string[] }).violations)).toEqual([]);
});
