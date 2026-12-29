// The menu bar and the menu bar icon's menu, each command's words and keys from the one list (src/platform/commands.ts),
// with what the page and the capture shortcut have set. main.ts draws them, and makes it again whenever one of
// those changes, as a label can't change on a menu macOS has drawn.

import type { MenuItemConstructorOptions } from 'electron';
import { APP, menuTitle, PLACES } from '../src/platform/commands';
import type { Command } from '../src/platform/commands';
import type { UndoItem } from '../src/platform/types';

export interface MenuBar {
  /** The app's name, which its own menu carries. */
  name: string;
  /** Only a build against the dev server reloads its page and opens developer tools. */
  develop: boolean;
  /** Whether the page takes the app's commands: not while it loads, nor before setup ends. */
  on: boolean;
  /** Whether the app updates itself, so there's an update to look for. */
  updates: boolean;
  /** The capture shortcut, as an accelerator. */
  capture: string | null;
  undo: UndoItem;
  /** Edit › Undo, which needs the window it was chosen in. */
  onUndo: NonNullable<MenuItemConstructorOptions['click']>;
  /** A command the page runs, as the button that does the same would, chosen or by its key. */
  send(command: string, byKey: boolean): void;
}

/** aria-keyshortcuts' names as an accelerator: Meta+1 is Command+1. */
const acceleratorOf = (keys: string) => keys.replace('Meta', 'Command');

/** The menu bar icon's menu: the window, then the commands worth having with it closed, then quitting. */
export function trayItems(tray: { name: string; capture: string; on: boolean; open(): void; press(): void; send(command: string): void; restart: (() => void) | null }): MenuItemConstructorOptions[] {
  return [
    { label: `Open ${tray.name}`, click: tray.open },
    // It shows the key, so it does what the key does.
    { label: menuTitle(APP.capture.words), accelerator: tray.capture, click: tray.press },
    { label: menuTitle(APP.search.words), enabled: tray.on, click: () => tray.send('search') },
    { label: `${menuTitle(PLACES.settings.words)}…`, enabled: tray.on, click: () => tray.send('settings') },
    { type: 'separator' },
    // A ready app update, in its own group above Quit. Quit always quits: an update installs then, and doesn't reopen.
    ...(tray.restart ? [{ label: 'Restart to Update', click: tray.restart }, { type: 'separator' as const }] : []),
    { label: `Quit ${tray.name}`, role: 'quit' },
  ];
}

export function menuBar(bar: MenuBar): MenuItemConstructorOptions[] {
  const command = (id: string, { words, keys }: Command, accelerator = keys && acceleratorOf(keys)): MenuItemConstructorOptions => ({
    id,
    label: menuTitle(words),
    enabled: bar.on,
    ...(accelerator ? { accelerator } : {}),
    click: (_item, _window, event) => bar.send(id, !!event.triggeredByAccelerator),
  });
  const develop: MenuItemConstructorOptions[] = bar.develop ? [{ role: 'reload' }, { role: 'forceReload' }, { role: 'toggleDevTools' }, { type: 'separator' }] : [];
  return [
    {
      label: bar.name,
      submenu: [
        { role: 'about' },
        ...(bar.updates ? [command('updates', APP.updates)] : []),
        { type: 'separator' },
        command('settings', { ...PLACES.settings, words: `${PLACES.settings.words}…` }),
        { type: 'separator' },
        { role: 'services' },
        { type: 'separator' },
        { role: 'hide' },
        { role: 'hideOthers' },
        { role: 'unhide' },
        { type: 'separator' },
        { role: 'quit' },
      ],
    },
    { label: 'File', submenu: [command('capture', APP.capture, bar.capture ?? undefined), command('search', APP.search)] },
    // Electron's own Edit menu on the Mac, but for Undo.
    {
      role: 'editMenu',
      submenu: [
        { id: 'undo', ...bar.undo, accelerator: 'CmdOrCtrl+Z', click: bar.onUndo },
        { role: 'redo' },
        { type: 'separator' },
        { role: 'cut' },
        { role: 'copy' },
        { role: 'paste' },
        { role: 'pasteAndMatchStyle' },
        { role: 'delete' },
        { role: 'selectAll' },
        { type: 'separator' },
        { label: 'Speech', submenu: [{ role: 'startSpeaking' }, { role: 'stopSpeaking' }] },
      ],
    },
    { label: 'View', submenu: [...develop, { role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomOut' }, { type: 'separator' }, { role: 'togglefullscreen' }] },
    { label: 'Go', submenu: Object.entries(PLACES).filter(([id]) => id !== 'settings').map(([id, place]) => command(`go:${id}`, place)) },
    // Close hides the window, as its red button does.
    { role: 'windowMenu', submenu: [{ role: 'minimize' }, { role: 'zoom' }, { role: 'close' }, { type: 'separator' }, { role: 'front' }] },
    { role: 'help', submenu: [command('whats-new', APP['whats-new']), command('shortcuts', APP.shortcuts)] },
  ];
}
