import { expect, test } from './platform';
import type { Locator, Page } from '@playwright/test';
import { keptSample, LONG_NAME } from './kept-sample';
import { expectOnTop, expectTapTarget, openCards, openSeeded, planStretch, readRecord, settled, startPlanningOnToday, still, textSize } from './seed';

// Planning starts from how the practices went: Look back, the first step of planning a week, and the Practices step of
// planning a stretch, whose rows open on what to do about a practice and its last weeks by day.

test.use({ timezoneId: 'America/Chicago' });

const NOW = new Date('2026-11-18T20:00:00Z'); // Wednesday 2pm in Chicago: the last four weeks are Oct 19 to Nov 15.
const steps = (page: Page) => page.getByRole('navigation', { name: 'Planning steps' });
const line = (page: Page, id: string) => page.locator(`[data-look="${id}"]`);
const undo = (page: Page, name: string) => page.getByRole('button', { name: `Undo, ${name}` });
const weeks = (page: Page, name: string) => page.getByRole('table', { name: `Last four weeks, ${name}` });
const bottom = async (l: Locator) => ((b) => b.y + b.height)((await l.boundingBox())!);

async function open(page: Page) {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.clock.install({ time: NOW });
  await openSeeded(page, [{ type: 'settings', id: 'settings', fields: { plan_stretch: { last_planned: '2026-10-01' } } }, ...keptSample('2026-11-09')]);
  await settled(page);
  return errors;
}

test('Plan your week opens on Look back, where each practice to change is dealt with in turn, with Undo', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  const errors = await open(page);
  await startPlanningOnToday(page);
  await expect(page.getByRole('heading', { name: 'Look back' })).toBeVisible();
  await expect(steps(page).locator('[aria-current="step"]')).toHaveText(phone ? 'Look back 3' : '1. Look back 3');
  await expect(page.getByText('You kept 1 of 5 practices over the last four weeks.')).toBeVisible();

  // The first is open, with what to do and its weeks on the first screen, and the next one's name under them.
  const keep = page.getByRole('button', { name: 'Keep it as it is, Stretching' });
  for (const button of [page.getByRole('button', { name: /^Set a time…, Stretching/ }), keep]) {
    await expect(button).toBeInViewport({ ratio: 1 });
    await expectOnTop(button);
    if (phone) await expectTapTarget(button);
  }
  await expect(weeks(page, 'Stretching')).toBeInViewport({ ratio: 1 });
  await expect(line(page, 'k-scales').getByText(LONG_NAME)).toBeInViewport();
  // On a computer the weeks are beside the words, and on a phone under them.
  const [asks, table] = [(await keep.boundingBox())!, (await weeks(page, 'Stretching').boundingBox())!];
  if (phone) expect(table.y).toBeGreaterThan(asks.y + asks.height);
  else {
    expect(table.x).toBeGreaterThan(asks.x + asks.width);
    expect(table.y).toBeLessThan(asks.y);
  }

  await keep.click();
  await expect(line(page, 'k-stretch')).toHaveText('StretchingKeeping it as it isUndo');
  await expect(undo(page, 'Stretching')).toBeFocused();
  // The next one opens, with what to do about it in sight and clear of the bar, and the Undo still there.
  const choose = page.getByRole('button', { name: /^Choose another day…/ });
  await expect(choose).toBeVisible();
  await still(page);
  for (const button of [choose, undo(page, 'Stretching')]) await expect(button).toBeInViewport({ ratio: 1 });

  await choose.click();
  const popup = page.getByRole('dialog', { name: LONG_NAME });
  await expect(popup.getByRole('checkbox', { name: 'Monday' })).toBeFocused();
  await popup.locator('.daychip', { hasText: 'Fri' }).click();
  await popup.getByRole('button', { name: 'Save' }).click();
  await expect(popup).toHaveCount(0);
  await expect(line(page, 'k-scales')).toContainText('45m on Tue and Fri, around 7am, from Fri Nov 20');
  await expect(undo(page, LONG_NAME)).toBeFocused();
  const twice = page.getByRole('button', { name: /^Make it twice a week, Strength/ });
  await expect(twice).toBeVisible();
  await still(page);
  await expect(twice).toBeInViewport({ ratio: 1 });
  await twice.click();
  await expect(line(page, 'k-strength')).toContainText('2 times a week, 45m each, any time');
  await expect(steps(page).locator('[aria-current="step"]')).toHaveText(phone ? 'Look back' : '1. Look back');

  // An Undo takes back its own row's change, whatever came after it.
  await undo(page, 'Stretching').click();
  await expect(page.getByRole('button', { name: /^Stretching, Not kept/ })).toBeFocused();
  expect((await readRecord(page, 'practice', 'k-stretch'))?.kept_as_is_at).toBeNull();
  expect(await readRecord(page, 'practice', 'k-strength')).toMatchObject({ sessions: 2 });
  expect(await readRecord(page, 'practice', 'k-scales')).toMatchObject({ days: [1, 4] });

  // Continuing isn't an answer: what's left is noted on the week as its plan is finished.
  await page.getByRole('button', { name: 'Continue to picking tasks' }).click();
  await expect(steps(page).locator('[aria-current="step"]')).toHaveText(phone ? 'Pick' : '3. Pick tasks');
  await steps(page).getByRole('button', { name: /Review$/ }).click();
  await page.getByRole('button', { name: 'Finish plan' }).click();
  await expect(steps(page)).toHaveCount(0);
  expect((await readRecord(page, 'week_plan', 'week:2026-11-16'))?.passed_practices).toEqual(['k-stretch']);
  expect(errors).toEqual([]);
});

test('one row is open at a time, and the one pressed stays in sight with all it opens', async ({ page }) => {
  await open(page);
  await startPlanningOnToday(page);
  await page.getByRole('button', { name: '2 more practices' }).click();
  for (const name of ['Weekly money review', 'Strength', 'Stretching'] as const) {
    const row = page.getByRole('button', { name: new RegExp(`^${name}, (Not|Partly)`) });
    await row.click();
    await expect(row).toHaveAttribute('aria-expanded', 'true');
    await expect(page.getByRole('table')).toHaveCount(1);
    await still(page);
    await expect(row).toBeInViewport({ ratio: 1 });
    await expect(weeks(page, name)).toBeInViewport({ ratio: 1 });
    // Clear of the phone's bar at the foot.
    await expectOnTop(weeks(page, name).getByRole('row').last());
  }
});

test('planning a stretch, the same rows can be paused or dropped, and continuing keeps the rest as they are', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  const errors = await open(page);
  await openCards(page);
  await planStretch(page);
  await steps(page).getByRole('button', { name: /Practices/ }).click();
  await expect(page.getByText('6 practices, 16h 30m a week. You do about 9h 30m.')).toBeVisible();
  await expect(weeks(page, 'Stretching')).toBeVisible();

  const pause = async () => {
    await page.getByRole('button', { name: 'Edit, pause or drop… Stretching' }).click();
    await page.getByRole('dialog', { name: 'Stretching' }).getByRole('button', { name: 'Pause practice' }).click();
    await expect(line(page, 'k-stretch')).toHaveText('StretchingPausedUndo');
    await expect(undo(page, 'Stretching')).toBeFocused();
  };
  await pause();
  // Cmd+Z takes back the same change, and its row's Undo with it.
  await page.keyboard.press('ControlOrMeta+z');
  await expect(page.getByText('Undid: Paused Stretching.')).toBeVisible();
  await expect(undo(page, 'Stretching')).toHaveCount(0);
  expect(await readRecord(page, 'practice', 'k-stretch')).toMatchObject({ state: 'active' });
  await pause();
  // One Undo for one change.
  await expect(page.getByRole('button', { name: /^Undo/ })).toHaveCount(1);
  const go = page.getByRole('button', { name: 'Keep 5, 11h 15m a week' });
  if (phone) await expectTapTarget(go);
  await go.click();
  await expect(page.getByRole('heading', { name: /^Step 3 of 5, Projects/ })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Undo: Keeping 3 practices as they are.' })).toBeVisible();
  expect(await readRecord(page, 'practice', 'k-stretch')).toMatchObject({ state: 'paused' });
  expect((await readRecord(page, 'practice', 'k-scales'))?.kept_as_is_at).toBeTruthy();

  // Going on to the week, all that's left to look at is what nobody has answered.
  await steps(page).getByRole('button', { name: /Finish/ }).click();
  await expect(page.getByRole('region', { name: 'What changed' })).toContainText('Paused Stretching.');
  await page.getByRole('button', { name: 'Finish and plan the week' }).click();
  await expect(steps(page).getByRole('button', { name: /Look back/ })).toHaveAccessibleName(/Look back, 1 to look at$/);
  expect(errors).toEqual([]);
});

test('at the largest text on phone, what to do is near the name, and the weeks open under it when asked', async ({ page }, info) => {
  test.skip(info.project.name !== 'phone', "the phone's text size");
  await open(page);
  await startPlanningOnToday(page);
  await expect(page.getByRole('heading', { name: 'Look back' })).toBeVisible();
  await textSize(page, 53);
  const asked = page.getByRole('button', { name: 'Last four weeks, Stretching' });
  await expect(asked).toHaveAttribute('aria-expanded', 'false');
  // The next practice is within two screens of this one's name.
  const [name, next] = [page.getByRole('button', { name: /^Stretching, Not kept/ }), page.getByRole('button', { name: new RegExp(`^${LONG_NAME}`) })];
  expect((await next.boundingBox())!.y - (await name.boundingBox())!.y).toBeLessThan(2 * 844);
  await asked.click();
  await expect(page.getByText('Oct 19: 1 of 7')).toBeVisible();
  await still(page);
  expect(await bottom(asked)).toBeLessThanOrEqual((await page.getByText('Oct 19: 1 of 7').boundingBox())!.y);
  // One dealt with is brought into sight, with its Undo.
  await page.getByRole('button', { name: 'Keep it as it is, Stretching' }).click();
  await expect(undo(page, 'Stretching')).toBeFocused();
  await still(page);
  await expect(undo(page, 'Stretching')).toBeInViewport();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});
