// Back, on every card but a tutorial's first: through the cards before it, on whichever page each is, and on again. It only
// moves through the tutorial, and changes nothing.

import { expect, test } from '../platform';
import type { Locator, Page } from '@playwright/test';
import { HISTORY } from '../../src/core/history-testing';
import { voice } from '../../src/ui/tour/words';
import { openSeeded, planStretch, startPlanningOnToday } from '../seed';
import type { Seed } from '../seed';
import { at, gone, kept, nav, next, NEXT, press, rows, show, skip, slow, step, through, tip, USED, used } from './tutorials';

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

test('goes back through planning a week to its first card, a step at a time, and on again, and changes nothing', async ({ page }, info) => {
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
  const planned = there.slice(there.indexOf('week-steps'));
  expect(await along(page, 'back', 'week-steps')).toEqual(planned.slice(0, -1).reverse());
  // Setup's pages are out of planning, where they've been doing things.
  await expect(back(page)).toHaveCount(0);
  expect(await along(page, 'next', 'review-week')).toEqual(planned.slice(1));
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
  await expect(back(page)).toHaveCount(0);
  await next(page);
  await at(page, 'pick-list');
});

// It goes to another page only where nothing's lost by leaving the one they're on, and on again is to just where they were.
// Anywhere else a page's first card has no Back, as a tutorial's first hasn't.

test("doesn't leave Process once something's chosen there, and what was chosen stays", async ({ page }) => {
  await processing(page);
  await expect(back(page)).toBeVisible();
  await next(page);
  await at(page, 'process-where');
  await next(page);
  await at(page, 'process-kinds');
  await page.getByRole('option', { name: /^One offs/ }).click();
  await at(page, 'process-week');
  expect(await along(page, 'back', 'process-time')).toEqual(['process-where', 'process-time']);
  await expect(back(page)).toHaveCount(0);
  expect(await along(page, 'next', 'process-week')).toEqual(['process-where', 'process-week']);
  await expect(page.locator('.pxgo')).toHaveText('Add to One offs');
});

/** Somebody set up, part way through the first week and done with the other two, back in the app. */
async function partWay(page: Page, pages: string[], more: Seed[] = []) {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.clock.setFixedTime(new Date(HISTORY.now));
  await openSeeded(page, [...USED.filter((seed) => seed.type !== 'week_plan'), ...more]);
  await page.evaluate((pages) => {
    localStorage.setItem('multiscale.tour.first-week', JSON.stringify({ here: true, pages }));
    for (const other of ['around', 'first-stretch']) localStorage.setItem(`multiscale.tour.${other}`, JSON.stringify({ pages: [], over: 'skipped' }));
  }, pages);
  // What was seeded is written down first.
  await page.waitForTimeout(600);
  await page.goto('/');
  await expect(nav(page)).toBeVisible();
}
const ITEM: Seed[] = [{ type: 'task', id: 'item', fields: { kind: 'inbox', title: 'Call the plumber' } }];

for (const from of ['the Inbox', 'planning a stretch'])
  test(`has no Back out of Process opened from ${from}`, async ({ page }) => {
    await partWay(page, ['hours', 'mind', 'inbox'], ITEM);
    if (from === 'the Inbox') await nav(page).getByRole('button', { name: /^Inbox/ }).click();
    else {
      await nav(page).getByRole('button', { name: 'Plan', exact: true }).click();
      await planStretch(page);
      await step(page, 'Inbox');
    }
    await press(page, 'Process 1 item');
    await at(page, 'process-time');
    await expect(back(page)).toHaveCount(0);
  });

const dates = (page: Page) => page.locator('.wkdates');
/** Planning next week, with this one not planned, which is the one planning opens on by itself. */
async function planNext(page: Page, phone: boolean) {
  if (phone) {
    await page.getByRole('button', { name: 'View and week' }).click();
    await page.getByRole('menuitem', { name: 'Plan next week' }).click();
  } else {
    await nav(page).getByRole('button', { name: 'Week' }).click();
    await page.getByRole('button', { name: 'Next week' }).first().click();
    await expect(page.getByRole('heading', { name: 'Next week', level: 1 })).toBeVisible();
    await page.getByRole('button', { name: /^Plan next week|^Start planning/ }).first().click();
  }
  await at(page, 'week-steps');
  await expect(dates(page)).toHaveText('Nov 9 to 15');
}
test('goes back from planning a week just opened, and on to the same week', async ({ page }, info) => {
  await partWay(page, ['hours', 'mind'], ITEM);
  await planNext(page, info.project.name === 'phone');
  const before = await kept(page);
  expect(await along(page, 'back', 'hours-free')).toEqual(['mind-add', 'hours-free']);
  expect(await along(page, 'next', 'week-steps')).toEqual(['mind-add', 'week-steps']);
  await expect(dates(page)).toHaveText('Nov 9 to 15');
  expect(((await kept(page)) as { written: unknown }).written).toEqual((before as { written: unknown }).written);
});

// A screen reader may press a button with nothing but its click.
for (const by of ['hand', 'click alone'])
  test(`has no Back out of planning once something's been done there by ${by}, and keeps the week they were on`, async ({ page }, info) => {
    await partWay(page, ['hours', 'mind'], ITEM);
    await planNext(page, info.project.name === 'phone');
    await through(page);
    const press = (button: Locator) => (by === 'hand' ? button.click() : button.evaluate((el: HTMLElement) => el.click()));
    await press(page.getByRole('button', { name: 'Next week' }));
    await expect(dates(page)).toHaveText('Nov 16 to 22');
    await press(page.getByRole('navigation', { name: 'Planning steps' }).getByRole('button', { name: /Pick/ }));
    await at(page, 'pick-list');
    expect(await along(page, 'back', 'week-steps')).toEqual(['inbox-process', 'week-steps']);
    await expect(back(page)).toHaveCount(0);
    await expect(dates(page)).toHaveText('Nov 16 to 22');
  });

test('closed by the browser on its first card after going back, shows the rest as each is come to', async ({ page }, info) => {
  await used(page, info.project.name === 'phone');
  await show(page, 'first-stretch');
  await at(page, 'stretch-dates');
  await through(page);
  await step(page, 'Practices');
  await at(page, 'stretch-practices');
  expect(await along(page, 'back', 'stretch-dates')).toEqual(['stretch-goals', 'stretch-dates']);
  await page.waitForTimeout(400);
  await page.evaluate(() => document.querySelector<HTMLDialogElement>('dialog.tour')!.close());
  await gone(page);
  await step(page, 'Practices');
  await at(page, 'stretch-practices');
});

test('skipped after going back, leaves them where they were', async ({ page }) => {
  await processing(page);
  await back(page).click();
  await at(page, 'inbox-process');
  await expect(page.getByRole('dialog', { name: 'Process Inbox' })).toHaveCount(0);
  await skip(page);
  await expect(page.getByRole('dialog', { name: 'Process Inbox' })).toContainText('Book the boiler service');
});

test('Escape while it goes back to another page does nothing, and asks as ever once it is there', async ({ page }, info) => {
  test.setTimeout(60_000);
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
  await back(page).click();
  await expect(page.getByRole('navigation', { name: 'Planning steps' }).locator('[aria-current]')).toContainText('Inbox');
  await page.keyboard.press('Escape');
  await at(page, 'week-steps');
  await page.keyboard.press('Escape');
  await at(page, 'skip');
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
