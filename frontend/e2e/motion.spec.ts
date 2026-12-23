// Folds and screen changes move a little, at desktop size in Chromium and phone size in WebKit: a fold's height eases
// open and shut, revealing its content at its own height (components/ds/Fold.tsx); done tasks that Show done brings
// fade in, in that list only; and the screen slides as it changes (app/motion.ts). Into a page, the new one pushes in
// from the right over the page left, which moves a third of the way left and dims under it, and back reverses that;
// between tabs, the new page comes in from the side its tab is on and pushes the page left out the other. The page left
// stays drawn, out of reach, until the new one has come in. Each ends with nothing left running and focus where it was
// or on the new page, the page takes taps while it comes in, nothing scrolls sideways, and with reduced motion nothing
// runs at all. No fixed waits: each waits on the motion's own end, or holds it where the test looks.
import { actMidSlide, chooseFromMenu, expect, onMac, test } from './platform';
import type { Locator, Page } from '@playwright/test';
import { openSeeded, pane, startPlanningOnToday, textSize } from './seed';
import type { Seed } from './seed';

test.use({ timezoneId: 'America/Chicago' });
test.beforeEach(({ page }) => actMidSlide(page));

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

/** A page moving, a quarter of the way through its motion: its offset from where it rests, as a share of its width. */
interface Moving {
  way: string | undefined;
  x: number;
  dim: boolean;
  z: number;
  inert: boolean;
}

declare global {
  interface Window {
    /** What moved since the page opened: folds that started to, rows that faded in, and pages that came in. */
    motion: {
      folds: number;
      arrived: string[];
      screens: { page: string | null; way: string | undefined; focus: string | null; drawn: boolean; coming: Moving; leaving: Moving[]; sideways: boolean }[];
    };
    moved: Moved[];
    /** Lets the larger week-fit ring a test holds run on. */
    goRing(): void;
  }
}

/** Something that moved: how long each of its animations lasts, by its own timing, and how far that takes its edges, in pixels. */
interface Moved {
  ms: number[];
  travels: number;
}

/** A duration token in milliseconds as the browser reads it: a computed duration is in seconds, however the stylesheet writes it. */
const token = (page: Page, name: string) =>
  page.evaluate((n) => {
    const probe = document.body.appendChild(document.createElement('i'));
    probe.style.transitionDuration = `var(${n})`;
    const seconds = parseFloat(getComputedStyle(probe).transitionDuration);
    probe.remove();
    return Math.round(seconds * 1000);
  }, name);

/** From now on, notes each thing matching `selector` as it starts to move, before the browser has drawn a frame of it. */
async function watchMoved(page: Page, selector: string) {
  await page.evaluate((s) => {
    window.moved = [];
    const seen = new WeakSet<Element>();
    new MutationObserver(() => {
      for (const el of document.querySelectorAll(s)) {
        const motions = el.getAnimations();
        if (seen.has(el) || !motions.length) continue;
        seen.add(el);
        const ms = motions.map((m) => Number(m.effect!.getComputedTiming().duration));
        const was = motions.map((m) => m.currentTime);
        const edges = (part: number) => {
          motions.forEach((m, i) => (m.currentTime = ms[i]! * part));
          const r = el.getBoundingClientRect();
          return [r.left, r.top, r.right, r.bottom];
        };
        // Short of its end, where it would finish.
        const [from, to] = [edges(0), edges(0.99)];
        motions.forEach((m, i) => (m.currentTime = was[i]!));
        window.moved.push({ ms: ms.map((d) => Math.round(d * 100) / 100), travels: Math.max(...from.map((edge, i) => Math.abs(edge - to[i]!))) });
      }
    }).observe(document, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-enter'] });
  }, selector);
}

/** What has moved since watchMoved, once anything has. */
async function moved(page: Page): Promise<Moved[]> {
  await expect.poll(() => page.evaluate(() => window.moved.length)).toBeGreaterThan(0);
  return page.evaluate(() => window.moved);
}

/**
 * Counts each fold's transition as it starts, each row's fade in with its text, and each page as it starts to come in,
 * with the way it came and whether its screen had drawn. For each page it also stops every page moving at a quarter of
 * the way through, notes where each is, how it's drawn and whether anything scrolls sideways, then lets them run on.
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
      if (!el.classList?.contains('pane') || !el.dataset.enter || (e as AnimationEvent).animationName !== 'screen-in') return;
      const moving = [...document.querySelectorAll<HTMLElement>('.pane[data-enter], .pane[data-leave]')];
      const motions = moving.flatMap((p) => p.getAnimations());
      // As each was: one a test holds stays held.
      const was = motions.map((m) => [m.currentTime, m.playState] as const);
      for (const m of motions) {
        m.pause();
        m.currentTime = 62.5;
      }
      const area = el.parentElement!;
      const from = area.getBoundingClientRect().left + area.clientLeft;
      const at = (p: HTMLElement): Moving => {
        const [r, style] = [p.getBoundingClientRect(), getComputedStyle(p)];
        return { way: p.dataset.enter ?? p.dataset.leave, x: Math.round(((r.left - from) / r.width) * 100), dim: style.filter !== 'none', z: Number(style.zIndex) || 0, inert: p.inert };
      };
      const layout = document.querySelector('[data-layout]')!;
      window.motion.screens.push({
        page: el.getAttribute('aria-label'),
        way: el.dataset.enter,
        focus: document.activeElement?.getAttribute('aria-label') ?? null,
        drawn: !!el.querySelector(':scope > :not(.backbtn)'),
        coming: at(el),
        leaving: moving.filter((p) => p !== el).map(at),
        sideways: layout.scrollWidth > layout.clientWidth || layout.scrollLeft !== 0 || document.documentElement.scrollWidth > innerWidth,
      });
      motions.forEach((m, i) => {
        m.currentTime = was[i]![0] ?? 0;
        if (was[i]![1] !== 'paused') m.play();
      });
    });
  });
}

/** Holds every page moving `ms` into its motion, once the page coming in has started, so a test can look and tap mid-way; `go` lets them run on. */
async function holdPages(page: Page, ms = 125) {
  await page.waitForFunction(() => document.querySelector('.pane[data-enter]')?.getAnimations().some((a) => a.playState === 'running'));
  await page.evaluate((at) => {
    for (const a of [...document.querySelectorAll('.pane')].flatMap((p) => p.getAnimations())) {
      a.pause();
      a.currentTime = at;
    }
  }, ms);
  return { go: () => page.evaluate(() => document.querySelectorAll<HTMLElement>('.pane').forEach((p) => p.getAnimations().forEach((a) => a.play()))) };
}

/** Where a page is, as a share of its width from where it rests, and where its edges are. */
const placed = (page: Page, selector: string) =>
  page.evaluate((s) => {
    const el = document.querySelector<HTMLElement>(s)!;
    const area = el.parentElement!;
    const from = area.getBoundingClientRect().left + area.clientLeft;
    const r = el.getBoundingClientRect();
    return { x: ((r.left - from) / r.width) * 100, shift: r.left - from, left: r.left, right: r.right, from: el.style.getPropertyValue('--from') };
  }, selector);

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

/**
 * Holds the code of One offs, on phone More, until the test lets it come, as on a slow first load: the dev server's file,
 * or a build's.
 */
async function holdCode(page: Page, phone: boolean): Promise<() => void> {
  let release!: () => void;
  const coming = new Promise<void>((resolve) => (release = resolve));
  await page.route(phone ? /\/MorePage[-.]/ : /\/oneoffs(\/index\.tsx|-)/, async (route) => {
    await coming;
    await route.continue();
  });
  return release;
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

/**
 * Taps a control whose fold opens onto a field drawn with autoFocus, and says what has focus while the tap is still being
 * handled, before a frame, not once the fold has opened: only then does an iPhone bring its keyboard, or a date's
 * calendar, up for it. And how much what the fold is in has grown by then, which is nothing, since it eases.
 */
const focusedByTap = (button: Locator) =>
  button.evaluate(async (b) => {
    const heights = () => new Map([...document.querySelectorAll('.foldbox')].map((f) => [f, f.parentElement!.getBoundingClientRect().height]));
    const before = heights();
    (b as HTMLElement).click();
    // React draws the change in a microtask queued as the click was handled.
    await Promise.resolve();
    const at = document.activeElement;
    const fold = at?.closest('.foldbox');
    const field = at instanceof HTMLInputElement ? (at.getAttribute('aria-label') ?? at.labels?.[0]?.textContent) : at?.tagName;
    return { field, grown: fold ? Math.round(heights().get(fold)! - (before.get(fold) ?? 0)) : null };
  });

for (const reducedMotion of ['no-preference', 'reduce'] as const) {
  test.describe(`a field that takes focus as its fold opens has it as the tap is handled, ${reducedMotion === 'reduce' ? 'with reduced motion' : 'before it eases open'}:`, () => {
    test.beforeEach(async ({ page }) => {
      await page.emulateMedia({ reducedMotion });
      await openGoals(page, [{ type: 'task', id: 'o1', fields: { kind: 'one_off', title: 'Tidy the shed', estimate_min: 30 } }]);
    });
    const grown = reducedMotion === 'reduce' ? expect.any(Number) : 0;

    test('New goal, on phone', async ({ page }, info) => {
      test.skip(info.project.name !== 'phone', 'On desktop its field always shows');
      expect(await focusedByTap(page.getByRole('button', { name: 'New goal', exact: true }))).toEqual({ field: 'New goal', grown });
      expect(await stillRunning(page)).toBe(0);
      await expect(page.getByRole('textbox', { name: 'New goal' })).toBeFocused();
    });

    test("a one off's Add date", async ({ page }, info) => {
      const nav = page.getByRole('navigation', { name: 'Main' });
      if (info.project.name === 'phone') await nav.getByRole('button', { name: 'More' }).click();
      await page.getByRole('button', { name: /^One offs/ }).click();
      expect(await focusedByTap(page.getByRole('button', { name: 'Add date for Tidy the shed' }))).toEqual({ field: 'Date', grown });
      expect(await stillRunning(page)).toBe(0);
      await expect(page.getByRole('form', { name: 'Dates for Tidy the shed' }).getByLabel('Date', { exact: true })).toBeFocused();
    });

    test("Date, from Add details on Process's card", async ({ page }, info) => {
      await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: /^Inbox/ }).click();
      await page.getByRole('button', { name: 'Process 1 item' }).click();
      const card = page.getByRole('dialog', { name: 'Process Inbox' });
      await chooseFromMenu(page, 'Date');
      await card.getByRole('button', { name: 'Add details' }).click();
      // macOS's own menu hands its choice back once it has closed, so on the Mac app there's no tap to look in.
      if (onMac) return expect(card.getByLabel('Date', { exact: true })).toBeFocused();
      const date = info.project.name === 'phone' ? page.getByRole('dialog', { name: 'Add details' }).getByRole('button', { name: 'Date' }) : page.getByRole('menuitem', { name: 'Date' });
      // The card is a grid, whose gap beside the form shows at once (Fold.tsx).
      expect(await focusedByTap(date)).toMatchObject({ field: 'Date' });
      expect(await stillRunning(page)).toBe(0);
      await expect(card.getByLabel('Date', { exact: true })).toBeFocused();
    });
  });
}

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

/** Enough to sort that Inbox scrolls. */
const inbox: Seed[] = Array.from({ length: 30 }, (_, i): Seed => ({ type: 'task', id: `in${i}`, fields: { kind: 'inbox', title: `Sort thing ${i + 1}` } }));

test('between tabs the new page slides in from the side its tab is on, pushing the page left out the other, taking taps and focus as it does', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  await openGoals(page, inbox);
  // A page waits up to --dur-medium to draw from its data before it slides in, and after that is just there (the last
  // tests here check the wait, and motion.test.ts the deadline). A slow machine can take longer than that going back to a
  // tab, so here the wait is long enough for every page to slide: what's checked is which way.
  await page.evaluate(() => document.documentElement.style.setProperty('--dur-medium', '2000ms'));
  const nav = page.getByRole('navigation', { name: 'Main' });
  const screens = () => page.evaluate(() => window.motion.screens);
  const leaving = page.locator('.pane[data-leave]');

  // Inbox is left of Goals in the tab bar, and above it in the sidebar. A first visit slides only if its screen draws
  // in time; it's there either way.
  await nav.getByRole('button', { name: /^Inbox/ }).click();
  await expect(pane(page, 'Inbox')).toBeVisible();
  expect(await stillRunning(page)).toBe(0);
  expect((await screens()).filter((s) => s.page === 'Inbox' && s.way !== 'previous')).toEqual([]);
  await expect(leaving).toHaveCount(0);
  // Scrolled, with what Inbox floats over itself on phone, its Process button, where it rests.
  await pane(page, 'Inbox').evaluate((el) => (el.scrollTop = 300));
  const tray = page.locator('.pane[aria-label="Inbox"] .tray');
  const rest = phone ? await tray.boundingBox() : null;

  // To Goals, right of it: Goals comes in from the right, pushing Inbox out to the left, edge to edge. Goals has focus as
  // it starts to come in, and Inbox, still drawn, is out of reach.
  const goal = pane(page, 'Goals').getByRole('button', { name: /^Learn to bake bread/ });
  await nav.getByRole('button', { name: 'Goals' }).click();
  const held = await holdPages(page);
  await expect(pane(page, 'Goals')).toBeFocused();
  await expect(leaving).toHaveAttribute('aria-label', 'Inbox');
  await expect(leaving).toBeVisible();
  await expect(leaving).toHaveAttribute('aria-hidden', 'true');
  await expect(leaving).toHaveAttribute('inert');
  const [goals, left] = [await placed(page, '.pane[data-enter]'), await placed(page, '.pane[data-leave]')];
  expect(goals.x).toBeGreaterThan(0);
  expect(goals.x).toBeLessThan(100);
  expect(left.x).toBeLessThan(0);
  expect(Math.abs(goals.left - left.right)).toBeLessThan(1);
  // Inbox's Process button goes with Inbox, where it was on it.
  if (rest) {
    const now = (await tray.boundingBox())!;
    expect(Math.abs(now.y - rest.y)).toBeLessThan(1);
    expect(Math.abs(now.x - rest.x - left.shift)).toBeLessThan(1);
  }
  await expect.poll(async () => (await screens()).at(-1)).toMatchObject({
    page: 'Goals',
    way: 'next',
    focus: 'Goals',
    coming: { way: 'next', z: 1, dim: false, inert: false },
    leaving: [{ way: 'next', z: 0, dim: false, inert: true }],
    sideways: false,
  });
  const quarter = (await screens()).at(-1)!;
  expect(Math.abs(quarter.coming.x - quarter.leaving[0]!.x - 100)).toBeLessThanOrEqual(1);
  const at = (await goal.boundingBox())!;
  await page.mouse.click(at.x + at.width / 2, at.y + at.height / 2);
  await expect(goal).toHaveAttribute('aria-expanded', 'true');
  await held.go();
  expect(await stillRunning(page)).toBe(0);
  await expect(leaving).toHaveCount(0);
  await expect(pane(page, 'Inbox')).toHaveCount(0);
  const settled = await placed(page, '.pane[aria-label="Goals"]');
  expect([Math.abs(settled.x) < 0.5, settled.from]).toEqual([true, '']);

  // Back to Inbox, left of it: Inbox comes in from the left, pushing Goals out to the right. Inbox draws again from its
  // data before it comes in, which in the Mac app can be after it's in the page, so the change is read once it's over.
  await nav.getByRole('button', { name: /^Inbox/ }).click();
  await expect(pane(page, 'Inbox')).toBeVisible();
  await expect(page.locator('.pane[data-enter], .pane[data-leave]')).toHaveCount(0);
  expect((await screens()).at(-1)).toMatchObject({ page: 'Inbox', way: 'previous', coming: { way: 'previous' }, leaving: [{ way: 'previous', inert: true }], sideways: false });
  const back = (await screens()).at(-1)!;
  expect(back.coming.x).toBeLessThan(0);
  expect(Math.abs(back.leaving[0]!.x - back.coming.x - 100)).toBeLessThanOrEqual(1);

  // Back to the tab being left, while the new page comes in: each turns around from where it is.
  await nav.getByRole('button', { name: 'Goals' }).click();
  await holdPages(page, 40);
  const [going, coming] = [await placed(page, '.pane[aria-label="Inbox"]'), await placed(page, '.pane[aria-label="Goals"]')];
  await nav.getByRole('button', { name: /^Inbox/ }).click();
  const turned = await holdPages(page, 0);
  const [inboxBack, goalsAway] = [await placed(page, '.pane[aria-label="Inbox"]'), await placed(page, '.pane[aria-label="Goals"]')];
  expect(Math.abs(inboxBack.x - going.x)).toBeLessThan(1);
  expect(Math.abs(goalsAway.x - coming.x)).toBeLessThan(1);
  await turned.go();
  expect(await stillRunning(page)).toBe(0);
  await expect(pane(page, 'Inbox')).toBeVisible();
  await expect(pane(page, 'Goals')).toHaveCount(0);
  await expect(leaving).toHaveCount(0);

  // A second tap on the tab bar while a page comes in lands where it says, the first page left going with it.
  await nav.getByRole('button', { name: 'Goals' }).click();
  const first = await holdPages(page);
  await nav.getByRole('button', { name: 'Today' }).click();
  await first.go();
  expect(await stillRunning(page)).toBe(0);
  await expect(pane(page, 'Today')).toBeVisible();
  await expect(pane(page, 'Inbox')).toHaveCount(0);
  await expect(pane(page, 'Goals')).toHaveCount(0);
  await expect(leaving).toHaveCount(0);
  expect((await screens()).filter((s) => s.sideways)).toEqual([]);
});

test('into a page the new one pushes in from the right over the page left, which moves a third of the way left and dims under it, and back reverses it', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  await openGoals(page);
  const screens = () => page.evaluate(() => window.motion.screens);
  const leaving = page.locator('.pane[data-leave]');

  // On phone from its row on Goals; on desktop, where Goals opens it in place, from Search over Goals.
  const before = (await screens()).length;
  if (phone) {
    await pane(page, 'Goals').getByRole('button', { name: /^Learn to bake bread/ }).click();
    await pane(page, 'Goals').getByRole('button', { name: /^Bake a sourdough loaf/ }).click();
  } else {
    await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: /^Search/ }).click();
    await page.getByRole('combobox', { name: 'Search' }).fill('sourdough');
    await page.getByRole('listbox', { name: 'Search results' }).getByRole('option', { name: /^Bake a sourdough loaf/ }).click();
  }
  await expect(page.getByRole('heading', { level: 1, name: 'Bake a sourdough loaf' })).toBeVisible();
  expect(await stillRunning(page)).toBe(0);
  // Forward, if it moved at all: a page opened for the first time comes in only if it draws within --dur-medium. A
  // quarter of the way, the page coming in is over the page left, which has gone less than a third of the way left,
  // dimmed.
  for (const s of (await screens()).slice(before)) {
    expect(s).toMatchObject({ way: 'forward', coming: { way: 'forward', z: 1, dim: false }, leaving: [{ way: 'forward', z: 0, dim: true, inert: true }], sideways: false });
    expect(s.coming.x).toBeGreaterThan(0);
    expect(s.coming.x).toBeLessThan(100);
    expect(s.leaving[0]!.x).toBeLessThan(0);
    expect(s.leaving[0]!.x).toBeGreaterThanOrEqual(-30);
  }

  // Back: a still copy of the project's page slides off to the right over Goals, which comes back from a third of the
  // way left, brightening, live as it does.
  await page.getByRole('button', { name: 'Back to Goals' }).click();
  const back = await holdPages(page);
  await expect(leaving).toHaveCount(1);
  await expect(leaving).toContainText('Bake a sourdough loaf');
  await expect(leaving).not.toHaveAttribute('aria-label');
  await expect(leaving).toHaveAttribute('aria-hidden', 'true');
  await expect(leaving).toHaveAttribute('inert');
  await expect(pane(page, 'Goals')).toBeFocused();
  const [goals, copy] = [await placed(page, '.pane[data-enter]'), await placed(page, '.pane[data-leave]')];
  expect(goals.x).toBeLessThan(0);
  expect(goals.x).toBeGreaterThanOrEqual(-30);
  expect(copy.x).toBeGreaterThan(0);
  await back.go();
  await expect(pane(page, 'Goals').getByRole('heading', { level: 1, name: 'Goals' })).toBeVisible();
  expect(await stillRunning(page)).toBe(0);
  await expect(leaving).toHaveCount(0);
  const s = (await screens()).at(-1)!;
  expect(s).toMatchObject({ page: 'Goals', way: 'back', coming: { way: 'back', z: 0, dim: true, inert: false }, leaving: [{ way: 'back', z: 1, dim: false, inert: true }], sideways: false });
  expect(s.coming.x).toBeLessThan(0);
  expect(s.leaving[0]!.x).toBeGreaterThan(0);
  // No page came in before its screen had drawn.
  expect((await screens()).filter((s) => !s.drawn)).toEqual([]);
});

test('nothing scrolls sideways while pages slide, at the largest text too', async ({ page }, info) => {
  test.skip(info.project.name !== 'phone', "the phone's text sizes");
  await openGoals(page);
  await textSize(page, 53);
  const nav = page.getByRole('navigation', { name: 'Main' });
  await nav.getByRole('button', { name: /^Inbox/ }).click();
  await expect(pane(page, 'Inbox')).toBeVisible();
  await nav.getByRole('button', { name: 'Goals' }).click();
  await expect(pane(page, 'Goals')).toBeVisible();
  await pane(page, 'Goals').getByRole('button', { name: /^Learn to bake bread/ }).click();
  await pane(page, 'Goals').getByRole('button', { name: /^Bake a sourdough loaf/ }).click();
  await page.getByRole('button', { name: 'Back to Goals' }).click();
  await expect(pane(page, 'Goals').getByRole('heading', { level: 1, name: 'Goals' })).toBeVisible();
  expect(await stillRunning(page)).toBe(0);
  const screens = await page.evaluate(() => window.motion.screens);
  expect(screens.map((s) => s.way)).toEqual(expect.arrayContaining(['next', 'back']));
  expect(screens.filter((s) => s.sideways)).toEqual([]);
});

test("a page whose screen's code is still coming doesn't slide in empty: the page left holds still until it has drawn, then goes", async ({ page }, info) => {
  const release = await holdCode(page, info.project.name === 'phone');
  await openGoals(page);
  // Goals stays where it is, under, until the page has something on it: read as the tap is handled, since a page with
  // nothing by --dur-medium is just there once it has.
  const held = await page.evaluate(async () => {
    [...document.querySelectorAll<HTMLElement>('nav[aria-label="Main"] button')].find((b) => /^(One offs|More)/.test(b.textContent!.trim()))!.click();
    // React draws the change in a microtask queued as the click was handled.
    await Promise.resolve();
    const left = document.querySelector<HTMLElement>('.pane[data-leave]');
    return left && { page: left.getAttribute('aria-label'), way: left.dataset.leave, transform: getComputedStyle(left).transform };
  });
  expect(held).toMatchObject({ page: 'Goals', way: '' });
  expect(['none', 'matrix(1, 0, 0, 1, 0, 0)']).toContain(held!.transform);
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
  // Goals is out of the layout at once, read with the page as it is, not waited for, and nothing is moved aside.
  expect(await page.evaluate(() => [...document.querySelectorAll<HTMLElement>('.pane')].filter((p) => getComputedStyle(p).display !== 'none').map((p) => p.getAttribute('aria-label')))).toEqual(['Inbox']);
  expect(await page.evaluate(() => [...document.querySelectorAll<HTMLElement>('.pane')].map((p) => getComputedStyle(p).transform).filter((t) => t !== 'none'))).toEqual([]);
  expect(await page.evaluate(() => ({ folds: window.motion.folds, screens: window.motion.screens.length }))).toEqual({ folds: 0, screens: 0 });
  expect(await stillRunning(page)).toBe(0);
});

// Each lasts as long as its token says, in a build as in development, by the animations' own timing: a build writes 200ms
// as .2s, and code that read the number alone drew 0.2ms of motion. These three take a duration from the stylesheet in
// code, so nothing but a build shows it wrong. CI runs this spec on one at both sizes (e2e/built, and the Mac app's).
test('the page left waits as long as the tokens say for a page still to draw, and a page slides in for as long as they say', async ({ page }, info) => {
  test.skip(onMac, "screens' code isn't fetched over a network the test can hold");
  const phone = info.project.name === 'phone';
  const release = await holdCode(page, phone);
  await openGoals(page);
  // Only the test moves the page's timers on, so a slow machine can't run the wait out. Animations play as they would.
  await page.clock.pauseAt(new Date(NOW.getTime() + 60_000));
  const nav = page.getByRole('navigation', { name: 'Main' });
  await nav.getByRole('button', { name: phone ? /^More/ : /^One offs/ }).click();
  const left = page.locator('.pane[data-leave=""]');
  await expect(left).toHaveAttribute('aria-label', 'Goals');
  await page.clock.runFor((await token(page, '--dur-medium')) - 1);
  await expect(left).toHaveCount(1);
  await page.clock.runFor(1);
  await expect(left).toHaveCount(0);
  release();

  await watchMoved(page, '.pane[data-enter]');
  await nav.getByRole('button', { name: 'Goals' }).click();
  const [slide] = await moved(page);
  expect(slide!.ms).toEqual([await token(page, '--dur-slow')]);
  expect(slide!.travels).toBeGreaterThan(page.viewportSize()!.width / 2);
});

test("Mark done in Process moves the item it's for, for as long as the tokens say", async ({ page }) => {
  await openGoals(page, [{ type: 'task', id: 'i2', fields: { kind: 'inbox', title: 'Fix the gate' } }]);
  await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: /^Inbox/ }).click();
  await page.getByRole('button', { name: 'Process 2 items' }).click();
  const card = page.getByRole('dialog', { name: 'Process Inbox' });
  await expect(card.getByRole('heading', { level: 1, name: 'Book the car service' })).toBeVisible();
  await watchMoved(page, '.pxghost');
  await card.getByRole('button', { name: 'Mark done', exact: true }).click();
  await expect(card.getByRole('heading', { level: 1, name: 'Fix the gate' })).toBeVisible();
  const [medium, fast] = [await token(page, '--dur-medium'), await token(page, '--dur-fast')];
  const gone = await moved(page);
  expect(gone).toHaveLength(1);
  // The item's change alone, or with the time its picture holds and fades (docs/design.md).
  for (const ms of gone[0]!.ms) expect([medium, medium + 2 * fast]).toContain(ms);
  expect(gone[0]!.travels).toBeGreaterThan(8);
  await expect(page.locator('.pxghost')).toHaveCount(0);
});

test('on phone a tapped block on Today grows into its card for as long as the tokens say', async ({ page }, info) => {
  test.skip(info.project.name !== 'phone', "Today's phone layout");
  await page.clock.install({ time: NOW });
  await openSeeded(page, [
    ...records,
    { type: 'week_plan', id: 'week:2026-11-02', fields: { week_start: '2026-11-02', finished_at: '2026-11-02T14:00:00Z' } },
    { type: 'time_block', id: 'b1', fields: { task_id: 't1', start: '2026-11-02T23:00:00Z', end: '2026-11-03T00:00:00Z', tz: 'America/Chicago' } },
  ]);
  // Not the next block within the hour, which Today raises by itself.
  const block = page.getByRole('slider', { name: /^Shape the dough, 5pm to 6pm/ });
  await expect(block).toBeVisible();
  await watchMoved(page, '.cev.raised');
  await block.click();
  const [grown] = await moved(page);
  const medium = await token(page, '--dur-medium');
  expect(grown!.ms.every((ms) => ms === medium), `${grown!.ms} are all ${medium}`).toBe(true);
  expect(grown!.travels).toBeGreaterThan(8);
});

/** Opens planning on Pick tasks, with two one offs to add. */
async function openPick(page: Page) {
  await page.clock.install({ time: NOW });
  const oneOff = (id: string, title: string, estimate_min: number): Seed => ({ type: 'task', id, fields: { kind: 'one_off', title, estimate_min, schedule: { type: 'once' } } });
  await openSeeded(page, [...records, oneOff('o1', 'Buy flour', 30), oneOff('o2', 'Wash the bowls', 60)]);
  await startPlanningOnToday(page);
  await page.getByRole('button', { name: 'Continue to picking tasks' }).click();
  await expect(page.getByRole('heading', { name: /^Pick tasks/ })).toBeVisible();
  expect(await stillRunning(page)).toBe(0);
}

/** Holds the larger week-fit ring `ms` into its time from its first frame, now and each time it starts again; `go` lets it run on. */
async function holdRing(page: Page, ms: number) {
  await page.evaluate((at) => {
    const watch = new MutationObserver(() => {
      const ring = document.querySelector('.fitpop');
      for (const a of ring?.getAnimations({ subtree: true }) ?? []) {
        if (a.playState !== 'running') continue;
        a.pause();
        a.currentTime = Math.min(at, Number(a.effect!.getComputedTiming().endTime));
      }
    });
    watch.observe(document, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['stroke-dasharray'] });
    window.goRing = () => {
      watch.disconnect();
      document.querySelector('.fitpop')?.getAnimations({ subtree: true }).forEach((a) => a.play());
    };
  }, ms);
  return { go: () => page.evaluate(() => window.goRing()) };
}

test('a task added in planning shows the week-fit ring larger for between half and three quarters of a second, taking no taps or focus and moving nothing', async ({ page }) => {
  await openPick(page);
  const small = await page.locator('.planning .fitring').first().boundingBox();
  const add = page.getByRole('button', { name: 'Add 30m to this week: Buy flour' });
  const held = await holdRing(page, 300);
  await add.click();
  const ring = page.locator('.fitpop');
  await expect(ring).toHaveText('+30m');
  const shown = await ring.evaluate((el) => {
    const [own, r] = [el.getAnimations(), el.getBoundingClientRect()];
    return {
      // By its own timing, which a slow machine can't stretch: it's drawn only while this runs.
      life: own.map((a) => Number(a.effect!.getComputedTiming().endTime)),
      sweeps: el.getAnimations({ subtree: true }).filter((a) => !own.includes(a)).map((a) => Number(a.effect!.getComputedTiming().endTime)),
      width: r.width,
      inside: r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight,
      hit: el.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)),
      focus: el.contains(document.activeElement),
      // Out of the page's flow, so nothing makes room for it.
      position: getComputedStyle(el).position,
    };
  });
  expect(shown.life).toHaveLength(1);
  expect(shown.life[0]).toBeGreaterThanOrEqual(500);
  expect(shown.life[0]).toBeLessThanOrEqual(750);
  // The arcs sweep once it has been seen, and have by the time it fades.
  const [medium, slow] = [await token(page, '--dur-medium'), await token(page, '--dur-slow')];
  expect(new Set(shown.sweeps)).toEqual(new Set([medium + slow]));
  expect(medium + slow).toBeLessThanOrEqual(shown.life[0]! - medium);
  expect(shown.width).toBeGreaterThan(3 * small!.width);
  expect(shown).toMatchObject({ inside: true, hit: false, focus: false, position: 'fixed' });

  // Another add while it shows goes on from there: the same ring, at full strength, with its time started again.
  await ring.evaluate((el) => (el.id = 'first'));
  await page.getByRole('button', { name: 'Add 1h to this week: Wash the bowls' }).click();
  await expect(ring).toHaveText('+1h');
  await expect(ring).toHaveCount(1);
  expect(await ring.evaluate((el) => ({ id: el.id, runs: el.getAnimations().length, opacity: getComputedStyle(el).opacity }))).toEqual({ id: 'first', runs: 1, opacity: '1' });
  await held.go();
  await expect(ring).toHaveCount(0);
  expect(await stillRunning(page)).toBe(0);
});

test('on phone at the largest text, with the small week-fit ring scrolled away, the larger one for tasks added in planning keeps off the row each is on', async ({ page }, info) => {
  test.skip(info.project.name !== 'phone', "The phone's text sizes");
  await openPick(page);
  await textSize(page, 53);
  const rowOf = (title: string) => page.locator('li', { has: page.getByRole('button', { name: `Edit task ${title}`, exact: true }) });
  await rowOf('Buy flour').evaluate((el) => el.scrollIntoView({ block: 'start' }));
  await expect(page.locator('.planning .fitring').first()).not.toBeInViewport();
  const held = await holdRing(page, 300);
  const ring = page.locator('.fitpop');
  // The second as the first still shows, its row right under the first's, where the ring went.
  for (const [title, added] of [['Buy flour', '30m'], ['Wash the bowls', '1h']] as const) {
    await page.getByRole('button', { name: `Add ${added} to this week: ${title}` }).click();
    await expect(ring).toHaveText(`+${added}`);
    const [at, row] = [(await ring.boundingBox())!, (await rowOf(title).boundingBox())!];
    expect(at.y >= row.y + row.height || at.y + at.height <= row.y, `the ring at ${at.y} is off ${title} at ${row.y}, ${row.height} tall`).toBe(true);
    expect(at.x).toBeGreaterThanOrEqual(0);
    expect(at.x + at.width).toBeLessThanOrEqual(page.viewportSize()!.width);
  }
  await held.go();
  await expect(ring).toHaveCount(0);
});

test('with reduced motion a task added in planning shows no larger ring', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await openPick(page);
  await page.evaluate(() => {
    window.moved = [];
    new MutationObserver(() => document.querySelector('.fitpop') && window.moved.push({ ms: [], travels: 0 })).observe(document, { childList: true, subtree: true });
  });
  await page.getByRole('button', { name: 'Add 30m to this week: Buy flour' }).click();
  await expect(page.locator('.planning .fdelta')).toHaveText('+30m');
  expect(await page.evaluate(() => window.moved)).toEqual([]);
});
