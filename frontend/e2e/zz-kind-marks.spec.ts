import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import { planStretch, seed, textSize } from './seed';
import type { Seed } from './seed';
import { todayRead } from './today';

// Throwaway (kind-marks mock, round 2): screenshots of how each option tells projects from practices. KIND_OPT picks the
// option (a, b, c, cs or d; empty for main's look) and names the files: before-*.png or opt-<x>-*.png in SHOTS_DIR. Main
// and c take every view; a, b and d the Goals page, the No goal card, search, the headers and Plan; cs only the Goals page.
test.use({ timezoneId: 'America/Chicago' });
const NOW = new Date('2026-12-16T18:00:00Z'); // Wednesday noon in Chicago.
const OPT = process.env.KIND_OPT ?? '';
const DIR = process.env.SHOTS_DIR!;
const FULL = OPT === '' || OPT === 'c';
const GROUPED = OPT === 'c' || OPT === 'cs';
const name = (what: string) => `${DIR}/${OPT ? `opt-${OPT}` : 'before'}-${what}.png`;
const LONG = 'Speak Spanish on the trip next summer';

// Chicago is six hours behind UTC in December.
const at = (day: number, time: string) => {
  const [h, m] = time.split(':').map(Number);
  return new Date(Date.UTC(2026, 11, day, h! + 6, m ?? 0)).toISOString().replace('.000Z', 'Z');
};
const session = (id: string, practice: string, day: number, from: string, to: string, done = true): Seed[] => [
  { type: 'time_block', id, fields: { practice_id: practice, start: at(day, from), end: at(day, to), tz: 'America/Chicago' } },
  ...(done ? [{ type: 'block_outcome', id: `outcome:${id}`, fields: { result: 'done', answered_at: at(day, to) } }] : []),
];
const task = (id: string, project: string, title: string, estimate: number, done?: string): Seed => ({
  type: 'task',
  id,
  fields: { kind: 'project', project_id: project, title, estimate_min: estimate, ...(done ? { done_at: done } : {}) },
});
const practice = (id: string, goal: string | null, title: string, target: number, per: 'day' | 'week' = 'week'): Seed => ({
  type: 'practice',
  id,
  fields: { title, target_min: target, per, state: 'active', objective_id: goal },
});

const records: Seed[] = [
  { type: 'week_plan', id: 'week:2026-12-14', fields: { week_start: '2026-12-14', finished_at: '2026-12-14T14:00:00Z' } },
  { type: 'objective', id: 'g1', fields: { title: 'Home', state: 'active', order: 1 } },
  { type: 'objective', id: 'g2', fields: { title: LONG, state: 'active', order: 2 } },
  practice('pr1', 'g1', 'Water the plants', 90),
  practice('pr2', 'g1', 'Tidy the kitchen', 120),
  practice('pr3', 'g1', 'Laundry', 70),
  practice('pr4', 'g1', 'Walk the dog', 45, 'day'),
  practice('pr5', 'g1', 'Swim', 180),
  practice('pr6', 'g1', 'Sort the post', 30),
  practice('pr7', 'g2', 'Spanish lessons', 150),
  // No goal: practices and projects with no goal, the list the owner's screenshot shows.
  practice('pr8', null, 'Read before bed', 120),
  practice('pr9', null, 'Piano', 150),
  practice('pr10', null, 'Stretch', 60),
  practice('pr11', null, 'Call the family', 60),
  ...session('s1', 'pr4', 14, '07:00', '08:00'),
  ...session('s2', 'pr4', 15, '07:00', '08:00'),
  ...session('s3', 'pr2', 15, '18:00', '18:45'),
  ...session('s4', 'pr7', 14, '19:00', '19:50'),
  ...session('s5', 'pr4', 16, '07:00', '07:45'),
  ...session('s6', 'pr7', 16, '18:00', '18:50', false),
  ...session('s7', 'pr9', 15, '20:00', '20:30'),
  { type: 'project', id: 'p1', fields: { objective_id: 'g1', title: 'Repaint the bedroom', state: 'active', start: '2026-11-16', end: '2027-01-15' } },
  task('t11', 'p1', 'Buy paint', 120, at(1, '10:00')),
  task('t12', 'p1', 'Sand and fill walls', 120, at(5, '10:00')),
  task('t13', 'p1', 'Paint walls', 120, at(12, '10:00')),
  task('t14', 'p1', 'Paint ceiling', 120),
  { type: 'time_block', id: 'b14', fields: { task_id: 't14', start: at(16, '13:00'), end: at(16, '14:30'), tz: 'America/Chicago' } },
  { type: 'project', id: 'p2', fields: { objective_id: 'g1', title: 'Clear out the garage', state: 'active', start: '2026-10-01', end: '2027-01-10' } },
  task('t21', 'p2', 'Sort boxes', 60, at(2, '10:00')),
  task('t22', 'p2', 'Take the bags to recycling', 180),
  task('t23', 'p2', 'Sell the old bike', 180),
  task('t24', 'p2', 'Sweep and paint floor', 180),
  { type: 'project', id: 'p3', fields: { objective_id: 'g2', title: 'Pass the B1 exam', state: 'active', start: '2026-12-01', end: '2027-06-30' } },
  task('t31', 'p3', 'Book exam date', 60, at(3, '10:00')),
  task('t32', 'p3', 'Mock exam one', 120),
  task('t33', 'p3', 'Vocabulary lists', 120),
  task('t34', 'p3', 'Listening practice', 120),
  task('t35', 'p3', 'Mock exam two', 120),
  { type: 'project', id: 'p4', fields: { objective_id: null, title: 'Plan the summer trip', state: 'active', start: '2026-12-01', end: '2027-04-30' } },
  task('t41', 'p4', 'Pick the dates', 60, at(8, '10:00')),
  task('t42', 'p4', 'Book the flights', 60),
  { type: 'project', id: 'p5', fields: { objective_id: null, title: 'Fix the bike', state: 'active', start: '2026-10-15', end: '2027-01-05' } },
  task('t51', 'p5', 'Order a new chain', 30),
  task('t52', 'p5', 'True the back wheel', 90),
  task('t53', 'p5', 'Fit the chain', 60),
  { type: 'task', id: 'o1', fields: { kind: 'one_off', title: 'Book the boiler service', estimate_min: 30, schedule: { type: 'once', from: '2026-12-28' }, next_due: '2026-12-28' } },
  { type: 'task', id: 'i1', fields: { kind: 'inbox', title: 'Ask the neighbours about the fence', order: 1 } },
  { type: 'memo', id: 'note:m1', fields: { title: 'Paint colours', saved_on: '2026-12-10', home: { type: 'practice', id: 'pr9' } } },
];

async function open(page: Page, scheme: 'light' | 'dark') {
  await page.emulateMedia({ colorScheme: scheme });
  await page.clock.install({ time: NOW });
  await page.goto(OPT ? `/?kinds=${OPT}` : '/');
  await seed(page, [{ type: 'settings', id: 'settings', fields: { setup_done_at: '2026-01-01T00:00:00.000Z' } }, ...records]);
  await expect(page.locator('[data-layout]')).toHaveCount(1);
}

const nav = (page: Page) => page.getByRole('navigation', { name: 'Main' });
const settle = (page: Page) => page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => {}))));
const shot = async (page: Page, what: string) => {
  await settle(page);
  await page.screenshot({ path: name(what) });
};
const toTop = (l: Locator) => l.evaluate((e) => e.scrollIntoView({ block: 'start' }));

async function goals(page: Page) {
  await nav(page).getByRole('button', { name: 'Goals' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Goals' })).toBeVisible();
  await page.getByRole('button', { name: /^Home/ }).first().click();
  await expect(page.getByRole('button', { name: /^Repaint the bedroom/ })).toBeVisible();
}

async function openNoGoal(page: Page) {
  const head = page.getByRole('button', { name: /^(No goal|Practices with no goal)/ });
  if ((await head.getAttribute('aria-expanded')) !== 'true') await head.click();
  await expect(page.getByRole('button', { name: /^Piano/ })).toBeVisible();
  return head;
}

/** The end of the Home goal's card, wherever each option ends it. */
const homeCard = (page: Page) => page.locator('.card.goal').filter({ has: page.getByRole('button', { name: /^Repaint the bedroom/ }) });

test.describe('phone', () => {
  test.skip(({ isMobile }) => !isMobile);

  for (const scheme of ['dark', 'light'] as const) {
    test(`goals ${scheme}`, async ({ page }) => {
      await open(page, scheme);
      await goals(page);
      // The goal's list from its first row, then the end of its card.
      await toTop(page.getByRole('button', { name: /^Home/ }).first());
      await shot(page, `goals-phone-${scheme}`);
      await homeCard(page).evaluate((e) => e.scrollIntoView({ block: 'end' }));
      await shot(page, `goals-phone-${scheme}-2`);
      if (GROUPED && scheme === 'dark') {
        // Headings run Goals, the goal, its groups, and each group is a heading, not a landmark.
        await expect(page.getByRole('heading', { level: 2, name: 'Home' })).toBeVisible();
        await expect(homeCard(page).getByRole('heading', { level: 3 })).toHaveText(['Projects 2', 'Practices 6']);
        await expect(page.getByRole('region', { name: /^(Projects|Practices)$/ })).toHaveCount(0);
        // Each row says its kind once, straight after its name.
        await expect(page.getByRole('button', { name: /^Walk the dog ?, practice/ })).toBeVisible();
        await expect(page.getByRole('button', { name: /^Clear out the garage ?, project/ })).toBeVisible();
        await expect(page.getByRole('button', { name: 'Add practice to Home' })).toBeVisible();
      }
      if (OPT === 'cs') return;
      // The No goal card: the list the owner sent.
      await toTop(await openNoGoal(page));
      await shot(page, `nogoal-phone-${scheme}`);
    });
  }

  test('goals at the largest text', async ({ page }) => {
    await open(page, 'dark');
    await textSize(page, 53);
    await goals(page);
    await toTop(page.getByRole('button', { name: /^Home/ }).first());
    await shot(page, 'goals-phone-dark-largest');
    // Mid-goal at the practices: their heading in c, stuck while its rows scroll in cs.
    if (OPT === 'cs') await page.getByRole('button', { name: /^Laundry/ }).evaluate((e) => e.scrollIntoView({ block: 'center' }));
    else if (GROUPED) await toTop(homeCard(page).getByRole('heading', { name: /^Practices/ }));
    else await toTop(page.getByRole('button', { name: /^Water the plants/ }));
    await shot(page, 'goals-phone-dark-largest-2');
    if (!FULL) return;
    await toTop(await openNoGoal(page));
    await shot(page, 'nogoal-phone-dark-largest');
  });

  test('project page and practice popup', async ({ page }) => {
    test.skip(OPT === 'cs', 'cs differs from c on the Goals page only');
    for (const scheme of FULL ? (['dark', 'light'] as const) : (['dark'] as const)) {
      await open(page, scheme);
      await goals(page);
      await page.getByRole('button', { name: /^Clear out the garage/ }).click();
      await expect(page.getByRole('heading', { level: 1, name: 'Clear out the garage' })).toBeVisible();
      await shot(page, `project-phone-${scheme}`);
      await nav(page).getByRole('button', { name: 'Goals' }).click();
      await page.getByRole('heading', { level: 1, name: 'Goals' }).waitFor();
      const home = page.getByRole('button', { name: /^Home/ }).first();
      if ((await home.getAttribute('aria-expanded')) !== 'true') await home.click();
      await page.getByRole('button', { name: /^Walk the dog/ }).click();
      await expect(page.getByRole('dialog', { name: 'Walk the dog' })).toBeVisible();
      await shot(page, `practice-phone-${scheme}`);
      await page.keyboard.press('Escape');
    }
    if (!FULL) return;
    // At the largest text, under the long goal's name, so the kind line wraps.
    await page.emulateMedia({ colorScheme: 'dark' });
    await textSize(page, 53);
    await nav(page).getByRole('button', { name: 'Goals' }).click();
    const spanish = page.getByRole('button', { name: new RegExp(`^${LONG}`) }).first();
    if ((await spanish.getAttribute('aria-expanded')) !== 'true') await spanish.click();
    await page.getByRole('button', { name: /^Pass the B1 exam/ }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Pass the B1 exam' })).toBeVisible();
    await shot(page, 'project-phone-dark-largest');
    await nav(page).getByRole('button', { name: 'Goals' }).click();
    await page.getByRole('heading', { level: 1, name: 'Goals' }).waitFor();
    if ((await spanish.getAttribute('aria-expanded')) !== 'true') await spanish.click();
    await page.getByRole('button', { name: /^Spanish lessons/ }).click();
    await expect(page.getByRole('dialog', { name: 'Spanish lessons' })).toBeVisible();
    await shot(page, 'practice-phone-dark-largest');
  });

  test('plan', async ({ page }) => {
    test.skip(OPT === 'cs', 'cs differs from c on the Goals page only');
    await open(page, 'dark');
    await nav(page).getByRole('button', { name: 'Plan' }).click();
    await toTop(page.getByRole('region', { name: 'Projects in this stretch' }));
    await shot(page, 'plan-phone-dark');
    await page.getByRole('region', { name: 'Practices' }).evaluate((e) => e.scrollIntoView({ block: 'end' }));
    await shot(page, 'plan-phone-dark-2');
    if (!FULL) return;
    await page.emulateMedia({ colorScheme: 'light' });
    await shot(page, 'plan-phone-light-2');
    await page.emulateMedia({ colorScheme: 'dark' });
    await textSize(page, 53);
    await toTop(page.getByRole('region', { name: 'Practices' }));
    await shot(page, 'plan-phone-dark-largest');
  });

  test("the stretch plan's Goals step", async ({ page }) => {
    test.skip(!FULL, 'main and c only');
    await open(page, 'dark');
    await nav(page).getByRole('button', { name: 'Plan' }).click();
    await planStretch(page);
    const home = page.getByRole('region', { name: 'Home' });
    await expect(home).toBeVisible();
    // Past the toast that planning started.
    await page.clock.runFor(10_000);
    await expect(page.getByText(/^Planning until/)).toHaveCount(0);
    await toTop(page.getByRole('heading', { name: /Are these still your goals/ }));
    await shot(page, 'goalsstep-phone-dark');
    await toTop(page.getByRole('region', { name: 'No goal' }));
    await shot(page, 'goalsstep-phone-dark-2');
  });
});

test.describe('desktop', () => {
  test.skip(({ isMobile }) => !!isMobile);
  test.use({ viewport: { width: 1440, height: 900 } });

  for (const scheme of ['light', 'dark'] as const) {
    test(`goals ${scheme}`, async ({ page }) => {
      test.skip(OPT === 'cs', 'cs differs from c on the phone only');
      await open(page, scheme);
      await goals(page);
      await shot(page, `goals-desktop-${scheme}`);
      // The second goal and the No goal card, both open.
      await page.getByRole('button', { name: new RegExp(`^${LONG}`) }).first().click();
      const head = await openNoGoal(page);
      await head.evaluate((e) => e.closest('.nogoal')!.scrollIntoView({ block: 'end' }));
      await shot(page, `nogoal-desktop-${scheme}`);
    });
  }

  test('today', async ({ page }) => {
    test.skip(!!OPT, 'Today draws kinds by their edges in every option');
    await open(page, 'dark');
    await todayRead(page, false);
    await shot(page, 'today-desktop-dark');
  });

  test('search', async ({ page }) => {
    test.skip(OPT === 'cs', 'cs differs from c on the Goals page only');
    for (const scheme of FULL ? (['dark', 'light'] as const) : (['dark'] as const)) {
      await open(page, scheme);
      await nav(page).getByRole('button', { name: /^Search/ }).click();
      // Tasks and places together: a project's task, a one off, an Inbox item, projects, practices and a goal.
      await page.getByRole('combobox', { name: 'Search' }).fill('the');
      const results = page.getByRole('listbox', { name: 'Search results' });
      await expect(results.getByRole('option', { name: /^Clear out the garage/ })).toBeVisible();
      await shot(page, `search-desktop-${scheme}`);
      if (scheme !== 'dark' || !FULL) continue;
      // Every place, and the selection on a practice's row.
      await results.getByRole('option', { name: /^Show all \d+ goals/ }).click();
      await expect(results.getByRole('option', { name: /^Walk the dog/ })).toBeVisible();
      await page.getByRole('combobox', { name: 'Search' }).focus();
      for (let i = 0; i < 20; i++) {
        const lit = await results.locator('[aria-selected="true"]').getAttribute('aria-label');
        if (lit && /Practice/.test(lit)) break;
        await page.keyboard.press('ArrowDown');
      }
      await shot(page, 'search-desktop-dark-practice');
    }
  });

  test('capture', async ({ page }) => {
    test.skip(!FULL, 'main and c only');
    for (const scheme of ['dark', 'light'] as const) {
      await open(page, scheme);
      await nav(page).getByRole('button', { name: /Capture/ }).click();
      await page.keyboard.type('the');
      await expect(page.getByRole('dialog', { name: 'Capture' }).getByText('Call the family')).toBeVisible();
      await shot(page, `capture-desktop-${scheme}`);
    }
  });

  test('plan', async ({ page }) => {
    test.skip(!FULL, 'main and c only');
    await open(page, 'dark');
    await nav(page).getByRole('button', { name: 'Plan' }).click();
    await expect(page.getByRole('region', { name: 'Practices' })).toBeVisible();
    await shot(page, 'plan-desktop-dark');
  });

  test("the stretch plan's Goals step and a note's Belongs to", async ({ page }) => {
    test.skip(!FULL, 'main and c only');
    await open(page, 'light');
    await nav(page).getByRole('button', { name: 'Plan' }).click();
    await planStretch(page);
    const home = page.getByRole('region', { name: 'Home' });
    await expect(home).toBeVisible();
    await page.clock.runFor(10_000);
    await expect(page.getByText(/^Planning until/)).toHaveCount(0);
    await toTop(page.getByRole('heading', { name: /Are these still your goals/ }));
    await shot(page, 'goalsstep-desktop-light');
    await open(page, 'dark');
    await nav(page).getByRole('button', { name: 'Notes' }).click();
    await page.getByRole('button', { name: /^Paint colours/ }).first().click();
    const popup = page.getByRole('dialog', { name: /^Note: / });
    await expect(popup).toBeVisible();
    await shot(page, 'belongs-desktop-dark');
    await popup.getByRole('combobox', { name: 'Belongs to' }).or(popup.getByRole('button', { name: /^Belongs to/ })).first().click();
    await expect(page.getByRole('listbox', { name: 'Belongs to' })).toBeVisible();
    await page.keyboard.type('the');
    // Down to where projects end and practices start.
    await page.getByRole('listbox', { name: 'Belongs to' }).getByRole('group', { name: 'Practices' }).evaluate((e) => e.scrollIntoView({ block: 'end' }));
    await shot(page, 'belongs-desktop-dark-2');
  });
});
