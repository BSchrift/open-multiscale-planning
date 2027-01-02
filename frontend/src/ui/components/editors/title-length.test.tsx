import { protocol } from '@multiscale/config';
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { MAX_TITLE } from '../../../core/captureTitle';
import { getRecord } from '../../../core/records';
import type { Writer } from '../../../core/records';
import { longText } from '../../../test/fuzz';
import { renderScreen } from '../../app/testing';
import type { Harness } from '../../app/testing';

afterEach(cleanup);

// The one paste every title field gets: far past the longest title, with line breaks, emoji and CJK in it.
const PASTE = longText(100_000, 'ab \n\r\n😀漢字 ');
const BLANK = '   \n\t ';

async function bread(w: Writer) {
  await w.create('objective', { title: 'Learn to bake bread', state: 'active' }, 'g1');
  await w.create('project', { objective_id: 'g1', title: 'Bake a sourdough loaf', state: 'active', start: '2026-10-01', end: '2026-12-15' }, 'p1');
  await w.create('milestone', { project_id: 'p1', title: 'Make a starter', due: '2026-11-20' }, 'm1');
  await w.create('practice', { title: 'Stretch', target_min: 15, per: 'day', state: 'active', preferred_times: [420] }, 'pr1');
}

type Saved = { type: 'objective' | 'project' | 'milestone' | 'task' | 'practice' | 'memo'; id: string };

/** A title field opened, how its form saves, and the record it saves to: the one renamed, or the newest added. */
interface Row {
  name: string;
  open(): Promise<{ t: Harness; field: HTMLElement; submit(): Promise<void>; saved(t: Harness): Promise<Saved | null> }>;
  /** What it adds, and the seed's own of that type. */
  adds?: [Saved['type'], string[]];
}

const newest = (type: Saved['type'], except: string[]) => async (t: Harness) => {
  const rows = await t.db.all<{ id: string }>(`SELECT id FROM ${type} WHERE id NOT IN (SELECT value FROM json_each(:ids))`, { ids: JSON.stringify(except) });
  return rows[0] ? { type, id: rows[0].id } : null;
};
const same = (type: Saved['type'], id: string) => async () => ({ type, id });

const plan = (layout: 'desktop' | 'phone' = 'desktop', params = {}) => renderScreen('plan', { layout, seed: bread, params });
/** A menu's button in a goal's title line, then one of its items. */
const choose = async (menu: string, item: string) => {
  await userEvent.click((await screen.findAllByRole('button', { name: menu }))[0]!);
  await userEvent.click(screen.getByRole('menuitem', { name: item }));
};

const rows: Row[] = [
  {
    name: 'a goal renamed',
    async open() {
      const t = await plan('desktop', { show: 'g1' });
      await choose('More for Learn to bake bread', 'Rename');
      const field = screen.getByRole('textbox', { name: 'Goal name' });
      return { t, field, submit: () => userEvent.click(screen.getByRole('button', { name: 'Save' })), saved: same('objective', 'g1') };
    },
  },
  {
    name: 'a new goal',
    adds: ['objective', ['g1']],
    async open() {
      const t = await plan();
      await userEvent.click(await screen.findByRole('button', { name: 'Add goal' }));
      const field = screen.getByRole('textbox', { name: 'New goal' });
      return { t, field, submit: () => userEvent.type(field, '{Enter}'), saved: newest('objective', ['g1']) };
    },
  },
  {
    name: 'a project added to a goal',
    adds: ['project', ['p1']],
    async open() {
      const t = await plan('desktop', { show: 'g1' });
      await choose('Add to Learn to bake bread', 'Add project');
      const form = screen.getByRole('form', { name: 'Add project' });
      const field = within(form).getByLabelText('Name');
      return { t, field, submit: () => userEvent.click(within(form).getByRole('button', { name: 'Add project' })), saved: newest('project', ['p1']) };
    },
  },
  {
    name: 'a project renamed in its popup',
    async open() {
      const t = await plan('desktop', { project: 'p1' });
      await userEvent.click(await screen.findByRole('button', { name: 'Edit Bake a sourdough loaf' }));
      const dialog = screen.getByRole('dialog', { name: 'Bake a sourdough loaf' });
      await userEvent.click(within(dialog).getByRole('button', { name: 'Rename Bake a sourdough loaf' }));
      const field = within(dialog).getByLabelText('Name');
      return { t, field, submit: () => userEvent.click(within(dialog).getByRole('button', { name: 'Save' })), saved: same('project', 'p1') };
    },
  },
  {
    name: 'a milestone added to a project',
    adds: ['milestone', ['m1']],
    async open() {
      const t = await plan('desktop', { project: 'p1' });
      await userEvent.click(await screen.findByRole('button', { name: 'Add milestone' }));
      const editor = screen.getByRole('dialog', { name: 'Add milestone' });
      fireEvent.change(within(editor).getByLabelText('Due date'), { target: { value: '2026-11-25' } });
      const field = within(editor).getByLabelText('Name');
      return { t, field, submit: () => userEvent.click(within(editor).getByRole('button', { name: 'Add' })), saved: newest('milestone', ['m1']) };
    },
  },
  {
    name: 'a task added to a milestone',
    adds: ['task', []],
    async open() {
      const t = await plan('desktop', { project: 'p1' });
      await userEvent.click(await screen.findByRole('button', { name: 'Add task to Make a starter' }));
      const editor = screen.getByRole('dialog', { name: 'Add task' });
      const field = within(editor).getByLabelText('Title');
      return { t, field, submit: () => userEvent.click(within(editor).getByRole('button', { name: 'Add' })), saved: newest('task', []) };
    },
  },
  {
    name: 'a practice added with no goal',
    adds: ['practice', ['pr1']],
    async open() {
      const t = await plan('phone', { show: 'nogoal' });
      await choose('Add with no goal', 'Add practice');
      const form = screen.getByRole('form', { name: 'Add practice' });
      const field = within(form).getByLabelText('Name');
      return { t, field, submit: () => userEvent.click(within(form).getByRole('button', { name: 'Add practice' })), saved: newest('practice', ['pr1']) };
    },
  },
  {
    name: 'a new note',
    adds: ['memo', []],
    async open() {
      const t = await renderScreen('notes', { seed: bread });
      await userEvent.click(await screen.findByRole('button', { name: 'Add note' }));
      const dialog = await screen.findByRole('dialog', { name: 'Add note' });
      const field = within(dialog).getByLabelText('Name');
      return { t, field, submit: () => userEvent.click(within(dialog).getByRole('button', { name: 'Save' })), saved: newest('memo', []) };
    },
  },
  {
    name: 'a new one off',
    adds: ['task', []],
    async open() {
      const t = await renderScreen('oneoffs', { seed: bread });
      const form = await screen.findByRole('form', { name: 'Add a one off' });
      const field = within(form).getByLabelText('Title');
      return { t, field, submit: () => userEvent.click(within(form).getByRole('button', { name: 'Add one off' })), saved: newest('task', []) };
    },
  },
];

// What Go's encoder writes: a lone surrogate as U+FFFD, and U+2028 and U+2029 as six bytes.
const goBytes = (record: unknown) => {
  const json = JSON.stringify(record, (_, v: unknown) => (typeof v === 'string' ? v.replace(/\p{Cs}/gu, '�') : v));
  return new TextEncoder().encode(json).length + 3 * (json.match(/[\u2028\u2029]/g)?.length ?? 0);
};
const titleOf = async (t: Harness, saved: Saved | null) => (saved ? ((await getRecord(t.db, saved.type, saved.id)) as { title?: unknown } | undefined)?.title : undefined);

describe.each(rows)('the title of $name', (row) => {
  it('takes at most the longest title from a huge paste, on one line, in a record the server takes', async () => {
    const { t, field, submit, saved } = await row.open();
    const before = await titleOf(t, await saved(t));
    await userEvent.clear(field);
    await userEvent.paste(PASTE);
    await submit();
    await waitFor(async () => expect(await titleOf(t, await saved(t))).not.toBe(before));
    const where = (await saved(t))!;
    const title = (await titleOf(t, where)) as string;
    expect(title.length).toBeLessThanOrEqual(MAX_TITLE);
    expect(title).not.toMatch(/[\r\n]/);
    expect(goBytes(await getRecord(t.db, where.type, where.id))).toBeLessThanOrEqual(protocol.sync.maxRecordBytes);
  });

  it('saves nothing from a blank paste', async () => {
    const { t, field, submit, saved } = await row.open();
    const before = await titleOf(t, await saved(t));
    await userEvent.clear(field);
    await userEvent.paste(BLANK);
    await submit();
    expect(await titleOf(t, await saved(t))).toBe(before);
  });
});

// The second of two quick presses can come once the form has gone and what opened it has focus again.
it.each(rows.filter((r) => ['a new goal', 'a project added to a goal', 'a practice added with no goal', 'a new note'].includes(r.name)))('$name: Enter pressed again as its button takes focus back opens nothing', async (row) => {
  const { field } = await row.open();
  await userEvent.type(field, 'Once{Enter}');
  await waitFor(() => expect(document.activeElement?.tagName).toBe('BUTTON'));
  const button = document.activeElement as HTMLElement;
  await userEvent.keyboard('{Enter}');
  await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
  expect(button).toHaveFocus();
  expect(screen.queryByRole('dialog') ?? screen.queryByRole('menu') ?? screen.queryByRole('textbox', { name: 'New goal' })).toBeNull();
  // A press on its own opens it as ever.
  await userEvent.click(button);
  await waitFor(() => expect(button).not.toHaveFocus());
});

it.each(rows.filter((r) => r.adds))('$name is added once by Enter pressed twice, before the first is written', async (row) => {
  const { t, field } = await row.open();
  await userEvent.type(field, 'Two in a row');
  const form = (field as HTMLInputElement).form!;
  fireEvent.submit(form);
  fireEvent.submit(form);
  const [type, except] = row.adds!;
  const count = async () => (await t.db.all(`SELECT id FROM ${type} WHERE id NOT IN (SELECT value FROM json_each(:ids))`, { ids: JSON.stringify(except) })).length;
  await waitFor(async () => expect(await count()).toBeGreaterThan(0));
  // Whatever the second press was going to write has been by now.
  await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
  expect(await count()).toBe(1);
});
