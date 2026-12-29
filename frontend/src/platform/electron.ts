// The desktop app's device services. The main process owns SQLite, timers and the keychain, and this page reaches
// them through the preload bridge.

import type { ElectronBridge } from '../../electron/bridge';
import { systemClock } from '../core/clock';
import { openDb } from '../core/db';
import { transact } from '../core/records';
import { indexedDbFiles } from './attachment-files';
import { deepLinks, memoryLifecycle } from './memory';
import type { Platform } from './types';
import '../ui/styles/titlebar.css';

export async function createElectronPlatform(): Promise<Platform> {
  const bridge = window.multiscaleElectron as ElectronBridge;
  // The connection belongs to the main process and outlives this page.
  const db = await openDb({ ...bridge.db, close: async () => undefined });

  // Every write goes through this page's Db, whose queue keeps the capture window's save from landing inside another
  // transaction on the one connection, and whose change events update the screens.
  bridge.onCapture((id, title) => {
    transact(db, systemClock, (w) => w.create('task', { kind: 'inbox', title })).then(
      () => bridge.captureDone(id),
      (err: unknown) => bridge.captureDone(id, String(err)),
    );
  });

  const links = deepLinks();
  let heldLinks: string[] | null = [];
  bridge.onDeepLink((url) => (heldLinks ? heldLinks.push(url) : links.open(url)));

  const lifecycle = memoryLifecycle();
  window.addEventListener('focus', lifecycle.foreground);
  window.addEventListener('blur', lifecycle.background);

  // The page draws under the traffic lights, and says where the window is dragged from (styles/titlebar.css).
  if (bridge.titleBar) {
    document.documentElement.dataset.titlebar = bridge.titleBar;
    const scrolled = (event: Event) => event.target instanceof HTMLElement && event.target.matches('.pane') && event.target.toggleAttribute('data-scrolled', event.target.scrollTop > 0);
    document.addEventListener('scroll', scrolled, { capture: true, passive: true });
  }

  bridge.ready();

  return {
    kind: 'electron',
    db,
    database: 'better-sqlite3 in the main process',
    // A Mac app from before clear closes none already showing: an empty list is the most it can do.
    notifications: { ...bridge.notifications, clear: bridge.notifications.clear ?? (() => bridge.notifications.replaceAll([])) },
    tokens: bridge.tokens,
    lifecycle,
    files: indexedDbFiles,
    // A Mac app from before attachments keeps a content policy that doesn't reach their storage.
    ...(bridge.attachments ? {} : { filesBlocked: true as const }),
    openExternal: bridge.openExternal,
    // Its window navigates nowhere, so a download goes to the default browser.
    openDownload: bridge.openExternal,
    signInRedirectUri: bridge.signInRedirectUri,
    setAppearance: bridge.setAppearance,
    // Missing in a Mac app from before it, where the page draws a block's menu itself.
    ...(bridge.showMenu ? { showMenu: bridge.showMenu } : {}),
    ...(bridge.onMenu ? { onMenu: bridge.onMenu } : {}),
    ...(bridge.setUnsaved ? { setUnsaved: bridge.setUnsaved } : {}),
    ...(bridge.onUndo ? { onUndo: bridge.onUndo } : {}),
    ...(bridge.setUndoItem ? { setUndoItem: bridge.setUndoItem } : {}),
    updates: bridge.updates,
    captureShortcut: bridge.captureShortcut,
    // Missing in a Mac app from before it, which a downloaded web bundle can run in: that one syncs on focus as before.
    onWake: bridge.onWake,
    // The capture shortcut with the app's window in front opens its own Capture, the one with the details.
    ...(bridge.onOpenCapture ? { hotkey: { onCapture: bridge.onOpenCapture } } : {}),
    ...(bridge.screenReader ? { screenReader: bridge.screenReader } : {}),
    ...(bridge.energy ? { energy: bridge.energy } : {}),
    onDeepLink: (listener) => {
      const stop = links.onDeepLink(listener);
      // A link can start the app, and arrive before the first listener does.
      const held = heldLinks ?? [];
      heldLinks = null;
      held.forEach(links.open);
      return stop;
    },
  };
}
