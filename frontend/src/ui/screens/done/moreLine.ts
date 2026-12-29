import type { Clock } from '../../../core/clock';
import { today } from '../../../core/dates';
import type { Sql } from '../../../core/db';
import { doneLine } from '../../../core/counts';
import { loadDoneDay } from './data';

/** Done's row under More: '4 done · 4h 30m worked' today, or no line with neither. */
export async function moreLine(sql: Sql, clock: Clock): Promise<string | null> {
  return doneLine(await loadDoneDay(sql, clock, today(clock)))?.shown ?? null;
}
