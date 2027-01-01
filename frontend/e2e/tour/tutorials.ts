// Going through the tutorials as Settings shows them again, for the specs that do (again, interrupted).

import { expect } from '../platform';
import type { Page } from '@playwright/test';
import { HISTORY } from '../../src/core/history-testing';
import { voice } from '../../src/ui/tour/words';
import { openSeeded } from '../seed';
import type { Seed } from '../seed';

export const [WEEK, NEXT] = ['2026-11-02', '2026-11-09'];
export const slow = { timeout: 60_000 };
const { again, over, all, ...names } = voice.settings;
export const startOver = (page: Page) => rows(page).getByRole('button', { name: `${over}: ${all}` }).click();
export const tip = (page: Page) => page.locator('.tour[data-state="shown"] .tour-tip');
export const at = (page: Page, step: string) => expect(tip(page)).toHaveAttribute('data-step', step, slow);
export const gone = (page: Page) => expect(page.locator('.tour')).toHaveCount(0);
export const nav = (page: Page) => page.getByRole('navigation', { name: 'Main' });
export const rows = (page: Page) => page.getByRole('region', { name: names.heading });
export const press = (page: Page, name: string | RegExp) => page.getByRole('button', { name, exact: true }).click();
export const show = (page: Page, id: 'first-week' | 'around' | 'first-stretch') => rows(page).getByRole('button', { name: `${again}: ${names[id]}` }).click();
export const step = (page: Page, name: string) => page.getByRole('navigation', { name: /^Planning steps$/ }).getByRole('button', { name: new RegExp(name) }).click();

/** What this device has written, and what it remembers of planning and of the tutorials. Read once a second has gone by with nothing more. */
export async function kept(page: Page): Promise<unknown> {
  const read = () =>
    page.evaluate(async () => ({
      written: await (window as unknown as { multiscaleWritten(): Promise<unknown[]> }).multiscaleWritten(),
      here: Object.entries(localStorage).filter(([key]) => /tour|plan/.test(key)).sort(),
    }));
  let was = await read();
  await expect
    .poll(async () => {
      const now = await read();
      const same = JSON.stringify(now) === JSON.stringify(was);
      was = now;
      return same;
    }, { intervals: [1000], ...slow })
    .toBe(true);
  return was;
}

export async function settings(page: Page, phone: boolean) {
  if (phone) await nav(page).getByRole('button', { name: 'More' }).click();
  const row = (phone ? page.locator('.pane[aria-hidden="false"]') : nav(page)).getByRole('button', { name: /^Settings/ }).first();
  // The phone's More tab is as it was left, with Settings open.
  await expect(rows(page).or(row).first()).toBeVisible();
  if (!(await rows(page).isVisible())) await row.click();
}

/** Goes through what's shown till the page is theirs and has no more to say, or it's over: the steps it showed. */
export async function through(page: Page): Promise<string[]> {
  const seen: string[] = [];
  await expect(tip(page)).toBeVisible(slow);
  while (await page.locator('.tour').count()) {
    await expect(tip(page)).toBeVisible();
    const now = (await tip(page).getAttribute('data-step'))!;
    seen.push(now);
    await tip(page).locator('.tour-main').click();
    await expect.poll(async () => (await page.locator('.tour').count()) === 0 || ((await tip(page).count()) > 0 && (await tip(page).getAttribute('data-step')) !== now), slow).toBe(true);
    // A page can have more to say at once, as of a week that has something in it already.
    if (!(await page.locator('.tour').count())) await page.waitForTimeout(1500);
  }
  return seen;
}

/** The whole of the first week, from Settings and back there. */
export async function firstWeek(page: Page) {
  await show(page, 'first-week');
  const seen = [await through(page)];
  for (const on of ['Continue', 'Start planning']) {
    await press(page, on);
    seen.push(await through(page));
  }
  for (const on of ['Pick', 'Schedule', 'Review']) {
    await step(page, on);
    seen.push(await through(page));
  }
  await press(page, 'Save and exit');
  await expect(rows(page)).toBeVisible();
  return seen;
}

/** The whole of the first stretch, the same. */
export async function firstStretch(page: Page) {
  await show(page, 'first-stretch');
  const seen = [await through(page)];
  for (const on of ['Practices', 'Projects', 'Finish']) {
    await step(page, on);
    seen.push(await through(page));
  }
  await press(page, 'Save and exit');
  await expect(rows(page)).toBeVisible();
  return seen;
}
export const STRETCH = [['stretch-dates', 'stretch-goals'], ['stretch-practices', 'stretch-fit'], ['stretch-project', 'stretch-milestone'], ['stretch-finish']];
export const AROUND = ['capture', 'inbox-list', 'plan-cards', 'oneoffs-list', 'more-search'];

/** Somebody set up, with this week and the next planned, this stretch too, nothing in the Inbox and a project under way. */
export const USED: Seed[] = [
  // Or the app would make the task of planning it, when it got to it.
  { type: 'settings', id: 'settings', fields: { plan_stretch: { last_planned: '2026-10-01' } } },
  ...[WEEK, NEXT].map((week) => ({ type: 'week_plan', id: `week:${week}`, fields: { week_start: week, finished_at: '2026-11-01T18:00:00.000Z' } })),
  { type: 'objective', id: 'home', fields: { title: 'A home we like', state: 'active' } },
  { type: 'project', id: 'paint', fields: { objective_id: 'home', title: 'Paint the kitchen', state: 'active', start: '2026-10-01', end: '2026-12-18' } },
  { type: 'task', id: 'ceiling', fields: { kind: 'project', project_id: 'paint', title: 'Paint the ceiling', estimate_min: 120 } },
];
export async function used(page: Page, phone: boolean, more: Seed[] = []) {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.clock.setFixedTime(new Date(HISTORY.now));
  await openSeeded(page, [...USED, ...more]);
  await settings(page, phone);
}
export const next = (page: Page) => tip(page).locator('.tour-main').click();
export async function skip(page: Page) {
  await press(page, 'Skip tutorial');
  await at(page, 'skip');
  // A second tap in the same place is let go for a moment.
  await page.waitForTimeout(400);
  await tip(page).getByRole('button', { name: 'Skip it' }).click();
  await gone(page);
}
