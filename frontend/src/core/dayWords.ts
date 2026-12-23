// What a day's list says: its title, the short meta each row shows and the words a screen reader hears for it, and the
// heading's count. Screens draw these; nothing here is stored.

import { betweenOf } from './dayList';
import type { DayListRow } from './dayList';
import { addDays, dayWords, dayWordsMid, formatMinutes, formatMonthLong, formatTimeOfDay, formatWeekday, formatWeekdayLong, isDay, spokenMinutes } from './dates';
import { hasOneDate, scheduleLabel, windowEnd } from './schedule';
import type { LocalDate, Minutes, Task, TaskSchedule } from './types';

/** "For today", "For tomorrow", then "For Fri". */
export function dayListTitle(day: LocalDate, today: LocalDate): string {
  return day === today ? 'For today' : day === addDays(today, 1) ? 'For tomorrow' : `For ${formatWeekday(day)}`;
}

export { spokenMinutes as minutesSaid } from './dates';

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
    case 'deadline':
      return row.day === today ? { meta: 'Due today', said: 'due today', ...none } : { meta: `Due ${formatWeekday(row.day)}`, said: `due ${formatWeekdayLong(row.day)}`, ...none };
    case 'carried':
      return { meta: `From ${formatWeekday(row.day)}`, said: `carried from ${formatWeekdayLong(row.day)}`, ...none };
    case 'run':
      return { meta: `${formatWeekday(row.from!)} to ${formatWeekday(row.day)}`, said: `any day ${formatWeekdayLong(row.from!)} to ${formatWeekdayLong(row.day)}`, ...none };
    default: {
      if (row.task.time != null) return { meta: formatTimeOfDay(row.task.time), said: `at ${formatTimeOfDay(row.task.time)}`, ...none };
      const minutes = minutesOf(row);
      return minutes ? { meta: formatMinutes(minutes), said: spokenMinutes(minutes), ...none } : { meta: '', said: '', ...none };
    }
  }
}

/**
 * The heading's count of the open rows and the time they add up to: '6 · 1h', with a plus when some have no estimate,
 * said '6 tasks, 1 hour, 2 not estimated'. With every row ticked, '3 done'.
 */
export function listCount(rows: readonly DayListRow[]): { shown: string; said: string } {
  const open = rows.filter((r) => !r.done);
  if (!open.length) {
    const done = `${rows.length} done`;
    return { shown: done, said: done };
  }
  const total = open.reduce((sum, r) => sum + (minutesOf(r) ?? 0), 0);
  const unknown = open.filter((r) => !minutesOf(r)).length;
  const tasks = `${open.length} task${open.length === 1 ? '' : 's'}`;
  const shown = total ? `${open.length} · ${formatMinutes(total)}${unknown ? '+' : ''}` : `${open.length}`;
  const said = [tasks, total ? spokenMinutes(total) : '', unknown ? (unknown === open.length ? 'not estimated' : `${unknown} not estimated`) : ''].filter(Boolean).join(', ');
  return { shown, said };
}

/**
 * When a task is for, as an Inbox row says it: its day or run, 'Due Fri' for a deadline, or 'Today, 3pm to 5pm' for a
 * time range, shown with the clock. Null with no day, and for a repeat, whose dates say themselves elsewhere.
 */
export function whenWords(
  task: Pick<Task, 'schedule' | 'deadline' | 'between_from' | 'between_to'>,
  today: LocalDate,
): { shown: string; said: string; clock: boolean } | null {
  const s = task.schedule;
  if (s?.type !== 'once' || !isDay(s.from)) return null;
  const from = dayWords(s.from, today);
  if (isDay(s.to) && s.to > s.from) {
    const to = dayWords(s.to, today);
    return { shown: `${from.shown} to ${to.shown}`, said: `${from.said} to ${to.said}`, clock: false };
  }
  const between = betweenOf(task);
  if (between) {
    const h = hours(between);
    return { shown: `${from.shown}, ${h.shown}`, said: `${from.said}, ${h.said}`, clock: true };
  }
  if (task.deadline === true) return { shown: `Due ${from.said === 'today' || from.said === 'tomorrow' ? from.said : from.shown}`, said: `due ${from.said}`, clock: false };
  return { ...from, clock: false };
}

interface Words {
  shown: string;
  said: string;
}
const words = (shown: string, said = shown): Words => ({ shown, said });
const join = (parts: readonly Words[]): Words => ({ shown: parts.map((p) => p.shown).join(', '), said: parts.map((p) => p.said).join(', ') });

/** When a repeat is next: 'today', 'tomorrow', then 'next Thu' or 'next Tue Dec 1', with next only for later days. */
function nextWords(s: TaskSchedule, due: LocalDate | null | undefined, today: LocalDate): Words {
  if (!due) return words(s.type === 'float' ? 'next after first done' : 'no more dates');
  const day = dayWordsMid(due, today);
  const next = due > addDays(today, 1) ? 'next ' : '';
  switch (s.type) {
    case 'float':
      return words(`${next}about ${day.shown}`, `${next}about ${day.said}`);
    case 'window': {
      const end = dayWordsMid(windowEnd(s, due)!, today);
      return words(`${next}between ${day.shown} and ${end.shown}`, `${next}between ${day.said} and ${end.said}`);
    }
    case 'seasonal':
      return words(`next in ${formatMonthLong(due)}`);
    default:
      return words(`${next}${day.shown}`, `${next}${day.said}`);
  }
}

/** A set time, which goes with the one date it's on. */
const setTime = (task: Task, s: TaskSchedule): Words[] =>
  task.time != null && hasOneDate(s) ? [words(formatTimeOfDay(task.time), `at ${formatTimeOfDay(task.time)}`)] : [];

export interface OneOffLine extends Words {
  /** A one-time task's day, as its control on the row shows it: 'Due Wed', 'Fri, 2pm to 4pm'; null with none or a repeat. */
  day: Words | null;
  /** The line after the day: a set time, the estimate. */
  rest: Words;
  /** A one-time task's day has passed: the Overdue pill shows. */
  overdue: boolean;
}

/**
 * The line under a One offs row, in the Inbox row's words (whenWords): 'Due Wed, 30m', 'Fri, 2pm to 4pm', 'No date', or a
 * repeat's 'Weekly, next Thu, 1h'; said in full words.
 */
export function oneOffLine({ task, checked }: { task: Task; checked: boolean }, today: LocalDate): OneOffLine {
  const s = task.schedule ?? { type: 'once' as const };
  const next = s.type === 'once' ? [] : [nextWords(s, task.next_due, today)];
  const estimate = task.estimate_min ? [words(formatMinutes(task.estimate_min), spokenMinutes(task.estimate_min))] : [];
  const line = (parts: Words[]): OneOffLine => ({ day: null, overdue: false, rest: join(parts), ...join(parts) });
  if (checked) return line([words('Done today'), ...next]);
  if (s.type !== 'once') return line([words(scheduleLabel(s), scheduleLabel(s, formatWeekdayLong)), ...next, ...setTime(task, s), ...estimate]);
  const when = whenWords(task, today);
  const rest = [...(when && !when.clock ? setTime(task, s) : []), ...estimate];
  if (!when) return { ...line([words('No date'), ...rest]), rest: join(rest) };
  const day = words(when.shown, when.said);
  return { ...line([day, ...rest]), day, rest: join(rest), overdue: (isDay(s.to) && s.to > s.from! ? s.to : s.from!) < today };
}

/** When a task is for, as Search's row says it: the line One offs shows, less its estimate, or null with no day. */
export function taskWhen(task: Task, today: LocalDate): Words | null {
  const line = oneOffLine({ task: { ...task, estimate_min: null }, checked: false }, today);
  return line.day || (task.schedule && task.schedule.type !== 'once') ? words(line.shown, line.said) : null;
}

/** When a finish was, as its row says it: 'Done Mon Oct 26', said 'Done Monday, October 26', or 'Done today'. */
export function doneWords(day: LocalDate, today: LocalDate, word = 'Done'): Words {
  const on = dayWordsMid(day, today);
  return words(`${word} ${on.shown}`, `${word} ${on.said}`);
}
