import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CALENDAR_ID, getRecord, listRecords, outcomeId } from '../../../core/records';
import type { Writer } from '../../../core/records';
import { ZONE, at, NOW, task, block, open, dialog, taskPopup, openFromDay, raisedCard, dinner } from './today-testing';

afterEach(cleanup);

/** The phone's header menu, which holds the day's view and zoom. */
const phoneView = async (choice: string) => {
  await userEvent.click(await screen.findByRole('button', { name: 'View and week' }));
  await userEvent.click(await screen.findByRole('menuitem', { name: choice }));
};

describe('the timeline', () => {
  const day = async (w: Writer) => {
    await w.create('objective', { title: 'Write more', state: 'active' }, 'g');
    await w.create('project', { objective_id: 'g', title: 'Finish the essay', state: 'active', start: '2026-10-01', end: '2026-12-31' }, 'p');
    await task(w, 't1', 'Write the report');
    await block(w, 'b1', 't1', '16:00', '17:00');
  };

  it("a click on a task's block opens the task, to read and change it", async () => {
    await open(day);
    const el = await screen.findByRole('button', { name: /^Write the report, 4pm to 5pm/ });
    expect(el).toHaveAttribute('aria-haspopup', 'dialog');
    await userEvent.click(el);
    const popup = await taskPopup('Write the report');
    expect(screen.queryByRole('region', { name: 'Write the report' })).toBeNull();
    // The block's own time, what it belongs to and what can be done to it, above the task's fields.
    const section = within(popup).getByRole('region', { name: 'Time block' });
    expect(within(section).getByText('Mon Nov 2, 4pm to 5pm')).toBeVisible();
    expect(await within(section).findByText('Write more > Finish the essay')).toBeVisible();
    expect(within(section).getByRole('button', { name: 'Start now' })).toBeVisible();
    expect(within(section).getByRole('button', { name: 'Remove from calendar' })).toBeVisible();
    // Esc closes it, and focus goes back to the block.
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(screen.getByRole('button', { name: /^Write the report, 4pm to 5pm/ })).toHaveFocus();
  });

  it("Start now in a block's popup starts it now, keeping its length, with Undo", async () => {
    const t = await open(day);
    await userEvent.click(await screen.findByRole('button', { name: /^Write the report, 4pm to 5pm/ }));
    const popup = await taskPopup('Write the report');
    await userEvent.click(within(popup).getByRole('button', { name: 'Start now' }));
    expect(await screen.findByText('Started Write the report. It now runs 2pm to 3pm.')).toBeVisible();
    await waitFor(async () => expect((await getRecord(t.db, 'time_block', 'b1'))?.started_at).toBe(NOW));
    expect((await getRecord(t.db, 'time_block', 'b1'))?.start).toBe(NOW);
    // Started, it has nothing left to start.
    await waitFor(() => expect(within(popup).queryByRole('button', { name: /^Start/ })).toBeNull());
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(async () => expect((await getRecord(t.db, 'time_block', 'b1'))?.started_at).toBeNull());
    expect((await getRecord(t.db, 'time_block', 'b1'))?.start).toBe(at('16:00'));
  });

  describe('Start now while another block counts', () => {
    const counting = async (w: Writer) => {
      await day(w);
      await task(w, 't0', 'Paint the fence');
      await block(w, 'b0', 't0', '13:00', '15:00', { started_at: at('13:00') });
    };

    it("in a block's popup, stops that one at now and says so, and Undo puts both back", async () => {
      const t = await open(counting);
      await userEvent.click(await screen.findByRole('button', { name: /^Write the report, 4pm to 5pm/ }));
      const popup = await taskPopup('Write the report');
      await userEvent.click(within(popup).getByRole('button', { name: 'Start now' }));
      expect(await screen.findByText('Started Write the report. It now runs 2pm to 3pm. Stopped Paint the fence at 2pm.')).toBeVisible();
      await waitFor(async () => expect((await getRecord(t.db, 'time_block', 'b1'))?.started_at).toBe(NOW));
      expect((await getRecord(t.db, 'time_block', 'b0'))?.ended_at).toBe(NOW);
      expect(await getRecord(t.db, 'block_outcome', outcomeId('b0'))).toBeUndefined();

      await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
      await waitFor(async () => expect((await getRecord(t.db, 'time_block', 'b0'))?.ended_at).toBeNull());
      expect(await getRecord(t.db, 'time_block', 'b1')).toMatchObject({ started_at: null, start: at('16:00') });
    });

    it("in a block's popup, asks how the stopped one went once the popup closes, though nothing else changes then", async () => {
      await open(counting);
      await userEvent.click(await screen.findByRole('button', { name: /^Write the report, 4pm to 5pm/ }));
      const popup = await taskPopup('Write the report');
      await userEvent.click(within(popup).getByRole('button', { name: 'Start now' }));
      // Today has read the change: the Now card is on the new block, and the stopped one's question waits for the popup.
      const now = await screen.findByRole('region', { name: 'Current block' });
      expect(await within(now).findByRole('heading', { name: 'Write the report' })).toBeVisible();
      expect(screen.queryByRole('dialog', { name: 'Block ended' })).toBeNull();
      await userEvent.click(within(popup).getByRole('button', { name: 'Cancel' }));
      expect(within(await dialog('Block ended')).getByText('Paint the fence')).toBeVisible();
    });

    it('from the quick menu, then asks how the stopped one went, Partly starting from its estimate less the time spent', async () => {
      const t = await open(counting);
      fireEvent.contextMenu(await screen.findByRole('button', { name: /^Write the report, 4pm to 5pm/ }), { clientX: 200, clientY: 300 });
      await userEvent.click(await screen.findByRole('menuitem', { name: 'Start now' }));
      expect(await screen.findByText('Started Write the report. It now runs 2pm to 3pm. Stopped Paint the fence at 2pm.')).toBeVisible();
      const prompt = await dialog('Block ended');
      expect(within(prompt).getByText('Paint the fence')).toBeVisible();
      expect(within(prompt).getByText('1h spent.')).toBeVisible();
      // It was stopped, so it isn't still going.
      expect(within(prompt).queryByRole('button', { name: /Still going/ })).toBeNull();
      await userEvent.click(within(prompt).getByRole('button', { name: 'Partly' }));
      // 3h estimated, 1h spent.
      expect(within(await dialog('How much is left?')).getByRole('slider', { name: 'Time left' })).toHaveAttribute('aria-valuetext', '2h');
      await userEvent.click(screen.getByRole('button', { name: 'Save' }));
      expect(await screen.findByText('Added to To schedule.')).toBeVisible();
      expect(await getRecord(t.db, 'block_outcome', outcomeId('b0'))).toMatchObject({ result: 'partly', remaining_min: 120 });
    });
  });

  it("a block gone by asks how it went in its popup: Partly takes the time left, and saves with Undo", async () => {
    const t = await open(async (w) => {
      await day(w);
      await block(w, 'b0', 't1', '11:00', '12:00');
    });
    await userEvent.click(await screen.findByRole('button', { name: /^Write the report, 11am to 12pm/ }));
    const popup = await taskPopup('Write the report');
    const asks = within(popup).getByRole('group', { name: 'How did it go?' });
    expect(within(popup).queryByRole('button', { name: /^Start/ })).toBeNull();
    // The end-of-block prompt's answers: each word after its icon, all outlined, as Save is the popup's one filled button.
    const answers = ['Done', 'Partly', 'Not done'].map((name) => within(asks).getByRole('button', { name }));
    for (const b of answers) expect(b.firstElementChild).toHaveAttribute('aria-hidden', 'true');
    expect(answers.map((b) => b.classList.contains('pri'))).toEqual([false, false, false]);
    expect([...popup.querySelectorAll('.btn.pri')].map((b) => b.textContent)).toEqual(['Save']);
    await userEvent.click(within(asks).getByRole('button', { name: 'Partly' }));
    // 3 hours estimated, an hour of it done.
    expect(within(asks).getByText('2h left')).toBeVisible();
    await userEvent.click(within(asks).getByRole('button', { name: 'More time left: Write the report' }));
    await userEvent.click(within(asks).getByRole('button', { name: 'Save Partly' }));
    expect(await screen.findByText('Write the report: partly, 2h 30m left.')).toBeVisible();
    await waitFor(async () => expect((await getRecord(t.db, 'block_outcome', outcomeId('b0')))?.result).toBe('partly'));
    expect((await getRecord(t.db, 'task', 't1'))?.remaining_min).toBe(150);
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(async () => expect((await getRecord(t.db, 'block_outcome', outcomeId('b0')))?.deleted_at).toBeTruthy());
  });

  it("Remove from calendar in a block's popup takes it off and into To schedule, with Undo", async () => {
    const t = await open(day);
    await userEvent.click(await screen.findByRole('button', { name: /^Write the report, 4pm to 5pm/ }));
    await userEvent.click(within(await taskPopup('Write the report')).getByRole('button', { name: 'Remove from calendar' }));
    expect(await screen.findByText("Removed Write the report from the calendar. It's in To schedule on Week.")).toBeVisible();
    await waitFor(async () => expect((await getRecord(t.db, 'time_block', 'b1'))?.cancelled).toBe(true));
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(async () => expect((await getRecord(t.db, 'time_block', 'b1'))?.cancelled).toBeNull());
  });

  it.each(['desktop', 'phone'] as const)("on %s, Move… in a later block's popup picks a new time as its quick menu's Move to does, each with Undo", async (layout) => {
    const t = await open(
      async (w) => {
        await day(w);
        await task(w, 't2', 'Paint the fence');
        await block(w, 'b2', 't2', '17:00', '18:00');
      },
      { layout },
    );
    // On phone a block still to come is a slider, which a tap selects and a second opens.
    await openFromDay(await screen.findByRole(layout === 'phone' ? 'slider' : 'button', { name: /^Write the report, 4pm to 5pm/ }), layout);
    const popup = await taskPopup('Write the report');
    const section = within(popup).getByRole('region', { name: 'Time block' });
    const moveButton = within(section).getByRole('button', { name: 'Move…' });
    expect(moveButton).toHaveAttribute('aria-haspopup', 'menu');
    // Moved to tomorrow, or off the calendar, the block's section goes until Undo brings it back.
    const pick = async (name: string) => {
      await userEvent.click(await within(popup).findByRole('button', { name: 'Move…' }));
      await userEvent.click(within(await screen.findByRole('menu', { name: 'Move to' })).getByRole('menuitem', { name }));
      await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
    };

    // The same three choices as the menu's Move to, the first one focused; Esc closes them and keeps the popup.
    await userEvent.click(moveButton);
    const menu = await screen.findByRole('menu', { name: 'Move to' });
    expect([...menu.querySelectorAll('[role="menuitem"], [role="separator"]')].map((el) => (el.getAttribute('role') === 'separator' ? '-' : el.textContent))).toEqual([
      'Next free time, 6pm',
      'Tomorrow, 4pm',
      '-',
      'Choose a time…',
    ]);
    expect(moveButton).toHaveAttribute('aria-expanded', 'true');
    expect(within(menu).getByRole('menuitem', { name: 'Next free time, 6pm' })).toHaveFocus();
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('menu')).toBeNull();
    expect(moveButton).toHaveFocus();
    expect(popup).toBeVisible();

    // 5pm is taken by the fence, so the next free time is after it. The popup stays, showing where it went.
    await pick('Next free time, 6pm');
    expect(await screen.findByText('Moved Write the report to 6pm.')).toBeVisible();
    expect(await getRecord(t.db, 'time_block', 'b1')).toMatchObject({ start: at('18:00'), end: at('19:00') });
    expect(await within(section).findByText('Mon Nov 2, 6pm to 7pm')).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(async () => expect((await getRecord(t.db, 'time_block', 'b1'))?.start).toBe(at('16:00')));

    await pick('Tomorrow, 4pm');
    expect(await screen.findByText('Moved Write the report to tomorrow, 4pm.')).toBeVisible();
    expect(await getRecord(t.db, 'time_block', 'b1')).toMatchObject({ start: at('16:00', '2026-11-03'), end: at('17:00', '2026-11-03') });
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(async () => expect((await getRecord(t.db, 'time_block', 'b1'))?.start).toBe(at('16:00')));


    // By hand: the popup goes, and Week opens with the block to move, where it was. On phone the block waits on Today's
    // own day, ready to drag or carry to another day on the strip, with Move here and Cancel.
    await pick('Choose a time…');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    if (layout === 'phone') {
      expect(t.nav().route).toMatchObject({ area: 'today' });
      expect(await screen.findByText('Moving Write the report, 1h, from Mon 4pm')).toBeVisible();
      await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
      await waitFor(() => expect(screen.queryByText(/^Moving Write the report/)).toBeNull());
    } else expect(t.nav().route).toMatchObject({ area: 'week', params: { move: 'b1' } });
    expect((await getRecord(t.db, 'time_block', 'b1'))?.start).toBe(at('16:00'));
  });

  it.each(['desktop', 'phone'] as const)("on %s, Move…'s Tomorrow asks first when it lands on a block there, as the quick menu's does, and the popup stays", async (layout) => {
    const TOMORROW = '2026-11-03';
    const t = await open(
      async (w) => {
        await day(w);
        await task(w, 't2', 'Paint the fence');
        await block(w, 'b2', 't2', '16:30', '17:30', { start: at('16:30', TOMORROW), end: at('17:30', TOMORROW) });
      },
      { layout },
    );
    await openFromDay(await screen.findByRole(layout === 'phone' ? 'slider' : 'button', { name: /^Write the report, 4pm to 5pm/ }), layout);
    const popup = await taskPopup('Write the report');
    const tomorrow = async () => {
      await userEvent.click(within(popup).getByRole('button', { name: 'Move…' }));
      await userEvent.click(within(await screen.findByRole('menu', { name: 'Move to' })).getByRole('menuitem', { name: 'Tomorrow, 4pm' }));
      const ask = await screen.findByRole('dialog', { name: 'Schedule both at the same time?' });
      expect(ask).toHaveTextContent('Write the report overlaps Paint the fence.');
      await waitFor(() => expect(within(ask).getByRole('button', { name: 'Keep both' })).toHaveFocus());
      return ask;
    };
    // Cancel leaves both where they were, and the popup open.
    await userEvent.click(within(await tomorrow()).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Schedule both at the same time?' })).toBeNull());
    expect(popup).toBeVisible();
    expect(await getRecord(t.db, 'time_block', 'b1')).toMatchObject({ start: at('16:00') });

    // Replace sends the fence back to To schedule, with one Undo for both.
    await userEvent.click(within(await tomorrow()).getByRole('button', { name: 'Replace' }));
    expect(await screen.findByText('Moved Write the report to tomorrow, 4pm. Removed Paint the fence from the calendar.')).toBeVisible();
    expect(await getRecord(t.db, 'time_block', 'b1')).toMatchObject({ start: at('16:00', TOMORROW) });
    expect((await getRecord(t.db, 'time_block', 'b2'))?.cancelled).toBe(true);
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(async () => expect((await getRecord(t.db, 'time_block', 'b2'))?.cancelled).toBeFalsy());
    expect(await getRecord(t.db, 'time_block', 'b1')).toMatchObject({ start: at('16:00') });
  });

  it("Move… shows while a block can still move: later today, and under way but not started, which can't be placed by hand", async () => {
    await open(async (w) => {
      await day(w);
      await task(w, 't3', 'Read the brief');
      await block(w, 'b3', 't3', '13:30', '14:30');
      await task(w, 't4', 'Plan the talk');
      await block(w, 'b4', 't4', '13:00', '15:00', { started_at: at('13:00') });
      await block(w, 'b5', 't4', '11:00', '12:00');
    });
    const sectionOf = async (name: RegExp, title: string) => {
      await userEvent.click(await screen.findByRole('button', { name }));
      return within(await taskPopup(title)).getByRole('region', { name: 'Time block' });
    };
    const close = async (title: string) => {
      await userEvent.keyboard('{Escape}');
      await waitFor(() => expect(screen.queryByRole('dialog', { name: title })).toBeNull());
    };
    // Under way and not started: its time can still change, but Week keeps a block whose time has come where it is.
    const notStarted = await sectionOf(/^Read the brief, 1:30pm to 2:30pm/, 'Read the brief');
    await userEvent.click(within(notStarted).getByRole('button', { name: 'Move…' }));
    const menu = await screen.findByRole('menu', { name: 'Move to' });
    // Plan the talk runs to 3pm.
    expect([...menu.querySelectorAll('[role="menuitem"]')].map((el) => el.textContent)).toEqual(['Next free time, 3pm', 'Tomorrow, 1:30pm']);
    await userEvent.keyboard('{Escape}');
    await close('Read the brief');
    // Started, or gone by, it stays where it is.
    expect(within(await sectionOf(/^Now, Plan the talk, 1pm to 3pm/, 'Plan the talk')).queryByRole('button', { name: 'Move…' })).toBeNull();
    await close('Plan the talk');
    expect(within(await sectionOf(/^Plan the talk, 11am to 12pm/, 'Plan the talk')).queryByRole('button', { name: 'Move…' })).toBeNull();
  });

  it("Mark done in a later block's popup finishes the task, and its blocks from then on come off the calendar, with Undo", async () => {
    const t = await open(async (w) => {
      await day(w);
      await block(w, 'b4', 't1', '18:00', '19:00');
    });
    await userEvent.click(await screen.findByRole('button', { name: /^Write the report, 4pm to 5pm/ }));
    const section = within(await taskPopup('Write the report')).getByRole('region', { name: 'Time block' });
    // Beside Start now, Move… and Remove from calendar, in the order they're read.
    expect(within(section).getAllByRole('button').map((b) => b.textContent)).toEqual(['Start now', 'Mark done', 'Move…', 'Remove from calendar']);
    await userEvent.click(within(section).getByRole('button', { name: 'Mark done' }));
    expect(await screen.findByText('Marked Write the report done. Its 4pm block and 1 later one came off the calendar, so that time is free.')).toBeVisible();
    await waitFor(async () => expect((await getRecord(t.db, 'task', 't1'))?.done_at).toBe(NOW));
    expect((await getRecord(t.db, 'time_block', 'b1'))?.cancelled).toBe(true);
    expect((await getRecord(t.db, 'time_block', 'b4'))?.cancelled).toBe(true);
    // Finished before it began, it has no answer of its own.
    expect(await getRecord(t.db, 'block_outcome', outcomeId('b1'))).toBeUndefined();
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(async () => expect((await getRecord(t.db, 'task', 't1'))?.done_at).toBeNull());
    expect((await getRecord(t.db, 'time_block', 'b1'))?.cancelled).toBeNull();
  });

  it("Mark done on a one off's later block ticks it off, as its row's box does", async () => {
    const t = await open(async (w) => {
      await w.create('task', { kind: 'one_off', title: 'Paint the fence' }, 't2');
      await block(w, 'b2', 't2', '16:00', '17:00');
    });
    await userEvent.click(await screen.findByRole('button', { name: /^Paint the fence, 4pm to 5pm/ }));
    await userEvent.click(within(await taskPopup('Paint the fence')).getByRole('button', { name: 'Mark done' }));
    expect(await screen.findByText('Marked Paint the fence done. Its 4pm block came off the calendar, so that time is free.')).toBeVisible();
    await waitFor(async () => expect((await getRecord(t.db, 'task', 't2'))?.done_at).toBe(NOW));
    expect((await getRecord(t.db, 'time_block', 'b2'))?.cancelled).toBe(true);
    expect(await listRecords(t.db, 'task_completion')).toHaveLength(1);
  });

  it("Mark done in an answered block's popup still finishes its task, as from a list, with Undo", async () => {
    const t = await open(async (w) => {
      await day(w);
      await task(w, 't3', 'Read the brief');
      await block(w, 'b5', 't3', '11:00', '12:00');
      await w.create('block_outcome', { result: 'partly', answered_at: at('12:00') }, outcomeId('b5'));
    });
    await userEvent.click(await screen.findByRole('button', { name: /^Partly, Read the brief, 11am to 12pm/ }));
    const section = within(await taskPopup('Read the brief')).getByRole('region', { name: 'Time block' });
    expect(within(section).getAllByRole('button').map((b) => b.textContent)).toEqual(['Mark done']);
    await userEvent.click(within(section).getByRole('button', { name: 'Mark done' }));
    expect(await screen.findByText('Marked Read the brief done.')).toBeVisible();
    await waitFor(async () => expect((await getRecord(t.db, 'task', 't3'))?.done_at).toBe(NOW));
    // Its answer stays as it was.
    expect((await getRecord(t.db, 'block_outcome', outcomeId('b5')))?.result).toBe('partly');
    await waitFor(() => expect(within(section).queryByRole('button', { name: 'Mark done' })).toBeNull());
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(async () => expect((await getRecord(t.db, 'task', 't3'))?.done_at).toBeNull());
  });

  it("the block under way offers Mark done, which marks it done now, and Pause or Resume", async () => {
    const t = await open(async (w) => {
      await day(w);
      await task(w, 't3', 'Read the brief');
      await block(w, 'b0', 't3', '13:30', '15:00', { started_at: at('13:30') });
    });
    await userEvent.click(await screen.findByRole('button', { name: /^Now, Read the brief, 1:30pm to 3pm/ }));
    const section = within(await taskPopup('Read the brief')).getByRole('region', { name: 'Time block' });
    expect(within(section).getAllByRole('button').map((b) => b.textContent)).toEqual(['Mark done', 'Pause']);
    await userEvent.click(within(section).getByRole('button', { name: 'Pause' }));
    expect(await screen.findByText('Paused Read the brief')).toBeVisible();
    await waitFor(async () => expect((await getRecord(t.db, 'time_block', 'b0'))?.paused_at).toBe(NOW));
    await userEvent.click(await within(section).findByRole('button', { name: 'Resume' }));
    await waitFor(async () => expect((await getRecord(t.db, 'time_block', 'b0'))?.paused_at).toBeNull());
    expect(await screen.findByText('Resumed. It now ends at 3pm.')).toBeVisible();
    expect(await within(section).findByRole('button', { name: 'Pause' })).toBeVisible();
    // As Mark done now has it: the block ends now and says how long it took.
    await userEvent.click(within(section).getByRole('button', { name: 'Mark done' }));
    expect(await screen.findByText("Marked done after 30m. You're free until 4pm.")).toBeVisible();
    await waitFor(async () => expect((await getRecord(t.db, 'time_block', 'b0'))?.ended_at).toBe(NOW));
    expect((await getRecord(t.db, 'block_outcome', outcomeId('b0')))?.result).toBe('done');
    expect((await getRecord(t.db, 'task', 't3'))?.done_at).toBe(NOW);
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(async () => expect((await getRecord(t.db, 'time_block', 'b0'))?.ended_at).toBeNull());
  });

  it("the block under way, not yet started, offers Start, Mark done and Move…", async () => {
    await open(async (w) => {
      await day(w);
      await task(w, 't3', 'Read the brief');
      await block(w, 'b0', 't3', '13:30', '15:00');
    });
    await userEvent.click(await screen.findByRole('button', { name: /^Now, Read the brief, 1:30pm to 3pm/ }));
    const section = within(await taskPopup('Read the brief')).getByRole('region', { name: 'Time block' });
    expect(within(section).getAllByRole('button').map((b) => b.textContent)).toEqual(['Start', 'Mark done', 'Move…', 'Remove from calendar']);
  });

  it("a practice's session and a planning block open their popups, as a task's block does", async () => {
    await open(async (w) => {
      await day(w);
      await w.create('practice', { title: 'Piano practice', objective_id: 'g', target_min: 30, per: 'day', state: 'active' }, 'pr');
      await w.create('time_block', { practice_id: 'pr', start: at('18:00'), end: at('18:30'), tz: ZONE }, 'b2');
      await w.create('task', { kind: 'planning', title: 'Plan the week of Nov 9', plans: ['week:2026-11-09'] }, 'planning:week:2026-11-09');
      await block(w, 'b3', 'planning:week:2026-11-09', '19:00', '19:30');
    });
    const practice = await screen.findByRole('button', { name: /^Piano practice, 6pm to 6:30pm/ });
    expect(practice).toHaveAttribute('aria-haspopup', 'dialog');
    await userEvent.click(practice);
    const popup = await dialog('Piano practice');
    expect(await within(within(popup).getByRole('region', { name: 'Time block' })).findByText(/^Write more/)).toBeVisible();
    await userEvent.click(within(popup).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await userEvent.click(screen.getByRole('button', { name: /^Plan the week of Nov 9, 7pm to 7:30pm/ }));
    expect(within(await dialog('Plan the week of Nov 9')).getByRole('region', { name: 'Time block' })).toBeVisible();
  });

  it('says what kind each block is, not only by its colour', async () => {
    await open(async (w) => {
      await day(w);
      await w.create('practice', { title: 'Piano practice', target_min: 30, per: 'day', state: 'active' }, 'pr');
      await w.create('time_block', { practice_id: 'pr', start: at('18:00'), end: at('18:30'), tz: ZONE }, 'b2');
    });
    expect(await screen.findByRole('button', { name: 'Piano practice, 6pm to 6:30pm, Practice.' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Write the report, 4pm to 5pm, Project.' })).toBeVisible();
  });

  it('switches to a list and remembers it', async () => {
    await open(day);
    await userEvent.click(await screen.findByRole('radio', { name: 'List' }));
    expect(screen.getByRole('radio', { name: 'List' })).toHaveAttribute('aria-checked', 'true');
    // A row opens the task's popup, as its block on the calendar does.
    const row = screen.getByRole('button', { name: /^4pm to 5pm/ });
    expect(row).toHaveAttribute('aria-haspopup', 'dialog');
    await userEvent.click(row);
    await taskPopup('Write the report');
  });

  it('opens at 48px an hour, labelled every hour, zooms in and out, and keeps the zoom chosen on this device', async () => {
    await open(day);
    const height = () => parseFloat(screen.getByRole('button', { name: /^Write the report, 4pm to 5pm/ }).style.height);
    await screen.findByRole('button', { name: /^Write the report, 4pm to 5pm/ });
    // An hour's block, less its 1px gap.
    expect(height()).toBe(47);
    expect([...document.querySelectorAll('.dayhr')].map((h) => h.textContent).slice(0, 3)).toEqual(['7am', '8am', '9am']);
    const out = screen.getByRole('button', { name: 'Zoom out' });
    await userEvent.click(out);
    await waitFor(() => expect(height()).toBe(29));
    expect(out).toHaveAttribute('aria-disabled', 'true');
    await userEvent.click(screen.getByRole('button', { name: 'Zoom in' }));
    await userEvent.click(screen.getByRole('button', { name: 'Zoom in' }));
    await waitFor(() => expect(height()).toBe(71));
    cleanup();
    await open(day);
    await waitFor(() => expect(height()).toBe(71));
  });

  it('on desktop, draws no block under 24px, and short ones that would then meet sit side by side', async () => {
    await open(async (w) => {
      await day(w);
      await task(w, 't2', 'Call the editor');
      await block(w, 'b2', 't2', '17:00', '17:15');
      await block(w, 'b3', 't1', '17:15', '17:30');
    });
    const call = await screen.findByRole('button', { name: /^Call the editor, 5pm to 5:15pm/ });
    const next = screen.getByRole('button', { name: /^Write the report, 5:15pm to 5:30pm/ });
    expect(parseFloat(call.style.height)).toBe(24);
    expect(parseFloat(next.style.height)).toBe(24);
    expect(call.style.left).not.toBe(next.style.left);
  });

  it("on phone, the zoom and the list are in Today's menu, so nothing sits over the day", async () => {
    await open(day, { layout: 'phone' });
    await screen.findByRole('slider', { name: /^Write the report, 4pm to 5pm/ });
    expect(screen.queryByRole('group', { name: 'Calendar zoom' })).toBeNull();
    expect(screen.queryByRole('radiogroup', { name: 'Timeline view' })).toBeNull();
    const height = () => parseFloat(screen.getByRole('slider', { name: /^Write the report/ }).style.height);
    // 72pt an hour opening: an hour's block is 71px, then 96pt.
    expect(height()).toBe(71);
    await phoneView('Zoom in');
    await waitFor(() => expect(height()).toBe(95));
    await userEvent.click(screen.getByRole('button', { name: 'View and week' }));
    expect(screen.queryByRole('menuitem', { name: 'Zoom in' })).toBeNull();
    await userEvent.keyboard('{Escape}');
    await phoneView('Show as a list');
    expect(await screen.findByRole('button', { name: /^Write the report, 4pm to 5pm/ })).toHaveClass('tlbtn');
    await phoneView('Show as a calendar');
    expect(await screen.findByRole('slider', { name: /^Write the report, 4pm to 5pm/ })).toBeVisible();
  });

  it('on desktop, the zoom buttons and Key sit together at the end of the timeline head, out of the calendar, and only with it', async () => {
    const layout = 'desktop';
    await open(day, { layout });
    const zoom = await screen.findByRole('group', { name: 'Calendar zoom' });
    expect(within(zoom).getAllByRole('button').map((b) => b.getAttribute('aria-label'))).toEqual(['Zoom out', 'Zoom in']);
    // In the timeline's heading row with the view buttons, after them and apart from their track, so they never cover
    // a block; the Key comes straight after and opens the calendar's key.
    const view = screen.getByRole('radiogroup', { name: 'Timeline view' });
    expect(zoom.closest('.tlhead')).not.toBeNull();
    expect(zoom.closest('.tlhead')).toBe(view.closest('.tlhead'));
    expect(view.compareDocumentPosition(zoom) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(view).not.toContainElement(zoom);
    expect(document.querySelector('.day')).not.toContainElement(zoom);
    const key = screen.getByRole('button', { name: 'Key' });
    expect(zoom.nextElementSibling).toBe(key);
    await userEvent.click(key);
    const shown = await screen.findByRole('dialog', { name: 'Key' });
    expect(within(shown).getByText('One off')).toBeVisible();
    await userEvent.keyboard('{Escape}');
    await userEvent.click(within(view).getByRole('radio', { name: 'List' }));
    expect(screen.queryByRole('group', { name: 'Calendar zoom' })).toBeNull();
    await userEvent.click(within(view).getByRole('radio', { name: 'Calendar' }));
    expect(await screen.findByRole('group', { name: 'Calendar zoom' })).toBeInTheDocument();
  });

  it.each(['desktop', 'phone'] as const)('on %s, the current-time line is drawn before the blocks, so it passes behind the one under way', async (layout) => {
    await open(
      async (w) => {
        await day(w);
        await block(w, 'b0', 't1', '13:00', '15:00');
        await w.create('calendar', { connected: true, events: [{ id: 'e1', calendar: 'work', title: 'Team call', start: at('14:30'), end: at('15:30') }] }, CALENDAR_ID);
      },
      { layout },
    );
    const line = await screen.findByRole('img', { name: /^Now, \d/ });
    await screen.findByText('Team call');
    const drawn = [...document.querySelectorAll('.day .cev')];
    expect(drawn.length).toBeGreaterThanOrEqual(3);
    for (const item of drawn) expect(line.compareDocumentPosition(item) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // Its dot is the one part drawn in front of them (styles.test.ts).
    expect(line.querySelector('i')).not.toBeNull();
  });

  it("on phone, a first tap selects a block, raising it with Move and Details; a second tap or Details opens it; a tap on empty time hands the selection back", async () => {
    await open(
      async (w) => {
        await day(w);
        await w.create('practice', { title: 'Piano practice', objective_id: 'g', target_min: 30, per: 'day', state: 'active' }, 'pr');
        await w.create('time_block', { practice_id: 'pr', start: at('18:00'), end: at('18:30'), tz: ZONE }, 'b2');
      },
      { layout: 'phone' },
    );
    const el = await screen.findByRole('slider', { name: /^Write the report, 4pm to 5pm/ });
    expect(el).toHaveAttribute('aria-haspopup', 'dialog');
    expect(el).toHaveAccessibleDescription(/^Tap to select it, and again to open it\./);
    // Nothing is selected at 2pm: the next block starts in more than an hour.
    expect(document.querySelector('.cev.raised')).toBeNull();
    await userEvent.click(el);
    expect(el).toHaveAccessibleName('Write the report, 4pm to 5pm, Project. Selected.');
    // The next block, with nothing under way, offers Start early.
    const card = await raisedCard();
    expect(card).toHaveTextContent('Next in 2h, 4pm to 5pm');
    expect(within(card).getByRole('button', { name: 'Start early' })).toBeVisible();
    expect(screen.queryByRole('dialog')).toBeNull();
    // Its buttons follow the block, for screen readers.
    expect(el.compareDocumentPosition(within(card).getByRole('button', { name: 'Details' })) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    await userEvent.click(within(card).getByRole('button', { name: 'Details' }));
    await userEvent.click(within(await taskPopup('Write the report')).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await userEvent.click(el);
    await userEvent.click(within(await taskPopup('Write the report')).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    // Another block takes the selection; empty time hands it back to none.
    const piano = screen.getByRole('slider', { name: /^Piano practice, 6pm to 6:30pm/ });
    await userEvent.click(piano);
    expect(piano).toHaveAccessibleName(/Selected\.$/);
    expect(el).toHaveAccessibleName('Write the report, 4pm to 5pm, Project.');
    // Any later block offers Move, its popup's own choices.
    const later = await raisedCard();
    expect(later).toHaveTextContent('6pm to 6:30pm, Practice');
    expect(within(later).getByRole('button', { name: 'Move' })).toHaveAttribute('aria-haspopup', 'menu');
    await userEvent.click(within(later).getByRole('button', { name: 'Move' }));
    expect(await screen.findByRole('menu', { name: 'Move Piano practice' })).toBeVisible();
    await userEvent.keyboard('{Escape}');
    await userEvent.click(document.querySelector<HTMLElement>('.day')!);
    await waitFor(() => expect(document.querySelector('.cev.raised:not(.settling)')).toBeNull());
    await openFromDay(piano, 'phone');
    const popup = await dialog('Piano practice');
    expect(popup).toHaveClass('taskpop');
    expect(await within(within(popup).getByRole('region', { name: 'Time block' })).findByText(/^Write more/)).toBeVisible();
  });
});

describe.each(['desktop', 'phone'] as const)('blocks at the same time on the timeline, on %s', (layout) => {
  afterEach(() => localStorage.clear());
  // On phone a block still to come is a slider, so VoiceOver's swipes move it.
  const role = layout === 'phone' ? 'slider' : 'button';
  const together = async (w: Writer) => {
    await w.create('project', { title: 'Finish the essay', state: 'active', start: '2026-10-01', end: '2026-12-31' }, 'p');
    await task(w, 't1', 'Write the report');
    await block(w, 'b1', 't1', '16:00', '17:00');
    await w.create('practice', { title: 'Piano practice', target_min: 30, per: 'day', state: 'active' }, 'pr');
    await w.create('time_block', { practice_id: 'pr', start: at('16:00'), end: at('16:30'), tz: ZONE }, 'b2');
  };
  const sideBySide = (els: HTMLElement[]) => {
    expect(new Set(els.map((e) => e.style.width)).size).toBe(1);
    expect(new Set(els.map((e) => e.style.left)).size).toBe(els.length);
  };

  it('sit side by side on the calendar, each named with what it overlaps, and open their popups', async () => {
    await open(together, { layout });
    const report = await screen.findByRole(role, { name: 'Write the report, 4pm to 5pm, Project. Overlaps Piano practice.' });
    const piano = screen.getByRole(role, { name: 'Piano practice, 4pm to 4:30pm, Practice. Overlaps Write the report.' });
    sideBySide([report, piano]);
    // Read by start, then column: the longer one is first, on the left.
    expect(report.compareDocumentPosition(piano) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    await openFromDay(piano, layout);
    expect(await dialog('Piano practice')).toHaveClass('taskpop');
  });

  it("a task's block beside another still opens the task's popup, with its own section", async () => {
    await open(together, { layout });
    await openFromDay(await screen.findByRole(role, { name: 'Write the report, 4pm to 5pm, Project. Overlaps Piano practice.' }), layout);
    const popup = await taskPopup('Write the report');
    expect(within(within(popup).getByRole('region', { name: 'Time block' })).getByText('Mon Nov 2, 4pm to 5pm')).toBeVisible();
  });

  it('beside a calendar event they overlap, share the room left of it', async () => {
    await open(async (w) => { await together(w); await dinner(w); }, { layout });
    const report = await screen.findByRole(role, { name: 'Write the report, 4pm to 5pm, Project. Conflicts with Quiz night. Overlaps Piano practice.' });
    const piano = screen.getByRole(role, { name: 'Piano practice, 4pm to 4:30pm, Practice. Conflicts with Quiz night. Overlaps Write the report.' });
    sideBySide([report, piano]);
    for (const el of [report, piano]) expect(el.style.width).toContain('40%');
    expect(screen.getByText('Quiz night').closest<HTMLElement>('.cev')!.style.left).toBe('62%');
  });

  it('in the list, each says what it overlaps', async () => {
    await open(together, { layout });
    if (layout === 'phone') await phoneView('Show as a list');
    else await userEvent.click(await screen.findByRole('radio', { name: 'List' }));
    if (layout === 'phone') {
      const piano = screen.getByRole('button', { name: 'Piano practice, 4pm to 4:30pm, Practice. Overlaps Write the report.' });
      // Its length, then what it overlaps.
      expect(within(piano).getByText('30 min, Overlaps Write the report')).toBeVisible();
    } else {
      expect(screen.getByRole('button', { name: /^4pm to 4:30pm\s*Piano practice.*Overlaps Write the report$/ })).toBeVisible();
    }
  });

  it('with no room for all three, draw what fits and +N more lists them, each opening as it does', async () => {
    // A 320pt phone's day: one 96px column, beside the strip for +N more.
    const measure = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({ width: 220, height: 600, top: 0, left: 0, right: 220, bottom: 600, x: 0, y: 0, toJSON: () => ({}) });
    try {
      await open(async (w) => { await together(w); await task(w, 't3', 'Call the editor'); await block(w, 'b3', 't3', '16:15', '16:45'); }, { layout });
      expect(await screen.findByRole(role, { name: /^Write the report, 4pm to 5pm/ })).toBeVisible();
      expect(screen.queryByRole(role, { name: /^Piano practice/ })).toBeNull();
      const more = screen.getByRole('button', { name: '+2 more: Piano practice and Call the editor' });
      await userEvent.click(more);
      const list = await dialog('Blocks from 4pm to 5pm');
      await userEvent.click(within(list).getByRole('button', { name: /^Piano practice, 4pm to 4:30pm, Practice\. Overlaps Write the report and Call the editor\.$/ }));
      // A task's block in the list opens the task's popup, with its section.
      await userEvent.click(within(await dialog('Piano practice')).getByRole('button', { name: 'Cancel' }));
      await userEvent.click(screen.getByRole('button', { name: '+2 more: Piano practice and Call the editor' }));
      await userEvent.click(within(await dialog('Blocks from 4pm to 5pm')).getByRole('button', { name: /^Call the editor, 4:15pm to 4:45pm/ }));
      const popup = await taskPopup('Call the editor');
      expect(within(within(popup).getByRole('region', { name: 'Time block' })).getByText('Mon Nov 2, 4:15pm to 4:45pm')).toBeVisible();
    } finally {
      measure.mockRestore();
    }
  });
});

describe.each(['desktop', 'phone'] as const)('blocks gone by on the timeline, on %s', (layout) => {
  afterEach(() => localStorage.clear());
  // A block's end prompt can be open over the timeline, so it's found whether or not a dialog hides it.
  const timeline = () => screen.findByRole('region', { name: "Today's timeline", hidden: true });
  // This morning: one done, one not done, one partly done and one with no answer yet.
  const morning = async (w: Writer) => {
    await w.create('project', { title: 'Finish the essay', state: 'active', start: '2026-10-01', end: '2026-12-31' }, 'p');
    const answers = [
      ['Write the report', 'done'],
      ['Read the notes', 'not'],
      ['Email the editor', 'partly'],
      ['File the receipts', null],
    ] as const;
    for (const [i, [title, result]] of answers.entries()) {
      await task(w, `t${i}`, title);
      await block(w, `b${i}`, `t${i}`, `${8 + i}:00`, `${9 + i}:00`);
      if (result) await w.create('block_outcome', { result, answered_at: at(`${9 + i}:00`) }, outcomeId(`b${i}`));
    }
  };

  it('on the calendar, strikes through only what was done; Partly and Not done say so in words instead', async () => {
    await open(morning, { layout });
    // The block in its lane, not the raised card that repeats a selected block's name on phone.
    const drawn = async (title: string) => (await within(await timeline()).findAllByText(title)).map((el) => el.closest('.cev')!).find((el) => !el.classList.contains('raised'))!;
    expect(await drawn('Write the report')).toHaveClass('s-done');
    expect(await drawn('Read the notes')).toHaveClass('s-notdone');
    expect(await drawn('Read the notes')).not.toHaveClass('s-done');
    expect(within((await drawn('Read the notes')) as HTMLElement).getByText('Not done')).toBeVisible();
    expect(await drawn('Email the editor')).toHaveClass('s-partly');
    expect(await drawn('Email the editor')).not.toHaveClass('s-done');
    expect(within((await drawn('Email the editor')) as HTMLElement).getByText('Partly')).toBeVisible();
    // One with no answer yet is dashed, with an empty ring, as on Week.
    expect(await drawn('File the receipts')).toHaveClass('s-goneby');
    const badge = async (title: string) => ((await drawn(title)).querySelector('.ansbadge svg') as SVGElement | null)?.dataset.icon;
    expect([await badge('Write the report'), await badge('Read the notes'), await badge('Email the editor'), await badge('File the receipts')]).toEqual(['done', 'not-done', 'partly', 'no-answer']);
    expect(await drawn('File the receipts')).not.toHaveClass('s-done');
    expect(await drawn('File the receipts')).toHaveTextContent(/^File the receipts/);
    expect(await drawn('Read the notes')).toHaveAccessibleName('Not done, Read the notes, 9am to 10am, Project.');
  });

  it('in the list, strikes through only what was done; Partly and Not done say so in words instead', async () => {
    await open(morning, { layout });
    if (layout === 'phone') await phoneView('Show as a list');
    else await userEvent.click(await within(await timeline()).findByRole('radio', { name: 'List', hidden: true }));
    const title = async (name: string) => within(await timeline()).findByText(name);
    const row = async (name: string) => (await title(name)).closest('.tlbtn') as HTMLElement;
    expect(await title('Write the report')).toHaveClass('done');
    for (const [name, word] of [
      ['Read the notes', 'Not done'],
      ['Email the editor', 'Partly'],
    ]) {
      expect(await title(name!)).not.toHaveClass('s-done');
      expect(within(await row(name!)).getByText(word!)).toHaveClass('outw');
    }
  });
});

describe.each(['desktop', 'phone'] as const)('an Inbox item’s block on the timeline, on %s', (layout) => {
  it('has no kind’s colour yet: Planning’s wash, a dashed edge, the inbox icon and the word Inbox, and it opens the item', async () => {
    await open(
      async (w) => {
        await w.create('task', { kind: 'inbox', title: 'Book dentist' }, 'i1');
        await block(w, 'b1', 'i1', '17:45', '18:45');
      },
      { layout },
    );
    const el = await screen.findByRole(layout === 'phone' ? 'slider' : 'button', { name: 'Book dentist, Inbox, 5:45pm to 6:45pm.' });
    expect(el).toHaveClass('blk', 'k-inbox', 's-planned');
    expect(el.querySelector('svg[data-icon="inbox"]')).not.toBeNull();
    // The word goes on a second line, beside the title on desktop and under it on phone, whose day opens zoomed in to
    // fit it.
    expect(el).toHaveTextContent('Inbox, 5:45pm to 6:45pm');
    await openFromDay(el, layout);
    await taskPopup('Book dentist');
  });
});

describe('a block landing on another on the timeline', () => {
  const day = async (w: Writer) => {
    await task(w, 't1', 'Write the report');
    await block(w, 'b1', 't1', '16:00', '17:00');
    await task(w, 't2', 'Paint the fence');
    await block(w, 'b2', 't2', '17:00', '17:30');
  };
  const step = async () => {
    const el = await screen.findByRole('button', { name: /^Write the report, 4pm to 5pm/ });
    el.focus();
    // A quarter hour later it runs into Paint the fence.
    await userEvent.keyboard('{ArrowDown}');
    return screen.findByRole('dialog', { name: 'Schedule both at the same time?' });
  };

  it('asks, and Replace sends the block landed on back to To schedule, with one Undo for both', async () => {
    const t = await open(day);
    await userEvent.click(within(await step()).getByRole('button', { name: 'Replace' }));
    expect(await screen.findByText(/^Write the report is now 4:15pm to 5:15pm\. Removed Paint the fence from the calendar\./)).toBeVisible();
    expect((await getRecord(t.db, 'time_block', 'b2'))?.cancelled).toBe(true);
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(async () => expect((await getRecord(t.db, 'time_block', 'b2'))?.cancelled).toBeFalsy());
    expect(await getRecord(t.db, 'time_block', 'b1')).toMatchObject({ start: at('16:00') });
  });

  it('Keep both keeps both, and Cancel leaves it where it was', async () => {
    const t = await open(day);
    await userEvent.click(within(await step()).getByRole('button', { name: 'Cancel' }));
    expect(await getRecord(t.db, 'time_block', 'b1')).toMatchObject({ start: at('16:00') });
    await userEvent.click(within(await step()).getByRole('button', { name: 'Keep both' }));
    await waitFor(async () => expect(await getRecord(t.db, 'time_block', 'b1')).toMatchObject({ start: at('16:15') }));
    expect((await getRecord(t.db, 'time_block', 'b2'))?.cancelled).toBeFalsy();
  });
});

describe("a task's block made shorter on the timeline", () => {
  it('asks what about the rest under the timeline; Change the estimate takes it off the task, and the block under way never asks', async () => {
    const t = await open(async (w) => {
      await task(w, 't1', 'Write the report');
      await block(w, 'b1', 't1', '16:00', '17:00');
      await task(w, 't2', 'Paint the fence');
      await block(w, 'b2', 't2', '13:30', '15:00', { started_at: at('13:30') });
    });
    const el = await screen.findByRole('button', { name: /^Write the report, 4pm to 5pm/ });
    el.focus();
    await userEvent.keyboard('{Shift>}{ArrowUp}{/Shift}');
    const ask = await screen.findByRole('group', { name: 'What about the other 15m?' });
    await userEvent.click(within(ask).getByRole('button', { name: 'Change the estimate' }));
    expect(await screen.findByText('Write the report is now 2h 45m. Its estimate was 3h.')).toBeVisible();
    await waitFor(async () => expect(await getRecord(t.db, 'task', 't1')).toMatchObject({ estimate_min: 165 }));

    const now = await screen.findByRole('button', { name: /^Now, Paint the fence, 1:30pm to 3pm/ });
    now.focus();
    await userEvent.keyboard('{Shift>}{ArrowUp}{/Shift}');
    expect(await screen.findByText(/^Paint the fence is now 1:30pm to 2:45pm/)).toBeVisible();
    expect(screen.queryByRole('group', { name: /^What about the other/ })).toBeNull();
  });
});
