import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getRecord } from '../../../core/records';
import type { Writer } from '../../../core/records';
import { instantMs } from '../../../core/dates';
import { renderInApp, renderScreen } from '../../app/testing';
import type { Harness } from '../../app/testing';
import { SplitAsk } from './SplitAsk';
import type { Shortened } from './SplitAsk';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

// The harness clock is Monday Nov 2, 2026, in Chicago.
async function paint(w: Writer) {
  await w.create('project', { title: 'Paint the fence', state: 'active', start: '2026-10-01', end: '2026-12-15' }, 'p1');
  await w.create('milestone', { project_id: 'p1', title: 'Buy the paint', due: '2026-11-20' }, 'm1');
  // No tasks, so it offers Mark done.
  await w.create('milestone', { project_id: 'p1', title: 'Prime the wood', due: '2026-11-27' }, 'm2');
  await w.create('task', { kind: 'project', project_id: 'p1', milestone_id: 'm1', title: 'Pick a colour', estimate_min: 30 }, 't1');
}

const project = () => renderScreen('plan', { seed: paint, params: { project: 'p1' } });

/** The next save fails, as when the disk is full. */
function failNextSave(t: Harness) {
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  vi.spyOn(t.db, 'transaction').mockRejectedValueOnce(new Error('disk full'));
}

const failed = () => screen.findByText("Couldn't save that. Try again.");

describe('editors after a failed save', () => {
  it('Add milestone keeps what was typed and never says it was added', async () => {
    const t = await project();
    await userEvent.click(await screen.findByRole('button', { name: 'Add milestone' }));
    const editor = screen.getByRole('dialog', { name: 'Add milestone' });
    await userEvent.type(within(editor).getByLabelText('Name'), 'Sand the fence');
    fireEvent.change(within(editor).getByLabelText('Due date'), { target: { value: '2026-11-25' } });
    failNextSave(t);
    await userEvent.click(within(editor).getByRole('button', { name: 'Add' }));
    await failed();
    expect(within(editor).getByLabelText('Name')).toHaveValue('Sand the fence');
    expect(within(editor).getByLabelText('Due date')).toHaveValue('2026-11-25');
    expect(within(editor).getByRole('status')).toBeEmptyDOMElement();
    expect(within(editor).getByRole('button', { name: 'Cancel' })).toBeVisible();
  });

  it('Edit milestone stays open when Save fails', async () => {
    const t = await project();
    await userEvent.click(await screen.findByRole('button', { name: /^Milestone: Buy the paint/ }));
    const editor = screen.getByRole('dialog', { name: 'Edit milestone' });
    await userEvent.clear(within(editor).getByLabelText('Name'));
    await userEvent.type(within(editor).getByLabelText('Name'), 'Buy white paint');
    failNextSave(t);
    await userEvent.click(within(editor).getByRole('button', { name: 'Save' }));
    await failed();
    expect(screen.getByRole('dialog', { name: 'Edit milestone' })).toBe(editor);
    expect(within(editor).getByLabelText('Name')).toHaveValue('Buy white paint');
    expect((await getRecord(t.db, 'milestone', 'm1'))?.title).toBe('Buy the paint');
  });

  it('Edit milestone stays open when Mark done fails', async () => {
    const t = await project();
    await userEvent.click(await screen.findByRole('button', { name: /^Milestone: Prime the wood/ }));
    const editor = screen.getByRole('dialog', { name: 'Edit milestone' });
    failNextSave(t);
    await userEvent.click(within(editor).getByRole('button', { name: 'Mark done' }));
    await failed();
    expect(screen.getByRole('dialog', { name: 'Edit milestone' })).toBe(editor);
    expect((await getRecord(t.db, 'milestone', 'm2'))?.met_at).toBeFalsy();
  });
});

async function stretch(w: Writer) {
  await w.create('objective', { title: 'Run a 10k', state: 'active' }, 'g1');
  await w.create('practice', { title: 'Stretch', target_min: 15, per: 'day', state: 'active', preferred_times: [420] }, 'pr1');
}

const unchanged = { title: 'Stretch', target_min: 15, preferred_times: [420] };

/** Stretch as it was seeded, with no goal. */
async function expectUnchanged(t: Harness) {
  const practice = await getRecord(t.db, 'practice', 'pr1');
  expect(practice).toMatchObject(unchanged);
  expect(practice?.objective_id ?? null).toBeNull();
}
const unsaved = "Your changes aren't saved. Save them, or Cancel to drop them.";

/** Opens Stretch's popup from its row under No goal, on desktop or phone. */
async function openStretch(layout: 'desktop' | 'phone') {
  const t = await renderScreen('plan', { layout, seed: stretch, params: { show: 'nogoal' } });
  const open = await screen.findByRole('button', { name: /^Stretch/ });
  await userEvent.click(open);
  await screen.findByRole('dialog', { name: 'Stretch' });
  const editor = () => screen.getByRole('dialog', { name: 'Stretch' });
  return { t, open, editor };
}

/** Its name, behind Rename in the popup's heading, as a task's is. */
async function nameOf(editor: HTMLElement) {
  const rename = within(editor).queryByRole('button', { name: /^Rename / });
  if (rename) await userEvent.click(rename);
  return within(editor).getByLabelText('Name');
}

/** Changes every field: name, goal, days, length and time. */
async function editStretch(editor: HTMLElement) {
  const name = await nameOf(editor);
  await userEvent.clear(name);
  await userEvent.type(name, 'Stretch daily');
  fireEvent.change(within(editor).getByRole('slider', { name: 'Each session' }), { target: { value: '30' } });
  await userEvent.selectOptions(within(editor).getByRole('combobox', { name: 'Goal' }), 'Run a 10k');
  await userEvent.click(within(editor).getByRole('button', { name: 'Weekdays' }));
  fireEvent.change(within(editor).getByLabelText('Usual time'), { target: { value: '18:30' } });
}

describe.each(['phone', 'desktop'] as const)('a practice editor on %s', (layout) => {
  it('changes nothing until Save, and Cancel drops every change and gives focus back', async () => {
    const { t, open, editor } = await openStretch(layout);
    await editStretch(editor());
    expect(within(editor()).getByLabelText('Usual time')).toHaveValue('18:30');
    await expectUnchanged(t);
    await userEvent.click(within(editor()).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    await waitFor(() => expect(open).toHaveFocus());
    await expectUnchanged(t);

    await userEvent.click(open);
    expect(await nameOf(await screen.findByRole('dialog', { name: 'Stretch' }))).toHaveValue('Stretch');
    expect(within(editor()).getByLabelText('Usual time')).toHaveValue('07:00');
  });

  it('Save writes every change at once, with Undo', async () => {
    const { t, editor } = await openStretch(layout);
    await editStretch(editor());
    const writes = vi.spyOn(t.db, 'transaction');
    await userEvent.click(within(editor()).getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Saved Stretch daily: 30m every weekday, around 6:30pm. Placed 5 sessions at their set times.')).toBeVisible();
    expect(writes).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(await getRecord(t.db, 'practice', 'pr1')).toMatchObject({ title: 'Stretch daily', target_min: 30, objective_id: 'g1', days: [0, 1, 2, 3, 4], preferred_times: [1110] });
    // The row goes to its new goal, so focus goes to the title of the one it left.
    await waitFor(() => expect(screen.queryByRole('button', { name: /^Stretch daily/ })).toBeNull());
    await waitFor(() => expect(screen.getByRole('heading', { level: 1, name: 'No goal' })).toHaveFocus());
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(() => expectUnchanged(t));
  });

  it('Save with nothing changed closes without writing', async () => {
    const { t, open, editor } = await openStretch(layout);
    const writes = vi.spyOn(t.db, 'transaction');
    await userEvent.click(within(editor()).getByRole('button', { name: 'Save' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    await waitFor(() => expect(open).toHaveFocus());
    expect(writes).not.toHaveBeenCalled();
  });

  it('a blank name is never saved', async () => {
    const { t, editor } = await openStretch(layout);
    await userEvent.clear(await nameOf(editor()));
    await userEvent.click(within(editor()).getByRole('button', { name: 'Save' }));
    expect(within(editor()).getByRole('alert')).toHaveTextContent('Give it a name.');
    expect((await getRecord(t.db, 'practice', 'pr1'))?.title).toBe('Stretch');
  });

  it('with changes, Esc keeps it open and says so; without, Esc closes it', async () => {
    const { t, open, editor } = await openStretch(layout);
    await userEvent.type(await nameOf(editor()), ' daily');
    await userEvent.keyboard('{Escape}');
    expect(within(editor()).getByRole('alert')).toHaveTextContent(unsaved);
    expect(within(editor()).getByRole('button', { name: 'Save' })).toHaveFocus();
    // The backdrop on phone, and the close button on desktop, too.
    await userEvent.click(layout === 'phone' ? screen.getAllByRole('button', { name: 'Close' })[0]! : within(editor()).getByRole('button', { name: 'Close' }));
    expect(screen.getByRole('dialog', { name: 'Stretch' })).toBeVisible();
    expect(within(editor()).getByLabelText('Name')).toHaveValue('Stretch daily');
    expect((await getRecord(t.db, 'practice', 'pr1'))?.title).toBe('Stretch');

    await userEvent.click(within(editor()).getByRole('button', { name: 'Cancel' }));
    await userEvent.click(open);
    await screen.findByRole('dialog', { name: 'Stretch' });
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
    await waitFor(() => expect(open).toHaveFocus());
  });

  it('Pause practice acts at once, apart from Save and Cancel, with Undo', async () => {
    const { t, editor } = await openStretch(layout);
    await userEvent.click(within(editor()).getByRole('button', { name: 'Pause practice' }));
    await waitFor(async () => expect((await getRecord(t.db, 'practice', 'pr1'))?.state).toBe('paused'));
    expect(await within(editor()).findByRole('button', { name: 'Resume practice' })).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(async () => expect((await getRecord(t.db, 'practice', 'pr1'))?.state).toBe('active'));
  });
});

describe.each(['desktop', 'phone'] as const)('Edit milestone on %s', (layout) => {
  const open = async () => {
    const t = await renderScreen('plan', { layout, seed: paint, params: { project: 'p1' } });
    const opener = await screen.findByRole('button', { name: /^Milestone: Buy the paint/ });
    await userEvent.click(opener);
    return { t, opener, editor: () => screen.getByRole('dialog', { name: 'Edit milestone' }) };
  };

  it('with changes, Esc and a click outside keep it open and say so; Cancel drops them', async () => {
    const { t, opener, editor } = await open();
    await userEvent.type(within(editor()).getByLabelText('Name'), ' and brushes');
    await userEvent.keyboard('{Escape}');
    expect(within(editor()).getByRole('alert')).toHaveTextContent(unsaved);
    expect(within(editor()).getByRole('button', { name: 'Save' })).toHaveFocus();
    if (layout === 'phone') await userEvent.click(within(editor()).getByRole('button', { name: 'Close' }));
    else fireEvent.pointerDown(document.body);
    expect(within(editor()).getByLabelText('Name')).toHaveValue('Buy the paint and brushes');
    await userEvent.click(within(editor()).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog', { name: 'Edit milestone' })).toBeNull();
    expect((await getRecord(t.db, 'milestone', 'm1'))?.title).toBe('Buy the paint');

    // With nothing changed, Esc closes it, and focus goes back.
    await userEvent.click(opener);
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('dialog', { name: 'Edit milestone' })).toBeNull();
    await waitFor(() => expect(opener).toHaveFocus());
  });

  it('Drop milestone asks in place of the fields, under the sheet\'s heading on phone', async () => {
    const { editor } = await open();
    expect(within(editor()).getByRole('heading')).toHaveTextContent('Edit milestone');
    // Red, as every Drop is: outlined where it asks, and filled as the answer.
    expect(within(editor()).getByRole('button', { name: 'Drop milestone' })).toHaveClass('danger');
    await userEvent.click(within(editor()).getByRole('button', { name: 'Drop milestone' }));
    expect(within(editor()).getByText('Drop Buy the paint?')).toBeVisible();
    expect(within(editor()).getByRole('button', { name: 'Drop milestone' })).toHaveClass('pri', 'danger');
    expect(within(editor()).queryAllByRole('heading').map((h) => h.textContent)).toEqual(layout === 'phone' ? ['Edit milestone'] : []);
  });

  it('Save says what it saved, with Undo', async () => {
    const { t, editor } = await open();
    await userEvent.type(within(editor()).getByLabelText('Name'), ' and brushes');
    await userEvent.click(within(editor()).getByRole('button', { name: 'Save' }));
    const saved = (await screen.findByText('Saved Buy the paint and brushes.')).closest('.toast') as HTMLElement;
    expect((await getRecord(t.db, 'milestone', 'm1'))?.title).toBe('Buy the paint and brushes');
    await userEvent.click(within(saved).getByRole('button', { name: 'Undo' }));
    await waitFor(async () => expect((await getRecord(t.db, 'milestone', 'm1'))?.title).toBe('Buy the paint'));
  });
});

describe("What about the other 30m? in the undo history", () => {
  // Paint the fence, an hour, whose block on Monday was made 5pm to 5:30pm from 5pm to 6pm.
  const ask: Shortened = { blockId: 'b1', taskId: 't9', title: 'Paint the fence', slot: { date: '2026-11-02', start: 17 * 60, end: 17 * 60 + 30 }, wasMin: 60, week: '2026-11-02' };
  const seed = async (w: Writer) => {
    await w.create('task', { kind: 'inbox', title: 'Paint the fence', estimate_min: 60 }, 't9');
    await w.create('time_block', { task_id: 't9', start: '2026-11-02T23:00:00Z', end: '2026-11-02T23:30:00Z', tz: 'America/Chicago' }, 'b1');
  };

  it('undoes Split it from the history, giving the block its length back', async () => {
    const t = await renderInApp(<SplitAsk ask={ask} onDone={() => undefined} />, { seed });
    // One text, which VoiceOver reads whole: WebKit on iOS gives each text node an element.
    expect((await screen.findByText('Split it keeps 30m unscheduled. Change the estimate takes it off the task.')).childNodes).toHaveLength(1);
    await userEvent.click(await screen.findByRole('button', { name: 'Split it' }));
    expect(await screen.findByText('Split Paint the fence: 30m stays unscheduled.')).toBeVisible();
    expect(t.history.next().undo).toBe('Split');
    expect((await t.history.undo()).kind).toBe('done');
    expect(instantMs((await getRecord(t.db, 'time_block', 'b1'))!.end)).toBe(Date.parse('2026-11-03T00:00:00Z'));
  });

  it('undoes Change the estimate from the history', async () => {
    const t = await renderInApp(<SplitAsk ask={ask} onDone={() => undefined} />, { seed });
    await userEvent.click(await screen.findByRole('button', { name: 'Change the estimate' }));
    expect(await screen.findByText('Paint the fence is now 30m. Its estimate was 1h.')).toBeVisible();
    expect(t.history.next().undo).toBe('Change estimate');
    expect((await t.history.undo()).kind).toBe('done');
    expect((await getRecord(t.db, 'task', 't9'))?.estimate_min).toBe(60);
  });
});
