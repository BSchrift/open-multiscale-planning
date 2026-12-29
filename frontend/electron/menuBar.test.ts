import { describe, expect, it, vi } from 'vitest';
import type { MenuItemConstructorOptions } from 'electron';
import { menuBar, trayItems } from './menuBar';
import type { MenuBar } from './menuBar';

const bar = (options: Partial<MenuBar> = {}): MenuBar => ({
  name: 'Multiscale',
  develop: false,
  on: true,
  updates: true,
  capture: 'Shift+Command+Space',
  undo: { label: 'Undo', enabled: true },
  onUndo: () => undefined,
  send: () => undefined,
  ...options,
});
const items = (menu: MenuItemConstructorOptions[], label: string) =>
  (menu.find((m) => m.label === label || m.role === label)!.submenu as MenuItemConstructorOptions[]).map((i) => (i.type === 'separator' ? '-' : [i.label ?? i.role, i.accelerator].filter(Boolean).join(' ')));

describe('the menu bar', () => {
  it("has the app's own commands where a Mac keeps them, with their keys", () => {
    const menu = menuBar(bar());
    expect(menu.map((m) => m.label ?? m.role)).toEqual(['Multiscale', 'File', 'editMenu', 'View', 'Go', 'windowMenu', 'help']);
    expect(items(menu, 'Multiscale').slice(0, 5)).toEqual(['about', 'Check for Updates…', '-', 'Settings… Command+,', '-']);
    expect(items(menu, 'File')).toEqual(['Capture Shift+Command+Space', 'Search Command+K']);
    expect(items(menu, 'Go')).toEqual(['Today Command+1', 'Inbox Command+2', 'Week Command+3', 'Plan Command+4', 'Goals Command+5', 'One Offs Command+6', 'Notes Command+7', 'Analytics Command+8', 'Done Command+9']);
    expect(items(menu, 'help')).toEqual(["What's New", 'Keyboard Shortcuts']);
  });

  it("leaves out Check for Updates… in an app that doesn't update itself, and the reload and developer tools of a release", () => {
    expect(items(menuBar(bar({ updates: false })), 'Multiscale')).not.toContain('Check for Updates…');
    expect(items(menuBar(bar()), 'View')).not.toContain('reload');
    expect(items(menuBar(bar({ develop: true })), 'View')).toContain('reload');
  });

  it('greys out its commands while the page takes none, and says which was chosen, and whether by its key', () => {
    const send = vi.fn();
    const search = (menu: MenuItemConstructorOptions[]) => (menu.find((m) => m.label === 'File')!.submenu as MenuItemConstructorOptions[])[1]!;
    expect(search(menuBar(bar({ on: false }))).enabled).toBe(false);
    const item = search(menuBar(bar({ send })));
    expect(item.enabled).toBe(true);
    item.click!({} as never, undefined, { triggeredByAccelerator: true } as never);
    item.click!({} as never, undefined, {} as never);
    expect(send.mock.calls).toEqual([['search', true], ['search', false]]);
  });

  it("the menu bar icon's menu has Capture, Search and Settings from the same list, a ready update, and quits by name", () => {
    const tray = { name: 'Multiscale', capture: 'Alt+Space', on: true, open: vi.fn(), press: vi.fn(), send: vi.fn(), restart: null };
    const labels = (items: MenuItemConstructorOptions[]) => items.map((i) => (i.type === 'separator' ? '-' : [i.label, i.accelerator].filter(Boolean).join(' ')));
    expect(labels(trayItems(tray))).toEqual(['Open Multiscale', 'Capture Alt+Space', 'Search', 'Settings…', '-', 'Quit Multiscale']);
    expect(labels(trayItems({ ...tray, restart: () => undefined })).slice(-4)).toEqual(['-', 'Restart to Update', '-', 'Quit Multiscale']);
  });
});
