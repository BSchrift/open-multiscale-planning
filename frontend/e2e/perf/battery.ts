// Battery monitoring's runs in CI (docs/performance.md, Battery): the idle soak and the busy minute, as the scenarios
// idle and busy of the performance runner. Each signs the app in against the stand-in API (e2e/api.ts), which counts the
// syncs it answers, the JSON they carried and the telemetry the app sends. Each run gives one number per KPI, kept on
// perf-data with the nightly's other results and reported against the budgets in config/perf.ts, never failing.
//   PERF_SOAK_MINUTES  how long the idle soak leaves the app alone, in the app's own heartbeats, one a minute (10)

import { expect } from '@playwright/test';
import type { Page } from '@playwright/test';
import { standInApi } from '../api';
import { account, go, pane, SYNCING } from '../seed';
import { BLOCK_TASK, SCENARIOS } from './harness';

export const BATTERY_SCENARIOS = ['idle', 'busy'];
/** The scenarios that are data to load: the rest are battery's. */
export const DATA_SCENARIOS = SCENARIOS.filter((scenario) => !BATTERY_SCENARIOS.includes(scenario));
export const SOAK_MINUTES = process.env.PERF_SOAK_MINUTES ? Number(process.env.PERF_SOAK_MINUTES) : 10;

export type StandIn = Awaited<ReturnType<typeof standInApi>>;
export { standInApi };

/** Opens Settings, from More on the phone, and presses Sync now, then waits for it to finish. */
async function syncNow(page: Page, phone: boolean, timeout = 30_000) {
  const heading = pane(page, 'Settings').getByRole('heading', { name: 'Settings', level: 1 });
  if (phone && !(await heading.isVisible())) {
    // More opens on the page it was left on, so on Settings once it's been there.
    await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'More' }).click({ timeout });
    const row = page.getByRole('button', { name: /^Settings/ });
    await expect(heading.or(row)).toBeVisible({ timeout });
    if (await row.isVisible()) await row.click({ timeout });
    await expect(heading).toBeVisible({ timeout });
  } else if (!phone) {
    await go(page, 'Settings');
  }
  await account(page).getByRole('button', { name: 'Sync now' }).click({ timeout });
  await expect(account(page).getByRole('button', { name: SYNCING, disabled: true })).toHaveCount(0, { timeout });
}

/**
 * Waits until the launch's syncs have pushed everything: a history from before retention fills in every record's expiry
 * at its first launch (core/expiry.ts), which goes up a few hundred records a request. Sync now pushes what's left,
 * until a sync pushes nothing. Leaves the app on Settings.
 */
export async function launchSynced(page: Page, api: StandIn, phone: boolean): Promise<void> {
  await expect.poll(() => api.syncs, { timeout: 60_000 }).toBeGreaterThanOrEqual(1);
  await expect
    .poll(
      async () => {
        if (api.asked !== api.syncs) return false;
        if (api.pushed === 0) return true;
        await syncNow(page, phone, 120_000);
        return false;
      },
      { timeout: 600_000, intervals: [1_000] },
    )
    .toBe(true);
}

/** Waits until the stand-in has answered at least this many syncs: any more are what the busy minute counts. */
const synced = (api: StandIn, count: number) => expect.poll(() => api.syncs, { timeout: 30_000 }).toBeGreaterThanOrEqual(count);

/**
 * The busy minute: capture, process three Inbox items, move a block, then Sync now, each change pushed before the next
 * starts, as when someone pauses between them, so the count is the same each run, six, unless something syncs more.
 * Returns the syncs it made. The page is signed in, on a year of history (scenarioData), and launchSynced.
 */
export async function busyMinute(page: Page, api: StandIn, phone: boolean): Promise<number> {
  const start = api.syncs;
  const nav = page.getByRole('navigation', { name: 'Main' });

  await (phone ? page.getByRole('button', { name: 'Capture a task' }) : nav.getByRole('button', { name: /Capture/ })).click();
  const capture = page.getByRole('dialog', { name: 'Capture' });
  const field = capture.getByRole('combobox', { name: /^Capture to/ });
  await field.fill('Buy stamps');
  if (phone) await capture.getByRole('button', { name: 'Save' }).click();
  else await field.press('Enter');
  await expect(capture).toHaveCount(0);
  await synced(api, start + 1);

  await nav.getByRole('button', { name: /^Inbox/ }).click();
  await page.locator(".pane[aria-label='Inbox']:visible").getByRole('button', { name: /^Process \d+ items?$/ }).click();
  const card = page.getByRole('dialog', { name: 'Process Inbox' });
  for (let i = 0; i < 3; i++) {
    const title = await card.getByRole('heading', { level: 1 }).textContent();
    await card.getByRole('button', { name: 'Mark done', exact: true }).click();
    await expect(page.locator('.toast').last()).toContainText(`Marked ${title} done.`);
    await synced(api, start + 2 + i);
  }
  await card.getByRole('button', { name: 'Exit' }).click();

  await nav.getByRole('button', { name: 'Today' }).click();
  const drawn = page.getByRole(phone ? 'slider' : 'button', { name: new RegExp(`^${BLOCK_TASK}, `) });
  await drawn.scrollIntoViewIfNeeded();
  await drawn.focus();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByText(new RegExp(`^${BLOCK_TASK} is now `))).toBeVisible();
  await synced(api, start + 5);

  await syncNow(page, phone);
  await synced(api, start + 6);
  await expect.poll(() => api.asked === api.syncs).toBe(true);
  return api.syncs - start;
}

/** Bytes as KB, to a tenth. */
export const kb = (bytes: number) => Math.round((bytes / 1024) * 10) / 10;
