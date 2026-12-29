import { protocol } from '@multiscale/config';
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { MAX_TITLE } from '../../../core/captureTitle';
import { getRecord } from '../../../core/records';
import type { Writer } from '../../../core/records';
import { longText } from '../../../test/fuzz';
import { renderScreen } from '../../app/testing';
import type { Harness } from '../../app/testing';

/** Add practice's own button, which on phone sits in the sheet's pinned foot rather than in the form. */
const addOf = (form: HTMLElement) => screen.getAllByRole<HTMLButtonElement>('button', { name: 'Add practice' }).find((b) => b.form === form)!;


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

type Saved = { type: 'objective' | 'project' | 'milestone' | 'task' | 'practice'; id: string };

/** A title field opened, how its form saves, and the record it saves to: the one renamed, or the newest added. */
interface Row {
  name: string;
  open(): Promise<{ t: Harness; field: HTMLElement; submit(): Promise<void>; saved(t: Harness): Promise<Saved | null> }>;
}

const newest = (type: Saved['type'], except: string[]) => async (t: Harness) => {
  const rows = await t.db.all<{ id: string }>(`SELECT id FROM ${type} WHERE id NOT IN (SELECT value FROM json_each(:ids))`, { ids: JSON.stringify(except) });
  return rows[0] ? { type, id: rows[0].id } : null;
};
const same = (type: Saved['type'], id: string) => async () => ({ type, id });

const goals = (layout: 'desktop' | 'phone' = 'desktop', params = {}) => renderScreen('goals', { layout, seed: bread, params });

const rows: Row[] = [
  {
    name: 'a goal renamed on Goals',
    async open() {
      const t = await goals();
      await userEvent.click(await screen.findByRole('button', { name: /^Learn to bake bread/ }));
      await userEvent.click(screen.getByRole('button', { name: 'Rename Learn to bake bread' }));
      const field = screen.getByRole('textbox', { name: /^Goal name, / });
      return { t, field, submit: () => userEvent.click(screen.getByRole('button', { name: 'Save' })), saved: same('objective', 'g1') };
    },
  },
  {
    name: 'a new goal on Goals',
    async open() {
      const t = await goals();
      await screen.findByRole('heading', { level: 1, name: 'Goals' });
      await userEvent.click(screen.getByRole('button', { name: 'Add goal' }));
      const field = screen.getByRole('textbox', { name: 'Goal name' });
      return { t, field, submit: () => userEvent.type(field, '{Enter}'), saved: newest('objective', ['g1']) };
    },
  },
  {
    name: 'a project added to a goal',
    async open() {
      const t = await goals();
      await userEvent.click(await screen.findByRole('button', { name: /^Learn to bake bread/ }));
      await userEvent.click(screen.getByRole('button', { name: 'Add project' }));
      const form = screen.getByRole('form', { name: 'Add project' });
      const field = within(form).getByLabelText('Name');
      return { t, field, submit: () => userEvent.click(within(form).getByRole('button', { name: 'Add project' })), saved: newest('project', ['p1']) };
    },
  },
  {
    name: 'a project renamed in Project settings',
    async open() {
      const t = await goals('desktop', { project: 'p1' });
      await userEvent.click(await screen.findByRole('button', { name: 'Project settings' }));
      const dialog = screen.getByRole('dialog', { name: 'Project settings' });
      const field = within(dialog).getByLabelText('Name');
      return { t, field, submit: () => userEvent.click(within(dialog).getByRole('button', { name: 'Save' })), saved: same('project', 'p1') };
    },
  },
  {
    name: 'a milestone added to a project',
    async open() {
      const t = await goals('desktop', { project: 'p1' });
      await userEvent.click(await screen.findByRole('button', { name: 'Add milestone' }));
      const editor = screen.getByRole('dialog', { name: 'Add milestone' });
      fireEvent.change(within(editor).getByLabelText('Due date'), { target: { value: '2026-11-25' } });
      const field = within(editor).getByLabelText('Name');
      return { t, field, submit: () => userEvent.click(within(editor).getByRole('button', { name: 'Add' })), saved: newest('milestone', ['m1']) };
    },
  },
  {
    name: 'a task added to a milestone',
    async open() {
      const t = await goals('desktop', { project: 'p1' });
      await userEvent.click(await screen.findByRole('button', { name: 'Add task to Make a starter' }));
      const editor = screen.getByRole('dialog', { name: 'Add task' });
      const field = within(editor).getByLabelText('Title');
      return { t, field, submit: () => userEvent.click(within(editor).getByRole('button', { name: 'Add' })), saved: newest('task', []) };
    },
  },
  {
    name: 'a practice added on Goals',
    async open() {
      const t = await goals('phone');
      await userEvent.click(await screen.findByRole('button', { name: /Practices with no goal/ }));
      await userEvent.click(screen.getByRole('button', { name: 'Add practice' }));
      const form = screen.getByRole('form', { name: 'Add practice' });
      const field = within(form).getByLabelText('Name');
      return { t, field, submit: () => userEvent.click(addOf(form)), saved: newest('practice', ['pr1']) };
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
