import type { Clock } from '../../../core/clock';
import type { Sql } from '../../../core/db';
import { today } from '../../../core/dates';
import { oneOffList, toDo } from './rows';

/** The live line under this area's row on the phone's More page. */
export async function moreLine(sql: Sql, clock: Clock): Promise<string | null> {
  const open = toDo(await oneOffList(sql, clock), today(clock)).length;
  return open ? `${open} to do` : null;
}
