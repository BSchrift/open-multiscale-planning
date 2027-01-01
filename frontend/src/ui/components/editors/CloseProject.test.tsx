import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { getRecord } from '../../../core/records';
import type { Writer } from '../../../core/records';
import type { Layout } from '../../app/registry';
import { renderScreen } from '../../app/testing';

afterEach(cleanup);

// The harness clock is Monday Nov 2, 2026.
async function kitchen(w: Writer, goal: string | null = 'home') {
  await w.create('objective', { title: 'Home', state: 'active' }, 'home');
  await w.create('project', { objective_id: goal, title: 'Kitchen renovation', state: 'active', start: '2026-09-01', end: '2026-12-15' }, 'p1');
  await w.create('milestone', { project_id: 'p1', title: 'Book the fitters', due: '2026-11-20' }, 'm1');
  await w.create('task', { kind: 'project', project_id: 'p1', title: 'Measure the walls', estimate_min: 60 }, 't1');
  await w.create('task', { kind: 'project', project_id: 'p1', title: 'Get three quotes', estimate_min: 90 }, 't2');
  await w.create('task', { kind: 'project', project_id: 'p1', milestone_id: 'm1', title: 'Visit the showroom', estimate_min: 120 }, 't3');
  await w.create('task', { kind: 'project', project_id: 'p1', milestone_id: 'm1', title: 'Ask neighbours for fitter recommendations', estimate_min: 30 }, 't4');
  await w.create('task', { kind: 'project', project_id: 'p1', title: 'Strip the old units', estimate_min: 600, done_at: '2026-10-10T15:00:00Z' }, 'old');
  await w.create('project', { objective_id: 'home', title: 'Build the garden shed', state: 'active', start: '2026-09-01', end: '2027-04-30' }, 'shed');
  await w.create('milestone', { project_id: 'shed', title: 'Lay the base', due: '2027-02-06' }, 'base');
}

const settings = async (seed: (w: Writer) => Promise<void> = kitchen, layout: Layout = 'desktop') => {
  const t = await renderScreen('plan', { seed, layout, params: { project: 'p1' } });
  await userEvent.click(await screen.findByRole('button', { name: 'Edit Kitchen renovation' }));
  return { t, settings: screen.getByRole('dialog', { name: 'Kitchen renovation' }) };
};

/** Opens the close dialog from its popup. */
async function ask(button: 'Mark done' | 'Drop' = 'Mark done', seed?: (w: Writer) => Promise<void>, layout?: Layout) {
  const opened = await settings(seed, layout);
  await userEvent.click(within(opened.settings).getByRole('button', { name: button }));
  const dialog = await screen.findByRole('dialog', { name: button === 'Mark done' ? 'Mark Kitchen renovation done?' : 'Drop Kitchen renovation?' });
  return { ...opened, dialog };
}

const row = (dialog: HTMLElement, task: string) => within(dialog).getByRole('button', { name: new RegExp(`^${task},`) });

/** Opens a row's list of places and picks one. */
async function place(dialog: HTMLElement, task: string, option: string) {
  await userEvent.click(row(dialog, task));
  await userEvent.click(within(screen.getByRole('listbox', { name: 'Places' })).getByRole('option', { name: option }));
}

describe('Mark done or Drop with open tasks', () => {
  it('says beside the total how many of the tasks have no estimate', async () => {
    const { dialog } = await ask('Mark done', async (w) => (await kitchen(w), void (await w.create('task', { kind: 'project', project_id: 'p1', title: 'Choose a tap' }, 'tap'))));
    expect(dialog).toHaveTextContent('5 open tasks, 5h, 1 with no estimate');
  });

  it('opens a dialog in the popup\'s place, every task on Choose, its time and the total under the question', async () => {
    const { dialog, settings: behind } = await ask();
    // The settings dialog steps aside rather than holding this one over itself.
    expect(behind).not.toBeVisible();
    expect(within(dialog).getByRole('heading', { name: 'Mark Kitchen renovation done?' })).toHaveFocus();
    expect(dialog).toHaveTextContent('4 open tasks, 5h');
    const list = within(dialog).getByRole('list', { name: 'Open tasks' });
    expect(within(list).getAllByRole('listitem')).toHaveLength(4);
    // Named by what it shows, the task first, its time in words, and it opens a choice.
    const walls = within(dialog).getByRole('button', { name: 'Measure the walls, 1 hour, Choose' });
    expect(walls).toHaveAttribute('aria-haspopup', 'dialog');
    expect(within(dialog).getByRole('button', { name: 'Get three quotes, 1 hour 30 minutes, Choose' })).toBeVisible();
    expect(within(dialog).getByRole('button', { name: 'All 4 tasks, Choose' })).toBeVisible();
    // Yes, mark done is the one filled button.
    expect(within(dialog).getByRole('button', { name: 'Yes, mark done' })).toHaveClass('pri');
    expect(within(dialog).getByRole('button', { name: 'Yes, mark done' })).not.toHaveClass('danger');
  });

  it("lists Mark done, then the goal's backlog, One offs, the Inbox and other projects with their milestones, then Delete, with nothing lit", async () => {
    const { dialog } = await ask();
    await userEvent.click(row(dialog, 'Measure the walls'));
    const picker = screen.getByRole('dialog', { name: 'Measure the walls' });
    const search = within(picker).getByRole('combobox', { name: 'Search places' });
    expect(search).toHaveFocus();
    // Tab stays in the list rather than going back to the dialog under it.
    await userEvent.tab();
    expect(search).toHaveFocus();
    const listbox = within(picker).getByRole('listbox', { name: 'Places' });
    expect(search).toHaveAttribute('aria-controls', listbox.id);
    expect(within(listbox).getAllByRole('option').map((o) => o.getAttribute('aria-label'))).toEqual([
      'Mark done',
      'Home, No project',
      'One offs',
      'Inbox',
      'Build the garden shed, Next stretch',
      'Lay the base, in Build the garden shed',
      'Delete',
    ]);
    // The project being closed isn't a place for its own tasks.
    expect(within(listbox).queryByRole('option', { name: 'Kitchen renovation' })).toBeNull();
    // Nothing is lit or selected as it opens, since the task has no place yet.
    expect(search).not.toHaveAttribute('aria-activedescendant');
    expect(within(listbox).queryAllByRole('option', { selected: true })).toEqual([]);
    expect(within(listbox).getByRole('option', { name: 'Delete' })).toHaveClass('del');
    // Mark done has its buttons' check mark, and neither it nor Delete scrolls with the places.
    const [mark, del, home] = ['Mark done', 'Delete', 'Home, No project'].map((name) => within(listbox).getByRole('option', { name }));
    expect(mark!.querySelector('[data-icon="done"]')).not.toBeNull();
    expect([mark, del, home].map((o) => !!o!.closest('.pkscroll'))).toEqual([false, false, true]);
    // The arrows light a row, Mark done first, which Enter takes.
    await userEvent.keyboard('{ArrowDown}');
    expect(search).toHaveAttribute('aria-activedescendant', mark!.id);
    await userEvent.keyboard('{ArrowDown}{ArrowDown}');
    expect(search).toHaveAttribute('aria-activedescendant', within(listbox).getByRole('option', { name: 'One offs' }).id);
    await userEvent.keyboard('{Enter}');
    expect(screen.queryByRole('dialog', { name: 'Measure the walls' })).toBeNull();
    // Focus goes back to the row, which says its place.
    expect(within(dialog).getByRole('button', { name: 'Measure the walls, 1 hour, One offs' })).toHaveFocus();
    // Opened again, only the place it has is selected and ticked, and still nothing is lit.
    await userEvent.click(row(dialog, 'Measure the walls'));
    const again = screen.getByRole('listbox', { name: 'Places' });
    expect(within(again).getAllByRole('option', { selected: true }).map((o) => o.getAttribute('aria-label'))).toEqual(['One offs']);
    expect(within(again).getByRole('option', { name: 'One offs' }).querySelector('[data-icon="done"]')).not.toBeNull();
    expect(screen.getByRole('combobox', { name: 'Search places' })).not.toHaveAttribute('aria-activedescendant');
    // Typing narrows it and lights the first match; a milestone then says its project.
    await userEvent.keyboard('base');
    expect(within(again).getAllByRole('option').map((o) => o.getAttribute('aria-label'))).toEqual(['Build the garden shed, Lay the base, Next stretch']);
    expect(screen.getByRole('combobox', { name: 'Search places' })).toHaveAttribute('aria-activedescendant', within(again).getByRole('option').id);
    // Each word typed finds a word from its start, as every search does, and is bold there.
    const places = () => within(screen.getByRole('listbox', { name: 'Places' })).queryAllByRole('option');
    await userEvent.clear(screen.getByRole('combobox', { name: 'Search places' }));
    await userEvent.keyboard('ase');
    expect(places()).toEqual([]);
    await userEvent.clear(screen.getByRole('combobox', { name: 'Search places' }));
    await userEvent.keyboard('garden la');
    expect(places().map((o) => o.getAttribute('aria-label'))).toEqual(['Build the garden shed, Lay the base, Next stretch']);
    expect([...places()[0]!.querySelectorAll('b')].map((b) => b.textContent)).toEqual(['garden', 'La']);
    // Mark done is found by its name as the places are.
    await userEvent.clear(screen.getByRole('combobox', { name: 'Search places' }));
    await userEvent.keyboard('mark{Enter}');
    expect(row(dialog, 'Measure the walls')).toHaveAccessibleName('Measure the walls, 1 hour, Mark done');
  });

  it('typing a project’s name lists it with its mark and when it is, its milestones in line under it; one found alone is named in full', async () => {
    const { dialog } = await ask();
    await userEvent.click(row(dialog, 'Measure the walls'));
    await userEvent.keyboard('garden');
    const [project, milestone, ...more] = within(screen.getByRole('listbox', { name: 'Places' })).getAllByRole('option');
    expect(more).toEqual([]);
    expect(project).toHaveAccessibleName('Build the garden shed, Next stretch');
    expect(project!.querySelector('.projmark')).not.toBeNull();
    expect(project!.querySelector('.pkname > .pkend')).toHaveTextContent('Next stretch');
    // The project says when: its milestone doesn't again.
    expect(milestone).toHaveAccessibleName('Lay the base, in Build the garden shed');
    expect(milestone).toHaveTextContent(/^Lay the base$/);
    expect(milestone).toHaveClass('ind');
    await userEvent.clear(screen.getByRole('combobox', { name: 'Search places' }));
    await userEvent.keyboard('base');
    const alone = within(screen.getByRole('listbox', { name: 'Places' })).getByRole('option');
    expect(alone).toHaveTextContent('Build the garden shed, Lay the base Next stretch');
    expect(alone).toHaveClass('ind');
  });

  it('with no goal, offers no backlog', async () => {
    const { dialog } = await ask('Mark done', (w) => kitchen(w, null));
    await userEvent.click(row(dialog, 'Measure the walls'));
    const options = within(screen.getByRole('listbox', { name: 'Places' })).getAllByRole('option');
    expect(options[1]).toHaveAccessibleName('One offs');
  });

  it('Esc with a list open closes just the list; Esc again closes the dialog with nothing changed, focus on Mark done', async () => {
    const { t, dialog, settings: behind } = await ask();
    await userEvent.click(row(dialog, 'Measure the walls'));
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('listbox', { name: 'Places' })).toBeNull();
    expect(dialog).toBeInTheDocument();
    expect(row(dialog, 'Measure the walls')).toHaveFocus();
    await userEvent.keyboard('{Escape}');
    expect(dialog).not.toBeInTheDocument();
    expect(behind).toBeVisible();
    expect(within(behind).getByRole('button', { name: 'Mark done' })).toHaveFocus();
    expect((await getRecord(t.db, 'project', 'p1'))?.state).toBe('active');
  });

  it('goes ×, All 4 tasks, each row, Cancel, then Yes with Tab', async () => {
    const { dialog } = await ask();
    const order = ['Close', 'All 4 tasks, Choose', /^Measure the walls/, /^Get three quotes/, /^Visit the showroom/, /^Ask neighbours/, 'Cancel', 'Yes, mark done'];
    for (const name of order) {
      await userEvent.tab();
      expect(within(dialog).getByRole('button', { name })).toHaveFocus();
    }
  });

  it('All 4 tasks sets every row, announced, and reads Mixed once a row differs', async () => {
    const { dialog } = await ask();
    await userEvent.click(within(dialog).getByRole('button', { name: 'All 4 tasks, Choose' }));
    expect(screen.getByRole('dialog', { name: 'All 4 tasks' })).toBeVisible();
    await userEvent.click(screen.getByRole('option', { name: 'Home, No project' }));
    for (const task of ['Measure the walls', 'Get three quotes', 'Visit the showroom', 'Ask neighbours for fitter recommendations'])
      expect(row(dialog, task)).toHaveAccessibleName(expect.stringMatching(/, Home, No project$/));
    expect(within(dialog).getByRole('button', { name: 'All 4 tasks, Home, No project' })).toHaveFocus();
    expect(dialog.querySelector('[aria-live="polite"]')).toHaveTextContent('4 tasks: Home, No project.');
    await place(dialog, 'Visit the showroom', 'Delete');
    expect(within(dialog).getByRole('button', { name: 'All 4 tasks, Mixed' })).toBeVisible();
    // Delete reads red, and Yes stays blue.
    expect(row(dialog, 'Visit the showroom').querySelector('.clval')).toHaveClass('del');
    expect(within(dialog).getByRole('button', { name: 'Yes, mark done' })).toHaveClass('pri');
    expect(within(dialog).getByRole('button', { name: 'Yes, mark done' })).not.toHaveClass('danger');
  });

  it('closes with every task where it was sent, says what happened, and one Undo puts it all back', async () => {
    const { t, dialog } = await ask();
    await place(dialog, 'Measure the walls', 'Mark done');
    await place(dialog, 'Get three quotes', 'Home, No project');
    await place(dialog, 'Visit the showroom', 'Lay the base, in Build the garden shed');
    await place(dialog, 'Ask neighbours for fitter recommendations', 'Delete');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Yes, mark done' }));
    expect(await screen.findByText('Marked Kitchen renovation done. Moved 2 tasks, marked 1 done, deleted 1.')).toBeVisible();
    expect(screen.queryByRole('dialog', { name: 'Mark Kitchen renovation done?' })).toBeNull();
    // The popup is back, so focus goes there rather than to the toast.
    await waitFor(() => expect(screen.getByRole('region', { name: 'Actions' })).toHaveFocus());
    expect((await getRecord(t.db, 'project', 'p1'))?.state).toBe('finished');
    expect((await getRecord(t.db, 'task', 't1'))?.done_at).toBeTruthy();
    expect(await getRecord(t.db, 'task', 't2')).toMatchObject({ project_id: 'backlog:home' });
    expect(await getRecord(t.db, 'task', 't3')).toMatchObject({ project_id: 'shed', milestone_id: 'base' });
    expect((await getRecord(t.db, 'task', 't4'))?.deleted_at).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(async () => expect((await getRecord(t.db, 'project', 'p1'))?.state).toBe('active'));
    expect(await getRecord(t.db, 'task', 't1')).toMatchObject({ done_at: null });
    expect(await getRecord(t.db, 'task', 't2')).toMatchObject({ project_id: 'p1' });
    expect(await getRecord(t.db, 'task', 't3')).toMatchObject({ project_id: 'p1', milestone_id: 'm1' });
    expect(await getRecord(t.db, 'task', 't4')).toMatchObject({ deleted_at: null });
  });

  it('says where they all went when every task moved to one place', async () => {
    const { dialog } = await ask('Drop');
    await userEvent.click(within(dialog).getByRole('button', { name: 'All 4 tasks, Choose' }));
    await userEvent.click(screen.getByRole('option', { name: 'One offs' }));
    // Yes, drop is red, as Drop is everywhere.
    expect(within(dialog).getByRole('button', { name: 'Yes, drop' })).toHaveClass('pri', 'danger');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Yes, drop' }));
    expect(await screen.findByText('Dropped Kitchen renovation. Moved 4 tasks to One offs.')).toBeVisible();
  });

  describe('Yes with tasks still on Choose', () => {
    it('asks where those go in the same dialog, waits for a place, and Back keeps every choice', async () => {
      const { t, dialog } = await ask();
      await place(dialog, 'Measure the walls', 'Mark done');
      await place(dialog, 'Visit the showroom', 'Inbox');
      await userEvent.click(within(dialog).getByRole('button', { name: 'Yes, mark done' }));
      // The same dialog, its content swapped: never a dialog over a dialog.
      expect(screen.getAllByRole('dialog')).toEqual([dialog]);
      const heading = within(dialog).getByRole('heading', { name: 'Where do these 2 tasks go?' });
      expect(heading).toHaveFocus();
      expect((await getRecord(t.db, 'project', 'p1'))?.state).toBe('active');
      const list = within(dialog).getByRole('list', { name: 'Tasks with no place' });
      expect(within(list).getAllByRole('listitem').map((li) => li.textContent)).toEqual(['Get three quotes1h 30m1 hour 30 minutes', 'Ask neighbours for fitter recommendations30m30 minutes']);
      const yes = within(dialog).getByRole('button', { name: 'Yes, mark done' });
      expect(yes).toHaveAttribute('aria-disabled', 'true');
      expect(within(dialog).getByRole('button', { name: 'Drop 2 tasks' })).toHaveClass('danger');
      expect(within(dialog).getByRole('button', { name: 'Drop 2 tasks' })).not.toHaveClass('pri');
      // Pressed early, Yes goes to the choice still to make.
      await userEvent.click(yes);
      expect(screen.getByRole('dialog', { name: 'Both tasks' })).toBeVisible();
      await userEvent.keyboard('{Escape}');
      expect(within(dialog).getByRole('button', { name: 'Both tasks, Choose' })).toHaveFocus();
      await userEvent.click(within(dialog).getByRole('button', { name: 'Back' }));
      expect(within(dialog).getByRole('heading', { name: 'Mark Kitchen renovation done?' })).toBeVisible();
      expect(row(dialog, 'Get three quotes')).toHaveFocus();
      expect(row(dialog, 'Measure the walls')).toHaveAccessibleName('Measure the walls, 1 hour, Mark done');
      expect(row(dialog, 'Visit the showroom')).toHaveAccessibleName('Visit the showroom, 2 hours, Inbox');
    });

    it('Esc there is Back', async () => {
      const { dialog } = await ask();
      await userEvent.click(within(dialog).getByRole('button', { name: 'Yes, mark done' }));
      expect(within(dialog).getByRole('heading', { name: 'Where do these 4 tasks go?' })).toBeVisible();
      expect(within(dialog).getByRole('button', { name: 'All 4 tasks, Choose' })).toBeVisible();
      await userEvent.keyboard('{Escape}');
      expect(within(dialog).getByRole('heading', { name: 'Mark Kitchen renovation done?' })).toBeVisible();
    });

    it('Both tasks then Yes closes the project with them there', async () => {
      const { t, dialog } = await ask();
      await place(dialog, 'Measure the walls', 'Mark done');
      await place(dialog, 'Visit the showroom', 'Inbox');
      await userEvent.click(within(dialog).getByRole('button', { name: 'Yes, mark done' }));
      await userEvent.click(within(dialog).getByRole('button', { name: 'Both tasks, Choose' }));
      await userEvent.click(screen.getByRole('option', { name: 'Home, No project' }));
      await userEvent.click(within(dialog).getByRole('button', { name: 'Yes, mark done' }));
      expect(await screen.findByText('Marked Kitchen renovation done. Moved 3 tasks, marked 1 done.')).toBeVisible();
      expect(await getRecord(t.db, 'task', 't4')).toMatchObject({ project_id: 'backlog:home', moved_from: 'm1' });
    });

    it('Drop 2 tasks drops just those, as before, and applies every other choice', async () => {
      const { t, dialog } = await ask();
      await place(dialog, 'Measure the walls', 'Mark done');
      await place(dialog, 'Visit the showroom', 'Inbox');
      await userEvent.click(within(dialog).getByRole('button', { name: 'Yes, mark done' }));
      await userEvent.click(within(dialog).getByRole('button', { name: 'Drop 2 tasks' }));
      expect(await screen.findByText('Marked Kitchen renovation done. Moved 1 task, marked 1 done, dropped 2.')).toBeVisible();
      expect(await getRecord(t.db, 'task', 't2')).toMatchObject({ project_id: 'p1', cancelled_by: 'p1' });
      expect(await getRecord(t.db, 'task', 't3')).toMatchObject({ kind: 'inbox', project_id: null });
    });

    it('for one task, asks with its own row, and Yes waits for it', async () => {
      const { t, dialog } = await ask();
      await place(dialog, 'Measure the walls', 'Mark done');
      await place(dialog, 'Get three quotes', 'Mark done');
      await place(dialog, 'Visit the showroom', 'One offs');
      await userEvent.click(within(dialog).getByRole('button', { name: 'Yes, mark done' }));
      expect(within(dialog).getByRole('heading', { name: 'Where does this task go?' })).toHaveFocus();
      expect(within(dialog).queryByRole('button', { name: /^All|^Both/ })).toBeNull();
      expect(within(dialog).getByRole('button', { name: 'Drop task' })).toBeVisible();
      await userEvent.click(within(dialog).getByRole('button', { name: 'Yes, mark done' }));
      expect(screen.getByRole('dialog', { name: 'Ask neighbours for fitter recommendations' })).toBeVisible();
      await userEvent.click(screen.getByRole('option', { name: 'Inbox' }));
      expect(within(dialog).getByRole('button', { name: 'Yes, mark done' })).not.toHaveAttribute('aria-disabled');
      await userEvent.click(within(dialog).getByRole('button', { name: 'Yes, mark done' }));
      expect(await screen.findByText('Marked Kitchen renovation done. Moved 2 tasks, marked 2 done.')).toBeVisible();
      expect(await getRecord(t.db, 'task', 't4')).toMatchObject({ kind: 'inbox' });
    });
  });

  it('with every task placed, Yes closes at once', async () => {
    const { t, dialog } = await ask();
    await userEvent.click(within(dialog).getByRole('button', { name: 'All 4 tasks, Choose' }));
    await userEvent.click(screen.getByRole('option', { name: 'Mark done' }));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Yes, mark done' }));
    expect(await screen.findByText('Marked Kitchen renovation done. Marked 4 tasks done.')).toBeVisible();
    expect((await getRecord(t.db, 'project', 'p1'))?.state).toBe('finished');
  });

  it('past six tasks, the rows scroll between All 7 tasks and the buttons', async () => {
    const { dialog } = await ask('Mark done', async (w) => {
      await kitchen(w);
      for (const n of [5, 6, 7]) await w.create('task', { kind: 'project', project_id: 'p1', title: `Task ${n}`, estimate_min: 15 }, `t${n}`);
    });
    expect(dialog).toHaveClass('clscroll');
    expect(within(dialog).getByRole('button', { name: 'All 7 tasks, Choose' })).toBeVisible();
  });

  it('on phone, is a sheet whose rows open the list in a sheet of their own, named for the task', async () => {
    const { dialog } = await ask('Mark done', kitchen, 'phone');
    // Cancel first, as in every question.
    expect(within(dialog).getAllByRole('button', { name: /^(Yes, mark done|Cancel)$/ }).map((b) => b.textContent)).toEqual(['Cancel', 'Yes, mark done']);
    await userEvent.click(row(dialog, 'Measure the walls'));
    const sheet = screen.getByRole('dialog', { name: 'Measure the walls' });
    expect(within(sheet).getByRole('heading', { name: 'Measure the walls' })).toBeVisible();
    await userEvent.click(within(sheet).getByRole('option', { name: 'Delete' }));
    expect(screen.queryByRole('dialog', { name: 'Measure the walls' })).toBeNull();
    expect(row(dialog, 'Measure the walls')).toHaveAccessibleName('Measure the walls, 1 hour, Delete');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Yes, mark done' }));
    expect(within(dialog).getAllByRole('button', { name: /^(Yes, mark done|Drop 3 tasks|Back)$/ }).map((b) => b.textContent)).toEqual(['Back', 'Drop 3 tasks', 'Yes, mark done']);
  });
});

describe('Mark done or Drop with no open tasks', () => {
  const none = async (w: Writer) => {
    await kitchen(w);
    for (const id of ['t1', 't2', 't3', 't4']) await w.set('task', id, { done_at: '2026-10-30T15:00:00Z' });
  };

  it('Mark done does it at once, with Undo, as a task does', async () => {
    const { t, settings: dialog } = await settings(none);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Mark done' }));
    expect(await screen.findByText('Marked Kitchen renovation done.')).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Yes, mark done' })).toBeNull();
    expect((await getRecord(t.db, 'project', 'p1'))?.state).toBe('finished');
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(async () => expect((await getRecord(t.db, 'project', 'p1'))?.state).toBe('active'));
  });

  it('Drop asks the short question in place', async () => {
    const { t, settings: dialog } = await settings(none);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Drop' }));
    const question = within(dialog).getByRole('alert');
    expect(question).toHaveTextContent('Drop Kitchen renovation?');
    expect(screen.queryByRole('dialog', { name: 'Drop Kitchen renovation?' })).toBeNull();
    expect(within(question).getByRole('button', { name: 'Cancel' })).toHaveFocus();
    expect(within(question).getAllByRole('button').map((b) => b.textContent)).toEqual(['Cancel', 'Yes, drop']);
    await userEvent.click(within(question).getByRole('button', { name: 'Yes, drop' }));
    expect(await screen.findByText('Dropped Kitchen renovation.')).toBeVisible();
    expect((await getRecord(t.db, 'project', 'p1'))?.state).toBe('dropped');
  });

  it('draws Mark done as a plain button and only Drop as destructive', async () => {
    const { settings: dialog } = await settings(none);
    expect(within(dialog).getByRole('button', { name: 'Mark done' })).not.toHaveClass('danger');
    expect(within(dialog).getByRole('button', { name: 'Drop' })).toHaveClass('danger');
  });
});
