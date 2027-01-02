// The accessibility gate: axe-core checks every main screen and the dialogs most used over them, at desktop and phone
// sizes, light and dark, and fails on any WCAG 2.2 A or AA violation it finds, saying where. A week is seeded so each
// screen has something in it: goals, a project with a milestone, a practice, tagged Inbox items, a block under way and
// two missed the day before. What axe can't judge, such as focus order or a screen reader's reading, stays with the
// keyboard and role specs.

import AxeBuilder from '@axe-core/playwright';
import { expect, onMac, test } from './platform';
import type { Locator, Page } from '@playwright/test';
import { keptSample } from './kept-sample';
import { namedProject, openCards, openInGoal, openProjectPopup, openSeeded, pane as paneOf, planStretch, screenStill, seed, settled, startPlanningOnToday, still, textSize } from './seed';
import type { Seed } from './seed';
import { NOW as BREAD_DAY, SAMPLE as SHORT_BLOCKS } from './short-blocks-sample';
import { firstStretchRow, showNow, todayRead } from './today';

test.use({ timezoneId: 'America/Chicago' });

const NOW = new Date('2026-11-04T20:10:00Z'); // Wednesday 2:10pm in Chicago.
const at = (day: number, time: string) => {
  const [h, m] = time.split(':').map(Number);
  // Chicago is six hours behind UTC in November.
  return new Date(Date.UTC(2026, 10, day, h! + 6, m ?? 0)).toISOString().replace('.000Z', 'Z');
};
const block = (id: string, task: string, day: number, from: string, to: string, extra: Record<string, unknown> = {}): Seed => ({
  type: 'time_block',
  id,
  fields: { task_id: task, start: at(day, from), end: at(day, to), tz: 'America/Chicago', ...extra },
});
const WEEK: Seed[] = [
  { type: 'week_plan', id: 'week:2026-11-02', fields: { week_start: '2026-11-02', finished_at: at(2, '08:00') } },
  { type: 'objective', id: 'g1', fields: { title: 'Learn to bake bread', state: 'active', order: 1 } },
  { type: 'objective', id: 'g2', fields: { title: 'Stay fit', state: 'active', order: 2 } },
  { type: 'project', id: 'p1', fields: { objective_id: 'g1', title: 'Sourdough', state: 'active', start: '2026-10-01', end: '2026-12-31' } },
  { type: 'milestone', id: 'm1', fields: { project_id: 'p1', title: 'First loaf', due: '2026-11-20' } },
  { type: 'task', id: 't1', fields: { kind: 'project', project_id: 'p1', title: 'Bake for friends', estimate_min: 60, tags: ['home'] } },
  { type: 'task', id: 't2', fields: { kind: 'project', project_id: 'p1', title: 'Try a rye loaf', estimate_min: 120 } },
  { type: 'task', id: 't3', fields: { kind: 'project', project_id: 'p1', title: 'Order a banneton', estimate_min: 15 } },
  { type: 'memo', id: 'n1', fields: { title: 'Flour we liked', body: 'Stone ground.', saved_on: '2026-10-20', home: { type: 'project', id: 'p1' } } },
  { type: 'project', id: 'p2', fields: { objective_id: 'g1', title: 'Find a mill', state: 'finished', start: '2026-09-01', end: '2026-09-30' } },
  { type: 'milestone', id: 'm2', fields: { project_id: 'p2', title: 'Three visited', due: '2026-09-20', met_at: '2026-09-19T15:00:00Z' } },
  { type: 'task', id: 't4', fields: { kind: 'project', project_id: 'p2', milestone_id: 'm2', title: 'Visit the one on the river', done_at: '2026-09-18T15:00:00Z' } },
  { type: 'practice', id: 'pr', fields: { title: 'Piano', target_min: 30, per: 'day', state: 'active', objective_id: 'g2' } },
  { type: 'task', id: 'i1', fields: { kind: 'inbox', title: 'Book the car service', estimate_min: 15, tags: ['errands', 'calls'] } },
  { type: 'task', id: 'i2', fields: { kind: 'inbox', title: 'Pick up the dry cleaning', tags: ['errands'] } },
  { type: 'task', id: 'i3', fields: { kind: 'inbox', title: 'Email Dana about the offsite', tags: ['work'] } },
  // Under way now, so nothing asks whether it's started; one to come; two missed yesterday, behind Review.
  block('b1', 't2', 4, '13:30', '15:00', { started_at: at(4, '13:30') }),
  block('b2', 't3', 4, '16:00', '16:30'),
  block('b3', 't1', 3, '10:00', '11:00'),
  block('b4', 't3', 3, '13:00', '13:30'),
  block('b5', 't1', 5, '10:00', '11:00'),
];

/** Fails on every WCAG 2.2 A and AA violation axe finds on the page as it is, naming the screen, the rule and where. */
async function check(page: Page, screen: string) {
  // Once nothing is moving, so a sheet half faded in isn't judged on its way.
  await expect.poll(() => page.evaluate(() => document.getAnimations().filter((a) => a.playState === 'running').length)).toBe(0);
  const { violations } = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    // axe finishes its run in a page of its own, which the Mac app can't open, so there it finishes in this one. The app
    // has no frames from elsewhere, which is all that changes.
    .setLegacyMode(onMac)
    .analyze();
  const found = violations.flatMap((v) => v.nodes.map((n) => `${v.id} (${v.impact}): ${v.help} at ${n.target.join(' ')}: ${n.html.slice(0, 200)}`));
  // Soft, so one run lists every screen's violations rather than stopping at the first.
  expect.soft(found, `${screen}: ${found.length} WCAG A/AA violations`).toEqual([]);
}

/** Opens a dialog, checks it, and closes it with Esc. */
async function dialog(page: Page, name: string, open: () => Promise<unknown>, screen = name) {
  await open();
  const shown = page.getByRole('dialog', { name });
  await expect(shown).toBeVisible();
  await check(page, screen);
  await page.keyboard.press('Escape');
  await expect(shown).toHaveCount(0);
}

const visiblePane = (page: Page): Locator => page.locator('.pane:visible');

/** Opens the seeded week in the scheme given and waits until Today is up. Yesterday's missed blocks open their sheet by
 *  themselves on desktop: `keepMissed` leaves it up, otherwise it's put away so the screen under it is what's checked. */
async function start(page: Page, scheme: 'light' | 'dark', phone: boolean, keepMissed = false) {
  await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' });
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.clock.install({ time: NOW });
  await openSeeded(page, WEEK);
  await page.clock.setFixedTime(NOW);
  await settled(page);
  const nav = page.getByRole('navigation', { name: 'Main' });
  await expect(nav.getByRole('button', { name: 'Today', exact: true })).toHaveAttribute('aria-current', 'page');
  if (!phone && !keepMissed) {
    await expect(page.getByRole('dialog', { name: '2 missed blocks' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);
  }
  return { nav, errors };
}

for (const scheme of ['light', 'dark'] as const) {
  test(`the cards short blocks rise as pass axe's WCAG A and AA rules, ${scheme}`, async ({ page }, info) => {
    await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' });
    await page.clock.install({ time: BREAD_DAY });
    // At the smallest zoom, where blocks this short are too close to press one at a time.
    await page.addInitScript(() => localStorage.setItem('multiscale.today.desktopZoom', '30'));
    await openSeeded(page, SHORT_BLOCKS);
    // What comes in above the day moves the blocks down, so it's in before one is pressed.
    await todayRead(page);
    await firstStretchRow(page);
    await settled(page);
    const block = page.locator('[data-block="flour"]').filter({ visible: true });
    await block.evaluate((e) => e.scrollIntoView({ block: 'center' }));
    const r = (await block.boundingBox())!;
    const press = { x: r.x + r.width / 3, y: r.y + r.height / 2 };
    await (info.project.name === 'phone' ? page.touchscreen.tap(press.x, press.y) : page.mouse.click(press.x, press.y));
    await expect(page.getByRole('dialog', { name: /^Which block\?/ })).toBeVisible();
    await check(page, 'the cards short blocks rise as');
  });
}

// One test per part of the app rather than one tour of it all: each axe run takes a second or two on CI's runners, and
// twenty of them in one test ran past the 30-second test timeout on phone. The tabs and More's screens are split in two,
// each test taking every other one: six in one test ran past it too, once WebKit on Linux had the tab bar's blur to draw.
for (const scheme of ['light', 'dark'] as const) {
  test(`Today and yesterday's missed blocks pass axe's WCAG A and AA rules, ${scheme}`, async ({ page }, info) => {
    const phone = info.project.name === 'phone';
    const { errors } = await start(page, scheme, phone, true);
    // Yesterday's two missed blocks: the sheet opens by itself on desktop; on phone they wait behind Today's row of
    // what's waiting.
    if (phone) {
      // On today the row opens Plan today, which starts with them.
      await dialog(page, 'Plan today', () => page.getByRole('button', { name: '2 missed blocks to check in on' }).click());
      await page.getByRole('button', { name: '2 missed blocks to check in on' }).click();
      await dialog(page, '2 missed blocks', () => page.getByRole('dialog', { name: 'Plan today' }).getByRole('button', { name: 'Review' }).click());
      await page.keyboard.press('Escape');
      await expect(page.getByRole('dialog')).toHaveCount(0);
    } else {
      await dialog(page, '2 missed blocks', () => Promise.resolve());
    }
    await check(page, 'Today');
    expect(errors).toEqual([]);
  });

  for (const half of [0, 1]) {
    test(`every main tab passes axe's WCAG A and AA rules, ${scheme}, part ${half + 1} of 2`, async ({ page }, info) => {
      const phone = info.project.name === 'phone';
      const { nav, errors } = await start(page, scheme, phone);
      const tabs = phone ? nav.getByRole('button') : nav.locator('.nav button');
      const count = await tabs.count();
      expect(count).toBeGreaterThan(4);
      for (let i = half; i < count; i += 2) {
        const tab = tabs.nth(i);
        const name = (await tab.innerText()).split('\n')[0]!.trim();
        await tab.click();
        await expect(tab).toHaveAttribute('aria-current', 'page');
        await expect(visiblePane(page)).toHaveCount(1);
        await check(page, name);
      }
      expect(errors).toEqual([]);
    });
  }

  test(`how practices are going passes axe's WCAG A and AA rules, on Plan, Analytics and a practice's popup, ${scheme}`, async ({ page }, info) => {
    const phone = info.project.name === 'phone';
    const { errors } = await start(page, scheme, phone);
    await seed(page, keptSample('2026-10-26'));
    await openCards(page);
    const line = paneOf(page, 'Plan').getByRole('button', { name: /^Practices \d/ });
    await expect(line).toBeVisible();
    await check(page, 'Plan, with practices');
    await line.click();
    await screenStill(page);
    await check(page, 'Analytics, with practices');
    await dialog(page, 'Read before bed', () => paneOf(page, 'Analytics').getByRole('button', { name: /^Read before bed, Kept/ }).click());
    expect(errors).toEqual([]);
  });

  test(`how practices are going passes axe's WCAG A and AA rules at the largest text, ${scheme}`, async ({ page }, info) => {
    test.skip(info.project.name !== 'phone', "the phone's text sizes");
    const { errors } = await start(page, scheme, true);
    await seed(page, keptSample('2026-10-26'));
    await openCards(page);
    await textSize(page, 53);
    await paneOf(page, 'Plan').getByRole('button', { name: /^Practices \d/ }).click();
    await screenStill(page);
    await check(page, 'Analytics, with practices, at the largest text');
    await dialog(page, 'Read before bed', () => paneOf(page, 'Analytics').getByRole('button', { name: /^Read before bed, Kept/ }).click(), 'a practice at the largest text');
    expect(errors).toEqual([]);
  });

  test(`how practices went passes axe's WCAG A and AA rules where planning starts from it, at the largest text too, ${scheme}`, async ({ page }, info) => {
    const phone = info.project.name === 'phone';
    const { errors } = await start(page, scheme, phone);
    await seed(page, [...keptSample('2026-10-26'), { type: 'week_plan', id: 'week:2026-11-02', fields: { finished_at: null } }]);
    await startPlanningOnToday(page);
    await expect(page.getByRole('heading', { name: 'Look back' })).toBeVisible();
    // With one dealt with, so its Undo is there beside a row that's open.
    await page.getByRole('button', { name: 'Keep it as it is, Stretching' }).click();
    await expect(page.getByRole('button', { name: 'Undo, Stretching' })).toBeFocused();
    await still(page);
    await check(page, 'Look back');
    await page.getByRole('button', { name: 'Save and exit' }).click();
    await openCards(page);
    await planStretch(page);
    await page.getByRole('navigation', { name: 'Planning steps' }).getByRole('button', { name: /Practices/ }).click();
    await expect(page.getByText(/^\d+ practices, /)).toBeVisible();
    await check(page, "a stretch's practices");
    if (phone) {
      await textSize(page, 53);
      await expect(page.locator('[data-layout]')).toHaveAttribute('data-text', 'large', { timeout: 20_000 });
      await check(page, "a stretch's practices at the largest text");
    }
    expect(errors).toEqual([]);
  });

  test(`where to start next time and a project with no open tasks pass axe's WCAG A and AA rules, ${scheme}`, async ({ page }, info) => {
    const phone = info.project.name === 'phone';
    await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' });
    await page.clock.install({ time: NOW });
    // Sourdough's tasks are all done but the one under way, which is a one off here, with a line on where to start.
    const more: Record<string, Record<string, unknown>> = {
      t1: { done_at: at(3, '09:00') },
      t2: { kind: 'one_off', project_id: null, start_with: 'The rye from the mill' },
      t3: { done_at: at(3, '09:00') },
    };
    await openSeeded(page, [...WEEK.filter((s) => s.type !== 'time_block').map((s) => ({ ...s, fields: { ...s.fields, ...more[s.id!] } })), block('b1', 't2', 4, '14:00', '15:00')]);
    await page.clock.setFixedTime(NOW);
    await settled(page);
    const asks = page.getByRole('dialog', { name: 'Have you started?' });
    await expect(asks.getByText('Start with: The rye from the mill')).toBeVisible();
    await check(page, 'Have you started?, with where to start');
    if (phone) await page.keyboard.press('Escape');
    else await asks.getByRole('button', { name: 'Ask again in 10 minutes' }).click();
    const now = await showNow(page, phone);
    await expect(now.getByText('Start with: The rye from the mill')).toBeVisible();
    await check(page, 'a block with where to start');
    await now.getByRole('button', { name: 'Start', exact: true }).click();
    await now.getByRole('button', { name: 'Stop for now' }).click();
    await expect(page.getByRole('textbox', { name: 'Next time, start with' })).toBeVisible();
    await check(page, 'How much is left?, with where to start next time');
    await page.keyboard.press('Escape');
    await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'Plan', exact: true }).click();
    await screenStill(page);
    await expect(namedProject(page, 'Sourdough')).toHaveAccessibleName('Sourdough, No open tasks');
    await check(page, 'Plan, with a project with no open tasks');
    if (phone) {
      await textSize(page, 53);
      await expect(page.locator('.pcwrong')).toContainText('No open tasks');
      await check(page, 'Plan at the largest text, with a project with no open tasks');
    }
  });

  test(`what Plan's cards open pass axe's WCAG A and AA rules, the cards at the largest text too, ${scheme}`, async ({ page }, info) => {
    const phone = info.project.name === 'phone';
    const { nav, errors } = await start(page, scheme, phone);
    await nav.getByRole('button', { name: 'Plan', exact: true }).click();
    const pane = page.locator('.pane[aria-hidden="false"]');
    for (const name of [/^Current plan, /, /^Learn to bake bread(\.|$)/, /^Stay fit(\.|$)/]) {
      await pane.getByRole('button', { name }).click();
      await expect(pane.locator('.pcview')).toBeVisible();
      await screenStill(page);
      await check(page, `Plan, ${await pane.getByRole('heading', { level: 1 }).textContent()}`);
      await pane.getByRole('button', { name: 'Back to Plan' }).click();
      await screenStill(page);
    }
    if (phone) {
      await textSize(page, 53);
      await expect(pane.locator('.pcwrong')).toBeVisible();
      await check(page, 'Plan at the largest text');
    }
    expect(errors).toEqual([]);
  });

  for (const half of [0, 1]) {
    test(`each of More's screens on phone passes axe's WCAG A and AA rules, ${scheme}, part ${half + 1} of 2`, async ({ page }, info) => {
      test.skip(info.project.name !== 'phone', 'More is the phone tab bar\'s; on desktop its screens are tabs of their own.');
      const { nav, errors } = await start(page, scheme, true);
      const more = nav.getByRole('button', { name: 'More', exact: true });
      await more.click();
      const rows = page.locator('.morerow:visible');
      await expect(rows.first()).toBeVisible();
      const names = (await rows.allInnerTexts()).map((r) => r.split('\n')[0]!.trim());
      expect(names.length).toBeGreaterThan(2);
      for (const row of names.filter((_, i) => i % 2 === half)) {
        await page.locator('.morerow:visible', { hasText: row }).first().click();
        await expect(page.getByRole('button', { name: 'Back to More' })).toBeVisible();
        await check(page, `More, ${row}`);
        await more.click();
        await expect(rows.first()).toBeVisible();
      }
      expect(errors).toEqual([]);
    });
  }

  test(`Done's All passes axe's WCAG A and AA rules, with a task just unmarked, ${scheme}`, async ({ page }, info) => {
    const phone = info.project.name === 'phone';
    const { nav, errors } = await start(page, scheme, phone);
    await seed(page, [
      { type: 'task', id: 'd1', fields: { kind: 'project', project_id: 'p1', title: 'Clean the oven', done_at: at(4, '10:00'), tags: ['home'] } },
      { type: 'task', id: 'd2', fields: { kind: 'inbox', title: 'Post the parcel', done_at: at(3, '10:00') } },
      { type: 'milestone', id: 'dm', fields: { project_id: 'p1', title: 'Oven ready', met_at: at(3, '12:00') } },
    ]);
    if (phone) {
      await nav.getByRole('button', { name: 'More', exact: true }).click();
      await page.locator('.morerow:visible', { hasText: 'Done' }).first().click();
    } else await nav.getByRole('button', { name: 'Done', exact: true }).click();
    await visiblePane(page).getByRole('button', { name: 'All', exact: true }).click();
    await visiblePane(page).getByRole('checkbox', { name: 'Post the parcel done' }).click();
    await expect(visiblePane(page).getByText('Not done')).toBeVisible();
    await check(page, 'Done, All');
    expect(errors).toEqual([]);
  });

  test(`a project's page and its popup pass axe's WCAG A and AA rules, the popup at the largest text too, ${scheme}`, async ({ page }, info) => {
    const phone = info.project.name === 'phone';
    const { errors } = await start(page, scheme, phone);
    await openInGoal(page, 'Learn to bake bread', 'Sourdough');
    await check(page, 'A project');
    await openProjectPopup(page, 'Sourdough');
    await check(page, "A project's popup");
    if (phone) {
      await textSize(page, 53);
      await check(page, "A project's popup, at the largest text");
    }
    expect(errors).toEqual([]);
  });

  test(`a project's own page, Add note on it and a done project's page pass axe's WCAG A and AA rules, ${scheme}`, async ({ page }, info) => {
    const { errors } = await start(page, scheme, info.project.name === 'phone');
    await openCards(page);
    await namedProject(page, 'Sourdough').click();
    await expect(visiblePane(page).getByRole('region', { name: 'Notes' })).toBeVisible();
    await screenStill(page);
    await check(page, "A project's own page");
    await dialog(page, 'Add note', () => visiblePane(page).getByRole('button', { name: 'Add note' }).click());
    await openCards(page);
    await visiblePane(page).getByRole('button', { name: /^Archived/ }).click();
    await visiblePane(page).getByRole('button', { name: 'Find a mill', exact: true }).click();
    await expect(visiblePane(page).getByText('Visit the one on the river')).toBeVisible();
    await screenStill(page);
    await check(page, "A done project's page");
    expect(errors).toEqual([]);
  });

  test(`Capture and the Inbox's dialogs pass axe's WCAG A and AA rules, ${scheme}`, async ({ page }, info) => {
    const phone = info.project.name === 'phone';
    const { nav, errors } = await start(page, scheme, phone);
    await dialog(page, 'Capture', () => (phone ? page.getByRole('button', { name: 'Capture a task' }) : nav.getByRole('button', { name: /^Capture/ })).click());
    // Make it a…'s list, the projects, and a project's own fields with its dates and what it leaves out. By keyboard, as a
    // press on a list just opened does nothing for half a second.
    const sheet = page.getByRole('dialog', { name: 'Capture', exact: true });
    await (phone ? page.getByRole('button', { name: 'Capture a task' }) : nav.getByRole('button', { name: /^Capture/ })).click();
    await sheet.getByRole('slider', { name: 'Time estimate' }).press('PageUp');
    await sheet.locator('.capmake').press('Enter');
    await screenStill(page);
    await check(page, "Make it a…'s list");
    const row = (name: string) => page.getByRole(phone ? 'button' : 'menuitem', { name, exact: true });
    await row('Task in a project…').press('Enter');
    await expect(page.getByRole('dialog', { name: 'Task in a project' })).toBeVisible();
    await screenStill(page);
    await check(page, "Make it a…'s projects");
    await page.keyboard.press('Escape');
    await sheet.locator('.capmake').press('Enter');
    await row('Note').press('Enter');
    await expect(sheet.getByText('Leaves out')).toBeVisible();
    await screenStill(page);
    await check(page, 'A note in Capture');
    await sheet.locator('.capmake').press('Enter');
    await row('Project').press('Enter');
    await expect(sheet.getByText('Leaves out')).toBeVisible();
    await sheet.getByRole('button', { name: 'Change dates' }).press('Enter');
    await screenStill(page);
    await check(page, 'A project in Capture');
    await sheet.getByRole('button', { name: 'Back', exact: true }).press('Enter');
    await sheet.getByRole('button', { name: 'Cancel', exact: true }).press('Enter');
    await expect(sheet).toHaveCount(0);

    const inbox = nav.getByRole('button', { name: /^Inbox/ });
    await inbox.click();
    await expect(inbox).toHaveAttribute('aria-current', 'page');
    const pane = visiblePane(page);
    await dialog(page, 'Book the car service', () => pane.getByRole('button', { name: 'Book the car service', exact: true }).first().click(), 'Task popup');
    // A sheet on phone, a popover under the button on desktop.
    await dialog(page, phone ? 'Tags' : 'Show only a tag', () => pane.getByRole('button', { name: /^Filter by tag/ }).first().click(), 'Tag filter');
    // The Inbox's own Process button, docked on phone, where each row's Process is for a screen reader only.
    await pane.getByRole('button', { name: /^Process (\d+ items?|th(is|ese) \d+)/ }).click();
    await expect(page.getByRole('dialog').first()).toBeVisible();
    await check(page, 'Process');
    expect(errors).toEqual([]);
  });
}
