// The layer stack (docs/design.md, components/layers.ts): a sheet or dialog makes the page behind it inert, so neither
// Tab, a pointer nor a screen reader reaches it, with no aria-modal; closing lifts exactly what it set, and focus goes
// back to what opened it. On desktop, Settings' Text size makes every style larger, kept on the device across a reload.

import { expect, test } from '@playwright/test';
import { openSeeded, settled } from './seed';

test.use({ timezoneId: 'America/Chicago' });

test('Capture is a layer: the page behind is inert while it is open, and is live again once it closes', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  await page.clock.install({ time: new Date('2026-11-04T20:10:00Z') });
  await openSeeded(page);
  await settled(page);
  const opener = phone ? page.getByRole('button', { name: 'Capture a task' }) : page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: /^Capture/ });
  await opener.click();
  const capture = page.getByRole('dialog', { name: 'Capture' });
  await expect(capture).toBeVisible();
  await expect(capture).toHaveAttribute('data-layer', /\d+/);
  await expect(capture).not.toHaveAttribute('aria-modal');
  await expect(page.locator('#main')).toHaveAttribute('inert', '');
  // The toast's live region stays live under a layer, so what a layer does is still said.
  await expect(page.locator('[data-live][inert]')).toHaveCount(0);
  // Tab never reaches the page behind: focus stays in the layer, or leaves the page for the browser's own controls.
  for (let i = 0; i < 8; i++) {
    await page.keyboard.press('Tab');
    expect(await page.evaluate(() => document.activeElement === document.body || !!document.activeElement?.closest('[data-layer]'))).toBe(true);
  }
  await page.keyboard.press('Escape');
  await expect(capture).toHaveCount(0);
  await expect(page.locator('[inert]')).toHaveCount(0);
  await expect(opener).toBeFocused();
});

test("desktop's Text size makes the text larger, and keeps it across a reload", async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'desktop only: the phone follows its own text size');
  await openSeeded(page);
  await settled(page);
  const body = () => page.locator('#main').evaluate((el) => parseFloat(getComputedStyle(el).getPropertyValue('--fs-body')));
  const before = await body();
  await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: /^Settings/ }).click();
  const size = page.getByRole('radiogroup', { name: 'Text size' });
  await size.getByRole('radio', { name: 'Larger' }).click();
  await expect(size.getByRole('radio', { name: 'Larger' })).toHaveAttribute('aria-checked', 'true');
  await expect(page.locator('html')).toHaveAttribute('data-textsize', 'larger');
  expect(await body()).toBeGreaterThanOrEqual(Math.round(before * 1.6));
  await page.reload();
  await settled(page);
  await expect(page.locator('html')).toHaveAttribute('data-textsize', 'larger');
  // Larger takes the large-text layout.
  await expect(page.locator('html')).toHaveAttribute('data-text', 'large');
  await page.screenshot({ path: info.outputPath('text-size-larger.png') });
});
