// First-run setup, for the specs that start where a new person does and are about something after it.

import { expect } from './platform';
import type { Page } from '@playwright/test';

/** Skips the tutorial that's up, for good, as somebody does who'd rather look round alone. */
export async function skipTutorial(page: Page) {
  const card = page.locator('.tour[data-state="shown"] .tour-tip');
  await card.getByRole('button', { name: 'Skip tutorial' }).click();
  await expect(card).toHaveAttribute('data-step', 'skip');
  // A press too soon is taken for a second tap on the button that was there.
  await page.waitForTimeout(350);
  await card.getByRole('button', { name: 'Skip it' }).click();
  await expect(page.locator('.tour')).toHaveCount(0);
}

/** Past setup with nothing typed and no tutorial: signed out, to Today, or to Plan to set up goals. */
export async function pastSetup(page: Page, goals = false) {
  await page.getByRole('button', { name: 'Skip', exact: true }).click();
  await pastHours(page);
  await page.getByRole('button', { name: goals ? 'Set up goals myself' : 'Skip', exact: true }).click();
  await expect(page.getByRole('navigation', { name: 'Main' })).toBeVisible();
}

/** Past Calendar and hours as it stands, skipping the tutorial that starts there. */
export async function pastHours(page: Page) {
  await expect(page.getByRole('heading', { name: 'Calendar and hours' })).toBeVisible();
  await skipTutorial(page);
  await page.getByRole('button', { name: 'Continue' }).click();
}
