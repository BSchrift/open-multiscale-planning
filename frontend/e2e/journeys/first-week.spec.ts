import { expect, test } from '../platform';
import { planCard, startPlanningOnToday } from '../seed';
import { askOnBlock, showNow, waitingSheet } from '../today';
import { addMilestones, addProject, addTasks, chicago, firstRun, jumpTo, openProject, pane, processTo, start, tab, TZ } from './journey';

// From an empty first run to a planned week, then the day itself: check-in, end-of-block answers, and rescheduling.

test.use({ timezoneId: TZ, actionTimeout: 15_000 });

test('first run, a project, a planned week, and its Monday', async ({ page }, info) => {
  test.setTimeout(180_000);
  const phone = info.project.name === 'phone';
  const errors = await start(page, chicago('2026-11-02', '07:30')); // Monday morning.

  await firstRun(page, 'Write a novel');
  // A new install with nothing to plan yet has no card to plan.
  await expect(page.getByRole('heading', { name: 'Today', level: 1 }).first()).toBeVisible();
  await expect(planCard(page)).toHaveCount(0);

  await tab(page, phone, 'Goals');
  await addProject(page, phone, 'Write a novel', 'Finish the first draft', '2026-12-18');
  await addMilestones(page, [
    { name: 'Outline done', due: '2026-11-06' },
    { name: 'Half the chapters', due: '2026-11-27' },
  ]);
  await addTasks(page, 'Outline done', [
    { title: 'Sketch the chapter list', step: 12, estimate: '1h' },
    { title: 'Write the opening scene', step: 18, estimate: '1h 30m' },
  ]);
  await addTasks(page, 'Half the chapters', [{ title: 'Draft chapter one', step: 24, estimate: '2h' }]);

  // Something to sort before planning.
  await page.getByRole('button', { name: phone ? 'Capture a task' : /^Capture/ }).first().click();
  await page.getByRole('dialog', { name: 'Capture' }).getByRole('combobox', { name: 'Capture to Inbox' }).fill('Find a title for the novel');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog', { name: 'Capture' })).toHaveCount(0);

  // Weekly planning: Inbox, Pick tasks, Schedule, Review.
  await tab(page, phone, 'Today');
  await startPlanningOnToday(page);
  const steps = page.getByRole('tablist', { name: 'Planning steps' });
  await expect(steps.locator('[aria-selected="true"]')).toHaveText(/Inbox/);
  await page.getByRole('button', { name: 'Process 1 item' }).click();
  const card = page.getByRole('dialog', { name: 'Process Inbox' });
  await expect(card.getByRole('heading', { name: 'Find a title for the novel' })).toBeVisible();
  await processTo(page, phone, 'Finish the first draft');
  await expect(card).toHaveCount(0);
  await expect(page.locator('.clearveil')).toHaveText('Inbox clear1 item processed');
  // A tap on the check puts it away, pressing nothing under it. Where the item went is said once the check has faded,
  // and the next tap anywhere puts it away. On phone the flow's dock moves up to make room for it, and back down as that
  // tap lands, so a tap on Place here while it shows misses. So it's seen to come, and Continue to put it away, before
  // the dock is used.
  await page.locator('.clearveil').click();
  // Under the project's next milestone, which Process chooses unless another is picked.
  const added = page.getByText('Added Find a title for the novel to Finish the first draft, under Outline done.');
  await expect(added).toBeVisible();
  // The only item filed, planning has moved on to Pick tasks.
  await expect(steps.locator('[aria-selected="true"]')).toHaveText(/Pick/);

  const picks = ['Sketch the chapter list', 'Write the opening scene', 'Draft chapter one'];
  if (phone) {
    const sheet = page.getByRole('region', { name: 'Finish the first draft' });
    for (const t of picks) await sheet.getByRole('button', { name: new RegExp(`^Add .*to this week: ${t}$`) }).click();
    await expect(page.locator('.flowtop .fitline .fdelta')).toBeVisible();
  } else {
    // One project, so its card starts open.
    for (const t of picks) await page.getByRole('button', { name: new RegExp(`^Add .*to this week: ${t}$`) }).click();
    for (const t of picks) await expect(page.getByRole('button', { name: new RegExp(`this week: ${t}$`) })).toBeVisible();
  }
  await expect(added).toHaveCount(0);

  await steps.getByRole('tab', { name: /Schedule/ }).click();
  if (phone) {
    await page.getByRole('button', { name: 'Place here' }).click();
    await expect(page.getByRole('button', { name: 'All picked tasks, 1 of 3 placed' })).toBeVisible();
    await page.getByRole('button', { name: 'All picked tasks, 1 of 3 placed' }).click();
    await page.getByRole('dialog', { name: 'All picked tasks' }).getByRole('button', { name: 'Place the rest at suggested times' }).click();
    await expect(page.getByRole('button', { name: 'All picked tasks, 3 of 3 placed' })).toBeVisible();
    await page.getByRole('button', { name: 'Undo' }).click();
    await expect(page.getByRole('button', { name: 'All picked tasks, 1 of 3 placed' })).toBeVisible();
    await page.getByRole('button', { name: 'All picked tasks, 1 of 3 placed' }).click();
    await page.getByRole('dialog', { name: 'All picked tasks' }).getByRole('button', { name: 'Place the rest at suggested times' }).click();
    await expect(page.getByRole('button', { name: 'All picked tasks, 3 of 3 placed' })).toBeVisible();
  } else {
    await expect(page.getByText('0 of 3 placed')).toBeVisible();
    await page.getByRole('button', { name: 'Place here' }).click();
    await expect(page.getByText('1 of 3 placed')).toBeVisible();
    await page.getByRole('button', { name: 'Place the rest at suggested times' }).click();
    await expect(page.getByText('3 of 3 placed')).toBeVisible();
    await page.getByRole('button', { name: 'Undo' }).click();
    await expect(page.getByText('1 of 3 placed')).toBeVisible();
    await page.getByRole('button', { name: 'Place the rest at suggested times' }).click();
    await expect(page.getByText('3 of 3 placed')).toBeVisible();
  }

  await steps.getByRole('tab', { name: /Review/ }).click();
  await page.getByRole('button', { name: 'Finish plan' }).click();
  await expect(steps).toHaveCount(0);
  await expect(page.getByText(/^Planned the week/)).toBeVisible();

  // The day: two blocks this evening, weekdays starting at 5pm.
  const timeline = page.getByRole('region', { name: "Today's timeline" });
  // Still to come, so on phone they're sliders that VoiceOver can move, as on Week.
  await expect(timeline.getByRole(phone ? 'slider' : 'button', { name: 'Sketch the chapter list, 5pm to 6pm, Project.' })).toBeVisible();
  await expect(timeline.getByRole(phone ? 'slider' : 'button', { name: 'Write the opening scene, 6pm to 7:30pm, Project.' })).toBeVisible();
  // The Now card, or on phone the block raised on the day.
  const now = phone ? page.locator('.cev.raised:not(.settling)') : page.getByRole('region', { name: 'Current block' });
  // On phone, the block in progress keeps to its own times until a tap shows its actions.
  const counting = async () =>
    phone ? expect((await showNow(page, phone)).getByRole('button', { name: 'Mark done now' })).toBeVisible() : expect(now.getByText('In progress, time left')).toBeVisible();
  /** A block that ended asks how it went: in its prompt, and on phone on the block itself, once a tap selects it. */
  const endOf = async (title: string) => (phone ? askOnBlock(page, new RegExp(`^${title}, `)) : page.getByRole('dialog', { name: 'Block ended' }));

  // A few minutes in, the start check-in asks; Yes starts the countdown.
  await jumpTo(page, chicago('2026-11-02', '17:06'));
  const check = page.getByRole('dialog', { name: 'Have you started?' });
  await expect(check.getByText('Have you started Sketch the chapter list?')).toBeVisible();
  await check.getByRole('button', { name: 'Yes, started' }).click();
  await expect(check).toHaveCount(0);
  await counting();
  if (!phone) await expect(now.getByRole('timer')).toHaveText(/^5\d:\d\d$/);

  // At its end it asks how it went: Done.
  await jumpTo(page, chicago('2026-11-02', '18:01'));
  let ended = await endOf('Sketch the chapter list');
  await expect(ended.getByText('Sketch the chapter list')).toBeVisible();
  await ended.getByRole('button', { name: 'Done', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Block ended' })).toHaveCount(0);
  // The next block's check-in can wait ten minutes, and then asks again.
  await jumpTo(page, chicago('2026-11-02', '18:06'));
  await expect(check.getByText('Have you started Write the opening scene?')).toBeVisible();
  await check.getByRole('button', { name: 'Ask again in 10 minutes' }).click();
  await expect(check).toHaveCount(0);
  await jumpTo(page, chicago('2026-11-02', '18:17'));
  await check.getByRole('button', { name: 'Yes, started' }).click();
  // On phone the block answered before stays selected; Today tapped again hands the selection back to the one under way.
  if (phone) await tab(page, phone, 'Today');
  await (phone ? expect(now).toContainText('Write the opening scene') : expect(now.getByRole('heading', { name: 'Write the opening scene' })).toBeVisible());
  // Saved before the clock moves on, or the block would have started at the later time.
  await counting();

  // The second block ends: Partly, with the time left on the estimate slider.
  await jumpTo(page, chicago('2026-11-02', '19:31'));
  ended = await endOf('Write the opening scene');
  await expect(ended.getByText('Write the opening scene')).toBeVisible();
  await ended.getByRole('button', { name: 'Partly' }).click();
  const left = page.getByRole('dialog', { name: 'How much is left?' }).getByRole('group', { name: 'How much is left?' });
  // Down the estimate's steps to 45 minutes, each press checked before the next.
  for (let i = 0; i < 40 && (await left.getByRole('status').textContent()) !== '45 minutes left'; i++) {
    const was = await left.getByRole('status').textContent();
    await left.getByRole('button', { name: /^Less time left/ }).click();
    await expect(left.getByRole('status')).not.toHaveText(was ?? '');
  }
  await expect(left.getByRole('status')).toHaveText('45 minutes left');
  await page.getByRole('dialog', { name: 'How much is left?' }).getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('Answered Write the opening scene with Partly, 45m left.')).toBeVisible();

  // It waits in To schedule: give it a new time. On phone, behind Today's row of what's waiting for a time.
  const lane = phone ? await waitingSheet(page) : page.getByRole('region', { name: 'To schedule' });
  await lane.getByRole('button', { name: 'Write the opening scene', exact: true }).click();
  // Its name opens its popup, with its To schedule section first.
  const actions = page.getByRole('dialog', { name: 'Write the opening scene' });
  if (phone) {
    // Placed from Today, which draws the week on phone: Thursday, chosen on the strip.
    await actions.getByRole('button', { name: 'Choose a time' }).click();
    await expect(pane(page, 'Today').getByText(/^Placing Write the opening scene, /)).toBeVisible();
    await page.getByRole('group', { name: 'Choose a day' }).getByRole('button', { name: /^Thu Nov 5/ }).click();
    await expect(page.getByRole('heading', { name: 'Thursday', level: 1 })).toBeVisible();
    await page.getByRole('button', { name: 'Place here' }).click();
    const toast = page.getByText(/^Placed Write the opening scene on Thu Nov 5, /);
    const time = (await toast.textContent())!.replace('Placed Write the opening scene on Thu Nov 5, ', '').replace(/\.$/, '');
    // Still to come, so a slider on Thursday's day.
    await expect(page.getByRole('slider', { name: new RegExp(`^Write the opening scene, ${time} to `) })).toBeVisible();
  } else {
    await actions.getByRole('group', { name: 'Suggested times for Write the opening scene' }).getByRole('button').first().click();
    const toast = page.getByText(/^Placed Write the opening scene on /);
    const label = (await toast.textContent())!.replace('Placed Write the opening scene on ', '').replace(/\.$/, '');
    await expect(lane.getByRole('button', { name: /^Write the opening scene, / })).toHaveCount(0);
    await tab(page, phone, 'Week');
    await expect(page.getByRole('button', { name: new RegExp(`^Write the opening scene, ${label} to `) })).toBeVisible();
  }

  // The answers show up elsewhere: the project's progress, and this week's analytics.
  await openProject(page, phone, 'Write a novel', 'Finish the first draft');
  await page.getByRole('group', { name: 'Milestone: Outline done' }).getByRole('button', { name: /^Done, 1: / }).click();
  await expect(page.getByRole('checkbox', { name: 'Sketch the chapter list done' })).toBeChecked();
  // Three: the item processed on the first day went under it too.
  await expect(page.getByRole('group', { name: 'Milestone: Outline done' })).toContainText('1 of 3 done, due Nov 6');
  await tab(page, phone, 'Analytics');
  await expect(pane(page, 'Analytics').getByRole('img', { name: 'Project tasks: 1 done, 1 partly, 0 not done' })).toBeVisible();

  expect(errors).toEqual([]);
});
