import { expect, test } from './platform';
import type { Page } from '@playwright/test';
import { expectOnTop, expectTapTarget, grabMouse, openSeeded, pressOn, release, startPlanningThenUndo } from './seed';
import type { Seed } from './seed';

test.use({ timezoneId: 'America/Chicago' });

const NOW = new Date('2026-11-02T20:00:00Z'); // Monday 2pm in Chicago, with this week not yet planned.
const WEEK = '2026-11-02';
const pick = (task: string, minutes: number): Seed => ({ type: 'week_pick', id: `pick:${WEEK}:${task}`, fields: { week_start: WEEK, task_id: task, minutes } });

const records: Seed[] = [
  { type: 'project', id: 'report', fields: { title: 'Write the report', state: 'active', start: '2026-10-01', end: '2026-12-15' } },
  { type: 'milestone', id: 'm1', fields: { project_id: 'report', title: 'Gather notes', due: '2026-10-18' } },
  { type: 'milestone', id: 'm2', fields: { project_id: 'report', title: 'Draft chapters', due: '2026-11-09' } },
  { type: 'task', id: 't1', fields: { kind: 'project', project_id: 'report', milestone_id: 'm1', title: 'Collect the sources', estimate_min: 120 } },
  { type: 'task', id: 't2', fields: { kind: 'project', project_id: 'report', milestone_id: 'm2', title: 'Write chapter one', estimate_min: 240 } },
  { type: 'task', id: 'o1', fields: { kind: 'one_off', title: 'Paint the fence', estimate_min: 90, schedule: { type: 'once', from: '2026-11-04' } } },
  { type: 'practice', id: 'pr', fields: { title: 'Morning stretch', target_min: 30, per: 'day', days: [1, 2], preferred_times: [420], state: 'active' } },
  pick('t1', 120),
  pick('t2', 240),
  pick('o1', 90),
  // Morning stretch is already placed on both its days, 7am in Chicago.
  { type: 'time_block', id: 's1', fields: { practice_id: 'pr', start: '2026-11-03T13:00:00Z', end: '2026-11-03T13:30:00Z', tz: 'America/Chicago' } },
  { type: 'time_block', id: 's2', fields: { practice_id: 'pr', start: '2026-11-04T13:00:00Z', end: '2026-11-04T13:30:00Z', tz: 'America/Chicago' } },
];

async function openSchedule(page: Page, phone: boolean, seeded: readonly Seed[] = records) {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.clock.install({ time: NOW });
  await openSeeded(page, seeded);
  await startPlanningThenUndo(page);
  await page.getByRole('navigation', { name: 'Planning steps' }).getByRole('button', { name: phone ? 'Schedule' : '3. Schedule' }).click();
  // Does it fit reads the week on its own, so it can draw after the step has, as a line above it that moves the step down.
  // Once it's in, a box measured on the step stays put. On phone it's the line that opens its sheet.
  await expect(page.getByRole(phone ? 'button' : 'region', { name: /^Does it fit\?/ })).toBeVisible();
  return errors;
}

test('desktop: drag the task to a time, place it, then place the rest with Undo', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'The grid is the desktop layout');
  const errors = await openSchedule(page, false);
  await expect(page.getByText('3 to place · 2 at their set times')).toBeVisible();
  const draft = page.getByRole('group', { name: /^Collect the sources, Mon Nov 2, 2pm to 4pm, Project\./ });
  await expect(draft).toBeVisible();
  await expect(page.getByRole('group', { name: /^Morning stretch, Tue Nov 3, 7am to 7:30am, Practice\./ })).toBeVisible();
  await page.screenshot({ path: info.outputPath('schedule-desktop.png') });

  // One column right and 48px down: a day later and an hour later, at 48px an hour.
  const box = (await draft.boundingBox())!;
  const column = (await page.locator('.colbody').first().boundingBox())!;
  await grabMouse(page, { x: box.x + box.width / 2, y: box.y + 8 });
  await page.mouse.move(box.x + box.width / 2 + column.width / 2, box.y + 30, { steps: 4 });
  await page.mouse.move(box.x + box.width / 2 + column.width + 2, box.y + 56, { steps: 4 });
  await page.mouse.up();
  await expect(page.getByRole('group', { name: /^Collect the sources, Tue Nov 3, 3pm to 5pm, Project\./ })).toBeVisible();
  await expect(page.getByText('Tue Nov 3, 3pm to 5pm (2h)')).toBeVisible();

  await page.getByRole('button', { name: 'Place here' }).click();
  await expect(page.getByText('2 to place · 2 at their set times')).toBeVisible();
  // The row in the list, rather than the same task's name under Now, which opens its popup.
  await expect(page.getByRole('list', { name: 'Tasks' }).getByRole('button', { name: /^Write chapter one/ })).toHaveAttribute('aria-current', 'step');
  // Now moves on to the next task, and focus with it, at the top of the list rather than falling to the page.
  await expect(page.getByRole('region', { name: 'Placing Write chapter one' }).getByRole('button', { name: 'Place here' })).toBeFocused();

  await page.getByRole('button', { name: 'Place the rest at suggested times' }).click();
  await expect(page.getByText('Nothing left to place · 2 at their set times')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'All tasks are placed' })).toBeFocused();
  await page.screenshot({ path: info.outputPath('schedule-desktop-placed.png') });
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(page.getByText('2 to place · 2 at their set times')).toBeVisible();
  expect(errors).toEqual([]);
});

test('desktop: moving a practice session asks whether to use the new time in future weeks', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'The grid is the desktop layout');
  const errors = await openSchedule(page, false);
  const session = page.getByRole('group', { name: /^Morning stretch, Tue Nov 3, 7am to 7:30am, Practice\./ });
  await session.focus();
  await page.keyboard.press('ArrowDown');
  const ask = page.getByRole('group', { name: 'Use 7:15am in future weeks too?' });
  await expect(ask).toHaveAccessibleDescription('Morning stretch moved to Tue 7:15am.');
  // Announced rather than focused, so the arrow keys go on moving the session; from inside it, Escape is No.
  await expect(ask.getByRole('status')).toHaveText('Morning stretch moved to Tue 7:15am. Use 7:15am in future weeks too?');
  await ask.getByRole('button', { name: 'No, just this week' }).focus();
  await page.keyboard.press('Escape');
  await expect(ask).toHaveCount(0);
  await expect(page.getByRole('group', { name: /^Morning stretch, Tue Nov 3, 7:15am to 7:45am, Practice\./ })).toBeVisible();
  expect(errors).toEqual([]);
});

test('desktop: the draft floats over a placed block, which stays put, and Place here asks, then Replace takes it off to place again', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'The grid is the desktop layout');
  const errors = await openSchedule(page, false);
  const session = page.getByRole('group', { name: /^Morning stretch, Tue Nov 3, 7am to 7:30am, Practice\./ });
  const was = await session.boundingBox();
  const draft = page.getByRole('group', { name: /^Collect the sources, Mon Nov 2, 2pm to 4pm, Project\. Being placed\./ });

  // One column right and 336px up: a day later and seven hours earlier, at 48px an hour.
  const box = (await draft.boundingBox())!;
  const column = (await page.locator('.colbody').first().boundingBox())!;
  await grabMouse(page, { x: box.x + box.width / 2, y: box.y + 8 });
  await page.mouse.move(box.x + box.width / 2 + column.width / 2, box.y - 168, { steps: 4 });
  await page.mouse.move(box.x + box.width / 2 + column.width + 2, box.y - 328, { steps: 4 });
  await page.mouse.up();
  await expect(page.getByRole('group', { name: /^Collect the sources, Tue Nov 3, 7am to 9am, Project\. Being placed\./ })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Placing Collect the sources' }).getByRole('status')).toContainText('Overlaps Morning stretch, ');
  expect(await session.boundingBox()).toEqual(was);
  await page.screenshot({ path: info.outputPath('schedule-overlap-desktop.png') });

  await page.getByRole('button', { name: 'Place here' }).click();
  const ask = page.getByRole('dialog', { name: 'Schedule both at the same time?' });
  await expect(ask.getByRole('button', { name: 'Keep both' })).toBeFocused();
  await page.screenshot({ path: info.outputPath(`schedule-both-ask-${info.project.name}.png`) });
  await ask.getByRole('button', { name: 'Replace' }).click();
  await expect(session).toHaveCount(0);
  await expect(page.getByText('Removed Morning stretch from the calendar to place again')).toBeVisible();
  await expect(page.getByRole('button', { name: /^Morning stretch/ }).locator('.schedmark [data-icon="done"]')).toHaveCount(0);
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(session).toBeVisible();
  await expect(page.getByRole('group', { name: /^Collect the sources, Mon Nov 2, 2pm to 4pm/ })).toBeVisible();
  expect(errors).toEqual([]);
});

test('phone: the draft floats beside a placed block, which stays put, and Place here asks, then Replace takes it off to place again', async ({ page }, info) => {
  test.skip(info.project.name !== 'phone', 'The strip and dock are the phone layout');
  const errors = await openSchedule(page, true);
  await page.getByRole('group', { name: 'Compare days' }).getByRole('button', { name: /^Tue Nov 3,/ }).click();
  await page.getByRole('button', { name: 'Move to Tue Nov 3' }).click();
  const session = page.getByRole('slider', { name: /^Morning stretch\./ });
  const was = await session.boundingBox();
  const handle = page.getByRole('slider', { name: /^Time for Collect the sources, being placed\./ });
  await expect(handle).toHaveAttribute('aria-valuetext', 'Tue Nov 3, 7:30am to 9:30am');

  // Half an hour up, at 48px an hour.
  const box = (await handle.boundingBox())!;
  await grabMouse(page, { x: box.x + box.width / 2, y: box.y + 12 });
  await page.mouse.move(box.x + box.width / 2, box.y, { steps: 3 });
  await page.mouse.move(box.x + box.width / 2, box.y - 12, { steps: 3 });
  await page.mouse.up();
  await expect(handle).toHaveAttribute('aria-valuetext', 'Tue Nov 3, 7am to 9am');
  await expect(page.getByRole('region', { name: 'Placing Collect the sources' }).getByRole('status')).toContainText('Overlaps Morning stretch, ');
  expect(await session.boundingBox()).toEqual(was);
  await page.screenshot({ path: info.outputPath('schedule-overlap-phone.png') });

  await page.getByRole('button', { name: 'Place here' }).click();
  const ask = page.getByRole('dialog', { name: 'Schedule both at the same time?' });
  await expect(ask.getByRole('button', { name: 'Keep both' })).toBeFocused();
  await page.screenshot({ path: info.outputPath(`schedule-both-ask-${info.project.name}.png`) });
  await ask.getByRole('button', { name: 'Replace' }).click();
  await expect(session).toHaveCount(0);
  const said = page.locator('.pktoast', { hasText: 'Removed Morning stretch from the calendar to place again' });
  await said.getByRole('button', { name: 'Undo' }).click();
  await page.getByRole('group', { name: 'Compare days' }).getByRole('button', { name: /^Tue Nov 3,/ }).click();
  await expect(session).toBeVisible();
  expect(errors).toEqual([]);
});

test('phone: compare days, move the task to another day, place it, and place the rest from All tasks', async ({ page }, info) => {
  test.skip(info.project.name !== 'phone', 'The strip and dock are the phone layout');
  const errors = await openSchedule(page, true);
  const strip = page.getByRole('group', { name: 'Compare days' });
  await expect(strip.getByRole('button')).toHaveCount(7);
  await expectTapTarget(strip.getByRole('button').first());
  await expect(page.getByText('Mon Nov 2, 2pm to 4pm (2h)')).toBeVisible();
  const summary = page.getByRole('button', { name: 'All picked tasks, 3 to place · 2 at their set times' });
  await expectTapTarget(summary);
  await page.screenshot({ path: info.outputPath('schedule-phone.png') });
  // The task's name in the dock opens its popup, and is a whole tap target.
  const name = page.locator('.flowdock').getByRole('button', { name: 'Collect the sources', exact: true });
  await expectTapTarget(name);
  await name.click();
  const popup = page.getByRole('dialog', { name: 'Collect the sources' });
  await expect(popup.getByRole('button', { name: 'Delete task' })).toBeVisible();
  await popup.getByRole('button', { name: 'Cancel' }).click();
  await expect(popup).toHaveCount(0);

  await strip.getByRole('button', { name: /^Tue Nov 3, .*, 7:30am suggested(,|$)/ }).click();
  await expect(page.getByRole('heading', { name: 'Tue Nov 3' })).toBeVisible();
  const moveHere = page.getByRole('button', { name: 'Move to Tue Nov 3' });
  await expectTapTarget(moveHere);
  await moveHere.click();
  await expect(page.getByText('Tue Nov 3, 7:30am to 9:30am (2h)')).toBeVisible();

  // The block moves by keys too, 15 minutes a step, and the practice at 7am stays where it is.
  const handle = page.getByRole('slider', { name: /^Time for Collect the sources/ });
  await handle.focus();
  await page.keyboard.press('ArrowDown');
  await expect(handle).toHaveAttribute('aria-valuetext', 'Tue Nov 3, 7:45am to 9:45am');

  const place = page.getByRole('button', { name: 'Place here' });
  await expectTapTarget(place);
  await place.click();
  await expect(page.getByRole('button', { name: 'All picked tasks, 2 to place · 2 at their set times' })).toBeVisible();

  await page.getByRole('button', { name: 'All picked tasks, 2 to place · 2 at their set times' }).click();
  const sheet = page.getByRole('dialog', { name: 'All picked tasks' });
  await expect(sheet.getByRole('list', { name: 'At their set times · 2' }).getByText('Morning stretch')).toBeVisible();
  await page.screenshot({ path: info.outputPath('schedule-phone-list.png') });
  await sheet.getByRole('button', { name: 'Place the rest at suggested times' }).click();
  await expect(sheet).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'All picked tasks, Nothing left to place · 2 at their set times' })).toBeVisible();
  await expect(page.getByText('All tasks are placed')).toBeVisible();
  await page.screenshot({ path: info.outputPath('schedule-phone-placed.png') });
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(page.getByRole('button', { name: 'All picked tasks, 2 to place · 2 at their set times' })).toBeVisible();
  expect(errors).toEqual([]);
});

test("a practice's row reads its schedule, and on desktop Place the rest puts each session at its own day's time, with one Undo", async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.clock.install({ time: NOW });
  await openSeeded(page, [
    { type: 'practice', id: 'pr', fields: { title: 'Morning stretch', target_min: 30, per: 'day', days: [1, 2], preferred_times: [420], day_times: [null, null, 540, null, null, null, null], state: 'active' } },
  ]);
  // Both its days land at their set times on opening; Undo takes them off, so they wait to be placed.
  await expect(page.getByText('Placed 2 practice sessions at their set times this week.')).toBeVisible();
  await page.getByRole('button', { name: 'Undo' }).click();
  await startPlanningThenUndo(page);
  await page.getByRole('navigation', { name: 'Planning steps' }).getByRole('button', { name: phone ? 'Schedule' : '3. Schedule' }).click();
  await expect(page.getByText('Practice, 30m on Tue around 7am, Wed around 9am').first()).toBeVisible();
  await expect(page.getByText('Also this week: Wed 9am.')).toBeVisible();
  await page.screenshot({ path: info.outputPath(`schedule-practice-${info.project.name}.png`) });
  if (phone) return expect(errors).toEqual([]);
  await page.getByRole('button', { name: 'Place the rest at suggested times' }).click();
  const tue = page.getByRole('group', { name: /^Morning stretch, Tue Nov 3, 7am to 7:30am, Practice\./ });
  const wed = page.getByRole('group', { name: /^Morning stretch, Wed Nov 4, 9am to 9:30am, Practice\./ });
  await expect(tue).toBeVisible();
  await expect(wed).toBeVisible();
  await page.getByRole('button', { name: 'Undo' }).click();
  // Tuesday's session is back to being placed, and Wednesday's is gone.
  await expect(page.getByRole('group', { name: /^Morning stretch, Tue Nov 3, 7am to 7:30am, Practice\. Being placed/ })).toBeVisible();
  await expect(wed).toHaveCount(0);
  expect(errors).toEqual([]);
});

// A long week: Morning stretch already placed, Evening walk taken off its set time so it's still to place, then eighteen
// half-hour tasks.
const chores = ['Collect the sources', 'Write chapter one', 'Write chapter two', 'Read the brief', 'Call the printer', 'Sort the receipts', 'Draft the agenda', 'Book the venue', 'Review the budget', 'Email the team', 'Plan the launch', 'Fix the gutter', 'Check the tyres', 'Renew the passport', 'Clean the garage', 'Back up photos', 'Order the parts', 'Write the summary'];
const longWeek: Seed[] = [
  ...records.filter((r) => r.type === 'project' || r.type === 'practice' || r.id === 's1' || r.id === 's2'),
  { type: 'practice', id: 'walk', fields: { title: 'Evening walk', target_min: 30, per: 'day', days: [5], preferred_times: [1080], state: 'active' } },
  { type: 'time_block', id: 'session:walk:2026-11-07', fields: { practice_id: 'walk', start: '2026-11-08T00:00:00Z', end: '2026-11-08T00:30:00Z', tz: 'America/Chicago', cancelled: true } },
  // Ids that sort as the list does, since tasks alike come up in id order.
  ...chores.flatMap((title, i): Seed[] => [
    { type: 'task', id: `c${String(i).padStart(2, '0')}`, fields: { kind: 'project', project_id: 'report', title, estimate_min: 30 } },
    pick(`c${String(i).padStart(2, '0')}`, 30),
  ]),
];

test('desktop: in a long list the placing bar stays at the foot of the week, and nothing moves under the pointer', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'The list beside the week is the desktop layout');
  await page.setViewportSize({ width: 1280, height: 800 });
  const errors = await openSchedule(page, false, longWeek);
  const now = page.getByRole('region', { name: /^Placing / });
  const title = now.locator('.placingname');
  // Practices are up first, in a list of their own above the tasks, and those at their set times are ticked below them.
  await expect(page.getByText('19 to place · 2 at their set times')).toBeVisible();
  await expect(title).toHaveText('Evening walk');
  const practices = page.getByRole('list', { name: 'Practices' });
  await expect(page.getByRole('list', { name: 'At their set times · 2' }).getByText('Morning stretch')).toBeVisible();
  expect((await practices.boundingBox())!.y).toBeLessThan((await page.getByRole('list', { name: 'Tasks' }).boundingBox())!.y);
  await page.screenshot({ path: info.outputPath('schedule-practices-desktop.png') });

  // Placing one task after another, Place here stays where it is, at the foot of the week, and keeps focus. Evening walk
  // lands at its set time, so it joins the group.
  const place = now.getByRole('button', { name: 'Place here' });
  await place.click();
  await expect(title).toHaveText('Collect the sources');
  const first = (await place.boundingBox())!;
  for (let n = 3; n <= 11; n++) {
    await place.click();
    await expect(page.getByText(`${20 - n} to place · 3 at their set times`)).toBeVisible();
    await expect(place).toBeFocused();
    expect((await place.boundingBox())!.y).toBe(first.y);
  }
  await expect(title).toHaveText('Email the team');
  await page.screenshot({ path: info.outputPath('schedule-long-desktop.png') });

  // Down the list, a row clicked opens its task's popup, stays under the pointer, gets focus back as the popup closes,
  // and the bar shows it.
  const far = page.getByRole('list', { name: 'Tasks' }).getByRole('button', { name: /^Write the summary/ });
  await far.scrollIntoViewIfNeeded();
  const before = (await far.boundingBox())!;
  await far.click();
  const popup = page.getByRole('dialog', { name: 'Write the summary' });
  await expect(popup).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(popup).toHaveCount(0);
  await expect(title).toHaveText('Write the summary');
  expect((await far.boundingBox())!.y).toBe(before.y);
  await expect(far).toBeFocused();
  await expect(now).toBeInViewport({ ratio: 0.9 });
  // Going back up the list by keys, past rows scrolled under the pinned Does it fit bar, each stops clear of it rather
  // than behind it.
  for (let i = 0; i < 20; i++) {
    await page.keyboard.press('Shift+Tab');
    const pinned = (await page.locator('.planpin:visible').boundingBox())!;
    expect((await page.locator(':focus').boundingBox())!.y).toBeGreaterThanOrEqual(pinned.y + pinned.height - 1);
  }
  // Two stops a row, the row and its Remove: ten rows up.
  await expect(page.getByRole('button', { name: /^Book the venue/ })).toBeFocused();
  await page.screenshot({ path: info.outputPath('schedule-long-scrolled-desktop.png') });

  // Remove from this week asks first, with focus on Cancel; Esc keeps it and goes back to the action.
  const remove = page.getByRole('button', { name: 'Remove Email the team from this week' });
  await remove.click();
  const ask = page.getByRole('dialog', { name: 'Remove Email the team from this week' });
  await expect(ask).toContainText("Remove Email the team from this week's plan? It stays in its project.");
  await expect(ask.getByRole('button', { name: 'Cancel' })).toBeFocused();
  // Scrolled up to the pinned bar, it's still drawn over it.
  for (const button of await ask.getByRole('button').all()) await expectOnTop(button);
  await page.screenshot({ path: info.outputPath('schedule-remove-desktop.png') });
  await page.keyboard.press('Escape');
  await expect(ask).toHaveCount(0);
  await expect(remove).toBeFocused();

  await remove.click();
  await ask.getByRole('button', { name: 'Remove' }).click();
  await expect(page.getByText('Removed Email the team from this week.')).toBeVisible();
  await expect(page.getByRole('button', { name: /^Email the team/ })).toHaveCount(0);
  await expect(page.getByText('8 to place · 3 at their set times')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Undo' })).toBeFocused();
  // Pressed a moment after focus moved there: Undo ignores a second press of the key that removed it, made at once.
  await page.clock.runFor(600);
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: /^Email the team/ })).toBeVisible();
  await expect(page.getByText('9 to place · 3 at their set times')).toBeVisible();
  expect(errors).toEqual([]);
});

test('phone: All tasks lists practices first, and a task comes out of this week after a check, with Undo', async ({ page }, info) => {
  test.skip(info.project.name !== 'phone', 'All tasks is the phone layout');
  const errors = await openSchedule(page, true, longWeek);
  // Practices are up first, so the one being placed in the dock is Evening walk.
  await expect(page.locator('.flowdock').getByText('Evening walk', { exact: true })).toBeVisible();
  await page.screenshot({ path: info.outputPath('schedule-long-phone.png') });
  await page.getByRole('button', { name: 'All picked tasks, 19 to place · 2 at their set times' }).click();
  const sheet = page.getByRole('dialog', { name: 'All picked tasks' });
  const practices = sheet.getByRole('list', { name: 'Practices' });
  await expect(practices.getByRole('button', { name: /^Evening walk/ })).toHaveAttribute('aria-current', 'step');
  expect((await practices.boundingBox())!.y).toBeLessThan((await sheet.getByRole('list', { name: 'Tasks' }).boundingBox())!.y);
  await page.screenshot({ path: info.outputPath('schedule-practices-phone.png') });

  const remove = sheet.getByRole('button', { name: 'Remove Read the brief from this week' });
  await expectTapTarget(remove);
  await remove.click();
  const ask = page.getByRole('dialog', { name: 'Remove Read the brief from this week' });
  await expect(ask).toContainText("Remove Read the brief from this week's plan? It stays in its project.");
  await expect(ask.getByRole('button', { name: 'Cancel' })).toBeFocused();
  await expectTapTarget(ask.getByRole('button', { name: 'Cancel' }));
  await expectTapTarget(ask.getByRole('button', { name: 'Remove' }));
  await page.screenshot({ path: info.outputPath('schedule-remove-phone.png') });
  await ask.getByRole('button', { name: 'Cancel' }).click();
  await expect(ask).toHaveCount(0);
  await expect(sheet).toBeVisible();

  await remove.click();
  await ask.getByRole('button', { name: 'Remove' }).click();
  await expect(sheet).toHaveCount(0);
  const said = page.locator('.pktoast').filter({ hasText: 'Removed Read the brief from this week.' });
  await expect(said).toBeVisible();
  await expect(page.getByRole('button', { name: 'All picked tasks, 18 to place · 2 at their set times' })).toBeVisible();
  await said.getByRole('button', { name: 'Undo' }).click();
  await expect(page.getByRole('button', { name: 'All picked tasks, 19 to place · 2 at their set times' })).toBeVisible();
  expect(errors).toEqual([]);
});

test('desktop: a task moved by hand stays where it was put when it is clicked, and a click on a task or its block opens its popup', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'The grid is the desktop layout');
  const errors = await openSchedule(page, false);
  const placing = page.getByRole('region', { name: /^Placing / });
  const now = page.getByRole('region', { name: 'Now' });
  const draft = page.getByRole('group', { name: /^Collect the sources, Mon Nov 2, 2pm to 4pm, Project\. Being placed\./ });
  // One column right and 48px down: a day later and an hour later, at 48px an hour.
  const box = (await draft.boundingBox())!;
  const column = (await page.locator('.colbody').first().boundingBox())!;
  await grabMouse(page, { x: box.x + box.width / 2, y: box.y + 8 });
  await page.mouse.move(box.x + box.width / 2 + column.width / 2, box.y + 30, { steps: 4 });
  await page.mouse.move(box.x + box.width / 2 + column.width + 2, box.y + 56, { steps: 4 });
  await page.mouse.up();
  const moved = page.getByRole('group', { name: /^Collect the sources, Tue Nov 3, 3pm to 5pm, Project\. Being placed\./ });
  await expect(moved).toBeVisible();

  // Its row opens its popup, and it stays where it was put.
  const row = page.getByRole('list', { name: 'Tasks' }).getByRole('button', { name: /^Collect the sources/ });
  await row.click();
  const popup = page.getByRole('dialog', { name: 'Collect the sources' });
  await expect(popup.getByRole('button', { name: 'Mark done' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(popup).toHaveCount(0);
  await expect(row).toBeFocused();
  await expect(moved).toBeVisible();
  await expect(placing).toContainText('Tue Nov 3, 3pm to 5pm (2h)');

  // Placed there, a click on its block opens its popup, and the block stays.
  await placing.getByRole('button', { name: 'Place here' }).click();
  const placed = page.getByRole('group', { name: /^Collect the sources, Tue Nov 3, 3pm to 5pm, Project\. Arrow keys move it.*Enter opens it\.$/ });
  await expect(placed).toBeVisible();
  const at = (await placed.boundingBox())!;
  await placed.click();
  await expect(popup.getByRole('button', { name: 'Mark done' })).toBeVisible();
  await page.screenshot({ path: info.outputPath('schedule-block-popup-desktop.png') });
  await page.keyboard.press('Escape');
  await expect(popup).toHaveCount(0);
  await expect(page.getByRole('group', { name: /^Collect the sources, Tue Nov 3, 3pm to 5pm, Project\./ })).toBeFocused();
  expect(await page.getByRole('group', { name: /^Collect the sources, Tue Nov 3, 3pm to 5pm, Project\./ }).boundingBox()).toEqual(at);
  await expect(now.getByRole('button', { name: 'Done editing' })).toBeVisible();
  expect(errors).toEqual([]);
});

test('phone: a task moved by hand stays where it was put when it is tapped, and a tap on a task or its block opens its popup', async ({ page }, info) => {
  test.skip(info.project.name !== 'phone', 'The strip and dock are the phone layout');
  const errors = await openSchedule(page, true);
  const strip = page.getByRole('group', { name: 'Compare days' });
  await strip.getByRole('button', { name: /^Thu Nov 5,/ }).click();
  await page.getByRole('button', { name: 'Move to Thu Nov 5' }).click();
  const handle = page.getByRole('slider', { name: /^Time for Collect the sources, being placed\./ });
  await expect(handle).toHaveAttribute('aria-valuetext', 'Thu Nov 5, 7am to 9am');
  // An hour down, at 48px an hour.
  const box = (await handle.boundingBox())!;
  await grabMouse(page, { x: box.x + box.width / 2, y: box.y + 12 });
  await page.mouse.move(box.x + box.width / 2, box.y + 36, { steps: 3 });
  await page.mouse.move(box.x + box.width / 2, box.y + 60, { steps: 3 });
  await page.mouse.up();
  await expect(handle).toHaveAttribute('aria-valuetext', 'Thu Nov 5, 8am to 10am');

  // In All tasks, its row opens its popup, and it stays where it was put.
  await page.getByRole('button', { name: /^All picked tasks, / }).click();
  const row = page.getByRole('dialog', { name: 'All picked tasks' }).getByRole('button', { name: /^Collect the sources/ });
  await expectTapTarget(row);
  await row.click();
  const popup = page.getByRole('dialog', { name: 'Collect the sources' });
  await expect(popup.getByRole('button', { name: 'Mark done' })).toBeVisible();
  await popup.getByRole('button', { name: 'Cancel' }).click();
  await expect(popup).toHaveCount(0);
  await expect(page.getByRole('dialog', { name: 'All picked tasks' })).toHaveCount(0);
  await expect(handle).toHaveAttribute('aria-valuetext', 'Thu Nov 5, 8am to 10am');
  await expect(page.getByText('Thu Nov 5, 8am to 10am (2h)')).toBeVisible();

  // Placed there, a tap on its block opens its popup, and the block stays.
  await page.getByRole('button', { name: 'Place here' }).click();
  await strip.getByRole('button', { name: /^Thu Nov 5,/ }).click();
  const placed = page.getByRole('slider', { name: /^Collect the sources\./ });
  await expect(placed).toHaveAttribute('aria-valuetext', 'Thu Nov 5, 8am to 10am');
  await placed.tap();
  await expect(popup.getByRole('button', { name: 'Mark done' })).toBeVisible();
  await page.screenshot({ path: info.outputPath('schedule-block-popup-phone.png') });
  await popup.getByRole('button', { name: 'Cancel' }).click();
  await expect(popup).toHaveCount(0);
  await expect(placed).toHaveAttribute('aria-valuetext', 'Thu Nov 5, 8am to 10am');
  await expect(page.getByRole('button', { name: 'Done editing' })).toBeVisible();
  expect(errors).toEqual([]);
});

/**
 * Phone: once Capture opens, a draft scrolls to just under the week's sticky top, above the dock and Capture's sheet, so
 * it stays in sight behind the sheet's dimming.
 */
async function expectDraftInSight(page: Page) {
  const inSight = () =>
    page.evaluate(() => {
      const draft = document.querySelector('.holddraft')!.getBoundingClientRect();
      const top = document.querySelector('.weektop')!.getBoundingClientRect().bottom;
      const bottom = Math.min(...[...document.querySelectorAll('.pksum, .capsheet')].map((e) => e.getBoundingClientRect().top));
      return draft.top >= top && draft.bottom <= bottom;
    });
  await expect.poll(inSight).toBe(true);
}

const holdTarget = (page: Page, phone: boolean) => (phone ? page.locator('.day.dragday') : page.locator('.colbody[data-drop-date="2026-11-04"]'));

test('a press held on empty time in the Schedule step drafts nothing while a task is being placed', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  const errors = await openSchedule(page, phone);
  // Desktop: Wednesday on the editing grid. Phone: the day shown, today. Both drawn from 6am to 11pm.
  const at = await pressOn(holdTarget(page, phone), 17 * 60 + 50, phone, { from: 360, to: 1380 });
  await page.waitForTimeout(600);
  await release(page, at, phone);
  await page.waitForTimeout(300);
  await expect(page.locator('.holddraft')).toHaveCount(0);
  await expect(page.getByRole('dialog', { name: 'Capture' })).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('with nothing left to place in the Schedule step, a press held on empty time drafts an hour there, and Capture saves it there', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  // Only the practice, already placed: nothing waits to be placed, not even the one off dated in the week.
  const errors = await openSchedule(page, phone, records.filter((r) => r.type !== 'week_pick' && r.id !== 'o1'));
  const draft = page.locator('.holddraft');
  const at = await pressOn(holdTarget(page, phone), 17 * 60 + 50, phone, { from: 360, to: 1380 });
  await expect(draft).toHaveAttribute('title', '5:45pm to 6:45pm');
  await release(page, at, phone);
  const capture = page.getByRole('dialog', { name: 'Capture' });
  await expect(capture.getByText(phone ? 'Today, 5:45pm to 6:45pm' : 'Wed Nov 4, 5:45pm to 6:45pm')).toBeVisible();
  if (phone) await expectDraftInSight(page);
  await page.keyboard.type('Book dentist');
  await page.screenshot({ path: info.outputPath('schedule-hold-capture.png') });
  await page.keyboard.press('Enter');
  await expect(draft).toHaveCount(0);
  // In the step: Today's day draws it too, behind the flow.
  await expect(page.locator('.cev, .ev').filter({ hasText: 'Book dentist', visible: true }).first()).toBeVisible();
  await page.screenshot({ path: info.outputPath('schedule-hold-saved.png') });
  expect(errors).toEqual([]);
});

test("Mark done on a placed task's card finishes the task and takes its block off, with Undo", async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  const fence: Seed = { type: 'time_block', id: 'b1', fields: { task_id: 'o1', start: '2026-11-06T17:15:00Z', end: '2026-11-06T18:45:00Z', tz: 'America/Chicago' } };
  const errors = await openSchedule(page, phone, [...records, fence]);
  if (phone) {
    await page.getByRole('button', { name: 'All picked tasks, 2 to place · 2 at their set times' }).click();
    await page.getByRole('dialog', { name: 'All picked tasks' }).getByRole('button', { name: /^Paint the fence/ }).click();
  } else {
    await page.getByRole('list', { name: 'Tasks' }).getByRole('button', { name: /^Paint the fence/ }).click();
  }
  // The row opens the task's popup over its card.
  const popup = page.getByRole('dialog', { name: 'Paint the fence' });
  await expect(popup).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(popup).toHaveCount(0);
  const markDone = page.getByRole('button', { name: 'Mark done', exact: true });
  if (phone) await expectTapTarget(markDone);
  await markDone.click();
  const said = page.locator(phone ? '.pktoast' : '.toast').filter({ hasText: 'Marked Paint the fence done. Its 11:15am block came off the calendar, so that time is free.' });
  await expectOnTop(said);
  if (!phone) await expect(said.getByRole('button', { name: 'Undo' })).toBeFocused();
  await expect(phone ? page.getByRole('button', { name: 'All picked tasks, 2 to place · 2 at their set times' }) : page.getByText('2 to place · 2 at their set times')).toBeVisible();
  await page.screenshot({ path: info.outputPath('schedule-mark-done.png') });
  await said.getByRole('button', { name: 'Undo' }).click();
  await expect(phone ? page.getByRole('button', { name: 'All picked tasks, 2 to place · 2 at their set times' }) : page.getByText('2 to place · 2 at their set times')).toBeVisible();
  expect(errors).toEqual([]);
});

test('desktop: a right-click on empty time offers New task here while a task waits, and Capture saves it there', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'The grid is the desktop layout; phone has New task');
  const errors = await openSchedule(page, false);
  const waiting = page.getByRole('region', { name: 'Placing Collect the sources' });
  await expect(waiting).toBeVisible();
  // Wednesday on the editing grid, 4pm: ten hours after 6am at 48px an hour.
  await page.locator('.colbody[data-drop-date="2026-11-04"]').click({ button: 'right', position: { x: 20, y: 481 } });
  const menu = page.getByRole('menu', { name: 'Wed Nov 4, 4pm' });
  await expectOnTop(menu.getByRole('menuitem', { name: 'New task here' }));
  await page.screenshot({ path: info.outputPath('schedule-new-task-menu.png') });
  await menu.getByRole('menuitem', { name: 'New task here' }).click();
  const capture = page.getByRole('dialog', { name: 'Capture' });
  await expect(capture.getByText('Wed Nov 4, 4pm to 5pm')).toBeVisible();
  await page.keyboard.type('Book dentist');
  await page.keyboard.press('Enter');
  await expect(capture).toHaveCount(0);
  await expect(page.locator('.ev').filter({ hasText: 'Book dentist' }).first()).toBeVisible();
  // The step's task still waits where it was.
  await expect(waiting.getByRole('button', { name: 'Place here' })).toBeVisible();

  // From the keys: Shift-F10 on a day opens the same menu there, and Esc puts focus back on the day.
  const thursday = page.getByRole('group', { name: /^Thu Nov 5\./ });
  await thursday.focus();
  await page.keyboard.press('Shift+F10');
  await expect(page.getByRole('menu', { name: 'Thu Nov 5' }).getByRole('menuitem', { name: 'New task here' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('menu')).toHaveCount(0);
  await expect(thursday).toBeFocused();
  expect(errors).toEqual([]);
});

test("phone: + in the step's bar is New task, opening Capture at the first free hour of the day shown while a task waits", async ({ page }, info) => {
  test.skip(info.project.name !== 'phone', 'Desktop has the right-click');
  const errors = await openSchedule(page, true);
  const button = page.getByRole('button', { name: 'New task', exact: true });
  await expectTapTarget(button);
  await page.screenshot({ path: info.outputPath('schedule-new-task-button.png') });
  await button.click();
  const capture = page.getByRole('dialog', { name: 'Capture' });
  await expect(capture.getByText('Today, 2pm to 3pm')).toBeVisible();
  // The draft comes up the page, under the week's top and above the dock and Capture's sheet, as a hold's does.
  await expectDraftInSight(page);
  await page.keyboard.type('Book dentist');
  await page.keyboard.press('Enter');
  await expect(capture).toHaveCount(0);
  // In the step: Today's day draws it too, behind the flow.
  await expect(page.locator('.dragblock, .cev').filter({ hasText: 'Book dentist', visible: true }).first()).toBeVisible();
  // The step's task still waits in the dock.
  await expect(page.locator('.flowdock').getByRole('button', { name: 'Place here' })).toBeVisible();
  expect(errors).toEqual([]);
});

test("desktop: a placed block's × waits for the pointer or its focus, so a short block beside another has the room for its name", async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'The grid is the desktop layout');
  const half = (id: string, task: string, from: string, to: string): Seed => ({ type: 'time_block', id, fields: { task_id: task, start: `2026-11-05T${from}:00Z`, end: `2026-11-05T${to}:00Z`, tz: 'America/Chicago' } });
  // Quarter hours back to back on Thursday, from 9am in Chicago, drawn side by side.
  await openSchedule(page, false, [...records, half('h1', 't1', '15:00', '15:15'), half('h2', 't2', '15:15', '15:30')]);
  const block = page.locator('[data-id="h1"]');
  const cross = block.getByRole('button', { name: 'Remove Collect the sources from the calendar' });
  const other = (await page.locator('[data-id="h2"]').boundingBox())!;
  expect((await block.boundingBox())!.x + (await block.boundingBox())!.width).toBeLessThanOrEqual(other.x);
  await expect(cross).toHaveCSS('opacity', '0');
  await expect(cross).toHaveCSS('position', 'absolute');
  await block.hover();
  await expect(cross).toHaveCSS('opacity', '1');
  await expect(cross).toHaveCSS('position', 'relative');
  await page.mouse.move(2, 2);
  await expect(cross).toHaveCSS('opacity', '0');
  await cross.focus();
  await expect(cross).toHaveCSS('opacity', '1');
});

test("desktop: the placing bar sits 16px in from the week's card on each side, as on Week and Today", async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'The grid is the desktop layout');
  await openSchedule(page, false);
  const card = (await page.locator('.schedweek').boundingBox())!;
  const bar = (await page.locator('.schedweek .placingbar').boundingBox())!;
  expect(Math.round(bar.x - card.x)).toBe(16);
  expect(Math.round(card.x + card.width - bar.x - bar.width)).toBe(16);
});
