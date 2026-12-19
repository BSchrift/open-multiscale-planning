// What a day's list says: its title, the short meta each row shows and the words a screen reader hears for it, and the
// heading's count. Screens draw these; nothing here is stored.

import { betweenOf } from './dayList';
import type { DayListRow } from './dayList';
import { addDays, formatDate, formatMinutes, formatTime, formatTimeOfDay, formatWeekday, formatWeekdayLong, instantMs, isDay } from './dates';
import type { CalendarEvent, Instant, LocalDate, Minutes, Task } from './types';

/** "For today", "For tomorrow", then "For Fri". */
export function dayListTitle(day: LocalDate, today: LocalDate): string {
  return day === today ? 'For today' : day === addDays(today, 1) ? 'For tomorrow' : `For ${formatWeekday(day)}`;
}

/** '15 minutes', '1 hour', '2 hours 30 minutes'. */
export function minutesSaid(minutes: Minutes): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  const part = (n: number, unit: string) => `${n} ${unit}${n === 1 ? '' : 's'}`;
  return [h ? part(h, 'hour') : '', m || !h ? part(m, 'minute') : ''].filter(Boolean).join(' ');
}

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
      return minutes ? { meta: formatMinutes(minutes), said: minutesSaid(minutes), ...none } : { meta: '', said: '', ...none };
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
  const notEstimated = unknown ? (unknown === open.length ? 'not estimated' : `${unknown} not estimated`) : '';
  // Each part in words, so no sign stands for the rows with no estimate.
  const shown = [`${open.length}`, total ? formatMinutes(total) : '', notEstimated].filter(Boolean).join(' · ');
  const said = [tasks, total ? minutesSaid(total) : '', notEstimated].filter(Boolean).join(', ');
  return { shown, said };
}

/** A day in a row's meta: 'Today', 'Tomorrow', 'Fri' in the six days ahead, else 'Fri Dec 18'; said in full. */
function dayWords(d: LocalDate, today: LocalDate): { shown: string; said: string } {
  if (d === today) return { shown: 'Today', said: 'today' };
  if (d === addDays(today, 1)) return { shown: 'Tomorrow', said: 'tomorrow' };
  if (d > today && d < addDays(today, 7)) return { shown: formatWeekday(d), said: formatWeekdayLong(d) };
  return { shown: `${formatWeekday(d)} ${formatDate(d)}`, said: `${formatWeekdayLong(d)} ${formatDate(d)}` };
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

/**
 * The day's finishes and time worked, '2 done · 4h 30m worked', each part only when there is some, or null with neither.
 * Done counts what Done's Done card lists; blocks answered Done or Partly add to the time worked.
 */
export function doneWorked(finished: number, workedMin: Minutes): { shown: string; said: string } | null {
  if (!finished && !workedMin) return null;
  const done = finished ? `${finished} done` : '';
  return {
    shown: [done, workedMin ? `${formatMinutes(workedMin)} worked` : ''].filter(Boolean).join(' · '),
    said: [done, workedMin ? `${minutesSaid(workedMin)} worked` : ''].filter(Boolean).join(', '),
  };
}

/** Calendar events as busy ranges in time order, those that touch or overlap joined; all-day events leave time free. */
function busyRanges(events: readonly CalendarEvent[]): { start: number; end: number }[] {
  const out: { start: number; end: number }[] = [];
  const timed = events.filter((e) => !e.all_day).map((e) => ({ start: instantMs(e.start), end: instantMs(e.end) }));
  for (const r of timed.sort((a, b) => a.start - b.start)) {
    const last = out[out.length - 1];
    if (last && r.start <= last.end) last.end = Math.max(last.end, r.end);
    else out.push({ ...r });
  }
  return out;
}

const listed = (parts: string[]) => (parts.length < 2 ? parts.join('') : `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`);

/** 'Busy 12:30pm to 1:30pm and 4pm to 4:30pm': each busy range still to come, or null with none. */
export function busyWords(events: readonly CalendarEvent[], now: number, zone: string): string | null {
  const left = busyRanges(events).filter((r) => r.end > now);
  if (!left.length) return null;
  return `Busy ${listed(left.map((r) => `${formatTime(r.start, zone)} to ${formatTime(r.end, zone)}`))}`;
}

/**
 * What the time from now holds, with nothing under way: busy until the end of the event on now, joined with any that
 * touch it, or free until the next block or event, whichever comes first.
 */
export function freeOrBusy(events: readonly CalendarEvent[], nextBlock: Instant | null, now: number, zone: string): { busy: boolean; shown: string; until: number | null } {
  const ranges = busyRanges(events);
  const on = ranges.find((r) => r.start <= now && now < r.end);
  if (on) return { busy: true, shown: `Busy until ${formatTime(on.end, zone)}`, until: on.end };
  const ahead = [...ranges.filter((r) => r.start > now).map((r) => r.start), ...(nextBlock ? [instantMs(nextBlock)] : [])];
  if (!ahead.length) return { busy: false, shown: 'Free for the rest of the day', until: null };
  const until = Math.min(...ahead);
  return { busy: false, shown: `Free until ${formatTime(until, zone)}`, until };
}
