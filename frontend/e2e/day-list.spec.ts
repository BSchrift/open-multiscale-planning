// A day's list of tasks with no time: on phone, "For today" pinned under the strip's day row, two rows, Add task and "N
// more", ticked in place; "For tomorrow" on the day after; and at the accessibility text sizes, scrolling with the page,
// folded. Today has its list with nothing on it too, open on Add task, which opens Capture on that day.

import { actMidSlide, expect, test } from './platform';
import type { Locator, Page } from '@playwright/test';
import { expectOnTop, expectTapTarget, openSeeded, pane, readRecord, screenStill, seed, settled, skipPlanningOnToday } from './seed';
import type { Seed } from './seed';
import { openStrip, waitingSheet } from './today';

test.use({ timezoneId: 'America/Los_Angeles' });

// Wednesday Dec 9, 2026, 1pm in Los Angeles, eight hours behind UTC.
const at = (day: number, time: string) => {
  const [h, m] = time.split(':').map(Number);
  return new Date(Date.UTC(2026, 11, day, h! + 8, m ?? 0)).toISOString().replace('.000Z', 'Z');
};
const once = (from: string) => ({ schedule: { type: 'once', from, to: null }, next_due: from });
const SEEDS: Seed[] = [
  // The stretch is planned, so no row to plan it comes between the list and the day.
  { type: 'settings', id: 'settings', fields: { plan_stretch: { last_planned: '2027-01-01' } } },
  { type: 'week_plan', id: 'week:2026-12-07', fields: { week_start: '2026-12-07', finished_at: at(7, '08:00') } },
  { type: 'project', id: 'p1', fields: { title: 'Write the report', state: 'active', start: '2026-10-01', end: '2027-01-31' } },
  { type: 'task', id: 't-outline', fields: { title: 'Outline chapter 3', kind: 'project', project_id: 'p1', estimate_min: 60, ...once('2026-12-09') } },
  { type: 'time_block', id: 'b-outline', fields: { task_id: 't-outline', start: at(9, '15:30'), end: at(9, '16:30'), tz: 'America/Los_Angeles' } },
  { type: 'task', id: 't-parcel', fields: { title: 'Pick up the parcel', kind: 'inbox', ...once('2026-12-09'), between_from: 900, between_to: 1020 } },
  { type: 'task', id: 't-books', fields: { title: 'Return the library books', kind: 'one_off', estimate_min: 20, ...once('2026-12-07') } },
  { type: 'task', id: 't-email', fields: { title: 'Email Sam the figures', kind: 'project', project_id: 'p1', estimate_min: 15, ...once('2026-12-09') } },
  { type: 'task', id: 't-hair', fields: { title: 'Book a haircut', kind: 'inbox', ...once('2026-12-09') } },
  { type: 'task', id: 't-stamps', fields: { title: 'Buy stamps', kind: 'one_off', estimate_min: 15, ...once('2026-12-09') } },
  { type: 'task', id: 't-gas', fields: { title: 'Pay the gas bill', kind: 'one_off', estimate_min: 10, deadline: true, ...once('2026-12-11') } },
  { type: 'task', id: 't-gift', fields: { title: 'Order a present', kind: 'one_off', estimate_min: 30, ...once('2026-12-10') } },
  { type: 'task', id: 't-plants', fields: { title: 'Water the plants', kind: 'one_off', ...once('2026-12-09'), done_at: at(9, '09:00') } },
];

async function open(page: Page, records: Seed[] = SEEDS, now = '13:00') {
  await page.clock.install({ time: new Date(at(9, now)) });
  await openSeeded(page, records);
  await expect(page.getByRole('region', { name: "Today's timeline" })).toBeVisible();
}
/** Today with nothing on its list: its tasks have no day. */
const NOTHING = SEEDS.map((s) => (s.type === 'task' && s.id !== 't-outline' ? { ...s, fields: { ...s.fields, schedule: null, next_due: null } } : s));
const list = (page: Page, name = 'For today') => page.getByRole('region', { name });
const circles = (region: Locator) => region.getByRole('checkbox');
const shots = (name: string) => `${process.env.SHOTS_DIR ?? test.info().outputDir}/${name}.png`;

test.describe('phone', () => {
  test.beforeEach(({}, info) => test.skip(info.project.name !== 'phone', "the phone's list"));

  test('For today is pinned under the day row, two rows, Add task and "4 more", and stays there as the day scrolls', async ({ page }) => {
    await open(page);
    const band = list(page);
    await expect(circles(band)).toHaveCount(2);
    expect(await circles(band).evaluateAll((els) => els.map((e) => e.getAttribute('aria-label')))).toEqual([
      'Pick up the parcel done',
      'Return the library books done',
    ]);
    const fold = band.getByRole('button', { name: /^For today/ });
    await expect(fold).toHaveAccessibleName('For today, 6 tasks, 1 hour, 2 not estimated');
    await expect(band.getByText('6 · 1h+')).toBeVisible();
    await expect(band.getByRole('button', { name: '4 more' })).toBeVisible();
    const add = band.getByRole('button', { name: 'Add task for today' });
    await expect(band.getByRole('button', { name: 'Pick up the parcel, Inbox, between 3pm and 5pm' })).toBeVisible();
    await expect(band.getByRole('button', { name: 'Return the library books, One off, carried from Monday' })).toBeVisible();
    for (const target of [band.locator('.checktarget').first(), fold, band.getByRole('button', { name: '4 more' }), add]) await expectTapTarget(target);
    // The task with a block is on the timeline, not the list; the Due row is gone.
    await expect(band.getByRole('checkbox', { name: 'Outline chapter 3 done' })).toHaveCount(0);
    await expect(page.getByRole('group', { name: 'Due today' })).toHaveCount(0);

    // The band and the day row together fit in a third of the screen, and the band stays just under the day row as the
    // day scrolls to the evening.
    const slim = page.getByRole('button', { name: /\. Show the week$/ });
    const fits = async () => {
      const [s, b] = [(await slim.boundingBox())!, (await band.boundingBox())!];
      expect(b.y).toBeGreaterThanOrEqual(s.y + s.height - 1);
      expect(b.y + b.height - s.y).toBeLessThanOrEqual(page.viewportSize()!.height / 3);
      return b.y;
    };
    await page.screenshot({ path: shots('phone-light') });
    const top = await fits();
    await page.locator('.pane[aria-label="Today"]').evaluate((p) => p.scrollBy(0, 600));
    await expect(page.locator('.dayhr', { hasText: /^9pm$/ })).toBeInViewport();
    expect(await fits()).toBeCloseTo(top, 0);
    // What the day brings into view stops clear of it: the page's scroll padding and the day's own scroll margin.
    const pane = page.locator('.pane[aria-label="Today"]');
    const pad = await pane.evaluate((p) => parseFloat(getComputedStyle(p).scrollPaddingTop));
    const margin = await page.getByRole('slider', { name: /^Outline chapter 3/ }).evaluate((el) => parseFloat(getComputedStyle(el).scrollMarginTop));
    const [b, p] = [(await band.boundingBox())!, (await pane.boundingBox())!];
    expect(pad + margin).toBeGreaterThanOrEqual(b.y + b.height - p.y - 1);
  });

  test('a tick marks a row done with Undo, focus goes on to the next circle, and it folds into "N done"', async ({ page }) => {
    await open(page);
    const band = list(page);
    await band.getByRole('checkbox', { name: 'Return the library books done' }).click();
    await expect(page.getByText('Marked Return the library books done.')).toBeVisible();
    await expect(band.getByRole('checkbox', { name: 'Email Sam the figures done' })).toBeFocused();
    await expect(band.getByText('5 · 40m+')).toBeVisible();
    await expect.poll(async () => (await readRecord(page, 'task', 't-books'))?.done_at).toBeTruthy();
    await page.getByRole('button', { name: 'Undo' }).click();
    await expect(band.getByRole('checkbox', { name: 'Return the library books done' })).not.toBeChecked();
    await expect.poll(async () => (await readRecord(page, 'task', 't-books'))?.done_at).toBeNull();

    // "4 more" shows the rest, focus on the first of them, then what's done folds under "1 done".
    await band.getByRole('button', { name: '4 more' }).click();
    await expect(band.getByRole('checkbox', { name: 'Email Sam the figures done' })).toBeFocused();
    await expect(circles(band)).toHaveCount(6);
    await band.getByRole('button', { name: '1 done' }).click();
    await expect(band.getByRole('checkbox', { name: 'Water the plants done' })).toBeChecked();
  });

  // For half a second a ticked row fades with the row after it already under it, and "1 done" closes with its row still in
  // it: a row more than fits a third of the screen. And the row after can be taller, by its name. The list stays pinned
  // through that, and the page where it was.
  test.describe('ticked with the day scrolled, the list stays pinned and the page stays where it is', () => {
    test.use({ viewport: { width: 393, height: 852 } });
    const books = (page: Page) => list(page).getByRole('checkbox', { name: 'Return the library books done' });
    /** Today scrolled down, and what checks the list has stayed pinned, and the page put, since. */
    const scrolled = async (page: Page, records: Seed[]) => {
      await open(page, records);
      const today = page.locator('.pane[aria-label="Today"]');
      const band = list(page);
      await today.evaluate((p) => p.scrollBy(0, 300));
      await band.evaluate((el) => {
        const seen = window as unknown as { unpinned: number };
        seen.unpinned = 0;
        new MutationObserver(() => void (el.classList.contains('pinned') || seen.unpinned++)).observe(el, { attributeFilter: ['class'] });
      });
      const top = await today.evaluate((p) => p.scrollTop);
      return async () => {
        await expect(band.locator('.leaving, .foldbox[data-moving]')).toHaveCount(0);
        expect(await page.evaluate(() => (window as unknown as { unpinned: number }).unpinned)).toBe(0);
        await expect(band).toHaveClass(/\bpinned\b/);
        await expect.poll(() => today.evaluate((p) => p.scrollTop)).toBeCloseTo(top, -1);
      };
    };

    test('a row, and its Undo', async ({ page }) => {
      const held = await scrolled(page, SEEDS);
      await books(page).tap();
      await expect(list(page).locator('.leaving')).toHaveCount(1);
      await held();
      await expect(list(page).getByRole('checkbox', { name: 'Email Sam the figures done' })).toBeFocused();
      await page.getByRole('button', { name: 'Undo' }).tap();
      await expect(books(page)).toBeFocused();
      await held();
    });

    test('the last row, with "1 done" open under it, and both unticked there', async ({ page }) => {
      const some = new Set(['t-books', 't-plants']);
      const held = await scrolled(page, NOTHING.map((s) => (some.has(s.id!) ? SEEDS.find((x) => x.id === s.id)! : s)));
      const done = (n: number) => list(page).getByRole('button', { name: `${n} done`, exact: true });
      await done(1).tap();
      await books(page).tap();
      await expect(done(2)).toBeVisible();
      await expect(list(page).getByRole('button', { name: /^For today/ })).toBeFocused();
      await held();
      // The last of them unticked closes what's done, over the row it leaves.
      await list(page).getByRole('checkbox', { name: 'Water the plants done' }).tap();
      await expect(done(1)).toBeVisible();
      await books(page).tap();
      await expect(list(page).getByRole('button', { name: /done$/ })).toHaveCount(0);
      await held();
    });
  });

  test('the last row under "1 done" unticked from the keyboard, focus goes with it to its circle, and the page stays where it is', async ({ page }) => {
    const some = new Set(['t-books', 't-plants']);
    await open(page, NOTHING.map((s) => (some.has(s.id!) ? SEEDS.find((x) => x.id === s.id)! : s)));
    await settled(page);
    const today = page.locator('.pane[aria-label="Today"]');
    await list(page).getByRole('button', { name: '1 done' }).tap();
    const plants = list(page).getByRole('checkbox', { name: 'Water the plants done' });
    await expect(plants).toBeChecked();
    await expect(list(page).locator('.foldbox[data-moving]')).toHaveCount(0);
    const top = await today.evaluate((p) => p.scrollTop);
    await plants.focus();
    await page.keyboard.press('Space');
    await expect(list(page).getByRole('button', { name: '1 done' })).toHaveCount(0);
    // Until what's done has closed, the row is there twice, once out of reach.
    await expect(list(page).locator('.foldbox[data-moving]')).toHaveCount(0);
    await expect(plants).not.toBeChecked();
    await expect(plants).toBeFocused();
    expect(await today.evaluate((p) => p.scrollTop)).toBeCloseTo(top, 0);
  });

  test('a row unticked that goes behind "1 more", focus goes to the heading, and the page stays where it is', async ({ page }) => {
    const some = new Set(['t-books', 't-email', 't-plants']);
    await open(page, NOTHING.map((s) => (some.has(s.id!) ? SEEDS.find((x) => x.id === s.id)! : s)));
    await settled(page);
    await list(page).getByRole('button', { name: '1 done' }).tap();
    const plants = list(page).getByRole('checkbox', { name: 'Water the plants done' });
    await expect(list(page).locator('.foldbox[data-moving]')).toHaveCount(0);
    const today = page.locator('.pane[aria-label="Today"]');
    const top = await today.evaluate((p) => p.scrollTop);
    await plants.focus();
    await page.keyboard.press('Space');
    await expect(list(page).getByRole('button', { name: '1 more' })).toBeVisible();
    await expect(list(page).locator('.foldbox[data-moving]')).toHaveCount(0);
    await expect(plants).toHaveCount(0);
    await expect(list(page).getByRole('button', { name: /^For today/ })).toBeFocused();
    expect(await today.evaluate((p) => p.scrollTop)).toBeCloseTo(top, 0);
  });

  test.describe('its rows changing under it, a pinned list stays pinned past a third of the screen, and the page stays put', () => {
    const LONG = 'Ask the plumber about the kitchen tap, the boiler service and whether the radiator in the hall can move';
    // With no estimate, so a tick leaves the week's total above the list on the lines it's on.
    const row = (id: string, title: string): Seed => ({ type: 'task', id, fields: { title, kind: 'one_off', ...once('2026-12-09') } });
    /** Today with these on its list, in this order, at a body text size, scrolled down the day. */
    const scrolled = async (page: Page, titles: string[], body = 17) => {
      await page.addInitScript(
        (px) =>
          addEventListener('DOMContentLoaded', () => {
            const style = document.createElement('style');
            style.textContent = `[data-layout='phone'] { --pt: calc(${px}px / 17) !important; }`;
            document.head.append(style);
          }),
        body,
      );
      // 9am, with a block at 11am, so there's a day to scroll down, and nothing unscheduled, whose count comes in later.
      const morning = SEEDS.filter((s) => s.type !== 'task' || s.id === 't-outline').map((s) => (s.id === 'b-outline' ? { ...s, fields: { ...s.fields, start: at(9, '11:00'), end: at(9, '12:00') } } : s));
      await open(page, [...morning, ...titles.map((title, i) => row(`a${i}`, title))], '09:00');
      await settled(page);
      await expect(list(page)).toHaveClass(/\bpinned\b/);
      await page.locator('.pane[aria-label="Today"]').evaluate((p) => p.scrollBy(0, 400));
    };
    /** Where the page is scrolled, where 9pm is drawn on the screen, and the list, to the pixel. */
    const placed = async (page: Page) => {
      await expect(list(page).locator('.leaving, .foldbox[data-moving]')).toHaveCount(0);
      return page.evaluate(() => {
        const band = document.querySelector<HTMLElement>('.dlband')!;
        const nine = [...document.querySelectorAll('.dppane:not(.dpside) .dayhr')].find((h) => h.textContent === '9pm')!;
        return { scroll: band.closest('.pane')!.scrollTop, nine: nine.getBoundingClientRect().top, pinned: band.classList.contains('pinned'), tall: band.offsetHeight };
      });
    };
    const same = (a: number, b: number) => expect(Math.abs(a - b), `${a} is not ${b}`).toBeLessThanOrEqual(1);

    for (const [what, next, body] of [
      ['a short name', 'Water the plants', 17],
      ['a name on three lines', LONG, 17],
      ['a name on two lines at the largest usual text', 'Ask the plumber about the kitchen tap and the boiler', 23],
    ] as const) {
      test(`a tick that brings up ${what}, and its Undo`, async ({ page }) => {
        await scrolled(page, ['Buy stamps', 'Call the bank', next, 'Sweep the yard'], body);
        const before = await placed(page);
        await list(page).getByRole('checkbox', { name: 'Buy stamps done' }).tap();
        await expect(list(page).getByRole('checkbox', { name: `${next} done` })).toBeVisible();
        const after = await placed(page);
        expect(after.pinned).toBe(true);
        same(after.scroll, before.scroll);
        // Taller by the name alone, which the day under it makes way for.
        same(after.nine - before.nine, after.tall - before.tall);
        await page.getByRole('button', { name: 'Undo' }).tap();
        await expect(list(page).getByRole('checkbox', { name: 'Buy stamps done' })).toBeVisible();
        const back = await placed(page);
        expect([back.pinned, back.tall]).toEqual([true, before.tall]);
        same(back.scroll, before.scroll);
        same(back.nine, before.nine);
      });
    }

    test.describe('until', () => {
      /** Pinned, though past a third, by a tick that brought up a name on three lines. */
      const past = async (page: Page) => {
        await scrolled(page, ['Buy stamps', 'Call the bank', LONG, 'Sweep the yard']);
        await list(page).getByRole('checkbox', { name: 'Buy stamps done' }).tap();
        await expect(list(page).getByRole('checkbox', { name: `${LONG} done` })).toBeVisible();
        const now = await placed(page);
        expect(now.pinned).toBe(true);
        return now;
      };

      test('"1 more" is tapped, which brings its heading into view', async ({ page }) => {
        await past(page);
        await list(page).getByRole('button', { name: '1 more' }).tap();
        await expect(list(page)).not.toHaveClass(/\bpinned\b/);
        await expectOnTop(list(page).getByRole('button', { name: /^For today/ }));
      });

      test('"1 done" is tapped, and a tick under it doesn\'t pin it again while it\'s past the third', async ({ page }) => {
        const some = new Set(['t-parcel', 't-books', 't-plants']);
        await open(page, NOTHING.map((s) => (some.has(s.id!) ? SEEDS.find((x) => x.id === s.id)! : s)));
        await settled(page);
        await list(page).getByRole('button', { name: '1 done' }).tap();
        await expect(list(page).locator('.foldbox[data-moving]')).toHaveCount(0);
        await expect(list(page)).not.toHaveClass(/\bpinned\b/);
        const before = await placed(page);
        await list(page).getByRole('checkbox', { name: 'Return the library books done' }).tap();
        await expect(list(page).getByRole('button', { name: '2 done' })).toBeVisible();
        const after = await placed(page);
        expect([after.pinned, after.tall]).toEqual([false, before.tall]);
        same(after.scroll, before.scroll);
        // Closed again, it fits, and pins.
        await list(page).getByRole('button', { name: '2 done' }).tap();
        await expect(list(page)).toHaveClass(/\bpinned\b/);
      });

      test('"1 more" is tapped, and a tick brings it back within the third', async ({ page }) => {
        await scrolled(page, ['Buy stamps', 'Call the bank', 'Water the plants']);
        await list(page).getByRole('button', { name: '1 more' }).tap();
        await expect(list(page)).not.toHaveClass(/\bpinned\b/);
        await list(page).getByRole('checkbox', { name: 'Buy stamps done' }).tap();
        await expect(list(page).getByRole('button', { name: '1 done' })).toBeVisible();
        await expect(list(page)).toHaveClass(/\bpinned\b/);
      });

      test('Today shows again from another tab, where the page was', async ({ page }) => {
        const { scroll, nine } = await past(page);
        const nav = page.getByRole('navigation', { name: 'Main' });
        await nav.getByRole('button', { name: 'Plan' }).tap();
        await expect(pane(page, 'Plan')).toBeVisible();
        await screenStill(page);
        await nav.getByRole('button', { name: 'Today' }).tap();
        await screenStill(page);
        await expect(list(page)).not.toHaveClass(/\bpinned\b/);
        const back = await placed(page);
        same(back.scroll, scroll);
        same(back.nine, nine);
      });

      test('the page is at its top, where nothing moves for it', async ({ page }) => {
        await past(page);
        const today = page.locator('.pane[aria-label="Today"]');
        await today.evaluate((p) => p.scrollTo(0, 0));
        await expect(list(page)).not.toHaveClass(/\bpinned\b/);
        expect(await today.evaluate((p) => p.scrollTop)).toBe(0);
        await expect(list(page).getByRole('button', { name: /^For today/ })).toBeInViewport({ ratio: 1 });
      });

      test('it passes half the space under the day row, as on a small phone at large text: then the day stays where it is', async ({ page }) => {
        await page.setViewportSize({ width: 375, height: 667 });
        await scrolled(page, ['Buy stamps'], 23);
        const before = await placed(page);
        // As a sync brings one.
        await seed(page, [row('b1', LONG)]);
        await expect(list(page).getByRole('button', { name: /^For today, 2 tasks/ })).toBeAttached();
        await expect(list(page)).not.toHaveClass(/\bpinned\b/);
        const after = await placed(page);
        expect(after.tall).toBeGreaterThan((667 - 56) / 2);
        same(after.nine - before.nine, after.tall - before.tall);
      });
    });
  });

  test("a row's name opens its task, whose Schedule… places it from Today, taking it off the list", async ({ page }) => {
    await open(page);
    await list(page).getByRole('button', { name: '4 more' }).click();
    await list(page).getByRole('button', { name: 'Buy stamps, One off, 15 minutes' }).click();
    const popup = page.getByRole('dialog', { name: 'Buy stamps' });
    await popup.getByRole('button', { name: 'Schedule…' }).click();
    // Chosen from the keys, where focus starts: a click would first scroll the item into view, and the menu goes when
    // the page under it scrolls, as it should for a person's scroll.
    await expect(page.getByRole('menu', { name: 'Schedule' }).getByRole('menuitem').first()).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.getByText(/^Placed Buy stamps, /)).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(list(page).getByRole('checkbox', { name: 'Buy stamps done' })).toHaveCount(0);
  });

  test('the heading folds it to one line, kept on this device, and the day after is For tomorrow', async ({ page }) => {
    await open(page);
    // The page stays where it is as the list folds, and focus on the list's own controls moves nothing.
    const pane = page.locator('.pane[aria-label="Today"]');
    const top = await pane.evaluate((p) => p.scrollTop);
    const tall = (await list(page).boundingBox())!.height;
    await list(page).getByRole('button', { name: /^For today/ }).focus();
    expect(await pane.evaluate((p) => p.scrollTop)).toBe(top);
    await list(page).getByRole('button', { name: /^For today/ }).click();
    await expect(list(page).getByRole('button', { name: /^For today/ })).toHaveAttribute('aria-expanded', 'false');
    await expect(circles(list(page))).toHaveCount(0);
    await expect(list(page).getByRole('button', { name: 'Add task for today' })).toHaveCount(0);
    await page.screenshot({ path: shots('phone-folded-light') });
    await page.reload();
    await expect(list(page).getByRole('button', { name: /^For today/ })).toHaveAttribute('aria-expanded', 'false');
    await list(page).getByRole('button', { name: /^For today/ }).click();
    // Open again it's as tall as it was, still pinned, with Add task in it.
    await expectTapTarget(list(page).getByRole('button', { name: 'Add task for today' }));
    await expect.poll(async () => (await list(page).boundingBox())!.height).toBe(tall);
    await expect(list(page)).toHaveClass(/\bpinned\b/);

    const days = await openStrip(page);
    await days.getByRole('button', { name: /^Thu/ }).click();
    const tomorrow = list(page, 'For tomorrow');
    await expect(tomorrow.getByRole('button', { name: 'Order a present, One off, 30 minutes' })).toBeVisible();
    await expect(tomorrow.getByRole('button', { name: 'Pay the gas bill, One off, due Friday' })).toBeVisible();
    await expect(tomorrow.getByRole('checkbox', { name: 'Return the library books done' })).toHaveCount(0);
    await tomorrow.getByRole('button', { name: 'Add task for tomorrow' }).click();
    await expect(page.getByRole('dialog', { name: 'Capture' }).getByLabel('Day', { exact: true })).toHaveValue('2026-12-10');
  });

  test('opened past a third of the screen, by "4 more" or "1 done", it unpins and stays in view under the day row', async ({ page }) => {
    // Each with the day scrolled down, where unpinned it would be up under the day row, its place in the page.
    const opens = async (records: Seed[], name: string) => {
      await open(page, records);
      const band = list(page);
      await expect(band).toHaveClass(/\bpinned\b/);
      await band.getByRole('button', { name }).tap();
      await expect(band).not.toHaveClass(/\bpinned\b/);
      const slim = (await page.getByRole('button', { name: /\. Show the week$/ }).boundingBox())!;
      const fold = (await band.getByRole('button', { name: /^For today/ }).boundingBox())!;
      expect(fold.y).toBeGreaterThanOrEqual(slim.y + slim.height);
      expect(fold.y).toBeLessThan(slim.y + slim.height + 24);
      return fold;
    };
    const fold = await opens(SEEDS, '4 more');
    // Focus is on the first of the rows it showed, in sight under the heading.
    const next = list(page).getByRole('checkbox', { name: 'Email Sam the figures done' });
    await expect(next).toBeFocused();
    await expect(next).toBeInViewport({ ratio: 1 });
    expect((await next.boundingBox())!.y).toBeGreaterThan(fold.y + fold.height);
    const open2 = new Set(['t-parcel', 't-books', 't-plants']);
    await opens(NOTHING.map((s) => (open2.has(s.id!) ? SEEDS.find((x) => x.id === s.id)! : s)), '1 done');

    // A small phone fits one task and Add task in a third: with a second, added from the list, it stays pinned, focus still
    // on Add task in view.
    await page.setViewportSize({ width: 375, height: 667 });
    const one = NOTHING.map((s) => (s.id === 't-books' ? SEEDS.find((x) => x.id === s.id)! : s));
    await open(page, one);
    const band = list(page);
    await expect(band).toHaveClass(/\bpinned\b/);
    const add = band.getByRole('button', { name: 'Add task for today' });
    await add.tap();
    await page.getByRole('combobox', { name: 'Capture to Inbox' }).fill('Fried rice');
    await page.getByRole('button', { name: 'Save' }).tap();
    await expect(band.getByRole('button', { name: 'Fried rice, Inbox' })).toBeVisible();
    await expect(band).toHaveClass(/\bpinned\b/);
    await expect(add).toBeFocused();
    await expectOnTop(add);
    await expectOnTop(band.getByRole('button', { name: /^For today/ }));
  });

  test('opened past a third of the screen and scrolled away, it leaves the page where it was after a look at another tab', async ({ page }) => {
    await open(page);
    const band = list(page);
    await band.getByRole('button', { name: '4 more' }).tap();
    await expect(band).not.toHaveClass(/\bpinned\b/);
    const today = page.locator('.pane[aria-label="Today"]');
    const top = await today.evaluate((p) => {
      p.scrollTo(0, p.scrollHeight);
      return p.scrollTop;
    });
    await expect(band.getByRole('button', { name: /^For today/ })).not.toBeInViewport();
    const nav = page.getByRole('navigation', { name: 'Main' });
    await nav.getByRole('button', { name: 'Plan' }).tap();
    await expect(pane(page, 'Plan')).toBeVisible();
    await screenStill(page);
    await nav.getByRole('button', { name: 'Today' }).tap();
    await expect(pane(page, 'Today')).toBeVisible();
    await screenStill(page);
    await expect(band).not.toHaveClass(/\bpinned\b/);
    expect(await today.evaluate((p) => p.scrollTop)).toBeCloseTo(top, 0);
  });

  test('as Today slides back in, the list is where it rests, pinned under the day row, and its Add task takes a tap', async ({ page }) => {
    await open(page);
    const band = list(page);
    await expect(band).toHaveClass(/\bpinned\b/);
    const rest = (await band.boundingBox())!;
    const today = page.locator('.pane[aria-label="Today"]');
    const top = await today.evaluate((p) => p.scrollTop);
    const nav = page.getByRole('navigation', { name: 'Main' });
    await nav.getByRole('button', { name: 'Plan' }).tap();
    await expect(pane(page, 'Plan')).toBeVisible();
    await screenStill(page);
    // Stopped half way through its slide, where it's measured and tapped, then let on.
    await actMidSlide(page);
    await nav.getByRole('button', { name: 'Today' }).tap();
    await page.waitForFunction(() => document.querySelector('.pane[aria-label="Today"][data-enter]')?.getAnimations().some((a) => a.playState === 'running'));
    const slides = (to: 'pause' | 'play') =>
      page.evaluate((to) => {
        for (const a of [...document.querySelectorAll('.pane')].flatMap((p) => p.getAnimations())) {
          a[to]();
          if (to === 'pause') a.currentTime = 200;
        }
      }, to);
    await slides('pause');
    const part = (await band.boundingBox())!;
    expect(part.x).toBeLessThan(rest.x);
    expect([part.y, part.height]).toEqual([rest.y, rest.height]);
    await page.screenshot({ path: shots('phone-sliding-in-light') });
    const add = (await band.getByRole('button', { name: 'Add task for today' }).boundingBox())!;
    await page.touchscreen.tap(add.x + add.width - 20, add.y + add.height / 2);
    await slides('play');
    await expect(page.getByRole('dialog', { name: 'Capture' }).getByLabel('Day', { exact: true })).toHaveValue('2026-12-09');
    await screenStill(page);
    await page.getByRole('dialog', { name: 'Capture' }).getByRole('button', { name: 'Cancel' }).tap();
    await expect(band.getByRole('button', { name: 'Add task for today' })).toBeFocused();
    expect(await band.boundingBox()).toEqual(rest);
    expect(await today.evaluate((p) => p.scrollTop)).toBeCloseTo(top, 0);
  });

  test('dark', async ({ page }) => {
    await page.emulateMedia({ colorScheme: 'dark' });
    await open(page);
    await expect(circles(list(page))).toHaveCount(2);
    await page.screenshot({ path: shots('phone-dark') });
  });

  test('with nothing on it, today has its list open on Add task, pinned over the time Today opens at, and a coming day has none', async ({ page }) => {
    // At 9am with a block at 10am, Today opens at 9am.
    const morning = NOTHING.map((s) => (s.id === 'b-outline' ? { ...s, fields: { ...s.fields, start: at(9, '10:00'), end: at(9, '11:00') } } : s));
    await open(page, morning, '09:00');
    const band = list(page);
    await expect(band.getByRole('button', { name: 'For today, no tasks' })).toHaveAttribute('aria-expanded', 'true');
    const add = band.getByRole('button', { name: 'Add task for today' });
    await expectTapTarget(add);
    await expectOnTop(add);
    await expect(band).toHaveClass(/\bpinned\b/);
    const b = (await band.boundingBox())!;
    const nine = (await page.locator('.dayhr', { hasText: /^9am$/ }).boundingBox())!;
    expect(nine.y).toBeGreaterThanOrEqual(b.y + b.height - 1);
    expect(nine.y).toBeLessThan(b.y + b.height + nine.height);

    const days = await openStrip(page);
    await days.getByRole('button', { name: /^Fri/ }).click();
    await expect(page.getByRole('region', { name: /^For / })).toHaveCount(0);
  });

  test('Add task opens Capture on the day with no time, the task lands on the list, and focus comes back', async ({ page }) => {
    await open(page, NOTHING);
    const band = list(page);
    const add = band.getByRole('button', { name: 'Add task for today' });
    const pane = page.locator('.pane[aria-label="Today"]');
    const sheet = page.getByRole('dialog', { name: 'Capture' });
    const hour = page.locator('.dayhr', { hasText: /^5pm$/ });
    const at5 = (await hour.boundingBox())!.y;
    await add.tap();
    await expect(sheet.getByRole('combobox', { name: 'Capture to Inbox' })).toBeFocused();
    await expect(sheet.getByLabel('Day', { exact: true })).toHaveValue('2026-12-09');
    await sheet.getByRole('button', { name: 'Cancel' }).tap();
    await expect(sheet).toHaveCount(0);
    await expect(add).toBeFocused();
    expect((await hour.boundingBox())!.y).toBeCloseTo(at5, 0);

    await add.tap();
    await sheet.getByRole('combobox', { name: 'Capture to Inbox' }).fill('Fried rice');
    await sheet.getByRole('button', { name: 'Save' }).tap();
    await expect(page.getByText('Saved to Inbox, today')).toBeVisible();
    await expect(band.getByRole('button', { name: 'Fried rice, Inbox' })).toBeVisible();
    await expect(add).toBeFocused();
    // The list grows by the row, and the day keeps its place under it.
    await expect(band).toHaveClass(/\bpinned\b/);
    expect(await pane.evaluate((p) => p.scrollWidth <= p.clientWidth + 1)).toBe(true);
  });

  test("at the largest text it isn't pinned, opens folded with its count said only, and Today opens with it under the day row", async ({ page }) => {
    // At 53pt body text from the start, as the iPhone opens at its largest size.
    await page.addInitScript(() =>
      addEventListener('DOMContentLoaded', () => {
        const style = document.createElement('style');
        style.textContent = "[data-layout='phone'] { --pt: calc(53px / 17) !important; }";
        document.head.append(style);
      }),
    );
    await open(page);
    const band = list(page);
    const fold = band.getByRole('button', { name: /^For today/ });
    await expect(fold).toHaveAttribute('aria-expanded', 'false');
    await expect(band.getByText('6 · 1h+')).toHaveCount(0);
    await expect(fold).toHaveAccessibleName('For today, 6 tasks, 1 hour, 2 not estimated');
    await expect(band).not.toHaveClass(/\bpinned\b/);
    await page.screenshot({ path: shots('phone-largest-text-folded-light') });
    // Today opens with the list just under the day row, or as near as the page's end lets it come.
    const slim = (await page.getByRole('button', { name: /\. Show the week$/ }).boundingBox())!;
    const atEnd = await page.locator('.pane[aria-label="Today"]').evaluate((p) => p.scrollTop + p.clientHeight >= p.scrollHeight - 1);
    const gap = (await band.boundingBox())!.y - (slim.y + slim.height);
    expect(gap).toBeGreaterThanOrEqual(0);
    if (!atEnd) expect(gap).toBeLessThan(16);
    await expect(band).toBeInViewport({ ratio: 1 });
    await fold.click();
    await expect(circles(band)).toHaveCount(2);
    await expectTapTarget(band.getByRole('button', { name: 'Add task for today' }));
    for (const box of await circles(band).all()) expect((await box.boundingBox())!.x + 1).toBeGreaterThan(0);
    expect(await band.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
    await page.screenshot({ path: shots('phone-largest-text-light') });

    // A task added from the list: focus comes back to Add task, clear of the toast, which stays for the next tap.
    const add = band.getByRole('button', { name: 'Add task for today' });
    await add.tap();
    await page.getByRole('combobox', { name: 'Capture to Inbox' }).fill('Fried rice');
    await page.getByRole('button', { name: 'Save' }).tap();
    await expect(page.getByText('Saved to Inbox, today')).toBeVisible();
    await expect(add).toBeFocused();
    await expect.poll(async () => (await page.locator('.toast').boundingBox())!.y - (await add.boundingBox())!.y).toBeGreaterThanOrEqual((await add.boundingBox())!.height);
    await expectOnTop(add);
  });
});

test.describe('desktop', () => {
  test.beforeEach(({}, info) => test.skip(info.project.name !== 'desktop', "the desktop's column"));
  // The week's picks: one with a day, which the list has, and one without, which Unscheduled keeps.
  const picks: Seed[] = [
    { type: 'task', id: 't-notes', fields: { title: 'Read the chapter 2 notes', kind: 'project', project_id: 'p1', estimate_min: 45 } },
    { type: 'week_pick', id: 'pick:2026-12-07:t-notes', fields: { week_start: '2026-12-07', task_id: 't-notes', minutes: 45 } },
    { type: 'week_pick', id: 'pick:2026-12-07:t-email', fields: { week_start: '2026-12-07', task_id: 't-email', minutes: 15 } },
  ];

  for (const theme of ['light', 'dark'] as const) {
    test(`For today is a column beside the Now card and the timeline, held in view as the page scrolls, ${theme}`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: theme });
      await open(page, [...SEEDS, ...picks]);
      const column = list(page);
      await expect(column.getByRole('heading', { name: 'For today' })).toBeVisible();
      await expect(circles(column)).toHaveCount(6);
      await expect(column.getByText('6 · 1h+')).toBeVisible();
      await expect(column.getByRole('button', { name: '1 done' })).toBeVisible();
      await expect(page.getByRole('region', { name: 'One offs today' })).toHaveCount(0);
      // Beside the day: right of the timeline, from about the Now card's top.
      const [c, timeline] = [(await column.boundingBox())!, (await page.getByRole('region', { name: "Today's timeline" }).boundingBox())!];
      expect(c.x).toBeGreaterThanOrEqual(timeline.x + timeline.width);
      // Unscheduled keeps the pick with no day; the one with a day is on the list.
      const lane = page.getByRole('region', { name: 'Unscheduled' });
      await expect(lane.getByText('Read the chapter 2 notes')).toBeVisible();
      await expect(lane.getByText('Email Sam the figures')).toHaveCount(0);
      await page.screenshot({ path: shots(`desktop-${theme}`) });
      if (theme === 'dark') return;
      // Scrolled down the day, it stays in view.
      await page.getByRole('region', { name: "Today's timeline" }).evaluate((el) => el.scrollIntoView({ block: 'end' }));
      await expect(column).toBeInViewport({ ratio: 1 });
    });
  }

  test('with nothing on it, For today is its heading and Add task, which opens Capture on today and takes focus back', async ({ page }) => {
    await open(page, NOTHING);
    const column = list(page);
    await expect(column).toHaveText('For todayno tasksAdd task');
    const add = column.getByRole('button', { name: 'Add task for today' });
    await add.click();
    const capture = page.getByRole('dialog', { name: 'Capture' });
    await expect(capture.getByLabel('Day', { exact: true })).toHaveValue('2026-12-09');
    await capture.getByRole('combobox', { name: 'Capture to Inbox' }).fill('Fried rice');
    await page.keyboard.press('Enter');
    await expect(column.getByRole('button', { name: 'Fried rice, Inbox' })).toBeVisible();
    await expect(add).toBeFocused();
  });

  test("a row's name opens its task, whose Schedule… places it, taking it off the list", async ({ page }) => {
    await open(page);
    await list(page).getByRole('button', { name: 'Buy stamps, One off, 15 minutes' }).click();
    await page.getByRole('dialog', { name: 'Buy stamps' }).getByRole('button', { name: 'Schedule…' }).click();
    // Chosen from the keys, where focus starts: a click would first scroll the item into view, and the menu goes when
    // the page under it scrolls, as it should for a person's scroll.
    await expect(page.getByRole('menu', { name: 'Schedule' }).getByRole('menuitem').first()).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.getByText(/^Placed Buy stamps, /)).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(list(page).getByRole('checkbox', { name: 'Buy stamps done' })).toHaveCount(0);
  });

  test('the last row under "1 done" unticked, focus goes with it to its circle among the open rows', async ({ page }) => {
    await open(page);
    const column = list(page);
    await column.getByRole('button', { name: '1 done' }).click();
    const plants = column.getByRole('checkbox', { name: 'Water the plants done' });
    await expect(plants).toBeChecked();
    // Until it has eased open, a press on a row still cut off lands on the card behind it.
    await expect(column.locator('.foldbox[data-moving]')).toHaveCount(0);
    await plants.click();
    await expect(column.getByRole('button', { name: '1 done' })).toHaveCount(0);
    await expect(column.locator('.foldbox[data-moving]')).toHaveCount(0);
    await expect(plants).not.toBeChecked();
    await expect(plants).toBeFocused();
  });

  test('a tick marks a row done with Undo, and focus goes on to the next circle', async ({ page }) => {
    await open(page);
    const column = list(page);
    await column.getByRole('checkbox', { name: 'Email Sam the figures done' }).click();
    await expect(page.getByText('Marked Email Sam the figures done.')).toBeVisible();
    await expect(column.getByRole('checkbox', { name: 'Book a haircut done' })).toBeFocused();
    await expect(column.getByRole('button', { name: '2 done' })).toBeVisible();
    await expect.poll(async () => (await readRecord(page, 'task', 't-email'))?.done_at).toBeTruthy();
    await page.getByRole('button', { name: 'Undo' }).click();
    await expect(column.getByRole('checkbox', { name: 'Email Sam the figures done' })).not.toBeChecked();
  });
});

test("a task left from before this week is unscheduled until the week is planned, not a row of the day's list", async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  const drill: Seed = { type: 'task', id: 't-drill', fields: { title: 'Return the drill', kind: 'project', project_id: 'p1', estimate_min: 20, ...once('2026-12-01') } };
  const unplanned = SEEDS.filter((s) => s.type !== 'week_plan');
  await open(page, [...unplanned, drill]);
  if (phone) {
    await skipPlanningOnToday(page);
    await expect((await waitingSheet(page)).getByRole('button', { name: 'Return the drill, Project, 20 minutes, Was for Tue Dec 1' })).toBeVisible();
    return;
  }
  await expect(page.getByRole('region', { name: 'Unscheduled' }).getByText('Was for Tue Dec 1')).toBeVisible();
  await expect(list(page).getByText('Return the drill')).toHaveCount(0);
});

test('Inbox rows say the day or hours they were given, those items first', async ({ page }, info) => {
  const card: Seed = { type: 'task', id: 't-card', fields: { title: 'Buy a birthday card', kind: 'inbox', estimate_min: 15, ...once('2026-12-11') } };
  const call: Seed = { type: 'task', id: 't-call', fields: { title: 'Call the bank', kind: 'inbox', estimate_min: 10 } };
  await open(page, [...SEEDS, call, card]);
  const phone = info.project.name === 'phone';
  await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: phone ? /^Inbox, / : 'Inbox' }).click();
  const pane = page.locator(".pane[aria-label='Inbox']:visible");
  await expect(pane.getByRole('heading', { name: 'Inbox', level: 1 })).toBeVisible();
  const rows = pane.locator('.inboxrow');
  await expect(rows).toHaveCount(4);
  await expect(rows.nth(0)).toContainText('Pick up the parcel');
  await expect(rows.nth(0)).toContainText('Today, 3pm to 5pm');
  await expect(rows.nth(1)).toContainText('Book a haircut');
  await expect(rows.nth(1)).toContainText('Today');
  await expect(rows.nth(2)).toContainText('Buy a birthday card');
  await expect(rows.nth(2)).toContainText('Fri');
  await expect(rows.nth(3)).toContainText('10m estimate');
  expect(await pane.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
  await page.screenshot({ path: shots(`${info.project.name}-inbox-light`) });
});

test("a long name wraps in its own column, with the circle and the time on its first line, as Goals' rows do", async ({ page }) => {
  const title = 'Ask the neighbours whether they still want the old bookcase from the hall and when they could carry it';
  await open(page, [SEEDS[0]!, SEEDS[1]!, { type: 'task', id: 't-long', fields: { title, kind: 'one_off', estimate_min: 20, ...once('2026-12-09') } }]);
  const row = list(page).getByRole('listitem').filter({ hasText: title });
  const at = await row.evaluate((el) => {
    const lines = document.createRange();
    lines.selectNodeContents(el.querySelector('.blktitle')!);
    const [first, ...rest] = [...lines.getClientRects()];
    const mid = (r: DOMRect) => (r.top + r.bottom) / 2;
    const meta = el.querySelector('.dlmeta')!.getBoundingClientRect();
    return { lines: rest.length + 1, time: Math.abs(mid(meta) - mid(first!)), circle: Math.abs(mid(el.querySelector('.checktarget')!.getBoundingClientRect()) - mid(first!)), right: meta.left - first!.right };
  });
  expect(at.lines).toBeGreaterThan(1);
  expect(at.time).toBeLessThan(3);
  expect(at.circle).toBeLessThan(3);
  expect(at.right).toBeGreaterThanOrEqual(0);
});
