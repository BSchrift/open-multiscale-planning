import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getRecord, listRecords, outcomeId, setWeekPick, weekPickId, weekPlanId } from '../../../core/records';
import type { Writer } from '../../../core/records';
import { holdDown, holdTimers, pass, renderScreen } from '../../app/testing';
import type { HarnessOptions } from '../../app/testing';
import { placePlanningParams } from '../../components/planning/usePlanning';
import type { PlanningPlace } from '../../components/planning/usePlanning';
import { at, block, midweek, MON, planned, TUE, week, WED, ZONE } from './week-testing';

afterEach(cleanup);

// Whether planning's estimate has been read, which a test can hold back.
const estimate = vi.hoisted(() => ({ read: true }));
vi.mock('../../components/planning/usePlanning', async (actual) => {
  const real = await actual<typeof import('../../components/planning/usePlanning')>();
  return { ...real, usePlanningTimes: (...args: Parameters<typeof real.usePlanningTimes>) => (estimate.read ? real.usePlanningTimes(...args) : null) };
});
afterEach(() => void (estimate.read = true));

const open = (options: HarnessOptions & { params?: Record<string, string>; close?(): void } = {}) =>
  renderScreen('week', { zone: ZONE, ...options, seed: async (w) => { await week(w); await options.seed?.(w); } });

/**
 * Move…'s Choose a time in a block's popup: the popup goes, and the block waits where it was, on its own, with focus on
 * it for the keys. Returns it.
 */
const chooseTime = async (name: RegExp) => {
  await userEvent.click(await screen.findByRole('button', { name }));
  await userEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Move to…' }));
  await userEvent.click(within(await screen.findByRole('menu', { name: 'Move to' })).getByRole('menuitem', { name: 'Choose a time…' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  const moving = await screen.findByRole('group', { name: /Being placed\. .*Enter places it\.$/ });
  await waitFor(() => expect(moving).toHaveFocus());
  return moving;
};

// On phone the week is Today's: these are in today/weekOnToday.test.tsx.
describe('this week before it is planned, on desktop', () => {
  afterEach(() => localStorage.clear());

  it("has the card to plan over the grid, as Today does, and its Start planning is the one way in", async () => {
    const t = await open();
    const card = await screen.findByRole('region', { name: 'Plan Nov 2 to 8' });
    expect(screen.getAllByRole('button', { name: 'Start planning' })).toHaveLength(1);
    expect(screen.queryByRole('button', { name: "Change this week's plan" })).toBeNull();
    await userEvent.click(within(card).getByRole('button', { name: 'Start planning' }));
    expect(t.nav().flow).toMatchObject({ area: 'planning' });
  });

  it('asks before its estimate is read, so nothing under the question moves when the estimate arrives', async () => {
    // The estimate is its own read, which on a long history waits behind Week's: on 19 November it came seconds after
    // To schedule, and the question it brought moved a card from under the mouse.
    estimate.read = false;
    await open();
    const card = await screen.findByRole('region', { name: 'Plan Nov 2 to 8' });
    expect(within(card).getByRole('button', { name: 'Start planning' })).toBeDisabled();
    expect(within(card).getByRole('button', { name: 'Skip for now' })).toBeEnabled();
  });

  it("once planning has begun, the card's Keep going stands in, and opens it again", async () => {
    const t = await open({ seed: (w) => w.create('week_plan', { week_start: MON, planning_started_at: at('09:00') }, weekPlanId(MON)) });
    const card = await screen.findByRole('region', { name: 'Plan Nov 2 to 8' });
    expect(screen.queryByRole('button', { name: 'Start planning' })).toBeNull();
    expect(screen.getAllByRole('button', { name: 'Keep going' })).toHaveLength(1);
    await userEvent.click(within(card).getByRole('button', { name: 'Keep going' }));
    await waitFor(() => expect(t.nav().flow).toEqual({ area: 'planning', params: { week: MON } }));
  });

  it('Skip for now puts it away for the week on every device, and offers Start planning again', async () => {
    const t = await open();
    await userEvent.click(within(await screen.findByRole('region', { name: 'Plan Nov 2 to 8' })).getByRole('button', { name: 'Skip for now' }));
    const skipped = await screen.findByRole('region', { name: 'Nov 2 to 8 not planned' });
    expect(within(skipped).getByRole('button', { name: 'Start planning' })).toBeVisible();
    expect(screen.getAllByRole('button', { name: 'Start planning' })).toHaveLength(1);
    // Not planned, so there's no plan to change.
    expect(screen.queryByRole('button', { name: "Change this week's plan" })).toBeNull();
    expect((await getRecord(t.db, 'week_plan', weekPlanId('2026-11-02')))?.planning_skipped_at).toBeTruthy();
  });

  it('from Friday the card plans next week, over this week and next, in place of a page action on next week', async () => {
    await open({ now: at('10:00', '2026-11-06'), seed: planned });
    expect(await screen.findByRole('region', { name: 'Plan Nov 9 to 15' })).toBeVisible();
    expect(screen.getByRole('button', { name: "Change this week's plan" })).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: 'Next week' }));
    expect(await screen.findByRole('heading', { level: 1, name: 'Next week' })).toBeVisible();
    expect(screen.getByRole('region', { name: 'Plan Nov 9 to 15' })).toBeVisible();
    expect(screen.getAllByRole('button', { name: 'Start planning' })).toHaveLength(1);
  });

  it("while planning is set for later, the page action reads Start planning beside the card's Start now, and the range says when", async () => {
    const t = await open({
      seed: async (w) => {
        await w.create('task', { kind: 'planning', title: 'Plan the week of Nov 2' }, 'planning:week:2026-11-02');
        await w.create('time_block', { task_id: 'planning:week:2026-11-02', start: '2026-11-04T00:00:00Z', end: '2026-11-04T00:30:00Z', tz: 'America/Chicago' }, 'p1');
      },
    });
    const set = await screen.findByRole('region', { name: 'Planning is set for Tue, 6pm.' });
    expect(within(set).getByRole('button', { name: 'Start now' })).toBeVisible();
    // The range between the arrows, then its planning past them, on one line under the title.
    const range = screen.getByText('Nov 2 to 8');
    expect(range.previousElementSibling).toHaveAccessibleName('Previous week');
    expect(range.nextElementSibling).toHaveAccessibleName('Next week');
    expect(range.nextElementSibling?.nextElementSibling).toHaveTextContent('Planning: Tue Nov 3, 6pm');
    await userEvent.click(screen.getByRole('button', { name: 'Start planning' }));
    await waitFor(() => expect(t.nav().flow).toMatchObject({ area: 'planning', params: { week: '2026-11-02' } }));
  });

  it("once next week is planned, its page action is Change next week's plan", async () => {
    const t = await open({ seed: (w) => w.create('week_plan', { week_start: '2026-11-09', finished_at: at('09:00') }, weekPlanId('2026-11-09')) });
    await userEvent.click(await screen.findByRole('button', { name: 'Next week' }));
    await userEvent.click(await screen.findByRole('button', { name: "Change next week's plan" }));
    expect(t.nav().flow).toEqual({ area: 'planning', params: { week: '2026-11-09', step: 'schedule' } });
  });

  it("Plan next week, in ⋯, starts planning it, with a block from now", async () => {
    const t = await open({ seed: planned });
    await userEvent.click(await screen.findByRole('button', { name: 'More' }));
    await userEvent.click(screen.getByRole('menuitem', { name: 'Plan next week' }));
    expect(t.nav().flow).toEqual({ area: 'planning', params: { week: '2026-11-09' } });
    await waitFor(async () =>
      expect((await listRecords(t.db, 'time_block')).filter((b) => b.task_id === 'planning:week:2026-11-09')).toMatchObject([{ started_at: '2026-11-02T20:00:00Z' }]),
    );
    expect(await screen.findByText('Started planning until 2:30pm.')).toBeVisible();
  });

  it("⋯ holds analytics, Plan next week, then Reset… after a separator, all in ink and with no icons", async () => {
    await open({ seed: planned });
    await userEvent.click(await screen.findByRole('button', { name: 'More' }));
    const menu = screen.getByRole('menu', { name: 'More' });
    expect([...menu.querySelectorAll('[role="menuitem"], [role="separator"]')].map((e) => e.textContent || '—')).toEqual(["See this week's analytics", 'Plan next week', '—', "Reset this week's plan…"]);
    expect(menu.querySelector('svg')).toBeNull();
    expect(menu.querySelector('.danger')).toBeNull();
  });

  it("once planned, offers Change this week's plan, which opens planning on Schedule, and no prompt", async () => {
    const t = await open({ seed: planned });
    const change = await screen.findByRole('button', { name: "Change this week's plan" });
    expect(change).not.toHaveClass('pri');
    // Second, after Shift days, both secondary.
    expect(change.previousElementSibling).toHaveTextContent('Shift days');
    expect(screen.queryByText(/This week isn't planned yet/)).toBeNull();
    expect(screen.queryByRole('button', { name: "Edit this week's plan" })).toBeNull();
    await userEvent.click(change);
    expect(t.nav().flow).toEqual({ area: 'planning', params: { week: '2026-11-02', step: 'schedule' } });
    // Nothing is placed for planning a week that's planned already.
    expect((await listRecords(t.db, 'time_block')).filter((b) => b.task_id?.startsWith('planning:'))).toEqual([]);
  });
});

describe("next week's planning task", () => {
  // Friday Nov 6: the app has saved the planning task for the week of Nov 9, with no time.
  const friday = (layout: 'desktop' | 'phone' = 'desktop') =>
    open({
      layout,
      now: at('10:00', '2026-11-06'),
      seed: async (w) => {
        await planned(w);
        await w.create('task', { kind: 'planning', title: 'Plan the week of Nov 9', plans: ['week:2026-11-09'], estimate_min: 30 }, 'planning:week:2026-11-09');
      },
    });

  it('heads To schedule in the days before its week, and opens the times on click', async () => {
    await friday();
    const card = await screen.findByRole('button', { name: 'Planning: Plan the week of Nov 9, Nov 6 to Nov 8, 30m to schedule' });
    await userEvent.click(card);
    expect(await screen.findByRole('dialog', { name: 'When will you plan next week?' })).toBeVisible();
  });

  it('once scheduled, shows as Planning on the week, and next week says when', async () => {
    const t = await friday();
    await t.write((w) => w.create('time_block', { task_id: 'planning:week:2026-11-09', start: at('17:00', '2026-11-08'), end: at('17:30', '2026-11-08'), tz: ZONE }));
    expect(await screen.findByRole('button', { name: /^Plan the week of Nov 9, Sun Nov 8, 5pm to 5:30pm, Planning\./ })).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: 'Next week' }));
    // Past the arrows, so stepping through weeks never moves the next arrow.
    const when = await screen.findByText('Planning: Sun Nov 8, 5pm');
    expect(when.previousElementSibling).toBe(screen.getByRole('button', { name: 'Next week' }));
    expect(when.nextElementSibling).toBe(screen.getByRole('button', { name: 'This week' }));
    expect(screen.getByRole('button', { name: 'Next week' }).previousElementSibling).toHaveTextContent(/^Nov 9 to 15$/);
  });
});

// This morning on Monday, after Paint the fence's block at 7:30 went unanswered: one done, one not done and one partly.
const morning = async (w: Writer) => {
  const answers = [
    ['Sketch the outline', 'done'],
    ['Read the notes', 'not'],
    ['Email the editor', 'partly'],
  ] as const;
  for (const [i, [title, result]] of answers.entries()) {
    await w.create('task', { kind: 'project', project_id: 'p', title, estimate_min: 60 }, `m${i}`);
    await w.create('time_block', { task_id: `m${i}`, start: at(`${9 + i}:00`), end: at(`${10 + i}:00`), tz: ZONE }, `mb${i}`);
    await w.create('block_outcome', { result, answered_at: at(`${10 + i}:00`) }, outcomeId(`mb${i}`));
  }
};

describe('a block landing on another as it moves, on desktop', () => {
  // Draft the summary is Tuesday 6pm to 7pm, beside Quiz night, a calendar event; Paint the fence follows at 7pm.
  const seed = async (w: Writer) => {
    await planned(w);
    await w.create('time_block', { task_id: 't2', start: at('19:00', TUE), end: at('20:00', TUE), tz: ZONE }, 'b4');
  };
  const step = async () => {
    expect(await chooseTime(/^Draft the summary, Tue Nov 3, 6pm to 7pm/)).toHaveAccessibleName(/^Draft the summary, Tue Nov 3, 6pm to 7pm, Project\./);
    // A quarter hour later it runs into Paint the fence. Quiz night, another calendar's, never asks.
    await userEvent.keyboard('{ArrowDown}');
    await userEvent.click(screen.getByRole('button', { name: 'Move here' }));
    return screen.findByRole('dialog', { name: 'Schedule both at the same time?' });
  };

  it('asks, and Replace sends the block landed on back to To schedule', async () => {
    const t = await open({ seed });
    await userEvent.click(within(await step()).getByRole('button', { name: 'Replace' }));
    await waitFor(async () => expect((await block('b1')(t))?.start).toBe(at('18:15', TUE)));
    await waitFor(async () => expect((await block('b4')(t))?.cancelled).toBe(true));
    expect(await screen.findByText('Moved Paint the fence to To schedule.')).toBeVisible();
  });

  it("Replace takes nothing off when the block's own save fails", async () => {
    const t = await open({ seed });
    const ask = await step();
    vi.spyOn(t.db, 'transaction').mockRejectedValueOnce(new Error('disk full'));
    await userEvent.click(within(ask).getByRole('button', { name: 'Replace' }));
    await waitFor(() => expect(screen.getByText("Couldn't save your change.")).toBeVisible());
    expect((await block('b1')(t))?.start).toBe(at('18:00', TUE));
    expect((await block('b4')(t))?.cancelled).toBeFalsy();
  });

  it('Keep both, with Enter, keeps both; Cancel leaves it where it was', async () => {
    const t = await open({ seed });
    await step();
    await userEvent.keyboard('{Enter}');
    await waitFor(async () => expect((await block('b1')(t))?.start).toBe(at('18:15', TUE)));
    expect((await block('b4')(t))?.cancelled).toBeFalsy();
    cleanup();

    const again = await open({ seed });
    await userEvent.click(within(await step()).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Schedule both at the same time?' })).toBeNull());
    expect((await block('b1')(again))?.start).toBe(at('18:00', TUE));
  });
});

describe("a task's block made shorter as it moves, on desktop", () => {
  // Paint the fence, estimated at an hour, picked for 1h this week and placed Monday 5pm to 6pm.
  const fence = async (w: Writer) => {
    await planned(w);
    await setWeekPick(w, MON, 't2', 60);
    await w.create('time_block', { task_id: 't2', start: at('17:00'), end: at('18:00'), tz: ZONE }, 'b4');
  };
  const shorten = async () => {
    await chooseTime(/^Paint the fence, Mon Nov 2, 5pm to 6pm/);
    // Shift and an arrow change a block's length: twice is half an hour off.
    await userEvent.keyboard('{Shift>}{ArrowUp}{ArrowUp}{/Shift}');
    await userEvent.keyboard('{Enter}');
    return screen.findByRole('group', { name: 'What about the other 30m?' });
  };

  it('asks what about the rest, and Change the estimate takes it off the task and its week, with Undo', async () => {
    const t = await open({ seed: fence });
    const ask = await shorten();
    await userEvent.click(within(ask).getByRole('button', { name: 'Change the estimate' }));
    expect(await screen.findByText('Changed Paint the fence from 1h to 30m.')).toBeVisible();
    await waitFor(async () => expect(await getRecord(t.db, 'task', 't2')).toMatchObject({ estimate_min: 30 }));
    expect(await getRecord(t.db, 'week_pick', weekPickId(MON, 't2'))).toMatchObject({ minutes: 30 });
    expect(screen.queryByRole('group', { name: /^What about the other/ })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(async () => expect(await getRecord(t.db, 'task', 't2')).toMatchObject({ estimate_min: 60 }));
  });

  it('Split it keeps the rest to schedule, as leaving it does, and Undo puts the block back', async () => {
    const t = await open({ seed: fence });
    const ask = await shorten();
    await userEvent.click(within(ask).getByRole('button', { name: 'Split it' }));
    expect(await screen.findByText('Split Paint the fence and left 30m to schedule.')).toBeVisible();
    expect(await getRecord(t.db, 'task', 't2')).toMatchObject({ estimate_min: 60 });
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(async () => expect((await block('b4')(t))?.end).toBe(at('18:00')));
  });

  it("doesn't ask when a block gets longer, or for a practice's session", async () => {
    const t = await open({ seed: fence });
    await chooseTime(/^Paint the fence, Mon Nov 2, 5pm to 6pm/);
    await userEvent.keyboard('{Shift>}{ArrowDown}{/Shift}');
    await userEvent.keyboard('{Enter}');
    await waitFor(async () => expect((await block('b4')(t))?.end).toBe(at('18:15')));
    expect(await screen.findByRole('button', { name: /^Paint the fence, Mon Nov 2, 5pm to 6:15pm/ })).toBeVisible();
    expect(screen.queryByRole('group', { name: /^What about the other/ })).toBeNull();
  });
});

describe('Week on desktop', () => {
  it('shows this week: blocks in their colours, calendar events behind, a conflict named, and the time left', async () => {
    await open();
    expect(await screen.findByRole('heading', { name: 'This week' })).toBeVisible();
    expect(screen.getByText('Nov 2 to 8')).toBeVisible();
    const report = await screen.findByRole('button', { name: /^Draft the summary, Tue Nov 3, 6pm to 7pm, Project\. Conflicts with Quiz night\./ });
    expect(report).toHaveClass('k-project');
    expect(screen.getByRole('button', { name: /^Piano practice, Wed/ })).toHaveClass('k-practice');
    expect(screen.getByRole('button', { name: /^Paint the fence/ })).toHaveClass('k-oneoff');
    expect(screen.getByText('Quiz night')).toHaveClass('k-event');
    expect(screen.getByText('Street fair')).toHaveClass('k-info');
    // The week's figures sit beside its name: what's planned, then what's free.
    expect(within(document.querySelector<HTMLElement>('.wkname')!).getByText(/^\d+h( \d+m)? planned · \d+h( \d+m)? free$/)).toBeVisible();
  });

  it("zooms the grid with Today's buttons a step at a time, each stopping at its end, and keeps the level across weeks and moving a block", async () => {
    await open({ seed: planned });
    const zoom = await screen.findByRole('group', { name: 'Calendar zoom' });
    expect(within(zoom).getAllByRole('button').map((b) => b.getAttribute('aria-label'))).toEqual(['Zoom out', 'Zoom in']);
    // In the hour gutter's corner, beside the days' headings and never over a day.
    expect(zoom.closest('.gridcorner')).not.toBeNull();
    const [zoomOut, zoomIn] = [within(zoom).getByRole('button', { name: 'Zoom out' }), within(zoom).getByRole('button', { name: 'Zoom in' })];
    // The drawn day is 17 hours, 32px an hour at rest.
    const day = () => document.querySelector<HTMLElement>('.colbody')!.style.height;
    const report = () => screen.getByRole('button', { name: /^Draft the summary, Tue Nov 3, 6pm to 7pm/ });
    expect(day()).toBe(`${17 * 32}px`);
    expect(zoomOut).toBeDisabled();
    for (const hr of [51, 77, 102]) {
      await userEvent.click(zoomIn);
      expect(day()).toBe(`${17 * hr}px`);
      // The block keeps its time: 6pm is 12 hours below 6am.
      expect(report()).toHaveStyle({ top: `${12 * hr}px`, height: `${hr}px` });
    }
    // At its end it's off and keeps focus.
    expect(zoomIn).toBeDisabled();
    expect(zoomIn).toHaveFocus();
    await userEvent.click(zoomOut);
    expect(day()).toBe(`${17 * 77}px`);
    // Kept on this device, so it lasts across restarts.
    expect(localStorage.getItem('multiscale.week.zoom')).toBe('2.4');

    // Next week and back keep it, though each week draws afresh.
    await userEvent.click(screen.getByRole('button', { name: 'Next week' }));
    expect(await screen.findByText('Nov 9 to 15')).toBeVisible();
    expect(day()).toBe(`${17 * 77}px`);
    await userEvent.click(screen.getByRole('button', { name: 'Previous week' }));
    await screen.findByText('Nov 2 to 8');
    expect(day()).toBe(`${17 * 77}px`);

    // Moving a block draws its taller hours at the same step: 2.4 times 40px.
    await chooseTime(/^Draft the summary, Tue Nov 3, 6pm to 7pm/);
    expect(day()).toBe(`${17 * 96}px`);
    expect(screen.getByRole('group', { name: 'Calendar zoom' })).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(day()).toBe(`${17 * 77}px`));
    localStorage.clear();
  });

  it('mid-week, counts only time still ahead: a past day shows what happened, never free or packed', async () => {
    await midweek(open);
    // One line in the title row, with the fit bar, the kinds stacked on its track: no ring.
    expect(await screen.findByText('6h 30m planned · 42h 30m free')).toBeVisible();
    // Only what's still ahead: Monday's one off and this morning's piano session have gone by.
    const fit = screen.getByRole('meter', { name: 'Planned this week' });
    expect(fit).toHaveAttribute('aria-valuetext', '6 hours 30 minutes planned of 49 hours');
    expect(fit.querySelectorAll('.meterfill')).toHaveLength(2);
    // A kind's dot only directly beside its word.
    expect(screen.getByText('Practices 2h').querySelector('.kinddot.k-practice')).toBeInTheDocument();
    expect(document.querySelector('.fitring')).toBeNull();
    // Today has only its evening left, so it's packed; Monday was full, but it has gone by.
    expect(screen.getByText('Wed Nov 4 is packed')).toBeVisible();
    expect(screen.getByText('30m free of 5h available that day.')).toBeVisible();
    expect(screen.queryByText('Mon Nov 2 is packed')).toBeNull();
    // A day gone by with nothing done says nothing; today says what's free, and it's packed.
    const heads = document.querySelectorAll('.colhead');
    expect(heads[0]).not.toHaveClass('tight');
    expect(heads[0]!.querySelector('.free')).toBeEmptyDOMElement();
    expect(heads[2]).toHaveClass('tight');
    expect(heads[2]!.querySelector('.free')).toHaveTextContent('30m free');
    expect(heads[3]!.querySelector('.free')).toHaveTextContent('7h free');
    expect(screen.getByRole('button', { name: /^Paint the fence, Mon Nov 2, 5pm to 10pm, One off\./ })).toBeVisible();
  });

  it('opens Done from the heading of a day gone by or today, with what was finished; a later day keeps its free time', async () => {
    const t = await midweek(open);
    await t.write(async (w) => {
      await w.create('task', { kind: 'project', project_id: 'p', title: 'Draft the methods', done_at: at('10:00', TUE) }, 't3');
      await w.create('task', { kind: 'one_off', title: 'Renew passport photos', done_at: at('11:00', TUE) }, 't4');
      await w.create('task_completion', { task_id: 't4', done_at: at('11:00', TUE) }, 'c4');
    });
    // The one Done line, named by what it shows; nothing at 0.
    const tuesday = await screen.findByRole('button', { name: 'Tue Nov 3 2 done' });
    expect(screen.queryByRole('button', { name: /^Wed Nov 4/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /^Thu Nov 5/ })).toBeNull();
    await userEvent.click(tuesday);
    expect(t.nav().route).toMatchObject({ area: 'done', params: { day: TUE } });
  });

  it('never says Nearly full outside planning, and past full says how far over', async () => {
    // The summary's 42h pick, less its 5h 30m placed, with today's block and four piano sessions: 43h of 49h.
    const t = await midweek(open, { seed: (w) => setWeekPick(w, MON, 't1', 42 * 60) });
    expect(await screen.findByText(/^43h planned · /)).toBeVisible();
    expect(document.querySelector('.weekover')).toBeNull();
    expect(screen.queryByText(/Nearly full/)).toBeNull();
    await t.write((w) => setWeekPick(w, MON, 't1', 50 * 60));
    // Only what's over is marked, and its warning icon leads it.
    const over = await screen.findByText('2h over');
    expect(over).toHaveClass('weekover');
    expect(over.querySelector('[data-icon="warning"]')).not.toBeNull();
    expect(over.parentElement).toHaveTextContent('51h planned · 2h over');
    // Past full, the kinds fill the whole track.
    const fit = screen.getByRole('meter', { name: 'Planned this week' });
    expect(fit).toHaveAttribute('aria-valuemax', fit.getAttribute('aria-valuenow'));
  });

  it('a past week has no time card, since none of its time is ahead, and still shows its blocks', async () => {
    await open({ now: '2026-11-09T20:00:00Z' });
    await userEvent.click(await screen.findByRole('button', { name: 'Previous week' }));
    expect(await screen.findByText('Nov 2 to 8')).toBeVisible();
    expect(screen.queryByRole('meter')).toBeNull();
    expect(document.querySelector('.weeksum')).toBeNull();
    expect(screen.getByRole('button', { name: /^Paint the fence, Mon Nov 2/ })).toBeVisible();
  });

  it('a past week shows no free time, and a future week all of its own', async () => {
    await midweek(open);
    await userEvent.click(await screen.findByRole('button', { name: 'Previous week' }));
    expect(await screen.findByText('Oct 26 to Nov 1')).toBeVisible();
    expect(screen.queryByRole('meter')).toBeNull();
    expect([...document.querySelectorAll('.colhead .free')].map((el) => el.textContent!.trim())).toEqual(Array(7).fill(''));

    await userEvent.click(screen.getByRole('button', { name: 'This week' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Next week' }));
    expect(await screen.findByText('Nov 9 to 15')).toBeVisible();
    // Its seven piano sessions are still to place.
    expect(screen.getByText('3h 30m planned · 61h 30m free')).toBeVisible();
  });

  it('arrows reach any week, This week comes back, and a past week is read only with its analytics', async () => {
    const t = await open();
    await screen.findByRole('heading', { name: 'This week' });
    expect(screen.queryByRole('button', { name: 'This week' })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Previous week' }));
    // Titled by how long ago, with no line explaining it.
    expect(await screen.findByRole('heading', { name: 'Last week' })).toBeVisible();
    expect(screen.getByText('Oct 26 to Nov 1')).toBeVisible();
    expect(screen.queryByText(/can be viewed but not changed/)).toBeNull();
    expect(screen.queryByRole('button', { name: "Change this week's plan" })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Shift days' })).toBeNull();
    for (let i = 0; i < 9; i++) await userEvent.click(screen.getByRole('button', { name: 'Previous week' }));
    expect(await screen.findByRole('heading', { name: '10 weeks ago' })).toBeVisible();
    expect(screen.getByText('Aug 24 to 30')).toBeVisible();
    // The one thing More would hold is its own button.
    expect(screen.queryByRole('button', { name: 'More' })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: "See that week's analytics" }));
    expect(t.nav().route).toMatchObject({ area: 'analytics', params: { week: '2026-08-24' } });
  });

  it('arrows clicked before a week loads each still count', async () => {
    await open();
    await screen.findByRole('heading', { name: 'This week' });
    const previous = screen.getByRole('button', { name: 'Previous week' });
    for (let i = 0; i < 3; i++) fireEvent.click(previous);
    expect(await screen.findByText('Oct 12 to 18')).toBeVisible();
  });

  it('left on this week, follows it when the week turns over; another week stays put', async () => {
    const t = await open();
    await screen.findByRole('heading', { name: 'This week' });
    t.clock.set('2026-11-09T15:00:00Z');
    await t.write((w) => w.create('task', { kind: 'inbox', title: 'Anything' }));
    expect(await screen.findByText('Nov 9 to 15')).toBeVisible();
    expect(screen.getByRole('heading', { name: 'This week' })).toBeVisible();

    await userEvent.click(screen.getByRole('button', { name: 'Previous week' }));
    expect(await screen.findByText('Nov 2 to 8')).toBeVisible();
    t.clock.set('2026-11-16T15:00:00Z');
    await t.write((w) => w.create('task', { kind: 'inbox', title: 'Anything else' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Next week' })).toBeEnabled());
    expect(screen.getByText('Nov 2 to 8')).toBeVisible();
  });

  it('next week offers to plan it, and a later week says how far ahead it is', async () => {
    const t = await open();
    await screen.findByRole('heading', { name: 'This week' });
    await userEvent.click(screen.getByRole('button', { name: 'Next week' }));
    expect(await screen.findByRole('heading', { name: 'Next week' })).toBeVisible();
    expect(screen.getByText('Nov 9 to 15')).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: 'Start planning' }));
    await waitFor(() => expect(t.nav().flow).toEqual({ area: 'planning', params: { week: '2026-11-09' } }));
    await userEvent.click(screen.getByRole('button', { name: 'Next week' }));
    expect(await screen.findByRole('heading', { name: 'In 2 weeks' })).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: 'This week' }));
    expect(await screen.findByRole('heading', { name: 'This week' })).toBeVisible();
  });

  // The owner's report, Dec 5: from next week, Start planning opened this week's plan where it was left.
  it("Start planning on next week plans next week, leaving this week's plan part-way as it was", async () => {
    localStorage.setItem('multiscale.planning.step.2026-11-02', '1');
    const t = await open({ seed: (w) => w.create('week_plan', { week_start: MON, aims: { p: 60 } }, weekPlanId(MON)) });
    await screen.findByRole('heading', { name: 'This week' });
    await userEvent.click(screen.getByRole('button', { name: 'Next week' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Start planning' }));
    await waitFor(() => expect(t.nav().flow).toEqual({ area: 'planning', params: { week: '2026-11-09' } }));
    const kept = await getRecord(t.db, 'week_plan', weekPlanId(MON));
    expect(kept).toMatchObject({ aims: { p: 60 } });
    expect(kept?.finished_at).toBeFalsy();
    expect(localStorage.getItem('multiscale.planning.step.2026-11-02')).toBe('1');
  });

  it("a task's block opens the task's popup, with the block's time, what it belongs to and its actions above the task's fields", async () => {
    await open({ seed: planned });
    const opener = await screen.findByRole('button', { name: /^Draft the summary/ });
    expect(opener).toHaveAttribute('aria-haspopup', 'dialog');
    await userEvent.click(opener);
    const popup = await screen.findByRole('dialog', { name: 'Draft the summary' });
    await waitFor(() => expect(within(popup).getByRole('heading', { name: 'Draft the summary' })).toHaveFocus());
    const section = within(popup).getByRole('region', { name: 'Time block' });
    expect(within(section).getByText('Tue Nov 3, 6pm to 7pm')).toBeVisible();
    expect(await within(section).findByText('Write the report')).toBeVisible();
    expect(within(section).getByRole('button', { name: 'Move to…' })).toBeVisible();
    expect(within(section).getByRole('button', { name: 'Remove from calendar' })).toBeVisible();
    // Still to come and not today, so nothing to start or answer yet.
    expect(within(section).queryByRole('button', { name: /^Start/ })).toBeNull();
    expect(within(section).queryByRole('group', { name: 'How did it go?' })).toBeNull();
    // The section comes first, then the task's own fields.
    expect(section.compareDocumentPosition(within(popup).getByRole('slider', { name: 'Time estimate' })) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.queryByRole('region', { name: 'Draft the summary' })).toBeNull();

    // Esc closes it, and focus goes back to the block, not the page.
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(screen.getByRole('button', { name: /^Draft the summary/ })).toHaveFocus();
  });

  it("a task's block beside another at the same time still opens its own popup", async () => {
    await open({ seed: async (w) => { await planned(w); await w.create('time_block', { task_id: 't2', start: at('18:30', TUE), end: at('19:30', TUE), tz: ZONE }, 'b4'); } });
    const draft = await screen.findByRole('button', { name: /^Draft the summary, Tue Nov 3, 6pm to 7pm/ });
    const fence = screen.getByRole('button', { name: /^Paint the fence, Tue Nov 3, 6:30pm to 7:30pm/ });
    expect(draft.style.left).not.toBe(fence.style.left);
    for (const [el, title, when] of [[fence, 'Paint the fence', 'Tue Nov 3, 6:30pm to 7:30pm'], [draft, 'Draft the summary', 'Tue Nov 3, 6pm to 7pm']] as const) {
      expect(el).toHaveAttribute('aria-haspopup', 'dialog');
      await userEvent.click(el);
      const popup = await screen.findByRole('dialog', { name: title });
      expect(within(within(popup).getByRole('region', { name: 'Time block' })).getByText(when)).toBeVisible();
      await userEvent.keyboard('{Escape}');
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    }
  });

  it("Remove from calendar in a block's popup takes the block off, with Undo, and leaves the task open", async () => {
    const t = await open({ seed: planned });
    await userEvent.click(await screen.findByRole('button', { name: /^Draft the summary/ }));
    const popup = await screen.findByRole('dialog', { name: 'Draft the summary' });
    await userEvent.click(within(popup).getByRole('button', { name: 'Remove from calendar' }));
    expect(await screen.findByText('Removed Draft the summary from the calendar.')).toBeVisible();
    await waitFor(async () => expect((await block('b1')(t))?.cancelled).toBe(true));
    await waitFor(() => expect(within(popup).queryByRole('region', { name: 'Time block' })).toBeNull());
    expect(within(popup).getByRole('button', { name: 'Delete task' })).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(async () => expect((await block('b1')(t))?.cancelled).toBeNull());
  });

  it("Move… in a block's popup moves it to the next free time that day or the next day, as Today's does, each with Undo", async () => {
    const t = await open({ seed: planned });
    await userEvent.click(await screen.findByRole('button', { name: /^Draft the summary/ }));
    const section = within(await screen.findByRole('dialog', { name: 'Draft the summary' })).getByRole('region', { name: 'Time block' });
    await userEvent.click(within(section).getByRole('button', { name: 'Move to…' }));
    const menu = await screen.findByRole('menu', { name: 'Move to' });
    // Quiz night runs to 7:30pm. Tuesday is tomorrow, so the toast says so, and Wednesday goes by its date.
    expect([...menu.querySelectorAll('[role="menuitem"], [role="separator"]')].map((el) => (el.getAttribute('role') === 'separator' ? '-' : el.textContent))).toEqual([
      'Next free time, 7:30pm',
      'Wed Nov 4, 6pm',
      '-',
      'Choose a time…',
    ]);
    await userEvent.click(within(menu).getByRole('menuitem', { name: 'Next free time, 7:30pm' }));
    expect(await screen.findByText('Moved Draft the summary to tomorrow, 7:30pm.')).toBeVisible();
    await waitFor(async () => expect((await block('b1')(t))?.start).toBe(at('19:30', TUE)));
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(async () => expect((await block('b1')(t))?.start).toBe(at('18:00', TUE)));

    await userEvent.click(within(section).getByRole('button', { name: 'Move to…' }));
    await userEvent.click(within(await screen.findByRole('menu', { name: 'Move to' })).getByRole('menuitem', { name: 'Wed Nov 4, 6pm' }));
    expect(await screen.findByText('Moved Draft the summary to Wed Nov 4, 6pm.')).toBeVisible();
    await waitFor(async () => expect((await block('b1')(t))).toMatchObject({ start: at('18:00', WED), end: at('19:00', WED) }));
  });

  it("Move…'s Choose a time in a block's popup moves that block on its own: keys move it, and Move here saves it with Undo", async () => {
    const t = await open({ seed: planned });
    const moving = await chooseTime(/^Draft the summary/);
    expect(screen.getByRole('heading', { name: 'This week' })).toBeVisible();
    expect(screen.getByRole('group', { name: 'Moving Draft the summary' })).toBeVisible();
    // Only the block being moved moves: the rest stay as they are drawn.
    expect(screen.getAllByRole('group', { name: /Arrow keys move it/ })).toEqual([moving]);
    await userEvent.keyboard('{ArrowDown}');
    // Nothing is saved until Move here.
    expect((await block('b1')(t))?.start).toBe(at('18:00', TUE));
    // The bar's Meta, its project then the time, said politely; it never says the block overlaps itself.
    const meta = screen.getByRole('group', { name: 'Moving Draft the summary' }).querySelector('[role="status"]')!;
    await waitFor(() => expect(meta).toHaveTextContent(/^Write the report · Tue Nov 3, 6:15pm to 7:15pm \(1h\)/));
    expect(meta).not.toHaveTextContent(/Overlaps Draft the summary/);
    await userEvent.click(screen.getByRole('button', { name: 'Move here' }));
    await waitFor(async () => expect((await block('b1')(t))?.start).toBe(at('18:15', TUE)));
    expect(screen.queryByRole('group', { name: 'Moving Draft the summary' })).toBeNull();
    // Moved, focus stays on the calendar, on the block.
    await waitFor(() => expect(document.activeElement).toHaveAccessibleName(/^Draft the summary, Tue Nov 3, 6:15pm to 7:15pm/));
    await userEvent.click(await screen.findByRole('button', { name: 'Undo' }));
    await waitFor(async () => expect((await block('b1')(t))?.start).toBe(at('18:00', TUE)));
  });

  it("Cancel, or Esc, goes back to where placing started: the block's popup, on its Move to…", async () => {
    const t = await open({ seed: planned });
    await chooseTime(/^Draft the summary/);
    await userEvent.keyboard('{ArrowDown}');
    await userEvent.click(within(screen.getByRole('group', { name: 'Moving Draft the summary' })).getByRole('button', { name: 'Cancel' }));
    const popup = await screen.findByRole('dialog', { name: /Draft the summary/ });
    await waitFor(() => expect(within(popup).getByRole('button', { name: 'Move to…' })).toHaveFocus());
    expect((await block('b1')(t))?.start).toBe(at('18:00', TUE));

    await userEvent.click(within(popup).getByRole('button', { name: 'Move to…' }));
    await userEvent.click(within(await screen.findByRole('menu', { name: 'Move to' })).getByRole('menuitem', { name: 'Choose a time…' }));
    await screen.findByRole('group', { name: 'Moving Draft the summary' });
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('group', { name: 'Moving Draft the summary' })).toBeNull());
    await waitFor(() => expect(within(screen.getByRole('dialog', { name: /Draft the summary/ })).getByRole('button', { name: 'Move to…' })).toHaveFocus());
  });

  it("a block's quick menu, as Today's: a right-click or Shift-F10 opens it, and its choices act on the block", async () => {
    const t = await open({ seed: planned });
    const b = await screen.findByRole('button', { name: /^Draft the summary, Tue Nov 3, 6pm to 7pm/ });
    fireEvent.contextMenu(b);
    const menu = await screen.findByRole('menu', { name: 'Draft the summary' });
    expect(within(menu).getAllByRole('menuitem').map((m) => m.textContent)).toEqual(expect.arrayContaining(['Start now', 'Open', 'Remove from calendar']));
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(b).toHaveFocus());
    b.focus();
    await userEvent.keyboard('{Shift>}{F10}{/Shift}');
    await userEvent.click(within(await screen.findByRole('menu', { name: 'Draft the summary' })).getByRole('menuitem', { name: 'Remove from calendar' }));
    await waitFor(async () => expect((await block('b1')(t))?.cancelled).toBe(true));
  });

  it('Cancel leaves a block being moved where it was', async () => {
    const t = await open({ seed: planned });
    await chooseTime(/^Draft the summary/);
    await userEvent.keyboard('{ArrowDown}');
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(await screen.findByRole('button', { name: /^Draft the summary, Tue Nov 3, 6pm to 7pm/ })).toBeVisible();
    expect((await block('b1')(t))?.start).toBe(at('18:00', TUE));
  });

  it("a practice's session opens its own popup, with the block's section", async () => {
    await open({ seed: planned });
    await userEvent.click(await screen.findByRole('button', { name: /^Piano practice, Wed Nov 4/ }));
    const practice = await screen.findByRole('dialog', { name: 'Piano practice' });
    expect(within(practice).getByRole('region', { name: 'Time block' })).toBeVisible();
    await userEvent.click(within(practice).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('a practice moved asks whether to keep it, and Yes changes the practice', async () => {
    const t = await open({ seed: planned });
    await chooseTime(/^Piano practice, Wed Nov 4/);
    await userEvent.keyboard('{ArrowDown}');
    await userEvent.keyboard('{Enter}');
    const ask = await screen.findByRole('group', { name: 'Use 7:15am in future weeks too?' });
    expect(ask).toHaveAccessibleDescription('Piano practice moved to Wed, 7:15am.');
    expect(await within(ask).findByRole('status')).toHaveTextContent('Piano practice moved to Wed, 7:15am. Use 7:15am in future weeks too?');
    expect(within(ask).getAllByRole('button').map((b) => b.textContent)).toEqual(['No, just this week', 'Yes, on Wednesdays', 'Yes, every day']);
    await userEvent.click(within(ask).getByRole('button', { name: 'Yes, every day' }));
    await waitFor(async () => expect((await getRecord(t.db, 'practice', 'pr'))?.preferred_times).toEqual([7 * 60 + 15]));
    // Set to a time now, its days still ahead land at it, in the same Undo.
    expect(await screen.findByText('Changed Piano practice to 7:15am every day and placed 5 sessions at their set times.')).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(async () => expect((await getRecord(t.db, 'practice', 'pr'))?.preferred_times).toBeNull());
    expect((await getRecord(t.db, 'time_block', 'session:pr:2026-11-05'))?.cancelled).toBe(true);
  });

  it('Yes to a new time moves the other sessions at the old set time, as editing the practice does', async () => {
    const t = await open({
      seed: async (w) => {
        await planned(w);
        await w.set('practice', 'pr', { days: [2, 3, 4], preferred_times: [7 * 60] });
        for (const d of ['2026-11-05', '2026-11-06']) await w.create('time_block', { practice_id: 'pr', start: at('07:00', d), end: at('07:30', d), tz: ZONE }, `session:pr:${d}`);
      },
    });
    await chooseTime(/^Piano practice, Wed/);
    await userEvent.keyboard('{ArrowDown}');
    await userEvent.keyboard('{Enter}');
    const ask = await screen.findByRole('group', { name: 'Use 7:15am in future weeks too?' });
    await userEvent.click(within(ask).getByRole('button', { name: 'Yes, on Wednesdays, Thursdays and Fridays' }));
    expect(await screen.findByText('Changed Piano practice to 7:15am on Wednesdays, Thursdays and Fridays and moved 2 sessions to 7:15am.')).toBeVisible();
    expect((await getRecord(t.db, 'time_block', 'session:pr:2026-11-06'))?.start).toBe(at('07:15', '2026-11-06'));
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(async () => expect((await getRecord(t.db, 'time_block', 'session:pr:2026-11-06'))?.start).toBe(at('07:00', '2026-11-06')));
  });

  it('a practice moved to another day stays the session of its own day, for this week only, and a day with one refuses it', async () => {
    const t = await open({
      seed: async (w) => {
        await planned(w);
        await w.create('time_block', { practice_id: 'pr', start: at('07:00', '2026-11-05'), end: at('07:30', '2026-11-05'), tz: ZONE }, 'session:pr:2026-11-05');
      },
    });
    // Wednesday's session onto Thursday, which has one: refused, and nothing moves.
    await chooseTime(/^Piano practice, Wed/);
    await userEvent.keyboard('{ArrowRight}');
    await userEvent.keyboard('{Enter}');
    expect(await screen.findByText("Couldn't place Piano practice: it's already on Thursday.")).toBeVisible();
    expect((await block('b2')(t))?.start).toBe(at('07:00', WED));
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    // Thursday's onto Friday: moved this week only, no question, and Thursday doesn't come back to To schedule.
    await chooseTime(/^Piano practice, Thu/);
    await userEvent.keyboard('{ArrowRight}');
    await userEvent.keyboard('{Enter}');
    expect(await screen.findByText("Moved Thursday's Piano practice to Fri, 7am, this week only.")).toBeVisible();
    expect(screen.queryByRole('group', { name: /future weeks/ })).toBeNull();
    expect((await getRecord(t.db, 'time_block', 'session:pr:2026-11-05'))?.start).toBe(at('07:00', '2026-11-06'));
    expect(screen.queryByRole('button', { name: /^Piano practice, (Practice, 30 minutes|30m.*, Practice) on Thursday/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /^Piano practice, (Practice, 30 minutes|30m.*, Practice) on Friday/ })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(async () => expect((await getRecord(t.db, 'time_block', 'session:pr:2026-11-05'))?.start).toBe(at('07:00', '2026-11-05')));
  });

  it('adds a task: no suggestion falls on a day Shift days kept free', async () => {
    const kept = ['2026-11-02', '2026-11-03', '2026-11-04', '2026-11-05'];
    await open({ seed: (w) => w.create('week_plan', { week_start: MON, finished_at: at('08:00'), kept_free_days: kept }, weekPlanId(MON)), params: { place: 't2' } });
    expect(await screen.findByRole('group', { name: /^Paint the fence, (Fri|Sat|Sun) Nov [678], .*Enter places it\.$/ })).toBeVisible();
    const suggested = screen.getAllByRole('button', { name: /^Suggested .*: use this time$/ });
    expect(suggested.length).toBeGreaterThan(0);
    for (const s of suggested) expect(s.getAttribute('aria-label')).toMatch(/(Fri|Sat|Sun)/);
  });

  it('a block gone by says how it went, and is struck through only when done', async () => {
    await open({ seed: morning });
    const named = (name: string) => screen.findByRole('button', { name });
    expect(await named('Sketch the outline, Mon Nov 2, 9am to 10am, Project. Done.')).toHaveClass('s-done');
    const not = await named('Not done, Read the notes, Mon Nov 2, 10am to 11am, Project.');
    expect(not).toHaveClass('s-notdone');
    expect(not).not.toHaveClass('s-done');
    expect(within(not).getByText('Not done')).toBeVisible();
    const partly = await named('Partly, Email the editor, Mon Nov 2, 11am to 12pm, Project.');
    expect(partly).toHaveClass('s-partly');
    expect(partly).not.toHaveClass('s-done');
    expect(within(partly).getByText('Partly')).toBeVisible();
    // One with no answer yet is dashed, with an empty ring.
    const unanswered = await named('Paint the fence, Mon Nov 2, 7:30am to 8:30am, One off.');
    expect(unanswered).toHaveClass('s-goneby');
    expect(unanswered).not.toHaveClass('s-done');
  });

  it("marks the current time across today's column only", async () => {
    await open();
    const container = document.body;
    const line = await screen.findByRole('img', { name: /^Now, \d/ });
    expect(container.querySelectorAll('.nowline')).toHaveLength(1);
    expect(container.querySelectorAll('.colbody')[0]).toContainElement(line);
    // 2pm is 8 hours after 6am, at 26px an hour.
    expect(line).toHaveStyle({ top: `${8 * 32}px` });
    await userEvent.click(screen.getByRole('button', { name: 'Next week' }));
    expect(await screen.findByText('Nov 9 to 15')).toBeVisible();
    expect(container.querySelectorAll('.nowline')).toHaveLength(0);
  });

  it('Find a time from Today opens this week with that task ready to place, with other suggestions, until Place here', async () => {
    const t = await open({ params: { place: 't1' } });
    expect(await screen.findByRole('heading', { name: 'This week' })).toBeVisible();
    const draft = await screen.findByRole('group', { name: /^Draft the summary, .*Enter places it\.$/ });
    expect(draft).toHaveClass('evdraft');
    expect(screen.getAllByRole('button', { name: /^Suggested .*: use this time$/ }).length).toBeGreaterThan(0);
    expect(screen.getByRole('group', { name: 'Placing Draft the summary' })).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: 'Place here' }));
    expect(await screen.findByText('Placed Draft the summary on Thu Nov 5, 5pm.')).toBeVisible();
    await waitFor(async () => expect((await listRecords(t.db, 'time_block')).filter((b) => b.task_id === 't1')).toHaveLength(2));
    expect(screen.queryByRole('group', { name: 'Placing Draft the summary' })).toBeNull();
  });

  it("Choose a time on a block from Today opens this week with that block to move", async () => {
    const t = await open({ seed: planned, params: { move: 'b1' } });
    const moving = await screen.findByRole('group', { name: /^Draft the summary, Tue Nov 3, 6pm to 7pm, .*Enter places it\.$/ });
    await waitFor(() => expect(moving).toHaveFocus());
    await userEvent.keyboard('{ArrowRight}');
    await userEvent.keyboard('{Enter}');
    await waitFor(async () => expect((await block('b1')(t))?.start).toBe(at('18:00', WED)));
  });
});

// The tasks given a day with no time (core/dayList.ts), on the band above each day: day tasks' proposal, PR 8.
describe("Week's band", () => {
  const THU = '2026-11-05';
  const FRI = '2026-11-06';
  const pointAt = (el: () => Element | null) => Object.defineProperty(document, 'elementFromPoint', { value: () => el(), configurable: true });
  const drag = (el: Element, to: { x: number; y: number }) => {
    holdDown(el, { clientX: 10, clientY: 10 });
    fireEvent.pointerMove(window, { clientX: to.x, clientY: to.y });
    fireEvent.pointerUp(window, { clientX: to.x, clientY: to.y });
  };
  const band = (date: string) => document.querySelector<HTMLElement>(`[data-band-date="${date}"]`)!;
  afterEach(() => Reflect.deleteProperty(document, 'elementFromPoint'));
  const days = async (w: Writer) => {
    await planned(w);
    await w.create('task', { kind: 'one_off', title: 'Renew the passport', estimate_min: 30, schedule: { type: 'once', from: WED, to: FRI }, next_due: WED }, 'run');
    await w.create('task', { kind: 'project', project_id: 'p', title: 'Email Sam the figures', estimate_min: 15, schedule: { type: 'once', from: TUE }, next_due: TUE }, 'email');
    await w.create('task', { kind: 'inbox', title: 'Pick up the parcel', schedule: { type: 'once', from: WED }, next_due: WED }, 'parcel');
    await w.create('task', { kind: 'one_off', title: 'Pay the gas bill', schedule: { type: 'once', from: FRI }, next_due: FRI, deadline: true }, 'gas');
    await setWeekPick(w, MON, 'email', 15);
  };

  it('every kind given a day waits on its band with its circle, a run across its days, and leaves To schedule', async () => {
    await open({ seed: days });
    expect(await screen.findByRole('button', { name: 'Renew the passport, One off, any day Wednesday to Friday' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Email Sam the figures, Project, 15 minutes' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Pick up the parcel, Inbox' })).toBeVisible();
    const gas = screen.getByRole('button', { name: 'Pay the gas bill, One off, due Friday' });
    expect(within(gas.parentElement!).getByText('Due')).toBeVisible();
    for (const title of ['Renew the passport', 'Email Sam the figures', 'Pick up the parcel', 'Pay the gas bill']) {
      expect(screen.getByRole('checkbox', { name: `${title} done` })).not.toBeChecked();
    }
    // One chip from Wednesday, with its words on Thursday and Friday for a screen reader.
    expect(within(band(WED)).getByRole('checkbox', { name: 'Renew the passport done' })).toBeVisible();
    expect(within(band(THU)).getByText('Renew the passport, any day Wednesday to Friday')).toHaveClass('sr');
    expect(within(band(FRI)).getByText('Renew the passport, any day Wednesday to Friday')).toHaveClass('sr');
    expect(within(band(TUE)).getByRole('checkbox', { name: 'Email Sam the figures done' })).toBeVisible();
    // A picked task with a day is on its band, not in To schedule.
    const lane = screen.getByRole('region', { name: 'To schedule' });
    expect(within(lane).queryByRole('button', { name: /^Email Sam the figures/ })).toBeNull();
    expect(within(lane).queryByRole('button', { name: /^Renew the passport/ })).toBeNull();
  });

  it("a time range is a rail across its hours in its day's column, with its circle and its full name on hover", async () => {
    await open({
      seed: async (w) => {
        await planned(w);
        await w.create('task', { kind: 'inbox', title: 'Pick up the parcel', schedule: { type: 'once', from: WED }, next_due: WED, between_from: 15 * 60, between_to: 17 * 60 }, 'parcel');
      },
    });
    const row = await waitFor(() => {
      const found = document.querySelector<HTMLElement>(`[data-drop-date="${WED}"] .rngrow.narrow`);
      expect(found).not.toBeNull();
      return found!;
    });
    const wed = row.closest<HTMLElement>('[data-drop-date]')!;
    expect(within(row).getByRole('checkbox', { name: 'Pick up the parcel done' })).toBeVisible();
    expect(within(row).getByRole('button', { name: 'Pick up the parcel, Inbox, between 3pm and 5pm' })).toHaveAttribute('data-tip', 'Pick up the parcel');
    // 32px an hour from 6am: 3pm is 288px down, two hours 64px.
    const rail = wed.querySelector<HTMLElement>('.rngrail.k-inbox')!;
    expect([rail.style.top, rail.style.height]).toEqual(['288px', '64px']);
  });

  it('a circle ticks the task done where it is, with Undo', async () => {
    const t = await open({ seed: days });
    await userEvent.click(await screen.findByRole('checkbox', { name: 'Renew the passport done' }));
    expect(await screen.findByText('Marked Renew the passport done.')).toBeVisible();
    await waitFor(async () => expect((await getRecord(t.db, 'task', 'run'))?.done_at).toBeTruthy());
    await waitFor(() => expect(screen.queryByRole('checkbox', { name: 'Renew the passport done' })).toBeNull());
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    expect(await screen.findByRole('checkbox', { name: 'Renew the passport done' })).not.toBeChecked();
    expect((await getRecord(t.db, 'task', 'run'))?.done_at).toBeFalsy();
  });

  it('shows a task only on its own days: a plan gone by is missed there, and a deadline is Due on its day only', async () => {
    await open({ seed: days, now: '2026-11-04T18:00:00Z' });
    expect(await screen.findByRole('button', { name: 'Email Sam the figures, Project, 15 minutes, missed' })).toBeVisible();
    expect(within(band(TUE)).getByRole('checkbox', { name: 'Email Sam the figures done' }).closest('.dlchip')).toHaveClass('goneby');
    expect(within(band(WED)).queryByRole('checkbox', { name: 'Email Sam the figures done' })).toBeNull();
    expect(within(band(WED)).queryByRole('checkbox', { name: 'Pay the gas bill done' })).toBeNull();
    expect(within(band(FRI)).getByRole('checkbox', { name: 'Pay the gas bill done' })).toBeVisible();
  });

  it('a day with more than three rows shows two, then "N more", which opens its whole list', async () => {
    // Thursday's practice session waits on the first row, then Errand 1; the other four are under "4 more".
    await open({
      seed: async (w) => {
        await planned(w);
        for (const n of [1, 2, 3, 4, 5]) await w.create('task', { kind: 'one_off', title: `Errand ${n}`, schedule: { type: 'once', from: THU }, next_due: THU }, `e${n}`);
      },
    });
    const more = await screen.findByRole('button', { name: '4 more on Thursday' });
    expect(within(band(THU)).getAllByRole('checkbox', { name: /^Errand/ }).map((c) => c.getAttribute('aria-label'))).toEqual(['Errand 1 done']);
    expect(within(band(THU)).getByRole('button', { name: /^Piano practice/ })).toBeVisible();
    await userEvent.click(more);
    const sheet = await screen.findByRole('dialog', { name: 'For Thu' });
    expect(within(sheet).getAllByRole('checkbox')).toHaveLength(5);
    await userEvent.click(within(sheet).getByRole('checkbox', { name: 'Errand 5 done' }));
    expect(await screen.findByText('Marked Errand 5 done.')).toBeVisible();
  });

  it("a To schedule card let go over a day's band is given that day, with Undo", async () => {
    const t = await open({
      seed: async (w) => {
        await planned(w);
        await w.create('task', { kind: 'project', project_id: 'p', title: 'Read the chapter notes', estimate_min: 45 }, 'notes');
        await setWeekPick(w, MON, 'notes', 45);
      },
    });
    const card = await screen.findByRole('button', { name: 'Read the chapter notes, 45m, Project, to schedule' });
    pointAt(() => band(FRI));
    drag(card, { x: 50, y: 20 });
    expect(await screen.findByText('Moved Read the chapter notes to Friday, no set time.')).toBeVisible();
    expect((await getRecord(t.db, 'task', 'notes'))?.schedule).toEqual({ type: 'once', from: FRI, to: null });
    expect(await within(band(FRI)).findByRole('checkbox', { name: 'Read the chapter notes done' })).toBeVisible();
    expect(screen.queryByRole('button', { name: /^Read the chapter notes, 45m, Project, to schedule/ })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(async () => expect((await getRecord(t.db, 'task', 'notes'))?.schedule ?? null).toBeNull());
  });

  it("a chip dragged onto a day's hours is placed there", async () => {
    const t = await open({ seed: days });
    const chip = (await screen.findByRole('checkbox', { name: 'Renew the passport done' })).closest('.dlchip')!;
    // Thursday's 6am to 11pm drawn 442px tall from y 100, 26px an hour, so y 152 is 8am.
    const thu = document.querySelector('[data-drop-date="2026-11-05"]')!;
    vi.spyOn(thu, 'getBoundingClientRect').mockReturnValue({ width: 100, height: 442, top: 100, left: 0, right: 100, bottom: 542, x: 0, y: 100, toJSON: () => ({}) });
    pointAt(() => thu);
    drag(chip, { x: 50, y: 152 });
    expect(await screen.findByText('Placed Renew the passport on Thu Nov 5, 8am.')).toBeVisible();
    expect((await listRecords(t.db, 'time_block')).filter((b) => b.task_id === 'run').map((b) => b.start)).toEqual([at('08:00', THU)]);
    await waitFor(() => expect(screen.queryByRole('checkbox', { name: 'Renew the passport done' })).toBeNull());
  });
});

describe('To schedule on Week', () => {
  // Draft the summary is picked for 3h with 1h on Tuesday, so 2h waits; Piano practice has only Wednesday's session.
  const picks = async (w: Writer) => {
    await planned(w);
    await setWeekPick(w, MON, 't1', 180);
  };
  const live = async (t: { db: Parameters<typeof listRecords>[0] }, match: (b: { task_id?: string | null; practice_id?: string | null }) => boolean) =>
    (await listRecords(t.db, 'time_block')).filter((b) => match(b) && !b.cancelled);
  // jsdom has no layout, so the point under the pointer is whatever the test says.
  const pointAt = (el: () => Element | null) => Object.defineProperty(document, 'elementFromPoint', { value: () => el(), configurable: true });
  const rect = (el: Element, height: number, top = 0) =>
    vi.spyOn(el, 'getBoundingClientRect').mockReturnValue({ width: 100, height, top, left: 0, right: 100, bottom: top + height, x: 0, y: top, toJSON: () => ({}) });
  // Held first, as a card or block lifts to drag only after a hold.
  const drag = (el: Element, to: { x: number; y: number }) => {
    holdDown(el, { clientX: 10, clientY: 10 });
    fireEvent.pointerMove(window, { clientX: to.x, clientY: to.y });
    fireEvent.pointerUp(window, { clientX: to.x, clientY: to.y });
  };
  afterEach(() => Reflect.deleteProperty(document, 'elementFromPoint'));

  it('lists picked work less what is placed, and practices short of their target, with a count', async () => {
    await open({ seed: picks });
    const lane = await screen.findByRole('region', { name: 'To schedule' });
    // Piano practice counts a session for each day still without one: Monday, Tuesday, and Thursday to Sunday.
    expect(within(lane).getByText('7 · 5h')).toBeVisible();
    expect(within(lane).getByRole('button', { name: 'Draft the summary, 2h of 3h left, Project, to schedule' })).toBeVisible();
    for (const day of ['Monday', 'Tuesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']) {
      expect(screen.getByRole('button', { name: `Piano practice, Practice, 30 minutes on ${day}, to schedule` })).toBeVisible();
    }
    expect(screen.queryByRole('button', { name: /^Piano practice, (Practice, 30 minutes|30m.*, Practice) on Wednesday/ })).toBeNull();
  });

  it("leads this week's lane with work that didn't get done, saying why, and leaves it off next week's", async () => {
    await open({
      seed: async (w) => {
        await picks(w);
        await w.create('task', { kind: 'one_off', title: 'Book the gas check', estimate_min: 30 }, 't3');
        await w.create('time_block', { task_id: 't3', start: at('10:00', '2026-10-30'), end: at('10:30', '2026-10-30'), tz: ZONE }, 'old');
        await w.create('block_outcome', { result: 'not', answered_at: at('09:00') }, outcomeId('old'));
      },
    });
    const lane = await screen.findByRole('region', { name: 'To schedule' });
    expect(within(lane).getByText('8 · 5h 30m')).toBeVisible();
    expect(within(lane).getAllByRole('button', { name: /, to schedule$/ })[0]).toHaveAccessibleName('Book the gas check, 30m, Not done Oct 30, One off, to schedule');
    await userEvent.click(screen.getByRole('button', { name: 'Next week' }));
    await waitFor(() => expect(screen.queryByRole('button', { name: /^Book the gas check, / })).toBeNull());
  });

  it('a card offers suggested times; one places it, it leaves the list, and Undo brings it back', async () => {
    const t = await open({ seed: picks });
    await userEvent.click(await screen.findByRole('button', { name: /^Draft the summary, 2h of 3h left, Project/ }));
    const panel = screen.getByRole('group', { name: 'Draft the summary' });
    const times = within(within(panel).getByRole('group', { name: 'Suggested times for Draft the summary' })).getAllByRole('button');
    expect(times[0]).toHaveAccessibleName(times[0]!.textContent!);
    // Each says its day and time, with no number before it.
    for (const time of times) expect(time).toHaveAccessibleName(/^(Mon|Tue|Wed|Thu|Fri|Sat|Sun), \d/);
    expect(times).toHaveLength(3);
    expect(screen.getAllByRole('button', { name: /^Suggested .*: use this time$/ })).toHaveLength(3);
    await userEvent.click(times[0]!);
    await waitFor(async () => expect(await live(t, (b) => b.task_id === 't1')).toHaveLength(2));
    await waitFor(() => expect(screen.queryByRole('button', { name: /^Draft the summary, .*, Project, to schedule$/ })).toBeNull());
    expect(screen.getByText('6 · 3h')).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    expect(await screen.findByRole('button', { name: /^Draft the summary, 2h of 3h left, Project/ })).toBeVisible();
  });

  it('a card dragged onto a day is placed where it is let go', async () => {
    const t = await open({ seed: picks });
    const card = await screen.findByRole('button', { name: 'Piano practice, Practice, 30 minutes on Thursday, to schedule' });
    // Thursday's 6am to 11pm drawn 442px tall from y 100, 26px an hour, so y 152 is 8am.
    const thu = document.querySelector('[data-drop-date="2026-11-05"]')!;
    rect(thu, 442, 100);
    pointAt(() => thu);
    drag(card, { x: 50, y: 152 });
    await waitFor(async () => expect((await live(t, (b) => b.practice_id === 'pr')).map((b) => b.start).sort()).toEqual([at('07:00', WED), at('08:00', '2026-11-05')]));
    await waitFor(() => expect(screen.queryByRole('button', { name: /^Piano practice, (Practice, 30 minutes|30m.*, Practice) on Thursday/ })).toBeNull());
    expect(await getRecord(t.db, 'time_block', 'session:pr:2026-11-05')).toMatchObject({ practice_id: 'pr' });
  });

  it('a set day waiting because its set time is taken says so on its card, and one with its time free says its usual time', async () => {
    const seed = async (w: Writer) => (await picks(w), w.set('practice', 'pr', { preferred_times: [18 * 60 + 30] }));
    await open({ seed });
    // Tuesday's 6:30pm is under Quiz night. On desktop it waits above Tuesday, with the warning.
    const tue = await screen.findByRole('button', { name: 'Piano practice, Practice, 30 minutes on Tuesday, 6:30 PM is taken, to schedule' });
    expect(tue.querySelector('[data-icon="warning"]')).not.toBeNull();
    expect(screen.getByRole('button', { name: 'Piano practice, Practice, 30 minutes on Thursday around 6:30 PM, to schedule' }).querySelector('[data-icon="warning"]')).toBeNull();
    await userEvent.click(tue);
    expect(within(screen.getByRole('group', { name: 'Piano practice' })).getByText('6:30pm is taken by Quiz night, so 7:30pm')).toBeVisible();
    cleanup();

    // On phone, where Week is Today's, Tuesday's card in the strip footer's sheet says so in words.
    await renderScreen('today', { zone: ZONE, layout: 'phone', seed: async (w) => (await week(w), await seed(w)) });
    const day = async (name: RegExp) => {
      await userEvent.click(within(await screen.findByRole('group', { name: 'Choose a day' }, { timeout: 5000 })).getByRole('button', { name }));
      await userEvent.click(await screen.findByRole('button', { name: /^\d+ (today|this week|next week)/ }));
      return screen.findByRole('dialog', { name: 'To schedule' });
    };
    let sheet = await day(/^Tue/);
    const card = within(sheet).getByRole('button', { name: 'Piano practice, Tue, 6:30pm is taken, Practice, 30m, to schedule' });
    expect(within(card).getByText('Tue · 6:30pm is taken')).toBeVisible();
    await userEvent.click(within(sheet).getByRole('button', { name: 'Close' }));
    sheet = await day(/^Thu/);
    const thu = within(sheet).getByRole('button', { name: 'Piano practice, 30m, usually 6:30pm, Practice on Thursday, to schedule' });
    expect(within(thu).getByText('30m · usually 6:30pm')).toBeVisible();
  });

  it('a day away has no set-day session waiting', async () => {
    await open({ seed: async (w) => (await picks(w), w.create('away_period', { start: '2026-11-05', end: '2026-11-06' })) });
    await screen.findByRole('button', { name: /^Piano practice, Practice, 30 minutes on Tuesday/ });
    expect(screen.queryByRole('button', { name: /^Piano practice, (Practice, 30 minutes|30m.*, Practice) on (Thursday|Friday)/ })).toBeNull();
    expect(screen.getByRole('button', { name: /^Piano practice, Practice, 30 minutes on Saturday/ })).toBeVisible();
  });

  it('Skip Thursday skips that one session this week, with Undo, and a suggestion says why it moved', async () => {
    const t = await open({ seed: async (w) => (await picks(w), w.set('practice', 'pr', { preferred_times: [18 * 60 + 30] })) });
    await userEvent.click(await screen.findByRole('button', { name: 'Piano practice, Practice, 30 minutes on Tuesday, 6:30 PM is taken, to schedule' }));
    // Tuesday's 6:30pm is under Quiz night and the summary's block, so it moves.
    const panel = screen.getByRole('group', { name: 'Piano practice' });
    expect(within(panel).getByText('6:30pm is taken by Quiz night, so 7:30pm')).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: 'Piano practice, Practice, 30 minutes on Thursday around 6:30 PM, to schedule' }));
    await userEvent.click(within(screen.getByRole('group', { name: 'Piano practice' })).getByRole('button', { name: 'Skip Thursday' }));
    expect(await screen.findByText('Skipped Piano practice on Thursday this week.')).toBeVisible();
    expect((await getRecord(t.db, 'week_plan', weekPlanId(MON)))?.skipped_sessions).toEqual(['pr:2026-11-05']);
    expect(screen.queryByRole('button', { name: /^Piano practice, (Practice, 30 minutes|30m.*, Practice) on Thursday/ })).toBeNull();
    expect(screen.getByRole('button', { name: /^Piano practice, Practice, 30 minutes on Friday/ })).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    expect(await screen.findByRole('button', { name: /^Piano practice, Practice, 30 minutes on Thursday/ })).toBeVisible();
  });

  it('a count waits above the week as sessions still to place, and a drop on a day with one is refused', async () => {
    const t = await open({ seed: async (w) => (await picks(w), w.set('practice', 'pr', { per: 'week', target_min: 90, sessions: 3 })) });
    const card = await screen.findByRole('button', { name: 'Piano practice, 2 more this week, 30m each, Practice, to schedule' });
    expect(within(screen.getByRole('region', { name: 'To schedule' })).getByText('3 · 3h')).toBeVisible();
    const wed = document.querySelector('[data-drop-date="2026-11-04"]')!;
    rect(wed, 442, 100);
    pointAt(() => wed);
    drag(card, { x: 50, y: 360 });
    expect(await screen.findByText("Couldn't place Piano practice: it's already on Wednesday.")).toBeVisible();
    expect(await live(t, (b) => b.practice_id === 'pr')).toHaveLength(1);
  });

  it('Remove from this week takes a pick out, and a practice is skipped this week', async () => {
    const t = await open({ seed: picks });
    await userEvent.click(await screen.findByRole('button', { name: /^Draft the summary, .*, Project, to schedule$/ }));
    await userEvent.click(within(screen.getByRole('group', { name: 'Draft the summary' })).getByRole('button', { name: 'Remove from this week' }));
    await waitFor(async () => expect((await getRecord(t.db, 'week_pick', weekPickId(MON, 't1')))?.deleted_at).toBeTruthy());
    await userEvent.click(await screen.findByRole('button', { name: /^Piano practice, Practice, 30 minutes on Thursday/ }));
    await userEvent.click(within(screen.getByRole('group', { name: 'Piano practice' })).getByRole('button', { name: 'Remove from this week' }));
    expect(await screen.findByText('Everything this week is on the calendar.')).toBeVisible();
    expect((await getRecord(t.db, 'week_plan', weekPlanId(MON)))?.skipped_practices).toEqual(['pr']);
    // Wednesday's session was still to come, so it went with it.
    expect((await block('b2')(t))?.deleted_at).toBeTruthy();

    // Each is a step in the undo history, newest first, as Cmd+Z will take them after their toasts have gone.
    expect(t.history.next().undo).toBe('Remove from this week');
    expect((await t.history.undo()).kind).toBe('done');
    expect((await getRecord(t.db, 'week_plan', weekPlanId(MON)))?.skipped_practices ?? []).toEqual([]);
    expect((await block('b2')(t))?.deleted_at).toBeFalsy();
    expect((await t.history.undo()).kind).toBe('done');
    expect((await getRecord(t.db, 'week_pick', weekPickId(MON, 't1')))?.deleted_at).toBeFalsy();
  });

  it("Choose a time on a practice's card puts its session on the calendar to place by hand", async () => {
    const t = await open({ seed: picks });
    await userEvent.click(await screen.findByRole('button', { name: 'Piano practice, Practice, 30 minutes on Monday, to schedule' }));
    const panel = screen.getByRole('group', { name: 'Piano practice' });
    await userEvent.click(within(panel).getByRole('button', { name: 'Choose a time' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Place here' }));
    await waitFor(async () => expect((await block('session:pr:2026-11-02')(t))?.deleted_at).toBeFalsy());
    expect(await block('session:pr:2026-11-02')(t)).toBeTruthy();
  });

  it("Choose a time from Today places a set day's session by hand, for its own day", async () => {
    const close = vi.fn();
    const t = await open({ seed: picks, params: { place: 'pr:2026-11-05' }, close });
    expect(await screen.findByRole('group', { name: 'Placing Piano practice' })).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: 'Place here' }));
    await waitFor(async () => expect(await block('session:pr:2026-11-05')(t)).toBeTruthy());
    expect(await live(t, (b) => b.practice_id === 'pr')).toHaveLength(2);
    expect(close).not.toHaveBeenCalled();
  });

});

describe('Since you planned, on desktop Week', () => {
  // Monday's 7:30 block of Paint the fence ended unanswered. An Inbox item from before the plan, and one from after.
  const since = async (w: Writer) => {
    await planned(w);
    await w.create('task', { kind: 'inbox', title: 'Buy stamps' }, 'old-inbox-item');
    await w.create('task', { kind: 'inbox', title: 'Call the plumber' });
  };

  it("To schedule's row starts with what changed since the week was planned, each count with Answer or Process", async () => {
    const t = await open({ seed: since });
    const used = await screen.findByRole('region', { name: 'To schedule' });
    expect(await within(used).findByText('Since you planned, Mon Nov 2:')).toBeVisible();
    expect(within(used).getByText('1 block to answer')).toBeVisible();
    expect(within(used).getByText('1 new in the Inbox')).toBeVisible();
    // Quiet, since each opens something first.
    expect(within(used).getByRole('button', { name: 'Answer 1 block' })).toHaveClass('plain');
    await userEvent.click(within(used).getByRole('button', { name: 'Answer 1 block' }));
    expect(await screen.findByRole('dialog', { name: '1 block to answer' })).toBeVisible();
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog', { name: '1 block to answer' })).toBeNull());
    await userEvent.click(within(used).getByRole('button', { name: 'Process 1 new' }));
    const id = (await listRecords(t.db, 'task')).find((x) => x.title === 'Call the plumber')!.id;
    await waitFor(() => expect(t.nav().overlay).toEqual({ area: 'process', params: { item: id } }));
  });

  it('says only the counts above zero, and nothing on next week', async () => {
    await open({
      seed: async (w) => {
        await since(w);
        await w.create('block_outcome', { result: 'done', answered_at: at('09:00') }, outcomeId('b3'));
      },
    });
    const used = await screen.findByRole('region', { name: 'To schedule' });
    expect(await within(used).findByText('1 new in the Inbox')).toBeVisible();
    expect(within(used).queryByText(/to answer/)).toBeNull();
    expect(within(used).queryByRole('button', { name: /^Answer/ })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Next week' }));
    await waitFor(() => expect(screen.queryByText(/^Since you planned/)).toBeNull());
  });
});

describe('an Inbox item’s block on Week, on desktop', () => {
  it('has no kind’s colour yet: Planning’s wash, a dashed edge, the inbox icon and the word Inbox, and it opens the item', async () => {
    await open({
      seed: async (w) => {
        await planned(w);
        await w.create('task', { kind: 'inbox', title: 'Book dentist' }, 'i1');
        await w.create('time_block', { task_id: 'i1', start: at('17:45'), end: at('18:45'), tz: ZONE }, 'bi');
      },
    });
    const el = await screen.findByRole('button', { name: 'Book dentist, Mon Nov 2, 5:45pm to 6:45pm, Inbox.' });
    expect(el).toHaveClass('blk', 'k-inbox', 's-planned');
    expect(el.querySelector('svg[data-icon="inbox"]')).not.toBeNull();
    expect(el).toHaveAttribute('aria-haspopup', 'dialog');
    await userEvent.click(el);
    expect(await screen.findByRole('dialog', { name: 'Book dentist' })).toBeVisible();
  });
});

describe('placing planning from Choose another time, on desktop', () => {
  // Friday Nov 6 at 10am, the week planned: next week's planning task waits for a time, and Choose another time in
  // its sheet brought it here, 45 minutes long, waiting at 6pm today.
  const FRI = '2026-11-06';
  const PLAN = 'planning:week:2026-11-09';
  const later: PlanningPlace = { for: '2026-11-09', minutes: 45, at: { date: FRI, start: 18 * 60, end: 18 * 60 + 45 } };
  const placing = (place: PlanningPlace = later, close = vi.fn()) =>
    open({
      now: at('10:00', FRI),
      params: placePlanningParams(place),
      close,
      seed: async (w) => {
        await planned(w);
        await w.create('task', { kind: 'planning', title: 'Plan the week of Nov 9', plans: ['week:2026-11-09'], estimate_min: 30 }, PLAN);
      },
    });
  const handle = (title = 'Plan the week of Nov 9') => screen.findByRole('group', { name: new RegExp(`^${title}, .*Enter places it\\.$`) });
  const blocksOf = async (t: { db: Parameters<typeof listRecords>[0] }, id = PLAN) => (await listRecords(t.db, 'time_block')).filter((b) => b.task_id === id && !b.deleted_at);

  it('waits at its best time beside the rest of the week, with focus on it; keys move it, and Place here schedules it with Undo', async () => {
    const close = vi.fn();
    const t = await placing(later, close);
    expect(await handle()).toHaveFocus();
    expect(screen.getByText('Plan the week of Nov 9')).toBeVisible();
    // Nothing else changes while it's placed.
    expect(screen.queryByRole('button', { name: "Change this week's plan" })).toBeNull();
    await userEvent.keyboard('{ArrowDown}');
    await userEvent.keyboard('{Enter}');
    expect(await screen.findByText('Scheduled planning for Fri, 6:15pm.')).toBeVisible();
    await waitFor(async () => expect(await blocksOf(t)).toMatchObject([{ start: at('18:15', FRI), end: at('19:00', FRI) }]));
    expect(screen.queryByRole('button', { name: 'Place here' })).toBeNull();
    expect(close).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(async () => expect(await blocksOf(t)).toEqual([]));
  });

  it('carries to next week, as far as the week it plans, and is placed there', async () => {
    const t = await placing();
    await handle();
    expect(screen.getByRole('button', { name: 'Previous week' })).toBeDisabled();
    await userEvent.click(screen.getByRole('button', { name: 'Next week' }));
    expect(await screen.findByText('Nov 9 to 15')).toBeVisible();
    // It keeps its day of the week and its time.
    expect(await handle()).toHaveAccessibleName(/^Plan the week of Nov 9, Fri Nov 13, 6pm to 6:45pm, /);
    expect(screen.getByRole('button', { name: 'Next week' })).toBeDisabled();
    await userEvent.click(screen.getByRole('button', { name: 'Place here' }));
    expect(await screen.findByText('Scheduled planning for Fri, 6pm.')).toBeVisible();
    await waitFor(async () => expect(await blocksOf(t)).toMatchObject([{ start: at('18:00', '2026-11-13'), end: at('18:45', '2026-11-13') }]));
  });

  it('Cancel goes back without placing it', async () => {
    const close = vi.fn();
    const t = await placing(later, close);
    await handle();
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(close).toHaveBeenCalledOnce();
    expect(await blocksOf(t)).toEqual([]);
  });

  it('from the planning flow, Place here and Cancel each go back to it', async () => {
    const close = vi.fn();
    const t = await placing({ ...later, flow: '2026-11-02' }, close);
    await handle();
    await userEvent.click(screen.getByRole('button', { name: 'Place here' }));
    await waitFor(() => expect(close).toHaveBeenCalledOnce());
    expect(t.nav().flow).toEqual({ area: 'planning', params: { week: '2026-11-02' } });
    expect(await blocksOf(t)).toHaveLength(1);

    cleanup();
    const again = vi.fn();
    const u = await placing({ ...later, flow: '2026-11-02' }, again);
    await handle();
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(again).toHaveBeenCalledOnce();
    expect(u.nav().flow).toEqual({ area: 'planning', params: { week: '2026-11-02' } });
  });

  it("a stretch's block can't go after the stretch ends; both plans in one block cover the week too", async () => {
    // The first stretch, under way, ends on Saturday.
    const stretch = { stretch: { start: '2026-10-26', end: '2026-11-07' }, first: true };
    const t = await placing({ for: stretch, minutes: 60, both: '2026-11-09', at: { date: FRI, start: 18 * 60, end: 19 * 60 } });
    await handle('Plan Oct 26 to Nov 7 and the week of Nov 9');
    expect(screen.getByRole('button', { name: 'Next week' })).toBeDisabled();
    await userEvent.keyboard('{ArrowRight}{ArrowRight}');
    expect(await screen.findByText('Plan it by Sat Nov 7.')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Place here' })).toBeDisabled();
    await userEvent.keyboard('{ArrowLeft}');
    await userEvent.click(screen.getByRole('button', { name: 'Place here' }));
    expect(await screen.findByText(/^Scheduled planning for Sat, /)).toBeVisible();
    await waitFor(async () => expect(await blocksOf(t, 'planning:stretch:2026-10-26')).toHaveLength(1));
    expect((await getRecord(t.db, 'task', 'planning:stretch:2026-10-26'))?.plans).toEqual(['stretch:2026-10-26', 'week:2026-11-09']);
  });
});

describe('hold to create on Week', () => {
  beforeEach(holdTimers);
  afterEach(() => void vi.useRealTimers());
  const draft = () => document.querySelector<HTMLElement>('.holddraft');
  const kind = (layout: 'desktop' | 'phone') => (layout === 'phone' ? 'touch' : 'mouse');
  const press = (el: Element, y: number, layout: 'desktop' | 'phone', x = 20) => fireEvent.pointerDown(el, { clientX: x, clientY: y, button: 0, pointerType: kind(layout), pointerId: 1 });
  const letGo = (y: number, layout: 'desktop' | 'phone', x = 20) => fireEvent.pointerUp(window, { clientX: x, clientY: y, pointerType: kind(layout), pointerId: 1 });
  // jsdom has no layout. The desktop grid starts at 6am at the top of each day's column, 26px an hour, or 40px while
  // editing.
  const column = (date: string) => document.querySelector<HTMLElement>(`.colbody[data-drop-date="${date}"]`)!;
  const gridY = (minutes: number, hr = 32) => ((minutes - 360) * hr) / 60;

  describe('on desktop', () => {
    it('a mouse held on empty time drafts an hour there with a ring, and letting go opens Capture on it; Save puts an Inbox item and its block there, with Undo', async () => {
      const t = await open({ seed: planned });
      await screen.findByRole('region', { name: 'Week calendar' });
      const thu = column('2026-11-05');
      press(thu, gridY(16 * 60) + 1, 'desktop');
      await pass(450);
      expect(draft()).toHaveAttribute('data-tip', '4pm to 5pm');
      expect(draft()).toHaveClass('ev', 'blk', 's-placing', 'pop');
      expect(draft()).toHaveTextContent('Untitled, 4pm');
      expect(thu.contains(draft())).toBe(true);
      expect(document.querySelector('.holdring')).not.toBeNull();
      expect(t.platform.haptics).toEqual(['light']);
      letGo(gridY(16 * 60) + 1, 'desktop');
      const capture = await screen.findByRole('dialog', { name: 'Capture' });
      expect(within(capture).getByText('Thu Nov 5, 4pm to 5pm')).toBeVisible();
      const field = within(capture).getByRole('combobox', { name: 'Capture to Inbox' });
      await waitFor(() => expect(field).toHaveFocus());
      await userEvent.type(field, 'Book dentist');
      expect(draft()).toHaveTextContent('Book dentist, 4pm');
      await userEvent.keyboard('{Enter}');
      expect(await screen.findByText(/^Saved .+ to Inbox, Thu Nov 5, 4pm to 5pm\.$/)).toBeVisible();
      expect(draft()).toBeNull();
      expect(await screen.findByRole('button', { name: 'Book dentist, Thu Nov 5, 4pm to 5pm, Inbox.' })).toHaveClass('k-inbox');
      await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
      await waitFor(() => expect(screen.queryByRole('button', { name: /^Book dentist,/ })).toBeNull());
    });

    it('Capture’s search lists To schedule, and picking a task there places it in the drafted time instead, with Undo', async () => {
      const t = await open({ seed: async (w) => { await planned(w); await setWeekPick(w, MON, 't1', 180); } });
      await screen.findByRole('region', { name: 'Week calendar' });
      press(column('2026-11-05'), gridY(16 * 60) + 1, 'desktop');
      await pass(450);
      letGo(gridY(16 * 60) + 1, 'desktop');
      const capture = await screen.findByRole('dialog', { name: 'Capture' });
      await userEvent.click(await within(capture).findByRole('option', { name: 'Draft the summary, Project · 2h of 3h left, Fits' }));
      expect(await screen.findByText('Placed Draft the summary on Thu Nov 5, 4pm.')).toBeVisible();
      expect(draft()).toBeNull();
      const placed = async () => (await listRecords(t.db, 'time_block')).filter((b) => b.task_id === 't1' && !b.deleted_at && b.start === at('16:00', '2026-11-05'));
      await waitFor(async () => expect(await placed()).toMatchObject([{ end: at('18:00', '2026-11-05') }]));
      await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
      await waitFor(async () => expect(await placed()).toEqual([]));
    });

    it('a draft that overlaps keeps its hour and sits beside it, Capture says by how much, moving takes it to another day in quarter hours, and Esc takes it away', async () => {
      await open({ seed: planned });
      await screen.findByRole('region', { name: 'Week calendar' });
      press(column(TUE), gridY(17 * 60 + 45) + 1, 'desktop');
      await pass(450);
      expect(draft()).toHaveAttribute('data-tip', '5:45pm to 6:45pm');
      expect(draft()).toHaveClass('beside');
      // A column is 100px wide where jsdom measures none, so 102px over, with the gap, is the next day.
      fireEvent.pointerMove(window, { clientX: 122, clientY: gridY(18 * 60 + 45) + 1, pointerType: 'mouse', pointerId: 1 });
      await waitFor(() => expect(column(WED).contains(draft())).toBe(true));
      expect(draft()).toHaveAttribute('data-tip', '6:45pm to 7:45pm');
      letGo(gridY(18 * 60 + 45) + 1, 'desktop', 122);
      const capture = await screen.findByRole('dialog', { name: 'Capture' });
      expect(within(capture).getByText('Wed Nov 4, 6:45pm to 7:45pm')).toBeVisible();
      await userEvent.keyboard('{Escape}');
      await waitFor(() => expect(draft()).toBeNull());
      expect(screen.queryByRole('dialog', { name: 'Capture' })).toBeNull();
    });

    it('a mouse pressed on empty time and dragged draws the draft at once, down or up, in its own day however far it strays, with no ring or tap; letting go opens Capture with that time', async () => {
      const t = await open({ seed: planned });
      await screen.findByRole('region', { name: 'Week calendar' });
      const thu = column('2026-11-05');
      const moveTo = (minutes: number, x = 20) => fireEvent.pointerMove(window, { clientX: x, clientY: gridY(minutes) + 1, pointerType: 'mouse', pointerId: 1 });
      press(thu, gridY(16 * 60) + 1, 'desktop');
      moveTo(17 * 60 + 20);
      await waitFor(() => expect(draft()).toHaveAttribute('data-tip', '4pm to 5:30pm'));
      expect(thu.contains(draft())).toBe(true);
      expect(draft()).not.toHaveClass('pop');
      expect(document.querySelector('.holdring')).toBeNull();
      // Up past the press, and over Friday's column: it stays on Thursday.
      moveTo(14 * 60 + 50, 122);
      await waitFor(() => expect(draft()).toHaveAttribute('data-tip', '2:45pm to 4:15pm'));
      expect(thu.contains(draft())).toBe(true);
      letGo(gridY(14 * 60 + 50) + 1, 'desktop', 122);
      const capture = await screen.findByRole('dialog', { name: 'Capture' });
      expect(within(capture).getByText('Thu Nov 5, 2:45pm to 4:15pm')).toBeVisible();
      expect(t.platform.haptics).toEqual([]);
      await userEvent.keyboard('{Escape}');
      await waitFor(() => expect(draft()).toBeNull());

      // Esc while dragging takes it away.
      press(thu, gridY(16 * 60) + 1, 'desktop');
      moveTo(17 * 60);
      await waitFor(() => expect(draft()).not.toBeNull());
      await userEvent.keyboard('{Escape}');
      await waitFor(() => expect(draft()).toBeNull());
      letGo(gridY(17 * 60) + 1, 'desktop');
      await pass(100);
      expect(screen.queryByRole('dialog', { name: 'Capture' })).toBeNull();
    });

    it('a hold on a calendar event, on time gone by, or while a block is open drafts nothing; a click on empty time does nothing either', async () => {
      const t = await open({ seed: planned });
      await screen.findByRole('region', { name: 'Week calendar' });
      const quiz = [...column(TUE).querySelectorAll('.ev')].find((el) => el.textContent === 'Quiz night')!;
      press(quiz, gridY(19 * 60), 'desktop');
      await pass(450);
      letGo(gridY(19 * 60), 'desktop');
      expect(draft()).toBeNull();

      press(column(MON), gridY(10 * 60), 'desktop');
      await pass(450);
      letGo(gridY(10 * 60), 'desktop');
      expect(draft()).toBeNull();
      expect(await screen.findByText("Couldn't add a block: that time has gone by.")).toBeVisible();

      press(column('2026-11-05'), gridY(16 * 60), 'desktop');
      await pass(100);
      letGo(gridY(16 * 60), 'desktop');
      await pass(400);
      expect(draft()).toBeNull();

      // Piano practice's session, opened in its popup.
      await userEvent.click(screen.getByRole('button', { name: /^Piano practice, Wed Nov 4, 7am to 7:30am/ }));
      press(column('2026-11-05'), gridY(16 * 60), 'desktop');
      await pass(450);
      expect(draft()).toBeNull();
      expect(t.platform.haptics).toEqual([]);
    });

    it('zoomed in, a hold drafts at the time under the mouse and moves by the hour as drawn', async () => {
      await open({ seed: planned });
      const zoomIn = await screen.findByRole('button', { name: 'Zoom in' });
      await userEvent.click(zoomIn);
      await userEvent.click(zoomIn);
      // 2.4 times the usual hour: 77px.
      press(column('2026-11-05'), gridY(16 * 60, 77) + 1, 'desktop');
      await pass(450);
      expect(draft()).toHaveAttribute('data-tip', '4pm to 5pm');
      fireEvent.pointerMove(window, { clientX: 20, clientY: gridY(17 * 60, 77) + 1, pointerType: 'mouse', pointerId: 1 });
      await waitFor(() => expect(draft()).toHaveAttribute('data-tip', '5pm to 6pm'));
      letGo(gridY(17 * 60, 77) + 1, 'desktop');
      await userEvent.keyboard('{Escape}');
      await waitFor(() => expect(draft()).toBeNull());
    });
  });
});
