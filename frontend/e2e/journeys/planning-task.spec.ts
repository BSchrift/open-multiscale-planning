import { expect, test } from '../platform';
import { expectTapTarget } from '../seed';
import { chicago, firstRun, jumpTo, pane, start, tab, TZ } from './journey';

// Planning as a task: the card to plan a week that started unplanned, then from Friday next week's, whose planning task
// the app saves with no time. Skip for now has Undo, Now places a block and opens planning, Save and exit stops it
// early, and Finish plan finishes the task.

test.use({ timezoneId: TZ, actionTimeout: 15_000 });

test('the card to plan, next week’s planning task, and finishing it', async ({ page }, info) => {
  test.setTimeout(120_000);
  const phone = info.project.name === 'phone';
  const errors = await start(page, chicago('2026-11-02', '07:30')); // Monday morning.
  await firstRun(page, 'Write a novel');
  // Something to plan, so Today has its card to plan.
  await page.getByRole('button', { name: phone ? 'Capture a task' : /^Capture/ }).first().click();
  await page.getByRole('dialog', { name: 'Capture' }).getByRole('combobox', { name: 'Capture to Inbox' }).fill('Find a title for the novel');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog', { name: 'Capture' })).toHaveCount(0);

  // The week started unplanned: the card to plan names it, with no Choose a time once the week is under way. Skip for
  // now is saved, with Undo, and leaves one line.
  const card = page.getByRole('region', { name: 'Plan Nov 2 to 8' });
  await expect(card).toBeVisible();
  await expect(card.getByRole('button', { name: /^Choose a time/ })).toHaveCount(0);
  await card.getByRole('button', { name: 'Skip for now' }).click();
  await expect(page.getByText('Skipped planning this week.')).toBeVisible();
  await page.getByRole('button', { name: 'Undo' }).click();
  await card.getByRole('button', { name: 'Skip for now' }).click();
  const skipped = pane(page, 'Today').getByRole('region', { name: 'Nov 2 to 8 not planned' });
  await expect(skipped).toBeVisible();

  // Friday: the app has saved next week's planning task, with no time placed, and the card plans next week in place of
  // the skipped week's line.
  await jumpTo(page, chicago('2026-11-06', '10:00'));
  const next = page.getByRole('region', { name: 'Plan Nov 9 to 15' });
  await expect(next).toBeVisible();
  await expect(skipped).toHaveCount(0);
  if (phone) {
    for (const name of ['Start planning', 'Choose a time to plan next week', 'Skip for now']) await expectTapTarget(next.getByRole('button', { name }));
  }

  // Choose a time's Now places a block from this minute and opens planning. Save and exit stops it, and the card is back.
  await next.getByRole('button', { name: 'Choose a time to plan next week' }).click();
  const sheet = page.getByRole('dialog', { name: 'When will you plan next week?' });
  await expect(sheet.getByText('About 30m, a first guess.')).toBeVisible();
  if (phone) {
    for (const name of ['Start planning now', 'Choose another time', 'Change length', 'Close']) await expectTapTarget(sheet.getByRole('button', { name }));
  }
  await sheet.getByRole('button', { name: 'Start planning now' }).click();
  await expect(page.getByText(/^Planning until 10:\d\dam\.$/)).toBeVisible();
  await expect(page.getByText('Nov 9 to 15', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Save and exit' }).click();
  await expect(next).toBeVisible();

  // Start planning goes on, then Finish plan finishes the task: the card is gone for good.
  await next.getByRole('button', { name: 'Start planning' }).click();
  await expect(page.getByText('Nov 9 to 15', { exact: true })).toBeVisible();
  await page.getByRole('navigation', { name: 'Planning steps' }).getByRole('button', { name: /Review$/ }).click();
  // Review offers the next planning time, this session's a week on, in one tap.
  const nextTime = page.getByRole('region', { name: 'Next planning' });
  await expect(nextTime.getByText('Same time as today')).toBeVisible();
  await nextTime.getByRole('button', { name: /^Schedule planning for Friday, Nov 13 at 10/ }).click();
  await expect(nextTime.getByText(/^Scheduled for Fri Nov 13, 10/)).toBeVisible();
  await page.getByRole('button', { name: 'Finish plan' }).click();
  await expect(page.getByText('Week planned.')).toBeVisible();
  await expect(pane(page, 'Today').getByRole('heading', { name: 'Today', level: 1 })).toBeVisible();
  await expect(next).toHaveCount(0);

  // Monday: the week was planned on Friday, so nothing asks.
  await jumpTo(page, chicago('2026-11-09', '08:00'));
  await expect(pane(page, 'Today').getByText(phone ? 'Mon, Nov 9' : 'Monday, Nov 9')).toBeVisible();
  await expect(pane(page, 'Today').getByRole('heading', { name: 'Today', level: 1 })).toBeVisible();
  await expect(page.getByRole('region', { name: /^Plan Nov|not planned$/ })).toHaveCount(0);

  // The weekly reminder can be switched off in Settings › Reminders.
  await tab(page, phone, 'Settings');
  const weekly = pane(page, 'Settings').getByRole('checkbox', { name: "Remind me when next week's planning has no time" });
  await expect(weekly).toBeChecked();
  await weekly.click();
  await expect(weekly).not.toBeChecked();
  expect(errors).toEqual([]);
});
