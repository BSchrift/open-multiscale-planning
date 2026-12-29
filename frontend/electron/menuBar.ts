// The menu bar, from what the page and the capture shortcut have set. main.ts draws it, and makes it again whenever one of
// those changes, as a label can't change on a menu macOS has drawn.

import type { MenuItemConstructorOptions } from 'electron';
import type { UndoItem } from '../src/platform/types';

/** The places in Go, on ⌘1 to ⌘9, in the sidebar's order and words, which Shell.test.tsx keeps the same. */
export const PLACES = [
  ['today', 'Today'],
  ['inbox', 'Inbox'],
  ['week', 'Week'],
  ['plan', 'Plan'],
  ['goals', 'Goals'],
  ['oneoffs', 'One Offs'],
  ['notes', 'Notes'],
  ['analytics', 'Analytics'],
  ['done', 'Done'],
] as const;

export interface MenuBar {
  /** The app's name, which its own menu carries. */
  name: string;
  /** Only a build against the dev server reloads its page and opens developer tools. */
  develop: boolean;
  /** Whether the page takes the app's commands: not while it loads, nor before setup ends. */
  on: boolean;
  /** Whether the app updates itself, so there's an update to look for. */
  updates: boolean;
  undo: UndoItem;
  /** Edit › Undo, which needs the window it was chosen in. */
  onUndo: NonNullable<MenuItemConstructorOptions['click']>;
  /** A command the page runs, as the button that does the same would, chosen or by its key. */
  send(command: string, byKey: boolean): void;
}

export function menuBar(bar: MenuBar): MenuItemConstructorOptions[] {
  const command = (label: string, id: string, accelerator?: string | null): MenuItemConstructorOptions => ({
    id,
    label,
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
        ...(bar.updates ? [command('Check for Updates…', 'updates')] : []),
        { type: 'separator' },
        command('Settings…', 'settings', 'Command+,'),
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
    // The app's own Capture, as the sidebar's button opens. The shortcut opens the panel, so its keys aren't shown here.
    { label: 'File', submenu: [command('Capture', 'capture'), command('Search', 'search', 'Command+K')] },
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
    { label: 'Go', submenu: PLACES.map(([id, label], i) => command(label, `go:${id}`, `Command+${i + 1}`)) },
    // Close hides the window, as its red button does.
    { role: 'windowMenu', submenu: [{ role: 'minimize' }, { role: 'zoom' }, { role: 'close' }, { type: 'separator' }, { role: 'front' }] },
    { role: 'help', submenu: [command("What's New", 'whats-new'), command('Keyboard Shortcuts', 'shortcuts')] },
  ];
}
