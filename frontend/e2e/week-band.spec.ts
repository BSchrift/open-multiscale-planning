// Week's band: the tasks given a day with no time, as chips above each day on desktop, each with its circle, and a card
// or a chip dragged between the band and the day's hours. On phone, a count of each day's list under it in the strip.

import { expect, test } from './platform';
import type { Page } from '@playwright/test';
import { grabMouse, openSeeded, readRecord, screenStill } from './seed';
import type { Seed } from './seed';
import { openStrip } from './today';

test.use({ timezoneId: 'America/Los_Angeles' });

// Wednesday Dec 9, 2026, 1pm in Los Angeles, eight hours behind UTC.
const at = (day: number, time: string) => {
  const [h, m] = time.split(':').map(Number);
  return new Date(Date.UTC(2026, 11, day, h! + 8, m ?? 0)).toISOString().replace('.000Z', 'Z');
};
const once = (from: string, to: string | null = null) => ({ schedule: { type: 'once', from, to }, next_due: from });
const SEEDS: Seed[] = [
  { type: 'settings', id: 'settings', fields: { plan_stretch: { last_planned: '2027-01-01' } } },
  { type: 'week_plan', id: 'week:2026-12-07', fields: { week_start: '2026-12-07', finished_at: at(7, '08:00') } },
  { type: 'project', id: 'p1', fields: { title: 'Write the report', state: 'active', start: '2026-10-01', end: '2027-01-31' } },
  { type: 'task', id: 't-books', fields: { title: 'Return the library books', kind: 'one_off', estimate_min: 20, ...once('2026-12-07') } },
  { type: 'task', id: 't-stamps', fields: { title: 'Buy stamps', kind: 'one_off', estimate_min: 15, ...once('2026-12-09') } },
  { type: 'task', id: 't-email', fields: { title: 'Email Sam the figures', kind: 'project', project_id: 'p1', estimate_min: 15, ...once('2026-12-09') } },
  { type: 'task', id: 't-hair', fields: { title: 'Book a haircut', kind: 'inbox', ...once('2026-12-09') } },
  { type: 'task', id: 't-parcel', fields: { title: 'Pick up the parcel', kind: 'inbox', ...once('2026-12-09'), between_from: 900, between_to: 1020 } },
  { type: 'task', id: 't-gift', fields: { title: 'Order a present', kind: 'one_off', estimate_min: 30, ...once('2026-12-10', '2026-12-11') } },
  { type: 'task', id: 't-gas', fields: { title: 'Pay the gas bill', kind: 'one_off', estimate_min: 10, deadline: true, ...once('2026-12-11') } },
  { type: 'task', id: 't-card', fields: { title: 'Buy a birthday card', kind: 'inbox', ...once('2026-12-11') } },
  { type: 'task', id: 't-notes', fields: { title: 'Read the chapter 2 notes', kind: 'project', project_id: 'p1', estimate_min: 45 } },
  { type: 'week_pick', id: 'pick:2026-12-07:t-notes', fields: { week_start: '2026-12-07', task_id: 't-notes', minutes: 45 } },
  { type: 'week_pick', id: 'pick:2026-12-07:t-email', fields: { week_start: '2026-12-07', task_id: 't-email', minutes: 15 } },
];
const shots = (name: string) => `${process.env.SHOTS_DIR ?? test.info().outputDir}/${name}.png`;
const band = (page: Page, date: string) => page.locator(`[data-band-date="${date}"]`);

async function openWeek(page: Page) {
  await page.clock.install({ time: new Date(at(9, '13:00')) });
  await openSeeded(page, SEEDS);
  await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'Week' }).click();
  await expect(page.getByRole('group', { name: 'Week calendar' })).toBeVisible();
  await screenStill(page);
}

test.describe('desktop', () => {
  test.beforeEach(({}, info) => test.skip(info.project.name !== 'desktop', "Week's grid"));

  for (const theme of ['light', 'dark'] as const) {
    test(`every kind given a day is a chip on its band, with its circle, and not in Unscheduled, ${theme}`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: theme });
      await openWeek(page);
      await expect(band(page, '2026-12-09').getByRole('checkbox', { name: 'Pick up the parcel done' })).toBeVisible();
      await expect(page.getByRole('button', { name: 'Return the library books, One off, 20 minutes, missed' })).toBeVisible();
      await expect(page.getByRole('button', { name: 'Pay the gas bill, One off, due Friday' })).toBeVisible();
      await expect(page.getByRole('button', { name: 'Buy a birthday card, Inbox' })).toBeVisible();
      // Wednesday has four: two show, then "2 more".
      await expect(band(page, '2026-12-09').getByRole('button', { name: '2 more on Wednesday' })).toBeVisible();
      // The run is one chip from Thursday across Friday.
      const run = band(page, '2026-12-10').locator('.dlchip', { hasText: 'Order a present' });
      const [chip, thu, fri] = [(await run.boundingBox())!, (await band(page, '2026-12-10').boundingBox())!, (await band(page, '2026-12-11').boundingBox())!];
      expect(chip.x).toBeCloseTo(thu.x, 0);
      expect(chip.x + chip.width).toBeCloseTo(fri.x + fri.width, 0);
      const lane = page.getByRole('region', { name: 'Unscheduled' });
      await expect(lane.getByText('Read the chapter 2 notes')).toBeVisible();
      await expect(lane.getByText('Email Sam the figures')).toHaveCount(0);
      await expect(page.locator('.wklegend').getByText('Inbox')).toBeVisible();
      await page.locator('.wkgrid').evaluate((el) => el.scrollIntoView({ block: 'start' }));
      await page.screenshot({ path: shots(`week-desktop-${theme}`) });
    });
  }

  test('a circle ticks a chip done, with Undo, and "2 more" opens the whole day', async ({ page }) => {
    await openWeek(page);
    await page.getByRole('checkbox', { name: 'Pay the gas bill done' }).click();
    await expect(page.getByText('Marked Pay the gas bill done.')).toBeVisible();
    await expect(page.getByRole('checkbox', { name: 'Pay the gas bill done' })).toHaveCount(0);
    await expect.poll(async () => (await readRecord(page, 'task', 't-gas'))?.done_at).toBeTruthy();
    await page.getByRole('button', { name: 'Undo' }).click();
    await expect(page.getByRole('checkbox', { name: 'Pay the gas bill done' })).not.toBeChecked();

    await page.getByRole('button', { name: '2 more on Wednesday' }).click();
    const sheet = page.getByRole('dialog', { name: 'For today' });
    await expect(sheet.getByRole('checkbox')).toHaveCount(4);
    await page.screenshot({ path: shots('week-desktop-more-light') });
  });

  test("a card dragged onto a day's band is given that day, and a chip dragged onto the day's hours gets a time", async ({ page }) => {
    await openWeek(page);
    const card = page.getByRole('region', { name: 'Unscheduled' }).getByRole('button', { name: /^Read the chapter 2 notes/ });
    const from = (await card.boundingBox())!;
    const fri = (await band(page, '2026-12-11').boundingBox())!;
    await grabMouse(page, { x: from.x + 20, y: from.y + 10 });
    await page.mouse.move(fri.x + fri.width / 2, fri.y + 10, { steps: 8 });
    await expect(page.locator('.cardghost .ghostwhen')).toHaveText('Fri, no set time');
    await page.screenshot({ path: shots('week-desktop-card-onto-band-light') });
    await page.mouse.up();
    await expect(page.getByText('Moved Read the chapter 2 notes to Friday, no set time')).toBeVisible();
    await expect.poll(async () => (await readRecord(page, 'task', 't-notes'))?.schedule).toEqual({ type: 'once', from: '2026-12-11', to: null });
    await expect(page.getByRole('region', { name: 'Unscheduled' }).getByText('Read the chapter 2 notes')).toHaveCount(0);

    // Thursday's chip onto Thursday's hours, 26px an hour from 6am: 8am.
    const chip = band(page, '2026-12-10').locator('.dlchip', { hasText: 'Order a present' });
    const box = (await chip.boundingBox())!;
    const thu = (await page.locator('[data-drop-date="2026-12-10"]').boundingBox())!;
    await grabMouse(page, { x: box.x + 60, y: box.y + 10 });
    await page.mouse.move(thu.x + thu.width / 2, thu.y + 26 * 2 + 1, { steps: 8 });
    await page.mouse.up();
    await expect(page.getByText(/^Placed Order a present, Thu Dec 10, 8am/)).toBeVisible();
    await expect(page.getByRole('checkbox', { name: 'Order a present done' })).toHaveCount(0);
  });
});

test.describe('phone', () => {
  test.beforeEach(({}, info) => test.skip(info.project.name !== 'phone', "the phone's strip"));

  const counts = async (page: Page) => {
    const days = await openStrip(page);
    await expect(days.getByRole('button', { name: /^Wed.*, 6 tasks/ })).toBeVisible();
    await expect(days.getByRole('button', { name: /^Thu.*, 2 tasks/ })).toBeVisible();
    await expect(days.getByRole('button', { name: /^Fri.*, 3 tasks/ })).toBeVisible();
    await expect(days.getByRole('button', { name: /^Mon/ })).not.toHaveAccessibleName(/task/);
    return days;
  };

  for (const theme of ['light', 'dark'] as const) {
    test(`each day from today on counts its list under its date, ${theme}`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: theme });
      await page.clock.install({ time: new Date(at(9, '13:00')) });
      await openSeeded(page, SEEDS);
      const days = await counts(page);
      await page.screenshot({ path: shots(`strip-phone-${theme}`) });
      await days.getByRole('button', { name: /^Thu/ }).click();
      await expect(page.getByRole('region', { name: 'For tomorrow' })).toBeVisible();
      await page.locator('.pane[aria-label="Today"]').evaluate((p) => p.scrollTo({ top: 0 }));
      await openStrip(page);
      await page.screenshot({ path: shots(`strip-phone-tomorrow-${theme}`) });
    });
  }

  test('at the largest text the counts stay inside their days', async ({ page }) => {
    await page.addInitScript(() =>
      addEventListener('DOMContentLoaded', () => {
        const style = document.createElement('style');
        style.textContent = "[data-layout='phone'] { --pt: calc(53px / 17) !important; }";
        document.head.append(style);
      }),
    );
    await page.clock.install({ time: new Date(at(9, '13:00')) });
    await openSeeded(page, SEEDS);
    const days = await counts(page);
    for (const day of await days.getByRole('button').all()) {
      const count = day.locator('.wtasks');
      if (!(await count.count())) continue;
      const [c, d] = [(await count.boundingBox())!, (await day.boundingBox())!];
      expect(c.x).toBeGreaterThanOrEqual(d.x - 1);
      expect(c.x + c.width).toBeLessThanOrEqual(d.x + d.width + 1);
    }
    await page.screenshot({ path: shots('strip-phone-largest-text-light') });
  });
});
