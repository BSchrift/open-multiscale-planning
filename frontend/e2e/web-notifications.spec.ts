// Notifications from the open tab: Settings' Turn on, the only thing that asks the browser, and with this site allowed,
// a heads-up and the reminders firing from the tab, each opening the app when clicked (platform/web-notifications.ts).

import { expect, onMac, test } from './platform';
import type { Page } from '@playwright/test';
import { expectTapTarget, openSeeded, pane } from './seed';
import type { Seed } from './seed';
import { openStrip } from './today';

test.use({ timezoneId: 'America/Chicago' });
test.skip(onMac, 'Notifications from a browser tab: the Mac app notifies from its main process, which electron/e2e/desktop.spec.ts checks.');

const NOW = new Date('2026-11-02T20:00:00Z'); // Monday 2pm in Chicago.
const records: Seed[] = [
  { type: 'week_plan', id: 'week:2026-11-02', fields: { week_start: '2026-11-02', finished_at: '2026-11-02T14:00:00Z' } },
  { type: 'task', id: 't1', fields: { kind: 'one_off', title: 'Write chapter one', estimate_min: 50 } },
  { type: 'time_block', id: 'b1', fields: { task_id: 't1', start: '2026-11-02T20:10:00Z', end: '2026-11-02T21:00:00Z', tz: 'America/Chicago' } },
];

type Shown = { title: string; body: string; tag: string };
const shown = (page: Page) => page.evaluate(() => (window as unknown as { shown: Shown[] }).shown.map(({ title, body, tag }) => ({ title, body, tag: tag.split(' ')[0] })));

async function goSettings(page: Page, phone: boolean) {
  const nav = page.getByRole('navigation', { name: 'Main' });
  if (phone) {
    await nav.getByRole('button', { name: 'More' }).click();
    await pane(page, 'More').getByRole('button', { name: /^Settings/ }).click();
  } else {
    await nav.getByRole('button', { name: 'Settings' }).click();
  }
  return pane(page, 'Settings').getByRole('region', { name: 'Reminders' });
}

/**
 * The browser's Notification, recording each one the page makes and each time it asks. A stand-in, as headless Chromium
 * reports this site's notifications denied even once granted.
 */
async function notifications(page: Page, permission: NotificationPermission) {
  await page.addInitScript((initial) => {
    const w = window as unknown as { asked: number; shown: unknown[] };
    w.asked = 0;
    w.shown = [];
    class Stand {
      static permission = initial;
      static async requestPermission() {
        w.asked++;
        return (Stand.permission = 'granted');
      }
      onclick: ((event: Event) => void) | null = null;
      title: string;
      body: string;
      tag: string;
      constructor(title: string, options: { body: string; tag: string }) {
        this.title = title;
        this.body = options.body;
        this.tag = options.tag;
        w.shown.push(this);
      }
      close() {}
    }
    Object.defineProperty(window, 'Notification', { value: Stand, configurable: true });
  }, permission);
}

test('only Turn on asks the browser, and once allowed its row goes, with focus on the heads-up switch', async ({ page }, info) => {
  // Undecided until asked, and allowed when asked.
  await notifications(page, 'default');
  await page.clock.install({ time: NOW });
  await openSeeded(page, records);
  const rem = await goSettings(page, info.project.name === 'phone');
  await expect(rem.getByText('Notifications are off in this browser')).toBeVisible();
  // A block is coming, and still the app asked nothing on its own.
  expect(await page.evaluate(() => (window as unknown as { asked: number }).asked)).toBe(0);
  const turnOn = rem.getByRole('button', { name: 'Turn on notifications' });
  if (info.project.name === 'phone') await expectTapTarget(turnOn);
  await turnOn.click();
  await expect(rem.getByText('Notifications are off in this browser')).toHaveCount(0);
  await expect(rem.getByRole('checkbox', { name: 'Notify before block start and end' })).toBeFocused();
  expect(await page.evaluate(() => (window as unknown as { asked: number }).asked)).toBe(1);
});

test('with this site allowed, a heads-up comes from the open tab, and clicking it opens Today on its block', async ({ page }, info) => {
  await notifications(page, 'granted');
  await page.addInitScript(() => localStorage.setItem('multiscale.headsUp', 'true'));
  await page.clock.install({ time: NOW });
  await openSeeded(page, records);
  await expect(page.getByText('Write chapter one').first()).toBeVisible();

  // 2:05pm, five minutes before the block, and the tab's next 30-second check. Held a second before it, as the clock ran
  // on while the page opened, and on a slow runner that took it past 2:05pm.
  await page.clock.pauseAt(new Date(NOW.getTime() + 4 * 60_000 + 59_000));
  expect(await shown(page)).toEqual([]);
  await page.clock.fastForward('00:31');
  await expect.poll(() => shown(page)).toEqual([{ title: 'Write chapter one', body: 'Starts at 2:10pm', tag: 'reminder:b1:before_start' }]);
  await page.clock.resume();

  await goSettings(page, info.project.name === 'phone');
  await page.evaluate(() => (window as unknown as { shown: Notification[] }).shown[0]!.onclick?.(new Event('click')));
  await expect(pane(page, 'Today').locator('[data-block="b1"]')).toBeFocused();
});

test('the start and check-in come from the tab too, and clicking the check-in opens Today on its question', async ({ page }, info) => {
  await notifications(page, 'granted');
  // 2:09pm, a minute before the block.
  await page.clock.install({ time: new Date(NOW.getTime() + 9 * 60_000) });
  await openSeeded(page, records);
  await expect(page.getByText('Write chapter one').first()).toBeVisible();
  await goSettings(page, info.project.name === 'phone');

  await page.clock.fastForward('01:30');
  await expect.poll(() => shown(page)).toEqual([{ title: 'Write chapter one', body: 'Starts now, 2:10pm to 3pm', tag: 'reminder:b1:start' }]);
  // 2:15pm, the check-in five minutes in.
  await page.clock.fastForward('05:00');
  await expect.poll(async () => (await shown(page)).at(-1)).toEqual({ title: 'Write chapter one', body: 'Have you started?', tag: 'reminder:b1:check_in' });

  await page.evaluate(() => (window as unknown as { shown: Notification[] }).shown.at(-1)!.onclick?.(new Event('click')));
  await expect(page.getByRole('dialog', { name: 'Have you started?' })).toBeVisible();
});

test('on phone, a tap on the start raises the block on its Start, and the + leaves it clear', async ({ page }, info) => {
  test.skip(info.project.name !== 'phone', "The + is the phone's.");
  await notifications(page, 'granted');
  await page.clock.install({ time: new Date(NOW.getTime() + 9 * 60_000) });
  await openSeeded(page, records);
  await expect(page.getByText('Write chapter one').first()).toBeVisible();
  // Today left on tomorrow, and another tab open.
  await (await openStrip(page)).getByRole('button', { name: /^Tue Nov 3/ }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Tomorrow' })).toBeVisible();
  await goSettings(page, true);
  const add = page.getByRole('button', { name: 'Capture a task' });
  await expect(add).toBeVisible();

  await page.clock.fastForward('01:30');
  await expect.poll(async () => (await shown(page)).length).toBe(1);
  await page.evaluate(() => (window as unknown as { shown: Notification[] }).shown[0]!.onclick?.(new Event('click')));
  await expect(pane(page, 'Today').locator('.cev.raised').getByRole('button', { name: 'Start', exact: true })).toBeInViewport();
  await expect(add).toBeHidden();
});
