// The task popup's day, deadline and time of day, for every kind: a one off's day as a deadline, and an Inbox item's
// day with a time range, which it keeps in the Inbox.

import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { expectNoSideways, openSeeded, pane, readRecord, textSize } from './seed';
import type { Seed } from './seed';

test.use({ timezoneId: 'America/Chicago' });

const NOW = new Date('2026-11-02T20:00:00Z'); // Monday 2pm in Chicago.
const records: Seed[] = [
  { type: 'week_plan', id: 'week:2026-11-02', fields: { week_start: '2026-11-02', finished_at: '2026-11-02T14:00:00Z' } },
  { type: 'task', id: 'stamps', fields: { kind: 'one_off', title: 'Buy stamps', estimate_min: 15, schedule: { type: 'once', from: '2026-11-04' }, next_due: '2026-11-04' } },
  { type: 'task', id: 'parcel', fields: { kind: 'inbox', title: 'Pick up the parcel' } },
];
const shots = (name: string) => `${process.env.SHOTS_DIR ?? test.info().outputDir}/${name}.png`;
const popupOf = (page: Page, title: string) => page.locator(`.sheet.taskpop[aria-label="${title}"]`);

async function open(page: Page) {
  await page.clock.install({ time: NOW });
  await openSeeded(page, records);
}

for (const theme of ['light', 'dark'] as const) {
  test(`a one off's day becomes a deadline from its popup, ${theme}`, async ({ page }, info) => {
    await page.emulateMedia({ colorScheme: theme });
    await open(page);
    const nav = page.getByRole('navigation', { name: 'Main' });
    if (info.project.name === 'phone') {
      await nav.getByRole('button', { name: 'More' }).click();
      await page.getByRole('button', { name: /^One offs/ }).click();
    } else await nav.getByRole('button', { name: 'One offs' }).click();
    await pane(page, 'One offs').getByRole('button', { name: 'Buy stamps', exact: true }).click();
    const popup = popupOf(page, 'Buy stamps');
    await expect(popup.getByLabel('Day (optional)')).toHaveValue('2026-11-04');
    await popup.getByRole('switch', { name: 'Deadline' }).click();
    await popup.getByRole('switch', { name: 'Deadline' }).scrollIntoViewIfNeeded();
    await page.screenshot({ path: shots(`popup-deadline-${info.project.name}-${theme}`) });
    await popup.getByRole('button', { name: 'Save' }).click();
    await expect(page.getByText('Saved Buy stamps.')).toBeVisible();
    await expect.poll(async () => (await readRecord(page, 'task', 'stamps'))?.deadline).toBe(true);
  });
}

test("an Inbox item takes a day and a time range, and stays in the Inbox", async ({ page }, info) => {
  await open(page);
  await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: /^Inbox/ }).click();
  await pane(page, 'Inbox').getByRole('button', { name: 'Pick up the parcel', exact: true }).click();
  const popup = popupOf(page, 'Pick up the parcel');
  await popup.getByLabel('Day (optional)').fill('2026-11-02');
  await popup.getByLabel('Time of day').selectOption('between');
  await expect(popup.getByRole('switch', { name: 'Deadline' })).toHaveCount(0);
  await popup.getByLabel('Start time').fill('15:00');
  await popup.getByLabel('End time').fill('17:00');
  await popup.getByLabel('End time').scrollIntoViewIfNeeded();
  await page.screenshot({ path: shots(`popup-between-${info.project.name}-light`) });
  if (info.project.name === 'phone') {
    await textSize(page, 53);
    await popup.getByLabel('End time').scrollIntoViewIfNeeded();
    await expectNoSideways(popup);
    await page.screenshot({ path: shots('popup-between-phone-largest-text-light') });
  }
  await popup.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('Saved Pick up the parcel.')).toBeVisible();
  await expect(pane(page, 'Inbox').getByRole('button', { name: 'Pick up the parcel', exact: true })).toBeVisible();
  await expect.poll(async () => readRecord(page, 'task', 'parcel')).toMatchObject({ kind: 'inbox', next_due: '2026-11-02', between_from: 900, between_to: 1020 });
});
