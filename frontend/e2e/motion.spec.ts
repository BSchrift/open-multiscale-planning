// Folds and screen changes move a little, at desktop size in Chromium and phone size in WebKit: a fold's height eases
// open and shut (components/ds/Fold.tsx), and as the screen changes the new page fades in, between tabs and into a
// page and back out of one (app/motion.ts). Each ends with nothing left running and focus where it was or on the new
// page, the page takes taps while it fades in, and with reduced motion nothing runs at all. No fixed waits: each waits
// on the motion's own end.
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { openSeeded, pane } from './seed';
import type { Seed } from './seed';

test.use({ timezoneId: 'America/Chicago' });

const NOW = new Date('2026-11-02T20:00:00Z'); // Monday 2pm

const records: Seed[] = [
  { type: 'objective', id: 'g1', fields: { title: 'Learn to bake bread', state: 'active' } },
  { type: 'project', id: 'p1', fields: { objective_id: 'g1', title: 'Bake a sourdough loaf', state: 'active', start: '2026-10-01', end: '2026-12-15' } },
  { type: 'milestone', id: 'm1', fields: { project_id: 'p1', title: 'First loaf', due: '2026-11-20' } },
  { type: 'task', id: 't1', fields: { kind: 'project', project_id: 'p1', milestone_id: 'm1', title: 'Shape the dough', estimate_min: 60 } },
  { type: 'task', id: 't2', fields: { kind: 'project', project_id: 'p1', milestone_id: 'm1', title: 'Feed the starter', estimate_min: 30, done_at: '2026-10-20T15:00:00Z' } },
];

declare global {
  interface Window {
    /** What moved since the test last asked: folds and lists that started to, and pages that came in, with the way. */
    motion: { folds: number; lists: number; screens: { page: string | null; way: string | undefined; focus: string | null }[] };
  }
}

/** Counts each fold's and list's transition as it starts, and each page as it starts to come in, with the way it came. */
async function watchMotion(page: Page) {
  await page.addInitScript(() => {
    window.motion = { folds: 0, lists: 0, screens: [] };
    document.addEventListener('transitionrun', (e) => {
      if ((e.target as Element).classList?.contains('foldbox') && (e as TransitionEvent).propertyName === 'grid-template-rows') window.motion.folds++;
      if ((e.target as Element).hasAttribute?.('data-fold-list') && (e as TransitionEvent).propertyName === 'height') window.motion.lists++;
    });
    document.addEventListener('animationstart', (e) => {
      const pane = e.target as HTMLElement;
      if (!pane.classList?.contains('pane')) return;
      window.motion.screens.push({ page: pane.getAttribute('aria-label'), way: pane.dataset.enter, focus: document.activeElement?.getAttribute('aria-label') ?? null });
    });
  });
}

/** Holds the page coming in where it is, once it has started, so a test can tap it mid-way; `go` lets it run on. */
async function holdPage(page: Page) {
  await page.waitForFunction(() => document.querySelector('.pane[data-enter]')?.getAnimations().some((a) => a.playState === 'running'));
  await page.evaluate(() => document.querySelector('.pane[data-enter]')!.getAnimations().forEach((a) => a.pause()));
  return { go: () => page.evaluate(() => document.querySelectorAll<HTMLElement>('.pane').forEach((p) => p.getAnimations().forEach((a) => a.play()))) };
}

/**
 * Waits for every motion that ends to end, then says how many are still running, which should be none. The 0.01ms
 * transitions shell.css gives every colour change with reduced motion aren't motion, and WebKit leaves some at their
 * start, so they don't count.
 */
async function stillRunning(page: Page): Promise<number> {
  return page.evaluate(async () => {
    const finite = () => document.getAnimations().filter((a) => {
      const timing = a.effect?.getComputedTiming();
      return a.playState === 'running' && timing?.endTime !== Infinity && Number(timing?.duration) > 1;
    });
    await Promise.allSettled(finite().map((a) => a.finished));
    await Promise.allSettled(finite().map((a) => a.finished));
    return finite().length;
  });
}

async function openGoals(page: Page) {
  await watchMotion(page);
  await page.clock.install({ time: NOW });
  await openSeeded(page, records);
  await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'Goals' }).click();
  await expect(pane(page, 'Goals').getByRole('heading', { level: 1, name: 'Goals' })).toBeVisible();
  expect(await stillRunning(page)).toBe(0);
}

test('a fold eases open and shut, keeping its content until it has shut, with focus left on its button', async ({ page }) => {
  await openGoals(page);
  const goal = pane(page, 'Goals').getByRole('button', { name: /^Learn to bake bread/ });
  const fold = pane(page, 'Goals').locator('.goal > .foldbox');
  await expect(goal).toHaveAttribute('aria-expanded', 'false');
  await expect(fold).toBeHidden();

  // By keyboard, since WebKit doesn't focus a button it clicks.
  await goal.focus();
  await page.keyboard.press('Enter');
  await expect(goal).toHaveAttribute('aria-expanded', 'true');
  await expect.poll(() => page.evaluate(() => window.motion.folds)).toBe(1);
  expect(await stillRunning(page)).toBe(0);
  await expect(fold).not.toHaveAttribute('data-moving');
  await expect(fold.getByRole('button', { name: /^Bake a sourdough loaf/ })).toBeVisible();
  await expect(goal).toBeFocused();

  await page.keyboard.press('Enter');
  await expect(goal).toHaveAttribute('aria-expanded', 'false');
  // Said shut at once, its content still there while it goes, out of reach.
  await expect(fold).toHaveAttribute('inert');
  await expect.poll(() => page.evaluate(() => window.motion.folds)).toBe(2);
  expect(await stillRunning(page)).toBe(0);
  await expect(fold).toBeHidden();
  await expect(fold).toHaveAttribute('inert');
  await expect(fold.getByRole('button', { name: /^Bake a sourdough loaf/ })).toHaveCount(0);
  await expect(goal).toBeFocused();
});

test('a second tap while a fold moves turns it around', async ({ page }) => {
  await openGoals(page);
  const goal = pane(page, 'Goals').getByRole('button', { name: /^Learn to bake bread/ });
  // Two taps a frame apart, well inside the fold's motion.
  await goal.evaluate((button: HTMLElement) => {
    button.click();
    requestAnimationFrame(() => button.click());
  });
  await expect(goal).toHaveAttribute('aria-expanded', 'false');
  expect(await stillRunning(page)).toBe(0);
  await expect(pane(page, 'Goals').locator('.goal > .foldbox')).toBeHidden();
  await goal.click();
  expect(await stillRunning(page)).toBe(0);
  await expect(pane(page, 'Goals').getByRole('button', { name: /^Bake a sourdough loaf/ })).toBeVisible();
});

test('a list eases to its new height as its done tasks show and hide, then lets go of it', async ({ page }, info) => {
  await openGoals(page);
  await pane(page, 'Goals').getByRole('button', { name: /^Learn to bake bread/ }).click();
  await pane(page, 'Goals').getByRole('button', { name: /^Bake a sourdough loaf/ }).click();
  if (info.project.name === 'phone') await expect(page.getByRole('heading', { level: 1, name: 'Bake a sourdough loaf' })).toBeVisible();
  expect(await stillRunning(page)).toBe(0);
  const milestone = page.getByRole('group', { name: 'Milestone: First loaf' });
  const list = milestone.locator('.mstasks');
  const moved = () => page.evaluate(() => window.motion.lists);
  await milestone.getByRole('button', { name: 'Show 1 done' }).click();
  await expect(milestone.getByRole('checkbox', { name: 'Feed the starter done' })).toBeVisible();
  await expect.poll(moved).toBe(1);
  expect(await stillRunning(page)).toBe(0);
  // Done, it holds no height of its own, so what comes next sizes it.
  await expect(list).not.toHaveAttribute('data-fold-list');
  expect(await list.evaluate((el: HTMLElement) => el.style.height)).toBe('');
  await milestone.getByRole('button', { name: 'Hide done' }).click();
  await expect(milestone.getByRole('checkbox', { name: 'Feed the starter done' })).toHaveCount(0);
  await expect.poll(moved).toBe(2);
  expect(await stillRunning(page)).toBe(0);
  await expect(list).not.toHaveAttribute('data-fold-list');
  expect(await list.evaluate((el: HTMLElement) => el.style.height)).toBe('');
});

test('the new page fades in between tabs and into a page and back, taking taps and focus as it does', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  await openGoals(page);
  const nav = page.getByRole('navigation', { name: 'Main' });
  const screens = () => page.evaluate(() => window.motion.screens);
  await expect.poll(async () => (await screens()).at(-1)).toMatchObject({ page: 'Goals', way: 'tab' });

  await nav.getByRole('button', { name: 'Inbox' }).click();
  await expect(pane(page, 'Inbox')).toBeVisible();
  expect(await stillRunning(page)).toBe(0);
  await expect.poll(async () => (await screens()).at(-1)).toMatchObject({ page: 'Inbox', way: 'tab' });
  await expect(pane(page, 'Inbox')).not.toHaveAttribute('data-enter');

  // Back on a tab shown before, its page has focus as it starts to come in, and takes a tap mid-way.
  const goal = pane(page, 'Goals').getByRole('button', { name: /^Learn to bake bread/ });
  await nav.getByRole('button', { name: 'Goals' }).click();
  const held = await holdPage(page);
  await expect(pane(page, 'Goals')).toBeFocused();
  await expect.poll(async () => (await screens()).at(-1)).toMatchObject({ page: 'Goals', way: 'tab', focus: 'Goals' });
  const box = (await goal.boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await expect(goal).toHaveAttribute('aria-expanded', 'true');
  await held.go();
  expect(await stillRunning(page)).toBe(0);

  // A second tap on the tab bar while a page comes in lands where it says.
  await nav.getByRole('button', { name: 'Inbox' }).click();
  const inbox = await holdPage(page);
  await nav.getByRole('button', { name: 'Today' }).click();
  await inbox.go();
  expect(await stillRunning(page)).toBe(0);
  await expect(pane(page, 'Today')).toBeVisible();
  await expect(pane(page, 'Inbox')).toHaveCount(0);

  // Into a project's page and back out of it: on phone from its row on Goals; on desktop, where Goals opens it in
  // place, from Search.
  await nav.getByRole('button', { name: 'Goals' }).click();
  if (phone) {
    await pane(page, 'Goals').getByRole('button', { name: /^Bake a sourdough loaf/ }).click();
  } else {
    await nav.getByRole('button', { name: /^Search/ }).click();
    await page.getByRole('combobox', { name: 'Search' }).fill('sourdough');
    await page.getByRole('listbox', { name: 'Search results' }).getByRole('option', { name: /^Bake a sourdough loaf/ }).click();
  }
  await expect(page.getByRole('heading', { level: 1, name: 'Bake a sourdough loaf' })).toBeVisible();
  expect(await stillRunning(page)).toBe(0);
  await expect.poll(async () => (await screens()).at(-1)?.way).toBe('forward');
  await page.getByRole('button', { name: 'Back to Goals' }).click();
  await expect(pane(page, 'Goals').getByRole('heading', { level: 1, name: 'Goals' })).toBeVisible();
  expect(await stillRunning(page)).toBe(0);
  await expect.poll(async () => (await screens()).at(-1)).toMatchObject({ page: 'Goals', way: 'back' });
});

test('with reduced motion nothing moves: folds open and shut and the screen changes at once', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await openGoals(page);
  const goal = pane(page, 'Goals').getByRole('button', { name: /^Learn to bake bread/ });
  await goal.click();
  await expect(pane(page, 'Goals').getByRole('button', { name: /^Bake a sourdough loaf/ })).toBeVisible();
  await goal.click();
  await expect(pane(page, 'Goals').locator('.goal > .foldbox')).toBeHidden();
  await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'Inbox' }).click();
  await expect(pane(page, 'Inbox')).toBeVisible();
  expect(await page.evaluate(() => ({ folds: window.motion.folds, screens: window.motion.screens.length }))).toEqual({ folds: 0, screens: 0 });
  expect(await stillRunning(page)).toBe(0);
});


