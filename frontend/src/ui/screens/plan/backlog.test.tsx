import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { addToBacklog } from '../../../core/backlog';
import { fixedClock } from '../../../core/clock';
import { getRecord, updateSettings } from '../../../core/records';
import type { Writer } from '../../../core/records';
import { renderScreen } from '../../app/testing';
import { writeFlow } from './flowState';

afterEach(() => {
  cleanup();
  localStorage.clear();
});

// The harness clock is Monday Nov 2, 2026, 2pm in Chicago.
async function seed(w: Writer) {
  await updateSettings(w, { plan_stretch: { last_planned: '2026-10-01' } });
  await w.create('objective', { title: 'Learn to bake bread', state: 'active' }, 'g1');
  await w.create('objective', { title: 'Run a 10k', state: 'active' }, 'g2');
  await w.create('project', { objective_id: 'g1', title: 'Rye bread', state: 'active', start: '2026-10-01', end: '2027-06-30' }, 'p1');
  await w.create('task', { kind: 'project', project_id: 'p1', title: 'Feed the starter', estimate_min: 60 }, 't1');
  await addToBacklog(w, 'g1', { title: 'Ask Sam for his focaccia recipe', estimate_min: 20 }, fixedClock('2026-04-02T12:00:00Z'));
  await addToBacklog(w, 'g1', { title: 'Watch a shaping video', estimate_min: 60 }, fixedClock('2026-10-20T12:00:00Z'));
  // The first was filed in April and not touched since.
  const april = `${Date.parse('2026-04-02T12:00:00Z')}-000000-other`;
  const [ask] = await w.sql.all<{ id: string; clocks: string }>("SELECT r.id, r.clocks FROM records r JOIN task t ON t.id = r.id WHERE t.title LIKE 'Ask Sam%'");
  const clocks = Object.fromEntries(Object.keys(JSON.parse(ask!.clocks) as object).map((f) => [f, april]));
  await w.sql.run('UPDATE records SET clocks = :clocks WHERE id = :id', { clocks: JSON.stringify(clocks), id: ask!.id });
}

const goals = async (layout: 'desktop' | 'phone', more: (w: Writer) => Promise<unknown> = async () => {}) => {
  writeFlow({ begun: true, step: 0, stepKey: 'goals' });
  const t = await renderScreen('plan', {
    layout,
    seed: async (w) => {
      await seed(w);
      await more(w);
    },
    presentation: 'flow',
    close: vi.fn(),
  });
  return t;
};
const idOf = async (t: Awaited<ReturnType<typeof goals>>, title: string) =>
  (await t.db.get<{ id: string }>('SELECT id FROM task WHERE title = :title', { title }))!.id;

describe.each(['desktop', 'phone'] as const)('The stretch Goals step with a goal backlog, on %s', (layout) => {
  it("opens the goal's counts to the backlog as a block after its projects, and its preview asks Keep or Delete of untouched tasks first", { timeout: 15000 }, async () => {
    const t = await goals(layout);
    const card = await screen.findByRole('region', { name: 'Learn to bake bread' }, { timeout: 5000 });
    await userEvent.click(within(card).getByRole('button', { name: /^1 project, \d tasks with no project, Learn to bake bread$/ }));
    const block = within(card).getByRole('button', { name: 'Open Learn to bake bread, No project' });
    expect(block).toHaveAccessibleDescription('2 tasks, 1h 20m, 1 untouched since Apr 2');
    expect(within(card).getByRole('button', { name: 'Open project Rye bread' }).compareDocumentPosition(block) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // A goal whose backlog is empty has nothing to open.
    expect(within(screen.getByRole('region', { name: 'Run a 10k' })).queryByRole('button', { name: /no project/i })).toBeNull();

    await userEvent.click(block);
    const sheet = await screen.findByRole('dialog', { name: 'Learn to bake bread, No project' });
    const untouched = within(sheet).getByRole('group', { name: 'Untouched since Apr 2' });
    // One text each, which VoiceOver reads whole: WebKit on iOS gives each text node an element. The heading, then the row's.
    expect(within(untouched).getAllByText('Untouched since Apr 2').map((el) => el.childNodes.length)).toEqual([1, 1]);
    expect(within(untouched).getByText('Ask Sam for his focaccia recipe')).toBeVisible();
    expect(within(sheet).getByText('Watch a shaping video')).toBeVisible();

    const ask = await idOf(t, 'Ask Sam for his focaccia recipe');
    await userEvent.click(within(untouched).getByRole('button', { name: 'Keep Ask Sam for his focaccia recipe' }));
    expect((await screen.findAllByText('Kept Ask Sam for his focaccia recipe.')).length).toBeGreaterThan(0);
    await waitFor(async () => expect((await getRecord(t.db, 'task', ask))?.kept_at).toBeTruthy());
    // Kept, it's touched again, so it leaves the untouched group.
    await waitFor(() => expect(within(sheet).queryByRole('group', { name: /Untouched/ })).toBeNull());
  });

  it('drops an untouched task, which stays in history, with Undo', { timeout: 15000 }, async () => {
    const t = await goals(layout);
    const card = await screen.findByRole('region', { name: 'Learn to bake bread' }, { timeout: 5000 });
    await userEvent.click(within(card).getByRole('button', { name: /^1 project, \d tasks with no project, Learn to bake bread$/ }));
    await userEvent.click(within(card).getByRole('button', { name: 'Open Learn to bake bread, No project' }));
    const sheet = await screen.findByRole('dialog', { name: 'Learn to bake bread, No project' });
    const ask = await idOf(t, 'Ask Sam for his focaccia recipe');
    await userEvent.click(within(sheet).getByRole('button', { name: 'Drop Ask Sam for his focaccia recipe' }));
    expect((await screen.findAllByText('Dropped Ask Sam for his focaccia recipe.')).length).toBeGreaterThan(0);
    await waitFor(async () => expect((await getRecord(t.db, 'task', ask))?.cancelled_at).toBeTruthy());
    expect((await getRecord(t.db, 'task', ask))?.deleted_at).toBeUndefined();
    await userEvent.click(await screen.findByRole('button', { name: 'Undo: Dropped Ask Sam for his focaccia recipe.' }));
    await waitFor(async () => expect((await getRecord(t.db, 'task', ask))?.cancelled_at).toBeNull());
  });

  it('makes a project from tasks ticked in the preview, none at first, under the Undo planning shows', { timeout: 15000 }, async () => {
    const t = await goals(layout);
    const card = await screen.findByRole('region', { name: 'Learn to bake bread' }, { timeout: 5000 });
    await userEvent.click(within(card).getByRole('button', { name: /^1 project, \d tasks with no project, Learn to bake bread$/ }));
    await userEvent.click(within(card).getByRole('button', { name: 'Open Learn to bake bread, No project' }));
    const sheet = await screen.findByRole('dialog', { name: 'Learn to bake bread, No project' });
    const toggle = within(sheet).getByRole('button', { name: 'Make a project from these' });
    await userEvent.click(toggle);
    // One button whose words change, so focus stays on it.
    expect(toggle).toHaveTextContent('Cancel');
    await waitFor(() => expect(toggle).toHaveFocus());
    const boxes = within(sheet).getAllByRole('checkbox');
    expect(boxes.map((b) => b.getAttribute('aria-label'))).toEqual(['Select Ask Sam for his focaccia recipe', 'Select Watch a shaping video']);
    for (const box of boxes) expect(box).not.toBeChecked();
    // Keep and Drop wait while selecting.
    expect(within(sheet).queryByRole('button', { name: /^Keep/ })).toBeNull();
    expect(within(sheet).getByText('0 selected')).toHaveAttribute('role', 'status');
    const make = within(sheet).getByRole('button', { name: 'Make a project' });
    expect(make).toBeDisabled();
    await userEvent.click(within(sheet).getByRole('checkbox', { name: 'Select Watch a shaping video' }));
    await userEvent.click(make);
    const form = screen.getByRole('form', { name: 'New project from 1 task' });
    // It ends with the stretch being planned, as + Project's does.
    expect(within(form).getByLabelText('Ends')).toHaveValue('2027-03-31');
    await userEvent.type(within(form).getByRole('textbox', { name: 'Name' }), 'Shaping{Enter}');
    // The preview closes, and focus goes to the new project's block in the goal's card.
    await waitFor(() => expect(screen.getByRole('button', { name: 'Open project Shaping' })).toHaveFocus());
    expect(screen.queryByRole('dialog', { name: 'Learn to bake bread, No project' })).toBeNull();
    const watch = await idOf(t, 'Watch a shaping video');
    const moved = await getRecord(t.db, 'task', watch);
    expect(await getRecord(t.db, 'project', moved!.project_id!)).toMatchObject({ title: 'Shaping', objective_id: 'g1', state: 'active', end: '2027-03-31' });
    expect((await getRecord(t.db, 'task', await idOf(t, 'Ask Sam for his focaccia recipe')))?.project_id).toBe('backlog:g1');

    await userEvent.click(await screen.findByRole('button', { name: 'Undo: Made Shaping with 1 task.' }));
    await waitFor(async () => expect((await getRecord(t.db, 'task', watch))?.project_id).toBe('backlog:g1'));
    expect((await getRecord(t.db, 'project', moved!.project_id!))?.deleted_at).toBeTruthy();
  });

  it("counts its Later tasks on the block, and its preview asks Bring back or Drop of those with no date, with Undo", { timeout: 15000 }, async () => {
    const october = fixedClock('2026-10-20T12:00:00Z');
    const t = await goals(layout, async (w) => {
      await addToBacklog(w, 'g1', { title: 'Take a sourdough class', estimate_min: 90, later_on: '2026-10-20', later_until: null }, october);
      // Comes back on its day, so the preview leaves it out, though the block counts it.
      await addToBacklog(w, 'g1', { title: 'Bake for the street party', estimate_min: 120, later_on: '2026-10-20', later_until: '2027-03-01' }, october);
    });
    const card = await screen.findByRole('region', { name: 'Learn to bake bread' }, { timeout: 5000 });
    await userEvent.click(within(card).getByRole('button', { name: /^1 project, \d tasks with no project, Learn to bake bread$/ }));
    const block = within(card).getByRole('button', { name: 'Open Learn to bake bread, No project' });
    expect(block).toHaveAccessibleDescription('4 tasks, 4h 50m, 2 Later, 1 untouched since Apr 2');

    await userEvent.click(block);
    const sheet = await screen.findByRole('dialog', { name: 'Learn to bake bread, No project' });
    const later = within(sheet).getByRole('group', { name: 'Later, no date' });
    expect(within(later).getByText('Take a sourdough class')).toBeVisible();
    expect(within(later).getByRole('button', { name: 'Drop Take a sourdough class' })).toBeVisible();
    expect(within(sheet).queryByText('Bake for the street party')).toBeNull();
    expect(within(within(sheet).getByRole('list', { name: 'The rest' })).getAllByRole('listitem').map((li) => li.firstChild?.textContent)).toEqual(['Watch a shaping video']);

    const id = await idOf(t, 'Take a sourdough class');
    await userEvent.click(within(later).getByRole('button', { name: 'Bring back Take a sourdough class' }));
    expect((await screen.findAllByText('Brought back Take a sourdough class.')).length).toBeGreaterThan(0);
    await waitFor(async () => expect((await getRecord(t.db, 'task', id))?.later_on).toBeNull());
    // Back, it's one of the rest.
    await waitFor(() => expect(within(sheet).queryByRole('group', { name: 'Later, no date' })).toBeNull());
    expect(within(sheet).getByText('Take a sourdough class')).toBeVisible();
    await userEvent.click(await screen.findByRole('button', { name: 'Undo: Brought back Take a sourdough class.' }));
    await waitFor(async () => expect((await getRecord(t.db, 'task', id))?.later_on).toBe('2026-10-20'));
  });
});
