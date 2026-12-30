// Plan today: on phone from the strip footer's count, on desktop from Today's header. Its rows are a day list's: a circle
// ticks one off, a time shown places it, and Add day gives it today or another day, or a time by hand, whose
// block waits on the day to drag until Place here brings Plan today back. On phone the rows are one height, and at the
// largest text it scrolls as one list, with no sideways scroll, its words inside its controls and its targets whole.

import { expect, onMac, test } from './platform';
import type { Locator, Page } from '@playwright/test';
import { expectTapTarget, grabMouse, openSeeded, textSize, touchDrag } from './seed';
import type { Seed } from './seed';
import { giveDayShown } from './today';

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
  if (phone) await page.getByRole('button', { name: /^(This|Next) week: \d+ unscheduled/ }).click();
  else await page.getByRole('button', { name: 'Plan today' }).first().click();
  const plan = phone ? page.getByRole('dialog', { name: 'Plan today' }) : page.getByRole('region', { name: 'Plan today' });
  await expect(plan.getByRole('heading', { name: 'Plan today' })).toBeVisible();
  return plan;
}

const timeOf = (plan: Locator, title: string) => plan.getByRole('button', { name: new RegExp(`^\\d[\\d:]*[ap]m: ${title}$`) });

test('a row places at the time shown, is given today, or is ticked off, each with Undo', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  const errors = await open(page);
  const plan = await planToday(page, phone);
  await expect(plan.getByText(/^\S+( \S+)? planned · \S+( \S+)? free$/)).toBeVisible();
  const unscheduled = plan.getByRole('region', { name: 'Unscheduled' });
  const forToday = plan.getByRole('region', { name: 'For today' });
  await expect(unscheduled.getByRole('heading', { name: 'Unscheduled 3, 1 hour 15 minutes' })).toBeVisible();
  await expect(unscheduled.getByText('Not done Nov 18')).toBeVisible();
  // On phone at the sheet's foot, which iOS reads; on desktop in the toast.
  const undo = page.getByRole('button', { name: 'Undo' });
  /** Past the moment a second press on the list is taken for the same one, pressed twice. */
  const later = () => page.clock.runFor(500);
  const timeline = page.getByRole('region', { name: "Today's timeline" });
  if (!phone) await expect(timeline.locator('.ptoffer')).toHaveCount(5);

  const [passport, flour, tiler] = ['Renew the passport', 'Buy rye flour', 'Call the tiler about grout'].map((title) => timeOf(plan, title)) as [Locator, Locator, Locator];
  const kept = await tiler.textContent();
  if (phone) await expectTapTarget(passport);
  await passport.click();
  await expect(page.getByText(/^Placed Renew the passport, Thu Nov 19, /)).toBeVisible();
  await expect(unscheduled.getByRole('checkbox')).toHaveCount(2);
  // The others keep the times they were offered, and focus goes on to the next one's.
  await expect(tiler).toHaveText(kept!);
  await expect(flour).toBeFocused();
  if (!phone) {
    // A 15-minute block is drawn taller than its time, over the outline of the time offered after it, never struck
    // through by it.
    await later();
    await flour.click();
    await expect(timeline.locator('[data-block]')).toHaveCount(2);
    for (const title of await timeline.locator('[data-block] .blktitle').all()) {
      await title.scrollIntoViewIfNeeded();
      const struck = await title.evaluate((el) => {
        const r = el.getBoundingClientRect();
        return !!document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)?.closest('.ptoffer');
      });
      expect(struck, `${await title.textContent()} is under a time offered`).toBe(false);
    }
    await undo.click();
    await expect(flour).toBeVisible();
  } else {
    await undo.click();
    await expect(passport).toBeVisible();
  }

  const give = plan.getByRole('button', { name: 'Add day or time: Buy rye flour' });
  if (phone) await expectTapTarget(give);
  await later();
  await giveDayShown(page, plan, 'Buy rye flour');
  await expect(forToday.getByText('Buy rye flour')).toBeVisible();
  await expect(unscheduled.getByText('Buy rye flour')).toHaveCount(0);
  await undo.click();
  await expect(give).toBeVisible();

  await plan.getByRole('checkbox', { name: 'Buy stamps done' }).click();
  await expect(page.getByText('Marked Buy stamps done.')).toBeVisible();
  await expect(forToday.getByRole('checkbox')).toHaveCount(1);
  await undo.click();
  await expect(forToday.getByRole('checkbox', { name: 'Buy stamps done' })).not.toBeChecked();
  await plan.getByRole('button', { name: 'Close' }).first().click();
  await expect(plan).toHaveCount(0);
  expect(errors).toEqual([]);
});

/** Choose a time, behind the day at a row's end. */
async function choose(page: Page, plan: Locator, title: string) {
  await plan.getByRole('button', { name: new RegExp(`day or time: ${title}$`) }).click();
  await page.getByRole('dialog', { name: `Day for ${title}` }).getByRole('button', { name: 'Choose a time' }).click();
}

test('Choose a time lowers Plan today to the day, where the block drags to any time, and Place here brings it back', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  const errors = await open(page);
  let plan = await planToday(page, phone);
  await choose(page, plan, 'Buy stamps');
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
  await expect(plan.getByRole('heading', { name: 'Plan today' })).toBeFocused();
  await expect(page.getByText('Placed Buy stamps, Thu Nov 19, 8pm')).toBeVisible();
  await expect(plan.getByRole('checkbox', { name: 'Buy stamps done' })).toHaveCount(0);
  // Undo takes it off the day, and the row offers its time again.
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(timeOf(plan, 'Buy stamps')).toBeVisible();
  expect(errors).toEqual([]);
});

test('Cancel brings Plan today back with nothing placed', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  const errors = await open(page);
  let plan = await planToday(page, phone);
  await choose(page, plan, 'Buy stamps');
  await page.getByRole('button', { name: 'Cancel' }).click();
  plan = phone ? page.getByRole('dialog', { name: 'Plan today' }) : page.getByRole('region', { name: 'Plan today' });
  await expect(plan.getByRole('button', { name: 'Today, change day or time: Buy stamps' })).toBeFocused();
  await expect(timeOf(plan, 'Buy stamps')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Undo' })).toHaveCount(0);
  expect(errors).toEqual([]);
});

// Room for a row's words and what gives it a time: the name across the row, and the rest on the line under it.
for (const { said, width } of [{ said: '' }, { said: ' on a 375pt phone', width: 375 }]) {
  test(`rows are one height, each control on one line and in its own column${said}`, async ({ page }, info) => {
    const phone = info.project.name === 'phone';
    test.skip(!!width && !phone, "the phone's widths");
    if (width) await page.setViewportSize({ width, height: 844 });
    const errors = await open(page);
    const plan = await planToday(page, phone);
    const rows = await plan.locator('.dltimes > .dlrow').evaluateAll((all) =>
      all.map((li) => ({
        name: li.querySelector('.dlname')!.textContent,
        height: li.getBoundingClientRect().height,
        buttons: [...li.querySelectorAll('.dlend button')].map((b) => {
          const r = b.getBoundingClientRect();
          return { top: Math.round(r.top), right: Math.round(r.right), height: r.height, wraps: b.scrollHeight > r.height + 1 };
        }),
      })),
    );
    expect(rows.length).toBe(5);
    // No taller than two lines of 44pt: twenty of them stay a list to run down.
    for (const r of rows) expect(Math.abs(r.height - rows[0]!.height), `${r.name} is ${r.height} tall`).toBeLessThanOrEqual(1);
    expect(rows[0]!.height).toBeLessThanOrEqual(90);
    for (const { name, buttons } of rows) {
      expect(new Set(buttons.map((b) => b.top)).size, `${name}'s buttons are on one line`).toBe(1);
      expect(buttons.at(-1)!.right, `${name}'s day is in its column`).toBe(rows[0]!.buttons.at(-1)!.right);
      for (const b of buttons) expect(b.wraps).toBe(false);
    }
    expect(errors).toEqual([]);
  });
}

test("in a narrow desktop window, Plan today takes the day list's place without narrowing the day", async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'a desktop window');
  // The Mac app's window is never narrower than 900, its narrowest.
  await page.setViewportSize({ width: onMac ? 900 : 800, height: 900 });
  const errors = await open(page);
  const day = page.getByRole('region', { name: "Today's timeline" });
  const before = (await day.boundingBox())!.width;
  await planToday(page, false);
  expect(Math.abs((await day.boundingBox())!.width - before)).toBeLessThanOrEqual(1);
  expect(errors).toEqual([]);
});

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
  for (const target of await plan.locator('.dltimes').getByRole('button').all()) await expectTapTarget(target);
  for (const circle of await plan.locator('.checktarget').all()) await expectTapTarget(circle);
  expect(errors).toEqual([]);
});
