// What a day's list says: its title, the short meta each row shows and the words a screen reader hears for it, and the
// heading's count. Screens draw these; nothing here is stored.

import type { DayListRow } from './dayList';
import { addDays, addWeeks, formatDate, formatMinutes, formatTimeOfDay, formatWeekday, formatWeekdayLong } from './dates';
import { deadlineOf, isRepeating, planOf } from './schedule';
import type { WhenFields } from './schedule';
import type { LocalDate, Minutes } from './types';

/** "For today", "For tomorrow", then "For Fri". */
export function dayListTitle(day: LocalDate, today: LocalDate): string {
  return day === today ? 'For today' : day === addDays(today, 1) ? 'For tomorrow' : `For ${formatWeekday(day)}`;
}

/** What Add task on a day's list is called: 'Add task for today', 'Add task for tomorrow', 'Add task for Friday'. */
export const addTaskFor = (day: LocalDate, today: LocalDate): string => `Add task for ${dayWords(day, today).said}`;

/** The week a count or sheet speaks of: "this week", "next week", or "the week of Nov 16". */
export const weekSaid = (week: LocalDate, current: LocalDate): string =>
  week === current ? 'this week' : week === addWeeks(current, 1) ? 'next week' : `the week of ${formatDate(week)}`;

/** What No day yet, at the end of a day's list, is called: 'No day yet, 5 tasks this week'. */
export const noDaySaid = (n: number, week: LocalDate, current: LocalDate): string => `No day yet, ${n} task${n === 1 ? '' : 's'} ${weekSaid(week, current)}`;

/** '15 minutes', '1 hour', '2 hours 30 minutes'. */
export function minutesSaid(minutes: Minutes): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  const part = (n: number, unit: string) => `${n} ${unit}${n === 1 ? '' : 's'}`;
  return [h ? part(h, 'hour') : '', m || !h ? part(m, 'minute') : ''].filter(Boolean).join(' ');
}

/** A line's times in words, for a screen reader: '45m' is '45 minutes', '2h of 3h left' is '2 hours of 3 hours left'. */
export const timesSaid = (line: string): string =>
  line.replace(/\b(?:(\d+)h(?: (\d+)m)?|(\d+)m)\b/g, (_, h?: string, m?: string, only?: string) => minutesSaid(Number(h ?? 0) * 60 + Number(m ?? only ?? 0)));

const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** A time range's hours: '3pm to 5pm', 'before 4pm' or 'after 2pm', and said as 'between 3pm and 5pm'. */
export function hours(between: NonNullable<DayListRow['between']>): { shown: string; said: string } {
  const { from, to } = between;
  if (from !== null && to !== null) return { shown: `${formatTimeOfDay(from)} to ${formatTimeOfDay(to)}`, said: `between ${formatTimeOfDay(from)} and ${formatTimeOfDay(to)}` };
  const one = from !== null ? `after ${formatTimeOfDay(from)}` : `before ${formatTimeOfDay(to!)}`;
  return { shown: one, said: one };
}

/** What a task has left to do, for the count: its time left after Partly, else its estimate. */
const minutesOf = (row: DayListRow): Minutes | null => row.task.remaining_min ?? row.task.estimate_min ?? null;

export interface RowWords {
  /** The short line beside the name. Overdue shows as its pill instead. */
  meta: string;
  /** The meta in words, for the name's accessible name. */
  said: string;
  overdue: boolean;
  /** Whether the meta is a time range's hours, shown with the clock. */
  clock: boolean;
}

/** The meta a row shows and says: why it's on the list where that's news, else its set time or estimate. */
export function rowWords(row: DayListRow, today: LocalDate): RowWords {
  const words = whyWords(row, today);
  const due = row.due && dueWords(row.due, today);
  return due ? { ...words, meta: [words.meta, due.shown].filter(Boolean).join(' · '), said: [words.said, due.said].filter(Boolean).join(', ') } : words;
}

/** 'Due today', 'Due Fri' in the six days ahead, else 'Due Nov 20', and once it has gone, 'Was due Nov 2'; said in full. */
export function dueWords(due: LocalDate, today: LocalDate): { shown: string; said: string } {
  const soon = due > today && due < addDays(today, 7);
  const day = due === today ? { shown: 'today', said: 'today' } : soon ? { shown: formatWeekday(due), said: formatWeekdayLong(due) } : { shown: formatDate(due), said: dayWords(due, today).said };
  return due < today ? { shown: `Was due ${day.shown}`, said: `was due ${day.said}` } : { shown: `Due ${day.shown}`, said: `due ${day.said}` };
}

function whyWords(row: DayListRow, today: LocalDate): RowWords {
  const none = { overdue: false, clock: false };
  const dayName = (d: LocalDate) => (d === today ? 'today' : formatWeekdayLong(d));
  switch (row.reason) {
    case 'overdue': {
      const range = row.between ? ` ${hours(row.between).said}` : '';
      return { meta: 'Overdue', said: `overdue, was due ${dayName(row.day)}${range}`, overdue: true, clock: false };
    }
    case 'range': {
      const h = hours(row.between!);
      return { meta: capital(h.shown), said: h.said, overdue: false, clock: true };
    }
    case 'deadline': {
      const minutes = minutesOf(row);
      const due = dueWords(row.day, today);
      return { meta: [minutes ? formatMinutes(minutes) : '', due.shown].filter(Boolean).join(' · '), said: [minutes ? minutesSaid(minutes) : '', due.said].filter(Boolean).join(', '), ...none };
    }
    case 'carried':
      return { meta: `From ${formatWeekday(row.day)}`, said: `carried from ${formatWeekdayLong(row.day)}`, ...none };
    case 'run':
      return { meta: `${formatWeekday(row.from!)} to ${formatWeekday(row.day)}`, said: `any day ${formatWeekdayLong(row.from!)} to ${formatWeekdayLong(row.day)}`, ...none };
    default: {
      if (row.news) return { meta: row.news, said: timesSaid(row.news), ...none };
      const time = isRepeating(row.task) ? row.task.time : planOf(row.task)?.time;
      if (time != null) return { meta: formatTimeOfDay(time), said: `at ${formatTimeOfDay(time)}`, ...none };
      const minutes = minutesOf(row);
      return minutes ? { meta: formatMinutes(minutes), said: minutesSaid(minutes), ...none } : { meta: '', said: '', ...none };
    }
  }
}

/** The day a task left from before the week had: 'Was for Thu Nov 12', or for a deadline or a time range, 'Was due Fri Nov 13'. */
export const leftWords = (row: Pick<DayListRow, 'reason' | 'day'>): string =>
  `${row.reason === 'overdue' ? 'Was due' : 'Was for'} ${formatWeekday(row.day)} ${formatDate(row.day)}`;

/**
 * The heading's count of the open rows and the time they add up to: '6 · 1h', with a plus when some have no estimate,
 * said '6 tasks, 1 hour, 2 not estimated'. With every row ticked, '3 done'. With no rows, nothing shown, said 'no tasks'.
 */
export function listCount(rows: readonly DayListRow[]): { shown: string; said: string } {
  if (!rows.length) return { shown: '', said: 'no tasks' };
  const open = rows.filter((r) => !r.done);
  if (!open.length) {
    const done = `${rows.length} done`;
    return { shown: done, said: done };
  }
  // One here only because it's due isn't planned for the day, so its time isn't the day's.
  const planned = open.filter((r) => !r.unplanned);
  const total = planned.reduce((sum, r) => sum + (minutesOf(r) ?? 0), 0);
  const unknown = planned.filter((r) => !minutesOf(r)).length;
  const tasks = `${open.length} task${open.length === 1 ? '' : 's'}`;
  const shown = total ? `${open.length} · ${formatMinutes(total)}${unknown ? '+' : ''}` : `${open.length}`;
  const said = [tasks, total ? minutesSaid(total) : '', unknown ? (unknown === open.length ? 'not estimated' : `${unknown} not estimated`) : ''].filter(Boolean).join(', ');
  return { shown, said };
}

/** A day in a row's meta: 'Today', 'Tomorrow', 'Fri' in the six days ahead, else 'Fri Dec 18'; said in full. */
export function dayWords(d: LocalDate, today: LocalDate): { shown: string; said: string } {
  if (d === today) return { shown: 'Today', said: 'today' };
  if (d === addDays(today, 1)) return { shown: 'Tomorrow', said: 'tomorrow' };
  if (d > today && d < addDays(today, 7)) return { shown: formatWeekday(d), said: formatWeekdayLong(d) };
  return { shown: `${formatWeekday(d)} ${formatDate(d)}`, said: `${formatWeekdayLong(d)} ${formatDate(d)}` };
}

/**
 * When a task is for, as an Inbox row says it: its day or run, or 'Today, 3pm to 5pm' for a time range, shown with the
 * clock, then its deadline, 'Fri, due Dec 18' or 'Due Fri' alone. Null with neither, and for a repeat, whose dates say
 * themselves elsewhere.
 */
export function whenWords(task: WhenFields, today: LocalDate): { shown: string; said: string; clock: boolean } | null {
  const [plan, due] = [planOf(task), deadlineOf(task)];
  if (!plan && !due) return null;
  const by = due ? dayWords(due, today) : null;
  const near = by?.said === 'today' || by?.said === 'tomorrow';
  if (!plan) return { shown: `Due ${near ? by!.said : by!.shown}`, said: `due ${by!.said}`, clock: false };
  const from = dayWords(plan.from, today);
  const to = plan.to ? dayWords(plan.to, today) : null;
  const range = plan.between ? hours(plan.between) : null;
  const words = (k: 'shown' | 'said') => [to ? `${from[k]} to ${to[k]}` : from[k], range?.[k], due && `due ${near || k === 'said' ? by!.said : formatWhenDue(due, today)}`].filter(Boolean).join(', ');
  return { shown: words('shown'), said: words('said'), clock: !!plan.between };
}

/** 'Fri' in the six days ahead, else 'Dec 18': the deadline after a day, where there's less room. */
const formatWhenDue = (due: LocalDate, today: LocalDate) => (due > today && due < addDays(today, 7) ? formatWeekday(due) : formatDate(due));
