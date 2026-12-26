// A project's popup and Mark done on its page, at desktop and phone sizes: Mark done beside its status with nothing
// opened, the popup from its name or pen with its actions first, a paused project, and a done one opened from its goal.
// E2E_SHOTS=<folder> keeps a picture of each.

import { expect, test } from './platform';
import type { Page } from '@playwright/test';
import { expectTapTarget, openGoal, openInGoal, openProjectPopup, openSeeded, pane, readRecord, screenStill, textSize } from './seed';
import type { Seed } from './seed';

test.use({ timezoneId: 'America/Chicago' });

const NOW = new Date('2026-11-02T20:00:00Z'); // Monday 2pm
const SHOTS = process.env.E2E_SHOTS;

const records: Seed[] = [
  { type: 'objective', id: 'g1', fields: { title: 'Home', state: 'active' } },
  { type: 'project', id: 'p1', fields: { objective_id: 'g1', title: 'Kitchen renovation', state: 'active', start: '2026-10-01', end: '2026-12-15', weekly_aim: 180 } },
  { type: 'milestone', id: 'm1', fields: { project_id: 'p1', title: 'Fitters booked', due: '2026-11-20' } },
  { type: 'milestone', id: 'm2', fields: { project_id: 'p1', title: 'Units in', due: '2026-12-08' } },
  { type: 'task', id: 't0', fields: { kind: 'project', project_id: 'p1', milestone_id: 'm1', title: 'Measure the walls', estimate_min: 180, done_at: '2026-10-20T15:00:00Z' } },
  { type: 'task', id: 't1', fields: { kind: 'project', project_id: 'p1', milestone_id: 'm1', title: 'Get three quotes', estimate_min: 60 } },
  { type: 'task', id: 't2', fields: { kind: 'project', project_id: 'p1', milestone_id: 'm2', title: 'Order the worktop', estimate_min: 90 } },
  { type: 'project', id: 'p2', fields: { objective_id: 'g1', title: 'Garden shed', state: 'paused', paused_on: '2026-10-30', start: '2026-10-01', end: '2026-12-20' } },
  { type: 'task', id: 't3', fields: { kind: 'project', project_id: 'p2', title: 'Lay the base', estimate_min: 240 } },
  { type: 'project', id: 'p3', fields: { objective_id: 'g1', title: 'Paint the hallway', state: 'finished', start: '2026-09-01', end: '2026-10-15' } },
  { type: 'task', id: 't4', fields: { kind: 'project', project_id: 'p3', title: 'Two coats of white', estimate_min: 300, done_at: '2026-10-12T15:00:00Z' } },
];

/** A picture once nothing is moving. */
async function shot(page: Page, name: string, size: string) {
  if (!SHOTS) return;
  await screenStill(page);
  await expect(page.locator('.foldbox[data-moving]')).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => document.getAnimations().filter((a) => a.playState === 'running').length)).toBe(0);
  await page.screenshot({ path: `${SHOTS}/${name}-${size}.png` });
}

test('Mark done is beside a project’s status, asks about its open tasks, and Undo takes it back', async ({ page }, info) => {
  const size = info.project.name;
  const phone = size === 'phone';
  await page.clock.install({ time: NOW });
  await openSeeded(page, records);
  await openInGoal(page, 'Home', 'Kitchen renovation');
  const mark = pane(page, 'Plan').getByRole('button', { name: 'Mark done', exact: true });
  await expect(mark).toBeInViewport();
  if (phone) {
    await expectTapTarget(mark);
    await expectTapTarget(page.getByRole('button', { name: 'Edit Kitchen renovation', exact: true }));
  }
  await shot(page, '1-project-page', size);
  await mark.click();
  const ask = page.getByRole('dialog', { name: 'Mark Kitchen renovation done?' });
  await expect(ask).toContainText('2 open tasks, 2h 30m');
  await shot(page, '3-mark-done-asks', size);
  await ask.getByRole('button', { name: 'All 2 tasks, Choose' }).click();
  await page.getByRole('listbox', { name: 'Places' }).getByRole('option', { name: 'Home, No project' }).click();
  await ask.getByRole('button', { name: 'Yes, mark done' }).click();
  await expect(page.getByText('Marked Kitchen renovation done. Moved 2 tasks to Home, No project.')).toBeVisible();
  if (phone) {
    // Its page stays, with Unmark done where Mark done was.
    await expect(page.getByRole('button', { name: 'Unmark done' })).toBeVisible();
    await expect(page.getByRole('heading', { level: 1, name: 'Kitchen renovation' })).toBeVisible();
    await shot(page, '4-done-page', size);
  }
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect.poll(async () => (await readRecord(page, 'project', 'p1'))?.state).toBe('active');
  expect(await readRecord(page, 'task', 't1')).toMatchObject({ project_id: 'p1' });
});

test('a project’s popup pauses it with Undo, and keeps its bar in reach at the largest text', async ({ page }, info) => {
  const size = info.project.name;
  const phone = size === 'phone';
  await page.clock.install({ time: NOW });
  await openSeeded(page, records);
  await openInGoal(page, 'Home', 'Kitchen renovation');
  const popup = await openProjectPopup(page, 'Kitchen renovation');
  for (const name of ['Mark done', 'Pause', 'Drop']) {
    await expect(popup.getByRole('button', { name, exact: true })).toBeInViewport();
    if (phone) await expectTapTarget(popup.getByRole('button', { name, exact: true }));
  }
  await shot(page, '2-popup', size);
  await page.emulateMedia({ colorScheme: 'dark' });
  await shot(page, '6-popup-dark', size);
  await page.emulateMedia({ colorScheme: 'light' });
  await popup.getByRole('button', { name: 'Pause', exact: true }).click();
  await expect(popup.getByRole('button', { name: 'Resume', exact: true })).toBeVisible();
  await expect(page.getByText('Paused Kitchen renovation.')).toBeVisible();
  await page.getByRole('button', { name: 'Undo' }).last().click();
  await expect(popup.getByRole('button', { name: 'Pause', exact: true })).toBeVisible();
  expect((await readRecord(page, 'project', 'p1'))?.state).toBe('active');
  if (!phone) return;
  await textSize(page, 53);
  await expect(popup).toHaveClass(/\bbig\b/);
  await shot(page, '7-popup-largest-text', size);
  const wide = await popup.evaluate((el) => [...el.querySelectorAll('button, input, select, h2, .pill, .pillrow span')].filter((e) => e.getBoundingClientRect().right > innerWidth + 1 || e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).display !== 'inline').map((e) => `${e.tagName} ${e.textContent} ${e.clientWidth}/${e.scrollWidth}`));
  expect(wide, 'past the edge of the screen').toEqual([]);
  await popup.getByRole('button', { name: 'Save' }).scrollIntoViewIfNeeded();
  await expect(popup.getByRole('button', { name: 'Save' })).toBeInViewport();
  await shot(page, '7-popup-largest-text-scrolled', size);
});

test('a paused project has Resume, and a done one opens from its goal with Unmark done', async ({ page }, info) => {
  const size = info.project.name;
  await page.clock.install({ time: NOW });
  await openSeeded(page, records);
  await openInGoal(page, 'Home', 'Garden shed');
  let popup = await openProjectPopup(page, 'Garden shed');
  await expect(popup.getByRole('button', { name: 'Resume', exact: true })).toBeVisible();
  await shot(page, '5-paused', size);
  await popup.getByRole('button', { name: 'Cancel' }).click();

  await openGoal(page, 'Home');
  await page.getByRole('button', { name: 'Done, 1 project' }).click();
  const name = page.getByRole('button', { name: 'Paint the hallway', exact: true });
  await name.click();
  popup = page.getByRole('dialog', { name: 'Paint the hallway' });
  await expect(popup.getByRole('button', { name: 'Unmark done' })).toBeVisible();
  await expect(popup.getByText('5h logged')).toBeVisible();
  await shot(page, '4-done-popup', size);
  await popup.getByRole('button', { name: 'Unmark done' }).click();
  await expect(popup.getByRole('button', { name: 'Mark done', exact: true })).toBeVisible();
  await expect.poll(async () => (await readRecord(page, 'project', 'p3'))?.state).toBe('active');

  // With no open tasks, Drop asks in place of the actions, and its Cancel only puts them back; Mark done asks nothing.
  await popup.getByRole('button', { name: 'Drop', exact: true }).click();
  await popup.getByRole('alert').getByRole('button', { name: 'Cancel' }).click();
  await expect(popup.getByRole('button', { name: 'Drop', exact: true })).toBeVisible();
  await popup.getByRole('button', { name: 'Mark done', exact: true }).click();
  await expect(page.getByText('Marked Paint the hallway done.')).toBeVisible();
  await expect(popup.getByRole('button', { name: 'Unmark done' })).toBeVisible();
  await page.getByRole('button', { name: 'Undo' }).last().click();
  await expect(popup.getByRole('button', { name: 'Mark done', exact: true })).toBeVisible();
});
