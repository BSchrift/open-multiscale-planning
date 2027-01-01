import { readFileSync } from 'node:fs';
import type { Fields } from '../../../../core/types';
import { join } from 'node:path';
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { formatTimeOfDay, localToInstant } from '../../../../core/dates';
import { DRAWN_DAY } from '../../../../core/slots';
import { getRecord, listRecords, outcomeId, setWeekPick, updateSettings, weekPickId, weekPlanId } from '../../../../core/records';
import type { Writer } from '../../../../core/records';
import { typeTime } from '../../../app/testing';
import { EST_STEPS } from '../../../components/EstimateSlider';
import { openPlanning, seedWeek } from '../testing';

afterEach(cleanup);

const WEEK = '2026-11-02';
const pick = (t: { db: Parameters<typeof getRecord>[0] }, task: string) => getRecord(t.db, 'week_pick', weekPickId(WEEK, task));
const minutesOf = async (t: { db: Parameters<typeof getRecord>[0] }, task: string) => {
  const p = await pick(t, task);
  return p && !p.deleted_at ? p.minutes : null;
};
/** The task's minutes in the week after the one planned. */
const nextMinutesOf = async (t: { db: Parameters<typeof getRecord>[0] }, task: string) => {
  const p = await getRecord(t.db, 'week_pick', weekPickId('2026-11-09', task));
  return p && !p.deleted_at ? p.minutes : null;
};

async function seedPastEnd(w: Writer) {
  await seedWeek(w);
  await w.create('project', { title: 'Sort the photos', state: 'active', start: '2026-08-01', end: '2026-10-25' }, 'photos');
  await w.create('task', { kind: 'project', project_id: 'photos', title: 'Pick the best ones', estimate_min: 180 }, 'p1');
}

async function seedUnestimated(w: Writer) {
  await seedWeek(w);
  await w.create('task', { kind: 'project', project_id: 'report', milestone_id: 'm2', title: 'Outline chapter two' }, 't3');
  await w.create('task', { kind: 'one_off', title: 'Call the plumber', schedule: { type: 'once' } }, 'o3');
}

const rename = async (field: HTMLElement, name: string) => {
  await userEvent.clear(field);
  await userEvent.type(field, name);
};
/** A task's popup, opened from its title: focus starts on its name, read as the heading. */
const popupOf = async (title: string) => {
  const popup = await screen.findByRole('dialog', { name: title });
  await waitFor(() => expect(within(popup).getByRole('heading', { name: title })).toHaveFocus());
  return popup;
};
/** Renames a task in its popup, whose name opens a field. */
const renameIn = async (popup: HTMLElement, from: string, to: string) => {
  await userEvent.click(within(popup).getByRole('button', { name: `Rename ${from}` }));
  await rename(within(popup).getByRole('textbox', { name: 'Name' }), to);
};
const setEstimate = (slider: HTMLElement, minutes: number) => fireEvent.change(slider, { target: { value: String(EST_STEPS.indexOf(minutes)) } });
/** What Pick's live region last said. */
const said = () => document.querySelector('.planning .sr[role=status]:not([data-outside])')?.textContent ?? '';
/** A task's row, found by its done circle. */
const rowOf = (title: string) => screen.getByRole('checkbox', { name: `Mark done: ${title}` }).closest('li')!;

/** Waits for a project's tasks, which are always listed under its name. */
const openCard = (name: string) => screen.findByRole('region', { name });
const cardOf = (name: string) => screen.getByRole('region', { name });
// Measure the flour, under Learn to bake bread, wasn't done in its block last week, so it needs a new time.
async function seedCarried(w: Writer) {
  await seedWeek(w);
  await w.create('task', { kind: 'project', project_id: 'bread', milestone_id: 'm3', title: 'Measure the flour', estimate_min: 60 }, 't5');
  await w.create('time_block', { task_id: 't5', start: '2026-10-29T23:00:00Z', end: '2026-10-30T00:00:00Z', tz: 'America/Chicago' }, 'tb5');
  await w.create('block_outcome', { result: 'not', answered_at: '2026-10-30T00:05:00Z' }, outcomeId('tb5'));
}

async function seedQuiet(w: Writer) {
  await seedWeek(w);
  await w.create('project', { title: 'Build the shed', state: 'active', start: '2026-09-01', end: '2027-06-30' }, 'shed');
  await w.create('milestone', { project_id: 'shed', title: 'Lay the base', due: '2027-03-01' }, 'base');
  await w.create('task', { kind: 'project', project_id: 'shed', milestone_id: 'base', title: 'Draw the plans', estimate_min: 120 }, 's1');
  await w.create('task', { kind: 'project', project_id: 'shed', milestone_id: 'base', title: 'Order the timber', estimate_min: 30 }, 's2');
}

describe('Pick tasks: Other projects', () => {
  it('a project with no aim, nothing suggested and nothing that needs you is open under Other projects, with its tasks and + Add task', async () => {
    const t = await openPlanning({ step: 1, seed: seedQuiet });
    const shed = await screen.findByRole('region', { name: 'Build the shed' });
    const head = screen.getByRole('heading', { name: 'Other projects · 1' });
    // One text, which VoiceOver reads whole: WebKit on iOS gives each text node an element.
    expect(head.childNodes).toHaveLength(1);
    // After One offs, before what can't be planned now.
    expect(cardOf('One offs').compareDocumentPosition(head) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(head.compareDocumentPosition(cardOf('Plan the garden')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(within(shed).getByRole('button', { name: 'Edit task Order the timber' })).toBeVisible();
    expect(within(shed).getByRole('button', { name: 'Add task to Build the shed' })).toBeVisible();
    // Time added inside it doesn't move it: it stays where it is.
    await userEvent.click(within(shed).getByRole('button', { name: 'Add 2h to this week: Draw the plans' }));
    await waitFor(async () => expect(await minutesOf(t, 's1')).toBe(120));
    expect(screen.getByRole('heading', { name: 'Other projects · 1' }).compareDocumentPosition(screen.getByRole('region', { name: 'Build the shed' })) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it.each(['desktop', 'phone'] as const)('on %s, one with no tasks is open too, with its + Add task', async (layout) => {
    await openPlanning({
      step: 1,
      layout,
      seed: async (w) => {
        await seedWeek(w);
        await w.create('project', { title: 'Fix the gate', state: 'active', start: '2026-10-30', end: '2027-02-28' }, 'gate');
      },
    });
    const gate = await screen.findByRole('region', { name: 'Fix the gate' });
    expect(within(gate).getByText('No open tasks.')).toBeVisible();
    expect(within(gate).getByRole('button', { name: 'Add task to Fix the gate' })).toBeVisible();
  });

  it("a project that starts later in the planned week is open, and one that starts after it is one line saying when", async () => {
    await openPlanning({
      step: 1,
      seed: async (w) => {
        await seedWeek(w);
        for (const [id, title, start] of [['shed', 'Build the shed', '2026-11-08'], ['pond', 'Dig the pond', '2026-11-09']] as const) {
          await w.create('project', { title, state: 'active', start, end: '2027-06-30' }, id);
          await w.create('task', { kind: 'project', project_id: id, title: `Plan it: ${title}`, estimate_min: 60 }, `${id}1`);
        }
      },
    });
    const shed = await screen.findByRole('region', { name: 'Build the shed' });
    expect(within(shed).getByRole('button', { name: 'Add 1h to this week: Plan it: Build the shed' })).toBeVisible();
    expect(cardOf('Dig the pond')).toHaveTextContent(/^Dig the pondNot started1 open task\. Starts Nov 9\.$/);
    expect(screen.queryByText('Plan it: Dig the pond')).toBeNull();
  });

  it('one can be closed to its name and task count and opened again, and closed, its tasks are neither counted nor selected', async () => {
    await openPlanning({ step: 1, seed: seedQuiet });
    const shed = await screen.findByRole('region', { name: 'Build the shed' });
    const head = within(shed).getByRole('button', { name: 'Build the shed' });
    expect(head).toHaveAttribute('aria-expanded', 'true');
    await userEvent.click(head);
    expect(head).toHaveAttribute('aria-expanded', 'false');
    expect(head).toHaveTextContent('Build the shed2 tasks');
    expect(head).toHaveFocus();
    await waitFor(() => expect(within(shed).queryByRole('button', { name: 'Edit task Draw the plans' })).toBeNull());
    await userEvent.click(screen.getByRole('button', { name: 'Select' }));
    expect(screen.queryByRole('checkbox', { name: /Draw the plans/ })).toBeNull();
    await userEvent.click(head);
    expect(within(shed).getByRole('checkbox', { name: /Draw the plans/ })).toBeVisible();
  });

  it('a project with an aim, or anything suggested, stays in the list', async () => {
    await openPlanning({ step: 1, seed: async (w) => {
      await seedQuiet(w);
      await w.set('project', 'shed', { weekly_aim: 60 });
    } });
    expect(await screen.findByRole('region', { name: 'Build the shed' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: /^Other projects/ })).toBeNull();
  });
});

describe('Pick tasks: one list', () => {
  it("lists every project's tasks in one list, soonest first, under its name and its aim, with no pill or timeline, then One offs, then a line for paused ones", async () => {
    const t = await openPlanning({ step: 1, seed: seedWeek });
    await screen.findByRole('region', { name: 'Write the report' });
    const list = document.querySelector('.plist')!;
    expect([...list.querySelectorAll('section')].map((c) => c.getAttribute('aria-label'))).toEqual(['Write the report', 'Learn to bake bread', 'One offs', 'Plan the garden']);
    const report = cardOf('Write the report');
    // The aim's meter is on the project's heading, as in Planned; with no aim, nothing is.
    expect(within(report).getByRole('heading', { level: 3 })).toHaveTextContent(/^Write the report0m of 4h$/);
    expect(within(report).getByRole('img', { name: 'Weekly aim 4h, 0m planned, 4h short' })).toBeInTheDocument();
    expect(within(report).queryByText('Overdue')).toBeNull();
    expect(within(screen.getByRole('region', { name: 'Planned' })).getByRole('img', { name: 'Weekly aim 4h, 0m planned, 4h short' })).toBeInTheDocument();
    await userEvent.click(within(report).getByRole('button', { name: 'Add 2h to this week: Collect the sources' }));
    await waitFor(async () => expect(await minutesOf(t, 't1')).toBe(120));
    expect(await within(report).findByText('2h of 4h')).toBeInTheDocument();
    expect(within(cardOf('Plan the garden')).getByText("0 open tasks. Can't be planned while paused.")).toBeInTheDocument();
  });

  it("walk case 8: a project is a heading, not a button, so it can't be closed and hide its tasks", async () => {
    await openPlanning({ step: 1, seed: seedWeek });
    const report = await screen.findByRole('region', { name: 'Write the report' });
    expect(within(report).queryByRole('button', { name: /^Write the report/ })).toBeNull();
    expect(report.querySelector('h3 button, [aria-expanded]:not(.btn)')).toBeNull();
    expect(within(report).getByRole('button', { name: 'Add 2h to this week: Collect the sources' })).toBeVisible();
  });

  it("puts a card's tasks under their milestones, with those under no milestone last, under Done", async () => {
    const t = await openPlanning({
      step: 1,
      seed: async (w) => {
        await seedWeek(w);
        await w.create('task', { kind: 'project', project_id: 'report', title: 'Print a copy', estimate_min: 30 }, 't9');
      },
    });
    const tasks = await screen.findByRole('region', { name: 'Write the report' });
    const heads = within(tasks).getAllByRole('heading', { level: 4 }).map((h) => h.getAttribute('aria-label'));
    expect(heads[0]).toMatch(/^Milestone: Gather notes, overdue since Oct 18/);
    expect(heads.at(-1)).toMatch(/^Project end, Dec 15/);
    expect(within(rowOf('Collect the sources')).getByText(/milestone overdue/)).toBeInTheDocument();
    expect(within(rowOf('Write chapter one')).getByText(/due Nov 9/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Add 2h to this week: Collect the sources' }));
    await waitFor(async () => expect(await minutesOf(t, 't1')).toBe(120));
    expect(await within(screen.getByRole('region', { name: 'Planned' })).findByRole('img', { name: 'Weekly aim 4h, 2h planned, 2h short' })).toBeInTheDocument();
  });

  it('with no projects, a dashed card says so, and One offs shows', async () => {
    await openPlanning({ step: 1, seed: async (w) => void (await w.create('task', { kind: 'one_off', title: 'Fix the gate', estimate_min: 60, schedule: { type: 'once' } }, 'o2')) });
    expect(await screen.findByText('No projects to plan from yet.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Go to Plan' })).toBeInTheDocument();
    expect(within(cardOf('One offs')).getByRole('button', { name: 'Add 1h to this week: Fix the gate' })).toBeInTheDocument();
  });

  it('a project past its end with nothing estimated says the tasks done in place of hours', async () => {
    await openPlanning({
      step: 1,
      seed: async (w) => {
        await seedPastEnd(w);
        await w.set('task', 'p1', { estimate_min: null });
        await w.create('task', { kind: 'project', project_id: 'photos', title: 'Order prints', done_at: '2026-10-20T15:00:00Z' }, 'p2');
      },
    });
    expect(await screen.findByText('Ended Oct 25, 1 of 2 tasks done')).toBeVisible();
  });

  it('a project past its end says after its hours how many open tasks have no estimate', async () => {
    await openPlanning({
      step: 1,
      seed: async (w) => {
        await seedPastEnd(w);
        await w.create('task', { kind: 'project', project_id: 'photos', title: 'Order prints' }, 'p2');
      },
    });
    expect(await screen.findByText('Ended Oct 25, 0m done and 3h left, 1 with no estimate')).toBeVisible();
  });

  it('a project past its end is marked as a project, and asks to mark it done, change the end date or drop it', async () => {
    const t = await openPlanning({ step: 1, seed: seedPastEnd });
    expect(await screen.findByRole('button', { name: 'Mark project done' })).toBeInTheDocument();
    expect(screen.queryByText(/cancels the 3h left/)).toBeNull();
    // The project's mark and colour, as on every project heading in the list, and buttons that name it.
    const heading = screen.getByRole('heading', { name: 'Sort the photos' });
    expect(heading.querySelector('.projmark')).toHaveAttribute('aria-hidden', 'true');
    expect(screen.getByRole('heading', { name: /^Write the report/ }).querySelector('.projmark')).not.toBeNull();
    expect(screen.getByRole('button', { name: 'Mark project done' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Drop project' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Finish' })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Update end date' }));
    await userEvent.click(screen.getByRole('button', { name: '2 weeks' }));
    await userEvent.click(screen.getByRole('button', { name: 'Update end date to Nov 16' }));
    await waitFor(async () => expect((await getRecord(t.db, 'project', 'photos'))?.end).toBe('2026-11-16'));
    cleanup();

    const u = await openPlanning({ step: 1, seed: seedPastEnd });
    expect(await screen.findByRole('button', { name: 'Mark project done' })).not.toHaveClass('danger');
    expect(screen.getByRole('button', { name: 'Drop project' })).toHaveClass('danger');
    // Its open task needs a place first, in the close dialog that every place closing a project opens.
    await userEvent.click(screen.getByRole('button', { name: 'Mark project done' }));
    const dialog = screen.getByRole('dialog', { name: 'Mark Sort the photos done?' });
    expect(dialog).toHaveTextContent('1 open task, 3h');
    expect(within(dialog).getByRole('button', { name: 'Yes, mark done' })).toHaveClass('pri');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Pick the best ones, 3 hours, Choose' }));
    await userEvent.click(screen.getByRole('option', { name: 'One offs' }));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Yes, mark done' }));
    expect(await screen.findByText('Marked Sort the photos done. Moved 1 task to One offs.')).toBeInTheDocument();
    await waitFor(async () => expect((await getRecord(u.db, 'project', 'photos'))?.state).toBe('finished'));
    expect(await getRecord(u.db, 'task', 'p1')).toMatchObject({ kind: 'one_off', project_id: null });
    cleanup();

    const v = await openPlanning({ step: 1, seed: seedPastEnd });
    await userEvent.click(await screen.findByRole('button', { name: 'Skip for now' }));
    await waitFor(async () => expect((await getRecord(v.db, 'week_plan', weekPlanId(WEEK)))?.skipped_past_end).toEqual(['photos']));
  });

  it("a task's title opens its popup, which renames it and gives focus back, and its time button still adds it", async () => {
    const t = await openPlanning({ step: 1, seed: seedWeek });
    await userEvent.click(await screen.findByRole('button', { name: 'Edit task Collect the sources' }));
    const popup = await popupOf('Collect the sources');
    await renameIn(popup, 'Collect the sources', 'Collect the papers');
    await userEvent.click(within(popup).getByRole('button', { name: 'Save' }));
    await waitFor(async () => expect((await getRecord(t.db, 'task', 't1'))?.title).toBe('Collect the papers'));
    expect(screen.queryByRole('dialog', { name: /Collect the/ })).toBeNull();
    const renamed = await screen.findByRole('button', { name: 'Edit task Collect the papers' });
    await waitFor(() => expect(renamed).toHaveFocus());
    await userEvent.click(screen.getByRole('button', { name: 'Add 2h to this week: Collect the papers' }));
    await waitFor(async () => expect(await minutesOf(t, 't1')).toBe(120));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('sets an estimate on a task with none, which Pick then shows and its time button adds', async () => {
    const t = await openPlanning({ step: 1, seed: seedUnestimated });
    const open = await screen.findByRole('button', { name: 'Edit task Outline chapter two' });
    const row = open.closest<HTMLElement>('li')!;
    expect(within(row).getByText('No estimate')).toBeInTheDocument();
    await userEvent.click(open);
    const popup = await popupOf('Outline chapter two');
    expect(within(popup).getByRole('slider', { name: 'Time estimate' })).toHaveAttribute('aria-valuetext', 'No estimate');
    setEstimate(within(popup).getByRole('slider', { name: 'Time estimate' }), 90);
    await userEvent.click(within(popup).getByRole('button', { name: 'Save' }));
    await waitFor(async () => expect((await getRecord(t.db, 'task', 't3'))?.estimate_min).toBe(90));
    await userEvent.click(await within(row).findByRole('button', { name: 'Add 1h 30m to this week: Outline chapter two' }));
    await waitFor(async () => expect(await minutesOf(t, 't3')).toBe(90));
  });

  it("One offs is a purple card, whose task's title opens its popup to rename it and set its time", async () => {
    const t = await openPlanning({ step: 1, seed: seedUnestimated });
    const oneOffs = await screen.findByRole('region', { name: 'One offs' });
    expect(oneOffs).toHaveClass('oo');
    await userEvent.click(within(oneOffs).getByRole('button', { name: 'Edit task Call the plumber' }));
    const popup = await popupOf('Call the plumber');
    await renameIn(popup, 'Call the plumber', 'Call the electrician');
    setEstimate(within(popup).getByRole('slider', { name: 'Time estimate' }), 30);
    await userEvent.click(within(popup).getByRole('button', { name: 'Save' }));
    await waitFor(async () => expect(await getRecord(t.db, 'task', 'o3')).toMatchObject({ title: 'Call the electrician', estimate_min: 30 }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(await within(oneOffs).findByRole('button', { name: 'Add 30m to this week: Call the electrician' })).toBeInTheDocument();
    await waitFor(() => expect(within(oneOffs).getByRole('button', { name: 'Edit task Call the electrician' })).toHaveFocus());
  });
});

describe('Pick tasks: overdue where it is', () => {
  it('asks about an overdue milestone on its own line, over its tasks', async () => {
    await openPlanning({ step: 1, seed: seedWeek });
    const report = await screen.findByRole('region', { name: 'Write the report' });
    const ask = within(report).getByRole('group', { name: 'Milestone: Gather notes, overdue since Oct 18' });
    expect(ask).toHaveTextContent('Gather notes, overdue since Oct 180 of 1 task done, 2h left.');
    for (const name of ['Mark done: Gather notes', 'Update date: Gather notes', 'Drop Gather notes']) expect(within(ask).getByRole('button', { name })).toBeInTheDocument();
    expect(ask.nextElementSibling).toContainElement(rowOf('Collect the sources'));
  });

  it('Update date opens the date editor: a new date keeps it in the plan, with a separate tick to add its open tasks, as one change with Undo', async () => {
    const t = await openPlanning({ step: 1, seed: seedWeek });
    await userEvent.click(await screen.findByRole('button', { name: 'Update date: Gather notes' }));
    // The same date editor as a milestone's date in stretch planning; it starts at the end of the week.
    const form = screen.getByRole('form', { name: 'Date for Gather notes' });
    expect(within(form).getByLabelText('Date for Gather notes')).toHaveValue('2026-11-08');
    const tick = within(form).getByRole('checkbox', { name: 'Add its open task, Collect the sources (2h), to this week' });
    expect(tick).toBeChecked();
    // One text, which VoiceOver reads whole: WebKit on iOS gives each text node an element.
    expect(tick.closest('label')!.lastChild).toHaveTextContent('Add its open task, Collect the sources (2h), to this week');
    expect(within(screen.getByRole('region', { name: 'Does it fit?' })).getByText('+2h on Set date')).toBeInTheDocument();
    await userEvent.click(within(form).getByRole('button', { name: 'Set date' }));
    expect(await screen.findByText('Kept Gather notes, due Nov 8. Added 2h.')).toBeInTheDocument();
    expect((await getRecord(t.db, 'milestone', 'm1'))?.due).toBe('2026-11-08');
    expect(await minutesOf(t, 't1')).toBe(120);
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(async () => expect((await getRecord(t.db, 'milestone', 'm1'))?.due).toBe('2026-10-18'));
    expect(await minutesOf(t, 't1')).toBeNull();

    await userEvent.click(await screen.findByRole('button', { name: 'Update date: Gather notes' }));
    const again = screen.getByRole('form', { name: 'Date for Gather notes' });
    await userEvent.click(within(again).getByRole('checkbox', { name: /^Add its open task/ }));
    // A day already gone isn't a new date.
    fireEvent.change(within(again).getByLabelText('Date for Gather notes'), { target: { value: '2026-10-30' } });
    await userEvent.click(within(again).getByRole('button', { name: 'Set date' }));
    expect(within(again).getByRole('alert')).toHaveTextContent('Pick today or a later date.');
    fireEvent.change(within(again).getByLabelText('Date for Gather notes'), { target: { value: '2026-11-20' } });
    await userEvent.click(within(again).getByRole('button', { name: 'Set date' }));
    expect(await screen.findByText('Kept Gather notes, due Nov 20.')).toBeInTheDocument();
    expect(await minutesOf(t, 't1')).toBeNull();

    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Update date: Gather notes' }));
    await userEvent.click(within(screen.getByRole('form', { name: 'Date for Gather notes' })).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('form', { name: 'Date for Gather notes' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Update date: Gather notes' })).toHaveFocus();

    // Esc is Cancel too, and gives focus back the same way.
    await userEvent.click(screen.getByRole('button', { name: 'Update date: Gather notes' }));
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('form', { name: 'Date for Gather notes' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Update date: Gather notes' })).toHaveFocus();
    expect(screen.queryByRole('button', { name: /Add to this week: Gather notes/ })).toBeNull();
  });

  it('Mark done ticks the milestone and its tasks, and Drop drops it, each with Undo', async () => {
    const t = await openPlanning({ step: 1, seed: seedWeek });
    await userEvent.click(await screen.findByRole('button', { name: 'Mark done: Gather notes' }));
    await waitFor(async () => expect((await getRecord(t.db, 'task', 't1'))?.done_at).toBe('2026-11-02T20:00:00Z'));
    expect(await screen.findByText('Marked Gather notes done, and ticked 1 task.')).toBeInTheDocument();
    // The question has gone, so Undo takes focus.
    await waitFor(() => expect(screen.getByRole('button', { name: 'Undo' })).toHaveFocus());
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(async () => expect((await getRecord(t.db, 'task', 't1'))?.done_at).toBeNull());

    await userEvent.click(await screen.findByRole('button', { name: 'Drop Gather notes' }));
    await waitFor(async () => expect((await getRecord(t.db, 'milestone', 'm1'))?.dropped_at).toBeTruthy());
    expect(await screen.findByText('Dropped Gather notes.')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(async () => expect((await getRecord(t.db, 'milestone', 'm1'))?.dropped_at).toBeFalsy());
  });

  it('with every task of the milestone in the week, it asks only about the date', async () => {
    await openPlanning({ step: 1, seed: seedWeek });
    await userEvent.click(await screen.findByRole('button', { name: 'Add 2h to this week: Collect the sources' }));
    expect(await screen.findByText('Its task is in this week. Still due Oct 18.')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Update date: Gather notes' }));
    const form = screen.getByRole('form', { name: 'Date for Gather notes' });
    expect(within(form).queryByRole('checkbox')).toBeNull();
  });

  it('walk case 5: a task that needs a new time is in one group above the projects, answered on its row by a week or Drop', async () => {
    const t = await openPlanning({ step: 1, seed: seedCarried });
    const group = await screen.findByRole('region', { name: 'Needs a new time' });
    expect(within(group).getByRole('heading', { level: 3 })).toHaveTextContent('Needs a new time1 · 1h');
    const row = rowOf('Measure the flour');
    expect(group).toContainElement(row);
    expect(row).toHaveTextContent('Measure the flourLearn to bake bread · Missed Thu Oct 29 · 1h');
    // One text, which VoiceOver reads whole: WebKit on iOS gives each text node an element.
    expect(within(group).getByText('1 · 1h').childNodes).toHaveLength(1);
    expect(within(row).getByText('Learn to bake bread · Missed Thu Oct 29 · 1h').lastChild).toHaveTextContent('Learn to bake bread · Missed Thu Oct 29 · 1h');
    // Each task once: it has left its project.
    expect(within(cardOf('Learn to bake bread')).queryByText('Measure the flour')).toBeNull();
    // The group comes before every project.
    expect(group.compareDocumentPosition(cardOf('Write the report')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    await userEvent.click(within(row).getByRole('button', { name: 'Add to Nov 2 to 8' }));
    await waitFor(async () => expect(await minutesOf(t, 't5')).toBe(60));
    expect(await screen.findByText('Added Measure the flour to this week, 1h.')).toBeInTheDocument();
    // Answered, it holds still, with its week chosen.
    expect(within(rowOf('Measure the flour')).getByRole('button', { name: 'Add to Nov 2 to 8' })).toHaveAttribute('aria-pressed', 'true');
    expect(group).toContainElement(rowOf('Measure the flour'));

    await userEvent.click(within(rowOf('Measure the flour')).getByRole('button', { name: 'Add to Nov 9 to 15' }));
    await waitFor(async () => expect(await nextMinutesOf(t, 't5')).toBe(60));
    expect(await minutesOf(t, 't5')).toBeNull();
    expect(await screen.findByText('Moved Measure the flour to Nov 9 to 15.')).toBeInTheDocument();
    await waitFor(() => expect(within(rowOf('Measure the flour')).getByRole('button', { name: 'Add to Nov 9 to 15' })).toHaveAttribute('aria-pressed', 'true'));
    // The week that's on turns it off.
    await userEvent.click(within(rowOf('Measure the flour')).getByRole('button', { name: 'Add to Nov 9 to 15' }));
    await waitFor(async () => expect(await nextMinutesOf(t, 't5')).toBeNull());
    expect(await screen.findByText('Removed Measure the flour from Nov 9 to 15.')).toBeInTheDocument();

    await userEvent.click(within(rowOf('Measure the flour')).getByRole('button', { name: 'Drop Measure the flour' }));
    await waitFor(async () => expect((await getRecord(t.db, 'task', 't5'))?.cancelled_at).toBeTruthy());
    expect(await screen.findByText('Dropped Measure the flour.')).toBeInTheDocument();
    // Dropped, it stays where it was, struck through, with its own Undo.
    const dropped = within(group).getByText('Measure the flour').closest('li')!;
    expect(dropped).toHaveTextContent(/Dropped/);
    await userEvent.click(within(dropped).getByRole('button', { name: 'Undo drop: Measure the flour' }));
    await waitFor(async () => expect((await getRecord(t.db, 'task', 't5'))?.cancelled_at).toBeFalsy());
    expect(await within(rowOf('Measure the flour')).findByRole('button', { name: 'Drop Measure the flour' })).toBeInTheDocument();
  });

  it('on phone, one added from Needs a new time is listed under its project in Planned', async () => {
    await openPlanning({ step: 1, layout: 'phone', seed: seedCarried });
    const group = await screen.findByRole('region', { name: 'Needs a new time' });
    await userEvent.click(within(group).getByRole('button', { name: 'Add to Nov 2 to 8' }));
    await screen.findByText('Added Measure the flour to this week, 1h.');
    await userEvent.click(screen.getByRole('button', { name: /^Planned, \d+ tasks?$/ }));
    const list = screen.getByRole('region', { name: 'In this week' });
    expect(within(list).getByRole('button', { name: 'Change time: Measure the flour, 1h' })).toBeInTheDocument();
  });

  it('a task that needs a new time ticked done stays in the group, struck through', async () => {
    const t = await openPlanning({ step: 1, seed: seedCarried });
    const group = await screen.findByRole('region', { name: 'Needs a new time' });
    await userEvent.click(within(group).getByRole('checkbox', { name: 'Mark done: Measure the flour' }));
    await waitFor(async () => expect((await getRecord(t.db, 'task', 't5'))?.done_at).toBeTruthy());
    expect(within(group).getByRole('checkbox', { name: 'Mark done: Measure the flour' })).toBeChecked();
    expect(within(cardOf('Learn to bake bread')).queryByText('Measure the flour')).toBeNull();
  });
});

async function seedTwoOverdue(w: Writer) {
  await seedWeek(w);
  await w.create('project', { title: 'Sort the photos', state: 'active', start: '2026-07-01', end: '2026-11-06' }, 'photos');
  await w.create('milestone', { project_id: 'photos', title: 'Scan the albums', due: '2026-09-28' }, 'scan');
  await w.create('task', { kind: 'project', project_id: 'photos', milestone_id: 'scan', title: 'Scan the last box', estimate_min: 90 }, 'p2');
}

describe('Pick tasks: two or more overdue milestones', () => {
  it('opens with one line for them, and each stays in its project as red text with no buttons', async () => {
    await openPlanning({ step: 1, seed: seedTwoOverdue });
    const line = await screen.findByRole('group', { name: '2 milestones overdue' });
    expect(line).toHaveTextContent('2 milestones overdueUpdate dates');
    // One text, which VoiceOver reads whole: WebKit on iOS gives each text node an element.
    expect(within(line).getByText('2 milestones overdue').lastChild).toHaveTextContent('2 milestones overdue');
    const report = cardOf('Write the report');
    expect(within(report).getByRole('heading', { name: 'Milestone: Gather notes, overdue since Oct 18' })).toBeInTheDocument();
    expect(within(report).queryByRole('button', { name: /Gather notes/ })).toBeNull();
    expect(line.compareDocumentPosition(report) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("Update dates moves the ticked ones by the step chosen, one past its project's end starting unticked, as one change with Undo", async () => {
    const t = await openPlanning({ step: 1, seed: seedTwoOverdue });
    await userEvent.click(await screen.findByRole('button', { name: 'Update dates' }));
    const sheet = screen.getByRole('dialog', { name: 'Overdue milestones' });
    expect(within(sheet).getByRole('button', { name: 'In 1 week' })).toHaveAttribute('aria-pressed', 'true');
    const notes = within(sheet).getByRole('checkbox', { name: 'Gather notes' });
    const scan = within(sheet).getByRole('checkbox', { name: 'Scan the albums' });
    expect(notes).toBeChecked();
    expect(scan).not.toBeChecked();
    expect(notes.closest('li')).toHaveTextContent('Gather notesWrite the reportNov 9, was Oct 18');
    expect(scan.closest('li')).toHaveTextContent('Scan the albumsSort the photosNov 9, was Sep 28Project ends Nov 6');
    // One text, which VoiceOver reads whole: WebKit on iOS gives each text node an element.
    expect(within(sheet).getByText('Nov 9, was Oct 18').childNodes).toHaveLength(1);
    expect(within(sheet).getByText('Project ends Nov 6').lastChild).toHaveTextContent('Project ends Nov 6');
    await userEvent.click(within(sheet).getByRole('button', { name: 'In 2 weeks' }));
    expect(within(sheet).getByRole('checkbox', { name: 'Gather notes' }).closest('li')).toHaveTextContent('Nov 16, was Oct 18');
    await userEvent.click(within(sheet).getByRole('button', { name: 'Update 1 date' }));
    expect(await screen.findByText('Kept Gather notes, due Nov 16.')).toBeInTheDocument();
    expect(screen.queryByRole('dialog', { name: 'Overdue milestones' })).toBeNull();
    expect((await getRecord(t.db, 'milestone', 'm1'))?.due).toBe('2026-11-16');
    expect((await getRecord(t.db, 'milestone', 'scan'))?.due).toBe('2026-09-28');
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(async () => expect((await getRecord(t.db, 'milestone', 'm1'))?.due).toBe('2026-10-18'));
  });

  it('ticking one past its end moves it too; with none ticked the button is off', async () => {
    const t = await openPlanning({ step: 1, seed: seedTwoOverdue });
    await userEvent.click(await screen.findByRole('button', { name: 'Update dates' }));
    const sheet = screen.getByRole('dialog', { name: 'Overdue milestones' });
    await userEvent.click(within(sheet).getByRole('checkbox', { name: 'Gather notes' }));
    expect(within(sheet).getByRole('button', { name: 'Update 0 dates' })).toHaveAttribute('aria-disabled', 'true');
    await userEvent.click(within(sheet).getByRole('checkbox', { name: 'Gather notes' }));
    await userEvent.click(within(sheet).getByRole('checkbox', { name: 'Scan the albums' }));
    await userEvent.click(within(sheet).getByRole('button', { name: 'Update 2 dates' }));
    expect(await screen.findByText('Kept 2 milestones, due Nov 9.')).toBeInTheDocument();
    expect((await getRecord(t.db, 'milestone', 'scan'))?.due).toBe('2026-11-09');
    expect((await getRecord(t.db, 'milestone', 'm1'))?.due).toBe('2026-11-09');
    await waitFor(() => expect(screen.queryByRole('group', { name: /milestones overdue$/ })).toBeNull());
  });

  it("a row's name opens its own choices: Mark done, Update date and Drop", async () => {
    const t = await openPlanning({ step: 1, seed: seedTwoOverdue });
    await userEvent.click(await screen.findByRole('button', { name: 'Update dates' }));
    const sheet = screen.getByRole('dialog', { name: 'Overdue milestones' });
    const answer = within(sheet).getByRole('button', { name: 'Answer: Scan the albums' });
    expect(answer).toHaveAttribute('aria-expanded', 'false');
    await userEvent.click(answer);
    for (const name of ['Mark done: Scan the albums', 'Update date: Scan the albums']) expect(within(sheet).getByRole('button', { name })).toBeInTheDocument();
    await userEvent.click(within(sheet).getByRole('button', { name: 'Drop Scan the albums' }));
    await waitFor(async () => expect((await getRecord(t.db, 'milestone', 'scan'))?.dropped_at).toBeTruthy());
    expect(await screen.findByText('Dropped Scan the albums.')).toBeInTheDocument();
  });
});

describe('Pick tasks: the week beside', () => {
  const week = () => screen.getByRole('region', { name: 'Planned' });

  it("shows the week's shape, projects, One offs and practices against open time, and each project against its aim", async () => {
    const t = await openPlanning({ step: 1, seed: seedWeek });
    await waitFor(() => expect(within(week()).getByText('One offs 1h 30m')).toBeInTheDocument());
    expect(within(week()).getByText('Projects 0m')).toBeInTheDocument();
    expect(within(week()).getByText('Practices 0m')).toBeInTheDocument();
    // The week's time is Does it fit's alone.
    expect(within(week()).queryByText(/ free/)).toBeNull();
    expect(within(week()).getByRole('img', { name: 'Weekly aim 4h, 0m planned, 4h short' })).toBeInTheDocument();
    expect(within(week()).getByText('0m of 4h')).toBeInTheDocument();
    expect(within(week()).getByRole('button', { name: 'One offs, 1h 30m planned' })).toHaveTextContent(/^One offs1h 30m$/);
    await userEvent.click(screen.getByRole('button', { name: 'Add 2h to this week: Collect the sources' }));
    await waitFor(async () => expect(await minutesOf(t, 't1')).toBe(120));
    expect(await within(week()).findByText('Projects 2h')).toBeInTheDocument();
    // The key's swatch is the other child.
    expect([...within(week()).getByText('Projects 2h').childNodes].filter((n) => n.nodeType === Node.TEXT_NODE)).toHaveLength(1);
    expect(within(week()).getByRole('button', { name: /^Continue to scheduling/ })).toBeInTheDocument();
  });

  it('says over capacity as a number, and in the announcement when adding', async () => {
    const big = async (w: Writer) => {
      await seedWeek(w);
      await w.create('task', { kind: 'one_off', title: 'Paint the house', estimate_min: 6000, schedule: { type: 'once' } }, 'o9');
    };
    await openPlanning({ step: 1, seed: big });
    await userEvent.click(await within(await screen.findByRole('region', { name: 'One offs' })).findByRole('button', { name: 'Add 100h to this week: Paint the house' }));
    expect(await within(screen.getByRole('region', { name: 'Does it fit?' })).findByText('3h 30m over')).toHaveClass('over');
    await waitFor(() => expect(said()).toBe('Paint the house added. 101h 30m planned, 3h 30m over.'));
  });

  it('Add suggested lists each task, ticked, at the time Schedule would give it, and Add N adds and places those left ticked as one change with Undo', async () => {
    const t = await openPlanning({ step: 1, seed: seedWeek });
    await screen.findByRole('region', { name: 'Planned' });
    await userEvent.click(await within(week()).findByRole('button', { name: 'Add suggested 8h' }));
    const sheet = screen.getByRole('dialog', { name: 'Add suggested' });
    expect(within(sheet).getByRole('heading', { name: 'Add suggested' })).toBeInTheDocument();
    expect(sheet).toHaveTextContent('3 of 3 · 8h');
    // One text, which VoiceOver reads whole: WebKit on iOS gives each text node an element.
    expect(within(sheet).getByText('3 of 3 · 8h').childNodes).toHaveLength(1);
    expect(within(sheet).getByText('2 need you').childNodes).toHaveLength(1);
    expect(within(sheet).getByText(/^\+8h/).firstChild).toHaveTextContent('+8h ·');
    expect(within(sheet).getAllByRole('checkbox').every((b) => (b as HTMLInputElement).checked)).toBe(true);
    // Under their projects, each with its time.
    const report = within(sheet).getByRole('group', { name: 'Write the report' });
    expect(within(report).getAllByRole('checkbox').map((b) => b.getAttribute('aria-label'))).toEqual(['Collect the sources', 'Write chapter one']);
    const time = within(report).getByRole('button', { name: /^Time for Collect the sources: (Mon|Tue|Wed|Thu|Fri|Sat|Sun) \d/ });
    // The week's grid shows each where it would go.
    expect(within(sheet).getAllByText(/^Collect the sources/).length).toBeGreaterThan(1);
    // A time opens Schedule's other times for it.
    await userEvent.click(time);
    const others = within(sheet).getByRole('group', { name: 'Other times for Collect the sources' });
    const other = within(others).getAllByRole('button')[0]!;
    const chosen = other.textContent!;
    // Open the day is phone's: desktop's grid shows every day already.
    expect(within(sheet).queryByRole('button', { name: /^Open the day/ })).toBeNull();
    await userEvent.click(other);
    expect(within(report).getByRole('button', { name: `Time for Collect the sources: ${chosen}` })).toBeInTheDocument();

    await userEvent.click(within(sheet).getByRole('checkbox', { name: 'Bake a test loaf' }));
    expect(sheet).toHaveTextContent('2 of 3 · 6h');
    expect(sheet).toHaveTextContent('+6h');
    await userEvent.click(within(sheet).getByRole('button', { name: 'Add 2' }));
    expect(await screen.findByText('Added and placed 2 tasks, 6h.')).toBeInTheDocument();
    expect(await minutesOf(t, 't1')).toBe(120);
    expect(await minutesOf(t, 't2')).toBe(240);
    expect(await minutesOf(t, 'b1')).toBeNull();
    const blocks = async () => (await listRecords(t.db, 'time_block')).filter((b) => !b.deleted_at && ['t1', 't2'].includes(b.task_id ?? ''));
    expect((await blocks()).length).toBeGreaterThanOrEqual(2);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Undo' })).toHaveFocus());
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(async () => expect(await minutesOf(t, 't1')).toBeNull());
    expect(await blocks()).toEqual([]);
    expect(await minutesOf(t, 'o1')).toBe(90);

    await userEvent.click(await within(week()).findByRole('button', { name: 'Add suggested 8h' }));
    await userEvent.click(within(screen.getByRole('dialog', { name: 'Add suggested' })).getByRole('button', { name: 'Close' }));
    expect(await minutesOf(t, 't1')).toBeNull();
  });

  it("Add suggested's footer counts what still needs you, and Show lists it over the sheet, which keeps its unticks", async () => {
    await openPlanning({ step: 1, seed: seedWeek });
    await userEvent.click(await within(await screen.findByRole('region', { name: 'Planned' })).findByRole('button', { name: 'Add suggested 8h' }));
    const sheet = screen.getByRole('dialog', { name: 'Add suggested' });
    await userEvent.click(within(sheet).getByRole('checkbox', { name: 'Bake a test loaf' }));
    await userEvent.click(within(sheet).getByRole('button', { name: /^Show the \d+ that need you/ }));
    const need = screen.getByRole('dialog', { name: /^Need you/ });
    await userEvent.click(within(need).getByRole('button', { name: 'Close' }));
    expect(within(screen.getByRole('dialog', { name: 'Add suggested' })).getByRole('checkbox', { name: 'Bake a test loaf' })).not.toBeChecked();
  });

  it('Change aims opens a popover that Save writes for this week only, with Undo, and Cancel drops', async () => {
    const t = await openPlanning({ step: 1, seed: seedWeek });
    await screen.findByRole('region', { name: 'Planned' });
    const plan = async () => getRecord(t.db, 'week_plan', weekPlanId(WEEK));
    await userEvent.click(await within(week()).findByRole('button', { name: 'Change aims for this week' }));
    let pop = screen.getByRole('dialog', { name: 'Aims for this week' });
    fireEvent.change(within(pop).getByLabelText('Aim for Write the report this week'), { target: { value: String(EST_STEPS.indexOf(60)) } });
    await userEvent.click(within(pop).getByRole('button', { name: "Skip this week's aim, Learn to bake bread" }));
    expect((await plan())?.aims).toBeUndefined();
    await userEvent.click(within(pop).getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Changed the aims for this week.')).toBeInTheDocument();
    expect((await plan())?.aims).toEqual({ report: 60 });
    expect((await plan())?.skipped_aims).toEqual(['bread']);
    expect((await getRecord(t.db, 'project', 'report'))?.weekly_aim).toBe(240);
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(async () => expect((await plan())?.aims).toEqual({}));
    expect((await plan())?.skipped_aims).toEqual([]);

    await userEvent.click(within(week()).getByRole('button', { name: 'Change aims for this week' }));
    pop = screen.getByRole('dialog', { name: 'Aims for this week' });
    fireEvent.change(within(pop).getByLabelText('Aim for Write the report this week'), { target: { value: String(EST_STEPS.indexOf(60)) } });
    await userEvent.click(within(pop).getByRole('button', { name: 'Cancel' }));
    expect((await plan())?.aims).toEqual({});
  });

  it('Change aims undoes from the undo history after its toast has gone', async () => {
    const t = await openPlanning({ step: 1, seed: seedWeek });
    await screen.findByRole('region', { name: 'Planned' });
    const plan = async () => getRecord(t.db, 'week_plan', weekPlanId(WEEK));
    await userEvent.click(await within(week()).findByRole('button', { name: 'Change aims for this week' }));
    const pop = screen.getByRole('dialog', { name: 'Aims for this week' });
    fireEvent.change(within(pop).getByLabelText('Aim for Write the report this week'), { target: { value: String(EST_STEPS.indexOf(60)) } });
    await userEvent.click(within(pop).getByRole('button', { name: 'Save' }));
    await screen.findByText('Changed the aims for this week.');
    expect(t.history.next().undo).toBe('Save');
    expect((await t.history.undo()).kind).toBe('done');
    expect((await plan())?.aims).toEqual({});
    expect((await plan())?.skipped_aims).toEqual([]);
  });

  it('takes a typed aim, where a number on its own is hours, and Esc and Enter stop at the field', async () => {
    const t = await openPlanning({ step: 1, seed: seedWeek });
    await screen.findByRole('region', { name: 'Planned' });
    await userEvent.click(await within(week()).findByRole('button', { name: 'Change aims for this week' }));
    const pop = screen.getByRole('dialog', { name: 'Aims for this week' });
    await typeTime(pop, 'Aim for Write the report this week', '20', () => {
      expect(screen.getByRole('dialog', { name: 'Aims for this week' })).toBeInTheDocument();
    });
    expect((await getRecord(t.db, 'week_plan', weekPlanId(WEEK)))?.aims).toBeUndefined();
    await userEvent.click(within(pop).getByRole('button', { name: 'Save' }));
    await waitFor(async () => expect((await getRecord(t.db, 'week_plan', weekPlanId(WEEK)))?.aims).toEqual({ report: 1200 }));
  });
});

describe('Pick tasks: select mode', () => {
  const select = () => screen.getByRole('button', { name: 'Select', pressed: false });
  const bar = () => screen.getByRole('region', { name: 'Selected tasks' });

  it('ticks rows to add together, previewing the fit, with one toast and Undo', async () => {
    const t = await openPlanning({ step: 1, seed: seedWeek });
    await userEvent.click(await screen.findByRole('button', { name: 'Select' }));
    expect(screen.getByRole('button', { name: 'Select', pressed: true })).toBeInTheDocument();
    const boxes = screen.getAllByRole('checkbox', { name: /^Select / });
    await waitFor(() => expect(boxes[0]).toHaveFocus());
    expect(screen.queryByRole('checkbox', { name: /^Mark done:/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /to this week: / })).toBeNull();
    expect(screen.getByRole('checkbox', { name: 'Select Paint the fence, in this week' }).closest('li')).toHaveTextContent('In this week · 1h 30m');
    expect(screen.getByText('In this week · 1h 30m').childNodes).toHaveLength(1);

    await userEvent.click(screen.getByRole('checkbox', { name: 'Select Collect the sources' }));
    await userEvent.click(screen.getByRole('checkbox', { name: 'Select Bake a test loaf' }));
    expect(bar()).toHaveTextContent('2 selected · 4h');
    expect(within(screen.getByRole('region', { name: 'Does it fit?' })).getByText('+4h if added: 5h 30m planned')).toBeInTheDocument();
    expect(within(bar()).getByRole('button', { name: 'Remove from this week' })).toHaveAttribute('aria-disabled', 'true');
    await userEvent.click(within(bar()).getByRole('button', { name: 'Remove from this week' }));
    expect(await minutesOf(t, 'o1')).toBe(90);
    // The week planned is chosen to start, as in the add forms; Add adds to it.
    expect(within(bar()).getByRole('button', { name: 'Add to Nov 2 to 8' })).toHaveAttribute('aria-pressed', 'true');
    await userEvent.click(within(bar()).getByRole('button', { name: 'Add 2 tasks to Nov 2 to 8' }));
    expect(await screen.findByText('Added 2 tasks, 4h.')).toBeInTheDocument();
    expect(await minutesOf(t, 't1')).toBe(120);
    expect(await minutesOf(t, 'b1')).toBe(120);
    expect(select()).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Undo' })).toHaveFocus());
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(async () => expect(await minutesOf(t, 't1')).toBeNull());
    expect(await minutesOf(t, 'b1')).toBeNull();
  });

  it('adds the chosen tasks to the week after, moving those already in the week planned, with one toast and Undo', async () => {
    const t = await openPlanning({ step: 1, seed: seedWeek });
    await userEvent.click(await screen.findByRole('button', { name: 'Select' }));
    await userEvent.click(screen.getByRole('checkbox', { name: 'Select Collect the sources' }));
    await userEvent.click(screen.getByRole('checkbox', { name: 'Select Paint the fence, in this week' }));
    // The week is chosen on the same pill line as everywhere else, named by its dates, then Add adds there.
    const weeks = within(bar()).getByRole('group', { name: 'Add to a week' });
    expect(within(weeks).getAllByRole('button').map((b) => [b.textContent, b.getAttribute('aria-pressed')])).toEqual([
      ['Nov 2 to 8', 'true'],
      ['Nov 9 to 15', 'false'],
    ]);
    expect(within(bar()).queryByRole('button', { name: /^Add to this week$/ })).toBeNull();
    await userEvent.click(within(weeks).getByRole('button', { name: 'Add to Nov 9 to 15' }));
    const add = within(bar()).getByRole('button', { name: 'Add 2 tasks to Nov 9 to 15' });
    expect(add).toHaveClass('pri');
    expect(add).toHaveTextContent(/^Add$/);
    await userEvent.click(add);
    expect(await screen.findByText('Added 2 tasks to Nov 9 to 15, 3h 30m.')).toBeInTheDocument();
    expect(await nextMinutesOf(t, 't1')).toBe(120);
    expect(await nextMinutesOf(t, 'o1')).toBe(90);
    expect(await minutesOf(t, 'o1')).toBeNull();
    expect(t.history.next().undo).toBe('Add to next week');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Undo' })).toHaveFocus());
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(async () => expect(await nextMinutesOf(t, 't1')).toBeNull());
    expect(await nextMinutesOf(t, 'o1')).toBeNull();
    expect(await minutesOf(t, 'o1')).toBe(90);
  });

  it('takes W and N on its pill line, and adds nothing with neither week on', async () => {
    await openPlanning({ step: 1, seed: seedWeek });
    await userEvent.click(await screen.findByRole('button', { name: 'Select' }));
    await userEvent.click(screen.getByRole('checkbox', { name: 'Select Collect the sources' }));
    const pill = within(bar()).getByRole('button', { name: 'Add to Nov 2 to 8' });
    expect(pill).toHaveAttribute('aria-keyshortcuts', 'W');
    pill.focus();
    await userEvent.keyboard('n');
    expect(within(bar()).getByRole('button', { name: 'Add to Nov 9 to 15' })).toHaveAttribute('aria-pressed', 'true');
    await userEvent.keyboard('n');
    expect(within(bar()).getByRole('button', { name: 'Add to Nov 9 to 15' })).toHaveAttribute('aria-pressed', 'false');
    expect(within(bar()).getByRole('button', { name: 'Add 1 task' })).toHaveAttribute('aria-disabled', 'true');
    await userEvent.keyboard('w');
    expect(within(bar()).getByRole('button', { name: 'Add to Nov 2 to 8' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('removing several from the week asks once about all their blocks still to come', async () => {
    const t = await openPlanning({
      step: 1,
      seed: async (w) => {
        await seedWeek(w);
        for (const [task, id] of [['t1', 'k1'], ['b1', 'k2']] as const) {
          await setWeekPick(w, WEEK, task, 120);
          await w.create('time_block', { task_id: task, start: localToInstant('2026-11-03', 9 * 60, 'America/Chicago'), end: localToInstant('2026-11-03', 9 * 60 + 30, 'America/Chicago'), tz: 'America/Chicago' }, id);
        }
      },
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Select' }));
    await userEvent.click(screen.getByRole('checkbox', { name: 'Select Collect the sources, in this week' }));
    await userEvent.click(screen.getByRole('checkbox', { name: 'Select Bake a test loaf, in this week' }));
    await userEvent.click(within(bar()).getByRole('button', { name: 'Remove from this week' }));
    const ask = await screen.findByRole('dialog', { name: 'Remove 2 tasks from this week' });
    expect(within(ask).getAllByRole('button').map((b) => b.textContent)).toEqual(['Keep them', 'Take their 2 blocks off too']);
    await userEvent.click(within(ask).getByRole('button', { name: 'Take their 2 blocks off too' }));
    expect(await screen.findByText('Removed 2 tasks from this week, and removed their 2 blocks from the calendar.')).toBeInTheDocument();
    expect([await minutesOf(t, 't1'), await minutesOf(t, 'b1')]).toEqual([null, null]);
    expect((await getRecord(t.db, 'time_block', 'k2'))?.cancelled).toBe(true);
  });

  it('removes from the week and finishes together, and Cancel puts focus back on Select', async () => {
    const t = await openPlanning({ step: 1, seed: seedWeek });
    await userEvent.click(await screen.findByRole('button', { name: 'Select' }));
    await userEvent.click(screen.getByRole('checkbox', { name: 'Select Paint the fence, in this week' }));
    await userEvent.click(within(bar()).getByRole('button', { name: 'Remove from this week' }));
    expect(await screen.findByText('Removed Paint the fence from this week.')).toBeInTheDocument();
    expect(await minutesOf(t, 'o1')).toBeNull();

    await userEvent.click(select());
    await userEvent.click(screen.getByRole('checkbox', { name: 'Select Write chapter one' }));
    await userEvent.click(screen.getByRole('checkbox', { name: 'Select Collect the sources' }));
    await userEvent.click(within(bar()).getByRole('button', { name: 'Mark done' }));
    expect(await screen.findByText('2 tasks done.')).toBeInTheDocument();
    expect((await getRecord(t.db, 'task', 't2'))?.done_at).toBeTruthy();
    expect((await getRecord(t.db, 'task', 't1'))?.done_at).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(async () => expect((await getRecord(t.db, 'task', 't2'))?.done_at).toBeFalsy());

    await userEvent.click(select());
    await userEvent.click(within(bar()).getByRole('button', { name: /^Select all shown/ }));
    expect(bar()).toHaveTextContent(/^\d+ selected/);
    await userEvent.click(within(bar()).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('region', { name: 'Selected tasks' })).toBeNull();
    expect(select()).toHaveFocus();
  });
});

describe('Pick tasks: the rows in Planned', () => {
  const card = () => screen.getByRole('region', { name: 'Planned' });
  const row = async (name: RegExp) => within(await screen.findByRole('region', { name: 'Planned' })).findByRole('button', { name });
  const time = (at: string, title: string) => within(screen.getByRole('dialog', { name: 'Write the report' })).getByRole('button', { name: `${at} this week: ${title}` });
  // The report has 2h picked of its two tasks and its chapter 1h, One offs the fence, and one practice waits on five days.
  const seedPlanned = async (w: Writer) => {
    await seedWeek(w);
    await setWeekPick(w, WEEK, 't1', 120);
    await setWeekPick(w, WEEK, 't2', 60);
    await w.create('project', { title: 'Build the shed', state: 'active', start: '2026-09-01', end: '2027-06-30' }, 'shed');
    await w.create('task', { kind: 'project', project_id: 'shed', title: 'Draw the plans', estimate_min: 45 }, 's1');
    await w.create('practice', { title: 'Morning stretch', target_min: 30, per: 'day', days: [2, 3, 4], state: 'active' }, 'stretch');
  };

  it('are projects, practices and One offs, each with its mark, and leave out a project with nothing planned and no aim', async () => {
    const t = await openPlanning({ step: 1, seed: seedPlanned });
    const report = await row(/^Write the report, /);
    expect(report).toHaveAccessibleName('Write the report, 3h of 4h planned');
    expect(report.querySelector('.projmark')).toHaveAttribute('aria-hidden', 'true');
    expect(within(card()).getByRole('list', { name: 'Projects' })).toContainElement(report);
    expect((await row(/^Practices/)).querySelector('.projmark')).toHaveClass('pr');
    expect(await row(/^Practices/)).toHaveAccessibleName('Practices, 1h 30m planned');
    expect((await row(/^One offs/)).querySelector('.projmark')).toHaveClass('oo');
    expect(card()).not.toHaveTextContent(/no aim/);
    // An aim with nothing toward it still shows; a project with neither has no row until something in it is planned.
    expect(await row(/^Learn to bake bread, 0m of 2h planned$/)).toBeInTheDocument();
    expect(within(card()).queryByRole('button', { name: /^Build the shed/ })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Add 45m to this week: Draw the plans' }));
    await waitFor(async () => expect(await minutesOf(t, 's1')).toBe(45));
    expect(await row(/^Build the shed, 45m planned$/)).toBeInTheDocument();
  });

  it("a project's opens its tasks in the week, with their times, whose names open the task's popup", async () => {
    await openPlanning({ step: 1, seed: seedPlanned });
    const report = await row(/^Write the report, /);
    expect(report).toHaveAttribute('aria-expanded', 'false');
    await userEvent.click(report);
    expect(report).toHaveAttribute('aria-expanded', 'true');
    const popup = screen.getByRole('dialog', { name: 'Write the report' });
    expect(popup).toHaveFocus();
    expect(within(popup).getByText('2 tasks · 3h')).toBeInTheDocument();
    expect(within(popup).getAllByRole('listitem').map((x) => within(x).getAllByRole('button')[0]!.textContent)).toEqual(['Collect the sources', 'Write chapter one']);
    await userEvent.click(within(popup).getByRole('button', { name: 'Collect the sources' }));
    await popupOf('Collect the sources');
    await userEvent.keyboard('{Escape}');
    // It's still there, under the task's popup, which gives focus back to the name.
    expect(screen.getByRole('dialog', { name: 'Write the report' })).toBe(popup);
    await waitFor(() => expect(within(popup).getByRole('button', { name: 'Collect the sources' })).toHaveFocus());
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('dialog', { name: 'Write the report' })).toBeNull();
    expect(report).toHaveFocus();
    // Pressed again while it's open, the row closes it.
    await userEvent.click(report);
    await userEvent.click(report);
    expect(screen.queryByRole('dialog', { name: 'Write the report' })).toBeNull();
  });

  it('a time changes there, past what is left of the task by raising its estimate, with Undo', async () => {
    const t = await openPlanning({ step: 1, seed: seedPlanned });
    await userEvent.click(await row(/^Write the report, /));
    await userEvent.click(time('2h', 'Collect the sources'));
    const slider = screen.getByRole('slider', { name: 'This week' });
    expect(slider).toHaveFocus();
    fireEvent.keyDown(slider, { key: 'PageDown' });
    await waitFor(async () => expect(await minutesOf(t, 't1')).toBe(90));
    expect((await getRecord(t.db, 'task', 't1'))?.estimate_min).toBe(120);
    expect(await screen.findByText('Collect the sources, 1h 30m this week.')).toBeInTheDocument();
    expect(await screen.findByText('2 tasks · 2h 30m')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(async () => expect(await minutesOf(t, 't1')).toBe(120));
    // Undo is a press outside that leaves it open.
    await waitFor(() => expect(time('2h', 'Collect the sources')).toBeInTheDocument());
    fireEvent.keyDown(screen.getByRole('slider', { name: 'This week' }), { key: 'PageUp' });
    await waitFor(async () => expect(await minutesOf(t, 't1')).toBe(150));
    expect((await getRecord(t.db, 'task', 't1'))?.estimate_min).toBe(150);
    expect(await screen.findByText('Collect the sources, 2h 30m this week, 2h 30m estimate.')).toBeInTheDocument();
  });

  it('removing a task goes on to the next, and with none left the popup says so and gives focus to the card', async () => {
    const t = await openPlanning({
      step: 1,
      seed: async (w) => {
        await seedPlanned(w);
        await w.create('week_plan', { week_start: WEEK, aims: { report: 0 } }, weekPlanId(WEEK));
      },
    });
    await userEvent.click(await row(/^Write the report, 3h planned$/));
    const popup = screen.getByRole('dialog', { name: 'Write the report' });
    await userEvent.click(within(popup).getByRole('button', { name: 'Remove Collect the sources from this week' }));
    expect(await screen.findByText('Removed Collect the sources from this week.')).toBeInTheDocument();
    const last = within(popup).getByRole('button', { name: 'Remove Write chapter one from this week' });
    await waitFor(() => expect(last).toHaveFocus());
    await userEvent.click(last);
    expect(await within(popup).findByText('Nothing planned.')).toBeInTheDocument();
    expect(await minutesOf(t, 't2')).toBeNull();
    await waitFor(() => expect(popup).toHaveFocus());
    await userEvent.keyboard('{Escape}');
    expect(within(card()).queryByRole('button', { name: /^Write the report/ })).toBeNull();
    expect(within(card()).getByRole('heading', { name: 'Planned' })).toHaveFocus();
  });

  it("time on the calendar is the least a task's can be", async () => {
    const t = await openPlanning({
      step: 1,
      seed: async (w) => {
        await seedPlanned(w);
        await w.create('time_block', { task_id: 't1', start: localToInstant('2026-11-04', 9 * 60, 'America/Chicago'), end: localToInstant('2026-11-04', 10 * 60, 'America/Chicago'), tz: 'America/Chicago' }, 'k1');
      },
    });
    await userEvent.click(await row(/^Write the report, /));
    await userEvent.click(time('2h', 'Collect the sources'));
    expect(screen.getByText('1h on your calendar')).toBeInTheDocument();
    fireEvent.keyDown(screen.getByRole('slider', { name: 'This week' }), { key: 'Home' });
    await waitFor(async () => expect(await minutesOf(t, 't1')).toBe(60));
    await waitFor(() => expect(time('1h', 'Collect the sources')).toBeInTheDocument());
  });

  it("One offs opens its tasks, and Practices each practice, whose name opens its popup and which can be skipped this week", async () => {
    const t = await openPlanning({ step: 1, seed: seedPlanned });
    await userEvent.click(await row(/^One offs, 1h 30m planned$/));
    expect(within(screen.getByRole('dialog', { name: 'One offs' })).getByRole('button', { name: 'Paint the fence' })).toBeInTheDocument();
    // Another row's press closes this one and opens that.
    await userEvent.click(await row(/^Practices/));
    expect(screen.queryByRole('dialog', { name: 'One offs' })).toBeNull();
    const popup = screen.getByRole('dialog', { name: 'Practices' });
    expect(within(popup).getByText('1 practice · 1h 30m')).toBeInTheDocument();
    await userEvent.click(within(popup).getByRole('button', { name: 'Morning stretch' }));
    await waitFor(() => expect(t.nav().overlay).toEqual({ area: 'practice', params: { practice: 'stretch' } }));
    await userEvent.keyboard('{Escape}');
    await userEvent.click(within(popup).getByRole('button', { name: 'Skip Morning stretch this week' }));
    expect(await screen.findByText('Skipped Morning stretch this week.')).toBeInTheDocument();
    expect((await getRecord(t.db, 'week_plan', weekPlanId(WEEK)))?.skipped_practices).toEqual(['stretch']);
    expect(await within(popup).findByText('Nothing planned.')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    expect(await within(popup).findByRole('button', { name: 'Morning stretch' })).toBeInTheDocument();
  });

  it("a goal's own tasks in the week have a row of their own, by its name", async () => {
    await openPlanning({
      step: 1,
      seed: async (w) => {
        await seedPlanned(w);
        await w.create('objective', { title: 'Speak Spanish', state: 'active' }, 'spanish');
        await w.create('project', { objective_id: 'spanish', title: 'Speak Spanish, No project', state: 'active', start: '2026-10-01', end: '2027-03-31' }, 'backlog:spanish');
        await w.create('task', { kind: 'project', project_id: 'backlog:spanish', title: 'Find a tutor', estimate_min: 30, order: 1 }, 'g1');
        await setWeekPick(w, WEEK, 'g1', 30);
      },
    });
    const goal = await row(/^Speak Spanish, 30m planned$/);
    expect(within(card()).getByRole('list', { name: 'No project' })).toContainElement(goal);
    await userEvent.click(goal);
    expect(within(screen.getByRole('dialog', { name: 'Speak Spanish' })).getByRole('button', { name: 'Find a tutor' })).toBeInTheDocument();
  });

  it('on phone it is a sheet, which says what was done in it, with Undo, at its foot', async () => {
    const t = await openPlanning({ step: 1, layout: 'phone', seed: seedPlanned });
    await userEvent.click(await screen.findByRole('button', { name: 'Planned, 3 tasks' }));
    await userEvent.click(await row(/^Write the report, /));
    const sheet = screen.getByRole('dialog', { name: 'Write the report' });
    expect(sheet).toHaveClass('sheet');
    // A tap, which in WebKit leaves focus on the sheet rather than the button.
    expect(sheet).toHaveFocus();
    fireEvent.click(within(sheet).getByRole('button', { name: 'Remove Write chapter one from this week' }));
    expect(await within(sheet).findByText('Removed Write chapter one from this week.')).toBeInTheDocument();
    await waitFor(() => expect(within(sheet).getByRole('button', { name: 'Remove Collect the sources from this week' })).toHaveFocus());
    await userEvent.click(within(sheet).getByRole('button', { name: 'Undo' }));
    await waitFor(async () => expect(await minutesOf(t, 't2')).toBe(60));
    await userEvent.click(within(sheet).getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog', { name: 'Write the report' })).toBeNull();
    expect(await row(/^Write the report, /)).toHaveFocus();
    // Closed, what's done in the step is a toast again.
    await userEvent.click(screen.getByRole('button', { name: 'Remove Paint the fence from this week' }));
    await waitFor(() => expect(screen.getByText('Removed Paint the fence from this week.').closest('.toast')).not.toBeNull());
  });

  it("on phone what a task's popup over it saved is said in the sheet too, with Undo, as the popup closes", async () => {
    const t = await openPlanning({ step: 1, layout: 'phone', seed: seedPlanned });
    await userEvent.click(await screen.findByRole('button', { name: 'Planned, 3 tasks' }));
    await userEvent.click(await row(/^Write the report, /));
    const sheet = screen.getByRole('dialog', { name: 'Write the report' });
    await userEvent.click(within(sheet).getByRole('button', { name: 'Collect the sources' }));
    const popup = await popupOf('Collect the sources');
    fireEvent.keyDown(within(popup).getByRole('slider', { name: 'Time estimate' }), { key: 'PageUp' });
    await userEvent.click(within(popup).getByRole('button', { name: 'Save' }));
    expect(await within(sheet).findByText(/^Saved Collect the sources\./)).toBeInTheDocument();
    expect(document.querySelector('.toast')).toBeNull();
    const saved = (await getRecord(t.db, 'task', 't1'))?.estimate_min;
    await userEvent.click(within(sheet).getByRole('button', { name: 'Undo' }));
    await waitFor(async () => expect((await getRecord(t.db, 'task', 't1'))?.estimate_min).toBe(120));
    expect(saved).not.toBe(120);
  });
});

describe('Pick tasks on phone', () => {
  it("This week's task names open the task's popup", async () => {
    await openPlanning({ step: 1, layout: 'phone', seed: seedWeek });
    await userEvent.click(await screen.findByRole('button', { name: 'Planned, 1 task' }));
    await userEvent.click(within(screen.getByRole('region', { name: 'In this week' })).getByRole('button', { name: 'Paint the fence' }));
    expect(within(await screen.findByRole('dialog', { name: 'Paint the fence' })).getByRole('button', { name: 'Delete task…' })).toBeVisible();
  });

  it('shows the list under tabs, Tasks and Planned', async () => {
    const t = await openPlanning({ step: 1, layout: 'phone', seed: seedWeek });
    const projects = await screen.findByRole('button', { name: 'Tasks', pressed: true });
    const thisWeek = screen.getByRole('button', { name: 'Planned, 1 task' });
    expect(thisWeek).toHaveTextContent('Planned · 1');
    expect(projects).toBeInTheDocument();
    const report = cardOf('Write the report');
    await userEvent.click(within(report).getByRole('button', { name: 'Add 2h to this week: Collect the sources' }));
    await waitFor(async () => expect(await minutesOf(t, 't1')).toBe(120));
    expect(screen.getByText('Collect the sources added. 3h 30m planned, 94h 30m free of 98h.')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Planned, 2 tasks' }));
    expect(screen.getByRole('button', { name: 'Planned, 2 tasks', pressed: true })).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Planned' })).toHaveTextContent('Projects 2h');
    // Named apart from This week, which goes back to the current week.
    expect(within(screen.getByRole('region', { name: 'Planned' })).getByRole('heading', { name: 'Planned' })).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Write the report' })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Change time: Paint the fence, 1h 30m' }));
    expect(screen.getByRole('dialog', { name: 'Paint the fence' })).toBeInTheDocument();
    await userEvent.click(within(screen.getByRole('dialog', { name: 'Paint the fence' })).getByRole('button', { name: 'Cancel' }));
    await userEvent.click(screen.getByRole('button', { name: 'Remove Paint the fence from this week' }));
    await waitFor(async () => expect(await minutesOf(t, 'o1')).toBeNull());
    expect(await screen.findByText('Removed Paint the fence from this week.')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Undo' })).toHaveFocus());
  });

  it("Remove from this week on a task with a block still to come asks in a sheet; Keep it leaves the block", async () => {
    const t = await openPlanning({
      step: 1,
      layout: 'phone',
      seed: async (w) => {
        await seedWeek(w);
        await w.create('time_block', { task_id: 'o1', start: localToInstant('2026-11-04', 9 * 60, 'America/Chicago'), end: localToInstant('2026-11-04', 10 * 60, 'America/Chicago'), tz: 'America/Chicago' }, 'k1');
      },
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Planned, 1 task' }));
    await userEvent.click(screen.getByRole('button', { name: 'Remove Paint the fence from this week' }));
    const ask = await screen.findByRole('dialog', { name: 'Remove Paint the fence from this week' });
    expect(ask).toHaveClass('sheet');
    expect(within(ask).getAllByRole('button').map((b) => b.textContent)).toEqual(['', 'Keep it', 'Take its block off too']);
    expect(within(ask).getByRole('button', { name: 'Take its block off too' })).toHaveFocus();
    await userEvent.click(within(ask).getByRole('button', { name: 'Keep it' }));
    expect(await screen.findByText('Removed Paint the fence from this week.')).toBeInTheDocument();
    await waitFor(async () => expect(await minutesOf(t, 'o1')).toBeNull());
    expect((await getRecord(t.db, 'time_block', 'k1'))?.cancelled).toBeFalsy();
  });

  it('asks about overdue work on one line, where Answer opens the three choices in place, and Update date its date editor in a sheet', async () => {
    await openPlanning({ step: 1, layout: 'phone', seed: seedWeek });
    const ask = await screen.findByRole('group', { name: 'Milestone: Gather notes, overdue since Oct 18' });
    expect(cardOf('Write the report')).toContainElement(ask);
    expect(within(ask).getByRole('heading')).toHaveTextContent(/^Gather notes, overdue$/);
    const answer = within(ask).getByRole('button', { name: 'Answer: Gather notes, overdue since Oct 18' });
    expect(answer).toHaveAttribute('aria-expanded', 'false');
    expect(within(ask).queryByRole('button', { name: 'Update date: Gather notes' })).toBeNull();
    await userEvent.click(answer);
    expect(answer).toHaveAttribute('aria-expanded', 'true');
    const names = within(ask).getAllByRole('button').map((b) => b.getAttribute('aria-label'));
    expect(names).toEqual(['Answer: Gather notes, overdue since Oct 18', 'Mark done: Gather notes', 'Update date: Gather notes', 'Drop Gather notes']);
    await userEvent.click(within(ask).getByRole('button', { name: 'Update date: Gather notes' }));
    const sheet = screen.getByRole('dialog', { name: 'Date for Gather notes' });
    expect(within(sheet).getByRole('form', { name: 'Date for Gather notes' })).toBeInTheDocument();
    expect(within(sheet).getByRole('checkbox', { name: /^Add its open task/ })).toBeChecked();
  });

  it('Add suggested lists them with their times in a sheet, with no grid, and Add puts focus on the Undo that reverses it', async () => {
    const t = await openPlanning({ step: 1, layout: 'phone', seed: seedWeek });
    await userEvent.click(await screen.findByRole('button', { name: 'Add suggested 8h' }));
    const sheet = screen.getByRole('dialog', { name: 'Add suggested' });
    expect(sheet).toHaveClass('sheet');
    expect(within(sheet).getAllByText(/^Collect the sources/)).toHaveLength(1);
    await userEvent.click(within(sheet).getByRole('button', { name: 'Add 3' }));
    await waitFor(async () => expect(await minutesOf(t, 't2')).toBe(240));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Undo' })).toHaveFocus());
  });

  it("a time's Open the day goes to Schedule on that day, and going back opens Add suggested again with its unticks", async () => {
    const t = await openPlanning({ step: 1, layout: 'phone', seed: seedWeek });
    await userEvent.click(await screen.findByRole('button', { name: 'Add suggested 8h' }));
    const sheet = screen.getByRole('dialog', { name: 'Add suggested' });
    await userEvent.click(within(sheet).getByRole('checkbox', { name: 'Bake a test loaf' }));
    await userEvent.click(within(sheet).getByRole('button', { name: /^Time for Write chapter one: / }));
    const open = within(sheet).getByRole('button', { name: /^Open the day: / });
    const day = open.getAttribute('aria-label')!.replace('Open the day: ', '');
    await userEvent.click(open);
    expect(await screen.findByRole('heading', { name: day })).toBeInTheDocument();
    // The step's name says when it has nothing to decide, as here, where nothing is picked yet.
    expect(screen.getByRole('button', { name: /^Schedule\b/ })).toHaveAttribute('aria-current', 'step');
    // Looking adds nothing.
    expect(await minutesOf(t, 't2')).toBeNull();

    // Back by the Pick tab, since the phone's steps are tabs.
    await userEvent.click(screen.getByRole('button', { name: 'Pick' }));
    const back = await screen.findByRole('dialog', { name: 'Add suggested' });
    expect(within(back).getByRole('checkbox', { name: 'Bake a test loaf' })).not.toBeChecked();
    expect(within(back).getByRole('checkbox', { name: 'Write chapter one' })).toBeChecked();
    // Once closed, it opens afresh.
    await userEvent.click(within(back).getByRole('button', { name: 'Close' }));
    await userEvent.click(screen.getByRole('button', { name: 'Add suggested 8h' }));
    expect(within(screen.getByRole('dialog', { name: 'Add suggested' })).getByRole('checkbox', { name: 'Bake a test loaf' })).toBeChecked();
  });

  it("Open the day draws the time's task dashed at that time on the day in Schedule", async () => {
    await openPlanning({ step: 1, layout: 'phone', seed: seedWeek });
    await userEvent.click(await screen.findByRole('button', { name: 'Add suggested 8h' }));
    const sheet = screen.getByRole('dialog', { name: 'Add suggested' });
    const time = within(sheet).getByRole('button', { name: /^Time for Write chapter one: / });
    // Its name ends with the time's words, such as 'Tue 5pm'.
    const at = time.getAttribute('aria-label')!.split(' ').at(-1)!;
    await userEvent.click(time);
    await userEvent.click(within(sheet).getByRole('button', { name: /^Open the day: / }));
    const block = await screen.findByRole('img', { name: new RegExp(`^Write chapter one, suggested, ${at} to `) });
    expect(block).toHaveClass('blk', 'k-project', 's-suggested');
    // The phone's day runs from 6am at 48px an hour.
    const start = Array.from({ length: 17 * 4 }, (_, i) => DRAWN_DAY.from + i * 15).find((m) => formatTimeOfDay(m) === at)!;
    expect(block).toHaveStyle({ top: `${((start - DRAWN_DAY.from) * 48) / 60}px` });
  });

  it("Open the day sets the dashed time beside Schedule's own suggested time when they fall together, so neither's words cover the other's", async () => {
    await openPlanning({
      step: 1,
      layout: 'phone',
      seed: async (w) => {
        await seedWeek(w);
        await w.create('task', { kind: 'project', project_id: 'report', milestone_id: 'm2', title: 'Outline chapter two', estimate_min: 30 }, 't3');
      },
    });
    // Schedule's task is the one picked; Add suggested's loaf falls at one of the times Schedule suggests for it.
    await userEvent.click(await screen.findByRole('button', { name: /^Add .* to this week: Outline chapter two$/ }));
    await userEvent.click(screen.getByRole('button', { name: /^Add suggested/ }));
    const sheet = screen.getByRole('dialog', { name: 'Add suggested' });
    await userEvent.click(within(sheet).getByRole('button', { name: /^Time for Bake a test loaf: / }));
    await userEvent.click(within(sheet).getByRole('button', { name: /^Open the day: / }));
    const block = await screen.findByRole('img', { name: /^Bake a test loaf, suggested, / });
    const ghost = screen.getAllByRole('button', { name: /^Suggested .*: use this time$/ }).find((g) => g.style.top === block.style.top);
    expect(ghost, "Schedule's suggested time at the same time").toBeDefined();
    // Side by side, as blocks at the same time are: the same width, Schedule's first.
    expect(ghost!.style.width).not.toBe('');
    expect(block.style.width).toBe(ghost!.style.width);
    expect(block.style.left).not.toBe(ghost!.style.left);
  });

  it('More holds Change aims and Select', async () => {
    const t = await openPlanning({ step: 1, layout: 'phone', seed: seedWeek });
    const more = await screen.findByRole('button', { name: 'More: change aims, select' });
    await userEvent.click(more);
    await userEvent.click(within(screen.getByRole('dialog', { name: 'More' })).getByRole('button', { name: 'Change aims for this week' }));
    const aims = screen.getByRole('dialog', { name: 'Aims for this week' });
    await userEvent.click(within(aims).getByRole('button', { name: "Skip this week's aim, Learn to bake bread" }));
    await userEvent.click(within(aims).getByRole('button', { name: 'Save' }));
    await waitFor(async () => expect((await getRecord(t.db, 'week_plan', weekPlanId(WEEK)))?.skipped_aims).toEqual(['bread']));
    await userEvent.click(more);
    await userEvent.click(within(screen.getByRole('dialog', { name: 'More' })).getByRole('button', { name: 'Select' }));
    await userEvent.click(screen.getByRole('checkbox', { name: 'Select Collect the sources' }));
    const bar = screen.getByRole('region', { name: 'Selected tasks' });
    expect(bar).toHaveTextContent('1 selected · 2h');
    await userEvent.click(within(bar).getByRole('button', { name: 'Add 1 task to Nov 2 to 8' }));
    await waitFor(async () => expect(await minutesOf(t, 't1')).toBe(120));
  });

  it("a task's title opens its popup, with why it's suggested, which renames it, and its time button still adds it", async () => {
    const t = await openPlanning({ step: 1, layout: 'phone', seed: seedWeek });
    const card = await screen.findByRole('region', { name: 'Write the report' });
    await userEvent.click(within(card).getByRole('button', { name: 'Edit task Collect the sources' }));
    const popup = await popupOf('Collect the sources');
    expect(within(popup).getByText('Suggested: milestone overdue')).toBeInTheDocument();
    await renameIn(popup, 'Collect the sources', 'Collect the papers');
    await userEvent.click(within(popup).getByRole('button', { name: 'Save' }));
    await waitFor(async () => expect((await getRecord(t.db, 'task', 't1'))?.title).toBe('Collect the papers'));
    const renamed = await within(card).findByRole('button', { name: 'Edit task Collect the papers' });
    await waitFor(() => expect(renamed).toHaveFocus());
    await userEvent.click(within(card).getByRole('button', { name: 'Add 2h to this week: Collect the papers' }));
    await waitFor(async () => expect(await minutesOf(t, 't1')).toBe(120));
  });
});

describe('Pick tasks: estimates and Mark done', () => {
  // Outline chapter two has no estimate and an hour already on Wednesday's calendar.
  const placed = async (w: Writer) => {
    await seedUnestimated(w);
    await w.create('time_block', { task_id: 't3', start: localToInstant('2026-11-04', 18 * 60, 'America/Chicago'), end: localToInstant('2026-11-04', 19 * 60, 'America/Chicago'), tz: 'America/Chicago' });
  };
  const openReport = () => openCard('Write the report');

  it('takes a typed estimate in the time popover, where Esc and Enter stop at the field', async () => {
    const t = await openPlanning({
      step: 1,
      seed: async (w) => {
        await seedWeek(w);
        await setWeekPick(w, WEEK, 't1', 60);
      },
    });
    await openReport();
    await userEvent.click(await screen.findByRole('button', { name: /^(?!Add).* this week: Collect the sources$/ }));
    const pop = screen.getByRole('dialog', { name: 'Collect the sources' });
    const before = (await getRecord(t.db, 'task', 't1'))?.estimate_min;
    await typeTime(pop, 'Estimate', '5h 20m', async () => {
      expect(screen.getByRole('dialog', { name: 'Collect the sources' })).toBeInTheDocument();
      expect((await getRecord(t.db, 'task', 't1'))?.estimate_min).toBe(before);
    });
    await userEvent.click(within(pop).getByRole('button', { name: 'Save' }));
    await waitFor(async () => expect((await getRecord(t.db, 'task', 't1'))?.estimate_min).toBe(320));
  });

  it('a task stays listed when its new estimate is all on the calendar, saying so', async () => {
    const t = await openPlanning({ step: 1, seed: placed });
    await openReport();
    await userEvent.click(screen.getByRole('button', { name: 'Add to this week: Outline chapter two' }));
    const pop = screen.getByRole('dialog', { name: 'Outline chapter two' });
    // With no estimate there's nothing to take a share of, so it says what's on the calendar.
    expect(within(pop).getByText('1h is on your calendar this week.').childNodes).toHaveLength(1);
    expect(within(pop).queryByRole('slider', { name: 'This week' })).toBeNull();
    setEstimate(within(pop).getByRole('slider', { name: 'Estimate' }), 60);
    expect(within(pop).getByText('All 1h is on your calendar this week.')).toBeInTheDocument();
    expect(within(pop).queryByRole('slider', { name: 'This week' })).toBeNull();
    await userEvent.click(within(pop).getByRole('button', { name: 'Save' }));
    await waitFor(async () => expect((await getRecord(t.db, 'task', 't3'))?.estimate_min).toBe(60));
    expect(await within(rowOf('Outline chapter two')).findByText('On the calendar')).toBeInTheDocument();
    expect(await minutesOf(t, 't3')).toBeNull();
    expect(within(rowOf('Outline chapter two')).queryByRole('button', { name: /to this week/ })).toBeNull();
    // Select mode says the same, not that it has no estimate.
    await userEvent.click(screen.getByRole('button', { name: 'Select' }));
    const selected = screen.getByRole('checkbox', { name: 'Select Outline chapter two' }).closest('li');
    expect(selected).toHaveTextContent('On the calendar');
    expect(selected).not.toHaveTextContent('No estimate');
  });

  // Write the abstract is in this week, and its whole 15 minutes are on Wednesday's calendar.
  const allPlaced = (minutes: number) => async (w: Writer) => {
    await seedWeek(w);
    await w.create('task', { kind: 'project', project_id: 'report', milestone_id: 'm2', title: 'Write the abstract', estimate_min: 15 }, 't4');
    await w.create('time_block', { task_id: 't4', start: localToInstant('2026-11-04', 18 * 60, 'America/Chicago'), end: localToInstant('2026-11-04', 18 * 60 + 15, 'America/Chicago'), tz: 'America/Chicago' });
    await setWeekPick(w, WEEK, 't4', minutes);
  };

  it("a task whose time is all on the calendar says so, with no This week slider, and Save leaves its week as it was", async () => {
    const t = await openPlanning({ step: 1, seed: allPlaced(15) });
    await openReport();
    const time = await screen.findByRole('button', { name: '15m of Write the abstract on your calendar this week' });
    expect(time).toHaveTextContent(/^15m on calendar/);
    await userEvent.click(time);
    const pop = screen.getByRole('dialog', { name: 'Write the abstract' });
    expect(within(pop).getByText('All 15m is on your calendar this week.')).toBeInTheDocument();
    expect(within(pop).queryByRole('slider', { name: 'This week' })).toBeNull();
    expect(within(pop).getByRole('slider', { name: 'Estimate' })).toHaveAttribute('aria-valuetext', '15m');
    for (const name of ['Mark done', 'Remove from this week', 'Save', 'Cancel']) expect(within(pop).getByRole('button', { name })).toBeInTheDocument();
    await userEvent.click(within(pop).getByRole('button', { name: 'Save' }));
    expect(screen.queryByRole('dialog', { name: 'Write the abstract' })).toBeNull();
    expect(await minutesOf(t, 't4')).toBe(15);
  });

  it('moves a task in the week to the week after from its time popover, with Undo, and offers it only once it is in the week', async () => {
    const t = await openPlanning({
      step: 1,
      seed: async (w) => {
        await seedWeek(w);
        await setWeekPick(w, WEEK, 't1', 60);
      },
    });
    await openReport();
    await userEvent.click(await screen.findByRole('button', { name: /^(?!Add).* this week: Collect the sources$/ }));
    const pop = screen.getByRole('dialog', { name: 'Collect the sources' });
    // Where the task is, on the same pill line as everywhere else: in the week planned.
    const weeks = within(pop).getByRole('group', { name: 'Add to a week' });
    expect(within(weeks).getByRole('button', { name: 'Add to Nov 2 to 8' })).toHaveAttribute('aria-pressed', 'true');
    expect(within(pop).queryByRole('button', { name: /^Move to/ })).toBeNull();
    await userEvent.click(within(weeks).getByRole('button', { name: 'Add to Nov 9 to 15' }));
    expect(screen.queryByRole('dialog', { name: 'Collect the sources' })).toBeNull();
    expect(await screen.findByText('Moved Collect the sources to Nov 9 to 15.')).toBeInTheDocument();
    expect(await minutesOf(t, 't1')).toBeNull();
    expect(await nextMinutesOf(t, 't1')).toBe(60);
    expect(t.history.next().undo).toBe('Move');
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(async () => expect(await minutesOf(t, 't1')).toBe(60));
    expect(await nextMinutesOf(t, 't1')).toBeNull();
  });

  it('offers no week pills in the time popover of a task not yet in the week, whose Save adds it', async () => {
    await openPlanning({ step: 1, seed: seedUnestimated });
    await userEvent.click(await screen.findByRole('button', { name: 'Add to this week: Outline chapter two' }));
    const pop = screen.getByRole('dialog', { name: 'Outline chapter two' });
    expect(within(pop).queryByRole('group', { name: 'Add to a week' })).toBeNull();
  });

  it("moves a task with N on the popover's pill line, and takes it out of the week by turning its week off", async () => {
    const t = await openPlanning({
      step: 1,
      seed: async (w) => {
        await seedWeek(w);
        await setWeekPick(w, WEEK, 't1', 60);
      },
    });
    await openReport();
    const time = () => screen.findByRole('button', { name: /^(?!Add).* this week: Collect the sources$/ });
    await userEvent.click(await time());
    let pill = within(screen.getByRole('dialog', { name: 'Collect the sources' })).getByRole('button', { name: 'Add to Nov 9 to 15' });
    expect(pill).toHaveAttribute('aria-keyshortcuts', 'N');
    pill.focus();
    await userEvent.keyboard('n');
    expect(await screen.findByText('Moved Collect the sources to Nov 9 to 15.')).toBeInTheDocument();
    expect(await nextMinutesOf(t, 't1')).toBe(60);
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(async () => expect(await minutesOf(t, 't1')).toBe(60));

    await userEvent.click(await time());
    pill = within(screen.getByRole('dialog', { name: 'Collect the sources' })).getByRole('button', { name: 'Add to Nov 2 to 8' });
    await userEvent.click(pill);
    expect(await screen.findByText('Removed Collect the sources from this week.')).toBeInTheDocument();
    expect(await minutesOf(t, 't1')).toBeNull();
    expect(await nextMinutesOf(t, 't1')).toBeNull();
  });

  it('a task partly on the calendar says how much is, under its This week slider', async () => {
    await openPlanning({
      step: 1,
      seed: async (w) => {
        await seedWeek(w);
        await w.create('time_block', { task_id: 't1', start: localToInstant('2026-11-04', 18 * 60, 'America/Chicago'), end: localToInstant('2026-11-04', 19 * 60, 'America/Chicago'), tz: 'America/Chicago' });
        await setWeekPick(w, WEEK, 't1', 60);
      },
    });
    await openReport();
    await userEvent.click(await screen.findByRole('button', { name: /^(?!Add).* this week: Collect the sources$/ }));
    const slider = within(screen.getByRole('dialog', { name: 'Collect the sources' })).getByRole('slider', { name: 'This week' });
    expect(slider).toHaveAttribute('aria-valuetext', '1h of 1h');
    expect(slider).toHaveAccessibleDescription('1h already on your calendar');
    expect(screen.getByText('1h already on your calendar')).toBeVisible();
    expect(screen.getByText('1h already on your calendar').childNodes).toHaveLength(1);
  });

  it('raising the estimate of a task all on the calendar brings back Planned, for the extra time', async () => {
    await openPlanning({ step: 1, seed: allPlaced(15) });
    await openReport();
    await userEvent.click(await screen.findByRole('button', { name: '15m of Write the abstract on your calendar this week' }));
    const pop = screen.getByRole('dialog', { name: 'Write the abstract' });
    setEstimate(within(pop).getByRole('slider', { name: 'Estimate' }), 45);
    expect(within(pop).getByRole('slider', { name: 'This week' })).toHaveAttribute('aria-valuetext', '30m of 30m');
    expect(within(pop).getByText('15m already on your calendar')).toBeInTheDocument();
    expect(within(pop).queryByText(/^All /)).toBeNull();
    setEstimate(within(pop).getByRole('slider', { name: 'Estimate' }), 15);
    expect(within(pop).queryByRole('slider', { name: 'This week' })).toBeNull();
    expect(within(pop).getByText('All 15m is on your calendar this week.')).toBeInTheDocument();
  });

  it('on phone, a task all on the calendar says so in its row, in Planned, and in select mode', async () => {
    // A share of 0m, as the owner's was: what's on the calendar is what's shown.
    await openPlanning({ step: 1, layout: 'phone', seed: allPlaced(0) });
    const tray = await screen.findByRole('region', { name: 'Write the report' });
    expect(within(tray).getByRole('button', { name: '15m of Write the abstract on your calendar this week' })).toHaveTextContent(/^15m on calendar/);
    await userEvent.click(screen.getByRole('button', { name: 'More: change aims, select' }));
    await userEvent.click(within(screen.getByRole('dialog', { name: 'More' })).getByRole('button', { name: 'Select' }));
    expect(screen.getByRole('checkbox', { name: 'Select Write the abstract, in this week' }).closest('li')).toHaveTextContent('In this week · 15m on calendar');
    await userEvent.click(within(screen.getByRole('region', { name: 'Selected tasks' })).getByRole('button', { name: 'Cancel' }));
    await userEvent.click(screen.getByRole('button', { name: 'Planned, 2 tasks' }));
    expect(screen.getByRole('button', { name: 'Change time: Write the abstract, 15m on calendar' })).toHaveTextContent('15m on calendar');
  });

  it('the time popover waits for Save, with Undo; Esc keeps a change, and Cancel drops it', async () => {
    const t = await openPlanning({ step: 1, seed: seedWeek });
    await openReport();
    await userEvent.click(screen.getByRole('button', { name: 'Add 2h to this week: Collect the sources' }));
    const time = await screen.findByRole('button', { name: '2h this week: Collect the sources' });
    await userEvent.click(time);
    let pop = screen.getByRole('dialog', { name: 'Collect the sources' });
    setEstimate(within(pop).getByRole('slider', { name: 'Estimate' }), 60);
    await userEvent.keyboard('{Escape}');
    expect(within(pop).getByRole('alert')).toHaveTextContent("Your changes aren't saved. Save them, or Cancel to drop them.");
    expect(within(pop).getByRole('button', { name: 'Save' })).toHaveFocus();
    await userEvent.click(within(pop).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog', { name: 'Collect the sources' })).toBeNull();
    expect((await getRecord(t.db, 'task', 't1'))?.estimate_min).toBe(120);

    await userEvent.click(time);
    pop = screen.getByRole('dialog', { name: 'Collect the sources' });
    // All of it was in the week, so the week's share follows the estimate.
    setEstimate(within(pop).getByRole('slider', { name: 'Estimate' }), 180);
    expect((await getRecord(t.db, 'task', 't1'))?.estimate_min).toBe(120);
    await userEvent.click(within(pop).getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Collect the sources, 3h this week, 3h estimate.')).toBeVisible();
    expect((await getRecord(t.db, 'task', 't1'))?.estimate_min).toBe(180);
    expect(await minutesOf(t, 't1')).toBe(180);
    expect(screen.queryByRole('dialog', { name: 'Collect the sources' })).toBeNull();
    await waitFor(() => expect(screen.getByRole('button', { name: '3h this week: Collect the sources' })).toHaveFocus());
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(async () => expect((await getRecord(t.db, 'task', 't1'))?.estimate_min).toBe(120));
    expect(await minutesOf(t, 't1')).toBe(120);
  });

  it('on phone, the time popover is a sheet that Save writes, and the circle ticks it in place', async () => {
    const t = await openPlanning({ step: 1, seed: seedWeek, layout: 'phone' });
    const tray = await screen.findByRole('region', { name: 'Write the report' });
    await userEvent.click(within(tray).getByRole('button', { name: 'Add 2h to this week: Collect the sources' }));
    await userEvent.click(await within(tray).findByRole('button', { name: '2h this week: Collect the sources' }));
    const sheet = screen.getByRole('dialog', { name: 'Collect the sources' });
    setEstimate(within(sheet).getByRole('slider', { name: 'Estimate' }), 60);
    await userEvent.click(within(sheet).getByRole('button', { name: 'Save' }));
    await waitFor(async () => expect((await getRecord(t.db, 'task', 't1'))?.estimate_min).toBe(60));
    await userEvent.click(within(tray).getByRole('checkbox', { name: 'Mark done: Collect the sources' }));
    await waitFor(() => expect(within(tray).getByRole('button', { name: 'Edit task Collect the sources, done' }).closest('li')).toHaveClass('done'));
  });
});

describe('Pick tasks: a day for a task', () => {
  const openReport = () => openCard('Write the report');

  it("starts with no day, and Add day gives a task one of the week's days, with Undo", async () => {
    const t = await openPlanning({
      step: 1,
      seed: async (w) => {
        await seedWeek(w);
        await setWeekPick(w, WEEK, 't1', 60);
      },
    });
    await openReport();
    await userEvent.click(await screen.findByRole('button', { name: '1h of 2h this week: Collect the sources' }));
    const pop = screen.getByRole('dialog', { name: 'Collect the sources' });
    expect(within(pop).queryByRole('combobox')).toBeNull();
    expect(within(pop).queryByRole('group', { name: 'Day' })).toBeNull();
    // A time is on its day, so it waits for one.
    expect(within(pop).queryByRole('button', { name: 'Add time' })).toBeNull();
    await userEvent.click(within(pop).getByRole('button', { name: 'Add day' }));
    // A one-row calendar of the planned week, Monday to Sunday: each day's letter over its date, today marked, none chosen.
    expect(within(pop).queryByRole('combobox')).toBeNull();
    const cal = within(pop).getByRole('radiogroup', { name: 'Day' });
    const days = within(cal).getAllByRole('radio');
    expect(days.map((d) => d.getAttribute('aria-label'))).toEqual([
      'Monday, November 2',
      'Tuesday, November 3',
      'Wednesday, November 4',
      'Thursday, November 5',
      'Friday, November 6',
      'Saturday, November 7',
      'Sunday, November 8',
    ]);
    expect(days.map((d) => d.textContent)).toEqual(['M2', 'T3', 'W4', 'T5', 'F6', 'S7', 'S8']);
    expect(days[0]).toHaveAttribute('aria-current', 'date');
    expect(days.filter((d) => d.getAttribute('aria-checked') === 'true')).toEqual([]);
    expect(days[0]).toHaveFocus();
    expect(within(pop).queryByRole('button', { name: 'Add time' })).toBeNull();
    // Arrow keys move between the days, choosing each; the chosen day tapped again is no day.
    await userEvent.keyboard('{ArrowRight}{ArrowRight}');
    expect(days[2]).toHaveFocus();
    expect(days[2]).toHaveAttribute('aria-checked', 'true');
    expect(within(pop).getByRole('button', { name: 'Add time' })).toBeInTheDocument();
    await userEvent.click(days[2]!);
    expect(days[2]).toHaveAttribute('aria-checked', 'false');
    expect(within(pop).queryByRole('button', { name: 'Add time' })).toBeNull();
    await userEvent.click(days[2]!);
    expect(days[2]).toHaveAttribute('aria-checked', 'true');
    // One stop in the Tab order, the chosen day; the arrows go round the ends.
    expect(days.map((d) => d.tabIndex)).toEqual([-1, -1, 0, -1, -1, -1, -1]);
    await userEvent.keyboard('{ArrowLeft}{ArrowLeft}{ArrowLeft}');
    expect(days[6]).toHaveFocus();
    expect(days[6]).toHaveAttribute('aria-checked', 'true');
    await userEvent.keyboard('{ArrowDown}{ArrowDown}{ArrowDown}{ArrowDown}{ArrowUp}');
    expect(days[2]).toHaveFocus();
    expect(days[2]).toHaveAttribute('aria-checked', 'true');
    expect(within(pop).getByRole('button', { name: 'Clear day' })).toBeInTheDocument();
    expect(within(pop).getByRole('button', { name: 'Add time' })).toBeInTheDocument();
    await userEvent.click(within(pop).getByRole('button', { name: 'Save' }));
    await waitFor(async () => expect((await getRecord(t.db, 'task', 't1'))?.schedule).toEqual({ type: 'once', from: '2026-11-04', to: null }));
    expect(await minutesOf(t, 't1')).toBe(60);
    expect(await screen.findByText('Collect the sources, Wed.')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(async () => expect((await getRecord(t.db, 'task', 't1'))?.schedule ?? null).toBeNull());
  });

  it('opened before an Undo is read back, it follows the task: what was undone goes, Save never puts it back, and what was changed there stays', async () => {
    const t = await openPlanning({
      step: 1,
      seed: async (w) => {
        await seedWeek(w);
        await setWeekPick(w, WEEK, 't1', 120);
      },
    });
    await openReport();
    const opener = () => screen.findByRole('button', { name: /this week: Collect the sources$/ });
    const popover = () => screen.getByRole('dialog', { name: 'Collect the sources' });
    const task = async () => {
      const r = (await getRecord(t.db, 'task', 't1'))!;
      return [(r.schedule?.type === 'once' && r.schedule.from) || null, r.between_from ?? null, r.between_to ?? null, r.estimate_min ?? null];
    };
    const change = async () => {
      await userEvent.click(await opener());
      setEstimate(within(popover()).getByRole('slider', { name: 'Estimate' }), 180);
      await userEvent.click(within(popover()).getByRole('button', { name: 'Add day' }));
      await userEvent.click(within(popover()).getByRole('radio', { name: 'Wednesday, November 4' }));
      await userEvent.click(within(popover()).getByRole('button', { name: 'Add time' }));
      fireEvent.change(within(popover()).getByLabelText('Start time'), { target: { value: '14:00' } });
      await userEvent.click(within(popover()).getByRole('button', { name: 'Save' }));
      await waitFor(async () => expect(await task()).toEqual(['2026-11-04', 840, null, 180]));
      await userEvent.click(await screen.findByRole('button', { name: '3h this week: Collect the sources' }));
      expect(within(popover()).getByRole('radio', { name: 'Wednesday, November 4' })).toBeChecked();
    };

    // The popover is open on the day, time and estimate as the Undo of all three comes back.
    await change();
    await t.history.undo();
    expect(await within(popover()).findByRole('button', { name: 'Add day' })).toBeInTheDocument();
    expect(within(popover()).queryByLabelText('Start time')).toBeNull();
    expect(within(popover()).getByRole('slider', { name: 'Estimate' })).toHaveValue(String(EST_STEPS.indexOf(120)));
    expect(within(popover()).getByRole('slider', { name: 'This week' })).toHaveAttribute('aria-valuetext', '2h of 2h');
    await userEvent.click(within(popover()).getByRole('button', { name: 'Save' }));
    expect(await task()).toEqual([null, null, null, 120]);

    // A day chosen before the Undo comes back is the person's, so it stays, and Save saves it alone.
    await change();
    await userEvent.click(within(popover()).getByRole('radio', { name: 'Friday, November 6' }));
    await t.history.undo();
    await waitFor(() => expect(within(popover()).queryByLabelText('Start time')).toBeNull());
    expect(within(popover()).getByRole('radio', { name: 'Friday, November 6' })).toBeChecked();
    await userEvent.click(within(popover()).getByRole('button', { name: 'Save' }));
    await waitFor(async () => expect(await task()).toEqual(['2026-11-06', null, null, 120]));
  });

  it('on phone, opened from Planned before an Undo is read back, it follows the task there too, even one the Undo takes out of the week', async () => {
    const t = await openPlanning({ step: 1, layout: 'phone', seed: seedUnestimated });
    const popover = () => screen.getByRole('dialog', { name: 'Paint the fence' });
    const task = async () => {
      const r = (await getRecord(t.db, 'task', 'o1'))!;
      return (r.schedule?.type === 'once' && r.schedule.from) || null;
    };
    await userEvent.click(await screen.findByRole('button', { name: 'Planned, 1 task' }));
    await userEvent.click(screen.getByRole('button', { name: /^Change time: Paint the fence/ }));
    await userEvent.click(within(popover()).getByRole('radio', { name: 'Friday, November 6' }));
    await userEvent.click(within(popover()).getByRole('button', { name: 'Save' }));
    await waitFor(async () => expect(await task()).toBe('2026-11-06'));
    await screen.findByText('Paint the fence, Fri.');
    await userEvent.click(screen.getByRole('button', { name: /^Change time: Paint the fence/ }));
    await waitFor(() => expect(within(popover()).getByRole('radio', { name: 'Friday, November 6' })).toBeChecked());
    await t.history.undo();
    await waitFor(() => expect(within(popover()).getByRole('radio', { name: 'Wednesday, November 4' })).toBeChecked());
    await userEvent.click(within(popover()).getByRole('button', { name: 'Save' }));
    expect(await task()).toBe('2026-11-04');

    // Added to the week with its time, then opened there as the Undo of that comes back: Save would add it again.
    await userEvent.click(screen.getByRole('button', { name: 'Tasks' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Add to this week: Outline chapter two' }));
    const sheet = () => screen.getByRole('dialog', { name: 'Outline chapter two' });
    setEstimate(within(sheet()).getByRole('slider', { name: 'Estimate' }), 60);
    await userEvent.click(within(sheet()).getByRole('button', { name: 'Save' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Planned, 2 tasks' }));
    await userEvent.click(screen.getByRole('button', { name: /^Change time: Outline chapter two/ }));
    expect(within(sheet()).getByRole('button', { name: 'Remove from this week' })).toBeInTheDocument();
    await t.history.undo();
    await waitFor(() => expect(within(sheet()).queryByRole('button', { name: 'Remove from this week' })).toBeNull());
  });

  it('takes a task out of this week when planning next week gives it a day there', async () => {
    const t = await openPlanning({
      step: 1,
      params: { week: '2026-11-09' },
      seed: async (w) => {
        await seedWeek(w);
        await setWeekPick(w, WEEK, 't1', 60);
        await setWeekPick(w, '2026-11-09', 't1', 60);
      },
    });
    const inWeek = async (week: string) => !(await getRecord(t.db, 'week_pick', weekPickId(week, 't1')))!.deleted_at;
    await openReport();
    await userEvent.click(await screen.findByRole('button', { name: /^1h of 2h .*: Collect the sources$/ }));
    const pop = screen.getByRole('dialog', { name: 'Collect the sources' });
    await userEvent.click(within(pop).getByRole('button', { name: 'Add day' }));
    await userEvent.click(within(pop).getByRole('radio', { name: 'Wednesday, November 11' }));
    await userEvent.click(within(pop).getByRole('button', { name: 'Save' }));
    await waitFor(async () => expect(await inWeek(WEEK)).toBe(false));
    expect(await inWeek('2026-11-09')).toBe(true);
    await userEvent.click(await screen.findByRole('button', { name: 'Undo' }));
    await waitFor(async () => expect(await inWeek(WEEK)).toBe(true));
  });

  it('adds a task not yet in the week when Save gives it a day', async () => {
    const t = await openPlanning({ step: 1, seed: seedUnestimated });
    await openReport();
    await userEvent.click(await screen.findByRole('button', { name: 'Add to this week: Outline chapter two' }));
    const pop = screen.getByRole('dialog', { name: 'Outline chapter two' });
    await userEvent.click(within(pop).getByRole('button', { name: 'Add day' }));
    await userEvent.click(within(pop).getByRole('radio', { name: 'Thursday, November 5' }));
    await userEvent.click(within(pop).getByRole('button', { name: 'Save' }));
    await waitFor(async () => expect((await getRecord(t.db, 'task', 't3'))?.schedule).toEqual({ type: 'once', from: '2026-11-05', to: null }));
    await waitFor(async () => expect(await pick(t, 't3')).toBeTruthy());
    expect((await pick(t, 't3'))?.deleted_at ?? null).toBeNull();
  });

  it('saves with neither a day nor a time, and Add day left unchosen changes nothing', async () => {
    const t = await openPlanning({ step: 1, seed: seedUnestimated });
    await openReport();
    await userEvent.click(await screen.findByRole('button', { name: 'Add to this week: Outline chapter two' }));
    const pop = screen.getByRole('dialog', { name: 'Outline chapter two' });
    await userEvent.click(within(pop).getByRole('button', { name: 'Add day' }));
    await userEvent.click(within(pop).getByRole('button', { name: 'Save' }));
    await waitFor(async () => expect(await pick(t, 't3')).toBeTruthy());
    const task = await getRecord(t.db, 'task', 't3');
    expect(task?.schedule ?? null).toBeNull();
    expect(task?.between_from ?? null).toBeNull();
  });

  it('suggests a one off due in the week and leaves it to be added, and says a day and a deadline apart', async () => {
    await openPlanning({
      step: 1,
      seed: async (w) => {
        await seedWeek(w);
        const due = (id: string, title: string, day: string, fields: Fields<'task'> = {}) =>
          w.create('task', { kind: 'one_off', title, estimate_min: 20, schedule: { type: 'once', from: day, to: null }, next_due: day, deadline: true, ...fields }, id);
        await due('gas', 'Pay the gas bill', '2026-11-06');
        await due('tax', 'File the tax return', '2026-11-20');
        await due('forms', 'Send the forms back', '2026-11-20', { planned_for: { from: '2026-11-05' } });
      },
    });
    const row = async (title: string) => (await screen.findByRole('button', { name: `Edit task ${title}` })).closest('li')!;
    expect(await row('Pay the gas bill')).toHaveTextContent('Suggested: due Nov 6');
    expect(within(await row('Pay the gas bill')).getByRole('button', { name: 'Add 20m to this week: Pay the gas bill' })).toBeInTheDocument();
    expect(await row('File the tax return')).toHaveTextContent('Due Nov 20');
    expect(await row('Send the forms back')).toHaveTextContent('Nov 5, due Nov 20');
    expect(within(await row('Send the forms back')).getByRole('button', { name: '20m this week: Send the forms back' })).toBeInTheDocument();
  });

  it('leaves a deadline where it is when the day changes, and when Clear day takes the day away', async () => {
    const t = await openPlanning({
      step: 1,
      seed: async (w) => {
        await seedWeek(w);
        await w.set('task', 't1', { schedule: { type: 'once', from: '2026-11-20', to: null }, next_due: '2026-11-20', deadline: true, planned_for: { from: '2026-11-04' } });
        await setWeekPick(w, WEEK, 't1', 120);
      },
    });
    await openReport();
    await userEvent.click(await screen.findByRole('button', { name: /this week: Collect the sources$/ }));
    let pop = screen.getByRole('dialog', { name: 'Collect the sources' });
    expect(within(pop).getByRole('radio', { name: 'Wednesday, November 4' })).toHaveAttribute('aria-checked', 'true');
    expect(within(pop).queryByRole('button', { name: 'Add day' })).toBeNull();
    // Its day tapped again is no day, with the week still there to choose another.
    await userEvent.click(within(pop).getByRole('radio', { name: 'Wednesday, November 4' }));
    expect(within(pop).getByRole('radio', { name: 'Wednesday, November 4' })).toHaveAttribute('aria-checked', 'false');
    expect(within(pop).queryByRole('button', { name: 'Add time' })).toBeNull();
    await userEvent.click(within(pop).getByRole('radio', { name: 'Friday, November 6' }));
    await userEvent.click(within(pop).getByRole('button', { name: 'Save' }));
    await waitFor(async () => expect(await getRecord(t.db, 'task', 't1')).toMatchObject({ schedule: { type: 'once', from: '2026-11-20' }, deadline: true, planned_for: { from: '2026-11-06' } }));

    await userEvent.click(await screen.findByRole('button', { name: /this week: Collect the sources$/ }));
    pop = screen.getByRole('dialog', { name: 'Collect the sources' });
    await userEvent.click(within(pop).getByRole('button', { name: 'Clear day' }));
    expect(within(pop).queryByRole('radiogroup', { name: 'Day' })).toBeNull();
    expect(within(pop).getByRole('button', { name: 'Add day' })).toHaveFocus();
    await userEvent.click(within(pop).getByRole('button', { name: 'Save' }));
    await waitFor(async () => expect(await getRecord(t.db, 'task', 't1')).toMatchObject({ schedule: { type: 'once', from: '2026-11-20' }, deadline: true, planned_for: null }));
    expect(await screen.findByText('Collect the sources, no day.')).toBeInTheDocument();
  });

  it('Add time gives a task with a day a time range, and Clear time takes it away', async () => {
    const t = await openPlanning({
      step: 1,
      seed: async (w) => {
        await seedWeek(w);
        await w.set('task', 't1', { schedule: { type: 'once', from: '2026-11-04', to: null }, next_due: '2026-11-04' });
        await setWeekPick(w, WEEK, 't1', 120);
      },
    });
    await openReport();
    await userEvent.click(await screen.findByRole('button', { name: /this week: Collect the sources$/ }));
    let pop = screen.getByRole('dialog', { name: 'Collect the sources' });
    expect(within(pop).queryByLabelText('Start time')).toBeNull();
    await userEvent.click(within(pop).getByRole('button', { name: 'Add time' }));
    expect(within(pop).getByLabelText('Start time')).toHaveFocus();
    fireEvent.change(within(pop).getByLabelText('Start time'), { target: { value: '14:00' } });
    fireEvent.change(within(pop).getByLabelText('End time'), { target: { value: '16:00' } });
    await userEvent.click(within(pop).getByRole('button', { name: 'Save' }));
    await waitFor(async () => expect(await getRecord(t.db, 'task', 't1')).toMatchObject({ schedule: { type: 'once', from: '2026-11-04' }, between_from: 840, between_to: 960 }));
    expect(await screen.findByText('Collect the sources, 2pm to 4pm.')).toBeInTheDocument();

    await userEvent.click(await screen.findByRole('button', { name: /this week: Collect the sources$/ }));
    pop = screen.getByRole('dialog', { name: 'Collect the sources' });
    expect(within(pop).getByLabelText('Start time')).toHaveValue('14:00');
    await userEvent.click(within(pop).getByRole('button', { name: 'Clear time' }));
    expect(within(pop).queryByLabelText('Start time')).toBeNull();
    expect(within(pop).getByRole('button', { name: 'Add time' })).toHaveFocus();
    await userEvent.click(within(pop).getByRole('button', { name: 'Save' }));
    await waitFor(async () => expect(await getRecord(t.db, 'task', 't1')).toMatchObject({ schedule: { type: 'once', from: '2026-11-04' }, between_from: null, between_to: null }));
    expect(await screen.findByText('Collect the sources, no time.')).toBeInTheDocument();
  });

  it('shows the time range of a task that has a deadline too, and warns of a day after it as it is chosen', async () => {
    await openPlanning({
      step: 1,
      seed: async (w) => {
        await seedWeek(w);
        const due = { schedule: { type: 'once' as const, from: '2026-11-06', to: null }, next_due: '2026-11-06', deadline: true };
        await w.set('task', 't1', { ...due, planned_for: { from: '2026-11-04', between_from: 840, between_to: 960 } });
        await setWeekPick(w, WEEK, 't1', 120);
      },
    });
    await openReport();
    await userEvent.click(await screen.findByRole('button', { name: /this week: Collect the sources$/ }));
    const pop = screen.getByRole('dialog', { name: 'Collect the sources' });
    expect(within(pop).getByLabelText('Start time')).toHaveValue('14:00');
    expect(within(pop).getByLabelText('End time')).toHaveValue('16:00');
    expect(within(pop).getByText('Due Fri')).toBeVisible();
    await userEvent.click(within(pop).getByRole('radio', { name: 'Saturday, November 7' }));
    expect(within(pop).getByRole('status')).toHaveTextContent('Planned after its deadline (Nov 6)');
    expect(within(pop).queryByText('Due Fri')).toBeNull();
  });

  it('keeps the popover open and says so when the end time is before the start', async () => {
    const t = await openPlanning({
      step: 1,
      seed: async (w) => {
        await seedWeek(w);
        await w.set('task', 't1', { schedule: { type: 'once', from: '2026-11-04', to: null }, next_due: '2026-11-04' });
        await setWeekPick(w, WEEK, 't1', 120);
      },
    });
    await openReport();
    await userEvent.click(await screen.findByRole('button', { name: /this week: Collect the sources$/ }));
    const pop = screen.getByRole('dialog', { name: 'Collect the sources' });
    await userEvent.click(within(pop).getByRole('button', { name: 'Add time' }));
    fireEvent.change(within(pop).getByLabelText('Start time'), { target: { value: '16:00' } });
    fireEvent.change(within(pop).getByLabelText('End time'), { target: { value: '14:00' } });
    await userEvent.click(within(pop).getByRole('button', { name: 'Save' }));
    expect(within(pop).getByRole('alert')).toHaveTextContent('The end time must be after the start time.');
    expect(screen.getByRole('dialog', { name: 'Collect the sources' })).toBeInTheDocument();
    expect((await getRecord(t.db, 'task', 't1'))?.between_from ?? null).toBeNull();
  });

  it('Remove from this week takes away its day in the week too, with Undo', async () => {
    const t = await openPlanning({
      step: 1,
      seed: async (w) => {
        await seedWeek(w);
        await w.set('task', 't1', { schedule: { type: 'once', from: '2026-11-04', to: null }, next_due: '2026-11-04' });
        await setWeekPick(w, WEEK, 't1', 120);
      },
    });
    await openReport();
    await userEvent.click(await screen.findByRole('button', { name: /this week: Collect the sources$/ }));
    await userEvent.click(within(screen.getByRole('dialog', { name: 'Collect the sources' })).getByRole('button', { name: 'Remove from this week' }));
    await waitFor(async () => expect((await getRecord(t.db, 'task', 't1'))?.schedule).toEqual({ type: 'once', from: null, to: null }));
    expect(await minutesOf(t, 't1')).toBeNull();
    await userEvent.click(await screen.findByRole('button', { name: 'Undo' }));
    await waitFor(async () => expect((await getRecord(t.db, 'task', 't1'))?.schedule).toEqual({ type: 'once', from: '2026-11-04', to: null }));
    expect(await minutesOf(t, 't1')).toBe(120);
  });
});

describe('Pick tasks: dragging an estimate', () => {
  it('saves a drag once, when it is let go, with the slider following it throughout, and Undo puts the estimate back', async () => {
    const t = await openPlanning({ step: 1, seed: seedWeek });
    await openCard('Write the report');
    await userEvent.click(screen.getByRole('button', { name: 'Add 2h to this week: Collect the sources' }));
    await userEvent.click(await screen.findByRole('button', { name: '2h this week: Collect the sources' }));
    const slider = within(screen.getByRole('dialog', { name: 'Collect the sources' })).getByRole('slider', { name: 'Estimate' });
    let saves = 0;
    const stop = t.db.subscribe((change) => void (change.source === 'local' && saves++));
    // A drag from 2h up past 3h and back: an input event at each step, then a change event when it's let go.
    for (const [minutes, text] of [
      [150, '2h 30m'],
      [180, '3h'],
      [210, '3h 30m'],
      [180, '3h'],
    ] as const) {
      fireEvent.input(slider, { target: { value: String(EST_STEPS.indexOf(minutes)) } });
      expect(slider).toHaveAttribute('aria-valuetext', text);
    }
    expect(saves).toBe(0);
    // Letting go sets the popover's draft; Save writes it, once.
    fireEvent.change(slider);
    expect(slider).toHaveAttribute('aria-valuetext', '3h');
    expect(saves).toBe(0);
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Collect the sources, 3h this week, 3h estimate.')).toBeVisible();
    expect((await getRecord(t.db, 'task', 't1'))?.estimate_min).toBe(180);
    expect(saves).toBe(1);
    stop();
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(async () => expect((await getRecord(t.db, 'task', 't1'))?.estimate_min).toBe(120));
  });
});

describe('Pick tasks: quick fixes', () => {
  // A second task under Gather notes, after Collect the sources.
  const twoInGroup = async (w: Writer) => {
    await seedWeek(w);
    await w.create('task', { kind: 'project', project_id: 'report', milestone_id: 'm1', title: 'Read the old reports', estimate_min: 60 }, 't4');
  };
  const big = (from?: string) => async (w: Writer) => {
    await seedWeek(w);
    await w.create('task', { kind: 'one_off', title: 'Paint the house', estimate_min: 6000, schedule: from ? { type: 'once', from } : { type: 'once' } }, 'o9');
  };
  const firstButtons = (group: HTMLElement, attr: 'text' | 'name') =>
    within(group)
      .getAllByRole('listitem')
      .map((li) => within(li).getAllByRole('button')[0]!)
      .map((b) => (attr === 'text' ? b.textContent : b.getAttribute('aria-label')));

  it('names each control by its visible words, and groups a project as headings and a list', async () => {
    await openPlanning({ step: 1, seed: twoInGroup });
    const tasks = await screen.findByRole('region', { name: 'Write the report' });
    expect(within(tasks).getByRole('heading', { name: /^Milestone: Gather notes, overdue since Oct 18/ })).toBeInTheDocument();
    expect(firstButtons(tasks, 'text')).toEqual(['Collect the sources', 'Read the old reports', 'Write chapter one']);
    // The plus is an icon, never a + typed before the time (docs/design.md, Icons).
    const add = within(tasks).getByRole('button', { name: 'Add 2h to this week: Collect the sources' });
    expect(add).toHaveTextContent(/^2h$/);
    expect(add.querySelector('svg')).not.toBeNull();
  });

  it('keeps a finished row where it was, says what it freed, and names it done', async () => {
    const t = await openPlanning({ step: 1, seed: twoInGroup });
    await userEvent.click(await screen.findByRole('button', { name: 'Add 2h to this week: Collect the sources' }));
    await waitFor(() => expect(said()).toBe('Collect the sources added. 3h 30m planned, 94h 30m free of 98h.'));
    await userEvent.click(screen.getByRole('checkbox', { name: 'Mark done: Collect the sources' }));
    await waitFor(async () => expect((await getRecord(t.db, 'task', 't1'))?.done_at).toBeTruthy());
    expect((await screen.findByText('Collect the sources done. 2h freed.')).closest('.toast')).toHaveTextContent('2h freed. 96h 30m free of 98h.');
    const tasks = screen.getByRole('region', { name: 'Write the report' });
    expect(firstButtons(tasks, 'name')).toEqual(['Edit task Collect the sources, done', 'Edit task Read the old reports', 'Edit task Write chapter one']);
  });

  it("a short task's This week slider reaches its whole time", async () => {
    const short = async (w: Writer) => {
      await seedWeek(w);
      await w.create('task', { kind: 'one_off', title: 'Return the library books', estimate_min: 20, schedule: { type: 'once', from: '2026-11-05' } }, 'o4');
    };
    const t = await openPlanning({ step: 1, seed: short });
    await userEvent.click(await screen.findByRole('button', { name: '20m this week: Return the library books' }));
    const slider = within(screen.getByRole('dialog', { name: 'Return the library books' })).getByRole('slider', { name: 'This week' });
    expect(slider).toHaveAttribute('aria-valuetext', '20m of 20m');
    expect(slider).toHaveAttribute('max', '3');
    expect(slider).toHaveValue('3');
    fireEvent.change(slider, { target: { value: '2' } });
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(async () => expect(await minutesOf(t, 'o4')).toBe(15));
  });

  it('on phone, Does it fit says over capacity as a number', async () => {
    await openPlanning({ step: 1, layout: 'phone', seed: big('2026-11-03') });
    expect(await screen.findByRole('button', { name: 'Does it fit? 101h 30m planned, 3h 30m over' })).toBeInTheDocument();
  });
});

// The owner's report, Dec 5: marking a task done sometimes rearranged the list. Write the report ranks first by its
// earliest milestone; once both its milestones' tasks are done, its own order puts it after Learn to bake bread.
describe('Pick tasks: rows hold still while you stay on the step', () => {
  const rows = () => [...document.querySelectorAll('.plist li[data-task]')].map((li) => li.getAttribute('data-task'));
  for (const layout of ['desktop', 'phone'] as const) {
    it(`${layout}: marking tasks done moves no row, and entering Pick again puts them in their own order`, async () => {
      await openPlanning({ step: 1, layout, seed: seedWeek });
      await openCard('Write the report');
      const before = rows();
      expect(before).toEqual(['t1', 't2', 'b1', 'o1', 'o2']);
      await userEvent.click(screen.getByRole('checkbox', { name: 'Mark done: Collect the sources' }));
      expect(await screen.findByText('Collect the sources done.')).toBeVisible();
      await userEvent.click(screen.getByRole('checkbox', { name: 'Mark done: Write chapter one' }));
      expect(await screen.findByText('Write chapter one done.')).toBeVisible();
      expect(screen.getByRole('checkbox', { name: 'Mark done: Write chapter one' })).toBeChecked();
      expect(rows()).toEqual(before);
      const steps = screen.getByRole('navigation', { name: 'Planning steps' });
      await userEvent.click(within(steps).getByRole('button', { name: /^(3\. )?Schedule/ }));
      await userEvent.click(within(steps).getByRole('button', { name: /^(2\. )?Pick/ }));
      await waitFor(() => expect(rows()).toEqual(['b1', 't1', 't2', 'o1', 'o2']));
    });
  }
});

describe('Pick tasks: the row', () => {
  const openReport = () => openCard('Write the report');
  const timeOf = (title: string) => screen.getByRole('button', { name: new RegExp(`(^Add .*to this week|this week): ${title}$`) });

  it('has a done circle, the title and why, and one time button that adds the suggested part', async () => {
    const t = await openPlanning({ step: 1, seed: seedWeek });
    await openReport();
    const circle = screen.getByRole('checkbox', { name: 'Mark done: Collect the sources' });
    expect(circle).not.toBeChecked();
    const row = circle.closest('li')!;
    expect(within(row).getByText(/milestone overdue/)).toBeInTheDocument();
    const add = within(row).getByRole('button', { name: 'Add 2h to this week: Collect the sources' });
    expect(add).toHaveTextContent(/^2h$/);
    // Only the part the aim needs is suggested, so that's what it adds.
    expect(screen.getByRole('button', { name: 'Add 2h to this week: Bake a test loaf' })).toHaveTextContent(/^2h$/);

    await userEvent.click(add);
    await waitFor(async () => expect(await minutesOf(t, 't1')).toBe(120));
    const time = await screen.findByRole('button', { name: '2h this week: Collect the sources' });
    expect(time).toHaveTextContent(/^2h$/);
    expect(time).toHaveAttribute('aria-haspopup', 'dialog');
    expect(time).toHaveAttribute('aria-expanded', 'false');
    expect(time).toHaveFocus();
    expect(row).toHaveClass('on');
    expect(within(row).queryByText(/milestone overdue/)).toBeNull();
    await waitFor(() => expect(said()).toBe('Collect the sources added. 3h 30m planned, 94h 30m free of 98h.'));
    await userEvent.click(screen.getByRole('button', { name: 'Add 2h to this week: Bake a test loaf' }));
    expect(await screen.findByRole('button', { name: '2h of 3h this week: Bake a test loaf' })).toHaveTextContent(/^2h of 3h$/);
  });

  it('the time button opens This week and the estimate, which Save writes as one change with Undo, and Cancel drops', async () => {
    const t = await openPlanning({ step: 1, seed: seedWeek });
    await openReport();
    await userEvent.click(timeOf('Collect the sources'));
    await userEvent.click(await screen.findByRole('button', { name: '2h this week: Collect the sources' }));
    const pop = screen.getByRole('dialog', { name: 'Collect the sources' });
    const week = within(pop).getByRole('slider', { name: 'This week' });
    await waitFor(() => expect(week).toHaveFocus());
    expect(week).toHaveAttribute('aria-valuetext', '2h of 2h');
    // Five-minute stops: 1h is the twelfth.
    fireEvent.change(week, { target: { value: '11' } });
    setEstimate(within(pop).getByRole('slider', { name: 'Estimate' }), 180);
    expect(week).toHaveAttribute('aria-valuetext', '1h of 3h');
    expect(await minutesOf(t, 't1')).toBe(120);
    await userEvent.click(within(pop).getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Collect the sources, 1h this week, 3h estimate.')).toBeInTheDocument();
    expect(await minutesOf(t, 't1')).toBe(60);
    expect((await getRecord(t.db, 'task', 't1'))?.estimate_min).toBe(180);
    await waitFor(() => expect(screen.getByRole('button', { name: '1h of 3h this week: Collect the sources' })).toHaveFocus());
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(async () => expect(await minutesOf(t, 't1')).toBe(120));
    expect((await getRecord(t.db, 'task', 't1'))?.estimate_min).toBe(120);

    await userEvent.click(await screen.findByRole('button', { name: '2h this week: Collect the sources' }));
    fireEvent.change(within(screen.getByRole('dialog', { name: 'Collect the sources' })).getByRole('slider', { name: 'This week' }), { target: { value: '0' } });
    await userEvent.click(within(screen.getByRole('dialog', { name: 'Collect the sources' })).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog', { name: 'Collect the sources' })).toBeNull();
    expect(await minutesOf(t, 't1')).toBe(120);
    expect(screen.getByRole('button', { name: '2h this week: Collect the sources' })).toHaveFocus();
  });

  it("the popover's Mark done and Remove from this week act at once, each with Undo", async () => {
    const t = await openPlanning({ step: 1, seed: seedWeek });
    await openReport();
    await userEvent.click(timeOf('Collect the sources'));
    await userEvent.click(await screen.findByRole('button', { name: '2h this week: Collect the sources' }));
    await userEvent.click(within(screen.getByRole('dialog', { name: 'Collect the sources' })).getByRole('button', { name: 'Remove from this week' }));
    expect(screen.queryByRole('dialog', { name: 'Collect the sources' })).toBeNull();
    await waitFor(async () => expect(await minutesOf(t, 't1')).toBeNull());
    expect(await screen.findByText('Removed Collect the sources from this week.')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(async () => expect(await minutesOf(t, 't1')).toBe(120));

    await userEvent.click(await screen.findByRole('button', { name: '2h this week: Collect the sources' }));
    await userEvent.click(within(screen.getByRole('dialog', { name: 'Collect the sources' })).getByRole('button', { name: 'Mark done' }));
    await waitFor(async () => expect((await getRecord(t.db, 'task', 't1'))?.done_at).toBeTruthy());
    expect(await screen.findByText('Collect the sources done. 2h freed.')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(async () => expect((await getRecord(t.db, 'task', 't1'))?.done_at).toBeFalsy());
    expect(await minutesOf(t, 't1')).toBe(120);
  });

  it('Remove from this week on a task with blocks still to come asks once: take them off too, the default, or keep them, each with Undo', async () => {
    const half = (id: string, date: string, from: number) =>
      ({ id, fields: { task_id: 't1', start: localToInstant(date, from, 'America/Chicago'), end: localToInstant(date, from + 30, 'America/Chicago'), tz: 'America/Chicago' } });
    const t = await openPlanning({
      step: 1,
      seed: async (w) => {
        await seedWeek(w);
        await setWeekPick(w, WEEK, 't1', 120);
        // Two half hours still to come this week, and one gone by this morning.
        for (const b of [half('k0', '2026-11-02', 9 * 60), half('k1', '2026-11-03', 9 * 60), half('k2', '2026-11-04', 9 * 60)]) await w.create('time_block', b.fields, b.id);
      },
    });
    const cancelled = async (id: string) => !!(await getRecord(t.db, 'time_block', id))?.cancelled;
    await openReport();
    const remove = async () => {
      await userEvent.click(await screen.findByRole('button', { name: '2h this week: Collect the sources' }));
      await userEvent.click(within(screen.getByRole('dialog', { name: 'Collect the sources' })).getByRole('button', { name: 'Remove from this week' }));
      return screen.findByRole('dialog', { name: 'Remove Collect the sources from this week' });
    };

    const ask = await remove();
    expect(within(ask).getAllByRole('button').map((b) => b.textContent)).toEqual(['Keep them', 'Take its 2 blocks off too']);
    expect(within(ask).getByRole('button', { name: 'Take its 2 blocks off too' })).toHaveClass('pri');
    expect(within(ask).getByRole('button', { name: 'Take its 2 blocks off too' })).toHaveFocus();
    // Esc changes nothing.
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog', { name: /^Remove / })).toBeNull());
    expect(await minutesOf(t, 't1')).toBe(120);

    await userEvent.click(within(await remove()).getByRole('button', { name: 'Take its 2 blocks off too' }));
    expect(await screen.findByText('Removed Collect the sources from this week, and removed its 2 blocks from the calendar.')).toBeInTheDocument();
    expect(await minutesOf(t, 't1')).toBeNull();
    expect([await cancelled('k0'), await cancelled('k1'), await cancelled('k2')]).toEqual([false, true, true]);
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(async () => expect(await cancelled('k1')).toBe(false));
    expect(await minutesOf(t, 't1')).toBe(120);

    await userEvent.click(within(await remove()).getByRole('button', { name: 'Keep them' }));
    expect(await screen.findByText('Removed Collect the sources from this week.')).toBeInTheDocument();
    await waitFor(async () => expect(await minutesOf(t, 't1')).toBeNull());
    expect([await cancelled('k1'), await cancelled('k2')]).toEqual([false, false]);
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(async () => expect(await minutesOf(t, 't1')).toBe(120));
  });

  it('ticking the circle strikes the row through where it is, with a toast that says what it freed, and unticking undoes it', async () => {
    const t = await openPlanning({ step: 1, seed: seedWeek });
    await openReport();
    await userEvent.click(timeOf('Collect the sources'));
    await waitFor(async () => expect(await minutesOf(t, 't1')).toBe(120));
    const circle = screen.getByRole('checkbox', { name: 'Mark done: Collect the sources' });
    await userEvent.click(circle);
    await waitFor(async () => expect((await getRecord(t.db, 'task', 't1'))?.done_at).toBeTruthy());
    const toast = await screen.findByText('Collect the sources done. 2h freed.');
    // The toast is the announcement, and it ends with the fit.
    expect(toast.closest('.toast')).toHaveTextContent('Collect the sources done. 2h freed. 96h 30m free of 98h.');
    expect(said()).not.toMatch(/done/);
    expect(await minutesOf(t, 't1')).toBeNull();
    const ticked = screen.getByRole('checkbox', { name: 'Mark done: Collect the sources' });
    expect(ticked).toBeChecked();
    expect(ticked).toHaveFocus();
    expect(ticked.closest('li')).toHaveClass('done');
    expect(screen.getByRole('button', { name: 'Edit task Collect the sources, done' })).toBeInTheDocument();
    await userEvent.click(ticked);
    await waitFor(async () => expect((await getRecord(t.db, 'task', 't1'))?.done_at).toBeFalsy());
    expect(await minutesOf(t, 't1')).toBe(120);
  });

  it('Already done, on one row or several, undoes from the undo history after its toast has gone, and the rows unstrike', async () => {
    const t = await openPlanning({ step: 1, seed: seedWeek });
    await openReport();
    await userEvent.click(timeOf('Collect the sources'));
    await waitFor(async () => expect(await minutesOf(t, 't1')).toBe(120));
    await userEvent.click(screen.getByRole('checkbox', { name: 'Mark done: Collect the sources' }));
    await screen.findByText('Collect the sources done. 2h freed.');
    expect(t.history.next().undo).toBe('Mark done');
    expect((await t.history.undo()).kind).toBe('done');
    expect((await getRecord(t.db, 'task', 't1'))?.done_at).toBeFalsy();
    expect(await minutesOf(t, 't1')).toBe(120);
    await waitFor(() => expect(screen.getByRole('checkbox', { name: 'Mark done: Collect the sources' })).not.toBeChecked());

    await userEvent.click(screen.getByRole('button', { name: 'Select' }));
    await userEvent.click(screen.getByRole('checkbox', { name: 'Select Write chapter one' }));
    await userEvent.click(screen.getByRole('checkbox', { name: /^Select Collect the sources/ }));
    await userEvent.click(within(screen.getByRole('region', { name: 'Selected tasks' })).getByRole('button', { name: 'Mark done' }));
    await screen.findByText(/^2 tasks done\./);
    expect((await t.history.undo()).kind).toBe('done');
    expect((await getRecord(t.db, 'task', 't1'))?.done_at).toBeFalsy();
    expect((await getRecord(t.db, 'task', 't2'))?.done_at).toBeFalsy();
    await waitFor(() => expect(screen.getByRole('checkbox', { name: 'Mark done: Write chapter one' })).not.toBeChecked());
  });

  it('a task with no estimate offers + Add, which opens the popover to set its time and adds it', async () => {
    const t = await openPlanning({ step: 1, seed: seedUnestimated });
    await openReport();
    const add = screen.getByRole('button', { name: 'Add to this week: Outline chapter two' });
    expect(add).toHaveTextContent('Add');
    expect(add).toHaveAttribute('aria-haspopup', 'dialog');
    await userEvent.click(add);
    const pop = screen.getByRole('dialog', { name: 'Outline chapter two' });
    setEstimate(within(pop).getByRole('slider', { name: 'Estimate' }), 90);
    expect(within(pop).getByRole('slider', { name: 'This week' })).toHaveAttribute('aria-valuetext', '1h 30m of 1h 30m');
    await userEvent.click(within(pop).getByRole('button', { name: 'Save' }));
    await waitFor(async () => expect(await minutesOf(t, 't3')).toBe(90));
    expect((await getRecord(t.db, 'task', 't3'))?.estimate_min).toBe(90);
    expect(await screen.findByText('Outline chapter two, 1h 30m this week, 1h 30m estimate.')).toBeInTheDocument();
  });

  it('on phone, the row is the same, with the time button inside a 44pt box and its popover as a sheet', async () => {
    const t = await openPlanning({ step: 1, layout: 'phone', seed: seedWeek });
    const sheet = await screen.findByRole('region', { name: 'Write the report' });
    expect(within(sheet).getByRole('checkbox', { name: 'Mark done: Collect the sources' })).toBeInTheDocument();
    const add = within(sheet).getByRole('button', { name: 'Add 2h to this week: Collect the sources' });
    expect(add.closest('.tpw')).not.toBeNull();
    await userEvent.click(add);
    await waitFor(async () => expect(await minutesOf(t, 't1')).toBe(120));
    await userEvent.click(await within(sheet).findByRole('button', { name: '2h this week: Collect the sources' }));
    const pop = screen.getByRole('dialog', { name: 'Collect the sources' });
    expect(pop).toHaveClass('sheet');
    expect(within(pop).getByRole('heading', { name: 'Collect the sources' })).toBeInTheDocument();
  });
});

// This stretch (Oct 1 to Dec 31) planned: Kitchen renovation has a milestone after it, which folds in place while what's
// outside the stretch is hidden, and Write a cookbook has nothing in it, so it goes whole.
async function seedStretch(w: Writer) {
  await seedWeek(w);
  await updateSettings(w, { plan_stretch: { last_planned: '2026-10-01' } });
  // An aim keeps it in the list, rather than under Other projects.
  await w.create('project', { title: 'Kitchen renovation', state: 'active', start: '2026-09-01', end: '2027-03-31', weekly_aim: 60 }, 'kitchen');
  await w.create('milestone', { project_id: 'kitchen', title: 'Pick the cabinets', due: '2026-11-30' }, 'cabinets');
  await w.create('milestone', { project_id: 'kitchen', title: 'Book the fitters', due: '2027-01-15' }, 'fitters');
  await w.create('task', { kind: 'project', project_id: 'kitchen', title: 'Strip the old units', estimate_min: 600, done_at: '2026-10-10T15:00:00Z' }, 'k0');
  await w.create('task', { kind: 'project', project_id: 'kitchen', milestone_id: 'cabinets', title: 'Get three quotes', estimate_min: 90 }, 'k1');
  await w.create('task', { kind: 'project', project_id: 'kitchen', milestone_id: 'fitters', title: 'Ask neighbours for fitter recommendations', estimate_min: 30 }, 'k2');
  await w.create('project', { title: 'Write a cookbook', state: 'active', start: '2026-06-01', end: '2027-05-31' }, 'cookbook');
  await w.create('milestone', { project_id: 'cookbook', title: 'Draft ten recipes', due: '2027-03-01' }, 'recipes');
  await w.create('task', { kind: 'project', project_id: 'cookbook', title: 'Plan the book', estimate_min: 900, done_at: '2026-08-01T15:00:00Z' }, 'c0');
  await w.create('task', { kind: 'project', project_id: 'cookbook', milestone_id: 'recipes', title: 'List the recipes', estimate_min: 60 }, 'c1');
  await w.create('task', { kind: 'project', project_id: 'cookbook', milestone_id: 'recipes', title: 'Find a printer', estimate_min: 30 }, 'c2');
}

describe('Pick tasks: this stretch first', () => {
  const toggles = () => screen.getAllByRole('button', { name: /tasks outside this stretch$/ });
  const outsideSaid = () => document.querySelector('.planning .sr[data-outside]')?.textContent ?? '';

  it("Update date on an overdue milestone outside this stretch says when a new date brings its project in", async () => {
    await openPlanning({
      step: 1,
      seed: async (w) => {
        await seedStretch(w);
        await w.create('project', { title: 'Sort the photos', state: 'active', start: '2026-07-01', end: '2027-03-31' }, 'photos');
        await w.create('milestone', { project_id: 'photos', title: 'Scan the albums', due: '2026-09-20' }, 'scan');
        await w.create('task', { kind: 'project', project_id: 'photos', milestone_id: 'scan', title: 'Scan the last box', estimate_min: 90 }, 'p1');
      },
    });
    // With Gather notes, two are overdue, so Scan the albums is answered from Update dates.
    await userEvent.click(await screen.findByRole('button', { name: 'Update dates' }));
    await userEvent.click(screen.getByRole('button', { name: 'Answer: Scan the albums' }));
    await userEvent.click(screen.getByRole('button', { name: 'Update date: Scan the albums' }));
    const form = screen.getByRole('form', { name: 'Date for Scan the albums' });
    expect(within(form).getByText('Nov 8 is inside this stretch, so the project joins it and its tag goes.').childNodes).toHaveLength(1);
    fireEvent.change(within(form).getByLabelText('Date for Scan the albums'), { target: { value: '2027-01-20' } });
    expect(within(form).queryByText(/inside this stretch/)).toBeNull();
  });

  it.each(['desktop', 'phone'] as const)("on %s, every started project shows its tasks from the start, this stretch's first, wherever its dates are; only one that starts after the week is a line", async (layout) => {
    await openPlanning({
      step: 1,
      layout,
      seed: async (w) => {
        await seedStretch(w);
        await w.create('milestone', { project_id: 'cookbook', title: 'Test them', due: '2027-04-20' }, 'test');
        await w.create('task', { kind: 'project', project_id: 'cookbook', milestone_id: 'test', title: 'Ask friends to taste', estimate_min: 30 }, 'c3');
        // Starts on the planned week's last day, outside the stretch, with an aim; and one the day after.
        for (const [id, title, start] of [['shed', 'Build the shed', '2026-11-08'], ['pond', 'Dig the pond', '2026-11-09']] as const) {
          await w.create('project', { title, state: 'active', start, end: '2027-06-30', weekly_aim: 60 }, id);
          await w.create('milestone', { project_id: id, title: `Plan it: ${title}`, due: '2027-02-01' }, `${id}m`);
          await w.create('task', { kind: 'project', project_id: id, milestone_id: `${id}m`, title: `Draw it: ${title}`, estimate_min: 60 }, `${id}1`);
        }
      },
    });
    const kitchen = await screen.findByRole('region', { name: 'Kitchen renovation' });
    expect(within(kitchen).getByRole('button', { name: 'Edit task Ask neighbours for fitter recommendations' })).toBeVisible();
    const cookbook = cardOf('Write a cookbook');
    for (const task of ['List the recipes', 'Find a printer', 'Ask friends to taste']) expect(within(cookbook).getByRole('button', { name: `Edit task ${task}` })).toBeVisible();
    expect(within(cardOf('Build the shed')).getByRole('button', { name: 'Edit task Draw it: Build the shed' })).toBeVisible();
    // This stretch's own, and what needs you, come first; the cookbook, with no aim, is under Other projects.
    const names = [...document.querySelectorAll('.plist .pproj, .plist .pother')].map((s) => s.getAttribute('aria-label'));
    expect(names).toEqual(['Write the report', 'Kitchen renovation', 'Learn to bake bread', 'Build the shed', 'One offs', 'Write a cookbook', 'Plan the garden', 'Dig the pond']);
    expect(cardOf('Dig the pond')).toHaveTextContent(/^Dig the pondNot started1 open task\. Starts Nov 9\.$/);
    expect(screen.queryByText('Draw it: Dig the pond')).toBeNull();
    // Nothing starts closed, and nothing says anything opened.
    expect(document.querySelectorAll('.plist :is(.fold, .pphb, .blfold)[aria-expanded="false"]')).toHaveLength(0);
    expect(screen.queryByRole('button', { name: /^Go to / })).toBeNull();
    expect(outsideSaid()).toBe('');
  });

  it("a milestone outside this stretch closes in place to its name and count, and opens again with focus on what it shows", async () => {
    await openPlanning({ step: 1, seed: seedStretch });
    const kitchen = await screen.findByRole('region', { name: 'Kitchen renovation' });
    const row = rowOf('Ask neighbours for fitter recommendations');
    expect(row).toHaveAttribute('tabindex', '-1');
    // Its row says where it's from in its time button.
    expect(within(row).getByRole('button', { name: 'Add 30m to this week: Ask neighbours for fitter recommendations, Kitchen renovation, outside this stretch' })).toBeInTheDocument();
    const hide = within(kitchen).getByRole('button', { name: 'Hide 1 task in Kitchen renovation' });
    expect(hide).toHaveAttribute('aria-expanded', 'true');
    expect(hide).toHaveTextContent('Hide 1 task');
    expect(hide.closest('.msl')).toHaveTextContent('Book the fitters, due Jan 15');
    // The tasks are in the shared fold, which eases them open and shut.
    const eases = document.getElementById(hide.getAttribute('aria-controls')!)!;
    expect(eases).toHaveClass('foldbox');
    expect(eases).toContainElement(row);

    // Hide leaves a line that names and counts them, with focus on it.
    await userEvent.click(hide);
    const fold = within(kitchen).getByRole('button', { name: 'Show 1 task in Kitchen renovation, outside this stretch: Book the fitters, due Jan 15, 30m' });
    await waitFor(() => expect(fold).toHaveFocus());
    expect(fold).toHaveAttribute('aria-expanded', 'false');
    expect(fold).toHaveAttribute('aria-controls', eases.id);
    expect(fold).toHaveTextContent('Show Book the fitters, due Jan 15 · 1 task, 30m');
    expect(within(kitchen).queryByText('Ask neighbours for fitter recommendations')).toBeNull();
    // Opened, focus moves to the first task it shows.
    await userEvent.click(fold);
    await waitFor(() => expect(rowOf('Ask neighbours for fitter recommendations')).toHaveFocus());
    expect(within(kitchen).getByRole('button', { name: 'Hide 1 task in Kitchen renovation' })).toBeInTheDocument();
  });

  it('a row outside this stretch keeps its place, and focus, as it goes into the week', async () => {
    const t = await openPlanning({ step: 1, seed: seedStretch });
    await screen.findByRole('region', { name: 'Kitchen renovation' });
    for (const [title, id] of [['Ask neighbours for fitter recommendations', 'k2'], ['List the recipes', 'c1']] as const) {
      const row = rowOf(title);
      await userEvent.click(within(row).getByRole('button', { name: new RegExp(`^Add .* to this week: ${title}`) }));
      await waitFor(async () => expect(await minutesOf(t, id)).not.toBeNull());
      await within(row).findByRole('button', { name: new RegExp(`this week: ${title}`), expanded: false });
      // The same row, not one drawn again, so what was pressed keeps focus.
      expect(rowOf(title)).toBe(row);
      expect(row).toContainElement(document.activeElement as HTMLElement);
    }
  });

  it('the lede line and the end of the list toggle everything outside this stretch, together, remembered for the week', async () => {
    await openPlanning({ step: 1, seed: seedStretch });
    await screen.findByRole('region', { name: 'Kitchen renovation' });
    const [lede, end] = toggles();
    for (const t of [lede!, end!]) {
      expect(t).toHaveAccessibleName('Hide 3 tasks outside this stretch');
      expect(t).toHaveAttribute('aria-expanded', 'true');
      expect(t).toHaveAccessibleDescription('1 in their projects, 2 in Write a cookbook. Earliest due Jan 15.');
    }
    expect(screen.getByText(/this stretch first/).closest('.plede')).toHaveTextContent(/^9 tasks, this stretch first · 3 outside it1 in their projects, .*Hide$/);
    // Every project shows already, so the end of the list has the toggle alone.
    expect(end!.closest('.pend')).toHaveTextContent(/^Hide 3 tasks outside this stretch$/);
    expect(screen.getByRole('region', { name: 'Plan the garden' })).toBeInTheDocument();

    // Hidden, what needs you stays, the rest folds or goes, and focus stays on the button pressed.
    await userEvent.click(lede!);
    expect(lede).toHaveFocus();
    expect(localStorage.getItem('multiscale.pick.outside.2026-11-02')).toBe('false');
    expect(screen.queryByRole('region', { name: 'Write a cookbook' })).toBeNull();
    expect(screen.queryByRole('heading', { name: /^Other projects/ })).toBeNull();
    expect(screen.queryByText('Ask neighbours for fitter recommendations')).toBeNull();
    for (const t of toggles()) {
      expect(t).toHaveAccessibleName('Show 3 more tasks outside this stretch');
      expect(t).toHaveAttribute('aria-expanded', 'false');
      expect(t).toHaveAccessibleDescription('1 folded in their projects, 2 in Write a cookbook. Earliest due Jan 15.');
    }
    expect(screen.getByText(/this stretch first/).closest('.plede')).toHaveTextContent(/tasks, this stretch first · 3 more outside it: 1 folded in their projects, 2 in Write a cookbook/);
    // One text, which VoiceOver reads whole: WebKit on iOS gives each text node an element.
    expect(screen.getByText(/this stretch first/).lastChild).toHaveTextContent('outside it: 1 folded in their projects, 2 in Write a cookbook');
    expect(end!.closest('.pend')).toHaveTextContent("Kitchen renovation 1, Write a cookbook 2. Earliest due Jan 15. Plan the garden is paused, so it can't be planned.");
    expect(screen.getByText("Kitchen renovation 1, Write a cookbook 2. Earliest due Jan 15. Plan the garden is paused, so it can't be planned.").childNodes).toHaveLength(1);
    expect(screen.getByText('1 folded in their projects, 2 in Write a cookbook. Earliest due Jan 15.').childNodes).toHaveLength(1);
    expect(screen.getByText('3 more', { selector: '.plede strong' }).childNodes).toHaveLength(1);
    // Paused projects go with it.
    expect(screen.queryByRole('region', { name: 'Plan the garden' })).toBeNull();

    await userEvent.click(end!);
    // Focus stays on the button pressed, nothing scrolls, and the live region says where they opened, once.
    expect(end).toHaveFocus();
    for (const t of toggles()) {
      expect(t).toHaveAccessibleName('Hide 3 tasks outside this stretch');
      expect(t).toHaveAttribute('aria-expanded', 'true');
    }
    expect(outsideSaid()).toBe('Showing 3 more tasks: 1 in Kitchen renovation, 2 in Write a cookbook.');
    expect(end!.closest('.pend')).toHaveTextContent('They opened above: Kitchen renovation · Write a cookbook');
    const cookbook = screen.getByRole('region', { name: 'Write a cookbook' });
    expect(within(cookbook).getByRole('heading', { level: 3 })).toHaveTextContent('Write a cookbookOutside this stretch, outside this stretch');
    expect(within(cookbook).getByText(', outside this stretch').childNodes).toHaveLength(1);
    expect(screen.getByRole('button', { name: 'Hide 1 task in Kitchen renovation' })).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('region', { name: 'Plan the garden' })).toBeInTheDocument();
    // Links after the open toggle move focus to the first task that opened in each project.
    await userEvent.click(screen.getByRole('button', { name: 'Go to Write a cookbook' }));
    await waitFor(() => expect(rowOf('List the recipes')).toHaveFocus());
    await userEvent.click(screen.getByRole('button', { name: 'Go to Kitchen renovation' }));
    await waitFor(() => expect(rowOf('Ask neighbours for fitter recommendations')).toHaveFocus());

    // Remembered for this week on this device.
    await userEvent.click(toggles()[0]!);
    cleanup();
    await openPlanning({ step: 1, seed: seedStretch });
    await screen.findByRole('region', { name: 'Kitchen renovation' });
    expect(screen.queryByRole('region', { name: 'Write a cookbook' })).toBeNull();
    await userEvent.click(toggles()[0]!);
    expect(screen.getByRole('region', { name: 'Write a cookbook' })).toBeInTheDocument();
  });

  it('until this stretch is planned nothing is outside it, so there are no folds or toggle, and one line says so; nor with no cadence', async () => {
    await openPlanning({ step: 1, seed: async (w) => (await seedStretch(w), updateSettings(w, { plan_stretch: {} })) });
    const unplanned = await screen.findByText("Oct 1 to Dec 31 isn't planned yet.");
    // Its link is the other child.
    expect([...unplanned.childNodes].filter((n) => n.nodeType === Node.TEXT_NODE)).toHaveLength(1);
    expect(screen.getByRole('button', { name: 'Plan this stretch' })).toBeInTheDocument();
    // With no aim and nothing to do this week, the cookbook is under Other projects.
    expect(cardOf('Write a cookbook')).toBeInTheDocument();
    expect(screen.getByText('Ask neighbours for fitter recommendations')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /outside this stretch/ })).toBeNull();
    cleanup();

    await openPlanning({ step: 1, seed: async (w) => (await seedStretch(w), updateSettings(w, { plan_cadence: null })) });
    expect(await screen.findByText('Ask neighbours for fitter recommendations')).toBeInTheDocument();
    expect(document.querySelector('.pstretch')).toBeNull();
    expect(screen.queryByRole('button', { name: /outside this stretch/ })).toBeNull();
  });

  it('a planned stretch with no tasks under a milestone says so, as stretch planning does', async () => {
    await openPlanning({ step: 1, seed: async (w) => (await seedStretch(w), w.create('milestone', { project_id: 'bread', title: 'Bake for a party', due: '2026-12-20' }, 'party')) });
    expect((await screen.findByText('1 planned milestone has no tasks yet.')).childNodes).toHaveLength(1);
  });

  it('Select all shown counts and selects only what shows, never a folded row', async () => {
    await openPlanning({ step: 1, seed: seedStretch });
    await userEvent.click(await screen.findByRole('button', { name: 'Hide 1 task in Kitchen renovation' }));
    await userEvent.click(screen.getByRole('button', { name: 'Select' }));
    const bar = screen.getByRole('region', { name: 'Selected tasks' });
    const all = within(bar).getByRole('button', { name: /^Select all shown \(\d+\)$/ });
    const n = Number(/\((\d+)\)/.exec(all.textContent!)![1]);
    expect(n).toBe(screen.getAllByRole('checkbox', { name: /^Select / }).length);
    await userEvent.click(all);
    expect(bar).toHaveTextContent(new RegExp(`^${n} selected`));
    expect(screen.queryByRole('checkbox', { name: /^Select Ask neighbours/ })).toBeNull();
  });

  it('adding to a folded milestone with This week unticked puts focus on its fold, which counts it, and the toast stays', async () => {
    await openPlanning({ step: 1, seed: seedStretch });
    const kitchen = await screen.findByRole('region', { name: 'Kitchen renovation' });
    await userEvent.click(within(kitchen).getByRole('button', { name: 'Hide 1 task in Kitchen renovation' }));
    await userEvent.click(within(kitchen).getByRole('button', { name: 'Add task to Kitchen renovation' }));
    const form = within(kitchen).getByRole('form', { name: 'New task in Kitchen renovation' });
    await userEvent.type(within(form).getByRole('combobox', { name: 'Title' }), 'Ask for a quote');
    await userEvent.click(within(form).getByRole('button', { name: 'Add to milestone' }));
    await userEvent.selectOptions(within(form).getByRole('combobox', { name: 'Milestone' }), 'Book the fitters');
    await userEvent.click(within(form).getByRole('button', { name: 'Add to Nov 2 to 8' }));
    await userEvent.click(within(form).getByRole('button', { name: 'Add' }));
    const fold = await within(kitchen).findByRole('button', { name: /^Show 2 tasks in Kitchen renovation, outside this stretch: Book the fitters, due Jan 15, 1h 30m$/ });
    await waitFor(() => expect(fold).toHaveFocus());
    expect(screen.getByText('Added Ask for a quote to Book the fitters.')).toBeInTheDocument();
    await new Promise((r) => setTimeout(r, 5500));
    expect(screen.getByText('Added Ask for a quote to Book the fitters.')).toBeInTheDocument();
  }, 20000);

  it('names everything that needs you before Continue, and Show lists it by reason in a dialog', async () => {
    await openPlanning({ step: 1, seed: seedStretch });
    const week = await screen.findByRole('region', { name: 'Planned' });
    const line = within(week).getByText(/need you:/).closest('.needyou')!;
    // Draft chapters is due the Monday after, so Write chapter one counts too. Gather notes counts once: its task isn't
    // counted again as overdue.
    expect(line).toHaveTextContent('2 need you: 1 overdue, 1 due. Show the 2');
    // One text, which VoiceOver reads whole: WebKit on iOS gives each text node an element.
    expect([...line.childNodes].map((n) => n.textContent)).toEqual(['2 need you:', ' 1 overdue, 1 due. ', 'Show the 2']);
    const next = within(week).getByRole('button', { name: 'Continue to scheduling, 2 need you' });
    expect(next).toHaveAccessibleDescription('Gather notes, Write chapter one');
    const show = within(week).getByRole('button', { name: 'Show the 2 that need you' });
    await userEvent.click(show);
    const dialog = screen.getByRole('dialog', { name: 'Need you (2)' });
    expect(within(dialog).getByRole('heading', { name: 'To answer (1)' })).toBeInTheDocument();
    expect(within(dialog).getByRole('heading', { name: 'Due or overdue, not in the week (1)' })).toBeInTheDocument();
    expect(dialog).toHaveTextContent('Write the report · overdue since Oct 18');
    expect(within(dialog).getByRole('heading', { name: 'Need you (2)' }).childNodes).toHaveLength(1);
    expect(within(dialog).getByRole('heading', { name: 'To answer (1)' }).childNodes).toHaveLength(1);
    expect(within(dialog).getByText('Write the report · overdue since Oct 18').childNodes).toHaveLength(1);
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(show).toHaveFocus());

    // Answered from the dialog, it counts down; at 0 the line still says so.
    await userEvent.click(show);
    await userEvent.click(within(screen.getByRole('dialog', { name: 'Need you (2)' })).getByRole('button', { name: 'Add 4h to this week: Write chapter one, Write the report' }));
    await userEvent.click(await within(screen.getByRole('dialog', { name: 'Need you (1)' })).findByRole('button', { name: 'Answer: Gather notes' }));
    const ask = screen.getByRole('group', { name: 'Milestone: Gather notes, overdue since Oct 18' });
    await waitFor(() => expect(ask).toHaveFocus());
    await userEvent.click(within(ask).getByRole('button', { name: 'Mark done: Gather notes' }));
    expect(await within(week).findByText('Everything due or overdue is in the week, and nothing is waiting for an answer.')).toBeInTheDocument();
    expect(within(week).getByRole('button', { name: 'Continue to scheduling' })).not.toHaveAttribute('aria-describedby');
  });

  it('at 0, closing the dialog puts focus on Continue', async () => {
    const one = async (w: Writer) => {
      await updateSettings(w, { plan_stretch: { last_planned: '2026-10-01' } });
      await w.create('task', { kind: 'one_off', title: 'Pay the water bill', estimate_min: 20, schedule: { type: 'once', from: '2026-11-05' } }, 'o1');
      await w.create('week_pick', { week_start: WEEK, task_id: 'o1', minutes: 20, deleted_at: '2026-11-02T19:00:00Z' }, weekPickId(WEEK, 'o1'));
    };
    await openPlanning({ step: 1, seed: one });
    await userEvent.click(await screen.findByRole('button', { name: 'Show the 1 that need you' }));
    const dialog = screen.getByRole('dialog', { name: 'Need you (1)' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Add 20m to this week: Pay the water bill, One offs' }));
    await within(dialog).findByText('Everything due or overdue is in the week, and nothing is waiting for an answer.');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Continue to scheduling' })).toHaveFocus());
  });
});

describe('Pick tasks on phone: this stretch first', () => {
  it('leaves the dates to the header, names the tab Tasks, ends each project with its adder line, and keeps a one-line strip above the bottom bar', async () => {
    await openPlanning({ step: 1, layout: 'phone', seed: seedStretch });
    const head = (await screen.findByRole('heading', { name: 'Pick tasks' })).closest('.pkhead')!;
    expect(head).toHaveTextContent(/^Pick tasks/);
    expect(screen.getByRole('group', { name: 'Change week' })).toHaveTextContent('Nov 2 to 8');
    expect(screen.getByRole('button', { name: 'Tasks', pressed: true })).toBeInTheDocument();
    expect(within(screen.getByRole('region', { name: 'Write the report' })).getByRole('button', { name: 'Add task to Write the report' })).toHaveTextContent('Add task');
    const strip = document.querySelector('.needstrip')!;
    expect(strip).toHaveTextContent('2 need you · 1 overdue, 1 due');
    // One text, which VoiceOver reads whole: WebKit on iOS gives each text node an element.
    expect(strip.querySelector('.needw')!.lastChild).toHaveTextContent('· 1 overdue, 1 due');
    expect(within(strip as HTMLElement).getByRole('button', { name: 'Show the 2 that need you: 1 overdue, 1 due.' })).toHaveTextContent('Show');
    // Pick names the bar's Continue through planning, in an effect, so the name can come a render after the strip.
    expect(await screen.findByRole('button', { name: 'Continue to scheduling, 2 need you' })).toHaveAccessibleDescription('Gather notes, Write chapter one');
    // The lede says how much is outside, and is the toggle.
    expect(document.querySelector('.plede')).toHaveTextContent(/^9 tasks · 3 outside this stretch1 in their projects, .*Hide$/);
    await userEvent.click(screen.getAllByRole('button', { name: 'Hide 3 tasks outside this stretch' })[0]!);
    expect(document.querySelector('.plede')).toHaveTextContent(/^6 tasks · 3 more outside this stretch.*Show$/);
    // The count of tasks is the other child.
    expect([...document.querySelector('.plede p')!.childNodes].filter((n) => n.nodeType === Node.TEXT_NODE)).toHaveLength(1);
    // The bottom bar's + adds to the project under the sticky name.
    await userEvent.click(screen.getByRole('button', { name: 'Add a task, one off, milestone or project' }));
    expect(screen.getByRole('button', { name: 'Task in Write the report' })).toBeInTheDocument();
  });

  it('select mode hides the strip; it comes back when select mode ends', async () => {
    await openPlanning({ step: 1, layout: 'phone', seed: seedStretch });
    await userEvent.click(await screen.findByRole('button', { name: 'More: change aims, select' }));
    await userEvent.click(within(screen.getByRole('dialog', { name: 'More' })).getByRole('button', { name: 'Select' }));
    expect(document.querySelector('.needstrip')).toBeNull();
    await userEvent.click(within(screen.getByRole('region', { name: 'Selected tasks' })).getByRole('button', { name: 'Cancel' }));
    expect(document.querySelector('.needstrip')).not.toBeNull();
  });
});

describe('Pick tasks: adding while you pick', () => {
  const tasksNamed = async (t: { db: Parameters<typeof getRecord>[0] }, title: string) =>
    (await listRecords(t.db, 'task')).filter((x) => x.title === title && !x.deleted_at);

  it('+ Task at a card’s foot adds a task to Project end, or under the milestone chosen, in this week, with Undo that deletes it', async () => {
    const t = await openPlanning({ step: 1, seed: seedWeek });
    const report = await screen.findByRole('region', { name: 'Write the report' });
    expect(within(report).getByRole('button', { name: 'Add milestone to Write the report' })).toBeInTheDocument();
    await userEvent.click(within(report).getByRole('button', { name: 'Add task to Write the report' }));
    const form = within(report).getByRole('form', { name: 'New task in Write the report' });
    const title = within(form).getByRole('combobox', { name: 'Title' });
    expect(title).toHaveFocus();
    // Inside planning the weeks are named by their dates, the one planned on to start.
    expect(within(form).getByRole('group', { name: 'Add to a week' })).toBeInTheDocument();
    expect(within(form).getByRole('button', { name: 'Add to Nov 2 to 8' })).toHaveAttribute('aria-pressed', 'true');
    expect(within(form).getByRole('button', { name: 'Add to Nov 9 to 15' })).toHaveAttribute('aria-pressed', 'false');
    // No milestone to start with, though the project's next one is open.
    expect(within(form).queryByRole('combobox', { name: 'Milestone' })).toBeNull();
    await userEvent.click(within(form).getByRole('button', { name: 'Add to milestone' }));
    await userEvent.selectOptions(within(form).getByRole('combobox', { name: 'Milestone' }), 'Draft chapters');
    await userEvent.type(title, 'Outline chapter three{Enter}');
    expect(await screen.findByText('Added Outline chapter three to Draft chapters, 1h in this week.')).toBeInTheDocument();
    const [added] = await tasksNamed(t, 'Outline chapter three');
    expect(added).toMatchObject({ project_id: 'report', milestone_id: 'm2', estimate_min: 60 });
    expect(await minutesOf(t, added!.id)).toBe(60);
    // Enter adds and keeps the field open for the next one, which starts with no milestone again.
    expect(within(form).queryByRole('combobox', { name: 'Milestone' })).toBeNull();
    expect(title).toHaveValue('');
    expect(title).toHaveFocus();
    expect(await within(report).findByRole('button', { name: '1h this week: Outline chapter three' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(async () => expect(await tasksNamed(t, 'Outline chapter three')).toEqual([]));
    expect(await minutesOf(t, added!.id)).toBeNull();

    await userEvent.click(within(form).getByRole('button', { name: 'Add to Nov 2 to 8' }));
    await userEvent.type(title, 'Make the index{Enter}');
    expect(await screen.findByText('Added Make the index to Write the report.')).toBeInTheDocument();
    const [index] = await tasksNamed(t, 'Make the index');
    expect(index!.milestone_id).toBeNull();
    expect(await minutesOf(t, index!.id)).toBeNull();

    // The week after, by its dates: the same pick, dated a week later.
    await userEvent.click(within(form).getByRole('button', { name: 'Add to Nov 9 to 15' }));
    await userEvent.type(title, 'Check the references{Enter}');
    expect(await screen.findByText('Added Check the references to Write the report, 1h in Nov 9 to 15.')).toBeInTheDocument();
    const [refs] = await tasksNamed(t, 'Check the references');
    expect(await minutesOf(t, refs!.id)).toBeNull();
    expect(await nextMinutesOf(t, refs!.id)).toBe(60);
    await userEvent.click(within(form).getByRole('button', { name: 'Close' }));
    expect(within(report).queryByRole('form', { name: 'New task in Write the report' })).toBeNull();
    expect(within(report).getByRole('button', { name: 'Add task to Write the report' })).toHaveFocus();

    // Opened again, it doesn't remember the last milestone used.
    await userEvent.click(within(report).getByRole('button', { name: 'Add task to Write the report' }));
    expect(within(report).getByRole('button', { name: 'Add to milestone' })).toBeInTheDocument();
  });

  it('+ Milestone adds one tagged to this stretch, with an optional date, then opens the task form with it chosen', async () => {
    const t = await openPlanning({ step: 1, seed: seedWeek });
    const report = await screen.findByRole('region', { name: 'Write the report' });
    await userEvent.click(within(report).getByRole('button', { name: 'Add milestone to Write the report' }));
    const form = within(report).getByRole('form', { name: 'New milestone in Write the report' });
    expect(within(form).getByText('New milestone in Write the report').childNodes).toHaveLength(1);
    await userEvent.type(within(form).getByRole('textbox', { name: 'Milestone name' }), 'Print and bind');
    await userEvent.click(within(form).getByRole('button', { name: 'Add' }));
    expect(await screen.findByText('Added milestone Print and bind to Write the report.')).toBeInTheDocument();
    const ms = (await listRecords(t.db, 'milestone')).find((m) => m.title === 'Print and bind')!;
    // Walk case 3: with no date it's tagged to this stretch, so it reads "by Dec 31" and never folds.
    expect(ms).toMatchObject({ stretch: '2026-10-01', added_on: '2026-11-02' });
    expect(ms.due ?? null).toBeNull();
    const tasks = within(report).getByRole('form', { name: 'New task in Write the report' });
    expect(within(tasks).getByRole('combobox', { name: 'Milestone' })).toHaveDisplayValue('Print and bind');
    await userEvent.click(within(tasks).getByRole('button', { name: 'Close' }));

    await userEvent.click(within(report).getByRole('button', { name: 'Add milestone to Write the report' }));
    const dated = within(report).getByRole('form', { name: 'New milestone in Write the report' });
    await userEvent.type(within(dated).getByRole('textbox', { name: 'Milestone name' }), 'Send it out');
    fireEvent.change(within(dated).getByLabelText('Date (optional)'), { target: { value: '2026-12-10' } });
    await userEvent.click(within(dated).getByRole('button', { name: 'Add' }));
    await waitFor(async () => expect((await listRecords(t.db, 'milestone')).find((m) => m.title === 'Send it out')).toMatchObject({ due: '2026-12-10', stretch: '2026-10-01' }));
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(async () => expect((await listRecords(t.db, 'milestone')).some((m) => m.title === 'Send it out')).toBe(false));
  });

  it('+ Add project, with a goal, adds a project whose card opens on its task form, with Undo', async () => {
    const t = await openPlanning({
      step: 1,
      seed: async (w) => {
        await seedWeek(w);
        await w.create('objective', { title: 'Make a home we love', state: 'active' }, 'g1');
      },
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Add project' }));
    const form = screen.getByRole('form', { name: 'Add project' });
    await userEvent.type(within(form).getByRole('textbox', { name: 'Name' }), 'Plan the trip');
    await userEvent.selectOptions(within(form).getByRole('combobox', { name: 'Goal' }), 'Make a home we love');
    await userEvent.click(within(form).getByRole('button', { name: 'Add project' }));
    expect(await screen.findByText(/^Added project Plan the trip, Nov 2 to /)).toBeInTheDocument();
    const project = (await listRecords(t.db, 'project')).find((p) => p.title === 'Plan the trip')!;
    expect(project).toMatchObject({ objective_id: 'g1', added_on: '2026-11-02' });
    const card = await screen.findByRole('region', { name: 'Plan the trip' });
    await waitFor(() => expect(within(card).getByRole('combobox', { name: 'Title' })).toHaveFocus());
    await waitFor(() => expect(screen.getByRole('button', { name: 'Undo' })).toBeInTheDocument());
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(async () => expect((await getRecord(t.db, 'project', project.id))?.deleted_at).toBeTruthy());
  });

  it('+ Add ▾ by Save and exit adds a task to the open card, a one off in this week, a milestone or a project', async () => {
    const t = await openPlanning({ step: 1, seed: seedWeek });
    const add = await screen.findByRole('button', { name: 'Add' });
    await userEvent.click(add);
    const menu = screen.getByRole('dialog', { name: 'Add' });
    expect(within(menu).getAllByRole('button').map((b) => b.textContent)).toEqual(['Task in Write the report', 'One off', 'Milestone in Write the report', 'Project', 'Task to Inbox']);
    await userEvent.click(within(menu).getByRole('button', { name: 'One off' }));
    const form = screen.getByRole('form', { name: 'Add a one off' });
    await userEvent.click(within(form).getByRole('button', { name: 'Add one off' }));
    expect(within(form).getByRole('combobox', { name: 'Title' })).toHaveAccessibleDescription('Give it a title.');
    await userEvent.type(within(form).getByRole('combobox', { name: 'Title' }), 'Buy stamps');
    expect(within(form).getByRole('button', { name: 'Add to Nov 2 to 8' })).toHaveAttribute('aria-pressed', 'true');
    await userEvent.click(within(form).getByRole('button', { name: 'Add one off' }));
    expect(await screen.findByText(/^Added Buy stamps to One offs/)).toBeInTheDocument();
    const [stamps] = await tasksNamed(t, 'Buy stamps');
    expect(stamps).toMatchObject({ kind: 'one_off' });
    expect(await minutesOf(t, stamps!.id)).not.toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(async () => expect(await tasksNamed(t, 'Buy stamps')).toEqual([]));

    await userEvent.click(add);
    await userEvent.click(within(screen.getByRole('dialog', { name: 'Add' })).getByRole('button', { name: 'Task in Write the report' }));
    expect(within(screen.getByRole('region', { name: 'Write the report' })).getByRole('form', { name: 'New task in Write the report' })).toBeInTheDocument();
  });

  it('a one off added with a day has its week from it: the pills go, and it counts only in the week of the day', async () => {
    const t = await openPlanning({ step: 1, seed: seedWeek });
    const adding = async (title: string, day: string) => {
      await userEvent.click(await screen.findByRole('button', { name: 'Add one off' }));
      const form = screen.getByRole('form', { name: 'Add a one off' });
      await userEvent.type(within(form).getByRole('combobox', { name: 'Title' }), title);
      expect(within(form).getByRole('button', { name: 'Add to Nov 2 to 8' })).toHaveAttribute('aria-pressed', 'true');
      await userEvent.click(within(form).getByRole('button', { name: 'Add day' }));
      fireEvent.change(within(form).getByLabelText('Day'), { target: { value: day } });
      expect(within(form).queryByRole('group', { name: 'Add to a week' })).toBeNull();
      await userEvent.click(within(form).getByRole('button', { name: 'Add one off' }));
      await screen.findByText(new RegExp(`^Added ${title} to One offs`));
      const [task] = await tasksNamed(t, title);
      const picks = (await listRecords(t.db, 'week_pick')).filter((p) => p.task_id === task!.id && !p.deleted_at).map((p) => p.week_start);
      await userEvent.click(within(form).getByRole('button', { name: 'Cancel' }));
      return picks;
    };
    expect(await adding('Buy stamps', '2026-11-05')).toEqual(['2026-11-02']);
    expect(await adding('Return the books', '2026-11-11')).toEqual(['2026-11-09']);
    expect(await adding('Book the dentist', '2026-11-25')).toEqual([]);
  });

  it('select mode hides the adders', async () => {
    await openPlanning({ step: 1, seed: seedWeek });
    await userEvent.click(await screen.findByRole('button', { name: 'Select' }));
    expect(screen.queryByRole('button', { name: /^Add task to / })).toBeNull();
  });

  it('on phone, + becomes the Add sheet, naming the project in view, with Task to Inbox', async () => {
    await openPlanning({ step: 1, layout: 'phone', seed: seedWeek });
    await userEvent.click(await screen.findByRole('button', { name: 'Add a task, one off, milestone or project' }));
    const sheet = screen.getByRole('dialog', { name: 'Add' });
    expect(within(sheet).getAllByRole('button').map((b) => b.textContent)).toEqual([
      '',
      'Task in Write the report',
      'One off',
      'Milestone in Write the report',
      'Project',
      'Task to Inbox',
    ]);
    await userEvent.click(within(sheet).getByRole('button', { name: 'Task in Write the report' }));
    expect(screen.getByRole('dialog', { name: 'New task in Write the report' })).toBeInTheDocument();
  });

  it.each(['desktop', 'phone'] as const)("on %s, + names a project under Other projects when it's the first there is, but not one closed there", async (layout) => {
    await openPlanning({
      step: 1,
      layout,
      seed: async (w) => {
        await w.create('project', { title: 'Build the shed', state: 'active', start: '2026-09-01', end: '2027-06-30' }, 'shed');
        await w.create('task', { kind: 'project', project_id: 'shed', title: 'Draw the plans', estimate_min: 120 }, 's1');
      },
    });
    const plus = await screen.findByRole('button', { name: layout === 'phone' ? 'Add a task, one off, milestone or project' : 'Add' });
    await userEvent.click(screen.getByRole('button', { name: 'Build the shed' }));
    await userEvent.click(plus);
    expect(within(screen.getByRole('dialog', { name: 'Add' })).queryByRole('button', { name: /^Task in / })).toBeNull();
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Add' })).toBeNull());
    await userEvent.click(screen.getByRole('button', { name: /^Build the shed/ }));
    await userEvent.click(plus);
    await userEvent.click(within(screen.getByRole('dialog', { name: 'Add' })).getByRole('button', { name: 'Task in Build the shed' }));
    expect(screen.getByRole(layout === 'phone' ? 'dialog' : 'form', { name: 'New task in Build the shed' })).toBeInTheDocument();
  });

  it('+ names the first project in the list, before one under Other projects with an earlier date', async () => {
    await openPlanning({
      step: 1,
      seed: async (w) => {
        await seedWeek(w);
        await w.create('project', { title: 'Build the shed', state: 'active', start: '2026-09-01', end: '2026-11-30' }, 'shed');
        await w.create('project', { title: 'Learn to draw', state: 'active', start: '2026-09-01', end: '2027-06-30', weekly_aim: 60 }, 'draw');
        for (const id of ['report', 'bread']) await w.set('project', id, { state: 'paused' });
      },
    });
    await screen.findByRole('region', { name: 'Build the shed' });
    await userEvent.click(await screen.findByRole('button', { name: 'Add' }));
    expect(within(screen.getByRole('dialog', { name: 'Add' })).getByRole('button', { name: /^Task in / })).toHaveTextContent('Task in Learn to draw');
  });

  describe.each(['desktop', 'phone'] as const)('Title finds the tasks you have, on %s', (layout) => {
    const grid = () => screen.getByRole('grid', { name: 'A new task or one you have' });

    it("+ Task lists its project first; a match that can go in the week has Pick's chip, which adds it in one tap", async () => {
      const t = await openPlanning({ step: 1, layout, seed: seedWeek });
      if (layout === 'phone') {
        await userEvent.click(await screen.findByRole('button', { name: 'Add a task, one off, milestone or project' }));
        await userEvent.click(within(screen.getByRole('dialog', { name: 'Add' })).getByRole('button', { name: 'Task in Write the report' }));
      } else {
        await userEvent.click(within(await screen.findByRole('region', { name: 'Write the report' })).getByRole('button', { name: 'Add task to Write the report' }));
      }
      const title = screen.getByRole('combobox', { name: 'Title' });
      // A word starting with t: "the" in Write the report, which finds its tasks, and "test" in Bake a test loaf.
      await userEvent.type(title, 't');
      await waitFor(() => expect(within(grid()).getAllByRole('rowgroup').map((g) => g.getAttribute('aria-label'))[0]).toBe('Write the report · This stretch'));
      expect(title).toHaveAttribute('aria-haspopup', 'grid');
      const chip = within(grid()).getByRole('gridcell', { name: /^Add \S+ to this week: Write chapter one$/ });
      await userEvent.click(chip);
      await waitFor(async () => expect(await minutesOf(t, 't2')).not.toBeNull());
      expect(title).toHaveFocus();
      // In the week, the chip says so, and is no longer something to press.
      expect(await within(grid()).findByRole('gridcell', { name: /this week: Write chapter one$/ })).toHaveTextContent(/^\d/);
      expect(t.nav().overlay).toBeNull();

      // Down reaches a task, Right its chip, Left the task again; Enter on the chip adds, on the task opens its popup.
      const rows = within(grid()).getAllByRole('row');
      const loaf = rows.findIndex((r) => within(r).queryByRole('gridcell', { name: /^Add \S+ to this week: Bake a test loaf$/ }));
      for (let i = 0; i < loaf; i++) await userEvent.keyboard('{ArrowDown}');
      const cells = within(rows[loaf]!).getAllByRole('gridcell');
      expect(title).toHaveAttribute('aria-activedescendant', cells[0]!.id);
      await userEvent.keyboard('{ArrowRight}');
      expect(title).toHaveAttribute('aria-activedescendant', cells[1]!.id);
      await userEvent.keyboard('{ArrowLeft}');
      expect(title).toHaveAttribute('aria-activedescendant', cells[0]!.id);
      await userEvent.keyboard('{ArrowRight}{Enter}');
      await waitFor(async () => expect(await minutesOf(t, 'b1')).not.toBeNull());
      await userEvent.keyboard('{ArrowLeft}{Enter}');
      await waitFor(() => expect(t.nav().overlay).toEqual({ area: 'task', params: { task: 'b1', here: 'p:report' } }));
    });

    it('+ One off lists One offs first, and the popup a task opens comes back to the form', async () => {
      const t = await openPlanning({ step: 1, layout, seed: seedWeek });
      if (layout === 'phone') {
        await userEvent.click(await screen.findByRole('button', { name: 'Add a task, one off, milestone or project' }));
        await userEvent.click(within(screen.getByRole('dialog', { name: 'Add' })).getByRole('button', { name: 'One off' }));
      } else {
        await userEvent.click(await screen.findByRole('button', { name: 'Add one off' }));
      }
      const form = screen.getByRole('form', { name: 'Add a one off' });
      const title = within(form).getByRole('combobox', { name: 'Title' });
      await waitFor(() => expect(title).toHaveFocus());
      await userEvent.type(title, 'the');
      await waitFor(() => expect(within(grid()).getAllByRole('rowgroup').map((g) => g.getAttribute('aria-label'))[0]).toBe('One offs'));
      expect(within(grid()).getAllByRole('row')[0]).toHaveAccessibleName('New one off: the');
      await userEvent.click(within(grid()).getByRole('gridcell', { name: /^Fix the gate/ }));
      await waitFor(() => expect(t.nav().overlay).toEqual({ area: 'task', params: { task: 'o2', here: 'oneoffs' } }));
      const popup = await screen.findByRole('dialog', { name: 'Fix the gate' });
      await userEvent.keyboard('{Escape}');
      await waitFor(() => expect(popup).not.toBeInTheDocument());
      await waitFor(() => expect(title).toHaveFocus());
      expect(title).toHaveValue('the');
      expect(form).toBeInTheDocument();
    });
  });
});

// The owner's report: at the largest text, the time button squeezed the name beside it until short words broke mid-word.
// jsdom lays nothing out, so this reads the sheet; e2e/large-text.spec.ts measures the row as drawn.
describe("a row's time button at the accessibility text sizes", () => {
  const css = readFileSync(join(import.meta.dirname, 'pick.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const rule = (selector: string) => new RegExp(`(^|\\n)${selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\{([^}]*)\\}`).exec(css)?.[2] ?? '';

  it('goes on its own line under the name, the name given the whole width, as the flow scrolls whole (shell.css)', () => {
    expect(rule(":where([data-layout]) .flowpane.big .planning .tk.editrow")).toContain('grid-template-columns:44px minmax(0,1fr)');
    expect(rule(":where([data-layout]) .flowpane.big .planning .tk.editrow>:is(.tq,.tpw)")).toContain('grid-column:2');
  });

  it('stays beside the name at the usual sizes', () => {
    expect(rule(':where([data-layout]) .planning .tk')).toContain('grid-template-columns:44px minmax(0,1fr) auto');
    expect(rule(':where([data-layout]) .planning .tk.editrow>:is(.tq,.tpw)')).not.toContain('grid-column');
  });
});
