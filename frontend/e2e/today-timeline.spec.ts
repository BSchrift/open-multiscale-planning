// Today's timeline beyond moving a block, which today.spec.ts has: Calendar or List, the calendar's zoom, and changing
// a block's length, both one still to come and the one under way.

import { expect, test } from './platform';
import type { Page } from '@playwright/test';
import { expectCaptureFits, expectTapTarget, grabMouse, openSeeded, sendTo, settled as screensLoaded, touchDrag, withClockStill } from './seed';
import { openBlock, phoneView, showNow, todayRead } from './today';
import type { Seed } from './seed';

test.use({ timezoneId: 'America/Chicago' });

const NOW = new Date('2026-11-02T20:00:00Z'); // Monday 2pm in Chicago.
const at = (time: string) => {
  const [h, m] = time.split(':').map(Number);
  // Chicago is six hours behind UTC in November.
  return new Date(Date.UTC(2026, 10, 2, h! + 6, m ?? 0)).toISOString().replace('.000Z', 'Z');
};

const planned: Seed = { type: 'week_plan', id: 'week:2026-11-02', fields: { week_start: '2026-11-02', finished_at: at('08:00') } };
const project: Seed = { type: 'project', id: 'p', fields: { title: 'Annual report', state: 'active', start: '2026-10-01', end: '2026-12-31' } };
const report: Seed = { type: 'task', id: 't1', fields: { kind: 'project', project_id: 'p', title: 'Write the report', estimate_min: 180 } };
const fence: Seed = { type: 'task', id: 't2', fields: { kind: 'one_off', title: 'Paint the fence', estimate_min: 90 } };
const piano: Seed = { type: 'practice', id: 'pr', fields: { title: 'Piano practice', target_min: 30, per: 'day', state: 'active' } };
const block = (id: string, work: Record<string, unknown>, from: string, to: string, extra: Record<string, unknown> = {}): Seed => ({
  type: 'time_block',
  id,
  fields: { ...work, start: at(from), end: at(to), tz: 'America/Chicago', ...extra },
});

// The clock runs on from 2pm, as in today.spec.ts's drag tests.
async function open(page: Page, records: Seed[]) {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.clock.install({ time: NOW });
  await openSeeded(page, records);
  return errors;
}

/**
 * What's above the day changes height once it has read the week, so blocks are measured after that. With no stretch
 * planned yet, Today also makes the first stretch's planning task once it has drawn, and that row comes in above the
 * day after Unscheduled's line can, moving the day down the page: so it's waited for too, as in today.spec.ts.
 */
const settled = async (page: Page) => {
  await todayRead(page);
  await expect(page.getByRole('region', { name: 'Plan your first stretch' })).toBeVisible();
};

test('the timeline switches to a list of the day in order, whose practice opens its popup, and the choice lasts after a reload', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  const calendar: Seed = {
    type: 'calendar',
    id: 'calendar',
    fields: { connected: true, events: [{ id: 'e1', calendar: 'g1', title: 'Quiz night', start: at('19:00'), end: at('20:00') }] },
  };
  const done: Seed = { type: 'block_outcome', id: 'outcome:b1', fields: { result: 'done', answered_at: at('10:00') } };
  const errors = await open(page, [
    planned,
    project,
    report,
    fence,
    piano,
    calendar,
    block('b1', { task_id: 't1' }, '09:00', '10:00'),
    done,
    block('b2', { task_id: 't2' }, '16:00', '17:30'),
    block('b3', { practice_id: 'pr' }, '18:00', '18:30'),
  ]);
  const timeline = page.getByRole('region', { name: "Today's timeline" });
  const views = timeline.getByRole('group', { name: 'Timeline view' });
  const [calendarView, listView] = [views.getByRole('button', { name: 'Calendar' }), views.getByRole('button', { name: 'List' })];
  // On phone the view is in Today's menu.
  if (phone) await phoneView(page, 'Show as a list');
  else {
    await expect(calendarView).toHaveAttribute('aria-pressed', 'true');
    await listView.click();
    await expect(listView).toHaveAttribute('aria-pressed', 'true');
    await expect(calendarView).toHaveAttribute('aria-pressed', 'false');
  }
  await expect(timeline.getByRole('group', { name: 'Calendar zoom' })).toHaveCount(0);

  // Each block and event in order of time; phone says a block's time, title and length, with free time between and a Now
  // row, and desktop its range and project.
  const rows = timeline.locator(phone ? '.tdlist > .tlrow' : '.tllist > *');
  if (phone) {
    await expect(rows).toHaveText([
      /^9am\s*Write the report\s*1h$/,
      /^Now\s*Free until 4pm, 2h$/,
      /^4pm\s*Next\s*Paint the fence\s*1h 30m$/,
      /^5:30pm\s*Free until 6pm, 30 min$/,
      /^6pm\s*Piano practice\s*30 min$/,
      /^6:30pm\s*Free until 7pm, 30 min$/,
      /^7pm\s*Quiz night\s*Busy, 1h\s*Quiz night, 7pm to 8pm, busy\.$/,
      /^8pm\s*Free until 10pm, 2h$/,
    ]);
    await expectTapTarget(timeline.getByRole('button', { name: 'Paint the fence, 4pm to 5:30pm, One off.' }));
    await expectTapTarget(timeline.getByRole('button', { name: 'Free until 6pm, 30 min, from 5:30pm. Add a task then' }));
  } else {
    await expect(rows).toHaveText([/^9am to 10am\s*Write the report\s*Annual report/, /^4pm to 5:30pm\s*Paint the fence\s*One off/, /^6pm to 6:30pm\s*Piano practice\s*Practice/, /^7pm to 8pm\s*Quiz night$/]);
  }
  await page.screenshot({ path: info.outputPath(`today-list-${info.project.name}.png`) });

  // A practice's session opens its popup, as it does on the calendar, on both layouts: on phone, a tap selects it and a
  // second opens it.
  await openBlock(page, timeline.getByRole('button', phone ? { name: /^Piano practice, 6pm to 6:30pm, Practice\./ } : { name: /^6pm to 6:30pm\s*Piano practice/ }), phone);
  const popup = page.getByRole('dialog', { name: 'Piano practice' });
  const section = popup.getByRole('region', { name: 'Time block' });
  await expect(section.getByText('Mon Nov 2, 6pm to 6:30pm')).toBeVisible();
  await expect(section.getByText(/^Practice:/)).toBeVisible();
  await popup.getByRole('button', { name: 'Cancel' }).click();
  await expect(popup).toHaveCount(0);

  // The choice is kept on this device.
  await page.reload();
  if (!phone) await expect(page.getByRole('region', { name: "Today's timeline" }).getByRole('button', { name: 'List' })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('region', { name: "Today's timeline" }).locator(phone ? '.tdlist > .tlrow' : '.tllist > *')).toHaveCount(phone ? 8 : 4);
  if (phone) {
    await phoneView(page, 'Show as a calendar');
    await expect(page.getByRole('region', { name: "Today's timeline" }).locator('.day')).toBeVisible();
  } else {
    await page.getByRole('region', { name: "Today's timeline" }).getByRole('button', { name: 'Calendar' }).click();
    await expect(page.getByRole('region', { name: "Today's timeline" }).getByRole('group', { name: 'Calendar zoom' })).toBeVisible();
  }
  expect(errors).toEqual([]);
});

test("Calendar | List keeps its height once every screen's code has loaded, so the timeline under it doesn't jump", async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  const errors = await open(page, [planned, fence, block('b2', { task_id: 't2' }, '16:00', '17:00')]);
  await settled(page);
  // On phone the view is in Today's menu, so it's the day itself that mustn't move.
  const view = phone ? page.locator('.day') : page.getByRole('region', { name: "Today's timeline" }).getByRole('group', { name: 'Timeline view' });
  const height = async () => (phone ? (await view.boundingBox())!.y : (await view.boundingBox())!.height);
  const first = await height();
  // The app loads each screen's code after it draws, and each brings its styles; Process's once made this 10px taller.
  await screensLoaded(page);
  expect(await height()).toBe(first);
  // A compact button and the control's padding on desktop.
  if (!phone) expect(first).toBe(44);
  expect(errors).toEqual([]);
});

test('zoom draws the calendar taller a step at a time and back, each button stopping at its end', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  const errors = await open(page, [planned, fence, block('b2', { task_id: 't2' }, '16:00', '17:00')]);
  await settled(page);
  const hour = page.getByRole(phone ? 'slider' : 'button', { name: /^Paint the fence, 4pm to 5pm/ });
  // An hour's block is an hour of the calendar, less a pixel of gap: 30, 48, 72 and 96 pixels an hour.
  const height = async () => Math.round((await hour.boundingBox())!.height);
  if (phone) {
    // In Today's menu, which offers only the steps there are. The phone's day opens at 72pt an hour.
    const menu = page.getByRole('button', { name: 'View and week' });
    expect(await height()).toBe(71);
    await phoneView(page, 'Zoom in');
    await expect.poll(height).toBe(95);
    await menu.click();
    await expect(page.getByRole('menuitem', { name: 'Zoom in' })).toHaveCount(0);
    await expectTapTarget(page.getByRole('menuitem', { name: 'Zoom out' }));
    await page.keyboard.press('Escape');
    await page.screenshot({ path: info.outputPath(`today-zoomed-${info.project.name}.png`) });
    for (const px of [72, 48, 30]) {
      await phoneView(page, 'Zoom out');
      await expect.poll(height).toBe(px - 1);
    }
    await menu.click();
    await expect(page.getByRole('menuitem', { name: 'Zoom out' })).toHaveCount(0);
    await expect(page.getByRole('menuitem', { name: 'Zoom in' })).toBeVisible();
    expect(errors).toEqual([]);
    return;
  }
  const zoom = page.getByRole('group', { name: 'Calendar zoom' });
  const [zoomIn, zoomOut] = [zoom.getByRole('button', { name: 'Zoom in' }), zoom.getByRole('button', { name: 'Zoom out' })];
  // Desktop opens at 48px an hour, a step in from the smallest.
  expect(await height()).toBe(47);
  await zoomOut.click();
  await expect.poll(height).toBe(29);
  await expect(zoomOut).toBeDisabled();
  for (const px of [48, 72, 96]) {
    await zoomIn.click();
    await expect.poll(height).toBe(px - 1);
  }
  await expect(zoomIn).toBeDisabled();
  await page.screenshot({ path: info.outputPath(`today-zoomed-${info.project.name}.png`) });
  for (const px of [72, 48, 30]) {
    await zoomOut.click();
    await expect.poll(height).toBe(px - 1);
  }
  await expect(zoomOut).toBeDisabled();
  await expect(zoomIn).toBeEnabled();
  expect(errors).toEqual([]);
});

test('a block still to come changes its length from its bottom edge, held first on phone, and Undo takes it back', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  const errors = await open(page, [planned, report, block('b1', { task_id: 't1' }, '16:00', '17:00')]);
  await settled(page);
  const b = page.getByRole(phone ? 'slider' : 'button', { name: /^Write the report, 4pm to 5pm/ });
  await b.scrollIntoViewIfNeeded();
  // Desktop's day draws 48px an hour, so 24px down is half an hour longer; the phone's 72pt, so 36.
  if (phone) {
    const grip = b.locator('.rz');
    const box = (await grip.boundingBox())!;
    await touchDrag(page, grip, { x: box.x + box.width / 2, y: box.y + box.height / 2 + 36 });
  } else {
    const edge = (await b.locator('.evh').boundingBox())!;
    const x = edge.x + edge.width / 2;
    await grabMouse(page, { x, y: edge.y + edge.height / 2 });
    await page.mouse.move(x, edge.y + edge.height / 2 + 12, { steps: 3 });
    await page.mouse.move(x, edge.y + edge.height / 2 + 24, { steps: 3 });
    await page.mouse.up();
  }
  await expect(page.getByText('Write the report is now 4pm to 5:30pm.')).toBeVisible();
  await expect(page.getByRole(phone ? 'slider' : 'button', { name: /^Write the report, 4pm to 5:30pm/ })).toBeVisible();
  // Changing its length is not a click: nothing opens.
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(page.getByRole(phone ? 'slider' : 'button', { name: /^Write the report, 4pm to 5pm/ })).toBeVisible();
  expect(errors).toEqual([]);
});

test('on desktop, Shift and the arrow keys change a block’s length a quarter hour at a time, never under 15 minutes, with one Undo', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'Phone has no arrow keys; VoiceOver moves a block as a slider');
  const errors = await open(page, [planned, report, block('b1', { task_id: 't1' }, '16:00', '16:45')]);
  await settled(page);
  const b = page.getByRole('button', { name: /^Write the report, 4pm to 4:45pm/ });
  await b.focus();
  await page.keyboard.press('Shift+ArrowDown');
  await expect(page.getByText('Write the report is now 4pm to 5pm.')).toBeVisible();
  for (let i = 0; i < 5; i++) await page.keyboard.press('Shift+ArrowUp');
  await expect(page.getByText('Write the report is now 4pm to 4:15pm.')).toBeVisible();
  const short = page.getByRole('button', { name: /^Write the report, 4pm to 4:15pm/ });
  await expect(short).toBeFocused();
  // Steps in a row are one change, so Undo goes back to before the first.
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(page.getByRole('button', { name: /^Write the report, 4pm to 4:45pm/ })).toBeVisible();
  expect(errors).toEqual([]);
});

test('the block under way keeps its start and changes only its end, from its edge or, on desktop, Shift and the arrow keys', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  const errors = await open(page, [planned, fence, block('b0', { task_id: 't2' }, '13:30', '15:00', { started_at: at('13:30') })]);
  await settled(page);
  // Under way, it's a button on phone too, since it no longer moves.
  const b = page.getByRole('button', { name: /^Now, Paint the fence, 1:30pm to 3pm, One off\./ });
  // Mid-screen, clear of the edges where a drag scrolls the day on.
  await b.evaluate((el) => el.scrollIntoView({ block: 'center' }));
  if (phone) {
    // Half an hour at the phone's 72pt.
    const grip = b.locator('.rz');
    const box = (await grip.boundingBox())!;
    await touchDrag(page, grip, { x: box.x + box.width / 2, y: box.y + box.height / 2 + 36 });
  } else {
    // Pressed in the middle, it doesn't move. Let go past its end, as one let go on it is a press that opens it.
    const mid = (await b.boundingBox())!;
    await page.mouse.move(mid.x + mid.width / 3, mid.y + mid.height / 2);
    await page.mouse.down();
    await page.mouse.move(mid.x + mid.width / 3, mid.y + mid.height + 8, { steps: 4 });
    await page.mouse.up();
    await expect(page.getByText(/^Paint the fence is now/)).toHaveCount(0);
    const edge = (await b.locator('.evh').boundingBox())!;
    const x = edge.x + edge.width / 2;
    await grabMouse(page, { x, y: edge.y + edge.height / 2 });
    await page.mouse.move(x, edge.y + edge.height / 2 + 12, { steps: 3 });
    await page.mouse.move(x, edge.y + edge.height / 2 + 24, { steps: 3 });
    await page.mouse.up();
  }
  await expect(page.getByText('Paint the fence is now 1:30pm to 3:30pm.')).toBeVisible();
  await expect((await showNow(page, phone)).getByText(phone ? '1:30pm to 3:30pm' : 'Now, 1:30pm to 3:30pm')).toBeVisible();
  if (!phone) {
    const longer = page.getByRole('button', { name: /^Now, Paint the fence, 1:30pm to 3:30pm/ });
    await longer.focus();
    // Plain arrows would move a block still to come; this one stays where it started.
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Shift+ArrowUp');
    await expect(page.getByText('Paint the fence is now 1:30pm to 3:15pm.')).toBeVisible();
  }
  expect(errors).toEqual([]);
});

test('an Inbox item’s block shows it isn’t sorted yet, on Today and on Week: a dashed edge, the inbox icon and the word Inbox', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  const item: Seed = { type: 'task', id: 'i1', fields: { kind: 'inbox', title: 'Book dentist' } };
  const errors = await open(page, [planned, item, block('bi', { task_id: 'i1' }, '17:45', '18:45')]);
  await settled(page);
  const drawn = page.getByRole(phone ? 'slider' : 'button', { name: 'Book dentist, Inbox, 5:45pm to 6:45pm.' });
  await drawn.scrollIntoViewIfNeeded();
  await expect(drawn).toHaveClass(/\bk-inbox\b/);
  await expect(drawn.locator('svg[data-icon="inbox"]')).toBeVisible();
  expect(await drawn.evaluate((el) => getComputedStyle(el).borderLeftStyle)).toBe('dashed');

  // The phone has no Week: Today's day is the week's day there, where the block says so in words too, and opens as any
  // block does.
  if (phone) {
    await expect(drawn).toContainText('Inbox, 5:45pm to 6:45pm');
    await openBlock(page, drawn, true);
    await expect(page.getByRole('dialog', { name: 'Book dentist' })).toBeVisible();
    expect(errors).toEqual([]);
    return;
  }
  await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'Week' }).click();
  const week = page.getByRole('button', { name: 'Book dentist, Mon Nov 2, 5:45pm to 6:45pm, Inbox.' });
  await week.scrollIntoViewIfNeeded();
  await expect(week).toHaveClass(/\bk-inbox\b/);
  await expect(week.locator('svg[data-icon="inbox"]')).toBeVisible();
  await week.click();
  await expect(page.getByRole('dialog', { name: 'Book dentist' })).toBeVisible();
  expect(errors).toEqual([]);
});

test('a block held on phone lifts with one light tap from the device; a mouse drag on desktop taps nothing', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  // A phone browser that can vibrate, as on Android, noting each one. WebKit has no vibrate of its own.
  await page.addInitScript(() => {
    const taps: unknown[] = [];
    Object.defineProperty(navigator, 'vibrate', { value: (pattern: unknown) => taps.push(pattern) > 0, configurable: true });
    Object.assign(window, { taps });
  });
  const errors = await open(page, [planned, report, block('b1', { task_id: 't1' }, '16:00', '17:00')]);
  await settled(page);
  await countRings(page);
  const b = page.getByRole(phone ? 'slider' : 'button', { name: /^Write the report, 4pm to 5pm/ });
  await b.scrollIntoViewIfNeeded();
  const box = (await b.boundingBox())!;
  // Desktop's day draws 48px an hour, so 24px down is half an hour later; the phone's 72pt, so 36.
  if (phone) await touchDrag(page, b, { x: box.x + box.width / 2, y: box.y + box.height / 2 + 36 });
  else {
    await grabMouse(page, { x: box.x + box.width / 3, y: box.y + box.height / 2 });
    await page.mouse.move(box.x + box.width / 3, box.y + box.height / 2 + 24, { steps: 4 });
    await page.mouse.up();
  }
  await expect(page.getByText('Write the report is now 4:30pm to 5:30pm.')).toBeVisible();
  expect(await page.evaluate(() => (window as unknown as { taps: unknown[] }).taps)).toEqual(phone ? [10] : []);
  // A hold on a block moves it: hold to create, which starts only on empty time, drafted nothing.
  expect(await rings(page)).toBe(0);
  await expect(page.locator('.cev.holddraft')).toHaveCount(0);
  await expect(page.getByRole('dialog', { name: 'Capture' })).toHaveCount(0);
  expect(errors).toEqual([]);
});


test('a mouse pressed on empty time and dragged draws the draft at once, down or up, a short drag a quarter hour, and Esc takes it away; on phone a finger that moves still scrolls', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  const errors = await open(page, [planned, report, block('b1', { task_id: 't1' }, '16:00', '17:00')]);
  await settled(page);
  await countRings(page);
  const draft = page.locator('.cev.holddraft');
  const capture = page.getByRole('dialog', { name: 'Capture' });

  if (phone) {
    // As before: a finger that moves before the hold drafts nothing, and one held still drafts an hour.
    const moved = await pressOnDay(page, '17:50', true);
    await page.evaluate(({ x, y }) => window.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerId: 7, pointerType: 'touch', isPrimary: true, clientX: x, clientY: y + 30 })), moved);
    await page.waitForTimeout(600);
    await letGo(page, { ...moved, y: moved.y + 30 }, true);
    await expect(draft).toHaveCount(0);
    await expect(capture).toHaveCount(0);
    const still = await pressOnDay(page, '17:50', true);
    await expect(draft).toHaveAttribute('title', '5:45pm to 6:45pm');
    await letGo(page, still, true);
    await expect(capture.getByText('Today, 5:45pm to 6:45pm')).toBeVisible();
    expect(errors).toEqual([]);
    return;
  }

  // The point on the day at a time, from 7am at 48px an hour, measured as it's used.
  await page.locator('.day').evaluate((el) => el.scrollIntoView({ block: 'center' }));
  const point = async (time: string, dx = 0) => {
    const [h, m] = time.split(':').map(Number);
    const box = (await page.locator('.day').boundingBox())!;
    return { x: box.x + box.width * 0.6 + dx, y: box.y + ((h! * 60 + m! - 420) / 60) * 48 };
  };
  const drag = async (from: string, to: string, dx = 0) => {
    const a = await point(from);
    const b = await point(to, dx);
    await page.mouse.move(a.x, a.y);
    await page.mouse.down();
    await page.mouse.move(b.x, b.y, { steps: 4 });
  };
  const cancelCapture = async () => {
    await page.keyboard.press('Escape');
    await expect(capture).toHaveCount(0);
    await expect(draft).toHaveCount(0);
  };

  // Down: the draft follows the mouse at once, from the press's quarter hour to the pointer's.
  await drag('17:50', '18:50');
  await expect(draft).toHaveAttribute('title', '5:45pm to 7pm');
  await expect(draft).toHaveClass(/\bs-placing\b/);
  await expect(capture).toHaveCount(0);
  await page.screenshot({ path: info.outputPath('today-drag-draft.png') });
  await page.mouse.up();
  await expect(capture.getByText('Today, 5:45pm to 7pm')).toBeVisible();
  await expect(capture.getByRole('combobox', { name: 'Capture to Inbox' })).toBeFocused();
  await expect(draft).toHaveAttribute('title', '5:45pm to 7pm');
  await page.screenshot({ path: info.outputPath('today-drag-capture.png') });
  await cancelCapture();

  // Up.
  await drag('19:20', '18:10');
  await expect(draft).toHaveAttribute('title', '6pm to 7:30pm');
  await page.mouse.up();
  await expect(capture.getByText('Today, 6pm to 7:30pm')).toBeVisible();
  await cancelCapture();

  // A drag that only just passes a click's wobble: the shortest block, a quarter hour.
  await drag('18:05', '18:05', 7);
  await expect(draft).toHaveAttribute('title', '6pm to 6:15pm');
  await page.mouse.up();
  await expect(capture.getByText('Today, 6pm to 6:15pm')).toBeVisible();
  await cancelCapture();

  // Esc while dragging takes it away, and letting go then opens nothing.
  await drag('18:05', '19:00');
  await expect(draft).toHaveCount(1);
  await page.keyboard.press('Escape');
  await expect(draft).toHaveCount(0);
  await page.mouse.up();
  await page.waitForTimeout(300);
  await expect(capture).toHaveCount(0);
  expect(await rings(page)).toBe(0);
  expect(errors).toEqual([]);
});

/**
 * Puts a pointer down on the day at a time: a finger on phone, a mouse on desktop. The day is measured in the same moment,
 * since what loads above it can still move it down the page. down scrolls the time to that share of the window's height
 * first. Returns where it pressed.
 */
async function pressOnDay(page: Page, time: string, phone: boolean, down?: number) {
  await page.locator('.day').evaluate((el) => el.scrollIntoView({ block: 'center' }));
  const [h, m] = time.split(':').map(Number);
  return page.evaluate(
    ({ minutes, pointerType, down }) => {
      // Where the drawn day says the time is: desktop's from 7am, the phone's from where it opens.
      const day = document.querySelector<HTMLElement>('.day')!;
      const [from, to] = [Number(day.dataset.dropFrom), Number(day.dataset.dropTo)];
      const point = () => {
        const box = day.getBoundingClientRect();
        return { x: box.x + box.width * 0.6, y: box.y + ((minutes - from) / (to - from)) * box.height };
      };
      // On phone, the time is brought to the middle of the screen, clear of the week's strip stuck over the day.
      if (pointerType === 'touch') document.querySelector('.pane')!.scrollBy(0, point().y - innerHeight / 2);
      if (down !== undefined) {
        let scroller = day.parentElement;
        while (scroller && !(scroller.scrollHeight > scroller.clientHeight && /auto|scroll/.test(getComputedStyle(scroller).overflowY))) scroller = scroller.parentElement;
        (scroller ?? document.scrollingElement!).scrollBy({ top: point().y - innerHeight * down, behavior: 'instant' });
      }
      const at = point();
      const init = { bubbles: true, cancelable: true, pointerId: 7, pointerType, isPrimary: true, button: 0, buttons: 1, clientX: at.x, clientY: at.y };
      document.elementFromPoint(at.x, at.y)!.dispatchEvent(new PointerEvent('pointerdown', init));
      return at;
    },
    { minutes: h! * 60 + (m ?? 0), pointerType: phone ? 'touch' : 'mouse', down },
  );
}

async function letGo(page: Page, at: { x: number; y: number }, phone: boolean) {
  await page.evaluate(
    ({ x, y, pointerType }) => window.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 7, pointerType, isPrimary: true, button: 0, clientX: x, clientY: y })),
    { ...at, pointerType: phone ? 'touch' : 'mouse' },
  );
}

/** Counts each ring as it's drawn, since it's gone again in moments. */
const countRings = (page: Page) =>
  page.evaluate(() => {
    const seen = window as unknown as { rings: number };
    seen.rings = 0;
    new MutationObserver((changes) => {
      for (const c of changes) for (const n of c.addedNodes) if (n instanceof Element && n.classList.contains('holdring')) seen.rings++;
    }).observe(document.body, { childList: true, subtree: true });
  });
const rings = (page: Page) => page.evaluate(() => (window as unknown as { rings: number }).rings);

test('a press held on empty time drafts an hour there with a ring, and Capture opens on it; Save puts it on the calendar as an Inbox item, with Undo', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  const errors = await open(page, [planned, report, block('b1', { task_id: 't1' }, '16:00', '17:00')]);
  await settled(page);
  await countRings(page);
  const at = await pressOnDay(page, '17:50', phone);
  const draft = page.locator('.cev.holddraft');
  await expect(draft).toBeVisible();
  await expect(draft).toContainText('New task');
  await expect(draft).toHaveAttribute('title', '5:45pm to 6:45pm');
  await expect(draft).toHaveClass(/\bs-placing\b/);
  await expect.poll(() => rings(page)).toBe(1);
  await page.screenshot({ path: info.outputPath('hold-draft.png') });
  await letGo(page, at, phone);

  const capture = page.getByRole('dialog', { name: 'Capture' });
  await expect(capture.getByText('Today, 5:45pm to 6:45pm')).toBeVisible();
  const field = capture.getByRole('combobox', { name: 'Capture to Inbox' });
  await expect(field).toBeFocused();
  await page.keyboard.type('Book dentist');
  await expect(draft).toContainText('Book dentist');
  // The draft stays in view beside Capture on desktop, and above its sheet on phone, where Today scrolls it up there
  // smoothly, which is waited for: read at once, on a busy machine, it was still on its way, under the sheet.
  if (phone) {
    const clear = async () => {
      const [d, c] = [(await draft.boundingBox())!, (await capture.boundingBox())!];
      return d.y + d.height <= c.y;
    };
    await expect.poll(clear, { message: 'Capture covers the draft' }).toBe(true);
  }
  const sheet = (await capture.boundingBox())!;
  const drawn = (await draft.boundingBox())!;
  const apart = drawn.x + drawn.width <= sheet.x || sheet.x + sheet.width <= drawn.x || drawn.y + drawn.height <= sheet.y || sheet.y + sheet.height <= drawn.y;
  expect(apart, 'Capture covers the draft').toBe(true);
  if (phone) expect(drawn.y + drawn.height).toBeLessThanOrEqual(sheet.y);
  await page.screenshot({ path: info.outputPath('hold-capture.png') });
  await page.keyboard.press('Enter');

  await expect(page.locator('.toast')).toContainText('Saved to Inbox, 5:45pm to 6:45pm');
  await expect(draft).toHaveCount(0);
  const saved = page.getByRole(phone ? 'slider' : 'button', { name: 'Book dentist, Inbox, 5:45pm to 6:45pm.' });
  await expect(saved).toHaveClass(/\bk-inbox\b/);
  await page.locator('.toast').getByRole('button', { name: 'Undo' }).click();
  await expect(saved).toHaveCount(0);
  expect(errors).toEqual([]);
});

// A slot high, in the middle and low in a laptop's window, and low in a larger one and in the smallest the Mac app's goes.
for (const [width, height, place, down] of [
  [1280, 720, 'high', 0.15],
  [1280, 720, 'in the middle', 0.5],
  [1280, 720, 'low', 0.88],
  [1440, 900, 'low', 0.88],
  [900, 600, 'low', 0.88],
] as const) {
  test(`desktop: beside a slot ${place} in a ${width} by ${height} window, Capture stays in the window with Cancel and Save in view as Add details opens`, async ({ page }, info) => {
    test.skip(info.project.name !== 'desktop', 'On phone Capture is a sheet under the draft');
    await page.setViewportSize({ width, height });
    await open(page, [planned, report, block('b1', { task_id: 't1' }, '16:00', '17:00')]);
    await settled(page);
    // Room under the day, so the slot can be scrolled as high as a long page would let it.
    await page.addStyleTag({ content: '.day { margin-bottom: 100vh }' });
    const at = await pressOnDay(page, '17:50', false, down);
    expect(at.y / height, 'where the slot is in the window').toBeCloseTo(down, 1);
    const draft = page.locator('.cev.holddraft');
    await expect(draft).toBeVisible();
    await letGo(page, at, false);
    const capture = page.getByRole('dialog', { name: 'Capture' });
    await expect(capture.getByText('Today, 5:45pm to 6:45pm')).toBeVisible();
    await page.screenshot({ path: info.outputPath('beside-placed.png') });
    // Only now, once it has been placed at its height without them.
    await capture.getByRole('button', { name: 'Add details' }).click();
    await expectCaptureFits(page);
    await page.screenshot({ path: info.outputPath('beside-details.png') });
    await capture.getByRole('textbox', { name: 'Description' }).fill(Array.from({ length: 40 }, (_, i) => `Question ${i + 1}.`).join('\n'));
    await expectCaptureFits(page);
    await page.screenshot({ path: info.outputPath('beside-filled.png') });
  });
}

test('on desktop, a new task\'s draft moves with the mouse while Capture is open on it, its bottom edge changes its length, and Save puts it there', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'On phone Capture is a sheet under the draft');
  const errors = await open(page, [planned, report, block('b1', { task_id: 't1' }, '16:00', '17:00')]);
  await settled(page);
  const draft = page.locator('.cev.holddraft');
  const capture = page.getByRole('dialog', { name: 'Capture' });
  const pressed = await pressOnDay(page, '17:50', false);
  await expect(draft).toHaveAttribute('title', '5:45pm to 6:45pm');
  await letGo(page, pressed, false);
  await expect(capture.getByText('Today, 5:45pm to 6:45pm')).toBeVisible();
  await page.keyboard.type('Book dentist');

  // Pressed and dragged an hour down at once, 48px: the draft and Capture's time follow, and
  // Capture stays open with the name still being typed.
  const box = (await draft.boundingBox())!;
  const from = { x: box.x + box.width / 3, y: box.y + box.height / 2 };
  await withClockStill(page, async () => {
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(from.x, from.y + 24, { steps: 2 });
    await page.mouse.move(from.x, from.y + 48, { steps: 2 });
    await page.mouse.up();
  });
  await expect(draft).toHaveAttribute('title', '6:45pm to 7:45pm');
  await expect(capture.getByText('Today, 6:45pm to 7:45pm')).toBeVisible();
  await expect(capture.getByRole('combobox', { name: 'Capture to Inbox' })).toBeFocused();

  // A click on it is only a click: Capture stays open on it, where it is.
  const moved = (await draft.boundingBox())!;
  await page.mouse.click(moved.x + moved.width / 3, moved.y + moved.height / 2);
  await expect(capture.getByText('Today, 6:45pm to 7:45pm')).toBeVisible();

  // From its bottom edge, half an hour longer.
  const drawn = (await draft.boundingBox())!;
  const edge = { x: drawn.x + drawn.width / 3, y: drawn.y + drawn.height - 2 };
  await page.mouse.move(edge.x, edge.y);
  await page.mouse.down();
  await page.mouse.move(edge.x, edge.y + 24, { steps: 4 });
  await page.mouse.up();
  await expect(draft).toHaveAttribute('title', '6:45pm to 8:15pm');
  await expect(capture.getByText('Today, 6:45pm to 8:15pm')).toBeVisible();

  await page.keyboard.press('Enter');
  await expect(page.locator('.toast')).toContainText('Saved to Inbox, 6:45pm to 8:15pm');
  await expect(page.getByRole('button', { name: 'Book dentist, Inbox, 6:45pm to 8:15pm.' })).toBeVisible();
  expect(errors).toEqual([]);
});

test("Capture on a draft is a search too: it starts on a new Inbox task, typing finds the tasks you have, and an unscheduled one picked goes there, with Undo; Esc leaves nothing", async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  const pick: Seed = { type: 'week_pick', id: 'pick:2026-11-02:t1', fields: { week_start: '2026-11-02', task_id: 't1', minutes: 60 } };
  const errors = await open(page, [planned, project, report, pick, fence]);
  // Waiting to be placed: above the day on desktop, and on phone behind Today's waiting row.
  const lane = page.getByRole('region', { name: 'Unscheduled' });
  const waiting = () =>
    phone ? expect(page.getByRole('button', { name: /^This week: \d+ unscheduled/ })).toBeVisible() : expect(lane.getByRole('button', { name: /^Write the report, Project, / })).toBeVisible();
  await waiting();
  await settled(page);
  const capture = page.getByRole('dialog', { name: 'Capture' });
  const field = capture.getByRole('combobox', { name: 'Capture to Inbox' });
  const list = capture.getByRole('listbox', { name: 'A new task or one you have' });
  const draft = page.locator('.cev.holddraft');
  const hold = async () => {
    const at = await pressOnDay(page, '17:50', phone);
    await expect(draft).toHaveAttribute('title', '5:45pm to 6:45pm');
    await letGo(page, at, phone);
  };

  // Esc takes the draft away, with nothing made or placed.
  await hold();
  await expect(field).toBeFocused();
  await expect(field).toHaveAttribute('aria-expanded', 'true');
  await expect(list.getByRole('option').first()).toHaveAccessibleName('New Inbox task');
  await expect(list.getByRole('option').first()).toHaveAttribute('aria-selected', 'true');
  await expect(list.getByRole('option', { name: 'Write the report, Project · 1h, Fits' })).toBeVisible();
  // The drafted time already gives the length, so Time waits in Add details.
  await expect(capture.getByRole('slider', { name: 'Time estimate' })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(capture).toHaveCount(0);
  await expect(draft).toHaveCount(0);

  await hold();
  await expect(field).toBeFocused();
  // Typing names the new task, which stays first and lit, and finds other open tasks under where they live.
  await page.keyboard.type('paint');
  await expect(list.getByRole('option').first()).toHaveAccessibleName('New Inbox task: paint');
  await expect(list.getByRole('option').first()).toHaveAttribute('aria-selected', 'true');
  await expect(list.getByRole('group', { name: 'One offs' }).getByRole('option', { name: 'Paint the fence, One off, 1h 30m, Fits' })).toBeVisible();
  await expect(list.getByRole('option', { name: /^Write the report/ })).toHaveCount(0);
  await field.fill('report');
  const option = list.getByRole('option', { name: 'Write the report, Project · 1h, Fits' });
  await expect(option).toBeVisible();
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    await page.screenshot({ path: info.outputPath(`capture-search-today-${info.project.name}-${scheme}.png`) });
  }
  await page.emulateMedia({ colorScheme: 'light' });
  if (phone) {
    await expectTapTarget(option);
    await option.click();
  } else {
    await page.keyboard.press('ArrowDown');
    await expect(option).toHaveAttribute('aria-selected', 'true');
    await expect(field).toHaveAttribute('aria-activedescendant', (await option.getAttribute('id'))!);
    await page.keyboard.press('Enter');
  }

  // Placed in the drafted time for its own length, rather than made anew, and Undo takes it off again.
  await expect(page.locator('.toast')).toContainText(/Placed Write the report, .*5:45pm/);
  await expect(capture).toHaveCount(0);
  await expect(draft).toHaveCount(0);
  const placed = page.locator('[aria-label^="Write the report, 5:45pm to 6:45pm"]');
  await expect(placed).toBeVisible();
  await expect(page.locator('[aria-label*=", Inbox."]')).toHaveCount(0);
  await page.locator('.toast').getByRole('button', { name: 'Undo' }).click();
  await expect(placed).toHaveCount(0);
  await waiting();
  expect(errors).toEqual([]);
});

test('desktop: Capture beside a draft is narrow, and a long place in Send to and in the foot stays inside it, Cancel and Add task on one line', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'On phone Capture is the full width');
  await open(page, [planned, project, { type: 'milestone', id: 'm', fields: { project_id: 'p', title: 'First draft for the whole committee to read', due: '2026-11-20' } }]);
  await settled(page);
  const at = await pressOnDay(page, '17:50', false);
  await expect(page.locator('.cev.holddraft')).toHaveAttribute('title', '5:45pm to 6:45pm');
  await letGo(page, at, false);
  const capture = page.getByRole('dialog', { name: 'Capture' });
  await capture.getByRole('button', { name: 'Add details' }).click();
  await sendTo(page, /^First draft for the whole committee to read, in /);
  await settled(page);
  await page.screenshot({ path: info.outputPath('capture-draft-milestone.png') });
  // Read together, since Capture can still be moving to fit what was added.
  const [edge, to, chosen, cancel, add] = (await capture.evaluate((el) =>
    [el, ...['.pickfield', '.capmake', '.capkeys > .btn:first-child', '.capkeys > .btn:last-child'].map((s) => el.querySelector(s)!)].map((x) => x.getBoundingClientRect().toJSON() as DOMRect),
  )) as [DOMRect, DOMRect, DOMRect, DOMRect, DOMRect];
  for (const b of [to, chosen, cancel, add]) {
    expect(b.x).toBeGreaterThanOrEqual(edge.x);
    expect(b.x + b.width).toBeLessThanOrEqual(edge.x + edge.width);
  }
  expect(add.y).toBe(cancel.y);
  expect(chosen.x + chosen.width).toBeLessThanOrEqual(cancel.x);
});

test('a press held on time gone by drafts nothing, and a toast says why; a quick press drafts nothing either', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  const errors = await open(page, [planned, report, block('b1', { task_id: 't1' }, '16:00', '17:00')]);
  await settled(page);
  const past = await pressOnDay(page, '13:00', phone);
  await page.waitForTimeout(600);
  await letGo(page, past, phone);
  await expect(page.locator('.toast')).toContainText('That time has gone by. Hold on a later time.');
  await expect(page.locator('.cev.holddraft')).toHaveCount(0);

  const later = await pressOnDay(page, '18:00', phone);
  await letGo(page, later, phone);
  await page.waitForTimeout(600);
  await expect(page.locator('.cev.holddraft')).toHaveCount(0);
  await expect(page.getByRole('dialog', { name: 'Capture' })).toHaveCount(0);
  expect(errors).toEqual([]);
});
