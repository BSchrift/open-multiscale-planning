import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getRecord, updateSettings } from '../../../core/records';
import type { Writer } from '../../../core/records';
import { holdTimers, pass, pickFrom, renderScreen, typeTime } from '../../app/testing';
import type { Harness } from '../../app/testing';
import { EST_STEPS } from '../../components/EstimateSlider';

/** Add practice's own button, which on phone sits in the sheet's pinned foot rather than in the form. */
const addOf = (form: HTMLElement) => screen.getAllByRole<HTMLButtonElement>('button', { name: 'Add practice' }).find((b) => b.form === form)!;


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

// Run a 10k last changed in July, on another device: more than a quarter ago, so it's asked whether it's still a goal.
async function quietRun(w: Writer) {
  await bread(w);
  const july = `${Date.parse('2026-07-01T12:00:00Z')}-000000-other`;
  const row = await w.sql.get<{ clocks: string }>("SELECT clocks FROM records WHERE id = 'g2'");
  const clocks = Object.fromEntries(Object.keys(JSON.parse(row!.clocks) as object).map((field) => [field, july]));
  await w.sql.run("UPDATE records SET clocks = :clocks WHERE id = 'g2'", { clocks: JSON.stringify(clocks) });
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
  renderScreen('goals', { layout, seed, params: { project: 'p1' } });

/** What a form says is wrong: its bar keeps an empty alert, ready for a message. */
const alertOf = (form: HTMLElement) => within(form).getAllByRole('alert').find((el) => el.textContent)!;
/** The ListRow, or the goal's head, that a title button is in, with its words beside it. */
const rowOf = (title: HTMLElement) => title.closest<HTMLElement>('.lrow, .goalheadtext')!;
const group = (name: string) => screen.getByRole('group', { name: `Milestone: ${name}` });
const record = <T extends 'task' | 'milestone' | 'project' | 'objective' | 'practice'>(t: Harness, type: T, id: string) => getRecord(t.db, type, id);

describe('Goals', () => {
  describe.each(['desktop', 'phone'] as const)('on %s', (layout) => {
    it('shows each goal with its worst project, and asks about one with nothing active for a cadence', async () => {
      await renderScreen('goals', { layout, seed: quietRun });
      expect(await screen.findByRole('heading', { level: 1, name: 'Goals' })).toBeVisible();
      const bake = screen.getByRole('button', { name: /Learn to bake bread/ });
      expect(within(rowOf(bake)).getByText('Overdue')).toBeVisible();
      expect(within(rowOf(bake)).getByText('Bake a sourdough loaf')).toBeVisible();
      expect(within(rowOf(screen.getByRole('button', { name: /Run a 10k/ }))).getByText('Nothing active. Still a goal?')).toBeVisible();
    });

    it('only says so for a goal with nothing active that changed lately, and asks again once Not now runs out', async () => {
      const t = await renderScreen('goals', { layout, seed: bread });
      const run = await screen.findByRole('button', { name: /^Run a 10k/ });
      if (layout === 'desktop') expect(within(rowOf(run)).getByText('Nothing active.')).toBeVisible();
      expect(within(rowOf(run)).queryByText(/Still a goal/)).toBeNull();
      await userEvent.click(run);
      expect(screen.queryByText('Still a goal?')).toBeNull();
      expect(screen.queryByRole('button', { name: 'Yes, not now' })).toBeNull();

      await t.write((w) => w.set('objective', 'g2', { state: 'not_now', not_now_until: '2026-11-01' }));
      expect(await screen.findByRole('button', { name: 'Yes, not now' })).toBeVisible();
    });

    it('asks Still a goal: not now with Undo, then archive and restore', async () => {
      const t = await renderScreen('goals', { layout, seed: quietRun });
      await userEvent.click(await screen.findByRole('button', { name: /Run a 10k/ }));
      await userEvent.click(screen.getByRole('button', { name: 'Yes, not now' }));
      expect(await screen.findByText('Not now. Asking again Jan 1.')).toBeVisible();
      expect(await record(t, 'objective', 'g2')).toMatchObject({ state: 'not_now', not_now_until: '2027-01-01' });
      await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
      await waitFor(async () => expect((await record(t, 'objective', 'g2'))?.state).toBe('active'));

      await userEvent.click(await screen.findByRole('button', { name: 'No, drop it' }));
      await userEvent.click(await screen.findByRole('button', { name: 'Archived, 1' }));
      expect(screen.queryByRole('button', { name: /^Run a 10k/ })).toBeNull();
      await userEvent.click(screen.getByRole('button', { name: 'Restore Run a 10k' }));
      expect(await screen.findByRole('button', { name: /^Run a 10k/ })).toBeVisible();
      expect((await record(t, 'objective', 'g2'))?.state).toBe('active');
      expect(screen.getByText('Restored Run a 10k.')).toBeVisible();
      expect(screen.getByRole('button', { name: 'Undo' })).toHaveFocus();
      await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
      await waitFor(async () => expect((await record(t, 'objective', 'g2'))?.state).toBe('archived'));
      expect(await screen.findByRole('button', { name: 'Restore Run a 10k' })).toBeVisible();
    });

    it('Still a goal keeps keyboard focus: not now on the goal, archive on Archived', async () => {
      await renderScreen('goals', { layout, seed: quietRun });
      const run = await screen.findByRole('button', { name: /Run a 10k/ });
      await userEvent.click(run);
      screen.getByRole('button', { name: 'Yes, not now' }).focus();
      await userEvent.keyboard('{Enter}');
      expect(await screen.findByText('Not now. Asking again Jan 1.')).toBeVisible();
      await waitFor(() => expect(run).toHaveFocus());
      await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
      (await screen.findByRole('button', { name: 'No, drop it' })).focus();
      await userEvent.keyboard('{Enter}');
      await waitFor(() => expect(screen.getByRole('button', { name: 'Archived, 1' })).toHaveFocus());
    });

    it('renames a goal from the pen in its title: Cancel and Esc keep the name, a blank one is refused, Enter saves', async () => {
      const t = await renderScreen('goals', { layout, seed: bread });
      const title = async () => (await record(t, 'objective', 'g1'))?.title;
      expect(await screen.findByRole('button', { name: /^Learn to bake bread/ })).toBeVisible();
      expect(screen.queryByRole('button', { name: 'Rename Learn to bake bread' })).toBeNull();
      await userEvent.click(screen.getByRole('button', { name: /^Learn to bake bread/ }));
      const pen = screen.getByRole('button', { name: 'Rename Learn to bake bread' });

      await userEvent.click(pen);
      const name = screen.getByRole('textbox', { name: /^Goal name, / });
      expect(name).toHaveValue('Learn to bake bread');
      expect(name).toHaveFocus();
      expect(screen.getByRole('button', { name: 'Delete goal…' })).toBeVisible();
      await userEvent.type(name, ' twice');
      await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
      expect(screen.queryByRole('textbox', { name: /^Goal name, / })).toBeNull();
      expect(await title()).toBe('Learn to bake bread');
      await waitFor(() => expect(screen.getByRole('button', { name: 'Rename Learn to bake bread' })).toHaveFocus());

      await userEvent.keyboard('{Enter}');
      await userEvent.type(screen.getByRole('textbox', { name: /^Goal name, / }), ' twice{Escape}');
      expect(screen.queryByRole('textbox', { name: /^Goal name, / })).toBeNull();
      expect(await title()).toBe('Learn to bake bread');
      await waitFor(() => expect(screen.getByRole('button', { name: 'Rename Learn to bake bread' })).toHaveFocus());

      await userEvent.click(screen.getByRole('button', { name: 'Rename Learn to bake bread' }));
      await userEvent.clear(screen.getByRole('textbox', { name: /^Goal name, / }));
      await userEvent.click(screen.getByRole('button', { name: 'Save' }));
      expect(screen.getByRole('alert')).toHaveTextContent('Give it a name.');
      // Tied to the field, so it's read with it, coming back to it too.
      expect(screen.getByRole('textbox', { name: /^Goal name, / })).toHaveAttribute('aria-invalid', 'true');
      expect(screen.getByRole('textbox', { name: /^Goal name, / })).toHaveAccessibleDescription('Give it a name.');
      expect(await title()).toBe('Learn to bake bread');
      await userEvent.type(screen.getByRole('textbox', { name: /^Goal name, / }), 'Bake good bread{Enter}');
      await waitFor(async () => expect(await title()).toBe('Bake good bread'));
      expect(await screen.findByRole('button', { name: /^Bake good bread/ })).toBeVisible();
      await waitFor(() => expect(screen.getByRole('button', { name: 'Rename Bake good bread' })).toHaveFocus());
      expect(screen.getByText('Renamed to Bake good bread.')).toBeVisible();
      await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
      await waitFor(async () => expect(await title()).toBe('Learn to bake bread'));
      expect(await screen.findByRole('button', { name: 'Rename Learn to bake bread' })).toBeVisible();
    });

    it('deletes a goal after a warning listing what goes with it, and Undo brings it all back', async () => {
      const t = await renderScreen('goals', {
        layout,
        seed: async (w) => {
          await bread(w);
          await w.set('practice', 'pr1', { objective_id: 'g1' });
          await w.create('time_block', { task_id: 't3', start: '2026-11-04T15:00:00Z', end: '2026-11-04T17:00:00Z', tz: 'America/Chicago' }, 'b3');
        },
      });
      await userEvent.click(await screen.findByRole('button', { name: /^Learn to bake bread/ }));
      await userEvent.click(screen.getByRole('button', { name: 'Rename Learn to bake bread' }));
      await userEvent.click(screen.getByRole('button', { name: 'Delete goal…' }));
      const ask = await screen.findByRole('dialog', { name: 'Delete Learn to bake bread?' });
      expect(ask).toHaveTextContent('1 project: Bake a sourdough loaf, with 4 milestones and 5 tasks');
      expect(ask).toHaveTextContent('1 practice: Stretch');
      await userEvent.click(within(ask).getByRole('button', { name: 'Cancel' }));
      expect(screen.queryByRole('dialog')).toBeNull();
      expect((await record(t, 'objective', 'g1'))?.deleted_at).toBeUndefined();
      await waitFor(() => expect(screen.getByRole('button', { name: 'Delete goal…' })).toHaveFocus());

      await userEvent.click(screen.getByRole('button', { name: 'Delete goal…' }));
      await userEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Yes, delete' }));
      expect(await screen.findByText('Deleted Learn to bake bread.')).toBeVisible();
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(screen.queryByRole('button', { name: /^Learn to bake bread/ })).toBeNull();
      expect(screen.getByRole('button', { name: 'Undo' })).toHaveFocus();
      for (const [type, id] of [['objective', 'g1'], ['project', 'p1'], ['milestone', 'm2'], ['task', 't3'], ['practice', 'pr1']] as const) {
        expect((await record(t, type, id))?.deleted_at, id).toBeTruthy();
      }
      expect((await getRecord(t.db, 'time_block', 'b3'))?.cancelled).toBe(true);

      await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
      expect(await screen.findByRole('button', { name: /^Learn to bake bread/ })).toBeVisible();
      for (const [type, id] of [['objective', 'g1'], ['project', 'p1'], ['milestone', 'm2'], ['task', 't3'], ['practice', 'pr1']] as const) {
        await waitFor(async () => expect((await record(t, type, id))?.deleted_at, id).toBeNull());
      }
      expect((await getRecord(t.db, 'time_block', 'b3'))?.cancelled).toBeNull();
    });

    it('deletes an archived goal from Archived, with Undo', async () => {
      const t = await renderScreen('goals', {
        layout,
        seed: async (w) => {
          await bread(w);
          await w.create('objective', { title: 'Learn to knit', state: 'archived' }, 'g3');
        },
      });
      await userEvent.click(await screen.findByRole('button', { name: 'Archived, 1' }));
      await userEvent.click(screen.getByRole('button', { name: 'Delete… Learn to knit' }));
      const ask = await screen.findByRole('dialog', { name: 'Delete Learn to knit?' });
      expect(ask).toHaveTextContent('Nothing else is under it.');
      await userEvent.click(within(ask).getByRole('button', { name: 'Yes, delete' }));
      expect(await screen.findByText('Deleted Learn to knit.')).toBeVisible();
      expect(screen.queryByRole('button', { name: /^Archived/ })).toBeNull();
      expect((await record(t, 'objective', 'g3'))?.deleted_at).toBeTruthy();
      await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
      expect(await screen.findByRole('button', { name: 'Archived, 1' })).toBeVisible();
    });

    it('moves a project to another goal from Project settings', async () => {
      const t = layout === 'phone' ? await project('phone') : await renderScreen('goals', { seed: bread });
      if (layout === 'desktop') {
        await userEvent.click(await screen.findByRole('button', { name: /Learn to bake bread/ }));
        await userEvent.click(screen.getByRole('button', { name: /^Bake a sourdough loaf/ }));
      }
      await userEvent.click(await screen.findByRole('button', { name: 'Project settings' }));
      const pickGoal = async (from: string, to: string) => {
        await userEvent.click(screen.getByRole('button', { name: `Goal, ${from}` }));
        await userEvent.click(within(screen.getByRole('dialog', { name: 'Goal' })).getByRole('radio', { name: to }));
      };
      await pickGoal('Learn to bake bread', 'Run a 10k');
      await userEvent.click(screen.getByRole('button', { name: 'Save' }));
      await waitFor(async () => expect((await record(t, 'project', 'p1'))?.objective_id).toBe('g2'));
      if (layout === 'desktop') {
        // The row moves under its new goal, which opens, and focus follows it there.
        const row = await screen.findByRole('button', { name: /^Bake a sourdough loaf/ });
        expect(screen.getByRole('button', { name: /^Run a 10k/ })).toHaveAttribute('aria-expanded', 'true');
        await waitFor(() => expect(row).toHaveFocus());
      }
      await userEvent.click(screen.getByRole('button', { name: 'Project settings' }));
      await pickGoal('Run a 10k', 'No goal');
      await userEvent.click(screen.getByRole('button', { name: 'Save' }));
      await waitFor(async () => expect((await record(t, 'project', 'p1'))?.objective_id).toBeNull());
    });

    it('takes a typed weekly aim in Project settings, where Esc and Enter stop at the field', async () => {
      const t = await project(layout);
      await userEvent.click(await screen.findByRole('button', { name: 'Project settings' }));
      const dialog = screen.getByRole('dialog', { name: 'Project settings' });
      await typeTime(dialog, 'Weekly aim', '12', async () => {
        expect(screen.getByRole('dialog', { name: 'Project settings' })).toBeInTheDocument();
        expect((await record(t, 'project', 'p1'))?.weekly_aim ?? null).not.toBe(720);
      });
      await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
      await waitFor(async () => expect((await record(t, 'project', 'p1'))?.weekly_aim).toBe(720));
    });

    it('opens Project settings as a dialog: Save applies with Undo, Cancel discards, Esc keeps changes, and focus comes back', async () => {
      const t = await project(layout);
      const open = await screen.findByRole('button', { name: 'Project settings' });
      await userEvent.click(open);
      let dialog = screen.getByRole('dialog', { name: 'Project settings' });
      // Its Ends field moves the end date, so there's no Update end date here.
      expect(within(dialog).queryByRole('button', { name: 'Update end date' })).toBeNull();
      // Mark done is beside the project's status.
      expect(within(dialog).queryByRole('button', { name: /^Mark done/ })).toBeNull();
      expect(within(dialog).getByRole('button', { name: 'Drop…' })).toBeVisible();

      await userEvent.type(within(dialog).getByLabelText('Name'), ' twice');
      fireEvent.change(within(dialog).getByLabelText('Ends'), { target: { value: '2027-01-15' } });
      expect((await record(t, 'project', 'p1'))?.title).toBe('Bake a sourdough loaf');
      await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
      expect(screen.queryByRole('dialog')).toBeNull();
      await waitFor(() => expect(open).toHaveFocus());
      expect(await record(t, 'project', 'p1')).toMatchObject({ title: 'Bake a sourdough loaf', end: '2026-12-15' });

      await userEvent.click(open);
      dialog = screen.getByRole('dialog', { name: 'Project settings' });
      expect(within(dialog).getByLabelText('Ends')).toHaveValue('2026-12-15');
      await userEvent.type(within(dialog).getByLabelText('Name'), ' twice{Escape}');
      expect(alertOf(dialog)).toHaveTextContent("Your changes aren't saved.");
      expect(within(dialog).getByRole('button', { name: 'Save' })).toHaveFocus();
      expect((await record(t, 'project', 'p1'))?.title).toBe('Bake a sourdough loaf');
      await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
      await userEvent.click(open);
      await userEvent.keyboard('{Escape}');
      expect(screen.queryByRole('dialog')).toBeNull();
      await waitFor(() => expect(open).toHaveFocus());
      expect((await record(t, 'project', 'p1'))?.title).toBe('Bake a sourdough loaf');

      await userEvent.click(open);
      dialog = screen.getByRole('dialog', { name: 'Project settings' });
      const name = within(dialog).getByLabelText('Name');
      expect(name).toHaveValue('Bake a sourdough loaf');
      await userEvent.clear(name);
      await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
      expect(alertOf(dialog)).toHaveTextContent('Give it a name.');
      await userEvent.type(name, 'Bake two loaves');
      fireEvent.change(within(dialog).getByLabelText('Ends'), { target: { value: '2026-12-01' } });
      await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
      expect(alertOf(dialog)).toHaveTextContent('Project end stays last. Pick Dec 10 or later.');
      expect((await record(t, 'project', 'p1'))?.title).toBe('Bake a sourdough loaf');

      await userEvent.click(within(dialog).getByRole('button', { name: 'Goal, Learn to bake bread' }));
      await userEvent.click(within(screen.getByRole('dialog', { name: 'Goal' })).getByRole('radio', { name: 'Run a 10k' }));
      fireEvent.change(within(dialog).getByLabelText('Starts'), { target: { value: '2026-10-05' } });
      fireEvent.change(within(dialog).getByLabelText('Ends'), { target: { value: '2027-01-15' } });
      fireEvent.change(within(dialog).getByRole('slider', { name: 'Weekly aim' }), { target: { value: String(EST_STEPS.indexOf(120)) } });
      await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
      expect(screen.queryByRole('dialog')).toBeNull();
      await waitFor(async () =>
        expect(await record(t, 'project', 'p1')).toMatchObject({ title: 'Bake two loaves', objective_id: 'g2', start: '2026-10-05', end: '2027-01-15', weekly_aim: 120 }),
      );
      // The end date's move is logged, with Undo, as moving it anywhere else is.
      expect(await screen.findByText('Nov 2: Ends Jan 15.')).toBeVisible();
      // On desktop the project moved under its new goal in place, so focus follows its row there.
      if (layout === 'phone') await waitFor(() => expect(open).toHaveFocus());
      else await waitFor(() => expect(screen.getByRole('button', { name: /^Bake two loaves/ })).toHaveFocus());
      const saved = screen.getByText('Changed Bake two loaves.').closest('.toast') as HTMLElement;
      expect(saved).toBeVisible();
      await userEvent.click(within(saved).getByRole('button', { name: 'Undo' }));
      await waitFor(async () => expect(await record(t, 'project', 'p1')).toMatchObject({ title: 'Bake a sourdough loaf', objective_id: 'g1', end: '2026-12-15' }));
    });

    it('Project settings shows and checks the project as it is now, after a sync while it is open', async () => {
      const t = await project(layout, plain);
      const open = await screen.findByRole('button', { name: 'Project settings' });
      await userEvent.click(open);
      let dialog = screen.getByRole('dialog', { name: 'Project settings' });
      // Another device moves the end earlier.
      await t.write((w) => w.set('project', 'p1', { end: '2026-11-10' }));
      await waitFor(() => expect(within(dialog).getByLabelText('Ends')).toHaveValue('2026-11-10'));
      fireEvent.change(within(dialog).getByLabelText('Starts'), { target: { value: '2026-11-20' } });
      await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
      expect(alertOf(dialog)).toHaveTextContent('Pick an end date on or after the start.');
      expect(within(dialog).getByLabelText('Ends')).toHaveAccessibleDescription('Pick an end date on or after the start.');
      expect(within(dialog).getByLabelText('Name')).not.toHaveAttribute('aria-invalid');
      expect(await record(t, 'project', 'p1')).toMatchObject({ start: '2026-10-01', end: '2026-11-10' });
      await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));

      // And the start later, with an earlier end typed after it.
      await userEvent.click(open);
      dialog = screen.getByRole('dialog', { name: 'Project settings' });
      await t.write((w) => w.set('project', 'p1', { start: '2026-12-01', end: '2026-12-15' }));
      fireEvent.change(within(dialog).getByLabelText('Ends'), { target: { value: '2026-11-15' } });
      await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
      expect(alertOf(dialog)).toHaveTextContent(/Pick (an end date on or after the start|Dec 1 or later)\./);
      expect(await record(t, 'project', 'p1')).toMatchObject({ start: '2026-12-01', end: '2026-12-15' });
    });

    it('after Resume in Project settings, Ends shows the moved end, and picking the old one again saves it', async () => {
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
      await userEvent.click(await screen.findByRole('button', { name: 'Project settings' }));
      const dialog = screen.getByRole('dialog', { name: 'Project settings' });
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
      await userEvent.click(await screen.findByRole('button', { name: 'Project settings' }));
      const dialog = screen.getByRole('dialog', { name: 'Project settings' });
      fireEvent.change(within(dialog).getByLabelText('Starts'), { target: { value: '2027-01-04' } });
      fireEvent.change(within(dialog).getByLabelText('Ends'), { target: { value: '2027-02-15' } });
      await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
      await waitFor(async () => expect(await record(t, 'project', 'p1')).toMatchObject({ start: '2027-01-04', end: '2027-02-15' }));
      const change = screen.getByText('Nov 2: Ends Feb 15.').closest('[role="status"]') as HTMLElement;
      await userEvent.click(within(change).getByRole('button', { name: 'Undo' }));
      await waitFor(async () => expect(await record(t, 'project', 'p1')).toMatchObject({ start: '2026-10-01', end: '2026-12-15' }));
    });

    it('Drop in Project settings is red, Mark done beside the status is plain, and both ask first in a dialog', async () => {
      const t = await project(layout);
      expect(await screen.findByRole('button', { name: 'Mark done' })).not.toHaveClass('danger');
      await userEvent.click(screen.getByRole('button', { name: 'Project settings' }));
      const dialog = screen.getByRole('dialog', { name: 'Project settings' });
      expect(within(dialog).getByRole('button', { name: 'Drop…' })).toHaveClass('btn', 'danger');

      await userEvent.type(within(dialog).getByLabelText('Name'), ' twice');
      await userEvent.click(within(dialog).getByRole('button', { name: 'Drop…' }));
      let ask = screen.getByRole('dialog', { name: 'Drop Bake a sourdough loaf?' });
      expect(dialog).not.toBeVisible();
      expect(within(ask).getByRole('button', { name: 'Yes, drop' })).toHaveClass('pri', 'danger');
      expect(within(ask).getByRole('heading', { name: 'Drop Bake a sourdough loaf?' })).toHaveFocus();
      await userEvent.click(within(ask).getByRole('button', { name: 'Cancel' }));
      expect(dialog).toBeVisible();
      await waitFor(() => expect(within(dialog).getByRole('button', { name: 'Drop…' })).toHaveFocus());
      expect((await record(t, 'project', 'p1'))?.state).toBe('active');

      // Esc backs out of just the close dialog, keeping what was typed in settings.
      await userEvent.click(within(dialog).getByRole('button', { name: 'Drop…' }));
      await userEvent.keyboard('{Escape}');
      expect(screen.queryByRole('dialog', { name: 'Drop Bake a sourdough loaf?' })).toBeNull();
      expect(screen.getByRole('dialog', { name: 'Project settings' })).toBeVisible();
      expect(within(dialog).getByLabelText('Name')).toHaveValue('Bake a sourdough loaf twice');
      expect(within(dialog).getByRole('button', { name: 'Drop…' })).toHaveFocus();

      // A tap on WebKit focuses the dialog rather than the button tapped; focus still goes back to Drop.
      await userEvent.click(within(dialog).getByRole('button', { name: 'Drop…' }));
      ask = screen.getByRole('dialog', { name: 'Drop Bake a sourdough loaf?' });
      ask.focus();
      fireEvent.click(within(ask).getByRole('button', { name: 'Cancel' }));
      await waitFor(() => expect(within(dialog).getByRole('button', { name: 'Drop…' })).toHaveFocus());

      await userEvent.clear(within(dialog).getByLabelText('Name'));
      await userEvent.type(within(dialog).getByLabelText('Name'), 'Bake a sourdough loaf');
      await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
      await userEvent.click(screen.getByRole('button', { name: 'Mark done' }));
      ask = screen.getByRole('dialog', { name: 'Mark Bake a sourdough loaf done?' });
      expect(within(ask).getByRole('button', { name: 'Yes, mark done' })).toHaveClass('pri');
      await userEvent.click(within(ask).getByRole('button', { name: 'All 3 tasks, Choose' }));
      await userEvent.click(screen.getByRole('option', { name: 'Mark done' }));
      await userEvent.click(within(ask).getByRole('button', { name: 'Yes, mark done' }));
      expect(await screen.findByText('Marked Bake a sourdough loaf done. Marked 3 tasks done.')).toBeVisible();
      expect((await record(t, 'project', 'p1'))?.state).toBe('finished');
    });

    it('adds a goal, then a project that needs a name and an end date', async () => {
      const t = await renderScreen('goals', { layout, seed: bread });
      await screen.findByRole('heading', { level: 1, name: 'Goals' });
      await userEvent.click(screen.getByRole('button', { name: 'Add goal' }));
      await userEvent.type(screen.getByRole('textbox', { name: 'Goal name' }), '   {Enter}');
      expect((await t.db.all('SELECT id FROM objective')).length).toBe(2);
      await userEvent.clear(screen.getByRole('textbox', { name: 'Goal name' }));
      await userEvent.type(screen.getByRole('textbox', { name: 'Goal name' }), 'Read more{Enter}');
      expect(await screen.findByText('Added Read more.')).toBeVisible();
      expect(screen.getByRole('button', { name: /^Read more/ })).toBeVisible();
      await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
      await waitFor(() => expect(screen.queryByRole('button', { name: /^Read more/ })).toBeNull());
      expect((await t.db.all('SELECT id FROM objective WHERE deleted_at IS NULL')).length).toBe(2);

      await userEvent.click(screen.getByRole('button', { name: 'Add goal' }));
      await userEvent.type(screen.getByRole('textbox', { name: 'Goal name' }), 'Write a book{Enter}');
      await userEvent.click(await screen.findByRole('button', { name: /Write a book/ }));

      await userEvent.click(screen.getByRole('button', { name: 'Add project' }));
      const form = screen.getByRole('form', { name: 'Add project' });
      // Ends with the current stretch: the default cadence's quarter.
      expect(within(form).getByLabelText('Ends')).toHaveValue('2026-12-31');
      await userEvent.click(within(form).getByRole('button', { name: 'Add project' }));
      expect(alertOf(form)).toHaveTextContent('Give it a name.');
      expect(within(form).getByLabelText('Name')).toHaveAccessibleDescription('Write a book Give it a name.');
      expect(within(form).getByLabelText('Ends')).not.toHaveAttribute('aria-invalid');
      await userEvent.type(within(form).getByLabelText('Name'), 'Draft chapters');
      fireEvent.change(within(form).getByLabelText('Ends'), { target: { value: '' } });
      await userEvent.click(within(form).getByRole('button', { name: 'Add project' }));
      expect(alertOf(form)).toHaveTextContent('Pick an end date on or after the start.');
      fireEvent.change(within(form).getByLabelText('Ends'), { target: { value: '2027-02-01' } });
      await userEvent.click(within(form).getByRole('button', { name: 'Add project' }));

      expect(await screen.findByText('Added Draft chapters, Nov 2 to Feb 1.')).toBeVisible();
      expect(screen.queryByRole('form', { name: 'Add project' })).toBeNull();
      expect(await screen.findByText('Draft chapters')).toBeVisible();
      // added_on says when it was made, so Pick can tell a project new since the stretch was planned.
      const rows = await t.db.all<{ title: string; end: string; added_on: string }>("SELECT title, end, added_on FROM project WHERE title = 'Draft chapters'");
      expect(rows).toEqual([{ title: 'Draft chapters', end: '2027-02-01', added_on: '2026-11-02' }]);
      // Its toast's Undo takes it away again, as Cmd+Z does once the toast has gone.
      expect(t.history.next().undo).toBe('Add project');
      expect(await t.history.undo()).toMatchObject({ kind: 'done', step: { words: 'Added Draft chapters.' } });
      expect(await t.db.all("SELECT title FROM project WHERE title = 'Draft chapters' AND deleted_at IS NULL")).toEqual([]);
    });

    it('ends a new project in 3 months when planning has no cadence', async () => {
      await renderScreen('goals', { layout, seed: async (w) => (await bread(w), updateSettings(w, { plan_cadence: null })) });
      await userEvent.click(await screen.findByRole('button', { name: /Learn to bake bread/ }));
      await userEvent.click(screen.getByRole('button', { name: 'Add project' }));
      expect(within(screen.getByRole('form', { name: 'Add project' })).getByLabelText('Ends')).toHaveValue('2027-02-02');
    });

    // Planning the next quarter, Jan 1 to Mar 31, opens a week before this one ends, on Dec 24.
    it.each([
      ['with this stretch before planning the next one opens', '2026-12-20T18:00:00Z', '2026-10-01', '2026-12-31'],
      ['with the next stretch once its planning opens', '2026-12-26T18:00:00Z', '2026-10-01', '2027-03-31'],
      ['with the next stretch once it has been planned', '2026-12-20T18:00:00Z', '2027-01-01', '2027-03-31'],
    ])('ends a new project %s', async (_, now, lastPlanned, end) => {
      const planned = async (w: Writer) => (await bread(w), updateSettings(w, { plan_stretch: { last_planned: lastPlanned } }));
      await renderScreen('goals', { layout, now, seed: planned });
      await userEvent.click(await screen.findByRole('button', { name: /Learn to bake bread/ }));
      await userEvent.click(screen.getByRole('button', { name: 'Add project' }));
      expect(within(screen.getByRole('form', { name: 'Add project' })).getByLabelText('Ends')).toHaveValue(end);
    });

    it('asks the overdue question: Update date previews the status, logs the change with Undo and a badge', async () => {
      const t = await project(layout);
      const fix = await screen.findByRole('group', { name: 'Milestone: Make a starter, Overdue, Due Sun Oct 25' });
      expect(within(fix).getByText('1 of 2 tasks done, 2h left.')).toBeVisible();
      await userEvent.click(within(fix).getByRole('button', { name: 'Update date' }));
      expect(within(fix).getByLabelText('New due date')).toHaveValue('2026-11-09');
      expect(within(fix).getByText('Project goes from Overdue to Behind.')).toBeVisible();
      fireEvent.change(within(fix).getByLabelText('New due date'), { target: { value: '' } });
      expect(within(fix).getByText('Pick a date after Nov 2.')).toBeVisible();
      expect(within(fix).getByRole('button', { name: 'Update date' })).toBeDisabled();
      fireEvent.change(within(fix).getByLabelText('New due date'), { target: { value: '2026-11-09' } });
      await userEvent.click(within(fix).getByRole('button', { name: 'Move to Nov 9' }));

      expect(await screen.findByText('Nov 2: Moved Make a starter from Oct 25 to Nov 9. Project went from Overdue to Behind.')).toBeVisible();
      expect(screen.getByText('Replanned: 15 days later')).toBeVisible();
      expect(screen.queryByRole('group', { name: /, Overdue, Due / })).toBeNull();
      expect((await record(t, 'milestone', 'm1'))).toMatchObject({ due: '2026-11-09' });

      await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
      expect(await screen.findByRole('group', { name: 'Milestone: Make a starter, Overdue, Due Sun Oct 25' })).toBeVisible();
      expect(screen.queryByText(/Replanned/)).toBeNull();
    });
  });

  it('drops an overdue milestone, moving its open task to the next one, and undoes', async () => {
    const t = await project();
    const fix = await screen.findByRole('group', { name: 'Milestone: Make a starter, Overdue, Due Sun Oct 25' });
    await userEvent.click(within(fix).getByRole('button', { name: 'Drop milestone…' }));
    expect(within(fix).getByText('Drop Make a starter?')).toBeVisible();
    expect(within(fix).queryByText(/stays on record/)).toBeNull();
    expect(within(fix).getByRole('radio', { name: 'Move to First loaf, due Nov 20' })).toBeChecked();
    await userEvent.click(within(fix).getByRole('button', { name: 'Yes, drop' }));

    expect(await screen.findByText('Nov 2: Dropped Make a starter. Moved 1 task to First loaf. Project went from Overdue to Behind.')).toBeVisible();
    expect(screen.getByText('Replanned: 1 milestone dropped')).toBeVisible();
    expect(await record(t, 'task', 't2')).toMatchObject({ milestone_id: 'm2', moved_from: 'm1' });
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(async () => expect((await record(t, 'task', 't2'))?.milestone_id).toBe('m1'));
  });

  it('cancels a dropped milestone\'s open task when asked, freeing its time', async () => {
    const t = await project('desktop', async (w) => {
      await bread(w);
      await w.create('time_block', { task_id: 't2', start: '2026-11-03T15:00:00Z', end: '2026-11-03T17:00:00Z', tz: 'America/Chicago' }, 'b1');
    });
    const fix = await screen.findByRole('group', { name: 'Milestone: Make a starter, Overdue, Due Sun Oct 25' });
    await userEvent.click(within(fix).getByRole('button', { name: 'Drop milestone…' }));
    await userEvent.click(within(fix).getByRole('radio', { name: 'Drop it, 2h off the project' }));
    await userEvent.click(within(fix).getByRole('button', { name: 'Yes, drop' }));
    expect(await screen.findByText(/Dropped 1 task/)).toBeVisible();
    expect((await record(t, 'task', 't2'))?.cancelled_at).toBeTruthy();
    expect((await getRecord(t.db, 'time_block', 'b1'))?.cancelled).toBe(true);
  });

  it('marks an overdue milestone\'s open tasks done, and unticking brings the question back', async () => {
    const t = await project();
    const fix = await screen.findByRole('group', { name: 'Milestone: Make a starter, Overdue, Due Sun Oct 25' });
    await userEvent.click(within(fix).getByRole('button', { name: 'Mark 1 task done' }));
    expect(await screen.findByText(/Marked Make a starter done, and ticked 1 task/)).toBeVisible();
    expect(screen.queryByRole('group', { name: /, Overdue, Due / })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));

    await userEvent.click(await within(group('Make a starter')).findByRole('checkbox', { name: 'Feed the starter done' }));
    await waitFor(() => expect(screen.queryByRole('group', { name: /, Overdue, Due / })).toBeNull());
    expect((await record(t, 'task', 't2'))?.done_at).toBeTruthy();
    await userEvent.click(within(group('Make a starter')).getByRole('button', { name: 'Done, 2: Make a starter' }));
    await userEvent.click(within(group('Make a starter')).getByRole('checkbox', { name: 'Feed the starter done' }));
    expect(await screen.findByRole('group', { name: 'Milestone: Make a starter, Overdue, Due Sun Oct 25' })).toBeVisible();
  });

  it('folds milestones: the next open one starts open, met ones folded, progress always on the row', async () => {
    await project();
    const fold = (name: string) => screen.findByRole('button', { name: `${name} tasks` });
    expect(await fold('Make a starter')).toHaveAttribute('aria-expanded', 'true');
    expect(await fold('Buy flour')).toHaveAttribute('aria-expanded', 'false');
    expect(await fold('First loaf')).toHaveAttribute('aria-expanded', 'false');
    expect(within(group('Make a starter')).getByRole('button', { name: /, 1 of 2 done, due Sun Oct 25$/ })).toBeVisible();
    expect(within(group('Buy flour')).getByRole('button', { name: 'Buy flour, Done Fri Oct 9' })).toBeVisible();
    expect(within(group('First loaf')).getByRole('button', { name: /, 0 of 1 done, due Fri Nov 20$/ })).toBeVisible();
    expect(within(group('First loaf')).queryByText('Shape the dough')).toBeNull();
    await userEvent.click(await fold('First loaf'));
    expect(within(group('First loaf')).getByText('Shape the dough')).toBeVisible();
    // Overdue is said by its pill, never by the name's colour.
    expect(within(group('Make a starter')).getByText('Overdue')).toHaveClass('pill');
    expect(within(group('First loaf')).queryByText('Overdue')).toBeNull();
  });

  // Make a starter is overdue, so the page has the timeline and the overdue question to put after the tasks.
  const startsWithTasks = (within: HTMLElement) => {
    const groups = [...within.querySelectorAll('.msgroup')];
    const headings = groups.map((g) => g.querySelector('h2'));
    expect(headings.map((h) => h?.closest('.msgroup')?.getAttribute('aria-label'))).toEqual([
      'Milestone: Buy flour',
      'Milestone: Make a starter',
      'Milestone: First loaf',
      'Milestone: Share a loaf',
      'Project end, due Tue Dec 15',
    ]);
    expect(headings[1]).toHaveAccessibleName(/^Milestone: Make a starter, ?Overdue, ?1 of 2 done, due Sun Oct 25$/);
    expect(headings[4]).toHaveAccessibleName('Project end, due Tue Dec 15');
    const after = (el: Element) => expect(groups.at(-1)!.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    after(screen.getByRole('img', { name: /Project end, due Dec 15/ }));
    after(screen.getByRole('group', { name: 'Milestone: Make a starter, Overdue, Due Sun Oct 25' }));
  };

  it('on phone, the project page starts with its tasks under milestone headings, then the timeline and the overdue question', async () => {
    await project('phone');
    const title = await screen.findByRole('heading', { level: 1, name: 'Bake a sourdough loaf' });
    startsWithTasks(document.body);
    // The tasks are the first headings after the title.
    const all = screen.getAllByRole('heading');
    expect(all[all.indexOf(title) + 1]?.closest('.msgroup')).toHaveAttribute('aria-label', 'Milestone: Buy flour');
  });

  it('on desktop, a link to a project opens Goals with it open in place under its goal, scrolled to, and its row focused', async () => {
    await project('desktop');
    expect(screen.queryByRole('heading', { level: 1, name: 'Bake a sourdough loaf' })).toBeNull();
    expect(await screen.findByRole('heading', { level: 1, name: 'Goals' })).toBeVisible();
    expect(screen.getByRole('button', { name: /^Learn to bake bread/ })).toHaveAttribute('aria-expanded', 'true');
    const row = screen.getByRole('button', { name: /^Bake a sourdough loaf/ });
    expect(row).toHaveAttribute('aria-expanded', 'true');
    await waitFor(() => expect(row).toHaveFocus());
    startsWithTasks(document.querySelector<HTMLElement>('.inproject')!);
  });

  it('on desktop, a project opened in place in Goals starts with its tasks', async () => {
    await renderScreen('goals', { seed: bread });
    await userEvent.click(await screen.findByRole('button', { name: /Learn to bake bread/ }));
    await userEvent.click(screen.getByRole('button', { name: /^Bake a sourdough loaf/ }));
    startsWithTasks(document.querySelector<HTMLElement>('.inproject')!);
  });

  it('ends with the implicit Done at the project end, holding the tasks with no milestone, in the list and on the timeline', async () => {
    await project('desktop', async (w) => {
      await bread(w);
      await w.create('task', { kind: 'project', project_id: 'p1', title: 'Clean the oven', estimate_min: 30 }, 't5');
    });
    const done = await screen.findByRole('group', { name: 'Project end, due Tue Dec 15' });
    const groups = screen.getAllByRole('group').filter((g) => g.classList.contains('msgroup'));
    expect(groups.at(-1)).toBe(done);
    expect(within(done).getByText('Project end')).toBeVisible();
    expect(done.querySelector('.msdia.done.on')).not.toBeNull();
    await userEvent.click(within(done).getByRole('button', { name: 'Project end tasks' }));
    expect(within(done).getByText('Clean the oven')).toBeVisible();
    expect(screen.queryByText('Tasks with no milestone')).toBeNull();
    expect(screen.getByRole('img', { name: /Milestone Share a loaf, due Dec 10, in the plan\. Project end, due Dec 15, in the plan\.$/ })).toBeInTheDocument();
    // The diamond says milestone, so the timeline's labels are the names alone, and Project end is never a milestone.
    const labels = [...document.querySelectorAll('.gantt .glabel > span:first-child')].map((l) => l.textContent);
    expect(labels.at(-1)).toBe('Project end');
    expect(labels).toContain('Share a loaf');
    // An overdue one says so in its pill, its name in ink as the rest are.
    const late = [...document.querySelectorAll('.gantt .glabel')].find((l) => l.textContent?.startsWith('Make a starter'))!;
    expect(within(late as HTMLElement).getByText('Overdue')).toHaveClass('pill');
    expect(late.querySelector('.latetext')).toBeNull();
    expect(labels.filter((l) => l?.startsWith('Milestone'))).toEqual([]);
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
    await userEvent.click(await screen.findByRole('button', { name: 'First loaf tasks' }));
    const rowOf = (title: string) => screen.getByRole('button', { name: title }).closest<HTMLElement>('.taskline')!;
    await screen.findByRole('button', { name: 'Buy a banneton' });
    // Read aloud with its estimate in words.
    expect(within(rowOf('Buy a banneton')).getByText('Nov 12, 1h')).toHaveAttribute('aria-hidden', 'true');
    expect(within(rowOf('Buy a banneton')).getByText('Nov 12, 1 hour')).toHaveClass('sr');
    expect(rowOf('Buy a banneton').querySelector('.latewarn')).toBeNull();
    expect(rowOf('Bake the test loaf')).toHaveTextContent('Nov 21 to Nov 23, 1h');
    expect(within(rowOf('Bake the test loaf')).getByText('Due after First loaf (Nov 20)').querySelector('svg')).not.toBeNull();
    // Under Project end, its deadline is the project's end.
    await userEvent.click(screen.getByRole('button', { name: 'Project end tasks' }));
    expect(within(rowOf('Write up the recipe')).getByText('Due after the project ends (Dec 15)')).toBeVisible();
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
      expect(await within(editor).findByText('Added Proof the dough.')).toBeVisible();
      expect(await t.db.all("SELECT estimate_min FROM task WHERE title = 'Proof the dough'")).toEqual([{ estimate_min: 90 }]);
    });

    it('adds tasks with the estimate slider, staying open; edits move them; delete has Undo', async () => {
      const t = await project(layout);
      await userEvent.click(await screen.findByRole('button', { name: 'Add task to Make a starter' }));
      let editor = screen.getByRole('dialog', { name: 'Add task' });
      expect(within(editor).getByLabelText('Milestone')).toHaveValue('m1');
      await userEvent.click(within(editor).getByRole('button', { name: 'Add' }));
      expect(alertOf(editor)).toHaveTextContent('Give it a title.');
      expect(within(editor).getByRole('combobox', { name: 'Title' })).toHaveAccessibleDescription('Give it a title.');
      await userEvent.type(within(editor).getByLabelText('Title'), 'Proof the dough');
      fireEvent.change(within(editor).getByRole('slider', { name: 'Time estimate' }), { target: { value: String(EST_STEPS.indexOf(45)) } });
      await userEvent.click(within(editor).getByRole('button', { name: 'Add' }));
      expect(await within(editor).findByText('Added Proof the dough.')).toBeVisible();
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
      await userEvent.click(within(await screen.findByRole('dialog', { name: 'Feed the starter' })).getByRole('button', { name: 'Delete task' }));
      expect(await screen.findByText('Deleted Feed the starter.')).toBeVisible();
      expect((await record(t, 'task', 't2'))?.deleted_at).toBeTruthy();
      await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
      expect(await screen.findByRole('button', { name: 'Feed the starter' })).toBeVisible();
    });

    const addOutsideMilestones = async (title: string) => {
      await userEvent.click(await screen.findByRole('button', { name: 'Add task' }));
      const editor = screen.getByRole('dialog', { name: 'Add task' });
      expect(within(editor).getByLabelText('Milestone')).toHaveValue('');
      await userEvent.type(within(editor).getByLabelText('Title'), title);
      await userEvent.click(within(editor).getByRole('button', { name: 'Add' }));
      await userEvent.click(await within(editor).findByRole('button', { name: 'Close' }));
    };

    it('a task added outside a milestone shows under Project end, opening it, and stays there as the data reloads', async () => {
      const t = await project(layout, oneMilestone);
      await addOutsideMilestones('Buy flour');

      const done = screen.getByRole('group', { name: 'Project end, due Tue Dec 15' });
      expect(within(done).getByRole('button', { name: 'Project end tasks' })).toHaveAttribute('aria-expanded', 'true');
      expect(await within(done).findByText('Buy flour')).toBeVisible();
      expect(screen.getAllByText('Buy flour')).toHaveLength(1);

      // A write from elsewhere, as a sync makes, reloads the project.
      await t.write((w) => w.create('task', { kind: 'project', project_id: 'p1', milestone_id: 'm1', title: 'Feed the starter', estimate_min: 30 }));
      expect(await within(group('Make a starter')).findByText('Feed the starter')).toBeVisible();
      expect(within(screen.getByRole('group', { name: 'Project end, due Tue Dec 15' })).getByText('Buy flour')).toBeVisible();
      expect(screen.getAllByText('Buy flour')).toHaveLength(1);
    });

    it('with no milestones, Add task still puts the task under Project end', async () => {
      const t = await project(layout, async (w) => {
        await w.create('project', { title: 'Bake a sourdough loaf', state: 'active', start: '2026-10-01', end: '2026-12-15' }, 'p1');
      });
      await addOutsideMilestones('Buy flour');
      expect(await within(screen.getByRole('group', { name: 'Project end, due Tue Dec 15' })).findByText('Buy flour')).toBeVisible();
      expect(await t.db.all("SELECT milestone_id FROM task WHERE title = 'Buy flour'")).toEqual([{ milestone_id: null }]);
    });

    it('Project end is not a stored milestone: nothing edits, drops or deletes it', async () => {
      await project(layout, async (w) => {
        await oneMilestone(w);
        await w.create('task', { kind: 'project', project_id: 'p1', title: 'Buy flour', estimate_min: 30 }, 't1');
      });
      const done = await screen.findByRole('group', { name: 'Project end, due Tue Dec 15' });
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
      await userEvent.click(within(head).getByRole('button', { name: 'Project end tasks' }));
      await userEvent.click(within(done).getByRole('button', { name: 'Buy flour' }));
      let editor = await screen.findByRole('dialog', { name: 'Buy flour' });
      await userEvent.click(within(editor).getByLabelText('Belongs to'));
      expect(within(editor).getAllByRole('option').map((o) => o.textContent)).toEqual([
        'Inbox',
        'One offs',
        'Bake a sourdough loaf, Make a starter',
        'Bake a sourdough loaf, Project end',
      ]);
      // The list is open, on phone in its sheet.
      await userEvent.click(screen.getByRole('option', { name: 'Bake a sourdough loaf, Make a starter' }));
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

    it('hides them by default, still counted, and the Done fold shows them in every group until it closes', async () => {
      await project(layout, more);
      const ms = await starter();
      expect(within(ms).getByText('Feed the starter')).toBeVisible();
      expect(within(ms).queryByText('Mix flour and water')).toBeNull();
      // Cancelled isn't completed: it stays in view and out of the count, as in the progress.
      expect(within(ms).getByText('Buy a jar').closest('.taskline')).toHaveTextContent('Dropped');
      expect(within(ms).getByRole('checkbox', { name: 'Buy a jar done' })).toBeDisabled();
      expect(within(ms).getByRole('button', { name: /, 1 of 3 done, due Sun Oct 25$/ })).toBeVisible();
      // Named for its group, since every group can have one.
      const show = within(ms).getByRole('button', { name: 'Done, 1: Make a starter' });
      expect(show).toHaveTextContent(/^Done1$/);
      expect(show).toHaveAttribute('aria-expanded', 'false');
      await userEvent.click(screen.getByRole('button', { name: 'Old idea tasks' }));
      expect(within(group('Old idea')).getByText('Try rye')).toBeVisible();
      expect(within(group('Old idea')).queryByRole('button', { name: /completed/ })).toBeNull();

      await userEvent.click(show);
      expect(show).toHaveTextContent(/^Done1$/);
      expect(show).toHaveAccessibleName('Done, 1: Make a starter');
      expect(within(ms).getByText('Mix flour and water').closest('.taskline')).toHaveClass('s-done');
      expect(show).toHaveAttribute('aria-expanded', 'true');
      expect(show).toHaveFocus();
      expect(localStorage.getItem('multiscale.showCompleted')).toBe('true');
      // A folded group opens with its completed tasks showing too.
      await userEvent.click(screen.getByRole('button', { name: 'Buy flour tasks' }));
      expect(within(group('Buy flour')).getByText('Order flour')).toBeVisible();
      expect(within(group('Buy flour')).getByRole('button', { name: 'Done, 1: Buy flour' })).toBeVisible();
      await userEvent.click(screen.getByRole('button', { name: 'Project end tasks' }));
      expect(screen.getByRole('button', { name: /^Done, \d+: Project end$/ })).toBeVisible();

      await userEvent.click(show);
      expect(within(ms).queryByText('Mix flour and water')).toBeNull();
      expect(within(group('Buy flour')).queryByText('Order flour')).toBeNull();
      expect(within(group('Buy flour')).getByRole('button', { name: 'Done, 1: Buy flour' })).toHaveAttribute('aria-expanded', 'false');
      expect(screen.queryByText('Wash the bowl')).toBeNull();
    });

    it('ticking one while they are hidden takes it out of view with Undo, and focus moves to the next task, else to Show done', async () => {
      const t = await project(layout, more);
      const ms = await starter();
      await press(within(ms).getByRole('checkbox', { name: 'Feed the starter done' }));
      expect(await screen.findByText('Marked Feed the starter done.')).toBeVisible();
      await waitFor(() => expect(within(ms).queryByText('Feed the starter')).toBeNull());
      expect(within(ms).getByRole('checkbox', { name: 'Warm the water done' })).toHaveFocus();
      expect(within(ms).getByRole('button', { name: 'Done, 2: Make a starter' })).toBeVisible();
      expect(within(ms).getByRole('button', { name: /, 2 of 3 done, due Sun Oct 25$/ })).toBeVisible();

      // First loaf has nothing completed yet, so its Show done arrives with the tick.
      await press(screen.getByRole('button', { name: 'First loaf tasks' }));
      const loaf = group('First loaf');
      expect(within(loaf).queryByRole('button', { name: /completed/ })).toBeNull();
      await press(within(loaf).getByRole('checkbox', { name: 'Shape the dough done' }));
      expect(await screen.findByText('Marked Shape the dough done.')).toBeVisible();
      await waitFor(() => expect(within(loaf).getByRole('button', { name: 'Done, 1: First loaf' })).toHaveFocus());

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
      point(within(group('First loaf')).getByText('First loaf'));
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
      await userEvent.click(await screen.findByRole('button', { name: 'Project end tasks' }));
      await userEvent.click(screen.getByRole('button', { name: 'Add task to Project end' }));
      const editor = screen.getByRole('dialog', { name: 'Add task' });
      await userEvent.type(within(editor).getByLabelText('Title'), 'Buy a proofing basket');
      await userEvent.click(within(editor).getByRole('button', { name: 'Add' }));
      await userEvent.click(await within(editor).findByRole('button', { name: 'Close' }));
      const done = screen.getByRole('group', { name: 'Project end, due Tue Dec 15' });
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

  it('on desktop, the inline add forms give focus back to their button on Esc and on save', async () => {
    await renderScreen('goals', { seed: bread });
    await userEvent.click(await screen.findByRole('button', { name: /Learn to bake bread/ }));
    const addProject = screen.getByRole('button', { name: 'Add project' });
    await userEvent.click(addProject);
    expect(within(screen.getByRole('form', { name: 'Add project' })).getByLabelText('Name')).toHaveFocus();
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('form', { name: 'Add project' })).toBeNull();
    expect(addProject).toHaveFocus();

    await userEvent.keyboard('{Enter}');
    await userEvent.keyboard('Draft chapters{Enter}');
    expect(await screen.findByText(/^Added Draft chapters, /)).toBeVisible();
    await waitFor(() => expect(addProject).toHaveFocus());

    const addPractice = screen.getByRole('button', { name: 'Add practice' });
    await userEvent.click(addPractice);
    await userEvent.keyboard('{Escape}');
    expect(addPractice).toHaveFocus();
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
    expect(alertOf(editor)).toHaveTextContent('Give it a name.');
    await userEvent.type(within(editor).getByLabelText('Name'), 'Bake for a party');
    fireEvent.change(within(editor).getByLabelText('Due date'), { target: { value: '2026-10-01' } });
    await userEvent.click(within(editor).getByRole('button', { name: 'Add' }));
    expect(alertOf(editor)).toHaveTextContent('Pick today or a later date.');
    fireEvent.change(within(editor).getByLabelText('Due date'), { target: { value: '2027-01-05' } });
    expect(within(editor).getByText("That moves the project's end to Jan 5.")).toBeVisible();
    await userEvent.click(within(editor).getByRole('button', { name: 'Add' }));
    expect(await within(editor).findByText('Added Bake for a party.')).toBeVisible();
    expect(within(editor).getByLabelText('Name')).toHaveValue('');
    expect((await record(t, 'project', 'p1'))).toMatchObject({ end: '2027-01-05' });
    const added = await t.db.all<{ added_on: string; due: string }>("SELECT added_on, due FROM milestone WHERE title = 'Bake for a party'");
    expect(added).toEqual([{ added_on: '2026-11-02', due: '2027-01-05' }]);
  });

  it('edits a milestone: a rename logs nothing, a later date is slip, met and not met, plan toggle', async () => {
    const t = await project('desktop', async (w) => {
      await bread(w);
      await w.create('milestone', { project_id: 'p1', title: 'Write the recipe', due: '2026-12-01' }, 'm4');
    });
    await userEvent.click(await screen.findByRole('button', { name: /^First loaf, / }));
    let editor = screen.getByRole('dialog', { name: 'Edit milestone' });
    await userEvent.clear(within(editor).getByLabelText('Name'));
    await userEvent.type(within(editor).getByLabelText('Name'), 'First good loaf');
    await userEvent.click(within(editor).getByRole('button', { name: 'Save' }));
    await waitFor(async () => expect((await record(t, 'milestone', 'm2'))?.title).toBe('First good loaf'));
    expect(screen.queryByText(/Nov 2: /)).toBeNull();

    await userEvent.click(await screen.findByRole('button', { name: /^First good loaf, / }));
    editor = screen.getByRole('dialog', { name: 'Edit milestone' });
    fireEvent.change(within(editor).getByLabelText('Due date'), { target: { value: '2026-12-05' } });
    expect(within(editor).getByText('This puts it after Write the recipe.')).toBeVisible();
    await userEvent.click(within(editor).getByRole('button', { name: 'Save' }));
    expect(await screen.findByText(/Nov 2: Moved First good loaf from Nov 20 to Dec 5\./)).toBeVisible();

    await userEvent.click(await screen.findByRole('button', { name: /^Write the recipe, / }));
    editor = screen.getByRole('dialog', { name: 'Edit milestone' });
    expect(within(editor).getByRole('switch', { name: 'In this plan, Oct 1 to Dec 31' })).toBeChecked();
    expect(within(editor).queryByRole('button', { name: 'Mark not done' })).toBeNull();
    await userEvent.click(within(editor).getByRole('button', { name: 'Mark done' }));
    expect(await screen.findByText(/Nov 2: Marked Write the recipe done\./)).toBeVisible();
    expect((await record(t, 'milestone', 'm4'))?.met_at).toBeTruthy();
    await userEvent.click(await screen.findByRole('button', { name: /^Write the recipe, / }));
    editor = screen.getByRole('dialog', { name: 'Edit milestone' });
    expect(within(editor).queryByLabelText('Due date')).toBeNull();
    await userEvent.click(within(editor).getByRole('button', { name: 'Mark not done' }));
    await waitFor(async () => expect((await record(t, 'milestone', 'm4'))?.met_at).toBeNull());
  });

  it('drops a milestone from its editor, and one added today leaves no trace', async () => {
    const t = await project();
    await userEvent.click(await screen.findByRole('button', { name: 'Add milestone' }));
    const add = screen.getByRole('dialog', { name: 'Add milestone' });
    await userEvent.type(within(add).getByLabelText('Name'), 'Try rye');
    fireEvent.change(within(add).getByLabelText('Due date'), { target: { value: '2026-11-30' } });
    await userEvent.click(within(add).getByRole('button', { name: 'Add' }));
    await within(add).findByText('Added Try rye.');
    await userEvent.click(within(add).getByRole('button', { name: 'Close' }));

    await userEvent.click(await screen.findByRole('button', { name: /^Try rye, / }));
    const editor = screen.getByRole('dialog', { name: 'Edit milestone' });
    await userEvent.click(within(editor).getByRole('button', { name: 'Drop milestone…' }));
    expect(within(editor).getByText('Drop Try rye?')).toBeVisible();
    await userEvent.click(within(editor).getByRole('button', { name: 'Cancel' }));
    await userEvent.click(within(editor).getByRole('button', { name: 'Drop milestone…' }));
    await userEvent.click(within(editor).getByRole('button', { name: 'Yes, drop' }));
    await waitFor(() => expect(screen.queryByRole('group', { name: 'Milestone: Try rye' })).toBeNull());
    expect(screen.queryByText(/Replanned/)).toBeNull();
    const rows = await t.db.all<{ deleted_at: string | null }>("SELECT deleted_at FROM milestone WHERE title = 'Try rye'");
    expect(rows[0]?.deleted_at).toBeTruthy();
  });

  it.each(['desktop', 'phone'] as const)('on %s, pauses from Project settings, and Resume is on the project itself', async (layout) => {
    const t = await project(layout);
    await userEvent.click(await screen.findByRole('button', { name: 'Project settings' }));
    const settings = screen.getByRole('dialog', { name: 'Project settings' });
    await userEvent.click(within(settings).getByRole('button', { name: 'Pause' }));
    expect((await record(t, 'project', 'p1'))?.state).toBe('paused');
    await userEvent.click(within(settings).getByRole('button', { name: 'Cancel' }));
    const pill = (await screen.findAllByText('Paused')).find((el) => el.classList.contains('pill'));
    expect(pill?.querySelector('svg')).not.toBeNull();
    const resume = screen.getByRole('button', { name: 'Resume' });
    expect(resume).not.toHaveClass('pri');
    await userEvent.click(resume);
    expect(await screen.findByText('Nov 2: Resumed.')).toBeVisible();
    expect((await record(t, 'project', 'p1'))?.state).toBe('active');
  });

  it('orders Project settings as its fields, its actions, then Cancel and Save, the one filled button', async () => {
    await project();
    await userEvent.click(await screen.findByRole('button', { name: 'Project settings' }));
    const settings = screen.getByRole('dialog', { name: 'Project settings' });
    expect(within(settings).getAllByRole('button').map((b) => b.textContent)).toEqual(['', 'Learn to bake bread', '4h', 'Pause', 'Drop…', 'Cancel', 'Save']);
    expect([...settings.querySelectorAll('.btn.pri')].map((b) => b.textContent)).toEqual(['Save']);
    expect(within(settings).getByRole('button', { name: 'Drop…' })).toHaveClass('danger');
  });

  it('asks in Project settings with no open tasks, its Yes the one filled button and its Cancel the one Cancel', async () => {
    const t = await project('desktop', plain);
    await userEvent.click(await screen.findByRole('button', { name: 'Project settings' }));
    const settings = screen.getByRole('dialog', { name: 'Project settings' });
    await userEvent.click(within(settings).getByRole('button', { name: 'Drop…' }));
    const ask = within(settings).getByRole('alertdialog', { name: /^Drop Write the report/ });
    expect(within(ask).getByRole('button', { name: 'Cancel' })).toHaveFocus();
    expect(within(settings).getAllByRole('button', { name: 'Cancel' })).toHaveLength(1);
    expect([...settings.querySelectorAll('.btn.pri')].map((b) => b.textContent)).toEqual(['Yes, drop']);
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(within(settings).getByRole('button', { name: 'Drop…' })).toHaveFocus());
    await userEvent.click(within(settings).getByRole('button', { name: 'Drop…' }));
    expect(within(settings).getByRole('button', { name: 'Yes, drop' })).toHaveClass('danger');
    await userEvent.click(within(settings).getByRole('button', { name: 'Yes, drop' }));
    await waitFor(async () => expect((await record(t, 'project', 'p1'))?.state).toBe('dropped'));
  });

  describe('what a project needs is in view', () => {
    it.each(['desktop', 'phone'] as const)('on %s, Update date on the status line brings the overdue question into view and focus', async (layout) => {
      await project(layout);
      await userEvent.click(await screen.findByRole('button', { name: 'Update date for Make a starter' }));
      expect(screen.getByRole('group', { name: 'Milestone: Make a starter, Overdue, Due Sun Oct 25' })).toHaveFocus();
    });

    it("a paused project's meter is named by the project, with nothing expected", async () => {
      await project('phone', async (w) => {
        await plain(w);
        await w.set('project', 'p1', { state: 'paused' });
        await w.create('task', { kind: 'project', project_id: 'p1', title: 'Outline', estimate_min: 180, done_at: '2026-10-20T15:00:00Z' }, 'x1');
        await w.create('task', { kind: 'project', project_id: 'p1', title: 'Draft', estimate_min: 120 }, 'x2');
      });
      const meter = await screen.findByRole('meter', { name: 'Write the report' });
      expect(meter).toHaveAttribute('aria-valuetext', '3 hours done of 5 hours');
      expect(meter).toHaveTextContent('3h done of 5h');
      expect(meter).not.toHaveTextContent('expected');
      expect(screen.getAllByText('Paused').find((el) => el.classList.contains('pill'))?.querySelector('svg')).not.toBeNull();
      expect(screen.getByRole('button', { name: 'Resume' })).not.toHaveClass('pri');
    });

    it('an active project has what is expected by now on its meter, said in the same units', async () => {
      await project('desktop', async (w) => {
        await plain(w);
        await w.create('task', { kind: 'project', project_id: 'p1', title: 'Outline', estimate_min: 180, done_at: '2026-10-20T15:00:00Z' }, 'x1');
        await w.create('task', { kind: 'project', project_id: 'p1', title: 'Draft', estimate_min: 120 }, 'x2');
      });
      const meter = await screen.findByRole('meter', { name: 'Write the report' });
      expect(meter.getAttribute('aria-valuetext')).toMatch(/^3 hours done of 5 hours, \d+ hours?( \d+ minutes?)? expected by now$/);
    });

    it.each(['desktop', 'phone'] as const)('on %s, a project with no tasks shows only Add task and Add milestone under its status', async (layout) => {
      await project(layout, plain);
      expect(await screen.findByRole('button', { name: 'Add task' })).toBeVisible();
      expect(screen.getByRole('button', { name: 'Add milestone' })).toBeVisible();
      expect(screen.queryByRole('group', { name: /^Project end/ })).toBeNull();
      expect(screen.queryByRole('meter')).toBeNull();
      expect(screen.queryByRole('img', { name: /Project end/ })).toBeNull();
    });

    it('each group has its own Add task, and none sits outside them', async () => {
      await project('desktop', async (w) => {
        await bread(w);
        await w.create('task', { kind: 'project', project_id: 'p1', title: 'Clean the oven', estimate_min: 30 }, 't5');
      });
      await userEvent.click(await screen.findByRole('button', { name: 'Project end tasks' }));
      const adds = within(document.querySelector<HTMLElement>('.projectbody')!).getAllByRole('button', { name: /^Add task/ });
      // One for each open group: Make a starter, the next due, and Project end.
      expect(adds.map((b) => b.getAttribute('aria-label'))).toEqual(['Add task to Make a starter', 'Add task to Project end']);
      expect(adds.every((b) => b.closest('.msgroup'))).toBe(true);
      expect(within(screen.getByRole('group', { name: 'Project end, due Tue Dec 15' })).getByRole('button', { name: 'Add task to Project end' })).toBeVisible();
    });
  });

  describe("goals' rows and folds", () => {
    it.each(['desktop', 'phone'] as const)('on %s, Still a goal? is the open goal\'s first row, a question with no fill', async (layout) => {
      await renderScreen('goals', { layout, seed: quietRun });
      await userEvent.click(await screen.findByRole('button', { name: /^Run a 10k/ }));
      const ask = screen.getByRole('group', { name: 'Still a goal?' });
      expect(ask.parentElement!.firstElementChild).toBe(ask);
      expect(within(ask).getByRole('button', { name: 'Yes, not now' })).not.toHaveClass('pri');
      expect(within(ask).getByRole('button', { name: 'No, drop it' })).toHaveClass('danger');
      expect(within(ask).getByRole('button', { name: 'No, drop it' })).not.toHaveClass('pri');
    });

    it.each(['desktop', 'phone'] as const)('on %s, every row under a goal has its kind mark, and Archived says what each item is', async (layout) => {
      await renderScreen('goals', {
        layout,
        seed: async (w) => {
          await bread(w);
          await w.set('practice', 'pr1', { objective_id: 'g1' });
          await w.create('objective', { title: 'Learn to knit', state: 'archived' }, 'g3');
          await w.create('project', { objective_id: 'g1', title: 'Bake rye', state: 'finished', start: '2026-09-01', end: '2026-10-01' }, 'p9');
        },
      });
      await userEvent.click(await screen.findByRole('button', { name: /^Learn to bake bread/ }));
      expect(rowOf(screen.getByRole('button', { name: /^Bake a sourdough loaf/ })).querySelector('.kindmark.project')).not.toBeNull();
      expect(rowOf(screen.getByRole('button', { name: /^Stretch/ })).querySelector('.kindmark.practice')).not.toBeNull();
      expect(rowOf(screen.getByRole('button', { name: /^Stretch/ }))).toHaveTextContent(/Practice/);
      const archived = screen.getByRole('button', { name: 'Archived, 2' });
      expect(archived).toHaveAttribute('aria-expanded', 'false');
      await userEvent.click(archived);
      expect(archived).toHaveAttribute('aria-expanded', 'true');
      const goals = screen.getByRole('region', { name: 'Goals' });
      expect(within(goals).getByText('Learn to knit')).toBeVisible();
      expect(within(goals).getByText('Dropped')).toBeVisible();
      const projects = screen.getByRole('region', { name: 'Projects' });
      expect(within(projects).getByText('Bake rye')).toBeVisible();
      expect(within(projects).getByText('Done')).toBeVisible();
      expect(within(projects).getByText('Learn to bake bread')).toBeVisible();
    });

    it.each(['desktop', 'phone'] as const)('on %s, with no goals, it says so with Add goal', async (layout) => {
      await renderScreen('goals', { layout, seed: async () => {} });
      expect(await screen.findByText('No goals yet.')).toBeVisible();
      await userEvent.click(screen.getByRole('button', { name: 'Add goal' }));
      expect(screen.getByRole('textbox', { name: 'Goal name' })).toHaveFocus();
      await userEvent.keyboard('{Escape}');
      expect(screen.queryByRole('textbox', { name: 'Goal name' })).toBeNull();
      await waitFor(() => expect(screen.getByRole('button', { name: 'Add goal' })).toHaveFocus());
    });
  });

  it('Mark done asks first, moves the project to Archived, and Restore brings it back with the tasks it dropped', async () => {
    const t = await renderScreen('goals', { seed: bread });
    await userEvent.click(await screen.findByRole('button', { name: /Learn to bake bread/ }));
    await userEvent.click(screen.getByRole('button', { name: /^Bake a sourdough loaf/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Mark done' }));
    const ask = screen.getByRole('dialog', { name: 'Mark Bake a sourdough loaf done?' });
    await userEvent.click(within(ask).getByRole('button', { name: 'Cancel' }));
    expect((await record(t, 'project', 'p1'))?.state).toBe('active');
    await userEvent.click(screen.getByRole('button', { name: 'Mark done' }));
    await userEvent.click(screen.getByRole('button', { name: 'Yes, mark done' }));
    await userEvent.click(screen.getByRole('button', { name: 'Drop 3 tasks' }));

    expect(await screen.findByText('Marked Bake a sourdough loaf done. Dropped 3 tasks.')).toBeVisible();
    await waitFor(() => expect(screen.queryByRole('button', { name: /^Bake a sourdough loaf/ })).toBeNull());
    expect((await record(t, 'task', 't2'))?.cancelled_at).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Archived, 1' }));
    expect(screen.getByText('Done')).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: 'Restore Bake a sourdough loaf' }));
    expect(await screen.findByRole('button', { name: /^Bake a sourdough loaf/ })).toBeVisible();
    expect((await record(t, 'project', 'p1'))?.state).toBe('active');
    expect((await record(t, 'task', 't2'))?.cancelled_at).toBeNull();
  });

  it.each(['desktop', 'phone'] as const)('on %s, a project past its end asks up front, Drop in red, and Update end date offers shortcuts', async (layout) => {
    const t = await renderScreen('goals', {
      layout,
      params: { project: 'p2' },
      seed: async (w) => {
        await w.create('project', { title: 'Fix the gate', state: 'active', start: '2026-09-01', end: '2026-10-20' }, 'p2');
        await w.create('task', { kind: 'project', project_id: 'p2', title: 'Buy hinges', estimate_min: 60 }, 'x1');
      },
    });
    expect(await screen.findByText('Past end date')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Mark done' })).not.toHaveClass('danger');
    expect(screen.getByRole('button', { name: 'Drop…' })).toHaveClass('danger');
    expect(screen.getByRole('button', { name: 'Update end date' })).not.toHaveClass('danger');
    await userEvent.click(screen.getByRole('button', { name: 'Update end date' }));
    expect(screen.getByRole('button', { name: 'Update end date to Dec 2' })).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: '2 weeks' }));
    await userEvent.click(screen.getByRole('button', { name: 'Update end date to Nov 16' }));
    expect(await screen.findByText('Nov 2: Ends Nov 16.')).toBeVisible();
    expect((await record(t, 'project', 'p2'))?.end).toBe('2026-11-16');
    expect(screen.queryByText('Past end date')).toBeNull();
  });

  describe('practices', () => {
    it('a link to a practice opens its popup, on desktop and on phone', async () => {
      await renderScreen('goals', { seed: bread, params: { show: 'pr1' } });
      expect(within(await screen.findByRole('dialog', { name: 'Stretch' })).getByRole('slider', { name: 'Each session' })).toBeVisible();
      cleanup();
      await renderScreen('goals', { seed: bread, params: { show: 'pr1' }, layout: 'phone' });
      expect(await screen.findByRole('dialog', { name: 'Stretch' })).toHaveClass('taskpop');
    });

    it('a link to a goal opens it', async () => {
      await renderScreen('goals', { seed: bread, params: { show: 'g2' } });
      expect(await screen.findByRole('button', { name: /^Run a 10k/, expanded: true })).toBeVisible();
    });

    it("on desktop: no goal section, its popup in the task popup's frame, link to a goal, session length, pause", async () => {
      const t = await renderScreen('goals', { seed: bread });
      await userEvent.click(await screen.findByRole('button', { name: /Practices with no goal/ }));
      expect(screen.getByText(/0m worked of 1h 45m a week/)).toBeVisible();
      const row = screen.getByRole('button', { name: /^Stretch/ });
      expect(row).toHaveAttribute('aria-haspopup', 'dialog');
      await userEvent.click(row);
      const popup = await screen.findByRole('dialog', { name: 'Stretch' });
      // As from To schedule: no block, so its actions are the practice's own, then its fields and Drop practice.
      expect(within(within(popup).getByRole('region', { name: 'Actions' })).getAllByRole('button').map((b) => b.textContent)).toEqual(['Pause practice']);
      expect(within(popup.querySelector<HTMLElement>('.taskpopbar')!).getAllByRole('button').map((b) => b.textContent)).toEqual(['Drop practice', 'Cancel', 'Save']);
      fireEvent.change(within(popup).getByRole('slider', { name: 'Each session' }), { target: { value: '30' } });
      await userEvent.click(within(popup).getByRole('button', { name: 'Pause practice' }));
      await waitFor(async () => expect((await record(t, 'practice', 'pr1'))?.state).toBe('paused'));
      expect(await screen.findByText('Paused Stretch.')).toBeVisible();
      await userEvent.click(within(popup).getByRole('button', { name: /^Where, / }));
      await userEvent.click(within(popup).getByRole('button', { name: /^Goal, / }));
      await userEvent.click(within(screen.getByRole('dialog', { name: 'Goal' })).getByRole('radio', { name: 'Run a 10k' }));
      expect((await record(t, 'practice', 'pr1'))?.target_min).toBe(15);
      await userEvent.click(within(popup).getByRole('button', { name: 'Save' }));
      await waitFor(async () => expect(await record(t, 'practice', 'pr1')).toMatchObject({ target_min: 30, objective_id: 'g2' }));
      expect(within(rowOf(screen.getByRole('button', { name: /^Run a 10k/ }))).queryByText(/Still a goal/)).toBeNull();
    });

    it('on phone: tapping opens its popup; add one with no goal; Drop practice takes its sessions ahead off, with Undo', async () => {
      const seed = async (w: Writer) => {
        await bread(w);
        await w.create('time_block', { practice_id: 'pr1', start: '2026-11-04T13:00:00Z', end: '2026-11-04T13:15:00Z', tz: 'America/Chicago' }, 'later');
      };
      const t = await renderScreen('goals', { layout: 'phone', seed });
      await userEvent.click(await screen.findByRole('button', { name: /Practices with no goal/ }));
      await userEvent.click(screen.getByRole('button', { name: /^Stretch/ }));
      const sheet = await screen.findByRole('dialog', { name: 'Stretch' });
      await userEvent.click(within(sheet).getByRole('button', { name: 'Rename Stretch' }));
      await userEvent.clear(within(sheet).getByLabelText('Name'));
      await userEvent.type(within(sheet).getByLabelText('Name'), 'Stretch daily');
      fireEvent.change(within(sheet).getByLabelText('Starts at'), { target: { value: '18:30' } });
      expect((await record(t, 'practice', 'pr1'))?.title).toBe('Stretch');
      await userEvent.click(within(sheet).getByRole('button', { name: 'Save' }));
      await waitFor(async () => expect(await record(t, 'practice', 'pr1')).toMatchObject({ title: 'Stretch daily', preferred_times: [1110] }));
      await userEvent.click(screen.getByRole('button', { name: /^Stretch daily/ }));
      const reopened = await screen.findByRole('dialog', { name: 'Stretch daily' });
      await userEvent.click(within(reopened).getByRole('button', { name: 'Drop practice' }));
      expect(await screen.findByText('Dropped Stretch daily.')).toBeVisible();
      expect((await record(t, 'practice', 'pr1'))?.state).toBe('ended');
      expect((await getRecord(t.db, 'time_block', 'later'))?.cancelled).toBe(true);
      await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
      await waitFor(async () => expect((await record(t, 'practice', 'pr1'))?.state).toBe('active'));
      expect((await getRecord(t.db, 'time_block', 'later'))?.cancelled).toBeNull();

      await userEvent.click(screen.getByRole('button', { name: 'Add practice' }));
      const form = screen.getByRole('form', { name: 'Add practice' });
      await userEvent.click(addOf(form));
      expect(alertOf(form)).toHaveTextContent('Give it a name.');
      await userEvent.type(within(form).getByLabelText('Name'), 'Juggling');
      await userEvent.click(addOf(form));
      expect(await screen.findByText('Added Juggling. Placed 6 sessions at their set times.')).toBeVisible();
      const rows = await t.db.all<{ objective_id: string | null; target_min: number }>("SELECT objective_id, target_min FROM practice WHERE title = 'Juggling'");
      expect(rows).toEqual([{ objective_id: null, target_min: 30 }]);
    });
  });

  it("on phone, says when the stretch's planning is set, and leaves the asking to Today", async () => {
    const planned = async (w: Writer) => (await bread(w), w.create('settings', { plan_stretch: { last_planned: '2026-10-01' } }, 'settings'));
    await renderScreen('goals', { layout: 'phone', seed: planned, now: '2026-12-26T18:00:00Z' });
    await screen.findByRole('heading', { level: 1, name: 'Goals' });
    expect(screen.queryByRole('button', { name: /Time to plan|^Planning:/ })).toBeNull();
    cleanup();
    const t = await renderScreen('goals', {
      layout: 'phone',
      now: '2026-12-26T18:00:00Z',
      seed: async (w) => {
        await planned(w);
        await w.create('task', { kind: 'planning', title: 'Plan Jan 1 to Mar 31', plans: ['stretch:2027-01-01'] }, 'planning:stretch:2027-01-01');
        // Sunday Dec 27 at 9am in Chicago.
        await w.create('time_block', { task_id: 'planning:stretch:2027-01-01', start: '2026-12-27T15:00:00Z', end: '2026-12-27T15:45:00Z', tz: 'America/Chicago' });
      },
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Planning: Sun Dec 27, 9am' }));
    expect(t.nav().flow?.area).toBe('plan');
  });

  it('on phone, a project row opens its page', async () => {
    const t = await renderScreen('goals', { layout: 'phone', seed: bread });
    await userEvent.click(await screen.findByRole('button', { name: /Learn to bake bread/ }));
    await userEvent.click(screen.getByRole('button', { name: /^Bake a sourdough loaf/ }));
    expect(t.nav().route.params).toEqual({ project: 'p1' });
  });
});

describe("Goals' changes in the undo history", () => {
  it('undoes a goal put off, renamed, deleted and added from the history, after their toasts have gone', async () => {
    const t = await renderScreen('goals', { seed: quietRun });
    await userEvent.click(await screen.findByRole('button', { name: /Run a 10k/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Yes, not now' }));
    await waitFor(async () => expect((await record(t, 'objective', 'g2'))?.state).toBe('not_now'));
    expect(t.history.next().undo).toBe('Not now');
    expect((await t.history.undo()).kind).toBe('done');
    expect((await record(t, 'objective', 'g2'))?.state).toBe('active');

    await userEvent.click(screen.getByRole('button', { name: /^Learn to bake bread/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Rename Learn to bake bread' }));
    await userEvent.clear(screen.getByRole('textbox', { name: /^Goal name, / }));
    await userEvent.type(screen.getByRole('textbox', { name: /^Goal name, / }), 'Bake good bread{Enter}');
    await waitFor(async () => expect((await record(t, 'objective', 'g1'))?.title).toBe('Bake good bread'));
    expect(t.history.next().undo).toBe('Rename');
    expect((await t.history.undo()).kind).toBe('done');
    expect((await record(t, 'objective', 'g1'))?.title).toBe('Learn to bake bread');

    await userEvent.click(await screen.findByRole('button', { name: 'Rename Learn to bake bread' }));
    await userEvent.click(screen.getByRole('button', { name: 'Delete goal…' }));
    await userEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Yes, delete' }));
    expect(await screen.findByText('Deleted Learn to bake bread.')).toBeVisible();
    expect(t.history.next().undo).toBe('Delete goal');
    expect((await t.history.undo()).kind).toBe('done');
    expect((await record(t, 'objective', 'g1'))?.deleted_at).toBeNull();
    expect((await record(t, 'project', 'p1'))?.deleted_at).toBeNull();

    await userEvent.click(screen.getByRole('button', { name: 'Add goal' }));
    await userEvent.type(screen.getByRole('textbox', { name: 'Goal name' }), 'Read more{Enter}');
    expect(await screen.findByText('Added Read more.')).toBeVisible();
    expect(t.history.next().undo).toBe('Add');
    expect((await t.history.undo()).kind).toBe('done');
    expect((await t.db.all('SELECT id FROM objective WHERE deleted_at IS NULL')).length).toBe(2);
  });

  it('undoes a goal restored from Archived from the history', async () => {
    const t = await renderScreen('goals', {
      seed: async (w) => {
        await bread(w);
        await w.create('objective', { title: 'Learn to knit', state: 'archived' }, 'g3');
      },
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Archived, 1' }));
    await userEvent.click(screen.getByRole('button', { name: 'Restore Learn to knit' }));
    expect(await screen.findByText('Restored Learn to knit.')).toBeVisible();
    expect(t.history.next().undo).toBe('Restore');
    expect((await t.history.undo()).kind).toBe('done');
    expect((await record(t, 'objective', 'g3'))?.state).toBe('archived');
  });
});
