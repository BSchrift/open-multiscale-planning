// Properties of the write path and the merge (records.ts): applyRemote, set and setMany, create, and rebaseClocks.
// Every database gets a fixed device id and every record an explicit id, so one seed always gives one run.

import { describe, expect, it, vi } from 'vitest';
import { clockWins, fixedClock, formatClock, isClock, parseClock } from './clock';
import { getMeta, META, setMeta } from './db';
import type { Db } from './db';
import { applyRemote, ID_PATTERN, practiceSessionId, rebaseClocks, sessionDay, transact } from './records';
import type { Fields, RecordChange } from './types';
import { openTestDb } from '../platform/node-sqlite';
import { anyText, clockString, fc, fuzz, fuzzAsync, fuzzRuns, jsonValue, printableId, PROTOTYPE_KEYS, validDay } from '../test/fuzz';

const NOW = Date.parse('2026-11-02T15:00:00Z');
const HOUR = 60 * 60_000;
const DAY = 24 * HOUR;
const MAX_WALL = 9_999_999_999_999;

async function freshDb(): Promise<Db> {
  const db = await openTestDb();
  await setMeta(db, META.deviceId, 'dev-a');
  return db;
}

interface Row {
  id: string;
  type: string;
  data: string;
  clocks: string;
}
interface OutboxRow {
  record_id: string;
  type: string;
  field: string;
  clock: string;
}
const records = (db: Db) => db.all<Row>('SELECT id, type, data, clocks FROM records ORDER BY id');
const outbox = (db: Db) => db.all<OutboxRow>('SELECT record_id, type, field, clock FROM outbox ORDER BY record_id, field');
const dump = async (db: Db) => ({ records: await records(db), outbox: await outbox(db), meta: await db.all('SELECT key, value FROM meta ORDER BY key') });

/** JSON with keys sorted at every level: field order follows arrival order, which a merge doesn't promise. */
const sortKeys = (value: unknown): unknown =>
  Array.isArray(value)
    ? value.map(sortKeys)
    : value !== null && typeof value === 'object'
      ? Object.fromEntries(Object.keys(value).sort().map((k) => [k, sortKeys((value as Record<string, unknown>)[k])]))
      : value;
const canon = (value: unknown) => JSON.stringify(sortKeys(value));
const canonRows = (rows: Row[]) => rows.map((r) => ({ id: r.id, type: r.type, data: canon(JSON.parse(r.data)), clocks: canon(JSON.parse(r.clocks)) }));

/** Settles a promise into its value or its error, so two paths can be compared. */
const settle = <T>(p: Promise<T>) => p.then((value) => ({ ok: true as const, value }), (error: unknown) => ({ ok: false as const, error }));

// --- applyRemote ---

// One type per id, an unknown one included: the server keys records by type and id, and one id with two types would be
// two records there but one here.
const TYPE_OF = new Map([
  ['t1', 'task'],
  ['t2', 'task'],
  ['__proto__', 'task'],
  ['constructor', 'task'],
  ['f1', 'future_thing'],
]);
const TASK_IDS = ['t1', 't2', '__proto__', 'constructor'];
const REMOTE_FIELDS = ['title', 'notes', 'deleted_at', 'x-new', ...PROTOTYPE_KEYS];

// Devices other than this one's, so one clock never names two writes with different values.
const remoteClock = fc
  .tuple(
    fc.oneof(fc.constantFrom(0, 1_700_000_000_000, MAX_WALL), fc.integer({ min: 0, max: MAX_WALL })),
    fc.oneof(fc.constantFrom(0, 999_999), fc.integer({ min: 0, max: 999_999 })),
    fc.constantFrom('dev-r1', 'dev-r2'),
  )
  .map(([wall, counter, device]) => formatClock({ wall, counter, device }));
const malformedClock = clockString.filter((c) => !isClock(c));

/** A server change list, well-formed and not. Values are a function of (id, field, clock), as a real clock names one write. */
const remoteBatch = fc
  .record({ pool: fc.uniqueArray(remoteClock, { minLength: 1, maxLength: 6 }), value: fc.func(jsonValue) })
  .chain(({ pool, value }) => {
    const entry = (id: string, field: string) =>
      fc.oneof(
        { weight: 8, arbitrary: fc.constantFrom(...pool).map((c) => ({ v: value(id, field, c), c })) },
        {
          weight: 1,
          arbitrary: fc.oneof(
            fc.constant(null),
            fc.constant('x'),
            fc.constant({ v: 1, c: 5 }),
            malformedClock.map((c) => ({ v: value(id, field, c), c })),
            // A clock with no value beside it: the server always sends v, so this only checks the reading is safe. Its own
            // devices, so a clock is always sent with a value or always without.
            fc.constantFrom(...pool).map((c) => ({ c: c.replace('-dev-r', '-dev-v') })),
          ),
        },
      );
    const wellFormed = fc.constantFrom(...TYPE_OF.keys()).chain((id) =>
      fc
        .array(
          fc.constantFrom(...REMOTE_FIELDS).chain((field) => entry(id, field).map((e) => [field, e] as const)),
          { maxLength: 5 },
        )
        .map((entries) => ({ id, type: TYPE_OF.get(id)!, fields: Object.fromEntries(entries) })),
    );
    const c = pool[0]!;
    const malformed = fc.constantFrom<unknown>(
      null,
      { id: '', type: 'task', fields: { title: { v: 'x', c } } },
      { id: 'a b', type: 'task', fields: { title: { v: 'x', c } } },
      { id: 'x'.repeat(201), type: 'task', fields: { title: { v: 'x', c } } },
      { id: 5, type: 'task', fields: { title: { v: 'x', c } } },
      { id: 't1', type: 3, fields: { title: { v: 'x', c } } },
      { id: 't1', type: 'task', fields: null },
    );
    return fc.array(fc.oneof({ weight: 5, arbitrary: wellFormed }, { weight: 1, arbitrary: malformed }), { maxLength: 12 });
  })
  .map((changes) => changes as unknown as RecordChange[]);

/** A record made on this device first, so local clocks compete with the server's. */
const localSeed = fc.option(
  fc.record({
    id: fc.constantFrom(...TASK_IDS),
    fields: fc.dictionary(fc.constantFrom(...REMOTE_FIELDS), jsonValue, { minKeys: 1, maxKeys: 4 }),
    wall: fc.oneof(fc.constant(1_700_000_000_000), fc.integer({ min: 0, max: MAX_WALL })),
  }),
  { nil: undefined },
);
type Seed = typeof localSeed extends fc.Arbitrary<infer T> ? T : never;

async function seeded(seed: Seed): Promise<Db> {
  const db = await freshDb();
  if (seed) await transact(db, fixedClock(seed.wall), (w) => w.create('task', seed.fields as Fields<'task'>, seed.id));
  return db;
}

const isWellFormed = (change: unknown): change is RecordChange =>
  !!change &&
  typeof change === 'object' &&
  typeof (change as RecordChange).id === 'string' &&
  ID_PATTERN.test((change as RecordChange).id) &&
  typeof (change as RecordChange).type === 'string' &&
  !!(change as RecordChange).fields;

interface ModelRecord {
  type: string;
  data: Map<string, unknown>;
  clocks: Map<string, string>;
}

/** What applyRemote should leave: per field, the highest valid clock and its value, counted as each one improves. */
function merged(start: Row[], startClock: string | null, changes: readonly unknown[]) {
  const held = new Map<string, ModelRecord>(
    start.map((r) => [r.id, { type: r.type, data: new Map(Object.entries(JSON.parse(r.data))), clocks: new Map(Object.entries(JSON.parse(r.clocks))) }]),
  );
  let applied = 0;
  let highest = startClock;
  for (const change of changes) {
    if (!isWellFormed(change)) continue;
    for (const [field, entry] of Object.entries(change.fields)) {
      const { v, c } = (entry ?? {}) as { v?: unknown; c?: unknown };
      if (!isClock(c)) continue;
      if (!highest || c > highest) highest = c;
      const record = held.get(change.id);
      if (record && !clockWins(c, record.clocks.get(field))) continue;
      const into = record ?? { type: change.type, data: new Map(), clocks: new Map() };
      held.set(change.id, into);
      into.data.set(field, v ?? null);
      into.clocks.set(field, c);
      applied++;
    }
  }
  const rows = [...held].map(([id, r]) => ({ id, type: r.type, data: canon(Object.fromEntries(r.data)), clocks: canon(Object.fromEntries(r.clocks)) }));
  return { applied, highest, held, rows: rows.sort((a, b) => (a.id < b.id ? -1 : 1)) };
}

/** A permutation of a batch, as indices so it shrinks well, and cut points that split it into 1 to 4 calls. */
const reordered = remoteBatch.chain((batch) =>
  fc.tuple(
    fc.constant(batch),
    fc.shuffledSubarray([...batch.keys()], { minLength: batch.length, maxLength: batch.length }),
    fc.uniqueArray(fc.integer({ min: 0, max: batch.length }), { maxLength: 3 }),
  ),
);

describe('applyRemote properties', () => {
  it('never throws and is idempotent', async () => {
    await fuzzAsync(
      localSeed,
      remoteBatch,
      async (seed, batch) => {
        const db = await seeded(seed);
        await applyRemote(db, batch);
        const once = await dump(db);
        expect(await applyRemote(db, batch)).toBe(0);
        expect(await dump(db)).toEqual(once);
      },
      { runs: fuzzRuns(40) },
    );
  });

  it('never throws on any array', async () => {
    await fuzzAsync(
      fc.array(fc.anything(), { maxLength: 6 }),
      async (batch) => {
        const db = await freshDb();
        await applyRemote(db, batch as RecordChange[]);
      },
      { runs: fuzzRuns(40) },
    );
  });

  it('converges under any order and split', async () => {
    await fuzzAsync(
      localSeed,
      reordered,
      async (seed, [batch, order, cuts]) => {
        const whole = await seeded(seed);
        await applyRemote(whole, batch);
        const parts = await seeded(seed);
        const shuffled = order.map((i) => batch[i]!);
        const bounds = [0, ...[...cuts].sort((a, b) => a - b), shuffled.length];
        for (let i = 1; i < bounds.length; i++) await applyRemote(parts, shuffled.slice(bounds[i - 1], bounds[i]));
        expect(canonRows(await records(parts))).toEqual(canonRows(await records(whole)));
        expect(await getMeta(parts, META.clock)).toBe(await getMeta(whole, META.clock));
        expect(await outbox(parts)).toEqual(await outbox(whole));
      },
      { runs: fuzzRuns(40) },
    );
  });

  it('leaves each field at its highest valid clock with that clock’s value, counting each improvement', async () => {
    await fuzzAsync(
      localSeed,
      remoteBatch,
      async (seed, batch) => {
        const db = await seeded(seed);
        const before = await outbox(db);
        const expected = merged(await records(db), await getMeta(db, META.clock), batch);
        expect(await applyRemote(db, batch)).toBe(expected.applied);
        const after = await records(db);
        expect(canonRows(after)).toEqual(expected.rows);
        // META.clock is the highest seen, a clock that lost its field included, so later local writes sort above it.
        expect(await getMeta(db, META.clock)).toBe(expected.highest);
        // A local edit stays queued only while its clock still wins.
        const kept = before.filter((row) => expected.held.get(row.record_id)?.clocks.get(row.field) === row.clock);
        expect(await outbox(db)).toEqual(kept);
        for (const row of after) {
          const data = JSON.parse(row.data) as object;
          const clocks = JSON.parse(row.clocks) as object;
          for (const field of Object.keys(clocks)) expect(Object.hasOwn(data, field)).toBe(true);
          for (const field of PROTOTYPE_KEYS) if (expected.held.get(row.id)?.clocks.has(field)) expect(Object.hasOwn(clocks, field)).toBe(true);
        }
      },
      { runs: fuzzRuns(40) },
    );
  });

  it('changes nothing for a batch of only malformed changes', async () => {
    const malformedOnly = remoteBatch.map((batch) =>
      (batch.filter((c) => !isWellFormed(c)) as unknown[]).concat(batch.filter(isWellFormed).map((c) => ({ ...c, fields: Object.fromEntries(Object.keys(c.fields).map((f) => [f, { v: 1, c: 'not a clock' }])) }))),
    );
    await fuzzAsync(
      localSeed,
      malformedOnly,
      async (seed, batch) => {
        const db = await seeded(seed);
        const before = await dump(db);
        const notify = vi.spyOn(db, 'notifyChanged');
        expect(await applyRemote(db, batch as RecordChange[])).toBe(0);
        expect(await dump(db)).toEqual(before);
        expect(notify).not.toHaveBeenCalled();
      },
      { runs: fuzzRuns(40) },
    );
  });

  it('keeps the type a record already has', async () => {
    await fuzzAsync(
      remoteClock,
      jsonValue,
      async (c, v) => {
        const db = await freshDb();
        await transact(db, fixedClock(NOW), (w) => w.create('task', { title: 'Mine' }, 't1'));
        await applyRemote(db, [{ id: 't1', type: 'future_thing', fields: { 'x-new': { v, c } } }]);
        const [row] = await records(db);
        expect(row!.type).toBe('task');
        expect(canon(JSON.parse(row!.data))).toBe(canon({ title: 'Mine', 'x-new': v }));
      },
      { runs: fuzzRuns(40) },
    );
  });

  // Field names an object inherits read as the inherited member when the record lacks them, so a field another device
  // wrote under such a name was never stored here.
  it('stores fields named like Object.prototype members as their own fields', async () => {
    const db = await freshDb();
    const c = '1700000000000-000000-dev-r1';
    const change = JSON.parse(
      `{"id":"t","type":"task","fields":{"constructor":{"v":"x","c":"${c}"},"__proto__":{"v":{"a":1},"c":"${c}"},"toString":{"v":1,"c":"${c}"}}}`,
    ) as RecordChange;
    expect(await applyRemote(db, [change])).toBe(3);
    const [row] = await records(db);
    const data = JSON.parse(row!.data) as Record<string, unknown>;
    for (const field of ['constructor', '__proto__', 'toString']) expect(Object.hasOwn(data, field)).toBe(true);
    expect(canon(data)).toBe(canon(JSON.parse('{"constructor":"x","__proto__":{"a":1},"toString":1}')));
  });

  it('takes the widest clock without throwing', async () => {
    const db = await freshDb();
    const c = '9999999999999-999999-dev-r1';
    expect(await applyRemote(db, [{ id: 't1', type: 'task', fields: { title: { v: 'x', c } } }])).toBe(1);
    expect(await getMeta(db, META.clock)).toBe(c);
  });
});

// --- the write path ---

const WRITE_FIELDS = ['title', 'notes', 'estimate_min', 'x-new', ...PROTOTYPE_KEYS];
const someFields = (maxKeys: number) => fc.dictionary(fc.constantFrom(...WRITE_FIELDS), jsonValue, { maxKeys });

async function withRecords(initial: Record<string, unknown>[]): Promise<Db> {
  const db = await freshDb();
  await transact(db, fixedClock(NOW), async (w) => {
    for (const [i, fields] of initial.entries()) await w.create('task', fields as Fields<'task'>, `r${i}`);
  });
  return db;
}

describe('write path properties', () => {
  it('setMany writes what set would one by one', async () => {
    const write = fc.record({ index: fc.nat(), fields: someFields(4) });
    const bad = fc.constantFrom({ id: 'missing', fields: { title: 'x' } }, { id: 'r0', fields: { id: 'x' } });
    await fuzzAsync(
      fc.array(someFields(3), { minLength: 1, maxLength: 6 }),
      fc.array(fc.oneof({ weight: 12, arbitrary: write }, { weight: 1, arbitrary: bad }), { maxLength: 8 }),
      async (initial, planned) => {
        const writes = planned.map((w) => ('index' in w ? { type: 'task' as const, id: `r${w.index % initial.length}`, fields: w.fields } : { type: 'task' as const, ...w }));
        const many = await withRecords(initial);
        const one = await withRecords(initial);
        const manyBefore = await dump(many);
        const later = fixedClock(NOW + 1000);
        const a = await settle(transact(many, later, (w) => w.setMany(writes)));
        const b = await settle(
          transact(one, later, async (w) => {
            const replaced: unknown[] = [];
            for (const { id, fields } of writes) replaced.push(await w.set('task', id, fields as Fields<'task'>));
            return replaced as Record<string, unknown>[];
          }),
        );
        expect(a.ok).toBe(b.ok);
        if (!a.ok || !b.ok) {
          // Rolled back: nothing of a failed write stays.
          expect(await dump(many)).toEqual(manyBefore);
          expect(await dump(one)).toEqual(manyBefore);
          return;
        }
        // Data alike; clocks differ by design, checked below.
        const dataOf = async (db: Db) => canonRows(await records(db)).map((r) => [r.id, r.type, r.data]);
        expect(await dataOf(many)).toEqual(await dataOf(one));
        expect(a.value.map(canon)).toEqual(b.value.map(canon));
        for (const replaced of a.value) for (const v of Object.values(replaced)) expect(typeof v).not.toBe('function');
        // Only what this transaction queued: the records' first fields went at NOW.
        const queued = (rows: OutboxRow[]) => rows.filter((r) => parseClock(r.clock).wall > NOW);
        const manyOut = queued(await outbox(many));
        const oneOut = queued(await outbox(one));
        expect(manyOut.map((r) => [r.record_id, r.field])).toEqual(oneOut.map((r) => [r.record_id, r.field]));
        // setMany gives every field one clock; set ticks once per write that changes something.
        expect(new Set(manyOut.map((r) => r.clock)).size).toBeLessThanOrEqual(1);
        const lastWrite = new Map<string, number>();
        b.value.forEach((replaced, i) => {
          for (const field of Object.keys(replaced)) lastWrite.set(`${writes[i]!.id}\0${field}`, i);
        });
        const byWrite = oneOut.map((r) => ({ i: lastWrite.get(`${r.record_id}\0${r.field}`)!, clock: r.clock })).sort((x, y) => x.i - y.i);
        for (let k = 1; k < byWrite.length; k++) {
          const [prev, next] = [byWrite[k - 1]!, byWrite[k]!];
          if (next.i === prev.i) expect(next.clock).toBe(prev.clock);
          else expect(next.clock > prev.clock).toBe(true);
        }
      },
      { runs: fuzzRuns(40) },
    );
  });

  it('writing a value equal to what is stored queues nothing', async () => {
    await fuzzAsync(
      someFields(5),
      fc.infiniteStream(fc.boolean()),
      async (fields, pick) => {
        const db = await withRecords([fields]);
        const [row] = await records(db);
        const data = JSON.parse(row!.data) as Record<string, unknown>;
        const same = Object.fromEntries(Object.keys(data).filter(() => pick.next().value).map((f) => [f, JSON.parse(JSON.stringify(data[f]))]));
        const before = await dump(db);
        expect(await transact(db, fixedClock(NOW + 1000), (w) => w.set('task', 'r0', same as Fields<'task'>))).toEqual({});
        expect(await dump(db)).toEqual(before);
      },
      { runs: fuzzRuns(40) },
    );
  });

  it('create refuses exactly the ids outside ID_PATTERN', async () => {
    await fuzzAsync(
      fc.oneof(anyText(), printableId(200), printableId(210)),
      async (id) => {
        const db = await freshDb();
        const before = await dump(db);
        const made = await settle(transact(db, fixedClock(NOW), (w) => w.create('task', { title: 'x' }, id)));
        expect(made.ok).toBe(ID_PATTERN.test(id));
        if (!made.ok) expect(await dump(db)).toEqual(before);
      },
      { runs: fuzzRuns(40), examples: [['x'.repeat(200)], ['x'.repeat(201)], [''], ['a b']] },
    );
  });

  it('create keeps fields named like Object.prototype members', async () => {
    await fuzzAsync(
      fc.dictionary(fc.constantFrom(...PROTOTYPE_KEYS, 'title'), jsonValue, { minKeys: 1, maxKeys: 6 }),
      async (fields) => {
        const db = await withRecords([fields]);
        const [row] = await records(db);
        const data = JSON.parse(row!.data) as Record<string, unknown>;
        for (const key of Object.keys(fields)) {
          expect(Object.hasOwn(data, key)).toBe(true);
          expect(canon(data[key])).toBe(canon(fields[key]));
        }
        expect((await outbox(db)).map((r) => r.field).sort()).toEqual(Object.keys(fields).sort());
      },
      { runs: fuzzRuns(40) },
    );
  });

  it('set reports a field the record lacked as null, whatever its name', async () => {
    const db = await withRecords([{ title: 'A' }]);
    const replaced = await transact(db, fixedClock(NOW), (w) => w.set('task', 'r0', { constructor: 'x' } as Fields<'task'>));
    expect(replaced).toEqual({ constructor: null });
    const proto = await transact(db, fixedClock(NOW), (w) => w.set('task', 'r0', JSON.parse('{"__proto__":"x"}') as Fields<'task'>));
    expect(Object.hasOwn(proto, '__proto__')).toBe(true);
    expect((proto as Record<string, unknown>)['__proto__']).toBeNull();
    await transact(db, fixedClock(NOW), (w) => w.set('task', 'r0', proto));
    expect(Object.hasOwn(JSON.parse((await records(db))[0]!.data), '__proto__')).toBe(true);
    expect((JSON.parse((await records(db))[0]!.data) as Record<string, unknown>)['__proto__']).toBeNull();
  });

  it('sessionDay inverts practiceSessionId', () => {
    const practice = fc.oneof(
      printableId(40),
      fc.tuple(printableId(10), validDay).map(([p, d]) => `${p}:${d}`),
      fc.constantFrom(':', 'a:', ':2026-01-01'),
    );
    fuzz(practice, practice, validDay, (p, q, day) => {
      expect(sessionDay(practiceSessionId(p, day), p)).toBe(day);
      if (q !== p) expect(sessionDay(practiceSessionId(p, day), q)).toBeNull();
    });
  });
});

// --- rebaseClocks ---

const REBASE_IDS = ['a', 'b', 'c', 'd'];
const REBASE_FIELDS = ['title', 'notes', 'x-new'];
const rebaseOp = fc.oneof(
  // Confirmed by the server: up to 23 hours ahead, which it takes.
  fc.record({ kind: fc.constant('remote' as const), id: fc.constantFrom(...REBASE_IDS), fields: fc.subarray(REBASE_FIELDS, { minLength: 1 }), offset: fc.integer({ min: -3 * DAY, max: 23 * HOUR }) }),
  // Made while this device's time ran far ahead.
  fc.record({ kind: fc.constant('ahead' as const), id: fc.constantFrom(...REBASE_IDS), fields: fc.subarray(REBASE_FIELDS, { minLength: 1 }), offset: fc.integer({ min: 25 * HOUR, max: 3 * 365 * DAY }) }),
  fc.record({ kind: fc.constant('now' as const), id: fc.constantFrom(...REBASE_IDS), fields: fc.subarray(REBASE_FIELDS, { minLength: 1 }), offset: fc.constant(0) }),
);
type RebaseOp = typeof rebaseOp extends fc.Arbitrary<infer T> ? T : never;

async function rebaseFixture(ops: RebaseOp[]): Promise<Db> {
  const db = await freshDb();
  for (const [i, { kind, id, fields, offset }] of ops.entries()) {
    if (kind === 'remote') {
      const c = formatClock({ wall: NOW + offset, counter: i, device: 'dev-b' });
      await applyRemote(db, [{ id, type: 'task', fields: Object.fromEntries(fields.map((f) => [f, { v: `remote ${i}`, c }])) }]);
    } else {
      await transact(db, fixedClock(NOW + offset), (w) => w.create('task', Object.fromEntries(fields.map((f) => [f, `${kind} ${i}`])) as Fields<'task'>, id));
    }
  }
  return db;
}

const wallOf = (clock: string) => parseClock(clock).wall;

/** The rows rebaseClocks rewrites, worked out as it states it: outbox clocks at or past the limit, when META.clock is too. */
function rewrittenSet(rows: Row[], out: OutboxRow[], last: string | null) {
  const queued = new Set(out.map((r) => `${r.record_id}\0${r.field}`));
  const confirmed = rows
    .flatMap((r) => Object.entries(JSON.parse(r.clocks) as Record<string, string>).filter(([f]) => !queued.has(`${r.id}\0${f}`)).map(([, c]) => c))
    .reduce<string | null>((max, c) => (max === null || c > max ? c : max), null);
  const floor = Math.max(NOW, confirmed ? wallOf(confirmed) : 0);
  const limit = String(floor + DAY + 1).padStart(13, '0');
  const ahead = !!last && wallOf(last) > NOW + DAY && last >= limit;
  return { floor, limit, rewritten: ahead ? out.filter((r) => r.clock >= limit) : [] };
}

describe('rebaseClocks properties', () => {
  it('rewrites exactly the clocks past the limit, after every clock below it, and only once', async () => {
    const examples: [RebaseOp[]][] = [
      // Confirmed 23 hours ahead moves the limit to 47 hours: an edit 30 hours ahead stays as it is.
      [[{ kind: 'remote', id: 'a', fields: ['title'], offset: 23 * HOUR }, { kind: 'ahead', id: 'b', fields: ['title'], offset: 30 * HOUR }]],
      [[{ kind: 'now', id: 'a', fields: ['title'], offset: 0 }, { kind: 'remote', id: 'b', fields: ['title'], offset: 23 * HOUR }, { kind: 'ahead', id: 'c', fields: ['title'], offset: 2 * 365 * DAY }]],
      // Three fields with one clock come back as three increasing clocks.
      [[{ kind: 'ahead', id: 'a', fields: ['title', 'notes', 'x-new'], offset: 30 * DAY }]],
    ];
    await fuzzAsync(
      fc.array(rebaseOp, { maxLength: 10 }),
      async (ops) => {
        const db = await rebaseFixture(ops);
        const rowsBefore = await records(db);
        const outBefore = await outbox(db);
        const before = await dump(db);
        const last = await getMeta(db, META.clock);
        const { floor, limit, rewritten } = rewrittenSet(rowsBefore, outBefore, last);
        await rebaseClocks(db, fixedClock(NOW));
        const after = await dump(db);
        if (rewritten.length === 0 && !(last && wallOf(last) > NOW + DAY && last >= limit)) expect(after).toEqual(before);

        const clock = await getMeta(db, META.clock);
        if (clock !== null) {
          expect(isClock(clock)).toBe(true);
          expect(wallOf(clock)).toBeLessThanOrEqual(floor + DAY);
        }
        const rowsAfter = await records(db);
        const outAfter = await outbox(db);
        expect(outAfter.map((r) => [r.record_id, r.field])).toEqual(outBefore.map((r) => [r.record_id, r.field]));
        expect(rowsAfter.map((r) => [r.id, r.type, r.data])).toEqual(rowsBefore.map((r) => [r.id, r.type, r.data]));
        const clocksOf = new Map(rowsAfter.map((r) => [r.id, JSON.parse(r.clocks) as Record<string, string>]));
        const isRewritten = new Set(rewritten.map((r) => `${r.record_id}\0${r.field}`));
        const below = [...outBefore.map((r) => r.clock), ...rowsBefore.flatMap((r) => Object.values(JSON.parse(r.clocks) as Record<string, string>))].filter((c) => c < limit);
        const highestBelow = below.reduce((max, c) => (c > max ? c : max), '');
        for (const [i, row] of outAfter.entries()) {
          expect(isClock(row.clock)).toBe(true);
          expect(clocksOf.get(row.record_id)![row.field]).toBe(row.clock);
          if (isRewritten.has(`${row.record_id}\0${row.field}`)) expect(row.clock > highestBelow).toBe(true);
          else expect(row.clock).toBe(outBefore[i]!.clock);
        }

        await rebaseClocks(db, fixedClock(NOW));
        expect(await dump(db)).toEqual(after);
      },
      { runs: fuzzRuns(30), examples },
    );
  });
});
