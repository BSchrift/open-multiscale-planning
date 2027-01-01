// A tutorial shown again from Settings, and all three over, on an account that's been used for years: each opens where it
// starts and begins at once, as often as somebody likes, passes over what isn't there, and changes nothing by itself.

import { expect, onMac, test } from '../platform';
import { HISTORY, historyChanges } from '../../src/core/history-testing';
import { voice } from '../../src/ui/tour/words';
import type { Words } from '../../src/ui/tour/words';
import { keptSample } from '../kept-sample';
import { openSeeded, openWithHistory, readRecord, seed, startPlanningOnToday } from '../seed';
import { signedIn } from '../signedIn';
import { AROUND, at, firstStretch, firstWeek, gone, kept, nav, next, NEXT, press, rows, settings, show, skip, slow, startOver, step, STRETCH, through, tip, used, WEEK } from './tutorials';

test.use({ timezoneId: HISTORY.zone });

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

test('with practices to change, the first week shown again begins at the Inbox, and a look at Look back changes nothing', async ({ page }, info) => {
  test.setTimeout(90_000);
  await used(page, info.project.name === 'phone', keptSample('2026-10-26'));
  const before = await kept(page);
  await show(page, 'first-week');
  for (const on of ['Continue', 'Start planning']) {
    await through(page);
    await press(page, on);
  }
  const current = page.getByRole('navigation', { name: 'Planning steps' }).locator('[aria-current="step"]');
  expect((await through(page))[0]).toBe('week-steps');
  await expect(current).toHaveAccessibleName(/Inbox/);
  await step(page, 'Look back');
  await expect(page.getByRole('button', { name: /^Stretching, Not kept/ })).toBeVisible();
  await page.waitForTimeout(1200);
  await gone(page);
  await press(page, 'Continue to picking tasks');
  expect(await through(page)).toEqual(['pick-list', 'week-room']);
  await press(page, 'Save and exit');
  // And the stretch, whose Practices step keeps none as it is by being gone on from.
  await show(page, 'first-stretch');
  await through(page);
  await step(page, 'Practices');
  expect(await through(page)).toEqual(['stretch-practices', 'stretch-fit']);
  await press(page, /^Keep \d+, /);
  await through(page);
  await press(page, 'Save and exit');
  expect(await kept(page)).toEqual(before);
});

test('begun again and then planned from Today, with practices to change, it waits through Look back and goes on at the Inbox', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  test.setTimeout(90_000);
  await used(page, phone, [
    ...keptSample('2026-10-26'),
    { type: 'week_plan', id: `week:${WEEK}`, fields: { finished_at: null } },
    { type: 'task', id: 'color', fields: { kind: 'inbox', title: 'Choose a paint color' } },
  ]);
  await startOver(page);
  // Begun, left there, and the week planned from Today instead.
  await at(page, 'hours-free');
  await next(page);
  await gone(page);
  await press(page, 'Save and exit');
  await page.goto('/');
  await startPlanningOnToday(page);
  await expect(page.getByRole('heading', { name: 'Look back' })).toBeVisible();
  await page.waitForTimeout(1200);
  await gone(page);
  await press(page, 'Continue to the Inbox');
  await at(page, 'week-steps');
  await next(page);
  await at(page, 'inbox-process');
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
  await startOver(page);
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
