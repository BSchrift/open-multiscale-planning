// What waits on Today besides the day's blocks: one offs dated today, work that didn't get done, the week's count of what's to
// schedule, and Welcome back after time away.

import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { expectTapTarget, openSeeded, pane, readRecord } from './seed';
import { openStrip, waitingSheet } from './today';
import type { Seed } from './seed';

test.use({ timezoneId: 'America/Chicago' });

const NOW = new Date('2026-11-02T20:00:00Z'); // Monday 2pm in Chicago.
const chicago = (month: number, day: number, time: string) => {
  const [h, m] = time.split(':').map(Number);
  // Chicago is six hours behind UTC in November, and five in October, before the clocks change on November 1.
  return new Date(Date.UTC(2026, month - 1, day, h! + (month === 11 ? 6 : 5), m ?? 0)).toISOString().replace('.000Z', 'Z');
};
const at = (day: number, time: string) => chicago(11, day, time);
const october = (day: number, time: string) => chicago(10, day, time);

const planned: Seed = { type: 'week_plan', id: 'week:2026-11-02', fields: { week_start: '2026-11-02', finished_at: at(2, '08:00') } };
const project: Seed = { type: 'project', id: 'p', fields: { title: 'Annual report', state: 'active', start: '2026-10-01', end: '2026-12-31' } };
const report: Seed = { type: 'task', id: 't1', fields: { kind: 'project', project_id: 'p', title: 'Write the report', estimate_min: 180 } };
const notes: Seed = { type: 'task', id: 't3', fields: { kind: 'project', project_id: 'p', title: 'Read the notes', estimate_min: 60 } };
const block = (id: string, task: string, start: string, end: string): Seed => ({ type: 'time_block', id, fields: { task_id: task, start, end, tz: 'America/Chicago' } });
const notDone = (id: string, answered: string): Seed => ({ type: 'block_outcome', id: `outcome:${id}`, fields: { result: 'not', answered_at: answered } });

async function open(page: Page, records: Seed[]) {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.clock.install({ time: NOW });
  await openSeeded(page, records);
  return errors;
}

const tab = (page: Page, name: string) => page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name, exact: true }).click();

test("a one off dated today is on the day's list, and its popup's Schedule… places it from Week, which takes it off the list", async ({ page }, info) => {
  test.skip(info.project.name === 'phone', "The phone's day list is day-list.spec.ts's");
  const fence: Seed = { type: 'task', id: 't2', fields: { kind: 'one_off', title: 'Paint the fence', estimate_min: 60, schedule: { type: 'once', from: '2026-11-02' }, next_due: '2026-11-02' } };
  const errors = await open(page, [planned, fence]);
  const list = page.getByRole('region', { name: 'For today' });
  await expect(list.getByRole('checkbox', { name: 'Paint the fence done' })).toBeVisible();
  await list.getByRole('button', { name: 'Paint the fence, One off, 1 hour' }).click();
  await page.getByRole('dialog', { name: 'Paint the fence' }).getByRole('button', { name: 'Schedule…' }).click();
  await page.getByRole('menu', { name: 'Schedule' }).getByRole('menuitem', { name: 'Choose a time…' }).click();
  await expect(pane(page, 'Week')).toBeVisible();
  await page.getByRole('button', { name: 'Place here' }).click();
  await expect(page.getByText(/^Placed Paint the fence, /)).toBeVisible();
  // Placed, it's on the calendar, so no longer on the day's list.
  await tab(page, 'Today');
  await expect(page.getByRole('heading', { name: 'Today', level: 1 })).toBeVisible();
  await expect(list).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("work that didn't get done is a To schedule card: a suggested time places it with Undo, Drop gives it up with Undo, and work passed over at planning asks Keep or Drop first", async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  const errors = await open(page, [
    planned,
    project,
    report,
    notes,
    // Not done this morning, after this week was planned.
    block('b1', 't1', at(2, '09:00'), at(2, '10:00')),
    notDone('b1', at(2, '10:00')),
    // Not done last week, and not picked when this week was planned.
    block('b3', 't3', october(28, '09:00'), october(28, '10:00')),
    notDone('b3', october(28, '10:00')),
  ]);
  // On phone, in the sheet behind Today's row of what's waiting for a time; on desktop, in To schedule above the day.
  if (phone) await expect(page.getByRole('button', { name: '2 to schedule' })).toBeVisible();
  const lane = phone ? await waitingSheet(page) : page.getByRole('region', { name: 'To schedule' });
  await expect(page.getByText("2 tasks that didn't get done.")).toHaveCount(0);
  const reportCard = lane.getByRole('button', { name: 'Write the report, Project, 1h, Not done today, to schedule' });
  const notesCard = lane.getByRole('button', { name: 'Read the notes, Project, 1h, Still want this?, to schedule' });
  await expect(reportCard).toBeVisible();
  const actions = (title: string) => (phone ? page.getByRole('dialog', { name: title }) : page.getByRole('group', { name: title }));

  // Passed over, it asks before offering a time.
  await notesCard.click();
  const asks = actions('Read the notes');
  await expect(asks.getByText('Still want this?')).toBeVisible();
  await expect(asks.getByRole('group', { name: 'Suggested times for Read the notes' })).toHaveCount(0);
  if (phone) for (const name of ['Keep', 'Drop']) await expectTapTarget(asks.getByRole('button', { name, exact: true }));
  await page.screenshot({ path: info.outputPath(`still-want-${info.project.name}.png`) });
  await asks.getByRole('button', { name: 'Keep', exact: true }).click();
  await expect(page.getByText('Kept Read the notes.')).toBeVisible();
  await expect(asks.getByRole('group', { name: 'Suggested times for Read the notes' })).toBeVisible();
  await asks.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(lane.getByRole('button', { name: 'Read the notes, Project, 1h, Not done Oct 28, to schedule' })).toBeVisible();

  await reportCard.click();
  const offer = actions('Write the report').getByRole('group', { name: 'Suggested times for Write the report' }).getByRole('button').first();
  if (phone) await expectTapTarget(offer);
  await offer.click();
  await expect(page.getByText(/^Placed Write the report, /)).toBeVisible();
  await expect(reportCard).toHaveCount(0);
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(reportCard).toBeVisible();

  // Drop keeps the task in history as dropped, as Drop in planning does, rather than deleting it.
  await reportCard.click();
  await actions('Write the report').getByRole('button', { name: 'Drop', exact: true }).click();
  await expect(page.getByText('Dropped Write the report.')).toBeVisible();
  await expect(reportCard).toHaveCount(0);
  await expect.poll(async () => (await readRecord(page, 'task', 't1'))?.cancelled_at).toBeTruthy();
  expect((await readRecord(page, 'task', 't1'))?.deleted_at).toBeUndefined();
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(reportCard).toBeVisible();
  await expect.poll(async () => (await readRecord(page, 'task', 't1'))?.cancelled_at ?? null).toBeNull();
  expect(errors).toEqual([]);
});

test("on a planned week, what changed since it was planned leads the phone's To schedule sheet and ends desktop Week's summary card", async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  // A version 7 id, as the app makes them, carries when it was made: one from before the plan was finished, one after.
  const madeAt = (iso: string) => {
    const hex = Date.parse(iso).toString(16).padStart(12, '0');
    return `${hex.slice(0, 8)}-${hex.slice(8)}-7000-8000-000000000000`;
  };
  const errors = await open(page, [
    planned,
    project,
    report,
    notes,
    // Unanswered: yesterday's, which the phone's check-in row counts, and this morning's, which this week's line counts.
    block('b5', 't1', at(1, '09:00'), at(1, '10:00')),
    block('b6', 't3', at(2, '09:00'), at(2, '10:00')),
    { type: 'task', id: madeAt(at(2, '07:00')), fields: { kind: 'inbox', title: 'Buy stamps' } },
    { type: 'task', id: madeAt(at(2, '12:00')), fields: { kind: 'inbox', title: 'Call the plumber' } },
  ]);
  if (phone) {
    const group = (await waitingSheet(page)).getByRole('region', { name: 'Since you planned, Mon Nov 2' });
    await expect(group.getByText('Check in on 1 missed block')).toBeVisible();
    await expect(group.getByText('1 new in the Inbox')).toBeVisible();
    const process = group.getByRole('button', { name: 'Process 1 new' });
    await expectTapTarget(process);
    await process.click();
    await expect(page.getByText('Call the plumber')).toBeVisible();
  } else {
    // Two missed blocks ask together by themselves, once Today has read them; put off, the line keeps a way back.
    const asking = page.getByRole('dialog', { name: '2 missed blocks' });
    await expect(asking).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(asking).toHaveCount(0);
    await tab(page, 'Week');
    const used = page.getByRole('region', { name: "How this week's time is used" });
    await expect(used.getByText('Since you planned, Mon Nov 2: 1 missed block, 1 new in the Inbox')).toBeVisible();
    await used.getByRole('button', { name: 'Check in on 1 missed block' }).click();
    await expect(page.getByRole('dialog', { name: '1 missed block' })).toBeVisible();
  }
  expect(errors).toEqual([]);
});

test("on phone, To schedule's count is the week's, on Today's strip footer as on Plan's This week, and its sheet lists the day shown, leaving what has a day to the day's list", async ({ page }, info) => {
  // Desktop's Today keeps the day's To schedule above the day, and its Plan has no This week card.
  test.skip(info.project.name !== 'phone', "the strip footer and Plan's week cards are the phone's");
  const shot = (name: string, scheme: string) => info.outputPath(`week-count-${name}-${info.project.name}-${scheme}.png`);
  const bill: Seed = { type: 'task', id: 'o1', fields: { kind: 'one_off', title: 'Pay the bill', estimate_min: 15, schedule: { type: 'once', from: '2026-11-03' } } };
  const bank: Seed = { type: 'task', id: 'o2', fields: { kind: 'one_off', title: 'Call the bank', estimate_min: 30, schedule: { type: 'once', from: '2026-11-05' } } };
  const errors = await open(page, [
    planned,
    project,
    report,
    notes,
    bill,
    bank,
    // Picked for the week, with no day of its own.
    { type: 'week_pick', id: 'pick:2026-11-02:t3', fields: { week_start: '2026-11-02', task_id: 't3', minutes: 60 } },
    // Not done this morning, so it needs a new time.
    block('b1', 't1', at(2, '09:00'), at(2, '10:00')),
    notDone('b1', at(2, '10:00')),
  ]);
  // The strip footer counts the week's, whichever day is shown: the pick and the work needing a new time. The one offs
  // with a day are on their days' lists instead.
  const count = page.getByRole('button', { name: '2 to schedule this week', exact: true });
  await expect(count).toBeVisible();
  await (await openStrip(page)).getByRole('button', { name: /^Wed Nov 4/ }).tap();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Wednesday');
  await expect(count).toBeVisible();
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    await page.screenshot({ path: shot('footer', scheme) });
  }
  await count.click();
  const sheet = page.getByRole('dialog', { name: 'To schedule' });
  // The sheet's count is the footer's, with the time it all takes, the hour that didn't get done too.
  await expect(sheet.getByText('2 · 2h')).toBeVisible();
  await expect
    .poll(() => sheet.getByRole('region').evaluateAll((all) => all.map((x) => x.getAttribute('aria-label'))))
    .toEqual(['Waiting for Wednesday, Nov 4']);
  await expect(sheet.getByRole('region', { name: 'Waiting for Wednesday, Nov 4' }).getByRole('button', { name: /^Write the report, Project, 1h, Not done today/ })).toBeVisible();
  await expect(sheet.getByRole('region', { name: 'Waiting for Wednesday, Nov 4' }).getByRole('button', { name: /^Read the notes, Project/ })).toBeVisible();
  await expect(sheet.getByRole('button', { name: /^(Pay the bill|Call the bank), / })).toHaveCount(0);
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    await page.screenshot({ path: shot('sheet', scheme) });
  }
  await page.emulateMedia({ colorScheme: 'light' });
  await sheet.getByRole('button', { name: 'Close' }).click();
  // Plan's This week says the same number.
  await tab(page, 'Plan');
  const card = page.getByRole('region', { name: 'This week' });
  await expect(card.getByText(/, 2 to schedule\.$/)).toBeVisible();
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    await card.screenshot({ path: shot('plan', scheme) });
  }
  expect(errors).toEqual([]);
});

test('after a week away Today opens on Welcome back; returning the missed blocks leads to Pick one thing for today, and the pick waits in Next up', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  const fence: Seed = { type: 'task', id: 't2', fields: { kind: 'one_off', title: 'Paint the fence', estimate_min: 60 } };
  // Two weeks ago, never answered, with nothing answered since.
  const errors = await open(page, [project, report, fence, block('b1', 't1', october(20, '09:00'), october(20, '10:00'))]);
  await expect(page.getByRole('heading', { name: 'Welcome back', level: 1 })).toBeVisible();
  await expect(page.getByText('Your plan from before the break has passed.', { exact: true })).toBeVisible();
  const back = page.getByRole('button', { name: 'Return them and continue' });
  if (phone) await expectTapTarget(back);
  await page.screenshot({ path: info.outputPath(`welcome-back-${info.project.name}.png`) });
  await back.click();

  await expect(page.getByRole('heading', { name: 'Pick one thing for today', level: 1 })).toBeVisible();
  // One from each project or One offs.
  const pick = page.getByRole('button', { name: /^Paint the fence/ });
  await expect(page.getByRole('button', { name: /^Write the report/ })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Plan the rest of the week instead' })).toBeVisible();
  if (phone) await expectTapTarget(pick);
  await pick.click();

  // Picking skips planning this week, and the pick leads Next up: on phone, Start something's in the free time.
  await expect(page.getByRole('heading', { name: 'Today', level: 1 })).toBeVisible();
  if (phone) await page.getByRole('button', { name: 'Start something' }).click();
  else await expect(page.getByText("This week isn't planned", { exact: true })).toBeVisible();
  const next = page.getByRole('region', { name: 'Next up' });
  await expect(next.getByText('Your pick for today')).toBeVisible();
  await expect(next.getByRole('button', { name: /^Start / }).first()).toHaveAccessibleName('Start Paint the fence');
  // The missed block went back to its project: it isn't asked about again.
  await expect(page.getByRole('heading', { name: 'Welcome back' })).toHaveCount(0);
  await expect(page.getByRole('dialog', { name: /^Block ended|missed/ })).toHaveCount(0);
  expect(errors).toEqual([]);
});
