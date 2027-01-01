// On phone every page runs on behind the floating tab bar, so each scrolls until its last control stands clear above it,
// however little it's too long by, and after it has grown where it is. In Chromium a real finger does it. Playwright's WebKit
// has none to put down and drag, so there the page is scrolled to its end. iOS decides for itself what a finger may
// scroll, which neither shows: ScrollUITests.swift has that.

import { expect, onMac, test } from './platform';
import type { Page } from '@playwright/test';
import { HOUSE, planned } from './fits';
import { openGoal, openInGoal, openSeeded, pane, screenStill, settled, still, textSize } from './seed';
import type { Seed } from './seed';

test.use({ timezoneId: 'America/Chicago', viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
test.skip(onMac, 'The Mac app draws the desktop layout.');

const NOW = new Date('2026-11-16T20:00:00Z');
const SIZES = [[320, 568], [375, 667], [390, 844], [430, 932]] as const;

// One task and past its end: its page fits an iPhone 13's screen until Update end date opens in it. And one that's short
// until it's done, when its page lists all it ever had.
const own: Seed[] = [
  { type: 'project', id: 'late', fields: { objective_id: null, title: 'Return the ladder', state: 'active', start: '2026-10-01', end: '2026-11-10' } },
  { type: 'task', id: 'late1', fields: { kind: 'project', project_id: 'late', milestone_id: null, title: 'Ring the neighbour', estimate_min: 30 } },
  { type: 'project', id: 'short', fields: { objective_id: null, title: 'Sand the floors', state: 'active', start: '2026-10-01', end: '2026-12-10' } },
  { type: 'task', id: 'short0', fields: { kind: 'project', project_id: 'short', milestone_id: null, title: 'Hire the sander', estimate_min: 30 } },
  ...Array.from({ length: 14 }, (_, i): Seed => ({ type: 'task', id: `short${i + 1}`, fields: { kind: 'project', project_id: 'short', milestone_id: null, title: `Room ${i + 1}`, estimate_min: 30, done_at: '2026-11-02T15:00:00Z' } })),
];

/** The page's end, by a finger up the middle of it, or in WebKit by its scroller. A long page skips from its first swipe to near its end. */
async function toTheEnd(page: Page) {
  const at = () => page.evaluate(() => Math.ceil(document.querySelector('.pane[aria-hidden="false"]')!.scrollTop));
  if (page.context().browser()?.browserType().name() !== 'chromium') return page.evaluate(() => void (document.querySelector('.pane[aria-hidden="false"]')!.scrollTop = 1e6));
  const { width, height } = page.viewportSize()!;
  const cdp = await page.context().newCDPSession(page);
  const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', y?: number) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: y === undefined ? [] : [{ x: width / 2, y, id: 1 }] });
  const start = await at();
  let skipped = false;
  for (let was = -1, now = start; now > was; now = await at()) {
    if (now > start && !skipped) {
      skipped = true;
      now = await page.evaluate(() => {
        const box = document.querySelector('.pane[aria-hidden="false"]')!;
        box.scrollTop = Math.max(box.scrollTop, box.scrollHeight - box.clientHeight - 150);
        return Math.ceil(box.scrollTop);
      });
    }
    was = now;
    // On the page itself, not on what floats over it, such as the Inbox's Process, which a swipe doesn't scroll through.
    const from = await page.evaluate(([x, h]) => [0.65, 0.55, 0.45, 0.35, 0.25].map((y) => y * h!).find((y) => document.elementFromPoint(x!, y)?.closest('.pane') && !document.elementFromPoint(x!, y)!.closest('.tray, .srdock')) ?? 0, [width / 2, height]);
    expect(from, 'nowhere on the page to put a finger').toBeGreaterThan(0);
    await touch('touchStart', from);
    for (let i = 1; i <= 8; i++) await touch('touchMove', from - ((from - 8) * i) / 8);
    await touch('touchEnd');
    await page.evaluate(() => new Promise<void>((done) => {
      const box = document.querySelector('.pane[aria-hidden="false"]')!;
      let [last, same] = [-1, 0];
      const look = () => {
        same = box.scrollTop === last ? same + 1 : 0;
        last = box.scrollTop;
        if (same > 5) done();
        else requestAnimationFrame(look);
      };
      look();
    }));
  }
}

/** Once the page is at its end, what's last on it that can be pressed is whole above the tab bar. */
async function endsClear(page: Page, where: string) {
  await screenStill(page);
  await settled(page);
  await expect(page.locator('.pane[aria-hidden="false"]').getByRole('button').first()).toBeAttached();
  await still(page);
  await toTheEnd(page);
  const end = await page.evaluate(() => {
    const bar = document.querySelector('.tabs')!.getBoundingClientRect().top;
    const shown = [...document.querySelectorAll<HTMLElement>('.pane[aria-hidden="false"] :is(button, a[href], input, select, textarea)')].filter((e) => e.checkVisibility() && !e.closest('.tray, .srdock, [inert]') && e.getBoundingClientRect().height > 1);
    const last = shown.reduce((low, e) => (e.getBoundingClientRect().bottom > low.getBoundingClientRect().bottom ? e : low));
    return { over: Math.round(last.getBoundingClientRect().bottom - bar), what: last.getAttribute('aria-label') ?? last.textContent };
  });
  expect(end.over, `on ${where}, ${end.what} is under the tab bar at the page's end`).toBeLessThan(0);
}

const main = (page: Page, name: string) => page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: new RegExp(`^${name}`) }).click();
const more = async (page: Page, row: string) => {
  await main(page, 'More');
  await pane(page, 'More').getByRole('button', { name: new RegExp(`^${row}`) }).click();
};
const PAGES: [string, (page: Page) => Promise<unknown>][] = [
  ['Today', async () => undefined],
  ['Plan', (page) => main(page, 'Plan')],
  ['a goal', (page) => openGoal(page, HOUSE)],
  ['a project', (page) => openInGoal(page, HOUSE, 'Kitchen renovation')],
  ['a late project', (page) => openInGoal(page, 'No goal', 'Return the ladder')],
  ['it with its new end date', (page) => pane(page, 'Plan').getByRole('button', { name: 'Update end date' }).click()],
  ['a short project', (page) => openInGoal(page, 'No goal', 'Sand the floors')],
  [
    'it marked done there',
    async (page) => {
      await pane(page, 'Plan').getByRole('button', { name: 'Mark done', exact: true }).click();
      const dialog = page.getByRole('dialog', { name: 'Mark Sand the floors done?' });
      await dialog.getByRole('button', { name: /^Hire the sander,/ }).click();
      await page.getByRole('option', { name: 'Mark done' }).click();
      await dialog.getByRole('button', { name: 'Yes, mark done' }).click();
      await expect(pane(page, 'Plan').getByRole('button', { name: 'Unmark done' })).toBeVisible();
    },
  ],
  ['Inbox', (page) => main(page, 'Inbox')],
  ['One offs', (page) => main(page, 'One offs')],
  ['More', (page) => main(page, 'More')],
  ['Notes', (page) => more(page, 'Notes')],
  ['Analytics', (page) => more(page, 'Analytics')],
  ['Done', (page) => more(page, 'Done')],
  ['Settings', (page) => more(page, 'Settings')],
];

for (const [width, height] of SIZES)
  for (const text of ['usual', 'largest'] as const)
    test(`every page scrolls until its last control is clear of the tab bar, at ${width} by ${height}, ${text} text`, async ({ page }) => {
      // It goes through every page, each to its end by hand.
      test.setTimeout(120_000);
      await page.setViewportSize({ width, height });
      await page.clock.install({ time: NOW });
      await openSeeded(page, [...planned, ...own]);
      await page.addStyleTag({ content: '.toast { display: none !important; }' });
      if (text === 'largest') {
        await textSize(page, 53);
        await expect(page.locator('[data-layout]')).toHaveAttribute('data-text', 'large', { timeout: 20_000 });
      }
      for (const [name, go] of PAGES) {
        await go(page);
        await endsClear(page, name);
      }
    });
