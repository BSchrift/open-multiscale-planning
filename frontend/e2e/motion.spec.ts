// Folds and screen changes move a little, at desktop size in Chromium and phone size in WebKit: a fold's height eases
// open and shut, revealing its content at its own height (components/ds/Fold.tsx); done tasks that Show done brings
// fade in, in that list only; and the screen slides as it changes (app/motion.ts). Into a page, the new one pushes in
// from the right over the page left, which moves a third of the way left and dims under it, and back reverses that;
// between tabs, the new page comes in from the side its tab is on and pushes the page left out the other. The page left
// stays drawn, out of reach, until the new one has come in. Each ends with nothing left running and focus where it was
// or on the new page, the page takes taps while it comes in, nothing scrolls sideways, and with reduced motion nothing
// runs at all. No fixed waits, and nothing read a number of frames after a tap, which on a busy machine can be after the
// motion has ended: each waits on the motion's own end, or holds it where the test looks from the moment it starts.
import { actMidSlide, chooseFromMenu, expect, onMac, test } from './platform';
import type { Locator, Page } from '@playwright/test';
import { NOW as PICK_NOW, SAMPLE } from './pick-sample';
import { goalCard, openGoal, openSeeded, pane, projectRow, startPlanningOnToday, textSize, unfold, waitForPages } from './seed';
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
  { type: 'project', id: 'p0', fields: { objective_id: 'g1', title: 'Buy a baking stone', state: 'finished', start: '2026-09-01', end: '2026-09-30' } },
  { type: 'task', id: 'i1', fields: { kind: 'inbox', title: 'Book the car service' } },
];

/** More done projects than the window is tall, for Archived. */
const tall: Seed[] = Array.from({ length: 30 }, (_, i): Seed => ({
  type: 'project',
  id: `h${i}`,
  fields: { title: `Room ${i + 1}`, state: 'finished', start: '2026-10-01', end: '2026-10-15' },
}));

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
    /** What a test holds part way (hold, below), and what lets it run on. */
    holding?: { held: Map<Animation, Element>; stop(): void; go(): void };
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
    }).observe(document, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-enter', 'data-leave'] });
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
 * Rows and pages are noted as they're marked to move (app/motion.ts), before the browser draws a frame: by the event that
 * says a motion has started, one that took a single slow frame is over, and no longer marked.
 */
async function watchMotion(page: Page) {
  await page.addInitScript(() => {
    window.motion = { folds: 0, arrived: [], screens: [] };
    document.addEventListener('transitionrun', (e) => {
      // Sections only, not a line inside a button that shows only while its section is shut or open.
      const fold = e.target as Element;
      if (fold.classList?.contains('foldbox') && !fold.closest('button') && (e as TransitionEvent).propertyName === 'grid-template-rows') window.motion.folds++;
    });
    const seen = new WeakSet<Animation>();
    const note = (el: HTMLElement) => {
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
    };
    new MutationObserver(() => {
      for (const row of document.querySelectorAll<HTMLElement>('[data-arrive]')) {
        const [fade] = row.getAnimations();
        if (!fade || seen.has(fade)) continue;
        seen.add(fade);
        window.motion.arrived.push(row.textContent ?? '');
      }
      const page = document.querySelector<HTMLElement>('.pane[data-enter]');
      const slide = page?.getAnimations().find((a) => (a as CSSAnimation).animationName === 'screen-in');
      if (!page || !slide || seen.has(slide)) return;
      seen.add(slide);
      // A turn later: the still copy of a page that back takes away is put in just after the change (leaveCopy).
      queueMicrotask(() => note(page));
    }).observe(document, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-enter', 'data-arrive'] });
  });
}

/**
 * Holds everything `selector` names `ms` into its motion, from the moment `press` starts it and before the browser has
 * drawn a frame of it, so however slow the machine is, it's there for a test to look at and tap. Held by a rate of 0
 * rather than a pause, since a fold plays its own motion once it has been drawn where it starts (Fold.tsx). Held by the
 * time one of `starts` is; `go` lets it all run on. A later hold takes over from one not let go, whose motions stay where
 * they're held until `press` turns them around.
 */
async function hold(page: Page, selector: string, starts: string, ms: number, press: () => Promise<void>) {
  await page.evaluate(
    ([s, at]) => {
      window.holding?.stop();
      const before = [...(window.holding?.held.keys() ?? [])];
      const held = new Map<Animation, Element>();
      const watch = new MutationObserver(() => {
        for (const el of document.querySelectorAll(s)) {
          for (const a of el.getAnimations()) {
            if (held.has(a) || before.includes(a) || a.playState === 'finished') continue;
            held.set(a, el);
            a.playbackRate = 0;
            a.currentTime = at;
          }
        }
      });
      watch.observe(document, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-moving', 'data-shut', 'data-enter', 'data-leave'] });
      window.holding = {
        held,
        stop: () => watch.disconnect(),
        go() {
          watch.disconnect();
          for (const a of [...before, ...held.keys()]) {
            // One that a later change has replaced, or that an earlier go let run out, has nothing left to play.
            if (a.playState === 'idle' || a.playState === 'finished') continue;
            a.playbackRate = 1;
            a.play();
          }
        },
      };
    },
    [selector, ms] as const,
  );
  await press();
  await page.waitForFunction((s) => [...window.holding!.held.values()].some((el) => el.matches(s)), starts);
  return { go: () => page.evaluate(() => window.holding!.go()) };
}

/** Holds the pages a change of screen moves, `ms` in. */
const holdPages = (page: Page, press: () => Promise<void>, ms = 125) => hold(page, '.pane', '.pane[data-enter]', ms, press);

/** Where a page is, as a share of its width from where it rests, and where its edges are. */
const placed = (page: Page, selector: string) =>
  page.evaluate((s) => {
    const el = document.querySelector<HTMLElement>(s)!;
    const area = el.parentElement!;
    const from = area.getBoundingClientRect().left + area.clientLeft;
    const r = el.getBoundingClientRect();
    return { x: ((r.left - from) / r.width) * 100, shift: r.left - from, left: r.left, right: r.right, from: el.style.getPropertyValue('--from') };
  }, selector);

/** Holds a fold's motion, its height's and its content's, `ms` in. */
const holdFold = (page: Page, selector: string, ms: number, press: () => Promise<void>) => hold(page, `${selector}, ${selector} > .foldin`, selector, ms, press);

/**
 * Waits for every motion that ends to end, then says how many are still running, which should be none. A fold's counts
 * from the tap, before its time has started (Fold.tsx). The 0.01ms transitions shell.css gives every colour change with
 * reduced motion aren't motion, and WebKit leaves some at their start, so they don't count.
 */
async function stillRunning(page: Page): Promise<number> {
  return page.evaluate(async () => {
    const finite = () => document.getAnimations().filter((a) => {
      const timing = a.effect?.getComputedTiming();
      return (a.playState === 'running' || a.playState === 'paused') && timing?.endTime !== Infinity && Number(timing?.duration) > 1;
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

async function openPlan(page: Page, more: Seed[] = []) {
  await watchMotion(page);
  await page.clock.install({ time: NOW });
  await openSeeded(page, [...records, ...more]);
  await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'Plan' }).click();
  await expect(goalCard(page, 'Learn to bake bread')).toBeVisible();
  expect(await stillRunning(page)).toBe(0);
}

/** Archived, on Plan under its cards: its button, and the fold it opens. */
const ARCHIVED = '.archived > .foldbox';
const archived = (page: Page) => pane(page, 'Plan').getByRole('button', { name: /^Archived/ });

const box = (page: Page, selector: string) => page.evaluate((s) => document.querySelector(s)!.getBoundingClientRect().height, selector);

test('a fold eases open and shut, revealing its content at its own height, keeping it until it has shut, with focus left on its button', async ({ page }) => {
  await openPlan(page);
  const button = archived(page);
  const fold = pane(page, 'Plan').locator(ARCHIVED);
  const row = `${ARCHIVED} .foldin > :first-child`;
  await expect(button).toHaveAttribute('aria-expanded', 'false');
  await expect(fold).toBeHidden();

  // By keyboard, since WebKit doesn't focus a button it clicks.
  await button.focus();
  await page.keyboard.press('Enter');
  await expect(button).toHaveAttribute('aria-expanded', 'true');
  await expect.poll(() => page.evaluate(() => window.motion.folds)).toBe(1);
  expect(await stillRunning(page)).toBe(0);
  await expect(fold).not.toHaveAttribute('data-moving');
  await expect(fold.getByRole('button', { name: 'Restore Buy a baking stone' })).toBeVisible();
  await expect(button).toBeFocused();
  const [rest, full] = [await box(page, row), await box(page, ARCHIVED)];

  await page.keyboard.press('Enter');
  await expect(button).toHaveAttribute('aria-expanded', 'false');
  // Said shut at once, its content still there while it goes, out of reach.
  await expect(fold).toHaveAttribute('inert');
  await expect.poll(() => page.evaluate(() => window.motion.folds)).toBe(2);
  expect(await stillRunning(page)).toBe(0);
  await expect(fold).toBeHidden();
  await expect(fold).toHaveAttribute('inert');
  await expect(fold.getByRole('button', { name: 'Restore Buy a baking stone' })).toHaveCount(0);
  await expect(button).toBeFocused();

  // Part way open, the fold is part of its height and what's in it is at its own: revealed, not squeezed.
  const held = await holdFold(page, ARCHIVED, 60, () => page.keyboard.press('Enter'));
  const part = await box(page, ARCHIVED);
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
      await openPlan(page, [{ type: 'task', id: 'o1', fields: { kind: 'one_off', title: 'Tidy the shed', estimate_min: 30 } }]);
    });
    const grown = reducedMotion === 'reduce' ? expect.any(Number) : 0;

    test('New goal, on Plan', async ({ page }) => {
      expect(await focusedByTap(page.getByRole('button', { name: 'Add goal', exact: true }))).toEqual({ field: 'New goal', grown });
      expect(await stillRunning(page)).toBe(0);
      await expect(page.getByRole('textbox', { name: 'New goal' })).toBeFocused();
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
  await openPlan(page);
  const button = archived(page);
  const fold = pane(page, 'Plan').locator(ARCHIVED);
  await holdFold(page, ARCHIVED, 60, () => button.click());
  await expect(fold).toHaveAttribute('data-moving');
  const part = await box(page, ARCHIVED);
  expect(part).toBeGreaterThan(0);
  // Shutting from where it was, not from open or shut.
  const turned = await holdFold(page, ARCHIVED, 0, () => button.click());
  await expect(button).toHaveAttribute('aria-expanded', 'false');
  expect(Math.abs((await box(page, ARCHIVED)) - part)).toBeLessThanOrEqual(1);
  await turned.go();
  expect(await stillRunning(page)).toBe(0);
  await expect(fold).toBeHidden();
  await button.click();
  expect(await stillRunning(page)).toBe(0);
  await expect(fold.getByRole('button', { name: 'Restore Buy a baking stone' })).toBeVisible();
});

test('a fold taller than the window opens and shuts at once', async ({ page }) => {
  await openPlan(page, tall);
  // As the tap is handled, before a frame: the short fold has all its motion to come, and the tall one's is already over.
  const movesOnTap = (name: string) =>
    page.evaluate(async (name) => {
      const button = [...document.querySelectorAll<HTMLElement>('.pane:not([aria-hidden="true"]) button[aria-expanded]')].find((b) => b.textContent!.includes(name))!;
      button.click();
      // React draws the change in a microtask queued as the click was handled.
      await Promise.resolve();
      return button.closest('.pcfoot, .archived')!.querySelector(':scope > .foldbox')!.getAnimations().some((a) => a.playState !== 'finished');
    }, name);
  expect(await movesOnTap('Add goal')).toBe(true);
  expect(await movesOnTap('Archived')).toBe(false);
  await expect(pane(page, 'Plan').getByRole('button', { name: 'Restore Room 30' })).toBeVisible();
  expect(await movesOnTap('Archived')).toBe(false);
  expect(await stillRunning(page)).toBe(0);
});

test("Pick's sections ease: a milestone's Hide and Show, what the toggle hides and shows, and an overdue milestone's answers", async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  await watchMotion(page);
  await page.clock.install({ time: PICK_NOW });
  // Without the albums one milestone is overdue, so it asks on its own line; and with no Inbox, planning opens on Pick.
  await openSeeded(page, SAMPLE.filter((r) => r.id !== 'photo' && r.fields.project_id !== 'photo' && r.fields.kind !== 'inbox'));
  await startPlanningOnToday(page);
  await expect(page.getByRole('heading', { name: /^Pick tasks/ })).toBeVisible();
  /** What a press eases: how many sections started to move, once all of them have stopped. */
  const eased = async (press: () => Promise<void>) => {
    expect(await stillRunning(page)).toBe(0);
    const was = await page.evaluate(() => window.motion.folds);
    await press();
    await expect.poll(() => page.evaluate(() => window.motion.folds)).toBeGreaterThan(was);
    expect(await stillRunning(page)).toBe(0);
    return (await page.evaluate(() => window.motion.folds)) - was;
  };
  const task = (title: string) => page.getByRole('button', { name: `Edit task ${title}`, exact: true });

  const kitchen = page.getByRole('region', { name: 'Kitchen renovation', exact: true });
  expect(await eased(() => kitchen.getByRole('button', { name: /^Hide 1 task/ }).click())).toBe(1);
  await expect(task('Ask neighbours for fitter recommendations')).toHaveCount(0);
  expect(await eased(() => kitchen.getByRole('button', { name: /^Show 1 task/ }).click())).toBe(1);
  await expect(task('Ask neighbours for fitter recommendations')).toBeVisible();

  // The toggle: the kitchen's, the guitar's and the shed's milestones, the cookbook whole, and the paused project's line.
  const lede = page.locator('.plede').getByRole('button');
  expect(await eased(() => lede.click())).toBe(5);
  await expect(task('List the recipes')).toHaveCount(0);
  expect(await eased(() => lede.click())).toBe(5);
  await expect(task('List the recipes')).toBeVisible();

  // The answers open under the milestone's line on phone. Its date editor is in place on desktop, and a sheet on phone.
  const ask = page.getByRole('group', { name: /^Milestone: Gather notes/ });
  const drop = ask.getByRole('button', { name: 'Drop Gather notes' });
  if (phone) {
    const answer = ask.getByRole('button', { name: /^Answer: Gather notes/ });
    expect(await eased(() => answer.click())).toBe(1);
    await expect(drop).toBeVisible();
    expect(await eased(() => answer.click())).toBe(1);
    await expect(drop).toHaveCount(0);
  } else {
    const update = ask.getByRole('button', { name: 'Update date: Gather notes' });
    expect(await eased(() => update.click())).toBe(1);
    await expect(ask.getByRole('textbox', { name: 'Date for Gather notes' })).toBeFocused();
    expect(await eased(() => ask.getByRole('button', { name: 'Cancel' }).click())).toBe(1);
    await expect(update).toBeFocused();
  }
});

test('done tasks Show done brings fade in, in that list only, and Hide done takes them away at once', async ({ page }, info) => {
  await openPlan(page);
  await openGoal(page, 'Learn to bake bread');
  await projectRow(page, 'Bake a sourdough loaf').click();
  if (info.project.name === 'phone') await expect(page.getByRole('heading', { level: 1, name: 'Bake a sourdough loaf' })).toBeVisible();
  expect(await stillRunning(page)).toBe(0);
  const [first, second] = [page.getByRole('group', { name: 'Milestone: First loaf' }), page.getByRole('group', { name: 'Milestone: Second loaf' })];
  await unfold(page, 'Second loaf');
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

/** Enough to sort that Inbox scrolls, and a one off done today, which One offs keeps behind Show done. */
const inbox: Seed[] = [
  ...Array.from({ length: 30 }, (_, i): Seed => ({ type: 'task', id: `in${i}`, fields: { kind: 'inbox', title: `Sort thing ${i + 1}` } })),
  { type: 'task', id: 'o1', fields: { kind: 'one_off', title: 'Fix the gate', schedule: { type: 'once' }, done_at: '2026-11-02T15:00:00Z' } },
];

test('between tabs the new page slides in from the side its tab is on, pushing the page left out the other, taking taps and focus as it does', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  await openPlan(page, inbox);
  await waitForPages(page);
  const nav = page.getByRole('navigation', { name: 'Main' });
  const screens = () => page.evaluate(() => window.motion.screens);
  const leaving = page.locator('.pane[data-leave]');

  // Inbox is left of One offs in the tab bar, and above it in the sidebar. A first visit slides only if its screen draws
  // in time; it's there either way.
  await nav.getByRole('button', { name: 'One offs' }).click();
  await expect(pane(page, 'One offs')).toBeVisible();
  expect(await stillRunning(page)).toBe(0);
  await nav.getByRole('button', { name: /^Inbox/ }).click();
  await expect(pane(page, 'Inbox')).toBeVisible();
  expect(await stillRunning(page)).toBe(0);
  expect((await screens()).filter((s) => s.page === 'Inbox' && s.way !== 'previous')).toEqual([]);
  await expect(leaving).toHaveCount(0);
  // Scrolled, with what Inbox floats over itself on phone, its Process button, where it rests.
  await pane(page, 'Inbox').evaluate((el) => (el.scrollTop = 300));
  const tray = page.locator('.pane[aria-label="Inbox"] .tray');
  const rest = phone ? await tray.boundingBox() : null;

  // To One offs, right of it: One offs comes in from the right, pushing Inbox out to the left, edge to edge. One offs has
  // focus as it starts to come in, and Inbox, still drawn, is out of reach.
  const done = pane(page, 'One offs').getByRole('button', { name: /^(Show 1|Hide) done in One offs$/ });
  const held = await holdPages(page, () => nav.getByRole('button', { name: 'One offs' }).click());
  await expect(pane(page, 'One offs')).toBeFocused();
  await expect(leaving).toHaveAttribute('aria-label', 'Inbox');
  await expect(leaving).toBeVisible();
  await expect(leaving).toHaveAttribute('aria-hidden', 'true');
  await expect(leaving).toHaveAttribute('inert');
  const [oneOffs, left] = [await placed(page, '.pane[data-enter]'), await placed(page, '.pane[data-leave]')];
  expect(oneOffs.x).toBeGreaterThan(0);
  expect(oneOffs.x).toBeLessThan(100);
  expect(left.x).toBeLessThan(0);
  expect(Math.abs(oneOffs.left - left.right)).toBeLessThan(1);
  // Inbox's Process button goes with Inbox, where it was on it.
  if (rest) {
    const now = (await tray.boundingBox())!;
    expect(Math.abs(now.y - rest.y)).toBeLessThan(1);
    expect(Math.abs(now.x - rest.x - left.shift)).toBeLessThan(1);
  }
  await expect.poll(async () => (await screens()).at(-1)).toMatchObject({
    page: 'One offs',
    way: 'next',
    focus: 'One offs',
    coming: { way: 'next', z: 1, dim: false, inert: false },
    leaving: [{ way: 'next', z: 0, dim: false, inert: true }],
    sideways: false,
  });
  const quarter = (await screens()).at(-1)!;
  expect(Math.abs(quarter.coming.x - quarter.leaving[0]!.x - 100)).toBeLessThanOrEqual(1);
  const at = (await done.boundingBox())!;
  await page.mouse.click(at.x + at.width / 2, at.y + at.height / 2);
  await expect(done).toHaveAttribute('aria-expanded', 'true');
  await held.go();
  expect(await stillRunning(page)).toBe(0);
  await expect(leaving).toHaveCount(0);
  await expect(pane(page, 'Inbox')).toHaveCount(0);
  const settled = await placed(page, '.pane[aria-label="One offs"]');
  expect([Math.abs(settled.x) < 0.5, settled.from]).toEqual([true, '']);

  // Back to Inbox, left of it: Inbox comes in from the left, pushing One offs out to the right. Inbox draws again from its
  // data before it comes in, which in the Mac app can be after it's in the page, so the change is read once it's over.
  await nav.getByRole('button', { name: /^Inbox/ }).click();
  await expect(pane(page, 'Inbox')).toBeVisible();
  await expect(page.locator('.pane[data-enter], .pane[data-leave]')).toHaveCount(0);
  expect((await screens()).at(-1)).toMatchObject({ page: 'Inbox', way: 'previous', coming: { way: 'previous' }, leaving: [{ way: 'previous', inert: true }], sideways: false });
  const back = (await screens()).at(-1)!;
  expect(back.coming.x).toBeLessThan(0);
  expect(Math.abs(back.leaving[0]!.x - back.coming.x - 100)).toBeLessThanOrEqual(1);

  // Back to the tab being left, while the new page comes in: each turns around from where it is.
  await holdPages(page, () => nav.getByRole('button', { name: 'One offs' }).click(), 40);
  const [going, coming] = [await placed(page, '.pane[aria-label="Inbox"]'), await placed(page, '.pane[aria-label="One offs"]')];
  const turned = await holdPages(page, () => nav.getByRole('button', { name: /^Inbox/ }).click(), 0);
  const [inboxBack, oneOffsAway] = [await placed(page, '.pane[aria-label="Inbox"]'), await placed(page, '.pane[aria-label="One offs"]')];
  expect(Math.abs(inboxBack.x - going.x)).toBeLessThan(1);
  expect(Math.abs(oneOffsAway.x - coming.x)).toBeLessThan(1);
  await turned.go();
  expect(await stillRunning(page)).toBe(0);
  await expect(pane(page, 'Inbox')).toBeVisible();
  await expect(pane(page, 'One offs')).toHaveCount(0);
  await expect(leaving).toHaveCount(0);

  // A second tap on the tab bar while a page comes in lands where it says, the first page left going with it.
  const first = await holdPages(page, () => nav.getByRole('button', { name: 'One offs' }).click());
  await nav.getByRole('button', { name: 'Today' }).click();
  await first.go();
  expect(await stillRunning(page)).toBe(0);
  await expect(pane(page, 'Today')).toBeVisible();
  await expect(pane(page, 'Inbox')).toHaveCount(0);
  await expect(pane(page, 'One offs')).toHaveCount(0);
  await expect(leaving).toHaveCount(0);
  expect((await screens()).filter((s) => s.sideways)).toEqual([]);
});

/**
 * A press as a finger makes it on something still moving: down on the control where it's drawn, a quarter of the way
 * through, then the rest of the motion's time gone by before it's let go.
 */
async function pressMoving(page: Page, moving: Locator, control: Locator) {
  await moving.evaluate((e) => e.getAnimations().forEach((a) => (a.pause(), (a.currentTime = Number(a.effect!.getComputedTiming().duration) / 4))));
  const at = (await control.boundingBox())!;
  await page.mouse.move(at.x + at.width / 2, at.y + at.height / 2);
  await moving.evaluate((e) => e.getAnimations().forEach((a) => a.play()));
  await page.mouse.down();
  await moving.evaluate((e) => e.getAnimations().forEach((a) => a.playState === 'running' && a.finish()));
  await page.mouse.up();
  // Let go, it goes on to where it was going.
  await expect.poll(() => moving.evaluate((e) => e.getAnimations().filter((a) => a.playState === 'paused').length)).toBe(0);
}
/** Motions long enough that a test is always part way through one. */
const slowly = (page: Page) => page.evaluate(() => document.documentElement.style.setProperty('--dur-slow', '20s'));

test('a press on a page still sliding in lands on what it began on, and the page goes on in', async ({ page }) => {
  await page.clock.install({ time: NOW });
  await openSeeded(page, [...records, { type: 'task', id: 'o1', fields: { kind: 'one_off', title: 'Pay the water bill' } }]);
  await slowly(page);
  await waitForPages(page);
  await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'One offs' }).click();
  await expect(page.locator(".pane[aria-label='One offs'][data-enter]")).toBeVisible();
  const oneOffs = pane(page, 'One offs');
  await pressMoving(page, oneOffs, oneOffs.getByRole('checkbox', { name: 'Pay the water bill done' }));
  await expect(page.locator('.toast')).toContainText('Pay the water bill done');
  await oneOffs.evaluate((e) => e.getAnimations().forEach((a) => a.finish()));
  await expect(page.locator('.pane:is([data-enter], [data-leave])')).toHaveCount(0);
});

test('on phone, a press on a popup still coming up lands on what it began on, and the popup goes on up', async ({ page }, info) => {
  test.skip(info.project.name !== 'phone', "a computer's fades in where it stays");
  await page.clock.install({ time: NOW });
  await openSeeded(page, records);
  await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: /^Inbox/ }).click();
  await slowly(page);
  await pane(page, 'Inbox').getByText('Book the car service').click();
  const popup = page.getByRole('dialog', { name: 'Book the car service' });
  await expect(popup).toBeVisible();
  await pressMoving(page, popup, popup.getByRole('button', { name: 'Mark done', exact: true }));
  await expect(page.locator('.toast')).toContainText('Book the car service done');
});

test('into a page the new one pushes in from the right over the page left, which moves a third of the way left and dims under it, and back reverses it', async ({ page }) => {
  await openPlan(page);
  const screens = () => page.evaluate(() => window.motion.screens);
  const leaving = page.locator('.pane[data-leave]');

  // A goal from its card on Plan.
  const before = (await screens()).length;
  await goalCard(page, 'Learn to bake bread').click();
  await expect(page.getByRole('heading', { level: 1, name: 'Learn to bake bread' })).toBeVisible();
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

  // Back: a still copy of the goal slides off to the right over the cards, which come back from a third of the way left,
  // brightening, live as they do, with focus on the goal's.
  await waitForPages(page);
  const back = await holdPages(page, () => page.getByRole('button', { name: 'Back to Plan' }).click());
  await expect(leaving).toHaveCount(1);
  await expect(leaving).toContainText('Learn to bake bread');
  await expect(leaving).not.toHaveAttribute('aria-label');
  await expect(leaving).toHaveAttribute('aria-hidden', 'true');
  await expect(leaving).toHaveAttribute('inert');
  await expect(goalCard(page, 'Learn to bake bread')).toBeFocused();
  const [cards, copy] = [await placed(page, '.pane[data-enter]'), await placed(page, '.pane[data-leave]')];
  expect(cards.x).toBeLessThan(0);
  expect(cards.x).toBeGreaterThanOrEqual(-30);
  expect(copy.x).toBeGreaterThan(0);
  await back.go();
  await expect(pane(page, 'Plan').getByRole('heading', { level: 1, name: 'Plan', exact: true })).toBeVisible();
  expect(await stillRunning(page)).toBe(0);
  await expect(leaving).toHaveCount(0);
  const s = (await screens()).at(-1)!;
  expect(s).toMatchObject({ page: 'Plan', way: 'back', coming: { way: 'back', z: 0, dim: true, inert: false }, leaving: [{ way: 'back', z: 1, dim: false, inert: true }], sideways: false });
  expect(s.coming.x).toBeLessThan(0);
  expect(s.leaving[0]!.x).toBeGreaterThan(0);
  // No page came in before its screen had drawn.
  expect((await screens()).filter((s) => !s.drawn)).toEqual([]);
});

test("phone: Search, whose circle is past More at the tab bar's end, slides in from the right and back out to it, its field going with it", async ({ page }, info) => {
  test.skip(info.project.name !== 'phone', 'Search on desktop is a dialog');
  await openPlan(page);
  await waitForPages(page);
  const screens = () => page.evaluate(() => window.motion.screens);
  const circle = page.getByRole('button', { name: 'Search', exact: true });
  const field = page.getByRole('combobox', { name: 'Search' });
  const dock = page.locator('.pane[aria-label="Search"] .srdock');

  // From More, the last tab, too.
  for (const from of ['Plan', 'More'] as const) {
    await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: from }).click();
    await expect(pane(page, from)).toBeVisible();
    await expect(page.locator('.pane[data-enter], .pane[data-leave]')).toHaveCount(0);
    const coming = await holdPages(page, () => circle.click());
    await expect(field).toBeFocused();
    const [at, on] = [await placed(page, '.pane[aria-label="Search"]'), (await dock.boundingBox())!];
    await coming.go();
    expect(await stillRunning(page)).toBe(0);
    expect((await screens()).at(-1)).toMatchObject({ page: 'Search', way: 'next', coming: { way: 'next', dim: false }, leaving: [{ way: 'next', inert: true }], sideways: false });
    const rest = (await dock.boundingBox())!;
    expect(Math.abs(on.y - rest.y)).toBeLessThan(1);
    expect(Math.abs(on.x - rest.x - at.shift)).toBeLessThan(1);
    // It slides, and nothing on it fades as well.
    expect(await page.locator('.pane[aria-label="Search"] .srpage').evaluate((el) => getComputedStyle(el).animationName)).toBe('none');

    const going = await holdPages(page, () => page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: from }).click());
    const [left, off] = [await placed(page, '.pane[data-leave]'), (await dock.boundingBox())!];
    expect(left.x).toBeGreaterThan(0);
    expect(Math.abs(off.y - rest.y)).toBeLessThan(1);
    expect(Math.abs(off.x - rest.x - left.shift)).toBeLessThan(1);
    await going.go();
    expect(await stillRunning(page)).toBe(0);
    expect((await screens()).at(-1)).toMatchObject({ page: from, way: 'previous', leaving: [{ way: 'previous', inert: true }], sideways: false });
  }
});

test('nothing scrolls sideways while pages slide, at the largest text too', async ({ page }, info) => {
  test.skip(info.project.name !== 'phone', "the phone's text sizes");
  await openPlan(page);
  await textSize(page, 53);
  await waitForPages(page);
  const nav = page.getByRole('navigation', { name: 'Main' });
  await nav.getByRole('button', { name: /^Inbox/ }).click();
  await expect(pane(page, 'Inbox')).toBeVisible();
  for (const tab of ['Plan', /^Inbox/, 'Plan']) {
    await nav.getByRole('button', { name: tab }).click();
    await expect(page.locator('.pane[data-enter], .pane[data-leave]')).toHaveCount(0);
  }
  await goalCard(page, 'Learn to bake bread').click();
  await projectRow(page, 'Bake a sourdough loaf').click();
  await page.getByRole('button', { name: 'Back to Learn to bake bread' }).click();
  await expect(pane(page, 'Plan').getByRole('heading', { level: 1, name: 'Learn to bake bread' })).toBeVisible();
  expect(await stillRunning(page)).toBe(0);
  const screens = await page.evaluate(() => window.motion.screens);
  expect(screens.map((s) => s.way)).toEqual(expect.arrayContaining(['next', 'back']));
  expect(screens.filter((s) => s.sideways)).toEqual([]);
});

test("a page whose screen's code is still coming doesn't slide in empty: the page left holds still until it has drawn, then goes", async ({ page }, info) => {
  const release = await holdCode(page, info.project.name === 'phone');
  await openPlan(page);
  // Plan stays where it is, under, until the page has something on it: read as the tap is handled, since a page with
  // nothing by --dur-medium is just there once it has.
  const held = await page.evaluate(async () => {
    [...document.querySelectorAll<HTMLElement>('nav[aria-label="Main"] button')].find((b) => /^(One offs|More)/.test(b.textContent!.trim()))!.click();
    // React draws the change in a microtask queued as the click was handled.
    await Promise.resolve();
    const left = document.querySelector<HTMLElement>('.pane[data-leave]');
    return left && { page: left.getAttribute('aria-label'), way: left.dataset.leave, transform: getComputedStyle(left).transform };
  });
  expect(held).toMatchObject({ page: 'Plan', way: '' });
  expect(['none', 'matrix(1, 0, 0, 1, 0, 0)']).toContain(held!.transform);
  release();
  await expect(page.getByRole('heading', { level: 1, name: /^One offs|^More/ })).toBeVisible();
  expect(await stillRunning(page)).toBe(0);
  await expect(page.locator('.pane[data-leave]')).toHaveCount(0);
  expect((await page.evaluate(() => window.motion.screens)).filter((s) => !s.drawn)).toEqual([]);
});

test('with reduced motion nothing moves: folds open and shut and the screen changes at once', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await openPlan(page);
  await archived(page).click();
  await expect(pane(page, 'Plan').getByRole('button', { name: 'Restore Buy a baking stone' })).toBeVisible();
  await archived(page).click();
  await expect(pane(page, 'Plan').locator(ARCHIVED)).toBeHidden();
  await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'Inbox' }).click();
  await expect(pane(page, 'Inbox')).toBeVisible();
  await expect(page.locator('.pane[data-leave]')).toHaveCount(0);
  // Plan is out of the layout at once, read with the page as it is, not waited for, and nothing is moved aside.
  expect(await page.evaluate(() => [...document.querySelectorAll<HTMLElement>('.pane')].filter((p) => getComputedStyle(p).display !== 'none').map((p) => p.getAttribute('aria-label')))).toEqual(['Inbox']);
  expect(await page.evaluate(() => [...document.querySelectorAll<HTMLElement>('.pane')].map((p) => getComputedStyle(p).transform).filter((t) => t !== 'none'))).toEqual([]);
  expect(await page.evaluate(() => ({ folds: window.motion.folds, screens: window.motion.screens.length }))).toEqual({ folds: 0, screens: 0 });
  expect(await stillRunning(page)).toBe(0);
});

// Every element's colour used to fade for a moment, each nested one after its parent, so some names kept light's colour.
test('with reduced motion everything takes its new colours at once as the system goes dark', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce', colorScheme: 'light' });
  await openPlan(page);
  const changed = page.evaluate(
    () =>
      new Promise<{ running: number; ink: string[] }>((done) =>
        matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
          const words = [...document.querySelectorAll<HTMLElement>('.pane h1, .pane h2, .pane button')].filter((e) => e.checkVisibility());
          const ink = words.map((e) => getComputedStyle(e).color);
          const running = document.getAnimations().length;
          setTimeout(() => done({ running, ink: words.filter((e, i) => getComputedStyle(e).color !== ink[i]).map((e) => e.textContent!) }), 500);
        }),
      ),
  );
  await page.evaluate(() => 0);
  await page.emulateMedia({ colorScheme: 'dark' });
  expect(await changed).toEqual({ running: 0, ink: [] });
});

// Each lasts as long as its token says, in a build as in development, by the animations' own timing: a build writes 200ms
// as .2s, and code that read the number alone drew 0.2ms of motion. These three take a duration from the stylesheet in
// code, so nothing but a build shows it wrong. CI runs this spec on one at both sizes (e2e/built, and the Mac app's).
test('the page left waits as long as the tokens say for a page still to draw, and a page slides in for as long as they say', async ({ page }, info) => {
  test.skip(onMac, "screens' code isn't fetched over a network the test can hold");
  const phone = info.project.name === 'phone';
  const release = await holdCode(page, phone);
  await openPlan(page);
  // Only the test moves the page's timers on, so a slow machine can't run the wait out. Animations play as they would.
  await page.clock.pauseAt(new Date(NOW.getTime() + 60_000));
  const nav = page.getByRole('navigation', { name: 'Main' });
  await nav.getByRole('button', { name: phone ? /^More/ : /^One offs/ }).click();
  const left = page.locator('.pane[data-leave=""]');
  await expect(left).toHaveAttribute('aria-label', 'Plan');
  await page.clock.runFor((await token(page, '--dur-medium')) - 1);
  await expect(left).toHaveCount(1);
  await page.clock.runFor(1);
  await expect(left).toHaveCount(0);
  release();

  await watchMoved(page, '.pane[data-enter]');
  await nav.getByRole('button', { name: 'Plan' }).click();
  const [slide] = await moved(page);
  expect(slide!.ms).toEqual([await token(page, '--dur-slow')]);
  expect(slide!.travels).toBeGreaterThan(page.viewportSize()!.width / 2);
});

test('Mark done in Process swipes its card off for as long as the tokens say', async ({ page }) => {
  await openPlan(page, [{ type: 'task', id: 'i2', fields: { kind: 'inbox', title: 'Fix the gate' } }]);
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
  // How it goes is process-swipe.spec.ts's (docs/design.md, Process's cards).
  expect(gone[0]!.ms).toEqual([medium + 2 * fast]);
  expect(gone[0]!.travels).toBeGreaterThan(page.viewportSize()!.width / 2);
  await expect(page.locator('.pxghost')).toHaveCount(0);
});

test("on phone a conflict dismissed on Today closes as the day slides up into its place, one motion for as long as the tokens say, and Undo slides it back down, on a slow phone too", async ({ page }, info) => {
  test.skip(info.project.name !== 'phone', "Today's phone layout");
  await watchMotion(page);
  await page.clock.install({ time: NOW });
  await openSeeded(page, [
    ...records,
    { type: 'week_plan', id: 'week:2026-11-02', fields: { week_start: '2026-11-02', finished_at: '2026-11-02T14:00:00Z' } },
    { type: 'time_block', id: 'b1', fields: { task_id: 't1', start: '2026-11-02T23:00:00Z', end: '2026-11-03T00:00:00Z', tz: 'America/Chicago' } },
    { type: 'calendar', id: 'calendar', fields: { connected: true, events: [{ id: 'e1', calendar: 'g1', title: 'Quiz night', start: '2026-11-02T23:00:00Z', end: '2026-11-02T23:30:00Z' }] } },
  ]);
  const dismiss = page.getByRole('button', { name: 'Dismiss: Scheduling conflict' });
  const undo = page.getByRole('button', { name: 'Undo' });
  await expect(dismiss).toBeVisible();
  // Today makes the first stretch's planning task once it has drawn, whose row comes in above the day.
  await expect(page.getByRole('region', { name: 'Plan your first stretch' })).toBeVisible();
  expect(await stillRunning(page)).toBe(0);
  const fold = '.foldbox:has(.shiftwarn)';
  const slow = await token(page, '--dur-slow');
  const day = () => page.evaluate(() => document.querySelector('.tdphone .tdpager')!.getBoundingClientRect().top);
  /** Where the day starts all along the motion, from its first moment to its last, and how much of that is the notice's room. */
  const along = async (button: Locator) => {
    const held = await holdFold(page, fold, 0, () => button.tap());
    const seen = await page.evaluate(
      ([s, ms]) => {
        const notice = document.querySelector<HTMLElement>(s)!;
        const motions = [notice, notice.firstElementChild!].flatMap((el) => el.getAnimations());
        const lasts = notice.getAnimations().map((m) => Number(m.effect!.getComputedTiming().duration));
        const places = [0, 0.1, 0.2, 0.3, 0.5, 0.99].map((part) => {
          for (const m of motions) m.currentTime = ms * part;
          return {
            day: document.querySelector('.tdphone .tdpager')!.getBoundingClientRect().top,
            room: notice.getBoundingClientRect().height + parseFloat(getComputedStyle(notice).marginBottom),
          };
        });
        return { lasts, places };
      },
      [fold, slow] as const,
    );
    await held.go();
    expect(await stillRunning(page)).toBe(0);
    for (const ms of seen.lasts) expect(ms).toBe(slow);
    // They move as one: the day is always just under what's left of the notice.
    for (const at of seen.places) expect(Math.abs(at.day - at.room - (seen.places[0]!.day - seen.places[0]!.room))).toBeLessThan(1);
    return seen.places.map((at) => at.day);
  };
  /**
   * Taps, with the first frame of the motion taking 700ms to draw, longer than all of it: how far each part has run by
   * the frame after. The frame counted from is the motion's own, not the tap's, since the notice only starts to move once
   * the change has been saved and read back.
   */
  const ranAfterSlowFrame = async (button: Locator) => {
    await page.evaluate((s) => {
      const w = window as unknown as { ran?: unknown };
      delete w.ran;
      // An event's own time, as the page's clock is the test's.
      const now = () => new Event('now').timeStamp;
      const busy = () => {
        requestAnimationFrame(() => (w.ran = document.querySelector(s)?.getAnimations().map((a) => a.currentTime) ?? null));
        for (const from = now(); now() - from < 700; );
      };
      const starts = new MutationObserver(() => {
        if (!document.querySelector(s)?.getAnimations().length) return;
        starts.disconnect();
        requestAnimationFrame(busy);
      });
      starts.observe(document, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-moving'] });
    }, fold);
    await button.tap();
    await page.waitForFunction(() => 'ran' in window);
    return page.evaluate(() => (window as unknown as { ran: number[] | null }).ran);
  };

  const open = await day();
  const up = await along(dismiss);
  const shut = await day();
  const down = await along(undo);
  // From where it was to where it ends, always on its way there and never a jump.
  expect(Math.abs(up[0]! - open)).toBeLessThan(1);
  expect(Math.abs(up.at(-1)! - shut)).toBeLessThan(1);
  expect(Math.abs(down[0]! - shut)).toBeLessThan(1);
  expect(Math.abs(down.at(-1)! - open)).toBeLessThan(1);
  for (const [i, y] of up.slice(1).entries()) expect(y).toBeLessThan(up[i]!);
  for (const [i, y] of down.slice(1).entries()) expect(y).toBeGreaterThan(down[i]!);
  expect(Math.abs((await day()) - open)).toBeLessThan(1);

  for (const button of [dismiss, undo]) {
    const ran = await ranAfterSlowFrame(button);
    expect(ran).not.toHaveLength(0);
    // At most a frame or two of its 250ms, where the 700ms frame before would have used it all up.
    for (const ms of ran!) expect(ms).toBeLessThan(50);
    expect(await stillRunning(page)).toBe(0);
  }

  await page.emulateMedia({ reducedMotion: 'reduce' });
  const folds = await page.evaluate(() => window.motion.folds);
  await dismiss.tap();
  await expect.poll(async () => Math.abs((await day()) - shut)).toBeLessThan(1);
  await undo.tap();
  await expect.poll(async () => Math.abs((await day()) - open)).toBeLessThan(1);
  expect(await page.evaluate(() => window.motion.folds)).toBe(folds);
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
