import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Writer } from '../../../core/records';
import { renderApp } from '../../app/testing';

afterEach(() => {
  cleanup();
  localStorage.clear();
});

/** What the iPhone or the Mac says about notifications, and the person's answer to its question. */
function access(initial: NotificationPermission, answer: NotificationPermission = 'granted') {
  let state = initial;
  const listeners = new Set<() => void>();
  return {
    state: () => state,
    ask: vi.fn(async () => {
      state = answer;
      listeners.forEach((l) => l());
    }),
    openSettings: vi.fn(async () => undefined),
    onChange: (l: () => void) => (listeners.add(l), () => void listeners.delete(l)),
  };
}

// The harness opens on Monday Nov 2, 2pm in Chicago.
const placed = async (w: Writer) => {
  await w.create('task', { kind: 'one_off', title: 'Paint the fence' }, 't1');
  await w.create('time_block', { task_id: 't1', start: '2026-11-02T22:00:00Z', end: '2026-11-02T23:00:00Z', tz: 'America/Chicago' }, 'b1');
};
const ask = () => screen.queryByText('Get a reminder when a block starts?');

describe.each(['desktop', 'phone'] as const)('the reminder ask on Today, on %s', (layout) => {
  const kind = layout === 'phone' ? 'ios' : 'electron';

  it('waits for the first block, asks before the system does, and Turn on sets the reminders', async () => {
    const permission = access('default');
    const t = await renderApp({ layout, kind, notificationPermission: permission });
    const cold = vi.spyOn(t.platform.notifications, 'requestPermission');
    await screen.findByRole('heading', { level: 1 });
    expect(ask()).toBeNull();
    await act(() => t.write(placed));
    await waitFor(() => expect(ask()).toBeVisible());
    expect(cold).not.toHaveBeenCalled();
    expect(permission.ask).not.toHaveBeenCalled();
    const replace = vi.spyOn(t.platform.notifications, 'replaceAll');
    await userEvent.click(screen.getByRole('button', { name: 'Turn on' }));
    expect(permission.ask).toHaveBeenCalledOnce();
    await waitFor(() => expect(ask()).toBeNull());
    // The list again, since the system took none before.
    await waitFor(() => expect(replace).toHaveBeenCalled());
    expect(document.body).not.toHaveFocus();
  });

  it("goes for good with Skip for now, and isn't there once the person has answered", async () => {
    await renderApp({ layout, kind, notificationPermission: access('default'), seed: placed });
    await waitFor(() => expect(ask()).toBeVisible());
    await userEvent.click(within(ask()!.parentElement!).getByRole('button', { name: 'Skip for now' }));
    expect(ask()).toBeNull();
    expect(localStorage.getItem('multiscale.today.skippedReminders')).toBe('true');
    cleanup();
    localStorage.clear();
    const t = await renderApp({ layout, kind, notificationPermission: access('denied'), seed: placed });
    await waitFor(async () => expect((await t.platform.notifications.scheduled()).length).toBeGreaterThan(0));
    expect(ask()).toBeNull();
  });
});

it('never asks on Today in a browser, which has Turn on in Settings', async () => {
  const t = await renderApp({ kind: 'web', notificationPermission: access('default'), seed: placed });
  await waitFor(async () => expect((await t.platform.notifications.scheduled()).length).toBeGreaterThan(0));
  expect(ask()).toBeNull();
});
