// Folds and screen changes move a little, at desktop size in Chromium and phone size in WebKit: a fold's height eases
// open and shut, revealing its content at its own height (components/ds/Fold.tsx); done tasks that Show done brings
// fade in, in that list only; and as the screen changes the new page fades in over the page left, which stays drawn
// under it until it has, between tabs and into a page and back out of one (app/motion.ts). Each ends with nothing left
// running and focus where it was or on the new page, the page takes taps while it fades in, and with reduced motion
// nothing runs at all. No fixed waits: each waits on the motion's own end, or holds it where the test looks.
import { expect, test } from './platform';
import type { Page } from '@playwright/test';
import { openSeeded, pane } from './seed';
import type { Seed } from './seed';

test.use({ timezoneId: 'America/Chicago' });

const NOW = new Date('2026-11-02T20:00:00Z'); // Monday 2pm

const records: Seed[] = [
  { type: 'objective', id: 'g1', fields: { title: 'Learn to bake bread', state: 'active' } },
  { type: 'project', id: 'p1', fields: { objective_id: 'g1', title: 'Bake a sourdough loaf', state: 'active', start: '2026-10-01', end: '2026-12-15' } },
  { type: 'milestone', id: 'm1', fields: { project_id: 'p1', title: 'First loaf', due: '2026-11-20' } },
  { type: 'milestone', id: 'm2', fields: { project_id: 'p1', title: 'Second loaf', due: '2026-12-10' } },
  { type: 'task', id: 't1', fields: { kind: 'project', project_id: 'p1', milestone_id: 'm1', title: 'Shape the dough', estimate_min: 60 } },
  { type: 'task', id: 't2', fields: { kind: 'project', project_id: 'p1', milestone_id: 'm1', title: 'Feed the starter', estimate_min: 30, done_at: '2026-10-20T15:00:00Z' } },
  { type: 'task', id: 't3', fields: { kind: 'project', project_id: 'p1', milestone_id: 'm2', title: 'Buy rye flour', estimate_min: 15, done_at: '2026-10-21T15:00:00Z' } },
  { type: 'task', id: 'i1', fields: { kind: 'inbox', title: 'Book the car service' } },
];

/** A goal with more projects than the window is tall. */
const tall: Seed[] = [
  { type: 'objective', id: 'g2', fields: { title: 'Fix up the house', state: 'active' } },
  ...Array.from({ length: 30 }, (_, i): Seed => ({
    type: 'project',
    id: `h${i}`,
    fields: { objective_id: 'g2', title: `Room ${i + 1}`, state: 'active', start: '2026-10-01', end: '2026-12-15' },
  })),
];

declare global {
  interface Window {
    /** What moved since the page opened: folds that started to, rows that faded in, and pages that came in. */
    motion: { folds: number; arrived: string[]; screens: { page: string | null; way: string | undefined; focus: string | null; drawn: boolean }[] };
  }
}

/**
 * Counts each fold's transition as it starts, each row's fade in with its text, and each page as it starts to come in,
 * with the way it came and whether its screen had drawn.
 */
async function watchMotion(page: Page) {
  await page.addInitScript(() => {
    window.motion = { folds: 0, arrived: [], screens: [] };
    document.addEventListener('transitionrun', (e) => {
      // Sections only, not a line inside a button that shows only while its section is shut or open.
      const fold = e.target as Element;
      if (fold.classList?.contains('foldbox') && !fold.closest('button') && (e as TransitionEvent).propertyName === 'grid-template-rows') window.motion.folds++;
    });
    document.addEventListener('animationstart', (e) => {
      const el = e.target as HTMLElement;
      if (el.hasAttribute?.('data-arrive')) window.motion.arrived.push(el.textContent ?? '');
      if (!el.classList?.contains('pane')) return;
      const drawn = !!el.querySelector(':scope > :not(.backbtn)');
      window.motion.screens.push({ page: el.getAttribute('aria-label'), way: el.dataset.enter, focus: document.activeElement?.getAttribute('aria-label') ?? null, drawn });
    });
  });
}

/** Holds the page coming in where it is, once it has started, so a test can look and tap mid-way; `go` lets it run on. */
async function holdPage(page: Page) {
  await page.waitForFunction(() => document.querySelector('.pane[data-enter]')?.getAnimations().some((a) => a.playState === 'running'));
  await page.evaluate(() => document.querySelector('.pane[data-enter]')!.getAnimations().forEach((a) => a.pause()));
  return { go: () => page.evaluate(() => document.querySelectorAll<HTMLElement>('.pane').forEach((p) => p.getAnimations().forEach((a) => a.play()))) };
}

/** Holds a fold's motion `ms` in, once it has started; `go` lets it run on. */
async function holdFold(page: Page, selector: string, ms: number) {
  await page.waitForFunction((s) => document.querySelector(s)?.getAnimations().some((a) => a.playState === 'running'), selector);
  await page.evaluate(
    ([s, at]) => {
      const box = document.querySelector(s)!;
      for (const a of [box, box.firstElementChild!].flatMap((el) => el.getAnimations())) {
        a.pause();
        a.currentTime = at;
      }
    },
    [selector, ms] as const,
  );
  return { go: () => page.evaluate(() => document.getAnimations().forEach((a) => a.play())) };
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

async function openGoals(page: Page, more: Seed[] = []) {
  await watchMotion(page);
  await page.clock.install({ time: NOW });
  await openSeeded(page, [...records, ...more]);
  await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'Goals' }).click();
  await expect(pane(page, 'Goals').getByRole('heading', { level: 1, name: 'Goals' })).toBeVisible();
  expect(await stillRunning(page)).toBe(0);
}

const box = (page: Page, selector: string) => page.evaluate((s) => document.querySelector(s)!.getBoundingClientRect().height, selector);

test('a fold eases open and shut, revealing its content at its own height, keeping it until it has shut, with focus left on its button', async ({ page }) => {
  await openGoals(page);
  const goal = pane(page, 'Goals').getByRole('button', { name: /^Learn to bake bread/ });
  const fold = pane(page, 'Goals').locator('.goal > .foldbox');
  const row = '.pane:not([aria-hidden="true"]) .goal > .foldbox .foldin > :first-child';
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
  const [rest, full] = [await box(page, row), await box(page, '.goal > .foldbox')];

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

  // Part way open, the fold is part of its height and what's in it is at its own: revealed, not squeezed.
  await page.keyboard.press('Enter');
  const held = await holdFold(page, '.goal > .foldbox', 60);
  const part = await box(page, '.goal > .foldbox');
  expect(part).toBeGreaterThan(0);
  expect(part).toBeLessThan(full);
  expect(await box(page, row)).toBe(rest);
  await held.go();
  expect(await stillRunning(page)).toBe(0);
});

test('a second tap while a fold moves turns it around from where it is', async ({ page }) => {
  await openGoals(page);
  const goal = pane(page, 'Goals').getByRole('button', { name: /^Learn to bake bread/ });
  const fold = pane(page, 'Goals').locator('.goal > .foldbox');
  await goal.click();
  const held = await holdFold(page, '.goal > .foldbox', 60);
  await expect(fold).toHaveAttribute('data-moving');
  const part = await box(page, '.goal > .foldbox');
  await goal.click();
  await expect(goal).toHaveAttribute('aria-expanded', 'false');
  // Shutting from where it was, not from open or shut.
  const turned = await box(page, '.goal > .foldbox');
  expect(turned).toBeGreaterThan(0);
  expect(turned).toBeLessThanOrEqual(part + 1);
  await held.go();
  expect(await stillRunning(page)).toBe(0);
  await expect(fold).toBeHidden();
  await goal.click();
  expect(await stillRunning(page)).toBe(0);
  await expect(pane(page, 'Goals').getByRole('button', { name: /^Bake a sourdough loaf/ })).toBeVisible();
});

test('a fold taller than the window opens and shuts at once', async ({ page }) => {
  await openGoals(page, tall);
  // A frame after the tap: the short fold still moves, the tall one has opened.
  const movingAfterTap = (name: string) =>
    page.evaluate(async (name) => {
      const goal = [...document.querySelectorAll<HTMLElement>('.pane:not([aria-hidden="true"]) .goal')].find((g) => g.textContent!.includes(name))!;
      goal.querySelector<HTMLButtonElement>('button[aria-expanded]')!.click();
      await new Promise(requestAnimationFrame);
      await new Promise(requestAnimationFrame);
      return goal.querySelector(':scope > .foldbox')!.hasAttribute('data-moving');
    }, name);
  expect(await movingAfterTap('Learn to bake bread')).toBe(true);
  expect(await movingAfterTap('Fix up the house')).toBe(false);
  await expect(pane(page, 'Goals').getByRole('button', { name: /^Room 30/ })).toBeVisible();
  expect(await movingAfterTap('Fix up the house')).toBe(false);
  expect(await stillRunning(page)).toBe(0);
});

test('done tasks Show done brings fade in, in that list only, and Hide done takes them away at once', async ({ page }, info) => {
  await openGoals(page);
  await pane(page, 'Goals').getByRole('button', { name: /^Learn to bake bread/ }).click();
  await pane(page, 'Goals').getByRole('button', { name: /^Bake a sourdough loaf/ }).click();
  if (info.project.name === 'phone') await expect(page.getByRole('heading', { level: 1, name: 'Bake a sourdough loaf' })).toBeVisible();
  expect(await stillRunning(page)).toBe(0);
  const [first, second] = [page.getByRole('group', { name: 'Milestone: First loaf' }), page.getByRole('group', { name: 'Milestone: Second loaf' })];
  await page.getByRole('button', { name: 'Second loaf tasks' }).click();
  await expect(second.getByRole('button', { name: 'Show 1 done' })).toBeVisible();
  expect(await stillRunning(page)).toBe(0);
  await first.getByRole('button', { name: 'Show 1 done' }).click();
  await expect(first.getByRole('checkbox', { name: 'Feed the starter done' })).toBeVisible();
  // One choice for every list, so the other's shows too, at once.
  await expect(second.getByRole('checkbox', { name: 'Buy rye flour done' })).toBeVisible();
  await expect.poll(() => page.evaluate(() => window.motion.arrived)).toEqual([expect.stringContaining('Feed the starter')]);
  expect(await stillRunning(page)).toBe(0);
  await expect(page.locator('[data-arrive]')).toHaveCount(0);
  await first.getByRole('button', { name: 'Hide done' }).click();
  await expect(first.getByRole('checkbox', { name: 'Feed the starter done' })).toHaveCount(0);
  expect(await stillRunning(page)).toBe(0);
  expect(await page.evaluate(() => window.motion.arrived.length)).toBe(1);
});

test('the new page fades in over the page left, between tabs and into a page and back, taking taps and focus as it does', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  await openGoals(page);
  const nav = page.getByRole('navigation', { name: 'Main' });
  const screens = () => page.evaluate(() => window.motion.screens);
  const leaving = page.locator('.pane[data-leave]');

  await nav.getByRole('button', { name: 'Inbox' }).click();
  await expect(pane(page, 'Inbox')).toBeVisible();
  expect(await stillRunning(page)).toBe(0);
  // A first visit fades in only if its screen draws within --dur-medium, as the Mac app's first reads may not.
  expect((await screens()).filter((s) => s.page === 'Inbox').map((s) => s.way)).not.toContain('forward');
  await expect(pane(page, 'Inbox')).not.toHaveAttribute('data-enter');
  await expect(leaving).toHaveCount(0);

  // Back on a tab shown before, its page has focus as it starts to come in, over Inbox's, which is still drawn under it
  // but out of reach, and it takes a tap mid-way.
  const goal = pane(page, 'Goals').getByRole('button', { name: /^Learn to bake bread/ });
  await nav.getByRole('button', { name: 'Goals' }).click();
  const held = await holdPage(page);
  await expect(pane(page, 'Goals')).toBeFocused();
  await expect(leaving).toHaveAttribute('aria-label', 'Inbox');
  await expect(leaving).toBeVisible();
  await expect(leaving).toHaveAttribute('aria-hidden', 'true');
  await expect(leaving).toHaveAttribute('inert');
  // What Inbox floats over itself, its Process button docked over the list on phone, goes under Goals with the rest of
  // it.
  if (phone) {
    const floated = await leaving.locator('.tray').evaluate((button) => {
      const r = button.getBoundingClientRect();
      // Inert and untouchable as it is, a tap finds what's drawn on top only once it can land on the page left too.
      const left = button.closest<HTMLElement>('.pane')!;
      left.inert = false;
      left.style.pointerEvents = 'auto';
      const top = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
      left.style.pointerEvents = '';
      left.inert = true;
      return top?.closest('.pane')?.getAttribute('aria-label');
    });
    expect(floated).toBe('Goals');
  }
  await expect.poll(async () => (await screens()).at(-1)).toMatchObject({ page: 'Goals', way: 'tab', focus: 'Goals' });
  const at = (await goal.boundingBox())!;
  await page.mouse.click(at.x + at.width / 2, at.y + at.height / 2);
  await expect(goal).toHaveAttribute('aria-expanded', 'true');
  await held.go();
  expect(await stillRunning(page)).toBe(0);
  await expect(leaving).toHaveCount(0);
  await expect(pane(page, 'Inbox')).toHaveCount(0);

  // A second tap on the tab bar while a page comes in lands where it says.
  await nav.getByRole('button', { name: 'Inbox' }).click();
  const inbox = await holdPage(page);
  await nav.getByRole('button', { name: 'Today' }).click();
  await inbox.go();
  expect(await stillRunning(page)).toBe(0);
  await expect(pane(page, 'Today')).toBeVisible();
  await expect(pane(page, 'Inbox')).toHaveCount(0);
  await expect(leaving).toHaveCount(0);

  // Back to the tab being left, while the new page comes in over it: its page shows again, and the other goes.
  await nav.getByRole('button', { name: 'Inbox' }).click();
  const again = await holdPage(page);
  await nav.getByRole('button', { name: 'Today' }).click();
  await again.go();
  expect(await stillRunning(page)).toBe(0);
  await expect(pane(page, 'Today')).toBeVisible();
  await expect(pane(page, 'Inbox')).toHaveCount(0);
  await expect(leaving).toHaveCount(0);

  // Into a project's page and back out of it: on phone from its row on Goals; on desktop, where Goals opens it in
  // place, from Search. Going back, a still copy of the project's page stays under Goals until Goals has come in.
  await nav.getByRole('button', { name: 'Goals' }).click();
  await expect(leaving).toHaveCount(0);
  const before = (await screens()).length;
  if (phone) {
    await pane(page, 'Goals').getByRole('button', { name: /^Bake a sourdough loaf/ }).click();
  } else {
    await nav.getByRole('button', { name: /^Search/ }).click();
    await page.getByRole('combobox', { name: 'Search' }).fill('sourdough');
    await page.getByRole('listbox', { name: 'Search results' }).getByRole('option', { name: /^Bake a sourdough loaf/ }).click();
  }
  await expect(page.getByRole('heading', { level: 1, name: 'Bake a sourdough loaf' })).toBeVisible();
  expect(await stillRunning(page)).toBe(0);
  // Forward, if it faded at all: a page opened for the first time fades in only if it draws within --dur-medium.
  expect((await screens()).slice(before).filter((s) => s.way !== 'forward')).toEqual([]);
  await page.getByRole('button', { name: 'Back to Goals' }).click();
  const back = await holdPage(page);
  await expect(leaving).toHaveCount(1);
  await expect(leaving).toContainText('Bake a sourdough loaf');
  await expect(leaving).not.toHaveAttribute('aria-label');
  await expect(leaving).toHaveAttribute('aria-hidden', 'true');
  await back.go();
  await expect(pane(page, 'Goals').getByRole('heading', { level: 1, name: 'Goals' })).toBeVisible();
  expect(await stillRunning(page)).toBe(0);
  await expect(leaving).toHaveCount(0);
  await expect.poll(async () => (await screens()).at(-1)).toMatchObject({ page: 'Goals', way: 'back' });
  // No page came in before its screen had drawn.
  expect((await screens()).filter((s) => !s.drawn)).toEqual([]);
});

test("a page whose screen's code is still coming isn't faded in empty: it shows once drawn, and the page left goes", async ({ page }, info) => {
  // The code of One offs, on phone More, waits until the test lets it come, as on a slow first load.
  let release!: () => void;
  const coming = new Promise<void>((resolve) => (release = resolve));
  await page.route(info.project.name === 'phone' ? /\/app\/MorePage\.tsx/ : /\/screens\/oneoffs\/index\.tsx/, async (route) => {
    await coming;
    await route.continue();
  });
  await openGoals(page);
  await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: /^One offs|^More/ }).click();
  release();
  await expect(page.getByRole('heading', { level: 1, name: /^One offs|^More/ })).toBeVisible();
  expect(await stillRunning(page)).toBe(0);
  await expect(page.locator('.pane[data-leave]')).toHaveCount(0);
  expect((await page.evaluate(() => window.motion.screens)).filter((s) => !s.drawn)).toEqual([]);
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
  await expect(page.locator('.pane[data-leave]')).toHaveCount(0);
  // Goals is out of the layout at once, read with the page as it is, not waited for.
  expect(await page.evaluate(() => [...document.querySelectorAll<HTMLElement>('.pane')].filter((p) => getComputedStyle(p).display !== 'none').map((p) => p.getAttribute('aria-label')))).toEqual(['Inbox']);
  expect(await page.evaluate(() => ({ folds: window.motion.folds, screens: window.motion.screens.length }))).toEqual({ folds: 0, screens: 0 });
  expect(await stillRunning(page)).toBe(0);
});
