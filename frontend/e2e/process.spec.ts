import { chooseFromMenu, expect, menuShown, onMac, test } from './platform';
import type { Locator, Page } from '@playwright/test';
import { addDetail, deleteFromProcess, fromPlaceList, processTo } from './journeys/journey';
import { expectTapTarget, oneOffRow, openSeeded, pane, textSize } from './seed';
import type { Seed } from './seed';
import { waitingSheet } from './today';

// Process's choices one by one, beyond the tour of them in inbox.spec.ts, and Capture's ways out and past the Inbox.

test.use({ timezoneId: 'America/Chicago' });

const NOW = new Date('2026-11-02T20:00:00Z'); // Monday 2pm.

const records: Seed[] = [
  // This week is planned, so the Week page shows what waits in it to be scheduled.
  { type: 'week_plan', id: 'week:2026-11-02', fields: { week_start: '2026-11-02', finished_at: '2026-11-02T14:00:00Z' } },
  { type: 'project', id: 'p1', fields: { title: 'Paint the fence', state: 'active', start: '2026-10-01', end: '2027-01-31' } },
  { type: 'task', fields: { kind: 'inbox', title: 'Call the bank' } },
  { type: 'task', fields: { kind: 'inbox', title: 'Fix the gate', estimate_min: 120 } },
  { type: 'task', fields: { kind: 'inbox', title: 'Buy stamps' } },
];

const nav = (page: Page) => page.getByRole('navigation', { name: 'Main' });
const card = (page: Page) => page.getByRole('dialog', { name: 'Process Inbox' });
const title = (page: Page, name: string) => card(page).getByRole('heading', { name, level: 1 });
const rows = (page: Page) => pane(page, 'Inbox').locator('.inboxrow, .morerow');
const toast = (page: Page) => page.locator('.toast');

async function open(page: Page, phone: boolean) {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.clock.install({ time: NOW });
  await openSeeded(page, records);
  await nav(page).getByRole('button', { name: phone ? 'Inbox, 3 to sort' : 'Inbox' }).click();
  await expect(rows(page)).toHaveCount(3);
  return errors;
}

/** Leaves Process: Exit on phone; on desktop Esc leaves Add to, where focus starts, then closes the card. */
async function exit(page: Page, phone: boolean) {
  if (phone) await card(page).getByRole('button', { name: 'Exit' }).click();
  else {
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
  }
  await expect(card(page)).toHaveCount(0);
}

async function openCapture(page: Page, phone: boolean) {
  await (phone ? page.getByRole('button', { name: 'Capture a task' }) : nav(page).getByRole('button', { name: /Capture/ })).click();
  const capture = page.getByRole('dialog', { name: 'Capture' });
  await expect(capture.getByRole('combobox', { name: /^Capture to/ })).toBeFocused();
  return capture;
}

test('an Inbox item with a block shows its time on its row and its card, and filing it keeps the block, then Delete takes one off', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.clock.install({ time: NOW });
  // As hold to create leaves them: Inbox items with their blocks on the calendar, at 5:45pm and 7pm today.
  const held = (id: string, title: string, start: string, end: string): Seed[] => [
    { type: 'task', id, fields: { kind: 'inbox', title, estimate_min: 60 } },
    { type: 'time_block', id: `b-${id}`, fields: { task_id: id, start, end, tz: 'America/Chicago' } },
  ];
  await openSeeded(page, [records[0]!, records[1]!, ...held('a1', 'Book dentist', '2026-11-02T23:45:00Z', '2026-11-03T00:45:00Z'), ...held('a2', 'Call the plumber', '2026-11-03T01:00:00Z', '2026-11-03T02:00:00Z')]);
  await nav(page).getByRole('button', { name: phone ? 'Inbox, 2 to sort' : 'Inbox' }).click();
  await expect(rows(page)).toHaveText([/Book dentist.*Today, 5:45pm to 6:45pm/, /Call the plumber.*Today, 7pm to 8pm/]);
  await page.screenshot({ path: info.outputPath('inbox-rows-with-blocks.png') });

  await pane(page, 'Inbox').getByRole('button', { name: 'Process 2 items' }).click();
  await expect(title(page, 'Book dentist')).toBeVisible();
  await expect(card(page).getByText('On the calendar today, 5:45pm to 6:45pm.', { exact: true })).toBeVisible();
  await page.screenshot({ path: info.outputPath('process-card-with-block.png') });
  await processTo(page, phone, 'One offs');
  await expect(toast(page)).toContainText('Added Book dentist to One offs. Its block at 5:45pm stays.');

  await expect(title(page, 'Call the plumber')).toBeVisible();
  await deleteFromProcess(page);
  await card(page).getByRole('alert').getByRole('button', { name: 'Yes, delete' }).click();
  await expect(card(page)).toHaveCount(0);
  // The last item's toast waits until the Inbox clear check has gone.
  await expect(page.locator('.clearveil')).toHaveCount(0, { timeout: 4000 });
  await expect(toast(page)).toContainText('Deleted Call the plumber and its block at 7pm.');

  // On Today the filed one keeps its time, now drawn as a one off, and the deleted one's is gone.
  await nav(page).getByRole('button', { name: 'Today' }).click();
  const filed = page.getByRole(phone ? 'slider' : 'button', { name: /^Book dentist, 5:45pm to 6:45pm, One off\./ });
  await expect(filed).toHaveClass(/\bk-oneoff\b/);
  await expect(page.getByRole(phone ? 'slider' : 'button', { name: /^Call the plumber/ })).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('quick clicks on Mark done never close Process, though the next card is shorter and the backdrop is under the pointer; a click there afterwards does', async ({ page }, info) => {
  test.skip(info.project.name === 'phone', 'Process fills a phone: there is no backdrop.');
  await page.clock.install({ time: NOW });
  // The first card is taller than the next by its tags and its description.
  await openSeeded(page, [
    { type: 'task', id: 'a1', fields: { kind: 'inbox', title: 'Call the bank', tags: ['calls'], notes: 'Ask about the card fee.' } },
    { type: 'task', id: 'a2', fields: { kind: 'inbox', title: 'Fix the gate' } },
    { type: 'task', id: 'a3', fields: { kind: 'inbox', title: 'Buy stamps' } },
  ]);
  await nav(page).getByRole('button', { name: 'Inbox' }).click();
  await pane(page, 'Inbox').getByRole('button', { name: 'Process 3 items' }).click();
  await expect(card(page).getByRole('combobox', { name: 'Tags' })).toBeVisible();
  const b = (await card(page).getByRole('button', { name: 'Mark done', exact: true }).boundingBox())!;
  const at = { x: b.x + b.width / 2, y: b.y + b.height / 2 };
  // Holds a card where it is on its way off, for a press while it still is, until let go.
  await page.evaluate(() => {
    const w = window as unknown as { letGo?: boolean };
    const hold = () => {
      const going = document.getAnimations().filter((a) => ((a.effect as KeyframeEffect).target as Element | null)?.classList.contains('pxghost'));
      for (const a of going) if (w.letGo) a.finish(); else a.pause();
      requestAnimationFrame(hold);
    };
    hold();
  });

  await page.mouse.move(at.x, at.y);
  await page.mouse.down();
  await page.mouse.up();
  await expect(title(page, 'Fix the gate')).toBeVisible();
  const under = () => page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.className, at);
  expect(await under(), 'the backdrop is where Mark done was').toBe('pxwrap');
  // The next clicks of the run, counted as the system counts a double click, whatever speed it's set to.
  for (const clickCount of [2, 3]) {
    await page.mouse.down({ clickCount });
    await page.mouse.up({ clickCount });
    await expect(title(page, 'Fix the gate')).toBeVisible();
  }
  // One a hand or a trackpad nudged first, so the system counts it on its own, with the last card still on its way off.
  await expect(page.locator('.pxghost')).toHaveCount(1);
  await page.mouse.move(at.x + 6, at.y + 3);
  await page.mouse.down();
  await page.mouse.up();
  await expect(title(page, 'Fix the gate')).toBeVisible();
  await page.evaluate(() => void ((window as unknown as { letGo?: boolean }).letGo = true));
  await expect(page.locator('.pxghost')).toHaveCount(0);
  await expect(card(page)).toBeVisible();

  // Once the card has gone, a click on the backdrop in the same place closes Process, as Exit does.
  await page.mouse.down();
  await page.mouse.up();
  await expect(card(page)).toHaveCount(0);
  await expect(rows(page)).toHaveCount(2);
});

test("Skip keeps an item for later, Delete's Cancel keeps it too, and leaving part way, Process starts again on what's left", async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  const errors = await open(page, phone);
  await pane(page, 'Inbox').getByRole('button', { name: 'Process 3 items' }).click();
  await expect(title(page, 'Call the bank')).toBeVisible();
  await expect(card(page).getByText('1 of 3')).toBeVisible();
  await card(page).getByRole('button', { name: 'Skip' }).click();
  await expect(toast(page)).toContainText('Skipped Call the bank. It stays in your Inbox.');

  await expect(title(page, 'Fix the gate')).toBeVisible();
  await expect(card(page).getByText('2 of 3')).toBeVisible();
  await deleteFromProcess(page);
  const ask = card(page).getByRole('alert');
  await expect(ask).toContainText('Delete this item?');
  if (phone) for (const name of ['Yes, delete', 'Cancel']) await expectTapTarget(ask.getByRole('button', { name }));
  await ask.getByRole('button', { name: 'Cancel' }).click();
  await expect(ask).toHaveCount(0);
  await expect(title(page, 'Fix the gate')).toBeVisible();
  await processTo(page, phone, 'One offs');
  await expect(toast(page)).toContainText('Added Fix the gate to One offs.');
  await expect(title(page, 'Buy stamps')).toBeVisible();

  // Leaving part way shows no check: it only comes after the last item.
  await exit(page, phone);
  await expect(page.locator('.clearveil')).toHaveCount(0);
  await expect(rows(page)).toHaveText([/Call the bank/, /Buy stamps/]);
  await pane(page, 'Inbox').getByRole('button', { name: 'Process 2 items' }).click();
  await expect(title(page, 'Call the bank')).toBeVisible();
  await expect(card(page).getByText('1 of 2')).toBeVisible();
  expect(errors).toEqual([]);
});

test('Undo steps back over each card in turn, a skip as well as an add, until there is nothing left to undo', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  const errors = await open(page, phone);
  await pane(page, 'Inbox').getByRole('button', { name: 'Process 3 items' }).click();
  const undo = card(page).getByRole('button', { name: phone ? 'Undo' : 'Undo and go back' });
  // Nothing has happened yet, so there's nothing to step back over.
  await expect(undo).toBeDisabled();
  await processTo(page, phone, 'Paint the fence');
  await expect(toast(page)).toContainText('Added Call the bank to Paint the fence.');
  await card(page).getByRole('button', { name: 'Skip' }).click();
  await expect(title(page, 'Buy stamps')).toBeVisible();
  await expect(card(page).getByText('3 of 3')).toBeVisible();

  await undo.click();
  await expect(toast(page)).toContainText('Fix the gate is back.');
  await expect(title(page, 'Fix the gate')).toBeVisible();
  await expect(card(page).getByText('2 of 3')).toBeVisible();
  await undo.click();
  await expect(toast(page)).toContainText('Call the bank is back.');
  await expect(title(page, 'Call the bank')).toBeVisible();
  await expect(card(page).getByText('1 of 3')).toBeVisible();
  await expect(undo).toBeDisabled();

  // Call the bank left the project and is in the Inbox again.
  await exit(page, phone);
  await expect(rows(page)).toHaveText([/Call the bank/, /Fix the gate/, /Buy stamps/]);
  expect(errors).toEqual([]);
});

test('"note" in Where it goes lights Save as a note, and Enter or a tap goes on to Attach note to', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  const errors = await open(page, phone);
  await pane(page, 'Inbox').getByRole('button', { name: 'Process 3 items' }).click();
  if (phone) await card(page).getByRole('button', { name: /^Where it goes/ }).click();
  const field = page.getByRole('combobox', { name: 'Where it goes' });
  await field.click();
  await field.fill('note');
  const lit = page.getByRole('option', { selected: true });
  await expect(lit).toHaveAccessibleName('Save as a note…');
  if (phone) await lit.click();
  else await field.press('Enter');
  const attach = phone ? page.getByRole('dialog', { name: 'Attach note to' }) : card(page).getByRole('group', { name: 'Attach note to' });
  await expect(attach.getByRole('combobox', { name: 'Attach note to' })).toBeFocused();
  expect(errors).toEqual([]);
});

test('picking a place in Add to only chooses it: the item stays until Add to adds it there', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  const errors = await open(page, phone);
  await pane(page, 'Inbox').getByRole('button', { name: 'Process 3 items' }).click();
  if (phone) await card(page).getByRole('button', { name: /^Where it goes/ }).click();
  await page.getByRole('combobox', { name: 'Where it goes' }).click();
  await page.getByRole('option', { name: 'Paint the fence' }).click();
  await expect(page.getByRole('listbox', { name: 'Projects and One offs' })).toHaveCount(0);
  await expect(title(page, 'Call the bank')).toBeVisible();
  await expect(card(page).getByText('1 of 3')).toBeVisible();
  await card(page).getByRole('button', { name: 'Add to Paint the fence', exact: true }).click();
  await expect(toast(page)).toContainText('Added Call the bank to Paint the fence.');
  await expect(title(page, 'Fix the gate')).toBeVisible();
  expect(errors).toEqual([]);
});

test('in a short window with many projects, the whole place list fits on screen and its last row can be reached and picked', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.clock.install({ time: NOW });
  const many: Seed[] = Array.from({ length: 24 }, (_, i) => ({
    type: 'project',
    id: `m${i}`,
    fields: { objective_id: 'g1', title: `Project ${i + 1}`, state: 'active', start: '2026-10-01', end: '2027-01-31' },
  }));
  await page.setViewportSize(phone ? { width: 375, height: 667 } : { width: 1360, height: 700 });
  await openSeeded(page, [{ type: 'objective', id: 'g1', fields: { title: 'Keep the house', state: 'active' } }, ...records, ...many]);
  await nav(page).getByRole('button', { name: phone ? 'Inbox, 3 to sort' : 'Inbox' }).click();
  await pane(page, 'Inbox').getByRole('button', { name: 'Process 3 items' }).click();
  if (phone) await card(page).getByRole('button', { name: /^Where it goes/ }).click();
  const picker = page.getByRole('combobox', { name: 'Where it goes' });
  await picker.click();
  const list = page.getByRole('listbox', { name: 'Places' });
  const last = list.getByRole('option', { name: 'New goal' });
  if (!phone) {
    // Open, every part of the list is inside the window, though not every row shows at once.
    const box = (await list.boundingBox())!;
    expect(box.y).toBeGreaterThanOrEqual(0);
    expect(box.y + box.height).toBeLessThanOrEqual(700);
  }
  // Arrowing down to the last row brings it into view.
  for (let i = 0; i < 40 && (await last.getAttribute('aria-selected')) !== 'true'; i++) await picker.press('ArrowDown');
  await expect(last).toHaveAttribute('aria-selected', 'true');
  // Nearly whole: the phone's sheet can leave a fraction of a pixel past the window's edge.
  await expect(last).toBeInViewport({ ratio: 0.95 });
  await page.screenshot({ path: info.outputPath('process-place-list-short-window.png') });
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.screenshot({ path: info.outputPath('process-place-list-short-window-dark.png') });
  await last.click();
  await expect(phone ? page.getByRole('dialog', { name: 'New goal' }) : card(page).getByRole('form', { name: 'New goal' })).toBeVisible();
  expect(errors).toEqual([]);
});

test('This week is off again on each new card, and the item it adds waits in the week to be scheduled', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  const errors = await open(page, phone);
  await pane(page, 'Inbox').getByRole('button', { name: 'Process 3 items' }).click();
  const week = card(page).getByRole('button', { name: 'Add to this week' });
  if (phone) await expectTapTarget(week);
  await expect(week).toHaveAttribute('aria-pressed', 'false');
  await week.click();
  await expect(week).toHaveAttribute('aria-pressed', 'true');
  await processTo(page, phone, 'Paint the fence');
  await expect(toast(page)).toContainText('Added Call the bank to Paint the fence and to this week.');

  // The next card starts with it off, so this one goes to the project alone.
  await expect(title(page, 'Fix the gate')).toBeVisible();
  await expect(week).toHaveAttribute('aria-pressed', 'false');
  await processTo(page, phone, 'Paint the fence');
  await expect(toast(page)).toContainText('Added Fix the gate to Paint the fence.');
  await exit(page, phone);

  // Waiting in the week: in To schedule on Week, and on phone in the sheet behind the count on Today's strip.
  let lane = page.getByRole('region', { name: 'To schedule' });
  if (phone) {
    await nav(page).getByRole('button', { name: 'Today' }).click();
    lane = (await waitingSheet(page)).getByRole('region', { name: 'Waiting for today' });
  } else await nav(page).getByRole('button', { name: 'Week' }).click();
  // With no estimate, an item added to a project counts as an hour.
  await expect(lane.getByRole('button', { name: /^Call the bank, 1h, Project\b/ })).toBeVisible();
  await expect(lane.getByRole('button', { name: /^Fix the gate,/ })).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('Time shows on the card with no tap, saves the estimate as it moves, even for an item skipped, and each card starts from its own', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  const errors = await open(page, phone);
  await pane(page, 'Inbox').getByRole('button', { name: 'Process 3 items' }).click();
  // On the card under the title, with no Time chip beside it.
  const slider = card(page).getByRole('slider', { name: 'Time' });
  await expect(slider).toBeVisible();
  await expect(card(page).getByRole('button', { name: /^Time/ })).toHaveCount(0);
  if (phone) await expectTapTarget(slider);
  await expect(slider).toHaveAttribute('aria-valuetext', 'No estimate');
  await slider.focus();
  // Five minutes a step, each checked before the next, as each one saves.
  for (const text of ['5m', '10m', '15m', '20m', '25m', '30m']) {
    await page.keyboard.press('ArrowRight');
    await expect(slider).toHaveAttribute('aria-valuetext', text);
  }
  await processTo(page, phone, 'One offs');
  await expect(toast(page)).toContainText('Added Call the bank to One offs.');

  // Not the 30m just set: Fix the gate came with 2h.
  await expect(title(page, 'Fix the gate')).toBeVisible();
  await expect(slider).toHaveAttribute('aria-valuetext', '2h');
  await slider.focus();
  await page.keyboard.press('PageUp');
  await expect(slider).toHaveAttribute('aria-valuetext', '2h 30m');
  await card(page).getByRole('button', { name: 'Skip' }).click();
  await expect(title(page, 'Buy stamps')).toBeVisible();
  await expect(slider).toHaveAttribute('aria-valuetext', 'No estimate');
  await exit(page, phone);

  await expect(rows(page).filter({ hasText: 'Fix the gate' })).toContainText('2h 30m estimate');
  await (phone ? nav(page).getByRole('button', { name: 'More' }).click().then(() => pane(page, 'More').getByRole('button', { name: /^One offs/ }).click()) : nav(page).getByRole('button', { name: 'One offs' }).click());
  await expect(oneOffRow(page, 'Call the bank')).toContainText('30m');
  expect(errors).toEqual([]);
});

test('a title being edited when the item is added is saved to that item, and the next card shows its own title', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  const errors = await open(page, phone);
  await pane(page, 'Inbox').getByRole('button', { name: 'Process 3 items' }).click();
  await title(page, 'Call the bank').getByRole('button').click();
  await card(page).getByRole('textbox', { name: 'Title' }).fill('Call the bank about the loan');
  // On phone the thumb bar steps aside while the keyboard is up, and comes back once it's put away.
  if (phone) await card(page).getByRole('textbox', { name: 'Title' }).blur();
  await processTo(page, phone, 'One offs');
  await expect(toast(page)).toContainText('Added Call the bank about the loan to One offs.');
  await expect(title(page, 'Fix the gate')).toBeVisible();
  await expect(card(page).getByRole('textbox', { name: 'Title' })).toHaveCount(0);
  await exit(page, phone);

  await expect(rows(page)).toHaveText([/Fix the gate/, /Buy stamps/]);
  await (phone ? nav(page).getByRole('button', { name: 'More' }).click().then(() => pane(page, 'More').getByRole('button', { name: /^One offs/ }).click()) : nav(page).getByRole('button', { name: 'One offs' }).click());
  await expect(oneOffRow(page, 'Call the bank about the loan')).toBeVisible();
  expect(errors).toEqual([]);
});

test('desktop: W, E and G do what their buttons do, D asks and Enter or a second D deletes, and Ctrl or Cmd with Z steps back', async ({ page }, info) => {
  test.skip(info.project.name === 'phone', 'Keyboard shortcuts are for the desktop card.');
  const errors = await open(page, false);
  await pane(page, 'Inbox').getByRole('button', { name: 'Process 3 items' }).click();
  const picker = page.getByRole('combobox', { name: 'Where it goes' });
  await expect(picker).toBeFocused();

  // From Add to, Enter answers the question.
  await page.keyboard.press('Alt+KeyD');
  await expect(card(page).getByRole('alert')).toContainText('Delete this item?');
  await page.keyboard.press('Enter');
  await expect(toast(page)).toContainText('Deleted Call the bank.');
  await expect(title(page, 'Fix the gate')).toBeVisible();
  // Focus is back in Add to with nothing typed, so the shortcut steps back rather than undoing typing.
  await expect(picker).toBeFocused();
  await page.keyboard.press('ControlOrMeta+KeyZ');
  await expect(toast(page)).toContainText('Call the bank is back.');
  await expect(title(page, 'Call the bank')).toBeVisible();

  await page.keyboard.press('Alt+KeyW');
  await expect(card(page).getByRole('button', { name: 'Add to this week' })).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('Alt+KeyW');
  await expect(card(page).getByRole('button', { name: 'Add to this week' })).toHaveAttribute('aria-pressed', 'false');

  await page.keyboard.press('Alt+KeyE');
  await expect(card(page).getByRole('textbox', { name: 'Title' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(title(page, 'Call the bank').getByRole('button')).toBeFocused();

  await page.keyboard.press('Alt+KeyG');
  const goal = card(page).getByRole('form', { name: 'New goal' });
  await expect(goal.getByRole('textbox', { name: 'Name' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(goal).toHaveCount(0);
  await expect(page.getByRole('combobox', { name: 'Where it goes' })).toBeFocused();

  // Option H lists every key; Esc puts it away and leaves the card open.
  await page.keyboard.press('Alt+KeyH');
  const keys = page.getByRole('dialog', { name: 'All keys' });
  await expect(keys.getByRole('region', { name: 'Done with it' })).toContainText('Mark done');
  await page.screenshot({ path: info.outputPath('process-all-keys.png') });
  await page.keyboard.press('Escape');
  await expect(keys).toHaveCount(0);
  await expect(title(page, 'Call the bank')).toBeVisible();

  // On a button, Enter is that button's, so a second D answers.
  await page.keyboard.press('Alt+KeyD');
  await expect(card(page).getByRole('alert')).toContainText('Delete this item?');
  await page.keyboard.press('Alt+KeyD');
  await expect(toast(page)).toContainText('Deleted Call the bank.');
  await expect(title(page, 'Fix the gate')).toBeVisible();
  expect(errors).toEqual([]);
});

test('Mark done is plain with a tick, Delete waits in More, red with a bin, and Yes, delete is outlined red', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  const errors = await open(page, phone);
  await pane(page, 'Inbox').getByRole('button', { name: 'Process 3 items' }).click();
  const done = card(page).getByRole('button', { name: 'Mark done', exact: true });
  const more = card(page).getByRole('button', { name: 'More for Call the bank' });
  const remove = page.getByRole('menuitem', { name: 'Delete…' }).or(page.getByRole('dialog', { name: 'More for Call the bank' }).getByRole('button', { name: 'Delete…' }));
  // A token as the page has it now, as the rgb() a computed style gives.
  const token = (name: string) =>
    page.evaluate((n) => {
      const probe = document.createElement('i');
      probe.style.color = `var(${n})`;
      document.body.append(probe);
      const value = getComputedStyle(probe).color;
      probe.remove();
      return value;
    }, name);
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    // Neutral: it finishes the task, and isn't the loudest thing on the card.
    await expect(done).toHaveCSS('color', await token('--ink'));
    await expect(done.locator('[data-icon="done"]')).toBeVisible();
    // The Mac app draws More as macOS's own menu, in its own colours, so only the browser's is the page's to colour.
    if (onMac) continue;
    await more.click();
    await expect(remove).toHaveCSS('color', await token('--danger'));
    await expect(remove.locator('[data-icon="bin"]')).toBeVisible();
    await page.screenshot({ path: info.outputPath(`process-more-${scheme}.png`) });
    await page.keyboard.press('Escape');
    await expect(remove).toHaveCount(0);
  }
  await page.emulateMedia({ colorScheme: 'light' });
  // A press outside the menu, on the card, puts it away and does nothing else.
  if (!phone && !onMac) {
    const count = (await card(page).getByText('1 of 3').boundingBox())!;
    await more.click();
    await page.mouse.click(count.x + count.width / 2, count.y + count.height / 2);
    await expect(remove).toHaveCount(0);
    await expect(title(page, 'Call the bank')).toBeVisible();
  }
  if (phone) {
    // Undo keeps its icon and drops its word, still named for VoiceOver, and every button still fits the row.
    const undo = card(page).getByRole('button', { name: 'Undo and go back', exact: true });
    await expect(undo).toHaveText('');
    for (const button of [undo, card(page).getByRole('button', { name: 'Skip', exact: true }), done, more]) await expectTapTarget(button);
    const row = (await card(page).locator('.pxacts').boundingBox())!;
    const end = (await more.boundingBox())!;
    expect(end.x + end.width).toBeLessThanOrEqual(row.x + row.width + 0.5);
  }
  if (onMac) {
    await chooseFromMenu(page, 'Delete');
    await more.click();
    await expect.poll(() => menuShown(page)).toEqual(['Delete', '-', 'All Keys']);
  } else {
    await more.click();
    await remove.click();
  }
  const yes = card(page).getByRole('button', { name: 'Yes, delete' });
  // Outlined, so the filled button stays the one filled button.
  await expect(yes).toHaveCSS('border-color', await token('--danger'));
  await expect(yes).toHaveCSS('color', await token('--danger'));
  await expect(yes).not.toHaveCSS('background-color', await token('--danger'));
  await page.screenshot({ path: info.outputPath('process-delete-ask.png') });
  expect(errors).toEqual([]);
});

test('desktop: Enter adds the item from Time and the place field, and in the title field only keeps the new name', async ({ page }, info) => {
  test.skip(info.project.name === 'phone', 'Keys are for the desktop card.');
  const errors = await open(page, false);
  await pane(page, 'Inbox').getByRole('button', { name: 'Process 3 items' }).click();
  await processTo(page, false, 'One offs');
  await expect(toast(page)).toContainText('Added Call the bank to One offs.');

  // On Time, Enter adds the item to the place Add to shows. A first run carries nothing, so it's chosen first.
  await expect(title(page, 'Fix the gate')).toBeVisible();
  await fromPlaceList(page, false, 'One offs');
  const slider = card(page).getByRole('slider', { name: 'Time' });
  await slider.focus();
  await page.keyboard.press('PageUp');
  await expect(slider).toHaveAttribute('aria-valuetext', '2h 30m');
  await page.keyboard.press('Enter');
  await expect(toast(page)).toContainText('Added Fix the gate to One offs.');

  // In the title field, Enter only keeps the new name, with focus going to the place field, where a second Enter adds it.
  await fromPlaceList(page, false, 'One offs');
  await title(page, 'Buy stamps').getByRole('button').click();
  const field = card(page).getByRole('textbox', { name: 'Title' });
  await field.fill('Buy stamps for the cards');
  await page.keyboard.press('Enter');
  await expect(field).toHaveCount(0);
  await expect(title(page, 'Buy stamps for the cards')).toBeVisible();
  await expect(card(page).getByRole('combobox', { name: 'Where it goes' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(card(page)).toHaveCount(0);
  await expect(page.locator('.clearveil')).toHaveCount(0, { timeout: 4000 });
  await expect(toast(page)).toContainText('Added Buy stamps for the cards to One offs.');

  await nav(page).getByRole('button', { name: 'One offs' }).click();
  await expect(oneOffRow(page, 'Fix the gate')).toContainText('2h 30m');
  await expect(oneOffRow(page, 'Buy stamps for the cards')).toBeVisible();
  expect(errors).toEqual([]);
});

test('desktop: a second Enter adds the item once Enter has saved its title, date or description, and Enter held down stops at the save', async ({ page }, info) => {
  test.skip(info.project.name === 'phone', 'Keys are for the desktop card.');
  const errors = await open(page, false);
  await pane(page, 'Inbox').getByRole('button', { name: 'Process 3 items' }).click();
  const place = card(page).getByRole('combobox', { name: 'Where it goes' });
  await fromPlaceList(page, false, 'One offs');
  await title(page, 'Call the bank').getByRole('button').click();
  await card(page).getByRole('textbox', { name: 'Title' }).fill('Call the bank about the loan');
  // Held down, it saves the name and no more: each keydown after the first is a repeat, until it's let go.
  await page.keyboard.down('Enter');
  await expect(place).toBeFocused();
  for (let i = 0; i < 3; i++) await page.keyboard.down('Enter');
  await page.keyboard.up('Enter');
  await expect(title(page, 'Call the bank about the loan')).toBeVisible();
  await expect(place).toHaveAttribute('aria-expanded', 'false');
  await page.keyboard.press('Enter');
  await expect(toast(page)).toContainText('Added Call the bank about the loan to One offs.');

  await expect(title(page, 'Fix the gate')).toBeVisible();
  await fromPlaceList(page, false, 'One offs');
  await addDetail(page, 'Description');
  await card(page).getByRole('textbox', { name: 'Description' }).fill('Hinges');
  await page.keyboard.press('ControlOrMeta+Enter');
  await expect(card(page).locator('.pxdesc')).toContainText('Hinges');
  await expect(place).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(toast(page)).toContainText('Added Fix the gate to One offs.');

  await expect(title(page, 'Buy stamps')).toBeVisible();
  await fromPlaceList(page, false, 'One offs');
  await addDetail(page, 'Date');
  await card(page).getByLabel('Date', { exact: true }).fill('2026-11-13');
  await page.keyboard.press('Enter');
  await expect(card(page).getByRole('button', { name: 'Update date, Nov 13' })).toBeVisible();
  await expect(place).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(card(page)).toHaveCount(0);
  await expect(page.locator('.clearveil')).toHaveCount(0, { timeout: 4000 });
  await expect(toast(page)).toContainText('Added Buy stamps to One offs, for Nov 13.');
  expect(errors).toEqual([]);
});

test('a new project from Process needs a goal: Add project says so with focus on Goal, then makes it under the one chosen', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.clock.install({ time: NOW });
  await openSeeded(page, [{ type: 'objective', id: 'g1', fields: { title: 'Keep the house', state: 'active' } }, ...records]);
  await nav(page).getByRole('button', { name: phone ? 'Inbox, 3 to sort' : 'Inbox' }).click();
  await pane(page, 'Inbox').getByRole('button', { name: 'Process 3 items' }).click();
  if (phone) await card(page).getByRole('button', { name: /^Where it goes/ }).click();
  const picker = page.getByRole('combobox', { name: 'Where it goes' });
  await picker.fill('Fix up the shed');
  if (phone) await page.getByRole('option', { name: 'New project “Fix up the shed”' }).click();
  else await picker.press('Enter');
  const form = phone ? page.getByRole('dialog', { name: 'New project' }) : card(page).getByRole('form', { name: 'New project' });
  const goal = form.getByRole('combobox', { name: 'Goal' });
  await expect(goal).toHaveValue('');
  await expect(form.getByText('Every project sits under a goal.')).toBeVisible();
  await form.getByRole('button', { name: 'Add project' }).click();
  await expect(form.getByRole('alert')).toHaveText('Choose a goal for Fix up the shed, or make a new one.');
  await expect(goal).toBeFocused();
  await page.screenshot({ path: info.outputPath('process-project-needs-goal.png') });
  await goal.selectOption({ label: 'Keep the house' });
  await form.getByRole('button', { name: 'Add project' }).click();
  await expect(toast(page)).toContainText('Created Fix up the shed, under Keep the house.');
  await card(page).getByRole('button', { name: 'Add to Fix up the shed', exact: true }).click();
  await expect(toast(page)).toContainText('Added Call the bank to Fix up the shed.');
  expect(errors).toEqual([]);
});

test('the project Add to holds shows its milestone on one line, Change opens the list, and a new one is made as the item is added', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.clock.install({ time: NOW });
  await openSeeded(page, [
    ...records,
    { type: 'milestone', id: 'm1', fields: { project_id: 'p1', title: 'First coat', due: '2026-11-20' } },
    { type: 'milestone', id: 'm2', fields: { project_id: 'p1', title: 'Second coat', due: '2026-12-10' } },
  ]);
  await nav(page).getByRole('button', { name: phone ? 'Inbox, 3 to sort' : 'Inbox' }).click();
  await pane(page, 'Inbox').getByRole('button', { name: 'Process 3 items' }).click();
  if (phone) await card(page).getByRole('button', { name: /^Where it goes/ }).click();
  const picker = page.getByRole('combobox', { name: 'Where it goes' });
  await picker.fill('Paint');
  if (phone) await page.getByRole('dialog', { name: 'Where it goes' }).getByRole('option', { name: 'Paint the fence' }).click();
  else await picker.press('Enter');
  const change = card(page).getByRole('button', { name: /^Change milestone, / });
  await expect(change).toHaveAccessibleName('Change milestone, First coat');
  await expect(card(page).locator('.pkms')).toContainText('Under First coatdue Nov 20');
  if (phone) await expectTapTarget(change);
  await page.screenshot({ path: info.outputPath('process-milestones.png') });

  // Change opens the list (a popover on desktop, a sheet on phone), the chosen one lit; New milestone… there opens a
  // name field in place of the line, as Option M does on desktop. It's chosen once named, and made as the item is added.
  await change.click();
  const list = page.getByRole('listbox', { name: 'Milestones' });
  await expect(list.getByRole('option', { selected: true })).toHaveAccessibleName('First coat, due Nov 20');
  if (phone) for (const name of ['First coat, due Nov 20', 'Second coat, due Dec 10', 'No milestone']) await expectTapTarget(list.getByRole('option', { name }));
  await page.screenshot({ path: info.outputPath('process-milestone-list.png') });
  await list.getByRole('option', { name: 'New milestone…' }).click();
  const name = card(page).getByRole('textbox', { name: 'New milestone name' });
  await expect(name).toBeFocused();
  await name.fill('Sand it down');
  await name.press('Enter');
  await expect(change).toHaveAccessibleName('Change milestone, Sand it down');
  await card(page).getByRole('button', { name: 'Add to Paint the fence', exact: true }).click();
  await expect(toast(page)).toContainText('Added Call the bank to Paint the fence, under the new milestone Sand it down.');

  // In a first run nothing carries to the next card, but the project starts on it once chosen again. On desktop Option
  // U opens the list, the arrows move and Enter chooses; on phone, a tap.
  await expect(title(page, 'Fix the gate')).toBeVisible();
  await fromPlaceList(page, phone, 'Paint the fence');
  await expect(change).toHaveAccessibleName('Change milestone, Sand it down');
  if (phone) {
    await change.click();
    await list.getByRole('option', { name: 'Second coat, due Dec 10' }).click();
  } else {
    await page.keyboard.press('Alt+KeyU');
    await expect(page.getByRole('combobox', { name: 'Search milestones' })).toBeFocused();
    await page.keyboard.press('ArrowUp');
    await expect(list.getByRole('option', { selected: true })).toHaveAccessibleName('Second coat, due Dec 10');
    await page.keyboard.press('Enter');
  }
  await expect(change).toHaveAccessibleName('Change milestone, Second coat');
  await card(page).getByRole('button', { name: 'Add to Paint the fence', exact: true }).click();
  await expect(toast(page)).toContainText('Added Fix the gate to Paint the fence, under Second coat.');
  expect(errors).toEqual([]);
});

test('desktop: a click outside the card closes Process, as Exit does, and what was changed on the card stays', async ({ page }, info) => {
  test.skip(info.project.name === 'phone', 'On phone Process fills the screen, so there is no outside to click.');
  const errors = await open(page, false);
  await pane(page, 'Inbox').getByRole('button', { name: 'Process 3 items' }).click();
  const slider = card(page).getByRole('slider', { name: 'Time' });
  await slider.focus();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await expect(slider).toHaveAttribute('aria-valuetext', '10m');
  // A click on the card itself leaves it open.
  await card(page).getByText('1 of 3').click();
  await expect(card(page)).toBeVisible();
  await page.mouse.click(20, 980);
  await expect(card(page)).toHaveCount(0);
  await expect(rows(page)).toHaveText([/Call the bank/, /Fix the gate/, /Buy stamps/]);
  await expect(rows(page).filter({ hasText: 'Call the bank' })).toContainText('10m estimate');
  expect(errors).toEqual([]);
});

test('Time under the name and Add details send a task with its time straight to One offs, past the Inbox', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  const errors = await open(page, phone);
  const capture = await openCapture(page, phone);
  await capture.getByRole('combobox', { name: 'Capture to Inbox' }).fill('Return the books');
  // Time shows before Add details, one Tab from the name on desktop.
  const slider = capture.getByRole('slider', { name: 'Time estimate' });
  await expect(slider).toHaveAttribute('aria-valuetext', 'No estimate');
  if (phone) await slider.focus();
  else await page.keyboard.press('Tab');
  await expect(slider).toBeFocused();
  // Five minutes a step, each checked before the next.
  for (let m = 5; m < 60; m += 5) {
    await page.keyboard.press('ArrowRight');
    await expect(slider).toHaveAttribute('aria-valuetext', `${m}m`);
  }
  await page.keyboard.press('ArrowRight');
  await expect(slider).toHaveAttribute('aria-valuetext', '1h');
  await capture.getByRole('button', { name: 'Add details' }).click();
  await expect(capture.getByRole('slider', { name: 'Time estimate' })).toHaveCount(1);
  await capture.getByLabel('Send to').selectOption({ label: 'One offs' });
  const field = capture.getByRole('combobox', { name: 'Capture to One offs' });
  await expect(field).toHaveValue('Return the books');
  await expect(slider).toHaveAttribute('aria-valuetext', '1h');
  if (!phone) await expect(capture.getByText('Saves to One offs')).toBeVisible();
  if (phone) await capture.getByRole('button', { name: 'Save' }).click();
  else await field.press('Enter');
  await expect(phone ? toast(page) : capture.getByRole('status')).toContainText('Saved to One offs');
  await expect(capture).toHaveCount(0);

  await expect(rows(page)).toHaveCount(3);
  await (phone ? nav(page).getByRole('button', { name: 'More' }).click().then(() => pane(page, 'More').getByRole('button', { name: /^One offs/ }).click()) : nav(page).getByRole('button', { name: 'One offs' }).click());
  await expect(oneOffRow(page, 'Return the books')).toContainText('1h');
  expect(errors).toEqual([]);
});

test('Esc and Cancel drop what was typed, and on desktop a click outside keeps it until the field is empty', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  const errors = await open(page, phone);
  let capture = await openCapture(page, phone);
  await capture.getByRole('combobox', { name: 'Capture to Inbox' }).fill('Half a thought');
  await page.keyboard.press('Escape');
  await expect(capture).toHaveCount(0);
  await expect(rows(page)).toHaveCount(3);

  if (!phone) {
    // A click outside would lose what's typed, so it's kept; with the field empty, the click closes it.
    capture = await openCapture(page, phone);
    const field = capture.getByRole('combobox', { name: 'Capture to Inbox' });
    await expect(field).toHaveValue('');
    await field.fill('Half a thought');
    await page.mouse.click(20, 980);
    await expect(field).toHaveValue('Half a thought');
    await capture.getByRole('button', { name: 'Cancel' }).click();
    await expect(capture).toHaveCount(0);
    await expect(rows(page)).toHaveCount(3);
    capture = await openCapture(page, phone);
    await page.mouse.click(20, 980);
    await expect(capture).toHaveCount(0);
  }
  expect(errors).toEqual([]);
});

test('a shared description that was cut to fit says so under it', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  // As share import leaves it on this device, for the item whose description it cut.
  await page.addInitScript(() => localStorage.setItem('multiscale.cutShares', '["shared"]'));
  await page.clock.install({ time: NOW });
  await openSeeded(page, [{ type: 'task', id: 'shared', fields: { kind: 'inbox', title: 'Notes from the talk', notes: 'word '.repeat(4000).trim() } }]);
  await nav(page).getByRole('button', { name: phone ? 'Inbox, 1 to sort' : 'Inbox' }).click();
  await pane(page, 'Inbox').getByRole('button', { name: 'Process 1 item' }).click();
  await expect(title(page, 'Notes from the talk')).toBeVisible();
  const said = card(page).getByText('The description was cut to 20,000 characters.');
  await expect(said).toBeVisible();
  // Under the description's first two lines, not over them; Show all opens the rest.
  const lines = (await card(page).locator('.pxdesc .pxclamp').boundingBox())!;
  expect((await said.boundingBox())!.y).toBeGreaterThanOrEqual(lines.y + lines.height);
  const all = card(page).getByRole('button', { name: 'Show all of the description' });
  if (phone) await expectTapTarget(all);
  // Its words start where the description's do, and the pencil sits in the middle of its button.
  const ink = (target: Locator) =>
    target.evaluate((el) => {
      const words = document.createRange();
      words.selectNodeContents(el);
      return words.getBoundingClientRect().left;
    });
  expect(Math.abs((await ink(all)) - (await ink(card(page).locator('.pxdesc .pxclamp'))))).toBeLessThan(2);
  const pen = card(page).getByRole('button', { name: 'Edit description' });
  const middle = async (target: Locator) => {
    const box = (await target.boundingBox())!;
    return box.x + box.width / 2;
  };
  if (!phone) expect(Math.abs((await middle(pen)) - (await middle(pen.locator('svg'))))).toBeLessThanOrEqual(1);
  await all.click();
  await expect(card(page).locator('.pxdesc .pxclamp')).toHaveCount(0);
  // The same button, now Show less, which keeps focus on desktop (a phone's tap doesn't focus a button).
  const less = card(page).getByRole('button', { name: 'Show less of the description' });
  await expect(less).toHaveAttribute('aria-expanded', 'true');
  if (!phone) await expect(less).toBeFocused();
  expect(errors).toEqual([]);
});

test('phone: the decision is pinned in a thumb bar, whole on a tall phone and only the button and the bottom row on a short one, and follows the card at the accessibility text sizes', async ({ page }, info) => {
  test.skip(info.project.name !== 'phone', "The thumb bar is the phone's.");
  const errors = await open(page, true);
  const thumb = card(page).locator('.pxthumb');
  const field = card(page).getByRole('button', { name: 'Where it goes: Search projects or One offs', exact: true });
  const go = card(page).getByRole('button', { name: 'Choose where it goes' });
  const bottom = ['Undo and go back', 'Skip', 'Mark done', 'More for Call the bank'].map((name) => card(page).getByRole('button', { name, exact: true }));
  /** Everything pinned is in view and in reach, and the bar doesn't cover the card's title. */
  const pinnedInView = async () => {
    for (const button of [go, ...bottom]) {
      await expect(button).toBeInViewport({ ratio: 1 });
      await expectTapTarget(button);
    }
    const bar = (await thumb.boundingBox())!;
    const heading = (await title(page, 'Call the bank').boundingBox())!;
    // The card opens at its top, the title in view, though focus is on the place field below it.
    expect(heading.y).toBeGreaterThanOrEqual(0);
    expect(heading.y + heading.height).toBeLessThanOrEqual(bar.y);
  };
  /**
   * At the accessibility text sizes a pinned bar would leave the card too little room (about a quarter of the screen at
   * the largest), so the bar follows the card: the card opens at its title, and each button is in reach further down.
   */
  const followsCard = async () => {
    const heading = (await title(page, 'Call the bank').boundingBox())!;
    expect(heading.y).toBeGreaterThanOrEqual(0);
    expect(heading.y).toBeLessThan(844 / 2);
    for (const button of [go, ...bottom]) {
      await button.scrollIntoViewIfNeeded();
      await expect(button).toBeInViewport({ ratio: 1 });
      await expectTapTarget(button);
    }
    const bar = (await thumb.boundingBox())!;
    expect(bar.y, 'the bar after the card').toBeGreaterThan((await title(page, 'Call the bank').boundingBox())!.y);
  };

  await page.setViewportSize({ width: 390, height: 844 });
  await pane(page, 'Inbox').getByRole('button', { name: 'Process 3 items' }).click();
  await expect(title(page, 'Call the bank')).toBeVisible();
  await expect(thumb.getByRole('button', { name: 'Where it goes: Search projects or One offs', exact: true })).toBeVisible();
  await expect(thumb.getByRole('group', { name: 'Add to a week' })).toBeVisible();
  await pinnedInView();
  await page.screenshot({ path: info.outputPath('process-phone-full.png') });
  await field.click();
  await page.getByRole('dialog', { name: 'Where it goes' }).getByRole('option', { name: 'Paint the fence' }).click();
  await expect(card(page).getByRole('button', { name: 'Add to Paint the fence', exact: true })).toBeVisible();
  // A field on the card with the keyboard up: the bar steps out of the way.
  await title(page, 'Call the bank').getByRole('button').click();
  await expect(card(page).getByRole('textbox', { name: 'Title' })).toBeFocused();
  await expect(thumb).toBeHidden();
  await card(page).getByRole('button', { name: 'Cancel' }).click();
  await expect(thumb).toBeVisible();
  await card(page).getByRole('button', { name: 'Exit' }).click();

  // The iPhone SE and the larger of the usual text sizes pin only the filled button and the bottom row; the field follows
  // the card. At the accessibility sizes the bar follows it too. Landscape is the unit tests': this wide, the browser
  // draws the desktop card.
  for (const [size, body] of [[{ width: 375, height: 667 }, 17], [{ width: 390, height: 844 }, 28], [{ width: 390, height: 844 }, 53]] as const) {
    await page.setViewportSize(size);
    if (body !== 17) await textSize(page, body);
    await pane(page, 'Inbox').getByRole('button', { name: 'Process 3 items' }).click();
    await expect(title(page, 'Call the bank')).toBeVisible();
    await expect(thumb.getByRole('button', { name: 'Where it goes: Search projects or One offs', exact: true })).toHaveCount(0);
    await expect(card(page).locator('.pxscroll').getByRole('button', { name: 'Where it goes: Search projects or One offs', exact: true })).toBeAttached();
    if (body !== 17) await followsCard();
    else await pinnedInView();
    await page.screenshot({ path: info.outputPath(`process-phone-compact-${size.width}x${size.height}-${body}.png`) });
    await card(page).getByRole('button', { name: 'Exit' }).click();
  }
  expect(errors).toEqual([]);
});
