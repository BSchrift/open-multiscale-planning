import { expect, test } from './platform';
import type { Locator, Page } from '@playwright/test';
import { openGoal, openSeeded, pane, projectRow, readRecord, screenStill, textSize } from './seed';
import type { Seed } from './seed';

// Tags in One offs, Done tasks, Done and a project: pills on the rows, and the tag filter's slot, which carries from one
// screen to the next, showing only what has the chosen tag; on Done the totals add up only that, and Add something you
// did starts with the tag. On phone, a project's page has the slot; its goal never does.

test.use({ timezoneId: 'America/Chicago' });

const NOW = new Date('2026-11-12T23:40:00Z'); // Thursday 5:40pm in Chicago.
const at = (time: string) => new Date(`2026-11-12T${time}:00-06:00`).toISOString();

const task = (id: string, fields: Record<string, unknown>): Seed => ({ type: 'task', id, fields });
const records: Seed[] = [
  task('gate', { kind: 'one_off', title: 'Mend the gate', schedule: { type: 'once', from: '2026-11-14' }, next_due: '2026-11-14', estimate_min: 60, tags: ['home', 'weekend'] }),
  task('shed', { kind: 'one_off', title: 'Tidy the shed', schedule: { type: 'once' }, tags: ['home'] }),
  task('drill', { kind: 'one_off', title: 'Return the drill', schedule: { type: 'once' }, tags: ['errands'] }),
  task('books', { kind: 'one_off', title: 'Return the library books', schedule: { type: 'once' }, done_at: '2026-11-03T15:00:00Z', tags: ['errands', 'town'] }),
  { type: 'task_completion', id: 'books-done', fields: { task_id: 'books', done_at: '2026-11-03T15:00:00Z', previous_next: null } },
  task('article', { kind: 'one_off', title: 'Read the article', schedule: { type: 'once' }, done_at: '2026-11-04T15:00:00Z' }),
  { type: 'task_completion', id: 'article-done', fields: { task_id: 'article', done_at: '2026-11-04T15:00:00Z', previous_next: null } },
  // Today's Done: a project task with an hour's block, and a one off.
  { type: 'objective', id: 'g1', fields: { title: 'Learn to bake bread', state: 'active' } },
  { type: 'project', id: 'p1', fields: { objective_id: 'g1', title: 'Rye bread', state: 'active', start: '2026-10-01', end: '2027-06-30' } },
  task('starter', { kind: 'project', project_id: 'p1', title: 'Feed the starter', estimate_min: 60, done_at: at('10:00'), tags: ['kitchen'] }),
  { type: 'time_block', id: 'b-starter', fields: { task_id: 'starter', start: at('09:00'), end: at('10:00'), tz: 'America/Chicago' } },
  { type: 'block_outcome', id: 'outcome:b-starter', fields: { result: 'done', answered_at: at('10:00') } },
  task('flour', { kind: 'project', project_id: 'p1', title: 'Buy rye flour', estimate_min: 30, tags: ['errands', 'kitchen'] }),
  task('hydration', { kind: 'project', project_id: 'p1', title: 'Read about hydration', estimate_min: 30 }),
  task('water', { kind: 'one_off', title: 'Pay the water bill', schedule: { type: 'once' }, done_at: at('13:30'), tags: ['errands'] }),
  { type: 'task_completion', id: 'water-done', fields: { task_id: 'water', done_at: at('13:30'), previous_next: null } },
];

const slot = (page: Page, label: string) => pane(page, label).locator('.tagslot');

async function open(page: Page) {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.clock.install({ time: NOW });
  await openSeeded(page, records);
  return errors;
}

/** A screen from the sidebar on desktop, or from More on phone. */
async function go(page: Page, phone: boolean, label: 'One offs' | 'Done') {
  const nav = page.getByRole('navigation', { name: 'Main' });
  if (phone) {
    await nav.getByRole('button', { name: 'More' }).click();
    await page.getByRole('button', { name: new RegExp(`^${label}`) }).click();
  } else {
    await nav.getByRole('button', { name: label, exact: true }).click();
  }
  await expect(pane(page, label)).toBeVisible();
  await screenStill(page);
}

/** Shows only one tag from the slot's picker, after Show all when a tag is chosen. */
async function showOnly(page: Page, phone: boolean, label: string, option: string) {
  const showAll = slot(page, label).getByRole('button', { name: 'Show all' });
  if (await showAll.isVisible()) await showAll.click();
  await slot(page, label).getByRole('button', { name: /^Filter by tag, showing/ }).click();
  const picker = page.getByRole('dialog', { name: phone ? 'Tags' : 'Show only a tag' });
  await picker.getByRole('option', { name: option }).click();
  if (phone) await picker.getByRole('button', { name: 'Close' }).click();
  else await page.keyboard.press('Escape');
  await expect(picker).toHaveCount(0);
}

test('One offs and Done tasks show only #errands, Done adds up only it, and Add something you did starts with it', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  const errors = await open(page);
  await go(page, phone, 'One offs');
  const oneOffs = pane(page, 'One offs');
  const rows = oneOffs.locator('.oneoffs > section > .card .taskline');
  await expect(rows).toHaveCount(3);
  await expect(rows.filter({ hasText: 'Mend the gate' }).locator('.tagpill')).toHaveText(['#home', '#weekend']);

  // Pay the water bill, ticked today, waits behind Show completed, and counts.
  await showOnly(page, phone, 'One offs', '#errands, 2 here');
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText('Return the drill');
  await expect(slot(page, 'One offs').getByText('2 of 4', { exact: true })).toBeVisible();
  await oneOffs.getByRole('button', { name: 'Done tasks' }).click();
  const finished = oneOffs.getByRole('region', { name: 'Done tasks' });
  await expect(finished.getByText('2 done')).toBeVisible();
  await expect(finished.locator('.taskline').filter({ hasText: 'Return the library books' }).locator('.tagpill')).toHaveText(['#town']);

  // Done keeps the filter: only the one off with #errands, and its totals.
  await go(page, phone, 'Done');
  const done = pane(page, 'Done');
  await expect(done.getByRole('heading', { name: 'Thursday, Nov 12' })).toBeVisible();
  await expect(done.getByRole('region', { name: 'Totals' })).toHaveText('1 done');
  await expect(done.getByRole('region', { name: 'Done' }).getByRole('listitem')).toHaveCount(1);
  await showOnly(page, phone, 'Done', '#kitchen, 1 here');
  await expect(done.getByRole('region', { name: 'Totals' })).toHaveText(/^1 done · 1h worked/);
  await done.getByRole('button', { name: 'Add something you did' }).click();
  const form = done.getByRole('form', { name: 'Add something you did' });
  await expect(form.locator('.tagpill')).toHaveText(['#kitchen']);
  await form.getByRole('textbox', { name: 'What you did' }).fill('Fed the starter again');
  await form.getByRole('textbox', { name: 'What you did' }).press('Enter');
  await expect(done.getByRole('region', { name: 'Done' }).getByRole('listitem')).toHaveCount(2);
  await expect(done.getByRole('region', { name: 'Totals' })).toHaveText(/^2 done/);
  expect(errors).toEqual([]);
});

test('on phone, One offs has Filter on Add one off’s line, its right edge on the list’s, with a tag chosen too', async ({ page }, info) => {
  test.skip(info.project.name !== 'phone', 'a computer has it beside the title');
  await open(page);
  await go(page, true, 'One offs');
  const oneOffs = pane(page, 'One offs');
  const add = oneOffs.getByRole('button', { name: 'Add one off' });
  const lined = async () => {
    const box = async (l: Locator) => (await l.boundingBox())!;
    const [a, f, list] = [await box(add), await box(oneOffs.getByRole('button', { name: /^Filter by tag, showing/ })), await box(oneOffs.locator('.card').first())];
    expect(Math.round(f.y)).toBe(Math.round(a.y));
    expect(Math.round(f.x + f.width)).toBe(Math.round(list.x + list.width));
  };
  await lined();
  await showOnly(page, true, 'One offs', '#errands');
  await lined();
});

test('a project shows its tasks’ tags; on phone its page has the slot, and its goal never does', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  const errors = await open(page);
  await openGoal(page, 'Learn to bake bread');
  await expect(pane(page, 'Plan').locator('.tagslot')).toHaveCount(0);
  await projectRow(page, 'Rye bread').click();
  const flour = page.locator('.taskline').filter({ hasText: 'Buy rye flour' });
  await expect(flour.locator('.tagpill')).toHaveText(['#errands', '#kitchen']);
  if (!phone) {
    await expect(pane(page, 'Plan').locator('.tagslot')).toHaveCount(0);
  } else {
    await expect(page.getByRole('heading', { level: 1, name: 'Rye bread' })).toBeVisible();
    await showOnly(page, phone, 'Plan', '#errands, 1 here');
    await expect(page.locator('.taskline:visible')).toHaveCount(1);
    await expect(flour.locator('.tagpill')).toHaveText(['#kitchen']);
  }
  expect(await readRecord(page, 'task', 'flour')).toMatchObject({ tags: ['errands', 'kitchen'] });
  expect(errors).toEqual([]);
});

test('at the largest text size, the slots, the rows and their tags keep to the phone’s width', async ({ page }, info) => {
  test.skip(info.project.name !== 'phone', "the phone's layout");
  await open(page);
  await textSize(page, 53);
  const past = (label: string) =>
    pane(page, label).evaluate((root) =>
      [...root.querySelectorAll<HTMLElement>('.tagslot, .tagpill, .taskline, .donerow')].filter((el) => el.getBoundingClientRect().right > innerWidth).map((el) => el.textContent),
    );
  await go(page, true, 'One offs');
  await showOnly(page, true, 'One offs', '#home, 2 here');
  expect(await past('One offs')).toEqual([]);
  await go(page, true, 'Done');
  await expect(pane(page, 'Done').getByRole('heading', { name: 'Thursday, Nov 12' })).toBeVisible();
  expect(await past('Done')).toEqual([]);
});
