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

function Row(props: { week: string; icon?: boolean; onGive?(day: string | null): void }) {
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

describe('GiveDay', () => {
  it('says Add day, and a day chosen from the week is given at once, with Undo', async () => {
    const onGive = vi.fn();
    const t = await row({}, { onGive });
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
    await userEvent.click(within(cal).getByRole('radio', { name: 'Thursday, November 5' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(onGive).toHaveBeenCalledExactlyOnceWith('2026-11-05');
    expect(await screen.findByText('Moved Fix the gate to Thursday, no set time')).toBeVisible();
    const given = await screen.findByRole('button', { name: 'Thu, change day: Fix the gate' });
    expect(given).toHaveTextContent(/^Thu$/);
    expect(given).toHaveFocus();
    expect((await getRecord(t.db, 'task', 't1'))?.schedule).toEqual({ type: 'once', from: '2026-11-05', to: null });
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    const back = await screen.findByRole('button', { name: 'Add day: Fix the gate' });
    await waitFor(() => expect(back).toHaveFocus());
  });

  it('takes it out of this week when the day is next week, with Undo', async () => {
    const t = await row({}, { week: '2026-11-09' });
    await t.write((w) => setWeekPick(w, '2026-11-02', 't1', 60));
    const inWeek = async () => !(await getRecord(t.db, 'week_pick', weekPickId('2026-11-02', 't1')))!.deleted_at;
    await userEvent.click(within(await open('Add day: Fix the gate')).getByRole('radio', { name: 'Wednesday, November 11' }));
    await waitFor(async () => expect(await inWeek()).toBe(false));
    await userEvent.click(await screen.findByRole('button', { name: 'Undo' }));
    await waitFor(async () => expect(await inWeek()).toBe(true));
  });

  it("doesn't offer the days gone by, and the arrows move over the rest without choosing", async () => {
    const t = await row();
    const cal = await open('Add day: Fix the gate');
    expect(within(cal).getByRole('radio', { name: 'Monday, November 2' })).toBeDisabled();
    expect(within(cal).getByRole('radio', { name: 'Tuesday, November 3' })).toBeDisabled();
    await userEvent.keyboard('{ArrowLeft}');
    expect(within(cal).getByRole('radio', { name: 'Sunday, November 8' })).toHaveFocus();
    await userEvent.keyboard('{ArrowRight}{ArrowRight}');
    expect(within(cal).getByRole('radio', { name: 'Thursday, November 5' })).toHaveFocus();
    expect((await getRecord(t.db, 'task', 't1'))?.schedule ?? null).toBeNull();
    await userEvent.keyboard('{Enter}');
    expect(await screen.findByRole('button', { name: 'Thu, change day: Fix the gate' })).toBeVisible();
  });

  // Focus goes on to another row's Add day as a day is given, so a held key would otherwise go down the list giving days.
  it('takes no notice of Enter held down', async () => {
    await row();
    const cal = await open('Add day: Fix the gate');
    expect(fireEvent.keyDown(within(cal).getByRole('radio', { current: 'date' }), { key: 'Enter', repeat: true })).toBe(false);
    expect(fireEvent.keyDown(within(cal).getByRole('radio', { current: 'date' }), { key: 'Enter' })).toBe(true);
  });

  it('starts on today when its day is in another week, and takes that day off by name', async () => {
    await row(on('2026-10-30'));
    const cal = await open('Fri Oct 30, change day: Fix the gate');
    expect(within(cal).getByRole('radio', { current: 'date' })).toHaveFocus();
    expect(within(cal).queryByRole('radio', { checked: true })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Remove from Friday' }));
    expect(await screen.findByText('Removed Fix the gate from Friday')).toBeVisible();
    expect(await screen.findByRole('button', { name: 'Add day: Fix the gate' })).toHaveFocus();
  });

  it('keeps Tab inside, on the day the arrows reached', async () => {
    await row();
    const cal = await open('Add day: Fix the gate');
    expect(screen.queryByRole('button', { name: /^Remove from/ })).toBeNull();
    await userEvent.keyboard('{ArrowRight}{ArrowRight}');
    const friday = within(cal).getByRole('radio', { name: 'Friday, November 6' });
    expect(friday).toHaveFocus();
    await userEvent.tab();
    expect(screen.getByRole('button', { name: 'Cancel' })).toHaveFocus();
    await userEvent.tab();
    expect(friday).toHaveFocus();
    await userEvent.tab({ shift: true });
    expect(screen.getByRole('button', { name: 'Cancel' })).toHaveFocus();
  });

  it('takes the day off when its own day is pressed again, one gone by too', async () => {
    const t = await row(on('2026-11-03'));
    const cal = await open('Tue, change day: Fix the gate');
    expect(within(cal).getByRole('radio', { checked: true })).toHaveAccessibleName('Tuesday, November 3');
    await userEvent.click(within(cal).getByRole('radio', { name: 'Tuesday, November 3' }));
    expect(await screen.findByText('Removed Fix the gate from Tuesday')).toBeVisible();
    expect(await screen.findByRole('button', { name: 'Add day: Fix the gate' })).toBeVisible();
    await waitFor(async () => expect((await getRecord(t.db, 'task', 't1'))?.next_due ?? null).toBeNull());
  });

  it('keeps a deadline as its day moves, and says both ends of a run', async () => {
    const t = await row({ ...on('2026-11-05'), deadline: true });
    await userEvent.click(within(await open('Thu, change day: Fix the gate')).getByRole('radio', { name: 'Friday, November 6' }));
    expect(await screen.findByRole('button', { name: 'Fri, change day: Fix the gate' })).toBeVisible();
    expect((await getRecord(t.db, 'task', 't1'))?.deadline).toBe(true);
    await t.write((w) => w.set('task', 't1', { ...on('2026-11-05', '2026-11-07'), deadline: null }));
    expect(await screen.findByRole('button', { name: 'Thu to Sat, change day: Fix the gate' })).toBeVisible();
  });

  it('names a day outside its week with its date, and leaves a repeat to its schedule', async () => {
    const t = await row(on('2026-11-06'), { week: '2026-11-09' });
    expect(await screen.findByRole('button', { name: 'Fri Nov 6, change day: Fix the gate' })).toBeVisible();
    await t.write((w) => w.set('task', 't1', { schedule: { type: 'float', every: 1, unit: 'week' }, next_due: '2026-11-12' }));
    await waitFor(() => expect(screen.queryByRole('button')).toBeNull());
  });

  it('as an icon keeps the same name', async () => {
    await row(on('2026-11-04'), { icon: true });
    expect(await screen.findByRole('button', { name: 'Wed, change day: Fix the gate' })).toHaveTextContent(/^$/);
  });

  it('on phone opens as a sheet, with no Cancel, since a day is given at once', async () => {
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
