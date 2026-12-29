import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Platform } from '../../platform/types';
import { renderApp } from '../app/testing';
import type { HarnessOptions } from '../app/testing';

/** A computer's mouse and keyboard, or a phone's touch screen. */
const pointer = (fine: boolean) =>
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: fine && query.includes('pointer: fine'), addEventListener: () => undefined, removeEventListener: () => undefined }));

beforeEach(() => pointer(true));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

/** The Inbox with one item, and its row. */
async function inboxRow(options: HarnessOptions = {}) {
  const t = await renderApp({ initial: { area: 'inbox', params: {} }, seed: (w) => w.create('task', { kind: 'inbox', title: 'Call the plumber' }), ...options });
  const name = await screen.findByRole('button', { name: 'Call the plumber' });
  return { t, name, row: name.closest<HTMLElement>('.inboxrow')! };
}

describe('a row’s menu', () => {
  it('opens on a right-click, on Shift-F10 and on the menu key, and closing it gives focus back', async () => {
    const { name, row } = await inboxRow();
    const opened = async () => {
      expect(await screen.findByRole('menu', { name: 'Call the plumber' })).toBeVisible();
      await userEvent.keyboard('{Escape}');
      expect(screen.queryByRole('menu')).toBeNull();
      expect(name).toHaveFocus();
    };
    fireEvent.contextMenu(row, { clientX: 40, clientY: 50 });
    await opened();
    fireEvent.keyDown(name, { key: 'F10', shiftKey: true });
    await opened();
    fireEvent.keyDown(name, { key: 'ContextMenu' });
    await opened();
  });

  it('opens the same ways in the phone layout of a zoomed window, and not on a phone, whose rows are held', async () => {
    const zoomed = await inboxRow({ layout: 'phone' });
    fireEvent.contextMenu(zoomed.row, { clientX: 40, clientY: 50 });
    expect(await screen.findByRole('menu', { name: 'Call the plumber' })).toBeVisible();
    cleanup();
    pointer(false);
    const phone = await inboxRow({ layout: 'phone' });
    fireEvent.contextMenu(phone.row, { clientX: 40, clientY: 50 });
    fireEvent.keyDown(phone.name, { key: 'F10', shiftKey: true });
    expect(screen.queryByRole('menu')).toBeNull();
  });
});

describe("in the Mac app, macOS's own menu", () => {
  it('has the items in its title case, opens where the row was clicked, and does what is chosen', async () => {
    const showMenu = vi.fn<NonNullable<Platform['showMenu']>>(async () => 'open');
    const { row } = await inboxRow({ showMenu });
    fireEvent.contextMenu(row, { clientX: 40, clientY: 50 });
    expect(await screen.findByRole('dialog', { name: 'Call the plumber' })).toBeVisible();
    expect(showMenu).toHaveBeenCalledOnce();
    const [items, at] = showMenu.mock.calls[0]!;
    expect(items.map((i) => ('type' in i ? '-' : i.label))).toEqual(['Process', 'Open', 'Delete']);
    expect(at).toEqual({ x: 40, y: 50 });
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('closed without a choice gives focus back', async () => {
    const { name, row } = await inboxRow({ showMenu: async () => null });
    fireEvent.contextMenu(row, { clientX: 40, clientY: 50 });
    await waitFor(() => expect(name).toHaveFocus());
  });

  it("is the page's own where macOS won't draw it", async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { row } = await inboxRow({ showMenu: () => Promise.reject(new Error('Bad menu')) });
    fireEvent.contextMenu(row, { clientX: 40, clientY: 50 });
    expect(within(await screen.findByRole('menu')).getAllByRole('menuitem').length).toBeGreaterThan(1);
  });
});

describe('keys in the phone layout of a zoomed window', () => {
  it('⌘K opens Search there, and does nothing with no keyboard', async () => {
    const screenNow = () => document.documentElement.dataset.screen;
    const key = { key: 'k', [/Mac/.test(navigator.platform) ? 'metaKey' : 'ctrlKey']: true };
    await inboxRow({ layout: 'phone' });
    fireEvent.keyDown(window, key);
    await waitFor(() => expect(screenNow()).toBe('search'));
    cleanup();
    pointer(false);
    await inboxRow({ layout: 'phone' });
    fireEvent.keyDown(window, key);
    expect(screenNow()).toBe('inbox');
  });
});
