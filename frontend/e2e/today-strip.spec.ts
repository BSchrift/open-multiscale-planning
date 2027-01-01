// The week's strip on the phone's Today: tapping a day shows it under its name, a swipe moves day to day, and the strip
// folds into a 44pt slim bar as the day scrolls, settling to whichever end is nearer once the scroll rests. Today opens
// scrolled to an hour before the time under way, the strip folded over it, and a scroll up goes back through the morning
// to the whole week at the top. Playwright's WebKit can't move a real finger, so a swipe here is the touch pointer
// events one makes; the iPhone test swipes and scrolls the app itself.

import { expect, test } from './platform';
import type { Page } from '@playwright/test';
import { signIn, standInApi } from './api';
import { expectTapTarget, openSeeded, planCard, saved, seed, settled, textSize } from './seed';
import type { Seed } from './seed';
import { openStrip, pressDay, todayRead } from './today';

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
/** A block this morning, still to answer. */
const callTheBank: Seed[] = [
  { type: 'task', id: 't5', fields: { kind: 'one_off', title: 'Call the bank', estimate_min: 60 } },
  { type: 'time_block', id: 'b5', fields: { task_id: 't5', start: at(2, '09:00'), end: at(2, '10:00'), tz: 'America/Chicago' } },
];
/** A block answered at noon, after it, so Today doesn't pick the morning's as the one that just ended. */
const answeredAtNoon: Seed[] = [
  { type: 'task', id: 't6', fields: { kind: 'one_off', title: 'Rake the leaves', estimate_min: 60 } },
  { type: 'time_block', id: 'b6', fields: { task_id: 't6', start: at(2, '11:00'), end: at(2, '12:00'), tz: 'America/Chicago' } },
  { type: 'block_outcome', id: 'outcome:b6', fields: { result: 'done', answered_at: at(2, '12:00') } },
];

async function open(page: Page) {
  await page.clock.install({ time: NOW });
  await openSeeded(page, records);
  await todayRead(page, true);
}

const strip = (page: Page) => page.getByRole('group', { name: 'Choose a day' });
const slim = (page: Page) => page.getByRole('button', { name: 'Today, Mon 2. Show the week' });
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
/**
 * The screen y of a time of day on today's calendar, and the bottom of the strip's band, or of the day's list pinned under
 * it, where the day shows from.
 */
const yOf = (page: Page, time: string) =>
  page.evaluate((time) => {
    const day = document.querySelector<HTMLElement>('.dppane:not(.dpside) .day')!;
    const [h, m] = time.split(':').map(Number);
    const [from, to] = [Number(day.dataset.dropFrom), Number(day.dataset.dropTo)];
    const box = day.getBoundingClientRect();
    return box.top + ((h! * 60 + (m ?? 0) - from) / (to - from)) * box.height;
  }, time);
const bandBottom = (page: Page) => page.evaluate(() => (document.querySelector('.dlband.pinned') ?? document.querySelector('.sfbg'))!.getBoundingClientRect().bottom);
/** How tall an hour's label is drawn, centred on its hour's line. */
const labelHeight = (page: Page) => page.evaluate(() => document.querySelector<HTMLElement>('.dppane:not(.dpside) .dayhr')!.offsetHeight);
/**
 * Waits for a time of day on today's calendar to open just under the strip's band, once the fold is painted: an hour's
 * label lower, so the label, centred on its line, reads whole under the band.
 */
const atBand = (page: Page, time: string) =>
  expect.poll(async () => Math.abs((await yOf(page, time)) - (await bandBottom(page)) - (await labelHeight(page)))).toBeLessThan(1);
const todayTab = (page: Page) => page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: /^Today/ });
/** Every scroll position the page is drawn at from now on, as its scroll events report them. */
const recordScrolls = (page: Page) =>
  page.evaluate(() => {
    const pane = document.querySelector('.pane')!;
    const seen: number[] = [];
    (window as unknown as { seenTops: number[] }).seenTops = seen;
    pane.addEventListener('scroll', () => seen.push(pane.scrollTop), { passive: true });
  });
const scrollsSeen = (page: Page) => page.evaluate(() => (window as unknown as { seenTops: number[] }).seenTops);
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

test("the strip's helper waits for the strip to be drawn, so a spec can open it straight after the seed", async ({ page }) => {
  // The app draws nothing until it has read its settings, which can come after the seed: here, a page that draws the
  // strip, and the pane it's in, only once the helper has started.
  await page.setContent('<meta name="viewport" content="width=device-width">');
  const opened = openStrip(page);
  await page.evaluate(() => {
    document.body.innerHTML = '<div class="pane"><div role="group" aria-label="Choose a day"><button aria-pressed="true">Mon</button></div></div>';
  });
  await expect(await opened).toBeVisible();
});

test("a spec's press on a day of the open strip lands with the page still where it was, as a finger's does", async ({ page }) => {
  await open(page);
  await openStrip(page);
  const top = await scrollTop(page);
  await page.evaluate(() => document.addEventListener('pointerdown', () => document.documentElement.setAttribute('data-pressed-at', String(document.querySelector('.pane')!.scrollTop)), true));
  await pressDay(page, /^Tue Nov 3/);
  await expect(heading(page)).toHaveText('Tomorrow');
  expect(await page.locator('html').getAttribute('data-pressed-at')).toBe(String(top));
});

test('a day tapped on the strip shows under its name, a swipe goes on to the next, and Today comes back', async ({ page }) => {
  await open(page);
  await expect(heading(page)).toHaveText('Today');
  await pressDay(page, /^Tue Nov 3/);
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
  // The hour it opens at reads whole under the slim bar.
  expect((await page.locator('.dppane:not(.dpside) .dayhr', { hasText: /^1pm$/ }).boundingBox())!.y).toBeGreaterThanOrEqual(await bandBottom(page));
  const opened = await scrollTop(page);

  // A scroll up goes into the morning, the day drawn from 7am, and on to the title and the whole week at the top.
  await scrollTo(page, opened - 300);
  await still(page);
  expect(await yOf(page, '09:00')).toBeGreaterThan(await bandBottom(page));

  // Today tapped again comes back to where it opened, never drawing the top of the page on the way.
  await recordScrolls(page);
  await todayTab(page).click();
  await expect.poll(() => scrolledTo(page, opened)).toBe(true);
  await expect(slim(page)).toBeVisible();
  expect(Math.min(...(await scrollsSeen(page)))).toBeGreaterThan(0);
  // Tapped again there, it goes to the top, the title and the whole week, and once more, back to where it opened.
  await todayTab(page).click();
  await expect.poll(() => scrollTop(page)).toBe(0);
  await expect(strip(page)).toBeVisible();
  await expect(heading(page)).toBeInViewport();
  await expect(page.locator('.dayhr', { hasText: /^7am$/ })).toBeInViewport();
  await todayTab(page).click();
  await expect.poll(() => scrolledTo(page, opened)).toBe(true);

  // From another day the strip shows, Today tapped again comes back to today, where it opened.
  await pressDay(page, /^Tue Nov 3/);
  await expect(heading(page)).toHaveText('Tomorrow');
  await todayTab(page).click();
  await expect(heading(page)).toHaveText('Today');
  await expect.poll(() => scrolledTo(page, opened)).toBe(true);

  // So does the title's Today button, with focus on the day, as the button goes.
  await pressDay(page, /^Tue Nov 3/);
  await expect(heading(page)).toHaveText('Tomorrow');
  await scrollTo(page, 0);
  await page.locator('.tdhead').getByRole('button', { name: 'Today' }).tap();
  await expect(heading(page)).toHaveText('Today');
  await expect.poll(() => scrolledTo(page, opened)).toBe(true);
  await atBand(page, '13:00');
  await expect(slim(page)).toBeFocused();
});

test('with a scheduling conflict to settle, Today opens at the top, the conflict in view', async ({ page }) => {
  await page.clock.install({ time: NOW });
  await openSeeded(page, [
    ...records,
    { type: 'calendar', id: 'calendar', fields: { connected: true, events: [{ id: 'e1', calendar: 'work', title: 'Quiz night', start: at(2, '16:00'), end: at(2, '16:30') }] } },
  ]);
  await todayRead(page, true);
  await expect(page.getByText('Paint the fence conflicts with Quiz night.')).toBeInViewport();
  await expect(heading(page)).toBeInViewport();
  await expect(strip(page)).toBeVisible();
  expect(await scrollTop(page)).toBe(0);
});

test('with the conflict dismissed, Today opens where the day opens again, as with none', async ({ page }) => {
  await page.clock.install({ time: NOW });
  await openSeeded(page, [
    ...records,
    { type: 'calendar', id: 'calendar', fields: { connected: true, events: [{ id: 'e1', calendar: 'work', title: 'Quiz night', start: at(2, '16:00'), end: at(2, '16:30') }] } },
  ]);
  await todayRead(page, true);
  await page.getByRole('button', { name: 'Dismiss: Scheduling conflict' }).tap();
  await expect(page.getByText('Dismissed the conflict with Quiz night.')).toBeVisible();
  await expect(page.getByText('Paint the fence conflicts with Quiz night.')).toHaveCount(0);
  // Today tapped again lands where the day opens, an hour before now, rather than at the top for the conflict.
  await todayTab(page).click();
  await atBand(page, '13:00');
  await expect(heading(page)).not.toBeInViewport();
});

test('a conflict brought back by Undo, once the day has been scrolled to, leaves the day where it is, on every frame', async ({ page }) => {
  await page.clock.install({ time: NOW });
  await openSeeded(page, [
    ...records,
    { type: 'calendar', id: 'calendar', fields: { connected: true, events: [{ id: 'e1', calendar: 'work', title: 'Quiz night', start: at(2, '16:00'), end: at(2, '16:30') }] } },
  ]);
  await todayRead(page, true);
  await settled(page);
  const dismiss = page.getByRole('button', { name: 'Dismiss: Scheduling conflict' });
  const { height } = (await page.locator('.shiftwarn').boundingBox())!;
  await dismiss.tap();
  await expect(page.locator('.shiftwarn')).toHaveCount(0);
  await scrollTo(page, (await yOf(page, '13:00')) - (await bandBottom(page)));
  await still(page);
  const [top, there] = [await scrollTop(page), await yOf(page, '13:00')];
  // Where the day is each time the page has changed size and Today has answered it, just before it's painted.
  await page.evaluate(() => {
    const seen: number[] = [];
    Object.assign(window, { dayTops: seen });
    new ResizeObserver(() => seen.push(document.querySelector('.dppane:not(.dpside) .day')!.getBoundingClientRect().top)).observe(document.querySelector('.tdphone')!);
  });
  await page.getByRole('button', { name: 'Undo' }).tap();
  await expect(dismiss).toBeFocused();
  // The conflict is back, above, the page scrolled by the room it takes.
  await expect.poll(async () => (await scrollTop(page)) - top).toBeGreaterThan(height);
  await expect(page.locator('.foldbox[data-moving]')).toHaveCount(0);
  expect(Math.abs((await yOf(page, '13:00')) - there)).toBeLessThan(1);
  const tops = await page.evaluate(() => (window as unknown as { dayTops: number[] }).dayTops);
  expect(Math.max(...tops) - Math.min(...tops)).toBeLessThan(1);
});

test("with the week to plan, Today opens with the card to plan just under the folded strip; skipped, where the day opens", async ({ page }) => {
  await page.clock.install({ time: NOW });
  await openSeeded(page, records.filter((r) => r.type !== 'week_plan'));
  await todayRead(page, true);
  const card = planCard(page);
  await expect(slim(page)).toBeVisible();
  await expect.poll(async () => Math.abs((await card.boundingBox())!.y - (await bandBottom(page)))).toBeLessThan(1);
  await expect(card.getByRole('button', { name: 'Start planning' })).toBeInViewport();
  await expect(heading(page)).not.toBeInViewport();

  // Skipped, its one line asks nothing more: Today tapped goes to the top, and tapped again lands where the day opens.
  await card.getByRole('button', { name: 'Skip for now' }).tap();
  await expect(page.getByRole('region', { name: 'Nov 2 to 8 not planned' })).toBeVisible();
  await todayTab(page).click();
  await expect.poll(() => scrollTop(page)).toBe(0);
  await todayTab(page).click();
  await atBand(page, '13:00');
  await expect(heading(page)).not.toBeInViewport();
});

test('in the evening, with nothing left on the day, Today opens at the top, what got done in view', async ({ page }) => {
  // Paint the fence ended at 5pm and still asks how it went, so Today stays on today.
  await page.clock.install({ time: new Date(at(2, '20:00')) });
  await openSeeded(page, [...records, { type: 'task', id: 'dishes', fields: { kind: 'one_off', title: 'Wash the dishes', done_at: at(2, '18:30') } }]);
  await todayRead(page, true);
  await expect(page.locator('.doneline')).toBeInViewport();
  await expect(heading(page)).toBeInViewport();
  expect(await scrollTop(page)).toBe(0);
});

test('back on Today after half an hour away, it opens again at the time you are in; a quick trip keeps the page where it was', async ({ page }) => {
  // 10am, with nothing under way or starting within the hour: Today opens at 9am.
  await page.clock.install({ time: new Date(at(2, '10:00')) });
  await openSeeded(page, records);
  await todayRead(page, true);
  await atBand(page, '09:00');
  const opened = await scrollTop(page);
  await scrollTo(page, opened - 200);
  await still(page);
  const nav = page.getByRole('navigation', { name: 'Main' });
  await nav.getByRole('button', { name: 'Plan' }).tap();
  await todayTab(page).tap();
  await expect.poll(() => scrolledTo(page, opened - 200)).toBe(true);
  // Away an hour, till 11:01am, Today opens at 10am.
  await nav.getByRole('button', { name: 'Plan' }).tap();
  await page.clock.fastForward('01:01:00');
  await todayTab(page).tap();
  await atBand(page, '10:00');
  // The same for the app coming back from the background.
  await scrollTo(page, 0);
  await still(page);
  await page.evaluate(() => {
    const as = (state: string) => {
      Object.defineProperty(document, 'visibilityState', { value: state, configurable: true });
      document.dispatchEvent(new Event('visibilitychange'));
    };
    (window as unknown as { as: typeof as }).as = as;
    as('hidden');
  });
  await page.clock.fastForward('00:31:00');
  await page.evaluate(() => (window as unknown as { as(state: string): void }).as('visible'));
  await expect(slim(page)).toBeVisible();
  await atBand(page, '10:00');
});

test('left while it scrolls, Today comes back with the strip folded over the time it scrolled to', async ({ page }) => {
  await open(page);
  const opened = await scrollTop(page);
  await scrollTo(page, 0);
  await expect(strip(page)).toBeVisible();
  // The frame that folds the strip for a scroll is still to come as Plan is tapped, and comes once Today has gone.
  await page.evaluate(() => {
    const [frame, held] = [window.requestAnimationFrame, [] as FrameRequestCallback[]];
    window.requestAnimationFrame = (draw) => held.push(draw);
    (window as unknown as { drawHeld(): void }).drawHeld = () => {
      window.requestAnimationFrame = frame;
      for (const draw of held) draw(performance.now());
    };
  });
  await scrollTo(page, opened);
  await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'Plan' }).click();
  await expect(page.locator('.pane[aria-label="Today"]')).toBeHidden();
  await page.evaluate(() => (window as unknown as { drawHeld(): void }).drawHeld());
  await todayTab(page).click();
  await expect(slim(page)).toBeVisible();
  await expect(strip(page)).toBeHidden();
  expect(await scrollTop(page)).toBeCloseTo(opened, 0);
});

test('a new day that starts while Today is out of sight opens where it opens once Today shows again', async ({ page }) => {
  // 11:45pm, Paint the fence still asking: Today stays on Monday, at the top with what got done.
  await page.clock.install({ time: new Date(at(2, '23:45')) });
  await openSeeded(page, records);
  await todayRead(page, true);
  const nav = page.getByRole('navigation', { name: 'Main' });
  await nav.getByRole('button', { name: 'Plan' }).tap();
  // Twenty minutes later it's Tuesday, and Today, back in sight, opens at the start of its day under the slim bar.
  await page.clock.fastForward('00:20:00');
  await todayTab(page).tap();
  await expect(heading(page)).toHaveText('Today');
  await expect(page.getByRole('button', { name: 'Today, Tue 3. Show the week' })).toBeVisible();
  await atBand(page, '07:00');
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
  await expect(page.getByRole('region', { name: "Today's timeline" }).getByRole('button', { name: /^Now, Draft the letter, 11am to 12pm/ })).toBeInViewport();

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
  await expect(page.getByRole('region', { name: "Today's timeline" }).getByRole('button', { name: /^Now, Read a chapter, 8:30pm to 9:30pm/ })).toBeInViewport();
  // It stays folded: nothing settles it back open.
  await page.clock.runFor(1000);
  await expect(slim(page)).toBeVisible();
  // The morning, and the week, are a scroll up.
  await scrollTo(page, 0);
  await expect(strip(page)).toBeVisible();
});

test("a block still to answer, out of sight above where Today opens, has a cue under the slim bar that brings it into view", async ({ page }) => {
  await page.clock.install({ time: new Date(at(2, '16:20')) });
  await openSeeded(page, [...underWay, ...callTheBank]);
  await todayRead(page, true);
  const cue = page.getByRole('button', { name: 'Earlier: 1 to answer. Show it' });
  await expect(cue).toBeVisible();
  // Just under the slim bar, over the day at its end, clear of the blocks' names and the hours' labels, on one line and
  // a full tap target.
  const bar = (await slim(page).boundingBox())!;
  const at9 = page.getByRole('region', { name: "Today's timeline" }).getByRole('button', { name: /^Call the bank, 9am to 10am/ });
  const box = (await cue.boundingBox())!;
  expect(box.y).toBeGreaterThanOrEqual(bar.y + bar.height);
  expect(box.height).toBeGreaterThanOrEqual(44);
  expect(box.height).toBeLessThan(48);
  expect(box.x + box.width).toBeCloseTo(page.viewportSize()!.width - 16, 0);
  expect(box.width).toBeLessThan(page.viewportSize()!.width / 2);
  await expect(cue).toHaveText('Earlier: 1 to answer', { useInnerText: true });
  await expect(at9).not.toBeInViewport();

  // A tap selects it, so its card asks how it went, and brings it into view with focus on it; the cue goes as it shows.
  await cue.tap();
  await expect(at9).toBeFocused();
  await expect(page.locator('.cev.raised:not(.settling)')).toContainText('How did it go?');
  await still(page);
  await expect(at9).toBeInViewport();
  await expect(cue).toHaveCount(0);

  // Scrolled back down past it, the cue comes back, and answered, it goes for good.
  await todayTab(page).click();
  await expect(cue).toBeVisible();
  await seed(page, [{ type: 'block_outcome', id: 'outcome:b5', fields: { result: 'done', answered_at: at(2, '16:20') } }]);
  await expect(cue).toHaveCount(0);
});

test('with reduced motion the cue brings the block into view at once, and focus left on the cue goes to the block as it goes', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.clock.install({ time: new Date(at(2, '16:20')) });
  await openSeeded(page, [...underWay, ...callTheBank]);
  await todayRead(page, true);
  const cue = page.getByRole('button', { name: 'Earlier: 1 to answer. Show it' });
  const at9 = page.getByRole('region', { name: "Today's timeline" }).getByRole('button', { name: /^Call the bank, 9am to 10am/ });
  await cue.tap();
  // No smooth scroll to wait out: in view as soon as it's focused.
  await expect(at9).toBeFocused();
  expect(await at9.evaluate((el) => {
    const r = el.getBoundingClientRect();
    return r.top >= 0 && r.bottom <= innerHeight;
  })).toBe(true);

  // Focused from the keyboard and then answered, the cue goes, and focus goes to the block it pointed at, not nowhere.
  await todayTab(page).click();
  await expect(cue).toBeVisible();
  await cue.focus();
  await seed(page, [{ type: 'block_outcome', id: 'outcome:b5', fields: { result: 'done', answered_at: at(2, '16:20') } }]);
  await expect(cue).toHaveCount(0);
  await expect(at9).toBeFocused();
});

test('at the largest accessibility text size Today opens its list at an hour before now, under the slim bar as tall as its words', async ({ page }) => {
  await page.addInitScript(() => {
    const style = document.createElement('style');
    style.textContent = "[data-layout='phone'] { --pt: calc(53px / 17) !important; }";
    if (document.documentElement) document.documentElement.appendChild(style);
    else document.addEventListener('DOMContentLoaded', () => document.head.appendChild(style));
  });
  await page.clock.install({ time: NOW });
  await openSeeded(page, [...records, ...callTheBank, ...answeredAtNoon]);
  await todayRead(page, true);
  await expect(page.locator('.tdlist.big')).toBeVisible();
  await expect(slim(page)).toBeVisible();
  // The first row from 1pm on, Now, sits just under the bar, however tall its words make it.
  const bar = (await slim(page).boundingBox())!;
  const row = (await page.locator('.tdlist > .tlrow[data-open]').boundingBox())!;
  expect(row.y).toBeGreaterThanOrEqual(bar.y + bar.height);
  expect(row.y).toBeLessThan(bar.y + bar.height + 16);
  await expect(page.locator('.tdlist > .tlrow[data-open]')).toContainText('Now');
  // The cue for the morning's block to answer is its count alone, on one line at the end, so it covers as little of the
  // row under it as it can; its name still says it all.
  const cue = page.getByRole('button', { name: 'Earlier: 1 to answer. Show it' });
  await expect(cue).toHaveText('1', { useInnerText: true });
  const box = (await cue.boundingBox())!;
  expect(box.y).toBeGreaterThanOrEqual(bar.y + bar.height);
  expect(box.x + box.width).toBeCloseTo(page.viewportSize()!.width - 16, 0);
  expect(box.width).toBeLessThan(page.viewportSize()!.width / 3);
  expect(box.height).toBeLessThan(2 * (await cue.evaluate((el) => parseFloat(getComputedStyle(el).lineHeight))));
});

test("Plan has no week cards, Today's menu changes the week's plan in planning, on Schedule, and the tab bar has no Week", async ({ page }) => {
  await open(page);
  const nav = page.getByRole('navigation', { name: 'Main' });
  await expect(nav.getByRole('button', { name: 'Week' })).toHaveCount(0);
  await nav.getByRole('button', { name: 'Plan' }).tap();
  await expect(page.getByRole('heading', { level: 1, name: 'Plan' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'This week' })).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Next week' })).toHaveCount(0);
  await nav.getByRole('button', { name: 'Today' }).tap();
  await page.getByRole('button', { name: 'View and week' }).tap();
  await page.getByRole('menuitem', { name: "Change this week's plan" }).tap();
  await expect(page.getByRole('navigation', { name: 'Planning steps' }).getByRole('button', { name: 'Schedule' })).toHaveAttribute('aria-current', 'step');
});

test('with no calendar connected, one row to connect it stays under the strip where Today opens, the day below it, until × puts it away', async ({ page, baseURL }, info) => {
  await standInApi(page.context(), baseURL!);
  await open(page);
  // A block this morning, above where Today opens, is the first control after the row.
  await seed(page, answeredAtNoon);
  await saved(page, 'Rake the leaves');
  await signIn(page);
  await page.reload();
  await todayRead(page, true);
  const connect = page.getByRole('button', { name: 'Connect Google Calendar', exact: true });
  await expect(connect).toBeVisible();
  const row = page.locator('.tdcal');
  const box = async () => (await row.boundingBox())!;
  // An hour before now is just under the row, its label whole, as it is under the strip without one.
  const underRow = () => expect.poll(async () => Math.abs((await yOf(page, '13:00')) - ((await box()).y + (await box()).height) - (await labelHeight(page)))).toBeLessThan(1);
  await underRow();
  expect(Math.abs((await box()).y - (await bandBottom(page))), 'the row is right under the strip').toBeLessThan(1);
  expect((await box()).height, 'one row').toBeLessThanOrEqual(56);
  const skip = page.getByRole('button', { name: 'Skip for now: Connect Google Calendar' });
  await expectTapTarget(connect);
  await expectTapTarget(skip);
  await page.screenshot({ path: info.outputPath('connect-row.png') });

  // At the largest text it takes several lines, so it scrolls with the page, and it stays inside the screen.
  await textSize(page, 53);
  await expect(row).not.toHaveClass(/pinned/);
  expect(await row.evaluate((e) => [...e.querySelectorAll('*')].every((x) => x.getBoundingClientRect().right <= innerWidth))).toBe(true);
  await page.screenshot({ path: info.outputPath('connect-row-largest.png') });
  await textSize(page, 17);
  await todayTab(page).tap();
  await underRow();

  // Where it's drawn, as a finger lands: Playwright's own tap first scrolls what's stuck clear of the page's padding.
  const at = (await skip.boundingBox())!;
  await page.touchscreen.tap(at.x + at.width / 2, at.y + at.height / 2);
  await expect(connect).toHaveCount(0);
  // Focus goes to something in view, so the day stays where it was.
  await expect.poll(() => page.evaluate(() => (document.activeElement?.closest('.pane')?.contains(document.activeElement) ? document.activeElement.getBoundingClientRect().top : -1))).toBeGreaterThan(0);
  await atBand(page, '13:00');
  // Kept through a reload, for the week.
  await page.reload();
  await todayRead(page, true);
  await atBand(page, '13:00');
  await expect(connect).toHaveCount(0);
});
