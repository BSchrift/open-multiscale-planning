import { expect, test } from './platform';
import type { Locator, Page } from '@playwright/test';
import { openSeeded, pane, seed, textSize } from './seed';
import type { Seed } from './seed';
import { openStrip, todayRead } from './today';

// Tags on Today and Week: a block tall enough for a second line shows its tags as pills there, two then "+1", and a
// shorter one none, at any text size. The tag filter's slot veils the blocks without the chosen tag, never the one under
// way, and carries from Today to Week; on phone the strip draws the veiled blocks' time as busy.

test.use({ timezoneId: 'America/Chicago' });

const NOW = new Date('2026-11-02T20:00:00Z'); // Monday 2pm in Chicago.
const at = (day: number, time: string) => {
  const [h, m] = time.split(':').map(Number);
  return new Date(Date.UTC(2026, 10, day, h! + 6, m ?? 0)).toISOString().replace('.000Z', 'Z');
};
const task = (id: string, title: string, tags: string[] | null): Seed => ({ type: 'task', id, fields: { kind: 'one_off', title, estimate_min: 60, tags } });
const block = (id: string, taskId: string, day: number, from: string, to: string, extra: Record<string, unknown> = {}): Seed => ({
  type: 'time_block',
  id,
  fields: { task_id: taskId, start: at(day, from), end: at(day, to), tz: 'America/Chicago', ...extra },
});
const records: Seed[] = [
  { type: 'week_plan', id: 'week:2026-11-02', fields: { week_start: '2026-11-02', finished_at: at(2, '08:00') } },
  task('t1', 'Draft chapter five', ['writing']),
  task('t2', 'Budget review with Lee', ['finance', 'work', 'calls']),
  task('t3', 'Call the bank', ['work']),
  task('t4', 'Pick up the dry cleaning', ['errands', 'home']),
  task('t5', 'Send the forecast', null),
  block('b1', 't1', 2, '13:30', '15:00', { started_at: at(2, '13:30') }),
  block('b2', 't2', 2, '16:00', '18:00'),
  block('b3', 't3', 2, '18:00', '18:30'),
  block('b4', 't4', 2, '19:00', '21:00'),
  block('b5', 't5', 2, '21:00', '22:00'),
  // Tuesday on Week: two hours, tall enough for its pills on the grid.
  block('b6', 't2', 3, '09:00', '11:00'),
  block('b7', 't4', 3, '13:00', '15:00'),
];

async function open(page: Page) {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.clock.install({ time: NOW });
  await openSeeded(page, records);
  await todayRead(page);
  return errors;
}

const today = (page: Page) => pane(page, 'Today');
const onDay = (page: Page, id: string) => today(page).locator(`[data-block="${id}"]`).first();
const shownPills = (el: Locator) => el.locator('.blktags .tagpill:visible');

/** Shows only one tag from the slot's picker. */
async function showOnly(page: Page, phone: boolean, where: Locator, option: string) {
  await where.getByRole('button', { name: /^Filter by tag, showing/ }).click();
  const picker = page.getByRole('dialog', { name: phone ? 'Tags' : 'Show only a tag' });
  await picker.getByRole('option', { name: option }).click();
  if (phone) await picker.getByRole('button', { name: 'Close' }).click();
  else await page.keyboard.press('Escape');
  await expect(picker).toHaveCount(0);
}

// On phone the others' Filter has a line of its own.
for (const name of ['Today', 'Week', 'Inbox', 'Notes']) {
  test(`${name}'s title keeps its place and height as the first tag brings Filter to its line`, async ({ page }, info) => {
    test.skip(name !== 'Today' && info.project.name === 'phone', 'Filter is on the title’s line on desktop');
    await page.clock.install({ time: NOW });
    await openSeeded(page, [...records.map((r) => (r.type === 'task' ? { ...r, fields: { ...r.fields, tags: null } } : r)), { type: 'memo', id: 'n1', fields: { title: 'Gift ideas', saved_on: '2026-11-01' } }]);
    await todayRead(page);
    if (name !== 'Today') await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name, exact: true }).click();
    const head = pane(page, name).locator('.tdhead, .wkhead, .inboxtitle, .notestitle');
    const filter = head.getByRole('button', { name: /^Filter by tag, showing/ });
    await expect(head).toBeVisible();
    await expect(filter).toHaveCount(0);
    const at = async () => [await head.boundingBox(), await head.getByRole('heading', { level: 1 }).boundingBox()].map((b) => [b!.y, b!.height]);
    const before = await at();
    await seed(page, [{ type: 'task', id: 't1', fields: { tags: ['writing'] } }, { type: 'memo', id: 'n1', fields: { tags: ['writing'] } }]);
    await expect(filter).toBeVisible();
    expect(await at()).toEqual(before);
  });
}

test('a tall block shows its tags as pills, a short one none; with #work chosen the rest are veiled, on Today then Week', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  const errors = await open(page);
  // Two hours tall: its first two tags, then +1, inside the block.
  const budget = onDay(page, 'b2');
  await expect(shownPills(budget)).toHaveText(['#finance', '#work']);
  await expect(budget.locator('.blktags .tagmore')).toBeVisible();
  const [box, pills] = await Promise.all([budget.boundingBox(), budget.locator('.blktags').boundingBox()]);
  expect(pills!.y + pills!.height).toBeLessThanOrEqual(box!.y + box!.height);
  // Half an hour: no room for a second line, so no pills; its name still says its tag.
  await expect(shownPills(onDay(page, 'b3'))).toHaveCount(0);
  await expect(onDay(page, 'b3')).toHaveAccessibleName(/^Call the bank, 6pm to 6:30pm, One off, tags: work\./);
  await expect(onDay(page, 'b5').locator('.blktags')).toHaveCount(0);

  await showOnly(page, phone, today(page), '#work, 2 here');
  const count = today(page).getByText('2 of 5 blocks', { exact: true });
  await expect(count).toBeVisible();
  if (!phone) {
    // The slot keeps its pill whole and its parts on the title's line, with Plan today at the header's end.
    const slot = today(page).locator('.tdhead .tagslot');
    const parts = [today(page).getByRole('heading', { level: 1 }), slot.getByRole('button', { name: 'Filter by tag, showing only #work' }), slot.getByRole('button', { name: 'Show all' }), count, today(page).locator('.tdhead').getByRole('button', { name: 'Plan today' })];
    const boxes = await Promise.all(parts.map(async (el) => (await el.boundingBox())!));
    for (const [i, b] of boxes.entries()) {
      expect(Math.abs(b.y + b.height / 2 - boxes[0]!.y - boxes[0]!.height / 2), `part ${i} of the header, on the title's line`).toBeLessThan(12);
      if (i) expect(b.x, `part ${i} of the header, after the one before`).toBeGreaterThanOrEqual(boxes[i - 1]!.x + boxes[i - 1]!.width);
    }
    expect(await slot.locator('.tagpill').first().evaluate((el) => el.scrollWidth <= el.clientWidth && el.getBoundingClientRect().right <= el.closest('button')!.getBoundingClientRect().right)).toBe(true);
  }
  await expect(onDay(page, 'b4')).toHaveClass(/\bveiled\b/);
  await expect(onDay(page, 'b5')).toHaveClass(/\bveiled\b/);
  // The block under way is never veiled.
  await expect(onDay(page, 'b1')).not.toHaveClass(/\bveiled\b/);
  await expect(budget).not.toHaveClass(/\bveiled\b/);
  await expect(budget).toHaveAccessibleName(/tags: finance, work, calls, matches filter\./);
  // The chosen tag is left off the blocks that have it.
  await expect(shownPills(budget)).toHaveText(['#finance', '#calls']);
  // A veiled block's title is in ink-3, above the veil.
  const ink3 = await page.evaluate(() => {
    const probe = document.createElement('span');
    probe.style.color = 'var(--ink-3)';
    document.body.append(probe);
    const colour = getComputedStyle(probe).color;
    probe.remove();
    return colour;
  });
  await expect(onDay(page, 'b4')).toHaveCSS('color', ink3);

  if (phone) {
    // The strip draws the dry cleaning's time as busy, and says how many blocks have the tag.
    const days = await openStrip(page);
    await expect(days.getByRole('button', { name: /^Mon Nov 2.*, 2 tagged work/ })).toBeVisible();
    const slices = days.getByRole('button', { name: /^Mon Nov 2/ }).locator('.wshape .sl');
    // Half-hour slices from 6am: 4pm is Budget review's, with the tag; 7pm the dry cleaning's, without it.
    await expect(slices.nth(20)).toHaveClass(/\bplanned\b/);
    await expect(slices.nth(26)).toHaveClass(/\bbusy\b/);
  } else {
    // The filter carries to Week, which veils its blocks without it.
    await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'Week', exact: true }).click();
    const week = pane(page, 'Week');
    await expect(week.getByRole('button', { name: 'Filter by tag, showing only #work' })).toBeVisible();
    const tue = week.locator('[data-id="b6"]');
    await expect(shownPills(tue)).toHaveText(['#finance', '#calls']);
    await expect(week.locator('[data-id="b7"]')).toHaveClass(/\bveiled\b/);
    await expect(tue).not.toHaveClass(/\bveiled\b/);
  }
  expect(errors).toEqual([]);
});

test('on phone the quiet Tags button sits before the title’s menu, and once a tag is chosen the slot takes its own row', async ({ page }, info) => {
  test.skip(info.project.name !== 'phone', "the phone's Today");
  await open(page);
  const head = today(page).locator('.tdhead');
  const button = head.getByRole('button', { name: 'Filter by tag, showing all' });
  const menu = head.getByRole('button', { name: 'View and week' });
  const [b, m] = await Promise.all([button.boundingBox(), menu.boundingBox()]);
  expect(Math.abs(b!.y + b!.height / 2 - (m!.y + m!.height / 2))).toBeLessThan(4);
  expect(b!.x + b!.width).toBeLessThanOrEqual(m!.x);
  await showOnly(page, true, today(page), '#work, 2 here');
  const chosen = head.getByRole('button', { name: 'Filter by tag, showing only #work' });
  expect((await chosen.boundingBox())!.y).toBeGreaterThan((await menu.boundingBox())!.y + (await menu.boundingBox())!.height - 1);
});

test('at the largest text size, the slot and the blocks’ pills keep to the phone’s width and inside their blocks', async ({ page }, info) => {
  test.skip(info.project.name !== 'phone', "the phone's layout");
  await open(page);
  await textSize(page, 53);
  await showOnly(page, true, today(page), '#work, 2 here');
  // At this size the day is a list, where a row grows with its words, so every tagged row shows its pills.
  await expect(shownPills(onDay(page, 'b2'))).toHaveText(['#finance', '#calls']);
  const past = await today(page).evaluate((root) =>
    [...root.querySelectorAll<HTMLElement>('.tagslot, .tagpill, .blktags')]
      .filter((el) => el.offsetParent && el.getBoundingClientRect().right > innerWidth + 0.5)
      .map((el) => el.className),
  );
  expect(past).toEqual([]);
});
