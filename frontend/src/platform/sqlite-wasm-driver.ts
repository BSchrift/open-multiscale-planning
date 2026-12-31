// SqlDriver over SQLite's own WebAssembly build, which the web app runs on OPFS in a worker (opfs.worker.ts).

import type { Database, Sqlite3Static } from '@sqlite.org/sqlite-wasm';
import type { Row, SqlDriver, SqlValue } from '../core/db';

/** A database in memory, empty or from a whole database file. */
export function databaseFrom(sqlite3: Sqlite3Static, file?: Uint8Array): Database {
  const { capi, wasm } = sqlite3;
  const sqlite = new sqlite3.oo1.DB(':memory:');
  if (file?.byteLength) {
    // SQLite frees the copy in its memory when the database closes, and grows it as the database does.
    const flags = capi.SQLITE_DESERIALIZE_FREEONCLOSE | capi.SQLITE_DESERIALIZE_RESIZEABLE;
    sqlite.checkRc(capi.sqlite3_deserialize(sqlite, 'main', wasm.allocFromTypedArray(file), file.byteLength, file.byteLength, flags));
  }
  return sqlite;
}

export function sqliteWasmDriver(db: Database): SqlDriver {
  return {
    exec: async (sql) => void db.exec(sql),
    all: async (sql, values: SqlValue[]) => db.selectObjects(sql, values) as Row[],
    run: async (sql, values: SqlValue[]) => void db.exec({ sql, bind: values }),
    close: async () => db.close(),
  };
}
