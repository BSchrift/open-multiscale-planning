// Planning a stretch is where a goal's backlog is tidied: its block on the Goals step, Keep or Drop for what's gone
// untouched, and Make a project from these, at desktop and phone sizes.

import { expect, test } from './platform';
import type { Page } from '@playwright/test';
import { expectRowBeside, expectTapTarget, openSeeded, planStretch, readRecord, seed, textSize } from './seed';
import type { Seed } from './seed';

test.use({ timezoneId: 'America/Chicago' });

// Monday Nov 2, 2026, 2pm. Calendar quarters: planning is for Jan 1 to Mar 31.
const NOW = new Date('2026-11-02T20:00:00Z');
const SHOTS = process.env.E2E_SHOTS;

const records: Seed[] = [
  { type: 'settings', id: 'settings', fields: { plan_stretch: { last_planned: '2026-10-01' } } },
  { type: 'objective', id: 'g1', fields: { title: 'Learn to bake bread', state: 'active' } },
  { type: 'project', id: 'p1', fields: { objective_id: 'g1', title: 'Rye bread', state: 'active', start: '2026-10-01', end: '2027-06-30' } },
  { type: 'project', id: 'backlog:g1', fields: { objective_id: 'g1', title: 'Learn to bake bread, No project', state: 'active', start: '2026-10-01', end: '2027-03-31' } },
];
const untouched: Seed = { type: 'task', id: 'k1', fields: { kind: 'project', project_id: 'backlog:g1', milestone_id: null, title: 'Ask Sam for his focaccia recipe', estimate_min: 20, order: 1 } };
const fresh: Seed = { type: 'task', id: 'k2', fields: { kind: 'project', project_id: 'backlog:g1', milestone_id: null, title: 'Watch a shaping video', estimate_min: 60, order: 2 } };

async function openGoalsStep(page: Page) {
  // The first task arrives in April and isn't touched again, so it's untouched by November.
  await page.clock.install({ time: new Date('2026-04-02T17:00:00Z') });
  await openSeeded(page, [...records.slice(0, 4), untouched]);
  await page.clock.setSystemTime(NOW);
  await seed(page, [fresh]);
  await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'Plan' }).click();
  await planStretch(page);
  await expect(page.getByRole('heading', { name: /Goals\. Are these still your goals\?/ })).toBeFocused();
}

test("the Goals step shows each goal's backlog as a block, whose preview offers Keep and Delete and a way to the goal", async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  await openGoalsStep(page);
  const card = page.getByRole('region', { name: 'Learn to bake bread' });
  await card.getByRole('button', { name: '1 project, 2 tasks with no project, Learn to bake bread' }).click();
  const block = card.getByRole('button', { name: 'Open Learn to bake bread, No project' });
  await expect(block).toContainText('2 tasks, 1h 20m, 1 untouched since Apr 2');
  if (phone) await expectTapTarget(block);
  await block.click();
  const sheet = page.getByRole('dialog', { name: 'Learn to bake bread, No project' });
  const group = sheet.getByRole('group', { name: 'Untouched since Apr 2' });
  await expect(group.getByText('Ask Sam for his focaccia recipe')).toBeVisible();
  await expect(sheet.getByText('Watch a shaping video')).toBeVisible();
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/stretch-backlog-${info.project.name}.png` });
  const keep = group.getByRole('button', { name: 'Keep Ask Sam for his focaccia recipe' });
  if (phone) await expectRowBeside(group.locator('.strow'));
  if (phone) for (const target of [keep, group.getByRole('button', { name: 'Drop Ask Sam for his focaccia recipe' })]) await expectTapTarget(target);
  await keep.click();
  await expect(group).toHaveCount(0);
  await expect.poll(async () => (await readRecord(page, 'task', 'k1'))?.kept_at).toBeTruthy();
  // The step's own Undo waits behind the preview, for once it's closed.
  await sheet.getByRole('button', { name: 'Close' }).click();
  await expect(block).toBeFocused();
  await page.getByRole('button', { name: 'Undo: Kept Ask Sam for his focaccia recipe.' }).click();
  // Keep only restarts the task's clock, as the spec says, so its Undo clears kept_at and the task stays touched.
  await expect.poll(async () => (await readRecord(page, 'task', 'k1'))?.kept_at ?? null).toBeNull();
});

/** Review screens of what's on screen, light and dark, and on phone at the largest text size too. */
async function shots(page: Page, name: string, phone: boolean) {
  if (!SHOTS) return;
  for (const body of phone ? [17, 53] : [17]) {
    if (body !== 17) await textSize(page, body);
    for (const scheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme: scheme });
      await page.screenshot({ path: `${SHOTS}/${name}-${phone ? 'phone' : 'desktop'}-${scheme}${body === 17 ? '' : '-largest'}.png` });
    }
  }
  if (phone) await textSize(page, 17);
  await page.emulateMedia({ colorScheme: 'light' });
}

test('make a project from these: tick tasks in the backlog preview, name the project, and Undo puts them back', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  await openGoalsStep(page);
  const card = page.getByRole('region', { name: 'Learn to bake bread' });
  await card.getByRole('button', { name: '1 project, 2 tasks with no project, Learn to bake bread' }).click();
  await card.getByRole('button', { name: 'Open Learn to bake bread, No project' }).click();
  const sheet = page.getByRole('dialog', { name: 'Learn to bake bread, No project' });
  const toggle = sheet.getByRole('button', { name: 'Make a project from these' });
  await shots(page, 'stretch-preview', phone);
  if (phone) await expectTapTarget(toggle);
  await toggle.click();
  const watch = sheet.getByRole('checkbox', { name: 'Select Watch a shaping video' });
  await expect(watch).not.toBeChecked();
  await watch.check();
  await expect(sheet.getByText('1 selected')).toBeVisible();
  const make = sheet.getByRole('button', { name: 'Make a project' });
  if (phone) for (const target of [make, sheet.getByRole('button', { name: 'Select all' }), sheet.getByRole('button', { name: 'Cancel', exact: true })]) await expectTapTarget(target);
  if (phone) {
    // At the largest text size the bar wraps, so Cancel stays on screen.
    await textSize(page, 53);
    const cancel = await sheet.getByRole('button', { name: 'Cancel', exact: true }).boundingBox();
    expect(cancel!.x + cancel!.width).toBeLessThanOrEqual(page.viewportSize()!.width);
    await textSize(page, 17);
  }
  await shots(page, 'stretch-select', phone);
  await make.click();
  const form = page.getByRole('form', { name: 'New project from 1 task' });
  await form.getByRole('textbox', { name: 'Name' }).fill('Shaping');
  await shots(page, 'stretch-make-project', phone);
  await form.getByRole('button', { name: 'Make project' }).click();
  const made = card.getByRole('button', { name: 'Open project Shaping' });
  await expect(made).toBeFocused();
  await expect(sheet).toHaveCount(0);
  await shots(page, 'stretch-made', phone);
  const moved = await readRecord(page, 'task', 'k2');
  expect(await readRecord(page, 'project', String(moved!.project_id))).toMatchObject({ title: 'Shaping', objective_id: 'g1', state: 'active' });
  expect((await readRecord(page, 'task', 'k1'))?.project_id).toBe('backlog:g1');

  await page.getByRole('button', { name: 'Undo: Made Shaping with 1 task.' }).click();
  await expect.poll(async () => (await readRecord(page, 'task', 'k2'))?.project_id).toBe('backlog:g1');
  await expect(made).toHaveCount(0);
});
