import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { addDays, localDate, localToInstant, weekStart } from '../../src/core/dates';
import { go, pane } from '../seed';
import { closeDevices, device, NETWORK, signIn } from './devices';
import { target } from './target';

// Google Calendar from Settings, through the local stack's Google stand-in, which a test can act on as the person in
// Google: Connect opens Google's consent in a tab of its own, which comes back to the app to be finished signed in,
// Refresh reads the person's calendars, a calendar that blocks time takes it from planning until it's set to Ignore, and
// Disconnect asks first, then removes the app's calendar from Google. The server's side of each is in
// backend/integration/calendar_test.go.

const t = target();
const ZONE = 'America/Chicago';
test.use({ baseURL: `http://localhost:${process.env.STACK_WEB_PORT}` });
test.afterEach(closeDevices);

/**
 * Connects from Settings: Google's consent opens in a tab of its own, as sign-in does. The stand-in agrees at once, and
 * the callback sends the tab back to the app, which hands it to this tab and closes. This tab finishes it, signed in.
 */
async function connect(page: Page) {
  const opened = page.waitForEvent('popup');
  await pane(page, 'Settings').getByRole('region', { name: 'Google Calendar' }).getByRole('button', { name: 'Connect' }).click();
  const consent = await opened;
  await expect.poll(() => consent.isClosed(), NETWORK).toBe(true);
}

/** The stand-in's own controls, as the person in Google. */
async function google(path: string, body?: unknown) {
  const res = await fetch(`${t.localApi}/google/_test${path}`, body === undefined ? {} : { method: 'POST', body: JSON.stringify(body) });
  expect(res.ok, `${path}: ${res.status}`).toBe(true);
  return res.status === 204 ? null : ((await res.json()) as { calendars: { id: string; summary: string }[] });
}

test('connecting Google Calendar reads its calendars, whose events take time from planning until ignored, and disconnecting asks first', async ({ browser }) => {
  test.skip(!t.localApi, 'needs: the local Google stand-in');
  const run = randomUUID().slice(0, 8);
  const home = `Home ${run}`;
  const homeId = `home-${run}@example.test`;
  // Noon to 2pm on next week's Wednesday, inside the default available hours.
  const wednesday = addDays(weekStart(localDate(Date.now(), ZONE)), 9);
  await google('/calendars', { id: homeId, summary: home });
  await google(`/calendars/${encodeURIComponent(homeId)}/events`, {
    summary: 'Team lunch',
    start: { dateTime: localToInstant(wednesday, 12 * 60, ZONE) },
    end: { dateTime: localToInstant(wednesday, 14 * 60, ZONE) },
  });
  const timeBlocks = async () => (await google('/calendars'))!.calendars.filter((c) => c.summary === 'Time blocks').map((c) => c.id);
  const before = await timeBlocks();

  const a = await device(browser, `e2e-${run}`, { timezoneId: ZONE });
  await signIn(a.page);
  const settings = pane(a.page, 'Settings');
  const calendar = settings.getByRole('region', { name: 'Google Calendar' });
  const hours = settings.getByRole('region', { name: 'Unavailable hours' });
  await expect(calendar.getByText('Not connected.')).toBeVisible();

  await connect(a.page);
  await expect(a.page.getByText('Calendar connected.', { exact: true })).toBeVisible(NETWORK);
  await expect(calendar.getByText('Connected. Blocks go to your Time blocks calendar.')).toBeVisible(NETWORK);
  // The app's own calendar, made in Google for this person.
  await expect.poll(async () => (await timeBlocks()).length).toBe(before.length + 1);

  await calendar.getByRole('button', { name: 'Refresh' }).click();
  const mode = calendar.getByRole('group', { name: home });
  await expect(mode.getByRole('button', { name: 'Blocks my time' })).toHaveAttribute('aria-pressed', 'true', NETWORK);
  await expect(hours.getByText(/, before 2h of calendar busy time next week\.$/)).toBeVisible();
  await go(a.page, 'Week', 'This week');
  await pane(a.page, 'Week').getByRole('button', { name: 'Next week' }).click();
  await expect(pane(a.page, 'Week').getByRole('heading', { name: 'Next week', level: 1 })).toBeVisible();
  await expect(pane(a.page, 'Week').getByText('Team lunch')).toBeVisible();

  // Hidden, it's in neither the hours nor the Week.
  await go(a.page, 'Settings');
  await mode.getByRole('button', { name: 'Hidden' }).click();
  await expect(hours.getByText(/busy time/)).toHaveCount(0);
  await go(a.page, 'Week', 'Next week');
  await expect(pane(a.page, 'Week').getByText('Team lunch')).toHaveCount(0);

  // Disconnect asks first, and Cancel keeps the connection.
  await go(a.page, 'Settings');
  await calendar.getByRole('button', { name: 'Disconnect' }).click();
  await expect(calendar.getByText('Your blocks stay here, and the Time blocks calendar is removed from Google.', { exact: false })).toBeVisible();
  await calendar.getByRole('button', { name: 'Cancel' }).click();
  await expect(calendar.getByRole('button', { name: 'Disconnect Google Calendar' })).toHaveCount(0);
  await expect(calendar.getByText('Connected. Blocks go to your Time blocks calendar.')).toBeVisible();
  await calendar.getByRole('button', { name: 'Disconnect' }).click();
  await calendar.getByRole('button', { name: 'Disconnect Google Calendar' }).click();
  await expect(calendar.getByText('Not connected.')).toBeVisible(NETWORK);
  expect((await timeBlocks()).sort()).toEqual([...before].sort());

  expect(a.errors).toEqual([]);
  await google(`/calendars/${encodeURIComponent(homeId)}/delete`, {});
});

test('an event added in Google shows in the Week without pressing Refresh, once Google says the calendar changed', async ({ browser }) => {
  test.skip(!t.localApi, 'needs: the local Google stand-in');
  const run = randomUUID().slice(0, 8);
  const work = `Work ${run}`;
  const workId = `work-${run}@example.test`;
  const wednesday = addDays(weekStart(localDate(Date.now(), ZONE)), 9);
  await google('/calendars', { id: workId, summary: work });

  const a = await device(browser, `e2e-${run}`, { timezoneId: ZONE });
  await signIn(a.page);
  const calendar = pane(a.page, 'Settings').getByRole('region', { name: 'Google Calendar' });
  await connect(a.page);
  // The stand-in's one Google account connects to one person at a time, so the next test's connect needs this one ended,
  // however this one goes.
  try {
    await expect(calendar.getByRole('group', { name: work }).getByRole('button', { name: 'Blocks my time' })).toHaveAttribute('aria-pressed', 'true', NETWORK);
    await go(a.page, 'Week', 'This week');
    await pane(a.page, 'Week').getByRole('button', { name: 'Next week' }).click();
    await expect(pane(a.page, 'Week').getByRole('heading', { name: 'Next week', level: 1 })).toBeVisible();

    // The person adds a meeting in Google. Google tells the webhook, whose run comes a minute later: the stack's clock
    // jumps the minute, and its ticks run what's due, the stream's run for the new calendar's source first. Then the
    // person comes back to the app, which syncs, as it does every 5 minutes while open.
    await google(`/calendars/${encodeURIComponent(workId)}/events`, {
      summary: 'Planning review',
      start: { dateTime: localToInstant(wednesday, 15 * 60, ZONE) },
      end: { dateTime: localToInstant(wednesday, 16 * 60, ZONE) },
    });
    const local = async (path: string, body: unknown) => {
      const res = await fetch(`${t.localApi}${path}`, { method: 'POST', body: JSON.stringify(body) });
      expect(res.ok, `${path}: ${res.status}`).toBe(true);
      return res.headers.get('content-type')?.includes('json') ? ((await res.json()) as { ran?: string }) : {};
    };
    await local('/_local/clock', { now: new Date(Date.now() + 61_000).toISOString() });
    try {
      for (let i = 0; i < 5 && (await local('/_local/calendar/tick', {})).ran; i++);
    } finally {
      await local('/_local/clock', { now: '' });
    }
    await a.page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await expect(pane(a.page, 'Week').getByText('Planning review')).toBeVisible(NETWORK);
  } finally {
    await go(a.page, 'Settings');
    await calendar.getByRole('button', { name: 'Disconnect' }).click();
    await calendar.getByRole('button', { name: 'Disconnect Google Calendar' }).click();
    await expect(calendar.getByText('Not connected.')).toBeVisible(NETWORK);
  }
  expect(a.errors).toEqual([]);
  await google(`/calendars/${encodeURIComponent(workId)}/delete`, {});
});

test("a Google account someone else has connected is refused, and the app says what to do", async ({ browser }) => {
  test.skip(!t.localApi, 'needs: the local Google stand-in');
  const run = randomUUID().slice(0, 8);
  const a = await device(browser, `e2e-${run}-a`, { timezoneId: ZONE });
  await signIn(a.page);
  await connect(a.page);
  const mine = pane(a.page, 'Settings').getByRole('region', { name: 'Google Calendar' });
  // The stand-in's one Google account connects to one person at a time, so the next test's connect needs this one ended.
  try {
    await expect(mine.getByText('Connected. Blocks go to your Time blocks calendar.')).toBeVisible(NETWORK);

    // Someone else, signed in on their own device, agrees in Google as the same Google account.
    const b = await device(browser, `e2e-${run}-b`, { timezoneId: ZONE });
    await signIn(b.page);
    await connect(b.page);
    const taken = 'Calendar not connected. This Google account is connected to another Multiscale account. Disconnect it there, or connect a different Google account.';
    await expect(b.page.getByText(taken)).toBeVisible(NETWORK);
    await expect(pane(b.page, 'Settings').getByRole('region', { name: 'Google Calendar' }).getByText('Not connected.')).toBeVisible();
    expect(b.errors).toEqual([]);
  } finally {
    await mine.getByRole('button', { name: 'Disconnect' }).click();
    await mine.getByRole('button', { name: 'Disconnect Google Calendar' }).click();
    await expect(mine.getByText('Not connected.')).toBeVisible(NETWORK);
  }
  expect(a.errors).toEqual([]);
});
