// The checks before an undo from the undo history, which can come long after the change, here or after a sync. Each
// change already returns its exact reverse (applyPlanChange); this decides whether that reverse may still be applied.
// A change keeps what it wrote, read in its own transaction:
//
//   const { reverse, wrote } = await transact(db, clock, async (w) => recorded(w.sql, await applyPlanChange(w, change)));
//
// and an undo checks it in the undo's transaction, applying what comes back unless it's a refusal.

import type { Clock } from './clock';
import { instantMs } from './dates';
import { EXAMPLE_TITLE, isExample } from './example';
import type { Sql } from './db';
import type { PlanChange, RecordWrite } from './plan';
import { getRecord, parse, same } from './records';
import type { Writer } from './records';
import { stillAhead } from './tasks';
import type { RecordType } from './types';

/** Why an undo can't go ahead: something it would put back has changed since, or its time has gone by. */
export type Refusal = 'changed' | 'past';

/** One write per record, in the order each first appears, with the fields of every write to it; later values win. */
export function mergeWrites(writes: readonly RecordWrite[]): RecordWrite[] {
  const byId = new Map<string, RecordWrite>();
  for (const w of writes) byId.set(w.id, { ...w, fields: { ...byId.get(w.id)?.fields, ...w.fields } });
  return [...byId.values()];
}

async function readData(sql: Sql, ids: readonly string[]): Promise<Map<string, Record<string, unknown>>> {
  const rows = await sql.all<{ id: string; data: string }>('SELECT id, data FROM records WHERE id IN (SELECT value FROM json_each(:ids))', {
    ids: JSON.stringify([...new Set(ids)]),
  });
  return new Map(rows.map((row) => [row.id, parse(row.data)]));
}

/**
 * The values a change left on the fields its reverse puts back, and each record's deleted_at, so a record deleted since
 * counts as changed. Read it in the change's own transaction, so no sync lands between the change and the read.
 */
export async function readWrote(sql: Sql, reverse: PlanChange): Promise<RecordWrite[]> {
  const records = mergeWrites(reverse.writes);
  const stored = await readData(sql, records.map((r) => r.id));
  return records.map(({ type, id, fields }) => {
    const data = stored.get(id) ?? {};
    return { type, id, fields: Object.fromEntries([...Object.keys(fields), 'deleted_at'].map((f) => [f, data[f] ?? null])) };
  });
}

/** A change's reverse and what it wrote, as the undo history keeps them. */
export interface Recorded {
  reverse: PlanChange;
  wrote: RecordWrite[];
}

/** The reverse a change returned, with what it wrote. Call it in the change's own transaction. */
export async function recorded(sql: Sql, reverse: PlanChange): Promise<Recorded> {
  return { reverse, wrote: await readWrote(sql, reverse) };
}

/** The records that point at a record of each type, by the field that holds its id. */
const CHILDREN: Partial<Record<RecordWrite['type'], readonly (readonly [RecordType, string])[]>> = {
  objective: [
    ['project', 'objective_id'],
    ['practice', 'objective_id'],
  ],
  project: [
    ['milestone', 'project_id'],
    ['task', 'project_id'],
  ],
  milestone: [['task', 'milestone_id']],
  task: [
    ['task_completion', 'task_id'],
    ['time_block', 'task_id'],
    ['week_pick', 'task_id'],
    ['attachment', 'task_id'],
  ],
  practice: [['time_block', 'practice_id']],
  memo: [['attachment', 'memo_id']],
};

/**
 * Whether applying these writes would delete a record that a live record now points at, one they neither delete too
 * nor move elsewhere.
 */
async function wouldOrphan(sql: Sql, writes: readonly RecordWrite[]): Promise<boolean> {
  const deleting = writes.filter((w) => w.fields.deleted_at != null);
  const gone = new Set(deleting.map((w) => w.id));
  for (const { type, id } of deleting) {
    for (const [child, field] of CHILDREN[type] ?? []) {
      const moved = new Set(writes.filter((w) => field in w.fields && w.fields[field] !== id).map((w) => w.id));
      const rows = await sql.all<{ id: string }>(`SELECT id FROM ${child} WHERE ${field} = :id AND deleted_at IS NULL`, { id });
      if (rows.some((row) => !gone.has(row.id) && !moved.has(row.id))) return true;
    }
  }
  return false;
}

/** The reverse of a change that made Example project, leaving the project where it's somebody's own by now: renamed, or with anything else in it. */
export async function sparingExample(sql: Sql, reverse: PlanChange): Promise<PlanChange> {
  const taken = reverse.writes.find((w) => w.type === 'project' && isExample(w.id) && w.fields.deleted_at != null);
  if (!taken) return reverse;
  const project = await getRecord(sql, 'project', taken.id);
  return project?.title === EXAMPLE_TITLE && !(await wouldOrphan(sql, reverse.writes)) ? reverse : { writes: reverse.writes.filter((w) => w !== taken) };
}

/**
 * Whether a change's reverse may be applied now, all or nothing, and the writes to apply if so. Refused when any field
 * the change wrote, or its record's deleted_at, no longer holds what the change left, as after an edit here or a sync,
 * or the record is gone; when it would delete a record something else now points at, as a project the phone has added
 * a task to; or when it would put a block's start into time that has gone by since the change, at since. Writes to
 * blocks that have started or passed since, and to picks of weeks that have ended since, are left out, as an untick
 * leaves them; a reverse with nothing else left is refused as gone by.
 */
export async function checkUndo(w: Writer, reverse: PlanChange, wrote: readonly RecordWrite[], clock: Clock, since: number): Promise<PlanChange | Refusal> {
  const stored = await readData(w.sql, wrote.map((r) => r.id));
  const changed = wrote.some(({ id, fields }) => {
    const data = stored.get(id);
    return !data || Object.entries(fields).some(([field, value]) => !same(data[field], value));
  });
  if (changed) return 'changed';
  const writes = await stillAhead(w, (await sparingExample(w.sql, reverse)).writes, clock, since);
  if (writes.length === 0 && reverse.writes.length > 0) return 'past';
  const goneBy = (start: unknown) => typeof start === 'string' && instantMs(start) < clock.now() && instantMs(start) > since;
  const intoPast = writes.some((r) => r.type === 'time_block' && goneBy(r.fields.start));
  if (intoPast) return 'past';
  if (await wouldOrphan(w.sql, writes)) return 'changed';
  return { writes };
}
