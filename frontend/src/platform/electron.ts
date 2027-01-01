// The desktop app's device services. The main process owns SQLite, timers and the keychain, and this page reaches
// them through the preload bridge.

import type { ElectronBridge } from '../../electron/bridge';
import { captureTags } from '../core/captureTags';
import { captureTitle } from '../core/captureTitle';
import { systemClock } from '../core/clock';
import { openDb } from '../core/db';
import { tagList } from '../core/queries';
import { transact } from '../core/records';
import { tagWords } from '../core/tags';
import { indexedDbFiles } from './attachment-files';
import { deepLinks, memoryLifecycle } from './memory';
import type { Platform } from './types';

export async function createElectronPlatform(): Promise<Platform> {
  const bridge = window.multiscaleElectron as ElectronBridge;
  // The connection belongs to the main process and outlives this page.
  const db = await openDb({ ...bridge.db, close: async () => undefined });

  // Every write goes through this page's Db, whose queue keeps the capture window's save from landing inside another
  // transaction on the one connection, and whose change events update the screens. Tags typed at the end of the line
  // for tags someone has leave it for the task's tags; with no list to pick New tag from, any other #word stays, and a
  // line of only tags keeps its words as the title too.
  bridge.onCapture((id, title) => {
    transact(db, systemClock, async (w) => {
      const typed = tagWords(title).length ? captureTags(title, (await tagList(w.sql)).map((t) => t.tag)) : null;
      const named = (typed?.title && captureTitle(typed.title)) || title;
      return w.create('task', { kind: 'inbox', title: named, ...(typed?.tags.length ? { tags: typed.tags } : {}) });
    }).then(
      () => bridge.captureDone(id),
      (err: unknown) => bridge.captureDone(id, String(err)),
    );
  });

  // With no Capture to open, as when signed out, the window hears so and keeps its text.
  let openCapture: ((words: string) => void) | undefined;
  bridge.onCaptureOpen?.((id, words) => {
    openCapture?.(words);
    bridge.captureDone(id, openCapture ? undefined : 'Capture is not open to it');
  });

  const links = deepLinks();
  let heldLinks: string[] | null = [];
  bridge.onDeepLink((url) => (heldLinks ? heldLinks.push(url) : links.open(url)));

  const lifecycle = memoryLifecycle();
  window.addEventListener('focus', lifecycle.foreground);
  window.addEventListener('blur', lifecycle.background);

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
    ...(bridge.onUndo ? { onUndo: bridge.onUndo } : {}),
    ...(bridge.onCaptureKey ? { onCaptureKey: bridge.onCaptureKey } : {}),
    ...(bridge.setUndoItem ? { setUndoItem: bridge.setUndoItem } : {}),
    updates: bridge.updates,
    captureShortcut: bridge.captureShortcut,
    // Missing in a Mac app from before it, which a downloaded web bundle can run in: that one syncs on focus as before.
    onWake: bridge.onWake,
    // Missing in a Mac app from before it, whose page still opens Search on ⌘K.
    ...(bridge.onFind ? { onFind: bridge.onFind } : {}),
    // Missing in a Mac app from before it, whose window saves on ⌥Enter too.
    onCaptureOpen: (listener) => {
      openCapture = listener;
      return () => {
        if (openCapture === listener) openCapture = undefined;
      };
    },
    // Electron puts the app's name and version before Chrome's in the user agent, on every Mac app there is. The version is
    // 0.1.<build> (electron-build.mjs). In development the app is Electron itself, which adds none.
    appVersion: async () => {
      const version = /\/(\S+) Chrome\//.exec(navigator.userAgent)?.[1];
      return version ? { version, build: version.split('.').at(-1)! } : undefined;
    },
    ...(bridge.energy ? { energy: bridge.energy } : {}),
    ...(bridge.crashes ? { crashes: bridge.crashes } : {}),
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
