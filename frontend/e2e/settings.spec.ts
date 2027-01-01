import { downloads, expect, onMac, test } from './platform';
import type { Locator, Page } from '@playwright/test';
import { expectTapTarget, openSeeded, pane } from './seed';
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

test('edits unavailable hours in place, with Undo', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await openSettings(page, phone);
  const p = pane(page, 'Settings');

  // Account: this build has no sign-in yet, so it says so and offers it.
  const account = p.getByRole('region', { name: 'Account' });
  await expect(account.getByText('Signed out')).toBeVisible();
  await expect(account.getByRole('button', { name: 'Sign in' })).toBeVisible();

  // Unavailable hours, with next week's busy time from the blocking calendar.
  const hours = p.getByRole('region', { name: 'Unavailable hours' });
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
  expect(errors).toEqual([]);
});

test('edits calendars, away dates and reminders in place, and keeps them after a reload', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await openSettings(page, phone);
  const p = pane(page, 'Settings');

  // Calendars by name, with their modes, and the hours they leave.
  const hours = p.getByRole('region', { name: 'Unavailable hours' });
  const cal = p.getByRole('region', { name: 'Google Calendar' });
  await expect(cal.getByText('Connected. Blocks go to your Time blocks calendar.')).toBeVisible();
  await expect(cal.getByText('Last pushed 1:58pm')).toBeVisible();
  await cal.getByRole('group', { name: 'Work' }).getByRole('button', { name: 'Information only' }).click();
  await expect(hours.getByText('105h a week for projects and 105h for one offs.')).toBeVisible();
  await cal.getByRole('button', { name: 'Refresh' }).click();
  await expect(page.getByText('Sign in first.')).toBeVisible();

  // Away dates.
  const away = p.getByRole('region', { name: 'Away dates' });
  await away.getByLabel('From').fill('2026-12-20');
  await away.getByLabel(/^to$/i).fill('2026-12-28');
  await away.getByRole('button', { name: 'Add' }).click();
  await expect(away.getByText('Dec 20 to Dec 28')).toBeVisible();
  await away.getByRole('button', { name: 'Remove Dec 20 to Dec 28' }).click();
  await expect(away.getByText('Dec 20 to Dec 28')).toHaveCount(0);

  // Reminders.
  const rem = p.getByRole('region', { name: 'Reminders' });
  await rem.getByRole('slider', { name: 'After' }).fill('15');
  await expect(rem.getByText('15 minutes', { exact: true })).toBeVisible();
  const pauseNote = rem.getByText('A paused block also gets one reminder after 30 minutes.');
  await expect(pauseNote).toBeVisible();
  await rem.getByRole('switch', { name: "Ask if I've started, unless I already tapped Start" }).click();
  await expect(rem.getByRole('slider', { name: 'After' })).toHaveCount(0);
  await expect(pauseNote).toHaveCount(0);

  if (phone) await expectTargets(p.locator('button, select, input:not([type=checkbox]), label.taskrow'));
  await page.screenshot({ path: info.outputPath('settings.png'), fullPage: true });

  // Everything above was saved.
  await page.waitForTimeout(500);
  await page.reload();
  if (phone) {
    await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'More' }).click();
    await page.getByRole('button', { name: /^Settings/ }).click();
  } else {
    await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'Settings' }).click();
  }
  await expect(pane(page, 'Settings').getByRole('region', { name: 'Google Calendar' }).getByRole('group', { name: 'Work' }).getByRole('button', { name: 'Information only' })).toHaveAttribute('aria-pressed', 'true');
  await expect(pane(page, 'Settings').getByRole('region', { name: 'Reminders' }).getByRole('switch', { name: "Ask if I've started, unless I already tapped Start" })).not.toBeChecked();
  expect(errors).toEqual([]);
});

test('changes the planning cadence on the Plan page, and Back returns to Settings', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await openSettings(page, phone);
  const p = pane(page, 'Settings');
  // On phone, Plan is a tab of its own, so back returns to More, which shows Settings as it was left.
  const cadence = p.getByRole('region', { name: 'Planning cadence' });
  await expect(cadence.getByText('Calendar quarters')).toBeVisible();
  await cadence.getByRole('button', { name: 'Change planning cadence' }).click();
  await expect(pane(page, 'Plan')).toBeVisible();
  await page.getByRole('button', { name: phone ? 'Back to More' : 'Back to Settings' }).click();
  await expect(pane(page, 'Settings')).toBeVisible();
  expect(errors).toEqual([]);
});

// The dev server lists the packages the app names; the Mac app's run of this reads the list its build made.
test("Open source licenses lists each app's and the server's packages, and a package opens its license", async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await openSettings(page, phone);
  const open = pane(page, 'Settings').getByRole('button', { name: 'Open source licenses' });
  if (phone) await expectTapTarget(open);
  // A button on a line with links to the site, which only a build with a site has, so one stands in here: its words are
  // level with a link's, and start where it does.
  const { below, inset } = await open.evaluate((button) => {
    const at = (e: Element) => {
      const range = document.createRange();
      range.selectNodeContents(e);
      return range.getBoundingClientRect();
    };
    const link = Object.assign(document.createElement('a'), { className: 'small source', href: '#', textContent: 'Terms' });
    button.after(link);
    const result = { below: at(button).top - at(link).top, inset: at(button).left - button.getBoundingClientRect().left };
    link.remove();
    return result;
  });
  expect(Math.abs(below), 'above or below the links beside it').toBeLessThanOrEqual(1);
  expect(inset, 'in from where it starts').toBeLessThanOrEqual(1);
  await open.click();
  const p = pane(page, 'Settings');
  await expect(p.getByRole('heading', { name: 'Open source licenses', level: 1 })).toBeFocused();
  await expect(p.getByRole('heading', { level: 2 })).toHaveText(['Web, Mac and iPhone', 'Mac', 'iPhone', 'Server']);
  const apps = p.getByRole('region', { name: 'Web, Mac and iPhone' });
  for (const name of [/^SQLite Public domain/, /^react MIT/, /^@fontsource-variable\/instrument-sans SIL Open Font License/, /^@sqlite\.org\/sqlite-wasm/, /^@capacitor\/core/, /^@opentelemetry\/sdk-logs/]) {
    await expect(apps.getByRole('button', { name })).toBeVisible();
  }
  // A package React brings with it, which only a build knows.
  if (onMac) await expect(apps.getByRole('button', { name: /^scheduler/ })).toBeVisible();
  const react = apps.getByRole('button', { name: /^react MIT/ });
  if (phone) await expectTapTarget(react);
  await react.click();
  await expect(apps.getByText(/Permission is hereby granted, free of charge/)).toBeVisible();
  // The longest names wrap rather than run off the side.
  expect(await p.evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(true);
  await page.screenshot({ path: info.outputPath('licenses.png') });
  expect(errors).toEqual([]);
});

test("Data retention says what's kept and for how long, from this build's periods, and changes nothing", async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await openSettings(page, phone);
  const row = pane(page, 'Settings').getByRole('region', { name: 'Data retention' });
  await expect(row.getByText("How long your history is kept before it's removed.")).toBeVisible();
  const open = row.getByRole('button', { name: 'Data retention' });
  if (phone) await expectTapTarget(open);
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
  await expect(pane(page, 'Settings').getByRole('heading', { name: 'Settings', level: 1 })).toBeVisible();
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
  const row = pane(page, 'Settings').getByRole('region', { name: 'Diagnostics' });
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

test('Colors change the app at once, in light and dark, each swatch in its own, and hold from the first paint', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  await page.emulateMedia({ colorScheme: 'light' });
  await openSettings(page, phone);
  const group = pane(page, 'Settings').getByRole('group', { name: 'Colors' });
  const option = (name: string) => group.getByRole('button', { name, exact: true });
  /** A picked choice's words, in the accent's colour, and what the swatches are drawn in. */
  const accent = (name: string) => option(name).evaluate((e) => getComputedStyle(e).color);
  const swatches = () => group.locator('i').evaluateAll((all) => all.map((e) => getComputedStyle(e).backgroundColor));
  const [BROWN, BLUE, BLUE_DARK] = ['rgb(149, 77, 24)', 'rgb(42, 89, 127)', 'rgb(141, 187, 226)'];
  await expect(option('Brown')).toHaveAttribute('aria-pressed', 'true');
  expect(await accent('Brown')).toBe(BROWN);
  const drawn = await swatches();
  expect(new Set([0, 4, 8].map((i) => drawn.slice(i, i + 4).join())).size).toBe(3);

  await option('Blue').click();
  await expect(option('Blue')).toHaveAttribute('aria-pressed', 'true');
  expect(await accent('Blue')).toBe(BLUE);
  expect(await swatches()).toEqual(drawn);
  await page.emulateMedia({ colorScheme: 'dark' });
  expect(await accent('Blue')).toBe(BLUE_DARK);
  expect(await swatches()).not.toEqual(drawn);
  if (phone) await expectTargets(group.getByRole('button'));
  // With forced colours, as Windows' high contrast has, a swatch keeps its own: they're what it's for.
  const dark = await swatches();
  await page.emulateMedia({ colorScheme: 'dark', forcedColors: 'active' });
  expect(await swatches()).toEqual(dark);
  await page.emulateMedia({ colorScheme: 'dark', forcedColors: 'none' });

  await page.addInitScript(() => {
    new MutationObserver((_, observer) => {
      if (!document.body) return;
      Object.assign(window, { colorsAtBody: document.documentElement.dataset.colors ?? null });
      observer.disconnect();
    }).observe(document, { childList: true, subtree: true });
  });
  await page.reload();
  expect(await page.evaluate(() => (window as unknown as { colorsAtBody: unknown }).colorsAtBody)).toBe('blue');
});

test('appearance follows the system live until chosen, and a choice holds from the first paint', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  const [LIGHT_PAGE, DARK_PAGE] = ['rgb(239, 236, 232)', 'rgb(22, 19, 15)'];
  const background = () => page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  await page.emulateMedia({ colorScheme: 'light' });
  await openSettings(page, phone);
  const group = pane(page, 'Settings').getByRole('group', { name: 'Appearance' });
  await expect(group.getByRole('button', { name: 'System' })).toHaveAttribute('aria-pressed', 'true');
  expect(await background()).toBe(LIGHT_PAGE);
  await page.emulateMedia({ colorScheme: 'dark' });
  expect(await background()).toBe(DARK_PAGE);

  await group.getByRole('button', { name: 'Light' }).click();
  expect(await background()).toBe(LIGHT_PAGE);
  await page.emulateMedia({ colorScheme: 'light' });
  await group.getByRole('button', { name: 'Dark' }).click();
  expect(await background()).toBe(DARK_PAGE);
  if (phone) await expectTargets(group.getByRole('button'));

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
