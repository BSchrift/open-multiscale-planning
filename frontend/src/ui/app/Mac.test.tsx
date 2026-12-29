import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LAST_BUILD_KEY, WHATS_NEW_SHOWN } from '../../core/whatsNew';
import { PLACES } from '../../platform/commands';
import type { Place } from '../../platform/commands';
import type { MenuOptions } from '../../platform/types';
import { WHATS_NEW } from '../../whatsNew';
import { DESKTOP_TABS, tabLabel } from './registry';
import { markAllSeen } from './WhatsNew';
import { fakeUpdater, renderApp } from './testing';
import type { HarnessOptions } from './testing';

const BUILD = Date.UTC(2026, 11, 15, 9) / 1000;

/** The app with a menu bar: `choose` runs a command as macOS sends it, and `state` is what the page last said of them. */
async function withMenu(options: HarnessOptions = {}) {
  let listener: ((command: string, byKey: boolean) => void) | null = null;
  const menu: { state: MenuOptions | null } = { state: null };
  const t = await renderApp({
    kind: 'electron',
    build: BUILD,
    onMenu: (state, listen) => {
      menu.state = state;
      listener = listen;
      return () => {
        menu.state = null;
        listener = null;
      };
    },
    ...options,
  });
  await waitFor(() => expect(menu.state).toEqual({ on: true, updates: !!options.updates }));
  const choose = (command: string, byKey = false) => listener!(command, byKey);
  return { t, menu, choose };
}

/** The screen in front, as telemetry reads it. */
const showing = () => document.documentElement.dataset.screen;

beforeEach(() => {
  localStorage.clear();
  markAllSeen();
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("the menu bar's commands", () => {
  it('the command list has the sidebar’s places in its order and words, and each opens its own', async () => {
    expect(Object.keys(PLACES)).toEqual(DESKTOP_TABS);
    expect(Object.values(PLACES).map((place) => place.words)).toEqual(DESKTOP_TABS.map(tabLabel));
    const { choose } = await withMenu();
    for (const id of (Object.keys(PLACES) as Place[]).filter((place) => place !== 'settings')) {
      choose(`go:${id}`);
      expect(await screen.findByRole('region', { name: tabLabel(id) })).toBeVisible();
    }
    choose('settings');
    expect(await screen.findByRole('region', { name: 'Settings' })).toBeVisible();
  });

  it('in the phone layout of a narrow window, a place with no tab opens under More', async () => {
    const { choose } = await withMenu({ layout: 'phone' });
    choose('go:oneoffs');
    expect(await screen.findByRole('region', { name: 'One offs' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'More' })).toHaveAttribute('aria-current', 'page');
    // Week is Today's there.
    choose('go:week');
    expect(await screen.findByRole('region', { name: 'Today' })).toBeVisible();
  });

  it('File opens Capture and Search, and all are greyed out while a dialog is open', async () => {
    const { choose, menu } = await withMenu();
    choose('capture');
    expect(await screen.findByRole('dialog', { name: 'Capture' })).toBeVisible();
    await waitFor(() => expect(menu.state?.on).toBe(false));
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(menu.state?.on).toBe(true));
    choose('search');
    await waitFor(() => expect(showing()).toBe('search'));
  });

  it("⌘K in a field stays the field's, while Search chosen from the menu opens", async () => {
    const { choose } = await withMenu();
    const now = showing();
    const field = document.createElement('input');
    document.body.append(field);
    field.focus();
    choose('search', true);
    expect(showing()).toBe(now);
    choose('search');
    await waitFor(() => expect(showing()).toBe('search'));
    field.remove();
  });

  it('Check for Updates… looks for one and shows Settings’ Updates', async () => {
    const updates = fakeUpdater({ state: 'current' });
    const { choose } = await withMenu({ updates });
    choose('updates');
    expect(await screen.findByText('Version 2026.12.15')).toBeVisible();
    expect(updates.check).toHaveBeenCalledOnce();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Check for updates' })).toHaveFocus());
  });

  it("Help › What's New lists the newest lines, seen or not, under the version", async () => {
    const { choose } = await withMenu();
    choose('whats-new');
    const dialog = await screen.findByRole('dialog', { name: "What's new" });
    expect(within(dialog).getByText('Version 2026.12.15')).toBeVisible();
    expect(within(dialog).getAllByRole('listitem').map((li) => li.textContent)).toEqual(WHATS_NEW.slice(0, WHATS_NEW_SHOWN).map((line) => line.text));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('Help › Keyboard Shortcuts lists the places, the capture keys chosen in Settings and Process’s keys, read out in words', async () => {
    const { choose } = await withMenu({ captureShortcut: { get: async () => ({ accelerator: 'Control+Alt+K', registered: true }), set: async () => true } });
    choose('shortcuts');
    const dialog = await screen.findByRole('dialog', { name: 'Keyboard shortcuts' });
    const row = (what: string) => within(dialog).getByText(what).closest('div')!;
    expect(row('Week')).toHaveTextContent('Command 3');
    expect(row('Settings')).toHaveTextContent('Command Comma');
    await waitFor(() => expect(row('Capture, from any app')).toHaveTextContent('Control Option K'));
    expect(within(dialog).getByRole('region', { name: 'Process: done with it' })).toHaveTextContent('Mark done');
  });
});

describe('the capture shortcut with the window in front', () => {
  it("opens the app's own Capture, and leaves the key to the panel over any other dialog", async () => {
    let press: () => boolean | void = () => undefined;
    const { choose } = await withMenu({ hotkey: { onCapture: (listener) => ((press = listener), () => undefined) } });
    expect(press()).toBe(true);
    expect(await screen.findByRole('dialog', { name: 'Capture' })).toBeVisible();
    // Pressed again, the open one stays.
    expect(press()).toBe(true);
    await userEvent.keyboard('{Escape}');
    choose('whats-new');
    await screen.findByRole('dialog', { name: "What's new" });
    expect(press()).toBe(false);
  });

  it('names the chosen keys on the sidebar’s button, and the page takes no keys of its own for it', async () => {
    await withMenu({ captureShortcut: { get: async () => ({ accelerator: 'Control+Alt+K', registered: true }), set: async () => true } });
    const button = screen.getByRole('button', { name: /^Capture/ });
    await waitFor(() => expect(button).toHaveAttribute('aria-keyshortcuts', 'Control+Alt+K'));
    expect(button).toHaveTextContent('⌃⌥K');
    fireEvent.keyDown(window, { code: 'Space', shiftKey: true, metaKey: true });
    expect(showing()).toBe('today');
  });
});

describe('after an update', () => {
  it('names the version once, the first time the window shows, whichever kind of update it was', async () => {
    localStorage.setItem(LAST_BUILD_KEY, String(BUILD - 1));
    const visible = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    await withMenu();
    expect(screen.queryByText('Updated to 2026.12.15.')).toBeNull();
    visible.mockReturnValue('visible');
    document.dispatchEvent(new Event('visibilitychange'));
    expect(await screen.findByText('Updated to 2026.12.15.')).toBeVisible();
    // It brought nothing this Mac hasn't seen.
    expect(screen.queryByRole('button', { name: "What's new" })).toBeNull();
    expect(localStorage.getItem(LAST_BUILD_KEY)).toBe(String(BUILD));
  });

  it("offers What's new when it brought lines, which are then seen", async () => {
    localStorage.clear();
    localStorage.setItem(LAST_BUILD_KEY, String(BUILD - 1));
    await withMenu();
    const toast = (await screen.findByText('Updated to 2026.12.15.')).closest<HTMLElement>('.toast')!;
    await userEvent.click(within(toast).getByRole('button', { name: "What's new" }));
    const dialog = await screen.findByRole('dialog', { name: "What's new" });
    expect(within(dialog).getAllByRole('listitem')).toHaveLength(WHATS_NEW_SHOWN);
    expect(localStorage.getItem('multiscale.whatsNew.seenIds')).toContain(String(WHATS_NEW[0]!.id));
  });

  it('says nothing on a new install, nor on the same build again', async () => {
    const first = await withMenu();
    await screen.findByRole('navigation', { name: 'Main' });
    first.t.unmount();
    await withMenu();
    expect(screen.queryByText(/^Updated/)).toBeNull();
  });
});
