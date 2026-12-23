import { expect, macApp, onMac, test } from './platform';
import type { Page } from '@playwright/test';
import { EST_STEPS } from '../src/ui/components/estimateSteps';
import { processTo } from './journeys/journey';
import { expectTapTarget, go, openSeeded, startPlanningOnToday, textSize } from './seed';
import type { Seed } from './seed';

test.use({ timezoneId: 'America/Chicago' });

const NOW = new Date('2026-11-02T20:00:00Z'); // Monday 2pm, with this week not yet planned.

const records: Seed[] = [
  { type: 'project', id: 'report', fields: { title: 'Write the report', state: 'active', start: '2026-10-01', end: '2026-12-15', weekly_aim: 240 } },
  { type: 'milestone', id: 'm1', fields: { project_id: 'report', title: 'Gather notes', due: '2026-10-18' } },
  { type: 'milestone', id: 'm2', fields: { project_id: 'report', title: 'Draft chapters', due: '2026-11-09' } },
  { type: 'task', id: 't1', fields: { kind: 'project', project_id: 'report', milestone_id: 'm1', title: 'Collect the sources', estimate_min: 120 } },
  { type: 'task', id: 't2', fields: { kind: 'project', project_id: 'report', milestone_id: 'm2', title: 'Write chapter one', estimate_min: 240 } },
  { type: 'project', id: 'bread', fields: { title: 'Learn to bake bread', state: 'active', start: '2026-10-15', end: '2027-02-28', weekly_aim: 120 } },
  { type: 'milestone', id: 'm3', fields: { project_id: 'bread', title: 'Shape the first loaf', due: '2026-12-01' } },
  { type: 'task', id: 'b1', fields: { kind: 'project', project_id: 'bread', milestone_id: 'm3', title: 'Bake a test loaf', estimate_min: 180 } },
  { type: 'task', id: 'o1', fields: { kind: 'one_off', title: 'Paint the fence', estimate_min: 90, schedule: { type: 'once', from: '2026-11-04' } } },
  { type: 'task', id: 'i1', fields: { kind: 'inbox', title: 'Rake the leaves' } },
];

const steps = (page: Page) => page.getByRole('navigation', { name: 'Planning steps' });

async function startPlanning(page: Page, extra: readonly Seed[] = []) {
  await page.clock.install({ time: NOW });
  await openSeeded(page, [...records, ...extra]);
  await startPlanningOnToday(page);
  await expect(steps(page)).toBeVisible();
}

test('plans a week: Inbox, pick with Does it fit, then finish at Review', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await startPlanning(page);

  // Inbox
  await expect(page.getByRole('heading', { name: 'Inbox' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Process 1 item' })).toBeVisible();
  await page.getByRole('button', { name: 'Continue to picking tasks' }).click();

  // Pick: one list, each project's tasks under its name. A task's title opens its popup, and a rename shows at once,
  // with focus back on the title.
  await page.getByRole('button', { name: /^Edit task Write chapter one/ }).click();
  const editor = page.getByRole('dialog', { name: 'Write chapter one' });
  await editor.getByRole('button', { name: 'Rename Write chapter one' }).click();
  await editor.getByRole('textbox', { name: 'Name' }).fill('Write the first chapter');
  await editor.getByRole('button', { name: 'Save' }).click();
  await expect(editor).toHaveCount(0);
  const renamed = page.getByRole('button', { name: /^Edit task Write the first chapter/ });
  await expect(renamed).toBeFocused();
  if (phone) expect((await renamed.boundingBox())!.height).toBeGreaterThanOrEqual(44);

  // Its time button adds it; then it opens This week and the estimate, which wait for Save.
  const fit = phone ? page.locator('.flowtop .fitline') : page.getByRole('region', { name: 'Does it fit?' });
  const add = page.getByRole('button', { name: 'Add 4h to this week: Write the first chapter' });
  if (phone) await expectTapTarget(add.locator('xpath=..'));
  await add.click();
  await expect(fit.locator('.fdelta')).toHaveText('+4h');
  const time = page.getByRole('button', { name: '4h this week: Write the first chapter' });
  // WebKit doesn't focus a button you tap, so only the desktop's keeps focus to check.
  if (!phone) await expect(time).toBeFocused();
  await time.click();
  const pop = page.getByRole('dialog', { name: 'Write the first chapter' });
  const slider = pop.getByRole('slider', { name: 'Estimate' });
  await slider.focus();
  await page.keyboard.press('ArrowRight');
  await expect(slider).toHaveAttribute('aria-valuetext', '5h');
  // Back where it was, so the suggestions below stay as they are, and Save has nothing to write.
  await page.keyboard.press('ArrowLeft');
  if (phone) await expectTapTarget(pop.getByRole('button', { name: 'Save' }));
  await pop.getByRole('button', { name: 'Save' }).click();
  await expect(pop).toHaveCount(0);

  // Its circle finishes it in place, struck through, with a toast that says what it freed, until it's unticked.
  const done = page.getByRole('checkbox', { name: 'Mark done: Write the first chapter' });
  if (phone) await expectTapTarget(done.locator('xpath=..'));
  await done.click();
  await expect(page.getByText('Write the first chapter done. 4h freed.')).toBeVisible();
  await expect(done).toBeChecked();
  await expect(fit.locator('.fdelta')).toHaveText('4h freed');
  await page.screenshot({ path: info.outputPath(`pick-done-${info.project.name}.png`) });
  await done.click();
  await expect(done).not.toBeChecked();

  const report = page.getByRole('region', { name: 'Write the report' });
  // Overdue is asked on its milestone's line, where on phone Answer opens it in place.
  const ask = report.getByRole('group', { name: 'Milestone: Gather notes, overdue since Oct 18' });
  await expect(ask).toBeVisible();
  if (phone) {
    const answer = ask.getByRole('button', { name: 'Answer: Gather notes, overdue since Oct 18' });
    await expectTapTarget(answer);
    await answer.click();
    await expectTapTarget(ask.getByRole('button', { name: 'Update date: Gather notes' }));
  } else await expect(ask.getByRole('button', { name: 'Update date: Gather notes' })).toBeVisible();
  const collect = report.getByRole('button', { name: 'Add 2h to this week: Collect the sources' });
  if (phone) await expectTapTarget(collect.locator('xpath=..'));
  await collect.click();
  await expect(fit.locator('.fdelta')).toHaveText('+2h');
  await expect(report.getByRole('button', { name: '2h this week: Collect the sources' })).toBeVisible();
  await page.screenshot({ path: info.outputPath(`pick-${info.project.name}.png`) });

  if (phone) {
    // Does it fit opens what it's worked out from, the same words as its line.
    await page.getByRole('button', { name: /^Does it fit\? .* planned, .*free of / }).click();
    const sheet = page.getByRole('dialog', { name: 'Does it fit?' });
    await expect(sheet.getByRole('term')).toHaveText(['Available', 'Events', 'Free', 'Projects', 'Practices', 'One offs']);
    await page.screenshot({ path: info.outputPath(`fit-sheet-${info.project.name}.png`) });
    await expectTapTarget(sheet.getByRole('button', { name: 'Close' }));
    await sheet.getByRole('button', { name: 'Close' }).click();
    await expect(sheet).toHaveCount(0);

    // Planned: the week's shape, then its tasks.
    await page.getByRole('button', { name: /^Planned, / }).click();
    await expect(page.getByRole('region', { name: 'Planned', exact: true })).toBeVisible();
    await expect(page.getByRole('region', { name: 'In this week' }).getByText('Paint the fence', { exact: true })).toBeVisible();
    await expectTapTarget(page.getByRole('button', { name: 'Remove Paint the fence from this week' }));
    await page.getByRole('button', { name: 'Tasks', exact: true }).click();

    // Add suggested lists what it would add, each ticked and at its time, before it adds and places them.
    await page.getByRole('button', { name: /^Add suggested/ }).click();
    const suggested = page.getByRole('dialog', { name: 'Add suggested' });
    await suggested.getByRole('button', { name: /^Add / }).click();
    await expect(suggested).toHaveCount(0);
    await expect(page.getByRole('button', { name: /this week: Bake a test loaf$/ })).toBeVisible();

    await steps(page).getByRole('button', { name: 'Review' }).click();
  } else {
    const week = page.getByRole('region', { name: 'Planned', exact: true });
    await expect(week.getByRole('img', { name: 'Weekly aim 4h, 6h planned, reached' })).toBeVisible();
    await page.screenshot({ path: info.outputPath('pick-desktop.png') });

    await week.getByRole('button', { name: /^Add suggested/ }).click();
    const suggested = page.getByRole('dialog', { name: 'Add suggested' });
    await suggested.getByRole('button', { name: /^Add / }).click();
    await expect(suggested).toHaveCount(0);
    await expect(page.getByRole('button', { name: /this week: Bake a test loaf$/ })).toBeVisible();

    await steps(page).getByRole('button', { name: '4. Review' }).click();
  }

  // Does it fit stays on every step.
  await expect(fit).toBeVisible();

  // Review: Add suggested placed the bread's loaf, which reaches its aim; nothing of the report is placed yet, so its aim
  // isn't reached, and finishing is still allowed.
  await expect(page.getByRole('region', { name: 'Week by day' }).getByRole('button')).toHaveCount(7);
  await expect(page.getByRole('region', { name: 'Aims' }).getByText('Not reached')).toHaveCount(1);
  await expect(page.getByRole('region', { name: 'Unscheduled' }).getByRole('button', { name: 'Place now' })).toBeVisible();
  if (phone) await expectTapTarget(page.getByRole('region', { name: 'Week by day' }).getByRole('button').first());
  await page.screenshot({ path: info.outputPath(`review-${info.project.name}.png`) });
  await page.getByRole('button', { name: 'Finish plan' }).click();
  await expect(steps(page)).toHaveCount(0);
  await expect(page.getByText('Week planned.')).toBeVisible();
  expect(errors).toEqual([]);
});

// Review's Unscheduled: a task a row, its circle and its day in reach of a finger, its calendar inside the window, and a
// day given there shows on that day's list on Today at once.
test("Review's Unscheduled lists each task to tick off or give a day, which Today then shows", async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  const pick = (id: string, minutes: number): Seed => ({ type: 'week_pick', id: `pick:2026-11-02:${id}`, fields: { week_start: '2026-11-02', task_id: id, minutes } });
  const long = 'Compare the three quotes for the floor and write down what each one leaves out before Friday';
  await startPlanning(page, [{ type: 'task', id: 't3', fields: { kind: 'project', project_id: 'report', title: long, estimate_min: 60 } }, pick('t1', 120), pick('t3', 60)]);
  await steps(page).getByRole('button', { name: phone ? 'Review' : '4. Review' }).click();
  const list = page.getByRole('region', { name: 'Unscheduled' });
  await expect(list.getByText('3 tasks · 4h 30m')).toBeVisible();
  await expect(list.getByRole('listitem')).toHaveCount(3);
  const circle = list.getByRole('checkbox', { name: 'Collect the sources done' });
  const addDay = list.getByRole('button', { name: `Add day: ${long}` });
  if (phone) {
    await expectTapTarget(circle.locator('xpath=..'));
    await expectTapTarget(addDay);
    // The name's target takes in the time under it.
    const name = list.getByRole('button', { name: 'Collect the sources, Project, 2 hours' });
    await expectTapTarget(name.locator('xpath=..'));
    const time = (await list.getByText('2h', { exact: true }).boundingBox())!;
    await page.mouse.click(time.x + time.width / 2, time.y + time.height / 2);
    await expect(page.getByRole('dialog', { name: 'Collect the sources' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog', { name: 'Collect the sources' })).toHaveCount(0);
    // At the largest text a row's day goes under its name, and nothing runs off the side.
    await textSize(page, 53);
    const wrapped = list.getByRole('button', { name: `${long}, Project, 1 hour` });
    await expect.poll(async () => (await addDay.boundingBox())!.y - (await wrapped.boundingBox())!.y - (await wrapped.boundingBox())!.height).toBeGreaterThanOrEqual(0);
    expect(await page.evaluate(() => [document.documentElement, ...document.querySelectorAll('.flowpane, .pflow .scroll')].map((el) => el.scrollWidth - el.clientWidth))).toEqual([0, 0, 0]);
    await textSize(page, 17);
  }
  await addDay.click();
  const cal = page.getByRole('dialog', { name: `Day for ${long}` });
  await expect(cal.getByRole('radio')).toHaveCount(7);
  await expect(cal).toBeInViewport({ ratio: 1 });
  if (phone) await expectTapTarget(cal.getByRole('radio', { name: 'Monday, November 2' }));
  await cal.getByRole('radio', { name: 'Monday, November 2' }).click();
  await expect(cal).toHaveCount(0);
  await expect(list.getByRole('listitem').nth(1)).toContainText(long);
  await expect(list.getByRole('button', { name: `Mon, change day: ${long}` })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Week by day' }).getByRole('button', { name: 'Mon Nov 2: 1h planned, 1 day task' })).toBeVisible();
  await circle.click();
  await expect(page.getByText('Marked Collect the sources done.')).toBeVisible();
  await expect(list.getByRole('listitem')).toHaveCount(2);
  await page.getByRole('button', { name: 'Save and exit' }).click();
  await expect(page.getByRole('region', { name: 'For today' }).getByText(long)).toBeVisible();
});

// Process over planning's Inbox step leaves each card on its picture, as it does from the Inbox: a copy of the item
// shrinks as a chip with the place's name grows where it was, then both go. With Reduce motion nothing moves, but the
// copy still fades and the chip still fades in, holds and fades out, rather than going before it shows.
for (const reduced of [false, true]) {
  test(`Process in planning's Inbox step shows where each item went${reduced ? ', by fades alone with Reduce motion' : ''}`, async ({ page }, info) => {
    if (reduced) await page.emulateMedia({ reducedMotion: 'reduce' });
    await startPlanning(page, [{ type: 'task', id: 'i2', fields: { kind: 'inbox', title: 'Fix the gate' } }]);
    await page.getByRole('button', { name: 'Process 2 items' }).click();
    const card = page.getByRole('dialog', { name: 'Process Inbox' });
    const first = (await card.getByRole('heading', { level: 1 }).textContent())!;
    // The copy and the chip as each is drawn: how the copy moves, and the chip's animation and how long it shows.
    await page.evaluate(() => {
      const seen: Record<string, unknown> = {};
      (window as unknown as { leaves: typeof seen }).leaves = seen;
      new MutationObserver((changes) => {
        for (const n of changes.flatMap((c) => [...c.addedNodes])) {
          if (!(n instanceof HTMLElement)) continue;
          if (n.classList.contains('pxghost')) {
            const frames = n.getAnimations().flatMap((a) => (a.effect as KeyframeEffect).getKeyframes());
            seen.copy = { text: n.querySelector('h1')?.textContent, moves: frames.some((f) => f.transform && f.transform !== 'none'), fades: Number(frames.at(-1)?.opacity) };
          }
          if (n.classList.contains('pxleave')) {
            const style = getComputedStyle(n);
            seen.chip = { text: n.textContent, animation: style.animationName, seconds: parseFloat(style.animationDuration) };
          }
        }
      }).observe(document.body, { childList: true, subtree: true });
    });
    await processTo(page, info.project.name === 'phone', 'One offs');
    await expect(card.getByRole('heading', { level: 1 })).not.toHaveText(first);
    await expect.poll(() => page.evaluate(() => (window as unknown as { leaves: object }).leaves)).toEqual({
      copy: { text: first, moves: !reduced, fades: 0 },
      chip: { text: 'One offs', animation: reduced ? 'pxleavefade' : 'pxleave', seconds: 0.44 },
    });
    // Both go once they've played.
    await expect(page.locator('.pxghost, .pxleave')).toHaveCount(0);
  });
}

// Every button in a task row shows all of its label, as do the WCAG text spacing settings, and no time button wraps
// onto a second line. Mark done's label once spilled out of a fixed-width button.
test("task rows' buttons fit their labels, with and without text spacing", async ({ page }, info) => {
  // Write the abstract is in this week with all of its time on Wednesday's calendar, so its button reads "15m on calendar".
  await startPlanning(page, [
    { type: 'task', id: 't4', fields: { kind: 'project', project_id: 'report', milestone_id: 'm2', title: 'Write the abstract', estimate_min: 15 } },
    { type: 'time_block', id: 'tb4', fields: { task_id: 't4', start: '2026-11-05T00:00:00Z', end: '2026-11-05T00:15:00Z', tz: 'America/Chicago' } },
    { type: 'week_pick', id: 'pick:2026-11-02:t4', fields: { week_start: '2026-11-02', task_id: 't4', minutes: 15 } },
  ]);
  await page.getByRole('button', { name: 'Continue to picking tasks' }).click();
  await expect(page.getByRole('button', { name: '15m of Write the abstract on your calendar this week' })).toHaveText(/^15m on calendar/);
  // One row added, so its time button reads "2h of …", and one finished.
  await page.getByRole('button', { name: 'Add 2h to this week: Collect the sources' }).click();
  await page.getByRole('checkbox', { name: 'Mark done: Write chapter one' }).click();
  await expect(page.getByRole('checkbox', { name: 'Mark done: Write chapter one' })).toBeChecked();
  const measure = () =>
    page.evaluate(() => {
      const rows = [...document.querySelectorAll('.tk')];
      const clipped = rows.flatMap((row) => [...row.querySelectorAll('button')].filter((b) => b.scrollWidth > b.clientWidth).map((b) => b.getAttribute('aria-label')));
      // Lines of text: a smaller glyph on the same line, such as ▾, sits a few pixels lower but not a line lower.
      const lines = (cell: Element) => {
        const range = document.createRange();
        range.selectNodeContents(cell);
        const mids = [...range.getClientRects()].map((r) => r.top + r.height / 2).sort((a, b) => a - b);
        return mids.filter((m, i) => i === 0 || m - mids[i - 1]! > 10).length;
      };
      const wrapped = [...document.querySelectorAll('.tk .tp, .tk .tq')].filter((cell) => lines(cell) > 1).map((cell) => cell.textContent);
      return { rows: rows.length, clipped, wrapped };
    });
  const plain = await measure();
  expect(plain.rows).toBeGreaterThan(1);
  expect({ clipped: plain.clipped, wrapped: plain.wrapped }).toEqual({ clipped: [], wrapped: [] });
  await page.addStyleTag({
    content: '* { line-height: 1.5 !important; letter-spacing: 0.12em !important; word-spacing: 0.16em !important; } p { margin-bottom: 2em !important; }',
  });
  const spaced = await measure();
  expect({ clipped: spaced.clipped, wrapped: spaced.wrapped }).toEqual({ clipped: [], wrapped: [] });
  await page.screenshot({ path: info.outputPath(`pick-spacing-${info.project.name}.png`) });
});

// A toast never covers a row: on phone it takes its own strip above the bottom bar, and on desktop it sits at the foot of
// the column the change was made in, clear of the week's shape.
test("a toast covers no row and sits clear of the bottom bar and the week's shape", async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  await startPlanning(page);
  await page.getByRole('button', { name: 'Continue to picking tasks' }).click();
  await page.getByRole('checkbox', { name: 'Mark done: Collect the sources' }).click();
  const toast = page.locator('.toast');
  await expect(toast).toContainText('Collect the sources done.');
  const box = (await toast.boundingBox())!;
  if (phone) {
    const bar = (await page.locator('.flowbot').boundingBox())!;
    expect(box.y + box.height).toBeLessThanOrEqual(bar.y);
    // The list ends above the toast, so no row on screen sits under it.
    const list = (await page.locator('.pkscroll').boundingBox())!;
    expect(list.y + list.height).toBeLessThanOrEqual(box.y);
  } else {
    const main = (await page.locator('.cleft').boundingBox())!;
    expect(Math.abs(box.x + box.width / 2 - (main.x + main.width / 2))).toBeLessThan(2);
    const side = (await page.locator('.cright').boundingBox())!;
    expect(box.x + box.width).toBeLessThanOrEqual(side.x);
  }
  await page.screenshot({ path: info.outputPath(`pick-toast-${info.project.name}.png`) });
});

// Phone's Add suggested has no week grid beside it, so Open the day shows a time's day in Schedule with the time drawn
// on it, dashed as Add suggested's grid draws it on desktop, and brings it into view with its name, however little of the
// day shows between the week strip and the dock.
test('on phone, Open the day from a time in Add suggested draws that time dashed on its day in Schedule', async ({ page }, info) => {
  test.skip(info.project.name !== 'phone', "desktop's Add suggested draws the week beside its list");
  await startPlanning(page);
  await page.getByRole('button', { name: 'Continue to picking tasks' }).click();
  await page.getByRole('button', { name: /^Add suggested/ }).click();
  const sheet = page.getByRole('dialog', { name: 'Add suggested' });
  const time = sheet.getByRole('button', { name: /^Time for Bake a test loaf: / });
  // Its name ends with the time's words, such as 'Tue 5pm'.
  const at = (await time.getAttribute('aria-label'))!.split(' ').at(-1)!;
  await time.click();
  await sheet.getByRole('button', { name: /^Open the day: / }).click();
  const block = page.getByRole('img', { name: new RegExp(`^Bake a test loaf, suggested, ${at} to `) });
  await expect(block).toHaveCSS('outline-style', 'dashed');
  await expect(block.getByText('Bake a test loaf')).toBeInViewport({ ratio: 1 });
  await page.screenshot({ path: info.outputPath('open-day-dashed-phone.png') });
});

// A project past its end date reads as a project: its mark in the project colour, and buttons that name it. An overdue
// milestone's Update date opens its date editor, inline on desktop and in a sheet on phone, and a new date keeps it in
// the plan with its open tasks added, as one change with Undo.
test('a project past its end reads as a project, and Update date keeps an overdue milestone with a new date', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  await startPlanning(page, [
    { type: 'project', id: 'fence', fields: { title: 'Mend the fence', state: 'active', start: '2026-09-01', end: '2026-10-20' } },
    { type: 'task', id: 'f1', fields: { kind: 'project', project_id: 'fence', title: 'Buy the posts', estimate_min: 90 } },
  ]);
  await page.getByRole('button', { name: 'Continue to picking tasks' }).click();

  const past = page.locator('.card', { has: page.getByRole('heading', { name: 'Mend the fence' }) });
  const mark = past.getByRole('heading', { name: 'Mend the fence' }).locator('.projmark');
  await expect(mark).toBeVisible();
  // The same blue as the project headings below it.
  const blue = await page.getByRole('region', { name: 'Write the report' }).locator('.pph .projmark').evaluate((el) => getComputedStyle(el).backgroundColor);
  await expect(mark).toHaveCSS('background-color', blue);
  for (const name of ['Mark project done', 'Update end date', 'Drop project']) {
    const button = past.getByRole('button', { name, exact: true });
    await expect(button).toBeVisible();
    if (phone) await expectTapTarget(button);
  }

  const ask = page.getByRole('group', { name: 'Milestone: Gather notes, overdue since Oct 18' });
  if (phone) await ask.getByRole('button', { name: 'Answer: Gather notes, overdue since Oct 18' }).click();
  const update = ask.getByRole('button', { name: 'Update date: Gather notes' });
  await expect(update).toHaveText('Update date');
  if (phone) await expectTapTarget(update);
  await update.click();
  const editor = phone ? page.getByRole('dialog', { name: 'Date for Gather notes' }) : ask.getByRole('form', { name: 'Date for Gather notes' });
  await expect(editor.getByRole('checkbox', { name: 'Add its open task, Collect the sources (2h), to this week' })).toBeChecked();
  // On phone the sheet and the form carry the same name as the field, so the field is found by its type.
  await editor.locator('input[type="date"]').fill('2026-11-12');
  if (phone) await expectTapTarget(editor.getByRole('button', { name: 'Set date' }));
  await page.screenshot({ path: info.outputPath(`pick-update-date-${info.project.name}.png`) });
  await editor.getByRole('button', { name: 'Set date' }).click();
  await expect(page.getByText('Kept Gather notes, due Nov 12. Added 2h.')).toBeVisible();
  await expect(ask).toHaveCount(0);
  await expect(page.getByRole('button', { name: /^2h this week: Collect the sources/ })).toBeVisible();
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(ask).toBeVisible();
  await expect(page.getByRole('button', { name: /^Add 2h to this week: Collect the sources/ })).toBeVisible();
});

// Adding while you pick: a task from a card's foot, or from + Add, lands in its milestone and in this week, with Undo.
test('adds a task while picking, from the card or from Add, in this week, with Undo', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  await startPlanning(page);
  await page.getByRole('button', { name: 'Continue to picking tasks' }).click();
  const report = page.getByRole('region', { name: 'Write the report' });
  if (phone) {
    // Each project's adder line goes on phone: the bottom bar's + adds to the project under the sticky name.
    await expect(report.getByRole('button', { name: 'Add task to Write the report' })).toHaveCount(0);
    await page.getByRole('button', { name: 'Add a task, one off, milestone or project' }).click();
    const menu = page.getByRole('dialog', { name: 'Add' });
    await expect(menu.getByRole('button', { name: 'Task to Inbox' })).toBeVisible();
    await menu.getByRole('button', { name: 'Task in Write the report' }).click();
  } else {
    await page.getByRole('button', { name: 'Add', exact: true }).click();
    await expect(page.getByRole('dialog', { name: 'Add' }).getByRole('button', { name: 'Project' })).toBeVisible();
    await page.getByRole('dialog', { name: 'Add' }).getByRole('button', { name: 'Task in Write the report' }).click();
  }
  const form = page.getByRole('form', { name: 'New task in Write the report' });
  await form.getByRole('combobox', { name: 'Milestone' }).selectOption({ label: 'Draft chapters' });
  await form.getByRole('combobox', { name: 'Title' }).fill('Outline chapter three');
  await page.keyboard.press('Enter');
  await expect(page.getByText('Added Outline chapter three to Draft chapters, 1h in this week.')).toBeVisible();
  await expect(form.getByRole('combobox', { name: 'Title' })).toHaveValue('');
  await page.screenshot({ path: info.outputPath(`pick-add-${info.project.name}.png`) });
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await form.getByRole('combobox', { name: 'Title' }).fill('Outline chapter four');
  await page.keyboard.press('Enter');
  await expect(page.getByText('Added Outline chapter four to Draft chapters, 1h in this week.')).toBeVisible();
  await form.getByRole('button', { name: 'Close' }).click();
  await expect(report.getByRole('button', { name: '1h this week: Outline chapter four' })).toBeVisible();
  await expect(report.getByRole('button', { name: /Outline chapter three$/ })).toHaveCount(0);
});

test('week arrows have no limit, with This week to come back, and the step is kept', async ({ page }) => {
  await startPlanning(page);
  const next = page.getByRole('button', { name: 'Next week' });
  for (let i = 0; i < 6; i++) await next.click();
  await expect(page.getByText('Dec 14 to 20')).toBeVisible();
  await page.getByRole('button', { name: 'This week' }).click();
  await expect(page.getByText('Nov 2 to 8', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'This week' })).toHaveCount(0);

  await page.getByRole('button', { name: 'Continue to picking tasks' }).click();
  await page.getByRole('button', { name: 'Save and exit' }).click();
  await expect(steps(page)).toHaveCount(0);
  await page.getByRole('button', { name: /Start planning|Continue planning/ }).first().click();
  await expect(steps(page).locator('[aria-current="step"]')).toHaveText(/Pick/);
});

// The owner's report, Dec 5: marking a task done sometimes rearranged the list. Write the report ranks first by its
// earliest milestone; once both its milestones' tasks are done, its own order puts it after Learn to bake bread.
test('marking tasks done in Pick moves no row, until Pick is entered again', async ({ page }, info) => {
  await startPlanning(page);
  await page.getByRole('button', { name: 'Continue to picking tasks' }).click();
  const rows = page.locator('.plist li[data-task]');
  const order = () => rows.evaluateAll((els) => els.map((el) => el.getAttribute('data-task')));
  await expect(rows).toHaveCount(4);
  expect(await order()).toEqual(['t1', 't2', 'b1', 'o1']);
  // A tick shows as soon as Mark done saves, before the week is read again; once it is, a done row loses its Suggested
  // line. Rows are checked, and Pick entered again, only then: entered sooner, Pick holds the order from before the ticks.
  const suggested = page.locator('.plist li[data-task="t1"], .plist li[data-task="t2"]').getByText('Suggested', { exact: true });
  await expect(suggested).toHaveCount(2);
  await page.screenshot({ path: info.outputPath(`pick-before-done-${info.project.name}.png`) });

  await page.getByRole('checkbox', { name: 'Mark done: Collect the sources' }).click();
  await expect(page.getByText('Collect the sources done.')).toBeVisible();
  await page.getByRole('checkbox', { name: 'Mark done: Write chapter one' }).click();
  await expect(page.getByText('Write chapter one done.')).toBeVisible();
  await expect(page.getByRole('checkbox', { name: 'Mark done: Write chapter one' })).toBeChecked();
  await expect(suggested).toHaveCount(0);
  expect(await order()).toEqual(['t1', 't2', 'b1', 'o1']);
  // Off the circle, so its name doesn't cover the row in the screenshot.
  await page.mouse.move(0, 0);
  await page.screenshot({ path: info.outputPath(`pick-after-done-${info.project.name}.png`) });

  await steps(page).getByRole('button', { name: /^(3\. )?Schedule/ }).click();
  await steps(page).getByRole('button', { name: /^(2\. )?Pick/ }).click();
  await expect.poll(order).toEqual(['b1', 't1', 't2', 'o1']);
});

// The owner's report, Dec 5: from next week, Start planning opened this week's plan where it was left.
test("Start planning on next week plans next week, and this week's plan waits where it was left", async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  await startPlanning(page);
  await page.getByRole('button', { name: 'Continue to picking tasks' }).click();
  await page.getByRole('button', { name: 'Save and exit' }).click();
  await expect(steps(page)).toHaveCount(0);

  if (phone) {
    await page.getByRole('button', { name: 'View and week' }).click();
    await page.getByRole('menuitem', { name: 'Plan next week' }).click();
  } else {
    await go(page, 'Week', 'This week');
    await page.getByRole('button', { name: 'Next week' }).click();
    await expect(page.getByRole('heading', { name: 'Next week', level: 1 })).toBeVisible();
    await page.getByRole('button', { name: 'Start planning' }).click();
  }
  await expect(steps(page)).toBeVisible();
  await expect(page.getByText('Nov 9 to 15', { exact: true })).toBeVisible();
  await expect(steps(page).locator('[aria-current="step"]')).toHaveText(/Inbox/);
  await expect(page.getByRole('heading', { name: 'Inbox' })).toBeVisible();
  await page.screenshot({ path: info.outputPath(`next-week-plan-${info.project.name}.png`) });

  await page.getByRole('button', { name: 'Save and exit' }).click();
  await expect(steps(page)).toHaveCount(0);
  await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'Today' }).click();
  await page.getByRole('button', { name: 'Start planning' }).first().click();
  await expect(page.getByText('Nov 2 to 8', { exact: true })).toBeVisible();
  await expect(steps(page).locator('[aria-current="step"]')).toHaveText(/Pick/);
});

/**
 * Before the app loads: counts the transactions the app's database worker (src/platform/web.ts) commits that write one
 * of these records. The planning flow writes on its own too, such as picking a dated one off as it opens and adding up
 * planning time, so counting every commit would count those.
 */
function countCommits(ids: readonly string[]) {
  const counted = window as unknown as { commits: number };
  counted.commits = 0;
  let writes = false;
  window.Worker = class extends window.Worker {
    constructor(url: string | URL, options?: WorkerOptions) {
      super(url, options);
      const post = this.postMessage.bind(this) as (message: unknown) => void;
      this.postMessage = ((message: { op?: string; sql?: string; values?: Record<string, unknown> | unknown[] }) => {
        if (message?.op === 'exec' && message.sql?.startsWith('BEGIN')) writes = false;
        if (message?.op === 'run' && Object.values(message.values ?? {}).some((v) => ids.includes(v as string))) writes = true;
        if (message?.op === 'exec' && message.sql === 'COMMIT' && writes) counted.commits++;
        post(message);
      }) as Worker['postMessage'];
    }
  };
}

/**
 * The same count in the Mac app, whose main process runs the app's SQL through better-sqlite3 (electron/sqlite-driver.ts),
 * so it counts there, from when it's called.
 */
async function countCommitsOnMac(page: Page, ids: readonly string[]) {
  await macApp(page)!.evaluate(({ app }, counting) => {
    const g = globalThis as unknown as { commits: number };
    g.commits = 0;
    let writes = false;
    // The module the main process loaded, so its classes are the ones the app's database uses.
    const Database = process.getBuiltinModule('node:module').createRequire(`${app.getAppPath()}/`)('better-sqlite3') as typeof import('better-sqlite3');
    const scratch = new Database(':memory:');
    const statement = Object.getPrototypeOf(scratch.prepare('SELECT 1')) as { run(...values: unknown[]): unknown };
    scratch.close();
    const run = statement.run;
    statement.run = function (...values) {
      const said = values.flatMap((v) => (v && typeof v === 'object' ? Object.values(v) : [v]));
      if (said.some((v) => counting.includes(v as string))) writes = true;
      return run.apply(this, values);
    };
    const exec = Database.prototype.exec;
    Database.prototype.exec = function (sql: string) {
      if (sql.startsWith('BEGIN')) writes = false;
      if (sql === 'COMMIT' && writes) g.commits++;
      return exec.call(this, sql);
    };
  }, ids);
}
const commits = (page: Page) =>
  macApp(page)?.evaluate(() => (globalThis as unknown as { commits: number }).commits) ?? page.evaluate(() => (window as unknown as { commits: number }).commits);

// The owner's report: dragging an estimate was laggy. Every step saved, and the thumb jumped back until it read back.
test('dragging an estimate in Pick follows the mouse and saves once, where it was let go, with Undo', async ({ page }, info) => {
  test.skip(info.project.name === 'phone', "Playwright's touchscreen only taps, and touch pointer events don't move a native range");
  // The task's estimate and its pick for this week.
  const ids = ['t1', 'pick:2026-11-02:t1'];
  await (onMac ? countCommitsOnMac(page, ids) : page.addInitScript(countCommits, ids));
  await startPlanning(page);
  await page.getByRole('button', { name: 'Continue to picking tasks' }).click();
  await page.getByRole('button', { name: 'Add 2h to this week: Collect the sources' }).click();
  await page.getByRole('button', { name: '2h this week: Collect the sources' }).click();
  const slider = page.getByRole('dialog', { name: 'Collect the sources' }).getByRole('slider', { name: 'Estimate' });
  const box = (await slider.boundingBox())!;
  // The thumb's centre at each step, inset by half the thumb.
  const at = (step: number) => [box.x + 8 + ((box.width - 16) * step) / (EST_STEPS.length - 1), box.y + box.height / 2] as const;
  const from = EST_STEPS.indexOf(120);
  const to = EST_STEPS.indexOf(360);
  const before = await commits(page);
  await page.mouse.move(...at(from));
  await page.mouse.down();
  let last = from;
  for (let step = from + 1; step <= to; step++) {
    await page.mouse.move(...at(step), { steps: 3 });
    const now = Number(await slider.inputValue());
    expect(now, `the thumb at step ${step}`).toBeGreaterThanOrEqual(last);
    last = now;
  }
  await page.mouse.up();
  await expect(slider).toHaveAttribute('aria-valuetext', '6h');
  // Letting go sets the popover's draft; Save writes it, once.
  expect(await commits(page)).toBe(before);
  await page.getByRole('dialog', { name: 'Collect the sources' }).getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('Collect the sources, 6h this week, 6h estimate.')).toBeVisible();
  expect(await commits(page)).toBe(before + 1);
  await page.screenshot({ path: info.outputPath('pick-estimate-drag.png') });

  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(page.getByRole('button', { name: '2h this week: Collect the sources' })).toBeVisible();
});
