// The week's strip on the phone's Today: tapping a day shows it under its name, a swipe moves day to day, and the strip
// folds into a 44pt slim bar as the day scrolls, settling to whichever end is nearer once the scroll rests. Today opens
// scrolled to an hour before the time under way, the strip folded over it, and a scroll up goes back through the morning
// to the whole week at the top. Playwright's WebKit can't move a real finger, so a swipe here is the touch pointer
// events one makes; the iPhone test swipes and scrolls the app itself.

import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { openSeeded, seed } from './seed';
import type { Seed } from './seed';
import { openStrip, todayRead } from './today';

test.use({ timezoneId: 'America/Chicago' });
test.beforeEach(({}, info) => test.skip(info.project.name !== 'phone', "the strip is the phone's"));

const NOW = new Date('2026-11-02T20:00:00Z'); // Monday 2pm in Chicago.
const at = (day: number, time: string) => {
  const [h, m] = time.split(':').map(Number);
  return new Date(Date.UTC(2026, 10, day, h! + 6, m ?? 0)).toISOString().replace('.000Z', 'Z');
};
const records: Seed[] = [
  { type: 'week_plan', id: 'week:2026-11-02', fields: { week_start: '2026-11-02', finished_at: at(2, '08:00') } },
  { type: 'task', id: 't1', fields: { kind: 'one_off', title: 'Paint the fence', estimate_min: 60 } },
  { type: 'task', id: 't2', fields: { kind: 'one_off', title: 'Draft the summary', estimate_min: 60 } },
  { type: 'task', id: 't3', fields: { kind: 'one_off', title: 'Sand the deck', estimate_min: 60 } },
  { type: 'time_block', id: 'b1', fields: { task_id: 't1', start: at(2, '16:00'), end: at(2, '17:00'), tz: 'America/Chicago' } },
  { type: 'time_block', id: 'b2', fields: { task_id: 't2', start: at(3, '18:00'), end: at(3, '19:00'), tz: 'America/Chicago' } },
  { type: 'time_block', id: 'b3', fields: { task_id: 't3', start: at(9, '10:00'), end: at(9, '11:00'), tz: 'America/Chicago' } },
];

/** Paint the fence under way since 4pm, started, so it doesn't ask whether it has. */
const underWay = records.map((r) => (r.id === 'b1' ? { ...r, fields: { ...r.fields, started_at: at(2, '16:00') } } : r));

async function open(page: Page) {
  await page.clock.install({ time: NOW });
  await openSeeded(page, records);
  await todayRead(page, true);
}

const strip = (page: Page) => page.getByRole('group', { name: 'Choose a day' });
const slim = (page: Page) => page.getByRole('button', { name: 'Today, Monday 2. Show the week' });
const heading = (page: Page) => page.getByRole('heading', { level: 1 });

/** Where the day row docks: the bottom of the week row, in the page's scroll. */
const dock = (page: Page) =>
  page.evaluate(() => {
    const pane = document.querySelector('.pane')!;
    return document.querySelector('.sfweek')!.getBoundingClientRect().bottom - pane.getBoundingClientRect().top + pane.scrollTop;
  });
const scrollTo = (page: Page, top: number) => page.evaluate((top) => document.querySelector('.pane')!.scrollTo(0, top), top);
const scrollTop = (page: Page) => page.evaluate(() => document.querySelector('.pane')!.scrollTop);
/** How tall the day row's band is drawn: 100pt open, 56pt folded. */
const band = (page: Page) => page.evaluate(() => document.querySelector('.sfbg')!.getBoundingClientRect().height);
/** The screen y of a time of day on today's calendar, and the bottom of the strip's band, where the day shows from. */
const yOf = (page: Page, time: string) =>
  page.evaluate((time) => {
    const day = document.querySelector<HTMLElement>('.dppane:not(.dpside) .day')!;
    const [h, m] = time.split(':').map(Number);
    const [from, to] = [Number(day.dataset.dropFrom), Number(day.dataset.dropTo)];
    const box = day.getBoundingClientRect();
    return box.top + ((h! * 60 + (m ?? 0) - from) / (to - from)) * box.height;
  }, time);
const bandBottom = (page: Page) => page.evaluate(() => document.querySelector('.sfbg')!.getBoundingClientRect().bottom);
/** Waits for a time of day on today's calendar to be just under the strip's band, once the fold is painted. */
const atBand = (page: Page, time: string) => expect.poll(async () => Math.abs((await yOf(page, time)) - (await bandBottom(page)))).toBeLessThan(1);
/** Whether the page is scrolled to `top`, to the point: a landing's fraction of a point can round either way. */
const scrolledTo = async (page: Page, top: number) => Math.abs((await scrollTop(page)) - top) <= 1;
/** The page has stopped moving: the fold's settle, a smooth scroll, or a landing. */
const still = (page: Page) =>
  expect
    .poll(async () => {
      const a = await scrollTop(page);
      await page.clock.runFor(200);
      return a === (await scrollTop(page));
    })
    .toBe(true);

/** A touch swipe across the day: the pointer events a finger makes, `ms` apart, as WebKit can't move one. */
async function swipe(page: Page, from: { x: number; y: number }, dx: number, steps = 6, ms = 16) {
  await page.evaluate(
    async ({ from, dx, steps, ms }) => {
      const send = (type: string, x: number, t: number, target: EventTarget) => {
        const e = new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 7, pointerType: 'touch', isPrimary: true, button: 0, buttons: type === 'pointerup' ? 0 : 1, clientX: x, clientY: from.y });
        Object.defineProperty(e, 'timeStamp', { value: t });
        target.dispatchEvent(e);
      };
      const t0 = performance.now();
      send('pointerdown', from.x, t0, document.elementFromPoint(from.x, from.y)!);
      for (let i = 1; i <= steps; i++) send('pointermove', from.x + (dx * i) / steps, t0 + ms * i, window);
      send('pointerup', from.x + dx, t0 + ms * steps, window);
    },
    { from, dx, steps, ms },
  );
}

test('a day tapped on the strip shows under its name, a swipe goes on to the next, and Today comes back', async ({ page }) => {
  await open(page);
  await expect(heading(page)).toHaveText('Today');
  await (await openStrip(page)).getByRole('button', { name: /^Tue Nov 3/ }).tap();
  await expect(heading(page)).toHaveText('Tomorrow');
  await expect(page.getByRole('slider', { name: /^Draft the summary, 6pm to 7pm/ })).toBeVisible();

  // A quick swipe left, across the day: Wednesday, with nothing on it.
  // On the day where it shows, below the slim bar, however far down the page it's kept at.
  const box = (await page.locator('.tdpager').boundingBox())!;
  await swipe(page, { x: box.x + box.width * 0.85, y: Math.max(box.y + 120, 240) }, -box.width * 0.6);
  await expect(heading(page)).toHaveText('Wednesday');
  // Read straight from the strip, which the day kept at its time of day may have folded away.
  await expect(page.locator('.sfdays [aria-pressed="true"]')).toHaveAttribute('aria-label', /^Wed Nov 4/);

  // Next week's arrow, and the Today button back.
  await page.getByRole('button', { name: 'Next week' }).tap();
  await expect(heading(page)).toHaveText('Monday');
  await expect(page.getByRole('slider', { name: /^Sand the deck, 10am to 11am/ })).toBeVisible();
  await expect(page.locator('.sfdays [aria-pressed="true"]')).toHaveAttribute('aria-label', /^Mon Nov 9/);
  await page.locator('.tdhead').getByRole('button', { name: 'Today' }).tap();
  await expect(heading(page)).toHaveText('Today');
  await expect(page.getByRole('slider', { name: /^Paint the fence, 4pm to 5pm/ })).toBeVisible();
});

test('the strip folds into the slim bar over 72pt of scroll, settles to the nearer end, and the bar opens it again', async ({ page }) => {
  await open(page);
  const d = await dock(page);
  // Scrolled to the top, the strip is open.
  await scrollTo(page, 0);
  await expect.poll(() => band(page)).toBeCloseTo(100, 0);
  await expect(slim(page)).toHaveCount(0);

  // Folded all the way: the slim bar is the one control, the seven days hidden from taps and screen readers.
  await scrollTo(page, d + 90);
  await expect.poll(() => band(page)).toBeCloseTo(56, 0);
  await expect(slim(page)).toBeVisible();
  await expect(slim(page)).toHaveAttribute('aria-expanded', 'false');
  await expect(strip(page)).toHaveCount(0);

  // Let go a third of the way: back open. Two thirds: folded.
  await scrollTo(page, d + 24);
  await expect.poll(() => scrollTop(page)).toBeCloseTo(d, 0);
  await expect(strip(page)).toBeVisible();
  await scrollTo(page, d + 48);
  await expect.poll(() => scrollTop(page)).toBeCloseTo(d + 72, 0);
  await expect(slim(page)).toBeVisible();

  // The slim bar opens the days over the day without scrolling it, and focus goes to the day shown. A tap at the
  // bar itself, as a finger lands, since Playwright's own tap first scrolls it clear of the page's padding.
  const bar = (await slim(page).boundingBox())!;
  await page.touchscreen.tap(bar.x + bar.width / 2, bar.y + bar.height / 2);
  await expect(strip(page).getByRole('button', { name: /^Mon Nov 2/ })).toBeFocused();
  expect(await scrollTop(page)).toBeCloseTo(d + 72, 0);
  await expect.poll(() => band(page)).toBeCloseTo(100, 0);
  // Scrolled on, it folds again.
  await scrollTo(page, d + 160);
  await expect(slim(page)).toBeVisible();
});

test('with reduced motion the strip switches to the slim bar at once, and never settles', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await open(page);
  const d = await dock(page);
  await scrollTo(page, d + 30);
  await expect(strip(page)).toBeVisible();
  await scrollTo(page, d + 50);
  await expect(slim(page)).toBeVisible();
  await expect.poll(() => band(page)).toBeCloseTo(56, 0);
  // Nothing springs the scroll: it stays where it was let go.
  await scrollTo(page, d + 30);
  await expect(strip(page)).toBeVisible();
  // Well past the time a settle waits for the scroll to rest.
  await page.clock.runFor(1000);
  expect(await scrollTop(page)).toBeCloseTo(d + 30, 0);
});

test('Today opens scrolled to an hour before now, under the folded strip, and a scroll up goes back through the morning to the week', async ({ page }) => {
  await open(page);
  // At 2pm, with nothing under way or starting within the hour, the day opens at 1pm: just under the slim bar, the strip
  // folded over the day, the title and the morning above.
  await expect(slim(page)).toBeVisible();
  await expect.poll(() => band(page)).toBeCloseTo(56, 0);
  await atBand(page, '13:00');
  await expect(heading(page)).not.toBeInViewport();
  const opened = await scrollTop(page);

  // A scroll up goes into the morning, the day drawn from 7am, and on to the title and the whole week at the top.
  await scrollTo(page, opened - 300);
  await still(page);
  expect(await yOf(page, '09:00')).toBeGreaterThan(await bandBottom(page));
  await scrollTo(page, 0);
  await expect(strip(page)).toBeVisible();
  await expect(heading(page)).toBeInViewport();
  await expect(page.locator('.dayhr', { hasText: /^7am$/ })).toBeInViewport();

  // Today tapped again comes back to where it opened.
  await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: /^Today/ }).click();
  await expect.poll(() => scrolledTo(page, opened)).toBe(true);
  await expect(slim(page)).toBeVisible();

  // So does the title's Today button, from another day the strip shows.
  await (await openStrip(page)).getByRole('button', { name: /^Tue Nov 3/ }).tap();
  await expect(heading(page)).toHaveText('Tomorrow');
  await scrollTo(page, 0);
  await page.locator('.tdhead').getByRole('button', { name: 'Today' }).tap();
  await expect(heading(page)).toHaveText('Today');
  await expect.poll(() => scrolledTo(page, opened)).toBe(true);
  await atBand(page, '13:00');
});

test('Today opens on the block under way an hour down, and keeps the time being read as something earlier syncs in', async ({ page }) => {
  await page.clock.install({ time: new Date(at(2, '11:20')) });
  await openSeeded(page, [
    ...records,
    { type: 'task', id: 't6', fields: { kind: 'one_off', title: 'Draft the letter', estimate_min: 60 } },
    { type: 'time_block', id: 'b6', fields: { task_id: 't6', start: at(2, '11:00'), end: at(2, '12:00'), started_at: at(2, '11:00'), tz: 'America/Chicago' } },
  ]);
  await todayRead(page, true);
  // Draft the letter, under way since 11am, opens an hour down the day, at 10am.
  await atBand(page, '10:00');
  await expect(page.getByRole('region', { name: "Today's timeline" }).getByRole('button', { name: /^Draft the letter, 11am to 12pm/ })).toBeInViewport();

  // An event at 6am comes in, as a sync brings one: the day is drawn from 6am now, an hour more above, and the time being
  // read stays where it was.
  await seed(page, [{ type: 'calendar', id: 'calendar', fields: { connected: true, events: [{ id: 'e0', calendar: 'work', title: 'Early flight', start: at(2, '06:00'), end: at(2, '06:30') }] } }]);
  await expect(page.locator('.dayhr', { hasText: /^6am$/ })).toHaveCount(1);
  await atBand(page, '10:00');
});

test('late in the day, with little of it left, Today opens folded at the end of the day, the evening and the block under way in view', async ({ page }) => {
  await page.clock.install({ time: new Date(at(2, '20:50')) });
  await openSeeded(page, [
    ...records,
    { type: 'task', id: 't4', fields: { kind: 'one_off', title: 'Read a chapter', estimate_min: 60 } },
    { type: 'time_block', id: 'b4', fields: { task_id: 't4', start: at(2, '20:30'), end: at(2, '21:30'), started_at: at(2, '20:30'), tz: 'America/Chicago' } },
  ]);
  await todayRead(page, true);
  // 7pm can't come up to the slim bar, with only the evening under it, so the page stops at its end, with no room made
  // under the day: the strip folded, the block under way and the hours before it in view.
  const end = await page.evaluate(() => {
    const pane = document.querySelector('.pane')!;
    return pane.scrollHeight - pane.clientHeight;
  });
  await expect.poll(() => scrollTop(page)).toBeCloseTo(end, 0);
  await expect(slim(page)).toBeVisible();
  await expect.poll(() => band(page)).toBeCloseTo(56, 0);
  expect(await yOf(page, '19:00')).toBeGreaterThan(await bandBottom(page));
  await expect(page.getByRole('region', { name: "Today's timeline" }).getByRole('button', { name: /^Read a chapter, 8:30pm to 9:30pm/ })).toBeInViewport();
  // It stays folded: nothing settles it back open.
  await page.clock.runFor(1000);
  await expect(slim(page)).toBeVisible();
  // The morning, and the week, are a scroll up.
  await scrollTo(page, 0);
  await expect(strip(page)).toBeVisible();
});

test("a block still to answer, out of sight above where Today opens, has a cue under the slim bar that brings it into view", async ({ page }) => {
  await page.clock.install({ time: new Date(at(2, '16:20')) });
  await openSeeded(page, [
    ...underWay,
    { type: 'task', id: 't5', fields: { kind: 'one_off', title: 'Call the bank', estimate_min: 60 } },
    { type: 'time_block', id: 'b5', fields: { task_id: 't5', start: at(2, '09:00'), end: at(2, '10:00'), tz: 'America/Chicago' } },
  ]);
  await todayRead(page, true);
  const cue = page.getByRole('button', { name: '1 block earlier today to answer. Show it' });
  await expect(cue).toBeVisible();
  // Just under the slim bar, over the day, a full tap target.
  const bar = (await slim(page).boundingBox())!;
  const at9 = page.getByRole('region', { name: "Today's timeline" }).getByRole('button', { name: /^Call the bank, 9am to 10am/ });
  expect((await cue.boundingBox())!.y).toBeGreaterThanOrEqual(bar.y + bar.height);
  expect((await cue.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await expect(at9).not.toBeInViewport();

  // A tap brings it into view, with focus on it, and the cue goes as it shows.
  await cue.tap();
  await expect(at9).toBeFocused();
  await still(page);
  await expect(at9).toBeInViewport();
  await expect(cue).toHaveCount(0);

  // Scrolled back down past it, the cue comes back, and answered, it goes for good.
  await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: /^Today/ }).click();
  await expect(cue).toBeVisible();
  await seed(page, [{ type: 'block_outcome', id: 'outcome:b5', fields: { result: 'done', answered_at: at(2, '16:20') } }]);
  await expect(cue).toHaveCount(0);
});

test('at the largest accessibility text size Today opens its list at an hour before now, under the slim bar as tall as its words', async ({ page }) => {
  await page.addInitScript(() => {
    const style = document.createElement('style');
    style.textContent = "[data-layout='phone'] { --pt: calc(53px / 17) !important; }";
    if (document.documentElement) document.documentElement.appendChild(style);
    else document.addEventListener('DOMContentLoaded', () => document.head.appendChild(style));
  });
  await open(page);
  await expect(page.locator('.tdlist.big')).toBeVisible();
  await expect(slim(page)).toBeVisible();
  // The first row from 1pm on, Now, sits just under the bar, however tall its words make it.
  const bar = (await slim(page).boundingBox())!;
  const row = (await page.locator('.tdlist > .tlrow[data-open]').boundingBox())!;
  expect(row.y).toBeGreaterThanOrEqual(bar.y + bar.height);
  expect(row.y).toBeLessThan(bar.y + bar.height + 16);
  await expect(page.locator('.tdlist > .tlrow[data-open]')).toContainText('Now');
});

test("Plan's This week card edits the week on Today, and the tab bar has no Week", async ({ page }) => {
  await open(page);
  const nav = page.getByRole('navigation', { name: 'Main' });
  await expect(nav.getByRole('button', { name: 'Week' })).toHaveCount(0);
  await nav.getByRole('button', { name: 'Plan' }).tap();
  const thisWeek = page.getByRole('region', { name: 'This week' });
  await expect(thisWeek.getByText('2h planned,', { exact: false })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Next week' })).toBeVisible();
  await thisWeek.getByRole('button', { name: "Edit this week's plan" }).tap();
  await expect(page.getByRole('button', { name: 'Done editing' })).toBeVisible();
  await expect(nav.getByRole('button', { name: 'Today' })).toHaveAttribute('aria-current', 'page');
  await page.getByRole('button', { name: 'Done editing' }).tap();
  await expect(heading(page)).toHaveText('Today');
});
