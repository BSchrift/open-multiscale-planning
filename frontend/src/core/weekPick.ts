// A task's place in this week and the next: added to it, as Pick tasks, Process and Capture add one, or with a block still
// to come there. The task popup shows and changes it.

import { removeBlock } from './blocks';
import type { Clock } from './clock';
import { addWeeks, blockMinutes, localDate, nowInstant, thisWeek, weekStart } from './dates';
import type { Sql } from './db';
import { bringBack } from './later';
import { applyPlanChange, minutesLeft } from './plan';
import type { PlanChange, RecordWrite } from './plan';
import { getRecord, setWeekPick, weekPickId } from './records';
import type { Writer } from './records';
import { GRID } from './slots';
import { scheduledWork } from './tasks';
import type { LocalDate, Minutes, Task, TimeBlock } from './types';

/** A pick put in, changed or taken out, with what puts it back. Schedule's Remove from this week takes one out too. */
export async function pickChange(w: Writer, week: LocalDate, taskId: string, minutes: Minutes | null, clock: Clock): Promise<PlanChange> {
  const id = weekPickId(week, taskId);
  const had = await getRecord(w.sql, 'week_pick', id);
  if (!had || had.deleted_at) {
    if (minutes === null) return { writes: [] };
    await setWeekPick(w, week, taskId, minutes);
    return { writes: [{ type: 'week_pick', id, fields: { deleted_at: nowInstant(clock) } }] };
  }
  return applyPlanChange(w, { writes: [{ type: 'week_pick', id, fields: minutes === null ? { deleted_at: nowInstant(clock) } : { minutes } }] });
}

/** This week, or the next. */
type Which = 'this' | 'next';

/** What a task has in a week: its minutes there, or null when it isn't added to it, and its blocks still to come. */
interface TaskWeek {
  week: LocalDate;
  minutes: Minutes | null;
  blocks: TimeBlock[];
}

export async function taskWeeks(sql: Sql, taskId: string, clock: Clock): Promise<Record<Which, TaskWeek>> {
  const { blocks, picks } = await scheduledWork(sql, [taskId], clock);
  const of = (week: LocalDate): TaskWeek => ({
    week,
    minutes: picks.find((p) => p.week_start === week)?.minutes ?? null,
    blocks: blocks.filter((b) => weekStart(localDate(b.start, clock.zone())) === week),
  });
  return { this: of(thisWeek(clock)), next: of(addWeeks(thisWeek(clock), 1)) };
}

/** The week a task is in, the sooner when it's in both: one it's added to, else one with a block still to come. */
export const weekIn = (weeks: Record<Which, TaskWeek>): Which | null => {
  const which = ['this', 'next'] as const;
  return which.find((k) => weeks[k].minutes !== null) ?? which.find((k) => weeks[k].blocks.length > 0) ?? null;
};

const timeOn = (blocks: readonly TimeBlock[]) => blocks.reduce((sum, b) => sum + blockMinutes(b), 0);

/**
 * Moves a task from the week it's in to the other, or into one, or out. It takes the minutes it had there with it, on top
 * of what the other week has, else all it has left, and never more than that, less its time on blocks that stay in the
 * week it leaves. `off` takes those off the calendar too. One set to Later comes back, as when Pick adds it. Returns the
 * exact reverse.
 */
export async function setTaskWeek(w: Writer, task: Task, from: Which | null, to: Which | null, off: boolean, clock: Clock): Promise<PlanChange> {
  const weeks = await taskWeeks(w.sql, task.id, clock);
  const writes: RecordWrite[] = [];
  const did = (change: PlanChange) => void writes.unshift(...change.writes);
  const left = from && weeks[from];
  if (left) {
    if (off) for (const b of left.blocks) did(await removeBlock(w, b.id));
    did(await pickChange(w, left.week, task.id, null, clock));
  }
  if (to) {
    const kept = left && !off ? timeOn(left.blocks) : 0;
    // With no estimate it counts as Process counts it: an hour in a project, half an hour in One offs.
    const most = (minutesLeft(task) || (task.kind === 'project' ? 60 : 30)) - kept;
    const there = Math.max(weeks[to].minutes ?? 0, timeOn(weeks[to].blocks));
    const minutes = left?.minutes ? Math.min(most, there + left.minutes - kept) : most;
    did(await pickChange(w, weeks[to].week, task.id, Math.max(GRID, there, minutes), clock));
    if (task.later_on) did(await bringBack(w, [task.id]));
  }
  return { writes };
}
