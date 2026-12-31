// What the one off form holds while it's being filled in, and the task it becomes. The rules for dates live in
// core/schedule.ts; this only turns the form's choices into a schedule.

import { isDay, isTime, weekday } from '../../../core/dates';
import { validateBetween } from '../../../core/dayList';
import { deadlineOf, firstDue, hasOneDate, isRepeating, planOf, setOnceDates, validateSchedule, whenSet } from '../../../core/schedule';
import type { Plan, WhenFields } from '../../../core/schedule';
import type { Fields, LocalDate, Minutes, RepeatUnit, Task, TaskSchedule, Weekday } from '../../../core/types';

export type RepeatType = TaskSchedule['type'];

export const REPEAT_TYPES: readonly { value: RepeatType; label: string }[] = [
  { value: 'once', label: 'Does not repeat' },
  { value: 'recurring', label: 'On a regular schedule' },
  { value: 'float', label: 'A set time after I last did it' },
  { value: 'window', label: 'Within a flexible window' },
  { value: 'seasonal', label: 'In certain months' },
  { value: 'rule', label: 'By a calendar rule' },
];

/** Which one of the days in a rule: 1st to 4th, or -1 for the last. */
export type RulePos = 1 | 2 | 3 | 4 | -1;
/** A weekday in RRULE form, any weekday, or any day of the month. */
export type RuleDay = 'MO' | 'TU' | 'WE' | 'TH' | 'FR' | 'SA' | 'SU' | 'weekday' | 'day';
export type RuleOf = 'month' | 'quarter' | 'year';

export interface OneOffDraft {
  title: string;
  type: RepeatType;
  /** Once: the day it's planned for, or the start of a run, as an <input type="date"> value. */
  from: string;
  to: string;
  ranged: boolean;
  /** Regular schedule. */
  unit: RepeatUnit;
  starts: LocalDate;
  /** Weekly: the days it's on, or null for the day it starts, as before there were days to choose. */
  days: Weekday[] | null;
  /** Float. */
  weeks: number;
  /** Flexible window, in months. */
  winMin: number;
  winMax: number;
  /** Seasonal, 1 for January. */
  months: number[];
  rulePos: RulePos;
  ruleDay: RuleDay;
  ruleOf: RuleOf;
  estimate: Minutes;
  /** A time of day on its one date, as an <input type="time"> value, or '' for none. */
  time: string;
  /** Once: the day it must be done by, apart from the day it's planned for, or ''. */
  due: string;
  /** Repeating: each of its dates is a deadline, a must by its end (core/dayList.ts). */
  deadline: boolean;
  /** Its time of day: none, a time range on its one day, or a set time, which only a one off has. */
  tod: TimeOfDayChoice;
  /** A time range's ends, as <input type="time"> values; either may be ''. */
  betweenFrom: string;
  betweenTo: string;
  /** The description, once the form has one: without it the fields leave a task's description alone. */
  notes?: string;
}

export type TimeOfDayChoice = 'none' | 'between' | 'at';

const asTime = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
const asMinutes = (t: string): number | null => {
  const clock = /^([01]\d|2[0-3]):([0-5]\d)/.exec(t);
  return clock ? Number(clock[1]) * 60 + Number(clock[2]) : null;
};

export function emptyDraft(today: LocalDate): OneOffDraft {
  return {
    title: '',
    type: 'once',
    from: '',
    to: '',
    ranged: false,
    unit: 'week',
    starts: today,
    days: null,
    weeks: 6,
    winMin: 2,
    winMax: 3,
    months: [],
    rulePos: 1,
    ruleDay: 'MO',
    ruleOf: 'month',
    estimate: 30,
    time: '',
    due: '',
    deadline: false,
    tod: 'none',
    betweenFrom: '',
    betweenTo: '',
  };
}

/** When a one-time task is planned for and due, as the form holds them. */
export function dayDraft(task: WhenFields): Pick<OneOffDraft, 'from' | 'to' | 'ranged' | 'due' | 'tod' | 'time' | 'betweenFrom' | 'betweenTo'> {
  const plan = planOf(task);
  const between = plan?.between;
  return {
    from: plan?.from ?? '',
    to: plan?.to ?? '',
    ranged: !!plan?.to,
    due: deadlineOf(task) ?? '',
    tod: plan?.time != null ? 'at' : between ? 'between' : 'none',
    time: plan?.time != null ? asTime(plan.time) : '',
    betweenFrom: between?.from != null ? asTime(between.from) : '',
    betweenTo: between?.to != null ? asTime(between.to) : '',
  };
}

const sortedDays = (days: readonly Weekday[]): Weekday[] => [...new Set(days)].sort((a, b) => a - b);

/** The days a weekly draft is on: those chosen, or the day it starts. */
export const draftDays = (d: OneOffDraft): Weekday[] => d.days ?? [weekday(d.starts)];

/**
 * The form filled in from a saved one off, to change it.
 * shortcut: the form shows only what it can make (every 1 day, week on chosen days, month or year; floats in weeks;
 * windows in months), so a schedule with more, such as every 2 weeks, is replaced by the nearest one the form offers when
 * saved; add those controls to the form if such schedules start coming from somewhere. A rule's list, such as the 1st
 * and 15th, reads as its first value.
 */
export function draftOf(task: Task, today: LocalDate): OneOffDraft {
  const d: OneOffDraft = { ...emptyDraft(today), title: task.title, estimate: task.estimate_min ?? 0, notes: task.notes ?? '' };
  if (isRepeating(task)) {
    d.deadline = task.deadline === true;
    if (isTime(task.time)) Object.assign(d, { tod: 'at', time: asTime(task.time) });
  }
  const s = task.schedule ?? { type: 'once' };
  // One that synced in broken, or from a newer app, reads as no date, as an empty form; nothing changes until Save.
  if (validateSchedule(s)) return d;
  switch (s.type) {
    case 'once':
      return { ...d, ...dayDraft(task) };
    case 'recurring':
      return { ...d, type: s.type, unit: s.unit, starts: s.anchor, days: s.days?.length ? sortedDays(s.days) : null };
    case 'float':
      return { ...d, type: s.type, weeks: s.every };
    case 'window':
      return { ...d, type: s.type, winMin: s.min, winMax: s.max };
    case 'seasonal':
      return { ...d, type: s.type, months: s.months };
    case 'rule': {
      const part = (key: string) => new RegExp(`${key}=([^;]+)`).exec(s.rrule)?.[1];
      const months = part('BYMONTH');
      const ruleOf: RuleOf = !months ? 'month' : months.includes(',') ? 'quarter' : 'year';
      const nth = /^([+-]?\d)(\w\w)$/.exec(part('BYDAY') ?? '');
      const [rulePos, ruleDay] = part('BYMONTHDAY')
        ? [parseInt(part('BYMONTHDAY')!, 10), 'day']
        : part('BYSETPOS')
          ? [parseInt(part('BYSETPOS')!, 10), 'weekday']
          : // A month has at most 5 of a weekday; a yearly or weekly rule may count further.
            [Math.max(-5, Math.min(5, Number(nth?.[1] ?? 1))), nth?.[2] ?? 'MO'];
      return { ...d, type: s.type, starts: s.anchor, rulePos: rulePos as RulePos, ruleDay: ruleDay as RuleDay, ruleOf };
    }
  }
}

/** An RRULE for "the Nth day of each month, quarter or year". A quarter's first days are in its first month, its last in its last. */
function ruleText(d: OneOffDraft): string {
  const first = d.rulePos > 0;
  const months = { month: '', quarter: first ? ';BYMONTH=1,4,7,10' : ';BYMONTH=3,6,9,12', year: first ? ';BYMONTH=1' : ';BYMONTH=12' }[d.ruleOf];
  const day =
    d.ruleDay === 'day'
      ? `BYMONTHDAY=${d.rulePos}`
      : d.ruleDay === 'weekday'
        ? `BYDAY=MO,TU,WE,TH,FR;BYSETPOS=${d.rulePos}`
        : `BYDAY=${d.rulePos > 0 ? '+' : ''}${d.rulePos}${d.ruleDay}`;
  return `FREQ=MONTHLY${months};${day}`;
}

export function draftSchedule(d: OneOffDraft): TaskSchedule {
  switch (d.type) {
    case 'once':
      return setOnceDates(d.from || null, d.ranged ? d.to || null : null).schedule!;
    case 'recurring': {
      // The day it starts alone needs no days, so that weekly task reads and repeats as it always has.
      const days = d.unit === 'week' && d.days ? sortedDays(d.days) : null;
      const own = days && !(days.length === 1 && days[0] === weekday(d.starts));
      return { type: 'recurring', every: 1, unit: d.unit, anchor: d.starts, ...(own ? { days } : {}) };
    }
    case 'float':
      return { type: 'float', every: d.weeks, unit: 'week' };
    case 'window':
      return { type: 'window', min: d.winMin, max: d.winMax, unit: 'month' };
    case 'seasonal':
      return { type: 'seasonal', months: [...d.months].sort((a, b) => a - b) };
    case 'rule':
      return { type: 'rule', rrule: ruleText(d), anchor: d.starts };
  }
}

/** Why the draft can't be saved yet, or null. */
export function draftError(d: OneOffDraft): string | null {
  return d.title.trim() ? scheduleError(d) : 'Give it a title.';
}

/** Why the draft's dates and repeat can't be saved yet, or null, for a form whose title is its own. */
export function scheduleError(d: OneOffDraft): string | null {
  if (d.type === 'once' && ((d.ranged && d.to && !d.from) || (d.due && !isDay(d.due)))) return 'Pick a date.';
  if (d.type === 'recurring' && d.unit === 'week' && d.days?.length === 0) return 'Choose at least one day.';
  const between = d.type === 'once' ? draftPlan(d)?.between : null;
  const wrong = between && validateBetween(between);
  if (wrong) return wrong;
  return validateSchedule(draftSchedule(d));
}

/** Whether the draft's dates are one day, with no end date, the only day a time range goes on. */
export const oneDay = (d: OneOffDraft) => d.type === 'once' && !!d.from && !(d.ranged && d.to && d.to !== d.from);

/** When a once draft is planned for: its day or run, with a time range or a set time on one day. Null with no day. */
export function draftPlan(d: OneOffDraft): Plan | null {
  if (!d.from) return null;
  const one = oneDay(d);
  const range = one && d.tod === 'between' ? { from: asMinutes(d.betweenFrom), to: asMinutes(d.betweenTo) } : null;
  return {
    from: d.from,
    to: one ? null : d.to,
    time: one && d.tod === 'at' ? asMinutes(d.time) : null,
    between: range && (range.from != null || range.to != null) ? range : null,
  };
}

/** A repeat's deadline and set time, on each of its dates, where it has one date at a time. */
export function repeatWhen(d: OneOffDraft, schedule: TaskSchedule): Pick<Fields<'task'>, 'deadline' | 'between_from' | 'between_to' | 'time'> {
  const one = hasOneDate(schedule);
  return { deadline: one && d.deadline ? true : null, between_from: null, between_to: null, time: one && d.tod === 'at' ? asMinutes(d.time) : null };
}

/**
 * The fields of a new one off task, ready for Writer.create('task', ...) or to turn an Inbox item into one. Fields merge
 * one by one, so it clears a project's too: another device may have sent the same item to a project. `item` is what an
 * Inbox item had.
 */
export function oneOffFields(d: OneOffDraft, today: LocalDate, item: Task | null = null): Fields<'task'> {
  const schedule = draftSchedule(d);
  return {
    kind: 'one_off',
    project_id: null,
    milestone_id: null,
    title: d.title.trim(),
    estimate_min: d.estimate || null,
    ...(d.type === 'once' ? { ...(item?.time == null ? { time: null } : {}), ...whenSet(item, draftPlan(d), d.due || null) } : { schedule, next_due: firstDue(schedule, today), ...repeatWhen(d, schedule) }),
    ...(d.notes === undefined ? {} : { notes: d.notes.trim() ? d.notes : null }),
  };
}
