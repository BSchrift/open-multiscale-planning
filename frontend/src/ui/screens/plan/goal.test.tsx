// A goal in full on Plan, and what the cards' page does to goals: add, rename, delete, Not now, Drop and Restore, with
// what's added under one. The project itself is goals/project.test.tsx's, a goal's own tasks goals/backlog.test.tsx's.

import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { getRecord, updateSettings } from '../../../core/records';
import type { Writer } from '../../../core/records';
import type { RouteParams } from '../../app/registry';
import { renderApp, sayDelete } from '../../app/testing';
import type { Harness } from '../../app/testing';

afterEach(() => {
  cleanup();
  localStorage.clear();
});

// The harness clock is Monday Nov 2, 2026, in Chicago. The cadence is calendar quarters: Oct 1 to Dec 31.
async function bread(w: Writer) {
  await w.create('objective', { title: 'Learn to bake bread', state: 'active' }, 'g1');
  await w.create('objective', { title: 'Run a 10k', state: 'active' }, 'g2');
  await w.create('project', { objective_id: 'g1', title: 'Bake a sourdough loaf', state: 'active', start: '2026-10-01', end: '2026-12-15' }, 'p1');
  await w.create('milestone', { project_id: 'p1', title: 'Make a starter', due: '2026-10-25' }, 'm1');
  await w.create('milestone', { project_id: 'p1', title: 'First loaf', due: '2026-11-20' }, 'm2');
  const task = (id: string, milestone_id: string, title: string, estimate_min: number, extra = {}) =>
    w.create('task', { kind: 'project', project_id: 'p1', milestone_id, title, estimate_min, ...extra }, id);
  await task('t1', 'm1', 'Mix flour and water', 60, { done_at: '2026-10-20T15:00:00Z' });
  await task('t2', 'm1', 'Feed the starter', 120);
  await task('t3', 'm2', 'Shape the dough', 240);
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

interface Options {
  seed?(w: Writer): Promise<unknown>;
  now?: string;
  params?: RouteParams;
}
const plan = (layout: 'desktop' | 'phone', { params = {}, ...options }: Options = {}) => renderApp({ layout, seed: bread, ...options, initial: { area: 'plan', params } });
const record = <T extends 'task' | 'milestone' | 'project' | 'objective' | 'practice'>(t: Harness, type: T, id: string) => getRecord(t.db, type, id);
const title = (name: string) => screen.findByRole('heading', { level: 1, name });
const tile = (name: string) => screen.findByRole('button', { name: new RegExp(`^${name}(\\. |$)`) });
const section = (name: string) => screen.findByRole('region', { name });
/** Opens a goal from its card, as a person does. */
const openGoal = async (name: string) => {
  await userEvent.click(await tile(name));
  await title(name);
};
const choose = async (menu: string, item: string) => {
  await userEvent.click((await screen.findAllByRole('button', { name: menu }))[0]!);
  await userEvent.click(screen.getByRole('menuitem', { name: item }));
};
const back = () => userEvent.click(screen.getByRole('button', { name: 'Back to Plan' }));

describe.each(['desktop', 'phone'] as const)('a goal on %s', (layout) => {
  it('has its projects in the stretch, its future ones, its practices, its own tasks and its done ones', async () => {
    await plan(layout, {
      seed: async (w) => {
        await bread(w);
        await w.create('project', { objective_id: 'g1', title: 'Open a stall', state: 'active', start: '2027-02-01', end: '2027-06-30' }, 'p2');
        await w.create('task', { kind: 'project', project_id: 'p2', title: 'Ask the market', estimate_min: 30 }, 't9');
        await w.create('project', { objective_id: 'g1', title: 'Build an oven', state: 'paused', start: '2026-09-01', end: '2027-06-30' }, 'p3');
        await w.create('project', { objective_id: 'g1', title: 'Find a mill', state: 'finished', start: '2026-09-01', end: '2026-09-30' }, 'p4');
        await w.set('practice', 'pr1', { objective_id: 'g1' });
      },
    });
    await openGoal('Learn to bake bread');
    expect(within(await section('This stretch')).getByRole('button', { name: /^Bake a sourdough loaf, Overdue\. Make a starter, 8 days late\. 2 tasks\. Ends Tue Dec 15$/ })).toBeVisible();
    // What starts first comes first.
    expect(within(await section('Future')).getAllByRole('button').map((b) => b.getAttribute('aria-label'))).toEqual(['Build an oven, Paused, Ends Jun 30', 'Open a stall, Starts Feb 1 · 1 task']);
    expect(within(await section('Practices')).getByRole('button', { name: 'Stretch, 15m every day, around 7am, 0m of 1h 45m this week' })).toHaveAttribute('aria-haspopup', 'dialog');
    const rest = await section('More in Learn to bake bread');
    expect(within(rest).getByRole('button', { name: 'No project, No tasks' })).toBeVisible();
    await userEvent.click(within(rest).getByRole('button', { name: 'Done, 1 project' }));
    await userEvent.click(within(rest).getByRole('button', { name: 'Unmark done: Find a mill' }));
    expect(await screen.findByText('Unmarked Find a mill.')).toBeVisible();
    // It goes among the goal's others, and focus to the title.
    expect(await within(await section('This stretch')).findByRole('button', { name: /^Find a mill, / })).toBeVisible();
    await waitFor(async () => expect(await title('Learn to bake bread')).toHaveFocus());
  });

  it('with nothing active that changed lately asks nothing, and asks again once Not now runs out', async () => {
    const t = await plan(layout);
    expect(await tile('Run a 10k')).toHaveAccessibleName('Run a 10k. Nothing active');
    await openGoal('Run a 10k');
    expect(screen.queryByText('Still a goal?')).toBeNull();
    expect(screen.getByText('No projects.')).toBeVisible();
    await t.write((w) => w.set('objective', 'g2', { state: 'not_now', not_now_until: '2026-11-01' }));
    expect(await screen.findByRole('button', { name: 'Yes, not now' })).toBeVisible();
  });

  it('with nothing changed for a cadence is asked about: not now, with Undo, then drop, and Restore from Archived', async () => {
    const t = await plan(layout, { seed: quietRun });
    expect(await tile('Run a 10k')).toHaveAccessibleName('Run a 10k. Still a goal?');
    await openGoal('Run a 10k');
    await userEvent.click(screen.getByRole('button', { name: 'Yes, not now' }));
    expect(await screen.findByText('Not now. Asking again Jan 1.')).toBeVisible();
    // The question went with its answer, so focus goes to the title.
    await waitFor(async () => expect(await title('Run a 10k')).toHaveFocus());
    expect(await record(t, 'objective', 'g2')).toMatchObject({ state: 'not_now', not_now_until: '2027-01-01' });
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(async () => expect((await record(t, 'objective', 'g2'))?.state).toBe('active'));

    (await screen.findByRole('button', { name: 'No, drop it' })).focus();
    await userEvent.keyboard('{Enter}');
    // Back on the cards, where its card has gone to Archived.
    const archived = await screen.findByRole('button', { name: 'Archived (1)' });
    await waitFor(() => expect(screen.queryByRole('button', { name: /^Run a 10k/ })).toBeNull());
    await waitFor(() => expect(archived).toHaveFocus());
    expect(screen.getByText('Dropped Run a 10k.')).toBeVisible();
    await userEvent.click(archived);
    await userEvent.click(screen.getByRole('button', { name: 'Restore Run a 10k' }));
    expect(await tile('Run a 10k')).toBeVisible();
    expect((await record(t, 'objective', 'g2'))?.state).toBe('active');
    expect(screen.getByText('Restored Run a 10k.')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Undo' })).toHaveFocus();
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(async () => expect((await record(t, 'objective', 'g2'))?.state).toBe('archived'));
  });

  it('is renamed in place of its title: Cancel and Esc keep the name, a blank one is refused, Enter saves', async () => {
    const t = await plan(layout);
    const named = async () => (await record(t, 'objective', 'g1'))?.title;
    await openGoal('Learn to bake bread');
    const field = () => screen.getByRole('textbox', { name: 'Goal name' });
    const more = (name = 'Learn to bake bread') => screen.findByRole('button', { name: `More for ${name}` });

    await choose('More for Learn to bake bread', 'Rename');
    expect(field()).toHaveValue('Learn to bake bread');
    expect(field()).toHaveFocus();
    expect(screen.getByRole('button', { name: 'Delete goal…' })).toBeVisible();
    await userEvent.type(field(), ' twice');
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('textbox', { name: 'Goal name' })).toBeNull();
    expect(await named()).toBe('Learn to bake bread');
    await waitFor(async () => expect(await more()).toHaveFocus());

    await choose('More for Learn to bake bread', 'Rename');
    await userEvent.type(field(), ' twice{Escape}');
    expect(screen.queryByRole('textbox', { name: 'Goal name' })).toBeNull();
    expect(await named()).toBe('Learn to bake bread');
    await waitFor(async () => expect(await more()).toHaveFocus());

    await choose('More for Learn to bake bread', 'Rename');
    await userEvent.clear(field());
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Give it a name.');
    // Tied to the field, so it's read with it, coming back to it too.
    expect(field()).toHaveAttribute('aria-invalid', 'true');
    expect(field()).toHaveAccessibleDescription('Give it a name.');
    await userEvent.type(field(), 'Bake good bread{Enter}');
    await waitFor(async () => expect(await named()).toBe('Bake good bread'));
    expect(await title('Bake good bread')).toBeVisible();
    await waitFor(async () => expect(await more('Bake good bread')).toHaveFocus());
    expect(screen.getByText('Renamed to Bake good bread.')).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(async () => expect(await named()).toBe('Learn to bake bread'));
    expect(await title('Learn to bake bread')).toBeVisible();
  });

  it('saved with the name it had, says nothing', async () => {
    await plan(layout, { params: { show: 'g1' } });
    await choose('More for Learn to bake bread', 'Rename');
    await userEvent.keyboard('{Enter}');
    await waitFor(() => expect(screen.queryByRole('textbox', { name: 'Goal name' })).toBeNull());
    expect(screen.queryByText(/^Renamed to/)).toBeNull();
  });

  it('is deleted after a warning listing what goes with it, and Undo brings it all back', async () => {
    const t = await plan(layout, {
      seed: async (w) => {
        await bread(w);
        await w.set('practice', 'pr1', { objective_id: 'g1' });
        await w.create('time_block', { task_id: 't3', start: '2026-11-04T15:00:00Z', end: '2026-11-04T17:00:00Z', tz: 'America/Chicago' }, 'b3');
      },
    });
    await openGoal('Learn to bake bread');
    await choose('More for Learn to bake bread', 'Delete goal…');
    const ask = await screen.findByRole('dialog', { name: 'Delete Learn to bake bread?' });
    expect(ask).toHaveTextContent('1 project: Bake a sourdough loaf, with 2 milestones and 3 tasks');
    expect(ask).toHaveTextContent('1 practice: Stretch');
    // One text, which VoiceOver reads whole: WebKit on iOS gives each text node an element.
    expect(within(ask).getByRole('heading', { name: 'Delete Learn to bake bread?' }).childNodes).toHaveLength(1);
    expect(within(ask).getByText('1 project: Bake a sourdough loaf, with 2 milestones and 3 tasks').childNodes).toHaveLength(1);
    expect(within(ask).getByText('1 practice: Stretch').childNodes).toHaveLength(1);
    await userEvent.click(within(ask).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect((await record(t, 'objective', 'g1'))?.deleted_at).toBeUndefined();
    await waitFor(() => expect(screen.getByRole('button', { name: 'More for Learn to bake bread' })).toHaveFocus());

    await choose('More for Learn to bake bread', 'Delete goal…');
    await sayDelete('Learn to bake bread');
    expect(await screen.findByText('Deleted Learn to bake bread.')).toBeVisible();
    expect(screen.queryByRole('dialog')).toBeNull();
    // Back on the cards, where it has gone, with focus on Undo.
    expect(await title('Plan')).toBeVisible();
    await waitFor(() => expect(screen.queryByRole('button', { name: /^Learn to bake bread/ })).toBeNull());
    expect(screen.getByRole('button', { name: 'Undo' })).toHaveFocus();
    const gone = [['objective', 'g1'], ['project', 'p1'], ['milestone', 'm2'], ['task', 't3'], ['practice', 'pr1']] as const;
    for (const [type, id] of gone) expect((await record(t, type, id))?.deleted_at, id).toBeTruthy();
    expect((await getRecord(t.db, 'time_block', 'b3'))?.cancelled).toBe(true);

    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    expect(await tile('Learn to bake bread')).toBeVisible();
    for (const [type, id] of gone) await waitFor(async () => expect((await record(t, type, id))?.deleted_at, id).toBeNull());
    expect((await getRecord(t.db, 'time_block', 'b3'))?.cancelled).toBeNull();
  });

  it('dropped is deleted from Archived, with Undo', async () => {
    const t = await plan(layout, { seed: async (w) => (await bread(w), w.create('objective', { title: 'Learn to knit', state: 'archived' }, 'g3')) });
    await userEvent.click(await screen.findByRole('button', { name: 'Archived (1)' }));
    await userEvent.click(screen.getByRole('button', { name: 'Delete Learn to knit' }));
    const ask = await screen.findByRole('dialog', { name: 'Delete Learn to knit?' });
    expect(ask).toHaveTextContent('Nothing else is under it.');
    await sayDelete('Learn to knit');
    expect(await screen.findByText('Deleted Learn to knit.')).toBeVisible();
    expect(screen.queryByRole('button', { name: /^Archived/ })).toBeNull();
    expect((await record(t, 'objective', 'g3'))?.deleted_at).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    expect(await screen.findByRole('button', { name: 'Archived (1)' })).toBeVisible();
  });

  it('is added from the cards, and a project under it needs a name and an end date', async () => {
    const t = await plan(layout);
    await title('Plan');
    const add = screen.getByRole('button', { name: 'Add goal' });
    await userEvent.click(add);
    const field = () => screen.getByRole('textbox', { name: 'New goal' });
    expect(field()).toHaveFocus();
    await userEvent.type(field(), '   {Enter}');
    expect((await t.db.all('SELECT id FROM objective')).length).toBe(2);
    await userEvent.keyboard('{Escape}');
    expect(add).toHaveFocus();
    expect(add).toHaveAttribute('aria-expanded', 'false');
    await userEvent.click(add);
    await userEvent.clear(field());
    await userEvent.type(field(), 'Read more{Enter}');
    expect(await screen.findByText('Added Read more.')).toBeVisible();
    expect(await tile('Read more')).toBeVisible();
    expect(add).toHaveFocus();
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(screen.queryByRole('button', { name: /^Read more/ })).toBeNull());
    expect((await t.db.all('SELECT id FROM objective WHERE deleted_at IS NULL')).length).toBe(2);

    await userEvent.click(add);
    await userEvent.type(field(), 'Write a book{Enter}');
    await openGoal('Write a book');
    // By the title it's one of the page's buttons, outlined as they are, or on phone its icon.
    expect(screen.getAllByRole('button', { name: 'Add to Write a book' })[0]!.className.trim()).toBe(layout === 'phone' ? 'btn btn-icon' : 'btn');
    await choose('Add to Write a book', 'Add project');
    const form = screen.getByRole('form', { name: 'Add project' });
    // Ends with the current stretch: the default cadence's quarter.
    expect(within(form).getByLabelText('Ends')).toHaveValue('2026-12-31');
    await userEvent.click(within(form).getByRole('button', { name: 'Add project' }));
    expect(within(form).getByRole('alert')).toHaveTextContent('Give it a name.');
    expect(within(form).getByLabelText('Name')).toHaveAccessibleDescription('Write a book Give it a name.');
    expect(within(form).getByLabelText('Ends')).not.toHaveAttribute('aria-invalid');
    await userEvent.type(within(form).getByLabelText('Name'), 'Draft chapters');
    fireEvent.change(within(form).getByLabelText('Ends'), { target: { value: '' } });
    await userEvent.click(within(form).getByRole('button', { name: 'Add project' }));
    expect(within(form).getByRole('alert')).toHaveTextContent('Pick an end date on or after the start.');
    fireEvent.change(within(form).getByLabelText('Ends'), { target: { value: '2027-02-01' } });
    await userEvent.click(within(form).getByRole('button', { name: 'Add project' }));

    expect(await screen.findByText('Project added, Nov 2 to Feb 1.')).toBeVisible();
    expect(screen.queryByRole('form', { name: 'Add project' })).toBeNull();
    // It ends after the stretch with nothing due in it.
    expect(await within(await section('Future')).findByRole('button', { name: /^Draft chapters, / })).toBeVisible();
    // added_on says when it was made, so Pick can tell a project new since the stretch was planned.
    const rows = await t.db.all<{ title: string; end: string; added_on: string }>("SELECT title, end, added_on FROM project WHERE title = 'Draft chapters'");
    expect(rows).toEqual([{ title: 'Draft chapters', end: '2027-02-01', added_on: '2026-11-02' }]);
    // Its toast's Undo takes it away again, as Cmd+Z does once the toast has gone.
    expect(t.history.next().undo).toBe('Add project');
    expect(await t.history.undo()).toMatchObject({ kind: 'done', step: { words: 'Added project Draft chapters.' } });
    expect(await t.db.all("SELECT title FROM project WHERE title = 'Draft chapters' AND deleted_at IS NULL")).toEqual([]);
  });

  it('ends a new project in 3 months when planning has no cadence', async () => {
    await plan(layout, { params: { show: 'g1' }, seed: async (w) => (await bread(w), updateSettings(w, { plan_cadence: null })) });
    // With no stretch, its projects aren't said to be in one.
    expect(await section('Projects')).toBeVisible();
    await choose('Add to Learn to bake bread', 'Add project');
    expect(within(screen.getByRole('form', { name: 'Add project' })).getByLabelText('Ends')).toHaveValue('2027-02-02');
  });

  // Planning the next quarter, Jan 1 to Mar 31, opens a week before this one ends, on Dec 24.
  it.each([
    ['with this stretch before planning the next one opens', '2026-12-20T18:00:00Z', '2026-10-01', '2026-12-31'],
    ['with the next stretch once its planning opens', '2026-12-26T18:00:00Z', '2026-10-01', '2027-03-31'],
    ['with the next stretch once it has been planned', '2026-12-20T18:00:00Z', '2027-01-01', '2027-03-31'],
  ])('ends a new project %s', async (_, now, lastPlanned, end) => {
    await plan(layout, { now, params: { show: 'g1' }, seed: async (w) => (await bread(w), updateSettings(w, { plan_stretch: { last_planned: lastPlanned } })) });
    await choose('Add to Learn to bake bread', 'Add project');
    expect(within(screen.getByRole('form', { name: 'Add project' })).getByLabelText('Ends')).toHaveValue(end);
  });

  it('takes a practice and a task of its own from Add, by its title and at its foot, and focus comes back to where Add was pressed', async () => {
    const t = await plan(layout, { params: { show: 'g1' } });
    await title('Learn to bake bread');
    const [top, foot] = screen.getAllByRole('button', { name: 'Add to Learn to bake bread' });
    await userEvent.click(top!);
    expect(screen.getAllByRole('menuitem').map((i) => i.textContent)).toEqual(['Add project', 'Add practice', 'Add task']);
    await userEvent.click(screen.getByRole('menuitem', { name: 'Add project' }));
    expect(within(screen.getByRole('form', { name: 'Add project' })).getByLabelText('Name')).toHaveFocus();
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('form', { name: 'Add project' })).toBeNull();
    await waitFor(() => expect(top).toHaveFocus());

    await userEvent.click(foot!);
    await userEvent.click(screen.getByRole('menuitem', { name: 'Add practice' }));
    const form = screen.getByRole('form', { name: 'Add practice' });
    await userEvent.type(within(form).getByLabelText('Name'), 'Knead');
    await userEvent.click(within(form).getByRole('button', { name: 'Add practice' }));
    expect(await screen.findByText(/^Practice added\./)).toBeVisible();
    expect(await within(await section('Practices')).findByRole('button', { name: /^Knead, / })).toBeVisible();
    expect(await t.db.all("SELECT objective_id FROM practice WHERE title = 'Knead'")).toEqual([{ objective_id: 'g1' }]);
    await waitFor(() => expect(foot).toHaveFocus());

    await userEvent.click(top!);
    await userEvent.click(screen.getByRole('menuitem', { name: 'Add task' }));
    const editor = screen.getByRole('dialog', { name: 'Add task to Learn to bake bread, No project' });
    await userEvent.type(within(editor).getByLabelText('Title'), 'Watch a shaping video{Enter}');
    expect(await screen.findByText('Added Watch a shaping video to Learn to bake bread, No project.')).toBeVisible();
    expect(await screen.findByRole('button', { name: /^No project, 1 task/ })).toBeVisible();
  });

  it('shows a practice’s popup, whose changes show here, and dropped it goes with Undo', async () => {
    const t = await plan(layout, {
      params: { show: 'nogoal' },
      seed: async (w) => {
        await bread(w);
        await w.create('time_block', { practice_id: 'pr1', start: '2026-11-04T13:00:00Z', end: '2026-11-04T13:15:00Z', tz: 'America/Chicago' }, 'later');
      },
    });
    expect(await title('No goal')).toBeVisible();
    await userEvent.click(within(await section('Practices')).getByRole('button', { name: /^Stretch, .*0m of 1h 45m this week$/ }));
    let popup = await screen.findByRole('dialog', { name: 'Stretch' });
    // As from Unscheduled: no block, so its actions are the practice's own, then its fields and Drop practice.
    expect(within(within(popup).getByRole('region', { name: 'Actions' })).getAllByRole('button').map((b) => b.textContent)).toEqual(['Pause practice']);
    expect(within(popup.querySelector<HTMLElement>('.taskpopbar')!).getAllByRole('button').map((b) => b.textContent)).toEqual(['Drop practice', 'Cancel', 'Save']);
    await userEvent.click(within(popup).getByRole('button', { name: 'Pause practice' }));
    await waitFor(async () => expect((await record(t, 'practice', 'pr1'))?.state).toBe('paused'));
    expect(await screen.findByText(/^Paused Stretch\./)).toBeVisible();
    await userEvent.click(within(popup).getByRole('button', { name: 'Resume practice' }));
    await userEvent.click(within(popup).getByRole('button', { name: 'Rename Stretch' }));
    await userEvent.clear(within(popup).getByLabelText('Name'));
    await userEvent.type(within(popup).getByLabelText('Name'), 'Stretch daily');
    fireEvent.change(within(popup).getByLabelText('Usual time'), { target: { value: '18:30' } });
    expect((await record(t, 'practice', 'pr1'))?.title).toBe('Stretch');
    await userEvent.click(within(popup).getByRole('button', { name: 'Save' }));
    await waitFor(async () => expect(await record(t, 'practice', 'pr1')).toMatchObject({ title: 'Stretch daily', preferred_times: [1110] }));
    const row = await within(await section('Practices')).findByRole('button', { name: /^Stretch daily, .*around 6:30pm, 0m of / });
    expect(row).toHaveFocus();

    await userEvent.click(row);
    popup = await screen.findByRole('dialog', { name: 'Stretch daily' });
    await userEvent.click(within(popup).getByRole('button', { name: 'Drop practice' }));
    expect(await screen.findByText('Dropped Stretch daily.')).toBeVisible();
    expect((await record(t, 'practice', 'pr1'))?.state).toBe('ended');
    expect((await getRecord(t.db, 'time_block', 'later'))?.cancelled).toBe(true);
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(async () => expect((await record(t, 'practice', 'pr1'))?.state).toBe('active'));
    expect((await getRecord(t.db, 'time_block', 'later'))?.cancelled).not.toBe(true);
  });

  it('a practice moved to another goal leaves for its card there', async () => {
    await plan(layout);
    await openGoal('No goal');
    await userEvent.click(within(await section('Practices')).getByRole('button', { name: /^Stretch, / }));
    const popup = await screen.findByRole('dialog', { name: 'Stretch' });
    await userEvent.selectOptions(within(popup).getByLabelText('Goal'), 'Run a 10k');
    await userEvent.click(within(popup).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(screen.queryByRole('region', { name: 'Practices' })).toBeNull());
    // What has no goal still has its page, empty.
    expect(await title('No goal')).toBeVisible();
    await back();
    expect(await tile('Run a 10k')).toHaveAccessibleName('Run a 10k');
    expect(document.querySelector('[data-card="g2"] [data-practice="pr1"]')).toHaveAccessibleName('Stretch, practice');
    await waitFor(() => expect(screen.queryByRole('button', { name: /^No goal/ })).toBeNull());
  });

  it('a practice with no goal is added from the cards while nothing else is without one', async () => {
    const t = await plan(layout, { seed: (w) => w.create('objective', { title: 'Run a 10k', state: 'active' }, 'g2') });
    await title('Plan');
    await userEvent.click(screen.getByRole('button', { name: 'Add practice' }));
    const form = screen.getByRole('form', { name: 'Add practice' });
    await userEvent.click(within(form).getByRole('button', { name: 'Add practice' }));
    expect(within(form).getByRole('alert')).toHaveTextContent('Give it a name.');
    await userEvent.type(within(form).getByLabelText('Name'), 'Juggling');
    await userEvent.click(within(form).getByRole('button', { name: 'Add practice' }));
    expect(await screen.findByText('Practice added. Placed 6 sessions at their set times.')).toBeVisible();
    expect(await t.db.all("SELECT objective_id, target_min FROM practice WHERE title = 'Juggling'")).toEqual([{ objective_id: null, target_min: 30 }]);
    expect(await tile('No goal')).toHaveAccessibleName('No goal');
    expect(await screen.findByRole('button', { name: 'Juggling, practice' })).toBeVisible();
    // No goal has its own Add then.
    expect(screen.queryByRole('button', { name: 'Add practice' })).toBeNull();
  });
});

const openLoaf = async () => {
  await userEvent.click(await screen.findByRole('button', { name: /^Bake a sourdough loaf, / }));
  return document.querySelector<HTMLElement>('.stdetail')!;
};

it('on desktop, a project opens in place and starts with its tasks, with the timeline and the overdue question after', async () => {
  await plan('desktop', { params: { show: 'g1' } });
  const open = await openLoaf();
  const groups = [...open.querySelectorAll('.msgroup')];
  expect(groups.map((g) => g.getAttribute('aria-label'))).toEqual(['Milestone: Make a starter', 'Milestone: First loaf', 'Project end, due Dec 15']);
  const after = (el: Element) => expect(groups.at(-1)!.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  after(within(open).getByRole('img', { name: /Project end, due Dec 15/ }));
  after(within(open).getByRole('group', { name: 'Make a starter was due Oct 25' }));
});

it('on desktop, a project open in place stays where it was opened as a change puts it in or out of the stretch, until it’s shut', async () => {
  const t = await plan('desktop', { params: { show: 'g1' } });
  await t.write((w) => w.create('project', { objective_id: 'g1', title: 'Open a stall', state: 'active', start: '2026-10-01', end: '2027-06-30' }, 'stall'));
  const row = (list: HTMLElement) => within(list).findByRole('button', { name: /^Open a stall, / });
  await userEvent.click(await row(await section('Future')));
  await screen.findByRole('button', { name: 'Edit Open a stall' });
  await t.write((w) => w.create('milestone', { project_id: 'stall', title: 'Find a pitch', due: '2026-12-01' }, 'pitch'));
  await screen.findByRole('group', { name: 'Milestone: Find a pitch' });
  expect(await row(await section('Future'))).toHaveAttribute('aria-expanded', 'true');
  await userEvent.click(await row(await section('Future')));
  const now = await row(await section('This stretch'));

  await userEvent.click(now);
  await t.write((w) => w.set('milestone', 'pitch', { due: '2027-02-01' }));
  await screen.findByRole('group', { name: 'Milestone: Find a pitch' });
  await waitFor(() => expect(now).toHaveAccessibleName(/Feb 1/));
  expect(now).toHaveAttribute('aria-expanded', 'true');
  await userEvent.click(now);
  expect(await row(await section('Future'))).toBeVisible();
});

describe('on desktop, a project open in place', () => {
  const stall = async (w: Writer) => {
    await bread(w);
    await w.create('project', { objective_id: 'g1', title: 'Open a stall', state: 'active', start: '2027-02-01', end: '2027-06-30' }, 'stall');
  };
  /** Opens it where it's listed, and gives its details. */
  const open = async (params: RouteParams, name: string) => {
    const t = await plan('desktop', { seed: stall, params });
    const row = await screen.findByRole('button', { name: new RegExp(`^${name}, `) });
    await userEvent.click(row);
    return { t, details: document.getElementById(row.getAttribute('aria-controls')!)! };
  };
  const popup = () => screen.findByRole('dialog', { name: 'Add note' });

  it.each([
    ['in the stretch, in its goal', { show: 'g1' }, 'Bake a sourdough loaf', 'p1', 'Learn to bake bread'],
    ['that starts later, in its goal', { show: 'g1' }, 'Open a stall', 'stall', 'Learn to bake bread'],
    ['in the current plan', { show: 'plan' }, 'Bake a sourdough loaf', 'p1', 'Learn to bake bread'],
  ])('%s has Add note beside Add milestone, and shows the note there, with Undo', async (_, params, name, id, goal) => {
    const { t, details } = await open(params, name);
    const add = within(details).getByRole('button', { name: 'Add note' });
    expect(add.closest('.row')).toContainElement(within(details).getByRole('button', { name: 'Add milestone' }));
    expect(within(details).queryByRole('region', { name: 'Notes' })).toBeNull();

    await userEvent.click(add);
    const belongs = within(await popup()).getByRole('button', { name: /^Belongs to/ });
    expect(belongs).toHaveAccessibleName(`Belongs to ${name} · Project · ${goal}`);
    await userEvent.type(within(await popup()).getByLabelText('Name'), 'Hydration');
    await userEvent.click(within(await popup()).getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Added Hydration.')).toBeVisible();
    const notes = await within(details).findByRole('region', { name: 'Notes' });
    expect(within(notes).getByRole('button', { name: /^Hydration/ })).toBeVisible();
    const [note] = await t.db.all<{ id: string }>('SELECT id FROM memo');
    expect(await getRecord(t.db, 'memo', note!.id)).toMatchObject({ title: 'Hydration', home: { type: 'project', id } });
    // The button stays where it was, for the next one.
    await waitFor(() => expect(within(details).getByRole('button', { name: 'Add note' })).toHaveFocus());

    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(within(details).queryByRole('region', { name: 'Notes' })).toBeNull());
  });

  it('with no milestones has its tasks and Add task with no heading, and says when it ends where its row does not', async () => {
    const { t, details } = await open({ show: 'g1' }, 'Open a stall');
    expect(details).not.toHaveTextContent('Project end');
    expect(within(details).queryByRole('heading')).toBeNull();
    // Its row says when it starts, so the end is here.
    expect(within(details).getByText('Starts Feb 1. Ends Jun 30')).toBeVisible();
    await userEvent.click(within(details).getByRole('button', { name: 'Add task' }));
    const form = await screen.findByRole('dialog', { name: 'Add task' });
    await userEvent.type(within(form).getByLabelText('Title'), 'Ask the market');
    await userEvent.click(within(form).getByRole('button', { name: 'Add' }));
    expect(await within(form).findByText('Added Ask the market to Open a stall.')).toBeVisible();
    await userEvent.keyboard('{Escape}');
    expect(within(details).getByText('Ask the market')).toBeVisible();

    await t.write((w) => w.create('milestone', { project_id: 'stall', title: 'Find a pitch', due: '2027-03-01' }, 'pitch'));
    const end = await within(details).findByRole('group', { name: 'Project end, due Jun 30' });
    expect(within(end).getByText('Ask the market')).toBeVisible();
    expect(within(details).getByText('Starts Feb 1')).toBeVisible();
  });
});

it('on desktop, a project moved to another goal goes from this one, and focus to its title', async () => {
  const t = await plan('desktop', { params: { show: 'g1' } });
  await openLoaf();
  await userEvent.click(screen.getByRole('button', { name: 'Edit Bake a sourdough loaf' }));
  await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Goal' }), 'Run a 10k');
  await userEvent.click(screen.getByRole('button', { name: 'Save' }));
  await waitFor(async () => expect((await record(t, 'project', 'p1'))?.objective_id).toBe('g2'));
  await waitFor(() => expect(screen.queryByRole('button', { name: /^Bake a sourdough loaf, / })).toBeNull());
  await waitFor(async () => expect(await title('Learn to bake bread')).toHaveFocus());
});

it('on desktop, Mark done asks first, moves the project to the goal’s Done, and Unmark done brings it back with the tasks it dropped', async () => {
  const t = await plan('desktop', { params: { show: 'g1' } });
  await openLoaf();
  await userEvent.click(screen.getByRole('button', { name: 'Mark done' }));
  const ask = screen.getByRole('dialog', { name: 'Mark Bake a sourdough loaf done?' });
  await userEvent.click(within(ask).getByRole('button', { name: 'Cancel' }));
  expect((await record(t, 'project', 'p1'))?.state).toBe('active');
  await userEvent.click(screen.getByRole('button', { name: 'Mark done' }));
  await userEvent.click(screen.getByRole('button', { name: 'Yes, mark done' }));
  await userEvent.click(screen.getByRole('button', { name: 'Drop 2 tasks' }));
  expect(await screen.findByText('Marked Bake a sourdough loaf done. Dropped 2 tasks.')).toBeVisible();
  await waitFor(() => expect(screen.queryByRole('button', { name: /^Bake a sourdough loaf, / })).toBeNull());
  expect(screen.getByRole('button', { name: 'Undo' })).toHaveFocus();
  expect((await record(t, 'task', 't2'))?.cancelled_at).toBeTruthy();
  await userEvent.click(screen.getByRole('button', { name: 'Done, 1 project' }));
  await userEvent.click(screen.getByRole('button', { name: 'Unmark done: Bake a sourdough loaf' }));
  expect(await screen.findByRole('button', { name: /^Bake a sourdough loaf, / })).toBeVisible();
  expect((await record(t, 'project', 'p1'))?.state).toBe('active');
  expect((await record(t, 'task', 't2'))?.cancelled_at).toBeNull();
});

it.each(['desktop', 'phone'] as const)('on %s, a dropped project is restored from Archived on the cards, which keeps focus', async (layout) => {
  const t = await plan(layout, { seed: async (w) => (await bread(w), w.create('project', { objective_id: 'g2', title: 'Buy shoes', state: 'dropped', start: '2026-10-01', end: '2026-12-01' }, 'p8')) });
  const archived = await screen.findByRole('button', { name: 'Archived (1)' });
  await userEvent.click(archived);
  expect(screen.getByText('Dropped')).toBeVisible();
  await userEvent.click(screen.getByRole('button', { name: 'Restore Buy shoes' }));
  await waitFor(async () => expect((await record(t, 'project', 'p8'))?.state).toBe('active'));
  expect(await screen.findByText('Restored Buy shoes.')).toBeVisible();
});

it('on phone, a project and a goal’s own tasks open their pages, and back says the goal’s name', async () => {
  await plan('phone');
  await openGoal('Learn to bake bread');
  await userEvent.click(await screen.findByRole('button', { name: /^Bake a sourdough loaf, / }));
  expect(await title('Bake a sourdough loaf')).toBeVisible();
  await userEvent.click(screen.getByRole('button', { name: 'Back to Learn to bake bread' }));
  await title('Learn to bake bread');
  await userEvent.click(screen.getByRole('button', { name: /^No project, / }));
  expect(await screen.findByRole('button', { name: 'Back to Learn to bake bread' })).toBeVisible();
});

describe('changes to a goal in the undo history', () => {
  it('undoes one put off, renamed, deleted and added, after their toasts have gone', async () => {
    const t = await plan('desktop', { seed: quietRun });
    await openGoal('Run a 10k');
    await userEvent.click(screen.getByRole('button', { name: 'Yes, not now' }));
    await waitFor(async () => expect((await record(t, 'objective', 'g2'))?.state).toBe('not_now'));
    expect(t.history.next().undo).toBe('Not now');
    expect((await t.history.undo()).kind).toBe('done');
    expect((await record(t, 'objective', 'g2'))?.state).toBe('active');
    await back();

    await openGoal('Learn to bake bread');
    await choose('More for Learn to bake bread', 'Rename');
    await userEvent.clear(screen.getByRole('textbox', { name: 'Goal name' }));
    await userEvent.type(screen.getByRole('textbox', { name: 'Goal name' }), 'Bake good bread{Enter}');
    await waitFor(async () => expect((await record(t, 'objective', 'g1'))?.title).toBe('Bake good bread'));
    expect(t.history.next().undo).toBe('Rename');
    expect((await t.history.undo()).kind).toBe('done');
    expect((await record(t, 'objective', 'g1'))?.title).toBe('Learn to bake bread');

    await screen.findByRole('button', { name: 'More for Learn to bake bread' });
    await choose('More for Learn to bake bread', 'Delete goal…');
    await sayDelete('Learn to bake bread');
    expect(await screen.findByText('Deleted Learn to bake bread.')).toBeVisible();
    expect(t.history.next().undo).toBe('Delete goal');
    expect((await t.history.undo()).kind).toBe('done');
    expect((await record(t, 'objective', 'g1'))?.deleted_at).toBeNull();
    expect((await record(t, 'project', 'p1'))?.deleted_at).toBeNull();

    await userEvent.click(await screen.findByRole('button', { name: 'Add goal' }));
    await userEvent.type(screen.getByRole('textbox', { name: 'New goal' }), 'Read more{Enter}');
    expect(await screen.findByText('Added Read more.')).toBeVisible();
    expect(t.history.next().undo).toBe('Add');
    expect((await t.history.undo()).kind).toBe('done');
    expect((await t.db.all('SELECT id FROM objective WHERE deleted_at IS NULL')).length).toBe(2);
  });

  it('undoes one restored from Archived', async () => {
    const t = await plan('desktop', { seed: async (w) => (await bread(w), w.create('objective', { title: 'Learn to knit', state: 'archived' }, 'g3')) });
    await userEvent.click(await screen.findByRole('button', { name: 'Archived (1)' }));
    await userEvent.click(screen.getByRole('button', { name: 'Restore Learn to knit' }));
    expect(await screen.findByText('Restored Learn to knit.')).toBeVisible();
    expect(t.history.next().undo).toBe('Restore');
    expect((await t.history.undo()).kind).toBe('done');
    expect((await record(t, 'objective', 'g3'))?.state).toBe('archived');
  });
});
