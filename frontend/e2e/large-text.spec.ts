// The phone's chrome at the accessibility text sizes, 28pt body text and the largest, 53pt: the days of Today's week
// strip and the tab bar's buttons keep their words inside themselves, rather than over each other, and keep their targets.
// Capture's list of the tasks you have shows a whole row, between the name and Save; its Time row fits the sheet at every
// text size; and with the keyboard up at the largest, its sheet ends where the keyboard begins. A block's menu at 200%
// text fits the screen, each item's words inside it.

import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import { expectTapTarget, openSeeded, settled, textSize, touchDrag } from './seed';
import type { Seed } from './seed';
import { openStrip, todayRead } from './today';

test.use({ timezoneId: 'America/Chicago' });
test.beforeEach(({}, info) => test.skip(info.project.name !== 'phone', "the phone's layout"));

// Days of Monday, Nov 2, 2026's week, in Chicago, six hours behind UTC.
const at = (day: number, time: string) => {
  const [h, m] = time.split(':').map(Number);
  return new Date(Date.UTC(2026, 10, day, h! + 6, m ?? 0)).toISOString().replace('.000Z', 'Z');
};
const block = (id: string, day: number, from: string, to: string, extra: Record<string, unknown> = {}): Seed => ({
  type: 'time_block',
  id,
  fields: { task_id: 't', start: at(day, from), end: at(day, to), tz: 'America/Chicago', ...extra },
});
// Hours and minutes planned every day, the most a day of the strip says under its shape.
const week: Seed[] = [
  { type: 'week_plan', id: 'week:2026-11-02', fields: { week_start: '2026-11-02', finished_at: at(2, '08:00') } },
  { type: 'project', id: 'p', fields: { title: 'The book', state: 'active', start: '2026-10-01', end: '2026-12-31' } },
  { type: 'task', id: 't', fields: { kind: 'project', project_id: 'p', title: 'Write chapter two', estimate_min: 3000 } },
  block('b2', 2, '13:30', '16:45', { started_at: at(2, '13:30') }),
  block('b3', 3, '09:00', '12:30'),
  block('b4', 4, '09:00', '11:45'),
  block('b5', 5, '13:00', '14:15'),
  block('b6', 6, '09:00', '10:30'),
  block('b7', 7, '10:00', '12:45'),
  block('b8', 8, '10:00', '11:30'),
];

async function open(page: Page) {
  await page.clock.install({ time: new Date(at(2, '14:10')) });
  await openSeeded(page, week);
  await todayRead(page, true);
}

/** The words drawn outside the control they belong to, measured as they're drawn, line by line. */
const spills = (controls: Locator) =>
  controls.evaluateAll((els) =>
    els.flatMap((el) => {
      const box = el.getBoundingClientRect();
      const out: string[] = [];
      const texts = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      for (let n = texts.nextNode(); n; n = texts.nextNode()) {
        const words = document.createRange();
        words.selectNodeContents(n);
        const outside = [...words.getClientRects()].some((r) => r.width > 0 && (r.left < box.left - 0.5 || r.right > box.right + 0.5 || r.top < box.top - 0.5 || r.bottom > box.bottom + 0.5));
        if (outside) out.push(`${el.getAttribute('aria-label') ?? el.textContent}: ${n.textContent}`);
      }
      return out;
    }),
  );

for (const width of [390, 375]) {
  test(`at ${width}pt wide, each day of Today's week strip keeps its hours planned inside it at the accessibility text sizes`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await open(page);
    for (const body of [28, 53]) {
      await textSize(page, body);
      // Today opens at the current time with the strip folded into its slim bar, so it's opened at each size.
      const days = (await openStrip(page)).getByRole('button');
      await expect(days).toHaveCount(7);
      // Every day says its hours planned in full, to a screen reader too.
      await expect(days.first()).toHaveText(/3h 15m$/);
      await expect(days.first()).toHaveAccessibleName(/3h 15m planned/);
      expect(await spills(days), `at ${body}pt`).toEqual([]);
      for (const day of await days.all()) await expectTapTarget(day);
    }
  });

  test(`at ${width}pt wide, each of the tab bar's buttons keeps its name inside it at the accessibility text sizes`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await open(page);
    const tabs = page.getByRole('navigation', { name: 'Main' }).getByRole('button');
    await expect(tabs).toHaveText(['Today', 'Plan', 'Inbox', 'Goals', 'More']);
    for (const body of [28, 53]) {
      await textSize(page, body);
      expect(await spills(tabs), `at ${body}pt`).toEqual([]);
      for (const tab of await tabs.all()) await expectTapTarget(tab);
    }
  });

  test(`at ${width}pt wide, Capture's list of the tasks you have shows a whole match, keeps its rows' words inside them and Save in reach at the accessibility text sizes`, async ({ page }, info) => {
    await page.setViewportSize({ width, height: 844 });
    await page.clock.install({ time: new Date(at(2, '14:10')) });
    await openSeeded(page, [...week, ...[1, 2, 3].map((n): Seed => ({ type: 'task', fields: { kind: 'inbox', title: `Chapter ${n} notes` } }))]);
    await todayRead(page, true);
    for (const body of [28, 53]) {
      await textSize(page, body);
      await page.getByRole('button', { name: 'Capture a task' }).click();
      const sheet = page.getByRole('dialog', { name: 'Capture' });
      await sheet.getByRole('combobox', { name: 'Capture to Inbox' }).pressSequentially('chapter');
      const list = sheet.getByRole('listbox', { name: 'A new task or one you have' });
      const rows = list.getByRole('option');
      await expect(rows).toHaveCount(5);
      // Scrolled to, as a finger would, the first match fits inside the list whole.
      const first = rows.nth(1);
      await first.scrollIntoViewIfNeeded();
      const [row, box] = [(await first.boundingBox())!, (await list.boundingBox())!];
      expect(row.y, `at ${body}pt`).toBeGreaterThanOrEqual(box.y - 0.5);
      expect(row.y + row.height, `at ${body}pt`).toBeLessThanOrEqual(box.y + box.height + 0.5);
      expect(await spills(rows), `at ${body}pt`).toEqual([]);
      // The list sits between the name and Save, over neither.
      const field = (await sheet.getByRole('combobox', { name: 'Capture to Inbox' }).boundingBox())!;
      const save = sheet.getByRole('button', { name: 'Save' });
      await save.scrollIntoViewIfNeeded();
      await expect(save).toBeInViewport();
      const saved = (await save.boundingBox())!;
      const list2 = (await list.boundingBox())!;
      expect(field.y + field.height, `at ${body}pt`).toBeLessThanOrEqual(list2.y + 0.5);
      expect(list2.y + list2.height, `at ${body}pt`).toBeLessThanOrEqual(saved.y + 0.5);
      await expectTapTarget(save);
      await page.screenshot({ path: info.outputPath(`capture-list-${width}-${body}.png`) });
      await page.keyboard.press('Escape');
      await expect(sheet).toHaveCount(0);
    }
  });

  test(`at ${width}pt wide, Capture's Time, its slider and what it reads fit the sheet at every text size, with no sideways scroll`, async ({ page }, info) => {
    await page.setViewportSize({ width, height: 844 });
    await open(page);
    await page.getByRole('button', { name: 'Capture a task' }).click();
    const sheet = page.getByRole('dialog', { name: 'Capture' });
    const slider = sheet.getByRole('slider', { name: 'Time' });
    const parts = [sheet.getByText('Time', { exact: true }), slider, sheet.getByText('No estimate', { exact: true })];
    // The iPhone's text sizes as body text, from the smallest to the largest accessibility size.
    for (const body of [14, 15, 16, 17, 19, 21, 23, 28, 33, 40, 47, 53]) {
      await textSize(page, body);
      const sideways = await sheet.evaluate((el) => [el.scrollWidth - el.clientWidth, document.documentElement.scrollWidth - window.innerWidth]);
      expect(sideways, `the sheet's and the page's sideways scroll at ${body}pt`).toEqual([0, 0]);
      const box = (await sheet.boundingBox())!;
      for (const part of parts) {
        const at = (await part.boundingBox())!;
        expect(at.x, `at ${body}pt`).toBeGreaterThanOrEqual(box.x);
        expect(at.x + at.width, `at ${body}pt`).toBeLessThanOrEqual(box.x + box.width);
      }
      await expectTapTarget(slider);
    }
    await page.screenshot({ path: info.outputPath(`capture-time-${width}-53.png`) });
  });
}

test("at the largest text with the keyboard up, the page panned to the name as on iOS: Capture's sheet ends at the keyboard, the name and Save above it", async ({ page }, info) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page);
  await textSize(page, 53);
  await page.getByRole('button', { name: 'Capture a task' }).click();
  const sheet = page.getByRole('dialog', { name: 'Capture' });
  const name = sheet.getByRole('combobox', { name: 'Capture to Inbox' });
  await name.fill('Call the bank');
  // A browser can't open a keyboard in a test, so this replays what an iPhone's WebKit reports with one up at this
  // size: the visible part 380 short of the page, and the page panned 106 up to the name, which takes innerHeight down
  // by 106 as well. The sheet's foot then belongs where the visible part ends, at offsetTop + height.
  const [keyboard, pan] = [380, 106];
  await page.evaluate(
    ({ keyboard, pan }) => {
      const vv = window.visualViewport!;
      const full = window.innerHeight;
      Object.defineProperty(window, 'innerHeight', { get: () => full - pan, configurable: true });
      Object.defineProperty(vv, 'height', { get: () => full - keyboard, configurable: true });
      Object.defineProperty(vv, 'offsetTop', { get: () => pan, configurable: true });
      vv.dispatchEvent(new Event('resize'));
    },
    { keyboard, pan },
  );
  const foot = 844 - keyboard + pan;
  await expect.poll(async () => Math.round(((box) => box.y + box.height)((await sheet.boundingBox())!))).toBe(foot);
  const save = sheet.getByRole('button', { name: 'Save' });
  const [field, button] = [(await name.boundingBox())!, (await save.boundingBox())!];
  expect(button.y + button.height).toBeLessThanOrEqual(foot);
  expect(field.y + field.height).toBeLessThanOrEqual(button.y);
  await expectTapTarget(save);
  await page.screenshot({ path: info.outputPath('capture-largest-keyboard.png') });
});

test("at 200% text, a block's menu fits a 390pt screen with each item's words inside it", async ({ page }, info) => {
  await page.clock.install({ time: new Date(at(2, '14:10')) });
  await openSeeded(page, [...week, { type: 'task', id: 't9', fields: { kind: 'project', project_id: 'p', title: 'Call the bank', estimate_min: 60 } }, block('b9', 2, '17:00', '18:00', { task_id: 't9' })]);
  await todayRead(page, true);
  await settled(page);
  const held = page.getByRole('region', { name: "Today's timeline" }).getByRole('slider', { name: /^Call the bank, 5pm to 6pm/ });
  await held.scrollIntoViewIfNeeded();
  const box = (await held.boundingBox())!;
  await touchDrag(page, held, { x: box.x + box.width / 2, y: box.y + box.height / 2 });
  const menu = page.getByRole('menu', { name: 'Call the bank' });
  const items = menu.getByRole('menuitem');
  await expect(items.filter({ hasText: 'Remove from calendar' })).toBeVisible();
  // The phone's text made twice its usual size, with the menu open.
  await textSize(page, 34);
  const panel = (await menu.boundingBox())!;
  expect(panel.x).toBeGreaterThanOrEqual(0);
  expect(panel.x + panel.width).toBeLessThanOrEqual(390);
  expect(await spills(items)).toEqual([]);
  await page.screenshot({ path: info.outputPath('menu-200.png') });
});
