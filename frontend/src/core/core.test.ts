import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sqlite3InitModule from '@sqlite.org/sqlite-wasm';
import { describe, expect, it, vi } from 'vitest';
import { clockWins, fixedClock, formatClock, nextClock, observeClock, parseClock, systemClock } from './clock';
import {
  addDays,
  addMonths,
  dayRange,
  diffDays,
  formatMinutes,
  formatTimeOfDay,
  formatWeekRange,
  isDay,
  localDate,
  localMinutes,
  localToInstant,
  monthEnd,
  quarterEnd,
  quarterStart,
  thisWeek,
  toInstant,
  weekday,
  weekRange,
  weekStart,
} from './dates';
import { createDb, getMeta, INDEXES, META, MIGRATIONS, openDb, RECORD_FIELDS, setMeta, toPositional } from './db';
import { cachedTagList, QUERY_INDEX } from './queries';
import type { Db, DbChange, Migration, SqlDriver } from './db';
import {
  applyRemote,
  getRecord,
  getSettings,
  getRecords,
  listRecords,
  newId,
  occurrenceId,
  outcomeId,
  setWeekPick,
  transact,
  updateSettings,
  weekPickId,
} from './records';
import { historyChanges } from './history-testing';
import { configureRetention } from './retention';
import { parsePeriod } from '../../../config/retention';
import { RECORD_TYPES } from './types';
import type { PlanStretch, RecordChange } from './types';
import { nodeSqliteDriver, openTestDb } from '../platform/node-sqlite';
import { sqliteWasmDriver } from '../platform/sqlite-wasm-driver';

const clock = fixedClock('2026-11-02T15:00:00Z', 'America/Chicago');

/**
 * What the bundle released at c88b04d needs of a database, since a device whose next bundle fails its trial goes back
 * to it: a schema version no higher than its own, and every view column it can select.
 */
const RELEASED = {
  version: 4,
  views: {
    objective: ['id', 'title', 'state', 'not_now_until', 'sort_order', 'deleted_at'],
    project: ['id', 'objective_id', 'title', 'state', 'start', 'end', 'weekly_aim', 'baseline', 'slip_log', 'estimates_raised_at', 'deleted_at'],
    milestone: ['id', 'project_id', 'title', 'start', 'due', 'stretch', 'added_on', 'met_at', 'dropped_at', 'deleted_at'],
    task: [
      'id',
      'kind',
      'project_id',
      'milestone_id',
      'title',
      'first_step',
      'link',
      'estimate_min',
      'remaining_min',
      'sort_order',
      'waiting_until',
      'schedule',
      'next_due',
      'done_at',
      'cancelled_at',
      'moved_from',
      'deleted_at',
    ],
    task_completion: ['id', 'task_id', 'done_at', 'previous_next', 'undo', 'deleted_at'],
    time_block: ['id', 'task_id', 'practice_id', 'start', 'end', 'tz', 'started_at', 'ended_at', 'edited', 'cancelled', 'deleted_at'],
    block_outcome: ['id', 'block_id', 'result', 'remaining_min', 'logged_min', 'answered_at', 'dropped_at', 'deleted_at'],
    week_plan: ['id', 'week_start', 'finished_at', 'aims', 'skipped_aims', 'skipped_practices', 'skipped_past_end', 'deleted_at'],
    week_pick: ['id', 'week_start', 'task_id', 'minutes', 'skipped', 'deleted_at'],
    away_period: ['id', 'start', 'end', 'deleted_at'],
    settings: ['id', 'availability', 'one_offs_weekly_aim', 'plan_cadence', 'plan_stretch', 'reminders', 'avoided_slots', 'setup_done_at', 'deleted_at'],
    calendar: ['id', 'connected', 'calendar_id', 'events', 'synced_at', 'last_error', 'deleted_at'],
    calendar_source: ['id', 'google_id', 'name', 'mode', 'deleted_at'],
    practice: ['id', 'objective_id', 'title', 'target_min', 'per', 'days', 'preferred_times', 'state', 'deleted_at'],
  },
};

describe("the device's clock", () => {
  // Working out the reminders asked for the zone once for each open task, after every change: 40 ms on a slowed-down phone
  // with a year of data, which the letters being typed in Capture waited for.
  it('asks the device for its zone once however often it is read in one go, and again the next time', async () => {
    let zone = 'America/Chicago';
    const asked = vi.spyOn(Intl, 'DateTimeFormat').mockImplementation(function () {
      return { resolvedOptions: () => ({ timeZone: zone }) } as Intl.DateTimeFormat;
    } as never);
    try {
      expect(Array.from({ length: 1000 }, () => systemClock.zone()).every((z) => z === zone)).toBe(true);
      expect(asked).toHaveBeenCalledTimes(1);
      // The Mac wakes somewhere else.
      zone = 'Europe/Paris';
      await Promise.resolve();
      expect(systemClock.zone()).toBe('Europe/Paris');
    } finally {
      asked.mockRestore();
    }
  });
});

describe('hybrid clock', () => {
  it('round trips and sorts as text', () => {
    const a = formatClock({ wall: 1000, counter: 2, device: 'aa' });
    expect(a).toBe('0000000001000-000002-aa');
    expect(parseClock(a)).toEqual({ wall: 1000, counter: 2, device: 'aa' });
    expect(() => parseClock('nonsense')).toThrow();
    expect(a < formatClock({ wall: 1000, counter: 2, device: 'ab' })).toBe(true);
    expect(formatClock({ wall: 999, counter: 9, device: 'zz' }) < a).toBe(true);
  });

  it('never goes backward, even when the wall clock does', () => {
    const c1 = nextClock(null, 5000, 'd');
    const c2 = nextClock(c1, 5000, 'd');
    const c3 = nextClock(c2, 4000, 'd');
    const c4 = nextClock(c3, 6000, 'd');
    expect([c1, c2, c3, c4]).toEqual([c1, c2, c3, c4].slice().sort());
    expect(new Set([c1, c2, c3, c4]).size).toBe(4);
    expect(parseClock(c3)).toMatchObject({ wall: 5000, counter: 2 });
    expect(parseClock(c4)).toMatchObject({ wall: 6000, counter: 0 });
  });

  it('rolls over to the next millisecond when the counter is full', () => {
    expect(parseClock(nextClock(formatClock({ wall: 5, counter: 999999, device: 'd' }), 5, 'd'))).toMatchObject({ wall: 6, counter: 0 });
  });

  it('issues clocks after a remote clock it has seen', () => {
    const remote = formatClock({ wall: 9000, counter: 3, device: 'other' });
    const seen = observeClock(nextClock(null, 5000, 'd'), remote);
    expect(seen).toBe(remote);
    expect(nextClock(seen, 5000, 'd') > remote).toBe(true);
    expect(observeClock(remote, nextClock(null, 1, 'd'))).toBe(remote);
  });

  it('treats equal clocks as the same write', () => {
    expect(clockWins('b', 'a')).toBe(true);
    expect(clockWins('a', 'a')).toBe(false);
    expect(clockWins('a', undefined)).toBe(true);
  });
});

describe('dates', () => {
  it('tells a real local date from anything else', () => {
    expect(isDay('2026-11-02')).toBe(true);
    expect(isDay('2026-13-02')).toBe(false);
    expect(isDay('2026-11-2')).toBe(false);
    expect(isDay('')).toBe(false);
    expect(isDay(undefined)).toBe(false);
  });

  it('starts weeks on Monday', () => {
    expect(weekday('2026-11-02')).toBe(0);
    expect(weekday('2026-11-08')).toBe(6);
    expect(weekStart('2026-11-08')).toBe('2026-11-02');
    expect(weekStart('2026-11-02')).toBe('2026-11-02');
    expect(weekStart('1969-12-31')).toBe('1969-12-29');
  });

  it('uses the injected clock and zone', () => {
    const late = fixedClock('2026-11-02T03:00:00Z', 'America/Chicago');
    expect(localDate(late.now(), late.zone())).toBe('2026-11-01');
    expect(thisWeek(late)).toBe('2026-10-26');
    expect(localDate(late.now(), 'Asia/Tokyo')).toBe('2026-11-02');
  });

  it('keeps wall-clock hours across daylight saving', () => {
    const zone = 'America/New_York';
    expect(localToInstant('2026-11-01', 20 * 60, zone)).toBe('2026-11-02T01:00:00Z');
    expect(localToInstant('2026-10-31', 20 * 60, zone)).toBe('2026-11-01T00:00:00Z');
    expect(localToInstant('2026-03-08', 20 * 60, zone)).toBe('2026-03-09T00:00:00Z');
    expect(localMinutes('2026-11-02T01:00:00Z', zone)).toBe(20 * 60);
  });

  it('handles times that happen twice or never', () => {
    const zone = 'America/New_York';
    expect(localToInstant('2026-11-01', 90, zone)).toBe('2026-11-01T05:30:00Z');
    expect(localToInstant('2026-03-08', 150, zone)).toBe('2026-03-08T07:30:00Z');
  });

  it('gives day and week ranges that follow the zone, including short and long days', () => {
    const zone = 'America/New_York';
    expect(dayRange('2026-11-01', zone)).toEqual({ from_utc: '2026-11-01T04:00:00Z', to_utc: '2026-11-02T05:00:00Z' });
    expect(weekRange('2026-11-02', zone)).toEqual({ from_utc: '2026-11-02T05:00:00Z', to_utc: '2026-11-09T05:00:00Z' });
    expect(weekRange('2026-11-02', 'Asia/Kolkata').from_utc).toBe('2026-11-01T18:30:00Z');
  });

  it('does date arithmetic with month ends and quarters', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(diffDays('2026-11-01', '2027-01-31')).toBe(91);
    expect(addMonths('2026-01-31', 1)).toBe('2026-02-28');
    expect(addMonths('2026-11-15', 3)).toBe('2027-02-15');
    expect(addMonths('2026-02-15', -3)).toBe('2025-11-15');
    expect(monthEnd('2028-02-03')).toBe('2028-02-29');
    expect(quarterStart('2026-11-15')).toBe('2026-10-01');
    expect(quarterEnd('2026-11-15')).toBe('2026-12-31');
    expect(quarterEnd('2026-01-01')).toBe('2026-03-31');
  });

  it('formats', () => {
    expect(toInstant(Date.parse('2026-11-02T15:00:00.456Z'))).toBe('2026-11-02T15:00:00Z');
    expect(formatMinutes(45)).toBe('45m');
    expect(formatMinutes(120)).toBe('2h');
    expect(formatMinutes(90)).toBe('1h 30m');
    expect(formatTimeOfDay(0)).toBe('12am');
    expect(formatTimeOfDay(12 * 60)).toBe('12pm');
    expect(formatTimeOfDay(20 * 60 + 30)).toBe('8:30pm');
    expect(formatWeekRange('2026-11-02')).toBe('Nov 2 to 8');
    expect(formatWeekRange('2026-10-26')).toBe('Oct 26 to Nov 1');
  });
});

describe('db', () => {
  it('converts named parameters, leaving strings and comments alone', () => {
    expect(toPositional("SELECT 'outcome:' || :a, ':no', 'it''s :no' -- :no\n, :a, :b", { a: 1, b: true })).toEqual({
      sql: "SELECT 'outcome:' || ?, ':no', 'it''s :no' -- :no\n, ?, ?",
      values: [1, 1, 1],
    });
    expect(() => toPositional('SELECT :missing')).toThrow(/missing/);
  });

  it('creates the schema, with untyped ids and a view for each record type', async () => {
    const driver = nodeSqliteDriver();
    const db = await openDb(driver);
    expect(await getMeta(db, META.schemaVersion)).toBe(String(MIGRATIONS.length));
    expect(await getMeta(db, META.deviceId)).toMatch(/^[0-9a-f]{16}$/);
    const columns = await db.all<{ name: string; type: string }>('PRAGMA table_info(records)');
    expect(columns.find((c) => c.name === 'id')?.type).toBe('');
    const views = await db.all<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'view'");
    expect(views.map((v) => v.name).sort()).toEqual([...RECORD_TYPES].sort());
    for (const type of RECORD_TYPES) await db.all(`SELECT * FROM ${type}`);
    expect(Object.keys(RECORD_FIELDS).sort()).toEqual([...RECORD_TYPES].sort());
  });

  it('keeps only the indexes a query uses, dropping one from an older install', async () => {
    const driver = nodeSqliteDriver();
    await openDb(driver, MIGRATIONS.slice(0, 1));
    const db = await openDb(driver);
    const indexes = await db.all<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'index' AND name NOT LIKE 'sqlite_%'");
    // shortcut: no query pins outcome_result since the queue names an answer by its block both ways and the planner may
    // start from open tasks instead; drop it in the first migration once a version above 4 is allowed (MIGRATIONS).
    const used = new Set([...Object.values(QUERY_INDEX).flat(), 'records_by_type', 'outcome_result']);
    expect(indexes.map((i) => i.name).filter((name) => !used.has(name))).toEqual([]);
  });

  it('makes the indexes added since version 4 at open, without a migration a released bundle would refuse', async () => {
    const driver = nodeSqliteDriver();
    await openDb(driver, MIGRATIONS.slice(0, 1));
    for (const name of Object.keys(INDEXES)) await driver.exec(`DROP INDEX IF EXISTS ${name}`);
    const db = await openDb(driver);
    const names = (await db.all<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'index'")).map((i) => i.name);
    expect(names).toEqual(expect.arrayContaining(Object.keys(INDEXES)));
    expect(Number(await getMeta(db, META.schemaVersion))).toBeLessThanOrEqual(RELEASED.version);
  });

  it('rebuilds the views for an install made before projects remembered raised estimates', async () => {
    const driver = nodeSqliteDriver();
    await openDb(driver, MIGRATIONS.slice(0, 1));
    const db = await openDb(driver);
    expect(await db.all('SELECT estimates_raised_at FROM project')).toEqual([]);
  });

  it('applies only new migrations, keeps the device id, and rolls back a failed one', async () => {
    const driver = nodeSqliteDriver();
    const db = await openDb(driver);
    const device = await getMeta(db, META.deviceId);
    const top = MIGRATIONS.length;
    const next: Migration[] = [...MIGRATIONS, { version: top + 1, statements: ['CREATE TABLE extra (x)'] }];
    const db2 = await openDb(driver, next);
    expect(await getMeta(db2, META.schemaVersion)).toBe(String(top + 1));
    expect(await getMeta(db2, META.deviceId)).toBe(device);
    await openDb(driver, next);

    const bad: Migration[] = [...next, { version: top + 2, statements: ['CREATE TABLE half (x)', 'NOT SQL'] }];
    await expect(openDb(driver, bad)).rejects.toThrow();
    expect(await getMeta(db2, META.schemaVersion)).toBe(String(top + 1));
    expect(await db2.all("SELECT 1 FROM sqlite_master WHERE name = 'half'")).toEqual([]);

    // An app older than the database still opens it, unless a migration said older apps can't read what it wrote.
    await openDb(driver, MIGRATIONS);
    const breaking: Migration[] = [...next, { version: top + 2, statements: ['CREATE TABLE other (x)'], breaking: true }];
    await openDb(driver, breaking);
    expect(await getMeta(db2, META.minAppSchema)).toBe(String(top + 2));
    await openDb(driver, breaking);
    await expect(openDb(driver, next)).rejects.toThrow(/newer/);
  });

  it('stays readable by the released bundle a failed update rolls back to', async () => {
    const driver = nodeSqliteDriver();
    const db = await openDb(driver);
    await transact(db, clock, (w) => w.create('task', { kind: 'inbox', title: 'Paint the fence' }, 't1'));
    // That bundle refuses a version above its own and otherwise migrates nothing, so it reads the views as left here.
    expect(Number(await getMeta(db, META.schemaVersion))).toBeLessThanOrEqual(RELEASED.version);
    for (const [type, columns] of Object.entries(RELEASED.views)) await db.all(`SELECT ${columns.join(', ')} FROM ${type}`);
    expect(await db.get(`SELECT ${RELEASED.views.task.join(', ')} FROM task`)).toMatchObject({ id: 't1', kind: 'inbox', title: 'Paint the fence' });
  });

  it('zeroes what it deletes, so a removed value leaves nothing in the file', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'db-'));
    try {
      const driver = nodeSqliteDriver(join(dir, 'app.db'));
      const db = await openDb(driver);
      await setMeta(db, 'note', 'Paint the fence before the rain');
      await db.run("DELETE FROM meta WHERE key = 'note'");
      await driver.close();
      expect(readFileSync(join(dir, 'app.db')).includes('Paint the fence')).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it.each([
    ['this platform', async () => nodeSqliteDriver()],
    ['SQLite Wasm', async () => sqliteWasmDriver(new (await sqlite3InitModule()).oo1.DB(':memory:'))],
  ])('turns secure_delete on at open, on %s', async (_, make) => {
    const db = await openDb(await make());
    expect(await db.all('PRAGMA secure_delete')).toEqual([{ secure_delete: 1 }]);
  });

  it('keeps every column of the version 4 views', async () => {
    const db = await openTestDb();
    for (const [type, columns] of Object.entries(RELEASED.views)) {
      const names = (await db.all<{ name: string }>(`PRAGMA table_info(${type})`)).map((c) => c.name);
      expect(names, type).toEqual(expect.arrayContaining(columns));
    }
  });

  // SQLite keeps a view's text as given, so it compares the same in each build the app uses.
  it.each([
    ['this platform', async () => nodeSqliteDriver()],
    ['SQLite Wasm', async () => sqliteWasmDriver(new (await sqlite3InitModule()).oo1.DB(':memory:'))],
  ])('writes nothing on an open that finds the views as this code makes them, on %s', async (_, make) => {
    const inner = await make();
    await openDb(inner);
    const writes: string[] = [];
    const driver: SqlDriver = {
      ...inner,
      exec: async (sql) => {
        writes.push(sql);
        await inner.exec(sql);
      },
      run: async (sql, values) => {
        writes.push(sql);
        await inner.run(sql, values);
      },
    };
    await openDb(driver);
    expect(writes).toEqual([]);

    // One view gone: only that one is made again.
    await inner.exec('DROP VIEW week_pick');
    await openDb(driver);
    expect(writes.join('\n')).toMatch(/CREATE VIEW week_pick /);
    expect(writes.join('\n')).not.toMatch(/CREATE VIEW task /);

    // One index made at open gone: only that one is made again.
    writes.length = 0;
    await inner.exec('DROP INDEX task_done');
    await openDb(driver);
    expect(writes.join('\n')).toMatch(/CREATE INDEX task_done /);
    expect(writes.join('\n')).not.toMatch(/CREATE INDEX completion_done /);
  });

  it('opens a database a newer bundle left behind, with views rebuilt from this code', async () => {
    const driver = nodeSqliteDriver();
    await openDb(driver);
    // A newer bundle added a migration and changed a view, then failed its trial.
    await driver.run('UPDATE meta SET value = ? WHERE key = ?', ['99', META.schemaVersion]);
    await driver.exec("DROP VIEW task; CREATE VIEW task AS SELECT id FROM records WHERE type = 'task'");
    const db = await openDb(driver);
    expect(await db.all('SELECT title, sort_order FROM task')).toEqual([]);
    expect(await getMeta(db, META.schemaVersion)).toBe('99');
  });

  it('keeps tags in the data through a rollback to the bundle before them, which makes the views without them', async () => {
    const driver = nodeSqliteDriver();
    const db = await openDb(driver);
    await transact(db, clock, async (w) => {
      await w.create('task', { kind: 'inbox', title: 'Buy a bike lock', tags: ['errands'] }, 't1');
      await w.create('memo', { title: 'Gift ideas', tags: ['gifts'] }, 'n1');
    });
    const views = await db.all<{ name: string; sql: string }>("SELECT name, sql FROM sqlite_master WHERE type = 'view' AND name IN ('task', 'memo')");
    const column = ", CASE WHEN json_type(data, '$.tags') = 'array' THEN json_extract(data, '$.tags') END AS tags";
    expect(views.map((v) => v.sql.includes(column))).toEqual([true, true]);

    // The bundle before makes each view from its own fields, without the column, and reads the records as it did.
    for (const v of views) await driver.exec(`DROP VIEW ${v.name}; ${v.sql.replace(column, '')}`);
    expect((await db.all<{ name: string }>('PRAGMA table_info(task)')).map((c) => c.name)).not.toContain('tags');
    expect(await db.get(`SELECT ${RELEASED.views.task.join(', ')} FROM task`)).toMatchObject({ id: 't1', title: 'Buy a bike lock' });
    expect(await getRecord(db, 'task', 't1')).toMatchObject({ tags: ['errands'] });

    // Updated again, the views read them once more.
    const again = await openDb(driver);
    expect(await again.all('SELECT tags FROM task UNION ALL SELECT tags FROM memo')).toEqual([{ tags: '["errands"]' }, { tags: '["gifts"]' }]);
  });

  it('rolls a transaction back on error and keeps working', async () => {
    const db = await openTestDb();
    await expect(
      db.transaction(async (tx) => {
        await setMeta(tx, 'k', 'v');
        throw new Error('boom');
      }),
    ).rejects.toThrow('boom');
    expect(await getMeta(db, 'k')).toBeNull();
    await setMeta(db, 'k', 'after');
    expect(await getMeta(db, 'k')).toBe('after');
  });

  it('reports the original error when the rollback fails too', async () => {
    const inner = nodeSqliteDriver();
    const db = createDb({
      ...inner,
      exec: async (sql) => {
        if (sql === 'ROLLBACK') throw new Error('no transaction is active');
        return inner.exec(sql);
      },
    });
    await expect(
      db.transaction(async () => {
        throw new Error('disk full');
      }),
    ).rejects.toThrow('disk full');
  });

  it('a throwing listener neither fails the committed write nor starves other listeners', async () => {
    const db = await openTestDb();
    const seen: DbChange[] = [];
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    db.subscribe(() => {
      throw new Error('listener bug');
    });
    db.subscribe((c) => seen.push(c));
    await expect(transact(db, clock, (w) => w.create('task', { kind: 'inbox', title: 'Paint the fence' }))).resolves.toBeTruthy();
    expect(seen).toHaveLength(1);
    quiet.mockRestore();
  });

  it("doesn't let other work interleave with a transaction on an async driver", async () => {
    const inner = nodeSqliteDriver();
    const log: string[] = [];
    const slow = {
      ...inner,
      exec: async (sql: string) => {
        log.push(sql);
        await new Promise((r) => setTimeout(r, 1));
        return inner.exec(sql);
      },
      run: async (sql: string, values: Parameters<typeof inner.run>[1]) => {
        log.push(sql);
        await new Promise((r) => setTimeout(r, 1));
        return inner.run(sql, values);
      },
    };
    const db = createDb(slow);
    await db.run('CREATE TABLE t (x)');
    log.length = 0;
    await Promise.all([
      db.transaction(async (tx) => {
        await tx.run('INSERT INTO t VALUES (1)');
        await tx.run('INSERT INTO t VALUES (2)');
      }),
      db.run('INSERT INTO t VALUES (3)'),
      db.transaction(async (tx) => {
        await tx.run('INSERT INTO t VALUES (4)');
      }),
    ]);
    expect(log).toEqual([
      'BEGIN IMMEDIATE',
      'INSERT INTO t VALUES (1)',
      'INSERT INTO t VALUES (2)',
      'COMMIT',
      'INSERT INTO t VALUES (3)',
      'BEGIN IMMEDIATE',
      'INSERT INTO t VALUES (4)',
      'COMMIT',
    ]);
  });

  it('runs a write before the reads still waiting, after the one under way, so a save never waits for every screen to read again', async () => {
    // Every change has every mounted screen read again. On prod's long history those reads took over 15 seconds on
    // desktop, and Save and exit's writes waited behind them, so planning stayed open after it.
    const inner = nodeSqliteDriver();
    const log: string[] = [];
    // The first read holds the connection until let go, so the rest queue behind it.
    let begun!: () => void;
    const reading = new Promise<void>((r) => (begun = r));
    let letGo!: () => void;
    const held = new Promise<void>((r) => (letGo = r));
    const logged = <A extends unknown[], R>(f: (sql: string, ...rest: A) => Promise<R>) => async (sql: string, ...rest: A) => {
      log.push(sql);
      if (sql === 'SELECT 1') {
        begun();
        await held;
      }
      return f(sql, ...rest);
    };
    const db = createDb({ ...inner, exec: logged(inner.exec), run: logged(inner.run), all: logged(inner.all) });
    await db.run('CREATE TABLE t (x)');
    log.length = 0;
    const first = db.all('SELECT 1');
    await reading;
    const reads = [db.all('SELECT 2'), db.all('SELECT 3')];
    const write = db.transaction(async (tx) => {
      await tx.run('INSERT INTO t VALUES (1)');
      await tx.run('INSERT INTO t VALUES (2)');
    });
    const plain = db.run('INSERT INTO t VALUES (3)');
    letGo();
    await Promise.all([first, ...reads, write, plain]);
    expect(log).toEqual([
      'SELECT 1',
      'BEGIN IMMEDIATE',
      'INSERT INTO t VALUES (1)',
      'INSERT INTO t VALUES (2)',
      'COMMIT',
      'INSERT INTO t VALUES (3)',
      'SELECT 2',
      'SELECT 3',
    ]);
  });

  it("runs none of a stopped read's statements still waiting, answering them as an empty database would", async () => {
    // A screen's read that a change has made stale is thrown away, and its statements still waiting held up every
    // screen's read of that change: on the five-year journey an Undo showed seconds late (e2e/stack/history-journey.spec.ts).
    const inner = nodeSqliteDriver();
    const log: string[] = [];
    let begun!: () => void;
    const reading = new Promise<void>((r) => (begun = r));
    let letGo!: () => void;
    const held = new Promise<void>((r) => (letGo = r));
    const all = async (sql: string, values: Parameters<typeof inner.all>[1]) => {
      log.push(sql);
      if (sql === 'SELECT 1') {
        begun();
        await held;
      }
      return inner.all(sql, values);
    };
    const db = createDb({ ...inner, all });
    const stopping = new AbortController();
    const stale = db.reading(stopping.signal);
    const first = stale.all('SELECT 1');
    await reading;
    const waiting = [stale.all('SELECT 2'), stale.get('SELECT 3')];
    const next = db.reading(new AbortController().signal).all('SELECT 4');
    stopping.abort();
    letGo();
    await expect(first).resolves.toEqual([{ 1: 1 }]);
    expect(await Promise.all(waiting)).toEqual([[], undefined]);
    await expect(next).resolves.toEqual([{ 4: 4 }]);
    expect(log).toEqual(['SELECT 1', 'SELECT 4']);
  });

  it('holds back the reads of a screen behind while asked to, and nothing else', async () => {
    const inner = nodeSqliteDriver();
    const log: string[] = [];
    const db = createDb({ ...inner, all: (sql, values) => (log.push(sql), inner.all(sql, values)) });
    const release = db.hold();
    const waiting = db.reading(new AbortController().signal, { behind: true }).all('SELECT 1');
    await db.reading(new AbortController().signal).all('SELECT 2');
    await db.transaction((tx) => tx.all('SELECT 3'));
    expect(log).toEqual(['SELECT 2', 'SELECT 3']);
    release();
    await expect(waiting).resolves.toEqual([{ 1: 1 }]);
    expect(log).toEqual(['SELECT 2', 'SELECT 3', 'SELECT 1']);
  });

  it("shares the tag list between screens' reads, so stopping one stops no other", async () => {
    const db = await openTestDb();
    const stopping = new AbortController();
    const one = cachedTagList(db.reading(stopping.signal));
    expect(cachedTagList(db.reading(new AbortController().signal))).toBe(one);
    expect(cachedTagList(db)).toBe(one);
  });
});

describe('records', () => {
  const outbox = (db: Awaited<ReturnType<typeof openTestDb>>) =>
    db.all<{ record_id: string; type: string; field: string; clock: string }>('SELECT * FROM outbox ORDER BY record_id, field');

  it('makes ids that sort by creation time', () => {
    const c = fixedClock(1000);
    const first = newId(c);
    c.set(2000);
    const second = newId(c);
    expect(first).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(first < second).toBe(true);
  });

  it('keeps added order for ids made in the same millisecond, and when the wall clock steps back', () => {
    const c = fixedClock('2031-01-01T00:00:00Z');
    const ids = Array.from({ length: 5000 }, () => newId(c));
    c.set('2030-01-01T00:00:00Z');
    ids.push(newId(c));
    expect(ids).toEqual([...ids].sort());
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids.slice(-2)) expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  });

  it('writes the record, a clock per field, and the outbox together', async () => {
    const db = await openTestDb();
    const id = await transact(db, clock, (w) => w.create('task', { kind: 'inbox', title: 'Paint the fence' }));
    const row = (await db.get<{ type: string; data: string; clocks: string }>('SELECT * FROM records'))!;
    expect(row.type).toBe('task');
    expect(JSON.parse(row.data)).toEqual({ kind: 'inbox', title: 'Paint the fence' });
    const clocks = JSON.parse(row.clocks);
    expect(Object.keys(clocks).sort()).toEqual(['kind', 'title']);
    const out = await outbox(db);
    expect(out.map((o) => [o.record_id, o.type, o.field, o.clock])).toEqual([
      [id, 'task', 'kind', clocks.kind],
      [id, 'task', 'title', clocks.title],
    ]);
    expect(await getMeta(db, META.clock)).toBe(clocks.title);
  });

  it('saves a description and a note with every control dropped and every line break as \\n, by every write', async () => {
    const db = await openTestDb();
    // Every C0 character, with CRLF and the two Unicode line breaks: only tab and line breaks are left.
    const typed = `a${Array.from({ length: 32 }, (_, i) => String.fromCharCode(i)).join('')}\r\nb\rc\u2028d\u2029e`;
    const saved = 'a\t\n\n\nb\nc\nd\ne';
    await transact(db, clock, async (w) => {
      await w.create('task', { kind: 'inbox', title: 'Made', notes: typed }, 'made');
      await w.create('task', { kind: 'inbox', title: 'Set' }, 'set');
      await w.set('task', 'set', { notes: typed });
      await w.create('task', { kind: 'inbox', title: 'Many' }, 'many');
      await w.setMany([{ type: 'task', id: 'many', fields: { notes: typed } }]);
      await w.create('memo', { title: 'Note', body: typed, saved_on: '2026-11-07', home: null }, 'memo');
      await w.create('task', { kind: 'inbox', title: 'Only controls', notes: '\x01\x02' }, 'empty');
    });
    for (const id of ['made', 'set', 'many']) expect((await getRecord(db, 'task', id))!.notes).toBe(saved);
    expect((await getRecord(db, 'memo', 'memo'))!.body).toBe(saved);
    expect((await getRecord(db, 'task', 'empty'))!.notes).toBeNull();
  });

  it('an automatic write creates with the lowest clock, so any device’s write wins, but changes a record already here like any edit', async () => {
    const db = await openTestDb();
    const device = (await getMeta(db, META.deviceId))!;
    await transact(db, clock, (w) => w.automatic.create('task', { kind: 'inbox', title: 'Paint the fence' }, 'auto'));
    const lowest = formatClock({ wall: 0, counter: 0, device });
    expect(JSON.parse((await db.get<{ clocks: string }>("SELECT clocks FROM records WHERE id = 'auto'"))!.clocks)).toEqual({ kind: lowest, title: lowest });
    expect(await getMeta(db, META.clock)).toBeNull();
    await applyRemote(db, [{ type: 'task', id: 'auto', fields: { title: { v: 'Fix the gate', c: formatClock({ wall: 1, counter: 0, device: 'other' }) } } }]);
    expect((await getRecord(db, 'task', 'auto'))?.title).toBe('Fix the gate');

    await transact(db, clock, (w) => w.automatic.create('task', { title: 'Write the report' }, 'auto'));
    const clocks = JSON.parse((await db.get<{ clocks: string }>("SELECT clocks FROM records WHERE id = 'auto'"))!.clocks);
    expect(clocks.title).toBe(await getMeta(db, META.clock));
    expect(parseClock(clocks.title).wall).toBe(clock.now());
  });

  it('commits nothing when any part of a transaction fails', async () => {
    const db = await openTestDb();
    const events: DbChange[] = [];
    db.subscribe((c) => events.push(c));
    await expect(
      transact(db, clock, async (w) => {
        await w.create('task', { kind: 'inbox', title: 'Paint the fence' });
        throw new Error('boom');
      }),
    ).rejects.toThrow('boom');
    expect(await db.all('SELECT * FROM records')).toEqual([]);
    expect(await outbox(db)).toEqual([]);
    expect(await getMeta(db, META.clock)).toBeNull();
    expect(events).toEqual([]);
  });

  it('replaces the outbox row on re-edit, and returns old values for undo', async () => {
    const db = await openTestDb();
    const id = await transact(db, clock, (w) => w.create('task', { kind: 'inbox', title: 'One' }));
    const before = await outbox(db);
    const prev = await transact(db, clock, (w) => w.set('task', id, { title: 'Two', estimate_min: 30 }));
    expect(prev).toEqual({ title: 'One', estimate_min: null });
    const after = await outbox(db);
    expect(after.map((o) => o.field)).toEqual(['estimate_min', 'kind', 'title']);
    expect(after.find((o) => o.field === 'title')!.clock > before.find((o) => o.field === 'title')!.clock).toBe(true);
    await transact(db, clock, (w) => w.set('task', id, prev));
    const task = await getRecord(db, 'task', id);
    expect(task).toMatchObject({ title: 'One', estimate_min: null });
  });

  it('skips writes that change nothing', async () => {
    const db = await openTestDb();
    const id = await transact(db, clock, (w) => w.create('task', { kind: 'inbox', title: 'One' }));
    const clocksBefore = await getMeta(db, META.clock);
    const events: DbChange[] = [];
    db.subscribe((c) => events.push(c));
    await transact(db, clock, (w) => w.set('task', id, { title: 'One', estimate_min: undefined }));
    expect(await getMeta(db, META.clock)).toBe(clocksBefore);
    expect(events).toEqual([]);
  });

  it('refuses to set a missing record, to change an id, or to reuse an id across types', async () => {
    const db = await openTestDb();
    await expect(transact(db, clock, (w) => w.set('task', 'nope', { title: 'x' }))).rejects.toThrow(/No task/);
    const id = await transact(db, clock, (w) => w.create('task', { kind: 'inbox', title: 'x' }));
    await expect(transact(db, clock, (w) => w.set('project', id, { title: 'x' }))).rejects.toThrow(/is a task/);
    await expect(transact(db, clock, (w) => w.create('project', { title: 'x' }, id))).rejects.toThrow(/is a task/);
    await expect(transact(db, clock, (w) => w.set('task', id, { id: 'other' } as never))).rejects.toThrow(/cannot be changed/);
    await expect(transact(db, clock, (w) => w.create('task', { title: 'x' }, 'has space'))).rejects.toThrow(/Invalid/);
  });

  it('soft deletes, and hides deleted records unless asked', async () => {
    const db = await openTestDb();
    const id = await transact(db, clock, (w) => w.create('task', { kind: 'inbox', title: 'x' }));
    await transact(db, clock, (w) => w.delete('task', id));
    expect(await listRecords(db, 'task')).toEqual([]);
    const [kept] = await listRecords(db, 'task', { includeDeleted: true });
    expect(kept!.deleted_at).toBe('2026-11-02T15:00:00Z');
    expect((await outbox(db)).map((o) => o.field)).toContain('deleted_at');
    await transact(db, clock, (w) => w.set('task', id, { deleted_at: null }));
    expect(await listRecords(db, 'task')).toHaveLength(1);
  });

  it('reads records of a type by id, deleted ones too, in reads small enough for any SQLite', async () => {
    const db = await openTestDb();
    const ids = await transact(db, clock, async (w) => {
      const made = [];
      for (let i = 0; i < 1001; i++) made.push(await w.create('task', { kind: 'inbox', title: `Item ${i}` }));
      await w.delete('task', made[0]!);
      return made;
    });
    expect(await getRecords(db, 'task', [])).toEqual([]);
    const found = await getRecords(db, 'task', [...ids, ids[1]!, 'missing']);
    expect(found.map((t) => t.id).sort()).toEqual([...ids].sort());
    expect(found.find((t) => t.id === ids[0])!.deleted_at).toBe('2026-11-02T15:00:00Z');
    expect(await getRecords(db, 'project', ids.slice(0, 3))).toEqual([]);
  });

  it('keeps unknown fields from a newer app version when editing', async () => {
    const db = await openTestDb();
    await applyRemote(db, [{ type: 'task', id: 't', fields: { title: { v: 'x', c: formatClock({ wall: 1, counter: 0, device: 'o' }) }, future_field: { v: 1, c: formatClock({ wall: 1, counter: 0, device: 'o' }) } } }]);
    await transact(db, clock, (w) => w.set('task', 't', { title: 'y' }));
    expect(await getRecord(db, 'task', 't')).toMatchObject({ title: 'y', future_field: 1 });
  });

  it('merges a repeated deterministic id into one record', async () => {
    const db = await openTestDb();
    await transact(db, clock, (w) => setWeekPick(w, '2026-11-02', 't1', 60));
    await transact(db, clock, (w) => setWeekPick(w, '2026-11-02', 't1', 30));
    await transact(db, clock, (w) => w.delete('week_pick', weekPickId('2026-11-02', 't1')));
    expect(await listRecords(db, 'week_pick')).toEqual([]);
    await transact(db, clock, (w) => setWeekPick(w, '2026-11-02', 't1', 45));
    const picks = await listRecords(db, 'week_pick');
    expect(picks).toHaveLength(1);
    expect(picks[0]).toMatchObject({ id: weekPickId('2026-11-02', 't1'), minutes: 45, deleted_at: null });
    expect(picks[0]).not.toHaveProperty('skipped');
    // The id older versions gave the same finish, so theirs and this one's merge.
    expect(occurrenceId('t1', '2026-11-02')).toBe('occ-done:t1:2026-11-02');
  });

  it('exposes outcomes by block id through the view', async () => {
    const db = await openTestDb();
    await transact(db, clock, (w) => w.create('block_outcome', { result: 'done', answered_at: '2026-11-02T15:00:00Z' }, outcomeId('b1')));
    expect(await db.get('SELECT block_id, result FROM block_outcome')).toEqual({ block_id: 'b1', result: 'done' });
  });

  it('fills settings defaults and merges writes into one record', async () => {
    const db = await openTestDb();
    const fresh = await getSettings(db);
    expect(fresh.availability).toEqual([{ days: 'all', from: 1320, to: 420, projects: true, one_offs: true }]);
    expect(fresh.plan_cadence?.unit).toBe('quarters');
    await transact(db, clock, (w) => updateSettings(w, { one_offs_weekly_aim: 180 }));
    await transact(db, clock, (w) => updateSettings(w, { plan_cadence: null }));
    const saved = await getSettings(db);
    expect(saved).toMatchObject({ one_offs_weekly_aim: 180, plan_cadence: null, reminders: { check_in_delay_min: 5 } });
    expect(await listRecords(db, 'settings')).toHaveLength(1);
  });

  it('reads a stretch stored as null, as an Undo of a first plan once left it, as none planned', async () => {
    const db = await openTestDb();
    await transact(db, clock, (w) => updateSettings(w, { plan_stretch: null as unknown as PlanStretch }));
    expect((await getSettings(db)).plan_stretch).toEqual({});
  });

  it('announces local changes after commit, with the records written', async () => {
    const db = await openTestDb();
    const events: DbChange[] = [];
    db.subscribe(async (c) => {
      events.push(c);
    });
    const ids = await transact(db, clock, async (w) => {
      const written = [await w.create('task', { kind: 'inbox', title: 'x' }), await w.create('objective', { title: 'y', state: 'active' })];
      expect(events).toEqual([]);
      return written;
    });
    // Neither wrote tags, so a screen's tag list needn't be read again.
    expect(events).toEqual([{ source: 'local', ids, tags: false }]);
  });
});

describe('applyRemote', () => {
  const c = (wall: number, device = 'remote') => formatClock({ wall, counter: 0, device });

  it('keeps the higher clock per field, so edits to different fields both survive', async () => {
    const db = await openTestDb();
    const local = fixedClock(1000);
    const id = await transact(db, local, (w) => w.create('task', { kind: 'one_off', title: 'Local' }));
    local.set(5000);
    await transact(db, local, (w) => w.set('task', id, { title: 'Local later' }));
    const applied = await applyRemote(db, [
      { type: 'task', id, fields: { title: { v: 'Remote older', c: c(3000) }, done_at: { v: '2026-11-02T10:00:00Z', c: c(3000) } } },
    ]);
    expect(applied).toBe(1);
    expect(await getRecord(db, 'task', id)).toMatchObject({ title: 'Local later', done_at: '2026-11-02T10:00:00Z' });
  });

  it('converges in any delivery order, and repeats change nothing', async () => {
    const changes: RecordChange[] = [
      { type: 'task', id: 't', fields: { title: { v: 'A', c: c(1000, 'a') }, link: { v: 'x', c: c(5000, 'a') } } },
      { type: 'task', id: 't', fields: { title: { v: 'B', c: c(2000, 'b') }, link: { v: 'y', c: c(5000, 'b') } } },
      { type: 'task', id: 't', fields: { deleted_at: { v: '2026-01-01T00:00:00Z', c: c(1500, 'c') }, title: { v: 'C', c: c(1500, 'c') } } },
    ];
    const orders = [[0, 1, 2], [2, 1, 0], [1, 2, 0], [1, 0, 2], [0, 0, 2, 1, 1]];
    const results = [];
    // One change at a time, and each order as one page, where the same record comes more than once.
    for (const page of [false, true]) {
      for (const order of orders) {
        const db = await openTestDb();
        if (page) await applyRemote(db, order.map((i) => changes[i]!));
        else for (const i of order) await applyRemote(db, [changes[i]!]);
        const row = await db.get<{ data: string; clocks: string }>('SELECT data, clocks FROM records');
        const sorted = (json: string) => JSON.stringify(Object.entries(JSON.parse(json)).sort());
        results.push([sorted(row!.data), sorted(row!.clocks)].join());
      }
    }
    expect(new Set(results).size).toBe(1);
    expect(results[0]).toContain('"B"');
    expect(results[0]).toContain('"y"');
  });

  it('removes a pending outbox row only for the field that lost, and writes after sort above', async () => {
    const db = await openTestDb();
    const local = fixedClock(1000);
    const id = await transact(db, local, (w) => w.create('task', { kind: 'one_off', title: 'Local' }));
    await applyRemote(db, [{ type: 'task', id, fields: { title: { v: 'Newer', c: c(9000) } } }]);
    const rows = await db.all<{ field: string }>('SELECT field FROM outbox');
    expect(rows.map((r) => r.field)).toEqual(['kind']);
    await transact(db, local, (w) => w.set('task', id, { title: 'Mine' }));
    const clocks = JSON.parse((await db.get<{ clocks: string }>('SELECT clocks FROM records'))!.clocks);
    expect(clocks.title > c(9000)).toBe(true);
  });

  it('ignores malformed clocks, and keeps unknown types for a newer app', async () => {
    const db = await openTestDb();
    const n = await applyRemote(db, [
      { type: 'task', id: 't', fields: { title: { v: 'x', c: 'garbage' } } },
      { type: 'future_type', id: 'f', fields: { a: { v: 1, c: c(1) } } },
    ]);
    expect(n).toBe(1);
    expect(await db.all('SELECT id, type FROM records')).toEqual([{ id: 'f', type: 'future_type' }]);
    await transact(db, clock, (w) => w.create('task', { kind: 'inbox', title: 'still works' }));
  });

  it('keeps a pending outbox row when the remote field loses, or is its own echo', async () => {
    const db = await openTestDb();
    const local = fixedClock(5000);
    const id = await transact(db, local, (w) => w.create('task', { kind: 'one_off', title: 'Local' }));
    const row = (await db.get<{ clock: string }>("SELECT clock FROM outbox WHERE field = 'title'"))!;
    expect(await applyRemote(db, [{ type: 'task', id, fields: { title: { v: 'Older', c: c(3000) } } }])).toBe(0);
    expect(await applyRemote(db, [{ type: 'task', id, fields: { title: { v: 'Local', c: row.clock } } }])).toBe(0);
    expect(await db.get("SELECT clock FROM outbox WHERE field = 'title'")).toEqual(row);
    expect(await getRecord(db, 'task', id)).toMatchObject({ title: 'Local' });
  });

  it('merges a delete as a field: a later edit elsewhere survives, and a later undelete wins', async () => {
    const db = await openTestDb();
    const deleted = '2026-01-01T00:00:00Z';
    await applyRemote(db, [{ type: 'task', id: 't', fields: { title: { v: 'x', c: c(1000) }, deleted_at: { v: deleted, c: c(2000) } } }]);
    expect(await listRecords(db, 'task')).toEqual([]);
    await applyRemote(db, [{ type: 'task', id: 't', fields: { title: { v: 'y', c: c(3000) } } }]);
    expect((await listRecords(db, 'task', { includeDeleted: true }))[0]).toMatchObject({ title: 'y', deleted_at: deleted });
    await applyRemote(db, [{ type: 'task', id: 't', fields: { deleted_at: { v: null, c: c(4000) } } }]);
    expect(await listRecords(db, 'task')).toHaveLength(1);
  });

  it('skips a malformed change instead of failing the whole batch, which would block sync for good', async () => {
    const db = await openTestDb();
    const bad = [
      { type: 'task', id: 'has space', fields: { title: { v: 'x', c: c(1) } } },
      { type: 'task', id: 'no-fields' },
      { id: 'no-type', fields: { title: { v: 'x', c: c(1) } } },
      { type: 'task', id: 'null-field', fields: { title: null, link: { v: 'kept', c: c(1) } } },
    ] as unknown as RecordChange[];
    expect(await applyRemote(db, bad)).toBe(1);
    expect(await db.all('SELECT id FROM records')).toEqual([{ id: 'null-field' }]);
  });

  it('announces remote changes as remote, and nothing when nothing changed', async () => {
    const db = await openTestDb();
    const events: DbChange[] = [];
    db.subscribe((e) => events.push(e));
    const change = { type: 'task', id: 't', fields: { title: { v: 'x', c: c(1) } } };
    await applyRemote(db, [change]);
    await applyRemote(db, [change]);
    await applyRemote(db, [{ ...change, fields: { title: { v: 'y', c: c(2) } } }], { landing: true });
    expect(events).toEqual([
      { source: 'remote', ids: ['t'], tags: false },
      { source: 'remote', ids: ['t'], tags: false, landing: true },
    ]);
  });

  // A first sync applies tens of thousands of records, and on the Mac and the iPhone every statement crosses a bridge.
  const drivers: [string, () => Promise<SqlDriver>][] = [
    ['this platform', async () => nodeSqliteDriver()],
    ['SQLite Wasm', async () => sqliteWasmDriver(new (await sqlite3InitModule()).oo1.DB(':memory:'))],
  ];
  const history = historyChanges({ weeks: 16 });
  const pages = (changes: readonly RecordChange[], size: number) =>
    Array.from({ length: Math.ceil(changes.length / size) }, (_, i) => changes.slice(i * size, (i + 1) * size));
  // Some of the history first, and a local edit that a later remote change beats, so the outbox has a row to lose.
  async function started(driver: SqlDriver) {
    const db = await openDb(driver);
    // The same device in both, so their clocks compare.
    await setMeta(db, META.deviceId, 'here');
    for (const change of history.slice(0, 50)) await applyRemote(db, [change]);
    const seen = parseClock(history[49]!.fields.title?.c ?? Object.values(history[49]!.fields)[0]!.c).wall;
    // One with no description, so the one made here stays this device's to send.
    const late = history.slice(50).find((c) => c.type === 'task' && c.fields.title && !c.fields.notes && parseClock(c.fields.title.c).wall > seen)!;
    await transact(db, fixedClock(0), (w) => w.create('task', { kind: 'inbox', title: 'Mine', notes: 'Bring gloves' }, late.id));
    return db;
  }
  const contents = async (db: Db) => ({
    records: await db.all('SELECT id, type, data, clocks FROM records ORDER BY id'),
    outbox: await db.all('SELECT record_id, type, field, clock FROM outbox ORDER BY record_id, field'),
    clock: await getMeta(db, META.clock),
  });

  it.each(drivers)('applies a page at once to the same rows as one change at a time, on %s', async (_, make) => {
    const paged = await started(await make());
    const single = await started(await make());
    let pagedFields = 0;
    let singleFields = 0;
    for (const page of pages(history.slice(50), 500)) pagedFields += await applyRemote(paged, page);
    for (const change of history.slice(50)) singleFields += await applyRemote(single, [change]);
    expect(pagedFields).toBe(singleFields);
    const after = await contents(paged);
    expect(after).toEqual(await contents(single));
    // The remote title won, so its outbox row went, and the notes made here still wait to go.
    expect(after.outbox.map((r) => r.field)).toContain('notes');
    expect(after.outbox.map((r) => r.field)).not.toContain('title');
  });

  it.each(drivers)('applies a page of 2,000 in at most 10 statements, with an empty outbox or not, on %s', async (_, make) => {
    for (const pending of [false, true]) {
      const inner = await make();
      const db = pending ? await started(inner) : await openDb(inner);
      let statements = 0;
      const counted: SqlDriver = {
        exec: async (sql) => void (statements++, await inner.exec(sql)),
        all: async (sql, values) => (statements++, inner.all(sql, values)),
        run: async (sql, values) => void (statements++, await inner.run(sql, values)),
        close: () => inner.close(),
      };
      const page = history.slice(50, 2050);
      expect(page).toHaveLength(2000);
      await applyRemote(createDb(counted), page);
      expect(statements, pending ? 'with a pending outbox' : 'with an empty outbox').toBeLessThanOrEqual(10);
      expect((await contents(db)).records.length).toBeGreaterThanOrEqual(2000);
    }
  });
});

// Many records written at once, as a tag's rename writes them: a few statements however many records, where set takes
// three each, and on the Mac and the iPhone each statement crosses a bridge.
describe('setMany', () => {
  const drivers: [string, () => Promise<SqlDriver>][] = [
    ['this platform', async () => nodeSqliteDriver()],
    ['SQLite Wasm', async () => sqliteWasmDriver(new (await sqlite3InitModule()).oo1.DB(':memory:'))],
  ];
  // A year: about 2,600 tasks and notes, more than one chunk of 2,000.
  const history = historyChanges({ weeks: 52, now: Date.parse('2026-11-18T15:30:00Z') });
  const items = history.filter((c) => c.type === 'task' || c.type === 'memo');
  const writes = items.map((c, i) => ({ type: c.type as 'task' | 'memo', id: c.id, fields: i % 7 ? { tags: ['moved'] } : { tags: ['moved'], title: `Item ${i}` } }));
  const later = fixedClock('2030-01-01T00:00:00Z');
  const WALL = String(Date.parse('2030-01-01T00:00:00Z'));
  async function seeded(driver: SqlDriver) {
    const db = await openDb(driver);
    // The same device in both, so their clocks compare.
    await setMeta(db, META.deviceId, 'here');
    await applyRemote(db, history);
    return db;
  }
  // Every clock written now reads the same, since set ticks once a record and setMany once in all.
  const contents = async (db: Db) => {
    const now = (text: string | null) => text?.replaceAll(new RegExp(`${WALL}-\\d{6}-here`, 'g'), 'now') ?? null;
    return {
      records: (await db.all<{ id: string; type: string; data: string; clocks: string }>('SELECT id, type, data, clocks FROM records ORDER BY id')).map((r) => ({ ...r, clocks: now(r.clocks) })),
      outbox: (await db.all<{ record_id: string; type: string; field: string; clock: string }>('SELECT record_id, type, field, clock FROM outbox ORDER BY record_id, field')).map((r) => ({ ...r, clock: now(r.clock) })),
      clock: now(await getMeta(db, META.clock)),
    };
  };

  it.each(drivers)('leaves the same records, outbox and clock as set, across chunks and with expiries to fill in, on %s', async (_, make) => {
    // Records from before retention carry no expiry, so each closed or deleted one falls back to set for its refresh.
    configureRetention({ scheduling: parsePeriod('P2Y'), closed: parsePeriod('P5Y'), deleted: parsePeriod('P30D') });
    try {
      const many = await seeded(await make());
      const one = await seeded(await make());
      const replaced = await transact(many, later, (w) => w.setMany(writes));
      const replacedOne = await transact(one, later, async (w) => {
        const out: Record<string, unknown>[] = [];
        for (const { type, id, fields } of writes) out.push(await w.set(type, id, fields));
        return out;
      });
      expect(replaced).toEqual(replacedOne);
      expect(await contents(many)).toEqual(await contents(one));
      // One clock on every record whose tags it wrote.
      const clocks = await many.all<{ clock: string }>("SELECT DISTINCT clock FROM outbox WHERE field = 'tags'");
      expect(clocks).toHaveLength(1);
      expect(await getMeta(many, META.clock)).toBe(clocks[0]!.clock);
      // Undo, the values it replaced, written back the same way.
      await transact(many, later, (w) => w.setMany(writes.map((write, i) => ({ ...write, fields: replaced[i]! }))));
      await transact(one, later, async (w) => {
        for (const [i, { type, id }] of writes.entries()) await w.set(type, id, replacedOne[i]!);
      });
      expect(await contents(many)).toEqual(await contents(one));
    } finally {
      configureRetention(null);
    }
  }, 120_000);

  it.each(drivers)('writes about 2,600 records in a few statements, on %s', async (_, make) => {
    const inner = await make();
    const db = await seeded(inner);
    let statements = 0;
    const counted: SqlDriver = {
      exec: async (sql) => void (statements++, await inner.exec(sql)),
      all: async (sql, values) => (statements++, inner.all(sql, values)),
      run: async (sql, values) => void (statements++, await inner.run(sql, values)),
      close: () => inner.close(),
    };
    expect(writes.length).toBeGreaterThan(2000);
    await transact(createDb(counted), later, (w) => w.setMany(writes));
    expect(statements).toBeLessThanOrEqual(12);
    expect(await db.get("SELECT COUNT(*) AS n FROM records WHERE json_extract(data, '$.tags[0]') = 'moved'")).toEqual({ n: writes.length });
  }, 120_000);

  it('refuses a record that is not there or not of its type, writing nothing', async () => {
    const db = await openTestDb();
    await transact(db, later, (w) => w.create('task', { kind: 'inbox', title: 'Buy a bike lock' }, 't'));
    await expect(transact(db, later, (w) => w.setMany([{ type: 'task', id: 't', fields: { tags: ['x'] } }, { type: 'task', id: 'missing', fields: { tags: ['x'] } }]))).rejects.toThrow('No task record missing');
    await expect(transact(db, later, (w) => w.setMany([{ type: 'memo', id: 't', fields: { tags: ['x'] } }]))).rejects.toThrow('Record t is a task, not a memo');
    expect((await getRecord(db, 'task', 't'))?.tags).toBeUndefined();
  });

  it('announces the records it wrote, so what keeps a copy of them, such as the search list, takes the change', async () => {
    const db = await openTestDb();
    await transact(db, later, async (w) => {
      await w.create('task', { kind: 'inbox', title: 'Buy a bike lock', tags: ['town'] }, 'a');
      await w.create('task', { kind: 'inbox', title: 'Post office', tags: ['town'] }, 'b');
    });
    const events: DbChange[] = [];
    db.subscribe(async (c) => {
      events.push(c);
    });
    await transact(db, later, (w) => w.setMany(['a', 'b'].map((id) => ({ type: 'task' as const, id, fields: { tags: ['errands'] } }))));
    // It wrote tags, so the screens' tag list is read again.
    expect(events).toEqual([{ source: 'local', ids: ['a', 'b'], tags: true }]);
  });
});

describe('boundaries', () => {
  it('core imports nothing from the UI or platform layers, outside tests', () => {
    for (const file of readdirSync(__dirname)) {
      if (!file.endsWith('.ts') || file.endsWith('.test.ts')) continue;
      const source = readFileSync(join(__dirname, file), 'utf8');
      expect(source, file).not.toMatch(/from '\.\.\//);
      expect(source, file).not.toMatch(/from 'react/);
    }
  });
});
