// The browser build: the web app on the environment's zone, `vite dev` and Playwright screens. Its database is SQLite on
// the origin private file system (OPFS), in a worker (opfs.worker.ts), so each change is on disk once it commits. Where
// the browser can't run that, as in Safari's private windows, it's the same SQLite build in memory, saved whole to
// IndexedDB after each change, as every browser did before OPFS. Sign-in lives in IndexedDB. Notifications come from
// the open tab (web-notifications.ts).

import type { Sqlite3Static } from '@sqlite.org/sqlite-wasm';
import wasmUrl from '@sqlite.org/sqlite-wasm/sqlite3.wasm?url';
import { openDb, SECURE_DELETE } from '../core/db';
import type { SqlDriver } from '../core/db';
import { indexedDbFiles } from './attachment-files';
import { deepLinks, memoryLifecycle, memoryNotifications } from './memory';
import type { OpfsCall, OpfsResponse } from './opfs.worker';
import { databaseFrom, sqliteWasmDriver } from './sqlite-wasm-driver';
import type { Notifications, Platform } from './types';
import { FILE, get, openStore, put, STORE } from './web-file';
import { webNotifications } from './web-notifications';

interface DatabaseWorker {
  call<T>(request: OpfsCall): Promise<T>;
  end(): void;
}

/** A worker with the database on OPFS open. Undefined where this browser can't run it. */
async function databaseWorker(): Promise<DatabaseWorker | undefined> {
  if (typeof navigator.storage?.getDirectory !== 'function') return undefined;
  let worker: Worker;
  try {
    worker = new Worker(new URL('./opfs.worker.ts', import.meta.url), { type: 'module' });
  } catch (err) {
    console.warn('Keeping the database in IndexedDB:', err);
    return undefined;
  }
  const waiting = new Map<number, { resolve(result: unknown): void; reject(error: Error): void }>();
  let next = 0;
  let stopped: Error | undefined;
  worker.onmessage = ({ data }: MessageEvent<OpfsResponse>) => {
    const call = waiting.get(data.id);
    waiting.delete(data.id);
    if (data.error) call?.reject(Object.assign(new Error(data.error.message), { name: data.error.name }));
    else call?.resolve(data.result);
  };
  // The worker answers every request, failed or not, so this is one that didn't load or has crashed.
  worker.onerror = (event) => {
    stopped = new Error(`The database worker stopped: ${event.message}`);
    for (const call of waiting.values()) call.reject(stopped);
    waiting.clear();
  };
  const call = <T>(request: OpfsCall) =>
    new Promise<T>((resolve, reject) => {
      if (stopped) return reject(stopped);
      const id = next++;
      waiting.set(id, { resolve: resolve as (result: unknown) => void, reject });
      worker.postMessage({ ...request, id });
    });

  let opened = false;
  try {
    opened = await call<boolean>({ op: 'open' });
  } catch (err) {
    // One that couldn't open the database is a failure. One that never ran, such as a module worker this browser
    // can't load, keeps the database in IndexedDB, as a browser without OPFS does. Where the worker ran before, that
    // starts empty and fills from the server: the database it moved to OPFS stays there for its next run, which comes once
    // what's written here has synced (opfs.worker.ts).
    if (!stopped) throw err;
    console.warn('Keeping the database in IndexedDB:', stopped.message);
  }
  if (!opened) {
    worker.terminate();
    return undefined;
  }
  return { call, end: () => worker.terminate() };
}

/** SQLite not reading or writing its file, as when that closed, or a worker that has gone. */
const FILE_CLOSED = /^(SQLITE_(IOERR|CANTOPEN)|The database worker stopped)/;

/**
 * SQLite on OPFS. Safari ends the process that holds every page's files when it likes, as while the page is out of sight, and
 * each file the page had open closes for good. A new worker opens the database again, where `lost` is told if it can't: then
 * the page needs loading again. This tab still has the lock on the database (holdDatabase), so no other opens it meanwhile.
 */
async function openOpfs(lost: () => void): Promise<SqlDriver | undefined> {
  const first = await databaseWorker();
  if (!first) return undefined;
  let worker = first;
  let gone = false;
  return {
    exec: (sql) => worker.call({ op: 'exec', sql }),
    all: (sql, values) => worker.call({ op: 'all', sql, values }),
    run: (sql, values) => worker.call({ op: 'run', sql, values }),
    close: async () => {
      await worker.call({ op: 'close' });
      worker.end();
    },
    async reopened(error) {
      if (!(error instanceof Error) || !FILE_CLOSED.test(error.message)) return false;
      if (!gone) {
        worker.end();
        try {
          const next = await databaseWorker();
          if (!next) throw new Error('This browser refused the database file');
          worker = next;
          // As openDb sets on each connection.
          await next.call({ op: 'all', sql: SECURE_DELETE, values: [] });
          console.warn('The database file had closed, and is open again:', error.message);
          return true;
        } catch (err) {
          console.error('The database file closed, and could not be opened again:', err);
          gone = true;
        }
      }
      lost();
      return false;
    },
  };
}

/** SQLite in memory, from the file in IndexedDB, and saved back whole after each change. */
async function openInIndexedDb() {
  // Loaded only here, so a browser on OPFS never loads it on the page, only in its worker.
  const { default: init } = await import('@sqlite.org/sqlite-wasm');
  // The bundler's URL for the WebAssembly, as in opfs.worker.ts.
  const sqlite3 = await (init as unknown as (module: { locateFile(): string }) => Promise<Sqlite3Static>)({ locateFile: () => wasmUrl });
  const { capi } = sqlite3;
  // Private windows can block IndexedDB; the app then simply starts empty on reload.
  const sqlite = databaseFrom(sqlite3, await get<Uint8Array>(FILE).catch(() => undefined));
  const db = await openDb(sqliteWasmDriver(sqlite));

  // shortcut: a reload or a closed tab within 200ms of an edit loses it, since a browser drops a write started as the page
  // goes, and each save writes the whole file. Only browsers without OPFS take this path.
  let timer: ReturnType<typeof setTimeout> | undefined;
  const saveNow = async () => {
    clearTimeout(timer);
    await put({ [FILE]: capi.sqlite3_js_db_export(sqlite) });
  };
  db.subscribe(() => {
    clearTimeout(timer);
    timer = setTimeout(() => void saveNow().catch(() => undefined), 200);
  });
  return { db, saveNow };
}

/**
 * Sign-in, beside the database rather than in localStorage, which erasing another account's data clears.
 * shortcut: a browser has no keychain, so any script on the page could read it. The host's security policy runs only the
 * app's own scripts. Move the refresh token to an HttpOnly cookie on the API if that's not enough.
 */
async function tokenRequest<T>(mode: IDBTransactionMode, op: (files: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const files = (await openStore()).transaction(STORE, mode).objectStore(STORE);
  return new Promise((resolve, reject) => {
    const request = op(files);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

/**
 * Sign-in returns in the tab openExternal opened, which has none of the app's memory. That tab hands its URL to the
 * app's tab over a same-origin channel and closes. True in that tab; anywhere else, links arrive through onLink.
 */
export function relaySignIn(tab: { redirectUri: string; url: string; closeTab(): void; onLink(url: string): void }): boolean {
  const channel = new BroadcastChannel('multiscale.sign-in');
  if (tab.url.split('?')[0] === tab.redirectUri) {
    channel.postMessage(tab.url);
    tab.closeTab();
    return true;
  }
  channel.onmessage = (event) => tab.onLink(String(event.data));
  return false;
}

/**
 * Holds the database for this tab until it closes. False when another tab still holds it after 3 seconds: a reload asks
 * before the page it replaces has let go.
 */
function holdDatabase(): Promise<boolean> {
  return new Promise((resolve) => {
    navigator.locks
      .request('multiscale.db', { signal: AbortSignal.timeout(3000) }, () => {
        resolve(true);
        return new Promise<void>(() => {});
      })
      .catch(() => resolve(false));
  });
}

/**
 * The tab's notifications, where a page's can show: not in Safari on the iPhone outside a Home Screen app, which has
 * none, nor in Chrome on Android, which shows them only from a service worker. There they're kept and never shown.
 */
function tabNotifications(): Notifications {
  if (typeof Notification === 'undefined' || /Android/i.test(navigator.userAgent)) return memoryNotifications();
  const onVisible = (listener: () => void) =>
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') listener();
    });
  return webNotifications({
    Notification,
    onVisible,
    onPermissionChange(listener) {
      navigator.permissions?.query({ name: 'notifications' }).then(
        (status) => status.addEventListener('change', listener),
        () => undefined,
      );
      // Where the browser doesn't report a change, it's read again as the tab comes back.
      onVisible(listener);
    },
    focus: () => window.focus(),
  });
}

/** A phone browser's short vibration, as on Android. Desktop browsers and iPhones have none, and it does nothing there. */
export async function vibrateOnce(): Promise<void> {
  navigator.vibrate?.(10);
}

/** Downloads a file the server sends as an attachment, such as an export: the browser saves it and the page stays. */
export async function downloadLink(url: string): Promise<void> {
  Object.assign(document.createElement('a'), { href: url, rel: 'noopener' }).click();
}

export async function createWebPlatform(): Promise<Platform> {
  const signInRedirectUri = `${location.origin}/auth/callback`;
  const links = deepLinks();
  // Never resolves in a tab that only carried a sign-in back, so it never opens the database the app's tab writes.
  if (relaySignIn({ redirectUri: signInRedirectUri, url: location.href, closeTab: () => window.close(), onLink: links.open })) return new Promise(() => {});
  // OPFS's pool opens in one tab at a time, and without it each tab keeps the whole database in memory and saves all of
  // it, so a second tab would overwrite the first's edits.
  if (!(await holdDatabase())) {
    throw Object.assign(new Error('Multiscale is open in another tab. Use that one, or close it and reload this one.'), { name: 'InAnotherTab' });
  }

  // Said each time something fails for it, however it was put away the last time.
  const stopped = new Set<() => void>();
  const opfs = await openOpfs(() => stopped.forEach((listener) => listener()));
  // A copy left in IndexedDB beside it (second-copy.ts) may be waiting to upload photos of its own.
  const { db, ...file } = opfs ? { db: await openDb(opfs), copyLeft: !!(await get(FILE).catch(() => undefined)) } : await openInIndexedDb();

  const lifecycle = memoryLifecycle();
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') lifecycle.foreground();
    else lifecycle.background();
  });
  // Before the next page loads, while this one still runs: pagehide comes only once that page shows.
  window.addEventListener('beforeunload', lifecycle.leave);

  return {
    kind: 'web',
    db,
    // The worker can stop later, which the diagnostic log notes as a warning.
    database: opfs ? 'sqlite-wasm on OPFS' : 'sqlite-wasm in IndexedDB',
    onDatabaseLost: (listener) => {
      stopped.add(listener);
      return () => void stopped.delete(listener);
    },
    notifications: tabNotifications(),
    tokens: {
      get: async (key) => ((await tokenRequest('readonly', (files) => files.get(`token:${key}`))) as string | undefined) ?? null,
      set: async (key, value) => void (await tokenRequest('readwrite', (files) => files.put(value, `token:${key}`))),
      remove: async (key) => void (await tokenRequest('readwrite', (files) => files.delete(`token:${key}`))),
    },
    lifecycle,
    files: indexedDbFiles,
    openExternal: async (url) => void window.open(url, '_blank', 'noopener'),
    goTo: (url) => location.replace(url),
    ...file,
    openDownload: downloadLink,
    signInRedirectUri,
    onDeepLink: links.onDeepLink,
    haptic: vibrateOnce,
  };
}
