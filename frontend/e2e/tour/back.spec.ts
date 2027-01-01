// Back, on every card but a tutorial's first: through the cards before it, on whichever page each is, and on again. It only
// moves through the tutorial, and changes nothing.

import { expect, test } from '../platform';
import type { Page } from '@playwright/test';
import { HISTORY } from '../../src/core/history-testing';
import { voice } from '../../src/ui/tour/words';
import { startPlanningOnToday } from '../seed';
import type { Seed } from '../seed';
import { at, gone, kept, next, NEXT, press, rows, show, slow, step, through, tip, used } from './tutorials';

test.use({ timezoneId: HISTORY.zone });

const ONE_OFF: Seed[] = [{ type: 'task', id: 'boiler', fields: { kind: 'one_off', title: 'Book the boiler service', estimate_min: 30 } }];
const back = (page: Page) => tip(page).getByRole('button', { name: 'Back', exact: true });
const main = (page: Page) => tip(page).locator('.tour-main');

/** Presses a button on each card till there's none to press, or it's the last it should be on: the cards it came to. */
async function along(page: Page, press: 'back' | 'next', to: string) {
  const seen: string[] = [];
  for (let was = (await tip(page).getAttribute('data-step'))!; was !== to; ) {
    await (press === 'back' ? back(page) : main(page)).click();
    await expect.poll(async () => ((await tip(page).count()) ? await tip(page).getAttribute('data-step') : was), slow).not.toBe(was);
    seen.push((was = (await tip(page).getAttribute('data-step'))!));
  }
  return seen;
}

test('goes back through the first week to its first card, over every page, and on again, and changes nothing', async ({ page }, info) => {
  test.setTimeout(180_000);
  await used(page, info.project.name === 'phone', [...ONE_OFF, { type: 'week_pick', id: `pick:${NEXT}:boiler`, fields: { week_start: NEXT, task_id: 'boiler', minutes: 30 } }]);
  const before = await kept(page);
  await show(page, 'first-week');
  await at(page, 'hours-free');
  await expect(back(page)).toHaveCount(0);
  const there = await through(page);
  for (const on of ['Continue', 'Start planning']) {
    await press(page, on);
    there.push(...(await through(page)));
  }
  for (const on of ['Pick', 'Schedule']) {
    await step(page, on);
    there.push(...(await through(page)));
  }
  await step(page, 'Review');
  await at(page, 'review-unscheduled');
  await next(page);
  await at(page, 'review-week');
  there.push('review-unscheduled', 'review-week');
  expect(there).toEqual(['hours-free', 'mind-add', 'week-steps', 'pick-list', 'week-room', 'schedule-block', 'schedule-other', 'schedule-remove', 'schedule-place', 'review-unscheduled', 'review-week']);
  expect(await along(page, 'back', 'hours-free')).toEqual(there.slice(0, -1).reverse());
  await expect(page.getByRole('region', { name: 'Setup' })).toBeVisible();
  await expect(back(page)).toHaveCount(0);
  expect(await along(page, 'next', 'review-week')).toEqual(there.slice(1));
  // It hands over where it did before it was gone back from.
  await expect(main(page)).toHaveText(voice.finish);
  await main(page).click();
  await gone(page);
  await press(page, 'Save and exit');
  await expect(rows(page)).toBeVisible();
  expect(await kept(page)).toEqual(before);
});

test('goes back through the first stretch and on again, over what has nothing to show, and changes nothing', async ({ page }, info) => {
  test.setTimeout(120_000);
  await used(page, info.project.name === 'phone');
  const before = await kept(page);
  await show(page, 'first-stretch');
  await at(page, 'stretch-dates');
  await expect(back(page)).toHaveCount(0);
  const there: string[] = [];
  for (const on of ['Practices', 'Projects', 'Finish']) {
    there.push(...(await through(page)));
    await step(page, on);
  }
  await at(page, 'stretch-finish');
  there.push('stretch-finish');
  expect(await along(page, 'back', 'stretch-dates')).toEqual(there.slice(0, -1).reverse());
  await expect(back(page)).toHaveCount(0);
  expect(await along(page, 'next', 'stretch-finish')).toEqual(there.slice(1));
  await next(page);
  await gone(page);
  await press(page, 'Save and exit');
  expect(await kept(page)).toEqual(before);
});

test('goes back round the app, a tab at a time, to its first card', async ({ page }, info) => {
  await used(page, info.project.name === 'phone', ONE_OFF);
  await show(page, 'around');
  await at(page, 'capture');
  await expect(back(page)).toHaveCount(0);
  const there = ['capture', 'inbox-list', 'plan-cards', 'oneoffs-list', 'more-search'];
  expect(await along(page, 'next', 'more-search')).toEqual(there.slice(1));
  expect(await along(page, 'back', 'capture')).toEqual(there.slice(0, -1).reverse());
  await expect(back(page)).toHaveCount(0);
});

/** A first run as far as planning, with one thing typed: its Inbox, with the tutorial up. */
async function planning(page: Page) {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.clock.setFixedTime(new Date(HISTORY.now));
  await page.goto('/');
  await press(page, 'Skip');
  await at(page, 'hours-free');
  await next(page);
  await gone(page);
  await press(page, 'Continue');
  await at(page, 'mind-add');
  await next(page);
  await gone(page);
  await page.keyboard.type('Book the boiler service');
  await page.keyboard.press('Enter');
  await press(page, 'Start planning');
  await at(page, 'week-steps');
}
/** And into Process, past the time, at where it goes. */
async function processing(page: Page) {
  await planning(page);
  await next(page);
  await at(page, 'inbox-process');
  await next(page);
  await gone(page);
  await press(page, 'Process 1 item');
  await at(page, 'process-time');
}
const inbox = (page: Page) => page.getByRole('button', { name: 'Process 1 item' });

test('in a first week, goes back from planning to what was typed and to the hours, and on, with all of it still there', async ({ page }) => {
  await planning(page);
  expect(await along(page, 'back', 'hours-free')).toEqual(['mind-add', 'hours-free']);
  await expect(page.getByRole('heading', { name: 'Calendar and hours' })).toBeVisible();
  await expect(back(page)).toHaveCount(0);
  expect(await along(page, 'next', 'week-steps')).toEqual(['mind-add', 'week-steps']);
  await next(page);
  await at(page, 'inbox-process');
  await next(page);
  await gone(page);
  // The one typed, once.
  await expect(inbox(page)).toBeVisible();
});

test("a card whose press was made has a button that goes on, and doesn't ask for it again", async ({ page }) => {
  await processing(page);
  await back(page).click();
  await at(page, 'inbox-process');
  await expect(page.getByRole('dialog', { name: 'Process Inbox' })).toHaveCount(0);
  await expect(main(page)).toHaveText(voice.next);
  await next(page);
  await at(page, 'process-time');
  await expect(page.getByRole('dialog', { name: 'Process Inbox' })).toBeVisible();
  // Nor does a press on what it lights.
  await back(page).click();
  await at(page, 'inbox-process');
  await page.waitForTimeout(400);
  const { x, y, width, height } = (await inbox(page).boundingBox())!;
  await page.mouse.click(x + width / 2, y + height / 2);
  await at(page, 'process-time');
});

test('goes back from a menu to what opens it, and from there on into it again', async ({ page }) => {
  await processing(page);
  await next(page);
  await at(page, 'process-where');
  await next(page);
  await at(page, 'process-kinds');
  await back(page).click();
  await at(page, 'process-where');
  await expect(page.getByRole('option')).toHaveCount(0);
  await next(page);
  await at(page, 'process-kinds');
  await back(page).click();
  await at(page, 'process-where');
  await back(page).click();
  await at(page, 'process-time');
  await next(page);
  await at(page, 'process-where');
  await expect(main(page)).toHaveText(voice.handOver);
});

test("passes over the cards whose thing isn't there any more, to the nearest that can be shown", async ({ page }) => {
  await processing(page);
  await next(page);
  await at(page, 'process-where');
  await next(page);
  await at(page, 'process-kinds');
  await page.getByRole('option', { name: /^One offs/ }).click();
  await at(page, 'process-week');
  await next(page);
  await gone(page);
  await page.getByRole('button', { name: 'Add to this week' }).click();
  await page.locator('.pxgo').click();
  // The last in the Inbox, so Process and the button that opens it have gone.
  await at(page, 'pick-list');
  await back(page).click();
  await at(page, 'week-steps');
  await expect(main(page)).toHaveText(voice.next);
  await next(page);
  await at(page, 'pick-list');
});

test('closed by the browser after going back, leaves the page to the person, and is picked up at the card that was showing', async ({ page }) => {
  await processing(page);
  await back(page).click();
  await at(page, 'inbox-process');
  await page.waitForTimeout(400);
  // As Chrome on Android does at a second Back.
  await page.evaluate(() => document.querySelector<HTMLDialogElement>('dialog.tour')!.close());
  await gone(page);
  // Not back at once over what they closed it for.
  await page.waitForTimeout(1200);
  await gone(page);
  await page.goto('/');
  await startPlanningOnToday(page);
  await at(page, 'inbox-process');
  await expect(back(page)).toBeVisible();
});

test('opened again after going back, is picked up at the card that was showing', async ({ page }) => {
  await processing(page);
  await page.keyboard.press('Escape');
  await at(page, 'skip');
  await page.keyboard.press('Escape');
  await at(page, 'process-time');
  await back(page).click();
  await at(page, 'inbox-process');
  await page.waitForTimeout(600);
  await page.goto('/');
  await startPlanningOnToday(page);
  await at(page, 'inbox-process');
  await expect(back(page)).toBeVisible();
  await next(page);
  await gone(page);
  await inbox(page).click();
  await at(page, 'process-time');
});

test('goes back with the arrow key over pages, asks on Escape and returns to the card, and is between Skip tutorial and the main button for Tab and a screen reader', async ({ page, browserName }) => {
  await planning(page);
  await page.keyboard.press('ArrowLeft');
  await at(page, 'mind-add');
  await expect(tip(page)).toBeFocused();
  await expect(tip(page)).toHaveAccessibleName((voice.steps['mind-add'] as { title: string }).title);
  await expect(tip(page)).toHaveAccessibleDescription(/2 of 7$/);
  await expect(tip(page).getByRole('button')).toHaveText(['Skip tutorial', 'Back', voice.next]);
  // Safari's Tab passes over buttons, unless it's set not to.
  for (const name of browserName === 'webkit' ? [] : ['Skip tutorial', 'Back', voice.next]) {
    await page.keyboard.press('Tab');
    await expect(tip(page).getByRole('button', { name, exact: true })).toBeFocused();
  }
  await page.keyboard.press('Escape');
  await at(page, 'skip');
  await expect(back(page)).toHaveCount(0);
  await page.keyboard.press('Escape');
  await at(page, 'mind-add');
  await page.keyboard.press('ArrowLeft');
  await at(page, 'hours-free');
  // Nothing's before it.
  await page.keyboard.press('ArrowLeft');
  await page.waitForTimeout(500);
  await at(page, 'hours-free');
  await page.keyboard.press('ArrowRight');
  await at(page, 'mind-add');
});
