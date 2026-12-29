import { expect, test } from './platform';
import type { Locator, Page } from '@playwright/test';
import { processTo } from './journeys/journey';
import { openSeeded, pane, startPlanningOnToday, textSize } from './seed';
import type { Seed } from './seed';

// A toast never covers a bar docked at the foot of the screen: Process's buttons, or a flow's bottom bar with Continue
// and +. It sits above whichever bar is in view, at its height at any text size. And Inbox clear, the green check as
// Process closes, holds only a moment, a tap on it puts it away at once, and either way it fades quickly.

test.use({ timezoneId: 'America/Chicago' });

const NOW = new Date('2026-11-02T20:00:00Z'); // Monday 2pm in Chicago, this week not yet planned.

const records: Seed[] = [
  { type: 'project', id: 'p', fields: { title: 'Write the report', state: 'active', start: '2026-10-01', end: '2026-12-31' } },
  { type: 'task', id: 't1', fields: { kind: 'project', project_id: 'p', title: 'Write chapter one', estimate_min: 120 } },
  { type: 'task', id: 't2', fields: { kind: 'project', project_id: 'p', title: 'Collect the sources', estimate_min: 60 } },
  { type: 'task', fields: { kind: 'inbox', title: 'Date idea: Spanish village classes', order: 1 } },
  { type: 'task', fields: { kind: 'inbox', title: 'Fix the gate', order: 2 } },
  { type: 'task', fields: { kind: 'inbox', title: 'Buy stamps', order: 3 } },
];

const card = (page: Page) => page.getByRole('dialog', { name: 'Process Inbox' });
const toast = (page: Page) => page.locator('.toast');

/** The toast is all on screen and wholly above the bar, never over any of it. */
async function expectAbove(page: Page, bar: Locator) {
  await expect(toast(page)).toBeInViewport({ ratio: 1 });
  const t = (await toast(page).boundingBox())!;
  const b = (await bar.boundingBox())!;
  expect(t.y + t.height).toBeLessThanOrEqual(b.y);
}

test('phone: a toast sits above Process\'s buttons, from the Inbox or from planning, at any text size', async ({ page }, info) => {
  test.skip(info.project.name !== 'phone', "The thumb bar is the phone's.");
  await page.clock.install({ time: NOW });
  await openSeeded(page, records);
  const thumb = card(page).locator('.pxthumb');

  // Opened from planning, whose own bottom bar waits under Process.
  await startPlanningOnToday(page);
  await page.getByRole('button', { name: 'Process 3 items' }).click();
  await processTo(page, true, 'One offs');
  await expect(toast(page)).toContainText('Added Date idea: Spanish village classes to One offs.');
  await expectAbove(page, thumb);
  await page.screenshot({ path: info.outputPath('process-from-planning-toast.png') });
  await card(page).getByRole('button', { name: 'Skip' }).click();
  await expect(toast(page)).toContainText('Skipped Fix the gate.');
  await expectAbove(page, thumb);
  await card(page).getByRole('button', { name: /^Back to planning|^Close$/ }).click();
  await expect(card(page)).toHaveCount(0);

  // At larger text the bar is taller, and so is the toast.
  for (const body of [28, 53]) {
    await textSize(page, body);
    await page.getByRole('button', { name: /^Process \d items?$/ }).click();
    await card(page).getByRole('button', { name: 'Skip' }).click();
    await expect(toast(page)).toContainText(/^Skipped/);
    await expectAbove(page, thumb);
    await page.screenshot({ path: info.outputPath(`process-toast-${body}.png`) });
    await card(page).getByRole('button', { name: /^Back to planning|^Close$/ }).click();
    await expect(card(page)).toHaveCount(0);
  }
});

test("phone: a toast sits above planning's bottom bar at any text size", async ({ page }, info) => {
  test.skip(info.project.name !== 'phone', "The bottom bar is the phone's.");
  await page.clock.install({ time: NOW });
  await openSeeded(page, records);
  await startPlanningOnToday(page);
  await page.getByRole('button', { name: 'Continue to picking tasks' }).click();
  // With no aim and nothing that needs you, the report is under Other projects, and opens in place.
  await page.getByRole('button', { name: 'Show Write the report, 2 tasks', exact: true }).click();
  const bar = page.locator('.flowbot');
  for (const body of [17, 28, 53]) {
    if (body !== 17) await textSize(page, body);
    await page.getByRole('checkbox', { name: 'Mark done: Collect the sources' }).click();
    await expect(toast(page)).toContainText('Collect the sources done.');
    await expectAbove(page, bar);
    await page.screenshot({ path: info.outputPath(`pick-toast-${body}.png`) });
    if (body === 53) {
      // Under its words, its action starts where they do.
      const start = (sel: string) => toast(page).locator(sel).evaluate((el) => el.getBoundingClientRect().left + parseFloat(getComputedStyle(el).paddingLeft));
      expect(Math.abs((await start('.toastact')) - (await start('.toastwords')))).toBeLessThanOrEqual(1);
    }
    await toast(page).getByRole('button', { name: 'Undo' }).click();
    await expect(toast(page)).toHaveCount(0);
  }
});

test("desktop: a toast in Process sits clear of the card's buttons", async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'The phone has its own test above.');
  await page.clock.install({ time: NOW });
  await openSeeded(page, records);
  await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'Inbox' }).click();
  await pane(page, 'Inbox').getByRole('button', { name: 'Process 3 items' }).click();
  await processTo(page, false, 'One offs');
  await expect(toast(page)).toContainText('Added Date idea: Spanish village classes to One offs.');
  await expect(toast(page)).toBeInViewport({ ratio: 1 });
  const t = (await toast(page).boundingBox())!;
  for (const name of ['Skip', 'Mark done', 'More for Fix the gate']) {
    const b = (await card(page).getByRole('button', { name, exact: true }).boundingBox())!;
    expect(t.y >= b.y + b.height || t.y + t.height <= b.y || t.x >= b.x + b.width || t.x + t.width <= b.x).toBe(true);
  }
  await page.screenshot({ path: info.outputPath('process-toast-desktop.png') });
});

test('Inbox clear holds a moment and fades quickly; a tap on it puts it away at once, presses nothing under it, and keeps focus', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  await page.clock.install({ time: NOW });
  await openSeeded(page, [{ type: 'task', fields: { kind: 'inbox', title: 'Fix the gate' } }]);
  const nav = page.getByRole('navigation', { name: 'Main' });
  const inbox = pane(page, 'Inbox');
  const heading = inbox.getByRole('heading', { name: 'Inbox', level: 1 });
  const check = page.locator('.clearveil');
  /**
   * Adds the last item to One offs with the page's JavaScript clock stopped, then lets it run in small steps until the
   * check shows, so the check goes only as the test lets time pass. CSS's fade plays as it would.
   */
  const addLast = async () => {
    await inbox.getByRole('button', { name: 'Process 1 item' }).click();
    const add = card(page).getByRole('button', { name: 'Add to One offs', exact: true });
    const picker = page.getByRole('combobox', { name: 'Where it goes' });
    if (phone) {
      await card(page).getByRole('button', { name: 'Where it goes: Search projects or One offs', exact: true }).click();
      await page.getByRole('dialog', { name: 'Where it goes' }).getByRole('option', { name: 'One offs' }).click();
    } else {
      await picker.fill('One offs');
      await picker.press('Enter');
    }
    await expect(add).toBeVisible();
    // The page's clock runs on while the time is read and the pause is sent, so the pause is set a second ahead: a
    // busy machine can take longer than a few milliseconds between the two, and a pause in the past throws.
    await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 1000);
    await (phone ? add.click() : picker.press('Enter'));
    await expect.poll(async () => (await page.clock.runFor(10), await check.count())).toBe(1);
    await expect(check).toHaveText('Inbox clear1 item processed');
  };
  await nav.getByRole('button', { name: phone ? 'Inbox, 1 to sort' : 'Inbox' }).click();

  // Left to itself, it starts to fade 1.2 seconds after it shows.
  await addLast();
  await page.clock.runFor(1150);
  await expect(check).not.toHaveClass(/leaving/);
  await page.clock.runFor(50);
  await expect(check).toHaveClass(/leaving/);
  await expect(check).toHaveCSS('opacity', '0');
  await page.clock.runFor(200);
  await expect(check).toHaveCount(0);
  await expect(toast(page)).toContainText('Added Fix the gate to One offs.');
  await page.clock.resume();

  // A tap on it, where Today's tab sits under it, only puts it away, and focus stays on the Inbox's heading.
  await toast(page).getByRole('button', { name: 'Undo' }).click();
  await addLast();
  await expect(heading).toBeFocused();
  const today = (await nav.getByRole('button', { name: /^Today/ }).boundingBox())!;
  if (phone) await page.touchscreen.tap(today.x + today.width / 2, today.y + today.height / 2);
  else await page.mouse.click(today.x + today.width / 2, today.y + today.height / 2);
  await expect(check).toHaveClass(/leaving/);
  await expect(check).toHaveCSS('opacity', '0');
  await page.clock.runFor(200);
  await expect(check).toHaveCount(0);
  await expect(heading).toBeFocused();
  await expect(toast(page)).toContainText('Added Fix the gate to One offs.');
  await page.clock.resume();
});

test('phone: at the largest text a long toast wraps its words and puts Undo under them, all on screen', async ({ page }, info) => {
  test.skip(info.project.name !== 'phone', 'The largest text sizes are the phone app’s.');
  await page.clock.install({ time: NOW });
  await openSeeded(page, [
    ...records,
    { type: 'task', id: 't3', fields: { kind: 'project', project_id: 'p', title: 'Call the bank about the kitchen renovation loan', estimate_min: 30 } },
  ]);
  await startPlanningOnToday(page);
  await page.getByRole('button', { name: 'Continue to picking tasks' }).click();
  await page.getByRole('button', { name: 'Show Write the report, 3 tasks', exact: true }).click();
  await textSize(page, 53);
  await page.getByRole('checkbox', { name: 'Mark done: Call the bank about the kitchen renovation loan' }).click();
  await expect(toast(page)).toContainText('Call the bank about the kitchen renovation loan done.');
  const undo = toast(page).getByRole('button', { name: 'Undo' });
  await expect(undo).toBeInViewport({ ratio: 1 });
  // Nothing runs past the toast's edges: no word is cut, and Undo sits inside it, on a line of its own under the words.
  const box = (await toast(page).boundingBox())!;
  const u = (await undo.boundingBox())!;
  expect(u.x + u.width).toBeLessThanOrEqual(box.x + box.width + 0.5);
  const words = (await toast(page).locator('> span').boundingBox())!;
  expect(u.y).toBeGreaterThanOrEqual(words.y + words.height - 0.5);
  expect(await toast(page).evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  await page.screenshot({ path: info.outputPath('long-toast-53.png') });
  await undo.click();
  await expect(toast(page)).toHaveCount(0);
});
