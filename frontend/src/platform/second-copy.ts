// The copy of the database a load without OPFS keeps in IndexedDB (web.ts). OPFS's worker asks this before it lets the copy
// go, and loads it only then.

import type { Sqlite3Static } from '@sqlite.org/sqlite-wasm';
import { openDb } from '../core/db';
import { unsyncedIds } from '../core/sync';
import { databaseFrom, sqliteWasmDriver } from './sqlite-wasm-driver';

/** Whether it holds a change that hasn't synced, or one of these files, those this browser keeps, that hasn't uploaded. */
export async function holdsUnsent(sqlite3: Sqlite3Static, file: Uint8Array, kept: readonly string[]): Promise<boolean> {
  const sqlite = databaseFrom(sqlite3, file);
  try {
    return (await unsyncedIds(await openDb(sqliteWasmDriver(sqlite)), kept)).length > 0;
  } finally {
    sqlite.close();
  }
}
