// Plan today: on phone from the strip footer's count, on desktop from Today's header. Three taps place three rows at
// the times shown, each lit where it was; the footer counts them in one line, and Undo takes back the last. Choose a
// time places a row by hand: its block waits on the day to drag, Place here saves it, and Plan today comes back with
// the row at that time. On phone at the largest text it scrolls as one list, with no sideways scroll, its words inside
// its controls and its targets whole.

import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import { expectTapTarget, grabMouse, openSeeded, textSize, touchDrag } from './seed';
import type { Seed } from './seed';

test.use({ timezoneId: 'America/Chicago' });

// Thursday, Nov 19, 2026, 8:30am in Chicago, six hours behind UTC.
const at = (day: number, time: string) => {
  const [h, m] = time.split(':').map(Number);
  return new Date(Date.UTC(2026, 10, day, h! + 6, m ?? 0)).toISOString().replace('.000Z', 'Z');
};
const NOW = new Date(at(19, '08:30'));
const on = (from: string) => ({ schedule: { type: 'once', from }, next_due: from });
const MORNING: Seed[] = [
  { type: 'week_plan', id: 'week:2026-11-16', fields: { week_start: '2026-11-16', finished_at: at(15, '18:00') } },
  { type: 'project', id: 'bread', fields: { title: 'Learn to bake bread', state: 'active', start: '2026-10-01', end: '2026-12-31' } },
  { type: 'project', id: 'kitchen', fields: { title: 'Kitchen renovation', state: 'active', start: '2026-10-01', end: '2026-12-31' } },
  { type: 'task', id: 'flour', fields: { kind: 'project', project_id: 'bread', title: 'Buy rye flour', estimate_min: 15 } },
  { type: 'week_pick', id: 'pick:2026-11-16:flour', fields: { week_start: '2026-11-16', task_id: 'flour', minutes: 15 } },
  { type: 'task', id: 'tiler', fields: { kind: 'project', project_id: 'kitchen', title: 'Call the tiler about grout', estimate_min: 15 } },
  { type: 'week_pick', id: 'pick:2026-11-16:tiler', fields: { week_start: '2026-11-16', task_id: 'tiler', minutes: 15 } },
  // Not done yesterday, after the week was planned.
  { type: 'task', id: 'passport', fields: { kind: 'one_off', title: 'Renew the passport', estimate_min: 45 } },
  { type: 'time_block', id: 'missed', fields: { task_id: 'passport', start: at(18, '10:00'), end: at(18, '10:45'), tz: 'America/Chicago' } },
  { type: 'block_outcome', id: 'outcome:missed', fields: { result: 'not', answered_at: at(18, '11:00') } },
  // For today, with no time yet.
  { type: 'task', id: 'stamps', fields: { kind: 'one_off', title: 'Buy stamps', estimate_min: 15, ...on('2026-11-19') } },
  { type: 'task', id: 'books', fields: { kind: 'one_off', title: 'Return the library books', estimate_min: 30, ...on('2026-11-19') } },
  {
    type: 'calendar',
    id: 'calendar',
    fields: { connected: true, events: [{ id: 'e1', calendar: 'work', title: 'Offsite', start: at(19, '12:00'), end: at(19, '17:00') }] },
  },
];

async function open(page: Page) {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.clock.install({ time: NOW });
  await openSeeded(page, MORNING);
  return errors;
}

async function planToday(page: Page, phone: boolean) {
  if (phone) await page.getByRole('button', { name: /^(This|Next) week: \d+ to schedule/ }).click();
  else await page.getByRole('button', { name: 'Plan today' }).first().click();
  const plan = phone ? page.getByRole('dialog', { name: 'Plan today' }) : page.getByRole('region', { name: 'Plan today' });
  await expect(plan.getByRole('heading', { name: 'Plan today' })).toBeVisible();
  return plan;
}

test('three taps place three rows at the times shown, the footer counts them, and Undo takes back the last', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  const errors = await open(page);
  const plan = await planToday(page, phone);
  await expect(plan.getByText(/^\S+( \S+)? planned · \S+( \S+)? free$/)).toBeVisible();
  const rows = ['Renew the passport', 'Call the tiler about grout', 'Buy rye flour'];
  for (const title of rows) {
    const time = plan.getByRole('button', { name: new RegExp(`^Place ${title} at `) });
    if (phone) await expectTapTarget(time);
    await time.click();
    await expect(time).toHaveAttribute('aria-pressed', 'true');
  }
  const status = plan.getByRole('status');
  await expect(status).toHaveText(/^Placed 3\s*Undo$/);
  // Each row stays where it was.
  await expect(plan.getByRole('region', { name: 'To schedule' }).getByRole('button', { name: /^Place / })).toHaveCount(3);
  if (!phone) await expect(page.getByRole('region', { name: "Today's timeline" }).locator('.ptoffer')).toHaveCount(2);
  await status.getByRole('button', { name: 'Undo' }).click();
  await expect(status).toHaveText(/^Placed 2\s*Undo$/);
  await expect(plan.getByRole('button', { name: /^Place Buy rye flour at / })).toHaveAttribute('aria-pressed', 'false');
  await plan.getByRole('button', { name: 'Close' }).first().click();
  await expect(plan).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('Choose a time lowers Plan today to the day, where the block drags to any time, and Place here brings it back with the row at that time', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  const errors = await open(page);
  let plan = await planToday(page, phone);
  await plan.getByRole('button', { name: 'Choose a time for Buy stamps' }).click();
  if (phone) await expect(page.getByRole('dialog', { name: 'Plan today' })).toHaveCount(0);
  else await expect(plan.getByRole('group', { name: 'Placing Buy stamps' })).toBeVisible();
  const block = page.getByRole('slider', { name: /^Time for Buy stamps, being placed/ });
  await expect(block).toBeFocused();
  await block.evaluate((el) => el.scrollIntoView({ block: 'center' }));

  // Dragged to 8pm, wherever it was offered.
  const day = (await page.locator('.day.dragday').boundingBox())!;
  const box = (await block.boundingBox())!;
  const grab = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  const to = { x: grab.x, y: grab.y + day.y + ((20 * 60 - 6 * 60) / (17 * 60)) * day.height - box.y + 2 };
  if (phone) await touchDrag(page, block, to, 600);
  else {
    await grabMouse(page, grab);
    await page.mouse.move(to.x, to.y, { steps: 8 });
    await page.mouse.up();
  }
  await expect(block).toHaveAttribute('aria-valuetext', /, 8pm to 8:15pm$/);
  await page.getByRole('button', { name: 'Place here' }).click();

  plan = phone ? page.getByRole('dialog', { name: 'Plan today' }) : page.getByRole('region', { name: 'Plan today' });
  const time = plan.getByRole('button', { name: 'Place Buy stamps at 8pm' });
  await expect(time).toHaveAttribute('aria-pressed', 'true');
  await expect(time).toBeFocused();
  await expect(plan.getByRole('status')).toHaveText(/^Placed 1\s*Undo$/);
  await expect(plan.getByText('8pm to 8:15pm · One offs')).toBeVisible();
  // Undo takes it off the day, and the row offers its time again.
  await plan.getByRole('status').getByRole('button', { name: 'Undo' }).click();
  await expect(plan.getByRole('button', { name: /^Place Buy stamps at / })).toHaveAttribute('aria-pressed', 'false');
  await expect(plan.getByRole('status')).toHaveText('');
  expect(errors).toEqual([]);
});

test('Cancel brings Plan today back with nothing placed', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  const errors = await open(page);
  let plan = await planToday(page, phone);
  await plan.getByRole('button', { name: 'Choose a time for Buy stamps' }).click();
  await page.getByRole('button', { name: 'Cancel' }).click();
  plan = phone ? page.getByRole('dialog', { name: 'Plan today' }) : page.getByRole('region', { name: 'Plan today' });
  await expect(plan.getByRole('button', { name: 'Choose a time for Buy stamps' })).toBeFocused();
  await expect(plan.getByRole('button', { name: /^Place Buy stamps at / })).toHaveAttribute('aria-pressed', 'false');
  await expect(plan.getByRole('button', { name: 'Undo' })).toHaveCount(0);
  expect(errors).toEqual([]);
});

/** Each row's buttons in Plan today's lists, as boxes, and whether any button's words wrap past one line. */
const rowButtons = (plan: Locator) =>
  plan.evaluate((el) =>
    [...el.querySelectorAll('.ptlist')].map((list) =>
      [...list.querySelectorAll(':scope > li')].map((li) =>
        [...li.querySelectorAll('button:not(.rowname)')].map((b) => {
          const r = b.getBoundingClientRect();
          // The lines its words take, its icon aside.
          const texts = document.createTreeWalker(b, NodeFilter.SHOW_TEXT);
          const lines = new Set<number>();
          for (let t = texts.nextNode(); t; t = texts.nextNode()) {
            const words = document.createRange();
            words.selectNodeContents(t);
            for (const w of words.getClientRects()) if (w.width > 0) lines.add(Math.round(w.top));
          }
          return { name: b.getAttribute('aria-label') ?? b.textContent, left: r.left, right: r.right, top: r.top, height: r.height, lines: lines.size };
        }),
      ),
    ),
  );

for (const largest of [false, true]) {
  test(`a row's choices are one size, in columns with one right edge across the rows${largest ? ', one under another at the largest text' : ''}`, async ({ page }, info) => {
    const phone = info.project.name === 'phone';
    test.skip(largest && !phone, "the phone's text sizes");
    const errors = await open(page);
    if (largest) await textSize(page, 53);
    const plan = await planToday(page, phone);
    // Any time chosen on one row: lit, it moves nothing.
    await plan.getByRole('button', { name: 'Buy rye flour, any time today' }).click();
    await expect(plan.getByRole('button', { name: 'Buy rye flour, any time today' })).toHaveAttribute('aria-pressed', 'true');
    const lists = await rowButtons(plan);
    const all = lists.flat(2);
    expect(all.length).toBeGreaterThan(8);
    const near = (a: number, b: number) => Math.abs(a - b) <= 1;
    // One right edge.
    const right = Math.max(...all.map((b) => b.right));
    for (const row of lists.flat()) expect(near(row.at(-1)!.right, right), `${row.at(-1)!.name} ends at the edge`).toBe(true);
    if (largest) {
      // One under another, each the row's whole width; Choose a time's words take two lines there.
      for (const b of all) expect(near(b.left, all[0]!.left) && near(b.right, right), `${b.name} is the row's width`).toBe(true);
      for (const row of lists.flat()) for (let i = 1; i < row.length; i++) expect(row[i]!.top).toBeGreaterThan(row[i - 1]!.top + row[i - 1]!.height - 1);
    } else {
      // One height, each on one line of words.
      for (const b of all) expect(near(b.height, all[0]!.height), `${b.name} is ${b.height} tall`).toBe(true);
      for (const b of all) expect(b.lines, `${b.name} wraps`).toBe(1);
      // On one line, and To schedule's three in the same three columns in every row.
      for (const row of lists.flat()) for (const b of row) expect(near(b.top, row[0]!.top), `${b.name} is on its row's line`).toBe(true);
      const three = lists[0]!.filter((row) => row.length === 3);
      expect(three.length).toBeGreaterThan(1);
      for (const row of three) row.forEach((b, i) => expect(near(b.left, three[0]![i]!.left) && near(b.right, three[0]![i]!.right), `${b.name} is in its column`).toBe(true));
    }
    expect(errors).toEqual([]);
  });
}

test('at the largest text on phone, it scrolls as one list with nothing sideways, its words inside its buttons', async ({ page }, info) => {
  test.skip(info.project.name !== 'phone', "the phone's text sizes");
  const errors = await open(page);
  await textSize(page, 53);
  const plan = await planToday(page, true);
  // The day line is a picture of what the rows say, so at the largest it goes.
  await expect(plan.locator('.ptline')).toHaveCount(0);
  const fit = await plan.evaluate((el) => {
    const right = el.getBoundingClientRect().right;
    const past = [...el.querySelectorAll('*')].filter((c) => c.getBoundingClientRect().right > right + 0.5).map((c) => c.outerHTML.slice(0, 90));
    const spilled = [...el.querySelectorAll('button')].flatMap((b) => {
      const box = b.getBoundingClientRect();
      const words = document.createRange();
      words.selectNodeContents(b);
      return [...words.getClientRects()].some((r) => r.width > 0 && (r.left < box.left - 0.5 || r.right > box.right + 0.5)) ? [b.textContent] : [];
    });
    return { past, spilled, scroll: el.scrollWidth, client: el.clientWidth };
  });
  expect(fit.past).toEqual([]);
  expect(fit.spilled).toEqual([]);
  expect(fit.scroll).toBeLessThanOrEqual(fit.client);
  for (const target of await plan.getByRole('button', { name: /^Place |any time today$|^Choose a time for |^Buy stamps$/ }).all()) await expectTapTarget(target);
  expect(errors).toEqual([]);
});
