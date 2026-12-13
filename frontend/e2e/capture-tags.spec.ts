// Tags at capture: a tag someone has, typed at the end of Capture's line with its fill behind its letters and completed
// from the list under the field; then one picked besides, from Add details' Tags field on desktop or + Tag's sheet on
// phone, on the Saves as line; both saved with the task, whose popup shows them. At the largest text on phone, the line
// and Saves as wrap inside the sheet.

import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import { expectTapTarget, go, openSeeded, pane, textSize } from './seed';
import type { Seed } from './seed';

test.use({ timezoneId: 'America/Chicago' });

const NOW = new Date('2026-11-02T20:00:00Z'); // Monday 2pm
const TITLE = 'Book the car service';

const records: Seed[] = [
  { type: 'memo', id: 'n1', fields: { title: 'Shops on the high street', tags: ['errands', 'home'] } },
  { type: 'task', id: 'i1', fields: { kind: 'inbox', title: 'Pick up the dry cleaning', tags: ['errands'] } },
];

const nav = (page: Page) => page.getByRole('navigation', { name: 'Main' });

async function openCapture(page: Page, phone: boolean) {
  await (phone ? page.getByRole('button', { name: 'Capture a task' }) : nav(page).getByRole('button', { name: /Capture/ })).click();
  const capture = page.getByRole('dialog', { name: 'Capture' });
  const field = capture.getByRole('combobox', { name: 'Capture to Inbox' });
  await expect(field).toBeFocused();
  return { capture, field };
}

/** Picks #home on the Tags sheet that + Tag opens, on phone. */
async function plusTag(page: Page, capture: Locator) {
  const tag = capture.getByRole('button', { name: 'Tag', exact: true });
  await expectTapTarget(tag);
  await tag.click();
  const sheet = page.getByRole('dialog', { name: 'Tags' });
  await sheet.getByRole('option', { name: '#home, 1 item' }).click();
  await sheet.getByRole('button', { name: 'Done' }).click();
  await expect(sheet).toHaveCount(0);
}

test('a tag typed in Capture and completed from its list, and one picked besides, are saved with the task', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.clock.install({ time: NOW });
  await openSeeded(page, records);
  if (phone) await nav(page).getByRole('button', { name: /^Inbox/ }).click();
  else await go(page, 'Inbox');
  const { capture, field } = await openCapture(page, phone);

  // The list offers the tags with the letters, then New tag, with nothing lit until ↓.
  await field.pressSequentially(`${TITLE} #err`);
  const list = page.getByRole('listbox', { name: 'Tags' });
  const options = list.getByRole('option');
  await expect(options).toHaveCount(2);
  for (const [i, name] of ['#errands, 2 items', 'New tag #err'].entries()) await expect(options.nth(i)).toHaveAccessibleName(name);
  await expect(options.first()).toHaveAttribute('aria-selected', 'false');
  await field.press('ArrowDown');
  await expect(options.first()).toHaveAttribute('aria-selected', 'true');
  await field.press('Enter');
  await expect(field).toHaveValue(`${TITLE} #errands `);
  await expect(list).toHaveCount(0);

  // Its fill is drawn behind its letters, inside the field.
  const fill = capture.locator('.tagfillslayer .tagfill');
  await expect(fill).toHaveText('#errands');
  const [line, drawn] = await Promise.all([field.boundingBox(), fill.boundingBox()]);
  expect(drawn!.x).toBeGreaterThan(line!.x);
  expect(drawn!.x + drawn!.width).toBeLessThan(line!.x + line!.width);
  expect(drawn!.y).toBeGreaterThan(line!.y);
  expect(drawn!.y + drawn!.height).toBeLessThan(line!.y + line!.height);
  const saves = capture.locator('.capsaves');
  await expect(saves).toContainText(`Saves as “${TITLE}”`);

  if (phone) {
    await plusTag(page, capture);
  } else {
    await capture.getByRole('button', { name: 'Add details' }).click();
    await capture.getByRole('button', { name: 'Add tag' }).click();
    await page.keyboard.type('home');
    await page.keyboard.press('Enter');
  }
  await expect(saves.getByRole('button', { name: 'Remove tag home' })).toBeVisible();
  await expect(field).toHaveAccessibleDescription(`Saves as ${TITLE}, tags: errands, home`);
  await page.screenshot({ path: info.outputPath('capture-tags.png') });

  if (phone) {
    await capture.getByRole('button', { name: 'Save' }).click();
  } else {
    await field.press('End');
    await field.press('Enter');
  }
  await expect(capture).toHaveCount(0);
  await pane(page, 'Inbox').getByRole('button', { name: TITLE, exact: true }).click();
  const popup = page.locator(`.sheet.taskpop[aria-label="${TITLE}"]`);
  await expect(popup.locator('.tagfieldsec .tagpill')).toHaveText(['#errands', '#home']);
  expect(errors).toEqual([]);
});

test('at the largest text on phone, the line, its fill and Saves as with its pills stay inside the sheet', async ({ page }, info) => {
  test.skip(info.project.name !== 'phone', "the phone's text sizes");
  await page.clock.install({ time: NOW });
  await openSeeded(page, records);
  await textSize(page, 53);
  const { capture, field } = await openCapture(page, true);
  await plusTag(page, capture);
  await field.pressSequentially(`${TITLE} #errands`);
  const saves = capture.locator('.capsaves');
  await expect(saves).toContainText(`Saves as “${TITLE}”`);
  await expect(capture.locator('.tagfillslayer .tagfill')).toHaveText('#errands');
  // Nothing runs off the sheet's side, which would slide it sideways.
  expect(await capture.evaluate((sheet) => sheet.scrollWidth - sheet.clientWidth)).toBeLessThanOrEqual(0);
  const [sheet, line] = await Promise.all([capture.boundingBox(), saves.boundingBox()]);
  expect(line!.x).toBeGreaterThanOrEqual(sheet!.x);
  expect(line!.x + line!.width).toBeLessThanOrEqual(sheet!.x + sheet!.width + 0.5);
  for (const pill of await saves.locator('.tagpill').all()) {
    const box = await pill.boundingBox();
    expect(box!.x + box!.width).toBeLessThanOrEqual(sheet!.x + sheet!.width + 0.5);
  }
  await expectTapTarget(capture.getByRole('button', { name: 'Tag', exact: true }));
  await page.screenshot({ path: info.outputPath('capture-tags-largest.png') });
});

test("at the largest text on phone, the tags' list holds its last row whole, down to its count", async ({ page }, info) => {
  test.skip(info.project.name !== 'phone', "the phone's text sizes");
  await page.clock.install({ time: NOW });
  await openSeeded(page, records);
  await textSize(page, 53);
  await nav(page).getByRole('button', { name: /^Inbox/ }).click();
  const { field } = await openCapture(page, true);
  // A tag already typed puts its pill on Saves as, so the sheet is full and the list is as short as it gets.
  await field.pressSequentially('Return the library books #errands #home');
  const list = page.getByRole('listbox', { name: 'Tags' });
  const last = list.getByRole('option').last();
  await expect(last).toHaveAccessibleName('#home, 1 item');
  await last.scrollIntoViewIfNeeded();
  const count = last.locator('.tagcount');
  await expect(count).toBeInViewport({ ratio: 1 });
  const inside = await list.evaluate((el) => {
    const box = el.getBoundingClientRect();
    const row = el.querySelector('[role="option"]:last-child')!.getBoundingClientRect();
    return { top: row.top - (box.top + el.clientTop), bottom: box.top + el.clientTop + el.clientHeight - row.bottom };
  });
  expect(inside.top).toBeGreaterThanOrEqual(-0.5);
  expect(inside.bottom).toBeGreaterThanOrEqual(-0.5);
  await page.screenshot({ path: info.outputPath('capture-tag-list-largest.png') });
});
