// Pick tasks, this stretch first, at desktop and phone size: every way a task could go unseen, walked on the proposal's
// sample week, and the toggle that hides what's outside this stretch and shows it again in place.

import { expect, test } from './platform';
import type { Page } from '@playwright/test';
import { NOW, SAMPLE } from './pick-sample';
import { expectOnTop, expectTapTarget, openSeeded, readRecord, startPlanningOnToday, textSize } from './seed';
import type { Seed } from './seed';

test.use({ timezoneId: 'America/Chicago' });

async function openPick(page: Page, records: readonly Seed[] = SAMPLE, now = NOW) {
  await page.clock.install({ time: now });
  await openSeeded(page, records);
  await startPlanningOnToday(page);
  // With items in the Inbox planning opens there; with none, on Pick tasks.
  if (records.some((r) => r.type === 'task' && r.fields.kind === 'inbox')) await page.getByRole('button', { name: 'Continue to picking tasks' }).click();
  await expect(page.getByRole('heading', { name: /^Pick tasks/ })).toBeVisible();
}

test('a row in Planned opens its tasks, beside it with an arrow or in a sheet, to change their time or take them out', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  await openPick(page);
  if (phone) await page.getByRole('button', { name: /^Planned, / }).click();
  const card = page.getByRole('region', { name: 'Planned', exact: true });
  const report = card.getByRole('button', { name: 'Write the quarterly report, 4h of 4h planned' });
  // Nothing in the week and no aim, so no row.
  await expect(card.getByRole('button', { name: /^Kitchen renovation/ })).toHaveCount(0);
  if (phone) await expectTapTarget(report);
  await report.click();
  const popup = page.getByRole('dialog', { name: 'Write the quarterly report' });
  await expect(popup).toContainText('2 tasks · 4h');
  if (!phone) {
    // The arrow's point is on the row, and the popup covers none of it.
    const [tip, row, box] = [await popup.locator('.pointarrow').boundingBox(), await report.boundingBox(), await popup.boundingBox()];
    expect(tip!.y + tip!.height / 2).toBeGreaterThan(row!.y);
    expect(tip!.y + tip!.height / 2).toBeLessThan(row!.y + row!.height);
    expect(Math.abs(tip!.x + tip!.width - row!.x)).toBeLessThanOrEqual(2);
    expect(box!.x + box!.width).toBeLessThanOrEqual(row!.x);
  }
  const time = (words: string) => popup.getByRole('button', { name: `${words} this week: Collect the sources` });
  if (phone) await expectTapTarget(time('2h'));
  await time('2h').click();
  const slider = popup.getByRole('slider', { name: 'This week' });
  await expect(slider).toBeFocused();
  await slider.press('PageDown');
  await expect(time('1h 30m')).toBeVisible();
  await expect(popup).toContainText('2 tasks · 3h 30m');
  await expect.poll(async () => (await readRecord(page, 'week_pick', 'pick:2026-11-16:r1'))?.minutes).toBe(90);
  // On phone the sheet says it, with Undo; on desktop the toast does, and a press on it leaves the popup open.
  await (phone ? popup : page).getByRole('button', { name: 'Undo' }).click();
  await expect(time('2h')).toBeVisible();

  await popup.getByRole('button', { name: 'Remove Write chapter one from this week' }).click();
  await expect(popup).toContainText('1 task · 2h');
  await expect(popup.getByRole('button', { name: 'Remove Collect the sources from this week' })).toBeFocused();

  // The task's own popup is over this one, which is still there when it closes.
  await popup.getByRole('button', { name: 'Collect the sources', exact: true }).click();
  const task = page.getByRole('dialog', { name: 'Collect the sources' });
  await expect(task.getByRole('button', { name: 'Mark done', exact: true }).first()).toBeVisible();
  await expectOnTop(task.getByRole('heading', { name: 'Collect the sources' }));
  await page.keyboard.press('Escape');
  await expect(task).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(popup).toHaveCount(0);
  await expect(card.getByRole('button', { name: 'Write the quarterly report, 2h of 4h planned' })).toBeFocused();
});

test("phone: a task moved to next week in its popup, over Planned's sheet, is said in the sheet with Undo", async ({ page }, info) => {
  test.skip(info.project.name !== 'phone', "the phone's sheet");
  await openPick(page);
  await page.getByRole('button', { name: /^Planned, / }).click();
  await page.getByRole('region', { name: 'Planned', exact: true }).getByRole('button', { name: /^Write the quarterly report/ }).click();
  const sheet = page.getByRole('dialog', { name: 'Write the quarterly report' });
  await sheet.getByRole('button', { name: 'Collect the sources', exact: true }).click();
  const popup = page.getByRole('dialog', { name: 'Collect the sources' });
  await popup.getByRole('button', { name: 'Add to next week' }).click();
  // The frames a toast, or one fading, is drawn in.
  await page.evaluate(() => {
    const look = () => {
      if (document.querySelector('.toast, .toastgone')) document.body.dataset.toast = 'seen';
      requestAnimationFrame(look);
    };
    look();
  });
  await popup.getByRole('button', { name: 'Save' }).click();
  await expect(popup).toHaveCount(0);
  await expect(sheet.getByRole('status')).toContainText('Saved Collect the sources. Moved to next week.');
  const seen = () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(document.body.dataset.toast ?? 'none'))));
  expect(await page.evaluate(seen), 'a toast drawn, if only as it fades').toBe('none');
  await expect(sheet).toContainText('1 task · 2h');
  const undo = sheet.getByRole('button', { name: 'Undo' });
  await expect(undo).toBeInViewport({ ratio: 1 });
  await undo.click();
  await expect(sheet).toContainText('2 tasks · 4h');
});

const project = (page: Page, name: string) => page.getByRole('region', { name, exact: true });
const row = (page: Page, title: string) => page.locator('li', { has: page.getByRole('button', { name: `Edit task ${title}`, exact: true }) });

test("walks every way a task could go unseen: every started project shows its tasks, and the toggle hides what's outside this stretch and shows it again", async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  await openPick(page);

  // 1. Work that needs you from outside this stretch shows, with the reason, first by date.
  const photo = project(page, 'Sort the photo albums');
  await expect(page.locator('.plist section').first()).toHaveAttribute('aria-label', 'Sort the photo albums');
  await expect(photo.getByRole('heading', { level: 3 })).toHaveText(phone ? 'Sort the photo albumsOverdue, last stretch, overdue from the last stretch, outside this stretch' : 'Sort the photo albumsOverdue, from last stretch, overdue from the last stretch, outside this stretch');
  await expect(photo.getByRole('button', { name: 'Add 1h 30m to this week: Scan the last box, Sort the photo albums, outside this stretch' })).toBeVisible();

  // Projects with no aim, nothing suggested and nothing that needs you are open under Other projects, after One offs,
  // this stretch's first. Each can be closed to its name and task count, and opened again.
  const others = page.getByRole('group', { name: 'Other projects · 4' });
  const inOrder = () => others.getByRole('region').evaluateAll((els) => els.map((e) => e.getAttribute('aria-label')));
  expect(await inOrder()).toEqual(['Kitchen renovation', 'Learn the guitar', 'Plan the garden', 'Write a cookbook']);
  const gardenName = others.getByRole('button', { name: /^Plan the garden/ });
  await expect(gardenName).toHaveAttribute('aria-expanded', 'true');
  if (phone) await expectTapTarget(gardenName);
  await gardenName.click();
  await expect(gardenName).toContainText('2 tasks');
  await expect(row(page, 'Choose the beds')).toHaveCount(0);
  await gardenName.click();

  // 4. Behind pace outside this stretch: shown with the reason and its tasks.
  const guitar = project(page, 'Learn the guitar');
  await expect(guitar.getByRole('heading', { level: 3 })).toContainText('Behind pace');
  await expect(row(page, 'Practise the chords')).toBeVisible();

  // Started, with nothing that needs you and nothing in this stretch: its tasks show too, and no milestone starts closed.
  await expect(project(page, 'Write a cookbook').getByRole('heading', { level: 3 })).toContainText('Outside this stretch');
  await expect(row(page, 'List the recipes')).toBeVisible();
  await expect(page.locator('.plist .fold')).toHaveCount(0);

  // 9. New since the stretch was planned: shown whole, tagged.
  const garden = project(page, 'Plan the garden');
  await expect(garden.getByRole('heading', { level: 3 })).toContainText(phone ? 'New' : 'New since you planned this stretch');
  await expect(row(page, 'Choose the beds')).toBeVisible();

  // 10. No estimate says so on the row.
  await expect(row(page, 'Make the charts')).toContainText('No estimate');

  // 8. A project in the list itself is a heading, never a button, so it can't be closed.
  await expect(page.locator('.plist section:not(.pothers section) h3 button')).toHaveCount(0);

  // Two milestones are overdue, so one line over the list asks about both, and each is red text in its project.
  const overdue = page.getByRole('group', { name: '2 milestones overdue' });
  await expect(overdue.getByRole('button', { name: 'Update dates' })).toBeVisible();
  await expect(project(page, 'Write the quarterly report').getByRole('button', { name: /Gather notes/ })).toHaveCount(0);

  // 5. A task that needs a new time is in one group above the projects, once, answered on its row.
  const group = page.getByRole('region', { name: 'Needs a new time' });
  const measure = group.locator('li[data-task="k3"]');
  await expect(measure).toContainText('Kitchen renovation · Missed Thu Nov 12 · 1h');
  const thisWeek = measure.getByRole('button', { name: 'Add to Nov 16 to 22' });
  await expect(thisWeek).toBeVisible();
  await expect(measure.getByRole('button', { name: 'Drop Measure the walls' })).toBeVisible();
  if (phone) {
    await expectTapTarget(thisWeek);
    await expectTapTarget(measure.getByRole('button', { name: 'Drop Measure the walls' }));
  }
  await expect(project(page, 'Kitchen renovation').locator('li[data-task="k3"]')).toHaveCount(0);

  // 6. A milestone outside this stretch closes to a line with its name, date and count, and opens again with focus on
  // the task it shows.
  const kitchen = project(page, 'Kitchen renovation');
  const hide = kitchen.getByRole('button', { name: 'Hide 1 task in Kitchen renovation' });
  await expect(hide).toHaveAttribute('aria-expanded', 'true');
  if (phone) await expectTapTarget(hide);
  await hide.click();
  const fold = kitchen.getByRole('button', { name: 'Show 1 task in Kitchen renovation, outside this stretch: Book the fitters, due Jan 15, 30m' });
  await expect(fold).toBeFocused();
  await expect(fold).toHaveText(/Show Book the fitters, due Jan 15 · 1 task, 30m/);
  if (phone) await expectTapTarget(fold);
  await expect(row(page, 'Ask neighbours for fitter recommendations')).toHaveCount(0);
  await fold.click();
  await expect(row(page, 'Ask neighbours for fitter recommendations')).toBeFocused();

  // A milestone with a task in the week can't be hidden; the shed's other one can.
  const shed = project(page, 'Build the garden shed');
  await expect(shed.getByRole('heading', { level: 3 })).toContainText('In this week');
  await expect(row(page, 'Order the timber')).toBeVisible();
  await expect(shed.getByRole('button', { name: /^Hide / })).toHaveText(['Hide 2 tasks']);

  // 11. One offs always show, and what's still in the Inbox is counted, with a way back.
  const oneOffs = project(page, 'One offs');
  await expect(oneOffs.getByRole('heading', { level: 4 })).toHaveText(['This week', 'Not picked']);
  await expect(oneOffs).toContainText('2 still in your Inbox. Sort them to pick them here.');

  // 12. One number before Continue, and Show lists them by reason.
  // An overdue milestone counts once: its tasks aren't counted again as overdue.
  const name = 'Continue to scheduling, 4 need you';
  await expect(page.getByRole('button', { name })).toBeVisible();
  if (phone) await expect(page.locator('.needstrip')).toHaveText('4 need you · 1 needs a new time, 2 overdue, 1 dueShow');
  else await expect(page.locator('.needyou')).toHaveText('4 need you: 1 needs a new time, 2 overdue, 1 due. Show the 4');
  await page.screenshot({ path: info.outputPath(`pick-stretch-${info.project.name}.png`) });
  const show = page.getByRole('button', { name: phone ? 'Show the 4 that need you: 1 needs a new time, 2 overdue, 1 due.' : 'Show the 4 that need you' });
  if (phone) await expectTapTarget(show);
  await show.click();
  const dialog = page.getByRole('dialog', { name: 'Need you (4)' });
  await expect(dialog.getByRole('heading', { level: 3 })).toHaveText(['To answer (2)', 'Needs a new time (1)', 'Due or overdue, not in the week (1)']);
  await dialog.getByRole('button', { name: 'Close' }).click();
  await expect(dialog).toHaveCount(0);

  // The toggle hides what's outside this stretch: nothing of the cookbook needs you, so it goes whole, and milestones
  // elsewhere close to their lines, counted, with those of no estimate (10).
  const lede = page.locator('.plede').getByRole('button');
  await expect(lede).toHaveAccessibleName('Hide 10 tasks outside this stretch');
  await expect(lede).toHaveAttribute('aria-expanded', 'true');
  await lede.click();
  await expect(lede).toHaveAccessibleName('Show 10 more tasks outside this stretch');
  await expect(lede).toHaveAttribute('aria-expanded', 'false');
  await expect(project(page, 'Write a cookbook')).toHaveCount(0);
  await expect(project(page, 'Learn Spanish')).toHaveCount(0);
  expect(await page.getByRole('group', { name: 'Other projects · 3' }).getByRole('region').count()).toBe(3);
  await expect(guitar.getByRole('button', { name: 'Show 3 tasks in Learn the guitar, outside this stretch: Learn three songs, by Jan 31, 1h 30m, 1 with no estimate' })).toBeVisible();
  await expect(row(page, 'Order the timber')).toBeVisible();
  // And shows it again, in place, saying where.
  await lede.click();
  await expect(lede).toHaveAttribute('aria-expanded', 'true');
  await expect(page.locator('[data-outside]')).toHaveText('Showing 10 more tasks: 1 in Kitchen renovation, 2 in Build the garden shed, 3 in Learn the guitar, 4 in Write a cookbook.');
  await expect(project(page, 'Write a cookbook')).toBeVisible();
  await expect(project(page, 'Learn Spanish')).toContainText("Can't be planned while paused.");
  await page.getByRole('button', { name: 'Go to Write a cookbook' }).click();
  await expect(row(page, 'List the recipes')).toBeFocused();
  await page.screenshot({ path: info.outputPath(`pick-stretch-open-${info.project.name}.png`) });

  if (phone) {
    // 7. Past the fold: the real heading sticks as its tasks scroll under it, and the strip stays at any scroll.
    const scroll = page.locator('.pkscroll');
    await scroll.evaluate((el) => el.scrollBy(0, 900));
    const stuck = await scroll.evaluate((el) => {
      const r = el.getBoundingClientRect();
      return !!document.elementFromPoint(r.left + 40, r.top + 8)?.closest('.pph');
    });
    expect(stuck).toBe(true);
    await expect(page.locator('.needstrip')).toBeInViewport();
  }
});

test("on phone, tasks under Other projects don't show through a name that sticks, and at the largest text stay in the card", async ({ page }, info) => {
  test.skip(info.project.name !== 'phone', "The names that stick and the largest text are the phone's.");
  await openPick(page);
  const garden = project(page, 'Plan the garden');
  expect(await garden.locator('h3').evaluate((e) => getComputedStyle(e).backgroundColor)).toMatch(/^rgb\(/);
  await textSize(page, 53);
  const past = () => garden.evaluate((e) => [...e.querySelectorAll('*')].filter((c) => c.getBoundingClientRect().right > e.getBoundingClientRect().right + 0.5).map((c) => c.outerHTML.slice(0, 90)));
  await expect.poll(past).toEqual([]);
});

test('walk case 2: with the next stretch planned early, both plans count, and only work in neither can be hidden', async ({ page }) => {
  const seed: Seed[] = [
    { type: 'settings', id: 'settings', fields: { plan_stretch: { last_planned: '2027-01-01' } } },
    { type: 'project', id: 'kitchen', fields: { title: 'Kitchen renovation', state: 'active', start: '2026-09-01', end: '2027-06-30' } },
    { type: 'milestone', id: 'tops', fields: { project_id: 'kitchen', title: 'Fit the worktops', due: '2026-12-20' } },
    { type: 'milestone', id: 'fitters', fields: { project_id: 'kitchen', title: 'Book the fitters', due: '2027-01-15' } },
    { type: 'milestone', id: 'apps', fields: { project_id: 'kitchen', title: 'Order the appliances', due: '2027-04-10' } },
    { type: 'task', id: 'k0', fields: { kind: 'project', project_id: 'kitchen', title: 'Strip the old units', estimate_min: 900, done_at: '2026-10-01T15:00:00Z' } },
    { type: 'task', id: 'k1', fields: { kind: 'project', project_id: 'kitchen', milestone_id: 'tops', title: 'Choose the worktop', estimate_min: 60 } },
    { type: 'task', id: 'k2', fields: { kind: 'project', project_id: 'kitchen', milestone_id: 'fitters', title: 'Ask neighbours for fitter recommendations', estimate_min: 30 } },
    { type: 'task', id: 'k3', fields: { kind: 'project', project_id: 'kitchen', milestone_id: 'apps', title: 'Pick the fridge', estimate_min: 120 } },
  ];
  await openPick(page, seed, new Date('2026-12-07T20:00:00Z'));
  const kitchen = project(page, 'Kitchen renovation');
  await expect(row(page, 'Choose the worktop')).toBeVisible();
  await expect(row(page, 'Ask neighbours for fitter recommendations')).toBeVisible();
  await expect(row(page, 'Pick the fridge')).toBeVisible();
  await expect(kitchen.getByRole('button', { name: /^Hide / })).toHaveCount(1);
  await kitchen.getByRole('button', { name: 'Hide 1 task in Kitchen renovation' }).click();
  await expect(row(page, 'Pick the fridge')).toHaveCount(0);
  await expect(kitchen.getByRole('button', { name: 'Show 1 task in Kitchen renovation, outside this stretch: Order the appliances, due Apr 10, 2h' })).toBeVisible();
});

test('walk case 3: a milestone added here is tagged to this stretch, reads "by Dec 31" and never folds', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  await openPick(page);
  const report = project(page, 'Write the quarterly report');
  if (phone) {
    // The bottom bar's + adds to the project under the sticky name, the first one here.
    await page.getByRole('button', { name: 'Add a task, one off, milestone or project' }).click();
    await page.getByRole('button', { name: 'Milestone in Sort the photo albums' }).click();
  } else await report.getByRole('button', { name: 'Add milestone to Write the quarterly report' }).click();
  const form = page.getByRole('form', { name: /^New milestone in / });
  await form.getByRole('textbox', { name: 'Milestone name' }).fill('Print and bind');
  await form.getByRole('button', { name: 'Add' }).click();
  const tasks = page.getByRole('form', { name: /^New task in / });
  await tasks.getByRole('combobox', { name: 'Title' }).fill('Get a print quote');
  // The week planned, named by its dates, is on to start: off, the task isn't added to it.
  const planned = tasks.getByRole('group', { name: 'Add to a week' }).getByRole('button').first();
  await expect(planned).toHaveAttribute('aria-pressed', 'true');
  await planned.click();
  await expect(planned).toHaveAttribute('aria-pressed', 'false');
  await tasks.getByRole('button', { name: 'Add', exact: true }).click();
  await tasks.getByRole('button', { name: 'Close' }).click();
  // By the stretch's end, or the project's when that's sooner.
  await expect(page.getByRole('heading', { name: phone ? 'Milestone: Print and bind, by Dec 31' : 'Milestone: Print and bind, by Dec 15' })).toBeVisible();
  await expect(row(page, 'Get a print quote')).toBeVisible();
});

test('on desktop, Need you, Change aims and + Add draw over the sticky Does it fit? bar, header and all', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'The bar and these popovers are the desktop layout');
  await openPick(page);
  const bar = page.locator('.planpin');
  await expect(bar).toBeVisible();

  // Need you opens centred near the top, where the bar is: each heading in it is what's drawn at its own place.
  await page.getByRole('button', { name: 'Show the 4 that need you' }).click();
  const need = page.getByRole('dialog', { name: 'Need you (4)' });
  await expectOnTop(need.getByRole('heading', { name: 'Need you (4)' }));
  await expectOnTop(need.getByRole('button', { name: 'Close' }));
  for (const heading of await need.getByRole('heading', { level: 3 }).all()) await expectOnTop(heading);
  await page.screenshot({ path: info.outputPath('pick-need-you-desktop.png') });
  await need.getByRole('button', { name: 'Close' }).click();

  // The same with the list scrolled, so the bar is stuck at the top.
  await page.locator('.flowpane').evaluate((el) => el.scrollBy(0, 600));
  await page.getByRole('button', { name: 'Show the 4 that need you' }).click();
  await expectOnTop(need.getByRole('heading', { name: 'Need you (4)' }));
  await need.getByRole('button', { name: 'Close' }).click();

  await page.getByRole('button', { name: 'Change aims for this week' }).click();
  const aims = page.getByRole('dialog', { name: 'Aims for this week' });
  await expectOnTop(aims.locator('label').first());
  await expectOnTop(aims.getByRole('slider').first());
  await page.keyboard.press('Escape');
  await expect(aims).toHaveCount(0);

  await page.locator('.flowpane').evaluate((el) => el.scrollTo(0, 0));
  // The header's, first on the page; a task with no estimate has its own.
  await page.getByRole('button', { name: 'Add', exact: true }).first().click();
  const add = page.getByRole('dialog', { name: 'Add' });
  for (const item of await add.getByRole('button').all()) await expectOnTop(item);
});

test('Change aims fits the window, and Save stays in reach while its aims scroll', async ({ page }, info) => {
  // Both projects' windows already are this tall (playwright.config.ts); set here so the test keeps its window.
  await page.setViewportSize({ width: page.viewportSize()!.width, height: info.project.name === 'desktop' ? 1000 : 844 });
  await openPick(page);
  if (info.project.name === 'phone') {
    await page.getByRole('button', { name: 'More: change aims, select' }).click();
    await page.getByRole('dialog', { name: 'More' }).getByRole('button', { name: 'Change aims for this week' }).click();
  } else await page.getByRole('button', { name: 'Change aims for this week' }).click();
  const aims = page.getByRole('dialog', { name: 'Aims for this week' });
  await expect(aims.getByRole('slider').first()).toBeVisible();
  const box = (await aims.boundingBox())!;
  expect(box.y, 'the popover starts in the window').toBeGreaterThanOrEqual(0);
  expect(box.y + box.height, 'the popover ends in the window').toBeLessThanOrEqual(page.viewportSize()!.height);
  // Save is what the browser hits, without scrolling, at the top of the aims and with them scrolled to the end.
  const save = aims.getByRole('button', { name: 'Save' });
  const reachable = () => save.evaluate((e) => {
    const r = e.getBoundingClientRect();
    const at = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return !!at && (at === e || e.contains(at));
  });
  expect(await reachable(), 'Save in reach with the aims at the top').toBe(true);
  await aims.evaluate((e) => e.scrollTo(0, e.scrollHeight));
  expect(await reachable(), 'Save in reach with the aims scrolled').toBe(true);
  await page.screenshot({ path: info.outputPath(`pick-aims-${info.project.name}.png`) });
});

test('on desktop, a task near the bottom of the window opens its time popover above it, Save and all in the window', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'The popover hangs from its row on desktop; phone opens a sheet');
  await openPick(page);
  // Already in the week, so its time button opens the popover.
  const time = page.getByRole('button', { name: /^2h this week: Collect the sources/ });
  await expect(time).toBeVisible();
  // The row at the foot of the window, as a list scrolled down leaves it.
  await time.evaluate((el) => el.scrollIntoView({ block: 'end' }));
  await time.click();
  const popover = page.getByRole('dialog', { name: 'Collect the sources' });
  await expect(popover).toBeVisible();
  const box = (await popover.boundingBox())!;
  expect(box.y).toBeGreaterThanOrEqual(0);
  expect(box.y + box.height).toBeLessThanOrEqual(page.viewportSize()!.height);
  await expect(popover.getByRole('button', { name: 'Save' })).toBeInViewport({ ratio: 1 });
  await page.screenshot({ path: info.outputPath('pick-time-popover-bottom.png') });
});

test("until this stretch is planned nothing is outside it, and one line says it isn't planned", async ({ page }) => {
  await openPick(page, [...SAMPLE, { type: 'settings', id: 'settings', fields: { plan_stretch: {} } }]);
  await expect(page.getByText("Oct 1 to Dec 31 isn't planned yet.")).toBeVisible();
  await expect(page.getByRole('button', { name: 'Plan this stretch' })).toBeVisible();
  // With no aim and nothing to do this week, the cookbook and the kitchen are under Other projects.
  await expect(project(page, 'Write a cookbook')).toBeVisible();
  await expect(row(page, 'Ask neighbours for fitter recommendations')).toBeVisible();
  await expect(page.getByRole('button', { name: /outside this stretch$/ })).toHaveCount(0);
});

test("a task's time popover starts with no day, and Add day and Add time give it one, each with its Clear", async ({ page }, info) => {
  await openPick(page);
  const shots = `${process.env.SHOTS_DIR ?? info.outputDir}/${info.project.name}`;
  const open = () => project(page, 'Write the quarterly report').getByRole('button', { name: '2h this week: Collect the sources' }).click();
  await open();
  const pop = page.getByRole('dialog', { name: 'Collect the sources' });
  const addDay = pop.getByRole('button', { name: 'Add day' });
  await expect(addDay).toBeVisible();
  await expect(pop.getByRole('button', { name: 'Add time' })).toHaveCount(0);
  if (info.project.name === 'phone') await expectTapTarget(addDay);
  await page.screenshot({ path: `${shots}-pick-day-1-none-light.png` });
  await addDay.click();
  // A one-row calendar of the week, today marked and first in the Tab order, with none chosen yet.
  const cal = pop.getByRole('radiogroup', { name: 'Day' });
  await expect(cal.getByRole('radio')).toHaveCount(7);
  await expect(cal.getByRole('radio', { name: 'Monday, November 16' })).toBeFocused();
  await expect(cal.getByRole('radio', { name: 'Monday, November 16' })).toHaveAttribute('aria-current', 'date');
  await expect(cal.getByRole('radio', { checked: true })).toHaveCount(0);
  await pop.getByRole('button', { name: 'Save' }).scrollIntoViewIfNeeded();
  await page.screenshot({ path: `${shots}-pick-day-2-days-light.png` });
  await cal.getByRole('radio', { name: 'Wednesday, November 18' }).click();
  await pop.getByRole('button', { name: 'Add time' }).click();
  await pop.getByLabel('Start time').fill('14:00');
  await pop.getByLabel('End time').fill('16:00');
  if (info.project.name === 'phone') {
    for (const d of await cal.getByRole('radio').all()) await expectTapTarget(d);
    await expectTapTarget(pop.getByRole('button', { name: 'Clear day' }));
    await expectTapTarget(pop.getByRole('button', { name: 'Clear time' }));
  }
  await page.screenshot({ path: `${shots}-pick-day-3-set-light.png` });
  if (info.project.name === 'phone') {
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.screenshot({ path: `${shots}-pick-day-3-set-dark.png` });
    await page.emulateMedia({ colorScheme: 'light' });
  }
  await pop.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('Collect the sources, Wed, 2pm to 4pm.')).toBeVisible();
  // Undo takes the day and time off the task, and off the popover opened at once after it, before Pick has read the
  // change back.
  await page.getByRole('button', { name: 'Undo' }).click();
  await open();
  await expect(pop.getByRole('button', { name: 'Add day' })).toBeVisible();
  await expect(pop.getByLabel('Start time')).toHaveCount(0);
  await pop.getByRole('button', { name: 'Save' }).click();
  await expect
    .poll(async () => {
      const t = await readRecord(page, 'task', 'r1');
      return [t?.schedule, t?.next_due, t?.between_from, t?.between_to].map((v) => v ?? null);
    })
    .toEqual([null, null, null, null]);
});

test('at the largest text the days and times fit the popover', async ({ page }, info) => {
  test.skip(info.project.name !== 'phone', 'the iPhone text sizes');
  await page.addInitScript(() =>
    addEventListener('DOMContentLoaded', () => {
      const style = document.createElement('style');
      style.textContent = "[data-layout='phone'] { --pt: calc(53px / 17) !important; }";
      document.head.append(style);
    }),
  );
  // As openPick, less its heading, which this size draws in the step's bar instead.
  await page.clock.install({ time: NOW });
  await openSeeded(page, SAMPLE);
  await startPlanningOnToday(page);
  await page.getByRole('button', { name: 'Continue to picking tasks' }).click();
  await project(page, 'Write the quarterly report').getByRole('button', { name: '2h this week: Collect the sources' }).click();
  const pop = page.getByRole('dialog', { name: 'Collect the sources' });
  await pop.getByRole('button', { name: 'Add day' }).click();
  await pop.getByRole('radiogroup', { name: 'Day' }).getByRole('radio', { name: 'Sunday, November 22' }).click();
  await pop.getByRole('button', { name: 'Add time' }).click();
  for (const control of [
    ...(await pop.getByRole('radiogroup', { name: 'Day' }).getByRole('radio').all()),
    pop.getByRole('button', { name: 'Clear day' }),
    pop.getByRole('button', { name: 'Clear time' }),
    pop.getByLabel('Start time'),
    pop.getByLabel('End time'),
  ]) {
    await control.scrollIntoViewIfNeeded();
    await expectTapTarget(control);
    const [box, popBox] = [(await control.boundingBox())!, (await pop.boundingBox())!];
    expect(box.x).toBeGreaterThanOrEqual(popBox.x);
    expect(box.x + box.width).toBeLessThanOrEqual(popBox.x + popBox.width + 1);
  }
  await pop.getByLabel('Start time').scrollIntoViewIfNeeded();
  await page.screenshot({ path: `${process.env.SHOTS_DIR ?? info.outputDir}/phone-pick-day-largest-text-light.png` });
});

test("on phone, Pick tasks' heading is drawn as a heading: in the ink colour, in line with the step under it", async ({ page }, info) => {
  test.skip(info.project.name !== 'phone', "the phone's step header");
  await openPick(page);
  const heading = page.getByRole('heading', { name: 'Pick tasks', exact: true });
  // Its header shares a class name with a search list's group labels, which are small, grey and inset.
  const [colour, ink] = await heading.evaluate((h) => {
    const probe = document.createElement('span');
    probe.style.color = 'var(--ink)';
    h.after(probe);
    const both = [getComputedStyle(h).color, getComputedStyle(probe).color];
    probe.remove();
    return both;
  });
  expect(colour, 'the heading is in the ink colour').toBe(ink);
  const left = (await heading.boundingBox())!.x;
  expect(left, 'the heading starts where the Show buttons do').toBe((await page.getByRole('group', { name: 'Show' }).boundingBox())!.x);
});
