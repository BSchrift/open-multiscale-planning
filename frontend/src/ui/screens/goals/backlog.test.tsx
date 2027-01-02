import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { addToBacklog } from '../../../core/backlog';
import { fixedClock } from '../../../core/clock';
import { getRecord, listRecords, setWeekPick } from '../../../core/records';
import type { Writer } from '../../../core/records';
import { runsAgain } from '../../../platform/testing';
import { renderScreen, sayDelete } from '../../app/testing';

afterEach(() => {
  cleanup();
  localStorage.clear();
});

// The harness clock is Monday Nov 2, 2026, in Chicago.
async function bread(w: Writer) {
  await w.create('objective', { title: 'Learn to bake bread', state: 'active' }, 'g1');
  await w.create('objective', { title: 'Run a 10k', state: 'active' }, 'g2');
  await w.create('project', { objective_id: 'g1', title: 'Rye bread', state: 'active', start: '2026-10-01', end: '2026-12-15' }, 'p1');
  await w.create('task', { kind: 'project', project_id: 'p1', title: 'Feed the starter', estimate_min: 30 }, 't1');
  // Filed in April and May, and not touched since.
  await addToBacklog(w, 'g1', { title: 'Ask Sam for his focaccia recipe', estimate_min: 20 }, fixedClock('2026-04-02T12:00:00Z'));
  await addToBacklog(w, 'g1', { title: 'Watch a shaping video', estimate_min: 60 }, fixedClock('2026-05-02T12:00:00Z'));
  await backdate(w, (await w.sql.all<{ id: string }>("SELECT id FROM task WHERE project_id = 'backlog:g1'")).map((r) => r.id), '2026-04-02T12:00:00Z');
}

/** Writes records' field clocks as of a past time, as if nothing had touched them since. */
async function backdate(w: Writer, ids: readonly string[], at: string) {
  const clock = `${Date.parse(at)}-000000-other`;
  for (const id of ids) {
    const row = await w.sql.get<{ clocks: string }>('SELECT clocks FROM records WHERE id = :id', { id });
    const clocks = Object.fromEntries(Object.keys(JSON.parse(row!.clocks) as object).map((field) => [field, clock]));
    await w.sql.run('UPDATE records SET clocks = :clocks WHERE id = :id', { clocks: JSON.stringify(clocks), id });
  }
}

const backlogTasks = async (t: { db: Parameters<typeof listRecords>[0] }) =>
  (await listRecords(t.db, 'task')).filter((x) => x.project_id === 'backlog:g1' && !x.deleted_at);

describe('A goal backlog in its goal, desktop', () => {
  const open = async (seed = bread) => {
    const t = await renderScreen('plan', { seed, params: { show: 'g1' } });
    await screen.findByRole('heading', { level: 1, name: 'Learn to bake bread' });
    return t;
  };

  it("opens in place in arrival order, with its count at the list's own head", async () => {
    await open();
    const row = screen.getByRole('button', { name: 'No project, 2 tasks, 1h 20m' });
    expect(row).toHaveAttribute('aria-expanded', 'false');
    await userEvent.click(row);
    expect(row).toHaveAttribute('aria-expanded', 'true');
    expect(row).toHaveFocus();
    const list = screen.getByRole('group', { name: 'Tasks in Learn to bake bread, No project' });
    const ticks = within(list).getAllByRole('checkbox').map((c) => c.getAttribute('aria-label'));
    expect(ticks).toEqual(['Ask Sam for his focaccia recipe done', 'Watch a shaping video done']);
    // Open, the list's own head has the count, beside Select.
    expect(within(row).queryByText('2 tasks, 1h 20m')).toBeNull();
    const head = screen.getByRole('button', { name: 'Select tasks in Learn to bake bread, No project' }).parentElement!;
    expect(within(head).getByText('2 tasks, 1h 20m')).toBeVisible();
    // Untouched for over six months gets quiet words, and no buttons.
    expect(within(list).getByText('Untouched since Apr 2, 20m')).toBeVisible();
    expect(within(list).getByText('Untouched since Apr 2, 1h')).toBeVisible();
    expect(screen.getAllByRole('button', { name: /^Add task/ }).map((b) => b.getAttribute('aria-label'))).toEqual(['Add task to Learn to bake bread, No project']);
  });

  it('says No tasks in a goal with none', async () => {
    await renderScreen('plan', { seed: bread, params: { show: 'g2' } });
    await screen.findByRole('heading', { level: 1, name: 'Run a 10k' });
    expect(screen.getByRole('button', { name: 'No project, No tasks' })).toBeVisible();
  });

  it('adds a task with no milestone, closing on Add, with Undo, and focus back on Add task', async () => {
    const t = await open();
    await userEvent.click(screen.getByRole('button', { name: 'No project, 2 tasks, 1h 20m' }));
    const add = screen.getByRole('button', { name: 'Add task to Learn to bake bread, No project' });
    await userEvent.click(add);
    const editor = await screen.findByRole('dialog', { name: 'Add task to Learn to bake bread, No project' });
    expect(within(editor).queryByRole('combobox', { name: 'Milestone' })).toBeNull();
    expect(within(editor).getByText('Goes in Learn to bake bread, No project.')).toBeVisible();
    // One text, which VoiceOver reads whole: WebKit on iOS gives each text node an element.
    expect(within(editor).getByText('Goes in Learn to bake bread, No project.').childNodes).toHaveLength(1);
    await userEvent.type(within(editor).getByRole('combobox', { name: 'Title' }), 'Order rye flour{Enter}');
    expect(await screen.findByText('Added Order rye flour to Learn to bake bread, No project.')).toBeVisible();
    await waitFor(() => expect(screen.queryByRole('dialog', { name: /Add task/ })).toBeNull());
    await waitFor(() => expect(add).toHaveFocus());
    const added = (await backlogTasks(t)).find((x) => x.title === 'Order rye flour');
    expect(added).toMatchObject({ kind: 'project', milestone_id: null });
    // Last, as it just arrived.
    expect(screen.getAllByRole('checkbox').at(-1)).toHaveAccessibleName('Order rye flour done');
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(async () => expect((await getRecord(t.db, 'task', added!.id))?.deleted_at).toBeTruthy());
  });

  it('keeps Add task open when left with a title typed, and says so', async () => {
    await open();
    await userEvent.click(screen.getByRole('button', { name: 'No project, 2 tasks, 1h 20m' }));
    await userEvent.click(screen.getByRole('button', { name: 'Add task to Learn to bake bread, No project' }));
    const editor = await screen.findByRole('dialog', { name: 'Add task to Learn to bake bread, No project' });
    await userEvent.type(within(editor).getByRole('combobox', { name: 'Title' }), 'Order rye flour');
    await userEvent.keyboard('{Escape}');
    expect(await within(editor).findByText("This task isn't added yet. Add it, or Cancel to drop it.")).toBeVisible();
    expect(within(editor).getByRole('button', { name: 'Add' })).toHaveFocus();
    await userEvent.click(within(editor).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: /Add task/ })).toBeNull());
  });

  it('ticks a task done with Undo, focus moving to the next tick', async () => {
    const t = await open();
    await userEvent.click(screen.getByRole('button', { name: 'No project, 2 tasks, 1h 20m' }));
    await userEvent.click(screen.getByRole('checkbox', { name: 'Ask Sam for his focaccia recipe done' }));
    expect(await screen.findByText('Marked Ask Sam for his focaccia recipe done.')).toBeVisible();
    await waitFor(() => expect(screen.getByRole('checkbox', { name: 'Watch a shaping video done' })).toHaveFocus());
    expect((await backlogTasks(t)).find((x) => x.title.startsWith('Ask Sam'))?.done_at).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(async () => expect((await backlogTasks(t)).find((x) => x.title.startsWith('Ask Sam'))?.done_at).toBeNull());
  });

  it('unticking gives back what the tick took off the week, when the database runs the save again', async () => {
    localStorage.setItem('multiscale.showCompleted', 'true');
    const t = await open(async (w) => {
      await bread(w);
      const [ask] = await w.sql.all<{ id: string }>("SELECT id FROM task WHERE title LIKE 'Ask Sam%'");
      await setWeekPick(w, '2026-11-02', ask!.id, 20);
    });
    const picks = async () => (await listRecords(t.db, 'week_pick')).length;
    await userEvent.click(screen.getByRole('button', { name: /^No project, 2 tasks/ }));
    const tick = screen.getByRole('checkbox', { name: 'Ask Sam for his focaccia recipe done' });
    await userEvent.click(tick);
    await waitFor(async () => expect(await picks()).toBe(0));
    await waitFor(() => expect(tick).toBeChecked());
    runsAgain(t.db);
    await userEvent.click(tick);
    await waitFor(() => expect(tick).not.toBeChecked());
    expect(await picks()).toBe(1);
  });

  it('undoes a task added, ticked or moved from the history, after their toasts have gone, focus landing back on the tick', async () => {
    const t = await open();
    await userEvent.click(screen.getByRole('button', { name: 'No project, 2 tasks, 1h 20m' }));
    await userEvent.click(screen.getByRole('button', { name: 'Add task to Learn to bake bread, No project' }));
    const editor = await screen.findByRole('dialog', { name: 'Add task to Learn to bake bread, No project' });
    await userEvent.type(within(editor).getByRole('combobox', { name: 'Title' }), 'Order rye flour{Enter}');
    expect(await screen.findByText('Added Order rye flour to Learn to bake bread, No project.')).toBeVisible();
    const added = (await backlogTasks(t)).find((x) => x.title === 'Order rye flour');
    expect(t.history.next().undo).toBe('Add');
    expect((await t.history.undo()).kind).toBe('done');
    expect((await getRecord(t.db, 'task', added!.id))?.deleted_at).toBeTruthy();

    await userEvent.click(screen.getByRole('checkbox', { name: 'Ask Sam for his focaccia recipe done' }));
    expect(await screen.findByText('Marked Ask Sam for his focaccia recipe done.')).toBeVisible();
    expect(t.history.next().undo).toBe('Mark done');
    // As when the toast's Undo goes with it: focus has fallen to the page.
    (document.activeElement as HTMLElement).blur();
    expect((await t.history.undo()).kind).toBe('done');
    expect((await backlogTasks(t)).find((x) => x.title.startsWith('Ask Sam'))?.done_at).toBeNull();
    await waitFor(() => expect(screen.getByRole('checkbox', { name: 'Ask Sam for his focaccia recipe done' })).toHaveFocus());

    const handle = screen.getByRole('button', { name: 'Reorder Watch a shaping video, 2 of 2' });
    handle.focus();
    fireEvent.keyDown(handle, { key: 'ArrowUp' });
    expect(await screen.findByText('Moved Watch a shaping video to 1 of 2.')).toBeVisible();
    expect(t.history.next().undo).toBe('Move');
    expect((await t.history.undo()).kind).toBe('done');
    await waitFor(() => expect(screen.getAllByRole('checkbox')[0]).toHaveAccessibleName('Ask Sam for his focaccia recipe done'));
  });

  it('moves a task with the arrow keys on its handle, saying where it went, with Undo and focus kept', async () => {
    const t = await open();
    await userEvent.click(screen.getByRole('button', { name: 'No project, 2 tasks, 1h 20m' }));
    // One text, which VoiceOver reads whole: WebKit on iOS gives each text node an element.
    for (const since of screen.getAllByText(/^Untouched since Apr 2, /)) expect(since.childNodes).toHaveLength(1);
    const handle = screen.getByRole('button', { name: 'Reorder Watch a shaping video, 2 of 2' });
    handle.focus();
    fireEvent.keyDown(handle, { key: 'ArrowUp' });
    expect(await screen.findByText('Moved Watch a shaping video to 1 of 2.')).toBeVisible();
    await waitFor(() => expect(screen.getAllByRole('checkbox')[0]).toHaveAccessibleName('Watch a shaping video done'));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Reorder Watch a shaping video, 1 of 2' })).toHaveFocus());
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(screen.getAllByRole('checkbox')[0]).toHaveAccessibleName('Ask Sam for his focaccia recipe done'));
    expect((await backlogTasks(t)).length).toBe(2);
  });

  it('a row goes from its circle to its name, which opens it, to its handle, where a press offers Move up and Move down', async () => {
    const t = await open();
    await userEvent.click(screen.getByRole('button', { name: 'No project, 2 tasks, 1h 20m' }));
    const name = screen.getByRole('button', { name: 'Watch a shaping video' });
    screen.getByRole('checkbox', { name: 'Watch a shaping video done' }).focus();
    await userEvent.tab();
    expect(name).toHaveFocus();
    await userEvent.tab();
    const handle = screen.getByRole('button', { name: 'Reorder Watch a shaping video, 2 of 2' });
    expect(handle).toHaveFocus();
    expect(handle).toHaveAttribute('aria-haspopup', 'menu');

    // The last of them only goes up. Esc closes the menu, with focus back on the handle.
    await userEvent.keyboard('{Enter}');
    const menu = await screen.findByRole('menu', { name: 'Watch a shaping video' });
    expect(within(menu).getAllByRole('menuitem').map((i) => i.textContent)).toEqual(['Move up']);
    await userEvent.keyboard('{Escape}');
    expect(handle).toHaveFocus();
    await userEvent.click(handle);
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Move up' }));
    expect(await screen.findByText('Moved Watch a shaping video to 1 of 2.')).toBeVisible();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Reorder Watch a shaping video, 1 of 2' })).toHaveFocus());
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(screen.getAllByRole('checkbox')[0]).toHaveAccessibleName('Ask Sam for his focaccia recipe done'));

    // A right-click on the row has the same moves, then Later.
    fireEvent.contextMenu(screen.getByRole('button', { name: 'Ask Sam for his focaccia recipe' }), { clientX: 200, clientY: 300 });
    const own = await screen.findByRole('menu', { name: 'Ask Sam for his focaccia recipe' });
    expect(within(own).getAllByRole('menuitem').map((i) => i.textContent)).toEqual(['Move down', 'Later']);
    await userEvent.keyboard('{Escape}');

    await userEvent.click(screen.getByRole('button', { name: 'Watch a shaping video' }));
    expect(await screen.findByRole('dialog', { name: 'Watch a shaping video' })).toBeVisible();
    expect(await backlogTasks(t)).toHaveLength(2);
  });

  it('lifts a row by its handle as soon as the pointer moves, and a press that stays put lifts nothing', async () => {
    await open();
    await userEvent.click(screen.getByRole('button', { name: 'No project, 2 tasks, 1h 20m' }));
    const handle = screen.getByRole('button', { name: 'Reorder Watch a shaping video, 2 of 2' });
    fireEvent.pointerDown(handle, { clientX: 500, clientY: 300, button: 0 });
    expect(document.querySelector('.taskghost')).toBeNull();
    document.elementFromPoint = () => screen.getByRole('button', { name: 'Ask Sam for his focaccia recipe' });
    try {
      fireEvent.pointerMove(window, { clientX: 500, clientY: 260 });
      expect(document.querySelector('.taskghost')).toHaveTextContent('Watch a shaping video');
      expect(handle.closest('.taskline')).toHaveClass('lifted');
      fireEvent.pointerUp(window, { clientX: 500, clientY: 260 });
      fireEvent.click(handle);
    } finally {
      document.elementFromPoint = () => null;
    }
    expect(await screen.findByText('Moved Watch a shaping video to 1 of 2.')).toBeVisible();
    // The click that ends a drag opens no menu.
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('makes a project from selected tasks, under the goal, with one Undo, and focus on the new project', async () => {
    const t = await open();
    await userEvent.click(screen.getByRole('button', { name: 'No project, 2 tasks, 1h 20m' }));
    const toggle = screen.getByRole('button', { name: 'Select tasks in Learn to bake bread, No project' });
    await userEvent.click(toggle);
    // One button whose words change, so focus stays on it.
    expect(toggle).toHaveTextContent('Cancel');
    await waitFor(() => expect(toggle).toHaveFocus());
    expect(screen.getByText('0 selected')).toHaveAttribute('role', 'status');
    expect(screen.getByText('0 selected').childNodes).toHaveLength(1);
    const make = screen.getByRole('button', { name: 'Make a project' });
    expect(make).toBeDisabled();
    await userEvent.click(screen.getByRole('checkbox', { name: 'Select Ask Sam for his focaccia recipe' }));
    await userEvent.click(screen.getByRole('checkbox', { name: 'Select Watch a shaping video' }));
    expect(screen.getByText('2 selected')).toBeVisible();
    await userEvent.click(make);
    const form = screen.getByRole('form', { name: 'New project from 2 tasks' });
    const name = within(form).getByRole('textbox', { name: 'Name' });
    expect(name).toHaveFocus();
    expect(name).toHaveAccessibleDescription('Learn to bake bread');
    expect(within(form).getByLabelText('Starts')).toHaveValue('2026-11-02');
    await userEvent.type(name, 'Focaccia{Enter}');
    expect(await screen.findByText('Made Focaccia with 2 tasks.')).toBeVisible();
    const [project] = (await listRecords(t.db, 'project')).filter((p) => p.title === 'Focaccia');
    expect(project).toMatchObject({ objective_id: 'g1', state: 'active', start: '2026-11-02' });
    expect(await backlogTasks(t)).toEqual([]);
    expect((await listRecords(t.db, 'task')).filter((x) => x.project_id === project!.id).map((x) => x.title).sort()).toEqual([
      'Ask Sam for his focaccia recipe',
      'Watch a shaping video',
    ]);
    await waitFor(() => expect(screen.getByRole('button', { name: /^Focaccia/ })).toHaveFocus());

    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(async () => expect(await backlogTasks(t)).toHaveLength(2));
    expect((await getRecord(t.db, 'project', project!.id))?.deleted_at).toBeTruthy();
  });

  it('keeps Make a project open when left with a name typed, and says so', async () => {
    await open();
    await userEvent.click(screen.getByRole('button', { name: 'No project, 2 tasks, 1h 20m' }));
    await userEvent.click(screen.getByRole('button', { name: 'Select tasks in Learn to bake bread, No project' }));
    await userEvent.click(screen.getByRole('button', { name: 'Select all' }));
    expect(screen.getByText('2 selected')).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: 'Make a project' }));
    const form = screen.getByRole('form', { name: 'New project from 2 tasks' });
    await userEvent.type(within(form).getByRole('textbox', { name: 'Name' }), 'Focaccia');
    await userEvent.keyboard('{Escape}');
    expect(await within(form).findByText("This project isn't made yet. Make it, or Cancel to drop it.")).toBeVisible();
    expect(within(form).getByRole('button', { name: 'Make project' })).toHaveFocus();
    await userEvent.click(within(form).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('form', { name: /New project/ })).toBeNull();
    // Still selecting, with nothing made.
    expect(screen.getByText('2 selected')).toBeVisible();
  });

  it("moves selected tasks to a project with Move to, the goal's own projects first, with one Undo", async () => {
    const t = await open(async (w) => {
      // Another goal's project, made first, still lists after this goal's own; one marked done isn't listed.
      await w.create('project', { objective_id: 'g2', title: 'Couch to 5k', state: 'active', start: '2026-10-01', end: '2026-12-15' }, 'p0');
      await w.create('project', { objective_id: 'g1', title: 'Sourdough', state: 'finished', start: '2026-01-01', end: '2026-03-01' }, 'p00');
      await bread(w);
    });
    await userEvent.click(screen.getByRole('button', { name: 'No project, 2 tasks, 1h 20m' }));
    await userEvent.click(screen.getByRole('button', { name: 'Select tasks in Learn to bake bread, No project' }));
    const move = screen.getByRole('button', { name: 'Move to…' });
    expect(move).toBeDisabled();
    await userEvent.click(screen.getByRole('button', { name: 'Select all' }));
    await userEvent.click(move);
    const menu = screen.getByRole('menu', { name: 'Move to' });
    expect(within(menu).getAllByRole('menuitem').map((item) => item.getAttribute('aria-label'))).toEqual(['Rye bread, This stretch', 'Couch to 5k, This stretch']);
    await userEvent.click(within(menu).getByRole('menuitem', { name: 'Rye bread, This stretch' }));
    expect(await screen.findByText('Moved 2 tasks to Rye bread.')).toBeVisible();
    expect(await backlogTasks(t)).toEqual([]);
    const inRye = (await listRecords(t.db, 'task')).filter((x) => x.project_id === 'p1');
    expect(inRye.map((x) => [x.title, x.milestone_id ?? null]).sort()).toEqual([
      ['Ask Sam for his focaccia recipe', null],
      ['Feed the starter', null],
      ['Watch a shaping video', null],
    ]);
    // With no task left in the backlog, Undo takes focus.
    await waitFor(() => expect(screen.getByRole('button', { name: 'Undo' })).toHaveFocus());

    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(async () => expect((await backlogTasks(t)).map((x) => x.title)).toEqual(['Ask Sam for his focaccia recipe', 'Watch a shaping video']));
  });

  it('deletes selected tasks after asking, with one Undo, and focus on the next task', async () => {
    const t = await open();
    await userEvent.click(screen.getByRole('button', { name: 'No project, 2 tasks, 1h 20m' }));
    await userEvent.click(screen.getByRole('button', { name: 'Select tasks in Learn to bake bread, No project' }));
    expect(screen.getByRole('button', { name: 'Delete…' })).toBeDisabled();
    await userEvent.click(screen.getByRole('checkbox', { name: 'Select Ask Sam for his focaccia recipe' }));
    await userEvent.click(screen.getByRole('button', { name: 'Delete…' }));
    // Asked first, with focus on the answer that keeps them.
    const asked = screen.getByRole('alertdialog', { name: 'Delete 1 task?' });
    await waitFor(() => expect(within(asked).getByRole('button', { name: 'Cancel' })).toHaveFocus());
    await userEvent.click(within(asked).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Delete…' })).toHaveFocus());
    expect(await backlogTasks(t)).toHaveLength(2);

    await userEvent.click(screen.getByRole('button', { name: 'Delete…' }));
    await sayDelete('1 task');
    expect(await screen.findByText('Deleted 1 task.')).toBeVisible();
    expect((await backlogTasks(t)).map((x) => x.title)).toEqual(['Watch a shaping video']);
    await waitFor(() => expect(screen.getByRole('checkbox', { name: 'Watch a shaping video done' })).toHaveFocus());

    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(async () => expect(await backlogTasks(t)).toHaveLength(2));
  });

  it("never makes a goal active: one with only a backlog that has gone quiet is still asked about", async () => {
    await renderScreen('plan', {
      params: { show: 'g3' },
      seed: async (w) => {
        await w.create('objective', { title: 'Grow vegetables', state: 'active' }, 'g3');
        await addToBacklog(w, 'g3', { title: 'Ask about an allotment' }, fixedClock('2026-04-02T12:00:00Z'));
        await backdate(w, (await w.sql.all<{ id: string }>('SELECT id FROM records')).map((r) => r.id), '2026-04-02T12:00:00Z');
      },
    });
    expect(await screen.findByText('Still a goal?')).toBeVisible();
    expect(screen.getByRole('button', { name: 'No project, 1 task' })).toBeVisible();
  });
});

describe('A goal backlog, phone', () => {
  it('is a row in its goal that pushes its page, headed by the goal', async () => {
    const t = await renderScreen('plan', { layout: 'phone', seed: bread, params: { show: 'g1' } });
    await screen.findByRole('heading', { level: 1, name: 'Learn to bake bread' });
    await userEvent.click(screen.getByRole('button', { name: 'No project, 2 tasks, 1h 20m' }));
    expect(t.nav().route.params).toEqual({ backlog: 'g1' });
  });

  it('as its own page, takes focus on its heading, which names the goal', async () => {
    await renderScreen('plan', { layout: 'phone', seed: bread, params: { backlog: 'g1' } });
    const heading = await screen.findByRole('heading', { level: 1, name: 'Learn to bake bread No project' });
    await waitFor(() => expect(heading).toHaveFocus());
    expect(screen.getByRole('checkbox', { name: 'Ask Sam for his focaccia recipe done' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Add task to Learn to bake bread, No project' })).toHaveTextContent('Add task');
  });

  it("adds from the goal's Add, in a sheet", async () => {
    const t = await renderScreen('plan', { layout: 'phone', seed: bread, params: { show: 'g1' } });
    await userEvent.click((await screen.findAllByRole('button', { name: 'Add to Learn to bake bread' }))[0]!);
    await userEvent.click(screen.getByRole('menuitem', { name: 'Add task' }));
    const sheet = await screen.findByRole('dialog', { name: 'Add task to Learn to bake bread, No project' });
    await userEvent.type(within(sheet).getByRole('combobox', { name: 'Title' }), 'Order rye flour');
    await userEvent.click(within(sheet).getByRole('button', { name: 'Add' }));
    expect(await screen.findByText('Added Order rye flour to Learn to bake bread, No project.')).toBeVisible();
    expect((await backlogTasks(t)).map((x) => x.title)).toContain('Order rye flour');
    expect(screen.getByRole('button', { name: 'No project, 3 tasks, 2h 20m' })).toBeVisible();
  });

  it('makes a project from selected tasks on its page, in a sheet, with focus back on Select', async () => {
    const t = await renderScreen('plan', { layout: 'phone', seed: bread, params: { backlog: 'g1' } });
    await screen.findByRole('heading', { level: 1, name: 'Learn to bake bread No project' });
    await userEvent.click(screen.getByRole('button', { name: 'Select tasks in Learn to bake bread, No project' }));
    await userEvent.click(screen.getByRole('checkbox', { name: 'Select Watch a shaping video' }));
    await userEvent.click(screen.getByRole('button', { name: 'Make a project' }));
    const sheet = await screen.findByRole('dialog', { name: 'New project from 1 task' });
    await userEvent.type(within(sheet).getByRole('textbox', { name: 'Name' }), 'Shaping');
    await userEvent.click(within(sheet).getByRole('button', { name: 'Make project' }));
    expect(await screen.findByText('Made Shaping with 1 task.')).toBeVisible();
    expect((await backlogTasks(t)).map((x) => x.title)).toEqual(['Ask Sam for his focaccia recipe']);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Select tasks in Learn to bake bread, No project' })).toHaveFocus());
  });
});
