import sqlite3InitModule from '@sqlite.org/sqlite-wasm';
import { beforeAll, describe, expect, it } from 'vitest';
import type { Sqlite3Static } from '@sqlite.org/sqlite-wasm';
import { fixedClock } from '../core/clock';
import { META, openDb, setMeta } from '../core/db';
import type { Db } from '../core/db';
import { transact } from '../core/records';
import { secondCopy } from './second-copy';
import { databaseFrom, sqliteWasmDriver } from './sqlite-wasm-driver';

// What becomes of the copy a load without OPFS kept in IndexedDB, once OPFS is back (opfs.worker.ts).
describe('a copy of the database, as the file IndexedDB keeps', () => {
  let sqlite3: Sqlite3Static;
  beforeAll(async () => void (sqlite3 = await sqlite3InitModule()));
  const clock = fixedClock('2026-11-02T09:00:00Z');

  async function file(change: (db: Db) => Promise<unknown>): Promise<Uint8Array> {
    const sqlite = databaseFrom(sqlite3);
    await change(await openDb(sqliteWasmDriver(sqlite)));
    return sqlite3.capi.sqlite3_js_db_export(sqlite);
  }
  const photo = async (db: Db) => {
    await transact(db, clock, async (w) => {
      await w.create('task', { kind: 'inbox', title: 'Fix the gate' }, 't');
      await w.create('attachment', { task_id: 't', kind: 'photo', name: 'Gate.jpg', size: 3, type: 'image/jpeg', sha256: 'x' }, 'photo');
    });
    // Their records synced.
    await db.run('DELETE FROM outbox');
  };

  const unsent = (db: Db) => transact(db, clock, (w) => w.create('task', { kind: 'inbox', title: 'Paint the fence' }));

  it('goes once nothing in it is waiting to sync, or to upload from here', async () => {
    const synced = await file(async (db) => {
      await unsent(db);
      await db.run('DELETE FROM outbox');
    });
    expect(await secondCopy(sqlite3, synced, [], true)).toBe('go');
    // A photo another device has yet to upload.
    expect(await secondCopy(sqlite3, await file(photo), [], true)).toBe('go');
    expect(await secondCopy(sqlite3, await file(photo), ['photo'], true)).toBe('open');
    expect(await secondCopy(sqlite3, await file(unsent), [], true)).toBe('open');
  });

  it('with nobody signed in, is opened only when it had synced, so it holds the whole plan', async () => {
    expect(await secondCopy(sqlite3, await file(unsent), [], false)).toBe('leave');
    const whole = await file(async (db) => {
      await unsent(db);
      await setMeta(db, META.lastSyncAt, '2026-11-02T09:00:00Z');
    });
    expect(await secondCopy(sqlite3, whole, [], false)).toBe('open');
  });

  it("can't be told when the file can't be read", async () => {
    await expect(secondCopy(sqlite3, new Uint8Array(8192).fill(7), [], true)).rejects.toThrow();
  });
});
