import { expect, test } from '../platform';
import { expectTapTarget } from '../seed';
import { chicago, firstRun, jumpTo, pane, start, tab, TZ } from './journey';

// Planning as a task: the prompt to plan a week that started unplanned, then next week's planning task, which the app
// saves with no time three days before the week. Schedule and Delete each have Undo, Now places a block and opens
// planning, Save and exit stops it early, and Finish plan finishes the task.

test.use({ timezoneId: TZ, actionTimeout: 15_000 });

test('the prompt to plan, next week’s planning task, and finishing it', async ({ page }, info) => {
  test.setTimeout(120_000);
  const phone = info.project.name === 'phone';
  const errors = await start(page, chicago('2026-11-02', '07:30')); // Monday morning.
  await firstRun(page, 'Write a novel');

  // The week started unplanned: the prompt says how long planning takes. Skip for now is saved, with Undo. On phone the
  // prompt is the strip's footer over today's calendar, whose Plan this week offers Choose a time and Skip for now.
  const prompt = () => expect(phone ? page.getByText('Not planned yet') : page.getByRole('heading', { name: 'Plan your week' })).toBeVisible();
  const planThis = page.getByRole('button', { name: 'Plan this week', exact: true });
  await prompt();
  if (phone) {
    await planThis.click();
    await expect(page.getByText('About 30m to plan')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Choose a time to plan this week' })).toBeVisible();
  } else {
    await expect(page.getByText("This week isn't planned yet. About 30m.")).toBeVisible();
    await expect(page.getByRole('button', { name: 'Choose a time to plan this week' })).toBeVisible();
  }
  const skip = page.getByRole('button', { name: 'Skip planning this week' });
  await skip.click();
  await expect(page.getByText('Skipped planning this week.')).toBeVisible();
  await page.getByRole('button', { name: 'Undo' }).click();
  await prompt();
  if (phone) await planThis.click();
  await skip.click();
  // Skipped, it's still offered: on phone the footer's Plan this week, whose sheet says so.
  if (phone) {
    await planThis.click();
    await expect(page.getByRole('dialog', { name: 'Plan this week' }).getByText("This week isn't planned", { exact: true })).toBeVisible();
    await page.keyboard.press('Escape');
  } else await expect(pane(page, 'Today').getByText("This week isn't planned", { exact: true })).toBeVisible();

  // Friday: the app has saved next week's planning task, with no time placed.
  await jumpTo(page, chicago('2026-11-06', '10:00'));
  const row = page.getByRole('region', { name: 'Plan next week' });
  // On phone, next week's planning is the strip footer's Plan next week, which opens the row in a sheet.
  const openRow = async () => {
    if (phone) await page.getByRole('button', { name: 'Plan next week', exact: true }).click();
    await expect(row).toBeVisible();
  };
  await openRow();
  await expect(row.getByText('About 30m', { exact: true })).toBeVisible();
  // It takes the place of the skipped week's banner, and on phone of its Plan this week.
  await expect(pane(page, 'Today').getByText("This week isn't planned", { exact: true })).toHaveCount(0);
  if (phone) await expect(planThis).toHaveCount(0);
  if (phone) {
    for (const name of ['Schedule for Friday, Nov 6 at 5pm: planning', 'Choose a time to plan next week', 'Delete planning task: Plan the week of Nov 9']) {
      await expectTapTarget(row.getByRole('button', { name }));
    }
  }

  // One tap schedules it, with Undo.
  await row.getByRole('button', { name: 'Schedule for Friday, Nov 6 at 5pm: planning' }).click();
  await expect(page.getByText('Planning scheduled for Fri 5pm.')).toBeVisible();
  await expect(row).toHaveCount(0);
  await page.getByRole('button', { name: 'Undo' }).click();
  await openRow();

  // Delete, with Undo.
  await row.getByRole('button', { name: 'Delete planning task: Plan the week of Nov 9' }).click();
  await expect(page.getByText('Planning for the week of Nov 9 deleted.')).toBeVisible();
  await expect(row).toHaveCount(0);
  await page.getByRole('button', { name: 'Undo' }).click();
  await openRow();

  // Now places a block from this minute and opens planning, on Pick tasks with nothing in the Inbox. Save and exit stops
  // it, and the row offers Keep going.
  await row.getByRole('button', { name: 'Choose a time to plan next week' }).click();
  const sheet = page.getByRole('dialog', { name: 'When will you plan next week?' });
  await expect(sheet.getByText('About 30m, a first guess.')).toBeVisible();
  if (phone) {
    for (const name of ['Start planning now', 'Choose another time', 'Change length', 'Close']) await expectTapTarget(sheet.getByRole('button', { name }));
  }
  await sheet.getByRole('button', { name: 'Start planning now' }).click();
  await expect(page.getByText(/^Planning until 10:\d\dam\.$/)).toBeVisible();
  await expect(page.getByText('Nov 9 to 15')).toBeVisible();
  await page.getByRole('button', { name: 'Save and exit' }).click();
  const stopped = page.getByRole('region', { name: 'Finish planning next week' });
  if (phone) await page.getByRole('button', { name: 'Finish planning next week', exact: true }).click();
  await expect(stopped.getByText(/^You stopped on the Pick tasks step\. About 30m left\.$|^Started, not finished\. About 30m left\.$/)).toBeVisible();

  // Keep going, then Finish plan finishes the task: the row is gone for good.
  await stopped.getByRole('button', { name: 'Keep going' }).click();
  await expect(page.getByText('Nov 9 to 15')).toBeVisible();
  await page.getByRole('navigation', { name: 'Planning steps' }).getByRole('button', { name: /Review$/ }).click();
  // Review offers the next planning time, this session's a week on, in one tap.
  const next = page.getByRole('region', { name: 'Next planning' });
  await expect(next.getByText('Same time as today')).toBeVisible();
  await next.getByRole('button', { name: /^Schedule planning for Friday, Nov 13 at 10/ }).click();
  await expect(next.getByText(/^Scheduled for Fri Nov 13, 10/)).toBeVisible();
  await page.getByRole('button', { name: 'Finish plan' }).click();
  await expect(page.getByText('Week planned.')).toBeVisible();
  await expect(pane(page, 'Today').getByRole('heading', { name: 'Today', level: 1 })).toBeVisible();
  await expect(row).toHaveCount(0);
  await expect(stopped).toHaveCount(0);

  // Monday: the week was planned on Friday, so nothing asks.
  await jumpTo(page, chicago('2026-11-09', '08:00'));
  await expect(pane(page, 'Today').getByText(phone ? 'Mon, Nov 9' : 'Monday, Nov 9')).toBeVisible();
  await expect(pane(page, 'Today').getByRole('heading', { name: 'Today', level: 1 })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Plan your week' })).toHaveCount(0);

  // The weekly reminder can be switched off in Settings › Reminders.
  await tab(page, phone, 'Settings');
  const weekly = pane(page, 'Settings').getByRole('checkbox', { name: "Remind me when next week's planning has no time" });
  await expect(weekly).toBeChecked();
  await weekly.click();
  await expect(weekly).not.toBeChecked();
  expect(errors).toEqual([]);
});
