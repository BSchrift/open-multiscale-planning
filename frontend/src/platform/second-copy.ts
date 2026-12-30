// The copy of the database a load without OPFS keeps in IndexedDB (web.ts), once OPFS works again and has the plan too.
// OPFS's worker asks what to do with it, and loads this only then.

import type { Sqlite3Static } from '@sqlite.org/sqlite-wasm';
import { getMeta, META, openDb } from '../core/db';
import { unsyncedIds } from '../core/sync';
import { databaseFrom, sqliteWasmDriver } from './sqlite-wasm-driver';

/**
 * 'go' once everything in it has synced, these files, those this browser keeps, included. Until then 'open' it in place of
 * OPFS, when it holds the whole plan, as it does from its first sync on, or someone is signed in, so it can sync. Otherwise
 * 'leave' it where it is: opened, a nearly empty copy that can't sync would hide the plan on OPFS for good.
 */
export async function secondCopy(sqlite3: Sqlite3Static, file: Uint8Array, kept: readonly string[], signedIn: boolean): Promise<'go' | 'open' | 'leave'> {
  const sqlite = databaseFrom(sqlite3, file);
  try {
    const db = await openDb(sqliteWasmDriver(sqlite));
    if ((await unsyncedIds(db, kept)).length === 0) return 'go';
    return signedIn || (await getMeta(db, META.lastSyncAt)) ? 'open' : 'leave';
  } finally {
    sqlite.close();
  }
}
