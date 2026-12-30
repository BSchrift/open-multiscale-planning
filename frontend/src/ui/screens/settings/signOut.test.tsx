// Sign out in a browser, on screen: the last sync, what it asks, and the page left behind. What it erases, and closing the
// tab part way, is core/signOut.test.ts's.

import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { META, setMeta } from '../../../core/db';
import type { UploadState } from '../../../core/files';
import type { SyncErrorCode } from '../../../core/sync';
import { fakeSync, renderApp, renderScreen } from '../../app/testing';
import type { Harness } from '../../app/testing';

afterEach(cleanup);

const LAYOUTS = ['desktop', 'phone'] as const;
type Left = { left: string[]; error: SyncErrorCode | null };

/** Sync signed in, whose sign out answers in turn, each once told to. A press is noted at once, or while `slow`, by `noted`. */
function signingOut(...answers: Left[]) {
  const sync = fakeSync();
  const waiting: (() => void)[] = [];
  const noting: (() => void)[] = [];
  const s = { slow: false, noted: () => act(async () => noting.splice(0).forEach((end) => end())) };
  const start = vi.fn((noted?: () => void) => {
    if (s.slow) noting.push(() => noted?.());
    else noted?.();
    return new Promise<Left>((resolve) => waiting.push(() => resolve(answers[start.mock.calls.length - 1] ?? answers.at(-1)!)));
  });
  Object.assign(sync.signingOut, { start, cancel: vi.fn(async () => undefined), confirm: vi.fn(async () => undefined), finish: vi.fn(async () => true) });
  return Object.assign(s, { sync, start, ended: () => act(async () => waiting.splice(0).forEach((end) => end())) });
}

async function note(t: Harness, values: Partial<Record<keyof typeof META, string | null>>) {
  await act(async () => {
    for (const [name, value] of Object.entries(values)) {
      const key = META[name as keyof typeof META];
      if (value) await setMeta(t.db, key, value);
      else await t.db.run('DELETE FROM meta WHERE key = :key', { key });
    }
    t.db.notifyChanged({ source: 'status' });
  });
}

const SYNCED = { lastSyncAt: '2026-11-02T19:30:00Z' };
const EXPIRED = { ...SYNCED, lastSyncError: 'sign_in_expired' };
const button = (name: string) => screen.findByRole('button', { name });

describe('Sign out in a browser', () => {
  describe.each(LAYOUTS)('on %s', (layout) => {
    it('says it is signing out while it syncs, then goes ahead without asking when everything has synced', async () => {
      const s = signingOut({ left: [], error: null });
      const t = await renderScreen('settings', { layout, kind: 'web', sync: s.sync });
      await note(t, SYNCED);
      t.history.push({ name: 'Rename', words: 'Renamed it.', subject: { type: 'task', id: 'x' }, reverse: { writes: [{ type: 'task', id: 'x', fields: { title: 'Old' } }] }, wrote: [] });
      await userEvent.click(await button('Sign out'));
      expect(await button('Signing out…')).toBeDisabled();
      expect(screen.getByText('Signing out', { exact: true })).toHaveAttribute('role', 'status');
      expect(await button('Cancel')).toHaveFocus();
      // In place of Sync now, so a double click on Sign out doesn't press it.
      expect(within(screen.getByRole('region', { name: 'Account' })).getAllByRole('button').slice(0, 2).map((b) => b.textContent)).toEqual(['Cancel', 'Signing out…']);
      expect(s.sync.signingOut.confirm).not.toHaveBeenCalled();
      await s.ended();
      expect(s.sync.signingOut.confirm).toHaveBeenCalledExactlyOnceWith([]);
      expect(screen.queryByRole('dialog')).toBeNull();
      // Undo would write the account's data back.
      expect(t.history.next().undo).toBeNull();
      // Today's sign out, which keeps the plan, is Switch accounts' alone.
      expect(s.sync.signOut).not.toHaveBeenCalled();
    });

    it('is disabled at once, and says it is signing out only once that is noted, so a tab closed after it opens signed out', async () => {
      const s = signingOut({ left: [], error: null });
      s.slow = true;
      const t = await renderScreen('settings', { layout, kind: 'web', sync: s.sync });
      await note(t, SYNCED);
      const press = await button('Sign out');
      await userEvent.dblClick(press);
      expect(press).toBeDisabled();
      expect(press).toHaveTextContent(/^Sign out$/);
      expect(screen.queryByText(/^Signing out/)).toBeNull();
      expect(screen.queryByRole('button', { name: 'Cancel' })).toBeNull();
      await userEvent.click(press);
      expect(s.start).toHaveBeenCalledOnce();
      await s.noted();
      expect(await button('Signing out…')).toBeDisabled();
      expect(await button('Cancel')).toHaveFocus();
      await s.ended();
      expect(s.sync.signingOut.confirm).toHaveBeenCalledExactlyOnceWith([]);
    });

    it('Cancel while it syncs stays signed in, whatever the sync then comes to', async () => {
      const s = signingOut({ left: [], error: null });
      let noted = () => {};
      s.sync.signingOut.cancel = vi.fn(() => new Promise<void>((resolve) => (noted = resolve)));
      const t = await renderScreen('settings', { layout, kind: 'web', sync: s.sync });
      await note(t, SYNCED);
      await userEvent.click(await button('Sign out'));
      await userEvent.click(await button('Cancel'));
      expect(s.sync.signingOut.cancel).toHaveBeenCalledOnce();
      // Back as it was only once that's noted, so a tab closed after it opens signed in.
      expect(screen.queryByRole('button', { name: 'Sign out' })).toBeNull();
      await act(async () => noted());
      expect(await button('Sign out')).toHaveFocus();
      await s.ended();
      expect(s.sync.signingOut.confirm).not.toHaveBeenCalled();
      expect(screen.queryByRole('dialog')).toBeNull();
    });

    it('offline, asks with how many changes would be lost and why, and can only go ahead or Cancel', async () => {
      const s = signingOut({ left: ['a', 'b', 'c', 'd'], error: 'offline' });
      const t = await renderScreen('settings', { layout, kind: 'web', sync: s.sync });
      await note(t, SYNCED);
      await userEvent.click(await button('Sign out'));
      await s.ended();
      const ask = await screen.findByRole('dialog', { name: 'Sign out and lose 4 changes?' });
      expect(within(ask).getByRole('heading')).toHaveTextContent('Sign out and lose 4 changes?');
      // Cancel has focus, so Enter cancels, and the question is read out with it.
      expect(within(ask).getByRole('button', { name: 'Cancel' })).toHaveFocus();
      expect(ask).toHaveAccessibleDescription("You're offline, so they haven't synced.");
      expect(within(ask).queryByRole('button', { name: 'Try again' })).toBeNull();
      await userEvent.click(within(ask).getByRole('button', { name: 'Cancel' }));
      expect(s.sync.signingOut.cancel).toHaveBeenCalledOnce();
      expect(s.sync.signingOut.confirm).not.toHaveBeenCalled();
      expect(await button('Sign out')).toHaveFocus();

      await userEvent.click(await button('Sign out'));
      await s.ended();
      await userEvent.click(await button('Sign out anyway'));
      expect(s.sync.signingOut.confirm).toHaveBeenCalledExactlyOnceWith(['a', 'b', 'c', 'd']);
    });

    it('online, tries again, and says the new count when that fails', async () => {
      const s = signingOut({ left: ['a', 'b'], error: 'error' }, { left: ['b'], error: 'error' }, { left: [], error: null });
      const t = await renderScreen('settings', { layout, kind: 'web', sync: s.sync });
      await note(t, SYNCED);
      await userEvent.click(await button('Sign out'));
      await s.ended();
      expect(await screen.findByRole('dialog', { name: 'Sign out and lose 2 changes?' })).toHaveAccessibleDescription("They haven't synced.");
      await userEvent.click(await button('Try again'));
      expect(await button('Signing out…')).toBeDisabled();
      await s.ended();
      const ask = await screen.findByRole('dialog', { name: 'Sign out and lose 1 change?' });
      expect(within(ask).getByRole('button', { name: 'Cancel' })).toHaveFocus();
      expect(ask).toHaveAccessibleDescription("It hasn't synced.");
      await userEvent.click(await button('Try again'));
      await s.ended();
      expect(s.sync.signingOut.confirm).toHaveBeenCalledExactlyOnceWith([]);
    });
  });

  it.each([
    ['too_large', null, 'One item is too long to sync.', false],
    ['clock_ahead', null, "This device's clock is ahead. Set the right time to sync.", true],
    ['update_required', null, 'Update Multiscale to sync.', false],
    ['sign_in_expired', null, "They haven't synced.", false],
    [null, 'full', 'Your storage is full.', false],
    [null, 'refused', "They couldn't upload.", false],
    [null, 'waiting', "They haven't synced.", true],
  ] as const)('says why for %s %s, with Try again only where that can help', async (error, upload, why, again) => {
    const s = signingOut({ left: ['a', 'b'], error });
    if (upload) Object.assign(s.sync.files, { state: (): UploadState => ({ kind: upload }) });
    const t = await renderScreen('settings', { kind: 'web', sync: s.sync });
    await note(t, SYNCED);
    await userEvent.click(await button('Sign out'));
    await s.ended();
    expect(await screen.findByText(why)).toBeVisible();
    expect(screen.queryAllByRole('button', { name: 'Try again' })).toHaveLength(again ? 1 : 0);
  });

  it('leaving Settings with the question open answers it with Cancel', async () => {
    const s = signingOut({ left: ['a'], error: 'offline' });
    const t = await renderScreen('settings', { kind: 'web', sync: s.sync });
    await note(t, SYNCED);
    await userEvent.click(await button('Sign out'));
    await s.ended();
    await screen.findByRole('dialog');
    t.unmount();
    expect(s.sync.signingOut.cancel).toHaveBeenCalledOnce();
    expect(s.sync.signingOut.confirm).not.toHaveBeenCalled();
  });

  // Gone on to something else, which may hold words not saved yet, so nothing is erased or asked over it.
  it.each([
    ['another tab, with nothing left', 'tab', []],
    ['another tab, with something left', 'tab', ['a']],
    ['Capture over Settings, with nothing left', 'capture', []],
    ['Capture over Settings, with something left', 'capture', ['a']],
  ] as const)('stays signed in, and says so, when the last sync ends on %s', async (_, where, left) => {
    const s = signingOut({ left: [...left], error: null });
    const t = await renderApp({ kind: 'web', sync: s.sync, initial: { area: 'settings', params: {} } });
    await note(t, SYNCED);
    await userEvent.click(await button('Sign out'));
    if (where === 'tab') await userEvent.click(within(screen.getByRole('navigation', { name: 'Main' })).getByRole('button', { name: 'Notes' }));
    else {
      await userEvent.click(screen.getByRole('button', { name: /^Capture/ }));
      await userEvent.type(await screen.findByRole('combobox', { name: 'Capture to Inbox' }), 'Call the school');
    }
    await s.ended();
    expect(s.sync.signingOut.confirm).not.toHaveBeenCalled();
    expect(s.sync.signingOut.cancel).toHaveBeenCalledOnce();
    expect(screen.queryByRole('dialog', { name: /^Sign out and lose/ })).toBeNull();
    expect(await screen.findByText("You're still signed in.")).toBeVisible();
    if (where === 'capture') {
      expect(screen.getByRole('combobox', { name: 'Capture to Inbox' })).toHaveValue('Call the school');
      expect(screen.getByRole('combobox', { name: 'Capture to Inbox' })).toHaveFocus();
    }
  });

  it('noted once Capture is open over Settings, leaves the focus there', async () => {
    const s = signingOut({ left: [], error: null });
    s.slow = true;
    const t = await renderApp({ kind: 'web', sync: s.sync, initial: { area: 'settings', params: {} } });
    await note(t, SYNCED);
    await userEvent.click(await button('Sign out'));
    await userEvent.click(screen.getByRole('button', { name: /^Capture/ }));
    const words = await screen.findByRole('combobox', { name: 'Capture to Inbox' });
    await userEvent.type(words, 'Call the school');
    await s.noted();
    expect(words).toHaveFocus();
    await s.ended();
    expect(s.sync.signingOut.confirm).not.toHaveBeenCalled();
  });

  it("doesn't say so when the last sync found that the sign-in has run out", async () => {
    const s = signingOut({ left: ['a'], error: 'sign_in_expired' });
    const t = await renderApp({ kind: 'web', sync: s.sync, initial: { area: 'settings', params: {} } });
    await note(t, SYNCED);
    await userEvent.click(await button('Sign out'));
    await userEvent.click(within(screen.getByRole('navigation', { name: 'Main' })).getByRole('button', { name: 'Notes' }));
    await s.ended();
    expect(s.sync.signingOut.cancel).toHaveBeenCalledOnce();
    expect(screen.queryByText("You're still signed in.")).toBeNull();
  });

  it('leaving Settings for good while it syncs stays signed in', async () => {
    const s = signingOut({ left: [], error: null });
    const t = await renderScreen('settings', { kind: 'web', sync: s.sync });
    await note(t, SYNCED);
    await userEvent.click(await button('Sign out'));
    t.unmount();
    await s.ended();
    expect(s.sync.signingOut.confirm).not.toHaveBeenCalled();
    expect(s.sync.signingOut.cancel).toHaveBeenCalledOnce();
  });

  it('still asks when the last sync finds that the sign-in has run out', async () => {
    const s = signingOut({ left: ['a'], error: 'sign_in_expired' });
    const t = await renderScreen('settings', { kind: 'web', sync: s.sync });
    await note(t, SYNCED);
    await userEvent.click(await button('Sign out'));
    // As the sync leaves it, before it says how it went.
    await note(t, EXPIRED);
    await s.ended();
    const ask = await screen.findByRole('dialog', { name: 'Sign out and lose 1 change?' });
    expect(ask).toHaveAccessibleDescription("It hasn't synced.");
    expect(s.sync.signingOut.cancel).not.toHaveBeenCalled();
    await userEvent.click(within(ask).getByRole('button', { name: 'Cancel' }));
    expect(s.sync.signingOut.cancel).toHaveBeenCalledOnce();
    // Then the card is as it is for anyone whose sign-in has run out.
    expect(await button('Sign in')).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Sign out' })).toBeNull();
  });

  it('a sign out that fails says so and leaves everything as it was', async () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const s = signingOut({ left: [], error: null });
    s.start.mockRejectedValueOnce(new Error('disk I/O error'));
    const t = await renderScreen('settings', { kind: 'web', sync: s.sync });
    await note(t, SYNCED);
    await userEvent.click(await button('Sign out'));
    expect(await screen.findByText("That didn't work. Try again.")).toBeVisible();
    expect(s.sync.signingOut.cancel).toHaveBeenCalledOnce();
    expect(await button('Sign out')).toBeEnabled();
    quiet.mockRestore();
  });
});

describe('a browser whose sign-in has run out', () => {
  it.each(LAYOUTS)('on %s, can erase the plan from Settings, once asked', async (layout) => {
    const s = signingOut();
    s.sync.signingOut.unsynced = async () => ['a', 'b', 'c', 'd'];
    const t = await renderScreen('settings', { layout, kind: 'web', sync: s.sync });
    await note(t, EXPIRED);
    await userEvent.click(await button('Erase from this browser'));
    const ask = await screen.findByRole('dialog', { name: 'Erase your plan from this browser?' });
    expect(ask).toHaveAccessibleDescription("4 changes haven't synced and will be lost.");
    await userEvent.click(within(ask).getByRole('button', { name: 'Cancel' }));
    expect(s.sync.signingOut.confirm).not.toHaveBeenCalled();

    s.sync.signingOut.unsynced = async () => [];
    await userEvent.click(await button('Erase from this browser'));
    expect(await screen.findByRole('dialog', { name: 'Erase your plan from this browser?' })).not.toHaveAccessibleDescription();
    await userEvent.click(await button('Yes, erase'));
    expect(s.sync.signingOut.confirm).toHaveBeenCalledExactlyOnceWith([]);
  });

  it('that never synced has nothing to erase', async () => {
    const t = await renderScreen('settings', { kind: 'web', sync: fakeSync() });
    await note(t, { lastSyncError: 'sign_in_expired' });
    await button('Sign in');
    expect(screen.queryByRole('button', { name: 'Erase from this browser' })).toBeNull();
  });
});

describe.each([
  ['Mac', 'electron', 'desktop'],
  ['iPhone', 'ios', 'phone'],
] as const)('Sign out on a %s', (device, kind, layout) => {
  const opened = async (left: string[] = []) => {
    const s = signingOut();
    s.sync.signingOut.unsynced = async () => left;
    const t = await renderScreen('settings', { layout, kind, sync: s.sync });
    await note(t, SYNCED);
    await userEvent.click(await button('Sign out'));
    return { ...s, t, ask: await screen.findByRole('dialog', { name: `Keep your plan on this ${device}?` }) };
  };

  it.each(['Cancel', 'Close'])('asks whether to keep the plan there, and %s stays signed in', async (name) => {
    const { sync, ask } = await opened();
    expect(within(ask).getByRole('button', { name: 'Cancel' })).toHaveFocus();
    expect(ask).not.toHaveAccessibleDescription();
    expect(within(ask).getAllByRole('button').map((b) => b.textContent)).toEqual(['', 'Cancel', 'Sign out and keep it', 'Sign out and erase it']);
    await userEvent.click(within(ask).getByRole('button', { name }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(sync.signOut).not.toHaveBeenCalled();
    expect(sync.signingOut.confirm).not.toHaveBeenCalled();
  });

  it('keeping it signs out as it always has', async () => {
    const { sync, t } = await opened();
    t.history.push({ name: 'Rename', words: 'Renamed it.', subject: { type: 'task', id: 'x' }, reverse: { writes: [{ type: 'task', id: 'x', fields: { title: 'Old' } }] }, wrote: [] });
    await userEvent.click(await button('Sign out and keep it'));
    expect(sync.signOut).toHaveBeenCalledOnce();
    expect(sync.signingOut.confirm).not.toHaveBeenCalled();
    expect(t.history.next().undo).toBeNull();
  });

  it("erasing it says what that loses, which goes from the question as it syncs", async () => {
    const { sync, t, ask } = await opened(['a', 'b']);
    expect(ask).toHaveAccessibleDescription("2 changes haven't synced. Erasing loses them.");
    // On its way as it was asked.
    expect(sync.syncNow).toHaveBeenCalledOnce();
    sync.signingOut.unsynced = async () => ['b'];
    await note(t, SYNCED);
    await waitFor(() => expect(ask).toHaveAccessibleDescription("1 change hasn't synced. Erasing loses it."));
    await userEvent.click(await button('Sign out and erase it'));
    expect(sync.signingOut.confirm).toHaveBeenCalledExactlyOnceWith(['b']);
    expect(sync.signOut).not.toHaveBeenCalled();
  });

  it('signed out already, can erase it', async () => {
    const s = signingOut();
    const t = await renderScreen('settings', { layout, kind, sync: s.sync });
    await note(t, EXPIRED);
    await userEvent.click(await button(`Erase from this ${device}`));
    expect(await screen.findByRole('dialog', { name: `Erase your plan from this ${device}?` })).not.toHaveAccessibleDescription();
    await userEvent.click(await button('Yes, erase'));
    expect(s.sync.signingOut.confirm).toHaveBeenCalledExactlyOnceWith([]);
  });
});

describe('the page a signed out browser shows', () => {
  const PLAN = 'Learn to bake bread';
  const seed = (w: Parameters<NonNullable<Parameters<typeof renderApp>[0]>['seed'] & object>[0]) => w.create('task', { kind: 'inbox', title: PLAN });

  describe.each(LAYOUTS)('on %s', (layout) => {
    it('says Signed out, on its title, and offers only a sign-in that asks for the password', async () => {
      const sync = fakeSync();
      const t = await renderApp({ layout, kind: 'web', sync, seed });
      await note(t, { ...EXPIRED, signingOut: 'done' });
      const title = await screen.findByRole('heading', { level: 1, name: 'Signed out' });
      expect(title).toHaveFocus();
      expect(screen.queryByText(/^Step /)).toBeNull();
      expect(screen.queryByText('Sign in to sync your plans between your devices.')).toBeNull();
      expect(screen.queryByRole('navigation')).toBeNull();
      expect(screen.getAllByRole('button').map((b) => b.textContent)).toEqual(['Sign in']);
      await userEvent.click(await button('Sign in'));
      expect(sync.signIn).toHaveBeenCalledExactlyOnceWith({ again: true });
    });

    it('finishes a sign out from a tab closed part way, then says what is left, which it can erase once asked', async () => {
      const s = signingOut();
      let finished: (erased: boolean) => void = () => {};
      const finish = vi.fn(() => new Promise<boolean>((resolve) => (finished = resolve)));
      Object.assign(s.sync.signingOut, { finish, unsynced: async () => ['a', 'b', 'c', 'd'] });
      const t = await renderApp({ layout, kind: 'web', sync: s.sync, seed });
      await note(t, { ...SYNCED, lastSyncError: 'offline', signingOut: 'pressed' });
      expect((await screen.findByText('Signing out…')).closest('[role=status]')).toBeVisible();
      expect(screen.queryByRole('heading')).toBeNull();
      await act(async () => finished(false));
      expect(await screen.findByRole('heading', { level: 1, name: 'Signed out' })).toHaveFocus();
      expect(screen.getByText("4 changes haven't synced.")).toBeVisible();

      const before = finish.mock.calls.length;
      await userEvent.click(await button('Erase from this browser'));
      expect(await screen.findByRole('dialog', { name: 'Erase your plan from this browser?' })).toHaveAccessibleDescription("4 changes haven't synced and will be lost.");
      await userEvent.click(await button('Yes, erase'));
      expect(s.sync.signingOut.confirm).toHaveBeenCalledExactlyOnceWith(['a', 'b', 'c', 'd']);
      await waitFor(() => expect(finish.mock.calls.length).toBe(before + 1));
      expect(await screen.findByText('Signing out…')).toBeVisible();
    });
  });

  it('finishes by itself once what was left has synced', async () => {
    const s = signingOut();
    let left = ['a'];
    const finish = vi.fn(async () => false);
    Object.assign(s.sync.signingOut, { finish, unsynced: async () => left });
    const t = await renderApp({ kind: 'web', sync: s.sync });
    await note(t, { ...SYNCED, signingOut: 'pressed' });
    expect(await screen.findByText("1 change hasn't synced.")).toBeVisible();
    const before = finish.mock.calls.length;
    left = [];
    await note(t, SYNCED);
    await waitFor(() => expect(finish.mock.calls.length).toBeGreaterThan(before));
  });

  it('waits for a sign-in on its way back from the browser, which finishing would cut short', async () => {
    const s = signingOut();
    let left = ['a'];
    const finish = vi.fn(async () => false);
    Object.assign(s.sync.signingOut, { finish, unsynced: async () => left });
    const t = await renderApp({ kind: 'web', sync: s.sync });
    await note(t, { ...SYNCED, signingOut: 'pressed' });
    await screen.findByText("1 change hasn't synced.");
    const before = finish.mock.calls.length;
    left = [];
    await note(t, { signingIn: '1' });
    expect(await screen.findByText('Signing in…')).toBeVisible();
    expect(finish.mock.calls.length).toBe(before);
    // It came to nothing.
    await note(t, { signingIn: null });
    await waitFor(() => expect(finish.mock.calls.length).toBeGreaterThan(before));
  });

  it('draws nothing until it knows whether the browser is signed out', async () => {
    const sync = fakeSync();
    let know: (state: 'done') => void = () => {};
    sync.signingOut.state = () => new Promise((resolve) => (know = resolve));
    await renderApp({ kind: 'web', sync, seed });
    await act(async () => undefined);
    expect(document.body.textContent).toBe('');
    sync.signingOut.state = async () => 'done';
    await act(async () => know('done'));
    expect(await screen.findByRole('heading', { name: 'Signed out' })).toBeVisible();
    expect(screen.queryByText(PLAN)).toBeNull();
  });

  it("asks someone else signing in about the first person's plan, over the page rather than the plan", async () => {
    const s = signingOut();
    Object.assign(s.sync.signingOut, { finish: async () => false, unsynced: async () => ['a'] });
    s.sync.email.mockResolvedValue('reader@example.com');
    const t = await renderApp({ kind: 'web', sync: s.sync, seed });
    await note(t, { ...SYNCED, lastSyncError: 'other_account', signingOut: 'pressed' });
    const ask = await screen.findByRole('dialog', { name: 'Switch accounts' });
    expect(screen.getByRole('heading', { name: 'Signed out' })).toBeInTheDocument();
    expect(screen.queryByRole('navigation')).toBeNull();
    await userEvent.click(within(ask).getByRole('button', { name: 'Cancel' }));
    expect(s.sync.signOut).toHaveBeenCalledOnce();
    expect(s.sync.eraseAndSignIn).not.toHaveBeenCalled();
    expect(s.sync.signingOut.confirm).not.toHaveBeenCalled();
  });
});
