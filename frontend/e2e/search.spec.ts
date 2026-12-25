import { createRequire } from 'node:module';
import { expect, macApp, onMac, test } from './platform';
import type { Locator, Page } from '@playwright/test';
import { formatClock } from '../src/core/clock';
import { openSeeded, textSize } from './seed';
import type { Seed } from './seed';

// Search on desktop and the web (the full-text search spec): ⌘K, or Ctrl+K off the Mac, from anywhere, finding open
// tasks, notes and done tasks by any word, and opening what's chosen where it opens elsewhere.

test.use({ timezoneId: 'America/Chicago' });

const NOW = new Date('2026-11-02T20:00:00Z'); // Monday 2pm.
const running = { state: 'active', start: '2026-10-01', end: '2027-03-01' };
const records: Seed[] = [
  { type: 'week_plan', id: 'week:2026-11-02', fields: { week_start: '2026-11-02', finished_at: '2026-11-02T14:00:00Z' } },
  { type: 'objective', id: 'g1', fields: { title: 'New fence', state: 'active' } },
  { type: 'project', id: 'p1', fields: { title: 'Garden', objective_id: 'g1', ...running } },
  { type: 'task', id: 'fix', fields: { kind: 'one_off', title: 'Fix the fence', estimate_min: 120 } },
  { type: 'task', id: 'posts', fields: { kind: 'project', project_id: 'p1', title: 'Buy the posts', notes: 'Cedar, 6 ft, the treated ones', estimate_min: 60 } },
  { type: 'task', id: 'stamps', fields: { kind: 'one_off', title: 'Buy stamps', tags: ['errands'] } },
  { type: 'task', id: 'parcel', fields: { kind: 'inbox', title: 'Post the parcel', notes: 'Need stamps and the fence form', tags: ['errands'] } },
  { type: 'task', id: 'passport', fields: { kind: 'one_off', title: 'Renew it', notes: 'The passport photos from the shop by the station', done_at: '2026-04-20T15:00:00Z' } },
  { type: 'memo', id: 'note:gate', fields: { title: 'Gate code', body: 'The allotment gate takes 4471', saved_on: '2026-10-30' } },
];

const dialog = (page: Page) => page.getByRole('dialog', { name: 'Search' });
const field = (page: Page) => page.getByRole('combobox', { name: 'Search' });
const lit = (page: Page) => page.getByRole('listbox', { name: 'Search results' }).getByRole('option', { selected: true });
const command = process.platform === 'darwin' ? 'Meta' : 'Control';

async function open(page: Page, more: Seed[] = []) {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.clock.install({ time: NOW });
  await openSeeded(page, [...records, ...more]);
  await expect(page.getByRole('navigation', { name: 'Main' })).toBeVisible();
  return errors;
}

test.describe('on desktop', () => {
  test.skip(({ isMobile }) => isMobile, 'Search on phone is a page of its own');

  test('⌘K from Today finds a note by a word of its body, and a done task by its description', async ({ page }) => {
    const errors = await open(page);
    await page.keyboard.press(`${command}+k`);
    await expect(field(page)).toBeFocused();
    await field(page).fill('allotment');
    await expect(lit(page)).toHaveAccessibleName(/^Gate code, note/);
    await field(page).fill('passport');
    await expect(lit(page)).toHaveAccessibleName('Renew it, done task, Done Apr 20, One offs, description: The passport photos from the shop by the station');
    await expect(dialog(page).getByText('1 done', { exact: true })).toBeVisible();
    expect(errors).toEqual([]);
  });

  test('#errands fence: a tag narrows, its fill drawn behind the word, and only what has it is listed', async ({ page }) => {
    await open(page);
    await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: /^Search/ }).click();
    await field(page).fill('#errands fence');
    await expect(page.getByRole('listbox', { name: 'Search results' }).getByRole('option')).toHaveText([/Post the parcel/]);
    await expect(dialog(page).locator('.tagfills')).toBeVisible();
  });

  test('↓ ↓ Enter opens the task in its popup; closing it comes back to the same row, and Esc twice gives focus back to the opener', async ({ page }) => {
    await open(page);
    const row = page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: /^Search/ });
    await row.click();
    await field(page).fill('buy');
    await expect(lit(page)).toHaveAccessibleName(/^Buy stamps/);
    await page.keyboard.press('ArrowDown');
    await expect(lit(page)).toHaveAccessibleName(/^Buy the posts/);
    await page.keyboard.press('Enter');
    const popup = page.getByRole('dialog', { name: /Buy the posts/ });
    await expect(popup).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(popup).toHaveCount(0);
    await expect(field(page)).toBeFocused();
    await expect(lit(page)).toHaveAccessibleName(/^Buy the posts/);
    await page.keyboard.press('Escape');
    await expect(field(page)).toHaveValue('');
    await page.keyboard.press('Escape');
    await expect(dialog(page)).toHaveCount(0);
    await expect(row).toBeFocused();
  });

  test('Esc while an input method is composing leaves the search as it is', async ({ page }) => {
    await open(page);
    await page.keyboard.press(`${command}+k`);
    await field(page).fill('fence');
    await field(page).dispatchEvent('keydown', { key: 'Escape', isComposing: true, bubbles: true });
    await expect(field(page)).toHaveValue('fence');
    await expect(dialog(page)).toBeVisible();
  });

  test('a task made a moment ago is found on the next keystroke, and one a sync brings while it is open shows', async ({ page }) => {
    await open(page);
    await page.keyboard.press(`${command}+k`);
    await field(page).fill('lat');
    await expect(dialog(page).getByText('No matches for “lat”')).toBeVisible();
    await page.evaluate(() => (window as unknown as { multiscaleSeed(r: unknown[]): Promise<void> }).multiscaleSeed([{ type: 'task', id: 'latch', fields: { kind: 'inbox', title: 'Gate latch' } }]));
    await field(page).pressSequentially('c');
    await expect(lit(page)).toHaveAccessibleName('Gate latch, Inbox task');
    const clock = formatClock({ wall: NOW.getTime(), counter: 1, device: 'other' });
    await page.evaluate(
      (c) =>
        (window as unknown as { multiscaleApply(c: unknown[]): Promise<void> }).multiscaleApply([
          { type: 'task', id: 'latch2', fields: { kind: { v: 'inbox', c }, title: { v: 'Latch oil', c } } },
        ]),
      clock,
    );
    await expect(page.getByRole('listbox', { name: 'Search results' }).getByRole('option')).toHaveText([/Latch oil/, /Gate latch/]);
  });

  test('fits at 200% zoom, fades in with reduced motion, and passes an axe scan open', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    // A 1360 by 1000 window at 200% lays out as 680 by 500. The Mac app's window is never narrower than 900, so there the
    // test zooms, as its View menu does.
    if (!onMac) await page.setViewportSize({ width: 680, height: 500 });
    await open(page);
    if (onMac) {
      await macApp(page)!.evaluate(({ BrowserWindow }) =>
        BrowserWindow.getAllWindows()
          .find((w) => !w.webContents.getURL().endsWith('capture.html'))!
          .webContents.setZoomFactor(2),
      );
      // Again at its size, over a zoom that takes the window's own, on a screen too small to hold it.
      await page.setViewportSize(page.viewportSize()!);
      await expect.poll(() => page.evaluate(() => [innerWidth, innerHeight])).toEqual([680, 500]);
    }
    await page.keyboard.press(`${command}+k`);
    await field(page).fill('buy');
    await expect(lit(page)).toBeVisible();
    const box = (await dialog(page).boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(680);
    expect(box.y + box.height).toBeLessThanOrEqual(500);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    // A fade only: no movement under reduced motion.
    const moved = await dialog(page).evaluate((el) => el.getAnimations().some((a) => JSON.stringify((a.effect as KeyframeEffect).getKeyframes()).includes('translate')));
    expect(moved).toBe(false);
    await page.addScriptTag({ path: createRequire(import.meta.url).resolve('axe-core/axe.min.js') });
    const violations = await page.evaluate(async () => {
      const axe = (window as unknown as { axe: { run(el: Element, options: object): Promise<{ violations: { id: string; nodes: unknown[] }[] }> } }).axe;
      // Label in Name is left out, as a11y.spec.ts leaves it out: axe-core 4.14 runs it, and a row's name adds to the words shown.
      const options = { rules: { 'label-content-name-mismatch': { enabled: false } } };
      return (await axe.run(document.querySelector('[role="dialog"][aria-label="Search"]')!, options)).violations.map((v) => v.id);
    });
    expect(violations).toEqual([]);
  });
});

test.describe('on phone', () => {
  test.skip(({ isMobile }) => !isMobile, 'Search on desktop is a dialog');

  test('the circle at the end of the tab bar opens Search as a page, which finds a note by its body and opens it', async ({ page }) => {
    const errors = await open(page);
    await page.getByRole('button', { name: 'Search', exact: true }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Search' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Search', exact: true })).toHaveAttribute('aria-current', 'page');
    await expect(page.getByRole('button', { name: 'Capture a task' })).toHaveCount(0);
    await expect(field(page)).toBeFocused();
    await field(page).fill('allotment');
    const row = page.getByRole('listbox', { name: 'Search results' }).getByRole('option');
    await expect(row).toHaveText([/Gate code/]);
    // The title, the chips and the results stand apart.
    const [title, chips, card] = await Promise.all([page.getByRole('heading', { level: 1, name: 'Search' }), page.getByRole('toolbar', { name: 'Show only' }), page.locator('.srcard')].map(async (el) => (await el.boundingBox())!));
    expect(chips!.y - title!.y - title!.height).toBeGreaterThanOrEqual(8);
    expect(card!.y - chips!.y - chips!.height).toBeGreaterThanOrEqual(12);
    // The placeholder keeps its words' own spacing, though the field spaces typed tags apart.
    expect(await field(page).evaluate((el) => getComputedStyle(el, '::placeholder').wordSpacing)).toMatch(/^(0px|normal)$/);
    // The field sits above the tab bar, by the thumb.
    const fieldBox = (await field(page).boundingBox())!;
    const barBox = (await page.getByRole('navigation', { name: 'Main' }).boundingBox())!;
    expect(fieldBox.y + fieldBox.height).toBeLessThanOrEqual(barBox.y);
    await row.click();
    await expect(page.getByRole('dialog', { name: 'Note: Gate code' })).toBeVisible();
    expect(errors).toEqual([]);
  });

  test('at the largest text every chip can be reached, the context line wraps, and nothing runs off the side', async ({ page }) => {
    await open(page);
    await textSize(page, 53);
    await page.getByRole('button', { name: 'Search', exact: true }).click();
    await field(page).fill('cedar');
    await expect(page.getByRole('listbox', { name: 'Search results' }).getByRole('option')).toHaveCount(1);
    for (const name of ['Tasks', 'Notes', 'Done']) {
      const chip = page.getByRole('toolbar', { name: 'Show only' }).getByRole('button', { name });
      await chip.scrollIntoViewIfNeeded();
      const box = (await chip.boundingBox())!;
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(390);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    const context = page.locator('.srctx').first();
    expect(await context.evaluate((el) => getComputedStyle(el).whiteSpace)).toBe('normal');
  });

  test('a done row has the round done mark, its tick light and in the middle', async ({ page }) => {
    await open(page);
    await page.getByRole('button', { name: 'Search', exact: true }).click();
    await field(page).fill('passport');
    const mark = page.getByRole('option', { name: /^Renew it, done task/ }).locator('.ansbadge');
    const [badge, tick] = (await Promise.all([mark, mark.locator('svg')].map((el) => el.boundingBox()))).map((b) => b!);
    expect([badge!.width, badge!.height]).toEqual([16, 16]);
    expect(tick!.x + tick!.width / 2).toBeCloseTo(badge!.x + badge!.width / 2, 0);
    expect(tick!.y + tick!.height / 2).toBeCloseTo(badge!.y + badge!.height / 2, 0);
    const [ink, card] = await mark.evaluate((el) => [getComputedStyle(el.querySelector('svg')!).color, getComputedStyle(el.closest('.card')!).backgroundColor]);
    expect(ink).toBe(card);
  });

  /** Enough of each kind to scroll past the foot of any phone. */
  const plenty = [1, 2, 3, 4, 5, 6].flatMap((n): Seed[] => [
    { type: 'task', id: `panel${n}`, fields: { kind: 'one_off', title: `Fence panel ${n}` } },
    { type: 'memo', id: `note:fence${n}`, fields: { title: `Fence note ${n}`, body: 'Cedar', saved_on: '2026-10-30' } },
    { type: 'task', id: `done${n}`, fields: { kind: 'one_off', title: `Fence done ${n}`, done_at: `2026-10-0${n}T15:00:00Z` } },
  ]);
  /** As app/keyboard.ts sets it for a keyboard this tall. */
  const keyboard = (page: Page, tall: number) =>
    page.evaluate((px) => {
      document.documentElement.style.setProperty('--keyboard', `${px}px`);
      document.documentElement.style.setProperty('--viewport', `${innerHeight - px}px`);
    }, tall);
  const title = (page: Page) => page.getByRole('heading', { level: 1, name: 'Search' });
  const bar = (page: Page) => page.getByRole('navigation', { name: 'Main' });
  const box = async (el: Locator) => (await el.boundingBox())!;
  const foot = async (el: Locator) => Math.round((await box(el)).y + (await box(el)).height);

  // An iPhone 13 to 16 with the keyboard and its bar, and the smallest iPhone with its own.
  for (const [width, height, tall] of [
    [390, 844, 376],
    [375, 667, 304],
  ] as const) {
    test(`at ${width}×${height} with the keyboard up, the title stays, the field and the tab bar stand above the keyboard, and the results scroll between to the last`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await open(page, plenty);
      await page.getByRole('button', { name: 'Search', exact: true }).click();
      await field(page).fill('fence');
      const rows = page.getByRole('listbox', { name: 'Search results' }).getByRole('option');
      await expect(rows.last()).toHaveText(/New fence/);
      const circle = page.getByRole('button', { name: 'Search', exact: true });
      const places = () => Promise.all([title(page), field(page), bar(page), circle].map(box));
      const rest = await places();

      await keyboard(page, tall);
      await expect.poll(() => foot(bar(page))).toBe(height - tall - 8);
      expect(await foot(circle)).toBe(height - tall - 8);
      expect(await foot(page.locator('.srfield'))).toBeLessThanOrEqual((await box(bar(page))).y);
      expect(await box(title(page))).toEqual(rest[0]);

      await rows.last().evaluate((el) => el.closest('.pane')!.scrollTo(0, 1e6));
      expect(await foot(rows.last())).toBeLessThanOrEqual((await box(page.locator('.srfield'))).y);
      await expect(rows.last()).toBeInViewport({ ratio: 1 });
      // The title is over the rows that pass under it.
      expect(await box(title(page))).toEqual(rest[0]);
      expect(await title(page).evaluate((el) => {
        const { x, y, height } = el.getBoundingClientRect();
        return document.elementFromPoint(x + 24, y + height / 2) === el;
      })).toBe(true);
      await page.locator('.pane').filter({ has: title(page) }).evaluate((el) => el.scrollTo(0, 0));

      // Down again, all is where it was.
      await keyboard(page, 0);
      await expect.poll(places).toEqual(rest);

      // As the field lets go, the bar is down before the keyboard has said it's gone, and a tap on a tab still lands.
      await keyboard(page, tall);
      await expect.poll(() => foot(bar(page))).toBe(height - tall - 8);
      await bar(page).getByRole('button', { name: 'Plan', exact: true }).tap();
      await expect(bar(page).getByRole('button', { name: 'Plan', exact: true })).toHaveAttribute('aria-current', 'page');
      await expect.poll(async () => (await box(bar(page))).y).toBe(rest[2]!.y);
    });
  }

  test('the field takes focus above where the keyboard comes up, so the iPhone never moves the page to it', async ({ page }) => {
    await open(page, plenty);
    // What app/keyboard.ts says of a keyboard not up yet, held there as none ever comes, and where the field is each time
    // it takes focus, which is when WebKit looks.
    await page.addStyleTag({ content: ':root { --keyboard-coming: 376px !important; }' });
    await page.evaluate(() => {
      const feet: number[] = [];
      Object.assign(window, { feet });
      document.addEventListener('focus', (e) => (e.target as Element).matches?.('.srinput') && feet.push((e.target as Element).getBoundingClientRect().bottom), true);
    });
    const feet = () => page.evaluate(() => (window as unknown as { feet: number[] }).feet);
    await page.getByRole('button', { name: 'Search', exact: true }).click();
    await field(page).fill('allotment');
    await expect.poll(() => foot(bar(page))).toBe(844 - 376 - 8);
    // Put away with Done on the keyboard's bar, then tapped again.
    await field(page).blur();
    await expect.poll(() => foot(bar(page))).toBe(844 - 8);
    await field(page).tap();
    await expect.poll(() => foot(bar(page))).toBe(844 - 376 - 8);
    // To a result and back.
    await page.getByRole('option', { name: /^Gate code/ }).tap();
    const popup = page.getByRole('dialog', { name: 'Note: Gate code' });
    await expect(popup).toBeVisible();
    await popup.getByRole('button', { name: 'Cancel' }).tap();
    await expect(field(page)).toBeFocused();
    expect((await feet()).length).toBeGreaterThanOrEqual(3);
    expect(Math.max(...(await feet()))).toBeLessThan(844 - 376);
  });

  test('at the largest text with the keyboard up, the field alone stands above it, leaving the tab bar’s room to the results, and the title scrolls with them', async ({ page }) => {
    await open(page, plenty);
    await textSize(page, 53);
    await page.getByRole('button', { name: 'Search', exact: true }).click();
    await field(page).fill('fence');
    const rows = page.getByRole('listbox', { name: 'Search results' }).getByRole('option');
    await expect(rows.last()).toHaveText(/New fence/);
    const [was, name] = [await box(bar(page)), await box(title(page))];
    await keyboard(page, 376);
    await expect.poll(() => foot(page.locator('.srfield'))).toBe(844 - 376 - 8);
    expect(await box(bar(page))).toEqual(was);
    expect(await box(title(page))).toEqual(name);
    await rows.last().evaluate((el) => el.closest('.pane')!.scrollTo(0, 1e6));
    expect(await foot(rows.last())).toBeLessThanOrEqual((await box(page.locator('.srfield'))).y);
    expect(await foot(title(page))).toBeLessThan(0);
  });
});
