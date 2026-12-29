// A project's Add task and a goal backlog's: Title is a search of the tasks you have, as Capture's field is
// (capture/TaskSearch.tsx), and picking one opens its popup over the form, which is still there when the popup closes.

import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { addToBacklog } from '../../../core/backlog';
import { fixedClock } from '../../../core/clock';
import { listRecords } from '../../../core/records';
import type { Writer } from '../../../core/records';
import { renderScreen } from '../../app/testing';
import { EST_STEPS } from '../../components/EstimateSlider';

afterEach(cleanup);

async function bread(w: Writer) {
  await w.create('objective', { title: 'Learn to bake bread', state: 'active' }, 'g1');
  await w.create('project', { objective_id: 'g1', title: 'Bake a sourdough loaf', state: 'active', start: '2026-10-01', end: '2026-12-15' }, 'p1');
  await w.create('milestone', { project_id: 'p1', title: 'Make a starter', due: '2026-11-25' }, 'm1');
  await w.create('task', { kind: 'project', project_id: 'p1', milestone_id: 'm1', title: 'Shape the dough', estimate_min: 60 }, 't1');
  await w.create('task', { kind: 'inbox', title: 'Shape notes from Sam' }, 'i1');
  await w.create('task', { kind: 'one_off', title: 'Shape the hedge' }, 'o1');
  await addToBacklog(w, 'g1', { title: 'Shape a batard', estimate_min: 30 }, fixedClock('2026-11-01T12:00:00Z'));
  await w.create('practice', { title: 'Shape up', target_min: 15, per: 'day', state: 'active' }, 'pr1');
}

const list = () => screen.getByRole('listbox', { name: 'A new task or one you have' });
const names = () => within(list()).getAllByRole('option').map((o) => o.getAttribute('aria-label'));
const groups = () => within(list()).getAllByRole('group').map((g) => g.getAttribute('aria-label'));
const lit = () => within(list()).getAllByRole('option').find((o) => o.getAttribute('aria-selected') === 'true');

describe.each(['desktop', 'phone'] as const)("a project's Add task on %s", (layout) => {
  const open = async () => {
    const t = await renderScreen('plan', { layout, seed: bread, params: { project: 'p1' } });
    await userEvent.click(await screen.findByRole('button', { name: 'Add task to Make a starter' }));
    const editor = screen.getByRole('dialog', { name: 'Add task' });
    return { t, editor, title: within(editor).getByRole('combobox', { name: 'Title' }) };
  };

  it('lists the tasks you have as you type, its own project first and practices last, with the new task lit', async () => {
    const { title } = await open();
    expect(title).toHaveAttribute('aria-expanded', 'false');
    await userEvent.type(title, 'shape');
    await waitFor(() => expect(groups()).toEqual(['Bake a sourdough loaf · This stretch', 'Inbox', 'One offs', 'Learn to bake bread, No project', 'Practices']));
    expect(names()).toEqual([
      'New task: shape',
      'Shape the dough, Bake a sourdough loaf, This stretch, Project · 1h',
      'Shape notes from Sam, Inbox',
      'Shape the hedge, One off',
      'Shape a batard, Learn to bake bread, No project, 30m',
      'Shape up, Practice, 15m every day, any time',
    ]);
    expect(title).toHaveAttribute('aria-expanded', 'true');
    expect(title).toHaveAttribute('aria-activedescendant', lit()!.id);
    expect(lit()).toHaveAccessibleName('New task: shape');
    expect(await screen.findByText('5 matches')).toBeInTheDocument();
  });

  it('marks the form and its sheet while the list shows, for the phone to put it in place of the fields', async () => {
    const { editor, title } = await open();
    const marked = () => [...document.querySelectorAll('[data-finding]')];
    expect(marked()).toEqual([]);
    await userEvent.type(title, 'shape');
    await waitFor(() => expect(list()).toBeInTheDocument());
    expect(marked()).toEqual([...(editor.matches('.sheet') ? [editor] : []), title.closest('form')]);
    await userEvent.type(title, 'less');
    await waitFor(() => expect(screen.queryByRole('listbox', { name: 'A new task or one you have' })).toBeNull());
    expect(marked()).toEqual([]);
  });

  it('opens a task you pick in its popup over the form, its place first in Belongs to, and closing it comes back to Title', async () => {
    const { t, editor, title } = await open();
    await userEvent.type(title, 'notes');
    await userEvent.click(await screen.findByRole('option', { name: 'Shape notes from Sam, Inbox' }));
    await waitFor(() => expect(t.nav().overlay).toEqual({ area: 'task', params: { task: 'i1', here: 'm:m1' } }));
    const popup = await screen.findByRole('dialog', { name: 'Shape notes from Sam' });
    // The form stays under it, its list too, with the task's row lit; on phone its sheet is inert.
    expect(editor).toBeInTheDocument();
    expect(lit()).toHaveAccessibleName('Shape notes from Sam, Inbox');
    if (layout === 'phone') expect(editor).toHaveAttribute('inert');
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(popup).not.toBeInTheDocument());
    await waitFor(() => expect(title).toHaveFocus());
    expect(editor).not.toHaveAttribute('inert');
    expect(title).toHaveValue('notes');
    expect([(title as HTMLInputElement).selectionStart, (title as HTMLInputElement).selectionEnd]).toEqual([5, 5]);
    expect(lit()).toHaveAccessibleName('New task: notes');
    expect(await listRecords(t.db, 'task')).toHaveLength(4);
  });

  it('saving the popup comes back to the form with the change in the list, and Enter then adds the new task', async () => {
    const { t, editor, title } = await open();
    await userEvent.type(title, 'dough');
    await screen.findByRole('listbox');
    await userEvent.keyboard('{ArrowDown}');
    expect(lit()).toHaveAccessibleName('Shape the dough, Bake a sourdough loaf, This stretch, Project · 1h');
    await userEvent.keyboard('{Enter}');
    const popup = await screen.findByRole('dialog', { name: 'Shape the dough' });
    fireEvent.change(within(popup).getByRole('slider', { name: 'Time estimate' }), { target: { value: String(EST_STEPS.indexOf(120)) } });
    await userEvent.click(within(popup).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(popup).not.toBeInTheDocument());
    await waitFor(() => expect(title).toHaveFocus());
    expect(await within(list()).findByRole('option', { name: 'Shape the dough, Bake a sourdough loaf, This stretch, Project · 2h' })).toBeInTheDocument();
    expect(editor).toBeInTheDocument();
    await userEvent.keyboard('{Enter}');
    await waitFor(async () => expect((await listRecords(t.db, 'task')).filter((x) => x.title === 'dough')).toMatchObject([{ project_id: 'p1', milestone_id: 'm1' }]));
  });

  it('scrolls the list into view whole as it opens, and again as it grows, such as when open tasks arrive after a practice', async () => {
    // jsdom draws nothing, so has no scrollIntoView of its own.
    const scrolled = vi.fn();
    Element.prototype.scrollIntoView = scrolled;
    try {
      const { title } = await open();
      await userEvent.type(title, 'shape u');
      await waitFor(() => expect(names()).toEqual(['New task: shape u', 'Shape up, Practice, 15m every day, any time']));
      const onList = () => scrolled.mock.contexts.filter((el) => el === list()).length;
      await waitFor(() => expect(onList()).toBeGreaterThan(0));
      const once = onList();
      await userEvent.type(title, '{Backspace}{Backspace}');
      await waitFor(() => expect(names()).toHaveLength(6));
      await waitFor(() => expect(onList()).toBeGreaterThan(once));
    } finally {
      delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView;
    }
  });

  it('Esc closes the list before the form, a key opens it again, and with nothing to match there is no list', async () => {
    const { editor, title } = await open();
    await userEvent.type(title, 'shape');
    await screen.findByRole('listbox');
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(title).toHaveAttribute('aria-expanded', 'false');
    expect(editor).toBeInTheDocument();
    await userEvent.type(title, ' t');
    expect(await screen.findByRole('listbox')).toBeInTheDocument();
    await userEvent.type(title, 'he oven');
    await waitFor(() => expect(screen.queryByRole('listbox')).toBeNull());
  });
});

describe("a goal backlog's Add task", () => {
  it('lists its backlog first, and picking a task opens its popup with the backlog first in Belongs to', async () => {
    const t = await renderScreen('plan', { seed: bread, params: { show: 'g1' } });
    await userEvent.click(await screen.findByRole('button', { name: /^No project, / }));
    await userEvent.click(screen.getByRole('button', { name: 'Add task to Learn to bake bread, No project' }));
    const editor = await screen.findByRole('dialog', { name: 'Add task to Learn to bake bread, No project' });
    await userEvent.type(within(editor).getByRole('combobox', { name: 'Title' }), 'shape');
    await waitFor(() => expect(groups()).toEqual(['Learn to bake bread, No project', 'Inbox', 'One offs', 'Bake a sourdough loaf · This stretch', 'Practices']));
    await userEvent.click(within(list()).getByRole('option', { name: 'Shape the hedge, One off' }));
    await waitFor(() => expect(t.nav().overlay).toEqual({ area: 'task', params: { task: 'o1', here: 'b:g1' } }));
    expect(await screen.findByRole('dialog', { name: 'Shape the hedge' })).toBeVisible();
    expect(editor).toBeInTheDocument();
  });
});
