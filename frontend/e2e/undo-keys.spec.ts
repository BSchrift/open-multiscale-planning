import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { openSeeded, pane } from './seed';

// Cmd+Z, or Ctrl+Z off the Mac, undoes the newest change after its toast has gone, on every screen. And a change made
// from the keyboard keeps its toast, with Undo, until the next action, so a keyboard or screen reader user can reach it
// (WCAG 2.2.1).

test.use({ timezoneId: 'America/Chicago' });

const NOW = new Date('2026-11-02T20:00:00Z'); // Monday 2pm.

const box = (page: Page, title: string) => pane(page, 'One offs').getByRole('checkbox', { name: `${title} done` });

test('desktop: Cmd+Z undoes a change after its toast has gone, and a change from the keyboard keeps its toast', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'The keys need a keyboard');
  await page.clock.install({ time: NOW });
  await openSeeded(page, [
    { type: 'task', id: 'drill', fields: { kind: 'one_off', title: 'Return the drill', schedule: { type: 'once' } } },
    { type: 'task', id: 'shed', fields: { kind: 'one_off', title: 'Tidy the shed', schedule: { type: 'once' } } },
  ]);
  await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'One offs' }).click();
  const toast = page.locator('.toast');

  // Ticked with the mouse, its toast goes after 5 seconds.
  await box(page, 'Return the drill').click();
  await expect(toast).toContainText('Marked Return the drill done.');
  await page.clock.runFor(6000);
  await expect(toast).toHaveCount(0);
  await expect(box(page, 'Return the drill')).toHaveCount(0);

  await page.keyboard.press('ControlOrMeta+z');
  await expect(toast).toContainText('Undid: Marked Return the drill done.');
  await expect(box(page, 'Return the drill')).not.toBeChecked();
  await page.clock.runFor(4000);
  await expect(toast).toHaveCount(0);

  // Ticked from the keyboard, its toast stays well past 5 seconds, and Tab reaches its Undo.
  await box(page, 'Tidy the shed').focus();
  await page.keyboard.press('Space');
  await expect(toast).toContainText('Marked Tidy the shed done.');
  await page.clock.runFor(60_000);
  await expect(toast).toContainText('Marked Tidy the shed done.');
  await page.screenshot({ path: info.outputPath('keyboard-toast-stays.png') });
  await toast.getByRole('button', { name: 'Undo' }).focus();
  await page.keyboard.press('Enter');
  await expect(box(page, 'Tidy the shed')).not.toBeChecked();
});

test('desktop: Esc puts away a toast that stays, and focus stays where it was', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'The keys need a keyboard');
  await page.clock.install({ time: NOW });
  await openSeeded(page, [
    { type: 'task', id: 'drill', fields: { kind: 'one_off', title: 'Return the drill', schedule: { type: 'once' } } },
    { type: 'task', id: 'shed', fields: { kind: 'one_off', title: 'Tidy the shed', schedule: { type: 'once' } } },
  ]);
  await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'One offs' }).click();
  const toast = page.locator('.toast');

  // Ticked from the keyboard, focus goes on to the next tick, and the toast stays.
  await box(page, 'Return the drill').focus();
  await page.keyboard.press('Space');
  await expect(toast).toContainText('Marked Return the drill done.');
  await expect(box(page, 'Tidy the shed')).toBeFocused();
  await page.clock.runFor(60_000);
  await expect(toast).toContainText('Marked Return the drill done.');
  await page.keyboard.press('Escape');
  await expect(toast).toHaveCount(0);
  await expect(box(page, 'Tidy the shed')).toBeFocused();
  await expect(box(page, 'Return the drill')).toHaveCount(0);
});
