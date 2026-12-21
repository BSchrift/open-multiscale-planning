import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { seed, textSize } from './seed';
import type { Seed } from './seed';
import { todayRead } from './today';

// Throwaway (kind-marks mock, round 1): screenshots of how each option tells projects from practices. KIND_OPT picks the
// option (a, b, c or d; empty for main's look) and names the files: before-*.png or opt-<x>-*.png in SHOTS_DIR.
test.use({ timezoneId: 'America/Chicago' });
const NOW = new Date('2026-12-16T18:00:00Z'); // Wednesday noon in Chicago.
const OPT = process.env.KIND_OPT ?? '';
const DIR = process.env.SHOTS_DIR!;
const name = (what: string) => `${DIR}/${OPT ? `opt-${OPT}` : 'before'}-${what}.png`;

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
const practice = (id: string, goal: string, title: string, target: number, per: 'day' | 'week' = 'week'): Seed => ({
  type: 'practice',
  id,
  fields: { title, target_min: target, per, state: 'active', objective_id: goal },
});

const records: Seed[] = [
  { type: 'week_plan', id: 'week:2026-12-14', fields: { week_start: '2026-12-14', finished_at: '2026-12-14T14:00:00Z' } },
  { type: 'objective', id: 'g1', fields: { title: 'Home', state: 'active', order: 1 } },
  { type: 'objective', id: 'g2', fields: { title: 'Learn Spanish', state: 'active', order: 2 } },
  practice('pr1', 'g1', 'Water the plants', 90),
  practice('pr2', 'g1', 'Tidy the kitchen', 120),
  practice('pr3', 'g1', 'Laundry', 70),
  practice('pr4', 'g1', 'Walk the dog', 45, 'day'),
  practice('pr5', 'g1', 'Swim', 180),
  practice('pr6', 'g1', 'Sort the post', 30),
  practice('pr7', 'g2', 'Spanish lessons', 150),
  ...session('s1', 'pr4', 14, '07:00', '08:00'),
  ...session('s2', 'pr4', 15, '07:00', '08:00'),
  ...session('s3', 'pr2', 15, '18:00', '18:45'),
  ...session('s4', 'pr7', 14, '19:00', '19:50'),
  ...session('s5', 'pr4', 16, '07:00', '07:45'),
  ...session('s6', 'pr7', 16, '18:00', '18:50', false),
  { type: 'project', id: 'p1', fields: { objective_id: 'g1', title: 'Repaint the bedroom', state: 'active', start: '2026-11-16', end: '2027-01-15' } },
  task('t11', 'p1', 'Buy paint', 120, at(1, '10:00')),
  task('t12', 'p1', 'Sand and fill walls', 120, at(5, '10:00')),
  task('t13', 'p1', 'Paint walls', 120, at(12, '10:00')),
  task('t14', 'p1', 'Paint ceiling', 120),
  { type: 'time_block', id: 'b14', fields: { task_id: 't14', start: at(16, '13:00'), end: at(16, '14:30'), tz: 'America/Chicago' } },
  { type: 'project', id: 'p2', fields: { objective_id: 'g1', title: 'Clear out the garage', state: 'active', start: '2026-10-01', end: '2027-01-10' } },
  task('t21', 'p2', 'Sort boxes', 60, at(2, '10:00')),
  task('t22', 'p2', 'Take bags to recycling', 180),
  task('t23', 'p2', 'Sell old bike', 180),
  task('t24', 'p2', 'Sweep and paint floor', 180),
  { type: 'project', id: 'p3', fields: { objective_id: 'g2', title: 'Pass the B1 exam', state: 'active', start: '2026-12-01', end: '2027-06-30' } },
  task('t31', 'p3', 'Book exam date', 60, at(3, '10:00')),
  task('t32', 'p3', 'Mock exam one', 120),
  task('t33', 'p3', 'Vocabulary lists', 120),
  task('t34', 'p3', 'Listening practice', 120),
  task('t35', 'p3', 'Mock exam two', 120),
];

async function open(page: Page, scheme: 'light' | 'dark') {
  await page.emulateMedia({ colorScheme: scheme });
  await page.clock.install({ time: NOW });
  await page.goto(OPT ? `/?kinds=${OPT}` : '/');
  await seed(page, [{ type: 'settings', id: 'settings', fields: { setup_done_at: '2026-01-01T00:00:00.000Z' } }, ...records]);
  await expect(page.locator('[data-layout]')).toHaveCount(1);
}

async function goals(page: Page) {
  await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'Goals' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Goals' })).toBeVisible();
  await page.getByRole('button', { name: /^Home/ }).first().click();
  await expect(page.getByRole('button', { name: /^Repaint the bedroom/ })).toBeVisible();
}

const settle = (page: Page) => page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => {}))));

test.describe('phone', () => {
  test.skip(({ isMobile }) => !isMobile);

  for (const scheme of ['dark', 'light'] as const) {
    test(`goals ${scheme}`, async ({ page }) => {
      await open(page, scheme);
      await goals(page);
      // The goal's list from its first row, as the owner's screenshot shows it scrolled.
      await page.getByRole('button', { name: /^Home/ }).first().evaluate((e) => e.scrollIntoView({ block: 'start' }));
      await settle(page);
      await page.screenshot({ path: name(`goals-phone-${scheme}`) });
      // Then the end of its list, where each option's Add sits.
      await page.getByRole('button', { name: /^No project/ }).first().evaluate((e) => e.scrollIntoView({ block: 'center' }));
      await settle(page);
      await page.screenshot({ path: name(`goals-phone-${scheme}-2`) });
    });
  }

  test('goals at the largest text', async ({ page }) => {
    await open(page, 'dark');
    await textSize(page, 53);
    await goals(page);
    await page.getByRole('button', { name: /^Home/ }).first().evaluate((e) => e.scrollIntoView({ block: 'start' }));
    await settle(page);
    await page.screenshot({ path: name('goals-phone-dark-largest') });
    await page.getByRole('button', { name: /^Repaint the bedroom/ }).evaluate((e) => e.scrollIntoView({ block: 'center' }));
    await settle(page);
    await page.screenshot({ path: name('goals-phone-dark-largest-2') });
  });

  test('project page, practice popup and plan', async ({ page }) => {
    await open(page, 'dark');
    await goals(page);
    await page.getByRole('button', { name: /^Clear out the garage/ }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Clear out the garage' })).toBeVisible();
    await settle(page);
    await page.screenshot({ path: name('project-phone-dark') });
    await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'Goals' }).click();
    await page.getByRole('heading', { level: 1, name: 'Goals' }).waitFor();
    const home = page.getByRole('button', { name: /^Home/ }).first();
    if ((await home.getAttribute('aria-expanded')) !== 'true') await home.click();
    await page.getByRole('button', { name: /^Walk the dog/ }).click();
    await expect(page.getByRole('dialog', { name: 'Walk the dog' })).toBeVisible();
    await settle(page);
    await page.screenshot({ path: name('practice-phone-dark') });
    await page.keyboard.press('Escape');
    await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'Plan' }).click();
    const practices = page.getByRole('region', { name: 'Practices' });
    await practices.evaluate((e) => e.scrollIntoView({ block: 'center' }));
    await settle(page);
    await page.screenshot({ path: name('plan-phone-dark') });
  });

});

test.describe('desktop', () => {
  test.skip(({ isMobile }) => !!isMobile);

  for (const scheme of ['light', 'dark'] as const) {
    test(`goals ${scheme}`, async ({ page }) => {
      // Tall enough for both goals open.
      await page.setViewportSize({ width: 1360, height: 1320 });
      await open(page, scheme);
      await goals(page);
      await page.getByRole('button', { name: /^Learn Spanish/ }).first().click();
      await settle(page);
      await page.screenshot({ path: name(`goals-desktop-${scheme}`) });
    });
  }

  test('today', async ({ page }) => {
    test.skip(!!OPT, 'Today draws kinds by their edges in every option');
    await open(page, 'dark');
    await todayRead(page, false);
    await settle(page);
    await page.screenshot({ path: name('today-desktop-dark') });
  });

  test('search', async ({ page }) => {
    await open(page, 'dark');
    await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: /^Search/ }).click();
    await page.getByRole('combobox', { name: 'Search' }).fill('the');
    // Its places alone: the three projects and four practices with "the" in their names.
    await page.getByRole('listbox', { name: 'Search results' }).getByRole('option', { name: /^Show all 7/ }).click();
    await expect(page.getByRole('listbox', { name: 'Search results' }).getByRole('option', { name: /Walk the dog/ })).toBeVisible();
    await settle(page);
    await page.screenshot({ path: name('search-desktop-dark') });
  });
});
