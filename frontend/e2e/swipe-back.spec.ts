// On phone, a page that slid in goes back with a swipe from the left edge of the screen (app/swipeBack.ts): the page
// follows the finger over the page under it, by the motion a tap on Back runs, and letting go goes back or springs it
// back. In both browsers, at phone size. A swipe's speed is read from its touches' times, so each is given one (finger.ts);
// where the browser's own handling of a touch matters, Chromium's finger is a real one.
import type { Page } from '@playwright/test';
import { finger, path, swipe } from './finger';
import { expect, onMac, test } from './platform';
import { goalCard, openCards, openCurrentPlan, openGoal, openInGoal, openSeeded, pane, projectRow, screenStill, seed, settled } from './seed';
import type { Seed } from './seed';

test.use({ timezoneId: 'America/Chicago', viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
test.skip(onMac, 'The Mac app draws the desktop layout, which has no swipe back.');

const NOW = new Date('2026-11-02T20:00:00Z'); // Monday 2pm in Chicago.
const GOAL = 'Learn to bake bread';
const PROJECT = 'Bake a sourdough loaf';
const records: Seed[] = [
  { type: 'week_plan', id: 'week:2026-11-02', fields: { week_start: '2026-11-02', finished_at: '2026-11-02T14:00:00Z' } },
  { type: 'objective', id: 'g1', fields: { title: GOAL, state: 'active' } },
  { type: 'project', id: 'p1', fields: { objective_id: 'g1', title: PROJECT, state: 'active', start: '2026-10-01', end: '2026-12-15' } },
  { type: 'milestone', id: 'm1', fields: { project_id: 'p1', title: 'First loaf', due: '2026-11-20' } },
  ...Array.from({ length: 14 }, (_, i): Seed => ({ type: 'task', id: `t${i}`, fields: { kind: 'project', project_id: 'p1', milestone_id: 'm1', title: `Bake loaf ${i + 1}`, estimate_min: 30 } })),
  ...Array.from({ length: 30 }, (_, i): Seed => ({ type: 'objective', id: `h${i}`, fields: { title: `Room ${i + 1}`, state: 'active' } })),
];

test.beforeEach(async ({ page }) => {
  await page.clock.install({ time: NOW });
  await openSeeded(page, records);
  // Every screen's code and styles are in, so none restyles a page as it's measured.
  await settled(page);
});

const EDGE = { x: 6, y: 420 };
/** Lets go at `x`, after a drag slow enough that only how far it went counts. */
const slowTo = (page: Page, x: number, from = EDGE) => {
  const drag = path(from, 10, (x - from.x) / 10, 0, 60);
  return swipe(page, drag, 1000);
};
const flick = (page: Page, from = EDGE) => swipe(page, path(from, 5, 14, 0, 16), 84);

/** Every page drawn, by its name for a screen reader, with where it is as a share of the width, and how it's drawn. */
const drawn = (page: Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>('.pane')]
      .filter((p) => getComputedStyle(p).display !== 'none')
      .map((p) => {
        const style = getComputedStyle(p);
        return {
          title: p.querySelector('h1')?.textContent ?? '',
          x: (p.getBoundingClientRect().left / innerWidth) * 100,
          dim: Number(/brightness\(([\d.]+)\)/.exec(style.filter)?.[1] ?? 1),
          z: Number(style.zIndex) || 0,
          reach: !p.inert,
          back: p.querySelector('.backbtn')?.textContent ?? null,
        };
      }),
  );

test('a project swiped slowly follows the finger over its goal, and let go past halfway goes back to it', async ({ page }) => {
  await openInGoal(page, GOAL, PROJECT);
  const send = finger(page);
  await send('down', EDGE, 0);
  for (const [x, t] of [[20, 100], [100, 300], [215, 600]] as const) await send('move', { x, y: EDGE.y + 3 }, t);

  // It follows from where it turned sideways, so nothing jumps. Half of the width on, the goal is half its third of the way back, and half as dim.
  const [goal, project] = (await drawn(page)).sort((a, b) => a.z - b.z);
  expect(project).toMatchObject({ title: PROJECT, z: 1, dim: 1 });
  // The goal says where its own Back goes, as it will once it's there.
  expect(goal).toMatchObject({ title: GOAL, z: 0, reach: false, back: 'Plan' });
  expect(project!.x).toBeCloseTo(50, 0);
  expect(goal!.x).toBeCloseTo(-15, 0);
  expect(goal!.dim).toBeCloseTo(0.95, 2);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);

  // Back a little, and on.
  await send('move', { x: 180, y: EDGE.y }, 800);
  expect((await drawn(page)).find((p) => p.title === PROJECT)!.x).toBeCloseTo(41, 0);
  await send('move', { x: 260, y: EDGE.y }, 1000);
  await send('up', null, 1200);
  await expect(pane(page, 'Plan').getByRole('heading', { level: 1, name: GOAL })).toBeVisible();
  await screenStill(page);
  expect(await drawn(page)).toEqual([{ title: GOAL, x: 0, dim: 1, z: 0, reach: true, back: 'Plan' }]);
  await expect(page.getByRole('button', { name: 'Back to Plan' })).toBeVisible();
  // It works like any page shown: a tap opens the project again.
  await projectRow(page, PROJECT).click();
  await expect(page.getByRole('button', { name: `Back to ${GOAL}` })).toBeVisible();
});

test('let go early, the page springs back and stays; a short flick goes back', async ({ page }) => {
  await openInGoal(page, GOAL, PROJECT);
  await slowTo(page, 150);
  await screenStill(page);
  expect(await drawn(page)).toEqual([{ title: PROJECT, x: 0, dim: 1, z: 0, reach: true, back: GOAL }]);
  await expect(page.locator('[data-hand], [data-peek]')).toHaveCount(0);
  await flick(page);
  await screenStill(page);
  expect((await drawn(page)).map((p) => p.title)).toEqual([GOAL]);
});

test('the page gone back to is scrolled where it was, with focus where a tap on Back puts it', async ({ page }) => {
  const card = goalCard(page, 'Room 14');
  const plan = pane(page, 'Plan');
  const left = async (back: () => Promise<void>) => {
    await openCards(page);
    await plan.evaluate((el) => (el.scrollTop = 300));
    const top = await plan.evaluate((el) => el.scrollTop);
    expect(top).toBeGreaterThan(0);
    await card.click();
    await expect(plan.getByRole('heading', { level: 1, name: 'Room 14' })).toBeVisible();
    await screenStill(page);
    await back();
    await screenStill(page);
    await expect(card).toBeFocused();
    expect(await plan.evaluate((el) => el.scrollTop)).toBe(top);
  };
  await left(() => page.getByRole('button', { name: 'Back to Plan' }).click());
  await left(() => slowTo(page, 300));
});

test('every page that slides in goes back with the swipe, to where Back says', async ({ page }) => {
  // Thirteen seconds on a Mac, and over half a minute on a slow CI machine.
  test.setTimeout(90_000);
  const nav = page.getByRole('navigation', { name: 'Main' });
  const more = (row: string) => async () => {
    await nav.getByRole('button', { name: 'More' }).click();
    if (await page.getByRole('button', { name: /^Back to / }).isVisible()) await nav.getByRole('button', { name: 'More' }).click();
    await pane(page, 'More').getByRole('button', { name: new RegExp(`^${row}`) }).click();
  };
  const settings = (press: string | RegExp) => async () => {
    await more('Settings')();
    await pane(page, 'Settings').getByRole('button', { name: press }).click();
  };
  const pages: [name: string, open: () => Promise<void>, back: string][] = [
    ['a goal', () => openGoal(page, GOAL), 'Plan'],
    ['a project', () => openInGoal(page, GOAL, PROJECT), GOAL],
    ['the current plan', async () => { await openCards(page); await pane(page, 'Plan').getByRole('button', { name: /^Current plan, / }).click(); }, 'Plan'],
    ['Notes', more('Notes'), 'More'],
    ['Analytics', more('Analytics'), 'More'],
    ['Done', more('Done'), 'More'],
    ['Settings', more('Settings'), 'More'],
    ['Settings, Tags', settings(/^Tags/), 'Settings'],
    ['a project from Search', async () => {
      await page.getByRole('button', { name: 'Search', exact: true }).click();
      await page.getByRole('combobox', { name: 'Search' }).fill('sourdough');
      await page.getByRole('option', { name: new RegExp(`^${PROJECT}`) }).first().click();
    }, 'Search'],
  ];
  for (const [name, open, back] of pages) {
    await test.step(name, async () => {
      await open();
      const button = page.getByRole('button', { name: `Back to ${back}`, exact: true });
      await expect(button).toBeVisible();
      await screenStill(page);
      await slowTo(page, 300);
      await expect(button).toHaveCount(0);
      await screenStill(page);
      const now = page.locator('.pane[aria-hidden="false"]');
      // Where Back said: its tab, or the page by that name.
      expect([await now.getAttribute('aria-label'), await now.getByRole('heading', { level: 1 }).first().textContent()]).toContain(back);
    });
  }
});

test("Today opened from the current plan: from the edge the swipe goes back, and further in it's still the day's", async ({ page }) => {
  // A block gone by this morning, which the plan's This week says was missed and opens Today for.
  await seed(page, [{ type: 'time_block', id: 'b1', fields: { task_id: 't0', start: '2026-11-02T15:00:00Z', end: '2026-11-02T15:30:00Z', tz: 'America/Chicago' } }]);
  await openCurrentPlan(page);
  await pane(page, 'Plan').getByRole('button', { name: '1 missed block' }).click();
  await page.getByRole('dialog', { name: 'Unscheduled' }).getByRole('button', { name: 'Close' }).click();
  await expect(page.getByRole('button', { name: 'Back to Plan' })).toBeVisible();
  await screenStill(page);
  const heading = page.locator('.pane[aria-hidden="false"] .tdhead h1');
  await expect(heading).toHaveText('Today');
  // It's drawn after the day, and moves the day down.
  await expect(page.locator('.pane[aria-hidden="false"]').getByText('Plan your first stretch')).toBeVisible();
  // Low enough on the day that it's clear of the strip over it, and above the tab bar, once the strip has shrunk.
  const y = await page.locator('.pane[aria-hidden="false"] .tdpager').evaluate(async (el) => {
    el.scrollIntoView({ block: 'start' });
    for (let top = NaN, still = 0; still < 5; ) {
      await new Promise(requestAnimationFrame);
      const now = el.getBoundingClientRect().top;
      still = now === top ? still + 1 : 0;
      top = now;
    }
    const strip = el.closest('.pane')!.querySelector('.sfbg')!.getBoundingClientRect().bottom;
    return Math.min(Math.max(el.getBoundingClientRect().top, strip) + 60, innerHeight - 160);
  });
  // The heading changes halfway, and a swipe before the day's spring has settled would only stop it.
  const rest = () => expect(page.locator('.pane[aria-hidden="false"] .tdpager')).not.toHaveAttribute('data-swiping');
  await slowTo(page, 80, { x: 360, y });
  await expect(heading).toHaveText('Tomorrow');
  await rest();
  await slowTo(page, 340, { x: 40, y });
  await expect(heading).toHaveText('Today');
  await rest();
  await slowTo(page, 300, { x: 6, y });
  await expect(pane(page, 'Plan').getByRole('heading', { level: 1, name: 'Current plan' })).toBeVisible();
});

test('at a tab the edge has nowhere to go back to, so the day follows a swipe from there too', async ({ page }) => {
  const heading = page.locator('.tdhead h1');
  await expect(heading).toHaveText('Today');
  await slowTo(page, 300, { x: 10, y: 600 });
  await expect(heading).toHaveText('Yesterday');
  await expect(page.locator('[data-hand], [data-peek]')).toHaveCount(0);
});

const UNSAVED = "Your changes aren't saved. Save them, or Cancel to drop them.";

test("a goal's new name not saved asks first, by a swipe or by Back, and the page stays", async ({ page }) => {
  await openGoal(page, GOAL);
  const goal = pane(page, 'Plan');
  await goal.getByRole('button', { name: `More for ${GOAL}` }).click();
  await page.getByRole('menuitem', { name: 'Rename' }).click();
  const name = goal.getByLabel('Goal name');
  for (const leave of [() => slowTo(page, 320), () => page.getByRole('button', { name: 'Back to Plan' }).click()]) {
    await name.fill('Learn to bake good bread');
    await leave();
    await expect(goal.getByText(UNSAVED)).toBeVisible();
    await screenStill(page);
    expect((await drawn(page)).map((p) => p.x)).toEqual([0]);
    await expect(name).toHaveValue('Learn to bake good bread');
    await expect(goal.getByRole('button', { name: 'Save' })).toBeFocused();
    await name.fill(GOAL);
    await expect(goal.getByText(UNSAVED)).toHaveCount(0);
  }
  await slowTo(page, 320);
  await expect(goalCard(page, GOAL)).toBeVisible();
});

test("a slider at the page's edge keeps its own drag", async ({ page }) => {
  await openCards(page);
  await pane(page, 'Plan').getByRole('button', { name: /^Current plan, / }).click();
  await screenStill(page);
  const menu = pane(page, 'Plan').getByRole('button', { name: /^More/ }).first();
  await menu.click();
  await page.getByRole('menuitem', { name: /cadence|How often/i }).click();
  await pane(page, 'Plan').getByLabel('How often').selectOption('every');
  const slider = pane(page, 'Plan').getByRole('slider', { name: 'Every' });
  const box = (await slider.boundingBox())!;
  const at = { x: box.x + 4, y: box.y + box.height / 2 };
  expect(at.x).toBeLessThan(24);
  await slowTo(page, 300, at);
  await expect(page.locator('[data-hand], [data-peek]')).toHaveCount(0);
  await expect(pane(page, 'Plan').getByRole('heading', { level: 1, name: 'Current plan' })).toBeVisible();
});

test('every sheet is dragged down by its top: it follows the finger, springs back let go early, and closes', async ({ page }) => {
  await openInGoal(page, GOAL, PROJECT);
  const sheets: [name: string, open: () => Promise<void>, top: string][] = [
    ['Edit milestone', () => pane(page, 'Plan').getByRole('button', { name: /^Milestone: First loaf/ }).click(), 'h2'],
    ['Bake loaf 1', () => pane(page, 'Plan').getByRole('button', { name: 'Bake loaf 1', exact: true }).click(), '.taskpopgrab'],
    ['Capture', () => page.getByRole('button', { name: 'Capture a task' }).click(), '.capgrab'],
  ];
  for (const [name, open, top] of sheets) {
    await test.step(name, async () => {
      await open();
      const sheet = page.getByRole('dialog', { name, exact: true });
      await expect(sheet).toBeVisible();
      await sheet.evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)));
      const rest = (await sheet.boundingBox())!.y;
      const at = await sheet.locator(top).first().evaluate((el) => {
        const r = el.getBoundingClientRect();
        return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
      });
      const send = finger(page);
      const down = async (by: number) => {
        await send('down', at, 0);
        for (let i = 1; i <= 5; i++) await send('move', { x: at.x, y: at.y + (by * i) / 5 }, 100 * i);
      };
      await down(60);
      expect((await sheet.boundingBox())!.y - rest).toBeCloseTo(60, 0);
      await send('up', null, 700);
      await expect.poll(async () => (await sheet.boundingBox())!.y).toBe(rest);
      await down(140);
      await send('up', null, 700);
      await expect(sheet).toHaveCount(0);
    });
  }
});

test("a sheet's changes not saved ask before it's swiped down", async ({ page }) => {
  await openInGoal(page, GOAL, PROJECT);
  await pane(page, 'Plan').getByRole('button', { name: /^Milestone: First loaf/ }).click();
  const sheet = page.getByRole('dialog', { name: 'Edit milestone' });
  await sheet.getByLabel('Name').fill('First good loaf');
  const h = (await sheet.getByRole('heading').boundingBox())!;
  await swipe(page, path({ x: h.x + 20, y: h.y + 8 }, 5, 0, 40, 60), 500);
  await expect(sheet.getByText(UNSAVED)).toBeVisible();
  await expect(sheet).toBeInViewport({ ratio: 1 });
  await expect(sheet.getByLabel('Name')).toHaveValue('First good loaf');
});

test("a task's popup swiped down with changes not saved says so in sight, however long its fields are", async ({ page }) => {
  await openInGoal(page, GOAL, PROJECT);
  await pane(page, 'Plan').getByRole('button', { name: 'Bake loaf 1', exact: true }).click();
  const popup = page.getByRole('dialog', { name: 'Bake loaf 1', exact: true });
  await popup.evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)));
  await popup.getByRole('slider', { name: 'Time estimate' }).press('ArrowRight');
  const top = (await popup.locator('.taskpopgrab').boundingBox())!;
  await swipe(page, path({ x: top.x + top.width / 2, y: top.y + top.height / 2 }, 5, 0, 40, 60), 500);
  await expect(popup.getByText(UNSAVED)).toBeInViewport({ ratio: 1 });
  await popup.getByRole('button', { name: 'Cancel' }).click();
  await expect(popup).toHaveCount(0);
  await expect(pane(page, 'Plan').getByRole('heading', { level: 1, name: PROJECT })).toBeVisible();
});

test('with reduced motion nothing follows the finger, and the page changes as it lifts', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await openInGoal(page, GOAL, PROJECT);
  const send = finger(page);
  await send('down', EDGE, 0);
  for (const [x, t] of [[30, 100], [300, 900]] as const) await send('move', { x, y: EDGE.y }, t);
  expect(await drawn(page)).toEqual([{ title: PROJECT, x: 0, dim: 1, z: 0, reach: true, back: GOAL }]);
  await send('up', null, 1100);
  await expect(pane(page, 'Plan').getByRole('heading', { level: 1, name: GOAL })).toBeVisible();
  expect((await drawn(page)).map((p) => [p.title, p.x])).toEqual([[GOAL, 0]]);
});

test("Chromium's own finger: the page follows it, a scroll from the edge still scrolls, and a tap there is a tap", async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', "Playwright's WebKit can't move a finger");
  await openInGoal(page, GOAL, PROJECT);
  const plan = pane(page, 'Plan');
  const send = finger(page);
  const go = async (points: { x: number; y: number }[]) => {
    await send('down', points[0]!);
    for (const p of points.slice(1)) await send('move', p);
    await send('up', null);
  };
  await go(Array.from({ length: 12 }, (_, i) => ({ x: 8, y: 600 - i * 25 })));
  await expect.poll(() => plan.evaluate((el) => el.scrollTop)).toBeGreaterThan(50);
  expect((await drawn(page)).map((p) => p.title)).toEqual([PROJECT]);
  await go(Array.from({ length: 16 }, (_, i) => ({ x: 8 + i * 20, y: 420 })));
  await expect(plan.getByRole('heading', { level: 1, name: GOAL })).toBeVisible();
  await screenStill(page);
  await plan.evaluate((el) => (el.scrollTop = 0));
  const back = (await page.getByRole('button', { name: 'Back to Plan' }).boundingBox())!;
  await go([{ x: back.x + 4, y: back.y + back.height / 2 }]);
  await expect(goalCard(page, GOAL)).toBeVisible();
});
