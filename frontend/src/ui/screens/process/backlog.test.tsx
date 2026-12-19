import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { getRecord } from '../../../core/records';
import type { Writer } from '../../../core/records';
import { renderScreen } from '../../app/testing';

afterEach(() => {
  cleanup();
  localStorage.clear();
});

// The harness clock is Monday Nov 2, 2pm in Chicago.
async function seed(w: Writer) {
  await w.create('objective', { title: 'Learn to bake bread', state: 'active', order: 1 }, 'g1');
  await w.create('objective', { title: 'Stay fit', state: 'active', order: 2 }, 'g2');
  await w.create('objective', { title: 'Old goal', state: 'archived' }, 'g3');
  await w.create('project', { objective_id: 'g1', title: 'Learn to bake bread, No project', state: 'active', start: '2026-10-01', end: '2027-03-31' }, 'backlog:g1');
  await w.create('task', { kind: 'project', project_id: 'backlog:g1', title: 'Watch a shaping video', order: 1 }, 'b1');
  await w.create('task', { kind: 'inbox', title: 'Buy a banneton', order: 1 }, 'i1');
  await w.create('task', { kind: 'inbox', title: 'Get a bike fit', order: 2 }, 'i2');
  await w.create('task', { kind: 'inbox', title: 'Book a dentist check-up', order: 3 }, 'i3');
}

const open = (layout: 'desktop' | 'phone' = 'desktop') => renderScreen('process', { layout, seed, presentation: 'overlay' });
const card = () => screen.getByRole('dialog', { name: 'Process Inbox' });
const title = () => screen.getByRole('heading', { level: 1 });
const keysOn = () => localStorage.setItem('multiscale.processKeys', 'true');
/** The goals in place of the picker, from Option B on desktop. */
const fromKey = () => fireEvent.keyDown(title(), { key: '∫', code: 'KeyB', altKey: true });
/** The place list: under the field on desktop, in its sheet on phone. */
const openList = async (layout: 'desktop' | 'phone') => {
  if (layout === 'phone') await userEvent.click(within(card()).getByRole('button', { name: 'Where it goes: Search projects or One offs' }));
  else await userEvent.click(screen.getByRole('combobox', { name: 'Where it goes' }));
};

describe('Process into a goal backlog, desktop', () => {
  it("B swaps the picker for the goals, and a goal's number adds the item to its backlog, last, with Undo", { timeout: 15000 }, async () => {
    keysOn();
    const t = await open();
    await screen.findByRole('heading', { name: 'Buy a banneton', level: 1 }, { timeout: 5000 });
    fireEvent.keyDown(title(), { key: 'b', code: 'KeyB' });
    const chooser = within(card()).getByRole('group', { name: 'Which goal?' });
    expect(screen.queryByRole('combobox', { name: 'Where it goes' })).toBeNull();
    const goals = within(chooser).getAllByRole('button', { name: /^Add to / });
    expect(goals.map((b) => b.getAttribute('aria-label'))).toEqual(['Add to Learn to bake bread, 1 task with no project', 'Add to Stay fit, 0 tasks with no project']);
    expect(goals[0]).toHaveAttribute('aria-keyshortcuts', '1 Alt+1');
    await waitFor(() => expect(goals[0]).toHaveFocus());
    fireEvent.keyDown(goals[0]!, { key: '1', code: 'Digit1' });
    expect(await screen.findByRole('heading', { name: 'Get a bike fit', level: 1 })).toBeInTheDocument();
    expect(await screen.findByText('Added Buy a banneton to Learn to bake bread, No project.')).toBeInTheDocument();
    expect(await getRecord(t.db, 'task', 'i1')).toMatchObject({ kind: 'project', project_id: 'backlog:g1', milestone_id: null });
    // Back on the picker for the next item.
    expect(screen.getByRole('combobox', { name: 'Where it goes' })).toBeInTheDocument();
    await userEvent.click(within(card()).getByRole('button', { name: /^Undo/ }));
    await waitFor(async () => expect((await getRecord(t.db, 'task', 'i1'))?.kind).toBe('inbox'));
  });

  it('makes a backlog for a goal with none, from Option B, and Back or Esc puts the picker back with focus in it', async () => {
    const t = await open();
    await screen.findByRole('heading', { name: 'Buy a banneton', level: 1 }, { timeout: 5000 });
    const field = () => screen.getByRole('combobox', { name: 'Where it goes' });
    fromKey();
    await userEvent.click(within(card()).getByRole('button', { name: /^Back/ }));
    await waitFor(() => expect(field()).toHaveFocus());
    fromKey();
    fireEvent.keyDown(within(card()).getByRole('group', { name: 'Which goal?' }), { key: 'Escape' });
    await waitFor(() => expect(field()).toHaveFocus());
    expect(screen.getByRole('dialog', { name: 'Process Inbox' })).toBeInTheDocument();
    // An item with no date has nothing to lose there, so nothing is said.
    fromKey();
    expect(within(card()).queryByText(/comes off/)).toBeNull();
    await userEvent.click(within(card()).getByRole('button', { name: 'Add to Stay fit, 0 tasks with no project' }));
    await screen.findByText('Added Buy a banneton to Stay fit, No project.');
    expect(await getRecord(t.db, 'project', 'backlog:g2')).toMatchObject({ objective_id: 'g2', state: 'active' });
  });
});

describe.each(['desktop', 'phone'] as const)("A goal's own list in the place list, on %s", (layout) => {
  it('shows once under its goal, for every goal still going, and adds the item there at once', async () => {
    const t = await open(layout);
    await screen.findByRole('heading', { name: 'Buy a banneton', level: 1 }, { timeout: 5000 });
    await openList(layout);
    expect(screen.getAllByRole('option', { name: /^No project, / }).map((o) => o.getAttribute('aria-label'))).toEqual(['No project, Learn to bake bread', 'No project, Stay fit']);
    expect(within(screen.getByRole('group', { name: 'Stay fit' })).getByRole('option', { name: 'No project, Stay fit' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('option', { name: 'No project, Learn to bake bread' }));
    expect(await screen.findByRole('heading', { name: 'Get a bike fit', level: 1 })).toBeInTheDocument();
    expect((await getRecord(t.db, 'task', 'i1'))?.project_id).toBe('backlog:g1');
    await screen.findByText('Added Buy a banneton to Learn to bake bread, No project.');
  });
});

describe.each(['desktop', 'phone'] as const)('Process into a goal backlog, an item with a date, on %s', (layout) => {
  it("says on each goal's own list, before one is picked, that its date comes off, as backlog tasks have none", async () => {
    await renderScreen('process', {
      layout,
      presentation: 'overlay',
      seed: async (w) => {
        await seed(w);
        await w.set('task', 'i1', { schedule: { type: 'once', from: '2026-11-05', to: null }, next_due: '2026-11-05' });
      },
    });
    await screen.findByRole('heading', { name: 'Buy a banneton', level: 1 }, { timeout: 5000 });
    // On each goal's own list in the place list, shown and said.
    await openList(layout);
    for (const own of screen.getAllByRole('option', { name: /^No project, / })) {
      expect(own).toHaveAccessibleDescription('Its date, Nov 5, comes off.');
      expect(own).toHaveTextContent('Its date, Nov 5, comes off.');
    }
    if (layout === 'phone') return;
    // And with each goal of B's chooser on desktop, where focus goes straight to the first.
    await userEvent.keyboard('{Escape}');
    fromKey();
    const chooser = within(card()).getByRole('group', { name: 'Which goal?' });
    expect(within(chooser).getByText('Its date, Nov 5, comes off.')).toBeInTheDocument();
    for (const goal of within(chooser).getAllByRole('button', { name: /^Add to / })) expect(goal).toHaveAccessibleDescription('Its date, Nov 5, comes off.');
  });
});
