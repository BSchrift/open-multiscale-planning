import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { extendBlock, markDoneNow, moveBlock, removeBlock, startBlock, swapBlocks } from '../../core/blocks';
import { fixedClock } from '../../core/clock';
import type { Clock } from '../../core/clock';
import { localToInstant } from '../../core/dates';
import { perf } from '../../core/perf';
import { getRecord, outcomeId } from '../../core/records';
import type { Writer } from '../../core/records';
import { REMINDER_ACTION } from '../../core/reminders';
import type { Reminder } from '../../core/types';
import type { Route } from './nav';
import { requestPrompt } from './reminders';
import { requestShowBlock } from './showBlock';
import { fakeSync, renderApp } from './testing';
import type { HarnessOptions } from './testing';

afterEach(() => {
  cleanup();
  // What a tap asked Today to open, which a test that leaves it open would hand to the next.
  requestPrompt(null);
  requestShowBlock(null);
});

const ZONE = 'America/Chicago';
const at = (h: number, m = 0) => localToInstant('2026-11-02', h * 60 + m, ZONE);
const NOW = at(14);

const seed = async (w: Writer) => {
  await w.create('week_plan', { week_start: '2026-11-02', finished_at: at(8) }, 'week:2026-11-02');
  await w.create('task', { kind: 'project', project_id: 'p', title: 'Write the report', estimate_min: 120 }, 't1');
  await w.create('time_block', { task_id: 't1', start: at(15), end: at(16), tz: ZONE }, 'b1');
};

async function open(options: HarnessOptions & { initial?: Route } = {}) {
  const t = await renderApp({ now: NOW, zone: ZONE, seed, ...options });
  const scheduled = () => t.platform.notifications.scheduled();
  await waitFor(async () => expect(await scheduled()).toHaveLength(3));
  // The notifications as first scheduled, which stay showing once delivered whatever is scheduled after them.
  const shown = Object.fromEntries((await scheduled()).map((r) => [r.kind, r]));
  return { ...t, scheduled, shown };
}

/** Signed in, where each sync can bring in what another device changed. */
/** The app open on Week, signed in, with this change made on another device and not yet synced here. */
async function changedElsewhere(change: (w: Writer) => Promise<unknown>) {
  const sync = fakeSync();
  const t = await open({ sync, initial: { area: 'week', params: {} } });
  sync.syncNow.mockImplementationOnce(async () => void (await t.write(change)));
  return { ...t, sync };
}

const KINDS = { start: 'block_start', check_in: 'check_in', end: 'block_end' } as const;

/** An answer to b1's notification of this kind, as first scheduled. */
const respond = (t: Awaited<ReturnType<typeof open>>, action: string | null, kind: keyof typeof KINDS = 'end') =>
  act(() => t.platform.notifications.respond({ reminder_id: t.shown[KINDS[kind]]!.id, block_id: 'b1', action_id: action }));

describe('reminders', () => {
  it('asks for permission once there is something to remind about, then schedules the coming blocks', async () => {
    const t = await renderApp({ now: NOW, zone: ZONE });
    const permission = vi.spyOn(t.platform.notifications, 'requestPermission');
    const replace = vi.spyOn(t.platform.notifications, 'replaceAll');
    await waitFor(() => expect(replace).toHaveBeenCalledWith([]));
    expect(permission).not.toHaveBeenCalled();

    await act(() => t.write(seed));
    await waitFor(async () => expect((await t.platform.notifications.scheduled()).map((r) => r.kind)).toEqual(['block_start', 'check_in', 'block_end']));
    await act(() => t.write((w) => w.create('time_block', { task_id: 't1', start: at(17), end: at(18), tz: ZONE }, 'b2')));
    await waitFor(async () => expect(await t.platform.notifications.scheduled()).toHaveLength(6));
    expect(permission).toHaveBeenCalledTimes(1);
  });

  it('hands the platform every coming reminder, more than the iPhone’s 64, so the Mac app gets them all', async () => {
    const t = await renderApp({
      now: NOW,
      zone: ZONE,
      seed: async (w) => {
        await seed(w);
        for (let d = 3; d <= 27; d++) {
          const date = `2026-11-${String(d).padStart(2, '0')}`;
          await w.create('time_block', { task_id: 't1', start: localToInstant(date, 9 * 60, ZONE), end: localToInstant(date, 10 * 60, ZONE), tz: ZONE }, `d${d}`);
        }
      },
    });
    await waitFor(async () => expect(await t.platform.notifications.scheduled()).toHaveLength(78));
    const times = (await t.platform.notifications.scheduled()).map((r) => r.at);
    expect(times).toEqual(times.toSorted());
  });

  it("answers a UI test's ask with the mark reminders:set, once a list read after the ask is set", async () => {
    performance.clearMarks('reminders:set');
    const marks = () => performance.getEntriesByName('reminders:set', 'mark').length;
    const t = await open();
    await act(() => t.write((w) => w.create('time_block', { task_id: 't1', start: at(17), end: at(18), tz: ZONE }, 'b2')));
    await waitFor(async () => expect(await t.scheduled()).toHaveLength(6));
    // Unasked, setting the reminders makes no mark.
    expect(marks()).toBe(0);

    // Asked as a change lands, the mark waits for the list that has it.
    act(() => {
      void t.write((w) => w.create('time_block', { task_id: 't1', start: at(19), end: at(20), tz: ZONE }, 'b3'));
      window.dispatchEvent(new Event('multiscale-settle-reminders'));
    });
    await waitFor(() => expect(marks()).toBe(1));
    expect(await t.scheduled()).toHaveLength(9);
  });

  it('follows the records: an answer from anywhere clears that block', async () => {
    const t = await open();
    await act(() => t.write((w) => w.create('block_outcome', { result: 'done', answered_at: NOW }, outcomeId('b1'))));
    await waitFor(async () => expect(await t.scheduled()).toEqual([]));
  });

  describe('a notification already showing', () => {
    // 3:02pm: the start notification is showing, and nothing scheduled after it takes it down. The check-in is to come.
    const showing = async () => {
      const t = await open();
      const cancel = vi.spyOn(t.platform.notifications, 'cancel');
      t.clock.set(at(15, 2));
      return { ...t, cancel };
    };

    it.each<[string, (w: Writer, clock: Clock) => Promise<unknown>]>([
      ['started', (w, clock) => startBlock(w, 'b1', clock)],
      ['answered', (w) => w.create('block_outcome', { result: 'not', answered_at: NOW }, outcomeId('b1'))],
      ['moved', (w) => moveBlock(w, 'b1', { start: at(17), end: at(18) })],
      ['taken off the calendar', (w) => removeBlock(w, 'b1')],
      ['deleted', (w) => w.delete('time_block', 'b1')],
    ])('closes once its block is %s', async (_, change) => {
      const t = await showing();
      await act(() => t.write((w) => change(w, t.clock)));
      await waitFor(() => expect(t.cancel).toHaveBeenCalledWith([t.shown.block_start!.id]));
    });

    it('stays while its block still asks, whatever else changes', async () => {
      const t = await showing();
      await act(() => t.write((w) => w.create('time_block', { task_id: 't1', start: at(17), end: at(18), tz: ZONE }, 'b2')));
      await waitFor(async () => expect((await t.scheduled()).some((r) => r.block_id === 'b2')).toBe(true));
      expect(t.cancel).not.toHaveBeenCalled();
    });
  });

  describe('a heads-up, turned on for this device', () => {
    const withHeadsUp = async (min = 10) => {
      localStorage.setItem('multiscale.headsUp', 'true');
      localStorage.setItem('multiscale.headsUpMin', String(min));
      const t = await renderApp({ now: NOW, zone: ZONE, seed });
      await waitFor(async () => expect((await t.platform.notifications.scheduled()).map((r) => r.kind)).toContain('before_start'));
      return t;
    };

    it('comes before the start at the lead time kept on this device, and is off unless turned on', async () => {
      const t = await withHeadsUp(10);
      const first = (await t.platform.notifications.scheduled())[0]!;
      expect(first).toMatchObject({ kind: 'before_start', block_id: 'b1', at: at(14, 50), until: at(15), title: 'Starts at 3pm', body: 'Write the report' });
      cleanup();
      localStorage.clear();
      const off = await open();
      expect((await off.scheduled()).map((r) => r.kind)).toEqual(['block_start', 'check_in', 'block_end']);
    });

    it('closes once its block starts, and once the start it came before has passed', async () => {
      const t = await withHeadsUp();
      const headsUp = (await t.platform.notifications.scheduled())[0]!;
      const cancel = vi.spyOn(t.platform.notifications, 'cancel');
      t.clock.set(at(14, 52));
      await act(() => t.write((w) => startBlock(w, 'b1', t.clock)));
      await waitFor(() => expect(cancel).toHaveBeenCalledWith([headsUp.id]));

      cleanup();
      const again = await withHeadsUp();
      const cancelAgain = vi.spyOn(again.platform.notifications, 'cancel');
      again.clock.set(at(15, 1));
      await act(() => again.write((w) => w.create('time_block', { task_id: 't1', start: at(17), end: at(18), tz: ZONE }, 'b2')));
      await waitFor(() => expect(cancelAgain).toHaveBeenCalledWith([headsUp.id]));
    });

    it('says the time where the device is now, as the list is rebuilt on waking after travel', async () => {
      const t = await withHeadsUp();
      vi.spyOn(t.clock, 'zone').mockReturnValue('America/New_York');
      act(() => t.platform.wake());
      await waitFor(async () => expect((await t.platform.notifications.scheduled())[0]).toMatchObject({ kind: 'before_start', title: 'Starts at 4pm' }));
    });

    it('clicked, opens Today with focus on its block', async () => {
      const t = await withHeadsUp();
      const headsUp = (await t.platform.notifications.scheduled())[0]!;
      await act(() => t.platform.notifications.respond({ reminder_id: headsUp.id, block_id: 'b1', action_id: null }));
      await waitFor(() => expect(document.activeElement).toHaveAttribute('data-block', 'b1'));
    });
  });

  it('records Start and Still going from the notification', async () => {
    const t = await open();
    await respond(t, REMINDER_ACTION.start, 'start');
    await waitFor(async () => expect((await getRecord(t.db, 'time_block', 'b1'))?.started_at).toBe(NOW));
    await respond(t, REMINDER_ACTION.stillGoing);
    await waitFor(async () => expect((await getRecord(t.db, 'time_block', 'b1'))?.end).toBe(at(16, 30)));
  });

  it('times an answer from the notification to its commit, as notify.action', async () => {
    performance.clearMeasures();
    perf.reset();
    const t = await open();
    await respond(t, REMINDER_ACTION.start, 'start');
    await waitFor(async () => expect((await getRecord(t.db, 'time_block', 'b1'))?.started_at).toBe(NOW));
    await waitFor(() => expect(performance.getEntriesByName('notify.action')).toHaveLength(1));
  });

  it("a planning block's Start starts it and opens planning on its week", async () => {
    const t = await renderApp({
      now: NOW,
      zone: ZONE,
      seed: async (w) => {
        await seed(w);
        await w.create('task', { kind: 'planning', title: 'Plan the week of Nov 9', plans: ['week:2026-11-09'] }, 'planning:week:2026-11-09');
        await w.create('time_block', { task_id: 'planning:week:2026-11-09', start: at(17), end: at(17, 30), tz: ZONE }, 'p1');
      },
    });
    await waitFor(async () => expect((await t.platform.notifications.scheduled()).filter((r) => r.block_id === 'p1').map((r) => r.kind)).toEqual(['block_start']));
    const start = (await t.platform.notifications.scheduled()).find((r) => r.block_id === 'p1')!;
    await act(() => t.platform.notifications.respond({ reminder_id: start.id, block_id: 'p1', action_id: REMINDER_ACTION.startPlanning }));
    await waitFor(async () => expect((await getRecord(t.db, 'time_block', 'p1'))?.started_at).toBe(NOW));
    expect(await screen.findByText('Nov 9 to 15')).toBeVisible();
    expect(screen.getByRole('heading', { name: 'Plan the week' })).toBeVisible();
  });

  it("a stretch's planning block's Start opens the stretch flow", async () => {
    const t = await renderApp({
      now: NOW,
      zone: ZONE,
      seed: async (w) => {
        await seed(w);
        await w.create('task', { kind: 'planning', title: 'Plan Jan 1 to Mar 31', plans: ['stretch:2027-01-01'] }, 'planning:stretch:2027-01-01');
        await w.create('time_block', { task_id: 'planning:stretch:2027-01-01', start: at(17), end: at(17, 45), tz: ZONE }, 'sp');
      },
    });
    await waitFor(async () => expect((await t.platform.notifications.scheduled()).some((r) => r.block_id === 'sp')).toBe(true));
    const start = (await t.platform.notifications.scheduled()).find((r) => r.block_id === 'sp')!;
    await act(() => t.platform.notifications.respond({ reminder_id: start.id, block_id: 'sp', action_id: REMINDER_ACTION.startPlanning }));
    expect(await screen.findByRole('heading', { name: /^Plan (the next|your first) stretch$/ })).toBeVisible();
  });

  describe("the weekly reminder about next week's planning", () => {
    // Friday Nov 6 at 1pm: next week's row offers 5pm today, so the reminder comes at 2pm.
    const FRIDAY = localToInstant('2026-11-06', 13 * 60, ZONE);
    const weekly = async (t: Awaited<ReturnType<typeof renderApp>>) => (await t.platform.notifications.scheduled()).find((r) => r.kind === 'planning_unscheduled');

    it('comes 3 hours before the time the row offers, and Choose a time opens Today on next week’s times', async () => {
      const t = await renderApp({ now: FRIDAY, zone: ZONE, seed });
      await waitFor(async () => expect(await weekly(t)).toMatchObject({ at: localToInstant('2026-11-06', 14 * 60, ZONE), title: "Next week isn't planned yet", body: 'About 30m. 1 to answer. Fri, 5pm is free.' }));
      const r = (await weekly(t))!;
      await act(() => t.platform.notifications.respond({ reminder_id: r.id, block_id: r.block_id, action_id: REMINDER_ACTION.choosePlanningTime }));
      expect(await screen.findByRole('dialog', { name: 'When will you plan next week?' })).toBeVisible();
    });

    it('carries the counts line of the card to plan, as Today shows it', async () => {
      const thursday = (h: number) => localToInstant('2026-11-05', h * 60, ZONE);
      const t = await renderApp({
        now: FRIDAY,
        zone: ZONE,
        seed: async (w) => {
          await seed(w);
          await w.create('task', { kind: 'project', project_id: 'p', title: 'Draft the budget', estimate_min: 60 }, 't2');
          await w.create('time_block', { task_id: 't2', start: thursday(10), end: thursday(11), tz: ZONE }, 'b2');
          await w.create('block_outcome', { result: 'not', answered_at: thursday(11) }, outcomeId('b2'));
        },
      });
      await waitFor(async () => expect((await weekly(t))?.body).toBe('About 30m. 1 needs a new time · 1 to answer. Fri, 5pm is free.'));
      expect(await screen.findByText('1 needs a new time')).toBeVisible();
      expect(document.querySelector('.plancounts')).toHaveTextContent('1 needs a new time · 1 to answer');
    });

    it('once showing, stays until next week’s planning has a time, then closes', async () => {
      const t = await renderApp({ now: FRIDAY, zone: ZONE, seed });
      await waitFor(async () => expect(await weekly(t)).toBeDefined());
      const r = (await weekly(t))!;
      const cancel = vi.spyOn(t.platform.notifications, 'cancel');
      t.clock.set(localToInstant('2026-11-06', 14 * 60 + 5, ZONE));
      await act(() => t.write((w) => w.create('time_block', { task_id: 't1', start: localToInstant('2026-11-06', 18 * 60, ZONE), end: localToInstant('2026-11-06', 19 * 60, ZONE), tz: ZONE }, 'b2')));
      await waitFor(async () => expect((await t.platform.notifications.scheduled()).some((s) => s.block_id === 'b2')).toBe(true));
      expect(cancel).not.toHaveBeenCalled();
      await act(async () => {
        await t.write((w) => w.create('task', { kind: 'planning', title: 'Plan the week of Nov 9', plans: ['week:2026-11-09'] }, 'planning:week:2026-11-09'));
        await t.write((w) => w.create('time_block', { task_id: 'planning:week:2026-11-09', start: localToInstant('2026-11-06', 17 * 60, ZONE), end: localToInstant('2026-11-06', 17 * 60 + 30, ZONE), tz: ZONE }, 'p1'));
      });
      await waitFor(() => expect(cancel).toHaveBeenCalledWith([r.id]));
    });

    it('is not sent with its switch off', async () => {
      const t = await renderApp({
        now: FRIDAY,
        zone: ZONE,
        seed: async (w) => {
          await seed(w);
          await w.create('settings', { reminders: { block_start: true, check_in: true, check_in_delay_min: 5, block_end: true, planning: false } }, 'settings');
        },
      });
      await waitFor(async () => expect((await t.platform.notifications.scheduled()).length).toBeGreaterThanOrEqual(0));
      await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
      expect(await weekly(t)).toBeUndefined();
    });

    it("a planning block for a week an older app planned gets no start notification", async () => {
      const t = await renderApp({
        now: NOW,
        zone: ZONE,
        seed: async (w) => {
          await seed(w);
          await w.create('task', { kind: 'planning', title: 'Plan the week of Nov 2', plans: ['week:2026-11-02'] }, 'planning:week:2026-11-02');
          await w.create('time_block', { task_id: 'planning:week:2026-11-02', start: at(17), end: at(17, 30), tz: ZONE }, 'p1');
        },
      });
      await waitFor(async () => expect(await t.platform.notifications.scheduled()).toHaveLength(3));
      expect((await t.platform.notifications.scheduled()).some((r) => r.block_id === 'p1')).toBe(false);
    });
  });

  describe('a pause running to the end', () => {
    const paused = (w: Writer) => w.set('time_block', 'b1', { started_at: at(15), paused_at: at(15, 22) });

    it('the end notification offers Resume with the time left, which resumes it', async () => {
      const t = await open();
      await t.write(paused);
      let end: Reminder | undefined;
      await waitFor(async () => {
        end = (await t.scheduled()).find((r) => r.kind === 'block_end');
        expect(end?.actions.map((a) => a.title)).toEqual(['Resume, 38m Left', 'Mark Done', 'Partly', 'Not Done']);
      });
      expect(end!.body).toBe('Write the report. 22m worked. Paused at 3:22pm. Done?');
      act(() => t.clock.set(at(16, 5)));
      await act(() => t.platform.notifications.respond({ reminder_id: end!.id, block_id: 'b1', action_id: REMINDER_ACTION.resume }));
      await waitFor(async () => expect(await getRecord(t.db, 'time_block', 'b1')).toMatchObject({ paused_at: null, paused_min: 43, end: at(16, 43) }));
    });

    it('Resume on the reminder that the block is still paused resumes it', async () => {
      const t = await open();
      await t.write(paused);
      let still: Reminder | undefined;
      await waitFor(async () => {
        still = (await t.scheduled()).find((r) => r.kind === 'still_paused');
        expect(still).toMatchObject({ title: 'Paused 30 min', body: 'Write the report. Ends at 4pm.' });
      });
      act(() => t.clock.set(at(15, 40)));
      await act(() => t.platform.notifications.respond({ reminder_id: still!.id, block_id: 'b1', action_id: REMINDER_ACTION.resume }));
      await waitFor(async () => expect(await getRecord(t.db, 'time_block', 'b1')).toMatchObject({ paused_at: null, paused_min: 18, end: at(16, 18) }));
      await waitFor(async () => expect((await t.scheduled()).some((r) => r.kind === 'still_paused')).toBe(false));
    });

    it.each<[string, (w: Writer) => Promise<unknown>]>([
      ['finished', (w: Writer) => markDoneNow(w, 'b1', fixedClock(at(15, 30), ZONE))],
      ['deleted', (w: Writer) => w.delete('time_block', 'b1')],
      ['taken off the calendar', (w: Writer) => removeBlock(w, 'b1')],
    ])('the still-paused reminder goes when the block is %s before it fires', async (_, first) => {
      const t = await open();
      await t.write(paused);
      await waitFor(async () => expect((await t.scheduled()).some((r) => r.kind === 'still_paused')).toBe(true));
      await act(() => t.write(first));
      await waitFor(async () => expect((await t.scheduled()).some((r) => r.kind === 'still_paused')).toBe(false));
    });

    it('a still-paused reminder left showing after the block was resumed changes nothing', async () => {
      const t = await open();
      await t.write(paused);
      let still: Reminder | undefined;
      await waitFor(async () => {
        still = (await t.scheduled()).find((r) => r.kind === 'still_paused');
        expect(still).toBeDefined();
      });
      // Resumed on this device inside 30 seconds, so the end didn't move.
      await t.write((w) => w.set('time_block', 'b1', { paused_at: null }));
      await act(() => t.platform.notifications.respond({ reminder_id: still!.id, block_id: 'b1', action_id: REMINDER_ACTION.resume }));
      await waitFor(async () => expect(await getRecord(t.db, 'time_block', 'b1')).toMatchObject({ paused_at: null, end: at(16) }));
    });

    it('Still going on a notification shown before the pause resumes it rather than adding 30 minutes', async () => {
      const t = await open();
      await t.write(paused);
      act(() => t.clock.set(at(16, 5)));
      await respond(t, REMINDER_ACTION.stillGoing);
      await waitFor(async () => expect(await getRecord(t.db, 'time_block', 'b1')).toMatchObject({ paused_at: null, end: at(16, 43) }));
    });
  });

  it("Mark done marks the task done as of the block's end without opening the app, and says so with Undo", async () => {
    const t = await open({ initial: { area: 'week', params: {} } });
    t.clock.set(at(16, 5));
    await respond(t, REMINDER_ACTION.taskFinished);
    await waitFor(async () => expect((await getRecord(t.db, 'task', 't1'))?.done_at).toBe(at(16)));
    expect((await getRecord(t.db, 'block_outcome', outcomeId('b1')))?.result).toBe('done');
    const toast = (await screen.findByText('Answered Write the report with Done.')).closest('.toast') as HTMLElement;
    expect(screen.queryByRole('region', { name: 'Today' })).toBeNull();
    // A step in the undo history, so the toast's Undo is the history's.
    expect(t.history.next().undo).toBe('Mark done');
    await act(async () => within(toast).getByRole('button', { name: 'Undo' }).click());
    await waitFor(async () => expect((await getRecord(t.db, 'task', 't1'))?.done_at).toBeFalsy());
    expect((await getRecord(t.db, 'block_outcome', outcomeId('b1')))?.deleted_at).toBeTruthy();
  });

  it('Done left on an old notification opens Today to ask, rather than marking the task done', async () => {
    const t = await open();
    t.clock.set(at(16, 5));
    await respond(t, REMINDER_ACTION.done);
    const prompt = await screen.findByRole('dialog', { name: 'Block ended' });
    expect(within(prompt).getByRole('button', { name: 'Done' })).toBeVisible();
    await act(() => t.write(async () => {}));
    expect((await getRecord(t.db, 'task', 't1'))?.done_at).toBeFalsy();
    expect(await getRecord(t.db, 'block_outcome', outcomeId('b1'))).toBeUndefined();
  });

  it('ignores a stale notification for a block already answered', async () => {
    const t = await open();
    t.clock.set(at(16, 5));
    await respond(t, REMINDER_ACTION.notDone);
    await waitFor(async () => expect((await getRecord(t.db, 'block_outcome', outcomeId('b1')))?.result).toBe('not'));
    t.clock.set(at(18));
    await respond(t, REMINDER_ACTION.stillGoing);
    // Writes go one at a time, so this one lands after the answer above has been handled.
    await act(() => t.write(async () => {}));
    expect((await getRecord(t.db, 'time_block', 'b1'))?.end).toBe(at(16));
  });

  it('Skip from the check-in takes the block off the calendar to schedule again, not crossed off, and opens its task on the times it could take', async () => {
    const t = await open();
    await respond(t, REMINDER_ACTION.skip, 'check_in');
    await waitFor(async () => expect((await getRecord(t.db, 'time_block', 'b1'))?.cancelled).toBe(true));
    expect(await getRecord(t.db, 'block_outcome', outcomeId('b1'))).toBeUndefined();
    const popup = await screen.findByRole('dialog', { name: 'Write the report' }, { timeout: 5000 });
    expect(within(popup).getByRole('button', { name: 'Schedule…' })).toHaveAttribute('aria-expanded', 'true');
    const times = await screen.findByRole('menu', { name: 'Schedule' }, { timeout: 5000 });
    expect(within(times).getAllByRole('menuitem')[0]!.textContent).toMatch(/^(Today|Tomorrow), /);
    // Nothing covers the times, and the skip can still be undone.
    expect(document.querySelector('.toast')).toBeNull();
    expect(t.history.next().undo).toBe('Skip');
  });

  describe('a tap on the notification itself opens Today with the block in view and its question open', () => {
    it('on desktop, a start brings the Now card into view, with focus on its Start', async () => {
      const t = await open({ initial: { area: 'week', params: {} } });
      t.clock.set(at(15));
      await respond(t, null, 'start');
      const card = await screen.findByRole('region', { name: 'Current block' }, { timeout: 5000 });
      await waitFor(() => expect(within(card).getByRole('button', { name: 'Start' })).toHaveFocus(), { timeout: 5000 });
      expect(screen.queryByRole('dialog')).toBeNull();
    });

    it('on desktop, an end opens all its answers, and the page stays where its block came into view', async () => {
      const t = await open();
      // Today drawn once, then left.
      await userEvent.click(within(screen.getByRole('navigation', { name: 'Main' })).getByRole('button', { name: /^Inbox/ }));
      t.clock.set(at(16, 5));
      // jsdom has no scrolling. A tab tapped again would send its page to the top.
      const scrollTo = vi.fn();
      Object.defineProperty(Element.prototype, 'scrollTo', { value: scrollTo, configurable: true });
      await respond(t, null);
      const prompt = await screen.findByRole('dialog', { name: 'Block ended' }, { timeout: 5000 });
      for (const name of ['Done', 'Partly', 'Not done']) expect(within(prompt).getByRole('button', { name })).toBeVisible();
      expect(scrollTo).not.toHaveBeenCalledWith({ top: 0 });
      Reflect.deleteProperty(Element.prototype, 'scrollTo');
    });

    it('on phone, the block is raised with its question, and no sheet opens over it', async () => {
      const t = await open({ layout: 'phone', initial: { area: 'inbox', params: {} } });
      t.clock.set(at(16, 5));
      await respond(t, null);
      await waitFor(() => expect(document.querySelector('[data-raised="b1"]:not(.inlane)')).not.toBeNull(), { timeout: 5000 });
      expect(screen.queryByRole('dialog', { name: 'Block ended' })).toBeNull();
      expect(within(document.querySelector<HTMLElement>('[data-raised="b1"]')!).getByRole('button', { name: 'Done' })).toBeVisible();
    });

    it('on phone, from another tab with Today left on another day, Today comes back to its own day for it', async () => {
      const t = await open({ layout: 'phone' });
      const strip = await screen.findByRole('group', { name: 'Choose a day' });
      await userEvent.click(within(strip).getByRole('button', { name: /^Tue Nov 3/ }));
      await screen.findByRole('heading', { name: 'Tomorrow' });
      await userEvent.click(within(screen.getByRole('navigation', { name: 'Main' })).getByRole('button', { name: /^Inbox/ }));
      t.clock.set(at(16, 5));
      await respond(t, null);
      await waitFor(() => expect(document.querySelector('[data-raised="b1"]:not(.inlane)')).not.toBeNull(), { timeout: 5000 });
      expect(within(document.querySelector<HTMLElement>('[data-raised="b1"]')!).getByRole('button', { name: 'Done' })).toBeVisible();
    });
  });

  it('Ask again moves the check-in ten minutes on', async () => {
    const t = await open();
    t.clock.set(at(15, 5));
    await respond(t, REMINDER_ACTION.snooze, 'check_in');
    await waitFor(async () => expect((await t.scheduled()).find((r) => r.kind === 'check_in')?.at).toBe(at(15, 15)));
  });

  it('Partly opens Today to ask for the time left', async () => {
    const t = await open();
    t.clock.set(at(16, 5));
    await respond(t, REMINDER_ACTION.partly);
    const prompt = await screen.findByRole('dialog', { name: 'How much is left?' });
    expect(within(prompt).getByRole('slider', { name: 'Time left' })).toHaveAttribute('aria-valuetext', '1h');
  });

  it("Do next block instead trades this block's work with the next block's, and each keeps its time", async () => {
    const t = await open();
    // Alone that day, nothing would take the trade, so it isn't offered.
    expect(t.shown.block_start!.actions.map((x) => x.id)).not.toContain(REMINDER_ACTION.nextBlock);
    await act(() =>
      t.write(async (w) => {
        await w.create('task', { kind: 'one_off', title: 'Paint the fence' }, 't2');
        await w.create('time_block', { task_id: 't2', start: at(17), end: at(18), tz: ZONE }, 'b2');
      }),
    );
    await waitFor(async () => expect(await t.scheduled()).toHaveLength(6));
    const start = (await t.scheduled()).find((r) => r.kind === 'block_start' && r.block_id === 'b1')!;
    expect(start.actions.map((x) => x.id)).toContain(REMINDER_ACTION.nextBlock);
    await act(() => t.platform.notifications.respond({ reminder_id: start.id, block_id: 'b1', action_id: REMINDER_ACTION.nextBlock }));
    await waitFor(async () => expect((await getRecord(t.db, 'time_block', 'b1'))?.task_id).toBe('t2'));
    expect(await getRecord(t.db, 'time_block', 'b1')).toMatchObject({ start: at(15), end: at(16) });
    expect(await getRecord(t.db, 'time_block', 'b2')).toMatchObject({ task_id: 't1', start: at(17), end: at(18) });
  });

  it("a check-in's Skip tapped after the block ended answers Not done, rather than moving the block", async () => {
    const t = await open();
    t.clock.set(at(16, 5));
    await respond(t, REMINDER_ACTION.skip, 'check_in');
    await waitFor(async () => expect((await getRecord(t.db, 'block_outcome', outcomeId('b1')))?.result).toBe('not'));
    // A task's answer logs no practice time.
    expect((await getRecord(t.db, 'block_outcome', outcomeId('b1')))?.logged_min ?? null).toBeNull();
    expect((await getRecord(t.db, 'time_block', 'b1'))?.cancelled).toBeFalsy();
  });

  describe("a practice's end notification logs its time rather than asking whether it's done", () => {
    const practice = async (w: Writer) => {
      await w.create('week_plan', { week_start: '2026-11-02', finished_at: at(8) }, 'week:2026-11-02');
      await w.create('practice', { title: 'Piano practice', target_min: 30, per: 'day', state: 'active' }, 'pr');
      await w.create('time_block', { practice_id: 'pr', start: at(15), end: at(16), tz: ZONE }, 'b1');
    };

    it('Did it logs the whole block', async () => {
      const t = await open({ seed: practice });
      t.clock.set(at(16, 1));
      await respond(t, REMINDER_ACTION.logAll);
      await waitFor(async () => expect(await getRecord(t.db, 'block_outcome', outcomeId('b1'))).toMatchObject({ result: 'done', logged_min: 60 }));
    });

    it('Skipped logs none of it, leaves the block where it was, and says so', async () => {
      const t = await open({ seed: practice });
      t.clock.set(at(16, 1));
      await respond(t, REMINDER_ACTION.skip);
      await waitFor(async () => expect(await getRecord(t.db, 'block_outcome', outcomeId('b1'))).toMatchObject({ result: 'not', logged_min: 0 }));
      expect((await getRecord(t.db, 'time_block', 'b1'))?.cancelled).toBeFalsy();
      const toast = (await screen.findByText('Answered Piano practice with Skipped.')).closest('.toast') as HTMLElement;
      await act(async () => within(toast).getByRole('button', { name: 'Undo' }).click());
      await waitFor(async () => expect((await getRecord(t.db, 'block_outcome', outcomeId('b1')))?.deleted_at).toBeTruthy());
    });

    it('Mark done, which it never offers, logs nothing and opens Today', async () => {
      const t = await open({ seed: practice, initial: { area: 'week', params: {} } });
      t.clock.set(at(16, 1));
      await respond(t, REMINDER_ACTION.taskFinished);
      expect(await screen.findByRole('region', { name: 'Today' })).toBeVisible();
      expect(await getRecord(t.db, 'block_outcome', outcomeId('b1'))).toBeUndefined();
    });
  });

  // A notification was scheduled from this device's copy of the plan, which can be behind another device's.
  describe('syncs before acting, and opens Today instead of acting on a block changed since', () => {
    const today = () => screen.findByRole('region', { name: 'Today' });

    it('moved in a sync before the tap, while its notification showed: Start leaves it unstarted', async () => {
      const t = await open({ initial: { area: 'week', params: {} } });
      await act(() => t.write((w) => moveBlock(w, 'b1', { start: at(17), end: at(18) })));
      await waitFor(async () => expect((await t.scheduled()).find((r) => r.kind === 'block_start')?.at).toBe(at(17)));
      t.clock.set(at(15, 5));
      await respond(t, REMINDER_ACTION.start, 'start');
      expect(await today()).toBeVisible();
      expect((await getRecord(t.db, 'time_block', 'b1'))?.started_at).toBeFalsy();
    });

    it('moved on another device, arriving with the sync the tap starts: Start leaves it unstarted', async () => {
      const t = await changedElsewhere((w) => moveBlock(w, 'b1', { start: at(17), end: at(18) }));
      t.clock.set(at(15, 1));
      await respond(t, REMINDER_ACTION.start, 'start');
      expect(await today()).toBeVisible();
      expect(t.sync.syncNow).toHaveBeenCalledOnce();
      const block = await getRecord(t.db, 'time_block', 'b1');
      expect(block?.start).toBe(at(17));
      expect(block?.started_at).toBeFalsy();
    });

    it('Still going answered on another device too: the time is added once', async () => {
      const t = await changedElsewhere((w) => extendBlock(w, 'b1', 30));
      t.clock.set(at(16, 1));
      await respond(t, REMINDER_ACTION.stillGoing);
      expect(await today()).toBeVisible();
      expect((await getRecord(t.db, 'time_block', 'b1'))?.end).toBe(at(16, 30));
    });

    it('swapped with the next block on another device: Not done answers for neither', async () => {
      const t = await changedElsewhere((w) => swapBlocks(w, 'b1', 'b2'));
      await act(() =>
        t.write(async (w) => {
          await w.create('task', { kind: 'one_off', title: 'Paint the fence' }, 't2');
          await w.create('time_block', { task_id: 't2', start: at(17), end: at(18), tz: ZONE }, 'b2');
        }),
      );
      await waitFor(async () => expect(await t.scheduled()).toHaveLength(6));
      t.clock.set(at(16, 1));
      await respond(t, REMINDER_ACTION.notDone);
      expect(await today()).toBeVisible();
      expect(await getRecord(t.db, 'block_outcome', outcomeId('b1'))).toBeUndefined();
    });

    it('started already: a second Start keeps the first start time', async () => {
      const t = await open({ initial: { area: 'week', params: {} } });
      t.clock.set(at(15, 1));
      await respond(t, REMINDER_ACTION.start, 'start');
      await waitFor(async () => expect((await getRecord(t.db, 'time_block', 'b1'))?.started_at).toBe(at(15, 1)));
      t.clock.set(at(15, 5));
      await respond(t, REMINDER_ACTION.started, 'check_in');
      expect(await today()).toBeVisible();
      expect((await getRecord(t.db, 'time_block', 'b1'))?.started_at).toBe(at(15, 1));
    });

    it('shown before notifications said which block they were about: Start leaves it unstarted', async () => {
      const t = await open({ initial: { area: 'week', params: {} } });
      t.clock.set(at(15, 1));
      act(() => t.platform.notifications.respond({ reminder_id: 'reminder:b1:start', block_id: 'b1', action_id: REMINDER_ACTION.start }));
      expect(await today()).toBeVisible();
      expect((await getRecord(t.db, 'time_block', 'b1'))?.started_at).toBeFalsy();
    });

    it('the next block taken off on another device: Do next block instead trades with nothing', async () => {
      const t = await changedElsewhere((w) => removeBlock(w, 'b2'));
      await act(() =>
        t.write(async (w) => {
          await w.create('task', { kind: 'one_off', title: 'Paint the fence' }, 't2');
          await w.create('time_block', { task_id: 't2', start: at(17), end: at(18), tz: ZONE }, 'b2');
        }),
      );
      await waitFor(async () => expect(await t.scheduled()).toHaveLength(6));
      const start = (await t.scheduled()).find((r) => r.kind === 'block_start' && r.block_id === 'b1')!;
      t.clock.set(at(15, 1));
      act(() => t.platform.notifications.respond({ reminder_id: start.id, block_id: 'b1', action_id: REMINDER_ACTION.nextBlock }));
      expect(await today()).toBeVisible();
      expect((await getRecord(t.db, 'time_block', 'b1'))?.task_id).toBe('t1');
    });

    it("a practice's All, answered for a block that holds a task, finishes nothing", async () => {
      const t = await open({ initial: { area: 'week', params: {} } });
      t.clock.set(at(16, 1));
      await respond(t, REMINDER_ACTION.logAll);
      expect(await today()).toBeVisible();
      expect((await getRecord(t.db, 'task', 't1'))?.done_at).toBeFalsy();
      expect(await getRecord(t.db, 'block_outcome', outcomeId('b1'))).toBeUndefined();
    });
  });

  it("acts as of the tap, without waiting long for a sync that doesn't finish", async () => {
    const sync = fakeSync();
    sync.syncNow.mockImplementation(() => new Promise(() => undefined));
    const t = await open({ sync });
    t.clock.set(at(15, 1));
    vi.useFakeTimers({ toFake: ['setTimeout'] });
    try {
      await respond(t, REMINDER_ACTION.start, 'start');
      t.clock.set(at(15, 3));
      await act(() => vi.advanceTimersByTimeAsync(2000));
    } finally {
      vi.useRealTimers();
    }
    await waitFor(async () => expect((await getRecord(t.db, 'time_block', 'b1'))?.started_at).toBe(at(15, 1)));
  });
});
