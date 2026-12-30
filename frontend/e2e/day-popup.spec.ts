// The task popup's day, deadline and time of day, for every kind: a one off's deadline apart from its day, and an Inbox
// item's day with a time range, which it keeps in the Inbox. Both the popup and One offs' add form start with no day, no
// time and no deadline, behind Add day, Add time and Add deadline, each with a Clear button once there.

import { expect, test } from './platform';
import type { Locator, Page } from '@playwright/test';
import { expectNoSideways, expectTapTarget, openSeeded, pane, readRecord, textSize } from './seed';
import type { Seed } from './seed';

test.use({ timezoneId: 'America/Chicago' });

const NOW = new Date('2026-11-02T20:00:00Z'); // Monday 2pm in Chicago.
const records: Seed[] = [
  { type: 'week_plan', id: 'week:2026-11-02', fields: { week_start: '2026-11-02', finished_at: '2026-11-02T14:00:00Z' } },
  { type: 'task', id: 'stamps', fields: { kind: 'one_off', title: 'Buy stamps', estimate_min: 15, schedule: { type: 'once', from: '2026-11-04' }, next_due: '2026-11-04' } },
  { type: 'task', id: 'parcel', fields: { kind: 'inbox', title: 'Pick up the parcel' } },
];
const shots = (name: string) => `${process.env.SHOTS_DIR ?? test.info().outputDir}/${name}.png`;
const popupOf = (page: Page, title: string) => page.locator(`.sheet.taskpop[aria-label="${title}"]`);

async function open(page: Page) {
  await page.clock.install({ time: NOW });
  await openSeeded(page, records);
}

for (const theme of ['light', 'dark'] as const) {
  test(`a one off takes a deadline apart from its day from its popup, ${theme}`, async ({ page }, info) => {
    await page.emulateMedia({ colorScheme: theme });
    await open(page);
    const nav = page.getByRole('navigation', { name: 'Main' });
    if (info.project.name === 'phone') {
      await nav.getByRole('button', { name: 'More' }).click();
      await page.getByRole('button', { name: /^One offs/ }).click();
    } else await nav.getByRole('button', { name: 'One offs' }).click();
    await pane(page, 'One offs').getByRole('button', { name: 'Buy stamps', exact: true }).click();
    const popup = popupOf(page, 'Buy stamps');
    await expect(popup.getByLabel('Day', { exact: true })).toHaveValue('2026-11-04');
    await popup.getByRole('button', { name: 'Add deadline' }).click();
    await expect(popup.getByLabel('Deadline', { exact: true })).toBeFocused();
    await popup.getByLabel('Deadline', { exact: true }).fill('2026-11-13');
    await popup.getByLabel('Deadline', { exact: true }).scrollIntoViewIfNeeded();
    await page.screenshot({ path: shots(`popup-deadline-${info.project.name}-${theme}`) });
    await popup.getByRole('button', { name: 'Save' }).click();
    await expect(page.getByText('Saved Buy stamps.')).toBeVisible();
    await expect.poll(async () => readRecord(page, 'task', 'stamps')).toMatchObject({ deadline: true, next_due: '2026-11-13', planned_for: { from: '2026-11-04' } });
  });
}

test("an Inbox item takes a day and a time range, and stays in the Inbox", async ({ page }, info) => {
  await open(page);
  await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: /^Inbox/ }).click();
  await pane(page, 'Inbox').getByRole('button', { name: 'Pick up the parcel', exact: true }).click();
  const popup = popupOf(page, 'Pick up the parcel');
  await popup.getByRole('button', { name: 'Add day' }).click();
  await popup.getByLabel('Day', { exact: true }).fill('2026-11-02');
  await popup.getByRole('button', { name: 'Add time' }).click();
  await expect(popup.getByRole('button', { name: 'Add deadline' })).toBeVisible();
  await popup.getByLabel('Start time').fill('15:00');
  await popup.getByLabel('End time').fill('17:00');
  await popup.getByLabel('End time').scrollIntoViewIfNeeded();
  await page.screenshot({ path: shots(`popup-between-${info.project.name}-light`) });
  if (info.project.name === 'phone') {
    await textSize(page, 53);
    await popup.getByLabel('End time').scrollIntoViewIfNeeded();
    await expectNoSideways(popup);
    await page.screenshot({ path: shots('popup-between-phone-largest-text-light') });
  }
  await popup.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('Saved Pick up the parcel.')).toBeVisible();
  await expect(pane(page, 'Inbox').getByRole('button', { name: 'Pick up the parcel', exact: true })).toBeVisible();
  await expect.poll(async () => readRecord(page, 'task', 'parcel')).toMatchObject({ kind: 'inbox', next_due: '2026-11-02', between_from: 900, between_to: 1020 });
});

/** A quiet + button's plus, where it starts and how big, and where its words start. */
const plusOf = (button: Locator) =>
  button.evaluate((el) => {
    const plus = el.querySelector('svg')!.getBoundingClientRect();
    const words = document.createRange();
    words.selectNodeContents(el.lastChild!);
    return { x: plus.x, size: plus.width, words: words.getBoundingClientRect().x };
  });

/**
 * Add day, a day, then Add time and a range, with a shot at each step, Clear day and Clear time there once set. The
 * popup has Add tag too, which lines up with them.
 */
async function addDayAndTime(page: Page, where: Locator, name: string, day: string, tags = false) {
  const shot = (step: string) => page.screenshot({ path: shots(`${name}-${step}`) });
  await expect(where.getByLabel('Day', { exact: true })).toHaveCount(0);
  await expect(where.getByLabel('Deadline', { exact: true })).toHaveCount(0);
  await expect(where.getByRole('button', { name: 'Add time' })).toHaveCount(0);
  const addDay = where.getByRole('button', { name: 'Add day' });
  await addDay.scrollIntoViewIfNeeded();
  await shot('opened');
  const addDayAt = (await addDay.locator('svg').boundingBox())!.x;
  await addDay.click();
  await expect(where.getByLabel('Day', { exact: true })).toBeFocused();
  await where.getByRole('button', { name: 'Add deadline' }).scrollIntoViewIfNeeded();
  await shot('add-day');
  await where.getByLabel('Day', { exact: true }).fill(day);
  // Add day, Add end date and Add time are quiet, each plus where the Day field starts, past only the button's 1px
  // border, as in Capture.
  const dayAt = (await where.getByLabel('Day', { exact: true }).boundingBox())!.x;
  for (const name of ['Add end date', 'Add time']) {
    const plus = (await where.getByRole('button', { name }).locator('svg').boundingBox())!;
    expect(Math.abs(plus.x - dayAt), `${name} flush with Day`).toBeLessThanOrEqual(1);
  }
  expect(Math.abs(addDayAt - dayAt), 'Add day flush with Day').toBeLessThanOrEqual(1);
  // Add tag under them as they are: its plus where theirs is and as big, its words where theirs start.
  if (tags) {
    const [time, tag] = await Promise.all([plusOf(where.getByRole('button', { name: 'Add time' })), plusOf(where.getByRole('button', { name: 'Add tag' }))]);
    expect(Math.abs(tag.x - time.x), 'Add tag flush with Add time').toBeLessThanOrEqual(0.5);
    expect(Math.abs(tag.size - time.size), "Add tag's plus as big as Add time's").toBeLessThanOrEqual(0.5);
    expect(Math.abs(tag.words - time.words), "Add tag's words where Add time's start").toBeLessThanOrEqual(0.5);
  }
  await where.getByRole('button', { name: 'Add time' }).click();
  await expect(where.getByLabel('Start time')).toBeFocused();
  await where.getByLabel('Start time').fill('15:00');
  await where.getByLabel('End time').fill('17:00');
  for (const clear of ['Clear day', 'Clear time']) await expect(where.getByRole('button', { name: clear })).toBeVisible();
  await where.getByRole('button', { name: 'Clear time' }).scrollIntoViewIfNeeded();
  await expectLinedUp(where);
  await shot('day-and-time');
}

/** Each field and its Clear button on one line at one height, and Clear day over Clear time, as in Capture. */
async function expectLinedUp(where: Locator) {
  const box = async (l: Locator) => (await l.boundingBox())!;
  const [day, clearDay, from, to, clearTime] = await Promise.all(
    [where.getByLabel('Day', { exact: true }), where.getByRole('button', { name: 'Clear day' }), where.getByLabel('Start time'), where.getByLabel('End time'), where.getByRole('button', { name: 'Clear time' })].map(box),
  );
  for (const [a, b] of [[day!, clearDay!], [from!, to!], [from!, clearTime!]] as const) {
    expect(Math.abs(a.y - b.y)).toBeLessThanOrEqual(0.5);
    expect(Math.abs(a.height - b.height)).toBeLessThanOrEqual(0.5);
  }
  expectClearsLinedUp(clearDay!, clearTime!, day!);
  expect(Math.abs(day!.x - from!.x)).toBeLessThanOrEqual(0.5);
}

/** Clear day over Clear time, beside their fields or under them, never taller than a field. */
function expectClearsLinedUp(clearDay: { x: number; width: number; height: number }, clearTime: { x: number; width: number; height: number }, field: { height: number }) {
  expect(Math.abs(clearDay.x + clearDay.width - (clearTime.x + clearTime.width)), 'Clear day over Clear time').toBeLessThanOrEqual(0.5);
  for (const b of [clearDay, clearTime]) expect(b.height, 'a Clear button no taller than a field').toBeLessThanOrEqual(field.height + 0.5);
}

for (const theme of ['light', 'dark'] as const) {
  test(`the popup and the add form start with no day and no time, and add each by its button, ${theme}`, async ({ page }, info) => {
    const phone = info.project.name === 'phone';
    test.skip(theme === 'dark' && phone, 'One dark run is enough');
    await page.emulateMedia({ colorScheme: theme });
    await open(page);
    await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: /^Inbox/ }).click();
    await pane(page, 'Inbox').getByRole('button', { name: 'Pick up the parcel', exact: true }).click();
    const popup = popupOf(page, 'Pick up the parcel');
    await addDayAndTime(page, popup, `popup-${info.project.name}-${theme}`, '2026-11-03', true);
    if (phone) for (const name of ['Clear day', 'Clear time']) await expectTapTarget(popup.getByRole('button', { name }));
    await popup.getByRole('button', { name: 'Clear day' }).click();
    await expect(popup.getByRole('button', { name: 'Add day' })).toBeFocused();
    await expect(popup.getByLabel('Start time')).toHaveCount(0);
    await popup.getByRole('button', { name: 'Cancel' }).click();
    if (theme === 'dark') return;

    const nav = page.getByRole('navigation', { name: 'Main' });
    if (phone) {
      await nav.getByRole('button', { name: 'More' }).click();
      await page.getByRole('button', { name: /^One offs/ }).click();
      await pane(page, 'One offs').getByRole('button', { name: 'Add one off' }).click();
    } else await nav.getByRole('button', { name: 'One offs' }).click();
    const form = phone ? page.getByRole('dialog', { name: 'Add a one off' }) : pane(page, 'One offs').getByRole('form', { name: 'Add a one off' });
    await form.getByLabel('Title').fill('Post the forms');
    await addDayAndTime(page, form, `oneoffs-form-${info.project.name}-light`, '2026-11-05');
    if (phone) {
      await textSize(page, 53);
      await form.getByRole('button', { name: 'Clear time' }).scrollIntoViewIfNeeded();
      // Nothing in the add sheet reaches past its right edge. The copy of the title that its tags' fills are drawn in is
      // cut at the field's edge, as the title is, so the layer that cuts it is what's measured.
      const past = await form.evaluate((el) => {
        const right = el.getBoundingClientRect().right;
        const cut = (c: Element) => !!c.parentElement?.closest('.tagfillslayer');
        return [...el.querySelectorAll('*')].filter((c) => !cut(c) && c.getBoundingClientRect().right > right + 0.5).map((c) => c.outerHTML.slice(0, 90));
      });
      expect(past).toEqual([]);
      const [clearDay, clearTime] = await Promise.all(['Clear day', 'Clear time'].map(async (name) => (await form.getByRole('button', { name }).boundingBox())!));
      expectClearsLinedUp(clearDay!, clearTime!, (await form.getByLabel('Day', { exact: true }).boundingBox())!);
      await page.screenshot({ path: shots('oneoffs-form-phone-largest-text-light') });
    }
    await form.getByRole('button', { name: 'Add one off' }).click();
    await expect(page.getByText('Post the forms', { exact: true }).first()).toBeVisible();
    // On desktop the form stays, ready for the next with no day again; on phone its sheet closes.
    if (!phone) await expect(form.getByRole('button', { name: 'Add day' })).toBeVisible();
  });
}
