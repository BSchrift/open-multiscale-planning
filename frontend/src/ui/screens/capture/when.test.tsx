import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { localToInstant } from '../../../core/dates';
import { listRecords } from '../../../core/records';
import type { Writer } from '../../../core/records';
import { holdTimers, pass, renderApp, renderScreen } from '../../app/testing';
import { EST_STEPS } from '../../components/EstimateSlider';

// Capture's own day and time: Add a day and time opens Day and Starts at, set to the next free time, a line says when
// the block will be and what it overlaps, and Save places it as a hold does, with Undo.

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

// Tuesday Dec 1, 2026, at 1:40pm in Chicago, with Team sync, another calendar's event, from 2pm to 3pm.
const NOW = '2026-12-01T19:40:00Z';
const ZONE = 'America/Chicago';
const at = (date: string, minutes: number) => localToInstant(date, minutes, ZONE);
const running = { state: 'active' as const, start: '2026-10-01', end: '2027-01-31' };
async function seed(w: Writer) {
  await w.create('project', { title: 'Paint the fence', ...running }, 'p1');
  await w.create('calendar', { connected: true, events: [{ id: 'e1', calendar: 'primary', title: 'Team sync', start: '2026-12-01T20:00:00Z', end: '2026-12-01T21:00:00Z' }] }, 'calendar');
}

const tasks = (db: Parameters<typeof listRecords>[0]) => listRecords(db, 'task');
const blocks = (db: Parameters<typeof listRecords>[0]) => listRecords(db, 'time_block');
const field = () => screen.getByRole('combobox', { name: /^Capture to/ });
const day = () => screen.getByLabelText<HTMLInputElement>('Day');
const starts = () => screen.getByLabelText<HTMLInputElement>('Starts at');
const slider = () => screen.getByRole('slider', { name: 'Time' });
const addRow = () => screen.getByRole('button', { name: 'Add a day and time' });
const removeRow = () => screen.getByRole('button', { name: 'Remove the day and time' });
const save = () => screen.getByRole('button', { name: 'Save' });
/** The hidden line a screen reader hears the row through, beside desktop's visible "Saved". */
const said = () => within(screen.getByRole('dialog', { name: 'Capture' })).getAllByRole('status').find((s) => s.classList.contains('sr'))!;
/** A change to a field as the browser sends it once settled: React hears the input, and the row its change. */
const set = (input: HTMLInputElement, value: string) => fireEvent.change(input, { target: { value } });

describe.each(['desktop', 'phone'] as const)('Capture with a day and time, on %s', (layout) => {
  const open = async () => {
    const close = vi.fn();
    const t = await renderScreen('capture', { layout, seed, presentation: 'overlay', close, now: NOW, zone: ZONE });
    await screen.findByRole('combobox', { name: 'Capture to Inbox' });
    return { ...t, close };
  };
  const opened = async () => {
    const t = await open();
    await userEvent.click(addRow());
    await waitFor(() => expect(starts().value).toBe('15:00'));
    return t;
  };

  it('opens with the row closed: only Add a day and time shows, after Add details', async () => {
    await open();
    expect(screen.queryByLabelText('Day')).toBeNull();
    expect(screen.queryByLabelText('Starts at')).toBeNull();
    const actions = screen.getAllByRole('button').map((b) => b.textContent);
    expect(actions.indexOf('Add a day and time')).toBe(actions.indexOf('Add details') + 1);
    expect(addRow()).not.toHaveAttribute('aria-expanded');
  });

  it('opens Day and Starts at on today at the first free time, No estimate becoming 30m, and says when the block will be', async () => {
    await opened();
    expect(day().value).toBe('2026-12-01');
    // 1:45pm would run into Team sync, so the first free half hour is after it.
    expect(starts().value).toBe('15:00');
    expect(slider()).toHaveAttribute('aria-valuetext', '30m');
    expect(screen.getByText('Today, 3pm to 3:30pm')).toBeVisible();
    expect(screen.queryByText(/Overlaps/)).toBeNull();
    expect(removeRow()).toBeVisible();
    // Desktop types the time; phone reads the line, with no picker over the sheet.
    if (layout === 'desktop') expect(starts()).toHaveFocus();
    else expect(screen.getByText('Today, 3pm to 3:30pm').closest('p')).toHaveFocus();
  });

  it('follows Day, Starts at and Time, Time setting the end', async () => {
    await opened();
    set(day(), '2026-12-02');
    set(starts(), '09:00');
    expect(screen.getByText('Tomorrow, 9am to 9:30am')).toBeVisible();
    fireEvent.change(slider(), { target: { value: String(EST_STEPS.indexOf(60)) } });
    expect(screen.getByText('Tomorrow, 9am to 10am')).toBeVisible();
  });

  it('warns of a clash and offers Next free time, which moves Starts at there and puts focus on it', async () => {
    await opened();
    set(starts(), '14:00');
    expect(screen.getByText('Today, 2pm to 2:30pm')).toBeVisible();
    expect(screen.getByText('Overlaps Team sync by 30m.')).toBeVisible();
    expect(save()).toHaveAccessibleDescription('Today, 2pm to 2:30pm Overlaps Team sync by 30m.');
    expect(starts()).toHaveAccessibleDescription('Today, 2pm to 2:30pm Overlaps Team sync by 30m.');
    await userEvent.click(screen.getByRole('button', { name: 'Next free time, 3pm' }));
    expect(starts().value).toBe('15:00');
    expect(starts()).toHaveFocus();
    expect(screen.queryByText(/Overlaps/)).toBeNull();
  });

  it('a screen reader hears the line through one status line, empty on opening and filled after a change', async () => {
    await opened();
    expect(said()).toBeEmptyDOMElement();
    set(starts(), '14:00');
    await waitFor(() => expect(said()).toHaveTextContent('Today, 2pm to 2:30pm. Overlaps Team sync by 30m.'));
  });

  it('writes what gets placed back into the fields, says why when more than rounding happened, and an emptied field places nothing', async () => {
    const t = await opened();
    set(day(), '2026-12-02');
    set(starts(), '09:07');
    expect(starts().value).toBe('09:00');
    expect(screen.queryByText(/ⓘ|Moved|next quarter hour/)).toBeNull();
    set(day(), '2026-11-30');
    expect(day().value).toBe('2026-12-01');
    expect(screen.getByText('Moved to today, the earliest day. Starts at 1:45pm, the next quarter hour.')).toBeVisible();
    expect(starts().value).toBe('13:45');
    set(starts(), '');
    expect(screen.getByText("No start time set, so Save won't place it.")).toBeVisible();
    expect(screen.queryByText(/^Today,/)).toBeNull();
    await userEvent.type(field(), 'Call the bank');
    await userEvent.click(save());
    await waitFor(async () => expect(await tasks(t.db)).toMatchObject([{ kind: 'inbox', title: 'Call the bank' }]));
    expect(await blocks(t.db)).toEqual([]);
  });

  it('Save makes the task and places its block, closes, says when in a toast with Undo focused, and Undo leaves nothing', async () => {
    const t = await opened();
    set(day(), '2026-12-02');
    set(starts(), '09:00');
    await userEvent.type(field(), 'Pick up the bike');
    await userEvent.click(save());
    expect(await screen.findByText('Saved to Inbox, Tomorrow, 9am to 9:30am')).toBeVisible();
    expect(screen.getByText('Pick up the bike.')).toHaveClass('sr');
    expect(t.close).toHaveBeenCalled();
    const [task] = await tasks(t.db);
    expect(task).toMatchObject({ kind: 'inbox', title: 'Pick up the bike', estimate_min: 30 });
    expect(await blocks(t.db)).toMatchObject([{ task_id: task!.id, start: at('2026-12-02', 540), end: at('2026-12-02', 570), tz: ZONE }]);
    const undo = screen.getByRole('button', { name: 'Undo' });
    expect(undo).toHaveFocus();
    await userEvent.click(undo);
    await waitFor(async () => expect(await tasks(t.db)).toEqual([]));
    expect(await blocks(t.db)).toEqual([]);
  });

  it('kept over a clash, saves both side by side without asking, and a screen reader hears what it is beside', async () => {
    const t = await opened();
    set(starts(), '14:00');
    await userEvent.type(field(), 'Call the bank{Enter}');
    expect(await screen.findByText('Saved to Inbox, 2pm to 2:30pm')).toBeVisible();
    expect(screen.getByText('Call the bank, beside Team sync.')).toHaveClass('sr');
    expect(await blocks(t.db)).toMatchObject([{ start: at('2026-12-01', 840), end: at('2026-12-01', 870) }]);
    expect(screen.queryByText(/Schedule both/)).toBeNull();
  });

  it('places it in a project chosen in Send to', async () => {
    const t = await opened();
    await userEvent.click(screen.getByRole('button', { name: 'Add details' }));
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Send to' }), 'Paint the fence');
    await userEvent.type(field(), 'Buy brushes');
    await userEvent.click(save());
    expect(await screen.findByText('Saved to Paint the fence, 3pm to 3:30pm')).toBeVisible();
    const [task] = await tasks(t.db);
    expect(task).toMatchObject({ kind: 'project', project_id: 'p1', title: 'Buy brushes' });
    expect(await blocks(t.db)).toMatchObject([{ task_id: task!.id, start: at('2026-12-01', 900) }]);
  });

  it('gives a one off its day and time of day, its block under the id set times use', async () => {
    const t = await opened();
    set(day(), '2026-12-02');
    set(starts(), '09:00');
    await userEvent.click(screen.getByRole('button', { name: 'Add details' }));
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Send to' }), 'One offs');
    await userEvent.type(field(), 'Renew passport');
    await userEvent.click(save());
    expect(await screen.findByText('Saved to One offs, Tomorrow, 9am to 9:30am')).toBeVisible();
    const [task] = await tasks(t.db);
    expect(task).toMatchObject({ kind: 'one_off', schedule: { type: 'once', from: '2026-12-02' }, next_due: '2026-12-02', time: 540, estimate_min: 30 });
    expect(await blocks(t.db)).toMatchObject([{ id: `due:${task!.id}:2026-12-02`, task_id: task!.id, start: at('2026-12-02', 540) }]);
  });

  it('Remove the day and time closes the row with focus where it was, and puts back the No estimate it changed, not a time chosen', async () => {
    await opened();
    removeRow().focus();
    await userEvent.click(removeRow());
    expect(screen.queryByLabelText('Starts at')).toBeNull();
    expect(addRow()).toHaveFocus();
    expect(slider()).toHaveAttribute('aria-valuetext', 'No estimate');
    await userEvent.click(addRow());
    await waitFor(() => expect(starts().value).toBe('15:00'));
    fireEvent.change(slider(), { target: { value: String(EST_STEPS.indexOf(45)) } });
    await userEvent.click(removeRow());
    expect(slider()).toHaveAttribute('aria-valuetext', '45m');
  });

  it('keeps Time at a quarter hour or more while the row is open, so the line and the slider agree', async () => {
    await opened();
    fireEvent.change(slider(), { target: { value: '0' } });
    await waitFor(() => expect(slider()).toHaveAttribute('aria-valuetext', '15m'));
    expect(screen.getByText('Today, 3pm to 3:15pm')).toBeVisible();
  });

  it('keeps the toast until the next tap when the block’s day isn’t on the screen behind, and lets it go for today', async () => {
    holdTimers();
    const t = await opened();
    set(day(), '2026-12-02');
    await userEvent.type(field(), 'Pick up the bike{Enter}');
    await screen.findByText(/^Saved to Inbox, Tomorrow/);
    await pass(6000);
    expect(screen.getByText(/^Saved to Inbox, Tomorrow/)).toBeVisible();
    expect(t.close).toHaveBeenCalled();
  });

  describe('a day and time found in the name', () => {
    it('is offered under the name, and Save without taking it saves the words with no block', async () => {
      const t = await open();
      await userEvent.type(field(), 'Dentist Thursday 3pm');
      expect(screen.getByText('Thu Dec 3, 3pm?')).toBeVisible();
      expect(screen.getByRole('button', { name: 'Add this day and time: Thu Dec 3, 3pm' })).toBeVisible();
      await userEvent.click(save());
      await waitFor(async () => expect(await tasks(t.db)).toMatchObject([{ title: 'Dentist Thursday 3pm' }]));
      expect(await blocks(t.db)).toEqual([]);
    });

    it('taken, opens the row on it and takes those words out of the name; Remove puts them back', async () => {
      await open();
      await userEvent.type(field(), 'Dentist Thursday 3pm');
      await userEvent.click(screen.getByRole('button', { name: /^Add this day and time/ }));
      await waitFor(() => expect(day().value).toBe('2026-12-03'));
      expect(starts().value).toBe('15:00');
      expect(field()).toHaveValue('Dentist');
      expect(screen.getByText('Thu Dec 3, 3pm to 3:30pm')).toBeVisible();
      expect(screen.queryByRole('button', { name: /^Add this day and time/ })).toBeNull();
      await userEvent.click(removeRow());
      expect(field()).toHaveValue('Dentist Thursday 3pm');
    });

    it('a day alone opens on that day’s first free time', async () => {
      await open();
      await userEvent.type(field(), 'Call mum on Friday');
      expect(screen.getByText('Fri Dec 4?')).toBeVisible();
      await userEvent.click(screen.getByRole('button', { name: 'Add this day and time: Fri Dec 4' }));
      await waitFor(() => expect(day().value).toBe('2026-12-04'));
      expect(starts().value).toBe('07:00');
      expect(field()).toHaveValue('Call mum');
    });

    it('offers nothing for words it doesn’t know', async () => {
      await open();
      await userEvent.type(field(), 'Call the bank at 2');
      expect(screen.queryByRole('button', { name: /^Add this day and time/ })).toBeNull();
    });
  });
});

describe('Capture with a day and time, in the app', () => {
  it('opens with the row closed every time, also after a capture that used it', async () => {
    await renderApp({ layout: 'phone', now: NOW, zone: ZONE, seed });
    const capture = async () => {
      await userEvent.click(await screen.findByRole('button', { name: 'Capture a task' }));
      return screen.findByRole('combobox', { name: 'Capture to Inbox' });
    };
    await userEvent.type(await capture(), 'Call the bank');
    await userEvent.click(addRow());
    await waitFor(() => expect(starts().value).toBe('15:00'));
    await userEvent.click(save());
    await screen.findByText('Saved to Inbox, 3pm to 3:30pm');
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Capture' })).toBeNull());
    await capture();
    expect(screen.queryByLabelText('Starts at')).toBeNull();
    expect(addRow()).toBeVisible();
  });
});
