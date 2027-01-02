// Capture's own day and time, at the sizes the proposal's mocks are drawn at: it opens with neither, Add day shows Day,
// with Add deadline beside it, and then Add time Time on Set time, a clash warns and offers Next free time, Save places the
// block with Undo, Ends at sets the estimate, Time range saves a time range with no block, and a day and time, a
// deadline or a time range typed in the name is offered. Each field and its Clear button share a line and a height, the
// Clear buttons one above the other. Then the phone with its keyboard up, with the list of tasks you have, and at the
// largest text; the desktop foot with a long Send to; and a date and time typed part by part, as Chromium sends each.

import { expect, test } from './platform';
import type { Locator, Page, TestInfo } from '@playwright/test';
import { dayBox, expectCaptureFits, expectTapTarget, openSeeded, pane, sendTo, textSize } from './seed';
import type { Seed } from './seed';
import { todayRead } from './today';

test.use({ timezoneId: 'America/Chicago' });

// Tuesday Dec 1, 2026, at 1:40pm in Chicago, six hours behind UTC, with Team sync, another calendar's event, at 2pm.
const NOW = new Date('2026-12-01T19:40:00Z');
const at = (time: string, day = 1) => {
  const [h, m] = time.split(':').map(Number);
  return new Date(Date.UTC(2026, 11, day, h! + 6, m ?? 0)).toISOString().replace('.000Z', 'Z');
};
const running = { state: 'active', start: '2026-10-01', end: '2027-01-31' };
const block = (id: string, task: string, from: string, to: string): Seed => ({ type: 'time_block', id, fields: { task_id: task, start: at(from), end: at(to), tz: 'America/Chicago' } });
const records: Seed[] = [
  { type: 'week_plan', id: 'week:2026-11-30', fields: { week_start: '2026-11-30', finished_at: at('08:00') } },
  { type: 'project', id: 'p1', fields: { title: 'Quarterly report', ...running } },
  { type: 'project', id: 'p2', fields: { title: 'Kitchen renovation', ...running } },
  { type: 'milestone', id: 'm1', fields: { project_id: 'p2', title: 'Order the cabinets', due: '2026-12-18' } },
  { type: 'task', id: 't1', fields: { kind: 'project', project_id: 'p1', title: 'Draft the summary', estimate_min: 60 } },
  { type: 'task', id: 't2', fields: { kind: 'project', project_id: 'p1', title: 'Piano practice', estimate_min: 30 } },
  { type: 'task', id: 't3', fields: { kind: 'one_off', title: 'Renew passport', estimate_min: 30, schedule: { type: 'once' } } },
  { type: 'task', id: 'i1', fields: { kind: 'inbox', title: 'Buy stamps' } },
  { type: 'task', id: 'i2', fields: { kind: 'inbox', title: 'Fix the gate' } },
  block('b1', 't1', '15:30', '16:30'),
  block('b2', 't2', '17:00', '17:30'),
  block('b3', 't3', '18:00', '18:30'),
  { type: 'calendar', id: 'calendar', fields: { connected: true, events: [{ id: 'e1', calendar: 'primary', title: 'Team sync', start: at('14:00'), end: at('15:00') }] } },
];

async function open(page: Page, phone: boolean, seeds = records) {
  await page.clock.install({ time: NOW });
  await openSeeded(page, seeds);
  await todayRead(page, phone);
}

const sheet = (page: Page) => page.getByRole('dialog', { name: 'Capture' });
const name = (page: Page) => sheet(page).getByRole('combobox', { name: /^Capture to/ });
const day = (page: Page) => sheet(page).getByLabel('Day', { exact: true });
/** Day as it's seen, in words, and what has focus for it: on phone the date itself, on desktop the button over it. */
const dayShown = (page: Page) => dayBox(sheet(page));
const starts = (page: Page) => sheet(page).getByLabel('Starts at', { exact: true });
const time = (page: Page) => sheet(page).getByRole('group', { name: 'Time', exact: true });
/** One of Time's two choices. */
const kind = (page: Page, name: 'Time range' | 'Set time') => time(page).getByRole('button', { name, exact: true });
const ends = (page: Page) => sheet(page).getByLabel('Ends at', { exact: true });
const addEnd = (page: Page) => sheet(page).getByRole('button', { name: 'Add end time', exact: true });
const estimate = (page: Page) => sheet(page).getByRole('slider', { name: 'Time estimate', exact: true });
const startTime = (page: Page) => sheet(page).getByLabel('Start time', { exact: true });
const endTime = (page: Page) => sheet(page).getByLabel('End time', { exact: true });

async function capture(page: Page, phone: boolean) {
  await (phone ? page.getByRole('button', { name: 'Capture a task' }) : page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: /Capture/ })).click();
  await expect(name(page)).toBeFocused();
}

/** A field set as a person sets it: the value, then leaving it, which writes back what gets placed. */
async function set(field: Locator, value: string) {
  await field.fill(value);
  await field.blur();
}

/** A day and time as a person gives them: Add day, the day, Add time, the start. */
async function dayAndTime(page: Page, date: string, time: string) {
  await sheet(page).getByRole('button', { name: 'Add day', exact: true }).click();
  await set(day(page), date);
  await sheet(page).getByRole('button', { name: 'Add time', exact: true }).click();
  await set(starts(page), time);
}

/** How many lines Time estimate's label takes, and where the slider's track lies. */
async function estimateRow(page: Page) {
  const lines = await sheet(page)
    .getByText('Time estimate', { exact: true })
    .evaluate((el) => {
      const words = document.createRange();
      words.selectNodeContents(el);
      return new Set([...words.getClientRects()].map((r) => Math.round(r.top))).size;
    });
  const { x, width } = (await estimate(page).boundingBox())!;
  return { lines, x, width };
}

/** The screen in light and dark, once nothing is moving, named as the proposal's mocks are. */
async function shoot(page: Page, info: TestInfo, state: string) {
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    await page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== 'running'));
    await page.screenshot({ path: info.outputPath(`capture-time-${state}-${info.project.name}-${scheme}.png`) });
  }
  await page.emulateMedia({ colorScheme: 'light' });
}

test('opens with no day and no time: Add day shows Day, and Add time Starts at and Ends at, which set the estimate', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  await open(page, phone);
  await capture(page, phone);
  await name(page).fill('Call the bank');
  await expect(day(page)).toHaveCount(0);
  await shoot(page, info, 'none');

  const addDay = sheet(page).getByRole('button', { name: 'Add day', exact: true });
  if (phone) await expectTapTarget(addDay);
  await addDay.click();
  await expect(day(page)).toHaveValue('');
  await expect(dayShown(page)).toHaveText('Choose a day');
  await expect(phone ? day(page) : dayShown(page)).toBeFocused();
  await expect(starts(page)).toHaveCount(0);
  const addTime = sheet(page).getByRole('button', { name: 'Add time', exact: true });
  await expect(addTime).toHaveCount(0);
  const slider = estimate(page);
  await expect(slider).toHaveAttribute('aria-valuetext', 'No estimate');
  const none = await estimateRow(page);
  expect(none.lines, 'Time estimate on one line').toBe(1);
  if (phone) await expectTapTarget(sheet(page).getByRole('button', { name: 'Clear day' }));
  await shoot(page, info, 'opened');

  await set(day(page), '2026-12-02');
  if (phone) await expectTapTarget(addTime);
  await shoot(page, info, 'day');
  await addTime.click();
  await expect(starts(page)).toHaveValue('');
  await expect(starts(page)).toBeFocused();
  await expect(kind(page, 'Set time')).toHaveAttribute('aria-pressed', 'true');
  await expect(slider).toHaveAttribute('aria-valuetext', '30m');
  // The slider's track keeps its length and place whatever the value reads, and the label its one line.
  const thirty = await estimateRow(page);
  expect(thirty.lines, 'Time estimate on one line at 30m').toBe(1);
  expect(Math.abs(thirty.x - none.x), "the track's start").toBeLessThanOrEqual(0.5);
  expect(Math.abs(thirty.width - none.width), "the track's length").toBeLessThanOrEqual(0.5);
  const clearTime = sheet(page).getByRole('button', { name: 'Clear time' });
  // A set time is one time: Add end time waits for its start.
  await expect(ends(page)).toHaveCount(0);
  await expect(addEnd(page)).toHaveCount(0);
  await set(starts(page), '09:00');
  await expect(sheet(page).getByText('Tomorrow, 9am to 9:30am', { exact: true })).toBeVisible();
  await addEnd(page).click();
  await expect(ends(page)).toBeFocused();
  await expect(ends(page)).toHaveValue('09:30');
  for (const field of [day(page), kind(page, 'Time range'), kind(page, 'Set time'), starts(page), ends(page), clearTime]) if (phone) await expectTapTarget(field);
  await shoot(page, info, 'picked');

  // Ends at sets the estimate, and the line follows.
  await set(ends(page), '10:00');
  await expect(slider).toHaveAttribute('aria-valuetext', '1h');
  await expect(sheet(page).getByText('Tomorrow, 9am to 10am', { exact: true })).toBeVisible();
  await set(ends(page), '09:30');
  await expect(slider).toHaveAttribute('aria-valuetext', '30m');
});

test('a clash warns with Next free time, and Save places the block over it with Undo', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  await open(page, phone);
  await capture(page, phone);
  await name(page).fill('Call the bank');
  await dayAndTime(page, '2026-12-01', '14:00');
  await expect(sheet(page).getByText('Overlaps Team sync by 30m.', { exact: true })).toBeVisible();
  const nextFree = sheet(page).getByRole('button', { name: 'Next free time, 3pm' });
  await expect(nextFree).toBeVisible();
  if (phone) await expectTapTarget(nextFree);
  await expect(sheet(page).getByRole('button', { name: 'Save' })).toHaveAccessibleDescription('Today, 2pm to 2:30pm Overlaps Team sync by 30m.');
  await shoot(page, info, 'clash');

  // Next free time moves Starts at there, and focus to Starts at, or on phone to the line.
  await nextFree.click();
  await expect(starts(page)).toHaveValue('15:00');
  if (phone) await expect(sheet(page).locator('p.capwhen[tabindex]')).toBeFocused();
  else await expect(starts(page)).toBeFocused();

  // Saved over the clash, it's kept beside Team sync, as a hold keeps an overlap, and drawn on Today.
  await set(starts(page), '14:00');
  await expect(sheet(page).getByText('Overlaps Team sync by 30m.', { exact: true })).toBeVisible();
  await sheet(page).getByRole('button', { name: 'Save' }).click();
  await expect(sheet(page)).toHaveCount(0);
  const toast = page.locator('.toast');
  await expect(toast).toContainText('Saved to Inbox, 2pm to 2:30pm');
  await expect(toast.getByRole('button', { name: 'Undo' })).toBeFocused();
  await expect(toast.getByRole('button', { name: 'Undo' })).toHaveAccessibleDescription(/^Saved to Inbox, 2pm to 2:30pm ?\. Call the bank, beside Team sync\.$/);
  const placed = page.getByRole('region', { name: "Today's timeline" }).getByText('Call the bank').first();
  await expect(placed).toBeVisible();
  await placed.scrollIntoViewIfNeeded();
  await shoot(page, info, 'saved');
  await toast.getByRole('button', { name: 'Undo' }).click();
  await expect(page.getByRole('region', { name: "Today's timeline" }).getByText('Call the bank')).toHaveCount(0);
});

test('Time opens on Set time, and Time range saves a time range on the day, with no block', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  await open(page, phone);
  await capture(page, phone);
  await name(page).fill('Pick up the parcel');
  await dayAndTime(page, '2026-12-04', '15:00');
  await expect(kind(page, 'Set time')).toHaveAttribute('aria-pressed', 'true');
  await shoot(page, info, 'time-startsat');
  if (phone) await expectTapTarget(addEnd(page));

  // The range starts on the set time's hours.
  await kind(page, 'Time range').click();
  await expect(startTime(page)).toHaveValue('15:00');
  await expect(endTime(page)).toHaveValue('15:30');
  await set(endTime(page), '17:00');
  await expect(sheet(page).getByText('Fri Dec 4, between 3pm and 5pm', { exact: true })).toBeVisible();
  if (phone) for (const field of [startTime(page), endTime(page), sheet(page).getByRole('button', { name: 'Clear time' })]) await expectTapTarget(field);
  await shoot(page, info, 'time-between');

  await sheet(page).getByRole('button', { name: 'Save' }).click();
  await expect(sheet(page)).toHaveCount(0);
  const toast = page.locator('.toast');
  await expect(toast).toContainText('Saved to Inbox, Fri Dec 4, between 3pm and 5pm');
  await expect(toast.getByRole('button', { name: 'Undo' })).toBeFocused();
});

test('the day and time line up: each field and its Clear button share a line and a height, and the Clear buttons are one above the other', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  if (phone) await page.setViewportSize({ width: 390, height: 844 });
  await open(page, phone);
  await capture(page, phone);
  await name(page).fill('Call the bank');
  await sheet(page).getByRole('button', { name: 'Add day', exact: true }).click();
  await set(day(page), '2026-12-17');
  const box = async (l: Locator) => (await l.boundingBox())!;
  const near = (a: number, b: number, what: string) => expect(Math.abs(a - b), what).toBeLessThanOrEqual(0.5);
  const level = (a: { y: number; height: number }, b: { y: number; height: number }) => {
    near(a.y, b.y, 'the same top');
    near(a.height, b.height, 'the same height');
  };
  const right = (b: { x: number; width: number }) => b.x + b.width;
  /** Where a quiet button's plus starts, past only the button's own 1px border, as a field's text is past its border. */
  const plus = (button: Locator) => box(button.locator('svg'));
  const flush = async (button: Locator, x: number, what: string) => expect(Math.abs((await plus(button)).x - x), what).toBeLessThanOrEqual(1);
  const clearDay = sheet(page).getByRole('button', { name: 'Clear day' });
  const addTime = sheet(page).getByRole('button', { name: 'Add time', exact: true });
  const label = (words: string) => sheet(page).getByText(words, { exact: true });
  level(await box(dayShown(page)), await box(clearDay));
  // Add time under Day, its plus where Day's field starts.
  const [d0, cd0, a] = [await box(dayShown(page)), await box(clearDay), await box(addTime)];
  expect(a.y).toBeGreaterThanOrEqual(d0.y + d0.height);
  await flush(addTime, d0.x, 'Add time flush with Day');
  if (!phone) {
    // On desktop every control starts at the slider's edge: Day, and Add deadline's plus.
    near((await box(estimate(page))).x, d0.x, 'the slider where Day starts');
    await flush(sheet(page).getByRole('button', { name: 'Add deadline', exact: true }), d0.x, 'Add deadline flush with Day');
    // And Clear day ends where its track does.
    near(right(cd0), right(await box(estimate(page))), "Clear day's end at the track's");
  }
  await addTime.click();
  await set(starts(page), '18:00');
  // Day doesn't move as Time comes.
  const [d1, cd1] = [await box(dayShown(page)), await box(clearDay)];
  for (const [was, now] of [[d0, d1], [cd0, cd1]] as const) {
    near(now.x, was.x, 'the same left edge');
    near(now.width, was.width, 'the same width');
  }
  const clearTime = sheet(page).getByRole('button', { name: 'Clear time' });
  // A set time is one field, labelled over it, until Add end time.
  {
    const [s, ct] = [await box(starts(page)), await box(clearTime)];
    level(s, ct);
    near(s.x, d1.x, 'Starts at under Day');
    near(s.width, d1.width, 'Starts at as wide as Day');
    near((await box(label('Starts at'))).x, s.x, 'Starts at labelled over it');
    await flush(addEnd(page), s.x, 'Add end time flush with Starts at');
  }
  await addEnd(page).click();
  const [d, cd, s, e, ct, k] = await Promise.all([dayShown(page), clearDay, starts(page), ends(page), clearTime, time(page)].map(box));
  level(d!, cd!);
  for (const b of [e!, ct!]) level(s!, b);
  // The two ends share the line evenly, each labelled over it; Clear time is under Clear day, and Day, Time's choices and
  // Starts at start in one column, Time's choices as wide as the fields and Clear time.
  near(e!.width, s!.width, 'two even ends');
  near((await box(label('Ends at'))).x, e!.x, 'Ends at labelled over it');
  near(right(ct!), right(cd!), 'Clear time under Clear day');
  for (const b of [k!, s!]) near(b.x, d!.x, 'one left edge');
  near(right(k!), right(ct!), "Time's choices to Clear time's end");
  // Day's and Time's labels start in one column too.
  const [dl, tl] = [await box(label('Day')), await box(label('Time'))];
  near(dl.x, tl.x, "Day's and Time's labels");
  near(dl.x, d!.x, 'Day labelled over it');
  await shoot(page, info, 'aligned');
});

test("an end on the estimate's 5 minutes, such as 3:50pm, saves as the block's end", async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  await open(page, phone);
  await capture(page, phone);
  await name(page).fill('Pick up the parcel');
  await dayAndTime(page, '2026-12-04', '15:00');
  await addEnd(page).click();
  await set(ends(page), '15:50');
  await expect(estimate(page)).toHaveAttribute('aria-valuetext', '50m');
  await sheet(page).getByRole('button', { name: 'Save' }).click();
  await expect(sheet(page)).toHaveCount(0);
  await expect(page.locator('.toast')).toContainText('Saved to Inbox, Fri Dec 4, 3pm to 3:50pm');
});

test('phone at the largest text: Time and the range’s two ends stack in the sheet, with no sideways scroll', async ({ page }, info) => {
  test.skip(info.project.name !== 'phone', "the phone's text sizes");
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page, true);
  await textSize(page, 53);
  await capture(page, true);
  await name(page).fill('Pick up the parcel');
  await dayAndTime(page, '2026-12-01', '15:00');
  await kind(page, 'Time range').click();
  await set(endTime(page), '17:00');
  const line = sheet(page).getByText('Today, between 3pm and 5pm', { exact: true });
  await expect(line).toBeVisible();
  const s = sheet(page);
  expect(await s.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  const edge = (await s.boundingBox())!;
  for (const control of [day(page), time(page), startTime(page), endTime(page), sheet(page).getByRole('button', { name: 'Clear time' }), line]) {
    await control.scrollIntoViewIfNeeded();
    const b = (await control.boundingBox())!;
    expect(b.x).toBeGreaterThanOrEqual(edge.x);
    expect(b.x + b.width).toBeLessThanOrEqual(edge.x + edge.width + 0.5);
  }
  // Time under Day, and the end under the start.
  const [d, t] = [(await day(page).boundingBox())!, (await time(page).boundingBox())!];
  expect(t.y).toBeGreaterThan(d.y + d.height - 1);
  const [from, to] = [(await startTime(page).boundingBox())!, (await endTime(page).boundingBox())!];
  expect(to.y).toBeGreaterThan(from.y + from.height - 1);
  await time(page).scrollIntoViewIfNeeded();
  await shoot(page, info, 'time-between-largest');
});

test('a day and time typed in the name is offered, and taking it fills Day and Starts at with those words out of the name', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  await open(page, phone);
  await capture(page, phone);
  await name(page).fill('Dentist Thursday 3pm');
  // Offered once typing pauses.
  const offer = sheet(page).getByRole('button', { name: 'Add this day and time: Thu Dec 3, 3pm' });
  await expect(offer).toBeVisible();
  await expect(sheet(page).getByText('Thu Dec 3, 3pm?', { exact: true })).toBeVisible();
  if (phone) await expectTapTarget(offer);
  await shoot(page, info, 'offer');
  await offer.click();
  await expect(day(page)).toHaveValue('2026-12-03');
  await expect(starts(page)).toHaveValue('15:00');
  await expect(name(page)).toHaveValue('Dentist');
  await sheet(page).getByRole('button', { name: 'Save' }).click();
  await expect(page.locator('.toast')).toContainText('Saved to Inbox, Thu Dec 3, 3pm to 3:30pm');
});

const LONG = 'Ask the bakery on the corner about the sourdough class for beginners and what to bring along';
const typing = (page: Page) =>
  name(page).evaluate((el: HTMLInputElement) => ({ before: el.value.slice(0, el.selectionStart!), at: [el.selectionStart, el.selectionEnd], left: el.scrollLeft, toEnd: el.scrollWidth - el.clientWidth - el.scrollLeft }));

test('a day taken while typing a long name leaves the cursor after the last word, in view, to type on', async ({ page }, info) => {
  await open(page, info.project.name === 'phone');
  await capture(page, info.project.name === 'phone');
  await name(page).click();
  await page.keyboard.type(`${LONG} tomorrow`);
  await sheet(page).getByRole('button', { name: /^Add this day and time: Tomorrow$/ }).click();
  await expect(name(page)).toHaveValue(LONG);
  await expect(day(page)).toHaveValue('2026-12-02');
  await expect(name(page)).toBeFocused();
  expect(await typing(page)).toMatchObject({ before: LONG, at: [LONG.length, LONG.length] });
  expect((await typing(page)).left).toBeGreaterThan(50);
  expect((await typing(page)).toEnd).toBeLessThan(2);
  await shoot(page, info, 'typing-on');
  await page.keyboard.type(' by phone');
  await expect(name(page)).toHaveValue(`${LONG} by phone`);
});

test('a day and time taken with the cursor inside the name leaves it between the same words', async ({ page }, info) => {
  await open(page, info.project.name === 'phone');
  await capture(page, info.project.name === 'phone');
  await name(page).click();
  await page.keyboard.type(`Tomorrow 4pm ${LONG}`);
  for (let i = 0; i < ' and what to bring along'.length; i++) await page.keyboard.press('ArrowLeft');
  await sheet(page).getByRole('button', { name: /^Add this day and time: Tomorrow, 4pm$/ }).click();
  await expect(name(page)).toHaveValue(LONG);
  await expect(starts(page)).toHaveValue('16:00');
  await expect(name(page)).toBeFocused();
  expect((await typing(page)).before).toMatch(/for beginners$/);
  await page.keyboard.type(' on Saturdays');
  await expect(name(page)).toHaveValue(LONG.replace('for beginners', 'for beginners on Saturdays'));
});

test('a deadline typed in the name is offered, and taken fills Day with Deadline on and no time, and saves it', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  await open(page, phone);
  await capture(page, phone);
  await name(page).fill('Renew the car insurance by Friday');
  const offer = sheet(page).getByRole('button', { name: 'Add this deadline: Due Fri Dec 4' });
  await expect(offer).toBeVisible();
  await expect(sheet(page).getByText('Due Fri Dec 4?', { exact: true })).toBeVisible();
  // Add day waits while the offer shows.
  await expect(sheet(page).getByRole('button', { name: 'Add day', exact: true })).toHaveCount(0);
  if (phone) await expectTapTarget(offer);
  await shoot(page, info, 'offer-deadline');
  await offer.click();
  const deadline = sheet(page).getByLabel('Deadline', { exact: true });
  await expect(deadline).toHaveValue('2026-12-04');
  await expect(day(page)).toHaveCount(0);
  await expect(sheet(page).getByText('Due Fri Dec 4', { exact: true })).toBeVisible();
  // Still in the name, as it was: a date field in focus opens iOS's calendar over the sheet.
  await expect(name(page)).toBeFocused();
  await expect(name(page)).toHaveValue('Renew the car insurance');
  if (phone) await expectTapTarget(deadline);
  await shoot(page, info, 'deadline');
  await sheet(page).getByRole('button', { name: 'Save' }).click();
  await expect(page.locator('.toast')).toContainText('Saved to Inbox, due Fri Dec 4');
});

test('a time range typed in the name is offered with its hours, and taken opens Time range on them', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  await open(page, phone);
  await capture(page, phone);
  await name(page).fill('Pick up the parcel between 3 and 5');
  const offer = sheet(page).getByRole('button', { name: 'Add this day and time: Today, 3pm to 5pm' });
  await expect(offer).toBeVisible();
  await expect(sheet(page).getByText('Today, 3pm to 5pm?', { exact: true })).toBeVisible();
  await shoot(page, info, 'offer-between');
  await offer.click();
  await expect(kind(page, 'Time range')).toHaveAttribute('aria-pressed', 'true');
  await expect(startTime(page)).toHaveValue('15:00');
  await expect(endTime(page)).toHaveValue('17:00');
  await expect(sheet(page).getByText('Today, between 3pm and 5pm', { exact: true })).toBeVisible();
  await expect(name(page)).toHaveValue('Pick up the parcel');
  await shoot(page, info, 'offer-between-taken');
  await sheet(page).getByRole('button', { name: 'Save' }).click();
  await expect(page.locator('.toast')).toContainText('Saved to Inbox, today, between 3pm and 5pm');

  // After 2pm: a range with one end.
  await capture(page, phone);
  await name(page).fill('Call Sam after 2pm');
  await sheet(page).getByRole('button', { name: 'Add this day and time: Today, after 2pm' }).click();
  await expect(startTime(page)).toHaveValue('14:00');
  await expect(endTime(page)).toHaveValue('');
  await expect(sheet(page).getByText('Today, after 2pm', { exact: true })).toBeVisible();
});

test('phone at the largest text: the offers wrap, and the Deadline field fits, with no sideways scroll', async ({ page }, info) => {
  test.skip(info.project.name !== 'phone', "the phone's text sizes");
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page, true);
  await textSize(page, 53);
  await capture(page, true);
  const s = sheet(page);
  const inside = async (control: Locator) => {
    await control.scrollIntoViewIfNeeded();
    const [b, edge] = [(await control.boundingBox())!, (await s.boundingBox())!];
    expect(b.x).toBeGreaterThanOrEqual(edge.x);
    expect(b.x + b.width).toBeLessThanOrEqual(edge.x + edge.width + 0.5);
    expect(await s.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  };
  await name(page).fill('Pick up the parcel between 3 and 5');
  const between = s.getByRole('button', { name: 'Add this day and time: Today, 3pm to 5pm' });
  await inside(between);
  await shoot(page, info, 'offer-between-largest');
  await name(page).fill('Renew the car insurance by Friday');
  const due = s.getByRole('button', { name: 'Add this deadline: Due Fri Dec 4' });
  await inside(due);
  await shoot(page, info, 'offer-deadline-largest');
  await due.click();
  const deadline = s.getByLabel('Deadline', { exact: true });
  await expect(deadline).toHaveValue('2026-12-04');
  await inside(deadline);
  await shoot(page, info, 'deadline-largest');
});

test('sent to One offs with a day and time, the one off takes the day as its date and the start as its time of day, and its block is placed', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  await open(page, phone);
  await capture(page, phone);
  await name(page).fill('Renew the car tax');
  await sheet(page).getByRole('button', { name: 'Add details' }).click();
  await sendTo(page, 'One offs');
  await sheet(page).getByRole('button', { name: 'Hide details' }).click();
  await dayAndTime(page, '2026-12-02', '10:00');
  await expect(sheet(page).getByText('Tomorrow, 10am to 10:30am', { exact: true })).toBeVisible();
  await shoot(page, info, 'oneoff');
  await sheet(page).getByRole('button', { name: 'Add task' }).click();
  await expect(page.locator('.toast')).toContainText('Saved to One offs, Tomorrow, 10am to 10:30am');
  const nav = page.getByRole('navigation', { name: 'Main' });
  if (phone) {
    await nav.getByRole('button', { name: 'More' }).click();
    await page.getByRole('button', { name: /^One offs/ }).click();
  } else await nav.getByRole('button', { name: 'One offs' }).click();
  const oneOffs = pane(page, 'One offs');
  await expect(oneOffs.getByRole('heading', { name: 'One offs', level: 1 })).toBeVisible();
  await expect(oneOffs.getByText('Renew the car tax')).toBeVisible();
  await expect(oneOffs.getByText('Dec 2, 10am, 30m', { exact: true })).toBeVisible();
  await shoot(page, info, 'oneoff-saved');
});

test('phone at 390×844: in the clash, with the keyboard up, Save stays in reach at the foot of the sheet', async ({ page }, info) => {
  test.skip(info.project.name !== 'phone', 'The keyboard is a phone matter');
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page, true);
  await capture(page, true);
  await name(page).fill('Call the bank');
  await dayAndTime(page, '2026-12-01', '14:00');
  await expect(sheet(page).getByText('Overlaps Team sync by 30m.', { exact: true })).toBeVisible();
  // A browser can't open a keyboard in a test, so this sets what app/keyboard.ts would, as the name is edited again.
  const keyboard = 336;
  await page.evaluate((px) => document.documentElement.style.setProperty('--keyboard', `${px}px`), keyboard);
  await name(page).focus();
  const save = sheet(page).getByRole('button', { name: 'Save' });
  await expect.poll(async () => Math.round((await sheet(page).boundingBox())!.y + (await sheet(page).boundingBox())!.height)).toBe(844 - keyboard);
  await expect(save).toBeInViewport();
  const box = (await save.boundingBox())!;
  expect(box.y + box.height).toBeLessThanOrEqual(844 - keyboard);
  await expectTapTarget(save);
  await page.screenshot({ path: info.outputPath('capture-time-clash-keyboard-phone.png') });
  // Scrolled to its end, Next free time comes out from under Save.
  await sheet(page).evaluate((el) => (el.scrollTop = el.scrollHeight));
  const nextFree = sheet(page).getByRole('button', { name: 'Next free time, 3pm' });
  await expect(nextFree).toBeInViewport();
  expect((await nextFree.boundingBox())!.y + (await nextFree.boundingBox())!.height).toBeLessThanOrEqual((await save.boundingBox())!.y + 0.5);
});

test('phone at 375×667 with a task you have matching the name: Add day closes the list, and Time, the row and Save sit above the keyboard', async ({ page }, info) => {
  test.skip(info.project.name !== 'phone', 'The keyboard is a phone matter');
  await page.setViewportSize({ width: 375, height: 667 });
  await open(page, true, [...records, { type: 'task', id: 'i3', fields: { kind: 'inbox', title: 'Call the plumber' } }]);
  await capture(page, true);
  await name(page).fill('Call the');
  await expect(sheet(page).getByRole('listbox')).toBeVisible();
  await sheet(page).getByRole('button', { name: 'Add day', exact: true }).click();
  await expect(sheet(page).getByRole('listbox')).toHaveCount(0);
  await set(day(page), '2026-12-01');
  await sheet(page).getByRole('button', { name: 'Add time', exact: true }).click();
  await set(starts(page), '15:00');
  const keyboard = 291;
  await page.evaluate((px) => document.documentElement.style.setProperty('--keyboard', `${px}px`), keyboard);
  await name(page).focus();
  await expect.poll(async () => Math.round((await sheet(page).boundingBox())!.y + (await sheet(page).boundingBox())!.height)).toBe(667 - keyboard);
  // Time estimate is back under the name, where the list had put it in Add details, and the line beside it agrees.
  const slider = estimate(page);
  await expect(slider).toHaveAttribute('aria-valuetext', '30m');
  expect((await slider.boundingBox())!.y).toBeLessThan((await starts(page).boundingBox())!.y);
  await expect(sheet(page).getByText('Today, 3pm to 3:30pm', { exact: true })).toBeAttached();
  const save = sheet(page).getByRole('button', { name: 'Save' });
  await expect(save).toBeInViewport();
  expect((await save.boundingBox())!.y + (await save.boundingBox())!.height).toBeLessThanOrEqual(667 - keyboard);
  await page.screenshot({ path: info.outputPath('capture-time-match-keyboard-phone.png') });
});

test('phone at the largest text: the clash wraps with no sideways scroll, Day and Starts at stack, and Save stays at the foot', async ({ page }, info) => {
  test.skip(info.project.name !== 'phone', "the phone's text sizes");
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page, true);
  await textSize(page, 53);
  await capture(page, true);
  await name(page).fill('Call the bank');
  await dayAndTime(page, '2026-12-01', '14:00');
  const warning = sheet(page).getByText('Overlaps Team sync by 30m.', { exact: true });
  await expect(warning).toBeVisible();
  const s = sheet(page);
  expect(await s.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  // Stacked: Starts at under Day, both the sheet's width.
  const [d, t] = [(await day(page).boundingBox())!, (await starts(page).boundingBox())!];
  expect(t.y).toBeGreaterThan(d.y + d.height - 1);
  const edge = (await s.boundingBox())!;
  for (const line of [sheet(page).getByText('Today, 2pm to 2:30pm', { exact: true }), warning, sheet(page).getByRole('button', { name: 'Next free time, 3pm' })]) {
    await line.scrollIntoViewIfNeeded();
    const b = (await line.boundingBox())!;
    expect(b.x).toBeGreaterThanOrEqual(edge.x);
    expect(b.x + b.width).toBeLessThanOrEqual(edge.x + edge.width + 0.5);
  }
  const save = sheet(page).getByRole('button', { name: 'Save' });
  await expect(save).toBeInViewport();
  // Scrolled partway, what runs under Cancel and Save doesn't show in the sheet's foot below them: their row's shadow,
  // in the sheet's colour, reaches the sheet's bottom edge.
  const uncovered = await save.evaluate((el) => {
    const row = el.closest('.capbtns')!;
    const [, y, , spread] = getComputedStyle(row).boxShadow.match(/-?[\d.]+px/g)!.map(parseFloat);
    return el.closest('.sheet')!.getBoundingClientRect().bottom - (row.getBoundingClientRect().bottom + y! + spread!);
  });
  expect(uncovered).toBeLessThanOrEqual(0.5);
  await page.screenshot({ path: info.outputPath('capture-time-clash-largest-phone-light.png') });
  // Scrolled to its end, the last action ends above Save rather than under it.
  await s.evaluate((el) => (el.scrollTop = el.scrollHeight));
  const last = sheet(page).getByRole('button', { name: 'Add details' });
  await expect(last).toBeInViewport();
  expect((await last.boundingBox())!.y + (await last.boundingBox())!.height).toBeLessThanOrEqual((await save.boundingBox())!.y + 0.5);
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.screenshot({ path: info.outputPath('capture-time-clash-largest-phone-dark.png') });
});

test('phone at every text size: Day, Starts at and Ends at show their whole date and time, with Clear day over Clear time beside or under them', async ({ page }, info) => {
  test.skip(info.project.name !== 'phone', "the phone's text sizes");
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page, true);
  await capture(page, true);
  await name(page).fill('Call the bank');
  await dayAndTime(page, '2026-12-02', '21:45');
  await addEnd(page).click();
  const s = sheet(page);
  const [clearDay, clearTime] = ['Clear day', 'Clear time'].map((n) => s.getByRole('button', { name: n }));
  // The iPhone's text sizes as body text, from the default to the largest accessibility size.
  for (const body of [17, 19, 21, 23, 28, 33, 40, 47, 53]) {
    await textSize(page, body);
    for (const field of [dayShown(page).locator('.pickvalue'), starts(page), ends(page)]) {
      // The value may run into the field's inner padding, never past it, where the field would cut it off.
      const cut = await field.evaluate((el) => el.scrollWidth - el.clientWidth - parseFloat(getComputedStyle(el).paddingRight));
      expect(cut, `${(await field.getAttribute('name')) ?? 'the day'} at ${body}pt`).toBeLessThanOrEqual(0);
    }
    expect(await s.evaluate((el) => el.scrollWidth - el.clientWidth), `at ${body}pt`).toBeLessThanOrEqual(1);
    // Beside their fields or under them, the Clear buttons stay one over the other, never taller than a field.
    const [cd, ct, e] = [(await clearDay!.boundingBox())!, (await clearTime!.boundingBox())!, (await ends(page).boundingBox())!];
    expect(Math.abs(cd.x + cd.width - (ct.x + ct.width)), `Clear day over Clear time at ${body}pt`).toBeLessThanOrEqual(0.5);
    for (const b of [cd, ct]) expect(b.height, `a Clear button no taller than a field at ${body}pt`).toBeLessThanOrEqual(e.height + 0.5);
  }
  await shoot(page, info, 'every-size-largest');
});

for (const size of ['usual', 'largest'] as const) {
  test(`a task with a day, a time and a milestone, at the ${size} text: the milestone is in the one list of places, whole in its field, and Add task keeps all three`, async ({ page }, info) => {
    const phone = info.project.name === 'phone';
    test.skip(size === 'largest' && !phone, "the phone's text sizes");
    await open(page, phone);
    if (size === 'largest') await textSize(page, 53);
    await capture(page, phone);
    const s = sheet(page);
    await name(page).fill('Measure the wall');
    await dayAndTime(page, '2026-12-02', '09:00');
    await s.getByRole('button', { name: 'Add details' }).click();
    await sendTo(page, 'Order the cabinets, in Kitchen renovation');
    const to = s.getByRole('button', { name: 'Send to, Kitchen renovation, Order the cabinets' });
    await to.scrollIntoViewIfNeeded();
    await shoot(page, info, `milestone-${size}`);
    expect(await to.evaluate((el) => el.scrollWidth - el.clientWidth), 'the place whole in its field').toBeLessThanOrEqual(0);
    expect(await s.evaluate((el) => el.scrollWidth - el.clientWidth), 'no sideways scroll').toBeLessThanOrEqual(1);

    await s.getByRole('button', { name: 'Add task' }).click();
    await expect(page.locator('.toast')).toContainText('Saved to Kitchen renovation, Order the cabinets, Tomorrow, 9am to 9:30am');
  });
}

test('desktop with a long project and milestone in Send to and the row open: Cancel and Save stay on one line', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', "the desktop's foot");
  await open(page, false);
  await capture(page, false);
  await name(page).fill('Measure the wall');
  await dayAndTime(page, '2026-12-01', '15:00');
  await sheet(page).getByRole('button', { name: 'Add details' }).click();
  await sendTo(page, 'Order the cabinets, in Kitchen renovation');
  await sheet(page).getByRole('button', { name: 'Hide details' }).click();
  await expect(sheet(page).getByRole('button', { name: 'Kitchen renovation, Order the cabinets, change' })).toBeVisible();
  // The details ease shut, and the foot is measured where it rests once they've gone.
  await expect(sheet(page).getByRole('button', { name: /^Send to, / })).toHaveCount(0);
  const cancel = (await sheet(page).getByRole('button', { name: 'Cancel' }).boundingBox())!;
  const save = (await sheet(page).getByRole('button', { name: 'Add task' }).boundingBox())!;
  expect(Math.abs(cancel.y - save.y)).toBeLessThanOrEqual(1);
  expect(save.x).toBeGreaterThan(cancel.x);
  await shoot(page, info, 'project');
});

test("desktop: Day is picked from the calendar, by keyboard too, and typing leaves it; Starts at takes a time typed part by part", async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', "Chromium's date and time fields");
  await open(page, false);
  await capture(page, false);
  await name(page).fill('Call the bank');
  await sheet(page).getByRole('button', { name: 'Add day', exact: true }).click();
  await expect(dayShown(page)).toBeFocused();
  for (const key of '01052027') await page.keyboard.press(key);
  await expect(day(page)).toHaveValue('');
  // Enter opens the browser's own calendar on today, where the arrows move and Enter picks the day. Then focus is back in
  // the name, where Enter saves rather than opening the calendar again.
  await page.keyboard.press('Enter');
  await expect(async () => {
    await page.keyboard.press('ArrowRight');
    await expect(day(page)).not.toHaveValue('', { timeout: 200 });
  }).toPass();
  await expect(dayShown(page)).not.toHaveText('Choose a day');
  await page.keyboard.press('Enter');
  await expect(name(page)).toBeFocused();
  await day(page).fill('2027-01-05');
  await expect(dayShown(page)).toHaveText(/^Tue Jan 5/);
  await sheet(page).getByRole('button', { name: 'Add time', exact: true }).click();
  await expect(starts(page)).toBeFocused();
  // The hour, the minutes and PM, each a key at a time.
  for (const key of ['2', '4', '5', 'P']) await page.keyboard.press(key);
  await expect(starts(page)).toHaveValue('14:45');
  await expect(sheet(page).getByText(/^Tue Jan 5.*, 2:45pm to 3:15pm$/)).toBeVisible();
  // Leaving the fields writes back what gets placed, which is what was typed.
  await name(page).focus();
  await expect(day(page)).toHaveValue('2027-01-05');
  await expect(starts(page)).toHaveValue('14:45');
  await page.keyboard.press('Enter');
  await expect(page.locator('.toast')).toContainText(/^Saved to Inbox, Tue Jan 5.*, 2:45pm to 3:15pm/);
});

// Desktop at a laptop's size, a smaller one, and the smallest the Mac app's window goes; and the phone.
for (const [device, width, height] of [
  ['desktop', 1440, 900],
  ['desktop', 1280, 720],
  ['desktop', 900, 600],
  ['phone', 390, 844],
] as const) {
  test(`${device}: with everything filled at ${width} by ${height}, Capture stays in the window with Cancel and Save in view`, async ({ page }, info) => {
    test.skip(info.project.name !== device, `${device}'s sizes`);
    const phone = device === 'phone';
    await page.setViewportSize({ width, height });
    await open(page, phone);
    await capture(page, phone);
    await name(page).fill('Call the bank');
    await sheet(page).getByRole('button', { name: 'Add details' }).click();
    await expectCaptureFits(page);
    await dayAndTime(page, '2026-12-03', '09:00');
    await addEnd(page).click();
    await set(ends(page), '10:30');
    const notes = sheet(page).getByRole('textbox', { name: 'Description' });
    await notes.fill(Array.from({ length: 40 }, (_, i) => `Ask about the loan, part ${i + 1}.`).join('\n'));
    await expectCaptureFits(page);
    await page.screenshot({ path: info.outputPath(`capture-fits-${device}-${width}x${height}.png`) });
    await sheet(page).getByRole('button', { name: 'Save' }).click();
    await expect(sheet(page)).toHaveCount(0);
    await expect(page.locator('.toast')).toContainText('9am to 10:30am');
  });
}
