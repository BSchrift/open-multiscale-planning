// A task's day and its deadline, apart: Capture takes both, with a start time, and places the block on the day; a task
// due weeks away waits in the week it was added to, and moving or taking off its day leaves the deadline. Choose a time
// opens on the day chosen beside it.

import { expect, test } from './platform';
import type { Page } from '@playwright/test';
import { dayBox, openSeeded, pane, readRecord, textSize } from './seed';
import type { Seed } from './seed';
import { waitingSheet } from './today';

test.use({ timezoneId: 'America/Chicago' });

const NOW = new Date('2026-11-02T20:00:00Z'); // Monday 2pm in Chicago.
const DUE = { schedule: { type: 'once', from: '2026-11-20', to: null }, next_due: '2026-11-20', deadline: true };
const records: Seed[] = [
  { type: 'week_plan', id: 'week:2026-11-02', fields: { week_start: '2026-11-02', finished_at: '2026-11-02T14:00:00Z' } },
  { type: 'task', id: 'tax', fields: { kind: 'one_off', title: 'File the tax return', estimate_min: 60, ...DUE } },
  { type: 'week_pick', id: 'pick:2026-11-02:tax', fields: { week_start: '2026-11-02', task_id: 'tax', minutes: 60 } },
];

async function open(page: Page) {
  await page.clock.install({ time: NOW });
  await openSeeded(page, records);
}
const unscheduled = (page: Page, phone: boolean) => (phone ? waitingSheet(page) : Promise.resolve(page.getByRole('region', { name: 'Unscheduled' })));

test('Capture takes a day, a start and a deadline together, and places the block on the day', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  await open(page);
  await (phone ? page.getByRole('button', { name: 'Capture a task' }) : page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: /Capture/ })).click();
  const sheet = page.getByRole('dialog', { name: 'Capture' });
  await sheet.getByRole('combobox', { name: /^Capture to/ }).fill('Renew the passport');
  await sheet.getByRole('button', { name: 'Add day', exact: true }).click();
  await sheet.getByLabel('Day', { exact: true }).fill('2026-11-04');
  await sheet.getByRole('button', { name: 'Add time', exact: true }).click();
  await sheet.getByLabel('Starts at', { exact: true }).fill('10:00');
  await sheet.getByRole('button', { name: 'Add deadline', exact: true }).click();
  const deadline = sheet.getByLabel('Deadline', { exact: true });
  await expect(phone ? deadline : dayBox(sheet, 'Deadline')).toBeFocused();
  await deadline.fill('2026-11-13');
  await expect(dayBox(sheet, 'Deadline')).toHaveText('Fri Nov 13');
  await expect(sheet.getByText('Wed Nov 4, 10am to 10:30am, due Fri Nov 13', { exact: true })).toBeVisible();
  if (phone) {
    await textSize(page, 53);
    await deadline.scrollIntoViewIfNeeded();
    expect(await sheet.evaluate((e) => [e, ...e.querySelectorAll('*')].every((x) => getComputedStyle(x).overflowX !== 'auto' || x.scrollWidth <= x.clientWidth + 1)), 'Capture scrolls sideways').toBe(true);
    await textSize(page, 17);
  }
  await sheet.getByRole('button', { name: 'Save to Inbox', exact: true }).click();
  await expect(page.locator('.toast')).toContainText('Saved to Inbox, Wed Nov 4, 10am to 10:30am, due Fri Nov 13');
  await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: /^Inbox/ }).click();
  await pane(page, 'Inbox').getByRole('button', { name: 'Renew the passport', exact: true }).click();
  const popup = page.locator('.sheet.taskpop');
  await expect(popup.getByLabel('Deadline', { exact: true })).toHaveValue('2026-11-13');
});

test('a task due weeks away waits in the week it was added to, and takes a day without its deadline moving, with Undo', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  await open(page);
  const list = await unscheduled(page, phone);
  const row = list.getByRole('listitem').filter({ hasText: 'File the tax return' });
  await expect(row).toContainText('Due Nov 20');
  const menu = page.getByRole('dialog', { name: 'Day for File the tax return' });
  const planned = async () => readRecord(page, 'task', 'tax');

  await row.getByRole('button', { name: /^Add day/ }).click();
  await expect(menu).toContainText('Due Nov 20');
  await menu.getByRole('radio', { name: 'Thursday, November 5' }).click();
  await menu.getByRole('button', { name: 'Add to Thursday' }).click();
  await expect.poll(planned).toMatchObject({ ...DUE, planned_for: { from: '2026-11-05' } });

  await expect(row).toHaveCount(0);
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect.poll(planned).toMatchObject({ ...DUE, planned_for: null });
  await expect(row).toBeVisible();
});

test('Choose a time opens on the day chosen beside it', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  await open(page);
  const list = await unscheduled(page, phone);
  await list.getByRole('button', { name: /^Add day or time: File the tax return$/ }).click();
  const menu = page.getByRole('dialog', { name: 'Day for File the tax return' });
  await menu.getByRole('radio', { name: 'Friday, November 6' }).click();
  await menu.getByRole('button', { name: 'Choose a time' }).click();
  if (phone) await expect(page.getByRole('slider', { name: /^Time for File the tax return, being placed/ })).toHaveAttribute('aria-valuetext', /^Fri/);
  else await expect(page.getByRole('group', { name: /^File the tax return, Fri Nov 6, .* Being placed\./ })).toBeVisible();
  await page.getByRole('button', { name: 'Place here' }).click();
  await expect(page.getByText(/^Placed File the tax return, Fri Nov 6, /)).toBeVisible();
});
