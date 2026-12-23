// The ⓘ buttons (components/ds/InfoTip.tsx): each opens its words over the page, moving nothing, inside the screen's
// edges, and Esc, a press outside or the button closes them, at desktop and phone size and at the largest text.

import { expect, test } from './platform';
import type { Locator, Page } from '@playwright/test';
import { expectOnTop, expectTapTarget, go, openSeeded, settled, textSize } from './seed';
import type { Seed } from './seed';

test.use({ timezoneId: 'America/Chicago' });

const NOW = new Date('2026-11-03T20:10:00Z'); // Tuesday 2:10pm in Chicago.
const at = (day: string, time: string) => new Date(`${day}T${time}:00-06:00`).toISOString().replace('.000Z', 'Z');
const block = (id: string, day: string, from: string, to: string, more: Record<string, unknown> = {}): Seed => ({
  type: 'time_block',
  id,
  fields: { task_id: 't1', start: at(day, from), end: at(day, to), tz: 'America/Chicago', ...more },
});
const book: Seed[] = [
  { type: 'objective', id: 'g', fields: { title: 'Finish the book', state: 'active' } },
  { type: 'project', id: 'p', fields: { objective_id: 'g', title: 'Second draft', state: 'active', start: '2026-10-01', end: '2026-12-15' } },
  { type: 'task', id: 't1', fields: { kind: 'project', project_id: 'p', title: 'Draft chapter five', estimate_min: 300 } },
];
const planned: Seed = { type: 'week_plan', id: 'week:2026-11-02', fields: { week_start: '2026-11-02', finished_at: at('2026-11-02', '08:00') } };

async function open(page: Page, records: Seed[]) {
  await page.clock.install({ time: NOW });
  await openSeeded(page, records);
  // The page measured keeps its layout, the countdown with it.
  await settled(page);
  await page.clock.setFixedTime(NOW);
}

/** Checks the popover hides nothing its words are about: no part of `kept` is under it. */
async function expectClear(tip: Locator, kept: Locator) {
  const box = (await tip.boundingBox())!;
  for (const e of await kept.all()) {
    // Words by what they take, since the countdown's own box is as wide as the card.
    const k = await e.evaluate((x) => {
      const words = document.createRange();
      words.selectNodeContents(x);
      const { x: left, y: top, width, height } = (x.matches('button') ? x : words).getBoundingClientRect();
      return { x: left, y: top, width, height };
    });
    const apart = k.x >= box.x + box.width || k.x + k.width <= box.x || k.y >= box.y + box.height || k.y + k.height <= box.y;
    expect(apart, `${await e.evaluate((x) => x.getAttribute('aria-label') ?? x.className)} shows beside it`).toBe(true);
  }
}

const TIPS: Record<string, { on?: 'desktop'; words: RegExp; clear?: string; show(page: Page, phone: boolean): Promise<Locator> }> = {
  'What the ring means': {
    on: 'desktop',
    clear: '.clock, .spentring',
    words: /Tap the ring or press Alt\+P to pause the countdown/,
    show: async (page) => {
      await open(page, [...book, planned, block('b1', '2026-11-03', '14:00', '15:30', { started_at: at('2026-11-03', '14:00') })]);
      return page.getByRole('region', { name: 'Current block' });
    },
  },
  'About stretches': {
    words: /^A stretch is the time between planning ahead\./,
    show: async (page) => {
      await open(page, [...book, { type: 'settings', id: 'settings', fields: { plan_cadence: null } }]);
      await go(page, 'Plan');
      return page.getByRole('region', { name: 'No stretch yet' });
    },
  },
  'What the icons mean': {
    clear: '.missans',
    words: /Partly, some is left/,
    show: async (page, phone) => {
      await open(page, [...book, planned, block('m1', '2026-11-02', '09:00', '10:00'), block('m2', '2026-11-02', '11:00', '12:00')]);
      if (phone) {
        await page.getByRole('button', { name: /2 missed blocks to check in on$/ }).click();
        await page.getByRole('dialog', { name: 'Plan today' }).getByRole('button', { name: 'Review' }).click();
      }
      return page.getByRole('dialog', { name: '2 missed blocks' });
    },
  },
  'What pausing does': {
    words: /^While it's paused, planning doesn't offer its tasks/,
    show: async (page) => {
      await open(page, book);
      await go(page, 'Goals');
      await page.getByRole('button', { name: /^Finish the book/ }).click();
      await page.getByRole('button', { name: /^Second draft/ }).click();
      await page.getByRole('button', { name: 'Project settings' }).click();
      return page.getByRole('dialog', { name: 'Project settings' });
    },
  },
};

/** Where everything drawn in `scope` is, to tell whether any of it moved. */
const places = (scope: Locator) =>
  scope.evaluate((el) => [el, ...el.querySelectorAll('*')].filter((e) => !e.closest('.infolayer')).map((e) => Object.values(e.getBoundingClientRect().toJSON() as Record<string, number>).map(Math.round).join()));

/** Checks the popover is inside the window, 16px in but for a pixel's rounding, and drawn over everything. */
async function expectInWindow(page: Page, tip: Locator) {
  await tip.evaluate((e) => Promise.all(e.getAnimations().map((a) => a.finished)));
  const box = (await tip.boundingBox())!;
  const { width, height } = page.viewportSize()!;
  expect(Math.min(box.x, box.y, width - box.x - box.width, height - box.y - box.height), 'the room it keeps from the edges').toBeGreaterThan(15);
  await expectOnTop(tip);
}

for (const [name, { on, words, clear, show }] of Object.entries(TIPS)) {
  test(`${name}: over the page, moving nothing, and closed by Esc, a press outside or its button`, async ({ page }, info) => {
    const phone = info.project.name === 'phone';
    test.skip(phone && on === 'desktop', 'the ring and its key are on desktop’s Now card');
    const scope = await show(page, phone);
    const button = scope.getByRole('button', { name, exact: true });
    await expect(button).toBeVisible();
    await scope.evaluate((e) => Promise.all(e.getAnimations({ subtree: true }).map((a) => a.finished.catch(() => undefined))));
    if (phone) await expectTapTarget(button);
    const before = await places(scope);
    const tip = page.getByRole('dialog', { name, exact: true });

    await button.click();
    await expect(tip).toContainText(words);
    await expect(tip).toBeFocused();
    await expectInWindow(page, tip);
    if (clear) await expectClear(tip, scope.locator(clear));
    expect(await places(scope), 'nothing moves').toEqual(before);
    await page.screenshot({ path: info.outputPath(`tip-${info.project.name}.png`) });

    await page.keyboard.press('Escape');
    await expect(tip).toHaveCount(0);
    await expect(button).toBeFocused();
    await expect(scope).toBeVisible();

    // A press outside closes it and presses nothing under it: here, on the scrim or beside the page.
    await button.click();
    await expect(tip).toBeVisible();
    await page.mouse.click(5, 5);
    await expect(tip).toHaveCount(0);
    await expect(scope).toBeVisible();
    await expect(button).toBeFocused();

    // Its own button, under what takes a press outside. With reduced motion, it's by its button just the same.
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await button.click();
    await expect(tip).toBeVisible();
    await expectInWindow(page, tip);
    const at = (await button.boundingBox())!;
    await page.mouse.click(at.x + at.width / 2, at.y + at.height / 2);
    await expect(tip).toHaveCount(0);

    if (!phone) return;
    // At the largest text it still fits, scrolling inside itself if need be.
    await textSize(page, 53);
    await button.scrollIntoViewIfNeeded();
    await button.click();
    await expect(tip).toBeVisible();
    await expectInWindow(page, tip);
    await page.screenshot({ path: info.outputPath('tip-phone-largest.png') });
    // Over its button, it draws a Close of its own.
    const [over, under] = [(await tip.boundingBox())!, (await button.boundingBox())!];
    if (under.y >= over.y + over.height || under.y + under.height <= over.y) return;
    const close = tip.getByRole('button', { name: 'Close' });
    await expectTapTarget(close);
    await close.click();
    await expect(tip).toHaveCount(0);
    await expect(button).toBeFocused();
  });
}
