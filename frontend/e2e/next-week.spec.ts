// Adding to next week from Process: the same week pick dated a week later, so next week's planning opens with the item
// already picked. At desktop and phone size.

import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { processTo } from './journeys/journey';
import { expectTapTarget, openSeeded, pane } from './seed';
import type { Seed } from './seed';

test.use({ timezoneId: 'America/Chicago' });

const NOW = new Date('2026-11-02T20:00:00Z'); // Monday 2pm.

const records: Seed[] = [
  { type: 'week_plan', id: 'week:2026-11-02', fields: { week_start: '2026-11-02', finished_at: '2026-11-02T14:00:00Z' } },
  { type: 'project', id: 'p1', fields: { title: 'Paint the fence', state: 'active', start: '2026-10-01', end: '2027-01-31' } },
  { type: 'task', fields: { kind: 'inbox', title: 'Call the bank' } },
  { type: 'task', fields: { kind: 'inbox', title: 'Fix the gate', estimate_min: 120 } },
];

const nav = (page: Page) => page.getByRole('navigation', { name: 'Main' });
const card = (page: Page) => page.getByRole('dialog', { name: 'Process Inbox' });

async function processInbox(page: Page, phone: boolean) {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.clock.install({ time: NOW });
  await openSeeded(page, records);
  await nav(page).getByRole('button', { name: phone ? 'Inbox, 2 to sort' : 'Inbox' }).click();
  await pane(page, 'Inbox').getByRole('button', { name: 'Process 2 items' }).click();
  await expect(card(page).getByRole('heading', { name: 'Call the bank', level: 1 })).toBeVisible();
  return errors;
}

test('processes an item to next week, then plans next week and finds it already picked', async ({ page }, info) => {
  test.setTimeout(90_000);
  const phone = info.project.name === 'phone';
  const errors = await processInbox(page, phone);
  const next = card(page).getByRole('button', { name: 'Add to next week' });
  if (phone) await expectTapTarget(next);
  await next.click();
  await expect(next).toHaveAttribute('aria-pressed', 'true');
  await expect(card(page).getByRole('button', { name: 'Add to this week' })).toHaveAttribute('aria-pressed', 'false');
  await processTo(page, phone, 'Paint the fence');
  await expect(page.locator('.toast')).toContainText('Added Call the bank to Paint the fence and to next week.');
  // The next card starts with neither on.
  await expect(card(page).getByRole('heading', { name: 'Fix the gate', level: 1 })).toBeVisible();
  await expect(next).toHaveAttribute('aria-pressed', 'false');
  if (phone) await card(page).getByRole('button', { name: 'Exit' }).click();
  else {
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
  }
  await expect(card(page)).toHaveCount(0);

  // Next week's planning: from the Plan tab's Next week card on phone, from Week's next week on desktop.
  if (phone) {
    await nav(page).getByRole('button', { name: 'Plan' }).click();
    await page.getByRole('region', { name: 'Next week' }).getByRole('button', { name: /^Plan next week|^Start planning/ }).click();
  } else {
    await nav(page).getByRole('button', { name: 'Week' }).click();
    await page.getByRole('button', { name: 'Next week' }).first().click();
    await page.getByRole('button', { name: /^Plan next week|^Start planning/ }).first().click();
  }
  const steps = page.getByRole('navigation', { name: 'Planning steps' });
  await expect(steps).toBeVisible();
  await steps.getByRole('button', { name: /Pick/ }).click();
  await expect(page.getByRole('heading', { name: /^Pick tasks/ })).toBeVisible();
  // Already in the week being planned, with its hour: its time button says so, and offers no Add.
  await expect(page.getByRole('button', { name: /^1h this week: Call the bank/ })).toBeVisible();
  await expect(page.getByRole('button', { name: /^Add .*to this week: Call the bank/ })).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('Option+N chooses Next week from the place field, types nothing there, and says what it chose', async ({ page }, info) => {
  test.skip(info.project.name === 'phone', 'Keys are for the desktop card.');
  const errors = await processInbox(page, false);
  const field = page.getByRole('combobox', { name: 'Where it goes' });
  await expect(field).toBeFocused();
  await page.keyboard.press('Alt+KeyN');
  await expect(card(page).getByRole('button', { name: 'Add to next week' })).toHaveAttribute('aria-pressed', 'true');
  await expect(card(page).locator('.pxweeksaid')).toHaveText('Next week');
  await expect(field).toHaveValue('');
  await page.keyboard.press('Alt+KeyW');
  await expect(card(page).getByRole('button', { name: 'Add to this week' })).toHaveAttribute('aria-pressed', 'true');
  await expect(card(page).getByRole('button', { name: 'Add to next week' })).toHaveAttribute('aria-pressed', 'false');
  await expect(card(page).locator('.pxweeksaid')).toHaveText('This week');
  await page.keyboard.press('Alt+KeyW');
  await expect(card(page).locator('.pxweeksaid')).toHaveText('No week');
  await expect(field).toHaveValue('');
  expect(errors).toEqual([]);
});
