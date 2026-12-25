import { expect, test } from './platform';
import type { Locator, Page, TestInfo } from '@playwright/test';
import { belongsTo, expectNoSideways, expectTapTarget, openSeeded, pane } from './seed';
import { openBlock } from './today';
import type { Seed } from './seed';

// The task popup is the same wherever a task opens: from a list it can Start now, Mark done and Schedule…, and set its
// dates; from a block on a calendar the block's own section takes the actions' place. Each action saves at once with
// Undo; dates save with the rest of the popup.

test.use({ timezoneId: 'America/Chicago' });

const NOW = new Date('2026-11-02T20:00:00Z'); // Monday 2pm

const records: Seed[] = [
  { type: 'objective', id: 'g1', fields: { title: 'Write the quarterly report', state: 'active' } },
  { type: 'project', id: 'p1', fields: { objective_id: 'g1', title: 'Report', state: 'active', start: '2026-10-01', end: '2026-12-15' } },
  { type: 'milestone', id: 'm1', fields: { project_id: 'p1', title: 'Drafts', due: '2026-11-20' } },
  { type: 'task', id: 't1', fields: { kind: 'project', project_id: 'p1', milestone_id: 'm1', title: 'Draft the summary', estimate_min: 120 } },
  { type: 'task', id: 'o1', fields: { kind: 'one_off', title: 'Return the drill', estimate_min: 30, schedule: { type: 'once', from: '2026-11-07' }, next_due: '2026-11-07' } },
  { type: 'task', id: 'i1', fields: { kind: 'inbox', title: 'Call the bank' } },
  { type: 'task', id: 'o2', fields: { kind: 'one_off', title: 'Put the bins out', schedule: { type: 'recurring', every: 1, unit: 'week', anchor: '2026-11-02' }, next_due: '2026-11-02' } },
  { type: 'week_plan', id: 'week:2026-11-02', fields: { week_start: '2026-11-02', finished_at: '2026-11-02T14:00:00Z' } },
  { type: 'time_block', id: 'b1', fields: { task_id: 't1', start: '2026-11-02T22:00:00Z', end: '2026-11-02T23:00:00Z', tz: 'America/Chicago' } },
];

const popupOf = (page: Page, title: string) => page.locator(`.sheet.taskpop[aria-label="${title}"]`);
const toast = (page: Page) => page.locator('.toast');

async function open(page: Page, seed = records) {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.clock.install({ time: NOW });
  await openSeeded(page, seed);
  return errors;
}

async function openOneOffs(page: Page, phone: boolean) {
  const nav = page.getByRole('navigation', { name: 'Main' });
  if (phone) {
    await nav.getByRole('button', { name: 'More' }).click();
    await page.getByRole('button', { name: /^One offs/ }).click();
  } else {
    await nav.getByRole('button', { name: 'One offs' }).click();
  }
  await expect(pane(page, 'One offs').getByRole('heading', { name: 'One offs', level: 1 })).toBeVisible();
}

/** Once the popup, or a menu over it, has finished sliding in, light then dark. */
async function shoot(page: Page, target: Locator, path: (theme: string) => string) {
  await target.evaluate((e) => Promise.all(e.getAnimations({ subtree: true }).map((a) => a.finished.catch(() => {}))));
  await page.screenshot({ path: path('light') });
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.screenshot({ path: path('dark') });
  await page.emulateMedia({ colorScheme: 'light' });
}

/** Return the drill, opened from One offs. */
async function openFromList(page: Page, info: TestInfo, seed = records) {
  const phone = info.project.name === 'phone';
  const shot = (name: string) => (theme: string) => info.outputPath(`task-popup-${name}-${info.project.name}-${theme}.png`);
  const errors = await open(page, seed);
  await openOneOffs(page, phone);
  await pane(page, 'One offs').getByRole('button', { name: 'Return the drill', exact: true }).click();
  const popup = popupOf(page, 'Return the drill');
  return { phone, shot, errors, popup, actions: popup.getByRole('region', { name: 'Actions' }) };
}

test('from a list: it has every action, and dates save with the popup', async ({ page }, info) => {
  const { phone, shot, errors, popup, actions } = await openFromList(page, info);
  for (const name of ['Start now', 'Mark done', 'Later', 'Schedule…']) {
    const action = actions.getByRole('button', { name, exact: true });
    await expect(action).toBeVisible();
    if (phone) await expectTapTarget(action);
  }
  await shoot(page, popup, shot('list'));

  // A date range, with the rules One offs uses, saved with the rest of the popup and its Undo.
  await expect(popup.getByLabel('Repeats')).toHaveValue('once');
  await popup.getByLabel('Day', { exact: true }).fill('2026-11-04');
  await popup.getByRole('button', { name: 'Add end date', exact: true }).click();
  await popup.getByLabel('End date').fill('2026-11-06');
  await shoot(page, popup, shot('dates'));
  await popup.getByRole('button', { name: 'Save' }).click();
  await expect(popup).toHaveCount(0);
  await expect(toast(page).getByText('Saved Return the drill.')).toBeVisible();
  await expect(pane(page, 'One offs').getByText(/^Nov 4 to Nov 6/)).toBeVisible();
  expect(errors).toEqual([]);
});

test('from a list: Mark done and Start now save at once with Undo', async ({ page }, info) => {
  const { phone, shot, errors, actions } = await openFromList(page, info);
  // Mark done stays in the popup, as a block's does, with Undo or Unmark done putting the task back.
  await actions.getByRole('button', { name: 'Mark done', exact: true }).click();
  await expect(toast(page).getByText('Return the drill done')).toBeVisible();
  await expect(actions.getByRole('button')).toHaveText(['Unmark done']);
  await shoot(page, toast(page), shot('marked-done'));
  await toast(page).getByRole('button', { name: 'Undo' }).click();
  await expect(actions.getByRole('button', { name: 'Mark done', exact: true })).toBeVisible();
  await actions.getByRole('button', { name: 'Mark done', exact: true }).click();
  const unmark = actions.getByRole('button', { name: 'Unmark done' });
  if (phone) await expectTapTarget(unmark);
  await unmark.click();
  await expect(toast(page).getByText('Unmarked Return the drill')).toBeVisible();
  await expect(actions.getByRole('button', { name: 'Mark done', exact: true })).toBeVisible();

  // Start now puts it on the clock from now; counting, it needs no other start.
  await actions.getByRole('button', { name: 'Start now' }).click();
  await expect(toast(page).getByText('Started Return the drill.')).toBeVisible();
  await expect(actions.getByRole('button', { name: 'Start now' })).toHaveCount(0);
  await shoot(page, toast(page), shot('started'));
  await toast(page).getByRole('button', { name: 'Undo' }).click();
  await expect(actions.getByRole('button', { name: 'Start now' })).toBeVisible();
  expect(errors).toEqual([]);
});

test('from a list: Schedule… offers times on its days, with Undo, and a time chosen by hand', async ({ page }, info) => {
  const dated = records.map((r) =>
    r.id === 'o1' ? { ...r, fields: { ...r.fields, schedule: { type: 'once', from: '2026-11-04', to: '2026-11-06' }, next_due: '2026-11-04' } } : r,
  );
  const { phone, shot, errors, popup, actions } = await openFromList(page, info, dated);
  // Schedule… offers Unscheduled's times for it this week, none before its date, then Choose a time….
  await actions.getByRole('button', { name: 'Schedule…' }).click();
  const menu = page.getByRole('menu', { name: 'Schedule' });
  await expect(menu.getByRole('menuitem', { name: 'Choose a time…' })).toBeVisible();
  const first = menu.getByRole('menuitem').first();
  if (phone) await expectTapTarget(first);
  await shoot(page, menu, shot('schedule'));
  const when = (await first.textContent())!;
  await first.click();
  await expect(toast(page).getByText(/^Placed Return the drill, /)).toBeVisible();
  await shoot(page, toast(page), shot('placed'));
  expect(when).toMatch(/^Wed Nov 4|^Thu Nov 5|^Fri Nov 6/);
  await toast(page).getByRole('button', { name: 'Undo' }).click();
  await expect(toast(page)).toHaveCount(0);

  // Choose a time… opens Week to place it by hand: on phone, Today, which draws the week, its strip named so.
  await actions.getByRole('button', { name: 'Schedule…' }).click();
  await menu.getByRole('menuitem', { name: 'Choose a time…' }).click();
  await expect(popup).toHaveCount(0);
  await expect(phone ? page.getByText(/^Placing Return the drill, /) : page.getByRole('group', { name: 'Placing Return the drill' })).toBeVisible();
  expect(errors).toEqual([]);
});

test('from Inbox: Process and Mark done, and a day, which it keeps as Belongs to gives it a home', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  const errors = await open(page);
  // Inbox carries its count.
  await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: /^Inbox/ }).click();
  await pane(page, 'Inbox').getByRole('button', { name: 'Call the bank', exact: true }).click();
  const popup = popupOf(page, 'Call the bank');
  const actions = popup.getByRole('region', { name: 'Actions' });
  await expect(actions.getByRole('button')).toHaveText(['Process', 'Mark done']);
  await popup.getByRole('button', { name: 'Add day' }).click();
  await popup.getByLabel('Day', { exact: true }).fill('2026-11-05');
  await shoot(page, popup, (theme) => info.outputPath(`task-popup-inbox-${info.project.name}-${theme}.png`));
  await belongsTo(page, popup, 'One offs');
  await expect(popup.getByLabel('Day', { exact: true })).toHaveValue('2026-11-05');
  await popup.getByRole('button', { name: 'Save' }).click();
  await expect(toast(page).getByText('Moved Call the bank to One offs.')).toBeVisible();
  await expect(pane(page, 'Inbox').getByRole('button', { name: 'Call the bank', exact: true })).toHaveCount(0);
  if (phone) await expect(popup).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("from a block on Today: the block's section takes the actions' place, and Mark done there finishes the task with Undo", async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  const errors = await open(page);
  // On phone a block still to come is a slider.
  const block = page.getByRole(phone ? 'slider' : 'button', { name: /^Draft the summary, 4pm to 5pm/ });
  await block.scrollIntoViewIfNeeded();
  await openBlock(page, block, phone);
  const popup = popupOf(page, 'Draft the summary');
  const section = popup.getByRole('region', { name: 'Time block' });
  await expect(section.getByRole('button')).toHaveText(['Start now', 'Mark done', 'Move…', 'Remove from calendar']);
  await expect(popup.getByRole('region', { name: 'Actions' })).toHaveCount(0);
  // The same fields below it as from a list, a project's task with no day yet and no repeat.
  await expect(popup.getByRole('button', { name: 'Add day' })).toBeVisible();
  await expect(popup.getByLabel('Repeats')).toHaveCount(0);
  await shoot(page, popup, (theme) => info.outputPath(`task-popup-block-${info.project.name}-${theme}.png`));
  const done = section.getByRole('button', { name: 'Mark done', exact: true });
  if (phone) await expectTapTarget(done);
  await done.click();
  await expect(toast(page).getByText('Marked Draft the summary done. Its 4pm block came off the calendar, so that time is free.')).toBeVisible();
  await expect(block).toHaveCount(0);
  // Unmarked from the popup, its time comes back as Undo gives it back.
  await popup.getByRole('button', { name: 'Unmark done' }).click();
  await expect(toast(page).getByText('Unmarked Draft the summary')).toBeVisible();
  await expect(block).toBeVisible();
  await toast(page).getByRole('button', { name: 'Undo' }).click();
  await expect(block).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("phone: no popup scrolls sideways, whatever its fields, from a list or a block", async ({ page }, info) => {
  test.skip(info.project.name !== 'phone', 'The sheet is a phone matter');
  const errors = await open(page);
  // From a block on Today: a project's task, with its date field.
  const block = page.getByRole('slider', { name: /^Draft the summary, 4pm to 5pm/ });
  await block.scrollIntoViewIfNeeded();
  // On phone a tap selects a block, and a second opens it.
  await openBlock(page, block, true);
  let popup = popupOf(page, 'Draft the summary');
  await expectNoSideways(popup);
  await popup.getByRole('button', { name: 'Cancel' }).tap();
  await expect(popup).toHaveCount(0);

  // A one off with a date, then a range; one that repeats weekly; and an Inbox item.
  await openOneOffs(page, true);
  await pane(page, 'One offs').getByRole('button', { name: 'Return the drill', exact: true }).tap();
  popup = popupOf(page, 'Return the drill');
  await expectNoSideways(popup);
  await popup.getByRole('button', { name: 'Add end date', exact: true }).tap();
  await expectNoSideways(popup);
  await popup.getByRole('button', { name: 'Cancel' }).tap();
  await pane(page, 'One offs').getByRole('button', { name: 'Put the bins out', exact: true }).tap();
  popup = popupOf(page, 'Put the bins out');
  await expect(popup.getByLabel('How often')).toBeVisible();
  await expectNoSideways(popup);
  await popup.getByRole('button', { name: 'Cancel' }).tap();
  await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: /^Inbox/ }).tap();
  await pane(page, 'Inbox').getByRole('button', { name: 'Call the bank', exact: true }).tap();
  await expectNoSideways(popupOf(page, 'Call the bank'));
  expect(errors).toEqual([]);
});
