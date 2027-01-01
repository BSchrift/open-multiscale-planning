// The tour at every size of screen people have, and at the largest text: at every step all of its card is on the screen, and
// Mosa's never over what's lit, the card's words or a button. What she covers is what a screenshot has with her and not without her.

import { keptSample } from '../kept-sample';
import { expect, onMac, test } from '../platform';
import type { Locator, Page } from '@playwright/test';
import { readRecord, seed } from '../seed';
import type { Seed } from '../seed';
import { signedIn } from '../signedIn';
import { SHELL } from '../../src/ui/tour/find';
import { voice } from '../../src/ui/tour/words';
import type { Words } from '../../src/ui/tour/words';
import type { StepId } from '../../src/ui/tour/tours';

test.use({ timezoneId: 'America/Chicago' });

const NOW = new Date('2026-11-02T15:00:00Z'); // Monday, 9am in Chicago.
const WEEK = '2026-11-02';
// As screen-sizes.spec.ts.
const PHONES = [[320, 568], [360, 740], [375, 667], [393, 852], [402, 874], [440, 956]] as const;
const WIDER = [[744, 1133], [820, 1180], [1180, 820], [900, 600], [1280, 720], [1440, 900], [1920, 1080], [2560, 1440]] as const;
const LARGEST = `[data-layout='phone'] { --pt: calc(53px / 17) !important; }`;

const tip = (page: Page) => page.locator('.tour[data-state="shown"] .tour-tip');
const at = (page: Page, step: string) => expect(tip(page)).toHaveAttribute('data-step', step);
const on = (page: Page) => tip(page).locator('.tour-main').click();
const said = (step: StepId) => voice.steps[step] as Words;
const gone = (page: Page) => expect(page.locator('.tour')).toHaveCount(0);

/** How many of her pixels are over each thing she mustn't cover, and how many there are at all. */
async function covered(page: Page) {
  const shot = async () => (await page.screenshot({ scale: 'css', animations: 'allow' })).toString('base64');
  const her = page.locator('.mosa');
  if (!(await her.locator('path').count())) return { drawn: 0, over: {} };
  // Whatever is moving is held where it is, so the two pictures differ only by her. What starts as the rest is held is
  // held too, so it's again and again till nothing has changed.
  // Not before the card has come in, which on a slow machine has yet to begin: held there, none of it would be seen.
  await page.waitForFunction(() => document.querySelector('.tour')!.getAnimations({ subtree: true }).every((a) => a.playState !== 'running' || a.effect!.getComputedTiming().endTime === Infinity));
  const held = (on: boolean) => page.evaluate((stop) => document.getAnimations().forEach((a) => (stop ? a.pause() : a.playState === 'paused' && a.play())), on);
  const shown = (on: boolean) => her.evaluate((e, to) => void (e.style.display = to ? '' : 'none'), on); // Not by its visibility, which would fade.
  await held(true);
  await shown(false);
  let without = '';
  for (let was = null as string | null, i = 0; was !== without && i < 8; i++) {
    was = without;
    await held(true);
    without = await shot();
  }
  await shown(true);
  const whole = await shot();
  // What she's drawn within, with a little round it. The bar along the bottom isn't the same twice, as the blur behind it is
  // drawn afresh in each picture, and what changes there isn't her.
  const hers = await her.evaluate((e) => {
    const all = [...e.querySelectorAll('path, circle, ellipse, line, rect')].map((part) => part.getBoundingClientRect()).filter((r) => r.width || r.height);
    return { left: Math.min(...all.map((r) => r.left)) - 8, right: Math.max(...all.map((r) => r.right)) + 8, top: Math.min(...all.map((r) => r.top)) - 8, bottom: Math.max(...all.map((r) => r.bottom)) + 8 };
  });
  await held(false);
  const found = await page.evaluate(async ([pair, shell, hers]) => {
    const pixels = async (png: string) => {
      const image = await createImageBitmap(await (await fetch(`data:image/png;base64,${png}`)).blob());
      const canvas = new OffscreenCanvas(image.width, image.height).getContext('2d')!;
      canvas.drawImage(image, 0, 0);
      return canvas.getImageData(0, 0, image.width, image.height);
    };
    const [a, b] = await Promise.all(pair.map(pixels));
    // The light is a border's width larger than the component each way.
    const light = document.querySelector('.tour-light')!.getBoundingClientRect();
    const keep: Record<string, DOMRect> = {};
    // Where the light is on its way, only what it's going to counts.
    const { step } = document.querySelector<HTMLElement>('.tour-tip')!.dataset as { step: string };
    const part = [...document.querySelectorAll(shell[step] ?? `[data-tour="${step}"]`)].map((e) => e.getBoundingClientRect()).find((r) => r.width);
    const there = !part || (light.left <= part.left && light.right >= part.right);
    const [left, top] = there ? [light.x + 6, light.y + 6] : [Math.max(light.x, part.x), Math.max(light.y, part.y)];
    const [right, bottom] = there ? [light.right - 6, light.bottom - 6] : [Math.min(light.right, part.right), Math.min(light.bottom, part.bottom)];
    keep.lit = new DOMRect(left, top, Math.max(0, right - left), Math.max(0, bottom - top));
    const box = (find: string) => document.querySelector(find)!.getBoundingClientRect();
    for (const [name, find] of [['next', '.tour-main'], ['back', '.tour-back'], ['skip', '.tour-other']] as const) if (document.querySelector(find)) keep[name] = box(find);
    // The first card says to press this next.
    const start = document.querySelector('.tour-tip[data-step="mind-add"]') && [...document.querySelectorAll('button')].find((b) => b.textContent === 'Start planning');
    if (start) keep.start = start.getBoundingClientRect();
    // The words that show, where the rest are to be scrolled to.
    const shows = box('.tour-words');
    for (const [name, find] of [['title', '.tour-words h2'], ['words', '.tour-words p']] as const) {
      const r = box(find);
      keep[name] = new DOMRect(r.x, r.y, r.width, Math.max(0, Math.min(r.bottom, shows.bottom) - r.y));
    }
    const over: Record<string, number> = {};
    let drawn = 0;
    for (let i = 0; i < a!.data.length; i += 4) {
      if ([0, 1, 2].every((k) => Math.abs(a!.data[i + k]! - b!.data[i + k]!) < 12)) continue;
      const [x, y] = [(i / 4) % a!.width, Math.floor(i / 4 / a!.width)];
      if (x < hers.left || x > hers.right || y < hers.top || y > hers.bottom) continue;
      drawn++;
      for (const [name, r] of Object.entries(keep)) if (x >= r.left && x < r.right && y >= r.top && y < r.bottom) over[name] = (over[name] ?? 0) + 1;
    }
    return { drawn, over };
  }, [[whole, without], SHELL, hers] as const);
  return found;
}

/** The phone's largest text, or a computer's Large or Larger, and light or dark. */
interface Look {
  largest: boolean;
  scheme: 'light' | 'dark';
  text?: 'large' | 'larger';
}

/** A page of one size, and a check of each step as it's up: what she covers, and whether its words fit. */
async function sized(page: Page, info: { phone: boolean; width: number; height: number } & Look) {
  const { phone, width, height, largest, text } = info;
  test.skip(phone !== PHONES.some(([w]) => w === width), 'phones as a phone, and wider screens as a computer');
  test.skip(largest && !phone, "the phone's text size");
  test.skip(onMac && width < 900, "the Mac app's window is never narrower than 900");
  test.setTimeout(90_000);
  page.setDefaultTimeout(12_000);
  await page.emulateMedia({ reducedMotion: 'reduce', colorScheme: info.scheme });
  await page.setViewportSize({ width, height });
  await page.clock.setFixedTime(NOW);
  // From the start, as the phone's own setting is.
  if (largest) await page.addInitScript((css) => document.addEventListener('DOMContentLoaded', () => document.head.append(Object.assign(document.createElement('style'), { textContent: css }))), LARGEST);
  if (text) await page.addInitScript((size) => localStorage.setItem('multiscale.textsize', size), text);
  await page.goto('/');
  const found: string[] = [];
  const seen: string[] = [];
  const shot = `${process.env.SHOTS_DIR}/${width}x${height}${largest ? '-largest' : text ? `-${text}` : ''}${info.scheme === 'dark' ? '-dark' : ''}`;
  const check = async (step: string) => {
    await at(page, step);
    await page.waitForTimeout(150);
    const { drawn, over } = await covered(page);
    seen.push(`${step}${drawn ? '' : ' (without her)'}`);
    for (const [name, n] of Object.entries(over)) found.push(`${step}: ${n}px over ${name}`);
    // She goes at the largest text, where the words need her room.
    if (largest && drawn) found.push(`${step}: she's there`);
    const cut = await tip(page).locator('.tour-words').evaluate((e) => e.scrollWidth - e.clientWidth);
    if (cut > 0) found.push(`${step}: words ${cut}px too wide`);
    const split = await tip(page).getByRole('heading').evaluate((h) => {
      const [text, range] = [h.firstChild!, document.createRange()];
      return [...text.textContent!.matchAll(/[^\s-]+/g)].flatMap((word) => {
        range.setStart(text, word.index);
        range.setEnd(text, word.index + word[0].length);
        return new Set([...range.getClientRects()].map((r) => Math.round(r.top))).size > 1 ? word[0] : [];
      });
    });
    if (split.length) found.push(`${step}: its heading breaks ${split.join(', ')}`);
    const next = (await tip(page).locator('.tour-main').boundingBox())!;
    if (next.y + next.height > height || next.x < 0 || next.x + next.width > width) found.push(`${step}: its button is off the screen`);
    await whole(step);
    // The time a block would have is lit with the button that takes it only where all of it's there to see.
    if (step === 'schedule-place') {
      const [light, block] = await Promise.all([page.locator('.tour-light'), page.locator('[data-tour="schedule-block"]')].map(async (l) => (await l.first().boundingBox())!));
      const time = (await page.locator('[data-tour="schedule-time"]').first().boundingBox())!;
      // A small phone, or the largest text, has room only for the button.
      if (!phone && (time.y < light!.y || time.y + time.height > light!.y + light!.height)) found.push(`${step}: the time isn't lit`);
      if (block!.x < light!.x + light!.width && block!.x + block!.width > light!.x && light!.y + light!.height > height - 4 && block!.y > height) found.push(`${step}: it lights as far as a block that's off the screen`);
    }
    // What the words say to press is in the light.
    if (step === 'stretch-dates' && !largest) {
      const [light, change] = await Promise.all([page.locator('.tour-light'), page.getByRole('button', { name: 'Change', exact: true })].map(async (l) => (await l.first().boundingBox())!));
      if (change!.x < light!.x || change!.y < light!.y || change!.x + change!.width > light!.x + light!.width || change!.y + change!.height > light!.y + light!.height) found.push(`${step}: Change isn't lit`);
    }
    if (process.env.SHOTS_DIR) await page.screenshot({ path: `${shot}-${step}.png` });
    await on(page);
  };
  /** All of the card, its buttons too, is on the screen. */
  const whole = async (step: string, foot = height) => {
    const card = (await tip(page).boundingBox())!;
    for (const b of [card, ...(await Promise.all((await tip(page).getByRole('button').all()).map(async (l) => (await l.boundingBox())!)))]) if (b.x < 0 || b.y < 0 || b.x + b.width > width || b.y + b.height > foot || b.y + b.height > card.y + card.height + 1) found.push(`${step}: some of the card is off the screen`);
    // Tab and a screen reader go through the buttons as they're seen: along a line, then down to the next.
    const buttons = await tip(page).getByRole('button').evaluateAll((all) => all.map((b) => ({ name: b.textContent!, ...b.getBoundingClientRect().toJSON() }) as { name: string; x: number; y: number; height: number }));
    const seen = [...buttons].sort((a, b) => (Math.abs(a.y - b.y) < Math.min(a.height, b.height) / 2 ? a.x - b.x : a.y - b.y));
    if (seen.some((b, i) => b !== buttons[i])) found.push(`${step}: its buttons are seen as ${seen.map((b) => b.name).join(', ')}, and read as ${buttons.map((b) => b.name).join(', ')}`);
  };
  /** The open menu: every row can be read and pressed, with nothing of the tour over it, and the card is there with it. */
  const menu = async () => {
    await at(page, 'process-kinds');
    await page.waitForTimeout(300);
    await whole('process-kinds');
    if (!(await tip(page).isVisible())) found.push('process-kinds: the card has no room');
    if (phone && !(await tip(page).evaluate((el) => el === document.activeElement))) found.push('process-kinds: the card has no focus, and the keyboard may be up');
    const { over } = await covered(page);
    for (const [name, n] of Object.entries(over)) found.push(`process-kinds: ${n}px over ${name}`);
    const rows = page.locator('[data-tour="process-kinds"] [role="option"]');
    for (let i = 0; i < (await rows.count()); i++) {
      const row = rows.nth(i);
      await row.scrollIntoViewIfNeeded();
      await page.waitForTimeout(60);
      const said = await row.locator('.pklabel').textContent({ timeout: 1000 }).catch(() => '');
      const reached = await row.evaluate((el) => {
        const r = el.getBoundingClientRect();
        const list = el.closest('[role="listbox"]')!.getBoundingClientRect();
        const [top, bottom] = [Math.max(r.top, list.top), Math.min(r.bottom, list.bottom, window.innerHeight)];
        const words = el.querySelector('.pklabel')?.getBoundingClientRect();
        const clear = [0.1, 0.5, 0.9].every((k) => el.contains(document.elementFromPoint(r.left + r.width * k, (top + bottom) / 2)));
        return clear && !!words && words.right <= window.innerWidth && (words.bottom <= bottom + 1 || r.height > list.height);
      });
      if (!reached || !said) found.push(`process-kinds: row ${i + 1} "${await row.textContent()}" isn't clear`);
    }
    if (phone) await page.locator('[data-tour="process-kinds"]').evaluate((el) => el.scrollTo(0, el.scrollHeight));
    await page.waitForTimeout(100);
    await whole('process-kinds, scrolled');
    if (process.env.SHOTS_DIR) {
      await page.screenshot({ path: `${shot}-process-kinds-end.png` });
      if (phone) await page.locator('[data-tour="process-kinds"]').evaluate((el) => el.scrollTo(0, 0));
      await page.waitForTimeout(100);
      await page.screenshot({ path: `${shot}-process-kinds.png` });
    }
    await page.getByRole('option', { name: /^One offs/ }).click();
  };
  /** Each step in turn, till one that isn't there at this size. */
  const steps = async (...ids: string[]) => {
    for (const id of ids) await check(id);
    await gone(page);
  };
  const done = (without = 0) => {
    expect(found).toEqual([]);
    if (!largest) expect(seen.filter((s) => s.endsWith('her)')).length, 'steps with no room for her').toBeLessThanOrEqual(without);
  };
  return { check, menu, steps, done };
}

/** What's seeded is on disk within a moment (platform/web.ts). */
async function opened(page: Page, records: Seed[], stored: Record<string, unknown>, planning = false) {
  await seed(page, records);
  await page.evaluate((local) => {
    for (const [key, value] of Object.entries(local)) localStorage.setItem(key, typeof value === 'string' ? value : JSON.stringify(value));
  }, stored);
  await page.waitForTimeout(600);
  if (!planning) return void (await page.goto('/'));
  await page.goto('/');
  await page.getByRole('button', { name: 'Start planning' }).first().click();
}
const SET_UP: Seed = { type: 'settings', id: 'settings', fields: { setup_done_at: '2026-01-01T00:00:00.000Z' } };
const press = (l: Locator) => l.click();

/** Settings' rows for them. */
async function tutorials(page: Page, phone: boolean) {
  const main = page.getByRole('navigation', { name: 'Main' });
  if (phone) await main.getByRole('button', { name: 'More' }).click();
  const again = page.getByRole('region', { name: 'Tutorials' });
  const row = (phone ? page.locator('.pane[aria-hidden="false"]') : main).getByRole('button', { name: /^Settings/ }).first();
  // The phone's More tab is as it was left, with Settings open.
  await expect(again.or(row).first()).toBeVisible();
  if (!(await again.isVisible())) await row.click();
  await again.scrollIntoViewIfNeeded();
  if (process.env.SHOTS_DIR) await page.screenshot({ path: `${process.env.SHOTS_DIR}/settings-${phone ? 'phone' : 'desktop'}.png` });
  return again;
}

for (const [width, height] of [...PHONES, ...WIDER]) {
  // In dark at one size of each, since what's where is the same in both.
  const dark: Look[] = width === 393 || width === 1280 ? [{ largest: false, scheme: 'dark' }] : [];
  const text: Look[] = width === 900 || width === 1440 ? (['large', 'larger'] as const).map((size) => ({ largest: false, scheme: 'light', text: size })) : [];
  const looks: Look[] = [{ largest: false, scheme: 'light' }, { largest: true, scheme: 'light' }, ...dark, ...text];
  for (const look of looks) {
    const size = `${width} by ${height}${look.largest ? ', at the largest text' : look.text ? `, at ${look.text === 'large' ? 'Large' : 'Larger'}` : ''}${look.scheme === 'dark' ? ', in dark' : ''}`;

    test(`covers nothing in the first week, ${size}`, async ({ page }, info) => {
      test.skip(onMac, "the Mac app's build can't be made to look signed in");
      await signedIn(page);
      const { check, menu, steps, done } = await sized(page, { phone: info.project.name === 'phone', width, height, ...look });
      await press(page.getByRole('button', { name: 'Next', exact: true }));
      await steps('hours-calendar', 'hours-free');
      await press(page.getByRole('button', { name: 'Skip for now' }));
      await press(page.getByRole('button', { name: 'Continue' }));
      await steps('mind-add');
      await page.keyboard.type('Book the boiler service');
      await page.keyboard.press('Enter');
      await press(page.getByRole('button', { name: 'Start planning' }));
      await steps('week-steps', 'inbox-process');
      await press(page.getByRole('button', { name: 'Process 1 item' }));
      await check('process-time');
      await check('process-where');
      await menu();
      await steps('process-week');
      // On the smallest phone, and in the smallest window at Larger, the longest words need the room.
      done((height < 600 && width < 360) || (height <= 600 && look.text === 'larger') ? 1 : 0);
    });

    test(`covers nothing as the week is planned, ${size}`, async ({ page }, info) => {
      const { steps, done } = await sized(page, { phone: info.project.name === 'phone', width, height, ...look });
      const left: Seed[] = [
        { type: 'task', id: 'left', fields: { kind: 'one_off', title: 'Fix the bathroom light', estimate_min: 45 } },
        { type: 'week_pick', id: `pick:${WEEK}:left`, fields: { week_start: WEEK, task_id: 'left', minutes: 45 } },
      ];
      await opened(page, [SET_UP, ...left], { 'multiscale.tour.first-week': { here: true, pages: ['hours', 'mind', 'inbox', 'process', 'kinds', 'soon'] }, [`multiscale.planning.step.${WEEK}`]: '1' }, true);
      // Something's in the week already, so what fits is said straight after.
      await steps('pick-list', 'week-room');
      await press(page.getByRole('button', { name: 'Continue to scheduling' }));
      await steps('schedule-block', 'schedule-other', 'schedule-remove', 'schedule-place');
      await press(page.getByRole('button', info.project.name === 'phone' ? { name: 'Continue to review' } : { name: 'Next step', exact: true }).last());
      await steps('review-unscheduled', 'review-week');
      // As there's more in the week than there are hours for, that's said instead of what fits, wherever they are in planning.
      await page.evaluate(() => localStorage.setItem('multiscale.tour.first-week', JSON.stringify({ here: true, pages: ['hours', 'mind', 'inbox', 'process', 'kinds', 'soon', 'pick', 'schedule', 'review'] })));
      await seed(page, [{ type: 'task', id: 'much', fields: { kind: 'one_off', title: 'Clear the garage', estimate_min: 7200 } }, { type: 'week_pick', id: `pick:${WEEK}:much`, fields: { week_start: WEEK, task_id: 'much', minutes: 7200 } }]);
      await steps('week-fit');
      // And not both.
      await press(page.getByRole('navigation', { name: 'Planning steps' }).getByRole('button', { name: /Pick/ }));
      await page.waitForTimeout(700);
      await gone(page);
      done();
    });

    test(`covers nothing around the app, ${size}`, async ({ page }, info) => {
      const { steps, done } = await sized(page, { phone: info.project.name === 'phone', width, height, ...look });
      await page.evaluate(() => localStorage.setItem('multiscale.tour.first-week', JSON.stringify({ here: true, pages: [], over: 'skipped' })));
      await seed(page, [
        SET_UP,
        { type: 'week_plan', id: `week:${WEEK}`, fields: { week_start: WEEK, finished_at: '2026-11-02T14:00:00.000Z' } },
        { type: 'task', id: 't1', fields: { kind: 'one_off', title: 'Book the boiler service', estimate_min: 30 } },
        { type: 'time_block', id: 'b1', fields: { task_id: 't1', start: '2026-11-02T15:00:00Z', end: '2026-11-02T15:30:00Z', tz: 'America/Chicago' } },
      ]);
      await steps('today-now', 'capture', 'inbox-list', 'plan-cards', 'oneoffs-list', 'more-search');
      done();
    });

    // Setup's pages again are under a header, and on phone scroll in what's left.
    if ([320, 393, 900].includes(width))
      test(`covers nothing on setup's pages shown again, ${size}`, async ({ page }, info) => {
        test.skip(onMac, "the Mac app's build can't be made to look signed in");
        await signedIn(page);
        const { steps, done } = await sized(page, { phone: info.project.name === 'phone', width, height, ...look });
        const availability = [{ days: 'all', from: 22 * 60, to: 7 * 60, projects: true, one_offs: true }, { days: 'weekdays', from: 12 * 60, to: 13 * 60, projects: true, one_offs: false }];
        await opened(page, [{ ...SET_UP, fields: { ...SET_UP.fields, availability } }, { type: 'calendar', id: 'calendar', fields: { connected: true } }], {});
        await tutorials(page, info.project.name === 'phone');
        await press(page.getByRole('button', { name: 'Show again: Your first week' }));
        await steps('hours-calendar', 'hours-free');
        await press(page.getByRole('button', { name: 'Continue' }));
        await steps('mind-add');
        await press(page.getByRole('button', { name: 'Save and exit' }));
        done();
      });

    test(`covers nothing in the first stretch, ${size}`, async ({ page }, info) => {
      const { steps, done } = await sized(page, { phone: info.project.name === 'phone', width, height, ...look });
      await opened(page, [
        SET_UP,
        { type: 'week_plan', id: `week:${WEEK}`, fields: { week_start: WEEK, finished_at: '2026-11-02T14:00:00.000Z' } },
        { type: 'objective', id: 'home', fields: { title: 'A home we like', state: 'active' } },
        { type: 'project', id: 'past', fields: { objective_id: 'home', title: 'Paint the kitchen', state: 'active', start: '2026-10-01', end: '2026-12-18' } },
        // Practices with weeks behind them, the first of them open with what to do about it.
        ...keptSample('2026-10-26'),
        { type: 'task', id: 'painted', fields: { kind: 'project', project_id: 'past', title: 'Paint the ceiling', estimate_min: 120 } },
        { type: 'time_block', id: 'was', fields: { task_id: 'painted', start: '2026-10-27T15:00:00Z', end: '2026-10-27T17:00:00Z', tz: 'America/Chicago' } },
        { type: 'block_outcome', id: 'outcome:was', fields: { result: 'done', answered_at: '2026-10-27T17:00:00Z' } },
      ], { 'multiscale.tour.first-week': { here: true, pages: [], over: 'skipped' }, 'multiscale.tour.around': { pages: [], over: 'skipped' } });
      await press(page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'Plan', exact: true }));
      await press(page.locator('.pane[aria-hidden="false"]').getByRole('button', { name: /^(Plan your first stretch|Keep planning)/ }));
      await steps('stretch-dates', 'stretch-goals');
      await press(page.getByRole('button', { name: /^Goals look right/ }));
      await steps('stretch-practices', 'stretch-fit');
      await press(page.getByRole('button', { name: /^Keep \d+, / }));
      await steps('stretch-project', 'stretch-milestone');
      await press(page.getByRole('button', { name: /^Continue with/ }));
      await press(page.getByRole('button', { name: /^Continue to Finish/ }));
      await steps('stretch-finish');
      done();
    });
  }
}

/** Around the app, from Today, with her moving. */
async function around(page: Page) {
  await page.clock.setFixedTime(NOW);
  await page.goto('/');
  await page.evaluate(() => localStorage.setItem('multiscale.tour.first-week', JSON.stringify({ here: true, pages: [], over: 'skipped' })));
  await seed(page, [
    SET_UP,
    { type: 'week_plan', id: `week:${WEEK}`, fields: { week_start: WEEK, finished_at: '2026-11-02T14:00:00.000Z' } },
    { type: 'task', id: 't1', fields: { kind: 'one_off', title: 'Book the boiler service', estimate_min: 30 } },
    { type: 'time_block', id: 'b1', fields: { task_id: 't1', start: '2026-11-02T15:00:00Z', end: '2026-11-02T15:30:00Z', tz: 'America/Chicago' } },
  ]);
  await at(page, 'today-now');
}
const her = (page: Page) => page.locator('.mosa');
const drawing = (page: Page) => her(page).evaluate((e) => e.innerHTML);
/** She's done what she does here, and is keeping still: for longer than she ever does part way through a move, which is under 0.9s. */
const rests = (page: Page) =>
  expect(async () => {
    const was = await drawing(page);
    await page.waitForTimeout(1000);
    expect(was.length).toBeGreaterThan(1000);
    expect(await drawing(page)).toBe(was);
  }).toPass({ timeout: 12_000 });

test('does each move once and rests, with nothing left running, and is gone with the tour', async ({ page }) => {
  await around(page);
  const was = await drawing(page);
  await expect.poll(() => drawing(page), { intervals: [50] }).not.toBe(was);
  await rests(page);
  expect(await page.evaluate(() => document.getAnimations().filter((a) => (a.effect as KeyframeEffect).target?.closest('.tour')).map((a) => {
    const { target, pseudoElement } = a.effect as KeyframeEffect;
    return `${target?.nodeName}.${target?.getAttribute('class')}${pseudoElement ?? ''} ${(a as CSSAnimation).animationName ?? ''} ${a.playState} ${a.currentTime} of ${a.effect?.getComputedTiming().endTime}`;
  }))).toEqual([]);
  await tip(page).locator('.tour-other').click();
  await at(page, 'skip');
  await page.waitForTimeout(400);
  // The step's own card isn't shown again on the way out.
  await page.evaluate(() => {
    const steps = ((window as unknown as { steps: string[] }).steps = []) as (string | undefined)[];
    new MutationObserver(() => steps.push(document.querySelector<HTMLElement>('.tour-tip')?.dataset.step)).observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['data-step'] });
  });
  // She drops behind the card before any of it fades.
  await page.evaluate(() => {
    const faded = ((window as unknown as { faded: number[] }).faded = []) as number[];
    const each = () => {
      const tour = document.querySelector('.tour');
      if (!tour) return;
      if (tour.matches('[data-state="closing"]') && tour.querySelector('.mosa path')) faded.push(Number(getComputedStyle(tour).opacity));
      requestAnimationFrame(each);
    };
    each();
  });
  await tip(page).getByRole('button', { name: 'Skip it' }).click();
  await gone(page);
  const faded = await page.evaluate(() => (window as unknown as { faded: number[] }).faded);
  // The first tenth of a second and more, at sixty a second or as few as a busy machine draws.
  expect(faded.filter((o) => o === 1).length).toBeGreaterThanOrEqual(5);
  expect(await page.evaluate(() => [...new Set((window as unknown as { steps: string[] }).steps)].filter((s) => s && s !== 'skip'))).toEqual([]);
  await expect(her(page)).toHaveCount(0);
});

test('goes on at once, whatever she is doing, and covers nothing on the way', async ({ page }) => {
  test.setTimeout(90_000);
  await around(page);
  const found: string[] = [];
  for (const step of ['today-now', 'capture', 'inbox-list', 'plan-cards', 'oneoffs-list', 'more-search']) {
    await at(page, step);
    await expect(tip(page)).toBeFocused();
    for (const wait of [0, 250, 700]) {
      await page.waitForTimeout(wait);
      const { over } = await covered(page);
      for (const [name, n] of Object.entries(over)) found.push(`${step}, ${wait}ms on: ${n}px over ${name}`);
    }
    await on(page);
  }
  await gone(page);
  expect(found).toEqual([]);
});

test('is a held pose with reduced motion, and never read out or in the way of the keyboard', async ({ page }, info) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await around(page);
  const was = await drawing(page);
  await page.waitForTimeout(500);
  expect(await drawing(page)).toBe(was);
  await expect(her(page)).toHaveAttribute('aria-hidden', 'true');
  // Safari's Tab goes past buttons, unless asked not to.
  if (info.project.name !== 'phone') {
    for (const button of ['.tour-other', '.tour-main']) {
      await page.keyboard.press('Tab');
      await expect(tip(page).locator(button)).toBeFocused();
    }
  }
  // Pressed where she stands, it's the page's dim that's pressed, and nothing comes of it.
  const { x, y } = (await her(page).boundingBox())!;
  expect(await page.evaluate(([a, b]) => !document.elementFromPoint(a!, b!)?.closest('.mosa'), [x, y - 10])).toBe(true);
});

test('keeps still at once when reduced motion is turned on in the middle of a move', async ({ page }) => {
  await around(page);
  await page.waitForTimeout(700);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.waitForTimeout(100);
  const was = await drawing(page);
  await page.waitForTimeout(300);
  expect(await drawing(page)).toBe(was);
  expect(was.length).toBeGreaterThan(1000);
});

test('keeps to the edge she is on as the window changes size', async ({ page }, info) => {
  test.skip(info.project.name === 'phone', 'a phone keeps its size');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await around(page);
  for (const [width, height] of [[1360, 900], [900, 640], [1100, 800]] as const) {
    await page.setViewportSize({ width, height });
    await page.waitForTimeout(400);
    const [figure, card, light] = await Promise.all([her(page), tip(page), page.locator('.tour-light')].map(async (l) => (await l.boundingBox())!));
    const edge = (await tip(page).getAttribute('data-guide')) === 'lit' ? light!.y : card!.y;
    // Her box has her feet at its top.
    expect(Math.abs((await her(page).evaluate((e) => parseFloat((e as unknown as SVGSVGElement).style.top))) - edge), `at ${width}`).toBeLessThanOrEqual(1);
    expect(figure!.width).toBeGreaterThan(0);
    expect((await covered(page)).over).toEqual({});
  }
});

test('is shown again from Settings, one tutorial at a time, from where each starts', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.clock.setFixedTime(NOW);
  await page.goto('/');
  const seen = { pages: [], over: 'finished' };
  await opened(page, [
    SET_UP,
    { type: 'week_plan', id: `week:${WEEK}`, fields: { week_start: WEEK, finished_at: '2026-11-02T14:00:00.000Z' } },
    { type: 'task', id: 't1', fields: { kind: 'inbox', title: 'Book the boiler service' } },
  ], { 'multiscale.tour.first-week': seen, 'multiscale.tour.around': seen, 'multiscale.tour.first-stretch': seen });
  await (await tutorials(page, phone)).getByRole('button', { name: 'Show again: Around the app' }).click();
  await at(page, 'capture');
  await page.keyboard.press('Escape');
  await page.waitForTimeout(400);
  await tip(page).getByRole('button', { name: 'Skip it' }).click();
  await gone(page);
  await (await tutorials(page, phone)).getByRole('button', { name: 'Show again: Your first week' }).click();
  await at(page, 'hours-free');
});

test('points out every row of the menu beside it, keeps out of its way, and goes back if nothing is chosen', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.clock.setFixedTime(NOW);
  await page.goto('/');
  await opened(page, [SET_UP, { type: 'task', id: 't1', fields: { kind: 'inbox', title: 'Choose a paint color' } }, { type: 'task', id: 't2', fields: { kind: 'inbox', title: 'Call the plumber' } }], { 'multiscale.tour.first-week': { here: true, pages: ['hours', 'mind', 'inbox'] }, 'multiscale.tour.around': { pages: [], over: 'skipped' } });
  await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: /^Inbox/ }).click();
  await page.getByRole('button', { name: 'Process 2 items' }).click();
  await at(page, 'process-time');
  await on(page);
  await at(page, 'process-where');
  await expect(tip(page).getByRole('heading')).toHaveText(said('process-where').title);
  await on(page);
  // Every row, in the menu's order, with its own words, which a screen reader has as its description.
  await at(page, 'process-kinds');
  const rows = page.getByRole('option');
  await expect(rows).toHaveCount(6);
  for (const [i, words] of ['one', 'have', 'note', 'project', 'practice', 'goal'].map((row) => said('process-kinds').rows![row]!).entries()) await expect(rows.nth(i)).toHaveAccessibleDescription(words);
  if (!phone) await expect(page.locator('.tour-beside [role="status"]')).toContainText(said('process-kinds').title);
  // The menu has the keys: typing narrows it with the tutorial still there.
  const field = page.getByRole('combobox', { name: 'Where it goes' });
  if (phone) {
    // The keyboard waits for the field to be pressed. With it up, half the screen's left, and the card's in that half.
    await expect(tip(page)).toBeFocused();
    await field.click();
    // The page stays its height behind the keyboard, and what shows of it is what's left.
    await page.evaluate(() => {
      Object.defineProperty(window.visualViewport!, 'height', { configurable: true, get: () => 500 });
      window.visualViewport!.dispatchEvent(new Event('resize'));
    });
    await page.waitForTimeout(300);
    const card = (await tip(page).boundingBox())!;
    expect(card.y).toBeGreaterThanOrEqual(0);
    expect(card.y + card.height).toBeLessThanOrEqual(500);
    if (process.env.SHOTS_DIR) await page.screenshot({ path: `${process.env.SHOTS_DIR}/kinds-keyboard.png` });
    await rows.first().scrollIntoViewIfNeeded();
    expect(await rows.first().evaluate((el) => { const r = el.getBoundingClientRect(); return el.contains(document.elementFromPoint(r.x + 40, r.y + r.height / 2)); })).toBe(true);
    await page.evaluate(() => {
      delete (window.visualViewport as unknown as { height?: number }).height;
      window.visualViewport!.dispatchEvent(new Event('resize'));
    });
  }
  await expect(field).toBeFocused();
  await page.keyboard.type('exam');
  await expect(page.getByRole('option', { name: /^Example project/ })).toBeVisible();
  await page.keyboard.type('gar');
  await expect(page.getByRole('option', { name: /New project/ })).toHaveAccessibleDescription(said('process-kinds').rows!.project!);
  await at(page, 'process-kinds');
  // Closed with nothing chosen, it's back where the menu is opened from.
  await page.keyboard.press('Escape');
  if (await page.getByRole('option').first().isVisible()) await page.keyboard.press('Escape');
  await at(page, 'process-where');
  await on(page);
  await at(page, 'process-kinds');
  // Skip asks, and to keep going is to go back there too.
  await tip(page).locator('.tour-other').click();
  await at(page, 'skip');
  await page.waitForTimeout(400);
  await on(page);
  await at(page, 'process-where');
  // Opened by a press on the field itself.
  const lit = (await page.locator('.tour-light').boundingBox())!;
  await page.mouse.click(lit.x + 60, lit.y + lit.height / 2);
  await at(page, 'process-kinds');
  await page.getByRole('option', { name: /^Example project/ }).click();
  await at(page, 'process-week');
  await on(page);
  await gone(page);
  if (phone) await expect(page.getByRole('button', { name: /^Where it goes/ })).toContainText('Example project');
  else await expect(field).toHaveValue('Example project');
  // Nothing's made till the task goes in it, and then it's a project like any other. One Undo takes back both.
  expect((await readRecord(page, 'task', 't1'))?.project_id ?? null).toBeNull();
  await page.locator('.pxgo').click();
  await expect.poll(async () => (await readRecord(page, 'task', 't1'))?.project_id).toMatch(/^example-/);
  const example = (await readRecord(page, 'task', 't1'))!.project_id as string;
  expect(await readRecord(page, 'project', example)).toMatchObject({ title: 'Example project', state: 'active', objective_id: null });
  await page.getByRole('button', { name: 'Undo' }).last().click();
  await expect.poll(async () => (await readRecord(page, 'task', 't1'))?.kind).toBe('inbox');
  expect((await readRecord(page, 'project', example))?.deleted_at).toBeTruthy();
  // Chosen once, the menu is the app's own again.
  await page.getByRole(phone ? 'button' : 'combobox', { name: /Where it goes/ }).first().click();
  await expect(page.getByRole('option').first()).toBeVisible();
  await page.waitForTimeout(600);
  await gone(page);
});

test('goes on after a new home is made from the menu', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.clock.setFixedTime(NOW);
  await page.goto('/');
  await opened(page, [SET_UP, { type: 'task', id: 't1', fields: { kind: 'inbox', title: 'Go for a run' } }, { type: 'task', id: 't2', fields: { kind: 'inbox', title: 'Book the boiler service' } }], { 'multiscale.tour.first-week': { here: true, pages: ['hours', 'mind', 'inbox', 'process'] }, 'multiscale.tour.around': { pages: [], over: 'skipped' } });
  await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: /^Inbox/ }).click();
  await page.getByRole('button', { name: 'Process 2 items' }).click();
  // The step before it has been shown, so it waits for the menu to be opened.
  await page.getByRole(phone ? 'button' : 'combobox', { name: /Where it goes/ }).first().click();
  await at(page, 'process-kinds');
  await page.getByRole('option', { name: /New practice/ }).click();
  await gone(page);
  await page.waitForTimeout(700);
  await gone(page);
  await page.getByRole('button', { name: /^(Make it a practice|Add practice|Save|Add)/ }).last().click();
  await at(page, 'process-week');
});

const PLANNING = { 'multiscale.tour.first-week': { here: true, pages: ['hours', 'mind', 'inbox', 'process', 'kinds', 'soon', 'pick'] }, [`multiscale.planning.step.${WEEK}`]: '1' };

test('says what fits as the first task goes into the week, once the larger ring has played, and only once', async ({ page }) => {
  await page.clock.setFixedTime(NOW);
  await page.goto('/');
  await opened(page, [SET_UP, ...['Fix the bathroom light', 'Call the plumber'].map((title, i): Seed => ({ type: 'task', id: `t${i}`, fields: { kind: 'one_off', title, estimate_min: 15 } }))], PLANNING, true);
  await page.waitForTimeout(900);
  await gone(page);
  // Never both at once: the ring that plays, and the tour.
  await page.evaluate(() => {
    const both = ((window as unknown as { both: string[] }).both = []) as string[];
    const each = () => {
      const [ring, tour] = [document.querySelector('.fitpop'), document.querySelector('.tour')];
      if (ring && !both.includes('ring')) both.push('ring');
      if (ring && tour) both.push('both');
      requestAnimationFrame(each);
    };
    each();
  });
  await page.getByRole('button', { name: /^Add 15m to this week: Fix the bathroom light/ }).click();
  await at(page, 'week-room');
  await expect(tip(page).locator('.sr').first()).toHaveText('5 of 7');
  expect(await page.evaluate(() => (window as unknown as { both: string[] }).both)).toEqual(['ring']);
  await on(page);
  await gone(page);
  await page.getByRole('button', { name: /^Add 15m to this week: Call the plumber/ }).click();
  await page.waitForTimeout(1800);
  await gone(page);
});

test('takes a task out of the week from the step that lights it, asks as the app does, and goes on to the next', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.clock.setFixedTime(NOW);
  await page.goto('/');
  const two = ['Fix the bathroom light', 'Call the plumber'].flatMap((title, i): Seed[] => [
    { type: 'task', id: `t${i}`, fields: { kind: 'one_off', title, estimate_min: 45 } },
    { type: 'week_pick', id: `pick:${WEEK}:t${i}`, fields: { week_start: WEEK, task_id: `t${i}`, minutes: 45 } },
  ]);
  await opened(page, [SET_UP, ...two], { ...PLANNING, 'multiscale.tour.first-week': { here: true, pages: ['hours', 'mind', 'inbox', 'process', 'kinds', 'soon', 'pick', 'room'] }, [`multiscale.planning.step.${WEEK}`]: '2' }, true);
  await at(page, 'schedule-block');
  await on(page);
  await at(page, 'schedule-other');
  await on(page);
  await at(page, 'schedule-remove');
  await expect(tip(page).getByRole('heading')).toHaveText(said('schedule-remove').title);
  const button = (await page.locator('[data-tour="schedule-remove"]').boundingBox())!;
  await page.mouse.click(button.x + button.width / 2, button.y + button.height / 2);
  await gone(page);
  // The app asks first, and the tutorial waits for the answer.
  const sure = page.getByRole('button', { name: 'Remove', exact: true }).last();
  await expect(sure).toBeVisible();
  await page.waitForTimeout(700);
  await gone(page);
  await sure.click();
  // Its Undo can be pressed for as long as it's there, and then comes the last step, for the next task.
  await expect(page.getByRole('button', { name: 'Undo' }).first()).toBeVisible();
  await page.waitForTimeout(1000);
  await gone(page);
  await expect(tip(page)).toHaveAttribute('data-step', 'schedule-place', { timeout: 20_000 });
});

test('has its own words for a practice, which is skipped and not removed', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.clock.setFixedTime(NOW);
  await page.goto('/');
  await opened(page, [SET_UP, { type: 'practice', id: 'run', fields: { title: 'Go for a run', state: 'active', target_min: 30, per: 'day' } }], { 'multiscale.tour.first-week': { here: true, pages: [...PLANNING['multiscale.tour.first-week'].pages, 'room'] }, [`multiscale.planning.step.${WEEK}`]: '2' }, true);
  for (const step of ['schedule-block', 'schedule-other']) {
    await at(page, step);
    await on(page);
  }
  await at(page, 'schedule-remove');
  await expect(tip(page).getByRole('heading')).toHaveText(said('schedule-remove').kinds!.practice!.title);
});
