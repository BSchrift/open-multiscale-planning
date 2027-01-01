import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { getRecord, listRecords, outcomeId, setWeekPick, weekPlanId } from '../../../core/records';
import type { Writer } from '../../../core/records';
import { holdDown, renderApp, renderScreen } from '../../app/testing';
import { ZONE, DAY, at, NOW, planned, task, block, open, dialog, dayPx, raisedCard, weekSheet } from './today-testing';

afterEach(cleanup);

describe('Today on phone', () => {
  const day = async (w: Writer) => {
    await task(w, 't1', 'Write the report');
    await block(w, 'b1', 't1', '09:00', '10:00');
    await task(w, 't2', 'Paint the fence');
    await block(w, 'b2', 't2', '15:00', '16:00');
  };

  it('in the morning, selects the next block when it starts within the hour, so Start early shows without a popup, within its own times', async () => {
    const t = await open(day, { layout: 'phone', now: at('08:20') });
    // Selected by Today, not a tap: within its own times, with a compact Start early.
    const card = await raisedCard();
    expect(card).toHaveClass('inlane');
    expect(card).toHaveTextContent(/^Write the report\s*Start early$/);
    expect(screen.getByRole('heading', { name: 'Next: Write the report, at 9am' })).toBeInTheDocument();
    expect(screen.getByText('Free until 9am')).toBeVisible();
    // One text, which VoiceOver, and the iPhone's tests, read whole: WebKit on iOS gives each text node an element.
    expect(screen.getByText('Free until 9am').childNodes).toHaveLength(1);
    await userEvent.click(within(card).getByRole('button', { name: 'Start early' }));
    await waitFor(async () => expect((await getRecord(t.db, 'time_block', 'b1'))?.started_at).toBeTruthy());
  });

  it('only a tap grows the block Today selects: the next one, tapped, is the card with Start early and Details', async () => {
    await open(day, { layout: 'phone', now: at('08:20') });
    await userEvent.click(await raisedCard());
    await waitFor(() => expect(document.querySelector('.cev.raised:not(.settling)')).not.toHaveClass('inlane'));
    const card = await raisedCard();
    expect(card).toHaveTextContent('Next in 40 min, 9am to 10am');
    expect(within(card).getByRole('button', { name: 'Details' })).toBeVisible();
    expect(screen.getByRole('slider', { name: /^Write the report, 9am to 10am/ })).toHaveAccessibleName(/Selected\.$/);
  });

  it("the next block Today selects keeps to its own lane beside another calendar's event, or another block", async () => {
    await open(
      async (w) => {
        await day(w);
        await w.create('calendar', { connected: true, events: [{ id: 'e1', calendar: 'g1', title: 'Team sync', start: at('09:00'), end: at('10:00') }] }, 'calendar');
      },
      { layout: 'phone', now: at('08:20') },
    );
    const lane = await screen.findByRole('slider', { name: /^Write the report, 9am to 10am/ });
    let card = await raisedCard();
    expect(card).toHaveClass('inlane');
    expect([card.style.left, card.style.right]).toEqual([lane.style.left, lane.style.right]);
    expect(lane.style.right).toBe('40%');
    cleanup();

    await open(
      async (w) => {
        await day(w);
        await task(w, 't3', 'Rake the leaves');
        await block(w, 'b3', 't3', '09:00', '10:00');
      },
      { layout: 'phone', now: at('08:20') },
    );
    card = await raisedCard();
    const own = document.querySelector<HTMLElement>(`[data-block="${card.dataset.raised}"]`)!;
    expect(own.style.width).not.toBe('');
    expect([card.style.left, card.style.width, card.style.right]).toEqual([own.style.left, own.style.width, 'auto']);
  });

  it('two hours before the next block, nothing is selected, and the next block says Next on itself', async () => {
    await open(day, { layout: 'phone', now: at('07:00') });
    const next = await screen.findByRole('slider', { name: /^Write the report, 9am to 10am/ });
    expect(next).toHaveTextContent(/^Next/);
    expect(document.querySelector('.cev.raised')).toBeNull();
  });

  it('draws the whole day from the morning, and a block still to answer before where it opens has a cue that shows it', async () => {
    const t = await open(
      async (w) => {
        await day(w);
        await task(w, 't3', 'Rake the leaves');
        await block(w, 'b3', 't3', '11:00', '12:00');
        await w.create('block_outcome', { result: 'done', answered_at: at('12:00') }, outcomeId('b3'));
      },
      { layout: 'phone' },
    );
    // At 2pm the 3pm block is selected, starting within the hour, so the day opens scrolled to 2pm. The morning is drawn
    // above it, where a scroll up reaches, with no row folding it away.
    expect(await screen.findByRole('button', { name: /^Write the report, 9am to 10am/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Rake the leaves, 11am to 12pm/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Earlier, / })).toBeNull();
    // The 9am block, passed over for a later answer, still asks, and says so on itself, so a screen reader hears it
    // wherever the page is scrolled. Answered blocks don't.
    expect(screen.getByRole('button', { name: /^Write the report, 9am to 10am/ })).toHaveAccessibleName(/\. Ended, to answer\.$/);
    expect(screen.getByRole('button', { name: /^Rake the leaves, 11am to 12pm/ })).not.toHaveAccessibleName(/to answer/);
    // Out of sight above, the cue says so, named from the words it shows, and a tap selects it, so its card asks how it
    // went, with focus on it. jsdom has no layout, so every block counts as above.
    const cue = await screen.findByRole('button', { name: 'Earlier: 1 to answer. Show it' });
    expect(cue).toHaveTextContent('Earlier: 1 to answer');
    // Answered blocks need nothing, so they never count.
    expect(screen.queryByRole('button', { name: /^Earlier: 2 to answer/ })).toBeNull();
    await userEvent.click(cue);
    expect(await raisedCard()).toHaveTextContent('How did it go?');
    expect(screen.getByRole('button', { name: /^Write the report, 9am to 10am/ })).toHaveFocus();
    // Tapping Today again goes back to where the day opens, with the selection Today picks.
    act(() => t.nav().selectTab('today'));
    await waitFor(async () => expect(await raisedCard()).toHaveTextContent('Paint the fence'));
    // Answered, nothing earlier asks, so the cue goes.
    await act(() => t.write((w) => w.create('block_outcome', { result: 'done', answered_at: at('14:00') }, outcomeId('b1'))));
    await waitFor(() => expect(screen.queryByRole('button', { name: /^Earlier: / })).toBeNull());
  });

  it('a hold on the raised card lifts its block to move it, and letting go opens nothing', async () => {
    const t = await open(
      async (w) => {
        await day(w);
        await w.create('block_outcome', { result: 'done', answered_at: at('10:00') }, outcomeId('b1'));
      },
      { layout: 'phone', now: at('14:30') },
    );
    // The 3pm block, selected as it starts within the hour.
    const card = await raisedCard();
    holdDown(card, { clientY: 300, pointerType: 'touch' });
    fireEvent.pointerMove(window, { clientY: 300 + dayPx(30, 'phone') });
    fireEvent.pointerUp(window, { clientY: 300 + dayPx(30, 'phone') });
    // The click that comes with letting go lands on the block, which has moved under the finger.
    fireEvent.click(screen.getByRole('slider', { name: /^Paint the fence/ }));
    expect(await screen.findByText('Paint the fence is now 3:30pm to 4:30pm.')).toBeVisible();
    expect(await getRecord(t.db, 'time_block', 'b2')).toMatchObject({ start: at('15:30') });
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it("shows today's notes as a chip above the day, and a one off dated today in the day's list rather than beside them", async () => {
    await open(
      async (w) => {
        await w.create('task', { kind: 'one_off', title: 'Pay the electricity bill', estimate_min: 15, schedule: { type: 'once', from: DAY } }, 'o1');
        await w.create('memo', { title: 'Gate code 4417', saved_on: DAY, show_on: DAY }, 'note:n1');
      },
      { layout: 'phone' },
    );
    const due = await screen.findByRole('group', { name: 'Due today' });
    expect(screen.queryByRole('heading', { name: 'One offs today' })).toBeNull();
    expect(within(due).queryByRole('button', { name: /Pay the electricity bill/ })).toBeNull();
    expect(within(await screen.findByRole('region', { name: 'For today' })).getByRole('checkbox', { name: 'Pay the electricity bill done' })).toBeVisible();
    await userEvent.click(await within(due).findByRole('button', { name: '1 note' }));
    expect(within(await dialog('Notes for today')).getByText('Gate code 4417')).toBeVisible();
  });

  it("in the evening of a planned day, with nothing left, what it came to leads; through the day it isn't there", async () => {
    const morning = async (w: Writer) => {
      await day(w);
      await w.create('block_outcome', { result: 'done', answered_at: at('10:00') }, outcomeId('b1'));
    };
    await open(morning, { layout: 'phone' });
    await screen.findByRole('region', { name: "Today's timeline" });
    expect(document.querySelector('.doneline')).toBeNull();
    cleanup();
    const answered = async (w: Writer) => {
      await morning(w);
      await w.create('block_outcome', { result: 'done', answered_at: at('16:00') }, outcomeId('b2'));
    };
    await open(answered, { layout: 'phone', now: at('20:30') });
    // Both blocks answered Done, neither task finished: the time alone, never that nothing's done.
    expect(await screen.findByRole('button', { name: '2h worked today' })).toHaveTextContent(/^2h worked$/);
  });

  it('after midnight, a block under way since before it is drawn from midnight, and the day opens there', async () => {
    const TUE = '2026-11-03';
    await open(
      async (w) => {
        await task(w, 't1', 'Write the report');
        await w.create('time_block', { task_id: 't1', start: at('23:15'), end: at('01:15', TUE), tz: ZONE, started_at: at('23:15') }, 'late');
      },
      { layout: 'phone', now: at('00:30', TUE) },
    );
    expect(await raisedCard()).toHaveTextContent('Write the report');
    // Not at 10pm, an hour before the time it started the day before.
    expect(document.querySelector<HTMLElement>(`.day[data-drop-date="${TUE}"]`)?.dataset.open).toBe('0');
  });
});

describe("Today on phone, with the week's strip over the day", () => {
  const WED = '2026-11-04';
  const week = async (w: Writer) => {
    await w.create('project', { title: 'Finish the essay', state: 'active', start: '2026-10-01', end: '2026-12-31' }, 'p');
    await task(w, 't1', 'Write the report');
    await block(w, 'b1', 't1', '16:00', '17:00');
    await task(w, 't2', 'Paint the fence');
    await w.create('time_block', { task_id: 't2', start: at('09:00', WED), end: at('10:00', WED), tz: ZONE }, 'b2');
  };
  const strip = () => screen.findByRole('group', { name: 'Choose a day' });
  const heading = (name: string) => screen.findByRole('heading', { level: 1, name });

  it('a day tapped on the strip shows under its name, the arrows go to other weeks, and Today comes back', async () => {
    await open(week, { layout: 'phone' });
    await heading('Today');
    expect(within(await strip()).getByRole('button', { name: /^Mon Nov 2/ })).toHaveAttribute('aria-pressed', 'true');
    // Under each day, its hours planned.
    expect(within(await strip()).getByRole('button', { name: /^Wed Nov 4.*1h planned/ })).toBeVisible();
    // Folded away only once the day scrolls: until then the seven days are what's reached, not the slim bar.
    expect(screen.queryByRole('button', { name: /Show the week$/ })).toBeNull();

    await userEvent.click(within(await strip()).getByRole('button', { name: /^Wed Nov 4/ }));
    expect((await heading('Wednesday')).nextElementSibling).toHaveTextContent('Nov 4');
    expect(await screen.findByRole('slider', { name: /^Paint the fence, 9am to 10am/ })).toBeVisible();
    // Today's own rows and its block stay with today.
    expect(screen.queryByRole('slider', { name: /^Write the report/ })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Today' }));
    await heading('Today');
    expect(await screen.findByRole('slider', { name: /^Write the report, 4pm to 5pm/ })).toBeVisible();

    await userEvent.click(screen.getByRole('button', { name: 'Next week' }));
    await heading('Monday');
    expect(screen.getByText('Next week')).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: 'Today' }));
    await heading('Today');
    expect(screen.getByText('This week')).toBeVisible();
  });

  // The week's: one for any day, and a practice's sessions on Tuesday and Thursday; one not done this morning; and two one offs with days, which their days' lists have instead.
  const waiting = async (w: Writer) => {
    await week(w);
    await task(w, 't3', 'Read the notes', { estimate_min: 60 });
    await setWeekPick(w, DAY, 't3', 60);
    await w.create('practice', { title: 'Morning run', target_min: 30, per: 'day', days: [1, 3], state: 'active' }, 'run');
    await w.create('task', { kind: 'one_off', title: 'Pay the bill', estimate_min: 15, schedule: { type: 'once', from: '2026-11-03' } }, 'o1');
    await w.create('task', { kind: 'one_off', title: 'Call the bank', estimate_min: 30, schedule: { type: 'once', from: '2026-11-05' } }, 'o2');
    await task(w, 't4', 'File the receipts', { estimate_min: 60 });
    await block(w, 'b4', 't4', '09:00', '10:00');
    await w.create('block_outcome', { result: 'not', answered_at: at('10:00') }, outcomeId('b4'));
  };

  it("the footer and its sheet say one count: a practice's sessions, and what wasn't done", async () => {
    // A count practice with three sessions still to place: three more unscheduled, not one.
    const stretch = async (w: Writer) => {
      await waiting(w);
      await w.create('practice', { title: 'Stretch', target_min: 90, per: 'week', sessions: 3, state: 'active' }, 'stretch');
    };
    await open(stretch, { layout: 'phone' });
    // Its scope said to screen readers, as the strip above it shows it.
    const count = await screen.findByRole('button', { name: 'This week: 7 unscheduled' });
    expect(count).toHaveTextContent(/^7 unscheduled/);
    // The week's sheet's own count, the same one, with the time it all takes.
    expect(within(await weekSheet(count.getAttribute('aria-label')!)).getByText('7 · 4h 30m')).toBeVisible();
  });

  it('opened from Plan for what this week missed, Today opens on Unscheduled', async () => {
    await open(waiting, { layout: 'phone', params: { open: 'to-schedule' } });
    expect(within(await dialog('Unscheduled')).getByRole('heading', { name: 'Unscheduled' })).toBeVisible();
  });

  it("the footer's sheet lists the week's tasks, each to place on the day shown or give it, then the practices' sessions with their days", async () => {
    await open(waiting, { layout: 'phone' });
    await userEvent.click(within(await strip()).getByRole('button', { name: /^Wed Nov 4/ }));
    await heading('Wednesday');
    await userEvent.click(await screen.findByRole('button', { name: 'This week: 4 unscheduled' }));
    const sheet = await dialog('Unscheduled');
    expect(within(sheet).getByText('4 · 3h')).toBeVisible();
    const tasks = within(sheet).getByRole('list', { name: 'Unscheduled tasks' });
    // Work that didn't get done first.
    expect(within(tasks).getAllByRole('checkbox').map((c) => c.getAttribute('aria-label'))).toEqual(['File the receipts done', 'Read the notes done']);
    expect(within(tasks).getByRole('button', { name: 'File the receipts, Project, 1 hour, Not done today' })).toBeVisible();
    expect(within(tasks).getByRole('button', { name: /^\d\S*[ap]m: Read the notes$/ })).toBeVisible();
    expect(within(tasks).getByRole('button', { name: 'Add day or time: Read the notes' })).toHaveTextContent(/^Add day$/);
    const sessions = within(sheet).getByRole('list', { name: 'Practices' });
    expect(within(sessions).getAllByRole('button', { name: /^Morning run/ }).map((b) => b.getAttribute('aria-label'))).toEqual(['Morning run, Practice, 30 minutes, Tue', 'Morning run, Practice, 30 minutes, Thu']);
    // Each session is offered a time on its own day.
    expect(within(sessions).getAllByRole('button', { name: /: Morning run$/ }).map((b) => b.getAttribute('aria-label')!.slice(0, 3))).toEqual(['Tue', 'Add', 'Thu', 'Add']);
    expect(within(sheet).queryByRole('button', { name: /^(Pay the bill|Call the bank)/ })).toBeNull();
    // Given the day shown, a task goes to that day's list.
    await userEvent.click(within(tasks).getByRole('button', { name: 'Add day or time: Read the notes' }));
    await userEvent.click(within(await dialog('Day for Read the notes')).getByRole('button', { name: 'Add to Wednesday' }));
    await waitFor(() => expect(within(sheet).getByText('3 · 2h')).toBeVisible());
  });

  it('Choose a time in the sheet places a row by hand on the day shown, and the sheet comes back', async () => {
    const t = await open(waiting, { layout: 'phone' });
    await userEvent.click(within(await strip()).getByRole('button', { name: /^Wed Nov 4/ }));
    await heading('Wednesday');
    await userEvent.click(await screen.findByRole('button', { name: 'This week: 4 unscheduled' }));
    const choose = async () => {
      await userEvent.click(within(await dialog('Unscheduled')).getByRole('button', { name: 'Add day or time: Read the notes' }));
      await userEvent.click(within(await dialog('Day for Read the notes')).getByRole('button', { name: 'Choose a time' }));
      await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Unscheduled' })).toBeNull());
      expect(await screen.findByText('Placing Read the notes, 1h')).toBeVisible();
    };
    await choose();
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await waitFor(async () => expect(within(await dialog('Unscheduled')).getByRole('button', { name: 'Add day or time: Read the notes' })).toHaveFocus());
    await choose();
    await userEvent.click(screen.getByRole('button', { name: 'Place here' }));
    const sheet = await dialog('Unscheduled');
    expect(await within(sheet).findByText(/^Placed Read the notes, Wed Nov 4, /)).toBeVisible();
    await waitFor(() => expect(within(sheet).queryByRole('checkbox', { name: 'Read the notes done' })).toBeNull());
    expect((await listRecords(t.db, 'time_block')).filter((b) => b.task_id === 't3')).toHaveLength(1);
  });

  it("on a day gone by, the sheet's rows are given today", async () => {
    await open(waiting, { layout: 'phone', now: at('14:00', '2026-11-04') });
    await userEvent.click(within(await strip()).getByRole('button', { name: /^Tue Nov 3/ }));
    await heading('Yesterday');
    await userEvent.click(await screen.findByRole('button', { name: /^This week: \d unscheduled/ }));
    await userEvent.click(within(await dialog('Unscheduled')).getByRole('button', { name: 'Add day or time: Read the notes' }));
    expect(within(await dialog('Day for Read the notes')).getByRole('button', { name: 'Add to today' })).toBeVisible();
  });

  it("on next week the footer's count and its sheet say which week", async () => {
    await open(
      async (w) => {
        await week(w);
        await w.create('practice', { title: 'Morning run', target_min: 30, per: 'day', days: [2], state: 'active' }, 'run');
      },
      { layout: 'phone' },
    );
    await userEvent.click(await screen.findByRole('button', { name: 'Next week' }));
    await heading('Monday');
    await userEvent.click(await screen.findByRole('button', { name: 'Next week: 1 unscheduled' }));
    const sheet = await dialog('Unscheduled next week');
    expect(within(sheet).getByText('Next week, Nov 9 to Nov 15')).toBeVisible();
    expect(within(sheet).getByText('Next week, Nov 9 to Nov 15').childNodes).toHaveLength(1);
    expect(within(sheet).getByRole('button', { name: 'Morning run, Practice, 30 minutes, Wed' })).toBeVisible();
  });

  it("another day's block is selected by a tap, and Choose a time… waits on the day, for the strip to carry to another day", async () => {
    const t = await open(week, { layout: 'phone' });
    await userEvent.click(within(await strip()).getByRole('button', { name: /^Wed Nov 4/ }));
    await userEvent.click(await screen.findByRole('slider', { name: /^Paint the fence, 9am to 10am/ }));
    await userEvent.click(await within(await raisedCard()).findByRole('button', { name: 'Move' }));
    await userEvent.click(within(await screen.findByRole('menu', { name: /^Move/ })).getByRole('menuitem', { name: 'Choose a time…' }));
    expect(await screen.findByText('Moving Paint the fence, 1h, from Wed 9am')).toBeVisible();
    await userEvent.click(within(await strip()).getByRole('button', { name: /^Thu Nov 5/ }));
    await heading('Thursday');
    // One text, which VoiceOver, and the iPhone's tests, read whole.
    expect(screen.getByText('Thu Nov 5, 9am to 10am').childNodes).toHaveLength(1);
    await userEvent.click(screen.getByRole('button', { name: 'Move here' }));
    await waitFor(async () => expect(await getRecord(t.db, 'time_block', 'b2')).toMatchObject({ start: at('09:00', '2026-11-05'), end: at('10:00', '2026-11-05') }));
  });

  // A block missed yesterday, which the check-in asks about, and an Inbox item from before the plan and one from after.
  const since = async (w: Writer) => {
    await week(w);
    await task(w, 't5', 'Sand the doors', { estimate_min: 60 });
    await w.create('time_block', { task_id: 't5', start: at('09:00', '2026-11-01'), end: at('10:00', '2026-11-01'), tz: ZONE }, 'b5');
    await w.create('task', { kind: 'inbox', title: 'Buy stamps' }, 'old-inbox-item');
    await w.create('task', { kind: 'inbox', title: 'Call the plumber' });
  };

  it("on a planned week Plan today, from the footer, starts with Since you planned: the missed blocks to check in on and what's new in the Inbox, with Process", async () => {
    const t = await open(since, { layout: 'phone' });
    await userEvent.click(await screen.findByRole('button', { name: /^1 missed block to check in on$|, 1 missed block to check in on$/ }));
    const sheet = await dialog('Plan today');
    const group = within(sheet).getByRole('region', { name: 'Since you planned, Mon Nov 2' });
    expect(within(group).getByRole('heading', { name: 'Since you planned, Mon Nov 2' })).toBeVisible();
    expect(within(group).getByText('Check in on 1 missed block')).toBeVisible();
    // The item made after the plan was finished; the one from before it isn't new.
    expect(within(group).getByText('1 new in the Inbox')).toBeVisible();
    await userEvent.click(within(group).getByRole('button', { name: 'Process 1 new' }));
    const id = (await listRecords(t.db, 'task')).find((x) => x.title === 'Call the plumber')!.id;
    await waitFor(() => expect(t.nav().overlay).toEqual({ area: 'process', params: { item: id } }));
  });

  it("on a week planned only by placing blocks there's no since: Plan today keeps the check-in row, with nothing about the Inbox", async () => {
    // Skipped, so the card to plan is one line and the footer's count shows.
    const skipped = async (w: Writer) => {
      await since(w);
      await w.create('week_plan', { week_start: DAY, planning_skipped_at: at('08:00') }, weekPlanId(DAY));
    };
    await renderScreen('today', { now: NOW, zone: ZONE, layout: 'phone', seed: skipped });
    await userEvent.click(await screen.findByRole('button', { name: /1 missed block to check in on$/ }));
    const sheet = await dialog('Plan today');
    expect(within(sheet).queryByRole('heading', { name: /^Since you planned/ })).toBeNull();
    expect(within(sheet).getByText('Check in on 1 missed block')).toBeVisible();
    expect(within(sheet).queryByText(/new in the Inbox/)).toBeNull();
  });

  it("the footer's count opens one sheet of what's unscheduled, with Add a task", async () => {
    await open(
      async (w) => {
        await week(w);
        await task(w, 't3', 'Read the notes', { estimate_min: 60 });
        await setWeekPick(w, DAY, 't3', 60);
      },
      { layout: 'phone' },
    );
    const sheet = await weekSheet('This week: 1 unscheduled');
    expect(within(sheet).getByRole('button', { name: 'Read the notes, Project, 1 hour' })).toBeVisible();
    await userEvent.click(within(sheet).getByRole('button', { name: 'Add a task' }));
    expect(await dialog('Add to this week')).toBeVisible();
  });

  it("the title's menu has the week's jobs: Change this week's plan opens planning on Schedule, and analytics", async () => {
    const t = await open(week, { layout: 'phone' });
    await userEvent.click(await screen.findByRole('button', { name: 'View and week' }));
    const menu = await screen.findByRole('menu', { name: 'View and week' });
    expect(within(menu).getByRole('menuitem', { name: "See this week's analytics" })).toBeVisible();
    expect(within(menu).queryByRole('menuitem', { name: "Edit this week's plan" })).toBeNull();
    await userEvent.click(within(menu).getByRole('menuitem', { name: "Change this week's plan" }));
    expect(t.nav().flow).toEqual({ area: 'planning', params: { week: DAY, step: 'schedule' } });
    await userEvent.click(screen.getByRole('button', { name: 'View and week' }));
    await userEvent.click(within(await screen.findByRole('menu', { name: 'View and week' })).getByRole('menuitem', { name: "See this week's analytics" }));
    expect(t.nav().route).toMatchObject({ area: 'analytics', params: { week: DAY } });
  });

  it("in the evening, once the day's done and its open hours are over, it opens on tomorrow below Today's done", async () => {
    await open(
      async (w) => {
        await week(w);
        await w.create('block_outcome', { result: 'done', answered_at: at('17:00') }, outcomeId('b1'));
      },
      // Open hours run to 10pm unless changed.
      { layout: 'phone', now: at('22:15') },
    );
    await heading('Tomorrow');
    // Under tomorrow's name, it says which day it's for.
    expect(await screen.findByRole('button', { name: '1h worked today' })).toHaveTextContent(/^1h worked today$/);
    expect(within(await strip()).getByRole('button', { name: /^Tue Nov 3/ })).toHaveAttribute('aria-pressed', 'true');
    await userEvent.click(screen.getByRole('button', { name: 'Today' }));
    await heading('Today');
  });
});

describe("on phone, Week's tab is Today's strip, and Today has the week's jobs", () => {
  const week = async (w: Writer) => {
    await planned(w);
    await w.create('project', { title: 'Finish the essay', state: 'active', start: '2026-10-01', end: '2026-12-31' }, 'p');
    await task(w, 't1', 'Write the report');
    await block(w, 'b1', 't1', '16:00', '17:00');
    await task(w, 't3', 'Read the notes', { estimate_min: 60 });
    await setWeekPick(w, DAY, 't3', 60);
  };
  const main = () => screen.getByRole('navigation', { name: 'Main' });

  it('a link to Week opens Today on that week, with the same params: here, a task to place', async () => {
    await renderApp({ layout: 'phone', now: NOW, zone: ZONE, seed: week, initial: { area: 'week', params: { place: 't3' } } });
    expect(await screen.findByText('Placing Read the notes, 1h')).toBeVisible();
    expect(within(main()).getByRole('button', { name: 'Today' })).toHaveAttribute('aria-current', 'page');
    expect(within(main()).queryByRole('button', { name: 'Week' })).toBeNull();
  });

  it('Plan opens on its cards, with none for the week: its jobs are on Today', async () => {
    await renderApp({ layout: 'phone', now: NOW, zone: ZONE, seed: week });
    await screen.findByRole('navigation', { name: 'Main' });
    await userEvent.click(within(main()).getByRole('button', { name: 'Plan' }));
    expect(await screen.findByRole('heading', { level: 1, name: 'Plan' })).toBeVisible();
    expect(await screen.findByRole('button', { name: /^Current plan, / })).toBeVisible();
    expect(screen.queryByRole('region', { name: 'This week' })).toBeNull();
    expect(screen.queryByRole('region', { name: 'Next week' })).toBeNull();
  });

  it("Today's menu has Plan next week until next week is planned, and it starts next week's planning", async () => {
    const t = await open(week, { layout: 'phone' });
    await userEvent.click(await screen.findByRole('button', { name: 'View and week' }));
    await userEvent.click(within(await screen.findByRole('menu', { name: 'View and week' })).getByRole('menuitem', { name: 'Plan next week' }));
    await waitFor(() => expect(t.nav().flow).toEqual({ area: 'planning', params: { week: '2026-11-09' } }));
    cleanup();
    await open(async (w) => (await week(w), w.create('week_plan', { week_start: '2026-11-09', finished_at: at('09:00') }, weekPlanId('2026-11-09'))), { layout: 'phone' });
    await userEvent.click(await screen.findByRole('button', { name: 'View and week' }));
    const menu = await screen.findByRole('menu', { name: 'View and week' });
    expect(within(menu).getByRole('menuitem', { name: "See this week's analytics" })).toBeVisible();
    expect(within(menu).queryByRole('menuitem', { name: 'Plan next week' })).toBeNull();
  });

  it('More no longer has a Plan row', async () => {
    await renderApp({ layout: 'phone', now: NOW, zone: ZONE, seed: week });
    await screen.findByRole('navigation', { name: 'Main' });
    await userEvent.click(within(main()).getByRole('button', { name: 'More' }));
    expect(await screen.findByRole('button', { name: /^Notes/ })).toBeVisible();
    expect(screen.queryAllByRole('button', { name: /^Plan\b/ }).filter((b) => !main().contains(b))).toEqual([]);
  });
});
