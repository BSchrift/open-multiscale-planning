// Signing out of a browser, for the specs that look at it: a browser signed in and synced against the stand-in API, whose
// connection a test can cut, and everything the browser keeps for the app, as text.

import { expect } from '@playwright/test';
import type { BrowserContext, Page } from '@playwright/test';
import { systemClock } from '../src/core/clock';
import { addWeeks, nowInstant, thisWeek } from '../src/core/dates';
import { weekPlanId } from '../src/core/records';
import { signIn, standInApi } from './api';
import { account, go, openSeeded, saved, seed, settled } from './seed';
import type { Seed } from './seed';

export interface Backend {
  /** ok answers each sync. offline cuts it off, error fails it, and hangs never answers. */
  sync: 'ok' | 'offline' | 'error' | 'hangs';
  syncs: number;
}

/** The API and the sign-in service, whose /logout goes on to where it's told, as the real one does. */
export async function backend(context: BrowserContext, baseURL: string): Promise<Backend> {
  const api = await standInApi(context, baseURL);
  const state: Backend = { sync: 'ok', get syncs() { return api.syncs; } } as Backend;
  await context.route('**/sync', (route) => {
    if (route.request().method() === 'OPTIONS' || state.sync === 'ok') return route.fallback();
    if (state.sync === 'offline') return route.abort('internetdisconnected');
    if (state.sync === 'error') return route.fulfill({ status: 503, headers: { 'access-control-allow-origin': '*' }, body: '{}' });
    return undefined;
  });
  await context.route(/\/(logout|oauth2\/revoke)/, (route) => {
    if (state.sync === 'offline') return route.abort('internetdisconnected');
    const to = new URL(route.request().url()).searchParams.get('logout_uri');
    // By a page of its own, since WebKit's stand-in answers can't redirect.
    return route.fulfill({ contentType: 'text/html', body: to ? `<script>location.replace(${JSON.stringify(to)})</script>` : '' });
  });
  return state;
}

/**
 * Has the browser build take itself for the Mac app or the iPhone's, whose sign out asks something else: the same page, as
 * its adapter (platform/web.ts) is all that says which it is.
 */
export async function standInFor(context: BrowserContext, kind: 'electron' | 'ios'): Promise<void> {
  await context.route('**/src/platform/web.ts*', async (route) => {
    const response = await route.fetch();
    const body = (await response.text()).replace(/kind: ["']web["']/, `kind: '${kind}'`).replace('goTo: (url)', 'unused: (url)');
    await route.fulfill({ response, body });
  });
  // What's new shows on the iPhone alone, over the page, once setup is done as fast as a test does it.
  await context.route('**/src/ui/app/WhatsNew.tsx*', (route) => route.fulfill({ contentType: 'text/javascript', body: 'export const WhatsNew = () => null;\nexport const markAllSeen = () => {};' }));
}

/** Opens the app past setup with these records, signed in and synced, on Settings. */
export async function openSignedIn(page: Page, api: Backend, records: readonly Seed[] = []): Promise<void> {
  // No planning cadence, and next week planned already, so the app makes no planning task of its own, which would be one more
  // change to sync. From Friday it makes next week's as it works out Today, before or after the sync these wait for.
  const week = addWeeks(thisWeek(systemClock), 1);
  await openSeeded(page, [
    { type: 'settings', id: 'settings', fields: { plan_cadence: null } },
    { type: 'week_plan', id: weekPlanId(week), fields: { week_start: week, finished_at: nowInstant(systemClock) } },
    ...records,
  ]);
  await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible();
  await saved(page, '"setup_done_at":"');
  await signIn(page);
  const before = api.syncs;
  await page.reload();
  await expect.poll(() => api.syncs).toBeGreaterThan(before);
  await settled(page);
  await openSettings(page);
  await expect(account(page).getByText('Synced', { exact: true })).toBeVisible();
}

/** Settings, a tab on desktop and a row of More on phone. */
export async function openSettings(page: Page): Promise<void> {
  const nav = page.getByRole('navigation', { name: 'Main' });
  await expect(nav).toBeVisible();
  if (await nav.getByRole('button', { name: 'Settings', exact: true }).count()) return go(page, 'Settings');
  await nav.getByRole('button', { name: 'More', exact: true }).click();
  await page.locator(".pane[aria-label='More']:visible").getByRole('button', { name: /^Settings/ }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Settings' })).toBeVisible();
}

/** Tasks written with no connection, so none of them syncs. */
export async function unsynced(page: Page, api: Backend, titles: readonly string[], sync: Backend['sync'] = 'offline'): Promise<void> {
  api.sync = sync;
  await seed(page, titles.map((title) => ({ type: 'task', fields: { kind: 'inbox', title } })));
}

/** Notes, in every page of this browser from here on, whether any of these words is ever on the screen. */
export async function watchFor(context: BrowserContext, words: readonly string[]): Promise<void> {
  await context.addInitScript((all) => {
    const look = () => {
      const text = document.body?.textContent ?? '';
      const found = all.find((word) => text.includes(word));
      if (found) (window as unknown as { shown?: string }).shown ??= found;
    };
    new MutationObserver(look).observe(document, { childList: true, subtree: true, characterData: true });
  }, words);
}
export const shown = (page: Page) => page.evaluate(() => (window as unknown as { shown?: string }).shown ?? null);

/**
 * Everything the browser keeps for the app's address, as text: local and session storage, every IndexedDB database, and
 * every byte of every file on OPFS, free pages and all. Read from a page of that address with no app in it.
 */
export async function kept(context: BrowserContext, baseURL: string): Promise<string> {
  const blank = `${baseURL}/nothing-here.html`;
  await context.route(blank, (route) => route.fulfill({ contentType: 'text/html', body: '<!doctype html>' }));
  const page = await context.newPage();
  await page.goto(blank);
  const found = await page.evaluate(async () => {
    const out: string[] = [];
    const add = async (value: unknown): Promise<void> => {
      if (value instanceof Blob) return add(await value.arrayBuffer());
      if (value instanceof ArrayBuffer || ArrayBuffer.isView(value)) out.push(new TextDecoder().decode(value));
      else if (value && typeof value === 'object') for (const part of Object.values(value)) await add(part);
      else out.push(String(value));
    };
    for (const storage of [localStorage, sessionStorage]) for (let i = 0; i < storage.length; i++) out.push(`${storage.key(i)}=${storage.getItem(storage.key(i)!)}`);
    for (const { name } of await indexedDB.databases()) {
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const open = indexedDB.open(name!);
        open.onsuccess = () => resolve(open.result);
        open.onerror = () => reject(open.error);
      });
      for (const store of db.objectStoreNames) {
        const all = db.transaction(store).objectStore(store);
        const [keys, values] = await Promise.all(
          [all.getAllKeys(), all.getAll()].map((request) => new Promise<unknown[]>((resolve, reject) => {
            request.onsuccess = () => resolve(request.result);
            request.onerror = () => reject(request.error);
          })),
        );
        for (const value of [...keys!, ...values!]) await add(value);
      }
      db.close();
    }
    const walk = async (dir: FileSystemDirectoryHandle): Promise<void> => {
      for await (const [name, handle] of dir as unknown as AsyncIterable<[string, FileSystemDirectoryHandle | FileSystemFileHandle]>) {
        out.push(name);
        if (handle.kind === 'directory') await walk(handle as FileSystemDirectoryHandle);
        else await add(await (await (handle as FileSystemFileHandle).getFile()).arrayBuffer());
      }
    };
    // Where the browser has no OPFS, or a private window refuses it, nothing is kept there.
    const root = await navigator.storage?.getDirectory?.().catch(() => null);
    if (root) await walk(root);
    return out.join('\n');
  });
  await page.close();
  return found;
}
