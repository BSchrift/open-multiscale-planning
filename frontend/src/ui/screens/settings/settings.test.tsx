import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { META, setMeta } from '../../../core/db';
import { CALENDAR_ID, getSettings, listRecords, updateSettings } from '../../../core/records';
import type { Writer } from '../../../core/records';
import type { AppSync } from '../../../core/syncRunner';
import { configureRetention } from '../../../core/retention';
import { fakeUpdater, renderApp, renderScreen, typeTime } from '../../app/testing';
import { tookRestart } from '../../app/updatesRow';
import type { UpdateStatus } from '../../../core/updates';
import type { Harness } from '../../app/testing';
import { moreLine } from './moreLine';
import { describePeriod } from './Retention';
import { parsePeriod } from '../../../../../config/retention';
import { noFiles } from '../../../core/sync-testing';
import { diagnosticLog } from '../../../core/diagnosticLog';
import { EST_STEPS } from '../../components/EstimateSlider';

afterEach(cleanup);

function fakeSync() {
  const watchers = new Set<() => void>();
  let syncing = false;
  return {
    signIn: vi.fn(async () => undefined),
    signOut: vi.fn(async () => undefined),
    syncNow: vi.fn(async () => undefined),
    settled: vi.fn(async () => undefined),
    syncing: () => syncing,
    onSyncing: (listener: () => void) => {
      watchers.add(listener);
      return () => void watchers.delete(listener);
    },
    /** A sync starting or ending, as the runner tells it. */
    setSyncing(on: boolean) {
      syncing = on;
      for (const watcher of watchers) watcher();
    },
    connectCalendar: vi.fn(async () => undefined),
    refreshCalendar: vi.fn(async () => undefined),
    disconnectCalendar: vi.fn(async () => undefined),
    onCalendarConnect: () => () => {},
    stop: vi.fn(),
    email: vi.fn(async () => null),
    eraseAndSignIn: vi.fn(async () => undefined),
    signedInAt: vi.fn(async (): Promise<number | null> => null),
    exportData: vi.fn(async () => 'https://files.example.test/export.zip'),
    deletionTarget: vi.fn(async () => ({ sameAccount: true, email: 'reader@example.com' as string | null })),
    deleteAccount: vi.fn(async (): Promise<'deleted' | 'sign_in_again' | 'wrong_account' | 'protected'> => 'deleted'),
    files: noFiles(),
  } satisfies AppSync & { setSyncing(on: boolean): void };
}

async function syncState(t: Harness, at: string | null, error: string | null) {
  await act(async () => {
    if (at) await setMeta(t.db, META.lastSyncAt, at);
    if (error) await setMeta(t.db, META.lastSyncError, error);
    else await t.db.run('DELETE FROM meta WHERE key = :key', { key: META.lastSyncError });
    t.db.notifyChanged({ source: 'remote' });
  });
}

const section = (name: string) => screen.getByRole('region', { name });
/** Settings with a group in view: on desktop's one page, or on phone the group's own. */
const inGroup = (layout: 'desktop' | 'phone', page: string) => ({ layout, ...(layout === 'phone' ? { params: { page } } : {}) });
/** Part of a group, such as Planning's Away dates. */
const part = (name: string) => screen.findByRole('group', { name });
const stored = (t: Harness) => getSettings(t.db);

describe('Settings', () => {
  it('on desktop is one page of groups, each title inside its card, with what ends the account last', async () => {
    await renderScreen('settings', { layout: 'desktop' });
    expect(await screen.findByRole('heading', { level: 1, name: 'Settings' })).toBeVisible();
    await part('Unavailable hours');
    const heads = screen.getAllByRole('heading', { level: 2 });
    expect(heads.map((h) => h.textContent)).toEqual(['Account', 'Planning', 'Google Calendar', 'Reminders', 'Appearance', 'Keyboard', 'Tags', 'About']);
    for (const h of heads) expect(h.closest('.card')).not.toBeNull();
    expect(within(section('Planning')).getAllByRole('heading', { level: 3 }).map((h) => h.textContent)).toEqual(['Unavailable hours', 'Away dates']);
  });

  it("on phone lists the groups, each with how it's set now, and each opens its own page", async () => {
    const t = await renderApp({
      layout: 'phone',
      initial: { area: 'settings', params: {} },
      sync: fakeSync(),
      build: Date.UTC(2026, 11, 15) / 1000,
      seed: async (w) => {
        await w.create('calendar', { connected: true }, CALENDAR_ID);
        await w.create('task', { kind: 'inbox', title: 'Book the car service', tags: ['errands'] });
        await updateSettings(w, { reminders: { block_start: true, check_in: false, check_in_delay_min: 5, block_end: false } });
      },
    });
    await syncState(t, '2026-11-02T19:30:00Z', null);
    const rows = () => [...document.querySelectorAll('.pane:not([aria-hidden="true"]) .lrow')].map((r) => [r.querySelector('.lrowtitle')!.textContent, r.querySelector('.lrowmeta')?.textContent]);
    await waitFor(() =>
      expect(rows()).toEqual([
        ['Account', 'Synced 1:30pm'],
        ['Planning', '105h a week for projects'],
        ['Google Calendar', 'Connected'],
        ['Reminders', '2 on'],
        ['Appearance', 'System'],
        ['Tags', '1 tag'],
        ['About', '2026.12.15'],
      ]),
    );
    await userEvent.click(screen.getByRole('button', { name: 'Reminders' }));
    // Its page is titled with the group's name, where focus lands, and back goes to the list.
    await waitFor(() => expect(screen.getByRole('heading', { level: 1, name: 'Reminders' })).toHaveFocus());
    expect(screen.getByRole('switch', { name: 'Notify at block start' })).toBeChecked();
    await userEvent.click(screen.getByRole('button', { name: 'Back to Settings' }));
    expect(await screen.findByRole('heading', { level: 1, name: 'Settings' })).toBeVisible();
  });

  describe.each(['desktop', 'phone'] as const)('on %s', (layout) => {

    it('sets the appearance for this device: System until Light or Dark is chosen', async () => {
      await renderScreen('settings', inGroup(layout, 'appearance'));
      const group = await screen.findByRole('radiogroup', { name: 'Appearance' });
      const option = (name: string) => within(group).getByRole('radio', { name });
      expect(within(group).getAllByRole('radio').map((b) => b.textContent)).toEqual(['System', 'Light', 'Dark']);
      expect(option('System')).toBeChecked();
      expect(screen.getByText('System follows this device.')).toBeVisible();

      await userEvent.click(option('Dark'));
      expect(option('Dark')).toBeChecked();
      expect(option('System')).not.toBeChecked();
      expect(document.documentElement).toHaveAttribute('data-theme', 'dark');

      await userEvent.click(option('System'));
      expect(option('System')).toBeChecked();
      expect(document.documentElement).not.toHaveAttribute('data-theme');
    });

    it('links to the source code, opening outside the app', async () => {
      await renderScreen('settings', inGroup(layout, 'about'));
      const link = await screen.findByRole('link', { name: 'Source code' });
      expect(link).toHaveAttribute('href', 'https://github.com/BSchrift/open-multiscale-planning');
      expect(link).toHaveAttribute('target', '_blank');
    });

    // App Review asks for the policy inside the app as well as on the store listing (guideline 5.1.1(i)).
    it('links to the privacy policy, opening outside the app, when the build has the site', async () => {
      await renderScreen('settings', { ...inGroup(layout, 'about'), privacyUrl: 'https://www.example.com/privacy.html' });
      const link = await screen.findByRole('link', { name: 'Privacy policy' });
      expect(link).toHaveAttribute('href', 'https://www.example.com/privacy.html');
      expect(link).toHaveAttribute('target', '_blank');
      expect(link).toHaveAttribute('rel', 'noreferrer');
    });

    it('has no privacy policy link in a build with no site to link to', async () => {
      await renderScreen('settings', inGroup(layout, 'about'));
      await screen.findByRole('link', { name: 'Source code' });
      expect(screen.queryByRole('link', { name: 'Privacy policy' })).toBeNull();
    });
  });

  it("offers single-key shortcuts in Process on desktop, off until switched on, and keeps the choice on this device's storage", async () => {
    await renderScreen('settings');
    const keys = await screen.findByRole('switch', { name: 'Single-key shortcuts' });
    expect(keys).not.toBeChecked();
    expect(keys).toHaveAccessibleDescription('S skips in Process, P pauses on Today. Off: hold Option or Alt with the key.');
    await userEvent.click(keys);
    expect(keys).toBeChecked();
    expect(localStorage.getItem('multiscale.processKeys')).toBe('true');
    await userEvent.click(keys);
    expect(localStorage.getItem('multiscale.processKeys')).toBe('false');
  });

  it("has no keyboard setting on phone, which has no keyboard", async () => {
    await renderScreen('settings', { layout: 'phone' });
    await screen.findByRole('heading', { level: 1, name: 'Settings' });
    expect(screen.queryByRole('switch', { name: 'Single-key shortcuts' })).toBeNull();
  });

  describe('your data and your account', () => {
    const NOW = Date.parse('2026-11-02T20:00:00Z');

    it('signed in, offers Export my data and Delete my account and data; signed out, neither', async () => {
      const t = await renderScreen('settings', { sync: fakeSync() });
      await syncState(t, '2026-11-02T19:30:00Z', null);
      const about = section('About');
      expect(await within(about).findByRole('button', { name: 'Export my data' })).toBeVisible();
      // The last thing on the page.
      const remove = within(about).getByRole('button', { name: 'Delete my account and data' });
      expect(within(about).getAllByRole('button').at(-1)).toBe(remove);
      await userEvent.click(remove);
      await waitFor(() => expect(t.nav().route).toMatchObject({ area: 'settings', params: { page: 'delete-account' } }));
      cleanup();
      const u = await renderScreen('settings', { sync: fakeSync() });
      await syncState(u, null, 'sign_in_expired');
      await within(section('Account')).findByText('Not signed in');
      expect(within(section('About')).queryByRole('button', { name: 'Export my data' })).toBeNull();
      expect(within(section('About')).queryByRole('button', { name: 'Delete my account and data' })).toBeNull();
    });

    it("downloads the export the server built, the device's own way", async () => {
      const sync = fakeSync();
      const t = await renderScreen('settings', { sync });
      const openDownload = vi.fn(async () => undefined);
      Object.assign(t.platform, { openDownload });
      await syncState(t, '2026-11-02T19:30:00Z', null);
      await userEvent.click(await within(section('About')).findByRole('button', { name: 'Export my data' }));
      expect(sync.exportData).toHaveBeenCalledOnce();
      await waitFor(() => expect(openDownload).toHaveBeenCalledWith('https://files.example.test/export.zip'));
      expect(await screen.findByText('Started downloading your export.')).toBeVisible();
    });

    it('says why an export failed', async () => {
      const { ExportError } = await import('../../../core/account');
      const sync = fakeSync();
      sync.exportData.mockRejectedValueOnce(new ExportError('unavailable'));
      const t = await renderScreen('settings', { sync });
      await syncState(t, '2026-11-02T19:30:00Z', null);
      await userEvent.click(await within(section('About')).findByRole('button', { name: 'Export my data' }));
      expect(await screen.findByText("Couldn't export your data: this server doesn't offer it.")).toBeVisible();
    });

    it('a deleted account says so, and offers Sign in', async () => {
      const t = await renderScreen('settings', { sync: fakeSync() });
      await syncState(t, null, 'account_deleted');
      const account = section('Account');
      expect(await within(account).findByText('Account deleted')).toBeVisible();
      expect(within(account).getByText('Your account and its data were deleted, here too.')).toBeVisible();
      expect(within(account).getByRole('button', { name: 'Sign in' })).toBeVisible();
    });

    describe.each(['desktop', 'phone'] as const)('Delete my account and data, on %s', (layout) => {
      const open = async (signedInAt: number | null, target = { sameAccount: true, email: 'reader@example.com' as string | null }) => {
        const sync = fakeSync();
        sync.signedInAt.mockResolvedValue(signedInAt);
        sync.deletionTarget.mockResolvedValue(target);
        const t = await renderScreen('settings', { sync, layout, params: { page: 'delete-account' } });
        await screen.findByRole('heading', { level: 1, name: 'Delete my account and data' });
        return { sync, t };
      };
      const remove = () => screen.getByRole('button', { name: 'Delete my account and data' });

      it("says what goes, that it can't be undone and how long backups keep it, and offers an export first", async () => {
        await open(NOW - 60_000);
        expect(screen.getByRole('heading', { level: 1, name: 'Delete my account and data' })).toHaveFocus();
        expect(screen.getByText(/It can't be undone\./)).toBeVisible();
        expect(screen.getByText(/Your goals, projects, milestones, tasks, practices, notes, time blocks/)).toBeVisible();
        expect(screen.getByText(/Your Google Calendar connection/)).toBeVisible();
        expect(screen.getByText(/Copies in Multiscale's backups are kept for 35 days/)).toBeVisible();
        const sections = screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent);
        expect(sections).toEqual(["What's deleted", '1. Export your data first', '2. Sign in again', '3. Delete']);
        expect(within(screen.getByRole('region', { name: '1. Export your data first' })).getByRole('button', { name: 'Export my data' })).toBeVisible();
      });

      it('needs a sign-in of the last few minutes first', async () => {
        const { sync } = await open(NOW - 11 * 60_000);
        await userEvent.type(screen.getByRole('textbox', { name: 'Type DELETE to confirm' }), 'DELETE');
        expect(remove()).toBeDisabled();
        await userEvent.click(screen.getByRole('button', { name: 'Sign in again' }));
        expect(sync.signIn).toHaveBeenCalledWith({ again: true });
      });

      it('then needs DELETE typed, and deletes', async () => {
        const { sync } = await open(NOW - 60_000);
        expect(screen.getByText(/signed in recently enough to delete/)).toBeVisible();
        expect(screen.queryByRole('button', { name: 'Sign in again' })).toBeNull();
        const field = screen.getByRole('textbox', { name: 'Type DELETE to confirm' });
        await userEvent.type(field, 'delete');
        expect(remove()).toBeDisabled();
        await userEvent.clear(field);
        await userEvent.type(field, 'DELETE');
        expect(remove()).toBeEnabled();
        await userEvent.click(remove());
        expect(sync.deleteAccount).toHaveBeenCalledOnce();
      });

      it('names the account it deletes', async () => {
        await open(NOW - 60_000);
        expect(await screen.findByText(/This deletes the account reader@example\.com/)).toBeVisible();
      });

      it("signed in again as another account than this device's, deletes nothing", async () => {
        const { sync } = await open(NOW - 60_000, { sameAccount: false, email: 'someone@example.com' });
        expect(await screen.findByText(/You're signed in to another account than the one whose data is on this device/)).toBeVisible();
        expect(screen.queryByText(/someone@example\.com/)).toBeNull();
        expect(screen.getByRole('textbox', { name: 'Type DELETE to confirm' })).toBeDisabled();
        expect(remove()).toBeDisabled();
        expect(sync.deleteAccount).not.toHaveBeenCalled();
      });

      it("asks for a sign-in again when the server finds the last one too old, and says when it's offline", async () => {
        const { SyncError } = await import('../../../core/sync');
        const { sync } = await open(NOW - 60_000);
        sync.deleteAccount.mockResolvedValueOnce('sign_in_again').mockRejectedValueOnce(new SyncError('offline'));
        await userEvent.type(screen.getByRole('textbox', { name: 'Type DELETE to confirm' }), 'DELETE');
        await userEvent.click(remove());
        expect(await screen.findByText("Couldn't delete your account: your last sign-in was too long ago.")).toBeVisible();
        await userEvent.click(remove());
        expect(await screen.findByText("Couldn't delete your account: you're offline.")).toBeVisible();
      });

      it('says when the account is one the server keeps, deleting nothing', async () => {
        const { sync } = await open(NOW - 60_000);
        sync.deleteAccount.mockResolvedValueOnce('protected');
        await userEvent.type(screen.getByRole('textbox', { name: 'Type DELETE to confirm' }), 'DELETE');
        await userEvent.click(remove());
        expect(await screen.findByText("Couldn't delete this account: it's protected.")).toBeVisible();
      });
    });
  });

  describe('account and sync', () => {
    it('never signed in, says so plainly and offers Sign in', async () => {
      const sync = fakeSync();
      const t = await renderScreen('settings', { sync });
      await syncState(t, null, 'sign_in_expired');
      const account = section('Account');
      const pill = await within(account).findByText('Not signed in');
      expect(pill).toHaveClass('p-n');
      expect(within(account).getByText('Sign in to sync your devices.')).toBeVisible();
      expect(within(account).queryByRole('button', { name: 'Sync now' })).toBeNull();
      expect(within(account).queryByRole('button', { name: 'Switch accounts…' })).toBeNull();
      await userEvent.click(within(account).getByRole('button', { name: 'Sign in' }));
      expect(sync.signIn).toHaveBeenCalledOnce();
    });

    it('a sign-in that lapsed says Signed out, as a warning', async () => {
      const t = await renderScreen('settings', { sync: fakeSync() });
      await act(() => setMeta(t.db, META.account, 'a1'));
      await syncState(t, null, 'sign_in_expired');
      const account = section('Account');
      expect(await within(account).findByText('Signed out')).toHaveClass('p-a');
      expect(within(account).getByText('Sign in to sync your devices. Your work here is kept.')).toBeVisible();
    });

    it('Switch accounts… is secondary and signs in afresh, so another account can be picked', async () => {
      const sync = fakeSync();
      const t = await renderScreen('settings', { sync });
      await syncState(t, '2026-11-02T19:30:00Z', null);
      const swap = await within(section('Account')).findByRole('button', { name: 'Switch accounts…' });
      expect(swap).not.toHaveClass('pri');
      await userEvent.click(swap);
      expect(sync.signIn).toHaveBeenCalledWith({ again: true });
    });

    it('signed in, shows the last sync, Sync now and Sign out', async () => {
      const sync = fakeSync();
      const t = await renderScreen('settings', { sync });
      await syncState(t, '2026-11-02T19:30:00Z', null);
      const account = section('Account');
      expect(await within(account).findByText('Synced')).toBeVisible();
      expect(within(account).getByText('Last synced 1:30pm')).toBeVisible();
      await userEvent.click(within(account).getByRole('button', { name: 'Sync now' }));
      expect(sync.syncNow).toHaveBeenCalledOnce();
      // Signing out empties the undo history.
      t.history.push({ name: 'Rename', words: 'Renamed it.', subject: { type: 'task', id: 'x' }, reverse: { writes: [{ type: 'task', id: 'x', fields: { title: 'Old' } }] }, wrote: [] });
      await userEvent.click(within(account).getByRole('button', { name: 'Sign out' }));
      expect(sync.signOut).toHaveBeenCalledOnce();
      expect(t.history.next().undo).toBeNull();
    });

    it('while a sync is under way, Sync now keeps its name and is busy, a status says so, and pressing it starts no second one', async () => {
      const sync = fakeSync();
      const t = await renderScreen('settings', { sync });
      await syncState(t, '2026-11-02T19:30:00Z', null);
      const account = section('Account');
      await within(account).findByText('Synced');
      act(() => sync.setSyncing(true));
      const running = within(account).getByRole('button', { name: 'Sync now' });
      expect(running).toHaveAttribute('aria-busy', 'true');
      expect(within(account).getByText('Syncing.')).toBeInTheDocument();
      await userEvent.click(running);
      expect(sync.syncNow).not.toHaveBeenCalled();
      act(() => sync.setSyncing(false));
      expect(running).not.toHaveAttribute('aria-busy');
      expect(within(account).queryByText('Syncing.')).toBeNull();
    });

    it('a sync on another day shows its date', async () => {
      const t = await renderScreen('settings', { sync: fakeSync() });
      await syncState(t, '2026-10-30T15:00:00Z', null);
      expect(await within(section('Account')).findByText('Last synced Oct 30, 10am')).toBeVisible();
    });

    it.each([
      ['offline', 'Offline', /kept/],
      ['clock_ahead', 'Not synced', /clock is ahead/],
      ['other_account', 'Not synced', /data from another account\./],
      ['too_large', 'Partly synced', /too long to sync/],
      ['error', 'Not synced', /try again/i],
      ['sign_in_failed', 'Signed out', /didn't finish/],
      ['update_required', 'Not synced', /^Update Multiscale to sync\.$/],
      // A code from a newer build, as after a switch back to an older one, reads as any other failure.
      ['a_code_from_a_newer_build', 'Not synced', /try again/i],
    ])('explains %s calmly, keeping the last sync time', async (code, pill, line) => {
      const t = await renderScreen('settings', { sync: fakeSync() });
      await syncState(t, '2026-11-02T19:30:00Z', code);
      const account = section('Account');
      expect(await within(account).findByText(pill)).toBeVisible();
      expect(within(account).getByText(line)).toBeVisible();
      expect(within(account).getByText('Last synced 1:30pm')).toBeVisible();
    });
  });

  describe('unavailable hours', () => {
    const rows = () => screen.getAllByRole('group', { name: /^Unavailable, / });

    it('starts with 10pm to 7am every day, and sums the week', async () => {
      await renderScreen('settings');
      await waitFor(() => expect(rows()).toHaveLength(1));
      expect(rows()[0]).toHaveAccessibleName('Unavailable, 10pm to 7am');
      expect(within(within(rows()[0]!).getByRole('group', { name: 'Days' })).getAllByRole('checkbox', { checked: true })).toHaveLength(7);
      expect(screen.getByText('105h a week for projects and 105h for one offs.')).toBeVisible();
    });

    it('counts next week’s busy calendar time', async () => {
      await renderScreen('settings', {
        seed: async (w) => {
          await w.create('calendar_source', { google_id: 'cal-a', name: 'Work', mode: 'block' });
          await w.create('calendar_source', { google_id: 'cal-b', name: 'Family', mode: 'info' });
          await w.create(
            'calendar',
            {
              connected: true,
              events: [
                { id: 'e1', calendar: 'cal-a', title: 'Team meeting', start: '2026-11-10T21:00:00Z', end: '2026-11-10T23:00:00Z' },
                { id: 'e2', calendar: 'cal-b', title: 'Dinner out', start: '2026-11-11T21:00:00Z', end: '2026-11-11T23:00:00Z' },
              ],
            },
            CALENDAR_ID,
          );
        },
      });
      expect(await screen.findByText('105h a week for projects and 105h for one offs, before 2h of calendar busy time next week.')).toBeVisible();
    });

    it('sliders set a block’s hours', async () => {
      const t = await renderScreen('settings');
      await waitFor(() => expect(rows()).toHaveLength(1));
      fireEvent.change(within(rows()[0]!).getByRole('slider', { name: 'From' }), { target: { value: '1380' } });
      fireEvent.change(within(rows()[0]!).getByRole('slider', { name: 'To' }), { target: { value: '300' } });
      await waitFor(() => expect(rows()[0]).toHaveAccessibleName('Unavailable, 11pm to 5am'));
      expect(within(rows()[0]!).getByRole('slider', { name: 'From' })).toHaveAttribute('aria-valuetext', '11pm');
      expect((await stored(t)).availability).toEqual([{ days: 'all', from: 1380, to: 300, projects: true, one_offs: true }]);
    });

    it('one track holds both ends, with time labels, and shades a window that passes midnight at both ends of the day', async () => {
      await renderScreen('settings');
      await waitFor(() => expect(rows()).toHaveLength(1));
      const hours = () => within(rows()[0]!).getByRole('group', { name: 'Hours' });
      expect(within(hours()).getAllByRole('slider').map((s) => s.getAttribute('aria-label'))).toEqual(['From', 'To']);
      for (const tick of ['12am', '6am', '12pm', '6pm']) expect(within(hours()).getByText(tick)).toBeVisible();
      // 10pm to 7am runs to the end of the day and on from its start.
      expect(hours().querySelectorAll('.timewindow')).toHaveLength(2);
      fireEvent.change(within(hours()).getByRole('slider', { name: 'From' }), { target: { value: '60' } });
      await waitFor(() => expect(rows()[0]).toHaveAccessibleName('Unavailable, 1am to 7am'));
      expect(hours().querySelectorAll('.timewindow')).toHaveLength(1);
    });

    it('each type of work has its own hours', async () => {
      const t = await renderScreen('settings');
      await waitFor(() => expect(rows()).toHaveLength(1));
      await userEvent.click(within(rows()[0]!).getByRole('checkbox', { name: 'One offs' }));
      expect(await screen.findByText('105h a week for projects and 168h for one offs.')).toBeVisible();
      expect((await stored(t)).availability[0]).toMatchObject({ projects: true, one_offs: false });
    });

    it.each(['desktop', 'phone'] as const)('on %s, the ticks sit under Closed to, since a tick closes that time to its kind', async (layout) => {
      const t = await renderScreen('settings', inGroup(layout, 'planning'));
      await waitFor(() => expect(rows()).toHaveLength(1));
      const closed = within(rows()[0]!).getByRole('group', { name: 'Closed to' });
      const boxes = within(closed).getAllByRole('checkbox') as HTMLInputElement[];
      expect(boxes.map((c) => [c.labels?.[0]?.textContent, c.checked])).toEqual([
        ['Projects', true],
        ['One offs', true],
      ]);
      // Ticked, 10pm to 7am is closed to projects: 168h less 63h. Unticked, projects may use it.
      expect(screen.getByText('105h a week for projects and 105h for one offs.')).toBeVisible();
      await userEvent.click(within(closed).getByRole('checkbox', { name: 'Projects' }));
      expect(await screen.findByText('168h a week for projects and 105h for one offs.')).toBeVisible();
      expect((await stored(t)).availability[0]).toMatchObject({ projects: false, one_offs: true });
    });

    it('adds a block, with its own days, and removes it', async () => {
      const t = await renderScreen('settings');
      await userEvent.click(await screen.findByRole('button', { name: 'Add unavailable time' }));
      await waitFor(() => expect(rows()).toHaveLength(2));
      expect(rows()[1]).toHaveAccessibleName('Unavailable, 12pm to 1pm');
      const days = within(rows()[1]!).getByRole('group', { name: 'Days' });
      expect(within(days).getAllByRole('checkbox', { checked: true })).toHaveLength(7);
      await userEvent.click(within(days).getByRole('button', { name: 'Weekends' }));
      await waitFor(async () => expect((await stored(t)).availability[1]).toEqual({ days: 'weekends', from: 720, to: 780, projects: true, one_offs: true }));
      // Any other days are kept as they're picked, and one of the three sets again as that set.
      await userEvent.click(within(days).getByRole('checkbox', { name: 'Sunday' }));
      await waitFor(async () => expect((await stored(t)).availability[1]).toMatchObject({ days: 'all', on: [5] }));
      await userEvent.click(within(days).getByRole('button', { name: 'Weekdays' }));
      await waitFor(async () => expect((await stored(t)).availability[1]).toEqual({ days: 'weekdays', from: 720, to: 780, projects: true, one_offs: true }));
      await userEvent.click(within(rows()[1]!).getByRole('button', { name: 'Remove 12pm to 1pm' }));
      await waitFor(() => expect(rows()).toHaveLength(1));
      expect((await stored(t)).availability).toHaveLength(1);
    });

    it('says what a remove took away, and Undo puts that time back as it was, in its place', async () => {
      const t = await renderScreen('settings', {
        seed: (w) =>
          updateSettings(w, {
            availability: [
              { days: 'all', from: 1320, to: 420, projects: true, one_offs: true },
              { days: 'weekends', from: 720, to: 780, projects: true, one_offs: false },
              { days: 'weekdays', from: 1020, to: 1080, projects: false, one_offs: true },
            ],
          }),
      });
      await waitFor(() => expect(rows()).toHaveLength(3));
      const before = (await stored(t)).availability;
      await userEvent.click(within(rows()[1]!).getByRole('button', { name: 'Remove 12pm to 1pm' }));
      await waitFor(() => expect(rows()).toHaveLength(2));
      expect((await stored(t)).availability).toEqual([before[0], before[2]]);
      expect(screen.getByText('Removed unavailable time 12pm to 1pm.')).toBeVisible();
      // The Remove button went with its row, so focus goes to Undo.
      const undo = screen.getByRole('button', { name: 'Undo' });
      expect(undo).toHaveFocus();
      await userEvent.click(undo);
      await waitFor(() => expect(rows()).toHaveLength(3));
      expect(rows()[1]).toHaveAccessibleName('Unavailable, 12pm to 1pm');
      expect((await stored(t)).availability).toEqual(before);
    });

    it('undoes a remove from the undo history once its toast has gone', async () => {
      const t = await renderScreen('settings', {
        seed: (w) =>
          updateSettings(w, {
            availability: [
              { days: 'all', from: 1320, to: 420, projects: true, one_offs: true },
              { days: 'weekends', from: 720, to: 780, projects: true, one_offs: false },
            ],
          }),
      });
      await waitFor(() => expect(rows()).toHaveLength(2));
      const before = (await stored(t)).availability;
      await userEvent.click(within(rows()[0]!).getByRole('button', { name: 'Remove 10pm to 7am' }));
      await waitFor(() => expect(rows()).toHaveLength(1));
      expect(t.history.next().undo).toBe('Remove');
      expect(await t.history.undo()).toMatchObject({ kind: 'done' });
      expect((await stored(t)).availability).toEqual(before);
    });

    it('the one offs aim is a slider, all the way left is no aim', async () => {
      const t = await renderScreen('settings');
      const aim = await screen.findByRole('slider', { name: 'Weekly one offs aim' });
      expect(aim).toHaveAttribute('aria-valuetext', 'No aim');
      fireEvent.change(aim, { target: { value: String(EST_STEPS.indexOf(300)) } });
      await waitFor(async () => expect((await stored(t)).one_offs_weekly_aim).toBe(300));
      expect(aim).toHaveAttribute('aria-valuetext', '5h');
    });

    it('takes a typed one offs aim, a number on its own being hours, and saves it at once', async () => {
      const t = await renderScreen('settings');
      await screen.findByRole('slider', { name: 'Weekly one offs aim' });
      await typeTime(document.body, 'Weekly one offs aim', '3', () => {
        expect(screen.getByRole('slider', { name: 'Weekly one offs aim' })).toBeInTheDocument();
      });
      await waitFor(async () => expect((await stored(t)).one_offs_weekly_aim).toBe(180));
    });
  });

  describe('planning cadence', () => {
    it('shows the cadence and opens the Plan page to change it', async () => {
      const t = await renderScreen('settings', inGroup('phone', 'planning'));
      act(() => t.nav().go('settings'));
      expect(await screen.findByText('Calendar quarters')).toBeVisible();
      await userEvent.click(screen.getByRole('button', { name: 'Change planning cadence' }));
      await waitFor(() => expect(t.nav().route).toMatchObject({ area: 'plan', params: { cadence: 'edit' } }));
      // Plan is a tab of its own on phone, so back goes to More's tab, where Settings was left.
      expect(t.nav().backLabel).toBe('More');
    });

    it('with none, says so', async () => {
      await renderScreen('settings', { seed: (w) => updateSettings(w, { plan_cadence: null }) });
      expect(within(await screen.findByRole('region', { name: 'Planning' })).getByText('Not set')).toBeVisible();
      expect(screen.getByRole('button', { name: 'Set your planning cadence' })).toBeVisible();
    });

    it('has no cadence controls of its own', async () => {
      await renderScreen('settings');
      const cadence = await screen.findByRole('region', { name: 'Planning' });
      expect(within(cadence).queryByRole('combobox')).toBeNull();
      expect(within(cadence).queryByRole('spinbutton')).toBeNull();
    });
  });

  describe('Google Calendar', () => {
    it('not connected, offers Connect', async () => {
      const sync = fakeSync();
      await renderScreen('settings', { sync });
      const cal = await screen.findByRole('region', { name: 'Google Calendar' });
      expect(within(cal).getByText('Not connected.')).toBeVisible();
      await userEvent.click(within(cal).getByRole('button', { name: 'Connect' }));
      expect(sync.connectCalendar).toHaveBeenCalledOnce();
    });

    const connected = async (w: Writer) => {
      await w.create('calendar', { connected: true, synced_at: '2026-11-02T19:58:00Z' }, CALENDAR_ID);
      await w.create('calendar_source', { google_id: 'cal-b', name: 'Work', mode: 'block' });
      await w.create('calendar_source', { google_id: 'cal-a', name: 'Family', mode: 'info' });
    };

    it('connected, lists calendars by name with their modes, and refreshes', async () => {
      const sync = fakeSync();
      const t = await renderScreen('settings', { sync, seed: connected });
      const cal = await screen.findByRole('region', { name: 'Google Calendar' });
      expect(await within(cal).findByText('Connected. Blocks go to your Time blocks calendar.')).toBeVisible();
      expect(within(cal).getByText('Last pushed 1:58pm')).toBeVisible();
      const modes = within(cal).getAllByRole('radiogroup');
      expect(modes.map((m) => m.getAttribute('aria-label'))).toEqual(['Family', 'Work']);
      const work = within(cal).getByRole('radiogroup', { name: 'Work' });
      expect(within(work).getByRole('radio', { name: 'Blocks my time' })).toBeChecked();
      await userEvent.click(within(work).getByRole('radio', { name: 'Hidden' }));
      await waitFor(async () => expect((await listRecords(t.db, 'calendar_source')).find((s) => s.name === 'Work')?.mode).toBe('ignore'));
      await userEvent.click(within(cal).getByRole('button', { name: 'Refresh' }));
      expect(sync.refreshCalendar).toHaveBeenCalledOnce();
    });

    it('a failed refresh says so without losing anything', async () => {
      const sync = fakeSync();
      sync.refreshCalendar.mockRejectedValueOnce(Object.assign(new Error('offline'), { code: 'offline' }));
      const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
      await renderScreen('settings', { sync, seed: connected });
      await userEvent.click(await screen.findByRole('button', { name: 'Refresh' }));
      expect(await screen.findByText("Couldn't reach the server. Try again when you're online.")).toBeVisible();
      log.mockRestore();
    });

    it('Disconnect asks first, and Cancel keeps the connection', async () => {
      const sync = fakeSync();
      await renderScreen('settings', { sync, seed: connected });
      const cal = await screen.findByRole('region', { name: 'Google Calendar' });
      await userEvent.click(await within(cal).findByRole('button', { name: 'Disconnect…' }));
      const question = within(cal).getByRole('alertdialog', { name: 'Disconnect Google Calendar?' });
      expect(question).toHaveAccessibleDescription(/Time blocks calendar is removed from Google/);
      await userEvent.click(within(question).getByRole('button', { name: 'Cancel' }));
      expect(sync.disconnectCalendar).not.toHaveBeenCalled();
      // Focus goes back to what asked.
      expect(within(cal).getByRole('button', { name: 'Disconnect…' })).toHaveFocus();
      await userEvent.click(within(cal).getByRole('button', { name: 'Disconnect…' }));
      await userEvent.click(within(cal).getByRole('button', { name: 'Yes, disconnect' }));
      expect(sync.disconnectCalendar).toHaveBeenCalledOnce();
    });

    it('hides the calendars list once disconnected', async () => {
      await renderScreen('settings', {
        sync: fakeSync(),
        seed: async (w) => {
          await connected(w);
          await w.set('calendar', CALENDAR_ID, { connected: false });
        },
      });
      expect(await screen.findByText('Not connected.')).toBeVisible();
      expect(screen.queryByRole('radiogroup', { name: 'Work' })).toBeNull();
    });

    it('once Google access was removed, reads Not synced, with Connect the one action and first', async () => {
      const sync = fakeSync();
      const t = await renderScreen('settings', {
        sync,
        seed: async (w) => {
          await connected(w);
          await w.set('calendar', CALENDAR_ID, { last_error: 'calendar_revoked' });
        },
      });
      await syncState(t, '2026-11-02T19:30:00Z', null);
      const cal = await screen.findByRole('region', { name: 'Google Calendar' });
      expect(await within(cal).findByText('Not synced')).toHaveClass('p-r');
      expect(within(cal).getByText('Google access was removed.')).toBeVisible();
      expect(within(cal).queryByText(/^Connected\./)).toBeNull();
      const connect = within(cal).getByRole('button', { name: 'Connect' });
      expect(within(cal).getAllByRole('button')).toEqual([connect]);
      expect(connect).toHaveClass('pri');
      await userEvent.click(connect);
      expect(sync.connectCalendar).toHaveBeenCalledOnce();
    });

    for (const [error, line] of [
      ['calendar_rate_limited', 'Google asked to slow down. It will try again soon.'],
      ['too_many_events', 'Some events were left out. There were too many to read.'],
    ] as const) {
      it(`says what ${error} means while still connected`, async () => {
        await renderScreen('settings', {
          sync: fakeSync(),
          seed: async (w) => {
            await connected(w);
            await w.set('calendar', CALENDAR_ID, { last_error: error });
          },
        });
        const cal = await screen.findByRole('region', { name: 'Google Calendar' });
        expect(await within(cal).findByText(line)).toBeVisible();
        expect(within(cal).getByText('Connected. Blocks go to your Time blocks calendar.')).toBeVisible();
      });
    }
  });

  describe('away dates', () => {
    it('needs both dates, in order; adds, clears and removes', async () => {
      const t = await renderScreen('settings');
      const away = await part('Away dates');
      const from = within(away).getByLabelText('From');
      const to = within(away).getByLabelText(/^to$/i);
      await userEvent.click(within(away).getByRole('button', { name: 'Add' }));
      expect(await screen.findByText('Choose a start and an end date')).toBeVisible();
      fireEvent.change(from, { target: { value: '2026-12-20' } });
      fireEvent.change(to, { target: { value: '2026-12-10' } });
      await userEvent.click(within(away).getByRole('button', { name: 'Add' }));
      expect(await listRecords(t.db, 'away_period')).toHaveLength(0);
      fireEvent.change(to, { target: { value: '2026-12-28' } });
      await userEvent.click(within(away).getByRole('button', { name: 'Add' }));
      expect(await within(away).findByText('Dec 20 to Dec 28')).toBeVisible();
      expect(from).toHaveValue('');
      expect(to).toHaveValue('');
      expect(await listRecords(t.db, 'away_period')).toMatchObject([{ start: '2026-12-20', end: '2026-12-28' }]);
      await userEvent.click(within(away).getByRole('button', { name: 'Remove Dec 20 to Dec 28' }));
      await waitFor(() => expect(within(away).queryByText('Dec 20 to Dec 28')).toBeNull());
      expect(await listRecords(t.db, 'away_period')).toHaveLength(0);
      expect(screen.getByText('Removed away dates Dec 20 to Dec 28.')).toBeVisible();
      // Remove has gone with its row, so focus goes to Undo rather than the page.
      expect(screen.getByRole('button', { name: 'Undo' })).toHaveFocus();
      await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
      expect(await within(away).findByText('Dec 20 to Dec 28')).toBeVisible();
      expect(await listRecords(t.db, 'away_period')).toMatchObject([{ start: '2026-12-20', end: '2026-12-28' }]);
    });

    it('take the practice sessions on them off the calendar, and say so, with Undo', async () => {
      const t = await renderScreen('settings', {
        seed: async (w) => {
          await w.create('practice', { title: 'Morning run', target_min: 30, per: 'day', preferred_times: [7 * 60], state: 'active' }, 'run');
          for (const d of ['04', '05', '06']) await w.create('time_block', { practice_id: 'run', start: `2026-11-${d}T13:00:00Z`, end: `2026-11-${d}T13:30:00Z`, tz: 'America/Chicago' }, `session:run:2026-11-${d}`);
        },
      });
      const away = await part('Away dates');
      fireEvent.change(within(away).getByLabelText('From'), { target: { value: '2026-11-04' } });
      fireEvent.change(within(away).getByLabelText(/^to$/i), { target: { value: '2026-11-05' } });
      await userEvent.click(within(away).getByRole('button', { name: 'Add' }));
      expect(await screen.findByText('Added away dates Nov 4 to Nov 5. Removed 2 practice sessions from the calendar.')).toBeVisible();
      const off = async () => (await listRecords(t.db, 'time_block')).filter((b) => b.cancelled).map((b) => b.id);
      expect(await off()).toEqual(['session:run:2026-11-04', 'session:run:2026-11-05']);
      await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
      await waitFor(async () => expect(await off()).toEqual([]));
      expect(await listRecords(t.db, 'away_period')).toEqual([]);
    });

    it('undo from the undo history once their toast has gone, added and removed', async () => {
      const t = await renderScreen('settings', {
        seed: async (w) => {
          await w.create('practice', { title: 'Morning run', target_min: 30, per: 'day', preferred_times: [7 * 60], state: 'active' }, 'run');
          await w.create('time_block', { practice_id: 'run', start: '2026-11-04T13:00:00Z', end: '2026-11-04T13:30:00Z', tz: 'America/Chicago' }, 'session:run:2026-11-04');
          await w.create('away_period', { start: '2026-12-20', end: '2026-12-28' }, 'xmas');
        },
      });
      const away = await part('Away dates');
      await userEvent.click(await within(away).findByRole('button', { name: 'Remove Dec 20 to Dec 28' }));
      await waitFor(async () => expect(await listRecords(t.db, 'away_period')).toHaveLength(0));
      expect(t.history.next().undo).toBe('Remove');
      expect(await t.history.undo()).toMatchObject({ kind: 'done' });
      expect(await listRecords(t.db, 'away_period')).toMatchObject([{ id: 'xmas' }]);

      fireEvent.change(within(away).getByLabelText('From'), { target: { value: '2026-11-04' } });
      fireEvent.change(within(away).getByLabelText(/^to$/i), { target: { value: '2026-11-05' } });
      await userEvent.click(within(away).getByRole('button', { name: 'Add' }));
      await screen.findByText('Added away dates Nov 4 to Nov 5. Removed 1 practice session from the calendar.');
      expect(await t.history.undo()).toMatchObject({ kind: 'done', step: { name: 'Add', words: 'Added away dates Nov 4 to Nov 5.' } });
      expect((await listRecords(t.db, 'time_block')).filter((b) => b.cancelled)).toEqual([]);
      expect(await listRecords(t.db, 'away_period')).toMatchObject([{ id: 'xmas' }]);
    });

    it('leaves out away dates that have passed', async () => {
      await renderScreen('settings', {
        seed: async (w) => {
          await w.create('away_period', { start: '2026-10-01', end: '2026-10-05' });
          await w.create('away_period', { start: '2026-11-01', end: '2026-11-03' });
        },
      });
      const away = await part('Away dates');
      expect(await within(away).findByText('Nov 1 to Nov 3')).toBeVisible();
      expect(within(away).queryByText('Oct 1 to Oct 5')).toBeNull();
    });
  });

  describe('reminders', () => {
    it('switch off, and the check-in delay is a slider', async () => {
      const t = await renderScreen('settings');
      const rem = await screen.findByRole('region', { name: 'Reminders' });
      await userEvent.click(within(rem).getByRole('switch', { name: 'Notify at block start' }));
      await userEvent.click(within(rem).getByRole('switch', { name: 'Ask at block end' }));
      const delay = within(rem).getByRole('slider', { name: 'After' });
      expect(delay).toHaveAttribute('aria-valuetext', '5 minutes');
      expect(within(rem).getByText('A paused block also gets one reminder after 30 minutes.')).toBeVisible();
      fireEvent.change(delay, { target: { value: '15' } });
      await waitFor(() => expect(within(rem).getByRole('slider', { name: 'After' })).toHaveAttribute('aria-valuetext', '15 minutes'));
      await userEvent.click(within(rem).getByRole('switch', { name: "Ask if I've started, unless I already tapped Start" }));
      await waitFor(() => expect(within(rem).queryByRole('slider', { name: 'After' })).toBeNull());
      expect((await stored(t)).reminders).toEqual({ block_start: false, check_in: false, check_in_delay_min: 15, block_end: false });
    });

    it('has a heads-up switch first, off to begin with and kept on this device, with a lead time of 5, 10 or 15 minutes', async () => {
      const t = await renderScreen('settings');
      const rem = await screen.findByRole('region', { name: 'Reminders' });
      const headsUp = within(rem).getByRole('switch', { name: 'Notify before block start and end' });
      expect(within(rem).getAllByRole('switch')[0]).toBe(headsUp);
      expect(headsUp).not.toBeChecked();
      expect(within(rem).getByText('For this device only.')).toBeVisible();
      expect(within(rem).queryByRole('slider', { name: 'Before block start and end' })).toBeNull();

      await userEvent.click(headsUp);
      const before = within(rem).getByRole('slider', { name: 'Before block start and end' });
      expect(before).toHaveAttribute('aria-valuetext', '5 minutes');
      expect(before).toHaveAttribute('min', '5');
      expect(before).toHaveAttribute('max', '15');
      expect(before).toHaveAttribute('step', '5');
      fireEvent.change(before, { target: { value: '15' } });
      expect(within(rem).getByRole('slider', { name: 'Before block start and end' })).toHaveAttribute('aria-valuetext', '15 minutes');
      expect(localStorage.getItem('multiscale.headsUp')).toBe('true');
      expect(localStorage.getItem('multiscale.headsUpMin')).toBe('15');
      // Nothing synced: the account's reminder settings are as they were.
      expect((await stored(t)).reminders).toEqual({ block_start: true, check_in: true, check_in_delay_min: 5, block_end: true });
    });

    describe('in a browser that can show notifications', () => {
      const browser = (initial: NotificationPermission) => {
        let state = initial;
        const listeners = new Set<() => void>();
        return {
          state: () => state,
          ask: vi.fn(async () => {
            state = 'granted';
            listeners.forEach((l) => l());
          }),
          onChange: (l: () => void) => (listeners.add(l), () => void listeners.delete(l)),
          /** As when it's changed in the browser's own site settings. */
          set(next: NotificationPermission) {
            state = next;
            listeners.forEach((l) => l());
          },
        };
      };

      it('offers Turn on first, which asks the browser, then goes, with focus on the heads-up switch', async () => {
        const permission = browser('default');
        await renderScreen('settings', { kind: 'web', notificationPermission: permission });
        const rem = await screen.findByRole('region', { name: 'Reminders' });
        expect(within(rem).getByText('Notifications are off in this browser')).toBeVisible();
        expect(within(rem).getByRole('switch', { name: 'Notify before block start and end' })).toBeVisible();
        expect(permission.ask).not.toHaveBeenCalled();
        await userEvent.click(within(rem).getByRole('button', { name: 'Turn on notifications' }));
        expect(permission.ask).toHaveBeenCalledTimes(1);
        await waitFor(() => expect(within(rem).queryByText('Notifications are off in this browser')).toBeNull());
        expect(within(rem).getByRole('switch', { name: 'Notify before block start and end' })).toHaveFocus();
      });

      it("says when they're blocked, with no button, and follows the browser's own settings", async () => {
        const permission = browser('denied');
        await renderScreen('settings', { kind: 'web', notificationPermission: permission });
        const rem = await screen.findByRole('region', { name: 'Reminders' });
        expect(within(rem).getByText("Notifications are blocked in this browser's settings")).toBeVisible();
        expect(within(rem).queryByRole('button', { name: 'Turn on notifications' })).toBeNull();
        act(() => permission.set('granted'));
        await waitFor(() => expect(within(rem).queryByText("Notifications are blocked in this browser's settings")).toBeNull());
        act(() => permission.set('default'));
        expect(await within(rem).findByRole('button', { name: 'Turn on notifications' })).toBeVisible();
      });

      it('shows no row once allowed', async () => {
        await renderScreen('settings', { kind: 'web', notificationPermission: browser('granted') });
        const rem = await screen.findByRole('region', { name: 'Reminders' });
        expect(within(rem).getAllByRole('switch')[0]).toHaveAccessibleName('Notify before block start and end');
        expect(within(rem).queryByText(/Notifications are/)).toBeNull();
      });
    });

    describe.each([
      ['ios', 'Open iPhone Settings'],
      ['electron', 'Open System Settings'],
    ] as const)('in the %s app', (kind, open) => {
      const access = (state: NotificationPermission) => ({ state: () => state, ask: vi.fn(async () => undefined), openSettings: vi.fn(async () => undefined), onChange: () => () => {} });

      it("says first that notifications are off, with Turn on while the system hasn't asked", async () => {
        const permission = access('default');
        await renderScreen('settings', { kind, notificationPermission: permission });
        const rem = await screen.findByRole('region', { name: 'Reminders' });
        expect(within(rem).getByText('Notifications are off for Multiscale')).toBeVisible();
        const [first] = within(rem).getAllByRole('button');
        expect(first).toHaveAccessibleName('Turn on notifications');
        await userEvent.click(first!);
        expect(permission.ask).toHaveBeenCalledOnce();
      });

      it("once refused, opens the system's own settings, the only way back", async () => {
        const permission = access('denied');
        await renderScreen('settings', { kind, notificationPermission: permission });
        const rem = await screen.findByRole('region', { name: 'Reminders' });
        expect(within(rem).queryByRole('button', { name: 'Turn on notifications' })).toBeNull();
        await userEvent.click(within(rem).getByRole('button', { name: open }));
        expect(permission.openSettings).toHaveBeenCalledOnce();
      });
    });

    it("has no heads-up switch in a browser that can't show notifications", async () => {
      await renderScreen('settings', { kind: 'web' });
      const rem = await screen.findByRole('region', { name: 'Reminders' });
      expect(within(rem).queryByRole('switch', { name: 'Notify before block start and end' })).toBeNull();
      expect(within(rem).getByRole('switch', { name: 'Notify at block start' })).toBeVisible();
    });

    it("has a switch for the weekly reminder about next week's planning, on until switched off, kept when another changes", async () => {
      const t = await renderScreen('settings');
      const rem = await screen.findByRole('region', { name: 'Reminders' });
      const weekly = within(rem).getByRole('switch', { name: "Remind me when next week's planning has no time" });
      expect(weekly).toBeChecked();
      await userEvent.click(weekly);
      await waitFor(async () => expect((await stored(t)).reminders?.planning).toBe(false));
      await userEvent.click(within(rem).getByRole('switch', { name: 'Ask at block end' }));
      await waitFor(async () => expect((await stored(t)).reminders).toMatchObject({ block_end: false, planning: false }));
      expect(within(rem).getByRole('switch', { name: "Remind me when next week's planning has no time" })).not.toBeChecked();
    });
  });

  describe('More line', () => {
    it('reads the week’s project hours and the one offs aim', async () => {
      const t = await renderScreen('settings');
      expect(await moreLine(t.db, t.clock)).toBe('105h a week for projects, no One offs aim');
      await t.write((w) => updateSettings(w, { one_offs_weekly_aim: 180 }));
      expect(await moreLine(t.db, t.clock)).toBe('105h a week for projects, 3h One offs aim');
    });
  });
});

const versionRow = () => screen.getByRole('group', { name: 'Version and updates' });

describe('Settings updates', () => {
  const DMG = 'https://downloads.example.test/Multiscale.dmg';

  it("isn't there where nothing publishes updates", async () => {
    await renderScreen('settings');
    await screen.findByRole('heading', { level: 1, name: 'Settings' });
    expect(screen.queryByRole('group', { name: 'Version and updates' })).toBeNull();
  });

  it('shows the version, and checks on request', async () => {
    const updates = fakeUpdater({ state: 'idle' });
    // The version is the day the running bundle was built, as Multiscale's About panel gives it.
    await renderScreen('settings', { updates, build: Date.UTC(2026, 11, 15, 3) / 1000 });
    await screen.findByRole('region', { name: 'About' });
    expect(within(versionRow()).getByText('2026.12.15')).toBeVisible();
    await userEvent.click(within(section('About')).getByRole('button', { name: 'Check for updates' }));
    expect(updates.check).toHaveBeenCalled();
    await waitFor(() => expect(within(versionRow()).getByText('2026.12.15. Up to date.')).toBeVisible());
  });

  // One gesture, one name: Restart to update, as a Mac app update will say too.
  it('offers to restart into a downloaded update', async () => {
    const updates = fakeUpdater({ state: 'ready', version: '0.2.0-bbbbbbb', build: 200 });
    await renderScreen('settings', { updates });
    expect(await within(section('About')).findByText('An update is ready. It starts the next time Multiscale opens.', { exact: false })).toBeVisible();
    await userEvent.click(within(section('About')).getByRole('button', { name: 'Restart to update' }));
    expect(updates.apply).toHaveBeenCalled();
    // The reload that follows forgets where the app was, so a note says to come back to this row.
    expect(tookRestart()).toBe(true);
    expect(tookRestart()).toBe(false);
  });

  it("fills Restart to update only while it's the first thing Settings needs, after Sign in and Connect", async () => {
    const updates = fakeUpdater({ state: 'ready', version: '0.2.0-bbbbbbb', build: 200 });
    const t = await renderScreen('settings', { updates, sync: fakeSync() });
    const filled = () => screen.getAllByRole('button').filter((b) => b.classList.contains('pri')).map((b) => b.textContent);
    await syncState(t, null, 'sign_in_expired');
    await waitFor(() => expect(filled()).toEqual(['Sign in']));
    await syncState(t, '2026-11-02T19:30:00Z', null);
    await waitFor(() => expect(filled()).toEqual(['Connect']));
    await act(() => t.write((w) => w.create('calendar', { connected: true }, CALENDAR_ID)));
    await waitFor(() => expect(filled()).toEqual(['Restart to update']));
  });

  it('on the Mac, says an update needs the new Mac app, and How to update gives the steps and the download', async () => {
    const updates = fakeUpdater({ state: 'needs-app', version: '0.2.0-bbbbbbb', build: 200 }, { download: DMG });
    const t = await renderScreen('settings', { updates });
    expect(await within(section('About')).findByText("This update needs the new Mac app. It's the last one you install by hand.", { exact: false })).toBeVisible();
    // No version outside the Version row, and the download is in the steps.
    expect(within(section('About')).queryByText(/0\.2\.0-bbbbbbb/)).toBeNull();
    expect(within(section('About')).queryByRole('button', { name: 'Download the app' })).toBeNull();
    const how = within(section('About')).getByRole('button', { name: 'How to update' });
    await userEvent.click(how);
    const dialog = screen.getByRole('dialog', { name: 'Install the new Mac app' });
    expect(within(dialog).getByText("This is the last time you install Multiscale by hand. Your plans stay as they are: they're saved on this Mac and synced.")).toBeVisible();
    expect(within(dialog).getAllByRole('listitem').map((li) => li.textContent)).toEqual([
      'Download the app, below.',
      'Quit Multiscale: click its icon in the menu bar, then Quit.',
      'Open Multiscale.dmg from Downloads and drag Multiscale to Applications. Choose Replace.',
      'Open Multiscale from Applications, then eject the disk image.',
    ]);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Download the app' }));
    expect(t.platform.opened).toEqual([DMG]);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(how).toHaveFocus();
  });

  it('says when checking failed, with no download offered on iPhone', async () => {
    await renderScreen('settings', { updates: fakeUpdater({ state: 'failed', failure: 'fetch' }) });
    expect(await within(section('About')).findByText("Couldn't check for updates. It tries again later.", { exact: false })).toBeVisible();
    cleanup();
    await renderScreen('settings', { updates: fakeUpdater({ state: 'needs-app', version: '0.2.0-bbbbbbb', build: 200 }) });
    await within(section('About')).findByText('Version 1970.01.01 needs a new version of the app.', { exact: false });
    expect(within(section('About')).queryByRole('button', { name: 'Download the app' })).toBeNull();
    expect(within(section('About')).queryByRole('button', { name: 'How to update' })).toBeNull();
  });
});

// The Mac app that replaces itself: each state's copy and buttons, exactly, and where Check for updates shows.
describe('Settings updates on a Mac app that updates itself', () => {
  const DMG = 'https://downloads.example.test/Multiscale.dmg';
  const VERSIONED = 'https://downloads.example.test/mac/0.1.200/Multiscale.dmg';
  const named = { version: '0.2.0-bbbbbbb', build: 200, dmg: VERSIONED };
  const render = (status: UpdateStatus, app: NonNullable<Parameters<typeof fakeUpdater>[1]>['app'] = {}) => {
    const updates = fakeUpdater(status, { download: DMG, app: { built: 1762160000, ...app } });
    return { updates, t: renderScreen('settings', { updates }) };
  };
  const card = () => section('About');
  /** The row's buttons, at its end. */
  const buttons = () => [...within(card()).getByRole('group', { name: 'Version and updates' }).querySelectorAll('.lrowtrail button')].map((b) => b.textContent);

  it.each([
    ['up to date', { state: 'current' }, {}, ['Up to date.'], ['Check for updates']],
    ['downloading', { state: 'app-downloading', ...named, percent: 42 }, {}, ['Downloading an update… 42%'], []],
    ['ready', { state: 'app-ready', ...named }, {}, ['An update is ready. It installs the next time Multiscale quits or your Mac restarts.'], ['Restart to update']],
    ['from the disk image', { state: 'current' }, { place: { kind: 'disk-image' } }, ["Multiscale is running from the disk image, so it can't update itself or open when you log in."], ['Check for updates', 'Move to Applications']],
    ['from the disk image, with an update waiting', { state: 'failed', failure: 'read-only', place: 'disk-image', ...named }, { place: { kind: 'disk-image' } }, ["Multiscale can't update itself while it runs from the disk image."], ['Check for updates', 'Move to Applications']],
    ['from a temporary copy', { state: 'failed', failure: 'read-only', place: 'translocated', ...named }, { place: { kind: 'translocated' } }, ["Multiscale can't update itself from where it's running."], ['Check for updates', 'Move to Applications']],
    ['with an administrator', { state: 'failed', failure: 'needs-admin', ...named }, { place: { kind: 'needs-admin' } }, ["Updating Multiscale needs an administrator's password. Update the app asks macOS for it, then restarts Multiscale."], ['Download the app', 'Update the app']],
    ['after a failed download', { state: 'failed', failure: 'app-download', failures: 1, ...named }, {}, ["Couldn't download the update. It tries again later."], ['Check for updates']],
    ['after three failed downloads', { state: 'failed', failure: 'app-download', failures: 3, ...named }, {}, ["Couldn't download the update. It tries again later."], ['Check for updates', 'Download the app']],
    ['out of space', { state: 'failed', failure: 'app-space', ...named }, {}, ["Couldn't download the update: this Mac is out of space. It tries again later."], ['Check for updates']],
    ["when it didn't check out", { state: 'failed', failure: 'app-signature', ...named }, {}, ["The update didn't pass its safety check, so it wasn't installed. It tries again with the next update."], ['Check for updates', 'Download the app']],
    ["when it didn't install", { state: 'failed', failure: 'app-install', ...named }, {}, ["The update didn't install. It tries again the next time Multiscale quits."], ['Download the app', 'Restart to update']],
    ['on an older app', { state: 'failed', failure: 'older-app', ...named }, { place: { kind: 'older' } }, ["You're using an older version of the app. It stays on this version until you choose Update the app."], ['Check for updates', 'Update the app']],
  ] as [string, UpdateStatus, object, string[], string[]][])('says what is happening %s, with only the buttons that can do something', async (_, status, app, lines, expected) => {
    await render(status, app).t;
    // The first is the line shown; a failure or a ready update is also said once in the status region.
    await screen.findByRole('region', { name: 'About' });
    for (const line of lines) expect((await within(card()).findAllByText(line, { exact: false }))[0]).toBeVisible();
    // No version but the one running.
    expect(within(card()).queryByText(/0\.2\.0-bbbbbbb|0\.1\.200/)).toBeNull();
    expect(buttons()).toEqual(expected);
  });

  it('names the download bar, with its value, and never reads the percentage out', async () => {
    await render({ state: 'app-downloading', ...named, percent: 42 }).t;
    const bar = within(card()).getByRole('progressbar', { name: 'Downloading an update' });
    expect(bar).toHaveAttribute('aria-valuenow', '42');
    expect(within(card()).getByText(/Downloading an update… 42%/).closest('[aria-live],[role=status]')).toBeNull();
  });

  it('restarts to update, the button busy and a status saying so, and offers the versioned disk image', async () => {
    const { updates, t } = render({ state: 'app-ready', ...named });
    await t;
    await userEvent.click(within(card()).getByRole('button', { name: 'Restart to update' }));
    expect(updates.app!.restart).toHaveBeenCalled();
    expect(within(card()).getByRole('button', { name: 'Restart to update' })).toHaveAttribute('aria-busy', 'true');
    expect(within(card()).getByText('Restarting to update.')).toBeInTheDocument();
    cleanup();
    const failed = render({ state: 'failed', failure: 'app-mismatch', ...named });
    const harness = await failed.t;
    await userEvent.click(within(card()).getByRole('button', { name: 'Download the app' }));
    expect(harness.platform.opened).toEqual([VERSIONED]);
  });

  it('moves the app to Applications, and updates the app on request', async () => {
    const moving = render({ state: 'current' }, { place: { kind: 'disk-image' } });
    await moving.t;
    await userEvent.click(within(card()).getByRole('button', { name: 'Move to Applications' }));
    expect(moving.updates.app!.move).toHaveBeenCalled();
    cleanup();
    const older = render({ state: 'failed', failure: 'older-app', ...named }, { place: { kind: 'older' } });
    await older.t;
    await userEvent.click(within(card()).getByRole('button', { name: 'Update the app' }));
    expect(older.updates.app!.install).toHaveBeenCalled();
  });

  it('says once when an update is ready or fails, in a region that stays', async () => {
    const { updates, t } = render({ state: 'app-downloading', ...named, percent: 10 });
    await t;
    const region = within(versionRow()).getByRole('status');
    expect(region).toHaveTextContent('');
    act(() => void updates.set({ state: 'app-ready', ...named }));
    expect(region).toHaveTextContent('An update is ready. It installs the next time Multiscale quits or your Mac restarts.');
  });
});

describe('Capture shortcut', () => {
  const native = (taken: string[] = []) => {
    let accelerator = 'Shift+Command+Space';
    return {
      get: vi.fn(async () => ({ accelerator, registered: true })),
      set: vi.fn(async (a: string) => !taken.includes(a) && ((accelerator = a), true)),
    };
  };

  it("isn't there without a global shortcut, as in a browser", async () => {
    await renderScreen('settings');
    await screen.findByRole('heading', { level: 1, name: 'Settings' });
    expect(screen.queryByText('Capture shortcut')).toBeNull();
  });

  it('Change listens for new keys, saves them, and the Capture button shows them', async () => {
    const shortcut = native();
    await renderScreen('settings', { captureShortcut: shortcut });
    const keys = await screen.findByRole('region', { name: 'Keyboard' });
    expect(keys.querySelector('.keycap')).toHaveTextContent('⇧⌘Space');
    await userEvent.click(within(keys).getByRole('button', { name: 'Change capture shortcut' }));
    const listening = within(keys).getByRole('button', { name: 'Press the new keys, or Escape' });
    expect(listening).toHaveFocus();
    // Modifiers alone are still being held.
    fireEvent.keyDown(listening, { key: 'Alt', code: 'AltLeft', ctrlKey: true, altKey: true });
    expect(shortcut.set).not.toHaveBeenCalled();
    fireEvent.keyDown(listening, { key: 'k', code: 'KeyK', ctrlKey: true, altKey: true });
    expect(shortcut.set).toHaveBeenCalledWith('Control+Alt+K');
    await waitFor(() => expect(within(keys).getByRole('status')).toHaveTextContent('Capture opens with ⌃⌥KControl Option K now.'));

    await userEvent.click(within(keys).getByRole('button', { name: 'Use Shift Command Space' }));
    await waitFor(() => expect(within(keys).getByRole('status')).toHaveTextContent('Capture opens with ⇧⌘SpaceShift Command Space now.'));
    expect(within(keys).queryByRole('button', { name: 'Use Shift Command Space' })).toBeNull();
  });

  it('the Capture button shows the shortcut saved', async () => {
    const shortcut = native();
    await shortcut.set('Control+Alt+K');
    await renderApp({ captureShortcut: shortcut });
    expect(await screen.findByRole('button', { name: /^Capture/ })).toHaveTextContent('⌃⌥K');
  });

  it('keys another app holds are refused and the old ones stay; Escape stops listening', async () => {
    const shortcut = native(['Shift+Command+Return']);
    await renderScreen('settings', { captureShortcut: shortcut });
    const keys = await screen.findByRole('region', { name: 'Keyboard' });
    await userEvent.click(within(keys).getByRole('button', { name: 'Change capture shortcut' }));
    fireEvent.keyDown(within(keys).getByRole('button', { name: 'Press the new keys, or Escape' }), { key: 'Enter', code: 'Enter', shiftKey: true, metaKey: true });
    await waitFor(() => expect(within(keys).getByRole('status')).toHaveTextContent('Another app uses ⇧⌘Shift Command Return.'));
    expect(within(keys).getByText('Shift Command Space')).toBeInTheDocument();
    await userEvent.click(within(keys).getByRole('button', { name: 'Change capture shortcut' }));
    await userEvent.keyboard('{Escape}');
    expect(within(keys).getByRole('button', { name: 'Change capture shortcut' })).toBeVisible();
  });
});

describe('Data retention', () => {
  afterEach(() => configureRetention(null));

  it.each(['desktop', 'phone'] as const)("opens from its row on %s and says what's kept and for how long, with no controls", async (layout) => {
    configureRetention({ scheduling: parsePeriod('P2Y'), closed: parsePeriod('P5Y'), deleted: parsePeriod('P30D') });
    await renderApp({ layout, initial: { area: 'settings', params: {} } });
    if (layout === 'phone') await userEvent.click(await screen.findByRole('button', { name: 'About' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Data retention' }));

    const page = within(await screen.findByRole('region', { name: 'Settings', hidden: false }));
    expect(await page.findByRole('heading', { level: 1, name: 'Data retention' })).toBeVisible();
    expect(page.getByText(/removed within a few days of each period/)).toBeVisible();
    expect(page.getByText('2 years after they end')).toBeVisible();
    expect(page.getByText('5 years after they\'re closed')).toBeVisible();
    expect(page.getByText('30 days after you delete them')).toBeVisible();
    expect(page.getByRole('heading', { level: 2, name: 'Kept until you delete it' })).toBeVisible();
    expect(page.getByText('Notes: kept until you delete them, even once what they belong to is done or gone.')).toBeVisible();
    expect(page.getByText('Photos and files on notes: kept with the note, and counted in your storage while kept.')).toBeVisible();
    // What's copied from Google goes with the connection, not when they delete it (docs/retention.md).
    expect(page.queryByText(/and your calendars\./)).toBeNull();
    expect(page.getByText('Google Calendar: the calendars and events copied from it, until you disconnect or remove access in Google.')).toBeVisible();
    expect(page.queryAllByRole('button').filter((b) => !/^Back/.test(b.getAttribute('aria-label') ?? ''))).toEqual([]);
    expect(page.queryAllByRole('textbox')).toEqual([]);
    expect(screen.getByRole('button', { name: 'Back to Settings' })).toBeVisible();
  });

  it("shows staging's minutes as they are", async () => {
    configureRetention({ scheduling: parsePeriod('PT10M'), closed: parsePeriod('PT20M'), deleted: parsePeriod('PT5M'), cleanup: parsePeriod('PT1M') });
    await renderScreen('settings', { params: { page: 'retention' } });
    expect(await screen.findByText('10 minutes after they end')).toBeVisible();
    expect(screen.getByText('20 minutes after they\'re closed')).toBeVisible();
    expect(screen.getByText('5 minutes after you delete them')).toBeVisible();
  });

  it('describes a period in words', () => {
    expect(describePeriod(parsePeriod('P1Y'))).toBe('1 year');
    expect(describePeriod(parsePeriod('P1W'))).toBe('7 days');
    expect(describePeriod(parsePeriod('PT1H30M'))).toBe('1 hour and 30 minutes');
    expect(describePeriod(parsePeriod('P1Y2M3DT4H'))).toBe('1 year, 2 months, 3 days and 4 hours');
  });
});

describe('Diagnostics', () => {
  it.each(['desktop', 'phone'] as const)('exports the diagnostic log on %s as a file named for today, holding what the log kept and nothing anyone wrote', async (layout) => {
    const t = await renderScreen('settings', {
      ...inGroup(layout, 'about'),
      seed: async (w) => {
        await w.create('task', { kind: 'inbox', title: 'Buy milk' });
      },
    });
    diagnosticLog.add('warn', 'sync', 'Sync failed: offline');
    await screen.findByRole('button', { name: 'Export diagnostic log' });
    const row = within(document.body);
    expect(row.getByText("This device's errors and syncs from the last 7 days.")).toBeVisible();
    // One line and the button: nothing that explains or reassures (docs/design.md, Words).
    expect(row.queryByText(/leaves out|looking into/)).toBeNull();
    await userEvent.click(row.getByRole('button', { name: 'Export diagnostic log' }));

    await waitFor(() => expect(t.platform.saved).toHaveLength(1));
    const [{ name, text }] = t.platform.saved as [{ name: string; text: string }];
    expect(name).toBe('multiscale-diagnostics-2026-11-02.json');
    const file = JSON.parse(text);
    expect(file).toMatchObject({ file: 'multiscale-diagnostic-log', records: { task: 1 }, sync: { outbox: { byType: { task: 1 } } } });
    expect(file.entries.at(-1)).toMatchObject({ level: 'warn', source: 'sync', message: 'Sync failed: offline' });
    expect(text).not.toContain('milk');
  });

  it('downloads the file where the platform has no other way to save it, as in a browser or the Mac app', async () => {
    const t = await renderScreen('settings');
    delete (t.platform as { saveFile?: unknown }).saveFile;
    const blobs: Blob[] = [];
    URL.createObjectURL = vi.fn((blob: Blob) => (blobs.push(blob), 'blob:diagnostics'));
    URL.revokeObjectURL = vi.fn();
    const clicked: HTMLAnchorElement[] = [];
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      clicked.push(this);
    });
    await userEvent.click(within(await screen.findByRole('region', { name: 'About' })).getByRole('button', { name: 'Export diagnostic log' }));
    await waitFor(() => expect(clicked).toHaveLength(1));
    click.mockRestore();
    expect(clicked[0]).toMatchObject({ href: 'blob:diagnostics', download: 'multiscale-diagnostics-2026-11-02.json' });
    expect(JSON.parse(await blobs[0]!.text())).toMatchObject({ file: 'multiscale-diagnostic-log' });
  });

  it("says when the file couldn't be saved", async () => {
    const t = await renderScreen('settings');
    Object.assign(t.platform, {
      saveFile: async () => {
        throw new Error('the share sheet is not there');
      },
    });
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await userEvent.click(within(await screen.findByRole('region', { name: 'About' })).getByRole('button', { name: 'Export diagnostic log' }));
    expect(await screen.findByText("Couldn't export the diagnostic log.")).toBeVisible();
    quiet.mockRestore();
  });
});
