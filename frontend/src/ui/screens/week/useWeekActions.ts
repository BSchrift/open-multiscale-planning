// Every change Week makes, as one transaction each with its message and Undo. Both layouts share it.

import { moveBlock, placeBlock, placeSession, removeBlock, skipPractice, skipSession, unscheduleBlock } from '../../../core/blocks';
import { formatTimeOfDay, formatWeekday, localDate, thisWeek, today, weekday } from '../../../core/dates';
import type { PlanChange } from '../../../core/plan';
import { sessionDay, weekPlanId } from '../../../core/records';
import type { Writer } from '../../../core/records';
import { slotInstants } from '../../../core/slots';
import type { Slot } from '../../../core/slots';
import { dropWork } from '../../../core/queue';
import type { QueueItem } from '../../../core/queue';
import { deadlineOf, isRepeating, planOf, whenSet } from '../../../core/schedule';
import { dayWords, weekSaid } from '../../../core/dayWords';
import { pickChange } from '../../../core/weekPick';
import { closeTask, saveTask, tickOneOff, unmarkDone } from '../../../core/tasks';
import type { LocalDate, Task } from '../../../core/types';
import { useApp, useMutation } from '../../app/store';
import { DAY_NAMES } from '../../components/editors/PracticeSchedule';
import type { KeepChoice } from '../../components/editors/PracticeSchedule';
import { useToast } from '../../components/Toast';
import { useUndoable } from '../../components/useUndoable';
import { dayName } from '../../components/blocks/describe';
import { applyShiftDays, keepDaysFree } from '../../../core/shiftDays';
import type { ShiftChoices, ShiftCounts, ShiftPreview } from '../../../core/shiftDays';
import { plural } from '../../../core/words';
import { resetWeek } from '../../../core/weekReset';
import type { Placeable } from './data';

/** "Moved 2 blocks. 1 unscheduled.", or with nothing to move, "Kept 2 days free." */
export function shiftMessage(c: ShiftCounts, days: number): string {
  return [
    c.moved ? `Moved ${plural(c.moved, 'block')}.` : `Kept ${plural(days, 'day')} free.`,
    c.toSchedule ? `${c.toSchedule} unscheduled.` : '',
    c.nextWeek ? `${c.nextWeek} to next week.` : '',
    c.dropped ? `Dropped ${c.dropped}.` : '',
  ]
    .filter(Boolean)
    .join(' ');
}

/** A placed block as both layouts hold it. */
interface Placed extends Slot {
  id: string;
  title: string;
  practice_id?: string | null;
}

export function useWeekActions() {
  const { clock, history } = useApp();
  const toast = useToast();
  const { run } = useMutation((w, fn: (w: Writer) => Promise<PlanChange>) => fn(w));
  // A change with Undo comes back with what it wrote, for the undo history.
  const { run: record, withUndo } = useUndoable();
  const zone = clock.zone();
  const block = (id: string) => ({ type: 'time_block' as const, id });
  const itemOf = (item: Pick<Placeable, 'id' | 'practice'>) => (item.practice ? { type: 'practice' as const, id: item.practice.id } : { type: 'task' as const, id: item.id });

  const at = (slot: Slot) => `${dayName(slot.date)}, ${formatTimeOfDay(slot.start)}`;
  const already = (title: string, date: LocalDate) => toast.show(`${title} is already on ${DAY_NAMES[weekday(date)]}.`);

  return {
    /** Saves as you go, with no message: the block shows where it landed. */
    move: (id: string, slot: Slot) => run((w) => moveBlock(w, id, slotInstants(slot, zone))),
    moveWithUndo: (id: string, title: string, slot: Slot, undone?: () => void) => withUndo((w) => moveBlock(w, id, slotInstants(slot, zone)), `Moved ${title} to ${at(slot)}`, { name: 'Move', subject: block(id), after: undone }),
    /**
     * A practice session moved to another day: this week only, and it stays the session of the day it's for. A day that
     * has another of its sessions refuses it. Resolves to whether it moved.
     */
    moveSessionDay: async (b: Placed, slot: Slot, blocks: readonly Placed[]) => {
      if (blocks.some((x) => x.id !== b.id && x.practice_id === b.practice_id && x.date === slot.date)) {
        already(b.title, slot.date);
        return false;
      }
      const day = sessionDay(b.id, b.practice_id ?? '') ?? b.date;
      const to = `${formatWeekday(slot.date)} ${formatTimeOfDay(slot.start)}`;
      return !!(await withUndo((w) => moveBlock(w, b.id, slotInstants(slot, zone)), `Moved ${DAY_NAMES[weekday(day)]}'s ${b.title} to ${to}, this week only.`, { name: 'Move', subject: block(b.id) }));
    },
    /** The control that removed it goes with the block, so focus moves to Undo. */
    remove: (id: string, title: string) => withUndo((w) => removeBlock(w, id), `Removed ${title}`, { name: 'Remove', subject: block(id) }, { focusUndo: true }),
    /**
     * A set day's session is placed for its own day, wherever it lands; a day with one of its sessions refuses another.
     * undone: once Undo has taken it back.
     */
    place: async (item: Placeable, slot: Slot, undone?: () => void) => {
      const times = slotInstants(slot, zone);
      const done = await record((w) => (item.practice ? placeSession(w, item.practice.id, times, clock, item.dates?.from) : placeBlock(w, item.id, times, clock)));
      if (!done) return undefined;
      if (!done.reverse.writes.length) return void already(item.title, slot.date);
      toast.show(`Placed ${item.title}, ${at(slot)}`, { step: { name: 'Place', subject: itemOf(item), ...done, after: undone } });
      return done.reverse;
    },
    /** Off the calendar and unscheduled, still in the week. */
    unschedule: (id: string, title: string, week: LocalDate) => withUndo((w) => unscheduleBlock(w, id, week, clock), `Removed ${title} from the calendar`, { name: 'Remove from calendar', subject: block(id) }, { focusUndo: true }),
    /**
     * A task given a day with no time, dropped on that day's band: a card from Unscheduled, or a block, which comes off
     * the calendar. Its time or time range keeps to the new day, and its deadline stays where it is. Also a row's own day
     * control (GiveDay), where null takes its day off, its time with it. undone: once Undo has put it back.
     */
    giveDay: (task: Task, date: LocalDate | null, blockId?: string, undone?: () => void) => {
      const [plan, due] = [planOf(task), deadlineOf(task)];
      const on = today(clock);
      return withUndo(
        async (w) => {
          const removed = blockId ? (await removeBlock(w, blockId)).writes : [];
          const fields = whenSet(task, date ? { from: date, to: null, time: plan?.time ?? null, between: plan?.between ?? null } : null, due);
          return { writes: [...removed, ...(await saveTask(w, task.id, fields, clock)).writes] };
        },
        date ? `${plan || blockId ? 'Moved' : 'Added'} ${task.title} to ${dayWords(date, on).said}, ${due && date > due ? 'after its deadline' : 'no set time'}` : `Removed ${task.title} from ${dayWords(plan!.from, on).said}`,
        { name: date ? 'Move' : 'Remove from day', subject: { type: 'task', id: task.id }, after: undone },
        { focusUndo: !!blockId },
      );
    },
    /**
     * A pick comes out of the week, and the blocks named off the calendar with it; a practice is skipped this week.
     * undone: once Undo has put it back.
     */
    takeOut: (item: Pick<Placeable, 'id' | 'title' | 'practice'>, week: LocalDate, undone?: () => void, blocks: readonly string[] = []) => {
      const from = weekSaid(week, thisWeek(clock));
      const off = blocks.length === 1 ? 'its block' : `its ${blocks.length} blocks`;
      return withUndo(async (w) => {
        if (item.practice) return skipPractice(w, week, item.practice.id, true, clock);
        const writes = (await pickChange(w, week, item.id, null, clock)).writes;
        for (const id of blocks) writes.unshift(...(await removeBlock(w, id)).writes);
        return { writes };
      }, `Removed ${item.title} from ${from}${blocks.length ? `, and ${off} from the calendar` : ''}`, { name: `Remove from ${from}`, subject: itemOf(item), after: undone });
    },
    /** Skips one set day's session this week; the practice's other days stay. */
    skipDay: (item: Placeable, week: LocalDate) =>
      withUndo((w) => skipSession(w, week, item.practice!.id, item.dates!.from, true), `Skipped ${item.title} on ${DAY_NAMES[weekday(item.dates!.from)]} this week.`, {
        name: 'Skip',
        subject: itemOf(item),
      }),
    /** Drop on work that's left over: of a repeating one off, only its missed time; anything else is dropped. undone: once Undo has put it back. */
    drop: (task: Task, missed?: QueueItem, undone?: () => void) =>
      withUndo(
        (w) => (missed ? dropWork(w, missed, clock) : closeTask(w, task.id, 'cancelled', clock)),
        missed && isRepeating(task) ? `Dropped ${task.title} on ${dayName(localDate(missed.block_start, zone))}.` : `Dropped ${task.title}.`,
        { name: 'Drop', subject: { type: 'task', id: task.id }, after: undone },
        { focusUndo: true },
      ),
    markDone: (task: Task) =>
      withUndo((w) => (task.kind === 'one_off' ? tickOneOff(w, task.id, clock) : closeTask(w, task.id, 'done', clock)), `${task.title} done`, { name: 'Mark done', subject: { type: 'task', id: task.id } }),
    /** Opens a done task again. Marked done since the window opened, the time still ahead that freed comes back too. */
    unmarkDone: (task: Task) =>
      withUndo((w) => unmarkDone(w, task.id, clock, history.marked(task)), `Unmarked ${task.title}`, { name: 'Unmark done', subject: { type: 'task', id: task.id } }),
    /**
     * Its other sessions at the old set time follow, in the same Undo. Set times load as it saves: the task popup brings
     * this file into the first load, and they aren't part of it.
     */
    keepPractice: async (blockId: string, choice: KeepChoice) => {
      const { followMessage, keepSetTime } = await import('../../../core/setTimes');
      return withUndo((w) => keepSetTime(w, blockId, choice.keep, clock), (done) => [choice.done, followMessage(done)].filter(Boolean).join(' '), {
        name: 'Keep',
        subject: block(blockId),
        ...(choice.done ? { words: choice.done } : {}),
      });
    },
    /** Shift days, in one write with one Undo. The panel that did it closes, so focus moves to Undo. */
    shiftDays: (week: LocalDate, days: readonly LocalDate[], preview: ShiftPreview, choices: ShiftChoices) => {
      let counts: ShiftCounts | undefined;
      return withUndo(
        async (w) => {
          const done = await applyShiftDays(w, week, days, preview, choices, clock);
          counts = done.counts;
          return done.reverse;
        },
        () => shiftMessage(counts!, days.length),
        { name: 'Shift days', subject: { type: 'week_plan', id: weekPlanId(week) } },
        { focusUndo: true },
      );
    },
    /** A day kept free goes back to taking suggestions. Its chip goes, so focus moves to Undo. */
    stopKeepingFree: (week: LocalDate, date: LocalDate) =>
      withUndo((w) => keepDaysFree(w, week, [date], false), `Stopped keeping ${dayName(date)} free.`, { name: 'Stop keeping free', subject: { type: 'week_plan', id: weekPlanId(week) } }, { focusUndo: true }),
    /** Resets a week's plan, with one Undo. The button that did it goes, so focus moves to Undo. */
    reset: (week: LocalDate, message: (reverse: PlanChange) => string, undone?: () => void) =>
      withUndo((w) => resetWeek(w, week, clock), message, { name: 'Reset', subject: { type: 'week_plan', id: weekPlanId(week) }, after: undone }, { focusUndo: true }),
  };
}
