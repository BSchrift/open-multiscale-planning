// What's new on each screen, at every size of screen people have: the smallest iPhone still sold and older ones, the
// biggest, a phone on its side, iPads, the Mac app's smallest window and a big monitor. The other specs run at one phone
// size and one computer size. A feature that's placed or measured adds a check here.

import { expect, onMac, test } from './platform';
import type { Locator, Page } from '@playwright/test';
import { openCurrentPlan, openGoal, openProjectPopup, openSeeded, pane, screenStill, seed, settled } from './seed';
import type { Seed } from './seed';
import { NOW as BREAD_DAY, SAMPLE as SHORT_BLOCKS } from './short-blocks-sample';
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
  ...NAMES.flatMap((title, i): Seed[] => [
    { type: 'project', id: `p${i}`, fields: { objective_id: 'g', title, state: 'active', start: `2026-10-${10 + i}`, end: `2026-1${i % 2 ? 1 : 2}-${20 + i}` } },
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

/** Pressed where short blocks are in a row, the five cards they rise as are whole on the screen, with Cancel. */
async function cardsFit(page: Page, phone: boolean) {
  const block = page.locator(':is([data-block="row1"], [data-id="row1"])').filter({ visible: true });
  await block.evaluate((e) => e.scrollIntoView({ block: 'center' }));
  const r = await box(block);
  const press = { x: r.x + r.width / 2, y: r.y + r.height / 2 };
  await (phone ? page.touchscreen.tap(press.x, press.y) : page.mouse.click(press.x, press.y));
  const cards = page.getByRole('dialog', { name: /^Which block\?/ });
  await expect(cards.locator('.liftcard')).toHaveCount(5);
  await page.evaluate(() => Promise.all([...document.querySelectorAll('.liftcard')].flatMap((c) => c.getAnimations()).map((a) => a.finished.catch(() => undefined))));
  for (const b of await cards.getByRole('button').all()) await expect(b).toBeInViewport({ ratio: 1 });
  // The nearest is under the press, unless the cards have come up to the foot of the screen.
  const foot = await box(cards.getByRole('button', { name: 'Cancel' }));
  if (foot.y + foot.height < page.viewportSize()!.height - 16) {
    expect(await page.evaluate(({ x, y }) => (document.elementFromPoint(x, y)?.closest('.liftcard') as HTMLElement | null)?.dataset.pick, press)).toBe('row1');
  }
  await page.keyboard.press('Escape');
  await expect(cards).toHaveCount(0);
}

for (const [width, height] of [...PHONES, ...WIDER]) {
  test(`at ${width} by ${height}`, async ({ page }, info) => {
    const phone = info.project.name === 'phone';
    test.skip(phone !== PHONES.some(([w]) => w === width), 'phones as a phone, and wider screens as a computer');
    test.skip(onMac && width < 900, "the Mac app's window is never narrower than 900");
    await page.setViewportSize({ width, height });
    await page.clock.install({ time: NOW });
    await openSeeded(page, [...records, ...inbox(width === 320 ? 28 : 3)]);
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
      const b = await box(popup);
      expect(b.x >= 0 && b.x + b.width <= width && b.y >= 0 && b.y + b.height <= height + 1, 'the popup is off the screen').toBe(true);
      await popup.getByRole('button', { name: 'Cancel' }).click();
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

    // Planning a stretch: Add project and Add practice are at the top of their steps, in sight as the step opens.
    await go(page, 'Plan');
    await openCurrentPlan(page);
    await pane(page, 'Plan').getByRole('button', { name: 'More for Plan' }).click();
    await page.getByRole('menuitem', { name: 'Plan the next stretch early' }).click();
    const step = (name: string) => page.getByRole('navigation', { name: 'Planning steps' }).getByRole('button', { name: new RegExp(`^(\\d\\. )?${name}`) }).click();
    for (const [name, add] of [['Practices', 'Add practice'], ['Projects', 'Add project']] as const) {
      await step(name);
      await expect(page.getByRole('heading', { name: new RegExp(`${name}\\.`) })).toBeFocused();
      await expect(page.getByRole('button', { name: add, exact: true })).toBeInViewport({ ratio: 1 });
      expect(await page.locator('.flowpane').evaluate((p) => p.scrollWidth - p.clientWidth), `planning's ${name} scrolls sideways`).toBe(0);
    }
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

for (const [width, height] of [...PHONES, ...WIDER]) {
  test(`at ${width} by ${height}, the cards that short blocks rise as fit the screen`, async ({ page }, info) => {
    const phone = info.project.name === 'phone';
    test.skip(phone !== PHONES.some(([w]) => w === width), 'phones as a phone, and wider screens as a computer');
    test.skip(onMac && width < 900, "the Mac app's window is never narrower than 900");
    await page.setViewportSize({ width, height });
    await page.clock.install({ time: BREAD_DAY });
    await openSeeded(page, SHORT_BLOCKS);
    await page.addStyleTag({ content: '.toast { display: none !important; }' });
    // Friday's eight in a row, on the phone's Today or a computer's Week.
    if (phone) await pressDay(page, /^Fri Dec 11/);
    else await go(page, 'Week');
    await screenStill(page);
    await settled(page);
    await cardsFit(page, phone);
    await noSideways(page, 'the day');
  });
}
