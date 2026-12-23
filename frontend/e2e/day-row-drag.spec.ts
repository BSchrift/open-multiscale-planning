// Giving a row of the day's list a time or another day: dragged onto the day, held first on phone and at once with a
// mouse, it's placed where it's let go, its ghost saying the hours it would take; on desktop a right-click opens Mark
// done, Schedule and Move to.

import { chooseFromMenu, expect, menuShown, onMac, test } from './platform';
import type { Page } from '@playwright/test';
import { grabMouse, openSeeded, readRecord, touchDrag } from './seed';
import type { Seed } from './seed';

test.use({ timezoneId: 'America/Los_Angeles' });

// Wednesday Dec 9, 2026, 1pm in Los Angeles, eight hours behind UTC.
const at = (day: number, time: string) => {
  const [h, m] = time.split(':').map(Number);
  return new Date(Date.UTC(2026, 11, day, h! + 8, m ?? 0)).toISOString().replace('.000Z', 'Z');
};
const once = (from: string) => ({ schedule: { type: 'once', from, to: null }, next_due: from });
const SEEDS: Seed[] = [
  { type: 'settings', id: 'settings', fields: { plan_stretch: { last_planned: '2027-01-01' } } },
  { type: 'week_plan', id: 'week:2026-12-07', fields: { week_start: '2026-12-07', finished_at: at(7, '08:00') } },
  { type: 'task', id: 't-books', fields: { title: 'Return the library books', kind: 'one_off', estimate_min: 20, ...once('2026-12-09') } },
  { type: 'task', id: 't-stamps', fields: { title: 'Buy stamps', kind: 'one_off', estimate_min: 15, ...once('2026-12-09') } },
];
const shots = (name: string) => `${process.env.SHOTS_DIR ?? test.info().outputDir}/${name}.png`;
const row = (page: Page, title: string) => page.locator('.dlrow', { has: page.getByRole('checkbox', { name: `${title} done` }) });

async function open(page: Page) {
  await page.clock.install({ time: new Date(at(9, '13:00')) });
  await openSeeded(page, SEEDS);
  await expect(page.getByRole('region', { name: "Today's timeline" })).toBeVisible();
}

/** Where 3pm is drawn on Today's day. */
async function threePm(page: Page) {
  const day = page.locator('[data-drop-date="2026-12-09"]');
  const box = (await day.boundingBox())!;
  const [from, to] = await day.evaluate((el) => [Number((el as HTMLElement).dataset.dropFrom), Number((el as HTMLElement).dataset.dropTo)]);
  return { x: box.x + box.width / 2, y: box.y + ((15 * 60 - from) / (to - from)) * box.height + 2 };
}

for (const theme of ['light', 'dark'] as const) {
  test(`a row dragged onto the day is placed where it's let go, ${theme}`, async ({ page }, info) => {
    await page.emulateMedia({ colorScheme: theme });
    await open(page);
    const books = row(page, 'Return the library books');
    const phone = info.project.name === 'phone';
    // It drags once the week's free time is read.
    await expect(books).toHaveClass(/\bdldrag\b/);
    if (phone) {
      // Scrolled from where the day opened, the list is its heading alone, with 3pm in view under it. A tap opens it, and
      // the row is held and dragged there.
      await page.locator('.pane[aria-label="Today"]').evaluate((p) => p.scrollBy(0, 60));
      const fold = page.getByRole('region', { name: 'For today' }).getByRole('button', { name: /^For today/ });
      await expect(fold).toHaveAttribute('aria-expanded', 'false');
      await fold.click();
      await expect(books).toBeVisible();
      await touchDrag(page, books, await threePm(page), 600, 300);
    } else {
      // To schedule is read on its own, and moves the day down when it draws, so 3pm is found only after it has.
      await expect(page.getByRole('region', { name: 'To schedule' })).toBeVisible();
      const box = (await books.boundingBox())!;
      await grabMouse(page, { x: box.x + box.width / 2, y: box.y + box.height / 2 });
      const to = await threePm(page);
      await page.mouse.move(to.x, to.y, { steps: 8 });
      await expect(page.locator('.cardghost .ghostwhen')).toHaveText('3pm to 3:20pm');
      await page.screenshot({ path: shots(`drag-desktop-${theme}`) });
      await page.mouse.up();
    }
    await expect(page.getByText(/^Placed Return the library books on /)).toBeVisible();
    await expect(row(page, 'Return the library books')).toHaveCount(0);
    await expect(page.getByRole(phone ? 'slider' : 'button', { name: /^Return the library books, 3pm to 3:20pm/ })).toBeVisible();
    if (phone) await page.screenshot({ path: shots(`drag-phone-${theme}`) });
  });
}

test('on desktop, a right-click opens Mark done, Schedule and Move to, and Move to gives a row another day', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'the menu is a right-click');
  await open(page);
  if (onMac) {
    // macOS draws the menu, with the same items in its title case, and the test chooses Friday from it.
    await chooseFromMenu(page, 'Friday');
    await row(page, 'Buy stamps').getByRole('button', { name: /^Buy stamps/ }).click({ button: 'right' });
    await expect.poll(() => menuShown(page)).toEqual([
      'Mark Done',
      { Schedule: expect.arrayContaining(['Choose a Time']) },
      { 'Move To': ['Tomorrow', 'Friday', 'Saturday', 'Sunday', '-', 'Pick a Day'] },
    ]);
  } else {
    await row(page, 'Buy stamps').getByRole('button', { name: /^Buy stamps/ }).click({ button: 'right' });
    const menu = page.getByRole('menu', { name: 'Buy stamps' });
    await expect(menu.getByRole('menuitem')).toHaveText(['Mark done', 'Schedule', 'Move to']);
    await menu.getByRole('menuitem', { name: 'Move to' }).click();
    const days = page.getByRole('menu', { name: 'Move to' });
    await expect(days.getByRole('menuitem')).toHaveText(['Tomorrow', 'Friday', 'Saturday', 'Sunday', 'Pick a day…']);
    await page.screenshot({ path: shots('menu-desktop-light') });
    await days.getByRole('menuitem', { name: 'Friday' }).click();
  }
  await expect(page.getByText('Moved Buy stamps to Friday, no set time')).toBeVisible();
  await expect.poll(async () => (await readRecord(page, 'task', 't-stamps'))?.schedule).toEqual({ type: 'once', from: '2026-12-11', to: null });
  await expect(row(page, 'Buy stamps')).toHaveCount(0);
});

test('at the largest text, the opened list keeps its rows inside it', async ({ page }, info) => {
  test.skip(info.project.name !== 'phone', 'the iPhone text sizes');
  await page.addInitScript(() =>
    addEventListener('DOMContentLoaded', () => {
      const style = document.createElement('style');
      style.textContent = "[data-layout='phone'] { --pt: calc(53px / 17) !important; }";
      document.head.append(style);
    }),
  );
  await open(page);
  const band = page.getByRole('region', { name: 'For today' });
  await band.getByRole('button', { name: /^For today/ }).click();
  await expect(row(page, 'Buy stamps')).toBeVisible();
  const [r, b] = [(await row(page, 'Buy stamps').boundingBox())!, (await band.boundingBox())!];
  expect(r.x + r.width).toBeLessThanOrEqual(b.x + b.width + 1);
  await page.screenshot({ path: shots('phone-largest-text-light') });
});
