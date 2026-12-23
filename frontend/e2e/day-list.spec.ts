// A day's list of tasks with no time: on phone, "For today" pinned under the strip's day row, three rows and "N more",
// ticked in place; "For tomorrow" on the day after; and at the accessibility text sizes, scrolling with the page, folded.

import { expect, test } from './platform';
import type { Locator, Page } from '@playwright/test';
import { expectTapTarget, openSeeded, readRecord } from './seed';
import type { Seed } from './seed';
import { openStrip } from './today';

test.use({ timezoneId: 'America/Los_Angeles' });

// Wednesday Dec 9, 2026, 1pm in Los Angeles, eight hours behind UTC.
const at = (day: number, time: string) => {
  const [h, m] = time.split(':').map(Number);
  return new Date(Date.UTC(2026, 11, day, h! + 8, m ?? 0)).toISOString().replace('.000Z', 'Z');
};
const once = (from: string) => ({ schedule: { type: 'once', from, to: null }, next_due: from });
const SEEDS: Seed[] = [
  // The stretch is planned, so no row to plan it comes between the list and the day.
  { type: 'settings', id: 'settings', fields: { plan_stretch: { last_planned: '2027-01-01' } } },
  { type: 'week_plan', id: 'week:2026-12-07', fields: { week_start: '2026-12-07', finished_at: at(7, '08:00') } },
  { type: 'project', id: 'p1', fields: { title: 'Write the report', state: 'active', start: '2026-10-01', end: '2027-01-31' } },
  { type: 'task', id: 't-outline', fields: { title: 'Outline chapter 3', kind: 'project', project_id: 'p1', estimate_min: 60, ...once('2026-12-09') } },
  { type: 'time_block', id: 'b-outline', fields: { task_id: 't-outline', start: at(9, '15:30'), end: at(9, '16:30'), tz: 'America/Los_Angeles' } },
  { type: 'task', id: 't-parcel', fields: { title: 'Pick up the parcel', kind: 'inbox', ...once('2026-12-09'), between_from: 900, between_to: 1020 } },
  { type: 'task', id: 't-books', fields: { title: 'Return the library books', kind: 'one_off', estimate_min: 20, ...once('2026-12-07') } },
  { type: 'task', id: 't-email', fields: { title: 'Email Sam the figures', kind: 'project', project_id: 'p1', estimate_min: 15, ...once('2026-12-09') } },
  { type: 'task', id: 't-hair', fields: { title: 'Book a haircut', kind: 'inbox', ...once('2026-12-09') } },
  { type: 'task', id: 't-stamps', fields: { title: 'Buy stamps', kind: 'one_off', estimate_min: 15, ...once('2026-12-09') } },
  { type: 'task', id: 't-gas', fields: { title: 'Pay the gas bill', kind: 'one_off', estimate_min: 10, deadline: true, ...once('2026-12-11') } },
  { type: 'task', id: 't-gift', fields: { title: 'Order a present', kind: 'one_off', estimate_min: 30, ...once('2026-12-10') } },
  { type: 'task', id: 't-plants', fields: { title: 'Water the plants', kind: 'one_off', ...once('2026-12-09'), done_at: at(9, '09:00') } },
];

async function open(page: Page, records: Seed[] = SEEDS) {
  await page.clock.install({ time: new Date(at(9, '13:00')) });
  await openSeeded(page, records);
  await expect(page.getByRole('region', { name: "Today's timeline" })).toBeVisible();
}
const list = (page: Page, name = 'For today') => page.getByRole('region', { name });
const circles = (region: Locator) => region.getByRole('checkbox');
const shots = (name: string) => `${process.env.SHOTS_DIR ?? test.info().outputDir}/${name}.png`;

test.describe('phone', () => {
  test.beforeEach(({}, info) => test.skip(info.project.name !== 'phone', "the phone's list"));

  test('For today is pinned under the day row, three rows then "3 more", and folds to its heading there as the day scrolls', async ({ page }) => {
    await open(page);
    const band = list(page);
    await expect(circles(band)).toHaveCount(3);
    expect(await circles(band).evaluateAll((els) => els.map((e) => e.getAttribute('aria-label')))).toEqual([
      'Pick up the parcel done',
      'Return the library books done',
      'Email Sam the figures done',
    ]);
    const fold = band.getByRole('button', { name: /^For today/ });
    await expect(fold).toHaveAccessibleName('For today, 6 tasks, 1 hour, 2 not estimated');
    await expect(band.getByText('6 · 1h+')).toBeVisible();
    await expect(band.getByRole('button', { name: '3 more' })).toBeVisible();
    await expect(band.getByRole('button', { name: 'Pick up the parcel, Inbox, between 3pm and 5pm' })).toBeVisible();
    await expect(band.getByRole('button', { name: 'Return the library books, One off, carried from Monday' })).toBeVisible();
    for (const target of [band.locator('.checktarget').first(), fold, band.getByRole('button', { name: '3 more' })]) await expectTapTarget(target);
    // The task with a block is on the timeline, not the list; the Due row is gone.
    await expect(band.getByRole('checkbox', { name: 'Outline chapter 3 done' })).toHaveCount(0);
    await expect(page.getByRole('group', { name: 'Due today' })).toHaveCount(0);

    // The band and the day row together fit in a third of the screen, and the band stays just under the day row as the
    // day scrolls to the evening.
    const slim = page.getByRole('button', { name: /\. Show the week$/ });
    const fits = async () => {
      const [s, b] = [(await slim.boundingBox())!, (await band.boundingBox())!];
      expect(b.y).toBeGreaterThanOrEqual(s.y + s.height - 1);
      expect(b.y + b.height - s.y).toBeLessThanOrEqual(page.viewportSize()!.height / 3);
      return b.y;
    };
    await page.screenshot({ path: shots('phone-light') });
    const top = await fits();
    await page.locator('.pane[aria-label="Today"]').evaluate((p) => p.scrollBy(0, 600));
    await expect(page.locator('.dayhr', { hasText: /^9pm$/ })).toBeInViewport();
    expect(await fits()).toBeCloseTo(top, 0);
    // Scrolled from where the day opened, it's its heading alone, and a tap opens it again without moving the day.
    await expect(fold).toHaveAttribute('aria-expanded', 'false');
    await expect(circles(band)).toHaveCount(0);
    await expectTapTarget(fold);
    await page.screenshot({ path: shots('phone-scrolled-light') });
    const nine = (await page.locator('.dayhr', { hasText: /^9pm$/ }).boundingBox())!.y;
    // Tapped where it is: a click by its locator first scrolls it clear of the page's scroll padding, which a finger doesn't.
    const at = (await fold.boundingBox())!;
    await page.touchscreen.tap(at.x + at.width / 2, at.y + at.height / 2);
    await expect(circles(band)).toHaveCount(3);
    expect((await page.locator('.dayhr', { hasText: /^9pm$/ }).boundingBox())!.y).toBeCloseTo(nine, 0);
    // What the day brings into view stops clear of it: the page's scroll padding and the day's own scroll margin.
    const pane = page.locator('.pane[aria-label="Today"]');
    const pad = await pane.evaluate((p) => parseFloat(getComputedStyle(p).scrollPaddingTop));
    const margin = await page.getByRole('slider', { name: /^Outline chapter 3/ }).evaluate((el) => parseFloat(getComputedStyle(el).scrollMarginTop));
    const [b, p] = [(await band.boundingBox())!, (await pane.boundingBox())!];
    expect(pad + margin).toBeGreaterThanOrEqual(b.y + b.height - p.y - 1);
  });

  test('a tick marks a row done with Undo, focus goes on to the next circle, and it folds into "N done"', async ({ page }) => {
    await open(page);
    const band = list(page);
    await band.getByRole('checkbox', { name: 'Return the library books done' }).click();
    await expect(page.getByText('Marked Return the library books done.')).toBeVisible();
    await expect(band.getByRole('checkbox', { name: 'Email Sam the figures done' })).toBeFocused();
    await expect(band.getByText('5 · 40m+')).toBeVisible();
    await expect.poll(async () => (await readRecord(page, 'task', 't-books'))?.done_at).toBeTruthy();
    await page.getByRole('button', { name: 'Undo' }).click();
    await expect(band.getByRole('checkbox', { name: 'Return the library books done' })).not.toBeChecked();
    await expect.poll(async () => (await readRecord(page, 'task', 't-books'))?.done_at).toBeNull();

    // "3 more" shows the rest, focus on the first of them, then what's done folds under "1 done".
    await band.getByRole('button', { name: '3 more' }).click();
    await expect(band.getByRole('checkbox', { name: 'Book a haircut done' })).toBeFocused();
    await expect(circles(band)).toHaveCount(6);
    await band.getByRole('button', { name: '1 done' }).click();
    await expect(band.getByRole('checkbox', { name: 'Water the plants done' })).toBeChecked();
  });

  test("a row's name opens its task, whose Schedule… places it from Today, taking it off the list", async ({ page }) => {
    await open(page);
    await list(page).getByRole('button', { name: '3 more' }).click();
    await list(page).getByRole('button', { name: 'Buy stamps, One off, 15 minutes' }).click();
    const popup = page.getByRole('dialog', { name: 'Buy stamps' });
    await popup.getByRole('button', { name: 'Schedule…' }).click();
    // Chosen from the keys, where focus starts: a click would first scroll the item into view, and the menu goes when
    // the page under it scrolls, as it should for a person's scroll.
    await expect(page.getByRole('menu', { name: 'Schedule' }).getByRole('menuitem').first()).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.getByText(/^Placed Buy stamps on /)).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(list(page).getByRole('checkbox', { name: 'Buy stamps done' })).toHaveCount(0);
  });

  test('the heading folds it to one line, kept on this device, and the day after is For tomorrow', async ({ page }) => {
    await open(page);
    // The page stays where it is as the list folds, and focus on the list's own controls moves nothing.
    const pane = page.locator('.pane[aria-label="Today"]');
    const top = await pane.evaluate((p) => p.scrollTop);
    await list(page).getByRole('button', { name: /^For today/ }).focus();
    expect(await pane.evaluate((p) => p.scrollTop)).toBe(top);
    await list(page).getByRole('button', { name: /^For today/ }).click();
    await expect(list(page).getByRole('button', { name: /^For today/ })).toHaveAttribute('aria-expanded', 'false');
    await expect(circles(list(page))).toHaveCount(0);
    await page.screenshot({ path: shots('phone-folded-light') });
    await page.reload();
    await expect(list(page).getByRole('button', { name: /^For today/ })).toHaveAttribute('aria-expanded', 'false');
    await list(page).getByRole('button', { name: /^For today/ }).click();

    const days = await openStrip(page);
    await days.getByRole('button', { name: /^Thu/ }).click();
    const tomorrow = list(page, 'For tomorrow');
    await expect(tomorrow.getByRole('button', { name: 'Order a present, One off, 30 minutes' })).toBeVisible();
    await expect(tomorrow.getByRole('button', { name: 'Pay the gas bill, One off, due Friday' })).toBeVisible();
    await expect(tomorrow.getByRole('checkbox', { name: 'Return the library books done' })).toHaveCount(0);
  });

  test('dark', async ({ page }) => {
    await page.emulateMedia({ colorScheme: 'dark' });
    await open(page);
    await expect(circles(list(page))).toHaveCount(3);
    await page.screenshot({ path: shots('phone-dark') });
  });

  test("at the largest text it isn't pinned, opens folded with its count said only, and Today opens with it under the day row", async ({ page }) => {
    // At 53pt body text from the start, as the iPhone opens at its largest size.
    await page.addInitScript(() =>
      addEventListener('DOMContentLoaded', () => {
        const style = document.createElement('style');
        style.textContent = "[data-layout='phone'] { --pt: calc(53px / 17) !important; }";
        document.head.append(style);
      }),
    );
    await open(page);
    const band = list(page);
    const fold = band.getByRole('button', { name: /^For today/ });
    await expect(fold).toHaveAttribute('aria-expanded', 'false');
    await expect(band.getByText('6 · 1h+')).toHaveCount(0);
    await expect(fold).toHaveAccessibleName('For today, 6 tasks, 1 hour, 2 not estimated');
    await expect(band).not.toHaveClass(/\bpinned\b/);
    await page.screenshot({ path: shots('phone-largest-text-folded-light') });
    // Today opens with the list just under the day row, or as near as the page's end lets it come.
    const slim = (await page.getByRole('button', { name: /\. Show the week$/ }).boundingBox())!;
    const atEnd = await page.locator('.pane[aria-label="Today"]').evaluate((p) => p.scrollTop + p.clientHeight >= p.scrollHeight - 1);
    const gap = (await band.boundingBox())!.y - (slim.y + slim.height);
    expect(gap).toBeGreaterThanOrEqual(0);
    if (!atEnd) expect(gap).toBeLessThan(16);
    await expect(band).toBeInViewport({ ratio: 1 });
    await fold.click();
    await expect(circles(band)).toHaveCount(3);
    for (const box of await circles(band).all()) expect((await box.boundingBox())!.x + 1).toBeGreaterThan(0);
    expect(await band.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
    await page.screenshot({ path: shots('phone-largest-text-light') });
  });
});

test.describe('desktop', () => {
  test.beforeEach(({}, info) => test.skip(info.project.name !== 'desktop', "the desktop's column"));
  // The week's picks: one with a day, which the list has, and one without, which To schedule keeps.
  const picks: Seed[] = [
    { type: 'task', id: 't-notes', fields: { title: 'Read the chapter 2 notes', kind: 'project', project_id: 'p1', estimate_min: 45 } },
    { type: 'week_pick', id: 'pick:2026-12-07:t-notes', fields: { week_start: '2026-12-07', task_id: 't-notes', minutes: 45 } },
    { type: 'week_pick', id: 'pick:2026-12-07:t-email', fields: { week_start: '2026-12-07', task_id: 't-email', minutes: 15 } },
  ];

  for (const theme of ['light', 'dark'] as const) {
    test(`For today is a column beside the Now card and the timeline, held in view as the page scrolls, ${theme}`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: theme });
      await open(page, [...SEEDS, ...picks]);
      const column = list(page);
      await expect(column.getByRole('heading', { name: 'For today' })).toBeVisible();
      await expect(circles(column)).toHaveCount(6);
      await expect(column.getByText('6 · 1h+')).toBeVisible();
      await expect(column.getByRole('button', { name: '1 done' })).toBeVisible();
      await expect(page.getByRole('region', { name: 'One offs today' })).toHaveCount(0);
      // Beside the day: right of the timeline, from about the Now card's top.
      const [c, timeline] = [(await column.boundingBox())!, (await page.getByRole('region', { name: "Today's timeline" }).boundingBox())!];
      expect(c.x).toBeGreaterThanOrEqual(timeline.x + timeline.width);
      // To schedule keeps the pick with no day; the one with a day is on the list.
      const lane = page.getByRole('region', { name: 'To schedule' });
      await expect(lane.getByText('Read the chapter 2 notes')).toBeVisible();
      await expect(lane.getByText('Email Sam the figures')).toHaveCount(0);
      await page.screenshot({ path: shots(`desktop-${theme}`) });
      if (theme === 'dark') return;
      // Scrolled down the day, it stays in view.
      await page.getByRole('region', { name: "Today's timeline" }).evaluate((el) => el.scrollIntoView({ block: 'end' }));
      await expect(column).toBeInViewport({ ratio: 1 });
    });
  }

  test("a row's name opens its task, whose Schedule… places it, taking it off the list", async ({ page }) => {
    await open(page);
    await list(page).getByRole('button', { name: 'Buy stamps, One off, 15 minutes' }).click();
    await page.getByRole('dialog', { name: 'Buy stamps' }).getByRole('button', { name: 'Schedule…' }).click();
    // Chosen from the keys, where focus starts: a click would first scroll the item into view, and the menu goes when
    // the page under it scrolls, as it should for a person's scroll.
    await expect(page.getByRole('menu', { name: 'Schedule' }).getByRole('menuitem').first()).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.getByText(/^Placed Buy stamps on /)).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(list(page).getByRole('checkbox', { name: 'Buy stamps done' })).toHaveCount(0);
  });

  test('a tick marks a row done with Undo, and focus goes on to the next circle', async ({ page }) => {
    await open(page);
    const column = list(page);
    await column.getByRole('checkbox', { name: 'Email Sam the figures done' }).click();
    await expect(page.getByText('Marked Email Sam the figures done.')).toBeVisible();
    await expect(column.getByRole('checkbox', { name: 'Book a haircut done' })).toBeFocused();
    await expect(column.getByRole('button', { name: '2 done' })).toBeVisible();
    await expect.poll(async () => (await readRecord(page, 'task', 't-email'))?.done_at).toBeTruthy();
    await page.getByRole('button', { name: 'Undo' }).click();
    await expect(column.getByRole('checkbox', { name: 'Email Sam the figures done' })).not.toBeChecked();
  });
});

test.describe('what is left from before this week', () => {
  const left: Seed[] = [
    { type: 'task', id: 't-drill', fields: { title: 'Return the drill', kind: 'project', project_id: 'p1', estimate_min: 20, ...once('2026-12-01') } },
    { type: 'task', id: 't-water', fields: { title: 'Pay the water bill', kind: 'one_off', estimate_min: 10, deadline: true, ...once('2026-12-03') } },
  ];

  test('is one row of the list, counted in its heading, that opens planning at Pick tasks with them under Needs a new time', async ({ page }, info) => {
    await open(page, [...SEEDS, ...left]);
    const band = list(page);
    const row = band.getByRole('button', { name: '2 need a new time. Open Needs a new time in planning' });
    await expect(row).toBeVisible();
    await expect(band.getByText('8 · 1h 30m+')).toBeVisible();
    await expect(band.getByRole('checkbox', { name: 'Return the drill done' })).toHaveCount(0);
    if (info.project.name === 'phone') await expectTapTarget(row);
    await page.screenshot({ path: shots(`${info.project.name}-need-a-new-time-light`) });
    await row.click();
    const group = page.getByRole('region', { name: 'Needs a new time' });
    await expect(group.getByText('Write the report · Was for Tue Dec 1 · 20m')).toBeVisible();
    await expect(group.getByText('One offs · Was due Thu Dec 3 · 10m')).toBeVisible();
    await page.screenshot({ path: shots(`${info.project.name}-need-a-new-time-planning-light`) });
  });

  test('at the largest text the row fits the screen once the list is opened', async ({ page }, info) => {
    test.skip(info.project.name !== 'phone', 'the iPhone text sizes');
    await page.addInitScript(() =>
      addEventListener('DOMContentLoaded', () => {
        const style = document.createElement('style');
        style.textContent = "[data-layout='phone'] { --pt: calc(53px / 17) !important; }";
        document.head.append(style);
      }),
    );
    await open(page, [...SEEDS, ...left]);
    const band = list(page);
    await expect(band.getByRole('button', { name: /^For today/ })).toHaveAccessibleName('For today, 8 tasks, 1 hour 30 minutes, 2 not estimated');
    await band.getByRole('button', { name: /^For today/ }).click();
    const row = band.getByRole('button', { name: '2 need a new time. Open Needs a new time in planning' });
    await expectTapTarget(row);
    expect(await band.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
    await page.screenshot({ path: shots('phone-need-a-new-time-largest-text-light') });
  });
});

test('Inbox rows say the day or hours they were given, those items first', async ({ page }, info) => {
  const card: Seed = { type: 'task', id: 't-card', fields: { title: 'Buy a birthday card', kind: 'inbox', estimate_min: 15, ...once('2026-12-11') } };
  const call: Seed = { type: 'task', id: 't-call', fields: { title: 'Call the bank', kind: 'inbox', estimate_min: 10 } };
  await open(page, [...SEEDS, call, card]);
  const phone = info.project.name === 'phone';
  await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: phone ? /^Inbox, / : 'Inbox' }).click();
  const pane = page.locator(".pane[aria-label='Inbox']:visible");
  await expect(pane.getByRole('heading', { name: 'Inbox', level: 1 })).toBeVisible();
  const rows = pane.locator('.inboxrow');
  await expect(rows).toHaveCount(4);
  await expect(rows.nth(0)).toContainText('Pick up the parcel');
  await expect(rows.nth(0)).toContainText('Today, 3pm to 5pm');
  await expect(rows.nth(1)).toContainText('Book a haircut');
  await expect(rows.nth(1)).toContainText('Today');
  await expect(rows.nth(2)).toContainText('Buy a birthday card');
  await expect(rows.nth(2)).toContainText('Fri');
  await expect(rows.nth(3)).toContainText('10m estimate');
  expect(await pane.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
  await page.screenshot({ path: shots(`${info.project.name}-inbox-light`) });
});
