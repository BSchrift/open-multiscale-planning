import { expect, test } from './platform';
import type { Locator, Page } from '@playwright/test';
import { arrived, expectTapTarget, go, openSeeded, textSize } from './seed';
import { openBlock } from './today';
import type { Seed } from './seed';

// The task popup's ways out: Delete task with Undo, Cancel dropping changes, and the others (Esc, the close button, a
// tap outside) keeping changes until Save or Cancel.

test.use({ timezoneId: 'America/Chicago' });

const NOW = new Date('2026-11-02T20:00:00Z'); // Monday 2pm

const records: Seed[] = [
  { type: 'objective', id: 'g1', fields: { title: 'Write the quarterly report', state: 'active' } },
  { type: 'project', id: 'p1', fields: { objective_id: 'g1', title: 'Report', state: 'active', start: '2026-10-01', end: '2026-12-15' } },
  { type: 'milestone', id: 'm1', fields: { project_id: 'p1', title: 'Drafts', due: '2026-11-20' } },
  { type: 'task', id: 't1', fields: { kind: 'project', project_id: 'p1', milestone_id: 'm1', title: 'Draft the summary', estimate_min: 120 } },
  { type: 'week_plan', id: 'week:2026-11-02', fields: { week_start: '2026-11-02', finished_at: '2026-11-02T14:00:00Z' } },
  { type: 'time_block', id: 'b1', fields: { task_id: 't1', start: '2026-11-02T22:00:00Z', end: '2026-11-02T23:00:00Z', tz: 'America/Chicago' } },
];

const popupOf = (page: Page, title: string) => page.locator(`.sheet.taskpop[aria-label="${title}"]`);

async function open(page: Page) {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.clock.install({ time: NOW });
  await openSeeded(page, records);
  return errors;
}

async function openProject(page: Page, phone: boolean) {
  await go(page, 'Goals');
  await page.getByRole('button', { name: /^Write the quarterly report/ }).click();
  await page.getByRole('button', { name: /^Report/ }).click();
  if (phone) await expect(page.getByRole('heading', { level: 1, name: 'Report' })).toBeVisible();
}

test('Delete task takes the task and its block off Today, and Undo, which takes focus, puts both back', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  const errors = await open(page);
  // On phone a block still to come is a slider.
  const block = page.getByRole(phone ? 'slider' : 'button', { name: /^Draft the summary, 4pm to 5pm/ });
  await openBlock(page, block, phone);
  const popup = popupOf(page, 'Draft the summary');
  const del = popup.getByRole('button', { name: 'Delete task' });
  if (phone) await expectTapTarget(del);
  await del.click();
  await expect(popup).toHaveCount(0);
  await expect(page.getByText('Deleted Draft the summary.')).toBeVisible();
  await expect(block).toHaveCount(0);
  const undo = page.locator('.toast').getByRole('button', { name: 'Undo' });
  await expect(undo).toBeFocused();
  await undo.click();
  await expect(block).toBeVisible();

  await openProject(page, phone);
  await expect(page.getByRole('button', { name: 'Draft the summary, 2h' })).toBeVisible();
  expect(errors).toEqual([]);
});

test('Cancel drops the popup’s changes, and Esc, the close button or a tap outside keep them until Save', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  const errors = await open(page);
  await openProject(page, phone);
  const row = page.getByRole('button', { name: 'Draft the summary, 2h' });
  const popup = popupOf(page, 'Draft the summary');

  // Unchanged, Esc just closes it. Once open, so Esc isn't pressed before the popup is there to hear it.
  await row.click();
  await expect(popup.getByRole('heading', { name: 'Draft the summary' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(popup).toHaveCount(0);

  await row.click();
  await popup.getByRole('textbox', { name: 'Description' }).fill('Start from the **Q3 numbers**.');
  await page.keyboard.press('Escape');
  const unsaved = popup.getByRole('alert');
  await expect(unsaved).toHaveText("Your changes aren't saved.");
  // Over the buttons, in view wherever the body is scrolled.
  await expect(unsaved).toBeInViewport({ ratio: 1 });
  await expect(popup.getByRole('button', { name: 'Save' })).toBeFocused();
  // A tap outside keeps them too, as does the close button on desktop.
  await page.mouse.click(10, 10);
  await expect(popup).toBeVisible();
  if (!phone) {
    await popup.getByRole('button', { name: 'Close' }).click();
    await expect(unsaved).toBeVisible();
  }
  await expect(popup.getByRole('textbox', { name: 'Description' })).toHaveValue('Start from the **Q3 numbers**.');

  // Cancel drops them, with nothing to undo.
  await popup.getByRole('button', { name: 'Cancel' }).click();
  await expect(popup).toHaveCount(0);
  await expect(page.locator('.toast')).toHaveCount(0);
  await expect(row).toBeVisible();
  await row.click();
  await expect(popup.getByRole('textbox', { name: 'Description' })).toHaveValue('');

  // A name can't be saved blank.
  await popup.getByRole('button', { name: 'Rename Draft the summary' }).click();
  await popup.getByRole('textbox', { name: 'Name' }).fill('  ');
  await popup.getByRole('button', { name: 'Save' }).click();
  await expect(unsaved).toHaveText('Give it a title.');
  await expect(unsaved).toBeInViewport({ ratio: 1 });
  await expect(popup.getByRole('textbox', { name: 'Name' })).toBeFocused();
  await popup.getByRole('textbox', { name: 'Name' }).fill('Draft the executive summary');
  await popup.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('Changed Draft the executive summary.')).toBeVisible();
  expect(errors).toEqual([]);
});

/** Where what a control draws starts: its icon, or its first word. */
const startOf = (control: Locator) =>
  control.evaluate((el) => {
    const range = document.createRange();
    range.selectNodeContents(el);
    return range.getBoundingClientRect().left;
  });

test('the quiet buttons start level with the labels over them, and Add day looks as Add tag does', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  await page.clock.install({ time: NOW });
  await openSeeded(page, [
    ...records,
    { type: 'task', id: 't2', fields: { kind: 'project', project_id: 'p1', milestone_id: 'm1', title: 'Check the totals', estimate_min: 60 } },
    { type: 'week_pick', id: 'pick:2026-11-02:t2', fields: { week_start: '2026-11-02', task_id: 't2', minutes: 60 } },
    { type: 'practice', id: 'pr', fields: { title: 'Piano practice', target_min: 30, per: 'day', state: 'active', preferred_times: [960] } },
  ]);
  const level = async (part: Locator, label: string, names: string[]) => {
    const line = await startOf(part.getByText(label, { exact: true }).first());
    for (const name of names) expect(Math.abs((await startOf(part.getByRole('button', { name, exact: true }).first())) - line), name).toBeLessThanOrEqual(1.5);
  };
  await openProject(page, phone);
  await page.getByRole('button', { name: /^Check the totals/ }).click();
  const task = popupOf(page, 'Check the totals');
  await arrived(task);
  // On phone Choose a time can follow a time on the same line.
  await level(task, 'Belongs to', ['Add day', 'Add tag', ...(phone ? [] : ['Choose a time'])]);
  for (const name of ['Add day', 'Add tag']) await expect(task.getByRole('button', { name })).toHaveCSS('border-top-color', 'rgba(0, 0, 0, 0)');
  await task.getByRole('button', { name: 'Cancel' }).click();

  await go(page, 'Goals');
  await page.getByRole('button', { name: /^Practices with no goal/ }).click();
  await page.getByRole('button', { name: /Piano practice/ }).first().click();
  const practice = popupOf(page, 'Piano practice');
  await arrived(practice);
  await level(practice, 'How often', ['Every day']);
  if (phone) return;
  // The one off form has the same Add day.
  await practice.getByRole('button', { name: 'Cancel' }).click();
  await go(page, 'One offs');
  await level(page.getByRole('main'), 'Title', ['Add day']);
});

test("phone: Time estimate keeps to one line beside No estimate, and at the largest text the popup's icons grow with their words", async ({ page }, info) => {
  test.skip(info.project.name !== 'phone', "the phone's layout and text sizes");
  await page.clock.install({ time: NOW });
  await openSeeded(page, [...records, { type: 'task', id: 'i1', fields: { kind: 'inbox', title: 'Read https://example.com/sleep before bed' } }]);
  await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: /^Inbox/ }).click();
  await page.getByRole('button', { name: /^Read https/ }).first().click();
  const popup = popupOf(page, 'Read https://example.com/sleep before bed');
  await arrived(popup);
  await expect(popup.getByText('No estimate', { exact: true })).toBeVisible();
  const lines = await popup.getByText('Time estimate', { exact: true }).evaluate((el) => {
    const range = document.createRange();
    range.selectNodeContents(el);
    return new Set([...range.getClientRects()].map((r) => Math.round(r.top))).size;
  });
  expect(lines, 'lines the label takes').toBe(1);

  await textSize(page, 53);
  const icons = {
    'the pencil': popup.getByRole('button', { name: /^Rename / }).locator('svg'),
    "Mark done's check": popup.getByRole('button', { name: 'Mark done' }).locator('svg'),
    "the link offer's link": popup.locator('.linkoffer > svg'),
    "the link offer's dismiss": popup.getByRole('button', { name: /^Don't offer / }).locator('svg'),
    "Add link's link": popup.getByRole('button', { name: 'Add link', exact: true }).locator('svg'),
  };
  for (const [what, icon] of Object.entries(icons)) {
    const { width, words } = await icon.evaluate((el) => ({ width: el.getBoundingClientRect().width, words: parseFloat(getComputedStyle(el).fontSize) }));
    expect(words, `${what}'s words`).toBeGreaterThan(40);
    expect(width, what).toBeCloseTo(words, 0);
  }
  // Its box grows with it, so the whole icon is the target.
  await expectTapTarget(popup.getByRole('button', { name: /^Don't offer / }));
});
