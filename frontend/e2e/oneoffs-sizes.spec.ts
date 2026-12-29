// One offs at every size of screen people have, from the smallest iPhone still sold to a big monitor. Main's
// screen-sizes.spec.ts does this for every screen: once this meets it, these checks move there.

import { expect, onMac, test } from './platform';
import type { Locator } from '@playwright/test';
import { addOneOff, openSeeded, pane, textSize } from './seed';
import type { Seed } from './seed';

test.use({ timezoneId: 'America/Chicago' });

const PHONES = [[320, 568], [360, 740], [375, 667], [393, 852], [402, 874], [440, 956]] as const;
const WIDER = [[744, 1133], [820, 1180], [1180, 820], [900, 600], [1280, 720], [1440, 900], [1920, 1080], [2560, 1440]] as const;
const records: Seed[] = [
  { type: 'task', id: 'vet', fields: { kind: 'one_off', title: 'Book the vet for the cat, the dog and the two rabbits before the end of the year', schedule: { type: 'once', from: '2026-10-28' }, next_due: '2026-10-28', estimate_min: 15, tags: ['errands'] } },
  { type: 'task', id: 'gate', fields: { kind: 'one_off', title: 'Mend the gate', schedule: { type: 'once', from: '2026-11-17', to: '2026-11-20' }, next_due: '2026-11-17', estimate_min: 90 } },
  { type: 'task', id: 'shed', fields: { kind: 'one_off', title: 'Tidy the shed' } },
];
const box = async (l: Locator) => (await l.boundingBox())!;

for (const [width, height] of [...PHONES, ...WIDER]) {
  test(`One offs at ${width} by ${height}`, async ({ page }, info) => {
    const phone = info.project.name === 'phone';
    test.skip(phone !== PHONES.some(([w]) => w === width), 'phones as a phone, and wider screens as a computer');
    test.skip(onMac && width < 900, "the Mac app's window is never narrower than 900");
    await page.setViewportSize({ width, height });
    await page.clock.install({ time: new Date('2026-11-02T20:00:00Z') });
    await openSeeded(page, records);
    const nav = page.getByRole('navigation', { name: 'Main' });
    if (phone) await nav.getByRole('button', { name: 'More' }).click();
    await (phone ? page : nav).getByRole('button', { name: /^One offs/ }).click();
    const p = pane(page, 'One offs');
    await expect(p.getByText('Tidy the shed')).toBeVisible();
    const sideways = () => p.evaluate((e) => e.scrollWidth - e.clientWidth);
    expect(await sideways()).toBe(0);
    // Each row's name, day, estimate and tags stay on the card, none over another.
    const card = await box(p.locator('.card.tasklist').first());
    for (const row of await p.locator('.taskline').all()) {
      const parts = await Promise.all((await row.locator('.dlname, .dlmeta').all()).map(box));
      for (const b of parts) expect(b.x >= card.x && b.x + b.width <= card.x + card.width + 1).toBe(true);
      const [name, meta] = parts;
      if (meta) expect(meta.x >= name!.x + name!.width - 1 || meta.y >= name!.y + name!.height - 1).toBe(true);
    }
    const form = await addOneOff(page);
    // Its fields and its buttons are whole on the screen.
    for (const part of [form.getByLabel('Title'), form.getByRole('button', { name: 'Add one off' })]) await expect(part).toBeInViewport({ ratio: 1 });
    expect(await sideways()).toBe(0);
  });
}

test('on phone at the largest text, a row keeps its day on one line, inside its card', async ({ page }, info) => {
  test.skip(info.project.name !== 'phone', 'the text sizes a phone has');
  await page.clock.install({ time: new Date('2026-11-02T20:00:00Z') });
  await openSeeded(page, records);
  await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'More' }).click();
  await page.getByRole('button', { name: /^One offs/ }).click();
  await textSize(page, 53);
  const day = pane(page, 'One offs').locator('.oopart').first();
  await expect(day).toHaveText('Wed Oct 28,');
  expect(await day.evaluate((e) => e.getBoundingClientRect().height / parseFloat(getComputedStyle(e).fontSize))).toBeLessThan(2);
  const [d, card] = [await box(day), await box(pane(page, 'One offs').locator('.card.tasklist').first())];
  expect(d.x + d.width).toBeLessThanOrEqual(card.x + card.width);
});
