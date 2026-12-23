// Every change Week makes, as one transaction each with its message and Undo. Both layouts share it.

import { moveBlock, placeBlock, placeSession, removeBlock, skipPractice, skipSession, unscheduleBlock } from '../../../core/blocks';
import { formatTimeOfDay, formatWeekday, formatWeekdayLong, localDate, nowInstant, weekday } from '../../../core/dates';
import { betweenOf, dayFields } from '../../../core/dayList';
import type { PlanChange } from '../../../core/plan';
import { sessionDay, weekPickId, weekPlanId } from '../../../core/records';
import type { Writer } from '../../../core/records';
import { slotInstants } from '../../../core/slots';
import type { Slot } from '../../../core/slots';
import { dropWork, keepWork } from '../../../core/queue';
import type { QueueItem } from '../../../core/queue';
import { isRepeating } from '../../../core/schedule';
import { closeTask, tickOneOff } from '../../../core/tasks';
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
import { sessionFor } from './data';
import type { Placeable } from './data';
import { oneSentence } from '../../../core/sentence';

/** "Moved 3 blocks: 2 to other days, 1 to To schedule.", or with nothing moved in the week, "Kept 2 days free." */
export function shiftMessage(c: ShiftCounts, days: number): string {
  const kinds: [number, string][] = [
    [c.moved, 'to other days'],
    [c.toSchedule, 'to To schedule'],
    [c.nextWeek, 'to next week'],
    [c.dropped, 'dropped'],
  ];
  const parts = kinds.filter(([n]) => n > 0);
  const all = parts.reduce((sum, [n]) => sum + n, 0);
  const each = (count: (n: number) => string) => parts.map(([n, where]) => `${count(n)} ${where}`).join(', ');
  // Blocks that stayed in the week lead; a day kept free with none moved within it says what became of its blocks.
  if (c.moved) return parts.length === 1 ? `Moved ${plural(all, 'block')} to other days.` : `Moved ${plural(all, 'block')}: ${each(String)}.`;
  return `Kept ${plural(days, 'day')} free${all ? `: ${each((n) => plural(n, 'block'))}` : ''}.`;
}

/** A placed block as both layouts hold it. */
interface Placed extends Slot {
  id: string;
  title: string;
  practice_id?: string | null;
}

export function useWeekActions() {
  const { clock } = useApp();
  const toast = useToast();
  const { run } = useMutation((w, fn: (w: Writer) => Promise<PlanChange>) => fn(w));
  // A change with Undo comes back with what it wrote, for the undo history.
  const { run: record, withUndo } = useUndoable();
  const zone = clock.zone();
  const block = (id: string) => ({ type: 'time_block' as const, id });
  const itemOf = (item: Placeable) => (item.practice ? { type: 'practice' as const, id: item.practice.id } : { type: 'task' as const, id: item.id });

  const at = (slot: Slot) => `${dayName(slot.date)}, ${formatTimeOfDay(slot.start)}`;
  const already = (title: string, date: LocalDate) => toast.show(`Couldn't place ${title}: it's already on ${DAY_NAMES[weekday(date)]}.`);

  return {
    /** Saves as you go, with no message: the block shows where it landed. */
    move: (id: string, slot: Slot) => run((w) => moveBlock(w, id, slotInstants(slot, zone))),
    moveWithUndo: (id: string, title: string, slot: Slot, undone?: () => void) => withUndo((w) => moveBlock(w, id, slotInstants(slot, zone)), `Moved ${title} to ${at(slot)}.`, { name: 'Move', subject: block(id), after: undone }),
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
      const to = `${formatWeekday(slot.date)}, ${formatTimeOfDay(slot.start)}`;
      return !!(await withUndo((w) => moveBlock(w, b.id, slotInstants(slot, zone)), `Moved ${DAY_NAMES[weekday(day)]}'s ${b.title} to ${to}, this week only.`, { name: 'Move', subject: block(b.id) }));
    },
    /** The control that removed it goes with the block, so focus moves to Undo. */
    remove: (id: string, title: string) => withUndo((w) => removeBlock(w, id), `Removed ${title} from the calendar.`, { name: 'Remove', subject: block(id) }, { focusUndo: true }),
    /** A set day's session is placed for its own day, wherever it lands; a day with one of its sessions refuses another. */
    place: async (item: Placeable, slot: Slot) => {
      const times = slotInstants(slot, zone);
      const done = await record((w) => (item.practice ? placeSession(w, item.practice.id, times, clock, sessionFor(item, slot.date)) : placeBlock(w, item.id, times, clock)));
      if (!done) return undefined;
      if (!done.reverse.writes.length) return void already(item.title, slot.date);
      toast.show(`Placed ${item.title} on ${at(slot)}.`, { step: { name: 'Place', subject: itemOf(item), ...done } });
      return done.reverse;
    },
    /** Off the calendar and back to schedule, still in the week. */
    unschedule: (id: string, title: string, week: LocalDate) => withUndo((w) => unscheduleBlock(w, id, week, clock), `Moved ${title} to To schedule.`, { name: 'Remove from calendar', subject: block(id) }, { focusUndo: true }),
    /**
     * A task given a day with no time, dropped on that day's band: a card from To schedule, or a block, which comes off
     * the calendar. A deadline or a time range keeps to the new day.
     */
    giveDay: (task: Task, date: LocalDate, blockId?: string) =>
      withUndo(
        async (w) => {
          const removed = blockId ? (await removeBlock(w, blockId)).writes : [];
          const fields = dayFields(date, null, { deadline: task.deadline === true, between: betweenOf(task) });
          return { writes: [...removed, { type: 'task', id: task.id, fields: await w.set('task', task.id, fields) }] };
        },
        `Moved ${task.title} to ${formatWeekdayLong(date)}, no set time.`,
        { name: 'Move', subject: { type: 'task', id: task.id } },
        { focusUndo: !!blockId },
      ),
    /** A pick comes out of the week; a practice is skipped this week. */
    takeOut: (item: Placeable, week: LocalDate) =>
      withUndo(async (w) => {
        if (item.practice) return skipPractice(w, week, item.practice.id, true, clock);
        const id = weekPickId(week, item.id);
        return { writes: [{ type: 'week_pick', id, fields: await w.set('week_pick', id, { deleted_at: nowInstant(clock) }) }] };
      }, `Removed ${item.title} from this week.`, { name: 'Remove from this week', subject: itemOf(item) }),
    /** Skips one set day's session this week; the practice's other days stay. */
    skipDay: (item: Placeable, week: LocalDate) =>
      withUndo((w) => skipSession(w, week, item.practice!.id, item.dates!.from, true), `Skipped ${item.title} on ${DAY_NAMES[weekday(item.dates!.from)]} this week.`, {
        name: 'Skip',
        subject: itemOf(item),
      }),
    /** Still want this? answered yes: the work reads as fresh again, and its times show. Focus moves to Undo. */
    keep: (q: QueueItem) => withUndo((w) => keepWork(w, q, clock), `Kept ${q.title}.`, { name: 'Keep', subject: { type: 'task', id: q.id } }, { focusUndo: true }),
    /** Drop on work that didn't get done: a repeating one off drops only that missed time; anything else is dropped. */
    drop: (q: QueueItem, task: Task | undefined) =>
      withUndo(
        (w) => dropWork(w, q, clock),
        task && isRepeating(task) ? `Dropped ${q.title} on ${dayName(localDate(q.block_start, zone))}.` : `Dropped ${q.title}.`,
        { name: 'Drop', subject: { type: 'task', id: q.id } },
        { focusUndo: true },
      ),
    markDone: (task: Task) =>
      withUndo((w) => (task.kind === 'one_off' ? tickOneOff(w, task.id, clock) : closeTask(w, task.id, 'done', clock)), `Marked ${task.title} done.`, { name: 'Mark done', subject: { type: 'task', id: task.id } }),
    /**
     * Its other sessions at the old set time follow, in the same Undo. Set times load as it saves: the task popup brings
     * this file into the first load, and they aren't part of it.
     */
    keepPractice: async (blockId: string, choice: KeepChoice) => {
      const { followMessage, keepSetTime } = await import('../../../core/setTimes');
      return withUndo((w) => keepSetTime(w, blockId, choice.keep, clock), (done) => oneSentence(choice.done, followMessage(done)), {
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
