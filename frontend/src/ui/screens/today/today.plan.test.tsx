import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { META, setMeta } from '../../../core/db';
import { CALENDAR_ID, getRecord, listRecords, outcomeId, setWeekPick, weekPlanId } from '../../../core/records';
import type { Writer } from '../../../core/records';
import type { AppSync } from '../../../core/syncRunner';
import { holdDown, renderScreen } from '../../app/testing';
import type { Harness, HarnessOptions } from '../../app/testing';
import { noFiles } from '../../../core/sync-testing';
import { ZONE, DAY, at, NOW, task, block, open, dialog, taskPopup, dinner } from './today-testing';

afterEach(cleanup);

describe('a conflict with the calendar', () => {
  const day = async (w: Writer) => {
    await dinner(w);
    await task(w, 't1', 'Write the report');
    await block(w, 'b1', 't1', '16:00', '17:00');
    await w.create('task', { kind: 'one_off', title: 'Paint the fence' }, 't2');
    await block(w, 'b2', 't2', '17:00', '17:30');
  };

  it('previews shifting the rest of today, applies it, and undoes it', async () => {
    const t = await open(day);
    expect(await screen.findByText('Write the report conflicts with Quiz night.')).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: 'Shift rest of today' }));
    const panel = screen.getByRole('region', { name: 'Shift rest of today' });
    const rows = within(panel).getAllByRole('listitem');
    expect(rows.map((r) => r.textContent)).toEqual(['Write the report4pm to 5pm now 4:30pm to 5:30pm', 'Paint the fence5pm to 5:30pm now 5:30pm to 6pm']);
    expect((await getRecord(t.db, 'time_block', 'b1'))?.start).toBe(at('16:00'));
    await userEvent.click(within(panel).getByRole('button', { name: 'Apply' }));
    expect(await screen.findByText('Rest of today shifted. Time blocks calendar will update.')).toBeVisible();
    expect(await getRecord(t.db, 'time_block', 'b2')).toMatchObject({ start: at('17:30'), end: at('18:00') });
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(async () => expect((await getRecord(t.db, 'time_block', 'b2'))?.start).toBe(at('17:00')));
  });

  it('labels the clash on the timeline, with the event drawn apart', async () => {
    await open(day);
    expect(await screen.findByRole('button', { name: 'Write the report, 4pm to 5pm, Project. Conflicts with Quiz night.' })).toBeVisible();
    expect(screen.getByText('Quiz night')).toBeVisible();
  });

  it('Edit opens this week ready to change', async () => {
    const t = await open(day);
    await userEvent.click(await screen.findByRole('button', { name: 'Shift rest of today' }));
    await userEvent.click(within(screen.getByRole('region', { name: 'Shift rest of today' })).getByRole('button', { name: 'Edit' }));
    expect(t.nav().route).toMatchObject({ area: 'week', params: { edit: 'this' } });
  });

  it('on phone is a warning with the same repair', async () => {
    await open(day, { layout: 'phone' });
    expect(await screen.findByText('Scheduling conflict')).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: 'Shift rest of today' }));
    expect(screen.getByRole('region', { name: 'Shift rest of today' })).toBeVisible();
  });

  describe.each(['desktop', 'phone'] as const)('dismissed on %s', (layout) => {
    it('goes, changing nothing in the plan, with focus on Undo, which shows it again', async () => {
      const t = await open(day, { layout });
      await userEvent.click(await screen.findByRole('button', { name: 'Shift rest of today' }));
      await userEvent.click(screen.getByRole('button', { name: 'Dismiss: Scheduling conflict' }));
      expect(await screen.findByText('Dismissed the conflict with Quiz night.')).toBeVisible();
      expect(screen.queryByText('Scheduling conflict')).toBeNull();
      expect(screen.queryByRole('region', { name: 'Shift rest of today' })).toBeNull();
      // The button has gone with its row, so focus goes to Undo rather than the page.
      expect(screen.getByRole('button', { name: 'Undo' })).toHaveFocus();
      expect(await getRecord(t.db, 'time_block', 'b1')).toMatchObject({ start: at('16:00'), end: at('17:00') });
      expect(await getRecord(t.db, 'time_block', 'b2')).toMatchObject({ start: at('17:00'), end: at('17:30') });
      await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
      expect(await screen.findByText('Write the report conflicts with Quiz night.')).toBeVisible();
      // Its preview was closed with it, and stays closed. Undo goes with its toast, so focus goes back to Dismiss.
      expect(screen.queryByRole('region', { name: 'Shift rest of today' })).toBeNull();
      await waitFor(() => expect(screen.getByRole('button', { name: 'Dismiss: Scheduling conflict' })).toHaveFocus());
    });

    it('leaves a later conflict showing, whose preview keeps the dismissed one where it is', async () => {
      const t = await open(
        async (w) => {
          await day(w);
          await w.set('calendar', CALENDAR_ID, {
            events: [
              { id: 'e1', calendar: 'g1', title: 'Quiz night', start: at('16:00'), end: at('16:30') },
              { id: 'e2', calendar: 'g1', title: 'Dinner', start: at('17:00'), end: at('17:15') },
            ],
          });
        },
        { layout },
      );
      await userEvent.click(await screen.findByRole('button', { name: 'Dismiss: Scheduling conflict' }));
      expect(await screen.findByText('Paint the fence conflicts with Dinner.')).toBeVisible();
      await userEvent.click(screen.getByRole('button', { name: 'Shift rest of today' }));
      const rows = within(screen.getByRole('region', { name: 'Shift rest of today' })).getAllByRole('listitem');
      expect(rows.map((r) => r.textContent)).toEqual(['Paint the fence5pm to 5:30pm now 5:15pm to 5:45pm']);
      // Both dismissed, neither shows; Undo brings back only the last.
      await userEvent.click(screen.getByRole('button', { name: 'Dismiss: Scheduling conflict' }));
      expect(await screen.findByText('Dismissed the conflict with Dinner.')).toBeVisible();
      expect(screen.queryByText('Scheduling conflict')).toBeNull();
      await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
      expect(await screen.findByText('Paint the fence conflicts with Dinner.')).toBeVisible();
      expect(await getRecord(t.db, 'time_block', 'b1')).toMatchObject({ start: at('16:00'), end: at('17:00') });
    });

    it('stays dismissed on this device when Today opens again, until the conflict changes', async () => {
      await open(day, { layout });
      await userEvent.click(await screen.findByRole('button', { name: 'Dismiss: Scheduling conflict' }));
      expect(await screen.findByText('Dismissed the conflict with Quiz night.')).toBeVisible();
      cleanup();
      const t = await open(day, { layout });
      expect((await screen.findAllByText('Write the report'))[0]).toBeVisible();
      expect(screen.queryByText('Scheduling conflict')).toBeNull();
      // Quiz night moved is a new conflict, so it shows.
      await t.write((w) => w.set('calendar', CALENDAR_ID, { events: [{ id: 'e1', calendar: 'g1', title: 'Quiz night', start: at('16:15'), end: at('16:45') }] }));
      expect(await screen.findByText('Write the report conflicts with Quiz night.')).toBeVisible();
    });
  });
});

describe('Needs a new time', () => {
  const missed = (answered: string) => async (w: Writer) => {
    await task(w, 't3', 'Rake the leaves', { estimate_min: 60 });
    await w.create('time_block', { task_id: 't3', start: at('10:00', '2026-11-01'), end: at('11:00', '2026-11-01'), tz: ZONE }, 'old');
    await w.create('block_outcome', { result: 'not', answered_at: answered }, outcomeId('old'));
  };

  it("a row's name opens the task's popup", async () => {
    await open(missed(at('09:00')));
    await userEvent.click(await screen.findByRole('button', { name: 'Review' }));
    await userEvent.click(within(screen.getByRole('region', { name: 'Needs a new time' })).getByRole('button', { name: 'Rake the leaves' }));
    await taskPopup('Rake the leaves');
  });

  it('offers the best open time, and placing it clears the row', async () => {
    const t = await open(missed(at('09:00')));
    expect(await screen.findByText("1 task that didn't get done. Choose when it suits you.")).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: 'Review' }));
    const panel = screen.getByRole('region', { name: 'Needs a new time' });
    expect(within(panel).getByText('Not done Nov 1')).toBeVisible();
    const place = await within(panel).findByRole('button', { name: /^Place Rake the leaves/ });
    await userEvent.click(place);
    expect(await screen.findByText(/^Placed Rake the leaves, /)).toBeVisible();
    const blocks = (await listRecords(t.db, 'time_block')).filter((b) => b.task_id === 't3' && b.id !== 'old');
    expect(blocks).toHaveLength(1);
    expect(await within(panel).findByText('Nothing needs a new time.')).toBeVisible();
  });

  it('placing raises an estimate the time no longer fits, as placing on Week does, and Undo takes both back', async () => {
    const t = await open(async (w) => {
      await missed(at('09:00'))(w);
      await w.set('task', 't3', { estimate_min: 30 });
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Review' }));
    const panel = screen.getByRole('region', { name: 'Needs a new time' });
    await userEvent.click(await within(panel).findByRole('button', { name: /^Place Rake the leaves/ }));
    expect(await screen.findByText(/^Placed Rake the leaves, /)).toBeVisible();
    const placed = async () => (await listRecords(t.db, 'time_block')).filter((b) => b.task_id === 't3' && b.id !== 'old');
    expect(await placed()).toHaveLength(1);
    expect((await getRecord(t.db, 'task', 't3'))?.estimate_min).toBe(60);
    // The row and its button have gone, so focus goes to Undo rather than the page.
    expect(screen.getByRole('button', { name: 'Undo' })).toHaveFocus();
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(async () => expect(await placed()).toEqual([]));
    expect((await getRecord(t.db, 'task', 't3'))?.estimate_min).toBe(30);
    expect(await within(panel).findByRole('button', { name: /^Place Rake the leaves/ })).toBeVisible();
  });

  it("offers a time before the task's milestone is due, not just the emptiest day", async () => {
    await open(async (w) => {
      await w.create('project', { title: 'Learn to bake bread', state: 'active', start: '2026-10-01', end: '2026-12-31' }, 'p');
      await w.create('milestone', { project_id: 'p', title: 'A starter that rises', due: '2026-11-05' }, 'm');
      await missed(at('09:00'))(w);
      await w.set('task', 't3', { milestone_id: 'm' });
      // The days up to the due date are fuller, so the emptiest day is after it.
      for (const date of ['2026-11-02', '2026-11-03', '2026-11-04', '2026-11-05']) {
        await w.create('time_block', { task_id: 't1', start: at('16:00', date), end: at('17:00', date), tz: ZONE });
      }
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Review' }));
    const panel = screen.getByRole('region', { name: 'Needs a new time' });
    expect(await within(panel).findByRole('button', { name: /^Place Rake the leaves, \w+ Nov [2-5],/ })).toBeVisible();
  });

  it('asks Still want this? about work passed over at the last planning, with no Someday', async () => {
    const t = await open(missed(at('10:00', '2026-11-01')));
    await userEvent.click(await screen.findByRole('button', { name: 'Review' }));
    const panel = screen.getByRole('region', { name: 'Needs a new time' });
    expect(within(panel).getByText('Still want this?')).toBeVisible();
    expect(within(panel).queryByRole('button', { name: /Someday/ })).toBeNull();
    await userEvent.click(within(panel).getByRole('button', { name: 'Keep Rake the leaves' }));
    expect(await within(panel).findByRole('button', { name: /^Place Rake the leaves/ })).toBeVisible();
    expect(screen.getByText('Kept Rake the leaves.')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Undo' })).toHaveFocus();
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    expect(await within(panel).findByText('Still want this?')).toBeVisible();
    expect((await getRecord(t.db, 'block_outcome', outcomeId('old')))?.answered_at).toBe(at('10:00', '2026-11-01'));
    await userEvent.click(within(panel).getByRole('button', { name: 'Keep Rake the leaves' }));
    expect(await within(panel).findByRole('button', { name: /^Place Rake the leaves/ })).toBeVisible();
    await userEvent.click(within(panel).getByRole('button', { name: 'Drop Rake the leaves' }));
    // Dropped, not deleted: it stays in history, as Drop in planning keeps it.
    await waitFor(async () => expect((await getRecord(t.db, 'task', 't3'))?.cancelled_at).toBe(NOW));
    expect((await getRecord(t.db, 'task', 't3'))?.deleted_at).toBeUndefined();
    expect(await screen.findByText('Dropped Rake the leaves.')).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(async () => expect((await getRecord(t.db, 'task', 't3'))?.cancelled_at).toBeNull());
  });

  const weekly = { type: 'recurring', every: 1, unit: 'week', anchor: '2026-10-05' } as const;
  const repeating = async (w: Writer) => {
    await w.create('task', { kind: 'one_off', title: 'Water the plants', estimate_min: 30, schedule: weekly, next_due: '2026-11-09' }, 'r');
    await w.create('time_block', { task_id: 'r', start: at('10:00', '2026-11-01'), end: at('10:30', '2026-11-01'), tz: ZONE }, 'missed');
    await w.create('block_outcome', { result: 'not', answered_at: at('09:00') }, outcomeId('missed'));
  };

  for (const layout of ['desktop', 'phone'] as const) {
    it(`on ${layout}, Drop on a repeating one off drops just this missed time, and Undo brings it back`, async () => {
      const t = await open(repeating, { layout });
      // On phone it waits in the sheet the strip's footer opens, with what else is waiting for a time.
      await userEvent.click(await screen.findByRole('button', { name: layout === 'phone' ? /^\d+ to schedule/ : 'Review' }));
      const panel = layout === 'phone' ? within(await dialog('To schedule')).getByRole('region', { name: 'Needs a new time' }) : screen.getByRole('region', { name: 'Needs a new time' });
      (await within(panel).findByRole('button', { name: 'Drop Water the plants' })).focus();
      await userEvent.keyboard('{Enter}');
      // On phone the section goes from the sheet once nothing in it needs a new time.
      if (layout === 'phone') await waitFor(() => expect(screen.queryByRole('region', { name: 'Needs a new time' })).toBeNull());
      else expect(await within(panel).findByText('Nothing needs a new time.')).toBeVisible();
      // The row and its button have gone, so focus goes to Undo rather than the page.
      expect(screen.getByRole('button', { name: 'Undo' })).toHaveFocus();
      const task = await getRecord(t.db, 'task', 'r');
      expect(task?.deleted_at).toBeUndefined();
      expect(task?.schedule).toEqual(weekly);
      expect(await getRecord(t.db, 'block_outcome', outcomeId('missed'))).toMatchObject({ result: 'not', answered_at: at('09:00') });

      await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
      expect(await screen.findByRole('button', { name: 'Drop Water the plants' })).toBeVisible();
    });
  }
});

describe('when the week is not planned', () => {
  const unplanned = (seed: (w: Writer) => Promise<unknown>, options: HarnessOptions = {}) =>
    renderScreen('today', { now: NOW, zone: ZONE, ...options, seed });
  const work = async (w: Writer) => {
    await w.create('project', { title: 'Learn to bake bread', state: 'active', start: '2026-10-01', end: '2026-12-31' }, 'p');
    await task(w, 't1', 'Write the report', { estimate_min: 60 });
    await w.create('task', { kind: 'one_off', title: 'Paint the fence', estimate_min: 30 }, 't2');
    await w.create('task', { kind: 'inbox', title: 'Rake the leaves' }, 't3');
  };

  it('opens on a prompt to plan, which opens the planning flow', async () => {
    const t = await unplanned(work);
    expect(await screen.findByRole('heading', { name: 'Plan your week' })).toBeVisible();
    expect(screen.getByText("This week isn't planned yet. About 30m.")).toBeVisible();
    expect(screen.getByText(/1 in your Inbox/)).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: 'Start planning' }));
    expect(t.nav().flow?.area).toBe('planning');
  });

  it('still asks about a block that has ended', async () => {
    await unplanned(async (w) => {
      await work(w);
      await block(w, 'b1', 't1', '12:00', '13:00');
    });
    expect(await screen.findByRole('heading', { name: 'Plan your week' })).toBeVisible();
    expect(await dialog('Block ended')).toBeVisible();
  });

  // The prompt shows on every tab, so one that comes back as planning is skipped takes the key or tap meant for another
  // screen: the deployed clean-up's Enter on a block's × on Week went to it.
  it('keeps a question put away for the session put away once planning is skipped', async () => {
    await unplanned(async (w) => {
      await work(w);
      await block(w, 'b1', 't1', '12:00', '13:00');
    });
    await userEvent.click(within(await dialog('Block ended')).getByRole('button', { name: 'Answer later' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await userEvent.click(screen.getByRole('button', { name: 'Skip planning this week' }));
    expect(await screen.findByText("This week isn't planned")).toBeVisible();
    expect(screen.queryByRole('dialog')).toBeNull();
    // Still there to answer, from the day's Review row.
    await userEvent.click(await screen.findByRole('button', { name: 'Review' }));
    expect(await dialog('Block ended')).toBeVisible();
  });

  it('can be skipped, leaving a banner and what to do next, and Start puts it on the clock', async () => {
    const t = await unplanned(work);
    await userEvent.click(await screen.findByRole('button', { name: 'Skip planning this week' }));
    expect(await screen.findByText("This week isn't planned")).toBeVisible();
    const next = screen.getByRole('region', { name: 'Next up' });
    expect(within(next).getByText('Paint the fence')).toBeVisible();
    await userEvent.click(within(next).getByRole('button', { name: 'Start Paint the fence' }));
    const now = await screen.findByRole('region', { name: 'Current block' });
    expect(await within(now).findByText('Now, 2pm to 2:30pm')).toBeVisible();
    expect((await listRecords(t.db, 'time_block'))[0]).toMatchObject({ task_id: 't2', start: NOW, started_at: NOW });
  });

  it("Next up's task names open the task's popup", async () => {
    await unplanned(work);
    await userEvent.click(await screen.findByRole('button', { name: 'Skip planning this week' }));
    await userEvent.click(within(await screen.findByRole('region', { name: 'Next up' })).getByRole('button', { name: 'Paint the fence' }));
    await taskPopup('Paint the fence');
  });

  it('after time away, welcomes you back, returns missed blocks, and asks for one thing', async () => {
    const t = await unplanned(async (w) => {
      await work(w);
      await w.create('time_block', { task_id: 't1', start: at('10:00', '2026-10-22'), end: at('11:00', '2026-10-22'), tz: ZONE }, 'gone');
    });
    expect(await screen.findByRole('heading', { name: 'Welcome back' })).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: 'Return them and continue' }));
    expect(await screen.findByRole('heading', { name: 'Pick one thing for today' })).toBeVisible();
    expect((await getRecord(t.db, 'time_block', 'gone'))?.cancelled).toBe(true);
    await userEvent.click(screen.getByRole('button', { name: /^Write the report/ }));
    const next = await screen.findByRole('region', { name: 'Next up' });
    expect(within(next).getAllByText(/Write the report|Your pick for today/).map((e) => e.textContent)).toEqual(['Write the report', 'Your pick for today']);
  });

  const monthly = { plan_cadence: { every: 1, unit: 'months' as const, anchor: '2026-10-08' }, plan_stretch: { last_planned: '2026-10-08' } };

  // The stretch's planning row replaces the alert these asked with; planning-task.test.tsx in plan/ covers the row.
  it('offers to plan the next stretch when it is due, as a row with its dates', async () => {
    await open(async (w) => {
      await w.create('settings', monthly, 'settings');
    });
    const row = await screen.findByRole('region', { name: 'Plan the next stretch' });
    expect(within(row).getByText(/Nov 8 to Dec 7 · About 45m/)).toBeVisible();
  });

  it.each(['desktop', 'phone'] as const)('never planned, offers a first plan of the stretch under way, on %s', async (layout) => {
    await open(async () => undefined, { layout });
    expect(within(await screen.findByRole('region', { name: 'Plan your first stretch' })).getByText(/Ends Dec 31 · About 1h/)).toBeVisible();
  });

  it.each(['desktop', 'phone'] as const)('never planned, offers a first plan of this stretch instead, on %s', async (layout) => {
    await open((w) => w.create('settings', { plan_cadence: monthly.plan_cadence }, 'settings'), { layout });
    expect(within(await screen.findByRole('region', { name: 'Plan your first stretch' })).getByText('Ends Nov 7 · About 1h')).toBeVisible();
    expect(screen.queryByRole('region', { name: 'Plan the next stretch' })).toBeNull();
  });
});

describe('Google Calendar', () => {
  const fakeSync = () =>
    ({
      signIn: vi.fn(async () => undefined),
      signOut: vi.fn(async () => undefined),
      syncNow: vi.fn(async () => undefined),
      settled: vi.fn(async () => undefined),
      syncing: () => false,
      onSyncing: () => () => {},
      connectCalendar: vi.fn(async () => undefined),
      refreshCalendar: vi.fn(async () => undefined),
      disconnectCalendar: vi.fn(async () => undefined),
      stop: vi.fn(),
      email: vi.fn(async () => null),
      eraseAndSignIn: vi.fn(async () => undefined),
      signedInAt: vi.fn(async (): Promise<number | null> => null),
      exportData: vi.fn(async () => 'https://files.example.test/export.zip'),
      deletionTarget: vi.fn(async () => ({ sameAccount: true, email: 'reader@example.com' as string | null })),
      deleteAccount: vi.fn(async (): Promise<'deleted' | 'sign_in_again' | 'wrong_account'> => 'deleted'),
      files: noFiles(),
    }) satisfies AppSync;
  const signIn = (t: Harness) =>
    act(async () => {
      await setMeta(t.db, META.lastSyncAt, NOW);
      t.db.notifyChanged({ source: 'remote' });
    });
  afterEach(() => localStorage.clear());

  it('on desktop, asks to connect it once signed in, and Connect opens Google', async () => {
    const sync = fakeSync();
    const t = await open(async () => undefined, { sync });
    await signIn(t);
    expect(await screen.findByText('Connect Google Calendar')).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: 'Connect' }));
    expect(sync.connectCalendar).toHaveBeenCalledOnce();
  });

  it("on phone, it waits in the waiting row's sheet, where Connect opens Google, and × puts it away for the week", async () => {
    const sync = fakeSync();
    const t = await open(async () => undefined, { layout: 'phone', sync });
    await signIn(t);
    await userEvent.click(await screen.findByRole('button', { name: 'Connect Google Calendar' }));
    const sheet = await dialog('To schedule');
    await userEvent.click(within(sheet).getByRole('button', { name: 'Connect' }));
    expect(sync.connectCalendar).toHaveBeenCalledOnce();
    await userEvent.click(within(sheet).getByRole('button', { name: 'Skip for now: Connect Google Calendar' }));
    await waitFor(() => expect(screen.queryByText('Connect Google Calendar')).toBeNull());
    cleanup();
    await signIn(await open(async () => undefined, { layout: 'phone', sync, now: at('14:00', '2026-11-04') }));
    await screen.findByRole('heading', { level: 1, name: 'Today' });
    expect(screen.queryByText('Connect Google Calendar')).toBeNull();
    cleanup();
    const next = '2026-11-09';
    const plannedNext = (w: Writer) => w.create('week_plan', { week_start: next, finished_at: at('08:00', next) }, weekPlanId(next));
    await signIn(await open(plannedNext, { layout: 'phone', sync, now: at('14:00', next) }));
    expect(await screen.findByText('Connect Google Calendar')).toBeVisible();
  });

  it('is not asked once connected, or before signing in', async () => {
    const sync = fakeSync();
    const t = await open((w) => w.create('calendar', { connected: true }, CALENDAR_ID), { layout: 'phone', sync });
    await signIn(t);
    await screen.findByRole('heading', { level: 1, name: 'Today' });
    expect(screen.queryByText('Connect Google Calendar')).toBeNull();
    cleanup();
    await open(async () => undefined, { layout: 'phone', sync });
    await screen.findByRole('heading', { level: 1, name: 'Today' });
    expect(screen.queryByText('Connect Google Calendar')).toBeNull();
  });
});

describe('one offs due today', () => {
  const dated = (w: Writer) => w.create('task', { kind: 'one_off', title: 'Paint the fence', schedule: { type: 'once', from: DAY }, next_due: DAY }, 't2');

  it("its name opens the task's popup, and Esc brings focus back to it", async () => {
    await open(dated);
    const name = within(await screen.findByRole('region', { name: 'One offs today' })).getByRole('button', { name: 'Paint the fence' });
    await userEvent.click(name);
    await taskPopup('Paint the fence');
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(name).toHaveFocus();
  });

  it('a tick takes it out of view with Undo; shown, it unticks in place', async () => {
    const t = await open(dated);
    const list = await screen.findByRole('region', { name: 'One offs today' });
    const fence = () => within(list).getByRole('checkbox', { name: 'Paint the fence done' });
    await userEvent.click(fence());
    await waitFor(async () => expect((await getRecord(t.db, 'task', 't2'))?.done_at).toBe(NOW));
    expect(await screen.findByText('Marked Paint the fence done.')).toBeVisible();
    // It was the only one, so focus moves to Show done.
    await waitFor(() => expect(within(list).getByRole('button', { name: 'Show 1 done in One offs today' })).toHaveFocus());
    expect(within(list).queryByRole('checkbox')).toBeNull();

    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(fence()).toHaveFocus());
    expect(fence()).not.toBeChecked();
    expect((await getRecord(t.db, 'task', 't2'))?.done_at).toBeNull();

    await userEvent.click(fence());
    await userEvent.click(await within(list).findByRole('button', { name: 'Show 1 done in One offs today' }));
    expect(fence()).toBeChecked();
    await userEvent.click(fence());
    await waitFor(async () => expect((await getRecord(t.db, 'task', 't2'))?.done_at).toBeNull());
    expect(fence()).not.toBeChecked();
  });

  it('a row moved off today leaves focus on the next one, and on Undo once none are left', async () => {
    const t = await open(async (w) => {
      await dated(w);
      await w.create('task', { kind: 'one_off', title: 'Wash the car', schedule: { type: 'once', from: DAY }, next_due: DAY }, 't3');
    });
    const list = await screen.findByRole('region', { name: 'One offs today' });
    await userEvent.click(within(list).getByRole('button', { name: 'Change date for Paint the fence' }));
    fireEvent.change(within(list).getByLabelText('Date'), { target: { value: '2026-11-05' } });
    await userEvent.click(within(list).getByRole('button', { name: 'Set date' }));
    await waitFor(() => expect(within(list).queryByText('Paint the fence')).toBeNull());
    await waitFor(() => expect(within(list).getByRole('checkbox', { name: 'Wash the car done' })).toHaveFocus());

    await userEvent.click(within(list).getByRole('button', { name: 'Change date for Wash the car' }));
    fireEvent.change(within(list).getByLabelText('Date'), { target: { value: '2026-11-06' } });
    await userEvent.click(within(list).getByRole('button', { name: 'Set date' }));
    await waitFor(() => expect(screen.queryByRole('region', { name: 'One offs today' })).toBeNull());
    expect(screen.getByText('Wash the car, Nov 6.')).toBeVisible();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Undo' })).toHaveFocus());
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(async () => expect((await getRecord(t.db, 'task', 't3'))?.schedule).toEqual({ type: 'once', from: DAY }));
  });

  it('Find a time opens Week to place it, and Change date moves it off today', async () => {
    const t = await open(dated);
    const list = await screen.findByRole('region', { name: 'One offs today' });
    const change = within(list).getByRole('button', { name: 'Change date for Paint the fence' });
    await userEvent.click(change);
    await userEvent.keyboard('{Escape}');
    expect(within(list).queryByLabelText('Date')).toBeNull();
    // Focus goes back to Change date rather than the page.
    expect(change).toHaveFocus();
    await userEvent.click(change);
    fireEvent.change(within(list).getByLabelText('Date'), { target: { value: '2026-11-05' } });
    await userEvent.click(within(list).getByRole('button', { name: 'Set date' }));
    await waitFor(() => expect(screen.queryByRole('region', { name: 'One offs today' })).toBeNull());
    expect((await getRecord(t.db, 'task', 't2'))?.schedule).toEqual({ type: 'once', from: '2026-11-05', to: null });

    await act(() => t.write((w) => w.set('task', 't2', { schedule: { type: 'once', from: DAY }, next_due: DAY })));
    await userEvent.click(await screen.findByRole('button', { name: 'Find a time for Paint the fence' }));
    expect(t.nav().route).toMatchObject({ area: 'week', params: { place: 't2' } });
  });
});

describe.each(['desktop', 'phone'] as const)('the Inbox, on %s', (layout) => {
  it("isn't asked about on Today: the tab shows its count, and planning asks", async () => {
    await open((w) => w.create('task', { kind: 'inbox', title: 'Rake the leaves' }), { layout });
    await screen.findByRole('heading', { name: 'Today' });
    expect(screen.queryByText(/to sort/)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Open Inbox' })).toBeNull();
  });
});

describe('To schedule on Today', () => {
  // Picked for 2h with nothing placed, a one off dated Wednesday, and one dated today.
  const picks = async (w: Writer) => {
    await w.create('project', { title: 'Report', state: 'active', start: '2026-10-01', end: '2026-12-31' }, 'p');
    await task(w, 't1', 'Write the report', { estimate_min: 120 });
    await setWeekPick(w, DAY, 't1', 120);
    await w.create('task', { kind: 'one_off', title: 'Renew the passport', estimate_min: 30, schedule: { type: 'once', from: '2026-11-04' } }, 'o1');
    await w.create('task', { kind: 'one_off', title: 'Call the bank', estimate_min: 30, schedule: { type: 'once', from: DAY } }, 'o2');
  };
  const pointAt = (el: () => Element | null) => Object.defineProperty(document, 'elementFromPoint', { value: () => el(), configurable: true });
  afterEach(() => Reflect.deleteProperty(document, 'elementFromPoint'));
  const live = async (t: Harness, id: string) => (await listRecords(t.db, 'time_block')).filter((b) => b.task_id === id && !b.deleted_at);

  it('sits just above the day with work for today or any day, and a suggestion places it', async () => {
    const t = await open(picks);
    const lane = await screen.findByRole('region', { name: 'To schedule' });
    expect(within(lane).getByText('2 · 2h 30m')).toBeVisible();
    expect(within(lane).getByText('Drag to schedule')).toBeVisible();
    expect(within(lane).queryByRole('button', { name: /^Renew the passport/ })).toBeNull();
    // Right above the timeline.
    expect(lane.nextElementSibling?.querySelector('.day, .daywrap')).not.toBeNull();
    await userEvent.click(within(lane).getByRole('button', { name: /^Write the report, Project, 2h/ }));
    await userEvent.click(within(screen.getByRole('group', { name: 'Suggested times for Write the report' })).getAllByRole('button')[0]!);
    await waitFor(async () => expect(await live(t, 't1')).toHaveLength(1));
    await waitFor(() => expect(within(lane).queryByRole('button', { name: /^Write the report, Project/ })).toBeNull());
  });

  it('shows a set-day practice only on its days, and a count on days without one of its sessions', async () => {
    const days = (w: Writer) => w.create('practice', { title: 'Morning run', target_min: 30, per: 'day', days: [1, 4], preferred_times: [7 * 60 + 30], state: 'active' }, 'run');
    // Today is Monday: Tuesday's and Friday's runs wait above their own days, not today's.
    await open(days);
    const lane = await screen.findByRole('region', { name: 'To schedule' });
    expect(within(lane).queryByRole('button', { name: /^Morning run/ })).toBeNull();
    cleanup();
    await open(days, { now: '2026-11-03T12:00:00Z' });
    const tuesday = await screen.findByRole('region', { name: 'To schedule' });
    expect(within(tuesday).getByRole('button', { name: 'Morning run, Practice, 30 minutes on Tuesday around 7:30 AM, to schedule' })).toBeVisible();
    cleanup();
    const count = async (w: Writer) => {
      await w.create('practice', { title: 'Climbing', target_min: 120, per: 'week', sessions: 2, preferred_times: [18 * 60], state: 'active' }, 'climb');
      await w.create('time_block', { practice_id: 'climb', start: '2026-11-03T00:00:00Z', end: '2026-11-03T01:00:00Z', tz: 'America/Chicago' }, 'session:climb:2026-11-02');
    };
    await open(count, { now: '2026-11-02T20:00:00Z' });
    expect(within(await screen.findByRole('region', { name: 'To schedule' })).queryByRole('button', { name: /^Climbing/ })).toBeNull();
    cleanup();
    await open(count, { now: '2026-11-03T20:00:00Z' });
    expect(within(await screen.findByRole('region', { name: 'To schedule' })).getByRole('button', { name: 'Climbing, Practice, 1 more this week, 1h each, to schedule' })).toBeVisible();
  });

  it.each(['desktop', 'phone'] as const)("on %s, a practice's suggested times have no numbers, and Choose a time opens its week to place its session by hand", async (layout) => {
    const run = (w: Writer) => w.create('practice', { title: 'Morning run', target_min: 30, per: 'day', days: [1, 4], preferred_times: [7 * 60 + 30], state: 'active' }, 'run');
    // Tuesday at 6am, before its 7:30 run.
    const t = await open(run, { layout, now: '2026-11-03T12:00:00Z' });
    // On phone, To schedule is in the sheet behind the strip footer's count, the week's: Tuesday's run and Friday's.
    if (layout === 'phone') await userEvent.click(await screen.findByRole('button', { name: '2 to schedule this week' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Morning run, Practice, 30 minutes on Tuesday around 7:30 AM, to schedule' }));
    const panel = layout === 'phone' ? await dialog('Morning run') : screen.getByRole('group', { name: 'Morning run' });
    const times = within(within(panel).getByRole('group', { name: 'Suggested times for Morning run' })).getAllByRole('button');
    expect(times[0]).toHaveTextContent(/^Tue 7:30am to 8am$/);
    for (const time of times) expect(time).toHaveTextContent(/^(Mon|Tue|Wed|Thu|Fri|Sat|Sun) \d/);
    await userEvent.click(within(panel).getByRole('button', { name: 'Choose a time' }));
    // Week on desktop; on phone Week is Today's, which places it over its day (weekOnToday.test.tsx).
    expect(t.nav().route).toMatchObject({ area: layout === 'phone' ? 'today' : 'week', params: { place: 'run:2026-11-03' } });
  });

  it('a card dragged onto the day is placed where it is let go', async () => {
    const t = await open(picks);
    const card = await screen.findByRole('button', { name: /^Call the bank, One off/ });
    const day = document.querySelector('[data-drop-date="2026-11-02"]')!;
    // The day from 7am to 10pm drawn 450px tall, 30px an hour, so y 330 is 6pm.
    vi.spyOn(day, 'getBoundingClientRect').mockReturnValue({ width: 300, height: 450, top: 0, left: 0, right: 300, bottom: 450, x: 0, y: 0, toJSON: () => ({}) });
    pointAt(() => day);
    holdDown(card, { clientX: 10, clientY: 10 });
    fireEvent.pointerMove(window, { clientX: 100, clientY: 330 });
    fireEvent.pointerUp(window, { clientX: 100, clientY: 330 });
    await waitFor(async () => expect((await live(t, 'o2')).map((b) => b.start)).toEqual([at('18:00')]));
  });

  it("on phone, a card in the waiting sheet is held before it drags, with one light tap as it lifts, the sheet steps aside, and a quick swipe leaves it be", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const t = await open(picks, { layout: 'phone' });
      await userEvent.click(await screen.findByRole('button', { name: /^\d+ to schedule/ }));
      const sheet = await dialog('To schedule');
      const card = within(sheet).getByRole('button', { name: /^Call the bank, One off/ });
      // The phone's day is drawn from 7am, so the 450px it's drawn runs from 7am to 10pm, and y 330 is 6pm.
      const day = document.querySelector('[data-drop-date="2026-11-02"]')!;
      vi.spyOn(day, 'getBoundingClientRect').mockReturnValue({ width: 300, height: 450, top: 0, left: 0, right: 300, bottom: 450, x: 0, y: 0, toJSON: () => ({}) });
      pointAt(() => day);
      const press = (holdMs: number) => {
        fireEvent.pointerDown(card, { clientX: 10, clientY: 10, button: 0, pointerType: 'touch' });
        act(() => void vi.advanceTimersByTime(holdMs));
        fireEvent.pointerMove(window, { clientX: 100, clientY: 330, pointerType: 'touch' });
        fireEvent.pointerUp(window, { clientX: 100, clientY: 330, pointerType: 'touch' });
      };
      press(100);
      expect(document.querySelector('.cardghost')).toBeNull();
      expect(await live(t, 'o2')).toEqual([]);
      expect(t.platform.haptics).toEqual([]);
      expect(sheet).not.toHaveClass('aside');
      fireEvent.pointerDown(card, { clientX: 10, clientY: 10, button: 0, pointerType: 'touch' });
      act(() => void vi.advanceTimersByTime(450));
      fireEvent.pointerMove(window, { clientX: 100, clientY: 330, pointerType: 'touch' });
      expect(sheet).toHaveClass('aside');
      fireEvent.pointerUp(window, { clientX: 100, clientY: 330, pointerType: 'touch' });
      await waitFor(async () => expect((await live(t, 'o2')).map((b) => b.start)).toEqual([at('18:00')]));
      await waitFor(() => expect(screen.queryByRole('dialog', { name: 'To schedule' })).toBeNull());
      expect(t.platform.haptics).toEqual(['light']);
    } finally {
      vi.useRealTimers();
    }
  });
});
