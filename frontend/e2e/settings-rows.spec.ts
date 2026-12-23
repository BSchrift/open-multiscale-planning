// How Settings' rows are laid out: each control in one column, a choice drawn one way at one text size, and at the largest
// text every word inside its card.

import { expect, test } from './platform';
import type { Locator, Page } from '@playwright/test';
import { openSeeded, pane, textSize } from './seed';
import type { Seed } from './seed';

test.use({ timezoneId: 'America/Chicago' });

const records: Seed[] = [
  { type: 'calendar_source', id: 'src1', fields: { google_id: 'cal-a', name: 'Work', mode: 'block' } },
  { type: 'calendar_source', id: 'src2', fields: { google_id: 'cal-b', name: 'Family', mode: 'info' } },
  { type: 'calendar_source', id: 'src3', fields: { google_id: 'cal-c', name: 'Holidays in United States', mode: 'ignore' } },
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
  await expect(settings(page).getByRole('radiogroup', { name: 'Work' })).toBeVisible();
}

/** Each element's words as they're drawn, and the box they're in. */
const drawn = (els: Locator) =>
  els.evaluateAll((all) =>
    all.map((el) => {
      const range = document.createRange();
      range.selectNodeContents(el);
      const words = range.getBoundingClientRect();
      const box = el.getBoundingClientRect();
      return { text: el.textContent, lines: new Set([...range.getClientRects()].map((r) => Math.round(r.top))).size, left: words.left, right: words.right, top: box.top, bottom: box.bottom, before: words.left - box.left, after: box.right - words.right };
    }),
  );

test("phone: a choice of three is one line of even segments, before and after the phone's text has been at its largest", async ({ page }, info) => {
  test.skip(info.project.name !== 'phone', "the phone's rows");
  await open(page, true);
  const oneLine = async (when: string) => {
    for (const name of ['Work', 'Family', 'Holidays in United States', 'Appearance']) {
      const segments = await drawn(settings(page).getByRole('radiogroup', { name }).getByRole('radio'));
      expect(new Set(segments.map((s) => Math.round(s.top))).size, `${name} on one line ${when}`).toBe(1);
      for (const s of segments) {
        expect(s.lines, `${name}, ${s.text}: lines ${when}`).toBe(1);
        expect(s.before, `${name}, ${s.text}: room before ${when}`).toBeGreaterThanOrEqual(4);
        expect(Math.abs(s.before - s.after), `${name}, ${s.text}: centred ${when}`).toBeLessThanOrEqual(1);
      }
    }
  };
  await oneLine('at first');
  await textSize(page, 53);
  await expect(settings(page).getByRole('radiogroup', { name: 'Appearance' })).toHaveClass(/stacked/);
  await textSize(page, 17);
  await expect(settings(page).getByRole('radiogroup', { name: 'Appearance' })).not.toHaveClass(/stacked/);
  await oneLine('after');
});

test('phone at the largest text: an unavailable time keeps its words, ticks and labels whole inside its card', async ({ page }, info) => {
  test.skip(info.project.name !== 'phone', "the phone's rows");
  await open(page, true);
  await textSize(page, 53);
  const row = settings(page).getByRole('group', { name: 'Unavailable, 10pm to 7am' });
  const card = (await row.boundingBox())!;
  const fills = await drawn(row.getByRole('group', { name: 'Fill in days' }).getByRole('button'));
  const labels = (await drawn(row.locator('.hourticks span'))).filter((l) => l.right > l.left);
  for (const w of [...fills, ...labels]) {
    expect(w.left, `${w.text}: starts inside the card`).toBeGreaterThanOrEqual(card.x - 1);
    expect(w.right, `${w.text}: ends inside the card`).toBeLessThanOrEqual(card.x + card.width + 1);
  }
  expect(fills).toHaveLength(3);
  for (const [i, label] of labels.entries()) if (i) expect(label.left, `${label.text} clear of ${labels[i - 1]!.text}`).toBeGreaterThan(labels[i - 1]!.right);
  for (const tick of await row.getByRole('checkbox', { name: /^(Projects|One offs)$/ }).all()) {
    expect((await tick.boundingBox())!.width, 'a tick the size of its words').toBeGreaterThanOrEqual(40);
    // The iPhone's own checkbox stays small in a larger box.
    await expect(tick).toHaveCSS('appearance', 'none');
  }
});

test('phone: first run keeps its one button at the end of the footer once the text has been at its largest', async ({ page }, info) => {
  test.skip(info.project.name !== 'phone', "the phone's footer");
  await page.goto('/');
  await page.getByRole('button', { name: 'Skip' }).click();
  const next = page.getByRole('button', { name: 'Next' });
  const at = (await next.boundingBox())!;
  await textSize(page, 53);
  await expect.poll(async () => (await next.boundingBox())!.width).toBeGreaterThan(300);
  await textSize(page, 17);
  await expect.poll(() => next.boundingBox()).toEqual(at);
});

test('desktop: rows have even room, and their words and controls keep one column at each side', async ({ page }, info) => {
  test.skip(info.project.name === 'phone', "desktop's rows");
  await open(page, false);
  const box = async (l: Locator) => (await l.boundingBox())!;
  // The first calendar has none after it only at the card's foot, so the ones between are measured.
  for (const name of ['Family', 'Holidays in United States']) {
    const track = settings(page).getByRole('radiogroup', { name });
    const row = await track.evaluate((e) => {
      const r = e.closest('.setting')!.getBoundingClientRect();
      const next = e.closest('.setting')!.nextElementSibling!.getBoundingClientRect();
      return { top: r.top, end: next.top };
    });
    const t = await box(track);
    expect(Math.abs(t.y - row.top - (row.end - t.y - t.height)), `${name}: as much room under as over`).toBeLessThanOrEqual(2);
  }
  // A switch's meta line sits as close to its name as any other row's.
  for (const [name, meta] of [
    ['Planning cadence', /^(Calendar quarters|Not set)/],
    ['Ask if I\'ve started, unless I already tapped Start', /^A paused block/],
  ] as const) {
    const [n, m] = [await box(settings(page).getByText(name, { exact: true }).last()), await box(settings(page).getByText(meta).first())];
    expect(m.y - n.y - n.height, `${name}: its meta line`).toBeLessThanOrEqual(8);
  }
  const row = settings(page).getByRole('group', { name: 'Unavailable, 10pm to 7am' });
  const [every] = await drawn(row.getByRole('button', { name: 'Every day' }));
  const column = (await box(row)).x;
  expect(Math.abs(every!.left - column), 'Every day starts in the column').toBeLessThanOrEqual(2);
  expect(Math.abs((await box(row.getByRole('checkbox', { name: 'Projects' }))).x - column), 'so do the ticks').toBeLessThanOrEqual(2);
  // One offs' tick is nearer its own word.
  const [projects, oneOffs] = await drawn(row.locator('.closedto label > span'));
  const tick = await box(row.getByRole('checkbox', { name: 'One offs' }));
  expect(tick.x - projects!.right).toBeGreaterThan(2 * (oneOffs!.left - tick.x - tick.width));
  // The aim's name is a row's, and its value ends where the rows' controls do.
  const aim = settings(page).locator('.estslider');
  const size = (l: Locator) => l.evaluate((e) => getComputedStyle(e).fontSize);
  expect(await size(aim.getByText('Weekly one offs aim'))).toBe(await size(settings(page).getByText('Planning cadence', { exact: true })));
  const [value] = await drawn(aim.locator('.estbtn'));
  const remove = await box(row.getByRole('button', { name: /^Remove/ }));
  expect(Math.abs(value!.right - remove.x - remove.width), "the aim's value ends in the controls' column").toBeLessThanOrEqual(2);
});
