// A time range on the timelines: a rail across its hours with its row at the top, on Today's day on phone and desktop,
// and in its day's column on Week. Blocks across it keep clear of the rail; missed, it reads Overdue.

import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { expectTapTarget, openSeeded, readRecord } from './seed';
import type { Seed } from './seed';
import { phoneView } from './today';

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
  { type: 'project', id: 'p1', fields: { title: 'Write the report', state: 'active', start: '2026-10-01', end: '2027-01-31' } },
  { type: 'task', id: 't-parcel', fields: { title: 'Pick up the parcel', kind: 'inbox', ...once('2026-12-09'), between_from: 900, between_to: 1020 } },
  { type: 'task', id: 't-bank', fields: { title: 'Call the bank', kind: 'one_off', ...once('2026-12-09'), between_from: 540, between_to: 660 } },
  { type: 'task', id: 't-dentist', fields: { title: 'Call the dentist', kind: 'project', project_id: 'p1', estimate_min: 30 } },
  { type: 'time_block', id: 'b-dentist', fields: { task_id: 't-dentist', start: at(9, '16:00'), end: at(9, '16:30'), tz: 'America/Los_Angeles' } },
];
const shots = (name: string) => `${process.env.SHOTS_DIR ?? test.info().outputDir}/${name}.png`;
const railRow = (page: Page, title: string) => page.locator('.rngrow', { has: page.getByRole('checkbox', { name: `${title} done` }) });

async function open(page: Page) {
  await page.clock.install({ time: new Date(at(9, '13:00')) });
  await openSeeded(page, SEEDS);
  await expect(page.getByRole('region', { name: "Today's timeline" })).toBeVisible();
}

for (const theme of ['light', 'dark'] as const) {
  test(`Today: a time range is a rail across its hours, the block across it keeps clear, and a missed one is Overdue, ${theme}`, async ({ page }, info) => {
    await page.emulateMedia({ colorScheme: theme });
    await open(page);
    const row = railRow(page, 'Pick up the parcel');
    await expect(row).toBeVisible();
    await expect(row.getByText('3pm to 5pm')).toBeVisible();
    const rail = page.locator('.rngrail.k-inbox');
    const [r, block] = [(await rail.boundingBox())!, (await page.locator('[data-block="b-dentist"]').boundingBox())!];
    // Two hours tall, and the block at 4pm ends before the rail.
    const hour = info.project.name === 'phone' ? 72 : 30;
    expect(r.height).toBeCloseTo(2 * hour, -1);
    expect(block.x + block.width).toBeLessThanOrEqual(r.x);
    await expect(railRow(page, 'Call the bank').getByText('Overdue')).toBeVisible();
    if (info.project.name === 'phone') await expectTapTarget(row.locator('.checktarget'));
    await row.scrollIntoViewIfNeeded();
    await page.screenshot({ path: shots(`today-${info.project.name}-${theme}`) });
    if (theme === 'dark') return;
    await row.getByRole('checkbox', { name: 'Pick up the parcel done' }).click();
    await expect(page.getByText('Marked Pick up the parcel done.')).toBeVisible();
    await expect.poll(async () => (await readRecord(page, 'task', 't-parcel'))?.done_at).toBeTruthy();
    await expect(row).toHaveClass(/\bs-done\b/);
  });
}

test('Today at the largest text: the rail row keeps inside the day', async ({ page }, info) => {
  test.skip(info.project.name !== 'phone', 'the iPhone text sizes');
  await page.addInitScript(() =>
    addEventListener('DOMContentLoaded', () => {
      const style = document.createElement('style');
      style.textContent = "[data-layout='phone'] { --pt: calc(53px / 17) !important; }";
      document.head.append(style);
    }),
  );
  await open(page);
  // At these sizes the day is a list, and the calendar is a choice from the menu.
  await phoneView(page, 'Show as a calendar');
  const row = railRow(page, 'Pick up the parcel');
  await row.scrollIntoViewIfNeeded();
  const [r, day] = [(await row.boundingBox())!, (await page.locator('.day').boundingBox())!];
  expect(r.x + r.width).toBeLessThanOrEqual(day.x + day.width + 1);
  await page.screenshot({ path: shots('today-phone-largest-text-light') });
});

test('Week: a time range is a rail in its day\'s column, with its circle and name', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', "Week's grid");
  await open(page);
  await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'Week' }).click();
  const wed = page.locator('[data-drop-date="2026-12-09"]');
  const row = wed.locator('.rngrow', { has: page.getByRole('checkbox', { name: 'Pick up the parcel done' }) });
  await expect(row).toBeVisible();
  await expect(row.getByRole('button', { name: 'Pick up the parcel, Inbox, between 3pm and 5pm' })).toHaveAttribute('title', 'Pick up the parcel');
  await expect(page.locator('.wklegend').getByText('Time range')).toBeVisible();
  await page.locator('.wkgrid').evaluate((el) => el.scrollIntoView({ block: 'start' }));
  await page.screenshot({ path: shots('week-desktop-light') });
});
