import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { getRecord, outcomeId } from '../../../core/records';
import type { Writer } from '../../../core/records';
import { holdDown, sayDelete } from '../../app/testing';
import { ZONE, at, NOW, task, block, open, taskPopup, dinner } from './today-testing';

afterEach(cleanup);

describe("a block's quick menu", () => {
  const day = async (w: Writer) => {
    await w.create('objective', { title: 'Write more', state: 'active' }, 'g');
    await w.create('project', { objective_id: 'g', title: 'Finish the essay', state: 'active', start: '2026-10-01', end: '2026-12-31' }, 'p');
    await task(w, 't1', 'Write the report');
    await block(w, 'b1', 't1', '16:00', '17:00');
  };
  const report = () => screen.findByRole('button', { name: /^Write the report, 4pm to 5pm/ });
  /** A menu's items in order, a separator as '-', leaving out any submenu inside it. */
  const entries = (menu: HTMLElement) =>
    [...menu.querySelectorAll('[role="menuitem"], [role="separator"]')]
      .filter((el) => el.closest('[role="menu"]') === menu)
      .map((el) => (el.getAttribute('role') === 'separator' ? '-' : el.textContent));
  const rightClick = (el: Element) => fireEvent.contextMenu(el, { clientX: 200, clientY: 300 });

  it('goes when the page scrolls, but not for a scroll from before it opened that the browser reports after', async () => {
    await open(day);
    rightClick(await report());
    expect(screen.getByRole('menu', { name: 'Write the report' })).toBeInTheDocument();
    // A scroll bringing the block into view just before the right-click is reported in the next frame.
    fireEvent.scroll(document);
    expect(screen.getByRole('menu', { name: 'Write the report' })).toBeInTheDocument();
    await new Promise((resolve) => requestAnimationFrame(resolve));
    fireEvent.scroll(document);
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('a right-click on a block later today opens what can be done to it, and Done finishes the task', async () => {
    const t = await open(day);
    const el = await report();
    // The browser's own menu stays away.
    expect(rightClick(el)).toBe(false);
    const menu = await screen.findByRole('menu', { name: 'Write the report' });
    expect(entries(menu)).toEqual(['Done', 'Start now', 'Move to', 'Open', '-', 'Remove from calendar', 'Delete task…']);
    expect(within(menu).getByRole('menuitem', { name: 'Done' })).toHaveFocus();
    await userEvent.click(within(menu).getByRole('menuitem', { name: 'Done' }));
    expect(screen.queryByRole('menu')).toBeNull();
    expect(await screen.findByText('Marked Write the report done. Its 4pm block came off the calendar, so that time is free.')).toBeVisible();
    await waitFor(async () => expect((await getRecord(t.db, 'task', 't1'))?.done_at).toBe(NOW));
  });

  it('offers what each block can do: under way, gone by, answered, a practice, and nothing for an event', async () => {
    await open(async (w) => {
      await day(w);
      await dinner(w);
      await task(w, 't3', 'Read the brief');
      await block(w, 'b3', 't3', '13:30', '15:00', { started_at: at('13:30') });
      await task(w, 't6', 'Call the bank');
      await block(w, 'b8', 't6', '13:45', '14:30');
      await task(w, 't4', 'Plan the talk');
      await block(w, 'b4', 't4', '11:00', '12:00');
      await task(w, 't5', 'Email Sam');
      await block(w, 'b5', 't5', '09:00', '09:30');
      await w.create('block_outcome', { result: 'done', answered_at: at('09:30') }, outcomeId('b5'));
      await w.create('practice', { title: 'Piano practice', objective_id: 'g', target_min: 30, per: 'day', state: 'active' }, 'pr');
      await w.create('time_block', { practice_id: 'pr', start: at('18:00'), end: at('18:30'), tz: ZONE }, 'b6');
      await w.create('time_block', { practice_id: 'pr', start: at('12:00'), end: at('12:30'), tz: ZONE }, 'b7');
    });
    const menuOf = async (name: RegExp) => {
      rightClick(await screen.findByRole('button', { name }));
      const menu = await screen.findByRole('menu');
      const said = entries(menu);
      await userEvent.keyboard('{Escape}');
      await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
      return said;
    };
    expect(await menuOf(/^Now, Read the brief, 1:30pm to 3pm/)).toEqual(['Done', 'Pause', 'Open', '-', 'Delete task…']);
    // Under way but not started, it can still have a new time, as its popup's Move… gives it.
    expect(await menuOf(/^Call the bank, 1:45pm to 2:30pm/)).toEqual(['Done', 'Start', 'Move to', 'Open', '-', 'Remove from calendar', 'Delete task…']);
    expect(await menuOf(/^Plan the talk, 11am to 12pm/)).toEqual(['Done', 'Partly…', 'Not done', '-', 'Open', 'Delete task…']);
    expect(await menuOf(/^Email Sam, 9am to 9:30am/)).toEqual(['Open', '-', 'Delete task…']);
    expect(await menuOf(/^Piano practice, 6pm to 6:30pm/)).toEqual(['Did it', 'Start now', 'Move to', 'Open', '-', 'Remove from calendar']);
    expect(await menuOf(/^Piano practice, 12pm to 12:30pm/)).toEqual(['Did it', 'Some…', 'Skipped', '-', 'Open']);
    // Another calendar's event has no menu: the browser's own stays.
    const event = within(screen.getByRole('region', { name: "Today's timeline" })).getByText('Quiz night');
    expect(rightClick(event)).toBe(true);
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('on desktop, Shift-F10 or the menu key opens it on a focused block; arrows move, Move to opens beside it, and Esc goes back', async () => {
    await open(day);
    const el = await report();
    el.focus();
    await userEvent.keyboard('{Shift>}{F10}{/Shift}');
    const menu = await screen.findByRole('menu', { name: 'Write the report' });
    expect(within(menu).getByRole('menuitem', { name: 'Done' })).toHaveFocus();
    await userEvent.keyboard('{ArrowDown}{ArrowDown}');
    const move = within(menu).getByRole('menuitem', { name: 'Move to' });
    expect(move).toHaveFocus();
    expect(move).toHaveAttribute('aria-haspopup', 'menu');
    await userEvent.keyboard('{ArrowRight}');
    const sub = await screen.findByRole('menu', { name: 'Move to' });
    expect(move).toHaveAttribute('aria-expanded', 'true');
    // The next free time after it, tomorrow at the same time, or back to Unscheduled; or Week, to place it by hand.
    expect(entries(sub)).toEqual(['Next free time, 5pm', 'Tomorrow, 4pm', '-', 'Choose a time…']);
    expect(within(sub).getByRole('menuitem', { name: 'Next free time, 5pm' })).toHaveFocus();
    await userEvent.keyboard('{ArrowLeft}');
    expect(screen.queryByRole('menu', { name: 'Move to' })).toBeNull();
    expect(move).toHaveFocus();
    // Up from the top comes round to the bottom.
    await userEvent.keyboard('{Home}{ArrowUp}');
    expect(within(menu).getByRole('menuitem', { name: 'Delete task…' })).toHaveFocus();
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('menu')).toBeNull();
    expect(el).toHaveFocus();
    fireEvent.keyDown(el, { key: 'ContextMenu' });
    expect(await screen.findByRole('menu', { name: 'Write the report' })).toBeVisible();
  });

  it("Remove from calendar puts a practice's session in Unscheduled, saying where it was, with Undo", async () => {
    const t = await open(async (w) => {
      await day(w);
      await w.create('practice', { title: 'Piano practice', target_min: 30, per: 'day', preferred_times: [18 * 60], state: 'active' }, 'pr');
      await w.create('time_block', { practice_id: 'pr', start: at('18:00'), end: at('18:30'), tz: ZONE }, 'session:pr:2026-11-02');
    });
    rightClick(await screen.findByRole('button', { name: /^Piano practice, 6pm to 6:30pm/ }));
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Remove from calendar' }));
    expect(await screen.findByText("Removed Piano practice from Mon 6pm. It's in Unscheduled.")).toBeVisible();
    expect(await getRecord(t.db, 'time_block', 'session:pr:2026-11-02')).toMatchObject({ cancelled: true });
    // It waits in Unscheduled, with its set time first.
    const lane = await screen.findByRole('region', { name: 'Unscheduled' });
    expect(within(lane).getByText('usually 6pm')).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(async () => expect((await getRecord(t.db, 'time_block', 'session:pr:2026-11-02'))?.cancelled).toBeNull());
  });

  it('Move to moves it to the next free time or tomorrow, each with Undo, and Choose a time opens Week to place it', async () => {
    const t = await open(async (w) => {
      await day(w);
      await task(w, 't2', 'Paint the fence');
      await block(w, 'b2', 't2', '17:00', '18:00');
    });
    const choose = async (path: string[]) => {
      rightClick(await report());
      for (const name of path) await userEvent.click(await screen.findByRole('menuitem', { name }));
    };
    // 5pm is taken by the fence, so the next free time is after it.
    await choose(['Move to', 'Next free time, 6pm']);
    expect(await screen.findByText('Moved Write the report to 6pm.')).toBeVisible();
    expect(await getRecord(t.db, 'time_block', 'b1')).toMatchObject({ start: at('18:00'), end: at('19:00') });
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(async () => expect((await getRecord(t.db, 'time_block', 'b1'))?.start).toBe(at('16:00')));

    await choose(['Move to', 'Tomorrow, 4pm']);
    expect(await screen.findByText('Moved Write the report to tomorrow, 4pm.')).toBeVisible();
    expect(await getRecord(t.db, 'time_block', 'b1')).toMatchObject({ start: at('16:00', '2026-11-03'), end: at('17:00', '2026-11-03') });
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(async () => expect((await getRecord(t.db, 'time_block', 'b1'))?.start).toBe(at('16:00')));

    await choose(['Remove from calendar']);
    expect(await screen.findByText("Removed Write the report from the calendar. It's in Unscheduled on Week.")).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(async () => expect((await getRecord(t.db, 'time_block', 'b1'))?.cancelled).toBeNull());

    await choose(['Move to', 'Choose a time…']);
    expect(t.nav().tab).toBe('week');
  });

  it("Tomorrow asks first when it lands on a block there, though Today doesn't draw tomorrow", async () => {
    const TOMORROW = '2026-11-03';
    const t = await open(async (w) => {
      await day(w);
      await task(w, 't2', 'Paint the fence');
      await block(w, 'b2', 't2', '16:30', '17:30', { start: at('16:30', TOMORROW), end: at('17:30', TOMORROW) });
    });
    const tomorrow = async () => {
      rightClick(await report());
      for (const name of ['Move to', 'Tomorrow, 4pm']) await userEvent.click(await screen.findByRole('menuitem', { name }));
      return screen.findByRole('dialog', { name: 'Schedule both at the same time?' });
    };
    // Cancel, first as in every question, leaves both where they were.
    const ask = await tomorrow();
    expect(within(ask).getAllByRole('button').map((b) => b.textContent)).toEqual(['Cancel', 'Replace', 'Keep both']);
    expect(within(ask).getByRole('button', { name: 'Keep both' })).toHaveFocus();
    await userEvent.click(within(ask).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(await getRecord(t.db, 'time_block', 'b1')).toMatchObject({ start: at('16:00') });

    // Replace sends the fence back to Unscheduled, with one Undo for both.
    await userEvent.click(within(await tomorrow()).getByRole('button', { name: 'Replace' }));
    expect(await screen.findByText('Moved Write the report to tomorrow, 4pm. Removed Paint the fence from the calendar.')).toBeVisible();
    expect(await getRecord(t.db, 'time_block', 'b1')).toMatchObject({ start: at('16:00', TOMORROW) });
    expect((await getRecord(t.db, 'time_block', 'b2'))?.cancelled).toBe(true);
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(async () => expect((await getRecord(t.db, 'time_block', 'b2'))?.cancelled).toBeFalsy());
    expect(await getRecord(t.db, 'time_block', 'b1')).toMatchObject({ start: at('16:00') });

    // Keep both keeps both.
    await userEvent.click(within(await tomorrow()).getByRole('button', { name: 'Keep both' }));
    expect(await screen.findByText('Moved Write the report to tomorrow, 4pm.')).toBeVisible();
    expect(await getRecord(t.db, 'time_block', 'b1')).toMatchObject({ start: at('16:00', TOMORROW) });
    expect((await getRecord(t.db, 'time_block', 'b2'))?.cancelled).toBeFalsy();
  });

  it('Start now, Open, Remove from calendar and Delete task do what the popup does; Delete asks first', async () => {
    const t = await open(day);
    rightClick(await report());
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Open' }));
    await taskPopup('Write the report');
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    rightClick(await report());
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Delete task…' }));
    const ask = await screen.findByRole('dialog', { name: 'Delete Write the report?' });
    expect(within(ask).getByText('Its blocks come off the calendar.')).toBeVisible();
    // One text, which VoiceOver reads whole: WebKit on iOS gives each text node an element.
    expect(within(ask).getByRole('heading', { name: 'Delete Write the report?' }).childNodes).toHaveLength(1);
    await userEvent.click(within(ask).getByRole('button', { name: 'Cancel' }));
    expect((await getRecord(t.db, 'task', 't1'))?.deleted_at).toBeFalsy();
    rightClick(await report());
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Delete task…' }));
    await sayDelete('Write the report');
    expect(await screen.findByText('Deleted Write the report.')).toBeVisible();
    await waitFor(async () => expect((await getRecord(t.db, 'task', 't1'))?.deleted_at).toBe(NOW));
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(async () => expect((await getRecord(t.db, 'task', 't1'))?.deleted_at).toBeFalsy());

    rightClick(await report());
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Start now' }));
    expect(await screen.findByText('Started Write the report. It now runs 2pm to 3pm.')).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(async () => expect((await getRecord(t.db, 'time_block', 'b1'))?.started_at).toBeNull());

    rightClick(await report());
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Remove from calendar' }));
    expect(await screen.findByText("Removed Write the report from the calendar. It's in Unscheduled on Week.")).toBeVisible();
  });

  it('Partly on a block gone by asks for the time left, as the end of a block does', async () => {
    await open(async (w) => {
      await day(w);
      await block(w, 'b0', 't1', '11:00', '12:00');
    });
    rightClick(await screen.findByRole('button', { name: /^Write the report, 11am to 12pm/ }));
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Partly…' }));
    expect(await screen.findByLabelText('Time left')).toBeVisible();
  });

  it("in the Mac app, macOS draws the menu in its title case, and the item chosen there acts", async () => {
    const shown: unknown[] = [];
    const t = await open(day, {
      showMenu: async (items) => {
        shown.push(items);
        return 'done';
      },
    });
    rightClick(await report());
    expect(await screen.findByText('Marked Write the report done. Its 4pm block came off the calendar, so that time is free.')).toBeVisible();
    expect(screen.queryByRole('menu')).toBeNull();
    expect(shown).toEqual([
      [
        { id: 'done', label: 'Done' },
        { id: 'start', label: 'Start Now' },
        {
          id: 'move',
          label: 'Move To',
          submenu: [
            { id: 'move:next', label: 'Next Free Time, 5pm' },
            { id: 'move:tomorrow', label: 'Tomorrow, 4pm' },
            { type: 'separator' },
            { id: 'move:choose', label: 'Choose a Time' },
          ],
        },
        { id: 'open', label: 'Open' },
        { type: 'separator' },
        { id: 'remove', label: 'Remove from Calendar' },
        { id: 'delete', label: 'Delete Task' },
      ],
    ]);
    await waitFor(async () => expect((await getRecord(t.db, 'task', 't1'))?.done_at).toBe(NOW));
  });

  it('on phone, a hold let go without moving opens it, on a block that moves and one that does not', async () => {
    await open(
      async (w) => {
        await day(w);
        await block(w, 'b0', 't1', '11:00', '12:00');
      },
      { layout: 'phone' },
    );
    const later = await screen.findByRole('slider', { name: /^Write the report, 4pm to 5pm/ });
    holdDown(later, { clientY: 300, pointerType: 'touch' });
    fireEvent.pointerMove(window, { clientY: 302, pointerType: 'touch' });
    fireEvent.pointerUp(window, { clientY: 302, pointerType: 'touch' });
    fireEvent.click(later);
    const menu = await screen.findByRole('menu', { name: 'Write the report' });
    expect(screen.queryByRole('dialog', { name: 'Write the report' })).toBeNull();
    for (const item of within(menu).getAllByRole('menuitem')) expect(item.closest('.imenu')).not.toBeNull();
    // Move to opens in its place, with a way back.
    await userEvent.click(within(menu).getByRole('menuitem', { name: 'Move to' }));
    expect(entries(await screen.findByRole('menu', { name: 'Move to' }))).toEqual(['Back', 'Next free time, 5pm', 'Tomorrow, 4pm', '-', 'Choose a time…']);
    await userEvent.click(screen.getByRole('menuitem', { name: 'Back' }));
    expect(screen.getByRole('menuitem', { name: 'Move to' })).toHaveFocus();
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());

    const gone = await screen.findByRole('button', { name: /^Write the report, 11am to 12pm/ });
    holdDown(gone, { clientY: 300, pointerType: 'touch' });
    fireEvent.pointerMove(window, { clientY: 301, pointerType: 'touch' });
    fireEvent.pointerUp(window, { clientY: 301, pointerType: 'touch' });
    fireEvent.click(gone);
    expect(entries(await screen.findByRole('menu', { name: 'Write the report' }))).toEqual(['Done', 'Partly…', 'Not done', '-', 'Open', 'Delete task…']);
  });
});
