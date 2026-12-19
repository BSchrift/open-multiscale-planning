import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { addDetail, openProject, processTo } from './journeys/journey';
import { openSeeded, startPlanningOnToday } from './seed';
import type { Seed } from './seed';

// The owner's report: a link added to a task while planning had nowhere to be seen or opened afterwards. A link added on
// Process's card goes with the task, so its popup, wherever it opens, lists the link and opens it outside the app.

test.use({ timezoneId: 'America/Chicago' });

const NOW = new Date('2026-11-02T20:00:00Z'); // Monday 2pm, this week not yet planned.

const records: Seed[] = [
  { type: 'objective', id: 'g1', fields: { title: 'Keep the house', state: 'active' } },
  { type: 'project', id: 'p1', fields: { objective_id: 'g1', title: 'Paint the fence', state: 'active', start: '2026-10-01', end: '2027-01-31' } },
  { type: 'milestone', id: 'm1', fields: { project_id: 'p1', title: 'First coat', due: '2026-11-20' } },
  { type: 'task', id: 'i1', fields: { kind: 'inbox', title: 'Call the bank' } },
];

const card = (page: Page) => page.getByRole('dialog', { name: 'Process Inbox' });

/** The task's popup lists the link, and a tap opens its address in the browser, outside the app. */
async function expectLink(page: Page, shot?: string) {
  const popup = page.getByRole('dialog', { name: 'Call the bank' });
  const link = popup.getByRole('link', { name: 'Loan rates' });
  await expect(link).toBeInViewport();
  await expect(link).toHaveAttribute('href', 'https://bank.example.com/loans');
  await expect(link).toHaveAttribute('target', '_blank');
  if (shot) await page.screenshot({ path: shot, animations: 'disabled' });
  // The address is answered here, so the test reaches no real site.
  await page.context().route('https://bank.example.com/**', (route) => route.fulfill({ body: 'Loan rates' }));
  const opened = page.waitForEvent('popup');
  await link.click();
  const tab = await opened;
  await tab.waitForLoadState();
  expect(tab.url()).toBe('https://bank.example.com/loans');
  await tab.close();
}

test('a link added in Process while planning shows in the task’s popup and opens outside the app', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.clock.install({ time: NOW });
  await openSeeded(page, records);

  // Planning opens on the Inbox, and its Process card adds the link, then files the item under the project.
  await startPlanningOnToday(page);
  await page.getByRole('button', { name: 'Process 1 item' }).click();
  await addDetail(page, 'Link');
  const links = page.getByRole('dialog', { name: 'Links and photos' });
  await links.getByRole('textbox', { name: 'Address' }).fill('https://bank.example.com/loans');
  await links.getByRole('textbox', { name: 'Name (optional)' }).fill('Loan rates');
  await links.getByRole('textbox', { name: 'Name (optional)' }).press('Enter');
  await expect(links.getByRole('link', { name: 'Loan rates' })).toBeVisible();
  await links.getByRole('button', { name: 'Close' }).click();
  await processTo(page, phone, 'Paint the fence');
  await expect(page.locator('.toast')).toContainText('Added Call the bank to Paint the fence');
  await expect(card(page)).toHaveCount(0);

  // Still planning, the last item filed moves on to Pick, which opens the task's popup, which lists the link and opens
  // it in the browser.
  await expect(page.getByRole('heading', { name: /^Pick tasks/ })).toBeFocused();
  // With no aim and nothing that needs you, the fence is under Other projects, and opens in place.
  await page.getByRole('button', { name: 'Show Paint the fence, 1 task', exact: true }).click();
  await page.getByRole('button', { name: 'Edit task Call the bank', exact: true }).click();
  await expectLink(page, info.outputPath(`popup-link-${info.project.name}.png`));
  await page.getByRole('dialog', { name: 'Call the bank' }).getByRole('button', { name: 'Cancel' }).click();

  // And after planning, so does the project's page.
  await page.getByRole('button', { name: 'Save and exit' }).click();
  const project = await openProject(page, phone, 'Keep the house', 'Paint the fence');
  await project.getByRole('button', { name: /^Edit task Call the bank,/ }).click();
  await expectLink(page);
  expect(errors).toEqual([]);
});

test('desktop: the Now card lists the task’s links, each opening outside the app', async ({ page }, info) => {
  test.skip(info.project.name === 'phone', "the phone's block on the day leaves its details to its popup");
  await page.clock.install({ time: NOW });
  await openSeeded(page, [
    { type: 'week_plan', id: 'week:2026-11-02', fields: { week_start: '2026-11-02', finished_at: '2026-11-02T14:00:00Z' } },
    { type: 'task', id: 'o1', fields: { kind: 'one_off', title: 'Call the bank', estimate_min: 60 } },
    { type: 'attachment', id: 'a1', fields: { task_id: 'o1', kind: 'link', name: 'Loan rates', url: 'https://bank.example.com/loans' } },
    // 1:30pm to 2:30pm in Chicago, under way.
    { type: 'time_block', id: 'b1', fields: { task_id: 'o1', start: '2026-11-02T19:30:00Z', end: '2026-11-02T20:30:00Z', tz: 'America/Chicago' } },
  ]);
  const now = page.getByRole('region', { name: 'Current block' });
  const link = now.getByRole('link', { name: 'Loan rates' });
  await expect(link).toHaveAttribute('href', 'https://bank.example.com/loans');
  await page.screenshot({ path: info.outputPath('now-card-link-desktop.png'), animations: 'disabled' });
  await page.context().route('https://bank.example.com/**', (route) => route.fulfill({ body: 'Loan rates' }));
  const opened = page.waitForEvent('popup');
  await link.click();
  const tab = await opened;
  await tab.waitForLoadState();
  expect(tab.url()).toBe('https://bank.example.com/loans');
});
