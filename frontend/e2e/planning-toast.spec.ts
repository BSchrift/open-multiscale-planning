import { expect, test } from './platform';
import type { Locator, Page } from '@playwright/test';
import { NOW as PICK_NOW, SAMPLE } from './pick-sample';
import { expectOnTop, openSeeded, startPlanningOnToday } from './seed';

// On phone, planning keeps a toast above its bottom bar, and Pick's strip of what needs you sits on top of the room it
// takes. Any press puts the toast away, so the strip drops into its place while the finger is still down, and the release
// lands on whatever has moved under it: the button pressed never gets its click. A press that puts away the green check
// does the same the other way, as the toast waiting behind the check comes in and lifts the strip. Found by
// offline-flows.spec.ts, whose planning test failed now and then as it pressed Place here with Process's check or toast
// still showing. In Schedule the toast takes no room: it sits over the day, above the dock, so one still showing from the
// step before has to move up off the dock's buttons.

test.use({ timezoneId: 'America/Chicago' });

const NOW = new Date('2026-11-02T20:00:00Z'); // Monday 2pm in Chicago, this week not yet planned.
const WEEK = '2026-11-02';

/** Pressed as a finger does: down, then up in the same place, wherever what was pressed has gone. */
async function press(page: Page, button: Locator) {
  const box = (await button.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.up();
}

test('phone: a toast from the step before moves up off Schedule’s dock, whose buttons take the first press', async ({ page }, info) => {
  test.skip(info.project.name !== 'phone', 'The toast holds the layout in the phone flow only');
  await page.clock.install({ time: NOW });
  await openSeeded(page, [
    { type: 'project', id: 'p', fields: { title: 'Write the report', state: 'active', start: '2026-10-01', end: '2026-12-31' } },
    { type: 'task', id: 't1', fields: { kind: 'project', project_id: 'p', title: 'Write chapter one', estimate_min: 120 } },
    { type: 'week_pick', id: `pick:${WEEK}:t1`, fields: { week_start: WEEK, task_id: 't1', minutes: 120 } },
    { type: 'task', id: 'i1', fields: { kind: 'inbox', title: 'Rake the leaves' } },
  ]);
  await startPlanningOnToday(page);
  await page.getByRole('button', { name: 'Process 1 item' }).click();
  await page.getByRole('dialog', { name: 'Process Inbox' }).getByRole('button', { name: /^Where it goes/ }).click();
  await page.getByRole('dialog', { name: 'Where it goes' }).getByRole('option', { name: 'Write the report' }).click();
  await page.getByRole('dialog', { name: 'Process Inbox' }).getByRole('button', { name: 'Add to Write the report', exact: true }).click();
  // The toast stays while the pointer rests on it, and keys don't put it away, so it's still there in Schedule.
  const toast = page.locator('.toast');
  await toast.hover();
  const steps = page.getByRole('navigation', { name: 'Planning steps' });
  await steps.getByRole('button', { name: 'Schedule' }).focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: 'All picked tasks, 0 of 1 placed' })).toBeVisible();
  await expect(toast).toBeVisible();
  const placeHere = page.getByRole('button', { name: 'Place here' });
  await expectOnTop(placeHere);
  await press(page, placeHere);
  await expect(page.getByRole('button', { name: 'All picked tasks, 1 of 1 placed' })).toBeVisible();
});

test('phone: a press that puts a toast away still presses the button that moves as it goes', async ({ page }, info) => {
  test.skip(info.project.name !== 'phone', 'The toast holds the layout in the phone flow only');
  await page.clock.install({ time: PICK_NOW });
  await openSeeded(page, SAMPLE);
  await startPlanningOnToday(page);
  await page.getByRole('button', { name: 'Continue to picking tasks' }).click();
  await page.getByRole('checkbox', { name: 'Mark done: Collect the sources' }).click();
  const toast = page.locator('.toast');
  await expect(toast).toContainText('Collect the sources done.');
  const show = page.getByRole('button', { name: /^Show the \d+ that need you/ });
  const held = (await show.boundingBox())!.y;
  await press(page, show);
  await expect(page.getByRole('dialog', { name: /^Need you/ })).toBeVisible();
  // The toast went with the press, and the strip dropped into its room.
  await expect(toast).toHaveCount(0);
  expect((await show.boundingBox())!.y).toBeGreaterThan(held + 40);
});
