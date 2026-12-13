import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { openSeeded, readRecord, startPlanningThenUndo, textSize } from './seed';
import type { Seed } from './seed';

// Tags in weekly planning: the tag filter's slot on the Inbox step, Pick tasks and Schedule, which carries from one
// step to the next, the pills on the Inbox's and Pick's rows, and Select all shown adding only what shows.

test.use({ timezoneId: 'America/Chicago' });

const NOW = new Date('2026-11-02T20:00:00Z'); // Monday 2pm in Chicago, with this week not yet planned.

const task = (id: string, fields: Record<string, unknown>): Seed => ({ type: 'task', id, fields });
const records: Seed[] = [
  { type: 'project', id: 'report', fields: { title: 'Write the report', state: 'active', start: '2026-10-01', end: '2026-12-15', weekly_aim: 240 } },
  { type: 'milestone', id: 'm2', fields: { project_id: 'report', title: 'Draft chapters', due: '2026-11-20' } },
  task('t2', { kind: 'project', project_id: 'report', milestone_id: 'm2', title: 'Write chapter one', estimate_min: 240, tags: ['writing'] }),
  { type: 'project', id: 'bread', fields: { title: 'Learn to bake bread', state: 'active', start: '2026-10-15', end: '2027-02-28', weekly_aim: 120 } },
  { type: 'milestone', id: 'm3', fields: { project_id: 'bread', title: 'Shape the first loaf', due: '2026-12-01' } },
  task('b1', { kind: 'project', project_id: 'bread', milestone_id: 'm3', title: 'Bake a test loaf', estimate_min: 180, tags: ['kitchen', 'weekend'] }),
  task('o1', { kind: 'one_off', title: 'Paint the fence', estimate_min: 90, schedule: { type: 'once', from: '2026-11-04' }, tags: ['errands', 'weekend'] }),
  task('o2', { kind: 'one_off', title: 'Fix the gate', estimate_min: 60, schedule: { type: 'once' } }),
  task('i1', { kind: 'inbox', title: 'Book the car service', tags: ['errands', 'calls'] }),
  task('i2', { kind: 'inbox', title: 'Read the article' }),
  task('i3', { kind: 'inbox', title: 'Pick up the dry cleaning', tags: ['errands'] }),
];

const slot = (page: Page) => page.locator('.planning .tagslot, .planflow .tagslot').first();
const inboxRows = (page: Page) => page.locator('.planning .inboxrow');
const pickRows = (page: Page) => page.locator('.plist li.tk');

async function open(page: Page) {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.clock.install({ time: NOW });
  await openSeeded(page, records);
  await startPlanningThenUndo(page);
  await expect(inboxRows(page)).toHaveCount(3);
  return errors;
}

/** Shows only one tag from the slot's picker, after Show all when a tag is chosen. */
async function showOnly(page: Page, phone: boolean, option: string) {
  const showAll = slot(page).getByRole('button', { name: 'Show all' });
  if (await showAll.isVisible()) await showAll.click();
  await slot(page).getByRole('button', { name: /^Tags, showing/ }).click();
  const picker = page.getByRole('dialog', { name: phone ? 'Tags' : 'Show only a tag' });
  await picker.getByRole('option', { name: option }).click();
  if (phone) await picker.getByRole('button', { name: 'Done' }).click();
  else await page.keyboard.press('Escape');
  await expect(picker).toHaveCount(0);
}

/** On to the next step: the step's own button on desktop, the main button in the bottom bar on phone. */
const next = (page: Page, phone: boolean, name: string) =>
  (phone ? page.locator('.flowbot').getByRole('button', { name }) : page.getByRole('button', { name })).click();

test('the filter carries from the Inbox step to Pick tasks and Schedule, and Select all shown adds only what shows', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  const errors = await open(page);
  const car = inboxRows(page).filter({ hasText: 'Book the car service' });
  await expect(car.locator('.tagpill')).toHaveText(['#errands', '#calls']);

  await showOnly(page, phone, '#errands, 2 here');
  await expect(inboxRows(page)).toHaveCount(2);
  await expect(slot(page).getByText('2 of 3', { exact: true })).toBeVisible();
  await expect(car.locator('.tagpill')).toHaveText(['#calls']);
  await expect(page.getByRole('button', { name: 'Process these 2, tagged errands' })).toBeVisible();

  // Pick tasks keeps the filter: only the One off with #errands.
  await next(page, phone, 'Continue to picking tasks');
  await expect(page.getByRole('heading', { name: /^Pick tasks/ })).toBeVisible();
  await expect(pickRows(page)).toHaveCount(1);
  await expect(slot(page).getByText('1 of 4', { exact: true })).toBeVisible();
  await expect(pickRows(page).first()).toContainText('Paint the fence');
  await expect(pickRows(page).first().locator('.tagpill')).toHaveText(['#weekend']);

  await showOnly(page, phone, '#weekend, 2 here');
  await expect(pickRows(page)).toHaveCount(2);
  await expect(page.getByRole('region', { name: 'Write the report' })).toHaveCount(0);
  if (phone) await page.getByRole('button', { name: 'More: change aims, select' }).click();
  await page.getByRole('button', { name: 'Select', exact: true }).click();
  await page.getByRole('button', { name: 'Select all shown (2)' }).click();
  // The fence is in this week already, so Add counts only the loaf.
  await page.getByRole('button', { name: 'Add 1 task to Nov 2 to 8' }).click();
  await expect.poll(async () => !!(await readRecord(page, 'week_pick', 'pick:2026-11-02:b1'))).toBe(true);
  await expect.poll(async () => !!(await readRecord(page, 'week_pick', 'pick:2026-11-02:o1'))).toBe(true);
  expect(await readRecord(page, 'week_pick', 'pick:2026-11-02:t2')).toBeFalsy();

  // Schedule's list holds only the picked tasks with the tag.
  await next(page, phone, 'Continue to scheduling');
  await expect(page.getByText('0 of 2 placed').first()).toBeVisible();
  await expect(slot(page).getByRole('button', { name: 'Tags, showing only #weekend' })).toBeVisible();
  await slot(page).getByRole('button', { name: 'Show all' }).click();
  await expect(slot(page).getByRole('button', { name: 'Tags, showing all' })).toBeVisible();
  expect(errors).toEqual([]);
});

test('planning ahead: the Inbox step shows only #errands, and Process walks those two', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.clock.install({ time: NOW });
  await openSeeded(page, [
    ...records,
    { type: 'settings', id: 'settings', fields: { plan_stretch: { last_planned: '2026-10-01' } } },
    { type: 'objective', id: 'g1', fields: { title: 'Learn to bake bread', state: 'active' } },
  ]);
  // A tab on both layouts: on phone, Plan took Week's place in the tab bar.
  await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'Plan' }).click();
  await page.getByRole('button', { name: 'Plan now' }).click();
  await page.getByRole('navigation', { name: 'Planning steps' }).getByRole('button', { name: /Inbox/ }).click();
  await expect(page.locator('.inboxrow')).toHaveCount(3);
  await expect(page.locator('.inboxrow').filter({ hasText: 'Book the car service' }).locator('.tagpill')).toHaveText(['#errands', '#calls']);
  await showOnly(page, phone, '#errands, 2 here');
  await expect(page.locator('.inboxrow')).toHaveCount(2);
  await (phone ? page.locator('.flowbot') : page).getByRole('button', { name: 'Process these 2, tagged errands' }).click();
  const card = page.getByRole('dialog', { name: 'Process Inbox' });
  await expect(card.getByRole('heading', { name: /Book the car service/, level: 1 })).toBeVisible();
  await expect(card.locator('.pxtop').getByText('1 of 2', { exact: true })).toBeVisible();
  expect(errors).toEqual([]);
});

test('at the largest text size, the slot, the rows and their tags keep to the phone’s width on each step', async ({ page }, info) => {
  test.skip(info.project.name !== 'phone', "the phone's layout");
  await open(page);
  await textSize(page, 53);
  await showOnly(page, true, '#errands, 2 here');
  // What this change draws: the slot, the rows and their pills. The step tabs scroll sideways by design.
  const past = () =>
    page.evaluate(() =>
      [...document.querySelectorAll<HTMLElement>('.planning .tagslot, .planning .tagpill, .planning .inboxrow, .plist li.tk')]
        .filter((el) => el.getBoundingClientRect().right > innerWidth)
        .map((el) => el.textContent),
    );
  expect(await past()).toEqual([]);
  await next(page, true, 'Continue to picking tasks');
  await expect(pickRows(page)).toHaveCount(1);
  await expect(pickRows(page).locator('.tagpill')).toHaveText(['#weekend']);
  expect(await past()).toEqual([]);
});
