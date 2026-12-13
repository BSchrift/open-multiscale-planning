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
  await w.create('project', { objective_id: 'g1', title: 'Learn to bake bread, Backlog', state: 'active', start: '2026-10-01', end: '2027-03-31' }, 'backlog:g1');
  await w.create('task', { kind: 'project', project_id: 'backlog:g1', title: 'Watch a shaping video', order: 1 }, 'b1');
  await w.create('task', { kind: 'inbox', title: 'Buy a banneton', order: 1 }, 'i1');
  await w.create('task', { kind: 'inbox', title: 'Get a bike fit', order: 2 }, 'i2');
  await w.create('task', { kind: 'inbox', title: 'Book a dentist check-up', order: 3 }, 'i3');
}

const open = (layout: 'desktop' | 'phone' = 'desktop') => renderScreen('process', { layout, seed, presentation: 'overlay' });
const card = () => screen.getByRole('dialog', { name: 'Process Inbox' });
const title = () => screen.getByRole('heading', { level: 1 });
const keysOn = () => localStorage.setItem('multiscale.processKeys', 'true');
/** A goal's backlog, from the foot of the place list: under the field on desktop, in its sheet on phone. */
const fromList = async (layout: 'desktop' | 'phone' = 'desktop') => {
  if (layout === 'phone') await userEvent.click(within(card()).getByRole('button', { name: 'Where it goes: Search projects or One offs' }));
  else await userEvent.click(screen.getByRole('combobox', { name: 'Where it goes' }));
  await userEvent.click(screen.getByRole('option', { name: "A goal's backlog…" }));
};

describe('Process into a goal backlog, desktop', () => {
  it("B swaps the picker for the goals, and a goal's number adds the item to its backlog, last, with Undo", { timeout: 15000 }, async () => {
    keysOn();
    const t = await open();
    await screen.findByRole('heading', { name: 'Buy a banneton', level: 1 }, { timeout: 5000 });
    fireEvent.keyDown(title(), { key: 'b', code: 'KeyB' });
    const chooser = within(card()).getByRole('group', { name: "Which goal's backlog?" });
    expect(screen.queryByRole('combobox', { name: 'Where it goes' })).toBeNull();
    const goals = within(chooser).getAllByRole('button', { name: /backlog for/ });
    expect(goals.map((b) => b.getAttribute('aria-label'))).toEqual(['Add to the backlog for Learn to bake bread, 1 task', 'Add to the backlog for Stay fit, No tasks yet']);
    expect(goals[0]).toHaveAttribute('aria-keyshortcuts', '1 Alt+1');
    await waitFor(() => expect(goals[0]).toHaveFocus());
    fireEvent.keyDown(goals[0]!, { key: '1', code: 'Digit1' });
    expect(await screen.findByRole('heading', { name: 'Get a bike fit', level: 1 })).toBeInTheDocument();
    expect(await screen.findByText('Added Buy a banneton to the backlog for Learn to bake bread.')).toBeInTheDocument();
    expect(await getRecord(t.db, 'task', 'i1')).toMatchObject({ kind: 'project', project_id: 'backlog:g1', milestone_id: null });
    // Back on the picker for the next item.
    expect(screen.getByRole('combobox', { name: 'Where it goes' })).toBeInTheDocument();
    await userEvent.click(within(card()).getByRole('button', { name: /^Undo/ }));
    await waitFor(async () => expect((await getRecord(t.db, 'task', 'i1'))?.kind).toBe('inbox'));
  });

  it("makes a backlog for a goal with none, from the list's foot, and Back or Esc puts the picker back with focus in it", async () => {
    const t = await open();
    await screen.findByRole('heading', { name: 'Buy a banneton', level: 1 }, { timeout: 5000 });
    const field = () => screen.getByRole('combobox', { name: 'Where it goes' });
    await fromList();
    await userEvent.click(within(card()).getByRole('button', { name: /^Back/ }));
    await waitFor(() => expect(field()).toHaveFocus());
    await fromList();
    fireEvent.keyDown(within(card()).getByRole('group', { name: "Which goal's backlog?" }), { key: 'Escape' });
    await waitFor(() => expect(field()).toHaveFocus());
    expect(screen.getByRole('dialog', { name: 'Process Inbox' })).toBeInTheDocument();
    // An item with no date has nothing to lose there, so nothing is said.
    await fromList();
    expect(within(card()).queryByText(/comes off/)).toBeNull();
    await userEvent.click(within(card()).getByRole('button', { name: 'Add to the backlog for Stay fit, No tasks yet' }));
    await screen.findByText('Added Buy a banneton to the backlog for Stay fit.');
    expect(await getRecord(t.db, 'project', 'backlog:g2')).toMatchObject({ objective_id: 'g2', state: 'active' });
  });
});

describe('Process into a goal backlog, phone', () => {
  it("A goal's backlog opens a sheet of goals; the repeat for the same goal starts on it", async () => {
    const t = await open('phone');
    await screen.findByRole('heading', { name: 'Buy a banneton', level: 1 }, { timeout: 5000 });
    await fromList('phone');
    let sheet = await screen.findByRole('dialog', { name: "Which goal's backlog?" });
    // Nothing chosen yet, so the button says what's needed rather than doing nothing.
    expect(within(sheet).getByRole('button', { name: 'Choose a goal first' })).toBeDisabled();
    await userEvent.click(within(sheet).getByRole('button', { name: /^Learn to bake bread/ }));
    expect(within(sheet).getByRole('button', { name: /^Learn to bake bread/ })).toHaveAttribute('aria-pressed', 'true');
    await userEvent.click(within(sheet).getByRole('button', { name: 'Add to the backlog for Learn to bake bread' }));
    expect(await screen.findByRole('heading', { name: 'Get a bike fit', level: 1 })).toBeInTheDocument();
    expect((await getRecord(t.db, 'task', 'i1'))?.project_id).toBe('backlog:g1');

    // The last goal used starts chosen: the list's row, then Add.
    await fromList('phone');
    sheet = await screen.findByRole('dialog', { name: "Which goal's backlog?" });
    await userEvent.click(within(sheet).getByRole('button', { name: 'Add to the backlog for Learn to bake bread' }));
    expect(await screen.findByRole('heading', { name: 'Book a dentist check-up', level: 1 })).toBeInTheDocument();
    expect((await getRecord(t.db, 'task', 'i2'))?.project_id).toBe('backlog:g1');
  });
});

describe.each(['desktop', 'phone'] as const)('Process into a goal backlog, an item with a date, on %s', (layout) => {
  it('says before a goal is picked that its date comes off, as backlog tasks have none', async () => {
    await renderScreen('process', {
      layout,
      presentation: 'overlay',
      seed: async (w) => {
        await seed(w);
        await w.set('task', 'i1', { schedule: { type: 'once', from: '2026-11-05', to: null }, next_due: '2026-11-05' });
      },
    });
    await screen.findByRole('heading', { name: 'Buy a banneton', level: 1 }, { timeout: 5000 });
    await fromList(layout);
    const chooser = layout === 'phone' ? await screen.findByRole('dialog', { name: "Which goal's backlog?" }) : within(card()).getByRole('group', { name: "Which goal's backlog?" });
    expect(within(chooser).getByText('Its date, Nov 5, comes off.')).toBeInTheDocument();
    // Said too: with the sheet on phone, and with each goal on desktop, where focus goes straight to the first.
    if (layout === 'phone') expect(chooser).toHaveAccessibleDescription('Its date, Nov 5, comes off.');
    else for (const goal of within(chooser).getAllByRole('button', { name: /^Add to the backlog for / })) expect(goal).toHaveAccessibleDescription('Its date, Nov 5, comes off.');
  });
});
