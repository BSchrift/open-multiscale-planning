import sqlite3InitModule from '@sqlite.org/sqlite-wasm';
import { beforeAll, describe, expect, it } from 'vitest';
import type { Sqlite3Static } from '@sqlite.org/sqlite-wasm';
import { fixedClock } from '../core/clock';
import { openDb } from '../core/db';
import type { Db } from '../core/db';
import { transact } from '../core/records';
import { holdsUnsent } from './second-copy';
import { databaseFrom, sqliteWasmDriver } from './sqlite-wasm-driver';

// Whether the copy a load without OPFS kept in IndexedDB may go once OPFS is back (opfs.worker.ts).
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

  it('holds something unsent while a change is waiting to sync', async () => {
    const waiting = await file((db) => transact(db, clock, (w) => w.create('task', { kind: 'inbox', title: 'Paint the fence' })));
    expect(await holdsUnsent(sqlite3, waiting, [])).toBe(true);
    const synced = await file(async (db) => {
      await transact(db, clock, (w) => w.create('task', { kind: 'inbox', title: 'Paint the fence' }));
      await db.run('DELETE FROM outbox');
    });
    expect(await holdsUnsent(sqlite3, synced, [])).toBe(false);
  });

  it('holds something unsent while a photo kept here is waiting to upload, and not for one on another device', async () => {
    expect(await holdsUnsent(sqlite3, await file(photo), ['photo'])).toBe(true);
    expect(await holdsUnsent(sqlite3, await file(photo), [])).toBe(false);
  });

  it("can't be told when the file can't be read", async () => {
    await expect(holdsUnsent(sqlite3, new Uint8Array(8192).fill(7), [])).rejects.toThrow();
  });
});
