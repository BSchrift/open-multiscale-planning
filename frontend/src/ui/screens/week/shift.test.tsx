import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { localToInstant } from '../../../core/dates';
import { getRecord, weekPickId, weekPlanId } from '../../../core/records';
import type { Writer } from '../../../core/records';
import { renderScreen } from '../../app/testing';
import type { HarnessOptions } from '../../app/testing';
import { shiftMessage } from './useWeekActions';

afterEach(cleanup);

// The harness clock reads Monday Nov 2 at 2pm in Chicago.
const ZONE = 'America/Chicago';
const WEEK = '2026-11-02';
const TUE = '2026-11-03';
const WED = '2026-11-04';
const at = (date: string, time: string) => {
  const [h, m] = time.split(':').map(Number);
  return localToInstant(date, h! * 60 + (m ?? 0), ZONE);
};

/**
 * A planned week with a fire on Tuesday and Wednesday: a chapter each day, a passport due Wednesday, piano on Tuesday,
 * and a block on Monday morning that has gone by.
 */
async function fire(w: Writer) {
  await w.create('week_plan', { week_start: WEEK, finished_at: at(WEEK, '08:00') }, weekPlanId(WEEK));
  await w.create('task', { kind: 'one_off', title: 'Write chapter one', estimate_min: 60 }, 'ch1');
  await w.create('task', { kind: 'one_off', title: 'Write chapter two', estimate_min: 60 }, 'ch2');
  await w.create('task', { kind: 'one_off', title: 'Renew the passport', estimate_min: 45, schedule: { type: 'once', from: WEEK, to: WED }, next_due: WED }, 'passport');
  await w.create('practice', { title: 'Piano practice', target_min: 30, per: 'day', days: [1], state: 'active' }, 'piano');
  await w.create('time_block', { task_id: 'ch1', start: at(WEEK, '07:30'), end: at(WEEK, '08:30'), tz: ZONE }, 'gone');
  await w.create('time_block', { task_id: 'ch1', start: at(TUE, '18:00'), end: at(TUE, '19:00'), tz: ZONE }, 'b-ch1');
  await w.create('time_block', { task_id: 'ch2', start: at(WED, '18:00'), end: at(WED, '19:00'), tz: ZONE }, 'b-ch2');
  await w.create('time_block', { task_id: 'passport', start: at(TUE, '12:00'), end: at(TUE, '12:45'), tz: ZONE }, 'b-passport');
  await w.create('time_block', { practice_id: 'piano', start: at(TUE, '07:00'), end: at(TUE, '07:30'), tz: ZONE }, `session:piano:${TUE}`);
}

const open = (options: HarnessOptions = {}) => renderScreen('week', { zone: ZONE, seed: fire, ...options });

describe('Shift days, on desktop', () => {
  it("sits in Week's header, and a panel beside the grid previews the chosen days' moves", async () => {
    await open();
    await userEvent.click(await screen.findByRole('button', { name: 'Shift days' }));
    const panel = screen.getByRole('region', { name: 'Shift days' });
    const days = within(panel).getByRole('group', { name: 'Days to shift' });
    // Today, Monday, means from now on; no day is chosen yet, so there's nothing to do.
    expect(within(days).getAllByRole('button').map((b) => b.textContent)).toEqual(['Today', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']);
    // Named for what it does once a day is chosen; until then it says Shift days and is unavailable.
    expect(within(panel).getByRole('button', { name: 'Shift days' })).toHaveAttribute('aria-disabled', 'true');
    // The kind bar and To schedule step aside, leaving the grid room.
    expect(screen.queryByRole('meter')).toBeNull();
    expect(screen.queryByRole('region', { name: 'To schedule' })).toBeNull();

    for (const day of [/^Today/, /^Tue/, /^Wed/]) await userEvent.click(within(days).getByRole('button', { name: day }));
    const moves = within(panel).getByRole('region', { name: 'Moves' });
    expect(within(moves).getByText('Write chapter one').nextSibling).toHaveTextContent(/^\w{3}, \d+(am|pm), was Tue, 6pm$/);
    expect(within(moves).getByText('Write chapter two').nextSibling).toHaveTextContent(/, was Wed, 6pm$/);
    expect(within(moves).getByRole('button', { name: /^Skips 1 practice session/ })).toHaveTextContent('Piano practice Tue');
    // Due Wednesday, the passport has no time left before it's due, with today chosen too.
    const stuck = within(panel).getByRole('region', { name: "Doesn't fit" });
    expect(within(stuck).getByText('45m · due Wed')).toBeVisible();
    expect(within(stuck).getByRole('button', { name: 'Add to this week' })).toHaveAttribute('aria-pressed', 'true');
    // The grid draws the days kept free, and the chapters dashed where they'd go.
    expect(screen.getAllByText('Kept free')).toHaveLength(3);
    expect(within(panel).getByRole('button', { name: 'Move 2 blocks' })).toBeEnabled();
  });

  it('moves, skips and keeps the days free in one go, with one Undo that puts every block, skip, pick and day back', async () => {
    const t = await open();
    await userEvent.click(await screen.findByRole('button', { name: 'Shift days' }));
    const panel = screen.getByRole('region', { name: 'Shift days' });
    for (const day of [/^Today/, /^Tue/, /^Wed/]) await userEvent.click(within(panel).getByRole('button', { name: day }));
    await userEvent.click(within(panel).getByRole('button', { name: 'Move 2 blocks' }));

    expect(await screen.findByText('Moved 3 blocks: 2 to other days, 1 to To schedule.')).toBeVisible();
    expect(screen.queryByRole('region', { name: 'Shift days' })).toBeNull();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Undo' })).toHaveFocus());
    const block = (id: string) => getRecord(t.db, 'time_block', id);
    expect((await block('b-ch1'))?.start).not.toBe(at(TUE, '18:00'));
    expect((await block('b-passport'))?.cancelled).toBe(true);
    expect((await block(`session:piano:${TUE}`))?.cancelled).toBe(true);
    expect((await getRecord(t.db, 'week_pick', weekPickId(WEEK, 'passport')))?.deleted_at ?? null).toBeNull();
    expect(await getRecord(t.db, 'week_plan', weekPlanId(WEEK))).toMatchObject({ kept_free_days: [WEEK, TUE, WED], skipped_sessions: [`piano:${TUE}`] });
    // Each day's heading has its chip, whose × releases it.
    expect(await screen.findByRole('button', { name: 'Stop keeping Tue Nov 3 free' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Stop keeping Wed Nov 4 free' })).toBeVisible();

    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(async () => expect((await block('b-ch1'))?.start).toBe(at(TUE, '18:00')));
    expect((await block('b-passport'))?.cancelled ?? false).toBe(false);
    expect((await block(`session:piano:${TUE}`))?.cancelled ?? false).toBe(false);
    expect((await getRecord(t.db, 'week_pick', weekPickId(WEEK, 'passport')))?.deleted_at).toBeTruthy();
    expect(await getRecord(t.db, 'week_plan', weekPlanId(WEEK))).toMatchObject({ kept_free_days: null, skipped_sessions: null });
    await waitFor(() => expect(screen.queryByRole('button', { name: /^Stop keeping/ })).toBeNull());
  });

  it("a day's chip releases it, with Undo", async () => {
    const t = await open({
      seed: async (w) => {
        await fire(w);
        await w.set('week_plan', weekPlanId(WEEK), { kept_free_days: [TUE, WED] });
      },
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Stop keeping Tue Nov 3 free' }));
    expect(await screen.findByText('Stopped keeping Tue Nov 3 free.')).toBeVisible();
    expect((await getRecord(t.db, 'week_plan', weekPlanId(WEEK)))?.kept_free_days).toEqual([WED]);
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(async () => expect((await getRecord(t.db, 'week_plan', weekPlanId(WEEK)))?.kept_free_days).toEqual([TUE, WED]));
  });

  it('what doesn\'t fit can go to next week or be dropped, and a session ticked off the skips stays', async () => {
    const t = await open();
    await userEvent.click(await screen.findByRole('button', { name: 'Shift days' }));
    const panel = screen.getByRole('region', { name: 'Shift days' });
    for (const day of [/^Today/, /^Tue/, /^Wed/]) await userEvent.click(within(panel).getByRole('button', { name: day }));
    await userEvent.click(within(panel).getByRole('button', { name: 'Add to next week' }));
    await userEvent.click(within(panel).getByRole('button', { name: /^Skips 1 practice session/ }));
    await userEvent.click(within(panel).getByRole('checkbox', { name: /^Skip Piano practice/ }));
    expect(within(panel).getByRole('button', { name: /^Skips 0 practice sessions/ })).toBeVisible();
    await userEvent.click(within(panel).getByRole('button', { name: 'Move 2 blocks' }));

    expect(await screen.findByText('Moved 3 blocks: 2 to other days, 1 to next week.')).toBeVisible();
    expect(await getRecord(t.db, 'week_pick', weekPickId('2026-11-09', 'passport'))).toMatchObject({ minutes: 45, deleted_at: null });
    expect((await getRecord(t.db, 'time_block', `session:piano:${TUE}`))?.cancelled ?? false).toBe(false);
  });

  it('with nothing on the chosen days, the list says Moves 0 and the button keeps them free', async () => {
    await open();
    await userEvent.click(await screen.findByRole('button', { name: 'Shift days' }));
    const panel = screen.getByRole('region', { name: 'Shift days' });
    for (const day of [/^Thu/, /^Fri/]) await userEvent.click(within(panel).getByRole('button', { name: day }));
    expect(within(panel).getByRole('region', { name: 'Moves' })).toHaveTextContent(/^Moves 0$/);
    expect(within(panel).getByRole('button', { name: 'Keep 2 days free' })).toBeEnabled();
  });

  it("a row's title opens its task in the task popup", async () => {
    await open();
    await userEvent.click(await screen.findByRole('button', { name: 'Shift days' }));
    const panel = screen.getByRole('region', { name: 'Shift days' });
    for (const day of [/^Today/, /^Tue/, /^Wed/]) await userEvent.click(within(panel).getByRole('button', { name: day }));
    await userEvent.click(within(within(panel).getByRole('region', { name: 'Moves' })).getByRole('button', { name: 'Write chapter one' }));
    expect(await screen.findByRole('dialog', { name: /Write chapter one/ })).toBeVisible();
    await userEvent.keyboard('{Escape}');
    await userEvent.click(within(within(panel).getByRole('region', { name: "Doesn't fit" })).getByRole('button', { name: 'Renew the passport' }));
    expect(await screen.findByRole('dialog', { name: /Renew the passport/ })).toBeVisible();
  });
});

describe('Shift days, on phone', () => {
  it('at the largest text the days are the strip\'s columns, letter over date, each named in full, and only the picked ones look chosen', async () => {
    await renderScreen('today', { zone: ZONE, seed: fire, layout: 'phone', now: at(TUE, '06:00') });
    await userEvent.click(await screen.findByRole('button', { name: 'Shift days' }));
    const days = within(screen.getByRole('dialog', { name: 'Shift days' })).getByRole('group', { name: 'Days to shift' });
    expect(within(days).getAllByRole('button').map((b) => b.textContent)).toEqual(['Mon', 'Today', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']);
    document.querySelector<HTMLElement>('[data-layout]')!.style.fontSize = '28px';
    act(() => void document.dispatchEvent(new Event('visibilitychange')));
    expect(days).toHaveClass('fixedcols');
    expect(within(days).getAllByRole('button').map((b) => b.textContent)).toEqual(['M2', 'T3', 'W4', 'T5', 'F6', 'S7', 'S8']);
    const [monday, today, wednesday] = within(days).getAllByRole('button');
    expect(monday).toHaveAccessibleName('Monday Nov 2');
    expect(monday).toHaveAttribute('aria-disabled', 'true');
    expect(monday).toHaveAttribute('aria-pressed', 'false');
    expect(today).toHaveAccessibleName('Today, Tuesday Nov 3');
    expect(today).toHaveAttribute('aria-current', 'date');
    await userEvent.click(wednesday!);
    expect(within(days).getAllByRole('button', { pressed: true })).toEqual([wednesday]);
  });

  it("opens from the strip's footer as a sheet, and Today then shows the day kept free", async () => {
    const t = await renderScreen('today', { zone: ZONE, seed: fire, layout: 'phone', now: at(TUE, '06:00') });
    await userEvent.click(await screen.findByRole('button', { name: 'Shift days' }));
    const sheet = screen.getByRole('dialog', { name: 'Shift days' });
    await userEvent.click(within(sheet).getByRole('button', { name: /^Today/ }));
    await userEvent.click(within(sheet).getByRole('button', { name: /^Move \d blocks?$/ }));
    expect(await screen.findByText('Moved 2 blocks to other days.')).toBeVisible();
    expect((await getRecord(t.db, 'week_plan', weekPlanId(WEEK)))?.kept_free_days).toEqual([TUE]);
    expect(await screen.findByRole('button', { name: 'Stop keeping Tue Nov 3 free' })).toBeVisible();
  });

  it('a day gone by is unavailable, drawn unchosen, and pressing it changes nothing', async () => {
    await renderScreen('today', { zone: ZONE, seed: fire, layout: 'phone', now: at(TUE, '06:00') });
    await userEvent.click(await screen.findByRole('button', { name: 'Shift days' }));
    const days = within(screen.getByRole('dialog', { name: 'Shift days' })).getByRole('group', { name: 'Days to shift' });
    const mon = within(days).getByRole('button', { name: /^Mon/ });
    expect(mon).toHaveAttribute('aria-disabled', 'true');
    expect(mon).toHaveAttribute('aria-pressed', 'false');
    await userEvent.click(mon);
    expect(mon).toHaveAttribute('aria-pressed', 'false');
  });
});

describe('what Shift days says it did', () => {
  it.each([
    [{ moved: 2, toSchedule: 1, nextWeek: 0, dropped: 0, skipped: 0 }, 3, 'Moved 3 blocks: 2 to other days, 1 to To schedule.'],
    [{ moved: 2, toSchedule: 0, nextWeek: 0, dropped: 0, skipped: 0 }, 1, 'Moved 2 blocks to other days.'],
    [{ moved: 0, toSchedule: 0, nextWeek: 1, dropped: 1, skipped: 0 }, 2, 'Kept 2 days free: 1 block to next week, 1 block dropped.'],
    [{ moved: 0, toSchedule: 0, nextWeek: 0, dropped: 0, skipped: 0 }, 2, 'Kept 2 days free.'],
  ])('in one colon form: %o over %i days', (counts, days, said) => {
    expect(shiftMessage(counts, days)).toBe(said);
  });
});

