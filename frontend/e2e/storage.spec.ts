// Where the browser build keeps its data: SQLite on the origin private file system (OPFS), written as each change
// commits, or without OPFS, the whole file in IndexedDB (platform/web.ts). WebKit has no
// OPFS in Playwright's ephemeral contexts, as Safari has none in a private window, so these specs open a profile on disk.
// Playwright's WebKit keeps OPFS outside the profile, shared by every profile, so these run one at a time, each from an
// empty OPFS.

import { expect, onMac, test } from './platform';
import type { BrowserContext, Page, PlaywrightWorkerArgs, PlaywrightWorkerOptions, TestInfo } from '@playwright/test';
import { FILE, STORE } from '../src/platform/web-file';
import { signIn } from './api';
import { openSeeded, pane, saved } from './seed';
import type { Seed } from './seed';
import { backend } from './sign-out';

test.describe.configure({ mode: 'default' });
test.skip(onMac, "The browser build's storage: the Mac app keeps its data in SQLite through its main process, which electron/e2e/desktop.spec.ts checks across a restart.");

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
  // On the prototype, since WebKit can make navigator.storage again without a property set on it.
  await page.addInitScript(() => Object.defineProperty(StorageManager.prototype, 'getDirectory', { value: undefined }));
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

/** Whether the page's origin has a database file in IndexedDB. */
const inIndexedDb = (page: Page) =>
  page.evaluate(
    ({ store, key }) =>
      new Promise<boolean>((resolve, reject) => {
        // The database web-file.ts opens. Never made here: one without its store would break the app's.
        const open = indexedDB.open('multiscale-dev');
        open.onupgradeneeded = () => open.transaction!.abort();
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const read = open.result.transaction(store).objectStore(store).getKey(key);
          read.onerror = () => reject(read.error);
          read.onsuccess = () => resolve(read.result !== undefined);
          open.result.close();
        };
      }),
    { store: STORE, key: FILE },
  );

test('moves the IndexedDB file a bundle from before OPFS kept, and removes it there', async ({ playwright, browserName }, info) => {
  // It opens the app three times, which beside the other specs can take longer than one test's usual time.
  test.slow();
  const context = await profile(playwright, browserName, info);
  // Without OPFS, this bundle stores as the one before it did: in IndexedDB, 200ms after a change.
  let page = await withoutOpfs(context);
  await openSeeded(page, [{ type: 'task', fields: { kind: 'inbox', title: 'Ask about the boiler' } }]);
  await capture(page, 'Before the update', info);
  await saved(page, 'Before the update');
  await page.close();

  // This one moves the data to OPFS before it opens the database, and removes the file it moved.
  page = await context.newPage();
  await launch(page, ['Ask about the boiler', 'Before the update']);
  expect(await onOpfs(page)).toBe(true);
  expect(await inIndexedDb(page)).toBe(false);

  // What changes after the move stays on OPFS.
  await capture(page, 'After the update', info);
  await page.reload();
  await launch(page, ['Ask about the boiler', 'Before the update', 'After the update']);
  expect(await inIndexedDb(page)).toBe(false);
  await context.close();
});

test('what a load without OPFS wrote is kept until it has synced, though the browser gives OPFS back', async ({ playwright, browserName, baseURL }, info) => {
  test.slow();
  const context = await profile(playwright, browserName, info);
  const api = await backend(context, baseURL!);
  const sent: string[] = [];
  context.on('response', (response) => void (response.url().endsWith('/sync') && response.ok() && sent.push(response.request().postData() ?? '')));
  // No planning cadence, so the app makes no planning task of its own.
  const settings: Seed = { type: 'settings', id: 'settings', fields: { plan_cadence: null } };
  let page = await context.newPage();
  await openSeeded(page, [settings, { type: 'task', fields: { kind: 'inbox', title: 'Kept on OPFS' } }]);
  await signIn(page);
  await page.reload();
  await expect.poll(() => sent.join()).toContain('Kept on OPFS');
  await page.close();

  // One load where the browser refuses OPFS, with no connection. The app starts over in IndexedDB.
  api.sync = 'offline';
  page = await withoutOpfs(context);
  await openSeeded(page, [settings]);
  await capture(page, 'Written offline', info);
  await saved(page, 'Written offline');
  await page.close();

  // OPFS again, and still no connection: the change is there, and stays there over a reload.
  page = await context.newPage();
  await launch(page, ['Written offline']);
  await page.reload();
  await launch(page, ['Written offline']);
  expect(await inIndexedDb(page)).toBe(true);

  // Synced, the next load goes back to OPFS, and the copy goes.
  api.sync = 'ok';
  await page.reload();
  await expect.poll(() => sent.join()).toContain('Written offline');
  await expect
    .poll(
      async () => {
        await page.reload();
        await expect(page.getByRole('navigation', { name: 'Main' })).toBeVisible();
        return inIndexedDb(page);
      },
      { timeout: 30_000 },
    )
    .toBe(false);
  await launch(page, ['Kept on OPFS']);
  await context.close();
});

test('with nobody signed in, what a load without OPFS wrote never hides the plan on OPFS, and is not thrown away', async ({ playwright, browserName }, info) => {
  test.slow();
  const context = await profile(playwright, browserName, info);
  let page = await context.newPage();
  await openSeeded(page, [{ type: 'task', fields: { kind: 'inbox', title: 'Kept on OPFS' } }]);
  await saved(page, 'Kept on OPFS');
  await page.close();
  page = await withoutOpfs(context);
  await openSeeded(page);
  await capture(page, 'Written without OPFS', info);
  await saved(page, 'Written without OPFS');
  await page.close();

  page = await context.newPage();
  await launch(page, ['Kept on OPFS']);
  await page.reload();
  await launch(page, ['Kept on OPFS']);
  expect(await inIndexedDb(page)).toBe(true);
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
