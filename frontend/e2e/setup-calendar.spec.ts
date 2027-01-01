// Setup's calendar: connecting leaves for Google and comes back, and what's in it counts in Does it fit? from the first pick.
// Google and the server are stand-ins: a page to say yes on, and the records sync would bring.

import { expect, onMac, test } from './platform';
import { seed } from './seed';
import { skipTutorial } from './setup';
import { signedIn } from './signedIn';

test.use({ timezoneId: 'America/Chicago' });

const LARGEST = `[data-layout='phone'] { --pt: calc(53px / 17) !important; }`;

for (const largest of [false, true]) {
  test(`connects, comes back to where it was, and counts the events at Pick${largest ? ', at the largest text' : ''}`, async ({ page }, info) => {
    const phone = info.project.name === 'phone';
    test.skip(onMac, "the Mac app's build can't be made to look signed in");
    test.skip(largest && !phone, "the phone's text size");
    test.setTimeout(60_000);
    await page.clock.setFixedTime(new Date('2026-11-02T15:00:00Z'));
    if (largest) await page.addInitScript((css) => document.addEventListener('DOMContentLoaded', () => document.head.append(Object.assign(document.createElement('style'), { textContent: css }))), LARGEST);
    await signedIn(page);
    await page.route(/\/src\/core\/syncRunner\.ts(\?.*)?$/, async (route) => {
      const response = await route.fetch();
      const text = await response.text();
      const body = text.replace(/async connectCalendar\(\)\s*\{/, (m) => `${m}\n  window.location.href = '/google-consent'; return;`);
      expect(body).not.toBe(text);
      await route.fulfill({ response, body });
    });
    await page.route('**/google-consent', (route) => route.fulfill({ contentType: 'text/html', body: '<a href="/">Allow</a>' }));

    await page.goto('/');
    await page.getByRole('button', { name: 'Next', exact: true }).click();
    await skipTutorial(page);
    await page.getByRole('button', { name: 'Continue' }).click();
    await page.keyboard.type('Book the boiler service');
    await page.keyboard.press('Enter');
    await page.keyboard.type('Call the plumber');
    await page.getByRole('button', { name: 'Back' }).click();
    await page.getByRole('button', { name: 'Connect', exact: true }).click();
    await page.getByRole('link', { name: 'Allow' }).click();

    // The same page, connected, with the events still to come.
    await expect(page.getByRole('heading', { name: 'Calendar and hours' })).toBeVisible();
    await seed(page, [{ type: 'calendar', id: 'calendar', fields: { connected: true } }]);
    await expect(page.getByText('Connected', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Connect', exact: true })).toHaveCount(0);
    if (process.env.SHOTS_DIR) await page.screenshot({ path: `${process.env.SHOTS_DIR}/connected-${info.project.name}${largest ? '-largest' : ''}.png` });
    await page.getByRole('button', { name: 'Continue' }).click();
    await expect(page.getByText('Book the boiler service')).toBeVisible();
    await expect(page.getByRole('textbox', { name: "What's on your mind?" })).toHaveValue('Call the plumber');
    await page.getByRole('button', { name: 'Start planning' }).click();

    await page.getByRole('button', { name: 'Continue to picking tasks' }).click();
    const fit = phone ? page.getByRole('button', { name: /^Does it fit\?/ }) : page.getByRole('region', { name: 'Does it fit?' });
    const free = async () => {
      const said = phone ? await fit.getAttribute('aria-label') : await fit.textContent();
      const [, h, m] = /(\d+)h(?: (\d+)m)? free/.exec(said ?? '')!;
      return Number(h) * 60 + Number(m ?? 0);
    };
    await expect(fit).toBeVisible();
    const before = await free();
    if (process.env.SHOTS_DIR) await page.screenshot({ path: `${process.env.SHOTS_DIR}/arriving-${info.project.name}${largest ? '-largest' : ''}.png` });
    const events = [2, 3].map((day) => ({ id: `e${day}`, calendar: 'work', title: 'Workshop', start: `2026-11-0${day}T17:00:00Z`, end: `2026-11-0${day}T19:00:00Z` }));
    await seed(page, [{ type: 'calendar', id: 'calendar', fields: { connected: true, events, synced_at: '2026-11-02T15:00:00Z' } }]);
    // Two of two hours each, and it says so without anything pressed.
    await expect.poll(free).toBe(before - 240);
    // Nor does Schedule ask about the calendar or the hours again.
    await page.getByRole('button', { name: /Schedule/ }).first().click();
    await page.waitForTimeout(600);
    await expect(page.getByRole('heading', { name: 'Calendar and hours' })).toHaveCount(0);
  });
}
