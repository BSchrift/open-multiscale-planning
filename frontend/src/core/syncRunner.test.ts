import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fixedClock, formatClock, parseClock } from './clock';
import { getMeta, META, refreshStatistics, setMeta } from './db';
import type { Db } from './db';
import { applyRemote, CALENDAR_ID, getRecord, transact } from './records';
import { configureRetention } from './retention';
import { parsePeriod } from '../../../config/retention';
import { SyncError, syncStatus } from './sync';
import type { SyncSend } from './sync';
import { fakeSyncServer } from './sync-testing';
import { createSyncRunner, startAppSync } from './syncRunner';
import type { Reports } from './telemetry';
import { createDiagnosticLog, watchErrors } from './diagnosticLog';
import { perf } from './perf';
import { memoryLifecycle, memoryWidgets } from '../platform/memory';
import { openTestDb } from '../platform/node-sqlite';
import { createTestPlatform } from '../platform/testing';

const NOW = '2026-11-02T15:00:00Z';
const SECOND = 1000;
const MINUTE = 60 * SECOND;

async function setup(sendImpl?: SyncSend, more: Partial<Parameters<typeof createSyncRunner>[0]> = {}) {
  const db = await openTestDb();
  const clock = fixedClock(NOW);
  const lifecycle = memoryLifecycle();
  const server = fakeSyncServer({ now: () => clock.now() });
  const send = vi.fn<SyncSend>(sendImpl ?? ((req) => server.send(req)));
  const runner = createSyncRunner({ db, clock, lifecycle, send, ...more });
  return { db, clock, lifecycle, server, send, runner };
}

const flush = () => vi.advanceTimersByTimeAsync(0);
const outboxCount = async (db: Db) => (await db.all('SELECT 1 FROM outbox')).length;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
});
afterEach(() => {
  vi.useRealTimers();
});

/** Rows of planner statistics on the records table, 0 before any. */
async function statistics(db: Db): Promise<number> {
  if (!(await db.get("SELECT 1 FROM sqlite_schema WHERE name = 'sqlite_stat1'"))) return 0;
  return (await db.all("SELECT 1 FROM sqlite_stat1 WHERE tbl = 'records'")).length;
}

/** How many records the planner statistics say there are, 0 before any. */
async function statisticsRows(db: Db): Promise<number> {
  if (!(await statistics(db))) return 0;
  const row = await db.get<{ stat: string }>("SELECT stat FROM sqlite_stat1 WHERE tbl = 'records' AND idx = 'records_by_type'");
  return Number(row?.stat.split(' ')[0] ?? 0);
}

describe('the planner statistics', () => {
  const tasks = (n: number) => Array.from({ length: n }, (_, i) => ({ type: 'task', id: `task-${i}`, fields: { kind: { v: 'inbox', c: `1793541600000-000000-other` }, title: { v: `Task ${i}`, c: `1793541600000-000000-other` } } }));

  // As another device sends them, 99 to a request.
  const seed = async (t: Awaited<ReturnType<typeof setup>>, changes: ReturnType<typeof tasks>) => {
    for (let i = 0; i < changes.length; i += 99) await t.server.send({ cursor: 0, changes: changes.slice(i, i + 99) });
  };

  it('are made after a sync that brought down a large history, as a launch would make them', async () => {
    const t = await setup();
    await seed(t, tasks(1200));
    expect(await statistics(t.db)).toBe(0);
    await t.runner.syncNow();
    expect(await getMeta(t.db, META.cursor)).not.toBe('0');
    expect(await statistics(t.db)).toBeGreaterThan(0);
  });

  it('are made again as a first sync lands its pages, so screens that read meanwhile use indexes', async () => {
    // A device past first-run setup has a few records, and the launch made statistics of them. Planned by those, Today's
    // queue on a long history read every open task again for each answer: seconds in the browser by the middle of the
    // pull, and every page waited for it (e2e/stack/history-journey.spec.ts).
    let asked: number | undefined;
    const t = await setup(async (req) => {
      asked = await statisticsRows(t.db);
      return t.server.send(req);
    });
    await applyRemote(t.db, tasks(30).map((c) => ({ ...c, id: `setup-${c.id}` })));
    await refreshStatistics(t.db);
    expect(await statisticsRows(t.db)).toBe(30);
    await seed(t, tasks(1200));
    await t.runner.syncNow();
    // Pages of 500: the last was asked for once the first had landed.
    expect(asked).toBeGreaterThanOrEqual(530);
  });

  it('are left alone after an ordinary sync', async () => {
    const t = await setup();
    await seed(t, tasks(20));
    await t.runner.syncNow();
    expect(await getMeta(t.db, META.cursor)).not.toBe('0');
    expect(await statistics(t.db)).toBe(0);
  });
});

describe('when it syncs', () => {
  it('at launch', async () => {
    const t = await setup();
    t.runner.start();
    await flush();
    expect(t.send).toHaveBeenCalledTimes(1);
    t.runner.stop();
  });

  it('on returning to the foreground', async () => {
    const t = await setup();
    t.runner.start();
    await flush();
    t.lifecycle.foreground();
    await flush();
    expect(t.send).toHaveBeenCalledTimes(2);
    t.runner.stop();
  });

  it('on coming back online', async () => {
    const t = await setup();
    const online = memoryLifecycle();
    const runner = createSyncRunner({ db: t.db, clock: t.clock, lifecycle: t.lifecycle, onOnline: online.onForeground, send: t.send });
    runner.start();
    await flush();
    online.foreground();
    await flush();
    expect(t.send).toHaveBeenCalledTimes(2);
    runner.stop();
    online.foreground();
    await flush();
    expect(t.send).toHaveBeenCalledTimes(2);
  });

  it('2 seconds after the last edit', async () => {
    const t = await setup();
    t.runner.start();
    await flush();
    t.send.mockClear();

    await transact(t.db, t.clock, (w) => w.create('task', { kind: 'inbox', title: 'Write the report' }));
    await vi.advanceTimersByTimeAsync(1999);
    expect(t.send).not.toHaveBeenCalled();
    await transact(t.db, t.clock, (w) => w.create('task', { kind: 'inbox', title: 'Paint the fence' }));
    await vi.advanceTimersByTimeAsync(1999);
    expect(t.send).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(t.send).toHaveBeenCalledTimes(1);
    expect(t.send.mock.calls[0]![0].changes).toHaveLength(2);
    t.runner.stop();
  });

  it('10 seconds after the first edit it has not sent, while edits keep coming less than 2 seconds apart', async () => {
    const t = await setup();
    t.runner.start();
    await flush();
    t.send.mockClear();

    // An edit a second, as processing the Inbox or dragging the estimate slider makes them.
    const edit = (n: number) => transact(t.db, t.clock, (w) => w.create('task', { kind: 'inbox', title: `Task ${n}` }));
    await edit(0);
    for (let n = 1; n < 10; n++) {
      await vi.advanceTimersByTimeAsync(SECOND);
      await edit(n);
    }
    await vi.advanceTimersByTimeAsync(SECOND - 1);
    expect(t.send).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(t.send).toHaveBeenCalledTimes(1);
    expect(t.send.mock.calls[0]![0].changes).toHaveLength(10);

    // The next 10 seconds start from the first edit after that sync.
    for (let n = 10; n < 20; n++) {
      await vi.advanceTimersByTimeAsync(SECOND);
      await edit(n);
    }
    await vi.advanceTimersByTimeAsync(SECOND - 1);
    expect(t.send).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(t.send).toHaveBeenCalledTimes(2);
    expect(t.send.mock.calls[1]![0].changes).toHaveLength(10);

    // Once they stop, the last goes 2 seconds after it, as always.
    await edit(20);
    await vi.advanceTimersByTimeAsync(2 * SECOND - 1);
    expect(t.send).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(t.send).toHaveBeenCalledTimes(3);
    expect(t.send.mock.calls[2]![0].changes).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(10 * SECOND);
    expect(t.send).toHaveBeenCalledTimes(3);
    t.runner.stop();
  });

  it('not again for an edit a sync since has already sent', async () => {
    const t = await setup();
    t.runner.start();
    await flush();
    t.send.mockClear();

    await transact(t.db, t.clock, (w) => w.create('task', { kind: 'inbox', title: 'Write the report' }));
    await vi.advanceTimersByTimeAsync(500);
    // Sync now in Settings, or a return to the foreground, sends the edit before its 2 seconds are up.
    await t.runner.syncNow();
    expect(t.send).toHaveBeenCalledTimes(1);
    expect(t.send.mock.calls[0]![0].changes).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(10 * SECOND);
    expect(t.send).toHaveBeenCalledTimes(1);
    t.runner.stop();
  });

  it('for an edit made while a sync was under way', async () => {
    let release = () => {};
    const t = await setup();
    t.runner.start();
    await flush();
    t.send.mockClear();
    t.send.mockImplementationOnce(async (req) => {
      await new Promise<void>((resolve) => (release = resolve));
      return t.server.send(req);
    });

    const running = t.runner.syncNow();
    await flush();
    await transact(t.db, t.clock, (w) => w.create('task', { kind: 'inbox', title: 'Paint the fence' }));
    release();
    await running;
    expect(t.send).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(2 * SECOND);
    expect(t.send).toHaveBeenCalledTimes(2);
    expect(t.send.mock.calls[1]![0].changes).toHaveLength(1);
    t.runner.stop();
  });

  it('on the computer waking from sleep or its screen unlocking', async () => {
    const t = await setup();
    const wake = memoryLifecycle();
    const runner = createSyncRunner({ db: t.db, clock: t.clock, lifecycle: t.lifecycle, onWake: wake.onForeground, send: t.send });
    runner.start();
    await flush();
    wake.foreground();
    await flush();
    expect(t.send).toHaveBeenCalledTimes(2);
    runner.stop();
    wake.foreground();
    await flush();
    expect(t.send).toHaveBeenCalledTimes(2);
  });

  it('not because of changes that came from a sync', async () => {
    const t = await setup();
    t.runner.start();
    await flush();
    t.send.mockClear();
    t.db.notifyChanged({ source: 'remote' });
    await vi.advanceTimersByTimeAsync(10 * SECOND);
    expect(t.send).not.toHaveBeenCalled();
    t.runner.stop();
  });

  it('every 5 minutes while open', async () => {
    const t = await setup();
    t.runner.start();
    await flush();
    t.send.mockClear();
    await vi.advanceTimersByTimeAsync(5 * MINUTE - 1);
    expect(t.send).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(t.send).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(5 * MINUTE);
    expect(t.send).toHaveBeenCalledTimes(2);
    t.runner.stop();
  });

  it('never after stop', async () => {
    const t = await setup();
    t.runner.start();
    await flush();
    await transact(t.db, t.clock, (w) => w.create('task', { kind: 'inbox', title: 'Paint the fence' }));
    t.runner.stop();
    t.send.mockClear();
    t.lifecycle.foreground();
    await transact(t.db, t.clock, (w) => w.create('task', { kind: 'inbox', title: 'Paint the gate' }));
    await vi.advanceTimersByTimeAsync(10 * MINUTE);
    expect(t.send).not.toHaveBeenCalled();
  });

  it('runs one sync at a time, and once more for anything asked during it', async () => {
    let release = () => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    const t = await setup();
    t.send.mockImplementationOnce(async (req) => {
      await gate;
      return t.server.send(req);
    });
    const first = t.runner.syncNow();
    await flush();
    const second = t.runner.syncNow();
    const third = t.runner.syncNow();
    await flush();
    expect(t.send).toHaveBeenCalledTimes(1);
    release();
    await Promise.all([first, second, third]);
    expect(t.send).toHaveBeenCalledTimes(2);
  });

  it('says whether a sync is under way, and calls back when that changes, so Settings can say so', async () => {
    let release = () => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    const t = await setup();
    t.send.mockImplementationOnce(async (req) => {
      await gate;
      return t.server.send(req);
    });
    const seen: boolean[] = [];
    const stop = t.runner.onSyncing(() => seen.push(t.runner.syncing()));
    expect(t.runner.syncing()).toBe(false);
    const sync = t.runner.syncNow();
    expect(t.runner.syncing()).toBe(true);
    release();
    await sync;
    expect(t.runner.syncing()).toBe(false);
    expect(seen).toEqual([true, false]);
    stop();
    await t.runner.syncNow();
    expect(seen).toEqual([true, false]);
  });

  it('says when the sync under way has finished or failed, without starting one', async () => {
    let release = () => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    const t = await setup(async () => {
      await gate;
      throw new SyncError('offline');
    });
    await t.runner.settled();
    expect(t.send).not.toHaveBeenCalled();
    t.runner.start();
    let settled = false;
    void t.runner.settled().then(() => (settled = true));
    await flush();
    expect(settled).toBe(false);
    release();
    await vi.waitFor(() => expect(settled).toBe(true));
    expect(t.send).toHaveBeenCalledTimes(1);
    t.runner.stop();
  });
});

describe('after a rate limit', () => {
  const limitedFor = (ms: number) => new SyncError('error', null, Date.parse(NOW) + ms);

  it('syncs again by itself when the limit ends, keeping the outbox until then', async () => {
    let limited = true;
    const t = await setup(async (req) => {
      if (limited) throw limitedFor(90 * SECOND);
      return t.server.send(req);
    });
    await transact(t.db, t.clock, (w) => w.create('task', { kind: 'inbox', title: 'Call the bank' }));
    t.runner.start();
    await flush();
    expect(t.send).toHaveBeenCalledTimes(1);
    expect((await syncStatus(t.db)).lastError).toBe('error');
    limited = false;
    await vi.advanceTimersByTimeAsync(90 * SECOND - 1);
    expect(t.send).toHaveBeenCalledTimes(1);
    expect(await outboxCount(t.db)).toBe(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(t.send).toHaveBeenCalledTimes(2);
    expect(await outboxCount(t.db)).toBe(0);
    expect(await syncStatus(t.db)).toEqual({ lastSyncAt: NOW, lastError: null });
    t.runner.stop();
  });

  it('a sync that fails again before then waits for the later time only', async () => {
    const t = await setup(async () => {
      throw limitedFor(t.send.mock.calls.length === 1 ? 60 * SECOND : 90 * SECOND);
    });
    t.runner.start();
    await flush();
    t.lifecycle.foreground();
    await flush();
    expect(t.send).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(90 * SECOND - 1);
    expect(t.send).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(t.send).toHaveBeenCalledTimes(3);
    t.runner.stop();
  });

  it('not once stopped', async () => {
    const t = await setup(async () => {
      throw limitedFor(90 * SECOND);
    });
    t.runner.start();
    await flush();
    t.runner.stop();
    await vi.advanceTimersByTimeAsync(10 * MINUTE);
    expect(t.send).toHaveBeenCalledTimes(1);
  });

  it('without a time to wait for, waits for the next edit, return or 5 minutes, as any failure does', async () => {
    const t = await setup(async () => {
      throw new SyncError('error');
    });
    t.runner.start();
    await flush();
    await vi.advanceTimersByTimeAsync(5 * MINUTE - 1);
    expect(t.send).toHaveBeenCalledTimes(1);
    t.runner.stop();
  });
});

// The sync KPIs in docs/performance.md.
describe('what it measures', () => {
  const measures = (name: string) => performance.getEntriesByType('measure').filter((m) => m.name === name);
  beforeEach(() => {
    performance.clearMeasures();
    perf.reset();
  });

  it('a push: sync.send from its request to the reply, and sync.push from the first edit it carries', async () => {
    const t = await setup();
    t.runner.start();
    await flush();
    performance.clearMeasures();
    const before = performance.now();
    await transact(t.db, t.clock, (w) => w.create('task', { kind: 'inbox', title: 'Write the report' }));
    await transact(t.db, t.clock, (w) => w.create('task', { kind: 'inbox', title: 'Paint the fence' }));
    await vi.advanceTimersByTimeAsync(2 * SECOND);
    expect(measures('sync.send')).toHaveLength(1);
    expect(measures('sync.push')).toHaveLength(1);
    expect(measures('sync.push')[0]!.startTime).toBeGreaterThanOrEqual(before);
    expect(measures('sync.push')[0]!.startTime).toBeLessThan(measures('sync.send')[0]!.startTime);
    t.runner.stop();
  });

  it('a push that fails keeps its first edit for the next try, and times no send', async () => {
    const t = await setup();
    await t.runner.syncNow();
    const before = performance.now();
    await transact(t.db, t.clock, (w) => w.create('task', { kind: 'inbox', title: 'Write the report' }));
    t.send.mockRejectedValueOnce(new SyncError('offline'));
    perf.start('sync.push', before);
    await t.runner.syncNow();
    expect(measures('sync.send')).toHaveLength(0);
    expect(perf.pending('sync.push')).toBe(before);
    await t.runner.syncNow();
    expect(measures('sync.push').map((m) => m.startTime)).toEqual([before]);
  });

  it('sync.pull waits for the screens only when a sync brought changes', async () => {
    const t = await setup();
    await t.runner.syncNow();
    expect(perf.pending('sync.pull')).toBeUndefined();
    const other = await openTestDb();
    await transact(other, t.clock, (w) => w.create('task', { kind: 'inbox', title: 'From the phone' }));
    await createSyncRunner({ db: other, clock: t.clock, lifecycle: memoryLifecycle(), send: (req) => t.server.send(req) }).syncNow();
    await t.runner.syncNow();
    expect(perf.pending('sync.pull')).toBeDefined();
  });
});

describe("a note's leftover attachments", () => {
  it('are swept after a sync that pulled to the end, and never at launch or after one that failed', async () => {
    const t = await setup();
    const by = (iso: string) => `${Date.parse(iso)}-000000-other`;
    // Pulled from another device: a note deleted there, and a photo added to it offline before.
    await applyRemote(t.db, [
      { type: 'memo', id: 'note:a', fields: { title: { v: 'Hall paint', c: by(NOW) }, deleted_at: { v: NOW, c: by(NOW) } } },
      { type: 'attachment', id: 'photo', fields: { memo_id: { v: 'note:a', c: by('2026-11-02T14:00:00Z') }, kind: { v: 'photo', c: by('2026-11-02T14:00:00Z') } } },
    ]);
    t.send.mockRejectedValueOnce(new SyncError('offline'));
    await t.runner.syncNow();
    expect((await getRecord(t.db, 'attachment', 'photo'))!.deleted_at ?? null).toBeNull();
    await t.runner.syncNow();
    expect((await getRecord(t.db, 'attachment', 'photo'))!.deleted_at).toBe(NOW);
  });
});

describe('picked tag colours', () => {
  afterEach(() => configureRetention(null));

  // Retention: a colour goes with its tag, so none outlives every task and note with that tag.
  it('go after the sync whose expiry pass removed the last item with their tag, and never at launch or after a sync that failed', async () => {
    configureRetention({ scheduling: parsePeriod('P2Y'), closed: parsePeriod('P5Y'), deleted: parsePeriod('P30D') });
    const t = await setup();
    await transact(t.db, t.clock, async (w) => {
      await w.create('task', { kind: 'one_off', title: 'Old errand', done_at: '2020-06-01T10:00:00Z', tags: ['town'] }, 'old');
      await w.create('memo', { title: 'Bus times', deleted_at: '2026-10-25T10:00:00Z', tags: ['bus'] }, 'note:bus');
      await w.create('task', { kind: 'inbox', title: 'Post office', tags: ['errands'] }, 'open');
      await w.create('settings', { tag_colours: { town: 'teal', bus: 'blue', errands: 'pink' } }, 'settings');
    });
    const colours = async () => (await getRecord(t.db, 'settings', 'settings'))?.tag_colours;
    t.send.mockRejectedValueOnce(new SyncError('offline'));
    await t.runner.syncNow();
    // The launch's expiry pass removed the closed task, but a pull could still bring another item with its tag.
    expect(await getRecord(t.db, 'task', 'old')).toBeUndefined();
    expect(await colours()).toEqual({ town: 'teal', bus: 'blue', errands: 'pink' });
    await t.runner.syncNow();
    // A deleted note still counts until it expires.
    expect(await colours()).toEqual({ bus: 'blue', errands: 'pink' });
  });
});

describe('list entries past the scheduling period', () => {
  afterEach(() => configureRetention(null));

  // Retention: a project's slip log and the pinned stretches lose them though no one writes the record again.
  it('go after a sync that pulled to the end, and never at launch or after a sync that failed', async () => {
    const t = await setup();
    // Written before retention, so the write trimmed nothing.
    await transact(t.db, t.clock, (w) =>
      w.create('project', { title: 'Shed', state: 'active', start: '2024-01-01', end: '2027-06-01', slip_log: [{ at: '2024-02-01T00:00:00Z', kind: 'move', text: 'Moved.' }] }, 'shed'),
    );
    configureRetention({ scheduling: parsePeriod('P2Y'), closed: parsePeriod('P5Y'), deleted: parsePeriod('P30D') });
    t.send.mockRejectedValueOnce(new SyncError('offline'));
    await t.runner.syncNow();
    expect((await getRecord(t.db, 'project', 'shed'))!.slip_log).toHaveLength(1);
    await t.runner.syncNow();
    expect((await getRecord(t.db, 'project', 'shed'))!.slip_log).toEqual([]);
  });
});

describe('what Settings shows', () => {
  it('records the last sync time on success and clears any old error', async () => {
    const t = await setup();
    t.send.mockRejectedValueOnce(new SyncError('offline'));
    await t.runner.syncNow();
    expect(await syncStatus(t.db)).toEqual({ lastSyncAt: null, lastError: 'offline' });
    await t.runner.syncNow();
    expect(await syncStatus(t.db)).toEqual({ lastSyncAt: NOW, lastError: null });
  });

  it('keeps the last good time through a failure', async () => {
    const t = await setup();
    await t.runner.syncNow();
    t.clock.set('2026-11-02T16:00:00Z');
    t.send.mockRejectedValueOnce(new SyncError('clock_ahead'));
    await t.runner.syncNow();
    expect(await syncStatus(t.db)).toEqual({ lastSyncAt: NOW, lastError: 'clock_ahead' });
  });

  it('tells screens when the status changes, without counting as an edit', async () => {
    const t = await setup();
    const seen: string[] = [];
    t.db.subscribe((change) => seen.push(change.source));
    await t.runner.syncNow();
    expect(seen).toEqual(['status']);
  });

  it('records an unexpected failure as a general error, and never rejects', async () => {
    const t = await setup();
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    t.send.mockRejectedValueOnce(new Error('something odd'));
    await expect(t.runner.syncNow()).resolves.toBeUndefined();
    expect((await syncStatus(t.db)).lastError).toBe('error');
    expect(log).toHaveBeenCalled();
    log.mockRestore();
  });
});

describe('what the diagnostic log keeps', () => {
  it('each sync and how it ended: what it brought, or why it failed, with an unexpected failure’s stack', async () => {
    const db = await openTestDb();
    const clock = fixedClock(NOW);
    const server = fakeSyncServer({ now: () => clock.now() });
    const log = createDiagnosticLog({ store: null, now: () => clock.now() });
    const send = vi.fn<SyncSend>((req) => server.send(req));
    const runner = createSyncRunner({ db, clock, lifecycle: memoryLifecycle(), send, log });
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const stop = watchErrors(log, new EventTarget(), console);
    const c = `${Date.parse(NOW) - MINUTE}-000000-other`;
    await server.send({ cursor: 0, changes: [{ type: 'task', id: 't1', fields: { kind: { v: 'inbox', c }, title: { v: 'Buy milk', c } } }] });
    await runner.syncNow();
    await runner.syncNow();
    send.mockRejectedValueOnce(new SyncError('offline'));
    await runner.syncNow();
    const odd = new TypeError('x is undefined');
    send.mockRejectedValueOnce(odd);
    await runner.syncNow();
    stop();
    quiet.mockRestore();
    expect(log.entries().map(({ level, source, message, stack }) => ({ level, source, message, ...(stack ? { stack } : {}) }))).toEqual([
      { level: 'info', source: 'sync', message: 'Synced, 1 change pulled' },
      { level: 'info', source: 'sync', message: 'Synced, nothing new' },
      { level: 'warn', source: 'sync', message: 'Sync failed: offline' },
      { level: 'error', source: 'console', message: 'Sync failed: TypeError: x is undefined', stack: odd.stack },
    ]);
    expect(JSON.stringify(log.entries())).not.toContain('milk');
  });
});

describe('a refused clock', () => {
  const DAY = 24 * 60 * MINUTE;

  /** This device's time is a year ahead of the server's, for its writes and its syncs alike. */
  async function ahead() {
    const db = await openTestDb();
    const clock = fixedClock(Date.parse(NOW) + 365 * DAY);
    const server = fakeSyncServer({ now: () => Date.parse(NOW) });
    const runner = createSyncRunner({ db, clock, lifecycle: memoryLifecycle(), send: (req) => server.send(req) });
    return { db, clock, server, runner };
  }

  it('keeps the outbox and shows the error', async () => {
    const t = await ahead();
    await transact(t.db, t.clock, (w) => w.create('task', { kind: 'inbox', title: 'Too far ahead' }));
    await t.runner.syncNow();
    expect((await syncStatus(t.db)).lastError).toBe('clock_ahead');
    expect(await outboxCount(t.db)).toBe(2);
  });

  it('once the time is set right, sends what was written while it was ahead, and what was written since', async () => {
    const t = await ahead();
    const early = await transact(t.db, t.clock, (w) => w.create('task', { kind: 'inbox', title: 'Written a year ahead' }));
    await t.runner.syncNow();
    t.clock.set(NOW);
    const later = await transact(t.db, t.clock, (w) => w.create('task', { kind: 'inbox', title: 'Written after the fix' }));
    await t.runner.syncNow();

    expect((await syncStatus(t.db)).lastError).toBeNull();
    expect(t.server.record(early)!.title!.v).toBe('Written a year ahead');
    expect(t.server.record(later)!.title!.v).toBe('Written after the fix');
    expect(await outboxCount(t.db)).toBe(0);
    const clocks = await t.db.all<{ clocks: string }>('SELECT clocks FROM records');
    const walls = clocks.flatMap((r) => Object.values(JSON.parse(r.clocks) as Record<string, string>)).map((c) => parseClock(c).wall);
    expect(Math.max(...walls, parseClock((await getMeta(t.db, META.clock))!).wall)).toBeLessThanOrEqual(Date.parse(NOW) + DAY);
  });

  it('a device whose time is days behind still edits after what it has seen, so its edit wins', async () => {
    const db = await openTestDb();
    const clock = fixedClock(Date.parse(NOW) - 3 * DAY);
    const server = fakeSyncServer({ now: () => Date.parse(NOW) });
    const runner = createSyncRunner({ db, clock, lifecycle: memoryLifecycle(), send: (req) => server.send(req) });
    const other = `${Date.parse(NOW) - MINUTE}-000000-other`;
    await server.send({ cursor: 0, changes: [{ type: 'task', id: 'shared', fields: { kind: { v: 'inbox', c: other }, title: { v: 'Paint the fence', c: other } } }] });
    await runner.syncNow();
    await transact(db, clock, (w) => w.set('task', 'shared', { title: 'Paint the gate' }));
    await runner.syncNow();
    expect((await syncStatus(db)).lastError).toBeNull();
    expect(server.record('shared')!.title!.v).toBe('Paint the gate');
  });
});

describe('startAppSync', () => {
  const API = 'https://api.example.test';
  const AUTH = 'https://auth.example.test';

  async function app(before?: (platform: Awaited<ReturnType<typeof createTestPlatform>>) => Promise<void>) {
    const platform = await createTestPlatform();
    await before?.(platform);
    const clock = fixedClock(NOW);
    const server = fakeSyncServer({ now: () => clock.now() });
    let accessToken = 'access-1';
    let refreshAllowed = true;
    let apiRequests = 0;
    const fetchFn = vi.fn(async (url: string, init: RequestInit) => {
      if (url === `${AUTH}/oauth2/token`) {
        if (new URLSearchParams(init.body as string).get('grant_type') === 'refresh_token' && !refreshAllowed) {
          return new Response(JSON.stringify({ error: 'invalid_grant' }), { status: 400 });
        }
        return new Response(JSON.stringify({ access_token: accessToken, refresh_token: 'refresh-1', expires_in: 3600 }));
      }
      apiRequests++;
      const authorized = (init.headers as Record<string, string>).authorization === `Bearer ${accessToken}`;
      if (!authorized) return new Response('{}', { status: 401 });
      if (url === `${API}/calendar/connect`) return new Response(JSON.stringify({ url: 'https://consent.example.test/?state=s' }));
      if (url === `${API}/calendar/refresh` || url === `${API}/calendar/disconnect` || url === `${API}/calendar/finish`) return new Response(null, { status: 204 });
      try {
        return new Response(JSON.stringify(await server.send(JSON.parse(init.body as string))));
      } catch (err) {
        return new Response(JSON.stringify({ error: (err as SyncError).code }), { status: 400 });
      }
    });
    const sync = startAppSync(platform, clock, { env: 'local', apiUrl: API, authUrl: AUTH, authClientId: 'client-1' }, { fetch: fetchFn });
    const finishSignIn = async () => {
      await sync.signIn();
      const state = new URL(platform.opened.at(-1)!).searchParams.get('state');
      platform.openDeepLink(`${platform.signInRedirectUri}?code=c&state=${state}`);
      await vi.advanceTimersByTimeAsync(0);
    };
    return {
      platform,
      clock,
      server,
      sync,
      finishSignIn,
      fetchFn,
      apiRequests: () => apiRequests,
      rotateAccessToken: (next: string) => (accessToken = next),
      refuseRefresh: () => (refreshAllowed = false),
    };
  }

  it('before sign-in, makes no requests, and local work carries on', async () => {
    const t = await app();
    await flush();
    await transact(t.platform.db, t.clock, (w) => w.create('task', { kind: 'inbox', title: 'Paint the fence' }));
    await vi.advanceTimersByTimeAsync(10 * MINUTE);
    expect(t.fetchFn).not.toHaveBeenCalled();
    expect((await syncStatus(t.platform.db)).lastError).toBe('sign_in_expired');
    expect(await outboxCount(t.platform.db)).toBe(2);
    t.sync.stop();
  });

  it('signing in through the deep link syncs straight away and clears the prompt', async () => {
    const t = await app();
    await flush();
    const id = await transact(t.platform.db, t.clock, (w) => w.create('task', { kind: 'inbox', title: 'Paint the fence' }));
    await t.finishSignIn();
    expect(t.server.record(id)!.title!.v).toBe('Paint the fence');
    expect(await syncStatus(t.platform.db)).toEqual({ lastSyncAt: NOW, lastError: null });
    t.sync.stop();
  });

  // WebKit refuses a request started while a reload is under way, before the next page shows, and logs it as an error
  // the page can't catch: "Fetch API cannot load ... due to access control checks."
  it('starts no request once the page has begun to unload: the sync fails as offline, keeping the outbox, and syncs again if the page stays', async () => {
    const t = await app();
    await flush();
    await t.finishSignIn();
    const id = await transact(t.platform.db, t.clock, (w) => w.create('task', { kind: 'inbox', title: 'Paint the fence' }));
    const before = t.fetchFn.mock.calls.length;
    t.platform.lifecycle.leave();
    await t.sync.syncNow();
    expect(t.fetchFn).toHaveBeenCalledTimes(before);
    expect((await syncStatus(t.platform.db)).lastError).toBe('offline');
    expect(t.server.record(id)).toBeUndefined();
    expect(await outboxCount(t.platform.db)).toBe(2);
    // A page that stays, as when the link was a download, goes on syncing.
    await vi.advanceTimersByTimeAsync(10 * SECOND);
    await t.sync.syncNow();
    expect(t.server.record(id)!.title!.v).toBe('Paint the fence');
    expect((await syncStatus(t.platform.db)).lastError).toBeNull();
    t.sync.stop();
  });

  describe('telemetry whose module fails to load, as when a reload cancels it', () => {
    let fail!: () => void;
    let failed = false;
    beforeEach(() => {
      // A page's window, for telemetry to start in, with the events the runner listens to, such as online.
      vi.stubGlobal('window', new EventTarget());
      const failing = new Promise<void>((resolve) => (fail = resolve));
      failed = false;
      vi.doMock('./telemetry', async () => {
        await failing;
        failed = true;
        throw new TypeError('Importing a module script failed.');
      });
    });
    afterEach(() => {
      vi.doUnmock('./telemetry');
      vi.unstubAllGlobals();
    });
    const settle = async () => {
      await vi.waitFor(() => expect(failed).toBe(true));
      for (let i = 0; i < 10; i++) await new Promise((resolve) => setImmediate(resolve));
    };

    it('is reported, never left unhandled', async () => {
      const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
      const t = await app();
      fail();
      await settle();
      expect(log).toHaveBeenCalledWith('Telemetry did not start', expect.anything());
      log.mockRestore();
      t.sync.stop();
    });

    it('is quiet once the page has begun to unload', async () => {
      const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
      const t = await app();
      t.platform.lifecycle.leave();
      fail();
      await settle();
      expect(log).not.toHaveBeenCalled();
      log.mockRestore();
      t.sync.stop();
    });
  });

  it("sends telemetry with this build and this device named, as every request to the API is, and the app's own version", async () => {
    vi.stubGlobal('window', new EventTarget());
    let headers: (() => Promise<Record<string, string>>) | undefined;
    let app: (() => Promise<unknown>) | undefined;
    vi.doMock('./telemetry', () => ({
      startTelemetry: async (deps: { headers(): Promise<Record<string, string>>; app?(): Promise<unknown> }) => {
        ({ headers, app } = deps);
        return { stop: () => undefined };
      },
    }));
    try {
      const platform = await createTestPlatform();
      const clock = fixedClock(NOW);
      const tokens = { access_token: 'access-1', refresh_token: 'refresh-1', expires_in: 3600 };
      // The sign-in's tokens come only once telemetry has started, as in the app, where it starts before anyone signs in.
      // Left to timing, either could come first, and headers read too soon found no session.
      let answer!: () => void;
      const answered = new Promise<void>((resolve) => (answer = resolve));
      const fetchFn = vi.fn(async (url: string) => {
        if (url.startsWith(AUTH)) await answered;
        return new Response(JSON.stringify(tokens));
      });
      const sync = startAppSync({ ...platform, appVersion: async () => ({ version: '1.0', build: '7' }) }, clock, { env: 'local', apiUrl: API, authUrl: AUTH, authClientId: 'client-1', release: 512 }, { fetch: fetchFn });
      await sync.signIn();
      const state = new URL(platform.opened.at(-1)!).searchParams.get('state');
      platform.openDeepLink(`${platform.signInRedirectUri}?code=c&state=${state}`);
      await vi.waitFor(() => expect(headers).toBeDefined());
      answer();
      // The sync that follows the sign-in asks the API only once its tokens are kept.
      await vi.waitFor(() => expect(fetchFn).toHaveBeenCalledWith(expect.stringContaining(API), expect.anything()));
      expect(await headers!()).toEqual({
        authorization: 'Bearer access-1',
        'x-multiscale-build': '512',
        'x-multiscale-device': await getMeta(platform.db, META.deviceId),
      });
      expect(await app!()).toEqual({ version: '1.0', build: '7' });
      sync.stop();
    } finally {
      vi.doUnmock('./telemetry');
      vi.unstubAllGlobals();
    }
  });

  describe('the Diagnostics switch', () => {
    type Started = { headers(): Promise<Record<string, string>>; resource: Record<string, unknown>; fresh?: boolean; since?: string; stop: ReturnType<typeof vi.fn> };
    const started: Started[] = [];
    beforeEach(() => {
      started.length = 0;
      vi.stubGlobal('window', new EventTarget());
      vi.doMock('./telemetry', () => ({
        startTelemetry: async (deps: Omit<Started, 'stop'>) => {
          const run = { ...deps, stop: vi.fn() };
          started.push(run);
          return run;
        },
      }));
    });
    afterEach(() => {
      vi.doUnmock('./telemetry');
      vi.unstubAllGlobals();
    });

    async function signedIn(reports?: Reports) {
      const platform = await createTestPlatform();
      const fetchFn = vi.fn(async () => new Response(JSON.stringify({ access_token: 'access-1', refresh_token: 'refresh-1', expires_in: 3600 })));
      const sync = startAppSync(platform, fixedClock(NOW), { env: 'local', apiUrl: API, authUrl: AUTH, authClientId: 'client-1' }, { fetch: fetchFn, ...(reports ? { reports } : {}) });
      await sync.signIn();
      const state = new URL(platform.opened.at(-1)!).searchParams.get('state');
      platform.openDeepLink(`${platform.signInRedirectUri}?code=c&state=${state}`);
      await vi.advanceTimersByTimeAsync(0);
      return sync;
    }

    it('off when the app opens, starts no reports until it is turned on', async () => {
      const sync = await signedIn({ on: false });
      await vi.dynamicImportSettled();
      expect(started).toEqual([]);
      sync.setReports({ on: true, since: '2026-11-04' });
      await vi.waitFor(() => expect(started).toHaveLength(1));
      expect(started[0]).toMatchObject({ fresh: true, since: '2026-11-04' });
      sync.stop();
    });

    it('turned off, stops and drops what waits to be sent; turned on, starts a new run', async () => {
      const sync = await signedIn();
      await vi.waitFor(() => expect(started).toHaveLength(1));
      expect(started[0]!.fresh).toBeFalsy();
      await vi.waitFor(async () => expect(await started[0]!.headers()).toMatchObject({ authorization: 'Bearer access-1' }));
      sync.setReports({ on: false });
      expect(started[0]!.stop).toHaveBeenCalledOnce();
      // What was queued goes to the exporter as it stops, which sends nothing when its headers throw.
      await expect(started[0]!.headers()).rejects.toThrow();
      sync.setReports({ on: true, since: '2026-11-04' });
      await vi.waitFor(() => expect(started).toHaveLength(2));
      expect(await started[1]!.headers()).toMatchObject({ authorization: 'Bearer access-1' });
      await expect(started[0]!.headers()).rejects.toThrow();
      expect(started[1]!.resource['session.id']).not.toBe(started[0]!.resource['session.id']);
      sync.stop();
      expect(started[1]!.stop).toHaveBeenCalledOnce();
    });

    it('tells native code to keep crashes only while they are on, whenever they are turned off', async () => {
      const platform = await createTestPlatform();
      const kept: boolean[] = [];
      const crashes = { waiting: async () => [], sent: async () => undefined, keep: async (on: boolean) => void kept.push(on) };
      const start = (reports?: Reports) =>
        startAppSync({ ...platform, crashes }, fixedClock(NOW), { env: 'local', apiUrl: API, authUrl: AUTH, authClientId: 'client-1' }, { ...(reports ? { reports } : {}) });
      const off = start({ on: false });
      expect(kept).toEqual([false]);
      off.stop();
      const sync = start();
      sync.setReports({ on: false });
      await vi.dynamicImportSettled();
      await flush();
      expect(kept).toEqual([false, true, false]);
      sync.setReports({ on: true, since: '2026-11-04' });
      expect(kept.at(-1)).toBe(true);
      sync.stop();
    });

    it('turned off while they start, stops them once they have', async () => {
      const sync = await signedIn();
      sync.setReports({ on: false });
      await vi.dynamicImportSettled();
      await flush();
      for (const run of started) {
        expect(run.stop).toHaveBeenCalled();
        await expect(run.headers()).rejects.toThrow();
      }
      sync.stop();
    });
  });

  it('after a 429 that says how long, sends nothing to the API until then, telemetry neither, and syncs by itself after', async () => {
    vi.stubGlobal('window', new EventTarget());
    let headers: (() => Promise<Record<string, string>>) | undefined;
    vi.doMock('./telemetry', () => ({
      startTelemetry: async (deps: { headers(): Promise<Record<string, string>> }) => {
        headers = deps.headers;
        return { stop: () => undefined };
      },
    }));
    try {
      const t = await app();
      await flush();
      await t.finishSignIn();
      await vi.waitFor(() => expect(headers).toBeDefined());
      let limited = true;
      const original = t.fetchFn.getMockImplementation()!;
      t.fetchFn.mockImplementation(async (url, init) =>
        limited && url.startsWith(API) ? new Response('{"error":"rate_limited"}', { status: 429, headers: { 'retry-after': '120' } }) : original(url, init),
      );
      const toApi = () => t.fetchFn.mock.calls.filter(([url]) => url.startsWith(API)).length;
      // The clock keeps pace with the timers, as it does outside tests.
      const at = (ms: number) => t.clock.set(Date.parse(NOW) + ms);
      const first = await transact(t.platform.db, t.clock, (w) => w.create('task', { kind: 'inbox', title: 'Call the bank' }));
      at(2 * SECOND);
      await vi.advanceTimersByTimeAsync(2 * SECOND);
      const sent = toApi();
      expect((await syncStatus(t.platform.db)).lastError).toBe('error');
      // The edge would take requests again sooner than it said, but none goes before then.
      limited = false;
      const second = await transact(t.platform.db, t.clock, (w) => w.create('task', { kind: 'inbox', title: 'Fix the gate' }));
      at(4 * SECOND);
      await vi.advanceTimersByTimeAsync(2 * SECOND);
      await expect(t.sync.refreshCalendar()).rejects.toMatchObject({ code: 'error' });
      await expect(headers!()).rejects.toThrow();
      expect(toApi()).toBe(sent);
      expect((await syncStatus(t.platform.db)).lastError).toBe('error');
      expect(await outboxCount(t.platform.db)).toBe(4);
      at(122 * SECOND);
      await vi.advanceTimersByTimeAsync(118 * SECOND - 1);
      expect(toApi()).toBe(sent);
      await vi.advanceTimersByTimeAsync(1);
      expect(t.server.record(first)!.title!.v).toBe('Call the bank');
      expect(t.server.record(second)!.title!.v).toBe('Fix the gate');
      expect((await syncStatus(t.platform.db)).lastError).toBeNull();
      expect(await headers!()).toMatchObject({ authorization: 'Bearer access-1' });
      t.sync.stop();
    } finally {
      vi.doUnmock('./telemetry');
      vi.unstubAllGlobals();
    }
  });

  it('a failed sign-in shows as an error rather than vanishing', async () => {
    const t = await app();
    await flush();
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    t.platform.openDeepLink(`${t.platform.signInRedirectUri}?code=c&state=forged`);
    await flush();
    expect((await syncStatus(t.platform.db)).lastError).toBe('sign_in_failed');
    expect(log).toHaveBeenCalled();
    log.mockRestore();
    // A sync that follows, for an edit or on returning from the sign-in page, finds no sign-in but keeps saying why.
    await transact(t.platform.db, t.clock, (w) => w.create('task', { kind: 'inbox', title: 'Paint the fence' }));
    await vi.advanceTimersByTimeAsync(2 * SECOND);
    t.platform.lifecycle.foreground();
    await flush();
    expect((await syncStatus(t.platform.db)).lastError).toBe('sign_in_failed');
    await t.finishSignIn();
    expect(await syncStatus(t.platform.db)).toEqual({ lastSyncAt: NOW, lastError: null });
    t.sync.stop();
  });

  it('marks a sign-in under way from its callback until its first sync lands, for screens to show', async () => {
    const t = await app();
    await flush();
    await t.sync.signIn();
    const state = new URL(t.platform.opened.at(-1)!).searchParams.get('state');
    let answer!: () => void;
    const tokenAnswered = new Promise<void>((resolve) => (answer = resolve));
    const original = t.fetchFn.getMockImplementation()!;
    t.fetchFn.mockImplementationOnce(async (url, init) => {
      await tokenAnswered;
      return original(url, init);
    });
    t.platform.openDeepLink(`${t.platform.signInRedirectUri}?code=c&state=${state}`);
    await flush();
    expect(await getMeta(t.platform.db, META.signingIn)).not.toBeNull();
    answer();
    await flush();
    expect(await getMeta(t.platform.db, META.signingIn)).toBeNull();
    expect(await syncStatus(t.platform.db)).toEqual({ lastSyncAt: NOW, lastError: null });
    t.sync.stop();
  });

  it('ends a sign-in under way when it fails, and one an app closed during', async () => {
    const t = await app((platform) => setMeta(platform.db, META.signingIn, '1'));
    await flush();
    expect(await getMeta(t.platform.db, META.signingIn)).toBeNull();
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    t.platform.openDeepLink(`${t.platform.signInRedirectUri}?code=c&state=forged`);
    await flush();
    expect(await getMeta(t.platform.db, META.signingIn)).toBeNull();
    log.mockRestore();
    t.sync.stop();
  });

  it('other deep links are left alone', async () => {
    const t = await app();
    await flush();
    t.platform.openDeepLink('multiscale://capture');
    await flush();
    expect(t.fetchFn).not.toHaveBeenCalled();
    t.sync.stop();
  });

  it('an expired sign-in pauses sync without blocking; signing in again sends what built up', async () => {
    const t = await app();
    await t.finishSignIn();
    t.refuseRefresh();
    t.rotateAccessToken('access-2');
    const id = await transact(t.platform.db, t.clock, (w) => w.create('task', { kind: 'inbox', title: 'Written while expired' }));
    await vi.advanceTimersByTimeAsync(2 * SECOND);

    expect((await syncStatus(t.platform.db)).lastError).toBe('sign_in_expired');
    expect((await syncStatus(t.platform.db)).lastSyncAt).toBe(NOW);
    expect(await outboxCount(t.platform.db)).toBe(2);
    expect(await getRecord(t.platform.db, 'task', id)).toBeDefined();

    // Paused: no more traffic, however many triggers fire.
    const before = t.fetchFn.mock.calls.length;
    t.platform.lifecycle.foreground();
    await vi.advanceTimersByTimeAsync(10 * MINUTE);
    expect(t.fetchFn).toHaveBeenCalledTimes(before);

    await t.finishSignIn();
    expect(t.server.record(id)!.title!.v).toBe('Written while expired');
    expect(await outboxCount(t.platform.db)).toBe(0);
    expect((await syncStatus(t.platform.db)).lastError).toBeNull();
    t.sync.stop();
  });

  it("removes the files of attachments that expired, and keeps a removed one's while Undo can bring it back", async () => {
    configureRetention({ scheduling: parsePeriod('PT10M'), closed: parsePeriod('PT20M'), deleted: parsePeriod('PT5M') });
    try {
      const ids: Record<string, string> = {};
      const t = await app(async (platform) => {
        await transact(platform.db, fixedClock(NOW), async (w) => {
          const photo = { kind: 'photo', name: 'Gate.jpg', size: 3, type: 'image/jpeg', sha256: 'x' } as const;
          const done = await w.create('task', { kind: 'one_off', title: 'Paint the fence', done_at: '2026-11-02T14:00:00Z' });
          const open = await w.create('task', { kind: 'inbox', title: 'Fix the gate' });
          ids.expired = await w.create('attachment', { task_id: done, ...photo });
          ids.removed = await w.create('attachment', { task_id: open, ...photo, deleted_at: NOW });
          ids.live = await w.create('attachment', { task_id: open, ...photo });
        });
        for (const id of Object.values(ids)) await platform.files.put(id, new Blob(['abc']));
      });
      // At launch, signed out and before any sync.
      await t.sync.syncNow();
      expect([...t.platform.files.kept.keys()].sort()).toEqual([ids.removed, ids.live].sort());
      await t.finishSignIn();
      t.clock.set(Date.parse(NOW) + 6 * MINUTE);
      await t.sync.syncNow();
      expect([...t.platform.files.kept.keys()]).toEqual([ids.live]);
      t.sync.stop();
    } finally {
      configureRetention(null);
    }
  });

  it('signing out keeps local work and shows the prompt', async () => {
    const t = await app();
    await t.finishSignIn();
    await transact(t.platform.db, t.clock, (w) => w.create('task', { kind: 'inbox', title: 'Paint the fence' }));
    await t.sync.signOut();
    expect((await syncStatus(t.platform.db)).lastError).toBe('sign_in_expired');
    expect(await outboxCount(t.platform.db)).toBe(2);
    // The refresh token is revoked and the browser's sign-in session ended too, so the next sign-in asks again.
    expect(t.fetchFn.mock.calls.map(([url]) => url)).toContain(`${AUTH}/oauth2/revoke`);
    expect(t.platform.opened.at(-1)).toMatch(new RegExp(`^${AUTH}/logout\\?`));
    // The browser coming back from that isn't taken for a failed sign-in.
    t.platform.openDeepLink(t.platform.signInRedirectUri);
    await vi.advanceTimersByTimeAsync(0);
    expect((await syncStatus(t.platform.db)).lastError).toBe('sign_in_expired');
    t.sync.stop();
  });

  it('connecting a calendar opens its consent page in the browser, to come back to the app where sign-in does', async () => {
    const t = await app();
    await t.finishSignIn();
    await t.sync.connectCalendar();
    expect(t.platform.opened.at(-1)).toBe('https://consent.example.test/?state=s');
    const [, init] = t.fetchFn.mock.calls.find(([url]) => url === `${API}/calendar/connect`)!;
    expect(JSON.parse(init.body as string)).toEqual({ return: t.platform.signInRedirectUri });
    t.sync.stop();
  });

  it('finishes a consent the callback sends back, signed in, then syncs and tells the screens it connected', async () => {
    const t = await app();
    await t.finishSignIn();
    const told: string[] = [];
    t.sync.onCalendarConnect((outcome) => told.push(outcome));
    await t.sync.connectCalendar();
    const before = t.server.requests.length;
    t.platform.openDeepLink(`${t.platform.signInRedirectUri}?calendar_code=google-code&calendar_state=signed-state`);
    await vi.waitFor(() => expect(told).toEqual(['connected']));
    const [, init] = t.fetchFn.mock.calls.find(([url]) => url === `${API}/calendar/finish`)!;
    expect(JSON.parse(init.body as string)).toEqual({ code: 'google-code', state: 'signed-state' });
    expect((init.headers as Record<string, string>).authorization).toBe('Bearer access-1');
    await vi.waitFor(() => expect(t.server.requests.length).toBeGreaterThan(before));
    // Not taken for a sign-in.
    expect(await syncStatus(t.platform.db)).toEqual({ lastSyncAt: NOW, lastError: null });
    expect(await getMeta(t.platform.db, META.signingIn)).toBeNull();
    t.sync.stop();
  });

  it("tells the screens why a consent wasn't finished, and stops looking for the connection", async () => {
    const t = await app();
    await t.finishSignIn();
    const told: string[] = [];
    t.sync.onCalendarConnect((outcome) => told.push(outcome));
    const answers: [Response, string][] = [
      [new Response(JSON.stringify({ error: 'google_account_taken' }), { status: 409 }), 'google_account_taken'],
      [new Response(JSON.stringify({ error: 'invalid_state' }), { status: 400 }), 'invalid_state'],
      [new Response('Bad gateway', { status: 502 }), 'calendar_failed'],
    ];
    for (const [answer, outcome] of answers) {
      await t.sync.connectCalendar();
      t.fetchFn.mockImplementationOnce(async () => answer);
      t.platform.openDeepLink(`${t.platform.signInRedirectUri}?calendar_code=c&calendar_state=s`);
      await vi.waitFor(() => expect(told.at(-1)).toBe(outcome));
      const before = t.server.requests.length;
      await vi.advanceTimersByTimeAsync(MINUTE);
      expect(t.server.requests.length).toBe(before);
    }
    expect((await syncStatus(t.platform.db)).lastError).toBeNull();
    t.sync.stop();
  });

  it('after opening the consent page, syncs every 5 seconds for 2 minutes', async () => {
    const t = await app();
    await t.finishSignIn();
    await t.sync.connectCalendar();
    const before = t.server.requests.length;
    await vi.advanceTimersByTimeAsync(15 * SECOND);
    expect(t.server.requests.length).toBe(before + 3);
    await vi.advanceTimersByTimeAsync(2 * MINUTE);
    expect(t.server.requests.length).toBe(before + 24);
    // Short of the 5-minute sync.
    await vi.advanceTimersByTimeAsync(2 * MINUTE);
    expect(t.server.requests.length).toBe(before + 24);
    t.sync.stop();
  });

  it('stops syncing that often once the connection and its calendars are here', async () => {
    const t = await app();
    await t.finishSignIn();
    await t.sync.connectCalendar();
    await vi.advanceTimersByTimeAsync(5 * SECOND);
    await transact(t.platform.db, t.clock, async (w) => {
      await w.create('calendar', { connected: true }, CALENDAR_ID);
      await w.create('calendar_source', { google_id: 'cal-a', name: 'Work', mode: 'block' });
    });
    const before = t.server.requests.length;
    await vi.advanceTimersByTimeAsync(MINUTE);
    // Only the sync for that edit.
    expect(t.server.requests.length).toBe(before + 1);
    t.sync.stop();
  });

  it('disconnecting asks the server, then syncs to bring the unconnected calendar back', async () => {
    const t = await app();
    await t.finishSignIn();
    await t.sync.connectCalendar();
    const before = t.apiRequests();
    await t.sync.disconnectCalendar();
    expect(t.fetchFn).toHaveBeenCalledWith(`${API}/calendar/disconnect`, expect.objectContaining({ method: 'POST' }));
    expect(t.apiRequests()).toBe(before + 2);
    // And stops looking for a connection.
    await vi.advanceTimersByTimeAsync(MINUTE);
    expect(t.apiRequests()).toBe(before + 2);
    t.sync.stop();
  });

  it('refreshing calendars asks the server, then syncs to bring their events', async () => {
    const t = await app();
    await t.finishSignIn();
    const before = t.apiRequests();
    await t.sync.refreshCalendar();
    expect(t.fetchFn).toHaveBeenCalledWith(`${API}/calendar/refresh`, expect.objectContaining({ method: 'POST' }));
    expect(t.apiRequests()).toBe(before + 2);
    t.sync.stop();
  });

  it('calendar requests refresh an expired token once, like sync', async () => {
    const t = await app();
    await t.finishSignIn();
    t.rotateAccessToken('access-2');
    await t.sync.connectCalendar();
    expect(t.platform.opened.at(-1)).toBe('https://consent.example.test/?state=s');
    t.sync.stop();
  });

  it('calendar requests before sign-in fail as signed out and send nothing', async () => {
    const t = await app();
    await flush();
    await expect(t.sync.connectCalendar()).rejects.toMatchObject({ code: 'sign_in_expired' });
    await expect(t.sync.refreshCalendar()).rejects.toMatchObject({ code: 'sign_in_expired' });
    expect(t.fetchFn).not.toHaveBeenCalled();
    t.sync.stop();
  });

  it('connecting opens only a web page: a link to another app, or no link, opens nothing and starts no polling', async () => {
    const t = await app();
    await t.finishSignIn();
    const opened = t.platform.opened.length;
    for (const body of [{ url: 'otherapp://pay?amount=100' }, { url: 'javascript:alert(1)' }, { url: 42 }, {}, 'not json']) {
      t.fetchFn.mockImplementationOnce(async () => new Response(typeof body === 'string' ? body : JSON.stringify(body)));
      await expect(t.sync.connectCalendar()).rejects.toMatchObject({ code: 'error' });
    }
    expect(t.platform.opened.length).toBe(opened);
    const before = t.server.requests.length;
    await vi.advanceTimersByTimeAsync(MINUTE);
    expect(t.server.requests.length).toBe(before);
    t.sync.stop();
  });

  it('a calendar request the server refuses fails, and syncs nothing for it', async () => {
    const t = await app();
    await t.finishSignIn();
    const before = t.server.requests.length;
    for (const request of [() => t.sync.refreshCalendar(), () => t.sync.disconnectCalendar(), () => t.sync.connectCalendar()]) {
      t.fetchFn.mockImplementationOnce(async () => new Response('{}', { status: 500 }));
      await expect(request()).rejects.toMatchObject({ code: 'error' });
    }
    expect(t.server.requests.length).toBe(before);
    expect(t.platform.opened.filter((url) => url.startsWith('https://consent.'))).toEqual([]);
    t.sync.stop();
  });

  it('Erase and sign in with no account to make the device erases nothing, and syncing carries on', async () => {
    const t = await app();
    await flush();
    const id = await transact(t.platform.db, t.clock, (w) => w.create('task', { kind: 'inbox', title: 'Paint the fence' }));
    // Signed out: no token at all.
    await expect(t.sync.eraseAndSignIn()).rejects.toMatchObject({ code: 'sign_in_expired' });
    // Signed in with a token that names no account, which the identity provider never issues but the device mustn't trust.
    await t.finishSignIn();
    const later = await transact(t.platform.db, t.clock, (w) => w.create('task', { kind: 'inbox', title: 'Buy brushes' }));
    await expect(t.sync.eraseAndSignIn()).rejects.toMatchObject({ code: 'error' });
    expect(await getRecord(t.platform.db, 'task', id)).toMatchObject({ title: 'Paint the fence' });
    expect(await getRecord(t.platform.db, 'task', later)).toMatchObject({ title: 'Buy brushes' });
    expect(await outboxCount(t.platform.db)).toBe(2);
    // The edit's sync still comes, so the runner was never stopped.
    await vi.advanceTimersByTimeAsync(2 * SECOND);
    expect(t.server.record(later)!.title!.v).toBe('Buy brushes');
    t.sync.stop();
  });

  describe('signing in as another account than the one this device’s data belongs to', () => {
    /**
     * One device, with a capture shared from another app still waiting, and two accounts with a server each. Access
     * tokens carry the user in their sub claim and ID tokens the email, as the identity provider's do.
     */
    async function twoAccounts() {
      const shares = [{ id: 'share-1', text: 'Buy flour' }];
      const platform = Object.assign(await createTestPlatform(), {
        shareImport: {
          peek: async () => [...shares],
          remove: async (ids: string[]) => void shares.splice(0, shares.length, ...shares.filter((s) => !ids.includes(s.id))),
        },
      });
      const clock = fixedClock(NOW);
      const servers = { a: fakeSyncServer({ now: () => clock.now() }), b: fakeSyncServer({ now: () => clock.now() }) };
      const jwt = (claims: object) => `e30.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.sig`;
      const token = (who: 'a' | 'b') => jwt({ sub: `user-${who}` });
      let next: 'a' | 'b' = 'a';
      const fetchFn = vi.fn(async (url: string, init: RequestInit) => {
        if (url === `${AUTH}/oauth2/token`) {
          const id = jwt({ sub: `user-${next}`, email: `${next}@example.com` });
          return new Response(JSON.stringify({ access_token: token(next), id_token: id, refresh_token: `r-${next}`, expires_in: 3600 }));
        }
        const auth = (init.headers as Record<string, string>).authorization;
        const who = auth === `Bearer ${token('a')}` ? 'a' : auth === `Bearer ${token('b')}` ? 'b' : null;
        if (!who) return new Response('{}', { status: 401 });
        return new Response(JSON.stringify(await servers[who].send(JSON.parse(init.body as string))));
      });
      const sync = startAppSync(platform, clock, { env: 'local', apiUrl: API, authUrl: AUTH, authClientId: 'client-1' }, { fetch: fetchFn });
      const signInAs = async (who: 'a' | 'b') => {
        next = who;
        await sync.signIn();
        const state = new URL(platform.opened.at(-1)!).searchParams.get('state');
        platform.openDeepLink(`${platform.signInRedirectUri}?code=c&state=${state}`);
        await flush();
      };
      await flush();
      return { platform, db: platform.db, clock, servers, sync, signInAs, fetchFn, shares };
    }

    /** The device's data is a's, one task synced and one written while signed out, and b signs in. */
    async function askedToSwitch() {
      const t = await twoAccounts();
      await t.signInAs('a');
      const synced = await transact(t.db, t.clock, (w) => w.create('task', { kind: 'inbox', title: 'Write the report' }));
      await t.sync.syncNow();
      expect(t.servers.a.record(synced)!.title!.v).toBe('Write the report');

      const other = '1793631600000-000000-other';
      await t.servers.b.send({ cursor: 0, changes: [{ type: 'task', id: 'theirs', fields: { kind: { v: 'inbox', c: other }, title: { v: 'Paint the fence', c: other } } }] });
      await t.sync.signOut();
      const unsynced = await transact(t.db, t.clock, (w) => w.create('task', { kind: 'inbox', title: 'Learn to bake bread' }));
      await t.platform.notifications.replaceAll([{ id: 'r1', kind: 'block_start', block_id: 'b1', at: NOW, title: 'Write the report', actions: [] }]);
      const cursor = await getMeta(t.db, META.cursor);
      t.servers.b.requests.length = 0;
      await t.signInAs('b');
      return { ...t, synced, unsynced, cursor };
    }

    const titles = async (db: Db) => (await db.all<{ title: string }>("SELECT json_extract(data, '$.title') AS title FROM records")).map((r) => r.title).sort();

    it('syncs nothing before the choice, which names the account signing in and the changes that would be lost', async () => {
      const t = await askedToSwitch();
      expect((await syncStatus(t.db)).lastError).toBe('other_account');
      expect(await t.sync.email()).toBe('b@example.com');
      expect(await t.sync.signingOut.unsynced()).toHaveLength(1);

      // However many triggers fire meanwhile.
      t.platform.lifecycle.foreground();
      await transact(t.db, t.clock, (w) => w.set('task', t.unsynced, { title: 'Learn to bake rye bread' }));
      await vi.advanceTimersByTimeAsync(10 * MINUTE);
      expect(t.servers.b.requests).toEqual([]);
      expect(t.servers.b.values()).toEqual({ theirs: { kind: 'inbox', title: 'Paint the fence' } });
      expect(await titles(t.db)).toEqual(['Learn to bake rye bread', 'Write the report']);
      expect(await getMeta(t.db, META.cursor)).toBe(t.cursor);
      expect(await getMeta(t.db, META.account)).toBe('user-a');
      expect(await t.sync.signingOut.unsynced()).toHaveLength(1);
      t.sync.stop();
    });

    it("Cancel signs that account out as Sign out does and keeps everything, still the old account's", async () => {
      const t = await askedToSwitch();
      await t.sync.signOut();
      const revoked = t.fetchFn.mock.calls.filter(([url]) => url === `${AUTH}/oauth2/revoke`).map(([, init]) => new URLSearchParams(init.body as string).get('token'));
      expect(revoked).toEqual(['r-a', 'r-b']);
      expect((await syncStatus(t.db)).lastError).toBe('sign_in_expired');
      expect(await getMeta(t.db, META.account)).toBe('user-a');
      expect(await titles(t.db)).toEqual(['Learn to bake bread', 'Write the report']);
      expect(t.shares).toHaveLength(1);

      await t.signInAs('a');
      expect((await syncStatus(t.db)).lastError).toBeNull();
      expect(Object.values(t.servers.a.values()).map((r) => r.title).sort()).toEqual(['Learn to bake bread', 'Write the report']);
      expect(t.servers.b.requests).toEqual([]);
      t.sync.stop();
    });

    it("Erase and sign in leaves nothing of the old account on the device, and brings the new one's", async () => {
      const t = await askedToSwitch();
      const device = await getMeta(t.db, META.deviceId);
      await setMeta(t.db, META.minAppSchema, '4');
      await t.sync.eraseAndSignIn();
      await flush();

      expect(await titles(t.db)).toEqual(['Paint the fence']);
      expect(await getRecord(t.db, 'task', t.synced)).toBeUndefined();
      expect(await getRecord(t.db, 'task', t.unsynced)).toBeUndefined();
      expect(await t.sync.signingOut.unsynced()).toEqual([]);
      expect(t.shares).toEqual([]);
      expect(await t.platform.notifications.scheduled()).toEqual([]);
      expect(await getMeta(t.db, META.account)).toBe('user-b');
      expect(await getMeta(t.db, META.deviceId)).toBe(device);
      // What the schema needs of the app stays with the schema.
      expect(await getMeta(t.db, META.minAppSchema)).toBe('4');
      expect(await syncStatus(t.db)).toEqual({ lastSyncAt: NOW, lastError: null });
      // Nothing of a's went to b, and a keeps what it had.
      expect(t.servers.b.requests.flatMap((r) => r.changes)).toEqual([]);
      expect(Object.values(t.servers.a.values()).map((r) => r.title)).toEqual(['Write the report']);

      // From now on this device is b's.
      const id = await transact(t.db, t.clock, (w) => w.create('task', { kind: 'inbox', title: 'Learn to bake bread' }));
      await t.sync.syncNow();
      expect(t.servers.b.record(id)!.title!.v).toBe('Learn to bake bread');
      t.sync.stop();
    });

    it('Erase waits for a sync under way, so nothing it read of the old data can reach the new account', async () => {
      const t = await askedToSwitch();
      // A sync reads the old outbox, then waits on the token store before its request's account check.
      let release = () => {};
      const gate = new Promise<void>((resolve) => (release = resolve));
      const read = t.platform.tokens.get;
      vi.spyOn(t.platform.tokens, 'get').mockImplementationOnce(async (key) => {
        await gate;
        return read(key);
      });
      const syncing = t.sync.syncNow();
      await flush();
      const erasing = t.sync.eraseAndSignIn();
      await flush();
      release();
      await Promise.all([syncing, erasing]);
      await flush();

      expect(t.servers.b.requests.flatMap((r) => r.changes)).toEqual([]);
      expect(await titles(t.db)).toEqual(['Paint the fence']);
      t.sync.stop();
    });

    it('a device that has never synced has nothing to ask about, and becomes the account that signs in', async () => {
      const t = await twoAccounts();
      const id = await transact(t.db, t.clock, (w) => w.create('task', { kind: 'inbox', title: 'Write the report' }));
      await t.signInAs('b');
      expect((await syncStatus(t.db)).lastError).toBeNull();
      expect(await getMeta(t.db, META.account)).toBe('user-b');
      expect(t.servers.b.record(id)!.title!.v).toBe('Write the report');
      t.sync.stop();
    });
  });

  it('stop ends the deep link listener too', async () => {
    const t = await app();
    await flush();
    t.sync.stop();
    await t.sync.signIn();
    const state = new URL(t.platform.opened.at(-1)!).searchParams.get('state');
    t.platform.openDeepLink(`${t.platform.signInRedirectUri}?code=c&state=${state}`);
    await flush();
    expect(t.fetchFn).not.toHaveBeenCalled();
    expect(await getMeta(t.platform.db, META.cursor)).toBeNull();
  });
});

describe('a deleted account', () => {
  const API = 'https://api.example.test';
  const AUTH = 'https://auth.example.test';
  const jwt = (claims: object) => `e30.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.sig`;

  /**
   * One device of user-a, with records, a file kept, shared text waiting and a reminder scheduled. The server deletes
   * the account when asked, or when told to, and answers as the API does from then on.
   */
  async function device(prepare?: (platform: Awaited<ReturnType<typeof createTestPlatform>>) => void) {
    const shares = [{ id: 'share-1', text: 'Buy flour' }];
    const widgets = memoryWidgets();
    const platform = Object.assign(await createTestPlatform(), {
      shareImport: {
        peek: async () => [...shares],
        remove: async (ids: string[]) => void shares.splice(0, shares.length, ...shares.filter((s) => !ids.includes(s.id))),
      },
      widgets,
    });
    prepare?.(platform);
    await widgets.write('{"v":1}');
    widgets.queued.set('1795111241000-6F9619FF-8B86-4011-B42D-00C04FC96401.json', '{}');
    const clock = fixedClock(NOW);
    const server = fakeSyncServer({ now: () => clock.now() });
    const state = { deleted: false, refuseRefresh: false, signedInAt: Date.parse(NOW) / 1000, who: 'a', deleteAnswer: 202 };
    const token = () => jwt({ sub: `user-${state.who}`, auth_time: state.signedInAt });
    const requests: { url: string; body: unknown; authorization?: string; headers: Record<string, string> }[] = [];
    const fetchFn = vi.fn(async (url: string, init: RequestInit) => {
      const authorization = (init.headers as Record<string, string> | undefined)?.authorization;
      const json = (init.headers as Record<string, string> | undefined)?.['content-type'] === 'application/json';
      requests.push({ url, body: json ? JSON.parse(init.body as string) : null, authorization, headers: { ...(init.headers as Record<string, string> | undefined) } });
      if (url === `${AUTH}/oauth2/token`) {
        if (new URLSearchParams(init.body as string).get('grant_type') === 'refresh_token' && state.refuseRefresh) {
          return new Response(JSON.stringify({ error: 'invalid_grant' }), { status: 400 });
        }
        return new Response(JSON.stringify({ access_token: token(), id_token: jwt({ sub: `user-${state.who}`, email: `${state.who}@example.com` }), refresh_token: 'refresh-1', expires_in: 3600 }));
      }
      if (url === `${API}/account/status`) return new Response(JSON.stringify({ deleted: state.deleted }));
      if (authorization !== `Bearer ${token()}`) return new Response('{}', { status: 401 });
      if (url === `${API}/account/delete`) {
        if (state.deleteAnswer !== 202) return new Response(JSON.stringify({ error: 'sign_in_again' }), { status: state.deleteAnswer });
        state.deleted = true;
        return new Response(JSON.stringify({ state: 'deleting' }), { status: 202 });
      }
      if (state.deleted && state.who === 'a') return new Response(JSON.stringify({ error: 'account_deleted' }), { status: 401 });
      return new Response(JSON.stringify(await server.send(JSON.parse(init.body as string))));
    });
    const forget = vi.fn();
    const sync = startAppSync(platform, clock, { env: 'local', apiUrl: API, authUrl: AUTH, authClientId: 'client-1', release: 512 }, { fetch: fetchFn, forget });
    await sync.signIn();
    const signInState = new URL(platform.opened.at(-1)!).searchParams.get('state');
    platform.openDeepLink(`${platform.signInRedirectUri}?code=c&state=${signInState}`);
    await flush();
    const db = platform.db;
    const id = await transact(db, clock, (w) => w.create('task', { kind: 'inbox', title: 'Paint the fence' }));
    await sync.syncNow();
    await transact(db, clock, (w) => w.create('task', { kind: 'inbox', title: 'Not sent yet' }));
    await platform.files.put('photo-1', new Blob(['a photo']));
    await platform.notifications.replaceAll([{ id: 'r1', block_id: 'b1', at: NOW, title: 'Write', body: '' } as never]);
    platform.notifications.showing.push({ id: 'r0', block_id: 'b0', at: NOW, title: 'Paint', body: '' } as never);
    const device = await getMeta(db, META.deviceId);
    return { platform, clock, server, state, sync, db, id, shares, requests, forget, device, fetchFn };
  }

  async function expectErased(t: Awaited<ReturnType<typeof device>>) {
    expect(await t.db.all('SELECT id FROM records')).toEqual([]);
    expect(await outboxCount(t.db)).toBe(0);
    expect(t.platform.files.kept.size).toBe(0);
    expect(t.shares).toEqual([]);
    expect(await t.platform.notifications.scheduled()).toEqual([]);
    // And those already showing, which name tasks.
    expect(t.platform.notifications.showing).toEqual([]);
    // The widgets' snapshot and anything their buttons queued.
    expect(t.platform.widgets.written.at(-1)).toBe('');
    expect(t.platform.widgets.queued.size).toBe(0);
    expect(await getMeta(t.db, META.account)).toBeNull();
    expect(await getMeta(t.db, META.deviceId)).toBe(t.device);
    expect(t.forget).toHaveBeenCalled();
    expect((await syncStatus(t.db)).lastError).toBe('account_deleted');
  }

  it("a sync refused as deleted erases this device's copy, signs it out, and says so until someone signs in", async () => {
    const t = await device();
    t.state.deleted = true;
    await t.sync.syncNow();
    await expectErased(t);
    // Signed out now, which changes nothing it says.
    await t.sync.syncNow();
    expect((await syncStatus(t.db)).lastError).toBe('account_deleted');
    expect(t.requests.filter((r) => r.url === `${API}/sync`).at(-1)?.authorization).toBeDefined();
    // Someone else signs in here, and it's their device.
    t.state.who = 'b';
    await t.sync.signIn();
    const signInState = new URL(t.platform.opened.at(-1)!).searchParams.get('state');
    t.platform.openDeepLink(`${t.platform.signInRedirectUri}?code=c&state=${signInState}`);
    await flush();
    expect(await syncStatus(t.db)).toEqual({ lastSyncAt: NOW, lastError: null });
    expect(await getMeta(t.db, META.account)).toBe('user-b');
    t.sync.stop();
  });

  /**
   * Has obj[name] do its work and then never return, as when the app closes just after it, by a reload or the phone
   * ending it: nothing after it runs. closed resolves once it has.
   */
  function closeAfter<T extends object>(obj: T, name: keyof T) {
    const target = obj as Record<keyof T, unknown>;
    const step = target[name] as (...args: unknown[]) => Promise<void>;
    let reached!: () => void;
    const closed = new Promise<void>((resolve) => (reached = resolve));
    target[name] = async (...args: unknown[]) => {
      await step.apply(obj, args);
      reached();
      return new Promise<void>(() => {});
    };
    return { closed, restore: () => void (target[name] = step) };
  }

  it.each([
    ['as it signs out', (t: Awaited<ReturnType<typeof device>>) => closeAfter(t.platform.tokens, 'remove')],
    ['while it erases its files', (t: Awaited<ReturnType<typeof device>>) => closeAfter(t.platform.files, 'clear')],
  ])('an erase the app closes %s still says so, and the next launch finishes it', async (_, close) => {
    const t = await device();
    t.state.deleted = true;
    const app = close(t);
    void t.sync.syncNow();
    await app.closed;
    t.sync.stop();
    expect((await syncStatus(t.db)).lastError).toBe('account_deleted');

    app.restore();
    const next = startAppSync(t.platform, t.clock, { env: 'local', apiUrl: API, authUrl: AUTH, authClientId: 'client-1' }, { fetch: t.fetchFn, forget: t.forget });
    await next.syncNow();
    await expectErased(t);
    expect(await next.signedInAt()).toBeNull();
    next.stop();
  });

  // The server reads them to refuse a build too old for the account, and to tell devices apart. Sign-in's own host
  // allows neither, so its requests carry none.
  it("names this build and this device on every request to the API, the lapsed sign-in's account check too", async () => {
    const t = await device();
    t.state.refuseRefresh = true;
    t.clock.set(Date.parse(NOW) + 2 * 60 * MINUTE);
    await t.sync.syncNow();
    const api = t.requests.filter((r) => r.url.startsWith(`${API}/`));
    expect(api.map((r) => r.url)).toEqual(expect.arrayContaining([`${API}/sync`, `${API}/account/status`]));
    for (const r of api) expect(r.headers).toMatchObject({ 'x-multiscale-build': '512', 'x-multiscale-device': t.device });
    const signIn = t.requests.filter((r) => r.url.startsWith(`${AUTH}/`));
    expect(signIn.length).toBeGreaterThan(0);
    for (const r of signIn) expect(Object.keys(r.headers).filter((name) => name.startsWith('x-multiscale-'))).toEqual([]);
    t.sync.stop();
  });

  // One failed read of the device's id fails only the request that made it: the next reads it again, rather than every
  // request, account check and telemetry flush failing until the app restarts.
  it("reads the device's id again after a read of it fails, and names the device from then on", async () => {
    let failed = 0;
    const t = await device((platform) => {
      const get = platform.db.get.bind(platform.db);
      vi.spyOn(platform.db, 'get').mockImplementation(async (sql, params) => {
        if (failed === 0 && (params as { key?: string } | undefined)?.key === META.deviceId) {
          failed++;
          throw new Error('disk I/O error');
        }
        return get(sql, params as never);
      });
    });
    await t.sync.syncNow();
    expect(failed).toBe(1);
    const api = t.requests.filter((r) => r.url === `${API}/sync`);
    expect(api.length).toBeGreaterThan(0);
    for (const r of api) expect(r.headers).toMatchObject({ 'x-multiscale-build': '512', 'x-multiscale-device': t.device });
    t.sync.stop();
  });

  it('a device whose token lapsed asks with it, and erases its copy only when the account is gone', async () => {
    const t = await device();
    t.state.refuseRefresh = true;
    t.clock.set(Date.parse(NOW) + 2 * 60 * MINUTE);
    await t.sync.syncNow();
    // Its sign-in lapsed some other way: signed out, with everything kept.
    expect((await syncStatus(t.db)).lastError).toBe('sign_in_expired');
    expect(await getRecord(t.db, 'task', t.id)).toMatchObject({ title: 'Paint the fence' });
    const asked = t.requests.filter((r) => r.url === `${API}/account/status`);
    expect(asked).toHaveLength(1);
    expect(asked[0]!.authorization).toBe(`Bearer ${jwt({ sub: 'user-a', auth_time: t.state.signedInAt })}`);
    t.sync.stop();

    const u = await device();
    u.state.refuseRefresh = true;
    u.state.deleted = true;
    u.clock.set(Date.parse(NOW) + 2 * 60 * MINUTE);
    await u.sync.syncNow();
    await expectErased(u);
    u.sync.stop();
  });

  /** Signs this device in as user-b, whose sync is refused, since the device's data is user-a's. */
  async function signInAsB(t: Awaited<ReturnType<typeof device>>) {
    t.state.who = 'b';
    await t.sync.signIn({ again: true });
    const signInState = new URL(t.platform.opened.at(-1)!).searchParams.get('state');
    t.platform.openDeepLink(`${t.platform.signInRedirectUri}?code=c&state=${signInState}`);
    await flush();
    expect((await syncStatus(t.db)).lastError).toBe('other_account');
  }

  it("Delete my account asks the server once DELETE is typed, then erases this device's copy", async () => {
    const t = await device();
    expect(await t.sync.signedInAt()).toBe(Date.parse(NOW));
    expect(await t.sync.deletionTarget()).toEqual({ sameAccount: true, email: 'a@example.com' });
    expect(await t.sync.deleteAccount()).toBe('deleted');
    expect(t.requests.find((r) => r.url === `${API}/account/delete`)?.body).toEqual({ confirm: 'DELETE', sub: 'user-a' });
    await expectErased(t);
    expect(await t.sync.signedInAt()).toBeNull();
    t.sync.stop();
  });

  it('Delete my account with a sign-in too old for it changes nothing', async () => {
    const t = await device();
    t.state.deleteAnswer = 403;
    expect(await t.sync.deleteAccount()).toBe('sign_in_again');
    expect(await getRecord(t.db, 'task', t.id)).toMatchObject({ title: 'Paint the fence' });
    expect((await syncStatus(t.db)).lastError).toBeNull();
    t.sync.stop();
  });

  it("Delete my account signed in again as another account deletes nothing, and erases nothing", async () => {
    const t = await device();
    await signInAsB(t);
    // The other account's email isn't this device's account's, so it isn't named.
    expect(await t.sync.deletionTarget()).toEqual({ sameAccount: false, email: null });
    expect(await t.sync.deleteAccount()).toBe('wrong_account');
    expect(t.requests.some((r) => r.url === `${API}/account/delete`)).toBe(false);
    expect(t.state.deleted).toBe(false);
    expect(await getRecord(t.db, 'task', t.id)).toMatchObject({ title: 'Paint the fence' });
    t.sync.stop();
  });

  it("another account's lapsed token, found deleted, signs this device out and erases nothing of its own account", async () => {
    const t = await device();
    await signInAsB(t);
    t.state.refuseRefresh = true;
    t.state.deleted = true;
    t.clock.set(Date.parse(NOW) + 2 * 60 * MINUTE);
    const waiting = await outboxCount(t.db);
    expect(waiting).toBeGreaterThan(0);
    await t.sync.syncNow();
    expect(await getRecord(t.db, 'task', t.id)).toMatchObject({ title: 'Paint the fence' });
    expect(await outboxCount(t.db)).toBe(waiting);
    expect(await getMeta(t.db, META.account)).toBe('user-a');
    expect(t.forget).not.toHaveBeenCalled();
    expect((await syncStatus(t.db)).lastError).toBe('sign_in_expired');
    t.sync.stop();
  });

  it('signing in again for it ends the sign-in page\'s session first, so it asks even if the browser is still signed in', async () => {
    const t = await device();
    await t.sync.signIn({ again: true });
    expect(new URL(t.platform.opened.at(-1)!).pathname).toMatch(/\/logout$/);
    t.sync.stop();
  });
});

describe('expiry', () => {
  afterEach(() => configureRetention(null));

  it('fills in expiries and removes what has expired at launch, and removes again after each sync', async () => {
    const t = await setup();
    // Held from before retention, and deleted long enough ago to have expired.
    const old = await transact(t.db, t.clock, (w) => w.create('task', { kind: 'inbox', title: 'Oil the hinges', deleted_at: '2026-09-01T00:00:00Z' }));
    const done = await transact(t.db, t.clock, (w) => w.create('task', { kind: 'one_off', title: 'Paint the fence', done_at: NOW }));
    configureRetention({ scheduling: parsePeriod('PT10M'), closed: parsePeriod('PT20M'), deleted: parsePeriod('PT5M') });
    t.runner.start();
    await flush();
    expect(await getRecord(t.db, 'task', old)).toBeUndefined();
    expect(t.send.mock.calls[0]![0].changes.map((c) => c.id)).toEqual([done]);

    t.clock.set(Date.parse(NOW) + 21 * MINUTE);
    await t.runner.syncNow();
    expect(await getRecord(t.db, 'task', done)).toBeUndefined();
    t.runner.stop();
  });

  it('runs afterExpiry once what expired has gone: at launch, offline too, and after each sync', async () => {
    let offline = true;
    const server = fakeSyncServer({ now: () => Date.parse(NOW) });
    const held: unknown[] = [];
    const t = await setup((req) => (offline ? Promise.reject(new SyncError('offline')) : server.send(req)), {
      afterExpiry: async () => void held.push(await getRecord(t.db, 'task', old)),
    });
    const old = await transact(t.db, t.clock, (w) => w.create('task', { kind: 'inbox', title: 'Oil the hinges', deleted_at: '2026-09-01T00:00:00Z' }));
    configureRetention({ scheduling: parsePeriod('PT10M'), closed: parsePeriod('PT20M'), deleted: parsePeriod('PT5M') });
    await t.runner.syncNow();
    expect(held).toEqual([undefined]);
    offline = false;
    await t.runner.syncNow();
    expect(held).toEqual([undefined, undefined]);
  });

  it('works the expiries it filled in out again once the sync that sends them has pulled to the end', async () => {
    const t = await setup();
    const id = await transact(t.db, t.clock, (w) => w.create('task', { kind: 'inbox', title: 'Oil the hinges', deleted_at: '2026-10-30T00:00:00Z' }));
    // Restored on the server meanwhile by a writer that works no expiry out, the calendar worker or an app from before.
    const restored = formatClock({ wall: Date.parse(NOW) + MINUTE, counter: 0, device: 'other' });
    await t.server.send({ cursor: 0, changes: [{ type: 'task', id, fields: { deleted_at: { v: null, c: restored } } }] });
    configureRetention({ scheduling: parsePeriod('P2Y'), closed: parsePeriod('P5Y'), deleted: parsePeriod('P30D') });

    // The launch fills in the expiry its copy says, 30 days after a delete the server has already undone.
    await t.runner.syncNow();
    const task = (await t.db.get<{ data: string }>('SELECT data FROM records WHERE id = :id', { id }))!;
    expect(JSON.parse(task.data)).toMatchObject({ deleted_at: null, expires_at: null });
    await t.runner.syncNow();
    expect(t.server.record(id)!.expires_at!.v).toBeNull();
  });

  it('never stops a sync', async () => {
    const t = await setup();
    configureRetention({ scheduling: parsePeriod('P2Y'), closed: parsePeriod('P5Y'), deleted: parsePeriod('P30D') });
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const all = t.db.all.bind(t.db);
    let broken = true;
    t.db.all = (async (sql: string, params?: never) => {
      if (broken && sql.includes('expires_at')) throw new Error('disk');
      return all(sql, params);
    }) as typeof t.db.all;
    await t.runner.syncNow();
    expect(t.send).toHaveBeenCalledTimes(1);
    expect(error).toHaveBeenCalledWith('Expiry failed', expect.any(Error));
    broken = false;
    error.mockRestore();
  });
});
