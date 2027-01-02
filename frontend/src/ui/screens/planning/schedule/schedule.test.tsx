import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { localToInstant } from '../../../../core/dates';
import { getRecord, listRecords, setWeekPick, weekPickId } from '../../../../core/records';
import type { Writer } from '../../../../core/records';
import { openPlanning } from '../testing';
import { holdDown, holdTimers, pass } from '../../../app/testing';
import type { HarnessOptions } from '../../../app/testing';

afterEach(cleanup);

// The harness clock reads Monday, Nov 2 at 2pm in Chicago, and the default hours close 10pm to 7am.
const WEEK = '2026-11-02';
const ZONE = 'America/Chicago';
const at = (date: string, h: number, m = 0) => localToInstant(date, h * 60 + m, ZONE);

async function picked(w: Writer) {
  await w.create('project', { title: 'Write the report', state: 'active', start: '2026-10-01', end: '2026-12-15' }, 'report');
  await w.create('milestone', { project_id: 'report', title: 'Gather notes', due: '2026-10-18' }, 'm1');
  await w.create('milestone', { project_id: 'report', title: 'Draft chapters', due: '2026-11-09' }, 'm2');
  await w.create('task', { kind: 'project', project_id: 'report', milestone_id: 'm1', title: 'Collect the sources', estimate_min: 120 }, 't1');
  await w.create('task', { kind: 'project', project_id: 'report', milestone_id: 'm2', title: 'Write chapter one', estimate_min: 240 }, 't2');
  await w.create('task', { kind: 'one_off', title: 'Paint the fence', estimate_min: 90, schedule: { type: 'once', from: '2026-11-04' } }, 'o1');
  await setWeekPick(w, WEEK, 't1', 120);
  await setWeekPick(w, WEEK, 't2', 240);
  await setWeekPick(w, WEEK, 'o1', 90);
}

const stretch = (w: Writer) =>
  w.create('practice', { title: 'Morning stretch', target_min: 30, per: 'day', days: [1, 2], preferred_times: [7 * 60], state: 'active' }, 'pr');

/** Morning stretch with both its sessions at their set time, as the app places them. */
async function atSetTimes(w: Writer) {
  await picked(w);
  await stretch(w);
  for (const d of ['2026-11-03', '2026-11-04']) await w.create('time_block', { practice_id: 'pr', start: at(d, 7), end: at(d, 7, 30), tz: ZONE }, `session:pr:${d}`);
}

const dentist = (w: Writer) =>
  w.create('calendar', { connected: true, events: [{ id: 'e1', calendar: 'primary', title: 'Dentist', start: at('2026-11-04', 6, 45), end: at('2026-11-04', 8) }] }, 'calendar');

const open = (options: HarnessOptions & { seed?(w: Writer): Promise<unknown> } = {}) =>
  openPlanning({ step: 2, zone: ZONE, ...options, seed: options.seed ?? picked });

const blocks = async (t: { db: Parameters<typeof listRecords>[0] }, task: string) =>
  (await listRecords(t.db, 'time_block')).filter((b) => b.task_id === task && !b.deleted_at && !b.cancelled).map((b) => [b.start, b.end]);
/** A row in the Practices or Tasks list, which come before the sessions at their set times. */
const row = (title: string) => screen.getAllByText(title, { selector: '.subline' })[0]!.closest('li')!;
/** A row's button in the list, rather than the same task's name under Now, which opens its popup. */
const rowButton = (name: RegExp) => within(screen.getByRole('list', { name: 'Tasks' })).getByRole('button', { name });
/** On desktop, the task or practice being placed, pinned at the top of the list. */
const now = () => screen.getByRole('region', { name: 'Now' });
/** Esc out of the task popup a task opens. */
async function closePopup() {
  await waitFor(() => expect(document.querySelector('.taskpop')).not.toBeNull());
  await userEvent.keyboard('{Escape}');
  await waitFor(() => expect(document.querySelector('.taskpop')).toBeNull());
}

describe('Schedule on desktop', () => {
  it('lists the picked tasks in order, one at a time, with its block at its best time and other suggestions', async () => {
    await open();
    expect(await screen.findByText('0 of 3 placed')).toBeInTheDocument();
    const list = screen.getByRole('list', { name: 'Tasks' });
    expect([...list.querySelectorAll('.schedbtn')].map((b) => b.textContent)).toEqual(['▸Collect the sources', '2Write chapter one', '3Paint the fence']);
    expect(within(list).getByRole('button', { name: /^Collect the sources/ })).toHaveAttribute('aria-current', 'step');
    expect(row('Paint the fence')).toHaveClass('is-maint');
    const cur = now();
    expect(within(cur).getByRole('heading', { name: 'Collect the sources' })).toBeInTheDocument();
    expect(within(cur).getByText('Write the report, Gather notes, overdue since Oct 18')).toBeInTheDocument();
    expect(within(cur).getByText('Mon Nov 2, 2pm to 4pm (2h)')).toBeInTheDocument();
    expect(screen.getByRole('group', { name: /^Collect the sources, Mon Nov 2, 2pm to 4pm, Project\. .*Enter places it\.$/ })).toHaveClass('evdraft');
    expect(screen.getAllByRole('button', { name: /^Suggested .*: use this time$/ }).map((b) => b.getAttribute('aria-label'))).toEqual([
      'Suggested Tue Nov 3, 7am: use this time',
      'Suggested Wed Nov 4, 7am: use this time',
      'Suggested Thu Nov 5, 7am: use this time',
      'Suggested Fri Nov 6, 7am: use this time',
    ]);
  });

  it("the current task's name opens the task's popup, and Esc brings focus back to it", async () => {
    await open();
    const name = within(await screen.findByRole('region', { name: 'Now' })).getByRole('button', { name: 'Collect the sources' });
    await userEvent.click(name);
    const popup = await screen.findByRole('dialog', { name: 'Collect the sources' });
    expect(within(popup).getByRole('button', { name: 'Delete task…' })).toBeVisible();
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(name).toHaveFocus();
  });

  it("marks the current time across today's column only", async () => {
    await open();
    const line = await screen.findByRole('img', { name: /^Now, \d/ });
    expect(document.querySelectorAll('.nowline')).toHaveLength(1);
    expect(document.querySelectorAll('.colbody')[0]).toContainElement(line);
    // 2pm is 8 hours after 6am, at 40px an hour.
    expect(line).toHaveStyle({ top: `${8 * 40}px` });
  });

  it('Place here puts the block on the week; a shorter block keeps the task current, and a placed task is ticked', async () => {
    const t = await open();
    await userEvent.click(await screen.findByRole('button', { name: 'Place here' }));
    await waitFor(async () => expect(await blocks(t, 't1')).toEqual([[at(WEEK, 14), at(WEEK, 16)]]));
    expect(await screen.findByText('1 of 3 placed')).toBeInTheDocument();
    expect(row('Collect the sources').querySelector('.schedmark')).toHaveTextContent('✓');
    expect(within(row('Collect the sources')).getByText('Mon 2pm')).toBeInTheDocument();

    const next = now();
    expect(within(next).getByRole('heading', { name: 'Write chapter one' })).toBeInTheDocument();
    expect(within(next).getByText('Mon Nov 2, 5pm to 7pm (2h)')).toBeInTheDocument();
    expect(within(next).getByText('2h more of this task stays to place')).toBeInTheDocument();
    await userEvent.click(within(next).getByRole('button', { name: 'Place here' }));
    await waitFor(() => expect(within(now()).queryByText('2h more of this task stays to place')).toBeNull());
    expect(within(now()).getByRole('heading', { name: 'Write chapter one' })).toBeInTheDocument();
    expect(screen.getByText('1 of 3 placed')).toBeInTheDocument();
    expect(await blocks(t, 't2')).toHaveLength(1);
  });

  it('a suggested time moves the block, arrow keys move it, and a spot outside open hours gets a note', async () => {
    await open();
    await userEvent.click(await screen.findByRole('button', { name: 'Suggested Tue Nov 3, 7am: use this time' }));
    const cur = now();
    expect(within(cur).getByText('Tue Nov 3, 7am to 9am (2h)')).toBeInTheDocument();
    fireEvent.keyDown(screen.getByRole('group', { name: /^Collect the sources, Tue Nov 3/ }), { key: 'ArrowUp' });
    expect(within(cur).getByText('Tue Nov 3, 6:45am to 8:45am (2h)')).toBeInTheDocument();
    expect(within(cur).getByText("That's outside your available hours.")).toBeInTheDocument();
    fireEvent.keyDown(screen.getByRole('group', { name: /^Collect the sources, Tue Nov 3/ }), { key: 'ArrowDown', shiftKey: true });
    expect(within(cur).getByText('Tue Nov 3, 6:45am to 9am (2h 15m)')).toBeInTheDocument();
    expect(within(cur).getByText('15m over your estimate')).toBeInTheDocument();
  });

  /** The Tasks list as it reads: each row's mark, name and line. */
  const listed = () => [...screen.getByRole('list', { name: 'Tasks' }).querySelectorAll('.schedbtn')].map((b) => b.textContent);
  const choose = (name: string) => userEvent.click(within(now()).getByRole('button', { name }));

  it('offers four choices for each task, Place here the main one', async () => {
    await open();
    await screen.findByRole('button', { name: 'Place here' });
    expect(within(now()).getAllByRole('button').slice(1).map((b) => b.textContent)).toEqual(['Place here', 'Leave unscheduled', 'Remove from this week', 'Place later']);
    expect(now().querySelectorAll('.btn.pri')).toHaveLength(1);
  });

  it('Leave unscheduled keeps the task in the week with no time and stops asking; its row brings it back, and so does Undo', async () => {
    const t = await open();
    await screen.findByRole('button', { name: 'Place here' });
    await choose('Leave unscheduled');
    expect(listed()).toEqual(['–Collect the sourcesUnscheduled', '▸Write chapter one', '3Paint the fence']);
    expect(screen.getByText('0 of 3 placed · 1 unscheduled')).toBeInTheDocument();
    // Decided, so the step's tab doesn't count it.
    expect(screen.getByRole('button', { name: '3. Schedule, 2 to place' })).toBeInTheDocument();
    expect((await getRecord(t.db, 'week_pick', weekPickId(WEEK, 't1')))?.deleted_at).toBeFalsy();
    expect(await blocks(t, 't1')).toEqual([]);

    expect(screen.getByText('Left Collect the sources unscheduled.')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    expect(listed()).toEqual(['▸Collect the sources', '2Write chapter one', '3Paint the fence']);
    expect(screen.getByText('0 of 3 placed')).toBeInTheDocument();

    await choose('Leave unscheduled');
    await userEvent.click(rowButton(/^Collect the sources/));
    await closePopup();
    expect(within(now()).getByRole('heading', { name: 'Collect the sources' })).toBeInTheDocument();
    expect(within(now()).getByRole('button', { name: 'Place here' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '3. Schedule, 3 to place' })).toBeInTheDocument();
  });

  it('with every task placed or left unscheduled, the step has nothing left to place, and Place the rest has nothing to do', async () => {
    await open();
    await screen.findByRole('button', { name: 'Place here' });
    for (let i = 0; i < 3; i++) await choose('Leave unscheduled');
    expect(screen.getByRole('heading', { name: 'Nothing left to place' })).toBeInTheDocument();
    expect(screen.getByText('0 of 3 placed · 3 unscheduled')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '3. Schedule, nothing to decide' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Place the rest at suggested times' })).toBeNull();
  });

  it('a task placed in part and then left says when it is on and that the rest is unscheduled', async () => {
    const t = await open();
    await userEvent.click(await screen.findByRole('button', { name: 'Remove Collect the sources from this week' }));
    expect(within(screen.getByRole('dialog')).getAllByRole('button').map((b) => b.textContent)).toEqual(['Cancel', 'Remove']);
    await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Remove' }));
    await waitFor(() => expect(within(now()).getByRole('heading', { name: 'Write chapter one' })).toBeInTheDocument());
    await choose('Place here');
    await waitFor(async () => expect(await blocks(t, 't2')).toHaveLength(1));
    await waitFor(() => expect(within(now()).queryByText(/stays to place$/)).toBeNull());
    await choose('Leave unscheduled');
    expect(within(row('Write chapter one')).getByText('Mon 5pm, rest unscheduled')).toBeInTheDocument();
    // Its block changes and comes off without the step asking about it again.
    screen.getByRole('group', { name: /^Write chapter one, Mon Nov 2, 5pm to 7pm/ }).focus();
    await userEvent.keyboard('{Enter}');
    await closePopup();
    await choose('Done editing');
    expect(within(now()).getByRole('heading', { name: 'Paint the fence' })).toBeInTheDocument();
  });

  it('Place later sends the task to the bottom of the queue, and it comes back after the others; Undo puts it back in its place', async () => {
    await open();
    await screen.findByRole('button', { name: 'Place here' });
    await choose('Place later');
    expect(listed()).toEqual(['▸Write chapter one', '2Paint the fence', '3Collect the sources']);
    // Put off, so it still counts.
    expect(screen.getByText('0 of 3 placed')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '3. Schedule, 3 to place' })).toBeInTheDocument();
    expect(screen.getByText('Moved Collect the sources to the end of the list.')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    expect(listed()).toEqual(['▸Collect the sources', '2Write chapter one', '3Paint the fence']);

    // Round the queue, in the order they were put off.
    await choose('Place later');
    await choose('Place later');
    expect(listed()).toEqual(['▸Paint the fence', '2Collect the sources', '3Write chapter one']);
    await choose('Place later');
    expect(listed()).toEqual(['▸Collect the sources', '2Write chapter one', '3Paint the fence']);
  });

  it('once their toasts have gone, Undo still steps back through each choice, newest first', async () => {
    const t = await open();
    await userEvent.click(await screen.findByRole('button', { name: 'Place here' }));
    await screen.findByText('Placed Collect the sources, Mon 2pm.');
    await choose('Place later');
    await choose('Leave unscheduled');
    expect(t.history.next().undo).toBe('Leave unscheduled');
    await act(() => t.history.undo());
    expect(within(now()).getByRole('heading', { name: 'Paint the fence' })).toBeInTheDocument();
    expect(t.history.next().undo).toBe('Place later');
    await act(() => t.history.undo());
    expect(listed()).toEqual(['✓Collect the sourcesMon 2pm', '▸Write chapter one', '3Paint the fence']);
    await act(() => t.history.undo());
    await waitFor(async () => expect(await blocks(t, 't1')).toEqual([]));
  });

  it('a task left unscheduled is asked about again once Review says to place it, or once it leaves the week and comes back', async () => {
    const t = await open();
    await screen.findByRole('button', { name: 'Place here' });
    for (let i = 0; i < 3; i++) await choose('Leave unscheduled');
    await userEvent.click(screen.getByRole('button', { name: 'Continue to review' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Place now' }));
    expect(await screen.findByRole('region', { name: 'Now' })).toBeInTheDocument();
    expect(listed()).toEqual(['▸Collect the sources', '2Write chapter one', '3Paint the fence']);

    await choose('Leave unscheduled');
    await userEvent.click(screen.getByRole('button', { name: '2. Pick tasks' }));
    await t.write((w) => w.delete('week_pick', weekPickId(WEEK, 't1')));
    await screen.findByRole('button', { name: '3. Schedule, 2 to place' });
    await t.write((w) => setWeekPick(w, WEEK, 't1', 120));
    expect(await screen.findByRole('button', { name: '3. Schedule, 3 to place' })).toBeInTheDocument();
  });

  it('Place later is there only while another waits', async () => {
    await open();
    await screen.findByRole('button', { name: 'Place here' });
    await choose('Leave unscheduled');
    await choose('Leave unscheduled');
    expect(within(now()).getByRole('heading', { name: 'Paint the fence' })).toBeInTheDocument();
    expect(within(now()).getByRole('button', { name: 'Place here' })).toBeInTheDocument();
    expect(within(now()).queryByRole('button', { name: 'Place later' })).toBeNull();
  });

  it('Remove from this week on the card asks as the row does, then moves on, and Undo brings the task back to Now', async () => {
    const t = await open();
    await screen.findByRole('button', { name: 'Place here' });
    await choose('Remove from this week');
    // One question, though the task has a row too.
    const ask = screen.getByRole('dialog', { name: 'Remove Collect the sources from this week' });
    expect(within(ask).getByRole('button', { name: 'Cancel' })).toHaveFocus();
    await userEvent.keyboard('{Escape}');
    expect(within(now()).getByRole('button', { name: 'Remove from this week' })).toHaveFocus();
    await choose('Remove from this week');
    await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Remove' }));
    expect(await screen.findByText('Removed Collect the sources from this week.')).toBeInTheDocument();
    await waitFor(() => expect(within(now()).getByRole('heading', { name: 'Write chapter one' })).toHaveFocus());
    expect((await getRecord(t.db, 'week_pick', weekPickId(WEEK, 't1')))?.deleted_at).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(within(now()).getByRole('heading', { name: 'Collect the sources' })).toBeInTheDocument());
    expect(listed()).toEqual(['▸Collect the sources', '2Write chapter one', '3Paint the fence']);
  });

  it('Place here says so with Undo, which takes the block off and brings the task back to Now', async () => {
    const t = await open();
    await userEvent.click(await screen.findByRole('button', { name: 'Place here' }));
    expect(await screen.findByText('Placed Collect the sources, Mon 2pm.')).toBeInTheDocument();
    expect(t.history.next().undo).toBe('Place here');
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(async () => expect(await blocks(t, 't1')).toEqual([]));
    expect(await within(now()).findByRole('heading', { name: 'Collect the sources' })).toBeInTheDocument();
  });

  it('what was put off or left unscheduled holds while planning is open: another step and back', async () => {
    await open();
    await screen.findByRole('button', { name: 'Place here' });
    await choose('Leave unscheduled');
    await choose('Place later');
    await userEvent.click(screen.getByRole('button', { name: '4. Review' }));
    // Still decided from the other steps.
    await userEvent.click(await screen.findByRole('button', { name: '3. Schedule, 2 to place' }));
    await screen.findByRole('button', { name: 'Place here' });
    expect(listed()).toEqual(['–Collect the sourcesUnscheduled', '▸Paint the fence', '3Write chapter one']);
  });

  it('keeps keyboard focus at the top, on the next task under Now, after each choice, Enter on the block and Done editing', async () => {
    await open();
    (await screen.findByRole('button', { name: 'Place here' })).focus();
    await userEvent.keyboard('{Enter}');
    expect(await screen.findByText('1 of 3 placed')).toBeInTheDocument();
    await waitFor(() => expect(within(now()).getByRole('heading', { name: 'Write chapter one' })).toHaveFocus());

    within(now()).getByRole('button', { name: 'Place later' }).focus();
    await userEvent.keyboard('{Enter}');
    await waitFor(() => expect(within(now()).getByRole('heading', { name: 'Paint the fence' })).toHaveFocus());

    screen.getByRole('group', { name: /^Paint the fence, .*Enter places it\.$/ }).focus();
    await userEvent.keyboard('{Enter}');
    expect(await screen.findByText('2 of 3 placed')).toBeInTheDocument();
    await waitFor(() => expect(within(now()).getByRole('heading', { name: 'Write chapter one' })).toHaveFocus());

    within(now()).getByRole('button', { name: 'Leave unscheduled' }).focus();
    await userEvent.keyboard('{Enter}');
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Nothing left to place' })).toHaveFocus());

    await userEvent.click(rowButton(/^Collect the sources/));
    within(now()).getByRole('button', { name: 'Done editing' }).focus();
    await userEvent.keyboard('{Enter}');
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Nothing left to place' })).toHaveFocus());
  });

  it('a placed task opens its block, with Done editing, and Remove from calendar that offers Undo', async () => {
    const t = await open({
      seed: async (w) => {
        await picked(w);
        await w.create('time_block', { task_id: 't1', start: at('2026-11-03', 18), end: at('2026-11-03', 20), tz: ZONE }, 'b1');
      },
    });
    expect(await screen.findByText('1 of 3 placed')).toBeInTheDocument();
    await userEvent.click(rowButton(/^Collect the sources/));
    const cur = now();
    expect(within(cur).getByText('Tue Nov 3, 6pm to 8pm (2h)')).toBeInTheDocument();
    expect(within(cur).getByRole('button', { name: 'Done editing' })).toBeInTheDocument();
    await userEvent.click(within(cur).getByRole('button', { name: 'Remove from calendar' }));
    await waitFor(async () => expect((await getRecord(t.db, 'time_block', 'b1'))?.cancelled).toBe(true));
    expect(await within(now()).findByRole('button', { name: 'Place here' })).toBeInTheDocument();
    expect(screen.getByText('Removed Collect the sources')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(async () => expect((await getRecord(t.db, 'time_block', 'b1'))?.cancelled).toBeFalsy());
  });

  // Done marks a task done wherever else a block offers it, as Today's block popup does. Here the button only stops
  // changing the block, so it says so, and it leaves the task as it was.
  it("a placed one off's card says Done editing, not Done, and pressing it leaves the task unfinished and moves on", async () => {
    const t = await open({
      seed: async (w) => {
        await picked(w);
        await w.create('time_block', { task_id: 'o1', start: at('2026-11-06', 11, 15), end: at('2026-11-06', 12, 45), tz: ZONE }, 'b1');
      },
    });
    expect(await screen.findByText('1 of 3 placed')).toBeInTheDocument();
    await userEvent.click(rowButton(/^Paint the fence/));
    const cur = now();
    expect(within(cur).getByText('Fri Nov 6, 11:15am to 12:45pm (1h 30m)')).toBeInTheDocument();
    expect(within(cur).queryByRole('button', { name: 'Done' })).toBeNull();
    await userEvent.click(within(cur).getByRole('button', { name: 'Done editing' }));
    expect(within(now()).getByRole('heading', { name: 'Collect the sources' })).toBeInTheDocument();
    expect((await getRecord(t.db, 'task', 'o1'))?.done_at).toBeFalsy();
    expect(await blocks(t, 'o1')).toEqual([[at('2026-11-06', 11, 15), at('2026-11-06', 12, 45)]]);
  });

  it('Place the rest at suggested times places everything left, and Undo takes it all back', async () => {
    const t = await open();
    await userEvent.click(await screen.findByRole('button', { name: 'Place the rest at suggested times' }));
    expect(await screen.findByText('3 of 3 placed')).toBeInTheDocument();
    expect(await blocks(t, 't1')).toHaveLength(1);
    expect(await blocks(t, 't2')).toHaveLength(2);
    expect(await blocks(t, 'o1')).toEqual([[at('2026-11-04', 17), at('2026-11-04', 18, 30)]]);
    expect(screen.getByRole('heading', { name: 'All tasks are placed' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Continue to review' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Place the rest at suggested times' })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    expect(await screen.findByText('0 of 3 placed')).toBeInTheDocument();
    expect(await blocks(t, 't2')).toEqual([]);
  });

  it('puts practices first, in a list of their own, and places them one at a time on their days at their usual time', async () => {
    const t = await open({ seed: async (w) => (await picked(w), stretch(w)) });
    const sessions = async () => (await listRecords(t.db, 'time_block')).filter((b) => b.practice_id === 'pr' && !b.deleted_at).map((b) => b.start);
    expect(await screen.findByText('0 of 4 placed')).toBeInTheDocument();
    expect(await sessions()).toEqual([]);
    const practices = screen.getByRole('list', { name: 'Practices' });
    const tasks = screen.getByRole('list', { name: 'Tasks' });
    expect(practices.compareDocumentPosition(tasks) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect([...practices.querySelectorAll('.schedbtn')].map((b) => b.textContent)).toEqual(['▸Morning stretch']);
    expect([...tasks.querySelectorAll('.schedbtn')].map((b) => b.textContent)).toEqual(['1Collect the sources', '2Write chapter one', '3Paint the fence']);
    // Drawn as Week draws a practice: teal, with a double edge, not by colour alone.
    expect(row('Morning stretch')).toHaveClass('is-practice');
    // Practices are up first, so the first one is being placed without a click.
    const cur = now();
    expect(within(cur).getByRole('heading', { name: 'Morning stretch' })).toBeInTheDocument();
    expect(within(cur).getByText('Practice, 30m on Tue and Wed, around 7am')).toBeInTheDocument();
    expect(within(cur).getByText('Tue Nov 3, 7am to 7:30am (30m)')).toBeInTheDocument();
    expect(within(cur).getByText('Also this week: Wed 7am.')).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: /^Suggested .*: use this time$/ }).map((b) => b.getAttribute('aria-label'))).toEqual(['Suggested Wed Nov 4, 7am: use this time']);
    await userEvent.click(within(cur).getByRole('button', { name: 'Place here' }));
    await waitFor(async () => expect(await sessions()).toEqual([at('2026-11-03', 7)]));
    expect(await within(now()).findByText('Wed Nov 4, 7am to 7:30am (30m)')).toBeInTheDocument();
    // Waiting while another is placed, a practice's row keeps its own mark rather than a number.
    await userEvent.click(rowButton(/^Collect the sources/));
    expect(row('Morning stretch').querySelector('.schedmark')).toHaveTextContent('↻');
    // A practice is skipped from its own list below, so its row has no Remove from this week.
    expect(screen.queryByRole('button', { name: 'Remove Morning stretch from this week' })).toBeNull();
  });

  it('ticks the sessions at their set times as a group, counts them, and Show lists each with Remove from calendar', async () => {
    const t = await open({ seed: atSetTimes });
    expect(await screen.findByText('3 to place · 2 at their set times')).toBeInTheDocument();
    // Nothing of the practice is left to place, so it isn't under Practices.
    expect(screen.queryByRole('list', { name: 'Practices' })).toBeNull();
    const group = screen.getByRole('list', { name: 'At their set times · 2' });
    // One text, which VoiceOver reads whole: WebKit on iOS gives each text node an element.
    expect(screen.getByRole('heading', { name: 'At their set times · 2' }).childNodes).toHaveLength(1);
    expect(within(group).getByText('Morning stretch')).toBeInTheDocument();
    expect(within(group).getByText('Tue and Wed at 7am')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Show sessions at their set times' }));
    expect(screen.getByText('Tue Nov 3, 7am').childNodes).toHaveLength(1);
    await userEvent.click(screen.getByRole('button', { name: 'Remove from calendar: Morning stretch, Tue 7am' }));
    expect(await screen.findByText("Removed Morning stretch from Tue 7am. It's in Unscheduled.")).toBeInTheDocument();
    expect((await getRecord(t.db, 'time_block', 'session:pr:2026-11-03'))?.cancelled).toBe(true);
    // Tuesday waits under Practices now, at its set time first.
    expect(within(await screen.findByRole('list', { name: 'Practices' })).getByRole('button', { name: /^Morning stretch/ })).toBeInTheDocument();
    expect(await screen.findByText('4 to place · 1 at their set times')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    expect(await screen.findByText('3 to place · 2 at their set times')).toBeInTheDocument();
  });

  it('a session whose set time is taken comes first under Practices, says why, and offers Skip Wednesday', async () => {
    const t = await open({ seed: async (w) => (await atSetTimes(w), await w.delete('time_block', 'session:pr:2026-11-04'), dentist(w)) });
    expect(await screen.findByText('4 to place · 1 at their set times')).toBeInTheDocument();
    const practices = screen.getByRole('list', { name: 'Practices' });
    expect(within(practices).getByText('Wed Nov 4 · 7am is taken')).toBeInTheDocument();
    expect(within(practices).getByRole('button', { name: /^Morning stretch/ }).querySelector('[data-icon="warning"]')).not.toBeNull();
    const cur = now();
    expect(within(cur).getByText('Wed Nov 4, 8am to 8:30am (30m)')).toBeInTheDocument();
    expect(within(cur).getByText('7am is taken by Dentist, so 8am')).toBeInTheDocument();
    expect(within(screen.getByRole('list', { name: 'At their set times · 1' })).getByText('Tue at 7am')).toBeInTheDocument();
    expect(within(cur).getAllByRole('button').map((b) => b.textContent)).toEqual(['Place here', 'Leave unscheduled', 'Skip Wednesday', 'Place later']);
    await userEvent.click(within(cur).getByRole('button', { name: 'Skip Wednesday' }));
    expect(await screen.findByText('Skipped Morning stretch on Wednesday this week.')).toBeInTheDocument();
    expect((await getRecord(t.db, 'week_plan', `week:${WEEK}`))?.skipped_sessions).toEqual(['pr:2026-11-04']);
    await waitFor(() => expect(screen.queryByRole('list', { name: 'Practices' })).toBeNull());
  });

  const piano = (w: Writer) => w.create('practice', { title: 'Piano', target_min: 60, per: 'week', sessions: 2, state: 'active' }, 'pi');
  /** Each list's name with its rows', in the order they come up. */
  const queue = () => [...document.querySelectorAll('.schedcard .schedlist')].map((l) => [document.getElementById(l.getAttribute('aria-labelledby')!)!.textContent, ...[...l.querySelectorAll('.schedbtn .subline:first-child')].map((x) => x.textContent)]);

  it('a practice has the same four choices, with Skip this week for Remove, and Undo puts its sessions back', async () => {
    const t = await open({
      seed: async (w) => {
        await picked(w);
        await piano(w);
        await w.create('time_block', { practice_id: 'pi', start: at('2026-11-04', 18), end: at('2026-11-04', 18, 30), tz: ZONE }, 'p1');
      },
    });
    await waitFor(() => expect(within(now()).getByRole('heading', { name: 'Piano' })).toBeInTheDocument());
    expect(within(now()).getAllByRole('button').map((b) => b.textContent)).toEqual(['Place here', 'Leave unscheduled', 'Skip this week', 'Place later']);
    await choose('Skip this week');
    expect(await screen.findByText('Skipped Piano this week, and removed its session from the calendar.')).toBeInTheDocument();
    expect((await getRecord(t.db, 'week_plan', `week:${WEEK}`))?.skipped_practices).toEqual(['pi']);
    expect((await getRecord(t.db, 'time_block', 'p1'))?.deleted_at).toBeTruthy();
    await waitFor(() => expect(within(now()).getByRole('heading', { name: 'Collect the sources' })).toBeInTheDocument());
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(within(now()).getByRole('heading', { name: 'Piano' })).toBeInTheDocument());
    expect((await getRecord(t.db, 'time_block', 'p1'))?.deleted_at).toBeFalsy();
  });

  it('a session with no open time on its day is skipped for that day only, not the week', async () => {
    const t = await open({
      seed: async (w) => {
        await atSetTimes(w);
        await w.delete('time_block', 'session:pr:2026-11-04');
        await w.create('calendar', { connected: true, events: [{ id: 'e1', calendar: 'primary', title: 'Conference', start: at('2026-11-04', 0), end: at('2026-11-05', 0) }] }, 'calendar');
      },
    });
    await waitFor(() => expect(within(now()).getByRole('heading', { name: 'Morning stretch' })).toBeInTheDocument());
    await choose('Skip Wednesday');
    expect(await screen.findByText('Skipped Morning stretch on Wednesday this week.')).toBeInTheDocument();
    expect((await getRecord(t.db, 'time_block', 'session:pr:2026-11-03'))?.deleted_at).toBeFalsy();
  });

  it('a practice placed later moves below the tasks, where it comes up again', async () => {
    await open({ seed: async (w) => (await picked(w), piano(w)) });
    await waitFor(() => expect(within(now()).getByRole('heading', { name: 'Piano' })).toBeInTheDocument());
    await choose('Place later');
    expect(queue()).toEqual([['Tasks', 'Collect the sources', 'Write chapter one', 'Paint the fence'], ['Practices', 'Piano']]);
    await choose('Place later');
    expect(queue()).toEqual([['Tasks', 'Write chapter one', 'Paint the fence'], ['Practices', 'Piano'], ['Tasks placed later', 'Collect the sources']]);
    // Numbered through both lists.
    expect(row('Collect the sources').querySelector('.schedmark')).toHaveTextContent('3');
  });

  it('a practice left unscheduled stays off the week when the rest is placed', async () => {
    const t = await open({ seed: async (w) => (await picked(w), await piano(w), stretch(w)) });
    await waitFor(() => expect(within(now()).getByRole('heading', { name: 'Piano' })).toBeInTheDocument());
    await choose('Leave unscheduled');
    expect(within(row('Piano')).getByText('Unscheduled')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Place the rest at suggested times' }));
    expect(await screen.findByText('Nothing left to place · 1 unscheduled · 2 at their set times')).toBeInTheDocument();
    expect((await listRecords(t.db, 'time_block')).filter((b) => b.practice_id === 'pi')).toEqual([]);
  });

  it('a practice can be skipped this week, which takes its sessions off, and included again with nothing placed', async () => {
    const t = await open({
      seed: async (w) => {
        await picked(w);
        await stretch(w);
        await w.create('time_block', { practice_id: 'pr', start: at('2026-11-03', 7), end: at('2026-11-03', 7, 30), tz: ZONE }, 's1');
      },
    });
    const sessions = async () => (await listRecords(t.db, 'time_block')).filter((b) => b.practice_id === 'pr' && !b.deleted_at);
    const toggle = await screen.findByRole('button', { name: 'Skip a practice this week' });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await userEvent.click(toggle);
    expect(await screen.findByText('1 session, 30m')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Skip this week, Morning stretch' }));
    expect(await screen.findByText('Skipped this week')).toBeInTheDocument();
    expect(await sessions()).toEqual([]);
    expect(screen.queryByText('Morning stretch', { selector: '.subline' })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Include this week, Morning stretch' }));
    expect(await screen.findByText('0 sessions, 0m')).toBeInTheDocument();
    expect(await sessions()).toEqual([]);
    expect(row('Morning stretch')).toBeInTheDocument();
  });

  it('Place the rest places the practices too, and Undo takes them back', async () => {
    const t = await open({ seed: async (w) => (await picked(w), stretch(w)) });
    const sessions = async () => (await listRecords(t.db, 'time_block')).filter((b) => b.practice_id === 'pr' && !b.deleted_at).map((b) => b.start).sort();
    await userEvent.click(await screen.findByRole('button', { name: 'Place the rest at suggested times' }));
    // Both sessions land at their set time, so they join the group.
    expect(await screen.findByText('Nothing left to place · 2 at their set times')).toBeInTheDocument();
    expect(await sessions()).toHaveLength(2);
    expect(screen.getByText('Placed 6 blocks')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    expect(await screen.findByText('0 of 4 placed')).toBeInTheDocument();
    expect(await sessions()).toEqual([]);
  });

  it("Place the rest puts each session at its own day's time, and one Undo takes them all off", async () => {
    const t = await open({ seed: async (w) => (await picked(w), await stretch(w), w.set('practice', 'pr', { day_times: [null, null, 9 * 60, null, null, null, null] })) });
    const sessions = async () => (await listRecords(t.db, 'time_block')).filter((b) => b.practice_id === 'pr' && !b.deleted_at).map((b) => b.start).sort();
    await userEvent.click(await screen.findByRole('button', { name: 'Place the rest at suggested times' }));
    expect(await screen.findByText('Nothing left to place · 2 at their set times')).toBeInTheDocument();
    expect(await sessions()).toEqual([at('2026-11-03', 7), at('2026-11-04', 9)]);
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(async () => expect(await sessions()).toEqual([]));
  });

  it('moving a practice session asks whether to keep its time, and Yes on Tuesdays changes only that day', async () => {
    const t = await open({
      seed: async (w) => {
        await picked(w);
        await stretch(w);
        await w.create('time_block', { practice_id: 'pr', start: at('2026-11-03', 7), end: at('2026-11-03', 7, 30), tz: ZONE }, 's1');
        await w.create('time_block', { practice_id: 'pr', start: at('2026-11-04', 7), end: at('2026-11-04', 7, 30), tz: ZONE }, 's2');
      },
    });
    const session = await screen.findByRole('group', { name: /^Morning stretch, Tue Nov 3, 7am to 7:30am, Practice\./ });
    fireEvent.keyDown(session, { key: 'ArrowDown' });
    const ask = await screen.findByRole('group', { name: 'Use 7:15am in future weeks too?' });
    expect(ask).toHaveAccessibleDescription('Morning stretch moved to Tue 7:15am.');
    // Moving a block leaves the task being placed as it was.
    expect(rowButton(/^Collect the sources/)).toHaveAttribute('aria-current', 'step');
    expect(within(ask).getAllByRole('button').map((b) => b.textContent)).toEqual(['No, just this week', 'Yes, on Tuesdays', 'Yes, on Tuesdays and Wednesdays']);
    await userEvent.click(within(ask).getByRole('button', { name: 'Yes, on Tuesdays' }));
    await waitFor(async () => expect((await getRecord(t.db, 'practice', 'pr'))?.day_times).toEqual([null, 7 * 60 + 15, null, null, null, null, null]));
    expect((await getRecord(t.db, 'practice', 'pr'))?.preferred_times).toEqual([7 * 60]);
    expect(await screen.findByText('Morning stretch is now 7:15am on Tuesdays.')).toBeInTheDocument();
    expect((await getRecord(t.db, 'time_block', 's2'))?.start).toBe(at('2026-11-04', 7));
    expect(screen.queryByRole('group', { name: 'Use 7:15am in future weeks too?' })).toBeNull();
  });

  it('moving a session of a practice at any time asks nothing, and a new length still asks', async () => {
    await open({
      seed: async (w) => {
        await picked(w);
        await stretch(w);
        await w.set('practice', 'pr', { preferred_times: [] });
        await w.create('time_block', { practice_id: 'pr', start: at('2026-11-03', 7), end: at('2026-11-03', 7, 30), tz: ZONE }, 's1');
      },
    });
    fireEvent.keyDown(await screen.findByRole('group', { name: /^Morning stretch, Tue Nov 3, 7am to 7:30am, Practice\./ }), { key: 'ArrowDown' });
    const moved = await screen.findByRole('group', { name: /^Morning stretch, Tue Nov 3, 7:15am to 7:45am, Practice\./ });
    expect(screen.queryByRole('group', { name: /future weeks/ })).toBeNull();
    fireEvent.keyDown(moved, { key: 'ArrowDown', shiftKey: true });
    expect(await screen.findByRole('group', { name: 'Use 45m in future weeks too?' })).toHaveAccessibleDescription('Morning stretch is now 45m on Tuesday.');
  });

  it('Place here over a placed block takes it off to place again, says so first, and Undo puts it all back', async () => {
    const t = await open({
      seed: async (w) => {
        await picked(w);
        await w.create('time_block', { task_id: 'o1', start: at('2026-11-03', 15), end: at('2026-11-03', 16, 30), tz: ZONE }, 'b1');
      },
    });
    expect(await screen.findByText('1 of 3 placed')).toBeInTheDocument();
    const under = () => screen.getByRole('group', { name: /^Paint the fence, Tue Nov 3, 3pm to 4:30pm, One off\./ });
    const was = under().getAttribute('style');
    fireEvent.keyDown(screen.getByRole('group', { name: /^Collect the sources, Mon Nov 2, 2pm to 4pm/ }), { key: 'ArrowRight' });
    const cur = now();
    expect(within(cur).getByText('Tue Nov 3, 2pm to 4pm (2h)')).toBeInTheDocument();
    expect(within(cur).getByText('Overlaps Paint the fence, 3pm to 4:30pm.')).toBeInTheDocument();
    expect(within(cur).queryByText('That overlaps Paint the fence.')).toBeNull();
    // The draft sits beside the block, which keeps its place and size.
    expect(screen.getByRole('group', { name: /^Collect the sources, Tue Nov 3, 2pm to 4pm, Project\. Being placed\./ })).toHaveClass('evdraft', 'beside');
    expect(under().getAttribute('style')).toBe(was);

    // Place here asks first, with Keep both ready for Enter.
    await userEvent.click(within(cur).getByRole('button', { name: 'Place here' }));
    const ask = await screen.findByRole('dialog', { name: 'Schedule both at the same time?' });
    expect(within(ask).getByRole('button', { name: 'Keep both' })).toHaveFocus();
    await userEvent.click(within(ask).getByRole('button', { name: 'Replace' }));
    await waitFor(async () => expect(await blocks(t, 't1')).toEqual([[at('2026-11-03', 14), at('2026-11-03', 16)]]));
    expect((await getRecord(t.db, 'time_block', 'b1'))?.cancelled).toBe(true);
    expect(await screen.findByText('Removed Paint the fence from the calendar to place again')).toBeInTheDocument();
    expect(row('Paint the fence').querySelector('.schedmark')).toHaveTextContent('3');
    expect(screen.getByText('1 of 3 placed')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(async () => expect((await getRecord(t.db, 'time_block', 'b1'))?.cancelled).toBeFalsy());
    expect(await blocks(t, 't1')).toEqual([]);
    expect(await within(row('Paint the fence')).findByText('Tue 3pm')).toBeInTheDocument();
  });

  it('a press outside the question about an overlap is Cancel, so a task moved while it was open is never placed where it was', async () => {
    const t = await open({
      seed: async (w) => {
        await picked(w);
        await w.create('time_block', { task_id: 'o1', start: at('2026-11-03', 15), end: at('2026-11-03', 16, 30), tz: ZONE }, 'b1');
      },
    });
    fireEvent.keyDown(await screen.findByRole('group', { name: /^Collect the sources, Mon Nov 2, 2pm to 4pm/ }), { key: 'ArrowRight' });
    await userEvent.click(within(now()).getByRole('button', { name: 'Place here' }));
    const ask = await screen.findByRole('dialog', { name: 'Schedule both at the same time?' });
    // Drawn over the page, not in the list, which the week is drawn over.
    expect(ask.closest('.planleft')).toBeNull();
    fireEvent.pointerDown(within(ask).getByText(/^Collect the sources overlaps/));
    expect(ask).toBeInTheDocument();
    fireEvent.pointerDown(screen.getByRole('group', { name: /^Collect the sources, Tue Nov 3, 2pm to 4pm/ }));
    expect(ask).not.toBeInTheDocument();
    expect(await blocks(t, 't1')).toEqual([]);
  });

  it('Place here over a placed block: Keep both, with Enter, places beside it, and Cancel places nothing', async () => {
    const t = await open({
      seed: async (w) => {
        await picked(w);
        await w.create('time_block', { task_id: 'o1', start: at('2026-11-03', 15), end: at('2026-11-03', 16, 30), tz: ZONE }, 'b1');
      },
    });
    fireEvent.keyDown(await screen.findByRole('group', { name: /^Collect the sources, Mon Nov 2, 2pm to 4pm/ }), { key: 'ArrowRight' });
    await userEvent.click(within(now()).getByRole('button', { name: 'Place here' }));
    await userEvent.click(within(await screen.findByRole('dialog', { name: 'Schedule both at the same time?' })).getByRole('button', { name: 'Cancel' }));
    expect(await blocks(t, 't1')).toEqual([]);
    expect(within(now()).getByRole('button', { name: 'Place here' })).toBeInTheDocument();

    await userEvent.click(within(now()).getByRole('button', { name: 'Place here' }));
    await screen.findByRole('dialog', { name: 'Schedule both at the same time?' });
    await userEvent.keyboard('{Enter}');
    await waitFor(async () => expect(await blocks(t, 't1')).toEqual([[at('2026-11-03', 14), at('2026-11-03', 16)]]));
    expect((await getRecord(t.db, 'time_block', 'b1'))?.cancelled).toBeFalsy();
  });

  it('a block under way stays where it is under the draft, and Place here can only keep both', async () => {
    const t = await open({
      seed: async (w) => {
        await picked(w);
        await w.create('time_block', { task_id: 't2', start: at(WEEK, 13, 30), end: at(WEEK, 14, 30), tz: ZONE }, 'b2');
      },
    });
    fireEvent.keyDown(await screen.findByRole('group', { name: /^Collect the sources, Mon Nov 2, 2:30pm to 4:30pm/ }), { key: 'ArrowUp' });
    const cur = now();
    expect(within(cur).getByText('Mon Nov 2, 2:15pm to 4:15pm (2h)')).toBeInTheDocument();
    expect(within(cur).getByText('That overlaps Write chapter one.')).toBeInTheDocument();
    await userEvent.click(within(cur).getByRole('button', { name: 'Place here' }));
    const ask = await screen.findByRole('dialog', { name: 'Schedule both at the same time?' });
    expect(within(ask).queryByRole('button', { name: 'Replace' })).toBeNull();
    await userEvent.click(within(ask).getByRole('button', { name: 'Keep both' }));
    await waitFor(async () => expect(await blocks(t, 't1')).toEqual([[at(WEEK, 14, 15), at(WEEK, 16, 15)]]));
    expect(await blocks(t, 't2')).toEqual([[at(WEEK, 13, 30), at(WEEK, 14, 30)]]);
  });

  it('dragging a placed block only moves it; a click selects it', async () => {
    const t = await open({
      seed: async (w) => {
        await picked(w);
        await w.create('time_block', { task_id: 'o1', start: at('2026-11-03', 15), end: at('2026-11-03', 16, 30), tz: ZONE }, 'b1');
      },
    });
    const placed = await screen.findByRole('group', { name: /^Paint the fence, Tue Nov 3, 3pm to 4:30pm/ });
    // 40px is an hour.
    holdDown(placed, { clientX: 100, clientY: 100 });
    fireEvent.pointerMove(window, { clientX: 100, clientY: 140 });
    fireEvent.pointerUp(window, { clientX: 100, clientY: 140 });
    await waitFor(async () => expect(await blocks(t, 'o1')).toEqual([[at('2026-11-03', 16), at('2026-11-03', 17, 30)]]));
    expect(rowButton(/^Collect the sources/)).toHaveAttribute('aria-current', 'step');
    expect(screen.getByRole('group', { name: /^Collect the sources, Mon Nov 2, 2pm to 4pm, .*Enter places it\.$/ })).toHaveClass('evdraft');
    expect(screen.queryByRole('button', { name: 'Remove from calendar' })).toBeNull();

    const moved = screen.getByRole('group', { name: /^Paint the fence, Tue Nov 3, 4pm to 5:30pm/ });
    fireEvent.pointerDown(moved, { clientX: 100, clientY: 100, button: 0 });
    fireEvent.pointerUp(window, { clientX: 100, clientY: 100 });
    expect(await within(now()).findByRole('button', { name: 'Remove from calendar' })).toBeInTheDocument();
    expect(rowButton(/^Paint the fence/)).toHaveAttribute('aria-current', 'step');
  });

  it('switching to another task or block never places the one waiting', async () => {
    const t = await open({
      seed: async (w) => {
        await picked(w);
        await w.create('time_block', { task_id: 'o1', start: at('2026-11-03', 15), end: at('2026-11-03', 16, 30), tz: ZONE }, 'b1');
      },
    });
    fireEvent.keyDown(await screen.findByRole('group', { name: /^Collect the sources, Mon Nov 2, 2pm to 4pm/ }), { key: 'ArrowDown' });
    expect(within(now()).getByText('Mon Nov 2, 2:15pm to 4:15pm (2h)')).toBeInTheDocument();
    await userEvent.click(rowButton(/^Write chapter one/));
    expect(rowButton(/^Write chapter one/)).toHaveAttribute('aria-current', 'step');
    const placed = screen.getByRole('group', { name: /^Paint the fence, Tue Nov 3, 3pm to 4:30pm/ });
    fireEvent.pointerDown(placed, { clientX: 100, clientY: 100, button: 0 });
    fireEvent.pointerUp(window, { clientX: 100, clientY: 100 });
    expect(await within(now()).findByRole('button', { name: 'Remove from calendar' })).toBeInTheDocument();
    expect(await blocks(t, 't1')).toEqual([]);
    expect(await blocks(t, 't2')).toEqual([]);
    expect(screen.getByText('1 of 3 placed')).toBeInTheDocument();
    await userEvent.click(rowButton(/^Collect the sources/));
    expect(within(now()).getByRole('button', { name: 'Place here' })).toBeInTheDocument();
  });

  it('a block moved by hand stays where it was put when its task, another task or a placed block is clicked', async () => {
    const t = await open({
      seed: async (w) => {
        await picked(w);
        await w.create('time_block', { task_id: 'o1', start: at('2026-11-03', 15), end: at('2026-11-03', 16, 30), tz: ZONE }, 'b1');
      },
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Suggested Thu Nov 5, 7am: use this time' }));
    fireEvent.keyDown(screen.getByRole('group', { name: /^Collect the sources, Thu Nov 5, 7am/ }), { key: 'ArrowDown' });
    const moved = () => {
      expect(screen.getByRole('group', { name: /^Collect the sources, Thu Nov 5, 7:15am to 9:15am, .*Enter places it\.$/ })).toHaveClass('evdraft');
      expect(within(now()).getByText('Thu Nov 5, 7:15am to 9:15am (2h)')).toBeInTheDocument();
    };
    moved();
    await userEvent.click(rowButton(/^Collect the sources/));
    await closePopup();
    moved();
    await userEvent.click(rowButton(/^Write chapter one/));
    await closePopup();
    await userEvent.click(rowButton(/^Collect the sources/));
    await closePopup();
    moved();
    const placed = screen.getByRole('group', { name: /^Paint the fence, Tue Nov 3, 3pm to 4:30pm/ });
    fireEvent.pointerDown(placed, { clientX: 100, clientY: 100, button: 0 });
    fireEvent.pointerUp(window, { clientX: 100, clientY: 100 });
    await closePopup();
    await userEvent.click(within(now()).getByRole('button', { name: 'Done editing' }));
    moved();

    // Placed there, a click on its block or its row leaves it there.
    await userEvent.click(within(now()).getByRole('button', { name: 'Place here' }));
    await waitFor(async () => expect(await blocks(t, 't1')).toEqual([[at('2026-11-05', 7, 15), at('2026-11-05', 9, 15)]]));
    const block = screen.getByRole('group', { name: /^Collect the sources, Thu Nov 5, 7:15am to 9:15am, Project\./ });
    fireEvent.pointerDown(block, { clientX: 100, clientY: 100, button: 0 });
    fireEvent.pointerUp(window, { clientX: 100, clientY: 100 });
    await closePopup();
    await userEvent.click(rowButton(/^Collect the sources/));
    await closePopup();
    expect(within(now()).getByText('Thu Nov 5, 7:15am to 9:15am (2h)')).toBeInTheDocument();
    expect(await blocks(t, 't1')).toEqual([[at('2026-11-05', 7, 15), at('2026-11-05', 9, 15)]]);
  });

  it("a task's row and its placed block open the task's popup, by click or Enter, and nothing moves", async () => {
    const t = await open({
      seed: async (w) => {
        await picked(w);
        await w.create('time_block', { task_id: 'o1', start: at('2026-11-03', 15), end: at('2026-11-03', 16, 30), tz: ZONE }, 'b1');
      },
    });
    await screen.findByRole('list', { name: 'Tasks' });
    const chapter = rowButton(/^Write chapter one/);
    expect(chapter).toHaveAttribute('aria-haspopup', 'dialog');
    await userEvent.click(chapter);
    const popup = await screen.findByRole('dialog', { name: 'Write chapter one' });
    expect(within(popup).getByRole('button', { name: 'Mark done' })).toBeVisible();
    expect(within(popup).getByRole('button', { name: 'Rename Write chapter one' })).toBeVisible();
    await closePopup();
    // Chosen as the one to place, and focus is back on the row.
    expect(chapter).toHaveFocus();
    expect(chapter).toHaveAttribute('aria-current', 'step');
    expect(within(now()).getByRole('button', { name: 'Place here' })).toBeInTheDocument();

    rowButton(/^Collect the sources/).focus();
    await userEvent.keyboard('{Enter}');
    expect(await screen.findByRole('dialog', { name: 'Collect the sources' })).toBeInTheDocument();
    await closePopup();

    const placed = screen.getByRole('group', { name: /^Paint the fence, Tue Nov 3, 3pm to 4:30pm, One off\. .*Enter opens it\.$/ });
    fireEvent.pointerDown(placed, { clientX: 100, clientY: 100, button: 0 });
    fireEvent.pointerUp(window, { clientX: 100, clientY: 100 });
    expect(await screen.findByRole('dialog', { name: 'Paint the fence' })).toBeInTheDocument();
    await closePopup();
    // Its block is chosen behind the popup, as a click chose it before, and still says Enter opens it.
    expect(within(now()).getByRole('button', { name: 'Remove from calendar' })).toBeInTheDocument();
    expect(screen.getByRole('group', { name: 'Paint the fence, Tue Nov 3, 3pm to 4:30pm, One off. Arrow keys move it, Shift and arrows change its length, Enter opens it.' })).toHaveClass('evdraft');
    await userEvent.click(within(now()).getByRole('button', { name: 'Done editing' }));

    screen.getByRole('group', { name: /^Paint the fence, Tue Nov 3, 3pm to 4:30pm/ }).focus();
    await userEvent.keyboard('{Enter}');
    expect(await screen.findByRole('dialog', { name: 'Paint the fence' })).toBeInTheDocument();
    await closePopup();
    expect(await blocks(t, 'o1')).toEqual([[at('2026-11-03', 15), at('2026-11-03', 16, 30)]]);
    expect(await blocks(t, 't1')).toEqual([]);
    expect(await blocks(t, 't2')).toEqual([]);
  });

  it("Mark done in a task's popup takes it off the step's list and its block off the week", async () => {
    const t = await open({
      seed: async (w) => {
        await picked(w);
        await w.create('time_block', { task_id: 't2', start: at('2026-11-03', 15), end: at('2026-11-03', 17), tz: ZONE }, 'b1');
      },
    });
    const placed = await screen.findByRole('group', { name: /^Write chapter one, Tue Nov 3, 3pm to 5pm/ });
    fireEvent.pointerDown(placed, { clientX: 100, clientY: 100, button: 0 });
    fireEvent.pointerUp(window, { clientX: 100, clientY: 100 });
    await userEvent.click(within(await screen.findByRole('dialog', { name: 'Write chapter one' })).getByRole('button', { name: 'Mark done' }));
    await waitFor(async () => expect((await getRecord(t.db, 'task', 't2'))?.done_at).toBeTruthy());
    await closePopup();
    expect(await blocks(t, 't2')).toEqual([]);
    expect(screen.queryByRole('group', { name: /^Write chapter one/ })).toBeNull();
    expect(within(screen.getByRole('list', { name: 'Tasks' })).queryByRole('button', { name: /^Write chapter one/ })).toBeNull();
    expect(screen.getByText('0 of 2 placed')).toBeInTheDocument();
    expect(within(now()).getByRole('heading', { name: 'Collect the sources' })).toBeInTheDocument();
  });

  it("counts what's left to place as Week's Unscheduled does: a block running into next week counts only its hour in this one", async () => {
    await open({
      seed: async (w) => {
        await picked(w);
        await w.create('time_block', { task_id: 't2', start: at('2026-11-08', 23), end: at('2026-11-09', 1), tz: ZONE });
      },
    });
    await userEvent.click(within(await screen.findByRole('list', { name: 'Tasks' })).getByRole('button', { name: /^Write chapter one/ }));
    // 4h picked, less the hour this week: 3h, so a 2h block leaves 1h to place, as Week shows "3h of 4h left".
    expect(within(now()).getByText('1h more of this task stays to place')).toBeInTheDocument();
  });

  it('pins the task being placed at the top under Now; the list below keeps its order, and a clicked row keeps focus', async () => {
    await open();
    const tasks = await screen.findByRole('list', { name: 'Tasks' });
    expect(now().compareDocumentPosition(tasks) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const order = () => [...tasks.querySelectorAll('.schedbtn')].map((b) => b.textContent);
    expect(order()).toEqual(['▸Collect the sources', '2Write chapter one', '3Paint the fence']);
    const fence = rowButton(/^Paint the fence/);
    await userEvent.click(fence);
    await closePopup();
    expect(within(now()).getByRole('heading', { name: 'Paint the fence' })).toBeInTheDocument();
    expect(within(now()).getByRole('button', { name: 'Place here' })).toBeInTheDocument();
    // Nothing in the list moved, so the row clicked is still there, with focus.
    expect(order()).toEqual(['1Collect the sources', '2Write chapter one', '▸Paint the fence']);
    expect(fence).toBeInTheDocument();
    expect(fence).toHaveFocus();
    expect(fence).toHaveAttribute('aria-current', 'step');
  });

  it("Remove from this week asks first, and Cancel or Esc leaves the task in this week's plan, with focus back on the action", async () => {
    const t = await open();
    const action = await screen.findByRole('button', { name: 'Remove Write chapter one from this week' });
    await userEvent.click(action);
    const ask = screen.getByRole('dialog', { name: 'Remove Write chapter one from this week' });
    expect(within(ask).getByRole('heading', { name: 'Remove Write chapter one from this week?' }).childNodes).toHaveLength(1);
    expect(within(ask).getByText('It stays in its project.')).toBeVisible();
    expect(within(ask).getByRole('button', { name: 'Cancel' })).toHaveFocus();
    await userEvent.click(within(ask).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(action).toHaveFocus();

    await userEvent.keyboard('{Enter}');
    expect(within(screen.getByRole('dialog', { name: 'Remove Write chapter one from this week' })).getByRole('button', { name: 'Cancel' })).toHaveFocus();
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(action).toHaveFocus();
    expect((await getRecord(t.db, 'week_pick', weekPickId(WEEK, 't2')))?.deleted_at).toBeFalsy();
    expect(row('Write chapter one')).toBeInTheDocument();
  });

  it('Remove takes the pick and its blocks still to come out of this week, not the task, and Undo puts them all back', async () => {
    const t = await open({
      seed: async (w) => {
        await picked(w);
        // This morning's hour has been and gone, so it stays.
        await w.create('time_block', { task_id: 't2', start: at(WEEK, 9), end: at(WEEK, 10), tz: ZONE }, 'gone');
        await w.create('time_block', { task_id: 't2', start: at('2026-11-03', 9), end: at('2026-11-03', 11), tz: ZONE }, 'b2');
      },
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Remove Write chapter one from this week' }));
    await userEvent.click(within(screen.getByRole('dialog', { name: 'Remove Write chapter one from this week' })).getByRole('button', { name: 'Remove' }));
    await waitFor(async () => expect((await getRecord(t.db, 'week_pick', weekPickId(WEEK, 't2')))?.deleted_at).toBeTruthy());
    expect((await getRecord(t.db, 'time_block', 'b2'))?.cancelled).toBe(true);
    expect((await getRecord(t.db, 'time_block', 'gone'))?.cancelled).toBeFalsy();
    const task = await getRecord(t.db, 'task', 't2');
    expect([task?.deleted_at, task?.done_at, task?.cancelled_at].map(Boolean)).toEqual([false, false, false]);
    expect(screen.queryByText('Write chapter one', { selector: '.subline' })).toBeNull();
    expect(await screen.findByText('Removed Write chapter one from this week, and removed its block from the calendar.')).toBeInTheDocument();
    // What was pressed has gone, so focus goes to Undo.
    const undo = screen.getByRole('button', { name: 'Undo' });
    expect(undo).toHaveFocus();
    await userEvent.click(undo);
    await waitFor(async () => expect((await getRecord(t.db, 'week_pick', weekPickId(WEEK, 't2')))?.deleted_at).toBeFalsy());
    expect((await getRecord(t.db, 'week_pick', weekPickId(WEEK, 't2')))?.minutes).toBe(240);
    expect((await getRecord(t.db, 'time_block', 'b2'))?.cancelled).toBeFalsy();
    expect(await screen.findByText('Write chapter one', { selector: '.subline' })).toBeInTheDocument();
  });

  it('removing the task being placed moves on to the next, and a one off stays in One offs', async () => {
    const t = await open();
    await userEvent.click(await screen.findByRole('button', { name: 'Remove Collect the sources from this week' }));
    await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Remove' }));
    expect(await screen.findByText('Removed Collect the sources from this week.')).toBeInTheDocument();
    expect(within(now()).getByRole('heading', { name: 'Write chapter one' })).toBeInTheDocument();
    expect(screen.getByText('0 of 2 placed')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Remove Paint the fence from this week' }));
    expect(screen.getByRole('dialog', { name: 'Remove Paint the fence from this week' })).toHaveTextContent(
      'Remove Paint the fence from this week?It stays in One offs.',
    );
    await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Remove' }));
    await waitFor(async () => expect((await getRecord(t.db, 'week_pick', weekPickId(WEEK, 'o1')))?.deleted_at).toBeTruthy());
    expect((await getRecord(t.db, 'task', 'o1'))?.deleted_at).toBeFalsy();
  });

  it('with nothing picked, says so and moves on to Review', async () => {
    await open({ seed: async () => undefined });
    expect(await screen.findByRole('heading', { name: 'Nothing is picked yet' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Continue to review' }));
    expect(await screen.findByRole('button', { name: 'Finish plan' })).toBeInTheDocument();
  });
});

describe("a task's placed block made shorter in Schedule", () => {
  const fence = async (w: Writer) => {
    await picked(w);
    await w.create('time_block', { task_id: 'o1', start: at('2026-11-03', 15), end: at('2026-11-03', 16, 30), tz: ZONE }, 'b1');
  };

  it('on desktop asks beside the list, and Change the estimate takes the rest off the task and the week', async () => {
    const t = await open({ seed: fence });
    const placed = await screen.findByRole('group', { name: /^Paint the fence, Tue Nov 3, 3pm to 4:30pm/ });
    placed.focus();
    await userEvent.keyboard('{Shift>}{ArrowUp}{/Shift}');
    const ask = await screen.findByRole('group', { name: 'What about the other 15m?' });
    await userEvent.click(within(ask).getByRole('button', { name: 'Change the estimate' }));
    await waitFor(async () => expect(await getRecord(t.db, 'task', 'o1')).toMatchObject({ estimate_min: 75 }));
    expect(await getRecord(t.db, 'week_pick', weekPickId(WEEK, 'o1'))).toMatchObject({ minutes: 75 });
  });

  it('on phone asks in a sheet, and closing it unanswered keeps the rest unscheduled', async () => {
    const t = await open({ layout: 'phone', seed: fence });
    await userEvent.click(await screen.findByRole('button', { name: /^Tue Nov 3,/ }));
    const placed = await screen.findByRole('slider', { name: /^Paint the fence\./ });
    placed.focus();
    await userEvent.keyboard('{Shift>}{ArrowUp}{/Shift}');
    const sheet = await screen.findByRole('dialog', { name: 'What about the other 15m?' });
    expect(within(sheet).getByRole('button', { name: 'Split it' })).toBeVisible();
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'What about the other 15m?' })).toBeNull());
    expect(await getRecord(t.db, 'task', 'o1')).toMatchObject({ estimate_min: 90 });
  });

  it('on phone, a block dragged shorter goes back where it was when its save fails, and nothing asks', async () => {
    const t = await open({ layout: 'phone', seed: fence });
    await userEvent.click(await screen.findByRole('button', { name: /^Tue Nov 3,/ }));
    const placed = await screen.findByRole('slider', { name: /^Paint the fence\./ });
    vi.spyOn(t.db, 'transaction').mockRejectedValueOnce(new Error('disk full'));
    // jsdom has no layout, so the day is as tall as it's drawn, 48px an hour: its bottom edge 24px up is half an hour.
    holdDown(placed.querySelector('.rz')!, { clientY: 300 });
    fireEvent.pointerMove(window, { clientY: 276 });
    fireEvent.pointerUp(window, { clientY: 276 });
    await waitFor(() => expect(screen.getByText("Couldn't save that. Try again.")).toBeVisible());
    await waitFor(() => expect(screen.getByRole('slider', { name: /^Paint the fence\./ })).toHaveAttribute('aria-valuetext', 'Tue Nov 3, 3pm to 4:30pm'));
    expect(await getRecord(t.db, 'time_block', 'b1')).toMatchObject({ end: at('2026-11-03', 16, 30) });
    expect(screen.queryByText(/^What about the other/)).toBeNull();
  });
});

describe('Schedule on phone', () => {
  const phone = (options: Parameters<typeof open>[0] = {}) => open({ layout: 'phone', ...options });

  it('compares days in the strip, shows the current task in the dock, and places it', async () => {
    const t = await phone();
    const strip = await screen.findByRole('group', { name: 'Compare days' });
    expect(within(strip).getByRole('button', { name: /^Mon Nov 2, M 2, .*, 2pm suggested, .* free$/ })).toHaveAttribute('aria-pressed', 'true');
    expect(within(strip).getByRole('button', { name: /^Tue Nov 3, T 3, .*, 7am suggested, .* free$/ })).toHaveTextContent('7am');
    expect(screen.getByRole('button', { name: 'All picked tasks, 0 of 3 placed' })).toBeInTheDocument();
    expect(screen.getByText('Collect the sources', { selector: '.strong, .strong .taskname' })).toBeInTheDocument();
    expect(screen.getByText('Mon Nov 2, 2pm to 4pm (2h)')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Mon Nov 2' })).toBeInTheDocument();
    expect(screen.getByRole('slider', { name: /^Time for Collect the sources/ })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Place here' }));
    await waitFor(async () => expect(await blocks(t, 't1')).toEqual([[at(WEEK, 14), at(WEEK, 16)]]));
    expect(await screen.findByRole('button', { name: 'All picked tasks, 1 of 3 placed' })).toBeInTheDocument();
  });

  it('puts focus on the next one in the dock after a choice and after Undo, whose toast goes with a tap elsewhere but waits for keys', async () => {
    await phone();
    await userEvent.click(await screen.findByRole('button', { name: 'Leave unscheduled' }));
    await waitFor(() => expect(screen.getByRole('group', { name: 'Write chapter one' })).toHaveFocus());
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(screen.getByRole('group', { name: 'Collect the sources' })).toHaveFocus());

    await userEvent.click(screen.getByRole('button', { name: 'Place later' }));
    expect(await screen.findByRole('button', { name: 'Undo' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('heading', { name: 'Mon Nov 2' }));
    expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull();

    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      screen.getByRole('button', { name: 'Place later' }).focus();
      fireEvent.keyDown(document.activeElement!, { key: 'Enter' });
      fireEvent.click(document.activeElement!);
      act(() => void vi.advanceTimersByTime(20_000));
      expect(screen.getByRole('button', { name: 'Undo' })).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it('offers the four choices in the dock, each with Undo above it, and All tasks shows what they did', async () => {
    const t = await phone();
    const dock = () => document.querySelector<HTMLElement>('.flowdock')!;
    const press = (name: string) => userEvent.click(within(dock()).getByRole('button', { name }));
    await screen.findByRole('button', { name: 'Place here' });
    expect([...dock().querySelectorAll('.btn')].map((b) => b.textContent)).toEqual(['Place here', 'Leave unscheduled', 'Remove from this week', 'Place later']);
    await press('Place later');
    expect(within(screen.getByText('Moved Collect the sources to the end of the list.').closest<HTMLElement>('.pktoast')!).getByRole('button', { name: 'Undo' })).toBeInTheDocument();
    expect(within(dock()).getByRole('button', { name: 'Write chapter one' })).toBeInTheDocument();
    await press('Leave unscheduled');
    expect(within(dock()).getByRole('button', { name: 'Paint the fence' })).toBeInTheDocument();
    await press('All picked tasks, 0 of 3 placed · 1 unscheduled');
    const sheet = await screen.findByRole('dialog', { name: 'All picked tasks' });
    expect([...sheet.querySelectorAll('.projbtn')].map((b) => b.textContent)).toEqual(['–Write chapter oneUnscheduled', '▸Paint the fence', '3Collect the sources']);
    await userEvent.click(within(sheet).getByRole('button', { name: 'Close' }));

    await press('Remove from this week');
    const ask = await screen.findByRole('dialog', { name: 'Remove Paint the fence from this week' });
    await userEvent.click(within(ask).getByRole('button', { name: 'Remove' }));
    const said = await screen.findByText('Removed Paint the fence from this week.');
    expect((await getRecord(t.db, 'week_pick', weekPickId(WEEK, 'o1')))?.deleted_at).toBeTruthy();
    // The last one left has nothing to be placed after.
    await waitFor(() => expect(within(dock()).queryByRole('button', { name: 'Place later' })).toBeNull());
    await userEvent.click(within(said.closest<HTMLElement>('.pktoast')!).getByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(within(dock()).getByRole('button', { name: 'Paint the fence' })).toBeInTheDocument());
  });

  it('says why a set time is taken in the dock, offers Skip for its day, and lists the sessions at their set times', async () => {
    const t = await phone({ seed: async (w) => (await atSetTimes(w), await w.delete('time_block', 'session:pr:2026-11-04'), dentist(w)) });
    expect(await screen.findByRole('button', { name: 'All picked tasks, 4 to place · 1 at their set times' })).toBeInTheDocument();
    expect(screen.getByText('7am is taken by Dentist, so 8am')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'All picked tasks, 4 to place · 1 at their set times' }));
    const sheet = await screen.findByRole('dialog', { name: 'All picked tasks' });
    expect(within(sheet).getByText('Wed Nov 4 · 7am is taken')).toBeInTheDocument();
    expect(within(within(sheet).getByRole('list', { name: 'At their set times · 1' })).getByText('Tue at 7am')).toBeInTheDocument();
    await userEvent.click(within(sheet).getByRole('button', { name: 'Close' }));
    await userEvent.click(screen.getByRole('button', { name: 'Skip Wednesday' }));
    expect(await screen.findByText('Skipped Morning stretch on Wednesday this week.')).toBeInTheDocument();
    expect((await getRecord(t.db, 'week_plan', `week:${WEEK}`))?.skipped_sessions).toEqual(['pr:2026-11-04']);
  });

  it('records what its own toast says in the undo history: Undo there undoes it, and says so when it changed since', async () => {
    const t = await phone({
      seed: async (w) => {
        await atSetTimes(w);
        await w.delete('time_block', 'session:pr:2026-11-04');
        await dentist(w);
        await w.create('week_plan', { week_start: WEEK, skipped_sessions: [] }, `week:${WEEK}`);
      },
    });
    const skipped = async () => (await getRecord(t.db, 'week_plan', `week:${WEEK}`))?.skipped_sessions;
    await userEvent.click(await screen.findByRole('button', { name: 'Skip Wednesday' }));
    await screen.findByText('Skipped Morning stretch on Wednesday this week.');
    expect(t.history.next().undo).toBe('Skip');
    expect((await t.history.undo()).kind).toBe('done');
    expect(await skipped()).toEqual([]);

    await userEvent.click(await screen.findByRole('button', { name: 'Skip Wednesday' }));
    const said = await screen.findByText('Skipped Morning stretch on Wednesday this week.');
    await t.write((w) => w.set('week_plan', `week:${WEEK}`, { skipped_sessions: ['pr:2026-11-04', 'pr:2026-11-05'] }));
    await userEvent.click(within(said.closest('.pktoast')!).getByRole('button', { name: 'Undo' }));
    expect(await screen.findByText("Can't undo: Morning stretch changed since.")).toBeInTheDocument();
    expect(await skipped()).toEqual(['pr:2026-11-04', 'pr:2026-11-05']);

    await t.write((w) => w.set('week_plan', `week:${WEEK}`, { skipped_sessions: [] }));
    await userEvent.click(await screen.findByRole('button', { name: 'Skip Wednesday' }));
    const again = await screen.findByText('Skipped Morning stretch on Wednesday this week.');
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(t.db, 'transaction').mockRejectedValueOnce(new Error('The disk is full'));
    await userEvent.click(within(again.closest('.pktoast')!).getByRole('button', { name: 'Undo' }));
    const failed = await screen.findByText("Couldn't undo. Try again.");
    await userEvent.click(within(failed.closest('.pktoast')!).getByRole('button', { name: 'Undo' }));
    await waitFor(async () => expect(await skipped()).toEqual([]));
  });

  it("the dock's task name opens the task's popup", async () => {
    await phone();
    await userEvent.click(await screen.findByRole('button', { name: 'Collect the sources' }));
    expect(within(await screen.findByRole('dialog', { name: 'Collect the sources' })).getByRole('button', { name: 'Delete task…' })).toBeVisible();
  });

  it('marks the current time on today', async () => {
    await phone();
    const line = await screen.findByRole('img', { name: /^Now, \d/ });
    expect(line.closest('.dragday')).not.toBeNull();
    // 8 hours after 6am, at 48px an hour.
    expect(line).toHaveStyle({ top: `${8 * 48}px` });
  });

  it('says a day looked at is packed, as on Week', async () => {
    await phone({
      seed: async (w) => {
        await picked(w);
        await w.create('time_block', { task_id: 't2', start: at(WEEK, 14), end: at(WEEK, 21, 30), tz: ZONE });
      },
    });
    const days = within(await screen.findByRole('group', { name: 'Compare days' })).getAllByRole('button');
    expect(days[0]).toHaveAccessibleName(/^Mon Nov 2, M 2, .*, 30m free, packed/);
    expect(days[0]).toHaveClass('tight');
    await userEvent.click(days[0]!);
    expect(await screen.findByText('Mon Nov 2 is packed')).toBeVisible();
    expect(screen.getByText('30m free of 8h available that day.')).toBeVisible();
  });

  it('mid-week, a day gone by shows no free time, as on Week', async () => {
    await phone({ now: '2026-11-04T18:00:00Z' });
    const days = within(await screen.findByRole('group', { name: 'Compare days' })).getAllByRole('button');
    expect(days[0]!.getAttribute('aria-label')).toMatch(/^Mon Nov 2(,|$)/);
    expect(days[0]!.getAttribute('aria-label')).not.toMatch(/free/);
    expect(days[0]!.querySelector('.wfree')).toBeEmptyDOMElement();
    expect(days[2]).toHaveAccessibleName(/^Wed Nov 4, .* free/);
  });

  it('looking at another day offers Move to that day, and a suggested time there takes the block', async () => {
    await phone();
    await userEvent.click(await screen.findByRole('button', { name: /^Tue Nov 3,/ }));
    expect(screen.getByRole('heading', { name: 'Tue Nov 3' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Move to Tue Nov 3' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Back to Mon Nov 2' }));
    expect(screen.getByRole('heading', { name: 'Mon Nov 2' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /^Tue Nov 3,/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Suggested Tue Nov 3, 7am: use this time' }));
    expect(screen.getByText('Tue Nov 3, 7am to 9am (2h)')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Place here' })).toBeInTheDocument();
  });

  it('the Length slider changes the block, and says what stays to place', async () => {
    await phone();
    const length = await screen.findByRole('slider', { name: 'Length' });
    expect(length).toHaveAttribute('step', '5');
    fireEvent.change(length, { target: { value: '65' } });
    expect(screen.getByText('Mon Nov 2, 2pm to 3:05pm (1h 5m)')).toBeInTheDocument();
    expect(screen.getByText('55m more of this task stays to place')).toBeInTheDocument();
  });

  it('All tasks lists every practice first, then every picked task, with Place the rest and Skip a practice', async () => {
    await phone({ seed: async (w) => (await picked(w), stretch(w)) });
    await userEvent.click(await screen.findByRole('button', { name: 'All picked tasks, 0 of 4 placed' }));
    const sheet = screen.getByRole('dialog', { name: 'All picked tasks' });
    const practices = within(sheet).getByRole('list', { name: 'Practices' });
    const tasks = within(sheet).getByRole('list', { name: 'Tasks' });
    expect(practices.compareDocumentPosition(tasks) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // Practices are up first.
    expect(within(practices).getByRole('button', { name: /^Morning stretch/ })).toHaveAttribute('aria-current', 'step');
    expect(within(practices).getByRole('listitem')).toHaveClass('is-practice');
    expect(within(tasks).getAllByRole('button', { name: /^(?!Remove)/ }).map((b) => b.textContent)).toEqual(['1Collect the sources', '2Write chapter one', '3Paint the fence']);
    expect(within(sheet).getByText('Paint the fence').closest('.mhead')).not.toBeNull();
    expect(within(sheet).getByRole('heading', { name: 'Skip a practice this week' })).toBeInTheDocument();
    expect(await within(sheet).findByText('0 sessions, 0m')).toBeInTheDocument();
    await userEvent.click(within(sheet).getByRole('button', { name: /^Write chapter one/ }));
    expect(screen.queryByRole('dialog', { name: 'All picked tasks' })).toBeNull();
    await closePopup();
    expect(screen.getByText('Write chapter one', { selector: '.strong, .strong .taskname' })).toBeInTheDocument();
  });

  it('tapping a placed block selects it, with Done editing and Remove from calendar', async () => {
    await phone({
      seed: async (w) => {
        await picked(w);
        await w.create('time_block', { task_id: 't1', start: at(WEEK, 18), end: at(WEEK, 20), tz: ZONE }, 'b1');
      },
    });
    const block = await screen.findByRole('slider', { name: /^Collect the sources\./ });
    fireEvent.keyDown(block, { key: 'Enter' });
    expect(screen.getByText('Mon Nov 2, 6pm to 8pm (2h)')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Done editing' })).toBeInTheDocument();
    // The app's toast sits under the flow, so Undo shows above the dock.
    await userEvent.click(screen.getByRole('button', { name: 'Remove from calendar' }));
    const said = await screen.findByText('Removed Collect the sources');
    await userEvent.click(within(said.closest('.pktoast')!).getByRole('button', { name: 'Undo' }));
    expect(await screen.findByRole('slider', { name: /^Collect the sources\./ })).toBeInTheDocument();
  });

  it('a press on a practice session selects it, and dragging it asks at the end', async () => {
    await phone({
      seed: async (w) => {
        await picked(w);
        await stretch(w);
        await w.create('time_block', { practice_id: 'pr', start: at('2026-11-03', 7), end: at('2026-11-03', 7, 30), tz: ZONE }, 's1');
      },
    });
    await userEvent.click(await screen.findByRole('button', { name: /^Tue Nov 3,/ }));
    const session = () => screen.getByRole('slider', { name: /^Morning stretch\./ });
    await waitFor(() => expect(session()).toBeInTheDocument());
    fireEvent.pointerDown(session(), { clientY: 300, button: 0 });
    fireEvent.pointerUp(window, { clientY: 300 });
    expect(await screen.findByText('Practice, 30m on Tue and Wed, around 7am')).toBeInTheDocument();
    expect(screen.queryByRole('dialog', { name: 'Use 8am in future weeks too?' })).toBeNull();
    // A practice's session is taken off its day, to wait in Unscheduled.
    expect(screen.getByRole('button', { name: 'Remove from calendar' })).toBeInTheDocument();
    // A practice isn't a task to finish.
    expect(screen.queryByRole('button', { name: 'Mark done' })).toBeNull();

    // The drawn day is 17 hours over 816px, so 48px is an hour.
    holdDown(session(), { clientY: 300 });
    fireEvent.pointerMove(window, { clientY: 348 });
    fireEvent.pointerUp(window, { clientY: 348 });
    const ask = await screen.findByRole('dialog', { name: 'Use 8am in future weeks too?' });
    expect(within(ask).getByRole('group', { name: 'Use 8am in future weeks too?' })).toHaveAccessibleDescription('Morning stretch moved to Tue 8am.');
    await userEvent.click(within(ask).getByRole('button', { name: 'No, just this week' }));
    expect(screen.queryByRole('dialog', { name: 'Use 8am in future weeks too?' })).toBeNull();
  });

  it('dragging a session of a practice at any time asks nothing', async () => {
    const t = await phone({
      seed: async (w) => {
        await picked(w);
        await stretch(w);
        await w.set('practice', 'pr', { preferred_times: [] });
        await w.create('time_block', { practice_id: 'pr', start: at('2026-11-03', 7), end: at('2026-11-03', 7, 30), tz: ZONE }, 's1');
      },
    });
    await userEvent.click(await screen.findByRole('button', { name: /^Tue Nov 3,/ }));
    const session = await screen.findByRole('slider', { name: /^Morning stretch\./ });
    holdDown(session, { clientY: 300 });
    fireEvent.pointerMove(window, { clientY: 348 });
    fireEvent.pointerUp(window, { clientY: 348 });
    await waitFor(async () => expect((await getRecord(t.db, 'time_block', 's1'))?.start).toBe(at('2026-11-03', 8)));
    await waitFor(() => expect(screen.getByRole('slider', { name: /^Morning stretch\./ })).toHaveAttribute('aria-valuetext', expect.stringContaining('8am')));
    expect(screen.queryByRole('dialog', { name: 'Use 8am in future weeks too?' })).toBeNull();
  });

  it('a practice session keeps its time of day on every other day, though that day suggests the evening for a task', async () => {
    await phone({
      seed: async (w) => {
        await picked(w);
        await stretch(w);
        await w.create('time_block', { practice_id: 'pr', start: at('2026-11-03', 7), end: at('2026-11-03', 7, 30), tz: ZONE }, 's1');
        await w.create('time_block', { task_id: 'o1', start: at('2026-11-06', 7), end: at('2026-11-06', 8), tz: ZONE }, 'b1');
      },
    });
    await userEvent.click(await screen.findByRole('button', { name: /^Tue Nov 3,/ }));
    fireEvent.keyDown(await screen.findByRole('slider', { name: /^Morning stretch\./ }), { key: 'Enter' });
    expect(await screen.findByText('Tue Nov 3, 7am to 7:30am (30m)')).toBeInTheDocument();
    const days = within(screen.getByRole('group', { name: 'Compare days' }));
    expect(days.getByRole('button', { name: /^Thu Nov 5,/ })).toHaveAccessibleName(/, 7am suggested,/);
    // Friday's 7am is taken, so it's the nearest free time.
    expect(days.getByRole('button', { name: /^Fri Nov 6,/ })).toHaveAccessibleName(/, 8am suggested,/);
    await userEvent.click(days.getByRole('button', { name: /^Thu Nov 5,/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Move to Thu Nov 5' }));
    expect(await screen.findByText("Moved Tuesday's Morning stretch to Thu 7am, this week only.")).toBeInTheDocument();
  });

  // Paint the fence sits on Tuesday from 8am, so the task's best time there is 9:30am.
  const fenceTue = async (w: Writer) => {
    await picked(w);
    await w.create('time_block', { task_id: 'o1', start: at('2026-11-03', 8), end: at('2026-11-03', 9, 30), tz: ZONE }, 'b1');
  };

  it('Place here over a placed block asks in a sheet, Replace takes it off to place again, and Undo puts it all back', async () => {
    const t = await phone({ seed: fenceTue });
    await userEvent.click(await screen.findByRole('button', { name: /^Tue Nov 3,/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Move to Tue Nov 3' }));
    const handle = screen.getByRole('slider', { name: /^Time for Collect the sources, being placed\./ });
    expect(handle).toHaveAttribute('aria-valuetext', 'Tue Nov 3, 9:30am to 11:30am');
    const under = () => screen.getByRole('slider', { name: /^Paint the fence\./ });
    const was = under().getAttribute('style');
    fireEvent.keyDown(handle, { key: 'ArrowUp' });
    fireEvent.keyDown(handle, { key: 'ArrowUp' });
    expect(screen.getByText('Tue Nov 3, 9am to 11am (2h)')).toBeInTheDocument();
    expect(screen.getByText('Overlaps Paint the fence, 8am to 9:30am.')).toBeInTheDocument();
    // The draft sits beside the block, which keeps its place and size.
    expect(handle).toHaveClass('draft', 'beside');
    expect(under().getAttribute('style')).toBe(was);
    expect(under()).toHaveAttribute('aria-valuetext', 'Tue Nov 3, 8am to 9:30am');

    await userEvent.click(screen.getByRole('button', { name: 'Place here' }));
    await userEvent.click(within(await screen.findByRole('dialog', { name: 'Schedule both at the same time?' })).getByRole('button', { name: 'Replace' }));
    await waitFor(async () => expect(await blocks(t, 't1')).toEqual([[at('2026-11-03', 9), at('2026-11-03', 11)]]));
    expect((await getRecord(t.db, 'time_block', 'b1'))?.cancelled).toBe(true);
    expect(screen.queryByRole('slider', { name: /^Paint the fence\./ })).toBeNull();
    const said = await screen.findByText('Removed Paint the fence from the calendar to place again');
    await userEvent.click(within(said.closest('.pktoast')!).getByRole('button', { name: 'Undo' }));
    await waitFor(async () => expect((await getRecord(t.db, 'time_block', 'b1'))?.cancelled).toBeFalsy());
    expect(await blocks(t, 't1')).toEqual([]);
  });

  it('dragging a placed block only moves it; a tap selects it', async () => {
    const t = await phone({ seed: fenceTue });
    await userEvent.click(await screen.findByRole('button', { name: /^Tue Nov 3,/ }));
    const placed = () => screen.getByRole('slider', { name: /^Paint the fence\./ });
    // The drawn day is 17 hours over 816px, so 48px is an hour.
    holdDown(placed(), { clientY: 300 });
    fireEvent.pointerMove(window, { clientY: 348 });
    fireEvent.pointerUp(window, { clientY: 348 });
    await waitFor(async () => expect(await blocks(t, 'o1')).toEqual([[at('2026-11-03', 9), at('2026-11-03', 10, 30)]]));
    expect(screen.getByText('Collect the sources', { selector: '.strong, .strong .taskname' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Remove from calendar' })).toBeNull();
    expect(placed()).toHaveClass('calm');

    fireEvent.pointerDown(placed(), { clientY: 300, button: 0 });
    fireEvent.pointerUp(window, { clientY: 300 });
    expect(await screen.findByRole('button', { name: 'Remove from calendar' })).toBeInTheDocument();
    expect(screen.getByText('Paint the fence', { selector: '.strong, .strong .taskname' })).toBeInTheDocument();
    expect(placed()).not.toHaveClass('calm');
  });

  it('switching to another task or block never places the one waiting', async () => {
    const t = await phone({ seed: fenceTue });
    await userEvent.click(await screen.findByRole('button', { name: /^Tue Nov 3,/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Move to Tue Nov 3' }));
    const handle = screen.getByRole('slider', { name: /^Time for Collect the sources/ });
    holdDown(handle, { clientY: 300 });
    fireEvent.pointerMove(window, { clientY: 348 });
    fireEvent.pointerUp(window, { clientY: 348 });
    expect(screen.getByText('Tue Nov 3, 10:30am to 12:30pm (2h)')).toBeInTheDocument();

    const placed = screen.getByRole('slider', { name: /^Paint the fence\./ });
    fireEvent.pointerDown(placed, { clientY: 300, button: 0 });
    fireEvent.pointerUp(window, { clientY: 300 });
    await closePopup();
    expect(await screen.findByRole('button', { name: 'Remove from calendar' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'All picked tasks, 1 of 3 placed' }));
    await userEvent.click(within(screen.getByRole('dialog', { name: 'All picked tasks' })).getByRole('button', { name: /^Write chapter one/ }));
    await closePopup();
    expect(screen.getByText('Write chapter one', { selector: '.strong, .strong .taskname' })).toBeInTheDocument();
    expect(await blocks(t, 't1')).toEqual([]);
    expect(await blocks(t, 't2')).toEqual([]);
    expect(screen.getByRole('button', { name: 'All picked tasks, 1 of 3 placed' })).toBeInTheDocument();
  });

  it('a tap on a placed block or a task in All tasks opens its popup, and a block moved by hand stays where it was put', async () => {
    const t = await phone({ seed: fenceTue });
    await userEvent.click(await screen.findByRole('button', { name: /^Tue Nov 3,/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Move to Tue Nov 3' }));
    fireEvent.keyDown(screen.getByRole('slider', { name: /^Time for Collect the sources/ }), { key: 'ArrowDown' });
    const moved = () => expect(screen.getByRole('slider', { name: /^Time for Collect the sources/ })).toHaveAttribute('aria-valuetext', 'Tue Nov 3, 9:45am to 11:45am');
    moved();

    const placed = screen.getByRole('slider', { name: /^Paint the fence\./ });
    fireEvent.pointerDown(placed, { clientY: 300, button: 0 });
    fireEvent.pointerUp(window, { clientY: 300 });
    expect(await screen.findByRole('dialog', { name: 'Paint the fence' })).toBeInTheDocument();
    await closePopup();
    expect(screen.getByRole('button', { name: 'Remove from calendar' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Done editing' }));
    moved();

    // A task's row closes All tasks and opens its popup, and focus comes back to its name in the dock.
    await userEvent.click(screen.getByRole('button', { name: 'All picked tasks, 1 of 3 placed' }));
    const row = within(screen.getByRole('dialog', { name: 'All picked tasks' })).getByRole('button', { name: /^Collect the sources/ });
    expect(row).toHaveAttribute('aria-haspopup', 'dialog');
    await userEvent.click(row);
    expect(screen.queryByRole('dialog', { name: 'All picked tasks' })).toBeNull();
    expect(within(await screen.findByRole('dialog', { name: 'Collect the sources' })).getByRole('button', { name: 'Mark done' })).toBeVisible();
    await closePopup();
    expect(screen.getByRole('button', { name: 'Collect the sources' })).toHaveFocus();
    moved();
    expect(await blocks(t, 't1')).toEqual([]);
    expect(await blocks(t, 'o1')).toEqual([[at('2026-11-03', 8), at('2026-11-03', 9, 30)]]);
  });

  it("a task's Remove from this week asks in a sheet over All tasks; Remove closes both and offers Undo above the dock", async () => {
    const t = await phone();
    await userEvent.click(await screen.findByRole('button', { name: 'All picked tasks, 0 of 3 placed' }));
    const list = screen.getByRole('dialog', { name: 'All picked tasks' });
    const action = within(list).getByRole('button', { name: 'Remove Write chapter one from this week' });
    await userEvent.click(action);
    const ask = screen.getByRole('dialog', { name: 'Remove Write chapter one from this week' });
    expect(ask).toHaveTextContent('Remove Write chapter one from this week?It stays in its project.');
    expect(within(ask).getByRole('button', { name: 'Cancel' })).toHaveFocus();
    await userEvent.click(within(ask).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog', { name: 'Remove Write chapter one from this week' })).toBeNull();
    expect(screen.getByRole('dialog', { name: 'All picked tasks' })).toBeInTheDocument();
    expect(action).toHaveFocus();

    await userEvent.click(action);
    await userEvent.click(within(screen.getByRole('dialog', { name: 'Remove Write chapter one from this week' })).getByRole('button', { name: 'Remove' }));
    await waitFor(async () => expect((await getRecord(t.db, 'week_pick', weekPickId(WEEK, 't2')))?.deleted_at).toBeTruthy());
    expect(screen.queryByRole('dialog')).toBeNull();
    const said = await screen.findByText('Removed Write chapter one from this week.');
    expect(screen.getByRole('button', { name: 'All picked tasks, 0 of 2 placed' })).toBeInTheDocument();
    await userEvent.click(within(said.closest('.pktoast')!).getByRole('button', { name: 'Undo' }));
    expect(await screen.findByRole('button', { name: 'All picked tasks, 0 of 3 placed' })).toBeInTheDocument();
  });

  it("keeps what it says above the dock until a tap in the iPhone tests that ask, as the app's toast does", async () => {
    holdTimers();
    window.multiscaleToastsStay = true;
    try {
      await phone();
      await userEvent.click(await screen.findByRole('button', { name: 'All picked tasks, 0 of 3 placed' }));
      await userEvent.click(within(screen.getByRole('dialog', { name: 'All picked tasks' })).getByRole('button', { name: 'Remove Write chapter one from this week' }));
      await userEvent.click(within(screen.getByRole('dialog', { name: 'Remove Write chapter one from this week' })).getByRole('button', { name: 'Remove' }));
      const said = await screen.findByText('Removed Write chapter one from this week.');
      await pass(60_000);
      expect(said).toBeInTheDocument();
      // A tap elsewhere puts it away and goes on to what it tapped.
      await userEvent.click(screen.getByRole('button', { name: 'All picked tasks, 0 of 2 placed' }));
      expect(screen.queryByText('Removed Write chapter one from this week.')).toBeNull();
      expect(screen.getByRole('dialog', { name: 'All picked tasks' })).toBeInTheDocument();
    } finally {
      delete window.multiscaleToastsStay;
      vi.useRealTimers();
    }
  });
});

describe.each(['desktop', 'phone'] as const)('hold to create in Schedule, on %s', (layout) => {
  beforeEach(holdTimers);
  afterEach(() => void vi.useRealTimers());
  const draft = () => document.querySelector<HTMLElement>('.holddraft');
  const pointerType = layout === 'phone' ? 'touch' : 'mouse';
  // jsdom has no layout. Desktop: Thursday's column on the editing grid, from 6am at 40px an hour. Phone: the day shown,
  // today, from 6am at 48px an hour.
  const target = () => (layout === 'phone' ? document.querySelector<HTMLElement>('.day.dragday')! : document.querySelector<HTMLElement>('.colbody[data-drop-date="2026-11-05"]')!);
  const y = (minutes: number) => ((minutes - 360) * (layout === 'phone' ? 48 : 40)) / 60 + 1;
  const hold = async (minutes: number) => {
    fireEvent.pointerDown(target(), { clientX: 20, clientY: y(minutes), button: 0, pointerType, pointerId: 1 });
    await pass(450);
  };
  const letGo = (minutes: number) => fireEvent.pointerUp(window, { clientX: 20, clientY: y(minutes), pointerType, pointerId: 1 });
  // One task, its hour already on Tuesday morning: nothing waits to be placed.
  const allPlaced = async (w: Writer) => {
    await w.create('project', { title: 'Write the report', state: 'active', start: '2026-10-01', end: '2026-12-15' }, 'report');
    await w.create('task', { kind: 'project', project_id: 'report', title: 'Collect the sources', estimate_min: 60 }, 't1');
    await setWeekPick(w, WEEK, 't1', 60);
    await w.create('time_block', { task_id: 't1', start: at('2026-11-03', 9), end: at('2026-11-03', 10), tz: ZONE }, 'b1');
  };

  /** Today's column or day, where the step's first task waits from 2pm to 4pm, so a new task there adds to its day. */
  const today = () => (layout === 'phone' ? target() : document.querySelector<HTMLElement>(`.colbody[data-drop-date="${WEEK}"]`)!);
  const waiting = () => document.querySelector<HTMLElement>('.evdraft, .dragblock.draft');
  // Nothing says when it's due, so its suggested time goes to the emptiest day, which is today until something is there.
  const undated = async (w: Writer) => {
    await w.create('project', { title: 'Write the report', state: 'active', start: '2026-10-01', end: '2026-12-15' }, 'report');
    await w.create('task', { kind: 'project', project_id: 'report', title: 'Collect the sources', estimate_min: 120 }, 't1');
    await setWeekPick(w, WEEK, 't1', 120);
  };

  it('while the step’s task waits, a hold on empty time drafts an hour there, and saving it leaves the task waiting where it was', async () => {
    const waitingAt = () => screen.getByText('Mon Nov 2, 5pm to 7pm (2h)');
    const t = await open({ layout, seed: undated });
    await waitFor(() => expect(waiting()).toHaveTextContent(/^Collect the sources/));
    fireEvent.pointerDown(today(), { clientX: 20, clientY: y(20 * 60), button: 0, pointerType, pointerId: 1 });
    await pass(450);
    expect(draft()).toHaveAttribute('title', '8pm to 9pm');
    expect(t.platform.haptics).toEqual(['light']);
    letGo(20 * 60);
    const capture = await screen.findByRole('dialog', { name: 'Capture' });
    expect(waitingAt()).toBeInTheDocument();
    await userEvent.type(within(capture).getByRole('combobox', { name: 'Capture to Inbox' }), 'Book dentist');
    await userEvent.click(within(capture).getByRole('button', { name: 'Save to Inbox' }));
    await waitFor(() => expect(draft()).toBeNull());
    const item = (await listRecords(t.db, 'task')).find((x) => x.kind === 'inbox')!;
    expect(await blocks(t, item.id as string)).toEqual([[at(WEEK, 20), at(WEEK, 21)]]);
    // Drawn in the step, and today, with more on it now, is still where the task waits, still to be placed.
    await waitFor(() => expect([...document.querySelectorAll('.colbody .ev, .dragday .cev')].some((e) => e.textContent?.includes('Book dentist'))).toBe(true));
    expect(waiting()).toHaveTextContent(/^Collect the sources/);
    expect(waitingAt()).toBeInTheDocument();
    expect(await blocks(t, 't1')).toEqual([]);
    await userEvent.click(screen.getByRole('button', { name: 'Place here' }));
    await waitFor(async () => expect(await blocks(t, 't1')).toEqual([[at(WEEK, 17), at(WEEK, 19)]]));
  });

  it('a new task over the suggested time of the task waiting takes it, and the one waiting is suggested another, the day in view staying', async () => {
    const t = await open({ layout, seed: undated });
    await waitFor(() => expect(waiting()).toHaveTextContent(/^Collect the sources/));
    expect(screen.getByText('Mon Nov 2, 5pm to 7pm (2h)')).toBeInTheDocument();
    // Four to five, moved an hour on with Capture open, onto the start of the time suggested.
    fireEvent.pointerDown(today(), { clientX: 20, clientY: y(16 * 60), button: 0, pointerType, pointerId: 1 });
    await pass(450);
    fireEvent.pointerMove(window, { clientX: 20, clientY: y(17 * 60), pointerType, pointerId: 1 });
    letGo(17 * 60);
    const capture = await screen.findByRole('dialog', { name: 'Capture' });
    expect(within(capture).getByText('Today, 5pm to 6pm')).toBeVisible();
    await userEvent.type(within(capture).getByRole('combobox', { name: 'Capture to Inbox' }), 'Book dentist');
    await userEvent.click(within(capture).getByRole('button', { name: 'Save to Inbox' }));
    await waitFor(() => expect(screen.queryByText('Mon Nov 2, 5pm to 7pm (2h)')).toBeNull());
    expect(screen.queryByText(/^Overlaps /)).toBeNull();
    const item = (await listRecords(t.db, 'task')).find((x) => x.kind === 'inbox')!;
    expect(await blocks(t, item.id as string)).toEqual([[at(WEEK, 17), at(WEEK, 18)]]);
    if (layout === 'phone') expect(target().dataset.dropDate).toBe(WEEK);
  });

  it('while the step’s task waits, Cancel in Capture saves nothing and the task still waits where it was', async () => {
    const t = await open({ layout });
    await waitFor(() => expect(waiting()).toHaveTextContent(/^Collect the sources/));
    await hold(18 * 60);
    letGo(18 * 60);
    await screen.findByRole('dialog', { name: 'Capture' });
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Capture' })).toBeNull());
    expect(draft()).toBeNull();
    expect(screen.getByText('Mon Nov 2, 2pm to 4pm (2h)')).toBeInTheDocument();
    expect((await listRecords(t.db, 'task')).filter((x) => x.kind === 'inbox')).toEqual([]);
  });

  /** The task being placed, by its part of the page, which takes focus once a new task has been drafted. */
  const current = (name: string) => (layout === 'phone' ? screen.getByRole('group', { name }) : within(now()).getByRole('heading', { name }));
  const press = (name: string) => userEvent.click(screen.getByRole('button', { name }));
  const tab = (left: string) => screen.getByRole('button', { name: `${layout === 'phone' ? '' : '3. '}Schedule, ${left}` });
  const make = async (title: string) => {
    await hold(20 * 60);
    letGo(20 * 60);
    const capture = await screen.findByRole('dialog', { name: 'Capture' });
    await userEvent.type(within(capture).getByRole('combobox', { name: 'Capture to Inbox' }), title);
    await userEvent.click(within(capture).getByRole('button', { name: 'Save to Inbox' }));
    await waitFor(() => expect(draft()).toBeNull());
  };
  const made = async (t: Awaited<ReturnType<typeof open>>) => (await listRecords(t.db, 'task')).filter((x) => x.kind === 'inbox' && !x.deleted_at).map((x) => x.title);
  /** The Tasks list as it reads, from All tasks on phone, which closes again. */
  const order = async () => {
    if (layout === 'phone') await userEvent.click(screen.getByRole('button', { name: /^All picked tasks/ }));
    const rows = [...screen.getByRole('list', { name: 'Tasks' }).querySelectorAll('button[aria-haspopup]:not(.schedx)')].map((b) => b.textContent);
    if (layout === 'phone') await userEvent.click(within(screen.getByRole('dialog', { name: 'All picked tasks' })).getByRole('button', { name: 'Close' }));
    return rows;
  };

  it.each([
    [1, 'Write chapter one', ['▸Write chapter one', '2Paint the fence', '3Collect the sources']],
    [3, 'Collect the sources', ['▸Collect the sources', '2Write chapter one', '3Paint the fence']],
  ] as const)('after Place later %i times, a new task saved or cancelled leaves %s waiting where it was and the order as it was, and Undo steps back through both', async (times, title, rows) => {
    const t = await open({ layout });
    await waitFor(() => expect(waiting()).toHaveTextContent(/^Collect the sources/));
    for (let i = 0; i < times; i++) await press('Place later');
    expect(waiting()).toHaveTextContent(new RegExp(`^${title}`));
    const when = screen.getByText(/^Mon Nov 2, .* \(2h\)$/).textContent!;

    await hold(20 * 60);
    letGo(20 * 60);
    await screen.findByRole('dialog', { name: 'Capture' });
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Capture' })).toBeNull());
    await waitFor(() => expect(current(title)).toHaveFocus());
    expect(await made(t)).toEqual([]);

    await make('Book dentist');
    expect(await made(t)).toEqual(['Book dentist']);
    await waitFor(() => expect(current(title)).toHaveFocus());
    expect(waiting()).toHaveTextContent(new RegExp(`^${title}`));
    expect(screen.getByText(when)).toBeInTheDocument();
    expect(await order()).toEqual(rows);
    expect(tab('3 to place')).toBeInTheDocument();

    await act(() => t.history.undo());
    expect(await made(t)).toEqual([]);
    expect(await order()).toEqual(rows);
    for (let i = 0; i < times; i++) await act(() => t.history.undo());
    await waitFor(() => expect(waiting()).toHaveTextContent(/^Collect the sources/));
    expect(await order()).toEqual(['▸Collect the sources', '2Write chapter one', '3Paint the fence']);
  });

  it('a new task leaves what is unscheduled, and what is left to place, as they were, and Undo steps back through both', async () => {
    const t = await open({ layout });
    await waitFor(() => expect(waiting()).toHaveTextContent(/^Collect the sources/));
    await press('Leave unscheduled');
    const rows = ['–Collect the sourcesUnscheduled', '▸Write chapter one', '3Paint the fence'];
    await make('Book dentist');
    expect(await made(t)).toEqual(['Book dentist']);
    expect(await order()).toEqual(rows);
    expect(screen.getAllByText('0 of 3 placed · 1 unscheduled')).not.toHaveLength(0);
    expect(tab('2 to place')).toBeInTheDocument();

    await act(() => t.history.undo());
    expect(await made(t)).toEqual([]);
    expect(tab('2 to place')).toBeInTheDocument();
    await act(() => t.history.undo());
    await waitFor(() => expect(waiting()).toHaveTextContent(/^Collect the sources/));
    expect(tab('3 to place')).toBeInTheDocument();
    expect(await order()).toEqual(['▸Collect the sources', '2Write chapter one', '3Paint the fence']);
  });

  it.runIf(layout === 'desktop')('while the step’s task waits, a mouse dragged on empty time draws the draft, and a click that wobbles draws nothing', async () => {
    const t = await open({ layout });
    await waitFor(() => expect(waiting()).toHaveTextContent(/^Collect the sources/));
    const press = (from: number, to: { x: number; y: number }) => {
      fireEvent.pointerDown(target(), { clientX: 20, clientY: y(from), button: 0, pointerType, pointerId: 1 });
      fireEvent.pointerMove(window, { clientX: 20 + to.x, clientY: y(from) + to.y, pointerType, pointerId: 1 });
    };
    press(16 * 60, { x: 3, y: 4 });
    fireEvent.pointerUp(window, { clientX: 23, clientY: y(16 * 60) + 4, pointerType, pointerId: 1 });
    await pass(450);
    expect(draft()).toBeNull();
    expect(screen.queryByRole('dialog', { name: 'Capture' })).toBeNull();

    press(16 * 60, { x: 0, y: 50 });
    await waitFor(() => expect(draft()).toHaveAttribute('title', '4pm to 5:30pm'));
    letGo(17 * 60 + 30);
    expect(within(await screen.findByRole('dialog', { name: 'Capture' })).getByText('Thu Nov 5, 4pm to 5:30pm')).toBeVisible();
    expect(t.platform.haptics).toEqual([]);
  });

  it('while the step’s task waits, a hold on time gone by drafts nothing and says why', async () => {
    await open({ layout });
    await waitFor(() => expect(waiting()).toHaveTextContent(/^Collect the sources/));
    fireEvent.pointerDown(today(), { clientX: 20, clientY: y(9 * 60), button: 0, pointerType, pointerId: 1 });
    await pass(450);
    letGo(9 * 60);
    expect(await screen.findByText('That time has gone by. Hold on a later time.')).toBeVisible();
    expect(draft()).toBeNull();
    expect(screen.queryByRole('dialog', { name: 'Capture' })).toBeNull();
  });

  it('with a placed block chosen, a hold on empty time still drafts an hour there', async () => {
    await open({ layout, seed: allPlaced });
    await waitFor(() => expect(target()).not.toBeNull());
    if (layout === 'phone') await userEvent.click(screen.getByRole('button', { name: /^All picked tasks/ }));
    await userEvent.click(within(layout === 'phone' ? screen.getByRole('dialog', { name: 'All picked tasks' }) : document.body).getByRole('button', { name: /^Collect the sources/ }));
    await closePopup();
    expect(screen.getByRole('button', { name: 'Done editing' })).toBeInTheDocument();
    await hold(18 * 60);
    letGo(18 * 60);
    expect(await screen.findByRole('dialog', { name: 'Capture' })).toBeInTheDocument();
    expect(draft()).toHaveAttribute('title', '6pm to 7pm');
  });

  it.runIf(layout === 'desktop')('Capture says what a new task overlaps, the placed block chosen too', async () => {
    await open({ layout, seed: allPlaced });
    await userEvent.click(await screen.findByRole('button', { name: /^Collect the sources/ }));
    await closePopup();
    const tuesday = document.querySelector<HTMLElement>('.colbody[data-drop-date="2026-11-03"]')!;
    fireEvent.pointerDown(tuesday, { clientX: 20, clientY: y(8 * 60), button: 0, pointerType, pointerId: 1 });
    fireEvent.pointerMove(window, { clientX: 20, clientY: y(9 * 60 + 25), pointerType, pointerId: 1 });
    letGo(9 * 60 + 25);
    const capture = await screen.findByRole('dialog', { name: 'Capture' });
    expect(within(capture).getByText(/^Overlaps Collect the sources/)).toBeVisible();
    expect(draft()).toHaveClass('beside');
  });

  it('with nothing left to place, a hold on empty time drafts an hour there, and Capture saves it as an Inbox item with its block', async () => {
    const t = await open({ layout, seed: allPlaced });
    await waitFor(() => expect(target()).not.toBeNull());
    const minutes = layout === 'phone' ? 18 * 60 : 16 * 60;
    await hold(minutes);
    expect(draft()).toHaveAttribute('title', layout === 'phone' ? '6pm to 7pm' : '4pm to 5pm');
    expect(t.platform.haptics).toEqual(['light']);
    letGo(minutes);
    const capture = await screen.findByRole('dialog', { name: 'Capture' });
    expect(within(capture).getByText(layout === 'phone' ? 'Today, 6pm to 7pm' : 'Thu Nov 5, 4pm to 5pm')).toBeVisible();
    await userEvent.type(within(capture).getByRole('combobox', { name: 'Capture to Inbox' }), 'Book dentist');
    await userEvent.click(within(capture).getByRole('button', { name: 'Save to Inbox' }));
    await waitFor(() => expect(draft()).toBeNull());
    const item = (await listRecords(t.db, 'task')).find((x) => x.kind === 'inbox');
    expect(item).toMatchObject({ title: 'Book dentist', estimate_min: 60 });
    expect(await blocks(t, item!.id as string)).toEqual([layout === 'phone' ? [at(WEEK, 18), at(WEEK, 19)] : [at('2026-11-05', 16), at('2026-11-05', 17)]]);
  });

  it('Capture’s search finds a task whose time is all placed, and picking it moves its block to the drafted time, with Undo', async () => {
    const t = await open({ layout, seed: allPlaced });
    await waitFor(() => expect(target()).not.toBeNull());
    const minutes = layout === 'phone' ? 18 * 60 : 16 * 60;
    await hold(minutes);
    letGo(minutes);
    const capture = await screen.findByRole('dialog', { name: 'Capture' });
    await userEvent.type(within(capture).getByRole('combobox', { name: 'Capture to Inbox' }), 'collect');
    await userEvent.click(await within(capture).findByRole('option', { name: 'Collect the sources, Write the report, This stretch, Project · 1h, all placed, Moves from Tuesday 9am' }));
    expect(await screen.findByText(/^Moved Collect the sources to /)).toBeVisible();
    await waitFor(() => expect(draft()).toBeNull());
    const moved = layout === 'phone' ? [at(WEEK, 18), at(WEEK, 19)] : [at('2026-11-05', 16), at('2026-11-05', 17)];
    await waitFor(async () => expect(await blocks(t, 't1')).toEqual([moved]));
    expect((await listRecords(t.db, 'task')).filter((x) => x.kind === 'inbox')).toEqual([]);
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(async () => expect(await blocks(t, 't1')).toEqual([[at('2026-11-03', 9), at('2026-11-03', 10)]]));
  });

  it.runIf(layout === 'desktop')('with nothing left to place, a mouse dragged on empty time draws the draft at once, and Capture saves that time', async () => {
    const t = await open({ layout, seed: allPlaced });
    await waitFor(() => expect(target()).not.toBeNull());
    fireEvent.pointerDown(target(), { clientX: 20, clientY: y(16 * 60 + 40), button: 0, pointerType, pointerId: 1 });
    fireEvent.pointerMove(window, { clientX: 20, clientY: y(15 * 60 + 10), pointerType, pointerId: 1 });
    await waitFor(() => expect(draft()).toHaveAttribute('title', '3pm to 4:45pm'));
    letGo(15 * 60 + 10);
    const capture = await screen.findByRole('dialog', { name: 'Capture' });
    expect(within(capture).getByText('Thu Nov 5, 3pm to 4:45pm')).toBeVisible();
    await userEvent.type(within(capture).getByRole('combobox', { name: 'Capture to Inbox' }), 'Book dentist');
    await userEvent.click(within(capture).getByRole('button', { name: 'Save to Inbox' }));
    await waitFor(() => expect(draft()).toBeNull());
    const item = (await listRecords(t.db, 'task')).find((x) => x.kind === 'inbox');
    expect(item).toMatchObject({ title: 'Book dentist', estimate_min: 105 });
    expect(await blocks(t, item!.id as string)).toEqual([[at('2026-11-05', 15), at('2026-11-05', 16, 45)]]);
    expect(t.platform.haptics).toEqual([]);
  });
});

describe.each(['desktop', 'phone'] as const)("Mark done on a placed task's card in Schedule, on %s", (layout) => {
  it('finishes the task, takes its block off the calendar and moves on, saying so with Undo', async () => {
    const t = await open({
      layout,
      seed: async (w) => {
        await picked(w);
        await w.create('time_block', { task_id: 'o1', start: at('2026-11-06', 11, 15), end: at('2026-11-06', 12, 45), tz: ZONE }, 'b1');
      },
    });
    if (layout === 'phone') {
      await userEvent.click(await screen.findByRole('button', { name: 'All picked tasks, 1 of 3 placed' }));
      await userEvent.click(within(screen.getByRole('dialog', { name: 'All picked tasks' })).getByRole('button', { name: /^Paint the fence/ }));
    } else {
      expect(await screen.findByText('1 of 3 placed')).toBeInTheDocument();
      await userEvent.click(rowButton(/^Paint the fence/));
    }
    await closePopup();
    await userEvent.click(screen.getByRole('button', { name: 'Mark done' }));
    await waitFor(async () => expect((await getRecord(t.db, 'task', 'o1'))?.done_at).toBeTruthy());
    expect(await blocks(t, 'o1')).toEqual([]);
    const said = await screen.findByText('Marked Paint the fence done. Its 11:15am block came off the calendar, so that time is free.');
    // The app's toast sits under the phone's flow, so phone says it above the dock, as the step's other messages do.
    if (layout === 'phone') expect(said.closest('.pktoast')).not.toBeNull();
    expect(await screen.findByText(layout === 'phone' ? 'Collect the sources' : '0 of 2 placed', layout === 'phone' ? { selector: '.strong, .strong .taskname' } : {})).toBeInTheDocument();
    if (layout === 'desktop') expect(within(now()).getByRole('heading', { name: 'Collect the sources' })).toBeInTheDocument();

    await userEvent.click(within((said.closest('.pktoast, .toast') as HTMLElement)!).getByRole('button', { name: 'Undo' }));
    await waitFor(async () => expect((await getRecord(t.db, 'task', 'o1'))?.done_at).toBeFalsy());
    expect(await blocks(t, 'o1')).toEqual([[at('2026-11-06', 11, 15), at('2026-11-06', 12, 45)]]);
  });
});

describe('a new task in Schedule while a task waits, on desktop', () => {
  // jsdom has no layout: Thursday's column on the editing grid, from 6am at 40px an hour.
  const thursday = () => document.querySelector<HTMLElement>('.colbody[data-drop-date="2026-11-05"]')!;
  const y = (minutes: number) => ((minutes - 360) * 40) / 60 + 1;
  const ready = () => waitFor(() => expect(document.querySelector('.evdraft')).toHaveTextContent(/^Collect the sources/));
  const save = async (t: Awaited<ReturnType<typeof open>>, when: string) => {
    const capture = await screen.findByRole('dialog', { name: 'Capture' });
    expect(within(capture).getByText(when)).toBeVisible();
    await userEvent.type(within(capture).getByRole('combobox', { name: 'Capture to Inbox' }), 'Book dentist');
    await userEvent.click(within(capture).getByRole('button', { name: 'Save to Inbox' }));
    await waitFor(async () => expect((await listRecords(t.db, 'task')).some((x) => x.kind === 'inbox')).toBe(true));
    return (await listRecords(t.db, 'task')).find((x) => x.kind === 'inbox')!;
  };

  it('a right-click on empty time offers New task here, which opens Capture on an hour there and leaves the waiting task as it was', async () => {
    const t = await open();
    await ready();
    fireEvent.contextMenu(thursday(), { clientX: 20, clientY: y(16 * 60) });
    const menu = await screen.findByRole('menu', { name: 'Thu Nov 5, 4pm' });
    await userEvent.click(within(menu).getByRole('menuitem', { name: 'New task here' }));
    expect(screen.queryByRole('menu')).toBeNull();
    expect(document.querySelector('.holddraft')).toHaveAttribute('title', '4pm to 5pm');
    const item = await save(t, 'Thu Nov 5, 4pm to 5pm');
    expect(await blocks(t, item.id as string)).toEqual([[at('2026-11-05', 16), at('2026-11-05', 17)]]);
    expect(within(now()).getByRole('heading', { name: 'Collect the sources' })).toBeInTheDocument();
    expect(within(now()).getByRole('button', { name: 'Place here' })).toBeInTheDocument();
  });

  it('Shift-F10 or the menu key on a day offers New task here at its first free hour, and Esc puts focus back on the day', async () => {
    const t = await open();
    await ready();
    const day = screen.getByRole('group', { name: /^Thu Nov 5\./ });
    day.focus();
    await userEvent.keyboard('{Shift>}{F10}{/Shift}');
    const menu = await screen.findByRole('menu', { name: 'Thu Nov 5' });
    await waitFor(() => expect(within(menu).getByRole('menuitem', { name: 'New task here' })).toHaveFocus());
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('menu')).toBeNull();
    expect(day).toHaveFocus();

    fireEvent.keyDown(day, { key: 'ContextMenu' });
    await userEvent.click(within(await screen.findByRole('menu', { name: 'Thu Nov 5' })).getByRole('menuitem', { name: 'New task here' }));
    // The default hours open at 7am, and nothing is on Thursday yet.
    const item = await save(t, 'Thu Nov 5, 7am to 8am');
    expect(await blocks(t, item.id as string)).toEqual([[at('2026-11-05', 7), at('2026-11-05', 8)]]);
    await waitFor(() => expect(day).toHaveFocus());
  });

  it('a right-click on time gone by offers nothing', async () => {
    await open();
    await ready();
    fireEvent.contextMenu(document.querySelector<HTMLElement>('.colbody[data-drop-date="2026-11-02"]')!, { clientX: 20, clientY: y(9 * 60) });
    expect(screen.queryByRole('menu')).toBeNull();
  });
});

describe('a new task in Schedule while a task waits, on phone', () => {
  it("+ in the step's bar is New task, which opens Capture at the first free hour of the day shown, and saves it there", async () => {
    const t = await open({ layout: 'phone' });
    await waitFor(() => expect(document.querySelector('.dragblock.draft')).toHaveTextContent(/^Collect the sources/));
    await userEvent.click(screen.getByRole('button', { name: 'New task' }));
    const capture = await screen.findByRole('dialog', { name: 'Capture' });
    // The harness clock reads 2pm, and nothing is placed today.
    expect(within(capture).getByText('Today, 2pm to 3pm')).toBeVisible();
    await userEvent.type(within(capture).getByRole('combobox', { name: 'Capture to Inbox' }), 'Book dentist');
    await userEvent.click(within(capture).getByRole('button', { name: 'Save to Inbox' }));
    await waitFor(async () => expect((await listRecords(t.db, 'task')).some((x) => x.kind === 'inbox')).toBe(true));
    const item = (await listRecords(t.db, 'task')).find((x) => x.kind === 'inbox')!;
    expect(await blocks(t, item.id as string)).toEqual([[at(WEEK, 14), at(WEEK, 15)]]);
  });
});
