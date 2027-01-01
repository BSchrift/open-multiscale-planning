// What comes in the middle of a tutorial shown again: a key or a tap too many, a link from outside the app, the capture
// shortcut, a slow device, no connection, signing out. None of it changes the plan, or leaves a tutorial to come unasked.

import { expect, onMac, test } from '../platform';
import type { Page } from '@playwright/test';
import { HISTORY } from '../../src/core/history-testing';
import { account, readRecord } from '../seed';
import type { Seed } from '../seed';
import { backend, openSignedIn } from '../sign-out';
import { AROUND, at, firstStretch, gone, kept, nav, next, press, rows, settings, show, skip, startOver, through, tip, used } from './tutorials';

test.use({ timezoneId: HISTORY.zone });

const ONE_OFF: Seed[] = [{ type: 'task', id: 'boiler', fields: { kind: 'one_off', title: 'Book the boiler service', estimate_min: 30 } }];

/** Has the app hear a link from outside it, as a widget's or a notification's, which the browser build never does. */
async function links(page: Page) {
  await page.route(/\/src\/platform\/web\.ts(\?.*)?$/, async (route) => {
    const response = await route.fetch();
    const text = await response.text();
    const body = text.replace(/kind: ["']web["'],/, (m) => `${m} onAppLink: (listener) => { window.appLink = listener; return () => undefined; }, hotkey: { onCapture: (listener) => { window.capture = listener; return () => undefined; } },`);
    expect(body).not.toBe(text);
    await route.fulfill({ response, body });
  });
}
const follow = (page: Page, link: { screen: 'today' | 'week' | 'plan' }) => page.evaluate((to) => (window as unknown as { appLink(link: unknown): void }).appLink(to), link);

test('a key pressed once too often after a step changes nothing', async ({ page }, info) => {
  await used(page, info.project.name === 'phone');
  const before = await kept(page);
  await show(page, 'first-week');
  await at(page, 'hours-free');
  await page.keyboard.press('Enter');
  await gone(page);
  await expect(page.getByRole('heading', { name: 'Unavailable hours' })).toBeFocused();
  for (const key of ['Space', 'Enter']) await page.keyboard.press(key);
  await expect(page.getByRole('region', { name: 'Setup' }).getByText('10pm to 7am')).toBeVisible();
  await press(page, 'Save and exit');

  await show(page, 'first-stretch');
  for (const on of ['Practices', 'Projects', 'Finish']) {
    await through(page);
    await page.getByRole('navigation', { name: 'Planning steps' }).getByRole('button', { name: new RegExp(on) }).click();
  }
  await at(page, 'stretch-finish');
  await page.keyboard.press('Enter');
  await gone(page);
  await page.keyboard.press('Enter');
  await page.keyboard.press('Space');
  await expect(page.getByRole('button', { name: 'Save and exit' })).toBeVisible();
  await press(page, 'Save and exit');
  expect(await kept(page)).toEqual(before);
});

test("a tap on the hours is the step's, and changes none of them", async ({ page }, info) => {
  await used(page, info.project.name === 'phone');
  const before = await kept(page);
  await show(page, 'first-week');
  await at(page, 'hours-free');
  const { x, y, width, height } = (await page.getByRole('region', { name: 'Setup' }).getByText('Weekends', { exact: true }).boundingBox())!;
  await page.mouse.click(x + width / 2, y + height / 2);
  await gone(page);
  await page.waitForTimeout(300);
  await press(page, 'Save and exit');
  expect(await kept(page)).toEqual(before);
});

test('Skip it pressed twice skips the one, and leaves no other to come', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  await used(page, phone);
  const before = await kept(page);
  await show(page, 'first-week');
  await at(page, 'hours-free');
  await press(page, 'Skip tutorial');
  await at(page, 'skip');
  await page.waitForTimeout(400);
  await tip(page).getByRole('button', { name: 'Skip it' }).dblclick();
  await gone(page);
  await press(page, 'Save and exit');
  await nav(page).getByRole('button', { name: /^Today/ }).click();
  await page.waitForTimeout(1200);
  await gone(page);
  expect(await kept(page)).toEqual(before);
});

test('a link that closes the page under a card closes the card too, and leaves nothing to come', async ({ page }, info) => {
  test.skip(onMac, "The Mac app's pages are its own, so the link can't be stood in for");
  const phone = info.project.name === 'phone';
  await links(page);
  await used(page, phone);
  const before = await kept(page);
  for (const id of ['first-week', 'first-stretch', 'around'] as const) {
    await show(page, id);
    await at(page, { 'first-week': 'hours-free', 'first-stretch': 'stretch-dates', around: 'capture' }[id]);
    await follow(page, id === 'around' ? { screen: 'plan' } : { screen: 'today' });
    await gone(page);
    if (id === 'around') await press(page, 'Save and exit');
    await nav(page).getByRole('button', { name: /^Today/ }).click();
    await page.waitForTimeout(1200);
    await gone(page);
    await settings(page, phone);
  }
  // Planning, opened by the link, is planning as ever, which keeps its step and its time.
  const after = (await kept(page)) as { here: [string, string][] };
  expect(after.here.filter(([key]) => key.includes('tour'))).toEqual((before as typeof after).here.filter(([key]) => key.includes('tour')));
});

test('Capture, opened from outside over a card, takes what is typed', async ({ page }, info) => {
  test.skip(onMac, "The Mac app's pages are its own, so the shortcut can't be stood in for");
  await links(page);
  await used(page, info.project.name === 'phone');
  await show(page, 'around');
  await at(page, 'capture');
  await page.evaluate(() => (window as unknown as { capture(): void }).capture());
  await gone(page);
  await expect(page.getByRole('combobox', { name: 'Capture to Inbox' })).toBeFocused();
  await page.keyboard.type('Ask about the gutter');
  await page.keyboard.press('Enter');
  await expect(nav(page).getByRole('button', { name: /^Inbox,? 1/ })).toBeVisible();
});

test('goes round the app from each page’s start, and leaves what was open where it was', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  await used(page, phone, ONE_OFF);
  await nav(page).getByRole('button', { name: 'Plan', exact: true }).click();
  const pane = page.locator('.pane[aria-hidden="false"]');
  await pane.getByRole('button', { name: /^Current plan/ }).click();
  const open = pane.getByRole('heading', { level: 1, name: 'Current plan' });
  await expect(open).toBeVisible();
  await settings(page, phone);
  await show(page, 'around');
  expect(await through(page)).toEqual(AROUND);
  await nav(page).getByRole('button', { name: 'Plan', exact: true }).click();
  await expect(open).toBeVisible();
});

test('on a slow device no page is left out', async ({ page }, info) => {
  test.skip(onMac || info.project.name === 'phone', 'Where the database is in a worker, which can be slowed');
  test.setTimeout(90_000);
  await page.addInitScript(() => {
    const post = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (this: Worker, ...args: [unknown]) {
      const wait = (window as unknown as { slow?: number }).slow;
      if (wait) setTimeout(() => post.apply(this, args), wait);
      else post.apply(this, args);
    } as typeof post;
  });
  await used(page, false, ONE_OFF);
  await page.evaluate(() => Object.assign(window, { slow: 150 }));
  await show(page, 'around');
  expect(await through(page)).toEqual(AROUND);
});

test('goes on with no connection', async ({ page, context }, info) => {
  test.skip(onMac, 'The Mac app has all of it with it');
  await used(page, info.project.name === 'phone');
  const before = await kept(page);
  await page.evaluate(() => (window as unknown as { multiscaleLoadScreens(): Promise<void> }).multiscaleLoadScreens());
  await show(page, 'first-week');
  await at(page, 'hours-free');
  await context.setOffline(true);
  await next(page);
  await press(page, 'Continue');
  expect(await through(page)).toEqual(['mind-add']);
  await press(page, 'Start planning');
  expect(await through(page)).toEqual(['week-steps']);
  await press(page, 'Save and exit');
  expect(await firstStretch(page)).toHaveLength(4);
  expect(await kept(page)).toEqual(before);
});

test('signing out part way through all three leaves none of it to whoever is next', async ({ page, context, baseURL }) => {
  test.skip(onMac, 'The Mac app keeps the plan on the Mac.');
  const api = await backend(context, baseURL!);
  await openSignedIn(page, api, [{ type: 'task', id: 't', fields: { kind: 'inbox', title: 'Sourdough starter' } }]);
  await rows(page).scrollIntoViewIfNeeded();
  await startOver(page);
  await next(page);
  await through(page).catch(() => undefined);
  await gone(page);
  await press(page, 'Save and exit');
  await account(page).getByRole('button', { name: 'Sign out', exact: true }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Signed out' })).toBeVisible();
  await page.waitForTimeout(1200);
  await gone(page);
  expect(await page.evaluate(() => Object.keys(localStorage).filter((key) => /tour|setup/.test(key)))).toEqual([]);
});

test("lights Settings while setup's pages are shown again", async ({ page }, info) => {
  test.skip(info.project.name === 'phone', 'A flow covers the tab bar there');
  await used(page, false);
  await show(page, 'first-week');
  await at(page, 'hours-free');
  await expect(page.locator('.side [aria-current="page"]')).toHaveText(/Settings/);
  await skip(page);
  // It was set up already, and when stays as it was.
  expect(await readRecord(page, 'settings', 'settings')).toMatchObject({ setup_done_at: '2026-01-01T00:00:00.000Z' });
});
