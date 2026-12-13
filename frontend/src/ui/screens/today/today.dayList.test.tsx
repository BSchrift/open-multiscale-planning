import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { getRecord } from '../../../core/records';
import type { Writer } from '../../../core/records';
import { DAY, at, block, dialog, open, task } from './today-testing';

afterEach(cleanup);

// Monday Nov 2, 2pm: five tasks for the day with no time, one with a block, and one left from last week.
const day = async (w: Writer) => {
  const on = (from: string) => ({ schedule: { type: 'once' as const, from }, next_due: from });
  await w.create('project', { title: 'Write the report', state: 'active', start: '2026-10-01', end: '2026-12-31' }, 'p');
  await w.create('task', { kind: 'one_off', title: 'Pay the electricity bill', estimate_min: 15, ...on(DAY) }, 'a1');
  await task(w, 'a2', 'Email Sam the figures', { estimate_min: 15, ...on(DAY) });
  await w.create('task', { kind: 'inbox', title: 'Book a haircut', ...on(DAY) }, 'a3');
  await w.create('task', { kind: 'one_off', title: 'Buy stamps', estimate_min: 15, ...on(DAY) }, 'a4');
  await w.create('task', { kind: 'one_off', title: 'Renew the passport', estimate_min: 30, deadline: true, ...on('2026-11-04') }, 'd1');
  await w.create('task', { kind: 'one_off', title: 'Return the drill', ...on('2026-10-30') }, 'old');
  await task(w, 'b', 'Outline chapter 3', on(DAY));
  await block(w, 'b1', 'b', '15:00', '16:00');
};

const band = () => screen.findByRole('region', { name: 'For today' });
const names = (region: HTMLElement) => within(region).queryAllByRole('checkbox').map((c) => c.getAttribute('aria-label'));
/** A ticked row fades into "N done" when its animation ends, which jsdom never runs. */
const fade = (region: HTMLElement) => {
  for (const row of region.querySelectorAll('.dlrow.leaving')) fireEvent.animationEnd(row);
};

describe("Today's list on phone", () => {
  it('lists the day under its day row, three rows then "2 more", counting what they add up to', async () => {
    await open(day, { layout: 'phone' });
    const list = await band();
    expect(names(list)).toEqual(['Pay the electricity bill done', 'Email Sam the figures done', 'Book a haircut done']);
    const fold = within(list).getByRole('button', { name: /^For today/ });
    expect(fold).toHaveAttribute('aria-expanded', 'true');
    expect(fold).toHaveAccessibleName('For today, 5 tasks, 1 hour 15 minutes, 1 not estimated');
    expect(within(list).getByText('5 · 1h 15m+')).toBeVisible();
    expect(within(list).getByRole('button', { name: 'Book a haircut, Inbox' })).toBeVisible();
    expect(within(list).getByRole('button', { name: 'Pay the electricity bill, One off, 15 minutes' })).toBeVisible();
    // The day's tasks are here, not as chips above the day.
    expect(screen.queryByRole('group', { name: 'Due today' })).toBeNull();

    await userEvent.click(within(list).getByRole('button', { name: '2 more' }));
    expect(names(list)).toEqual(['Pay the electricity bill done', 'Email Sam the figures done', 'Book a haircut done', 'Buy stamps done', 'Renew the passport done']);
    expect(within(list).getByRole('checkbox', { name: 'Buy stamps done' })).toHaveFocus();
    expect(within(list).getByRole('button', { name: 'Renew the passport, One off, due Wednesday' })).toBeVisible();
    expect(within(list).queryByRole('button', { name: /more$/ })).toBeNull();
  });

  it('ticks a row done with Undo: it fades into "1 done", focus goes to the next circle, and Undo puts it back', async () => {
    const t = await open(day, { layout: 'phone' });
    const list = await band();
    await userEvent.click(within(list).getByRole('checkbox', { name: 'Pay the electricity bill done' }));
    expect(await screen.findByText('Marked Pay the electricity bill done.')).toBeVisible();
    await waitFor(async () => expect((await getRecord(t.db, 'task', 'a1'))?.done_at).toBeTruthy());
    act(() => fade(list));
    await waitFor(() => expect(names(list)).toEqual(['Email Sam the figures done', 'Book a haircut done', 'Buy stamps done']));
    expect(within(list).getByRole('checkbox', { name: 'Email Sam the figures done' })).toHaveFocus();
    expect(within(list).getByText('4 · 1h+')).toBeVisible();

    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(async () => expect((await getRecord(t.db, 'task', 'a1'))?.done_at).toBeNull());
    await waitFor(() => expect(names(list)[0]).toBe('Pay the electricity bill done'));
  });

  it('ticks a project task and an Inbox item done, folds what is done under "N done", and unticks there', async () => {
    const t = await open(day, { layout: 'phone' });
    const list = await band();
    for (const name of ['Email Sam the figures', 'Book a haircut']) {
      await userEvent.click(within(list).getByRole('checkbox', { name: `${name} done` }));
      act(() => fade(list));
    }
    await waitFor(async () => expect((await getRecord(t.db, 'task', 'a2'))?.done_at).toBeTruthy());
    await waitFor(async () => expect((await getRecord(t.db, 'task', 'a3'))?.done_at).toBeTruthy());
    await waitFor(() => expect(names(list)).toEqual(['Pay the electricity bill done', 'Buy stamps done', 'Renew the passport done']));
    const done = within(list).getByRole('button', { name: '2 done' });
    expect(done).toHaveAttribute('aria-expanded', 'false');
    await userEvent.click(done);
    const ticked = within(list).getByRole('checkbox', { name: 'Book a haircut done' });
    expect(ticked).toBeChecked();
    await userEvent.click(ticked);
    await waitFor(async () => expect((await getRecord(t.db, 'task', 'a3'))?.done_at).toBeNull());
  });

  it('folds to its heading, which keeps its count, and stays folded on this device', async () => {
    await open(day, { layout: 'phone' });
    const list = await band();
    await userEvent.click(within(list).getByRole('button', { name: /^For today/ }));
    expect(within(list).getByRole('button', { name: /^For today/ })).toHaveAttribute('aria-expanded', 'false');
    expect(within(list).queryAllByRole('checkbox')).toEqual([]);
    expect(within(list).getByText('5 · 1h 15m+')).toBeVisible();
    cleanup();
    await open(day, { layout: 'phone' });
    expect(within(await band()).getByRole('button', { name: /^For today/ })).toHaveAttribute('aria-expanded', 'false');
  });

  it("opens a row's task from its name", async () => {
    await open(day, { layout: 'phone' });
    await userEvent.click(within(await band()).getByRole('button', { name: 'Pay the electricity bill, One off, 15 minutes' }));
    expect(await dialog('Pay the electricity bill')).toBeVisible();
  });

  it('shows nothing with nothing on the day, and Overdue for a time range gone by', async () => {
    await open(async (w) => {
      await w.create('task', { kind: 'one_off', title: 'Return the drill', schedule: { type: 'once', from: '2026-10-30' }, next_due: '2026-10-30' }, 'old');
    }, { layout: 'phone', now: at('09:00') });
    await screen.findByRole('region', { name: "Today's timeline" });
    expect(screen.queryByRole('region', { name: 'For today' })).toBeNull();
    cleanup();
    await open(async (w) => {
      await w.create('task', { kind: 'one_off', title: 'Pick up the parcel', between_from: 540, between_to: 600, schedule: { type: 'once', from: DAY }, next_due: DAY }, 'parcel');
    }, { layout: 'phone' });
    const list = await band();
    expect(within(list).getByRole('button', { name: 'Pick up the parcel, One off, overdue, was due today between 9am and 10am' })).toBeVisible();
    expect(within(list).getByText('Overdue')).toBeVisible();
  });
});

