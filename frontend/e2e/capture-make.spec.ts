// Capture's Make it a…: a task in a project, a project, a practice or a goal. Each made by a finger or a mouse, and on a
// computer by keyboard alone; Undo of each, which opens Capture again as it was; a draft kept with its choice; the list on
// slips: typing on, a mouse at rest, a second press; and at the phone's largest text with its keyboard up.

import { expect, test } from './platform';
import type { Page } from '@playwright/test';
import { dayBox, expectTapTarget, openSeeded, screenStill, textSize } from './seed';
import type { Seed } from './seed';
import { todayRead } from './today';

test.use({ timezoneId: 'America/Chicago' });

const NOW = new Date('2026-12-01T19:40:00Z'); // Tuesday, 1:40pm in Chicago.
const running = { state: 'active', start: '2026-10-01', end: '2027-01-31' };
const records: Seed[] = [
  { type: 'week_plan', id: 'week:2026-11-30', fields: { week_start: '2026-11-30', finished_at: '2026-11-30T14:00:00Z' } },
  { type: 'objective', id: 'g1', fields: { title: 'A calmer home', state: 'active' } },
  { type: 'project', id: 'p1', fields: { title: 'Kitchen renovation', objective_id: 'g1', ...running } },
  { type: 'project', id: 'p2', fields: { title: 'Quarterly report', ...running } },
  { type: 'milestone', id: 'm1', fields: { project_id: 'p1', title: 'Order the cabinets', due: '2026-12-18' } },
];
/** Longer than a second press takes to do nothing. */
const SETTLED_MS = 550;

const sheet = (page: Page) => page.getByRole('dialog', { name: 'Capture', exact: true });
const name = (page: Page) => sheet(page).locator('input.tagfillsfield');
const make = (page: Page) => sheet(page).locator('.capmake');
const toast = (page: Page) => page.locator('.toast');

async function open(page: Page, phone: boolean) {
  await page.clock.install({ time: NOW });
  await openSeeded(page, records);
  await todayRead(page, phone);
}
async function capture(page: Page, phone: boolean) {
  await (phone ? page.getByRole('button', { name: 'Capture a task' }) : page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: /Capture/ })).click();
  await expect(name(page)).toBeFocused();
}
/** Chooses a row, after the half second in which a press on a list just opened does nothing. */
async function choose(page: Page, phone: boolean, row: string) {
  await make(page).click();
  const list = phone ? page.getByRole('dialog', { name: 'Make it a' }) : page.getByRole('menu', { name: 'Make it a' });
  await expect(list).toBeVisible();
  await page.clock.runFor(SETTLED_MS);
  await list.getByRole(phone ? 'button' : 'menuitem', { name: row, exact: true }).click();
  await page.clock.runFor(SETTLED_MS);
}
async function press(page: Page, button: string) {
  await sheet(page).getByRole('button', { name: button, exact: true }).click();
}
/** What Search finds with the name, as it says it. */
async function found(page: Page, title: string): Promise<string[]> {
  await page.getByRole('button', { name: /^Search/ }).click();
  await page.getByRole('combobox', { name: /^Search/ }).fill(title);
  const results = page.getByRole('listbox', { name: 'Search results' }).getByRole('option').filter({ hasText: title });
  await expect(results.first()).toBeVisible();
  return results.evaluateAll((all) => all.map((e) => e.getAttribute('aria-label')!));
}

for (const [row, button, said] of [
  ['Note', 'Add note', 'Added note Repaint the hallway.'],
  ['Project', 'Add project', 'Added project Repaint the hallway, Dec 1 to Dec 31.'],
  ['Practice', 'Add practice', 'Added practice Repaint the hallway, 30m a day.'],
  ['Goal', 'Add goal', 'Added goal Repaint the hallway.'],
] as const) {
  test(`${row}: chosen, it's set but not saved; the button makes it, and Undo opens Capture on it again`, async ({ page }, info) => {
    const phone = info.project.name === 'phone';
    await open(page, phone);
    await capture(page, phone);
    await name(page).fill('Repaint the hallway');
    if (phone) await expectTapTarget(make(page));
    await choose(page, phone, row);
    await expect(make(page)).toHaveText(new RegExp(`^${row}`));
    await expect(name(page)).toBeFocused();
    await expect(toast(page)).toHaveCount(0);
    await press(page, button);
    await expect(sheet(page)).toHaveCount(0);
    await expect(toast(page)).toContainText(said);
    // It waits for the next press, however long that is.
    await page.clock.runFor(20_000);
    await toast(page).getByRole('button', { name: 'Undo' }).click();
    await expect(name(page)).toHaveValue('Repaint the hallway');
    await expect(name(page)).toBeFocused();
    // Made again, there's one of it, so Undo took the first away.
    await page.clock.runFor(SETTLED_MS);
    await press(page, button);
    await expect(toast(page)).toContainText(said);
    expect(await found(page, 'Repaint the hallway')).toEqual([expect.stringMatching(new RegExp(`^Repaint the hallway, ${row}`, 'i'))]);
  });
}

test('A task in a project: found in the list, set, then saved to its milestone, and Undo opens Capture there again, day and all', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  await open(page, phone);
  await capture(page, phone);
  await name(page).fill('Repaint the hallway');
  await press(page, 'Add day');
  await sheet(page).getByLabel('Day', { exact: true }).fill('2026-12-02');
  await choose(page, phone, 'Task in a project…');
  const places = page.getByRole('dialog', { name: 'Task in a project' });
  await places.getByRole('combobox', { name: 'Search places' }).fill('cabinets');
  await places.getByRole('option', { name: /Order the cabinets/ }).click();
  await expect(make(page)).toHaveText(/^Kitchen renovation, Order the cabinets/);
  await page.clock.runFor(SETTLED_MS);
  await press(page, 'Add task');
  await expect(toast(page)).toContainText('Added task Repaint the hallway to Kitchen renovation, Order the cabinets, tomorrow.');
  await toast(page).getByRole('button', { name: 'Undo' }).click();
  await expect(make(page)).toHaveText(/^Kitchen renovation, Order the cabinets/);
  await expect(dayBox(sheet(page))).toHaveText('Tomorrow');
  await page.clock.runFor(SETTLED_MS);
  await press(page, 'Back');
  await expect(make(page)).toHaveText(/^Make it a…/);
  await page.clock.runFor(SETTLED_MS);
  await press(page, 'Save to Inbox');
  await expect(toast(page)).toContainText('Saved to Inbox, tomorrow');
  expect(await found(page, 'Repaint the hallway')).toEqual([expect.stringContaining('Inbox')]);
});

test('A note: it keeps the description and a link, goes on a project, and is in Notes with both', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  await open(page, phone);
  await capture(page, phone);
  await name(page).fill('Paint for the hall');
  await press(page, 'Add details');
  await sheet(page).getByRole('textbox', { name: 'Description' }).fill('Pale Oat, eggshell. https://example.com/paint');
  await name(page).focus();
  await press(page, 'Add this link: example.com');
  await make(page).click();
  await screenStill(page);
  await page.screenshot({ path: info.outputPath('make-list.png'), animations: 'disabled' });
  await page.keyboard.press('Escape');
  await choose(page, phone, 'Note');
  const home = sheet(page).getByRole('button', { name: 'Belongs to, Notes', exact: true });
  await expect(home).toBeVisible();
  if (phone) await expectTapTarget(home);
  await screenStill(page);
  await page.screenshot({ path: info.outputPath('note-ready.png'), animations: 'disabled' });
  await home.click();
  await page.getByRole('dialog', { name: 'Belongs to' }).getByRole('option', { name: /^Kitchen renovation/ }).click();
  await page.clock.runFor(SETTLED_MS);
  await press(page, 'Add note');
  await expect(toast(page)).toContainText('Added note Paint for the hall to Kitchen renovation.');
  const nav = page.getByRole('navigation', { name: 'Main' });
  if (phone) await nav.getByRole('button', { name: 'More' }).click();
  await (phone ? page : nav).getByRole('button', { name: /^Notes/ }).click();
  await expect(page.getByRole('button', { name: /^Paint for the hall/ })).toHaveAccessibleName('Paint for the hall Pale Oat, eggshell. https://example.com/paint Saved Dec 1 · 1 link · Kitchen renovation');
});

test('a draft closed with a project chosen opens again on it, after a reload too, and Back leaves an Inbox task', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  await open(page, phone);
  await capture(page, phone);
  await name(page).fill('Repaint the hallway');
  await choose(page, phone, 'Project');
  await sheet(page).getByRole('combobox', { name: 'Goal' }).selectOption({ label: 'A calmer home' });
  // A press on the page around it.
  await page.mouse.click(5, 5);
  await expect(sheet(page)).toHaveCount(0);
  await page.reload();
  await todayRead(page, phone);
  await capture(page, phone);
  await expect(name(page)).toHaveValue('Repaint the hallway');
  await expect(make(page)).toHaveText(/^Project/);
  await expect(sheet(page).getByRole('combobox', { name: 'Goal' })).toHaveValue('g1');
  await press(page, 'Back');
  await expect(sheet(page).getByRole('button', { name: 'Save to Inbox', exact: true })).toBeVisible();
});

test('desktop, by keyboard alone: ⌥Enter, the arrows and Enter make each, Esc goes back a step, and typing on shuts the list', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'a keyboard on a computer');
  await open(page, false);
  const start = async (title: string) => {
    await page.keyboard.press('Shift+Meta+Space');
    await expect(name(page)).toBeFocused();
    await page.keyboard.type(title);
  };
  await start('Order the paint');
  for (const key of ['Alt+Enter', 'Enter']) await page.keyboard.press(key);
  await expect(page.getByRole('combobox', { name: 'Search places' })).toBeFocused();
  await expect(page.getByRole('option', { name: /^Kitchen renovation/ })).toBeVisible();
  await page.keyboard.type('kitch');
  for (const key of ['Enter', 'Enter']) await page.keyboard.press(key);
  await expect(toast(page)).toContainText('Added task Order the paint to Kitchen renovation.');

  await start('Repaint the hallway');
  for (const key of ['Alt+Enter', 'ArrowDown', 'ArrowDown', 'Enter', 'Enter']) await page.keyboard.press(key);
  await expect(toast(page)).toContainText('Added project Repaint the hallway, Dec 1 to Dec 31.');

  await start('Gate code');
  for (const key of ['Alt+Enter', 'ArrowDown', 'Enter', 'Enter']) await page.keyboard.press(key);
  await expect(toast(page)).toContainText('Added note Gate code.');

  await start('Stretch');
  for (const key of ['Alt+Enter', 'ArrowDown', 'ArrowDown', 'ArrowDown', 'Enter', 'Enter']) await page.keyboard.press(key);
  await expect(toast(page)).toContainText('Added practice Stretch');

  await start('Run a half marathon');
  for (const key of ['Alt+Enter', 'ArrowUp', 'Enter', 'Escape']) await page.keyboard.press(key);
  await expect(make(page)).toHaveText(/^Make it a…/);
  for (const key of ['Alt+Enter', 'ArrowUp', 'Enter', 'Enter']) await page.keyboard.press(key);
  await expect(toast(page)).toContainText('Added goal Run a half marathon.');

  // ⌥Enter by slip for Enter, then the next thought: it goes on in the name and chooses nothing.
  await start('Buy paint');
  await page.keyboard.press('Alt+Enter');
  await expect(page.getByRole('menu')).toBeVisible();
  await page.keyboard.type(' project tape');
  await expect(page.getByRole('menu')).toHaveCount(0);
  await expect(name(page)).toHaveValue('Buy paint project tape');
  await page.keyboard.press('Enter');
  await expect(toast(page)).toContainText('Saved to Inbox');
});

test('desktop: the list hangs under the popup from its button, a mouse at rest there lights nothing, and a double press only opens it', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', "a mouse's list");
  await open(page, false);
  await capture(page, false);
  await name(page).fill('Repaint the hallway');
  await screenStill(page);
  const [popup, button] = [(await sheet(page).boundingBox())!, (await make(page).boundingBox())!];
  // All four actions share Cancel's and Save's line.
  for (const other of ['Add details', 'Add day', 'Add deadline']) expect((await sheet(page).getByRole('button', { name: other, exact: true }).boundingBox())!.y).toBe(button.y);
  await page.mouse.move(button.x + 20, popup.y + popup.height + 60);
  await name(page).focus();
  await page.keyboard.press('Alt+Enter');
  const rows = page.getByRole('menuitem');
  const first = (await rows.first().boundingBox())!;
  expect(first.y).toBeGreaterThan(popup.y + popup.height);
  await screenStill(page);
  await expect(rows.first()).toBeFocused();
  await page.mouse.move(button.x + 24, popup.y + popup.height + 62);
  await expect(rows.first()).not.toBeFocused();
  await page.keyboard.press('Escape');
  // Its key shows with the mouse on the button, or Tab.
  await make(page).hover();
  await expect(make(page).locator('.keycap')).toBeVisible();
  await page.clock.runFor(SETTLED_MS);
  await make(page).dblclick();
  await expect(page.getByRole('menu')).toBeVisible();
  await expect(sheet(page)).toBeVisible();
});

test('phone at the largest text with the keyboard up: the name and the buttons stay in view, on one line, for a task, a note and a project', async ({ page }, info) => {
  test.skip(info.project.name !== 'phone', "the phone's text sizes");
  await page.setViewportSize({ width: 375, height: 667 });
  await open(page, true);
  await textSize(page, 53);
  await capture(page, true);
  await name(page).fill('Repaint the hallway');
  const keyboard = 260;
  // What a phone reports with its keyboard up, or down again, as app/keyboard.ts reads it.
  const covers = (px: number) =>
    page.evaluate((px) => {
      const full = document.documentElement.clientHeight;
      Object.defineProperty(window.visualViewport!, 'height', { get: () => full - px, configurable: true });
      window.visualViewport!.dispatchEvent(new Event('resize'));
    }, px);
  const inView = async (buttons: [string, string]) => {
    await name(page).focus();
    await screenStill(page);
    const [field, ...pair] = await Promise.all([name(page), ...buttons.map((b) => sheet(page).getByRole('button', { name: b, exact: true }))].map(async (l) => (await l.boundingBox())!));
    for (const b of [field!, ...pair]) {
      expect(b.y).toBeGreaterThanOrEqual(0);
      expect(b.y + b.height).toBeLessThanOrEqual(667 - keyboard + 0.5);
    }
    expect(field!.y + field!.height).toBeLessThanOrEqual(pair[0]!.y);
    expect(pair[0]!.y, 'the two buttons on one line').toBe(pair[1]!.y);
  };
  await covers(keyboard);
  await inView(['Cancel', 'Save to Inbox']);
  await make(page).scrollIntoViewIfNeeded();
  await expect(make(page)).toBeInViewport();
  await covers(0);
  await choose(page, true, 'Note');
  await covers(keyboard);
  await inView(['Back', 'Add note']);
  expect(await sheet(page).evaluate((el) => el.scrollWidth - el.clientWidth), 'no sideways scroll').toBeLessThanOrEqual(1);
  await page.screenshot({ path: info.outputPath('capture-note-largest-keyboard.png') });
  await covers(0);
  await choose(page, true, 'Project');
  await covers(keyboard);
  await inView(['Back', 'Add project']);
  expect(await sheet(page).evaluate((el) => el.scrollWidth - el.clientWidth), 'no sideways scroll').toBeLessThanOrEqual(1);
  await page.screenshot({ path: info.outputPath('capture-make-largest-keyboard.png') });
  await press(page, 'Add project');
  await expect(toast(page)).toContainText('Added project Repaint the hallway');
});
