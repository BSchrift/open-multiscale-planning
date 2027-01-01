// The guided tour: what it lights and says, the keyboard and focus, where it goes, and when it's shown at all. Every step
// at every size of screen is in sizes.spec.ts.

import { expect, onMac, test } from '../platform';
import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { seed } from '../seed';
import { voice } from '../../src/ui/tour/words';

test.use({ timezoneId: 'America/Chicago' });

const NOW = new Date('2026-11-02T15:00:00Z'); // Monday, 9am in Chicago.
const tip = (page: Page) => page.locator('.tour[data-state="shown"] .tour-tip');
const at = (page: Page, step: string) => expect(tip(page)).toHaveAttribute('data-step', step);
const main = (page: Page) => tip(page).locator('.tour-main');
const skip = (page: Page) => page.getByRole('button', { name: 'Skip tutorial' });
const MIND = voice.steps['mind-add'] as { title: string; body: string };
const gone = (page: Page) => expect(page.locator('.tour')).toHaveCount(0);

/** First run at What's on your mind, with its tour up. */
async function mind(page: Page) {
  await page.clock.setFixedTime(NOW);
  await page.goto('/');
  await page.getByRole('button', { name: 'Skip', exact: true }).click();
  await at(page, 'hours-free');
  await expect(tip(page)).toContainText('1 of 7');
  await main(page).click();
  await gone(page);
  await page.getByRole('button', { name: 'Continue' }).click();
  await at(page, 'mind-add');
}

/** On to planning, with one thing typed. */
async function planning(page: Page) {
  await mind(page);
  await main(page).click();
  await gone(page);
  await page.keyboard.type('Book the boiler service');
  await page.keyboard.press('Enter');
  await page.getByRole('button', { name: 'Start planning' }).click();
  await at(page, 'week-steps');
}

test('lights one component, with a named card beside it, and hands the page over at its last step', async ({ page }) => {
  await mind(page);
  await expect(page.getByRole('group', { name: MIND.title })).toBeFocused();
  await expect(tip(page)).toContainText('2 of 7');
  // The page it's on is read out with the words.
  await expect(tip(page)).toHaveAccessibleDescription(`${MIND.body} 2 of 7`);
  const light = (await page.locator('.tour-light').boundingBox())!;
  const field = (await page.locator('[data-tour="mind-add"]').boundingBox())!;
  expect(light.x).toBeLessThanOrEqual(field.x);
  expect(light.y + light.height).toBeGreaterThanOrEqual(field.y + field.height);
  // The card is clear of what's lit, and on screen.
  const box = (await tip(page).boundingBox())!;
  expect(box.y).toBeGreaterThan(light.y + light.height);
  // Nothing under the dim is reachable.
  const reached = await page.locator('[data-tour="mind-add"] input').evaluate((field: HTMLInputElement) => {
    field.focus();
    const { x, y } = field.getBoundingClientRect();
    return document.activeElement === field || document.elementFromPoint(x + 9, y + 9) === field;
  });
  expect(reached).toBe(false);
  await expect(main(page)).toHaveText(voice.handOver);
  await main(page).click();
  await gone(page);
  await expect(page.getByRole('textbox', { name: "What's on your mind?" })).toBeFocused();
});

test('goes with the arrow keys, asks on Esc, and goes back to the step', async ({ page }) => {
  await planning(page);
  await page.keyboard.press('ArrowRight');
  await at(page, 'inbox-process');
  await expect(tip(page)).toContainText('3 of 7');
  await page.keyboard.press('ArrowLeft');
  await at(page, 'week-steps');
  await expect(tip(page)).toHaveCSS('outline-style', 'none');
  await page.keyboard.press('Escape');
  await at(page, 'skip');
  await expect(page.getByRole('group', { name: 'Are you sure?' })).toBeFocused();
  await page.keyboard.press('Escape');
  await at(page, 'week-steps');
  await page.keyboard.press('Enter');
  await at(page, 'inbox-process');
});

test("a press on what's lit, at a page's last step, closes the card and does what it would have done", async ({ page }) => {
  await planning(page);
  await main(page).click();
  await at(page, 'inbox-process');
  const { x, y, width, height } = (await page.locator('[data-tour="inbox-process"]').boundingBox())!;
  await page.mouse.click(x + width / 2, y + height / 2);
  await expect(page.getByRole('dialog', { name: 'Process Inbox' })).toBeVisible();
  await at(page, 'process-time');
});

test('a second tap in the place of Skip tutorial leaves the question up', async ({ page }) => {
  await planning(page);
  await skip(page).dblclick();
  await at(page, 'skip');
  await page.waitForTimeout(400);
  await tip(page).getByRole('button', { name: 'Skip it' }).click();
  await gone(page);
});

test('lights the time with the button that takes it, covers neither, and that button does its job', async ({ page }) => {
  await planning(page);
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await page.evaluate(() => {
    localStorage.setItem('multiscale.tour.first-week', JSON.stringify({ here: true, pages: ['hours', 'mind', 'inbox', 'process', 'kinds', 'soon', 'pick', 'room'] }));
    localStorage.setItem('multiscale.planning.step.2026-11-02', '2');
  });
  await seed(page, [
    { type: 'task', id: 'left', fields: { kind: 'one_off', title: 'Fix the bathroom light', estimate_min: 45 } },
    { type: 'week_pick', id: 'pick:2026-11-02:left', fields: { week_start: '2026-11-02', task_id: 'left', minutes: 45 } },
  ]);
  await page.waitForTimeout(600);
  await page.goto('/');
  await page.getByRole('button', { name: 'Start planning' }).first().click();
  await at(page, 'schedule-block');
  await main(page).click();
  // Without a time first, by its one button.
  await at(page, 'schedule-other');
  await page.waitForTimeout(500);
  const [around, leave] = await Promise.all([page.locator('.tour-light'), page.getByRole('button', { name: 'Leave unscheduled' })].map(async (l) => (await l.boundingBox())!));
  expect(around!.width - leave!.width).toBeLessThan(16);
  expect(around!.height - leave!.height).toBeLessThan(16);
  await main(page).click();
  await at(page, 'schedule-remove');
  await main(page).click();
  await at(page, 'schedule-place');
  await page.waitForTimeout(500);
  const [light, words, time, button] = await Promise.all(['.tour-light', '.tour-tip', '[data-tour="schedule-time"]', '[data-tour="schedule-place"]'].map(async (find) => (await page.locator(find).first().boundingBox())!));
  for (const part of [time!, button!]) {
    expect(part.y).toBeGreaterThanOrEqual(light!.y);
    expect(part.y + part.height).toBeLessThanOrEqual(light!.y + light!.height);
  }
  expect(words!.y >= light!.y + light!.height || words!.y + words!.height <= light!.y).toBe(true);
  // It's the page's last step, so the press is the real one.
  await page.mouse.click(button!.x + button!.width / 2, button!.y + button!.height / 2);
  await gone(page);
  await expect(page.getByText('1 of 1 placed')).toBeVisible();
});

test('each page shows its steps once, and Skip, once sure, ends that tutorial and no other', async ({ page }) => {
  await planning(page);
  await skip(page).click();
  await page.waitForTimeout(400);
  await tip(page).getByRole('button', { name: 'Skip it' }).click();
  await gone(page);
  await page.getByRole('button', { name: 'Process 1 item' }).click();
  await expect(page.getByRole('dialog', { name: 'Process Inbox' })).toBeVisible();
  await page.waitForTimeout(1200);
  await gone(page);
  const kept = await page.evaluate(() => Object.entries(localStorage).filter(([k]) => /tour\.(first|around)/.test(k)));
  expect(kept.map(([key, said]) => [key, JSON.parse(said as string)])).toEqual([['multiscale.tour.first-week', { here: true, pages: ['hours', 'mind'], over: 'skipped' }]]);
});

test('takes the person round the app by itself once a week is planned, and ends on Today', async ({ page }) => {
  await page.clock.setFixedTime(NOW);
  await page.goto('/');
  await page.evaluate(() => localStorage.setItem('multiscale.tour.first-week', JSON.stringify({ here: true, pages: [], over: 'skipped' })));
  await seed(page, [
    { type: 'settings', id: 'settings', fields: { setup_done_at: '2026-01-01T00:00:00.000Z' } },
    { type: 'week_plan', id: 'week:2026-11-02', fields: { week_start: '2026-11-02', finished_at: '2026-11-02T14:00:00.000Z' } },
    { type: 'task', id: 't1', fields: { kind: 'one_off', title: 'Book the boiler service', estimate_min: 30 } },
  ]);
  const seen: string[] = [];
  await expect(tip(page)).toBeVisible();
  for (let i = 0; i < 6; i++) {
    await expect(tip(page)).not.toHaveAttribute('data-step', seen.at(-1) ?? 'none');
    seen.push((await tip(page).getAttribute('data-step'))!);
    if (seen.at(-1) === 'more-search') break;
    await main(page).click();
  }
  // Nothing is on now, so that step is passed over.
  expect(seen).toEqual(['capture', 'inbox-list', 'plan-cards', 'oneoffs-list', 'more-search']);
  await expect(tip(page)).toContainText('5 of 5');
  await expect(main(page)).toHaveText(voice.finish);
  // There's nothing left to skip, so Escape is done too.
  await expect(tip(page).getByRole('button')).toHaveText([voice.back, voice.finish]);
  await page.keyboard.press('Escape');
  await gone(page);
  await expect(page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'Today' })).toHaveAttribute('aria-current', 'page');
});

test("doesn't take the person round the app while their first week is still being planned", async ({ page }) => {
  await planning(page);
  for (let i = 0; i < 2; i++) {
    await main(page).click();
    await page.waitForTimeout(400);
  }
  await gone(page);
  await page.getByRole('button', { name: 'Save and exit' }).click();
  // Started from Today and left with the app closed, it has a time that's under way, and no card that asks to start.
  await page.getByRole('button', { name: 'Start planning' }).first().click();
  await expect(page.getByRole('button', { name: 'Process 1 item' })).toBeVisible();
  await page.waitForTimeout(600);
  await page.goto('/');
  await expect(page.getByRole('navigation', { name: 'Main' })).toBeVisible();
  await page.waitForTimeout(1200);
  await gone(page);
});

test('hands over to what it lit last, and one press of Enter is one step however long it is held', async ({ page }) => {
  await planning(page);
  await page.keyboard.down('Enter');
  for (let i = 0; i < 12; i++) await page.keyboard.down('Enter');
  await page.keyboard.up('Enter');
  await page.waitForTimeout(600);
  await at(page, 'inbox-process');
  // On the question, it's the answer that keeps everything.
  await page.keyboard.press('Escape');
  await at(page, 'skip');
  await page.keyboard.press('Enter');
  await at(page, 'inbox-process');
  await page.keyboard.press('Enter');
  await gone(page);
  await expect(page.getByRole('button', { name: 'Process 1 item' })).toBeFocused();
});

test('draws no focus ring where it hands over after a press by hand, till a key is pressed', async ({ page }) => {
  await planning(page);
  await main(page).click();
  await at(page, 'inbox-process');
  await main(page).click();
  await gone(page);
  await page.waitForTimeout(200);
  const process = page.getByRole('button', { name: 'Process 1 item' });
  await expect(process).toBeFocused();
  await expect(process).toHaveCSS('outline-style', 'none');
  await page.keyboard.press('Shift');
  expect(await process.evaluate((el) => el.style.outline)).toBe('');
});

test('is never shown to somebody who set up before there was a tour, till they ask for it', async ({ page }) => {
  await page.clock.setFixedTime(NOW);
  await page.goto('/');
  await seed(page, [
    { type: 'settings', id: 'settings', fields: { setup_done_at: '2026-01-01T00:00:00.000Z' } },
    { type: 'task', id: 't1', fields: { kind: 'inbox', title: 'Book the boiler service' } },
  ]);
  await page.getByRole('button', { name: 'Start planning' }).first().click();
  await expect(page.getByRole('button', { name: 'Process 1 item' })).toBeVisible();
  await page.waitForTimeout(800);
  await gone(page);
  // Its code isn't loaded either.
  expect(await page.evaluate(() => performance.getEntriesByType('resource').filter((r) => /TourHost/.test(r.name)).length)).toBe(0);
});

for (const scheme of ['light', 'dark'] as const) {
  test(`breaks no WCAG A or AA rule axe knows, in ${scheme}`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme });
    await mind(page);
    await page.waitForFunction(() => document.getAnimations().every((a) => a.playState === 'finished'));
    // The Mac app can't open the page of its own that axe finishes in (a11y.spec.ts).
    const check = async () => (await new AxeBuilder({ page }).include('.tour').withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).setLegacyMode(onMac).analyze()).violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.html)}`);
    expect(await check()).toEqual([]);
    await skip(page).click();
    await at(page, 'skip');
    await page.waitForTimeout(400);
    expect(await check()).toEqual([]);
  });
}

/** How far apart two colors are, each painted over the ones before it, as the page has them in the tour. */
const contrast = (page: Page, a: string[], b: string[]) =>
  page.evaluate(([a, b]) => {
    const canvas = new OffscreenCanvas(1, 1).getContext('2d')!;
    const probe = document.querySelector('.tour')!.appendChild(document.createElement('i'));
    const light = (layers: string[]) => {
      for (const layer of layers) {
        probe.style.color = layer;
        canvas.fillStyle = getComputedStyle(probe).color;
        canvas.fillRect(0, 0, 1, 1);
      }
      const [r, g, b] = [...canvas.getImageData(0, 0, 1, 1).data].map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
      return 0.2126 * r! + 0.7152 * g! + 0.0722 * b! + 0.05;
    };
    const both = [light(a!), light(b!)];
    probe.remove();
    return Math.max(...both) / Math.min(...both);
  }, [a, b] as const);

test("the light's edge, and the card's rings, stand out on both of their sides in every set of colors", async ({ page }) => {
  await mind(page);
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    for (const colors of ['brown', 'orange', 'blue']) {
      await page.evaluate((set) => void (document.documentElement.dataset.colors = set), colors);
      const sides = { 'the gap inside it': ['var(--raised)'], 'the page dimmed': ['var(--ground)', 'var(--scrim)'], 'a card dimmed': ['var(--raised)', 'var(--scrim)'] };
      for (const [name, side] of Object.entries(sides)) expect(await contrast(page, ['var(--tour-edge)'], side), `${colors} ${scheme}: the edge by ${name}`).toBeGreaterThanOrEqual(3);
      expect(await contrast(page, ['var(--focus)'], ['var(--raised)']), `${colors} ${scheme}: focus on the card`).toBeGreaterThanOrEqual(3);
      expect(await contrast(page, ['var(--accent)'], ['var(--raised)']), `${colors} ${scheme}: how far along it is`).toBeGreaterThanOrEqual(3);
    }
  }
});

test('at the largest text its buttons stay on screen, and its words scroll', async ({ page }, info) => {
  test.skip(info.project.name === 'desktop', "The phone's text size");
  await planning(page);
  await page.addStyleTag({ content: `[data-layout='phone'] { --pt: calc(53px / 17) !important; }` });
  for (const id of ['week-steps', 'inbox-process']) {
    await at(page, id);
    await page.waitForTimeout(500);
    const box = (await tip(page).boundingBox())!;
    const { width, height } = page.viewportSize()!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(width);
    expect(box.y).toBeGreaterThanOrEqual(0);
    expect(box.y + box.height).toBeLessThanOrEqual(height);
    for (const button of await tip(page).getByRole('button').all()) {
      const b = (await button.boundingBox())!;
      expect(b.y + b.height).toBeLessThanOrEqual(box.y + box.height);
      expect(b.x + b.width).toBeLessThanOrEqual(box.x + box.width);
    }
    await main(page).click();
  }
});

test('with reduced motion nothing slides or glides', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await planning(page);
  // Read out, and gone on from with Enter, from its first step.
  await expect(tip(page)).toBeFocused();
  await page.waitForTimeout(100);
  // Every place the light is drawn, a frame at a time: where it was and where it goes, and nowhere between.
  await page.evaluate(() => {
    const seen = ((window as unknown as { seen: number[] }).seen = []) as number[];
    const each = () => {
      const y = Math.round(document.querySelector('.tour-light')!.getBoundingClientRect().y);
      if (seen.at(-1) !== y) seen.push(y);
      requestAnimationFrame(each);
    };
    each();
  });
  await main(page).click();
  await at(page, 'inbox-process');
  await page.waitForTimeout(400);
  expect(await page.evaluate(() => (window as unknown as { seen: number[] }).seen)).toHaveLength(2);
});

test('keeps by its component as the window changes size', async ({ page }) => {
  await mind(page);
  const { width, height } = page.viewportSize()!;
  await page.setViewportSize({ width: width - 60, height: height - 200 });
  await expect
    .poll(async () => {
      const [light, field] = await Promise.all([page.locator('.tour-light').boundingBox(), page.locator('[data-tour="mind-add"]').boundingBox()]);
      return Math.abs(light!.x + light!.width / 2 - field!.x - field!.width / 2);
    })
    .toBeLessThan(2);
  const box = (await tip(page).boundingBox())!;
  expect(box.x + box.width).toBeLessThanOrEqual(width - 60);
});

// On a busy machine React's development build runs a new component's effects again only after the step is up, which left
// the light on with no card.
test("still shows its card when React's effects run late", async ({ page }) => {
  await page.addInitScript(() => {
    const post = MessagePort.prototype.postMessage;
    MessagePort.prototype.postMessage = function (...args: unknown[]) {
      setTimeout(() => (post as (...a: unknown[]) => void).apply(this, args), 60);
    };
  });
  await mind(page);
  await page.waitForTimeout(600);
  await at(page, 'mind-add');
});

/** The browser closing the tour's dialog by itself, as Chrome on Android does at a second Back, and telling of the first. */
const closed = (page: Page) => page.evaluate(() => document.querySelector<HTMLDialogElement>('dialog.tour')!.close());
const backed = (page: Page) => page.evaluate(() => void document.querySelector('dialog.tour')!.dispatchEvent(new Event('cancel', { cancelable: true })));

test('closed by the browser, leaves the page to the person, and has its next turn as ever', async ({ page }) => {
  await planning(page);
  await page.waitForTimeout(400);
  await closed(page);
  await gone(page);
  await page.waitForTimeout(800);
  await gone(page);
  await page.getByRole('button', { name: 'Process 1 item' }).click();
  await at(page, 'process-time');
});

test('a message it comes over has its time once it has gone', async ({ page }) => {
  test.setTimeout(60_000);
  await planning(page);
  await page.waitForTimeout(400);
  await closed(page);
  await page.getByRole('button', { name: 'Process 1 item' }).click();
  await at(page, 'process-time');
  await page.waitForTimeout(400);
  await closed(page);
  await gone(page);
  // The last there was, so Process closes on Pick, where the tutorial goes on.
  await page.getByRole('button', { name: /^Mark done/ }).first().click();
  await at(page, 'pick-list');
  const toast = page.locator('.toast');
  // Longer than it's ever up, with a press on the card, which isn't one to put it away.
  await page.waitForTimeout(6500);
  await tip(page).getByRole('heading').click();
  await expect(toast).toHaveCount(1);
  await page.keyboard.press('Enter');
  await gone(page);
  await expect(toast).toBeVisible();
  // Under the mouse it's held as well.
  await page.mouse.move(2, 2);
  await expect(toast).toHaveCount(0, { timeout: 9000 });
});

test("asks at Back as at Escape, goes on at the next, and is over if it's closed as it asks", async ({ page }) => {
  await planning(page);
  await page.waitForTimeout(400);
  await backed(page);
  await at(page, 'skip');
  await backed(page);
  await at(page, 'week-steps');
  await backed(page);
  await at(page, 'skip');
  await closed(page);
  await gone(page);
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('multiscale.tour.first-week')!).over)).toBe('skipped');
  await page.getByRole('button', { name: 'Process 1 item' }).click();
  await page.waitForTimeout(800);
  await gone(page);
});

test("the browser's Back asks as Escape does, goes on at the next, and is only the app's own once it has gone", async ({ page }) => {
  test.skip(onMac, 'The Mac app has no browser around it');
  await planning(page);
  await page.waitForTimeout(400);
  await page.goBack();
  await at(page, 'skip');
  await page.goBack();
  await at(page, 'week-steps');
  await main(page).click();
  await at(page, 'inbox-process');
  await page.waitForTimeout(400);
  await page.goBack();
  await at(page, 'skip');
  await page.waitForTimeout(400);
  await tip(page).getByRole('button', { name: 'Skip it' }).click();
  await gone(page);
  // What's open over the page after it is closed as ever, and the page stays.
  await page.getByRole('button', { name: 'Process 1 item' }).click();
  await expect(page.getByRole('dialog', { name: 'Process Inbox' })).toBeVisible();
  await page.goBack();
  await expect(page.getByRole('dialog', { name: 'Process Inbox' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Process 1 item' })).toBeVisible();
});

test("in setup, the browser's Back asks while a step is up, then goes back a page, with what was typed still there", async ({ page }) => {
  test.skip(onMac, 'The Mac app has no browser around it');
  await mind(page);
  await page.waitForTimeout(400);
  await page.goBack();
  await at(page, 'skip');
  await page.waitForTimeout(400);
  await tip(page).getByRole('button', { name: 'Skip it' }).click();
  await gone(page);
  await page.keyboard.type('Book the boiler service');
  await page.keyboard.press('Enter');
  await page.goBack();
  await expect(page.getByRole('heading', { name: 'Calendar and hours' })).toBeVisible();
  await page.goBack();
  await expect(page.getByRole('heading', { name: 'Welcome' })).toBeVisible();
  await page.getByRole('button', { name: 'Skip', exact: true }).click();
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page.getByText('Book the boiler service', { exact: true })).toBeVisible();
  // The app after it has its own history to go back in.
  await page.getByRole('button', { name: 'Set up goals myself' }).click();
  const nav = page.getByRole('navigation', { name: 'Main' });
  await expect(nav.getByRole('button', { name: 'Plan', exact: true })).toHaveAttribute('aria-current', 'page');
  await expect.poll(() => page.evaluate(() => (history.state as { navDepth?: number } | null)?.navDepth ?? 0)).toBe(0);
});

/** Process open on two things, with the tutorial at where the first goes. */
async function processing(page: Page, others = false, first: Record<string, unknown> = {}) {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.clock.setFixedTime(NOW);
  await page.goto('/');
  await seed(page, [
    { type: 'settings', id: 'settings', fields: { setup_done_at: '2026-01-01T00:00:00.000Z' } },
    { type: 'task', id: 't1', fields: { kind: 'inbox', title: 'Choose a paint color', ...first } },
    { type: 'task', id: 't2', fields: { kind: 'inbox', title: 'Call the plumber' } },
  ]);
  await page.evaluate((skipped) => {
    localStorage.setItem('multiscale.tour.first-week', JSON.stringify({ here: true, pages: ['hours', 'mind', 'inbox'] }));
    for (const id of skipped) localStorage.setItem(`multiscale.tour.${id}`, JSON.stringify({ pages: [], over: 'skipped' }));
  }, others ? ['around', 'first-stretch'] : ['around']);
  await page.waitForTimeout(600);
  await page.goto('/');
  await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: /^Inbox/ }).click();
  await page.getByRole('button', { name: 'Process 2 items' }).click();
  await at(page, 'process-time');
  await main(page).click();
  await at(page, 'process-where');
}
/** Closes the menu with nothing chosen. */
async function shut(page: Page) {
  await page.keyboard.press('Escape');
  if (await page.getByRole('option').first().isVisible()) await page.keyboard.press('Escape');
  await expect(page.getByRole('option')).toHaveCount(0);
}

test('comes back once to a menu closed with nothing chosen, then leaves that item alone', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  await processing(page);
  await main(page).click();
  await at(page, 'process-kinds');
  await shut(page);
  await at(page, 'process-where');
  await main(page).click();
  await at(page, 'process-kinds');
  await shut(page);
  await page.waitForTimeout(900);
  await gone(page);
  // The rest of the card is there to use, and so is the menu, with only its own words.
  const where = page.getByRole(phone ? 'button' : 'combobox', { name: /Where it goes/ }).first();
  await where.click();
  await expect(page.getByRole('option').first()).toBeVisible();
  await page.waitForTimeout(600);
  await gone(page);
  await expect(page.locator('.pktold')).toHaveCount(0);
  await shut(page);
  await page.getByRole('button', { name: /^Mark done/ }).first().click();
  // The next has its own turn, once its menu is opened.
  await expect(page.getByRole('heading', { name: 'Call the plumber' })).toBeVisible();
  await page.waitForTimeout(900);
  await gone(page);
  await where.click();
  await at(page, 'process-kinds');
  await page.getByRole('option', { name: /^One offs/ }).click();
  await at(page, 'process-week');
});

test("doesn't wait for the week's buttons on something that has a day, and points them out on the next that has none", async ({ page }) => {
  await processing(page, false, { schedule: { type: 'once', from: '2026-11-03', to: '2026-11-03' }, next_due: '2026-11-03' });
  await expect(page.locator('[data-tour="process-week"]')).toHaveCount(0);
  await main(page).click();
  await at(page, 'process-kinds');
  await page.getByRole('option', { name: /^One offs/ }).click();
  await gone(page);
  await page.waitForTimeout(900);
  await gone(page);
  await page.locator('.pxgo').click();
  await expect(page.getByRole('heading', { name: 'Call the plumber' })).toBeVisible();
  await at(page, 'process-week');
});

test("takes its words off the menu's rows as it goes, the last tutorial there is", async ({ page }, info) => {
  await processing(page, true);
  await main(page).click();
  await at(page, 'process-kinds');
  await expect(page.locator('.pktold').first()).toBeVisible();
  await tip(page).locator('.tour-other').click();
  await at(page, 'skip');
  await page.waitForTimeout(400);
  await tip(page).getByRole('button', { name: 'Skip it' }).click();
  await gone(page);
  await page.getByRole(info.project.name === 'phone' ? 'button' : 'combobox', { name: /Where it goes/ }).first().click();
  await expect(page.getByRole('option').first()).toBeVisible();
  await expect(page.locator('.pktold')).toHaveCount(0);
});

test('is measured a few times a second once all is still, and keeps by its component as the page moves', async ({ page }) => {
  await planning(page);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.waitForTimeout(1200);
  const looks = () =>
    page.evaluate(async () => {
      let n = 0;
      const was = Element.prototype.getBoundingClientRect;
      Element.prototype.getBoundingClientRect = function () {
        if ((this as HTMLElement).dataset?.tour === 'week-steps') n++;
        return was.call(this);
      };
      await new Promise((done) => setTimeout(done, 1000));
      Element.prototype.getBoundingClientRect = was;
      return n;
    });
  // Each look asks where it is a few times over. At every frame that's hundreds.
  expect(await looks()).toBeLessThan(60);
  const [light, steps] = [page.locator('.tour-light'), page.locator('[data-tour="week-steps"]').first()];
  const gap = async () => (await steps.boundingBox())!.y - (await light.boundingBox())!.y;
  const was = await gap();
  await steps.evaluate((el) => void (el.style.marginTop = '40px'));
  await page.waitForTimeout(150);
  expect(Math.abs((await gap()) - was)).toBeLessThanOrEqual(1);
});
