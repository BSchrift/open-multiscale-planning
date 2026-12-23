// Later: a mark that parks a one off without a repeat, or a task in a goal's backlog, out of the live lists until it's
// for now again. It's two fields on the task: later_on, the day it was set, and later_until, the day it comes back, or
// none. The task keeps its home, and comes back on its day, when it's picked for a week, or from the stretch review.
// Nothing else is stored: Back is worked out from later_until.
//
// For now wins. A date, a pick or a block written after the mark, by any device or a released app, makes the task live
// again, and taking that date off again doesn't bring the mark back. Whether a date came after the mark is told by
// their field clocks, and picks and blocks are records of their own, so the reads that list Later tasks take their data
// through queries.ts's laterData, which leaves the mark out when one of those says for now. isLater does the rest from
// the task alone.

import { isBacklog } from './backlog';
import type { Clock } from './clock';
import { addDays, dayWordsMid, formatDate, formatWeekday, formatWeekdayLong, nowInstant, thisWeek, today, weekStart } from './dates';
import { applyPlanChange, nextStretch } from './plan';
import type { CadenceSettings, PlanChange, RecordWrite } from './plan';
import { futureBlocks, futurePicks } from './queries';
import { getRecord } from './records';
import type { Writer } from './records';
import type { Fields, LocalDate, Task } from './types';

/** How long a task that came back on its day says Back. */
export const BACK_DAYS = 7;

/** Whether a task can be set to Later: a one off without a repeat, or a task in a goal's backlog. */
export function canBeLater(task: Pick<Task, 'kind' | 'project_id' | 'schedule'>): boolean {
  if (task.kind === 'one_off') return !task.schedule || task.schedule.type === 'once';
  return task.kind === 'project' && !!task.project_id && isBacklog({ id: task.project_id });
}

/** A date or a range. A released app's undated schedule, { type: 'once', from: null, to: null }, is none. */
const hasDate = (task: Pick<Task, 'schedule' | 'next_due'>) => !!task.next_due || (task.schedule?.type === 'once' && !!task.schedule.from);

const open = (task: Task) => !task.done_at && !task.cancelled_at && !task.deleted_at;

/** Whether a task, read through laterData, is Later today: marked, open, one that can be, undated, and not yet back. */
export function isLater(task: Task, on: LocalDate): boolean {
  return !!task.later_on && open(task) && canBeLater(task) && !hasDate(task) && !(task.later_until && task.later_until <= on);
}

/** The day a Later task came back on its own, while it says Back, else null. */
export function backSince(task: Task, on: LocalDate): LocalDate | null {
  const until = task.later_until;
  if (!task.later_on || !until || until > on || addDays(until, BACK_DAYS) <= on) return null;
  return open(task) && canBeLater(task) && !hasDate(task) ? until : null;
}

/** What goes with a date: its time of day, deadline and time range only mean something on it. */
const ON_A_DATE: readonly (keyof Task)[] = ['time', 'deadline', 'between_from', 'between_to'];

/**
 * Sets tasks to Later, back on `until` or with no date, and in the same change takes off what says they're for now:
 * their date, their picks from this week on and their blocks not yet started, as closeTask does. The date's fields are
 * written even where this device has none, so a date another device gave first loses to the mark whichever syncs
 * first, and so a released app's edit that leaves next_due empty sends nothing for it and leaves the mark standing.
 * Tasks that can't be Later are left alone. Returns the exact reverse, for Undo.
 */
export async function setLater(w: Writer, ids: readonly string[], until: LocalDate | null, clock: Clock): Promise<PlanChange> {
  const now = nowInstant(clock);
  const week_start = thisWeek(clock);
  const writes: RecordWrite[] = [];
  for (const id of ids) {
    const task = await getRecord(w.sql, 'task', id);
    if (!task || !canBeLater(task)) continue;
    const extras = Object.fromEntries(ON_A_DATE.filter((f) => task[f] != null).map((f) => [f, null]));
    const fields: Fields<'task'> = {
      later_on: today(clock),
      later_until: until,
      schedule: null,
      next_due: null,
      ...extras,
    };
    writes.push({ type: 'task', id, fields });
    for (const b of await futureBlocks(w.sql, { task_id: id, now }))
      writes.push({
        type: 'time_block',
        id: b.id,
        fields: { cancelled: true },
      });
    for (const p of await futurePicks(w.sql, { task_id: id, week_start })) writes.push({ type: 'week_pick', id: p.id, fields: { deleted_at: now } });
  }
  return applyPlanChange(w, { writes });
}

/** Brings Later tasks back to their live lists, clearing the mark. Returns the exact reverse, for Undo. */
export function bringBack(w: Writer, ids: readonly string[]): Promise<PlanChange> {
  return applyPlanChange(w, {
    writes: ids.map((id): RecordWrite => ({
      type: 'task',
      id,
      fields: { later_on: null, later_until: null },
    })),
  });
}

/**
 * Its line where its estimate would follow: when it comes back in the short day, "Until Mon Mar 1", "Until Fri" in the
 * six days ahead, "Until tomorrow", or "No date"; and spoken in full words, "Until Monday, March 1".
 */
export function untilWords(until: LocalDate | null | undefined, on: LocalDate): { text: string; spoken: string } {
  if (!until) return { text: 'No date', spoken: 'No date' };
  const day = dayWordsMid(until, on);
  return { text: `Until ${day.shown}`, spoken: `Until ${day.said}` };
}

/** "Back today", then "Back since Mon" for the rest of its week, and spoken with the whole weekday. */
export function backWords(since: LocalDate, on: LocalDate): { text: string; spoken: string } {
  if (since === on) return { text: 'Back today', spoken: 'Back today' };
  return {
    text: `Back since ${formatWeekday(since)}`,
    spoken: `Back since ${formatWeekdayLong(since)}`,
  };
}

/**
 * Later's choices of when to come back, before Until a date: none, next week's Monday, and the next stretch's start
 * when the person plans in stretches.
 */
export function laterChoices(settings: CadenceSettings, on: LocalDate): { until: LocalDate | null; label: string }[] {
  const monday = addDays(weekStart(on), 7);
  const pinned = (settings.plan_stretch.one_offs ?? []).some((o) => o.start > on);
  const stretch = settings.plan_cadence || pinned ? nextStretch(settings, on).start : null;
  return [
    { until: null, label: 'No date' },
    {
      until: monday,
      label: `Until ${formatWeekday(monday)}, ${formatDate(monday)}`,
    },
    ...(stretch
      ? [
          {
            until: stretch,
            label: `Until ${formatDate(stretch)}, next stretch`,
          },
        ]
      : []),
  ];
}
