// The web app's database: SQLite on the origin private file system (OPFS), so a change is on disk once it commits, and
// costs the same however long the history. Only a worker gets the synchronous file access SQLite needs, so the page
// (web.ts) sends it each statement by message. It uses SQLite's SyncAccessHandle pool VFS, which needs no cross-origin
// isolation headers, unlike its plain opfs VFS. The pool's files open in one worker at a time, and web.ts's lock across
// tabs keeps that to this one.

import sqlite3InitModule from '@sqlite.org/sqlite-wasm';
import type { SAHPoolUtil, Sqlite3Static } from '@sqlite.org/sqlite-wasm';
import wasmUrl from '@sqlite.org/sqlite-wasm/sqlite3.wasm?url';
import type { SqlDriver, SqlValue } from '../core/db';
import { sqliteWasmDriver } from './sqlite-wasm-driver';
import { FILE, get, remove } from './web-file';

/**
 * open answers false where this browser can't give SQLite synchronous access to OPFS, or where the copy in IndexedDB has
 * still to sync, and nothing else is sent: the page then opens that one.
 */
export type OpfsCall = { op: 'open' } | { op: 'exec'; sql: string } | { op: 'all' | 'run'; sql: string; values: SqlValue[] } | { op: 'close' };
export type OpfsRequest = OpfsCall & { id: number };
/** Every request gets one, with its id. */
export type OpfsResponse = { id: number; result?: unknown; error?: { name: string; message: string } };

const NAME = '/multiscale.sqlite';

let sqlite3: Sqlite3Static;
let driver: SqlDriver;

/**
 * Safari before 16.4 has access handles whose methods are async, which the pool can't use, and Safari's private windows
 * have no OPFS at all.
 */
async function syncAccess(): Promise<boolean> {
  try {
    const root = await navigator.storage.getDirectory();
    const name = `.multiscale-check-${crypto.randomUUID()}`;
    // The app is typed as a page, and a page has no sync access handles.
    const file = (await root.getFileHandle(name, { create: true })) as unknown as { createSyncAccessHandle(): Promise<{ close(): unknown }> };
    const closed = (await file.createSyncAccessHandle()).close();
    await closed;
    await root.removeEntry(name);
    return !(closed instanceof Promise);
  } catch {
    return false;
  }
}

/**
 * A reload can get here before the page it replaces has let go of the pool, so this tries for 3 seconds. Without
 * preserveOnInitFailure, a failed try deletes the pool, and every database in it.
 */
async function installPool(): Promise<SAHPoolUtil> {
  const options = { preserveOnInitFailure: true, forceReinitIfPreviouslyFailed: true };
  for (let tries = 1; ; tries++) {
    try {
      return await sqlite3.installOpfsSAHPoolVfs(options);
    } catch (err) {
      if (tries === 15) throw err;
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
  }
}

/** What to do with the copy in IndexedDB: 'leave' it, too, when it can't be read. */
async function whatNext(file: Uint8Array): Promise<'go' | 'open' | 'leave'> {
  try {
    const [{ secondCopy }, { indexedDbFiles }] = await Promise.all([import('./second-copy'), import('./attachment-files')]);
    return await secondCopy(sqlite3, file, await indexedDbFiles.ids(), !!(await get('token:auth.session')));
  } catch (err) {
    console.error('Reading the copy in IndexedDB failed:', err);
    return 'leave';
  }
}

async function open(): Promise<boolean> {
  if (!(await syncAccess())) return false;
  // The bundler's URL for the WebAssembly, which the library would otherwise look for beside itself.
  sqlite3 = await (sqlite3InitModule as unknown as (module: { locateFile(): string }) => Promise<Sqlite3Static>)({ locateFile: () => wasmUrl });
  const pool = await installPool();
  // The file a bundle from before OPFS kept: moved here for a browser that skipped the releases since, then removed, as is
  // the copy earlier OPFS releases kept there for a rollback. A failed import is tried again next time, since the file
  // stays until it has moved.
  const file = await get<Uint8Array<ArrayBuffer>>(FILE).catch(() => undefined);
  if (file?.byteLength) {
    let next: 'go' | 'open' | 'leave' = 'go';
    if (!pool.getFileNames().includes(NAME)) {
      // A journal an interrupted write left behind belongs to the database being replaced.
      pool.unlink(`${NAME}-journal`);
      await pool.importDb(NAME, file);
    } else {
      // Beside a database here, it's from a load where the browser refused OPFS, and goes only once all of it has synced.
      next = await whatNext(file);
    }
    if (next === 'open') return false;
    if (next === 'go') await remove(FILE);
  }
  driver = sqliteWasmDriver(new pool.OpfsSAHPoolDb(NAME));
  return true;
}

async function answer(call: OpfsCall): Promise<unknown> {
  switch (call.op) {
    case 'open':
      return open();
    case 'exec':
      return driver.exec(call.sql);
    case 'all':
      return driver.all(call.sql, call.values);
    case 'run':
      return driver.run(call.sql, call.values);
    case 'close':
      return driver.close();
  }
}

// Typed as a page, as above: these are a worker's globals.
const scope = self as unknown as { onmessage: (event: MessageEvent<OpfsRequest>) => void; postMessage(response: OpfsResponse): void };

scope.onmessage = async ({ data }) => {
  try {
    const result = await answer(data);
    scope.postMessage({ id: data.id, result });
  } catch (err) {
    const { name, message } = err instanceof Error ? err : new Error(String(err));
    scope.postMessage({ id: data.id, error: { name, message } });
  }
};
