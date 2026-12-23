import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { getRecord, listRecords, outcomeId, weekPickId } from '../../../core/records';
import type { Writer } from '../../../core/records';
import { requestPrompt } from '../../app/reminders';
import { ZONE, DAY, at, NOW, task, block, open, dialog, raisedCard, taskPopup } from './today-testing';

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
    const answers = ['Done', 'Partly', 'Not done'].map((name) => within(prompt).getByRole('button', { name: `${name}: Write the report` }));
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
    expect(within(prompt).getByText('1h worked, 9 min paused')).toBeVisible();
    expect(within(prompt).getByRole('button', { name: 'Still going, add 30m' })).toBeVisible();
  });

  it('a pause still running at the end offers Resume with the time left in place of Still going', async () => {
    const t = await open(async (w) => {
      await task(w, 't1', 'Write the report');
      await block(w, 'b1', 't1', '13:00', '13:50', { started_at: at('13:00'), paused_at: at('13:22') });
    });
    const prompt = await dialog('Block ended');
    expect(within(prompt).getByText('22m worked. Paused at 1:22pm')).toBeVisible();
    expect(within(prompt).queryByRole('button', { name: /Still going/ })).toBeNull();
    await userEvent.click(within(prompt).getByRole('button', { name: 'Resume, 28m left' }));
    const now = screen.getByRole('region', { name: 'Current block' });
    const ring = await within(now).findByRole('button', { name: 'Pause' });
    expect(within(now).getByRole('meter', { name: 'Time worked' })).toHaveAttribute('aria-valuetext', '22 minutes worked of 50 minutes planned');
    expect(await getRecord(t.db, 'time_block', 'b1')).toMatchObject({ paused_at: null, paused_min: 38, end: at('14:28') });
    expect(await screen.findByText('Resumed. It now ends at 2:28pm.')).toBeVisible();
    // Pressed by mistake, a tap on Pause takes it back: paused from the same moment, and the block missed again.
    await userEvent.click(ring);
    await waitFor(async () => expect(await getRecord(t.db, 'time_block', 'b1')).toMatchObject({ paused_at: at('13:22'), end: at('13:50') }));
    expect(screen.queryByText(/^Resumed/)).toBeNull();
    expect(await screen.findByRole('button', { name: 'Answer' })).toBeVisible();
  });

  it('Partly sets the time left with minus and plus, from what is left', async () => {
    const t = await open(ended);
    await userEvent.click(within(await dialog('Block ended')).getByRole('button', { name: 'Partly: Write the report' }));
    const asking = await dialog('How much is left?');
    expect(within(asking).getByText('2 hours left')).toBeInTheDocument();
    await userEvent.click(within(asking).getByRole('button', { name: '5 minutes less' }));
    await userEvent.click(within(asking).getByRole('button', { name: 'Save 1 hour 55 minutes left' }));
    expect(await screen.findByText('Answered Write the report with Partly, 1h 55m left.')).toBeVisible();
    expect(await getRecord(t.db, 'block_outcome', outcomeId('b1'))).toMatchObject({ result: 'partly', remaining_min: 115 });
    expect((await getRecord(t.db, 'task', 't1'))?.remaining_min).toBe(115);
  });

  it("Partly's Back returns to the answers", async () => {
    const t = await open(ended);
    await userEvent.click(within(await dialog('Block ended')).getByRole('button', { name: 'Partly: Write the report' }));
    await userEvent.click(within(await dialog('How much is left?')).getByRole('button', { name: 'Back' }));
    expect(await dialog('Block ended')).toHaveFocus();
    expect(await getRecord(t.db, 'block_outcome', outcomeId('b1'))).toBeUndefined();
  });

  it("Partly's question names the block, whose name opens the task's popup; closed, the question is still there with nothing answered", async () => {
    const t = await open(ended);
    await userEvent.click(within(await dialog('Block ended')).getByRole('button', { name: 'Partly: Write the report' }));
    const question = await dialog('How much is left?');
    await userEvent.click(within(question).getByRole('button', { name: '5 minutes less' }));
    const name = within(question).getByRole('button', { name: 'Write the report' });
    expect(name).toHaveClass('taskname');
    await userEvent.click(name);
    await userEvent.click(within(await taskPopup('Write the report')).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Write the report' })).toBeNull());
    expect(within(await dialog('How much is left?')).getByText('1 hour 55 minutes left')).toBeInTheDocument();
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
    await userEvent.click(within(await dialog('Block ended')).getByRole('button', { name: 'Done: Write the report' }));
    expect(await screen.findByText('Answered Write the report with Done.')).toBeVisible();
    expect((await getRecord(t.db, 'task', 't1'))?.done_at).toBe(at('13:00'));
    expect(t.history.next().undo).toBe('Answer');
    expect((await t.history.undo()).kind).toBe('done');
    expect((await getRecord(t.db, 'task', 't1'))?.done_at ?? null).toBeNull();
    expect((await getRecord(t.db, 'block_outcome', outcomeId('b1')))?.deleted_at).toBeTruthy();

    // Asked again, Partly's time left goes back too.
    await userEvent.click(await screen.findByRole('button', { name: 'Answer' }));
    await userEvent.click(within(await dialog('Block ended')).getByRole('button', { name: 'Partly: Write the report' }));
    await userEvent.click(within(await dialog('How much is left?')).getByRole('button', { name: /^Save / }));
    await waitFor(async () => expect((await getRecord(t.db, 'task', 't1'))?.remaining_min).toBe(120));
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(async () => expect((await getRecord(t.db, 'block_outcome', outcomeId('b1')))?.deleted_at).toBeTruthy());
    expect((await getRecord(t.db, 'task', 't1'))?.remaining_min ?? null).toBeNull();
  });

  it("a practice's logged time has Undo", async () => {
    const t = await open(async (w) => {
      await w.create('practice', { title: 'Piano practice', target_min: 30, per: 'day', state: 'active' }, 'pr');
      await w.create('time_block', { practice_id: 'pr', start: at('13:00'), end: at('13:30'), tz: ZONE }, 'pb');
    });
    await userEvent.click(within(await dialog('Block ended')).getByRole('button', { name: 'Did it: Piano practice' }));
    expect(await screen.findByText('Answered Piano practice with Did it.')).toBeVisible();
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
    await userEvent.click(await screen.findByRole('button', { name: 'Answer' }));
    expect(await dialog('Block ended')).toBeVisible();
  });

  it('a practice, however short, logs the time done', async () => {
    const t = await open(async (w) => {
      await w.create('practice', { title: 'Piano practice', target_min: 30, per: 'day', state: 'active' }, 'pr');
      await w.create('time_block', { practice_id: 'pr', start: at('13:00'), end: at('13:30'), tz: ZONE }, 'pb');
    });
    const prompt = await dialog('Block ended');
    // Its name, which opens its popup, then a practice's three answers with their icons, Did it filled.
    expect(within(prompt).getAllByRole('button').map((b) => b.textContent)).toEqual(['Piano practice', 'Did it', 'Some', 'Skipped', 'Answer later']);
    expect(within(prompt).getAllByRole('button').filter((b) => b.classList.contains('pri')).map((b) => b.textContent)).toEqual(['Did it']);
    await userEvent.click(within(prompt).getByRole('button', { name: 'Some: Piano practice' }));
    // From half the block, on the 5-minute steps.
    const asking = await dialog('How much did you do?');
    expect(within(asking).getByText('15 minutes worked')).toBeInTheDocument();
    await userEvent.click(within(asking).getByRole('button', { name: '5 minutes more' }));
    await userEvent.click(within(asking).getByRole('button', { name: 'Save 20 minutes worked' }));
    expect(await screen.findByText('Answered Piano practice with Some, 20m worked.')).toBeVisible();
    expect(await getRecord(t.db, 'block_outcome', outcomeId('pb'))).toMatchObject({ result: 'done', logged_min: 20 });
  });

  it('a practice logs all of its time from the first view, in one tap', async () => {
    const t = await open(async (w) => {
      await w.create('practice', { title: 'Piano practice', target_min: 30, per: 'day', state: 'active' }, 'pr');
      await w.create('time_block', { practice_id: 'pr', start: at('13:00'), end: at('13:30'), tz: ZONE }, 'pb');
    });
    const prompt = await dialog('Block ended');
    await userEvent.click(within(prompt).getByRole('button', { name: 'Did it: Piano practice' }));
    expect(await screen.findByText('Answered Piano practice with Did it.')).toBeVisible();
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

  it('on desktop, each block to answer has a row in the Needs you strip with its answers, and Answer all opens the sheet, never by itself', async () => {
    const t = await open(earlier);
    const strip = await screen.findByRole('region', { name: 'Needs you 2' });
    const rows = await within(strip).findAllByRole('group', { name: 'Block ended' });
    expect(rows.map((r) => r.querySelector('.lrowmain')!.textContent)).toEqual(['Write the reportFri 12pm to 1pm', 'Paint the fenceFri 2pm to 3pm']);
    // One filled answer, on the top row.
    expect([...strip.querySelectorAll('.btn.pri')].map((b) => b.getAttribute('aria-label'))).toEqual(['Done: Write the report']);
    expect(screen.queryByRole('dialog')).toBeNull();
    await userEvent.click(within(strip).getByRole('button', { name: 'Answer all' }));
    await userEvent.click(within(screen.getByRole('dialog', { name: '2 missed blocks' })).getByRole('button', { name: 'Later' }));
    await userEvent.click(within(strip).getByRole('button', { name: 'Not done: Paint the fence' }));
    await waitFor(async () => expect(await getRecord(t.db, 'block_outcome', outcomeId('b2'))).toMatchObject({ result: 'not' }));
    expect(await screen.findByRole('region', { name: 'Needs you 1' })).toBeVisible();
    expect(within(strip).queryByRole('button', { name: 'Answer all' })).toBeNull();
  });

  it('on desktop, past three blocks to answer the strip says how many more there are', async () => {
    await open(async (w) => {
      await task(w, 't1', 'Write the report');
      for (const h of [8, 9, 10, 11, 12]) await block(w, `b${h}`, 't1', `${String(h).padStart(2, '0')}:00`, `${String(h).padStart(2, '0')}:30`);
    });
    const strip = await screen.findByRole('region', { name: 'Needs you 5' });
    expect(await within(strip).findAllByRole('group', { name: 'Block ended' })).toHaveLength(3);
    expect(within(strip).getByText('2 more to answer')).toBeVisible();
  });

  it("on desktop, opened from Plan for what this week missed, Today lands on the To schedule card and the missed blocks wait in the strip", async () => {
    await open(earlier, { params: { open: 'to-schedule' } });
    const card = await screen.findByRole('region', { name: 'To schedule' });
    await waitFor(() => expect(card).toHaveFocus());
    expect(await within(screen.getByRole('region', { name: /^Needs you/ })).findByText('2 blocks to answer')).toBeVisible();
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

describe('the start check-in', () => {
  const late = async (w: Writer) => {
    await task(w, 't1', 'Write the report');
    await block(w, 'b1', 't1', '13:50', '15:00');
  };

  it('asks a few minutes in, and Yes, started starts it', async () => {
    const t = await open(late);
    const prompt = await dialog('Have you started?');
    expect(prompt).toHaveTextContent('Have you started Write the report?');
    // Its name opens the task's popup, as it does anywhere.
    expect(within(prompt).getByRole('button', { name: 'Write the report' })).toHaveClass('taskname');
    await userEvent.click(within(prompt).getByRole('button', { name: 'Yes, started' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect((await getRecord(t.db, 'time_block', 'b1'))?.started_at).toBe(NOW);
  });

  it("on desktop, the Now card's own buttons give way while the strip asks about its block, and focus on one goes to the question", async () => {
    const t = await open(late, { now: at('13:51') });
    const card = await screen.findByRole('region', { name: 'Current block' });
    const start = await within(card).findByRole('button', { name: 'Start' });
    start.focus();
    t.clock.set(NOW);
    await act(() => t.write((w) => w.create('task', { kind: 'inbox', title: 'Rake the leaves' })));
    const prompt = await dialog('Have you started?');
    await waitFor(() => expect(prompt).toHaveFocus());
    for (const name of ['Start', 'Mark done now']) expect(within(card).queryByRole('button', { name })).toBeNull();
    await userEvent.click(within(prompt).getByRole('button', { name: 'Ask again in 10 minutes' }));
    expect(await within(card).findByRole('button', { name: 'Start' })).toBeVisible();
    await waitFor(() => expect(within(card).getByRole('button', { name: 'Start' })).toHaveFocus());
  });

  it('Ask again in 10 minutes waits, and Skip takes it off the calendar into To schedule, with Undo', async () => {
    const t = await open(late);
    await userEvent.click(within(await dialog('Have you started?')).getByRole('button', { name: 'Ask again in 10 minutes' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    t.clock.set(at('14:10'));
    await act(() => t.write((w) => w.create('task', { kind: 'inbox', title: 'Rake the leaves' })));
    await userEvent.click(within(await dialog('Have you started?')).getByRole('button', { name: 'Skip, choose a new time later' }));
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
