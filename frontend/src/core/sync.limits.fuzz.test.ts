// Properties of how runSync splits the outbox into requests (readBatch in sync.ts), with the protocol's limits made small
// so records near them are cheap to make. The limits are mocked for this whole file, so tests at the real limits live in
// sync.test.ts.

import { describe, expect, it, vi } from 'vitest';
import { fixedClock, formatClock } from './clock';
import { META, setMeta } from './db';
import type { Db } from './db';
import { applyRemote, parse, transact } from './records';
import { runSync, SyncError } from './sync';
import type { SyncRequest, SyncSend } from './sync';
import { fakeSyncServer } from './sync-testing';
import type { Fields, RecordChange } from './types';
import { openTestDb } from '../platform/node-sqlite';
import { anyText, fc, fuzzAsync, fuzzRuns } from '../test/fuzz';

vi.mock('@multiscale/config', async (importOriginal) => {
  const m = await importOriginal<typeof import('@multiscale/config')>();
  return { ...m, protocol: { ...m.protocol, sync: { ...m.protocol.sync, maxChanges: 5, maxRecordBytes: 2048, mergedRoomBytes: 64, clientBatchBytes: 6144 } } };
});

const MAX_CHANGES = 5;
const RECORD_BYTES = 2048;
const MERGED_ROOM = 64;
const BATCH_BYTES = 6144;
const NOW = Date.parse('2026-11-02T15:00:00Z');
const EXPIRES = '2099-01-01T00:00:00Z';

/** A value's size in JSON as the Go server measures it: U+2028 and U+2029 are 6-byte escapes there. */
const goBytes = (value: unknown) => {
  const json = JSON.stringify(value);
  return new TextEncoder().encode(json).length + 3 * (json.match(/[\u2028\u2029]/g)?.length ?? 0);
};
const loneDelete = (change: RecordChange) => Object.keys(change.fields).length === 1 && 'deleted_at' in change.fields;

// Characters whose JSON size differs most between encodings and escapes, by about how many bytes each takes.
const UNITS: [string, number][] = [
  ['\u2028', 6],
  ['\u2029', 6],
  ['\0', 6],
  ['\uD800', 6],
  ['😀', 4],
  ['é', 2],
  ['a', 1],
];
const sizedText = fc
  .tuple(fc.constantFrom(...UNITS), fc.integer({ min: 1700, max: 2300 }), anyText({ maxLength: 20 }))
  .map(([[unit, bytes], target, tail]) => unit.repeat(Math.floor(target / bytes)) + tail);

const recordPlan = fc.record({
  title: anyText({ maxLength: 20 }),
  notes: fc.oneof(sizedText, anyText({ maxLength: 40 })),
  deleted: fc.boolean(),
  // An expiry from the server, then a local edit to another field.
  expires: fc.boolean(),
});
type RecordPlan = typeof recordPlan extends fc.Arbitrary<infer T> ? T : never;

async function fixture(plans: readonly RecordPlan[]): Promise<Db> {
  const db = await openTestDb();
  await setMeta(db, META.deviceId, 'dev-a');
  const clock = fixedClock(NOW);
  for (const [i, { title, notes, deleted, expires }] of plans.entries()) {
    const id = `k${String(i).padStart(2, '0')}`;
    if (expires) {
      const c = formatClock({ wall: NOW - 1000, counter: i, device: 'dev-b' });
      await applyRemote(db, [{ id, type: 'task', fields: { title: { v: 'from the server', c }, expires_at: { v: EXPIRES, c } } }]);
      await transact(db, clock, (w) => w.set('task', id, { notes } as Fields<'task'>));
    } else {
      await transact(db, clock, (w) => w.create('task', { title, notes } as Fields<'task'>, id));
    }
    if (deleted) await transact(db, clock, (w) => w.delete('task', id));
  }
  return db;
}

interface Pending {
  data: Record<string, unknown>;
  fields: Record<string, { v: unknown; c: string }>;
  /** Over the limit as queued, by its change or as a whole. */
  over: boolean;
  /** Over the limit as a whole, with the room a merge has: then nothing but its delete can go. */
  wholeOver: boolean;
}

/** Each queued record's change as readBatch builds it, and whether it is over the limit, by the server's measure. */
async function pending(db: Db): Promise<Map<string, Pending>> {
  const out = await db.all<{ record_id: string; field: string; clock: string }>('SELECT record_id, field, clock FROM outbox ORDER BY record_id');
  const rows = new Map((await db.all<{ id: string; data: string; clocks: string }>('SELECT id, data, clocks FROM records')).map((r) => [r.id, r]));
  const result = new Map<string, Pending>();
  for (const { record_id, field, clock } of out) {
    const row = rows.get(record_id)!;
    const data = parse(row.data);
    const clocks = parse(row.clocks);
    const entry = result.get(record_id) ?? { data, fields: {}, over: false, wholeOver: false };
    entry.fields[field] = { v: data[field] ?? null, c: clock };
    if (typeof data.expires_at === 'string' && typeof clocks.expires_at === 'string' && !entry.fields.expires_at) entry.fields.expires_at = { v: data.expires_at, c: clocks.expires_at };
    const whole = goBytes(Object.fromEntries(Object.keys(data).map((f) => [f, { v: data[f], c: clocks[f] }])));
    entry.wholeOver = whole > RECORD_BYTES + MERGED_ROOM;
    entry.over = goBytes(entry.fields) > RECORD_BYTES || entry.wholeOver;
    result.set(record_id, entry);
  }
  return result;
}

describe('runSync batching at the limits', () => {
  it('fits every request and change to the server, and sends each queued record once or holds it', async () => {
    await fuzzAsync(
      fc.array(recordPlan, { minLength: 1, maxLength: 14 }),
      async (plans) => {
        const db = await fixture(plans);
        const queued = await pending(db);
        const server = fakeSyncServer({ now: () => NOW });
        const sent: SyncRequest[] = [];
        const accepted: SyncRequest[] = [];
        // Like the server: a change over its limit, by its own measure, refuses the request whole.
        const send: SyncSend = async (request) => {
          sent.push(JSON.parse(JSON.stringify(request)) as SyncRequest);
          if (request.changes.some((c) => !loneDelete(c) && goBytes(c.fields) > RECORD_BYTES)) throw new SyncError('too_large');
          accepted.push(sent.at(-1)!);
          return server.send(request);
        };
        const result = await runSync(db, send).then(
          () => null,
          (error: unknown) => error,
        );
        if (result !== null) expect(result).toEqual(new SyncError('too_large'));

        for (const { changes } of sent) {
          expect(changes.length).toBeLessThanOrEqual(MAX_CHANGES);
          expect(new Set(changes.map((c) => c.id)).size).toBe(changes.length);
          if (changes.length > 1) expect(changes.reduce((sum, c) => sum + goBytes(c), 0)).toBeLessThanOrEqual(BATCH_BYTES);
          for (const change of changes) {
            if (!loneDelete(change)) expect(goBytes(change.fields)).toBeLessThanOrEqual(RECORD_BYTES);
            const record = queued.get(change.id)!;
            // Over the limit as a whole, a record goes only as its delete, and only once deleted. One over it only by its
            // change sends its delete first; what's left of it may then fit, and goes.
            if (record.wholeOver || (record.over && 'deleted_at' in change.fields)) {
              expect(loneDelete(change)).toBe(true);
              expect(record.data.deleted_at).toBeTruthy();
            }
            // Its expiry goes with every change but a lone delete, so the server can tell a change to an expired record.
            if (!loneDelete(change) && typeof record.data.expires_at === 'string') expect(change.fields.expires_at?.v).toBe(record.data.expires_at);
          }
        }

        // No record goes twice with the same clocks in one sync, among requests the server took.
        const seen = new Set<string>();
        for (const change of accepted.flatMap((r) => r.changes)) {
          const key = JSON.stringify([change.id, Object.entries(change.fields).map(([f, e]) => [f, e.c])]);
          expect(seen.has(key), `${change.id} sent twice`).toBe(false);
          seen.add(key);
        }

        const left = new Set((await db.all<{ record_id: string }>('SELECT DISTINCT record_id FROM outbox')).map((r) => r.record_id));
        for (const [id, record] of queued) {
          const held = server.record(id);
          if (left.has(id)) {
            // Held: counted in the error unless deleted, when its delete went alone.
            expect(record.over).toBe(true);
            if (record.data.deleted_at) expect(held?.deleted_at).toEqual(record.fields.deleted_at);
            else expect(result).not.toBeNull();
            continue;
          }
          for (const [field, { v, c }] of Object.entries(record.fields)) expect(held?.[field], `${id}.${field}`).toEqual({ v, c });
        }
      },
      { runs: fuzzRuns(30) },
    );
  });
});
