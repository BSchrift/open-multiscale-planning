import { expect, test } from './platform';
import type { Page, Request } from '@playwright/test';
import { signIn, standInApi } from './api';
import { account, go, openSeeded, saved } from './seed';

// Battery monitoring's sync count checks (docs/performance.md, Battery): each sync wakes the radio, so a flow that syncs
// more than it should is the battery bug most likely to slip in. These count, exactly, the syncs and the other requests
// to the API that ordinary flows make, on a clock the test moves.

test.use({ timezoneId: 'America/Chicago' });

const NOW = new Date('2026-11-04T15:00:00Z'); // Wednesday 9am, an hour from any change of day.

/** The requests to the API that aren't telemetry's batches, which have their own count each minute. */
const toApi = (request: Request, baseURL: string) =>
  new URL(request.url()).origin !== new URL(baseURL).origin && request.method() !== 'OPTIONS' && !request.url().endsWith('/v1/logs');

/**
 * Signs the browser build in against the stand-in API, lets its launch settle, then stops the page's clock, so nothing
 * syncs again until the test moves it. Returns the syncs and the other requests counted since.
 */
async function signedInAndStill(page: Page, baseURL: string) {
  const api = await standInApi(page.context(), baseURL);
  const requests: Request[] = [];
  page.context().on('request', (request) => void (toApi(request, baseURL) && requests.push(request)));
  await page.clock.install({ time: NOW });
  await openSeeded(page);
  await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible();
  // Saved before the sign-in and the reload, as telemetry.spec.ts explains.
  await saved(page, '"setup_done_at":"');
  await signIn(page);
  await page.reload();
  await expect(page.getByRole('navigation', { name: 'Main' })).toBeVisible();
  // Today drawn: it saves any planning task due, which goes 2 seconds later. Past that, the clock stops.
  await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible();
  const syncsAsked = () => requests.filter((request) => request.url().endsWith('/sync')).length;
  const answered = () => expect.poll(() => syncsAsked() > 0 && api.syncs === syncsAsked()).toBe(true);
  // Answered first: the clock's jump would run out the app's 30 seconds for a request still on its way.
  await answered();
  await page.clock.pauseAt(NOW.getTime() + 60_000);
  await answered();
  // A save that came as the clock stopped goes once it moves: on until two steps in a row start no sync.
  for (let quiet = 0; quiet < 2; ) {
    const before = syncsAsked();
    await page.clock.runFor('00:03');
    await answered();
    quiet = syncsAsked() === before ? quiet + 1 : 0;
  }
  const launch = { syncs: api.syncs, requests: requests.length };
  return {
    launch,
    syncs: () => api.syncs - launch.syncs,
    /** Those started, answered yet or not. */
    asked: () => syncsAsked() - launch.syncs,
    requests: () => requests.length - launch.requests,
    /** What each sync since the launch sent: the number of changes it pushed. */
    pushed: () => requests.slice(launch.requests).map((request) => (JSON.parse(request.postData() ?? '{}') as { changes?: unknown[] }).changes?.length ?? 0),
  };
}

/** Captures a task to the Inbox, which saves it at once. */
async function capture(page: Page, phone: boolean, title: string) {
  await (phone ? page.getByRole('button', { name: 'Capture a task' }) : page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: /Capture/ })).click();
  const dialog = page.getByRole('dialog', { name: 'Capture' });
  const field = dialog.getByRole('combobox', { name: /^Capture to/ });
  await field.fill(title);
  if (phone) await dialog.getByRole('button', { name: 'Save' }).click();
  else {
    // Desktop's stays open a moment to say so, on the clock that stopped.
    await field.press('Enter');
    await expect(dialog.getByRole('status')).toContainText('Saved to Inbox');
    await page.keyboard.press('Escape');
  }
  await expect(dialog).toHaveCount(0);
}

test('a launch makes one sync, and an idle hour one every 5 minutes, with no other request', async ({ page, baseURL }) => {
  // The hour runs every timer the app sets, in order, among them each second's redraw: on CI's phone runs about
  // 3.5 seconds a step, 45 in all, past the usual 30.
  test.setTimeout(120_000);
  const count = await signedInAndStill(page, baseURL!);
  // The first sync, then the planning tasks the launch made, pushed 2 seconds later: never more.
  expect(count.launch.syncs).toBeLessThanOrEqual(2);
  expect(count.launch.requests).toBe(count.launch.syncs);
  // On to the timer's first sync, a second at a time, so each step after it ends as one starts and waits for its answer.
  // Run on for the minute left over, the clock reached the app's 30 second limit for a request in a tenth of a second,
  // and on a busy machine the app gave the sync up before its answer came.
  await page.clock.runFor('03:50');
  for (let second = 0; count.asked() === 0 && second < 90; second++) await page.clock.runFor('00:01');
  await expect.poll(count.syncs).toBe(1);
  // The count after each is exact, so a sync that starts another shows, the last one's too.
  for (let step = 2; step <= 12; step++) {
    await page.clock.runFor('05:00');
    await expect.poll(count.syncs).toBe(step);
  }
  await page.clock.runFor('00:20');
  await expect.poll(count.asked).toBe(12);
  expect(count.requests()).toBe(12);
  expect(count.pushed()).toEqual(Array(12).fill(0));
});

test('one edit makes one push', async ({ page, baseURL }, info) => {
  const count = await signedInAndStill(page, baseURL!);
  await capture(page, info.project.name === 'phone', 'Return the books');
  expect(count.syncs()).toBe(0);
  await page.clock.runFor('00:02');
  await expect.poll(count.syncs).toBe(1);
  expect(count.pushed()).toEqual([1]);
});

test("three edits in 2 seconds make one push, and nothing more before the timer's sync", async ({ page, baseURL }, info) => {
  const phone = info.project.name === 'phone';
  const count = await signedInAndStill(page, baseURL!);
  await capture(page, phone, 'Buy stamps');
  await capture(page, phone, 'Call the bank');
  await capture(page, phone, 'Fix the gate');
  await page.clock.runFor('00:02');
  await expect.poll(count.syncs).toBe(1);
  expect(count.pushed()).toEqual([3]);
  // The timer's comes 5 minutes after the launch's, about a minute and a half from here.
  await page.clock.runFor('03:00');
  await expect.poll(count.syncs).toBe(1);
  expect(count.requests()).toBe(1);
});

test('Sync now makes one sync', async ({ page, baseURL }, info) => {
  const count = await signedInAndStill(page, baseURL!);
  // Settings opens on the running clock.
  await page.clock.resume();
  if (info.project.name === 'phone') {
    await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'More' }).click();
    await page.getByRole('button', { name: /^Settings/ }).click();
  } else {
    await go(page, 'Settings');
  }
  await account(page).getByRole('button', { name: 'Sync now' }).click();
  await expect.poll(count.syncs).toBe(1);
  // Opening Settings saved nothing to push.
  await page.clock.runFor('00:03');
  await expect.poll(count.syncs).toBe(1);
  expect(count.requests()).toBe(1);
});
