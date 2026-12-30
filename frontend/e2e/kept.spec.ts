import { expect, test } from './platform';
import type { Locator, Page } from '@playwright/test';
import { keptSample, LONG_NAME, practiceSeeds } from './kept-sample';
import { expectNoSideways, expectTapTarget, go, openCards, openSeeded, pane, readRecord, saved, screenStill, settled } from './seed';

// Whether each practice is being kept: Plan's line on them opens Analytics, whose first card has each one's last four
// weeks, a verdict and a suggestion, which acts or opens the practice's popup, and the sessions left to answer.

test.use({ timezoneId: 'America/Chicago' });

const NOW = new Date('2026-11-18T20:00:00Z'); // Wednesday 2pm in Chicago: the last four weeks are Oct 19 to Nov 15.
const card = (page: Page) => pane(page, 'Analytics').getByRole('region', { name: 'Practices' });
const named = (scope: Page | Locator, name: string) => scope.getByRole('button', { name: new RegExp(`^${name}, (Kept|Partly|Not|Too|Paused)`) });
const row = (page: Page, name: string) => named(card(page), name);
/** All a row draws, which is beside its button. */
const drawn = (page: Page, name: string) => card(page).locator('.kdrawn').filter({ has: named(page, name) });
const toast = (page: Page, text: string | RegExp) => expect(page.getByText(text)).toBeVisible();

async function open(page: Page) {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.clock.install({ time: NOW });
  await openSeeded(page, keptSample('2026-11-09'));
  await settled(page);
  return errors;
}

/** Analytics, from Plan's line. */
async function fromPlan(page: Page) {
  await openCards(page);
  await pane(page, 'Plan').getByRole('button', { name: /^Practices / }).click();
  await screenStill(page);
  await expect(card(page)).toBeVisible();
}

test('Plan’s line opens Analytics, where a suggestion acts at once, and the row says what changed, with Undo', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  const errors = await open(page);
  await openCards(page);
  // The line, and a goal's practices with their verdicts.
  const line = pane(page, 'Plan').getByRole('button', { name: 'Practices 1 not kept, 3 partly kept' });
  await expect(line).toBeInViewport();
  await expect(pane(page, 'Plan').getByRole('button', { name: 'Stretching, Not kept, practice' })).toBeVisible();
  await expect(pane(page, 'Plan').getByRole('button', { name: 'Read before bed, Kept, practice' })).toBeVisible();
  if (phone) await expectTapTarget(line);
  // A long name wraps beside its mark and its verdict, rather than under one and over the other.
  const long = pane(page, 'Plan').getByRole('button', { name: `${LONG_NAME}, Partly kept, practice` });
  const [mark, name, verdict] = await Promise.all(['.prmark', '.grow', '.pill'].map((part) => long.locator(part).evaluate((el) => el.getBoundingClientRect().toJSON() as DOMRect)));
  expect(mark!.right).toBeLessThanOrEqual(name!.left);
  expect(name!.right).toBeLessThanOrEqual(verdict!.left);
  expect(mark!.top).toBeGreaterThanOrEqual(name!.top);

  await line.click();
  await screenStill(page);
  await expect(page.getByRole('button', { name: 'Back to Plan' })).toBeVisible();
  await expect(card(page).getByText('You kept 1 of 5 practices over the last four weeks.')).toBeVisible();
  await expect(card(page).getByText('Oct 19 to Nov 15. Not counted: 1 without enough answers, 1 paused.')).toBeVisible();
  await expect(card(page).locator('.kopen').first()).toHaveAccessibleName(/^Stretching, Not kept, 4 of 28, /);
  await expect(card(page).getByRole('button', { name: /^Keep it as it is/ })).toHaveCount(2);

  // Strength's own suggestion is in its popup, the first two rows having theirs here.
  await row(page, 'Strength').click();
  const popup = page.getByRole('dialog', { name: 'Strength' });
  await expect(popup.getByRole('table')).toBeVisible();
  const twice = popup.getByRole('button', { name: /^Make it twice a week/ });
  if (phone) await expectTapTarget(twice);
  await twice.click();
  await toast(page, /^Saved Strength: 2 times a week, 45m each, any time\./);
  expect(await readRecord(page, 'practice', 'k-strength')).toMatchObject({ sessions: 2, was: [{ until: '2026-11-18', sessions: 3 }] });
  await expect(twice).toHaveCount(0);
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(twice).toBeVisible();
  expect(await readRecord(page, 'practice', 'k-strength')).toMatchObject({ sessions: 3, target_min: 135, was: null });

  await twice.click();
  await expect(twice).toHaveCount(0);
  await popup.getByRole('button', { name: phone ? 'Cancel' : 'Close' }).click();
  await expect(row(page, 'Strength')).toBeFocused();
  await expect(drawn(page, 'Strength')).toContainText('Changed Nov 18, from 3 times a week');
  // Its weeks before are judged by the plan they had.
  await expect(drawn(page, 'Strength')).toContainText('8 of 12');
  expect(errors).toEqual([]);
});

test('Keep it as it is takes the suggestion away and leaves the verdict, still after a reload', async ({ page }) => {
  await open(page);
  await fromPlan(page);
  await card(page).getByRole('button', { name: 'Keep it as it is, Stretching' }).click();
  await toast(page, 'Keeping Stretching as it is.');
  await expect(row(page, 'Stretching')).toBeFocused();
  await expect(card(page).getByRole('button', { name: /^Keep it as it is/ })).toHaveCount(1);
  await saved(page, '"kept_as_is_at":"');
  await page.reload();
  await settled(page);
  await fromPlan(page);
  await expect(drawn(page, 'Stretching')).toContainText('Not kept');
  // Opened again, the next one that has a suggestion has its place.
  await expect(card(page).getByRole('button', { name: /^Keep it as it is/ })).toHaveCount(2);
  await expect(card(page).getByRole('button', { name: 'Keep it as it is, Stretching' })).toHaveCount(0);
});

test('Choose another day… fills in the popup, saves nothing until a day is chosen, and Cancel leaves the practice alone', async ({ page }, info) => {
  await open(page);
  await fromPlan(page);
  const before = await readRecord(page, 'practice', 'k-scales');
  const choose = card(page).getByRole('button', { name: /^Choose another day…/ });
  await choose.click();
  const popup = page.getByRole('dialog', { name: LONG_NAME });
  await expect(popup.getByText('Choose a day instead of Thursday. It was 45m on Tue and Thu, around 7am.')).toBeVisible();
  await expect(popup.getByRole('checkbox', { name: 'Monday' })).toBeFocused();
  await expect(popup.getByRole('checkbox', { name: 'Monday' })).toBeInViewport();
  if (info.project.name === 'phone') await expectNoSideways(popup);
  await popup.getByRole('button', { name: 'Save' }).click();
  await expect(popup.getByText('Choose a day instead of Thursday.', { exact: true })).toBeVisible();
  expect(await readRecord(page, 'practice', 'k-scales')).toEqual(before);
  await popup.getByRole('button', { name: 'Cancel' }).click();
  await expect(popup).toHaveCount(0);
  await expect(choose).toBeFocused();
  expect(await readRecord(page, 'practice', 'k-scales')).toEqual(before);

  await choose.click();
  await popup.locator('.daychip', { hasText: 'Fri' }).click();
  await popup.getByRole('button', { name: 'Save' }).click();
  await expect(popup).toHaveCount(0);
  await expect(drawn(page, LONG_NAME)).toContainText('Changed Nov 18, from Tue and Thu');
  await expect(row(page, LONG_NAME)).toBeFocused();
  expect(await readRecord(page, 'practice', 'k-scales')).toMatchObject({ days: [1, 4], was: [{ until: '2026-11-18', days: [1, 3] }] });
});

test('Answer 3 sessions goes through them, the oldest first, and then there is a verdict', async ({ page }) => {
  await open(page);
  await fromPlan(page);
  await card(page).getByRole('button', { name: 'Answer 3 sessions, Weekly money review' }).click();
  const popup = page.getByRole('dialog', { name: 'Weekly money review' });
  for (const day of ['Mon Oct 26', 'Mon Nov 2', 'Mon Nov 9']) {
    await expect(popup.getByText(`${day}, 7am to 7:45am`)).toBeVisible();
    await popup.getByRole('button', { name: 'Did it' }).click();
  }
  await expect(popup).toHaveCount(0);
  await expect(drawn(page, 'Weekly money review')).toContainText('4 of 4');
  await expect(drawn(page, 'Weekly money review')).toContainText('Kept');
});

test('Analytics opened on a week from Week starts at that week, with the practices above it', async ({ page }, info) => {
  test.skip(info.project.name === 'phone', 'On phone the link is in Today’s menu, and opens the same');
  await open(page);
  await go(page, 'Week', /./);
  await pane(page, 'Week').getByRole('button', { name: "See this week's analytics" }).click();
  await screenStill(page);
  await expect(pane(page, 'Analytics').getByRole('heading', { name: 'Time and tasks' })).toBeInViewport();
});

for (const [width, height] of [[320, 568], [360, 740], [390, 844]] as const) {
  test(`one practice with a long name fits Plan’s line and Analytics on a phone ${width} wide`, async ({ page }, info) => {
    test.skip(info.project.name !== 'phone', 'the phone’s layout');
    await page.setViewportSize({ width, height });
    await page.clock.install({ time: NOW });
    await openSeeded(page, practiceSeeds('2026-11-09', 'one', { title: LONG_NAME, sessions: 3, target_min: 135 }, ['DDK....', 'DDK....', 'DDK....', 'DDK....']));
    await settled(page);
    await openCards(page);
    const line = pane(page, 'Plan').getByRole('button', { name: `Practices ${LONG_NAME} partly kept` });
    await expect(line).toBeVisible();
    const inside = (selector: string) =>
      page.locator(`.pane[aria-hidden="false"] ${selector}`).first().evaluate((e) => ({ words: e.scrollWidth <= e.clientWidth + 1, page: document.documentElement.scrollWidth <= innerWidth, right: e.getBoundingClientRect().right <= innerWidth }));
    expect(await inside('.kline')).toEqual({ words: true, page: true, right: true });
    await line.click();
    await screenStill(page);
    await expect(card(page).getByText(`You partly kept ${LONG_NAME} over the last four weeks.`)).toBeVisible();
    expect(await inside('.kcard')).toEqual({ words: true, page: true, right: true });
  });

  test(`the key to a practice's weeks fits its popup on a phone ${width} wide, every mark with its word on one line`, async ({ page }, info) => {
    test.skip(info.project.name !== 'phone', 'the phone’s layout');
    await page.setViewportSize({ width, height });
    await page.clock.install({ time: NOW });
    await openSeeded(page, practiceSeeds('2026-11-09', 'all', { title: 'Stretching', per: 'day', target_min: 45, days: [0, 1, 2, 3, 4, 5, 6] }, ['DDSK?..', 'DDSK?..', 'DDSK?..', 'DDSK?..']));
    await settled(page);
    await fromPlan(page);
    await card(page).locator('.kopen').click();
    const key = page.getByRole('dialog', { name: 'Stretching' }).locator('.kkey');
    await key.scrollIntoViewIfNeeded();
    await expect(key.locator('> span')).toHaveText(['Did it', 'Some', 'Skipped', 'No answer', 'Unscheduled']);
    const drawn = await key.evaluate((e) => {
      const [k, line] = [e.getBoundingClientRect(), parseFloat(getComputedStyle(e).lineHeight)];
      return [...e.children].map((c) => ((r) => r.left >= k.left - 1 && r.right <= k.right + 1 && r.height < 2 * line)(c.getBoundingClientRect()));
    });
    expect(drawn).toEqual([true, true, true, true, true]);
    await page.screenshot({ path: info.outputPath(`key-${width}.png`) });
  });
}
