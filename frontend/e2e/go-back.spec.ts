// Going back from a page without its Back button: Esc on a computer, a page at a time, and on the web the browser's own
// Back. What each leaves alone is app/goBack.test.tsx's; here is what needs a browser: its history, a reload, and focus.

import { expect, onMac, test } from './platform';
import type { Page } from '@playwright/test';
import { goalCard, openGoal, openInGoal, openProjectPopup, openSeeded, projectRow, saved, screenStill } from './seed';
import type { Seed } from './seed';

test.use({ timezoneId: 'America/Chicago' });

const NOW = new Date('2026-11-02T20:00:00Z'); // Monday 2pm.
const records: Seed[] = [
  { type: 'settings', id: 'settings', fields: { plan_stretch: { last_planned: '2026-10-01' } } },
  { type: 'objective', id: 'g', fields: { title: 'Learn to bake bread', state: 'active' } },
  { type: 'project', id: 'p1', fields: { objective_id: 'g', title: 'Bake a sourdough loaf', state: 'active', start: '2026-10-01', end: '2026-12-15' } },
  { type: 'task', id: 't1', fields: { kind: 'project', project_id: 'p1', title: 'Shape the dough', estimate_min: 60 } },
  { type: 'task', id: 'o1', fields: { kind: 'one_off', title: 'Return the drill', estimate_min: 60, schedule: { type: 'once', from: '2026-11-02', to: '2026-11-06' }, next_due: '2026-11-02' } },
];
const heading = (page: Page, name: string) => page.locator('.pane[aria-hidden="false"]').getByRole('heading', { level: 1, name, exact: true });
const depth = (page: Page) => page.evaluate(() => (history.state as { navDepth?: number } | null)?.navDepth ?? 0);

async function open(page: Page) {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.clock.install({ time: NOW });
  await openSeeded(page, records);
  return errors;
}

test("the browser's Back goes back from a project to its goal and then to Plan, and Back in the app leaves nothing behind it", async ({ page }, info) => {
  test.skip(onMac, 'The Mac app has no browser around it');
  const phone = info.project.name === 'phone';
  const errors = await open(page);
  await openGoal(page, 'Learn to bake bread');
  await expect.poll(() => depth(page)).toBe(1);
  // On a computer a project opens in place in its goal.
  if (phone) {
    await projectRow(page, 'Bake a sourdough loaf').click();
    await expect(heading(page, 'Bake a sourdough loaf')).toBeVisible();
    await screenStill(page);
    await expect.poll(() => depth(page)).toBe(2);
    await page.goBack();
    await expect(heading(page, 'Learn to bake bread')).toBeVisible();
    await screenStill(page);
  }
  await page.goBack();
  await expect(heading(page, 'Plan')).toBeVisible();
  await expect(goalCard(page, 'Learn to bake bread')).toBeInViewport();
  expect(await depth(page)).toBe(0);

  await screenStill(page);
  await goalCard(page, 'Learn to bake bread').click();
  await expect(heading(page, 'Learn to bake bread')).toBeVisible();
  await expect.poll(() => depth(page)).toBe(1);
  await page.getByRole('button', { name: 'Back to Plan' }).click();
  await expect(heading(page, 'Plan')).toBeVisible();
  await expect.poll(() => depth(page)).toBe(0);
  expect(errors).toEqual([]);
});

test("the browser's Back closes Capture and Search on a tab's first page, keeping what was typed", async ({ page }, info) => {
  test.skip(onMac, 'The Mac app has no browser around it');
  const phone = info.project.name === 'phone';
  const errors = await open(page);
  await expect(heading(page, 'Today')).toBeVisible();
  const line = page.getByRole('dialog', { name: 'Capture' }).getByRole('combobox');
  const capture = () => page.getByRole('button', { name: /^Capture/ }).first().click();
  await capture();
  await line.fill('Buy milk');
  await expect.poll(() => depth(page)).toBe(1);
  await page.goBack();
  await expect(line).toHaveCount(0);
  await expect(heading(page, 'Today')).toBeVisible();
  expect(await depth(page)).toBe(0);
  // Forward has nothing to open, and what was typed is there the next time.
  await page.goForward();
  await expect.poll(() => depth(page)).toBe(0);
  await expect(line).toHaveCount(0);
  await capture();
  await expect(line).toHaveValue('Buy milk');
  await page.keyboard.press('Escape');
  await expect(line).toHaveCount(0);
  await expect.poll(() => depth(page)).toBe(0);

  // On a phone Search is a tab of its own, not over the page.
  if (!phone) {
    await page.getByRole('button', { name: /^Search/ }).first().click();
    await page.getByRole('dialog', { name: 'Search' }).getByRole('combobox').fill('sourdough');
    await expect.poll(() => depth(page)).toBe(1);
    await page.goBack();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(heading(page, 'Today')).toBeVisible();
  }
  expect(errors).toEqual([]);
});

test('a window made narrow enough for the phone as a menu closes keeps the app, its history in step', async ({ page }, info) => {
  test.skip(onMac || info.project.name === 'phone', 'A browser window that changes layout');
  await page.setViewportSize({ width: 700, height: 800 });
  const errors = await open(page);
  await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'Plan' }).click();
  await page.getByRole('button', { name: 'More for Plan' }).click();
  await expect(page.getByRole('menu')).toBeVisible();
  await expect.poll(() => depth(page)).toBe(1);
  // The menu closes with the window's size, and the layout changes, while its step back is still landing.
  await page.setViewportSize({ width: 600, height: 800 });
  await expect(page.locator('[data-layout]')).toHaveAttribute('data-layout', 'phone');
  await expect(page.getByRole('menu')).toHaveCount(0);
  await expect.poll(() => depth(page)).toBe(0);
  await expect(heading(page, 'Plan')).toBeVisible();
  await openGoal(page, 'Learn to bake bread');
  await expect.poll(() => depth(page)).toBe(1);
  await page.goBack();
  await expect(heading(page, 'Plan')).toBeVisible();
  expect(errors).toEqual([]);
});

test('a page loaded again starts at the first page, with none of its history left to go back through', async ({ page }) => {
  test.skip(onMac, 'The Mac app has no browser around it');
  const errors = await open(page);
  await openGoal(page, 'Learn to bake bread');
  await expect.poll(() => depth(page)).toBe(1);
  await saved(page, 'Shape the dough');
  await page.reload();
  await expect(heading(page, 'Today')).toBeVisible();
  await expect.poll(() => depth(page)).toBe(0);
  // Still the same page, not one loaded by going back, and it opens and leaves pages as before.
  await openGoal(page, 'Learn to bake bread');
  await expect.poll(() => depth(page)).toBe(1);
  await page.goBack();
  await expect(heading(page, 'Plan')).toBeVisible();
  expect(errors).toEqual([]);
});

test('on a computer Esc goes back a page at a time, from wherever it was opened, with focus on the page it shows', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'A phone has the swipe from its edge');
  const errors = await open(page);
  await expect(heading(page, 'Today')).toBeVisible();
  // From Search over Today, the project's page is Plan's, and goes back to Today.
  await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: /^Search/ }).click();
  await page.getByRole('combobox').fill('sourdough');
  await page.getByRole('option', { name: /^Bake a sourdough loaf/ }).first().click();
  await expect(page.getByRole('button', { name: 'Back to Today' })).toBeVisible();
  await screenStill(page);
  await page.keyboard.press('Escape');
  await expect(heading(page, 'Today')).toBeVisible();
  await expect.poll(() => page.evaluate(() => !!document.activeElement?.closest('.pane[aria-hidden="false"]'))).toBe(true);
  // Choosing a time for a task goes to Week, where Esc cancels it, and one more goes back. A block drawn with the mouse
  // is let go of first too.
  await page.getByRole('button', { name: /^Return the drill, One off/ }).first().click();
  await page.getByRole('dialog', { name: 'Return the drill', exact: true }).getByRole('button', { name: 'Schedule…' }).click();
  await page.getByRole('menuitem', { name: 'Choose a time…' }).click();
  const placing = page.getByRole('group', { name: 'Placing Return the drill' });
  await expect(placing).toBeVisible();
  await screenStill(page);
  await page.keyboard.press('Escape');
  await expect(placing).toHaveCount(0);
  await expect(heading(page, 'This week')).toBeVisible();
  const day = (await page.locator('[data-drop-date="2026-11-06"]').boundingBox())!;
  await page.mouse.move(day.x + day.width / 2, day.y + 200);
  await page.mouse.down();
  await page.mouse.move(day.x + day.width / 2, day.y + 240, { steps: 4 });
  await expect(page.locator('.holddraft')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('.holddraft')).toHaveCount(0);
  await page.mouse.up();
  await expect(heading(page, 'This week')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(heading(page, 'Today')).toBeVisible();
  await screenStill(page);
  // A project's popup closes first, then the page.
  await openInGoal(page, 'Learn to bake bread', 'Bake a sourdough loaf');
  const popup = await openProjectPopup(page, 'Bake a sourdough loaf');
  await page.keyboard.press('Escape');
  await expect(popup).toHaveCount(0);
  await expect(heading(page, 'Learn to bake bread')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(heading(page, 'Plan')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(heading(page, 'Plan')).toBeVisible();
  expect(errors).toEqual([]);
});
