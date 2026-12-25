import { actMidSlide, expect, test } from './platform';
import type { Page, Route } from '@playwright/test';
// By pane rather than by content, so this keeps working whatever each screen goes on to render.
import { openSeeded, pane, screenStill, settled, textSize } from './seed';
import type { Seed } from './seed';

test('starts at setup on an empty database, then shows the shell', async ({ page }, info) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Welcome' })).toBeVisible();
  await page.getByRole('button', { name: 'Skip' }).click();
  await page.getByRole('button', { name: 'Next' }).click();
  await page.getByRole('button', { name: 'Skip' }).click();
  await expect(pane(page, 'Today')).toBeVisible();

  const nav = page.getByRole('navigation', { name: 'Main' });
  await expect(nav).toBeVisible();
  if (info.project.name === 'phone') {
    await expect(nav.getByRole('button')).toHaveText(['Today', 'Plan', 'Inbox', 'One offs', 'More']);
    await nav.getByRole('button', { name: 'More' }).click();
    await page.getByRole('button', { name: 'Settings' }).click();
    await expect(pane(page, 'Settings')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Back to More' })).toBeVisible();
  } else {
    await expect(nav.locator('.nav button')).toHaveText(['Today', 'Inbox', 'Week', 'Plan', 'One offs', 'Notes', 'Analytics', 'Done', 'Settings']);
    await nav.getByRole('button', { name: 'Plan' }).click();
    await expect(pane(page, 'Plan')).toBeVisible();
  }

  const capture = info.project.name === 'phone' ? page.getByRole('button', { name: 'Capture a task' }) : nav.getByRole('button', { name: /Capture/ });
  await capture.click();
  await expect(page.getByRole('dialog', { name: 'Capture' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);

  await page.screenshot({ path: info.outputPath('shell.png') });
  // Without OPFS, as in phone's WebKit here, the browser build saves 200ms after the last change, and a reload sooner
  // loses it (a shortcut in platform/web.ts).
  await page.waitForTimeout(600);
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Welcome' })).toHaveCount(0);
  await expect(nav).toBeVisible();
  expect(errors).toEqual([]);
});

const tabButton = (page: Page, name: string) => page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: new RegExp(`^${name}`) });

// The iPhone's web view gives each pane's scrolling its own layer, and a pane hidden by visibility now and then showed
// blank once its tab was tapped, until a second tap. So a hidden pane is out of the layout, and keeps its scroll itself.
test("a tab's page is out of the layout while another tab shows, and comes back where it was scrolled", async ({ page }) => {
  const items: Seed[] = Array.from({ length: 40 }, (_, i) => ({ type: 'task', id: `i${i}`, fields: { kind: 'inbox', title: `Thing to sort ${i + 1}` } }));
  await openSeeded(page, items);
  await tabButton(page, 'Inbox').click();
  const inbox = pane(page, 'Inbox');
  await expect(inbox.getByText('Thing to sort 40')).toBeAttached();
  await inbox.evaluate((el) => el.scrollTo({ top: 600 }));
  await expect.poll(() => inbox.evaluate((el) => el.scrollTop)).toBe(600);
  const row = inbox.getByText('Thing to sort 20', { exact: true });
  const at = (await row.boundingBox())!.y;

  await tabButton(page, 'Today').click();
  await expect(pane(page, 'Today')).toBeVisible();
  // Out of the layout once Today has come in over it.
  const hidden = page.locator(".pane[aria-label='Inbox']");
  await expect.poll(() => hidden.evaluate((el) => getComputedStyle(el).display)).toBe('none');

  await tabButton(page, 'Inbox').click();
  await expect(inbox).toBeVisible();
  expect(await inbox.evaluate((el) => el.scrollTop)).toBe(600);
  expect((await row.boundingBox())!.y).toBe(at);
});

test('desktop: the first Tab shows Skip to content, which takes focus past the nav to the page', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'The nav to skip is the desktop sidebar; the phone has its tab bar at the bottom.');
  // A block under way, so Today has controls to land on. The clock is held once the records are in, as Today's specs do.
  const now = new Date('2026-11-02T20:00:00Z');
  await page.clock.install({ time: now });
  await openSeeded(page, [
    { type: 'week_plan', id: 'week:2026-11-02', fields: { week_start: '2026-11-02', finished_at: '2026-11-02T14:00:00Z' } },
    { type: 'task', id: 't1', fields: { kind: 'one_off', title: 'Paint the fence', estimate_min: 60 } },
    { type: 'time_block', id: 'b1', fields: { task_id: 't1', start: '2026-11-02T19:30:00Z', end: '2026-11-02T20:30:00Z', tz: 'America/Chicago', started_at: '2026-11-02T19:30:00Z' } },
  ]);
  await page.clock.setFixedTime(now);
  await expect(page.getByRole('region', { name: 'Current block' })).toBeVisible();
  const skip = page.getByRole('link', { name: 'Skip to content' });
  // Out of sight until it has focus. Nothing is focused yet, so Tab starts from the top.
  await expect(skip).toHaveCSS('clip-path', 'inset(50%)');
  await page.keyboard.press('Tab');
  await expect(skip).toBeFocused();
  await expect(skip).not.toHaveCSS('clip-path', 'inset(50%)');
  expect((await skip.boundingBox())!.width).toBeGreaterThan(44);
  await page.screenshot({ path: info.outputPath('skip-link.png') });
  await page.keyboard.press('Enter');
  await expect(page.getByRole('main')).toBeFocused();
  // The next Tab is in the page, not the nav.
  await page.keyboard.press('Tab');
  expect(await pane(page, 'Today').evaluate((el) => el.contains(document.activeElement))).toBe(true);
});

// On the iPhone a tab's code loads as it's first tapped. Slow to arrive, and tapped past, each tab still ends drawn.
test('screens whose code is slow to arrive, tapped through quickly, each end drawn', async ({ page }, info) => {
  test.skip(info.project.name !== 'phone', "the phone's tabs");
  await actMidSlide(page);
  const held: Route[] = [];
  let holding = true;
  await page.route(/\/src\/ui\/(screens\/(plan|inbox|oneoffs)\/|app\/MorePage)/, (route) => (holding ? void held.push(route) : route.continue()));
  await openSeeded(page);
  await expect(pane(page, 'Today').getByRole('heading', { name: 'Today', level: 1 })).toBeVisible();
  for (const name of ['Plan', 'Inbox', 'One offs', 'More', 'Today', 'Plan', 'Inbox']) await tabButton(page, name).click();
  holding = false;
  for (const route of held.splice(0)) await route.continue();
  for (const name of ['Inbox', 'Plan', 'One offs', 'More', 'Today']) {
    await tabButton(page, name).click();
    // Today opens scrolled down its day, past its title.
    const drawn = name === 'Today' ? pane(page, name).getByRole('region', { name: "Today's timeline" }) : pane(page, name).getByRole('heading', { name, level: 1 });
    await expect(drawn).toBeInViewport();
  }
});

// A week with plenty on each tab, so every page scrolls.
const busy: Seed[] = [
  { type: 'project', id: 'p', fields: { title: 'The book', state: 'active', start: '2026-10-01', end: '2026-12-31', weekly_aim: 240 } },
  ...Array.from({ length: 12 }, (_, i): Seed => ({ type: 'task', id: `t${i}`, fields: { kind: 'project', project_id: 'p', title: `Write chapter ${i + 1}`, estimate_min: 60 } })),
  ...Array.from({ length: 12 }, (_, i): Seed => ({ type: 'task', id: `i${i}`, fields: { kind: 'inbox', title: `Thing to sort ${i + 1}` } })),
  { type: 'objective', id: 'g', fields: { title: 'Write a book', state: 'active' } },
];

/** The controls and words of the page shown that lie under the + button, its page scrolled to the end. */
const underCapture = (page: Page) =>
  page.evaluate(() => {
    const visible = document.querySelector<HTMLElement>('.pane[aria-hidden="false"]')!;
    for (const el of [visible, ...visible.querySelectorAll<HTMLElement>('*')]) if (el.scrollHeight > el.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(el).overflowY)) el.scrollTop = el.scrollHeight;
    const fab = document.querySelector('.fab')!.getBoundingClientRect();
    return [...visible.querySelectorAll<HTMLElement>('button, a, input, select, textarea, h1, h2, h3, p, li, [role="button"]')]
      .filter((el) => {
        const r = el.getBoundingClientRect();
        return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== 'hidden' && r.left < fab.right && r.right > fab.left && r.top < fab.bottom && r.bottom > fab.top;
      })
      .filter((el, _, all) => !all.some((other) => other !== el && other.contains(el)))
      .map((el) => el.getAttribute('aria-label') ?? el.textContent!.trim().slice(0, 40));
  });

test('phone: each tab scrolled to the end leaves nothing under the + button, at the usual and the largest text', async ({ page }, info) => {
  test.skip(info.project.name !== 'phone', "the phone's + button");
  await page.clock.install({ time: new Date('2026-11-02T20:00:00Z') });
  await openSeeded(page, busy);
  for (const body of [17, 53]) {
    await textSize(page, body);
    for (const tab of ['Today', 'Plan', 'Inbox', 'One offs']) {
      await tabButton(page, tab).click();
      await expect(pane(page, tab)).toBeVisible();
      await settled(page);
      await screenStill(page);
      expect(await underCapture(page), `${tab} at ${body}pt`).toEqual([]);
      await page.screenshot({ path: info.outputPath(`end-${tab}-${body}.png`) });
    }
  }
});

test("phone: the page doesn't show beside or under the floating tab bar as it scrolls", async ({ page }, info) => {
  test.skip(info.project.name !== 'phone', "the phone's tab bar");
  await openSeeded(page, busy);
  await tabButton(page, 'Inbox').click();
  const inbox = pane(page, 'Inbox');
  await expect(inbox.getByText('Thing to sort 12')).toBeAttached();
  await screenStill(page);
  const view = page.viewportSize()!;
  // At the usual and the largest text, with a home button and with a home indicator, which WebKit here has no way to add.
  for (const colorScheme of ['light', 'dark'] as const) {
    for (const [body, foot] of [[17, 8], [17, 34], [53, 34], [53, 8]] as const) {
      const at = `${colorScheme}, ${body}pt text, ${foot}px below the bar`;
      await page.emulateMedia({ colorScheme });
      await textSize(page, body);
      await page.addStyleTag({ content: `[data-layout='phone'] .tabs { margin-bottom: ${foot}px !important; } [data-layout='phone'] .tabsearch { bottom: ${foot}px !important; }` });
      await inbox.evaluate((el) => el.scrollTo({ top: 0 }));
      await settled(page);
      const bar = (await page.getByRole('navigation', { name: 'Main' }).boundingBox())!;
      const circle = (await page.getByRole('button', { name: 'Search', exact: true }).boundingBox())!;
      expect(bar.y + bar.height, at).toBeCloseTo(view.height - foot, 0);
      // Search's circle at the bar's end stands level with it, as tall as it is.
      expect([Math.round(circle.y), Math.round(circle.height), Math.round(circle.width)], at).toEqual([bar.y, bar.height, bar.height].map(Math.round));
      // Beside the bar, clear of its rounded corners: before it, and after it round Search's circle; and under both to the
      // foot of the screen.
      const beside = { x: 0, y: bar.y + 20, width: bar.x, height: bar.height - 40 };
      const after = { ...beside, x: bar.x + bar.width, width: view.width - bar.x - bar.width };
      const under = { x: 0, y: bar.y + bar.height, width: view.width, height: view.height - bar.y - bar.height };
      const looks = async () => Promise.all([beside, after, under].map((clip) => page.screenshot({ clip, animations: 'disabled' })));
      const before = await looks();
      for (const top of [120, 240]) {
        await inbox.evaluate((el, y) => el.scrollTo({ top: y }), top);
        await expect.poll(() => inbox.evaluate((el) => el.scrollTop)).toBe(top);
        const now = await looks();
        for (const [i, where] of ['beside the bar', "beside the bar and Search's circle", 'under the bar'].entries()) {
          expect(now[i]!.equals(before[i]!), `${where}, scrolled to ${top}, ${at}`).toBe(true);
        }
      }
    }
  }
});

// design.md's layers, lowest first: the page with its sticky bars, the tab bar and the + button, scrims and sheets, the
// toast. A sheet's scrim dims all of the page, Today's sticky strip too, which once stayed bright over it.
test("phone: a sheet's scrim covers the whole page, Today's strip, the tab bar and the + button with it", async ({ page }, info) => {
  test.skip(info.project.name !== 'phone', "the phone's sheets");
  await page.clock.install({ time: new Date('2026-11-02T20:00:00Z') });
  await openSeeded(page, busy);
  const parts = ['.sffold', '.tabs', '.fab'];
  const boxes = await Promise.all(parts.map(async (sel) => (await page.locator(sel).boundingBox())!));
  // The strip's top, where its slim bar is drawn on the ground.
  boxes[0]!.height = 40;
  const looks = () => Promise.all(boxes.map((clip) => page.screenshot({ clip, animations: 'disabled' })));
  await settled(page);
  const bare = await looks();
  await page.getByRole('button', { name: 'Capture a task' }).click();
  await expect(page.getByRole('dialog', { name: 'Capture' })).toBeVisible();
  // Each looks different once the scrim, or the sheet over it, comes over it.
  await expect.poll(async () => (await looks()).map((shot, i) => `${parts[i]}: ${shot.equals(bare[i]!) ? 'as it was' : 'covered'}`)).toEqual(parts.map((sel) => `${sel}: covered`));
  await page.screenshot({ path: info.outputPath('capture-over-today.png') });
});
