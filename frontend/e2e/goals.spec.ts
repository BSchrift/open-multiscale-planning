import { expect, test } from './platform';
import type { Page } from '@playwright/test';
import { addTo, expectTapTarget, goalCard, namedProject, openCards, openGoal, openInGoal, openProjectPopup, openSeeded, projectRow, readRecord, taskRow, textSize } from './seed';
import type { Seed } from './seed';

test.use({ timezoneId: 'America/Chicago' });

const NOW = new Date('2026-11-02T20:00:00Z'); // Monday 2pm

const records: Seed[] = [
  { type: 'objective', id: 'g1', fields: { title: 'Learn to bake bread', state: 'active' } },
  { type: 'objective', id: 'g2', fields: { title: 'Run a 10k', state: 'active' } },
  { type: 'project', id: 'p1', fields: { objective_id: 'g1', title: 'Bake a sourdough loaf', state: 'active', start: '2026-10-01', end: '2026-12-15' } },
  { type: 'milestone', id: 'm1', fields: { project_id: 'p1', title: 'Make a starter', due: '2026-10-25' } },
  { type: 'milestone', id: 'm2', fields: { project_id: 'p1', title: 'First loaf', due: '2026-11-20' } },
  { type: 'task', id: 't1', fields: { kind: 'project', project_id: 'p1', milestone_id: 'm1', title: 'Mix flour and water', estimate_min: 60, done_at: '2026-10-20T15:00:00Z' } },
  { type: 'task', id: 't2', fields: { kind: 'project', project_id: 'p1', milestone_id: 'm1', title: 'Feed the starter', estimate_min: 120 } },
  { type: 'task', id: 't3', fields: { kind: 'project', project_id: 'p1', milestone_id: 'm2', title: 'Shape the dough', estimate_min: 240 } },
  { type: 'practice', id: 'pr1', fields: { title: 'Stretch', target_min: 15, per: 'day', state: 'active', preferred_times: [420] } },
];

async function open(page: Page) {
  await page.clock.install({ time: NOW });
  await openSeeded(page, records);
  await openCards(page);
}
const openProject = (page: Page) => openInGoal(page, 'Learn to bake bread', 'Bake a sourdough loaf');
/** Chooses from a goal's More. */
async function more(page: Page, goal: string, item: 'Rename' | 'Delete goal') {
  await page.getByRole('button', { name: `More for ${goal}` }).click();
  await page.getByRole('menuitem', { name: item }).click();
}

test('answers the overdue question and adds and edits tasks on a project', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await open(page);
  await expect(namedProject(page, 'Bake a sourdough loaf')).toHaveAccessibleName('Bake a sourdough loaf, Overdue');
  // Just seeded, so it isn't asked whether it's still a goal; that waits until nothing under it changes for a cadence.
  await expect(goalCard(page, 'Run a 10k')).toContainText('Nothing active');
  await openProject(page);

  const fix = page.getByRole('group', { name: 'Make a starter was due Oct 25' });
  // The page starts with its tasks, under milestone headings, and the timeline follows them. The question is in its
  // milestone's card on the project's own page, and after the timeline where the project is open in place.
  await expect(page.getByRole('heading', { level: 2, name: 'Milestone: Make a starter, 1 of 2 done, due Oct 25' })).toBeInViewport();
  const top = async (name: string | RegExp, role: 'group' | 'img' = 'group') => (await page.getByRole(role, { name }).boundingBox())!.y;
  expect(await top('Project end, due Dec 15')).toBeLessThan(await top(/Project end, due Dec 15/, 'img'));
  if (phone) await expect(page.getByRole('group', { name: 'Milestone: Make a starter' }).getByRole('group', { name: 'Make a starter was due Oct 25' })).toBeVisible();
  else expect(await top('Project end, due Dec 15')).toBeLessThan(await top('Make a starter was due Oct 25'));
  await expect(fix).toContainText(phone ? '2h left.' : '1 of 2 tasks done, 2h left.');
  await fix.getByRole('button', { name: 'Update date' }).click();
  await expect(fix).toContainText('Project goes from Overdue to Behind.');
  await fix.getByRole('button', { name: 'Move to Nov 9' }).click();
  await expect(page.getByText('Nov 2: Moved Make a starter from Oct 25 to Nov 9. Project went from Overdue to Behind.')).toBeVisible();
  await expect(page.getByText('Replanned: 15 days later')).toBeVisible();
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(fix).toBeVisible();

  // The next open milestone starts open, and on the project's own page every other one still to do; in place the rest are
  // folded with their progress on the row.
  await expect(page.getByRole('button', { name: 'Make a starter tasks' })).toHaveAttribute('aria-expanded', 'true');
  await expect(page.getByRole('button', { name: 'First loaf tasks' })).toHaveAttribute('aria-expanded', String(phone));
  await expect(page.getByRole('group', { name: 'Milestone: First loaf' })).toContainText('0 of 1 done, due Nov 20');

  // Ticking the milestone's last open task answers the question, and the task goes behind Show done with Undo,
  // focus landing there; shown again, unticking brings the question back.
  const check = page.getByRole('checkbox', { name: 'Feed the starter done' });
  if (phone) await expectTapTarget(page.locator('.taskline .checktarget').first());
  await check.click();
  await expect(fix).toHaveCount(0);
  await expect(page.getByText('Marked Feed the starter done.')).toBeVisible();
  await expect(check).toHaveCount(0);
  const starter = page.getByRole('group', { name: 'Milestone: Make a starter' });
  const show = starter.getByRole('button', { name: 'Show 2 done' });
  await expect(show).toBeFocused();
  if (phone) await expectTapTarget(show);
  await show.click();
  await expect(starter.getByRole('button', { name: 'Hide done' })).toHaveAttribute('aria-expanded', 'true');
  // A click, as uncheck() wants the box changed at once, and it shows what was saved, a moment later.
  await check.click();
  await expect(fix).toBeVisible();

  const add = page.getByRole('button', { name: 'Add task to Make a starter' });
  if (phone) await expectTapTarget(add);
  await add.click();
  const editor = page.getByRole('dialog', { name: 'Add task' });
  await expect(editor).toBeVisible();
  // WebKit draws a native select at its own height whatever min-height says, so check one is a full target.
  if (phone) await expectTapTarget(editor.getByRole('combobox', { name: 'Milestone' }));
  await editor.getByLabel('Title').fill('Proof the dough');
  await editor.getByRole('button', { name: 'Add' }).click();
  await expect(editor.getByText('Added Proof the dough to Make a starter.')).toBeVisible();
  if (phone) await expectTapTarget(editor.getByRole('button', { name: 'Close' }));
  await editor.getByRole('button', { name: 'Close' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(taskRow(page, 'Proof the dough')).toContainText('1h');

  // From the keyboard: Enter opens the task's popup, Esc closes it and puts focus back on its row.
  const row = page.getByRole('button', { name: 'Feed the starter', exact: true });
  await row.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog', { name: 'Feed the starter' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(row).toBeFocused();

  await page.screenshot({ path: info.outputPath('project.png'), fullPage: true });
  expect(errors).toEqual([]);
});

test('a project\'s Add task goes to Project end, unless Add to milestone puts the task under one, which × takes back', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  await open(page);
  await openProject(page);
  await page.getByRole('button', { name: 'Add task', exact: true }).click();
  const editor = page.getByRole('dialog', { name: 'Add task' });
  const title = editor.getByLabel('Title');
  const to = editor.getByRole('button', { name: 'Add to milestone' });
  const choice = editor.getByRole('combobox', { name: 'Milestone' });
  const off = editor.getByRole('button', { name: 'Remove from milestone' });
  await expect(choice).toHaveCount(0);
  if (phone) await expectTapTarget(to);

  // Shown by a tap or a key, the choice has focus; × gives it back, and neither adds the task.
  await title.fill('Buy flour');
  if (phone) await to.click();
  else await to.press('Enter');
  await expect(choice).toBeFocused();
  // Enter again, before one is chosen, doesn't add the task.
  if (!phone) {
    await page.keyboard.press('Enter');
    await page.keyboard.press('Tab');
    await page.keyboard.press('Shift+Tab');
    await expect(choice).toBeFocused();
    await expect(title).toHaveValue('Buy flour');
  }
  if (phone) {
    await expectTapTarget(choice);
    await expectTapTarget(off);
  }
  await choice.selectOption('First loaf');
  if (phone) await off.click();
  else {
    await page.keyboard.press('Tab');
    await expect(off).toBeFocused();
    await page.keyboard.press('Enter');
  }
  await expect(to).toBeFocused();
  await expect(choice).toHaveCount(0);
  await title.press('Enter');
  await expect(editor.getByText('Added Buy flour to Project end.')).toBeVisible();

  // Under a milestone, and the next one starts at Project end again.
  await title.fill('Buy a banneton');
  await to.click();
  await choice.selectOption('First loaf');
  await title.press('Enter');
  await expect(editor.getByText('Added Buy a banneton to First loaf.')).toBeVisible();
  await expect(to).toBeVisible();
  await to.click();
  await expect(choice).toHaveValue('');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);

  // Each group a task went to is open to show it.
  await expect(page.getByRole('group', { name: 'Project end, due Dec 15' }).getByText('Buy flour')).toBeVisible();
  await expect(page.getByRole('button', { name: 'First loaf tasks' })).toHaveAttribute('aria-expanded', 'true');
  await expect(taskRow(page, 'Buy a banneton')).toContainText('1h');

  // At the largest text both fit the sheet, × under the choice.
  if (!phone) return;
  await textSize(page, 53);
  await page.getByRole('button', { name: 'Add task', exact: true }).click();
  const fits = () => editor.evaluate((e) => e.scrollWidth <= e.clientWidth);
  expect(await fits()).toBe(true);
  await to.click();
  expect(await fits()).toBe(true);
  const field = (await choice.boundingBox())!;
  expect((await off.boundingBox())!.y).toBeGreaterThanOrEqual(field.y + field.height);
  await off.click();
  await expect(to).toBeFocused();
});

test('adds a goal and a project, marks it done at once, and restores it from Archived', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  await open(page);
  await page.getByRole('button', { name: 'Add goal', exact: true }).click();
  await page.getByRole('textbox', { name: 'New goal' }).fill('Write a book');
  await page.getByRole('textbox', { name: 'New goal' }).press('Enter');
  await openGoal(page, 'Write a book');

  await addTo(page, 'Write a book', 'Add project');
  const form = page.getByRole('form', { name: 'Add project' });
  await form.getByLabel('Name').fill('Draft chapters');
  await form.getByLabel('Ends').fill('2027-02-01');
  await form.getByRole('button', { name: 'Add project' }).click();
  await expect(page.getByText('Project added, Nov 2 to Feb 1.')).toBeVisible();
  // WebKit doesn't focus a tapped button, so only desktop has focus to give back.
  if (!phone) await expect(page.getByRole('button', { name: 'Add to Write a book' }).first()).toBeFocused();

  await projectRow(page, 'Draft chapters').click();
  // Beside its status, with nothing opened first, and with no open tasks, nothing asked.
  await page.getByRole('button', { name: 'Mark done', exact: true }).click();
  await expect(page.getByText('Marked Draft chapters done.')).toBeVisible();
  // On phone its page stays, with Unmark done where Mark done was; on desktop its row leaves the goal's projects.
  if (phone) await expect(page.getByRole('button', { name: 'Unmark done' })).toBeVisible();
  else await expect(projectRow(page, 'Draft chapters')).toHaveCount(0);

  await openCards(page);
  await page.getByRole('button', { name: 'Archived (1)' }).click();
  await page.getByRole('button', { name: 'Restore Draft chapters' }).click();
  await expect(namedProject(page, 'Draft chapters')).toBeVisible();
  await expect(goalCard(page, 'Write a book')).toHaveAccessibleName('Write a book');
  await page.screenshot({ path: info.outputPath('goals.png'), fullPage: true });
});

test("a project's popup: Esc keeps changes, Cancel drops them, Save applies them, and only Drop is red", async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  await open(page);
  await openProject(page);
  const pen = page.getByRole('button', { name: 'Edit Bake a sourdough loaf', exact: true });
  const dialog = await openProjectPopup(page, 'Bake a sourdough loaf');
  await expect(dialog.getByRole('button', { name: 'Update end date' })).toHaveCount(0);
  const drop = dialog.getByRole('button', { name: 'Drop', exact: true });
  await expect(drop).toHaveCSS('color', 'rgb(179, 38, 30)');
  await expect(dialog.getByRole('button', { name: 'Mark done', exact: true })).not.toHaveCSS('color', 'rgb(179, 38, 30)');
  await drop.click();
  // Its open tasks need a place, so Drop asks in a dialog that takes the popup's place.
  const ask = page.getByRole('dialog', { name: 'Drop Bake a sourdough loaf?' });
  await expect(ask).toBeVisible();
  await expect(dialog).toBeHidden();
  // Off the button, so desktop's hover colour doesn't count.
  if (!phone) await page.mouse.move(0, 0);
  await expect(ask.getByRole('button', { name: 'Yes, drop' })).toHaveCSS('background-color', 'rgb(179, 38, 30)');
  // Dark mode takes the dark palette's red.
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect(ask.getByRole('button', { name: 'Yes, drop' })).toHaveCSS('background-color', 'rgb(240, 138, 128)');
  await page.emulateMedia({ colorScheme: 'light' });
  await ask.getByRole('button', { name: 'Cancel' }).click();
  // Back on Drop, though a tap on WebKit focuses the dialog rather than the button tapped.
  await expect(drop).toBeFocused();

  await dialog.getByRole('button', { name: 'Rename Bake a sourdough loaf' }).click();
  await dialog.getByLabel('Name', { exact: true }).fill('Bake two loaves');
  await page.keyboard.press('Escape');
  await expect(dialog.getByRole('alert')).toHaveText("Your changes aren't saved. Save them, or Cancel to drop them.");
  await expect(dialog.getByRole('button', { name: 'Save' })).toBeFocused();
  if (phone) await expectTapTarget(dialog.getByRole('button', { name: 'Cancel' }));
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(pen).toBeFocused();

  await pen.click();
  await dialog.getByRole('button', { name: 'Rename Bake a sourdough loaf' }).click();
  await expect(dialog.getByLabel('Name', { exact: true })).toHaveValue('Bake a sourdough loaf');
  await dialog.getByLabel('Name', { exact: true }).fill('Bake two loaves');
  await dialog.getByLabel('Ends').fill('2027-01-15');
  if (phone) await expectTapTarget(dialog.getByRole('button', { name: 'Save' }));
  await page.screenshot({ path: info.outputPath('project-popup.png') });
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByText('Saved Bake two loaves.')).toBeVisible();
  await expect(page.getByText('Nov 2: Ends Jan 15.')).toBeVisible();
  if (phone) await expect(page.getByRole('heading', { level: 1, name: 'Bake two loaves' })).toBeVisible();
  else await expect(projectRow(page, 'Bake two loaves')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Edit Bake two loaves', exact: true })).toBeFocused();
});

test('renames a goal in place of its title, and deletes it after a warning, with Undo', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  await open(page);
  await openGoal(page, 'Learn to bake bread');
  if (phone) await expectTapTarget(page.getByRole('button', { name: 'More for Learn to bake bread' }));
  await more(page, 'Learn to bake bread', 'Rename');
  const name = page.getByRole('textbox', { name: 'Goal name' });
  await expect(name).toBeFocused();
  await name.fill('Bake good bread');
  await name.press('Enter');
  await expect(page.getByRole('heading', { level: 1, name: 'Bake good bread' })).toBeVisible();

  await more(page, 'Bake good bread', 'Rename');
  const deleteGoal = page.getByRole('button', { name: 'Delete goal' });
  await deleteGoal.click();
  const ask = page.getByRole('dialog', { name: 'Delete Bake good bread?' });
  // Phone WebKit doesn't focus a tapped button, so this checks focus comes back to it anyway.
  await page.keyboard.press('Escape');
  await expect(deleteGoal).toBeFocused();
  await deleteGoal.click();
  await expect(ask).toContainText('1 project: Bake a sourdough loaf, with 2 milestones and 3 tasks');
  await page.screenshot({ path: info.outputPath('delete-goal.png') });
  await expect(ask.getByRole('button', { name: 'Cancel' })).toBeFocused();
  await ask.getByRole('button', { name: 'Yes, delete' }).click();
  await expect(page.getByText('Deleted Bake good bread.')).toBeVisible();
  // Back on the cards, without it, with focus on Undo.
  await expect(page.getByRole('heading', { level: 1, name: 'Plan', exact: true })).toBeVisible();
  await expect(goalCard(page, 'Bake good bread')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Undo' })).toBeFocused();
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(goalCard(page, 'Bake good bread')).toHaveAccessibleName('Bake good bread');
  await expect(namedProject(page, 'Bake a sourdough loaf')).toBeVisible();
});

test('edits a practice with no goal and links it to one', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  await open(page);
  await openGoal(page, 'No goal');
  await page.getByRole('button', { name: /^Stretch, / }).click();
  const scope = page.getByRole('dialog', { name: 'Stretch' });
  await expect(scope.getByRole('slider', { name: 'Each session' })).toBeVisible();
  await scope.getByLabel('Goal', { exact: true }).selectOption('Run a 10k');
  // Nothing changes until Save.
  expect((await readRecord(page, 'practice', 'pr1'))?.objective_id).toBeUndefined();
  if (phone) {
    await expectTapTarget(scope.getByRole('button', { name: 'Save' }));
    await expectTapTarget(scope.getByRole('button', { name: 'Cancel' }));
  }
  await scope.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('Saved Stretch.')).toBeVisible();
  // The practice goes to its goal, and focus to the title of the page it left.
  await expect(page.getByRole('button', { name: /^Stretch, / })).toHaveCount(0);
  await expect(page.getByRole('heading', { level: 1, name: 'No goal' })).toBeFocused();
  await openCards(page);
  await expect(goalCard(page, 'Run a 10k')).toHaveAccessibleName('Run a 10k. 1 practice');
  await expect(goalCard(page, 'No goal')).toHaveCount(0);
});

test('builds Mon, Tue and Fri with Friday at 9:30, which reopens as kept, with controls a finger can hit', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await open(page);
  const practice = async () => {
    await openGoal(page, 'No goal');
    await page.getByRole('button', { name: /^Stretch, / }).click();
    return page.getByRole('dialog', { name: 'Stretch' });
  };
  let editor = await practice();
  // Arrow keys move between the radios of each group, as native radios do.
  await editor.getByRole('radio', { name: 'Set days' }).focus();
  await page.keyboard.press('ArrowRight');
  await expect(editor.getByRole('radio', { name: 'Times a week' })).toBeChecked();
  await page.keyboard.press('ArrowLeft');
  await expect(editor.getByRole('radio', { name: 'Set days' })).toBeChecked();
  await editor.getByRole('radio', { name: 'Around a time' }).focus();
  await page.keyboard.press('ArrowRight');
  await expect(editor.getByRole('radio', { name: 'Any time' })).toBeChecked();
  await page.keyboard.press('ArrowLeft');

  const days = editor.getByRole('group', { name: 'Days' });
  await days.getByRole('button', { name: 'Weekdays' }).click();
  for (const day of ['Wednesday', 'Thursday']) await days.getByRole('checkbox', { name: day }).click();
  await editor.getByRole('switch', { name: 'Different time on some days' }).click();
  const rows = editor.getByRole('group', { name: 'Time on each day' });
  await rows.getByLabel('Friday', { exact: true }).fill('09:30');
  await expect(editor.getByText('15m on Mon and Tue around 7am, Fri around 9:30am', { exact: true })).toBeVisible();
  if (phone) {
    for (const width of [390, 320]) {
      await page.setViewportSize({ width, height: 844 });
      const controls = [
        ...(await days.locator('.daychip').all()),
        ...(await days.getByRole('button').all()),
        ...(await editor.locator('.seg').all()),
        editor.locator('.switchrow'),
        rows.getByRole('button', { name: 'Use the usual time, 7 AM, on Friday' }),
      ];
      for (const control of controls) await expectTapTarget(control);
    }
    await page.setViewportSize({ width: 390, height: 844 });
  }
  await editor.screenshot({ path: info.outputPath(`practice-days-${info.project.name}.png`) });
  // Use 7am puts the day back, with focus on its field; the time comes back for Save.
  await rows.getByRole('button', { name: 'Use the usual time, 7 AM, on Friday' }).click();
  await expect(rows.getByLabel('Friday', { exact: true })).toBeFocused();
  await rows.getByLabel('Friday', { exact: true }).fill('09:30');
  await editor.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('Saved Stretch: 15m on Mon and Tue around 7am, Fri around 9:30am.')).toBeVisible();

  // Reopened, it reads as it was saved.
  await page.getByRole('button', { name: /^Stretch/ }).click();
  editor = page.getByRole('dialog', { name: 'Stretch' });
  await expect(editor.getByRole('group', { name: 'Days' }).getByRole('checkbox', { checked: true })).toHaveCount(3);
  await expect(editor.getByRole('switch', { name: 'Different time on some days' })).toBeChecked();
  await expect(editor.getByRole('group', { name: 'Time on each day' }).getByLabel('Friday', { exact: true })).toHaveValue('09:30');
  await editor.getByRole('radio', { name: 'Times a week' }).click();
  await expect(editor.getByText('3 times a week', { exact: true })).toBeVisible();
  await editor.screenshot({ path: info.outputPath(`practice-times-${info.project.name}.png`) });
  await editor.getByRole('button', { name: 'Cancel' }).click();
  expect(errors).toEqual([]);
});
