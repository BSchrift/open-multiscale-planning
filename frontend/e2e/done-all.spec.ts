import { expect, test } from './platform';
import type { Page, TestInfo } from '@playwright/test';
import { expectTapTarget, openSeeded, pane, readRecord, saved, screenStill, textSize } from './seed';
import type { Seed } from './seed';
import { pressDay } from './today';

// All, in Done: everything done, newest first under each day, with a search and the tag filter, where a done task is
// unmarked from its circle or its popup. And the view Done opens on.

test.use({ timezoneId: 'America/Chicago' });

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
const did = (day: number, time: string, title: string, project_id: string, { id = `t${n++}`, ...fields }: Record<string, unknown> & { id?: string } = {}): Seed => ({
  type: 'task',
  id,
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
];

async function open(page: Page, more: readonly Seed[] = []) {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.clock.install({ time: NOW });
  await openSeeded(page, [...records, ...more]);
  await expect(page.getByRole('navigation', { name: 'Main' })).toBeVisible();
  return errors;
}

const main = (page: Page) => page.getByRole('navigation', { name: 'Main' });
const done = (page: Page) => pane(page, 'Done');
const circle = (page: Page, title: string) => done(page).getByRole('checkbox', { name: `${title} done`, exact: true });
const search = (page: Page) => done(page).getByRole('searchbox', { name: 'Search done tasks' });
const view = (page: Page, name: 'By day' | 'All') => done(page).getByRole('button', { name, exact: true });
/** The day and its rows as All lists them. */
const day = (page: Page, name: string) => done(page).getByRole('list', { name, exact: true });

/** From the sidebar, or from More on phone. */
async function toDone(page: Page, phone: boolean) {
  if (phone) {
    await main(page).getByRole('button', { name: 'More', exact: true }).click();
    await pane(page, 'More').getByRole('button', { name: /^Done/ }).click();
  } else await main(page).getByRole('button', { name: 'Done', exact: true }).click();
  await expect(circle(page, 'Fix the shelf brackets to the wall')).toBeChecked();
  await screenStill(page);
}
async function toAll(page: Page) {
  await view(page, 'All').click();
  await expect(day(page, 'Yesterday')).toBeVisible();
}
/** A picture once nothing is moving, such as a popup fading in. */
async function shot(page: Page, info: TestInfo, name: string) {
  await expect.poll(() => page.evaluate(() => document.getAnimations().filter((a) => a.playState === 'running').length)).toBe(0);
  await page.screenshot({ path: info.outputPath(`${name}.png`) });
}

test('All lists everything done under each day with how many, and its top stays put as the view changes', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  const errors = await open(page);
  await toDone(page, phone);
  await shot(page, info, 'by-day');
  const tops = async () => {
    const parts = [done(page).getByRole('group', { name: 'Show' }), ...(phone ? [done(page).getByRole('heading', { level: 1, name: 'Done' }), done(page).locator('.tagslot')] : [])];
    return Promise.all(parts.map(async (p) => Math.round((await p.boundingBox())!.y)));
  };
  const before = await tops();
  await toAll(page);
  expect(await tops()).toEqual(before);
  // WebKit on phone gives a tapped button no focus.
  if (!phone) await expect(view(page, 'All')).toBeFocused();
  await expect(done(page).getByRole('heading', { level: 2 }).filter({ hasText: /^(Today|Yesterday|Mon Dec 21)/ })).toHaveText(['Today · 5, 5 done', 'Yesterday · 3, 3 done', 'Mon Dec 21 · 2, 2 done']);
  await expect(day(page, 'Today').getByRole('listitem')).toHaveText([
    /^Ask Priya for the garden photosWinter newsletter#calls/,
    /^Pick up the parcel from the post officeOne off#errands/,
    /^Shelves upMilestone reached, Kitchen shelves$/,
    /^Fix the shelf brackets to the wallKitchen shelves, Shelves up#home/,
    /^Water the plantsOne off#home/,
  ]);
  if (phone) await expectTapTarget(day(page, 'Today').locator('.checktarget').first());
  await shot(page, info, 'all');
  expect(errors).toEqual([]);
});

test('unmarked from its circle, a task keeps its place until Undo, or until the list is left', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  await open(page);
  await toDone(page, phone);
  await toAll(page);
  const books = circle(page, 'Renew the library books');
  await books.click();
  await expect(books).not.toBeChecked();
  await expect(page.getByText('Unmarked Renew the library books')).toBeVisible();
  await expect(day(page, 'Yesterday').getByRole('listitem').nth(1)).toHaveText(/^Renew the library booksNot done/);
  await expect(done(page).getByRole('heading', { name: /^Yesterday/ })).toHaveText('Yesterday · 2, 2 done');
  await shot(page, info, 'all-unmarked');
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(books).toBeChecked();

  // One finish of a repeating one off, and only that one. Gone once Done has been left.
  const plants = day(page, 'Wed Dec 16').getByRole('checkbox', { name: 'Water the plants done' });
  await plants.click();
  await expect(plants).not.toBeChecked();
  await expect(day(page, 'Wed Dec 9').getByRole('checkbox', { name: 'Water the plants done' })).toBeChecked();
  await main(page).getByRole('button', { name: 'Today', exact: true }).click();
  await screenStill(page);
  await main(page).getByRole('button', { name: phone ? 'More' : 'Done', exact: true }).click();
  await expect(day(page, 'Wed Dec 16').getByRole('listitem')).toHaveText([/^Book the car in for its service/]);
});

test('unmarked from its popup, a task and the milestone it reached keep their places, and marked again it was done when it was', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  await open(page);
  await toDone(page, phone);
  await toAll(page);
  // Its popup says when it was done, and unmarks it as its circle does, the milestone it reached with it.
  await day(page, 'Today').getByRole('button', { name: 'Fix the shelf brackets to the wall' }).click();
  const popup = page.getByRole('dialog', { name: 'Fix the shelf brackets to the wall' });
  await expect(popup.getByText('Done today, 10:30am')).toBeVisible();
  await shot(page, info, 'popup');
  await popup.getByRole('button', { name: 'Unmark done', exact: true }).click();
  await expect(popup.getByRole('button', { name: 'Mark done', exact: true })).toBeVisible();
  await popup.getByRole('button', { name: phone ? 'Cancel' : 'Close', exact: true }).click();
  await expect(popup).toHaveCount(0);
  await expect(circle(page, 'Fix the shelf brackets to the wall')).not.toBeChecked();
  await expect(day(page, 'Today').getByRole('listitem').nth(2)).toHaveText('Shelves upNot done');
  expect((await readRecord(page, 'task', 'brackets'))?.done_at).toBeNull();

  // Pressed again, it's done when it was.
  await circle(page, 'Fix the shelf brackets to the wall').click();
  await expect(circle(page, 'Fix the shelf brackets to the wall')).toBeChecked();
  expect((await readRecord(page, 'task', 'brackets'))?.done_at).toBe(at(23, '10:30'));
});

test('a search and the tag filter find what was done, and the end of the list brings the next page', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  // Two a day through the 40 days before.
  const autumn = Array.from({ length: 40 }, (_, i) => [
    did(2 - i, '10:00', `Paint panel ${i + 1}`, 'shelves'),
    did(2 - i, '15:00', `Translate page ${i + 1}`, 'news', i % 8 ? {} : { tags: ['errands'] }),
  ]).flat();
  await open(page, autumn);
  await toDone(page, phone);
  await toAll(page);
  await expect(circle(page, 'Paint panel 40')).toHaveCount(0);
  await expect(async () => {
    await done(page).getByRole('listitem').last().scrollIntoViewIfNeeded();
    await expect(circle(page, 'Paint panel 40')).toBeVisible({ timeout: 500 });
  }).toPass();
  await expect(done(page).getByRole('button', { name: 'Show more' })).toHaveCount(0);

  await search(page).fill('book');
  await expect(done(page).getByRole('checkbox')).toHaveCount(2);
  await expect(done(page).getByText('2 matching')).toBeAttached();
  await shot(page, info, 'all-search');
  await search(page).fill('nothing like it');
  await expect(done(page).getByText('No matches for “nothing like it”')).toBeVisible();
  await search(page).fill('');

  await done(page).getByRole('button', { name: 'Filter by tag, showing all' }).click();
  await page.getByRole('option', { name: '#errands, 11 here' }).click();
  await page.keyboard.press('Escape');
  await expect(done(page).locator('.tagslot .tagcount')).toHaveText('11 of 108');
  await expect(done(page).getByRole('checkbox')).toHaveCount(11);
  await shot(page, info, 'all-tag');
  await search(page).fill('page');
  await expect(done(page).getByRole('checkbox')).toHaveCount(5);
});

test('Done opens on the view last used, after a reload too, and a day opened from Today or Week shows as a day', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  await open(page);
  await toDone(page, phone);
  await expect(view(page, 'By day')).toHaveAttribute('aria-pressed', 'true');
  await toAll(page);
  await saved(page, 'Set a budget for the trip');
  await page.reload();
  await toDone(page, phone);
  await expect(view(page, 'All')).toHaveAttribute('aria-pressed', 'true');
  await expect(day(page, 'Yesterday')).toBeVisible();

  await main(page).getByRole('button', { name: 'Today', exact: true }).click();
  await screenStill(page);
  await page.getByRole('button', { name: /^5 done.* today$/ }).click();
  await expect(done(page).getByRole('heading', { name: 'Wednesday, Dec 23' })).toBeVisible();
  await expect(view(page, 'By day')).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: 'Back to Today' }).click();
  await screenStill(page);
  if (phone) await pressDay(page, /^Mon Dec 21/);
  else await main(page).getByRole('button', { name: 'Week', exact: true }).click();
  await page.getByRole('button', { name: phone ? /^2 done.* on Monday, Dec 21$/ : /^Done on Mon Dec 21: 2 done/ }).click();
  await expect(done(page).getByRole('heading', { name: 'Monday, Dec 21' })).toBeVisible();
  await expect(circle(page, 'Pay the water bill')).toBeChecked();
});

test('on phone at the largest text, nothing in All or By day is cut or runs into another part', async ({ page }, info) => {
  test.skip(info.project.name !== 'phone', 'The text size is the phone’s');
  await open(page);
  await toDone(page, true);
  await textSize(page, 53);
  /** The parts of each row that overlap another or run off the screen, and any pill that's cut. */
  const faults = () =>
    done(page).evaluate((root) =>
      [...root.querySelectorAll('.donerow, .dlrow')].flatMap((row) => {
        const parts = [...row.querySelectorAll('.donetime, .checkcircle, .rowname, .dlname, .dlmeta > span:first-child, .tagpill')].map((el) => ({ text: el.textContent || 'circle', box: el.getBoundingClientRect(), cut: el.matches('.tagpill') && el.querySelector('.tagname')!.scrollWidth > el.querySelector('.tagname')!.clientWidth }));
        return parts.flatMap((p, i) => [
          ...(p.cut ? [`${p.text} is cut`] : []),
          ...(p.box.right > innerWidth ? [`${p.text} runs off`] : []),
          ...parts.slice(i + 1).flatMap((q) => (p.box.left < q.box.right - 1 && q.box.left < p.box.right - 1 && p.box.top < q.box.bottom - 1 && q.box.top < p.box.bottom - 1 ? [`${p.text} is over ${q.text}`] : [])),
        ]);
      }),
    );
  await expect.poll(faults).toEqual([]);
  await toAll(page);
  await expect.poll(faults).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0);
  await day(page, 'Yesterday').scrollIntoViewIfNeeded();
  await shot(page, info, 'all-largest-text');
});
