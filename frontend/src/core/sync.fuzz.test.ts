// Properties of the sync loop (sync.ts): replicas converge under any order of edits, syncs and lost responses; runSync
// survives a server that answers badly; and createHttpSend turns any answer into a response or a SyncError. Every
// database gets a fixed device id and every record an explicit id, so one seed always gives one run.

import { describe, expect, it, vi } from 'vitest';
import { fixedClock } from './clock';
import { getMeta, META, setMeta } from './db';
import type { Db } from './db';
import { parse, transact } from './records';
import { createHttpSend, runSync, SyncError } from './sync';
import type { SyncRequest, SyncResponse, SyncSend } from './sync';
import { fakeSyncServer } from './sync-testing';
import type { Fields, RecordChange, RecordType } from './types';
import { openTestDb } from '../platform/node-sqlite';
import { anyText, fc, fuzzAsync, jsonValue } from '../test/fuzz';

const NOW = Date.parse('2026-11-02T15:00:00Z');
const MINUTE = 60_000;

async function replica(device: string): Promise<Db> {
  const db = await openTestDb();
  await setMeta(db, META.deviceId, device);
  return db;
}

interface Row {
  id: string;
  type: string;
  data: string;
  clocks: string;
}
const records = (db: Db) => db.all<Row>('SELECT id, type, data, clocks FROM records ORDER BY id');
const outbox = (db: Db) => db.all<{ record_id: string; field: string; clock: string }>('SELECT record_id, field, clock FROM outbox ORDER BY record_id, field');
const dump = async (db: Db) => ({ records: await records(db), outbox: await outbox(db), meta: await db.all('SELECT key, value FROM meta ORDER BY key') });

/** JSON with keys sorted at every level: field order follows arrival order, which a merge doesn't promise. */
const sortKeys = (value: unknown): unknown =>
  Array.isArray(value)
    ? value.map(sortKeys)
    : value !== null && typeof value === 'object'
      ? Object.fromEntries(Object.keys(value).sort().map((k) => [k, sortKeys((value as Record<string, unknown>)[k])]))
      : value;
const canon = (value: unknown) => JSON.stringify(sortKeys(value));

const settle = <T>(p: Promise<T>) => p.then((value) => ({ ok: true as const, value }), (error: unknown) => ({ ok: false as const, error }));

type Server = ReturnType<typeof fakeSyncServer>;

/** A record the server holds as deleted: a first sync after its snapshot leaves it out, so a replica may lack it. */
const deletedOn = (server: Server, id: string) => {
  const entry = server.record(id)?.deleted_at;
  return !!entry && entry.v !== null && entry.v !== undefined;
};

/** Every live record the server holds is on the replica, and every record the replica holds matches the server. */
async function expectConverged(db: Db, server: Server) {
  const held = await records(db);
  const ids = new Set(held.map((r) => r.id));
  for (const id of Object.keys(server.values())) if (!ids.has(id)) expect(deletedOn(server, id), `missing ${id}`).toBe(true);
  for (const row of held) {
    const fields = server.record(row.id);
    expect(fields, `server lacks ${row.id}`).toBeDefined();
    expect(canon(JSON.parse(row.data))).toBe(canon(Object.fromEntries(Object.entries(fields!).map(([f, e]) => [f, e.v ?? null]))));
    expect(canon(JSON.parse(row.clocks))).toBe(canon(Object.fromEntries(Object.entries(fields!).map(([f, e]) => [f, e.c]))));
  }
  expect(await outbox(db)).toEqual([]);
}

// --- replicas converge ---

const TYPE_OF: Record<string, RecordType> = { x1: 'task', x2: 'project', x3: 'memo' };
// Two names an object inherits, which a merge once dropped.
const EDIT_FIELDS = ['title', 'notes', 'estimate_min', 'deleted_at', 'x-new', 'constructor', '__proto__'];

const command = (replicas: number) => {
  const r = fc.nat({ max: replicas - 1 });
  return fc.oneof(
    { weight: 4, arbitrary: fc.record({ kind: fc.constant('edit' as const), r, id: fc.constantFrom('x1', 'x2', 'x3'), field: fc.constantFrom(...EDIT_FIELDS), value: jsonValue }) },
    { weight: 1, arbitrary: fc.record({ kind: fc.constant('tick' as const), r, ms: fc.integer({ min: -10 * MINUTE, max: 10 * MINUTE }) }) },
    { weight: 2, arbitrary: fc.record({ kind: fc.constant('sync' as const), r }) },
    { weight: 1, arbitrary: fc.record({ kind: fc.constant('lost' as const), r }) },
  );
};
const scenario = fc.integer({ min: 2, max: 3 }).chain((n) =>
  fc.record({
    skews: fc.array(fc.integer({ min: -60 * MINUTE, max: 60 * MINUTE }), { minLength: n, maxLength: n }),
    pageSize: fc.integer({ min: 1, max: 3 }),
    commands: fc.array(command(n), { maxLength: 15 }),
    replay: fc.nat(),
  }),
);

describe('replica convergence', () => {
  it('any order of edits, syncs and lost responses converges, to the latest edit of each field', async () => {
    await fuzzAsync(
      scenario,
      async ({ skews, pageSize, commands, replay }) => {
        const server = fakeSyncServer({ pageSize, now: () => NOW });
        const dbs = await Promise.all(skews.map((_, i) => replica(`dev-${'abc'[i]}`)));
        const clocks = skews.map((skew) => fixedClock(NOW + skew));
        // Per record and field, the edit with the highest clock any replica made.
        const latest = new Map<string, { clock: string; value: unknown }>();
        for (const c of commands) {
          const db = dbs[c.r]!;
          if (c.kind === 'edit') {
            await transact(db, clocks[c.r]!, (w) => w.create(TYPE_OF[c.id]!, Object.fromEntries([[c.field, c.value]]) as Fields<RecordType>, c.id));
            const row = (await records(db)).find((r) => r.id === c.id)!;
            const clock = parse(row.clocks)[c.field] as string;
            const key = `${c.id}\0${c.field}`;
            if (!latest.has(key) || clock > latest.get(key)!.clock) latest.set(key, { clock, value: parse(row.data)[c.field] });
          } else if (c.kind === 'tick') {
            clocks[c.r]!.set(clocks[c.r]!.now() + c.ms);
          } else if (c.kind === 'sync') {
            await runSync(db, server.send);
          } else {
            const lost: SyncSend = async (request) => {
              await server.send(request);
              throw new SyncError('offline');
            };
            await expect(runSync(db, lost)).rejects.toThrow('offline');
          }
        }
        // Two quiet syncs each: the first round can bring down what a later replica sent.
        for (let round = 0; round < 2; round++) for (const db of dbs) await runSync(db, server.send);

        const heldBy = await Promise.all(dbs.map(records));
        for (const [i, db] of dbs.entries()) {
          await expectConverged(db, server);
          for (const row of heldBy[i]!) {
            const data = parse(row.data);
            const rowClocks = parse(row.clocks);
            for (const field of Object.keys(rowClocks)) {
              const edit = latest.get(`${row.id}\0${field}`)!;
              expect(rowClocks[field]).toBe(edit.clock);
              expect(canon(data[field] ?? null)).toBe(canon(edit.value ?? null));
            }
          }
        }
        for (const row of heldBy.flat()) {
          for (const other of heldBy) {
            const same = other.find((r) => r.id === row.id);
            if (same) expect(canon(JSON.parse(same.data))).toBe(canon(JSON.parse(row.data)));
          }
        }
        // A request sent again changes nothing on the server.
        const values = canon(server.values());
        const counter = server.counter;
        await server.send(server.requests[replay % server.requests.length]!);
        expect(canon(server.values())).toBe(values);
        expect(server.counter).toBe(counter);
      },
      { runs: 20 },
    );
  });
});

// --- runSync against an adversarial server ---

const JUNK: unknown[] = [
  { cursor: -1, more: false, changes: [] },
  { cursor: 1, more: 'yes', changes: [] },
  { cursor: 1, more: false, changes: [null] },
  { cursor: 1, more: false, changes: [], reset: 'x' },
  { cursor: 1, more: false, changes: [], snapshot: 0 },
  'a string',
];
const JUNK_CHANGES = [
  { id: '', type: 'task', fields: { title: { v: 'junk', c: '1700000000000-000000-dev-z' } } },
  { id: 'a b', type: 'task', fields: { title: { v: 'junk', c: '1700000000000-000000-dev-z' } } },
  { id: 'jk1', type: 'task', fields: { title: { v: 'junk', c: 'not a clock' } } },
  { id: 'jk2', type: 'task', fields: null },
];

type Mutation =
  | { kind: 'honest' | 'offline' | 'lost' | 'generation' | 'reset' | 'stuck' | 'junkChanges' | 'tooLarge' }
  | { kind: 'dup'; k: number }
  | { kind: 'junk'; which: number };
const mutation: fc.Arbitrary<Mutation> = fc.oneof(
  { weight: 3, arbitrary: fc.constantFrom('honest', 'offline', 'lost', 'generation', 'reset', 'stuck', 'junkChanges', 'tooLarge').map((kind) => ({ kind }) as Mutation) },
  { weight: 1, arbitrary: fc.nat().map((k) => ({ kind: 'dup' as const, k })) },
  { weight: 1, arbitrary: fc.nat({ max: JUNK.length - 1 }).map((which) => ({ kind: 'junk' as const, which })) },
);

/** A change other than a lone delete, which the real server always has room for. */
const carriesMore = (change: RecordChange) => Object.keys(change.fields).some((f) => f !== 'deleted_at');
const copy = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
const REQUEST_BOUND = 60;

/**
 * The server, answering each request as the plan says, then honestly. Records in `refuse` are refused as too large on
 * every request, as a persistent size limit. A counted bound, not a timer, catches a loop.
 */
function adversary(db: Db, server: Server, plan: readonly Mutation[], refuse: ReadonlySet<string>) {
  const answered: SyncResponse[] = [];
  const cursors: { stored: number; counter: number }[] = [];
  // The (record, field, clock) of every change in a request the server handled and runSync could accept.
  const delivered = new Set<string>();
  let requests = 0;
  let generations = 0;
  const handled = async (request: SyncRequest) => {
    const res = copy(await server.send(request));
    for (const change of request.changes) for (const [field, { c }] of Object.entries(change.fields)) delivered.add(`${change.id}\0${field}\0${c}`);
    return res;
  };
  const send: SyncSend = async (request) => {
    if (++requests > REQUEST_BOUND) throw new Error('request bound');
    cursors.push({ stored: Number((await getMeta(db, META.cursor)) ?? 0), counter: server.counter });
    if (request.changes.some((c) => refuse.has(c.id) && carriesMore(c))) throw new SyncError('too_large');
    const step = plan[requests - 1] ?? { kind: 'honest' };
    const honest = async () => {
      const res = await handled(request);
      answered.push(res);
      return res;
    };
    switch (step.kind) {
      case 'honest':
        return honest();
      case 'offline':
        throw new SyncError('offline');
      case 'lost':
        await server.send(request);
        throw new SyncError('offline');
      case 'dup': {
        // An older page, only when its cursor is behind the request's: a real server never sends a stale page at or
        // past the cursor asked for, and the client couldn't tell one.
        const earlier = answered.length > 0 ? answered[step.k % answered.length]! : null;
        const res = await honest();
        return earlier && earlier.cursor < request.cursor ? copy(earlier) : res;
      }
      case 'generation':
        return { ...(await honest()), generation: `g${++generations}` };
      case 'reset':
        return { cursor: 0, more: false, changes: [], reset: 'expired' };
      case 'stuck':
        return { ...(await honest()), more: true, cursor: request.cursor };
      case 'junk':
        await server.send(request);
        return copy(JUNK[step.which]) as SyncResponse;
      case 'junkChanges': {
        const res = await honest();
        return { ...res, changes: [...res.changes, ...(copy(JUNK_CHANGES) as RecordChange[])] };
      }
      case 'tooLarge':
        if (request.changes.some(carriesMore)) throw new SyncError('too_large');
        return honest();
    }
  };
  return { send, cursors, delivered, requests: () => requests };
}

const IDS = ['r0', 'r1', 'r2', 'r3', 'r4', 'r5', 'r6', 'r7', 'r8', 'r9'];
const localEdit = fc.record({
  id: fc.constantFrom(...IDS),
  title: anyText({ maxLength: 12 }),
  notes: fc.option(fc.string({ maxLength: 12 }), { nil: undefined }),
  deleted: fc.boolean(),
});
type LocalEdit = typeof localEdit extends fc.Arbitrary<infer T> ? T : never;

async function edit(db: Db, at: number, edits: readonly LocalEdit[]) {
  for (const { id, title, notes, deleted } of edits) {
    await transact(db, fixedClock(at), async (w) => {
      await w.create('task', { title, ...(notes === undefined ? {} : { notes }) } as Fields<'task'>, id);
      if (deleted) await w.delete('task', id);
    });
  }
}

/** A replica with its own edits, and a server already holding a second replica's. */
async function adversarySetup(mine: readonly LocalEdit[], theirs: readonly LocalEdit[], pageSize: number) {
  const server = fakeSyncServer({ pageSize, now: () => NOW });
  const other = await replica('dev-b');
  await edit(other, NOW - MINUTE, theirs);
  await runSync(other, server.send);
  const db = await replica('dev-a');
  await edit(db, NOW, mine);
  return { db, server };
}

const adversarial = fc.record({
  mine: fc.array(localEdit, { maxLength: 8 }),
  theirs: fc.array(localEdit, { maxLength: 8 }),
  pageSize: fc.integer({ min: 1, max: 4 }),
  plan: fc.array(mutation, { maxLength: 12 }),
  refuse: fc.uniqueArray(fc.constantFrom(...IDS), { maxLength: 2 }),
});
type Adversarial = typeof adversarial extends fc.Arbitrary<infer T> ? T : never;
const honestPlan = (kinds: Mutation['kind'][], k = 0): Mutation[] =>
  kinds.map((kind) => (kind === 'dup' ? { kind, k } : kind === 'junk' ? { kind, which: 0 } : { kind }) as Mutation);
const some = (n: number): LocalEdit[] => IDS.slice(0, n).map((id) => ({ id, title: `t ${id}`, notes: undefined, deleted: false }));

describe('runSync against an adversarial server', () => {
  it('terminates, keeps the outbox and cursor sound, and converges once the server is honest', async () => {
    const examples: [Adversarial][] = [
      [{ mine: some(1), theirs: [], pageSize: 1, plan: honestPlan(['generation', 'generation', 'generation']), refuse: [] }],
      [{ mine: [], theirs: some(3), pageSize: 1, plan: [...honestPlan(['honest', 'honest', 'honest']), { kind: 'dup', k: 0 }, { kind: 'honest' }, { kind: 'dup', k: 0 }], refuse: [] }],
      [{ mine: [], theirs: some(5), pageSize: 3, plan: [...honestPlan(['honest', 'honest']), { kind: 'dup', k: 0 }, { kind: 'honest' }, { kind: 'reset' }, { kind: 'dup', k: 1 }], refuse: [] }],
      [{ mine: some(2), theirs: some(2), pageSize: 2, plan: honestPlan(['junk']), refuse: [] }],
      [{ mine: [{ id: 'r0', title: 'x'.repeat(50), notes: 'big', deleted: true }], theirs: [], pageSize: 2, plan: [], refuse: ['r0'] }],
    ];
    await fuzzAsync(
      adversarial,
      async ({ mine, theirs, pageSize, plan, refuse }) => {
        const { db, server } = await adversarySetup(mine, theirs, pageSize);
        const before = await dump(db);
        const adv = adversary(db, server, plan, new Set(refuse));
        const result = await settle(runSync(db, adv.send));
        if (!result.ok) expect(result.error).toBeInstanceOf(SyncError);

        if (plan[0]?.kind === 'junk' && refuse.length === 0) {
          expect(result.ok).toBe(false);
          expect((result as { error: SyncError }).error.code).toBe('error');
          expect(await dump(db)).toEqual(before);
        }
        if (!result.ok && adv.requests() === 1) expect(await outbox(db)).toEqual(before.outbox);

        // An outbox row leaves only once sent and accepted, with its record, or when a newer clock replaced it.
        const after = await outbox(db);
        const rows = new Map((await records(db)).map((r) => [r.id, parse(r.clocks)]));
        for (const row of before.outbox) {
          if (after.some((a) => a.record_id === row.record_id && a.field === row.field && a.clock === row.clock)) continue;
          const clocks = rows.get(row.record_id);
          const ok = adv.delivered.has(`${row.record_id}\0${row.field}\0${row.clock}`) || !clocks || clocks[row.field] !== row.clock;
          expect(ok, `${row.record_id}.${row.field} left the outbox unsent`).toBe(true);
        }

        // The stored cursor only goes back to 0, and never past the server's counter.
        const stored = [...adv.cursors, { stored: Number((await getMeta(db, META.cursor)) ?? 0), counter: server.counter }];
        for (const [i, { stored: cursor, counter }] of stored.entries()) {
          expect(cursor).toBeLessThanOrEqual(counter);
          if (i > 0 && cursor < stored[i - 1]!.stored) expect(cursor).toBe(0);
        }

        // Honest from here: two syncs bring the replica and the server together.
        await runSync(db, server.send);
        await runSync(db, server.send);
        await expectConverged(db, server);
        for (const junk of ['jk1', 'jk2']) expect(server.record(junk) ?? (await records(db)).find((r) => r.id === junk)).toBeUndefined();
      },
      { runs: 30, examples },
    );
  });

  it('holds back only the records the server refuses, and sends the rest', async () => {
    // Another device's delete of a record held here comes down in the pull, and then it is no longer held.
    const deletedThere = some(3).map((e) => ({ ...e, deleted: e.id === 'r0' }));
    await fuzzAsync(
      adversarial.filter((a) => a.refuse.length > 0),
      async ({ mine, theirs, pageSize, refuse }) => {
        const { db, server } = await adversarySetup(mine, theirs, pageSize);
        const R = new Set(refuse);
        const queued = await outbox(db);
        const deletedBefore = new Set((await records(db)).filter((r) => parse(r.data).deleted_at).map((r) => r.id));
        const result = await settle(runSync(db, adversary(db, server, [], R).send));
        // A record is held while it is live with more than its delete to send. The pull can bring down another device's
        // delete of one: held when its batch was read, it still counts in this sync's error, and no longer in the next.
        const dataOf = new Map((await records(db)).map((r) => [r.id, parse(r.data)]));
        const queuedMore = (id: string) => queued.some((r) => r.record_id === id && r.field !== 'deleted_at');
        const tooLarge = !result.ok && (result.error as SyncError).code === 'too_large';
        if (refuse.some((id) => !dataOf.get(id)?.deleted_at && queuedMore(id))) expect(tooLarge).toBe(true);
        if (tooLarge) expect(refuse.some((id) => !deletedBefore.has(id) && queuedMore(id))).toBe(true);
        if (!result.ok) expect(tooLarge).toBe(true);

        const left = await outbox(db);
        for (const row of left) {
          expect(R.has(row.record_id)).toBe(true);
          if (dataOf.get(row.record_id)?.deleted_at) expect(row.field).not.toBe('deleted_at');
        }
        for (const [id, data] of dataOf) {
          if (R.has(id)) {
            if (data.deleted_at && queued.some((r) => r.record_id === id && r.field === 'deleted_at')) expect(server.record(id)?.deleted_at?.v).toBe(data.deleted_at);
            continue;
          }
          const fields = server.record(id)!;
          const local = parse((await records(db)).find((r) => r.id === id)!.data);
          expect(canon(Object.fromEntries(Object.entries(fields).map(([f, e]) => [f, e.v])))).toBe(canon(local));
        }
      },
      { runs: 30, examples: [
          [{ mine: some(1), theirs: deletedThere, pageSize: 2, plan: [], refuse: ['r0'] }],
          // Held when its batch was read, then deleted by the next page.
          [{ mine: some(2), theirs: [...some(4).slice(2), { ...some(1)[0]!, id: 'r1', deleted: true }], pageSize: 2, plan: [], refuse: ['r1'] }],
        ] as [Adversarial][],
      },
    );
  });

  // A server answering a new generation every time once made runSync restore and start over without end.
  it('stops on a server that keeps answering a new generation', async () => {
    const { db, server } = await adversarySetup(some(1), [], 2);
    const adv = adversary(db, server, honestPlan(['generation', 'generation', 'generation', 'generation', 'generation']), new Set());
    await expect(runSync(db, adv.send)).rejects.toThrow(new SyncError('error'));
    expect(adv.requests()).toBeLessThanOrEqual(4);
  });

  it('finishes one real restore, seen first as a cursor going back and then as a new generation', async () => {
    const server = fakeSyncServer({ now: () => NOW });
    const db = await replica('dev-a');
    await edit(db, NOW, some(3));
    await runSync(db, server.send);
    server.restoreTo(1);
    const other = await replica('dev-b');
    await edit(other, NOW, [{ id: 'z', title: 'z', notes: undefined, deleted: false }]);
    await runSync(other, server.send);
    // The restore's last step, writing its generation, lands after the first request.
    let n = 0;
    const send: SyncSend = async (request) => {
      if (++n === 2) server.restoreTo(server.counter, 'restored');
      return server.send(request);
    };
    await edit(db, NOW, [{ id: 'r0', title: 'again', notes: undefined, deleted: false }]);
    await runSync(db, send);
    await runSync(db, server.send);
    await expectConverged(db, server);
  });
});

// --- createHttpSend ---

type Answer = { kind: 'throw'; error: unknown } | { kind: 'response'; status: number; body: string | null };
const ERRORS = [
  'clock_ahead',
  'app_update_required',
  'account_deleted',
  'notes_too_long',
  'memo_too_long',
  'record_too_large',
  'request_too_large',
  'invalid_tags',
  'invalid_tag_colours',
  'invalid_link_offers',
  'invalid_deadline',
  'invalid_between',
  'invalid_planned_for',
  'invalid_later',
  'invalid_kept_free_days',
];
const TOO_LONG = ERRORS.slice(3);
const NO_BODY = new Set([204, 205, 304]);
const answer: fc.Arbitrary<Answer> = fc.oneof(
  {
    weight: 9,
    arbitrary: fc
      .tuple(
        fc.oneof(fc.constantFrom(200, 204, 205, 304, 400, 401, 401, 413, 426, 500, 502), fc.integer({ min: 200, max: 599 })),
        fc.oneof(
          anyText(),
          fc.oneof(fc.constantFrom(...ERRORS), anyText()).map((error) => JSON.stringify({ error })),
          fc.constant(JSON.stringify({ cursor: 3, more: false, changes: [] })),
        ),
      )
      .map(([status, body]) => ({ kind: 'response' as const, status, body: NO_BODY.has(status) ? null : body })),
  },
  { weight: 1, arbitrary: fc.anything().map((error) => ({ kind: 'throw' as const, error })) },
);

/** The text a Response gives back for a body, read from one, as runtimes differ in the byte order marks they take off. */
const asText = (body: string | null) => new Response(body).text();
const jsonOf = (text: string): { ok: boolean; value?: unknown } => {
  try {
    return { ok: true, value: JSON.parse(text) };
  } catch {
    return { ok: false };
  }
};
const errorOf = async (a: Answer) => (a.kind === 'response' ? (jsonOf(await asText(a.body)).value as { error?: unknown } | null | undefined)?.error : undefined);
const is401 = (a: Answer) => a.kind === 'response' && a.status === 401;

/** What createHttpSend should do with these answers, as its documentation states it. */
async function expected(first: Answer, retry: Answer): Promise<{ code: string } | { value: unknown }> {
  if (first.kind === 'throw') return { code: 'offline' };
  let final = first;
  if (is401(first)) {
    if ((await errorOf(first)) === 'account_deleted') return { code: 'account_deleted' };
    if (retry.kind === 'throw') return { code: 'offline' };
    if (is401(retry)) return { code: (await errorOf(retry)) === 'account_deleted' ? 'account_deleted' : 'sign_in_expired' };
    final = retry;
  }
  const { status, body } = final as Extract<Answer, { kind: 'response' }>;
  const json = jsonOf(await asText(body));
  if (status >= 200 && status < 300 && json.ok) return { value: json.value };
  if (status === 429) return { code: 'error' };
  const error = await errorOf(final);
  return { code: error === 'clock_ahead' ? 'clock_ahead' : error === 'app_update_required' ? 'update_required' : TOO_LONG.includes(error as string) ? 'too_large' : 'error' };
}

function exchange(first: Answer, retry: Answer) {
  const answers = [first, retry];
  const auth = { accessToken: vi.fn(async (options?: { refresh?: boolean }) => (options?.refresh ? 'token-2' : 'token-1')), expire: vi.fn(async () => undefined) };
  const fetch = vi.fn(async () => {
    const a = answers.shift()!;
    if (a.kind === 'throw') throw a.error;
    return new Response(a.body, { status: a.status });
  });
  const counted = vi.fn();
  const request: SyncRequest = { cursor: 3, changes: [] };
  return { auth, fetch, counted, request, result: settle(createHttpSend({ apiUrl: 'https://api.example.test', auth, fetch }, counted)(request)) };
}

describe('createHttpSend', () => {
  it('resolves the parsed body or throws a SyncError with the documented code', async () => {
    await fuzzAsync(answer, answer, async (first, retry) => {
      const { result } = exchange(first, retry);
      const got = await result;
      const want = await expected(first, retry);
      if ('value' in want) {
        expect(got.ok).toBe(true);
        expect((got as { value: unknown }).value).toEqual(want.value);
      } else {
        expect(got.ok).toBe(false);
        const error = (got as { error: unknown }).error;
        expect(error).toBeInstanceOf(SyncError);
        expect((error as SyncError).code).toBe(want.code);
      }
      // A 429 is the rate limit's, whatever its body says.
    }, { examples: [
      [{ kind: 'response', status: 429, body: '{"error":"clock_ahead"}' }, { kind: 'response', status: 200, body: '{}' }],
      [{ kind: 'response', status: 401, body: '{}' }, { kind: 'response', status: 429, body: '{"error":"clock_ahead"}' }],
    ] as [Answer, Answer][] });
  });

  it('refreshes once on a 401, signs out only after two, and counts each answered request once', async () => {
    await fuzzAsync(answer, answer, async (first, retry) => {
      const { auth, fetch, counted, request, result } = exchange(first, retry);
      const got = await result;
      const retried = is401(first) && (await errorOf(first)) !== 'account_deleted';
      expect(fetch).toHaveBeenCalledTimes(retried ? 2 : 1);
      expect(auth.accessToken.mock.calls.filter(([o]) => o?.refresh)).toHaveLength(retried ? 1 : 0);
      const signedOut = retried && is401(retry) && (await errorOf(retry)) !== 'account_deleted';
      expect(auth.expire).toHaveBeenCalledTimes(signedOut ? 1 : 0);
      if (signedOut) expect((got as { error: SyncError }).error.code).toBe('sign_in_expired');
      const final = retried ? retry : first;
      const answeredRequest = final.kind === 'response' && !is401(final);
      expect(counted).toHaveBeenCalledTimes(answeredRequest ? 1 : 0);
      if (answeredRequest) expect(counted).toHaveBeenCalledWith(JSON.stringify(request).length + (await asText(final.body)).length);
      // Two byte order marks: Node's Response takes both off, a TextDecoder only the first.
    }, { examples: [[{ kind: 'response', status: 200, body: '\uFEFF\uFEFF' }, { kind: 'response', status: 200, body: '{}' }]] as [Answer, Answer][] });
  });

  // A captive portal's page, or an empty answer, once escaped as a SyntaxError rather than a SyncError.
  it('turns a success that is not JSON into a SyncError', async () => {
    for (const [status, body] of [
      [200, '<html>'],
      [200, ''],
      [204, null],
    ] as const) {
      const got = await exchange({ kind: 'response', status, body }, { kind: 'throw', error: new Error('unused') }).result;
      expect((got as { error: unknown }).error).toEqual(new SyncError('error'));
    }
  });

  it('a 401 then a retry that cannot reach the server is offline', async () => {
    const got = await exchange({ kind: 'response', status: 401, body: '{}' }, { kind: 'throw', error: new TypeError('fetch failed') }).result;
    expect((got as { error: SyncError }).error.code).toBe('offline');
  });
});
