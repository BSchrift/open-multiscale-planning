// Adding to next week from Process, Capture, and in Pick to the week after the one planned, named by its dates: the same
// week pick dated a week later, so that week's planning opens with the task already picked. At desktop and phone size.

import { expect, test } from './platform';
import type { Page } from '@playwright/test';
import { processTo } from './journeys/journey';
import { NOW as PICK_NOW, SAMPLE } from './pick-sample';
import { expectTapTarget, openSeeded, pane, startPlanningOnToday } from './seed';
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
  if (phone) await card(page).getByRole('button', { name: 'Close', exact: true }).click();
  else {
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
  }
  await expect(card(page)).toHaveCount(0);

  // Next week's planning: from Today's menu on phone, from Week's next week on desktop.
  if (phone) {
    await nav(page).getByRole('button', { name: 'Today' }).click();
    await page.getByRole('button', { name: 'View and week' }).click();
    await page.getByRole('menuitem', { name: 'Plan next week' }).click();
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

test('Option+N chooses Next week from the place field, leaves focus there, and says what it chose', async ({ page }, info) => {
  test.skip(info.project.name === 'phone', 'Keys are for the desktop card.');
  const errors = await processInbox(page, false);
  const field = card(page).getByRole('button', { name: 'Where it goes, Choose a place' });
  await expect(field).toBeFocused();
  await page.keyboard.press('Alt+KeyN');
  await expect(card(page).getByRole('button', { name: 'Add to next week' })).toHaveAttribute('aria-pressed', 'true');
  await expect(card(page).locator('.pxweeksaid')).toHaveText('Next week');
  await expect(field).toBeFocused();
  await page.keyboard.press('Alt+KeyW');
  await expect(card(page).getByRole('button', { name: 'Add to this week' })).toHaveAttribute('aria-pressed', 'true');
  await expect(card(page).getByRole('button', { name: 'Add to next week' })).toHaveAttribute('aria-pressed', 'false');
  await expect(card(page).locator('.pxweeksaid')).toHaveText('This week');
  await page.keyboard.press('Alt+KeyW');
  await expect(card(page).locator('.pxweeksaid')).toHaveText('No week');
  await expect(field).toBeFocused();
  expect(errors).toEqual([]);
});

test("in Pick, a task's time popover moves it to the week after, and Select adds tasks to it, on the same pill line", async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.clock.install({ time: PICK_NOW });
  await openSeeded(page, SAMPLE);
  await startPlanningOnToday(page);
  await page.getByRole('button', { name: 'Continue to picking tasks' }).click();
  await expect(page.getByRole('heading', { name: /^Pick tasks/ })).toBeVisible();
  const toast = page.locator('.toast');

  await page.getByRole('button', { name: /^(?!Add).* this week: Collect the sources$/ }).click();
  const pop = page.getByRole('dialog', { name: 'Collect the sources' });
  const weeks = pop.getByRole('group', { name: 'Add to a week' });
  await expect(weeks.getByRole('button', { name: 'Add to Nov 16 to 22' })).toHaveAttribute('aria-pressed', 'true');
  const next = weeks.getByRole('button', { name: 'Add to Nov 23 to 29' });
  if (phone) await expectTapTarget(next);
  await next.click();
  await expect(pop).toHaveCount(0);
  await expect(toast).toContainText('Moved Collect the sources to Nov 23 to 29.');
  await expect(page.getByRole('button', { name: /^Add .*to this week: Collect the sources$/ })).toBeVisible();
  await toast.getByRole('button', { name: 'Undo' }).click();
  await expect(page.getByRole('button', { name: /^(?!Add).* this week: Collect the sources$/ })).toBeVisible();

  if (phone) {
    await page.getByRole('button', { name: 'More: change aims, select' }).click();
    await page.getByRole('dialog', { name: 'More' }).getByRole('button', { name: 'Select', exact: true }).click();
  } else await page.getByRole('button', { name: 'Select', exact: true }).click();
  await page.getByRole('checkbox', { name: /^Select Interview the finance team/ }).click();
  const bar = page.getByRole('region', { name: 'Selected tasks' });
  const after = bar.getByRole('button', { name: 'Add to Nov 23 to 29' });
  if (phone) await expectTapTarget(after);
  await after.click();
  await bar.getByRole('button', { name: 'Add 1 task to Nov 23 to 29' }).click();
  await expect(toast).toContainText('Added Interview the finance team to Nov 23 to 29, 1h.');
  // Still not in the week planned.
  await expect(page.getByRole('button', { name: /^Add .*to this week: Interview the finance team/ })).toBeVisible();
  expect(errors).toEqual([]);
});

test("Capture's Add details offers the weeks once Send to is One offs, and the task waits in next week", async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.clock.install({ time: NOW });
  await openSeeded(page, records);
  await (phone ? page.getByRole('button', { name: 'Capture a task' }) : nav(page).getByRole('button', { name: /Capture/ })).click();
  const capture = page.getByRole('dialog', { name: 'Capture' });
  await capture.getByRole('combobox', { name: /^Capture to/ }).fill('Return the library books');
  await capture.getByRole('button', { name: 'Add details' }).click();
  await expect(capture.getByRole('group', { name: 'Add to a week' })).toHaveCount(0);
  await capture.getByLabel('Send to').selectOption({ label: 'One offs' });
  const next = capture.getByRole('button', { name: 'Add to next week' });
  if (phone) await expectTapTarget(next);
  await next.click();
  await expect(next).toHaveAttribute('aria-pressed', 'true');
  if (phone) await capture.getByRole('button', { name: 'Save' }).click();
  else {
    await expect(capture.getByText('Saves to One offs, next week')).toBeVisible();
    await capture.getByRole('combobox', { name: 'Capture to One offs' }).press('Enter');
  }
  await expect(phone ? page.locator('.toast') : capture.getByRole('status')).toContainText('Saved to One offs, next week');
  await expect(capture).toHaveCount(0);

  // Waiting in next week to be scheduled, not in this one.
  if (!phone) {
    await nav(page).getByRole('button', { name: 'Week' }).click();
    await expect(page.getByRole('region', { name: 'To schedule' }).getByRole('button', { name: /^Return the library books/ })).toHaveCount(0);
    await page.getByRole('button', { name: 'Next week' }).first().click();
    await expect(page.getByRole('region', { name: 'To schedule' }).getByRole('button', { name: /^Return the library books/ })).toBeVisible();
  }
  expect(errors).toEqual([]);
});
