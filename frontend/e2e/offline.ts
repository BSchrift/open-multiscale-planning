// Shared by the offline specs: the screens the app loads on first use, cutting the connection, and checking work was
// saved before a reload reads it back.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect } from '@playwright/test';
import type { BrowserContext, Page, Request } from '@playwright/test';
import sqlite3InitModule from '@sqlite.org/sqlite-wasm';
import { home, onMac } from './platform';
import { savedFile, settled } from './seed';
import { SAVED_TIMEOUT_MS } from './seed';

/** Every screen registry.tsx loads on first use, by the URL the dev server rewrites its import to. */
export const SCREEN_URLS = [...readFileSync(join(import.meta.dirname, '../src/ui/app/registry.tsx'), 'utf8').matchAll(/import\('\.\.\/screens\/([\w-]+)'\)/g)].map(
  ([, area]) => `/src/ui/screens/${area}/index.tsx`,
);

/**
 * Starts noting the code the page asks for, so call it before the page opens. What it returns waits until the app has
 * asked for every screen's code and the network has gone quiet: the app loads each screen's code by itself once it has
 * opened (screenLoad.tsx), as the first test in offline-flows.spec.ts checks, and each screen then opens offline. The
 * app's own loading has to finish, rather than the test importing the code itself, since offline the app doesn't ask for
 * a screen it hasn't loaded.
 */
export function everyScreenLoaded(page: Page): () => Promise<void> {
  const requested = new Set<string>();
  page.on('request', (request) => requested.add(new URL(request.url()).pathname));
  return async () => {
    // The Mac app carries every screen's code, and loads each from it as it opens.
    if (!onMac) await expect.poll(() => SCREEN_URLS.filter((url) => !requested.has(url)), { timeout: 15_000 }).toEqual([]);
    // Then until each screen's loading, the app's own, has finished with all it imports. The network going quiet can't
    // say that: once a page has been quiet, waiting for quiet returns at once, however much is still loading.
    await settled(page);
  };
}

export interface Offline {
  /** Every request the page made while offline. A signed-out app has nothing to fetch, so any is a hidden dependency. */
  requests: string[];
  /** Uncaught errors from going offline to the end of the test, the reload included. */
  errors: string[];
  /** Brings the connection back. */
  online(): Promise<void>;
}

export async function goOffline(page: Page, context: BrowserContext): Promise<Offline> {
  const requests: string[] = [];
  const errors: string[] = [];
  // The Mac app's own files come from inside it, not the network.
  const onRequest = (request: Request) => void (request.url().startsWith(home) || requests.push(`${request.method()} ${request.url()}`));
  page.on('request', onRequest);
  page.on('pageerror', (error) => errors.push(error.message));
  await context.setOffline(true);
  return {
    requests,
    errors,
    online: async () => {
      page.off('request', onRequest);
      await context.setOffline(false);
    },
  };
}

let sqlite3: ReturnType<typeof sqlite3InitModule> | undefined;

type Fields = Record<string, unknown>;

/** Records of a type as the database file the browser keeps has them, which is what a reload reads. */
async function savedRecords(page: Page, type: string): Promise<Fields[]> {
  const bytes = await savedFile(page);
  if (!bytes) return [];
  const { oo1, capi, wasm } = await (sqlite3 ??= sqlite3InitModule());
  const db = new oo1.DB(':memory:');
  try {
    // As a plain Uint8Array: SQLite Wasm doesn't take a Buffer.
    const file = new Uint8Array(bytes);
    db.checkRc(capi.sqlite3_deserialize(db, 'main', wasm.allocFromTypedArray(file), file.byteLength, file.byteLength, capi.SQLITE_DESERIALIZE_FREEONCLOSE));
    const rows = db.selectArrays('SELECT id, data FROM records WHERE type = ?', [type]);
    return rows.map(([id, data]) => ({ ...(JSON.parse(String(data)) as Fields), id }));
  } finally {
    db.close();
  }
}

/**
 * Waits until the saved database has the record with these fields, so a reload will find it. The record is the one with
 * that id, or for one made with an id of its own, the one that has every field in `which`.
 */
export async function expectSaved(page: Page, type: string, which: string | Fields, fields: Fields): Promise<void> {
  const matches = (r: Fields) => (typeof which === 'string' ? r.id === which : Object.entries(which).every(([k, v]) => r[k] === v));
  await expect.poll(async () => (await savedRecords(page, type)).find(matches), { message: `${type} ${JSON.stringify(which)} saved`, timeout: SAVED_TIMEOUT_MS }).toMatchObject(fields);
}

/** Back online, reloads: what shows then was saved, not only held by the page. */
export async function reloadOnline(page: Page, offline: Offline): Promise<void> {
  await offline.online();
  await page.reload();
}
