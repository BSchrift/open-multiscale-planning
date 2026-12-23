// Goal backlogs in Pick tasks, at desktop and phone size: one No project band after the projects, its groups open
// until their name closes them.

import { expect, test } from './platform';
import { NOW, SAMPLE } from './pick-sample';
import { expectTapTarget, openSeeded, readRecord, startPlanningOnToday } from './seed';
import type { Seed } from './seed';

test.use({ timezoneId: 'America/Chicago' });

const SHOTS = process.env.E2E_SHOTS;

const records: Seed[] = [
  ...SAMPLE,
  { type: 'objective', id: 'gb', fields: { title: 'Learn to bake bread', state: 'active' } },
  { type: 'project', id: 'backlog:gb', fields: { objective_id: 'gb', title: 'Learn to bake bread, No project', state: 'active', start: '2026-10-01', end: '2027-03-31' } },
  { type: 'task', id: 'kb1', fields: { kind: 'project', project_id: 'backlog:gb', milestone_id: null, title: 'Watch a shaping video', estimate_min: 60, order: 1 } },
  { type: 'task', id: 'kb2', fields: { kind: 'project', project_id: 'backlog:gb', milestone_id: null, title: 'Read the book', estimate_min: 90, order: 2 } },
];

test('picks a backlog task for the week from its group, which closes and opens', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  await page.clock.install({ time: NOW });
  await openSeeded(page, records);
  await startPlanningOnToday(page);
  await page.getByRole('button', { name: 'Continue to picking tasks' }).click();
  await expect(page.getByRole('heading', { name: /^Pick tasks/ })).toBeVisible();

  const band = page.getByRole('region', { name: 'No project', exact: true });
  const sections = await page.locator('.plist section').evaluateAll((els) => els.map((e) => e.getAttribute('aria-label')));
  expect(sections.indexOf('No project')).toBeLessThan(sections.indexOf('One offs'));
  const group = band.getByRole('button', { name: /^Learn to bake bread/ });
  const video = band.getByRole('button', { name: 'Edit task Watch a shaping video', exact: true });
  await expect(video).toBeVisible();
  await expect(group).toHaveAttribute('aria-expanded', 'true');
  if (phone) await expectTapTarget(group);
  await group.click();
  await expect(video).toHaveCount(0);
  await group.click();
  await expect(video).toBeVisible();
  await band.scrollIntoViewIfNeeded();
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/pick-backlogs-${info.project.name}.png` });
  // The row's time button is the same as a project row's.
  await band.getByRole('button', { name: 'Add 1h to this week: Watch a shaping video' }).click();
  await expect.poll(async () => (await readRecord(page, 'week_pick', `pick:2026-11-16:kb1`))?.minutes).toBe(60);
});
