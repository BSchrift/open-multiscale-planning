// How Settings' rows are laid out: each control and action at its row's end, a choice drawn one way at one text size, and
// at the largest text every word inside its card.

import { expect, test } from './platform';
import type { Locator, Page } from '@playwright/test';
import { openSeeded, pane, textSize } from './seed';
import type { Seed } from './seed';

test.use({ timezoneId: 'America/Chicago' });

const records: Seed[] = [
  { type: 'calendar_source', id: 'src1', fields: { google_id: 'cal-a', name: 'Work', mode: 'block' } },
  { type: 'calendar', id: 'calendar', fields: { connected: true, synced_at: '2026-11-02T19:58:00Z', events: [] } },
];

const settings = (page: Page) => pane(page, 'Settings');

async function open(page: Page, phone: boolean) {
  await page.clock.setFixedTime(new Date('2026-11-02T20:00:00Z')); // Monday 2pm.
  await openSeeded(page, records);
  const nav = page.getByRole('navigation', { name: 'Main' });
  if (phone) {
    await nav.getByRole('button', { name: 'More' }).click();
    await pane(page, 'More').getByRole('button', { name: /^Settings/ }).click();
  } else await nav.getByRole('button', { name: 'Settings' }).click();
  await expect(settings(page).getByRole('heading', { name: 'Settings', level: 1 })).toBeVisible();
}

/** Phone: a group's own page. */
async function group(page: Page, name: string) {
  await settings(page).getByRole('button', { name, exact: true }).click();
  await expect(settings(page).getByRole('heading', { name, level: 1 })).toBeVisible();
}

const box = async (l: Locator) => (await l.boundingBox())!;
/** Each element's words as they're drawn. */
const drawn = (els: Locator) =>
  els.evaluateAll((all) =>
    all.map((el) => {
      const range = document.createRange();
      range.selectNodeContents(el);
      const { left, right } = range.getBoundingClientRect();
      return { text: el.textContent, left, right };
    }),
  );
const beside = (a: { y: number; height: number }, b: { y: number; height: number }) => a.y < b.y + b.height && b.y < a.y + a.height;

test("phone at the largest text: a row's chevron stays at its end beside its words, and its actions fill the row under them", async ({ page }, info) => {
  test.skip(info.project.name !== 'phone', "the phone's rows");
  await open(page, true);
  await textSize(page, 53);
  const card = await box(settings(page).locator('.settinggroup').first());
  for (const row of await settings(page).locator('.lrow.goes').all()) {
    const [chevron, words] = [await box(row.locator('.lrowtrail .ico')), await box(row.locator('.lrowmain'))];
    expect(beside(chevron, words), 'the chevron beside its words').toBe(true);
    expect(card.x + card.width - chevron.x - chevron.width, 'and at the end').toBeLessThanOrEqual(18);
  }
  await group(page, 'Planning');
  const inside = await box(settings(page).getByRole('group', { name: 'Unavailable, 10pm to 7am' }));
  for (const name of ['Remove 10pm to 7am', 'Add unavailable time', /planning cadence$/]) {
    const button = await box(settings(page).getByRole('button', { name }));
    expect(button.width, `${name} fills its row`).toBeGreaterThanOrEqual(inside.width - 34);
  }
});

test('phone at the largest text: an unavailable time keeps its words, ticks and labels whole inside its card', async ({ page }, info) => {
  test.skip(info.project.name !== 'phone', "the phone's rows");
  await open(page, true);
  await group(page, 'Planning');
  await textSize(page, 53);
  const row = settings(page).getByRole('group', { name: 'Unavailable, 10pm to 7am' });
  const card = await box(row);
  const fills = await drawn(row.getByRole('group', { name: 'Fill in days' }).getByRole('button'));
  const labels = (await drawn(row.locator('.hourticks span'))).filter((l) => l.right > l.left);
  for (const w of [...fills, ...labels]) {
    expect(w.left, `${w.text}: starts inside the card`).toBeGreaterThanOrEqual(card.x);
    expect(w.right, `${w.text}: ends inside the card`).toBeLessThanOrEqual(card.x + card.width);
  }
  expect(fills).toHaveLength(3);
  for (const [i, label] of labels.entries()) if (i) expect(label.left, `${label.text} clear of ${labels[i - 1]!.text}`).toBeGreaterThan(labels[i - 1]!.right);
  for (const tick of await row.getByRole('checkbox', { name: /^(Projects|One offs)$/ }).all()) {
    expect((await box(tick)).width, 'a tick the size of its words').toBeGreaterThanOrEqual(40);
    // The iPhone's own checkbox stays small in a larger box.
    await expect(tick).toHaveCSS('appearance', 'none');
  }
  for (const chip of await row.locator('.daychip').all()) {
    const [name] = await drawn(chip.locator('span'));
    const around = await box(chip);
    expect(name!.left, `${name!.text} inside its chip`).toBeGreaterThanOrEqual(around.x);
    expect(name!.right, `${name!.text} inside its chip`).toBeLessThanOrEqual(around.x + around.width);
  }
});

test("phone: one action sits beside its row's words, and the first row on a card has no line over it", async ({ page }, info) => {
  test.skip(info.project.name !== 'phone', "the phone's rows");
  await open(page, true);
  await group(page, 'Account');
  const signIn = settings(page).getByRole('button', { name: 'Sign in' });
  expect(beside(await box(signIn), await box(settings(page).locator('.lrowmain')))).toBe(true);
  await settings(page).getByRole('button', { name: 'Back to Settings' }).click();
  await group(page, 'Planning');
  const line = () => settings(page).locator('.settinggroup').first().evaluate((e) => getComputedStyle(e.firstElementChild!).borderTopWidth);
  expect(await line()).toBe('0px');
});

test('phone: first run keeps the current step in view as the text grows, and its first card has no line over it', async ({ page }, info) => {
  test.skip(info.project.name !== 'phone', "the phone's frame");
  await page.goto('/');
  await page.getByRole('button', { name: 'Skip' }).click();
  await expect(page.getByRole('heading', { name: 'Unavailable hours' })).toBeVisible();
  expect(await page.locator('.settinggroup').evaluate((e) => getComputedStyle(e.firstElementChild!).borderTopWidth)).toBe('0px');
  await textSize(page, 53);
  const steps = page.getByRole('tablist', { name: 'Steps' });
  const inView = async () => {
    const [room, step] = [await box(steps), await box(steps.getByRole('tab', { selected: true }))];
    return step.x >= room.x - 1 && step.x + step.width <= room.x + room.width + 1;
  };
  await expect.poll(inView).toBe(true);
});

test("desktop: every row's actions are at its end, in one column with its controls", async ({ page }, info) => {
  test.skip(info.project.name === 'phone', "desktop's rows");
  await open(page, false);
  const row = settings(page).getByRole('group', { name: 'Unavailable, 10pm to 7am' });
  const remove = await box(row.getByRole('button', { name: /^Remove/ }));
  const end = remove.x + remove.width;
  for (const [group, words, last] of [
    ['Account', '.lrowtitle', /^(Sign in|Sync now)$/],
    ['Google Calendar', '.lrowtitle', 'Refresh'],
  ] as const) {
    const card = settings(page).getByRole('region', { name: group });
    const button = await box(card.getByRole('button', { name: last }));
    expect(beside(button, await box(card.locator(words).first())), `${group}'s action beside its words`).toBe(true);
    expect(Math.abs(button.x + button.width - end), `${group}'s action in the column`).toBeLessThanOrEqual(1);
  }
  const aim = settings(page).locator('.estslider');
  const size = (l: Locator) => l.evaluate((e) => getComputedStyle(e).fontSize);
  expect(await size(aim.getByText('Weekly one offs aim'))).toBe(await size(settings(page).getByText('Planning cadence', { exact: true })));
  const [value] = await drawn(aim.locator('.estbtn'));
  expect(Math.abs(value!.right - end), "the aim's value ends in the controls' column").toBeLessThanOrEqual(2);
  expect(await size(row.getByText('Days', { exact: true }))).toBe(await size(row.getByText('Closed to', { exact: true })));
  // One offs' tick is nearer its own word.
  const [projects, oneOffs] = await drawn(row.locator('.closedto label > span'));
  const tick = await box(row.getByRole('checkbox', { name: 'One offs' }));
  expect(tick.x - projects!.right).toBeGreaterThan(2 * (oneOffs!.left - tick.x - tick.width));
});
