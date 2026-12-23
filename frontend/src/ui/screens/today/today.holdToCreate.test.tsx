import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { listRecords, setWeekPick } from '../../../core/records';
import type { Writer } from '../../../core/records';
import type { Layout } from '../../app/registry';
import { holdTimers, pass } from '../../app/testing';
import { GRAB_PX } from '../../components/weekgrid';
import { DAY, at, task, block, open, taskPopup, dayPx } from './today-testing';

afterEach(cleanup);

const dayY = (time: string, layout: Layout) => {
  const [h, m] = time.split(':').map(Number);
  return dayPx(h! * 60 + (m ?? 0) - 420, layout);
};

describe('hold to create on the timeline', () => {
  beforeEach(holdTimers);
  afterEach(() => void vi.useRealTimers());
  const day = async (w: Writer) => {
    await task(w, 't1', 'Write the report');
    await block(w, 'b1', 't1', '16:00', '17:00');
  };
  const timeline = () => document.querySelector<HTMLElement>('.day')!;
  const draft = () => document.querySelector<HTMLElement>('.cev.holddraft');
  const y = (time: string, layout: Layout) => dayY(time, layout);
  const kind = (layout: Layout) => (layout === 'phone' ? 'touch' : 'mouse');
  // The first render in a run also loads the modules, so it gets longer.
  const ready = (layout: Layout) => screen.findByRole(layout === 'phone' ? 'slider' : 'button', { name: /^Write the report, 4pm to 5pm/ }, { timeout: 5000 });
  const press = (time: string, layout: Layout, pointerId = 1) =>
    fireEvent.pointerDown(timeline(), { clientX: 100, clientY: y(time, layout), button: 0, pointerType: kind(layout), pointerId });
  const hold = async (time: string, layout: Layout) => {
    await ready(layout);
    press(time, layout);
    await pass(450);
  };
  const letGo = (time: string, layout: Layout) => fireEvent.pointerUp(window, { clientX: 100, clientY: y(time, layout), pointerType: kind(layout), pointerId: 1 });

  for (const layout of ['desktop', 'phone'] as const) {
    describe(`on ${layout}`, () => {
      it('a hold on empty space drafts an hour from the quarter hour under it, with one light tap, and letting go opens Capture there; Save puts an Inbox item and its block there', async () => {
        const t = await open(day, { layout });
        await hold('17:46', layout);
        await waitFor(() => expect(draft()).toHaveClass('blk', 's-placing', 'pop'));
        expect(draft()).toHaveTextContent('Untitled');
        expect(draft()).toHaveAttribute('data-tip', '5:45pm to 6:45pm');
        expect(document.querySelector('.holdring')).not.toBeNull();
        expect(t.platform.haptics).toEqual(['light']);
        letGo('17:46', layout);
        const capture = await screen.findByRole('dialog', { name: 'Capture' });
        expect(within(capture).getByText('Today, 5:45pm to 6:45pm')).toBeVisible();
        const field = within(capture).getByRole('combobox', { name: 'Capture to Inbox' });
        await waitFor(() => expect(field).toHaveFocus());
        await userEvent.type(field, 'Book dentist');
        expect(draft()).toHaveTextContent('Book dentist');
        await userEvent.keyboard('{Enter}');
        expect(await screen.findByText('Saved Book dentist to Inbox for today, 5:45pm.')).toBeVisible();
        expect(draft()).toBeNull();
        const saved = await screen.findByRole(layout === 'phone' ? 'slider' : 'button', { name: 'Book dentist, Inbox, 5:45pm to 6:45pm.' });
        expect(saved).toHaveClass('k-inbox');
        expect(await listRecords(t.db, 'task')).toEqual(expect.arrayContaining([expect.objectContaining({ kind: 'inbox', title: 'Book dentist', estimate_min: 60 })]));
      });

      it('a hold on time gone by drafts nothing, with no tap, and a toast says why', async () => {
        const t = await open(day, { layout });
        await hold('13:00', layout);
        expect(draft()).toBeNull();
        expect(await screen.findByText("Couldn't add a block: that time has gone by.")).toBeVisible();
        expect(t.platform.haptics).toEqual([]);
      });

      it('a draft that overlaps a block keeps its hour, sits beside it, and Capture says by how much; Cancel takes it away, saving nothing', async () => {
        const t = await open(day, { layout });
        await hold('15:30', layout);
        await waitFor(() => expect(draft()).toHaveAttribute('data-tip', '3:30pm to 4:30pm'));
        expect(draft()!.style.left).toBe('50%');
        letGo('15:30', layout);
        const capture = await screen.findByRole('dialog', { name: 'Capture' });
        expect(within(capture).getByText('Overlaps Write the report by 30m.')).toBeVisible();
        await userEvent.click(within(capture).getByRole('button', { name: 'Cancel' }));
        await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Capture' })).toBeNull());
        expect(draft()).toBeNull();
        expect((await listRecords(t.db, 'task')).filter((x) => x.kind === 'inbox')).toEqual([]);
      });

      it('Capture’s search lists To schedule, and picking a task there places it in the drafted time instead, with Undo', async () => {
        const t = await open(
          async (w) => {
            await day(w);
            await w.create('project', { title: 'Report', state: 'active', start: '2026-10-01', end: '2026-12-31' }, 'p');
            await task(w, 't2', 'Draft the summary', { estimate_min: 30 });
            await setWeekPick(w, DAY, 't2', 30);
          },
          { layout },
        );
        // With work to schedule, the phone's blocks are buttons, so the day is ready once the block is drawn at all.
        await screen.findByLabelText(/^Write the report, 4pm to 5pm/, {}, { timeout: 5000 });
        press('17:46', layout);
        await pass(450);
        letGo('17:46', layout);
        const capture = await screen.findByRole('dialog', { name: 'Capture' });
        const option = await within(capture).findByRole('option', { name: 'Draft the summary, Project · 30m, Fits' });
        if (layout === 'desktop') {
          await userEvent.keyboard('{ArrowDown}');
          expect(option).toHaveAttribute('aria-selected', 'true');
          await userEvent.keyboard('{Enter}');
        } else await userEvent.click(option);
        expect(await screen.findByText('Placed Draft the summary on Mon Nov 2, 5:45pm.')).toBeVisible();
        expect(draft()).toBeNull();
        expect(await screen.findByLabelText(/^Draft the summary, 5:45pm to 6:15pm/)).toBeVisible();
        expect((await listRecords(t.db, 'task')).filter((x) => x.kind === 'inbox')).toEqual([]);
        await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
        await waitFor(() => expect(screen.queryByLabelText(/^Draft the summary, 5:45pm/)).toBeNull());
      });

      it('a tap or a click on empty space drafts nothing', async () => {
        const t = await open(day, { layout });
        await ready(layout);
        press('18:00', layout);
        await pass(100);
        letGo('18:00', layout);
        await pass(400);
        expect(draft()).toBeNull();
        expect(screen.queryByRole('dialog')).toBeNull();
        expect(t.platform.haptics).toEqual([]);
      });
    });
  }

  it('on phone, a press let go after the hold drafts there and opens Capture, though a busy page hasn’t run the hold’s timer yet', async () => {
    await open(day, { layout: 'phone' });
    await ready('phone');
    // The timer stands still while the clock moves on, as on a page too busy to run it: the release's own time says it
    // was held long enough.
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    try {
      press('17:46', 'phone');
      vi.setSystemTime(Date.now() + 500);
      letGo('17:46', 'phone');
    } finally {
      vi.useRealTimers();
    }
    expect(within(await screen.findByRole('dialog', { name: 'Capture' })).getByText('Today, 5:45pm to 6:45pm')).toBeVisible();
  });

  it('on phone, the draft goes up the page above Capture, at once with Reduce Motion and smoothly without', async () => {
    const scrolled = vi.fn();
    Element.prototype.scrollIntoView = scrolled;
    try {
      for (const reduce of [true, false]) {
        vi.stubGlobal('matchMedia', (query: string) => ({ matches: reduce && query === '(prefers-reduced-motion: reduce)', addEventListener() {}, removeEventListener() {} }));
        scrolled.mockClear();
        await open(day, { layout: 'phone' });
        await hold('17:46', 'phone');
        letGo('17:46', 'phone');
        await screen.findByRole('dialog', { name: 'Capture' });
        await waitFor(() => expect(scrolled).toHaveBeenCalledWith({ block: 'start', behavior: reduce ? 'auto' : 'smooth' }));
        cleanup();
      }
    } finally {
      vi.unstubAllGlobals();
      delete (Element.prototype as Partial<Element>).scrollIntoView;
    }
  });

  it('on phone, the draft follows the finger in quarter hours after the tap, and keeps its hour', async () => {
    await open(day, { layout: 'phone' });
    await hold('17:46', 'phone');
    await waitFor(() => expect(draft()).not.toBeNull());
    fireEvent.pointerMove(window, { clientX: 100, clientY: y('17:46', 'phone') + 3, pointerType: 'touch', pointerId: 1 });
    expect(draft()).toHaveAttribute('data-tip', '5:45pm to 6:45pm');
    fireEvent.pointerMove(window, { clientX: 100, clientY: y('17:46', 'phone') + dayPx(30, 'phone'), pointerType: 'touch', pointerId: 1 });
    await waitFor(() => expect(draft()).toHaveAttribute('data-tip', '6:15pm to 7:15pm'));
    letGo('18:16', 'phone');
    expect(within(await screen.findByRole('dialog', { name: 'Capture' })).getByText('Today, 6:15pm to 7:15pm')).toBeVisible();
  });

  it('on phone, a finger that moves 8pt before the hold scrolls, and a second finger pinches: neither drafts anything', async () => {
    const t = await open(day, { layout: 'phone' });
    await ready('phone');
    press('18:00', 'phone');
    fireEvent.pointerMove(window, { clientX: 100, clientY: y('18:00', 'phone') + 9, pointerType: 'touch', pointerId: 1 });
    await pass(450);
    expect(draft()).toBeNull();
    letGo('18:00', 'phone');

    press('18:00', 'phone');
    press('19:00', 'phone', 2);
    await pass(450);
    expect(draft()).toBeNull();
    expect(t.platform.haptics).toEqual([]);
  });

  const moveTo = (time: string, x = 100) => fireEvent.pointerMove(window, { clientX: x, clientY: y(time, 'desktop'), pointerType: 'mouse', pointerId: 1 });

  it('on desktop, a mouse pressed on empty time and dragged down draws the draft at once, over the quarter hours from the press to the pointer, with no ring or tap; letting go opens Capture with that time, and Save keeps it', async () => {
    const t = await open(day);
    await ready('desktop');
    press('17:46', 'desktop');
    moveTo('17:58');
    await waitFor(() => expect(draft()).toHaveAttribute('data-tip', '5:45pm to 6pm'));
    moveTo('18:20');
    await waitFor(() => expect(draft()).toHaveAttribute('data-tip', '5:45pm to 6:30pm'));
    expect(draft()).toHaveTextContent('Untitled');
    expect(draft()).toHaveClass('blk', 's-placing');
    expect(draft()).not.toHaveClass('pop');
    expect(document.querySelector('.holdring')).toBeNull();
    await pass(450);
    expect(draft()).toHaveAttribute('data-tip', '5:45pm to 6:30pm');
    letGo('18:20', 'desktop');
    const capture = await screen.findByRole('dialog', { name: 'Capture' });
    expect(within(capture).getByText('Today, 5:45pm to 6:30pm')).toBeVisible();
    await userEvent.type(within(capture).getByRole('combobox', { name: 'Capture to Inbox' }), 'Book dentist');
    await userEvent.keyboard('{Enter}');
    expect(await screen.findByText('Saved Book dentist to Inbox for today, 5:45pm.')).toBeVisible();
    expect(await listRecords(t.db, 'task')).toEqual(expect.arrayContaining([expect.objectContaining({ kind: 'inbox', title: 'Book dentist', estimate_min: 45 })]));
    expect(t.platform.haptics).toEqual([]);
  });

  it('on desktop, a mouse dragged up draws from the pointer to the press, and never into time gone by', async () => {
    await open(day);
    await ready('desktop');
    press('18:20', 'desktop');
    moveTo('17:50');
    await waitFor(() => expect(draft()).toHaveAttribute('data-tip', '5:45pm to 6:30pm'));
    // It's 2pm.
    moveTo('12:00');
    await waitFor(() => expect(draft()).toHaveAttribute('data-tip', '2pm to 6:30pm'));
    letGo('12:00', 'desktop');
    expect(within(await screen.findByRole('dialog', { name: 'Capture' })).getByText('Today, 2pm to 6:30pm')).toBeVisible();
  });

  it('on desktop, a mouse that moves 6px and no further draws the shortest block, a quarter hour, from where it was pressed', async () => {
    await open(day);
    await ready('desktop');
    press('18:00', 'desktop');
    moveTo('18:00', 106);
    await waitFor(() => expect(draft()).toHaveAttribute('data-tip', '6pm to 6:15pm'));
    letGo('18:00', 'desktop');
    expect(within(await screen.findByRole('dialog', { name: 'Capture' })).getByText('Today, 6pm to 6:15pm')).toBeVisible();
  });

  it('on desktop, Esc while dragging takes the draft away, and letting go then opens nothing', async () => {
    await open(day);
    await ready('desktop');
    press('18:00', 'desktop');
    moveTo('19:00');
    await waitFor(() => expect(draft()).not.toBeNull());
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(draft()).toBeNull());
    moveTo('19:30');
    letGo('19:30', 'desktop');
    await pass(100);
    expect(draft()).toBeNull();
    expect(screen.queryByRole('dialog', { name: 'Capture' })).toBeNull();
  });

  it('on desktop, a drag across a block draws over it, beside it, and Capture says by how much without asking', async () => {
    await open(day);
    await ready('desktop');
    press('15:30', 'desktop');
    moveTo('16:20');
    await waitFor(() => expect(draft()).toHaveAttribute('data-tip', '3:30pm to 4:30pm'));
    expect(draft()!.style.left).toBe('50%');
    letGo('16:20', 'desktop');
    const capture = await screen.findByRole('dialog', { name: 'Capture' });
    expect(within(capture).getByText('Overlaps Write the report by 30m.')).toBeVisible();
    await userEvent.type(within(capture).getByRole('combobox', { name: 'Capture to Inbox' }), 'Call the bank{Enter}');
    expect(await screen.findByText('Saved Call the bank to Inbox for today, 3:30pm.')).toBeVisible();
    expect(screen.queryByText('Schedule both at the same time?')).toBeNull();
  });

  it('on desktop, a drag wholly in time gone by draws nothing, and a toast says why', async () => {
    await open(day);
    await ready('desktop');
    press('12:00', 'desktop');
    moveTo('13:00');
    await pass(50);
    expect(draft()).toBeNull();
    letGo('13:00', 'desktop');
    expect(await screen.findByText("Couldn't add a block: that time has gone by.")).toBeVisible();
    expect(screen.queryByRole('dialog', { name: 'Capture' })).toBeNull();
  });

  it('on desktop, a drag while a block is open draws nothing', async () => {
    await open(day);
    await userEvent.click(await ready('desktop'));
    await taskPopup('Write the report');
    press('18:00', 'desktop');
    moveTo('19:00');
    await pass(50);
    expect(draft()).toBeNull();
  });

  it('on desktop, Esc in Capture takes the draft away', async () => {
    await open(day);
    await hold('18:00', 'desktop');
    await waitFor(() => expect(draft()).not.toBeNull());
    letGo('18:00', 'desktop');
    await screen.findByRole('dialog', { name: 'Capture' });
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(draft()).toBeNull());
  });

  it('on phone, a hold on a block still lifts the block to move it, and drafts nothing; nor does a hold while it moves', async () => {
    const t = await open(day, { layout: 'phone' });
    const el = await ready('phone');
    fireEvent.pointerDown(el, { clientY: 300, button: 0, pointerType: 'touch', pointerId: 1 });
    await pass(450);
    expect(el).toHaveClass('lifted');
    press('19:00', 'phone', 2);
    await pass(450);
    expect(draft()).toBeNull();
    expect(t.platform.haptics).toEqual(['light']);
  });

  it('on desktop, a mouse held still on a block lifts nothing and drafts nothing, so letting go opens it, and moved it lifts at once', async () => {
    await open(day);
    const el = await ready('desktop');
    const at = { clientY: y('16:30', 'desktop'), pointerType: 'mouse', pointerId: 1 };
    fireEvent.pointerDown(el, { ...at, clientX: 100, button: 0 });
    await pass(450);
    expect(el).not.toHaveClass('lifted');
    expect(draft()).toBeNull();
    fireEvent.pointerUp(window, { ...at, clientX: 100 });
    fireEvent.click(el);
    await taskPopup('Write the report');
    expect(draft()).toBeNull();
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    fireEvent.pointerDown(el, { ...at, clientX: 100, button: 0 });
    fireEvent.pointerMove(window, { ...at, clientX: 100 + GRAB_PX });
    await waitFor(() => expect(el).toHaveClass('lifted'));
    fireEvent.pointerUp(window, { ...at, clientX: 100 + GRAB_PX });
    // Sideways, so it moved nothing.
    await waitFor(() => expect(el).not.toHaveClass('lifted'));
    expect(screen.queryByRole('dialog', { name: 'Capture' })).toBeNull();
    expect(draft()).toBeNull();
  });

  // A hold on a block is the block's own: it moves it, or opens its menu, and never drafts, even on one that doesn't
  // move or whose time has gone by.
  it('on phone, a hold let go in place on a block opens its menu and drafts nothing, on a block that moves and one gone by', async () => {
    const t = await open(
      async (w) => {
        await day(w);
        await block(w, 'b0', 't1', '11:00', '12:00');
      },
      { layout: 'phone' },
    );
    const holdOn = async (el: HTMLElement, time: string) => {
      fireEvent.pointerDown(el, { clientX: 100, clientY: y(time, 'phone'), button: 0, pointerType: 'touch', pointerId: 1 });
      await pass(450);
      expect(el).toHaveClass('lifted');
      letGo(time, 'phone');
      fireEvent.click(el);
      expect(await screen.findByRole('menu', { name: 'Write the report' })).toBeVisible();
      expect(draft()).toBeNull();
      expect(screen.queryByRole('dialog', { name: 'Capture' })).toBeNull();
      expect(screen.queryByRole('dialog', { name: 'Write the report' })).toBeNull();
      await userEvent.keyboard('{Escape}');
      await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
    };
    await holdOn(await ready('phone'), '16:30');
    await holdOn(await screen.findByRole('button', { name: /^Write the report, 11am to 12pm/ }), '11:30');
    expect(screen.queryByText("Couldn't add a block: that time has gone by.")).toBeNull();
    expect(t.platform.haptics).toEqual(['light', 'light']);
  });

  it('on desktop, a right-click on empty time does nothing new, and one on a block opens its menu and drafts nothing', async () => {
    await open(day);
    const el = await ready('desktop');
    const rightClick = async (on: HTMLElement, time: string) => {
      const point = { clientX: 100, clientY: y(time, 'desktop'), button: 2, pointerType: 'mouse', pointerId: 1 };
      fireEvent.pointerDown(on, point);
      const shown = fireEvent.contextMenu(on, point);
      await pass(450);
      fireEvent.pointerUp(window, point);
      return shown;
    };
    // The browser's own menu stays.
    expect(await rightClick(timeline(), '18:00')).toBe(true);
    expect(draft()).toBeNull();
    expect(screen.queryByRole('menu')).toBeNull();
    expect(screen.queryByRole('dialog')).toBeNull();

    expect(await rightClick(el, '16:30')).toBe(false);
    expect(await screen.findByRole('menu', { name: 'Write the report' })).toBeVisible();
    expect(el).not.toHaveClass('lifted');
    expect(draft()).toBeNull();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it.each(['desktop', 'phone'] as const)('on %s, a hold on another calendar’s event drafts nothing, as before', async (layout) => {
    const t = await open(
      async (w) => {
        await day(w);
        await w.create('calendar', { connected: true, events: [{ id: 'e1', calendar: 'g1', title: 'Quiz night', start: at('19:00'), end: at('20:00') }] }, 'calendar');
      },
      { layout },
    );
    await ready(layout);
    const event = [...document.querySelectorAll<HTMLElement>('.cev')].find((el) => el.textContent?.includes('Quiz night'))!;
    fireEvent.pointerDown(event, { clientX: 100, clientY: y('19:30', layout), button: 0, pointerType: kind(layout), pointerId: 1 });
    await pass(450);
    letGo('19:30', layout);
    expect(draft()).toBeNull();
    expect(screen.queryByRole('dialog', { name: 'Capture' })).toBeNull();
    expect(t.platform.haptics).toEqual([]);
  });
});
