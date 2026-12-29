// What's new on each screen, at every size of screen people have: the smallest iPhone still sold and older ones, the
// biggest, a phone on its side, iPads, the Mac app's smallest window and a big monitor. The other specs run at one phone
// size and one computer size. A feature that's placed or measured adds a check here.

import { expect, onMac, test } from './platform';
import type { Locator, Page } from '@playwright/test';
import { finger } from './finger';
import { openGoal, openProjectPopup, openSeeded, pane, screenStill, settled } from './seed';
import type { Seed } from './seed';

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
    const phone = info.project.name === 'phone';
    test.skip(phone !== PHONES.some(([w]) => w === width), 'phones as a phone, and wider screens as a computer');
    test.skip(onMac && width < 900, "the Mac app's window is never narrower than 900");
    await page.setViewportSize({ width, height });
    await page.clock.install({ time: NOW });
    await openSeeded(page, records);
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
  });
}
