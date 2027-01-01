// A computer's Text size, from Settings: chosen, kept, and what's measured in px in code still lands where it's let go.
// What fits at each size is in screen-sizes.spec.ts.

import { expect, onMac, test } from './platform';
import type { Locator, Page } from '@playwright/test';
import { openSeeded, pane, screenStill, settled } from './seed';
import type { Seed } from './seed';

test.use({ timezoneId: 'America/Chicago' });
test.beforeEach(({}, info) => test.skip(info.project.name === 'phone', "a computer's setting"));

const NOW = new Date('2026-11-04T18:00:00Z'); // Wednesday noon.
const records: Seed[] = [
  { type: 'week_plan', id: 'week:2026-11-02', fields: { week_start: '2026-11-02', finished_at: '2026-11-02T14:00:00Z' } },
  { type: 'task', id: 't1', fields: { kind: 'one_off', title: 'Paint the fence', estimate_min: 60 } },
  { type: 'time_block', id: 'b1', fields: { task_id: 't1', start: '2026-11-04T20:00:00Z', end: '2026-11-04T21:00:00Z', tz: 'America/Chicago' } },
];
const go = async (page: Page, name: string) => {
  await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: new RegExp(`^${name}`) }).click();
  await screenStill(page);
};
const choice = (page: Page, name: string) => pane(page, 'Settings').getByRole('group', { name: 'Text size' }).getByRole('button', { name, exact: true });
const bodyOf = (page: Page) => page.locator('[data-layout]').evaluate((e) => getComputedStyle(e).fontSize);

async function open(page: Page, size?: 'large' | 'larger') {
  await page.clock.install({ time: NOW });
  if (size) await page.addInitScript((s) => localStorage.setItem('multiscale.textsize', s), size);
  await openSeeded(page, records);
  await settled(page);
}

/** Where a time is on a calendar, from the labels beside its hours, and how far from it another is. */
async function yOf(hours: Locator, from: string, to: string) {
  const middle = async (name: string) => ((b) => b.y + b.height / 2)((await hours.getByText(name, { exact: true }).boundingBox())!);
  const [a, b] = [await middle(from), await middle(to)];
  return { y: a, hour: b - a };
}

test('Large and Larger make every word larger at once, and the choice is there before the app draws the next time', async ({ page }) => {
  await open(page);
  await go(page, 'Settings');
  expect(await bodyOf(page)).toBe('15px');
  await expect(choice(page, 'Default')).toHaveAttribute('aria-pressed', 'true');
  await choice(page, 'Large').click();
  expect(await bodyOf(page)).toBe('19px');
  await choice(page, 'Larger').click();
  expect(await bodyOf(page)).toBe('23px');
  await expect(choice(page, 'Larger')).toHaveAttribute('aria-pressed', 'true');
  await page.reload();
  expect(await page.evaluate(() => document.documentElement.dataset.textsize)).toBe('larger');
  await expect(page.getByRole('heading', { level: 1, name: 'Today' })).toBeVisible();
  expect(await bodyOf(page)).toBe('23px');
  await go(page, 'Settings');
  await choice(page, 'Default').click();
  expect(await bodyOf(page)).toBe('15px');
});

test("a browser's window too narrow for the larger words takes the phone's layout, where Settings still has the way back", async ({ page }) => {
  test.skip(onMac, "the Mac app's window is never that narrow");
  await open(page, 'larger');
  await page.setViewportSize({ width: 900, height: 700 });
  await expect(page.locator('[data-layout]')).toHaveAttribute('data-layout', 'desktop');
  await page.setViewportSize({ width: 800, height: 700 });
  await expect(page.locator('[data-layout]')).toHaveAttribute('data-layout', 'phone');
  await go(page, 'More');
  await pane(page, 'More').getByRole('button', { name: /^Settings/ }).click();
  await choice(page, 'Default').click();
  await expect(page.locator('[data-layout]')).toHaveAttribute('data-layout', 'desktop');
});

for (const size of ['large', 'larger'] as const) {
  test(`at ${size}, a block dragged down an hour on Today is an hour later, and one drawn on Week is at the hours it was drawn at`, async ({ page }) => {
    await open(page, size);
    const today = pane(page, 'Today');
    const block = today.getByRole('button', { name: /^Paint the fence, 2pm to 3pm/ });
    await block.evaluate((e) => e.scrollIntoView({ block: 'center' }));
    const { hour } = await yOf(today.locator('.day'), '2pm', '3pm');
    const b = (await block.boundingBox())!;
    expect(b.height).toBeCloseTo(hour - 1, 0);
    await page.mouse.move(b.x + b.width / 3, b.y + b.height / 3);
    await page.mouse.down();
    await page.mouse.move(b.x + b.width / 3, b.y + b.height / 3 + hour, { steps: 6 });
    await page.mouse.up();
    await expect(page.getByText('Paint the fence is now 3pm to 4pm.')).toBeVisible();

    await go(page, 'Week');
    const week = pane(page, 'Week');
    const friday = week.locator('.colbody[data-drop-date="2026-11-06"]');
    await friday.evaluate((e) => e.scrollIntoView({ block: 'center', inline: 'center' }));
    // Hours are labelled two apart until they're tall: from 2pm's label to 4pm's, as far from the first as the hours are.
    const [six, two] = [await yOf(week.locator('.hours'), '6am', '8am'), await yOf(week.locator('.hours'), '2pm', '4pm')];
    const col = (await friday.boundingBox())!;
    const [x, top] = [col.x + col.width / 2, col.y + two.y - six.y + 2];
    await page.mouse.move(x, top);
    await page.mouse.down();
    // It takes in the quarter hour it's let go in, so just short of 4pm.
    await page.mouse.move(x, top + two.hour - 4, { steps: 6 });
    await page.mouse.up();
    await expect(page.getByRole('dialog', { name: 'Capture' })).toContainText('Fri Nov 6, 2pm to 4pm');
  });
}

test('at larger, blocks at the same time past what Today has room for go behind +N more, its words whole beside them', async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 700 });
  await page.clock.install({ time: NOW });
  await page.addInitScript(() => localStorage.setItem('multiscale.textsize', 'larger'));
  const at = (minute: number) => new Date(Date.UTC(2026, 10, 4, 20, minute)).toISOString().replace('.000Z', 'Z');
  await openSeeded(page, [
    records[0]!,
    ...Array.from({ length: 14 }, (_, i): Seed[] => [
      { type: 'task', id: `m${i}`, fields: { kind: 'one_off', title: `Errand ${i + 1}`, estimate_min: 60 } },
      { type: 'time_block', id: `mb${i}`, fields: { task_id: `m${i}`, start: at(0), end: at(120), tz: 'America/Chicago' } },
    ]).flat(),
  ]);
  await settled(page);
  const more = pane(page, 'Today').getByRole('button', { name: /^\+\d+ more: Errand/ });
  await more.scrollIntoViewIfNeeded();
  const words = await more.evaluate((e) => {
    const range = document.createRange();
    range.selectNodeContents(e);
    const [r, box] = [range.getBoundingClientRect(), e.getBoundingClientRect()];
    return { inside: r.left >= box.left && r.right <= box.right && r.bottom <= box.bottom, wide: box.width };
  });
  expect(words).toEqual({ inside: true, wide: expect.closeTo((48 * 23) / 15, 0) });
  // Clear of the last block beside it.
  const [m, blocks] = [(await more.boundingBox())!, await pane(page, 'Today').locator('.day [data-block]').evaluateAll((all) => all.map((e) => e.getBoundingClientRect().right))];
  expect(Math.max(...blocks)).toBeLessThanOrEqual(m.x);
  await page.screenshot({ path: `${process.env.SHOTS_DIR ?? test.info().outputDir}/more-blocks-larger-900.png` });
});
