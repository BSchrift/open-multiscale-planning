import { expect, onMac, test } from './platform';
import type { Page } from '@playwright/test';
import { historyChanges } from '../src/core/history-testing';
import { expectTapTarget, openCurrentPlan, openSeeded, openWithHistory, pane, readRecord } from './seed';
import type { Seed } from './seed';

// Stretch planning's cadence choices and its way through the steps, beyond plan.spec.ts and the next-stretch journey.

test.use({ timezoneId: 'America/Chicago' });

// Monday Nov 2, 2026, 2pm. Calendar quarters: this stretch is Oct 1 to Dec 31, the next Jan 1 to Mar 31.
const NOW = new Date('2026-11-02T20:00:00Z');

const records: Seed[] = [
  { type: 'objective', id: 'g1', fields: { title: 'Learn to bake bread', state: 'active' } },
  { type: 'project', id: 'p1', fields: { objective_id: 'g1', title: 'Bake a sourdough loaf', state: 'active', start: '2026-10-01', end: '2027-06-30' } },
  { type: 'milestone', id: 'm1', fields: { project_id: 'p1', title: 'First loaf', due: '2027-01-20' } },
  { type: 'task', id: 't1', fields: { kind: 'project', project_id: 'p1', milestone_id: 'm1', title: 'Shape the dough', estimate_min: 120 } },
];
// This stretch has been planned, so planning is for the next one.
const planned: Seed = { type: 'settings', id: 'settings', fields: { plan_stretch: { last_planned: '2026-10-01' } } };
const noCadence: Seed = { type: 'settings', id: 'settings', fields: { plan_cadence: null } };

const steps = (page: Page) => page.getByRole('navigation', { name: 'Planning steps' });
const heading = (page: Page, name: string | RegExp) => page.getByRole('heading', { name });
/** A step's main button: in the bar along the bottom on phone. */
const main = (page: Page, phone: boolean, name: string) => (phone ? page.locator('.flowbot').getByRole('button', { name, exact: true }) : page.getByRole('button', { name, exact: true }));
/** What's under the current plan's title: its dates and week, when planning comes next, and at most one button. */
const head = (page: Page) => pane(page, 'Plan').locator('.pchead');
/** What it has no button for is in More for Plan. */
async function fromMenu(page: Page, name: string) {
  await pane(page, 'Plan').getByRole('button', { name: 'More for Plan' }).click();
  await page.getByRole('menuitem', { name }).click();
}

async function open(page: Page, seeds: readonly Seed[]) {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.clock.install({ time: NOW });
  await openSeeded(page, seeds);
  await openCurrentPlan(page);
  return errors;
}

test('with no cadence, Plan your first stretch asks how often first, and the first stretch follows the choice', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  const errors = await open(page, [...records, noCadence]);
  await expect(head(page)).toContainText('No stretch yet');
  await head(page).getByRole('button', { name: 'Plan your first stretch' }).click();

  // Calendar quarters to start, from tomorrow.
  await expect(heading(page, 'Step 1 of 6, Start. How often do you want to plan?')).toBeFocused();
  const card = page.locator('.cadfields');
  await expect(card.getByLabel('Starting')).toHaveValue('2026-11-03');
  await expect(page.getByText('Your first stretch: Nov 3 to Dec 31')).toBeVisible();
  await card.getByRole('combobox', { name: 'How often' }).selectOption('every');
  await expect(page.getByText('Your first stretch: Nov 3 to Dec 2')).toBeVisible();
  await card.getByRole('combobox', { name: 'In' }).selectOption('weeks');
  await card.getByRole('slider', { name: 'Every' }).fill('6');
  await expect(card.getByRole('slider', { name: 'Every' })).toHaveAttribute('aria-valuetext', 'Every 6 weeks');
  await expect(page.getByText('Your first stretch: Nov 3 to Dec 14')).toBeVisible();
  if (phone) for (const name of ['How often', 'In']) await expectTapTarget(card.getByRole('combobox', { name }));
  await main(page, phone, 'Continue').click();
  await expect(heading(page, 'Step 2 of 6, Goals. Are these still your goals?')).toBeFocused();

  // Each change was saved as it was made.
  await page.getByRole('button', { name: 'Save and exit' }).click();
  await expect(head(page)).toContainText('Next stretch, Nov 3 to Dec 14');
  await expect(head(page)).toContainText('Every 6 weeks');
  await expect(head(page)).toContainText('Starts Tue Nov 3');
  await expect(head(page).getByRole('button', { name: 'Keep planning the stretch' })).toBeVisible();
  expect(errors).toEqual([]);
});

test("planned without a cadence, the stretch starts in three days, Finish says to plan whenever you like, and its toast's Undo takes the plan back", async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  const errors = await open(page, [...records, noCadence]);
  await fromMenu(page, 'Plan without a cadence');
  await expect(heading(page, 'Step 1 of 5, Goals. Are these still your goals?')).toBeFocused();
  await expect(page.getByText('Planning for: Nov 5 to Feb 5')).toBeVisible();
  await steps(page).getByRole('button', { name: /Finish/ }).click();
  await expect(heading(page, /Ready for Nov 5 to Feb 5$/)).toBeFocused();
  await expect(page.getByText('Plan again whenever you like.')).toBeVisible();
  await (phone ? page.locator('.flowdock').getByRole('button', { name: 'Finish' }) : page.getByRole('button', { name: 'Finish', exact: true })).click();

  const toast = page.locator('.toast');
  await expect(toast).toContainText('Your plan for Nov 5 to Feb 5 is set.');
  const next = page.getByRole('region', { name: 'Next stretch, Nov 5 to Feb 5' });
  await expect(next).toContainText('First loaf');
  // The first plan this device has made: Undo puts back settings that had no stretch at all.
  await toast.getByRole('button', { name: 'Undo' }).click();
  await expect(next).toHaveCount(0);
  await expect(head(page).getByRole('button', { name: 'Keep planning the stretch' })).toBeVisible();
  expect((await readRecord(page, 'settings', 'settings'))?.plan_stretch ?? {}).not.toHaveProperty('last_planned');
  expect(errors).toEqual([]);
});

test('a new cadence can end this plan now, which opens planning for a stretch from tomorrow', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  const errors = await open(page, [...records, planned]);
  await fromMenu(page, 'Change planning cadence');
  const editor = page.getByRole('group', { name: 'Change planning cadence' });
  await editor.getByRole('combobox', { name: 'How often' }).selectOption('every');
  await editor.getByRole('slider', { name: 'Every' }).fill('2');
  // By default the change waits for this plan to end.
  const when = editor.getByRole('group', { name: 'When should it start?' });
  await expect(when.getByRole('radio', { name: 'When this plan ends, Dec 31' })).toBeChecked();
  await expect(editor.getByText('Next stretch: Jan 1 to Feb 28')).toBeVisible();
  const now = when.getByRole('radio', { name: 'End this plan now and start again' });
  if (phone) await expectTapTarget(now.locator('xpath=ancestor::label'));
  await now.check();
  await expect(editor.getByText('New stretch: Nov 3 to Jan 2')).toBeVisible();
  await editor.getByRole('button', { name: 'End this plan and start again' }).click();

  await expect(heading(page, 'Step 1 of 5, Goals. Are these still your goals?')).toBeFocused();
  await expect(page.getByText('Next stretch: Nov 3 to Jan 2')).toBeVisible();
  await page.getByRole('button', { name: 'Save and exit' }).click();
  await expect(head(page)).toContainText('Oct 1 to Nov 2');
  await expect(head(page)).toContainText('Ends Mon Nov 2 · Every 2 months');
  await expect(head(page).getByRole('button', { name: 'Keep planning the stretch' })).toBeVisible();
  expect(errors).toEqual([]);
});

test('turning the schedule off says there will be no stretches after this one; Cancel keeps the cadence, and Save keeps this stretch to its end date', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  const errors = await open(page, [...records, planned]);
  const change = () => fromMenu(page, 'Change planning cadence');
  await change();
  const editor = page.getByRole('group', { name: 'Change planning cadence' });
  const scheduled = editor.getByRole('checkbox', { name: 'Remind me to plan on a schedule' });
  if (phone) await expectTapTarget(scheduled.locator('xpath=ancestor::label'));
  await scheduled.uncheck();
  await expect(editor.getByText('No stretches or reminders after Dec 31.', { exact: true })).toBeVisible();
  await expect(editor.getByRole('combobox', { name: 'How often' })).toHaveCount(0);
  await editor.getByRole('button', { name: 'Cancel' }).click();
  await expect(editor).toHaveCount(0);
  await expect(head(page)).toContainText('Next planning Thu Dec 24 · Calendar quarters');

  // Opened again, the editor starts from what's saved.
  await change();
  await expect(scheduled).toBeChecked();
  await scheduled.uncheck();
  await editor.getByRole('button', { name: 'Save' }).click();
  // With no schedule this stretch runs to its end, and the next is planned whenever you like.
  await expect(page.getByText('Planning is no longer on a schedule.')).toBeVisible();
  await expect(head(page)).toContainText('Oct 1 to Dec 31');
  await expect(head(page)).toContainText('Ends Thu Dec 31');
  await expect(head(page)).not.toContainText('Calendar quarters');
  await fromMenu(page, 'Plan the next stretch early');
  await expect(heading(page, 'Step 1 of 5, Goals. Are these still your goals?')).toBeFocused();
  expect((await readRecord(page, 'settings', 'settings'))?.plan_cadence).toBeNull();
  expect(errors).toEqual([]);
});

test('the step arrows move between steps, and Finish names the steps not looked at, with Look now', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  const errors = await open(page, [...records, planned]);
  await fromMenu(page, 'Plan the next stretch early');
  await expect(heading(page, 'Step 1 of 5, Goals. Are these still your goals?')).toBeFocused();
  const back = (phone ? page.locator('.flowbot') : page.locator('.stepsnav')).getByRole('button', { name: 'Previous step' });
  if (phone) await expectTapTarget(back);
  await expect(back).toBeDisabled();
  // Phone has no Next arrow: the step's main button goes on.
  await (phone ? main(page, phone, 'Goals look right') : page.getByRole('button', { name: 'Next step' })).click();
  await expect(heading(page, 'Step 2 of 5, Practices. Your practices')).toBeFocused();
  await back.click();
  await expect(heading(page, 'Step 1 of 5, Goals. Are these still your goals?')).toBeFocused();
  await (phone ? main(page, phone, 'Goals look right') : page.getByRole('button', { name: 'Next step' })).click();
  await expect(heading(page, /^Step 2 of 5, Practices/)).toBeVisible();

  await steps(page).getByRole('button', { name: /Finish/ }).click();
  await expect(heading(page, /^Step 5 of 5, Finish/)).toBeFocused();
  if (!phone) await expect(page.getByRole('button', { name: 'Next step' })).toBeDisabled();
  await expect(page.getByText('Not looked at: Projects and Inbox.')).toBeVisible();
  await page.getByRole('button', { name: 'Look now' }).click();
  await expect(heading(page, 'Step 3 of 5, Projects. What will you reach by Mar 31?')).toBeFocused();
  await steps(page).getByRole('button', { name: /Finish/ }).click();
  await expect(page.getByText('Not looked at: Inbox.')).toBeVisible();
  await page.getByRole('button', { name: 'Look now' }).click();
  await expect(heading(page, /^Step 4 of 5, Inbox/)).toBeFocused();
  await steps(page).getByRole('button', { name: /Finish/ }).click();
  await expect(page.getByText(/^Not looked at/)).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("Finish and plan the week sets the plan and opens weekly planning at its Inbox, and the toast's Undo takes the plan back", async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  const errors = await open(page, [...records, planned, { type: 'task', id: 'i1', fields: { kind: 'inbox', title: 'Rake the leaves' } }]);
  await fromMenu(page, 'Plan the next stretch early');
  await steps(page).getByRole('button', { name: /Finish/ }).click();
  await main(page, phone, 'Finish and plan the week').click();

  const toast = page.locator('.toast');
  await expect(toast).toContainText('Your plan for Jan 1 to Mar 31 is set.');
  // Its Inbox wasn't sorted in this planning, so the week starts there, its tab counting the item.
  await expect(steps(page).locator('[aria-current="step"]')).toHaveText(phone ? 'Inbox 1' : '1. Inbox 1');
  await expect(page.getByRole('button', { name: 'Process 1 item' })).toBeVisible();
  await toast.getByRole('button', { name: 'Undo' }).click();
  await expect(toast).toHaveCount(0);

  await page.getByRole('button', { name: 'Save and exit' }).click();
  await openCurrentPlan(page);
  // Planning is back where it was, ready to continue, and the next stretch has no plan.
  await expect(head(page).getByRole('button', { name: 'Keep planning the stretch' })).toBeVisible();
  await expect(page.getByRole('region', { name: /^Next stretch,/ })).toHaveCount(0);
  expect((await readRecord(page, 'settings', 'settings'))?.plan_stretch).toEqual({ last_planned: '2026-10-01' });
  expect(errors).toEqual([]);
});

// Planning is out of reach behind Process from when it's asked for, so there has to be a way back from one that never comes.
test('Process whose code never comes, over planning, has a way back to it, and another go', async ({ page }, info) => {
  test.skip(onMac, 'The Mac app has its code with it');
  let answers = false;
  await page.route(/\/src\/ui\/screens\/process\/index\.tsx(\?.*)?$/, (route) => (answers ? route.continue() : undefined));
  const errors = await open(page, [...records, planned, { type: 'task', id: 'i1', fields: { kind: 'inbox', title: 'Rake the leaves' } }]);
  await fromMenu(page, 'Plan the next stretch early');
  await steps(page).getByRole('button', { name: /Inbox/ }).click();
  await page.getByRole('button', { name: 'Process 1 item' }).click();
  await expect(page.getByText('Loading…').last()).toBeVisible();
  await page.getByRole('button', { name: 'Go back' }).click();
  await page.getByRole('button', { name: 'Process 1 item' }).click();
  await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible();
  if (process.env.SHOTS_DIR) await page.screenshot({ path: `${process.env.SHOTS_DIR}/process-waits-${info.project.name}.png` });
  answers = true;
  await page.getByRole('button', { name: 'Try again' }).click();
  const dialog = page.getByRole('dialog', { name: 'Process Inbox' });
  await expect(dialog).toContainText('Rake the leaves');
  await dialog.getByRole('button', { name: 'Back to planning' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(steps(page)).toBeVisible();
  expect(errors).toEqual([]);
});

// Prod's shared test user has a first plan in this state, begun and never finished. Staging's never does, since its
// compat suite finishes a plan on every run, so the deployed spec's walk is checked from this state here.
test('a first plan begun on another device continues at its step, and from Finish, Save and exit leaves it for later', async ({ page }) => {
  const progress = { for: '2026-11-01', step: 'inbox', done: [], seen: ['goals', 'practices', 'projects', 'inbox'], begun_on: '2026-11-01', at: '2026-11-01T20:00:00.000Z' };
  const errors = await open(page, [...records, { type: 'settings', id: 'settings', fields: { plan_progress: progress } }]);
  await head(page).getByRole('button', { name: 'Keep planning the stretch' }).click();
  await expect(page.locator('.welcome').getByText('Welcome back. You were on Inbox.')).toBeVisible();
  await expect(heading(page, /^Step 4 of 5, Inbox/)).toBeFocused();
  await steps(page).getByRole('button', { name: /Finish/ }).click();
  await expect(heading(page, 'Step 5 of 5, Finish. Ready for Nov 1 to Dec 31')).toBeFocused();

  await page.getByRole('button', { name: 'Save and exit' }).click();
  await expect(steps(page)).toHaveCount(0);
  await expect(head(page).getByRole('button', { name: 'Keep planning the stretch' })).toBeVisible();
  // Still a first plan, from the day it began: Save and exit planned nothing.
  await expect(head(page)).toContainText('Nov 1 to Dec 31');
  expect(errors).toEqual([]);
});

// On prod's shared test user, whose history is longer than the five-year account's, planning stayed open more than 15
// seconds after Save and exit on desktop: its writes waited behind every open screen's reads of the steps' own changes.
// Writes now go ahead of reads still waiting (core/db.ts), so it closes within the 5 seconds checks wait here, where it
// took 7 to 8 seconds before.
test('on a five-year history, with Inbox and Week open behind it, Save and exit leaves planning at once', async ({ page }, info) => {
  test.skip(info.project.name === 'phone', "Prod's desktop met it; the order writes go in is shared code, which core.test.ts checks");
  test.setTimeout(180_000);
  // Loading the history and each screen's first read of it are slow by design here; only Save and exit is timed.
  const loading = { timeout: 60_000 };
  await openWithHistory(page, historyChanges({ now: Date.now() }));
  const nav = page.getByRole('navigation', { name: 'Main' });
  await expect(nav.getByRole('button', { name: /^Inbox \d+$/ })).toBeVisible(loading);
  for (const label of ['Inbox', 'Week']) {
    await nav.getByRole('button', { name: new RegExp(`^${label}( \\d+)?$`) }).click();
    await expect(pane(page, label).getByRole('heading', { name: label, level: 1 })).toBeVisible(loading);
  }
  await nav.getByRole('button', { name: 'Plan' }).click();
  // Which way in depends on today's date, which the history ends on.
  const card = pane(page, 'Plan').locator('[data-card="plan"]');
  await expect(card).toBeVisible(loading);
  const wayIn = card.getByRole('button', { name: /^(Keep planning the stretch|Plan the next stretch)$/ });
  if (await wayIn.count()) await wayIn.click();
  else await fromMenu(page, 'Plan the next stretch early');
  for (const step of ['Goals', 'Practices', 'Projects', 'Inbox', 'Finish']) {
    await steps(page).getByRole('button', { name: new RegExp(`^(\\d\\. )?${step}`) }).click();
    await expect(heading(page, new RegExp(`^Step \\d of \\d, ${step}\\.`))).toBeVisible(loading);
  }
  await page.getByRole('button', { name: 'Save and exit' }).click();
  await expect(steps(page)).toHaveCount(0);
});
