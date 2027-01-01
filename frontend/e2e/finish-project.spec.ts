// Mark done or Drop on a project with open tasks, at desktop and phone sizes: the same dialog, a sheet on phone, from
// Pick's card, stretch planning's Overdue and the project's own page, with a place for each task and one Undo.

import { expect, test } from './platform';
import type { Locator, Page } from '@playwright/test';
import { openProject } from './journeys/journey';
import { expectOnTop, expectTapTarget, openInGoal, openSeeded, planStretch, readRecord, startPlanningOnToday, textSize } from './seed';
import type { Seed } from './seed';

test.use({ timezoneId: 'America/Los_Angeles' });

// Monday Dec 7, 10am Pacific, this week not yet planned. Kitchen renovation ended Nov 30 with four tasks open.
const NOW = new Date('2026-12-07T18:00:00Z');
const SHOTS = process.env.E2E_SHOTS;

const task = (id: string, project: string, milestone: string | null, title: string, estimate: number, extra: Record<string, unknown> = {}): Seed => ({
  type: 'task',
  id,
  fields: { kind: 'project', project_id: project, milestone_id: milestone, title, estimate_min: estimate, ...extra },
});
const records: Seed[] = [
  { type: 'settings', id: 'settings', fields: { plan_stretch: { last_planned: '2026-10-01' } } },
  { type: 'objective', id: 'home', fields: { title: 'Home', state: 'active' } },
  { type: 'project', id: 'kitchen', fields: { objective_id: 'home', title: 'Kitchen renovation', state: 'active', start: '2026-09-01', end: '2026-11-30' } },
  { type: 'milestone', id: 'fitters', fields: { project_id: 'kitchen', title: 'Book the fitters' } },
  task('k0', 'kitchen', null, 'Strip the old units', 600, { done_at: '2026-10-10T15:00:00Z' }),
  task('k1', 'kitchen', null, 'Measure the walls', 60),
  task('k2', 'kitchen', null, 'Get three quotes', 90),
  task('k3', 'kitchen', 'fitters', 'Visit the showroom', 120),
  task('k4', 'kitchen', 'fitters', 'Ask neighbours for fitter recommendations', 30),
  { type: 'project', id: 'shed', fields: { objective_id: 'home', title: 'Build the garden shed', state: 'active', start: '2026-09-01', end: '2027-04-30' } },
  { type: 'milestone', id: 'base', fields: { project_id: 'shed', title: 'Lay the base', due: '2027-02-06' } },
  task('s1', 'shed', 'base', 'Draw the plans', 120),
];

/** Opens a task's row's list of places and picks one. */
async function place(page: Page, dialog: Locator, title: string, option: string) {
  await dialog.getByRole('button', { name: new RegExp(`^${title},`) }).click();
  await page.getByRole('listbox', { name: 'Places' }).getByRole('option', { name: option }).click();
}

test('Mark project done on Pick sends each task where it was chosen, and one Undo puts it all back', async ({ page }, info) => {
  await page.clock.install({ time: NOW });
  await openSeeded(page, records);
  await startPlanningOnToday(page);
  // With nothing in the Inbox, planning opens on Pick tasks.
  await expect(page.getByRole('heading', { name: /^Pick tasks/ })).toBeVisible();
  await page.getByRole('button', { name: 'Mark project done' }).click();
  const dialog = page.getByRole('dialog', { name: 'Mark Kitchen renovation done?' });
  await expect(dialog.getByRole('heading', { name: 'Mark Kitchen renovation done?' })).toBeFocused();
  await expect(dialog).toContainText('4 open tasks, 5h');
  await place(page, dialog, 'Measure the walls', 'Mark done');
  await place(page, dialog, 'Get three quotes', 'Home, No project');
  await place(page, dialog, 'Visit the showroom', 'Lay the base, in Build the garden shed');
  await place(page, dialog, 'Ask neighbours for fitter recommendations', 'Delete');
  await expect(dialog.getByRole('button', { name: 'All 4 tasks, Mixed' })).toBeVisible();
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/finish-mixed-${info.project.name}.png` });
  await dialog.getByRole('button', { name: 'Yes, mark done' }).click();
  await expect(page.getByText('Marked Kitchen renovation done. Moved 2 tasks, marked 1 done, deleted 1.')).toBeVisible();
  expect((await readRecord(page, 'project', 'kitchen'))?.state).toBe('finished');
  expect(await readRecord(page, 'task', 'k1')).toHaveProperty('done_at');
  expect(await readRecord(page, 'task', 'k2')).toMatchObject({ project_id: 'backlog:home' });
  expect(await readRecord(page, 'task', 'k3')).toMatchObject({ project_id: 'shed', milestone_id: 'base' });
  expect(await readRecord(page, 'task', 'k4')).toHaveProperty('deleted_at');
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect.poll(async () => (await readRecord(page, 'project', 'kitchen'))?.state).toBe('active');
  expect(await readRecord(page, 'task', 'k3')).toMatchObject({ project_id: 'kitchen', milestone_id: 'fitters' });
  expect((await readRecord(page, 'task', 'k4'))?.deleted_at).toBeNull();
});

test("Drop project in stretch planning's Overdue sends All 4 tasks to One offs", async ({ page }) => {
  await page.clock.install({ time: NOW });
  // This week is planned, so Plan offers the next stretch.
  await openSeeded(page, [...records, { type: 'week_plan', id: 'week:2026-12-07', fields: { week_start: '2026-12-07', finished_at: '2026-12-07T16:00:00Z' } }]);
  await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'Plan' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Plan' })).toBeVisible();
  await planStretch(page);
  await page.getByRole('navigation', { name: 'Planning steps' }).getByRole('button', { name: /Projects/ }).click();
  await page.getByRole('button', { name: 'Drop project: Kitchen renovation' }).click();
  const dialog = page.getByRole('dialog', { name: 'Drop Kitchen renovation?' });
  await dialog.getByRole('button', { name: 'All 4 tasks, Choose' }).click();
  await page.getByRole('listbox', { name: 'Places' }).getByRole('option', { name: 'One offs' }).click();
  await dialog.getByRole('button', { name: 'Yes, drop' }).click();
  await expect(page.getByText('Dropped Kitchen renovation. Moved 4 tasks to One offs.').first()).toBeVisible();
  expect((await readRecord(page, 'project', 'kitchen'))?.state).toBe('dropped');
  for (const id of ['k1', 'k2', 'k3', 'k4']) expect(await readRecord(page, 'task', id)).toMatchObject({ kind: 'one_off', project_id: null });
});

test("Mark done beside a project's status, past its end date, asks where the tasks still on Choose go, then closes with them there", async ({ page }) => {
  await page.clock.install({ time: NOW });
  await openSeeded(page, records);
  await openInGoal(page, 'Home', 'Kitchen renovation');
  await page.getByRole('button', { name: 'Mark done', exact: true }).click();
  // Named by its heading, which the follow-up changes.
  const dialog = page.getByRole('dialog', { name: /^(Mark Kitchen renovation done|Where do these 2 tasks go)\?$/ });
  await place(page, dialog, 'Measure the walls', 'Mark done');
  await place(page, dialog, 'Visit the showroom', 'Inbox');
  await dialog.getByRole('button', { name: 'Yes, mark done' }).click();
  await expect(dialog.getByRole('heading', { name: 'Where do these 2 tasks go?' })).toBeFocused();
  const yes = dialog.getByRole('button', { name: 'Yes, mark done' });
  await expect(yes).toHaveAttribute('aria-disabled', 'true');
  expect((await readRecord(page, 'project', 'kitchen'))?.state).toBe('active');
  await dialog.getByRole('button', { name: 'Both tasks, Choose' }).click();
  await page.getByRole('listbox', { name: 'Places' }).getByRole('option', { name: 'Home, No project' }).click();
  await expect(yes).not.toHaveAttribute('aria-disabled');
  await yes.click();
  await expect(page.getByText('Marked Kitchen renovation done. Moved 3 tasks, marked 1 done.')).toBeVisible();
  expect(await readRecord(page, 'task', 'k3')).toMatchObject({ kind: 'inbox', project_id: null });
  expect(await readRecord(page, 'task', 'k4')).toMatchObject({ project_id: 'backlog:home', moved_from: 'fitters' });
});

// The owner's report (Dec 28): a long name's dot sat on a line of its own, with the name under it, and a milestone found
// by its project's name had neither dot nor indent.
test('the list of places keeps a long name beside its mark, says when each project is, and lines its milestones up under it', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  await page.clock.install({ time: NOW });
  await openSeeded(page, [
    ...records.map((r) => (r.id === 'shed' ? { ...r, fields: { ...r.fields, title: 'Build the garden shed and the raised beds along the south wall' } } : r)),
    { type: 'project', id: 'paths', fields: { objective_id: 'home', title: 'Garden paths', state: 'active', start: '2026-10-01', end: '2026-12-20' } },
  ]);
  const scope = await openProject(page, phone, 'Home', 'Kitchen renovation');
  await scope.getByRole('button', { name: /^Mark (project )?done/ }).first().click();
  await page.getByRole('dialog', { name: 'Mark Kitchen renovation done?' }).getByRole('button', { name: /^Measure the walls,/ }).click();
  const list = page.getByRole('listbox', { name: 'Places' });
  await expect(list.getByRole('option', { name: 'Garden paths, This stretch' })).toBeVisible();
  // Where each row's mark, name and label are drawn, the name by its first line.
  const rows = () =>
    list.getByRole('option').filter({ hasText: /garden|base/i }).evaluateAll((all) =>
      all.map((row) => {
        const box = row.getBoundingClientRect();
        const name = row.querySelector('.pkname')!;
        const range = document.createRange();
        range.selectNodeContents(name);
        const line = [...range.getClientRects()].find((r) => r.width > 0)!;
        const mark = row.querySelector('.projmark')?.getBoundingClientRect();
        const end = row.querySelector('.pkend')?.getBoundingClientRect();
        return {
          left: Math.round(line.left - box.left),
          beside: !mark || (mark.right <= line.left && Math.abs((mark.top + mark.bottom) / 2 - (line.top + line.bottom) / 2) <= 2),
          within: !end || (end.right <= box.right && end.bottom <= box.bottom && end.left >= line.left),
        };
      }),
    );
  for (const typed of ['', 'garden']) {
    await page.getByRole('combobox', { name: 'Search places' }).fill(typed);
    const drawn = await rows();
    expect(drawn).toHaveLength(3);
    for (const r of drawn) expect(r).toEqual({ left: drawn[0]!.left, beside: true, within: true });
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/places${typed && '-typed'}-${info.project.name}.png` });
  }
});

// The owner's picture (Jan 1): with a dozen projects neither Mark done nor Delete was on the phone's screen, since the whole
// list scrolled there, Mark done and Delete with it.
test('Mark done heads the list of places and Delete ends it, both in sight however many places scroll between', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  await page.clock.install({ time: NOW });
  const many = Array.from({ length: 12 }, (_, i): Seed[] => [
    { type: 'project', id: `p${i}`, fields: { objective_id: 'home', title: `Another project, number ${i + 1}`, state: 'active', start: '2026-10-01', end: '2026-12-20' } },
    { type: 'milestone', id: `p${i}m`, fields: { project_id: `p${i}`, title: `Its milestone, number ${i + 1}` } },
  ]).flat();
  await openSeeded(page, [...records, ...many]);
  const scope = await openProject(page, phone, 'Home', 'Kitchen renovation');
  await scope.getByRole('button', { name: /^Mark (project )?done/ }).first().click();
  const dialog = page.getByRole('dialog', { name: 'Mark Kitchen renovation done?' });
  for (const row of ['All 4 tasks', 'Measure the walls']) {
    await dialog.getByRole('button', { name: new RegExp(`^${row},`) }).click();
    const list = page.getByRole('listbox', { name: 'Places' });
    const search = page.getByRole('combobox', { name: 'Search places' });
    const [mark, del, last] = [list.getByRole('option', { name: 'Mark done' }), list.getByRole('option', { name: 'Delete' }), list.getByRole('option', { name: /^Its milestone, number 12/ })];
    const ends = async () => {
      for (const option of [mark, del]) {
        await expect(option).toBeInViewport({ ratio: 1 });
        await expectOnTop(option);
        if (phone) await expectTapTarget(option);
      }
      const box = async (l: Locator) => (await l.boundingBox())!;
      expect((await box(mark)).y).toBeGreaterThanOrEqual((await box(search)).y + (await box(search)).height);
      expect((await box(del)).y).toBeGreaterThan((await box(mark)).y + (await box(mark)).height);
    };
    await ends();
    await expect(last).not.toBeInViewport();
    await last.scrollIntoViewIfNeeded();
    await expect(last).toBeInViewport();
    await ends();
    await search.press('ArrowDown');
    await expect(search).toHaveAttribute('aria-activedescendant', (await mark.getAttribute('id'))!);
    await mark.click();
    await expect(dialog.getByRole('button', { name: new RegExp(`^${row},.* Mark done$`) })).toBeVisible();
  }

  if (!phone) return;
  // At the largest text on the smallest phone the two would leave the places no room, so all of it scrolls: Mark done first
  // as it opens, every place in reach, and Delete at its end.
  await page.setViewportSize({ width: 320, height: 568 });
  await textSize(page, 53);
  await dialog.getByRole('button', { name: /^Ask neighbours/ }).click();
  const list = page.getByRole('listbox', { name: 'Places' });
  await expect(list.getByRole('option', { name: 'Mark done' })).toBeInViewport();
  for (const name of [/^Its milestone, number 12/, 'Delete']) {
    const option = list.getByRole('option', { name });
    await option.scrollIntoViewIfNeeded();
    await expect(option).toBeInViewport({ ratio: 0.5 });
  }
  await list.getByRole('option', { name: 'Delete' }).click();
  await expect(dialog.getByRole('button', { name: /^Ask neighbours.* Delete$/ })).toBeVisible();
});
