// Shift days: a fire takes Tuesday and Wednesday, so the plan on them moves to the other days in one go, the days stay
// free with a chip each, and one Undo puts it all back. On desktop from Week's header, in a panel beside
// the grid; on phone from Today's strip footer, in a sheet that fits at the largest text with no sideways scroll. The
// moves themselves are core/shiftDays.test.ts; the panel's words are week/shift.test.tsx.

import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import { expectTapTarget, openSeeded, pane, readRecord, textSize } from './seed';
import type { Seed } from './seed';
import { todayRead } from './today';

test.use({ timezoneId: 'America/Chicago' });

const NOW = new Date('2026-11-03T14:00:00Z'); // Tuesday 8am in Chicago.
const at = (day: number, time: string) => {
  const [h, m] = time.split(':').map(Number);
  return new Date(Date.UTC(2026, 10, day, h! + 6, m ?? 0)).toISOString().replace('.000Z', 'Z');
};
const ZONE = 'America/Chicago';

const records: Seed[] = [
  { type: 'week_plan', id: 'week:2026-11-02', fields: { week_start: '2026-11-02', finished_at: at(1, '18:00') } },
  { type: 'task', id: 'ch1', fields: { kind: 'one_off', title: 'Write chapter one', estimate_min: 120 } },
  { type: 'task', id: 'ch2', fields: { kind: 'one_off', title: 'Write chapter two', estimate_min: 120 } },
  { type: 'task', id: 'pass', fields: { kind: 'one_off', title: 'Renew the passport', estimate_min: 45, schedule: { type: 'once', from: '2026-11-02', to: '2026-11-04' }, next_due: '2026-11-04' } },
  { type: 'practice', id: 'piano', fields: { title: 'Piano practice', target_min: 30, per: 'day', days: [1, 2], state: 'active' } },
  { type: 'time_block', id: 'b-ch1', fields: { task_id: 'ch1', start: at(3, '09:00'), end: at(3, '11:00'), tz: ZONE } },
  { type: 'time_block', id: 'b-ch2', fields: { task_id: 'ch2', start: at(4, '09:00'), end: at(4, '11:00'), tz: ZONE } },
  { type: 'time_block', id: 'b-pass', fields: { task_id: 'pass', start: at(3, '14:00'), end: at(3, '14:45'), tz: ZONE } },
  { type: 'time_block', id: 'session:piano:2026-11-03', fields: { practice_id: 'piano', start: at(3, '19:00'), end: at(3, '19:30'), tz: ZONE } },
  { type: 'time_block', id: 'session:piano:2026-11-04', fields: { practice_id: 'piano', start: at(4, '19:00'), end: at(4, '19:30'), tz: ZONE } },
];

async function open(page: Page, phone: boolean) {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.clock.install({ time: NOW });
  await openSeeded(page, records);
  if (phone) await todayRead(page, true);
  else await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'Week' }).click();
  return errors;
}

/** Shift days, opened from where each layout has it: a panel on desktop, a sheet on phone. */
async function shiftDays(page: Page, phone: boolean): Promise<Locator> {
  const from = phone ? page : pane(page, 'Week');
  await from.getByRole('button', { name: 'Shift days' }).click();
  return phone ? page.getByRole('dialog', { name: 'Shift days' }) : page.getByRole('region', { name: 'Shift days' });
}

test('a fire on Tuesday and Wednesday: the plan moves off them in one go, the days stay free, and one Undo puts it back', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  const errors = await open(page, phone);
  const panel = await shiftDays(page, phone);
  const days = panel.getByRole('group', { name: 'Days to shift' });
  // Monday has gone by; Tuesday is today, from now on.
  await expect(days.getByRole('button', { name: /^Mon/ })).toHaveAttribute('aria-disabled', 'true');
  await days.getByRole('button', { name: /^Today/ }).click();
  await days.getByRole('button', { name: /^Wed/ }).click();
  if (phone) await expectTapTarget(days.getByRole('button', { name: /^Wed/ }));
  // On phone the button stays whole at the sheet's foot while the lists scroll under it.
  if (phone) await expect(panel.getByRole('button', { name: 'Move 2 blocks' })).toBeInViewport({ ratio: 1 });
  await expect(panel.getByRole('region', { name: "Doesn't fit" })).toContainText('Renew the passport');
  await expect(panel.getByRole('region', { name: 'Moves' })).toContainText('Skips 2 practice sessions');
  await panel.getByRole('button', { name: 'Move 2 blocks' }).click();

  await expect(page.getByText('Moved 3 blocks: 2 to other days, 1 to To schedule.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Undo' })).toBeFocused();
  expect((await readRecord(page, 'week_plan', 'week:2026-11-02'))?.kept_free_days).toEqual(['2026-11-03', '2026-11-04']);
  expect((await readRecord(page, 'time_block', 'b-ch1'))?.start).not.toBe(at(3, '09:00'));
  // Today and Week's headings say so, each with a chip that releases the day.
  const chip = page.getByRole('button', { name: 'Stop keeping Tue Nov 3 free' });
  await expect(chip).toBeVisible();
  if (phone) await expectTapTarget(chip);

  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(chip).toBeHidden();
  await expect.poll(async () => (await readRecord(page, 'time_block', 'b-ch1'))?.start).toBe(at(3, '09:00'));
  expect((await readRecord(page, 'time_block', 'b-pass'))?.cancelled ?? false).toBe(false);
  expect((await readRecord(page, 'week_plan', 'week:2026-11-02'))?.kept_free_days ?? null).toBeNull();
  expect(errors).toEqual([]);
});

test('at the largest text, the sheet scrolls whole: no sideways scroll, and every control keeps its words inside', async ({ page }, info) => {
  test.skip(info.project.name !== 'phone', "the phone's sheet");
  await open(page, true);
  await textSize(page, 53);
  const sheet = await shiftDays(page, true);
  for (const day of [/^Today/, /^Wed/]) await sheet.getByRole('group', { name: 'Days to shift' }).getByRole('button', { name: day }).click();
  const move = sheet.getByRole('button', { name: 'Move 2 blocks' });
  await move.scrollIntoViewIfNeeded();
  await expect(move).toBeInViewport();
  const sideways = await sheet.evaluate((el) => [el.scrollWidth - el.clientWidth, document.documentElement.scrollWidth - window.innerWidth]);
  expect(sideways.every((d) => d <= 1), `sideways scroll: ${sideways}`).toBe(true);
  const spilled = await sheet.getByRole('button').evaluateAll((els) =>
    els.filter((el) => el.scrollWidth > el.clientWidth + 1).map((el) => el.getAttribute('aria-label') ?? el.textContent),
  );
  expect(spilled).toEqual([]);
});
