// Process goes from item to item by one swipe (screens/process/swipe.ts): the card just handled swipes off to the right,
// whole, with where its item went on it, and the next card is there under it. Undo swipes it back. It's measured here as
// a person sees it: how far the card is at each quarter of the way, in a real layout. No fixed waits.
import { expect, test } from './platform';
import type { Locator, Page } from '@playwright/test';
import { deleteFromProcess, processTo } from './journeys/journey';
import { openSeeded, textSize } from './seed';
import type { Seed } from './seed';
import { expectTravelled, swipes, watchSwipes } from './swipes';

test.use({ timezoneId: 'America/Chicago' });

const NOW = new Date('2026-11-02T20:00:00Z'); // Monday 2pm.

const records: Seed[] = [
  { type: 'project', id: 'p1', fields: { title: 'Paint the fence', state: 'active', start: '2026-10-01', end: '2027-01-31' } },
  // With tags and a description, as a card is at its fullest, and then with none, so the cards differ in height.
  { type: 'task', id: 'i1', fields: { kind: 'inbox', title: 'Call the bank', estimate_min: 15, notes: 'Ask about the card fee.', tags: ['calls', 'errands'] } },
  { type: 'task', id: 'i2', fields: { kind: 'inbox', title: 'Fix the gate' } },
  { type: 'task', id: 'i3', fields: { kind: 'inbox', title: 'Buy stamps', tags: ['errands'], notes: 'The large ones.' } },
  { type: 'task', id: 'i4', fields: { kind: 'inbox', title: 'Read the article' } },
  { type: 'task', id: 'i5', fields: { kind: 'inbox', title: 'Return the books' } },
];

const card = (page: Page) => page.getByRole('dialog', { name: 'Process Inbox' });
const title = (page: Page, name: string) => card(page).getByRole('heading', { name, level: 1 });
const button = (page: Page, name: string) => card(page).getByRole('button', { name, exact: true });
const ghosts = (page: Page) => page.locator('.pxghost');
/** A press as this layout's hand makes it: a tap on phone, a click on desktop. */
const press = (target: Locator, phone: boolean) => (phone ? target.tap() : target.click());

async function open(page: Page) {
  await page.clock.install({ time: NOW });
  await openSeeded(page, records);
  await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: /^Inbox/ }).click();
  await page.getByRole('button', { name: 'Process 5 items' }).click();
  await expect(title(page, 'Call the bank')).toBeVisible();
  await watchSwipes(page);
}

/** Holds every card on its way where it is, half way across, until the page is closed. */
const holdCards = (page: Page) => page.evaluate(() => void (window.holdSwipes = true));

test('Mark done, by press and by key, swipes the whole card off to the right, its title struck through with Done on it', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  await open(page);
  await press(button(page, 'Mark done'), phone);
  await expect(title(page, 'Fix the gate')).toBeVisible();
  const [first] = await swipes(page, 1);
  expect(first).toMatchObject({ way: 'off', item: 'Call the bank', struck: true, words: 'Done' });
  expectTravelled(first!);
  // It goes, and leaves nothing behind.
  await expect(ghosts(page)).toHaveCount(0);

  if (!phone) {
    // Held down, the key does it once.
    await page.keyboard.down('Alt');
    await page.keyboard.down('f');
    await page.keyboard.down('f');
    await page.keyboard.up('f');
    await page.keyboard.up('Alt');
    await expect(title(page, 'Buy stamps')).toBeVisible();
    const second = (await swipes(page, 2))[1]!;
    expect(second).toMatchObject({ way: 'off', item: 'Fix the gate', struck: true, words: 'Done' });
    expectTravelled(second);
  }
});

test('Skip, a project and Delete swipe the card off the same way, saying where it went, and Undo swipes it back', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  await open(page);
  await press(button(page, 'Skip'), phone);
  await expect(title(page, 'Fix the gate')).toBeVisible();
  await swipes(page, 1);
  await processTo(page, phone, 'Paint the fence');
  await expect(title(page, 'Buy stamps')).toBeVisible();
  await swipes(page, 2);
  await deleteFromProcess(page);
  await press(button(page, 'Yes, delete'), phone);
  await expect(title(page, 'Read the article')).toBeVisible();
  const off = await swipes(page, 3);
  expect(off.map((s) => [s.way, s.item, s.words, s.struck])).toEqual([
    ['off', 'Call the bank', 'Skipped', false],
    ['off', 'Fix the gate', 'Paint the fence', false],
    ['off', 'Buy stamps', 'Deleted', false],
  ]);
  for (const s of off) expectTravelled(s);

  await expect(ghosts(page)).toHaveCount(0);
  await press(button(page, 'Undo and go back'), phone);
  await expect(title(page, 'Buy stamps')).toBeVisible();
  const back = (await swipes(page, 4))[3]!;
  expect(back).toMatchObject({ way: 'back', item: 'Buy stamps', words: null });
  expectTravelled(back);
  await expect(ghosts(page)).toHaveCount(0);
  await expect(card(page).locator('[data-under]')).toHaveCount(0);
});

test('the next card takes a press at once, with cards still on their way over it, off or back', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  await open(page);
  await holdCards(page);
  // Three in a row, each while the ones before are still over the card.
  for (const next of ['Fix the gate', 'Buy stamps', 'Read the article']) {
    await press(button(page, 'Mark done'), phone);
    await expect(title(page, next)).toBeVisible();
  }
  await expect(ghosts(page)).toHaveCount(3);
  // The first to go is on top, as in a deck.
  expect(await ghosts(page).locator('.pxedit > span:first-child').allTextContents()).toEqual(['Buy stamps', 'Fix the gate', 'Call the bank']);
  // Undo, twice, and on again, each before the last has come back.
  await press(button(page, 'Undo and go back'), phone);
  await expect(title(page, 'Buy stamps')).toBeAttached();
  // Undone half way off, it turns round from there.
  const [, , off, back] = await swipes(page, 4);
  expect(back).toMatchObject({ way: 'back', item: 'Buy stamps' });
  expect(Math.abs(back!.at[0]! - off!.at[2]!)).toBeLessThanOrEqual(1);
  await press(button(page, 'Undo and go back'), phone);
  await expect(title(page, 'Fix the gate')).toBeAttached();
  await press(button(page, 'Skip'), phone);
  await expect(title(page, 'Buy stamps')).toBeVisible();
  await expect(card(page)).toBeVisible();
});

test('the last card swipes off too, whole, over the Inbox clear check it uncovers', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  await open(page);
  for (const next of ['Fix the gate', 'Buy stamps', 'Read the article', 'Return the books']) {
    await press(button(page, 'Skip'), phone);
    await expect(title(page, next)).toBeVisible();
  }
  await swipes(page, 4);
  await press(button(page, 'Mark done'), phone);
  await expect(card(page)).toHaveCount(0);
  const last = (await swipes(page, 5))[4]!;
  expect(last).toMatchObject({ way: 'off', item: 'Return the books', struck: true, words: 'Done' });
  expectTravelled(last);
  await expect(ghosts(page)).toHaveCount(0);
});

for (const reduced of [false, true]) {
  test(`in a window too short for the card, its title and Done are in sight as it goes${reduced ? ', or stays put with Reduce motion' : ''}, then the next title`, async ({ page }, info) => {
    test.skip(info.project.name === 'phone', 'On phone the buttons are pinned, so the card is in sight.');
    if (reduced) await page.emulateMedia({ reducedMotion: 'reduce' });
    await open(page);
    await page.setViewportSize({ width: 1360, height: 480 });
    await button(page, 'Mark done').click();
    await expect(title(page, 'Fix the gate')).toBeInViewport({ ratio: 1 });
    const [off] = await swipes(page, 1);
    expect(off).toMatchObject({ item: 'Call the bank', words: 'Done', inSight: true });
    if (!reduced) expectTravelled(off!);
  });
}

test('at the largest text on phone, where all of Process scrolls, the card swipes off in sight and the next opens at its top', async ({ page }, info) => {
  test.skip(info.project.name !== 'phone', 'Only a phone follows the text size setting.');
  await open(page);
  await textSize(page, 53);
  await button(page, 'Mark done').tap();
  await expect(title(page, 'Fix the gate')).toBeInViewport({ ratio: 1 });
  // Nor does the toast cover it, and once the buttons scroll into view it sits above them.
  const toast = page.locator('.toast');
  await expect(toast).toBeInViewport({ ratio: 1 });
  const [heading, said] = [(await title(page, 'Fix the gate').boundingBox())!, (await toast.boundingBox())!];
  expect(said.y).toBeGreaterThanOrEqual(heading.y + heading.height);
  const [off] = await swipes(page, 1);
  expect(off).toMatchObject({ way: 'off', item: 'Call the bank', words: 'Done' });
  expectTravelled(off!);
  await expect(ghosts(page)).toHaveCount(0);
  await button(page, 'Undo and go back').scrollIntoViewIfNeeded();
  await expect.poll(async () => (await toast.boundingBox())!.y + (await toast.boundingBox())!.height - (await card(page).locator('.pxthumb').boundingBox())!.y).toBeLessThanOrEqual(0);
  await button(page, 'Undo and go back').tap();
  await expect(title(page, 'Call the bank')).toBeInViewport({ ratio: 1 });
  expectTravelled((await swipes(page, 2))[1]!);
});

test('with Reduce motion on nothing travels: the item stays put a moment with where it went on it, and Undo is at once', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await open(page);
  await press(button(page, 'Mark done'), phone);
  await expect(title(page, 'Fix the gate')).toBeVisible();
  const [stays] = await swipes(page, 1);
  expect(stays).toMatchObject({ item: 'Call the bank', struck: true, words: 'Done', at: [0, 0, 0, 0, 0], whole: true, ms: 440 });
  await expect(ghosts(page)).toHaveCount(0);
  await press(button(page, 'Undo and go back'), phone);
  await expect(title(page, 'Call the bank')).toBeVisible();
  await expect(ghosts(page)).toHaveCount(0);
  await swipes(page, 1);
});
