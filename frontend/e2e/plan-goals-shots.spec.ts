import { expect, test } from './platform';
import type { Page } from '@playwright/test';
import { openSeeded, saved, screenStill, seed, settled, textSize } from './seed';
import type { Seed } from './seed';

// PROTOTYPE: pictures for the proposal to make Plan and Goals one page (src/ui/screens/plan/OnePage.tsx). Set SHOTS to
// the folder to write them in. A check that nothing is wider than the screen is the only test here.
const SHOTS = process.env.SHOTS;
test.skip(!SHOTS, 'Set SHOTS to a folder');
test.use({ timezoneId: 'America/Chicago' });

// Wednesday Nov 18, 2026, 10:12am. This stretch is Oct 1 to Dec 31.
const NOW = new Date('2026-11-18T16:12:00Z');

const goal = (id: string, title: string, order: number, fields = {}): Seed => ({ type: 'objective', id, fields: { title, state: 'active', order, ...fields } });
const project = (id: string, objective_id: string | null, title: string, start: string, end: string, fields = {}): Seed => ({
  type: 'project',
  id,
  fields: { objective_id, title, state: 'active', start, end, ...fields },
});
const milestone = (id: string, project_id: string, title: string, due: string | null, fields = {}): Seed => ({ type: 'milestone', id, fields: { project_id, title, due, ...fields } });
const task = (id: string, project_id: string, milestone_id: string | null, title: string, estimate_min: number, fields = {}): Seed => ({
  type: 'task',
  id,
  fields: { kind: 'project', project_id, milestone_id, title, estimate_min, ...fields },
});
const done = { done_at: '2026-11-05T16:00:00Z' };
const met = { met_at: '2026-10-28T16:00:00Z' };
/** Tasks for a project, the first few done. */
const tasks = (p: string, m: string | null, titles: string[], doneCount = 0): Seed[] => titles.map((t, i) => task(`${p}-${m ?? 'x'}-${i}`, p, m, t, [30, 60, 45, 90][i % 4]!, i < doneCount ? done : {}));
const backlog = (g: string, title: string, names: string[]): Seed[] => [
  project(`backlog:${g}`, g, `${title}, No project`, '2026-10-01', '2027-03-31'),
  ...names.map((t, i) => task(`${g}-own-${i}`, `backlog:${g}`, null, t, [30, 20, 60][i % 3]!, { order: i + 1 })),
];
const session = (id: string, practice_id: string, start: string, end: string, result?: string): Seed[] => [
  { type: 'time_block', id, fields: { practice_id, start, end, tz: 'America/Chicago' } },
  ...(result ? [{ type: 'block_outcome', id: `outcome:${id}`, fields: { result, answered_at: end } }] : []),
];
const work = (id: string, task_id: string, start: string, end: string, result?: string): Seed[] => [
  { type: 'time_block', id, fields: { task_id, start, end, tz: 'America/Chicago' } },
  ...(result ? [{ type: 'block_outcome', id: `outcome:${id}`, fields: { result, answered_at: end } }] : []),
];
const oneOff = (id: string, title: string, schedule: unknown, estimate_min = 30): Seed => ({ type: 'task', id, fields: { kind: 'one_off', title, estimate_min, schedule: schedule ?? { type: 'once' }, ...((schedule as { from?: string })?.from ? { next_due: (schedule as { from: string }).from } : {}) } });
const once = (from: string) => ({ type: 'once', from });

const records: Seed[] = [
  goal('g1', 'Renovate the house', 1),
  goal('g2', 'Speak Spanish', 2),
  goal('g3', 'Run a half marathon', 3),
  goal('g4', 'Cook more at home', 4),
  goal('g5', 'Keep the finances in order', 5),
  goal('g6', 'Learn to sail', 6, { state: 'archived' }),

  project('p01', 'g1', 'Kitchen renovation', '2026-10-05', '2026-12-18', { weekly_aim: 240 }),
  milestone('p01a', 'p01', 'Choose a contractor', '2026-10-23', met),
  milestone('p01b', 'p01', 'Order the cabinets', '2026-11-12'),
  milestone('p01c', 'p01', 'Fit the worktop', '2026-12-07'),
  ...tasks('p01', 'p01a', ['Compare three quotes', 'Sign the contract'], 2),
  ...tasks('p01', 'p01b', ['Measure the alcove', 'Pick the handles', 'Send the order'], 1),
  ...tasks('p01', 'p01c', ['Choose the stone', 'Book the fitter', 'Clear the old units']),
  project('p02', 'g1', 'Paint the spare room', '2026-11-09', '2026-12-04'),
  milestone('p02a', 'p02', 'Walls prepared', '2026-11-21'),
  ...tasks('p02', 'p02a', ['Fill and sand the walls', 'Tape the skirting'], 1),
  ...tasks('p02', null, ['First coat', 'Second coat']),
  project('p03', 'g1', 'Fix the garden fence', '2026-10-12', '2026-12-30', { state: 'paused' }),
  milestone('p03a', 'p03', 'Posts in', '2026-12-05'),
  ...tasks('p03', 'p03a', ['Buy four posts', 'Dig the holes']),

  project('p04', 'g2', 'Finish the B1 course', '2026-10-01', '2026-12-16', { weekly_aim: 180 }),
  milestone('p04a', 'p04', 'Units 1 to 6', '2026-11-06', met),
  milestone('p04b', 'p04', 'Units 7 to 10', '2026-11-27'),
  ...tasks('p04', 'p04a', ['Unit 5', 'Unit 6', 'Mid-course test', 'Unit 4'], 4),
  ...tasks('p04', 'p04b', ['Unit 7', 'Unit 8', 'Unit 9', 'Unit 10'], 2),
  project('p05', 'g2', 'Plan the trip to Valencia', '2026-10-05', '2026-12-11'),
  milestone('p05a', 'p05', 'Flights booked', '2026-11-25'),
  ...tasks('p05', 'p05a', ['Agree the dates', 'Compare flights', 'Book the flights']),
  ...tasks('p05', null, ['Find a flat', 'List places to eat']),

  project('p06', 'g3', 'Half marathon training plan', '2026-10-12', '2027-04-11', { weekly_aim: 60 }),
  milestone('p06a', 'p06', 'Run 10 km', '2026-11-29'),
  milestone('p06b', 'p06', 'Run 15 km', '2027-01-31'),
  ...tasks('p06', 'p06a', ['Write weeks 5 to 8', 'Buy running socks', 'Map a flat 10 km route', 'Log week 5'], 2),
  project('p07', 'g3', 'Enter two spring races', '2026-11-09', '2026-12-20'),

  project('p08', 'g4', 'Clear out the pantry', '2026-10-19', '2026-11-13'),
  ...tasks('p08', null, ['Empty the top shelves', 'Label the jars', 'Donate the spare tins'], 1),
  project('p09', 'g4', 'Twelve dinners by heart', '2026-10-01', '2026-12-31'),
  milestone('p09a', 'p09', 'Six dinners', '2026-11-20'),
  ...tasks('p09', 'p09a', ['Dal and rice', 'Roast chicken', 'Mushroom risotto', 'Fish tacos'], 3),
  project('p10', 'g4', 'Winter supper for ten', '2026-12-01', '2026-12-19'),
  ...tasks('p10', null, ['Plan the menu', 'Send the invitations']),

  project('p11', 'g5', 'File the tax return', '2026-11-02', '2027-01-29'),
  milestone('p11a', 'p11', 'Receipts sorted', '2026-12-11'),
  ...tasks('p11', 'p11a', ['Download the statements', 'Scan the receipts', 'List the deductions'], 1),
  project('p12', null, 'Sort the family photos', '2026-10-15', '2026-12-28'),
  ...tasks('p12', null, ['Scan the shoebox', 'Pick fifty to print', 'Order the album'], 2),
  project('p13', 'g4', 'Learn to sharpen knives', '2026-10-01', '2026-10-30', { state: 'finished' }),

  ...backlog('g1', 'Renovate the house', ['Replace the porch light', 'Bleed the radiators', 'Ask about the loft hatch']),
  ...backlog('g2', 'Speak Spanish', ['Find a conversation group', 'Renew the library card']),
  ...backlog('g4', 'Cook more at home', ['Descale the kettle']),

  { type: 'practice', id: 'r1', fields: { objective_id: 'g2', title: 'Spanish conversation', target_min: 45, per: 'day', days: [0, 2], preferred_times: [1110], state: 'active' } },
  { type: 'practice', id: 'r2', fields: { objective_id: 'g2', title: 'Vocabulary cards', target_min: 15, per: 'day', days: [0, 1, 2, 3, 4], state: 'active' } },
  { type: 'practice', id: 'r3', fields: { objective_id: 'g3', title: 'Easy run', target_min: 120, per: 'week', sessions: 3, state: 'active' } },
  { type: 'practice', id: 'r4', fields: { objective_id: 'g3', title: 'Long run', target_min: 90, per: 'day', days: [6], preferred_times: [540], state: 'active' } },
  { type: 'practice', id: 'r5', fields: { objective_id: 'g5', title: 'Weekly money review', target_min: 30, per: 'day', days: [4], state: 'active' } },
  { type: 'practice', id: 'r6', fields: { title: 'Stretching', target_min: 10, per: 'day', days: [0, 1, 2, 3, 4, 5, 6], state: 'active' } },

  { type: 'memo', id: 'n1', fields: { title: 'Phrases to practise with the group', saved_on: '2026-11-02', home: { type: 'objective', id: 'g2' } } },

  { type: 'week_plan', id: 'week:2026-11-16', fields: { week_start: '2026-11-16', finished_at: '2026-11-16T14:00:00Z' } },
  { type: 'settings', id: 'settings', fields: { plan_stretch: { last_planned: '2026-10-01' } } },
  ...session('b1', 'r1', '2026-11-17T00:30:00Z', '2026-11-17T01:15:00Z', 'done'),
  ...session('b2', 'r2', '2026-11-16T14:00:00Z', '2026-11-16T14:15:00Z', 'done'),
  ...session('b3', 'r2', '2026-11-17T14:00:00Z', '2026-11-17T14:15:00Z', 'done'),
  ...session('b4', 'r3', '2026-11-17T13:00:00Z', '2026-11-17T13:40:00Z', 'done'),
  ...session('b5', 'r6', '2026-11-17T12:30:00Z', '2026-11-17T12:40:00Z', 'done'),
  ...work('w1', 'p04-p04b-2', '2026-11-16T16:00:00Z', '2026-11-16T17:00:00Z', 'done'),
  ...work('w2', 'p04-p04b-3', '2026-11-19T16:00:00Z', '2026-11-19T17:00:00Z'),
  ...work('w3', 'p01-p01b-1', '2026-11-17T18:00:00Z', '2026-11-17T19:30:00Z', 'done'),
  ...work('w4', 'p01-p01b-2', '2026-11-19T18:00:00Z', '2026-11-19T18:45:00Z'),
  ...work('w5', 'p09-p09a-3', '2026-11-20T23:00:00Z', '2026-11-21T00:00:00Z'),

  oneOff('o1', 'Renew passport', once('2026-11-20'), 45),
  oneOff('o2', 'Dentist check-up', once('2026-12-03'), 60),
  oneOff('o3', 'Return the drill', once('2026-11-18'), 20),
  oneOff('o4', 'Send birthday card', once('2026-11-24'), 10),
  oneOff('o5', 'Book a car service', null, 15),
  oneOff('o6', 'Try the new bakery', null, 30),
  { type: 'task', id: 'i1', fields: { kind: 'inbox', title: 'Look into heat pumps' } },
  { type: 'task', id: 'i2', fields: { kind: 'inbox', title: 'Gift ideas' } },
];

async function open(page: Page, seeds: readonly Seed[], option: string) {
  await page.clock.install({ time: NOW });
  await openSeeded(page, []);
  await page.goto(`/?option=${option}`);
  await seed(page, [{ type: 'settings', id: 'settings', fields: { setup_done_at: '2026-01-01T00:00:00.000Z' } }, ...seeds]);
  await settled(page);
  await tab(page, 'Plan');
}
async function tab(page: Page, name: string) {
  await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name, exact: true }).click();
  await expect(page.getByRole('heading', { level: 1, name })).toBeVisible();
  await screenStill(page);
}
const pane = (page: Page) => page.locator('.pane[aria-hidden="false"]');
async function shot(page: Page, name: string) {
  await page.waitForTimeout(500);
  await page.screenshot({ path: `${SHOTS}/${name}.png` });
  const wide = await pane(page).evaluate((p) => p.scrollWidth - p.clientWidth);
  expect(wide, `${name}: wider than the screen`).toBeLessThanOrEqual(0);
}
const scrollTo = (page: Page, y: number) => pane(page).evaluate((p, y) => p.scrollTo(0, y), y);
/** Each screenful from the top, numbered, and how tall the page is. */
async function whole(page: Page, name: string, step: number, most = 9) {
  const height = await pane(page).evaluate((p) => p.scrollHeight);
  console.log(name, 'page height', height, 'screens', (height / page.viewportSize()!.height).toFixed(1));
  for (let i = 0; i < most && (i === 0 || i * step < height - 200); i++) {
    await scrollTo(page, i * step);
    await shot(page, `${name}-${i + 1}`);
  }
}

const LABEL: Record<string, string> = { a: 'A-by-goal', b: 'B-by-when' };
test.beforeEach(async ({ page }, info) => {
  if (info.project.name === 'desktop') await page.setViewportSize({ width: 1360, height: 900 });
});

for (const option of ['a', 'b']) {
  test(`option ${option}, light`, async ({ page }, info) => {
    test.setTimeout(120_000);
    await open(page, records, option);
    const at = `${LABEL[option]}-${info.project.name}`;
    await whole(page, at, info.project.name === 'phone' ? 660 : 800);
    if (option === 'b') {
      await scrollTo(page, 0);
      await page.getByRole('button', { name: 'All goals' }).click();
      await page.getByRole('menuitem', { name: 'Speak Spanish' }).click();
      await shot(page, `${at}-one-goal`);
    }
  });
}

test('the one recommended: dark, largest text, a project opened, empty, and One offs in the tab bar', async ({ page }, info) => {
  test.setTimeout(180_000);
  const phone = info.project.name === 'phone';
  const at = `A-by-goal-${info.project.name}`;
  await open(page, records, 'a');
  const kitchen = page.locator('.planpage [data-project="p01"] > .strow');
  if (phone) {
    await page.emulateMedia({ colorScheme: 'dark' });
    await shot(page, `${at}-dark-1`);
    await scrollTo(page, 660);
    await shot(page, `${at}-dark-2`);
    await page.emulateMedia({ colorScheme: 'light' });
    await scrollTo(page, 0);
    await page.locator('.needscard .stitem').first().click();
    await expect(page.getByRole('heading', { level: 1, name: 'Kitchen renovation' })).toBeVisible();
    await screenStill(page);
    await shot(page, `${at}-project-opened`);
    await page.getByRole('button', { name: /Plan/ }).first().click();
    await screenStill(page);
    await page.getByRole('button', { name: 'Speak Spanish' }).first().click();
    await page.getByRole('button', { name: 'Run a half marathon' }).first().click();
    await page.locator('[data-goal="g1"]').evaluate((e) => e.scrollIntoView());
    await shot(page, `${at}-goals-folded`);
    await page.getByRole('button', { name: 'Speak Spanish' }).first().click();
    await page.getByRole('button', { name: 'Add to Speak Spanish' }).click();
    await shot(page, `${at}-add-menu`);
    await page.keyboard.press('Escape');
    await tab(page, 'One offs');
    await shot(page, `${at}-tab-bar-one-offs`);
    await tab(page, 'More');
    await shot(page, `${at}-more`);
    await tab(page, 'Plan');
    await scrollTo(page, 0);
    await textSize(page, 53);
    await scrollTo(page, 0);
    await shot(page, `${at}-largest-text-1`);
    for (const [i, find] of ['.needscard', '.pgaxis', '[data-goal="g2"] .stmarked', '[data-goal="g2"] .goalnotes'].entries()) {
      await page.locator(find).first().evaluate((e) => e.scrollIntoView({ block: 'start' }));
      await shot(page, `${at}-largest-text-${i + 2}`);
    }
  } else {
    await page.locator('.needscard .stitem').first().click();
    await expect(kitchen).toHaveAttribute('aria-expanded', 'true');
    await page.waitForTimeout(800);
    await shot(page, `${at}-project-opened`);
    await kitchen.click();
    await page.emulateMedia({ colorScheme: 'dark' });
    await scrollTo(page, 0);
    await shot(page, `${at}-dark`);
  }
});

for (const option of ['a', 'b']) {
  test(`option ${option}, an empty account`, async ({ page }, info) => {
    await open(page, [], option);
    await shot(page, `${LABEL[option]}-${info.project.name}-empty`);
  });
}

test("links to Goals from Search open Plan: a goal, a project, a practice and a goal's own tasks", async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  await open(page, records, 'a');
  const find = async (words: string) => {
    await page.getByRole('button', { name: phone ? 'Search' : /^Search/, exact: phone }).first().click();
    await page.getByRole('combobox', { name: 'Search' }).fill(words);
    await page.getByRole('option', { name: new RegExp(words) }).first().click();
    await screenStill(page);
    await expect(page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'Plan', exact: true })).toHaveAttribute('aria-current', 'page');
  };
  await find('Cook more at home');
  await expect(pane(page).locator('[data-goal="g4"] h2')).toBeInViewport();
  await find('Twelve dinners');
  await expect(page.getByRole('heading', { level: 1, name: 'Twelve dinners by heart' })).toBeVisible();
  await find('Easy run');
  await expect(page.getByRole('dialog', { name: 'Easy run' })).toBeVisible();
});

test('a folded goal says what is wrong in it, moves nothing in its head, and stays folded after a reload', async ({ page }) => {
  await open(page, records, 'a');
  const goals = pane(page);
  const head = goals.locator('[data-goal="g2"] .pghead');
  const at = async () => {
    const top = (await head.boundingBox())!;
    const parts = await Promise.all(['.pgfold .ico', '.pgmore', '.pgfold'].map(async (find) => (await head.locator(find).boundingBox())!));
    return parts.map((b) => [Math.round(b.x), Math.round(b.y - top.y)]);
  };
  const was = await at();
  const fold = head.getByRole('button', { name: /^Speak Spanish/ });
  await fold.click();
  await expect(fold).toHaveText('Speak Spanish2 projects, 2 practices, 2 tasks · 1 behind');
  expect(await at()).toEqual(was);
  await saved(page, 'Speak Spanish');
  await page.reload();
  await tab(page, 'Plan');
  await expect(pane(page).locator('[data-goal="g2"] .pgfold')).toHaveAttribute('aria-expanded', 'false');
  await expect(pane(page).locator('[data-goal="g1"] .pgfold')).toHaveAttribute('aria-expanded', 'true');
});

test('the months give way to rows with no track, and never hide what has focus', async ({ page }) => {
  await open(page, records, 'a');
  // What's drawn at the top of the page with a row brought there, under where the months are pinned.
  const over = (find: string) =>
    pane(page).evaluate((p, find) => {
      const row = p.querySelector(find)!;
      p.scrollTop += row.getBoundingClientRect().top - p.getBoundingClientRect().top - 4;
      const [box, r] = [p.getBoundingClientRect(), row.getBoundingClientRect()];
      const at = document.elementFromPoint(r.left + r.width / 2, box.top + 20)!;
      return at.closest('.pgaxis') ? 'months' : at.closest('.pgrest') ? 'row' : at.className;
    }, find);
  expect(await over('[data-project="p02"]')).toBe('months');
  expect(await over('[data-goal="g2"] .stmarked')).toBe('row');
  expect(await over('[data-goal="g1"] .pgrest .stmarked')).toBe('row');
  expect(await over('[data-project="p06"]')).toBe('months');
  // Past the goals, where there's page enough to bring One offs to the top, there are no months.
  const past = await over('[aria-label="One offs"].card');
  if ((await pane(page).locator('[aria-label="One offs"].card').boundingBox())!.y < 20) expect(past).not.toBe('months');
  const hidden = await pane(page).evaluate(async (p) => {
    const out: string[] = [];
    p.scrollTop = p.scrollHeight;
    for (const row of [...p.querySelectorAll<HTMLElement>('[data-project] > .strow, .pgfold')].reverse()) {
      row.focus();
      await new Promise((done) => setTimeout(done, 60));
      const months = p.querySelector('.pgaxis')!.getBoundingClientRect();
      const top = row.getBoundingClientRect().top;
      if (top < months.bottom - 0.5 && row.getBoundingClientRect().bottom > months.top) out.push(`${row.textContent?.slice(0, 30)} at ${top}, months to ${months.bottom}`);
    }
    return out;
  });
  expect(hidden).toEqual([]);
});

test('more than five that need a look show five, then the rest in place; the next plan is over Archived; none, no card', async ({ page }) => {
  const more = ['p21', 'p22', 'p23'].map((id, i) => project(id, 'g5', `Close account ${i + 1}`, '2026-10-01', `2026-11-1${i}`));
  await open(page, [...records, ...more, { type: 'settings', id: 'settings', fields: { plan_stretch: { last_planned: '2027-01-01' } } }], 'a');
  const card = pane(page).getByRole('region', { name: 'Needs a look' });
  await expect(card.locator('.stitem')).toHaveCount(5);
  await expect(card.locator('.pill')).toHaveText(['Overdue', 'Past end date', 'Past end date', 'Past end date', 'Past end date']);
  await card.getByRole('button', { name: 'Show 2 more' }).click();
  await expect(card.locator('.stitem')).toHaveCount(7);
  await expect(card.locator('.pill').last()).toHaveText('No tasks');
  await shot(page, `A-by-goal-${page.viewportSize()!.width < 500 ? 'phone' : 'desktop'}-needs-seven`);
  const next = (await pane(page).getByRole('region', { name: /^Next stretch, / }).boundingBox())!;
  const archived = (await pane(page).getByRole('button', { name: /^Archived/ }).boundingBox())!;
  expect(next.y).toBeLessThan(archived.y);
  await expect(card).not.toContainText('Fix the garden fence');
});

test('at the largest text no name breaks inside a word, and the months are not pinned', async ({ page }, info) => {
  test.skip(info.project.name === 'desktop', 'The phone text size');
  await open(page, records, 'a');
  for (const body of [28, 53]) {
    await textSize(page, body);
    await expect(pane(page).locator('.pgaxis')).not.toHaveClass(/pinned/);
    const broken = await pane(page).evaluate((p) => {
      const out: string[] = [];
      for (const name of p.querySelectorAll('.pgname, .stline .grow, .stitemtext > .grow')) {
        const text = [...name.childNodes].find((n) => n.nodeType === Node.TEXT_NODE && n.textContent!.trim());
        for (const word of text?.textContent!.matchAll(/\S+/g) ?? []) {
          const range = document.createRange();
          range.setStart(text!, word.index);
          range.setEnd(text!, word.index + word[0].length);
          if (new Set([...range.getClientRects()].map((r) => Math.round(r.top))).size > 1) out.push(word[0]);
        }
      }
      return out;
    });
    expect(broken, `at ${body}px`).toEqual([]);
  }
});
