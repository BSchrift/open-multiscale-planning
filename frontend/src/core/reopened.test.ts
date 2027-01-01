import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { nodeSqliteDriver } from '../platform/node-sqlite';
import { fixedClock } from './clock';
import { openDb } from './db';
import type { Db, SqlDriver } from './db';
import { applyRemote, listRecords, transact } from './records';
import type { Writer } from './records';

// Safari ends the process that holds a page's files when it likes, and every file the page had open closes with it. A
// driver whose database file closes under it at one statement, before that ran or after, and is then open again.

const clock = fixedClock('2027-01-01T18:00:00Z');
const closed = () => Object.assign(new Error('SQLITE_IOERR: sqlite3 result code 10: disk I/O error'), { name: 'SQLite3Error' });
let folder: string;
let drivers: SqlDriver[];
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'reopened-'));
  drivers = [];
});
afterEach(async () => {
  for (const driver of drivers) await driver.close().catch(() => undefined);
  rmSync(folder, { recursive: true, force: true });
});

/** ends: the statement it closes at, counted from when it's set, and whether that one had run. opens: whether it opens again. */
function closing() {
  const at: { ends?: number; ran?: boolean; opens: boolean } = { opens: true };
  const open = () => {
    const driver = nodeSqliteDriver(join(folder, 'db.sqlite'));
    drivers.push(driver);
    return driver;
  };
  let now = open();
  let gone = false;
  let statements = 0;
  const step = async <T>(run: () => Promise<T>): Promise<T> => {
    if (gone) throw closed();
    statements++;
    if (at.ends === undefined || --at.ends > 0) return run();
    delete at.ends;
    gone = true;
    if (at.ran) await run();
    // Whatever it was part way through is undone as the file is opened again.
    await now.close();
    throw closed();
  };
  const driver: SqlDriver = {
    exec: (sql) => step(() => now.exec(sql)),
    all: (sql, values) => step(() => now.all(sql, values)),
    run: (sql, values) => step(() => now.run(sql, values)),
    close: () => now.close(),
    reopened: async (error) => {
      if (!gone || !(error instanceof Error) || !error.message.startsWith('SQLITE_IOERR') || !at.opens) return false;
      now = open();
      gone = false;
      return true;
    },
  };
  return { driver, at, statements: () => statements };
}

const titles = async (db: Db) => (await listRecords(db, 'task')).filter((t) => !t.deleted_at).map((t) => t.title).sort();

describe('a database file that closes under the app', () => {
  const changes: [string, (w: Writer) => Promise<unknown>, string[]][] = [
    ['an add', (w) => w.create('task', { kind: 'inbox', title: 'Buy stamps' }), ['Buy stamps', 'Call the bank', 'Fix the gate']],
    ['an edit', (w) => w.set('task', 'i1', { title: 'Mend the gate' }), ['Call the bank', 'Mend the gate']],
    ['a delete', (w) => w.set('task', 'i1', { deleted_at: '2027-01-01T18:00:00Z' }), ['Call the bank']],
  ];
  for (const [what, change, expected] of changes) {
    it(`saves ${what} once, whichever statement it closes at, and whether or not that had run`, async () => {
      const count = async (ends?: number, ran?: boolean) => {
        rmSync(folder, { recursive: true, force: true });
        folder = mkdtempSync(join(tmpdir(), 'reopened-'));
        const { driver, at, statements } = closing();
        const db = await openDb(driver);
        await transact(db, clock, async (w) => {
          await w.create('task', { kind: 'inbox', title: 'Fix the gate' }, 'i1');
          await w.create('task', { kind: 'inbox', title: 'Call the bank' }, 'i2');
        });
        const sent = (await db.all<{ n: number }>('SELECT COUNT(*) AS n FROM outbox'))[0]!.n;
        const heard: unknown[] = [];
        db.subscribe((c) => heard.push(c));
        const before = statements();
        if (ends !== undefined) Object.assign(at, { ends, ran });
        await transact(db, clock, change);
        const took = statements() - before;
        expect(await titles(db), `closed at ${ends}, ${ran ? 'after' : 'before'} it ran`).toEqual(expected);
        // One change said, and waiting to sync, too.
        expect(heard).toHaveLength(1);
        const waiting = (await db.all<{ n: number }>('SELECT COUNT(*) AS n FROM outbox'))[0]!.n;
        return { took, waiting: waiting - sent };
      };
      const whole = await count();
      for (let ends = 1; ends <= whole.took; ends++) for (const ran of [false, true]) expect((await count(ends, ran)).waiting, `outbox, closed at ${ends}`).toBe(whole.waiting);
    });
  }

  it('reads, and writes alone, go on as if it had not', async () => {
    const { driver, at } = closing();
    const db = await openDb(driver);
    await transact(db, clock, (w) => w.create('task', { kind: 'inbox', title: 'Fix the gate' }));
    Object.assign(at, { ends: 1 });
    expect(await titles(db)).toEqual(['Fix the gate']);
    Object.assign(at, { ends: 1, ran: true });
    await db.run("DELETE FROM meta WHERE key = 'nothing'");
    Object.assign(at, { ends: 1, ran: false });
    expect(await db.reading(new AbortController().signal).get('SELECT COUNT(*) AS n FROM records')).toEqual({ n: 1 });
  });

  it('a sync page that comes as it closes is applied once, and counted once', async () => {
    const { driver, at } = closing();
    const db = await openDb(driver);
    Object.assign(at, { ends: 3 });
    const page = [{ type: 'task' as const, id: 'r1', fields: { title: { v: 'From the phone', c: '1798826400000-000000-aaaaaaaaaaaaaaaa' }, kind: { v: 'inbox', c: '1798826400000-000000-aaaaaaaaaaaaaaaa' } } }];
    expect(await applyRemote(db, page)).toBe(2);
    expect(await titles(db)).toEqual(['From the phone']);
  });

  it('fails as it did when the file cannot be opened again, or for any other error', async () => {
    const { driver, at } = closing();
    const db = await openDb(driver);
    await expect(transact(db, clock, () => Promise.reject(new Error('A bug')))).rejects.toThrow('A bug');
    Object.assign(at, { ends: 2, opens: false });
    await expect(transact(db, clock, (w) => w.create('task', { kind: 'inbox', title: 'Buy stamps' }))).rejects.toThrow('SQLITE_IOERR');
    await expect(titles(db)).rejects.toThrow('SQLITE_IOERR');
  });
});
