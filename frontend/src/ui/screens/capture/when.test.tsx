import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { localToInstant } from '../../../core/dates';
import { listRecords } from '../../../core/records';
import type { Writer } from '../../../core/records';
import { holdTimers, pass, renderApp, renderScreen, sendTo } from '../../app/testing';
import { EST_STEPS } from '../../components/EstimateSlider';

// Capture's own day and time: it opens with neither, Add day shows Day and, once a day is chosen, Add time shows Starts
// at, a line says when the block will be and what it overlaps, and Save places it as a hold does, with Undo. A day alone
// saves with the task and places nothing, and Time's Time range saves a time range on it. A set
// time's end, shown by Add end time, is its start and Time estimate together, so Ends at and the slider move each other.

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
  await w.create(
    'calendar',
    {
      connected: true,
      events: [
        { id: 'e1', calendar: 'primary', title: 'Team sync', start: '2026-12-01T20:00:00Z', end: '2026-12-01T21:00:00Z' },
        { id: 'e2', calendar: 'primary', title: 'Planning review', start: '2026-12-08T20:00:00Z', end: '2026-12-08T21:00:00Z' },
      ],
    },
    'calendar',
  );
}
/** With a task you have, Call the plumber, which Capture's search lists as Call is typed. */
async function seedMatch(w: Writer) {
  await seed(w);
  await w.create('task', { kind: 'inbox', title: 'Call the plumber' }, 'i1');
}

const tasks = (db: Parameters<typeof listRecords>[0]) => listRecords(db, 'task');
const blocks = (db: Parameters<typeof listRecords>[0]) => listRecords(db, 'time_block');
const field = () => screen.getByRole('combobox', { name: /^Capture to/ });
const day = () => screen.getByLabelText<HTMLInputElement>('Day');
const starts = () => screen.getByLabelText<HTMLInputElement>('Starts at');
const timeChoice = () => screen.getByRole('group', { name: 'Time' });
/** One of Time's two choices, as a button in the group. */
const kind = (name: 'Time range' | 'Set time') => within(timeChoice()).getByRole('button', { name });
const chosen = () => within(timeChoice()).getByRole('button', { pressed: true }).textContent;
const ends = () => screen.getByLabelText<HTMLInputElement>('Ends at');
const startTime = () => screen.getByLabelText<HTMLInputElement>('Start time');
const endTime = () => screen.getByLabelText<HTMLInputElement>('End time');
const slider = () => screen.getByRole('slider', { name: 'Time estimate' });
const addEnd = () => screen.getByRole('button', { name: 'Add end time' });
const deadline = () => screen.getByLabelText<HTMLInputElement>('Deadline');
const addDeadline = () => screen.getByRole('button', { name: 'Add deadline' });
const addDay = () => screen.getByRole('button', { name: 'Add day' });
const addTime = () => screen.getByRole('button', { name: 'Add time' });
const clearDay = () => screen.getByRole('button', { name: 'Clear day' });
const clearTime = () => screen.getByRole('button', { name: 'Clear time' });
const save = () => screen.getByRole('button', { name: 'Save to Inbox' });
/** The hidden line a screen reader hears the row through, beside desktop's visible "Saved". */
const said = () => within(screen.getByRole('dialog', { name: 'Capture' })).getAllByRole('status').find((s) => s.classList.contains('sr'))!;
/** A field typed in or turned, then left: React hears the value, and the row settles it as focus leaves. */
const set = (input: HTMLInputElement, value: string) => {
  fireEvent.change(input, { target: { value } });
  fireEvent.focusOut(input);
};
/** What a screen reader hears of the list and the name, beside the row's own status line. */
const heard = () => screen.getByRole('dialog', { name: 'Capture' }).querySelector<HTMLElement>('.sr[aria-live="polite"]')!;
/** The description each control had at the moment it took focus, as a screen reader reads it then. */
function descriptionsOnFocus() {
  const seen: string[] = [];
  const onFocus = (e: FocusEvent) => {
    const ids = (e.target as HTMLElement).getAttribute('aria-describedby')?.split(' ') ?? [];
    seen.push(ids.map((id) => document.getElementById(id)?.textContent ?? '').join(' '));
  };
  document.addEventListener('focusin', onFocus);
  return seen;
}

describe.each(['desktop', 'phone'] as const)('Capture with a day and time, on %s', (layout) => {
  const open = async (withSeed = seed) => {
    const close = vi.fn();
    const t = await renderScreen('capture', { layout, seed: withSeed, presentation: 'overlay', close, now: NOW, zone: ZONE });
    await screen.findByRole('combobox', { name: 'Capture to Inbox' });
    return { ...t, close };
  };
  /** What takes focus for a day: on desktop the button that opens the calendar, and on phone the date itself. */
  const dayField = (label: 'Day' | 'Deadline' = 'Day') => (layout === 'desktop' ? screen.getByRole('button', { name: new RegExp(`^${label}, `) }) : screen.getByLabelText(label));
  /** The day in words, as both show it. */
  const dayWords = (label: 'Day' | 'Deadline' = 'Day') => screen.getByLabelText(label).closest('.daybox')!.querySelector('.pickvalue')!.textContent;
  /** Today at 3pm, as a person gives it: Add day, the day, Add time, the time. */
  const opened = async () => {
    const t = await open();
    await userEvent.click(addDay());
    set(day(), '2026-12-01');
    await userEvent.click(addTime());
    set(starts(), '15:00');
    return t;
  };

  it('opens with no day and no time: only Add day shows, after Add details', async () => {
    await open();
    expect(screen.queryByLabelText('Day')).toBeNull();
    expect(screen.queryByLabelText('Starts at')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Add time' })).toBeNull();
    const actions = screen.getAllByRole('button').map((b) => b.textContent);
    expect(actions.indexOf('Add day')).toBe(actions.indexOf('Add details') + 1);
  });

  it('opened for a day, it opens on that day with no time, ready for the name, and saves there with nothing placed', async () => {
    holdTimers();
    const t = await renderScreen('capture', { layout, seed, presentation: 'overlay', params: { day: '2026-12-02' }, now: NOW, zone: ZONE });
    expect(await screen.findByRole('combobox', { name: 'Capture to Inbox' })).toHaveFocus();
    expect(day().value).toBe('2026-12-02');
    expect(screen.queryByLabelText('Starts at')).toBeNull();
    expect(addTime()).toBeVisible();
    await userEvent.type(field(), 'Fried rice{Enter}');
    expect(await screen.findByText('Saved to Inbox, tomorrow')).toBeVisible();
    expect(await tasks(t.db)).toEqual([expect.objectContaining({ kind: 'inbox', title: 'Fried rice', next_due: '2026-12-02' })]);
    expect(await blocks(t.db)).toEqual([]);
    // What opened it is still there, so focus is left to go back to it rather than taken to Undo, which stays all the same.
    await pass(6000);
    expect(screen.getByRole('button', { name: 'Undo' })).not.toHaveFocus();
  });

  it('a day picked from the calendar on desktop gives focus back to the name, saying it, so Enter saves', async () => {
    if (layout === 'phone') return;
    const t = await open();
    await userEvent.type(field(), 'Call mum');
    await userEvent.click(addDay());
    // As the calendar's arrows move, then as Enter picks one there.
    fireEvent.input(day(), { target: { value: '2026-12-02' } });
    expect(dayWords()).toBe('Tomorrow');
    expect(field()).not.toHaveFocus();
    fireEvent(day(), new Event('change', { bubbles: true }));
    expect(field()).toHaveFocus();
    await waitFor(() => expect(heard()).toHaveTextContent('Day, Tomorrow.'), { timeout: 2000 });
    await userEvent.keyboard('{Enter}');
    expect(await screen.findByText('Saved to Inbox, tomorrow')).toBeVisible();
    expect(await tasks(t.db)).toMatchObject([{ title: 'Call mum' }]);
  });

  it('Add day shows Day, empty and focused, with Clear day, and Add time once a day is chosen', async () => {
    await open();
    await userEvent.click(addDay());
    expect(day().value).toBe('');
    await waitFor(() => expect(dayField()).toHaveFocus());
    expect(dayWords()).toBe('Choose a day');
    expect(clearDay()).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Add day' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Add time' })).toBeNull();
    expect(screen.queryByLabelText('Starts at')).toBeNull();
    expect(slider()).toHaveAttribute('aria-valuetext', 'No estimate');
    // Nothing to say of a day not chosen yet.
    expect(screen.queryByText(/No day|Save won/)).toBeNull();
    set(day(), '2026-12-02');
    expect(addTime()).toBeVisible();
    expect(screen.queryByLabelText('Starts at')).toBeNull();
  });

  it('Add time shows Starts at, empty and focused, with Clear time, No estimate becoming 30m, and a start says when the block will be', async () => {
    await open();
    await userEvent.click(addDay());
    set(day(), '2026-12-01');
    await userEvent.click(addTime());
    expect(starts().value).toBe('');
    await waitFor(() => expect(starts()).toHaveFocus());
    expect(clearTime()).toBeVisible();
    expect(slider()).toHaveAttribute('aria-valuetext', '30m');
    // No end until there's a start for it to follow.
    expect(screen.queryByRole('button', { name: 'Add end time' })).toBeNull();
    expect(screen.queryByText(/^Today,|Save won/)).toBeNull();
    set(starts(), '15:00');
    expect(screen.getByText('Today, 3pm to 3:30pm')).toBeVisible();
    await userEvent.click(addEnd());
    expect(ends().value).toBe('15:30');
    expect(screen.queryByText(/Overlaps/)).toBeNull();
  });

  it('a day alone saves the task with that day and no block, the toast saying the day, with Undo', async () => {
    const t = await open();
    await userEvent.click(addDay());
    set(day(), '2026-12-03');
    await userEvent.type(field(), 'Call the bank');
    await userEvent.click(save());
    expect(await screen.findByText('Saved to Inbox, Thu Dec 3')).toBeVisible();
    const [task] = await tasks(t.db);
    expect(task).toMatchObject({ kind: 'inbox', title: 'Call the bank', schedule: { type: 'once', from: '2026-12-03' }, next_due: '2026-12-03', estimate_min: null });
    expect(await blocks(t.db)).toEqual([]);
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(async () => expect(await tasks(t.db)).toEqual([]));
  });

  it('Add day with no day chosen saves the task as ever, with no day', async () => {
    const t = await open();
    await userEvent.click(addDay());
    await userEvent.type(field(), 'Call the bank');
    await userEvent.click(save());
    await waitFor(async () => expect(await tasks(t.db)).toMatchObject([{ kind: 'inbox', title: 'Call the bank' }]));
    expect((await tasks(t.db))[0]!.schedule ?? null).toBeNull();
    expect(await blocks(t.db)).toEqual([]);
  });

  it('Clear time takes the time away, with focus on Add time and No estimate back; Clear day takes both, with focus on Add day', async () => {
    await opened();
    await userEvent.click(clearTime());
    expect(screen.queryByLabelText('Starts at')).toBeNull();
    expect(screen.queryByText(/^Today,/)).toBeNull();
    await waitFor(() => expect(addTime()).toHaveFocus());
    expect(slider()).toHaveAttribute('aria-valuetext', 'No estimate');
    expect(day().value).toBe('2026-12-01');
    await userEvent.click(addTime());
    set(starts(), '15:00');
    await userEvent.click(clearDay());
    expect(screen.queryByLabelText('Day')).toBeNull();
    expect(screen.queryByLabelText('Starts at')).toBeNull();
    await waitFor(() => expect(addDay()).toHaveFocus());
    expect(slider()).toHaveAttribute('aria-valuetext', 'No estimate');
  });

  it('follows Day, Starts at and Time, Time setting the end', async () => {
    await opened();
    set(day(), '2026-12-02');
    set(starts(), '09:00');
    expect(screen.getByText('Tomorrow, 9am to 9:30am')).toBeVisible();
    fireEvent.change(slider(), { target: { value: String(EST_STEPS.indexOf(60)) } });
    expect(screen.getByText('Tomorrow, 9am to 10am')).toBeVisible();
  });

  it('warns of a clash and offers Next free time, which moves Starts at there and puts focus on it, or on phone on the line', async () => {
    await opened();
    set(starts(), '14:00');
    expect(screen.getByText('Today, 2pm to 2:30pm')).toBeVisible();
    expect(screen.getByText('Overlaps Team sync by 30m.')).toBeVisible();
    expect(save()).toHaveAccessibleDescription('Today, 2pm to 2:30pm Overlaps Team sync by 30m.');
    expect(starts()).toHaveAccessibleDescription('Today, 2pm to 2:30pm Overlaps Team sync by 30m.');
    await userEvent.click(screen.getByRole('button', { name: 'Next free time, 3pm' }));
    expect(starts().value).toBe('15:00');
    // On phone, focus on the time field from a tap could open its wheel over the sheet, so it goes to the line.
    if (layout === 'desktop') expect(starts()).toHaveFocus();
    else expect(screen.getByText('Today, 3pm to 3:30pm').closest('p')).toHaveFocus();
    expect(screen.queryByText(/Overlaps/)).toBeNull();
  });

  it('a day and time taken while typing stays in the name, and its line is said with any clash', async () => {
    await open();
    await userEvent.type(field(), 'Call the bank at 2');
    await userEvent.click(await screen.findByRole('button', { name: 'Add this day and time: Today, 2pm' }));
    await waitFor(() => expect(starts().value).toBe('14:00'));
    expect(field()).toHaveValue('Call the bank');
    // The row's own status line, beside the one that says the name changed.
    await waitFor(() => expect(document.querySelector('.sr[role="status"]')).toHaveTextContent('Today, 2pm to 2:30pm. Overlaps Team sync by 30m.'));
    await waitFor(() => expect(heard()).toHaveTextContent('Today, 2pm added. Name changed to Call the bank.'), { timeout: 2000 });
    expect(field()).toHaveFocus();
  });

  it('a clash already there as the row opens is in what focus reads once the name doesn’t have it, on the phone’s line as on Starts at', async () => {
    await open();
    const seen = descriptionsOnFocus();
    await userEvent.type(field(), 'Call the bank at 2');
    // From the keyboard, or on a phone with its keyboard closed.
    const offer = await screen.findByRole('button', { name: 'Add this day and time: Today, 2pm' });
    act(() => offer.focus());
    await userEvent.keyboard('{Enter}');
    const focused = layout === 'desktop' ? starts : () => screen.getByText('Today, 2pm to 2:30pm').closest('p')!;
    await waitFor(() => expect(focused()).toHaveFocus());
    expect(seen.at(-1)).toContain('Overlaps Team sync by 30m.');
    expect(focused()).toHaveAccessibleDescription(layout === 'desktop' ? 'Today, 2pm to 2:30pm Overlaps Team sync by 30m.' : 'Overlaps Team sync by 30m.');
  });

  it('says a clash on a day in another week once that week is read', async () => {
    await opened();
    set(starts(), '14:00');
    await waitFor(() => expect(said()).toHaveTextContent('Overlaps Team sync by 30m.'));
    set(day(), '2026-12-08');
    await waitFor(() => expect(said()).toHaveTextContent('Tue Dec 8, 2pm to 2:30pm. Overlaps Planning review by 30m.'));
  });

  it('while a field is typed in, keeps what is typed and the line follows; leaving it writes back what gets placed', async () => {
    await opened();
    // As Chromium sends each part of a date or time typed: nothing written back until the field is left.
    fireEvent.change(day(), { target: { value: '2026-12-02' } });
    fireEvent.change(starts(), { target: { value: '09:07' } });
    expect(starts().value).toBe('09:07');
    expect(screen.getByText('Tomorrow, 9am to 9:30am')).toBeVisible();
    // The phone's picker turns through days gone by before it's left; desktop's calendar offers none.
    if (layout === 'phone') {
      fireEvent.change(day(), { target: { value: '2026-01-02' } });
      expect(day().value).toBe('2026-01-02');
    }
    fireEvent.change(day(), { target: { value: '2027-01-05' } });
    expect(dayWords()).toMatch(/^Tue Jan 5/);
    fireEvent.focusOut(day());
    expect(day().value).toBe('2027-01-05');
    fireEvent.focusOut(starts());
    expect(starts().value).toBe('09:00');
    expect(screen.getByText(/^Tue Jan 5.*, 9am to 9:30am$/)).toBeVisible();
  });

  it('a screen reader hears the line through one status line, empty as Day and Starts at are added and filled once a start is set', async () => {
    await open();
    await userEvent.click(addDay());
    expect(said()).toBeEmptyDOMElement();
    set(day(), '2026-12-01');
    await userEvent.click(addTime());
    expect(said()).toBeEmptyDOMElement();
    set(starts(), '14:00');
    await waitFor(() => expect(said()).toHaveTextContent('Today, 2pm to 2:30pm. Overlaps Team sync by 30m.'));
  });

  it('writes what gets placed back into the fields, says why when more than rounding happened, and an emptied Starts at saves the day alone', async () => {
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
    expect(screen.queryByText(/Save won|Moved/)).toBeNull();
    expect(screen.queryByText(/^Today,/)).toBeNull();
    await userEvent.type(field(), 'Call the bank');
    await userEvent.click(save());
    await waitFor(async () => expect(await tasks(t.db)).toMatchObject([{ kind: 'inbox', title: 'Call the bank', next_due: '2026-12-01' }]));
    expect(await blocks(t.db)).toEqual([]);
  });

  describe('Time', () => {
    it('opens on Set time once Add time is pressed, offers Time range and Set time, and goes back to the time it had', async () => {
      await opened();
      expect(chosen()).toBe('Set time');
      expect(within(timeChoice()).getAllByRole('button').map((o) => o.textContent)).toEqual(['Time range', 'Set time']);
      await userEvent.click(kind('Time range'));
      await userEvent.click(kind('Set time'));
      expect(starts().value).toBe('15:00');
      expect(slider()).toHaveAttribute('aria-valuetext', '30m');
      expect(screen.getByText('Today, 3pm to 3:30pm')).toBeVisible();
    });

    it('is one time, Starts at, labelled on screen, until Add end time, which waits for a start and shows Ends at', async () => {
      await open();
      await userEvent.click(addDay());
      set(day(), '2026-12-01');
      await userEvent.click(addTime());
      // Its label is on screen, as a range's "to" isn't: a set time reads as one time, a range as two.
      expect(screen.getByText('Starts at', { selector: 'label' })).not.toHaveClass('sr');
      expect(screen.queryByLabelText('Ends at')).toBeNull();
      expect(screen.queryByRole('button', { name: 'Add end time' })).toBeNull();
      set(starts(), '15:00');
      await userEvent.click(addEnd());
      expect(ends()).toHaveFocus();
      expect(screen.getByText('Ends at', { selector: 'label' })).not.toHaveClass('sr');
      expect(screen.queryByRole('button', { name: 'Add end time' })).toBeNull();
      // Its step is the estimate's 5 minutes, so an end the slider gives, such as 3:50pm, is one the field takes as valid.
      fireEvent.change(slider(), { target: { value: String(EST_STEPS.indexOf(50)) } });
      expect(ends().value).toBe('15:50');
      expect(ends()).toHaveAttribute('step', '300');
      expect(ends().validity.valid).toBe(true);
      expect(ends()).toHaveAttribute('min', '15:00');
      await userEvent.click(kind('Time range'));
      expect(screen.queryByText('Starts at', { selector: 'label:not(.sr)' })).toBeNull();
      expect(screen.getByText('Start time', { selector: 'label' })).toHaveClass('sr');
    });

    it('ends a set time at its start and Time estimate: the slider moves Ends at, Ends at moves the slider, and a new start keeps the length', async () => {
      await opened();
      await userEvent.click(addEnd());
      expect(ends().value).toBe('15:30');
      // The length beside Ends at, where an end typed changes it, as Time estimate may be off screen.
      expect(ends()).toHaveAccessibleDescription(/^30m( |$)/);
      fireEvent.change(slider(), { target: { value: String(EST_STEPS.indexOf(60)) } });
      expect(ends().value).toBe('16:00');
      set(ends(), '17:00');
      expect(slider()).toHaveAttribute('aria-valuetext', '2h');
      expect(ends()).toHaveAccessibleDescription(/^2h( |$)/);
      expect(screen.getByText('Today, 3pm to 5pm')).toBeVisible();
      set(starts(), '16:00');
      expect(ends().value).toBe('18:00');
      expect(slider()).toHaveAttribute('aria-valuetext', '2h');
      expect(screen.getByText('Today, 4pm to 6pm')).toBeVisible();
    });

    it('keeps an Ends at typed part by part, rounds it to 5 minutes, puts back one not after the start once left, and goes back to Add end time emptied', async () => {
      await opened();
      await userEvent.click(addEnd());
      // As Chromium sends a time half typed: nothing until it's whole, and nothing written over it.
      fireEvent.change(ends(), { target: { value: '' } });
      expect(ends().value).toBe('');
      expect(slider()).toHaveAttribute('aria-valuetext', '30m');
      fireEvent.change(ends(), { target: { value: '16:43' } });
      expect(ends().value).toBe('16:43');
      expect(slider()).toHaveAttribute('aria-valuetext', '1h 45m');
      fireEvent.focusOut(ends());
      expect(ends().value).toBe('16:45');
      set(ends(), '14:00');
      expect(ends().value).toBe('16:45');
      // Emptied, the end goes, and Add end time comes back: the estimate, and so the block, stay as they were.
      set(ends(), '');
      expect(screen.queryByLabelText('Ends at')).toBeNull();
      expect(addEnd()).toBeVisible();
      expect(slider()).toHaveAttribute('aria-valuetext', '1h 45m');
      expect(screen.getByText('Today, 3pm to 4:45pm')).toBeVisible();
      await userEvent.click(addEnd());
      expect(ends().value).toBe('16:45');
    });

    it('waits for Add time: with a day alone there is no Time to choose', async () => {
      await open();
      await userEvent.click(addDay());
      set(day(), '2026-12-04');
      expect(screen.queryByRole('group', { name: 'Time' })).toBeNull();
      await userEvent.click(addTime());
      await userEvent.click(clearTime());
      expect(screen.queryByRole('group', { name: 'Time' })).toBeNull();
    });

    it('Time range starts on the block’s hours and saves a time range on the day, with no block', async () => {
      const t = await opened();
      await userEvent.click(kind('Time range'));
      expect(screen.queryByLabelText('Starts at')).toBeNull();
      expect([startTime().value, endTime().value]).toEqual(['15:00', '15:30']);
      expect(screen.getByText('Today, between 3pm and 3:30pm')).toBeVisible();
      // The 30m was only the block's length, so No estimate comes back.
      expect(slider()).toHaveAttribute('aria-valuetext', 'No estimate');
      set(endTime(), '17:00');
      expect(screen.getByText('Today, between 3pm and 5pm')).toBeVisible();
      await userEvent.type(field(), 'Pick up the parcel');
      await userEvent.click(save());
      expect(await screen.findByText('Saved to Inbox, today, between 3pm and 5pm')).toBeVisible();
      const [task] = await tasks(t.db);
      expect(task).toMatchObject({ kind: 'inbox', schedule: { type: 'once', from: '2026-12-01' }, between_from: 900, between_to: 1020 });
      expect(task!.time ?? null).toBeNull();
      expect(await blocks(t.db)).toEqual([]);
    });

    it('one end alone reads as before or after, and both emptied is the day alone', async () => {
      const t = await opened();
      await userEvent.click(kind('Time range'));
      set(startTime(), '');
      expect(screen.getByText('Today, before 3:30pm')).toBeVisible();
      set(startTime(), '14:00');
      set(endTime(), '');
      expect(screen.getByText('Today, after 2pm')).toBeVisible();
      set(startTime(), '');
      // The line goes; the status line a screen reader hears it through is apart from it.
      expect(screen.queryByText(/^Today,/, { ignore: '.sr, script, style' })).toBeNull();
      await userEvent.type(field(), 'Pick up the parcel');
      await userEvent.click(save());
      expect(await screen.findByText('Saved to Inbox, today')).toBeVisible();
      const [task] = await tasks(t.db);
      expect([task!.between_from, task!.between_to].map((v) => v ?? null)).toEqual([null, null]);
    });

    it('an end before the start is said under the fields, and Save waits with focus on End time', async () => {
      const t = await opened();
      await userEvent.click(kind('Time range'));
      set(endTime(), '14:00');
      expect(screen.getByText('The end time must be after the start time.')).toBeVisible();
      expect(save()).toHaveAccessibleDescription('The end time must be after the start time.');
      await userEvent.type(field(), 'Pick up the parcel');
      await userEvent.click(save());
      expect(endTime()).toHaveFocus();
      expect(await tasks(t.db)).toEqual([]);
    });

    it('Clear time takes a range away too', async () => {
      await opened();
      await userEvent.click(kind('Time range'));
      await userEvent.click(clearTime());
      expect(screen.queryByLabelText('Start time')).toBeNull();
      expect(screen.queryByText(/between/)).toBeNull();
      await waitFor(() => expect(addTime()).toHaveFocus());
    });

    it('gives a one off its day with no time of day', async () => {
      const t = await open();
      await userEvent.click(addDay());
      set(day(), '2026-12-02');
      await userEvent.click(screen.getByRole('button', { name: 'Add details' }));
      await sendTo('One offs');
      await userEvent.type(field(), 'Renew passport');
      await userEvent.click(screen.getByRole('button', { name: 'Add task' }));
      expect(await screen.findByText('Saved to One offs, tomorrow')).toBeVisible();
      const [task] = await tasks(t.db);
      expect(task).toMatchObject({ kind: 'one_off', schedule: { type: 'once', from: '2026-12-02' }, next_due: '2026-12-02' });
      expect(task!.time ?? null).toBeNull();
      expect(await blocks(t.db)).toEqual([]);
    });

    it('a deadline is a field of its own, with no day, a day, a time that places a block, or a range', async () => {
      const t = await open();
      expect(screen.queryByLabelText('Deadline')).toBeNull();
      await userEvent.click(addDeadline());
      expect(dayField('Deadline')).toHaveFocus();
      set(deadline(), '2026-12-04');
      expect(dayWords('Deadline')).toBe('Fri Dec 4');
      expect(screen.getByText('Due Fri Dec 4')).toBeVisible();
      await userEvent.type(field(), 'Renew the car insurance');
      await userEvent.click(save());
      expect(await screen.findByText('Saved to Inbox, due Fri Dec 4')).toBeVisible();
      const [task] = await tasks(t.db);
      expect(task).toMatchObject({ kind: 'inbox', schedule: { type: 'once', from: '2026-12-04' }, next_due: '2026-12-04', deadline: true });
      expect(task!.planned_for ?? null).toBeNull();
      expect(await blocks(t.db)).toEqual([]);
    });

    it('saves a day and a deadline apart, a one off with its start planned for it and its block placed', async () => {
      const t = await open();
      await userEvent.click(addDay());
      set(day(), '2026-12-02');
      await userEvent.click(addDeadline());
      set(deadline(), '2026-12-04');
      await userEvent.click(addTime());
      set(starts(), '15:00');
      expect(screen.getByText('Tomorrow, 3pm to 3:30pm, due Fri Dec 4')).toBeVisible();
      await userEvent.click(screen.getByRole('button', { name: 'Add details' }));
      await sendTo('One offs');
      await userEvent.type(field(), 'Renew passport');
      await userEvent.click(screen.getByRole('button', { name: 'Add task' }));
      expect(await screen.findByText('Saved to One offs, Tomorrow, 3pm to 3:30pm, due Fri Dec 4')).toBeVisible();
      const [task] = await tasks(t.db);
      expect(task).toMatchObject({ kind: 'one_off', next_due: '2026-12-04', deadline: true, planned_for: { from: '2026-12-02', time: 900 } });
      expect(task!.time ?? null).toBeNull();
      expect((await blocks(t.db)).map((b) => b.id)).toEqual([`due:${task!.id}:2026-12-02`]);
    });

    it('takes a day and then a deadline from the name, and puts each one’s words back as it is cleared', async () => {
      await open();
      await userEvent.type(field(), 'Call Sam tomorrow 3pm');
      await userEvent.click(await screen.findByRole('button', { name: /^Add this day and time: / }));
      await waitFor(() => expect(field()).toHaveValue('Call Sam'));
      await userEvent.type(field(), ' by Friday');
      await userEvent.click(await screen.findByRole('button', { name: /^Add this deadline: / }));
      await waitFor(() => expect(deadline()).toHaveValue('2026-12-04'));
      await userEvent.click(clearDay());
      expect(field()).toHaveValue('Call Sam tomorrow 3pm');
    });

    it('goes to the name when Clear deadline brings its offer back in place of Add deadline', async () => {
      await open();
      await userEvent.type(field(), 'Renew the car insurance by Friday');
      await userEvent.click(await screen.findByRole('button', { name: 'Add this deadline: Due Fri Dec 4' }));
      await waitFor(() => expect(deadline()).toHaveValue('2026-12-04'));
      await userEvent.click(screen.getByRole('button', { name: 'Clear deadline' }));
      await waitFor(() => expect(field()).toHaveFocus());
    });

    it('warns of a day after the deadline and saves it, and Clear day leaves the deadline', async () => {
      const t = await open();
      await userEvent.click(addDay());
      set(day(), '2026-12-05');
      await userEvent.click(addDeadline());
      set(deadline(), '2026-12-04');
      expect(dayField('Deadline')).toHaveAccessibleDescription('Planned after its deadline (Dec 4)');
      await userEvent.click(clearDay());
      expect(deadline()).toHaveValue('2026-12-04');
      await userEvent.click(screen.getByRole('button', { name: 'Clear deadline' }));
      expect(addDeadline()).toHaveFocus();
      expect(addDay()).toBeVisible();
      expect(await tasks(t.db)).toEqual([]);
    });

    it('a day gone by moves to today once the field is left', async () => {
      await open();
      await userEvent.click(addDay());
      set(day(), '2026-11-30');
      expect(day().value).toBe('2026-12-01');
      expect(screen.getByText('Moved to today, the earliest day.')).toBeVisible();
    });
  });

  it('Save makes the task and places its block, closes, says when in a toast with Undo focused, and Undo leaves nothing', async () => {
    const t = await opened();
    set(day(), '2026-12-02');
    set(starts(), '09:00');
    await userEvent.type(field(), 'Pick up the bike');
    await userEvent.click(save());
    expect(await screen.findByText('Saved to Inbox, Tomorrow, 9am to 9:30am')).toBeVisible();
    // Focus on Undo reads what was placed, and the task's name, which the toast doesn't show.
    expect(screen.getByRole('button', { name: 'Undo' })).toHaveAccessibleDescription('Saved to Inbox, Tomorrow, 9am to 9:30am. Pick up the bike.');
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
    expect(screen.getByRole('button', { name: 'Undo' })).toHaveAccessibleDescription('Saved to Inbox, 2pm to 2:30pm. Call the bank, beside Team sync.');
    expect(await blocks(t.db)).toMatchObject([{ start: at('2026-12-01', 840), end: at('2026-12-01', 870) }]);
    expect(screen.queryByText(/Schedule both/)).toBeNull();
  });

  it('places it in a project chosen in Send to', async () => {
    const t = await opened();
    await userEvent.click(screen.getByRole('button', { name: 'Add details' }));
    await sendTo('Paint the fence');
    await userEvent.type(field(), 'Buy brushes');
    await userEvent.click(screen.getByRole('button', { name: 'Add task' }));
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
    await sendTo('One offs');
    await userEvent.type(field(), 'Renew passport');
    await userEvent.click(screen.getByRole('button', { name: 'Add task' }));
    expect(await screen.findByText('Saved to One offs, Tomorrow, 9am to 9:30am')).toBeVisible();
    const [task] = await tasks(t.db);
    expect(task).toMatchObject({ kind: 'one_off', schedule: { type: 'once', from: '2026-12-02' }, next_due: '2026-12-02', time: 540, estimate_min: 30 });
    expect(await blocks(t.db)).toMatchObject([{ id: `due:${task!.id}:2026-12-02`, task_id: task!.id, start: at('2026-12-02', 540) }]);
  });

  it('Clear day puts back the No estimate Add time changed, not a time chosen since', async () => {
    await opened();
    fireEvent.change(slider(), { target: { value: String(EST_STEPS.indexOf(45)) } });
    await userEvent.click(clearDay());
    expect(slider()).toHaveAttribute('aria-valuetext', '45m');
  });

  it('keeps Time at a quarter hour or more while the row is open, so the line and the slider agree', async () => {
    await opened();
    fireEvent.change(slider(), { target: { value: '0' } });
    await waitFor(() => expect(slider()).toHaveAttribute('aria-valuetext', '15m'));
    expect(screen.getByText('Today, 3pm to 3:15pm')).toBeVisible();
  });

  it('keeps the toast while Undo has the focus Save gave it, so a block placed out of sight isn’t missed', async () => {
    holdTimers();
    const t = await opened();
    set(day(), '2026-12-02');
    await userEvent.type(field(), 'Pick up the bike{Enter}');
    await screen.findByText(/^Saved to Inbox, Tomorrow/);
    await pass(6000);
    expect(screen.getByText(/^Saved to Inbox, Tomorrow/)).toBeVisible();
    expect(screen.getByRole('button', { name: 'Undo' })).toHaveFocus();
    expect(t.close).toHaveBeenCalled();
  });

  it('closes the list of tasks you have on Add day, so the day and Time sit under the name, and opens it again on Clear day', async () => {
    await open(seedMatch);
    await userEvent.type(field(), 'Call the');
    await screen.findByRole('listbox');
    await userEvent.click(addDay());
    expect(screen.queryByRole('listbox')).toBeNull();
    // Time is back under the name on phone too, where the list had put it in Add details.
    expect(slider()).toBeVisible();
    set(day(), '2026-12-01');
    await userEvent.click(addTime());
    set(starts(), '15:00');
    expect(screen.getByText('Today, 3pm to 3:30pm')).toBeVisible();
    await userEvent.click(clearDay());
    await screen.findByRole('listbox');
  });

  describe('a day and time found in the name', () => {
    it('is offered under the name as soon as it is typed, and Save without taking it saves the words with no block', async () => {
      const t = await open();
      await userEvent.type(field(), 'Dentist Thursday 3pm');
      expect(screen.getByText('Thu Dec 3, 3pm?')).toBeVisible();
      expect(screen.getByRole('button', { name: 'Add this day and time: Thu Dec 3, 3pm' })).toBeVisible();
      // Add day waits while the offer shows.
      expect(screen.queryByRole('button', { name: 'Add day' })).toBeNull();
      await userEvent.click(save());
      await waitFor(async () => expect(await tasks(t.db)).toMatchObject([{ title: 'Dentist Thursday 3pm' }]));
      expect(await blocks(t.db)).toEqual([]);
    });

    it('has a dismiss button that hides it while the name holds those words, focus back in the name', async () => {
      const t = await open();
      await userEvent.type(field(), 'Dentist Thursday 3pm');
      await userEvent.click(await screen.findByRole('button', { name: "Don't offer Thu Dec 3, 3pm again" }));
      expect(field()).toHaveFocus();
      expect(screen.queryByRole('button', { name: /^Add this day and time/ })).toBeNull();
      // Another day and time in the name is offered.
      await userEvent.clear(field());
      await userEvent.type(field(), 'Dentist Friday 4pm');
      expect(await screen.findByRole('button', { name: 'Add this day and time: Fri Dec 4, 4pm' })).toBeVisible();
      await userEvent.click(save());
      await waitFor(async () => expect(await tasks(t.db)).toMatchObject([{ title: 'Dentist Friday 4pm' }]));
      expect(await blocks(t.db)).toEqual([]);
    });

    it('follows each key, with nothing offered for a time half typed', async () => {
      await open();
      await userEvent.type(field(), 'Meet 9:30');
      expect(screen.getByText('Tomorrow, 9:30am?')).toBeVisible();
      await userEvent.type(field(), 'p');
      expect(screen.queryByRole('button', { name: /^Add this day and time/ })).toBeNull();
      await userEvent.type(field(), 'm');
      expect(screen.getByText('Today, 9:30pm?')).toBeVisible();
    });

    it('taken, fills Day and Starts at with it and takes those words out of the name, saying so; Clear day puts them back', async () => {
      await open();
      await userEvent.type(field(), 'Dentist Thursday 3pm');
      await userEvent.click(await screen.findByRole('button', { name: /^Add this day and time/ }));
      await waitFor(() => expect(day().value).toBe('2026-12-03'));
      expect(starts().value).toBe('15:00');
      expect(field()).toHaveValue('Dentist');
      expect(screen.getByText('Thu Dec 3, 3pm to 3:30pm')).toBeVisible();
      expect(screen.queryByRole('button', { name: /^Add this day and time/ })).toBeNull();
      await waitFor(() => expect(heard()).toHaveTextContent('Name changed to Dentist.'));
      await userEvent.click(clearDay());
      expect(field()).toHaveValue('Dentist Thursday 3pm');
      await waitFor(() => expect(heard()).toHaveTextContent('Day and time removed. Name changed to Dentist Thursday 3pm.'));
    });

    it('Clear day puts the words back after the name has been added to', async () => {
      await open();
      await userEvent.type(field(), 'Dentist Thursday 3pm');
      await userEvent.click(await screen.findByRole('button', { name: /^Add this day and time/ }));
      await waitFor(() => expect(field()).toHaveValue('Dentist'));
      await userEvent.type(field(), ' Dr Lee');
      await userEvent.click(clearDay());
      expect(field()).toHaveValue('Dentist Dr Lee Thursday 3pm');
    });

    it('a day alone fills Day only, with Add time to give it a time, which a phone goes on to', async () => {
      await open();
      await userEvent.type(field(), 'Call mum on Friday');
      expect(await screen.findByText('Fri Dec 4?')).toBeVisible();
      await userEvent.click(screen.getByRole('button', { name: 'Add this day and time: Fri Dec 4' }));
      await waitFor(() => expect(day().value).toBe('2026-12-04'));
      expect(screen.queryByLabelText('Starts at')).toBeNull();
      expect(addTime()).toBeVisible();
      expect(slider()).toHaveAttribute('aria-valuetext', 'No estimate');
      expect(field()).toHaveValue('Call mum');
      // Taken while typing, it's still in the name, to type on or save.
      await waitFor(() => expect(field()).toHaveFocus());
      await waitFor(() => expect(heard()).toHaveTextContent('Fri Dec 4 added. Name changed to Call mum.'), { timeout: 2000 });
    });

    it('a day, or a deadline, taken with the name out of focus goes on to Add time or its line on a phone, where a date field opens its calendar', async () => {
      await open();
      for (const [words, name, to] of [
        ['Call mum on Friday', 'Add this day and time: Fri Dec 4', addTime],
        [' by Friday', 'Add this deadline: Due Fri Dec 4', () => screen.getByText('Due Fri Dec 4').closest('p')!],
      ] as const) {
        await userEvent.type(field(), words);
        const offer = await screen.findByRole('button', { name });
        act(() => offer.focus());
        await userEvent.keyboard('{Enter}');
        await waitFor(() => expect(layout === 'desktop' ? field() : to()).toHaveFocus());
      }
    });

    it('offers nothing for words it doesn’t know, nor for a repeat', async () => {
      await open();
      await userEvent.type(field(), 'Gym every Monday after 7am');
      expect(screen.queryByRole('button', { name: /^Add this/ })).toBeNull();
    });

    it('a deadline is offered as one, and taken fills Deadline alone; Clear deadline puts its words back', async () => {
      const t = await open();
      await userEvent.type(field(), 'Renew the car insurance by Friday');
      expect(await screen.findByText('Due Fri Dec 4?')).toBeVisible();
      await waitFor(() => expect(heard()).toHaveTextContent('Due Fri Dec 4? Add this deadline.'));
      await userEvent.click(screen.getByRole('button', { name: 'Add this deadline: Due Fri Dec 4' }));
      await waitFor(() => expect(deadline()).toHaveValue('2026-12-04'));
      expect(screen.queryByLabelText('Day')).toBeNull();
      expect(screen.getByText('Due Fri Dec 4')).toBeVisible();
      expect(field()).toHaveValue('Renew the car insurance');
      await waitFor(() => expect(field()).toHaveFocus());
      await waitFor(() => expect(heard()).toHaveTextContent('Due Fri Dec 4 added. Name changed to Renew the car insurance.'), { timeout: 2000 });
      await userEvent.click(screen.getByRole('button', { name: 'Clear deadline' }));
      expect(field()).toHaveValue('Renew the car insurance by Friday');
      await userEvent.click(await screen.findByRole('button', { name: 'Add this deadline: Due Fri Dec 4' }));
      await userEvent.click(save());
      expect(await screen.findByText('Saved to Inbox, due Fri Dec 4')).toBeVisible();
      const [task] = await tasks(t.db);
      expect(task).toMatchObject({ title: 'Renew the car insurance', schedule: { type: 'once', from: '2026-12-04' }, deadline: true });
      expect(await blocks(t.db)).toEqual([]);
    });

    it('a time range is offered with its hours, and taken opens Time range on them, saving a time range with no block', async () => {
      const t = await open();
      await userEvent.type(field(), 'Pick up the parcel between 3 and 5');
      expect(await screen.findByText('Today, 3pm to 5pm?')).toBeVisible();
      await userEvent.click(screen.getByRole('button', { name: 'Add this day and time: Today, 3pm to 5pm' }));
      await waitFor(() => expect(chosen()).toBe('Time range'));
      expect([day().value, startTime().value, endTime().value]).toEqual(['2026-12-01', '15:00', '17:00']);
      expect(screen.getByText('Today, between 3pm and 5pm')).toBeVisible();
      expect(field()).toHaveValue('Pick up the parcel');
      await userEvent.click(save());
      expect(await screen.findByText('Saved to Inbox, today, between 3pm and 5pm')).toBeVisible();
      const [task] = await tasks(t.db);
      expect(task).toMatchObject({ title: 'Pick up the parcel', schedule: { type: 'once', from: '2026-12-01' }, between_from: 900, between_to: 1020 });
      expect(await blocks(t.db)).toEqual([]);
    });

    it('after or before a time is offered as a range with one end', async () => {
      await open();
      await userEvent.type(field(), 'Call Sam after 2pm');
      expect(await screen.findByText('Today, after 2pm?')).toBeVisible();
      await userEvent.click(screen.getByRole('button', { name: 'Add this day and time: Today, after 2pm' }));
      await waitFor(() => expect(chosen()).toBe('Time range'));
      expect([startTime().value, endTime().value]).toEqual(['14:00', '']);
      expect(screen.getByText('Today, after 2pm')).toBeVisible();
      await userEvent.click(kind('Set time'));
      expect(starts().value).toBe('14:00');
      await userEvent.click(clearDay());
      expect(field()).toHaveValue('Call Sam after 2pm');
    });
  });
});

describe('Capture with a day and time, in the app', () => {
  it('opens with no day and no time every time, also after a capture that used them', async () => {
    await renderApp({ layout: 'phone', now: NOW, zone: ZONE, seed });
    const capture = async () => {
      await userEvent.click(await screen.findByRole('button', { name: 'Capture a task' }));
      return screen.findByRole('combobox', { name: 'Capture to Inbox' });
    };
    await userEvent.type(await capture(), 'Call the bank');
    await userEvent.click(addDay());
    set(day(), '2026-12-01');
    await userEvent.click(addTime());
    set(starts(), '15:00');
    await userEvent.click(save());
    await screen.findByText('Saved to Inbox, 3pm to 3:30pm');
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Capture' })).toBeNull());
    await capture();
    expect(screen.queryByLabelText('Day')).toBeNull();
    expect(addDay()).toBeVisible();
  });
});
