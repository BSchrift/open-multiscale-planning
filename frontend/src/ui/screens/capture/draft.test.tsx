import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getRecord, listRecords, setWeekPick } from '../../../core/records';
import type { Writer } from '../../../core/records';
import type { Slot } from '../../../core/slots';
import { renderInApp } from '../../app/testing';
import type { Harness } from '../../app/testing';
import { at, DAY, planned, ZONE } from '../today/today-testing';
import { DraftCapture } from './DraftCapture';

afterEach(cleanup);

// Monday Nov 2 in Chicago, at 2pm. A hold drafted 5:45pm to 6:45pm, with Team sync prep's block at 7pm after it.
async function seed(w: Writer) {
  await planned(w);
  await w.create('project', { title: 'Report', state: 'active', start: '2026-10-01', end: '2026-12-31' }, 'p');
  const task = (id: string, title: string, extra: Record<string, unknown>) => w.create('task', { kind: 'project', project_id: 'p', title, ...extra }, id);
  // To schedule: two picks, one longer than the free time, a one off dated Wednesday, Thursday's stretch, and a count
  // practice whose session today is already placed.
  await task('t1', 'Write the report', { estimate_min: 60 });
  await setWeekPick(w, DAY, 't1', 60);
  await task('t2', 'Plan the offsite', { estimate_min: 120 });
  await setWeekPick(w, DAY, 't2', 120);
  await w.create('task', { kind: 'one_off', title: 'Renew the passport', estimate_min: 30, schedule: { type: 'once', from: '2026-11-04' } }, 'o1');
  await w.create('practice', { title: 'Stretching', target_min: 20, per: 'day', days: [3], preferred_times: [7 * 60], state: 'active' }, 'stretch');
  await w.create('practice', { title: 'Climbing', target_min: 120, per: 'week', sessions: 2, preferred_times: [7 * 60], state: 'active' }, 'climb');
  await w.create('time_block', { practice_id: 'climb', start: at('07:00'), end: at('08:00'), tz: ZONE }, `session:climb:${DAY}`);
  // A practice every day, with a session waiting on each of them.
  await w.create('practice', { title: 'Piano', target_min: 30, per: 'day', state: 'active' }, 'piano');
  // Other open tasks: one whose time is all placed, a one off with no date, two Inbox items with no estimate, and a
  // finished one, which isn't searched.
  await task('t3', 'Team sync prep', { estimate_min: 60 });
  await w.create('time_block', { task_id: 't3', start: at('19:00'), end: at('20:00'), tz: ZONE }, 'b3');
  await w.create('task', { kind: 'one_off', title: 'Book flights', estimate_min: 30 }, 'o2');
  await w.create('task', { kind: 'inbox', title: 'Renew the car tax' }, 'i1');
  // An Inbox item named as a practice is.
  await w.create('task', { kind: 'inbox', title: 'Stretching' }, 'i2');
  await task('t4', 'Old report draft', { estimate_min: 30, done_at: at('09:00') });
}

function Held(props: { close(): void }) {
  const [slot] = useState<Slot>({ date: DAY, start: 17 * 60 + 45, end: 18 * 60 + 45 });
  return <DraftCapture layout="desktop" close={props.close} slot={{ slot, onLength: () => {} }} />;
}

const open = async () => {
  const close = vi.fn();
  const t = await renderInApp(<Held close={close} />, { now: at('14:00'), zone: ZONE, seed });
  await screen.findByRole('option', { name: /^Write the report/ }, { timeout: 5000 });
  return { ...t, close };
};
const field = () => screen.getByRole('combobox', { name: 'Capture to Inbox' });
const names = () => screen.getAllByRole('option').map((o) => o.getAttribute('aria-label'));
const groups = () => screen.queryAllByRole('group').map((g) => g.getAttribute('aria-label'));
const live = async (t: Harness) => (await listRecords(t.db, 'time_block')).filter((b) => !b.deleted_at);

describe('Capture on a calendar’s draft, with the tasks you have', () => {
  it('lists this week’s To schedule: ones that fit first, soonest due first, then longer ones, then its practices in that order', async () => {
    await open();
    expect(groups()).toEqual(['To schedule · 1h 15m free here', 'Practices']);
    // A practice's row doesn't repeat its heading, which a screen reader hears in its name.
    expect(names()).toEqual([
      'Add task to Inbox',
      'Renew the passport, One off · 30m, Fits',
      'Write the report, Project · 1h, Fits',
      'Plan the offsite, Project · 2h, Longer by 45m',
      'Piano, Practice, 30m, Fits',
      "Stretching, Practice, Thursday's session · 20m · usually 7am, Fits",
      'Climbing, Practice, 1 more this week · 1h each, Already on Monday, 7am',
    ]);
    expect(screen.getByRole('option', { name: /^Stretching/ }).textContent).toBe("StretchingThursday's session · 20m · usually 7amFits");
  });

  it('lists a practice with a session waiting on each day once, for the draft’s own day, which picking places here', async () => {
    const t = await open();
    expect(names().filter((n) => n?.startsWith('Piano,'))).toHaveLength(1);
    await userEvent.click(screen.getByRole('option', { name: /^Piano,/ }));
    expect(await screen.findByText('Placed Piano on Mon Nov 2, 5:45pm.')).toBeVisible();
    expect(await getRecord(t.db, 'time_block', `session:piano:${DAY}`)).toMatchObject({ start: at('17:45'), end: at('18:15') });
  });

  it('puts the free time on the first group shown, so it stays when To schedule has nothing that matches', async () => {
    await open();
    await userEvent.type(field(), 'climb');
    expect(groups()).toEqual(['Practices · 1h 15m free here']);
  });

  it('puts practices after every other match, so a task named as a practice comes first', async () => {
    await open();
    await userEvent.type(field(), 'stretch');
    expect(groups()).toEqual(['Inbox · 1h 15m free here', 'Practices']);
    expect(names()).toEqual(['Add task to Inbox: stretch', 'Stretching, Inbox, No estimate, so 30m, Fits', "Stretching, Practice, Thursday's session · 20m · usually 7am, Fits"]);
  });

  it('typing finds other open tasks too, under where they live, by name or project, and leaves out finished ones', async () => {
    await open();
    await userEvent.type(field(), 'renew');
    expect(groups()).toEqual(['To schedule · 1h 15m free here', 'Inbox']);
    expect(names()).toEqual(['Add task to Inbox: renew', 'Renew the passport, One off · 30m, Fits', 'Renew the car tax, Inbox, No estimate, so 30m, Fits']);
    await userEvent.clear(field());
    await userEvent.type(field(), 'report');
    expect(groups()).toEqual(['To schedule · 1h 15m free here', 'Report']);
    expect(names()).toEqual(['Add task to Inbox: report', 'Write the report, Project · 1h, Fits', 'Team sync prep, Report, Project · 1h, all placed, Moves from 7pm']);
    // Not by the Inbox's name: "box" would otherwise list every Inbox item.
    await userEvent.clear(field());
    await userEvent.type(field(), 'box');
    expect(groups()).toEqual([]);
  });

  it('closes the list once nothing matches what’s typed, when only the new task is left, and opens it again as it’s cleared', async () => {
    await open();
    await userEvent.type(field(), 'book the dentist');
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(field()).toHaveAttribute('aria-expanded', 'false');
    await userEvent.clear(field());
    expect(names()[0]).toBe('Add task to Inbox');
  });

  it('picking a task to schedule places a block of its length at the draft’s start, with Undo', async () => {
    const t = await open();
    await userEvent.keyboard('{ArrowDown}{Enter}');
    expect(await screen.findByText('Placed Renew the passport on Mon Nov 2, 5:45pm.')).toBeVisible();
    expect(t.close).toHaveBeenCalledOnce();
    expect((await live(t)).filter((b) => b.task_id === 'o1')).toMatchObject([{ start: at('17:45'), end: at('18:15') }]);
    expect((await listRecords(t.db, 'task')).filter((x) => x.kind === 'inbox')).toHaveLength(2);
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(async () => expect((await live(t)).filter((b) => b.task_id === 'o1')).toEqual([]));
  });

  it('a task whose time is all placed moves its next block there, keeping its length, with Undo', async () => {
    const t = await open();
    await userEvent.type(field(), 'team');
    await userEvent.keyboard('{ArrowDown}{Enter}');
    expect(await screen.findByText('Moved Team sync prep to Mon Nov 2, 5:45pm.')).toBeVisible();
    expect(await getRecord(t.db, 'time_block', 'b3')).toMatchObject({ start: at('17:45'), end: at('18:45') });
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(async () => expect(await getRecord(t.db, 'time_block', 'b3')).toMatchObject({ start: at('19:00') }));
  });

  it('one that lands on a block asks first, as a drop does: Cancel brings Capture back, and Keep both places it', async () => {
    const t = await open();
    await userEvent.click(screen.getByRole('option', { name: /^Plan the offsite/ }));
    const ask = await screen.findByRole('dialog', { name: 'Schedule both at the same time?' });
    expect(within(ask).getByText('Plan the offsite overlaps Team sync prep.')).toBeVisible();
    expect(screen.queryByRole('combobox', { name: 'Capture to Inbox' })).toBeNull();
    await userEvent.click(within(ask).getByRole('button', { name: 'Cancel' }));
    expect(await screen.findByRole('combobox', { name: 'Capture to Inbox' })).toBeVisible();
    expect(t.close).not.toHaveBeenCalled();
    expect((await live(t)).filter((b) => b.task_id === 't2')).toEqual([]);
    await userEvent.click(screen.getByRole('option', { name: /^Plan the offsite/ }));
    await userEvent.click(within(await screen.findByRole('dialog', { name: 'Schedule both at the same time?' })).getByRole('button', { name: 'Keep both' }));
    await waitFor(async () => expect((await live(t)).filter((b) => b.task_id === 't2')).toMatchObject([{ start: at('17:45'), end: at('19:45') }]));
    expect(t.close).toHaveBeenCalledOnce();
    expect(await getRecord(t.db, 'time_block', 'b3')).toMatchObject({ start: at('19:00') });
  });

  it('a set day’s session waiting for another day is placed here as that day’s, for this week only', async () => {
    const t = await open();
    await userEvent.click(screen.getByRole('option', { name: /^Stretching/ }));
    expect(await screen.findByText('Placed Stretching on Mon Nov 2, 5:45pm.')).toBeVisible();
    expect(await getRecord(t.db, 'time_block', 'session:stretch:2026-11-05')).toMatchObject({ start: at('17:45'), end: at('18:05') });
  });

  it('a practice that already has its session that day can’t be picked', async () => {
    const t = await open();
    const climbing = screen.getByRole('option', { name: /^Climbing/ });
    expect(climbing).toHaveAttribute('aria-disabled', 'true');
    await act(async () => climbing.click());
    expect(t.close).not.toHaveBeenCalled();
    expect((await live(t)).filter((b) => b.practice_id === 'climb')).toHaveLength(1);
  });
});
