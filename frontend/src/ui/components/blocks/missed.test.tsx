import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { localToInstant } from '../../../core/dates';
import { getRecord, outcomeId, weekPlanId } from '../../../core/records';
import type { Writer } from '../../../core/records';
import type { Layout } from '../../app/registry';
import { renderScreen } from '../../app/testing';
import { EST_STEPS } from '../estimateSteps';

afterEach(cleanup);

// Monday, Nov 2 in Chicago. The harness clock reads 2pm there.
const ZONE = 'America/Chicago';
const DAY = '2026-11-02';
const at = (h: number, m = 0) => localToInstant(DAY, h * 60 + m, ZONE);

// Five blocks went by unanswered this morning: two of the chapter, the email, piano practice and the water bill.
const morning = async (w: Writer) => {
  await w.create('week_plan', { week_start: DAY, finished_at: at(8) }, weekPlanId(DAY));
  await w.create('task', { kind: 'project', project_id: 'p', title: 'Draft chapter five', estimate_min: 180 }, 't1');
  await w.create('task', { kind: 'project', project_id: 'p', title: 'Email the editor', estimate_min: 60 }, 't2');
  await w.create('task', { kind: 'one_off', title: 'Pay the water bill' }, 't3');
  await w.create('practice', { title: 'Piano', target_min: 30, per: 'day', state: 'active' }, 'pr');
  const block = (id: string, fields: Record<string, unknown>, from: number, to: number) =>
    w.create('time_block', { ...fields, start: at(Math.floor(from), (from % 1) * 60), end: at(Math.floor(to), (to % 1) * 60), tz: ZONE }, id);
  await block('b1', { task_id: 't1' }, 9, 10);
  await block('b2', { task_id: 't2' }, 10.5, 11);
  await block('pb', { practice_id: 'pr' }, 11, 11.5);
  await block('b3', { task_id: 't1' }, 12, 13);
  await block('b4', { task_id: 't3' }, 13, 13.5);
};

const open = (layout: Layout = 'desktop') => renderScreen('today', { now: at(14), zone: ZONE, layout, seed: morning });
/** Moves an EstimateSlider to a time on its steps, as a drag let go there does. */
const slide = (slider: HTMLElement, minutes: number) => fireEvent.change(slider, { target: { value: String(EST_STEPS.indexOf(minutes)) } });
const sheet = (count = 5) => screen.findByRole('dialog', { name: `${count} ${count === 1 ? 'block' : 'blocks'} to answer` });
const rows = (dialog: HTMLElement) => within(dialog).getAllByRole('group').map((g) => g.getAttribute('aria-label'));
const outcome = (t: Awaited<ReturnType<typeof open>>, id: string) => getRecord(t.db, 'block_outcome', outcomeId(id));

describe('the blocks to answer sheet', () => {
  it('opens by itself, oldest first with the practice among them, and nothing answered', async () => {
    await open();
    const dialog = await sheet();
    expect(rows(dialog)).toEqual(['Draft chapter five', 'Email the editor', 'Piano', 'Draft chapter five', 'Pay the water bill']);
    const first = within(dialog).getAllByRole('group')[0]!;
    // Its name, which opens its popup, then its three answers.
    expect(within(first).getAllByRole('button').map((b) => b.getAttribute('aria-label') ?? b.textContent)).toEqual([
      'Draft chapter five',
      'Done: Draft chapter five',
      'Partly: Draft chapter five',
      'Not done: Draft chapter five',
    ]);
    expect(within(dialog).getByRole('button', { name: 'Did it: Piano' })).toBeVisible();
    expect(within(dialog).getByRole('button', { name: 'Some: Piano' })).toBeVisible();
    expect(within(dialog).getByRole('button', { name: 'Skipped: Piano' })).toBeVisible();
    expect(within(dialog).queryByRole('checkbox')).toBeNull();
    expect(within(dialog).queryByRole('button', { name: /None of them/ })).toBeNull();
    expect(within(dialog).getByRole('button', { name: 'Select' })).toHaveAttribute('aria-pressed', 'false');
  });

  it("opens a row's practice in its popup from its name, with the session's section at its top", async () => {
    await open();
    await userEvent.click(within(await sheet()).getByRole('button', { name: 'Piano' }));
    const popup = await screen.findByRole('dialog', { name: 'Piano' });
    expect(popup).toHaveClass('taskpop');
    expect(within(within(popup).getByRole('region', { name: 'Time block' })).getByRole('group', { name: 'How did it go?' })).toBeVisible();
  });

  it('says the time spent and the pauses on a row that was started', async () => {
    await renderScreen('today', {
      now: at(14),
      zone: ZONE,
      seed: async (w) => {
        await morning(w);
        await w.set('time_block', 'b3', { started_at: at(12), end: at(13, 9), paused_min: 9 });
      },
    });
    const row = within(await sheet()).getAllByRole('group')[3]!;
    expect(within(row).getByText('1h spent, 9 min paused.')).toBeVisible();
  });

  it('a practice paused and resumed logs its time less the pause', async () => {
    const t = await renderScreen('today', {
      now: at(14),
      zone: ZONE,
      seed: async (w) => {
        await morning(w);
        await w.set('time_block', 'pb', { started_at: at(11), end: at(11, 39), paused_min: 9 });
      },
    });
    await userEvent.click(within(await sheet()).getByRole('button', { name: 'Did it: Piano' }));
    await waitFor(async () => expect((await outcome(t, 'pb'))?.logged_min).toBe(30));
  });

  it('Done saves at once with Undo, and the task takes its later missed block with it', async () => {
    const t = await open();
    await userEvent.click(within(await sheet()).getAllByRole('button', { name: 'Done: Draft chapter five' })[0]!);
    expect(await screen.findByText('Answered Draft chapter five: done, 1 later block removed.')).toBeVisible();
    const dialog = await sheet(3);
    expect(rows(dialog)).toEqual(['Email the editor', 'Piano', 'Pay the water bill']);
    expect((await getRecord(t.db, 'task', 't1'))?.done_at).toBe(at(10));
    // Focus moves on to the row that took its place.
    await waitFor(() => expect(document.activeElement?.closest('[role="group"]')).toHaveAccessibleName('Email the editor'));

    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    expect(rows(await sheet())).toHaveLength(5);
    expect((await getRecord(t.db, 'task', 't1'))?.done_at).toBeNull();
    expect(await outcome(t, 'b1')).toMatchObject({ deleted_at: expect.any(String) });
  });

  it('Not done and Skipped save at once, each with its own words', async () => {
    const t = await open();
    await userEvent.click(within(await sheet()).getByRole('button', { name: 'Not done: Email the editor' }));
    expect(await screen.findByText('Answered Email the editor: not done, in To schedule.')).toBeVisible();
    await userEvent.click(within(await sheet(4)).getByRole('button', { name: 'Skipped: Piano' }));
    expect(await screen.findByText('Answered Piano: skipped.')).toBeVisible();
    expect(await outcome(t, 'b2')).toMatchObject({ result: 'not' });
    expect(await outcome(t, 'pb')).toMatchObject({ result: 'not', logged_min: 0 });
    await userEvent.click(within(await sheet(3)).getByRole('button', { name: 'Done: Pay the water bill' }));
    expect(await screen.findByText('Answered Pay the water bill: done.')).toBeVisible();
  });

  it("the top row's Done is filled, as the end-of-block prompt's is, and the row under takes it once that one is answered", async () => {
    await open();
    const filled = (dialog: HTMLElement) =>
      within(dialog)
        .getAllByRole('button')
        .filter((b) => b.classList.contains('pri'))
        .map((b) => b.getAttribute('aria-label'));
    expect(filled(await sheet())).toEqual(['Done: Draft chapter five']);
    await userEvent.click(within(await sheet()).getAllByRole('button', { name: 'Not done: Draft chapter five' })[0]!);
    expect(filled(await sheet(4))).toEqual(['Done: Email the editor']);
    await userEvent.click(within(await sheet(4)).getByRole('button', { name: 'Not done: Email the editor' }));
    // A practice's first answer, Did it, is its Done.
    expect(filled(await sheet(3))).toEqual(['Did it: Piano']);
  });

  it('at the largest text, the minutes stepper wraps, its value over minus and plus, in the sheet and the popup, and the bar covers the foot (ts-01 A)', () => {
    // jsdom draws no layout, so the rule itself is what's checked; the largest-text screenshots show it drawn.
    const css = readFileSync(join(__dirname, 'missed.css'), 'utf8');
    expect(css).toMatch(/:root\[data-text='large'\] \[data-layout\] :is\(\.missed \.missstep, \.blockstep\) \.stepper \{ flex-wrap: wrap;/);
    expect(css).toMatch(/:is\(\.missed \.missstep, \.blockstep\) \.stepval \{ flex: 1 1 100%; order: -1;/);
    // The bar stuck to the sheet's foot reaches over its padding, so no row shows below it.
    expect(css).toMatch(/\[data-layout='phone'\] \.missed \.missbar \{ bottom: calc\(-1 \* var\(--space-8\)\); margin-bottom: calc\(-1 \* var\(--space-8\)\); padding-bottom: var\(--space-8\); \}/);
  });

  it('Partly asks for the time left inside the sheet, from what was left, and Back saves nothing', async () => {
    const t = await open();
    let dialog = await sheet();
    await userEvent.click(within(dialog).getAllByRole('button', { name: 'Partly: Draft chapter five' })[0]!);
    // The step takes focus on its slider, the estimate's (ts-14 A2), under the step's question.
    const left = () => within(dialog).getByRole('slider', { name: 'Time left' });
    expect(left()).toHaveFocus();
    expect(left()).toHaveAttribute('aria-valuetext', '2h');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Back' }));
    expect(rows(dialog)).toHaveLength(5);
    expect(within(dialog).getAllByRole('button', { name: 'Partly: Draft chapter five' })[0]!).toHaveFocus();
    expect(await outcome(t, 'b1')).toBeUndefined();

    await userEvent.click(within(dialog).getAllByRole('button', { name: 'Partly: Draft chapter five' })[0]!);
    slide(left(), 150);
    expect(left()).toHaveAttribute('aria-valuetext', '2h 30m');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Answered Draft chapter five: partly, 2 hours 30 minutes left in To schedule.')).toBeVisible();
    expect(await outcome(t, 'b1')).toMatchObject({ result: 'partly', remaining_min: 150 });
    // The task is still open, so its later block stays to be answered.
    dialog = await sheet(4);
    expect(rows(dialog)[2]).toBe('Draft chapter five');
  });

  it("in Partly, a row's name opens its task's popup; closed, the sheet is still on Partly with nothing answered", async () => {
    const t = await open();
    const dialog = await sheet();
    await userEvent.click(within(dialog).getAllByRole('button', { name: 'Partly: Draft chapter five' })[0]!);
    slide(within(dialog).getByRole('slider', { name: 'Time left' }), 150);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Draft chapter five' }));
    const popup = await screen.findByRole('dialog', { name: 'Draft chapter five' });
    await userEvent.click(within(popup).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Draft chapter five' })).toBeNull());
    expect(within(dialog).getByRole('heading', { name: 'How much is left?' })).toBeVisible();
    expect(within(dialog).getByRole('slider', { name: 'Time left' })).toHaveAttribute('aria-valuetext', '2h 30m');
    expect(await outcome(t, 'b1')).toBeUndefined();
  });

  it("a practice's Some logs the minutes done", async () => {
    const t = await open();
    const dialog = await sheet();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Some: Piano' }));
    expect(within(dialog).getByRole('heading', { name: 'How much did you do?' })).toBeVisible();
    const done = within(dialog).getByRole('slider', { name: 'Minutes done' });
    expect(done).toHaveAttribute('aria-valuetext', '15m');
    slide(done, 20);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Answered Piano: some, 20 minutes done.')).toBeVisible();
    expect(await outcome(t, 'pb')).toMatchObject({ result: 'done', logged_min: 20 });
  });

  it('Select mode answers every ticked row at once, with one Undo, and Done is Did it for a practice', async () => {
    const t = await open();
    const dialog = await sheet();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Select' }));
    const boxes = within(dialog).getAllByRole('checkbox');
    expect(boxes.map((b) => (b as HTMLInputElement).checked)).toEqual([false, false, false, false, false]);
    expect(within(dialog).getByRole('status')).toHaveTextContent('0 selected');
    for (const name of ['Done', 'Partly', 'Not done']) expect(within(dialog).getByRole('button', { name })).toBeDisabled();

    await userEvent.click(within(dialog).getByRole('checkbox', { name: 'Email the editor' }));
    await userEvent.click(within(dialog).getByRole('checkbox', { name: 'Piano' }));
    expect(within(dialog).getByRole('status')).toHaveTextContent('2 selected');
    expect(within(dialog).getByText('For a practice, Done counts as Did it.')).toBeVisible();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Done' }));
    expect(await screen.findByText('Answered 2 blocks.')).toBeVisible();
    expect(await outcome(t, 'b2')).toMatchObject({ result: 'done' });
    expect(await outcome(t, 'pb')).toMatchObject({ result: 'done', logged_min: 30 });
    // Back to answering row by row.
    expect(rows(await sheet(3))).toEqual(['Draft chapter five', 'Draft chapter five', 'Pay the water bill']);
    expect(within(await sheet(3)).queryByRole('checkbox')).toBeNull();

    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    expect(rows(await sheet())).toHaveLength(5);
    expect(await outcome(t, 'b2')).toMatchObject({ deleted_at: expect.any(String) });
    expect(await outcome(t, 'pb')).toMatchObject({ deleted_at: expect.any(String) });
  });

  it('Partly for a selection gives each row its own slider from its own value, saved together', async () => {
    const t = await open();
    const dialog = await sheet();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Select' }));
    await userEvent.click(within(dialog).getAllByRole('checkbox', { name: 'Draft chapter five' })[0]!);
    await userEvent.click(within(dialog).getByRole('checkbox', { name: 'Email the editor' }));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Partly' }));
    expect(within(dialog).getByRole('slider', { name: 'Time left: Draft chapter five' })).toHaveAttribute('aria-valuetext', '2h');
    const email = within(dialog).getByRole('slider', { name: 'Time left: Email the editor' });
    expect(email).toHaveAttribute('aria-valuetext', '30m');
    slide(email, 25);
    expect(within(dialog).getByRole('slider', { name: 'Time left: Email the editor' })).toHaveAttribute('aria-valuetext', '25m');

    // Back keeps the selection.
    await userEvent.click(within(dialog).getByRole('button', { name: 'Back' }));
    expect(within(dialog).getByRole('status')).toHaveTextContent('2 selected');
    expect(within(dialog).getByRole('button', { name: 'Partly' })).toHaveFocus();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Partly' }));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save 2 answers' }));
    expect(await screen.findByText('Answered 2 blocks.')).toBeVisible();
    expect(await outcome(t, 'b1')).toMatchObject({ result: 'partly', remaining_min: 120 });
    expect(await outcome(t, 'b2')).toMatchObject({ result: 'partly', remaining_min: 30 });
  });

  it('Cancel leaves Select mode with nothing changed', async () => {
    const t = await open();
    const dialog = await sheet();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Select' }));
    await userEvent.click(within(dialog).getByRole('checkbox', { name: 'Piano' }));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(within(dialog).queryByRole('checkbox')).toBeNull();
    expect(within(dialog).getByRole('button', { name: 'Select' })).toHaveFocus();
    expect(await outcome(t, 'pb')).toBeUndefined();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Select' }));
    expect(within(dialog).getByRole('status')).toHaveTextContent('0 selected');
  });

  it('Select all then Not done answers every one, and the sheet goes', async () => {
    const t = await open();
    const dialog = await sheet();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Select' }));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Select all' }));
    expect(within(dialog).getByRole('status')).toHaveTextContent('5 selected');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Not done' }));
    expect(await screen.findByText('Answered 5 blocks.')).toBeVisible();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    for (const id of ['b1', 'b2', 'b3', 'b4']) expect(await outcome(t, id)).toMatchObject({ result: 'not' });
    expect(await outcome(t, 'pb')).toMatchObject({ result: 'not', logged_min: 0 });
  });

  it('answers are round icon buttons in columns under their heads, each named in full, with no key to decode', async () => {
    await open();
    const dialog = await sheet();
    expect(within(dialog).queryByRole('button', { name: 'What the icons mean' })).toBeNull();
    // The heads are seen only: each button says its own word and name to a screen reader.
    const heads = dialog.querySelector('.misscols')!;
    expect(heads).toHaveAttribute('aria-hidden', 'true');
    expect([...heads.querySelectorAll('span')].map((h) => h.textContent)).toEqual(['Done', 'Partly', 'Not done']);
    const first = within(dialog).getAllByRole('group')[0]!;
    for (const name of ['Done', 'Partly', 'Not done']) {
      const answer = within(first).getByRole('button', { name: `${name}: Draft chapter five` });
      expect(answer).toHaveClass('btn-icon', 'missround');
      // Its word is drawn only at the large text sizes, where the heads go.
      expect(answer.querySelector('.missword')).toHaveTextContent(name);
    }
    expect(within(dialog).getByRole('button', { name: 'Some: Piano' }).querySelector('.missword')).toHaveTextContent('Some');
    // The top row's Done is the sheet's one filled button; the rest are outlined.
    expect([...dialog.querySelectorAll('.btn.pri')].map((b) => b.getAttribute('aria-label'))).toEqual(['Done: Draft chapter five']);
    // At the large text sizes the heads go and each button shows its word.
    const css = readFileSync(join(__dirname, 'missed.css'), 'utf8');
    expect(css).toMatch(/:root\[data-text='large'\] \[data-layout\] \.missed \.misscols \{ display: none; \}/);
    expect(css).toMatch(/:root\[data-text='large'\] \[data-layout\] \.missed \.missword \{ display: inline; \}/);
    // The filled Done's tick is drawn in the colour on the accent, not the icon button's grey.
    expect(css).toMatch(/\[data-layout\] \.missed \.missround\.pri \{ color: var\(--on-accent\); \}/);
  });

  it('works from the keyboard', async () => {
    const t = await open();
    const dialog = await sheet();
    const focusedRow = () => document.activeElement?.closest('[role="group"]')?.getAttribute('aria-label');
    await waitFor(() => expect(focusedRow()).toBe('Draft chapter five'));
    await userEvent.keyboard('{ArrowDown}');
    expect(focusedRow()).toBe('Email the editor');
    await userEvent.keyboard('3');
    expect(await screen.findByText('Answered Email the editor: not done, in To schedule.')).toBeVisible();
    await waitFor(() => expect(focusedRow()).toBe('Piano'));

    await userEvent.keyboard('s');
    expect(within(dialog).getByRole('status')).toHaveTextContent('0 selected');
    await userEvent.keyboard(' ');
    expect(within(dialog).getByRole('checkbox', { name: 'Piano' })).toBeChecked();
    await userEvent.keyboard('{ArrowUp}{ArrowUp}');
    expect(focusedRow()).toBe('Draft chapter five');
    await userEvent.keyboard('a');
    expect(within(dialog).getByRole('status')).toHaveTextContent('4 selected');
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(await outcome(t, 'pb')).toBeUndefined();

    // Put away, they wait in To schedule's Since you planned, with Answer.
    await userEvent.click(within(await screen.findByRole('region', { name: 'To schedule' })).getByRole('button', { name: /^Answer/ }));
    await sheet(4);
    await waitFor(() => expect(focusedRow()).toBe('Draft chapter five'));
    await userEvent.keyboard('s');
    await userEvent.keyboard('a');
    await userEvent.keyboard('1');
    expect(await screen.findByText('Answered 4 blocks.')).toBeVisible();
    expect(await outcome(t, 'b4')).toMatchObject({ result: 'done' });
  });

  it('Later puts it away for the session, and Answer brings it back', async () => {
    await open();
    await userEvent.click(within(await sheet()).getByRole('button', { name: 'Later' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await userEvent.click(await screen.findByRole('button', { name: /^Answer/ }));
    expect(await sheet()).toBeVisible();
  });

  it("on phone, today's blocks ask on themselves on the day, and earlier days' open the sheet from the strip footer's count: a modal sheet with a way to put it away", async () => {
    await open('phone');
    await screen.findByRole('region', { name: "Today's timeline" });
    expect(screen.queryByRole('dialog')).toBeNull();
    cleanup();
    // The next day, they're from an earlier day; the practice, a day's own, has passed.
    await renderScreen('today', { now: localToInstant('2026-11-03', 14 * 60, ZONE), zone: ZONE, layout: 'phone', seed: morning });
    await userEvent.click(await screen.findByRole('button', { name: /4 to answer/ }));
    // On today the count opens Plan today, which starts with them.
    await userEvent.click(await within(await screen.findByRole('dialog', { name: 'Plan today' })).findByRole('button', { name: /^Answer/ }));
    const dialog = await sheet(4);
    expect(dialog).toHaveAttribute('data-layer');
    expect(within(dialog).getByRole('button', { name: 'Later' })).toBeVisible();
  });

  it('stays up for the last row, rather than switching to another prompt', async () => {
    await open();
    await userEvent.click(within(await sheet()).getByRole('button', { name: 'Select' }));
    const dialog = await sheet();
    for (const box of within(dialog).getAllByRole('checkbox').slice(0, 4)) await userEvent.click(box);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Not done' }));
    expect(rows(await sheet(1))).toEqual(['Pay the water bill']);
  });
});
