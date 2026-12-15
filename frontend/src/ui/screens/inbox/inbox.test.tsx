import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { getRecord } from '../../../core/records';
import type { Writer } from '../../../core/records';
import { renderApp, renderScreen } from '../../app/testing';
import type { Harness } from '../../app/testing';

afterEach(cleanup);

async function seed(w: Writer) {
  await w.create('task', { kind: 'inbox', title: 'Call the bank' }, 'i1');
  await w.create('task', { kind: 'inbox', title: 'Fix the gate', estimate_min: 120 }, 'i2');
  await w.create('task', { kind: 'one_off', title: 'Return the books', schedule: { type: 'once' } }, 'o1');
}

const rows = () => Array.from(document.querySelectorAll('.inboxrow')).map((r) => r.textContent);

describe.each(['desktop', 'phone'] as const)('an Inbox item with a time block, on %s', (layout) => {
  it('shows its time on its row, with the calendar icon, in place of an estimate', async () => {
    await renderScreen('inbox', {
      layout,
      seed: async (w) => {
        await seed(w);
        await w.create('task', { kind: 'inbox', title: 'Book dentist', estimate_min: 60 }, 'i3');
        await w.create('time_block', { task_id: 'i3', start: '2026-11-02T23:45:00Z', end: '2026-11-03T00:45:00Z', tz: 'America/Chicago' }, 'b3');
        await w.create('time_block', { task_id: 'i2', start: '2026-11-03T15:00:00Z', end: '2026-11-03T16:00:00Z', tz: 'America/Chicago', cancelled: true }, 'b2');
      },
    });
    const when = await screen.findByText('Today, 5:45pm to 6:45pm');
    expect(when.closest('[data-id]')).toHaveAttribute('data-id', 'i3');
    expect(when.closest('.inboxest')!.querySelector('svg[data-icon="calendar"]')).not.toBeNull();
    expect(screen.queryByText('1h estimate')).toBeNull();
    // A block taken off the calendar isn't its time any more.
    expect(screen.getByText('2h estimate')).toBeInTheDocument();
  });
});

describe.each(['desktop', 'phone'] as const)('an Inbox item given a day, on %s', (layout) => {
  it('says its day or hours in place of an estimate, and comes first, by day', async () => {
    await renderScreen('inbox', {
      layout,
      seed: async (w) => {
        await seed(w);
        const on = (from: string) => ({ schedule: { type: 'once' as const, from }, next_due: from });
        await w.create('task', { kind: 'inbox', title: 'Buy a birthday card', estimate_min: 15, ...on('2026-11-06') }, 'i3');
        await w.create('task', { kind: 'inbox', title: 'Pick up the parcel', between_from: 900, between_to: 1020, ...on('2026-11-02') }, 'i4');
        await w.create('task', { kind: 'inbox', title: 'Pay the gas bill', deadline: true, ...on('2026-11-05') }, 'i5');
      },
    });
    const range = await screen.findByText('Today, 3pm to 5pm');
    expect(range.closest('.inboxest')!.querySelector('svg[data-icon="clock"]')).not.toBeNull();
    const fri = screen.getByText('Fri');
    expect(fri.closest('.inboxest')!.querySelector('svg[data-icon="calendar"]')).not.toBeNull();
    expect(screen.getByText('Due Thu')).toBeInTheDocument();
    expect(screen.queryByText('15m estimate')).toBeNull();
    expect([...document.querySelectorAll('.inboxrow')].map((r) => r.getAttribute('data-id'))).toEqual(['i4', 'i5', 'i3', 'i1', 'i2']);
  });
});

describe('Inbox on desktop', () => {
  it('lists what was captured in added order, live, with Process first', async () => {
    const t = await renderScreen('inbox', { seed });
    expect(await screen.findByRole('heading', { name: 'Inbox', level: 1 })).toBeInTheDocument();
    await screen.findByText('Call the bank');
    expect(rows()).toEqual(['Call the bankAssign', 'Fix the gate2h estimateAssign']);
    await act(() => t.write((w) => w.create('task', { kind: 'inbox', title: 'Buy stamps' }, 'i3')));
    expect(await screen.findByRole('button', { name: 'Process 3 items' })).toHaveClass('pxstart');
    expect(rows()[2]).toBe('Buy stampsAssign');
    // With items there's no clear check.
    expect(screen.queryByText('Inbox clear')).toBeNull();
    expect(document.querySelector('.doneck')).toBeNull();
  });

  it('opens Process over the page, from the top or on one item', async () => {
    const t = await renderScreen('inbox', { seed });
    await userEvent.click(await screen.findByRole('button', { name: 'Process 2 items' }));
    expect(t.nav().overlay).toEqual({ area: 'process', params: {} });
    await userEvent.click(screen.getByRole('button', { name: 'Assign Fix the gate' }));
    expect(t.nav().overlay).toEqual({ area: 'process', params: { item: 'i2' } });
  });

  it('shows the quiet clear check and Inbox clear when it is empty, under the intro line', async () => {
    await renderScreen('inbox');
    const clear = await screen.findByText('Inbox clear');
    expect(clear.closest('.inboxclear')).toHaveClass('centred');
    expect(clear.closest('.inboxclear')!.querySelector('svg.doneck.quiet')).toHaveAttribute('aria-hidden', 'true');
    // Plain text, outside any live region: what's heard as Process ends is the card's own message.
    expect(clear.closest('[aria-live]')).toBeNull();
    expect(screen.getByText("Things you've captured.")).toBeInTheDocument();
    expect(screen.queryByText(/Inbox is empty/)).toBeNull();
    expect(screen.queryByRole('button', { name: /^Process/ })).toBeNull();
    // No empty card under it.
    expect(document.querySelector('.inboxlist')).toBeNull();
  });
});

describe('Inbox on phone', () => {
  it('lists rows whose › opens Process on that item, and docks the Process button', async () => {
    const t = await renderScreen('inbox', { seed, layout: 'phone' });
    await screen.findByText('Call the bank');
    expect(rows()).toEqual(['Call the bank', 'Fix the gate2h estimate']);
    await userEvent.click(screen.getByRole('button', { name: 'Process Fix the gate' }));
    expect(t.nav().overlay).toEqual({ area: 'process', params: { item: 'i2' } });
    expect(screen.getByRole('button', { name: 'Process 2 items' })).toHaveClass('tray', 'go');
    expect(screen.queryByText('Inbox clear')).toBeNull();
  });

  // The owner's request: an Inbox item opens to be changed, its description included, before it has a home.
  for (const layout of ['desktop', 'phone'] as const) {
    it(`an item's name opens its popup, to rename it and write its description (${layout})`, async () => {
      const t = await renderScreen('inbox', { seed, layout });
      await userEvent.click(await screen.findByRole('button', { name: 'Fix the gate' }));
      const popup = await screen.findByRole('dialog', { name: 'Fix the gate' });
      await userEvent.click(within(popup).getByRole('button', { name: 'Rename Fix the gate' }));
      await userEvent.clear(within(popup).getByRole('textbox', { name: 'Name' }));
      await userEvent.type(within(popup).getByRole('textbox', { name: 'Name' }), 'Fix the side gate');
      await userEvent.type(within(popup).getByRole('textbox', { name: 'Description' }), 'Hinges from the **shed**');
      await userEvent.click(within(popup).getByRole('button', { name: 'Save' }));
      expect(await screen.findByText('Saved Fix the side gate.')).toBeVisible();
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(await getRecord(t.db, 'task', 'i2')).toMatchObject({ kind: 'inbox', title: 'Fix the side gate', notes: 'Hinges from the **shed**' });
      // Still in the Inbox, now with the mark for a task with details.
      const name = await screen.findByRole('button', { name: /^Fix the side gate/ });
      expect(within(name).getByRole('img', { name: 'Has details' })).toBeInTheDocument();
      expect(name).toHaveFocus();
    });
  }

  it('shows Inbox clear when it is empty, the same before anything has ever been captured', async () => {
    await renderScreen('inbox', { layout: 'phone' });
    expect((await screen.findByText('Inbox clear')).closest('.inboxclear')).toHaveClass('centred');
    expect(screen.queryByText(/Inbox is empty|Anything you capture lands here/)).toBeNull();
    expect(screen.queryByRole('button', { name: /^Process/ })).toBeNull();
  });

  it('runs Process from the Inbox tab and comes back to a clear Inbox', async () => {
    await renderApp({ layout: 'phone', seed: (w) => w.create('task', { kind: 'inbox', title: 'Call the bank' }, 'i1') });
    await userEvent.click(await screen.findByRole('button', { name: 'Inbox, 1 to sort' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Process 1 item' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Where it goes' }));
    await userEvent.click(await screen.findByRole('option', { name: 'One offs' }));
    await userEvent.click(screen.getByRole('button', { name: 'Add to One offs' }));
    // Process closes itself on the last item, and focus goes to the Inbox's heading, since its button has gone.
    expect(await screen.findByText('Inbox clear', { selector: '.inboxclear p' })).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).toBeNull();
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Inbox', level: 1 })).toHaveFocus());
    expect(document.querySelector('.clearveil')).toHaveTextContent('Inbox clear1 item processed');
  });

  it("takes an item back from Process's toast once Process has closed", async () => {
    const t = await renderApp({ seed: (w) => w.create('task', { kind: 'inbox', title: 'Call the bank' }, 'i1') });
    await userEvent.click(await screen.findByRole('button', { name: /^Inbox/ }));
    await userEvent.click(await screen.findByRole('button', { name: 'Process 1 item' }));
    await userEvent.type(await screen.findByRole('combobox', { name: 'Where it goes' }), 'One offs{Enter}{Enter}');
    // That was the last item, so Process closes itself; Esc puts its check away, and the last toast shows.
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(document.querySelector('.toast')).not.toBeNull());
    await userEvent.click(within(document.querySelector<HTMLElement>('.toast')!).getByRole('button', { name: 'Undo' }));
    await waitFor(async () => expect((await getRecord(t.db, 'task', 'i1'))?.kind).toBe('inbox'));
    // The list is back and the check gone, and focus, lost with the Undo button, goes to Process.
    await waitFor(() => expect(screen.getByRole('button', { name: 'Process 1 item' })).toHaveFocus());
    expect(screen.queryByText('Inbox clear', { selector: '.inboxclear p' })).toBeNull();
  });
});

// The owner's request: the whole row opens the item, and its title shows it can be renamed.
describe('Inbox rows', () => {
  for (const layout of ['desktop', 'phone'] as const) {
    it(`open the popup from anywhere on the row, the estimate included (${layout})`, async () => {
      const t = await renderScreen('inbox', { seed, layout });
      await userEvent.click(await screen.findByText('2h estimate'));
      expect(await screen.findByRole('dialog', { name: 'Fix the gate' })).toBeInTheDocument();
      expect(t.nav().overlay).toEqual({ area: 'task', params: { task: 'i2' } });
    });

    it(`rename the title in the row from its pencil, with Save and Cancel, and a toast with Undo (${layout})`, async () => {
      const t = await renderScreen('inbox', { seed, layout });
      const pen = await screen.findByRole('button', { name: 'Rename Fix the gate' });
      expect(pen.querySelector('svg')).not.toBeNull();
      await userEvent.click(pen);
      // The pencil edits; it doesn't open the popup.
      expect(t.nav().overlay).toBeFalsy();
      const field = screen.getByRole('textbox', { name: 'Title' }) as HTMLInputElement;
      expect(field).toHaveFocus();
      expect([field.selectionStart, field.selectionEnd]).toEqual([12, 12]);
      await userEvent.type(field, ' latch');
      await userEvent.keyboard('{Escape}');
      expect(screen.queryByRole('textbox', { name: 'Title' })).toBeNull();
      expect((await getRecord(t.db, 'task', 'i2'))?.title).toBe('Fix the gate');
      expect(screen.getByRole('button', { name: 'Rename Fix the gate' })).toHaveFocus();

      await userEvent.click(screen.getByRole('button', { name: 'Rename Fix the gate' }));
      await userEvent.type(screen.getByRole('textbox', { name: 'Title' }), ' latch');
      await userEvent.click(screen.getByRole('button', { name: 'Save' }));
      expect(await screen.findByText('Renamed to Fix the gate latch.')).toBeVisible();
      expect((await getRecord(t.db, 'task', 'i2'))?.title).toBe('Fix the gate latch');
      expect(await screen.findByRole('button', { name: 'Rename Fix the gate latch' })).toHaveFocus();
      await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
      await waitFor(async () => expect((await getRecord(t.db, 'task', 'i2'))?.title).toBe('Fix the gate'));
    });
  }

  it('undoes a rename from the undo history once its toast has gone', async () => {
    const t = await renderScreen('inbox', { seed });
    await userEvent.click(await screen.findByRole('button', { name: 'Rename Fix the gate' }));
    await userEvent.type(screen.getByRole('textbox', { name: 'Title' }), ' latch');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await screen.findByText('Renamed to Fix the gate latch.');
    expect(t.history.next().undo).toBe('Rename');
    expect(await t.history.undo()).toMatchObject({ kind: 'done' });
    expect((await getRecord(t.db, 'task', 'i2'))?.title).toBe('Fix the gate');
  });

  it('keeps Assign on desktop and › on phone for Process, and hides the pencil while selecting', async () => {
    let t = await renderScreen('inbox', { seed });
    await userEvent.click(await screen.findByRole('button', { name: 'Assign Fix the gate' }));
    expect(t.nav().overlay).toEqual({ area: 'process', params: { item: 'i2' } });
    cleanup();
    t = await renderScreen('inbox', { seed, layout: 'phone' });
    await userEvent.click(await screen.findByRole('button', { name: 'Process Fix the gate' }));
    expect(t.nav().overlay).toEqual({ area: 'process', params: { item: 'i2' } });
    await userEvent.click(screen.getByRole('button', { name: 'Select' }));
    expect(screen.queryByRole('button', { name: /^Rename/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /^Process Fix/ })).toBeNull();
  });
});

// The owner's request: no batches of 25. Select mode sorts a long Inbox in a few actions, each with one Undo.
describe('Inbox select mode', () => {
  async function many(w: Writer) {
    await w.create('project', { title: 'Japan trip', state: 'active' }, 'p1');
    await w.create('project', { title: 'Paint the house', state: 'paused' }, 'p2');
    await w.create('project', { title: 'Old garden', state: 'finished' }, 'p3');
    await w.create('task', { kind: 'inbox', title: 'Book the flights' }, 'i1');
    await w.create('task', { kind: 'inbox', title: 'Renew the passport' }, 'i2');
    await w.create('task', { kind: 'inbox', title: 'Call the bank' }, 'i3');
    await w.create('task', { kind: 'inbox', title: 'Buy stamps' }, 'i4');
  }
  const box = (name: string) => screen.getByRole('checkbox', { name });
  const count = (text: string) => expect(screen.getByText(text)).toHaveAttribute('role', 'status');
  /** Where each item is now: still in the Inbox, sent somewhere, or deleted. */
  const where = (t: Harness) =>
    Promise.all(
      ['i1', 'i2', 'i3', 'i4'].map(async (id) => {
        const task = await getRecord(t.db, 'task', id);
        return task?.deleted_at ? 'deleted' : task?.kind;
      }),
    );

  for (const layout of ['desktop', 'phone'] as const) {
    it(`Select gives each item a checkbox, Select all and a count; leaving clears it, and nothing is written (${layout})`, async () => {
      const t = await renderScreen('inbox', { seed: many, layout });
      await userEvent.click(await screen.findByRole('button', { name: 'Select' }));
      expect(screen.getAllByRole('checkbox').map((c) => c.getAttribute('aria-label'))).toEqual(['Book the flights', 'Renew the passport', 'Call the bank', 'Buy stamps']);
      // While selecting, a row ticks its box rather than opening Process or the popup.
      expect(screen.queryByRole('button', { name: /Call the bank/ })).toBeNull();
      count('0 selected');
      // One text, which VoiceOver reads whole: WebKit on iOS gives each text node an element.
      expect(screen.getByText('0 selected').childNodes).toHaveLength(1);
      for (const name of ['Add', 'Make one offs', 'Delete…']) expect(screen.getByRole('button', { name })).toBeDisabled();

      await userEvent.click(box('Renew the passport'));
      count('1 selected');
      // The whole row is the checkbox's label.
      await userEvent.click(screen.getByText('Buy stamps'));
      count('2 selected');
      expect(box('Buy stamps')).toBeChecked();
      await userEvent.click(screen.getByRole('button', { name: 'Select all' }));
      count('4 selected');
      expect(screen.getAllByRole('checkbox').every((c) => (c as HTMLInputElement).checked)).toBe(true);

      await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
      expect(screen.queryByRole('checkbox')).toBeNull();
      expect(screen.getByRole('button', { name: 'Select' })).toHaveFocus();
      await userEvent.click(screen.getByRole('button', { name: 'Select' }));
      count('0 selected');
      expect(await where(t)).toEqual(['inbox', 'inbox', 'inbox', 'inbox']);
    });
  }

  it('sends the selected items to a project in one change, with one Undo, and focus goes to the next item', async () => {
    const t = await renderScreen('inbox', { seed: many });
    await userEvent.click(await screen.findByRole('button', { name: 'Select' }));
    await userEvent.click(box('Book the flights'));
    await userEvent.click(box('Renew the passport'));
    // Nothing on the page says send: the select bar adds.
    const picker = screen.getByRole('combobox', { name: 'Project to add to' });
    // Active and paused projects, as Process offers.
    expect(within(picker).getAllByRole('option').map((o) => o.textContent)).toEqual(['Choose a project', 'Japan trip', 'Paint the house (Paused)']);
    expect(screen.getByRole('button', { name: 'Add' })).toBeDisabled();
    await userEvent.selectOptions(picker, 'Japan trip');
    await userEvent.click(screen.getByRole('button', { name: 'Add' }));

    expect(await screen.findByText('Added 2 items to Japan trip.')).toBeVisible();
    expect(await where(t)).toEqual(['project', 'project', 'inbox', 'inbox']);
    expect(await getRecord(t.db, 'task', 'i1')).toMatchObject({ project_id: 'p1' });
    await waitFor(() => expect(rows()).toEqual(['Call the bankAssign', 'Buy stampsAssign']));
    // Select mode ends with the action, and focus lands on the item after the first one sent.
    expect(screen.queryByRole('checkbox')).toBeNull();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Call the bank' })).toHaveFocus());

    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(rows()).toHaveLength(4));
    expect(await where(t)).toEqual(['inbox', 'inbox', 'inbox', 'inbox']);
  });

  it('makes the selected items one offs, and with nothing after them focus goes to Select', async () => {
    const t = await renderScreen('inbox', { seed: many, layout: 'phone' });
    await userEvent.click(await screen.findByRole('button', { name: 'Select' }));
    await userEvent.click(box('Buy stamps'));
    await userEvent.click(screen.getByRole('button', { name: 'Make one offs' }));
    expect(await screen.findByText('Made 1 one off.')).toBeVisible();
    expect(await where(t)).toEqual(['inbox', 'inbox', 'inbox', 'one_off']);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Select' })).toHaveFocus());

    await userEvent.click(screen.getByRole('button', { name: 'Select' }));
    await userEvent.click(box('Book the flights'));
    await userEvent.click(box('Call the bank'));
    await userEvent.click(screen.getByRole('button', { name: 'Make one offs' }));
    expect(await screen.findByText('Made 2 one offs.')).toBeVisible();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Renew the passport' })).toHaveFocus());
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(async () => expect(await where(t)).toEqual(['inbox', 'inbox', 'inbox', 'one_off']));
  });

  it('asks before deleting, as Process does, then deletes them all with one Undo', async () => {
    const t = await renderScreen('inbox', { seed: many });
    await userEvent.click(await screen.findByRole('button', { name: 'Select' }));
    await userEvent.click(screen.getByRole('button', { name: 'Select all' }));
    await userEvent.click(screen.getByRole('button', { name: 'Delete…' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Delete 4 items?');
    expect(within(screen.getByRole('alert')).getByText('Delete 4 items?').childNodes).toHaveLength(1);
    await userEvent.click(within(screen.getByRole('alert')).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByRole('button', { name: 'Delete…' })).toHaveFocus();
    expect(await where(t)).toEqual(['inbox', 'inbox', 'inbox', 'inbox']);

    await userEvent.click(screen.getByRole('button', { name: 'Delete…' }));
    await userEvent.click(screen.getByRole('button', { name: 'Yes, delete' }));
    expect(await screen.findByText('Deleted 4 items.')).toBeVisible();
    expect(await where(t)).toEqual(['deleted', 'deleted', 'deleted', 'deleted']);
    expect(await screen.findByText('Inbox clear')).toBeVisible();
    // Nothing is left to focus, so Undo takes it.
    await waitFor(() => expect(screen.getByRole('button', { name: 'Undo' })).toHaveFocus());
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(rows()).toHaveLength(4));
    expect(await where(t)).toEqual(['inbox', 'inbox', 'inbox', 'inbox']);
  });

  it('drops an item from the selection when it leaves the Inbox some other way', async () => {
    const t = await renderScreen('inbox', { seed: many });
    await userEvent.click(await screen.findByRole('button', { name: 'Select' }));
    await userEvent.click(box('Call the bank'));
    await userEvent.click(box('Buy stamps'));
    count('2 selected');
    await act(() => t.write((w) => w.set('task', 'i3', { kind: 'one_off' })));
    await waitFor(() => count('1 selected'));
    await userEvent.click(screen.getByRole('button', { name: 'Delete…' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Delete 1 item?');
  });
});
