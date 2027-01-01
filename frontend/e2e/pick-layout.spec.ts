// What a person reads stays readable and still: nothing scrolling under a pinned heading shows through it, a change in the
// week's time doesn't move Does it fit?'s row, and a list row's name keeps its room in a narrow window. Each is measured
// on the screen as drawn. Nothing here waits a fixed time.

import { atRest } from './fits';
import { openGoal, openProject } from './journeys/journey';
import { expect, onMac, test } from './platform';
import type { Locator, Page } from '@playwright/test';
import { NOW, SAMPLE } from './pick-sample';
import { openCurrentPlan, openSeeded, pane, startPlanningOnToday } from './seed';
import type { Seed } from './seed';

test.use({ timezoneId: 'America/Chicago' });

const LONG = 'Send the draft of the quarterly report to Priya and the finance team for review';
const records: Seed[] = [
  ...SAMPLE,
  { type: 'objective', id: 'work', fields: { title: 'Do well at work', state: 'active' } },
  { type: 'project', id: 'backlog:work', fields: { objective_id: 'work', title: 'Do well at work, No project', state: 'active', start: '2026-10-01', end: '2027-01-31' } },
  { type: 'task', id: 'long1', fields: { kind: 'project', project_id: 'report', milestone_id: 'draft', title: LONG, estimate_min: 90 } },
  { type: 'task', id: 'long2', fields: { kind: 'one_off', title: `${LONG} today`, estimate_min: 90, schedule: { type: 'once' } } },
  { type: 'task', id: 'long7', fields: { kind: 'one_off', title: `${LONG} on Friday`, estimate_min: 90, schedule: { type: 'once', from: '2026-11-20' } } },
  { type: 'task', id: 'long3', fields: { kind: 'inbox', title: `${LONG} soon` } },
  { type: 'task', id: 'long4', fields: { kind: 'project', project_id: 'backlog:work', title: `${LONG} one day`, estimate_min: 90 } },
  { type: 'project', id: 'year', fields: { objective_id: 'work', title: 'Review the year', state: 'active', start: '2026-10-01', end: '2026-12-31' } },
  { type: 'milestone', id: 'yearms', fields: { project_id: 'year', title: 'First draft', due: '2026-11-27' } },
  { type: 'task', id: 'long6', fields: { kind: 'project', project_id: 'year', milestone_id: 'yearms', title: `${LONG} at last`, estimate_min: 90 } },
  // Its block last week went by undone, so it needs a new time.
  { type: 'task', id: 'long5', fields: { kind: 'project', project_id: 'report', milestone_id: 'draft', title: `${LONG} again`, estimate_min: 60 } },
  { type: 'time_block', id: 'tblong5', fields: { task_id: 'long5', start: '2026-11-12T23:00:00Z', end: '2026-11-13T00:00:00Z', tz: 'America/Chicago' } },
  { type: 'block_outcome', id: 'outcome:tblong5', fields: { result: 'not', answered_at: '2026-11-13T00:05:00Z' } },
];

async function openApp(page: Page) {
  await page.clock.install({ time: NOW });
  await openSeeded(page, records);
}

async function openStep(page: Page, step: RegExp) {
  if (!(await page.getByRole('navigation', { name: 'Planning steps' }).count())) await startPlanningOnToday(page);
  await page.getByRole('navigation', { name: 'Planning steps' }).getByRole('button', { name: step }).click();
}

/**
 * Scrolls `heading` to where it's pinned with rows under it, then says whether hiding everything that scrolls under it
 * changes a pixel of it.
 */
async function showsThrough(page: Page, heading: Locator): Promise<boolean> {
  const clip = await heading.evaluate((el, past) => {
    let box = el.parentElement!;
    while (!(box.scrollHeight > box.clientHeight + 8 && /auto|scroll/.test(getComputedStyle(box).overflowY))) box = box.parentElement!;
    box.scrollTop += el.getBoundingClientRect().top - box.getBoundingClientRect().top + past;
    const [r, view] = [el.getBoundingClientRect(), box.getBoundingClientRect()];
    const top = Math.max(r.top, view.top);
    // Inside its corners, which are round.
    return { x: r.left + 12, y: top + 1, width: r.width - 24, height: r.bottom - top - 2 };
  }, 90);
  expect(clip.height, 'the heading is pinned in view').toBeGreaterThan(20);
  const shot = () => page.screenshot({ clip, animations: 'disabled' });
  const drawn = await shot();
  await heading.evaluate((el) => {
    let box = el.parentElement!;
    while (!(box.scrollHeight > box.clientHeight + 8 && /auto|scroll/.test(getComputedStyle(box).overflowY))) box = box.parentElement!;
    for (const x of box.querySelectorAll<HTMLElement>('*')) if (!x.contains(el) && !el.contains(x)) x.style.visibility = 'hidden';
  });
  const alone = await shot();
  await heading.evaluate(() => document.querySelectorAll<HTMLElement>('[style*="visibility"]').forEach((x) => (x.style.visibility = '')));
  return !drawn.equals(alone);
}

for (const colorScheme of ['light', 'dark'] as const) {
  test(`nothing that scrolls under a pinned heading in Pick shows through it, in ${colorScheme}`, async ({ page }, info) => {
    await page.emulateMedia({ colorScheme });
    await openApp(page);
    await openStep(page, /Pick/);
    const heads = info.project.name === 'phone' ? page.locator('.plist .pproj > .pph') : page.locator('.planpin');
    await expect(heads.first()).toBeVisible();
    for (let i = 0; i < Math.min(await heads.count(), 4); i++) expect(await showsThrough(page, heads.nth(i)), `heading ${i + 1}`).toBe(false);
  });
}

test("a change in the week's time shows by Does it fit? without moving anything in its row, and goes the same way", async ({ page }) => {
  await openApp(page);
  await openStep(page, /Pick/);
  const bar = page.locator('.planning :is(.fitbar, .fitline)');
  const add = page.getByRole('button', { name: 'Add 30m to this week: Send the draft to Priya for review' });
  await add.scrollIntoViewIfNeeded();
  /** Where everything in the row is, but the change itself. */
  const places = () =>
    bar.evaluate((el) =>
      [el, ...el.querySelectorAll('.fitname, .fitring, .fitring ~ span, .ico')].filter((x) => !x.matches('.fdelta')).map((x) => {
        const r = x.getBoundingClientRect();
        return [r.left, r.top, r.height].map((n) => Math.round(n));
      }),
    );
  const before = await places();
  await add.click();
  await expect(bar.locator('.fdelta')).toHaveText('+30m');
  const during = await places();
  expect(during).toEqual(before);
  await expect(bar.locator('.fdelta')).toHaveCount(0);
  expect(await places()).toEqual(before);
});

/** The Mac app's window is never narrower than 900. */
const NARROW = onMac ? 900 : 768;

/**
 * The window at a new width, once a frame is drawn at it: a layout that goes by the window's room takes it up in that
 * frame, before it's painted, and measured sooner the page is still as it was.
 */
async function resize(page: Page, width: number) {
  await page.setViewportSize({ width, height: 900 });
  await atRest(page, 1);
}

/** The narrowest a list row's name may be, about fifteen letters across. */
const ROOM = 120;

test('in a window 768 to 1000 pixels wide, no list squeezes its rows’ names', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', "A phone's own layout is one column");
  await openApp(page);
  /** Each long name showing that's narrower than that as drawn, over the lines it wraps to: its width and its text. */
  const squeezed = (names: Locator) =>
    names.evaluateAll(
      (all, room) =>
        all.flatMap((el) => {
          const { width } = el.getBoundingClientRect();
          return el.checkVisibility() && !el.closest('.sr') && width < room ? [`${Math.round(width)}px: ${el.textContent}`] : [];
        }),
      ROOM,
    );
  const check = async (where: string, names: Locator) => {
    for (const width of [768, 820, 900, 1000].filter((w) => w >= NARROW)) {
      await resize(page, width);
      await expect(names.first()).toBeVisible();
      expect(await squeezed(names), `${where} at ${width}`).toEqual([]);
    }
    await page.setViewportSize({ width: 1360, height: 1000 });
  };
  const nav = page.getByRole('navigation', { name: 'Main' });
  for (const area of ['Inbox', 'One offs'] as const) {
    await nav.getByRole('button', { name: new RegExp(`^${area}`) }).click();
    await check(area, pane(page, area).getByText(LONG));
  }
  // Plan's rows have a date after the name, which goes under a long one, inside the card.
  await openCurrentPlan(page);
  await check('Plan', pane(page, 'Plan').getByText(LONG));
  for (const width of [NARROW, 1000, 1360]) {
    await resize(page, width);
    const date = pane(page, 'Plan').locator('.pcitemwords', { hasText: LONG }).locator('.small').first();
    const [its, card] = await date.evaluate((el) => [el, el.closest('.card')!].map((x) => x.getBoundingClientRect()).map((r) => ({ right: r.right, width: r.width })));
    expect(its!.right, `the date in Plan's row at ${width} stays in its card`).toBeLessThanOrEqual(card!.right);
    expect(its!.width).toBeGreaterThan(40);
  }
  await openProject(page, false, 'Do well at work', 'Review the year');
  await check("Plan, a project's tasks", pane(page, 'Plan').getByText(LONG));
  await openGoal(page, 'Do well at work');
  await page.getByRole('button', { name: /^No project, 1 task/ }).click();
  await check("Plan, a goal's own tasks", pane(page, 'Plan').getByText(`${LONG} one day`));
  await nav.getByRole('button', { name: /^Today/ }).click();
  for (const step of [/Pick/, /Schedule/]) {
    await openStep(page, step);
    await check(`planning ${step.source}`, page.locator('.planning').getByText(LONG));
  }
});
