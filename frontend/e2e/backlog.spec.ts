// Goal backlogs: a goal's tasks that aren't part of a project, on Goals, at desktop and phone sizes.

import { chooseFromMenu, expect, menuShown, onMac, test } from './platform';
import type { Page } from '@playwright/test';
import { expectTapTarget, openSeeded, readRecord, taskRow, textSize, touchDrag } from './seed';
import type { Seed } from './seed';

test.use({ timezoneId: 'America/Chicago' });

const NOW = new Date('2026-11-02T20:00:00Z'); // Monday 2pm
const SHOTS = process.env.E2E_SHOTS;

const records: Seed[] = [
  { type: 'objective', id: 'g1', fields: { title: 'Learn to bake bread', state: 'active' } },
  { type: 'objective', id: 'g2', fields: { title: 'Run a 10k', state: 'active' } },
  { type: 'project', id: 'p1', fields: { objective_id: 'g1', title: 'Rye bread', state: 'active', start: '2026-10-01', end: '2026-12-15' } },
  { type: 'task', id: 't1', fields: { kind: 'project', project_id: 'p1', title: 'Feed the starter', estimate_min: 30 } },
  { type: 'project', id: 'backlog:g1', fields: { objective_id: 'g1', title: 'Learn to bake bread, No project', state: 'active', start: '2026-10-01', end: '2027-03-31' } },
  { type: 'task', id: 'b1', fields: { kind: 'project', project_id: 'backlog:g1', milestone_id: null, title: 'Ask Sam for his focaccia recipe', estimate_min: 20, order: 1 } },
  { type: 'task', id: 'b2', fields: { kind: 'project', project_id: 'backlog:g1', milestone_id: null, title: 'Watch a shaping video', estimate_min: 60, order: 2 } },
];

async function openBacklog(page: Page, phone: boolean) {
  await page.clock.install({ time: NOW });
  await openSeeded(page, records);
  await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'Goals' }).click();
  await page.getByRole('button', { name: /^Learn to bake bread/ }).click();
  const row = page.getByRole('button', { name: 'No project, 2 tasks, 1h 20m' });
  if (phone) await expectTapTarget(row);
  await row.click();
  if (phone) await expect(page.getByRole('heading', { level: 1, name: 'Learn to bake bread No project' })).toBeFocused();
  else await expect(row).toHaveAttribute('aria-expanded', 'true');
}

const ticks = (page: Page) => page.getByRole('group', { name: 'Tasks in Learn to bake bread, No project' }).getByRole('checkbox');

test('a goal backlog on Goals: add a task, tick one done and drag one to a new place, each undone', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await openBacklog(page, phone);
  // The list's head has its count, beside Select.
  await expect(page.locator('.backlogbar').getByText('2 tasks, 1h 20m')).toBeVisible();
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/goals-backlog-${info.project.name}.png` });

  // Add task: no milestone, Add closes, with Undo.
  const add = page.getByRole('button', { name: 'Add task to Learn to bake bread, No project' });
  if (phone) await expectTapTarget(add);
  await add.click();
  const editor = page.getByRole('dialog', { name: 'Add task to Learn to bake bread, No project' });
  await expect(editor.getByRole('combobox', { name: 'Milestone' })).toHaveCount(0);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/goals-backlog-add-${info.project.name}.png` });
  await editor.getByRole('combobox', { name: 'Title' }).fill('Order rye flour');
  await editor.getByRole('button', { name: 'Add' }).click();
  await expect(page.getByText('Added Order rye flour to Learn to bake bread, No project.')).toBeVisible();
  await expect(editor).toHaveCount(0);
  await expect(ticks(page).last()).toHaveAccessibleName('Order rye flour done');
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(ticks(page)).toHaveCount(2);

  // Tick one done, with Undo.
  // Clicked, not checked: the row leaves as it's ticked, so a check would find the next one.
  await page.getByRole('checkbox', { name: 'Ask Sam for his focaccia recipe done' }).click();
  await expect(page.getByText('Marked Ask Sam for his focaccia recipe done.')).toBeVisible();
  await expect(ticks(page)).toHaveCount(1);
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(ticks(page)).toHaveCount(2);

  // Drag the second above the first: by its handle on desktop, by holding the row on phone.
  const first = page.getByRole('button', { name: 'Ask Sam for his focaccia recipe', exact: true });
  const second = page.getByRole('button', { name: 'Watch a shaping video', exact: true });
  const target = (await first.boundingBox())!;
  if (phone) {
    await touchDrag(page, second, { x: target.x + target.width / 2, y: target.y + target.height / 2 });
  } else {
    const handle = (await page.getByRole('button', { name: 'Reorder Watch a shaping video, 2 of 2' }).boundingBox())!;
    await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
    await page.mouse.down();
    await page.waitForTimeout(50);
    for (let i = 1; i <= 4; i++) await page.mouse.move(handle.x, handle.y + ((target.y + target.height / 2 - handle.y) * i) / 4);
    await page.mouse.up();
  }
  await expect(page.getByText('Moved Watch a shaping video to 1 of 2.')).toBeVisible();
  await expect(ticks(page).first()).toHaveAccessibleName('Watch a shaping video done');
  expect(Number((await readRecord(page, 'task', 'b2'))?.order)).toBeLessThan(1);
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(ticks(page).first()).toHaveAccessibleName('Ask Sam for his focaccia recipe done');

  if (phone) {
    for (const width of [390, 320]) {
      await page.setViewportSize({ width, height: 844 });
      await expectTapTarget(ticks(page).first().locator('xpath=ancestor::label'));
      await expectTapTarget(page.getByRole('button', { name: 'Reorder Ask Sam for his focaccia recipe, 1 of 2' }));
      await expectTapTarget(add);
    }
  }
  expect(errors).toEqual([]);
});

test('a goal backlog moves with the keyboard alone', async ({ page }, info) => {
  test.skip(info.project.name === 'phone', 'Keyboard reordering is a desktop path; phone uses the hold.');
  await openBacklog(page, false);
  const handle = page.getByRole('button', { name: 'Reorder Watch a shaping video, 2 of 2' });
  await handle.focus();
  await page.keyboard.press('ArrowUp');
  await expect(page.getByText('Moved Watch a shaping video to 1 of 2.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Reorder Watch a shaping video, 1 of 2' })).toBeFocused();
});

// A drag needs a steady hand, and on phone there's no arrow key, so a press on the handle does it too.
test('a press on a handle offers Move up and Move down', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  await openBacklog(page, phone);
  const handle = page.getByRole('button', { name: 'Reorder Watch a shaping video, 2 of 2' });
  if (phone) await expectTapTarget(handle);
  // The Mac app draws it as macOS's own menu, with its capitals.
  await chooseFromMenu(page, 'Move Up');
  await (phone ? handle.tap() : handle.click());
  if (onMac) await expect.poll(() => menuShown(page)).toEqual(['Move Up']);
  else {
    const menu = page.getByRole('menu', { name: 'Watch a shaping video' });
    await expect(menu.getByRole('menuitem')).toHaveText(['Move up']);
    await menu.getByRole('menuitem', { name: 'Move up' }).click();
  }
  await expect(page.getByText('Moved Watch a shaping video to 1 of 2.')).toBeVisible();
  await expect(ticks(page).first()).toHaveAccessibleName('Watch a shaping video done');
  await expect(page.getByRole('button', { name: 'Reorder Watch a shaping video, 1 of 2' })).toBeFocused();
});

// The fill a drawn tick shows on goes with forced colours, as Windows' contrast themes have, so the system draws both.
test('with forced colours, the check circle and the checkbox are the system’s own', async ({ page }, info) => {
  test.skip(info.project.name === 'phone', "WebKit doesn't draw forced colours.");
  await page.emulateMedia({ forcedColors: 'active' });
  await openBacklog(page, false);
  await expect(ticks(page).first()).toHaveCSS('appearance', 'auto');
  await page.getByRole('button', { name: /^Select tasks in/ }).click();
  await expect(page.getByRole('checkbox', { name: 'Select Watch a shaping video' })).toHaveCSS('appearance', 'auto');
});

// The whole of the row but its circle and its handle opens the task, not the letters of its name alone.
test("a press on a row's time opens its task, as one on its name does", async ({ page }, info) => {
  await openBacklog(page, info.project.name === 'phone');
  const name = taskRow(page, 'Watch a shaping video').getByRole('button', { name: 'Watch a shaping video', exact: true });
  // As far across as the time is, at the end of the row's words: Playwright presses there once the row has stopped moving,
  // and only if the press is the button's.
  const across = await name.evaluate((el) => el.parentElement!.getBoundingClientRect().width);
  await name.click({ position: { x: across - 8, y: 12 } });
  await expect(page.getByRole('dialog', { name: 'Watch a shaping video' })).toBeVisible();
});

/** Review screens of what's on screen, light and dark, and on phone at the largest text size too. */
async function shots(page: Page, name: string, phone: boolean) {
  if (!SHOTS) return;
  for (const body of phone ? [17, 53] : [17]) {
    if (body !== 17) await textSize(page, body);
    for (const scheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme: scheme });
      await page.screenshot({ path: `${SHOTS}/${name}-${phone ? 'phone' : 'desktop'}-${scheme}${body === 17 ? '' : '-largest-text'}.png` });
    }
  }
  if (phone) await textSize(page, 17);
  await page.emulateMedia({ colorScheme: 'light' });
}

test('make a project from backlog tasks: select them, name it, and Undo puts them back', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  await openBacklog(page, phone);
  const toggle = page.getByRole('button', { name: 'Select tasks in Learn to bake bread, No project' });
  if (phone) await expectTapTarget(toggle);
  await toggle.click();
  const ask = page.getByRole('checkbox', { name: 'Select Ask Sam for his focaccia recipe' });
  const watch = page.getByRole('checkbox', { name: 'Select Watch a shaping video' });
  await ask.check();
  await watch.check();
  await expect(page.getByText('2 selected')).toBeVisible();
  const make = page.getByRole('button', { name: 'Make a project' });
  if (phone) for (const target of [make, page.getByRole('button', { name: 'Select all' }), page.getByRole('button', { name: 'Cancel', exact: true })]) await expectTapTarget(target);
  if (phone) {
    // At the largest text size the bar wraps, so Cancel stays on screen.
    await textSize(page, 53);
    const cancel = await page.getByRole('button', { name: 'Cancel', exact: true }).boundingBox();
    expect(cancel!.x + cancel!.width).toBeLessThanOrEqual(page.viewportSize()!.width);
    await textSize(page, 17);
  }
  await shots(page, 'select', phone);
  await make.click();
  const form = page.getByRole('form', { name: 'New project from 2 tasks' });
  await form.getByRole('textbox', { name: 'Name' }).fill('Focaccia');
  await shots(page, 'make-project', phone);
  await form.getByRole('button', { name: 'Make project' }).click();
  await expect(page.locator('.toast')).toContainText('Made Focaccia with 2 tasks.');
  await shots(page, 'made', phone);
  const moved = await readRecord(page, 'task', 'b1');
  expect(moved?.project_id).not.toBe('backlog:g1');
  expect(await readRecord(page, 'project', String(moved!.project_id))).toMatchObject({ title: 'Focaccia', objective_id: 'g1', state: 'active' });
  expect((await readRecord(page, 'task', 'b2'))?.project_id).toBe(moved!.project_id);

  await page.locator('.toast').getByRole('button', { name: 'Undo' }).click();
  await expect.poll(async () => (await readRecord(page, 'task', 'b1'))?.project_id).toBe('backlog:g1');
  await expect(ticks(page)).toHaveCount(2);
});

test('Move to and Delete in Select: each takes the ticked tasks in one change, with one Undo', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  await openBacklog(page, phone);
  const toggle = page.getByRole('button', { name: 'Select tasks in Learn to bake bread, No project' });
  await toggle.click();
  await page.getByRole('checkbox', { name: 'Select Watch a shaping video' }).check();
  const move = page.getByRole('button', { name: 'Move to…' });
  const remove = page.getByRole('button', { name: 'Delete…' });
  if (phone) for (const target of [move, remove]) await expectTapTarget(target);
  await move.click();
  const rye = page.getByRole('menu', { name: 'Move to' }).getByRole('menuitem', { name: 'Rye bread' });
  await expect(rye).toBeFocused();
  await shots(page, 'move-to', phone);
  await rye.click();
  await expect(page.locator('.toast')).toContainText('Moved 1 task to Rye bread.');
  expect(await readRecord(page, 'task', 'b2')).toMatchObject({ project_id: 'p1', milestone_id: null });
  await page.locator('.toast').getByRole('button', { name: 'Undo' }).click();
  await expect.poll(async () => (await readRecord(page, 'task', 'b2'))?.project_id).toBe('backlog:g1');
  // The database has it back before the list is read again, and Select all takes only the rows drawn.
  await expect(ticks(page)).toHaveCount(2);

  await toggle.click();
  await page.getByRole('button', { name: 'Select all' }).click();
  await remove.click();
  const asked = page.getByRole('alert').filter({ hasText: 'Delete 2 tasks?' });
  await expect(asked.getByRole('button', { name: 'Cancel' })).toBeFocused();
  if (phone) for (const target of [asked.getByRole('button', { name: 'Yes, delete' }), asked.getByRole('button', { name: 'Cancel' })]) await expectTapTarget(target);
  await shots(page, 'delete', phone);
  await asked.getByRole('button', { name: 'Yes, delete' }).click();
  await expect(page.locator('.toast')).toContainText('Deleted 2 tasks.');
  expect((await readRecord(page, 'task', 'b1'))?.deleted_at).toBeTruthy();
  await page.locator('.toast').getByRole('button', { name: 'Undo' }).click();
  await expect(ticks(page)).toHaveCount(2);
});
