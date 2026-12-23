import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { instantAt } from '../../../core/time-testing';
import { getRecord, listRecords, weekPickId, weekPlanId } from '../../../core/records';
import type { Writer } from '../../../core/records';
import { renderScreen } from '../../app/testing';
import type { HarnessOptions } from '../../app/testing';

afterEach(cleanup);
afterEach(() => localStorage.clear());

// The harness clock reads Monday, Nov 2 at 2pm in Chicago.
const ZONE = 'America/Chicago';
const WEEK = '2026-11-02';
const NEXT = '2026-11-09';
const at = (date: string, time: string) => instantAt(date, time, ZONE);

/** Two tasks and a practice, with this morning's block gone by and two blocks still to come, one a practice session. */
async function base(w: Writer) {
  await w.create('task', { kind: 'one_off', title: 'Paint the fence', estimate_min: 60 }, 't1');
  await w.create('task', { kind: 'one_off', title: 'Call the bank', estimate_min: 60 }, 't2');
  await w.create('practice', { title: 'Piano practice', target_min: 30, per: 'day', state: 'active' }, 'pr');
  await w.create('time_block', { task_id: 't1', start: at(WEEK, '07:30'), end: at(WEEK, '08:30'), tz: ZONE }, 'past');
  await w.create('time_block', { task_id: 't1', start: at('2026-11-03', '18:00'), end: at('2026-11-03', '19:00'), tz: ZONE }, 'tue');
  await w.create('time_block', { practice_id: 'pr', start: at('2026-11-04', '07:00'), end: at('2026-11-04', '07:30'), tz: ZONE }, 'wed');
}

/** This week planned, with both tasks picked. */
async function planned(w: Writer) {
  await base(w);
  await w.create('week_plan', { week_start: WEEK, finished_at: at(WEEK, '08:00') }, weekPlanId(WEEK));
  await w.create('week_pick', { week_start: WEEK, task_id: 't1', minutes: 60 }, weekPickId(WEEK, 't1'));
  await w.create('week_pick', { week_start: WEEK, task_id: 't2', minutes: 60 }, weekPickId(WEEK, 't2'));
}

const open = (options: HarnessOptions = {}) => renderScreen('week', { zone: ZONE, seed: planned, ...options });
const more = () => screen.findByRole('button', { name: 'More actions' });
/** Reset is last in PageHead's More, after a separator. */
async function reset() {
  await userEvent.click(await more());
  await userEvent.click(screen.getByRole('menuitem', { name: "Reset this week's plan…" }));
}

// On phone the week is Today's, whose menu resets it: those are in today/weekOnToday.test.tsx.
describe("Reset this week's plan, on desktop", () => {
  it("is in the header's ⋯ only while the week has something to reset, and never on a past week", async () => {
    await open();
    expect(screen.queryByRole('button', { name: /^Reset/ })).toBeNull();
    await reset();
    await userEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Cancel' }));
    await userEvent.click(screen.getByRole('button', { name: 'Previous week' }));
    await screen.findByRole('heading', { name: 'Last week' });
    // The one thing left for its menu is a button of its own.
    expect(screen.getByRole('button', { name: "See that week's analytics" })).toBeVisible();
    expect(screen.queryByRole('button', { name: 'More actions' })).toBeNull();
    expect(screen.queryByRole('button', { name: /^Reset/ })).toBeNull();
  });

  it('is not there with nothing planned: only what has already happened', async () => {
    await open({ seed: async (w) => w.create('task', { kind: 'one_off', title: 'Paint the fence' }, 't1').then(() => w.create('time_block', { task_id: 't1', start: at(WEEK, '07:30'), end: at(WEEK, '08:30'), tz: ZONE })) });
    await userEvent.click(await more());
    expect(screen.queryByRole('menuitem', { name: /^Reset/ })).toBeNull();
  });

  it('asks first, in place, in one line of what goes, and Cancel changes nothing', async () => {
    const t = await open();
    const button = await more();
    await reset();
    const dialog = screen.getByRole('alertdialog', { name: "Reset this week's plan?" });
    expect(dialog).toHaveAccessibleDescription('Takes out 2 picked tasks and 2 blocks to come.');
    // A question that loses nothing it can't undo: its Yes is primary.
    expect(within(dialog).getByRole('button', { name: 'Yes, reset' })).toHaveClass('pri');
    expect(within(dialog).getByRole('button', { name: 'Cancel' })).toHaveFocus();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(button).toHaveFocus();
    expect(await listRecords(t.db, 'week_pick')).toHaveLength(2);
    expect(await getRecord(t.db, 'week_plan', weekPlanId(WEEK))).toMatchObject({ finished_at: at(WEEK, '08:00') });
  });

  it('takes the plan out on Yes, reset, says so with Undo, and Undo puts it all back', async () => {
    localStorage.setItem(`multiscale.planning.step.${WEEK}`, '3');
    const t = await open();
    await reset();
    await userEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Yes, reset' }));

    expect(await screen.findByText("Reset this week's plan: 2 tasks and 2 blocks removed.")).toBeVisible();
    const undo = screen.getByRole('button', { name: 'Undo' });
    // The button that did it has gone, so focus is on Undo.
    await waitFor(() => expect(undo).toHaveFocus());
    expect(await listRecords(t.db, 'week_pick')).toEqual([]);
    expect((await getRecord(t.db, 'time_block', 'tue'))?.deleted_at).toBeTruthy();
    expect((await getRecord(t.db, 'time_block', 'wed'))?.deleted_at).toBeTruthy();
    expect((await getRecord(t.db, 'time_block', 'past'))?.deleted_at ?? null).toBeNull();
    expect((await getRecord(t.db, 'week_plan', weekPlanId(WEEK)))?.finished_at ?? null).toBeNull();
    // The week asks to be planned again, and planning opens on its first step.
    expect(await screen.findByRole('button', { name: 'Start planning' })).toBeVisible();
    expect(localStorage.getItem(`multiscale.planning.step.${WEEK}`)).toBe('0');

    await userEvent.click(undo);
    await waitFor(async () => expect(await listRecords(t.db, 'week_pick')).toHaveLength(2));
    expect((await getRecord(t.db, 'time_block', 'tue'))?.deleted_at ?? null).toBeNull();
    expect((await getRecord(t.db, 'time_block', 'wed'))?.deleted_at ?? null).toBeNull();
    expect(await getRecord(t.db, 'week_plan', weekPlanId(WEEK))).toMatchObject({ finished_at: at(WEEK, '08:00') });
    expect(localStorage.getItem(`multiscale.planning.step.${WEEK}`)).toBe('3');
    // ⋯ comes back, with focus.
    await waitFor(() => expect(screen.getByRole('button', { name: 'More actions' })).toHaveFocus());
  });

  it("offers Reset next week's plan on next week, which leaves this week alone", async () => {
    const t = await open({
      seed: async (w) => {
        await planned(w);
        await w.create('week_plan', { week_start: NEXT, finished_at: at(WEEK, '09:00') }, weekPlanId(NEXT));
        await w.create('week_pick', { week_start: NEXT, task_id: 't2', minutes: 60 }, weekPickId(NEXT, 't2'));
      },
    });
    await more();
    await userEvent.click(screen.getByRole('button', { name: 'Next week' }));
    // The one thing its menu would hold, so a button.
    const button = await screen.findByRole('button', { name: "Reset next week's plan…" });
    await userEvent.click(button);
    await userEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Cancel' }));
    expect(button).toHaveFocus();
    await userEvent.click(button);
    const dialog = screen.getByRole('alertdialog', { name: "Reset next week's plan?" });
    expect(dialog.closest('.card')).not.toBeNull();
    expect(dialog).toHaveAccessibleDescription('Takes out 1 picked task.');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Yes, reset' }));
    expect(await screen.findByText("Reset next week's plan: 1 task removed.")).toBeVisible();
    expect((await listRecords(t.db, 'week_pick')).map((p) => p.week_start)).toEqual([WEEK, WEEK]);
    expect(await getRecord(t.db, 'week_plan', weekPlanId(WEEK))).toMatchObject({ finished_at: at(WEEK, '08:00') });
  });
});
