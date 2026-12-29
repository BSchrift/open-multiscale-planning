import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { META, setMeta } from '../../../core/db';
import { CALENDAR_ID, getSettings, listRecords } from '../../../core/records';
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
    it('signs in, sets unavailable hours, then starts with a goal', async () => {
      const sync = fakeSync();
      const t = await renderScreen('setup', { layout, firstRun: true, sync });
      await syncState(t, null, 'sign_in_expired');
      expect(await heading('Welcome')).toBeVisible();
      await click('Sign in');
      expect(sync.signIn).toHaveBeenCalledOnce();

      await syncState(t, '2026-11-02T20:00:00Z', null);
      expect(await screen.findByText('Signed in')).toBeVisible();
      await click('Next');

      expect(await heading('Google Calendar')).toBeVisible();
      expect(screen.getByText('Step 2 of 4')).toBeVisible();
      await click('Skip');

      expect(await heading('Unavailable hours')).toBeVisible();
      const night = await screen.findByRole('group', { name: 'Unavailable, 10pm to 7am' });
      fireEvent.change(within(night).getByRole('slider', { name: 'To' }), { target: { value: '360' } });
      expect(await screen.findByRole('group', { name: 'Unavailable, 10pm to 6am' })).toBeVisible();
      await click('Next');

      expect(await heading('Start with one thing')).toBeVisible();
      expect(screen.getByRole('button', { name: 'Add goal' })).toBeDisabled();
      await userEvent.type(screen.getByRole('textbox'), 'Learn to bake bread');
      await click('Add goal');

      await waitFor(async () => expect((await getSettings(t.db)).setup_done_at).toBe('2026-11-02T20:00:00Z'));
      expect(await listRecords(t.db, 'objective')).toMatchObject([{ title: 'Learn to bake bread', state: 'active' }]);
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
    // Connecting needs a sign-in, so there's no calendar step.
    expect(await heading('Unavailable hours')).toHaveFocus();
    expect(screen.getByText('Step 2 of 3')).toBeVisible();
    // One text, which VoiceOver reads whole: WebKit on iOS gives each text node an element.
    expect(screen.getByText('Step 2 of 3').childNodes).toHaveLength(1);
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

  it.each(['desktop', 'phone'] as const)('says beside Sign in, on %s, that signing in agrees to the terms, with the site to link to', async (layout) => {
    const t = await renderScreen('setup', { layout, firstRun: true, sync: fakeSync(), siteUrl: 'https://www.example.com' });
    await syncState(t, null, 'sign_in_expired');
    expect((await screen.findByText(/^By signing in/)).textContent).toBe("By signing in, you agree to the terms and confirm you're 13 or older. Privacy policy");
    for (const [name, page] of [['terms', 'terms.html'], ['Privacy policy', 'privacy.html']]) {
      const link = screen.getByRole('link', { name });
      expect(link).toHaveAttribute('href', `https://www.example.com/${page}`);
      expect(link).toHaveAttribute('target', '_blank');
    }
    await syncState(t, '2026-11-02T20:00:00Z', null);
    expect(await screen.findByText('Signed in')).toBeVisible();
    expect(screen.queryByText(/^By signing in/)).toBeNull();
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

  it('connects Google Calendar, and moves on once the connection arrives', async () => {
    const sync = fakeSync();
    const t = await renderScreen('setup', { firstRun: true, sync });
    await syncState(t, '2026-11-02T20:00:00Z', null);
    await click('Next');
    expect(await heading('Google Calendar')).toHaveFocus();
    await click('Connect');
    expect(sync.connectCalendar).toHaveBeenCalledOnce();

    await act(() => t.write((w) => w.create('calendar', { connected: true }, CALENDAR_ID)));
    expect(await heading('Unavailable hours')).toBeVisible();
    expect(screen.getByText('Step 2 of 3')).toBeVisible();
  });

  it('skips the calendar step when it is already connected', async () => {
    const t = await renderScreen('setup', { firstRun: true, sync: fakeSync(), seed: (w) => w.create('calendar', { connected: true }, CALENDAR_ID) });
    await syncState(t, '2026-11-02T20:00:00Z', null);
    await click('Next');
    expect(await heading('Unavailable hours')).toBeVisible();
  });

  it('a capture goes to the Inbox', async () => {
    const before = [timesReached('app.setup.finished'), timesReached('app.task.first')];
    const t = await renderScreen('setup', { firstRun: true });
    await click('Next');
    await click('Next');
    await userEvent.type(await screen.findByRole('textbox'), 'Paint the fence');
    await click('Capture');
    await waitFor(async () => expect((await getSettings(t.db)).setup_done_at).toBeTruthy());
    expect(await listRecords(t.db, 'task')).toMatchObject([{ kind: 'inbox', title: 'Paint the fence' }]);
    expect(await listRecords(t.db, 'objective')).toHaveLength(0);
    // Both milestones, each once.
    await waitFor(() => expect(timesReached('app.setup.finished') - before[0]!).toBe(1));
    expect(timesReached('app.task.first') - before[1]!).toBe(1);
  });

  it('keeps a pasted capture to a length that syncs, as the capture field does', async () => {
    const t = await renderScreen('setup', { firstRun: true });
    await click('Next');
    await click('Next');
    await userEvent.click(await screen.findByRole('textbox'));
    await userEvent.paste('word '.repeat(1000));
    await click('Capture');
    await waitFor(async () => expect(await listRecords(t.db, 'task')).toMatchObject([{ title: 'word '.repeat(400).trim() }]));
  });

  it('Enter in the field adds it as a goal', async () => {
    const t = await renderScreen('setup', { firstRun: true });
    await click('Next');
    await click('Next');
    await userEvent.type(await screen.findByRole('textbox'), 'Learn to bake bread{Enter}');
    await waitFor(async () => expect(await listRecords(t.db, 'objective')).toHaveLength(1));
  });

  it('skipping the last step finishes with nothing added, and the app opens', async () => {
    const t = await renderApp({ firstRun: true });
    await click('Next');
    await click('Next');
    await click('Skip');
    expect(await screen.findByRole('navigation', { name: 'Main' })).toBeVisible();
    expect((await getSettings(t.db)).setup_done_at).toBeTruthy();
    expect(await listRecords(t.db, 'objective')).toHaveLength(0);
    // Today, as it draws, makes the task to plan the first stretch. Nothing else is there.
    expect((await listRecords(t.db, 'task')).filter((task) => task.kind !== 'planning')).toHaveLength(0);
  });
});
