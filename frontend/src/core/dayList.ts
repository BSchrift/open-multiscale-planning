// A day's list: the tasks given that day with nothing placed on the calendar, worked out from each task, its blocks and
// its finishes, with nothing stored. A task can have a day or a run of days, which is a plan; a deadline on one day; or
// a time range on one day. The last two are musts. Missed, a plan reads From Mon and a must Overdue, on Today until it's
// done or moved, and once its week is over it waits in beforeThisWeek for a new time.

import type { Clock } from './clock';
import { addDays, instantMs, isDay, localDate, localToMs, monthEnd, today, weekStart } from './dates';
import { dueAsOf, isRepeating, setOnceDates, windowEnd } from './schedule';
import type { BlockResult, Fields, Instant, LocalDate, Task, TaskCompletion, TimeOfDay } from './types';

/** How many days before its day a deadline joins the list. */
export const DEADLINE_LEAD_DAYS = 3;

const MINUTES_PER_DAY = 24 * 60;

/**
 * Why a task is on a day's list: its own day; a day of its run; a deadline due that day or soon after; a time range
 * that day; or, on Today, a plan left from earlier this week (carried) or a must whose time has passed (overdue).
 */
export type DayReason = 'own' | 'run' | 'deadline' | 'range' | 'carried' | 'overdue';

/** A time range's ends, in minutes after midnight. One may be missing: "before 4pm" or "after 2pm". */
export interface Between {
  from: TimeOfDay | null;
  to: TimeOfDay | null;
}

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

/** When a task is for, as of a day. */
interface When {
  from: LocalDate;
  to: LocalDate;
  between: Between | null;
  /** A must's end, when it's a deadline or a time range. */
  dueMs: number | null;
}

const isMinute = (v: unknown): v is TimeOfDay => Number.isInteger(v) && (v as number) >= 0 && (v as number) <= MINUTES_PER_DAY;

/** A task's time range, or null for none or one that can't be read, such as an end before its start. */
export function betweenOf(task: Pick<Task, 'between_from' | 'between_to'>): Between | null {
  const from = isMinute(task.between_from) ? task.between_from : null;
  const to = isMinute(task.between_to) ? task.between_to : null;
  if (from === null && to === null) return null;
  return from !== null && to !== null && to <= from ? null : { from, to };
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
 * When a task is for as of a day: a one-time task's dates, or a repeat's date as of then (dueAsOf), a window across its
 * days. A deadline or a range needs one day; a set time wins over a range, and a repeat takes none.
 */
function whenOf(task: Task, asOf: LocalDate, zone: string): When | null {
  const s = task.schedule;
  if (!s) return null;
  let from: LocalDate | null;
  let to: LocalDate | null;
  if (s.type === 'once') {
    from = isDay(s.from) ? s.from : null;
    to = isDay(s.to) && from && s.to > from ? s.to : from;
  } else {
    from = dueAsOf(task, asOf);
    to = s.type === 'window' ? windowEnd(s, from) : s.type === 'seasonal' && from ? monthEnd(from) : from;
  }
  if (!from || !to) return null;
  const one = from === to;
  const between = one && task.time == null && !isRepeating(task) ? betweenOf(task) : null;
  if (between) return { from, to, between, dueMs: between.to === null ? dayEndMs(from, zone) : localToMs(from, between.to, zone) };
  return { from, to, between: null, dueMs: one && task.deadline === true ? dayEndMs(from, zone) : null };
}

/**
 * Why a task is on day's list, or null when it isn't. `at` is now, or when it was ticked, so a must done in time keeps
 * its kind. A leftover shows only on Today, and only from this week; a deadline's lead days only from today on.
 */
function reasonOn(when: When, day: LocalDate, todayDate: LocalDate, at: number): DayReason | null {
  const week = weekStart(todayDate);
  if (when.dueMs !== null) {
    const missed = at >= when.dueMs;
    if (when.from === day) return missed ? 'overdue' : when.between ? 'range' : 'deadline';
    if (day === todayDate && when.from < day) return when.from >= week ? 'overdue' : null;
    const lead = !when.between && day >= todayDate && day < when.from && day >= addDays(when.from, -DEADLINE_LEAD_DAYS);
    return lead ? 'deadline' : null;
  }
  if (when.from <= day && day <= when.to) return when.from === when.to ? 'own' : 'run';
  return day === todayDate && when.to < day && when.to >= week ? 'carried' : null;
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
    const when = whenOf(finish ? { ...task, next_due: finish.previous_next ?? null } : task, day, zone);
    if (!when) continue;
    const at = doneAt ? instantMs(doneAt) : now;
    const reason = reasonOn(when, day, todayDate, at);
    if (!reason || held(blocksOf.get(task.id), task, when.from, now, zone)) continue;
    const row: DayListRow = {
      task,
      reason,
      day: when.to,
      ...(when.from !== when.to ? { from: when.from } : {}),
      ...(when.between ? { between: when.between } : {}),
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
 * Today, or a deadline's lead days aren't drawn twice across the week. A missed plan stays on its day.
 */
export function bandRows(tasks: readonly Task[], blocks: readonly DayBlock[], day: LocalDate, clock: Clock): DayListRow[] {
  return dayList(tasks, blocks, [], day, clock).filter((r) => !r.done && r.reason !== 'carried' && (r.day === day || r.reason === 'run' || r.reason === 'own'));
}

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
    const when = whenOf(task, day, zone);
    if (!when?.between || when.from !== day) continue;
    const done = !!task.done_at;
    out.push({ task, between: when.between, done, missed: !done && now >= when.dueMs! });
  }
  return out.sort((a, b) => (a.between.from ?? 0) - (b.between.from ?? 0) || (a.between.to ?? MINUTES_PER_DAY) - (b.between.to ?? MINUTES_PER_DAY));
}

/**
 * Whether an open task is on a day's list this week or later: it has a day, a run, a deadline or a time range, the last
 * of whose days is from this week's start on. Unscheduled and Needs a new time leave such a task to the list. A day
 * before this week counts as none, so the task waits there for a new time.
 */
export function onDayList(task: Task, clock: Clock): boolean {
  if (!listed(task) || task.done_at) return false;
  const todayDate = today(clock);
  const when = whenOf(task, todayDate, clock.zone());
  return !!when && when.to >= weekStart(todayDate);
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
  return !isRepeating(task) || localDate(blockStart, clock.zone()) >= (whenOf(task, today(clock), clock.zone())?.from ?? '');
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
    const when = whenOf(task, todayDate, zone);
    if (!when || when.to >= week) continue;
    if (held(blocksOf.get(task.id), task, when.from, now, zone)) continue;
    rows.push({
      task,
      reason: when.dueMs === null ? 'carried' : 'overdue',
      day: when.to,
      ...(when.from !== when.to ? { from: when.from } : {}),
      ...(when.between ? { between: when.between } : {}),
      done: false,
    });
  }
  return rows.sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : a.task.id < b.task.id ? -1 : 1));
}
