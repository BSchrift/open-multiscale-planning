import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { fixedClock } from '../../../core/clock';
import { getRecord, listRecords } from '../../../core/records';
import type { Writer } from '../../../core/records';
import { chooseOption, expectItemRows, renderScreen, shownText } from '../../app/testing';
import { moreLine } from './moreLine';

afterEach(cleanup);

// The harness clock is Monday Nov 2, 2pm in Chicago.
async function seedList(w: Writer) {
  await w.create('task', { kind: 'one_off', title: 'Mend the gate', schedule: { type: 'once', from: '2026-11-03', to: '2026-11-06' }, next_due: '2026-11-03', estimate_min: 60 }, 'range');
  await w.create('task', { kind: 'one_off', title: 'Tidy the shed', schedule: { type: 'once' } }, 'undated');
  await w.create('task', { kind: 'one_off', title: 'Return the drill', schedule: { type: 'once', from: '2026-11-07' }, next_due: '2026-11-07' }, 'day');
  await w.create('task', { kind: 'one_off', title: 'Feed the fish', schedule: { type: 'recurring', every: 1, unit: 'week', anchor: '2026-11-02' }, next_due: '2026-11-09' }, 'weekly');
  await w.create('task', { kind: 'one_off', title: 'Sharpen the knives', schedule: { type: 'float', every: 6, unit: 'week' } }, 'float');
  await w.create('task', { kind: 'project', project_id: 'p', title: 'Write the report' }, 'project-task');
  await w.create('time_block', { task_id: 'day', start: '2026-11-07T15:00:00Z', end: '2026-11-07T16:00:00Z', tz: 'America/Chicago' }, 'day-block');
}

const checkboxes = (within_: HTMLElement = document.body) => within(within_).getAllByRole('checkbox').map((c) => c.getAttribute('aria-label'));
const box = (title: string) => screen.getByRole('checkbox', { name: `${title} done` });
const lineOf = (title: string) => shownText(box(title).closest('.taskline')!.querySelector('.dlmeta')!);
/** Add one off, and the form it opens. */
const addForm = async () => {
  await userEvent.click(await screen.findByRole('button', { name: 'Add one off' }));
  return screen.getByRole('dialog', { name: 'Add a one off' });
};
const repeating = () => screen.getByRole('region', { name: 'Repeating' });

describe('One offs on desktop', () => {
  it('lists one-time ones soonest first with undated last, then the repeating ones apart', async () => {
    await renderScreen('oneoffs', { seed: seedList });
    expect(await screen.findByRole('heading', { name: 'One offs', level: 1 })).toBeInTheDocument();
    await screen.findByText('Mend the gate');
    expect(checkboxes()).toEqual(['Mend the gate done', 'Return the drill done', 'Tidy the shed done', 'Feed the fish done', 'Sharpen the knives done']);
    expect(checkboxes(repeating())).toEqual(['Feed the fish done', 'Sharpen the knives done']);
    expect(lineOf('Mend the gate')).toBe('Tomorrow to Fri, 1h');
    expect(box('Tidy the shed').closest('.taskline')!.querySelector('.dlmeta')).toBeNull();
    expect(lineOf('Feed the fish')).toBe('Weekly, next Mon Nov 9');
    expect(lineOf('Sharpen the knives')).toBe('6 weeks after last done, next after first done');
    expect(screen.queryByText('Write the report')).toBeNull();
  });

  it('says each day in its row, a deadline, hours and Overdue', async () => {
    await renderScreen('oneoffs', {
      seed: async (w) => {
        await w.create('task', { kind: 'one_off', title: 'Book the vet', schedule: { type: 'once', from: '2026-10-28' }, next_due: '2026-10-28', estimate_min: 15 }, 'vet');
        await w.create('task', { kind: 'one_off', title: 'Pay the gas bill', schedule: { type: 'once', from: '2026-11-04' }, next_due: '2026-11-04', deadline: true, estimate_min: 10 }, 'gas');
        await w.create('task', { kind: 'one_off', title: 'Collect the parcel', schedule: { type: 'once', from: '2026-11-06' }, next_due: '2026-11-06', between_from: 840, between_to: 960 }, 'parcel');
      },
    });
    await screen.findByText('Book the vet');
    expect(lineOf('Book the vet')).toBe('Wed Oct 28, 15mOverdue');
    expect(lineOf('Pay the gas bill')).toBe('Due Wed, 10m');
    expect(lineOf('Collect the parcel')).toBe('Fri, 2pm to 4pm');
    // The line only says it: the day is changed in the task's popup.
    for (const line of document.querySelectorAll('.dlmeta')) expect(line.querySelector('button')).toBeNull();
    // It's read in full words, and the title's button holds no other control.
    expect(within(box('Book the vet').closest<HTMLElement>('.taskline')!).getByText('Wednesday, October 28, 15 minutes')).toHaveClass('sr');
    expectItemRows();
  });

  it('ticks a one-time one, freeing its time, out of view with Undo, focus moving to the next one', async () => {
    const t = await renderScreen('oneoffs', { seed: seedList });
    await userEvent.click(await screen.findByRole('checkbox', { name: 'Return the drill done' }));
    expect(await screen.findByText('Marked Return the drill done.')).toBeVisible();
    await waitFor(() => expect(screen.queryByText('Return the drill')).toBeNull());
    expect(box('Tidy the shed')).toHaveFocus();
    expect((await getRecord(t.db, 'task', 'day'))?.done_at).toBeTruthy();
    expect((await getRecord(t.db, 'time_block', 'day-block'))?.cancelled).toBe(true);
    // The toast says it, so the list's own line doesn't say it again.
    expect(screen.getAllByRole('status').some((s) => s.textContent === 'Return the drill done')).toBe(false);
    expect(screen.getByRole('button', { name: 'Done today, 1' })).toHaveAttribute('aria-expanded', 'false');

    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(box('Return the drill')).toHaveFocus());
    expect(box('Return the drill')).not.toBeChecked();
    expect(lineOf('Return the drill')).toBe('Sat');
    expect((await getRecord(t.db, 'task', 'day'))?.done_at).toBeNull();
    expect((await getRecord(t.db, 'time_block', 'day-block'))?.cancelled).toBeNull();
  });

  it('a tick out of view undoes from the undo history after its toast has gone', async () => {
    const t = await renderScreen('oneoffs', { seed: seedList });
    await userEvent.click(await screen.findByRole('checkbox', { name: 'Return the drill done' }));
    expect(await screen.findByText('Marked Return the drill done.')).toBeVisible();
    expect(t.history.next().undo).toBe('Mark done');
    expect((await t.history.undo()).kind).toBe('done');
    expect((await getRecord(t.db, 'task', 'day'))?.done_at).toBeNull();
    expect((await getRecord(t.db, 'time_block', 'day-block'))?.cancelled).toBeNull();
  });

  it('Show done shows the ones ticked today, which untick and tick in place', async () => {
    const t = await renderScreen('oneoffs', { seed: seedList });
    await userEvent.click(await screen.findByRole('checkbox', { name: 'Return the drill done' }));
    const show = await screen.findByRole('button', { name: 'Done today, 1' });
    await userEvent.click(show);
    expect(show).toHaveAttribute('aria-expanded', 'true');
    expect(box('Return the drill')).toBeChecked();
    expect(screen.getByRole('button', { name: 'Return the drill, done' }).closest('.taskline')).toHaveClass('s-done');
    expect(lineOf('Return the drill')).toBe('Done today');
    expect(screen.queryByRole('button', { name: /day for Return the drill/ })).toBeNull();

    await userEvent.click(box('Return the drill'));
    await waitFor(() => expect(box('Return the drill')).not.toBeChecked());
    expect(lineOf('Return the drill')).toBe('Sat');
    expect((await getRecord(t.db, 'task', 'day'))?.done_at).toBeNull();
    await userEvent.click(box('Return the drill'));
    await waitFor(() => expect(box('Return the drill')).toBeChecked());
    expect(screen.getAllByRole('status').some((s) => s.textContent === 'Return the drill done')).toBe(true);
  });

  it('ticks a repeating one onto its next date, as one row, and unticks it back', async () => {
    await renderScreen('oneoffs', { seed: seedList });
    await userEvent.click(await screen.findByRole('checkbox', { name: 'Feed the fish done' }));
    await waitFor(() => expect(lineOf('Feed the fish')).toBe('Done today, next Mon Nov 16'));
    expect(checkboxes(repeating())).toEqual(['Feed the fish done', 'Sharpen the knives done']);
    // It's still to do on its next date, so it stays in view.
    expect(screen.queryByRole('button', { name: /completed/ })).toBeNull();
    await userEvent.click(box('Feed the fish'));
    await waitFor(() => expect(lineOf('Feed the fish')).toBe('Weekly, next Mon Nov 9'));
  });

  it('keeps ticked rows, shown, until the day changes', async () => {
    localStorage.setItem('multiscale.showCompleted', 'true');
    const t = await renderScreen('oneoffs', { seed: seedList });
    await userEvent.click(await screen.findByRole('checkbox', { name: 'Return the drill done' }));
    await userEvent.click(box('Feed the fish'));
    await waitFor(() => expect(box('Feed the fish')).toBeChecked());
    expect(box('Return the drill')).toBeChecked();

    t.clock.set('2026-11-03T20:00:00Z');
    await t.write((w) => w.create('task', { kind: 'inbox', title: 'Anything' }));
    await waitFor(() => expect(screen.queryByText('Return the drill')).toBeNull());
    expect(box('Feed the fish')).not.toBeChecked();
    expect(lineOf('Feed the fish')).toBe('Weekly, next Mon Nov 16');
  });

  it('with none yet says so in one line, with Add one off still there', async () => {
    await renderScreen('oneoffs', {});
    expect(await screen.findByText('No one offs yet.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Add one off' })).toBeInTheDocument();
  });

  it('adds one offs from the form, and dates one in its popup', async () => {
    const t = await renderScreen('oneoffs', { seed: seedList });
    const form = await addForm();
    await userEvent.type(within(form).getByLabelText('Title'), 'Clean the oven');
    await chooseOption('Repeats', 'Monthly');
    await userEvent.click(within(form).getByRole('button', { name: 'Add one off' }));
    await waitFor(() => expect(checkboxes(repeating())).toContain('Clean the oven done'));
    expect(lineOf('Clean the oven')).toBe('Monthly on the 2nd, today, 30m');

    await userEvent.click(screen.getByRole('button', { name: 'Tidy the shed' }));
    const popup = await screen.findByRole('dialog', { name: 'Tidy the shed' });
    await userEvent.click(within(popup).getByRole('button', { name: 'Add day' }));
    fireEvent.change(within(popup).getByLabelText('Day'), { target: { value: '2026-11-04' } });
    await userEvent.click(within(popup).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(lineOf('Tidy the shed')).toBe('Wed'));
    expect(checkboxes().slice(0, 3)).toEqual(['Mend the gate done', 'Tidy the shed done', 'Return the drill done']);
    expect((await getRecord(t.db, 'task', 'undated'))?.next_due).toBe('2026-11-04');
  });
});

describe('a one off at a time of day', () => {
  const timed = async (w: Writer) => {
    await w.create('task', { kind: 'one_off', title: 'Renew passport', schedule: { type: 'once', from: '2026-11-04' }, next_due: '2026-11-04', estimate_min: 30, time: 540 }, 'pass');
    await w.create('time_block', { task_id: 'pass', start: '2026-11-04T15:00:00Z', end: '2026-11-04T15:30:00Z', tz: 'America/Chicago' }, 'due:pass:2026-11-04');
  };
  const block = (t: { db: Parameters<typeof getRecord>[0] }, date: string) => getRecord(t.db, 'time_block', `due:pass:${date}`);

  it('asks for a time only with one date, and one added with a time lands then, said with Undo', async () => {
    const t = await renderScreen('oneoffs', { seed: seedList });
    const form = await addForm();
    const addTime = () => within(form).queryByRole('button', { name: 'Add time' });
    const time = () => within(form).queryByLabelText('Set time');
    // It starts with no day and no time, and a time waits for a day.
    expect(within(form).queryByLabelText('Day')).toBeNull();
    expect(addTime()).toBeNull();
    await userEvent.type(within(form).getByLabelText('Title'), 'Renew passport');
    await userEvent.click(within(form).getByRole('button', { name: 'Add day' }));
    expect(within(form).getByRole('switch', { name: 'Deadline' })).toBeInTheDocument();
    fireEvent.change(within(form).getByLabelText('Day'), { target: { value: '2026-11-04' } });
    await userEvent.click(addTime()!);
    await userEvent.click(within(form).getByRole('radio', { name: 'Set time' }));
    await userEvent.click(within(form).getByRole('button', { name: 'Add end day' }));
    fireEvent.change(within(form).getByLabelText('End day'), { target: { value: '2026-11-05' } });
    expect(time()).toBeNull();
    fireEvent.change(within(form).getByLabelText('End day'), { target: { value: '' } });
    fireEvent.change(time()!, { target: { value: '09:00' } });
    await userEvent.click(within(form).getByRole('button', { name: 'Add one off' }));
    expect(await screen.findByText('Placed Renew passport at its set time, Wed 9am.')).toBeVisible();
    await waitFor(() => expect(lineOf('Renew passport')).toBe('Wed, 9am, 30m'));
    expect(form).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Add one off' })).toHaveFocus();
    const blocks = async () => (await listRecords(t.db, 'time_block')).filter((b) => b.id.startsWith('due:') && !b.cancelled);
    expect((await blocks()).map((b) => b.start)).toEqual(['2026-11-04T15:00:00Z']);
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(async () => expect(await blocks()).toEqual([]));
  });

  it('adds one with a day and a time range, and Clear day and Clear time take them off before it is added', async () => {
    const t = await renderScreen('oneoffs', { seed: seedList });
    let form = await addForm();
    await userEvent.type(within(form).getByLabelText('Title'), 'Book the vet');
    await userEvent.click(within(form).getByRole('button', { name: 'Add day' }));
    fireEvent.change(within(form).getByLabelText('Day'), { target: { value: '2026-11-05' } });
    await userEvent.click(within(form).getByRole('button', { name: 'Add time' }));
    fireEvent.change(within(form).getByLabelText('Start time'), { target: { value: '10:00' } });
    await userEvent.click(within(form).getByRole('button', { name: 'Clear time' }));
    expect(within(form).queryByLabelText('Start time')).toBeNull();
    await userEvent.click(within(form).getByRole('button', { name: 'Add time' }));
    expect(within(form).getByLabelText('Start time')).toHaveValue('');
    fireEvent.change(within(form).getByLabelText('Start time'), { target: { value: '14:00' } });
    fireEvent.change(within(form).getByLabelText('End time'), { target: { value: '16:00' } });
    await userEvent.click(within(form).getByRole('button', { name: 'Add one off' }));
    await waitFor(async () => {
      const added = (await listRecords(t.db, 'task')).find((r) => r.title === 'Book the vet');
      expect(added).toMatchObject({ schedule: { type: 'once', from: '2026-11-05' }, between_from: 840, between_to: 960, time: null });
    });

    form = await addForm();
    await userEvent.type(within(form).getByLabelText('Title'), 'Sort the post');
    await userEvent.click(within(form).getByRole('button', { name: 'Add day' }));
    fireEvent.change(within(form).getByLabelText('Day'), { target: { value: '2026-11-06' } });
    await userEvent.click(within(form).getByRole('button', { name: 'Clear day' }));
    expect(within(form).getByRole('button', { name: 'Add day' })).toHaveFocus();
    await userEvent.click(within(form).getByRole('button', { name: 'Add one off' }));
    await waitFor(async () => {
      const added = (await listRecords(t.db, 'task')).find((r) => r.title === 'Sort the post');
      expect(added?.schedule ?? null).toMatchObject({ type: 'once' });
      expect((added?.schedule as { from?: string } | null)?.from ?? null).toBeNull();
    });
  });

  it('moves its block when its popup gives it a new time, with Undo', async () => {
    const t = await renderScreen('oneoffs', { seed: timed });
    await userEvent.click(await screen.findByRole('button', { name: 'Renew passport' }));
    const popup = await screen.findByRole('dialog', { name: 'Renew passport' });
    fireEvent.change(within(popup).getByLabelText('Set time'), { target: { value: '10:30' } });
    await userEvent.click(within(popup).getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Saved Renew passport. Moved Renew passport to Wed 10:30am.')).toBeVisible();
    expect((await block(t, '2026-11-04'))?.start).toBe('2026-11-04T16:30:00Z');
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(async () => expect((await block(t, '2026-11-04'))?.start).toBe('2026-11-04T15:00:00Z'));
    expect((await getRecord(t.db, 'task', 'pass'))?.time).toBe(540);
  });

  it('takes its block to a new day set in its popup, with Undo', async () => {
    const t = await renderScreen('oneoffs', { seed: timed });
    await userEvent.click(await screen.findByRole('button', { name: 'Renew passport' }));
    const popup = await screen.findByRole('dialog', { name: 'Renew passport' });
    fireEvent.change(within(popup).getByLabelText('Day'), { target: { value: '2026-11-05' } });
    await userEvent.click(within(popup).getByRole('button', { name: 'Save' }));
    expect(await screen.findByText(/Placed Renew passport at its set time, Thu 9am\./)).toBeVisible();
    expect((await block(t, '2026-11-04'))?.cancelled).toBe(true);
    expect((await block(t, '2026-11-05'))?.start).toBe('2026-11-05T15:00:00Z');
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(async () => expect((await block(t, '2026-11-04'))?.cancelled).toBeNull());
  });
});

describe("changing how a one off repeats, in its popup", () => {
  /** A row's name opens its popup, which has the add form's repeat fields. */
  const popupOf = async (title: string) => {
    await userEvent.click(await screen.findByRole('button', { name: new RegExp(`^${title}(,|$)`) }));
    return screen.findByRole('dialog', { name: title });
  };
  const save = async (popup: HTMLElement) => {
    await userEvent.click(within(popup).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  };

  it('opens on its current rule, and saving it unchanged keeps its next date', async () => {
    const t = await renderScreen('oneoffs', { seed: seedList });
    const popup = await popupOf('Feed the fish');
    expect(within(popup).getByRole('button', { name: 'Repeats, Weekly' })).toBeInTheDocument();
    await save(popup);
    expect((await getRecord(t.db, 'task', 'weekly'))?.next_due).toBe('2026-11-09');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Feed the fish' })).toHaveFocus());
  });

  it('deletes one from its popup, freeing its time, with Undo', async () => {
    const t = await renderScreen('oneoffs', { seed: seedList });
    const popup = await popupOf('Return the drill');
    await userEvent.click(within(popup).getByRole('button', { name: 'Delete task' }));
    await waitFor(() => expect(screen.queryByRole('checkbox', { name: 'Return the drill done' })).toBeNull());
    expect((await getRecord(t.db, 'task', 'day'))?.deleted_at).toBeTruthy();
    expect((await getRecord(t.db, 'time_block', 'day-block'))?.cancelled).toBe(true);
    // The row has gone, so focus goes to Undo rather than the page.
    const undo = screen.getByRole('button', { name: 'Undo' });
    await waitFor(() => expect(undo).toHaveFocus());
    await userEvent.click(undo);
    expect(await screen.findByRole('checkbox', { name: 'Return the drill done' })).toBeVisible();
    expect((await getRecord(t.db, 'time_block', 'day-block'))?.cancelled).toBeFalsy();
  });

  it('changes weekly to monthly, and makes a one-time one repeat', async () => {
    const t = await renderScreen('oneoffs', { seed: seedList });
    let popup = await popupOf('Feed the fish');
    await chooseOption('Repeats', 'Monthly', popup);
    await save(popup);
    await waitFor(() => expect(lineOf('Feed the fish')).toBe('Monthly on the 2nd, today'));
    expect((await getRecord(t.db, 'task', 'weekly'))?.schedule).toEqual({ type: 'recurring', every: 1, unit: 'month', anchor: '2026-11-02' });

    popup = await popupOf('Tidy the shed');
    expect(within(popup).getByRole('button', { name: "Repeats, Doesn't repeat" })).toBeInTheDocument();
    await chooseOption('Repeats', 'After last done', popup);
    await save(popup);
    await waitFor(() => expect(checkboxes(repeating())).toContain('Tidy the shed done'));
    expect(await getRecord(t.db, 'task', 'undated')).toMatchObject({ schedule: { type: 'float', every: 6, unit: 'week' }, next_due: null });
  });

  it('counts a float from its last finish, and a rule done today from tomorrow', async () => {
    const t = await renderScreen('oneoffs', {
      seed: async (w) => {
        await seedList(w);
        await w.create('task_completion', { task_id: 'weekly', done_at: '2026-11-02T15:00:00Z', previous_next: '2026-11-02' }, 'fish-done');
      },
    });
    let popup = await popupOf('Feed the fish');
    await chooseOption('Repeats', 'Daily', popup);
    await save(popup);
    await waitFor(async () => expect((await getRecord(t.db, 'task', 'weekly'))?.next_due).toBe('2026-11-03'));

    popup = await popupOf('Feed the fish');
    await chooseOption('Repeats', 'After last done', popup);
    await save(popup);
    await waitFor(async () => expect((await getRecord(t.db, 'task', 'weekly'))?.next_due).toBe('2026-12-14'));
  });
});

describe('Done tasks', () => {
  async function seedFinished(w: Writer) {
    await w.create('task', { kind: 'one_off', title: 'Feed the fish', schedule: { type: 'recurring', every: 1, unit: 'week', anchor: '2026-01-05' }, next_due: '2026-11-09' }, 'weekly');
    for (let i = 1; i <= 25; i++) {
      const day = new Date(Date.UTC(2026, 9, 31) - i * 7 * 86_400_000).toISOString().slice(0, 10);
      await w.create('task_completion', { task_id: 'weekly', done_at: `${day}T15:00:00Z`, previous_next: day }, `done-${i}`);
    }
    await w.create('task', { kind: 'one_off', title: 'Paint the fence', schedule: { type: 'once' }, done_at: '2026-10-28T15:00:00Z' }, 'fence');
    await w.create('task_completion', { task_id: 'fence', done_at: '2026-10-28T15:00:00Z', previous_next: null }, 'fence-done');
  }
  const finished = () => screen.getByRole('region', { name: /^Done tasks/ });

  it('shows the newest ten in months, more on request, and searches', async () => {
    await renderScreen('oneoffs', { seed: seedFinished });
    const open = await screen.findByRole('button', { name: /^Done tasks/ });
    expect(open).toHaveAttribute('aria-expanded', 'false');
    await userEvent.click(open);
    expect(open).toHaveAccessibleName('Done tasks, 26');
    await waitFor(() => expect(checkboxes(finished())).toHaveLength(10));
    expect(within(finished()).getAllByRole('heading').map((h) => h.textContent)).toEqual(['October', 'September', 'August']);
    expect(checkboxes(finished())[0]).toBe('Paint the fence done');

    await userEvent.click(within(finished()).getByRole('button', { name: 'Show 16 more' }));
    await waitFor(() => expect(checkboxes(finished())).toHaveLength(26));
    expect(within(finished()).queryByRole('button', { name: /more/ })).toBeNull();

    await userEvent.type(within(finished()).getByRole('searchbox', { name: 'Search done tasks' }), 'fence');
    await waitFor(() => expect(checkboxes(finished())).toEqual(['Paint the fence done']));
    expect(within(finished()).getByText('1 matching')).toBeVisible();
    await userEvent.type(within(finished()).getByRole('searchbox'), 'zzz');
    expect(await within(finished()).findByText('No matches for “fencezzz”.')).toBeVisible();

    await userEvent.click(screen.getByRole('button', { name: /^Done tasks/ }));
    await userEvent.click(screen.getByRole('button', { name: /^Done tasks/ }));
    expect(within(finished()).getByRole('searchbox')).toHaveValue('');
  });

  it("searches each word's start in a finished task's title, description and tags, ignoring accents, ten at a time", async () => {
    await renderScreen('oneoffs', {
      seed: async (w) => {
        await seedFinished(w);
        await w.create('task', { kind: 'one_off', title: 'Call Émile', notes: 'About the cedar posts', tags: ['errands'], schedule: { type: 'once' }, done_at: '2026-10-29T15:00:00Z' }, 'emile');
        await w.create('task_completion', { task_id: 'emile', done_at: '2026-10-29T15:00:00Z', previous_next: null }, 'emile-done');
      },
    });
    await userEvent.click(await screen.findByRole('button', { name: /^Done tasks/ }));
    const box = within(finished()).getByRole('searchbox', { name: 'Search done tasks' });
    await userEvent.type(box, 'cedar emile');
    await waitFor(() => expect(checkboxes(finished())).toEqual(['Call Émile done']));
    await userEvent.clear(box);
    await userEvent.type(box, 'errand');
    await waitFor(() => expect(checkboxes(finished())).toEqual(['Call Émile done']));
    await userEvent.clear(box);
    await userEvent.type(box, 'ence');
    expect(await within(finished()).findByText('No matches for “ence”.')).toBeVisible();
    // Twenty-five finishes of one task: ten, then more on request.
    await userEvent.clear(box);
    await userEvent.type(box, 'fish');
    await waitFor(() => expect(checkboxes(finished())).toHaveLength(10));
    expect(within(finished()).getByText('25 matching')).toBeVisible();
  });

  it('unticking there reopens a one-time task and keeps the row to re-tick', async () => {
    const t = await renderScreen('oneoffs', { seed: seedFinished });
    await userEvent.click(await screen.findByRole('button', { name: /^Done tasks/ }));
    const fence = await within(finished()).findByRole('checkbox', { name: 'Paint the fence done' });
    expect(fence.closest('.taskline')).toHaveTextContent('Done Wed Oct 28');
    await userEvent.click(fence);
    await waitFor(() => expect(within(finished()).getByRole('checkbox', { name: 'Paint the fence done' })).not.toBeChecked());
    expect(within(finished()).getByRole('checkbox', { name: 'Paint the fence done' }).closest('.taskline')).toHaveTextContent('Not done');
    await waitFor(() => expect(checkboxes().filter((c) => c === 'Paint the fence done')).toHaveLength(2));
    expect((await getRecord(t.db, 'task', 'fence'))?.done_at).toBeNull();

    await userEvent.click(within(finished()).getByRole('checkbox', { name: 'Paint the fence done' }));
    await waitFor(() => expect(checkboxes().filter((c) => c === 'Paint the fence done')).toHaveLength(1));
    expect(within(finished()).getByRole('checkbox', { name: 'Paint the fence done' })).toBeChecked();
    expect((await getRecord(t.db, 'task', 'fence'))?.done_at).toBe('2026-10-28T15:00:00Z');
  });

  it('unticking the latest finish of a repeating task gives back its date', async () => {
    const t = await renderScreen('oneoffs', { seed: seedFinished });
    await userEvent.click(await screen.findByRole('button', { name: /^Done tasks/ }));
    await waitFor(() => expect(checkboxes(finished())[1]).toBe('Feed the fish done'));
    await userEvent.click(within(finished()).getAllByRole('checkbox', { name: 'Feed the fish done' })[0]!);
    await waitFor(async () => expect((await getRecord(t.db, 'task', 'weekly'))?.next_due).toBe('2026-10-24'));
  });

  it('links an Inbox item Process made a practice or project to what it became', async () => {
    const t = await renderScreen('oneoffs', {
      seed: async (w) => {
        await w.create('practice', { title: 'Meditate', target_min: 30, per: 'day', state: 'active' }, 'pr1');
        await w.create('project', { title: 'Japan trip', state: 'active', start: '2026-11-01', end: '2026-12-31' }, 'p1');
        const became = (id: string, title: string, type: 'practice' | 'project', ref: string) =>
          Promise.all([
            w.create('task', { kind: 'inbox', title, done_at: '2026-11-01T15:00:00Z', became: { type, id: ref } }, id),
            w.create('task_completion', { task_id: id, done_at: '2026-11-01T15:00:00Z', previous_next: null }, `${id}-done`),
          ]);
        await became('i1', 'Try meditating', 'practice', 'pr1');
        await became('i2', 'Plan the Japan trip', 'project', 'p1');
      },
    });
    await userEvent.click(await screen.findByRole('button', { name: /^Done tasks/ }));
    const link = await within(finished()).findByRole('button', { name: 'Became the practice Meditate' });
    expect(link.closest('.taskline')).toHaveTextContent('Done Sun Nov 1');
    await userEvent.click(link);
    expect(t.nav().route).toMatchObject({ area: 'goals', params: { show: 'pr1' } });
    await userEvent.click(within(finished()).getByRole('button', { name: 'Became the project Japan trip' }));
    expect(t.nav().route).toMatchObject({ area: 'goals', params: { project: 'p1' } });
  });
});

describe('One offs on phone', () => {
  it('adds through a sheet and ticks like the desktop', async () => {
    await renderScreen('oneoffs', { layout: 'phone', seed: seedList });
    const add = await screen.findByRole('button', { name: 'Add one off' });
    expect(screen.queryByRole('form', { name: 'Add a one off' })).toBeNull();
    await userEvent.click(add);
    const sheet = screen.getByRole('dialog', { name: 'Add a one off' });
    expect(within(sheet).getByLabelText('Title')).toHaveFocus();
    await userEvent.type(within(sheet).getByLabelText('Title'), 'Post the letter');
    await userEvent.click(within(sheet).getByRole('button', { name: 'Add one off' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(await screen.findByText('Post the letter')).toBeVisible();
    expect(lineOf('Post the letter')).toBe('30m');
    expect(add).toHaveFocus();

    await userEvent.click(box('Post the letter'));
    expect(await screen.findByText('Marked Post the letter done.')).toBeVisible();
    await waitFor(() => expect(screen.queryByText('Post the letter')).toBeNull());
    const show = screen.getByRole('button', { name: 'Done today, 1' });
    expect(show).toHaveClass('foldhead');
  });
});

describe('the line under One offs on More', () => {
  it('counts what is still to do', async () => {
    const t = await renderScreen('oneoffs', { seed: seedList });
    const clock = fixedClock('2026-11-02T20:00:00Z', 'America/Chicago');
    expect(await moreLine(t.db, clock)).toBe('5 to do');
    await userEvent.click(await screen.findByRole('checkbox', { name: 'Return the drill done' }));
    await waitFor(async () => expect(await moreLine(t.db, clock)).toBe('4 to do'));
  });

  it('says nothing when there is nothing', async () => {
    const t = await renderScreen('oneoffs');
    expect(await moreLine(t.db, t.clock)).toBeNull();
  });
});
