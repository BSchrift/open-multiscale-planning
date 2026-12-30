// What's new on each screen, at every size of screen people have: the smallest iPhone still sold and older ones, the
// biggest, a phone on its side, iPads, the Mac app's smallest window and a big monitor. The other specs run at one phone
// size and one computer size. A feature that's placed or measured adds a check here.

import { expect, onMac, test } from './platform';
import type { Locator, Page } from '@playwright/test';
import { loseSignIn } from './api';
import { finger } from './finger';
import { account, openCurrentPlan, openGoal, openProjectPopup, openSeeded, pane, screenStill, seed, settled, startPlanningOnToday, textSize } from './seed';
import type { Seed } from './seed';
import { backend, openSettings, openSignedIn, standInFor, unsynced } from './sign-out';
import { pressDay } from './today';

test.use({ timezoneId: 'America/Chicago', blur: true });

const PHONES = [[320, 568], [360, 740], [375, 667], [393, 852], [402, 874], [440, 956]] as const;
const WIDER = [[744, 1133], [820, 1180], [1180, 820], [900, 600], [1280, 720], [1440, 900], [1920, 1080], [2560, 1440]] as const;

const NOW = new Date('2026-11-04T20:40:00Z'); // Wednesday 2:40pm
const at = (day: number, hour: number) => `2026-11-0${day}T${String(hour + 6).padStart(2, '0')}:00:00Z`;
const NAMES = ['Kitchen renovation', 'Learn to touch type without looking, fifteen minutes every morning', 'Garden shed', 'Speak Spanish', 'Clear out the pantry and the hall cupboard', 'Fix the fence'];
const records: Seed[] = [
  { type: 'settings', id: 'settings', fields: { plan_stretch: { last_planned: '2026-10-01' } } },
  { type: 'week_plan', id: 'week:2026-11-02', fields: { week_start: '2026-11-02', finished_at: '2026-11-02T14:00:00Z' } },
  { type: 'objective', id: 'g', fields: { title: 'Home', state: 'active' } },
  { type: 'objective', id: 'h', fields: { title: 'A house and garden that take less looking after than they do now', state: 'active' } },
  ...NAMES.flatMap((title, i): Seed[] => [
    { type: 'project', id: `p${i}`, fields: { objective_id: i === 5 ? 'h' : 'g', title, state: 'active', start: `2026-10-${10 + i}`, end: `2026-1${i % 2 ? 1 : 2}-${20 + i}` } },
    { type: 'task', id: `pt${i}`, fields: { kind: 'project', project_id: `p${i}`, title: `Next step ${i + 1}`, estimate_min: 60 } },
  ]),
  ...Array.from({ length: 24 }, (_, i): Seed => ({ type: 'task', id: `o${i}`, fields: { kind: 'one_off', title: `Thing to do about the house ${i + 1}`, estimate_min: 30, ...(i % 3 ? {} : { tags: ['errands'] }) } })),
  { type: 'time_block', id: 'b1', fields: { task_id: 'pt0', start: at(3, 9), end: at(3, 11), tz: 'America/Chicago' } },
  { type: 'time_block', id: 'b2', fields: { task_id: 'pt2', start: at(4, 16), end: at(4, 17), tz: 'America/Chicago' } },
];

// The Inbox's count is on its tab: two digits on the narrowest phone, where it has least room.
const inbox = (n: number): Seed[] => Array.from({ length: n }, (_, i): Seed => ({ type: 'task', id: `i${i}`, fields: { kind: 'inbox', title: `Thing to sort ${i + 1}` } }));

const box = async (l: Locator) => (await l.boundingBox())!;
const go = async (page: Page, name: string) => {
  await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: new RegExp(`^${name}`) }).click();
  await screenStill(page);
  await settled(page);
};
const noSideways = async (page: Page, where: string) =>
  expect(await page.evaluate(() => [...document.querySelectorAll('.pane')].filter((p) => (p as HTMLElement).checkVisibility()).map((p) => p.scrollWidth - p.clientWidth)), `${where} scrolls sideways`).toEqual([0]);

for (const [width, height] of [...PHONES, ...WIDER]) {
  test(`at ${width} by ${height}`, async ({ page }, info) => {
    // It goes through every screen, which a slow CI machine takes over half a minute for.
    test.setTimeout(90_000);
    const phone = info.project.name === 'phone';
    test.skip(phone !== PHONES.some(([w]) => w === width), 'phones as a phone, and wider screens as a computer');
    test.skip(onMac && width < 900, "the Mac app's window is never narrower than 900");
    await page.setViewportSize({ width, height });
    await page.clock.install({ time: NOW });
    const toSort = inbox(width === 320 ? 28 : 3);
    await openSeeded(page, [...records, ...toSort]);
    await page.addStyleTag({ content: '.toast { display: none !important; }' });

    // Today: what has passed is darker, down to the line at now.
    await go(page, 'Today');
    const day = pane(page, 'Today').locator('.day').first();
    const line = day.locator('.nowline');
    await expect(line).toBeAttached();
    const passed = async (of: Locator) => of.locator('.pasttime').evaluate((e) => Math.round(e.getBoundingClientRect().height));
    expect(Math.abs((await passed(day)) - (await line.evaluate((e) => (e as HTMLElement).offsetTop)))).toBeLessThanOrEqual(1);
    await noSideways(page, 'Today');

    if (phone) {
      // The blur stops at the bar's top, and reaches the screen's foot.
      const [bar, blur] = [await box(page.getByRole('navigation', { name: 'Main' })), await box(page.locator('.tabblur'))];
      expect(blur.y).toBeCloseTo(bar.y, 0);
      expect(blur.y + blur.height).toBeGreaterThanOrEqual(height - 1);
      expect(blur.width).toBe(width);
      // Every tab is whole inside the bar, and takes its own press, clear of Search's circle.
      const tabs = await page.getByRole('navigation', { name: 'Main' }).getByRole('button').evaluateAll((all) =>
        all.map((e) => {
          const [r, nav] = [e.getBoundingClientRect(), e.closest('.tabs')!.getBoundingClientRect()];
          const inside = r.left >= nav.left && r.right <= nav.right && e.scrollWidth <= e.clientWidth + 1;
          return inside && e.contains(document.elementFromPoint(r.right - 3, r.top + r.height / 2));
        }),
      );
      expect(tabs).toEqual([true, true, true, true, true]);
      // Today's title, its date, Filter and the buttons after it keep clear of each other, on today and on a day gone by.
      const covered = () =>
        pane(page, 'Today').locator('.tdhead').evaluate((head) => {
          const parts = [...head.querySelectorAll('h1, .tddate, button')].map((e) => ({ name: e.getAttribute('aria-label') ?? e.textContent, r: e.getBoundingClientRect() }));
          return parts.flatMap((a, i) => parts.slice(i + 1).filter((b) => Math.min(a.r.right, b.r.right) - Math.max(a.r.left, b.r.left) > 1 && Math.min(a.r.bottom, b.r.bottom) - Math.max(a.r.top, b.r.top) > 1).map((b) => `${a.name} and ${b.name}`));
        });
      expect(await covered(), 'today').toEqual([]);
      await pressDay(page, /^Tue Nov 3/);
      await expect(pane(page, 'Today').getByRole('heading', { level: 1, name: 'Yesterday' })).toBeVisible();
      await screenStill(page);
      expect(await covered(), 'yesterday').toEqual([]);
      await noSideways(page, 'yesterday');
    } else {
      // Week: days gone by are darker whole, today down to now, and nothing after.
      await go(page, 'Week');
      const columns = pane(page, 'Week').locator('.colbody');
      await expect(columns).toHaveCount(7);
      const tall = await columns.evaluateAll((all) => all.map((c) => (c.querySelector('.pasttime')?.getBoundingClientRect().height ?? 0) / c.getBoundingClientRect().height));
      expect(tall.map((t) => (t > 0.99 ? 'all' : t > 0 ? 'part' : 'none'))).toEqual(['all', 'all', 'part', 'none', 'none', 'none', 'none']);
      await noSideways(page, 'Week');
    }

    // An empty Inbox, its items moved to One offs, reads down one edge, from its title.
    await seed(page, toSort.map((r) => ({ ...r, fields: { kind: 'one_off' } })));
    await go(page, 'Inbox');
    const empty = pane(page, 'Inbox');
    await expect(empty.locator('.inboxclear')).toBeVisible();
    const [title, clear] = [await box(empty.getByRole('heading', { level: 1 })), await box(empty.locator('.inboxclear .doneck'))];
    expect(clear.x).toBeCloseTo(title.x, 0);
    // Close under what's above it: Filter's row on phone, and the intro line on a computer.
    const above = await box(phone ? empty.getByRole('button', { name: /^Filter by tag, showing/ }) : empty.locator('.inboxintro'));
    expect(clear.y - above.y - above.height).toBeGreaterThan(0);
    expect(clear.y - above.y - above.height).toBeLessThanOrEqual(24);

    // Plan: each bar with a name is pressed anywhere on it, stays on the card, and clears the next.
    await go(page, 'Plan');
    const card = pane(page, 'Plan').locator('.pcnamed');
    const bars = await card.locator('[data-bar]').evaluateAll((all) =>
      all.map((e) => {
        e.scrollIntoView({ block: 'center' });
        const [r, c] = [e.getBoundingClientRect(), e.closest('.pccard')!.getBoundingClientRect()];
        const hits = [0.02, 0.5, 0.98].every((x) => document.elementFromPoint(r.left + r.width * x, r.top + r.height / 2)?.closest('[data-bar]') === e);
        return { hits, on: r.left >= c.left - 1 && r.right <= c.right + 1, height: r.height };
      }),
    );
    expect(bars).toHaveLength(NAMES.length);
    for (const [i, b] of bars.entries()) {
      expect(b, `bar ${i + 1}`).toMatchObject({ hits: true, on: true });
      if (phone) expect(b.height, `bar ${i + 1}`).toBeGreaterThanOrEqual(23.9);
    }
    await noSideways(page, 'Plan');
    await card.locator('[data-bar="p2"]').click();
    await expect(pane(page, 'Plan').getByRole('heading', { level: 1, name: 'Garden shed' })).toBeVisible();
    await screenStill(page);
    await noSideways(page, 'a project');

    // A project's popup keeps to the screen, its actions in sight and Save in reach.
    if (!phone) await openGoal(page, 'Home');
    const popup = phone ? await openProjectPopup(page, 'Garden shed') : null;
    if (popup) {
      for (const name of ['Mark done', 'Pause', 'Drop']) await expect(popup.getByRole('button', { name, exact: true })).toBeInViewport({ ratio: 1 });
      await popup.getByRole('button', { name: 'Save' }).scrollIntoViewIfNeeded();
      await expect(popup.getByRole('button', { name: 'Save' })).toBeInViewport({ ratio: 1 });
      // Once it has slid up, as Save is in view a little before.
      await popup.evaluate((e) => Promise.all(e.getAnimations().map((a) => a.finished)));
      const b = await box(popup);
      expect(b.x >= 0 && b.x + b.width <= width && b.y >= 0 && b.y + b.height <= height + 1, 'the popup is off the screen').toBe(true);
      await popup.getByRole('button', { name: 'Cancel' }).click();
    }

    if (phone) {
      // A sheet's strip, which drags it down, runs across its top and covers nothing in it.
      await pane(page, 'Plan').getByRole('button', { name: 'Add milestone' }).click();
      const sheet = page.getByRole('dialog', { name: /milestone/i });
      const [s, strip, title] = [await box(sheet), await box(sheet.locator('.sheetgrab')), await box(sheet.getByRole('heading').first())];
      expect(strip).toMatchObject({ x: s.x, y: s.y, width: width });
      expect(title.y).toBeGreaterThanOrEqual(strip.y + strip.height - 0.5);
      await sheet.getByRole('button', { name: 'Cancel' }).click();

      // Swiped back from halfway: the project is half off, over Plan half of its third of the way back, with nothing to
      // either side; let go, Plan fills the screen.
      const send = finger(page);
      const y = height / 2;
      await send('down', { x: 4, y }, 0);
      await send('move', { x: 20, y }, 100);
      await send('move', { x: 20 + width / 2, y }, 600);
      const lefts = await page.locator('.pane:visible').evaluateAll((all) => all.map((p) => p.getBoundingClientRect().left / innerWidth).sort((a, b) => a - b));
      expect(lefts).toEqual([expect.closeTo(-0.15, 2), expect.closeTo(0.5, 2)]);
      expect(await page.evaluate(() => document.querySelector('[data-layout]')!.scrollWidth <= innerWidth), 'the screen scrolls sideways').toBe(true);
      await send('move', { x: width * 0.8, y }, 900);
      await send('up', null, 1000);
      await expect(pane(page, 'Plan').getByRole('heading', { level: 1, name: 'Plan', exact: true })).toBeVisible();
      await screenStill(page);
      await noSideways(page, 'Plan, swiped back to');
    }

    // One offs: Filter is whole and pressed where it's drawn; on phone it's beside Add one off, over the list's right edge.
    await go(page, 'One offs');
    await noSideways(page, 'One offs');

    if (phone) {
      // Over the keyboard, a sheet's colour goes on down behind the keyboard's see-through bar, from edge to edge.
      await page.getByRole('button', { name: 'Capture a task' }).click();
      const sheet = page.getByRole('dialog');
      await page.evaluate(() => document.documentElement.style.setProperty('--keyboard', '216px'));
      await screenStill(page);
      const foot = await sheet.evaluate((e) => e.getBoundingClientRect().bottom);
      expect(foot).toBeCloseTo(height - 216, 0);
      const colour = async (x: number, y: number) => (await page.screenshot({ clip: { x, y, width: 1, height: 1 } })).toString('base64');
      const own = await colour(3, foot - 6);
      for (const x of [3, width - 4]) for (const below of [2, 50, 90]) expect(await colour(x, foot + below), `${below} below the sheet, at ${x}`).toBe(own);
      await sheet.getByRole('button', { name: 'Cancel' }).click();
      await page.evaluate(() => document.documentElement.style.removeProperty('--keyboard'));
    }

    const oneOffs = pane(page, 'One offs');
    const filter = oneOffs.getByRole('button', { name: /^Filter by tag, showing/ });
    await expect(filter).toBeInViewport({ ratio: 1 });
    await filter.click({ trial: true });
    if (phone) {
      const [f, add, list] = [await box(filter), await box(oneOffs.getByRole('button', { name: 'Add one off' })), await box(oneOffs.locator('.card').first())];
      expect(f.y).toBeCloseTo(add.y, 0);
      expect(f.x).toBeGreaterThanOrEqual(add.x + add.width);
      expect(Math.abs(f.x + f.width - list.x - list.width)).toBeLessThanOrEqual(1);
    }

    // A tag typed in a title: its list opens under the field, whole and on the screen, with the form's button in reach.
    if (phone) await pane(page, 'One offs').getByRole('button', { name: 'Add one off' }).click();
    const adding = page.getByRole('form', { name: 'Add a one off' });
    const field = adding.getByLabel('Title');
    await field.click();
    await field.pressSequentially('Buy paint #err');
    const tags = page.getByRole('listbox', { name: 'Tags' });
    await expect(tags.getByRole('option')).toHaveCount(2);
    await expect(tags).toBeInViewport({ ratio: 1 });
    const [under, listed] = [await box(field), await box(tags)];
    expect(listed.y).toBeGreaterThanOrEqual(under.y + under.height);
    expect(listed.x >= 0 && listed.x + listed.width <= width, "the tags' list is off the screen").toBe(true);
    if (phone) await expect(adding.getByRole('button', { name: 'Add one off' })).toBeInViewport({ ratio: 1 });
    await field.fill('');
    if (phone) await adding.getByRole('button', { name: 'Cancel' }).click();

    // Picking a project: its name beside when it is, both inside the row.
    await pane(page, 'One offs').getByRole('button', { name: 'Thing to do about the house 2', exact: true }).click();
    await page.getByRole('dialog', { name: 'Thing to do about the house 2' }).getByLabel('Belongs to').click();
    const places = page.getByRole('listbox', { name: 'Belongs to' }).getByRole('option', { name: /, This stretch$/ });
    await expect(places).toHaveCount(NAMES.length);
    const drawn = await places.evaluateAll((all) =>
      all.map((e) => {
        // The words themselves, since under a long name their line's own spacing reaches a hair past the row.
        const words = document.createRange();
        words.selectNodeContents(e.querySelector('.pkend')!);
        const [row, when] = [e.getBoundingClientRect(), words.getBoundingClientRect()];
        // From the row's top to its first words, and from its last to its foot.
        words.selectNodeContents(e);
        const lines = [...words.getClientRects()].filter((r) => r.width > 0);
        const room = [Math.min(...lines.map((r) => r.top)) - row.top, row.bottom - Math.max(...lines.map((r) => r.bottom))];
        return { inside: when.left >= row.left && when.right <= row.right && when.bottom <= row.bottom, whole: e.scrollWidth <= e.clientWidth, room, tall: row.height };
      }),
    );
    // However many lines a row takes, it has the room above and below that a row of one line has.
    const one = drawn.reduce((a, b) => (b.tall < a.tall ? b : a));
    for (const [i, d] of drawn.entries()) {
      expect(d, `place ${i + 1}`).toMatchObject({ inside: true, whole: true });
      for (const n of [0, 1]) expect(Math.abs(d.room[n]! - one.room[n]!), `place ${i + 1}'s room ${n ? 'below' : 'above'}`).toBeLessThanOrEqual(2);
    }
    await page.keyboard.press('Escape');
    await expect(places).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog', { name: 'Thing to do about the house 2' })).toHaveCount(0);

    // Planning a stretch: Add is at the top of its steps, in sight as the step opens.
    await go(page, 'Plan');
    await openCurrentPlan(page);
    await pane(page, 'Plan').getByRole('button', { name: 'More for Plan' }).click();
    await page.getByRole('menuitem', { name: 'Plan the next stretch early' }).click();
    const step = (name: string) => page.getByRole('navigation', { name: 'Planning steps' }).getByRole('button', { name: new RegExp(`^(\\d\\. )?${name}`) }).click();
    for (const [name, add] of [['Goals', 'Add goal'], ['Practices', 'Add practice'], ['Projects', 'Add project']] as const) {
      await step(name);
      await expect(page.getByRole('heading', { name: new RegExp(`${name}\\.`) })).toBeVisible();
      await expect(page.getByRole('button', { name: add, exact: true })).toBeInViewport({ ratio: 1 });
      expect(await page.locator('.flowpane').evaluate((p) => p.scrollWidth - p.clientWidth), `planning's ${name} scrolls sideways`).toBe(0);
    }
    // Projects' rows are laid out one way however long the name: the name, its status under that, then its goal, each from
    // one edge, the chevrons in one column, with every timeline level with its name on a computer. Diamonds, Project end's ringed one too, keep one
    // distance from their words.
    const rows = await page.getByRole('region', { name: 'Projects in this plan' }).locator('.qline:not(.qhead), .prow').evaluateAll((all) =>
      all.map((row) => {
        const at = (s: string) => row.querySelector(s)!.getBoundingClientRect();
        const [name, stat, goal, track] = [at('.qbtn > span'), at('.plstat .pill'), at('.plgoalline > span'), at('[role="group"]')];
        const words = [...row.querySelectorAll('.planname, .plname')].map((b) => {
          const mark = b.querySelector('.pdot, .msdia')!.getBoundingClientRect();
          const text = document.createRange();
          text.selectNodeContents(b.lastChild!);
          return Math.round(text.getBoundingClientRect().left - (mark.left + mark.width / 2));
        });
        return {
          from: [name, stat, goal].map((r) => Math.round(r.left - row.getBoundingClientRect().left)),
          chevron: [Math.round(at('.qbtn > svg').right - row.getBoundingClientRect().left), Math.round(at('.qbtn > svg').top - name.top)],
          // From the name's last line to its status, and from that to the goal.
          under: [Math.round(stat.top - name.bottom), Math.round(goal.top - stat.bottom)],
          track: Math.round(track.left - row.getBoundingClientRect().left),
          level: Math.round(track.top - at('.qbtn').top),
          inside: at('.plgoal').right <= row.getBoundingClientRect().right,
          words: [...new Set(words)],
        };
      }),
    );
    expect(rows).toHaveLength(NAMES.length);
    for (const r of rows) {
      expect(r).toMatchObject({ from: [0, 0, 0], inside: true, under: rows[0]!.under, chevron: rows[0]!.chevron, track: rows[0]!.track, words: rows[0]!.words });
      if (!phone) expect(r.level).toBe(0);
    }
    expect(Math.min(...rows[0]!.under)).toBeGreaterThan(0);
    expect(rows[0]!.words).toHaveLength(1);
    // The ring reaches 12px from the middle of its diamond.
    expect(rows[0]!.words[0]).toBeGreaterThanOrEqual(16);
    // A row's Process, a computer's only: its words in the middle of its box, which hover fills.
    if (!phone) {
      await seed(page, [{ type: 'task', id: 'i1', fields: { kind: 'inbox', title: 'Call the plumber' } }]);
      await step('Inbox');
      const process = page.getByRole('button', { name: 'Process Call the plumber' });
      const [before, after] = await process.evaluate((b) => {
        const words = document.createRange();
        words.selectNodeContents(b);
        const [r, t] = [b.getBoundingClientRect(), words.getBoundingClientRect()];
        return [t.left - r.left, r.right - t.right];
      });
      expect(before).toBeCloseTo(after!, 0);
    }
  });
}

// Weekly planning's Planned: no name is cut, and what a row opens keeps to the screen, on desktop with its arrow at the row.
for (const [width, height] of [...PHONES, ...WIDER]) {
  test(`Planned's rows at ${width} by ${height}`, async ({ page }, info) => {
    const phone = info.project.name === 'phone';
    test.skip(phone !== PHONES.some(([w]) => w === width), 'phones as a phone, and wider screens as a computer');
    test.skip(onMac && width < 900, "the Mac app's window is never narrower than 900");
    await page.setViewportSize({ width, height });
    await page.clock.install({ time: NOW });
    // Nothing on the calendar, so no question about a block that ended is over the foot of a small window.
    const pick = (task: string): Seed => ({ type: 'week_pick', id: `pick:2026-11-02:${task}`, fields: { week_start: '2026-11-02', task_id: task, minutes: 60 } });
    await openSeeded(page, [...records.filter((r) => r.type !== 'week_plan' && r.type !== 'time_block'), ...NAMES.map((_, i) => pick(`pt${i}`)), { type: 'project', id: 'p1', fields: { weekly_aim: 120 } }]);
    await startPlanningOnToday(page);
    if (phone) await page.getByRole('button', { name: /^Planned, / }).click();
    const rows = page.getByRole('region', { name: 'Planned', exact: true }).getByRole('list', { name: 'Projects' }).getByRole('button');
    await expect(rows).toHaveCount(NAMES.length);
    expect(await rows.evaluateAll((all) => all.filter((b) => [b, ...b.querySelectorAll('.wn')].some((e) => e.scrollWidth > e.clientWidth + 1)).map((b) => b.textContent))).toEqual([]);
    for (const at of [0, NAMES.length - 1]) {
      const row = rows.nth(at);
      await row.scrollIntoViewIfNeeded();
      await row.click();
      const popup = page.getByRole('dialog').filter({ hasText: '1 task · 1h' });
      await popup.getByRole('button', { name: /^1h this week/ }).click();
      await expect(popup.getByRole('slider', { name: 'This week' })).toBeInViewport({ ratio: 1 });
      const [b, r] = [await box(popup), await box(row)];
      expect(b.x >= 0 && b.x + b.width <= width && b.y >= 0 && b.y + b.height <= height + 1, 'the popup is off the screen').toBe(true);
      if (!phone) {
        const tip = await box(popup.locator('.pointarrow'));
        const [x, y] = [tip.x + tip.width / 2, tip.y + tip.height / 2];
        expect(x > r.x - 12 && x < r.x + r.width + 12 && y > r.y - 12 && y < r.y + r.height + 12, 'the arrow is away from its row').toBe(true);
        expect(b.x + b.width <= r.x + 1 || b.x >= r.x + r.width - 1 || b.y >= r.y + r.height - 1 || b.y + b.height <= r.y + 1, 'the popup is over its row').toBe(true);
      }
      await page.keyboard.press('Escape');
      await expect(popup).toHaveCount(0);
      await expect(row).toBeFocused();
    }
  });
}

/** Every button is on the screen and holds its words, and nothing scrolls sideways. In a question, all of it shows. */
const holds = (page: Page, phone: boolean) => async (scope: Locator, what: string, names: string[]) => {
  for (const body of phone ? [17, 53] : [17]) {
    await textSize(page, body);
    await expect(page.locator('[data-layout][data-text=large]')).toHaveCount(body === 53 ? 1 : 0, { timeout: 20_000 });
    await expect(scope.getByRole('button')).toHaveText(names);
    await screenStill(page);
    const at = `${what} at ${body}`;
    for (const name of names) {
      const button = scope.getByRole('button', { name, exact: true });
      await button.scrollIntoViewIfNeeded();
      await expect(button, `${at}: ${name}`).toBeInViewport({ ratio: 0.99 });
      expect(await button.evaluate((b) => b.scrollWidth <= b.clientWidth + 1 && b.scrollHeight <= b.clientHeight + 1), `${at}: ${name} holds its words`).toBe(true);
    }
    const wide = await scope.evaluate((e) => [e, ...e.querySelectorAll('*')].filter((x) => x.getBoundingClientRect().width > 1 && (x.getBoundingClientRect().right > innerWidth + 1 || x.getBoundingClientRect().left < -1)).map((x) => x.className));
    expect(wide, `${at}: past the screen's edge`).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), `${at} scrolls sideways`).toBeLessThanOrEqual(0);
  }
  await textSize(page, 17);
};

// Signing out of a browser: each question, the Account card and the Signed out page, on a phone at the largest text too.
for (const [width, height] of [...PHONES, ...WIDER]) {
  test(`signing out at ${width} by ${height}`, async ({ page, context, baseURL }, info) => {
    const phone = info.project.name === 'phone';
    test.skip(phone !== PHONES.some(([w]) => w === width), 'phones as a phone, and wider screens as a computer');
    test.skip(onMac, 'The Mac app keeps the plan on the Mac.');
    test.setTimeout(90_000);
    await page.setViewportSize({ width, height });
    const api = await backend(context, baseURL!);
    await openSignedIn(page, api);

    const fits = holds(page, phone);
    const card = account(page);
    const dialog = page.getByRole('dialog');
    const out = page.locator('.setup');

    await unsynced(page, api, ['Buy stamps', 'Call the bank', 'Book the dentist', 'Water the plants'], 'hangs');
    await card.getByRole('button', { name: 'Sign out', exact: true }).click();
    const [stop, busy] = [card.getByRole('button', { name: 'Cancel' }), card.getByRole('button', { name: 'Signing out…' })];
    await expect(busy).toBeVisible();
    expect((await box(stop)).y, 'Cancel is beside it').toBe((await box(busy)).y);
    await stop.click();
    await expect(card.getByRole('button', { name: 'Sign out', exact: true })).toBeVisible();

    api.sync = 'error';
    await page.reload();
    await settled(page);
    await openSettings(page);
    await card.getByRole('button', { name: 'Sign out', exact: true }).click();
    await fits(dialog, 'a sync that failed', ['Try again', 'Sign out anyway', 'Cancel']);
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    api.sync = 'offline';
    await card.getByRole('button', { name: 'Sign out', exact: true }).click();
    await fits(dialog, 'offline', ['Sign out anyway', 'Cancel']);

    // Left at the question, the next page says so.
    await page.reload();
    await fits(out, 'signed out with changes waiting', ['Sign in', 'Erase from this browser']);
    await out.getByRole('button', { name: 'Erase from this browser' }).click();
    await fits(dialog, 'the question to erase', ['Yes, erase', 'Cancel']);
    await dialog.getByRole('button', { name: 'Yes, erase' }).click();
    await fits(out, 'signed out', ['Sign in']);

    // A sign-in that ran out, in a browser of its own.
    api.sync = 'ok';
    const other = await context.browser()!.newContext({ ...info.project.use, baseURL: baseURL! });
    try {
      const lapsed = await other.newPage();
      await lapsed.setViewportSize({ width, height });
      await openSignedIn(lapsed, await backend(other, baseURL!));
      await loseSignIn(lapsed);
      await lapsed.reload();
      await openSettings(lapsed);
      const [button, box] = [account(lapsed).getByRole('button', { name: 'Erase from this browser' }), account(lapsed).locator('.card')];
      const [b, c] = [(await button.boundingBox())!, (await box.boundingBox())!];
      expect(b.x >= c.x && b.x + b.width <= c.x + c.width, 'the button is in its card').toBe(true);
    } finally {
      await other.close();
    }
  });
}

// What the Mac app and the iPhone ask instead, drawn by the browser build standing in for each.
for (const [width, height] of [...PHONES, ...WIDER]) {
  const device = PHONES.some(([w]) => w === width) ? 'iPhone' : 'Mac';
  test(`the ${device}'s Sign out at ${width} by ${height}`, async ({ page, context, baseURL }, info) => {
    const phone = info.project.name === 'phone';
    test.skip(phone !== (device === 'iPhone'), 'phones as a phone, and wider screens as a computer');
    test.skip(onMac || (!phone && width < 900), "electron/e2e/sync.spec.ts signs the Mac app out, whose window is never narrower than 900");
    await page.setViewportSize({ width, height });
    await standInFor(context, phone ? 'ios' : 'electron');
    const api = await backend(context, baseURL!);
    await openSignedIn(page, api);
    await unsynced(page, api, ['Buy stamps']);
    const fits = holds(page, phone);
    const [card, dialog] = [account(page), page.getByRole('dialog')];
    await card.getByRole('button', { name: 'Sign out', exact: true }).click();
    await expect(dialog.getByText(`Keep your plan on this ${device}?`)).toBeVisible();
    await expect(dialog.getByText("1 change hasn't synced. Erasing loses it.")).toBeVisible();
    await fits(dialog, 'keep or erase', ['Sign out and keep it', 'Sign out and erase it', 'Cancel']);
    await dialog.getByRole('button', { name: 'Sign out and erase it' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Welcome' })).toBeVisible();
  });
}
