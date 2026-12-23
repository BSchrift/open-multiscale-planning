import { expect, test } from './platform';
import type { Page } from '@playwright/test';
import { processTo } from './journeys/journey';
import { expectTapTarget, openSeeded, planPrompt, readRecord, seed, startPlanningThenUndo } from './seed';
import type { Seed } from './seed';

// Weekly planning's steps around Pick tasks, which pick.spec.ts and planning.spec.ts cover: moving between the steps,
// the Inbox step, Schedule's practice choices and Review.

test.use({ timezoneId: 'America/Chicago' });

const NOW = new Date('2026-11-02T20:00:00Z'); // Monday 2pm in Chicago, with this week not yet planned.
const WEEK = '2026-11-02';

const records: Seed[] = [
  { type: 'project', id: 'report', fields: { title: 'Write the report', state: 'active', start: '2026-10-01', end: '2026-12-15', weekly_aim: 120 } },
  { type: 'milestone', id: 'm1', fields: { project_id: 'report', title: 'Draft chapters', due: '2026-11-20' } },
  { type: 'task', id: 't1', fields: { kind: 'project', project_id: 'report', milestone_id: 'm1', title: 'Write chapter one', estimate_min: 120 } },
  { type: 'week_pick', id: `pick:${WEEK}:t1`, fields: { week_start: WEEK, task_id: 't1', minutes: 120 } },
  { type: 'practice', id: 'pr', fields: { title: 'Morning stretch', target_min: 30, per: 'day', days: [1, 2], preferred_times: [420], state: 'active' } },
];
const inboxItem: Seed = { type: 'task', id: 'i1', fields: { kind: 'inbox', title: 'Rake the leaves' } };

const steps = (page: Page) => page.getByRole('tablist', { name: 'Planning steps' });
const current = (page: Page) => steps(page).locator('[aria-selected="true"]');

async function open(page: Page, extra: readonly Seed[] = []) {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.clock.install({ time: NOW });
  await openSeeded(page, [...records, ...extra]);
  await startPlanningThenUndo(page);
  return errors;
}

test('the tabs move between the steps, each main button names what comes next, and phone has Back beside it', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  // The Inbox's item and Schedule's pick to place are counted on their tabs, in words.
  const errors = await open(page, [inboxItem]);
  const buttons = page.locator(phone ? '.framebar' : '.frameacts');
  const next = buttons.locator('[data-continue]');
  await expect(current(page)).toHaveText('Inbox · 1 to sort');
  // The Inbox has an item, so Process it is the one filled button, with Continue beside it.
  await expect(next).toHaveText('Process 1 item');
  const past = buttons.getByRole('button', { name: 'Continue to picking tasks' });
  await expect(page.locator('.planframe .btn.pri')).toHaveText(['Process 1 item']);
  await expect(page.getByRole('button', { name: /^(Previous|Next) step$/ })).toHaveCount(0);
  if (phone) {
    const header = ['Save and exit', 'Previous week', 'Next week', 'Capture a task'].map((name) => page.locator('.framerow').getByRole('button', { name }));
    const [a, b] = [(await past.boundingBox())!, (await next.boundingBox())!];
    expect(a.y + a.height, 'Continue on the same line as Process').toBeCloseTo(b.y + b.height, 0);
    for (const target of [next, past, ...header, ...(await steps(page).getByRole('tab').all())]) await expectTapTarget(target);
  }
  await past.click();
  await expect(current(page)).toHaveText('Pick tasks');
  // On the keyboard the arrows move along the tabs and Enter opens one.
  await steps(page).getByRole('tab', { name: 'Pick tasks' }).focus();
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('Enter');
  await expect(current(page)).toHaveText('Inbox · 1 to sort');
  await steps(page).getByRole('tab', { name: 'Schedule' }).click();
  await expect(current(page)).toHaveText(/^Schedule · \d to place$/);
  await expect(next).toHaveText('Continue to review');
  await next.click();
  await expect(current(page)).toHaveText('Review');
  await expect(next).toHaveText('Finish plan');
  if (phone) await buttons.getByRole('button', { name: 'Back' }).click();
  else await steps(page).getByRole('tab', { name: 'Schedule' }).click();
  await expect(current(page)).toHaveText(/^Schedule · \d to place$/);
  expect(errors).toEqual([]);
});

test('the week arrows keep focus as the week changes, so a second press goes on', async ({ page }) => {
  await open(page);
  const next = page.getByRole('button', { name: 'Next week' });
  await next.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('group', { name: 'Change week' })).toContainText('Nov 9 to 15');
  await expect(steps(page)).toBeVisible();
  await expect(next).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('group', { name: 'Change week' })).toContainText('Nov 16 to 22');
  await expect(next).toBeFocused();
});

test('the Inbox step processes into the plan for the week being planned, then moves on to Pick tasks with focus on it', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  const errors = await open(page, [inboxItem]);
  await expect(current(page)).toHaveText(/^Inbox · 1 to sort$/);
  await page.getByRole('button', { name: 'Process 1 item' }).click();
  const card = page.getByRole('dialog', { name: 'Process Inbox' });
  await expect(card.getByRole('heading', { name: 'Rake the leaves', level: 1 })).toBeVisible();
  // The week planned and the one after, on the pill line every week choice uses: This week and Next week, each saying
  // its dates.
  const toggle = card.getByRole('button', { name: 'Add to this week, Nov 2 to 8', exact: true });
  await expect(toggle).toHaveText('This week');
  await expect(card.getByRole('button', { name: 'Add to next week, Nov 9 to 15', exact: true })).toHaveText('Next week');
  await expect(toggle).toHaveAttribute('aria-pressed', 'false');
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-pressed', 'true');
  await processTo(page, phone, 'Write the report');
  await expect(page.locator('.toast')).toContainText('Added Rake the leaves to Write the report, under Draft chapters and to the plan.');

  // The only item, so Process closes itself, and planning moves on to Pick tasks, with focus on its heading. The Inbox's
  // tab is muted with no number.
  await expect(card).toHaveCount(0);
  await expect(page.getByRole('heading', { name: /^Pick tasks/, level: 2 })).toBeFocused();
  await expect(steps(page).getByRole('tab', { name: 'Inbox, nothing to decide' })).toHaveText('Inbox');
  // In the week, an hour since it had no estimate, waiting for a time.
  expect(await readRecord(page, 'week_pick', `pick:${WEEK}:i1`)).toMatchObject({ week_start: WEEK, task_id: 'i1', minutes: 60 });
  expect(await readRecord(page, 'task', 'i1')).toMatchObject({ kind: 'project', project_id: 'report' });
  expect(errors).toEqual([]);
});

test('Skip a practice this week takes its sessions out of the week, and Include this week puts them back', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  const errors = await open(page);
  await steps(page).getByRole('tab', { name: 'Schedule' }).click();
  let list = page.locator('.planning');
  if (phone) {
    await page.getByRole('button', { name: /^All picked tasks, / }).click();
    list = page.getByRole('dialog', { name: 'All picked tasks' });
    await expect(list.getByRole('heading', { name: 'Skip a practice this week' })).toBeVisible();
  } else {
    const more = page.getByRole('button', { name: 'Skip a practice this week' });
    await expect(more).toHaveAttribute('aria-expanded', 'false');
    await more.click();
  }
  // Both its sessions landed at their set time on opening; skipped and included again, it waits to be placed.
  await expect(list.getByText('1 to place · 2 at their set times')).toBeAttached();
  const skip = list.getByRole('button', { name: 'Skip this week, Morning stretch' });
  if (phone) await expectTapTarget(skip);
  await skip.click();
  const include = list.getByRole('button', { name: 'Include this week, Morning stretch' });
  await expect(include).toBeVisible();
  await expect(list.getByText('0 of 1 placed')).toBeAttached();
  expect(await readRecord(page, 'week_plan', `week:${WEEK}`)).toMatchObject({ skipped_practices: ['pr'] });
  await include.click();
  await expect(list.getByRole('button', { name: 'Skip this week, Morning stretch' })).toBeVisible();
  await expect(list.getByText('0 of 2 placed')).toBeAttached();
  expect(errors).toEqual([]);
});

test("desktop: Yes on Schedule's practice question keeps the new time on that day in future weeks", async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'The grid is the desktop layout');
  // Morning stretch is already placed on both its days, Tuesday and Wednesday, at 7am in Chicago.
  const errors = await open(page, [
    { type: 'time_block', id: 's1', fields: { practice_id: 'pr', start: '2026-11-03T13:00:00Z', end: '2026-11-03T13:30:00Z', tz: 'America/Chicago' } },
    { type: 'time_block', id: 's2', fields: { practice_id: 'pr', start: '2026-11-04T13:00:00Z', end: '2026-11-04T13:30:00Z', tz: 'America/Chicago' } },
  ]);
  await steps(page).getByRole('tab', { name: 'Schedule' }).click();
  await page.getByRole('group', { name: /^Morning stretch, Tue Nov 3, 7am to 7:30am, Practice\./ }).focus();
  await page.keyboard.press('ArrowDown');
  const ask = page.getByRole('group', { name: 'Use 7:15am in future weeks too?' });
  await expect(ask.getByRole('button')).toHaveText(['No, just this week', 'Yes, on Tuesdays', 'Yes, on Tuesdays and Wednesdays']);
  await ask.getByRole('button', { name: 'Yes, on Tuesdays', exact: true }).click();
  await expect(page.getByText('Changed Morning stretch to 7:15am on Tuesdays.')).toBeVisible();
  await expect(ask).toHaveCount(0);
  // Tuesday's own time, by weekday from Monday; Wednesday keeps the practice's 7am.
  const times = (await readRecord(page, 'practice', 'pr'))?.day_times as (number | null)[];
  expect(times[1]).toBe(435);
  expect(times[2]).not.toBe(435);
  expect(errors).toEqual([]);
});

test('Review says whether each aim is reached, the weekly one offs aim among them, and Undo takes the finish back', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  const errors = await open(page, [
    // Write the report's 2h is placed on Tuesday, 9 to 11am in Chicago, so its aim is reached.
    { type: 'time_block', id: 'b1', fields: { task_id: 't1', start: '2026-11-03T15:00:00Z', end: '2026-11-03T17:00:00Z', tz: 'America/Chicago' } },
    { type: 'settings', id: 'settings', fields: { one_offs_weekly_aim: 60 } },
  ]);
  await steps(page).getByRole('tab', { name: 'Review' }).click();
  const aims = page.getByRole('region', { name: 'Aims' }).getByRole('listitem');
  await expect(aims.filter({ hasText: 'Write the report' })).toContainText('2h of 2hReached');
  await expect(aims.filter({ hasText: 'One offs' })).toContainText('0m of 1hNot reached');

  // The aim taken off in Settings, on this device or another, Review follows.
  await seed(page, [{ type: 'settings', id: 'settings', fields: { one_offs_weekly_aim: null } }]);
  await expect(aims.filter({ hasText: 'One offs' })).toHaveCount(0);
  await (phone ? page.locator('.framebar').getByRole('button', { name: 'Finish plan' }) : page.getByRole('button', { name: 'Finish plan' })).click();
  await expect(steps(page)).toHaveCount(0);
  const toast = page.locator('.toast');
  await expect(toast).toContainText('Planned the week');
  expect(await readRecord(page, 'week_plan', `week:${WEEK}`)).toHaveProperty('finished_at', expect.any(String));
  await toast.getByRole('button', { name: 'Undo' }).click();
  // Not planned again, so Today asks for it.
  await expect(planPrompt(page)).toBeVisible();
  expect((await readRecord(page, 'week_plan', `week:${WEEK}`))?.finished_at ?? null).toBeNull();
  expect(errors).toEqual([]);
});
