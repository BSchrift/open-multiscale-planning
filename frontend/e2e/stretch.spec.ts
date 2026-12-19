import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { historyChanges } from '../src/core/history-testing';
import { expectTapTarget, openSeeded, openWithHistory, pane, readRecord } from './seed';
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
/** The Plan page's stretch card, named by where planning stands. */
const stretchCard = (page: Page) => pane(page, 'Plan').getByRole('region', { name: /^(This stretch|Next stretch|No stretch (yet|now))$/ });
/** What the card doesn't offer is in More for Plan. */
async function fromMenu(page: Page, name: string) {
  await pane(page, 'Plan').getByRole('button', { name: 'More for Plan' }).click();
  await page.getByRole('menuitem', { name }).click();
}

/** The Plan page: a tab on both layouts, where on phone it took Week's place in the tab bar. */
async function goPlan(page: Page) {
  await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'Plan' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Plan' })).toBeVisible();
}

async function open(page: Page, seeds: readonly Seed[]) {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.clock.install({ time: NOW });
  await openSeeded(page, seeds);
  await goPlan(page);
  return errors;
}

test('with no cadence, Plan your first stretch asks how often first, and the first stretch follows the choice', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  const errors = await open(page, [...records, noCadence]);
  await expect(stretchCard(page).getByRole('heading', { name: 'No stretch yet' })).toBeVisible();
  await stretchCard(page).getByRole('button', { name: 'Plan your first stretch' }).click();

  // Calendar quarters to start, from tomorrow.
  await expect(heading(page, 'Step 1 of 6, Start. How often do you want to plan?')).toBeFocused();
  const card = page.locator('.cadfields');
  // The start is a field button in the app's short day, over the date input it opens.
  await expect(card.getByRole('button', { name: 'Starting Tue Nov 3' })).toBeVisible();
  await expect(page.getByText('Your first stretch: Nov 3 to Dec 31')).toBeVisible();
  await card.getByRole('radio', { name: 'Every few weeks or months' }).click();
  await expect(page.getByText('Your first stretch: Nov 3 to Dec 2')).toBeVisible();
  await card.getByRole('radio', { name: 'Weeks', exact: true }).click();
  await card.getByRole('slider', { name: 'Every' }).fill('6');
  await expect(card.getByRole('slider', { name: 'Every' })).toHaveAttribute('aria-valuetext', 'Every 6 weeks');
  await expect(page.getByText('Your first stretch: Nov 3 to Dec 14')).toBeVisible();
  if (phone) for (const name of ['Calendar quarters', 'Weeks']) await expectTapTarget(card.getByRole('radio', { name, exact: true }));
  if (phone) await expectTapTarget(card.getByRole('button', { name: 'Starting Tue Nov 3' }));
  await main(page, phone, 'Continue').click();
  await expect(heading(page, 'Step 2 of 6, Goals. Are these still your goals?')).toBeFocused();

  // Each change was saved as it was made.
  await page.getByRole('button', { name: 'Save and exit' }).click();
  await expect(stretchCard(page)).toContainText(' · Every 6 weeks');
  await expect(stretchCard(page)).toContainText('Nov 3 to Dec 14');
  await expect(stretchCard(page)).toContainText('Starts Tue Nov 3');
  await expect(stretchCard(page).getByRole('button', { name: 'Keep planning the stretch' })).toBeVisible();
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
  // With no stretch now, the planned one's projects take the timeline on their own.
  const next = page.getByRole('region', { name: 'Projects in the next stretch' });
  await expect(next.locator('.sttrack .gdia').first()).toBeAttached();
  // The first plan this device has made: Undo puts back settings that had no stretch at all.
  await toast.getByRole('button', { name: 'Undo' }).click();
  await expect(next).toHaveCount(0);
  await expect(stretchCard(page).getByRole('button', { name: 'Keep planning the stretch' })).toBeVisible();
  expect((await readRecord(page, 'settings', 'settings'))?.plan_stretch ?? {}).not.toHaveProperty('last_planned');
  expect(errors).toEqual([]);
});

test('a new cadence can end this plan now, which opens planning for a stretch from tomorrow', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  const errors = await open(page, [...records, planned]);
  await fromMenu(page, 'Change planning cadence');
  const editor = page.getByRole('dialog', { name: 'Planning cadence' });
  await editor.getByRole('radio', { name: 'Every few weeks or months' }).click();
  await editor.getByRole('slider', { name: 'Every' }).fill('2');
  // By default the change waits for this plan to end.
  const when = editor.getByRole('radiogroup', { name: 'When should it start?' });
  await expect(when.getByRole('radio', { name: 'When this plan ends, Dec 31' })).toHaveAttribute('aria-checked', 'true');
  await expect(editor.getByText('Next stretch: Jan 1 to Feb 28')).toBeVisible();
  const now = when.getByRole('radio', { name: 'End this plan now and start again' });
  if (phone) await expectTapTarget(now);
  await now.click();
  await expect(editor.getByText('New stretch: Nov 3 to Jan 2')).toBeVisible();
  await editor.getByRole('button', { name: 'End this plan and start again' }).click();

  await expect(heading(page, 'Step 1 of 5, Goals. Are these still your goals?')).toBeFocused();
  await expect(page.getByText('Next stretch: Nov 3 to Jan 2')).toBeVisible();
  await page.getByRole('button', { name: 'Save and exit' }).click();
  await expect(stretchCard(page)).toContainText(' · Every 2 months');
  await expect(stretchCard(page)).toContainText('Oct 1 to Nov 2');
  await expect(stretchCard(page)).toContainText('Ends Mon Nov 2');
  await expect(stretchCard(page).getByRole('button', { name: 'Keep planning the stretch' })).toBeVisible();
  expect(errors).toEqual([]);
});

test('turning the planning cadence off says there will be no stretches after this one; Cancel keeps the cadence, and Save keeps this stretch to its end date', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  const errors = await open(page, [...records, planned]);
  const change = () => fromMenu(page, 'Change planning cadence');
  await change();
  const editor = page.getByRole('dialog', { name: 'Planning cadence' });
  const scheduled = editor.getByRole('switch', { name: 'Planning cadence' });
  if (phone) await expectTapTarget(scheduled);
  await scheduled.click();
  await expect(editor.getByText('No planning cadence after Dec 31.', { exact: true })).toBeVisible();
  await expect(editor.getByRole('radiogroup', { name: 'How often' })).toHaveCount(0);
  await editor.getByRole('button', { name: 'Cancel' }).click();
  await expect(editor).toHaveCount(0);
  await expect(stretchCard(page)).toContainText(' · Calendar quarters');
  await expect(stretchCard(page)).toContainText('Next planning Thu Dec 24');

  // Opened again, the editor starts from what's saved.
  await change();
  await expect(scheduled).toHaveAttribute('aria-checked', 'true');
  await scheduled.click();
  await editor.getByRole('button', { name: 'Save' }).click();
  // With no cadence this stretch runs to its end, and the next is planned whenever you like.
  await expect(page.getByText('Turned off the planning cadence.')).toBeVisible();
  await expect(stretchCard(page)).toContainText('Oct 1 to Dec 31');
  await expect(stretchCard(page)).toContainText('Ends Thu Dec 31');
  await expect(stretchCard(page)).not.toContainText('Calendar quarters');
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
  await expect(steps(page).locator('[aria-current="step"]')).toHaveText(phone ? 'Inbox1' : '1. Inbox1');
  await expect(page.getByRole('button', { name: 'Process 1 item' })).toBeVisible();
  await toast.getByRole('button', { name: 'Undo' }).click();
  await expect(toast).toHaveCount(0);

  await page.getByRole('button', { name: 'Save and exit' }).click();
  await goPlan(page);
  // Planning is back where it was, ready to continue, and the next stretch has no plan.
  await expect(stretchCard(page).getByRole('button', { name: 'Keep planning the stretch' })).toBeVisible();
  await expect(page.getByRole('region', { name: /^Next stretch,/ })).toHaveCount(0);
  expect((await readRecord(page, 'settings', 'settings'))?.plan_stretch).toEqual({ last_planned: '2026-10-01' });
  expect(errors).toEqual([]);
});

// Prod's shared test user has a first plan in this state, begun and never finished. Staging's never does, since its
// compat suite finishes a plan on every run, so the deployed spec's walk is checked from this state here.
test('a first plan begun on another device continues at its step, and from Finish, Save and exit leaves it for later', async ({ page }) => {
  const progress = { for: '2026-11-01', step: 'inbox', done: [], seen: ['goals', 'practices', 'projects', 'inbox'], begun_on: '2026-11-01', at: '2026-11-01T20:00:00.000Z' };
  const errors = await open(page, [...records, { type: 'settings', id: 'settings', fields: { plan_progress: progress } }]);
  await stretchCard(page).getByRole('button', { name: 'Keep planning the stretch' }).click();
  await expect(page.locator('.welcome').getByText('Welcome back. You were on Inbox.')).toBeVisible();
  await expect(heading(page, /^Step 4 of 5, Inbox/)).toBeFocused();
  await steps(page).getByRole('button', { name: /Finish/ }).click();
  await expect(heading(page, 'Step 5 of 5, Finish. Ready for Nov 1 to Dec 31')).toBeFocused();

  await page.getByRole('button', { name: 'Save and exit' }).click();
  await expect(steps(page)).toHaveCount(0);
  await expect(stretchCard(page).getByRole('button', { name: 'Keep planning the stretch' })).toBeVisible();
  // Still a first plan, from the day it began: Save and exit planned nothing.
  await expect(stretchCard(page)).toContainText('Nov 1 to Dec 31');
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
  await expect(stretchCard(page)).toBeVisible(loading);
  const wayIn = stretchCard(page).getByRole('button', { name: /^(Keep planning the stretch|Plan the next stretch)$/ });
  if (await wayIn.count()) await wayIn.click();
  else await fromMenu(page, 'Plan the next stretch early');
  for (const step of ['Goals', 'Practices', 'Projects', 'Inbox', 'Finish']) {
    await steps(page).getByRole('button', { name: new RegExp(`^(\\d\\. )?${step}`) }).click();
    await expect(heading(page, new RegExp(`^Step \\d of \\d, ${step}\\.`))).toBeVisible(loading);
  }
  await page.getByRole('button', { name: 'Save and exit' }).click();
  await expect(steps(page)).toHaveCount(0);
});
