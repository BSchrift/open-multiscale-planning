import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getRecord } from '../../../core/records';
import type { Writer } from '../../../core/records';
import { pass, renderApp, renderScreen } from '../../app/testing';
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
    expect(rows()).toEqual(['Call the bank', 'Fix the gate2h estimate']);
    await act(() => t.write((w) => w.create('task', { kind: 'inbox', title: 'Buy stamps' }, 'i3')));
    const go = await screen.findByRole('button', { name: 'Process 3 items' });
    // A standard filled button at its label's width, not a banner.
    expect(go).toHaveClass('pxstart', 'pri');
    expect(go).not.toHaveClass('sm');
    expect(rows()[2]).toBe('Buy stamps');
    // The title and Select share the head's one row, with Process under it.
    expect(screen.getByRole('heading', { name: 'Inbox', level: 1 }).closest('.pageheadrow')).toBe(screen.getByRole('button', { name: 'Select' }).closest('.pageheadrow'));
    // With items there's no clear check.
    expect(screen.queryByText('Inbox clear')).toBeNull();
    expect(document.querySelector('.doneck')).toBeNull();
  });

  it('opens Process over the page, from the top or on one item', async () => {
    const t = await renderScreen('inbox', { seed });
    await userEvent.click(await screen.findByRole('button', { name: 'Process 2 items' }));
    expect(t.nav().overlay).toEqual({ area: 'process', params: {} });
    act(() => t.nav().closeOverlay());
    // One item: from its menu, as its row opens its popup, which has Process too.
    fireEvent.contextMenu(screen.getByRole('button', { name: 'Fix the gate' }).closest('.inboxrow')!, { clientX: 300, clientY: 200 });
    await userEvent.click(within(screen.getByRole('menu', { name: 'Fix the gate' })).getByRole('menuitem', { name: 'Process' }));
    expect(t.nav().overlay).toEqual({ area: 'process', params: { item: 'i2' } });
  });

  it('shows only its title, the quiet clear check and Inbox clear when it is empty', async () => {
    await renderScreen('inbox');
    const clear = await screen.findByText('Inbox clear');
    expect(clear.closest('.inboxclear')).toHaveClass('centred');
    expect(clear.closest('.inboxclear')!.querySelector('svg.doneck.quiet')).toHaveAttribute('aria-hidden', 'true');
    // Plain text, outside any live region: what's heard as Process ends is the card's own message.
    expect(clear.closest('[aria-live]')).toBeNull();
    expect(screen.queryByText("Things you've captured.")).toBeNull();
    expect(screen.queryByText(/Inbox is empty/)).toBeNull();
    expect(screen.queryByRole('button', { name: /^Process/ })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Select' })).toBeNull();
    expect(screen.getByRole('heading', { name: 'Inbox', level: 1 })).toBeInTheDocument();
    // No empty card under it.
    expect(document.querySelector('.inboxlist')).toBeNull();
  });
});

describe('Inbox on phone', () => {
  it("has the shared page head: Select on the row under the title, and the head's own Capture", async () => {
    const t = await renderScreen('inbox', { seed, layout: 'phone' });
    await screen.findByText('Call the bank');
    const head = screen.getByRole('heading', { name: 'Inbox', level: 1 }).closest('.pagehead')!;
    const slot = screen.getByRole('button', { name: 'Select' }).closest('.pageheadslot')!;
    expect(head.contains(slot)).toBe(true);
    expect(slot.closest('.pageheadrow')).toBeNull();
    const capture = within(head.querySelector<HTMLElement>('.pageheadacts')!).getByRole('button', { name: 'Capture' });
    await userEvent.click(capture);
    expect(t.nav().overlay).toEqual({ area: 'capture', params: {} });
  });

  it('lists rows, each with a Process button only screen readers reach, and docks the Process button', async () => {
    const t = await renderScreen('inbox', { seed, layout: 'phone' });
    await screen.findByText('Call the bank');
    expect(rows()).toEqual(['Call the bank', 'Fix the gate2h estimate']);
    const one = screen.getByRole('button', { name: 'Process Fix the gate' });
    expect(one).toHaveClass('sr');
    await userEvent.click(one);
    expect(t.nav().overlay).toEqual({ area: 'process', params: { item: 'i2' } });
    // Pinned to the list's foot, which it pads as it measures itself.
    expect(screen.getByRole('button', { name: 'Process 2 items' }).closest('.pinnedbar')).toHaveAttribute('data-pinned', 'bottom');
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
    await userEvent.click(await screen.findByRole('button', { name: 'Where it goes, Choose a place' }));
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
    await userEvent.type(await screen.findByRole('button', { name: /^Where it goes, / }), 'One offs{Enter}{Enter}');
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

// The owner's request: the whole row opens the item. Dec 13 (planning flows D5): rows end clean, with the item renamed
// in its popup, and Process for one item from the popup, a long-press or right-click menu, or desktop's quiet Process.
describe('Inbox rows', () => {
  for (const layout of ['desktop', 'phone'] as const) {
    it(`open the popup from anywhere on the row, the estimate included (${layout})`, async () => {
      const t = await renderScreen('inbox', { seed, layout });
      await userEvent.click(await screen.findByText('2h estimate'));
      expect(await screen.findByRole('dialog', { name: 'Fix the gate' })).toBeInTheDocument();
      expect(t.nav().overlay).toEqual({ area: 'task', params: { task: 'i2' } });
    });

  }

  it('end clean: no pencil, no › and no Process button, on either layout', async () => {
    await renderScreen('inbox', { seed, layout: 'phone' });
    await screen.findByText('Call the bank');
    expect(screen.queryByRole('button', { name: /^Rename/ })).toBeNull();
    expect(document.querySelector('.inboxrow svg.chev')).toBeNull();
    cleanup();
    await renderScreen('inbox', { seed });
    await screen.findByText('Call the bank');
    expect(screen.queryByRole('button', { name: /^Process Fix/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /^Rename/ })).toBeNull();
    expect(document.querySelector('.inboxrow .btn')).toBeNull();
  });

  describe('held on phone', () => {
    beforeEach(() => vi.useFakeTimers({ shouldAdvanceTime: true }));
    afterEach(() => vi.useRealTimers());
    const hold = async (title: string) => {
      const row = (await screen.findByRole('button', { name: title })).closest('.inboxrow')!;
      fireEvent.pointerDown(row, { clientX: 50, clientY: 300, button: 0, pointerType: 'touch' });
      await pass(450);
      fireEvent.pointerUp(window, { clientX: 50, clientY: 300 });
      return row;
    };

    it('a row opens its menu, Process, Open and Delete, and the release opens nothing', async () => {
      const t = await renderScreen('inbox', { seed, layout: 'phone' });
      const row = await hold('Fix the gate');
      fireEvent.click(row);
      const menu = screen.getByRole('menu', { name: 'Fix the gate' });
      expect(within(menu).getAllByRole('menuitem').map((m) => m.textContent)).toEqual(['Process', 'Open', 'Delete…']);
      expect(t.nav().overlay).toBeFalsy();
      await userEvent.click(within(menu).getByRole('menuitem', { name: 'Process' }));
      expect(t.nav().overlay).toEqual({ area: 'process', params: { item: 'i2' } });
    });

    it('Open opens the popup, and Delete… asks in place, focus on Cancel, then deletes it, with Undo', async () => {
      const t = await renderScreen('inbox', { seed, layout: 'phone' });
      await hold('Fix the gate');
      await userEvent.click(within(screen.getByRole('menu', { name: 'Fix the gate' })).getByRole('menuitem', { name: 'Open' }));
      expect(t.nav().overlay).toEqual({ area: 'task', params: { task: 'i2' } });
      act(() => t.nav().closeOverlay());
      await hold('Call the bank');
      await userEvent.click(within(screen.getByRole('menu', { name: 'Call the bank' })).getByRole('menuitem', { name: 'Delete…' }));
      // Asked in the row's place; Cancel puts it back with focus on its name.
      let ask = screen.getByRole('alertdialog', { name: 'Delete Call the bank?' });
      expect(ask).toHaveAccessibleDescription('It goes from the Inbox.');
      await waitFor(() => expect(within(ask).getByRole('button', { name: 'Cancel' })).toHaveFocus());
      await userEvent.click(within(ask).getByRole('button', { name: 'Cancel' }));
      await waitFor(() => expect(screen.getByRole('button', { name: 'Call the bank' })).toHaveFocus());
      expect((await getRecord(t.db, 'task', 'i1'))?.deleted_at).toBeFalsy();

      await hold('Call the bank');
      await userEvent.click(within(screen.getByRole('menu', { name: 'Call the bank' })).getByRole('menuitem', { name: 'Delete…' }));
      ask = screen.getByRole('alertdialog', { name: 'Delete Call the bank?' });
      await userEvent.click(within(ask).getByRole('button', { name: 'Yes, delete' }));
      expect(await screen.findByText('Deleted Call the bank.')).toBeVisible();
      await waitFor(async () => expect((await getRecord(t.db, 'task', 'i1'))?.deleted_at).toEqual(expect.any(String)));
      // Focus goes on to the next row.
      await waitFor(() => expect(screen.getByRole('button', { name: 'Fix the gate' })).toHaveFocus());
      await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
      await waitFor(async () => expect((await getRecord(t.db, 'task', 'i1'))?.deleted_at).toBeFalsy());
    });

    it('a finger that moves is scrolling, and opens no menu', async () => {
      await renderScreen('inbox', { seed, layout: 'phone' });
      const row = (await screen.findByRole('button', { name: 'Fix the gate' })).closest('.inboxrow')!;
      fireEvent.pointerDown(row, { clientX: 50, clientY: 300, button: 0, pointerType: 'touch' });
      fireEvent.pointerMove(window, { clientX: 50, clientY: 340 });
      await pass(450);
      expect(screen.queryByRole('menu')).toBeNull();
    });
  });

  describe('swiped on phone', () => {
    const swipe = async (title: string, dx: number) => {
      const row = (await screen.findByRole('button', { name: title })).closest<HTMLElement>('.inboxrow')!;
      fireEvent.pointerDown(row, { clientX: 20, clientY: 300, button: 0, pointerType: 'touch' });
      fireEvent.pointerMove(window, { clientX: 20 + dx / 2, clientY: 302 });
      fireEvent.pointerMove(window, { clientX: 20 + dx, clientY: 304 });
      return row;
    };

    it('a row swiped from its leading edge shows Process, and let go past the mark opens Process on it', async () => {
      const t = await renderScreen('inbox', { seed, layout: 'phone' });
      const row = await swipe('Fix the gate', 140);
      // The row follows the finger, with Process behind it.
      expect(row.style.getPropertyValue('--swipe')).toBe('140px');
      expect(row.querySelector('.inboxswipe')).toHaveTextContent('Process');
      expect(row.querySelector('.inboxswipe')).toHaveAttribute('aria-hidden', 'true');
      fireEvent.pointerUp(window, { clientX: 160, clientY: 304 });
      fireEvent.click(row);
      expect(t.nav().overlay).toEqual({ area: 'process', params: { item: 'i2' } });
    });

    it('let go short of the mark, it slides back and opens nothing', async () => {
      const t = await renderScreen('inbox', { seed, layout: 'phone' });
      const row = await swipe('Fix the gate', 50);
      fireEvent.pointerUp(window, { clientX: 70, clientY: 304 });
      fireEvent.click(row);
      expect(t.nav().overlay).toBeFalsy();
      expect(row.style.getPropertyValue('--swipe')).toBe('');
      expect(row.querySelector('.inboxswipe')).toBeNull();
    });

    it('a swipe the other way, or a held row, does nothing of the sort', async () => {
      const t = await renderScreen('inbox', { seed, layout: 'phone' });
      const row = await swipe('Fix the gate', -140);
      fireEvent.pointerUp(window, { clientX: -120, clientY: 304 });
      expect(t.nav().overlay).toBeFalsy();
      expect(row.style.getPropertyValue('--swipe')).toBe('');
    });
  });

  it('a right-click on a desktop row opens the same menu', async () => {
    const t = await renderScreen('inbox', { seed });
    const row = (await screen.findByRole('button', { name: 'Fix the gate' })).closest('.inboxrow')!;
    fireEvent.contextMenu(row, { clientX: 300, clientY: 200 });
    await userEvent.click(within(screen.getByRole('menu', { name: 'Fix the gate' })).getByRole('menuitem', { name: 'Process' }));
    expect(t.nav().overlay).toEqual({ area: 'process', params: { item: 'i2' } });
  });
});

// The owner's request: no batches of 25. Select mode sorts a long Inbox in a few actions, each with one Undo.
describe('Inbox select mode', () => {
  async function many(w: Writer) {
    await w.create('project', { title: 'Japan trip', state: 'active' }, 'p1');
    await w.create('project', { title: 'Paint the house', state: 'paused' }, 'p2');
    await w.create('project', { title: 'Old garden', state: 'finished' }, 'p3');
    await w.create('objective', { title: 'Keep fit', state: 'active' }, 'g1');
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
      // Drawn by the app, not the browser.
      expect(screen.getAllByRole('checkbox').every((c) => c.classList.contains('checkbox'))).toBe(true);
      // While selecting, a row ticks its box rather than opening Process or the popup.
      expect(screen.queryByRole('button', { name: /Call the bank/ })).toBeNull();
      count('0 selected');
      // The bar holds only Add to… and Delete…, which need something ticked.
      expect(screen.queryByRole('button', { name: 'Make one offs' })).toBeNull();
      for (const name of ['Add to…', 'Delete…']) expect(screen.getByRole('button', { name })).toBeDisabled();
      expect(screen.getByRole('button', { name: 'Delete…' })).toHaveClass('danger');
      expect(screen.getByRole('button', { name: 'Delete…' })).not.toHaveClass('pri');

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
    // Nothing on the page says send: Add to… opens the shared place list, One offs at the top, then each goal's own
    // tasks, then active and paused projects.
    await userEvent.click(screen.getByRole('button', { name: 'Add to…' }));
    const places = screen.getByRole('dialog', { name: 'Add to' });
    const listed = () => within(places).getAllByRole('option').map((o) => o.getAttribute('aria-label'));
    expect(listed()).toEqual(['One offs', 'No project, Keep fit', 'Japan trip, project', 'Paint the house, project']);
    expect(places.querySelectorAll('.kindmark')).toHaveLength(3);
    await userEvent.type(within(places).getByRole('combobox', { name: 'Search places' }), 'jap');
    expect(listed()).toEqual(['Japan trip, project']);
    await userEvent.click(within(places).getByRole('option', { name: 'Japan trip, project' }));

    expect(await screen.findByText('Added 2 items to Japan trip.')).toBeVisible();
    expect(await where(t)).toEqual(['project', 'project', 'inbox', 'inbox']);
    expect(await getRecord(t.db, 'task', 'i1')).toMatchObject({ project_id: 'p1' });
    await waitFor(() => expect(rows()).toEqual(['Call the bank', 'Buy stamps']));
    // Select mode ends with the action, and focus lands on the item after the first one sent.
    expect(screen.queryByRole('checkbox')).toBeNull();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Call the bank' })).toHaveFocus());

    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(rows()).toHaveLength(4));
    expect(await where(t)).toEqual(['inbox', 'inbox', 'inbox', 'inbox']);
  });

  it('adds the selected items to One offs, and with nothing after them focus goes to Select', async () => {
    const t = await renderScreen('inbox', { seed: many, layout: 'phone' });
    const toOneOffs = async () => {
      await userEvent.click(screen.getByRole('button', { name: 'Add to…' }));
      await userEvent.click(within(await screen.findByRole('dialog', { name: 'Add to' })).getByRole('option', { name: 'One offs' }));
    };
    await userEvent.click(await screen.findByRole('button', { name: 'Select' }));
    await userEvent.click(box('Buy stamps'));
    await toOneOffs();
    expect(await screen.findByText('Added 1 item to One offs.')).toBeVisible();
    expect(await where(t)).toEqual(['inbox', 'inbox', 'inbox', 'one_off']);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Select' })).toHaveFocus());

    await userEvent.click(screen.getByRole('button', { name: 'Select' }));
    await userEvent.click(box('Book the flights'));
    await userEvent.click(box('Call the bank'));
    await toOneOffs();
    expect(await screen.findByText('Added 2 items to One offs.')).toBeVisible();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Renew the passport' })).toHaveFocus());
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(async () => expect(await where(t)).toEqual(['inbox', 'inbox', 'inbox', 'one_off']));
  });

  it("adds the selected items to a goal's own tasks", async () => {
    const t = await renderScreen('inbox', { seed: many });
    await userEvent.click(await screen.findByRole('button', { name: 'Select' }));
    await userEvent.click(box('Book the flights'));
    await userEvent.click(screen.getByRole('button', { name: 'Add to…' }));
    await userEvent.click(screen.getByRole('option', { name: 'No project, Keep fit' }));
    expect(await screen.findByText('Added 1 item to Keep fit, No project.')).toBeVisible();
    expect(await getRecord(t.db, 'task', 'i1')).toMatchObject({ kind: 'project', project_id: 'backlog:g1' });
  });

  it('asks before deleting, as Process does, then deletes them all with one Undo', async () => {
    const t = await renderScreen('inbox', { seed: many });
    await userEvent.click(await screen.findByRole('button', { name: 'Select' }));
    await userEvent.click(screen.getByRole('button', { name: 'Select all' }));
    await userEvent.click(screen.getByRole('button', { name: 'Delete…' }));
    const ask = screen.getByRole('alertdialog', { name: 'Delete 4 items?' });
    expect(ask).toHaveAccessibleDescription('They go from the Inbox.');
    await waitFor(() => expect(within(ask).getByRole('button', { name: 'Cancel' })).toHaveFocus());
    await userEvent.click(within(ask).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Delete…' })).toHaveFocus());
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

  it('puts the count, Add to… and Delete… in a bar pinned to the foot, Select all and Cancel staying at the top', async () => {
    await renderScreen('inbox', { seed: many, layout: 'phone' });
    await screen.findByText('Buy stamps');
    await userEvent.click(screen.getByRole('button', { name: 'Select' }));
    const pinned = screen.getByRole('region', { name: 'Selected items' });
    expect(pinned).toHaveAttribute('data-pinned', 'bottom');
    expect(within(pinned).getByRole('status')).toHaveTextContent('0 selected');
    expect(within(pinned).getAllByRole('button').map((b) => b.textContent)).toEqual(['Delete…', 'Add to…']);
    // Select all and Cancel stay at the top.
    expect(pinned.contains(screen.getByRole('button', { name: 'Cancel' }))).toBe(false);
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
    expect(screen.getByRole('alertdialog', { name: 'Delete 1 item?' })).toBeInTheDocument();
  });
});
