import { createRequire } from 'node:module';
import { expect, macApp, onMac, test } from './platform';
import type { Page } from '@playwright/test';
import { formatClock } from '../src/core/clock';
import { openSeeded } from './seed';
import type { Seed } from './seed';

// Search on desktop and the web (the full-text search spec): ⌘K, or Ctrl+K off the Mac, from anywhere, finding open
// tasks, notes and done tasks by any word, and opening what's chosen where it opens elsewhere.

test.use({ timezoneId: 'America/Chicago' });
test.skip(({ isMobile }) => isMobile, 'Search on phone is a page of its own');

const NOW = new Date('2026-11-02T20:00:00Z'); // Monday 2pm.
const running = { state: 'active', start: '2026-10-01', end: '2027-03-01' };
const records: Seed[] = [
  { type: 'week_plan', id: 'week:2026-11-02', fields: { week_start: '2026-11-02', finished_at: '2026-11-02T14:00:00Z' } },
  { type: 'objective', id: 'g1', fields: { title: 'New fence', state: 'active' } },
  { type: 'project', id: 'p1', fields: { title: 'Garden', objective_id: 'g1', ...running } },
  { type: 'task', id: 'fix', fields: { kind: 'one_off', title: 'Fix the fence', estimate_min: 120 } },
  { type: 'task', id: 'posts', fields: { kind: 'project', project_id: 'p1', title: 'Buy the posts', notes: 'Cedar, 6 ft, the treated ones', estimate_min: 60 } },
  { type: 'task', id: 'stamps', fields: { kind: 'one_off', title: 'Buy stamps', tags: ['errands'] } },
  { type: 'task', id: 'parcel', fields: { kind: 'inbox', title: 'Post the parcel', notes: 'Need stamps and the fence form', tags: ['errands'] } },
  { type: 'task', id: 'passport', fields: { kind: 'one_off', title: 'Renew it', notes: 'The passport photos from the shop by the station', done_at: '2026-04-20T15:00:00Z' } },
  { type: 'practice', id: 'pr', fields: { title: 'Morning stretches', target_min: 20, per: 'day', state: 'active', objective_id: 'g1' } },
  { type: 'task', id: 'gutters', fields: { kind: 'one_off', title: 'Clear the gutters', schedule: { type: 'once' }, done_at: '2026-10-26T15:00:00Z' } },
  { type: 'task_completion', id: 'gutters-done', fields: { task_id: 'gutters', done_at: '2026-10-26T15:00:00Z' } },
  { type: 'memo', id: 'note:gate', fields: { title: 'Gate code', body: 'The allotment gate takes 4471', saved_on: '2026-10-30' } },
];

const dialog = (page: Page) => page.getByRole('dialog', { name: 'Search' });
const field = (page: Page) => page.getByRole('combobox', { name: 'Search' });
const lit = (page: Page) => page.getByRole('listbox', { name: 'Search results' }).getByRole('option', { selected: true });
const command = process.platform === 'darwin' ? 'Meta' : 'Control';

async function open(page: Page) {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.clock.install({ time: NOW });
  await openSeeded(page, records);
  await expect(page.getByRole('navigation', { name: 'Main' })).toBeVisible();
  return errors;
}

test('⌘K from Today finds a note by a word of its body, and a done task by its description', async ({ page }) => {
  const errors = await open(page);
  await page.keyboard.press(`${command}+k`);
  await expect(field(page)).toBeFocused();
  await field(page).fill('allotment');
  await expect(lit(page)).toHaveAccessibleName(/^Gate code, note/);
  await field(page).fill('passport');
  await expect(lit(page)).toHaveAccessibleName('Renew it, done task, Done Monday, April 20, One offs, description: The passport photos from the shop by the station');
  await expect(dialog(page).getByText('1 done', { exact: true })).toBeVisible();
  expect(errors).toEqual([]);
});

test('#errands fence: a tag narrows, its fill drawn behind the word, and only what has it is listed', async ({ page }) => {
  await open(page);
  await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: /^Search/ }).click();
  await field(page).fill('#errands fence');
  await expect(page.getByRole('listbox', { name: 'Search results' }).getByRole('option')).toHaveText([/Post the parcel/]);
  await expect(dialog(page).locator('.tagfills')).toBeVisible();
});

test('↓ ↓ Enter opens the task in its popup; closing it comes back to the same row, and Esc twice gives focus back to the opener', async ({ page }) => {
  await open(page);
  const row = page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: /^Search/ });
  await row.click();
  await field(page).fill('buy');
  await expect(lit(page)).toHaveAccessibleName(/^Buy stamps/);
  await page.keyboard.press('ArrowDown');
  await expect(lit(page)).toHaveAccessibleName(/^Buy the posts/);
  await page.keyboard.press('Enter');
  const popup = page.getByRole('dialog', { name: /Buy the posts/ });
  await expect(popup).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(popup).toHaveCount(0);
  await expect(field(page)).toBeFocused();
  await expect(lit(page)).toHaveAccessibleName(/^Buy the posts/);
  await page.keyboard.press('Escape');
  await expect(field(page)).toHaveValue('');
  await page.keyboard.press('Escape');
  await expect(dialog(page)).toHaveCount(0);
  await expect(row).toBeFocused();
});

test('over a popup it opened, Delete leaves Undo in reach, then the next result lit with the field focused', async ({ page }) => {
  await open(page);
  await page.keyboard.press(`${command}+k`);
  await field(page).fill('fence');
  const options = page.getByRole('listbox', { name: 'Search results' }).getByRole('option');
  await expect(options).toHaveText([/Fix the fence/, /Post the parcel/, /New fence/]);
  // The page behind is out of reach while Search is open, and the toast's region isn't.
  await expect(dialog(page)).not.toHaveAttribute('aria-modal');
  await expect(page.locator('.mainarea')).toHaveAttribute('inert', '');
  await expect(page.locator('[data-live]')).not.toHaveAttribute('inert');
  await options.first().click();
  await page.getByRole('dialog', { name: /Fix the fence/ }).getByRole('button', { name: 'Delete task' }).click();
  const undo = page.locator('.toast').getByRole('button', { name: 'Undo' });
  await expect(dialog(page)).toBeVisible();
  await expect(undo).toBeFocused();
  await expect(options).toHaveText([/Post the parcel/, /New fence/]);
  // Tab from Search's last control reaches it too.
  await dialog(page).getByRole('button', { name: 'Open' }).focus();
  await page.keyboard.press('Tab');
  await expect(undo).toBeFocused();
  // Once the toast goes, the field has focus, with the result after the deleted one lit.
  await page.locator('.toast').getByRole('button', { name: 'Close message' }).click();
  await expect(page.locator('.toast')).toHaveCount(0);
  await expect(field(page)).toBeFocused();
  await expect(lit(page)).toHaveAccessibleName(/^Post the parcel/);
});

test('a done task opens as done, once, and a practice opens in its popup, with Search under both', async ({ page }) => {
  await open(page);
  await page.keyboard.press(`${command}+k`);
  await field(page).fill('stretches');
  await expect(lit(page)).toHaveAccessibleName(/^Morning stretches/);
  await page.keyboard.press('Enter');
  const practice = page.getByRole('dialog', { name: /Morning stretches/ });
  await expect(practice).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Main', includeHidden: true }).locator('[aria-current="page"]')).toHaveText(/Today/);
  await page.keyboard.press('Escape');
  await expect(practice).toHaveCount(0);
  await expect(field(page)).toBeFocused();
  await expect(lit(page)).toHaveAccessibleName(/^Morning stretches/);
  await field(page).fill('gutters');
  await expect(page.getByRole('listbox', { name: 'Search results' }).getByRole('option')).toHaveText([/Clear the gutters/]);
  await expect(dialog(page).getByText('1 done', { exact: true })).toBeVisible();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog', { name: /Clear the gutters/ }).getByText('Done Mon Oct 26', { exact: true })).toBeVisible();
});

test('Esc while an input method is composing leaves the search as it is', async ({ page }) => {
  await open(page);
  await page.keyboard.press(`${command}+k`);
  await field(page).fill('fence');
  await field(page).dispatchEvent('keydown', { key: 'Escape', isComposing: true, bubbles: true });
  await expect(field(page)).toHaveValue('fence');
  await expect(dialog(page)).toBeVisible();
});

test('a task made a moment ago is found on the next keystroke, and one a sync brings while it is open shows', async ({ page }) => {
  await open(page);
  await page.keyboard.press(`${command}+k`);
  await field(page).fill('lat');
  await expect(dialog(page).getByText('No matches for “lat”.')).toBeVisible();
  await page.evaluate(() => (window as unknown as { multiscaleSeed(r: unknown[]): Promise<void> }).multiscaleSeed([{ type: 'task', id: 'latch', fields: { kind: 'inbox', title: 'Gate latch' } }]));
  await field(page).pressSequentially('c');
  await expect(lit(page)).toHaveAccessibleName('Gate latch, Inbox task');
  const clock = formatClock({ wall: NOW.getTime(), counter: 1, device: 'other' });
  await page.evaluate(
    (c) =>
      (window as unknown as { multiscaleApply(c: unknown[]): Promise<void> }).multiscaleApply([
        { type: 'task', id: 'latch2', fields: { kind: { v: 'inbox', c }, title: { v: 'Latch oil', c } } },
      ]),
    clock,
  );
  await expect(page.getByRole('listbox', { name: 'Search results' }).getByRole('option')).toHaveText([/Latch oil/, /Gate latch/]);
});

test('fits at 200% zoom, fades in with reduced motion, and passes an axe scan open', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  // A 1360 by 1000 window at 200% lays out as 680 by 500. The Mac app's window is never narrower than 900, so there the
  // test zooms, as its View menu does.
  if (!onMac) await page.setViewportSize({ width: 680, height: 500 });
  await open(page);
  if (onMac) {
    await macApp(page)!.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()
        .find((w) => !w.webContents.getURL().endsWith('capture.html'))!
        .webContents.setZoomFactor(2),
    );
    // Again at its size, over a zoom that takes the window's own, on a screen too small to hold it.
    await page.setViewportSize(page.viewportSize()!);
    await expect.poll(() => page.evaluate(() => [innerWidth, innerHeight])).toEqual([680, 500]);
  }
  await page.keyboard.press(`${command}+k`);
  await field(page).fill('buy');
  await expect(lit(page)).toBeVisible();
  const box = (await dialog(page).boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(680);
  expect(box.y + box.height).toBeLessThanOrEqual(500);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  // A fade only: no movement under reduced motion.
  const moved = await dialog(page).evaluate((el) => el.getAnimations().some((a) => JSON.stringify((a.effect as KeyframeEffect).getKeyframes()).includes('translate')));
  expect(moved).toBe(false);
  await page.addScriptTag({ path: createRequire(import.meta.url).resolve('axe-core/axe.min.js') });
  const violations = await page.evaluate(async () => {
    const axe = (window as unknown as { axe: { run(el: Element, options: object): Promise<{ violations: { id: string; nodes: unknown[] }[] }> } }).axe;
    // Label in Name is left out, as a11y.spec.ts leaves it out: axe-core 4.14 runs it, and a row's name adds to the words shown.
    const options = { rules: { 'label-content-name-mismatch': { enabled: false } } };
    return (await axe.run(document.querySelector('[role="dialog"][aria-label="Search"]')!, options)).violations.map((v) => v.id);
  });
  expect(violations).toEqual([]);
});
