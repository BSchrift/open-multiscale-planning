import { expect, test } from '../platform';
import type { Page } from '@playwright/test';
import { startPlanningThenUndo } from '../seed';
import { askOnBlock, openStrip } from '../today';
import { addProject, chicago, firstRun, jumpTo, pane, slide, start, tab, TZ } from './journey';

// Five weeks of planning and answering blocks, where Monday evenings never hold and Tuesday evenings always do.
// Analytics then shows what those answers add up to, and stopping Monday evenings moves Schedule's suggestion.

test.use({ timezoneId: TZ, actionTimeout: 15_000 });

const MONDAYS = ['2026-11-02', '2026-11-09', '2026-11-16', '2026-11-23', '2026-11-30'];
const ORDINALS = ['one', 'two', 'three', 'four', 'five', 'six'];
const nextDay = (day: string) => new Date(Date.parse(`${day}T12:00:00Z`) + 86_400_000).toISOString().slice(0, 10);

/** Plans this week from Today: picks, Place the rest at suggested times, Review, Finish. Returns where they went. */
async function planWeek(page: Page, phone: boolean, picks: readonly string[]) {
  await tab(page, phone, 'Today');
  // Nothing in the Inbox, so planning opens on Pick tasks.
  await startPlanningThenUndo(page);
  // With no aim and nothing that needs you, the draft starts under Other projects, and opens in place.
  await page.getByRole('button', { name: /^Show Finish the first draft, \d+ tasks$/ }).click();
  const project = page.getByRole('region', { name: 'Finish the first draft' });
  for (const t of picks) await project.getByRole('button', { name: new RegExp(`^Add .*to this week: ${t}$`) }).click();
  const steps = page.getByRole('tablist', { name: 'Planning steps' });
  await steps.getByRole('tab', { name: /Schedule/ }).click();
  if (phone) {
    await page.getByRole('button', { name: /^All picked tasks/ }).click();
    await page.getByRole('dialog', { name: 'All picked tasks' }).getByRole('button', { name: 'Place the rest at suggested times' }).click();
  } else {
    await page.getByRole('button', { name: 'Place the rest at suggested times' }).click();
  }
  await steps.getByRole('tab', { name: /Review/ }).click();
  await page.getByRole('button', { name: 'Finish plan' }).click();
  await expect(page.getByText(/^Planned the week/)).toBeVisible();
}

/** Answers the block that just ended, which asks on whatever page is showing, or on phone on itself, on Today's day. */
async function answer(page: Page, phone: boolean, title: string, result: 'Done' | 'Not done') {
  if (phone) {
    await tab(page, phone, 'Today');
    await (await askOnBlock(page, new RegExp(`^${title}, `))).getByRole('button', { name: result, exact: true }).click();
    await expect(page.getByRole('region', { name: "Today's timeline" }).getByRole('button', { name: new RegExp(result === 'Done' ? `^${title}, .*Done\\.` : `^Not done, ${title}, `) })).toBeVisible();
    return;
  }
  const prompt = page.getByRole('dialog', { name: 'Block ended' });
  await expect(prompt.getByText(title)).toBeVisible();
  await prompt.getByRole('button', { name: result, exact: true }).click();
  await expect(prompt).toHaveCount(0);
}

test('weeks of answered blocks add up in Analytics, and a pattern changes Schedule', async ({ page }, info) => {
  test.setTimeout(300_000);
  const phone = info.project.name === 'phone';
  const errors = await start(page, chicago(MONDAYS[0]!, '08:00'));
  await firstRun(page, 'Write a novel');
  // Finish plan would place each next week's planning a week on, Monday morning, which makes Monday the fuller day and
  // moves the first pick off Monday evening. With the planning reminder off it places none, so each week plans as the
  // first does.
  await tab(page, phone, 'Settings');
  await pane(page, 'Settings').getByRole('checkbox', { name: "Remind me when next week's planning has no time" }).click();
  await tab(page, phone, 'Goals');
  const project = await addProject(page, phone, 'Write a novel', 'Finish the first draft', '2027-03-26');
  await project.getByRole('button', { name: 'Add task', exact: true }).click();
  const editor = page.getByRole('dialog', { name: 'Add task' });
  for (const n of ORDINALS) {
    for (const title of [`Draft chapter ${n}`, `Notes for chapter ${n}`]) {
      await editor.getByLabel('Title').fill(title);
      await slide(editor.getByRole('slider', { name: 'Time estimate' }), 12, '1h');
      await editor.getByRole('button', { name: 'Add', exact: true }).click();
      await expect(editor.getByRole('status')).toHaveText(`Added ${title}.`);
    }
  }
  await editor.getByRole('button', { name: 'Close' }).click();

  for (const [i, monday] of MONDAYS.entries()) {
    const [draft, notes] = [`Draft chapter ${ORDINALS[i]}`, `Notes for chapter ${ORDINALS[i]}`];
    if (i > 0) await jumpTo(page, chicago(monday, '08:00'));
    await planWeek(page, phone, [draft, notes]);

    // The week follows the new week, and shows where the picks went: Week on desktop, and on phone Today, which draws
    // the week's strip over the day.
    await tab(page, phone, phone ? 'Today' : 'Week');
    if (phone) {
      await expect(pane(page, 'Today').getByRole('region', { name: /^This week, / })).toBeVisible();
      // The strip opens on today, Monday, whose block still to come is a slider on the day.
      await expect(page.getByRole('slider', { name: new RegExp(`^${draft}, 5pm to 6pm, Project\\.`) })).toBeVisible();
    } else {
      await expect(pane(page, 'Week').getByRole('heading', { name: 'This week' })).toBeVisible();
      await expect(page.getByRole('button', { name: new RegExp(`^${draft}, Mon .*, 5pm to 6pm, Project\\.`) })).toBeVisible();
      await expect(page.getByRole('button', { name: new RegExp(`^${notes}, Tue .*, 5pm to 6pm, Project\\.`) })).toBeVisible();
    }

    await jumpTo(page, chicago(monday, '18:01'));
    await answer(page, phone, draft, 'Not done');
    await jumpTo(page, chicago(nextDay(monday), '18:01'));
    await answer(page, phone, notes, 'Done');
  }

  // Analytics for the fifth week, then the stretch so far.
  await tab(page, phone, 'Analytics');
  const a = pane(page, 'Analytics');
  await expect(a.getByText('Nov 30 to Dec 6')).toBeVisible();
  await expect(a.getByRole('region', { name: 'Time by goal, and One offs' }).getByText('1h worked of 2h planned', { exact: true }).first()).toBeVisible();
  await expect(a.getByRole('meter', { name: 'Project tasks' })).toHaveAttribute('aria-valuetext', '50% of 2 blocks done or partly');
  await a.getByRole('button', { name: 'Previous week' }).click();
  await expect(a.getByText('Nov 23 to 29')).toBeVisible();
  await expect(a.getByRole('region', { name: 'Time by goal, and One offs' }).getByText('1h worked of 2h planned', { exact: true }).first()).toBeVisible();

  await a.getByRole('radio', { name: 'This stretch' }).click();
  await expect(a.getByText('Oct 1 to Dec 31')).toBeVisible();
  await expect(a.getByRole('meter', { name: 'Project tasks' })).toHaveAttribute('aria-valuetext', '50% of 10 blocks done or partly');
  await expect(a.getByText('Monday evenings rarely hold: 0 of the last 5 blocks were done.')).toBeVisible();
  await expect(a.getByText('Tuesday evenings hold best: 5 of the last 5 blocks were done.')).toBeVisible();
  await a.getByRole('button', { name: 'Stop suggesting them' }).click();
  await expect(a.getByText('Monday evenings are no longer suggested.')).toBeVisible();

  // The next Monday, Schedule no longer suggests the evening that never held. Before 7am, all of Monday is still ahead.
  await jumpTo(page, chicago('2026-12-07', '06:30'));
  await planWeek(page, phone, ['Draft chapter six']);
  await tab(page, phone, phone ? 'Today' : 'Week');
  if (phone) {
    await expect(pane(page, 'Today').getByRole('region', { name: /^This week, / })).toBeVisible();
    // Placed on some day, which the strip says has an hour planned, and not on Monday evening: today, which Today shows.
    const strip = await openStrip(page);
    await expect(strip.getByRole('button', { name: /, 1h planned(, |$)/ })).toHaveCount(1);
    await expect(page.getByRole('heading', { name: 'Today', level: 1 })).toBeVisible();
    await expect(page.getByRole('region', { name: "Today's timeline" }).getByRole('slider', { name: /^Draft chapter six, ([5-9]|1[01])(:\d\d)?pm to/ })).toHaveCount(0);
  } else {
    const placed = page.getByRole('button', { name: /^Draft chapter six, / });
    await expect(placed).toBeVisible();
    // Every earlier week put the first pick on Monday at 5pm.
    await expect(placed).not.toHaveAccessibleName(/^Draft chapter six, Mon Dec 7, ([5-9]|1[01])(:\d\d)?pm/);
  }
  expect(errors).toEqual([]);
});
