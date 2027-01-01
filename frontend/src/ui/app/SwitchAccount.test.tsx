import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { META, setMeta } from '../../core/db';
import { listRecords, updateSettings } from '../../core/records';
import type { Writer } from '../../core/records';
import { unsyncedIds } from '../../core/sync';
import { setAppearance } from './appearance';
import { setColors } from './colors';
import { fakeSync, renderApp } from './testing';
import type { Harness } from './testing';
import { setTextSize } from './textSize';

afterEach(() => {
  cleanup();
  setAppearance('system');
  setColors('brown');
  setTextSize('default');
});

let app: Harness | undefined;
/** Sync, signed in as reader@example.com, which counts what the app rendered last hasn't sent. */
function readerSync() {
  const sync = fakeSync({ email: 'reader@example.com' });
  sync.signingOut.unsynced = async () => (app ? unsyncedIds(app.db, await app.platform.files.ids()) : []);
  return sync;
}

/** A sign-in refused as another account's, with this many records changed here and not yet sent. */
async function signedInAsAnother(t: Harness, unsynced: number) {
  app = t;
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

const QUESTION = 'This device has data from another account. Signing in as reader@example.com erases it from this device; it stays in the other account.';
const ask = () => screen.findByRole('dialog', { name: 'Switch accounts' });

describe('switching accounts', () => {
  describe.each(['desktop', 'phone'] as const)('on %s', (layout) => {
    it('asks first, naming the account and how many changes would be lost', async () => {
      const sync = readerSync();
      const t = await renderApp({ layout, sync, seed });
      await signedInAsAnother(t, 2);
      const dialog = await ask();
      expect(dialog).toHaveAttribute('aria-modal', 'true');
      expect(within(dialog).getByText(QUESTION)).toBeVisible();
      expect(within(dialog).getByText("2 changes haven't synced and will be lost.")).toBeVisible();
      // One text, which VoiceOver reads whole: WebKit on iOS gives each text node an element.
      expect(within(dialog).getByText(QUESTION).childNodes).toHaveLength(1);
      expect(within(dialog).getByText("2 changes haven't synced and will be lost.").childNodes).toHaveLength(1);
      // The dialog itself has focus, so Enter can't erase by accident, and the warning is read out with its name.
      expect(dialog).toHaveFocus();
      expect(dialog).toHaveAccessibleDescription(`${QUESTION} 2 changes haven't synced and will be lost.`);
      expect(within(dialog).getAllByRole('button').map((b) => b.textContent)).toEqual(['', 'Cancel', 'Erase and sign in']);
      // Red, as what erases a device is.
      expect(within(dialog).getByRole('button', { name: 'Erase and sign in' })).toHaveClass('pri', 'danger');
    });

    it('says one change in the singular, and nothing about changes when there are none', async () => {
      const t = await renderApp({ layout, sync: readerSync(), seed });
      await signedInAsAnother(t, 1);
      expect(await within(await ask()).findByText("1 change hasn't synced and will be lost.")).toBeVisible();
      await signedInAsAnother(t, 0);
      await waitFor(() => expect(screen.queryByText(/synced and will be lost/)).toBeNull());
      expect(within(await ask()).getByText(QUESTION)).toBeVisible();
      expect(await ask()).toHaveAccessibleDescription(QUESTION);
    });

    it('counts a photo that never uploaded, though its record synced', async () => {
      const sync = readerSync();
      const t = await renderApp({ layout, sync, seed });
      const photo = await act(() =>
        t.write(async (w) => {
          const task = await w.create('task', { kind: 'inbox', title: 'Paint the fence' });
          return w.create('attachment', { task_id: task, kind: 'photo', name: 'fence.jpg', size: 7, type: 'image/jpeg', sha256: 'x' });
        }),
      );
      await t.platform.files.put(photo as unknown as string, new Blob(['a photo']));
      await signedInAsAnother(t, 0);
      expect(await within(await ask()).findByText("1 change hasn't synced and will be lost.")).toBeVisible();
    });

    it("Cancel signs that account out and keeps this device's data", async () => {
      const sync = readerSync();
      const t = await renderApp({ layout, sync, seed });
      await signedInAsAnother(t, 1);
      remember(t);
      await userEvent.click(within(await ask()).getByRole('button', { name: 'Cancel' }));
      expect(sync.signOut).toHaveBeenCalledOnce();
      expect(sync.eraseAndSignIn).not.toHaveBeenCalled();
      expect(await listRecords(t.db, 'task')).toHaveLength(1);
      expect(t.history.next().undo).toBeNull();
    });

    it('Escape is Cancel', async () => {
      const sync = readerSync();
      const t = await renderApp({ layout, sync, seed });
      await signedInAsAnother(t, 1);
      await ask();
      await userEvent.keyboard('{Escape}');
      expect(sync.signOut).toHaveBeenCalledOnce();
      expect(sync.eraseAndSignIn).not.toHaveBeenCalled();
    });

    it("Erase and sign in erases, and forgets what screens kept on this device for the other account", async () => {
      const sync = readerSync();
      const t = await renderApp({ layout, sync, seed });
      localStorage.setItem('multiscale.plan.flow', JSON.stringify({ begun: true, note: 'Bake on Sundays' }));
      await signedInAsAnother(t, 1);
      remember(t);
      await userEvent.click(within(await ask()).getByRole('button', { name: 'Erase and sign in' }));
      expect(sync.eraseAndSignIn).toHaveBeenCalledOnce();
      await waitFor(() => expect(t.history.next().undo).toBeNull());
      expect(sync.signOut).not.toHaveBeenCalled();
      expect(localStorage.getItem('multiscale.plan.flow')).toBeNull();
    });

    it("keeps this device's appearance, which isn't the account's", async () => {
      const sync = readerSync();
      const t = await renderApp({ layout, sync, seed });
      act(() => setAppearance('dark'));
      // As the real erase does, which closes the dialog.
      sync.eraseAndSignIn.mockImplementation(async () => {
        await t.db.run('DELETE FROM meta WHERE key = :key', { key: META.lastSyncError });
        t.db.notifyChanged({ source: 'remote' });
      });
      await signedInAsAnother(t, 1);
      await userEvent.click(within(await ask()).getByRole('button', { name: 'Erase and sign in' }));
      await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Switch accounts' })).toBeNull());
      if (layout === 'phone') await userEvent.click(await screen.findByRole('button', { name: 'More' }));
      await userEvent.click(await screen.findByRole('button', { name: /^Settings/ }));
      const group = within(await screen.findByRole('region', { name: 'Appearance' })).getByRole('group', { name: 'Appearance' });
      expect(within(group).getByRole('button', { name: 'Dark' })).toHaveAttribute('aria-pressed', 'true');
      expect(document.documentElement).toHaveAttribute('data-theme', 'dark');
      expect(t.platform.appearances.at(-1)).toBe('dark');
      expect(localStorage.getItem('multiscale.appearance')).toBe('dark');
    });

    it("keeps this device's Colors and Text size, in Settings as on the page", async () => {
      const sync = readerSync();
      const t = await renderApp({ layout, sync, seed });
      act(() => {
        setColors('blue');
        setTextSize('large');
      });
      sync.eraseAndSignIn.mockImplementation(async () => {
        await t.db.run('DELETE FROM meta WHERE key = :key', { key: META.lastSyncError });
        t.db.notifyChanged({ source: 'remote' });
      });
      await signedInAsAnother(t, 1);
      await userEvent.click(within(await ask()).getByRole('button', { name: 'Erase and sign in' }));
      await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Switch accounts' })).toBeNull());
      if (layout === 'phone') await userEvent.click(await screen.findByRole('button', { name: 'More' }));
      await userEvent.click(await screen.findByRole('button', { name: /^Settings/ }));
      const section = within(await screen.findByRole('region', { name: 'Appearance' }));
      const picked = (group: string, name: string) => within(section.getByRole('group', { name: group })).getByRole('button', { name });
      expect(picked('Colors', 'Blue')).toHaveAttribute('aria-pressed', 'true');
      expect(picked('Text size', 'Large')).toHaveAttribute('aria-pressed', 'true');
      expect(document.documentElement).toHaveAttribute('data-colors', 'blue');
      expect(document.documentElement).toHaveAttribute('data-textsize', 'large');
      expect(localStorage.getItem('multiscale.colors')).toBe('blue');
      expect(localStorage.getItem('multiscale.textsize')).toBe('large');
    });

    it("keeps this device's Show done, Process keys and Diagnostics choices, which aren't the account's either", async () => {
      const sync = readerSync();
      const t = await renderApp({ layout, sync, seed });
      localStorage.setItem('multiscale.showCompleted', 'true');
      localStorage.setItem('multiscale.processKeys', 'true');
      localStorage.setItem('multiscale.diagnostics', '{"on":false}');
      localStorage.setItem('multiscale.plan.flow', JSON.stringify({ begun: true }));
      await signedInAsAnother(t, 1);
      await userEvent.click(within(await ask()).getByRole('button', { name: 'Erase and sign in' }));
      await waitFor(() => expect(localStorage.getItem('multiscale.plan.flow')).toBeNull());
      expect(localStorage.getItem('multiscale.showCompleted')).toBe('true');
      expect(localStorage.getItem('multiscale.processKeys')).toBe('true');
      expect(localStorage.getItem('multiscale.diagnostics')).toBe('{"on":false}');
    });

    it('a failed erase says so and keeps asking, with everything still here', async () => {
      const sync = readerSync();
      sync.eraseAndSignIn.mockRejectedValueOnce(Object.assign(new Error('sign_in_expired'), { code: 'sign_in_expired' }));
      const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
      const t = await renderApp({ layout, sync, seed });
      localStorage.setItem('multiscale.plan.flow', JSON.stringify({ begun: true }));
      await signedInAsAnother(t, 1);
      await userEvent.click(within(await ask()).getByRole('button', { name: 'Erase and sign in' }));
      expect(await screen.findByText("That didn't work. Try again.")).toBeVisible();
      expect(await ask()).toBeVisible();
      expect(localStorage.getItem('multiscale.plan.flow')).not.toBeNull();
      log.mockRestore();
    });
  });

  it('asks over first-run setup too, where signing in also starts', async () => {
    const t = await renderApp({ firstRun: true, sync: readerSync() });
    await signedInAsAnother(t, 0);
    expect(within(await ask()).getByText(QUESTION)).toBeVisible();
  });

  it('only for a sign-in refused as another account’s', async () => {
    const t = await renderApp({ sync: readerSync() });
    await act(async () => {
      await setMeta(t.db, META.lastSyncError, 'offline');
      t.db.notifyChanged({ source: 'remote' });
    });
    expect(await screen.findByRole('navigation', { name: 'Main' })).toBeVisible();
    expect(screen.queryByRole('dialog', { name: 'Switch accounts' })).toBeNull();
  });
});
