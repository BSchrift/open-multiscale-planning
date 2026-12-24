// No day yet, at the end of a day's list: the week's tasks with neither a time nor a day. Closed on phone it shares Add
// task's line, so the pinned list keeps its height; opened, the list unpins past a third of the screen. One press gives a
// task the day shown, and the week's calendar another. Also at the end of Week's day sheet.

import { expect, test } from './platform';
import type { Locator, Page } from '@playwright/test';
import { expectOnTop, expectTapTarget, grabMouse, openSeeded, readRecord, screenStill, seed, touchDrag } from './seed';
import type { Seed } from './seed';
import { openStrip } from './today';

test.use({ timezoneId: 'America/Los_Angeles' });

// Wednesday Dec 9, 2026, 1pm in Los Angeles, eight hours behind UTC.
const at = (day: number, time: string) => {
  const [h, m] = time.split(':').map(Number);
  return new Date(Date.UTC(2026, 11, day, h! + 8, m ?? 0)).toISOString().replace('.000Z', 'Z');
};
const once = (from: string) => ({ schedule: { type: 'once', from, to: null }, next_due: from });
const picked = (id: string, title: string, minutes: number, fields: Record<string, unknown> = {}): Seed[] => [
  { type: 'task', id, fields: { title, kind: 'one_off', estimate_min: minutes, ...fields } },
  { type: 'week_pick', id: `pick:2026-12-07:${id}`, fields: { week_start: '2026-12-07', task_id: id, minutes } },
];
const DAY: Seed[] = [
  // The stretch is planned, so no row to plan it comes between the list and the day.
  { type: 'settings', id: 'settings', fields: { plan_stretch: { last_planned: '2027-01-01' } } },
  { type: 'week_plan', id: 'week:2026-12-07', fields: { week_start: '2026-12-07', finished_at: at(7, '08:00') } },
  { type: 'project', id: 'p1', fields: { title: 'Write the report', state: 'active', start: '2026-10-01', end: '2027-01-31' } },
  { type: 'task', id: 't-books', fields: { title: 'Return the library books', kind: 'one_off', estimate_min: 20, ...once('2026-12-09') } },
  { type: 'task', id: 't-email', fields: { title: 'Email Sam the figures', kind: 'project', project_id: 'p1', estimate_min: 15, ...once('2026-12-09') } },
  { type: 'task', id: 't-stamps', fields: { title: 'Buy stamps', kind: 'one_off', estimate_min: 15, ...once('2026-12-09') } },
];
const WAITING: Seed[] = [
  ...picked('n-notes', 'Read the chapter 2 notes', 45, { kind: 'project', project_id: 'p1' }),
  ...picked('n-gate', 'Fix the gate', 30),
  ...picked('n-shelf', 'Put up the shelf in the hall', 60),
];
const MANY: Seed[] = Array.from({ length: 12 }, (_, i) => picked(`n-many${String(i).padStart(2, '0')}`, `Errand ${i + 1}`, 30)).flat();

async function open(page: Page, records: Seed[], now = '13:00') {
  await page.clock.install({ time: new Date(at(9, now)) });
  await openSeeded(page, records);
  await expect(page.getByRole('region', { name: "Today's timeline" })).toBeVisible();
}
const list = (page: Page, name = 'For today') => page.getByRole('region', { name });
const noDay = (box: Locator) => box.getByRole('button', { name: /^No day yet, / });
/** Opens it and waits until it has eased open: till then a press on a row still cut off lands on the card behind it. */
const openNoDay = async (box: Locator) => {
  await noDay(box).click();
  await expect(noDay(box)).toHaveAttribute('aria-expanded', 'true');
  await expect(box.locator('.foldbox[data-moving]')).toHaveCount(0);
};
const button = (box: Locator, name: string) => box.getByRole('button', { name, exact: true });
const shots = (name: string) => `${process.env.SHOTS_DIR ?? test.info().outputDir}/${name}.png`;

test.describe('phone', () => {
  test.beforeEach(({}, info) => test.skip(info.project.name !== 'phone', "the phone's list"));

  test("closed, it takes no row's place and adds no height; opened, the list unpins in view, and one press moves a task up", async ({ page }) => {
    await open(page, DAY);
    const band = list(page);
    await expect(button(band, '1 more')).toBeVisible();
    const before = (await band.boundingBox())!;
    await seed(page, WAITING);
    const turn = noDay(band);
    await expect(turn).toHaveAccessibleName('No day yet, 3 tasks this week');
    await expect(band).toHaveClass(/\bpinned\b/);
    expect((await band.boundingBox())!).toEqual(before);
    await expect(band.getByRole('checkbox')).toHaveCount(2);
    await expectTapTarget(turn);
    await expectTapTarget(button(band, 'Add task for today'));
    await page.screenshot({ path: shots('no-day-closed-phone-light') });

    // From down the day, its heading comes back from under the day row.
    await turn.tap();
    await expect(band).not.toHaveClass(/\bpinned\b/);
    const slim = (await page.getByRole('button', { name: /\. Show the week$/ }).boundingBox())!;
    const fold = band.getByRole('button', { name: /^For today/ });
    await expect.poll(async () => (await fold.boundingBox())!.y - (slim.y + slim.height)).toBeGreaterThanOrEqual(0);
    expect((await fold.boundingBox())!.y).toBeLessThan(slim.y + slim.height + 24);
    await expect(band.locator('.foldbox[data-moving]')).toHaveCount(0);
    for (const name of ['Today, add day: Fix the gate', 'Add day: Fix the gate']) await expectTapTarget(button(band, name));
    await page.screenshot({ path: shots('no-day-open-phone-light') });

    // Its row goes from one list to the other, and what's below it stays where it was, but for its second line, which only
    // a row here has.
    const last = band.getByRole('checkbox', { name: 'Put up the shelf in the hall done' });
    const lastAt = (await last.boundingBox())!.y;
    await button(band, 'Today, add day: Fix the gate').tap();
    await expect(page.getByText('Moved Fix the gate to today, no set time')).toBeVisible();
    await expect(turn).toHaveAccessibleName('No day yet, 2 tasks this week');
    await expect(band.getByRole('checkbox', { name: 'Fix the gate done' })).toBeVisible();
    await expect(button(band, 'Today, add day: Fix the gate')).toHaveCount(0);
    await expect(button(band, '1 more')).toBeVisible();
    expect(Math.abs((await last.boundingBox())!.y - lastAt)).toBeLessThan(16);
    await page.getByRole('button', { name: 'Undo' }).tap();
    await expect(button(band, 'Today, add day: Fix the gate')).toBeVisible();
    await expect.poll(async () => (await readRecord(page, 'task', 'n-gate'))?.schedule ?? null).toBeNull();
    expect(await page.locator('.pane[aria-label="Today"]').evaluate((p) => p.scrollWidth <= p.clientWidth + 1)).toBe(true);
  });

  test('with a task done too, "1 done" goes to the heading\'s line, so the list keeps its height, on the narrowest phone too', async ({ page }) => {
    const done: Seed = { type: 'task', id: 't-plants', fields: { title: 'Water the plants', kind: 'one_off', ...once('2026-12-09'), done_at: at(9, '09:00') } };
    await page.setViewportSize({ width: 375, height: 812 });
    await open(page, [...DAY.filter((s) => s.id !== 't-stamps'), done]);
    const band = list(page);
    await expect(button(band, '1 done')).toBeVisible();
    const before = (await band.boundingBox())!;
    await seed(page, [...WAITING, ...MANY]);
    await expect(noDay(band)).toHaveAccessibleName('No day yet, 15 tasks this week');
    expect((await band.boundingBox())!).toEqual(before);
    await expect(band).toHaveClass(/\bpinned\b/);
    await expectTapTarget(button(band, '1 done'));
    await expectOnTop(button(band, '1 done'));
    await button(band, '1 done').tap();
    await expect(band.getByRole('checkbox', { name: 'Water the plants done' })).toBeChecked();
  });

  test('open with one task and still pinned, the day scrolled, a task given today or ticked there leaves the page where it is', async ({ page }) => {
    await page.setViewportSize({ width: 393, height: 852 });
    // One row for today, and one with no day.
    await open(page, [...DAY.filter((s) => s.id !== 't-email' && s.id !== 't-stamps'), ...picked('n-gate', 'Fix the gate', 30)]);
    const band = list(page);
    await openNoDay(band);
    await expect(band).toHaveClass(/\bpinned\b/);
    const today = page.locator('.pane[aria-label="Today"]');
    await today.evaluate((p) => p.scrollBy(0, 300));
    const top = await today.evaluate((p) => p.scrollTop);
    const tall = (await band.boundingBox())!.height;
    await band.evaluate((el) => {
      const seen = window as unknown as { unpinned: number };
      seen.unpinned = 0;
      new MutationObserver(() => void (el.classList.contains('pinned') || seen.unpinned++)).observe(el, { attributeFilter: ['class'] });
    });
    const held = async () => {
      await expect(band.locator('.leaving, .foldbox[data-moving]')).toHaveCount(0);
      expect(await page.evaluate(() => (window as unknown as { unpinned: number }).unpinned)).toBe(0);
      await expect(band).toHaveClass(/\bpinned\b/);
      // But for what the list itself is taller or shorter by.
      const by = Math.abs((await band.boundingBox())!.height - tall);
      await expect.poll(() => today.evaluate((p, was) => Math.abs(p.scrollTop - was), top)).toBeLessThanOrEqual(by + 2);
    };
    await button(band, 'Today, add day: Fix the gate').tap();
    await expect(noDay(band)).toHaveCount(0);
    await expect(band.getByRole('checkbox', { name: 'Fix the gate done' })).toBeVisible();
    await expect(band.getByRole('button', { name: /^For today/ })).toBeFocused();
    await held();
    await page.getByRole('button', { name: 'Undo' }).tap();
    await expect(button(band, 'Today, add day: Fix the gate')).toBeVisible();
    await held();
    await band.getByRole('checkbox', { name: 'Fix the gate done' }).tap();
    await expect(page.getByText('Marked Fix the gate done.')).toBeVisible();
    await expect(noDay(band)).toHaveCount(0);
    await held();
  });

  test('kept open, Today opens with the list under the day row; closed, pinned over the time Today opens at', async ({ page }) => {
    await open(page, [...DAY, ...WAITING]);
    const band = list(page);
    await noDay(band).tap();
    await expect(noDay(band)).toHaveAttribute('aria-expanded', 'true');
    await page.reload();
    await expect(noDay(band)).toHaveAttribute('aria-expanded', 'true');
    await expect(band).not.toHaveClass(/\bpinned\b/);
    const slim = (await page.getByRole('button', { name: /\. Show the week$/ }).boundingBox())!;
    const gap = async () => (await band.boundingBox())!.y - (slim.y + slim.height);
    expect(await gap()).toBeGreaterThanOrEqual(-1);
    expect(await gap()).toBeLessThan(16);
    await noDay(band).tap();
    await page.reload();
    await expect(noDay(band)).toHaveAttribute('aria-expanded', 'false');
    await expect(band).toHaveClass(/\bpinned\b/);
  });

  test('on a coming day with nothing on it, it gives that day', async ({ page }) => {
    await open(page, [...DAY, ...WAITING]);
    const days = await openStrip(page);
    await days.getByRole('button', { name: /^Fri/ }).click();
    const fri = list(page, 'For Fri');
    await openNoDay(fri);
    await button(fri, 'Friday, add day: Fix the gate').tap();
    await expect(fri.getByRole('button', { name: 'For Fri, 1 task, 30 minutes' })).toBeVisible();
    await expect.poll(async () => (await readRecord(page, 'task', 'n-gate'))?.next_due).toBe('2026-12-11');
    // Another day from the week's calendar, in a sheet.
    await button(fri, 'Add day: Read the chapter 2 notes').tap();
    const sheet = page.getByRole('dialog', { name: 'Day for Read the chapter 2 notes' });
    await expect(sheet.getByRole('radio', { name: 'Tuesday, December 8' })).toBeDisabled();
    await sheet.getByRole('radio', { name: 'Thursday, December 10' }).tap();
    await expect(page.getByText('Moved Read the chapter 2 notes to Thursday, no set time')).toBeVisible();
    await expect(fri.getByRole('checkbox', { name: 'Read the chapter 2 notes done' })).toHaveCount(0);
  });

  test('kept open, on a coming day whose list appears once the week has tasks for it, it is held to a third of the screen as any list first drawn is', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('multiscale.today.noDayOpen', 'true'));
    await open(page, DAY);
    const days = await openStrip(page);
    await days.getByRole('button', { name: /^Fri/ }).click();
    await expect(page.getByRole('region', { name: /^For / })).toHaveCount(0);
    // One, then none, then three.
    await seed(page, picked('n-kettle', 'Descale the kettle', 15));
    const fri = list(page, 'For Fri');
    await expect(fri).toHaveClass(/\bpinned\b/);
    await seed(page, [{ type: 'task', id: 'n-kettle', fields: { done_at: at(9, '12:00') } }]);
    await expect(fri).toHaveCount(0);
    await seed(page, WAITING);
    await expect(noDay(fri)).toHaveAttribute('aria-expanded', 'true');
    // Over a third, though under half the space under the day row, where a list already pinned would stay.
    const [height, room] = [(await fri.boundingBox())!.height, page.viewportSize()!.height];
    expect(height).toBeLessThan((room - 80) / 2);
    await expect(fri).not.toHaveClass(/\bpinned\b/);
  });

  test('at the largest text its button and each row fit the screen, the days under the name', async ({ page }) => {
    await page.addInitScript(() =>
      addEventListener('DOMContentLoaded', () => {
        const style = document.createElement('style');
        style.textContent = "[data-layout='phone'] { --pt: calc(53px / 17) !important; }";
        document.head.append(style);
      }),
    );
    await open(page, [...DAY, ...WAITING]);
    const band = list(page);
    await expect(band.getByRole('button', { name: /^For today/ })).toHaveAttribute('aria-expanded', 'false');
    await band.getByRole('button', { name: /^For today/ }).tap();
    await expectTapTarget(noDay(band));
    await openNoDay(band);
    const today = button(band, 'Today, add day: Put up the shelf in the hall');
    await expectOnTop(today);
    await expectOnTop(button(band, 'Add day: Put up the shelf in the hall'));
    const name = band.getByRole('button', { name: /^Put up the shelf in the hall, / });
    expect((await today.boundingBox())!.y).toBeGreaterThanOrEqual((await name.boundingBox())!.y + (await name.boundingBox())!.height - 1);
    expect(await band.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
    await page.screenshot({ path: shots('no-day-open-phone-light-largest') });
  });
});

test.describe('desktop', () => {
  test.beforeEach(({}, info) => test.skip(info.project.name !== 'desktop', "the desktop's column and Week"));

  test("ends the column, one press gives a task today, and the week's calendar opens clear of everything", async ({ page }) => {
    await open(page, [...DAY, ...WAITING]);
    const column = list(page);
    await expect(noDay(column)).toHaveAttribute('aria-expanded', 'false');
    await page.screenshot({ path: shots('no-day-closed-desktop-light') });
    await openNoDay(column);
    await page.screenshot({ path: shots('no-day-open-desktop-light') });
    await button(column, 'Today, add day: Fix the gate').click();
    await expect(page.getByText('Moved Fix the gate to today, no set time')).toBeVisible();
    await expect(column.getByRole('checkbox', { name: 'Fix the gate done' })).toBeVisible();
    await expect(button(column, 'Today, add day: Fix the gate')).toHaveCount(0);
    await button(column, 'Add day: Put up the shelf in the hall').click();
    const calendar = page.getByRole('dialog', { name: 'Day for Put up the shelf in the hall' });
    await expectOnTop(calendar.getByRole('radio', { name: 'Monday, December 7' }));
    await expectOnTop(calendar.getByRole('radio', { name: 'Sunday, December 13' }));
    await calendar.getByRole('radio', { name: 'Friday, December 11' }).click();
    await expect.poll(async () => (await readRecord(page, 'task', 'n-shelf'))?.next_due).toBe('2026-12-11');
  });

  test('open and taller than the window, the column scrolls to its end with the page before it is held', async ({ page }) => {
    await page.setViewportSize({ width: 1360, height: 640 });
    await open(page, [...DAY, ...WAITING, ...MANY]);
    const column = list(page);
    await expect(noDay(column)).toHaveAccessibleName('No day yet, 15 tasks this week');
    await openNoDay(column);
    const last = button(column, 'Show 3 more');
    await expect(last).not.toBeInViewport();
    const over = await column.evaluate((el) => el.getBoundingClientRect().bottom - innerHeight);
    await column.hover();
    await page.mouse.wheel(0, over + 40);
    await expect(last).toBeInViewport({ ratio: 1 });
    await page.mouse.wheel(0, 60);
    await expect(last).toBeInViewport({ ratio: 1 });
  });

  test("ends Week's day sheet, and gives the day it shows", async ({ page }) => {
    await open(page, [...DAY, { type: 'task', id: 't-hair', fields: { title: 'Book a haircut', kind: 'inbox', ...once('2026-12-09') } }, ...WAITING]);
    await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'Week' }).click();
    await screenStill(page);
    await page.getByRole('button', { name: '2 more on Wednesday' }).click();
    const sheet = page.getByRole('dialog', { name: 'For today' });
    await openNoDay(sheet);
    await page.screenshot({ path: shots('no-day-week-sheet-desktop-light') });
    await button(sheet, 'Today, add day: Fix the gate').click();
    await expect(sheet.getByRole('checkbox', { name: 'Fix the gate done' })).toBeVisible();
    await expect(button(sheet, 'Today, add day: Fix the gate')).toHaveCount(0);
  });
});

test('the last done row unticked from the keys takes focus with it, not to No day yet', async ({ page }) => {
  const done: Seed = { type: 'task', id: 't-plants', fields: { title: 'Water the plants', kind: 'one_off', ...once('2026-12-09'), done_at: at(9, '09:00') } };
  await open(page, [...DAY.filter((s) => s.id !== 't-email' && s.id !== 't-stamps'), ...WAITING, done]);
  const box = list(page);
  await button(box, '1 done').click();
  const plants = box.getByRole('checkbox', { name: 'Water the plants done' });
  await expect(page.locator('.foldbox[data-moving]')).toHaveCount(0);
  await plants.focus();
  await page.keyboard.press('Space');
  await expect(button(box, '1 done')).toHaveCount(0);
  // Its old row stays drawn while what's done closes.
  await expect(page.locator('.foldbox[data-moving]')).toHaveCount(0);
  await expect(plants).toBeFocused();
  await expect(plants).not.toBeChecked();
  await expect(noDay(box)).toHaveAttribute('aria-expanded', 'false');
});

test('a row dragged onto the day is placed there, and a press held on its day button moves nothing', async ({ page }, info) => {
  // At 7am, so the day's next hours are on the screen under the open list on phone, clear of its foot, where a held row
  // scrolls the day.
  await open(page, [...DAY, ...WAITING], '07:00');
  const box = list(page);
  await openNoDay(box);
  const row = box.locator('.dlrow', { hasText: 'Fix the gate' });
  await expect(row).toHaveClass(/\bdldrag\b/);
  const day = page.locator('[data-drop-date="2026-12-09"]');
  const eightAm = async () => {
    const r = (await day.boundingBox())!;
    const [from, to] = await day.evaluate((el) => [Number((el as HTMLElement).dataset.dropFrom), Number((el as HTMLElement).dataset.dropTo)]);
    return { x: r.x + r.width / 2, y: r.y + ((8 * 60 - from!) / (to! - from!)) * r.height + 2 };
  };
  const phone = info.project.name === 'phone';
  const today = button(box, 'Today, add day: Fix the gate');
  if (phone) {
    await expect(row).toBeInViewport();
    await touchDrag(page, today, await eightAm(), 600);
    await expect(page.locator('.cardghost')).toHaveCount(0);
    expect(await readRecord(page, 'task', 'n-gate')).toBeTruthy();
    await expect(row).toBeVisible();
    await touchDrag(page, row.locator('.dlname'), await eightAm(), 600);
  } else {
    const middle = async (of: Locator) => {
      const r = (await of.boundingBox())!;
      return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
    };
    const from = await middle(today);
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move((await eightAm()).x, (await eightAm()).y, { steps: 8 });
    await expect(page.locator('.cardghost')).toHaveCount(0);
    await page.mouse.up();
    await expect(row).toBeVisible();
    await grabMouse(page, await middle(row.locator('.dlname')));
    await page.mouse.move((await eightAm()).x, (await eightAm()).y, { steps: 8 });
    await page.mouse.up();
  }
  await expect(page.getByText(/^Placed Fix the gate, .*8am/)).toBeVisible();
  await expect(row).toHaveCount(0);
});
