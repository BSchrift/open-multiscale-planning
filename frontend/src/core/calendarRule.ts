// The dates a calendar repeat falls on. The rrule library worked these out, 12 KB gzipped of the page's first load;
// this does the parts of an RFC 5545 rule that name whole days, and gives the dates rrule gives
// (calendarRule.fuzz.test.ts). It also starts at the day asked about, where rrule counts from the first date every time.

import { DAY_MS, dayNumber, fromDayNumber } from './dates';
import type { LocalDate, RepeatUnit } from './types';

export interface CalendarRule {
  unit: RepeatUnit;
  every: number;
  /** How many dates it has in all. */
  count?: number | undefined;
  /** The last day it can fall on, as dates.ts numbers days. */
  until?: number | undefined;
  /** The weekday its weeks start on, Monday when absent, which says which weeks a rule for every 2 weeks takes. */
  weekStart?: number | undefined;
  /** 1 to 12. */
  months: number[];
  /** 1 to 31, or -1 for the month's last day, -2 for the one before. */
  monthDays: number[];
  /** 0 for Monday to 6. */
  weekdays: number[];
  /** The nth of a weekday in its month, or in its year for a yearly rule with no months: [weekday, nth], -1 for the last. */
  nthWeekdays: [number, number][];
  /** Which of each period's dates count, all when empty: 1 for the first, -1 for the last. */
  positions: number[];
}

const UNITS = new Map<string, RepeatUnit>([['DAILY', 'day'], ['WEEKLY', 'week'], ['MONTHLY', 'month'], ['YEARLY', 'year']]);
const WEEKDAYS = ['MO', 'TU', 'WE', 'TH', 'FR', 'SA', 'SU'];
const LAST_DAY = dayNumber('9999-12-31');

/**
 * Reads a rule's text, or throws when it can't be used, so that it never gives a date it might have wrong.
 * shortcut: BYYEARDAY, BYWEEKNO, BYEASTER and the times of day, which no version of the app has written, are refused; add
 * one here, and to the fuzz test, when something writes it.
 */
export function parseRule(text: string): CalendarRule {
  const parts = new Map<string, string>();
  // A start date in the text is ignored, as the schedule's anchor is the start.
  for (const part of text.trim().replace(/^DTSTART.*\n/i, '').replace(/^RRULE:/i, '').split(';')) {
    const [key, value] = part.split('=');
    if (!key || !value) throw new Error('A rule is made of NAME=VALUE parts');
    if (parts.has(key.toUpperCase())) throw new Error('A rule names each part once');
    parts.set(key.toUpperCase(), value);
  }
  const take = (key: string): string[] => {
    const value = parts.get(key);
    parts.delete(key);
    return value?.split(',') ?? [];
  };
  const whole = (text: string, min: number, max: number) => {
    const n = /^[+-]?\d+$/.test(text) ? Number(text) : 0;
    if (!n || n < min || n > max) throw new Error('A rule needs whole numbers in range');
    return n;
  };
  const one = <T>(key: string, read: (value: string) => T): T | undefined => {
    const [value, ...more] = take(key);
    if (more.length) throw new Error('A rule has one of each but its lists');
    return value === undefined ? undefined : read(value);
  };
  const isCount = (value: string) => whole(value, 1, Number.MAX_VALUE);
  const weekdayAt = (value: string) => {
    const weekday = WEEKDAYS.indexOf(value);
    if (weekday < 0) throw new Error('A rule needs weekdays it knows');
    return weekday;
  };

  const unit = one('FREQ', (value) => UNITS.get(value.toUpperCase()));
  if (!unit) throw new Error('A rule repeats by the day or longer');
  const rule: CalendarRule = {
    unit,
    every: one('INTERVAL', isCount) ?? 1,
    count: one('COUNT', isCount),
    until: one('UNTIL', (value) => {
      const end = /^(\d{4})(\d\d)(\d\d)(?:T(\d\d)(\d\d)(\d\d)Z?)?$/i.exec(value);
      if (!end) throw new Error('A rule ends on a date');
      const [, year, month, date, hour, minute, second] = end.map((n) => Number(n ?? 0)) as [number, number, number, number, number, number, number];
      return Math.floor(Date.UTC(year, month - 1, date, hour, minute, second) / DAY_MS);
    }),
    weekStart: one('WKST', (value) => weekdayAt(value.toUpperCase())),
    months: take('BYMONTH').map((n) => whole(n, 1, 12)),
    monthDays: take('BYMONTHDAY').map((n) => whole(n, -31, 31)),
    weekdays: [],
    nthWeekdays: [],
    positions: take('BYSETPOS').map((n) => whole(n, -366, 366)),
  };
  const nths = unit === 'month' ? 5 : 53;
  for (const day of take('BYDAY')) {
    const [, n, name] = /^([+-]?\d\d?)?(\w\w)$/.exec(day) ?? [];
    const weekday = weekdayAt(name ?? '');
    const nth = n && whole(n, -nths, nths);
    // A week has one of each weekday, so a daily or weekly rule reads no nth.
    if (nth && (unit === 'month' || unit === 'year')) rule.nthWeekdays.push([weekday, nth]);
    else rule.weekdays.push(weekday);
  }
  if (parts.size) throw new Error('A rule has only the parts read here');
  return rule;
}

// Days are numbers here, as dates.ts numbers them, and months count on past December.
const dayOf = (year: number, month: number, date: number) => new Date(0).setUTCFullYear(year, month, date) / DAY_MS;
const weekdayOf = (day: number) => (((day + 3) % 7) + 7) % 7;

/** A rule's dates from its start, a period at a time: the nth day, week, month or year from the start's own. */
function periods(rule: CalendarRule, anchor: LocalDate) {
  const start = dayNumber(anchor);
  const [year, month, date] = anchor.split('-').map(Number) as [number, number, number];
  let { months, monthDays, weekdays } = rule;
  const { unit, every, nthWeekdays, positions, weekStart = 0, until = Infinity } = rule;
  /** The first day of a day's week. */
  const weekOf = (day: number) => day - ((weekdayOf(day) - weekStart + 7) % 7);
  // A rule that names no day repeats on its start's.
  if (!monthDays.length && !weekdays.length && !nthWeekdays.length) {
    if (unit === 'week') weekdays = [weekdayOf(start)];
    if (unit === 'month' || unit === 'year') monthDays = [date];
    if (unit === 'year' && !months.length) months = [month];
  }

  /** The period a day falls in, or the last one before it. */
  const at = (day: number): number => {
    const d = new Date(day * DAY_MS);
    const years = d.getUTCFullYear() - year;
    const passed = {
      day: day - start,
      week: (weekOf(day) - weekOf(start)) / 7,
      month: years * 12 + d.getUTCMonth() + 1 - month,
      year: years,
    }[unit];
    return Math.floor(passed / every);
  };

  /** The dates in a period, or null once it's past the rule's end or year 9999. */
  const dates = (period: number): number[] | null => {
    const n = period * every;
    const week = weekOf(start) + n * 7;
    const [first, last] = {
      day: () => [start + n, start + n],
      week: () => [Math.max(week, start), week + 6],
      month: () => [dayOf(year, month - 1 + n, 1), dayOf(year, month + n, 0)],
      year: () => [dayOf(year + n, 0, 1), dayOf(year + n, 11, 31)],
    }[unit]() as [number, number];
    if (!(first <= Math.min(LAST_DAY, until))) return null;
    if (unit === 'month' && months.length && !months.includes(new Date(first * DAY_MS).getUTCMonth() + 1)) return [];
    let found: number[] = [];
    for (let day = first; day <= last; day++) {
      const d = new Date(day * DAY_MS);
      const inMonth = d.getUTCDate();
      if (months.length && !months.includes(d.getUTCMonth() + 1)) continue;
      if (weekdays.length && !weekdays.includes(weekdayOf(day))) continue;
      const monthEnd = dayOf(d.getUTCFullYear(), d.getUTCMonth() + 1, 0);
      if (monthDays.length && !monthDays.includes(inMonth) && !monthDays.includes(day - monthEnd - 1)) continue;
      const [from, to] = unit === 'year' && !months.length ? [first, last] : [day - inMonth + 1, monthEnd];
      const nth = Math.floor((day - from) / 7) + 1;
      const nthLast = -Math.floor((to - day) / 7) - 1;
      if (nthWeekdays.length && !nthWeekdays.some(([w, n]) => w === weekdayOf(day) && (n === nth || n === nthLast))) continue;
      found.push(day);
    }
    if (positions.length) {
      // As rrule has it: counting back past the first date gives the first, and a date chosen twice counts twice.
      found = positions
        .map((p) => (p > 0 ? found[p - 1] : found.slice(p)[0]))
        .filter((day) => day !== undefined)
        .sort((a, b) => a - b);
    }
    return found.filter((day) => day >= start && day <= until);
  };
  return { at, dates };
}

/** Every date in order from the period a day falls in. A rule with a count goes from its start, to count them. */
function* datesFrom(rule: CalendarRule, anchor: LocalDate, day: number): Generator<number> {
  const { at, dates } = periods(rule, anchor);
  let left = rule.count ?? Infinity;
  // shortcut: a rule that never matches, like Feb 30, is searched to year 9999, which takes a moment; offer only rules
  // that match if free text is ever allowed.
  for (let period = rule.count ? 0 : Math.max(0, at(day)); ; period++) {
    const found = dates(period);
    if (!found) return;
    for (const date of found) if (left-- > 0) yield date;
    if (left <= 0) return;
  }
}

/** A rule's first date after a day, or null. */
export function ruleAfter(rule: CalendarRule, anchor: LocalDate, after: LocalDate): LocalDate | null {
  const day = dayNumber(after);
  for (const date of datesFrom(rule, anchor, day)) if (date > day) return fromDayNumber(date);
  return null;
}

/** A rule's last date by a day, that day included, or null. */
export function ruleBefore(rule: CalendarRule, anchor: LocalDate, by: LocalDate): LocalDate | null {
  const day = Math.min(dayNumber(by), rule.until ?? Infinity);
  let last: number | undefined;
  if (rule.count) {
    for (const date of datesFrom(rule, anchor, day)) {
      if (date > day) break;
      last = date;
    }
  } else {
    const { at, dates } = periods(rule, anchor);
    for (let period = at(day); period >= 0 && last === undefined; period--) last = dates(period)?.filter((date) => date <= day).pop();
  }
  return last === undefined ? null : fromDayNumber(last);
}
