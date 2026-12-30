// First-run setup, for the specs that start where a new person does and are about something after it.

import { expect } from './platform';
import type { Page } from '@playwright/test';

/** Past setup with nothing typed: signed out, to Today, or to Plan to set up goals. */
export async function pastSetup(page: Page, goals = false) {
  await page.getByRole('button', { name: 'Skip', exact: true }).click();
  await pastHours(page);
  await page.getByRole('button', { name: goals ? 'Set up goals myself' : 'Skip', exact: true }).click();
  await expect(page.getByRole('navigation', { name: 'Main' })).toBeVisible();
}

/** Past Calendar and hours as it stands. */
export async function pastHours(page: Page) {
  await expect(page.getByRole('heading', { name: 'Calendar and hours' })).toBeVisible();
  await page.getByRole('button', { name: 'Continue' }).click();
}
