import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { backlogId } from '../../../core/backlog';
import { getRecord, setWeekPick, weekPickId } from '../../../core/records';
import type { Writer } from '../../../core/records';
import type { Fields } from '../../../core/types';
import type { Layout } from '../../app/registry';
import { pickFrom, renderScreen } from '../../app/testing';
import type { Harness } from '../../app/testing';
import { EST_STEPS } from '../../components/EstimateSlider';

afterEach(cleanup);

// Monday Nov 2, 2pm in Chicago.
const THIS = '2026-11-02';
const NEXT = '2026-11-09';

async function open(fields: Fields<'task'>, options: { layout?: Layout; more?(w: Writer): Promise<unknown> } = {}) {
  const close = vi.fn();
  const t = await renderScreen('task', {
    layout: options.layout ?? 'desktop',
    seed: async (w) => {
      await w.create('objective', { title: 'Home', state: 'active' }, 'g1');
      await w.create('project', { objective_id: 'g1', title: 'Garden', state: 'active', start: '2026-10-01', end: '2026-12-15' }, 'p1');
      await w.create('task', { kind: 'one_off', title: 'Order the seeds', estimate_min: 45, ...fields }, 't');
      await options.more?.(w);
    },
    presentation: 'overlay',
    params: { task: 't' },
    close,
  });
  const popup = await screen.findByRole('dialog', { name: 'Order the seeds' });
  return { t, close, popup, picks: () => picksOf(t) };
}

async function picksOf(t: Harness) {
  const minutes = async (week: string) => {
    const p = await getRecord(t.db, 'week_pick', weekPickId(week, 't'));
    return p && !p.deleted_at ? p.minutes : null;
  };
  return [await minutes(THIS), await minutes(NEXT)];
}

const pill = (popup: HTMLElement, week: 'this' | 'next') => within(popup).getByRole('button', { name: `Add to ${week} week` });
const pressed = (popup: HTMLElement) => (['this', 'next'] as const).filter((w) => pill(popup, w).getAttribute('aria-pressed') === 'true');
const weeks = (popup: HTMLElement) => within(popup).queryByRole('group', { name: 'Add to a week' });
const save = (popup: HTMLElement) => userEvent.click(within(popup).getByRole('button', { name: 'Save' }));
const PROJECT = { kind: 'project', project_id: 'p1' } as const;
const placed = (w: Writer) => w.create('time_block', { task_id: 't', start: '2026-11-05T16:00:00Z', end: '2026-11-05T16:45:00Z', tz: 'America/Chicago' }, 'b1');

describe('the week in the task popup', () => {
  for (const layout of ['desktop', 'phone'] as const) {
    it(`adds a task to this week on Save, as Add day saves, with Undo (${layout})`, async () => {
      const { t, close, popup, picks } = await open(PROJECT, { layout });
      const order = [...popup.querySelectorAll('.ssfield, .weekpills, .whenadd > .btn, .tagfieldsec')].map((e) => (e.matches('.ssfield') ? 'Belongs to' : e.matches('.weekpills') ? 'Week' : e.matches('.tagfieldsec') ? 'Tags' : e.textContent));
      expect(order).toEqual(['Belongs to', 'Week', 'Add day', 'Add deadline', 'Tags']);
      expect(pressed(popup)).toEqual([]);
      await userEvent.click(pill(popup, 'this'));
      expect(pressed(popup)).toEqual(['this']);
      expect(await picks()).toEqual([null, null]);
      // Left without Save, it says so, as any change here does.
      await userEvent.keyboard('{Escape}');
      expect(within(popup).getByRole('alert')).toHaveTextContent("Your changes aren't saved.");
      await save(popup);
      expect(await screen.findByText('Saved Order the seeds. Added to this week.')).toBeVisible();
      expect(close).toHaveBeenCalled();
      expect(await picks()).toEqual([45, null]);
      await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
      await waitFor(async () => expect(await picks()).toEqual([null, null]));
      expect(await t.db.all('SELECT * FROM time_block')).toEqual([]);
    });
  }

  it('moves one in this week to the next with a new estimate and a new home, in one change', async () => {
    const { t, popup, picks } = await open({}, { more: (w) => setWeekPick(w, THIS, 't', 45) });
    expect(pressed(popup)).toEqual(['this']);
    await userEvent.click(pill(popup, 'next'));
    expect(pressed(popup)).toEqual(['next']);
    fireEvent.change(within(popup).getByRole('slider', { name: 'Time estimate' }), { target: { value: String(EST_STEPS.indexOf(30)) } });
    await pickFrom(within(popup).getByLabelText('Belongs to'), 'Garden, Project end');
    await save(popup);
    expect(await screen.findByText('Moved Order the seeds to Garden, Project end. Moved to next week.')).toBeVisible();
    expect(await picks()).toEqual([null, 30]);
    expect(await getRecord(t.db, 'task', 't')).toMatchObject({ kind: 'project', project_id: 'p1', estimate_min: 30 });
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(async () => expect(await picks()).toEqual([45, null]));
    expect(await getRecord(t.db, 'task', 't')).toMatchObject({ kind: 'one_off' });
  });

  it('takes one out of the week it’s in, and pressed on and off again changes nothing', async () => {
    const first = await open(PROJECT, { more: (w) => setWeekPick(w, NEXT, 't', 45) });
    expect(pressed(first.popup)).toEqual(['next']);
    await userEvent.click(pill(first.popup, 'next'));
    await userEvent.click(pill(first.popup, 'next'));
    await userEvent.keyboard('{Escape}');
    expect(first.close).toHaveBeenCalled();
    await userEvent.click(pill(first.popup, 'next'));
    expect(pressed(first.popup)).toEqual([]);
    await save(first.popup);
    await screen.findByText('Saved Order the seeds. Removed from next week.');
    expect(await first.picks()).toEqual([null, null]);
  });

  it('isn’t there for the Inbox, and comes with a home chosen in Belongs to, saved with the move', async () => {
    const { popup, picks } = await open({ kind: 'inbox' });
    expect(weeks(popup)).toBeNull();
    await pickFrom(within(popup).getByLabelText('Belongs to'), 'One offs');
    await userEvent.click(pill(popup, 'this'));
    await save(popup);
    await screen.findByText('Moved Order the seeds to One offs. Added to this week.');
    expect(await picks()).toEqual([45, null]);
  });

  it('makes way for a day, which says its week itself, and comes back with Clear day', async () => {
    const { t, popup, picks } = await open(PROJECT);
    await userEvent.click(pill(popup, 'this'));
    await userEvent.click(within(popup).getByRole('button', { name: 'Add day' }));
    // Gone as the day is being chosen, so the field doesn't move once it is.
    expect(weeks(popup)).toBeNull();
    await userEvent.type(within(popup).getByLabelText('Day'), '2026-11-12');
    expect(weeks(popup)).toBeNull();
    await userEvent.click(within(popup).getByRole('button', { name: 'Clear day' }));
    expect(pressed(popup)).toEqual(['this']);
    await userEvent.click(within(popup).getByRole('button', { name: 'Add day' }));
    await userEvent.type(within(popup).getByLabelText('Day'), '2026-11-12');
    await save(popup);
    await screen.findByText('Saved Order the seeds.');
    expect(await getRecord(t.db, 'task', 't')).toMatchObject({ next_due: '2026-11-12' });
    // The day's, not this week's.
    expect(await picks()).toEqual([null, null]);
  });

  it('isn’t there for a repeat, whose days are its schedule’s, nor a done task, but is for a day gone by', async () => {
    const repeat = await open({ schedule: { type: 'recurring', every: 1, unit: 'week', anchor: '2026-11-05' }, next_due: '2026-11-05' });
    expect(weeks(repeat.popup)).toBeNull();
    cleanup();
    const done = await open({ done_at: '2026-11-02T15:00:00Z' });
    expect(weeks(done.popup)).toBeNull();
    cleanup();
    const late = await open({ schedule: { type: 'once', from: '2026-10-29' }, next_due: '2026-10-29' });
    await userEvent.click(pill(late.popup, 'this'));
    await save(late.popup);
    await screen.findByText('Saved Order the seeds. Added to this week.');
    expect(await late.picks()).toEqual([45, null]);
  });

  it('adds a task in a goal’s backlog, which has no day, and one moved to it', async () => {
    const more = (w: Writer) => w.create('project', { objective_id: 'g1', title: 'Backlog', state: 'active' }, backlogId('g1'));
    const there = await open({ kind: 'project', project_id: backlogId('g1') }, { more });
    await userEvent.click(pill(there.popup, 'next'));
    await save(there.popup);
    await screen.findByText('Saved Order the seeds. Added to next week.');
    expect(await there.picks()).toEqual([null, 45]);
    cleanup();
    const moved = await open({}, { more });
    await pickFrom(within(moved.popup).getByLabelText('Belongs to'), 'Home, No project');
    await userEvent.click(pill(moved.popup, 'this'));
    await save(moved.popup);
    await screen.findByText('Moved Order the seeds to Home, No project. Added to this week.');
    expect(await moved.picks()).toEqual([45, null]);
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(async () => expect(await moved.picks()).toEqual([null, null]));
  });

  it('Later takes it out of its week at once, and a week chosen after brings it back', async () => {
    const { t, popup, picks } = await open({}, { more: (w) => setWeekPick(w, THIS, 't', 45) });
    expect(pressed(popup)).toEqual(['this']);
    await userEvent.click(within(popup).getByRole('button', { name: 'Later' }));
    await userEvent.click(await screen.findByRole('menuitem', { name: 'No date' }));
    await within(popup).findByRole('button', { name: 'Bring back' });
    await waitFor(() => expect(pressed(popup)).toEqual([]));
    await userEvent.click(pill(popup, 'next'));
    await save(popup);
    await screen.findByText('Saved Order the seeds. Added to next week.');
    expect(await picks()).toEqual([null, 45]);
    expect((await getRecord(t.db, 'task', 't'))!.later_on ?? null).toBeNull();
  });

  for (const layout of ['desktop', 'phone'] as const) {
    it(`is in the week of a block still to come, and Save asks whether that goes too (${layout})`, async () => {
      const { t, close, popup, picks } = await open(PROJECT, { layout, more: placed });
      expect(pressed(popup)).toEqual(['this']);
      await userEvent.click(pill(popup, 'this'));
      await save(popup);
      let ask = await screen.findByRole('dialog', { name: 'Remove Order the seeds from this week' });
      await userEvent.keyboard('{Escape}');
      // Esc leaves it all as it was, in the popup still.
      expect(ask).not.toBeInTheDocument();
      expect(close).not.toHaveBeenCalled();
      expect((await getRecord(t.db, 'time_block', 'b1'))!.cancelled).toBeFalsy();
      await userEvent.click(pill(popup, 'next'));
      await save(popup);
      ask = await screen.findByRole('dialog', { name: 'Move Order the seeds to next week' });
      expect(within(ask).getAllByRole('button').map((b) => b.textContent)).toEqual([...(layout === 'phone' ? [''] : []), 'Cancel', 'Keep its block', 'Take its block off too']);
      await userEvent.click(within(ask).getByRole('button', { name: 'Take its block off too' }));
      await screen.findByText('Saved Order the seeds. Moved to next week.');
      expect(await picks()).toEqual([null, 45]);
      expect((await getRecord(t.db, 'time_block', 'b1'))!.cancelled).toBe(true);
      await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
      await waitFor(async () => expect(await picks()).toEqual([null, null]));
      expect((await getRecord(t.db, 'time_block', 'b1'))!.cancelled).toBeFalsy();
    });
  }

  it('saves once however many times Save is pressed', async () => {
    const { popup, picks } = await open(PROJECT);
    await userEvent.click(pill(popup, 'this'));
    const button = within(popup).getByRole('button', { name: 'Save' });
    fireEvent.click(button);
    fireEvent.click(button);
    await screen.findByText('Saved Order the seeds. Added to this week.');
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(async () => expect(await picks()).toEqual([null, null]));
  });

  it('keeps a week chosen and not saved as a block is added elsewhere, but not once Later parks the task', async () => {
    const { t, popup } = await open({});
    await userEvent.click(pill(popup, 'next'));
    await t.write(placed);
    await waitFor(async () => expect(await getRecord(t.db, 'time_block', 'b1')).toBeTruthy());
    expect(pressed(popup)).toEqual(['next']);
    await userEvent.click(within(popup).getByRole('button', { name: 'Later' }));
    await userEvent.click(await screen.findByRole('menuitem', { name: 'No date' }));
    await within(popup).findByRole('button', { name: 'Bring back' });
    await waitFor(() => expect(pressed(popup)).toEqual([]));
  });

  it('turned off before a day is added, still comes out of its week', async () => {
    const { t, popup, picks } = await open(PROJECT, { more: (w) => setWeekPick(w, THIS, 't', 45) });
    await userEvent.click(pill(popup, 'this'));
    await userEvent.click(within(popup).getByRole('button', { name: 'Add day' }));
    await userEvent.type(within(popup).getByLabelText('Day'), '2026-11-12');
    await save(popup);
    await screen.findByText('Saved Order the seeds. Removed from this week.');
    expect(await picks()).toEqual([null, null]);
    expect(await getRecord(t.db, 'task', 't')).toMatchObject({ next_due: '2026-11-12' });
  });

  it('stays away while a year is half typed', async () => {
    const { popup } = await open(PROJECT);
    await userEvent.click(within(popup).getByRole('button', { name: 'Add day' }));
    // What Chrome reports as 2026 is typed.
    for (const date of ['0002-11-12', '0020-11-12', '0202-11-12', '2026-11-12']) {
      fireEvent.change(within(popup).getByLabelText('Day'), { target: { value: date } });
      expect(weeks(popup)).toBeNull();
    }
  });

  it('with the block kept, is in the week it was moved to, or stays in the week it was only there by', async () => {
    const moved = await open({ ...PROJECT, estimate_min: 180 }, { more: placed });
    await userEvent.click(pill(moved.popup, 'next'));
    await save(moved.popup);
    await userEvent.click(await screen.findByRole('button', { name: 'Keep its block' }));
    await screen.findByText('Saved Order the seeds. Moved to next week.');
    expect(await moved.picks()).toEqual([null, 135]);
    await waitFor(() => expect(pressed(moved.popup)).toEqual(['next']));
    cleanup();

    const kept = await open(PROJECT, { more: placed });
    const before = await kept.t.db.all('SELECT * FROM outbox');
    await userEvent.click(pill(kept.popup, 'this'));
    await save(kept.popup);
    await userEvent.click(await screen.findByRole('button', { name: 'Keep its block' }));
    await waitFor(() => expect(kept.close).toHaveBeenCalled());
    // Nothing changed, so it says nothing.
    expect(screen.queryByText(/^Saved/)).toBeNull();
    expect(await kept.t.db.all('SELECT * FROM outbox')).toEqual(before);
  });
});
