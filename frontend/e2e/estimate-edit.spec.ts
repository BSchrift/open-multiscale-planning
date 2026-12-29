// Typing an exact time into a time slider, from its value: in the task popup, saved with Save, and as a weekly aim in
// Pick, where a number on its own is hours. At desktop and phone size; the iPhone app opens its own wheel instead.

import { expect, test } from './platform';
import type { Page } from '@playwright/test';
import { NOW as PICK_NOW, SAMPLE } from './pick-sample';
import { expectTapTarget, go, openSection, openSeeded, startPlanningOnToday } from './seed';
import type { Seed } from './seed';

test.use({ timezoneId: 'America/Chicago' });

const NOW = new Date('2026-11-02T20:00:00Z'); // Monday 2pm

const records: Seed[] = [
  { type: 'objective', id: 'g1', fields: { title: 'Write the quarterly report', state: 'active' } },
  { type: 'project', id: 'p1', fields: { objective_id: 'g1', title: 'Report', state: 'active', start: '2026-10-01', end: '2026-12-15' } },
  { type: 'milestone', id: 'm1', fields: { project_id: 'p1', title: 'Drafts', due: '2026-11-20' } },
  { type: 'task', id: 't1', fields: { kind: 'project', project_id: 'p1', milestone_id: 'm1', title: 'Draft the summary', estimate_min: 120 } },
];

async function openPopup(page: Page, phone: boolean) {
  await go(page, 'Goals');
  await page.getByRole('button', { name: /^Write the quarterly report/ }).click();
  await page.getByRole('button', { name: /^Report/ }).click();
  if (phone) await expect(page.getByRole('heading', { level: 1, name: 'Report' })).toBeVisible();
  await page.getByRole('button', { name: /^Edit task Draft the summary/ }).click();
  return page.locator('.sheet.taskpop[aria-label="Draft the summary"]');
}

test('types 5h 20m in the task popup, where an error and the field move nothing, and Save keeps it', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.clock.install({ time: NOW });
  await openSeeded(page, records);
  let popup = await openPopup(page, phone);
  await openSection(popup, 'When');
  // Measured once the popup has finished coming in.
  await popup.evaluate((e) => Promise.all(e.getAnimations({ subtree: true }).map((a) => a.finished)));
  const value = popup.getByRole('button', { name: '2h, edit time estimate' });
  if (phone) await expectTapTarget(value);
  const belongs = popup.getByRole('button', { name: /^Where, / });
  const before = { value: await value.boundingBox(), belongs: await belongs.boundingBox() };

  await value.click();
  const field = popup.getByRole('textbox', { name: 'Time estimate' });
  await expect(field).toBeFocused();
  await expect(field).toHaveValue('2h');
  // The field takes the value's place, the same size, so opening it moves nothing.
  expect(await field.boundingBox()).toEqual(before.value);
  await field.fill('about 5');
  await field.press('Enter');
  await expect(field).toHaveAttribute('aria-invalid', 'true');
  await expect(popup.getByRole('alert')).toHaveText('Not a time');
  expect(await belongs.boundingBox(), 'the error lies over the space below').toEqual(before.belongs);

  await field.fill('5h 20m');
  await field.press('Enter');
  await expect(field).toHaveCount(0);
  await expect(popup).toBeVisible();
  const slider = popup.getByRole('slider', { name: 'Time estimate' });
  await expect(slider).toBeFocused();
  await expect(slider).toHaveAttribute('aria-valuetext', '5h 20m');
  await popup.getByRole('button', { name: 'Save' }).click();
  await expect(popup).toHaveCount(0);

  await page.getByRole('button', { name: /^Edit task Draft the summary/ }).click();
  popup = page.locator('.sheet.taskpop[aria-label="Draft the summary"]');
  await expect(popup.getByRole('button', { name: 'When, No day, 5h 20m' })).toBeVisible();
  expect(errors).toEqual([]);
});

test('types 20 as a weekly aim in Pick and gets 20h, with the thumb at the end', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  await page.clock.install({ time: PICK_NOW });
  await openSeeded(page, SAMPLE);
  await startPlanningOnToday(page);
  await page.getByRole('button', { name: 'Continue to picking tasks' }).click();
  await expect(page.getByRole('heading', { name: /^Pick tasks/ })).toBeVisible();
  const openAims = async () => {
    if (phone) {
      await page.getByRole('button', { name: 'More: change aims, select' }).click();
      await page.getByRole('dialog', { name: 'More' }).getByRole('button', { name: 'Change aims for this week' }).click();
    } else await page.getByRole('button', { name: 'Change aims for this week' }).click();
    return page.getByRole('dialog', { name: 'Aims for this week' });
  };
  const aims = await openAims();
  const label = 'Aim for Write the quarterly report this week';
  await aims.getByRole('button', { name: `4h, edit ${label.charAt(0).toLowerCase()}${label.slice(1)}` }).click();
  await aims.getByRole('textbox', { name: label }).fill('20');
  await page.keyboard.press('Enter');
  await expect(aims).toBeVisible();
  const slider = aims.getByRole('slider', { name: label });
  await expect(slider).toHaveAttribute('aria-valuetext', '20h');
  await expect(slider).toHaveValue(await slider.getAttribute('max') as string);
  await aims.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('Changed the aims for this week.')).toBeVisible();
  if (phone) return;
  // This week's card shows the new aim, and the popover opens on it again.
  await expect(page.getByRole('region', { name: 'Planned' })).toContainText('of 20h');
  const again = await openAims();
  await expect(again.getByRole('slider', { name: label })).toHaveAttribute('aria-valuetext', '20h');
});
