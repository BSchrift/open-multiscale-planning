import { expect, test } from '@playwright/test';
import type { Page, Route } from '@playwright/test';
// By pane rather than by content, so this keeps working whatever each screen goes on to render.
import { openSeeded, pane } from './seed';
import type { Seed } from './seed';

test('starts at setup on an empty database, then shows the shell', async ({ page }, info) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Welcome' })).toBeVisible();
  await page.getByRole('button', { name: 'Skip' }).click();
  await page.getByRole('button', { name: 'Next' }).click();
  await page.getByRole('button', { name: 'Skip' }).click();
  await expect(pane(page, 'Today')).toBeVisible();

  const nav = page.getByRole('navigation', { name: 'Main' });
  await expect(nav).toBeVisible();
  if (info.project.name === 'phone') {
    await expect(nav.getByRole('button')).toHaveText(['Today', 'Plan', 'Inbox', 'Goals', 'More']);
    await nav.getByRole('button', { name: 'More' }).click();
    await page.getByRole('button', { name: 'Settings' }).click();
    await expect(pane(page, 'Settings')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Back to More' })).toBeVisible();
  } else {
    await expect(nav.locator('.nav button')).toHaveText(['Today', 'Inbox', 'Week', 'Plan', 'Goals', 'One offs', 'Notes', 'Analytics', 'Done', 'Settings']);
    await nav.getByRole('button', { name: 'Goals' }).click();
    await expect(pane(page, 'Goals')).toBeVisible();
  }

  const capture = info.project.name === 'phone' ? page.getByRole('button', { name: 'Capture a task' }) : nav.getByRole('button', { name: /Capture/ });
  await capture.click();
  await expect(page.getByRole('dialog', { name: 'Capture' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);

  await page.screenshot({ path: info.outputPath('shell.png') });
  // Without OPFS, as in phone's WebKit here, the browser build saves 200ms after the last change, and a reload sooner
  // loses it (a shortcut in platform/web.ts).
  await page.waitForTimeout(600);
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Welcome' })).toHaveCount(0);
  await expect(nav).toBeVisible();
  expect(errors).toEqual([]);
});

const tabButton = (page: Page, name: string) => page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: new RegExp(`^${name}`) });

// The iPhone's web view gives each pane's scrolling its own layer, and a pane hidden by visibility now and then showed
// blank once its tab was tapped, until a second tap. So a hidden pane is out of the layout, and keeps its scroll itself.
test("a tab's page is out of the layout while another tab shows, and comes back where it was scrolled", async ({ page }) => {
  const items: Seed[] = Array.from({ length: 40 }, (_, i) => ({ type: 'task', id: `i${i}`, fields: { kind: 'inbox', title: `Thing to sort ${i + 1}` } }));
  await openSeeded(page, items);
  await tabButton(page, 'Inbox').click();
  const inbox = pane(page, 'Inbox');
  await expect(inbox.getByText('Thing to sort 40')).toBeAttached();
  await inbox.evaluate((el) => el.scrollTo({ top: 600 }));
  await expect.poll(() => inbox.evaluate((el) => el.scrollTop)).toBe(600);
  const row = inbox.getByText('Thing to sort 20', { exact: true });
  const at = (await row.boundingBox())!.y;

  await tabButton(page, 'Today').click();
  await expect(pane(page, 'Today')).toBeVisible();
  const hidden = page.locator(".pane[aria-label='Inbox']");
  expect(await hidden.evaluate((el) => getComputedStyle(el).display)).toBe('none');

  await tabButton(page, 'Inbox').click();
  await expect(inbox).toBeVisible();
  expect(await inbox.evaluate((el) => el.scrollTop)).toBe(600);
  expect((await row.boundingBox())!.y).toBe(at);
});

test('desktop: the first Tab shows Skip to content, which takes focus past the nav to the page', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'The nav to skip is the desktop sidebar; the phone has its tab bar at the bottom.');
  // A block under way, so Today has controls to land on. The clock is held once the records are in, as Today's specs do.
  const now = new Date('2026-11-02T20:00:00Z');
  await page.clock.install({ time: now });
  await openSeeded(page, [
    { type: 'week_plan', id: 'week:2026-11-02', fields: { week_start: '2026-11-02', finished_at: '2026-11-02T14:00:00Z' } },
    { type: 'task', id: 't1', fields: { kind: 'one_off', title: 'Paint the fence', estimate_min: 60 } },
    { type: 'time_block', id: 'b1', fields: { task_id: 't1', start: '2026-11-02T19:30:00Z', end: '2026-11-02T20:30:00Z', tz: 'America/Chicago', started_at: '2026-11-02T19:30:00Z' } },
  ]);
  await page.clock.setFixedTime(now);
  await expect(page.getByRole('region', { name: 'Current block' })).toBeVisible();
  const skip = page.getByRole('link', { name: 'Skip to content' });
  // Out of sight until it has focus. Nothing is focused yet, so Tab starts from the top.
  await expect(skip).toHaveCSS('clip-path', 'inset(50%)');
  await page.keyboard.press('Tab');
  await expect(skip).toBeFocused();
  await expect(skip).not.toHaveCSS('clip-path', 'inset(50%)');
  expect((await skip.boundingBox())!.width).toBeGreaterThan(44);
  await page.screenshot({ path: info.outputPath('skip-link.png') });
  await page.keyboard.press('Enter');
  await expect(page.getByRole('main')).toBeFocused();
  // The next Tab is in the page, not the nav.
  await page.keyboard.press('Tab');
  expect(await pane(page, 'Today').evaluate((el) => el.contains(document.activeElement))).toBe(true);
});

// On the iPhone a tab's code loads as it's first tapped. Slow to arrive, and tapped past, each tab still ends drawn.
test('screens whose code is slow to arrive, tapped through quickly, each end drawn', async ({ page }, info) => {
  test.skip(info.project.name !== 'phone', "the phone's tabs");
  const held: Route[] = [];
  let holding = true;
  await page.route(/\/src\/ui\/(screens\/(plan|inbox|goals)\/|app\/MorePage)/, (route) => (holding ? void held.push(route) : route.continue()));
  await openSeeded(page);
  await expect(pane(page, 'Today').getByRole('heading', { name: 'Today', level: 1 })).toBeVisible();
  for (const name of ['Plan', 'Inbox', 'Goals', 'More', 'Today', 'Plan', 'Inbox']) await tabButton(page, name).click();
  holding = false;
  for (const route of held.splice(0)) await route.continue();
  for (const name of ['Inbox', 'Plan', 'Goals', 'More', 'Today']) {
    await tabButton(page, name).click();
    // Today opens scrolled down its day, past its title.
    const drawn = name === 'Today' ? pane(page, name).getByRole('region', { name: "Today's timeline" }) : pane(page, name).getByRole('heading', { name, level: 1 });
    await expect(drawn).toBeInViewport();
  }
});
