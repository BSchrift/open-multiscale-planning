// No day yet, at the end of a day's list: the week's tasks with neither a time nor a day, ticked, opened and given a day
// from there, on Today and the phone's coming days, and on Week's day sheet.

import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getRecord, listRecords, outcomeId, setWeekPick } from '../../../core/records';
import type { Writer } from '../../../core/records';
import { holdDown, renderScreen } from '../../app/testing';
import { DAY, NOW, ZONE, at, block, dialog, open, planned, task } from './today-testing';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const TUE = '2026-11-03';
const on = (from: string) => ({ schedule: { type: 'once' as const, from }, next_due: from });
const pick = async (w: Writer, id: string, title: string, minutes: number, extra: Record<string, unknown> = {}) => {
  await w.create('task', { kind: 'one_off', title, estimate_min: minutes, ...extra }, id);
  await setWeekPick(w, DAY, id, minutes);
};
// Monday Nov 2, 2pm: one task for today, and the week's three with no day.
const week = async (w: Writer) => {
  await w.create('project', { title: 'Write the report', state: 'active', start: '2026-10-01', end: '2026-12-31' }, 'p');
  await w.create('task', { kind: 'one_off', title: 'Buy stamps', estimate_min: 15, ...on(DAY) }, 'stamps');
  await task(w, 'notes', 'Read the chapter 2 notes', { estimate_min: 45 });
  await setWeekPick(w, DAY, 'notes', 45);
  await pick(w, 'gate', 'Fix the gate', 30);
  await pick(w, 'shelf', 'Put up the shelf', 60);
};

const region = (name = 'For today') => screen.findByRole('region', { name });
const noDay = (within_: HTMLElement, name: string | RegExp = /^No day yet, /) => within(within_).findByRole('button', { name });
const names = (box: HTMLElement) => within(box).queryAllByRole('checkbox').map((c) => c.getAttribute('aria-label'));
/** What the section's button opens. */
const rowsOf = (turn: HTMLElement) => document.getElementById(turn.getAttribute('aria-controls')!)!;
const press = (box: HTMLElement, name: string) => userEvent.click(within(box).getByRole('button', { name }));
/** Opens a row's day and gives it the one it opens on, the day shown. */
const give = async (box: HTMLElement, title: string, to = 'today') => {
  await press(box, `Add day: ${title}`);
  await press(await dialog(`Day for ${title}`), `Add to ${to}`);
};
const day = async (name: RegExp) => userEvent.click(within(screen.getByRole('group', { name: 'Choose a day' })).getByRole('button', { name }));

// Desktop's Today has none: Unscheduled, above the day there, has the same tasks.
it('is not on desktop, where Unscheduled has them', async () => {
  await open(week, { layout: 'desktop' });
  const waiting = await screen.findByRole('region', { name: 'Unscheduled' });
  await waitFor(() => expect(names(waiting).sort()).toEqual(['Fix the gate done', 'Put up the shelf done', 'Read the chapter 2 notes done']));
  expect(within(await region()).queryByRole('button', { name: /^No day yet, / })).toBeNull();
});

describe.each(['phone'] as const)("No day yet on today's list, on %s", (layout) => {
  it('has one due weeks away, saying when, and not one due soon, which is on the list itself', async () => {
    await open(
      async (w) => {
        await week(w);
        await pick(w, 'tax', 'File the tax return', 60, { ...on('2026-11-20'), deadline: true });
        await pick(w, 'gas', 'Pay the gas bill', 10, { ...on('2026-11-04'), deadline: true });
      },
      { layout },
    );
    const list = await region();
    const turn = await noDay(list, 'No day yet, 4 tasks this week');
    expect(names(list)).toContain('Pay the gas bill done');
    await userEvent.click(turn);
    expect(names(rowsOf(turn))).not.toContain('Pay the gas bill done');
    expect(within(rowsOf(turn)).getByText('Due Fri Nov 20')).toBeVisible();
    // Given today from the list, it's planned for it, and still due then.
    await give(list, 'Pay the gas bill');
    await waitFor(() => expect(within(list).queryByRole('button', { name: 'Add day: Pay the gas bill' })).toBeNull());
    expect(within(list).getByRole('button', { name: 'Pay the gas bill, One off, 10 minutes, due Wednesday' })).toBeVisible();
  });

  it("is closed at the list's end with its count, opens on the week's tasks with no day, and is kept so on this device", async () => {
    await open(week, { layout });
    const list = await region();
    const turn = await noDay(list, 'No day yet, 3 tasks this week');
    expect(turn).toHaveAttribute('aria-expanded', 'false');
    expect(turn.textContent).toBe('No day yet 3');
    expect(names(list)).toEqual(['Buy stamps done']);
    expect(within(list).getAllByRole('button').at(-1)).toBe(turn);

    await userEvent.click(turn);
    expect(turn).toHaveAttribute('aria-expanded', 'true');
    expect(names(rowsOf(turn)).sort()).toEqual(['Fix the gate done', 'Put up the shelf done', 'Read the chapter 2 notes done']);
    expect(within(list).getByRole('button', { name: 'Read the chapter 2 notes, Project, 45 minutes' })).toBeVisible();
    cleanup();
    await open(week, { layout });
    expect(await noDay(await region())).toHaveAttribute('aria-expanded', 'true');
  });

  it('gives one the day shown, which its day opens on: it moves up into the list, focus goes to the next one, and Undo puts it back', async () => {
    const t = await open(week, { layout });
    const list = await region();
    const turn = await noDay(list);
    await userEvent.click(turn);
    const [first, second] = names(rowsOf(turn)).map((n) => n!.replace(/ done$/, '')) as [string, string];
    await give(list, first);
    expect(await screen.findByText(`Added ${first} to today, no set time`)).toBeVisible();
    await waitFor(() => expect(names(rowsOf(turn))).toHaveLength(2));
    expect(names(rowsOf(turn))).not.toContain(`${first} done`);
    expect(names(list)).toContain(`${first} done`);
    expect(turn).toHaveAccessibleName('No day yet, 2 tasks this week');
    await waitFor(() => expect(within(list).getByRole('button', { name: `Add day: ${second}` })).toHaveFocus());
    const given = (await listRecords(t.db, 'task')).find((x) => x.title === first)!;
    expect(given.schedule).toEqual({ type: 'once', from: DAY, to: null });

    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(names(rowsOf(turn))).toContain(`${first} done`));
    expect((await getRecord(t.db, 'task', given.id))?.schedule ?? null).toBeNull();
  });

  it('gives them all today by Enter alone, twice for each, and Enter held down gives only the one', async () => {
    const t = await open(
      async (w) => {
        await week(w);
        await task(w, 'slides', 'Draft the slides');
        await setWeekPick(w, DAY, 'slides', 180);
        await block(w, 'b', 'slides', '15:00', '17:00');
      },
      { layout },
    );
    const list = await region();
    const turn = await noDay(list);
    await userEvent.click(turn);
    const given = async () => (await listRecords(t.db, 'task')).filter((x) => x.id !== 'stamps' && x.next_due).length;
    const days = () => within(list).queryAllByRole('button', { name: /^Add day: / });
    days()[0]!.focus();
    for (const left of [2, 1, 0]) {
      await userEvent.keyboard('{Enter}{Enter}');
      await waitFor(async () => expect(await given()).toBe(3 - left));
      await waitFor(() => expect(days()).toHaveLength(left));
      if (!left) break;
      await waitFor(() => expect(document.activeElement?.getAttribute('aria-label')).toMatch(/^Add day: /));
      expect(fireEvent.keyDown(document.activeElement!, { key: 'Enter', repeat: true })).toBe(false);
    }
    // Never a circle or the last one's Remove, where Enter would do something else.
    expect(names(rowsOf(turn))).toEqual(['Draft the slides done']);
    await waitFor(() => expect(turn).toHaveFocus());
  });

  it("gives another day through the week's calendar, and it leaves the list, with Undo", async () => {
    const t = await open(week, { layout });
    const list = await region();
    await userEvent.click(await noDay(list));
    await press(list, 'Add day: Fix the gate');
    const calendar = await dialog('Day for Fix the gate');
    expect(within(calendar).getByRole('radio', { checked: true })).toHaveAccessibleName('Monday, November 2');
    await userEvent.click(within(calendar).getByRole('radio', { name: 'Thursday, November 5' }));
    expect(names(list)).toContain('Fix the gate done');
    await press(calendar, 'Add to Thursday');
    expect(await screen.findByText('Added Fix the gate to Thursday, no set time')).toBeVisible();
    await waitFor(() => expect(names(list)).not.toContain('Fix the gate done'));
    expect((await getRecord(t.db, 'task', 'gate'))?.next_due).toBe('2026-11-05');
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(names(list)).toContain('Fix the gate done'));
  });

  it('takes one out of the week, focus going on to the next, and Undo puts it back', async () => {
    const t = await open(week, { layout });
    const list = await region();
    const turn = await noDay(list);
    await userEvent.click(turn);
    const before = names(rowsOf(turn)).map((n) => n!.replace(/ done$/, ''));
    await press(list, `Add day: ${before[0]}`);
    await press(await dialog(`Day for ${before[0]}`), 'Remove from this week');
    expect(await screen.findByText(`Removed ${before[0]} from this week`)).toBeVisible();
    await waitFor(() => expect(names(rowsOf(turn))).toEqual(before.slice(1).map((n) => `${n} done`)));
    await waitFor(() => expect(within(list).getByRole('button', { name: `Add day: ${before[1]}` })).toHaveFocus());
    expect(await listRecords(t.db, 'week_pick')).toHaveLength(2);
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(names(rowsOf(turn))).toHaveLength(3));
    await waitFor(() => expect(within(list).getByRole('button', { name: `Add day: ${before[0]}` })).toHaveFocus());
    expect(await listRecords(t.db, 'week_pick')).toHaveLength(3);
  });

  it('asks about a block still to come before taking its task out of the week, and Undo puts back both', async () => {
    const t = await open(
      async (w) => {
        await week(w);
        await task(w, 'slides', 'Draft the slides');
        await setWeekPick(w, DAY, 'slides', 180);
        await block(w, 'b', 'slides', '15:00', '17:00');
      },
      { layout },
    );
    const list = await region();
    await userEvent.click(await noDay(list, 'No day yet, 4 tasks this week'));
    const out = () => press(list, 'Remove from this week: Draft the slides');
    const blockOff = async () => !!(await getRecord(t.db, 'time_block', 'b'))!.cancelled;
    const picked = async () => (await listRecords(t.db, 'week_pick')).some((x) => x.task_id === 'slides');
    await out();
    await press(await dialog('Remove Draft the slides from this week'), 'Cancel');
    expect(await picked()).toBe(true);
    await waitFor(() => expect(within(list).getByRole('button', { name: 'Remove from this week: Draft the slides' })).toHaveFocus());

    // Past the moment a second press is taken as the same one.
    let now = performance.now();
    vi.spyOn(performance, 'now').mockImplementation(() => (now += 1000));
    await out();
    await press(await dialog('Remove Draft the slides from this week'), 'Take its block off too');
    expect(await screen.findByText('Removed Draft the slides from this week, and its block from the calendar')).toBeVisible();
    await waitFor(() => expect(names(list)).not.toContain('Draft the slides done'));
    expect([await picked(), await blockOff()]).toEqual([false, true]);
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(names(list)).toContain('Draft the slides done'));
    expect([await picked(), await blockOff()]).toEqual([true, false]);

    await out();
    await press(await dialog('Remove Draft the slides from this week'), 'Keep its block');
    expect(await screen.findByText('Removed Draft the slides from this week')).toBeVisible();
    await waitFor(async () => expect([await picked(), await blockOff()]).toEqual([false, false]));
  });

  it('ticks one done, which fades where it was, focus going on to the next, and Undo puts it back', async () => {
    const t = await open(week, { layout });
    const list = await region();
    const turn = await noDay(list);
    await userEvent.click(turn);
    const before = names(rowsOf(turn));
    await userEvent.click(within(list).getByRole('checkbox', { name: before[0]! }));
    const title = before[0]!.replace(/ done$/, '');
    expect(await screen.findByText(`Marked ${title} done.`)).toBeVisible();
    await waitFor(() => expect(turn).toHaveAccessibleName('No day yet, 2 tasks this week'));
    // Still drawn, as done, till it has faded.
    expect(within(rowsOf(turn)).getByRole('checkbox', { name: before[0]! })).toBeChecked();
    for (const row of list.querySelectorAll('.dlrow.leaving')) act(() => void fireEvent.animationEnd(row));
    await waitFor(() => expect(names(rowsOf(turn))).toEqual(before.slice(1)));
    expect(within(list).getByRole('checkbox', { name: before[1]! })).toHaveFocus();
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(names(rowsOf(turn))).toEqual(before));
    expect((await listRecords(t.db, 'task')).filter((x) => x.done_at)).toEqual([]);
  });

  it('shows twelve, then the rest by Show more, focus on the first of them', async () => {
    await open(
      async (w) => {
        for (let n = 1; n <= 14; n++) await pick(w, `n${String(n).padStart(2, '0')}`, `Errand ${n}`, 30);
      },
      { layout },
    );
    const list = await region();
    const turn = await noDay(list, 'No day yet, 14 tasks this week');
    await userEvent.click(turn);
    expect(names(rowsOf(turn))).toHaveLength(12);
    await press(list, 'Show 2 more');
    expect(names(rowsOf(turn))).toHaveLength(14);
    await waitFor(() => expect(document.activeElement).toBe(within(rowsOf(turn)).getAllByRole('checkbox')[12]));
    expect(within(list).queryByRole('button', { name: /^Show/ })).toBeNull();
  });

  it("goes once nothing is left in it, focus going to the list's heading", async () => {
    await open(async (w) => pick(w, 'gate', 'Fix the gate', 30), { layout });
    const list = await region();
    const turn = await noDay(list, 'No day yet, 1 task this week');
    await userEvent.click(turn);
    await give(list, 'Fix the gate');
    await waitFor(() => expect(within(list).queryByRole('button', { name: /^No day yet/ })).toBeNull());
    expect(names(list)).toEqual(['Fix the gate done']);
    await waitFor(() => expect(layout === 'phone' ? within(list).getByRole('button', { name: /^For today/ }) : within(list).getByRole('heading', { name: 'For today' })).toHaveFocus());
  });

  it("isn't there with nothing waiting, or only a practice's sessions", async () => {
    await open(
      async (w) => {
        await w.create('practice', { title: 'Piano', target_min: 90, per: 'week', sessions: 3, state: 'active' }, 'piano');
        // Not picked for this week, so not waiting.
        await w.create('task', { kind: 'one_off', title: 'Someday' }, 'someday');
      },
      { layout },
    );
    const list = await region();
    // The week is read by then: Unscheduled counts the sessions.
    await screen.findAllByText(/3 unscheduled|3 · 1h 30m/);
    expect(within(list).queryByRole('button', { name: /^No day yet/ })).toBeNull();
  });

  it("isn't there for a task passed over when the week was planned", async () => {
    // Both missed yesterday: one answered an hour after the week was planned, one the hour before.
    const missed = async (w: Writer, id: string, title: string, answered_at: string) => {
      await w.create('task', { kind: 'one_off', title, estimate_min: 30 }, id);
      await block(w, `b-${id}`, id, '10:00', '10:30', { start: at('10:00', '2026-11-01'), end: at('10:30', '2026-11-01') });
      await w.create('block_outcome', { result: 'not', answered_at }, outcomeId(`b-${id}`));
    };
    await open(
      async (w) => {
        await missed(w, 'gate', 'Fix the gate', at('09:00'));
        await missed(w, 'photos', 'Sort the photos', at('07:00'));
      },
      { layout },
    );
    const list = await region();
    await userEvent.click(await within(list).findByRole('button', { name: 'No day yet, 1 task this week' }));
    expect(within(list).getByRole('button', { name: /^Fix the gate/ })).toBeVisible();
    expect(within(list).queryByText('Sort the photos')).toBeNull();
  });

  it('a task with part of its time on the calendar, or that repeats, says so and has no day to give, only its week to leave', async () => {
    await open(
      async (w) => {
        await week(w);
        await task(w, 'slides', 'Draft the slides');
        await setWeekPick(w, DAY, 'slides', 180);
        await block(w, 'b', 'slides', '15:00', '17:00');
      },
      { layout },
    );
    const list = await region();
    await userEvent.click(await noDay(list, 'No day yet, 4 tasks this week'));
    expect(within(list).getByRole('button', { name: 'Draft the slides, Project, 1 hour of 3 hours left' })).toBeVisible();
    expect(within(list).queryByRole('button', { name: 'Add day: Draft the slides' })).toBeNull();
    expect(within(list).getByRole('button', { name: 'Remove from this week: Draft the slides' })).toHaveTextContent(/^Remove from this week$/);
  });

  it('a press on a row drags it onto the day, and one on its day never does', async () => {
    const pointAt = (el: () => Element | null) => Object.defineProperty(document, 'elementFromPoint', { value: () => el(), configurable: true });
    const pointerType = layout === 'phone' ? 'touch' : 'mouse';
    const t = await open(week, { layout });
    const list = await region();
    await userEvent.click(await noDay(list));
    const dayEl = document.querySelector('[data-drop-date="2026-11-02"]')!;
    // The day drawn 450px tall from 7am to 10pm, 30px an hour, so y 330 is 6pm.
    vi.spyOn(dayEl, 'getBoundingClientRect').mockReturnValue({ width: 300, height: 450, top: 0, left: 0, right: 300, bottom: 450, x: 0, y: 0, toJSON: () => ({}) });
    dayEl.setAttribute('data-drop-from', String(7 * 60));
    dayEl.setAttribute('data-drop-to', String(22 * 60));
    pointAt(() => dayEl);
    const drag = (el: Element) => {
      holdDown(el, { clientX: 10, clientY: 10, pointerType });
      fireEvent.pointerMove(window, { clientX: 100, clientY: 330, pointerType });
      const ghost = document.querySelector('.cardghost');
      fireEvent.pointerUp(window, { clientX: 100, clientY: 330, pointerType });
      return ghost;
    };
    try {
      expect(drag(within(list).getByRole('button', { name: 'Add day: Fix the gate' }))).toBeNull();
      // The calendar it opens is drawn over the page, but is the row's in React.
      await press(list, 'Add day: Fix the gate');
      expect(drag(within(await dialog('Day for Fix the gate')).getByRole('heading', { name: 'Fix the gate' }))).toBeNull();
      // That dragged the sheet itself down, which closed it.
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      expect(await listRecords(t.db, 'time_block')).toEqual([]);
      expect(drag(within(list).getByRole('checkbox', { name: 'Fix the gate done' }).closest('.dlrow')!)).not.toBeNull();
      await waitFor(async () => expect((await listRecords(t.db, 'time_block')).map((b) => [b.task_id, b.start])).toEqual([['gate', at('18:00')]]));
      await waitFor(() => expect(names(list)).not.toContain('Fix the gate done'));
    } finally {
      Reflect.deleteProperty(document, 'elementFromPoint');
    }
  });
});

describe('No day yet on phone', () => {
  it("shows a task given today besides the list's two rows, which stays till the section is closed", async () => {
    await open(
      async (w) => {
        await week(w);
        for (const n of [1, 2, 3]) await w.create('task', { kind: 'one_off', title: `Errand ${n}`, ...on(DAY) }, `e${n}`);
      },
      { layout: 'phone' },
    );
    const list = await region();
    expect(within(list).getByRole('button', { name: '2 more' })).toBeVisible();
    const before = names(list);
    const turn = await noDay(list);
    await userEvent.click(turn);
    await give(list, 'Put up the shelf');
    await waitFor(() => expect(names(rowsOf(turn))).toHaveLength(2));
    expect(names(list)).toEqual(expect.arrayContaining([...before, 'Put up the shelf done']));
    expect(within(list).getByRole('button', { name: '2 more' })).toBeVisible();
    // Closed, the list goes back to its two rows, and stays so opened again.
    await userEvent.click(turn);
    await waitFor(() => expect(names(list)).toHaveLength(2));
    expect(within(list).getByRole('button', { name: '3 more' })).toBeVisible();
    await userEvent.click(turn);
    // With the last one given, the section goes and the list is back to its two rows, which fit pinned.
    await give(list, 'Fix the gate');
    await waitFor(() => expect(names(list)).toHaveLength(4));
    await give(list, 'Read the chapter 2 notes');
    await waitFor(() => expect(within(list).queryByRole('button', { name: /^No day yet/ })).toBeNull());
    expect(names(list)).toHaveLength(2);
    expect(within(list).getByRole('button', { name: '5 more' })).toBeVisible();
  });

  it("is on the week's coming days, one with nothing on it too, giving the day shown, and not on a day gone by", async () => {
    const t = await open(week, { layout: 'phone', now: at('14:00', TUE) });
    await region();
    await day(/^Fri/);
    const list = await region('For Fri');
    await userEvent.click(await noDay(list, 'No day yet, 3 tasks this week'));
    await give(list, 'Fix the gate', 'Friday');
    await waitFor(async () => expect((await getRecord(t.db, 'task', 'gate'))?.next_due).toBe('2026-11-06'));
    await waitFor(() => expect(names(list)).toContain('Fix the gate done'));
    await day(/^Mon/);
    await waitFor(() => expect(screen.queryByRole('region', { name: /^For / })).toBeNull());
  });
});

describe("No day yet on Week's day sheet", () => {
  it('ends the sheet, and gives the day it shows', async () => {
    const t = await renderScreen('week', {
      layout: 'desktop',
      now: NOW,
      zone: ZONE,
      seed: async (w) => {
        await planned(w);
        await week(w);
        for (const n of [1, 2, 3, 4]) await w.create('task', { kind: 'one_off', title: `Errand ${n}`, ...on(TUE) }, `e${n}`);
      },
    });
    await userEvent.click(await screen.findByRole('button', { name: /more/ }));
    const sheet = await dialog('For tomorrow');
    await userEvent.click(await noDay(sheet));
    await give(sheet, 'Fix the gate', 'tomorrow');
    await waitFor(async () => expect((await getRecord(t.db, 'task', 'gate'))?.next_due).toBe(TUE));
    await waitFor(() => expect(within(sheet).queryByRole('button', { name: 'Add day: Fix the gate' })).toBeNull());
    expect(names(sheet)).toContain('Fix the gate done');
  });
});
