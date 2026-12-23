import { downloads, expect, onMac, test } from './platform';
import type { Locator, Page } from '@playwright/test';
import { expectTapTarget, openGroup, openSeeded, pane } from './seed';
import type { Seed } from './seed';

test.use({ timezoneId: 'America/Chicago' });

const NOW = new Date('2026-11-02T20:00:00Z'); // Monday 2pm.

const records: Seed[] = [
  { type: 'calendar_source', id: 'src1', fields: { google_id: 'cal-a', name: 'Work', mode: 'block' } },
  { type: 'calendar_source', id: 'src2', fields: { google_id: 'cal-b', name: 'Family', mode: 'info' } },
  {
    type: 'calendar',
    id: 'calendar',
    fields: {
      connected: true,
      synced_at: '2026-11-02T19:58:00Z',
      events: [{ id: 'e1', calendar: 'cal-a', title: 'Team meeting', start: '2026-11-10T21:00:00Z', end: '2026-11-10T23:00:00Z' }],
    },
  },
];

async function openSettings(page: Page, phone: boolean) {
  await page.clock.setFixedTime(NOW);
  await openSeeded(page, records);
  const nav = page.getByRole('navigation', { name: 'Main' });
  if (phone) {
    await nav.getByRole('button', { name: 'More' }).click();
    const row = page.getByRole('button', { name: /^Settings/ });
    await expect(row).toContainText('105h a week for projects, no One offs aim');
    await row.click();
  } else {
    await nav.getByRole('button', { name: 'Settings' }).click();
  }
  await expect(pane(page, 'Settings').getByRole('heading', { name: 'Settings', level: 1 })).toBeVisible();
}

async function expectTargets(controls: Locator) {
  for (const control of await controls.all()) if (await control.isVisible()) await expectTapTarget(control);
}

test('first run: skips sign-in, sets unavailable hours, starts with a goal', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.clock.setFixedTime(NOW);
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Welcome' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Sign in' })).toBeVisible();
  await page.getByRole('button', { name: 'Skip' }).click();

  await expect(page.getByRole('heading', { name: 'Unavailable hours' })).toBeFocused();
  await page.getByRole('group', { name: 'Unavailable, 10pm to 7am' }).getByRole('slider', { name: 'To' }).fill('360');
  await expect(page.getByRole('group', { name: 'Unavailable, 10pm to 6am' })).toBeVisible();
  await page.getByRole('button', { name: 'Next' }).click();

  await page.getByRole('textbox', { name: 'A goal or a thought' }).fill('Learn to bake bread');
  await page.getByRole('button', { name: 'Add goal' }).click();
  await expect(page.getByRole('navigation', { name: 'Main' })).toBeVisible();

  // The browser build saves its database a moment after each change.
  await page.waitForTimeout(500);
  await page.reload();
  await expect(page.getByRole('navigation', { name: 'Main' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Welcome' })).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('edits settings in place', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await openSettings(page, phone);
  const p = pane(page, 'Settings');

  await openGroup(page, phone, 'Account');
  // Account: nobody has signed in here, so it says so and offers it.
  const account = p.getByRole('region', { name: 'Account' });
  await expect(account.getByText('Not signed in')).toBeVisible();
  await expect(account.getByRole('button', { name: 'Sign in' })).toBeVisible();

  // Unavailable hours, with next week's busy time from the blocking calendar.
  await openGroup(page, phone, 'Planning');
  const hours = p.getByRole('group', { name: 'Unavailable hours' });
  await expect(hours.getByText('105h a week for projects and 105h for one offs, before 2h of calendar busy time next week.')).toBeVisible();
  await hours.getByRole('button', { name: 'Add unavailable time' }).click();
  const lunch = hours.getByRole('group', { name: 'Unavailable, 12pm to 1pm' });
  await lunch.getByRole('button', { name: 'Weekdays' }).click();
  await expect(hours.getByText(/^100h a week for projects and 100h for one offs/)).toBeVisible();
  // A click, as uncheck() wants the box changed at once, and it shows what was saved, a moment later.
  await lunch.getByRole('group', { name: 'Closed to' }).getByRole('checkbox', { name: 'One offs' }).click();
  await expect(hours.getByText(/^100h a week for projects and 105h for one offs/)).toBeVisible();
  await lunch.getByRole('button', { name: 'Remove 12pm to 1pm' }).click();
  await expect(hours.getByRole('group', { name: /^Unavailable, / })).toHaveCount(1);
  // Undo puts it back as it was, then it goes for good.
  await expect(page.locator('.toast')).toContainText('Removed unavailable time 12pm to 1pm.');
  await page.locator('.toast').getByRole('button', { name: 'Undo' }).click();
  await expect(lunch.getByRole('checkbox', { name: 'One offs' })).not.toBeChecked();
  await expect(lunch.getByRole('checkbox', { name: 'Friday' })).toBeChecked();
  await expect(lunch.getByRole('checkbox', { name: 'Saturday' })).not.toBeChecked();
  await lunch.getByRole('button', { name: 'Remove 12pm to 1pm' }).click();
  await expect(hours.getByRole('group', { name: /^Unavailable, / })).toHaveCount(1);

  // Calendars by name, with their modes: a list that opens on phone, segments on desktop.
  await openGroup(page, phone, 'Google Calendar');
  const cal = p.getByRole('region', { name: 'Google Calendar' });
  await expect(cal.getByText('Connected. Blocks go to your Time blocks calendar.')).toBeVisible();
  await expect(cal.getByText('Last pushed 1:58pm')).toBeVisible();
  if (phone) await cal.getByRole('button', { name: 'Work, Blocks my time' }).click();
  await page.getByRole('radiogroup', { name: 'Work' }).getByRole('radio', { name: 'Information only' }).click();
  if (phone) await openGroup(page, phone, 'Planning');
  await expect(hours.getByText('105h a week for projects and 105h for one offs.')).toBeVisible();
  await openGroup(page, phone, 'Google Calendar');
  await cal.getByRole('button', { name: 'Refresh' }).click();
  await expect(page.getByText('Sign in first.')).toBeVisible();

  // Away dates.
  await openGroup(page, phone, 'Planning');
  const away = p.getByRole('group', { name: 'Away dates' });
  await away.getByLabel('From').fill('2026-12-20');
  await away.getByLabel(/^to$/i).fill('2026-12-28');
  await away.getByRole('button', { name: 'Add' }).click();
  await expect(away.getByText('Dec 20 to Dec 28')).toBeVisible();
  await away.getByRole('button', { name: 'Remove Dec 20 to Dec 28' }).click();
  await expect(away.getByText('Dec 20 to Dec 28')).toHaveCount(0);

  // Reminders.
  if (phone) await expectTargets(p.locator('button, input:not([type=checkbox]), label.taskrow, label.daychip'));
  await openGroup(page, phone, 'Reminders');
  const rem = p.getByRole('region', { name: 'Reminders' });
  await rem.getByRole('slider', { name: 'After' }).fill('15');
  await expect(rem.getByText('15 minutes', { exact: true })).toBeVisible();
  const pauseNote = rem.getByText('A paused block also gets one reminder after 30 minutes.');
  await expect(pauseNote).toBeVisible();
  await rem.getByRole('switch', { name: "Ask if I've started, unless I already tapped Start" }).click();
  await expect(rem.getByRole('slider', { name: 'After' })).toHaveCount(0);
  await expect(pauseNote).toHaveCount(0);

  if (phone) await expectTargets(p.locator('button, input:not([type=checkbox]), label.taskrow, label.daychip'));
  await page.screenshot({ path: info.outputPath('settings.png'), fullPage: true });

  // The cadence changes on the Plan page, and back returns here. On phone, Plan is a tab of its own, so back returns to
  // More, which shows Settings as it was left.
  await openGroup(page, phone, 'Planning');
  const cadence = p.getByRole('region', { name: 'Planning' });
  await expect(cadence.getByText('Calendar quarters')).toBeVisible();
  await cadence.getByRole('button', { name: 'Change planning cadence' }).click();
  await expect(pane(page, 'Plan')).toBeVisible();
  await page.getByRole('button', { name: phone ? 'Back to More' : 'Back to Settings' }).click();
  await expect(pane(page, 'Settings')).toBeVisible();

  // Everything above was saved.
  await page.waitForTimeout(500);
  await page.reload();
  if (phone) {
    await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'More' }).click();
    await page.getByRole('button', { name: /^Settings/ }).click();
  } else {
    await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'Settings' }).click();
  }
  await openGroup(page, phone, 'Google Calendar');
  if (phone) await expect(pane(page, 'Settings').getByRole('button', { name: 'Work, Information only' })).toBeVisible();
  else await expect(pane(page, 'Settings').getByRole('radiogroup', { name: 'Work' }).getByRole('radio', { name: 'Information only' })).toBeChecked();
  await openGroup(page, phone, 'Reminders');
  await expect(pane(page, 'Settings').getByRole('region', { name: 'Reminders' }).getByRole('switch', { name: "Ask if I've started, unless I already tapped Start" })).not.toBeChecked();
  expect(errors).toEqual([]);
});

test("Data retention says what's kept and for how long, from this build's periods, and changes nothing", async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await openSettings(page, phone);
  await openGroup(page, phone, 'About');
  const row = pane(page, 'Settings').getByRole('region', { name: 'About' });
  const open = row.getByRole('button', { name: 'Data retention' });
  // The title is the row's button, its press area the whole row.
  if (phone) await expectTapTarget(row.locator('.lrow').filter({ has: page.getByRole('button', { name: 'Data retention' }) }));
  await open.click();

  const p = pane(page, 'Settings');
  await expect(p.getByRole('heading', { name: 'Data retention', level: 1 })).toBeVisible();
  // Focus starts on the page's heading, so a screen reader starts there too.
  await expect(p.getByRole('heading', { name: 'Data retention', level: 1 })).toBeFocused();
  // A local build has prod's periods.
  for (const line of ['2 years after they end', "5 years after they're closed", '30 days after you delete them']) await expect(p.getByText(line)).toBeVisible();
  await expect(p.getByText(/removed within a few days of each period/)).toBeVisible();
  await expect(p.getByRole('heading', { name: 'Kept until you delete it', level: 2 })).toBeVisible();
  // Informational only: no control but the way back.
  await expect(p.locator('button, input, select, textarea, a')).toHaveCount(1);
  const back = page.getByRole('button', { name: 'Back to Settings' });
  if (phone) await expectTapTarget(back);
  // Nothing runs off the side at phone width.
  expect(await p.evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(true);
  await page.screenshot({ path: info.outputPath('retention.png'), fullPage: true });

  await back.click();
  await expect(pane(page, 'Settings').getByRole('heading', { name: phone ? 'About' : 'Settings', level: 1 })).toBeVisible();
  // Nothing on the main screens mentions it.
  await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'Today' }).click();
  await expect(pane(page, 'Today').getByRole('heading', { level: 1 })).toBeVisible();
  await expect(pane(page, 'Today').getByText(/retention|expire/i)).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('Export diagnostic log downloads a file of what happened here, with no sign-in token or anything anyone wrote', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  await openSettings(page, phone);
  // As the app reports an error it caught, here one that quotes a token.
  await page.evaluate(() => console.error('Request failed', new Error('401 for Bearer abc.def.ghi')));
  await openGroup(page, phone, 'About');
  const row = pane(page, 'Settings').getByRole('region', { name: 'About' });
  await expect(row.getByText("This device's errors and syncs from the last 7 days.")).toBeVisible();
  const button = row.getByRole('button', { name: 'Export diagnostic log' });
  if (phone) await expectTapTarget(button);
  await row.scrollIntoViewIfNeeded();
  await page.screenshot({ path: info.outputPath('diagnostics.png') });

  const { name, text } = await downloads(page, () => button.click(), info);
  expect(name).toBe('multiscale-diagnostics-2026-11-02.json');
  const file = JSON.parse(text);
  expect(file).toMatchObject({
    file: 'multiscale-diagnostic-log',
    app: { env: 'local' },
    // Phone's WebKit has no OPFS here (playwright.config.ts).
    device: onMac
      ? { platform: 'electron', database: 'better-sqlite3 in the main process' }
      : { platform: 'web', database: phone ? 'sqlite-wasm in IndexedDB' : 'sqlite-wasm on OPFS' },
    records: { calendar: 1, calendar_source: 2 },
  });
  expect(file.entries).toContainEqual(expect.objectContaining({ source: 'app', message: expect.stringMatching(/^Started version /) }));
  expect(file.entries).toContainEqual(expect.objectContaining({ level: 'error', source: 'console', message: 'Request failed: Error: 401 for Bearer [token]' }));
  expect(text).not.toContain('abc.def.ghi');
  // A seeded calendar event's title and a calendar's name.
  for (const words of ['Team meeting', 'Family']) expect(text).not.toContain(words);
});

test('appearance follows the system live until chosen, and a choice holds from the first paint', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  const [LIGHT_PAGE, DARK_PAGE] = ['rgb(239, 239, 234)', 'rgb(13, 14, 16)'];
  const background = () => page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  await page.emulateMedia({ colorScheme: 'light' });
  await openSettings(page, phone);
  await openGroup(page, phone, 'Appearance');
  const group = pane(page, 'Settings').getByRole('radiogroup', { name: 'Appearance' });
  await expect(group.getByRole('radio', { name: 'System' })).toBeChecked();
  expect(await background()).toBe(LIGHT_PAGE);
  await page.emulateMedia({ colorScheme: 'dark' });
  expect(await background()).toBe(DARK_PAGE);

  await group.getByRole('radio', { name: 'Light' }).click();
  expect(await background()).toBe(LIGHT_PAGE);
  await page.emulateMedia({ colorScheme: 'light' });
  await group.getByRole('radio', { name: 'Dark' }).click();
  expect(await background()).toBe(DARK_PAGE);
  if (phone) await expectTargets(group.getByRole('radio'));

  // On the next launch the root is marked before the page has a body, so the system's theme never shows first.
  await page.addInitScript(() => {
    new MutationObserver((_, observer) => {
      if (!document.body) return;
      Object.assign(window, { themeAtBody: document.documentElement.dataset.theme ?? null });
      observer.disconnect();
    }).observe(document, { childList: true, subtree: true });
  });
  await page.reload();
  expect(await page.evaluate(() => (window as unknown as { themeAtBody: unknown }).themeAtBody)).toBe('dark');
  expect(await background()).toBe(DARK_PAGE);
});
