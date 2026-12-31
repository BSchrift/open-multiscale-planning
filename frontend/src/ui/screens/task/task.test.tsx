import { protocol } from '@multiscale/config';
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SQL } from '../../../core/queries';
import { MAX_NOTES } from '../../../core/notes';
import { MAX_START_WITH } from '../../../core/startWith';
import { getRecord, listRecords, outcomeId, setWeekPick, weekPickId } from '../../../core/records';
import { byteLength } from '../../../core/sync';
import type { Writer } from '../../../core/records';
import type { Fields } from '../../../core/types';
import type { Layout } from '../../app/registry';
import { pickFrom, renderScreen, sayDelete, typeTime } from '../../app/testing';
import type { Harness } from '../../app/testing';
import { EST_STEPS } from '../../components/EstimateSlider';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

async function report(w: Writer) {
  await w.create('project', { title: 'Report', state: 'active', start: '2026-10-01', end: '2026-12-15' }, 'p1');
  await w.create('milestone', { project_id: 'p1', title: 'Drafts', due: '2026-11-20' }, 'm1');
  await w.create('milestone', { project_id: 'p1', title: 'Final', due: '2026-12-10' }, 'm2');
  await w.create('milestone', { project_id: 'p1', title: 'Outline', due: '2026-10-20', met_at: '2026-10-19T15:00:00Z' }, 'm0');
  await w.create('project', { title: 'Garden', state: 'finished', start: '2026-01-01', end: '2026-06-01' }, 'p2');
  await w.create(
    'task',
    { kind: 'project', project_id: 'p1', milestone_id: 'm1', title: 'Draft the summary', estimate_min: 120, notes: 'Use the **Q3 numbers** first.' },
    't1',
  );
  await w.create('task', { kind: 'inbox', title: 'Call the bank' }, 'i1');
  await w.create('task', { kind: 'one_off', title: 'Return the drill', schedule: { type: 'once', from: '2026-11-07' }, next_due: '2026-11-07' }, 'o1');
  await w.create('task', { kind: 'one_off', title: 'Water the plants', schedule: { type: 'float', every: 1, unit: 'week' }, next_due: '2026-11-09' }, 'o2');
  await w.create('task', { kind: 'inbox', title: 'Renew the passport', schedule: { type: 'once', from: '2026-11-16', to: '2026-11-20' }, next_due: '2026-11-16' }, 'i2');
}

const open = (task: string, options: { layout?: Layout; note?: string; seed?: (w: Writer) => Promise<void> } = {}) => {
  const close = vi.fn();
  return renderScreen('task', {
    layout: options.layout ?? 'desktop',
    seed: options.seed ?? report,
    presentation: 'overlay',
    params: { task, ...(options.note ? { note: options.note } : {}) },
    close,
  }).then((t) => ({ t, close }));
};
const record = (t: Harness, id: string) => getRecord(t.db, 'task', id);

describe('the task popup', () => {
  for (const layout of ['desktop', 'phone'] as const) {
    it(`shows the task top to bottom, with focus on its name (${layout})`, async () => {
      await open('t1', { layout });
      const popup = await screen.findByRole('dialog', { name: 'Draft the summary' });
      expect(popup).toHaveAttribute('aria-modal', 'true');
      expect(popup).toHaveClass('taskpop');
      // Read as the heading, so the phone's keyboard stays down until a field is tapped.
      await waitFor(() => expect(within(popup).getByRole('heading', { name: 'Draft the summary' })).toHaveFocus());
      const order = Array.from(popup.querySelectorAll('h2, input[type="range"], .ssfield, .tagfieldsec, .notesname, .taskpopbar button')).map((e) =>
        e.matches('.ssfield') ? 'Belongs to' : e.matches('.tagfieldsec') ? 'Tags' : e.matches('input') ? 'Time estimate' : e.textContent,
      );
      expect(order).toEqual(['Draft the summary', 'Time estimate', 'Belongs to', 'Tags', 'Description', 'Delete task…', 'Cancel', 'Save']);
      // With no tags, Tags is one Add tag line.
      expect(within(popup).getByRole('button', { name: 'Add tag' })).toBeVisible();
      expect(within(popup).getByRole('slider', { name: 'Time estimate' })).toHaveAttribute('aria-valuetext', '2h');
      // A search on desktop, showing where it is; on phone a button saying so, which opens a sheet of places.
      if (layout === 'desktop') expect(within(popup).getByRole('combobox', { name: 'Belongs to' })).toHaveDisplayValue('Report, Drafts');
      else expect(within(popup).getByLabelText('Belongs to')).toHaveAccessibleName('Belongs to: Report, Drafts');
      expect(within(popup).getByText('Q3 numbers').tagName).toBe('STRONG');
      // Its × is in its header; phone has a grab handle too.
      expect(within(popup).getByRole('button', { name: 'Close' })).toBeVisible();
      expect(!!popup.querySelector('.taskpopgrab')).toBe(layout === 'phone');
    });
  }

  it('offers every open milestone of active projects, Done, One offs and Inbox, but not met milestones or finished projects', async () => {
    await open('t1');
    const popup = await screen.findByRole('dialog', { name: 'Draft the summary' });
    await userEvent.click(within(popup).getByLabelText('Belongs to'));
    expect(within(popup).getAllByRole('option').map((o) => o.textContent)).toEqual(['Inbox', 'One offs', 'Report, Drafts This stretch', 'Report, Final This stretch', 'Report, Project end This stretch']);
  });

  it('on desktop, Belongs to is a search: typing narrows the places to those with the letters, and Enter takes the lit one', async () => {
    const { t, close } = await open('t1');
    const popup = await screen.findByRole('dialog', { name: 'Draft the summary' });
    const field = within(popup).getByRole('combobox', { name: 'Belongs to' });
    await userEvent.click(field);
    expect(field).toHaveAttribute('aria-expanded', 'true');
    // It opens on the place the task is in.
    expect(within(popup).getByRole('option', { name: 'Report, Drafts, This stretch' })).toHaveAttribute('aria-selected', 'true');
    await userEvent.keyboard('fin');
    expect(within(popup).getAllByRole('option').map((o) => o.textContent)).toEqual(['Report, Final This stretch']);
    expect(within(popup).getByRole('option', { name: 'Report, Final, This stretch' })).toHaveAttribute('aria-selected', 'true');
    expect(within(popup).getByText('Fin').tagName).toBe('B');
    expect(within(popup).getByText('1 match')).toHaveAttribute('aria-live', 'polite');
    // Enter takes the place, rather than saving the popup.
    await userEvent.keyboard('{Enter}');
    expect(field).toHaveDisplayValue('Report, Final');
    expect(field).toHaveAttribute('aria-expanded', 'false');
    expect(close).not.toHaveBeenCalled();
    await userEvent.click(within(popup).getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Moved Draft the summary to Report, Final.')).toBeVisible();
    expect(await record(t, 't1')).toMatchObject({ milestone_id: 'm2' });
  });

  it('on desktop, the arrows move over the places, Esc closes the list and then clears what was typed, and only then closes the popup', async () => {
    const { close } = await open('t1');
    const popup = await screen.findByRole('dialog', { name: 'Draft the summary' });
    const field = within(popup).getByRole('combobox', { name: 'Belongs to' });
    field.focus();
    await userEvent.keyboard('{ArrowDown}');
    expect(field).toHaveAttribute('aria-expanded', 'true');
    await userEvent.keyboard('{ArrowDown}');
    expect(field).toHaveAttribute('aria-activedescendant', within(popup).getByRole('option', { name: 'Report, Final, This stretch' }).id);
    await userEvent.keyboard('{ArrowUp}{ArrowUp}{Enter}');
    expect(field).toHaveDisplayValue('One offs');
    // The place taken stays selected, so typing replaces it.
    await userEvent.keyboard('zz');
    expect(within(popup).getByText('Nothing matches “zz”.')).toBeVisible();
    // None in the list; One offs' Repeats has options of its own below.
    expect(popup.querySelectorAll('[role="listbox"] [role="option"]')).toHaveLength(0);
    await userEvent.keyboard('{Escape}');
    expect(field).toHaveAttribute('aria-expanded', 'false');
    expect(field).toHaveDisplayValue('zz');
    await userEvent.keyboard('{Escape}');
    expect(field).toHaveDisplayValue('One offs');
    expect(close).not.toHaveBeenCalled();
    // The popup now has a change, so its own Esc asks first.
    await userEvent.keyboard('{Escape}');
    expect(within(popup).getByRole('alert')).toHaveTextContent("Your changes aren't saved.");
  });

  it('on phone, Belongs to is a button that opens the places in a sheet, ready to search, and a tap takes one', async () => {
    const { t } = await open('t1', { layout: 'phone' });
    const popup = await screen.findByRole('dialog', { name: 'Draft the summary' });
    await userEvent.click(within(popup).getByRole('button', { name: 'Belongs to: Report, Drafts' }));
    const sheet = await screen.findByRole('dialog', { name: 'Belongs to' });
    const search = within(sheet).getByRole('combobox', { name: 'Search places' });
    expect(search).toHaveFocus();
    expect(within(sheet).getAllByRole('option')).toHaveLength(5);
    await userEvent.keyboard('offs');
    expect(within(sheet).getAllByRole('option').map((o) => o.textContent)).toEqual(['One offs']);
    await userEvent.click(within(sheet).getByRole('option', { name: 'One offs' }));
    expect(screen.queryByRole('dialog', { name: 'Belongs to' })).toBeNull();
    expect(within(popup).getByRole('button', { name: 'Belongs to: One offs' })).toBeVisible();
    await userEvent.click(within(popup).getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Moved Draft the summary to One offs.')).toBeVisible();
    expect(await record(t, 't1')).toMatchObject({ kind: 'one_off' });
  });

  it('saves the name, estimate and description together, with Undo', async () => {
    const { t, close } = await open('t1');
    const popup = await screen.findByRole('dialog', { name: 'Draft the summary' });
    // The name shows a pencil, as Process's title does, so it reads as editable.
    const rename = within(popup).getByRole('button', { name: 'Rename Draft the summary' });
    expect(rename.querySelector('.pen svg')).not.toBeNull();
    await userEvent.click(rename);
    const name = within(popup).getByRole('textbox', { name: 'Name' });
    expect(name).toHaveFocus();
    await userEvent.clear(name);
    await userEvent.type(name, 'Draft the executive summary');
    fireEvent.change(within(popup).getByRole('slider', { name: 'Time estimate' }), { target: { value: String(EST_STEPS.indexOf(180)) } });
    await userEvent.click(within(popup).getByRole('button', { name: 'Edit description' }));
    await userEvent.type(within(popup).getByRole('textbox', { name: 'Description' }), '\n- Check the totals');
    await userEvent.click(within(popup).getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Saved Draft the executive summary.')).toBeVisible();
    expect(close).toHaveBeenCalled();
    expect(await record(t, 't1')).toMatchObject({
      title: 'Draft the executive summary',
      estimate_min: 180,
      notes: 'Use the **Q3 numbers** first.\n- Check the totals',
      milestone_id: 'm1',
    });
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(async () =>
      expect(await record(t, 't1')).toMatchObject({ title: 'Draft the summary', estimate_min: 120, notes: 'Use the **Q3 numbers** first.' }),
    );
  });

  it('has where to start next time, written at any time, saved with the rest and undone with it', async () => {
    const { t } = await open('t1');
    const popup = await screen.findByRole('dialog', { name: 'Draft the summary' });
    const field = within(popup).getByRole('textbox', { name: 'Next time, start with' });
    expect(field).toHaveValue('');
    expect(field).toHaveAttribute('maxlength', String(MAX_START_WITH));
    await userEvent.type(field, ' The Q3 table  ');
    await userEvent.click(within(popup).getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Saved Draft the summary.')).toBeVisible();
    expect(await record(t, 't1')).toMatchObject({ start_with: 'The Q3 table', notes: 'Use the **Q3 numbers** first.' });
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(async () => expect((await record(t, 't1'))?.start_with ?? null).toBeNull());
  });

  it("follows a line cleared as a repeating one off is marked done in it, so closing asks nothing and Save writes nothing back", async () => {
    const { t, close } = await open('r1', {
      seed: async (w) => {
        await report(w);
        await w.create('task', { kind: 'one_off', title: 'Water the plants', estimate_min: 15, schedule: { type: 'recurring', every: 1, unit: 'week', anchor: '2026-11-02' }, next_due: '2026-11-02', start_with: 'The ferns' }, 'r1');
      },
    });
    const popup = await screen.findByRole('dialog', { name: 'Water the plants' });
    const field = within(popup).getByRole('textbox', { name: 'Next time, start with' });
    expect(field).toHaveValue('The ferns');
    await userEvent.click(within(popup).getByRole('button', { name: 'Mark done' }));
    await waitFor(async () => expect((await record(t, 'r1'))?.start_with).toBeNull());
    await waitFor(() => expect(field).toHaveValue(''));
    await userEvent.click(within(popup).getByRole('button', { name: 'Close' }));
    expect(close).toHaveBeenCalled();
    expect((await record(t, 'r1'))?.start_with).toBeNull();
  });

  it("a finished task's has nowhere to start next time", async () => {
    await open('t1', {
      seed: async (w) => {
        await report(w);
        await w.set('task', 't1', { done_at: '2026-11-01T14:00:00Z' });
      },
    });
    const popup = await screen.findByRole('dialog', { name: 'Draft the summary' });
    expect(within(popup).queryByRole('textbox', { name: 'Next time, start with' })).toBeNull();
  });

  // The server stores a control, U+2028 and U+2029 as six bytes each, so a pasted description of MAX_NOTES of them
  // would make a record too large to sync.
  it.each([
    ['controls', '\x01', ''],
    ['line separators', '\u2028', '\n'],
    ['paragraph separators', '\u2029', '\n'],
  ])('saves a description of %s as a record the server takes', async (_, char, saved) => {
    const { t } = await open('t1');
    const popup = await screen.findByRole('dialog', { name: 'Draft the summary' });
    await userEvent.click(within(popup).getByRole('button', { name: 'Edit description' }));
    fireEvent.change(within(popup).getByRole('textbox', { name: 'Description' }), { target: { value: `a${char.repeat(MAX_NOTES - 2)}b` } });
    await userEvent.click(within(popup).getByRole('button', { name: 'Save' }));
    await waitFor(async () => expect((await record(t, 't1'))!.notes).toBe(`a${saved.repeat(MAX_NOTES - 2)}b`));
    expect(byteLength(await record(t, 't1'))).toBeLessThanOrEqual(protocol.sync.maxRecordBytes);
  });

  it('takes a typed estimate, where Esc and Enter stop at the field, and saves it with Save', async () => {
    const { t, close } = await open('t1');
    const popup = await screen.findByRole('dialog', { name: 'Draft the summary' });
    await typeTime(popup, 'Time estimate', '5h 20m', () => {
      expect(screen.getByRole('dialog', { name: 'Draft the summary' })).toBeInTheDocument();
      expect(close).not.toHaveBeenCalled();
    });
    expect(within(popup).getByRole('slider', { name: 'Time estimate' })).toHaveAttribute('aria-valuetext', '5h 20m');
    expect(await record(t, 't1')).toMatchObject({ estimate_min: 120 });
    await userEvent.click(within(popup).getByRole('button', { name: 'Save' }));
    await waitFor(async () => expect(await record(t, 't1')).toMatchObject({ estimate_min: 320 }));
  });

  it('saves a time still being typed when Save is clicked, as leaving the field sets it', async () => {
    const { t } = await open('t1');
    const popup = await screen.findByRole('dialog', { name: 'Draft the summary' });
    await userEvent.click(within(popup).getByRole('button', { name: '2h, edit time estimate' }));
    await userEvent.keyboard('3h 10m');
    await userEvent.click(within(popup).getByRole('button', { name: 'Save' }));
    await waitFor(async () => expect(await record(t, 't1')).toMatchObject({ estimate_min: 190 }));
  });

  it('closes without writing when nothing changed, and on Cancel or Esc', async () => {
    const { t, close } = await open('t1');
    const popup = await screen.findByRole('dialog', { name: 'Draft the summary' });
    const before = await t.db.all('SELECT * FROM outbox');
    await userEvent.click(within(popup).getByRole('button', { name: 'Save' }));
    expect(close).toHaveBeenCalledTimes(1);
    await userEvent.click(within(popup).getByRole('button', { name: 'Cancel' }));
    expect(close).toHaveBeenCalledTimes(2);
    await userEvent.keyboard('{Escape}');
    expect(close).toHaveBeenCalledTimes(3);
    await userEvent.click(within(popup).getByRole('button', { name: 'Close' }));
    expect(close).toHaveBeenCalledTimes(4);
    expect(await t.db.all('SELECT * FROM outbox')).toEqual(before);
  });

  for (const layout of ['desktop', 'phone'] as const) {
    it(`with changes, Esc, Close and the backdrop keep it open and say so (${layout})`, async () => {
      const { t, close } = await open('t1', { layout });
      const popup = await screen.findByRole('dialog', { name: 'Draft the summary' });
      fireEvent.change(within(popup).getByRole('slider', { name: 'Time estimate' }), { target: { value: String(EST_STEPS.indexOf(180)) } });
      await userEvent.keyboard('{Escape}');
      expect(within(popup).getByRole('alert')).toHaveTextContent("Your changes aren't saved. Save them, or Cancel to drop them.");
      expect(within(popup).getByRole('button', { name: 'Save' })).toHaveFocus();
      // The × and the backdrop.
      await userEvent.click(within(popup).getByRole('button', { name: 'Close' }));
      await userEvent.click(document.querySelector(layout === 'phone' ? '.scrim' : '.overlay')!);
      expect(close).not.toHaveBeenCalled();
      expect((await record(t, 't1'))?.estimate_min).toBe(120);
      await userEvent.click(within(popup).getByRole('button', { name: 'Cancel' }));
      expect(close).toHaveBeenCalledTimes(1);
      expect((await record(t, 't1'))?.estimate_min).toBe(120);
    });
  }

  it('with changes, quitting the app or closing the tab asks first, as Esc does', async () => {
    // What the browser, or the Mac app (electron/main.ts), sends before the page goes: cancelled means ask.
    const leaving = () => !window.dispatchEvent(new Event('beforeunload', { cancelable: true }));
    await open('t1');
    const popup = await screen.findByRole('dialog', { name: 'Draft the summary' });
    expect(leaving()).toBe(false);
    await userEvent.type(within(popup).getByLabelText('Description'), ' Then the charts.');
    expect(leaving()).toBe(true);
    await userEvent.click(within(popup).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(leaving()).toBe(false));
  });

  it('wants a name', async () => {
    const { t, close } = await open('t1');
    const popup = await screen.findByRole('dialog', { name: 'Draft the summary' });
    await userEvent.click(within(popup).getByRole('button', { name: 'Rename Draft the summary' }));
    await userEvent.clear(within(popup).getByRole('textbox', { name: 'Name' }));
    await userEvent.click(within(popup).getByRole('button', { name: 'Save' }));
    expect(within(popup).getByRole('alert')).toHaveTextContent('Give it a title.');
    expect(close).not.toHaveBeenCalled();
    expect((await record(t, 't1'))?.title).toBe('Draft the summary');
  });

  it('moves a task between milestones, projects, One offs and the Inbox, each with Undo', async () => {
    const { t } = await open('t1');
    const popup = await screen.findByRole('dialog', { name: 'Draft the summary' });
    await pickFrom(within(popup).getByLabelText('Belongs to'), 'One offs');
    await userEvent.click(within(popup).getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Moved Draft the summary to One offs.')).toBeVisible();
    expect(await record(t, 't1')).toMatchObject({ kind: 'one_off', project_id: null, milestone_id: null, schedule: { type: 'once' }, notes: 'Use the **Q3 numbers** first.' });
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(async () => expect(await record(t, 't1')).toMatchObject({ kind: 'project', project_id: 'p1', milestone_id: 'm1', schedule: null }));
  });

  it('gives an Inbox item a home, and a one off a project', async () => {
    const first = await open('i1');
    let popup = await screen.findByRole('dialog', { name: 'Call the bank' });
    await pickFrom(within(popup).getByLabelText('Belongs to'), 'Report, Final');
    await userEvent.click(within(popup).getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Moved Call the bank to Report, Final.')).toBeVisible();
    expect(await record(first.t, 'i1')).toMatchObject({ kind: 'project', project_id: 'p1', milestone_id: 'm2' });
    cleanup();

    const second = await open('o1');
    popup = await screen.findByRole('dialog', { name: 'Return the drill' });
    expect(within(popup).getByLabelText('Belongs to')).toHaveDisplayValue('One offs');
    await pickFrom(within(popup).getByLabelText('Belongs to'), 'Inbox');
    await userEvent.click(within(popup).getByRole('button', { name: 'Save' }));
    await screen.findByText('Moved Return the drill to Inbox.');
    // An Inbox item can have a day, so it keeps its own.
    expect(await record(second.t, 'o1')).toMatchObject({ kind: 'inbox', schedule: { type: 'once', from: '2026-11-07', to: null }, next_due: '2026-11-07' });
  });

  it('keeps a one off’s date as it moves to a project, but not a repeat, and says so', async () => {
    const dated = await open('o1');
    let popup = await screen.findByRole('dialog', { name: 'Return the drill' });
    await pickFrom(within(popup).getByLabelText('Belongs to'), 'Report, Drafts');
    await userEvent.click(within(popup).getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Moved Return the drill to Report, Drafts.')).toBeVisible();
    expect(await record(dated.t, 'o1')).toMatchObject({ kind: 'project', milestone_id: 'm1', schedule: { type: 'once', from: '2026-11-07', to: null }, next_due: '2026-11-07' });
    cleanup();

    const repeating = await open('o2');
    popup = await screen.findByRole('dialog', { name: 'Water the plants' });
    await pickFrom(within(popup).getByLabelText('Belongs to'), 'Report, Project end');
    await userEvent.click(within(popup).getByRole('button', { name: 'Save' }));
    expect(await screen.findByText("Moved Water the plants to Report, Project end. Repeats stay with One offs, so it won't repeat.")).toBeVisible();
    expect(await record(repeating.t, 'o2')).toMatchObject({ kind: 'project', schedule: null, next_due: null });
    cleanup();

    // The Inbox holds no repeat either.
    await open('o2');
    popup = await screen.findByRole('dialog', { name: 'Water the plants' });
    await pickFrom(within(popup).getByLabelText('Belongs to'), 'Inbox');
    await userEvent.click(within(popup).getByRole('button', { name: 'Save' }));
    expect(await screen.findByText("Moved Water the plants to Inbox. Repeats stay with One offs, so it won't repeat.")).toBeVisible();
  });

  it('keeps the date an Inbox item has as it becomes a one off', async () => {
    const { t } = await open('i2');
    const popup = await screen.findByRole('dialog', { name: 'Renew the passport' });
    await pickFrom(within(popup).getByLabelText('Belongs to'), 'One offs');
    await userEvent.click(within(popup).getByRole('button', { name: 'Save' }));
    await screen.findByText('Moved Renew the passport to One offs.');
    expect(await record(t, 'i2')).toMatchObject({ kind: 'one_off', schedule: { type: 'once', from: '2026-11-16', to: '2026-11-20' }, next_due: '2026-11-16' });
  });

  it.each(['desktop', 'phone'] as const)('asks before deleting, in place of its buttons, and Enter, Esc or a press outside keeps the task (%s)', async (layout) => {
    const { t, close } = await open('t1', { layout });
    const popup = await screen.findByRole('dialog', { name: 'Draft the summary' });
    const ask = () => within(popup).queryByRole('alertdialog', { name: 'Delete Draft the summary?' });
    const outside = layout === 'phone' ? document.querySelector('.scrim')! : document.querySelector('.overlay')!;
    for (const no of [() => userEvent.keyboard('{Enter}'), () => userEvent.keyboard('{Escape}'), () => userEvent.click(outside)]) {
      await userEvent.click(within(popup).getByRole('button', { name: 'Delete task…' }));
      await waitFor(() => expect(within(ask()!).getByRole('button', { name: 'Cancel' })).toHaveFocus());
      expect(within(popup).queryByRole('button', { name: 'Save' })).toBeNull();
      await no();
      expect(ask()).toBeNull();
      await waitFor(() => expect(within(popup).getByRole('button', { name: 'Delete task…' })).toHaveFocus());
    }
    expect(close).not.toHaveBeenCalled();
    expect((await record(t, 't1'))?.deleted_at).toBeFalsy();
  });

  it('deletes the task, with Undo taking focus', async () => {
    const { t, close } = await open('t1');
    const popup = await screen.findByRole('dialog', { name: 'Draft the summary' });
    await userEvent.click(within(popup).getByRole('button', { name: 'Delete task…' }));
    await sayDelete('Draft the summary');
    expect(await screen.findByText('Deleted Draft the summary.')).toBeVisible();
    expect(close).toHaveBeenCalled();
    expect((await record(t, 't1'))?.deleted_at).toBeTruthy();
    const undo = screen.getByRole('button', { name: 'Undo' });
    expect(undo).toHaveFocus();
    await userEvent.click(undo);
    await waitFor(async () => expect((await record(t, 't1'))?.deleted_at).toBeNull());
  });

  it('closes when the task is deleted on another device', async () => {
    const { t, close } = await open('t1');
    await screen.findByRole('dialog', { name: 'Draft the summary' });
    await t.write((w) => w.delete('task', 't1'));
    await waitFor(() => expect(close).toHaveBeenCalled());
  });

  it('shows why a task is suggested, when it opened from Pick tasks', async () => {
    await open('t1', { layout: 'phone', note: 'Suggested: milestone overdue' });
    expect(within(await screen.findByRole('dialog', { name: 'Draft the summary' })).getByText('Suggested: milestone overdue')).toBeVisible();
  });
});

/** The popup's sections top to bottom, as its body lays them out. */
function sections(popup: HTMLElement): string[] {
  return [...popup.querySelector('.taskpopbody')!.children].flatMap((el) => {
    if (el.matches('.blocksec')) return ['Time block'];
    if (el.matches('.taskacts')) return ['Actions'];
    if (el.matches('.estslider')) return ['Time estimate'];
    if (el.textContent === 'Next time, start with') return ['Next time'];
    if (el.querySelector('.ssfield')) return ['Belongs to'];
    if (el.matches('.taskpopdates')) return ['Dates'];
    if (el.querySelector('.tagfieldsec')) return ['Tags'];
    if (el.matches('.notesfield')) return ['Description'];
    if (el.matches('.attachments')) return ['Attachments'];
    return [];
  });
}
const buttonsIn = (section: HTMLElement) => within(section).getAllByRole('button').map((b) => b.textContent);
const FIELDS = ['Time estimate', 'Next time', 'Belongs to', 'Dates', 'Tags', 'Description', 'Attachments'];

describe('the same popup wherever a task opens', () => {
  const filled = (popup: HTMLElement) => [...popup.querySelectorAll('.btn.pri')].map((b) => b.textContent);
  async function everywhere(w: Writer) {
    await report(w);
    await w.create('week_plan', { week_start: '2026-11-02', finished_at: '2026-11-02T14:00:00Z' }, 'week:2026-11-02');
    // Later today, 4pm to 5pm in Chicago.
    await w.create('time_block', { task_id: 't1', start: '2026-11-02T22:00:00Z', end: '2026-11-02T23:00:00Z', tz: 'America/Chicago' }, 'b1');
  }

  it('has the same sections in the same order from Inbox, One offs, a project and a block on Today; only the actions change', async () => {
    await renderScreen('inbox', { seed: everywhere });
    await userEvent.click(await screen.findByRole('button', { name: 'Call the bank' }));
    let popup = await screen.findByRole('dialog', { name: 'Call the bank' });
    expect(sections(popup)).toEqual(['Actions', ...FIELDS]);
    // An Inbox item has Process, gets a time once it has a home, and can have a day already.
    expect(buttonsIn(within(popup).getByRole('region', { name: 'Actions' }))).toEqual(['Process', 'Mark done']);
    expect(within(popup).getByRole('button', { name: 'Add day' })).toBeInTheDocument();
    // Save is the popup's one filled button (docs/design.md, principle 2), whatever the actions are.
    expect(filled(popup)).toEqual(['Save']);
    cleanup();

    await renderScreen('oneoffs', { seed: everywhere });
    await userEvent.click(await screen.findByRole('button', { name: 'Return the drill' }));
    popup = await screen.findByRole('dialog', { name: 'Return the drill' });
    expect(sections(popup)).toEqual(['Actions', ...FIELDS]);
    expect(buttonsIn(within(popup).getByRole('region', { name: 'Actions' }))).toEqual(['Start now', 'Mark done', 'Later', 'Schedule…']);
    expect(within(popup).getByLabelText('Repeats')).toHaveValue('once');
    expect(filled(popup)).toEqual(['Save']);
    cleanup();

    await renderScreen('plan', { seed: everywhere, params: { project: 'p1' } });
    await userEvent.click(await screen.findByRole('button', { name: /^Draft the summary/ }));
    popup = await screen.findByRole('dialog', { name: 'Draft the summary' });
    expect(sections(popup)).toEqual(['Actions', ...FIELDS]);
    expect(buttonsIn(within(popup).getByRole('region', { name: 'Actions' }))).toEqual(['Start now', 'Mark done', 'Schedule…']);
    // A project's task can have a date, but never repeats.
    expect(within(popup).queryByLabelText('Repeats')).toBeNull();
    expect(within(popup).getByRole('button', { name: 'Add day' })).toBeInTheDocument();
    expect(filled(popup)).toEqual(['Save']);
    cleanup();

    await renderScreen('today', { seed: everywhere });
    await userEvent.click(await screen.findByRole('button', { name: /^Draft the summary, 4pm to 5pm/ }));
    popup = await screen.findByRole('dialog', { name: 'Draft the summary' });
    // The block's own section takes the actions' place, with the block's Start now, Mark done and Move….
    expect(sections(popup)).toEqual(['Time block', ...FIELDS]);
    expect(buttonsIn(within(popup).getByRole('region', { name: 'Time block' }))).toEqual(['Start now', 'Mark done', 'Move…', 'Remove from calendar']);
    expect(filled(popup)).toEqual(['Save']);
  });
});

describe("the popup's links", () => {
  // The owner's report: a link added while planning was nowhere to be seen, below the fold under the description.
  for (const layout of ['desktop', 'phone'] as const) {
    it(`a task with a link opens with it under the actions, opening outside the app (${layout})`, async () => {
      await renderScreen('task', {
        layout,
        presentation: 'overlay',
        params: { task: 't1' },
        close: vi.fn(),
        seed: async (w) => {
          await report(w);
          await w.create('attachment', { task_id: 't1', kind: 'link', name: 'Q3 numbers', url: 'https://docs.example.com/q3' });
        },
      });
      const popup = await screen.findByRole('dialog', { name: 'Draft the summary' });
      const link = await within(popup).findByRole('link', { name: 'Q3 numbers' });
      expect(sections(popup)).toEqual(['Actions', 'Attachments', 'Time estimate', 'Next time', 'Belongs to', 'Dates', 'Tags', 'Description']);
      expect(link).toHaveAttribute('href', 'https://docs.example.com/q3');
      expect(link).toHaveAttribute('target', '_blank');
      expect(within(popup).getByRole('button', { name: 'Remove Q3 numbers' })).toBeVisible();
      expect(within(popup).getByRole('button', { name: 'Add link' })).toBeVisible();
    });
  }

  it('a task with none keeps Add link last, and a link added there stays there while the popup is open', async () => {
    await open('t1');
    const popup = await screen.findByRole('dialog', { name: 'Draft the summary' });
    expect(sections(popup)).toEqual(['Actions', ...FIELDS]);
    await userEvent.click(within(popup).getByRole('button', { name: 'Add link' }));
    await userEvent.type(within(popup).getByRole('textbox', { name: 'Address' }), 'https://docs.example.com/q3{Enter}');
    expect(await within(popup).findByRole('link', { name: 'docs.example.com' })).toBeVisible();
    expect(sections(popup)).toEqual(['Actions', ...FIELDS]);
    // Focus goes back to Add link once its fields close, which can follow the link's row.
    await waitFor(() => expect(within(popup).getByRole('button', { name: 'Add link' })).toHaveFocus());
  });
});

describe("the popup's actions", () => {
  const actions = async (title: string) => within(await screen.findByRole('dialog', { name: title })).getByRole('region', { name: 'Actions' });

  it('Mark done finishes the task and turns its actions into Unmark done, with Undo', async () => {
    const { t, close } = await open('t1');
    await userEvent.click(within(await actions('Draft the summary')).getByRole('button', { name: 'Mark done' }));
    expect(await screen.findByText('Draft the summary done')).toBeVisible();
    await waitFor(async () => expect((await record(t, 't1'))?.done_at).toBeTruthy());
    // It saves at once and stays open, as a block's Mark done does, with focus back on its name.
    const popup = screen.getByRole('dialog', { name: 'Draft the summary' });
    await waitFor(async () => expect(buttonsIn(await actions('Draft the summary'))).toEqual(['Unmark done']));
    expect(await actions('Draft the summary')).toHaveTextContent(/Done today, \d/);
    await waitFor(async () => expect(await actions('Draft the summary')).toHaveFocus());
    expect(close).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(async () => expect((await record(t, 't1'))?.done_at).toBeNull());
    await waitFor(() => expect(within(within(popup).getByRole('region', { name: 'Actions' })).getByRole('button', { name: 'Mark done' })).toBeVisible());
  });

  it('Unmark done opens the task again, with the time marking it freed, and has its own Undo', async () => {
    const { t, close } = await open('t1');
    const ahead = async () => (await listRecords(t.db, 'time_block')).filter((b) => b.task_id === 't1' && !b.cancelled).map((b) => b.id).sort();
    const before = await ahead();
    await userEvent.click(within(await actions('Draft the summary')).getByRole('button', { name: 'Mark done' }));
    await userEvent.click(await within(await actions('Draft the summary')).findByRole('button', { name: 'Unmark done' }));
    expect(await screen.findByText('Unmarked Draft the summary')).toBeVisible();
    expect((await record(t, 't1'))?.done_at).toBeNull();
    expect(await ahead()).toEqual(before);
    await waitFor(async () => expect(within(await actions('Draft the summary')).getByRole('button', { name: 'Mark done' })).toBeVisible());
    expect(close).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(async () => expect((await record(t, 't1'))?.done_at).toBeTruthy());
  });

  it("an Inbox item's actions start with Process, which opens Process on it in the popup's place", async () => {
    const { t } = await open('i1');
    const acts = await actions('Call the bank');
    expect(within(acts).getAllByRole('button').map((b) => b.textContent)).toEqual(['Process', 'Mark done']);
    await userEvent.click(within(acts).getByRole('button', { name: 'Process' }));
    expect(t.nav().overlay).toEqual({ area: 'process', params: { item: 'i1' } });
    cleanup();
    // A task with a home has no Process.
    await open('t1');
    expect(within(await actions('Draft the summary')).queryByRole('button', { name: 'Process' })).toBeNull();
  });

  it('Mark done on a repeating one off marks only this time done', async () => {
    const { t } = await open('o2');
    await userEvent.click(within(await actions('Water the plants')).getByRole('button', { name: 'Mark done' }));
    expect(await screen.findByText('Water the plants done')).toBeVisible();
    await waitFor(async () => expect(await listRecords(t.db, 'task_completion')).toHaveLength(1));
    // Still open, it moves on a week from today and can be done again.
    expect(await record(t, 'o2')).toMatchObject({ next_due: '2026-11-09' });
    expect((await record(t, 'o2'))?.done_at).toBeFalsy();
    expect(within(await actions('Water the plants')).getByRole('button', { name: 'Mark done' })).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(async () => expect((await listRecords(t.db, 'task_completion')).filter((c) => !c.deleted_at)).toHaveLength(0));
  });

  it("Drop gives up work that didn't get done, and for a repeat its missed time only, each with Undo; nothing else has it", async () => {
    const missed = async (w: Writer) => {
      await report(w);
      for (const id of ['t1', 'o2']) {
        await w.create('time_block', { task_id: id, start: '2026-11-01T15:00:00Z', end: '2026-11-01T16:00:00Z', tz: 'UTC' }, `b-${id}`);
        await w.create('block_outcome', { result: 'not', answered_at: '2026-11-01T17:00:00Z' }, outcomeId(`b-${id}`));
      }
    };
    const first = await open('t1', { seed: missed });
    await userEvent.click(await within(await actions('Draft the summary')).findByRole('button', { name: 'Drop' }));
    expect(await screen.findByText('Dropped Draft the summary.')).toBeVisible();
    await waitFor(async () => expect((await record(first.t, 't1'))?.cancelled_at).toBeTruthy());
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(async () => expect((await record(first.t, 't1'))?.cancelled_at).toBeNull());
    cleanup();

    const { t } = await open('o2', { seed: missed });
    await userEvent.click(await within(await actions('Water the plants')).findByRole('button', { name: 'Drop' }));
    expect(await screen.findByText('Dropped Water the plants on Sun Nov 1.')).toBeVisible();
    expect((await record(t, 'o2'))?.cancelled_at).toBeFalsy();
    await waitFor(async () => expect(within(await actions('Water the plants')).queryByRole('button', { name: 'Drop' })).toBeNull());
    cleanup();

    await open('o1', { seed: missed });
    expect(within(await actions('Return the drill')).queryByRole('button', { name: 'Drop' })).toBeNull();
    cleanup();

    // A day from last week that's gone by is left over too.
    const last = async (w: Writer) => {
      await report(w);
      await w.set('task', 'o1', { schedule: { type: 'once', from: '2026-10-28' }, next_due: '2026-10-28' });
    };
    const left = await open('o1', { seed: last });
    await userEvent.click(within(await actions('Return the drill')).getByRole('button', { name: 'Drop' }));
    expect(await screen.findByText('Dropped Return the drill.')).toBeVisible();
    await waitFor(async () => expect((await record(left.t, 'o1'))?.cancelled_at).toBeTruthy());
  });

  it('Start now puts it on the clock from now, with Undo', async () => {
    const { t } = await open('t1');
    await userEvent.click(within(await actions('Draft the summary')).getByRole('button', { name: 'Start now' }));
    expect(await screen.findByText('Started Draft the summary.')).toBeVisible();
    const started = async () => (await listRecords(t.db, 'time_block')).filter((b) => b.task_id === 't1' && !b.deleted_at);
    // Its 2h estimate, from 2pm.
    await waitFor(async () => expect(await started()).toMatchObject([{ start: '2026-11-02T20:00:00Z', end: '2026-11-02T22:00:00Z', started_at: '2026-11-02T20:00:00Z' }]));
    // Counting, it needs no other start.
    await waitFor(async () => expect(within(await actions('Draft the summary')).queryByRole('button', { name: 'Start now' })).toBeNull());
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(async () => expect(await started()).toEqual([]));
    expect(await within(await actions('Draft the summary')).findByRole('button', { name: 'Start now' })).toBeVisible();
  });

  it('Start now stops a block already counting and says so, as a block’s Start does, with Undo putting both back', async () => {
    const close = vi.fn();
    const t = await renderScreen('task', {
      seed: async (w) => {
        await report(w);
        // Return the drill has counted since 1:30pm.
        await w.create('time_block', { task_id: 'o1', start: '2026-11-02T19:30:00Z', end: '2026-11-02T20:30:00Z', tz: 'America/Chicago', started_at: '2026-11-02T19:30:00Z' }, 'drill');
      },
      presentation: 'overlay',
      params: { task: 't1' },
      close,
    });
    await userEvent.click(within(await actions('Draft the summary')).getByRole('button', { name: 'Start now' }));
    expect(await screen.findByText('Started Draft the summary. Stopped Return the drill at 2pm.')).toBeVisible();
    await waitFor(async () => expect((await getRecord(t.db, 'time_block', 'drill'))?.ended_at).toBe('2026-11-02T20:00:00Z'));
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(async () => expect((await getRecord(t.db, 'time_block', 'drill'))?.ended_at).toBeNull());
  });

  it("Schedule… offers Unscheduled's times for it this week, placing one with Undo, and Choose a time… opens Week to place it", async () => {
    const { t, close } = await open('t1');
    const schedule = within(await actions('Draft the summary')).getByRole('button', { name: 'Schedule…' });
    expect(schedule).toHaveClass('plain');
    await userEvent.click(schedule);
    const menu = await screen.findByRole('menu', { name: 'Schedule' });
    const items = within(menu).getAllByRole('menuitem').map((i) => i.textContent);
    expect(items.at(-1)).toBe('Choose a time…');
    expect(items.length).toBeGreaterThan(1);
    // Said as Move… says a time: Today or Tomorrow by name, another day by its date.
    expect(items[0]).toMatch(/^(Today|Tomorrow|(Mon|Tue|Wed|Thu|Fri|Sat|Sun) Nov \d+), \d+(:\d\d)?[ap]m$/);
    await userEvent.click(within(menu).getAllByRole('menuitem')[0]!);
    expect(await screen.findByText(/^Placed Draft the summary, /)).toBeVisible();
    const placed = async () => (await listRecords(t.db, 'time_block')).filter((b) => b.task_id === 't1' && !b.deleted_at);
    await waitFor(async () => expect(await placed()).toHaveLength(1));
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(async () => expect(await placed()).toEqual([]));

    await userEvent.click(within(await actions('Draft the summary')).getByRole('button', { name: 'Schedule…' }));
    await userEvent.click(within(await screen.findByRole('menu', { name: 'Schedule' })).getByRole('menuitem', { name: 'Choose a time…' }));
    expect(close).toHaveBeenCalled();
    expect(t.nav().route).toMatchObject({ area: 'week', params: { place: 't1' } });
  });
  it('Schedule… suggests no time before its date', async () => {
    await renderScreen('task', {
      seed: (w) => w.create('task', { kind: 'one_off', title: 'Return the drill', estimate_min: 30, schedule: { type: 'once', from: '2026-11-10' }, next_due: '2026-11-10' }, 'later'),
      presentation: 'overlay',
      params: { task: 'later' },
      close: vi.fn(),
    });
    await userEvent.click(within(await actions('Return the drill')).getByRole('button', { name: 'Schedule…' }));
    // Dated next week, it has no time this week, only Week's Choose a time.
    const menu = await screen.findByRole('menu', { name: 'Schedule' });
    expect(within(menu).getAllByRole('menuitem').map((i) => i.textContent)).toEqual(['Choose a time…']);
  });
});

describe("the popup's day, deadline and time of day", () => {
  it('opens with no day, no time and no deadline, each with its button; Add day shows the day, and Clear day takes it away', async () => {
    const { t, close } = await open('i1');
    const popup = await screen.findByRole('dialog', { name: 'Call the bank' });
    expect(within(popup).queryByLabelText('Day')).toBeNull();
    expect(within(popup).queryByLabelText('Deadline')).toBeNull();
    expect(within(popup).getByRole('button', { name: 'Add deadline' })).toBeInTheDocument();
    // A time goes on a day, so Add time waits for one.
    expect(within(popup).queryByRole('button', { name: 'Add time' })).toBeNull();
    await userEvent.click(within(popup).getByRole('button', { name: 'Add day' }));
    expect(within(popup).getByLabelText('Day')).toHaveFocus();
    expect(within(popup).getByLabelText('Day')).toHaveValue('');
    expect(within(popup).queryByRole('button', { name: 'Add day' })).toBeNull();
    fireEvent.change(within(popup).getByLabelText('Day'), { target: { value: '2026-11-04' } });
    expect(within(popup).getByRole('button', { name: 'Add time' })).toBeInTheDocument();
    await userEvent.click(within(popup).getByRole('button', { name: 'Clear day' }));
    expect(within(popup).queryByLabelText('Day')).toBeNull();
    expect(within(popup).queryByRole('button', { name: 'Add time' })).toBeNull();
    expect(within(popup).getByRole('button', { name: 'Add day' })).toHaveFocus();
    // Saved with neither, nothing is written.
    await userEvent.click(within(popup).getByRole('button', { name: 'Save' }));
    expect(close).toHaveBeenCalled();
    expect((await record(t, 'i1'))?.schedule ?? null).toBeNull();
  });

  it('saves with Add day pressed and no day chosen, changing nothing', async () => {
    const { t, close } = await open('i1');
    const popup = await screen.findByRole('dialog', { name: 'Call the bank' });
    await userEvent.click(within(popup).getByRole('button', { name: 'Add day' }));
    await userEvent.click(within(popup).getByRole('button', { name: 'Save' }));
    expect(close).toHaveBeenCalled();
    expect((await record(t, 'i1'))?.schedule ?? null).toBeNull();
  });

  it('takes it out of this week when Save gives it a day next week, with Undo', async () => {
    const { t } = await open('o1');
    await t.write((w) => setWeekPick(w, '2026-11-02', 'o1', 30));
    const inWeek = async () => !(await getRecord(t.db, 'week_pick', weekPickId('2026-11-02', 'o1')))!.deleted_at;
    const popup = await screen.findByRole('dialog', { name: 'Return the drill' });
    fireEvent.change(within(popup).getByLabelText('Day'), { target: { value: '2026-11-11' } });
    await userEvent.click(within(popup).getByRole('button', { name: 'Save' }));
    await waitFor(async () => expect(await inWeek()).toBe(false));
    await userEvent.click(await screen.findByRole('button', { name: 'Undo' }));
    await waitFor(async () => expect(await inWeek()).toBe(true));
  });

  it("gives a one off a deadline of its own, apart from the day it's planned for, saved with Undo", async () => {
    const { t } = await open('o1');
    const popup = await screen.findByRole('dialog', { name: 'Return the drill' });
    expect(within(popup).getByLabelText('Day')).toHaveValue('2026-11-07');
    await userEvent.click(within(popup).getByRole('button', { name: 'Add deadline' }));
    expect(within(popup).getByLabelText('Deadline')).toHaveFocus();
    fireEvent.change(within(popup).getByLabelText('Deadline'), { target: { value: '2026-11-13' } });
    expect(within(popup).queryByText(/after its deadline/)).toBeNull();
    // A time range goes on the day, and the deadline stays.
    await userEvent.click(within(popup).getByRole('button', { name: 'Add time' }));
    expect(within(popup).getByRole('button', { name: 'Time range' })).toHaveAttribute('aria-pressed', 'true');
    expect(within(popup).getByLabelText('Start time')).toHaveFocus();
    fireEvent.change(within(popup).getByLabelText('Start time'), { target: { value: '15:00' } });
    fireEvent.change(within(popup).getByLabelText('End time'), { target: { value: '17:00' } });
    expect(within(popup).getByLabelText('Deadline')).toHaveValue('2026-11-13');
    await userEvent.click(within(popup).getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Saved Return the drill.')).toBeVisible();
    // The task's own day is its deadline, as an app from before the two were apart reads it.
    expect(await record(t, 'o1')).toMatchObject({
      schedule: { type: 'once', from: '2026-11-13' },
      next_due: '2026-11-13',
      deadline: true,
      planned_for: { from: '2026-11-07', between_from: 900, between_to: 1020 },
    });
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(async () => expect(await record(t, 'o1')).toMatchObject({ schedule: { type: 'once', from: '2026-11-07' }, planned_for: null }));
    expect((await record(t, 'o1'))?.deadline ?? null).toBeNull();
  });

  const due = (fields: Fields<'task'> = {}) => async (w: Writer) => {
    await report(w);
    await w.set('task', 'o1', { schedule: { type: 'once', from: '2026-11-20', to: null }, next_due: '2026-11-20', deadline: true, ...fields });
  };

  it('opens a task with only a deadline with no day; a day after the deadline is warned of, and saved', async () => {
    const { t } = await open('o1', { seed: due() });
    const popup = await screen.findByRole('dialog', { name: 'Return the drill' });
    expect(within(popup).getByLabelText('Deadline')).toHaveValue('2026-11-20');
    expect(within(popup).queryByLabelText('Day')).toBeNull();
    await userEvent.click(within(popup).getByRole('button', { name: 'Add day' }));
    fireEvent.change(within(popup).getByLabelText('Day'), { target: { value: '2026-11-21' } });
    expect(within(popup).getByLabelText('Deadline')).toHaveAccessibleDescription('Planned after its deadline (Nov 20)');
    await userEvent.click(within(popup).getByRole('button', { name: 'Save' }));
    await screen.findByText('Saved Return the drill.');
    expect(await record(t, 'o1')).toMatchObject({ schedule: { type: 'once', from: '2026-11-20' }, deadline: true, planned_for: { from: '2026-11-21' } });
  });

  it('keeps its day and its deadline when it moves to the Inbox, and the field stays while the deadline is typed again', async () => {
    const { t } = await open('o1', { seed: due({ planned_for: { from: '2026-11-07' } }) });
    const popup = await screen.findByRole('dialog', { name: 'Return the drill' });
    fireEvent.change(within(popup).getByLabelText('Deadline'), { target: { value: '' } });
    expect(within(popup).getByLabelText('Deadline')).toBeInTheDocument();
    fireEvent.change(within(popup).getByLabelText('Deadline'), { target: { value: '2026-11-20' } });
    await pickFrom(within(popup).getByLabelText('Belongs to'), 'Inbox');
    await userEvent.click(within(popup).getByRole('button', { name: 'Save' }));
    await screen.findByText('Moved Return the drill to Inbox.');
    expect(await record(t, 'o1')).toMatchObject({ kind: 'inbox', next_due: '2026-11-20', deadline: true, planned_for: { from: '2026-11-07' } });
  });

  it('refuses a deadline that is no real day', async () => {
    const { t } = await open('o1', { seed: due({ planned_for: { from: '2026-11-07' } }) });
    const popup = await screen.findByRole('dialog', { name: 'Return the drill' });
    const field = within(popup).getByLabelText('Deadline');
    field.setAttribute('type', 'text');
    fireEvent.change(field, { target: { value: '20266-11-20' } });
    await userEvent.click(within(popup).getByRole('button', { name: 'Save' }));
    expect(within(popup).getByText('Pick a date.')).toBeVisible();
    expect(await record(t, 'o1')).toMatchObject({ next_due: '2026-11-20', planned_for: { from: '2026-11-07' } });
  });

  it('Clear day leaves the deadline, and Clear deadline leaves the day', async () => {
    const seed = due({ planned_for: { from: '2026-11-07' } });
    const { t } = await open('o1', { seed });
    const popup = await screen.findByRole('dialog', { name: 'Return the drill' });
    await userEvent.click(within(popup).getByRole('button', { name: 'Clear day' }));
    expect(within(popup).getByLabelText('Deadline')).toHaveValue('2026-11-20');
    await userEvent.click(within(popup).getByRole('button', { name: 'Save' }));
    await screen.findByText('Saved Return the drill.');
    expect(await record(t, 'o1')).toMatchObject({ next_due: '2026-11-20', deadline: true, planned_for: null });
    cleanup();

    const again = await open('o1', { seed });
    const popup2 = await screen.findByRole('dialog', { name: 'Return the drill' });
    await userEvent.click(within(popup2).getByRole('button', { name: 'Clear deadline' }));
    expect(within(popup2).getByRole('button', { name: 'Add deadline' })).toHaveFocus();
    await userEvent.click(within(popup2).getByRole('button', { name: 'Save' }));
    await screen.findByText('Saved Return the drill.');
    expect(await record(again.t, 'o1')).toMatchObject({ schedule: { type: 'once', from: '2026-11-07' }, next_due: '2026-11-07', deadline: null, planned_for: null });
  });

  it('opens on the time range a task has, and Clear time takes it away', async () => {
    const seed = async (w: Writer) => {
      await report(w);
      await w.set('task', 'o1', { between_from: 900, between_to: 1020 });
    };
    const { t } = await open('o1', { seed });
    const popup = await screen.findByRole('dialog', { name: 'Return the drill' });
    expect(within(popup).getByLabelText('Start time')).toHaveValue('15:00');
    expect(within(popup).queryByRole('button', { name: 'Add time' })).toBeNull();
    await userEvent.click(within(popup).getByRole('button', { name: 'Clear time' }));
    expect(within(popup).queryByLabelText('Start time')).toBeNull();
    expect(within(popup).getByRole('button', { name: 'Add time' })).toHaveFocus();
    await userEvent.click(within(popup).getByRole('button', { name: 'Save' }));
    await screen.findByText('Saved Return the drill.');
    expect(await record(t, 'o1')).toMatchObject({ between_from: null, between_to: null, schedule: { type: 'once', from: '2026-11-07' } });
  });

  it("gives a one off's day a set time instead of a range", async () => {
    const { t } = await open('o1');
    const popup = await screen.findByRole('dialog', { name: 'Return the drill' });
    await userEvent.click(within(popup).getByRole('button', { name: 'Add time' }));
    await userEvent.click(within(popup).getByRole('button', { name: 'Set time' }));
    expect(within(popup).queryByLabelText('Start time')).toBeNull();
    fireEvent.change(within(popup).getByLabelText('Starts at'), { target: { value: '09:30' } });
    await userEvent.click(within(popup).getByRole('button', { name: 'Save' }));
    await screen.findByText(/^Saved Return the drill\./);
    expect(await record(t, 'o1')).toMatchObject({ time: 570 });
  });

  it("ends a one off's set time at its start and Time estimate, each moving the other, and saves both", async () => {
    const { t } = await open('o1');
    const popup = await screen.findByRole('dialog', { name: 'Return the drill' });
    await userEvent.click(within(popup).getByRole('button', { name: 'Add time' }));
    await userEvent.click(within(popup).getByRole('button', { name: 'Set time' }));
    // Time and its choice share one name, as in Capture and One offs' add form.
    expect(within(popup).getByRole('group', { name: 'Time' })).toBeInTheDocument();
    const ends = () => within(popup).getByLabelText<HTMLInputElement>('Ends at');
    // A set time is one time until Add end time, which waits for a start.
    expect(within(popup).queryByRole('button', { name: 'Add end time' })).toBeNull();
    fireEvent.change(within(popup).getByLabelText('Starts at'), { target: { value: '09:30' } });
    expect(within(popup).queryByLabelText('Ends at')).toBeNull();
    await userEvent.click(within(popup).getByRole('button', { name: 'Add end time' }));
    expect(ends()).toHaveFocus();
    // With no estimate there's no end, until one is typed, which gives it one. Left empty, it goes again.
    expect(ends().value).toBe('');
    expect(ends()).not.toHaveAccessibleDescription();
    fireEvent.focusOut(ends());
    expect(within(popup).queryByLabelText('Ends at')).toBeNull();
    await userEvent.click(within(popup).getByRole('button', { name: 'Add end time' }));
    fireEvent.change(ends(), { target: { value: '10:15' } });
    // The length shows beside Ends at as it's typed, since Time estimate, at the popup's top, may be off screen.
    expect(ends()).toHaveAccessibleDescription('45m');
    fireEvent.focusOut(ends());
    const slider = within(popup).getByRole('slider', { name: 'Time estimate' });
    expect(slider).toHaveAttribute('aria-valuetext', '45m');
    fireEvent.change(slider, { target: { value: String(EST_STEPS.indexOf(60)) } });
    expect(ends().value).toBe('10:30');
    expect(ends()).toHaveAccessibleDescription('1h');
    // An end not after the start goes back once left.
    fireEvent.change(ends(), { target: { value: '09:00' } });
    fireEvent.focusOut(ends());
    expect(ends().value).toBe('10:30');
    await userEvent.click(within(popup).getByRole('button', { name: 'Save' }));
    await screen.findByText(/^Saved Return the drill\./);
    expect(await record(t, 'o1')).toMatchObject({ time: 570, estimate_min: 60 });
  });

  it('refuses an end time before the start', async () => {
    const { t } = await open('o1');
    const popup = await screen.findByRole('dialog', { name: 'Return the drill' });
    await userEvent.click(within(popup).getByRole('button', { name: 'Add time' }));
    fireEvent.change(within(popup).getByLabelText('Start time'), { target: { value: '17:00' } });
    fireEvent.change(within(popup).getByLabelText('End time'), { target: { value: '15:00' } });
    await userEvent.click(within(popup).getByRole('button', { name: 'Save' }));
    expect(within(popup).getByRole('alert')).toHaveTextContent('The end time must be after the start time.');
    expect((await record(t, 'o1'))?.between_from).toBeUndefined();
  });

  it('keeps a time range and the deadline to one day: neither with an end date, and a repeat takes only a set time', async () => {
    await open('o1');
    const popup = await screen.findByRole('dialog', { name: 'Return the drill' });
    await userEvent.click(within(popup).getByRole('button', { name: 'Add end date' }));
    // Focus goes on to the field the button brought, rather than being lost with the button.
    expect(within(popup).getByLabelText('End date')).toHaveFocus();
    fireEvent.change(within(popup).getByLabelText('End date'), { target: { value: '2026-11-09' } });
    expect(within(popup).queryByRole('switch', { name: 'Deadline' })).toBeNull();
    expect(within(popup).queryByRole('button', { name: 'Add time' })).toBeNull();
    cleanup();
    await open('o2');
    const repeat = await screen.findByRole('dialog', { name: 'Water the plants' });
    expect(within(repeat).queryByRole('button', { name: 'Add day' })).toBeNull();
    await userEvent.click(within(repeat).getByRole('button', { name: 'Add time' }));
    expect(within(repeat).queryByRole('button', { name: 'Time range' })).toBeNull();
    expect(within(repeat).getByLabelText('Starts at')).toHaveFocus();
  });

  it('gives an Inbox item a day and a time range, keeping it in the Inbox', async () => {
    const { t } = await open('i1');
    const popup = await screen.findByRole('dialog', { name: 'Call the bank' });
    await userEvent.click(within(popup).getByRole('button', { name: 'Add day' }));
    fireEvent.change(within(popup).getByLabelText('Day'), { target: { value: '2026-11-04' } });
    await userEvent.click(within(popup).getByRole('button', { name: 'Add time' }));
    // Only a one off has a set time.
    expect(within(popup).queryByRole('button', { name: 'Set time' })).toBeNull();
    fireEvent.change(within(popup).getByLabelText('End time'), { target: { value: '16:00' } });
    await userEvent.click(within(popup).getByRole('button', { name: 'Save' }));
    await screen.findByText('Saved Call the bank.');
    expect(await record(t, 'i1')).toMatchObject({ kind: 'inbox', schedule: { type: 'once', from: '2026-11-04' }, next_due: '2026-11-04', between_to: 960 });
    expect((await record(t, 'i1'))?.between_from ?? null).toBeNull();
  });
});

describe("the popup's dates", () => {
  it("sets a one off's date range, with the rules One offs uses, saved with Undo", async () => {
    const { t } = await open('o1');
    const popup = await screen.findByRole('dialog', { name: 'Return the drill' });
    fireEvent.change(within(popup).getByLabelText('Day'), { target: { value: '2026-11-10' } });
    await userEvent.click(within(popup).getByRole('button', { name: 'Add end date' }));
    fireEvent.change(within(popup).getByLabelText('End date'), { target: { value: '2026-11-08' } });
    await userEvent.click(within(popup).getByRole('button', { name: 'Save' }));
    // An end before the start is refused, as on One offs, and nothing is saved.
    expect(within(popup).getByRole('alert')).toHaveTextContent(/./);
    expect((await record(t, 'o1'))?.schedule).toEqual({ type: 'once', from: '2026-11-07' });
    fireEvent.change(within(popup).getByLabelText('End date'), { target: { value: '2026-11-12' } });
    await userEvent.click(within(popup).getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Saved Return the drill.')).toBeVisible();
    expect(await record(t, 'o1')).toMatchObject({ schedule: { type: 'once', from: '2026-11-10', to: '2026-11-12' }, next_due: '2026-11-10' });
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(async () => expect(await record(t, 'o1')).toMatchObject({ schedule: { type: 'once', from: '2026-11-07' }, next_due: '2026-11-07' }));
  });

  it('makes a one off repeat, counting from today, and opens on the rule it has, with a weekly one’s days', async () => {
    const { t } = await open('o1');
    const popup = await screen.findByRole('dialog', { name: 'Return the drill' });
    await userEvent.selectOptions(within(popup).getByLabelText('Repeats'), 'recurring');
    await userEvent.click(within(within(popup).getByRole('group', { name: 'On' })).getByRole('checkbox', { name: 'Thursday' }));
    await userEvent.click(within(popup).getByRole('button', { name: 'Save' }));
    await screen.findByText('Saved Return the drill.');
    expect(await record(t, 'o1')).toMatchObject({ schedule: { type: 'recurring', every: 1, unit: 'week', anchor: '2026-11-02', days: [0, 3] }, next_due: '2026-11-02' });
    cleanup();

    const close = vi.fn();
    await renderScreen('task', {
      seed: async (w) => {
        await w.create('task', { kind: 'one_off', title: 'Put the bins out', schedule: { type: 'recurring', every: 1, unit: 'week', anchor: '2026-10-05', days: [3, 0] }, next_due: '2026-11-05' }, 'bins');
      },
      presentation: 'overlay',
      params: { task: 'bins' },
      close,
    });
    const bins = await screen.findByRole('dialog', { name: 'Put the bins out' });
    expect(within(bins).getByLabelText('Repeats')).toHaveValue('recurring');
    expect(within(bins).getByLabelText('How often')).toHaveValue('week');
    const on = within(bins).getByRole('group', { name: 'On' });
    expect(within(on).getAllByRole('checkbox', { checked: true }).map((c) => c.getAttribute('aria-label'))).toEqual(['Monday', 'Thursday']);
    // Saved unchanged, nothing is written and its next date stays.
    await userEvent.click(within(bins).getByRole('button', { name: 'Save' }));
    expect(close).toHaveBeenCalled();
  });

  it('leaves a repeat the form can’t show, such as every 2 weeks, alone when something else is saved', async () => {
    const fortnightly = { type: 'recurring', every: 2, unit: 'week', anchor: '2026-10-05' } as const;
    const t = await renderScreen('task', {
      seed: (w) => w.create('task', { kind: 'one_off', title: 'Clean the gutters', schedule: fortnightly, next_due: '2026-11-02' }, 'g'),
      presentation: 'overlay',
      params: { task: 'g' },
      close: vi.fn(),
    });
    const popup = await screen.findByRole('dialog', { name: 'Clean the gutters' });
    await userEvent.click(within(popup).getByRole('button', { name: 'Rename Clean the gutters' }));
    await userEvent.type(within(popup).getByRole('textbox', { name: 'Name' }), ' and drains');
    await userEvent.click(within(popup).getByRole('button', { name: 'Save' }));
    await screen.findByText('Saved Clean the gutters and drains.');
    expect(await record(t, 'g')).toMatchObject({ schedule: fortnightly, next_due: '2026-11-02' });
  });

  it("gives a project's task a date, saved with the rest", async () => {
    const { t } = await open('t1');
    const popup = await screen.findByRole('dialog', { name: 'Draft the summary' });
    await userEvent.click(within(popup).getByRole('button', { name: 'Add day' }));
    fireEvent.change(within(popup).getByLabelText('Day'), { target: { value: '2026-11-18' } });
    await userEvent.click(within(popup).getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Saved Draft the summary.')).toBeVisible();
    expect(await record(t, 't1')).toMatchObject({ schedule: { type: 'once', from: '2026-11-18', to: null }, next_due: '2026-11-18', milestone_id: 'm1' });
  });

  it("gives an Inbox item a day, which it keeps as Belongs to gives it a home", async () => {
    const { t } = await open('i1');
    const popup = await screen.findByRole('dialog', { name: 'Call the bank' });
    await userEvent.click(within(popup).getByRole('button', { name: 'Add day' }));
    fireEvent.change(within(popup).getByLabelText('Day'), { target: { value: '2026-11-05' } });
    await pickFrom(within(popup).getByLabelText('Belongs to'), 'One offs');
    expect(within(popup).getByLabelText('Day')).toHaveValue('2026-11-05');
    await userEvent.click(within(popup).getByRole('button', { name: 'Save' }));
    await screen.findByText('Moved Call the bank to One offs.');
    expect(await record(t, 'i1')).toMatchObject({ kind: 'one_off', schedule: { type: 'once', from: '2026-11-05', to: null }, next_due: '2026-11-05' });
  });
});

describe('the task popup after a failed save', () => {
  /** The next save fails, as when the disk is full. */
  const failNextSave = (t: Harness) => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.spyOn(t.db, 'transaction').mockRejectedValueOnce(new Error('disk full'));
  };

  it('stays open as it was when Save fails', async () => {
    const { t, close } = await open('t1');
    const popup = await screen.findByRole('dialog', { name: 'Draft the summary' });
    await pickFrom(within(popup).getByLabelText('Belongs to'), 'Report, Project end');
    failNextSave(t);
    await userEvent.click(within(popup).getByRole('button', { name: 'Save' }));
    expect(await screen.findByText("Couldn't save that. Try again.")).toBeVisible();
    expect(close).not.toHaveBeenCalled();
    expect(within(popup).getByLabelText('Belongs to')).toHaveDisplayValue('Report, Project end');
    expect((await record(t, 't1'))?.milestone_id).toBe('m1');
  });

  it('stays open when Delete fails, with no Undo offered', async () => {
    const { t, close } = await open('t1');
    const popup = await screen.findByRole('dialog', { name: 'Draft the summary' });
    await userEvent.click(within(popup).getByRole('button', { name: 'Delete task…' }));
    failNextSave(t);
    await sayDelete('Draft the summary');
    expect(await screen.findByText("Couldn't save that. Try again.")).toBeVisible();
    expect(close).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull();
    expect((await record(t, 't1'))?.deleted_at).toBeFalsy();
  });

  it('links an Inbox item Process made a goal to it, closing to show it', async () => {
    const close = vi.fn();
    const t = await renderScreen('task', {
      presentation: 'overlay',
      params: { task: 'i1' },
      close,
      seed: async (w) => {
        await w.create('objective', { title: 'Make pottery', state: 'active' }, 'g1');
        await w.create('task', { kind: 'inbox', title: 'Look into pottery classes', done_at: '2026-11-01T15:00:00Z', became: { type: 'objective', id: 'g1' } }, 'i1');
      },
    });
    const popup = await screen.findByRole('dialog', { name: 'Look into pottery classes' });
    await userEvent.click(within(popup).getByRole('button', { name: 'Became the goal Make pottery' }));
    expect(close).toHaveBeenCalled();
    expect(t.nav().route).toMatchObject({ area: 'plan', params: { show: 'g1' } });
  });

  it("says nothing of what an open item became: unticked, it's back in the Inbox", async () => {
    await renderScreen('task', {
      presentation: 'overlay',
      params: { task: 'i1' },
      seed: async (w) => {
        await w.create('objective', { title: 'Make pottery', state: 'active' }, 'g1');
        await w.create('task', { kind: 'inbox', title: 'Look into pottery classes', done_at: null, became: { type: 'objective', id: 'g1' } }, 'i1');
      },
    });
    const popup = await screen.findByRole('dialog', { name: 'Look into pottery classes' });
    expect(within(popup).queryByRole('button', { name: /^Became/ })).toBeNull();
  });
});

describe('a web address in the task', () => {
  const SLEEP = 'https://www.sleepfoundation.org/sleep-hygiene';
  const openWith = (fields: Fields<'task'>, layout: Layout = 'desktop') =>
    renderScreen('task', {
      layout,
      seed: async (w) => {
        await report(w);
        await w.set('task', 't1', fields);
      },
      presentation: 'overlay',
      params: { task: 't1' },
      close: vi.fn(),
    });
  const attachmentsIn = (popup: HTMLElement) => within(popup).getByRole('region', { name: 'Attachments' });

  for (const layout of ['desktop', 'phone'] as const) {
    it(`offers it first in Attachments; Add this link saves the link at once and puts the site's name in the name for Save (${layout})`, async () => {
      const t = await openWith({ title: `Read ${SLEEP} before bed` }, layout);
      const popup = await screen.findByRole('dialog', { name: `Read ${SLEEP} before bed` });
      const add = await within(popup).findByRole('button', { name: 'Add this link: sleepfoundation.org' });
      const section = attachmentsIn(popup);
      expect(section.querySelector('.attachname + .linkoffer')).toHaveTextContent('sleepfoundation.org? Add this link');
      expect(buttonsIn(section)).toEqual(['Add this link', '', 'Add link']);

      await userEvent.click(add);
      // The new link takes the line's place, with focus.
      const link = await within(section).findByRole('link', { name: 'sleepfoundation.org' });
      await waitFor(() => expect(link).toHaveFocus());
      expect(link).toHaveAttribute('href', SLEEP);
      expect(within(section).queryByRole('button', { name: /^Add this link/ })).toBeNull();
      expect(within(popup).getByRole('button', { name: 'Rename Read sleepfoundation.org before bed' })).toBeVisible();
      const [saved] = await listRecords(t.db, 'attachment');
      expect(saved).toMatchObject({ task_id: 't1', kind: 'link', name: 'sleepfoundation.org', url: SLEEP });
      expect((await record(t, 't1'))?.link_offers_answered).toEqual([expect.stringMatching(/^[0-9a-f]{12}$/)]);
      // The name waits for Save, like any change to it.
      expect((await record(t, 't1'))?.title).toBe(`Read ${SLEEP} before bed`);
      await userEvent.click(within(popup).getByRole('button', { name: 'Save' }));
      await waitFor(async () => expect((await record(t, 't1'))?.title).toBe('Read sleepfoundation.org before bed'));
    });
  }

  it('Cancel after taking keeps the link and the old name', async () => {
    const t = await openWith({ title: `Read ${SLEEP} before bed` });
    const popup = await screen.findByRole('dialog', { name: `Read ${SLEEP} before bed` });
    await userEvent.click(await within(popup).findByRole('button', { name: 'Add this link: sleepfoundation.org' }));
    await within(popup).findByRole('link', { name: 'sleepfoundation.org' });
    await userEvent.click(within(popup).getByRole('button', { name: 'Cancel' }));
    expect((await record(t, 't1'))?.title).toBe(`Read ${SLEEP} before bed`);
    expect(await listRecords(t.db, 'attachment')).toHaveLength(1);
  });

  it('offers one address at a time, a description’s Markdown link named by its words, and an answered one never again', async () => {
    const notes = 'See [Sleep facts](https://cdc.example/sleep) and https://nih.example/rest too.';
    const t = await openWith({ title: `Read ${SLEEP}`, notes });
    let popup = await screen.findByRole('dialog', { name: `Read ${SLEEP}` });
    await within(popup).findByRole('button', { name: 'Add this link: sleepfoundation.org' });
    expect(within(popup).queryByRole('button', { name: 'Add this link: cdc.example' })).toBeNull();
    await userEvent.click(within(popup).getByRole('button', { name: "Don't offer sleepfoundation.org again" }));
    // Focus goes on to Add link, and the next address shows.
    expect(within(popup).getByRole('button', { name: 'Add link' })).toHaveFocus();
    await userEvent.click(await within(popup).findByRole('button', { name: 'Add this link: cdc.example' }));
    expect(await within(attachmentsIn(popup)).findByRole('link', { name: 'Sleep facts' })).toHaveAttribute('href', 'https://cdc.example/sleep');
    await waitFor(async () => expect((await record(t, 't1'))?.link_offers_answered).toHaveLength(2));
    await within(popup).findByRole('button', { name: 'Add this link: nih.example' });
    // The name is as it was: the address dismissed stays in it.
    expect(within(popup).getByRole('button', { name: `Rename Read ${SLEEP}` })).toBeVisible();
    const answered = (await record(t, 't1'))?.link_offers_answered;
    cleanup();

    // Opened again with what was answered, as on another device, the first offered is the one not answered yet.
    await openWith({ title: `Read ${SLEEP}`, notes, link_offers_answered: answered ?? null });
    popup = await screen.findByRole('dialog', { name: `Read ${SLEEP}` });
    await within(popup).findByRole('button', { name: 'Add this link: nih.example' });
    expect(within(popup).getAllByRole('button', { name: /^Add this link/ })).toHaveLength(1);
  });
});

describe("the popup's tags", () => {
  /** Draft the summary has two tags, and other tasks have the ones the list offers. */
  async function tagged(w: Writer) {
    await report(w);
    await w.set('task', 't1', { tags: ['errands', 'calls'] });
    await w.set('task', 'i1', { tags: ['home'] });
    await w.set('task', 'o1', { tags: ['home', 'hobbies'] });
  }
  const pills = (popup: HTMLElement) => [...popup.querySelectorAll('.tagfieldsec .tagpill')].map((p) => p.textContent);
  const tagsOn = async (t: Harness, id: string) => (await record(t, id))?.tags ?? null;

  it("on desktop, adds a tag from the list and removes one, saved with the rest under Save's one Undo", async () => {
    const { t, close } = await open('t1', { seed: tagged });
    const popup = await screen.findByRole('dialog', { name: 'Draft the summary' });
    expect(pills(popup)).toEqual(['#errands', '#calls']);
    await userEvent.click(within(popup).getByRole('combobox', { name: 'Tags' }));
    await userEvent.keyboard('ho');
    const list = within(popup).getByRole('listbox', { name: 'Tags' });
    await waitFor(() => expect(within(list).getAllByRole('option').map((o) => o.getAttribute('aria-label'))).toEqual(['#home, 2 items', '#hobbies, 1 item', 'New tag #ho']));
    // Enter adds the lit tag rather than saving.
    await userEvent.keyboard('{Enter}');
    expect(close).not.toHaveBeenCalled();
    await userEvent.click(within(popup).getByRole('button', { name: 'Remove tag calls' }));
    expect(pills(popup)).toEqual(['#errands', '#home']);
    // A change to the tags is a change: Esc keeps the popup open and says so.
    await userEvent.keyboard('{Escape}');
    expect(within(popup).getByRole('alert')).toHaveTextContent("Your changes aren't saved. Save them, or Cancel to drop them.");
    expect(await tagsOn(t, 't1')).toEqual(['errands', 'calls']);
    await userEvent.click(within(popup).getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Saved Draft the summary.')).toBeVisible();
    expect(close).toHaveBeenCalled();
    expect(await tagsOn(t, 't1')).toEqual(['errands', 'home']);
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(async () => expect(await tagsOn(t, 't1')).toEqual(['errands', 'calls']));
  });

  it('on phone, Add tag opens the Tags sheet, and what is ticked there saves with Undo', async () => {
    const { t } = await open('i1', { layout: 'phone', seed: tagged });
    const popup = await screen.findByRole('dialog', { name: 'Call the bank' });
    await userEvent.click(within(popup).getByRole('button', { name: 'Add tag' }));
    const sheet = screen.getByRole('dialog', { name: 'Tags' });
    const options = () => within(sheet).getAllByRole('option').map((o) => [o.getAttribute('aria-label'), o.getAttribute('aria-selected')]);
    await waitFor(() =>
      expect(options()).toEqual([
        ['#home, 2 items', 'true'],
        ['#calls, 1 item', 'false'],
        ['#errands, 1 item', 'false'],
        ['#hobbies, 1 item', 'false'],
      ]),
    );
    await userEvent.click(within(sheet).getByRole('option', { name: '#errands, 1 item' }));
    await userEvent.click(within(sheet).getByRole('button', { name: 'Close' }));
    expect(pills(popup)).toEqual(['#home', '#errands']);
    await userEvent.click(within(popup).getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Saved Call the bank.')).toBeVisible();
    expect(await tagsOn(t, 'i1')).toEqual(['home', 'errands']);
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(async () => expect(await tagsOn(t, 'i1')).toEqual(['home']));
  });

  it('writes only the tags changed here, so one added elsewhere while it was open stays', async () => {
    const { t } = await open('t1', { seed: tagged });
    const popup = await screen.findByRole('dialog', { name: 'Draft the summary' });
    await userEvent.click(within(popup).getByRole('button', { name: 'Remove tag errands' }));
    await userEvent.type(within(popup).getByRole('combobox', { name: 'Tags' }), 'work,');
    await t.write((w) => w.set('task', 't1', { tags: ['errands', 'calls', 'town'] }));
    await userEvent.click(within(popup).getByRole('button', { name: 'Save' }));
    await screen.findByText('Saved Draft the summary.');
    expect(await tagsOn(t, 't1')).toEqual(['calls', 'town', 'work']);
  });

  it('moves a task to a backlog with its tags changed, under the one Undo', async () => {
    const { t } = await open('t1', {
      seed: async (w) => {
        await tagged(w);
        await w.create('objective', { title: 'Run a marathon', state: 'active' }, 'g1');
      },
    });
    const popup = await screen.findByRole('dialog', { name: 'Draft the summary' });
    await userEvent.click(within(popup).getByRole('button', { name: 'Remove tag calls' }));
    await pickFrom(within(popup).getByLabelText('Belongs to'), 'Run a marathon, No project');
    await userEvent.click(within(popup).getByRole('button', { name: 'Save' }));
    await screen.findByText('Moved Draft the summary to Run a marathon, No project.');
    expect(await tagsOn(t, 't1')).toEqual(['errands']);
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(async () => expect(await tagsOn(t, 't1')).toEqual(['errands', 'calls']));
  });

  it('reads the tag list only once Tags is reached, never as the popup opens or redraws', async () => {
    const { t } = await open('t1', { seed: tagged });
    const all = vi.spyOn(t.db, 'all');
    const popup = await screen.findByRole('dialog', { name: 'Draft the summary' });
    await t.write((w) => w.set('task', 'i1', { title: 'Call the bank today' }));
    const reads = () => all.mock.calls.filter(([query]) => query === SQL.tagList).length;
    expect(reads()).toBe(0);
    await userEvent.click(within(popup).getByRole('combobox', { name: 'Tags' }));
    await userEvent.keyboard('h');
    await userEvent.keyboard('o');
    await waitFor(() => expect(within(popup).getAllByRole('option')).toHaveLength(3));
    expect(reads()).toBe(1);
  });

  it("has no Tags field for tags it can't read, such as an encrypted space's, and keeps them through a save", async () => {
    const { t } = await open('t1', {
      seed: async (w) => {
        await report(w);
        await w.set('task', 't1', { tags: 'e1.c2VjcmV0' as unknown as string[] });
      },
    });
    const popup = await screen.findByRole('dialog', { name: 'Draft the summary' });
    expect(popup.querySelector('.tagfieldsec')).toBeNull();
    fireEvent.change(within(popup).getByRole('slider', { name: 'Time estimate' }), { target: { value: String(EST_STEPS.indexOf(180)) } });
    await userEvent.click(within(popup).getByRole('button', { name: 'Save' }));
    await screen.findByText('Saved Draft the summary.');
    expect(await tagsOn(t, 't1')).toBe('e1.c2VjcmV0');
  });
});
