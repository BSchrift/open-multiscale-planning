import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { META, setMeta } from '../../../core/db';
import { CALENDAR_ID, getRecord, listRecords, outcomeId, setWeekPick, weekPlanId } from '../../../core/records';
import type { Writer } from '../../../core/records';
import { fakeSync, holdDown, renderScreen } from '../../app/testing';
import type { Harness, HarnessOptions } from '../../app/testing';
import { ZONE, DAY, at, NOW, task, block, open, dialog, taskPopup, dinner, weekSheet } from './today-testing';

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
    expect(await screen.findByText('Shifted the rest of today.')).toBeVisible();
    expect(await getRecord(t.db, 'time_block', 'b2')).toMatchObject({ start: at('17:30'), end: at('18:00') });
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(async () => expect((await getRecord(t.db, 'time_block', 'b2'))?.start).toBe(at('17:00')));
  });

  it('labels the clash on the timeline, with the event drawn apart', async () => {
    await open(day);
    expect(await screen.findByRole('button', { name: 'Write the report, 4pm to 5pm, Project. Conflicts with Quiz night.' })).toBeVisible();
    expect(screen.getByText('Quiz night')).toBeVisible();
  });

  it("Edit opens planning on Schedule, to change this week's plan", async () => {
    const t = await open(day);
    await userEvent.click(await screen.findByRole('button', { name: 'Shift rest of today' }));
    await userEvent.click(within(screen.getByRole('region', { name: 'Shift rest of today' })).getByRole('button', { name: 'Edit' }));
    expect(t.nav().flow).toEqual({ area: 'planning', params: { week: '2026-11-02', step: 'schedule' } });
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

describe('work that needs a new time waits in To schedule', () => {
  const missed = (answered: string) => async (w: Writer) => {
    await task(w, 't3', 'Rake the leaves', { estimate_min: 60 });
    await w.create('time_block', { task_id: 't3', start: at('10:00', '2026-11-01'), end: at('11:00', '2026-11-01'), tz: ZONE }, 'old');
    await w.create('block_outcome', { result: 'not', answered_at: answered }, outcomeId('old'));
  };
  const lane = () => screen.findByRole('region', { name: 'To schedule' });
  const card = async (name = 'Rake the leaves') => within(await lane()).findByRole('button', { name });
  const meta = async () => (await card()).closest('li')!.querySelector('.itemmeta .sr')!.textContent;
  // A row's name opens its popup, its To schedule section first.
  const opened = async (title = 'Rake the leaves') => {
    await userEvent.click(await card(title));
    return within(await dialog(title)).findByRole('region', { name: /^To schedule/ });
  };

  it('is a card on Today saying why, with no Needs a new time alert', async () => {
    await open(missed(at('09:00')));
    // The row is named by its title, its meta beside it, read in full words with its kind.
    expect(await card()).toHaveAccessibleName('Rake the leaves');
    expect(within(await lane()).getByText('1h · Not done Nov 1')).toBeVisible();
    expect(await meta()).toBe('1 hour, Not done Nov 1, Project');
    expect(screen.queryByText('Needs a new time')).toBeNull();
    expect(screen.queryByText("1 task that didn't get done.")).toBeNull();
  });

  it("its name opens the task's popup", async () => {
    await open(missed(at('09:00')));
    await userEvent.click(await card());
    // Its To schedule section has its times, so its actions leave Schedule… out.
    const actions = within(await taskPopup('Rake the leaves')).getByRole('region', { name: 'Actions' });
    expect(within(actions).getAllByRole('button').map((b) => b.textContent)).toEqual(['Start now', 'Mark done']);
  });

  it('opened, it offers open times, and placing one takes the card away until Undo', async () => {
    const t = await open(missed(at('09:00')));
    const times = within(await opened()).getByRole('group', { name: 'Suggested times for Rake the leaves' });
    await userEvent.click(within(times).getAllByRole('button')[0]!);
    expect(await screen.findByText('Placed Rake the leaves on Mon Nov 2, 5pm.')).toBeVisible();
    const placed = async () => (await listRecords(t.db, 'time_block')).filter((b) => b.task_id === 't3' && b.id !== 'old');
    expect(await placed()).toHaveLength(1);
    // With nothing else waiting this week, To schedule is its head line alone.
    await waitFor(() => expect(screen.getByRole('region', { name: 'To schedule' })).toHaveTextContent('Nothing this week'));
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(async () => expect(await placed()).toEqual([]));
    expect(await card()).toBeVisible();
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
    const times = within(await opened()).getByRole('group', { name: 'Suggested times for Rake the leaves' });
    // Today's says its time alone, any other day's its day first: none after the due date.
    expect(within(times).getAllByRole('button')[0]).not.toHaveTextContent(/^(Fri|Sat|Sun), /);
  });

  it('offers no time on a day Shift days kept free', async () => {
    await open(async (w) => {
      await missed(at('09:00'))(w);
      await w.create('week_plan', { week_start: DAY, kept_free_days: ['2026-11-02', '2026-11-03', '2026-11-04', '2026-11-05'] }, weekPlanId(DAY));
    });
    const times = within(await opened()).getByRole('group', { name: 'Suggested times for Rake the leaves' });
    expect(within(times).getAllByRole('button')[0]).toHaveTextContent(/^Fri, /);
    for (const b of within(times).getAllByRole('button')) expect(b).not.toHaveTextContent(/^(\d|Tomorrow|Wed|Thu)/);
  });

  it("when nothing fits this week, offers next week's first open time", async () => {
    // Sunday at 9:30pm: the day closes at 10pm, too soon for an hour.
    await open(missed(at('09:00')), { now: at('21:30', '2026-11-08') });
    const times = within(await opened()).getByRole('group', { name: 'Suggested times for Rake the leaves' });
    expect(within(times).getAllByRole('button')).toHaveLength(1);
    expect(within(times).getByRole('button')).toHaveTextContent(/^Tomorrow, \S+$/);
  });

  it("when nothing fits this week, next week's time isn't on a day Shift days kept free there", async () => {
    await open(
      async (w) => {
        await missed(at('09:00'))(w);
        await w.create('week_plan', { week_start: '2026-11-09', kept_free_days: ['2026-11-09'] }, weekPlanId('2026-11-09'));
      },
      { now: at('21:30', '2026-11-08') },
    );
    const times = within(await opened()).getByRole('group', { name: 'Suggested times for Rake the leaves' });
    expect(within(times).getByRole('button')).toHaveTextContent(/^Tue, \S+$/);
  });

  it('asks Still want this? about work passed over at the last planning: Keep, then times; Drop, each with Undo', async () => {
    const t = await open(missed(at('10:00', '2026-11-01')));
    expect(await meta()).toBe('1 hour, Still want this?, Project');
    const panel = await opened();
    expect(within(panel).getByText('Still want this?')).toBeVisible();
    // Asked once: the line above it says why.
    expect(within(panel).getByText(/Not picked at last planning/)).toBeVisible();
    expect(within(panel).queryByRole('group', { name: 'Suggested times for Rake the leaves' })).toBeNull();
    await userEvent.click(within(panel).getByRole('button', { name: 'Keep' }));
    expect(await within(panel).findByRole('group', { name: 'Suggested times for Rake the leaves' })).toBeVisible();
    expect(screen.getByText('Kept Rake the leaves.')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Undo' })).toHaveFocus();
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    expect(await within(panel).findByText('Still want this?')).toBeVisible();
    expect((await getRecord(t.db, 'block_outcome', outcomeId('old')))?.answered_at).toBe(at('10:00', '2026-11-01'));
    await userEvent.click(within(panel).getByRole('button', { name: 'Drop' }));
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

  it("on phone, a row opened from the To schedule sheet shows its popup over the sheet, which it comes back to", async () => {
    await open(repeating, { layout: 'phone' });
    const sheet = await weekSheet();
    await userEvent.click(within(sheet).getByRole('button', { name: 'Water the plants' }));
    await dialog('Water the plants');
    // Under the popup, the sheet is out of reach.
    expect(sheet.closest('[inert]')).not.toBeNull();
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Water the plants' })).toBeNull());
    expect((await dialog('To schedule')).closest('[inert]')).toBeNull();
  });

  for (const layout of ['desktop', 'phone'] as const) {
    it(`on ${layout}, Drop on a repeating one off drops just this missed time, and Undo brings it back`, async () => {
      const t = await open(repeating, { layout });
      let actions: HTMLElement;
      if (layout === 'phone') {
        // On phone it waits in the sheet the strip's footer opens, under today, and opens a sheet of its own.
        const sheet = await weekSheet();
        expect(within(sheet).queryByRole('region', { name: 'Needs a new time' })).toBeNull();
        await userEvent.click(within(sheet).getByRole('button', { name: 'Water the plants' }));
        actions = await dialog('Water the plants');
      } else {
        actions = await opened('Water the plants');
      }
      (await within(actions).findByRole('button', { name: 'Drop' })).focus();
      await userEvent.keyboard('{Enter}');
      expect(await screen.findByText('Dropped Water the plants on Sun Nov 1.')).toBeVisible();
      await waitFor(() => expect(document.querySelector('.tsrow')).toBeNull());
      // The card and its button have gone, so focus goes to Undo rather than the page.
      expect(screen.getByRole('button', { name: 'Undo' })).toHaveFocus();
      const task = await getRecord(t.db, 'task', 'r');
      expect(task?.deleted_at).toBeUndefined();
      expect(task?.schedule).toEqual(weekly);
      expect(await getRecord(t.db, 'block_outcome', outcomeId('missed'))).toMatchObject({ result: 'not', answered_at: at('09:00') });

      await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
      await waitFor(async () => expect((await getRecord(t.db, 'block_outcome', outcomeId('missed')))?.dropped_at).toBeFalsy());
      if (layout === 'desktop') expect(await card('Water the plants')).toBeVisible();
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

  it('shows the card to plan over the day, which opens the planning flow', async () => {
    const t = await unplanned(work);
    const card = await screen.findByRole('region', { name: 'Plan Nov 2 to 8' });
    expect(within(card).getByText('1 to sort in Inbox')).toBeVisible();
    expect(screen.getByRole('heading', { level: 1, name: 'Today' })).toBeVisible();
    await userEvent.click(within(card).getByRole('button', { name: 'Start planning' }));
    expect(t.nav().flow?.area).toBe('planning');
  });

  it('still asks about a block that has ended', async () => {
    await unplanned(async (w) => {
      await work(w);
      await block(w, 'b1', 't1', '12:00', '13:00');
    });
    expect(await screen.findByRole('region', { name: 'Plan Nov 2 to 8' })).toBeVisible();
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
    await userEvent.click(screen.getByRole('button', { name: 'Skip for now' }));
    expect(await screen.findByText('Nov 2 to 8 not planned')).toBeVisible();
    expect(screen.queryByRole('dialog')).toBeNull();
    // Still there to answer, from To schedule's Answer row.
    await userEvent.click(await screen.findByRole('button', { name: /^Answer/ }));
    expect(await dialog('Block ended')).toBeVisible();
  });

  it('can be skipped, leaving one line and what to do next, and Start puts it on the clock', async () => {
    const t = await unplanned(work);
    await userEvent.click(await screen.findByRole('button', { name: 'Skip for now' }));
    expect(await screen.findByText('Nov 2 to 8 not planned')).toBeVisible();
    const next = screen.getByRole('region', { name: 'Next up' });
    expect(within(next).getByText('Paint the fence')).toBeVisible();
    await userEvent.click(within(next).getByRole('button', { name: 'Start Paint the fence' }));
    const now = await screen.findByRole('region', { name: 'Current block' });
    expect(await within(now).findByText('Now, 2pm to 2:30pm')).toBeVisible();
    expect((await listRecords(t.db, 'time_block'))[0]).toMatchObject({ task_id: 't2', start: NOW, started_at: NOW });
  });

  it('leaves a one off set to Later out of Next up', async () => {
    await unplanned(async (w) => {
      await work(w);
      await w.set('task', 't2', { later_on: '2026-10-20', later_until: null });
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Skip for now' }));
    const next = await screen.findByRole('region', { name: 'Next up' });
    expect(within(next).getByText('Write the report')).toBeVisible();
    expect(within(next).queryByText('Paint the fence')).toBeNull();
  });

  it("Next up's task names open the task's popup", async () => {
    await unplanned(work);
    await userEvent.click(await screen.findByRole('button', { name: 'Skip for now' }));
    await userEvent.click(within(await screen.findByRole('region', { name: 'Next up' })).getByRole('button', { name: 'Paint the fence' }));
    await taskPopup('Paint the fence');
  });

  it.each(['desktop', 'phone'] as const)('on %s, after time away the card counts what was missed, and Start planning marks it Missed, with Undo', async (layout) => {
    const t = await unplanned(
      async (w) => {
        await work(w);
        await w.create('time_block', { task_id: 't1', start: at('10:00', '2026-10-22'), end: at('11:00', '2026-10-22'), tz: ZONE }, 'gone1');
        await w.create('time_block', { task_id: 't2', start: at('10:00', '2026-10-23'), end: at('11:00', '2026-10-23'), tz: ZONE }, 'gone2');
        await w.create('time_block', { task_id: 't1', start: at('10:00', '2026-10-26'), end: at('11:00', '2026-10-26'), tz: ZONE }, 'gone3');
      },
      { layout },
    );
    const card = await screen.findByRole('region', { name: 'Plan Nov 2 to 8' });
    expect(within(card).getByText('2 to answer')).toBeVisible();
    expect(screen.queryByRole('heading', { name: 'Welcome back' })).toBeNull();
    await userEvent.click(within(card).getByRole('button', { name: 'Start planning' }));
    expect(await screen.findByText('Marked 2 tasks not done.')).toBeVisible();
    expect(t.nav().flow).toMatchObject({ area: 'planning' });
    for (const id of ['gone1', 'gone2', 'gone3']) expect(await getRecord(t.db, 'block_outcome', outcomeId(id))).toMatchObject({ result: 'not', answered_at: NOW });
    expect((await getRecord(t.db, 'time_block', 'gone1'))?.cancelled).toBeFalsy();
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(async () => expect((await getRecord(t.db, 'block_outcome', outcomeId('gone1')))?.deleted_at).toBe(NOW));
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
    const row = await screen.findByRole('region', { name: 'Plan your first stretch' });
    expect(within(row).getByText(/Ends Dec 31 · About 1h/)).toBeVisible();
    // Phone's + is the view's one filled button.
    expect(row.querySelectorAll('.btn.pri')).toHaveLength(layout === 'phone' ? 0 : 1);
  });

  it.each(['desktop', 'phone'] as const)('never planned, offers a first plan of this stretch instead, on %s', async (layout) => {
    await open((w) => w.create('settings', { plan_cadence: monthly.plan_cadence }, 'settings'), { layout });
    expect(within(await screen.findByRole('region', { name: 'Plan your first stretch' })).getByText('Ends Nov 7 · About 1h')).toBeVisible();
    expect(screen.queryByRole('region', { name: 'Plan the next stretch' })).toBeNull();
  });
});

describe('Google Calendar', () => {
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

describe('To schedule on Today', () => {
  // Picked for 2h with nothing placed, a one off dated Wednesday, and one dated today: the dated ones wait on their days'
  // lists rather than here.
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
    expect(within(lane).getByText('1 today')).toBeVisible();
    expect(within(lane).queryByText('Drag to schedule')).toBeNull();
    expect(within(lane).queryByRole('button', { name: /^Renew the passport/ })).toBeNull();
    expect(within(lane).queryByRole('button', { name: /^Call the bank/ })).toBeNull();
    expect(within(await screen.findByRole('region', { name: 'For today' })).getByRole('checkbox', { name: 'Call the bank done' })).toBeVisible();
    // Right above the timeline.
    expect(lane.nextElementSibling?.querySelector('.day, .daywrap')).not.toBeNull();
    await userEvent.click(within(lane).getByRole('button', { name: 'Write the report' }));
    await userEvent.click(within(await screen.findByRole('group', { name: 'Suggested times for Write the report' })).getAllByRole('button')[0]!);
    await waitFor(async () => expect(await live(t, 't1')).toHaveLength(1));
    await waitFor(() => expect(document.querySelector('.tsrow')).toBeNull());
  });

  const change = () => screen.getByRole('button', { name: "Change this week's plan" });

  it("once the week is planned, Change this week's plan ends To schedule's card, to the plan's Schedule step", async () => {
    const t = await open(picks);
    const lane = await screen.findByRole('region', { name: 'To schedule' });
    expect(lane.lastElementChild).toBe(change());
    await userEvent.click(change());
    expect(t.nav().flow).toEqual({ area: 'planning', params: { week: '2026-11-02', step: 'schedule' } });
  });

  // On Monday, a run set for Friday alone.
  const later = (w: Writer) => w.create('practice', { title: 'Morning run', target_min: 30, per: 'day', days: [4], preferred_times: [7 * 60 + 30], state: 'active' }, 'run');

  it("with only later work waiting, the card is its head line alone, Change this week's plan at its end", async () => {
    await open(later);
    const lane = await screen.findByRole('region', { name: 'To schedule' });
    expect(lane).toHaveTextContent(/^To schedule1 this weekChange this week's plan$/);
    expect(lane.children).toHaveLength(1);
    expect(screen.getAllByRole('button', { name: "Change this week's plan" })).toHaveLength(1);
  });

  it("with nothing waiting this week, it's its head line alone, Change this week's plan still at its end", async () => {
    await open(async () => undefined);
    const lane = await screen.findByRole('region', { name: 'To schedule' });
    expect(lane).toHaveTextContent(/^To scheduleNothing this weekChange this week's plan$/);
    expect(lane.children).toHaveLength(1);
    expect(screen.getAllByRole('button', { name: "Change this week's plan" })).toHaveLength(1);
  });

  it('folds to its head line while Plan today is open beside it', async () => {
    await open(picks);
    const lane = await screen.findByRole('region', { name: 'To schedule' });
    await userEvent.click(screen.getByRole('button', { name: 'Plan today' }));
    await screen.findByRole('region', { name: 'Plan today' });
    expect(lane).toHaveTextContent(/^To schedule1 today · 1 this weekChange this week's plan$/);
    expect(within(lane).queryByRole('listitem')).toBeNull();
    await userEvent.click(within(screen.getByRole('region', { name: 'Plan today' })).getByRole('button', { name: 'Close' }));
    expect(within(lane).getByRole('listitem')).toBeVisible();
  });

  it("heads today's own work Today and the rest Any day, when it has both", async () => {
    await open(async (w) => {
      await picks(w);
      await w.create('practice', { title: 'Piano practice', target_min: 30, per: 'day', days: [0], state: 'active' }, 'piano');
    });
    const lane = await screen.findByRole('region', { name: 'To schedule' });
    expect(within(within(lane).getByRole('region', { name: 'Today' })).getByRole('listitem')).toHaveTextContent(/^Piano practice/);
    expect(within(within(lane).getByRole('region', { name: 'Any day' })).getByRole('listitem')).toHaveTextContent(/^Write the report/);
    expect(within(lane).getAllByRole('heading', { level: 3 }).map((h) => h.textContent)).toEqual(['Today', 'Any day']);
  });

  it("is a card headed To schedule, whose meta says what can go today and a quiet button for the week's, to Week at its To schedule", async () => {
    const t = await open(picks);
    const lane = await screen.findByRole('region', { name: 'To schedule' });
    expect(within(lane).getByRole('heading', { level: 2, name: 'To schedule' })).toBeVisible();
    expect(within(lane).getByText('1 today')).toBeVisible();
    const week = within(lane).getByRole('button', { name: /^\d+ this week$/ });
    expect(week).toHaveClass('plain');
    // A row: its name opens its popup, its length and reason the meta beside it; no hint line.
    expect(within(lane).getByRole('listitem')).toHaveTextContent(/^Write the report2h2 hours, Project$/);
    await userEvent.click(week);
    expect(t.nav().route).toMatchObject({ area: 'week', params: { open: 'to-schedule' } });
  });

  it('shows a set-day practice only on its days, and a count on days without one of its sessions', async () => {
    const days = (w: Writer) => w.create('practice', { title: 'Morning run', target_min: 30, per: 'day', days: [1, 4], preferred_times: [7 * 60 + 30], state: 'active' }, 'run');
    // Today is Monday: Tuesday's and Friday's runs wait above their own days, not today's.
    await open(days);
    const lane = await screen.findByRole('region', { name: 'To schedule' });
    expect(within(lane).queryByRole('button', { name: 'Morning run' })).toBeNull();
    cleanup();
    await open(days, { now: '2026-11-03T12:00:00Z' });
    const tuesday = await screen.findByRole('region', { name: 'To schedule' });
    expect(within(tuesday).getByRole('listitem')).toHaveTextContent('Morning run2 sessions left · 30m each2 sessions left, 30 minutes each, Practice');
    cleanup();
    const count = async (w: Writer) => {
      await w.create('practice', { title: 'Climbing', target_min: 120, per: 'week', sessions: 2, preferred_times: [18 * 60], state: 'active' }, 'climb');
      await w.create('time_block', { practice_id: 'climb', start: '2026-11-03T00:00:00Z', end: '2026-11-03T01:00:00Z', tz: 'America/Chicago' }, 'session:climb:2026-11-02');
    };
    await open(count, { now: '2026-11-02T20:00:00Z' });
    expect(within(await screen.findByRole('region', { name: 'To schedule' })).queryByRole('button', { name: /^Climbing/ })).toBeNull();
    cleanup();
    await open(count, { now: '2026-11-03T20:00:00Z' });
    expect(within(await screen.findByRole('region', { name: 'To schedule' })).getByRole('listitem')).toHaveTextContent('Climbing1 session left · 1h1 session left, 1 hour, Practice');
  });

  it.each(['desktop', 'phone'] as const)("on %s, a practice's suggested times have no numbers, and Choose a time opens its week to place its session by hand", async (layout) => {
    const run = (w: Writer) => w.create('practice', { title: 'Morning run', target_min: 30, per: 'day', days: [1, 4], preferred_times: [7 * 60 + 30], state: 'active' }, 'run');
    // Tuesday at 6am, before its 7:30 run.
    const t = await open(run, { layout, now: '2026-11-03T12:00:00Z' });
    // On phone, To schedule is in the sheet behind the strip footer's count, the week's: Tuesday's run and Friday's.
    if (layout === 'phone') await weekSheet(/2 this week/);
    await userEvent.click((await screen.findAllByRole('button', { name: 'Morning run' }))[0]!);
    const panel = await dialog('Morning run');
    const times = within(within(panel).getByRole('group', { name: 'Suggested times for Morning run' })).getAllByRole('button');
    // Today's time says its start alone; another day's, its day first.
    expect(times[0]).toHaveTextContent(/^7:30am$/);
    expect(times[0]).toHaveAccessibleName('7:30am today: Morning run');
    // Its row stands for both days, so it offers a time on each.
    expect(times.map((x) => x.textContent)).toEqual(['7:30am', 'Fri, 7:30am']);
    if (layout === 'phone') {
      // A time on another of its days is that day's session.
      await userEvent.click(times[1]!);
      await waitFor(async () => expect(await getRecord(t.db, 'time_block', 'session:run:2026-11-06')).toMatchObject({ practice_id: 'run' }));
      await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
      await userEvent.click((await screen.findAllByRole('button', { name: 'Morning run' }))[0]!);
      await dialog('Morning run');
    }
    await userEvent.click(within(await dialog('Morning run')).getByRole('button', { name: 'Choose a time' }));
    if (layout === 'desktop') {
      // Over desktop Today, Today's own day places it, under the placing bar.
      expect(await screen.findByRole('group', { name: 'Placing Morning run' })).toBeVisible();
      expect(t.nav().route.area).toBe('today');
    } else {
      // On phone Week is Today's, which places it over its day (weekOnToday.test.tsx).
      expect(t.nav().route).toMatchObject({ area: 'today', params: { place: 'run:2026-11-03' } });
    }
  });

  it('a card dragged onto the day is placed where it is let go', async () => {
    const t = await open(picks);
    const card = await within(await screen.findByRole('region', { name: 'To schedule' })).findByRole('button', { name: 'Write the report' });
    const day = document.querySelector('[data-drop-date="2026-11-02"]')!;
    // The day from 7am to 10pm drawn 450px tall, 30px an hour, so y 330 is 6pm.
    vi.spyOn(day, 'getBoundingClientRect').mockReturnValue({ width: 300, height: 450, top: 0, left: 0, right: 300, bottom: 450, x: 0, y: 0, toJSON: () => ({}) });
    pointAt(() => day);
    holdDown(card, { clientX: 10, clientY: 10 });
    fireEvent.pointerMove(window, { clientX: 100, clientY: 330 });
    fireEvent.pointerUp(window, { clientX: 100, clientY: 330 });
    await waitFor(async () => expect((await live(t, 't1')).map((b) => b.start)).toEqual([at('18:00')]));
  });

  it("on phone, a card in the waiting sheet is held before it drags, with one light tap as it lifts, the sheet steps aside, and a quick swipe leaves it be", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const t = await open(picks, { layout: 'phone' });
      const sheet = await weekSheet();
      const card = within(sheet).getByRole('button', { name: 'Write the report' });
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
      expect(await live(t, 't1')).toEqual([]);
      expect(t.platform.haptics).toEqual([]);
      expect(sheet).not.toHaveClass('aside');
      fireEvent.pointerDown(card, { clientX: 10, clientY: 10, button: 0, pointerType: 'touch' });
      act(() => void vi.advanceTimersByTime(450));
      fireEvent.pointerMove(window, { clientX: 100, clientY: 330, pointerType: 'touch' });
      expect(sheet).toHaveClass('aside');
      fireEvent.pointerUp(window, { clientX: 100, clientY: 330, pointerType: 'touch' });
      await waitFor(async () => expect((await live(t, 't1')).map((b) => b.start)).toEqual([at('18:00')]));
      await waitFor(() => expect(screen.queryByRole('dialog', { name: 'To schedule' })).toBeNull());
      expect(t.platform.haptics).toEqual(['light']);
    } finally {
      vi.useRealTimers();
    }
  });
});
