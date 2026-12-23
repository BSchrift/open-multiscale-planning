import { expect, test } from './platform';
import type { Locator, Page } from '@playwright/test';
import { addOneOff, choose, expectTapTarget, oneOffRow, openSeeded, pane, textSize } from './seed';
import type { Seed } from './seed';

// One offs beyond those oneoffs.spec.ts adds: a date range, monthly, a set time after it was last done and a flexible
// window, each moved on by its own rule when ticked; dates changed in place; Delete task from its popup; and the weekdays and a row's day editor on phone at any text size.

test.use({ timezoneId: 'America/Chicago' });

const NOW = new Date('2026-11-02T20:00:00Z'); // Monday 2pm.

const records: Seed[] = [
  { type: 'task', id: 'day', fields: { kind: 'one_off', title: 'Return the drill', schedule: { type: 'once', from: '2026-11-07' }, next_due: '2026-11-07' } },
  {
    type: 'task',
    id: 'weekly',
    fields: { kind: 'one_off', title: 'Feed the fish', schedule: { type: 'recurring', every: 1, unit: 'week', anchor: '2026-11-02' }, next_due: '2026-11-09' },
  },
];

async function openOneOffs(page: Page, phone: boolean) {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.clock.install({ time: NOW });
  await openSeeded(page, records);
  const nav = page.getByRole('navigation', { name: 'Main' });
  if (phone) {
    await nav.getByRole('button', { name: 'More' }).click();
    await page.getByRole('button', { name: /^One offs/ }).click();
  } else {
    await nav.getByRole('button', { name: 'One offs' }).click();
  }
  await expect(pane(page, 'One offs').getByRole('heading', { name: 'One offs', level: 1 })).toBeVisible();
  return errors;
}

const line = (page: Page, title: string) => oneOffRow(page, title).locator('.dlmeta > span').first();

test('adds one offs over a date range, monthly, a set time after last done and within a window, and a tick moves each by its own rule', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  const errors = await openOneOffs(page, phone);

  let form = await addOneOff(page);
  await form.getByLabel('Title').fill('Paint the shed');
  await form.getByRole('button', { name: 'Add day' }).click();
  await form.getByLabel('Day', { exact: true }).fill('2026-11-10');
  const end = form.getByRole('button', { name: 'Add end day', exact: true });
  if (phone) await expectTapTarget(end);
  await end.click();
  await form.getByLabel('End day').fill('2026-11-13');
  await form.getByRole('button', { name: 'Add one off' }).click();
  await expect(line(page, 'Paint the shed')).toContainText('Tue Nov 10 to Fri Nov 13, 30m');

  form = await addOneOff(page);
  await form.getByLabel('Title').fill('Pay the rent');
  await choose(form, 'Repeats', 'Monthly');
  await expect(form.getByRole('group', { name: 'On' })).toHaveCount(0);
  await form.getByLabel('Starts').fill('2026-11-15');
  await form.getByRole('button', { name: 'Add one off' }).click();
  await expect(line(page, 'Pay the rent')).toContainText('Monthly on the 15th, next Sun Nov 15, 30m');

  form = await addOneOff(page);
  await form.getByLabel('Title').fill('Get a haircut');
  await choose(form, 'Repeats', 'After last done');
  const weeks = form.getByRole('slider', { name: 'After you last did it' });
  await weeks.fill('6');
  await expect(weeks).toHaveAttribute('aria-valuetext', '6 weeks');
  await form.getByRole('button', { name: 'Add one off' }).click();
  await expect(line(page, 'Get a haircut')).toContainText('6 weeks after last done, next after first done, 30m');

  form = await addOneOff(page);
  await form.getByLabel('Title').fill('Change the furnace filter');
  await choose(form, 'Repeats', 'Within a window');
  // Each end of the window keeps the other in step: the shortest above the longest pulls the longest up with it, and the
  // longest below the shortest pulls it down.
  const least = form.getByRole('slider', { name: 'Every, at least' });
  const most = form.getByRole('slider', { name: 'At most' });
  await least.fill('5');
  await expect(most).toHaveAttribute('aria-valuetext', '5 months');
  await most.fill('1');
  await expect(least).toHaveAttribute('aria-valuetext', '1 month');
  await least.fill('2');
  await most.fill('4');
  await page.screenshot({ path: info.outputPath(`oneoff-window-${info.project.name}.png`) });
  await form.getByRole('button', { name: 'Add one off' }).click();
  await expect(line(page, 'Change the furnace filter')).toContainText(/^Every 2 to 4 months, next between /);

  // Ticked today, each repeating one stays a row on its next date; unticking puts it back.
  for (const [title, ticked] of [
    ['Pay the rent', 'Done today, next Tue Dec 15'],
    ['Get a haircut', 'Done today, next about Mon Dec 14'],
    ['Change the furnace filter', 'Done today, next between Sat Jan 2, 2027 and Tue Mar 2, 2027'],
  ] as const) {
    const was = await line(page, title).textContent();
    await oneOffRow(page, title).getByRole('checkbox', { name: `${title} done` }).click();
    await expect(line(page, title)).toContainText(ticked);
    await oneOffRow(page, title).getByRole('checkbox', { name: `${title} done` }).click();
    await expect(line(page, title)).toHaveText(was!);
  }
  expect(errors).toEqual([]);
});

test("changes a one off's day in place to a range and clears it, each with Undo, and Esc keeps a day not yet set", async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  const errors = await openOneOffs(page, phone);
  const p = pane(page, 'One offs');
  const change = p.getByRole('button', { name: 'Sat, update day for Return the drill' });
  if (phone) await expectTapTarget(change);
  await change.click();
  const dates = p.getByRole('form', { name: 'Dates for Return the drill' });
  await expect(dates.getByLabel('Day', { exact: true })).toHaveValue('2026-11-07');
  await dates.getByLabel('Day', { exact: true }).fill('2026-11-09');
  await page.keyboard.press('Escape');
  await expect(dates.getByRole('alert')).toHaveText("This day isn't set yet.");
  await expect(dates.getByRole('button', { name: 'Update day' })).toBeFocused();
  await dates.getByRole('button', { name: 'Add end day', exact: true }).click();
  await dates.getByLabel('End day').fill('2026-11-11');
  await dates.getByRole('button', { name: 'Update day' }).click();
  await expect(page.getByText('Moved Return the drill to Nov 9 to Nov 11.')).toBeVisible();
  await expect(line(page, 'Return the drill')).toContainText('Mon Nov 9 to Wed Nov 11');
  await page.locator('.toast').getByRole('button', { name: 'Undo' }).click();
  await expect(line(page, 'Return the drill')).toHaveText('Sat');

  await change.click();
  const clear = dates.getByRole('button', { name: 'Clear day' });
  if (phone) await expectTapTarget(clear);
  await clear.click();
  await expect(page.getByText('Removed the day from Return the drill.')).toBeVisible();
  await expect(p.getByRole('button', { name: 'Add day for Return the drill' })).toHaveText('Add day');
  await page.locator('.toast').getByRole('button', { name: 'Undo' }).click();
  await expect(line(page, 'Return the drill')).toHaveText('Sat');
  expect(errors).toEqual([]);
});

test('the add form says what it is missing, and its popup deletes a one off with Undo', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  const errors = await openOneOffs(page, phone);
  const form = await addOneOff(page);
  await form.getByRole('button', { name: 'Add one off' }).click();
  await expect(form.getByLabel('Title')).toBeFocused();
  await expect(form.getByLabel('Title')).toHaveAccessibleDescription('Give it a title.');
  await form.getByLabel('Title').fill('Paint the shed');
  await form.getByRole('button', { name: 'Add day' }).click();
  await form.getByRole('button', { name: 'Add end day', exact: true }).click();
  await form.getByLabel('End day').fill('2026-11-13');
  await form.getByRole('button', { name: 'Add one off' }).click();
  await expect(form.getByLabel('Day', { exact: true })).toBeFocused();
  await expect(form.getByLabel('Day', { exact: true })).toHaveAccessibleDescription('Pick a day.');
  await form.getByRole('button', { name: 'Cancel' }).click();

  const p = pane(page, 'One offs');
  await p.getByRole('button', { name: 'Feed the fish', exact: true }).click();
  const editor = page.getByRole('dialog', { name: 'Feed the fish' });
  const del = editor.getByRole('button', { name: 'Delete task' });
  if (phone) await expectTapTarget(del);
  await del.click();
  await expect(page.getByText('Deleted Feed the fish')).toBeVisible();
  await expect(oneOffRow(page, 'Feed the fish')).toHaveCount(0);
  const undo = page.locator('.toast').getByRole('button', { name: 'Undo' });
  // The row went with it, so focus waits on Undo.
  await expect(undo).toBeFocused();
  await undo.click();
  await expect(line(page, 'Feed the fish')).toContainText('Weekly, next Mon Nov 9');
  expect(errors).toEqual([]);
});

for (const px of [17, 53]) {
  test(`at ${px}px text, the weekdays, their error and a row's day editor are whole and in view`, async ({ page }, info) => {
    test.skip(info.project.name !== 'phone', "the phone's text sizes");
    const errors = await openOneOffs(page, true);
    await textSize(page, px);
    const width = page.viewportSize()!.width;
    const whole = async (what: Locator) => {
      const cut = await what.evaluateAll(
        (els, w) => els.filter((el) => el.scrollWidth > el.clientWidth + 1 || el.getBoundingClientRect().left < 0 || el.getBoundingClientRect().right > w).map((el) => el.textContent),
        width,
      );
      expect(cut).toEqual([]);
    };
    const form = await addOneOff(page);
    await form.getByLabel('Title').fill('Paint the shed');
    await choose(form, 'Repeats', 'Weekly');
    const on = form.getByRole('group', { name: 'On' });
    await whole(on.locator('.daychip'));
    await whole(on.getByRole('button'));
    await on.getByRole('checkbox', { name: 'Monday' }).click();
    await form.getByLabel('Starts').scrollIntoViewIfNeeded();
    await form.getByRole('button', { name: 'Add one off' }).click();
    const monday = on.getByRole('checkbox', { name: 'Monday' });
    await expect(monday).toBeFocused();
    await expect(on.getByText('Choose at least one day.')).toBeInViewport({ ratio: 1 });
    await expect(on.locator('.daychip').first()).toBeInViewport({ ratio: 1 });
    // Neither is under the sheet's pinned head or foot.
    const [day, error, foot] = await Promise.all([monday, on.getByText('Choose at least one day.'), form.getByRole('button', { name: 'Cancel' })].map((el) => el.boundingBox()));
    const head = await form.getByRole('heading', { name: 'Add a one off' }).boundingBox();
    if (px === 17) expect(day!.y).toBeGreaterThanOrEqual(head!.y + head!.height);
    expect(error!.y + error!.height).toBeLessThanOrEqual(foot!.y);
    await form.getByRole('button', { name: 'Cancel' }).click();

    await pane(page, 'One offs').getByRole('button', { name: 'Sat, update day for Return the drill' }).click();
    const buttons = pane(page, 'One offs').getByRole('form', { name: 'Dates for Return the drill' }).locator('.btnrow > button');
    await whole(buttons);
    const boxes = await Promise.all((await buttons.all()).map((b) => b.boundingBox()));
    // On one line, Cancel first; at the largest text a line each at one width, Update day first.
    if (px === 17) expect(boxes.map((b) => b!.y)).toEqual([boxes[0]!.y, boxes[0]!.y]);
    else expect(boxes.map((b) => Math.round(b!.width))).toEqual([Math.round(boxes[0]!.width), Math.round(boxes[0]!.width)]);
    await expect(buttons).toHaveText(px === 17 ? ['Cancel', 'Update day'] : ['Update day', 'Cancel']);
    expect(errors).toEqual([]);
  });
}
