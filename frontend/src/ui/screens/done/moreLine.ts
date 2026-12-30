import type { Clock } from '../../../core/clock';
import { today } from '../../../core/dates';
import type { Sql } from '../../../core/db';
import { doneWords } from '../../../core/done';
import { loadDoneDay } from './data';

/** Done's row under More: what today came to, '4 done · 4h 30m worked today'. */
export async function moreLine(sql: Sql, clock: Clock): Promise<string | null> {
  const words = doneWords((await loadDoneDay(sql, clock, today(clock))).total);
  return words && `${words.shown} today`;
}
