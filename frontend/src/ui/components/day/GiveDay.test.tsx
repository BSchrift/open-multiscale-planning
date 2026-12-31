import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getRecord, setWeekPick, weekPickId } from '../../../core/records';
import type { Fields } from '../../../core/types';
import { useQuery } from '../../app/store';
import { renderInApp } from '../../app/testing';
import type { HarnessOptions } from '../../app/testing';
import { GiveDay } from './GiveDay';

afterEach(cleanup);

// The harness clock is Monday Nov 2, 2026; these are set on that Wednesday, with two days gone by.
const WEDNESDAY = '2026-11-04T20:00:00Z';

function Row(props: { week: string; day?: string; onGive?(day: string | null): void; onTakeOut?(): void }) {
  const task = useQuery((sql) => getRecord(sql, 'task', 't1'), []).data;
  return task ? <GiveDay task={task} today="2026-11-04" {...props} /> : null;
}

const row = (fields: Fields<'task'> = {}, props: Partial<Parameters<typeof Row>[0]> = {}, options: HarnessOptions = {}) =>
  renderInApp(<Row week="2026-11-02" {...props} />, {
    now: WEDNESDAY,
    seed: (w) => w.create('task', { kind: 'one_off', title: 'Fix the gate', estimate_min: 60, ...fields }, 't1'),
    ...options,
  });

const on = (from: string, to: string | null = null) => ({ schedule: { type: 'once' as const, from, to }, next_due: from });
const open = async (name: string) => {
  await userEvent.click(await screen.findByRole('button', { name }));
  return screen.getByRole('radiogroup', { name: 'Fix the gate' });
};

const radio = (cal: HTMLElement, name: string) => within(cal).getByRole('radio', { name });
const button = (name: string) => screen.getByRole('button', { name });

describe('GiveDay', () => {
  it('says Add day, opens on today, and a day pressed is only chosen till the button that names it gives it, with Undo', async () => {
    const onGive = vi.fn();
    const t = await row({}, { onGive });
    expect(await screen.findByRole('button', { name: 'Add day: Fix the gate' })).toHaveTextContent(/^Add day$/);
    const cal = await open('Add day: Fix the gate');
    const days = within(cal).getAllByRole('radio');
    expect(days.map((d) => d.getAttribute('aria-label'))).toEqual([
      'Monday, November 2',
      'Tuesday, November 3',
      'Wednesday, November 4',
      'Thursday, November 5',
      'Friday, November 6',
      'Saturday, November 7',
      'Sunday, November 8',
    ]);
    expect(within(cal).getByRole('radio', { current: 'date' })).toHaveFocus();
    expect(within(cal).getByRole('radio', { current: 'date' })).toBeChecked();
    expect(button('Add to today')).toBeEnabled();
    await userEvent.click(radio(cal, 'Friday, November 6'));
    expect(radio(cal, 'Friday, November 6')).toBeChecked();
    expect(button('Add to Friday')).toBeEnabled();
    // Pressed again, it's still the one chosen.
    await userEvent.click(radio(cal, 'Friday, November 6'));
    expect(radio(cal, 'Friday, November 6')).toBeChecked();
    expect(onGive).not.toHaveBeenCalled();
    expect((await getRecord(t.db, 'task', 't1'))?.schedule ?? null).toBeNull();
    await userEvent.click(button('Add to Friday'));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(onGive).toHaveBeenCalledExactlyOnceWith('2026-11-06');
    expect(await screen.findByText('Added Fix the gate to Friday, no set time')).toBeVisible();
    const given = await screen.findByRole('button', { name: 'Friday, change day: Fix the gate' });
    expect(given).toHaveTextContent(/^Fri$/);
    expect(given).toHaveFocus();
    expect((await getRecord(t.db, 'task', 't1'))?.schedule).toEqual({ type: 'once', from: '2026-11-06', to: null });
    await userEvent.click(button('Undo'));
    const back = await screen.findByRole('button', { name: 'Add day: Fix the gate' });
    await waitFor(() => expect(back).toHaveFocus());
  });

  it('opens on the day shown, and closed, forgets the day chosen', async () => {
    await row({}, { day: '2026-11-07' });
    const cal = await open('Add day: Fix the gate');
    expect(radio(cal, 'Saturday, November 7')).toBeChecked();
    await userEvent.click(radio(cal, 'Thursday, November 5'));
    expect(button('Add to tomorrow')).toBeEnabled();
    await userEvent.click(button('Cancel'));
    await open('Add day: Fix the gate');
    expect(button('Add to Saturday')).toBeEnabled();
  });

  it('takes it out of this week when the day is next week, with Undo', async () => {
    const t = await row({}, { week: '2026-11-09' });
    await t.write((w) => setWeekPick(w, '2026-11-02', 't1', 60));
    const inWeek = async () => !(await getRecord(t.db, 'week_pick', weekPickId('2026-11-02', 't1')))!.deleted_at;
    const cal = await open('Add day: Fix the gate');
    // Today isn't in it, so it opens on its first day.
    expect(radio(cal, 'Monday, November 9')).toBeChecked();
    await userEvent.click(radio(cal, 'Wednesday, November 11'));
    await userEvent.click(button('Add to Wednesday Nov 11'));
    await waitFor(async () => expect(await inWeek()).toBe(false));
    await userEvent.click(await screen.findByRole('button', { name: 'Undo' }));
    await waitFor(async () => expect(await inWeek()).toBe(true));
  });

  it("doesn't offer the days gone by; the arrows choose from the rest, writing nothing, and Enter gives the one chosen", async () => {
    const t = await row();
    const cal = await open('Add day: Fix the gate');
    expect(radio(cal, 'Monday, November 2')).toBeDisabled();
    expect(radio(cal, 'Tuesday, November 3')).toBeDisabled();
    await userEvent.keyboard('{ArrowLeft}');
    expect(radio(cal, 'Sunday, November 8')).toHaveFocus();
    expect(radio(cal, 'Sunday, November 8')).toBeChecked();
    await userEvent.keyboard('{ArrowRight}{ArrowRight}');
    expect(radio(cal, 'Thursday, November 5')).toHaveFocus();
    expect(button('Add to tomorrow')).toBeEnabled();
    expect((await getRecord(t.db, 'task', 't1'))?.schedule ?? null).toBeNull();
    await userEvent.keyboard('{Enter}');
    expect(await screen.findByRole('button', { name: 'Thursday, change day: Fix the gate' })).toBeVisible();
  });

  it('gives today with Enter twice, but takes no notice of Enter held down', async () => {
    const onGive = vi.fn();
    await row({}, { onGive });
    (await screen.findByRole('button', { name: 'Add day: Fix the gate' })).focus();
    // Focus goes on to another row's Add day as a day is given, which a held key would otherwise open, and so on down.
    expect(fireEvent.keyDown(button('Add day: Fix the gate'), { key: 'Enter', repeat: true })).toBe(false);
    await userEvent.keyboard('{Enter}');
    fireEvent.keyDown(screen.getByRole('radio', { current: 'date' }), { key: 'Enter', repeat: true });
    expect(onGive).not.toHaveBeenCalled();
    await userEvent.keyboard('{Enter}');
    expect(onGive).toHaveBeenCalledExactlyOnceWith('2026-11-04');
  });

  it('opens on today when its day is in another week, and takes that day off by name', async () => {
    await row(on('2026-10-30'));
    const cal = await open('Fri Oct 30, change day: Fix the gate');
    expect(within(cal).getByRole('radio', { current: 'date' })).toBeChecked();
    expect(button('Move to today')).toBeEnabled();
    await userEvent.click(button('Remove from Friday Oct 30'));
    expect(await screen.findByText('Removed Fix the gate from Friday Oct 30')).toBeVisible();
    expect(await screen.findByRole('button', { name: 'Add day: Fix the gate' })).toHaveFocus();
  });

  it('closes on a second press of what opened it', async () => {
    await row();
    await open('Add day: Fix the gate');
    await userEvent.click(button('Add day: Fix the gate'));
    expect(screen.queryByRole('dialog')).toBeNull();
    await open('Add day: Fix the gate');
    expect(screen.getByRole('dialog')).toBeVisible();
  });

  it('says today for a day of today', async () => {
    await row(on('2026-11-04'));
    expect(await screen.findByRole('button', { name: 'Today, change day: Fix the gate' })).toHaveTextContent(/^Today$/);
  });

  it('keeps Tab inside, from the day chosen to the button that gives it', async () => {
    await row();
    const cal = await open('Add day: Fix the gate');
    expect(screen.queryByRole('button', { name: /^Remove from/ })).toBeNull();
    await userEvent.keyboard('{ArrowRight}{ArrowRight}');
    const friday = radio(cal, 'Friday, November 6');
    expect(friday).toHaveFocus();
    await userEvent.tab();
    expect(button('Cancel')).toHaveFocus();
    await userEvent.tab();
    expect(button('Add to Friday')).toHaveFocus();
    await userEvent.tab();
    expect(friday).toHaveFocus();
  });

  it("opens on its own day, which there's no moving to, and takes it off", async () => {
    const t = await row(on('2026-11-05'));
    const cal = await open('Thursday, change day: Fix the gate');
    expect(radio(cal, 'Thursday, November 5')).toBeChecked();
    expect(button('Move')).toBeDisabled();
    await userEvent.keyboard('{Enter}');
    expect(screen.getByRole('dialog')).toBeVisible();
    await userEvent.click(button('Remove from tomorrow'));
    expect(await screen.findByText('Removed Fix the gate from tomorrow')).toBeVisible();
    expect(await screen.findByRole('button', { name: 'Add day: Fix the gate' })).toBeVisible();
    await waitFor(async () => expect((await getRecord(t.db, 'task', 't1'))?.next_due ?? null).toBeNull());
  });

  it('moves one whose day has gone by to today, or takes that day off', async () => {
    await row(on('2026-11-03'));
    const cal = await open('Tuesday, change day: Fix the gate');
    expect(radio(cal, 'Tuesday, November 3')).toBeDisabled();
    expect(button('Remove from Tuesday Nov 3')).toBeVisible();
    await userEvent.click(button('Move to today'));
    expect(await screen.findByText('Moved Fix the gate to today, no set time')).toBeVisible();
  });

  it('says the deadline of a task that has one, and leaves it where it is as the day is given, moved and taken off', async () => {
    const t = await row({ ...on('2026-11-06'), deadline: true });
    const task = () => getRecord(t.db, 'task', 't1');
    // With only a deadline it has no day yet.
    let cal = await open('Add day: Fix the gate');
    expect(screen.getByRole('dialog')).toHaveTextContent('Due Fri');
    await userEvent.click(radio(cal, 'Thursday, November 5'));
    await userEvent.click(button('Add to tomorrow'));
    expect(await screen.findByText('Added Fix the gate to tomorrow, no set time')).toBeVisible();
    expect(await task()).toMatchObject({ ...on('2026-11-06'), deadline: true, planned_for: { from: '2026-11-05' } });

    // After it, it's warned of, and allowed.
    cal = await open('Thursday, change day: Fix the gate');
    await userEvent.click(radio(cal, 'Saturday, November 7'));
    expect(screen.getByText('Planned after its deadline (Nov 6)')).toBeVisible();
    await userEvent.click(button('Move to Saturday'));
    expect(await screen.findByText('Moved Fix the gate to Saturday, after its deadline')).toBeVisible();
    expect(await task()).toMatchObject({ ...on('2026-11-06'), deadline: true, planned_for: { from: '2026-11-07' } });

    await open('Saturday, change day: Fix the gate');
    await userEvent.click(button('Remove from Saturday'));
    await screen.findByRole('button', { name: 'Add day: Fix the gate' });
    expect(await task()).toMatchObject({ ...on('2026-11-06'), deadline: true, planned_for: null });
    await userEvent.click(button('Undo'));
    await waitFor(async () => expect(await task()).toMatchObject({ planned_for: { from: '2026-11-07' } }));
  });

  it('says both ends of a run', async () => {
    await row(on('2026-11-05', '2026-11-07'));
    expect(await screen.findByRole('button', { name: 'Thu to Sat, change day: Fix the gate' })).toBeVisible();
  });

  it('names a day outside its week with its date, and leaves a repeat to its schedule', async () => {
    const t = await row(on('2026-11-06'), { week: '2026-11-09' });
    expect(await screen.findByRole('button', { name: 'Fri Nov 6, change day: Fix the gate' })).toBeVisible();
    await t.write((w) => w.set('task', 't1', { schedule: { type: 'float', every: 1, unit: 'week' }, next_due: '2026-11-12' }));
    await waitFor(() => expect(screen.queryByRole('button')).toBeNull());
  });

  it('takes one added to the week out of it, by the name of the week, once no day of its own keeps it there', async () => {
    const onTakeOut = vi.fn();
    const t = await row({}, { onTakeOut });
    await open('Add day: Fix the gate');
    await userEvent.click(button('Remove from this week'));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(onTakeOut).toHaveBeenCalledOnce();
    await t.write((w) => w.set('task', 't1', on('2026-11-05')));
    await open('Thursday, change day: Fix the gate');
    expect(screen.queryByRole('button', { name: 'Remove from this week' })).toBeNull();
    cleanup();
    await row({}, { onTakeOut, week: '2026-11-09' });
    await open('Add day: Fix the gate');
    expect(button('Remove from next week')).toBeVisible();
  });

  it('on phone opens as a sheet, with × in place of Cancel', async () => {
    await row({}, {}, { layout: 'phone' });
    await open('Add day: Fix the gate');
    const sheet = screen.getByRole('dialog', { name: 'Day for Fix the gate' });
    expect(sheet).toHaveAttribute('aria-modal', 'true');
    expect(within(sheet).getByRole('heading', { name: 'Fix the gate' })).toBeVisible();
    expect(within(sheet).queryByRole('button', { name: 'Cancel' })).toBeNull();
    await userEvent.click(within(sheet).getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});
