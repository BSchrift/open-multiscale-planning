import { expect, test } from './platform';
import type { Locator, Page } from '@playwright/test';
import { processTo } from './journeys/journey';
import { expectOnTop, openSeeded, pane, startPlanningOnToday, textSize } from './seed';
import type { Seed } from './seed';

// A toast never covers a bar docked at the foot of the screen: Process's buttons, or a flow's bottom bar with Continue
// and +. It sits above whichever bar is in view, at its height at any text size. And Inbox clear, the green check as
// Process closes, holds only a moment, a tap on it puts it away at once, and either way it fades quickly. And a toast fades
// in, and out where it was however it goes, by a copy (.toastgone) that nothing presses, focuses or reads.

test.use({ timezoneId: 'America/Chicago' });

const NOW = new Date('2026-11-02T20:00:00Z'); // Monday 2pm in Chicago, this week not yet planned.

const records: Seed[] = [
  { type: 'project', id: 'p', fields: { title: 'Write the report', state: 'active', start: '2026-10-01', end: '2026-12-31' } },
  { type: 'task', id: 't1', fields: { kind: 'project', project_id: 'p', title: 'Write chapter one', estimate_min: 120 } },
  { type: 'task', id: 't2', fields: { kind: 'project', project_id: 'p', title: 'Collect the sources', estimate_min: 60 } },
  { type: 'task', fields: { kind: 'inbox', title: 'Date idea: Spanish village classes', order: 1 } },
  { type: 'task', fields: { kind: 'inbox', title: 'Fix the gate', order: 2 } },
  { type: 'task', fields: { kind: 'inbox', title: 'Buy stamps', order: 3 } },
];

const card = (page: Page) => page.getByRole('dialog', { name: 'Process Inbox' });
const toast = (page: Page) => page.locator('.toast');

/** The toast is all on screen and wholly above the bar, never over any of it. */
async function expectAbove(page: Page, bar: Locator) {
  await expect(toast(page)).toBeInViewport({ ratio: 1 });
  const t = (await toast(page).boundingBox())!;
  const b = (await bar.boundingBox())!;
  expect(t.y + t.height).toBeLessThanOrEqual(b.y);
}

/** The toast comes to sit just above the bar, by the next frame or so. */
const expectFollows = (page: Page, bar: Locator) =>
  expect
    .poll(async () => {
      const [t, b] = [(await toast(page).boundingBox())!, (await bar.boundingBox())!];
      return Math.round(b.y - (t.y + t.height));
    })
    .toBe(8);

test('phone: a toast sits above Process\'s buttons, from the Inbox or from planning, at any text size', async ({ page }, info) => {
  test.skip(info.project.name !== 'phone', "The thumb bar is the phone's.");
  await page.clock.install({ time: NOW });
  await openSeeded(page, records);
  const thumb = card(page).locator('.pxthumb');

  // Opened from planning, whose own bottom bar waits under Process.
  await startPlanningOnToday(page);
  await page.getByRole('button', { name: 'Process 3 items' }).click();
  await processTo(page, true, 'One offs');
  await expect(toast(page)).toContainText('Added Date idea: Spanish village classes to One offs.');
  await expectAbove(page, thumb);
  await page.screenshot({ path: info.outputPath('process-from-planning-toast.png') });
  await card(page).getByRole('button', { name: 'Skip' }).click();
  await expect(toast(page)).toContainText('Skipped Fix the gate.');
  await expectAbove(page, thumb);
  await card(page).getByRole('button', { name: /^Back to planning|^Exit$/ }).click();
  await expect(card(page)).toHaveCount(0);

  // At larger text the bar is taller, and so is the toast.
  for (const body of [28, 53]) {
    await textSize(page, body);
    await page.getByRole('button', { name: /^Process \d items?$/ }).click();
    await card(page).getByRole('button', { name: 'Skip' }).click();
    await expect(toast(page)).toContainText(/^Skipped/);
    await expectAbove(page, thumb);
    await page.screenshot({ path: info.outputPath(`process-toast-${body}.png`) });
    // At the largest, Process scrolls whole: up at Exit its buttons are off the screen, and the toast is at the foot.
    const exit = card(page).getByRole('button', { name: /^Back to planning|^Exit$/ });
    await exit.scrollIntoViewIfNeeded();
    await expect.poll(async () => (await toast(page).boundingBox())!.y).toBeGreaterThan(100);
    await expectOnTop(exit);
    await exit.click();
    await expect(card(page)).toHaveCount(0);
  }
});

test("phone: Today's toast goes with planning's bottom bar as planning opens slowly: the bar late, then its step, then as it moves and grows", async ({ page }, info) => {
  test.skip(info.project.name !== 'phone', "The bottom bar is the phone's.");
  // Planning's code waits until the test lets it come, as on a slow first load.
  let release!: () => void;
  const coming = new Promise<void>((resolve) => (release = resolve));
  await page.route(/\/screens\/planning\/index\.tsx/, async (route) => {
    await coming;
    await route.continue();
  });
  await page.clock.install({ time: NOW });
  await openSeeded(page, records);
  // From the keys, so the toast stays until the next action however long this takes.
  await page.getByRole('button', { name: /Start planning/ }).first().focus();
  await page.keyboard.press('Enter');
  await expect(toast(page)).toContainText('Planning until ');
  const bar = page.locator('.flowbot');
  await expect(bar).toHaveCount(0);
  // Where its top is, frame by frame from here, so a moment up over the steps isn't missed.
  await page.evaluate(() => {
    const tops: number[] = [];
    Object.assign(window, { tops });
    const look = () => {
      const top = document.querySelector('.toast')?.getBoundingClientRect().top;
      if (top !== undefined) tops.push(top);
      requestAnimationFrame(look);
    };
    look();
  });
  // The step's rows are held back too, as while it reads its week.
  const held = await page.addStyleTag({ content: '.pflow .scroll { display: none !important; }' });
  release();
  await expect(bar).toBeVisible();
  const foot = async () => {
    const b = (await bar.boundingBox())!;
    return b.y + b.height;
  };
  const { height } = page.viewportSize()!;
  expect(await foot()).toBe(height);
  await expectFollows(page, bar);
  await held.evaluate((el) => (el as Element).remove());
  await expect(page.getByRole('button', { name: 'Process 3 items' })).toBeVisible();
  expect(await foot()).toBe(height);
  await expectFollows(page, bar);
  expect(Math.min(...(await page.evaluate(() => (window as unknown as { tops: number[] }).tops)))).toBeGreaterThan(height / 2);
  // Moved, then grown, with nothing on the page coming or going.
  await page.addStyleTag({ content: '.flowbot { margin-bottom: 200px; }' });
  await expect.poll(foot).toBe(height - 200);
  await expectFollows(page, bar);
  await page.addStyleTag({ content: '.flowbot { padding-top: 90px !important; }' });
  await expectFollows(page, bar);
});

test("phone: a toast sits above planning's bottom bar at any text size", async ({ page }, info) => {
  test.skip(info.project.name !== 'phone', "The bottom bar is the phone's.");
  await page.clock.install({ time: NOW });
  await openSeeded(page, records);
  await startPlanningOnToday(page);
  const bar = page.locator('.flowbot');
  await page.getByRole('button', { name: 'Continue to picking tasks' }).click();
  for (const body of [17, 28, 53]) {
    if (body !== 17) await textSize(page, body);
    await page.getByRole('checkbox', { name: 'Mark done: Collect the sources' }).click();
    await expect(toast(page)).toContainText('Collect the sources done.');
    await expectAbove(page, bar);
    await page.screenshot({ path: info.outputPath(`pick-toast-${body}.png`) });
    await toast(page).getByRole('button', { name: 'Undo' }).click();
    await expect(toast(page)).toHaveCount(0);
  }
});

test("desktop: a toast in Process sits clear of the card's buttons", async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'The phone has its own test above.');
  await page.clock.install({ time: NOW });
  await openSeeded(page, records);
  await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'Inbox' }).click();
  await pane(page, 'Inbox').getByRole('button', { name: 'Process 3 items' }).click();
  await processTo(page, false, 'One offs');
  await expect(toast(page)).toContainText('Added Date idea: Spanish village classes to One offs.');
  await expect(toast(page)).toBeInViewport({ ratio: 1 });
  const t = (await toast(page).boundingBox())!;
  for (const name of ['Skip', 'Mark done', 'More for Fix the gate']) {
    const b = (await card(page).getByRole('button', { name, exact: true }).boundingBox())!;
    expect(t.y >= b.y + b.height || t.y + t.height <= b.y || t.x >= b.x + b.width || t.x + t.width <= b.x).toBe(true);
  }
  await page.screenshot({ path: info.outputPath('process-toast-desktop.png') });
});

declare global {
  interface Window {
    /** Each toast that faded out since the page opened, as its copy was put in. */
    faded: { words: string; box: number[]; ms: number; apart: boolean }[];
    /** Where the toast on screen last was, as each frame was drawn. */
    toastAt: number[];
  }
}

test('a toast fades in, and quickly out where it was however it goes, while the page under it is free at once', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  await page.addInitScript(() => {
    window.faded = [];
    window.toastAt = [];
    const at = (el: Element) => {
      const r = el.getBoundingClientRect();
      return [r.left, r.top, r.width, r.height].map(Math.round);
    };
    const look = () => {
      const el = document.querySelector('.toast');
      if (el) window.toastAt = at(el);
      requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
    new MutationObserver((changes) => {
      for (const el of changes.flatMap((c) => [...c.addedNodes])) {
        if (!(el instanceof HTMLElement) || !el.classList.contains('toastgone')) continue;
        const fade = el.getAnimations()[0];
        window.faded.push({
          words: el.querySelector('span')!.textContent!,
          box: at(el),
          ms: Number(fade?.effect?.getTiming().duration ?? 0),
          apart: el.inert && el.getAttribute('aria-hidden') === 'true' && getComputedStyle(el).pointerEvents === 'none' && !el.closest('[role=status], [aria-live]'),
        });
      }
    }).observe(document, { childList: true, subtree: true });
  });
  await page.clock.install({ time: NOW });
  const names = ['Return the drill', 'Tidy the shed', 'Buy stamps', 'Fix the gate', 'Wash the car', 'Water the plants', 'Call the bank'];
  await openSeeded(page, names.map((title, i): Seed => ({ type: 'task', id: `o${i}`, fields: { kind: 'one_off', title, schedule: { type: 'once' } } })));
  const main = page.getByRole('navigation', { name: 'Main' });
  if (phone) await main.getByRole('button', { name: 'More' }).click();
  await (phone ? pane(page, 'More') : main).getByRole('button', { name: /^One offs/ }).click();
  const tick = (title: string) => pane(page, 'One offs').getByRole('checkbox', { name: `${title} done` }).click();
  /** What the last toast to go was, and the one before it if two did; none is left on screen once each has faded. */
  const faded = async (words: string) => {
    await expect.poll(() => page.evaluate(() => window.faded.at(-1)?.words)).toBe(words);
    const last = await page.evaluate(() => window.faded.at(-1)!);
    expect(last).toMatchObject({ ms: 200, apart: true });
    await expect(page.locator('.toastgone')).toHaveCount(0);
    return last;
  };
  /** Where the toast on screen is, to check what fades is there too: its width is rounded up, so its words never wrap. */
  const where = () => page.evaluate(() => window.toastAt);
  const inPlace = (box: number[], was: number[]) => {
    for (const [i, n] of box.entries()) expect(Math.abs(n - was[i]!), `${box} against ${was}`).toBeLessThanOrEqual(1);
  };

  // In, by the same fade: held at its start it can't be seen, and its Undo can already be pressed.
  await tick('Return the drill');
  await expect(toast(page)).toContainText('Marked Return the drill done.');
  expect(await toast(page).evaluate((el) => {
    const [fade] = el.getAnimations();
    if (!fade) return 'over';
    fade.pause();
    fade.currentTime = 0;
    const seen = getComputedStyle(el).opacity;
    fade.finish();
    return seen;
  })).toMatch(/^(0|over)$/);

  // Undo.
  let was = await where();
  await toast(page).getByRole('button', { name: 'Undo' }).click();
  await expect(toast(page)).toHaveCount(0);
  inPlace((await faded('Marked Return the drill done.')).box, was);

  // Its time runs out.
  await tick('Tidy the shed');
  await expect(toast(page)).toContainText('Marked Tidy the shed done.');
  was = await where();
  await page.clock.runFor(6000);
  await expect(toast(page)).toHaveCount(0);
  inPlace((await faded('Marked Tidy the shed done.')).box, was);

  // The next takes its place, at once.
  await tick('Buy stamps');
  await expect(toast(page)).toContainText('Marked Buy stamps done.');
  await tick('Fix the gate');
  await expect(toast(page)).toContainText('Marked Fix the gate done.');
  await faded('Marked Buy stamps done.');

  // A change of screen, by the tap that makes it.
  await main.getByRole('button', { name: 'Today' }).click();
  await expect(toast(page)).toHaveCount(0);
  await faded('Marked Fix the gate done.');

  // Held part way out, a press where Undo was goes to the page under it.
  // On phone More's tab still has One offs open.
  await main.getByRole('button', { name: phone ? 'More' : 'One offs' }).click();
  await tick('Wash the car');
  const undo = (await toast(page).getByRole('button', { name: 'Undo' }).boundingBox())!;
  await page.addStyleTag({ content: '.toastgone { animation-play-state: paused !important; }' });
  await pane(page, 'One offs').getByRole('heading', { name: 'One offs', level: 1 }).click();
  await expect(page.locator('.toastgone')).toHaveCount(1);
  expect(await page.evaluate(([x, y]) => !!document.elementFromPoint(x!, y!)?.closest('.toastgone'), [undo.x + undo.width / 2, undo.y + undo.height / 2])).toBe(false);
  await expect(page.getByRole('button', { name: 'Undo' })).toHaveCount(0);
});

test('with reduced motion a toast is there and gone at once', async ({ page }, info) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.addInitScript(() => {
    new MutationObserver(() => document.querySelector('.toastgone') && document.documentElement.setAttribute('data-faded', '')).observe(document, { childList: true, subtree: true });
  });
  await page.clock.install({ time: NOW });
  await openSeeded(page, [{ type: 'task', id: 'o', fields: { kind: 'one_off', title: 'Buy stamps', schedule: { type: 'once' } } }]);
  const main = page.getByRole('navigation', { name: 'Main' });
  if (info.project.name === 'phone') await main.getByRole('button', { name: 'More' }).click();
  await (info.project.name === 'phone' ? pane(page, 'More') : main).getByRole('button', { name: /^One offs/ }).click();
  await pane(page, 'One offs').getByRole('checkbox', { name: 'Buy stamps done' }).click();
  await toast(page).getByRole('button', { name: 'Undo' }).click();
  await expect(toast(page)).toHaveCount(0);
  await expect(page.locator('html')).not.toHaveAttribute('data-faded');
});

test('Inbox clear holds a moment and fades quickly; a tap on it puts it away at once, presses nothing under it, and keeps focus', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  await page.clock.install({ time: NOW });
  await openSeeded(page, [{ type: 'task', fields: { kind: 'inbox', title: 'Fix the gate' } }]);
  const nav = page.getByRole('navigation', { name: 'Main' });
  const inbox = pane(page, 'Inbox');
  const heading = inbox.getByRole('heading', { name: 'Inbox', level: 1 });
  const check = page.locator('.clearveil');
  /**
   * Adds the last item to One offs with the page's JavaScript clock stopped, then lets it run in small steps until the
   * check shows, so the check goes only as the test lets time pass. CSS's fade plays as it would.
   */
  const addLast = async () => {
    await inbox.getByRole('button', { name: 'Process 1 item' }).click();
    const add = card(page).getByRole('button', { name: 'Add to One offs', exact: true });
    const picker = page.getByRole('combobox', { name: 'Where it goes' });
    if (phone) {
      await card(page).getByRole('button', { name: 'Where it goes: Search projects or One offs', exact: true }).click();
      await page.getByRole('dialog', { name: 'Where it goes' }).getByRole('option', { name: 'One offs' }).click();
    } else {
      await picker.fill('One offs');
      await picker.press('Enter');
    }
    await expect(add).toBeVisible();
    // The page's clock runs on while the time is read and the pause is sent, so the pause is set a second ahead: a
    // busy machine can take longer than a few milliseconds between the two, and a pause in the past throws.
    await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 1000);
    await (phone ? add.click() : picker.press('Enter'));
    await expect.poll(async () => (await page.clock.runFor(10), await check.count())).toBe(1);
    await expect(check).toHaveText('Inbox clear1 item processed');
  };
  await nav.getByRole('button', { name: phone ? 'Inbox, 1 to sort' : 'Inbox' }).click();

  // Left to itself, it starts to fade 1.2 seconds after it shows.
  await addLast();
  await page.clock.runFor(1150);
  await expect(check).not.toHaveClass(/leaving/);
  await page.clock.runFor(50);
  await expect(check).toHaveClass(/leaving/);
  await expect(check).toHaveCSS('opacity', '0');
  await page.clock.runFor(200);
  await expect(check).toHaveCount(0);
  await expect(toast(page)).toContainText('Added Fix the gate to One offs.');
  await page.clock.resume();

  // A tap on it, where Today's tab sits under it, only puts it away, and focus stays on the Inbox's heading.
  await toast(page).getByRole('button', { name: 'Undo' }).click();
  await addLast();
  await expect(heading).toBeFocused();
  const today = (await nav.getByRole('button', { name: /^Today/ }).boundingBox())!;
  if (phone) await page.touchscreen.tap(today.x + today.width / 2, today.y + today.height / 2);
  else await page.mouse.click(today.x + today.width / 2, today.y + today.height / 2);
  await expect(check).toHaveClass(/leaving/);
  await expect(check).toHaveCSS('opacity', '0');
  await page.clock.runFor(200);
  await expect(check).toHaveCount(0);
  await expect(heading).toBeFocused();
  await expect(toast(page)).toContainText('Added Fix the gate to One offs.');
  await page.clock.resume();
});

test('phone: at the largest text a long toast wraps its words and puts Undo under them, all on screen', async ({ page }, info) => {
  test.skip(info.project.name !== 'phone', 'The largest text sizes are the phone app’s.');
  await page.clock.install({ time: NOW });
  await openSeeded(page, [
    ...records,
    { type: 'task', id: 't3', fields: { kind: 'project', project_id: 'p', title: 'Call the bank about the kitchen renovation loan', estimate_min: 30 } },
  ]);
  await startPlanningOnToday(page);
  await page.getByRole('button', { name: 'Continue to picking tasks' }).click();
  await textSize(page, 53);
  await page.getByRole('checkbox', { name: 'Mark done: Call the bank about the kitchen renovation loan' }).click();
  await expect(toast(page)).toContainText('Call the bank about the kitchen renovation loan done.');
  const undo = toast(page).getByRole('button', { name: 'Undo' });
  await expect(undo).toBeInViewport({ ratio: 1 });
  // Nothing runs past the toast's edges: no word is cut, and Undo sits inside it, on a line of its own under the words.
  const box = (await toast(page).boundingBox())!;
  const u = (await undo.boundingBox())!;
  expect(u.x + u.width).toBeLessThanOrEqual(box.x + box.width + 0.5);
  const words = (await toast(page).locator('> span').boundingBox())!;
  expect(u.y).toBeGreaterThanOrEqual(words.y + words.height - 0.5);
  expect(await toast(page).evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  await page.screenshot({ path: info.outputPath('long-toast-53.png') });
  await undo.click();
  await expect(toast(page)).toHaveCount(0);
});
