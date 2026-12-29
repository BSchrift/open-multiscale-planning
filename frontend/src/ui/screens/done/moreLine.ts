import type { Clock } from '../../../core/clock';
import { today } from '../../../core/dates';
import type { Sql } from '../../../core/db';
import { doneWords } from '../../../core/done';
import { loadDoneDay } from './data';

/** Done's row under More: '4 done · 4h 30m worked' today, or no line with neither. */
export async function moreLine(sql: Sql, clock: Clock): Promise<string | null> {
  return doneWords((await loadDoneDay(sql, clock, today(clock))).total)?.shown ?? null;
}
