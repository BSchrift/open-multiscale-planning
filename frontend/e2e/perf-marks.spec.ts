// The KPI marks (src/core/perf.ts, docs/performance.md): each action makes exactly one measure of its name, so the
// performance runner can count on them. Nothing here is timed.

import { expect, test } from './platform';
import type { Page } from '@playwright/test';
import { toInstant } from '../src/core/dates';
import { NOON_ZONE } from './perf/harness';
import { grabMouse, openSeeded, pane, screenStill, startPlanningOnToday, touchDrag } from './seed';
import type { Seed } from './seed';

// Where it's about noon, so the block two hours on is on today at any hour.
test.use({ timezoneId: NOON_ZONE });

/** How many measures of each name the page holds. */
const counts = (page: Page) =>
  page.evaluate(() => performance.getEntriesByType('measure').reduce<Record<string, number>>((all, m) => ({ ...all, [m.name]: (all[m.name] ?? 0) + 1 }), {}));

const clear = (page: Page) => page.evaluate(() => performance.clearMeasures());

test('each action makes one measure: Today interactive, opening capture, typing, saving and each screen', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  await openSeeded(page);
  await expect(pane(page, 'Today').getByRole('heading', { level: 1 }).first()).toBeVisible();
  await expect.poll(() => page.evaluate(() => performance.getEntriesByName('today:interactive', 'mark').length)).toBe(1);
  await clear(page);

  if (phone) await page.getByRole('button', { name: 'Capture a task' }).click();
  else await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: /^Capture/ }).click();
  const field = page.getByRole('dialog', { name: 'Capture' }).getByRole('combobox', { name: /Capture to Inbox/ });
  await expect(field).toBeFocused();
  await expect.poll(() => counts(page)).toEqual({ 'capture.open': 1 });
  await clear(page);

  await page.keyboard.type('Buy');
  await expect.poll(() => counts(page)).toEqual({ 'capture.key': 3 });
  await clear(page);
  await page.keyboard.press('Enter');
  await expect(page.getByText(/Saved to Inbox/).first()).toBeVisible();
  await expect.poll(() => counts(page)).toEqual({ 'capture.save': 1 });
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', { name: 'Capture' })).toHaveCount(0);

  const main = page.getByRole('navigation', { name: 'Main' });
  const underMore = ['Notes', 'Analytics', 'Done', 'Settings'];
  const open = async (label: string) => {
    await clear(page);
    if (phone && underMore.includes(label)) {
      await main.getByRole('button', { name: 'More' }).click();
      await expect.poll(() => counts(page)).toEqual({ 'nav.more': 1 });
      await clear(page);
      await pane(page, 'More').getByRole('button', { name: new RegExp(`^${label}`) }).click();
    } else {
      await main.getByRole('button', { name: new RegExp(`^${label}`) }).click();
    }
    // Its measure ends once it's drawn with its data.
    await expect.poll(() => counts(page)).toEqual({ [`nav.${label.replace(' ', '').toLowerCase()}`]: 1 });
  };
  // The phone has no Week: its Today draws the week.
  if (!phone) await open('Week');
  for (const label of ['Inbox', 'Plan', 'One offs', ...underMore, 'Today']) await open(label);
});

const at = (hours: number) => toInstant(Math.ceil(Date.now() / 900_000) * 900_000 + hours * 3_600_000);
const WORK = (): Seed[] => [
  { type: 'task', id: 'i1', fields: { kind: 'inbox', title: 'Buy stamps' } },
  { type: 'task', id: 'i2', fields: { kind: 'inbox', title: 'Call the bank' } },
  { type: 'task', id: 'o1', fields: { kind: 'one_off', title: 'Return the books', estimate_min: 60 } },
  { type: 'task', id: 'o2', fields: { kind: 'one_off', title: 'Paint the fence', estimate_min: 30 } },
  { type: 'time_block', id: 'b1', fields: { task_id: 'o1', start: at(2), end: at(3), tz: NOON_ZONE } },
];

test('a task opened and saved each make one measure, and a save with nothing to save makes none', async ({ page }) => {
  await openSeeded(page, WORK());
  await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: /^Inbox/ }).click();
  await expect.poll(async () => (await counts(page))['nav.inbox']).toBe(1);
  const popup = page.getByRole('dialog', { name: 'Buy stamps' });
  const open = async () => {
    await clear(page);
    await pane(page, 'Inbox').getByRole('button', { name: 'Buy stamps', exact: true }).click();
    await expect(popup).toBeVisible();
    await expect.poll(() => counts(page)).toEqual({ 'popup.open': 1 });
    await clear(page);
  };
  await open();
  await popup.getByRole('button', { name: 'Save' }).click();
  await expect(popup).toHaveCount(0);
  await open();
  await popup.getByRole('slider', { name: 'Time estimate' }).press('ArrowRight');
  await popup.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('Saved Buy stamps.')).toBeVisible();
  await expect.poll(() => counts(page)).toEqual({ 'popup.save': 1 });
});

test('a choice in Process that brings the next card makes one measure, and the last none', async ({ page }) => {
  await openSeeded(page, WORK());
  await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: /^Inbox/ }).click();
  await expect.poll(async () => (await counts(page))['nav.inbox']).toBe(1);
  await pane(page, 'Inbox').getByRole('button', { name: 'Process 2 items' }).click();
  const card = page.getByRole('dialog', { name: 'Process Inbox' });
  await expect(card.getByRole('heading', { level: 1 })).toBeVisible();
  await clear(page);
  await card.getByRole('button', { name: 'Mark done', exact: true }).click();
  await expect.poll(() => counts(page)).toEqual({ 'process.step': 1 });
  await clear(page);
  await card.getByRole('button', { name: 'Mark done', exact: true }).click();
  await expect(card).toHaveCount(0);
  expect(await counts(page)).toEqual({});
});

test('a block dragged makes a measure for each move drawn, and one for its drop', async ({ page }, info) => {
  await openSeeded(page, WORK());
  const phone = info.project.name === 'phone';
  const block = pane(page, 'Today').getByRole(phone ? 'slider' : 'button', { name: /^Return the books, / });
  // On a computer the Unscheduled card draws just after the day does, and moves it down.
  if (!phone) await expect(pane(page, 'Today').getByRole('region', { name: 'Unscheduled' })).toBeVisible();
  await block.evaluate((el) => el.scrollIntoView({ block: 'center' }));
  await screenStill(page);
  const box = (await block.boundingBox())!;
  const middle = { x: box.x + box.width / 3, y: box.y + box.height / 2 };
  await clear(page);
  if (phone) await touchDrag(page, block, { x: middle.x, y: middle.y + 36 });
  else {
    await grabMouse(page, middle);
    await page.mouse.move(middle.x, middle.y + 30, { steps: 4 });
    await page.mouse.up();
  }
  await expect(page.getByText(/^Return the books is now /)).toBeVisible();
  await expect.poll(async () => (await counts(page))['drag.drop']).toBe(1);
  const { 'drag.frame': frames, ...rest } = await counts(page);
  expect(frames).toBeGreaterThan(0);
  expect(rest).toEqual({ 'drag.drop': 1 });
});

test('planning measures each step opened, each task picked or taken out and each time set', async ({ page }) => {
  await openSeeded(page, WORK());
  await startPlanningOnToday(page);
  const once = async (action: () => Promise<void>) => {
    await clear(page);
    await action();
    await expect.poll(() => counts(page)).toEqual({ 'plan.step': 1 });
  };
  await once(() => page.getByRole('button', { name: 'Continue to picking tasks' }).click());
  await expect(page.getByRole('heading', { name: /^Pick tasks/ })).toBeVisible();
  const time = page.locator('li[data-task="o2"] .tp');
  const popover = page.getByRole('dialog', { name: 'Paint the fence' });
  await once(() => time.click());
  await time.click();
  await popover.getByRole('slider', { name: 'Estimate' }).press('ArrowRight');
  await once(() => popover.getByRole('button', { name: 'Save' }).click());
  await time.click();
  await once(() => popover.getByRole('button', { pressed: true }).click());
});
