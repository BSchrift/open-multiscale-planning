import { expect, onMac, test } from './platform';
import type { BrowserContext, Page } from '@playwright/test';
import { loseSignIn } from './api';
import { account, seed } from './seed';
import type { Seed } from './seed';
import { backend, kept, openSettings, openSignedIn, shown, unsynced, watchFor } from './sign-out';

// Sign out in a browser: a last sync, then nothing of the plan is left in it, and nothing brings it back on screen. With
// what hasn't synced, it asks. Desktop keeps its database on OPFS, and phone in IndexedDB. stack/sync.spec.ts signs out
// and in again against a real backend.

test.skip(onMac, 'The Mac app keeps the plan on the Mac.');

/** Words from every kind of thing the browser keeps, none of which may be left. */
const WORDS = ['Learn to bake bread', 'Sourdough starter', 'Feed it at noon', 'Kitchen renovation', 'gate-photo-bytes', 'half-made-plan', 'half-typed-capture'];
const plan: Seed[] = [
  { type: 'objective', id: 'g', fields: { title: 'Learn to bake bread', state: 'active' } },
  { type: 'project', id: 'p', fields: { objective_id: 'g', title: 'Kitchen renovation', state: 'active', start: '2026-10-10', end: '2026-12-20' } },
  { type: 'task', id: 't', fields: { kind: 'inbox', title: 'Sourdough starter' } },
  { type: 'memo', id: 'n', fields: { title: 'Feed it at noon', saved_on: '2026-10-28' } },
  { type: 'attachment', id: 'a', fields: { task_id: 't', kind: 'photo', name: 'Gate.jpg', size: 3, type: 'image/jpeg', sha256: 'x', uploaded_at: '2026-10-28T12:00:00Z' } },
];

/** Signed in, with the whole of `plan` synced, a photo's bytes kept, a plan half made and a task half typed in Capture. */
async function start(page: Page, context: BrowserContext, baseURL: string) {
  const api = await backend(context, baseURL);
  await openSignedIn(page, api, plan);
  await page.evaluate(async () => {
    localStorage.setItem('multiscale.plan.flow', JSON.stringify({ begun: true, note: 'half-made-plan' }));
    localStorage.setItem('multiscale.captureDraft', JSON.stringify({ text: 'half-typed-capture', notes: '', where: null, milestone: null, links: [] }));
    const open = indexedDB.open('multiscale-attachments', 1);
    await new Promise<void>((resolve, reject) => {
      open.onupgradeneeded = () => open.result.createObjectStore('files');
      open.onerror = () => reject(open.error);
      open.onsuccess = () => {
        const tx = open.result.transaction('files', 'readwrite');
        tx.objectStore('files').put(new TextEncoder().encode('gate-photo-bytes').buffer, 'a');
        tx.oncomplete = () => (open.result.close(), resolve());
      };
    });
  });
  return api;
}

const signOut = (page: Page) => account(page).getByRole('button', { name: 'Sign out', exact: true }).click();
const signedOut = (page: Page) => page.getByRole('heading', { level: 1, name: 'Signed out' });
const wordsLeft = async (context: BrowserContext, baseURL: string) => {
  const all = await kept(context, baseURL);
  return WORDS.filter((word) => all.includes(word));
};

test('everything synced: it signs out without asking, and nothing of the plan is left in the browser', async ({ page, context, baseURL }) => {
  const api = await start(page, context, baseURL!);
  // The search below does find what the browser keeps.
  expect(await wordsLeft(context, baseURL!)).toEqual(WORDS);

  // A change made a moment ago goes with the last sync.
  await seed(page, [{ type: 'task', fields: { kind: 'inbox', title: 'Kitchen renovation paint' } }]);
  const syncs = api.syncs;
  await signOut(page);
  await expect(signedOut(page)).toBeVisible();
  await expect(signedOut(page)).toBeFocused();
  expect(api.syncs).toBeGreaterThan(syncs);
  // A fresh page, back from the sign-in service, at the app's own address.
  expect(new URL(page.url()).pathname).toBe('/');
  await expect(page.getByRole('button')).toHaveText(['Sign in']);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.close();
  expect(await wordsLeft(context, baseURL!)).toEqual([]);

  // Whoever opens the app there next finds the same.
  await watchFor(context, WORDS);
  const next = await context.newPage();
  await next.goto('/');
  await expect(signedOut(next)).toBeVisible();
  expect(await shown(next)).toBeNull();
});

test("signed out, nothing of the plan comes back on a reload, on Back or at the app's own address", async ({ page, context, baseURL }) => {
  await start(page, context, baseURL!);
  await signOut(page);
  await expect(signedOut(page)).toBeVisible();
  await watchFor(context, WORDS);
  await page.reload();
  await expect(signedOut(page)).toBeVisible();
  await page.goBack().catch(() => undefined);
  await expect(page.getByRole('navigation', { name: 'Main' })).toHaveCount(0);
  await page.goto('/');
  await expect(signedOut(page)).toBeVisible();
  expect(await shown(page)).toBeNull();
  await page.close();
  expect(await wordsLeft(context, baseURL!)).toEqual([]);
});

test('offline with changes that have not synced: it asks, Cancel loses nothing, and going ahead erases without loading a page', async ({ page, context, baseURL }) => {
  const api = await start(page, context, baseURL!);
  await unsynced(page, api, ['Feed it at noon today', 'Sourdough starter jar']);
  await signOut(page);
  const ask = page.getByRole('dialog', { name: /^Sign out and lose \d+ changes?\?$/ });
  await expect(ask.getByText('Sign out and lose 2 changes?')).toBeVisible();
  await expect(ask.getByText("You're offline, so they haven't synced.")).toBeVisible();
  await expect(ask.getByRole('button', { name: 'Try again' })).toHaveCount(0);
  await ask.getByRole('button', { name: 'Cancel' }).click();
  await expect(ask).toHaveCount(0);
  await expect(account(page).getByRole('button', { name: 'Sign out', exact: true })).toBeFocused();
  await page.reload();
  await openSettings(page);
  await expect(account(page).getByRole('button', { name: 'Sign out', exact: true })).toBeVisible();

  const loads: string[] = [];
  // A question open over the page has an entry in the browser's history, which is no load.
  page.on('request', (request) => void (request.isNavigationRequest() && loads.push(request.url())));
  await signOut(page);
  await expect(ask.getByText('Sign out and lose 2 changes?')).toBeVisible();
  await ask.getByRole('button', { name: 'Sign out anyway' }).click();
  await expect(signedOut(page)).toBeFocused();
  await expect(page.getByText(/synced/)).toHaveCount(0);
  expect(loads).toEqual([]);
  await page.close();
  expect(await wordsLeft(context, baseURL!)).toEqual([]);
});

test('online, when the last sync fails: Try again signs out once it works', async ({ page, context, baseURL }) => {
  const api = await start(page, context, baseURL!);
  await unsynced(page, api, ['Sourdough starter jar'], 'error');
  await signOut(page);
  const ask = page.getByRole('dialog', { name: /^Sign out and lose \d+ changes?\?$/ });
  await expect(ask.getByText('Sign out and lose 1 change?')).toBeVisible();
  await expect(ask.getByText("It hasn't synced.")).toBeVisible();
  api.sync = 'ok';
  await ask.getByRole('button', { name: 'Try again' }).click();
  await expect(signedOut(page)).toBeVisible();
  await page.close();
  expect(await wordsLeft(context, baseURL!)).toEqual([]);
});

test.describe('the tab closed part way', () => {
  test('during the last sync: the next page finishes it, and never shows the plan', async ({ page, context, baseURL }) => {
    const api = await start(page, context, baseURL!);
    await unsynced(page, api, ['Sourdough starter jar'], 'hangs');
    await signOut(page);
    await expect(account(page).getByRole('button', { name: 'Signing out…' })).toBeDisabled();
    await expect(account(page).getByRole('button', { name: 'Cancel' })).toBeFocused();
    await page.close();

    api.sync = 'ok';
    await watchFor(context, WORDS);
    const next = await context.newPage();
    await next.goto('/');
    await expect(signedOut(next)).toBeVisible();
    await expect(next.getByText(/synced/)).toHaveCount(0);
    expect(await shown(next)).toBeNull();
    await next.close();
    expect(await wordsLeft(context, baseURL!)).toEqual([]);
  });

  test("at the question: the next page says what hasn't synced and keeps it, until it can sync or is erased", async ({ page, context, baseURL }) => {
    const api = await start(page, context, baseURL!);
    await unsynced(page, api, ['Sourdough starter jar']);
    await signOut(page);
    await expect(page.getByRole('dialog', { name: /^Sign out and lose \d+ changes?\?$/ })).toBeVisible();
    await page.close();

    await watchFor(context, WORDS);
    const next = await context.newPage();
    await next.goto('/');
    await expect(signedOut(next)).toBeFocused();
    await expect(next.getByText("1 change hasn't synced.")).toBeVisible();
    expect(await shown(next)).toBeNull();
    // Still here, to sign in to.
    expect(await wordsLeft(context, baseURL!)).toEqual(WORDS);

    await next.getByRole('button', { name: 'Erase from this browser' }).click();
    const ask = next.getByRole('dialog', { name: 'Erase your plan from this browser?' });
    await expect(ask.getByText("1 change hasn't synced and will be lost.")).toBeVisible();
    await ask.getByRole('button', { name: 'Cancel' }).click();
    await expect(next.getByText("1 change hasn't synced.")).toBeVisible();

    // Back online, the page tries by itself, and finishes.
    api.sync = 'ok';
    await next.evaluate(() => window.dispatchEvent(new Event('online')));
    await expect(next.getByText("1 change hasn't synced.")).toHaveCount(0);
    await expect(signedOut(next)).toBeVisible();
    await expect(next.getByRole('button')).toHaveText(['Sign in']);
    expect(await shown(next)).toBeNull();
    await next.close();
    expect(await wordsLeft(context, baseURL!)).toEqual([]);
  });

  test('as it erases: the next page never shows the plan', async ({ page, context, baseURL }) => {
    const api = await start(page, context, baseURL!);
    await unsynced(page, api, ['Sourdough starter jar']);
    await signOut(page);
    await page.getByRole('dialog', { name: /^Sign out and lose \d+ changes?\?$/ }).getByRole('button', { name: 'Sign out anyway' }).click({ noWaitAfter: true });
    await page.close();

    await watchFor(context, WORDS);
    const next = await context.newPage();
    await next.goto('/');
    await expect(signedOut(next)).toBeVisible();
    expect(await shown(next)).toBeNull();
    // Closed before the erase began, what hadn't synced waits here. After it, nothing is left.
    const waits = await next.getByText("1 change hasn't synced.").count();
    await next.close();
    expect(await wordsLeft(context, baseURL!)).toEqual(waits ? WORDS : []);
  });
});

test('a sign-in that has run out keeps the plan, with a button that erases it', async ({ page, context, baseURL }) => {
  await start(page, context, baseURL!);
  await loseSignIn(page);
  await page.reload();
  await openSettings(page);
  await expect(account(page).getByText('Signed out', { exact: true })).toBeVisible();
  await account(page).getByRole('button', { name: 'Erase from this browser' }).click();
  const ask = page.getByRole('dialog', { name: 'Erase your plan from this browser?' });
  await expect(ask.getByText('Erase your plan from this browser?')).toBeVisible();
  await expect(ask.getByText(/synced/)).toHaveCount(0);
  await ask.getByRole('button', { name: 'Yes, erase' }).click();
  await expect(signedOut(page)).toBeVisible();
  await page.close();
  expect(await wordsLeft(context, baseURL!)).toEqual([]);
});
