import { protocol } from '@multiscale/config';
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MAX_TITLE } from '../../core/captureTitle';
import { getRecord, getSettings, updateSettings } from '../../core/records';
import type { Writer } from '../../core/records';
import { longText } from '../../test/fuzz';
import { renderScreen } from '../app/testing';
import type { Harness } from '../app/testing';
import { writeFlow } from './plan/flowState';
import type { StepKey } from './plan/flowState';
import { openPlanning, seedWeek } from './planning/testing';

beforeEach(() => localStorage.setItem('multiscale.processRuns', '3'));
afterEach(() => {
  cleanup();
  localStorage.clear();
});

// The one paste every title field gets: far past the longest title, with line breaks, emoji and CJK in it.
const PASTE = longText(100_000, 'ab \n\r\n😀漢字 ');
const BLANK = '   \n\t ';

// The harness clock is Monday Nov 2, 2026, in Chicago: this stretch is Oct 1 to Dec 31, already planned.
async function seed(w: Writer) {
  await w.create('objective', { title: 'Learn to bake bread', state: 'active' }, 'g1');
  await w.create('project', { objective_id: 'g1', title: 'Bake a sourdough loaf', state: 'active', start: '2026-10-01', end: '2027-06-30' }, 'p1');
  await w.create('milestone', { project_id: 'p1', title: 'Make a starter', due: '2026-12-20' }, 'm1');
  await w.create('practice', { title: 'Stretch', target_min: 15, per: 'day', state: 'active', preferred_times: [420] }, 'pr1');
  await w.create('task', { kind: 'inbox', title: 'Call the bank' }, 'i1');
  await updateSettings(w, { plan_stretch: { last_planned: '2026-10-01' } });
}

// Each step as a released app numbers it, as the plan flow stores it.
const STEP: Partial<Record<StepKey, number>> = { goals: 0, practices: 1, projects: 2, finish: 4 };
function flow(step: StepKey) {
  writeFlow({ begun: true, step: STEP[step]!, stepKey: step });
  return renderScreen('plan', { layout: 'desktop', seed, presentation: 'flow' });
}

type Saved = { title: unknown; record: unknown } | null;
type Type = 'objective' | 'project' | 'milestone' | 'practice';

/** A title field opened, how its form saves, and what it saved: the record renamed, or the newest added. */
interface Row {
  name: string;
  /** Whether a blank one is refused; a stretch's note is optional. */
  blank?: false;
  open(): Promise<{ t: Harness; field: HTMLElement; submit(): Promise<void>; saved(t: Harness): Promise<Saved> }>;
}

const read = async (t: Harness, type: Type, id: string) => {
  const record = await getRecord(t.db, type, id);
  return record ? { title: (record as { title?: unknown }).title, record } : null;
};
const newest = (type: Type, except: string[]) => async (t: Harness) => {
  const rows = await t.db.all<{ id: string }>(`SELECT id FROM ${type} WHERE id NOT IN (SELECT value FROM json_each(:ids))`, { ids: JSON.stringify(except) });
  return rows[0] ? read(t, type, rows[0].id) : null;
};
const same = (type: Type, id: string) => (t: Harness) => read(t, type, id);

const rows: Row[] = [
  {
    name: 'a goal renamed in planning',
    async open() {
      const t = await flow('goals');
      await userEvent.click(await screen.findByRole('button', { name: 'Rename Learn to bake bread' }));
      const field = screen.getByRole('textbox', { name: 'Goal name' });
      return { t, field, submit: () => userEvent.type(field, '{Enter}'), saved: same('objective', 'g1') };
    },
  },
  {
    name: 'a new goal in planning',
    async open() {
      const t = await flow('goals');
      await userEvent.click(await screen.findByRole('button', { name: 'Add goal' }));
      const field = screen.getByRole('textbox', { name: 'New goal' });
      return { t, field, submit: () => userEvent.type(field, '{Enter}'), saved: newest('objective', ['g1']) };
    },
  },
  {
    name: 'a practice renamed in planning',
    async open() {
      const t = await flow('practices');
      await userEvent.click(await screen.findByRole('button', { name: /^Stretch, / }));
      const editor = await screen.findByRole('dialog', { name: 'Stretch' });
      await userEvent.click(within(editor).getByRole('button', { name: 'Rename Stretch' }));
      const field = within(editor).getByRole('textbox', { name: 'Name' });
      return { t, field, submit: () => userEvent.click(within(editor).getByRole('button', { name: 'Save' })), saved: same('practice', 'pr1') };
    },
  },
  {
    name: 'a milestone added in planning',
    async open() {
      const t = await flow('projects');
      await userEvent.click(await screen.findByRole('button', { name: 'Add milestone to Bake a sourdough loaf' }));
      const field = screen.getByRole('textbox', { name: 'Milestone name' });
      return { t, field, submit: () => userEvent.type(field, '{Enter}'), saved: newest('milestone', ['m1']) };
    },
  },
  {
    name: "a stretch's note on Finish",
    blank: false,
    async open() {
      const t = await flow('finish');
      const field = await screen.findByRole('textbox', { name: 'Anything to do differently this stretch? (optional)' });
      return {
        t,
        field,
        submit: () => userEvent.click(screen.getByRole('button', { name: 'Finish' })),
        saved: async () => {
          const settings = await getSettings(t.db);
          return { title: settings.plan_stretch.last_note, record: settings };
        },
      };
    },
  },
  {
    name: 'a project made in Process',
    async open() {
      const t = await renderScreen('process', { seed, presentation: 'overlay' });
      await screen.findByRole('heading', { name: 'Call the bank' });
      await userEvent.type(screen.getByRole('combobox', { name: 'Where it goes' }), 'New{Enter}');
      const form = within(screen.getByRole('dialog', { name: 'Process Inbox' })).getByRole('form');
      await userEvent.selectOptions(within(form).getByRole('combobox', { name: 'Goal' }), 'Learn to bake bread');
      const field = within(form).getByLabelText('Name');
      return { t, field, submit: () => userEvent.click(within(form).getByRole('button', { name: 'Add project' })), saved: newest('project', ['p1']) };
    },
  },
  {
    name: 'a milestone named in Process',
    async open() {
      const t = await renderScreen('process', { seed, presentation: 'overlay' });
      await screen.findByRole('heading', { name: 'Call the bank' });
      const picker = screen.getByRole('combobox', { name: 'Where it goes' });
      await userEvent.type(picker, 'sourdough{Enter}');
      // Option M, which types another character on a Mac.
      fireEvent.keyDown(picker, { key: '∂', code: 'KeyM', altKey: true });
      const card = screen.getByRole('dialog', { name: 'Process Inbox' });
      const field = within(card).getByRole('textbox', { name: 'New milestone name' });
      const submit = async () => {
        await userEvent.type(field, '{Enter}');
        await userEvent.click(within(card).getByRole('button', { name: 'Add to Bake a sourdough loaf' }));
      };
      return { t, field, submit, saved: newest('milestone', ['m1']) };
    },
  },
  {
    name: 'a milestone added in weekly planning',
    async open() {
      const t = await openPlanning({ step: 1, seed: seedWeek });
      const report = await screen.findByRole('region', { name: 'Write the report' });
      await userEvent.click(within(report).getByRole('button', { name: 'Add milestone to Write the report' }));
      const form = within(report).getByRole('form', { name: 'New milestone in Write the report' });
      const field = within(form).getByRole('textbox', { name: 'Milestone name' });
      const before = (await t.db.all<{ id: string }>('SELECT id FROM milestone')).map((r) => r.id);
      return { t, field, submit: () => userEvent.click(within(form).getByRole('button', { name: 'Add' })), saved: newest('milestone', before) };
    },
  },
];

// What Go's encoder writes: a lone surrogate as U+FFFD, and U+2028 and U+2029 as six bytes.
const goBytes = (record: unknown) => {
  const json = JSON.stringify(record, (_, v: unknown) => (typeof v === 'string' ? v.replace(/\p{Cs}/gu, '�') : v));
  return new TextEncoder().encode(json).length + 3 * (json.match(/[\u2028\u2029]/g)?.length ?? 0);
};

describe.each(rows)('the title of $name', (row) => {
  it('takes at most the longest title from a huge paste, in a record the server takes', async () => {
    const { t, field, submit, saved } = await row.open();
    const before = (await saved(t))?.title;
    await userEvent.clear(field);
    await userEvent.paste(PASTE);
    await submit();
    await waitFor(async () => expect((await saved(t))?.title).not.toBe(before));
    const { title, record } = (await saved(t))!;
    expect((title as string).length).toBeLessThanOrEqual(MAX_TITLE);
    if (field.tagName === 'INPUT') expect(title).not.toMatch(/[\r\n]/);
    expect(goBytes(record)).toBeLessThanOrEqual(protocol.sync.maxRecordBytes);
  });
});

describe.each(rows.filter((row) => row.blank !== false))('the title of $name', (row) => {
  it('saves nothing from a blank paste', async () => {
    const { t, field, submit, saved } = await row.open();
    const before = (await saved(t))?.title;
    await userEvent.clear(field);
    await userEvent.paste(BLANK);
    await submit();
    expect((await saved(t))?.title).toBe(before);
  });
});
