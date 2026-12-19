import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getRecord, outcomeId, setWeekPick } from '../../../core/records';
import type { Writer } from '../../../core/records';
import { listRecords } from '../../../core/records';
import { holdDown, renderApp } from '../../app/testing';
import { DAY, ZONE, at, block, dayPx, dialog, open, planned, task } from './today-testing';

afterEach(cleanup);

// Monday Nov 2, 2pm: five tasks for the day with no time and one with a block. What's left from last week is below.
const day = async (w: Writer) => {
  const on = (from: string) => ({ schedule: { type: 'once' as const, from }, next_due: from });
  await w.create('project', { title: 'Write the report', state: 'active', start: '2026-10-01', end: '2026-12-31' }, 'p');
  await w.create('task', { kind: 'one_off', title: 'Pay the electricity bill', estimate_min: 15, ...on(DAY) }, 'a1');
  await task(w, 'a2', 'Email Sam the figures', { estimate_min: 15, ...on(DAY) });
  await w.create('task', { kind: 'inbox', title: 'Book a haircut', ...on(DAY) }, 'a3');
  await w.create('task', { kind: 'one_off', title: 'Buy stamps', estimate_min: 15, ...on(DAY) }, 'a4');
  await w.create('task', { kind: 'one_off', title: 'Renew the passport', estimate_min: 30, deadline: true, ...on('2026-11-04') }, 'd1');
  await task(w, 'b', 'Outline chapter 3', on(DAY));
  await block(w, 'b1', 'b', '15:00', '16:00');
};

const band = () => screen.findByRole('region', { name: 'For today' });
const names = (region: HTMLElement) => within(region).queryAllByRole('checkbox').map((c) => c.getAttribute('aria-label'));
/** A ticked row fades into "N done" when its animation ends, which jsdom never runs. */
const fade = (region: HTMLElement) => {
  for (const row of region.querySelectorAll('.dlrow.leaving')) fireEvent.animationEnd(row);
};

describe("Today's list on phone", () => {
  it('lists the day under its day row, three rows then "2 more", counting what they add up to', async () => {
    await open(day, { layout: 'phone' });
    const list = await band();
    expect(names(list)).toEqual(['Pay the electricity bill done', 'Email Sam the figures done', 'Book a haircut done']);
    const fold = within(list).getByRole('button', { name: /^For today/ });
    expect(fold).toHaveAttribute('aria-expanded', 'true');
    expect(fold).toHaveAccessibleName('For today, 5 tasks, 1 hour 15 minutes, 1 not estimated');
    expect(within(list).getByText('5 · 1h 15m · 1 not estimated')).toBeVisible();
    expect(within(list).getByRole('button', { name: 'Book a haircut, Inbox' })).toBeVisible();
    expect(within(list).getByRole('button', { name: 'Pay the electricity bill, One off, 15 minutes' })).toBeVisible();
    // The day's tasks are here, not as chips above the day.
    expect(screen.queryByRole('group', { name: 'Due today' })).toBeNull();

    await userEvent.click(within(list).getByRole('button', { name: '2 more' }));
    expect(names(list)).toEqual(['Pay the electricity bill done', 'Email Sam the figures done', 'Book a haircut done', 'Buy stamps done', 'Renew the passport done']);
    expect(within(list).getByRole('checkbox', { name: 'Buy stamps done' })).toHaveFocus();
    expect(within(list).getByRole('button', { name: 'Renew the passport, One off, due Wednesday' })).toBeVisible();
    expect(within(list).queryByRole('button', { name: /more$/ })).toBeNull();
  });

  it('folds to its heading line once the day is scrolled by hand, never with focus inside, and its heading opens it again', async () => {
    await renderApp({
      now: at('14:00'),
      zone: ZONE,
      layout: 'phone',
      seed: async (w) => {
        await planned(w);
        await day(w);
      },
    });
    const list = await band();
    const pane = list.closest<HTMLElement>('.pane')!;
    const fold = within(list).getByRole('button', { name: /^For today/ });
    const scroll = (top: number) => {
      pane.scrollTop = top;
      fireEvent.scroll(pane);
    };
    // Today landing the day at its hour folds nothing: no touch, wheel or key came first.
    scroll(300);
    expect(fold).toHaveAttribute('aria-expanded', 'true');
    // The heading line keeps its count and chevron.
    expect(fold).toHaveTextContent('For today5 · 1h 15m · 1 not estimated');
    fireEvent.touchStart(pane);
    scroll(400);
    await waitFor(() => expect(fold).toHaveAttribute('aria-expanded', 'false'));
    expect(fold).toHaveAccessibleName('For today, 5 tasks, 1 hour 15 minutes, 1 not estimated');
    await userEvent.click(fold);
    expect(fold).toHaveAttribute('aria-expanded', 'true');
    expect(names(list)).toEqual(['Pay the electricity bill done', 'Email Sam the figures done', 'Book a haircut done']);
    // Opened by hand, it stays open as the day scrolls on, until the page is back at its top.
    fireEvent.touchStart(pane);
    scroll(500);
    expect(fold).toHaveAttribute('aria-expanded', 'true');
    scroll(0);
    // With focus inside, a scroll leaves it open.
    within(list).getByRole('checkbox', { name: 'Pay the electricity bill done' }).focus();
    fireEvent.touchStart(pane);
    scroll(400);
    expect(fold).toHaveAttribute('aria-expanded', 'true');
    // Kept as it was on this device: the fold by scrolling isn't.
    expect(localStorage.getItem('multiscale.today.listFolded')).not.toBe('true');
  });

  it('ticks a row done with Undo: it fades into "1 done", focus goes to the next circle, and Undo puts it back', async () => {
    const t = await open(day, { layout: 'phone' });
    const list = await band();
    await userEvent.click(within(list).getByRole('checkbox', { name: 'Pay the electricity bill done' }));
    expect(await screen.findByText('Marked Pay the electricity bill done.')).toBeVisible();
    await waitFor(async () => expect((await getRecord(t.db, 'task', 'a1'))?.done_at).toBeTruthy());
    act(() => fade(list));
    await waitFor(() => expect(names(list)).toEqual(['Email Sam the figures done', 'Book a haircut done', 'Buy stamps done']));
    expect(within(list).getByRole('checkbox', { name: 'Email Sam the figures done' })).toHaveFocus();
    expect(within(list).getByText('4 · 1h · 1 not estimated')).toBeVisible();

    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(async () => expect((await getRecord(t.db, 'task', 'a1'))?.done_at).toBeNull());
    await waitFor(() => expect(names(list)[0]).toBe('Pay the electricity bill done'));
  });

  it("clears a ticked row's fade timer when the list goes, so it never fires after", async () => {
    const t = await open(day, { layout: 'phone' });
    const list = await band();
    const set = vi.spyOn(window, 'setTimeout');
    const clear = vi.spyOn(window, 'clearTimeout');
    try {
      await userEvent.click(within(list).getByRole('checkbox', { name: 'Pay the electricity bill done' }));
      await waitFor(async () => expect((await getRecord(t.db, 'task', 'a1'))?.done_at).toBeTruthy());
      const fadeTimer = set.mock.results[set.mock.calls.findIndex(([, ms]) => ms === 1000)]?.value;
      expect(fadeTimer).toBeDefined();
      cleanup();
      expect(clear).toHaveBeenCalledWith(fadeTimer);
    } finally {
      set.mockRestore();
      clear.mockRestore();
    }
  });

  it('ticks a project task and an Inbox item done, folds what is done under "N done", and unticks there', async () => {
    const t = await open(day, { layout: 'phone' });
    const list = await band();
    for (const name of ['Email Sam the figures', 'Book a haircut']) {
      await userEvent.click(within(list).getByRole('checkbox', { name: `${name} done` }));
      act(() => fade(list));
    }
    await waitFor(async () => expect((await getRecord(t.db, 'task', 'a2'))?.done_at).toBeTruthy());
    await waitFor(async () => expect((await getRecord(t.db, 'task', 'a3'))?.done_at).toBeTruthy());
    await waitFor(() => expect(names(list)).toEqual(['Pay the electricity bill done', 'Buy stamps done', 'Renew the passport done']));
    const done = within(list).getByRole('button', { name: '2 done' });
    expect(done).toHaveAttribute('aria-expanded', 'false');
    await userEvent.click(done);
    const ticked = within(list).getByRole('checkbox', { name: 'Book a haircut done' });
    expect(ticked).toBeChecked();
    await userEvent.click(ticked);
    await waitFor(async () => expect((await getRecord(t.db, 'task', 'a3'))?.done_at).toBeNull());
  });

  it('folds to its heading, which keeps its count, and stays folded on this device', async () => {
    await open(day, { layout: 'phone' });
    const list = await band();
    await userEvent.click(within(list).getByRole('button', { name: /^For today/ }));
    expect(within(list).getByRole('button', { name: /^For today/ })).toHaveAttribute('aria-expanded', 'false');
    expect(within(list).queryAllByRole('checkbox')).toEqual([]);
    expect(within(list).getByText('5 · 1h 15m · 1 not estimated')).toBeVisible();
    cleanup();
    await open(day, { layout: 'phone' });
    expect(within(await band()).getByRole('button', { name: /^For today/ })).toHaveAttribute('aria-expanded', 'false');
  });

  it("counts each day's list under its date in the week strip, from today on", async () => {
    await open(day, { layout: 'phone' });
    await band();
    const strip = screen.getByRole('group', { name: 'Choose a day' });
    const dayButton = (name: RegExp) => within(strip).getByRole('button', { name });
    // Monday has its five; the passport's deadline is on Tuesday's list as it's due Wednesday, and on Wednesday's.
    expect(dayButton(/^Mon/)).toHaveAccessibleName(/, 5 tasks/);
    expect(within(dayButton(/^Mon/)).getByText('5')).toBeVisible();
    expect(dayButton(/^Tue/)).toHaveAccessibleName(/, 1 task(,|$)/);
    expect(dayButton(/^Wed/)).toHaveAccessibleName(/, 1 task(,|$)/);
    expect(dayButton(/^Thu/)).not.toHaveAccessibleName(/task/);
    // Ticked, a row leaves the count.
    await userEvent.click(within(await band()).getByRole('checkbox', { name: 'Pay the electricity bill done' }));
    await waitFor(() => expect(dayButton(/^Mon/)).toHaveAccessibleName(/, 4 tasks/));
  });

  it("opens a row's task from its name", async () => {
    await open(day, { layout: 'phone' });
    await userEvent.click(within(await band()).getByRole('button', { name: 'Pay the electricity bill, One off, 15 minutes' }));
    expect(await dialog('Pay the electricity bill')).toBeVisible();
  });

  it('shows nothing with nothing on the day, and Overdue for a time range gone by', async () => {
    await open(async () => {}, { layout: 'phone', now: at('09:00') });
    await screen.findByRole('region', { name: "Today's timeline" });
    expect(screen.queryByRole('region', { name: 'For today' })).toBeNull();
    cleanup();
    await open(async (w) => {
      await w.create('task', { kind: 'one_off', title: 'Pick up the parcel', between_from: 540, between_to: 600, schedule: { type: 'once', from: DAY }, next_due: DAY }, 'parcel');
    }, { layout: 'phone' });
    const list = await band();
    expect(within(list).getByRole('button', { name: 'Pick up the parcel, One off, overdue, was due today between 9am and 10am' })).toBeVisible();
    expect(within(list).getByText('Overdue')).toBeVisible();
  });
});


describe('what is left from before this week', () => {
  // Last week's: a plan from Friday, a deadline from Thursday, and one that has a block this week, so isn't left.
  const left = async (w: Writer) => {
    const on = (from: string) => ({ schedule: { type: 'once' as const, from }, next_due: from });
    await w.create('task', { kind: 'one_off', title: 'Return the drill', estimate_min: 20, ...on('2026-10-30') }, 'old');
    await w.create('task', { kind: 'one_off', title: 'Pay the gas bill', deadline: true, ...on('2026-10-29') }, 'gas');
    await w.create('task', { kind: 'one_off', title: 'Wash the car', ...on('2026-10-28') }, 'car');
    await block(w, 'cb', 'car', '17:00', '17:30');
  };

  it.each(['phone', 'desktop'] as const)('is one row that opens planning at Pick tasks, counted in the heading, on %s', async (layout) => {
    const t = await open(left, { layout });
    const list = await band();
    expect(within(list).getByText('2 · 20m · 1 not estimated')).toBeVisible();
    expect(within(list).queryAllByRole('checkbox')).toEqual([]);
    await userEvent.click(within(list).getByRole('button', { name: '2 need a new time. Open Needs a new time in planning' }));
    expect(t.nav().flow).toEqual({ area: 'planning', params: { week: DAY, step: 'pick' } });
  });

  it('takes the place of a row on phone, so the list still fits pinned: two rows, then "3 more"', async () => {
    await open(
      async (w) => {
        await day(w);
        await left(w);
      },
      { layout: 'phone' },
    );
    const list = await band();
    expect(names(list)).toEqual(['Pay the electricity bill done', 'Email Sam the figures done']);
    expect(within(list).getByText('7 · 1h 35m · 2 not estimated')).toBeVisible();
    expect(within(list).getByRole('button', { name: '3 more' })).toBeVisible();
  });
});

describe("Today's list on desktop", () => {
  it('is a column of every row beside the day, with what was ticked under "N done", in place of One offs today', async () => {
    const t = await open(day, { layout: 'desktop' });
    const list = await band();
    expect(names(list)).toEqual(['Pay the electricity bill done', 'Email Sam the figures done', 'Book a haircut done', 'Buy stamps done', 'Renew the passport done']);
    expect(within(list).getByRole('heading', { name: 'For today' })).toBeVisible();
    expect(within(list).getByText('5 · 1h 15m · 1 not estimated')).toBeVisible();
    expect(within(list).queryByRole('button', { name: /more$/ })).toBeNull();
    expect(screen.queryByRole('heading', { name: 'One offs today' })).toBeNull();

    await userEvent.click(within(list).getByRole('checkbox', { name: 'Buy stamps done' }));
    expect(await screen.findByText('Marked Buy stamps done.')).toBeVisible();
    act(() => fade(list));
    await waitFor(async () => expect((await getRecord(t.db, 'task', 'a4'))?.done_at).toBeTruthy());
    expect(within(list).getByRole('checkbox', { name: 'Renew the passport done' })).toHaveFocus();
    const done = await within(list).findByRole('button', { name: '1 done' });
    await userEvent.click(done);
    expect(done).toHaveAttribute('aria-expanded', 'true');
    expect(within(list).getByRole('checkbox', { name: 'Buy stamps done' })).toBeChecked();
  });

  it("leaves a task with a day out of To schedule, and a missed block of one out of Needs a new time", async () => {
    await open(
      async (w) => {
        await day(w);
        await setWeekPick(w, DAY, 'a2', 15);
        await task(w, 'pick', 'Read the chapter 2 notes', { estimate_min: 45 });
        await setWeekPick(w, DAY, 'pick', 45);
        await w.create('task', { kind: 'one_off', title: 'Call the bank', estimate_min: 15, schedule: { type: 'once', from: DAY }, next_due: DAY }, 'bank');
        await block(w, 'bb', 'bank', '09:00', '09:15');
        await w.create('block_outcome', { result: 'not', answered_at: at('09:20') }, outcomeId('bb'));
      },
      { layout: 'desktop' },
    );
    const lane = await screen.findByRole('region', { name: 'To schedule' });
    await within(lane).findByText('Read the chapter 2 notes');
    expect(within(lane).queryByText('Email Sam the figures')).toBeNull();
    expect(within(lane).queryByText('Pay the electricity bill')).toBeNull();
    expect(within(await band()).getByRole('checkbox', { name: 'Call the bank done' })).toBeVisible();
    expect(screen.queryByText('Needs a new time')).toBeNull();
  });
});

// A time range on the day's calendar (RangeRail): a rail across its hours with its row at the top, on phone and desktop.
describe("a time range on Today's timeline", () => {
  const ranges = async (w: Writer) => {
    const on = { schedule: { type: 'once' as const, from: DAY }, next_due: DAY };
    await w.create('task', { kind: 'inbox', title: 'Pick up the parcel', ...on, between_from: 15 * 60, between_to: 17 * 60 }, 'parcel');
    await w.create('task', { kind: 'one_off', title: 'Call the bank', ...on, between_from: 9 * 60, between_to: 11 * 60 }, 'bank');
    await task(w, 'b', 'Outline chapter 3', on);
    await block(w, 'b1', 'b', '16:00', '17:00');
  };
  const rail = (title: string) => document.querySelector<HTMLElement>(`.rngrow:has(input[aria-label="${title} done"])`)!.previousElementSibling as HTMLElement;

  for (const layout of ['desktop', 'phone'] as const) {
    it(`is a rail across its hours, its row ticks it with Undo, and a block across it keeps clear, on ${layout}`, async () => {
      const t = await open(ranges, { layout });
      // On the list too, as a time range is (decision 6).
      const names = await screen.findAllByRole('button', { name: 'Pick up the parcel, Inbox, between 3pm and 5pm' });
      expect(names.filter((b) => b.closest('.rngrow'))).toHaveLength(1);
      expect(names.filter((b) => b.closest('.dlrow'))).toHaveLength(1);
      const parcel = rail('Pick up the parcel');
      expect(parcel).toHaveClass('rngrail', 'k-inbox');
      expect(parseFloat(parcel.style.height)).toBeCloseTo(dayPx(120, layout), 0);
      expect(parcel).not.toHaveClass('goneby');
      // The block at 4pm is across it, so it keeps clear of the rail.
      expect(document.querySelector('[data-block="b1"]')).toHaveClass('railclear');
      // Gone by this morning, the bank's range is missed: its rail takes the line colour and its row says Overdue.
      expect(rail('Call the bank')).toHaveClass('goneby');
      expect(screen.getAllByRole('button', { name: 'Call the bank, One off, overdue, was due today between 9am and 11am' }).some((b) => b.closest('.rngrow'))).toBe(true);
      const row = document.querySelector<HTMLElement>('.rngrow:has(input[aria-label="Pick up the parcel done"])')!;
      await userEvent.click(within(row).getByRole('checkbox', { name: 'Pick up the parcel done' }));
      expect(await screen.findByText('Marked Pick up the parcel done.')).toBeVisible();
      await waitFor(async () => expect((await getRecord(t.db, 'task', 'parcel'))?.done_at).toBeTruthy());
      // Ticked, the rail stays, done.
      await waitFor(() => expect(document.querySelector('.rngrow:has(input[aria-label="Pick up the parcel done"])')).toHaveClass('s-done'));
    });
  }
});

// Giving a row a time or another day (day tasks' PR 7): dragged onto the day, it's placed where it's let go; on desktop a
// right-click, or Shift-F10 on its name, opens Mark done, Schedule and Move to.
describe("a row of the day's list", () => {
  const pointAt = (el: () => Element | null) => Object.defineProperty(document, 'elementFromPoint', { value: () => el(), configurable: true });
  afterEach(() => Reflect.deleteProperty(document, 'elementFromPoint'));
  const placed = async (t: { db: Parameters<typeof listRecords>[0] }, id: string) => (await listRecords(t.db, 'time_block')).filter((b) => b.task_id === id && !b.cancelled);

  for (const layout of ['desktop', 'phone'] as const) {
    it(`dragged onto the day is placed where it is let go, held first on ${layout === 'phone' ? 'phone' : 'desktop, at once with a mouse'}`, async () => {
      const t = await open(day, { layout });
      const row = (await screen.findByRole('checkbox', { name: 'Buy stamps done' }).catch(async () => {
        await userEvent.click(within(await band()).getByRole('button', { name: '2 more' }));
        return screen.getByRole('checkbox', { name: 'Buy stamps done' });
      })).closest('.dlrow')!;
      const dayEl = document.querySelector('[data-drop-date="2026-11-02"]')!;
      // The day drawn 450px tall from 7am to 10pm, 30px an hour, so y 330 is 6pm.
      vi.spyOn(dayEl, 'getBoundingClientRect').mockReturnValue({ width: 300, height: 450, top: 0, left: 0, right: 300, bottom: 450, x: 0, y: 0, toJSON: () => ({}) });
      dayEl.setAttribute('data-drop-from', String(7 * 60));
      dayEl.setAttribute('data-drop-to', String(22 * 60));
      pointAt(() => dayEl);
      holdDown(row, { clientX: 10, clientY: 10, pointerType: layout === 'phone' ? 'touch' : 'mouse' });
      fireEvent.pointerMove(window, { clientX: 100, clientY: 330, pointerType: layout === 'phone' ? 'touch' : 'mouse' });
      fireEvent.pointerUp(window, { clientX: 100, clientY: 330, pointerType: layout === 'phone' ? 'touch' : 'mouse' });
      await waitFor(async () => expect((await placed(t, 'a4')).map((b) => b.start)).toEqual([at('18:00')]));
      expect(await screen.findByText(/^Placed Buy stamps, /)).toBeVisible();
      await waitFor(() => expect(screen.queryByRole('checkbox', { name: 'Buy stamps done' })).toBeNull());
    });
  }

  it('on desktop, a right-click opens Mark done, Schedule and Move to, and Move to gives it another day with Undo', async () => {
    const t = await open(day);
    const column = await band();
    const name = within(column).getByRole('button', { name: 'Buy stamps, One off, 15 minutes' });
    fireEvent.contextMenu(name, { clientX: 50, clientY: 50 });
    const menu = await screen.findByRole('menu', { name: 'Buy stamps' });
    expect(within(menu).getAllByRole('menuitem').map((i) => i.textContent)).toEqual(['Mark done', 'Schedule', 'Move to']);
    await userEvent.click(within(menu).getByRole('menuitem', { name: 'Move to' }));
    const days = await screen.findByRole('menu', { name: 'Move to' });
    // Monday: tomorrow, then the rest of the week, and any day from the popup.
    expect(within(days).getAllByRole('menuitem').map((i) => i.textContent)).toEqual(['Tomorrow', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday', 'Pick a day…']);
    await userEvent.click(within(days).getByRole('menuitem', { name: 'Thursday' }));
    expect(await screen.findByText('Moved Buy stamps to Thursday, no set time')).toBeVisible();
    expect((await getRecord(t.db, 'task', 'a4'))?.schedule).toEqual({ type: 'once', from: '2026-11-05', to: null });
    await waitFor(() => expect(within(column).queryByRole('checkbox', { name: 'Buy stamps done' })).toBeNull());
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    expect(await within(column).findByRole('checkbox', { name: 'Buy stamps done' })).toBeVisible();
  });

  it('on desktop, Shift-F10 on a name opens its menu, whose Schedule places it at a suggested time and Mark done ticks it', async () => {
    const t = await open(day);
    const column = await band();
    within(column).getByRole('button', { name: 'Email Sam the figures, Project, 15 minutes' }).focus();
    await userEvent.keyboard('{Shift>}{F10}{/Shift}');
    const menu = await screen.findByRole('menu', { name: 'Email Sam the figures' });
    await userEvent.click(within(menu).getByRole('menuitem', { name: 'Schedule' }));
    const times = await screen.findByRole('menu', { name: 'Schedule' });
    const first = within(times).getAllByRole('menuitem')[0]!;
    expect(first.textContent).toMatch(/^(Today|Tomorrow|\w+day), \d/);
    expect(within(times).getAllByRole('menuitem').at(-1)!.textContent).toBe('Choose a time…');
    await userEvent.click(first);
    await waitFor(async () => expect(await placed(t, 'a2')).toHaveLength(1));
    fireEvent.contextMenu(within(column).getByRole('button', { name: 'Pay the electricity bill, One off, 15 minutes' }), { clientX: 50, clientY: 50 });
    await userEvent.click(within(await screen.findByRole('menu', { name: 'Pay the electricity bill' })).getByRole('menuitem', { name: 'Mark done' }));
    expect(await screen.findByText('Marked Pay the electricity bill done.')).toBeVisible();
  });
});
