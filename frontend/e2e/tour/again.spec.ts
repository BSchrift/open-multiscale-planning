// A tutorial shown again from Settings, and all three over, on an account that's been used for years: each opens where it
// starts and begins at once, as often as somebody likes, passes over what isn't there, and changes nothing by itself.

import { expect, onMac, test } from '../platform';
import type { Page } from '@playwright/test';
import { HISTORY, historyChanges } from '../../src/core/history-testing';
import { voice } from '../../src/ui/tour/words';
import type { Words } from '../../src/ui/tour/words';
import { openSeeded, openWithHistory, readRecord, seed } from '../seed';
import type { Seed } from '../seed';
import { signedIn } from '../signedIn';

test.use({ timezoneId: HISTORY.zone });

const [WEEK, NEXT] = ['2026-11-02', '2026-11-09'];
const slow = { timeout: 60_000 };
const { again, over, all, ...names } = voice.settings;
const tip = (page: Page) => page.locator('.tour[data-state="shown"] .tour-tip');
const at = (page: Page, step: string) => expect(tip(page)).toHaveAttribute('data-step', step, slow);
const gone = (page: Page) => expect(page.locator('.tour')).toHaveCount(0);
const nav = (page: Page) => page.getByRole('navigation', { name: 'Main' });
const rows = (page: Page) => page.getByRole('region', { name: names.heading });
const press = (page: Page, name: string | RegExp) => page.getByRole('button', { name, exact: true }).click();
const show = (page: Page, id: 'first-week' | 'around' | 'first-stretch') => rows(page).getByRole('button', { name: `${again}: ${names[id]}` }).click();
const step = (page: Page, name: string) => page.getByRole('navigation', { name: /^Planning steps$/ }).getByRole('button', { name: new RegExp(name) }).click();

/** What this device has written, and what it remembers of planning and of the tutorials. Read once a second has gone by with nothing more. */
async function kept(page: Page): Promise<unknown> {
  const read = () =>
    page.evaluate(async () => ({
      written: await (window as unknown as { multiscaleWritten(): Promise<unknown[]> }).multiscaleWritten(),
      here: Object.entries(localStorage).filter(([key]) => /tour|plan/.test(key)).sort(),
    }));
  let was = await read();
  await expect
    .poll(async () => {
      const now = await read();
      const same = JSON.stringify(now) === JSON.stringify(was);
      was = now;
      return same;
    }, { intervals: [1000], ...slow })
    .toBe(true);
  return was;
}

async function settings(page: Page, phone: boolean) {
  if (phone) await nav(page).getByRole('button', { name: 'More' }).click();
  const row = (phone ? page.locator('.pane[aria-hidden="false"]') : nav(page)).getByRole('button', { name: /^Settings/ }).first();
  // The phone's More tab is as it was left, with Settings open.
  await expect(rows(page).or(row).first()).toBeVisible();
  if (!(await rows(page).isVisible())) await row.click();
}

/** Goes through what's shown till the page is theirs and has no more to say, or it's over: the steps it showed. */
async function through(page: Page): Promise<string[]> {
  const seen: string[] = [];
  await expect(tip(page)).toBeVisible(slow);
  while (await page.locator('.tour').count()) {
    await expect(tip(page)).toBeVisible();
    const now = (await tip(page).getAttribute('data-step'))!;
    seen.push(now);
    await tip(page).locator('.tour-main').click();
    await expect.poll(async () => (await page.locator('.tour').count()) === 0 || ((await tip(page).count()) > 0 && (await tip(page).getAttribute('data-step')) !== now), slow).toBe(true);
    // A page can have more to say at once, as of a week that has something in it already.
    if (!(await page.locator('.tour').count())) await page.waitForTimeout(1500);
  }
  return seen;
}

/** The whole of the first week, from Settings and back there. */
async function firstWeek(page: Page) {
  await show(page, 'first-week');
  const seen = [await through(page)];
  for (const on of ['Continue', 'Start planning']) {
    await press(page, on);
    seen.push(await through(page));
  }
  for (const on of ['Pick', 'Schedule', 'Review']) {
    await step(page, on);
    seen.push(await through(page));
  }
  await press(page, 'Save and exit');
  await expect(rows(page)).toBeVisible();
  return seen;
}

/** The whole of the first stretch, the same. */
async function firstStretch(page: Page) {
  await show(page, 'first-stretch');
  const seen = [await through(page)];
  for (const on of ['Practices', 'Projects', 'Finish']) {
    await step(page, on);
    seen.push(await through(page));
  }
  await press(page, 'Save and exit');
  await expect(rows(page)).toBeVisible();
  return seen;
}
const STRETCH = [['stretch-dates', 'stretch-goals'], ['stretch-practices', 'stretch-fit'], ['stretch-project', 'stretch-milestone'], ['stretch-finish']];
const AROUND = ['capture', 'inbox-list', 'plan-cards', 'oneoffs-list', 'more-search'];

for (const planned of [false, true]) {
  test(`goes through all three on five years of plans, ${planned ? 'both weeks planned and the Inbox empty' : 'with things to plan'}, and changes nothing`, async ({ page }, info) => {
    test.setTimeout(240_000);
    await page.clock.setFixedTime(new Date(HISTORY.now));
    const changes = historyChanges();
    await openWithHistory(page, changes);
    await expect(nav(page).getByRole('button', { name: /^Today/ })).toBeVisible(slow);
    if (planned) {
      const inbox = changes.filter((c) => c.type === 'task' && c.fields.kind?.v === 'inbox' && !c.fields.deleted_at?.v);
      await seed(page, [
        ...inbox.map(({ id }) => ({ type: 'task' as const, id, fields: { kind: 'one_off', status: 'done', done_at: HISTORY.now } })),
        ...[WEEK, NEXT].map((week) => ({ type: 'week_plan' as const, id: `week:${week}`, fields: { week_start: week, finished_at: '2026-11-01T18:00:00.000Z' } })),
      ]);
    }
    await settings(page, info.project.name === 'phone');
    const before = await kept(page);
    expect(await firstWeek(page)).toEqual([
      ['hours-free'],
      ['mind-add'],
      planned ? ['week-steps'] : ['week-steps', 'inbox-process'],
      ['pick-list', 'week-room'],
      ['schedule-block', 'schedule-other', 'schedule-remove', 'schedule-place'],
      ['review-week'],
    ]);
    expect(await firstStretch(page)).toEqual(STRETCH);
    await show(page, 'around');
    // Nothing is on now, so that step is passed over.
    expect(await through(page)).toEqual(AROUND);
    await expect(nav(page).getByRole('button', { name: /^Today/ })).toHaveAttribute('aria-current', 'page');
    expect(await kept(page)).toEqual(before);
  });
}

/** Somebody set up, with this week and the next planned, this stretch too, nothing in the Inbox and a project under way. */
const USED: Seed[] = [
  // Or the app would make the task of planning it, when it got to it.
  { type: 'settings', id: 'settings', fields: { plan_stretch: { last_planned: '2026-10-01' } } },
  ...[WEEK, NEXT].map((week) => ({ type: 'week_plan', id: `week:${week}`, fields: { week_start: week, finished_at: '2026-11-01T18:00:00.000Z' } })),
  { type: 'objective', id: 'home', fields: { title: 'A home we like', state: 'active' } },
  { type: 'project', id: 'paint', fields: { objective_id: 'home', title: 'Paint the kitchen', state: 'active', start: '2026-10-01', end: '2026-12-18' } },
  { type: 'task', id: 'ceiling', fields: { kind: 'project', project_id: 'paint', title: 'Paint the ceiling', estimate_min: 120 } },
];
async function used(page: Page, phone: boolean, more: Seed[] = []) {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.clock.setFixedTime(new Date(HISTORY.now));
  await openSeeded(page, [...USED, ...more]);
  await settings(page, phone);
}
const next = (page: Page) => tip(page).locator('.tour-main').click();
async function skip(page: Page) {
  await press(page, 'Skip tutorial');
  await at(page, 'skip');
  // A second tap in the same place is let go for a moment.
  await page.waitForTimeout(400);
  await tip(page).getByRole('button', { name: 'Skip it' }).click();
  await gone(page);
}

test('begins each from its first step, however it was left, and nothing of it comes back another day', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  test.setTimeout(90_000);
  await used(page, phone);
  const before = await kept(page);
  for (const leave of ['part way', 'skipped']) {
    await show(page, 'first-week');
    await at(page, 'hours-free');
    if (leave === 'skipped') await skip(page);
    else {
      await next(page);
      await gone(page);
      await press(page, 'Continue');
      await at(page, 'mind-add');
      await next(page);
      await gone(page);
    }
    await press(page, 'Save and exit');
    await show(page, 'first-stretch');
    await at(page, 'stretch-dates');
    await next(page);
    await at(page, 'stretch-goals');
    if (leave === 'skipped') await skip(page);
    else {
      await next(page);
      await gone(page);
    }
    await press(page, 'Save and exit');
    await show(page, 'around');
    await at(page, 'capture');
    await next(page);
    await at(page, 'inbox-list');
    await skip(page);
    await settings(page, phone);
  }
  expect(await kept(page)).toEqual(before);
  // The app closed with one part way: it's gone, there and where it had been.
  await show(page, 'around');
  await at(page, 'capture');
  await page.goto('/');
  await expect(nav(page)).toBeVisible();
  await page.waitForTimeout(1200);
  await gone(page);
  expect(await kept(page)).toEqual(before);
});

test('goes through Process each time, and only what they choose there changes', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  test.setTimeout(90_000);
  await used(page, phone, [{ type: 'task', id: 'color', fields: { kind: 'inbox', title: 'Choose a paint color' } }]);
  const before = await kept(page);
  for (let time = 0; time < 2; time++) {
    await show(page, 'first-week');
    for (const on of ['Continue', 'Start planning', 'Process 1 item']) {
      await through(page);
      await press(page, on);
    }
    await at(page, 'process-time');
    await next(page);
    await at(page, 'process-where');
    await next(page);
    await at(page, 'process-kinds');
    await page.getByRole('option', { name: /^One offs/ }).click();
    await at(page, 'process-week');
    await next(page);
    await gone(page);
    // Chosen, and not saved: closed, it's in the Inbox as it was.
    const card = page.getByRole('dialog', { name: 'Process Inbox' });
    if (phone) await card.getByRole('button', { name: 'Exit' }).click();
    else {
      // The first leaves Add to, where the cursor is.
      await expect(async () => {
        await page.keyboard.press('Escape');
        await expect(card).toHaveCount(0, { timeout: 500 });
      }).toPass();
    }
    await press(page, 'Save and exit');
    await expect(rows(page)).toBeVisible();
  }
  expect(await kept(page)).toEqual(before);
});

test('begins around the app on Today whatever is on it, and points at a task to start only while none is going', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  test.setTimeout(90_000);
  await page.clock.install({ time: new Date(HISTORY.now) });
  await openSeeded(page, [{ type: 'task', id: 'draft', fields: { kind: 'one_off', title: 'Draft the letter', estimate_min: 60 } }]);
  const block = (fields: Record<string, string>) => seed(page, [{ type: 'time_block', id: 'now', fields: { task_id: 'draft', tz: HISTORY.zone, ...fields } }]);
  const around = async () => {
    await settings(page, phone);
    await show(page, 'around');
    return through(page);
  };
  expect(await around()).toEqual(AROUND);
  await block({ start: '2026-11-04T19:00:00Z', end: '2026-11-04T20:00:00Z' });
  expect(await around()).toEqual(['today-now', ...AROUND]);
  await block({ start: '2026-11-04T17:45:00Z', end: '2026-11-04T18:45:00Z', started_at: '2026-11-04T17:45:00Z' });
  expect(await around()).toEqual(AROUND);
});

test('starts all three over in turn, as for somebody new, with what they type kept', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  await used(page, phone);
  await page.evaluate(() => {
    for (const id of ['first-week', 'around', 'first-stretch']) localStorage.setItem(`multiscale.tour.${id}`, JSON.stringify({ pages: [], here: true, over: 'finished' }));
    localStorage.setItem('multiscale.tour.over', 'yes');
  });
  await rows(page).getByRole('button', { name: `${over}: ${all}` }).click();
  await at(page, 'hours-free');
  await next(page);
  await gone(page);
  await press(page, 'Continue');
  await at(page, 'mind-add');
  await next(page);
  await gone(page);
  await page.keyboard.type('Book the boiler service');
  await press(page, 'Start planning');
  await at(page, 'week-steps');
  await next(page);
  await at(page, 'inbox-process');
  await expect(page.getByRole('button', { name: 'Process 1 item' })).toBeAttached();
  // The app closed and opened again, they go on: around the app next, on Today.
  await page.waitForTimeout(600);
  await page.goto('/');
  await at(page, 'capture');
});

test("puts what's typed in the Inbox when the page goes before they've left", async ({ page }, info) => {
  await used(page, info.project.name === 'phone');
  await show(page, 'first-week');
  await at(page, 'hours-free');
  await next(page);
  await gone(page);
  await press(page, 'Continue');
  await at(page, 'mind-add');
  await next(page);
  await gone(page);
  await page.keyboard.type('Book the boiler service');
  await page.keyboard.press('Enter');
  await page.keyboard.type('Call the plumber');
  await page.goto('/');
  await expect(nav(page).getByRole('button', { name: /^Inbox,? 2/ })).toBeVisible();
  await page.waitForTimeout(1200);
  await gone(page);
  expect(await page.evaluate(() => Object.keys(localStorage).filter((key) => /tour|setup/.test(key)))).toEqual([]);
});

test('comes back from connecting the calendar to where it was, with what was typed still there', async ({ page }, info) => {
  test.skip(onMac, "the Mac app's build can't be made to look signed in, and connects in a browser of its own");
  await signedIn(page);
  await page.route(/\/src\/core\/syncRunner\.ts(\?.*)?$/, async (route) => {
    const response = await route.fetch();
    const body = (await response.text()).replace(/async connectCalendar\(\)\s*\{/, (m) => `${m}\n  window.location.href = '/google-consent'; return;`);
    await route.fulfill({ response, body });
  });
  await page.route('**/google-consent', (route) => route.fulfill({ contentType: 'text/html', body: '<a href="/">Allow</a>' }));
  await used(page, info.project.name === 'phone');
  await show(page, 'first-week');
  expect(await through(page)).toEqual(['hours-calendar', 'hours-free']);
  await press(page, 'Continue');
  expect(await through(page)).toEqual(['mind-add']);
  await page.keyboard.type('Book the boiler service');
  await page.keyboard.press('Enter');
  await page.keyboard.type('Call the plumber');
  await press(page, 'Back');
  await press(page, 'Connect');
  await page.getByRole('link', { name: 'Allow' }).click();

  await expect(page.getByRole('heading', { name: 'Calendar and hours' })).toBeVisible();
  await seed(page, [{ type: 'calendar', id: 'calendar', fields: { connected: true } }]);
  await expect(page.getByText('Connected', { exact: true })).toBeVisible();
  await press(page, 'Continue');
  await expect(page.getByText('Book the boiler service')).toBeVisible();
  await expect(page.getByRole('textbox', { name: "What's on your mind?" })).toHaveValue('Call the plumber');
  // Each of setup's pages has been shown, so the next is planning's.
  await page.waitForTimeout(1200);
  await gone(page);
  await press(page, 'Start planning');
  expect(await through(page)).toEqual(['week-steps', 'inbox-process']);
  await expect(page.getByRole('button', { name: 'Process 2 items' })).toBeVisible();
  await press(page, 'Save and exit');
  await expect(rows(page)).toBeVisible();
  // Only the once: opened again, the app is on Today as ever.
  await page.waitForTimeout(600);
  await page.goto('/');
  await expect(nav(page).getByRole('button', { name: /^Today/ })).toHaveAttribute('aria-current', 'page');
  await page.waitForTimeout(1200);
  await gone(page);
});

test('says the calendar is connected already', async ({ page }, info) => {
  test.skip(onMac, "the Mac app's build can't be made to look signed in");
  await signedIn(page);
  await used(page, info.project.name === 'phone', [{ type: 'calendar', id: 'calendar', fields: { connected: true } }]);
  await show(page, 'first-week');
  await at(page, 'hours-calendar');
  await expect(tip(page).getByRole('heading')).toHaveText((voice.steps['hours-calendar'] as Words).kinds!.connected!.title);
  if (process.env.SHOTS_DIR) await page.screenshot({ path: `${process.env.SHOTS_DIR}/again-connected-${info.project.name}.png` });
  await next(page);
  await at(page, 'hours-free');
  await next(page);
  await press(page, 'Save and exit');
  expect(await readRecord(page, 'calendar', 'calendar')).toMatchObject({ connected: true });
});
