// Later on One offs, at desktop and phone size: set from a task's popup until a date, folded into the closed Later
// group, then back at the top on that day; and the group by keyboard alone, with focus after Bring back. The device
// setting that shows Later is on for these (ui/app/laterSetting.ts).
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { expectTapTarget, openSeeded, pane, saved } from './seed';
import type { Seed } from './seed';

test.use({ timezoneId: 'America/Chicago' });

const NOW = new Date('2026-11-02T20:00:00Z'); // Monday 2pm.

const records: Seed[] = [
  { type: 'task', id: 'gas', fields: { kind: 'one_off', title: 'Pay the gas bill', schedule: { type: 'once', from: '2026-11-04' }, next_due: '2026-11-04', estimate_min: 10 } },
  { type: 'task', id: 'shed', fields: { kind: 'one_off', title: 'Tidy the shed', estimate_min: 60 } },
  { type: 'task', id: 'fence', fields: { kind: 'one_off', title: 'Fix the fence', estimate_min: 120, later_on: '2026-10-20', later_until: '2027-03-01' } },
  { type: 'task', id: 'ramen', fields: { kind: 'one_off', title: 'Try the new ramen place', estimate_min: 90, later_on: '2026-10-20', later_until: null } },
];

async function openOneOffs(page: Page, phone: boolean) {
  await page.addInitScript(() => localStorage.setItem('multiscale.later', 'true'));
  await page.clock.install({ time: NOW });
  await openSeeded(page, records);
  await goToOneOffs(page, phone);
}

// The app opens on Today, so a reload needs this again.
async function goToOneOffs(page: Page, phone: boolean) {
  const nav = page.getByRole('navigation', { name: 'Main' });
  if (phone) {
    await nav.getByRole('button', { name: 'More' }).click();
    await page.getByRole('button', { name: /^One offs/ }).click();
  } else {
    await nav.getByRole('button', { name: 'One offs' }).click();
  }
  await expect(pane(page, 'One offs').getByRole('heading', { name: 'One offs', level: 1 })).toBeVisible();
}

const boxes = (page: Page) => pane(page, 'One offs').getByRole('checkbox');

test('Later until a date from the popup folds a one off away, and on that day it is back at the top', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  await openOneOffs(page, phone);
  await pane(page, 'One offs').getByRole('button', { name: 'Tidy the shed', exact: true }).click();
  const popup = page.locator('.sheet.taskpop');
  await popup.getByRole('button', { name: 'Later' }).click();
  if (phone) {
    const sheet = page.getByRole('dialog', { name: 'Later' });
    await expectTapTarget(sheet.getByRole('button', { name: 'Until a date…' }));
    await sheet.getByRole('button', { name: 'Until a date…' }).click();
  } else {
    await page.getByRole('menu', { name: 'Later' }).getByRole('menuitem', { name: 'Until a date…' }).click();
  }
  const form = popup.getByRole('group', { name: 'Later until a date, Tidy the shed' });
  await form.getByLabel('Until').fill('2026-11-05');
  await form.getByRole('button', { name: 'Later' }).click();
  await expect(page.locator('.toast')).toContainText('Moved Tidy the shed to Later.');
  await expect(popup.getByRole('button', { name: 'Bring back' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(popup).toHaveCount(0);

  const fold = pane(page, 'One offs').getByRole('button', { name: 'Later, 3 tasks' });
  await expect(fold).toHaveAttribute('aria-expanded', 'false');
  await expect(fold).toContainText('Later 3 tasks, 4h 30m');
  if (phone) await expectTapTarget(fold);
  await expect(boxes(page)).toHaveCount(1);
  // Phone's WebKit keeps the database in IndexedDB a moment after the change, so the reload waits for it (seed.ts).
  await saved(page, '2026-11-05');

  // Thursday: back on its day, first among the undated, after the dated one.
  await page.clock.setFixedTime(new Date('2026-11-05T15:00:00Z'));
  await page.reload();
  await goToOneOffs(page, phone);
  await expect(pane(page, 'One offs').getByRole('button', { name: 'Later, 2 tasks' })).toBeVisible();
  await expect(boxes(page)).toHaveCount(2);
  await expect(pane(page, 'One offs').getByText('Back today', { exact: true })).toBeVisible();
  await expect(boxes(page).nth(0)).toHaveAccessibleName('Pay the gas bill done');
  await expect(boxes(page).nth(1)).toHaveAccessibleName('Tidy the shed done');
});

test('the Later group by keyboard alone: Space opens it, and focus moves on after Bring back', async ({ page }, info) => {
  test.skip(info.project.name === 'phone', 'keyboard');
  await openOneOffs(page, false);
  const fold = pane(page, 'One offs').getByRole('button', { name: 'Later, 2 tasks' });
  await fold.focus();
  await page.keyboard.press('Space');
  await expect(fold).toHaveAttribute('aria-expanded', 'true');
  const fence = pane(page, 'One offs').getByRole('button', { name: 'Bring back, Fix the fence' });
  await fence.focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('.toast')).toContainText('Brought back Fix the fence.');
  await expect(pane(page, 'One offs').getByRole('button', { name: 'Bring back, Try the new ramen place' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(pane(page, 'One offs').getByRole('region', { name: 'Later' })).toHaveCount(0);
  await expect(pane(page, 'One offs').getByRole('button', { name: 'Try the new ramen place', exact: true })).toBeFocused();
});
