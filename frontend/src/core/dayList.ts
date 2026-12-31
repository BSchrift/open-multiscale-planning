// A day's list: the tasks given that day with nothing placed on the calendar, worked out from each task, its blocks and
// its finishes, with nothing stored. A task can be planned for a day, a run of days or a time range on one day, and,
// apart from that, have a deadline (planOf and deadlineOf in schedule.ts). The deadline only says when it must be done by:
// with no day of its own still ahead, a task shows as due from three days before, its time not counted, and it's never kept
// out of the week's work for having one. Missed, a plan reads From Mon and a must Overdue, on Today until it's done or
// moved, and once its week is over it waits in beforeThisWeek for a new time.

import type { Clock } from './clock';
import { addDays, instantMs, localDate, localToMs, monthEnd, today, weekStart } from './dates';
import { deadlineOf, dueAsOf, isRepeating, planOf, setOnceDates, windowEnd } from './schedule';
import type { Between } from './schedule';
import type { BlockResult, Fields, Instant, LocalDate, Task, TaskCompletion } from './types';

export { betweenOf } from './schedule';
export type { Between } from './schedule';

/** How many days before its day a deadline joins the list. */
export const DEADLINE_LEAD_DAYS = 3;

const MINUTES_PER_DAY = 24 * 60;

/**
 * Why a task is on a day's list: its own day; a day of its run; a deadline due that day or soon after; a time range
 * that day; or, on Today, a plan left from earlier this week (carried) or a must whose time has passed (overdue).
 */
export type DayReason = 'own' | 'run' | 'deadline' | 'range' | 'carried' | 'overdue';

/** The parts of a block the list reads: blocksInRange's rows have them. */
export interface DayBlock {
  task_id: string | null;
  start: Instant;
  end: Instant;
  result: BlockResult | null;
}

export interface DayListRow {
  task: Task;
  reason: DayReason;
  /** Its day: the one it was given, a run's last, or a deadline's or a time range's. From Mon and Overdue name it. */
  day: LocalDate;
  /** A run's first day, with day its last. */
  from?: LocalDate;
  between?: Between;
  /** Its deadline, where the day it's listed for is its plan's: 'Due Fri' beside its estimate. */
  due?: LocalDate;
  /** Here only because it's due, with no day it's planned for: its time isn't counted as the day's. */
  unplanned?: true;
  /** Ticked on the day, so it folds away under "N done". */
  done: boolean;
  /** What it says in place of its estimate (NoDayRow). */
  news?: string;
  /** Why it's here, on the line under its name, beside what gives it a time: 'Not done Nov 1'. */
  why?: string;
  /** A repeating one off's finish that day, which unticking it removes. */
  completion?: TaskCompletion;
}

/** A task with no day, as the end of a day's list shows it under No day yet: `day` is the day shown. */
export interface NoDayRow extends DayListRow {
  /** Why it's waiting, where that's news: 'Not done Nov 1', or '1h of 3h left' with the rest on the calendar. */
  news: string;
  /** Whether it can be given a day (canHaveDay). */
  canHaveDay: boolean;
  /** Whether it was added to the week, so it can be taken out of it. */
  picked?: boolean;
}

/** When a task is planned for and due, as of a day. */
interface When {
  plan: { from: LocalDate; to: LocalDate; between: Between | null } | null;
  /** The day it must be done by. A repeat with a deadline has only this: each of its dates is one. */
  due: LocalDate | null;
}

/** Why a time range can't be used, or null. */
export function validateBetween(b: Between): string | null {
  return b.from != null && b.to != null && b.to <= b.from ? 'The end time must be after the start time.' : null;
}

/**
 * The fields for a task's day: one day or a run, a deadline on one day, or a time range on one day, which clears a set
 * time. Fields merge one by one, so each writes the others empty, and a range's two ends go together. A run is a plan
 * with neither. No day clears them all.
 */
export function dayFields(from: LocalDate | null, to: LocalDate | null = null, opts: { deadline?: boolean; between?: Between | null } = {}): Fields<'task'> {
  const one = !!from && (!to || to === from);
  const between = one && opts.between && (opts.between.from != null || opts.between.to != null) ? opts.between : null;
  return {
    ...setOnceDates(from, to),
    deadline: one && !between && opts.deadline ? true : null,
    between_from: between?.from ?? null,
    between_to: between?.to ?? null,
    ...(between ? { time: null } : {}),
  };
}

/** The local midnight a day ends at. */
const dayEndMs = (day: LocalDate, zone: string) => localToMs(addDays(day, 1), 0, zone);

/**
 * When a task is planned for and due as of a day: a one-time task's plan and deadline, or a repeat's date as of then
 * (dueAsOf), a window across its days, which is its deadline instead when it has one. Null with neither.
 */
function whenOf(task: Task, asOf: LocalDate): When | null {
  const s = task.schedule;
  if (!s) return null;
  if (s.type === 'once') {
    const [plan, due] = [planOf(task), deadlineOf(task)];
    return plan || due ? { plan: plan && { from: plan.from, to: plan.to ?? plan.from, between: plan.between }, due } : null;
  }
  const from = dueAsOf(task, asOf);
  const to = s.type === 'window' ? windowEnd(s, from) : s.type === 'seasonal' && from ? monthEnd(from) : from;
  if (!from || !to) return null;
  return from === to && task.deadline === true ? { plan: null, due: from } : { plan: { from, to, between: null }, due: null };
}

/** When a range's time is up: its end, or the end of its day with none. */
const rangeEndMs = (day: LocalDate, { to }: Between, zone: string) => (to === null ? dayEndMs(day, zone) : localToMs(day, to, zone));

/**
 * Why a task is on day's list, or null when it isn't. `at` is now, or when it was ticked, so a must done in time keeps
 * its kind. A leftover shows only on Today, and only from this week; a deadline's lead days only from today on, and only
 * with no day it's planned for still ahead, since it waits for that one.
 */
function reasonOn({ plan, due }: When, day: LocalDate, todayDate: LocalDate, at: number, zone: string): DayReason | null {
  const week = weekStart(todayDate);
  const leftover = (from: LocalDate) => day === todayDate && from < day && from >= week;
  const late = !!due && at >= dayEndMs(due, zone);
  if (plan?.between) {
    const missed = at >= rangeEndMs(plan.from, plan.between, zone);
    if (plan.from === day) return missed ? 'overdue' : 'range';
    if (leftover(plan.from)) return 'overdue';
  } else if (plan && plan.from <= day && day <= plan.to) {
    if (due === day) return late ? 'overdue' : 'deadline';
    if (late && day === todayDate) return 'overdue';
    return plan.from === plan.to ? 'own' : 'run';
  }
  if (plan && plan.to >= todayDate) return null;
  if (due) {
    if (due === day) return late ? 'overdue' : 'deadline';
    if (leftover(due)) return 'overdue';
    if (day >= todayDate && day < due && day >= addDays(due, -DEADLINE_LEAD_DAYS)) return 'deadline';
  }
  return plan && leftover(plan.to) ? 'carried' : null;
}

/** A row's day, and what else the list says of it, from why it's there. */
function rowOf(task: Task, { plan, due }: When, reason: DayReason, on: LocalDate): Omit<DayListRow, 'done'> {
  const forDue = !!due && (reason === 'deadline' || (reason === 'overdue' && !plan?.between));
  return {
    task,
    reason,
    day: forDue ? due : plan!.to,
    ...(!forDue && plan!.from !== plan!.to ? { from: plan!.from } : {}),
    ...(!forDue && plan!.between ? { between: plan!.between } : {}),
    ...(!forDue && due ? { due } : {}),
    ...(forDue && !(plan && plan.from <= on && on <= plan.to) && !isRepeating(task) ? { unplanned: true as const } : {}),
  };
}

/**
 * Whether a block keeps a task off the list: any block not answered Partly or Not done does. A repeat's block counts
 * only for the date it's on now or later, or while still to come or under way, so an earlier date's leaves it be.
 */
function held(blocks: readonly DayBlock[] | undefined, task: Task, occurrence: LocalDate, now: number, zone: string): boolean {
  return !!blocks?.some(
    (b) => b.result !== 'partly' && b.result !== 'not' && (!isRepeating(task) || localDate(b.start, zone) >= occurrence || instantMs(b.end) > now),
  );
}

/** The day a block has to be on or after to be for a repeat's date. */
const firstDay = ({ plan, due }: When): LocalDate => plan?.from ?? due!;

function byTask(blocks: readonly DayBlock[]): Map<string, DayBlock[]> {
  const map = new Map<string, DayBlock[]>();
  for (const b of blocks) if (b.task_id) (map.get(b.task_id) ?? map.set(b.task_id, []).get(b.task_id)!).push(b);
  return map;
}

const listed = (t: Task) => t.kind !== 'planning' && !t.deleted_at && !t.cancelled_at && !t.became;

/** Overdue; today's ranges by start; deadlines due that day; leftovers, oldest first; the day's own; later deadlines. */
function rank(r: DayListRow, day: LocalDate): [number, string, number] {
  switch (r.reason) {
    case 'overdue':
      return [0, r.day, r.between?.from ?? 0];
    case 'range':
      return [1, '', r.between?.from ?? 0];
    case 'deadline':
      return r.day === day ? [2, '', 0] : [5, r.day, 0];
    case 'carried':
      return [3, r.day, 0];
    default:
      return [4, '', 0];
  }
}

function compare(a: DayListRow, b: DayListRow, day: LocalDate): number {
  const [ra, rb] = [rank(a, day), rank(b, day)];
  for (let i = 0; i < ra.length; i++) if (ra[i] !== rb[i]) return ra[i]! < rb[i]! ? -1 : 1;
  return a.task.id < b.task.id ? -1 : a.task.id > b.task.id ? 1 : 0;
}

function latestFinish(completions: readonly TaskCompletion[], taskId: string, day: LocalDate, zone: string): TaskCompletion | undefined {
  return completions
    .filter((c) => c.task_id === taskId && !c.deleted_at && localDate(c.done_at, zone) === day)
    .reduce<TaskCompletion | undefined>((best, c) => (!best || c.done_at > best.done_at ? c : best), undefined);
}

/**
 * A day's list, in order, then what was ticked that day, oldest tick first. A task with a block that holds it isn't on
 * it. Pass the day's finishes, and the blocks that can hold a task (held): every block of a one-time task, and of a
 * repeat only those on or after its date as of the day, or not yet over, so a repeat's years of past blocks stay unread.
 */
export function dayList(tasks: readonly Task[], blocks: readonly DayBlock[], completions: readonly TaskCompletion[], day: LocalDate, clock: Clock): DayListRow[] {
  const zone = clock.zone();
  const now = clock.now();
  const todayDate = today(clock);
  const blocksOf = byTask(blocks);
  const open: DayListRow[] = [];
  const done: { row: DayListRow; at: number }[] = [];
  for (const task of tasks) {
    if (!listed(task)) continue;
    const finish = isRepeating(task) ? latestFinish(completions, task.id, day, zone) : undefined;
    const doneAt = isRepeating(task) ? finish?.done_at : task.done_at && localDate(task.done_at, zone) === day ? task.done_at : undefined;
    if (!isRepeating(task) && task.done_at && !doneAt) continue;
    // A repeat ticked on the day is on it for the date that tick used up.
    const when = whenOf(finish ? { ...task, next_due: finish.previous_next ?? null } : task, day);
    if (!when) continue;
    const at = doneAt ? instantMs(doneAt) : now;
    const reason = reasonOn(when, day, todayDate, at, zone);
    if (!reason || held(blocksOf.get(task.id), task, firstDay(when), now, zone)) continue;
    const row: DayListRow = {
      ...rowOf(task, when, reason, day),
      done: !!doneAt,
      ...(finish ? { completion: finish } : {}),
    };
    if (doneAt) done.push({ row, at });
    else open.push(row);
  }
  open.sort((a, b) => compare(a, b, day));
  done.sort((a, b) => a.at - b.at);
  return [...open, ...done.map((d) => d.row)];
}

/**
 * A day's open rows as Week's band draws them: each task on its own days only, so a leftover, an earlier must Overdue on
 * Today, or a deadline's lead days aren't drawn twice across the week. A missed plan stays on its day, and a plan for a day
 * after its deadline on that one, Overdue or not.
 */
export function bandRows(tasks: readonly Task[], blocks: readonly DayBlock[], day: LocalDate, clock: Clock): DayListRow[] {
  const its = (r: DayListRow) => r.day === day || r.reason === 'run' || r.reason === 'own' || (r.reason === 'overdue' && !r.unplanned && !isRepeating(r.task) && !!planOn(r.task, day));
  return dayList(tasks, blocks, [], day, clock).filter((r) => !r.done && r.reason !== 'carried' && its(r));
}

/** Whether a day is one a one-time task is planned for. */
const planOn = (task: Task, day: LocalDate): boolean => ((p) => !!p && p.from <= day && day <= (p.to ?? p.from))(planOf(task));

/** A time range as a timeline draws it: its rail across its hours, missed once its end has gone and it isn't done. */
export interface DayRange {
  task: Task;
  between: Between;
  missed: boolean;
  done: boolean;
}

/**
 * The time ranges on a day, for its timeline, earliest first. A rail stays when its task gets a block, inside the range
 * or not, so blocks don't take it away as they take a row off the list; a ticked one stays, done.
 */
export function rangesOn(tasks: readonly Task[], day: LocalDate, clock: Clock): DayRange[] {
  const zone = clock.zone();
  const now = clock.now();
  const out: DayRange[] = [];
  for (const task of tasks) {
    if (!listed(task)) continue;
    const plan = whenOf(task, day)?.plan;
    if (!plan?.between || plan.from !== day) continue;
    const done = !!task.done_at;
    out.push({ task, between: plan.between, done, missed: !done && now >= rangeEndMs(day, plan.between, zone) });
  }
  return out.sort((a, b) => (a.between.from ?? 0) - (b.between.from ?? 0) || (a.between.to ?? MINUTES_PER_DAY) - (b.between.to ?? MINUTES_PER_DAY));
}

/**
 * Whether an open task has a day it's planned for, a run or a time range, the last of whose days is from this week's
 * start on. Unscheduled and Needs a new time leave such a task to that day's list. A day before this week counts as none,
 * so the task waits there for a new time, and so does a deadline, which plans nothing. A repeat's date is its plan, a
 * deadline or not.
 */
export function onDayList(task: Task, clock: Clock): boolean {
  if (!listed(task) || task.done_at) return false;
  const todayDate = today(clock);
  const when = whenOf(task, todayDate);
  const last = when?.plan?.to ?? (isRepeating(task) ? when?.due : null);
  return !!last && last >= weekStart(todayDate);
}

/**
 * Whether giving an open task a day would put it on that day's list: not a repeat, whose days are its schedule's, nor one
 * with a block that keeps it off (held), as with part of its time on the calendar. Pass the blocks the list is drawn from.
 */
export function canHaveDay(task: Task, blocks: readonly DayBlock[]): boolean {
  return !isRepeating(task) && !blocks.some((b) => b.task_id === task.id && b.result !== 'partly' && b.result !== 'not');
}

/**
 * Whether a missed block of a task brings it back to a day's list rather than to Needs a new time: the task is on a
 * list this week or later, and for a repeat, the block was for the date it's on now or a later one, since a block of an
 * earlier date waits in Needs a new time, where Delete drops just that missed time.
 */
export function backOnList(task: Task, blockStart: Instant, clock: Clock): boolean {
  if (!onDayList(task, clock)) return false;
  const when = isRepeating(task) && whenOf(task, today(clock));
  return !when || localDate(blockStart, clock.zone()) >= firstDay(when);
}

/**
 * What is left from before this week, oldest first: the plans, deadlines and ranges whose day went by in an earlier
 * week, still open and not on the calendar. Today's list leaves them out; they wait for a new time instead. Planning
 * passes the week it plans, so planning next week also takes in what this week left.
 */
export function beforeThisWeek(tasks: readonly Task[], blocks: readonly DayBlock[], clock: Clock, week = weekStart(today(clock))): DayListRow[] {
  const zone = clock.zone();
  const now = clock.now();
  const todayDate = today(clock);
  const blocksOf = byTask(blocks);
  const rows: DayListRow[] = [];
  for (const task of tasks) {
    if (!listed(task) || task.done_at) continue;
    const when = whenOf(task, todayDate);
    if (!when) continue;
    const { plan, due } = when;
    // Planned from then on, or due then with no day gone by, it isn't left over.
    if ((plan?.to ?? due!) >= week) continue;
    if (held(blocksOf.get(task.id), task, firstDay(when), now, zone)) continue;
    rows.push({ ...rowOf(task, when, plan?.between || (due && due < week) ? 'overdue' : 'carried', todayDate), done: false });
  }
  return rows.sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : a.task.id < b.task.id ? -1 : 1));
}
