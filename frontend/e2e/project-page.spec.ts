// A project's own page: every milestone still to do open, a late one's question in its card, its notes beside its tasks or
// under them, Add note, and what's left of one that's done. What it says and does is goals/project.test.tsx's; here is what
// needs a browser: where things sit at each width and text size, what's in reach, and what stays after a reload. Also a
// project open in place on a computer: Add note there, and one with no milestones, which has just its tasks.

import { expect, onMac, test } from './platform';
import type { Locator, Page } from '@playwright/test';
import { expectTapTarget, namedProject, openCards, openGoal, openSeeded, projectRow, saved, screenStill, still, textSize } from './seed';
import type { Seed } from './seed';

test.use({ timezoneId: 'America/Chicago' });
test.beforeEach(async ({ page }, info) => {
  if (info.project.name === 'desktop') await page.setViewportSize({ width: 1360, height: 900 });
});

// Monday Nov 2, 2026, 2pm.
const NOW = new Date('2026-11-02T20:00:00Z');
const note = (id: string, title: string, project_id: string, body?: string): Seed => ({ type: 'memo', id, fields: { title, saved_on: '2026-10-20', home: { type: 'project', id: project_id }, ...(body ? { body } : {}) } });
const task = (id: string, project_id: string, milestone_id: string | null, title: string, fields = {}): Seed => ({ type: 'task', id, fields: { kind: 'project', project_id, milestone_id, title, estimate_min: 60, ...fields } });
const records: Seed[] = [
  { type: 'settings', id: 'settings', fields: { plan_stretch: { last_planned: '2026-10-01' } } },
  { type: 'objective', id: 'g1', fields: { title: 'Learn to bake bread', state: 'active' } },
  { type: 'project', id: 'p1', fields: { objective_id: 'g1', title: 'Bake a sourdough loaf', state: 'active', start: '2026-10-01', end: '2026-12-15' } },
  { type: 'milestone', id: 'm0', fields: { project_id: 'p1', title: 'Buy flour', due: '2026-10-10', met_at: '2026-10-09T15:00:00Z' } },
  { type: 'milestone', id: 'm1', fields: { project_id: 'p1', title: 'Make a starter', due: '2026-10-25' } },
  { type: 'milestone', id: 'm2', fields: { project_id: 'p1', title: 'First loaf', due: '2026-11-20' } },
  { type: 'milestone', id: 'm3', fields: { project_id: 'p1', title: 'Share a loaf', due: '2026-12-10' } },
  task('t0', 'p1', 'm0', 'Order flour', { done_at: '2026-10-08T15:00:00Z' }),
  task('t1', 'p1', 'm1', 'Mix flour and water', { done_at: '2026-10-20T15:00:00Z' }),
  task('t2', 'p1', 'm1', 'Feed the starter'),
  task('t3', 'p1', 'm2', 'Shape the dough'),
  task('t4', 'p1', 'm3', 'Invite friends'),
  task('t5', 'p1', null, 'Clean the oven'),
  note('n1', 'Flour we liked', 'p1', 'Stone ground, from the mill on the river.'),
  note('n2', 'Oven temperatures', 'p1'),
  { type: 'project', id: 'p2', fields: { objective_id: 'g1', title: 'Find a mill', state: 'finished', start: '2026-09-01', end: '2026-09-30' } },
  { type: 'milestone', id: 'm4', fields: { project_id: 'p2', title: 'Three visited', due: '2026-09-20', met_at: '2026-09-19T15:00:00Z' } },
  task('t6', 'p2', 'm4', 'Visit the one on the river', { done_at: '2026-09-18T15:00:00Z' }),
  task('t7', 'p2', null, 'Order a sack', { done_at: '2026-09-28T15:00:00Z' }),
  note('n3', 'What the miller said', 'p2'),
];
// Starts later, so it's under Future, with no milestones.
const trip: Seed[] = [
  { type: 'project', id: 'trip', fields: { objective_id: 'g1', title: 'Visit a bakery abroad', state: 'active', start: '2027-01-10', end: '2027-03-31' } },
  task('t8', 'trip', null, 'Ask about the course'),
  task('t9', 'trip', null, 'Look up trains'),
];

const shown = (page: Page) => page.locator('.pane[aria-hidden="false"]');
const notes = (page: Page) => shown(page).getByRole('region', { name: 'Notes' });
const box = async (l: Locator) => (await l.boundingBox())!;
async function open(page: Page, seeds: readonly Seed[] = records) {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.clock.install({ time: NOW });
  await openSeeded(page, seeds);
  await openCards(page);
  await namedProject(page, 'Bake a sourdough loaf').click();
  await expect(shown(page).getByRole('heading', { level: 1, name: 'Bake a sourdough loaf' })).toBeVisible();
  await screenStill(page);
  return errors;
}
const noSideways = async (page: Page) => expect(await shown(page).evaluate((p) => p.scrollWidth - p.clientWidth)).toBe(0);
/** Where the notes are: beside the tasks, their tops level, or under them and over the timeline. */
async function placed(page: Page): Promise<string> {
  const [groups, card, adds, chart] = [await box(shown(page).locator('.groups')), await box(notes(page)), await box(shown(page).getByRole('button', { name: 'Add milestone' })), await box(shown(page).locator('.projectpage .gantt').first())];
  if (card.x >= groups.x + groups.width) return Math.abs(card.y - groups.y) <= 1 ? 'beside' : `beside, ${card.y - groups.y}px lower`;
  return card.y > adds.y + adds.height && card.y + card.height < chart.y ? 'under' : 'elsewhere';
}

test('all of it is in sight: every task still to do, a late milestone’s question in its card, and the notes', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  const errors = await open(page);
  await expect(shown(page).getByRole('heading', { level: 1 })).toBeFocused();
  for (const name of ['Feed the starter', 'Shape the dough', 'Invite friends', 'Clean the oven']) await expect(shown(page).getByRole('button', { name, exact: true })).toBeVisible();
  await expect(shown(page).getByRole('button', { name: 'Order flour', exact: true })).toHaveCount(0);
  const starter = shown(page).getByRole('group', { name: 'Milestone: Make a starter' });
  await expect(starter.getByRole('group', { name: 'Make a starter was due Oct 25' })).toContainText('1h left.');
  expect(await placed(page)).toBe(phone ? 'under' : 'beside');
  await noSideways(page);

  const jump = shown(page).getByRole('button', { name: '2 notes' });
  if (phone) {
    await expectTapTarget(jump);
    await jump.click();
    await expect(notes(page).getByRole('heading', { name: 'Notes 2' })).toBeFocused();
    await expect(notes(page)).toBeInViewport({ ratio: 1 });
    await expectTapTarget(notes(page).getByRole('button', { name: 'Add note' }));
  } else await expect(jump).toBeHidden();
  await notes(page).getByRole('button', { name: /^Flour we liked/ }).click();
  await expect(page.getByRole('dialog', { name: 'Note: Flour we liked' })).toBeVisible();
  expect(errors).toEqual([]);
});

test('once its last open task is ticked, Plan says it has none open, in grey, and nothing asks', async ({ page }) => {
  const errors = await open(page, [
    records[0]!,
    records[1]!,
    { type: 'project', id: 'p1', fields: { objective_id: 'g1', title: 'Bake a sourdough loaf', state: 'active', start: '2026-10-01', end: '2026-12-15' } },
    task('t1', 'p1', null, 'Mix flour and water', { done_at: '2026-10-20T15:00:00Z' }),
    task('t2', 'p1', null, 'Feed the starter'),
    { type: 'project', id: 'p3', fields: { objective_id: 'g1', title: 'Build an oven', state: 'paused', start: '2026-10-01', end: '2026-12-15' } },
  ]);
  await shown(page).getByRole('checkbox', { name: 'Feed the starter done' }).click();
  await expect(page.getByText('Marked Feed the starter done.')).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(shown(page).locator('.projstatus .pill')).toHaveText('No open tasks');
  // Add task is there already.
  await expect(shown(page).getByRole('button', { name: 'Add task', exact: true })).toBeVisible();

  await openCards(page);
  await expect(namedProject(page, 'Bake a sourdough loaf').locator('.pill')).toHaveText('No open tasks');
  await expect(namedProject(page, 'Bake a sourdough loaf').locator('.pill')).toHaveClass(/p-n/);
  // A paused one has none open either, and says it's paused.
  await expect(namedProject(page, 'Build an oven').locator('.pill')).toHaveText('Paused');
  await expect(shown(page).locator('.pcqfoot')).toHaveText('1 with no open tasks');

  await openGoal(page, 'Learn to bake bread');
  const row = projectRow(page, 'Bake a sourdough loaf');
  await expect(row.locator('.pill')).toHaveText('No open tasks');
  await expect(row.locator('.pcrowtasks')).toHaveCount(0);
  await expect(row).toHaveAccessibleName(/^Bake a sourdough loaf, No open tasks\. (?!.*\btasks?\.)/);
  expect(errors).toEqual([]);
});

test('an answer to the late milestone’s question is said in a toast, whose Undo asks it again', async ({ page }) => {
  const errors = await open(page);
  const starter = shown(page).getByRole('group', { name: 'Milestone: Make a starter' });
  await starter.getByRole('button', { name: 'Update date' }).click();
  await starter.getByRole('button', { name: 'Move to Nov 9' }).click();
  const toast = page.locator('.toast');
  await expect(toast).toContainText('Make a starter now due Nov 9.');
  const undo = toast.getByRole('button', { name: 'Undo' });
  await expect(undo).toBeFocused();
  await expect(undo).toBeInViewport({ ratio: 1 });
  // Said there alone, as everywhere else.
  await expect(page.getByRole('button', { name: 'Undo' })).toHaveCount(1);
  await undo.click();
  await expect(starter.getByRole('group', { name: 'Make a starter was due Oct 25' })).toBeVisible();
  expect(errors).toEqual([]);
});

test('Add note writes one that belongs to the project, offline too, and it’s there after a reload', async ({ page, context }, info) => {
  const errors = await open(page, records.filter((r) => r.type !== 'memo'));
  await expect(notes(page)).toHaveCount(0);
  const add = shown(page).getByRole('button', { name: 'Add note' });
  // After Add task and Add milestone: on their line, or at the start of the next where the three don't fit, as on phone.
  const [a, t, m] = [await box(add), await box(shown(page).getByRole('button', { name: 'Add task', exact: true })), await box(shown(page).getByRole('button', { name: 'Add milestone' }))];
  if (info.project.name === 'phone') {
    expect([a.x, a.y >= t.y + t.height]).toEqual([t.x, true]);
    await expectTapTarget(add);
  } else expect(a.y).toBe(m.y);
  await context.setOffline(true);
  await add.click();
  const popup = page.getByRole('dialog', { name: 'Add note' });
  await expect(popup.getByLabel('Name')).toBeFocused();
  await page.keyboard.type('Hydration');
  await still(page);
  await page.screenshot({ path: info.outputPath('add-note.png') });
  await popup.getByRole('button', { name: 'Save' }).click();
  await expect(popup).toHaveCount(0);
  await expect(page.getByText('Added Hydration.')).toBeVisible();
  await expect(notes(page).getByRole('button', { name: /^Hydration/ })).toBeVisible();
  await expect(notes(page).getByRole('button', { name: 'Add note' })).toBeFocused();
  await saved(page, 'Hydration');
  await context.setOffline(false);
  await page.reload();
  await openCards(page);
  await namedProject(page, 'Bake a sourdough loaf').click();
  await expect(notes(page).getByRole('button', { name: /^Hydration/ })).toBeVisible();
  expect(errors).toEqual([]);
});

test('on a computer, a project open in place under Future takes a note, which shows there', async ({ page }, info) => {
  test.skip(info.project.name === 'phone', 'a project opens as a page there');
  const errors = await open(page, [...records, ...trip]);
  await openCards(page);
  await openGoal(page, 'Learn to bake bread');
  const row = shown(page).getByRole('region', { name: 'Future' }).locator('[data-project="trip"]');
  await row.getByRole('button', { name: /^Visit a bakery abroad, / }).click();
  const add = row.getByRole('button', { name: 'Add note' });
  await screenStill(page);
  expect((await box(add)).y).toBe((await box(row.getByRole('button', { name: 'Add milestone' }))).y);
  await add.click();
  await page.getByRole('dialog', { name: 'Add note' }).getByLabel('Name').fill('Opening hours');
  await page.getByRole('dialog', { name: 'Add note' }).getByRole('button', { name: 'Save' }).click();
  await expect(row.getByRole('region', { name: 'Notes' }).getByRole('button', { name: /^Opening hours/ })).toBeVisible();
  await expect(add).toBeFocused();
  await screenStill(page);
  await page.screenshot({ path: info.outputPath('note-in-place.png') });
  expect(errors).toEqual([]);
});

test('a project with no milestones has its tasks in a card with nothing over them, until its first milestone', async ({ page }, info) => {
  const errors = await open(page, [...records, ...trip]);
  await openCards(page);
  await openGoal(page, 'Learn to bake bread');
  await shown(page).getByRole('button', { name: /^Visit a bakery abroad, / }).click();
  await screenStill(page);
  const at = info.project.name === 'phone' ? shown(page) : shown(page).locator('[data-project="trip"]');
  await expect(at.getByText('Project end')).toHaveCount(0);
  const [first, add, card] = [await box(at.locator('.taskline').first()), await box(at.getByRole('button', { name: 'Add task', exact: true })), await box(at.locator('.msgroup'))];
  // One card, from its first task to Add task, with no more room over them than a row has.
  expect(first.y - card.y).toBeLessThan(6);
  expect(add.y).toBeGreaterThan(first.y);
  expect(add.y + add.height).toBeLessThanOrEqual(card.y + card.height);
  await expect(at.getByText('Starts Jan 10. Ends Mar 31')).toBeVisible();
  await noSideways(page);
  await page.screenshot({ path: info.outputPath('no-milestones.png') });

  await at.getByRole('button', { name: 'Add milestone' }).click();
  await page.getByLabel('Name').last().fill('Book the train');
  await page.getByLabel('Due date').fill('2027-02-20');
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(at.getByRole('group', { name: 'Project end, due Mar 31' }).getByText('Ask about the course')).toBeVisible();
  await expect(at.getByRole('group', { name: 'Milestone: Book the train' })).toBeVisible();
  expect(errors).toEqual([]);
});

test('a done project’s page, from Archived, has its milestones, its tasks and its notes', async ({ page }, info) => {
  const errors = await open(page);
  await openCards(page);
  await shown(page).getByRole('button', { name: 'Archived (1)' }).click();
  await shown(page).locator('.archived').getByRole('button', { name: 'Find a mill', exact: true }).click();
  await expect(shown(page).getByRole('heading', { level: 1, name: 'Find a mill' })).toBeVisible();
  await screenStill(page);
  await expect(shown(page).getByRole('heading', { level: 2 })).toHaveText(['Milestone: Three visited', 'Project end', /^Notes\s+1$/]);
  await expect(shown(page).locator('.taskline')).toHaveText([/Visit the one on the river.*Done Sep 18/, /Order a sack.*Done Sep 28/]);
  await expect(notes(page).getByRole('button', { name: /^What the miller said/ })).toBeVisible();
  await noSideways(page);
  await page.screenshot({ path: info.outputPath('done.png') });
  expect(errors).toEqual([]);
});

test('at the largest text everything on it is read by scrolling down alone, and pressed', async ({ page }, info) => {
  test.skip(info.project.name !== 'phone', "the phone's text sizes");
  await open(page);
  await textSize(page, 53);
  await still(page);
  await noSideways(page);
  const past = await shown(page).evaluate((pane) => {
    const edge = pane.getBoundingClientRect().right + 1;
    return [...pane.querySelectorAll<HTMLElement>('.projectpage *')].filter((e) => e.checkVisibility() && !e.closest('.sr, .gantt') && e.getBoundingClientRect().right > edge).map((e) => `${e.className} ${e.textContent?.slice(0, 30)}`);
  });
  expect(past).toEqual([]);
  // The count is under the goal rather than squeezed beside it, and takes its own press.
  const jump = shown(page).getByRole('button', { name: '2 notes' });
  const goal = await box(shown(page).locator('.ppgoal > .quiet'));
  expect((await box(jump)).y).toBeGreaterThanOrEqual(goal.y + goal.height - 1);
  await jump.click();
  await expect(notes(page).getByRole('heading', { name: 'Notes 2' })).toBeInViewport();
  await page.screenshot({ path: info.outputPath('largest-notes.png') });
});

test('the notes are beside the tasks from 1200 wide, and under them in a narrower window; a long list of them leaves no gap in the tasks', async ({ page }, info) => {
  test.skip(info.project.name === 'phone', "a computer's windows");
  await open(page, [...records, ...Array.from({ length: 14 }, (_, i) => note(`x${i}`, `Recipe ${i + 1} to try once the starter is ready`, 'p1', 'From the library book.'))]);
  // The Mac app's window is never narrower than 900.
  for (const [width, where] of ([[1440, 'beside'], [1200, 'beside'], [1199, 'under'], [900, 'under'], [768, 'under']] as const).filter(([w]) => !onMac || w >= 900)) {
    await page.setViewportSize({ width, height: 900 });
    await still(page);
    await expect.poll(() => placed(page), `at ${width}`).toBe(where);
    await expect(shown(page).getByRole('button', { name: '16 notes' })).toBeVisible({ visible: where === 'under' });
    await noSideways(page);
    if (where === 'beside') {
      const [adds, chart] = [await box(shown(page).getByRole('button', { name: 'Add milestone' })), await box(shown(page).locator('.card:has(.gantt)').last())];
      expect(chart.y - adds.y - adds.height, `the timeline under Add milestone at ${width}`).toBeLessThanOrEqual(24);
    }
  }
});
