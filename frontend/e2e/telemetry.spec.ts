import { expect, test } from './platform';
import type { BrowserContext, Page, Request } from '@playwright/test';
import { signIn, standInApi } from './api';
import type { SentEvent } from './api';
import { openSeeded, saved } from './seed';

const NOW = new Date('2026-11-04T15:00:00Z');

/**
 * Moves the page's clock on until done, eight seconds at a time, each step once no batch is on its way. Telemetry sends a
 * batch only once the one before it has gone, and a send gives up after 10 seconds on the same clock: a minute's jump can
 * run that out before the send reaches the stand-in, dropping the batch and the syncs it counted.
 */
const stepsUntil = (page: Page, sending: () => number, done: () => boolean) =>
  expect
    .poll(
      async () => {
        if (sending() > 0) return false;
        if (!done()) await page.clock.runFor('00:08');
        return done();
      },
      { intervals: [50], timeout: 20_000 },
    )
    .toBe(true);

/** Telemetry's batches: how many the app has sent, and how many are still on their way to the stand-in. */
function watchBatches(context: BrowserContext) {
  let sent = 0;
  let sending = 0;
  const isBatch = (request: Request) => request.method() === 'POST' && request.url().endsWith('/v1/logs');
  context.on('request', (request) => {
    if (!isBatch(request)) return;
    sent++;
    sending++;
  });
  const gone = (request: Request) => void (isBatch(request) && sending--);
  context.on('requestfinished', gone);
  context.on('requestfailed', gone);
  return { sent: () => sent, sending: () => sending };
}

const total = (events: SentEvent[], key: string) => events.reduce((sum, event) => sum + Number(event.attributes[key]), 0);

// Battery monitoring's signal from every platform: every 5 minutes, how many syncs the app made and what they carried.
test('signed in, it reports every 5 minutes the syncs it made and their bytes', async ({ page, context, baseURL }) => {
  const api = await standInApi(context, baseURL!);
  const { sending } = watchBatches(context);
  await page.clock.install({ time: NOW });
  await openSeeded(page);
  // Its screen loaded, as a module of its own, so the reload cancels none.
  await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible();
  // Saved before the reload, which otherwise can come before phone WebKit's save and open a first-run app. Before the
  // sign-in, too, since that can take a few seconds on OPFS, and a page signed in that long syncs before the reload.
  await saved(page, 'setup_done_at');
  await signIn(page);
  await page.reload();
  await expect(page.getByRole('navigation', { name: 'Main' })).toBeVisible();
  await expect.poll(() => api.syncs).toBe(1);
  const reported = () => api.events.filter((event) => event.name === 'app.sync.count');
  // The counts add up to the syncs whose answers reached the app, never more and never fewer, but for the newest: the
  // app's own sync timer comes round with the heartbeat, every 5 minutes, so that sync can be in the next report.
  const missing = () => api.syncs - total(reported(), 'sync.count');
  for (const reports of [1, 2, 3]) {
    await stepsUntil(page, sending, () => reported().length >= reports);
    expect([0, 1], `after report ${reports}`).toContain(missing());
  }
  // Each request and reply, as JSON.
  expect(total(reported(), 'sync.bytes')).toBeGreaterThan(40);
  // Each says how many minutes it covers.
  expect(reported().every((event) => event.attributes['sync.minutes'] === 5)).toBe(true);
});

async function goSettings(page: Page, phone: boolean) {
  const nav = page.getByRole('navigation', { name: 'Main' });
  if (phone) await nav.getByRole('button', { name: 'More' }).click();
  await (phone ? page.getByRole('button', { name: /^Settings/ }) : nav.getByRole('button', { name: 'Settings' })).click();
  await expect(page.getByRole('heading', { name: 'Settings', level: 1 })).toBeVisible();
}

test('Diagnostics off in Settings drops what waits to be sent and sends nothing more, after a reload too, until turned on again', async ({ page, context, baseURL }, info) => {
  const phone = info.project.name === 'phone';
  const api = await standInApi(context, baseURL!);
  const { sent, sending } = watchBatches(context);
  await page.clock.install({ time: NOW });
  await openSeeded(page);
  await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible();
  await saved(page, 'setup_done_at');
  await signIn(page);
  await page.reload();
  await expect.poll(() => api.syncs).toBe(1);
  await goSettings(page, phone);
  const reports = page.getByRole('checkbox', { name: 'Diagnostics', exact: true });
  await expect(reports).toBeChecked();
  // Its start waits up to a minute to be sent, and now never is.
  await reports.uncheck();
  await page.clock.runFor('06:00');
  await page.reload();
  await goSettings(page, phone);
  await expect(reports).not.toBeChecked();
  await page.clock.runFor('06:00');
  // Syncs go on, so the app ran and reached the API throughout.
  await expect.poll(() => api.syncs).toBeGreaterThan(2);
  expect(sent()).toBe(0);
  await reports.check();
  await stepsUntil(page, sending, () => api.events.length > 0);
  expect(api.events.map((event) => event.name)).toEqual(['app.start']);
});
