// Tags typed in a task's title, wherever one is typed: each form that adds a task, and the two places one is renamed. The
// rules are Capture's own (capture/tags.test.tsx); here each place is checked to follow them, and to keep its own keys.

import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getRecord, listRecords } from '../../core/records';
import type { Writer } from '../../core/records';
import { renderScreen } from '../app/testing';
import type { Harness } from '../app/testing';
import type { Layout } from '../app/registry';
import { openPlanning, seedWeek } from './planning/testing';
import { filtered, pills } from './tags-testing';

beforeEach(() => localStorage.setItem('multiscale.processRuns', '3'));
afterEach(() => {
  cleanup();
  localStorage.clear();
});

async function seed(w: Writer) {
  await seedWeek(w);
  await w.create('objective', { title: 'Bake for friends', state: 'active' }, 'g1');
  // Tags someone has.
  await w.create('memo', { title: 'Shops on the high street', tags: ['errands', 'home'] });
}

interface Place {
  name: string;
  /** Opens the form and resolves to what holds its title field, and what the field is called. */
  open(layout: Layout): Promise<{ t: Harness; form: HTMLElement; label: string }>;
}

const addIn = async (t: Harness, layout: Layout, inPlace: () => Promise<HTMLElement>, item: string) => {
  if (layout === 'desktop') return userEvent.click(await inPlace());
  await userEvent.click(await screen.findByRole('button', { name: 'Add a task, one off, milestone or project' }));
  await userEvent.click(within(screen.getByRole('dialog', { name: 'Add' })).getByRole('button', { name: item }));
};

const places: Place[] = [
  {
    name: "a project's Add task",
    async open(layout) {
      const t = await renderScreen('plan', { layout, seed, params: { project: 'report' } });
      await userEvent.click((await screen.findAllByRole('button', { name: 'Add task' })).at(-1)!);
      return { t, form: await screen.findByRole('dialog', { name: 'Add task' }), label: 'Title' };
    },
  },
  {
    name: "a milestone's Add task",
    async open(layout) {
      const t = await renderScreen('plan', { layout, seed, params: { project: 'report' } });
      await userEvent.click(await screen.findByRole('button', { name: 'Add task to Gather notes' }));
      return { t, form: await screen.findByRole('dialog', { name: 'Add task' }), label: 'Title' };
    },
  },
  {
    name: "a goal backlog's Add task",
    async open(layout) {
      const t = await renderScreen('plan', { layout, seed, params: { backlog: 'g1' } });
      await userEvent.click(await screen.findByRole('button', { name: 'Add task to Bake for friends, No project' }));
      return { t, form: await screen.findByRole('dialog', { name: 'Add task to Bake for friends, No project' }), label: 'Title' };
    },
  },
  {
    name: "One offs' Add one off",
    async open(layout) {
      const t = await renderScreen('oneoffs', { layout, seed });
      if (layout === 'phone') await userEvent.click(await screen.findByRole('button', { name: 'Add one off' }));
      return { t, form: await screen.findByRole('form', { name: 'Add a one off' }), label: 'Title' };
    },
  },
  {
    name: "Pick's Add task",
    async open(layout) {
      const t = await openPlanning({ step: 1, layout, seed });
      const inPlace = async () => within(await screen.findByRole('region', { name: 'Write the report' })).getByRole('button', { name: 'Add task to Write the report' });
      await addIn(t, layout, inPlace, 'Task in Write the report');
      return { t, form: await screen.findByRole('form', { name: 'New task in Write the report' }), label: 'Title' };
    },
  },
  {
    name: "Pick's Add one off",
    async open(layout) {
      const t = await openPlanning({ step: 1, layout, seed });
      await addIn(t, layout, () => screen.findByRole('button', { name: 'Add one off' }), 'One off');
      return { t, form: await screen.findByRole('form', { name: 'Add a one off' }), label: 'Title' };
    },
  },
  {
    name: "Done's Add something you did",
    async open(layout) {
      const t = await renderScreen('done', { layout, seed });
      await userEvent.click(await screen.findByRole('button', { name: 'Add something you did' }));
      return { t, form: screen.getByRole('form', { name: 'Add something you did' }), label: 'What you did' };
    },
  },
];

const fills = (el: Element) => [...el.querySelectorAll('.tagfillslayer .tagfill')].map((f) => f.textContent);
const options = () => within(screen.getByRole('listbox', { name: 'Tags' })).getAllByRole('option');
/** What was added under a title that starts so, once it's saved. */
const added = async (t: Harness, start: string) => {
  let found: { title: string; tags: unknown } | undefined;
  await waitFor(async () => {
    const task = (await listRecords(t.db, 'task')).find((x) => x.title.startsWith(start));
    expect(task).toBeTruthy();
    found = { title: task!.title, tags: task!.tags ?? null };
  });
  return found;
};

describe.each(places)('tags typed in the title from $name', (place) => {
  describe.each(['desktop', 'phone'] as const)('on %s', (layout) => {
    it('become tags as they do in Capture, with the title saved without the ones at its end', async () => {
      const { t, form, label } = await place.open(layout);
      const field = within(form).getByLabelText(label);
      await userEvent.type(field, 'Order rye flour #errands');
      await waitFor(() => expect(fills(form)).toEqual(['#errands']));
      expect(within(form).getByText('Saves as “Order rye flour”')).toBeInTheDocument();
      expect(field).toHaveAccessibleDescription('Saves as Order rye flour, tags: errands');
      expect(options().map((o) => o.getAttribute('aria-label'))).toEqual(['#errands, 1 item']);
      // Nothing is lit, so Enter is the form's, which adds it.
      await userEvent.keyboard('{Enter}');
      expect(await added(t, 'Order rye flour')).toEqual({ title: 'Order rye flour', tags: ['errands'] });
    });
  });

  it('are picked from the list with ↓ and Enter, or made with New tag, before Enter adds the task', async () => {
    const { t, form, label } = await place.open('desktop');
    const field = within(form).getByLabelText(label);
    await userEvent.type(field, 'Order rye flour #h{ArrowDown}');
    expect(options()[0]).toHaveAttribute('aria-selected', 'true');
    expect(field).toHaveAttribute('aria-activedescendant', options()[0]!.id);
    await userEvent.keyboard('{Enter}');
    await waitFor(() => expect(field).toHaveValue('Order rye flour #home '));
    expect(screen.queryByRole('listbox', { name: 'Tags' })).toBeNull();
    await userEvent.type(field, '#baking');
    await userEvent.click(screen.getByRole('option', { name: 'New tag #baking' }));
    await waitFor(() => expect(field).toHaveValue('Order rye flour #home #baking '));
    expect(field).toHaveFocus();
    expect((await listRecords(t.db, 'task')).filter((x) => x.title.startsWith('Order'))).toEqual([]);
    await userEvent.keyboard('{Enter}');
    expect(await added(t, 'Order rye flour')).toEqual({ title: 'Order rye flour', tags: ['home', 'baking'] });
  });

  it("aren't a # that Capture leaves as text", async () => {
    const { t, form, label } = await place.open('desktop');
    await userEvent.type(within(form).getByLabelText(label), 'Fix issue #123 in the C# notes for #standup{Enter}');
    expect(await added(t, 'Fix issue')).toEqual({ title: 'Fix issue #123 in the C# notes for #standup', tags: null });
  });

  it('list on Esc closes first, and Tab goes on to the next field', async () => {
    const { form, label } = await place.open('desktop');
    const field = within(form).getByLabelText(label);
    await userEvent.type(field, 'Order rye flour #h');
    expect(options()).toHaveLength(2);
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('listbox', { name: 'Tags' })).toBeNull();
    expect(form).toBeInTheDocument();
    expect(field).toHaveValue('Order rye flour #h');
    await userEvent.type(field, 'o');
    expect(options()).toHaveLength(2);
    await userEvent.tab();
    expect(field).not.toHaveFocus();
    expect(field).toHaveValue('Order rye flour #ho');
    expect(screen.queryByRole('listbox', { name: 'Tags' })).toBeNull();
  });

  it("don't save on their own, with no name", async () => {
    const { t, form, label } = await place.open('desktop');
    const before = (await listRecords(t.db, 'task')).length;
    await userEvent.type(within(form).getByLabelText(label), '#errands{Enter}');
    expect(within(form).getByText('Give it a name as well as its tags.')).toBeInTheDocument();
    expect((await listRecords(t.db, 'task')).length).toBe(before);
  });
});

it('Add something you did keeps the filter’s tag beside the ones typed', async () => {
  filtered({ tags: ['home'], match: 'any' });
  const t = await renderScreen('done', { seed });
  await userEvent.click(await screen.findByRole('button', { name: 'Add something you did' }));
  const form = screen.getByRole('form', { name: 'Add something you did' });
  expect(pills(form)).toEqual(['#home']);
  await userEvent.type(within(form).getByLabelText('What you did'), 'Posted the parcel #errands');
  await waitFor(() => expect(pills(form)).toEqual(expect.arrayContaining(['#errands', '#home'])));
  await userEvent.keyboard('{Enter}');
  expect(await added(t, 'Posted')).toEqual({ title: 'Posted the parcel', tags: ['errands', 'home'] });
});

/** A task renamed: in its popup, and on Process's card. */
const renames = [
  {
    name: 'in its popup',
    async open(layout: Layout) {
      const t = await renderScreen('task', { layout, seed: inbox, presentation: 'overlay', params: { task: 'i1' }, close: vi.fn() });
      const popup = await screen.findByRole('dialog', { name: 'Call the bank' });
      await userEvent.click(within(popup).getByRole('button', { name: 'Rename Call the bank' }));
      return { t, form: popup, field: within(popup).getByLabelText('Name'), undo: () => userEvent.click(screen.getByRole('button', { name: 'Undo' })) };
    },
  },
  {
    name: "on Process's card",
    async open(layout: Layout) {
      const t = await renderScreen('process', { layout, seed: inbox, presentation: 'overlay' });
      await userEvent.click(within(await screen.findByRole('heading', { level: 1, name: /Call the bank/ })).getByRole('button'));
      const form = screen.getByRole('form', { name: 'Edit title' });
      return { t, form, field: within(form).getByLabelText('Title'), undo: () => userEvent.click(within(screen.getByRole('dialog', { name: 'Process Inbox' })).getByRole('button', { name: /^(Undo|Back)/ })) };
    },
  },
];

async function inbox(w: Writer) {
  await w.create('memo', { title: 'Shops on the high street', tags: ['errands', 'home'] });
  await w.create('task', { kind: 'inbox', title: 'Call the bank', tags: ['calls'] }, 'i1');
  await w.create('task', { kind: 'inbox', title: 'Read about #errands' }, 'i2');
}

describe.each(renames)('tags typed as a task is renamed $name', (place) => {
  describe.each(['desktop', 'phone'] as const)('on %s', (layout) => {
    it('are added to the ones it has, and Undo puts back its title and its tags together', async () => {
      const { t, form, field, undo } = await place.open(layout);
      const task = () => getRecord(t.db, 'task', 'i1');
      await userEvent.clear(field);
      await userEvent.type(field, 'Ring the bank #errands');
      await waitFor(() => expect(fills(form)).toEqual(['#errands']));
      expect(within(form).getByText('Saves as “Ring the bank”')).toBeInTheDocument();
      await userEvent.keyboard('{Enter}');
      await waitFor(async () => expect(await task()).toMatchObject({ title: 'Ring the bank', tags: ['calls', 'errands'] }));
      await undo();
      await waitFor(async () => expect(await task()).toMatchObject({ title: 'Call the bank', tags: ['calls'] }));
    });
  });

  it('can be all that changes, and a plain new title leaves its tags as they are', async () => {
    const { t, field } = await place.open('desktop');
    await userEvent.type(field, '{End} #home{ArrowDown}{Enter}');
    await waitFor(() => expect(field).toHaveValue('Call the bank #home '));
    await userEvent.keyboard('{Enter}');
    await waitFor(async () => expect(await getRecord(t.db, 'task', 'i1')).toMatchObject({ title: 'Call the bank', tags: ['calls', 'home'] }));
  });

  it('leave its tags alone when the title has none', async () => {
    const { t, field } = await place.open('desktop');
    await userEvent.type(field, '{End} today{Enter}');
    await waitFor(async () => expect(await getRecord(t.db, 'task', 'i1')).toMatchObject({ title: 'Call the bank today', tags: ['calls'] }));
  });
});

it('a #word already in a title stays text until the title is typed in', async () => {
  const close = vi.fn();
  const t = await renderScreen('task', { seed: inbox, presentation: 'overlay', params: { task: 'i2' }, close });
  const popup = await screen.findByRole('dialog', { name: 'Read about #errands' });
  await userEvent.click(within(popup).getByRole('button', { name: /^Rename/ }));
  const field = within(popup).getByLabelText('Name');
  await userEvent.click(field);
  expect(fills(popup)).toEqual([]);
  await userEvent.click(within(popup).getByRole('button', { name: 'Save' }));
  expect(close).toHaveBeenCalled();
  expect(await getRecord(t.db, 'task', 'i2')).toMatchObject({ title: 'Read about #errands' });
  expect((await getRecord(t.db, 'task', 'i2'))!.tags ?? null).toBeNull();
});

it('tags this app can’t read are never written over: a #word typed in that title stays text', async () => {
  const sealed = 'ciphertext' as unknown as string[];
  const t = await renderScreen('task', {
    seed: async (w) => {
      await inbox(w);
      await w.set('task', 'i1', { tags: sealed });
    },
    presentation: 'overlay',
    params: { task: 'i1' },
    close: vi.fn(),
  });
  const popup = await screen.findByRole('dialog', { name: 'Call the bank' });
  await userEvent.click(within(popup).getByRole('button', { name: 'Rename Call the bank' }));
  await userEvent.type(within(popup).getByLabelText('Name'), '{End} #home{Enter}');
  await waitFor(async () => expect(await getRecord(t.db, 'task', 'i1')).toMatchObject({ title: 'Call the bank #home', tags: sealed }));
});
