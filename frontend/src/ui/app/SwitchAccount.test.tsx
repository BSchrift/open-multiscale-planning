import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { META, setMeta } from '../../core/db';
import { listRecords, updateSettings } from '../../core/records';
import type { Writer } from '../../core/records';
import { setAppearance } from './appearance';
import { fakeSync, renderApp } from './testing';
import type { Harness } from './testing';

afterEach(() => {
  cleanup();
  setAppearance('system');
});

/** A sign-in refused as another account's, with this many records changed here and not yet sent. */
async function signedInAsAnother(t: Harness, unsynced: number) {
  await act(async () => {
    await t.db.run('DELETE FROM outbox');
    for (let i = 1; i <= unsynced; i++) await t.write((w) => w.create('task', { kind: 'inbox', title: `Write the report, part ${i}` }));
    await setMeta(t.db, META.lastSyncError, 'other_account');
    t.db.notifyChanged({ source: 'remote' });
  });
}

/** A change in the undo history, which signing out or switching accounts empties. */
const remember = (t: Harness) =>
  t.history.push({ name: 'Rename', words: 'Renamed it.', subject: { type: 'task', id: 'x' }, reverse: { writes: [{ type: 'task', id: 'x', fields: { title: 'Old' } }] }, wrote: [] });

// No planning cadence, so Today saves no planning task among the changes these tests count.
const seed = (w: Writer) => updateSettings(w, { plan_cadence: null });

const LINE = "It's from another account, and you're signing in as reader@example.com.";
const ask = () => screen.findByRole('alertdialog', { name: "Delete this device's data?" });

describe('switching accounts', () => {
  describe.each(['desktop', 'phone'] as const)('on %s', (layout) => {
    it('asks first, naming the account and how many changes would be lost', async () => {
      const sync = fakeSync({ email: 'reader@example.com' });
      const t = await renderApp({ layout, sync, seed });
      await signedInAsAnother(t, 2);
      const dialog = await ask();
      expect(dialog.closest('[data-layer]')).not.toBeNull();
      expect(within(dialog).getByText(`${LINE} 2 changes haven't synced and will be lost.`)).toBeVisible();
      // Cancel has focus, so Enter can't delete by accident, and the line is read out with the question.
      expect(within(dialog).getByRole('button', { name: 'Cancel' })).toHaveFocus();
      expect(dialog).toHaveAccessibleDescription(`${LINE} 2 changes haven't synced and will be lost.`);
      expect(within(dialog).getByRole('button', { name: 'Yes, delete and sign in' })).toBeVisible();
      expect(within(dialog).getByRole('button', { name: 'Cancel' })).toBeVisible();
      expect(within(dialog).queryByRole('button', { name: 'Erase' })).toBeNull();
    });

    it('says one change in the singular, and nothing about changes when there are none', async () => {
      const t = await renderApp({ layout, sync: fakeSync({ email: 'reader@example.com' }), seed });
      await signedInAsAnother(t, 1);
      expect(await within(await ask()).findByText(`${LINE} 1 change hasn't synced and will be lost.`)).toBeVisible();
      await signedInAsAnother(t, 0);
      await waitFor(() => expect(screen.queryByText(/synced and will be lost/)).toBeNull());
      expect(within(await ask()).getByText(LINE)).toBeVisible();
      expect(await ask()).toHaveAccessibleDescription(LINE);
    });

    it("Cancel signs that account out and keeps this device's data", async () => {
      const sync = fakeSync({ email: 'reader@example.com' });
      const t = await renderApp({ layout, sync, seed });
      await signedInAsAnother(t, 1);
      remember(t);
      await userEvent.click(within(await ask()).getByRole('button', { name: 'Cancel' }));
      expect(sync.signOut).toHaveBeenCalledOnce();
      expect(sync.eraseAndSignIn).not.toHaveBeenCalled();
      expect(await listRecords(t.db, 'task')).toHaveLength(1);
      expect(t.history.next().undo).toBeNull();
    });

    it('after Cancel, focus is on Sign in', async () => {
      const sync = fakeSync({ email: 'reader@example.com' });
      const t = await renderApp({ layout, sync, seed, initial: { area: 'settings', params: layout === 'phone' ? { page: 'account' } : {} } });
      await signedInAsAnother(t, 1);
      // As the real sign-out does: the next sync finds no one signed in.
      sync.signOut.mockImplementation(async () => {
        await setMeta(t.db, META.lastSyncError, 'sign_in_expired');
        t.db.notifyChanged({ source: 'status' });
      });
      await userEvent.click(within(await ask()).getByRole('button', { name: 'Cancel' }));
      await waitFor(() => expect(screen.getByRole('button', { name: 'Sign in' })).toHaveFocus());
    });

    it('Escape is Cancel', async () => {
      const sync = fakeSync({ email: 'reader@example.com' });
      const t = await renderApp({ layout, sync, seed });
      await signedInAsAnother(t, 1);
      await ask();
      await userEvent.keyboard('{Escape}');
      expect(sync.signOut).toHaveBeenCalledOnce();
      expect(sync.eraseAndSignIn).not.toHaveBeenCalled();
    });

    it("Yes, delete and sign in erases, and forgets what screens kept on this device for the other account", async () => {
      const sync = fakeSync({ email: 'reader@example.com' });
      const t = await renderApp({ layout, sync, seed });
      localStorage.setItem('multiscale.plan.flow', JSON.stringify({ begun: true, note: 'Bake on Sundays' }));
      await signedInAsAnother(t, 1);
      remember(t);
      await userEvent.click(within(await ask()).getByRole('button', { name: 'Yes, delete and sign in' }));
      expect(sync.eraseAndSignIn).toHaveBeenCalledOnce();
      await waitFor(() => expect(t.history.next().undo).toBeNull());
      expect(sync.signOut).not.toHaveBeenCalled();
      expect(localStorage.getItem('multiscale.plan.flow')).toBeNull();
    });

    it("keeps this device's appearance, which isn't the account's", async () => {
      const sync = fakeSync({ email: 'reader@example.com' });
      const t = await renderApp({ layout, sync, seed });
      act(() => setAppearance('dark'));
      // As the real erase does, which closes the dialog.
      sync.eraseAndSignIn.mockImplementation(async () => {
        await t.db.run('DELETE FROM meta WHERE key = :key', { key: META.lastSyncError });
        t.db.notifyChanged({ source: 'remote' });
      });
      await signedInAsAnother(t, 1);
      await userEvent.click(within(await ask()).getByRole('button', { name: 'Yes, delete and sign in' }));
      await waitFor(() => expect(screen.queryByRole('alertdialog', { name: "Delete this device's data?" })).toBeNull());
      if (layout === 'phone') await userEvent.click(await screen.findByRole('button', { name: 'More' }));
      await userEvent.click(await screen.findByRole('button', { name: /^Settings/ }));
      if (layout === 'phone') await userEvent.click(await screen.findByRole('button', { name: 'Appearance' }));
      expect(await screen.findByRole('radio', { name: 'Dark' })).toBeChecked();
      expect(document.documentElement).toHaveAttribute('data-theme', 'dark');
      expect(t.platform.appearances.at(-1)).toBe('dark');
      expect(localStorage.getItem('multiscale.appearance')).toBe('dark');
    });

    it("keeps this device's Show done and Process keys choices, which aren't the account's either", async () => {
      const sync = fakeSync({ email: 'reader@example.com' });
      const t = await renderApp({ layout, sync, seed });
      localStorage.setItem('multiscale.showCompleted', 'true');
      localStorage.setItem('multiscale.processKeys', 'true');
      localStorage.setItem('multiscale.plan.flow', JSON.stringify({ begun: true }));
      await signedInAsAnother(t, 1);
      await userEvent.click(within(await ask()).getByRole('button', { name: 'Yes, delete and sign in' }));
      await waitFor(() => expect(localStorage.getItem('multiscale.plan.flow')).toBeNull());
      expect(localStorage.getItem('multiscale.showCompleted')).toBe('true');
      expect(localStorage.getItem('multiscale.processKeys')).toBe('true');
    });

    it('a failed erase says so and keeps asking, with everything still here', async () => {
      const sync = fakeSync({ email: 'reader@example.com' });
      sync.eraseAndSignIn.mockRejectedValueOnce(Object.assign(new Error('sign_in_expired'), { code: 'sign_in_expired' }));
      const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
      const t = await renderApp({ layout, sync, seed });
      localStorage.setItem('multiscale.plan.flow', JSON.stringify({ begun: true }));
      await signedInAsAnother(t, 1);
      await userEvent.click(within(await ask()).getByRole('button', { name: 'Yes, delete and sign in' }));
      expect(await screen.findByText("That didn't work. Try again.")).toBeVisible();
      expect(await ask()).toBeVisible();
      expect(localStorage.getItem('multiscale.plan.flow')).not.toBeNull();
      log.mockRestore();
    });
  });

  it('asks over first-run setup too, where signing in also starts', async () => {
    const t = await renderApp({ firstRun: true, sync: fakeSync({ email: 'reader@example.com' }) });
    await signedInAsAnother(t, 0);
    expect(within(await ask()).getByText(LINE)).toBeVisible();
  });

  it('only for a sign-in refused as another account’s', async () => {
    const t = await renderApp({ sync: fakeSync({ email: 'reader@example.com' }) });
    await act(async () => {
      await setMeta(t.db, META.lastSyncError, 'offline');
      t.db.notifyChanged({ source: 'remote' });
    });
    expect(await screen.findByRole('navigation', { name: 'Main' })).toBeVisible();
    expect(screen.queryByRole('alertdialog', { name: "Delete this device's data?" })).toBeNull();
  });
});
