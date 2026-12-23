import { expect, test } from './platform';
import type { Page } from '@playwright/test';
import { expectTapTarget, openSeeded, pane, readRecord, textSize } from './seed';
import type { Seed } from './seed';

// A web address in a task's name or description, offered as one of its links, one at a time: in Capture and on
// Process's card under the name, and first in the popup's Attachments. The two-device half, a dismissal that holds after sync, is in
// stack/attachments.spec.ts.

test.use({ timezoneId: 'America/Chicago' });

const NOW = new Date('2026-11-02T20:00:00Z'); // Monday 2pm.
const SLEEP = 'https://www.sleepfoundation.org/sleep-hygiene';
const NAME = `Read ${SLEEP} before bed`;
// The item's row in the Inbox, named by its title and that it has details.
const row = (page: Page) => pane(page, 'Inbox').getByRole('button', { name: `${NAME}, has details`, exact: true });

const records: Seed[] = [
  { type: 'task', id: 'i1', fields: { kind: 'inbox', title: NAME, notes: 'Also https://www.cdc.gov/sleep/about/index.html' } },
  { type: 'task', id: 'i2', fields: { kind: 'inbox', title: 'Buy stamps' } },
];

const nav = (page: Page) => page.getByRole('navigation', { name: 'Main' });
const card = (page: Page) => page.getByRole('dialog', { name: 'Process Inbox' });
const toast = (page: Page) => page.locator('.toast');

async function openProcess(page: Page, phone: boolean) {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.clock.install({ time: NOW });
  await openSeeded(page, records);
  await nav(page).getByRole('button', { name: phone ? 'Inbox, 2 to sort' : 'Inbox' }).click();
  await pane(page, 'Inbox').getByRole('button', { name: 'Process 2 items' }).click();
  await expect(card(page).getByRole('heading', { name: NAME, level: 1 })).toBeVisible();
  return errors;
}

test('Process takes an address: the link and the site’s name, and its Undo takes them back before stepping back', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  const errors = await openProcess(page, phone);
  const add = card(page).getByRole('button', { name: 'Add this link: sleepfoundation.org' });
  const dismiss = card(page).getByRole('button', { name: "Don't offer sleepfoundation.org again" });
  if (phone) {
    await expectTapTarget(add);
    await expectTapTarget(dismiss);
  }
  await add.click();
  await expect(card(page).getByRole('heading', { name: 'Read sleepfoundation.org before bed', level: 1 })).toBeVisible();
  await expect(toast(page)).toContainText('Added a link to Read sleepfoundation.org before bed.');
  await expect(card(page).getByRole('button', { name: 'Links and photos, 1 link' })).toBeFocused();
  // The description's address is next.
  await expect(card(page).getByRole('button', { name: 'Add this link: cdc.gov' })).toBeVisible();

  // The card's Undo puts the item back as it arrived, link and all, and only then would it step back.
  const undo = card(page).getByRole('button', { name: phone ? 'Undo' : 'Undo and go back' });
  await undo.click();
  await expect(toast(page)).toContainText(`Put ${NAME} back as it arrived.`);
  await expect(card(page).getByRole('heading', { name: NAME, level: 1 })).toBeVisible();
  await expect(card(page).getByRole('button', { name: /^Links and photos/ })).toHaveCount(0);
  await expect(add).toBeVisible();
  await expect(undo).toBeDisabled();
  expect(errors).toEqual([]);
});

test('Process dismisses an address, and the popup then never offers it', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  const errors = await openProcess(page, phone);
  await card(page).getByRole('button', { name: "Don't offer sleepfoundation.org again" }).click();
  await expect(card(page).getByRole('slider', { name: 'Time' })).toBeFocused();
  await expect(card(page).getByRole('button', { name: 'Add this link: cdc.gov' })).toBeVisible();
  await card(page).getByRole('button', { name: 'Skip' }).click();
  await expect(card(page).getByRole('heading', { name: 'Buy stamps', level: 1 })).toBeVisible();
  await card(page).getByRole('button', { name: 'Close' }).click();
  await expect(card(page)).toHaveCount(0);

  await row(page).click();
  const section = page.locator(`.sheet.taskpop`).getByRole('region', { name: 'Attachments' });
  await expect(section.getByRole('button', { name: 'Add this link: cdc.gov' })).toBeVisible();
  await expect(section.getByRole('button', { name: /^Add this link/ })).toHaveCount(1);
  expect(errors).toEqual([]);
});

test('the popup takes an address: the link at once, and the site’s name with Save', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  await page.clock.install({ time: NOW });
  await openSeeded(page, records);
  await nav(page).getByRole('button', { name: phone ? 'Inbox, 2 to sort' : 'Inbox' }).click();
  await row(page).click();
  const popup = page.locator('.sheet.taskpop');
  const section = popup.getByRole('region', { name: 'Attachments' });
  await section.getByRole('button', { name: 'Add this link: sleepfoundation.org' }).click();
  await expect(section.getByRole('link', { name: 'sleepfoundation.org' })).toBeFocused();
  await expect(section.getByRole('link', { name: 'sleepfoundation.org' })).toHaveAttribute('href', SLEEP);
  await expect(popup.getByRole('button', { name: 'Rename Read sleepfoundation.org before bed' })).toBeVisible();
  await popup.getByRole('button', { name: 'Save' }).click();
  await expect(toast(page)).toContainText('Changed Read sleepfoundation.org before bed.');
  expect(await readRecord(page, 'task', 'i1')).toMatchObject({ title: 'Read sleepfoundation.org before bed', link_offers_answered: [expect.stringMatching(/^[0-9a-f]{12}$/)] });
});

test('at 28pt text on phone, the line wraps under its icon, and both its buttons keep a full tap target in their places', async ({ page }, info) => {
  test.skip(info.project.name !== 'phone', 'text size is a phone setting');
  await openProcess(page, true);
  await textSize(page, 28);
  const line = card(page).locator('.linkoffer');
  const add = line.getByRole('button', { name: 'Add this link: sleepfoundation.org' });
  const dismiss = line.getByRole('button', { name: "Don't offer sleepfoundation.org again" });
  await expectTapTarget(add);
  await expectTapTarget(dismiss);
  const [box, icon, addBox, xBox] = await Promise.all([line.boundingBox(), line.locator('svg').first().boundingBox(), add.boundingBox(), dismiss.boundingBox()]);
  // The dismiss button ends the line, level with its first line of words, and the two never overlap.
  expect(Math.abs(xBox!.x + xBox!.width - (box!.x + box!.width))).toBeLessThanOrEqual(1);
  expect(xBox!.y).toBeLessThan(icon!.y + icon!.height);
  expect(addBox!.x + addBox!.width <= xBox!.x || addBox!.y + addBox!.height <= xBox!.y).toBe(true);
  // The words wrap under the site rather than past the card.
  expect(addBox!.x).toBeGreaterThanOrEqual(icon!.x);
});

test('Capture takes an address, saves the link and the site’s name, and its field’s undo puts the address back', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  await page.clock.install({ time: NOW });
  await openSeeded(page, []);
  await (phone ? page.getByRole('button', { name: 'Capture a task' }) : nav(page).getByRole('button', { name: /Capture/ })).click();
  const name = page.getByRole('combobox', { name: /^Capture to/ });
  await expect(name).toBeFocused();
  await name.pressSequentially(`Read ${SLEEP}`);
  const add = page.getByRole('button', { name: 'Add this link: sleepfoundation.org' });
  const dismiss = page.getByRole('button', { name: "Don't offer sleepfoundation.org again" });
  // Nothing while the address is still being typed; a space ends it.
  await expect(add).toHaveCount(0);
  await name.press(' ');
  await expect(add).toBeVisible();
  if (phone) {
    await expectTapTarget(add);
    await expectTapTarget(dismiss);
  }
  await add.click();
  await expect(name).toHaveValue('Read sleepfoundation.org ');
  await expect(name).toBeFocused();
  await expect(page.getByRole('button', { name: 'Remove link: sleepfoundation.org' })).toBeVisible();
  // The field's own undo puts the address back; the link stays until Remove.
  // shortcut: WebKit groups the edit with the typing before it, so its undo takes both; checked in Chromium, the Mac
  // app's engine, until WebKit keeps them apart.
  if (!phone) {
    await name.press('ControlOrMeta+z');
    await expect(name).toHaveValue(`Read ${SLEEP} `);
    await name.press('ControlOrMeta+Shift+z');
    await expect(name).toHaveValue('Read sleepfoundation.org ');
    // Redo leaves the caret after the site's name.
    await name.press('End');
  }
  await name.pressSequentially('before bed');
  await name.press('Enter');
  await expect(page.getByRole('dialog', { name: 'Capture' })).toHaveCount(0);

  // Saved with the link, and the address answered, so the popup offers nothing.
  await nav(page).getByRole('button', { name: phone ? 'Inbox, 1 to sort' : 'Inbox' }).click();
  await pane(page, 'Inbox').getByRole('button', { name: /^Read sleepfoundation\.org before bed/ }).first().click();
  const section = page.locator('.sheet.taskpop').getByRole('region', { name: 'Attachments' });
  await expect(section.getByRole('link', { name: 'sleepfoundation.org' })).toHaveAttribute('href', SLEEP);
  await expect(section.getByRole('button', { name: /^Add this link/ })).toHaveCount(0);
});
