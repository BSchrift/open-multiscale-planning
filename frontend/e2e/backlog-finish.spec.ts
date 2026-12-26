// Marking a project done from its popup with tasks left, at desktop and phone sizes: the close dialog takes the
// popup's place, and All 2 tasks sends both to the goal's backlog, with one Undo.

import { expect, test } from './platform';
import { expectTapTarget, openInGoal, openProjectPopup, openSeeded, readRecord } from './seed';
import type { Seed } from './seed';

test.use({ timezoneId: 'America/Chicago' });

const NOW = new Date('2026-11-02T20:00:00Z'); // Monday 2pm
const SHOTS = process.env.E2E_SHOTS;

const records: Seed[] = [
  { type: 'objective', id: 'g1', fields: { title: 'Learn to bake bread', state: 'active' } },
  { type: 'project', id: 'p1', fields: { objective_id: 'g1', title: 'Rye bread', state: 'active', start: '2026-10-01', end: '2026-12-15' } },
  { type: 'milestone', id: 'm1', fields: { project_id: 'p1', title: 'First loaf', due: '2026-11-20' } },
  { type: 'task', id: 't1', fields: { kind: 'project', project_id: 'p1', milestone_id: 'm1', title: 'Shape the dough', estimate_min: 60 } },
  { type: 'task', id: 't2', fields: { kind: 'project', project_id: 'p1', title: 'Bake it', estimate_min: 30 } },
];

test("Mark done in a project's popup sends All 2 tasks to the goal's backlog, in a dialog in the popup's place, with Undo", async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  await page.clock.install({ time: NOW });
  await openSeeded(page, records);
  await openInGoal(page, 'Learn to bake bread', 'Rye bread');
  const popup = await openProjectPopup(page, 'Rye bread');
  await popup.getByRole('button', { name: 'Mark done', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Mark Rye bread done?' });
  await expect(dialog).toContainText('2 open tasks, 1h 30m');
  await expect(popup).toBeHidden();
  await expect(dialog.getByRole('heading', { name: 'Mark Rye bread done?' })).toBeFocused();
  const all = dialog.getByRole('button', { name: 'All 2 tasks, Choose' });
  if (phone) {
    await expectTapTarget(all);
    await expectTapTarget(dialog.getByRole('button', { name: 'Shape the dough, 1 hour, Choose' }));
  }
  await all.click();
  await page.getByRole('listbox', { name: 'Places' }).getByRole('option', { name: 'Learn to bake bread, No project' }).click();
  await expect(dialog.getByRole('button', { name: 'Bake it, 30 minutes, Learn to bake bread, No project' })).toBeVisible();
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/finish-move-${info.project.name}.png` });
  await dialog.getByRole('button', { name: 'Yes, mark done' }).click();
  await expect(page.getByText('Marked Rye bread done. Moved 2 tasks to Learn to bake bread, No project.')).toBeVisible();
  // The popup is back, with Unmark done in Mark done's place.
  await expect(popup.getByRole('button', { name: 'Unmark done' })).toBeVisible();
  await expect(popup.getByRole('region', { name: 'Actions' })).toBeFocused();
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/project-done-${info.project.name}.png` });
  expect(await readRecord(page, 'task', 't1')).toMatchObject({ project_id: 'backlog:g1', milestone_id: null, moved_from: 'm1' });
  expect(await readRecord(page, 'milestone', 'm1')).toHaveProperty('dropped_at');
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect.poll(async () => (await readRecord(page, 'task', 't1'))?.project_id).toBe('p1');
  expect((await readRecord(page, 'project', 'p1'))?.state).toBe('active');
});
