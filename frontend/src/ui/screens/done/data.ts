// What Done reads, and Today's line, Week's day headings and More with it, all from core/done.ts.

import type { Clock } from '../../../core/clock';
import { today, weekDates } from '../../../core/dates';
import type { Sql } from '../../../core/db';
import { doneLine } from '../../../core/counts';
import { doneOn, loadDone } from '../../../core/done';
import type { DoneDay } from '../../../core/done';
import { getSettings } from '../../../core/records';
import type { LocalDate } from '../../../core/types';

export async function loadDoneDay(sql: Sql, clock: Clock, day: LocalDate): Promise<DoneDay> {
  return doneOn(day, await loadDone(sql, clock, day), clock);
}

/** What Done waits for before it draws: the day, and the settings its tags' colours come from. Its tags follow (useTagList). */
export async function loadDoneScreen(sql: Sql, clock: Clock, day: LocalDate) {
  const [done, settings] = await Promise.all([loadDoneDay(sql, clock, day), getSettings(sql)]);
  return { done, settings };
}

/** The Done line of each day of a week, up to today, which is as far as Done goes. A day with nothing has none. */
export type DoneLines = Record<LocalDate, ReturnType<typeof doneLine>>;

export async function loadDoneWeek(sql: Sql, clock: Clock, week: LocalDate): Promise<DoneLines> {
  const days = weekDates(week).filter((d) => d <= today(clock));
  if (!days.length) return {};
  const records = await loadDone(sql, clock, days[0]!, days.at(-1)!);
  return Object.fromEntries(days.map((d) => [d, doneLine(doneOn(d, records, clock))]));
}
