// Where the browser build keeps its data: SQLite on the origin private file system (OPFS), written as each change
// commits, with a copy of the file kept in IndexedDB for a bundle from before OPFS (platform/web.ts). WebKit has no
// OPFS in Playwright's ephemeral contexts, as Safari has none in a private window, so these specs open a profile on disk.
// Playwright's WebKit keeps OPFS outside the profile, shared by every profile, so these run one at a time, each from an
// empty OPFS.

import { expect, test } from '@playwright/test';
import type { BrowserContext, Page, PlaywrightWorkerArgs, PlaywrightWorkerOptions, TestInfo } from '@playwright/test';
import type { RecordChange } from '../src/core/types';
import { FILE_HASH, STORE } from '../src/platform/web-file';
import { signIn } from './api';
import { openSeeded, pane, saved } from './seed';
import type { Seed } from './seed';

test.describe.configure({ mode: 'default' });

const phone = (info: TestInfo) => info.project.name === 'phone';

/**
 * A new browser profile on disk, with the project's device, and only a blank page open. That page stays open: WebKit on
 * Linux crashes when a profile's last page has closed and another opens.
 */
async function profile(playwright: PlaywrightWorkerArgs['playwright'], browserName: PlaywrightWorkerOptions['browserName'], info: TestInfo): Promise<BrowserContext> {
  const { viewport, userAgent, deviceScaleFactor, isMobile, hasTouch, baseURL } = info.project.use;
  const context = await playwright[browserName].launchPersistentContext(info.outputPath('profile'), { viewport, userAgent, deviceScaleFactor, isMobile, hasTouch, baseURL });
  // From a file that doesn't start the app, so nothing holds OPFS.
  const page = context.pages()[0] ?? (await context.newPage());
  await page.goto('/favicon.png');
  await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    for await (const name of root.keys()) await root.removeEntry(name, { recursive: true });
  });
  await page.goto('about:blank');
  return context;
}

/** A page that acts as a browser without OPFS, or a bundle from before it: the database lives in IndexedDB. */
async function withoutOpfs(context: BrowserContext): Promise<Page> {
  const page = await context.newPage();
  await page.addInitScript(() => Object.defineProperty(navigator.storage, 'getDirectory', { value: undefined }));
  return page;
}

/** Whether the page's origin keeps a database on OPFS. False where the page can't reach OPFS. */
const onOpfs = (page: Page) =>
  page.evaluate(async () => {
    try {
      await (await navigator.storage.getDirectory()).getDirectoryHandle('.opfs-sahpool');
      return true;
    } catch {
      return false;
    }
  });

async function capture(page: Page, title: string, info: TestInfo) {
  await (phone(info) ? page.getByRole('button', { name: 'Capture a task' }) : page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: /Capture/ })).click();
  const dialog = page.getByRole('dialog', { name: 'Capture' });
  await dialog.getByRole('combobox', { name: 'Capture to Inbox' }).fill(title);
  if (phone(info)) await dialog.getByRole('button', { name: 'Save' }).click();
  else await dialog.getByRole('combobox', { name: 'Capture to Inbox' }).press('Enter');
  await expect(dialog).toHaveCount(0);
}

async function expectInInbox(page: Page, titles: string[]) {
  await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: /^Inbox/ }).click();
  for (const title of titles) await expect(pane(page, 'Inbox').getByText(title, { exact: true })).toBeVisible();
}

/** Opens the app on a page, and waits for the database. */
async function launch(page: Page, titles: string[]) {
  await page.goto('/');
  await expect(page.getByRole('navigation', { name: 'Main' })).toBeVisible();
  await expectInInbox(page, titles);
}

test('an edit survives a reload straight after it', async ({ playwright, browserName }, info) => {
  const context = await profile(playwright, browserName, info);
  const page = await context.newPage();
  await openSeeded(page);
  await capture(page, 'Return the books', info);
  await page.reload();
  await expect(page.getByRole('navigation', { name: 'Main' })).toBeVisible();
  await expectInInbox(page, ['Return the books']);
  expect(await onOpfs(page)).toBe(true);
  await context.close();
});

// How long an edit takes is the history-scale test's to time, against the budget in docs/performance.md: on a known
// machine, a five-year account, the database quiet before each edit. These edits take 2 to 35 ms on an M4 Mac, but on a
// shared CI machine, beside other workers, the same code took 25 to 156 ms in one run, so a time here failed with
// nothing changed.
test('edits save straight away with a few thousand records', async ({ playwright, browserName }, info) => {
  const context = await profile(playwright, browserName, info);
  const page = await context.newPage();
  const many: Seed[] = Array.from({ length: 3000 }, (_, i) => ({ type: 'task', fields: { kind: 'one_off', title: `One off ${i}`, estimate_min: 30, schedule: { type: 'once' } } }));
  await openSeeded(page, many);
  // Each through the app's own write path, the one every screen's edits take.
  await page.evaluate(async () => {
    const write = (window as unknown as { multiscaleSeed(r: readonly Seed[]): Promise<void> }).multiscaleSeed;
    for (let i = 0; i < 7; i++) await write([{ type: 'task', fields: { kind: 'inbox', title: `Saved ${i}` } }]);
  });
  // Saved, not only applied: a reload straight after keeps every one.
  await page.reload();
  await launch(page, ['Saved 0', 'Saved 6']);
  expect(await onOpfs(page)).toBe(true);
  await context.close();
});

test('opens the IndexedDB file a bundle from before OPFS kept, and keeps it current for a rollback', async ({ playwright, browserName }, info) => {
  // It opens the app four times, which beside the other specs can take longer than one test's usual time.
  test.slow();
  const context = await profile(playwright, browserName, info);
  // Without OPFS, this bundle stores as the one before it did: in IndexedDB, 200ms after a change.
  let page = await withoutOpfs(context);
  await openSeeded(page, [{ type: 'task', fields: { kind: 'inbox', title: 'Ask about the boiler' } }]);
  await capture(page, 'Before the update', info);
  await saved(page, 'Before the update');
  await page.close();

  // This one moves the data to OPFS, and copies it back to IndexedDB once 2 seconds pass without a change.
  page = await context.newPage();
  await launch(page, ['Ask about the boiler', 'Before the update']);
  expect(await onOpfs(page)).toBe(true);
  await capture(page, 'After the update', info);
  await saved(page, 'After the update');
  await page.close();

  // Rolled back, the bundle before finds that change, and makes one of its own.
  page = await withoutOpfs(context);
  await launch(page, ['Before the update', 'After the update']);
  await capture(page, 'During the rollback', info);
  await saved(page, 'During the rollback');
  await page.close();

  // Updated again, this one takes the copy the bundle before changed, rather than its own older database.
  page = await context.newPage();
  await launch(page, ['Before the update', 'After the update', 'During the rollback']);
  await context.close();
});

/** The hash of the copy the OPFS worker last made in IndexedDB, or null before the first. */
const copyHash = (page: Page) =>
  page.evaluate(
    ({ store, key }) =>
      new Promise<string | null>((resolve, reject) => {
        // The database web-file.ts opens. Never made here: one without its store would break the app's.
        const open = indexedDB.open('multiscale-dev');
        open.onupgradeneeded = () => open.transaction!.abort();
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const read = open.result.transaction(store).objectStore(store).get(key);
          read.onerror = () => reject(read.error);
          read.onsuccess = () => resolve((read.result as string | undefined) ?? null);
          open.result.close();
        };
      }),
    { store: STORE, key: FILE_HASH },
  );

test('copies the database to IndexedDB once a first sync has gone quiet, not between its pages', async ({ playwright, browserName, baseURL }, info) => {
  const context = await profile(playwright, browserName, info);
  const page = await context.newPage();
  // A first sync of four pages, each answered half a second after it was asked for, as a slow link answers. A copy
  // between pages would read and write the whole file while the next page waits behind it.
  const clock = (n: number) => `${String(Date.parse('2026-11-02T09:00:00Z') + n).padStart(13, '0')}-000000-other-device`;
  const pages: RecordChange[][] = Array.from({ length: 4 }, (_, p) =>
    Array.from({ length: 50 }, (_, i) => ({ type: 'task', id: `synced-${p}-${i}`, fields: { kind: { v: 'inbox', c: clock(p) }, title: { v: `Synced ${p}-${i}`, c: clock(p) } } })),
  );
  pages.at(-1)!.push({ type: 'settings', id: 'settings', fields: { setup_done_at: { v: '2026-01-01T00:00:00.000Z', c: clock(9) } } });
  const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'authorization, content-type, x-multiscale-build, x-multiscale-device' };
  // The copy as each page after the first is answered, which a copy between pages would have changed.
  const between: (string | null)[] = [];
  await context.route(
    (url) => url.origin !== new URL(baseURL!).origin,
    async (route) => {
      const request = route.request();
      if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
      const json = (body: unknown) => route.fulfill({ headers: cors, contentType: 'application/json', body: JSON.stringify(body) });
      if (!request.url().endsWith('/sync')) return json({});
      const { cursor } = request.postDataJSON() as { cursor: number };
      if (cursor >= pages.length) return json({ cursor, more: false, changes: [] });
      await new Promise((resolve) => setTimeout(resolve, 500));
      if (cursor > 0) between.push(await copyHash(page));
      return json({ cursor: cursor + 1, more: cursor + 1 < pages.length, changes: pages[cursor] });
    },
  );
  // Opened, so its IndexedDB store is there to sign in to.
  await page.goto('/');
  await page.waitForFunction(() => 'multiscaleSeed' in window);
  await signIn(page);
  await page.reload();
  // Current within a few seconds of the sync's last change.
  await saved(page, 'Synced 3-49');
  expect(between).toHaveLength(pages.length - 1);
  expect(new Set(between).size, 'copies made between pages').toBe(1);
  expect(await onOpfs(page)).toBe(true);
  await context.close();
});

test('copies a change to IndexedDB once changes stop, though the page goes on reading', async ({ playwright, browserName }, info) => {
  const context = await profile(playwright, browserName, info);
  const page = await context.newPage();
  await openSeeded(page);
  // A read every 50ms, well inside the 2 seconds without a change the copy waits for (platform/opfs.worker.ts), as a
  // page busy drawing and loading screens reads on.
  await page.evaluate(() => {
    const read = (window as unknown as { multiscaleRecord(type: string, id: string): Promise<unknown> }).multiscaleRecord;
    setInterval(() => void read('settings', 'settings'), 50);
  });
  await capture(page, 'Read on', info);
  await saved(page, 'Read on');
  expect(await onOpfs(page)).toBe(true);
  await context.close();
});

test('without OPFS, keeps the database in IndexedDB as before', async ({ context }, info) => {
  // Phone runs WebKit, whose ephemeral contexts have no OPFS for the worker, as in a private window in Safari.
  const page = phone(info) ? await context.newPage() : await withoutOpfs(context);
  await openSeeded(page);
  await capture(page, 'Return the books', info);
  // It saves the whole file 200ms after a change, as the browser build did before OPFS.
  await saved(page, 'Return the books');
  await page.reload();
  await expect(page.getByRole('navigation', { name: 'Main' })).toBeVisible();
  await expectInInbox(page, ['Return the books']);
  expect(await onOpfs(page)).toBe(false);
});
