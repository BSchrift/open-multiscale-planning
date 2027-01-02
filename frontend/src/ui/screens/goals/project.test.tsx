import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getRecord } from '../../../core/records';
import type { Writer } from '../../../core/records';
import { holdTimers, pass, pickFrom, renderScreen, sayDelete, typeTime } from '../../app/testing';
import type { Harness } from '../../app/testing';
import { EST_STEPS } from '../../components/EstimateSlider';

afterEach(cleanup);

// The harness clock is Monday Nov 2, 2026, in Chicago. The cadence is calendar quarters: Oct 1 to Dec 31.
async function bread(w: Writer) {
  await w.create('objective', { title: 'Learn to bake bread', state: 'active' }, 'g1');
  await w.create('objective', { title: 'Run a 10k', state: 'active' }, 'g2');
  await w.create(
    'project',
    { objective_id: 'g1', title: 'Bake a sourdough loaf', state: 'active', start: '2026-10-01', end: '2026-12-15', weekly_aim: 240 },
    'p1',
  );
  await w.create('milestone', { project_id: 'p1', title: 'Buy flour', due: '2026-10-10', met_at: '2026-10-09T15:00:00Z' }, 'm0');
  await w.create('milestone', { project_id: 'p1', title: 'Make a starter', due: '2026-10-25' }, 'm1');
  await w.create('milestone', { project_id: 'p1', title: 'First loaf', due: '2026-11-20' }, 'm2');
  await w.create('milestone', { project_id: 'p1', title: 'Share a loaf', due: '2026-12-10' }, 'm3');
  const task = (id: string, milestone_id: string, title: string, estimate_min: number, extra = {}) =>
    w.create('task', { kind: 'project', project_id: 'p1', milestone_id, title, estimate_min, ...extra }, id);
  await task('t0', 'm0', 'Order flour', 30, { done_at: '2026-10-08T15:00:00Z' });
  await task('t1', 'm1', 'Mix flour and water', 60, { done_at: '2026-10-20T15:00:00Z' });
  await task('t2', 'm1', 'Feed the starter', 120);
  await task('t3', 'm2', 'Shape the dough', 240);
  await task('t4', 'm3', 'Invite friends', 60);
  await w.create('practice', { title: 'Stretch', target_min: 15, per: 'day', state: 'active', preferred_times: [420] }, 'pr1');
}

// One open milestone, so the project opens on it and Done starts folded.
async function oneMilestone(w: Writer) {
  await w.create('project', { title: 'Bake a sourdough loaf', state: 'active', start: '2026-10-01', end: '2026-12-15' }, 'p1');
  await w.create('milestone', { project_id: 'p1', title: 'Make a starter', due: '2026-11-20' }, 'm1');
}

// No milestones, so only its own dates hold Done in.
async function plain(w: Writer) {
  await w.create('project', { title: 'Write the report', state: 'active', start: '2026-10-01', end: '2026-12-15' }, 'p1');
}

const project = (layout: 'desktop' | 'phone' = 'desktop', seed = bread) =>
  renderScreen('plan', { layout, seed, params: { project: 'p1' } });

/** The popup's name field, which a tap on its name opens. */
const nameIn = async (dialog: HTMLElement) => {
  const rename = within(dialog).queryByRole('button', { name: /^Rename / });
  if (rename) await userEvent.click(rename);
  return within(dialog).getByLabelText('Name');
};

const group = (name: string) => screen.getByRole('group', { name: `Milestone: ${name}` });
const record = <T extends 'task' | 'milestone' | 'project' | 'objective' | 'practice'>(t: Harness, type: T, id: string) => getRecord(t.db, type, id);

describe('A project’s page', () => {
  describe.each(['desktop', 'phone'] as const)('on %s', (layout) => {
    it('moves a project to another goal from its popup', async () => {
      const t = await project(layout);
      await userEvent.click(await screen.findByRole('button', { name: 'Edit Bake a sourdough loaf' }));
      const goal = screen.getByRole('combobox', { name: 'Goal' });
      expect(goal).toHaveValue('g1');
      await userEvent.selectOptions(goal, 'Run a 10k');
      await userEvent.click(screen.getByRole('button', { name: 'Save' }));
      await waitFor(async () => expect((await record(t, 'project', 'p1'))?.objective_id).toBe('g2'));
      expect(await screen.findByText('Run a 10k')).toBeVisible();
      await userEvent.click(screen.getByRole('button', { name: 'Edit Bake a sourdough loaf' }));
      await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Goal' }), 'No goal');
      await userEvent.click(screen.getByRole('button', { name: 'Save' }));
      await waitFor(async () => expect((await record(t, 'project', 'p1'))?.objective_id).toBeNull());
    });

    it('takes a typed weekly aim in its popup, where Esc and Enter stop at the field', async () => {
      const t = await project(layout);
      await userEvent.click(await screen.findByRole('button', { name: 'Edit Bake a sourdough loaf' }));
      const dialog = screen.getByRole('dialog', { name: 'Bake a sourdough loaf' });
      await typeTime(dialog, 'Weekly aim', '12', async () => {
        expect(screen.getByRole('dialog', { name: 'Bake a sourdough loaf' })).toBeInTheDocument();
        expect((await record(t, 'project', 'p1'))?.weekly_aim ?? null).not.toBe(720);
      });
      await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
      await waitFor(async () => expect((await record(t, 'project', 'p1'))?.weekly_aim).toBe(720));
    });

    it('opens its popup: Save applies with Undo, Cancel discards, Esc keeps changes, and focus comes back', async () => {
      const t = await project(layout);
      const open = await screen.findByRole('button', { name: 'Edit Bake a sourdough loaf' });
      await userEvent.click(open);
      let dialog = screen.getByRole('dialog', { name: 'Bake a sourdough loaf' });
      // Its Ends field moves the end date, so there's no Update end date here.
      expect(within(dialog).queryByRole('button', { name: 'Update end date' })).toBeNull();
      expect(within(dialog).getByRole('button', { name: 'Mark done' })).toBeVisible();
      expect(within(dialog).getByRole('button', { name: 'Drop' })).toBeVisible();

      await userEvent.type(await nameIn(dialog), ' twice');
      fireEvent.change(within(dialog).getByLabelText('Ends'), { target: { value: '2027-01-15' } });
      expect((await record(t, 'project', 'p1'))?.title).toBe('Bake a sourdough loaf');
      await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
      expect(screen.queryByRole('dialog')).toBeNull();
      await waitFor(() => expect(open).toHaveFocus());
      expect(await record(t, 'project', 'p1')).toMatchObject({ title: 'Bake a sourdough loaf', end: '2026-12-15' });

      await userEvent.click(open);
      dialog = screen.getByRole('dialog', { name: 'Bake a sourdough loaf' });
      expect(within(dialog).getByLabelText('Ends')).toHaveValue('2026-12-15');
      await userEvent.type(await nameIn(dialog), ' twice{Escape}');
      expect(within(dialog).getByRole('alert')).toHaveTextContent("Your changes aren't saved. Save them, or Cancel to drop them.");
      expect(within(dialog).getByRole('button', { name: 'Save' })).toHaveFocus();
      expect((await record(t, 'project', 'p1'))?.title).toBe('Bake a sourdough loaf');
      await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
      await userEvent.click(open);
      await userEvent.keyboard('{Escape}');
      expect(screen.queryByRole('dialog')).toBeNull();
      await waitFor(() => expect(open).toHaveFocus());
      expect((await record(t, 'project', 'p1'))?.title).toBe('Bake a sourdough loaf');

      await userEvent.click(open);
      dialog = screen.getByRole('dialog', { name: 'Bake a sourdough loaf' });
      const name = await nameIn(dialog);
      expect(name).toHaveValue('Bake a sourdough loaf');
      await userEvent.clear(name);
      await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
      expect(within(dialog).getByRole('alert')).toHaveTextContent('Give it a name.');
      await userEvent.type(name, 'Bake two loaves');
      fireEvent.change(within(dialog).getByLabelText('Ends'), { target: { value: '2026-12-01' } });
      await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
      expect(within(dialog).getByRole('alert')).toHaveTextContent('Project end stays last. Pick Dec 10 or later.');
      expect((await record(t, 'project', 'p1'))?.title).toBe('Bake a sourdough loaf');

      await userEvent.selectOptions(within(dialog).getByRole('combobox', { name: 'Goal' }), 'Run a 10k');
      fireEvent.change(within(dialog).getByLabelText('Starts'), { target: { value: '2026-10-05' } });
      fireEvent.change(within(dialog).getByLabelText('Ends'), { target: { value: '2027-01-15' } });
      fireEvent.change(within(dialog).getByRole('slider', { name: 'Weekly aim' }), { target: { value: String(EST_STEPS.indexOf(120)) } });
      await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
      expect(screen.queryByRole('dialog')).toBeNull();
      await waitFor(async () =>
        expect(await record(t, 'project', 'p1')).toMatchObject({ title: 'Bake two loaves', objective_id: 'g2', start: '2026-10-05', end: '2027-01-15', weekly_aim: 120 }),
      );
      await waitFor(() => expect(open).toHaveFocus());
      const saved = screen.getByText('Saved Bake two loaves.').closest('.toast') as HTMLElement;
      expect(saved).toBeVisible();
      await userEvent.click(within(saved).getByRole('button', { name: 'Undo' }));
      await waitFor(async () => expect(await record(t, 'project', 'p1')).toMatchObject({ title: 'Bake a sourdough loaf', objective_id: 'g1', end: '2026-12-15' }));
    });

    it('its popup shows and checks the project as it is now, after a sync while it is open', async () => {
      const t = await project(layout, plain);
      const open = await screen.findByRole('button', { name: 'Edit Write the report' });
      await userEvent.click(open);
      let dialog = screen.getByRole('dialog', { name: 'Write the report' });
      // Another device moves the end earlier.
      await t.write((w) => w.set('project', 'p1', { end: '2026-11-10' }));
      await waitFor(() => expect(within(dialog).getByLabelText('Ends')).toHaveValue('2026-11-10'));
      fireEvent.change(within(dialog).getByLabelText('Starts'), { target: { value: '2026-11-20' } });
      await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
      expect(within(dialog).getByRole('alert')).toHaveTextContent('Pick an end date on or after the start.');
      expect(within(dialog).getByLabelText('Ends')).toHaveAccessibleDescription('Pick an end date on or after the start.');
      expect(await nameIn(dialog)).not.toHaveAttribute('aria-invalid');
      expect(await record(t, 'project', 'p1')).toMatchObject({ start: '2026-10-01', end: '2026-11-10' });
      await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));

      // And the start later, with an earlier end typed after it.
      await userEvent.click(open);
      dialog = screen.getByRole('dialog', { name: 'Write the report' });
      await t.write((w) => w.set('project', 'p1', { start: '2026-12-01', end: '2026-12-15' }));
      fireEvent.change(within(dialog).getByLabelText('Ends'), { target: { value: '2026-11-15' } });
      await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
      expect(within(dialog).getByRole('alert')).toHaveTextContent(/Pick (an end date on or after the start|Dec 1 or later)\./);
      expect(await record(t, 'project', 'p1')).toMatchObject({ start: '2026-12-01', end: '2026-12-15' });
    });

    it('after Resume in its popup, Ends shows the moved end, and picking the old one again saves it', async () => {
      const t = await project(layout, async (w) => {
        await w.create(
          'project',
          {
            title: 'Write the report',
            state: 'paused',
            start: '2026-10-01',
            end: '2026-12-15',
            slip_log: [{ at: '2026-10-23T15:00:00Z', kind: 'pause', text: 'Oct 23: Paused.', undo: [] }],
          },
          'p1',
        );
      });
      await userEvent.click(await screen.findByRole('button', { name: 'Edit Write the report' }));
      const dialog = screen.getByRole('dialog', { name: 'Write the report' });
      // What pausing does is behind the ⓘ beside it, whose Esc leaves the dialog open.
      await userEvent.click(within(dialog).getByRole('button', { name: 'What pausing does' }));
      expect(within(dialog).getByRole('dialog', { name: 'What pausing does' })).toHaveTextContent(/its end date and open milestones move later by the days it was paused\./);
      await userEvent.keyboard('{Escape}');
      expect(within(dialog).queryByRole('dialog')).toBeNull();
      await userEvent.click(within(dialog).getByRole('button', { name: 'Resume' }));
      // Paused for 10 days, so the end moves from Dec 15 to Dec 25.
      await waitFor(async () => expect(await record(t, 'project', 'p1')).toMatchObject({ state: 'active', end: '2026-12-25' }));
      await waitFor(() => expect(within(dialog).getByLabelText('Ends')).toHaveValue('2026-12-25'));
      fireEvent.change(within(dialog).getByLabelText('Ends'), { target: { value: '2026-12-20' } });
      fireEvent.change(within(dialog).getByLabelText('Ends'), { target: { value: '2026-12-15' } });
      await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
      expect(screen.queryByRole('dialog')).toBeNull();
      await waitFor(async () => expect((await record(t, 'project', 'p1'))?.end).toBe('2026-12-15'));
    });

    it('Undo after a Save that moved the start and the end takes both back', async () => {
      const t = await project(layout, plain);
      await userEvent.click(await screen.findByRole('button', { name: 'Edit Write the report' }));
      const dialog = screen.getByRole('dialog', { name: 'Write the report' });
      fireEvent.change(within(dialog).getByLabelText('Starts'), { target: { value: '2027-01-04' } });
      fireEvent.change(within(dialog).getByLabelText('Ends'), { target: { value: '2027-02-15' } });
      await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
      await waitFor(async () => expect(await record(t, 'project', 'p1')).toMatchObject({ start: '2027-01-04', end: '2027-02-15' }));
      await userEvent.click(await screen.findByRole('button', { name: 'Undo' }));
      await waitFor(async () => expect(await record(t, 'project', 'p1')).toMatchObject({ start: '2026-10-01', end: '2026-12-15' }));
    });

    it('Drop in its popup is red, Mark done is plain, and both ask first in a dialog that takes its place', async () => {
      const t = await project(layout);
      await userEvent.click(await screen.findByRole('button', { name: 'Edit Bake a sourdough loaf' }));
      const dialog = screen.getByRole('dialog', { name: 'Bake a sourdough loaf' });
      expect(within(dialog).getByRole('button', { name: 'Mark done' })).not.toHaveClass('danger');
      expect(within(dialog).getByRole('button', { name: 'Drop' })).toHaveClass('btn', 'danger');

      await userEvent.type(await nameIn(dialog), ' twice');
      await userEvent.click(within(dialog).getByRole('button', { name: 'Drop' }));
      let ask = screen.getByRole('dialog', { name: 'Drop Bake a sourdough loaf?' });
      expect(dialog).not.toBeVisible();
      expect(within(ask).getByRole('button', { name: 'Yes, drop' })).toHaveClass('pri', 'danger');
      expect(within(ask).getByRole('heading', { name: 'Drop Bake a sourdough loaf?' })).toHaveFocus();
      await userEvent.click(within(ask).getByRole('button', { name: 'Cancel' }));
      expect(dialog).toBeVisible();
      await waitFor(() => expect(within(dialog).getByRole('button', { name: 'Drop' })).toHaveFocus());
      expect((await record(t, 'project', 'p1'))?.state).toBe('active');

      // Esc backs out of just the close dialog, keeping what was typed in settings.
      await userEvent.click(within(dialog).getByRole('button', { name: 'Drop' }));
      await userEvent.keyboard('{Escape}');
      expect(screen.queryByRole('dialog', { name: 'Drop Bake a sourdough loaf?' })).toBeNull();
      expect(screen.getByRole('dialog', { name: 'Bake a sourdough loaf' })).toBeVisible();
      expect(await nameIn(dialog)).toHaveValue('Bake a sourdough loaf twice');
      expect(within(dialog).getByRole('button', { name: 'Drop' })).toHaveFocus();

      // A tap on WebKit focuses the dialog rather than the button tapped; focus still goes back to Drop.
      await userEvent.click(within(dialog).getByRole('button', { name: 'Drop' }));
      ask = screen.getByRole('dialog', { name: 'Drop Bake a sourdough loaf?' });
      ask.focus();
      fireEvent.click(within(ask).getByRole('button', { name: 'Cancel' }));
      await waitFor(() => expect(within(dialog).getByRole('button', { name: 'Drop' })).toHaveFocus());

      await userEvent.click(within(dialog).getByRole('button', { name: 'Mark done' }));
      ask = screen.getByRole('dialog', { name: 'Mark Bake a sourdough loaf done?' });
      expect(within(ask).getByRole('button', { name: 'Yes, mark done' })).toHaveClass('pri');
      await userEvent.click(within(ask).getByRole('button', { name: 'All 3 tasks, Choose' }));
      await userEvent.click(screen.getByRole('option', { name: 'Mark done' }));
      await userEvent.click(within(ask).getByRole('button', { name: 'Yes, mark done' }));
      expect(await screen.findByText('Marked Bake a sourdough loaf done. Marked 3 tasks done.')).toBeVisible();
      expect((await record(t, 'project', 'p1'))?.state).toBe('finished');
    });

    it('asks the overdue question: Update date previews the status, says so in a toast with Undo, and a badge', async () => {
      const t = await project(layout);
      const fix = await screen.findByRole('group', { name: 'Make a starter was due Oct 25' });
      // On its milestone's own card, whose head has its name, its date and how many are done.
      expect(group('Make a starter')).toContainElement(fix);
      expect(within(fix).getByText('2h left.')).toBeVisible();
      expect(fix).not.toHaveTextContent('Make a starter');
      await userEvent.click(within(fix).getByRole('button', { name: 'Update date' }));
      expect(within(fix).getByLabelText('New due date')).toHaveValue('2026-11-09');
      expect(within(fix).getByText('Project goes from Overdue to Behind.')).toBeVisible();
      fireEvent.change(within(fix).getByLabelText('New due date'), { target: { value: '' } });
      expect(within(fix).getByText('Pick a date after Nov 2.')).toBeVisible();
      expect(within(fix).getByRole('button', { name: 'Update date' })).toBeDisabled();
      fireEvent.change(within(fix).getByLabelText('New due date'), { target: { value: '2026-11-09' } });
      await userEvent.click(within(fix).getByRole('button', { name: 'Move to Nov 9' }));

      expect(await screen.findByText('Make a starter now due Nov 9.')).toBeVisible();
      // The question has gone with what was pressed in it, so focus is on Undo.
      expect(screen.getByRole('button', { name: 'Undo' })).toHaveFocus();
      expect(screen.getByText('Replanned: 15 days later')).toBeVisible();
      expect(screen.queryByRole('group', { name: /was due/ })).toBeNull();
      expect((await record(t, 'milestone', 'm1'))).toMatchObject({ due: '2026-11-09' });

      await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
      expect(await screen.findByRole('group', { name: 'Make a starter was due Oct 25' })).toBeVisible();
      expect(screen.queryByText(/Replanned/)).toBeNull();
    });
  });

  it('drops an overdue milestone, moving its open task to the next one, and undoes', async () => {
    const t = await project();
    const fix = await screen.findByRole('group', { name: 'Make a starter was due Oct 25' });
    expect(within(fix).getByRole('button', { name: 'Drop milestone' })).toHaveClass('danger');
    await userEvent.click(within(fix).getByRole('button', { name: 'Drop milestone' }));
    expect(within(fix).getByText('Drop Make a starter?')).toBeVisible();
    expect(within(fix).getAllByRole('button', { name: /^(Back|Drop milestone)$/ }).map((b) => b.textContent)).toEqual(['Back', 'Drop milestone']);
    expect(within(fix).getByText('Drop Make a starter?').childNodes).toHaveLength(1);
    expect(within(fix).queryByText(/stays on record/)).toBeNull();
    expect(within(fix).getByRole('radio', { name: 'Move to First loaf, due Nov 20' })).toBeChecked();
    await userEvent.click(within(fix).getByRole('button', { name: 'Drop milestone' }));

    expect(await screen.findByText('Dropped Make a starter.')).toBeVisible();
    expect(screen.getByText('Replanned: 1 milestone dropped')).toBeVisible();
    // One text, which VoiceOver reads whole: WebKit on iOS gives each text node an element.
    expect(screen.getByText('Milestone: Make a starter').lastChild).toHaveTextContent('Milestone: Make a starter');
    expect(await record(t, 'task', 't2')).toMatchObject({ milestone_id: 'm2', moved_from: 'm1' });
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(async () => expect((await record(t, 'task', 't2'))?.milestone_id).toBe('m1'));
  });

  it('cancels a dropped milestone\'s open task when asked, freeing its time', async () => {
    const t = await project('desktop', async (w) => {
      await bread(w);
      await w.create('time_block', { task_id: 't2', start: '2026-11-03T15:00:00Z', end: '2026-11-03T17:00:00Z', tz: 'America/Chicago' }, 'b1');
    });
    const fix = await screen.findByRole('group', { name: 'Make a starter was due Oct 25' });
    await userEvent.click(within(fix).getByRole('button', { name: 'Drop milestone' }));
    expect(within(fix).getByText('Feed the starter (2h):').childNodes).toHaveLength(1);
    await userEvent.click(within(fix).getByRole('radio', { name: 'Drop it, 2h off the project' }));
    await userEvent.click(within(fix).getByRole('button', { name: 'Drop milestone' }));
    expect(await screen.findByText('Dropped Make a starter and 1 task.')).toBeVisible();
    expect((await record(t, 'task', 't2'))?.cancelled_at).toBeTruthy();
    expect((await getRecord(t.db, 'time_block', 'b1'))?.cancelled).toBe(true);
  });

  it('asking about an overdue milestone, says how many of its open tasks have no estimate', async () => {
    await project('desktop', async (w) => (await bread(w), void (await w.create('task', { kind: 'project', project_id: 'p1', milestone_id: 'm1', title: 'Name the starter' }, 'name'))));
    const fix = await screen.findByRole('group', { name: 'Make a starter was due Oct 25' });
    expect(within(fix).getByText('2h left, 1 with no estimate.')).toBeVisible();
    await userEvent.click(within(fix).getByRole('button', { name: 'Drop milestone' }));
    expect(within(fix).getByText('2 open tasks (2h, 1 with no estimate):')).toBeVisible();
  });

  it('marks an overdue milestone\'s open tasks done, and unticking brings the question back', async () => {
    const t = await project();
    const fix = await screen.findByRole('group', { name: 'Make a starter was due Oct 25' });
    await userEvent.click(within(fix).getByRole('button', { name: 'Mark 1 task done' }));
    expect(await screen.findByText(/Marked Make a starter done, and ticked 1 task/)).toBeVisible();
    expect(screen.queryByRole('group', { name: /was due/ })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));

    await userEvent.click(await within(group('Make a starter')).findByRole('checkbox', { name: 'Feed the starter done' }));
    await waitFor(() => expect(screen.queryByRole('group', { name: /was due/ })).toBeNull());
    expect((await record(t, 'task', 't2'))?.done_at).toBeTruthy();
    await userEvent.click(within(group('Make a starter')).getByRole('button', { name: 'Show 2 done in Make a starter' }));
    await userEvent.click(within(group('Make a starter')).getByRole('checkbox', { name: 'Feed the starter done' }));
    expect(await screen.findByRole('group', { name: 'Make a starter was due Oct 25' })).toBeVisible();
  });

  it('starts with every milestone still to do open, met and dropped ones folded, progress always on the row', async () => {
    await project('desktop', async (w) => {
      await bread(w);
      await w.create('milestone', { project_id: 'p1', title: 'Enter the fair', due: '2026-11-05', dropped_at: '2026-10-20T15:00:00Z' }, 'm4');
    });
    const fold = (name: string) => screen.findByRole('button', { name: `${name} tasks` });
    for (const name of ['Make a starter', 'First loaf', 'Share a loaf']) expect(await fold(name)).toHaveAttribute('aria-expanded', 'true');
    // Project end has no tasks of its own here, so there's nothing in it to show.
    for (const name of ['Buy flour', 'Enter the fair', 'Project end']) expect(await fold(name)).toHaveAttribute('aria-expanded', 'false');
    expect(within(group('Make a starter')).getByText('1 of 2 done, due Oct 25')).toBeVisible();
    expect(within(group('Buy flour')).getByText('Done Oct 9')).toBeVisible();
    expect(within(group('First loaf')).getByText('0 of 1 done, due Nov 20')).toBeVisible();
    expect(within(group('First loaf')).getByText('Shape the dough')).toBeVisible();
    await userEvent.click(await fold('First loaf'));
    await waitFor(() => expect(within(group('First loaf')).queryByText('Shape the dough')).toBeNull());
    expect(within(group('Make a starter')).getByText('Milestone: Make a starter')).toHaveClass('latetext');
  });

  it('keeps a milestone open as its last task is ticked', async () => {
    const t = await project();
    await userEvent.click(await screen.findByRole('checkbox', { name: 'Shape the dough done' }));
    await waitFor(async () => expect((await record(t, 'task', 't3'))?.done_at).toBeTruthy());
    expect(await within(group('First loaf')).findByText('Done')).toBeVisible();
    expect(screen.getByRole('button', { name: 'First loaf tasks' })).toHaveAttribute('aria-expanded', 'true');
  });

  it('opens with focus on its name', async () => {
    await project();
    await waitFor(async () => expect(await screen.findByRole('heading', { level: 1, name: 'Bake a sourdough loaf' })).toHaveFocus());
  });

  describe.each(['desktop', 'phone'] as const)('its notes on %s', (layout) => {
    const noted = async (w: Writer) => {
      await bread(w);
      const note = (id: string, title: string, saved_on: string, extra = {}) => w.create('memo', { title, saved_on, home: { type: 'project', id: 'p1' }, ...extra }, id);
      await note('n1', 'Flour we liked', '2026-10-20', { body: 'Stone ground.' });
      await note('n2', 'Oven temperatures', '2026-10-28', { tags: ['kitchen'] });
      await w.create('memo', { title: 'Gate code', saved_on: '2026-10-28', home: null }, 'n3');
    };
    const notes = () => screen.findByRole('region', { name: 'Notes' });
    const titles = async () => [...(await notes()).querySelectorAll('.ntitle')].map((n) => n.textContent);
    const popup = () => screen.findByRole('dialog', { name: 'Add note' });

    it('come after its tasks and before its timeline, counted, and the count at the top goes to them', async () => {
      await project(layout, noted);
      const card = await notes();
      expect(within(card).getByRole('heading', { level: 2, name: 'Notes 2' })).toBeVisible();
      expect(await titles()).toEqual(['Oven temperatures', 'Flour we liked']);
      const follows = (a: Element, b: Element) => expect(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      follows(screen.getByRole('button', { name: 'Add milestone' }), card);
      follows(card, screen.getByRole('img', { name: /Project end, due Dec 15/ }));
      await userEvent.click(screen.getByRole('button', { name: '2 notes' }));
      expect(within(card).getByRole('heading', { name: 'Notes 2' })).toHaveFocus();
    });

    it('with none, have no heading, and Add note beside Add milestone; a blank one is refused, and one left empty leaves nothing', async () => {
      const t = await project(layout);
      const add = await screen.findByRole('button', { name: 'Add note' });
      expect(add.closest('.row')).toContainElement(screen.getByRole('button', { name: 'Add milestone' }));
      expect(screen.queryByRole('region', { name: 'Notes' })).toBeNull();
      expect(screen.queryByRole('button', { name: /^\d+ notes?$/ })).toBeNull();
      await userEvent.click(add);
      const name = within(await popup()).getByLabelText('Name');
      expect(name).toHaveFocus();
      expect(within(await popup()).getByRole('button', { name: /^Belongs to/ })).toHaveAccessibleName(/^Belongs to Bake a sourdough loaf/);
      // It isn't a note yet, so there's nothing to delete, to put a photo on or to make a task of.
      expect(within(await popup()).queryByRole('button', { name: /^Delete/ })).toBeNull();
      expect(within(await popup()).queryByRole('region', { name: 'Attachments' })).toBeNull();
      await userEvent.click(within(await popup()).getByRole('button', { name: 'Save' }));
      expect(within(await popup()).getByText('Give it a title.')).toBeVisible();
      await userEvent.click(within(await popup()).getByRole('button', { name: 'Cancel' }));
      await waitFor(() => expect(add).toHaveFocus());
      expect(await t.db.all('SELECT id FROM memo')).toEqual([]);
    });

    it('take one added there, which belongs to the project, with Undo, and focus goes to Add note where it is then', async () => {
      const t = await project(layout);
      await userEvent.click(await screen.findByRole('button', { name: 'Add note' }));
      await userEvent.type(within(await popup()).getByLabelText('Name'), 'Hydration');
      await userEvent.type(within(await popup()).getByLabelText(/^Description/), 'Start at 70%.');
      await userEvent.click(within(await popup()).getByRole('button', { name: 'Save' }));
      expect(await screen.findByText('Added Hydration.')).toBeVisible();
      expect(await titles()).toEqual(['Hydration']);
      const [note] = await t.db.all<{ id: string }>('SELECT id FROM memo');
      expect(await getRecord(t.db, 'memo', note!.id)).toMatchObject({ title: 'Hydration', body: 'Start at 70%.', saved_on: '2026-11-02', home: { type: 'project', id: 'p1' } });
      await waitFor(async () => expect(within(await notes()).getByRole('button', { name: 'Add note' })).toHaveFocus());
      await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
      await waitFor(() => expect(screen.queryByRole('region', { name: 'Notes' })).toBeNull());
      expect(screen.getByRole('button', { name: 'Add note' })).toBeVisible();
    });
  });

  describe.each(['desktop', 'phone'] as const)('once it’s closed, on %s', (layout) => {
    const closed = (state: 'finished' | 'dropped') => async (w: Writer) => {
      await bread(w);
      const at = '2026-10-30T15:00:00Z';
      await w.create('milestone', { project_id: 'p1', title: 'Enter the fair', due: '2026-11-05', dropped_at: '2026-10-20T15:00:00Z' }, 'm4');
      await w.set('task', 't2', { done_at: '2026-10-28T02:00:00Z' });
      await w.set('task', 't3', { cancelled_at: at });
      await w.set('task', 't4', { cancelled_at: at });
      await w.create('task', { kind: 'project', project_id: 'p1', title: 'Clean the oven', done_at: at }, 't5');
      await w.create('task', { kind: 'project', project_id: 'p1', title: 'Never here', deleted_at: at }, 't6');
      await w.create('memo', { title: 'What to do next time', saved_on: '2026-10-30', home: { type: 'project', id: 'p1' } }, 'n1');
      await w.set('project', 'p1', { state });
    };

    it('done, it keeps its milestones, its tasks and its notes, to read', async () => {
      await project(layout, closed('finished'));
      expect(await screen.findByRole('button', { name: 'Unmark done' })).toBeVisible();
      await screen.findByText('Clean the oven');
      expect(screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent)).toEqual([
        'Milestone: Buy flour',
        'Milestone: Make a starter',
        'Milestone: First loaf',
        'Milestone: Share a loaf',
        'Milestone: Enter the fairDropped Oct 20',
        'Project end',
        'Notes 1',
      ]);
      const lines = [...document.querySelectorAll<HTMLElement>('.taskline')].map((l) => [within(l).getByRole('checkbox').getAttribute('aria-label'), l.querySelector('.dlmeta')?.textContent]);
      expect(lines).toEqual([
        ['Order flour done', 'Done Oct 8'],
        ['Mix flour and water done', 'Done Oct 20'],
        // By the day it was here, not in UTC.
        ['Feed the starter done', 'Done Oct 27'],
        ['Shape the dough done', 'Dropped'],
        ['Invite friends done', 'Dropped'],
        ['Clean the oven done', 'Done Oct 30'],
      ]);
      for (const box of screen.getAllByRole('checkbox')) expect(box).toBeDisabled();
      expect(screen.queryByRole('button', { name: /^Add (task|milestone)/ })).toBeNull();
      expect(screen.queryByRole('group', { name: /was due/ })).toBeNull();
      expect(document.querySelector('.msgroup:last-of-type .msdia')).toHaveClass('done', 'met');
      expect(within(screen.getByRole('region', { name: 'Notes' })).getByRole('button', { name: 'Add note' })).toBeVisible();
    });

    it('dropped, what it never reached isn’t drawn as done, and Restore brings the page back', async () => {
      await project(layout, closed('dropped'));
      await screen.findByText('Clean the oven');
      const mark = (name: string) => screen.getByRole('heading', { name: new RegExp(`^Milestone: ${name}`) }).querySelector('.msdia');
      expect(mark('Buy flour')).toHaveClass('met');
      expect(mark('First loaf')).not.toHaveClass('met');
      await userEvent.click(screen.getByRole('button', { name: 'Restore' }));
      expect(await screen.findByRole('button', { name: 'Mark done' })).toBeVisible();
      expect(screen.getByRole('button', { name: 'Add milestone' })).toBeVisible();
    });
  });

  it.each([
    ['filled, for one in the plan', '2026-10-25', 'on late'],
    ['hollow, for one from before it', '2026-09-28', 'late'],
  ])("draws Overdue in the timeline's key as the timeline draws the milestone overdue: %s", async (_, due, mark) => {
    await project('desktop', async (w) => {
      await w.create('project', { title: 'Bake a sourdough loaf', state: 'active', start: '2026-09-01', end: '2026-12-15' }, 'p1');
      await w.create('milestone', { project_id: 'p1', title: 'Make a starter', due }, 'm1');
    });
    const key = (await screen.findByText('Overdue', { selector: '.ctkey > span' })).querySelector('.msdia');
    expect(document.querySelector('.gantt .gdia.late')).toHaveClass(`gdia ${mark}`, { exact: true });
    expect(key).toHaveClass(`msdia ${mark}`, { exact: true });
  });

  // Make a starter is overdue, so its card has the question, and the timeline is after the tasks.
  const startsWithTasks = (within: HTMLElement) => {
    const groups = [...within.querySelectorAll('.msgroup')];
    const headings = groups.map((g) => g.querySelector('h2'));
    expect(headings.map((h) => h?.closest('.msgroup')?.getAttribute('aria-label'))).toEqual([
      'Milestone: Buy flour',
      'Milestone: Make a starter',
      'Milestone: First loaf',
      'Milestone: Share a loaf',
      'Project end, due Dec 15',
    ]);
    expect(headings[1]).toHaveAccessibleName('Milestone: Make a starter, 1 of 2 done, due Oct 25');
    expect(headings[4]).toHaveAccessibleName('Project end, due Dec 15');
    const after = (el: Element) => expect(groups.at(-1)!.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    after(screen.getByRole('img', { name: /Project end, due Dec 15/ }));
    expect(groups[1]).toContainElement(screen.getByRole('group', { name: 'Make a starter was due Oct 25' }));
  };

  it.each(['desktop', 'phone'] as const)('on %s, the project page starts with its tasks under milestone headings, the overdue question in its milestone’s, then the timeline', async (layout) => {
    await project(layout);
    const title = await screen.findByRole('heading', { level: 1, name: 'Bake a sourdough loaf' });
    startsWithTasks(document.body);
    // The tasks are the first headings after the title.
    const all = screen.getAllByRole('heading');
    expect(all[all.indexOf(title) + 1]?.closest('.msgroup')).toHaveAttribute('aria-label', 'Milestone: Buy flour');
  });

  it('ends with the implicit Done at the project end, holding the tasks with no milestone, in the list and on the timeline', async () => {
    await project('desktop', async (w) => {
      await bread(w);
      await w.create('task', { kind: 'project', project_id: 'p1', title: 'Clean the oven', estimate_min: 30 }, 't5');
    });
    const done = await screen.findByRole('group', { name: 'Project end, due Dec 15' });
    const groups = screen.getAllByRole('group').filter((g) => g.classList.contains('msgroup'));
    expect(groups.at(-1)).toBe(done);
    expect(within(done).getByText('Project end')).toBeVisible();
    expect(within(done).getByText('due Dec 15').childNodes).toHaveLength(1);
    expect(done.querySelector('.msdia.done.on')).not.toBeNull();
    expect(within(done).getByText('Clean the oven')).toBeVisible();
    expect(screen.queryByText('Tasks with no milestone')).toBeNull();
    expect(screen.getByRole('img', { name: /Milestone Share a loaf, due Dec 10, in the plan\. Project end, due Dec 15, in the plan\.$/ })).toBeInTheDocument();
    // The diamond says milestone, so the timeline's labels are the names alone, and Project end is never a milestone.
    const labels = [...document.querySelectorAll('.gantt .glabel > span:first-child')].map((l) => l.textContent);
    expect(labels.at(-1)).toBe('Project end');
    expect(labels).toContain('Share a loaf');
    expect(labels.filter((l) => l?.startsWith('Milestone'))).toEqual([]);
  });

  it('with nothing estimated, says the tasks done in place of hours, and counts each the same in how much is done', async () => {
    const sort = (w: Writer, id: string, extra = {}) => w.create('task', { kind: 'project', project_id: 'p1', title: `Sort box ${id}`, ...extra }, id);
    const done = { done_at: '2026-10-20T15:00:00Z' };
    await project('desktop', async (w) => (await plain(w), await sort(w, 't1', done), void (await sort(w, 't2', done))));
    expect(await screen.findByText('2 of 2 tasks done')).toBeVisible();
    expect(screen.getByRole('img', { name: /^100% done, \d+% expected by now$/ })).toBeVisible();
    expect(screen.queryByText(/0m/)).toBeNull();
    cleanup();

    await project('desktop', async (w) => {
      await oneMilestone(w);
      await sort(w, 't1', { milestone_id: 'm1', ...done });
      await sort(w, 't2', { milestone_id: 'm1' });
      await sort(w, 't3');
    });
    expect(await screen.findByRole('img', { name: /Whole project, 1 of 3 tasks done\. Milestone Make a starter, due Nov 20, in the plan, 50% done\./ })).toBeVisible();
  });

  it('says beside the hours how many open tasks have no estimate, over the bar and on the timeline', async () => {
    const box = (w: Writer, id: string, extra = {}) => w.create('task', { kind: 'project', project_id: 'p1', title: `Sort box ${id}`, ...extra }, id);
    const done = { estimate_min: 60, done_at: '2026-10-20T15:00:00Z' };
    await project('desktop', async (w) => (await plain(w), await box(w, 't1', done), await box(w, 't2'), void (await box(w, 't3'))));
    expect((await screen.findByText('1h done, 0m left, 2 with no estimate')).childNodes).toHaveLength(1);
    cleanup();

    await project('desktop', async (w) => (await oneMilestone(w), await box(w, 't1', { milestone_id: 'm1', ...done }), void (await box(w, 't2', { milestone_id: 'm1' }))));
    expect(await screen.findByRole('img', { name: /Whole project, 1h done, 0m left, 1 with no estimate\. Milestone Make a starter/ })).toBeVisible();
  });

  it("shows a task's date beside its estimate, and warns, blocking nothing, when it falls after its milestone or the project's end", async () => {
    const t = await project('desktop', async (w) => {
      await bread(w);
      const dated = (id: string, milestone_id: string | null, title: string, from: string, to: string | null = null) =>
        w.create('task', { kind: 'project', project_id: 'p1', milestone_id, title, estimate_min: 60, schedule: { type: 'once', from, to }, next_due: from }, id);
      await dated('d1', 'm2', 'Buy a banneton', '2026-11-12');
      await dated('d2', 'm2', 'Bake the test loaf', '2026-11-21', '2026-11-23');
      await dated('d3', null, 'Write up the recipe', '2026-12-20');
    });
    const rowOf = (title: string) => screen.getByRole('button', { name: title }).closest<HTMLElement>('.taskline')!;
    await screen.findByRole('button', { name: 'Buy a banneton' });
    // Read aloud with its estimate in words.
    expect(within(rowOf('Buy a banneton')).getByText('Nov 12, 1h')).toHaveAttribute('aria-hidden', 'true');
    expect(within(rowOf('Buy a banneton')).getByText('Nov 12, 1 hour')).toHaveClass('sr');
    expect(rowOf('Buy a banneton').querySelector('.latewarn')).toBeNull();
    expect(rowOf('Bake the test loaf')).toHaveTextContent('Nov 21 to Nov 23, 1h');
    expect(within(rowOf('Bake the test loaf')).getByText('Planned after First loaf (Nov 20)').querySelector('svg')).not.toBeNull();
    // Under Project end, its deadline is the project's end.
    expect(within(rowOf('Write up the recipe')).getByText('Planned after the project ends (Dec 15)')).toBeVisible();
    // Nothing is blocked: it still ticks.
    await userEvent.click(screen.getByRole('checkbox', { name: 'Bake the test loaf done' }));
    await waitFor(async () => expect((await record(t, 'task', 'd2'))?.done_at).toBeTruthy());
  });

  it('a row is its circle, then its name, which opens the task: no Edit word, on a milestone neither, and nothing for a missing estimate', async () => {
    await project('desktop', async (w) => {
      await bread(w);
      await w.create('task', { kind: 'project', project_id: 'p1', milestone_id: 'm1', title: 'Find a jar' }, 'jar');
    });
    const name = await screen.findByRole('button', { name: 'Find a jar' });
    const row = name.closest<HTMLElement>('.taskline')!;
    expect(row).toHaveClass('dlrow', 'k-project');
    expect(row).toHaveTextContent(/^Find a jar$/);
    expect(within(row).getByRole('checkbox', { name: 'Find a jar done' })).toHaveClass('checkcircle');
    expect(document.querySelector('.projectbody')).not.toHaveTextContent('Edit');
    // The keyboard goes from the circle to the name.
    within(row).getByRole('checkbox').focus();
    await userEvent.tab();
    expect(name).toHaveFocus();
    await userEvent.keyboard('{Enter}');
    expect(await screen.findByRole('dialog', { name: 'Find a jar' })).toBeVisible();
  });

  it('opens the first milestone added to a project that had none, ready for its tasks', async () => {
    await project('desktop', async (w) => {
      await w.create('project', { title: 'Paint the fence', state: 'active', start: '2026-11-02', end: '2026-12-15' }, 'p1');
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Add milestone' }));
    const editor = screen.getByRole('dialog', { name: 'Add milestone' });
    await userEvent.type(within(editor).getByLabelText('Name'), 'Buy the paint');
    fireEvent.change(within(editor).getByLabelText('Due date'), { target: { value: '2026-11-20' } });
    await userEvent.click(within(editor).getByRole('button', { name: 'Add' }));
    await userEvent.click(await within(editor).findByRole('button', { name: 'Close' }));
    expect(await screen.findByRole('button', { name: 'Buy the paint tasks' })).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('button', { name: 'Add task to Buy the paint' })).toBeVisible();
  });

  describe.each(['desktop', 'phone'] as const)('tasks on %s', (layout) => {
    it('takes a typed estimate in Add task, where Enter sets the time rather than adding', async () => {
      const t = await project(layout);
      await userEvent.click(await screen.findByRole('button', { name: 'Add task to Make a starter' }));
      const editor = screen.getByRole('dialog', { name: 'Add task' });
      await userEvent.type(within(editor).getByLabelText('Title'), 'Proof the dough');
      await typeTime(editor, 'Time estimate', '1h 30m', async () => {
        expect(screen.getByRole('dialog', { name: 'Add task' })).toBeInTheDocument();
        expect(within(editor).getByLabelText('Title')).toHaveValue('Proof the dough');
      });
      await userEvent.click(within(editor).getByRole('button', { name: 'Add' }));
      expect(await within(editor).findByText('Added Proof the dough to Make a starter.')).toBeVisible();
      expect(await t.db.all("SELECT estimate_min FROM task WHERE title = 'Proof the dough'")).toEqual([{ estimate_min: 90 }]);
    });

    it('adds tasks with the estimate slider, staying open; edits move them; delete has Undo', async () => {
      const t = await project(layout);
      await userEvent.click(await screen.findByRole('button', { name: 'Add task to Make a starter' }));
      let editor = screen.getByRole('dialog', { name: 'Add task' });
      expect(within(editor).getByLabelText('Milestone')).toHaveValue('m1');
      await userEvent.click(within(editor).getByRole('button', { name: 'Add' }));
      expect(within(editor).getByRole('alert')).toHaveTextContent('Give it a title.');
      expect(within(editor).getByRole('combobox', { name: 'Title' })).toHaveAccessibleDescription('Give it a title.');
      await userEvent.type(within(editor).getByLabelText('Title'), 'Proof the dough');
      fireEvent.change(within(editor).getByRole('slider', { name: 'Time estimate' }), { target: { value: String(EST_STEPS.indexOf(45)) } });
      await userEvent.click(within(editor).getByRole('button', { name: 'Add' }));
      expect(await within(editor).findByText('Added Proof the dough to Make a starter.')).toBeVisible();
      expect(within(editor).getByLabelText('Title')).toHaveValue('');
      await userEvent.click(within(editor).getByRole('button', { name: 'Close' }));
      expect(screen.queryByRole('dialog')).toBeNull();
      const added = await t.db.all<{ milestone_id: string; estimate_min: number }>(
        "SELECT milestone_id, estimate_min FROM task WHERE title = 'Proof the dough'",
      );
      expect(added).toEqual([{ milestone_id: 'm1', estimate_min: 45 }]);

      // A task once added opens in its popup, which moves it and deletes it.
      await userEvent.click(await screen.findByRole('button', { name: 'Feed the starter' }));
      editor = await screen.findByRole('dialog', { name: 'Feed the starter' });
      expect(within(editor).getByRole('slider', { name: 'Time estimate' })).toHaveAttribute('aria-valuetext', '2h');
      await pickFrom(within(editor).getByLabelText('Belongs to'), 'Bake a sourdough loaf, First loaf');
      await userEvent.click(within(editor).getByRole('button', { name: 'Save' }));
      expect(await screen.findByText('Moved Feed the starter to Bake a sourdough loaf, First loaf.')).toBeVisible();
      expect((await record(t, 'task', 't2'))?.milestone_id).toBe('m2');
      await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
      await waitFor(async () => expect((await record(t, 'task', 't2'))?.milestone_id).toBe('m1'));

      await userEvent.click(await screen.findByRole('button', { name: 'Feed the starter' }));
      await userEvent.click(within(await screen.findByRole('dialog', { name: 'Feed the starter' })).getByRole('button', { name: 'Delete task…' }));
      await sayDelete('Feed the starter');
      expect(await screen.findByText('Deleted Feed the starter.')).toBeVisible();
      expect((await record(t, 'task', 't2'))?.deleted_at).toBeTruthy();
      await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
      expect(await screen.findByRole('button', { name: 'Feed the starter' })).toBeVisible();
    });

    it('starts at Project end, and Add to milestone shows the choice, which × takes away again', async () => {
      const t = await project(layout);
      const under = async (title: string) => (await t.db.all<{ milestone_id: string | null }>(`SELECT milestone_id FROM task WHERE title = '${title}'`))[0]?.milestone_id;
      await userEvent.click(await screen.findByRole('button', { name: 'Add task' }));
      const editor = screen.getByRole('dialog', { name: 'Add task' });
      const title = within(editor).getByLabelText('Title');
      const add = async (name: string, to: string) => {
        await userEvent.type(title, `${name}{Enter}`);
        expect(await within(editor).findByText(`Added ${name} to ${to}.`)).toBeVisible();
      };
      const choice = () => within(editor).queryByRole('combobox', { name: 'Milestone' });
      const toMilestone = () => userEvent.click(within(editor).getByRole('button', { name: 'Add to milestone' }));

      // Nothing chosen is Project end, whether or not the choice shows.
      expect(choice()).toBeNull();
      await toMilestone();
      expect(choice()).toHaveFocus();
      expect(choice()).toHaveDisplayValue('Choose a milestone');
      // A Mac's browsers send the form for Enter on a closed select, so it's stopped until one is chosen.
      expect(fireEvent.keyDown(choice()!, { key: 'Enter' })).toBe(false);
      await add('Buy flour', 'Project end');
      expect(await under('Buy flour')).toBeNull();

      // The next one starts clean, wherever the last went.
      expect(choice()).toBeNull();
      await toMilestone();
      await userEvent.selectOptions(choice()!, 'First loaf');
      await add('Proof the dough', 'First loaf');
      expect(await under('Proof the dough')).toBe('m2');
      expect(choice()).toBeNull();
      expect(title).toHaveFocus();

      await toMilestone();
      await userEvent.selectOptions(choice()!, 'First loaf');
      await userEvent.click(within(editor).getByRole('button', { name: 'Remove from milestone' }));
      expect(choice()).toBeNull();
      expect(within(editor).getByRole('button', { name: 'Add to milestone' })).toHaveFocus();
      await add('Clean the oven', 'Project end');
      expect(await under('Clean the oven')).toBeNull();
    });

    it("a milestone's own Add task starts each task under it, until × takes it out", async () => {
      const t = await project(layout);
      await userEvent.click(await screen.findByRole('button', { name: 'Add task to Make a starter' }));
      const editor = screen.getByRole('dialog', { name: 'Add task' });
      const choice = () => within(editor).queryByRole('combobox', { name: 'Milestone' });
      expect(choice()).toHaveDisplayValue('Make a starter');
      await userEvent.click(within(editor).getByRole('button', { name: 'Remove from milestone' }));
      await userEvent.type(within(editor).getByLabelText('Title'), 'Buy flour{Enter}');
      expect(await within(editor).findByText('Added Buy flour to Project end.')).toBeVisible();
      expect(await t.db.all("SELECT milestone_id FROM task WHERE title = 'Buy flour'")).toEqual([{ milestone_id: null }]);
      expect(choice()).toHaveDisplayValue('Make a starter');
    });

    const addOutsideMilestones = async (title: string) => {
      await userEvent.click(await screen.findByRole('button', { name: 'Add task' }));
      const editor = screen.getByRole('dialog', { name: 'Add task' });
      expect(within(editor).queryByLabelText('Milestone')).toBeNull();
      await userEvent.type(within(editor).getByLabelText('Title'), title);
      await userEvent.click(within(editor).getByRole('button', { name: 'Add' }));
      await userEvent.click(await within(editor).findByRole('button', { name: 'Close' }));
    };

    it('a task added outside a milestone shows under Project end, opening it, and stays there as the data reloads', async () => {
      const t = await project(layout, oneMilestone);
      await addOutsideMilestones('Buy flour');

      const done = screen.getByRole('group', { name: 'Project end, due Dec 15' });
      expect(within(done).getByRole('button', { name: 'Project end tasks' })).toHaveAttribute('aria-expanded', 'true');
      expect(await within(done).findByText('Buy flour')).toBeVisible();
      expect(screen.getAllByText('Buy flour')).toHaveLength(1);

      // A write from elsewhere, as a sync makes, reloads the project.
      await t.write((w) => w.create('task', { kind: 'project', project_id: 'p1', milestone_id: 'm1', title: 'Feed the starter', estimate_min: 30 }));
      expect(await within(group('Make a starter')).findByText('Feed the starter')).toBeVisible();
      expect(within(screen.getByRole('group', { name: 'Project end, due Dec 15' })).getByText('Buy flour')).toBeVisible();
      expect(screen.getAllByText('Buy flour')).toHaveLength(1);
    });

    it('with no milestones, its tasks are in a card with Add task and nothing over them, and the page says when it ends', async () => {
      const t = await project(layout, async (w) => {
        await w.create('project', { title: 'Bake a sourdough loaf', state: 'active', start: '2026-10-01', end: '2026-12-15' }, 'p1');
      });
      await userEvent.click(await screen.findByRole('button', { name: 'Add task' }));
      expect(screen.queryByRole('button', { name: 'Add to milestone' })).toBeNull();
      await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
      await addOutsideMilestones('Buy flour');
      const row = (await screen.findByText('Buy flour')).closest<HTMLElement>('.dllist')!;
      expect(within(row).getByRole('button', { name: 'Add task' })).toBeVisible();
      expect(await t.db.all("SELECT milestone_id FROM task WHERE title = 'Buy flour'")).toEqual([{ milestone_id: null }]);
      expect(screen.queryByText(/Project end/)).toBeNull();
      expect(screen.queryByRole('heading', { level: 2 })).toBeNull();
      expect(screen.queryByRole('button', { name: /tasks$/ })).toBeNull();
      expect(screen.getByText(/\. Ends Dec 15$/)).toBeVisible();
      await userEvent.click(screen.getByRole('checkbox', { name: 'Buy flour done' }));
      expect(await within(row).findByRole('button', { name: 'Show 1 done in Bake a sourdough loaf' })).toBeVisible();

      // The first milestone brings the groups back, Project end last with the tasks it had.
      await t.write((w) => w.create('milestone', { project_id: 'p1', title: 'Make a starter', due: '2026-11-20' }, 'm1'));
      expect(await screen.findByRole('group', { name: 'Project end, due Dec 15' })).toBeVisible();
      expect(screen.queryByText(/Ends Dec 15/)).toBeNull();
    });

    it('with every milestone dropped, has its tasks first with nothing over them, then the dropped ones folded', async () => {
      await project(layout, async (w) => {
        await oneMilestone(w);
        await w.set('milestone', 'm1', { dropped_at: '2026-10-20T15:00:00Z' });
        await w.create('task', { kind: 'project', project_id: 'p1', title: 'Buy flour', estimate_min: 15 }, 't1');
      });
      const dropped = await screen.findByRole('group', { name: 'Milestone: Make a starter' });
      expect(screen.getByText('Buy flour').compareDocumentPosition(dropped) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      expect(within(dropped).getByRole('button', { name: 'Make a starter tasks' })).toHaveAttribute('aria-expanded', 'false');
      expect(screen.queryByText(/Project end/)).toBeNull();
    });

    it('with every milestone done, keeps the groups, and Project end for what is left', async () => {
      await project(layout, async (w) => {
        await oneMilestone(w);
        await w.set('milestone', 'm1', { met_at: '2026-10-20T15:00:00Z' });
        await w.create('task', { kind: 'project', project_id: 'p1', title: 'Buy flour', estimate_min: 15 }, 't1');
      });
      expect(within(await screen.findByRole('group', { name: 'Project end, due Dec 15' })).getByText('Buy flour')).toBeVisible();
      expect(screen.getByRole('group', { name: 'Milestone: Make a starter' })).toBeVisible();
    });

    it('Project end is not a stored milestone: nothing edits, drops or deletes it', async () => {
      await project(layout, async (w) => {
        await oneMilestone(w);
        await w.create('task', { kind: 'project', project_id: 'p1', title: 'Buy flour', estimate_min: 30 }, 't1');
      });
      const done = await screen.findByRole('group', { name: 'Project end, due Dec 15' });
      const head = done.querySelector<HTMLElement>('.mshead')!;
      // Its head only folds: pressing or holding it opens nothing and lifts nothing.
      expect(within(head).getAllByRole('button').map((b) => b.getAttribute('aria-label'))).toEqual(['Project end tasks']);
      await userEvent.click(within(head).getByText('Project end'));
      fireEvent.pointerDown(within(head).getByText('Project end'), { clientX: 50, clientY: 300, button: 0 });
      await new Promise((r) => setTimeout(r, 450));
      fireEvent.pointerUp(window, { clientX: 50, clientY: 300 });
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(document.querySelector('.taskghost')).toBeNull();
      expect(screen.queryByRole('button', { name: /milestone Done/ })).toBeNull();
      expect(within(done).queryByRole('button', { name: /Drop|Delete/ })).toBeNull();
      // A task's popup offers each milestone, then Project end, where tasks with no milestone sit.
      await userEvent.click(within(done).getByRole('button', { name: 'Buy flour' }));
      let editor = await screen.findByRole('dialog', { name: 'Buy flour' });
      await userEvent.click(within(editor).getByLabelText('Belongs to'));
      expect(within(editor).getAllByRole('option').map((o) => o.textContent)).toEqual([
        'Inbox',
        'One offs',
        'Bake a sourdough loaf, Make a starter This stretch',
        'Bake a sourdough loaf, Project end This stretch',
      ]);
      // The list is open, on phone in its sheet.
      await userEvent.click(screen.getByRole('option', { name: 'Bake a sourdough loaf, Make a starter, This stretch' }));
      await userEvent.click(within(editor).getByRole('button', { name: 'Save' }));
      expect(await screen.findByText('Moved Buy flour to Bake a sourdough loaf, Make a starter.')).toBeVisible();
      await userEvent.click(await within(group('Make a starter')).findByRole('button', { name: 'Buy flour' }));
      editor = await screen.findByRole('dialog', { name: 'Buy flour' });
      await pickFrom(within(editor).getByLabelText('Belongs to'), 'Bake a sourdough loaf, Project end');
      await userEvent.click(within(editor).getByRole('button', { name: 'Save' }));
      expect(await screen.findByText('Moved Buy flour to Bake a sourdough loaf, Project end.')).toBeVisible();
    });
  });

  // Completed tasks wait behind Show N completed: one choice, kept on this device, for every list.
  describe.each(['desktop', 'phone'] as const)('completed tasks on %s', (layout) => {
    // A tap on phone WebKit doesn't focus what it presses but the page around it, as the app's pane.
    const press = async (el: HTMLElement) => {
      if (layout === 'desktop') return userEvent.click(el);
      const page = el.closest<HTMLElement>('[data-layout]')!;
      page.tabIndex = -1;
      page.focus();
      fireEvent.click(el);
    };
    const more = async (w: Writer) => {
      await bread(w);
      const task = (id: string, title: string, extra = {}) =>
        w.create('task', { kind: 'project', project_id: 'p1', milestone_id: 'm1', title, estimate_min: 15, ...extra }, id);
      await task('t5', 'Buy a jar', { cancelled_at: '2026-10-15T15:00:00Z' });
      await task('t6', 'Warm the water');
      await task('t7', 'Wash the bowl', { milestone_id: null, done_at: '2026-10-21T15:00:00Z' });
      await w.create('milestone', { project_id: 'p1', title: 'Old idea', due: '2026-11-20', dropped_at: '2026-10-20T15:00:00Z' }, 'm9');
      await task('t9', 'Try rye', { milestone_id: 'm9', cancelled_at: '2026-10-20T15:00:00Z' });
    };
    const starter = () => screen.findByRole('group', { name: 'Milestone: Make a starter' });

    it('hides them by default, still counted, and Show done shows them in every group until Hide done', async () => {
      await project(layout, more);
      const ms = await starter();
      expect(within(ms).getByText('Feed the starter')).toBeVisible();
      expect(within(ms).queryByText('Mix flour and water')).toBeNull();
      // Cancelled isn't completed: it stays in view and out of the count, as in the progress.
      expect(within(ms).getByText('Buy a jar').closest('.taskline')).toHaveTextContent('Dropped');
      expect(within(ms).getByRole('checkbox', { name: 'Buy a jar done' })).toBeDisabled();
      expect(within(ms).getByText('1 of 3 done, due Oct 25')).toBeVisible();
      // Named for its group, since every group can have one.
      const show = within(ms).getByRole('button', { name: 'Show 1 done in Make a starter' });
      expect(show).toHaveTextContent(/^Show 1 done$/);
      expect(show).toHaveAttribute('aria-expanded', 'false');
      await userEvent.click(screen.getByRole('button', { name: 'Old idea tasks' }));
      expect(within(group('Old idea')).getByText('Try rye')).toBeVisible();
      expect(within(group('Old idea')).queryByRole('button', { name: /completed/ })).toBeNull();

      await userEvent.click(show);
      expect(within(ms).getByText('Mix flour and water').closest('.taskline')).toHaveClass('s-done');
      expect(show).toHaveTextContent(/^Hide done$/);
      expect(show).toHaveAccessibleName('Hide done in Make a starter');
      expect(show).toHaveAttribute('aria-expanded', 'true');
      expect(show).toHaveFocus();
      expect(localStorage.getItem('multiscale.showCompleted')).toBe('true');
      // A folded group opens with its completed tasks showing too.
      await userEvent.click(screen.getByRole('button', { name: 'Buy flour tasks' }));
      expect(within(group('Buy flour')).getByText('Order flour')).toBeVisible();
      expect(within(group('Buy flour')).getByRole('button', { name: 'Hide done in Buy flour' })).toBeVisible();
      expect(screen.getByRole('button', { name: 'Hide done in Project end' })).toBeVisible();

      await userEvent.click(show);
      expect(within(ms).queryByText('Mix flour and water')).toBeNull();
      expect(within(group('Buy flour')).queryByText('Order flour')).toBeNull();
      expect(within(group('Buy flour')).getByRole('button', { name: 'Show 1 done in Buy flour' })).toHaveAttribute('aria-expanded', 'false');
      expect(screen.queryByText('Wash the bowl')).toBeNull();
    });

    it('ticking one while they are hidden takes it out of view with Undo, and focus moves to the next task, else to Show done', async () => {
      const t = await project(layout, more);
      const ms = await starter();
      await press(within(ms).getByRole('checkbox', { name: 'Feed the starter done' }));
      expect(await screen.findByText('Marked Feed the starter done.')).toBeVisible();
      await waitFor(() => expect(within(ms).queryByText('Feed the starter')).toBeNull());
      expect(within(ms).getByRole('checkbox', { name: 'Warm the water done' })).toHaveFocus();
      expect(within(ms).getByRole('button', { name: 'Show 2 done in Make a starter' })).toBeVisible();
      expect(within(ms).getByText('2 of 3 done, due Oct 25')).toBeVisible();

      // First loaf has nothing completed yet, so its Show done arrives with the tick.
      const loaf = group('First loaf');
      expect(within(loaf).queryByRole('button', { name: /completed/ })).toBeNull();
      await press(within(loaf).getByRole('checkbox', { name: 'Shape the dough done' }));
      expect(await screen.findByText('Marked Shape the dough done.')).toBeVisible();
      await waitFor(() => expect(within(loaf).getByRole('button', { name: 'Show 1 done in First loaf' })).toHaveFocus());

      // Undo goes with its toast, so focus lands back on the task.
      await press(screen.getByRole('button', { name: 'Undo' }));
      const back = await within(loaf).findByRole('checkbox', { name: 'Shape the dough done' });
      expect(back).not.toBeChecked();
      await waitFor(() => expect(back).toHaveFocus());
      expect((await record(t, 'task', 't3'))?.done_at).toBeNull();
    });

    it('a task completed elsewhere while its popup is open keeps the popup and what was typed', async () => {
      const t = await project(layout, more);
      const ms = await starter();
      await userEvent.click(within(ms).getByRole('button', { name: 'Feed the starter' }));
      const popup = await screen.findByRole('dialog', { name: 'Feed the starter' });
      await userEvent.click(within(popup).getByRole('button', { name: 'Rename Feed the starter' }));
      const title = within(popup).getByRole('textbox', { name: 'Name' });
      await userEvent.clear(title);
      await userEvent.type(title, 'Feed the starter twice');
      await t.write((w) => w.set('task', 't2', { done_at: '2026-11-02T20:00:00Z' }));
      // Its row goes behind Show done, and the popup, which isn't in the row, stays as it was.
      await waitFor(() => expect(within(ms).queryByText('Feed the starter')).toBeNull());
      expect(popup).toBeVisible();
      expect(title).toHaveValue('Feed the starter twice');

      await userEvent.click(within(popup).getByRole('button', { name: 'Cancel' }));
      expect(screen.queryByRole('dialog')).toBeNull();
      expect((await record(t, 'task', 't2'))?.title).toBe('Feed the starter');
    });

    it('shown, as kept from before, a completed task unticks and ticks again in place', async () => {
      localStorage.setItem('multiscale.showCompleted', 'true');
      const t = await project(layout, more);
      const ms = await starter();
      const mix = within(ms).getByRole('checkbox', { name: 'Mix flour and water done' });
      expect(mix).toBeChecked();
      await userEvent.click(mix);
      await waitFor(async () => expect((await record(t, 'task', 't1'))?.done_at).toBeNull());
      expect(await within(ms).findByRole('button', { name: 'Mix flour and water' })).toBeVisible();
      expect(mix).toHaveFocus();
      await userEvent.click(mix);
      await waitFor(() => expect(within(ms).getByText('Mix flour and water').closest('.taskline')).toHaveClass('s-done'));
      expect(mix).toBeChecked();
      expect(screen.queryByText(/^Completed /)).toBeNull();
    });
  });

  describe('moving tasks by holding them on phone', () => {
    beforeEach(holdTimers);
    const point = (el: Element | null) => {
      document.elementFromPoint = () => el;
    };
    afterEach(() => {
      vi.useRealTimers();
      // jsdom has no layout, so each test says what is under the finger.
      document.elementFromPoint = () => null;
    });

    it('lifts a held task onto another milestone, lights the target, and the release does not open it', async () => {
      const t = await project('phone');
      const row = await screen.findByRole('button', { name: 'Feed the starter' });
      fireEvent.pointerDown(row, { clientX: 50, clientY: 300, button: 0 });
      await pass(450);
      expect(row.closest('.taskline')).toHaveClass('lifted');
      point(within(group('First loaf')).getByText('Milestone: First loaf'));
      fireEvent.pointerMove(window, { clientX: 50, clientY: 400 });
      expect(group('First loaf')).toHaveClass('dropon');
      fireEvent.pointerUp(window, { clientX: 50, clientY: 400 });
      fireEvent.click(row);
      expect(screen.queryByRole('dialog', { name: 'Edit task' })).toBeNull();
      await waitFor(async () => expect((await record(t, 'task', 't2'))?.milestone_id).toBe('m2'));
      expect(await screen.findByText('Moved Feed the starter to First loaf.')).toBeVisible();
      await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
      await waitFor(async () => expect((await record(t, 'task', 't2'))?.milestone_id).toBe('m1'));
    });

    it('scrolls instead when the finger moves before the hold, puts it down on cancel, and keeps it on a drop over nothing', async () => {
      const t = await project('phone');
      const row = await screen.findByRole('button', { name: 'Feed the starter' });
      fireEvent.pointerDown(row, { clientX: 50, clientY: 300, button: 0 });
      fireEvent.pointerMove(window, { clientX: 50, clientY: 330 });
      await pass(450);
      expect(row.closest('.taskline')).not.toHaveClass('lifted');

      fireEvent.pointerDown(row, { clientX: 50, clientY: 300, button: 0 });
      await pass(450);
      fireEvent.pointerCancel(window);
      expect(row.closest('.taskline')).not.toHaveClass('lifted');

      fireEvent.pointerDown(row, { clientX: 50, clientY: 300, button: 0 });
      await pass(450);
      fireEvent.pointerUp(window, { clientX: 0, clientY: 0 });
      expect(row.closest('.taskline')).not.toHaveClass('lifted');
      expect((await record(t, 'task', 't2'))?.milestone_id).toBe('m1');
    });

    it('holds a new task with no milestone out of Done onto a milestone', async () => {
      const t = await project('phone');
      await userEvent.click(await screen.findByRole('button', { name: 'Add task' }));
      const editor = screen.getByRole('dialog', { name: 'Add task' });
      await userEvent.type(within(editor).getByLabelText('Title'), 'Buy a proofing basket');
      await userEvent.click(within(editor).getByRole('button', { name: 'Add' }));
      await userEvent.click(await within(editor).findByRole('button', { name: 'Close' }));
      const done = screen.getByRole('group', { name: 'Project end, due Dec 15' });
      const row = within(done).getByRole('button', { name: 'Buy a proofing basket' });

      fireEvent.pointerDown(row, { clientX: 50, clientY: 300, button: 0 });
      await pass(450);
      point(group('Make a starter'));
      fireEvent.pointerMove(window, { clientX: 50, clientY: 200 });
      fireEvent.pointerUp(window, { clientX: 50, clientY: 200 });
      expect(await within(group('Make a starter')).findByText('Buy a proofing basket')).toBeVisible();
      expect(within(done).queryByText('Buy a proofing basket')).toBeNull();
      const [added] = await t.db.all<{ milestone_id: string }>("SELECT milestone_id FROM task WHERE title = 'Buy a proofing basket'");
      expect(added?.milestone_id).toBe('m1');
    });
  });

  it('closes a task popup with Esc and puts focus back on its row', async () => {
    await project();
    const row = await screen.findByRole('button', { name: 'Feed the starter' });
    await userEvent.click(row);
    expect(await screen.findByRole('dialog', { name: 'Feed the starter' })).toBeVisible();
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(row).toHaveFocus();
  });

  it('adds milestones with date rules, stays open, and pushes the end when it has to', async () => {
    const t = await project();
    await userEvent.click(await screen.findByRole('button', { name: 'Add milestone' }));
    const editor = screen.getByRole('dialog', { name: 'Add milestone' });
    await userEvent.click(within(editor).getByRole('button', { name: 'Add' }));
    expect(within(editor).getByRole('alert')).toHaveTextContent('Give it a name.');
    await userEvent.type(within(editor).getByLabelText('Name'), 'Bake for a party');
    fireEvent.change(within(editor).getByLabelText('Due date'), { target: { value: '2026-10-01' } });
    await userEvent.click(within(editor).getByRole('button', { name: 'Add' }));
    expect(within(editor).getByRole('alert')).toHaveTextContent('Pick today or a later date.');
    fireEvent.change(within(editor).getByLabelText('Due date'), { target: { value: '2027-01-05' } });
    expect(within(editor).getByText("That moves the project's end to Jan 5.")).toBeVisible();
    await userEvent.click(within(editor).getByRole('button', { name: 'Add' }));
    expect(await screen.findByText('Added Bake for a party.')).toBeVisible();
    expect(within(editor).getByLabelText('Name')).toHaveValue('');
    expect((await record(t, 'project', 'p1'))).toMatchObject({ end: '2027-01-05' });
    const added = await t.db.all<{ added_on: string; due: string }>("SELECT added_on, due FROM milestone WHERE title = 'Bake for a party'");
    expect(added).toEqual([{ added_on: '2026-11-02', due: '2027-01-05' }]);
    // One Undo takes back the milestone and the end it moved.
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(async () => expect(await record(t, 'project', 'p1')).toMatchObject({ end: '2026-12-15' }));
    await waitFor(() => expect(screen.queryByRole('group', { name: 'Milestone: Bake for a party' })).toBeNull());
  });

  it('edits a milestone: a rename, a later date, met and not met, and in this plan, each said in a toast with Undo', async () => {
    const t = await project('desktop', async (w) => {
      await bread(w);
      await w.create('milestone', { project_id: 'p1', title: 'Write the recipe', due: '2026-12-01' }, 'm4');
    });
    await userEvent.click(await screen.findByRole('button', { name: /^Milestone: First loaf/ }));
    let editor = screen.getByRole('dialog', { name: 'Edit milestone' });
    await userEvent.clear(within(editor).getByLabelText('Name'));
    await userEvent.type(within(editor).getByLabelText('Name'), 'First good loaf');
    await userEvent.click(within(editor).getByRole('button', { name: 'Save' }));
    await waitFor(async () => expect((await record(t, 'milestone', 'm2'))?.title).toBe('First good loaf'));
    expect(screen.getByText('Saved First good loaf.')).toBeVisible();
    expect(screen.queryByText(/Replanned/)).toBeNull();

    await userEvent.click(await screen.findByRole('button', { name: /^Milestone: First good loaf/ }));
    editor = screen.getByRole('dialog', { name: 'Edit milestone' });
    fireEvent.change(within(editor).getByLabelText('Due date'), { target: { value: '2026-12-05' } });
    expect(within(editor).getByText('This puts it after Write the recipe.')).toBeVisible();
    await userEvent.click(within(editor).getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Replanned: 15 days later')).toBeVisible();

    await userEvent.click(await screen.findByRole('button', { name: /^Milestone: Write the recipe/ }));
    editor = screen.getByRole('dialog', { name: 'Edit milestone' });
    expect(within(editor).getByRole('checkbox', { name: 'In this plan, Oct 1 to Dec 31' })).toBeChecked();
    expect(within(editor).getByText('In this plan, Oct 1 to Dec 31').childNodes).toHaveLength(1);
    expect(within(editor).queryByRole('button', { name: 'Mark not done' })).toBeNull();
    await userEvent.click(within(editor).getByRole('checkbox', { name: 'In this plan, Oct 1 to Dec 31' }));
    expect(await screen.findByText('Removed Write the recipe from this plan.')).toBeVisible();
    await act(async () => void (await t.history.undo()));
    await waitFor(async () => expect((await record(t, 'milestone', 'm4'))?.due).toBe('2026-12-01'));
    await userEvent.click(within(editor).getByRole('button', { name: 'Mark done' }));
    expect(await screen.findByText('Marked Write the recipe done.')).toBeVisible();
    expect((await record(t, 'milestone', 'm4'))?.met_at).toBeTruthy();
    await userEvent.click(await screen.findByRole('button', { name: /^Milestone: Write the recipe/ }));
    editor = screen.getByRole('dialog', { name: 'Edit milestone' });
    expect(within(editor).queryByLabelText('Due date')).toBeNull();
    await userEvent.click(within(editor).getByRole('button', { name: 'Mark not done' }));
    await waitFor(async () => expect((await record(t, 'milestone', 'm4'))?.met_at).toBeNull());
    expect(screen.getByText('Marked Write the recipe not done.')).toBeVisible();
    // Said once each, and nowhere else on the page.
    expect(screen.queryByText(/Nov 2: /)).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(async () => expect((await record(t, 'milestone', 'm4'))?.met_at).toBeTruthy());
  });

  it('drops a milestone from its editor, and one added today leaves no trace', async () => {
    const t = await project();
    await userEvent.click(await screen.findByRole('button', { name: 'Add milestone' }));
    const add = screen.getByRole('dialog', { name: 'Add milestone' });
    await userEvent.type(within(add).getByLabelText('Name'), 'Try rye');
    fireEvent.change(within(add).getByLabelText('Due date'), { target: { value: '2026-11-30' } });
    await userEvent.click(within(add).getByRole('button', { name: 'Add' }));
    await screen.findByText('Added Try rye.');
    await userEvent.click(within(add).getByRole('button', { name: 'Close' }));

    await userEvent.click(await screen.findByRole('button', { name: /^Milestone: Try rye/ }));
    const editor = screen.getByRole('dialog', { name: 'Edit milestone' });
    await userEvent.click(within(editor).getByRole('button', { name: 'Drop milestone' }));
    expect(within(editor).getByText('Drop Try rye?')).toBeVisible();
    await userEvent.click(within(editor).getByRole('button', { name: 'Back' }));
    await userEvent.click(within(editor).getByRole('button', { name: 'Drop milestone' }));
    await userEvent.click(within(editor).getByRole('button', { name: 'Drop milestone' }));
    await waitFor(() => expect(screen.queryByRole('group', { name: 'Milestone: Try rye' })).toBeNull());
    expect(screen.queryByText(/Replanned/)).toBeNull();
    const rows = await t.db.all<{ deleted_at: string | null }>("SELECT deleted_at FROM milestone WHERE title = 'Try rye'");
    expect(rows[0]?.deleted_at).toBeTruthy();
  });

  it('pauses and resumes from its popup', async () => {
    const t = await project();
    await userEvent.click(await screen.findByRole('button', { name: 'Edit Bake a sourdough loaf' }));
    await userEvent.click(screen.getByRole('button', { name: 'Pause' }));
    expect(await screen.findByText('Paused Bake a sourdough loaf.')).toBeVisible();
    expect((await record(t, 'project', 'p1'))?.state).toBe('paused');
    expect(screen.getAllByText('Paused').some((el) => el.classList.contains('pill'))).toBe(true);
    await userEvent.click(screen.getByRole('button', { name: 'Resume' }));
    expect(await screen.findByText('Resumed Bake a sourdough loaf.')).toBeVisible();
    expect((await record(t, 'project', 'p1'))?.state).toBe('active');
  });

  it.each(['desktop', 'phone'] as const)('on %s, a project past its end asks up front, Drop in red, and Update end date offers shortcuts', async (layout) => {
    const t = await renderScreen('plan', {
      layout,
      params: { project: 'p2' },
      seed: async (w) => {
        await w.create('project', { title: 'Fix the gate', state: 'active', start: '2026-09-01', end: '2026-10-20' }, 'p2');
        await w.create('task', { kind: 'project', project_id: 'p2', title: 'Buy hinges', estimate_min: 60 }, 'x1');
      },
    });
    expect(await screen.findByText('Past end date')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Mark done' })).not.toHaveClass('danger');
    expect(screen.getByRole('button', { name: 'Drop' })).toHaveClass('danger');
    expect(screen.getByRole('button', { name: 'Update end date' })).not.toHaveClass('danger');
    await userEvent.click(screen.getByRole('button', { name: 'Update end date' }));
    expect(screen.getByRole('button', { name: 'Update end date to Dec 2' })).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: '2 weeks' }));
    await userEvent.click(screen.getByRole('button', { name: 'Update end date to Nov 16' }));
    expect(await screen.findByText('Fix the gate now ends Nov 16.')).toBeVisible();
    expect((await record(t, 'project', 'p2'))?.end).toBe('2026-11-16');
    expect(screen.queryByText('Past end date')).toBeNull();
    // What asked has gone, so focus is on Undo, which brings it back.
    expect(screen.getByRole('button', { name: 'Undo' })).toHaveFocus();
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    expect(await screen.findByText('Past end date')).toBeVisible();
    expect((await record(t, 'project', 'p2'))?.end).toBe('2026-10-20');
  });
});
