import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { META, setMeta } from '../../../core/db';
import { CALENDAR_ID, getSettings, listRecords, transact, updateSettings } from '../../../core/records';
import { fakeSync, renderApp, renderScreen, timesReached } from '../../app/testing';
import type { Harness } from '../../app/testing';

afterEach(cleanup);

async function syncState(t: Harness, at: string | null, error: string | null) {
  await act(async () => {
    if (at) await setMeta(t.db, META.lastSyncAt, at);
    if (error) await setMeta(t.db, META.lastSyncError, error);
    else await t.db.run('DELETE FROM meta WHERE key = :key', { key: META.lastSyncError });
    t.db.notifyChanged({ source: 'remote' });
  });
}

const heading = (name: string) => screen.findByRole('heading', { level: 1, name });
const click = async (name: string) => userEvent.click(await screen.findByRole('button', { name }));

describe('first-run setup', () => {
  describe.each(['desktop', 'phone'] as const)('on %s', (layout) => {
    it('signs in, says what the week has in it already, then plans from what is on their mind', async () => {
      const sync = fakeSync();
      const t = await renderScreen('setup', { layout, firstRun: true, sync });
      await syncState(t, null, 'sign_in_expired');
      expect(await heading('Welcome')).toBeVisible();
      expect(screen.getByText('Step 1 of 3')).toBeVisible();
      await click('Sign in');
      expect(sync.signIn).toHaveBeenCalledOnce();

      await syncState(t, '2026-11-02T20:00:00Z', null);
      expect(await screen.findByText('Signed in')).toBeVisible();
      await click('Next');

      expect(await heading('Calendar and hours')).toHaveFocus();
      expect(screen.getByText('Step 2 of 3')).toBeVisible();
      // Today's own card waits until next week, and nothing in setup asks again.
      await click('Skip for now');
      expect(screen.queryByRole('button', { name: 'Connect' })).toBeNull();
      expect(JSON.parse(localStorage.getItem('multiscale.today.skippedCalendar')!)).toBe('2026-11-02');
      const night = await screen.findByRole('group', { name: 'Unavailable, 10pm to 7am' });
      fireEvent.change(within(night).getByRole('slider', { name: 'To' }), { target: { value: '360' } });
      expect(await screen.findByRole('group', { name: 'Unavailable, 10pm to 6am' })).toBeVisible();
      await click('Continue');

      expect(await heading("What's on your mind?")).toBeVisible();
      expect(screen.getByText('Step 3 of 3')).toBeVisible();
      expect(screen.getByRole('button', { name: 'Start planning' })).toBeDisabled();
      await userEvent.type(screen.getByRole('textbox'), 'Learn to bake bread{Enter}Buy flour');
      await click('Start planning');

      await waitFor(async () => expect((await getSettings(t.db)).setup_done_at).toBe('2026-11-02T20:00:00Z'));
      expect((await listRecords(t.db, 'task')).map((x) => x.title)).toEqual(['Learn to bake bread', 'Buy flour']);
      expect((await getSettings(t.db)).availability[0]).toMatchObject({ from: 22 * 60, to: 6 * 60 });
    });
  });

  it('after its account was deleted, a device starts over here and says so', async () => {
    const t = await renderScreen('setup', { firstRun: true, sync: fakeSync() });
    await syncState(t, null, 'account_deleted');
    expect(await screen.findByText('Your account and its data were deleted, from Multiscale and from this device.')).toHaveAttribute('role', 'status');
    expect(screen.getByRole('button', { name: 'Sign in' })).toBeVisible();
  });

  it('can skip sign-in, and go back a step', async () => {
    await renderScreen('setup', { firstRun: true, sync: fakeSync() });
    await click('Skip');
    expect(await heading('Calendar and hours')).toHaveFocus();
    // Connecting needs a sign-in, so there are the hours alone.
    expect(screen.queryByText('Google Calendar')).toBeNull();
    // One text, which VoiceOver reads whole: WebKit on iOS gives each text node an element.
    expect(screen.getByText('Step 2 of 3').childNodes).toHaveLength(1);
    await click('Continue');
    expect(await heading("What's on your mind?")).toBeVisible();
    await click('Back');
    await click('Back');
    expect(await heading('Welcome')).toBeVisible();
  });

  it('shows sign-in finishing, not the sign-in button, once it comes back from the browser', async () => {
    const t = await renderScreen('setup', { firstRun: true, sync: fakeSync() });
    await syncState(t, null, 'sign_in_expired');
    await act(async () => {
      await setMeta(t.db, META.signingIn, '1');
      t.db.notifyChanged({ source: 'remote' });
    });
    expect((await screen.findByText('Signing in…')).closest('[role=status]')).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Sign in' })).toBeNull();
    await act(async () => {
      await t.db.run('DELETE FROM meta WHERE key = :key', { key: META.signingIn });
      t.db.notifyChanged({ source: 'remote' });
    });
    expect(await screen.findByRole('button', { name: 'Sign in' })).toBeVisible();
  });

  it("can't skip sign-in in the web app, whose data would stay in one browser", async () => {
    vi.stubEnv('DEV', false);
    try {
      const t = await renderScreen('setup', { kind: 'web', firstRun: true, sync: fakeSync() });
      await syncState(t, null, 'sign_in_expired');
      expect(await screen.findByRole('button', { name: 'Sign in' })).toBeVisible();
      expect(screen.queryByRole('button', { name: 'Skip' })).toBeNull();
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('connects Google Calendar, and is there with it connected after the page has gone to Google and come back', async () => {
    const sync = fakeSync();
    const t = await renderScreen('setup', { firstRun: true, sync });
    await syncState(t, '2026-11-02T20:00:00Z', null);
    await click('Next');
    await click('Continue');
    await userEvent.type(await screen.findByRole('textbox'), 'Paint the fence{Enter}Call Sam');
    await click('Back');
    await click('Connect');
    expect(sync.connectCalendar).toHaveBeenCalledOnce();
    cleanup();

    // The page loads again, as on the way back from Google.
    const again = await renderScreen('setup', { firstRun: true, sync: fakeSync(), seed: (w) => w.create('calendar', { connected: true }, CALENDAR_ID) });
    await syncState(again, '2026-11-02T20:00:00Z', null);
    expect(await heading('Calendar and hours')).toBeVisible();
    expect(screen.getByText('Connected')).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Connect' })).toBeNull();
    await click('Continue');
    expect(await screen.findByText('Paint the fence')).toBeVisible();
    expect(screen.getByRole('textbox')).toHaveValue('Call Sam');
    await click('Start planning');
    await waitFor(async () => expect(await listRecords(again.db, 'task')).toHaveLength(2));
  });

  it('counts setup finished and a first task, each once', async () => {
    const before = [timesReached('app.setup.finished'), timesReached('app.task.first')];
    const t = await renderScreen('setup', { firstRun: true });
    await click('Next');
    await click('Continue');
    await userEvent.type(await screen.findByRole('textbox'), 'Paint the fence{Enter}Call Sam{Enter}');
    await click('Start planning');
    await waitFor(async () => expect(await listRecords(t.db, 'task')).toHaveLength(2));
    await waitFor(() => expect(timesReached('app.setup.finished') - before[0]!).toBe(1));
    expect(timesReached('app.task.first') - before[1]!).toBe(1);
  });

  it('keeps a pasted capture to a length that syncs, as the capture field does', async () => {
    const t = await renderScreen('setup', { firstRun: true });
    await click('Next');
    await click('Continue');
    await userEvent.click(await screen.findByRole('textbox'));
    await userEvent.paste('word '.repeat(1000));
    await click('Start planning');
    await waitFor(async () => expect(await listRecords(t.db, 'task')).toMatchObject([{ title: 'word '.repeat(400).trim() }]));
  });

  /** On What's on your mind?, with one thing added and another still in the field. */
  async function typed() {
    await click('Next');
    await click('Continue');
    await userEvent.type(await screen.findByRole('textbox'), 'Paint the fence{Enter}Call the plumber');
  }
  const inbox = async (t: Harness) => (await listRecords(t.db, 'task')).filter((x) => x.kind === 'inbox').map((x) => x.title);
  const kept = () => ['at', 'items', 'typed'].filter((key) => localStorage.getItem(`multiscale.setup.${key}`) !== null);

  it.each(['Start planning', 'Skip', 'Set up goals myself'])('puts what was typed in the Inbox when they leave by %s, and keeps no other copy', async (name) => {
    const t = await renderApp({ firstRun: true });
    await typed();
    await click(name);
    await waitFor(async () => expect((await getSettings(t.db)).setup_done_at).toBeTruthy());
    expect(await inbox(t)).toEqual(['Paint the fence', 'Call the plumber']);
    await waitFor(() => expect(kept()).toEqual([]));
  });

  it("keeps what was typed when it can't be saved, to try again", async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const t = await renderApp({ firstRun: true });
    await typed();
    const failing = vi.spyOn(t.db, 'transaction').mockRejectedValueOnce(new Error('disk full'));
    await click('Start planning');
    expect(await screen.findByText("Couldn't save that. Try again.")).toBeVisible();
    failing.mockRestore();
    expect(screen.getByText('Paint the fence')).toBeVisible();
    expect(screen.getByText('Call the plumber')).toBeVisible();
    // Nothing's gone from the page's own store either, where a reload would find it.
    expect(localStorage.getItem('multiscale.setup.items')).toContain('Call the plumber');
    expect(await inbox(t)).toEqual([]);
    await click('Start planning');
    await waitFor(async () => expect(await inbox(t)).toEqual(['Paint the fence', 'Call the plumber']));
  });

  it('goes on to planning with what was typed where the browser lets nothing be stored', async () => {
    const refused = () => {
      throw new DOMException('refused', 'SecurityError');
    };
    for (const store of [localStorage, sessionStorage]) for (const name of ['getItem', 'setItem', 'removeItem'] as const) vi.spyOn(store, name).mockImplementation(refused);
    const t = await renderApp({ firstRun: true });
    await typed();
    await click('Start planning');
    expect(await screen.findByRole('button', { name: 'Process 2 items' })).toBeVisible();
    expect(await inbox(t)).toEqual(['Paint the fence', 'Call the plumber']);
    vi.restoreAllMocks();
  });

  it('makes one of each when the page loads again between saving and forgetting them', async () => {
    const id = '019a4000-0000-7000-8000-000000000001';
    localStorage.setItem('multiscale.setup.items', JSON.stringify([{ id, text: 'Paint the fence' }]));
    const t = await renderApp({ seed: (w) => w.create('task', { kind: 'inbox', title: 'Paint the fence', done_at: '2026-11-02T20:00:00Z' }, id) });
    await waitFor(() => expect(kept()).toEqual([]));
    // Done with since, it stays as it is.
    expect((await listRecords(t.db, 'task')).filter((x) => x.title === 'Paint the fence')).toMatchObject([{ id, done_at: '2026-11-02T20:00:00Z' }]);
  });

  it('keeps what was typed when signing in brings an account that was set up before', async () => {
    const t = await renderApp({ firstRun: true });
    await typed();
    await act(async () => {
      await transact(t.db, t.clock, async (w) => void (await updateSettings(w, { setup_done_at: '2026-01-01T00:00:00Z' })));
    });
    expect(await screen.findByRole('navigation', { name: 'Main' })).toBeVisible();
    await waitFor(async () => expect(await inbox(t)).toEqual(['Paint the fence', 'Call the plumber']));
    await waitFor(() => expect(kept()).toEqual([]));
  });

  it('skipping the last step finishes with nothing added, and the app opens', async () => {
    const t = await renderApp({ firstRun: true });
    await click('Next');
    await click('Continue');
    await click('Skip');
    await waitFor(async () => expect((await getSettings(t.db)).setup_done_at).toBeTruthy());
    expect((await listRecords(t.db, 'task')).filter((x) => x.kind === 'inbox')).toEqual([]);
    expect(await screen.findByRole('navigation', { name: 'Main' })).toBeVisible();
  });
});
