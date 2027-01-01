import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getRecord, outcomeId } from '../../../core/records';
import type { Writer } from '../../../core/records';
import type { Layout } from '../../app/registry';
import { holdDown, holdTimers, pass } from '../../app/testing';
import type { Harness } from '../../app/testing';
import { ZONE, at, task, block, open, dialog, taskPopup, dayPx, openFromDay } from './today-testing';

afterEach(cleanup);

describe('moving a block on the timeline', () => {
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
  afterEach(() => void vi.useRealTimers());
  const day = async (w: Writer) => {
    await task(w, 't1', 'Write the report');
    await block(w, 'b1', 't1', '16:00', '17:00');
  };
  const report = (name: RegExp = /^Write the report, /, role = 'button') => screen.findByRole(role, { name });
  const saved = (t: Harness, id = 'b1') => getRecord(t.db, 'time_block', id);
  // A block moves once held, by mouse or finger, so a click stays a click and a swipe still scrolls the page. Each drag
  // is a number of minutes, drawn at the layout's zoom (dayPx).
  const press = (el: Element, layout: Layout) => holdDown(el, { clientY: 300, pointerType: layout === 'phone' ? 'touch' : 'mouse' });
  const drag = async (el: Element, minutes: number, layout: Layout) => {
    press(el, layout);
    fireEvent.pointerMove(window, { clientY: 300 + dayPx(minutes, layout) });
    fireEvent.pointerUp(window, { clientY: 300 + dayPx(minutes, layout) });
  };
  const edge = (el: Element, layout: Layout) => el.querySelector(layout === 'phone' ? '.rz' : '.evh')!;

  for (const layout of ['desktop', 'phone'] as const) {
    describe(`on ${layout}`, () => {
      // On phone a block still to come is a slider, as on Week, so VoiceOver's swipes move it.
      const movable = (name?: RegExp) => report(name, layout === 'phone' ? 'slider' : 'button');

      it('a drag moves it on a 15-minute grid without opening it, and Undo puts it back', async () => {
        const t = await open(day, { layout });
        const el = await movable();
        expect(el).toHaveAccessibleDescription(layout === 'phone' ? 'Tap to select it, and again to open it. Hold it, then drag to move it, or hold its handle and drag to change its length.' : /arrow keys move it/);
        // 22 minutes lands on a quarter past.
        await drag(el, 22, layout);
        fireEvent.click(el);
        expect(await screen.findByText('Write the report is now 4:15pm to 5:15pm.')).toBeVisible();
        expect(await saved(t)).toMatchObject({ start: at('16:15'), end: at('17:15') });
        expect(await movable(/^Write the report, 4:15pm to 5:15pm/)).toBeVisible();
        expect(screen.queryByRole('dialog', { name: 'Write the report' })).toBeNull();
        await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
        expect(await movable(/^Write the report, 4pm to 5pm/)).toBeVisible();
        expect(await saved(t)).toMatchObject({ start: at('16:00'), end: at('17:00') });
      });

      it("the click that comes with letting go doesn't open it, however long the drop takes to draw", async () => {
        await open(day, { layout });
        const el = await movable();
        await drag(el, 22, layout);
        // A busy device draws the drop between the release and its click, for longer than a hold.
        const later = Date.now() + 1000;
        const now = vi.spyOn(Date, 'now').mockReturnValue(later);
        fireEvent.click(el);
        now.mockRestore();
        expect(await screen.findByText('Write the report is now 4:15pm to 5:15pm.')).toBeVisible();
        expect(screen.queryByRole('dialog')).toBeNull();
      });

      it('Undo straight after arrow steps, before the day has drawn them, shows the block back where it was', async () => {
        const t = await open(day, { layout });
        const el = await movable();
        el.focus();
        // The day reads slowly, as the web app's database does on a busy device, so it doesn't redraw between the steps
        // and Undo: its next drawing has the block where it started.
        const all = t.db.all.bind(t.db);
        let slow = true;
        vi.spyOn(t.db, 'all').mockImplementation(async (sql, params) => {
          if (slow) await wait(150);
          return all(sql, params);
        });
        await userEvent.keyboard('{ArrowDown}{ArrowDown}');
        expect(await screen.findByText('Write the report is now 4:30pm to 5:30pm.')).toBeVisible();
        await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
        await waitFor(async () => expect(await saved(t)).toMatchObject({ start: at('16:00'), end: at('17:00') }));
        slow = false;
        expect(await movable(/^Write the report, 4pm to 5pm/)).toBeVisible();
      });

      it('Enter opens the task, and arrow keys still move it', async () => {
        const t = await open(day, { layout });
        const el = await movable();
        el.focus();
        // On phone the first Enter selects it, as a tap does.
        await userEvent.keyboard(layout === 'phone' ? '{Enter}{Enter}' : '{Enter}');
        await userEvent.click(within(await taskPopup('Write the report')).getByRole('button', { name: 'Cancel' }));
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        el.focus();
        await userEvent.keyboard('{ArrowDown}');
        expect(await screen.findByText('Write the report is now 4:15pm to 5:15pm.')).toBeVisible();
        expect(await saved(t)).toMatchObject({ start: at('16:15'), end: at('17:15') });
      });

      it("snaps to the day's suggested time, shown while dragging", async () => {
        const t = await open(day, { layout });
        // 50 minutes, 4:50pm, within 20 minutes of 5pm: the first open hour of a weekday evening.
        press(await movable(), layout);
        fireEvent.pointerMove(window, { clientY: 300 + dayPx(50, layout) });
        expect(await screen.findByText('Suggested 5pm')).toBeVisible();
        expect(await movable(/^Write the report, 5pm to 6pm/)).toHaveClass('lifted');
        fireEvent.pointerUp(window, { clientY: 300 + dayPx(50, layout) });
        // Put down at once, where it was let go, while its new time saves.
        expect(screen.getByRole(layout === 'phone' ? 'slider' : 'button', { name: /^Write the report, 5pm to 6pm/ })).not.toHaveClass('lifted');
        await waitFor(async () => expect(await saved(t)).toMatchObject({ start: at('17:00'), end: at('18:00') }));
        expect(screen.queryByText('Suggested 5pm')).toBeNull();
      });

      it('a block grabbed again before its last drop is saved stays lifted when that save lands', async () => {
        const t = await open(day, { layout });
        const now = (name: RegExp) => screen.getByRole(layout === 'phone' ? 'slider' : 'button', { name });
        await drag(await movable(), 30, layout);
        // Its bottom edge, grabbed where it landed before that drop's save is back.
        press(edge(now(/^Write the report, 4:30pm to 5:30pm/), layout), layout);
        fireEvent.pointerMove(window, { clientY: 300 + dayPx(30, layout) });
        expect(now(/^Write the report, 4:30pm to 6pm/)).toHaveClass('lifted');
        // The drop's save lands, and the day draws it, while the edge is still held.
        await waitFor(async () => expect(await saved(t)).toMatchObject({ start: at('16:30'), end: at('17:30') }));
        await act(() => wait(50));
        expect(now(/^Write the report, 4:30pm to 6pm/)).toHaveClass('lifted');
        fireEvent.pointerUp(window, { clientY: 300 + dayPx(30, layout) });
        await waitFor(async () => expect(await saved(t)).toMatchObject({ start: at('16:30'), end: at('18:00') }));
      });

      it('the bottom edge changes its length, and a time outside available hours says so', async () => {
        const t = await open(day, { layout });
        await drag(edge(await movable(), layout), 30, layout);
        expect(await screen.findByText('Write the report is now 4pm to 5:30pm.')).toBeVisible();
        expect(await saved(t)).toMatchObject({ start: at('16:00'), end: at('17:30') });
        // Five and a half hours: 9:30pm, running past 10pm when the day closes.
        await drag(await movable(/^Write the report, 4pm to 5:30pm/), 330, layout);
        expect(await screen.findByText("Write the report is now 9:30pm to 11pm. That's outside your available hours.")).toBeVisible();
      });

      it('arrow keys move it, Shift and arrows change its length, and Undo takes the steps back together', async () => {
        const t = await open(async (w) => {
          await day(w);
          await w.create('task', { kind: 'one_off', title: 'Paint the fence' }, 't2');
          await block(w, 'b2', 't2', '16:15', '16:30');
        }, { layout });
        (await movable()).focus();
        await userEvent.keyboard('{ArrowDown}{ArrowDown}{Shift>}{ArrowDown}{/Shift}');
        expect(await screen.findByText('Write the report is now 4:30pm to 5:45pm.')).toBeVisible();
        expect(await saved(t)).toMatchObject({ start: at('16:30'), end: at('17:45') });
        // Now after Paint the fence, and still the one with focus.
        expect(await movable(/^Write the report, 4:30pm to 5:45pm/)).toHaveFocus();
        await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
        await waitFor(async () => expect(await saved(t)).toMatchObject({ start: at('16:00'), end: at('17:00') }));
      });

      it('arrow steps in a row are one step in the undo history, and a nudge after focus left is another', async () => {
        const t = await open(day, { layout });
        const el = await movable();
        el.focus();
        await userEvent.keyboard('{ArrowDown}{ArrowDown}');
        expect(await screen.findByText('Write the report is now 4:30pm to 5:30pm.')).toBeVisible();
        act(() => el.blur());
        el.focus();
        await userEvent.keyboard('{ArrowDown}');
        expect(await screen.findByText('Write the report is now 4:45pm to 5:45pm.')).toBeVisible();
        expect((await t.history.undo()).kind).toBe('done');
        expect(await saved(t)).toMatchObject({ start: at('16:30'), end: at('17:30') });
        expect((await t.history.undo()).kind).toBe('done');
        expect(await saved(t)).toMatchObject({ start: at('16:00'), end: at('17:00') });
      });

      it('a step pressed while the one before is still saving counts on from it, and Undo takes them all back', async () => {
        const t = await open(day, { layout });
        const el = await movable();
        el.focus();
        // The second step's save waits, as on a slow device, so the first step's position shows while it does.
        const transaction = t.db.transaction.bind(t.db);
        let writes = 0;
        let release = () => undefined as void;
        vi.spyOn(t.db, 'transaction').mockImplementation(async (fn) => {
          if (++writes === 2) await new Promise<void>((r) => (release = r));
          return transaction(fn);
        });
        fireEvent.keyDown(el, { key: 'ArrowDown' });
        fireEvent.keyDown(el, { key: 'ArrowDown' });
        expect(await movable(/^Write the report, 4:15pm to 5:15pm/)).toBe(el);
        fireEvent.keyDown(el, { key: 'ArrowDown' });
        release();
        expect(await screen.findByText('Write the report is now 4:45pm to 5:45pm.')).toBeVisible();
        expect(await saved(t)).toMatchObject({ start: at('16:45'), end: at('17:45') });
        await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
        await waitFor(async () => expect(await saved(t)).toMatchObject({ start: at('16:00'), end: at('17:00') }));
      });

      it('a nudge after focus has left the block is a change of its own, with its own Undo', async () => {
        const t = await open(day, { layout });
        const el = await movable();
        el.focus();
        await userEvent.keyboard('{ArrowDown}');
        expect(await screen.findByText('Write the report is now 4:15pm to 5:15pm.')).toBeVisible();
        act(() => el.blur());
        el.focus();
        await userEvent.keyboard('{ArrowDown}');
        expect(await screen.findByText('Write the report is now 4:30pm to 5:30pm.')).toBeVisible();
        await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
        await waitFor(async () => expect(await saved(t)).toMatchObject({ start: at('16:15'), end: at('17:15') }));
      });

      it('a past block stays put', async () => {
        const t = await open(
          async (w) => {
            await task(w, 't3', 'Rake the leaves');
            await block(w, 'b3', 't3', '10:00', '11:00');
            await w.create('block_outcome', { result: 'done', answered_at: at('11:00') }, outcomeId('b3'));
          },
          { layout },
        );
        const el = await report(/^Rake the leaves, 10am to 11am/);
        expect(el).not.toHaveAccessibleDescription(/drag/i);
        expect(el.querySelector('.evh, .rz')).toBeNull();
        await drag(el, 60, layout);
        el.focus();
        await userEvent.keyboard('{ArrowDown}{Shift>}{ArrowDown}{/Shift}');
        expect(await saved(t, 'b3')).toMatchObject({ start: at('10:00'), end: at('11:00') });
        expect(screen.queryByText(/is now/)).toBeNull();
      });

      it('the block under way keeps its start, and its end still changes, though never to before now', async () => {
        const t = await open(
          async (w) => {
            await task(w, 't1', 'Write the report');
            await block(w, 'b1', 't1', '13:00', '15:00');
          },
          { layout },
        );
        const el = await report(/^Now, Write the report, 1pm to 3pm/);
        expect(el).toHaveAccessibleDescription(layout === 'phone' ? 'Hold its handle and drag to change its length.' : 'Drag its bottom edge, or use Shift and the up and down arrow keys, to change its length.');
        await drag(el, 60, layout);
        el.focus();
        await userEvent.keyboard('{ArrowDown}');
        expect(await saved(t)).toMatchObject({ start: at('13:00'), end: at('15:00') });
        expect(screen.queryByText(/is now/)).toBeNull();

        await drag(edge(el, layout), 30, layout);
        expect(await screen.findByText('Write the report is now 1pm to 3:30pm.')).toBeVisible();
        expect(await saved(t)).toMatchObject({ start: at('13:00'), end: at('15:30') });
        const longer = await report(/^Now, Write the report, 1pm to 3:30pm/);
        longer.focus();
        // Eight steps back from 3:30pm would be 1:30pm; it stops at 2pm, now.
        await userEvent.keyboard(`{Shift>}${'{ArrowUp}'.repeat(8)}{/Shift}`);
        await waitFor(async () => expect(await saved(t)).toMatchObject({ start: at('13:00'), end: at('14:00') }));
      });

      it('a block running past midnight stays put, since only today is drawn', async () => {
        const t = await open(
          async (w) => {
            await task(w, 't1', 'Write the report');
            await w.create('time_block', { task_id: 't1', start: at('23:30'), end: at('00:30', '2026-11-03'), tz: ZONE }, 'b1');
          },
          { layout },
        );
        const el = await report();
        expect(el.querySelector('.evh, .rz')).toBeNull();
        el.focus();
        await userEvent.keyboard('{ArrowUp}{Shift>}{ArrowUp}{/Shift}');
        expect(await saved(t)).toMatchObject({ start: at('23:30'), end: at('00:30', '2026-11-03') });
        expect(screen.queryByText(/is now/)).toBeNull();
      });
    });
  }

  it('on phone, a block still to come is a slider, as on Week, so VoiceOver can move it, and Enter or a tap selects it, then opens it', async () => {
    const t = await open(day, { layout: 'phone' });
    const el = await report(/^Write the report, 4pm to 5pm/, 'slider');
    expect(el).toHaveAttribute('aria-orientation', 'vertical');
    expect(el).toHaveAttribute('aria-valuetext', '4pm to 5pm');
    const before = Number(el.getAttribute('aria-valuenow'));
    // VoiceOver's swipe up sends Up, which raises the value and moves the block earlier.
    el.focus();
    await userEvent.keyboard('{ArrowUp}');
    expect(await screen.findByText('Write the report is now 3:45pm to 4:45pm.')).toBeVisible();
    expect(await saved(t)).toMatchObject({ start: at('15:45'), end: at('16:45') });
    const moved = await report(/^Write the report, 3:45pm to 4:45pm/, 'slider');
    expect(moved).toHaveAttribute('aria-valuetext', '3:45pm to 4:45pm');
    expect(Number(moved.getAttribute('aria-valuenow'))).toBe(before + 15);
    // A slider has no click of its own for a keyboard, so Enter and Space select it as a tap does, and then open it.
    moved.focus();
    await userEvent.keyboard('{Enter}');
    await waitFor(() => expect(moved).toHaveAccessibleName(/Selected\.$/));
    expect(screen.queryByRole('dialog')).toBeNull();
    for (const key of ['{Enter}', ' ']) {
      moved.focus();
      await userEvent.keyboard(key);
      await userEvent.click(within(await taskPopup('Write the report')).getByRole('button', { name: 'Cancel' }));
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    }
    await userEvent.click(moved);
    await taskPopup('Write the report');
  });

  it('on phone, a finger that moves before the hold scrolls instead, and a hold let go in place opens its menu, not the task', async () => {
    holdTimers();
    const t = await open(day, { layout: 'phone' });
    const el = await report(undefined, 'slider');
    fireEvent.pointerDown(el, { clientY: 300, button: 0, pointerType: 'touch' });
    fireEvent.pointerMove(window, { clientY: 330, pointerType: 'touch' });
    await pass(450);
    expect(el).not.toHaveClass('lifted');
    fireEvent.pointerMove(window, { clientY: 360, pointerType: 'touch' });
    fireEvent.pointerUp(window, { clientY: 360, pointerType: 'touch' });
    expect(await saved(t)).toMatchObject({ start: at('16:00') });
    expect(screen.queryByRole('dialog')).toBeNull();

    press(el, 'phone');
    fireEvent.pointerMove(window, { clientY: 302 });
    expect(el).toHaveClass('lifted');
    fireEvent.pointerUp(window, { clientY: 302 });
    fireEvent.click(el);
    expect(screen.queryByRole('dialog', { name: 'Write the report' })).toBeNull();
    expect(el).not.toHaveClass('lifted');
    expect(await screen.findByRole('menu', { name: 'Write the report' })).toBeVisible();
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
    // Taps a moment later select it and open it, as before.
    await pass(450);
    await openFromDay(el, 'phone');
    await taskPopup('Write the report');
  });

  it('on phone, a short tap selects it and moves nothing, a second opens the task, and a hold lifts it with one light tap from the device', async () => {
    holdTimers();
    const t = await open(day, { layout: 'phone' });
    const el = await report(undefined, 'slider');
    fireEvent.pointerDown(el, { clientY: 300, button: 0 });
    await pass(100);
    fireEvent.pointerUp(window, { clientY: 300 });
    fireEvent.click(el);
    expect(await screen.findByRole('button', { name: 'Details' })).toBeVisible();
    expect(screen.queryByRole('dialog')).toBeNull();
    fireEvent.click(el);
    await taskPopup('Write the report');
    expect(el).not.toHaveClass('lifted');
    expect(t.platform.haptics).toEqual([]);
    await userEvent.click(within(await dialog('Write the report')).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    // Held, then moved: it drags, and opens nothing. The tap comes from the platform, which on an iPhone is its
    // Taptic Engine, since iPhones ignore the browser's vibrate.
    await drag(el, 22, 'phone');
    fireEvent.click(el);
    expect(t.platform.haptics).toEqual(['light']);
    expect(await screen.findByText('Write the report is now 4:15pm to 5:15pm.')).toBeVisible();
    expect(await saved(t)).toMatchObject({ start: at('16:15'), end: at('17:15') });
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('on desktop a half-hour block has its time and an edge to drag, at the size the calendar opens at', async () => {
    await open(async (w) => {
      await task(w, 't1', 'Write the report');
      await block(w, 'b1', 't1', '16:00', '16:30');
    });
    const el = await report();
    expect(el).toHaveTextContent('4pm to 4:30pm');
    expect(el.querySelector('.evh')).not.toBeNull();
  });

  describe('a 15-minute block, drawn too short for an edge to drag', () => {
    const short = async (w: Writer) => {
      await task(w, 't1', 'Write the report');
      await block(w, 'b1', 't1', '16:00', '16:15');
    };

    it('on desktop moves from wherever it is pressed, and Shift and arrows change its length', async () => {
      const t = await open(short);
      const el = await report();
      expect(el).toHaveClass('compact');
      expect(el.querySelector('.evh')).toBeNull();
      expect(el).toHaveAccessibleDescription('Drag it to move it. Up and down arrow keys move it, and Shift and arrows change its length.');
      // Half an hour: start and end both move.
      await drag(el, 30, 'desktop');
      expect(await screen.findByText('Write the report is now 4:30pm to 4:45pm.')).toBeVisible();
      expect(await saved(t)).toMatchObject({ start: at('16:30'), end: at('16:45') });
      const moved = await report(/^Write the report, 4:30pm to 4:45pm/);
      moved.focus();
      await userEvent.keyboard('{Shift>}{ArrowDown}{/Shift}');
      expect(await screen.findByText('Write the report is now 4:30pm to 5pm.')).toBeVisible();
    });

    it('under way on desktop, says Shift and arrows change its length', async () => {
      await open(async (w) => {
        await task(w, 't1', 'Write the report');
        await block(w, 'b1', 't1', '13:50', '14:05');
      });
      const el = await report(/^Now, Write the report, 1:50pm to 2:05pm/);
      expect(el.querySelector('.evh')).toBeNull();
      expect(el).toHaveAccessibleDescription('Use Shift and the up and down arrow keys to change its length.');
    });

    it('on phone is held, then dragged, as a taller one is', async () => {
      const t = await open(short, { layout: 'phone' });
      const el = await report(undefined, 'slider');
      expect(el.querySelector('.rz')).toBeNull();
      expect(el).toHaveAccessibleDescription('Tap to select it, and again to open it. Hold it, then drag to move it.');
      await drag(el, 30, 'phone');
      expect(await screen.findByText('Write the report is now 4:30pm to 4:45pm.')).toBeVisible();
      expect(await saved(t)).toMatchObject({ start: at('16:30'), end: at('16:45') });
    });
  });

  describe('on desktop', () => {
    it('a press that moves less than a few pixels is still a click: it opens the task, and nothing moves', async () => {
      const t = await open(day);
      const el = await report();
      // 4px is 8 minutes at this zoom, which would round to a quarter hour if it counted as a drag.
      fireEvent.pointerDown(el, { clientX: 100, clientY: 300, button: 0 });
      fireEvent.pointerMove(window, { clientX: 102, clientY: 304 });
      expect(el).not.toHaveClass('lifted');
      fireEvent.pointerUp(window, { clientX: 102, clientY: 304 });
      fireEvent.click(el);
      await taskPopup('Write the report');
      expect(await saved(t)).toMatchObject({ start: at('16:00'), end: at('17:00') });
      expect(screen.queryByText(/^Write the report is now/)).toBeNull();
    });

    it('a press that moves further before the hold is still a click; held, it lifts, and opens nothing let go where it started', async () => {
      const t = await open(day);
      const el = await report();
      // 12px would be 24 minutes, were it a drag.
      fireEvent.pointerDown(el, { clientX: 100, clientY: 300, button: 0 });
      fireEvent.pointerMove(window, { clientX: 108, clientY: 312 });
      expect(el).not.toHaveClass('lifted');
      fireEvent.pointerUp(window, { clientX: 108, clientY: 312 });
      fireEvent.click(el);
      await userEvent.click(within(await taskPopup('Write the report')).getByRole('button', { name: 'Cancel' }));
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

      holdDown(el, { clientX: 100, clientY: 300 });
      fireEvent.pointerMove(window, { clientX: 108, clientY: 300 });
      expect(el).toHaveClass('lifted');
      fireEvent.pointerMove(window, { clientX: 100, clientY: 300 });
      fireEvent.pointerUp(window, { clientX: 100, clientY: 300 });
      fireEvent.click(el);
      expect(el).not.toHaveClass('lifted');
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(await saved(t)).toMatchObject({ start: at('16:00'), end: at('17:00') });
    });
  });
});
