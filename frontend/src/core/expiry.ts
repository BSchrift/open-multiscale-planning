// Expiry on the device. At launch, backfillExpiry gives expires_at to what lacks it, and after the sync that sends those
// it works them out again. After each sync and at launch expireLocal removes what has expired here, and after each sync
// trimLists drops lists' old entries. The server does the same on its side; docs/retention.md has both.

import type { Clock } from './clock';
import { nowInstant } from './dates';
import { getMeta, META, setMeta } from './db';
import type { Db } from './db';
import { transact } from './records';
import { activeRetention, expiryDiffers, expiryFor, trimmedLists } from './retention';

/**
 * The fields an expiry counts from. One written after expires_at was means an app from before changed it. The server
 * keeps the same list (clearOvertakenExpiry in backend/internal/sync/store.go).
 */
const SOURCES = ['deleted_at', 'done_at', 'cancelled_at', 'state', 'end', 'week_start', 'answered_at', 'project_id'];
const BATCH = 100;
const LOWEST = '0000000000000-';

const placeholders = (ids: readonly string[]) => ({
  list: ids.map((_, i) => `:id${i}`).join(', '),
  params: Object.fromEntries(ids.map((id, i) => [`id${i}`, id])),
});

/**
 * Works out expires_at where it's missing, as on records held from before retention, or where an app from before has
 * changed what it counts from since, and writes it through the automatic writer: a field filled for the first time gets
 * the lowest clock, so any real edit from any device wins. In small transactions, so screens aren't held up. Returns
 * how many records it wrote.
 *
 * A fill can't be ordered against later edits, since its clock is below every one, so a launch leaves it alone once
 * written. The server clears an expiry that a writer which works none out, the calendar worker or an app from before,
 * overtakes, but only once it holds it: a change it took before the fill arrived, which this device hadn't pulled when
 * it filled in, leaves the fill wrong. So each fill is worked out again, with recheck, once a sync has sent it and
 * pulled to the end, and META.expiryRecheck says one is waiting for that.
 */
export async function backfillExpiry(db: Db, clock: Clock, recheck = false): Promise<number> {
  const policy = activeRetention();
  if (!policy) return 0;
  const sources = SOURCES.map((f) => `'${f}'`).join(', ');
  const overtaken = `EXISTS (
    SELECT 1 FROM json_each(r.clocks) j WHERE j.key IN (${sources}) AND j.value > json_extract(r.clocks, '$.expires_at'))`;
  const filled = `substr(json_extract(r.clocks, '$.expires_at'), 1, ${LOWEST.length}) = '${LOWEST}'`;
  // An attachment also comes back whenever its expiry isn't its task's: an app from before attachments changes a task's
  // expiry without passing it on.
  const where = recheck
    ? `${filled} AND ${overtaken}`
    : `json_extract(r.data, '$.expires_at') IS NULL OR (NOT ${filled} AND ${overtaken})
       OR (r.type = 'attachment' AND json_extract(r.data, '$.expires_at') IS NOT json_extract(t.data, '$.expires_at'))`;
  const rows = await db.all<{ id: string; type: string; data: string; clocks: string; task_data: string | null; task_clocks: string | null }>(
    `SELECT r.id, r.type, r.data, r.clocks, t.data AS task_data, t.clocks AS task_clocks
     FROM records r LEFT JOIN records t ON r.type = 'attachment' AND t.id = json_extract(r.data, '$.task_id') AND t.type = 'task'
     WHERE ${where}`,
  );
  const parse = (json: string) => JSON.parse(json) as Record<string, unknown>;
  // Most never expire, so only those whose expiry changes are written. A milestone's and an answer's depend on another
  // record, which the write path reads.
  const due = rows
    .filter((row) => {
      if (row.type === 'milestone' || row.type === 'block_outcome') return true;
      const data = parse(row.data);
      const task = row.task_data && row.task_clocks ? { data: parse(row.task_data), clocks: parse(row.task_clocks) } : null;
      return expiryDiffers(data.expires_at, expiryFor(row.type, { data, clocks: parse(row.clocks) }, policy, task));
    })
    .map((row) => row.id);
  let fills = false;
  for (let i = 0; i < due.length; i += BATCH) {
    await transact(db, clock, async (w) => {
      for (const id of due.slice(i, i + BATCH)) await w.automatic.refresh(id);
      // In the same transaction as the fills, so none can go up without its second look.
      if (await w.sql.get(`SELECT 1 FROM outbox WHERE field = 'expires_at' AND substr(clock, 1, ${LOWEST.length}) = '${LOWEST}' LIMIT 1`)) {
        await setMeta(w.sql, META.expiryRecheck, '1');
        fills = true;
      }
    });
  }
  if (recheck && !fills) await db.run('DELETE FROM meta WHERE key = :key', { key: META.expiryRecheck });
  return due.length;
}

/**
 * Removes records whose expires_at has passed, with their outbox rows. An expiry this device filled in that the server
 * hasn't had yet waits for the next sync, so the server's copy gets it and goes too. Returns how many it removed.
 */
export async function expireLocal(db: Db, clock: Clock): Promise<number> {
  if (!activeRetention()) return 0;
  const synced = Number((await getMeta(db, META.cursor)) ?? 0) > 0;
  const waits = synced
    ? `AND NOT EXISTS (SELECT 1 FROM outbox o WHERE o.record_id = r.id AND o.field = 'expires_at' AND substr(o.clock, 1, 14) = '${LOWEST}')`
    : '';
  let removed = 0;
  await db.transaction(async (tx) => {
    const ids = (
      await tx.all<{ id: string }>(
        `SELECT id FROM records r WHERE json_type(data, '$.expires_at') = 'text' AND json_extract(data, '$.expires_at') < :now ${waits}`,
        { now: nowInstant(clock) },
      )
    ).map((r) => r.id);
    for (let i = 0; i < ids.length; i += BATCH) {
      const { list, params } = placeholders(ids.slice(i, i + BATCH));
      await tx.run(`DELETE FROM outbox WHERE record_id IN (${list})`, params);
      await tx.run(`DELETE FROM records WHERE id IN (${list})`, params);
    }
    removed = ids.length;
  });
  if (removed > 0) db.notifyChanged({ source: 'remote' });
  return removed;
}

/**
 * Drops list entries past the scheduling period, as a write to their record would, from records no one writes again: a
 * project's slip log and the stretches pinned in settings. Trimming is a real change, written from the list this device
 * holds, so only after a pull that reached the end, never at launch. Returns how many records it wrote.
 */
export async function trimLists(db: Db, clock: Clock): Promise<number> {
  const policy = activeRetention();
  if (!policy) return 0;
  const rows = await db.all<{ id: string; type: string; data: string }>(
    `SELECT id, type, data FROM records
     WHERE (type = 'project' AND json_array_length(data, '$.slip_log') > 0)
        OR (type = 'settings' AND json_array_length(data, '$.plan_stretch.one_offs') > 0)`,
  );
  const due = rows.filter((row) => Object.keys(trimmedLists(row.type, JSON.parse(row.data) as Record<string, unknown>, policy, clock.now())).length > 0);
  if (due.length > 0) {
    await transact(db, clock, async (w) => {
      for (const { id } of due) await w.refresh(id);
    });
  }
  return due.length;
}
