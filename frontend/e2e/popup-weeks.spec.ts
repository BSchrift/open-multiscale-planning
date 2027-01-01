// This week and Next week in the task popup: the same pick Capture and Process make, saved with Save, from the popup
// wherever a task opens it. A task with a day, one in the Inbox and a done one have no weeks to choose.

import { expect, test } from './platform';
import type { Locator, Page, TestInfo } from '@playwright/test';
import { belongsTo, expectNoSideways, expectTapTarget, openInGoal, openSeeded, pane, screenStill, startPlanningOnToday, textSize } from './seed';
import { openBlock, waitingSheet } from './today';
import type { Seed } from './seed';

test.use({ timezoneId: 'America/Chicago' });

const NOW = new Date('2026-11-02T20:00:00Z'); // Monday 2pm
const planned: Seed = { type: 'week_plan', id: 'week:2026-11-02', fields: { week_start: '2026-11-02', finished_at: '2026-11-02T14:00:00Z' } };

const records: Seed[] = [
  { type: 'objective', id: 'g1', fields: { title: 'Look after the house', state: 'active' } },
  { type: 'project', id: 'p1', fields: { objective_id: 'g1', title: 'Garden', state: 'active', start: '2026-10-01', end: '2026-12-15' } },
  { type: 'task', id: 't1', fields: { kind: 'project', project_id: 'p1', title: 'Plan the raised beds', estimate_min: 60 } },
  { type: 'task', id: 't2', fields: { kind: 'project', project_id: 'p1', title: 'Build the raised beds', estimate_min: 180 } },
  { type: 'time_block', id: 'b2', fields: { task_id: 't2', start: '2026-11-02T22:00:00Z', end: '2026-11-02T23:00:00Z', tz: 'America/Chicago' } },
  { type: 'task', id: 'o1', fields: { kind: 'one_off', title: 'Order the seeds', estimate_min: 30 } },
  { type: 'task', id: 'o2', fields: { kind: 'one_off', title: 'Return the drill', estimate_min: 30, schedule: { type: 'once', from: '2026-11-02' }, next_due: '2026-11-02' } },
  { type: 'task', id: 'o3', fields: { kind: 'one_off', title: 'Sweep the path', estimate_min: 30, done_at: '2026-11-02T16:00:00Z' } },
  { type: 'task', id: 'i1', fields: { kind: 'inbox', title: 'Ask about the fence' } },
];

const main = (page: Page) => page.getByRole('navigation', { name: 'Main' });
const popupOf = (page: Page, title: string) => page.locator(`.sheet.taskpop[aria-label="${title}"]`);
const pill = (popup: Locator, week: 'this' | 'next') => popup.getByRole('button', { name: `Add to ${week} week` });
const weeks = (popup: Locator) => popup.getByRole('group', { name: 'Add to a week' });

async function open(page: Page, info: TestInfo, seed = [...records, planned]) {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.clock.install({ time: NOW });
  await openSeeded(page, seed);
  return { errors, phone: info.project.name === 'phone' };
}

/** An area, from its tab, or on phone from More for those with none. */
async function area(page: Page, name: string, phone: boolean) {
  if (phone && ['One offs', 'Done'].includes(name)) {
    await main(page).getByRole('button', { name: 'More' }).click();
    await page.getByRole('button', { name: new RegExp(`^${name}`) }).click();
  } else await main(page).getByRole('button', { name: new RegExp(`^${name}`) }).click();
  await screenStill(page);
}

const unscheduled = async (page: Page, phone: boolean) => (phone ? await waitingSheet(page) : page.getByRole('region', { name: 'Unscheduled' }));

test('adds a task to this week from One offs, where Unscheduled has it, then moves it to the next, with Undo', async ({ page }, info) => {
  const { errors, phone } = await open(page, info);
  await area(page, 'One offs', phone);
  await pane(page, 'One offs').getByRole('button', { name: 'Order the seeds', exact: true }).click();
  let popup = popupOf(page, 'Order the seeds');
  if (phone) {
    await expectTapTarget(pill(popup, 'this'));
    await expectTapTarget(pill(popup, 'next'));
    await expectNoSideways(popup);
  }
  // Add to is a label as Repeats is.
  const colour = (label: Locator) => label.evaluate((e) => getComputedStyle(e).color);
  expect(await colour(popup.locator('.weeklbl'))).toBe(await colour(popup.getByText('Repeats', { exact: true })));
  await pill(popup, 'this').click();
  await expect(pill(popup, 'this')).toHaveAttribute('aria-pressed', 'true');
  await popup.getByRole('button', { name: 'Save' }).click();
  await expect(page.locator('.toast')).toContainText('Saved Order the seeds. Added to this week.');
  await expect(popup).toHaveCount(0);

  await area(page, 'Today', phone);
  const waiting = (await unscheduled(page, phone)).getByRole('button', { name: /^Order the seeds, / }).first();
  await waiting.click();
  popup = popupOf(page, 'Order the seeds');
  await expect(pill(popup, 'this')).toHaveAttribute('aria-pressed', 'true');
  await pill(popup, 'next').click();
  await expect(pill(popup, 'this')).toHaveAttribute('aria-pressed', 'false');
  await popup.getByRole('button', { name: 'Save' }).click();
  await expect(popup).toHaveCount(0);
  await expect(page.getByRole('button', { name: /^Order the seeds, / })).toHaveCount(0);
  // On phone the sheet it was opened from says it.
  await (phone ? page.getByRole('dialog', { name: 'Unscheduled' }) : page.locator('.toast')).getByRole('button', { name: 'Undo' }).click();
  await expect(page.getByRole('button', { name: /^Order the seeds, / }).first()).toBeVisible();
  expect(errors).toEqual([]);
});

test('has the weeks wherever a task opens, but for the Inbox, a day and a done task', async ({ page }, info) => {
  test.setTimeout(90_000);
  const { errors, phone } = await open(page, info);
  /** Its weeks as the popup opens, which is on, or none, and closed again. */
  const check = async (title: string, where: string, on: 'this' | 'next' | 'neither' | 'none') => {
    const popup = popupOf(page, title);
    await expect(popup, where).toBeVisible();
    await expect(weeks(popup), where).toHaveCount(on === 'none' ? 0 : 1);
    if (on !== 'none') for (const week of ['this', 'next'] as const) await expect(pill(popup, week), where).toHaveAttribute('aria-pressed', String(on === week));
    await popup.getByRole('button', { name: 'Cancel' }).click();
    await expect(popup).toHaveCount(0);
  };

  // Today: a block still to come is in this week; a task on the day's list has its day.
  await openBlock(page, page.getByRole(phone ? 'slider' : 'button', { name: /^Build the raised beds, 4pm to 5pm/ }), phone);
  await check('Build the raised beds', 'a block on Today', 'this');
  await pane(page, 'Today').getByRole('button', { name: /^Return the drill/ }).first().click();
  await check('Return the drill', "the day's list", 'none');
  if (!phone) {
    await area(page, 'Week', phone);
    await openBlock(page, page.getByRole('button', { name: /^Build the raised beds, .*4pm to 5pm/ }), phone);
    await check('Build the raised beds', 'a block on Week', 'this');
  }
  await openInGoal(page, 'Look after the house', 'Garden');
  await pane(page, 'Plan').getByRole('button', { name: 'Plan the raised beds', exact: true }).click();
  await check('Plan the raised beds', 'a project', 'neither');
  await area(page, 'One offs', phone);
  await pane(page, 'One offs').getByRole('button', { name: 'Order the seeds', exact: true }).click();
  await check('Order the seeds', 'One offs', 'neither');
  await area(page, 'Done', phone);
  await pane(page, 'Done').getByRole('button', { name: /^Sweep the path/ }).first().click();
  await check('Sweep the path', 'Done', 'none');

  if (phone) await page.getByRole('button', { name: 'Search', exact: true }).click();
  else await main(page).getByRole('button', { name: /^Search/ }).click();
  await page.getByRole('combobox', { name: 'Search' }).fill('Plan the raised');
  await page.getByRole('listbox', { name: 'Search results' }).getByRole('option', { name: /Plan the raised beds/ }).click();
  await check('Plan the raised beds', 'Search', 'neither');
  // On desktop Search is still open behind it: Esc clears what's typed, then closes it.
  if (!phone) {
    await page.keyboard.press('Escape');
    await expect(page.getByRole('combobox', { name: 'Search' })).toHaveValue('');
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog', { name: 'Search' })).toHaveCount(0);
  }

  // An Inbox item gets its week with its home.
  await area(page, 'Inbox', phone);
  await pane(page, 'Inbox').getByRole('button', { name: 'Ask about the fence', exact: true }).click();
  await check('Ask about the fence', 'the Inbox', 'none');
  await pane(page, 'Inbox').getByRole('button', { name: 'Ask about the fence', exact: true }).click();
  await belongsTo(page, popupOf(page, 'Ask about the fence'), 'One offs');
  await check('Ask about the fence', 'the Inbox, given a home', 'neither');
  expect(errors).toEqual([]);
});

test('adds a task to the week from its popup while planning it, which Pick then has in the week', async ({ page }, info) => {
  const { errors } = await open(page, info, records);
  await startPlanningOnToday(page);
  await page.getByRole('navigation', { name: 'Planning steps' }).getByRole('button', { name: /Pick/ }).click();
  await page.getByRole('button', { name: /^Edit task Order the seeds/ }).click();
  const popup = popupOf(page, 'Order the seeds');
  await pill(popup, 'this').click();
  await popup.getByRole('button', { name: 'Save' }).click();
  await expect(popup).toHaveCount(0);
  await expect(page.getByRole('button', { name: /^30m this week: Order the seeds/ })).toBeVisible();
  expect(errors).toEqual([]);
});

test('asks about a block still to come as Save takes its task out of the week, over the popup', async ({ page }, info) => {
  const { errors, phone } = await open(page, info);
  await openInGoal(page, 'Look after the house', 'Garden');
  await pane(page, 'Plan').getByRole('button', { name: 'Build the raised beds', exact: true }).click();
  const popup = popupOf(page, 'Build the raised beds');
  await pill(popup, 'next').click();
  await popup.getByRole('button', { name: 'Save' }).click();
  const ask = page.getByRole('dialog', { name: 'Move Build the raised beds to next week' });
  const take = ask.getByRole('button', { name: 'Take its block off too' });
  await expect(take).toBeFocused();
  await expect(take).toBeInViewport({ ratio: 1 });
  expect(await take.evaluate((e) => { const r = e.getBoundingClientRect(); return e.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)); }), 'over the popup').toBe(true);
  // On desktop it hangs from Save, or stands on it with no room below, inside the popup's sides.
  if (!phone) {
    const [q, p, s] = [(await ask.boundingBox())!, (await popup.boundingBox())!, (await popup.getByRole('button', { name: 'Save' }).boundingBox())!];
    expect(q.x >= p.x && q.x + q.width <= p.x + p.width, 'inside the popup').toBe(true);
    expect(q.y > s.y ? q.y - (s.y + s.height) : s.y - (q.y + q.height)).toBeCloseTo(4, 0);
  }
  await page.screenshot({ path: info.outputPath('ask.png') });
  await page.keyboard.press('Escape');
  await expect(ask).toHaveCount(0);
  await expect(popup).toBeVisible();
  await popup.getByRole('button', { name: 'Save' }).click();
  await take.click();
  await expect(popup).toHaveCount(0);
  await area(page, 'Today', phone);
  await expect(page.getByRole(phone ? 'slider' : 'button', { name: /^Build the raised beds, 4pm/ })).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('phone: at the largest text the weeks wrap inside the popup, a tap each, and Save is in reach', async ({ page }, info) => {
  test.skip(info.project.name !== 'phone', "the phone's text size");
  const { errors } = await open(page, info);
  await area(page, 'One offs', true);
  await textSize(page, 53);
  await pane(page, 'One offs').getByRole('button', { name: 'Order the seeds', exact: true }).click();
  const popup = popupOf(page, 'Order the seeds');
  for (const control of [pill(popup, 'this'), pill(popup, 'next'), popup.getByRole('button', { name: 'Save' })]) {
    await control.scrollIntoViewIfNeeded();
    await expect(control).toBeInViewport({ ratio: 1 });
    await expectTapTarget(control);
  }
  await expectNoSideways(popup);
  await pill(popup, 'this').click();
  await page.screenshot({ path: info.outputPath('largest.png') });
  await popup.getByRole('button', { name: 'Save' }).click();
  await expect(page.locator('.toast')).toContainText('Saved Order the seeds.');
  expect(errors).toEqual([]);
});
