// The phone's day as a list (option C): Today's List view, chosen from the title's menu, and the day by itself at the
// accessibility text sizes, where a row grows with its words and a calendar's fixed hours can't. Desktop's list is
// unchanged, so these run on phone.

import { expect, test } from './platform';
import type { Locator, Page } from '@playwright/test';
import { expectTapTarget, openSeeded, textSize } from './seed';
import type { Seed } from './seed';
import { phoneView } from './today';

test.use({ timezoneId: 'America/Chicago' });
test.beforeEach(({}, info) => test.skip(info.project.name !== 'phone', "Today's phone layout"));

// Monday Nov 2, 2026 in Chicago, six hours behind UTC.
const at = (time: string) => {
  const [h, m] = time.split(':').map(Number);
  return new Date(Date.UTC(2026, 10, 2, h! + 6, m ?? 0)).toISOString().replace('.000Z', 'Z');
};
const planned: Seed = { type: 'week_plan', id: 'week:2026-11-02', fields: { week_start: '2026-11-02', finished_at: at('08:00') } };
const project: Seed = { type: 'project', id: 'p', fields: { title: 'The book', state: 'active', start: '2026-10-01', end: '2026-12-31' } };
const task = (id: string, title: string, extra: Record<string, unknown> = {}): Seed => ({ type: 'task', id, fields: { kind: 'project', project_id: 'p', title, estimate_min: 300, ...extra } });
const block = (id: string, taskId: string, from: string, to: string, extra: Record<string, unknown> = {}): Seed => ({
  type: 'time_block',
  id,
  fields: { task_id: taskId, start: at(from), end: at(to), tz: 'America/Chicago', ...extra },
});
const day: Seed[] = [
  planned,
  project,
  task('t1', 'Write chapter two'),
  task('t2', 'Renew passport', { kind: 'one_off', project_id: null, estimate_min: 30 }),
  task('t3', 'Fix onboarding bugs in the sign-up flow before the launch on Friday'),
  block('b1', 't1', '13:30', '15:00', { started_at: at('13:30') }),
  block('b2', 't2', '15:30', '16:00'),
  block('b3', 't3', '16:30', '18:00'),
  {
    type: 'calendar',
    id: 'calendar',
    fields: {
      connected: true,
      events: [
        { id: 'e0', calendar: 'work', title: 'Lunch with Ana', start: at('12:30'), end: at('13:30') },
        { id: 'e1', calendar: 'work', title: '1:1 with Sam', start: at('16:00'), end: at('16:30') },
      ],
    },
  },
];
// The evening, with the day's blocks answered: Today opens on tomorrow, with its Today button beside the menu.
const answered = ['b1', 'b2', 'b3'].map((id): Seed => ({ type: 'block_outcome', id: `outcome:${id}`, fields: { result: 'done', answered_at: at('18:00') } }));

async function open(page: Page, time: string, records: Seed[]) {
  await page.clock.install({ time: new Date(at(time)) });
  await openSeeded(page, records);
  await expect(page.getByRole('region', { name: "Today's timeline" })).toBeVisible();
}
const list = (page: Page) => page.locator('.tdlist');
const rows = (page: Page) => list(page).locator(':scope > .tlrow');
/** Nothing in Today's title, the cue for blocks to answer earlier or the list is wider than the screen. */
const fitsAcross = (page: Page) =>
  page.evaluate(() => [...document.querySelectorAll('.tdhead *, .tdday > .tdask *, .tdlist *')].every((el) => el.getBoundingClientRect().right <= innerWidth + 0.5));
/** A button's words fit inside it, rather than spill over its edges. */
const wordsFit = (button: Locator) => button.evaluate((el) => el.scrollHeight <= el.clientHeight + 1 && el.scrollWidth <= el.clientWidth + 1);
/** The menu, the way to the calendar at the accessibility text sizes, is on the screen. */
async function expectMenuOnScreen(page: Page) {
  const menu = (await page.getByRole('button', { name: 'View and week' }).boundingBox())!;
  expect(menu.x).toBeGreaterThanOrEqual(0);
  expect(menu.x + menu.width).toBeLessThanOrEqual(page.viewportSize()!.width + 0.5);
}

test('the List view is the day by time, with free time to fill; a tap grows a block and a second opens it', async ({ page }) => {
  await open(page, '14:10', day);
  await phoneView(page, 'Show as a list');
  // An event's last words are what a screen reader says for it, in one go.
  await expect(rows(page)).toHaveText([
    /^12:30pm\s*Lunch with Ana\s*Busy, 1h\s*Lunch with Ana, 12:30pm to 1:30pm, busy\.$/,
    /^1:30pm\s*Write chapter two\s*50 min left$/,
    /^3pm\s*Free until 3:30pm, 30 min$/,
    /^3:30pm\s*Renew passport\s*30 min$/,
    /^4pm\s*1:1 with Sam\s*Busy, 30 min\s*1:1 with Sam, 4pm to 4:30pm, busy\.$/,
    /^4:30pm\s*Fix onboarding bugs in the sign-up flow before the launch on Friday\s*1h 30m$/,
    /^6pm\s*Free until 10pm, 4h$/,
  ]);
  // A long name wraps rather than being cut short.
  const bugs = page.getByRole('button', { name: /^Fix onboarding bugs/ });
  expect((await bugs.boundingBox())!.height).toBeGreaterThan(60);
  for (const name of [/^Renew passport, 3:30pm to 4pm/, /^Free until 3:30pm, 30 min, from 3pm/]) await expectTapTarget(page.getByRole('button', { name }));
  // All of a block's card takes its tap, to its edges.
  const face = page.getByRole('button', { name: /^Renew passport, 3:30pm to 4pm/ });
  const [btn, cardBox] = [(await face.boundingBox())!, (await face.locator('..').boundingBox())!];
  expect(btn.height).toBeGreaterThanOrEqual(cardBox.height - 2.5);
  // Short of the card's edges: the kind's 4pt and the hairline.
  expect(btn.width).toBeGreaterThanOrEqual(cardBox.width - 5.5);
  expect(await fitsAcross(page)).toBe(true);

  // Selected by Today, the block in progress stays in its row; a tap grows it into its card, across the row.
  const now = page.getByRole('button', { name: /^Now, Write chapter two, 1:30pm to 3pm/ });
  await now.click();
  const card = list(page).locator('.cev.raised');
  await expect(card).not.toHaveClass(/inlane/);
  for (const name of ['Mark done now', 'Stop for now']) await expectTapTarget(card.getByRole('button', { name }));
  // Another tap selects another, with Move and Details, and a second opens its popup.
  const passport = page.getByRole('button', { name: /^Renew passport, 3:30pm to 4pm/ });
  await passport.click();
  await expect(passport).toHaveAccessibleName(/Selected\.$/);
  await expect(card.getByRole('button', { name: 'Move' })).toBeVisible();
  await passport.click();
  await expect(page.getByRole('dialog', { name: 'Renew passport' })).toBeVisible();
  await page.getByRole('dialog', { name: 'Renew passport' }).getByRole('button', { name: 'Cancel' }).click();

  // Free time adds a task there.
  await page.getByRole('button', { name: 'Free until 3:30pm, 30 min, from 3pm. Add a task then' }).click();
  await expect(page.getByRole('dialog', { name: 'Capture' }).getByText('Today, 3pm to 3:30pm')).toBeVisible();
});

test('in the morning a Now row says the time free and adds a task in it, and the next block shows Start early on itself', async ({ page }) => {
  await open(page, '15:10', day.filter((r) => r.id !== 'b1'));
  await phoneView(page, 'Show as a list');
  await expect(list(page).locator(':scope > .tlnow')).toHaveText(/^Now\s*Free until 3:30pm, 20 min$/);
  const now = page.getByRole('button', { name: 'Free until 3:30pm, 20 min, from now. Add a task then' });
  await expectTapTarget(now);
  await now.click();
  await expect(page.getByRole('dialog', { name: 'Capture' }).getByText('Today, 3:15pm to 3:30pm')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', { name: 'Capture' })).toHaveCount(0);
  const early = list(page).locator('.cev.raised.inlane').getByRole('button', { name: 'Start early' });
  await early.click();
  await expect(list(page).locator('.cev.raised.inlane')).toContainText(/min left$/);
});

test("at the largest of the usual text sizes each row's time keeps clear of its card", async ({ page }) => {
  await open(page, '14:10', day);
  await phoneView(page, 'Show as a list');
  // 23pt body text, the largest before the accessibility sizes, where the times' column still sits beside the cards.
  await textSize(page, 23);
  await expect(rows(page).first()).toContainText('12:30pm');
  await expect(list(page)).not.toHaveClass(/\bbig\b/);
  const overlaps = await rows(page).evaluateAll((els) =>
    els.flatMap((r) => {
      const time = r.querySelector('.tltime');
      const card = r.querySelector('.tlcard');
      if (!time || !card) return [];
      const words = document.createRange();
      words.selectNodeContents(time);
      return words.getBoundingClientRect().right > card.getBoundingClientRect().left + 0.5 ? [time.textContent] : [];
    }),
  );
  expect(overlaps).toEqual([]);
  expect(await fitsAcross(page)).toBe(true);
});

test('at the accessibility text sizes the day is a list by itself, each time above its row, and nothing runs off the screen', async ({ page }) => {
  await open(page, '14:10', day);
  // The first accessibility size, 28pt body text, and the largest, 53pt.
  for (const body of [28, 53]) {
    await textSize(page, body);
    await expect(list(page)).toHaveClass(/\bbig\b/);
    const row = rows(page).filter({ hasText: 'Fix onboarding bugs' });
    const time = (await row.locator('.tltime').boundingBox())!;
    const face = (await row.locator('.tlcard').boundingBox())!;
    expect(time.y + time.height).toBeLessThanOrEqual(face.y + 0.5);
    // Each time sits on its own card, with the room between rows above it, so it's clear which row it belongs to.
    const above = (await rows(page).filter({ hasText: '1:1 with Sam' }).locator('.tlcard').boundingBox())!;
    expect(face.y - (time.y + time.height)).toBeLessThanOrEqual(1);
    expect(time.y - (above.y + above.height)).toBeGreaterThanOrEqual(20);
    expect(await fitsAcross(page), `at ${body}pt`).toBe(true);
    await expectMenuOnScreen(page);

    // A tap grows a block into its card, whose buttons wrap their words and keep their targets.
    const passport = page.getByRole('button', { name: /^Renew passport, 3:30pm to 4pm/ });
    if (!(await passport.getAttribute('aria-label'))?.endsWith('Selected.')) await passport.click();
    await expect(passport).toHaveAccessibleName(/Selected\.$/);
    const card = list(page).locator('.cev.raised');
    for (const name of ['Move', 'Open']) {
      await expectTapTarget(card.getByRole('button', { name }));
      expect(await wordsFit(card.getByRole('button', { name })), `${name} at ${body}pt`).toBe(true);
    }
    expect(await fitsAcross(page), `a card at ${body}pt`).toBe(true);
    await page.screenshot({ path: test.info().outputPath(`today-list-${body}pt.png`), fullPage: true });

    // Scrolled, the strip's slim bar holds its words, so none of them spill over the day.
    await page.evaluate(() => {
      const pane = document.querySelector('.pane')!;
      pane.scrollBy(0, document.querySelector('.tdlist')!.getBoundingClientRect().top - pane.getBoundingClientRect().top);
    });
    const slim = page.locator('.sfslim');
    await expect(slim).toHaveCSS('opacity', '1');
    const bar = (await slim.boundingBox())!;
    const name = (await slim.locator('.strong').boundingBox())!;
    expect(name.y, `at ${body}pt`).toBeGreaterThanOrEqual(bar.y - 0.5);
    expect(name.y + name.height, `at ${body}pt`).toBeLessThanOrEqual(bar.y + bar.height + 0.5);
    expect(name.x + name.width).toBeLessThanOrEqual(bar.x + bar.width + 0.5);
    await page.evaluate(() => document.querySelector('.pane')!.scrollTo(0, 0));
  }
  // The calendar is still a choice from the menu.
  await phoneView(page, 'Show as a calendar');
  await expect(list(page)).toHaveCount(0);
  await expect(page.locator('.tdpager .day')).toBeVisible();
});

test("at the accessibility text sizes, in the evening on tomorrow, the title's Today and menu stay on the screen", async ({ page }) => {
  await open(page, '22:15', [...day, ...answered]);
  for (const body of [28, 53]) {
    await textSize(page, body);
    await expect(page.locator('.tdhead h1')).toHaveText('Tomorrow');
    await expect(list(page)).toHaveClass(/\bbig\b/);
    expect(await fitsAcross(page), `at ${body}pt`).toBe(true);
    await expectMenuOnScreen(page);
    await expectTapTarget(page.locator('.tdhead').getByRole('button', { name: 'Today' }));
  }
  await phoneView(page, 'Show as a calendar');
  await expect(list(page)).toHaveCount(0);
});

test('at the largest text size, a block that has ended asks how it went, and its answers fit the screen', async ({ page }) => {
  // Chapter two ran to its end at 3pm.
  await open(page, '15:05', day);
  await textSize(page, 53);
  await expect(list(page)).toHaveClass(/\bbig\b/);
  await list(page).locator('.cev.raised.inlane').getByRole('button', { name: 'How did it go?' }).click();
  const card = list(page).locator('.cev.raised:not(.inlane)');
  for (const name of ['Done', 'Partly', 'Not done']) {
    await expectTapTarget(card.getByRole('button', { name, exact: true }));
    expect(await wordsFit(card.getByRole('button', { name, exact: true })), name).toBe(true);
  }
  expect(await fitsAcross(page)).toBe(true);
});

test("at the largest text size, the block under way keeps its whole time range in its card, and the cue for earlier blocks stays inside the screen's margin", async ({ page }) => {
  // A block from this morning was never answered, so the cue for it floats over the list.
  await open(page, '14:10', [...day, task('t0', 'Plan the chapters'), block('b0', 't0', '09:00', '10:00')]);
  await textSize(page, 53);
  await expect(list(page)).toHaveClass(/\bbig\b/);
  const now = page.getByRole('button', { name: /^Now, Write chapter two, 1:30pm to 3pm/ });
  if (!(await now.getAttribute('aria-label'))?.endsWith('Selected.')) await now.click();
  await expect(now).toHaveAccessibleName(/Selected\.$/);
  const meta = list(page).locator('.cev.raised .rcnow .rcmeta').first();
  await expect(meta).toContainText('1:30pm to 3pm');
  // Nothing of the range is cut off: it goes under Now when the two don't fit on one line.
  expect(await meta.evaluate((el) => el.scrollWidth <= el.clientWidth + 1 && el.scrollHeight <= el.clientHeight + 1)).toBe(true);
  // Nor of the live dot's halo, 3px round it.
  expect(await meta.evaluate((el) => el.querySelector('.live')!.getBoundingClientRect().left - el.getBoundingClientRect().left)).toBeGreaterThanOrEqual(3);
  const cue = page.getByRole('button', { name: 'Earlier: 1 to answer. Show it' });
  await expect(cue).toBeVisible();
  const box = (await cue.boundingBox())!;
  expect(box.x + box.width).toBeLessThanOrEqual(page.viewportSize()!.width - 16 + 0.5);
  expect(await wordsFit(cue)).toBe(true);
  await page.screenshot({ path: test.info().outputPath('today-now-53pt.png') });
});
