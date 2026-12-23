import { expect, test } from './platform';
import type { Page } from '@playwright/test';
import { processTo } from './journeys/journey';
import { openSeeded, pane, readRecord, textSize } from './seed';
import type { Seed } from './seed';

// Tags in the Inbox and Process: pills on the rows, the tag filter's slot, Process walking only the items with the
// chosen tag, and a tag added on Process's card.

test.use({ timezoneId: 'America/Chicago' });

const NOW = new Date('2026-11-02T20:00:00Z'); // Monday 2pm.

const inbox = (id: string, title: string, fields: Record<string, unknown> = {}): Seed => ({ type: 'task', id, fields: { kind: 'inbox', title, ...fields } });
const records: Seed[] = [
  inbox('i1', 'Book the car service', { estimate_min: 15, tags: ['errands', 'calls'] }),
  inbox('i2', 'Pick up the dry cleaning', { tags: ['errands'] }),
  inbox('i3', 'Drop off the donations', { estimate_min: 30, tags: ['errands', 'town'] }),
  inbox('i4', 'Email Dana about the offsite', { tags: ['work'] }),
  inbox('i5', 'Call the plumber', { tags: ['home', 'calls', 'town'] }),
  inbox('i6', 'Read the article'),
  inbox('i7', 'Fix the gate', { estimate_min: 120 }),
];

const nav = (page: Page) => page.getByRole('navigation', { name: 'Main' });
const card = (page: Page) => page.getByRole('dialog', { name: 'Process Inbox' });
const rows = (page: Page) => pane(page, 'Inbox').locator('.inboxrow');
const slotButton = (page: Page) => page.getByRole('button', { name: /^Tags, showing/ });

async function open(page: Page, phone: boolean) {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.clock.install({ time: NOW });
  await openSeeded(page, records);
  await nav(page).getByRole('button', { name: phone ? 'Inbox, 7 to sort' : 'Inbox' }).click();
  await expect(rows(page)).toHaveCount(7);
  return errors;
}

/** Shows only one tag from the slot's picker: a popover on desktop, the Tags sheet on phone. */
async function showOnly(page: Page, phone: boolean, option: string, from = pane(page, 'Inbox')) {
  await from.getByRole('button', { name: /^Tags, showing/ }).click();
  const picker = page.getByRole('dialog', { name: phone ? 'Tags' : 'Show only a tag' });
  await picker.getByRole('option', { name: option }).click();
  if (phone) await picker.getByRole('button', { name: 'Done' }).click();
  else await page.keyboard.press('Escape');
  await expect(picker).toHaveCount(0);
}

test('the Inbox shows only #errands, Process walks those three, adding a tag on the card, then carries on through the rest', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  const errors = await open(page, phone);
  const first = rows(page).filter({ hasText: 'Book the car service' });
  await expect(first.locator('.tagpill')).toHaveText(['#errands', '#calls']);
  // Tags shares its row with Select, each whole in the window.
  for (const name of [/^Tags, showing/, /^Select$/]) await expect(pane(page, 'Inbox').getByRole('button', { name })).toBeInViewport({ ratio: 1 });

  await showOnly(page, phone, '#errands, 3 here');
  await expect(rows(page)).toHaveCount(3);
  await expect(pane(page, 'Inbox').getByText('3 of 7', { exact: true })).toBeVisible();
  // Tags and Select still share it with a tag chosen.
  const middle = (name: RegExp) =>
    pane(page, 'Inbox')
      .getByRole('button', { name })
      .evaluate((el) => {
        const r = el.getBoundingClientRect();
        return (r.top + r.bottom) / 2;
      });
  expect(Math.abs((await middle(/^Tags, showing/)) - (await middle(/^Select$/)))).toBeLessThan(2);
  // The chosen tag is left out of the rows.
  await expect(first.locator('.tagpill')).toHaveText(['#calls']);
  await pane(page, 'Inbox').getByRole('button', { name: 'Process these 3, tagged errands' }).click();

  await expect(card(page).getByRole('heading', { name: /Book the car service/, level: 1 })).toBeVisible();
  await expect(card(page).locator('.pxtop').getByText('1 of 3', { exact: true })).toBeVisible();
  // A new tag, added on the card as it goes: from Add tag's sheet on phone, and on desktop by Alt+T to the field.
  if (phone) {
    await card(page).getByRole('button', { name: 'Add tag' }).click();
    const sheet = page.getByRole('dialog', { name: 'Tags' });
    await sheet.getByRole('combobox', { name: 'Search tags' }).fill('urgent');
    await sheet.getByRole('option', { name: 'New tag #urgent' }).click();
    await sheet.getByRole('button', { name: 'Done' }).click();
  } else {
    await card(page).getByRole('heading', { level: 1 }).getByRole('button').focus();
    await page.keyboard.press('Alt+KeyT');
    await expect(card(page).getByRole('combobox', { name: 'Tags' })).toBeFocused();
    await page.keyboard.type('urgent ');
  }
  await expect(card(page).locator('.pxitem .tagpill')).toHaveText(['#errands', '#calls', '#urgent']);
  await processTo(page, phone, 'One offs');
  await expect(card(page).getByRole('heading', { name: /Pick up the dry cleaning/, level: 1 })).toBeVisible();
  await expect.poll(() => readRecord(page, 'task', 'i1')).toMatchObject({ kind: 'one_off', tags: ['errands', 'calls', 'urgent'] });

  await card(page).getByRole('button', { name: 'Skip' }).click();
  await card(page).getByRole('button', { name: 'Skip' }).click();
  await expect(card(page).getByRole('status')).toHaveText("That's every #errands item. 4 more are waiting in the Inbox.");
  await card(page).getByRole('button', { name: 'Show all and keep going' }).click();
  await expect(card(page).getByRole('heading', { name: /Email Dana about the offsite/, level: 1 })).toBeVisible();
  await expect(card(page).locator('.pxtop').getByText('1 of 4', { exact: true })).toBeVisible();
  await card(page).getByRole('button', { name: 'Close', exact: true }).click();
  await expect(card(page)).toHaveCount(0);
  // Show all there showed all here too.
  await expect(slotButton(page)).toHaveAccessibleName('Tags, showing all');
  await expect(rows(page)).toHaveCount(6);
  await page.screenshot({ path: info.outputPath('inbox-after.png') });
  expect(errors).toEqual([]);
});

test('at the largest text size, the slot, the rows and Process’s top bar keep to the phone’s width', async ({ page }, info) => {
  test.skip(info.project.name !== 'phone', "the phone's layout");
  await open(page, true);
  await textSize(page, 53);
  await showOnly(page, true, '#errands, 3 here');
  const sideways = () => page.evaluate(() => document.querySelector<HTMLElement>('.pane[aria-hidden="false"]')!.scrollWidth - innerWidth);
  expect(await sideways()).toBeLessThanOrEqual(0);
  await pane(page, 'Inbox').getByRole('button', { name: 'Process these 3, tagged errands' }).click();
  await expect(card(page).locator('.pxtop').getByText('1 of 3', { exact: true })).toBeVisible();
  const top = await card(page).locator('.pxtop').evaluate((el) => ({ scroll: el.scrollWidth, client: el.clientWidth }));
  expect(top.scroll).toBeLessThanOrEqual(top.client);
});
