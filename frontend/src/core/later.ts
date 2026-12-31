// Later: a mark that parks a one off without a repeat, or a task in a goal's backlog, out of the live lists until it's
// for now again. It's two fields on the task: later_on, the day it was set, and later_until, the day it comes back, or
// none. The task keeps its home, and comes back on its day, when it's picked for a week, or from the stretch review.
// Nothing else is stored: Back is worked out from later_until.
//
// A deadline stays, since it only says when the task must be done by, and brings it back three days before, when Today
// starts listing it. Apps from before the plan and the deadline were apart show such a task live, with its deadline.
//
// For now wins. A date, a pick or a block written after the mark, by any device or a released app, makes the task live
// again, and taking that date off again doesn't bring the mark back. Whether a date came after the mark is told by
// their field clocks, and picks and blocks are records of their own, so the reads that list Later tasks take their data
// through queries.ts's laterData, which leaves the mark out when one of those says for now. isLater does the rest from
// the task alone.

import { isBacklog } from './backlog';
import type { Clock } from './clock';
import { addDays, formatDate, formatWeekday, formatWeekdayLong, nowInstant, thisWeek, today, weekStart } from './dates';
import { DEADLINE_LEAD_DAYS } from './dayList';
import { applyPlanChange, nextStretch } from './plan';
import type { CadenceSettings, PlanChange, RecordWrite } from './plan';
import { futureBlocks, futurePicks } from './queries';
import { getRecord } from './records';
import { deadlineOf, planOf, setOnceDates } from './schedule';
import type { WhenFields } from './schedule';
import type { Writer } from './records';
import type { Fields, LocalDate, Task } from './types';

/** How long a task that came back on its day says Back. */
export const BACK_DAYS = 7;

/** Whether a task can be set to Later: a one off without a repeat, or a task in a goal's backlog. */
export function canBeLater(task: Pick<Task, 'kind' | 'project_id' | 'schedule'>): boolean {
  if (task.kind === 'one_off') return !task.schedule || task.schedule.type === 'once';
  return task.kind === 'project' && !!task.project_id && isBacklog({ id: task.project_id });
}

/** The day a task with a deadline is back in the live lists by, or null with none. */
const backBy = (task: WhenFields): LocalDate | null => {
  const due = deadlineOf(task);
  return due && addDays(due, -DEADLINE_LEAD_DAYS);
};

/** The day a Later task comes back: the one chosen, or three days before its deadline if that's sooner. */
export function laterUntil(task: WhenFields & Pick<Task, 'later_until'>): LocalDate | null {
  const [until, by] = [task.later_until ?? null, backBy(task)];
  return until && by ? (until < by ? until : by) : (until ?? by);
}

/** Whether a task can wait in Later yet: not once its deadline is near enough to bring it straight back. */
export const canWait = (task: WhenFields, on: LocalDate) => !((backBy(task) ?? '9999') <= on);

/** A day it's planned for, or a date an older app gave without one of its own. */
const hasDate = (task: Task) => !!planOf(task) || (!!task.next_due && !deadlineOf(task));

const open = (task: Task) => !task.done_at && !task.cancelled_at && !task.deleted_at;

/** Whether a task, read through laterData, is Later today: marked, open, one that can be, planned for no day, and not yet back. */
export function isLater(task: Task, on: LocalDate): boolean {
  const until = laterUntil(task);
  return !!task.later_on && open(task) && canBeLater(task) && !hasDate(task) && !(until && until <= on);
}

/** The day a Later task came back on its own, while it says Back, else null. */
export function backSince(task: Task, on: LocalDate): LocalDate | null {
  const until = laterUntil(task);
  if (!task.later_on || !until || until > on || addDays(until, BACK_DAYS) <= on) return null;
  return open(task) && canBeLater(task) && !hasDate(task) ? until : null;
}

/** What goes with a date: its time of day, deadline and time range only mean something on it. */
const ON_A_DATE: readonly (keyof Task)[] = ['time', 'deadline', 'between_from', 'between_to', 'planned_for'];

/**
 * Sets tasks to Later, back on `until` or with no date, and in the same change takes off what says they're for now:
 * the day they're planned for, their picks from this week on and their blocks not yet started, as closeTask does. A
 * deadline stays, and brings one back three days before if that's sooner. The date's fields are written even where this
 * device has none, or has only the deadline, so a date another device gave first loses to the mark whichever syncs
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
    const due = deadlineOf(task);
    const extras = Object.fromEntries(ON_A_DATE.filter((f) => task[f] != null && !(due && f === 'deadline')).map((f) => [f, null]));
    const fields: Fields<'task'> = {
      later_on: today(clock),
      later_until: laterUntil({ ...task, later_until: until }),
      ...(due ? { ...setOnceDates(due, null), deadline: true } : { schedule: null, next_due: null }),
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

/** Its line where its estimate would follow: when it comes back, as "Until Mar 1", or "No date". */
export const untilWords = (until: LocalDate | null | undefined) => (until ? `Until ${formatDate(until)}` : 'No date');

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
