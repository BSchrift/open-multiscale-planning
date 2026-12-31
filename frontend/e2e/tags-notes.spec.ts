import { expect, test } from './platform';
import type { Page } from '@playwright/test';
import { openSeeded, pane, readRecord, textSize } from './seed';
import type { Seed } from './seed';

// Tags in Notes: pills on the rows, the tag filter's slot, a search that reads #word as a tag, and a tag added in the
// note popup and saved with Save.

test.use({ timezoneId: 'America/Chicago' });

const NOW = new Date('2026-11-02T20:00:00Z'); // Monday 2pm.

const note = (id: string, title: string, fields: Record<string, unknown> = {}): Seed => ({ type: 'memo', id, fields: { title, ...fields } });
const records: Seed[] = [
  note('note:n1', 'Gift ideas for Mum', { body: 'A scarf, or the blue teapot.', saved_on: '2026-10-28', tags: ['gifts', 'family'] }),
  note('note:n2', 'Wine for the party', { saved_on: '2026-11-02', tags: ['gifts'] }),
  note('note:n3', 'Mum’s new address', { saved_on: '2026-10-12', tags: ['family', 'home', 'admin'] }),
  note('note:n4', 'Bike tyres', { body: '700x28c, 85 psi', saved_on: '2026-09-01' }),
];

const nav = (page: Page) => page.getByRole('navigation', { name: 'Main' });
const notes = (page: Page) => pane(page, 'Notes');
const rows = (page: Page) => notes(page).locator('.nrow');
const popup = (page: Page) => page.getByRole('dialog', { name: /^Note: / });

async function open(page: Page, phone: boolean) {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.clock.install({ time: NOW });
  await openSeeded(page, records);
  if (phone) {
    await nav(page).getByRole('button', { name: 'More' }).click();
    await page.getByRole('button', { name: /^Notes/ }).click();
  } else {
    await nav(page).getByRole('button', { name: 'Notes' }).click();
  }
  await expect(rows(page)).toHaveCount(4);
  return errors;
}

/** Shows only one tag from the slot's picker: a popover on desktop, the Tags sheet on phone. */
async function showOnly(page: Page, phone: boolean, option: string) {
  await notes(page).getByRole('button', { name: /^Filter by tag, showing/ }).click();
  const picker = page.getByRole('dialog', { name: phone ? 'Tags' : 'Show only a tag' });
  await picker.getByRole('option', { name: option }).click();
  if (phone) await picker.getByRole('button', { name: 'Close' }).click();
  else await page.keyboard.press('Escape');
  await expect(picker).toHaveCount(0);
}

test('Notes shows only #gifts, a search for #family finds those, and a tag added in the popup saves with Save', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  const errors = await open(page, phone);
  const gifts = rows(page).filter({ hasText: 'Gift ideas for Mum' });
  await expect(gifts.locator('.nmeta')).toContainText('Saved Oct 28 ·');
  await expect(gifts.locator('.tagpill')).toHaveText(['#gifts', '#family']);

  await showOnly(page, phone, '#gifts, 2 here');
  await expect(rows(page)).toHaveCount(2);
  await expect(notes(page).getByText('2 of 4', { exact: true })).toBeVisible();
  await expect(gifts.locator('.tagpill')).toHaveText(['#family']);
  await notes(page).getByRole('button', { name: 'Show all' }).click();
  await expect(rows(page)).toHaveCount(4);

  const search = notes(page).getByRole('searchbox', { name: 'Search notes' });
  await search.fill('#family');
  await expect(rows(page)).toHaveCount(2);
  await expect(notes(page).locator('.notesearch .tagfill')).toHaveText('#family');
  await expect(gifts.locator('.tagpill')).toHaveText(['#gifts']);
  await search.fill('#family address');
  await expect(rows(page)).toHaveText([/Mum’s new address/]);
  await search.press('Escape');
  await expect(rows(page)).toHaveCount(4);

  await rows(page).filter({ hasText: 'Bike tyres' }).click();
  if (phone) {
    await popup(page).getByRole('button', { name: 'Add tag' }).click();
    const sheet = page.getByRole('dialog', { name: 'Tags' });
    await sheet.getByRole('combobox', { name: 'Search tags' }).fill('cycling');
    await sheet.getByRole('option', { name: 'New tag #cycling' }).click();
    await sheet.getByRole('button', { name: 'Close' }).click();
  } else {
    await popup(page).getByRole('button', { name: 'Add tag' }).click();
    await popup(page).getByRole('combobox', { name: 'Tags' }).fill('cycling');
    await page.keyboard.press(',');
  }
  await expect(popup(page).locator('.tagfieldsec .tagpill')).toHaveText(['#cycling']);
  expect((await readRecord(page, 'memo', 'note:n4'))?.tags ?? null).toBeNull();
  await popup(page).getByRole('button', { name: 'Save' }).click();
  await expect(popup(page)).toHaveCount(0);
  await expect(rows(page).filter({ hasText: 'Bike tyres' }).locator('.tagpill')).toHaveText(['#cycling']);
  await expect.poll(() => readRecord(page, 'memo', 'note:n4')).toMatchObject({ tags: ['cycling'] });
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect.poll(async () => (await readRecord(page, 'memo', 'note:n4'))?.tags ?? null).toBeNull();
  expect(errors).toEqual([]);
});

test('at the largest text size, the slot, the rows and the search keep to the phone’s width', async ({ page }, info) => {
  test.skip(info.project.name !== 'phone', "the phone's layout");
  await open(page, true);
  await textSize(page, 53);
  await showOnly(page, true, '#family, 2 here');
  await notes(page).getByRole('searchbox', { name: 'Search notes' }).fill('#gifts');
  await expect(rows(page)).toHaveCount(1);
  const sideways = () => page.evaluate(() => document.querySelector<HTMLElement>('.pane[aria-hidden="false"]')!.scrollWidth - innerWidth);
  expect(await sideways()).toBeLessThanOrEqual(0);
});
