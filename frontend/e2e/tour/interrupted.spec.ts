// What comes in the middle of a tutorial shown again: a key or a tap too many, a link from outside the app, the capture
// shortcut, a slow device, no connection, signing out. None of it changes the plan, or leaves a tutorial to come unasked.

import { expect, onMac, test } from '../platform';
import type { Page } from '@playwright/test';
import { HISTORY } from '../../src/core/history-testing';
import { account, addTo, openGoal, planStretch, readRecord } from '../seed';
import type { Seed } from '../seed';
import { backend, openSignedIn } from '../sign-out';
import { AROUND, at, firstStretch, gone, kept, nav, next, press, rows, settings, show, skip, startOver, step, through, tip, used } from './tutorials';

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
    // The page that came has the focus, so a screen reader and the keys go on from there.
    await expect(page.locator(':focus')).toHaveCount(1);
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

test('Capture, opened from outside as the tutorial goes back to a page, is what they have, and the tutorial goes', async ({ page }, info) => {
  test.skip(onMac, "The Mac app's pages are its own, so the shortcut can't be stood in for");
  await links(page);
  await used(page, info.project.name === 'phone');
  await show(page, 'first-week');
  await through(page);
  for (const on of ['Continue', 'Start planning']) {
    await press(page, on);
    await through(page);
  }
  await step(page, 'Pick');
  await at(page, 'pick-list');
  // Nothing's in the Inbox, so its second card is looked for a while before the first.
  await tip(page).getByRole('button', { name: 'Back', exact: true }).click();
  await expect(page.getByRole('navigation', { name: 'Planning steps' }).locator('[aria-current]')).toContainText('Inbox');
  await page.evaluate(() => (window as unknown as { capture(): void }).capture());
  await expect(page.getByRole('combobox', { name: 'Capture to Inbox' })).toBeVisible();
  await gone(page);
  await page.waitForTimeout(1500);
  await gone(page);
  await expect(page.getByRole('combobox', { name: 'Capture to Inbox' })).toBeFocused();
});

test("goes round the app from each page's start, and leaves what was open as it was, what's typed in it too", async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  test.setTimeout(60_000);
  await used(page, phone, ONE_OFF);
  await openGoal(page, 'A home we like');
  // On phone the form is a sheet over the tab bar, so there's no leaving it open.
  const field = page.getByRole('form', { name: 'Add project' }).getByLabel('Name');
  if (!phone) {
    await addTo(page, 'A home we like', 'Add project');
    await field.fill('Lay the patio');
  }
  await settings(page, phone);
  await show(page, 'around');
  await at(page, 'capture');
  await next(page);
  await at(page, 'inbox-list');
  await next(page);
  await at(page, 'plan-cards');
  if (!onMac) {
    // The browser's Back is the tutorial's still, over pages of its own.
    await page.goBack();
    await at(page, 'skip');
    await page.goBack();
    await at(page, 'plan-cards');
  }
  expect(await through(page)).toEqual(AROUND.slice(2));
  await nav(page).getByRole('button', { name: 'Plan', exact: true }).click();
  await expect(page.locator('.pane[aria-hidden="false"]').getByRole('heading', { level: 1, name: 'A home we like' })).toBeVisible();
  if (!phone) {
    await expect(field).toHaveValue('Lay the patio');
    await field.fill('');
  }
  if (onMac) return;
  // And then the page's: from the goal to the cards.
  await page.goBack();
  await expect(page.locator('.pane[aria-hidden="false"]').getByRole('heading', { level: 1, name: 'Plan', exact: true })).toBeVisible();
});

test('the first time round, a notification that takes them elsewhere ends it, rather than bring its first card back', async ({ page }, info) => {
  test.skip(onMac, "The Mac app's pages are its own, so the link can't be stood in for");
  await links(page);
  await used(page, info.project.name === 'phone');
  await page.evaluate(() => localStorage.setItem('multiscale.tour.first-week', JSON.stringify({ pages: [], here: true, over: 'skipped' })));
  await page.goto('/');
  await at(page, 'capture');
  await next(page);
  await at(page, 'inbox-list');
  await follow(page, { screen: 'today' });
  await gone(page);
  await page.waitForTimeout(1200);
  await gone(page);
  await expect(nav(page).getByRole('button', { name: /^Today/ })).toHaveAttribute('aria-current', 'page');
});

test("a tap on the lit Finish only goes on when it's shown again, and finishes the stretch the first time", async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  test.setTimeout(90_000);
  await used(page, phone);
  const before = await kept(page);
  const steps = page.getByRole('navigation', { name: 'Planning steps' });
  const toFinish = async () => {
    for (const on of ['Practices', 'Projects', 'Finish']) {
      await through(page);
      await steps.getByRole('button', { name: new RegExp(on) }).click();
    }
    await at(page, 'stretch-finish');
    const { x, y, width, height } = (await page.locator('[data-tour="stretch-finish"]').filter({ hasText: /^Finish$/ }).boundingBox())!;
    await page.mouse.click(x + width / 2, y + height / 2);
    await gone(page);
  };
  await show(page, 'first-stretch');
  await toFinish();
  await page.waitForTimeout(300);
  await expect(steps).toBeVisible();
  await press(page, 'Save and exit');
  expect(await kept(page)).toEqual(before);

  await page.evaluate(() => {
    for (const id of ['first-week', 'around']) localStorage.setItem(`multiscale.tour.${id}`, JSON.stringify({ pages: [], here: true, over: 'skipped' }));
  });
  await page.goto('/');
  await nav(page).getByRole('button', { name: 'Plan', exact: true }).click();
  await planStretch(page, page.locator('.pane[aria-hidden="false"]'));
  await toFinish();
  await expect(page.getByText(/^Your plan for .* is set\./)).toBeVisible();
});

test.describe('on a slow device', () => {
  test.skip(({ isMobile }) => onMac || !!isMobile, 'Where the database is in a worker, which can be slowed');

  /** Each thing asked of the database takes so much longer, once it's said to. */
  async function slowed(page: Page, by: number, more: Seed[] = ONE_OFF) {
    await page.addInitScript(() => {
      const post = Worker.prototype.postMessage;
      Worker.prototype.postMessage = function (this: Worker, ...args: [unknown]) {
        const wait = (window as unknown as { slow?: number }).slow;
        if (wait) setTimeout(() => post.apply(this, args), wait);
        else post.apply(this, args);
      } as typeof post;
    });
    await used(page, false, more);
    await page.evaluate((slow) => Object.assign(window, { slow }), by);
  }

  test('no page is left out, however long it takes', async ({ page }) => {
    test.setTimeout(150_000);
    await slowed(page, 400);
    await show(page, 'around');
    expect(await through(page)).toEqual(AROUND);
  });

  test('planning’s first card waits for the Inbox under it, and Process is pointed out after it', async ({ page }) => {
    test.setTimeout(150_000);
    await slowed(page, 400, [{ type: 'task', id: 'color', fields: { kind: 'inbox', title: 'Choose a paint color' } }]);
    await show(page, 'first-week');
    for (const on of ['Continue', 'Start planning']) {
      await through(page);
      await press(page, on);
    }
    expect(await through(page)).toEqual(['week-steps', 'inbox-process']);
  });

  for (const way of ['Escape', 'Skip tutorial'])
    test(`${way} ends it while a page is waited for`, async ({ page }) => {
      test.setTimeout(90_000);
      await slowed(page, 400);
      await show(page, 'around');
      await at(page, 'capture');
      await next(page);
      await expect(page.locator('.tour .tour-tip[data-step]')).toHaveCount(0);
      // Not before there's a way out to see: till then there's nothing it could be meant for.
      if (way === 'Escape') {
        await page.keyboard.press('Escape');
        await page.waitForTimeout(200);
        await expect(page.locator('.tour')).toHaveCount(1);
      }
      await expect(page.getByRole('button', { name: 'Skip tutorial' })).toBeVisible();
      if (process.env.SHOTS_DIR) await page.screenshot({ path: `${process.env.SHOTS_DIR}/waiting.png` });
      if (way === 'Escape') await page.keyboard.press('Escape');
      else await press(page, way);
      await gone(page);
      await page.waitForTimeout(3000);
      await gone(page);
    });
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

for (const [which, code, name, first] of [
  ['first-week', 'setup/Again', 'Setup', 'hours-free'],
  ['first-stretch', 'plan/Flow', 'Plan', 'stretch-dates'],
] as const)
  test(`${which}: a page whose code never comes says it's loading, then has a way out, and another go at the same tutorial`, async ({ page }, info) => {
    test.skip(onMac, 'The Mac app has its code with it');
    test.setTimeout(60_000);
    let answers = false;
    // Held rather than refused: a refusal is said by the screen itself (screenLoad.tsx).
    await page.route(new RegExp(`/src/ui/screens/${code}\\.tsx(\\?.*)?$`), (route) => (answers ? route.continue() : undefined));
    await used(page, info.project.name === 'phone');
    await show(page, which);
    const flow = page.getByRole('region', { name, exact: true });
    await expect(flow.getByRole('status')).toHaveText('Loading…');
    await flow.getByRole('button', { name: 'Go back' }).click();
    await expect(rows(page)).toBeVisible();
    await gone(page);

    await show(page, which);
    await expect(flow.getByRole('button', { name: 'Try again' })).toBeVisible();
    await expect(flow.getByRole('status')).toHaveText('Still loading…');
    if (process.env.SHOTS_DIR) await page.screenshot({ path: `${process.env.SHOTS_DIR}/flow-waits-${info.project.name}.png` });
    answers = true;
    await flow.getByRole('button', { name: 'Try again' }).click();
    await at(page, first);
    await expect(flow.getByText(/oading…/)).toHaveCount(0);
    await through(page);
    await press(page, 'Save and exit');
    await expect(rows(page)).toBeVisible();
  });

// WebKit carries a page's messages to itself through its networking process. iOS ends that while the app is in the
// background, and a channel made before then never answers again. React's work goes over one made as the page loads.
test("a page back from the background, whose messages to itself have stopped, still draws what's opened", async ({ page, browserName }, info) => {
  test.skip(browserName !== 'webkit', "No other engine's stop, and the script leaves them be");
  await page.addInitScript(() => {
    const process = { now: 0, ending: false };
    const Channel = window.MessageChannel;
    window.MessageChannel = class extends Channel {
      constructor() {
        super();
        const made = process.ending ? -1 : process.now;
        for (const port of [this.port1, this.port2]) {
          const post = port.postMessage.bind(port) as (...args: unknown[]) => void;
          port.postMessage = (...args: unknown[]) => void (made === process.now && post(...args));
        }
      }
    };
    // As in the iPhone app, a screen's code isn't loaded ahead.
    Object.assign(window, { process, requestIdleCallback: () => 0, cancelIdleCallback: () => undefined });
  });
  await used(page, info.project.name === 'phone');
  /** Gone, and the page seen again: once it has gone, or while it's going, so a channel made then goes with it. */
  const seenAgain = (ending: boolean) =>
    page.evaluate((ending) => {
      const { process } = window as unknown as { process: { now: number; ending: boolean } };
      process.now++;
      process.ending = ending;
      document.dispatchEvent(new Event('visibilitychange'));
      process.ending = false;
    }, ending);
  await seenAgain(false);
  await show(page, 'first-week');
  await at(page, 'hours-free');
  expect(await through(page)).toEqual(['hours-free']);
  // The next press finds that out.
  await seenAgain(true);
  await page.waitForTimeout(500);
  await press(page, 'Continue');
  expect(await through(page)).toEqual(['mind-add']);
});
