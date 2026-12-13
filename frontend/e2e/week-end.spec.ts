// Today's week-end line on Sunday, once next week is planned: how many tasks need a new time, with the missed blocks
// to check in on first. Check in, then Pick tasks opens next week's planning, where that work waits under Needs a new
// time. On phone it stays pinned under the strip's day row as the day scrolls. × puts it away for the day.

import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { expectTapTarget, openSeeded, pane } from './seed';
import type { Seed } from './seed';

test.use({ timezoneId: 'America/Chicago' });

const NOW = new Date('2026-11-08T16:00:00Z'); // Sunday, Nov 8 at 10am in Chicago.
const at = (day: number, time: string) => {
  const [h, m] = time.split(':').map(Number);
  // Chicago is six hours behind UTC in November.
  return new Date(Date.UTC(2026, 10, day, h! + 6, m ?? 0)).toISOString().replace('.000Z', 'Z');
};
const task = (id: string, title: string): Seed => ({ type: 'task', id, fields: { kind: 'project', project_id: 'p', title, estimate_min: 120 } });
const saturday = (id: string, taskId: string, from: number): Seed => ({
  type: 'time_block',
  id,
  fields: { task_id: taskId, start: at(7, `${from}:00`), end: at(7, `${from + 1}:00`), tz: 'America/Chicago' },
});
const notDone = (blockId: string): Seed => ({ type: 'block_outcome', id: `outcome:${blockId}`, fields: { result: 'not', answered_at: at(7, '18:00') } });

// Next week was planned on Friday. On Saturday two tasks weren't done, and two blocks went by unanswered.
const records: Seed[] = [
  { type: 'week_plan', id: 'week:2026-11-02', fields: { week_start: '2026-11-02', finished_at: at(2, '08:00') } },
  { type: 'week_plan', id: 'week:2026-11-09', fields: { week_start: '2026-11-09', finished_at: at(6, '12:00') } },
  { type: 'project', id: 'p', fields: { title: 'Annual report', state: 'active', start: '2026-10-01', end: '2026-12-31' } },
  task('t1', 'Draft the budget'),
  task('t2', 'Call the printer'),
  task('t3', 'Sort the receipts'),
  task('t4', 'Book the venue'),
  saturday('b1', 't1', 9),
  saturday('b2', 't2', 11),
  notDone('b1'),
  notDone('b2'),
  saturday('b3', 't3', 13),
  saturday('b4', 't4', 15),
];

async function open(page: Page) {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.clock.install({ time: NOW });
  await openSeeded(page, records);
  return errors;
}

test('on Sunday, Check in comes first, then Pick tasks opens next week’s planning where the work waits', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  const errors = await open(page);
  const line = page.getByRole('region', { name: '2 tasks need a new time' });
  await expect(line).toBeVisible();
  await expect(line.getByText('2 missed blocks to check in on')).toBeVisible();
  // The line asks, so nothing opens by itself.
  await expect(page.getByRole('dialog')).toHaveCount(0);

  if (phone) {
    for (const name of ['Check in on 2 missed blocks', 'Pick tasks', 'Dismiss: 2 tasks need a new time']) await expectTapTarget(line.getByRole('button', { name }));
    // Pinned under the strip's day row, it stays in view as the day scrolls under it.
    await pane(page, 'Today').evaluate((el) => el.scrollBy(0, 600));
    await expect.poll(async () => (await line.boundingBox())?.y ?? -1).toBeGreaterThanOrEqual(0);
    const box = (await line.boundingBox())!;
    expect(box.y + box.height).toBeLessThan(page.viewportSize()!.height / 3);
  }

  await line.getByRole('button', { name: 'Check in on 2 missed blocks' }).click();
  await page.getByRole('button', { name: 'Not done: Sort the receipts' }).click();
  await page.getByRole('button', { name: 'Not done: Book the venue' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);

  // Their answers raise the count, and with Check in gone, focus lands on Pick tasks.
  const four = page.getByRole('region', { name: '4 tasks need a new time' });
  await expect(four).toBeVisible();
  await expect(four.getByText(/missed/)).toHaveCount(0);
  const pick = four.getByRole('button', { name: 'Pick tasks' });
  await expect(pick).toBeFocused();
  await pick.click();
  await expect(page.getByRole('heading', { name: /^Pick tasks/ })).toBeVisible();
  for (const title of ['Draft the budget', 'Call the printer', 'Sort the receipts', 'Book the venue']) {
    await expect(page.getByRole('button', { name: `Edit task ${title}`, exact: true })).toBeVisible();
  }
  await expect(page.getByText(/^Needs a new time/).first()).toBeVisible();
  expect(errors).toEqual([]);
});

test('× puts the line away for the day, on this device, and focus moves on to what came after it', async ({ page }) => {
  const errors = await open(page);
  const line = page.getByRole('region', { name: '2 tasks need a new time' });
  await line.getByRole('button', { name: 'Dismiss: 2 tasks need a new time' }).click();
  await expect(line).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => document.activeElement?.tagName)).toBe('BUTTON');
  // Kept on this device for that day only, never synced (vitest has it back the next day).
  expect(await page.evaluate(() => localStorage.getItem('multiscale.today.weekEndDismissed'))).toBe('"2026-11-08"');
  expect(errors).toEqual([]);
});
