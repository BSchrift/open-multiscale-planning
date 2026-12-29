// The forms that add a task to one place find the tasks you have as you type, as Capture does: Pick's + Task and
// + One off, a project's Add task and a goal backlog's. Picking one opens its popup over the form, and closing that
// comes back to Title, the text kept. In Pick a match that can go in the week has Pick's week chip. Desktop and phone.

import { expect, test } from './platform';
import type { Locator, Page } from '@playwright/test';
import { openProject } from './journeys/journey';
import { expectTapTarget, openSeeded, startPlanningOnToday, textSize } from './seed';
import type { Seed } from './seed';

test.use({ timezoneId: 'America/Chicago' });

const NOW = new Date('2026-11-02T20:00:00Z'); // Monday 2pm.
const SHOTS = process.env.E2E_SHOTS;

const draft = (id: string, title: string, estimate_min: number): Seed => ({ type: 'task', id, fields: { kind: 'project', project_id: 'p1', milestone_id: 'm1', title, estimate_min } });
const records: Seed[] = [
  { type: 'objective', id: 'g1', fields: { title: 'Write a book', state: 'active' } },
  { type: 'project', id: 'p1', fields: { objective_id: 'g1', title: 'Finish the first draft', state: 'active', start: '2026-10-01', end: '2027-01-31' } },
  { type: 'milestone', id: 'm1', fields: { project_id: 'p1', title: 'Half the chapters', due: '2026-11-20' } },
  draft('t1', 'Draft chapter five', 180),
  draft('t2', 'Draft chapter seven', 240),
  draft('t3', 'Outline chapter six', 60),
  draft('t4', 'Revise chapter three', 90),
  { type: 'task', id: 'i1', fields: { kind: 'inbox', title: 'Chapter four notes from Sam' } },
  { type: 'project', id: 'backlog:g1', fields: { objective_id: 'g1', title: 'Write a book, No project', state: 'active', start: '2026-10-01', end: '2027-03-31' } },
  { type: 'task', id: 'b1', fields: { kind: 'project', project_id: 'backlog:g1', milestone_id: null, title: 'Chapter title ideas', estimate_min: 30, order: 1 } },
  { type: 'task', id: 'o1', fields: { kind: 'one_off', title: 'Renew passport', estimate_min: 90, schedule: { type: 'once' } } },
  { type: 'practice', id: 'pr', fields: { title: 'Read a chapter', target_min: 20, per: 'day', state: 'active' } },
];

const list = (page: Page) => page.locator('.findfield .pkopts');
const heads = (page: Page) => list(page).locator('[aria-label]:is([role="group"], [role="rowgroup"])').evaluateAll((els) => els.map((e) => e.getAttribute('aria-label')));

async function shoot(page: Page, name: string) {
  if (!SHOTS) return;
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    await page.screenshot({ path: `${SHOTS}/${name}-${scheme}.png`, animations: 'disabled' });
  }
  await page.emulateMedia({ colorScheme: 'light' });
}

async function openPick(page: Page) {
  await page.clock.install({ time: NOW });
  await openSeeded(page, records);
  await startPlanningOnToday(page);
  await page.getByRole('button', { name: 'Continue to picking tasks' }).click();
  await expect(page.getByRole('heading', { name: /^Pick tasks/ })).toBeVisible();
}

/** Back from the popup: Title has focus, with what was typed, and the form is still open. */
async function backInTitle(title: Locator, typed: string) {
  await expect(title).toBeFocused();
  await expect(title).toHaveValue(typed);
  expect(await title.evaluate((e: HTMLInputElement) => [e.selectionStart, e.selectionEnd])).toEqual([typed.length, typed.length]);
}

test("Pick's + Task finds the tasks you have, its project first; the week chip adds one, and a popup comes back to the form", async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  await openPick(page);
  // With no aim and nothing that needs you, the draft starts under Other projects, and opens in place.
  await page.getByRole('button', { name: 'Show Finish the first draft, 4 tasks', exact: true }).click();
  if (phone) {
    await page.getByRole('button', { name: 'Add a task, one off, milestone or project' }).click();
    await page.getByRole('button', { name: 'Task in Finish the first draft' }).click();
  } else {
    await page.getByRole('region', { name: 'Finish the first draft', exact: true }).getByRole('button', { name: 'Add task to Finish the first draft' }).click();
  }
  const form = page.getByRole('form', { name: 'New task in Finish the first draft' });
  const title = form.getByRole('combobox', { name: 'Title' });
  await expect(title).toBeFocused();
  await page.keyboard.type('chapter');
  await expect.poll(() => heads(page)).toEqual(['Finish the first draft', 'Inbox', 'Write a book, No project', 'Practices']);
  const grid = page.getByRole('grid', { name: 'A new task or one you have' });
  await expect(grid.getByRole('row').first()).toHaveText('New task: chapter');
  // The list lies over the fields rather than pushing them down; on phone it takes their place above the keyboard.
  if (phone) await expect(form.getByRole('slider', { name: 'Time estimate' })).toBeHidden();
  else await expect(list(page)).toHaveCSS('position', 'absolute');
  // Opened low on the page, it's scrolled into view whole.
  await expect(list(page)).toBeInViewport({ ratio: 1 });
  await shoot(page, `pick-task-matches-${info.project.name}`);

  const chip = grid.getByRole('gridcell', { name: 'Add 1h 30m to this week: Revise chapter three' });
  if (phone) await expectTapTarget(grid.getByRole('row').filter({ has: page.getByRole('gridcell', { name: 'Add 1h 30m to this week: Revise chapter three' }) }));
  await chip.click();
  await expect(grid.getByRole('gridcell', { name: '1h 30m this week: Revise chapter three' })).toHaveText('1h 30m');
  await expect(title).toBeFocused();
  await shoot(page, `pick-task-chip-${info.project.name}`);

  await grid.getByRole('gridcell', { name: /^Revise chapter three/ }).click();
  const popup = page.getByRole('dialog', { name: 'Revise chapter three' });
  await expect(popup).toBeVisible();
  await expect(popup.getByRole('combobox', { name: 'Belongs to' }).or(popup.getByRole('button', { name: /^Belongs to/ }))).toBeVisible();
  await shoot(page, `pick-task-popup-${info.project.name}`);
  await popup.getByRole('slider', { name: 'Time estimate' }).focus();
  // From 1h 30m to 2h, in 5 minute steps.
  for (let i = 0; i < 6; i++) await page.keyboard.press('ArrowRight');
  await popup.getByRole('button', { name: 'Save' }).click();
  await expect(popup).toHaveCount(0);
  await backInTitle(title, 'chapter');
  await expect(grid.getByRole('gridcell', { name: /^Revise chapter three, Finish the first draft, Project · 2h$/ })).toBeVisible();
  await expect(grid.getByRole('row').first()).toHaveAttribute('aria-selected', 'true');
  await shoot(page, `pick-task-back-${info.project.name}`);
});

test("Pick's + One off finds One offs first, with the week chip", async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  await openPick(page);
  if (phone) {
    await page.getByRole('button', { name: 'Add a task, one off, milestone or project' }).click();
    await page.getByRole('button', { name: 'One off', exact: true }).click();
  } else {
    await page.getByRole('button', { name: 'Add one off' }).click();
  }
  const form = page.getByRole('form', { name: 'Add a one off' });
  const title = form.getByRole('combobox', { name: 'Title' });
  await title.click();
  await page.keyboard.type('pass');
  await expect.poll(() => heads(page)).toEqual(['One offs']);
  const grid = page.getByRole('grid', { name: 'A new task or one you have' });
  await expect(grid.getByRole('row').first()).toHaveText('New one off: pass');
  await expect(grid.getByRole('gridcell', { name: 'Add 1h 30m to this week: Renew passport' })).toBeVisible();
  await shoot(page, `pick-oneoff-matches-${info.project.name}`);
  await grid.getByRole('gridcell', { name: /^Renew passport/ }).click();
  const popup = page.getByRole('dialog', { name: 'Renew passport' });
  await expect(popup).toBeVisible();
  await shoot(page, `pick-oneoff-popup-${info.project.name}`);
  await page.keyboard.press('Escape');
  await expect(popup).toHaveCount(0);
  await backInTitle(title, 'pass');
  await expect(form).toBeVisible();
  await shoot(page, `pick-oneoff-back-${info.project.name}`);
});

test("a project's Add task finds an Inbox task under Inbox, and its popup lists the project first in Belongs to", async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  await page.clock.install({ time: NOW });
  await openSeeded(page, records);
  const scope = await openProject(page, phone, 'Write a book', 'Finish the first draft');
  await scope.getByRole('button', { name: 'Add task to Half the chapters' }).click();
  const editor = page.getByRole('dialog', { name: 'Add task' });
  const title = editor.getByRole('combobox', { name: 'Title' });
  await title.fill('notes');
  await expect.poll(() => heads(page)).toEqual(['Inbox']);
  await shoot(page, `project-task-matches-${info.project.name}`);
  await page.getByRole('option', { name: 'Chapter four notes from Sam, Inbox' }).click();
  const popup = page.getByRole('dialog', { name: 'Chapter four notes from Sam' });
  await expect(popup).toBeVisible();
  // A click in the popup leaves the form under it open.
  await popup.getByRole('heading', { name: 'Chapter four notes from Sam' }).click();
  const belongs = phone ? popup.getByRole('button', { name: /^Belongs to/ }) : popup.getByRole('combobox', { name: 'Belongs to' });
  await belongs.click();
  await expect(page.getByRole('listbox', { name: 'Belongs to' }).getByRole('option').first()).toHaveText('Finish the first draft, Half the chapters');
  await shoot(page, `project-task-popup-belongs-${info.project.name}`);
  await page.keyboard.press('Escape');
  if (phone) await expect(page.getByRole('dialog', { name: 'Belongs to' })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(popup).toHaveCount(0);
  await expect(editor).toBeVisible();
  await backInTitle(title, 'notes');
  await shoot(page, `project-task-back-${info.project.name}`);
});

test("a goal backlog's Add task lists its backlog first, and a task's popup comes back to the form", async ({ page }, info) => {
  await page.clock.install({ time: NOW });
  await openSeeded(page, records);
  await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'Goals' }).click();
  await page.getByRole('button', { name: /^Write a book/ }).click();
  await page.getByRole('button', { name: 'No project', exact: true }).click();
  await page.getByRole('button', { name: 'Add task to Write a book, No project' }).click();
  const editor = page.getByRole('dialog', { name: 'Add task to Write a book, No project' });
  const title = editor.getByRole('combobox', { name: 'Title' });
  await title.fill('chapter');
  await expect.poll(() => heads(page)).toEqual(['Write a book, No project', 'Inbox', 'Finish the first draft', 'Practices']);
  await expect(page.getByRole('option').first()).toHaveText('New task: chapter');
  await shoot(page, `backlog-task-matches-${info.project.name}`);
  await page.getByRole('option', { name: /^Chapter title ideas/ }).click();
  const popup = page.getByRole('dialog', { name: 'Chapter title ideas' });
  await expect(popup).toBeVisible();
  await shoot(page, `backlog-task-popup-${info.project.name}`);
  await popup.getByRole('button', { name: 'Cancel' }).click();
  await expect(popup).toHaveCount(0);
  await backInTitle(title, 'chapter');
  await expect(editor).toBeVisible();
  await shoot(page, `backlog-task-back-${info.project.name}`);
});

test("at the largest text size, an add form's list shows a whole match between Title and Add, its words inside its rows", async ({ page }, info) => {
  test.skip(info.project.name !== 'phone', "the phone's text sizes");
  await page.clock.install({ time: NOW });
  await openSeeded(page, records);
  const scope = await openProject(page, true, 'Write a book', 'Finish the first draft');
  await textSize(page, 53);
  await scope.getByRole('button', { name: 'Add task to Half the chapters' }).click();
  const editor = page.getByRole('dialog', { name: 'Add task' });
  const title = editor.getByRole('combobox', { name: 'Title' });
  await title.pressSequentially('chapter');
  const rows = page.getByRole('listbox', { name: 'A new task or one you have' }).getByRole('option');
  await expect(rows).toHaveCount(8);
  const first = rows.nth(1);
  await first.scrollIntoViewIfNeeded();
  const [row, box] = [(await first.boundingBox())!, (await list(page).boundingBox())!];
  expect(row.y).toBeGreaterThanOrEqual(box.y - 0.5);
  expect(row.y + row.height).toBeLessThanOrEqual(box.y + box.height + 0.5);
  // Its words wrap inside the row rather than running out of it.
  expect(await first.evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(true);
  const add = editor.getByRole('button', { name: 'Add' });
  await expect(title).toBeInViewport();
  await expect(add).toBeInViewport();
  expect((await title.boundingBox())!.y + (await title.boundingBox())!.height).toBeLessThanOrEqual(box.y + 0.5);
  expect(box.y + box.height).toBeLessThanOrEqual((await add.boundingBox())!.y + 0.5);
  await shoot(page, 'project-task-matches-largest-text-phone');
});
