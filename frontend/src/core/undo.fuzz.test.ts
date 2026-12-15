// Properties of the checks before an undo (undo.ts): mergeWrites, checkUndo and a reverse applied at once. Task writes
// only, so stillAhead keeps them all and no child record can be orphaned; blocks and picks have examples in undo.test.ts.

import { describe, expect, it } from 'vitest';
import { fixedClock, formatClock } from './clock';
import { META, setMeta } from './db';
import type { Db } from './db';
import { applyPlanChange } from './plan';
import type { RecordWrite } from './plan';
import { applyRemote, parse, same, transact } from './records';
import type { Fields } from './types';
import { checkUndo, mergeWrites, recorded } from './undo';
import { openTestDb } from '../platform/node-sqlite';
import { fc, fuzz, fuzzAsync, fuzzRuns, jsonValue, PROTOTYPE_KEYS } from '../test/fuzz';

const NOW = Date.parse('2026-11-02T15:00:00Z');
const clock = fixedClock(NOW);
const FIELDS = ['title', 'notes', 'x-new', 'deleted_at', ...PROTOTYPE_KEYS];
const IDS = ['r0', 'r1', 'r2'];
const someFields = (minKeys = 0) => fc.dictionary(fc.constantFrom(...FIELDS), jsonValue, { minKeys, maxKeys: 4 });

/** JSON with keys sorted at every level, for comparing values whatever order their keys arrived in. */
const sortKeys = (value: unknown): unknown =>
  Array.isArray(value)
    ? value.map(sortKeys)
    : value !== null && typeof value === 'object'
      ? Object.fromEntries(Object.keys(value).sort().map((k) => [k, sortKeys((value as Record<string, unknown>)[k])]))
      : value;
const canon = (value: unknown) => JSON.stringify(sortKeys(value));

async function withRecords(initial: Record<string, unknown>[]): Promise<Db> {
  const db = await openTestDb();
  await setMeta(db, META.deviceId, 'dev-a');
  await transact(db, clock, async (w) => {
    for (const [i, fields] of initial.entries()) await w.create('task', fields as Fields<'task'>, IDS[i]);
  });
  return db;
}

// Parsed with no prototype, so a field the record lacks reads as missing whatever its name.
const dataOf = async (db: Db, id: string) => parse((await db.get<{ data: string }>('SELECT data FROM records WHERE id = :id', { id }))!.data);
const dump = async (db: Db) => ({
  records: await db.all('SELECT id, type, data, clocks FROM records ORDER BY id'),
  outbox: await db.all('SELECT record_id, field, clock FROM outbox ORDER BY record_id, field'),
  meta: await db.all('SELECT key, value FROM meta ORDER BY key'),
});

describe('undo properties', () => {
  it('mergeWrites keeps first-appearance order, and later values win', () => {
    const write = fc.record({ type: fc.constantFrom('task' as const, 'project' as const), id: fc.constantFrom('a', 'b', 'c', 'd'), fields: someFields() });
    fuzz(fc.array(write, { maxLength: 10 }), (writes) => {
      const before = JSON.stringify(writes);
      const merged = mergeWrites(writes);
      const ids = [...new Set(writes.map((w) => w.id))];
      expect(merged.map((w) => w.id)).toEqual(ids);
      for (const [i, id] of ids.entries()) {
        const mine = writes.filter((w) => w.id === id);
        // Spread, as a later value defines the key: an own __proto__ field is a field, not a prototype.
        const fields = mine.reduce<Record<string, unknown>>((acc, w) => ({ ...acc, ...w.fields }), {});
        expect(canon(merged[i]!.fields)).toBe(canon(fields));
        expect(Object.keys(merged[i]!.fields).sort()).toEqual(Object.keys(fields).sort());
        expect(merged[i]!.type).toBe(mine.at(-1)!.type);
      }
      expect(JSON.stringify(writes)).toBe(before);
    });
  });

  it('checkUndo refuses exactly when a field it wrote has changed since, and writes nothing', async () => {
    const mutation = fc.record({
      field: fc.constantFrom(...FIELDS),
      value: fc.oneof(jsonValue, fc.constant(null)),
      remote: fc.boolean(),
      // Some write back the value the change left, which is no change.
      keep: fc.boolean(),
    });
    await fuzzAsync(
      fc.array(someFields(), { minLength: 1, maxLength: 3 }),
      fc.nat(),
      someFields(1),
      fc.array(mutation, { maxLength: 4 }),
      async (initial, target, change, mutations) => {
        const db = await withRecords(initial);
        const id = IDS[target % initial.length]!;
        const { reverse, wrote } = await transact(db, clock, async (w) =>
          recorded(w.sql, await applyPlanChange(w, { writes: [{ type: 'task', id, fields: change }] })),
        );
        const left = await dataOf(db, id);
        for (const [i, { field, value, remote, keep }] of mutations.entries()) {
          const v = keep ? (left[field] ?? null) : value;
          if (remote) {
            const c = formatClock({ wall: NOW + 60_000, counter: i, device: 'dev-b' });
            await applyRemote(db, [{ id, type: 'task', fields: Object.fromEntries([[field, { v, c }]]) }]);
          } else {
            await transact(db, fixedClock(NOW + 60_000), (w) => w.set('task', id, Object.fromEntries([[field, v]]) as Fields<'task'>));
          }
        }
        const now = await dataOf(db, id);
        const written = [...Object.keys(reverse.writes[0]!.fields), 'deleted_at'];
        const changed = written.some((f) => !same(now[f], left[f]));
        const before = await dump(db);
        const result = await transact(db, clock, (w) => checkUndo(w, reverse, wrote, clock, NOW));
        expect(await dump(db)).toEqual(before);
        if (changed) expect(result).toBe('changed');
        else expect(result).toEqual({ writes: reverse.writes });
      },
      { runs: fuzzRuns(30) },
    );
  });

  it('a reverse applied right after its change restores every field it wrote', async () => {
    await fuzzAsync(
      someFields(),
      someFields(1),
      async (initial, change) => {
        const db = await withRecords([initial]);
        const original = await dataOf(db, 'r0');
        const replaced = await transact(db, clock, (w) => w.set('task', 'r0', change as Fields<'task'>));
        await transact(db, fixedClock(NOW + 1000), (w) => w.set('task', 'r0', replaced));
        const restored = await dataOf(db, 'r0');
        for (const f of new Set([...Object.keys(change), ...Object.keys(original)])) {
          expect(canon(restored[f] ?? null)).toBe(canon(original[f] ?? null));
        }
      },
      { runs: fuzzRuns(30) },
    );
  });

  // A field written under an inherited name is put back like any other.
  it('reverses a write to a field named __proto__', async () => {
    const db = await withRecords([{ title: 'A' }]);
    const reverse = await transact(db, clock, (w) => applyPlanChange(w, { writes: [{ type: 'task', id: 'r0', fields: JSON.parse('{"__proto__":"x"}') }] }));
    const write: RecordWrite = reverse.writes[0]!;
    expect(Object.hasOwn(write.fields, '__proto__')).toBe(true);
    await transact(db, fixedClock(NOW + 1000), (w) => applyPlanChange(w, reverse));
    expect((await dataOf(db, 'r0'))['__proto__']).toBeNull();
  });
});
