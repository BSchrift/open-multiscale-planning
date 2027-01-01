// Esc on a computer and the browser's own Back on the web, each going back as a page's Back button does.

import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { weekPlanId } from '../../core/records';
import type { Writer } from '../../core/records';
import { over, overChanged } from '../components/useDialogFocus';
import { browserBack } from './goBack';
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

  it('starts again on another screen, as setup does once signed out, without leaving the app over a step still landing', async () => {
    let pages = 1;
    const on = { depth: () => pages, page: () => document.body, back: () => void pages-- };
    const first = browserBack(on);
    fireEvent.pointerUp(document.body);
    first.sync();
    const [entry, go] = [depth(), vi.spyOn(history, 'go')];
    let second: typeof first | undefined;
    await popped(() => {
      pages = 0;
      first.sync();
      first.stop();
      second = browserBack(on);
    });
    const [steps, landed] = [go.mock.calls, depth()];
    go.mockRestore();
    // It's its own from there.
    pages = 1;
    fireEvent.pointerUp(document.body);
    second!.sync();
    const next = depth();
    second!.stop();
    // One step for the one entry. A browser takes a second as well, off the app.
    expect({ entry, steps, landed, next }).toEqual({ entry: 1, steps: [[-1]], landed: 0, next: 1 });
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

  it('leaves out what a page out of sight still has open', async () => {
    await renderApp({ seed: async (w) => (await seed(w), await w.create('milestone', { project_id: 'p1', title: 'First loaf', due: '2026-11-20' }, 'm1')), kind: 'web', initial: { area: 'plan', params: { project: 'p1' } } });
    await act(() => import('./goBack').then(() => undefined));
    await userEvent.click(await screen.findByRole('button', { name: 'Add milestone' }));
    // With something typed it stays open as its page goes out of sight.
    await userEvent.type(within(screen.getByRole('dialog', { name: 'Add milestone' })).getByLabelText('Name'), 'Try rye');
    await userEvent.click(within(main()).getByRole('button', { name: 'Today' }));
    await userEvent.click(await screen.findByRole('button', { name: '1 done today' }));
    expect(document.querySelector('[role="dialog"]')).not.toBeNull();
    await waitFor(() => expect(depth()).toBe(1));
    // Esc is for the page in sight too.
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(back()).toBeNull());
    await userEvent.click(await screen.findByRole('button', { name: '1 done today' }));
    await waitFor(() => expect(depth()).toBe(1));
    await popped(() => history.back());
    expect(back()).toBeNull();
    expect(depth()).toBe(0);
  });

  it("closes a tag's colours in Settings", async () => {
    await renderApp({ seed: (w) => w.create('task', { kind: 'one_off', title: 'Buy yeast', tags: ['errands'] }, 'yeast'), kind: 'web' });
    await act(() => import('./goBack').then(() => undefined));
    await userEvent.click(within(main()).getByRole('button', { name: 'Settings' }));
    await userEvent.click(await screen.findByRole('button', { name: /color for tag errands/ }));
    expect(screen.getByRole('menu', { name: 'Color' })).toBeVisible();
    await waitFor(() => expect(depth()).toBe(1));
    await popped(() => history.back());
    expect(screen.queryByRole('menu', { name: 'Color' })).toBeNull();
    expect(pane('Settings')).toBeVisible();
  });

  it("closes the list under a page's field before it leaves the page", async () => {
    await renderApp({ seed: (w) => w.create('task', { kind: 'one_off', title: 'Buy yeast', tags: ['errands'] }, 'yeast'), kind: 'web' });
    await act(() => import('./goBack').then(() => undefined));
    await userEvent.click(within(main()).getByRole('button', { name: 'One offs' }));
    await userEvent.type(within(await screen.findByRole('form', { name: 'Add a one off' })).getByLabelText('Title'), 'Buy paint #err');
    expect(await screen.findByRole('listbox', { name: 'Tags' })).toBeVisible();
    await waitFor(() => expect(depth()).toBe(1));
    await popped(() => history.back());
    expect(screen.queryByRole('listbox', { name: 'Tags' })).toBeNull();
    expect(pane('One offs')).toBeVisible();
  });

  it("closes Process as Exit does, wherever focus is, and from Later's choices goes back to the card", async () => {
    await renderApp({
      seed: async (w) => {
        await seed(w);
        for (const [i, title] of ['Call the bank', 'Fix the gate'].entries()) await w.create('task', { kind: 'inbox', title }, `i${i}`);
      },
      kind: 'web',
    });
    await act(() => import('./goBack').then(() => undefined));
    await userEvent.click(within(main()).getByRole('button', { name: /^Inbox/ }));
    const open = async () => {
      await userEvent.click(await screen.findByRole('button', { name: /^Process 2 items/ }));
      const card = await screen.findByRole('dialog', { name: 'Process Inbox' });
      await waitFor(() => expect(depth()).toBe(1));
      return within(card);
    };
    const gone = () => expect(screen.queryByRole('dialog', { name: 'Process Inbox' })).toBeNull();
    // Focus is in the place field, where Esc would go to the title first.
    let card = await open();
    expect(card.getByRole('combobox')).toHaveFocus();
    await popped(() => history.back());
    gone();
    card = await open();
    await userEvent.click(card.getByRole('button', { name: 'Later' }));
    expect(card.getByRole('group', { name: 'Later, in One offs' })).toBeVisible();
    await popped(() => history.back());
    expect(card.queryByRole('group', { name: 'Later, in One offs' })).toBeNull();
    expect(card.getByRole('heading', { name: 'Call the bank' })).toBeVisible();
    await waitFor(() => expect(depth()).toBe(1));
    await popped(() => history.back());
    gone();
  });

  // Chrome skips every entry a page adds with no press since the last Back (browserBack).
  describe('adds an entry only after a press', () => {
    /** Something open, as a dialog that opens or closes itself would be. */
    const opens = () => {
      const el = document.body.appendChild(document.createElement('div'));
      const mine = { el, back: () => close() };
      const close = () => {
        el.remove();
        over.splice(over.indexOf(mine), 1);
        overChanged.forEach((f) => f());
      };
      over.push(mine);
      overChanged.forEach((f) => f());
      return close;
    };
    const land = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 30)));
    let stop: (() => void) | undefined;
    afterEach(() => (stop?.(), over.splice(0), vi.restoreAllMocks()));

    it('steps onto the entry Back left as something opens by itself, and waits for a press past the last there is', async () => {
      let pages = 0;
      const shown = browserBack({ depth: () => pages, page: () => null, back: () => undefined });
      stop = shown.stop;
      opens();
      await land();
      expect(depth()).toBe(1);
      const push = vi.spyOn(history, 'pushState');
      history.back();
      await land();
      expect(over).toHaveLength(0);
      expect(depth()).toBe(0);
      opens();
      await land();
      expect(depth()).toBe(1);
      pages = 1;
      shown.sync();
      await land();
      expect(depth()).toBe(1);
      expect(push).not.toHaveBeenCalled();
      // Esc isn't a press, to the browser either.
      fireEvent.keyDown(document.body, { key: 'Escape' });
      expect(push).not.toHaveBeenCalled();
      fireEvent.pointerUp(document.body);
      expect(push).toHaveBeenCalledTimes(1);
      expect(depth()).toBe(2);
    });

    it('steps forward, rather than adding one, when Back closes one thing and another is still open', async () => {
      stop = browserBack({ depth: () => 0, page: () => null, back: () => undefined }).stop;
      opens();
      opens();
      await land();
      expect(depth()).toBe(1);
      const [push, go] = [vi.spyOn(history, 'pushState'), vi.spyOn(history, 'go')];
      history.back();
      await land();
      expect(over).toHaveLength(1);
      expect(depth()).toBe(1);
      expect(push).not.toHaveBeenCalled();
      expect(go.mock.calls).toEqual([[1]]);
    });

    it('leaves the history alone as one thing makes way for another, and takes its own entry up again for one that opens a moment later', async () => {
      stop = browserBack({ depth: () => 0, page: () => null, back: () => undefined }).stop;
      const menu = opens();
      await land();
      expect(depth()).toBe(1);
      const [push, go] = [vi.spyOn(history, 'pushState'), vi.spyOn(history, 'go')];
      // A menu whose choice opens a popup, in one change.
      menu();
      const popup = opens();
      await land();
      expect(depth()).toBe(1);
      expect(go).not.toHaveBeenCalled();
      popup();
      await land();
      expect(depth()).toBe(0);
      opens();
      await land();
      expect(depth()).toBe(1);
      expect(go.mock.calls).toEqual([[-1], [1]]);
      expect(push).not.toHaveBeenCalled();
    });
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
