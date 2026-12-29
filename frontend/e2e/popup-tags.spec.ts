// The task popup's Tags: the task's tags as pills after its dates, one added from the list under the field on desktop or
// from the Tags sheet on phone, one removed with its button, all saved by Save, with Undo.

import { expect, test } from './platform';
import type { Locator, Page } from '@playwright/test';
import { expectOnTop, expectTapTarget, go, openSeeded, pane, readRecord } from './seed';
import type { Seed } from './seed';
import { openBlock } from './today';

test.use({ timezoneId: 'America/Chicago' });

const NOW = new Date('2026-11-02T20:00:00Z'); // Monday 2pm
const TITLE = 'Call the plumber about the leak';

const records: Seed[] = [
  { type: 'task', id: 'i1', fields: { kind: 'inbox', title: TITLE, tags: ['errands', 'calls'] } },
  { type: 'task', id: 'i2', fields: { kind: 'inbox', title: 'Pick up the dry cleaning', tags: ['errands', 'home'] } },
  { type: 'task', id: 'i3', fields: { kind: 'inbox', title: 'Look up a bike repair shop', tags: ['home', 'hobbies'] } },
];

const popupOf = (page: Page) => page.locator(`.sheet.taskpop[aria-label="${TITLE}"]`);
const pills = (popup: Locator) => popup.locator('.tagfieldsec .tagpill');

/** On phone a remove button reaches 44pt, past the 24pt it draws: a press 21pt from its middle, each way, lands on it. */
async function expectReach(button: Locator) {
  const hits = await button.evaluate((b) => {
    const r = b.getBoundingClientRect();
    const [x, y] = [r.left + r.width / 2, r.top + r.height / 2];
    return [[0, -21], [0, 21], [-21, 0], [21, 0]].map(([dx, dy]) => b.contains(document.elementFromPoint(x + dx!, y + dy!)));
  });
  expect(hits).toEqual([true, true, true, true]);
}

async function openPopup(page: Page, phone: boolean) {
  if (phone) await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: /^Inbox/ }).click();
  else await go(page, 'Inbox');
  await pane(page, 'Inbox').getByRole('button', { name: TITLE, exact: true }).click();
  const popup = popupOf(page);
  await expect(popup).toBeVisible();
  return popup;
}

test("the task popup's tags: one added from the list or the Tags sheet, one removed, saved with Undo", async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.clock.install({ time: NOW });
  await openSeeded(page, records);
  let popup = await openPopup(page, phone);
  await expect(pills(popup)).toHaveText(['#errands', '#calls']);

  if (phone) {
    const add = popup.getByRole('button', { name: 'Add tag' });
    await expectTapTarget(add);
    await add.click();
    const sheet = page.getByRole('dialog', { name: 'Tags' });
    const home = sheet.getByRole('option', { name: '#home, 2 items' });
    await expectTapTarget(home);
    await expect(sheet.getByRole('option', { name: '#errands, 2 items' })).toHaveAttribute('aria-selected', 'true');
    await home.click();
    await expect(home).toHaveAttribute('aria-selected', 'true');
    await sheet.getByRole('button', { name: 'Close' }).click();
    await expect(sheet).toHaveCount(0);
  } else {
    await popup.getByRole('combobox', { name: 'Tags' }).click();
    await page.keyboard.type('ho');
    const list = page.getByRole('listbox', { name: 'Tags' });
    const options = list.getByRole('option');
    await expect(options).toHaveCount(3);
    for (const [i, name] of ['#home, 2 items', '#hobbies, 1 item', 'New tag #ho'].entries()) await expect(options.nth(i)).toHaveAccessibleName(name);
    await expect(options.first()).toHaveAttribute('aria-selected', 'true');
    // Enter takes the lit tag and leaves the popup open.
    await page.keyboard.press('Enter');
    await expect(list).toHaveCount(0);
  }
  await expect(pills(popup)).toHaveText(['#errands', '#calls', '#home']);
  const remove = popup.getByRole('button', { name: 'Remove tag calls' });
  if (phone) await expectReach(remove);
  await remove.click();
  await expect(pills(popup)).toHaveText(['#errands', '#home']);

  await popup.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText(`Saved ${TITLE}.`)).toBeVisible();
  const tags = async () => (await readRecord(page, 'task', 'i1'))?.tags;
  await expect.poll(tags).toEqual(['errands', 'home']);

  // Undo puts the tags back as they were, and the popup opens on them.
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect.poll(tags).toEqual(['errands', 'calls']);
  popup = await openPopup(page, phone);
  await expect(pills(popup)).toHaveText(['#errands', '#calls']);
  expect(errors).toEqual([]);
});

// A calendar draws a block's popup in its page, where the Tags sheet is drawn at the layout's root rather than inside it.
test("on phone the Tags and Belongs to sheets sit above the popup a Today block opened, so a row at a sheet's foot takes the tap", async ({ page }, info) => {
  test.skip(info.project.name !== 'phone', "the phone's sheet");
  await page.clock.install({ time: NOW });
  await openSeeded(page, [
    ...records,
    { type: 'week_plan', id: 'week:2026-11-02', fields: { week_start: '2026-11-02', finished_at: '2026-11-02T14:00:00Z' } },
    // Later today, 4pm to 5pm in Chicago.
    { type: 'time_block', id: 'b1', fields: { task_id: 'i1', start: '2026-11-02T22:00:00Z', end: '2026-11-02T23:00:00Z', tz: 'America/Chicago' } },
  ]);
  await openBlock(page, page.getByRole('slider', { name: new RegExp(`^${TITLE}, Inbox, 4pm to 5pm`) }), true);
  const popup = popupOf(page);
  await expect(popup).toBeVisible();
  await popup.getByRole('button', { name: 'Add tag' }).click();
  const sheet = page.getByRole('dialog', { name: 'Tags' });
  // Filtered to a row or two, the sheet is short, and its rows sit where the popup's Cancel and Save are.
  await sheet.getByRole('combobox', { name: 'Search tags' }).fill('hom');
  const home = sheet.getByRole('option', { name: '#home, 2 items' });
  await expectOnTop(home);
  await expectOnTop(sheet.getByRole('button', { name: 'Close' }));
  await home.click();
  await expect(home).toHaveAttribute('aria-selected', 'true');
  await sheet.getByRole('button', { name: 'Close' }).click();
  await expect(sheet).toHaveCount(0);
  await expect(pills(popup)).toHaveText(['#errands', '#calls', '#home']);

  await popup.getByRole('button', { name: /^Belongs to: / }).click();
  const places = page.getByRole('dialog', { name: 'Belongs to' });
  await expectOnTop(places.getByRole('option').last());
  await expectOnTop(places.getByRole('button', { name: 'Close' }));
  await places.getByRole('button', { name: 'Close' }).click();
  await expect(places).toHaveCount(0);
  await expect(popup).toBeVisible();
});
