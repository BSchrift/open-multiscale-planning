import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { fixedClock, formatClock } from './clock';
import type { Clock } from './clock';
import { DAY_MS } from './dates';
import { createDb, getMeta, META, openDb, setMeta } from './db';
import type { Db, DbChange } from './db';
import { sweepOrphans } from './attachments';
import { keepAsIs } from './kept';
import { applyPlanChange } from './plan';
import { applyRemote, getRecord, transact } from './records';
import { withWas } from './slots';
import { apiRequest, createHttpSend, createRateLimit, retryAt, runSync, SyncError, syncStatus } from './sync';
import { fakeSyncServer } from './sync-testing';
import type { FieldChange, Fields, RecordChange } from './types';
import { nodeSqliteDriver, openTestDb } from '../platform/node-sqlite';

const NOW = Date.parse('2026-11-02T15:00:00Z');
const clock = fixedClock(NOW);

const outbox = (db: Db) => db.all<{ record_id: string; field: string; clock: string }>('SELECT record_id, field, clock FROM outbox ORDER BY record_id, field');
const cursorOf = (db: Db) => getMeta(db, META.cursor);
const server = (options: { pageSize?: number } = {}) => fakeSyncServer({ now: () => clock.now(), ...options });

describe('runSync pushing', () => {
  it('sends each changed field with its value and clock, then clears the outbox and stores the cursor', async () => {
    const db = await openTestDb();
    const s = server();
    const id = await transact(db, clock, (w) => w.create('task', { kind: 'inbox', title: 'Write the report' }));
    const [row] = await outbox(db);

    await runSync(db, s.send);

    expect(s.requests).toHaveLength(1);
    expect(s.requests[0]).toEqual({
      cursor: 0,
      changes: [{ type: 'task', id, fields: { kind: { v: 'inbox', c: row!.clock }, title: { v: 'Write the report', c: row!.clock } } }],
      expiry_reset: true,
    });
    expect(await outbox(db)).toEqual([]);
    expect(await cursorOf(db)).toBe('1');
  });

  it('sends only the latest value of a field edited twice', async () => {
    const db = await openTestDb();
    const s = server();
    const id = await transact(db, clock, (w) => w.create('task', { kind: 'inbox', title: 'First' }));
    await transact(db, clock, (w) => w.set('task', id, { title: 'Second' }));

    await runSync(db, s.send);

    expect(s.requests).toHaveLength(1);
    expect(s.requests[0]!.changes[0]!.fields.title!.v).toBe('Second');
  });

  it('sends a field set to null as null', async () => {
    const db = await openTestDb();
    const s = server();
    const id = await transact(db, clock, (w) => w.create('task', { kind: 'one_off', title: 'Paint the fence', done_at: '2026-11-01T00:00:00Z' }));
    await runSync(db, s.send);
    await transact(db, clock, (w) => w.set('task', id, { done_at: null }));
    await runSync(db, s.send);
    expect(s.requests[1]!.changes[0]!.fields).toEqual({ done_at: { v: null, c: expect.any(String) } });
  });

  it('keeps an outbox row edited during the sync, because its clock no longer matches', async () => {
    const db = await openTestDb();
    const s = server();
    const id = await transact(db, clock, (w) => w.create('task', { kind: 'inbox', title: 'Before' }));
    s.beforeHandle = async () => {
      s.beforeHandle = undefined;
      await transact(db, clock, (w) => w.set('task', id, { title: 'During' }));
    };

    await runSync(db, s.send);

    expect((await outbox(db)).map((r) => r.field)).toEqual(['title']);
    expect((await getRecord(db, 'task', id))!.title).toBe('During');
    expect(s.record(id)!.title!.v).toBe('Before');

    await runSync(db, s.send);
    expect(await outbox(db)).toEqual([]);
    expect(s.record(id)!.title!.v).toBe('During');
  });

  // On the web the database is in a worker, and every statement waits its turn behind every screen's reads, so a delete
  // for each field sent kept a change made just after a push from showing for seconds (e2e/stack/history-journey.spec.ts).
  it('clears what a push sent in one statement, however many fields it carried', async () => {
    const inner = nodeSqliteDriver();
    await openDb(inner);
    const deletes: string[] = [];
    const db = createDb({
      ...inner,
      run: async (sql, values) => {
        if (sql.startsWith('DELETE FROM outbox')) deletes.push(sql);
        await inner.run(sql, values);
      },
    });
    const s = server();
    await transact(db, clock, async (w) => {
      for (let i = 0; i < 20; i++) await w.create('task', { kind: 'inbox', title: `Task ${i}`, order: i });
    });

    await runSync(db, s.send);

    expect(await outbox(db)).toEqual([]);
    expect(deletes).toHaveLength(1);
  });

  it('sends up to 99 records per request, however many fields they have', async () => {
    const db = await openTestDb();
    const s = server();
    await transact(db, clock, async (w) => {
      for (let i = 0; i < 250; i++) await w.create('task', { kind: 'inbox', title: `Task ${i}`, order: i });
    });

    await runSync(db, s.send);

    expect(s.requests.map((r) => r.changes.length)).toEqual([99, 99, 52]);
    expect(await outbox(db)).toEqual([]);
    expect(Object.keys(s.values())).toHaveLength(250);
    // Each request carries what the one before it returned.
    expect(s.requests.map((r) => r.cursor)).toEqual([0, 99, 198]);
  });

  it('stops after an exact multiple of 99 with one empty request at most', async () => {
    const db = await openTestDb();
    const s = server();
    await transact(db, clock, async (w) => {
      for (let i = 0; i < 99; i++) await w.create('task', { kind: 'inbox', title: `Task ${i}` });
    });
    await runSync(db, s.send);
    expect(s.requests.map((r) => r.changes.length)).toEqual([99, 0]);
  });

  it('sends every field of a record in one change even when other records fill the batch', async () => {
    const db = await openTestDb();
    const s = server();
    await transact(db, clock, async (w) => {
      for (let i = 0; i < 100; i++) await w.create('task', { kind: 'inbox', title: `Task ${i}`, estimate_min: 30, remaining_min: 20 }, `r${String(i).padStart(3, '0')}`);
    });
    await runSync(db, s.send);
    for (const change of s.requests[0]!.changes) expect(Object.keys(change.fields).sort()).toEqual(['estimate_min', 'kind', 'remaining_min', 'title']);
  });
});

describe('runSync pulling', () => {
  it('a new device at cursor 0 pulls everything, following more across pages', async () => {
    const a = await openTestDb();
    const b = await openTestDb();
    const s = server({ pageSize: 2 });
    await transact(a, clock, async (w) => {
      for (let i = 0; i < 5; i++) await w.create('task', { kind: 'inbox', title: `Task ${i}` }, `t${i}`);
    });
    await runSync(a, s.send);
    s.requests.length = 0;

    await runSync(b, s.send);

    expect(s.requests.map((r) => r.cursor)).toEqual([0, 2, 4]);
    expect(await cursorOf(b)).toBe('5');
    for (let i = 0; i < 5; i++) expect((await getRecord(b, 'task', `t${i}`))!.title).toBe(`Task ${i}`);
    expect(await outbox(b)).toEqual([]);
  });

  /** Five tasks on the server in pages of two, and a new device to pull them. */
  async function fivePages() {
    const a = await openTestDb();
    const s = server({ pageSize: 2 });
    await transact(a, clock, async (w) => {
      for (let i = 0; i < 5; i++) await w.create('task', { kind: 'inbox', title: `Task ${i}` }, `t${i}`);
    });
    await runSync(a, s.send);
    s.requests.length = 0;
    return { s, b: await openTestDb() };
  }
  const titles = async (db: Db) => (await db.all<{ id: string }>("SELECT id FROM task ORDER BY id")).map((r) => r.id);

  it("names each page's records, and says a first sync's pages are landing until its last", async () => {
    const { s, b } = await fivePages();
    const events: DbChange[] = [];
    b.subscribe((e) => events.push(e));
    await runSync(b, s.send);
    expect(events).toEqual([
      { source: 'remote', ids: ['t0', 't1'], tags: false, landing: true },
      { source: 'remote', ids: ['t2', 't3'], tags: false, landing: true },
      { source: 'remote', ids: ['t4'], tags: false },
    ]);
  });

  it('asks for the next page before applying this one, when it has nothing to send', async () => {
    const { s, b } = await fivePages();
    const events: string[] = [];
    b.subscribe(() => events.push('applied'));

    await runSync(b, async (request) => {
      events.push(`sent ${request.cursor}`);
      return s.send(request);
    });

    expect(events).toEqual(['sent 0', 'sent 2', 'applied', 'sent 4', 'applied', 'applied']);
    expect(await cursorOf(b)).toBe('5');
    expect(await titles(b)).toEqual(['t0', 't1', 't2', 't3', 't4']);
  });

  it('asks for the next page only once what it has to send has gone', async () => {
    const { s, b } = await fivePages();
    await transact(b, clock, (w) => w.create('task', { kind: 'inbox', title: 'Mine' }, 'mine'));
    const events: string[] = [];
    b.subscribe(() => events.push('applied'));

    await runSync(b, async (request) => {
      events.push(`sent ${request.cursor} with ${request.changes.length}`);
      return s.send(request);
    });

    // The first request carries the new task, so the second waits for it; the pull then runs ahead.
    expect(events).toEqual(['sent 0 with 1', 'applied', 'sent 2 with 0', 'sent 4 with 0', 'applied', 'applied']);
    expect(await outbox(b)).toEqual([]);
  });

  it('applies the page that failed again on the next sync, and loses nothing', async () => {
    const { s, b } = await fivePages();
    let fail = true;
    // A disk that fails while the second page is written.
    const flaky: Db = {
      ...b,
      transaction: (fn) =>
        b.transaction((tx) =>
          fn({
            ...tx,
            run: async (sql, params) => {
              if (fail && sql.includes('INSERT INTO records') && JSON.stringify(params ?? {}).includes('t2')) {
                fail = false;
                throw new Error('disk full');
              }
              return tx.run(sql, params);
            },
          }),
        ),
    };
    await expect(runSync(flaky, s.send)).rejects.toThrow('disk full');
    expect(await cursorOf(b)).toBe('2');

    await runSync(flaky, s.send);
    expect(await cursorOf(b)).toBe('5');
    expect(await titles(b)).toEqual(['t0', 't1', 't2', 't3', 't4']);
  });

  it('starts over from 0 when a page it asked for early shows a restore, applying nothing from before it', async () => {
    const { s, b } = await fivePages();
    s.beforeHandle = async () => {
      // The table goes back to before the last two tasks while the second page is on its way.
      if (s.requests.length === 2) s.restoreTo(3, 'restored');
    };

    await runSync(b, s.send);

    expect(s.requests.map((r) => [r.cursor, r.changes.length])).toEqual([
      [0, 0],
      [2, 0],
      // Everything it holds goes again, from 0.
      [0, 2],
      [2, 0],
    ]);
    expect(await titles(b)).toEqual(['t0', 't1', 't2']);
    expect(await cursorOf(b)).toBe('3');
  });

  it('pages and pushes together until both are done', async () => {
    const a = await openTestDb();
    const s = server({ pageSize: 10 });
    await transact(a, clock, async (w) => {
      for (let i = 0; i < 120; i++) await w.create('task', { kind: 'inbox', title: `Task ${i}` });
    });
    await runSync(a, s.send);
    expect(await outbox(a)).toEqual([]);
    expect(await cursorOf(a)).toBe('120');
  });

  it('merges a tombstone like any other field, and keeps unknown fields', async () => {
    const a = await openTestDb();
    const b = await openTestDb();
    const s = server();
    const id = await transact(a, clock, (w) => w.create('task', { kind: 'inbox', title: 'Paint the fence' }));
    await runSync(a, s.send);
    await runSync(b, s.send);

    await applyRemote(b, [{ type: 'task', id, fields: { from_a_newer_app: { v: 7, c: formatClock({ wall: NOW, counter: 0, device: 'zz' }) } } }]);
    await transact(a, clock, (w) => w.delete('task', id));
    await runSync(a, s.send);
    await runSync(b, s.send);

    expect(await getRecord(b, 'task', id)).toMatchObject({ deleted_at: expect.any(String), from_a_newer_app: 7, title: 'Paint the fence' });
  });

  it('refuses a response that claims more without moving the cursor, rather than looping', async () => {
    const db = await openTestDb();
    const send = vi.fn(async () => ({ cursor: 0, more: true, changes: [] }));
    await expect(runSync(db, send)).rejects.toThrow();
    expect(send).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['a missing cursor', { more: false, changes: [] }],
    ['a fractional cursor', { cursor: 1.5, more: false, changes: [] }],
    ['a negative cursor', { cursor: -1, more: false, changes: [] }],
    ['a non-boolean more', { cursor: 1, more: 'no', changes: [] }],
    ['changes that are not a list', { cursor: 1, more: false, changes: {} }],
    ['a null change', { cursor: 1, more: false, changes: [null] }],
    ['a generation that is not text', { cursor: 0, more: false, changes: [], generation: 7 }],
    ['nothing at all', null],
  ])('treats %s as a failed sync, keeping the outbox and cursor', async (_name, response) => {
    const db = await openTestDb();
    await transact(db, clock, (w) => w.create('task', { kind: 'inbox', title: 'Keep me' }));
    await setMeta(db, META.cursor, '0');
    await expect(runSync(db, async () => response as never)).rejects.toThrow();
    expect(await outbox(db)).toHaveLength(2);
    expect(await cursorOf(db)).toBe('0');
  });
});

describe('runSync on a first sync', () => {
  const theirs = (fields: Record<string, unknown>, wall = NOW) =>
    Object.fromEntries(Object.entries(fields).map(([f, v]) => [f, { v, c: formatClock({ wall, counter: 0, device: 'other' }) }]));
  const ids = async (db: Db) => (await db.all<{ id: string }>('SELECT id FROM records ORDER BY id')).map((r) => r.id);
  const snapshotOf = (db: Db) => getMeta(db, META.snapshot);
  /** Six tasks in pages of two, two of them deleted since, which moves them to the end at seq 7 and 8. */
  async function withDeletes() {
    const s = server({ pageSize: 2 });
    for (let i = 0; i < 6; i++) await s.send({ cursor: s.counter, changes: [{ type: 'task', id: `t${i}`, fields: theirs({ kind: 'inbox', title: `Task ${i}` }) }] });
    for (const id of ['t2', 't4']) await s.send({ cursor: s.counter, changes: [{ type: 'task', id, fields: theirs({ deleted_at: '2026-11-02T14:00:00Z' }) }] });
    s.requests.length = 0;
    return s;
  }

  it('leaves out what was deleted before it began, and asks for it from the second request on', async () => {
    const s = await withDeletes();
    const db = await openTestDb();

    await runSync(db, s.send);

    expect(s.requests.map((r) => [r.cursor, r.snapshot])).toEqual([
      [0, undefined],
      [2, 8],
      [6, 8],
    ]);
    expect(await ids(db)).toEqual(['t0', 't1', 't3', 't5']);
    expect(await cursorOf(db)).toBe('8');
    // Done, so the next sync asks as any other does.
    expect(await snapshotOf(db)).toBeNull();
    await runSync(db, s.send);
    expect(s.requests.at(-1)).not.toHaveProperty('snapshot');
  });

  it('resumes with the same snapshot after a failure part way', async () => {
    const s = await withDeletes();
    const db = await openTestDb();
    let calls = 0;
    const failing = async (request: Parameters<typeof s.send>[0]) => {
      if (++calls === 3) throw new SyncError('offline');
      return s.send(request);
    };
    await expect(runSync(db, failing)).rejects.toMatchObject({ code: 'offline' });
    expect(await snapshotOf(db)).toBe('8');
    s.requests.length = 0;

    await runSync(db, s.send);

    expect(s.requests.map((r) => [r.cursor, r.snapshot])).toEqual([[6, 8]]);
    expect(await ids(db)).toEqual(['t0', 't1', 't3', 't5']);
    expect(await snapshotOf(db)).toBeNull();
  });

  it('still brings a record deleted while it runs, and one restored', async () => {
    const s = await withDeletes();
    const db = await openTestDb();
    s.beforeHandle = async () => {
      if (s.requests.length !== 2) return;
      s.beforeHandle = undefined;
      await s.send({ cursor: s.counter, changes: [{ type: 'task', id: 't3', fields: theirs({ deleted_at: '2026-11-02T15:00:00Z' }, NOW + 1) }] });
      await s.send({ cursor: s.counter, changes: [{ type: 'task', id: 't2', fields: theirs({ deleted_at: null }, NOW + 1) }] });
    };

    await runSync(db, s.send);

    expect(await ids(db)).toEqual(['t0', 't1', 't2', 't3', 't5']);
    expect(await getRecord(db, 'task', 't3')).toMatchObject({ deleted_at: '2026-11-02T15:00:00Z' });
    expect(await getRecord(db, 'task', 't2')).toMatchObject({ title: 'Task 2', deleted_at: null });
  });

  it('takes no snapshot when its first request sends something, and brings every record', async () => {
    const s = await withDeletes();
    const db = await openTestDb();
    await transact(db, clock, (w) => w.create('task', { kind: 'inbox', title: 'Mine' }, 'mine'));

    await runSync(db, s.send);

    expect(s.requests.every((r) => r.snapshot === undefined)).toBe(true);
    expect(await ids(db)).toEqual(['mine', 't0', 't1', 't2', 't3', 't4', 't5']);
  });

  it('drops the snapshot when the server turns out to be restored', async () => {
    const s = await withDeletes();
    const db = await openTestDb();
    s.beforeHandle = async () => {
      if (s.requests.length === 2) s.restoreTo(8, 'restored');
    };

    await runSync(db, s.send);

    // Everything it holds goes again, from 0, which takes no snapshot.
    expect(s.requests.map((r) => [r.cursor, r.changes.length, r.snapshot])).toEqual([
      [0, 0, undefined],
      [2, 0, 8],
      [0, 2, undefined],
      [2, 0, undefined],
      [6, 0, undefined],
    ]);
    expect(await ids(db)).toEqual(['t0', 't1', 't2', 't3', 't4', 't5']);
    expect(await snapshotOf(db)).toBeNull();
  });

  it("leaves a deleted note's photo deleted, not live, though the note never arrives", async () => {
    const s = server({ pageSize: 2 });
    const old = NOW - 2 * 86_400_000;
    const add = (type: string, id: string, fields: Record<string, unknown>) => s.send({ cursor: s.counter, changes: [{ type, id, fields: theirs(fields, old) }] });
    for (let i = 0; i < 2; i++) await add('task', `t${i}`, { kind: 'inbox', title: `Task ${i}` });
    await add('memo', 'n1', { title: 'Paint colours', body: '', saved_on: '2026-10-31', home: 'notes', show_on: null });
    // Added on another device while it was offline, after this note was deleted elsewhere.
    await add('attachment', 'a1', { memo_id: 'n1', task_id: null, kind: 'link', name: 'example.com', url: 'https://example.com/' });
    await add('memo', 'n1', { deleted_at: '2026-10-31T12:00:00Z' });
    const db = await openTestDb();

    await runSync(db, s.send);
    expect(await ids(db)).toEqual(['a1', 't0', 't1']);
    await sweepOrphans(db, clock);

    expect(await getRecord(db, 'attachment', 'a1')).toMatchObject({ deleted_at: expect.any(String) });
  });
});

describe('runSync failures', () => {
  it('keeps the outbox and cursor when the clock is refused, and sends again once it is fixed', async () => {
    const db = await openTestDb();
    const s = server();
    const ahead = fixedClock(NOW + 25 * 3_600_000);
    const id = await transact(db, ahead, (w) => w.create('task', { kind: 'inbox', title: 'From the future' }));

    await expect(runSync(db, s.send)).rejects.toMatchObject({ code: 'clock_ahead' });

    expect(await outbox(db)).toHaveLength(2);
    expect(await cursorOf(db)).toBeNull();
    expect(s.record(id)).toBeUndefined();

    clock.set(NOW + 2 * 3_600_000);
    await runSync(db, s.send);
    clock.set(NOW);
    expect(await outbox(db)).toEqual([]);
    expect(s.record(id)!.title!.v).toBe('From the future');
  });

  // Like the server: a request carrying a record over 100 KB, or over 6 MB in all, is refused whole.
  const sizeLimits = (s: ReturnType<typeof server>) => (req: Parameters<typeof s.send>[0]) =>
    req.changes.some((c) => new TextEncoder().encode(JSON.stringify(c.fields)).length > 100 * 1024) ||
    new TextEncoder().encode(JSON.stringify(req)).length > 6 * 1024 * 1024
      ? Promise.reject(new SyncError('error'))
      : s.send(req);

  it('sets aside a record too large for the server: the rest push, the pull carries on, and the error says so', async () => {
    const db = await openTestDb();
    const s = server();
    const theirs = formatClock({ wall: NOW, counter: 0, device: 'other' });
    await s.send({ cursor: 0, changes: [{ type: 'task', id: 'theirs', fields: { kind: { v: 'inbox', c: theirs }, title: { v: 'Paint the fence', c: theirs } } }] });
    const big = await transact(db, clock, (w) => w.create('task', { kind: 'inbox', title: 'x'.repeat(101 * 1024) }, 'a-big'));
    const small = await transact(db, clock, (w) => w.create('task', { kind: 'inbox', title: 'Write the report' }, 'b-small'));

    await expect(runSync(db, sizeLimits(s))).rejects.toMatchObject({ code: 'too_large' });
    expect(s.record(small)!.title!.v).toBe('Write the report');
    expect(s.record(big)).toBeUndefined();
    expect((await getRecord(db, 'task', 'theirs'))?.title).toBe('Paint the fence');
    expect((await outbox(db)).map((r) => r.record_id)).toEqual([big, big]);

    await transact(db, clock, (w) => w.set('task', big, { title: 'Shorter now' }));
    await runSync(db, sizeLimits(s));
    expect(s.record(big)!.title!.v).toBe('Shorter now');
  });

  it('sends the delete of a record just under the limit, since the server leaves room for deleted_at', async () => {
    const db = await openTestDb();
    const s = server();
    const id = await transact(db, clock, (w) => w.create('task', { kind: 'inbox', title: '' }));
    const [row] = await outbox(db);
    const empty = new TextEncoder().encode(JSON.stringify({ kind: { v: 'inbox', c: row!.clock }, title: { v: '', c: row!.clock } })).length;
    await transact(db, clock, (w) => w.set('task', id, { title: 'x'.repeat(100 * 1024 - empty - 10) }));
    await runSync(db, sizeLimits(s));
    expect(await outbox(db)).toEqual([]);

    await transact(db, clock, (w) => w.delete('task', id));
    await runSync(db, sizeLimits(s));
    expect(await outbox(db)).toEqual([]);
    expect(s.record(id)!.deleted_at!.v).toBe('2026-11-02T15:00:00Z');
  });

  it('still sends the delete of a record grown too large, so other devices drop it, and the edit it held stops counting', async () => {
    const [a, b] = [await openTestDb(), await openTestDb()];
    const s = server();
    const id = await transact(a, clock, (w) => w.create('task', { kind: 'inbox', title: 'Write the report' }));
    await runSync(a, sizeLimits(s));
    await runSync(b, sizeLimits(s));
    await transact(a, fixedClock(NOW + 60_000), (w) => w.set('task', id, { title: 'x'.repeat(120 * 1024) }));
    await expect(runSync(a, sizeLimits(s))).rejects.toMatchObject({ code: 'too_large' });

    await transact(a, fixedClock(NOW + 120_000), (w) => w.delete('task', id));
    await runSync(a, sizeLimits(s));
    await runSync(b, sizeLimits(s));
    expect((await getRecord(b, 'task', id))?.deleted_at).toBe('2026-11-02T15:02:00Z');
    expect(s.record(id)!.title!.v).toBe('Write the report');
    // The long title waits in case the task comes back, and then it is held again.
    expect((await outbox(a)).map((r) => r.field)).toEqual(['title']);
    await transact(a, fixedClock(NOW + 180_000), (w) => w.set('task', id, { deleted_at: null }));
    await expect(runSync(a, sizeLimits(s))).rejects.toMatchObject({ code: 'too_large' });
  });

  it('still sets aside a new record over the limit, since the server refuses any change over it', async () => {
    const db = await openTestDb();
    const s = server();
    const big = await transact(db, clock, (w) => w.create('task', { kind: 'inbox', title: 'x'.repeat(100 * 1024 + 200) }));
    await expect(runSync(db, sizeLimits(s))).rejects.toMatchObject({ code: 'too_large' });
    expect(s.record(big)).toBeUndefined();
  });

  // Go writes each line or paragraph separator as a 6-byte escape where JSON.stringify writes 3 bytes, so 20,000 of them
  // are about 60 KB here and 120 KB to the server. In a title, since a description is saved with them as line breaks.
  it('measures a record as the server does, line separators included, and sets aside one too large by its measure', async () => {
    const db = await openTestDb();
    const s = server();
    await transact(db, clock, (w) => w.create('task', { kind: 'inbox', title: '\u2028'.repeat(20_000) }, 'sep'));
    await expect(runSync(db, s.send)).rejects.toMatchObject({ code: 'too_large' });
    expect(s.requests.flatMap((r) => r.changes)).toEqual([]);
    expect((await outbox(db)).map((r) => r.record_id)).toEqual(['sep', 'sep']);
  });

  // Like the server's check on a description: one task's is too long, and the whole request is refused with
  // notes_too_long, which createHttpSend reports as too_large.
  const notesLimit = (s: ReturnType<typeof server>) =>
    vi.fn((req: Parameters<typeof s.send>[0]) =>
      req.changes.some((c) => c.type === 'task' && String(c.fields.notes?.v ?? '').length > 20_000) ? Promise.reject(new SyncError('too_large')) : s.send(req),
    );
  const sent = (send: ReturnType<typeof notesLimit>) => send.mock.calls.map(([req]) => req.changes.map((c) => c.id));

  it('holds a record the server refuses as too long: the rest push, the pull carries on, and the error says so', async () => {
    const db = await openTestDb();
    const s = server();
    const send = notesLimit(s);
    const theirs = formatClock({ wall: NOW, counter: 0, device: 'other' });
    await s.send({ cursor: 0, changes: [{ type: 'task', id: 'theirs', fields: { kind: { v: 'inbox', c: theirs }, title: { v: 'Paint the fence', c: theirs } } }] });
    await transact(db, clock, async (w) => {
      await w.create('task', { kind: 'inbox', title: 'Call the bank' }, 'a');
      await w.create('task', { kind: 'inbox', title: 'A long paste', notes: 'x'.repeat(20_001) }, 'b');
      await w.create('task', { kind: 'inbox', title: 'Fix the gate' }, 'c');
    });

    await expect(runSync(db, send)).rejects.toMatchObject({ code: 'too_large' });
    expect(s.record('a')!.title!.v).toBe('Call the bank');
    expect(s.record('c')!.title!.v).toBe('Fix the gate');
    expect(s.record('b')).toBeUndefined();
    expect((await getRecord(db, 'task', 'theirs'))?.title).toBe('Paint the fence');
    expect([...new Set((await outbox(db)).map((r) => r.record_id))]).toEqual(['b']);
    // The refused batch goes again one record at a time, to find the one the server won't take.
    expect(sent(send)).toEqual([['a', 'b', 'c'], ['a'], ['b'], ['c'], []]);

    // The next sync finds it again, and holds it again.
    send.mockClear();
    await transact(db, clock, (w) => w.create('task', { kind: 'inbox', title: 'Buy stamps' }, 'd'));
    await expect(runSync(db, send)).rejects.toMatchObject({ code: 'too_large' });
    expect(s.record('d')!.title!.v).toBe('Buy stamps');
    expect(sent(send)).toEqual([['b', 'd'], ['b'], ['d'], []]);

    // Once shortened, it goes like any other.
    await transact(db, clock, (w) => w.set('task', 'b', { notes: 'Shorter now' }));
    await runSync(db, send);
    expect(s.record('b')!.notes!.v).toBe('Shorter now');
    expect(await outbox(db)).toEqual([]);
  });

  it('batches again after the refused batch, and finds a refused record in a later one too', async () => {
    const db = await openTestDb();
    const s = server();
    const send = notesLimit(s);
    await transact(db, clock, async (w) => {
      for (let i = 0; i < 101; i++) await w.create('task', { kind: 'inbox', title: `Task ${i}`, notes: i === 100 ? 'x'.repeat(20_001) : null }, `t${String(i).padStart(3, '0')}`);
    });

    await expect(runSync(db, send)).rejects.toMatchObject({ code: 'too_large' });
    // 99 go in one request; the last two are refused together, then go one by one.
    expect(sent(send).map((ids) => ids.length)).toEqual([99, 2, 1, 1, 0]);
    expect(Object.keys(s.values())).toHaveLength(100);
    expect(s.record('t100')).toBeUndefined();
  });

  it('still sends the delete of a record the server refused, so other devices drop it, and the long text stops counting', async () => {
    const [a, b] = [await openTestDb(), await openTestDb()];
    const s = server();
    const send = notesLimit(s);
    await transact(a, clock, (w) => w.create('task', { kind: 'inbox', title: 'Write the report' }, 'r'));
    await runSync(a, send);
    await runSync(b, send);
    await transact(a, fixedClock(NOW + 60_000), (w) => w.set('task', 'r', { notes: 'x'.repeat(20_001) }));
    await expect(runSync(a, send)).rejects.toMatchObject({ code: 'too_large' });

    await transact(a, fixedClock(NOW + 120_000), (w) => w.delete('task', 'r'));
    await runSync(a, send);
    await runSync(b, send);
    expect((await getRecord(b, 'task', 'r'))?.deleted_at).toBe('2026-11-02T15:02:00Z');
    expect(s.record('r')!.notes).toBeUndefined();
    // The long text waits in case the task comes back, and then it is held again.
    expect((await outbox(a)).map((r) => r.field)).toEqual(['notes']);
    await runSync(a, send);
    await transact(a, fixedClock(NOW + 180_000), (w) => w.set('task', 'r', { deleted_at: null }));
    await expect(runSync(a, send)).rejects.toMatchObject({ code: 'too_large' });
  });

  it('splits a batch by size as well as count, so each request stays under the limit', async () => {
    const db = await openTestDb();
    const s = server();
    await transact(db, clock, async (w) => {
      for (let i = 0; i < 99; i++) await w.create('task', { kind: 'inbox', title: 'x'.repeat(80 * 1024) });
    });
    await runSync(db, sizeLimits(s));
    expect(await outbox(db)).toEqual([]);
    expect(Object.keys(s.values())).toHaveLength(99);
  });

  it('accepts a clock just under 24 hours ahead', async () => {
    const db = await openTestDb();
    const s = server();
    await transact(db, fixedClock(NOW + 23 * 3_600_000), (w) => w.create('task', { kind: 'inbox', title: 'Soon' }));
    await runSync(db, s.send);
    expect(await outbox(db)).toEqual([]);
  });

  it('resends after a response is lost, and the server changes nothing the second time', async () => {
    const db = await openTestDb();
    const s = server();
    const id = await transact(db, clock, (w) => w.create('task', { kind: 'inbox', title: 'Once' }));
    let lose = true;
    const lossy: typeof s.send = async (req) => {
      const res = await s.send(req);
      if (lose) {
        lose = false;
        throw new SyncError('offline');
      }
      return res;
    };

    await expect(runSync(db, lossy)).rejects.toMatchObject({ code: 'offline' });
    expect(await outbox(db)).toHaveLength(2);
    expect(s.counter).toBe(1);

    await runSync(db, lossy);
    expect(await outbox(db)).toEqual([]);
    expect(s.counter).toBe(1);
    expect(s.record(id)!.title!.v).toBe('Once');
  });

  it('a cursor above the counter resets to 0 and re-sends every local record', async () => {
    const a = await openTestDb();
    const s = server();
    await transact(a, clock, (w) => w.create('task', { kind: 'inbox', title: 'Survives the backup' }, 't1'));
    await runSync(a, s.send);
    const restoredAt = s.counter;
    await transact(a, clock, (w) => w.create('task', { kind: 'inbox', title: 'Lost in the backup' }, 't2'));
    await transact(a, clock, (w) => w.create('task', { kind: 'inbox', title: 'Lost too' }, 't3'));
    await runSync(a, s.send);
    s.restoreTo(restoredAt);
    expect(s.record('t2')).toBeUndefined();
    s.requests.length = 0;

    await runSync(a, s.send);

    expect(s.requests.at(-1)!.cursor).toBeLessThan(3);
    expect(s.values()).toMatchObject({ t1: { title: 'Survives the backup' }, t2: { title: 'Lost in the backup' }, t3: { title: 'Lost too' } });
    expect(await outbox(a)).toEqual([]);
    expect(Number(await cursorOf(a))).toBe(s.counter);

    // A device that only ever saw the restored table gets the re-sent records too.
    const b = await openTestDb();
    await runSync(b, s.send);
    expect((await getRecord(b, 'task', 't2'))!.title).toBe('Lost in the backup');
  });

  it('a new generation resets even after another device moved the counter past this cursor', async () => {
    const phone = await openTestDb();
    const desktop = await openTestDb();
    const s = server();
    await transact(desktop, clock, (w) => w.create('task', { kind: 'inbox', title: 'Survives the backup' }, 't1'));
    await runSync(desktop, s.send);
    await runSync(phone, s.send);
    const backedUpAt = s.counter;
    await transact(phone, clock, (w) => w.create('task', { kind: 'inbox', title: 'Lost in the backup' }, 't2'));
    await runSync(phone, s.send);
    s.restoreTo(backedUpAt, 'after-restore');

    // The desktop syncs first, so the counter passes the phone's cursor before the phone is back.
    await transact(desktop, clock, (w) => w.create('task', { kind: 'inbox', title: 'Paint the fence' }, 't3'));
    await transact(desktop, clock, (w) => w.create('task', { kind: 'inbox', title: 'Learn to bake bread' }, 't4'));
    await runSync(desktop, s.send);
    expect(s.counter).toBeGreaterThan(Number(await cursorOf(phone)));

    await runSync(phone, s.send);

    expect(s.values()).toMatchObject({ t2: { title: 'Lost in the backup' } });
    expect(await getRecord(phone, 'task', 't3')).toMatchObject({ title: 'Paint the fence' });
    expect(await getRecord(phone, 'task', 't4')).toMatchObject({ title: 'Learn to bake bread' });
    expect(await outbox(phone)).toEqual([]);
    expect(Number(await cursorOf(phone))).toBe(s.counter);

    // Once caught up, the same generation doesn't start over again.
    s.requests.length = 0;
    await runSync(phone, s.send);
    expect(s.requests).toEqual([{ cursor: s.counter, changes: [], expiry_reset: true }]);
  });

  it('the reset keeps pending edits and sends more than one batch', async () => {
    const a = await openTestDb();
    const s = server();
    await transact(a, clock, async (w) => {
      for (let i = 0; i < 120; i++) await w.create('task', { kind: 'inbox', title: `Task ${i}` }, `t${i}`);
    });
    await runSync(a, s.send);
    await transact(a, clock, (w) => w.set('task', 't0', { title: 'Edited offline' }));
    s.restoreTo(0);

    await runSync(a, s.send);

    expect(Object.keys(s.values())).toHaveLength(120);
    expect(s.record('t0')!.title!.v).toBe('Edited offline');
    expect(await outbox(a)).toEqual([]);
  });
});

/** Puts two replicas through the same edits under every order of syncs. */
async function convergeUnder(schedule: readonly ('a' | 'b')[]) {
  const a = await openTestDb();
  const b = await openTestDb();
  const s = server();
  const ca = fixedClock(NOW);
  const cb = fixedClock(NOW + 10);
  const shared = 'shared-task';
  await transact(a, ca, (w) => w.create('task', { kind: 'inbox', title: 'Start' }, shared));
  await runSync(a, s.send);
  await runSync(b, s.send);

  ca.set(NOW + 1000);
  cb.set(NOW + 2000);
  await transact(a, ca, (w) => w.set('task', shared, { title: 'A wrote this', remaining_min: 20 }));
  await transact(b, cb, (w) => w.set('task', shared, { title: 'B wrote this later', estimate_min: 30 }));
  await transact(a, ca, (w) => w.create('task', { kind: 'one_off', title: 'Only on A' }, 'only-a'));
  await transact(b, cb, (w) => w.create('task', { kind: 'one_off', title: 'Only on B' }, 'only-b'));
  await transact(a, ca, (w) => w.delete('task', 'only-a'));

  const dbs = { a, b };
  for (const who of schedule) await runSync(dbs[who], s.send);
  // Whatever the order, one more round for each settles anything still unseen.
  await runSync(a, s.send);
  await runSync(b, s.send);
  await runSync(a, s.send);

  const snapshot = async (db: Db) => {
    const rows = await db.all<{ id: string; data: string; clocks: string }>('SELECT id, data, clocks FROM records ORDER BY id');
    return rows.map((r) => ({ id: r.id, data: JSON.parse(r.data) as object, clocks: JSON.parse(r.clocks) as object }));
  };
  return { a: await snapshot(a), b: await snapshot(b), server: s.values(), outboxes: [await outbox(a), await outbox(b)] };
}

describe('two replicas', () => {
  const schedules: ('a' | 'b')[][] = [
    ['a', 'b'],
    ['b', 'a'],
    ['a', 'a', 'b'],
    ['b', 'b', 'a'],
    ['a', 'b', 'a', 'b'],
    ['b', 'a', 'b', 'a'],
  ];

  it('converge under every order of syncs, keeping edits to different fields', async () => {
    const results = [];
    for (const schedule of schedules) {
      const r = await convergeUnder(schedule);
      expect(r.a).toEqual(r.b);
      expect(r.outboxes).toEqual([[], []]);
      // Device ids are random per run, so only values compare across runs.
      results.push(r.a.map(({ id, data }) => ({ id, data })));
    }
    for (const r of results) expect(r).toEqual(results[0]);
    expect(results[0]!.find((r) => r.id === 'shared-task')!.data).toMatchObject({ title: 'B wrote this later', remaining_min: 20, estimate_min: 30 });
    expect(results[0]!.find((r) => r.id === 'only-a')!.data).toMatchObject({ deleted_at: expect.any(String) });
    expect(results[0]!.find((r) => r.id === 'only-b')).toBeDefined();
  });

  it("keep a practice's was and kept_as_is_at, each changed on one of them", async () => {
    const [a, b, s] = [await openTestDb(), await openTestDb(), server()];
    const at = (days: number) => fixedClock(NOW + days * DAY_MS);
    const change = (db: Db, clock: Clock, to: Fields<'practice'>) =>
      transact(db, clock, async (w) => applyPlanChange(w, { writes: [{ type: 'practice', id: 'run', fields: withWas((await getRecord(w.sql, 'practice', 'run'))!, to, clock) }] }));
    const settle = async () => {
      for (const db of [a, b, a]) await runSync(db, s.send);
      const [onA, onB] = [await getRecord(a, 'practice', 'run'), await getRecord(b, 'practice', 'run')];
      expect(onA).toEqual(onB);
      return onA;
    };
    clock.set(NOW + 3 * DAY_MS);
    try {
      await transact(a, at(0), (w) => w.create('practice', { title: 'Run', state: 'active', per: 'week', sessions: 3, target_min: 90 }, 'run'));
      await settle();
      await change(a, at(1), { sessions: 2, target_min: 60 });
      const kept = await transact(b, at(1), (w) => keepAsIs(w, 'run', at(1)));
      expect(await settle()).toMatchObject({ sessions: 2, was: [{ until: '2026-11-03', sessions: 3 }], kept_as_is_at: '2026-11-03T15:00:00Z' });
      // Undone on the device that pressed it, the other device's change stays.
      await transact(b, at(1.5), (w) => applyPlanChange(w, kept));
      expect(await settle()).toMatchObject({ sessions: 2, was: [{ until: '2026-11-03', sessions: 3 }], kept_as_is_at: null });
      // Both changed before either syncs: the later change and its list win, and the other's entry is lost.
      await change(a, at(2), { sessions: 1, target_min: 30 });
      await change(b, at(3), { sessions: 4, target_min: 120 });
      expect(await settle()).toMatchObject({ sessions: 4, target_min: 120, was: [{ until: '2026-11-05', sessions: 2 }, { until: '2026-11-03', sessions: 3 }] });
    } finally {
      clock.set(NOW);
    }
  });

  it('converge when server pages arrive in any order, with repeats', async () => {
    const c = (wall: number, device: string) => formatClock({ wall, counter: 0, device });
    const pages: RecordChange[] = [
      { type: 'task', id: 't', fields: { title: { v: 'A', c: c(1000, 'a') }, estimate_min: { v: 30, c: c(5000, 'a') } } },
      { type: 'task', id: 't', fields: { title: { v: 'B', c: c(2000, 'b') }, estimate_min: { v: 45, c: c(5000, 'b') } } },
      { type: 'task', id: 't', fields: { deleted_at: { v: '2026-11-01T00:00:00Z', c: c(1500, 'c') } } },
    ];
    const orders = [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0], [1, 1, 0, 2, 0]];
    const seen = new Set<string>();
    for (const order of orders) {
      const db = await openTestDb();
      for (const i of order) await applyRemote(db, [pages[i]!]);
      const record = await getRecord(db, 'task', 't');
      seen.add(JSON.stringify([record!.title, record!.estimate_min, record!.deleted_at]));
    }
    expect([...seen]).toEqual([JSON.stringify(['B', 45, '2026-11-01T00:00:00Z'])]);
  });
});

// The same cases the server's merge runs, so the two can't drift.
const MERGE_DIR = join(import.meta.dirname, '../../../backend/testdata/merge');

interface MergeCase {
  name: string;
  current: Record<string, FieldChange>;
  incoming: Record<string, FieldChange>[];
  applied: number[];
  expected: Record<string, FieldChange>;
}

function permutations<T>(items: readonly T[]): T[][] {
  if (items.length <= 1) return [[...items]];
  return items.flatMap((item, i) => permutations([...items.slice(0, i), ...items.slice(i + 1)]).map((rest) => [item, ...rest]));
}

describe('shared merge cases', () => {
  const cases = readdirSync(MERGE_DIR)
    .filter((file) => file.endsWith('.json'))
    .map((file) => JSON.parse(readFileSync(join(MERGE_DIR, file), 'utf8')) as MergeCase);

  const merged = async (current: MergeCase['current'], incoming: MergeCase['incoming'], onStep?: (changed: number, i: number) => void) => {
    const db = await openTestDb();
    if (Object.keys(current).length > 0) await applyRemote(db, [{ type: 'task', id: 't', fields: current }]);
    for (const [i, fields] of incoming.entries()) {
      const changed = await applyRemote(db, [{ type: 'task', id: 't', fields }]);
      onStep?.(changed, i);
    }
    const row = await db.get<{ data: string; clocks: string }>('SELECT data, clocks FROM records WHERE id = :id', { id: 't' });
    const data = JSON.parse(row?.data ?? '{}') as Record<string, unknown>;
    const clocks = JSON.parse(row?.clocks ?? '{}') as Record<string, string>;
    return Object.fromEntries(Object.keys(clocks).map((field) => [field, { v: data[field], c: clocks[field] }]));
  };

  it('exist', () => expect(cases.length).toBeGreaterThan(0));

  it.each(cases.map((c) => [c.name, c] as const))('%s', async (_name, c) => {
    const applied: number[] = [];
    expect(await merged(c.current, c.incoming, (changed) => applied.push(changed))).toEqual(c.expected);
    expect(applied).toEqual(c.applied);
    for (const order of permutations(c.incoming)) expect(await merged(c.current, order)).toEqual(c.expected);
  });
});

describe('createHttpSend', () => {
  const body = { cursor: 0, more: false, changes: [] };
  const json = (status: number, data: unknown) => new Response(JSON.stringify(data), { status });
  const auth = () => ({
    accessToken: vi.fn(async (_options?: { refresh?: boolean }) => 'token-1'),
    expire: vi.fn(async () => undefined),
  });

  it('posts the request as JSON with a bearer token', async () => {
    const a = auth();
    const fetchFn = vi.fn(async (_url: string, _init: RequestInit) => json(200, body));
    const send = createHttpSend({ apiUrl: 'https://api.example.test', auth: a, fetch: fetchFn });
    expect(await send({ cursor: 3, changes: [] })).toEqual(body);
    const [url, init] = fetchFn.mock.calls[0]!;
    expect(url).toBe('https://api.example.test/sync');
    expect(init.method).toBe('POST');
    expect(init.headers).toMatchObject({ authorization: 'Bearer token-1', 'content-type': 'application/json' });
    expect(JSON.parse(init.body as string)).toEqual({ cursor: 3, changes: [] });
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  // The server reads them to refuse a build too old for the account, and to tell devices apart.
  it('names this build and this device on every request, the retry after a refresh too', async () => {
    const a = auth();
    a.accessToken.mockImplementation(async (options) => (options?.refresh ? 'token-2' : 'token-1'));
    const fetchFn = vi.fn(async (_url: string, init: RequestInit) =>
      (init.headers as Record<string, string>).authorization === 'Bearer token-2' ? json(200, body) : json(401, {}),
    );
    const headers = async () => ({ 'x-multiscale-build': '512', 'x-multiscale-device': 'device-1' });
    await createHttpSend({ apiUrl: 'https://api.example.test', auth: a, fetch: fetchFn, headers })({ cursor: 0, changes: [] });
    expect(fetchFn).toHaveBeenCalledTimes(2);
    for (const [, init] of fetchFn.mock.calls) {
      expect(init.headers).toMatchObject({ 'x-multiscale-build': '512', 'x-multiscale-device': 'device-1', 'content-type': 'application/json' });
    }
  });

  it('on a 401 refreshes once and retries', async () => {
    const a = auth();
    a.accessToken.mockImplementation(async (options) => (options?.refresh ? 'token-2' : 'token-1'));
    const fetchFn = vi.fn(async (_url: string, init: RequestInit) =>
      (init.headers as Record<string, string>).authorization === 'Bearer token-2' ? json(200, body) : json(401, {}),
    );
    const send = createHttpSend({ apiUrl: 'https://api.example.test', auth: a, fetch: fetchFn });
    expect(await send({ cursor: 0, changes: [] })).toEqual(body);
    expect(fetchFn).toHaveBeenCalledTimes(2);
    expect(a.expire).not.toHaveBeenCalled();
  });

  it("a 401 for a deleted account says so at once: no refresh can mend it", async () => {
    const a = auth();
    const fetchFn = vi.fn(async () => json(401, { error: 'account_deleted' }));
    const send = createHttpSend({ apiUrl: 'https://api.example.test', auth: a, fetch: fetchFn });
    await expect(send({ cursor: 0, changes: [] })).rejects.toMatchObject({ code: 'account_deleted' });
    expect(fetchFn).toHaveBeenCalledTimes(1);
    expect(a.accessToken).not.toHaveBeenCalledWith({ refresh: true });
    // Found deleted after a refresh, as when the deletion started between the two.
    const b = auth();
    b.accessToken.mockImplementation(async (options) => (options?.refresh ? 'token-2' : 'token-1'));
    const second = vi.fn(async (_url: string, init: RequestInit) =>
      (init.headers as Record<string, string>).authorization === 'Bearer token-2' ? json(401, { error: 'account_deleted' }) : json(401, {}),
    );
    await expect(createHttpSend({ apiUrl: 'https://api.example.test', auth: b, fetch: second })({ cursor: 0, changes: [] })).rejects.toMatchObject({
      code: 'account_deleted',
    });
  });

  it('a second 401 means the sign-in has expired', async () => {
    const a = auth();
    const fetchFn = vi.fn(async () => json(401, {}));
    const send = createHttpSend({ apiUrl: 'https://api.example.test', auth: a, fetch: fetchFn });
    await expect(send({ cursor: 0, changes: [] })).rejects.toMatchObject({ code: 'sign_in_expired' });
    expect(fetchFn).toHaveBeenCalledTimes(2);
    expect(a.expire).toHaveBeenCalledTimes(1);
  });

  it('reports a network failure as offline', async () => {
    const send = createHttpSend({
      apiUrl: 'https://api.example.test',
      auth: auth(),
      fetch: async () => {
        throw new TypeError('fetch failed');
      },
    });
    await expect(send({ cursor: 0, changes: [] })).rejects.toMatchObject({ code: 'offline' });
  });

  it('counts each request answered, with what it sent and received, for telemetry', async () => {
    const counted: number[] = [];
    const respond = (response: Response) =>
      createHttpSend({ apiUrl: 'https://api.example.test', auth: auth(), fetch: async () => response }, (bytes) => counted.push(bytes))({ cursor: 3, changes: [] });
    await respond(json(200, body));
    await expect(respond(json(500, { error: 'anything' }))).rejects.toMatchObject({ code: 'error' });
    const sent = JSON.stringify({ cursor: 3, changes: [] }).length;
    expect(counted).toEqual([sent + JSON.stringify(body).length, sent + JSON.stringify({ error: 'anything' }).length]);
    // One that never reached the server sent nothing.
    const offline = createHttpSend({ apiUrl: 'https://api.example.test', auth: auth(), fetch: () => Promise.reject(new TypeError('fetch failed')) }, (bytes) => counted.push(bytes));
    await expect(offline({ cursor: 0, changes: [] })).rejects.toMatchObject({ code: 'offline' });
    expect(counted).toHaveLength(2);
  });

  it('reports the clock refusal by its code, and any other failure as a server error', async () => {
    const respond = (response: Response) =>
      createHttpSend({ apiUrl: 'https://api.example.test', auth: auth(), fetch: async () => response })({ cursor: 0, changes: [] });
    await expect(respond(json(400, { error: 'clock_ahead' }))).rejects.toMatchObject({ code: 'clock_ahead' });
    await expect(respond(json(500, { error: 'anything' }))).rejects.toMatchObject({ code: 'error' });
    // A conflict keeps the outbox for the next sync to resend.
    await expect(respond(json(409, { error: 'conflict' }))).rejects.toMatchObject({ code: 'error' });
    await expect(respond(new Response('<html>', { status: 503 }))).rejects.toMatchObject({ code: 'error' });
  });

  // Older apps map it to the generic error, keep their data and stop syncing, which is what the server means by it.
  it('reports a build the server finds too old for the account as update_required', async () => {
    const respond = (response: Response) =>
      createHttpSend({ apiUrl: 'https://api.example.test', auth: auth(), fetch: async () => response })({ cursor: 0, changes: [] });
    await expect(respond(json(426, { error: 'app_update_required' }))).rejects.toMatchObject({ code: 'update_required' });
  });

  it('reports a record refused as too long as too_large, which runSync holds while the rest syncs', async () => {
    const respond = (response: Response) =>
      createHttpSend({ apiUrl: 'https://api.example.test', auth: auth(), fetch: async () => response })({ cursor: 0, changes: [] });
    await expect(respond(json(400, { error: 'notes_too_long' }))).rejects.toMatchObject({ code: 'too_large' });
    await expect(respond(json(400, { error: 'memo_too_long' }))).rejects.toMatchObject({ code: 'too_large' });
    // Merged with what another device sent first, which this one hasn't pulled yet, a record this device sized as fitting
    // can pass the limit on the server. Refused whole, the batch would fail every sync and never pull what would show it.
    await expect(respond(json(400, { error: 'record_too_large' }))).rejects.toMatchObject({ code: 'too_large' });
    // Tags, picked colours or answered link offers the server can't take, which only a changed client sends: that one
    // record is held, not every sync failed.
    await expect(respond(json(400, { error: 'invalid_tags' }))).rejects.toMatchObject({ code: 'too_large' });
    await expect(respond(json(400, { error: 'invalid_tag_colours' }))).rejects.toMatchObject({ code: 'too_large' });
    await expect(respond(json(400, { error: 'invalid_link_offers' }))).rejects.toMatchObject({ code: 'too_large' });
    // The same for a deadline, a time range or a Later mark it can't take.
    await expect(respond(json(400, { error: 'invalid_deadline' }))).rejects.toMatchObject({ code: 'too_large' });
    await expect(respond(json(400, { error: 'invalid_between' }))).rejects.toMatchObject({ code: 'too_large' });
    await expect(respond(json(400, { error: 'invalid_planned_for' }))).rejects.toMatchObject({ code: 'too_large' });
    await expect(respond(json(400, { error: 'invalid_later' }))).rejects.toMatchObject({ code: 'too_large' });
    await expect(respond(json(400, { error: 'start_with_too_long' }))).rejects.toMatchObject({ code: 'too_large' });
    // And for a week plan's kept-free days.
    await expect(respond(json(400, { error: 'invalid_kept_free_days' }))).rejects.toMatchObject({ code: 'too_large' });
  });

  // No app fills a request past what the server reads, but one the server finds too large as a whole has a record in it
  // that fits alone, so the batch goes again one record at a time, as for a record too long, and everything syncs.
  it('sends a request the server finds too large again one record at a time, and everything syncs', async () => {
    const db = await openTestDb();
    const s = server();
    const sizes: number[] = [];
    const send = createHttpSend({
      apiUrl: 'https://api.example.test',
      auth: auth(),
      fetch: async (_url, init) => {
        const req = JSON.parse(init.body as string) as Parameters<typeof s.send>[0];
        sizes.push(req.changes.length);
        return req.changes.length > 1 ? json(413, { error: 'request_too_large' }) : json(200, await s.send(req));
      },
    });
    await transact(db, clock, async (w) => {
      await w.create('task', { kind: 'inbox', title: 'Call the bank' }, 'a');
      await w.create('task', { kind: 'inbox', title: 'Fix the gate' }, 'b');
    });
    await runSync(db, send);
    expect(s.record('a')!.title!.v).toBe('Call the bank');
    expect(s.record('b')!.title!.v).toBe('Fix the gate');
    expect(sizes).toEqual([2, 1, 1, 0]);
  });
});

describe('a rate limit', () => {
  const SECOND = 1000;
  const HOUR = 3_600_000;
  const API = 'https://api.example.test';
  const auth = () => ({ accessToken: async () => 'token-1', expire: async () => undefined });
  const limited = (headers: Record<string, string>) => new Response('{"error":"rate_limited"}', { status: 429, headers });
  const ok = () => new Response(JSON.stringify({ cursor: 0, more: false, changes: [] }));

  describe('retryAt', () => {
    const at = (headers: Record<string, string>) => retryAt(new Headers(headers), NOW);

    it('reads Retry-After in seconds or as an HTTP date', () => {
      expect(at({ 'retry-after': '300' })).toBe(NOW + 300 * SECOND);
      expect(at({ 'retry-after': new Date(NOW + 90 * SECOND).toUTCString() })).toBe(NOW + 90 * SECOND);
    });

    it('reads RateLimit-Reset, or the reset in RateLimit, when there is no Retry-After', () => {
      expect(at({ 'ratelimit-reset': '45' })).toBe(NOW + 45 * SECOND);
      expect(at({ 'ratelimit-reset': new Date(NOW + 45 * SECOND).toUTCString() })).toBe(NOW + 45 * SECOND);
      expect(at({ ratelimit: '"default";r=0;t=30' })).toBe(NOW + 30 * SECOND);
      expect(at({ ratelimit: 'limit=100, remaining=0, reset=20' })).toBe(NOW + 20 * SECOND);
      expect(at({ 'retry-after': '10', 'ratelimit-reset': '45' })).toBe(NOW + 10 * SECOND);
    });

    it('waits an hour at most, whatever it says', () => {
      expect(at({ 'retry-after': '86400' })).toBe(NOW + HOUR);
      expect(at({ 'retry-after': new Date(NOW + 7 * 24 * HOUR).toUTCString() })).toBe(NOW + HOUR);
    });

    it('is null without a header, or with one that has passed or makes no sense', () => {
      expect(at({})).toBeNull();
      expect(at({ 'retry-after': '0' })).toBeNull();
      expect(at({ 'retry-after': new Date(NOW - SECOND).toUTCString() })).toBeNull();
      expect(at({ 'retry-after': 'soon' })).toBeNull();
      expect(at({ 'retry-after': '-5' })).toBeNull();
      expect(at({ ratelimit: '"default";r=10' })).toBeNull();
    });
  });

  it('holds every request after a 429 that says how long, answering each with a 429 until then, then sends again', async () => {
    const time = fixedClock(NOW);
    let answer = () => limited({ 'retry-after': '120' });
    const fetchFn = vi.fn(async () => answer());
    const deps = { apiUrl: API, auth: auth(), fetch: fetchFn, limit: createRateLimit(time) };
    expect((await apiRequest(deps, 'POST', '/files/upload', { id: 'a' })).status).toBe(429);
    answer = ok;
    time.set(NOW + 119 * SECOND);
    // Files, calendar and export requests share the limit with sync: the edge counts every request a token sends.
    const held = await apiRequest(deps, 'GET', '/files/usage');
    expect(held.status).toBe(429);
    expect(held.headers.get('retry-after')).toBe('1');
    expect(await held.json()).toEqual({ error: 'rate_limited' });
    await expect(createHttpSend(deps)({ cursor: 0, changes: [] })).rejects.toMatchObject({ code: 'error', retryAt: NOW + 120 * SECOND });
    expect(fetchFn).toHaveBeenCalledTimes(1);
    time.set(NOW + 120 * SECOND);
    expect((await apiRequest(deps, 'GET', '/files/usage')).status).toBe(200);
    expect(fetchFn).toHaveBeenCalledTimes(2);
  });

  it('holds until an HTTP date, and an hour at most', async () => {
    const time = fixedClock(NOW);
    let answer = () => limited({ 'retry-after': new Date(NOW + 10 * 60 * SECOND).toUTCString() });
    const fetchFn = vi.fn(async () => answer());
    const send = createHttpSend({ apiUrl: API, auth: auth(), fetch: fetchFn, limit: createRateLimit(time) });
    await expect(send({ cursor: 0, changes: [] })).rejects.toMatchObject({ code: 'error', retryAt: NOW + 10 * 60 * SECOND });
    time.set(NOW + 10 * 60 * SECOND);
    answer = () => limited({ 'retry-after': '86400' });
    await expect(send({ cursor: 0, changes: [] })).rejects.toMatchObject({ retryAt: NOW + 10 * 60 * SECOND + HOUR });
    time.set(NOW + 10 * 60 * SECOND + HOUR - 1);
    await expect(send({ cursor: 0, changes: [] })).rejects.toMatchObject({ retryAt: NOW + 10 * 60 * SECOND + HOUR });
    expect(fetchFn).toHaveBeenCalledTimes(2);
  });

  it('holds no longer than an hour after the clock is set back', async () => {
    const time = fixedClock(NOW);
    const fetchFn = vi.fn(async () => limited({ 'retry-after': '300' }));
    const deps = { apiUrl: API, auth: auth(), fetch: fetchFn, limit: createRateLimit(time) };
    await apiRequest(deps, 'GET', '/files/usage');
    time.set(NOW - 24 * HOUR);
    await apiRequest(deps, 'GET', '/files/usage');
    expect(fetchFn).toHaveBeenCalledTimes(2);
  });

  it('holds nothing after a 429 that says nothing, as the gateway sends: the next request goes as before', async () => {
    const time = fixedClock(NOW);
    const fetchFn = vi.fn(async () => new Response('{"message":"Too Many Requests"}', { status: 429 }));
    const send = createHttpSend({ apiUrl: API, auth: auth(), fetch: fetchFn, limit: createRateLimit(time) });
    await expect(send({ cursor: 0, changes: [] })).rejects.toMatchObject({ code: 'error', retryAt: null });
    await expect(send({ cursor: 0, changes: [] })).rejects.toMatchObject({ code: 'error', retryAt: null });
    expect(fetchFn).toHaveBeenCalledTimes(2);
  });

  it("counts no held request among telemetry's sync requests: none reached the server", async () => {
    const counted: number[] = [];
    const fetchFn = vi.fn(async () => limited({ 'retry-after': '60' }));
    const send = createHttpSend({ apiUrl: API, auth: auth(), fetch: fetchFn, limit: createRateLimit(fixedClock(NOW)) }, (bytes) => counted.push(bytes));
    await expect(send({ cursor: 0, changes: [] })).rejects.toMatchObject({ code: 'error' });
    await expect(send({ cursor: 0, changes: [] })).rejects.toMatchObject({ code: 'error' });
    expect(counted).toHaveLength(1);
  });

  it('holds both push and pull, keeping the outbox and the cursor, and syncs both once it ends', async () => {
    const time = fixedClock(NOW);
    const db = await openTestDb();
    const s = server();
    await s.send({ cursor: 0, changes: [{ type: 'task', id: 'theirs', fields: { kind: { v: 'inbox', c: formatClock({ wall: NOW, counter: 0, device: 'other' }) } } }] });
    let limit = true;
    const fetchFn = vi.fn(async (_url: string, init: RequestInit) =>
      limit ? limited({ 'retry-after': '300' }) : new Response(JSON.stringify(await s.send(JSON.parse(init.body as string)))),
    );
    const send = createHttpSend({ apiUrl: API, auth: auth(), fetch: fetchFn, limit: createRateLimit(time) });
    const mine = await transact(db, clock, (w) => w.create('task', { kind: 'inbox', title: 'Call the bank' }));
    await expect(runSync(db, send)).rejects.toMatchObject({ code: 'error', retryAt: NOW + 300 * SECOND });
    limit = false;
    time.set(NOW + 299 * SECOND);
    await expect(runSync(db, send)).rejects.toMatchObject({ code: 'error', retryAt: NOW + 300 * SECOND });
    expect(fetchFn).toHaveBeenCalledTimes(1);
    expect(await outbox(db)).toHaveLength(2);
    expect(await getRecord(db, 'task', 'theirs')).toBeUndefined();
    expect(await cursorOf(db)).toBeNull();
    time.set(NOW + 300 * SECOND);
    await runSync(db, send);
    expect(s.record(mine)!.title!.v).toBe('Call the bank');
    expect(await getRecord(db, 'task', 'theirs')).toBeDefined();
    expect(await outbox(db)).toEqual([]);
  });
});

describe('syncStatus', () => {
  it('reads the last sync time and error', async () => {
    const db = await openTestDb();
    expect(await syncStatus(db)).toEqual({ lastSyncAt: null, lastError: null });
    await setMeta(db, META.lastSyncAt, '2026-11-02T15:00:00Z');
    await setMeta(db, META.lastSyncError, 'clock_ahead');
    expect(await syncStatus(db)).toEqual({ lastSyncAt: '2026-11-02T15:00:00Z', lastError: 'clock_ahead' });
  });
});

describe('runSync after records expire', () => {
  const time = fixedClock(NOW);
  const expiring = (s: ReturnType<typeof fakeSyncServer>) => s;
  const at = (ms: number) => new Date(ms).toISOString().replace('.000Z', 'Z');
  const theirs = (fields: Record<string, unknown>) =>
    Object.fromEntries(Object.entries(fields).map(([f, v]) => [f, { v, c: formatClock({ wall: time.now(), counter: 0, device: 'other' }) }]));
  const ids = async (db: Db) => (await db.all<{ id: string }>('SELECT id FROM records ORDER BY id')).map((r) => r.id);

  /** Two records this device synced, then an edit to each made offline and a record made offline. */
  async function deviceWithOldCopies() {
    time.set(NOW);
    const s = expiring(fakeSyncServer({ now: () => time.now() }));
    const db = await openTestDb();
    await transact(db, time, async (w) => {
      await w.create('task', { kind: 'inbox', title: 'Oil the hinges' }, 'gone');
      await w.create('task', { kind: 'inbox', title: 'Paint the fence' }, 'kept');
    });
    await runSync(db, s.send);
    await transact(db, time, async (w) => {
      await w.set('task', 'gone', { title: 'Oil the gate hinges' });
      await w.set('task', 'kept', { title: 'Paint the whole fence' });
      await w.create('task', { kind: 'inbox', title: 'Buy brushes' }, 'made');
    });
    // Meanwhile another device deletes one, with an expiry an hour on.
    await s.send({ cursor: s.counter, changes: [{ type: 'task', id: 'gone', fields: theirs({ deleted_at: at(time.now()), expires_at: at(time.now() + 3_600_000) }) }] });
    s.requests.length = 0;
    return { s, db };
  }

  it('resets a device behind the mark: drops its old copy and that edit, keeps the rest, then sends', async () => {
    const { s, db } = await deviceWithOldCopies();
    time.set(NOW + 2 * 3_600_000);
    s.remove('gone');

    await runSync(db, s.send);

    expect(s.requests.map((r) => [r.cursor, r.changes.length, r.expiry_reset ?? false])).toEqual([
      [2, 3, true],
      [0, 0, false],
      // The pull from 0 ends at the counter, past the removed record.
      [3, 2, true],
    ]);
    expect(await ids(db)).toEqual(['kept', 'made']);
    expect(await outbox(db)).toEqual([]);
    expect(s.values()).toMatchObject({ kept: { title: 'Paint the whole fence' }, made: { title: 'Buy brushes' } });
    expect(s.values().gone).toBeUndefined();
  });

  it('resets a device whose pull left out an expired record it had only an old copy of', async () => {
    const { s, db } = await deviceWithOldCopies();
    // Expired, and not yet removed: the server leaves it out.
    time.set(NOW + 2 * 3_600_000);

    await runSync(db, s.send);

    expect(s.requests.map((r) => r.expiry_reset ?? false)).toEqual([true, false, true]);
    expect(await ids(db)).toEqual(['kept', 'made']);
    expect(s.values().gone).toMatchObject({ title: 'Oil the hinges', deleted_at: expect.any(String) });
  });

  it("carries on from where a first pull is when a reset comes, since nothing here is an old copy", async () => {
    time.set(NOW);
    const s = fakeSyncServer({ now: () => time.now(), pageSize: 2 });
    for (let i = 0; i < 5; i++) await s.send({ cursor: s.counter, changes: [{ type: 'task', id: `t${i}`, fields: theirs({ kind: 'inbox', title: `Task ${i}` }) }] });
    await s.send({ cursor: s.counter, changes: [{ type: 'task', id: 't3', fields: theirs({ expires_at: at(time.now() + 1000) }) }] });
    time.set(NOW + 3_600_000);
    s.requests.length = 0;
    const db = await openTestDb();

    await runSync(db, s.send);

    expect(s.requests.map((r) => [r.cursor, r.expiry_reset ?? false])).toEqual([
      [0, true],
      [2, true],
      // The page that left out the expired record was answered with a reset, and the pull carried on from there.
      [5, true],
      [5, false],
      [6, true],
    ]);
    expect(await ids(db)).toEqual(['t0', 't1', 't2', 't4']);
    expect(await cursorOf(db)).toBe('6');
  });

  it("keeps its cursor until a reset's pull has finished, so a failure starts it again", async () => {
    const { s, db } = await deviceWithOldCopies();
    time.set(NOW + 2 * 3_600_000);
    s.remove('gone');
    let calls = 0;
    const failing = async (request: Parameters<typeof s.send>[0]) => {
      if (++calls === 2) throw new SyncError('offline');
      return s.send(request);
    };
    await expect(runSync(db, failing)).rejects.toMatchObject({ code: 'offline' });
    expect(await cursorOf(db)).toBe('2');
    expect(await ids(db)).toEqual(['gone', 'kept', 'made']);
    await runSync(db, s.send);
    expect(await ids(db)).toEqual(['kept', 'made']);
  });

  it("keeps what every page of a reset's pull brought, dropping only what the server no longer has", async () => {
    time.set(NOW);
    const s = fakeSyncServer({ now: () => time.now(), pageSize: 2 });
    const db = await openTestDb();
    await transact(db, time, async (w) => {
      for (let i = 0; i < 5; i++) await w.create('task', { kind: 'inbox', title: `Task ${i}` }, `t${i}`);
      await w.create('task', { kind: 'inbox', title: 'Oil the hinges' }, 'gone');
    });
    await runSync(db, s.send);
    await s.send({ cursor: s.counter, changes: [{ type: 'task', id: 'gone', fields: theirs({ deleted_at: at(time.now()), expires_at: at(time.now() + 1000) }) }] });
    time.set(NOW + 3_600_000);
    s.remove('gone');
    s.requests.length = 0;

    await runSync(db, s.send);

    // The pull after the reset starts from 0 and takes three pages of two, then the device sends from the counter.
    expect(s.requests.map((r) => [r.cursor, r.expiry_reset ?? false])).toEqual([
      [6, true],
      [0, false],
      [3, false],
      [5, false],
      [7, true],
    ]);
    // A reset finished after its first page would take the tasks on the later pages for expired ones.
    expect(await ids(db)).toEqual(['t0', 't1', 't2', 't3', 't4']);
    expect(await cursorOf(db)).toBe('7');
  });

  it('treats a reset answering a pull sent without expiry_reset as a failure', async () => {
    const { s, db } = await deviceWithOldCopies();
    s.remove('gone');
    const send = vi.fn(async () => ({ cursor: 0, more: false, changes: [], reset: 'expired' }));
    await expect(runSync(db, send)).rejects.toMatchObject({ code: 'error' });
    expect(send).toHaveBeenCalledTimes(2);
    expect(await cursorOf(db)).toBe('2');
  });

  it("sends a record's expiry with any change to it, as it stands", async () => {
    time.set(NOW);
    const s = fakeSyncServer({ now: () => time.now() });
    const db = await openTestDb();
    const id = await transact(db, time, (w) => w.create('task', { kind: 'one_off', title: 'x' }));
    await applyRemote(db, [{ type: 'task', id, fields: theirs({ expires_at: '2031-01-01T00:00:00Z' }) }]);
    await runSync(db, s.send);
    expect(s.requests[0]!.changes[0]!.fields.expires_at).toEqual({ v: '2031-01-01T00:00:00Z', c: expect.stringContaining('-other') });
  });
});
