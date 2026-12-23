// The time sliders reach every five minutes to 16h, though five minutes past 2h is far less than a pixel of the track: a
// quick drag goes stop to stop, a slow one in fives, and so do the arrow keys. At desktop and phone size, by the mouse, on
// a clock the test moves, which the drag's speed is read from; the iPhone test drags with a finger.

import { expect, test } from './platform';
import type { Locator, Page } from '@playwright/test';
import { placeOf } from '../src/ui/components/estimateDrag';
import { EST_STEPS } from '../src/ui/components/estimateSteps';
import { go, openSeeded } from './seed';

test.use({ timezoneId: 'America/Chicago' });

const NOW = new Date('2026-11-02T20:00:00Z'); // Monday 2pm

async function openSlider(page: Page) {
  await page.clock.install({ time: NOW });
  await openSeeded(page, [
    { type: 'objective', id: 'g1', fields: { title: 'Write the quarterly report', state: 'active' } },
    { type: 'project', id: 'p1', fields: { objective_id: 'g1', title: 'Report', state: 'active', start: '2026-10-01', end: '2026-12-15' } },
    { type: 'task', id: 't1', fields: { kind: 'project', project_id: 'p1', title: 'Draft the summary', estimate_min: 300 } },
  ]);
  await go(page, 'Goals');
  await page.getByRole('button', { name: /^Write the quarterly report/ }).click();
  await page.getByRole('button', { name: /^Report/ }).click();
  await page.getByRole('button', { name: /^Edit task Draft the summary/ }).click();
  const popup = page.locator('.sheet.taskpop[aria-label="Draft the summary"]');
  await popup.evaluate((e) => Promise.all(e.getAnimations({ subtree: true }).map((a) => a.finished)));
  return popup.getByRole('slider', { name: 'Time estimate' });
}

/** The slider's track on the screen: where a time's thumb is centred, and how far a slow finger goes for five minutes. */
async function track(slider: Locator) {
  const box = (await slider.boundingBox())!;
  const stopPx = (box.width - 24) / (EST_STEPS.length - 1);
  return { fivePx: Math.max(stopPx, 8), y: box.y + box.height / 2, xOf: (minutes: number) => box.x + 12 + placeOf(minutes) * stopPx };
}

test('past 2h a slow drag goes in fives, a quick one stop to stop, and the time is kept', async ({ page }, info) => {
  const slider = await openSlider(page);
  await slider.scrollIntoViewIfNeeded();
  const { fivePx, y, xOf } = await track(slider);
  const reads = () => slider.getAttribute('aria-valuetext');
  // The clock stands still but for what each slow step takes, so a busy machine can't slow a quick drag.
  await page.clock.pauseAt(NOW.getTime() + 60_000);

  // The thumb taken hold of at 5h and moved right at 40 pixels a second.
  const seen: (string | null)[] = [];
  await page.mouse.move(xOf(300), y);
  await page.mouse.down();
  for (let px = 1; px <= Math.ceil(4 * fivePx); px++) {
    await page.clock.runFor(25);
    await page.mouse.move(xOf(300) + px, y);
    seen.push(await reads());
  }
  await expect(slider).toHaveAttribute('aria-valuetext', '5h 20m');
  expect([...new Set(seen)]).toEqual(['5h', '5h 5m', '5h 10m', '5h 15m', '5h 20m']);
  await page.screenshot({ path: info.outputPath('slider-slow.png') });
  // Quick again, the thumb is under the finger: down to 1h, up to 6h, and down to 45m, a time as easy to hit as ever.
  for (const [to, said] of [[60, '1h'], [360, '6h'], [45, '45m']] as const) {
    await page.mouse.move(xOf(to), y, { steps: 12 });
    await expect(slider).toHaveAttribute('aria-valuetext', said);
  }
  // Up to 3h, then after a rest slowly back five minutes.
  await page.mouse.move(xOf(180), y, { steps: 12 });
  await page.clock.runFor(500);
  for (let px = 1; px <= Math.ceil(fivePx); px++) {
    await page.clock.runFor(25);
    await page.mouse.move(xOf(180) - px, y);
  }
  await expect(slider).toHaveAttribute('aria-valuetext', '2h 55m');
  await page.mouse.up();
  await page.clock.resume();
  await expect(slider).toHaveAttribute('aria-valuetext', '2h 55m');

  const popup = page.locator('.sheet.taskpop[aria-label="Draft the summary"]');
  await popup.getByRole('button', { name: 'Save' }).click();
  await expect(popup).toHaveCount(0);
  await expect(page.getByRole('button', { name: /^Edit task Draft the summary, 2h 55m/ })).toBeVisible();
});

test('the arrow keys move a time slider by five minutes past 2h, and Page Up and Page Down by half an hour', async ({ page }) => {
  const slider = await openSlider(page);
  await slider.focus();
  for (const [key, said] of [['ArrowRight', '5h 5m'], ['ArrowUp', '5h 10m'], ['ArrowLeft', '5h 5m'], ['ArrowDown', '5h'], ['ArrowLeft', '4h 55m'], ['PageUp', '5h 25m'], ['PageDown', '4h 55m'], ['End', '16h'], ['ArrowLeft', '15h 55m'], ['Home', 'No estimate']] as const) {
    await page.keyboard.press(key);
    await expect(slider).toHaveAttribute('aria-valuetext', said);
  }
});
