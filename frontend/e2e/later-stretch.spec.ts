// Planning a stretch is where One offs' Later tasks come back up: their block after the goals, and a sheet asking Keep
// or Delete of what's gone untouched, then Bring back or Delete of what has no date, at desktop and phone sizes.

import { expect, test } from './platform';
import type { Page } from '@playwright/test';
import { expectRowBeside, expectTapTarget, openSeeded, planStretch, readRecord, sayDelete, seed } from './seed';
import type { Seed } from './seed';

test.use({ timezoneId: 'America/Chicago' });

// Monday Nov 2, 2026, 2pm. Calendar quarters: planning is for Jan 1 to Mar 31.
const NOW = new Date('2026-11-02T20:00:00Z');

const later = (id: string, title: string, estimate_min: number, later_on: string, later_until: string | null = null): Seed => ({
  type: 'task',
  id,
  fields: { kind: 'one_off', title, estimate_min, schedule: null, next_due: null, later_on, later_until },
});

async function openGoalsStep(page: Page) {
  await page.addInitScript(() => localStorage.setItem('multiscale.later', 'true'));
  // Learn to juggle is set to Later in April and isn't touched again, so it's untouched by November.
  await page.clock.install({ time: new Date('2026-04-02T17:00:00Z') });
  await openSeeded(page, [
    { type: 'settings', id: 'settings', fields: { plan_stretch: { last_planned: '2026-10-01' } } },
    { type: 'objective', id: 'g1', fields: { title: 'Learn to bake bread', state: 'active' } },
    later('juggle', 'Learn to juggle', 30, '2026-04-02'),
  ]);
  await page.clock.setSystemTime(NOW);
  await seed(page, [
    later('ramen', 'Try the new ramen place', 90, '2026-10-20'),
    later('garage', 'Sort the garage', 180, '2026-10-25'),
    later('fence', 'Fix the fence', 120, '2026-10-20', '2027-03-01'),
  ]);
  await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'Plan' }).click();
  await planStretch(page);
  await expect(page.getByRole('heading', { name: /Goals\. Are these still your goals\?/ })).toBeFocused();
}

test('the Goals step counts Later one offs on a block, whose sheet offers Keep, Bring back and Delete, each by keyboard', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  await openGoalsStep(page);
  const card = page.getByRole('region', { name: 'One offs' });
  const block = card.getByRole('button', { name: 'Open Later for One offs' });
  await expect(block).toContainText('4 tasks, 7h, 1 untouched since Apr 2');
  if (phone) await expectTapTarget(block);
  await block.click();
  const sheet = page.getByRole('dialog', { name: 'One offs, Later' });
  const untouched = sheet.getByRole('group', { name: 'Untouched since Apr 2' });
  const undated = sheet.getByRole('group', { name: 'No date' });
  await expect(untouched.getByText('Learn to juggle')).toBeVisible();
  await expect(undated.getByText('No date, 1h 30m')).toBeVisible();
  // It comes back on its day, so it isn't asked about.
  await expect(sheet.getByText('Fix the fence')).toHaveCount(0);
  if (phone) {
    for (const row of await sheet.locator('.strow').all()) await expectRowBeside(row);
    for (const target of [
      untouched.getByRole('button', { name: 'Keep, Learn to juggle' }),
      untouched.getByRole('button', { name: 'Delete Learn to juggle' }),
      undated.getByRole('button', { name: 'Bring back, Try the new ramen place' }),
    ])
      await expectTapTarget(target);
  }

  // By keyboard: Bring back, then focus is on the next row's Bring back.
  await undated.getByRole('button', { name: 'Bring back, Try the new ramen place' }).focus();
  await page.keyboard.press('Enter');
  await expect(undated.getByRole('button', { name: 'Bring back, Sort the garage' })).toBeFocused();
  await expect.poll(async () => (await readRecord(page, 'task', 'ramen'))?.later_on ?? null).toBeNull();

  await untouched.getByRole('button', { name: 'Keep, Learn to juggle' }).click();
  await expect(untouched).toHaveCount(0);
  await expect.poll(async () => (await readRecord(page, 'task', 'juggle'))?.kept_at).toBeTruthy();

  await undated.getByRole('button', { name: 'Delete Sort the garage' }).click();
  await sayDelete(page, 'Sort the garage');
  await expect.poll(async () => (await readRecord(page, 'task', 'garage'))?.deleted_at).toBeTruthy();

  await sheet.getByRole('button', { name: 'Close' }).click();
  await expect(block).toBeFocused();
  await expect(block).toContainText('2 tasks, 2h 30m');
  await page.getByRole('button', { name: 'Undo: Deleted Sort the garage.' }).click();
  await expect.poll(async () => (await readRecord(page, 'task', 'garage'))?.deleted_at ?? null).toBeNull();
});
