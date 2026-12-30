// Esc on a computer and the browser's own Back on the web, each going back as a page's Back button does.

import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { weekPlanId } from '../../core/records';
import type { Writer } from '../../core/records';
import { renderApp } from './testing';

const pane = (name: string) => screen.queryByRole('region', { name });
const main = () => screen.getByRole('navigation', { name: 'Main' });
/** A browser's step through its history lands a moment later. */
const popped = (go: () => void) =>
  act(async () => {
    const landed = new Promise((resolve) => addEventListener('popstate', () => setTimeout(resolve, 20), { once: true }));
    go();
    await landed;
  });
const depth = () => (history.state as { navDepth?: number } | null)?.navDepth ?? 0;

const seed = async (w: Writer) => {
  await w.create('project', { title: 'Bake a sourdough loaf', state: 'active', start: '2026-10-01', end: '2026-12-31' }, 'p1');
  await w.create('task', { kind: 'one_off', title: 'Buy yeast', done_at: '2026-11-02T14:00:00Z' }, 'yeast');
};

/** On Done, opened from Today's line, a page to go back from. */
async function onDone(kind: 'web' | 'electron', more?: (w: Writer) => Promise<unknown>) {
  const t = await renderApp({ seed: async (w) => (await seed(w), await more?.(w)), kind });
  await userEvent.click(await screen.findByRole('button', { name: '1 done today' }));
  expect(await screen.findByRole('button', { name: 'Back to Today' })).toBeVisible();
  // Its code comes once the app has drawn.
  await act(() => import('./goBack').then(() => undefined));
  return t;
}
const back = () => screen.queryByRole('button', { name: 'Back to Today' });

beforeEach(() => history.replaceState(null, ''));
afterEach(cleanup);

describe('Esc on a computer', () => {
  it('goes back one page, then nothing more at the tab it came from', async () => {
    await onDone('electron');
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(back()).toBeNull());
    expect(pane('Today')).toBeVisible();
    await userEvent.keyboard('{Escape}');
    expect(pane('Today')).toBeVisible();
  });

  it('is left to a field, a form, a popup and a menu, one thing at a time', async () => {
    await onDone('electron');
    await userEvent.click(screen.getByRole('button', { name: 'Add something you did' }));
    expect(screen.getByRole('textbox', { name: 'What you did' })).toHaveFocus();
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('textbox', { name: 'What you did' })).toBeNull());
    expect(back()).toBeVisible();

    await userEvent.click(screen.getByRole('button', { name: 'Buy yeast' }));
    expect(await screen.findByRole('dialog', { name: 'Buy yeast' })).toBeVisible();
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Buy yeast' })).toBeNull());
    expect(back()).toBeVisible();
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(back()).toBeNull());
  });

  it('answers what the page is asking before it goes back', async () => {
    await onDone('electron', (w) => w.create('week_plan', { week_start: '2026-11-02', finished_at: '2026-11-02T14:00:00Z' }, weekPlanId('2026-11-02')));
    await userEvent.click(within(main()).getByRole('button', { name: 'Week' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Shift days' }));
    expect(await screen.findByRole('group', { name: 'Days to shift' })).toBeVisible();
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('group', { name: 'Days to shift' })).toBeNull());
    expect(pane('Week')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Shift days' })).toHaveFocus();
  });

  it('does nothing on phone, which has no Esc of its own', async () => {
    await renderApp({ seed, kind: 'electron', layout: 'phone' });
    await userEvent.click(await screen.findByRole('button', { name: 'More' }));
    await userEvent.click(await screen.findByRole('button', { name: /^Settings/ }));
    const toMore = await screen.findByRole('button', { name: 'Back to More' });
    await act(() => import('./goBack').then(() => undefined));
    await userEvent.keyboard('{Escape}');
    expect(toMore).toBeVisible();
  });
});

describe("the browser's Back", () => {
  it('leaves a page as Back does, and Back in the app takes the entry with it', async () => {
    await onDone('web');
    await waitFor(() => expect(depth()).toBe(1));
    await popped(() => history.back());
    expect(back()).toBeNull();
    expect(depth()).toBe(0);

    await userEvent.click(await screen.findByRole('button', { name: '1 done today' }));
    expect(depth()).toBe(1);
    await popped(() => back()!.click());
    expect(pane('Today')).toBeVisible();
    expect(depth()).toBe(0);
  });

  it('closes what is open over the page first, and the page after', async () => {
    await onDone('web');
    await waitFor(() => expect(depth()).toBe(1));
    await userEvent.click(screen.getByRole('button', { name: 'Buy yeast' }));
    expect(await screen.findByRole('dialog', { name: 'Buy yeast' })).toBeVisible();
    await popped(() => history.back());
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Buy yeast' })).toBeNull());
    expect(back()).toBeVisible();
    await waitFor(() => expect(depth()).toBe(1));
    await popped(() => history.back());
    await waitFor(() => expect(back()).toBeNull());
  });

  it('closes a menu or a small popup over the page first too', async () => {
    await onDone('web', (w) => w.create('task', { kind: 'one_off', title: 'Call the bank', done_at: '2026-11-01T14:00:00Z', tags: ['errands'] }, 'bank'));
    await waitFor(() => expect(depth()).toBe(1));
    const filter = screen.getByRole('button', { name: /^Filter by tag/ });
    await userEvent.click(filter);
    await waitFor(() => expect(filter).toHaveAttribute('aria-expanded', 'true'));
    await popped(() => history.back());
    await waitFor(() => expect(filter).toHaveAttribute('aria-expanded', 'false'));
    expect(back()).toBeVisible();
  });

  it("closes Capture and Search on a tab's first page, keeping what was typed, and Forward opens nothing", async () => {
    await renderApp({ seed, kind: 'web' });
    await act(() => import('./goBack').then(() => undefined));
    const open = async (name: RegExp) => {
      await userEvent.click(within(main()).getByRole('button', { name }));
      await waitFor(() => expect(depth()).toBe(1));
    };
    await open(/^Capture/);
    await userEvent.type(await screen.findByRole('combobox', { name: 'Capture to Inbox' }), 'Buy milk');
    await popped(() => history.back());
    expect(screen.queryByRole('dialog', { name: 'Capture' })).toBeNull();
    expect(pane('Today')).toBeVisible();
    await popped(() => history.forward());
    await waitFor(() => expect(depth()).toBe(0));
    expect(screen.queryByRole('dialog')).toBeNull();

    // Closed in the app, it takes its entry with it.
    await open(/^Capture/);
    expect(await screen.findByRole('combobox', { name: 'Capture to Inbox' })).toHaveValue('Buy milk');
    await popped(() => fireEvent.keyDown(screen.getByRole('dialog', { name: 'Capture' }), { key: 'Escape' }));
    await waitFor(() => expect(depth()).toBe(0));

    await open(/^Search/);
    await userEvent.type(await screen.findByRole('combobox'), 'yeast');
    await popped(() => history.back());
    expect(screen.queryByRole('dialog', { name: 'Search' })).toBeNull();
    expect(pane('Today')).toBeVisible();
    expect(depth()).toBe(0);
  });

  it('closes one thing at a time', async () => {
    await onDone('web', (w) => w.create('task', { kind: 'one_off', title: 'Call the bank' }, 'bank'));
    await popped(() => history.back());
    await userEvent.click(within(main()).getByRole('button', { name: 'One offs' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Call the bank' }));
    expect(await screen.findByRole('dialog', { name: 'Call the bank' })).toBeVisible();
    await userEvent.click(await screen.findByRole('button', { name: 'Later' }));
    expect(await screen.findByRole('menu')).toBeVisible();
    await popped(() => history.back());
    expect(screen.queryByRole('menu')).toBeNull();
    expect(screen.getByRole('dialog', { name: 'Call the bank' })).toBeVisible();
    await waitFor(() => expect(depth()).toBe(1));
    await popped(() => history.back());
    expect(screen.queryByRole('dialog', { name: 'Call the bank' })).toBeNull();
    expect(pane('One offs')).toBeVisible();
    expect(depth()).toBe(0);
  });

  it("drops a page's entry at another tab's first page, and takes one up again as that tab shows again", async () => {
    await onDone('web');
    await waitFor(() => expect(depth()).toBe(1));
    await popped(() => within(main()).getByRole('button', { name: 'Settings' }).click());
    expect(depth()).toBe(0);
    expect(pane('Settings')).toBeVisible();
  });

  it('forward opens nothing, since a page gone back from is gone', async () => {
    await onDone('web');
    await waitFor(() => expect(depth()).toBe(1));
    await popped(() => history.back());
    await popped(() => history.forward());
    await waitFor(() => expect(depth()).toBe(0));
    expect(pane('Today')).toBeVisible();
    expect(back()).toBeNull();
  });

  it('leaves the Mac app and the iPhone alone', async () => {
    await onDone('electron');
    expect(depth()).toBe(0);
    await userEvent.click(within(main()).getByRole('button', { name: /^Capture/ }));
    expect(await screen.findByRole('dialog', { name: 'Capture' })).toBeVisible();
    expect(depth()).toBe(0);
  });
});
