// A block on Week once it's placed, or on phone on the week Today draws: its popup on desktop, its length on both
// layouts, Remove on phone, and a past week, which can be read but not changed. week.spec.ts has moving blocks, To
// schedule and the week arrows.

import { expect, test } from './platform';
import type { Page } from '@playwright/test';
import { expectTapTarget, grabMouse, openSeeded, pane, pressOn, release, withClockStill } from './seed';
import type { Seed } from './seed';
import { isPhone, openBlock, todayRead } from './today';

test.use({ timezoneId: 'America/Chicago' });

const NOW = new Date('2026-11-02T20:00:00Z'); // Monday 2pm in Chicago.
const chicago = (month: number, day: number, time: string) => {
  const [h, m] = time.split(':').map(Number);
  // Chicago is six hours behind UTC in November, and five in October, before the clocks change on November 1.
  return new Date(Date.UTC(2026, month - 1, day, h! + (month === 11 ? 6 : 5), m ?? 0)).toISOString().replace('.000Z', 'Z');
};
const at = (day: number, time: string) => chicago(11, day, time);

const records: Seed[] = [
  { type: 'week_plan', id: 'week:2026-11-02', fields: { week_start: '2026-11-02', finished_at: at(2, '08:00') } },
  { type: 'project', id: 'p', fields: { title: 'Annual report', state: 'active', start: '2026-10-01', end: '2026-12-31' } },
  { type: 'task', id: 't1', fields: { kind: 'project', project_id: 'p', title: 'Draft the summary', estimate_min: 120 } },
  { type: 'task', id: 't2', fields: { kind: 'one_off', title: 'Paint the fence', estimate_min: 60 } },
  { type: 'practice', id: 'pr', fields: { title: 'Piano practice', target_min: 30, per: 'day', state: 'active' } },
  { type: 'time_block', id: 'b1', fields: { task_id: 't1', start: at(3, '18:00'), end: at(3, '19:00'), tz: 'America/Chicago' } },
  { type: 'time_block', id: 'b2', fields: { practice_id: 'pr', start: at(4, '07:00'), end: at(4, '07:30'), tz: 'America/Chicago' } },
  // This morning's, done.
  { type: 'time_block', id: 'b3', fields: { task_id: 't2', start: at(2, '09:00'), end: at(2, '10:00'), tz: 'America/Chicago' } },
  { type: 'block_outcome', id: 'outcome:b3', fields: { result: 'done', answered_at: at(2, '10:00') } },
];

/** Week on desktop; on phone, Today, which draws the week, once it has read it and nothing more comes in above the day. */
async function openWeek(page: Page, list = records) {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.clock.install({ time: NOW });
  await openSeeded(page, list);
  if (await isPhone(page)) {
    await todayRead(page, true);
    // Today makes the first stretch's planning task by itself, and its row then comes in above the day, moving the day
    // down the page.
    await expect(page.getByRole('region', { name: 'Plan your first stretch' })).toBeVisible();
  } else await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'Week' }).click();
  return errors;
}

/**
 * Move…'s Choose a time in a block's popup, on desktop's Week: the block waits where it was, on its own, to drag or
 * move with the keys until Move here. Returns it.
 */
async function moveByHand(page: Page, block: ReturnType<Page['getByRole']>, title: string) {
  await block.click();
  await page.getByRole('dialog', { name: title }).getByRole('button', { name: 'Move to…', exact: true }).click();
  await page.getByRole('menu', { name: 'Move to' }).getByRole('menuitem', { name: 'Choose a time…' }).click();
  const moving = page.getByRole('group', { name: new RegExp(`^${title}, .* Being placed\\.`) });
  await expect(moving).toBeFocused();
  return moving;
}
/** Today's day on phone, as drawn for the day shown. */
const todayDay = (page: Page) => page.locator('.tdpager .dppane:not(.dpside) .day');

test("desktop: a practice's block opens its popup and Esc gives focus back, and a task's block opens the task with how it went", async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'The grid is the desktop layout');
  const errors = await openWeek(page);
  // A practice's session opens its popup, in the task popup's frame, with the block's section at its top.
  const piano = page.getByRole('button', { name: 'Piano practice, Wed Nov 4, 7am to 7:30am, Practice.' });
  await expect(piano).toHaveAttribute('aria-haspopup', 'dialog');
  await piano.click();
  const practice = page.getByRole('dialog', { name: 'Piano practice' });
  const block = practice.getByRole('region', { name: 'Time block' });
  await expect(block.getByText('Wed Nov 4, 7am to 7:30am')).toBeVisible();
  await expect(block).toContainText('Practice:');
  await page.screenshot({ path: info.outputPath('week-block-detail.png') });
  await page.keyboard.press('Escape');
  await expect(practice).toHaveCount(0);
  await expect(piano).toBeFocused();

  // A task's block opens the task, whose block section says when and what it belongs to.
  const summary = page.getByRole('button', { name: 'Draft the summary, Tue Nov 3, 6pm to 7pm, Project.' });
  await expect(summary).toHaveAttribute('aria-haspopup', 'dialog');
  await summary.click();
  const popup = page.getByRole('dialog', { name: 'Draft the summary' });
  const section = popup.getByRole('region', { name: 'Time block' });
  await expect(section.getByText('Tue Nov 3, 6pm to 7pm')).toBeVisible();
  // Belongs to, below, says where it belongs, once.
  await expect(section).not.toContainText('Annual report');
  await page.keyboard.press('Escape');
  await expect(popup).toHaveCount(0);
  await expect(summary).toBeFocused();

  // A block that's been answered says how it went.
  await page.getByRole('button', { name: 'Paint the fence, Mon Nov 2, 9am to 10am, One off. Done.' }).click();
  const fence = page.getByRole('dialog', { name: 'Paint the fence' }).getByRole('region', { name: 'Time block' });
  await expect(fence.getByText('Done', { exact: true })).toBeVisible();
  await expect(fence).not.toContainText('No date');
  expect(errors).toEqual([]);
});

test("desktop: a block moved by hand has a bottom edge that snaps its length to the quarter hour, and Shift and the arrow keys step it, never under 15 minutes", async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'The grid is the desktop layout');
  const errors = await openWeek(page);
  const summary = await moveByHand(page, page.getByRole('button', { name: /^Draft the summary, Tue Nov 3, 6pm to 7pm/ }), 'Draft the summary');
  // An hour's height, so the drag is about 20 minutes whatever the grid's scale.
  const hour = (await summary.boundingBox())!.height;
  const edge = (await summary.locator('.evh').boundingBox())!;
  const x = edge.x + edge.width / 2;
  await grabMouse(page, { x, y: edge.y + edge.height / 2 });
  await page.mouse.move(x, edge.y + edge.height / 2 + hour / 6, { steps: 3 });
  await page.mouse.move(x, edge.y + edge.height / 2 + (hour * 20) / 60, { steps: 3 });
  await page.mouse.up();
  await expect(page.getByRole('group', { name: /^Draft the summary, Tue Nov 3, 6pm to 7:15pm/ })).toBeVisible();
  await expect(page.getByRole('group', { name: 'Placing Draft the summary' })).toContainText('Tue Nov 3, 6pm to 7:15pm (1h 15m)');

  await page.getByRole('group', { name: /^Draft the summary, Tue Nov 3, 6pm to 7:15pm/ }).focus();
  for (const end of ['7:30pm', '7:15pm', '7pm', '6:45pm', '6:30pm', '6:15pm']) {
    await page.keyboard.press(end === '7:30pm' ? 'Shift+ArrowDown' : 'Shift+ArrowUp');
    await expect(page.getByRole('group', { name: new RegExp(`^Draft the summary, Tue Nov 3, 6pm to ${end}`) })).toBeFocused();
  }
  // At 15 minutes it stops.
  await page.keyboard.press('Shift+ArrowUp');
  await expect(page.getByRole('group', { name: /^Draft the summary, Tue Nov 3, 6pm to 6:15pm/ })).toBeFocused();
  await page.getByRole('button', { name: 'Move here' }).click();
  await expect(page.getByRole('button', { name: /^Draft the summary, Tue Nov 3, 6pm to 6:15pm, Project\./ })).toBeVisible();
  expect(errors).toEqual([]);
});

test("a task's block made shorter asks what about the rest, and Change the estimate takes it off the task", async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  const errors = await openWeek(page);
  if (phone) {
    // A quarter hour off its end in its popup.
    await page.getByRole('group', { name: 'Choose a day' }).getByRole('button').nth(1).tap();
    await openBlock(page, page.getByLabel(/^Draft the summary, 6pm to 7pm/), true);
    const popup = page.getByRole('dialog', { name: 'Draft the summary' });
    await popup.getByRole('button', { name: 'Time, Tue Nov 3, 6pm to 7pm' }).click();
    await popup.getByLabel('Ends at').fill('18:45');
    await popup.getByRole('button', { name: 'Save time' }).click();
    await expect(popup.getByRole('button', { name: 'Time, Tue Nov 3, 6pm to 6:45pm' })).toBeFocused();
    await popup.getByRole('button', { name: 'Cancel' }).click();
  } else {
    // Moved by hand, Shift and the up arrow take a quarter hour off, and Enter saves it.
    await moveByHand(page, page.getByRole('button', { name: /^Draft the summary, Tue Nov 3, 6pm to 7pm/ }), 'Draft the summary');
    await page.keyboard.press('Shift+ArrowUp');
    await page.keyboard.press('Enter');
  }
  const ask = page.getByRole('group', { name: 'What about the other 15m?' });
  await expect(ask.getByRole('button', { name: 'Split it' })).toBeVisible();
  await page.screenshot({ path: info.outputPath(`week-split-ask-${info.project.name}.png`) });
  await ask.getByRole('button', { name: 'Change the estimate' }).click();
  await expect(page.getByText('Changed Draft the summary from 2h to 1h 45m.')).toBeVisible();
  await expect(ask).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("phone: a task's block on another day of Today's week changes its time from the task's popup, and Remove from calendar takes it off with Undo", async ({ page }, info) => {
  test.skip(info.project.name !== 'phone', 'The strip is the phone layout');
  const errors = await openWeek(page);
  // The popup Today's day opens moves a block and takes it off; its length changes on the day, from the block's edge,
  // and in the popup too.
  await page.getByRole('group', { name: 'Choose a day' }).getByRole('button').nth(1).tap();
  await expect(page.getByRole('heading', { level: 1, name: 'Tomorrow' })).toBeVisible();
  await openBlock(page, page.getByLabel(/^Draft the summary, 6pm to 7pm/), true);
  const popup = page.getByRole('dialog', { name: 'Draft the summary' });
  const section = popup.getByRole('region', { name: 'Time block' });
  const time = section.getByRole('button', { name: /^Time, / });
  await expect(time).toHaveAccessibleName('Time, Tue Nov 3, 6pm to 7pm');
  for (const name of ['Move to…', 'Remove from calendar']) await expectTapTarget(section.getByRole('button', { name, exact: true }));
  await expectTapTarget(time);
  await time.click();
  await expect(time).toHaveAttribute('aria-expanded', 'true');
  // While it's open, Save time is the one filled button, and an end before its start says so.
  await expect(popup.locator('.btn.pri')).toHaveText(['Save time']);
  await section.getByLabel('Ends at').fill('17:00');
  await section.getByRole('button', { name: 'Save time' }).click();
  await expect(section.getByRole('alert')).toHaveText('The end time must be after the start time.');
  await section.getByLabel('Ends at').fill('18:55');
  await section.getByRole('button', { name: 'Save time' }).click();
  await expect(time).toHaveAccessibleName('Time, Tue Nov 3, 6pm to 6:55pm');
  await page.screenshot({ path: info.outputPath('week-phone-length.png') });

  // The block comes off the day and its section goes, while the task stays open.
  await section.getByRole('button', { name: 'Remove from calendar', exact: true }).click();
  await expect(page.getByText('Removed Draft the summary')).toBeVisible();
  await expect(section).toHaveCount(0);
  await expect(page.getByLabel(/^Draft the summary, 6pm to 6:55pm/)).toHaveCount(0);
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(time).toHaveAccessibleName('Time, Tue Nov 3, 6pm to 6:55pm');
  await popup.getByRole('button', { name: 'Cancel' }).click();
  await expect(popup).toHaveCount(0);
  await expect(page.getByLabel(/^Draft the summary, 6pm to 6:55pm/)).toBeVisible();
  expect(errors).toEqual([]);
});

test("a past week can be read but not changed: its blocks don't move, open their task with nothing to move, remove or resize, and it links to that week's analytics", async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  const last: Seed[] = [
    { type: 'time_block', id: 'b9', fields: { task_id: 't1', start: chicago(10, 27, '10:00'), end: chicago(10, 27, '11:00'), tz: 'America/Chicago' } },
    { type: 'block_outcome', id: 'outcome:b9', fields: { result: 'done', answered_at: chicago(10, 27, '11:00') } },
  ];
  const errors = await openWeek(page, [...records, ...last]);
  await page.getByRole('button', { name: 'Previous week' }).click();
  // On phone, the strip on Today, which names its week so.
  await expect(phone ? page.getByRole('region', { name: /^Past week, / }) : page.getByRole('heading', { name: 'Past week' })).toBeVisible();
  await expect(page.getByText('Past weeks can be viewed but not changed.')).toBeVisible();
  await expect(page.getByRole('button', { name: "Change this week's plan" })).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'To schedule' })).toHaveCount(0);

  if (phone) {
    // Today's menu has nothing to change it with either.
    await page.getByRole('button', { name: 'View and week' }).click();
    await expect(page.getByRole('menuitem', { name: /^(Edit|Reset) / })).toHaveCount(0);
    await page.keyboard.press('Escape');
    await page.getByRole('group', { name: 'Choose a day' }).getByRole('button').nth(1).tap();
    await expect(page.getByRole('heading', { name: 'Tuesday', level: 1 })).toBeVisible();
    // A button to open, not a slider to move, and the first tap selects it, raised as a card, and a second opens it.
    const block = page.getByRole('button', { name: /^Draft the summary, 10am to 11am, Project\. Done\./ });
    await expect(page.getByRole('slider', { name: /^Draft the summary/ })).toHaveCount(0);
    await openBlock(page, block, true);
  } else {
    // A button to open, not a block to drag: the arrow keys leave it where it was.
    const b = page.getByRole('button', { name: 'Draft the summary, Tue Oct 27, 10am to 11am, Project. Done.' });
    await expect(page.getByRole('group', { name: /^Draft the summary/ })).toHaveCount(0);
    await b.focus();
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Shift+ArrowDown');
    await expect(b).toBeVisible();
    await b.click();
  }
  // Its task opens, with how the block went, and nothing in the block's section to change the block: only Mark done,
  // for its task, which is still open.
  const popup = page.getByRole('dialog', { name: 'Draft the summary' });
  const section = popup.getByRole('region', { name: 'Time block' });
  await expect(section.getByText('Tue Oct 27, 10am to 11am')).toBeVisible();
  await expect(section.getByText('Done', { exact: true })).toBeVisible();
  await expect(section.getByRole('button')).toHaveText(['Mark done']);
  await expect(section.getByRole('slider')).toHaveCount(0);
  await page.screenshot({ path: info.outputPath(`week-past-${info.project.name}.png`) });
  await popup.getByRole('button', { name: 'Cancel' }).click();
  await expect(popup).toHaveCount(0);

  // On phone, in Today's menu.
  if (phone) {
    await page.getByRole('button', { name: 'View and week' }).click();
    const analytics = page.getByRole('menuitem', { name: "See that week's analytics" });
    await expectTapTarget(analytics);
    await analytics.click();
  } else await page.getByRole('button', { name: "See this week's analytics" }).click();
  const a = pane(page, 'Analytics');
  await expect(a.getByText('Oct 26 to Nov 1')).toBeVisible();
  await expect(a.getByText('Past week')).toBeVisible();
  expect(errors).toEqual([]);
});

test("Capture on Week's draft is a search too: it starts on a new Inbox task, typing finds the tasks you have, and one to schedule picked goes there, with Undo; Esc leaves nothing", async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  const pick: Seed = { type: 'week_pick', id: 'pick:2026-11-02:t1', fields: { week_start: '2026-11-02', task_id: 't1', minutes: 120 } };
  const errors = await openWeek(page, [...records, pick]);
  // Desktop: Wednesday's column, drawn from 6am to 11pm. Phone: today's day on Today, which says the time it covers.
  const target = phone ? todayDay(page) : page.locator('.colbody[data-drop-date="2026-11-04"]');
  const draft = page.locator('.holddraft');
  const hold = async () => {
    const at = await pressOn(target, 17 * 60 + 50, phone, phone ? undefined : { from: 360, to: 1380 });
    await expect(draft).toHaveAttribute('data-tip', '5:45pm to 6:45pm');
    await release(page, at, phone);
  };
  const capture = page.getByRole('dialog', { name: 'Capture' });
  const field = capture.getByRole('combobox', { name: 'Capture to Inbox' });
  const list = capture.getByRole('listbox', { name: 'A new task or one you have' });
  const option = list.getByRole('option', { name: 'Draft the summary, Project · 1h of 2h left, Fits' });

  // Esc takes the draft away, with nothing made or placed.
  await hold();
  await expect(field).toBeFocused();
  await expect(list.getByRole('option').first()).toHaveAccessibleName('Add task to Inbox');
  await expect(list.getByRole('option').first()).toHaveAttribute('aria-selected', 'true');
  await expect(option).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(capture).toHaveCount(0);
  await expect(draft).toHaveCount(0);

  await hold();
  await expect(field).toBeFocused();
  // Typing narrows To schedule to what matches, under the new task, which stays first and lit.
  await page.keyboard.type('draft');
  await expect(list.getByRole('option').first()).toHaveAccessibleName('Add task to Inbox: draft');
  await expect(list.getByRole('option')).toHaveCount(2);
  await expect(option).toBeVisible();
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    await page.screenshot({ path: info.outputPath(`capture-search-week-${info.project.name}-${scheme}.png`) });
  }
  await page.emulateMedia({ colorScheme: 'light' });
  if (phone) {
    await expectTapTarget(option);
    await option.click();
  } else {
    await page.keyboard.press('ArrowDown');
    await expect(option).toHaveAttribute('aria-selected', 'true');
    await page.keyboard.press('Enter');
  }

  await expect(page.locator('.toast')).toContainText(/Placed Draft the summary on .*5:45pm/);
  await expect(capture).toHaveCount(0);
  await expect(draft).toHaveCount(0);
  const placed = phone ? page.getByRole('slider', { name: 'Draft the summary, 5:45pm to 6:45pm, Project.' }) : page.getByRole('button', { name: 'Draft the summary, Wed Nov 4, 5:45pm to 6:45pm, Project.' });
  await expect(placed).toBeVisible();
  await page.locator('.toast').getByRole('button', { name: 'Undo' }).click();
  await expect(placed).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("Capture on Week's draft lists practices after everything else, so a task named as a practice comes first", async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  const named: Seed = { type: 'task', id: 'i1', fields: { kind: 'inbox', title: 'Piano practice' } };
  const errors = await openWeek(page, [...records, named]);
  const target = phone ? todayDay(page) : page.locator('.colbody[data-drop-date="2026-11-04"]');
  const at = await pressOn(target, 17 * 60 + 50, phone, phone ? undefined : { from: 360, to: 1380 });
  await expect(page.locator('.holddraft')).toHaveAttribute('data-tip', '5:45pm to 6:45pm');
  await release(page, at, phone);
  const capture = page.getByRole('dialog', { name: 'Capture' });
  await expect(capture.getByRole('combobox', { name: 'Capture to Inbox' })).toBeFocused();
  await page.keyboard.type('piano');
  const list = capture.getByRole('listbox', { name: 'A new task or one you have' });
  const labels = (role: 'group' | 'option') => list.getByRole(role).evaluateAll((els) => els.map((e) => e.getAttribute('aria-label')));
  // The draft's free time heads the first group, wherever it's from.
  await expect.poll(() => labels('group')).toEqual([expect.stringMatching(/^Inbox · .* free here$/), 'Practices']);
  // The new task, the Inbox item, then the practice, once, though it has sessions still to place on other days.
  const options = await labels('option');
  expect(options.slice(0, 2)).toEqual(['Add task to Inbox: piano', 'Piano practice, Inbox, No estimate, so 30m, Fits']);
  expect(options).toHaveLength(3);
  expect(options[2]).toMatch(/^Piano practice, Practice, /);
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    await page.screenshot({ path: info.outputPath(`capture-search-practices-last-${info.project.name}-${scheme}.png`) });
  }
  expect(errors).toEqual([]);
});

test('a press held on empty time on Week drafts an hour there, and Capture saves it there as an Inbox item, with Undo; on desktop a press held on a block still opens it', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  const errors = await openWeek(page);
  // Desktop: Wednesday's column, drawn from 6am to 11pm. Phone: today's day on Today, which says the time it covers.
  const target = phone ? todayDay(page) : page.locator('.colbody[data-drop-date="2026-11-04"]');
  const at = await pressOn(target, 17 * 60 + 50, phone, phone ? undefined : { from: 360, to: 1380 });
  const draft = page.locator('.holddraft');
  await expect(draft).toHaveAttribute('data-tip', '5:45pm to 6:45pm');
  await expect(draft).toHaveClass(/\bs-placing\b/);
  await page.screenshot({ path: info.outputPath('week-hold-draft.png') });
  await release(page, at, phone);

  const capture = page.getByRole('dialog', { name: 'Capture' });
  await expect(capture.getByText(phone ? 'Today, 5:45pm to 6:45pm' : 'Wed Nov 4, 5:45pm to 6:45pm')).toBeVisible();
  await expect(capture.getByRole('combobox', { name: 'Capture to Inbox' })).toBeFocused();
  await page.keyboard.type('Book dentist');
  await expect(draft).toContainText('Book dentist');
  // The draft stays in view beside Capture on desktop, and above its sheet on phone, where Today scrolls it up there
  // smoothly, which is waited for.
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
  // On phone it stays below the strip's day row, which stays stuck above the day, not behind it.
  if (phone) {
    const top = (await page.locator('.sfbg').boundingBox())!;
    await expect.poll(async () => (await draft.boundingBox())!.y).toBeGreaterThanOrEqual(top.y + top.height);
  }
  await page.screenshot({ path: info.outputPath('week-hold-capture.png') });
  await page.keyboard.press('Enter');

  await expect(page.locator('.toast')).toContainText(phone ? /^Saved .+ to Inbox, 5:45pm to 6:45pm\./ : /^Saved .+ to Inbox, Wed Nov 4, 5:45pm to 6:45pm\./);
  await expect(draft).toHaveCount(0);
  const saved = phone ? page.getByRole('slider', { name: 'Book dentist, Inbox, 5:45pm to 6:45pm.' }) : page.getByRole('button', { name: 'Book dentist, Wed Nov 4, 5:45pm to 6:45pm, Inbox.' });
  await expect(saved).toHaveClass(/\bk-inbox\b/);
  await page.screenshot({ path: info.outputPath('week-hold-saved.png') });
  await page.locator('.toast').getByRole('button', { name: 'Undo' }).click();
  await expect(saved).toHaveCount(0);

  // On desktop, out of Edit, a mouse held on a block and let go is its click, which opens it, and drafts nothing.
  if (!phone) {
    const piano = page.getByRole('button', { name: /^Piano practice, Wed Nov 4, 7am to 7:30am/ });
    const box = (await piano.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.waitForTimeout(600);
    await page.mouse.up();
    await expect(page.getByRole('dialog', { name: 'Piano practice' })).toBeVisible();
    await expect(draft).toHaveCount(0);
    await expect(capture).toHaveCount(0);
  }
  expect(errors).toEqual([]);
});


test("desktop: a new task's draft on Week moves with the mouse to another day and time while Capture is open on it, and Save puts it there", async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'On phone Capture is a sheet under the draft');
  const errors = await openWeek(page);
  const wednesday = page.locator('.colbody[data-drop-date="2026-11-04"]');
  const pressed = await pressOn(wednesday, 17 * 60 + 50, false, { from: 360, to: 1380 });
  const draft = page.locator('.holddraft');
  await expect(draft).toHaveAttribute('data-tip', '5:45pm to 6:45pm');
  await release(page, pressed, false);
  const capture = page.getByRole('dialog', { name: 'Capture' });
  await expect(capture.getByText('Wed Nov 4, 5:45pm to 6:45pm')).toBeVisible();
  await page.keyboard.type('Book dentist');

  // A day right and an hour down, at once: the columns draw 6am to 11pm.
  const [wed, thu] = [(await wednesday.boundingBox())!, (await page.locator('.colbody[data-drop-date="2026-11-05"]').boundingBox())!];
  const box = (await draft.boundingBox())!;
  const from = { x: box.x + box.width / 2, y: box.y + box.height / 3 };
  await withClockStill(page, async () => {
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(from.x + thu.x - wed.x, from.y + wed.height / 17, { steps: 4 });
    await page.mouse.up();
  });
  await expect(capture.getByText('Thu Nov 5, 6:45pm to 7:45pm')).toBeVisible();
  await expect(capture.getByRole('combobox', { name: 'Capture to Inbox' })).toBeFocused();
  await expect(page.locator('.colbody[data-drop-date="2026-11-05"] .holddraft')).toContainText('Book dentist');
  await page.keyboard.press('Enter');
  await expect(page.locator('.toast')).toContainText(/^\s*Saved .+ to Inbox, Thu Nov 5, 6:45pm to 7:45pm\./);
  await expect(page.getByRole('button', { name: 'Book dentist, Thu Nov 5, 6:45pm to 7:45pm, Inbox.' })).toBeVisible();
  expect(errors).toEqual([]);
});

test('desktop: a mouse pressed on empty time on Week and dragged draws the draft at once in that day, down or up, and Capture opens on its time', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'The grid is the desktop layout');
  const errors = await openWeek(page);
  const wed = page.locator('.colbody[data-drop-date="2026-11-04"]');
  await wed.evaluate((el) => el.scrollIntoView({ block: 'center' }));
  // Wednesday's column, drawn from 6am to 11pm.
  const point = async (minute: number, dx = 0) => {
    const box = (await wed.boundingBox())!;
    return { x: box.x + box.width / 2 + dx, y: box.y + ((minute - 360) / (1380 - 360)) * box.height };
  };
  const draft = page.locator('.holddraft');
  const capture = page.getByRole('dialog', { name: 'Capture' });
  const from = await point(17 * 60 + 50);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  const down = await point(18 * 60 + 50);
  await page.mouse.move(down.x, down.y, { steps: 4 });
  await expect(draft).toHaveAttribute('data-tip', '5:45pm to 7pm');
  // Over Thursday's column it stays on Wednesday.
  const over = await point(18 * 60 + 50, 150);
  await page.mouse.move(over.x, over.y, { steps: 2 });
  await expect(draft).toHaveAttribute('data-tip', '5:45pm to 7pm');
  await expect(wed.locator('.holddraft')).toHaveCount(1);
  await page.screenshot({ path: info.outputPath('week-drag-draft.png') });
  await page.mouse.up();
  await expect(capture.getByText('Wed Nov 4, 5:45pm to 7pm')).toBeVisible();
  await page.screenshot({ path: info.outputPath('week-drag-capture.png') });
  await page.keyboard.press('Escape');
  await expect(draft).toHaveCount(0);

  // Up.
  const a = await point(19 * 60 + 20);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  const up = await point(18 * 60 + 10);
  await page.mouse.move(up.x, up.y, { steps: 4 });
  await expect(draft).toHaveAttribute('data-tip', '6pm to 7:30pm');
  await page.mouse.up();
  await expect(capture.getByText('Wed Nov 4, 6pm to 7:30pm')).toBeVisible();
  await page.keyboard.type('Book dentist');
  await page.keyboard.press('Enter');
  await expect(page.locator('.toast')).toContainText(/^\s*Saved .+ to Inbox, Wed Nov 4, 6pm to 7:30pm\./);
  await expect(page.getByRole('button', { name: 'Book dentist, Wed Nov 4, 6pm to 7:30pm, Inbox.' })).toHaveClass(/\bk-inbox\b/);
  expect(errors).toEqual([]);
});
