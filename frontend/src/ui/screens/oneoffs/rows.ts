import type { Clock } from '../../../core/clock';
import { dayRange, nowInstant, thisWeek, today } from '../../../core/dates';
import type { Sql } from '../../../core/db';
import { completionsSince, oneOffTasks } from '../../../core/queries';
import { oneOffRows } from '../../../core/schedule';
import type { OneOffRow } from '../../../core/schedule';
import { isLater } from '../../../core/later';
import type { LocalDate } from '../../../core/types';

/** The One offs list as it stands today, with today's ticks. */
export async function oneOffList(sql: Sql, clock: Clock): Promise<OneOffRow[]> {
  const since = dayRange(today(clock), clock.zone()).from_utc;
  const tasks = await oneOffTasks(sql, { since, this_week: thisWeek(clock), now: nowInstant(clock) });
  const done = await completionsSince(sql, { since });
  return oneOffRows(tasks, done, clock);
}

/** Those to do as One offs lists them: not done, nor set aside in Later, which the page folds away with its own count. */
export const toDo = (rows: readonly OneOffRow[], today: LocalDate) => rows.filter((r) => !r.checked && !isLater(r.task, today));
