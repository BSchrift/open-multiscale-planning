// The two proposals for browsing done tasks, on three weeks of ordinary tasks. Pictures go where DONE_BROWSE_PICTURES
// says, or to the test's own output. Goes with the choice (screens/done/option.ts).

import { mkdirSync } from 'node:fs';
import { expect, test } from './platform';
import type { Page, TestInfo } from '@playwright/test';
import { expectTapTarget, openSeeded, pane, readRecord, textSize } from './seed';
import type { Seed } from './seed';

test.use({ timezoneId: 'America/Chicago' });
test.beforeEach(({}, info) => {
  test.skip(!['phone', 'desktop'].includes(info.project.name), 'The browser build, at phone and desktop sizes');
});

const NOW = new Date('2026-12-23T23:40:00Z'); // Wednesday 5:40pm in Chicago.
const at = (day: number, time: string) => {
  const [h, m] = time.split(':').map(Number);
  // Chicago is six hours behind UTC in December.
  return new Date(Date.UTC(2026, 11, day, h! + 6, m ?? 0)).toISOString().replace('.000Z', 'Z');
};

const project = (id: string, title: string): Seed => ({ type: 'project', id, fields: { title, state: 'active', start: '2026-11-02', end: '2027-02-28' } });
const milestone = (id: string, project_id: string, title: string, met?: string): Seed => ({ type: 'milestone', id, fields: { project_id, title, ...(met ? { met_at: met } : {}) } });
let n = 0;
/** A project's task done on a day in December. */
const did = (day: number, time: string, title: string, project_id: string, fields: Record<string, unknown> = {}): Seed => ({
  type: 'task',
  id: `t${n++}`,
  fields: { kind: 'project', project_id, title, done_at: at(day, time), ...fields },
});
/** A one off done on a day in December. */
const errand = (day: number, time: string, title: string, tags: string[] = []): Seed[] => {
  const id = `o${n++}`;
  return [
    { type: 'task', id, fields: { kind: 'one_off', title, done_at: at(day, time), tags } },
    { type: 'task_completion', id: `c-${id}`, fields: { task_id: id, done_at: at(day, time) } },
  ];
};
const timed = (id: string, owner: Record<string, string>, day: number, from: string, to: string, logged?: number): Seed[] => [
  { type: 'time_block', id, fields: { ...owner, start: at(day, from), end: at(day, to), tz: 'America/Chicago' } },
  { type: 'block_outcome', id: `outcome:${id}`, fields: { result: 'done', answered_at: at(day, to), ...(logged ? { logged_min: logged } : {}) } },
];
const plants = (day: number): Seed => ({ type: 'task_completion', id: `c-plants-${day}`, fields: { task_id: 'plants', done_at: at(day, '08:10') } });

const records: Seed[] = [
  ...[7, 14, 21].map((d): Seed => ({ type: 'week_plan', id: `week:2026-12-${String(d).padStart(2, '0')}`, fields: { week_start: `2026-12-${String(d).padStart(2, '0')}`, finished_at: at(d, '08:00') } })),
  project('shelves', 'Kitchen shelves'),
  project('news', 'Winter newsletter'),
  project('trip', 'Trip to Lisbon'),
  milestone('up', 'shelves', 'Shelves up'),
  milestone('sent', 'news', 'Newsletter sent'),
  { type: 'practice', id: 'piano', fields: { title: 'Piano practice', target_min: 30, per: 'day', state: 'active' } },
  { type: 'task', id: 'plants', fields: { kind: 'one_off', title: 'Water the plants', tags: ['home'], schedule: { type: 'recurring', every: 1, unit: 'week', anchor: '2026-12-02' }, next_due: '2026-12-30' } },
  // Wednesday, today.
  plants(23),
  did(23, '10:30', 'Fix the shelf brackets to the wall', 'shelves', { id: 'brackets', milestone_id: 'up', tags: ['home'] }),
  ...errand(23, '12:15', 'Pick up the parcel from the post office', ['errands']),
  did(23, '15:45', 'Ask Priya for the garden photos', 'news', { tags: ['calls'] }),
  ...timed('b-piano', { practice_id: 'piano' }, 23, '07:30', '08:00', 30),
  // Yesterday, back to the 3rd.
  did(22, '09:40', 'Sand and oil the boards', 'shelves', { tags: ['home'] }),
  ...errand(22, '13:05', 'Renew the library books', ['errands']),
  ...errand(22, '17:20', 'Call the dentist about January', ['calls']),
  did(21, '11:00', 'Write the front page story', 'news'),
  ...errand(21, '16:30', 'Pay the water bill'),
  did(19, '10:15', 'Cut the boards to length', 'shelves', { tags: ['home'] }),
  did(18, '14:00', 'Compare flights for the first week of March', 'trip'),
  ...errand(18, '17:45', 'Return the borrowed drill', ['errands']),
  did(17, '09:30', 'Collect the recipes', 'news'),
  did(17, '15:10', 'Buy brackets, screws and wall plugs', 'shelves', { tags: ['errands', 'home'] }),
  plants(16),
  ...errand(16, '12:40', 'Book the car in for its service', ['calls']),
  did(15, '10:20', 'Agree the dates with Sam', 'trip'),
  did(14, '16:00', 'Choose the wood', 'shelves'),
  ...errand(12, '11:30', 'Take the winter coats to the cleaners', ['errands']),
  did(11, '13:30', 'Measure the alcove', 'shelves', { tags: ['home'] }),
  did(10, '09:50', 'List the stories for this issue', 'news'),
  plants(9),
  ...errand(9, '18:00', 'Replace the smoke alarm battery', ['home']),
  ...errand(8, '12:10', 'Post the birthday card to Nana', ['errands']),
  did(7, '15:00', 'Read about neighbourhoods to stay in', 'trip'),
  did(4, '10:00', 'Sketch the shelves', 'shelves'),
  ...errand(4, '17:30', 'Send the school form back'),
  did(3, '14:20', 'Set a budget for the trip', 'trip'),
].map((r) => {
  // One task is named, for the tests.
  const { id, ...fields } = r.fields;
  return id ? { ...r, id: id as string, fields } : r;
});

async function open(page: Page, info: TestInfo, option: 'a' | 'b') {
  if (info.project.name === 'desktop') await page.setViewportSize({ width: 1360, height: 900 });
  else await page.setViewportSize({ width: 390, height: 844 });
  await page.clock.install({ time: NOW });
  await page.addInitScript((o) => localStorage.setItem('multiscale.doneBrowse', o), option);
  await openSeeded(page, records);
}

const main = (page: Page) => page.getByRole('navigation', { name: 'Main' });
async function toDone(page: Page, info: TestInfo) {
  if (info.project.name === 'phone') {
    await main(page).getByRole('button', { name: 'More' }).click();
    await pane(page, 'More').getByRole('button', { name: /^Done/ }).click();
  } else await main(page).getByRole('button', { name: 'Done', exact: true }).click();
  await expect(pane(page, 'Done').getByRole('checkbox', { name: 'Fix the shelf brackets to the wall done' })).toBeChecked();
}

async function shot(page: Page, info: TestInfo, name: string) {
  const dir = process.env.DONE_BROWSE_PICTURES;
  if (dir) mkdirSync(dir, { recursive: true });
  // The clock is held, so what's moving is run on by hand.
  await page.clock.runFor(600);
  await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => {}))));
  await page.screenshot({ path: dir ? `${dir}/${name}-${info.project.name}.png` : info.outputPath(`${name}.png`) });
}

test('A: Done has By day and All, and a circle in All unmarks a task, its row staying with Undo', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  await open(page, info, 'a');
  await toDone(page, info);
  const done = pane(page, 'Done');
  await shot(page, info, 'a-1-by-day');

  // Nothing they share moves as one view changes to the other.
  const shared = async () => {
    const tops: number[] = [];
    for (const part of [done.getByRole('heading', { level: 1 }), done.getByRole('group', { name: 'Show' }), done.locator('.tagslot')]) tops.push(Math.round((await part.boundingBox())!.y));
    return phone ? tops : tops.slice(1, 2);
  };
  const before = await shared();
  await done.getByRole('button', { name: 'All', exact: true }).click();
  await expect(done.getByRole('heading', { name: 'Yesterday' })).toBeVisible();
  expect(await shared()).toEqual(before);
  await shot(page, info, 'a-2-all');

  const circle = done.getByRole('checkbox', { name: 'Renew the library books done' });
  if (phone) await expectTapTarget(done.locator('.checktarget').first());
  await circle.click();
  await expect(circle).not.toBeChecked();
  await expect(page.getByText('Unmarked Renew the library books')).toBeVisible();
  await shot(page, info, 'a-3-all-unmarked');
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(circle).toBeChecked();

  // The rest comes as the end does.
  await done.getByText('Set a budget for the trip').scrollIntoViewIfNeeded();
  await expect(done.getByRole('heading', { name: 'Thu Dec 3' })).toBeVisible();

  await done.getByRole('searchbox', { name: 'Search done tasks' }).fill('book');
  await expect(done.getByRole('checkbox')).toHaveCount(2);
  await shot(page, info, 'a-4-all-search');
  await done.getByRole('searchbox', { name: 'Search done tasks' }).fill('');

  await done.getByRole('button', { name: 'Tags, showing all' }).click();
  await page.getByRole('option', { name: /errands/ }).or(page.getByRole('checkbox', { name: /errands/ })).first().click();
  await page.keyboard.press('Escape');
  await expect(done.locator('.tagslot .tagcount')).toHaveText('6 of 28');
  await shot(page, info, 'a-6-all-tag');
  await done.getByRole('button', { name: 'Show all' }).click();

  await done.getByRole('button', { name: 'Fix the shelf brackets to the wall' }).click();
  await expect(page.getByRole('button', { name: 'Unmark done' })).toBeVisible();
  await expect(page.getByText('Done today, 10:30am')).toBeVisible();
  await shot(page, info, 'a-5-popup');
});

test('A on phone in dark, and at the largest text', async ({ page }, info) => {
  test.skip(info.project.name !== 'phone', 'Phone');
  await open(page, info, 'a');
  await toDone(page, info);
  await page.emulateMedia({ colorScheme: 'dark' });
  await shot(page, info, 'a-1-by-day-dark');
  await pane(page, 'Done').getByRole('button', { name: 'All', exact: true }).click();
  await expect(pane(page, 'Done').getByRole('heading', { name: 'Yesterday' })).toBeVisible();
  await shot(page, info, 'a-2-all-dark');
  await page.emulateMedia({ colorScheme: 'light' });
  await textSize(page, 53);
  await shot(page, info, 'a-2-all-largest-text');
  const sideways = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(sideways).toBe(0);
  await pane(page, 'Done').getByRole('list', { name: 'Yesterday' }).scrollIntoViewIfNeeded();
  await shot(page, info, 'a-2-all-largest-text-scrolled');
  await pane(page, 'Done').getByRole('button', { name: 'By day' }).click();
  await pane(page, 'Done').getByRole('checkbox', { name: 'Fix the shelf brackets to the wall done' }).scrollIntoViewIfNeeded();
  await shot(page, info, 'a-1-by-day-largest-text');
});

test('B: Done stays a day at a time, and Search’s Done chip lists everything done, with the same circles', async ({ page }, info) => {
  await open(page, info, 'b');
  await toDone(page, info);
  await expect(pane(page, 'Done').getByRole('button', { name: 'By day' })).toHaveCount(0);
  await shot(page, info, 'b-1-done');

  await main(page).getByRole('button', { name: 'Search' }).or(page.getByRole('button', { name: 'Search', exact: true })).first().click();
  await page.getByRole('toolbar', { name: 'Show only' }).getByRole('button', { name: 'Done' }).click();
  const circle = page.getByRole('list', { name: 'Done' }).getByRole('checkbox', { name: 'Pick up the parcel from the post office done' });
  await expect(circle).toBeChecked();
  await shot(page, info, 'b-2-search');
  await circle.click();
  await expect(circle).not.toBeChecked();
  await shot(page, info, 'b-3-search-unmarked');
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(circle).toBeChecked();
  expect((await readRecord(page, 'task', 'brackets'))?.done_at).toBeTruthy();
});
