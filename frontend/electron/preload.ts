// Runs sandboxed before the page. The page gets these calls and nothing else from Electron.

import { contextBridge, ipcRenderer } from 'electron';
import type { IpcRendererEvent } from 'electron';
import type { NativeAppUpdates } from '../src/core/updates';
import type { ElectronBridge } from './bridge';

function subscribe<A extends unknown[]>(channel: string, listener: (...args: A) => void) {
  const handler = (_event: IpcRendererEvent, ...args: unknown[]) => listener(...(args as A));
  ipcRenderer.on(channel, handler);
  return () => void ipcRenderer.off(channel, handler);
}

// This page load, named on each database call, so the main process can refuse a page once the next one has replaced it
// (electron/pageCalls.ts). The preload runs again for every load.
const page = crypto.randomUUID();

// Edit › Undo goes to the page's listener, which returns false to leave it to a text field. A page from before it sets
// none, and its text fields keep their undo.
let undo: (() => boolean) | undefined;
ipcRenderer.on('edit:undo', () => {
  if (!undo?.()) ipcRenderer.send('edit:text-undo');
});

// Whether an assistive app reads the screen, kept up to date as VoiceOver is turned on and off.
let screenReader = ipcRenderer.sendSync('screen-reader:get') === true;
ipcRenderer.on('screen-reader', (_event, on: boolean) => void (screenReader = on));

// Whether macOS lets the app notify, kept up to date as a notification shows or is refused.
let mayNotify = ipcRenderer.sendSync('notifications:state:get') as NotificationPermission;
ipcRenderer.on('notifications:state', (_event, state: NotificationPermission) => void (mayNotify = state));

const bridge: ElectronBridge = {
  signInRedirectUri: ipcRenderer.sendSync('app:signin-uri') as string,
  db: {
    exec: (sql) => ipcRenderer.invoke('db:exec', page, sql),
    all: (sql, values) => ipcRenderer.invoke('db:all', page, sql, values),
    run: (sql, values) => ipcRenderer.invoke('db:run', page, sql, values),
  },
  notifications: {
    requestPermission: () => ipcRenderer.invoke('notifications:permission'),
    replaceAll: (reminders) => ipcRenderer.invoke('notifications:replace', reminders),
    cancel: (ids) => ipcRenderer.invoke('notifications:cancel', ids),
    clear: () => ipcRenderer.invoke('notifications:clear'),
    scheduled: () => ipcRenderer.invoke('notifications:scheduled'),
    onResponse: (listener) => subscribe('notification:response', listener),
    permission: {
      state: () => mayNotify,
      ask: () => ipcRenderer.invoke('notifications:ask'),
      onChange: (listener) => subscribe('notifications:state', () => listener()),
      openSettings: () => ipcRenderer.invoke('notifications:settings'),
    },
  },
  tokens: {
    get: (key) => ipcRenderer.invoke('tokens:get', key),
    set: (key, value) => ipcRenderer.invoke('tokens:set', key, value),
    remove: (key) => ipcRenderer.invoke('tokens:remove', key),
  },
  openExternal: (url) => ipcRenderer.invoke('open-external', url),
  onDeepLink: (listener) => subscribe('deep-link', listener),
  onWake: (listener) => subscribe('power:wake', listener),
  onCapture: (listener) => subscribe('capture:save', listener),
  captureDone: (id, error) => ipcRenderer.send('capture:done', id, error),
  ready: () => ipcRenderer.send('app:ready'),
  setAppearance: (appearance) => ipcRenderer.invoke('appearance:set', appearance),
  showMenu: (items) => ipcRenderer.invoke('menu:show', items),
  onUndo: (listener) => {
    undo = listener;
    return () => {
      if (undo === listener) undo = undefined;
    };
  },
  screenReader: () => screenReader,
  setUndoItem: (item) => ipcRenderer.send('edit:undo-item', item),
  updates: {
    install: (release) => ipcRenderer.invoke('updates:install', release),
    staged: () => ipcRenderer.invoke('updates:staged'),
    apply: () => ipcRenderer.invoke('updates:apply'),
    ready: () => ipcRenderer.send('updates:ready'),
    rolledBack: () => ipcRenderer.invoke('updates:rolledBack'),
    // On a packaged app that replaces itself (electron/appUpdates.ts).
    ...(ipcRenderer.sendSync('app-updates:available')
      ? {
          app: {
            place: () => ipcRenderer.invoke('app-updates:place'),
            staged: () => ipcRenderer.invoke('app-updates:staged'),
            async download(release, progress) {
              const onProgress = (_event: unknown, percent: number) => progress(percent);
              ipcRenderer.on('app-updates:progress', onProgress);
              try {
                await ipcRenderer.invoke('app-updates:download', release);
              } finally {
                ipcRenderer.removeListener('app-updates:progress', onProgress);
              }
            },
            install: (release) => ipcRenderer.invoke('app-updates:install', release),
            restart: () => ipcRenderer.invoke('app-updates:restart'),
            move: () => ipcRenderer.invoke('app-updates:move'),
            updated: () => ipcRenderer.invoke('app-updates:updated'),
            moved: () => ipcRenderer.invoke('app-updates:moved'),
            built: () => ipcRenderer.invoke('app-updates:built'),
          } satisfies NativeAppUpdates,
        }
      : {}),
  },
  captureShortcut: {
    get: () => ipcRenderer.invoke('shortcut:get'),
    set: (accelerator) => ipcRenderer.invoke('shortcut:set', accelerator),
  },
  energy: { sample: () => ipcRenderer.invoke('energy:sample') },
  attachments: true,
};

contextBridge.exposeInMainWorld('multiscaleElectron', bridge);
