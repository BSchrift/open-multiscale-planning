// The main process: owns the SQLite connection, reminder timers and keychain, and everything that outlives a window.

import { randomUUID } from 'node:crypto';
import { accessSync, existsSync, writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { app, autoUpdater as squirrel, BrowserWindow, dialog, globalShortcut, ipcMain, Menu, nativeTheme, net, Notification, powerMonitor, protocol, safeStorage, screen, session, shell, Tray } from 'electron';
import type { BaseWindow, IpcMainEvent, IpcMainInvokeEvent, MenuItemConstructorOptions } from 'electron';
import Database from 'better-sqlite3';
import type { Reminder } from '../src/core/types';
import type { DownloadedRelease, SignedRelease } from '../src/core/updates';
import type { MenuOptions, NativeMenuItem, ReminderResponse, UndoItem } from '../src/platform/types';
import { afterMove, appUpdates, MOVED_FILE, readOnlyPlace, setsLoginItem } from './appUpdates';
import type { Updater } from './appUpdates';
import { processEnergy } from './energy';
import { buildVersion } from './aboutVersion';
import { captureHotkey } from './hotkey';
import { menuBar } from './menuBar';
import { pageCalls } from './pageCalls';
import { quitAfterSave } from './quitAfterSave';
import { createReminderTimers } from './reminder-timers';
import { appFilePath, cleanCapture, contentSecurityPolicy, isDeepLink, isExternalUrl, isOwnDbSql, isPoint, isSqlValues, isTitle, isWebUrl, menuItems, menuOptions, undoItem } from './security';
import { betterSqliteDriver } from './sqlite-driver';
import { fileTokens } from './tokens';
import { checkFile, webBundles } from './updates';
import { opening, readWindowState, writeWindowState } from './windowState';

declare const __BUILD__: { name: string; scheme: string; backendOrigins: string[]; downloadsOrigin: string | null; devUrl: string | null };
/** Only an e2e build, which runs unpackaged, stands in for where the app is and for electron-updater (e2e/desktop.spec.ts). */
declare const __E2E__: boolean;

/** Custom events, so that the tray and tests take the same paths as the key press: the panel, and the key itself. */
const CAPTURE_EVENT = 'capture-shortcut';
const CAPTURE_KEY_EVENT = 'capture-key';
const APP_SCHEME = 'multiscale-app';
const SAVE_TIMEOUT_MS = 15_000;
const WEB_ROOT = join(__dirname, '../dist');
const CAPTURE_ROOT = join(__dirname, 'capture');
/** How long a newly downloaded web bundle has to start and draw the app before it's rolled back. */
const TRIAL_MS = 20_000;
/** How long after a right-click's menu closes its chosen item still counts. */
const MENU_CLOSE_MS = 100;
/** The window's size on a first launch, and the smallest it goes. */
const WINDOW = { width: 1360, height: 900 };
const LEAST = { width: 900, height: 600 };
/** How long after the window last moved or changed size its place is kept, as a drag moves it many times a second. */
const PLACE_KEPT_MS = 500;

// Before anything reads the data folder, which is named after the app, so each environment gets its own.
app.setName(__BUILD__.name);

let mainWindow: BrowserWindow;
let captureWindow: BrowserWindow | undefined;
let captureDrawn: Promise<void>;
let tray: Tray; // Module scope: a collected tray disappears from the menu bar.
let hotkey: ReturnType<typeof captureHotkey> | undefined;
let quitting = false;

// The web bundle the scheme serves: the one inside the app, or a newer one downloaded over the air.
let bundles: ReturnType<typeof webBundles> | undefined;
let web = { root: WEB_ROOT, build: 0 };
let trial: NodeJS.Timeout | undefined;
// Kept until the page loaded after the rollback asks, so telemetry can report it.
let rolledBack: number | null = null;
// The app replacing itself: appUpdates.ts. Only a packaged app that knows its downloads host has it.
let appUpdater: ReturnType<typeof appUpdates> | undefined;
let movedHere = false;

/** The app bundle this runs from, such as /Applications/Multiscale.app. */
const appPath = () => (__E2E__ && process.env.MULTISCALE_E2E_APP_PATH) || resolve(app.getPath('exe'), '../../..');
/** Whether this can be a packaged app that moves and updates itself. */
const selfUpdating = () => app.isPackaged || __E2E__;
/** In an e2e build, the answer the test gives, with what the dialog would have said printed for the test. */
function testAnswer(options: Electron.MessageBoxOptions): number | null {
  if (!__E2E__ || !process.env.MULTISCALE_E2E_ANSWER) return null;
  const said = [options.message, options.detail].filter(Boolean).join(' ');
  console.log(`dialog: ${said}`);
  ((globalThis as unknown as { multiscaleE2eDialogs?: string[] }).multiscaleE2eDialogs ??= []).push(said);
  return Number(process.env.MULTISCALE_E2E_ANSWER);
}

/** macOS's own dialog, or in an e2e build the answer the test gives. */
async function ask(options: Electron.MessageBoxOptions): Promise<number> {
  return testAnswer(options) ?? (await dialog.showMessageBox(options)).response;
}

// The page must be up before it can take a capture or a deep link: it loads hidden at login, and reloads after a crash.
let pageReady = false;
let waitingForPage: (() => void)[] = [];
const heldLinks: string[] = [];

function showMain() {
  mainWindow.show();
  mainWindow.focus();
}

function deliverDeepLink(url: string) {
  if (!isDeepLink(url, __BUILD__.scheme)) return;
  if (pageReady) mainWindow.webContents.send('deep-link', url);
  else heldLinks.push(url);
  if (mainWindow) showMain();
}

/** Handles a request only from the one window it's meant for, so nothing else that loads can reach it. */
function handleFrom<A extends unknown[], R>(
  window: () => BrowserWindow | undefined,
  channel: string,
  handler: (...args: A) => R,
) {
  ipcMain.handle(channel, (event: IpcMainInvokeEvent, ...args: unknown[]) => {
    if (event.sender !== window()?.webContents) throw new Error(`${channel} is not allowed from this window`);
    return handler(...(args as A));
  });
}

function checkedSql(sql: unknown, values: unknown = []): asserts sql is string {
  if (!isOwnDbSql(sql) || !isSqlValues(values)) throw new Error('Bad SQL call');
}

/** The web bundle at app/, and the capture window's page at capture/. */
function registerAppScheme() {
  const csp = contentSecurityPolicy(__BUILD__.backendOrigins);
  protocol.handle(APP_SCHEME, async (request) => {
    const { host, pathname } = new URL(request.url);
    const bundle = web;
    const root = host === 'capture' ? CAPTURE_ROOT : bundle.root;
    const path = appFilePath(root, pathname);
    if (!path) return new Response('Not found', { status: 404 });
    const file = await net.fetch(pathToFileURL(path).href);
    const body = new Uint8Array(await file.arrayBuffer());
    // A downloaded bundle's file is served only if the bytes read here match its signed release, so one changed after
    // launch isn't either. A changed file rolls the bundle back, so the page loads again from the newest that checks out.
    const check = host === 'capture' ? 'ok' : checkFile(bundle, relative(root, path), body);
    if (check === 'changed' && bundle === web) rollBack('has a file that changed since it was installed');
    if (check !== 'ok') return new Response('Not found', { status: 404 });
    const headers = new Headers(file.headers);
    headers.set('Content-Security-Policy', csp);
    return new Response(body, { status: file.status, headers });
  });
}

/** Loads the newest web bundle this app can run. A downloaded one on trial goes back unless it reports ready in time. */
function loadPage() {
  clearTimeout(trial);
  trial = undefined;
  if (bundles) {
    web = bundles.newest();
    // About names the bundle that runs, as Settings does, so an update changes both. Without a version of its own, macOS
    // would add the app's build number after it.
    if (web.build) app.setAboutPanelOptions({ applicationVersion: buildVersion(web.build), version: '' });
    if (web.root !== WEB_ROOT && web.build > bundles.confirmed()) trial = setTimeout(rollBack, TRIAL_MS);
  }
  void mainWindow.loadURL(__BUILD__.devUrl ?? `${APP_SCHEME}://app/`);
}

function rollBack(why = "didn't start") {
  console.error(`Web bundle ${web.build} ${why}, so it's rolled back`);
  rolledBack = web.build;
  bundles?.reject(web.build);
  loadPage();
}

/** No navigating away and no new windows: web and mail links go to the browser and mail app, and nothing else goes anywhere. */
function lockDown(window: BrowserWindow) {
  window.webContents.setWindowOpenHandler(({ url }) => {
    if (isExternalUrl(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });
  window.webContents.on('will-navigate', (event) => event.preventDefault());
}

/**
 * --ground in each theme, so a resize or a reload never shows white around a dark page. A copy, since this process can't
 * read the stylesheet: tokens.test.ts keeps it the same as tokens.css. Settings › Appearance reaches it through
 * nativeTheme.themeSource, which shouldUseDarkColors follows.
 */
const pageBackground = () => (nativeTheme.shouldUseDarkColors ? '#0d0e10' : '#efefea');

/** Keeps where the window is as it changes, and as it goes away. */
function keepWindowPlace(file: string) {
  let timer: NodeJS.Timeout | undefined;
  const keep = () => {
    clearTimeout(timer);
    timer = undefined;
    try {
      writeWindowState(file, { bounds: mainWindow.getNormalBounds(), fullScreen: mainWindow.isFullScreen() });
    } catch (error) {
      console.error("The window's place wasn't kept", error);
    }
  };
  const soon = () => {
    clearTimeout(timer);
    timer = setTimeout(keep, PLACE_KEPT_MS);
  };
  mainWindow.on('resize', soon);
  mainWindow.on('move', soon);
  mainWindow.on('enter-full-screen', keep);
  mainWindow.on('leave-full-screen', keep);
  // Before the window closes, which a quit does too: once it has, it has no bounds to read.
  mainWindow.on('close', () => timer && keep());
}

function createMainWindow(rollbackOpenTransaction: () => void, startHidden: boolean) {
  const placeFile = join(app.getPath('userData'), 'window.json');
  const primary = screen.getPrimaryDisplay();
  const areas = [primary, ...screen.getAllDisplays().filter((d) => d.id !== primary.id)].map((d) => d.workArea);
  const { fullScreen, ...bounds } = opening(readWindowState(placeFile), WINDOW, LEAST, areas);
  mainWindow = new BrowserWindow({
    title: __BUILD__.name,
    backgroundColor: pageBackground(),
    ...bounds,
    minWidth: LEAST.width,
    minHeight: LEAST.height,
    show: false,
    // No title bar: the traffic lights sit over the sidebar's top, and the page draws up to the window's edge and says
    // where it's dragged from (titlebar.css), by the height the overlay gives it.
    titleBarStyle: 'hiddenInset',
    titleBarOverlay: true,
    webPreferences: {
      preload: join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      // It's often hidden while it still has to sync and take captures.
      backgroundThrottling: false,
    },
  });
  lockDown(mainWindow);
  keepWindowPlace(placeFile);
  // Full screen once it's in sight: opened at login, it stays hidden until it's asked for.
  if (fullScreen) mainWindow.once('show', () => mainWindow.setFullScreen(true));
  mainWindow.once('ready-to-show', () => {
    if (!startHidden) mainWindow.show();
  });
  // The window stays alive when closed, so reminders, sync and capture keep working from the tray.
  mainWindow.on('close', (event) => {
    if (quitting) return;
    event.preventDefault();
    mainWindow.hide();
  });
  // An open editor with changes holds the page (useLeave.ts), so quitting asks first, as leaving the editor does, rather
  // than dropping them. A reload the app makes itself, for an update or after a crash, goes ahead as it always has.
  mainWindow.webContents.on('will-prevent-unload', (event) => {
    if (quitting) {
      // Quit from the tray can come with the window hidden: shown, the dialog is a sheet on it, over the changes.
      showMain();
      const options = {
        type: 'warning' as const,
        message: `Quit without saving ${unsaved ? cut(unsaved) : 'your changes'}?`,
        buttons: ['Cancel', 'Quit Anyway'],
        defaultId: 0,
        cancelId: 0,
      };
      if ((testAnswer(options) ?? dialog.showMessageBoxSync(mainWindow, options)) === 0) {
        // The quit stops, so the window's close goes back to hiding it.
        quitting = false;
        return;
      }
    }
    event.preventDefault();
  });
  // Out of sight is the moment to switch to a downloaded update.
  mainWindow.on('hide', () => {
    if (bundles && bundles.newest().build > web.build) loadPage();
  });
  mainWindow.webContents.on('did-start-navigation', (details) => {
    if (!details.isMainFrame || details.isSameDocument) return;
    pageReady = false;
    unsaved = null;
    // The next page sets Edit › Undo afresh, and one from before the app's own Undo never does. The app's commands wait
    // for it too.
    pageUndo = TEXT_UNDO;
    pageMenu = null;
    setAppMenu();
    // No rollback here: the page keeps running until the next one commits, and its statements after a rollback would
    // each save alone. The next page's first call rolls back what this one leaves open (pageCalls.ts).
  });
  mainWindow.webContents.on('render-process-gone', () => {
    pageReady = false;
    rollbackOpenTransaction();
    if (quitting) return;
    if (trial) rollBack();
    else mainWindow.reload();
  });
  loadPage();
}

/**
 * Made hidden once the page is up, so the shortcut only has to show it: making it on the first press took about 80ms
 * before anything appeared.
 */
function createCaptureWindow() {
  captureWindow = new BrowserWindow({
    width: 520,
    height: 64,
    frame: false,
    resizable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    // A panel takes the keyboard without activating the app, so focus returns to where the user was, and it shows
    // over full-screen apps.
    type: 'panel',
    show: false,
    webPreferences: { preload: join(__dirname, 'capture-preload.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false },
  });
  lockDown(captureWindow);
  // A press while it's still loading shows it once it has drawn, rather than blank.
  captureDrawn = new Promise((resolve) => captureWindow!.once('ready-to-show', resolve));
  // Stays loaded with its text, so clicking elsewhere doesn't lose what was typed.
  captureWindow.on('blur', () => {
    captureWindow?.hide();
    captureKey = false;
    setAppMenu();
  });
  captureWindow.on('focus', () => {
    captureKey = true;
    setAppMenu();
  });
  captureWindow.on('close', (event) => {
    if (quitting) return;
    event.preventDefault();
    captureWindow?.hide();
  });
  // A quit can close it and then stop, when the main window's page asks first and the answer is Cancel. The next press
  // makes it again.
  captureWindow.on('closed', () => {
    captureWindow = undefined;
  });
  void captureWindow.loadURL(`${APP_SCHEME}://capture/capture.html`);
}

/**
 * The capture key. With the app's window in front, its own Capture opens, as the sidebar's button does, rather than the
 * panel over it; anywhere else, the panel.
 */
function pressCapture() {
  if (pageMenu && mainWindow.isVisible() && mainWindow.isFocused()) mainWindow.webContents.send('capture:open');
  else app.emit(CAPTURE_EVENT);
}

function openCapture() {
  // When the shortcut reached this process, for the capture.global KPI the panel's preload measures. The wall clock,
  // which both processes share: the main process's performance clock drifts from it over a long run.
  const pressed = Date.now();
  if (!captureWindow) createCaptureWindow();
  void captureDrawn.then(() => {
    captureWindow?.webContents.send('capture:pressed', pressed);
    captureWindow?.show();
    captureWindow?.focus();
  });
}

function savesThroughPage() {
  const saves = new Map<string, { resolve(): void; reject(err: Error): void }>();
  ipcMain.on('capture:done', (event: IpcMainEvent, id: unknown, error: unknown) => {
    if (event.sender !== mainWindow.webContents || typeof id !== 'string') return;
    const save = saves.get(id);
    saves.delete(id);
    if (error) save?.reject(new Error(String(error)));
    else save?.resolve();
  });
  return (title: string) =>
    new Promise<void>((resolve, reject) => {
      const id = randomUUID();
      const timer = setTimeout(() => {
        saves.delete(id);
        reject(new Error('The app did not save in time'));
      }, SAVE_TIMEOUT_MS);
      const settle = <T>(fn: (value: T) => void) => (value: T) => {
        clearTimeout(timer);
        fn(value);
      };
      saves.set(id, { resolve: settle(resolve) as () => void, reject: settle(reject) });
      const send = () => mainWindow.webContents.send('capture:save', id, title);
      if (pageReady) send();
      else waitingForPage.push(send);
    });
}

function createTray(hotkey: string) {
  tray = new Tray(join(__dirname, 'assets/trayTemplate.png'));
  tray.setToolTip(__BUILD__.name);
  trayMenu(hotkey);
}

/** Again whenever the capture shortcut changes, so the menu shows the one that works. */
function trayMenu(hotkey: string) {
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: `Open ${__BUILD__.name}`, click: showMain },
      // It shows the key, so it does what the key does.
      { label: 'Capture', accelerator: hotkey, click: () => app.emit(CAPTURE_KEY_EVENT) },
      { type: 'separator' },
      // A ready app update, in its own group above Quit. Quit always quits: an update installs then, and doesn't reopen.
      ...(appUpdater?.ready() ? [{ label: 'Restart to Update', click: () => appUpdater?.restart() }, { type: 'separator' as const }] : []),
      { label: `Quit ${__BUILD__.name}`, role: 'quit' },
    ]),
  );
}

/**
 * Edit › Undo, chosen or pressed. In the app's window the page has it (preload.ts): outside a text field it undoes the
 * newest change, as Cmd+Z there does, and a text field gets its own undo back. Any other window, such as Capture's, has
 * only its field's undo.
 */
function undo(_item: unknown, window: BaseWindow | undefined) {
  if (window === mainWindow) mainWindow.webContents.send('edit:undo');
  else if (window instanceof BrowserWindow) window.webContents.undo();
}

/** Edit › Undo for a text field alone: as a page from before the app's own Undo leaves it, and in the capture window. */
const TEXT_UNDO: UndoItem = { label: 'Undo', enabled: true };
/** Edit › Undo as the app's page last set it: "Undo Mark Done", or greyed out with nothing to undo. */
let pageUndo = TEXT_UNDO;
/** Whether the capture window has the keyboard, whose field has its own undo whatever the page's is. */
let captureKey = false;

/** A long name, short enough for a dialog's question. */
const cut = (name: string) => (name.length > 80 ? `${name.slice(0, 79).trimEnd()}…` : name);

/** Set while the page listens for the menu bar's commands: whether they can run, and whether it can look for updates. */
let pageMenu: MenuOptions | null = null;
/** What the page holds that isn't saved, by name, for the question a quit asks. */
let unsaved: string | null = null;

/** A command of the menu bar's, which the page runs as its own button would, with the window brought back to show it. */
function command(id: string, byKey: boolean) {
  if (!pageMenu?.on) return;
  if (!mainWindow.isVisible() || !byKey) showMain();
  mainWindow.webContents.send('menu:command', id, byKey);
}

/**
 * The menu bar: the app's menu, File, Edit, whose roles give text fields undo, cut, copy and paste, View, with zoom for
 * larger text and full screen, Go, Window and Help. Not Electron's default, whose View menu also reloads the page and
 * opens developer tools: only a build against the dev server keeps those.
 */
function setAppMenu() {
  Menu.setApplicationMenu(
    Menu.buildFromTemplate(
      menuBar({
        name: __BUILD__.name,
        develop: !!__BUILD__.devUrl,
        on: !!pageMenu?.on,
        updates: !!pageMenu?.updates,
        capture: hotkey?.get().accelerator ?? null,
        undo: captureKey ? TEXT_UNDO : pageUndo,
        onUndo: undo,
        send: command,
      }),
    ),
  );
}

/**
 * Once, so that someone who later turns it off in System Settings stays off. Never from a disk image or a temporary
 * copy, so a login item never points there; a move to Applications sets it again from there if it was set.
 */
function startAtLoginOnFirstRun() {
  const marker = join(app.getPath('userData'), 'login-item-set');
  const moved = afterMove(app.getPath('userData'));
  if (moved?.openAtLogin) app.setLoginItemSettings({ openAtLogin: true });
  if (!setsLoginItem({ packaged: app.isPackaged, firstRunDone: existsSync(marker), place: readOnlyPlace(appPath(), accessSync) })) return;
  app.setLoginItemSettings({ openAtLogin: true });
  writeFileSync(marker, '');
}

/** Moves the app to Applications, which replaces an older copy there and opens the moved one. Says so if it can't. */
async function moveToApplications(): Promise<boolean> {
  writeFileSync(join(app.getPath('userData'), MOVED_FILE), JSON.stringify({ openAtLogin: app.getLoginItemSettings().openAtLogin }));
  try {
    // An e2e build runs the bare Electron binary, which must never move.
    if (__E2E__) return false;
    if (app.moveToApplicationsFolder()) return true;
  } catch (error) {
    console.error('Move to Applications failed', error);
  }
  await ask({ type: 'warning', message: `Couldn't move ${__BUILD__.name}`, detail: `Drag ${__BUILD__.name} to Applications in Finder, then open it from there.`, buttons: ['OK'] });
  return false;
}

/** On first run from a disk image or a temporary copy, macOS's own dialog offers to move the app, before the window. */
async function offerMove(): Promise<boolean> {
  const where = selfUpdating() ? readOnlyPlace(appPath(), accessSync) : null;
  if (!where) return false;
  const response = await ask({
    type: 'question',
    message: `Move ${__BUILD__.name} to Applications?`,
    detail: 'Updates install only from Applications.',
    buttons: ['Move to Applications', 'Not Now'],
    defaultId: 0,
    cancelId: 1,
  });
  return response === 0 && (await moveToApplications());
}

function showReminder(reminder: Reminder) {
  const notification = new Notification({
    title: reminder.title,
    body: reminder.body ?? '',
    actions: reminder.actions.map((action) => ({ type: 'button' as const, text: action.title })),
    // A heads-up's softer sound, one of macOS's own, tells "soon" from the reminder's "now".
    ...(reminder.until ? { sound: 'Tink' } : {}),
  });
  const respond = (action_id: string | null) => {
    const response: ReminderResponse = { reminder_id: reminder.id, block_id: reminder.block_id, action_id };
    mainWindow.webContents.send('notification:response', response);
    const action = reminder.actions.find((a) => a.id === action_id);
    if (!action_id || action?.opens_app) showMain();
  };
  notification.on('click', () => respond(null));
  notification.on('action', (_event, index) => respond(reminder.actions[index]?.id ?? null));
  notification.show();
  return notification;
}

function start() {
  const sqlite = new Database(join(app.getPath('userData'), 'multiscale.sqlite'));
  const driver = betterSqliteDriver(sqlite);
  const main = () => mainWindow;
  const capture = () => captureWindow;

  const saved = quitAfterSave(app, sqlite);
  // A page that died mid-transaction must not leave it open for the next one.
  const rollbackOpenTransaction = () => {
    if (sqlite.inTransaction) sqlite.exec('ROLLBACK');
    saved();
  };
  const fromPage = pageCalls(rollbackOpenTransaction);
  handleFrom(main, 'db:exec', (page: unknown, sql: unknown) => {
    fromPage(page);
    checkedSql(sql);
    return driver.exec(sql).finally(saved);
  });
  handleFrom(main, 'db:all', (page: unknown, sql: unknown, values: unknown) => {
    fromPage(page);
    checkedSql(sql, values);
    return driver.all(sql, values as never);
  });
  handleFrom(main, 'db:run', (page: unknown, sql: unknown, values: unknown) => {
    fromPage(page);
    checkedSql(sql, values);
    return driver.run(sql, values as never);
  });

  const tokens = fileTokens(join(app.getPath('userData'), 'tokens.json'), safeStorage);
  const isKey = (key: unknown): key is string => typeof key === 'string' && key.length > 0;
  handleFrom(main, 'tokens:get', (key: unknown) => (isKey(key) ? tokens.get(key) : null));
  handleFrom(main, 'tokens:set', async (key: unknown, value: unknown) => {
    if (!isKey(key) || typeof value !== 'string') throw new Error('Bad token');
    await tokens.set(key, value);
  });
  handleFrom(main, 'tokens:remove', async (key: unknown) => {
    if (isKey(key)) await tokens.remove(key);
  });

  const timers = createReminderTimers(showReminder);
  powerMonitor.on('resume', timers.rearm);
  // So the page syncs then rather than at the next focus or its 5-minute timer. Unlocking too: the network can still be
  // coming back at the moment of waking, and a sync then fails as offline.
  const wake = () => {
    if (pageReady) mainWindow.webContents.send('power:wake');
  };
  powerMonitor.on('resume', wake);
  powerMonitor.on('unlock-screen', wake);
  app.on('accessibility-support-changed', (_event, on) => mainWindow.webContents.send('screen-reader', on));
  // Each minute, with telemetry's heartbeat: Electron measures CPU and idle wakeups since it was last asked.
  handleFrom(main, 'energy:sample', () => ({
    power: { charging: !powerMonitor.isOnBatteryPower(), thermal: powerMonitor.getCurrentThermalState() },
    processes: processEnergy(app.getAppMetrics()),
    windowVisible: mainWindow.isVisible(),
  }));
  handleFrom(main, 'notifications:permission', () => Notification.isSupported());
  handleFrom(main, 'notifications:replace', (reminders: Reminder[]) => timers.replaceAll(reminders));
  handleFrom(main, 'notifications:cancel', (ids: string[]) => timers.cancel(ids));
  handleFrom(main, 'notifications:clear', () => timers.removeAll());
  handleFrom(main, 'notifications:scheduled', () => timers.scheduled());

  // The page's Settings > Appearance. The theme source also sets the menus, the capture window and the page's
  // prefers-color-scheme; 'updated' fires on that and on the system changing.
  handleFrom(main, 'appearance:set', (appearance: unknown) => {
    if (appearance !== 'system' && appearance !== 'light' && appearance !== 'dark') throw new Error('Bad appearance');
    nativeTheme.themeSource = appearance;
  });
  nativeTheme.on('updated', () => mainWindow.setBackgroundColor(pageBackground()));

  // A menu of the page's, such as a block's right-click, with the items it gives: macOS draws it where the page says, else
  // at the pointer.
  handleFrom(main, 'menu:show', (items: unknown, at: unknown) => {
    const checked = menuItems(items);
    if (!checked || (at !== undefined && !isPoint(at))) throw new Error('Bad menu');
    // The page measures in its own pixels, which zoom makes larger or smaller than the window's.
    const zoom = mainWindow.webContents.getZoomFactor();
    const place = isPoint(at) ? { x: Math.round(at.x * zoom), y: Math.round(at.y * zoom) } : {};
    return new Promise<string | null>((resolve) => {
      const template = (list: readonly NativeMenuItem[]): MenuItemConstructorOptions[] =>
        list.map((item) =>
          'type' in item
            ? { type: 'separator' }
            : item.submenu
              ? { label: item.label, submenu: template(item.submenu) }
              : // A key the page handles itself, only shown here.
                { label: item.label, click: () => resolve(item.id), ...(item.shortcut ? { accelerator: item.shortcut, registerAccelerator: false } : {}) },
        );
      // macOS can close the menu before it sends the chosen item's click, so closing waits a moment before it means no
      // choice. shortcut: a fixed wait; resolve on the click's own event if Electron ever orders them.
      Menu.buildFromTemplate(template(checked)).popup({ window: mainWindow, ...place, callback: () => setTimeout(() => resolve(null), MENU_CLOSE_MS) });
    });
  });

  handleFrom(main, 'open-external', async (url: unknown) => {
    if (!isWebUrl(url)) throw new Error('Only web links can open in the browser');
    await shell.openExternal(url);
  });

  // Over-the-air updates: the page downloads a release, and this checks and installs it. See updates.ts.
  if (!__BUILD__.devUrl && existsSync(join(WEB_ROOT, 'version.json'))) bundles = webBundles(join(app.getPath('userData'), 'web'), WEB_ROOT);
  handleFrom(main, 'updates:install', (release: unknown) => {
    if (!bundles) throw new Error('This build takes no updates');
    bundles.install(release as DownloadedRelease, web.root);
  });
  handleFrom(main, 'updates:staged', () => {
    const next = bundles?.newest();
    return next && next.build > web.build ? next.build : null;
  });
  handleFrom(main, 'updates:rolledBack', () => {
    const build = rolledBack;
    rolledBack = null;
    return build;
  });
  handleFrom(main, 'updates:apply', () => {
    if (bundles && bundles.newest().build > web.build) loadPage();
  });

  // The app replacing itself, checked against the release key and the app record before anything downloads.
  if (bundles && selfUpdating() && __BUILD__.downloadsOrigin) {
    appUpdater = appUpdates({
      // Loaded only here: electron-updater makes its Squirrel.Mac updater as it loads.
      updater: (__E2E__ ? (globalThis as unknown as { multiscaleE2eUpdater: Updater }).multiscaleE2eUpdater : (require('electron-updater') as { autoUpdater: Updater }).autoUpdater),
      squirrel,
      info: bundles.embedded,
      downloadsOrigin: __BUILD__.downloadsOrigin,
      appPath: appPath(),
      dataDir: app.getPath('userData'),
      access: accessSync,
      beforeQuit: () => {
        quitting = true;
      },
    });
  }
  ipcMain.on('app-updates:available', (event) => {
    event.returnValue = !!appUpdater;
  });
  const appUpdates_ = () => {
    if (!appUpdater) throw new Error('This app does not update itself');
    return appUpdater;
  };
  handleFrom(main, 'app-updates:place', () => appUpdates_().place());
  handleFrom(main, 'app-updates:staged', () => appUpdates_().staged());
  handleFrom(main, 'app-updates:download', async (release: unknown) => {
    await appUpdates_().download(release as SignedRelease, (percent) => mainWindow.webContents.send('app-updates:progress', percent));
    if (hotkey) trayMenu(hotkey.get().accelerator);
  });
  handleFrom(main, 'app-updates:install', (release: unknown) => appUpdates_().install(release as SignedRelease));
  handleFrom(main, 'app-updates:restart', () => appUpdates_().restart());
  handleFrom(main, 'app-updates:move', async () => void (await moveToApplications()));
  handleFrom(main, 'app-updates:updated', () => appUpdates_().updated());
  handleFrom(main, 'app-updates:moved', () => {
    const answer = movedHere;
    movedHere = false;
    return answer;
  });
  handleFrom(main, 'app-updates:built', () => appUpdates_().built());
  ipcMain.on('updates:ready', (event) => {
    if (event.sender !== mainWindow.webContents) return;
    clearTimeout(trial);
    trial = undefined;
    if (bundles && web.root !== WEB_ROOT) bundles.confirm(web.build);
  });

  ipcMain.on('screen-reader:get', (event) => {
    event.returnValue = app.isAccessibilitySupportEnabled();
  });
  ipcMain.on('app:signin-uri', (event) => {
    event.returnValue = `${__BUILD__.scheme}://auth/callback`;
  });
  ipcMain.on('app:ready', (event) => {
    if (event.sender !== mainWindow.webContents) return;
    pageReady = true;
    for (const send of waitingForPage) send();
    waitingForPage = [];
    for (const url of heldLinks.splice(0)) mainWindow.webContents.send('deep-link', url);
    // After the page, so it doesn't slow the app's own start.
    if (!captureWindow) createCaptureWindow();
  });
  // Edit › Undo that the page left to the focused text field.
  ipcMain.on('edit:text-undo', (event) => {
    if (event.sender === mainWindow.webContents) mainWindow.webContents.undo();
  });
  // What Edit › Undo says, as the page's undo history and focus change. A label can't change on a menu macOS has drawn,
  // so the menu bar is made again.
  ipcMain.on('edit:undo-item', (event, item: unknown) => {
    const checked = undoItem(item);
    if (event.sender !== mainWindow.webContents || !checked) return;
    pageUndo = checked;
    setAppMenu();
  });

  // The menu bar's commands work while the page takes them.
  ipcMain.on('menu:on', (event, options: unknown) => {
    if (event.sender !== mainWindow.webContents) return;
    pageMenu = menuOptions(options);
    setAppMenu();
  });
  ipcMain.on('unsaved', (event, name: unknown) => {
    if (event.sender === mainWindow.webContents) unsaved = isTitle(name) ? name : null;
  });

  // The capture key over a dialog of the page's: the panel after all.
  ipcMain.on('capture:panel', (event) => {
    if (event.sender === mainWindow.webContents) app.emit(CAPTURE_EVENT);
  });

  const saveThroughPage = savesThroughPage();
  handleFrom(capture, 'capture:save', async (text: unknown) => {
    const title = cleanCapture(text);
    if (!title) throw new Error('Nothing to save');
    await saveThroughPage(title);
    // The panel shows what it saved, then asks to be put away.
    return title;
  });
  handleFrom(capture, 'capture:dismiss', () => captureWindow?.hide());

  // The pages use nothing a browser asks permission for: reminders notify from this process, and copy and paste go
  // through the Edit menu. Electron grants every request and check unless told otherwise, so each is refused.
  session.defaultSession.setPermissionRequestHandler((_webContents, _permission, callback) => callback(false));
  session.defaultSession.setPermissionCheckHandler(() => false);
  registerAppScheme();
  const { wasOpenedAtLogin } = app.getLoginItemSettings();
  createMainWindow(rollbackOpenTransaction, wasOpenedAtLogin);
  (app as NodeJS.EventEmitter).on(CAPTURE_EVENT, openCapture);
  (app as NodeJS.EventEmitter).on(CAPTURE_KEY_EVENT, pressCapture);
  const keys = captureHotkey(join(app.getPath('userData'), 'capture-shortcut.json'), globalShortcut, () => app.emit(CAPTURE_KEY_EVENT));
  hotkey = keys;
  setAppMenu();
  handleFrom(main, 'shortcut:get', () => keys.get());
  handleFrom(main, 'shortcut:set', (accelerator: unknown) => {
    const ok = keys.set(accelerator);
    if (ok) {
      trayMenu(keys.get().accelerator);
      setAppMenu();
    }
    return ok;
  });
  createTray(keys.get().accelerator);
  movedHere = existsSync(join(app.getPath('userData'), MOVED_FILE));
  startAtLoginOnFirstRun();

  app.on('activate', showMain);
  app.on('second-instance', showMain);
  app.on('will-quit', () => {
    globalShortcut.unregisterAll();
    sqlite.close();
  });
}

protocol.registerSchemesAsPrivileged([{ scheme: APP_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true } }]);

// open-url can arrive before ready when a link is what started the app.
app.on('open-url', (event, url) => {
  event.preventDefault();
  deliverDeepLink(url);
});
app.on('before-quit', () => {
  quitting = true;
});
app.on('window-all-closed', () => undefined);

if (!app.requestSingleInstanceLock()) {
  // A copy opened from a disk image while another runs only brings that one forward, so it says how to move it.
  if (selfUpdating() && readOnlyPlace(appPath(), accessSync)) {
    void app.whenReady().then(async () => {
      await ask({ type: 'info', message: `${__BUILD__.name} is already open`, detail: 'Quit it from its icon in the menu bar, then open this copy again to move it to Applications.', buttons: ['OK'] });
      app.quit();
    });
  } else app.quit();
} else {
  // An unpackaged run would register the bare Electron binary, which can't open this app.
  if (app.isPackaged) app.setAsDefaultProtocolClient(__BUILD__.scheme);
  void app.whenReady().then(async () => {
    try {
      // Holding the lock, no older copy runs, so a move can replace it.
      if (await offerMove()) return;
      start();
    } catch (err) {
      console.error("The app couldn't start", err);
      const options = { type: 'error' as const, message: `${__BUILD__.name} couldn't start`, detail: String(err).split('\n')[0]!, buttons: ['Quit'] };
      if (testAnswer(options) === null) dialog.showMessageBoxSync(options);
      app.exit(1);
    }
  });
}
