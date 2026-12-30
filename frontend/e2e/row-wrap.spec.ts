import { expect, test } from './platform';
import type { Locator, Page } from '@playwright/test';
import { openGoal, openProject } from './journeys/journey';
import { openSeeded, pane, screenStill, still, startPlanningOnToday, taskRow, textSize } from './seed';
import type { Seed } from './seed';

// The owner's report on a milestone's tasks: "These occasional line wraps are ugly". A long name, or a pasted link with
// nowhere to break, wraps inside its own column, and the check circle and the estimate stay on its first line, the
// estimate at the right edge with every other row's, at any text size.

test.use({ timezoneId: 'America/Chicago' });

const NOW = new Date('2026-11-02T20:00:00Z'); // Monday 2pm, this week not yet planned.
const LONG = 'Call the paint shop about matching the colour for the back fence and ask whether they deliver on Saturdays';
const URL_NAME = 'https://www.example.com/products/exterior-paint/weatherproof-satin-finish-pale-oat-1234567890?ref=planning';

const GATE_URL = URL_NAME.replace('pale-oat', 'gate');

const task = (id: string, title: string, fields: Record<string, unknown>): Seed => ({
  type: 'task',
  id,
  fields: { kind: 'project', project_id: 'p1', title, estimate_min: 45, ...fields },
});
const records: Seed[] = [
  { type: 'objective', id: 'g1', fields: { title: 'Keep the house', state: 'active' } },
  { type: 'project', id: 'p1', fields: { objective_id: 'g1', title: 'Paint the fence', state: 'active', start: '2026-10-01', end: '2027-01-31' } },
  { type: 'milestone', id: 'm1', fields: { project_id: 'p1', title: 'First coat', due: '2026-11-20' } },
  task('t1', 'Buy paint', { milestone_id: 'm1', estimate_min: 30 }),
  task('t2', LONG, { milestone_id: 'm1' }),
  task('t3', URL_NAME, { milestone_id: 'm1', estimate_min: 60 }),
  // No milestone: under the project's Done.
  task('t4', 'Sand the gate', {}),
  task('t5', GATE_URL, {}),
  // A goal's backlog.
  { type: 'project', id: 'backlog:g1', fields: { objective_id: 'g1', title: 'Keep the house, No project', state: 'active', start: '2026-10-01', end: '2027-01-31' } },
  task('b1', 'Oil the hinges', { project_id: 'backlog:g1', estimate_min: 15 }),
  task('b2', LONG.replace('back fence', 'shed'), { project_id: 'backlog:g1' }),
];

/** The first line a name's text takes, and how many it takes. */
async function lines(name: Locator) {
  return name.evaluate((el) => {
    const range = document.createRange();
    range.selectNodeContents(el);
    // One box per line, with a zero-width one where a line breaks inside a word, which isn't a line.
    const rects = [...range.getClientRects()].filter((r) => r.width > 0);
    const tops = [...new Set(rects.map((r) => Math.round(r.top)))];
    const first = rects.filter((r) => Math.round(r.top) === tops[0]);
    return { top: Math.min(...first.map((r) => r.top)), bottom: Math.max(...first.map((r) => r.bottom)), count: tops.length, right: Math.max(...rects.map((r) => r.right)) };
  });
}

/**
 * Each row whose name wraps keeps its other parts on the name's first line, the name inside its own column, and its
 * last part at the same right edge as a short row's.
 */
async function expectFirstLine(row: Locator, short: Locator, parts: (row: Locator) => Locator[], name: (row: Locator) => Locator) {
  await still(row.page());
  const line = await lines(name(row));
  expect(line.count, 'the long name wraps').toBeGreaterThan(1);
  for (const part of parts(row)) {
    const box = (await part.boundingBox())!;
    // Its middle on the name's first line.
    const middle = box.y + box.height / 2;
    expect(middle, `${await part.evaluate((el) => el.className)} on the first line`).toBeGreaterThan(line.top - 4);
    expect(middle, `${await part.evaluate((el) => el.className)} on the first line`).toBeLessThan(line.bottom + 4);
  }
  const last = parts(row).at(-1)!;
  const end = (await last.boundingBox())!;
  const shortEnd = (await parts(short).at(-1)!.boundingBox())!;
  expect(Math.abs(end.x + end.width - (shortEnd.x + shortEnd.width)), 'right-aligned with a short row').toBeLessThanOrEqual(1);
  // The name stays left of what follows it on the row.
  const firstPart = (await parts(row)[1]!.boundingBox())!;
  expect(line.right).toBeLessThanOrEqual(firstPart.x + 1);
}

const rowParts = (row: Locator) => [row.locator('.checkcircle'), row.locator('.dlmeta')];
const rowName = (row: Locator) => row.locator('.dlname');

async function open(page: Page, phone: boolean) {
  await page.clock.install({ time: NOW });
  await openSeeded(page, records);
  return openProject(page, phone, 'Keep the house', 'Paint the fence');
}

for (const size of [0, 28]) {
  test(`a long name and a long link wrap inside the name, with the estimate on its first line${size ? `, at ${size}pt text` : ''}`, async ({ page }, info) => {
    const phone = info.project.name === 'phone';
    test.skip(!!size && !phone, "the phone's text size");
    const project = await open(page, phone);
    if (size) await textSize(page, size);

    // A milestone's tasks, and those under the project's Project end.
    const short = taskRow(page, 'Buy paint', project);
    await expectFirstLine(taskRow(page, LONG, project), short, rowParts, rowName);
    await expectFirstLine(taskRow(page, URL_NAME, project), short, rowParts, rowName);
    await project.getByRole('button', { name: 'Project end tasks' }).click();
    await expectFirstLine(taskRow(page, GATE_URL, project), taskRow(page, 'Sand the gate', project), rowParts, rowName);
    await page.screenshot({ path: info.outputPath(`milestone-${info.project.name}${size ? `-${size}pt` : ''}.png`), fullPage: true });

    // A goal's backlog: in place on desktop, its own page on phone.
    await openGoal(page, 'Keep the house');
    await page.getByRole('button', { name: /^No project, 2 tasks/ }).click();
    const backlog = page.locator('.taskline').filter({ hasText: 'Oil the hinges' });
    await expect(backlog).toBeVisible();
    await expectFirstLine(page.locator('.taskline').filter({ hasText: 'shed' }), backlog, rowParts, rowName);
  });
}

test('Pick tasks: a long name and a long link wrap inside the name, with the check circle and time on its first line', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  await page.clock.install({ time: NOW });
  await openSeeded(page, records);
  // Nothing in the Inbox, so planning opens on Pick tasks. Does it fit reads the week on its own, so it can draw after
  // the step has, as a line above it that moves the rows down; once it's in, a row measured stays put.
  await startPlanningOnToday(page);
  await expect(page.getByText('Does it fit?', { exact: true })).toBeVisible();
  const row = (name: string) => page.locator('.tk.editrow').filter({ has: page.getByRole('button', { name: `Edit task ${name}`, exact: true }) });
  const parts = (r: Locator) => [r.locator('.checkcircle'), r.locator('.tp')];
  const name = (r: Locator) => r.locator('.tt');
  await expectFirstLine(row(LONG), row('Buy paint'), parts, name);
  await expectFirstLine(row(URL_NAME), row('Buy paint'), parts, name);
  await page.screenshot({ path: info.outputPath(`pick-${info.project.name}.png`), fullPage: !phone });
});

// Monday's work, in Chicago, six hours behind UTC: a short task and two long ones, each worked in a block and not yet
// finished, so Done shows the time worked and left at the row's end; and one offs, one named by a pasted link.
const at = (time: string) => new Date(`2026-11-02T${time}:00-06:00`).toISOString().replace('.000Z', 'Z');
const worked = (id: string, title: string, from: string, to: string): Seed[] => [
  task(id, title, { estimate_min: 120 }),
  { type: 'time_block', id: `b-${id}`, fields: { task_id: id, start: at(from), end: at(to), tz: 'America/Chicago' } },
  { type: 'block_outcome', id: `outcome:b-${id}`, fields: { result: 'done', answered_at: at(to) } },
];
const today: Seed[] = [
  { type: 'project', id: 'p1', fields: { title: 'Paint the fence', state: 'active', start: '2026-10-01', end: '2027-01-31' } },
  ...worked('w1', 'Buy paint', '08:00', '08:30'),
  ...worked('w2', LONG, '09:00', '10:00'),
  ...worked('w3', URL_NAME, '10:00', '11:00'),
  { type: 'task', id: 'o1', fields: { kind: 'one_off', title: 'Post the letter' } },
  { type: 'task', id: 'o2', fields: { kind: 'one_off', title: GATE_URL } },
];

test('Done and One offs: a long name and a long link wrap inside the name, the time worked on its first line', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  await page.clock.install({ time: NOW });
  await openSeeded(page, today);
  const nav = page.getByRole('navigation', { name: 'Main' });
  const open = async (name: string) => {
    if (phone) await nav.getByRole('button', { name: 'More' }).click();
    await (phone ? page.getByRole('button', { name: new RegExp(`^${name}`) }) : nav.getByRole('button', { name })).click();
    await expect(pane(page, name)).toBeVisible();
    await screenStill(page);
  };

  await open('Done');
  const done = pane(page, 'Done');
  const row = (name: string) => done.locator('.donerow').filter({ hasText: name });
  const parts = (r: Locator) => [r.locator('.donetime'), r.locator('.doneend > b')];
  const name = (r: Locator) => r.locator('.donewhat .rowname');
  await expect(row('Buy paint')).toBeVisible();
  await expectFirstLine(row(LONG), row('Buy paint'), parts, name);
  await expectFirstLine(row(URL_NAME), row('Buy paint'), parts, name);
  await page.screenshot({ path: info.outputPath(`done-${info.project.name}.png`), fullPage: !phone });

  if (phone) await page.getByRole('button', { name: 'Back to More' }).click();
  await open('One offs');
  const oneOffs = pane(page, 'One offs');
  const link = taskRow(page, GATE_URL, oneOffs);
  const line = await lines(link.locator('.dlname'));
  expect(line.count, 'the link wraps').toBeGreaterThan(1);
  const box = (await link.boundingBox())!;
  expect(line.right, 'the link inside its row').toBeLessThanOrEqual(box.x + box.width);
  expect(await page.evaluate(() => document.documentElement.scrollWidth), 'no sideways scroll').toBeLessThanOrEqual(page.viewportSize()!.width);
  await page.screenshot({ path: info.outputPath(`oneoffs-${info.project.name}.png`), fullPage: !phone });
});

// With how many tasks have no estimate, a status can say more than fits between its pill and Mark done.
test("on phone, a status with a lot to say goes under its pill, rather than a word or two to a line beside Mark done", async ({ page }, info) => {
  test.skip(info.project.name !== 'phone', "the phone's page");
  await page.clock.install({ time: NOW });
  await openSeeded(page, [
    records[0]!,
    { type: 'project', id: 'p1', fields: { objective_id: 'g1', title: 'Paint the fence', state: 'active', start: '2026-09-01', end: '2026-10-27' } },
    task('t1', 'Buy paint', { estimate_min: 30 }),
    ...Array.from({ length: 9 }, (_, i) => task(`n${i}`, `Panel ${i + 1}`, { estimate_min: null })),
  ]);
  await openProject(page, true, 'Keep the house', 'Paint the fence');
  const words = pane(page, 'Plan').getByText('Should have ended 6 days ago; 30m left, 9 with no estimate');
  await expect(words).toBeVisible();
  expect((await lines(words)).count).toBeLessThanOrEqual(3);
});
