import { expect, test } from './platform';
import type { Page } from '@playwright/test';
import { expectTapTarget, openSeeded, pane, readRecord, sayDelete, textSize } from './seed';
import type { Seed } from './seed';

// Settings › Tags: rename with Undo, merge, delete, and a picked colour, which shows on the Inbox's rows. A section after
// Keyboard on desktop; a Tags row in Settings opening its own page on phone.

test.use({ timezoneId: 'America/Chicago' });

const NOW = new Date('2026-11-02T20:00:00Z'); // Monday 2pm.

const inbox = (id: string, title: string, fields: Record<string, unknown> = {}): Seed => ({ type: 'task', id, fields: { kind: 'inbox', title, ...fields } });
const records: Seed[] = [
  inbox('i1', 'Book the car service', { tags: ['errands', 'calls'] }),
  inbox('i2', 'Pick up the dry cleaning', { tags: ['errand'] }),
  inbox('i3', 'Drop off the donations', { tags: ['errands', 'town'] }),
  inbox('i4', 'Post office', { tags: ['town'] }),
  { type: 'memo', id: 'note:n1', fields: { title: 'Gift ideas', saved_on: '2026-11-01', tags: ['errands'] } },
];

const nav = (page: Page) => page.getByRole('navigation', { name: 'Main' });
const settings = (page: Page) => pane(page, 'Settings');

async function open(page: Page, phone: boolean) {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.clock.setFixedTime(NOW);
  await openSeeded(page, records);
  if (phone) {
    await nav(page).getByRole('button', { name: 'More' }).click();
    await pane(page, 'More').getByRole('button', { name: /^Settings/ }).click();
    await settings(page).getByRole('button', { name: 'Tags', exact: true }).click();
    await expect(settings(page).getByRole('heading', { name: 'Tags', level: 1 })).toBeFocused();
  } else {
    await nav(page).getByRole('button', { name: 'Settings' }).click();
    await expect(settings(page).getByRole('region', { name: 'Tags' })).toBeVisible();
  }
  await expect(settings(page).locator('.tagsetrow')).toHaveCount(4);
  return errors;
}

test('renames a tag, then Undo; merges one into another; deletes one, then Undo', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  const errors = await open(page, phone);
  await expect(settings(page).locator('.tagsetrow .tagpill')).toHaveText(['#calls', '#errand', '#errands', '#town']);
  await expect(settings(page).locator('.tagsetcount')).toHaveText(['1 task', '1 task', '2 tasks, 1 note', '2 tasks']);
  if (phone) await expectTapTarget(settings(page).getByRole('button', { name: 'Rename tag town' }));

  // Rename, in place, and Undo.
  await settings(page).getByRole('button', { name: 'Rename tag town' }).click();
  const field = settings(page).getByRole('textbox', { name: 'Rename tag town' });
  await expect(field).toBeFocused();
  await field.fill('city');
  await field.press('Enter');
  await expect(page.getByText('Renamed #town to #city.')).toBeVisible();
  await expect(settings(page).getByRole('button', { name: 'Rename tag city' })).toBeFocused();
  await expect.poll(async () => (await readRecord(page, 'task', 'i4'))?.tags).toEqual(['city']);
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(settings(page).getByRole('button', { name: 'Rename tag town' })).toBeVisible();
  await expect.poll(async () => (await readRecord(page, 'task', 'i4'))?.tags).toEqual(['town']);

  // A rename to a name already used asks first, then merges.
  await settings(page).getByRole('button', { name: 'Rename tag errand', exact: true }).click();
  await settings(page).getByRole('textbox', { name: 'Rename tag errand' }).press('End');
  await page.keyboard.type('s');
  await page.keyboard.press('Enter');
  await expect(settings(page).getByText("#errands is already a tag, on 2 tasks and 1 note. Put #errand's 1 task with them? #errand goes.")).toBeVisible();
  await settings(page).getByRole('button', { name: 'Merge into #errands' }).click();
  await expect(page.getByText('Merged #errand into #errands.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Undo' })).toBeFocused();
  await expect(settings(page).locator('.tagsetcount')).toHaveText(['1 task', '3 tasks, 1 note', '2 tasks']);
  await expect.poll(async () => (await readRecord(page, 'task', 'i2'))?.tags).toEqual(['errands']);

  // Delete asks first; Undo brings it back.
  await settings(page).getByRole('button', { name: 'Delete tag town' }).click();
  await sayDelete(page, '#town');
  await expect(page.getByText('Deleted #town from 2 tasks.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Undo' })).toBeFocused();
  await expect.poll(async () => (await readRecord(page, 'task', 'i3'))?.tags).toEqual(['errands']);
  // Pressed a moment after focus moved there: Undo ignores a second press of the key that deleted it, made at once.
  await page.clock.setFixedTime(NOW.getTime() + 600);
  await page.keyboard.press('Enter');
  await expect(settings(page).getByRole('button', { name: 'Rename tag town' })).toBeFocused();
  await expect.poll(async () => (await readRecord(page, 'task', 'i3'))?.tags).toEqual(['errands', 'town']);
  expect(errors).toEqual([]);
});

test("picks a tag's colour from its Colour menu, and the Inbox's pills take it", async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  const errors = await open(page, phone);
  const button = settings(page).getByRole('button', { name: 'Yellow, colour for tag errands' });
  await button.click();
  if (phone) {
    const sheet = page.getByRole('dialog', { name: 'Colour' });
    await expectTapTarget(sheet.getByRole('menuitemradio', { name: 'Teal' }));
    await sheet.getByRole('menuitemradio', { name: 'Teal' }).click();
    await expect(sheet).toHaveCount(0);
  } else {
    const menu = page.getByRole('menu', { name: 'Colour' });
    await expect(menu.getByRole('menuitemradio', { name: 'Yellow' })).toBeFocused();
    await page.keyboard.press('t');
    await page.keyboard.press('Enter');
    await expect(menu).toHaveCount(0);
  }
  await expect(settings(page).getByRole('button', { name: 'Teal, colour for tag errands' })).toBeFocused();
  await expect.poll(async () => (await readRecord(page, 'settings', 'settings'))?.tag_colours).toEqual({ errands: 'teal' });

  await nav(page).getByRole('button', { name: phone ? 'Inbox, 4 to sort' : 'Inbox' }).click();
  await expect(pane(page, 'Inbox').locator('.inboxrow').filter({ hasText: 'Book the car service' }).locator('.tagpill').first()).toHaveClass(/tag-teal/);
  expect(errors).toEqual([]);
});

test('phone, at the largest text: each row keeps its pill and count whole, its buttons on a line under them', async ({ page }, info) => {
  test.skip(info.project.name !== 'phone', 'The accessibility text sizes are the iPhone’s.');
  const errors = await open(page, true);
  await textSize(page, 53);
  const row = settings(page).locator('.tagsetrow').filter({ hasText: '#errands' });
  const pill = await row.locator('.tagpill').boundingBox();
  const colour = await row.getByRole('button', { name: /colour for tag errands/ }).boundingBox();
  expect(colour!.y).toBeGreaterThanOrEqual(pill!.y + pill!.height);
  const bin = row.getByRole('button', { name: 'Delete tag errands' });
  await expectTapTarget(bin);
  // The buttons follow the colour's name on that line, inside the card.
  const binBox = await bin.boundingBox();
  expect(binBox!.y).toBeGreaterThanOrEqual(pill!.y + pill!.height);
  expect(binBox!.x + binBox!.width).toBeLessThanOrEqual(390);
  // Nothing runs off the side.
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  expect(errors).toEqual([]);
});
