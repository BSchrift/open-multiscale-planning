// Where a date falls along a timeline's axis, and the months along it, for the timelines on Goals and Plan.

import { addMonths, dayNumber, monthStart } from '../../core/dates';
import type { LocalDate } from '../../core/types';

/** The dates a row spans, both inclusive. */
interface TimelineAxis {
  start: LocalDate;
  end: LocalDate;
}

/** A date's position along the axis, kept within it. */
export function axisPercent(axis: TimelineAxis, date: LocalDate): number {
  const span = Math.max(1, dayNumber(axis.end) - dayNumber(axis.start) + 1);
  return Math.max(0, Math.min(100, ((dayNumber(date) - dayNumber(axis.start)) / span) * 100));
}

/** The first of each month inside the axis. */
export function axisMonths(axis: TimelineAxis): LocalDate[] {
  const months: LocalDate[] = [];
  for (let d = monthStart(axis.start); d <= axis.end; d = addMonths(d, 1)) {
    if (d >= axis.start) months.push(d);
  }
  return months;
}
