// When one offs come due, and what ticking and unticking them changes. Functions return the fields to write, for
// the caller to apply through records.ts: tick's completion goes to Writer.create with its id, so that two devices
// finishing one occurrence, or a re-tick after an untick, land on the same record.

import * as calendar from './calendarRule';
import type { CalendarRule } from './calendarRule';
import type { Clock } from './clock';
import { DAY_MS, addDays, addMonths, diffDays, formatDate, formatMinutes, formatTimeOfDay, formatWeekday, formatWeekdayLong, instantMs, isDay, isWeekday, localDate, monthStart, nowInstant, today, toInstant, weekStart } from './dates';
import { occurrenceId } from './records';
import type { Fields, Instant, LocalDate, PlannedFor, RepeatUnit, Task, TaskCompletion, TaskSchedule, TimeBlock, TimeOfDay } from './types';

const ADJECTIVE: Record<RepeatUnit, string> = { day: 'Daily', week: 'Weekly', month: 'Monthly', year: 'Yearly' };

const isCount = (n: unknown): n is number => Number.isInteger(n) && (n as number) > 0;
/** A repeat's count: the form offers at most 52 weeks or 24 months, and more would run past year 9999. */
const isRepeatCount = (n: unknown): n is number => isCount(n) && n <= 1000;
const later = (a: LocalDate | null | undefined, b: LocalDate): LocalDate => (a && a > b ? a : b);

function addUnits(date: LocalDate, n: number, unit: RepeatUnit): LocalDate {
  if (unit === 'day') return addDays(date, n);
  if (unit === 'week') return addDays(date, n * 7);
  return addMonths(date, unit === 'month' ? n : n * 12);
}

type RuleSchedule = Extract<TaskSchedule, { type: 'recurring' | 'rule' }>;

function toRule(s: RuleSchedule): CalendarRule {
  if (s.type === 'rule') return calendar.parseRule(s.rrule);
  const rule: CalendarRule = { unit: s.unit, every: s.every, months: [], monthDays: [], weekdays: s.days ?? [], nthWeekdays: [], positions: [] };
  const day = Number(s.anchor.slice(8));
  if (!rule.weekdays.length && day > 28 && (s.unit === 'month' || s.unit === 'year')) {
    // Takes the month's last day when the anchor day doesn't exist there. The anchor day alone would skip that month.
    rule.monthDays = Array.from({ length: day - 27 }, (_, i) => 28 + i);
    rule.positions = [-1];
    if (s.unit === 'year') rule.months = [Number(s.anchor.slice(5, 7))];
  }
  return rule;
}

const ruleAfter = (s: RuleSchedule, after: LocalDate) => calendar.ruleAfter(toRule(s), s.anchor, after);

// A rule's last date by a day, kept by rule and day. Week's bands ask it for each of the week's days, for every repeat,
// again after every change: on a five-year history that was most of Week's work after one. It depends on nothing else, so
// a kept answer is always right.
const rulesBefore = new Map<string, LocalDate | null>();
const RULES_KEPT = 5000;

function ruleBefore(s: RuleSchedule, day: LocalDate): LocalDate | null {
  const key = `${JSON.stringify(s)} ${day}`;
  if (!rulesBefore.has(key)) {
    if (rulesBefore.size >= RULES_KEPT) rulesBefore.clear();
    rulesBefore.set(key, calendar.ruleBefore(toRule(s), s.anchor, day));
  }
  return rulesBefore.get(key)!;
}

function seasonAfter(months: number[], after: LocalDate): LocalDate {
  const year = Number(after.slice(0, 4));
  const month = Number(after.slice(5, 7));
  const sorted = [...months].sort((a, b) => a - b);
  const coming = sorted.find((m) => m > month);
  return `${coming ? year : year + 1}-${String(coming ?? sorted[0]).padStart(2, '0')}-01`;
}

/** Why a schedule can't be used, or null. Schedules also arrive through sync, so bad ones just have no next date. */
export function validateSchedule(s: TaskSchedule): string | null {
  const repeatError = 'Choose how often it repeats.';
  const unitOk = (unit: RepeatUnit) => typeof unit === 'string' && Object.hasOwn(ADJECTIVE, unit);
  switch (s.type) {
    case 'once':
      if (!s.from && !s.to) return null;
      if (!isDay(s.from) || (s.to && !isDay(s.to))) return 'Pick a date.';
      return s.to && s.to < s.from ? 'The end date is before the start date.' : null;
    case 'recurring':
      return isRepeatCount(s.every) && unitOk(s.unit) && isDay(s.anchor) && (s.days == null || (Array.isArray(s.days) && s.days.every(isWeekday))) ? null : repeatError;
    case 'float':
      return isRepeatCount(s.every) && unitOk(s.unit) ? null : repeatError;
    case 'window':
      return isRepeatCount(s.min) && isRepeatCount(s.max) && s.max >= s.min && unitOk(s.unit) ? null : repeatError;
    case 'seasonal':
      return Array.isArray(s.months) && s.months.length > 0 && s.months.every((m) => isCount(m) && m <= 12) ? null : 'Pick a month.';
    case 'rule':
      try {
        if (!isDay(s.anchor)) throw new Error('No anchor');
        toRule(s);
        return null;
      } catch {
        return 'That calendar rule does not work.';
      }
    default:
      return repeatError;
  }
}

/** A date worked out past year 9999 isn't one. */
const dayOrNull = (d: LocalDate | null): LocalDate | null => (d && isDay(d) ? d : null);

/** The next_due to set when a task is created or its schedule changes. lastDone is its latest finish, if any. */
export function firstDue(s: TaskSchedule, day: LocalDate, lastDone?: LocalDate | null): LocalDate | null {
  return validateSchedule(s) ? null : dayOrNull(firstDate(s, day, lastDone));
}

function firstDate(s: TaskSchedule, day: LocalDate, lastDone?: LocalDate | null): LocalDate | null {
  switch (s.type) {
    case 'once':
      return s.from ?? null;
    case 'recurring':
    case 'rule':
      return ruleAfter(s, addDays(day, -1));
    case 'float':
      return lastDone ? addUnits(lastDone, s.every, s.unit) : null;
    case 'window':
      return addUnits(lastDone ?? day, s.min, s.unit);
    case 'seasonal':
      return s.months.includes(Number(day.slice(5, 7))) ? day : seasonAfter(s.months, day);
  }
}

/**
 * The next_due after a finish on doneOn. Calendar schedules use up the occurrence that was due, so finishing early
 * doesn't bring it back, and finishing late skips past what was missed. The rest count from the finish.
 */
export function nextDue(s: TaskSchedule, occurrence: LocalDate | null | undefined, doneOn: LocalDate): LocalDate | null {
  return validateSchedule(s) ? null : dayOrNull(nextDate(s, occurrence, doneOn));
}

function nextDate(s: TaskSchedule, occurrence: LocalDate | null | undefined, doneOn: LocalDate): LocalDate | null {
  switch (s.type) {
    case 'once':
      return null;
    case 'recurring':
    case 'rule':
      return ruleAfter(s, later(occurrence, doneOn));
    case 'float':
      return addUnits(doneOn, s.every, s.unit);
    case 'window':
      return addUnits(doneOn, s.min, s.unit);
    case 'seasonal':
      return seasonAfter(s.months, later(occurrence, doneOn));
  }
}

/**
 * The date a task is on as of a day. Nothing moves a missed repeat's next_due, so a calendar repeat that has come round
 * again since is on its latest date by then: a missed Monday is Monday's until the next Monday, and its next tick uses up
 * both. A repeat counted from its last finish waits on its date.
 */
export function dueAsOf(task: Pick<Task, 'schedule' | 'next_due'>, day: LocalDate): LocalDate | null {
  const s = task.schedule;
  const due = task.next_due ?? null;
  if (!s || !due || due >= day || validateSchedule(s)) return due;
  if (s.type === 'recurring' || s.type === 'rule') {
    const last = ruleBefore(s, day);
    return last && last > due ? last : due;
  }
  if (s.type === 'seasonal') {
    // The latest first of a listed month by the day, within the year before it.
    for (let back = 0; back < 12; back++) {
      const first = monthStart(addMonths(day, -back));
      if (s.months.includes(Number(first.slice(5, 7)))) return first > due ? first : due;
    }
  }
  return due;
}

/** The last day of a flexible window that opens on due. */
export function windowEnd(s: TaskSchedule, due: LocalDate | null | undefined): LocalDate | null {
  return s.type === 'window' && due ? addUnits(due, s.max - s.min, s.unit) : null;
}

export function isRepeating(task: Task): boolean {
  return !!task.schedule && task.schedule.type !== 'once';
}

/** A time range's ends, in minutes after midnight. One may be missing: "before 4pm" or "after 2pm". */
export interface Between {
  from: TimeOfDay | null;
  to: TimeOfDay | null;
}

const MINUTES_PER_DAY = 24 * 60;
const isMinute = (v: unknown): v is TimeOfDay => Number.isInteger(v) && (v as number) >= 0 && (v as number) <= MINUTES_PER_DAY;

/** A task's time range, or null for none or one that can't be read, such as an end before its start. */
export function betweenOf(task: Pick<Task, 'between_from' | 'between_to'>): Between | null {
  const from = isMinute(task.between_from) ? task.between_from : null;
  const to = isMinute(task.between_to) ? task.between_to : null;
  if (from === null && to === null) return null;
  return from !== null && to !== null && to <= from ? null : { from, to };
}

/** When a one-time task is planned for: a day, or a run to another, with a set time or a time range on one day. */
export interface Plan {
  from: LocalDate;
  to: LocalDate | null;
  time: TimeOfDay | null;
  between: Between | null;
}

/** The fields a task's plan and deadline are kept in. */
export type WhenFields = Pick<Task, 'schedule' | 'deadline' | 'time' | 'between_from' | 'between_to' | 'planned_for'>;

type PlanParts = Pick<PlannedFor, 'from' | 'to' | 'time' | 'between_from' | 'between_to'>;

/** A plan from its fields, or null with no day. A time only means something on one day, and a set time wins over a range. */
function readPlan(p: { [K in keyof PlanParts]?: PlanParts[K] | undefined }): Plan | null {
  if (!isDay(p.from)) return null;
  const to = isDay(p.to) && p.to > p.from ? p.to : null;
  const time = !to && isMinute(p.time) ? p.time : null;
  return { from: p.from, to, time, between: !to && time === null ? betweenOf(p) : null };
}

/** What a one-time task's own day holds: its plan, or its deadline when it's one. */
const ownDay = (task: WhenFields) => (task.schedule?.type === 'once' ? readPlan({ ...task.schedule, from: task.schedule.from ?? undefined, time: task.time, between_from: task.between_from, between_to: task.between_to }) : null);

/**
 * The day a one-time task must be done by, or null. A run of days or a time range in the task's own fields is a plan,
 * whatever `deadline` says, as every app has read it.
 */
export function deadlineOf(task: WhenFields): LocalDate | null {
  const own = task.deadline === true ? ownDay(task) : null;
  return own && !own.to && !own.between ? own.from : null;
}

/**
 * When a one-time task is planned for, or null: never its deadline, which says only when it must be done by. A repeat's
 * days come from its schedule, so it has neither here.
 */
export function planOf(task: WhenFields): Plan | null {
  if (deadlineOf(task) === null) return ownDay(task);
  // shortcut: an app from before planned_for that takes a deadline off and later puts one on again brings the old plan
  // back with it, since it knows nothing of the field. Compare the two fields' clocks if anyone meets it.
  // A set time is when to do it, so one beside a deadline from before the two were apart is the plan, on that day.
  return readPlan(task.planned_for ?? {}) ?? (task.time == null ? null : ownDay(task));
}

export const samePlan = (a: Plan | null, b: Plan | null) => JSON.stringify(a) === JSON.stringify(b);

function packed({ from, to, time, between }: Plan): PlannedFor {
  return {
    from,
    ...(to ? { to } : {}),
    ...(time !== null ? { time } : {}),
    ...(between?.from != null ? { between_from: between.from } : {}),
    ...(between?.to != null ? { between_to: between.to } : {}),
  };
}

/**
 * The fields that give a one-time task this plan and this deadline, either or neither, from what it has (null for a new
 * one). With a deadline the task's own day holds it and planned_for the plan, so moving one writes nothing of the other
 * and two devices can move each. Without, the task's own fields hold the plan, as they always have.
 */
export function whenSet(task: WhenFields | null, plan: Plan | null, deadline: LocalDate | null): Fields<'task'> {
  if (deadline) {
    const was = task && deadlineOf(task);
    const same = !!task && samePlan(plan, planOf(task));
    if (deadline === was && same) return {};
    // Kept where it was unless it changes, or was in the task's own fields till now.
    const kept = !!was && same && (!plan || !!task.planned_for);
    return {
      ...(deadline === was ? {} : { ...setOnceDates(deadline, null), deadline: true, between_from: null, between_to: null }),
      ...(kept ? {} : { planned_for: plan && packed(plan) }),
      ...(task?.time != null ? { time: null } : {}),
    };
  }
  const to = plan?.to ?? null;
  return {
    ...setOnceDates(plan?.from ?? null, to),
    deadline: null,
    between_from: plan?.between?.from ?? null,
    between_to: plan?.between?.to ?? null,
    ...((task?.time ?? null) === (plan?.time ?? null) ? {} : { time: plan?.time ?? null }),
    ...(task?.planned_for ? { planned_for: null } : {}),
  };
}

/** The sooner of the day a task is planned for and its deadline, which lists go by. Null with neither. */
export function soonestDay(task: WhenFields): LocalDate | null {
  const [from, due] = [planOf(task)?.from ?? null, deadlineOf(task)];
  return from && due ? (from < due ? from : due) : (from ?? due);
}

/** The deadline a task's plan ends after, or null: allowed, and said as a warning. */
export function pastDeadline(task: WhenFields): LocalDate | null {
  const [plan, due] = [planOf(task), deadlineOf(task)];
  return plan && due && (plan.to ?? plan.from) > due ? due : null;
}

/** The fields for new dates on a one-time task. Check them with validateSchedule first. */
export function setOnceDates(from: LocalDate | null, to: LocalDate | null): Fields<'task'> {
  return { schedule: { type: 'once', from, to: from && to && to !== from ? to : null }, next_due: from };
}

/**
 * The date a task keeps as it moves to a project: a single day or a range. A repeat goes, since repeats stay with One
 * offs. Older apps read dates on one offs only, so they show none on a project task, and their edits leave it be.
 */
export function projectDates(task: Pick<Task, 'schedule'>): Fields<'task'> {
  const s = task.schedule;
  return s?.type === 'once' && s.from ? setOnceDates(s.from, s.to ?? null) : { schedule: null, next_due: null };
}

/** Whether two schedules say the same, whatever order their fields arrive in. A one-time one with no date is none. */
export function sameSchedule(a: TaskSchedule | null | undefined, b: TaskSchedule | null | undefined): boolean {
  const key = (s: TaskSchedule | null | undefined) => (!s || (s.type === 'once' && !s.from) ? 'null' : JSON.stringify(s, Object.keys(s).sort()));
  return key(a) === key(b);
}

/**
 * The next_due for a schedule chosen for a task. An unchanged schedule keeps its date, even one overdue. A new one
 * counts from today, or from tomorrow when it was done today, and a float or window from the latest finish, lastDone.
 */
export function scheduledDue(s: TaskSchedule, task: Pick<Task, 'schedule' | 'next_due'>, lastDone: LocalDate | null, day: LocalDate): LocalDate | null {
  if (sameSchedule(s, task.schedule)) return task.next_due ?? null;
  return firstDue(s, lastDone === day ? addDays(day, 1) : day, lastDone);
}

/** A plan dragged to a new start. A run keeps its length, and a day its time. */
export const movePlan = (plan: Plan, from: LocalDate): Plan => ({ ...plan, from, to: plan.to && addDays(from, diffDays(plan.from, plan.to)) });

/** Whether a one-time task still to do is planned for any of these days. */
export function onceOverlaps(task: Task, start: LocalDate, end: LocalDate): boolean {
  const plan = planOf(task);
  return !!plan && !task.done_at && plan.from <= end && (plan.to ?? plan.from) >= start;
}

export interface TickResult {
  task: Fields<'task'>;
  completion: { id: string; fields: Omit<TaskCompletion, 'id'> };
}

/** A finish now, or at `done_at`, such as the end of a block answered later. */
export function tick(task: Task, clock: Clock, done_at: Instant = nowInstant(clock)): TickResult {
  const doneOn = localDate(done_at, clock.zone());
  const previous = task.next_due ?? null;
  return {
    task: isRepeating(task) ? { next_due: nextDue(task.schedule!, previous, doneOn) } : { done_at },
    completion: {
      id: occurrenceId(task.id, previous ?? doneOn),
      fields: { task_id: task.id, done_at, previous_next: previous, deleted_at: null },
    },
  };
}

function latest(completions: readonly TaskCompletion[], taskId: string): TaskCompletion | undefined {
  // Ticks within one second share a done_at, and the later one has used up the later date.
  const order = (c: TaskCompletion) => `${c.done_at} ${c.previous_next ?? ''}`;
  return completions
    .filter((c) => c.task_id === taskId && !c.deleted_at)
    .reduce<TaskCompletion | undefined>((best, c) => (!best || order(c) > order(best) ? c : best), undefined);
}

/** When a block's Done finished its work: the block's end, or now if that's still to come. */
export const blockFinish = (block: Pick<TimeBlock, 'end'>, clock: Clock): Instant => toInstant(Math.min(instantMs(block.end), clock.now()));

/**
 * A block's Done also finishes the task, at the block's end, so an answer given later counts for the day it was for. A
 * repeating one uses up that day, unless it was already finished or the task was ticked since the block began.
 */
export function tickFromBlock(task: Task, completions: readonly TaskCompletion[], block: Pick<TimeBlock, 'start' | 'end'>, clock: Clock): TickResult | null {
  const at = blockFinish(block, clock);
  if (!isRepeating(task)) return task.done_at ? null : tick(task, clock, at);
  const day = localDate(at, clock.zone());
  const done = completions.some(
    (c) => c.task_id === task.id && !c.deleted_at && (localDate(c.done_at, clock.zone()) === day || instantMs(c.done_at) >= instantMs(block.start)),
  );
  return done ? null : tick(task, clock, at);
}

export interface UntickResult {
  task: Fields<'task'>;
  completion: Fields<'task_completion'>;
}

/** Only the latest completion changes the task. An older one just removes that record. */
export function untick(task: Task, completion: TaskCompletion, completions: readonly TaskCompletion[], clock: Clock): UntickResult {
  const fields = { deleted_at: nowInstant(clock) };
  if (latest(completions, task.id)?.id !== completion.id) return { task: {}, completion: fields };
  const next_due = completion.previous_next ?? null;
  return { task: isRepeating(task) ? { next_due } : { done_at: null, next_due }, completion: fields };
}

/** Undoes an untick from the finished list, giving back what that finish set when it's the latest again. */
export function retick(task: Task, completion: TaskCompletion, completions: readonly TaskCompletion[], clock: Clock): UntickResult {
  const fields = { deleted_at: null };
  const revived = { ...completion, deleted_at: null };
  if (latest([...completions.filter((c) => c.id !== completion.id), revived], task.id)?.id !== completion.id) {
    return { task: {}, completion: fields };
  }
  if (!isRepeating(task)) return { task: { done_at: completion.done_at }, completion: fields };
  const doneOn = localDate(completion.done_at, clock.zone());
  return { task: { next_due: nextDue(task.schedule!, completion.previous_next, doneOn) }, completion: fields };
}

export interface OneOffRow {
  task: Task;
  checked: boolean;
  /** Today's latest finish, which unticking the row removes. */
  completion?: TaskCompletion;
}

const soonest = (t: Task) => (isRepeating(t) ? t.next_due : (soonestDay(t) ?? t.next_due)) ?? '9999';

/** The One offs list right now. Ticks stay until the local date changes, so Show completed can show them to untick. */
export function oneOffRows(tasks: readonly Task[], completions: readonly TaskCompletion[], clock: Clock): OneOffRow[] {
  const zone = clock.zone();
  const day = today(clock);
  const todays = completions.filter((c) => localDate(c.done_at, zone) === day);
  return tasks
    .filter((t) => t.kind === 'one_off' && !t.deleted_at && !t.cancelled_at && (!t.done_at || localDate(t.done_at, zone) === day))
    .sort((a, b) => soonest(a).localeCompare(soonest(b)))
    .map((task) => {
      const completion = latest(todays, task.id);
      return { task, checked: isRepeating(task) ? !!completion : !!task.done_at, ...(completion ? { completion } : {}) };
    });
}

/**
 * The planned blocks a finish of a repeating task frees, given the task after its tick. A block from the task's new
 * date on belongs to a later occurrence, and one already past stays for its own prompt.
 */
export function blocksToRelease(blocks: readonly TimeBlock[], task: Task, clock: Clock): TimeBlock[] {
  if (!isRepeating(task)) return [];
  const now = nowInstant(clock);
  return blocks.filter(
    (b) =>
      b.task_id === task.id &&
      !b.cancelled &&
      !b.deleted_at &&
      !b.started_at &&
      b.start > now &&
      (!task.next_due || localDate(b.start, clock.zone()) < task.next_due),
  );
}

const units = (n: number, unit: RepeatUnit) => `${n} ${unit}${n === 1 ? '' : 's'}`;

function ordinal(n: number): string {
  const tens = n % 100;
  const suffix = tens >= 11 && tens <= 13 ? 'th' : (['th', 'st', 'nd', 'rd'][n % 10] ?? 'th');
  return `${n}${suffix}`;
}

const listed = (items: string[]) => new Intl.ListFormat('en-GB').format(items);

const monthName = (month: number) => new Date(Date.UTC(2000, month - 1)).toLocaleString('en-US', { month: 'long', timeZone: 'UTC' });

/** The nth, counting from the end below zero: '2nd', 'last', '2nd last'. */
const nth = (n: number) => (n === -1 ? 'last' : n < 0 ? `${ordinal(-n)} last` : ordinal(n));

const weekdayName = (day: number) => formatWeekdayLong(addDays('2001-01-01', day));

/** A calendar rule in words: 'Every month on the 2nd Tuesday'. */
function ruleLabel({ unit, every, count, until, months, monthDays, weekdays, nthWeekdays, positions }: CalendarRule): string {
  const often = every === 1 ? unit : units(every, unit);
  const words = ['Every', !months.length ? often : `${every === 1 ? '' : `${often} in `}${listed(months.map(monthName))}`];
  const days = [...new Set(weekdays)].sort((a, b) => a - b);
  if (monthDays.length) {
    // The 1st up to the 31st, then the last and those before it.
    const dates = monthDays.map((d) => (d < 0 ? 31 - d : d)).sort((a, b) => a - b).map((d) => nth(d > 31 ? 31 - d : d));
    if (days.length) words.push('on', days.map(weekdayName).join(' or '), 'the', dates.join(' or '));
    else words.push('on the', dates.join() === 'last' ? 'last day' : listed(dates));
  } else if (days.join() === '0,1,2,3,4' && !nthWeekdays.length) {
    words.push('on', positions.length === 1 ? `the ${nth(positions[0]!)} weekday` : 'weekdays');
  } else {
    if (days.length) words.push('on', days.map(weekdayName).join(', '));
    if (nthWeekdays.length) words.push(days.length ? 'and on the' : 'on the', listed([...nthWeekdays].sort(([a], [b]) => a - b).map(([day, n]) => `${nth(n)} ${weekdayName(day)}`)));
  }
  if (until !== undefined) words.push('until', new Date(until * DAY_MS).toLocaleString('en-US', { dateStyle: 'long', timeZone: 'UTC' }));
  else if (count) words.push('for', `${count} time${count === 1 ? '' : 's'}`);
  return words.join(' ');
}

/** How a repeating schedule reads on its row. */
export function scheduleLabel(s: TaskSchedule): string {
  switch (s.type) {
    case 'once':
      return 'Once';
    case 'recurring': {
      const every = s.every === 1 ? ADJECTIVE[s.unit] : `Every ${units(s.every, s.unit)}`;
      if (s.days?.length) {
        const days = [...new Set(s.days)].sort((a, b) => a - b);
        if (s.every === 1 && s.unit === 'week' && days.length === 7) return 'Daily';
        if (s.every === 1 && s.unit === 'week' && days.join() === '0,1,2,3,4') return 'Every weekday';
        return `${every} on ${listed(days.map((d) => formatWeekday(addDays(weekStart(s.anchor), d))))}`;
      }
      return s.unit === 'month' ? `${every} on the ${ordinal(Number(s.anchor.slice(8)))}` : every;
    }
    case 'float':
      return `${units(s.every, s.unit)} after last done`;
    case 'window':
      return s.min === s.max ? `Every ${units(s.min, s.unit)}` : `Every ${s.min} to ${units(s.max, s.unit)}`;
    case 'seasonal': {
      const sorted = [...s.months].sort((a, b) => a - b);
      return `In ${listed(sorted.map(monthName))}`;
    }
    case 'rule': {
      if (validateSchedule(s)) return 'Calendar rule';
      return ruleLabel(toRule(s));
    }
  }
}

/** 'Nov 3 to Nov 6', 'Nov 3', or '' with no date. */
export function onceWhen(s: Extract<TaskSchedule, { type: 'once' }>): string {
  if (!s.from) return '';
  return s.to && s.to !== s.from ? `${formatDate(s.from)} to ${formatDate(s.to)}` : formatDate(s.from);
}

/** '3pm to 5pm', 'after 3pm' or 'before 5pm'. */
function hoursText({ from, to }: Between): string {
  if (from !== null && to !== null) return `${formatTimeOfDay(from)} to ${formatTimeOfDay(to)}`;
  return from !== null ? `after ${formatTimeOfDay(from)}` : `before ${formatTimeOfDay(to!)}`;
}

/**
 * When a one-time task is for, as its chip says it: its plan, 'Nov 9' or 'Nov 9, 3pm to 5pm', then its deadline, 'due
 * Nov 20'. '' with neither. `time` says its set time too.
 */
export function dayWhen(task: WhenFields, time = false): string {
  const [plan, due] = [planOf(task), deadlineOf(task)];
  const at = plan?.between ? hoursText(plan.between) : time && plan?.time != null ? formatTimeOfDay(plan.time) : '';
  const when = plan ? [onceWhen({ type: 'once', from: plan.from, to: plan.to }), at] : [];
  return [...when, due ? `due ${formatDate(due)}` : ''].filter(Boolean).join(', ');
}

/** The same where it starts a line: 'Due Nov 20'. */
export const dayLine = (task: WhenFields, time = false): string => dayWhen(task, time).replace(/^due/, 'Due');

function nextText(s: TaskSchedule, due: LocalDate | null | undefined): string {
  if (!due) return s.type === 'float' ? 'next after first done' : 'no more dates';
  const date = formatDate(due);
  switch (s.type) {
    case 'recurring':
      return `next ${s.unit === 'day' || s.unit === 'week' ? `${formatWeekday(due)} ${date}` : date}`;
    case 'float':
      return `next about ${date}`;
    case 'window':
      return `next between ${date} and ${formatDate(windowEnd(s, due)!)}`;
    case 'seasonal':
      return `next in ${monthName(Number(due.slice(5, 7)))}`;
    default:
      return `next ${date}`;
  }
}

/** What a row says after its title: its date or how it repeats, then its estimate, and nothing for one it hasn't. */
export function rowLine({ task, checked }: OneOffRow): string {
  const s = task.schedule ?? { type: 'once' as const };
  if (checked) return s.type === 'once' ? 'Done today' : `Done today, ${nextText(s, task.next_due)}`;
  const repeats = s.type === 'once' ? '' : `${scheduleLabel(s)}, ${nextText(s, task.next_due)}`;
  // A time of day goes with the one date it's on.
  const line = !repeats ? dayLine(task, true) : task.time != null && hasOneDate(s) ? `${repeats}, ${formatTimeOfDay(task.time)}` : repeats;
  return [line, task.estimate_min ? formatMinutes(task.estimate_min) : ''].filter(Boolean).join(', ');
}

/** A schedule with one day at a time to put a time of day on: one date, or a repeat whose next is a day. */
export function hasOneDate(s: TaskSchedule): boolean {
  return s.type === 'once' ? !!s.from && (!s.to || s.to === s.from) : s.type === 'recurring' || s.type === 'float' || s.type === 'rule';
}
