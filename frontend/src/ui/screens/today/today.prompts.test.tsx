import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { getRecord, listRecords, outcomeId, weekPickId } from '../../../core/records';
import type { Writer } from '../../../core/records';
import { requestPrompt } from '../../app/reminders';
import { renderApp, typeTime } from '../../app/testing';
import { ZONE, DAY, at, NOW, planned, task, block, open, dialog, slideTo, raisedCard, taskPopup } from './today-testing';

afterEach(cleanup);

describe('the end-of-block prompt', () => {
  const ended = async (w: Writer) => {
    await task(w, 't1', 'Write the report', { estimate_min: 180 });
    await block(w, 'b1', 't1', '12:00', '13:00');
  };

  it('asks Done, Partly or Not done, each after its icon, and only Done finishes the task, as of when its block ended', async () => {
    const t = await open(ended);
    const prompt = await dialog('Block ended');
    expect(within(prompt).getByText('Write the report')).toBeVisible();
    const answers = ['Done', 'Partly', 'Not done'].map((name) => within(prompt).getByRole('button', { name }));
    // The icons the missed blocks sheet answers with, hidden, so each button's name is its word alone. Done is filled.
    for (const b of answers) expect(b.firstElementChild).toMatchObject({ tagName: 'svg' });
    for (const b of answers) expect(b.firstElementChild).toHaveAttribute('aria-hidden', 'true');
    expect(answers.map((b) => b.classList.contains('pri'))).toEqual([true, false, false]);
    await userEvent.click(answers[0]!);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect((await getRecord(t.db, 'task', 't1'))?.done_at).toBe(at('13:00'));
  });

  it('says the time spent and the pauses on a block that was started', async () => {
    await open(async (w) => {
      await task(w, 't1', 'Write the report');
      await block(w, 'b1', 't1', '12:00', '13:09', { started_at: at('12:00'), paused_min: 9 });
    });
    const prompt = await dialog('Block ended');
    expect(within(prompt).getByText('1h spent, 9 min paused.')).toBeVisible();
    expect(within(prompt).getByRole('button', { name: 'Still going, add 30m' })).toBeVisible();
  });

  it('a pause still running at the end offers Resume with the time left in place of Still going', async () => {
    const t = await open(async (w) => {
      await task(w, 't1', 'Write the report');
      await block(w, 'b1', 't1', '13:00', '13:50', { started_at: at('13:00'), paused_at: at('13:22') });
    });
    const prompt = await dialog('Block ended');
    expect(within(prompt).getByText('22m spent. Paused at 1:22pm.')).toBeVisible();
    expect(within(prompt).queryByRole('button', { name: /Still going/ })).toBeNull();
    await userEvent.click(within(prompt).getByRole('button', { name: 'Resume, 28m left' }));
    const now = screen.getByRole('region', { name: 'Current block' });
    const pause = await within(now).findByRole('button', { name: 'Pause' });
    expect(within(now).getByRole('meter', { name: 'Time worked' })).toHaveAttribute('aria-valuetext', '22 minutes worked of 50 minutes planned');
    expect(await getRecord(t.db, 'time_block', 'b1')).toMatchObject({ paused_at: null, paused_min: 38, end: at('14:28') });
    expect(await screen.findByText('Resumed. It now ends at 2:28pm.')).toBeVisible();
    // Pressed by mistake, Pause takes it back: paused from the same moment, and the block missed again.
    await userEvent.click(pause);
    await waitFor(async () => expect(await getRecord(t.db, 'time_block', 'b1')).toMatchObject({ paused_at: at('13:22'), end: at('13:50') }));
    expect(screen.queryByText(/^Resumed/)).toBeNull();
    expect(await screen.findByRole('button', { name: 'Review' })).toBeVisible();
  });

  it('Partly sets the time left on a slider that starts at what is left', async () => {
    const t = await open(ended);
    await userEvent.click(within(await dialog('Block ended')).getByRole('button', { name: 'Partly' }));
    const slider = within(await dialog('How much is left?')).getByRole('slider', { name: 'Time left' });
    expect(slider).toHaveAttribute('aria-valuetext', '2h');
    slideTo(slider, 90);
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Added to To schedule.')).toBeVisible();
    expect(await getRecord(t.db, 'block_outcome', outcomeId('b1'))).toMatchObject({ result: 'partly', remaining_min: 90 });
    expect((await getRecord(t.db, 'task', 't1'))?.remaining_min).toBe(90);
  });

  it('Partly takes a typed time left, where Esc and Enter stop at the field rather than closing or saving', async () => {
    const t = await open(ended);
    await userEvent.click(within(await dialog('Block ended')).getByRole('button', { name: 'Partly' }));
    const question = await dialog('How much is left?');
    await typeTime(question, 'Time left', '1h 10m', async () => {
      expect(screen.getByRole('dialog', { name: 'How much is left?' })).toBeInTheDocument();
      expect(await getRecord(t.db, 'block_outcome', outcomeId('b1'))).toBeUndefined();
    });
    await userEvent.click(within(question).getByRole('button', { name: 'Save' }));
    await waitFor(async () => expect((await getRecord(t.db, 'task', 't1'))?.remaining_min).toBe(70));
  });

  it("Partly's question names the block, whose name opens the task's popup; closed, the question is still there with nothing answered", async () => {
    const t = await open(ended);
    await userEvent.click(within(await dialog('Block ended')).getByRole('button', { name: 'Partly' }));
    const question = await dialog('How much is left?');
    slideTo(within(question).getByRole('slider', { name: 'Time left' }), 90);
    const name = within(question).getByRole('button', { name: 'Write the report' });
    expect(name).toHaveClass('taskname');
    await userEvent.click(name);
    await userEvent.click(within(await taskPopup('Write the report')).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Write the report' })).toBeNull());
    expect(within(await dialog('How much is left?')).getByRole('slider', { name: 'Time left' })).toHaveAttribute('aria-valuetext', '1h 30m');
    expect(await getRecord(t.db, 'block_outcome', outcomeId('b1'))).toBeUndefined();
  });

  it('Not done sends it to To schedule, and Still going adds 30 minutes', async () => {
    const t = await open(async (w) => {
      await ended(w);
      await task(w, 't2', 'Paint the fence');
      await block(w, 'b2', 't2', '13:00', '13:55');
    });
    // Two missed blocks ask together in one sheet. Put away, one left over gets its own prompt.
    const sheet = await dialog('2 missed blocks');
    expect(within(sheet).getByRole('heading', { name: '2 missed blocks' })).toBeVisible();
    await userEvent.click(within(sheet).getByRole('button', { name: 'Not done: Write the report' }));
    await userEvent.click(within(await dialog('1 missed block')).getByRole('button', { name: 'Later' }));
    expect((await getRecord(t.db, 'block_outcome', outcomeId('b1')))?.result).toBe('not');
    expect(await within(screen.getByRole('region', { name: 'To schedule' })).findByRole('button', { name: 'Write the report, 1h, Not done today, Project, to schedule' })).toBeVisible();
    const prompt = await dialog('Block ended');
    await userEvent.click(within(prompt).getByRole('button', { name: 'Still going, add 30m' }));
    await waitFor(async () => expect((await getRecord(t.db, 'time_block', 'b2'))?.end).toBe(at('14:25')));
  });

  it('Still going says so with Undo, which puts the end back, as Cmd+Z does once its toast has gone', async () => {
    const t = await open(async (w) => {
      await task(w, 't2', 'Paint the fence');
      await block(w, 'b2', 't2', '13:00', '13:55');
    });
    await userEvent.click(within(await dialog('Block ended')).getByRole('button', { name: 'Still going, add 30m' }));
    expect(await screen.findByText('Added 30 minutes to Paint the fence.')).toBeVisible();
    expect((await getRecord(t.db, 'time_block', 'b2'))?.end).toBe(at('14:25'));
    expect(t.history.next().undo).toBe('Still going');
    expect((await t.history.undo()).kind).toBe('done');
    expect((await getRecord(t.db, 'time_block', 'b2'))?.end).toBe(at('13:55'));
  });

  it("each answer to the prompt has Undo, which takes the answer back and reopens what Done finished", async () => {
    const t = await open(ended);
    await userEvent.click(within(await dialog('Block ended')).getByRole('button', { name: 'Done' }));
    expect(await screen.findByText('Write the report: done.')).toBeVisible();
    expect((await getRecord(t.db, 'task', 't1'))?.done_at).toBe(at('13:00'));
    expect(t.history.next().undo).toBe('Answer');
    expect((await t.history.undo()).kind).toBe('done');
    expect((await getRecord(t.db, 'task', 't1'))?.done_at ?? null).toBeNull();
    expect((await getRecord(t.db, 'block_outcome', outcomeId('b1')))?.deleted_at).toBeTruthy();

    // Asked again, Partly's time left goes back too.
    await userEvent.click(await screen.findByRole('button', { name: 'Review' }));
    await userEvent.click(within(await dialog('Block ended')).getByRole('button', { name: 'Partly' }));
    slideTo(within(await dialog('How much is left?')).getByRole('slider', { name: 'Time left' }), 90);
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(async () => expect((await getRecord(t.db, 'task', 't1'))?.remaining_min).toBe(90));
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(async () => expect((await getRecord(t.db, 'block_outcome', outcomeId('b1')))?.deleted_at).toBeTruthy());
    expect((await getRecord(t.db, 'task', 't1'))?.remaining_min ?? null).toBeNull();
  });

  it("a practice's logged time has Undo", async () => {
    const t = await open(async (w) => {
      await w.create('practice', { title: 'Piano practice', target_min: 30, per: 'day', state: 'active' }, 'pr');
      await w.create('time_block', { practice_id: 'pr', start: at('13:00'), end: at('13:30'), tz: ZONE }, 'pb');
    });
    await userEvent.click(within(await dialog('Block ended')).getByRole('button', { name: 'All 30m' }));
    expect(await screen.findByText('Logged 30m')).toBeVisible();
    expect(t.history.next().undo).toBe('Answer');
    expect((await t.history.undo()).kind).toBe('done');
    expect((await getRecord(t.db, 'block_outcome', outcomeId('pb')))?.deleted_at).toBeTruthy();
  });

  it('Select all then Not done sends every missed block to To schedule', async () => {
    const t = await open(async (w) => {
      await ended(w);
      await task(w, 't2', 'Paint the fence');
      await block(w, 'b2', 't2', '13:00', '13:30');
    });
    const sheet = await dialog('2 missed blocks');
    await userEvent.click(within(sheet).getByRole('button', { name: 'Select' }));
    await userEvent.click(within(sheet).getByRole('button', { name: 'Select all' }));
    await userEvent.click(within(sheet).getByRole('button', { name: 'Not done' }));
    expect(await screen.findByText('Answered 2 blocks.')).toBeVisible();
    expect((await getRecord(t.db, 'block_outcome', outcomeId('b1')))?.result).toBe('not');
    expect((await getRecord(t.db, 'block_outcome', outcomeId('b2')))?.result).toBe('not');
  });

  it('Answer later puts it away, with a way back', async () => {
    await open(ended);
    await userEvent.click(within(await dialog('Block ended')).getByRole('button', { name: 'Answer later' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await userEvent.click(await screen.findByRole('button', { name: 'Review' }));
    expect(await dialog('Block ended')).toBeVisible();
  });

  it('a practice, however short, logs the time done', async () => {
    const t = await open(async (w) => {
      await w.create('practice', { title: 'Piano practice', target_min: 30, per: 'day', state: 'active' }, 'pr');
      await w.create('time_block', { practice_id: 'pr', start: at('13:00'), end: at('13:30'), tz: ZONE }, 'pb');
    });
    const prompt = await dialog('Block ended');
    // Its name, which opens its popup, then three answers, as the missed blocks sheet and the notification give: no
    // slider until Partly.
    expect(within(prompt).getAllByRole('button').map((b) => b.textContent)).toEqual(['Piano practice', 'All 30m', 'Partly', 'Skipped']);
    expect(within(prompt).queryByRole('slider')).toBeNull();
    await userEvent.click(within(prompt).getByRole('button', { name: 'Partly' }));
    // From half the block, on the 5-minute steps.
    const slider = within(prompt).getByRole('slider', { name: 'How much did you do?' });
    expect(slider).toHaveFocus();
    expect(slider).toHaveAttribute('aria-valuetext', '15m');
    fireEvent.change(slider, { target: { value: '20' } });
    await userEvent.click(within(prompt).getByRole('button', { name: 'Log 20m' }));
    expect(await screen.findByText('Logged 20m')).toBeVisible();
    expect(await getRecord(t.db, 'block_outcome', outcomeId('pb'))).toMatchObject({ result: 'done', logged_min: 20 });
  });

  it('a practice logs all of its time from the first view, in one tap', async () => {
    const t = await open(async (w) => {
      await w.create('practice', { title: 'Piano practice', target_min: 30, per: 'day', state: 'active' }, 'pr');
      await w.create('time_block', { practice_id: 'pr', start: at('13:00'), end: at('13:30'), tz: ZONE }, 'pb');
    });
    const prompt = await dialog('Block ended');
    await userEvent.click(within(prompt).getByRole('button', { name: 'All 30m' }));
    expect(await screen.findByText('Logged 30m')).toBeVisible();
    expect(await getRecord(t.db, 'block_outcome', outcomeId('pb'))).toMatchObject({ result: 'done', logged_min: 30 });
  });

  it('on phone the block asks on itself, within its own times, with no sheet opening by itself; How did it go? shows the answers, and Done answers it', async () => {
    const t = await open(ended, { layout: 'phone' });
    // Selected by Today, not a tap: it keeps to its own times, with one button.
    const asking = await raisedCard();
    expect(asking).toHaveClass('inlane');
    expect(within(asking).queryByRole('button', { name: 'Done' })).toBeNull();
    expect(screen.getByRole('heading', { name: 'Write the report ended at 1pm. How did it go?' })).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).toBeNull();
    await userEvent.click(within(asking).getByRole('button', { name: 'How did it go?' }));
    await waitFor(() => expect(document.querySelector('.cev.raised:not(.settling)')).not.toHaveClass('inlane'));
    const card = await raisedCard();
    expect(card).toHaveTextContent('Ended at 1pm');
    await userEvent.click(within(card).getByRole('button', { name: 'Done' }));
    await waitFor(async () => expect(await getRecord(t.db, 'block_outcome', outcomeId('b1'))).toMatchObject({ result: 'done' }));
  });

  it('on phone, a block that ended, tapped and answered, hands the selection back to the block in progress', async () => {
    const t = await open(
      async (w) => {
        await ended(w);
        await task(w, 't2', 'Paint the fence');
        await block(w, 'b2', 't2', '13:30', '15:00', { started_at: at('13:30') });
      },
      { layout: 'phone' },
    );
    // The block in progress, in its lane until tapped.
    expect(await raisedCard()).toHaveClass('inlane');
    await userEvent.click(screen.getByRole('button', { name: /^Write the report, 12pm to 1pm/ }));
    await waitFor(() => expect(document.querySelector('.cev.raised:not(.settling)')).toHaveTextContent('How did it go?'));
    await userEvent.click(within(await raisedCard()).getByRole('button', { name: 'Not done' }));
    await waitFor(async () => expect(await getRecord(t.db, 'block_outcome', outcomeId('b1'))).toMatchObject({ result: 'not' }));
    // Back to the block in progress, in its lane again.
    await waitFor(() => expect(document.querySelector('.cev.raised:not(.settling)')).toHaveTextContent('Paint the fence'));
    expect(await raisedCard()).toHaveClass('inlane');
  });

  it("on phone, Partly on the block asks how much is left in the sheet, and a notification's tap still opens it", async () => {
    await open(ended, { layout: 'phone' });
    await userEvent.click(within(await raisedCard()).getByRole('button', { name: 'How did it go?' }));
    await userEvent.click(within(await raisedCard()).getByRole('button', { name: 'Partly' }));
    expect(await dialog('How much is left?')).toHaveAttribute('data-layer');
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    act(() => requestPrompt('b1'));
    expect(await dialog('How much is left?')).toBeVisible();
    act(() => requestPrompt(null));
  });

  const earlier = async (w: Writer) => {
    await task(w, 't1', 'Write the report');
    await block(w, 'b1', 't1', '12:00', '13:00', { start: at('12:00', '2026-10-30'), end: at('13:00', '2026-10-30') });
    await task(w, 't2', 'Paint the fence');
    await block(w, 'b2', 't2', '12:00', '13:00', { start: at('14:00', '2026-10-30'), end: at('15:00', '2026-10-30') });
  };

  it('on phone, missed blocks from earlier days wait behind the waiting row, not a sheet of their own', async () => {
    await open(earlier, { layout: 'phone' });
    await userEvent.click(await screen.findByRole('button', { name: '2 missed blocks to check in on' }));
    expect(screen.queryByRole('dialog', { name: /missed/i })).toBeNull();
    // On today, the row opens Plan today, which starts with them.
    const sheet = await dialog('Plan today');
    expect(await within(sheet).findByText('Check in on 2 missed blocks')).toBeVisible();
    await userEvent.click(within(sheet).getByRole('button', { name: 'Review' }));
    expect(await dialog('2 missed blocks')).toBeVisible();
  });

  it('on desktop, missed blocks put off wait in the To schedule card, not an alert of their own', async () => {
    await open(earlier);
    await userEvent.click(within(await dialog('2 missed blocks')).getByRole('button', { name: 'Later' }));
    const card = await screen.findByRole('region', { name: 'To schedule' });
    expect(await within(card).findByText('Check in on 2 missed blocks')).toBeVisible();
    expect(screen.queryAllByRole('status').filter((s) => /missed/.test(s.textContent ?? ''))).toEqual([]);
    await userEvent.click(within(card).getByRole('button', { name: 'Review' }));
    expect(await dialog('2 missed blocks')).toBeVisible();
  });

  it("on desktop, opened from Plan for what this week missed, Today lands on the To schedule card and the missed blocks wait in it", async () => {
    await open(earlier, { params: { open: 'to-schedule' } });
    const card = await screen.findByRole('region', { name: 'To schedule' });
    expect(await within(card).findByText('Check in on 2 missed blocks')).toBeVisible();
    await waitFor(() => expect(card).toHaveFocus());
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

describe('the start check-in', () => {
  const late = async (w: Writer) => {
    await task(w, 't1', 'Write the report');
    await block(w, 'b1', 't1', '13:50', '15:00');
  };
  // A request left by a failed test would ask in the next.
  afterEach(() => requestPrompt(null));
  /** Asked on desktop Today inside the Now card, in place of its buttons, rather than in a corner card beside it. */
  const asked = async () => within(await screen.findByRole('region', { name: 'Current block' })).findByRole('group', { name: 'Have you started?' });

  it('asks a few minutes in, once, inside the Now card in place of its buttons, and Yes, started starts it', async () => {
    const t = await open(late);
    const question = await asked();
    const now = screen.getByRole('region', { name: 'Current block' });
    // No corner card asks the same beside it, and the card's own Start has given way: one filled button, Yes, started.
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(within(now).queryByRole('button', { name: 'Start' })).toBeNull();
    expect(within(now).getByText('Now, 1:50pm to 3pm')).toBeVisible();
    expect(within(question).getByRole('button', { name: 'Yes, started' })).toHaveClass('pri');
    expect(within(question).getAllByRole('button').filter((b) => b.classList.contains('pri'))).toHaveLength(1);
    // A prompt, not a question that backs out: no Cancel. Arriving by itself, it's said once and leaves focus be.
    expect(within(question).queryByRole('button', { name: 'Cancel' })).toBeNull();
    expect(await within(question).findByRole('status')).toHaveTextContent('Have you started Write the report?');
    expect(question).not.toContainElement(document.activeElement as HTMLElement);
    await userEvent.click(within(question).getByRole('button', { name: 'Yes, started' }));
    await waitFor(() => expect(within(now).queryByRole('group', { name: 'Have you started?' })).toBeNull());
    expect((await getRecord(t.db, 'time_block', 'b1'))?.started_at).toBe(NOW);
    // The answer went with the question, so focus goes to the page's Title.
    await waitFor(() => expect(screen.getByRole('heading', { level: 1, name: 'Today' })).toHaveFocus());
  });

  it("replacing the Now card's Start while it has focus, moves focus to its heading", async () => {
    const t = await open(async (w) => {
      await task(w, 't1', 'Write the report');
      await block(w, 'b1', 't1', '13:58', '15:00');
    });
    const now = await screen.findByRole('region', { name: 'Current block' });
    within(now).getByRole('button', { name: 'Start' }).focus();
    t.clock.set(at('14:04'));
    await act(() => t.write((w) => w.create('task', { kind: 'inbox', title: 'Rake the leaves' })));
    const question = await asked();
    await waitFor(() => expect(within(question).getByRole('heading', { name: 'Have you started?' })).toHaveFocus());
  });

  it('asks in the corner card on another page, while Today stays behind it', async () => {
    await renderApp({
      now: NOW,
      zone: ZONE,
      seed: async (w) => {
        await planned(w);
        await late(w);
      },
    });
    await asked();
    await userEvent.click(within(screen.getByRole('navigation', { name: 'Main' })).getByRole('button', { name: 'Week' }));
    const prompt = await dialog('Have you started?');
    expect(prompt).toHaveTextContent('Now, 1:50pm to 3pm');
    expect(prompt).toHaveTextContent('Have you started Write the report?');
  });

  it('asked for, from its notification, takes focus on the Now card, and on phone opens in a sheet of its own', async () => {
    await open(late);
    await asked();
    act(() => requestPrompt('b1'));
    const now = screen.getByRole('region', { name: 'Current block' });
    await waitFor(() => expect(within(now).getByRole('heading', { name: 'Have you started?' })).toHaveFocus());
    expect(screen.queryByRole('dialog')).toBeNull();
    act(() => requestPrompt(null));
    cleanup();

    const t = await open(late, { layout: 'phone' });
    act(() => requestPrompt('b1'));
    const sheet = await dialog('Have you started?');
    expect(screen.queryAllByRole('group', { name: 'Have you started?' })).toEqual([]);
    await userEvent.click(within(sheet).getByRole('button', { name: 'Yes, started' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect((await getRecord(t.db, 'time_block', 'b1'))?.started_at).toBe(NOW);
  });

  it('Ask again in 10 minutes waits, and Skip takes it off the calendar into To schedule, with Undo', async () => {
    const t = await open(late);
    await userEvent.click(within(await asked()).getByRole('button', { name: 'Ask again in 10 minutes' }));
    await waitFor(() => expect(screen.queryByRole('group', { name: 'Have you started?' })).toBeNull());
    t.clock.set(at('14:10'));
    await act(() => t.write((w) => w.create('task', { kind: 'inbox', title: 'Rake the leaves' })));
    await userEvent.click(within(await asked()).getByRole('button', { name: 'Skip, choose a new time later' }));
    await waitFor(async () => expect((await getRecord(t.db, 'time_block', 'b1'))?.cancelled).toBe(true));
    // Not answered, so it isn't crossed off or sent to Needs a new time: it waits in To schedule.
    expect(await getRecord(t.db, 'block_outcome', outcomeId('b1'))).toBeUndefined();
    expect(await getRecord(t.db, 'week_pick', weekPickId(DAY, 't1'))).toMatchObject({ minutes: 70 });
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(async () => expect((await getRecord(t.db, 'time_block', 'b1'))?.cancelled).toBeFalsy());
  });

  it('stays quiet on away dates', async () => {
    await open(async (w) => {
      await late(w);
      await w.create('away_period', { start: DAY, end: DAY });
    });
    await screen.findByRole('region', { name: 'Current block' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.queryByRole('group', { name: 'Have you started?' })).toBeNull();
  });
});

describe('records the prompts leave', () => {
  it('nothing for a block still running', async () => {
    const t = await open(async (w) => {
      await task(w, 't1', 'Write the report');
      await block(w, 'b1', 't1', '13:58', '15:00');
    });
    await screen.findByRole('region', { name: 'Current block' });
    expect(await listRecords(t.db, 'block_outcome')).toEqual([]);
  });
});
