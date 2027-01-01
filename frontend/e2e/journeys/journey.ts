// Shared steps for the long journeys: each starts from an empty first run and moves the clock through days and weeks.

import { expect } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import { chooseFromMenu, home, onMac } from '../platform';
import { addTo, openCards, openGoal, openInGoal, pane, projectOpener, projectRow, taskRow, unfold } from '../seed';
import { pastSetup } from '../setup';

export { openCards, openGoal, pane };

export const TZ = 'America/Chicago';

/** A wall-clock time in Chicago, which is six hours behind UTC from November to early March. */
export const chicago = (day: string, time: string) => new Date(`${day}T${time}:00-06:00`);

/** Moves the app's clock forward to a moment, as if the device slept until then. */
export async function jumpTo(page: Page, when: Date) {
  const now = await page.evaluate(() => Date.now());
  expect(when.getTime(), `jump to ${when.toISOString()} goes forward`).toBeGreaterThan(now);
  await page.clock.fastForward(when.getTime() - now);
}

/** Starts the clock and collects uncaught page errors, which every journey expects to stay empty. */
export async function start(page: Page, when: Date) {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.clock.install({ time: when });
  await page.goto(home);
  return errors;
}

/** First-run setup: skip sign-in and the tutorials, keep the default unavailable hours, and start with a goal on Plan. */
export async function firstRun(page: Page, goal: string) {
  await expect(page.getByRole('heading', { name: 'Welcome' })).toBeVisible();
  await pastSetup(page, true);
  // Nor the two after it, which would come up once a week is planned and as a stretch is opened: tour/tour.spec.ts has them.
  await page.evaluate(() => {
    for (const id of ['around', 'first-stretch']) localStorage.setItem(`multiscale.tour.${id}`, JSON.stringify({ pages: [], over: 'skipped' }));
  });
  await page.getByRole('button', { name: 'Add goal', exact: true }).click();
  await page.getByRole('textbox', { name: 'New goal' }).fill(goal);
  await page.getByRole('textbox', { name: 'New goal' }).press('Enter');
  await expect(page.getByText(goal).first()).toBeVisible();
  await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'Today' }).click();
}

/**
 * Opens a main area: a tab on desktop, a tab or a More row on phone. The phone has no Week, since its Today draws the
 * week, so a phone step that read the week opens Today rather than asking for Week here.
 */
export async function tab(page: Page, phone: boolean, name: string) {
  const nav = page.getByRole('navigation', { name: 'Main' });
  expect(phone && name === 'Week', "the phone's week is on Today").toBe(false);
  if (phone && !['Today', 'Plan', 'Inbox', 'One offs'].includes(name)) {
    // More keeps the page it was left on, so the row may be one step back.
    await nav.getByRole('button', { name: 'More' }).click();
    const back = page.getByRole('button', { name: 'Back to More' });
    if (!(await pane(page, name).isVisible()) && (await back.isVisible())) await back.click();
    if (!(await pane(page, name).isVisible())) await pane(page, 'More').getByRole('button', { name: new RegExp(`^${name}`) }).click();
  } else {
    await nav.getByRole('button', { name: new RegExp(`^${name}`) }).click();
  }
  await expect(pane(page, name).getByRole('heading').first()).toBeVisible();
}

/** Sets an estimate or aim slider to a step: 5-minute steps to 2h, so 12 is 1h and 18 is 1h 30m. */
export async function slide(slider: Locator, step: number, text: string) {
  await slider.fill(String(step));
  await expect(slider).toHaveAttribute('aria-valuetext', text);
}

/** Where a project's body is: its own page on phone, its expanded row on desktop, where several can be open. */
export function projectScope(page: Page, phone: boolean, name: string): Locator {
  return phone ? pane(page, 'Plan') : pane(page, 'Plan').locator('[data-project]').filter({ has: page.getByRole('button', { name: new RegExp(`^${name}, `) }) });
}

/** Adds a project under a goal, with the required end date, and opens it. */
export async function addProject(page: Page, phone: boolean, goal: string, name: string, ends: string) {
  await openGoal(page, goal);
  await addTo(page, goal, 'Add project');
  const form = page.getByRole('form', { name: 'Add project' });
  await form.getByLabel('Name').fill(name);
  await form.getByLabel('Ends').fill(ends);
  await form.getByRole('button', { name: 'Add project' }).click();
  await expect(form).toHaveCount(0);
  await projectRow(page, name).click();
  const scope = projectScope(page, phone, name);
  await expect(projectOpener(scope, name)).toBeVisible();
  return scope;
}

/** Opens a project from its goal on Plan: in place on desktop, its own page on phone. */
export async function openProject(page: Page, phone: boolean, goal: string, project: string) {
  await openInGoal(page, goal, project);
  return projectScope(page, phone, project);
}

/** The page a scope is on: a sheet draws from the layout's root, outside the page that opened it. */
export const pageOf = (scope: Page | Locator): Page => ('page' in scope ? scope.page() : scope);

/** Adds milestones to the open project, from its + Milestone popover. */
export async function addMilestones(page: Page | Locator, milestones: readonly { name: string; due: string }[]) {
  await page.getByRole('button', { name: /^(\+ Milestone|Add milestone)$/ }).click();
  const editor = pageOf(page).getByRole('dialog', { name: 'Add milestone' });
  for (const m of milestones) {
    await editor.getByLabel('Name').fill(m.name);
    await editor.getByLabel('Due date').fill(m.due);
    await editor.getByRole('button', { name: 'Add', exact: true }).click();
    await expect(pageOf(page).locator('.toast')).toContainText(`Added ${m.name}.`);
  }
  await editor.getByRole('button', { name: 'Close' }).click();
  await expect(editor).toHaveCount(0);
  // The next open milestone starts open, ready for its tasks.
  await expect(page.getByRole('button', { name: `${milestones[0]!.name} tasks` })).toHaveAttribute('aria-expanded', 'true');
}

/** Adds estimated tasks under a milestone of the open project. */
export async function addTasks(page: Page | Locator, milestone: string, tasks: readonly { title: string; step: number; estimate: string }[]) {
  await unfold(page, milestone);
  await page.getByRole('button', { name: `Add task to ${milestone}` }).click();
  const editor = pageOf(page).getByRole('dialog', { name: 'Add task' });
  for (const t of tasks) {
    await editor.getByLabel('Title').fill(t.title);
    await slide(editor.getByRole('slider', { name: 'Time estimate' }), t.step, t.estimate);
    await editor.getByRole('button', { name: 'Add', exact: true }).click();
    await expect(editor.getByRole('status')).toHaveText(`Added ${t.title} to ${milestone}.`);
  }
  await editor.getByRole('button', { name: 'Close' }).click();
  await expect(editor).toHaveCount(0);
  for (const t of tasks) await expect(taskRow(pageOf(page), t.title, page)).toContainText(t.estimate);
}

/**
 * Adds the item on Process's card to a project or One offs: picked by typing and Enter on desktop, then added with a
 * second Enter; picked in the sheet on phone, then added with Add to.
 */
export async function processTo(page: Page, phone: boolean, place: string) {
  const card = page.getByRole('dialog', { name: 'Process Inbox' });
  if (phone) await card.getByRole('button', { name: /^Where it goes/ }).click();
  const picker = page.getByRole('combobox', { name: 'Where it goes' });
  // Cleared first: typed over the place it already shows, the field would see no change and open no list to pick from.
  await picker.clear();
  await picker.fill(place);
  // Picked here, so never "again"; with the week on, the button says so too.
  const add = card.getByRole('button', { name: new RegExp(`^Add to ${place.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}( and (this week|next week|the plan))?$`) });
  if (phone) {
    await page.getByRole('dialog', { name: 'Where it goes' }).getByRole('option', { name: new RegExp(`^${place}`) }).first().click();
    await add.click();
  } else {
    await picker.press('Enter');
    await expect(add).toBeVisible();
    await picker.press('Enter');
  }
}

/**
 * Delete, from Process's More: the app's menu on desktop, macOS's own in the Mac app, a sheet on phone. The question
 * that follows is the caller's.
 */
export async function deleteFromProcess(page: Page) {
  await chooseFromMenu(page, 'Delete');
  await page.getByRole('dialog', { name: 'Process Inbox' }).getByRole('button', { name: /^More for / }).click();
  if (onMac) return;
  await page.getByRole('menuitem', { name: 'Delete…' }).or(page.getByRole('dialog', { name: /^More for / }).getByRole('button', { name: 'Delete…' })).click();
}

/** Opens Process's place list, under the field on desktop and in its sheet on phone, and chooses a row in it. */
export async function fromPlaceList(page: Page, phone: boolean, row: string) {
  const card = page.getByRole('dialog', { name: 'Process Inbox' });
  if (phone) await card.getByRole('button', { name: /^Where it goes/ }).click();
  else await page.getByRole('combobox', { name: 'Where it goes' }).click();
  await page.getByRole('listbox', { name: 'Places' }).getByRole('option', { name: row }).first().click();
}

/** One of Process's Add details: the app's menu on desktop, macOS's own in the Mac app, a sheet of plain buttons on phone. */
export async function addDetail(page: Page, name: 'Date' | 'Description' | 'Link' | 'Photo' | 'File') {
  await chooseFromMenu(page, name);
  await page.getByRole('dialog', { name: 'Process Inbox' }).getByRole('button', { name: 'Add details' }).click();
  if (onMac) return;
  await page.getByRole('menuitem', { name }).or(page.getByRole('dialog', { name: 'Add details' }).getByRole('button', { name })).click();
}

/** Sets Process's Time with its slider on the card. */
export async function processTime(page: Page, steps: number) {
  await page.getByRole('dialog', { name: 'Process Inbox' }).getByRole('slider', { name: 'Time' }).focus();
  for (let i = 0; i < steps; i++) await page.keyboard.press('ArrowRight');
}
