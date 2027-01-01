// Which days of the week an unavailable time is on: every day, the weekdays, the weekend, or any others picked.

import { isWeekday } from './dates';
import type { AvailabilityBlock, Weekday } from './types';

const ALL_DAYS: readonly Weekday[] = [0, 1, 2, 3, 4, 5, 6];
const WEEKDAYS: readonly Weekday[] = [0, 1, 2, 3, 4];
const WEEKEND: readonly Weekday[] = [5, 6];

/** The days a closed time is on. They arrive through sync. */
export function closedDays(b: Pick<AvailabilityBlock, 'days' | 'on'>): readonly Weekday[] {
  if (b.days === 'weekdays') return WEEKDAYS;
  if (b.days === 'weekends') return WEEKEND;
  return Array.isArray(b.on) ? b.on.filter(isWeekday) : ALL_DAYS;
}

/** What to store for a closed time on these days: one of the three sets where it is one, else the days themselves. */
export function closedOn(days: readonly Weekday[]): Pick<AvailabilityBlock, 'days' | 'on'> {
  const same = (set: readonly Weekday[]) => set.length === days.length && set.every((d) => days.includes(d));
  if (same(ALL_DAYS)) return { days: 'all' };
  if (same(WEEKDAYS)) return { days: 'weekdays' };
  if (same(WEEKEND)) return { days: 'weekends' };
  return { days: 'all', on: [...days] };
}
