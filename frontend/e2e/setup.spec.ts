import { expect, test } from './platform';
import type { Page } from '@playwright/test';
import { expectTapTarget, pane } from './seed';
import { pastSetup, skipTutorial } from './setup';

// First-run setup beyond the straight path settings.spec.ts and shell.spec.ts take, with its tutorial skipped, which
// tour/ is about. Setup doesn't ask how often to plan: the first stretch planning does.

test.use({ timezoneId: 'America/Chicago' });

const NOW = new Date('2026-11-02T20:00:00Z'); // Monday 2pm.

async function open(page: Page) {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.clock.setFixedTime(NOW);
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Welcome' })).toBeVisible();
  return errors;
}

test('first run counts its steps, Back returns to each, and what was typed is in the Inbox as planning opens', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  const errors = await open(page);
  const counter = page.getByText(/^Step \d of \d$/);
  await expect(counter).toHaveText('Step 1 of 3');
  if (phone) for (const name of ['Sign in', 'Skip']) await expectTapTarget(page.getByRole('button', { name }));
  await page.getByRole('button', { name: 'Skip' }).click();
  await expect(page.getByRole('heading', { name: 'Calendar and hours' })).toBeVisible();
  await skipTutorial(page);
  await expect(counter).toHaveText('Step 2 of 3');
  // Connecting needs a sign-in, so signed out there are the hours alone.
  await expect(page.getByRole('heading', { name: 'Google Calendar' })).toHaveCount(0);
  if (phone) for (const name of ['Back', 'Continue']) await expectTapTarget(page.getByRole('button', { name }));
  await page.getByRole('button', { name: 'Back' }).click();
  await expect(page.getByRole('heading', { name: 'Welcome' })).toBeFocused();
  await page.getByRole('button', { name: 'Skip' }).click();
  await expect(page.getByRole('heading', { name: 'Calendar and hours' })).toBeFocused();
  await page.getByRole('button', { name: 'Continue' }).click();

  await expect(counter).toHaveText('Step 3 of 3');
  const field = page.getByRole('textbox', { name: "What's on your mind?" });
  await expect(field).toBeFocused();
  const start = page.getByRole('button', { name: 'Start planning' });
  // Nothing to plan until something's typed.
  await expect(start).toBeDisabled();
  await field.fill('Book the boiler service');
  await page.keyboard.press('Enter');
  await page.getByRole('button', { name: 'Back' }).click();
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page.getByRole('listitem').filter({ hasText: 'Book the boiler service' })).toBeVisible();
  await field.fill('Call the plumber');
  if (phone) for (const name of ['Back', 'Start planning', 'Remove Book the boiler service']) await expectTapTarget(page.getByRole('button', { name }));
  await start.click();

  await expect(page.getByRole('heading', { name: 'Plan the week' }).first()).toBeAttached();
  await expect(page.getByRole('button', { name: 'Process 2 items' })).toBeVisible();
  await page.getByRole('button', { name: 'Save and exit' }).click();
  await expect(page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: phone ? 'Inbox, 2 to sort' : 'Inbox' })).toBeVisible();
  expect(errors).toEqual([]);
});

test('first run sends somebody setting up their own goals to Plan', async ({ page }) => {
  await open(page);
  await pastSetup(page, true);
  await expect(pane(page, 'Plan').getByRole('button', { name: 'Add goal' })).toBeVisible();
});

test('first run picks up at the step it was on after a reload', async ({ page }) => {
  const errors = await open(page);
  await page.getByRole('button', { name: 'Skip' }).click();
  await expect(page.getByRole('heading', { name: 'Calendar and hours' })).toBeVisible();
  // Signing in and connecting leave for the browser, and the app may be closed meanwhile, so the step is kept.
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Calendar and hours' })).toBeVisible();
  await expect(page.getByText('Step 2 of 3')).toBeVisible();
  await skipTutorial(page);
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.getByRole('button', { name: 'Skip' }).click();
  await expect(page.getByRole('navigation', { name: 'Main' })).toBeVisible();
  expect(errors).toEqual([]);
});
