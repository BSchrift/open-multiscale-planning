// Where things sit on a project's page, in a practice's fields and in planning's Practices step: words and buttons line up
// with what's over them, controls are as wide as what they hold, a sheet's grabber keeps its room, and at the largest
// text a mark stays by its name and buttons take the width.

import { expect, test } from './platform';
import type { Locator, Page } from '@playwright/test';
import { openSeeded, settled, still, textSize } from './seed';
import type { Seed } from './seed';
import { openBlock } from './today';

test.use({ timezoneId: 'America/Chicago' });

const NOW = new Date('2026-11-02T20:00:00Z'); // Monday 2pm

const goalRecords: Seed[] = [
  { type: 'objective', id: 'g1', fields: { title: 'Learn to bake bread', state: 'active' } },
  { type: 'project', id: 'p1', fields: { objective_id: 'g1', title: 'Bake a sourdough loaf', state: 'active', start: '2026-10-01', end: '2026-12-15' } },
  { type: 'milestone', id: 'm1', fields: { project_id: 'p1', title: 'Make a starter', due: '2026-10-25' } },
  { type: 'task', id: 't1', fields: { kind: 'project', project_id: 'p1', milestone_id: 'm1', title: 'Feed the starter', estimate_min: 120 } },
  { type: 'task', id: 't3', fields: { kind: 'project', project_id: 'p1', title: 'Shape the dough', estimate_min: 60 } },
  { type: 'project', id: 'p2', fields: { objective_id: 'g1', title: 'Plant spring bulbs', state: 'paused', start: '2026-09-01', end: '2026-12-20', slip_log: [{ at: '2026-10-23T15:00:00Z', kind: 'pause', text: 'Oct 23: Paused.', undo: [] }] } },
  { type: 'task', id: 't2', fields: { kind: 'project', project_id: 'p2', title: 'Dig the beds', estimate_min: 120 } },
  { type: 'project', id: 'backlog:g1', fields: { objective_id: 'g1', title: 'Learn to bake bread, No project', state: 'active', start: '2026-10-01', end: '2027-03-31' } },
  { type: 'task', id: 'b1', fields: { kind: 'project', project_id: 'backlog:g1', milestone_id: null, title: 'Watch a shaping video', estimate_min: 45, order: 1 } },
];
const practiceRecords: Seed[] = [
  { type: 'week_plan', id: 'week:2026-11-02', fields: { week_start: '2026-11-02', finished_at: '2026-11-02T14:00:00Z' } },
  { type: 'objective', id: 'g', fields: { title: 'Play music', state: 'active' } },
  { type: 'practice', id: 'pr', fields: { title: 'Piano practice', objective_id: 'g', target_min: 30, per: 'day', state: 'active', preferred_times: [960] } },
  { type: 'practice', id: 'yoga', fields: { title: 'Yoga', objective_id: 'g', target_min: 45, per: 'week', sessions: 3, preferred_times: [], state: 'paused' } },
  { type: 'time_block', id: 'bnow', fields: { practice_id: 'pr', start: '2026-11-02T19:45:00Z', end: '2026-11-02T20:30:00Z', tz: 'America/Chicago', started_at: '2026-11-02T19:45:00Z' } },
];

async function open(page: Page, records: readonly Seed[]) {
  await page.clock.install({ time: NOW });
  await openSeeded(page, records);
}
async function goals(page: Page, records: readonly Seed[], goal: string) {
  await open(page, records);
  await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'Goals' }).click();
  await page.getByRole('button', { name: new RegExp(`^${goal}`) }).click();
}
/** Where its words are drawn, not the box around them. */
const words = (target: Locator) =>
  target.evaluate((e) => {
    const texts = document.createTreeWalker(e, NodeFilter.SHOW_TEXT);
    const boxes: DOMRect[] = [];
    for (let n = texts.nextNode(); n; n = texts.nextNode()) {
      if (!n.textContent!.trim() || n.parentElement!.closest('.sr')) continue;
      const range = document.createRange();
      range.selectNodeContents(n);
      boxes.push(...range.getClientRects());
    }
    return { left: Math.min(...boxes.map((b) => b.left)), right: Math.max(...boxes.map((b) => b.right)), top: Math.min(...boxes.map((b) => b.top)), line: boxes[0]!.height };
  });
const box = async (target: Locator) => {
  const b = (await target.boundingBox())!;
  return { ...b, right: b.x + b.width, middle: b.x + b.width / 2 };
};
/** Within a pixel and a half, for a letter's own side bearing. */
const near = (a: number, b: number, what: string) => expect(Math.abs(a - b), `${what}: ${a} and ${b}`).toBeLessThanOrEqual(1.5);

test("on phone, Add task under a goal's own tasks has its plus under the circles and its words under the names", async ({ page }, info) => {
  test.skip(info.project.name !== 'phone', "the phone's row");
  await goals(page, goalRecords, 'Learn to bake bread');
  await page.getByRole('button', { name: /^(No project|Tasks,)/ }).click();
  const add = page.getByRole('button', { name: /^Add task to/ });
  await settled(page);
  near((await box(add.locator('svg'))).middle, (await box(page.getByRole('checkbox', { name: /^Watch a shaping video/ }))).middle, 'the plus and the circle');
  near((await words(add)).left, (await words(page.getByRole('button', { name: 'Watch a shaping video', exact: true }))).left, 'Add task and the name');
});

test("a paused project's Resume starts at its column's edge, and Undo ends at it", async ({ page }) => {
  await goals(page, goalRecords, 'Learn to bake bread');
  await page.getByRole('button', { name: /^Plant spring bulbs/ }).click();
  const line = page.locator('.changeline:visible');
  await expect(line).toContainText('Oct 23: Paused.');
  await settled(page);
  const column = await box(line);
  expect((await box(page.getByRole('button', { name: 'Resume' }))).x).toBeGreaterThanOrEqual(column.x);
  near((await box(line.getByRole('button', { name: 'Undo' }))).right, column.right, 'Undo and the column');
});

test("an overdue milestone's name is in ink on the timeline, beside its pill", async ({ page }) => {
  await goals(page, goalRecords, 'Learn to bake bread');
  await page.getByRole('button', { name: /^Bake a sourdough loaf/ }).click();
  const row = page.locator('.glabel', { hasText: 'Make a starter' });
  await expect(row.locator('.pill')).toHaveText('Overdue');
  const ink = (name: string) => page.locator('.glabel', { hasText: name }).locator('> span:first-child').evaluate((e) => getComputedStyle(e).color);
  expect(await ink('Make a starter')).toBe(await ink('Project end'));
  // Whole, not cut at the column's edge.
  expect(await row.evaluate((e) => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(0);
});

test("Add practice's sheet keeps its grabber's room, with How often's track no wider than its options and the quiet fills under the label", async ({ page }, info) => {
  await goals(page, practiceRecords, 'Play music');
  await page.getByRole('button', { name: 'Add practice', exact: true }).first().click();
  const form = page.getByRole('form', { name: 'Add practice' });
  await expect(form).toBeVisible();
  await expect(form.getByRole('textbox', { name: 'Name' })).toBeFocused();
  if (info.project.name === 'phone') {
    const sheet = page.getByRole('dialog', { name: 'Add practice' });
    await still(page);
    expect((await box(sheet.locator('.grabber'))).y - (await box(sheet)).y, "the grabber's room").toBeGreaterThanOrEqual(4);
  }
  await settled(page);
  for (const name of ['How often', 'Time']) {
    const track = form.getByRole('radiogroup', { name });
    const last = await box(track.getByRole('radio').last());
    expect((await box(track)).right - last.right, name).toBeLessThanOrEqual(8);
  }
  near((await box(form.getByRole('button', { name: 'Every day' }))).x, (await box(form.locator('.daychips'))).x, 'Every day and the chips');
});

test("planning's practices start at their card's edge, each mark on its name's line, and a practice's popup adds a goal", async ({ page }) => {
  await open(page, [{ type: 'settings', id: 'settings', fields: { plan_cadence: { every: 3, unit: 'months' } } }, ...practiceRecords]);
  await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'Plan', exact: true }).click();
  await page.getByRole('button', { name: /planning the stretch|^Plan (the next|this|the) stretch|^Plan your first stretch|^Start planning/ }).first().click();
  await page.getByRole('button', { name: /^(2\. )?Practices/ }).click();
  const card = page.locator('.pracrows');
  await expect(card).toBeVisible();
  await settled(page);
  const mark = await box(card.locator('.kindmark').first());
  // The card's edge, its hairline and one 16px pad.
  near(mark.x - (await box(card)).x, 17, "the mark's inset");
  const name = await words(card.getByText('Piano practice'));
  expect(mark.y, 'the mark under the first line').toBeLessThan(name.top + name.line);

  await card.getByRole('button', { name: /^Piano practice/ }).click();
  await page.getByRole('button', { name: /^Where, / }).click();
  await page.getByRole('button', { name: 'New goal for Piano practice' }).click();
  await page.getByRole('textbox', { name: 'New goal name' }).fill('Play in a band');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: 'Goal, Play in a band' })).toBeVisible();
});

test('on phone, a paused practice keeps the pencil at the far end, past its Paused pill', async ({ page }, info) => {
  test.skip(info.project.name !== 'phone', "the phone's head");
  await goals(page, practiceRecords, 'Play music');
  await page.getByRole('button', { name: /^Yoga/ }).click();
  const popup = page.getByRole('dialog', { name: 'Yoga' });
  await still(page);
  const head = popup.locator('.taskpophead');
  near((await box(head.locator('.pen svg'))).right, (await box(head)).right, 'the pencil and the head');
  expect((await box(head.locator('.pill'))).x).toBeGreaterThan((await words(head.locator('.taskpopname'))).right);
});

test('at the largest text, a mark stays beside its name, a tick grows with its word and buttons take the width', async ({ page }, info) => {
  test.skip(info.project.name !== 'phone', "the phone's text sizes");
  await open(page, practiceRecords);
  await openBlock(page, page.getByRole('region', { name: "Today's timeline" }).getByRole('button', { name: /^Now, Piano practice/ }), true);
  const popup = page.getByRole('dialog', { name: 'Piano practice' });
  await still(page);
  await textSize(page, 53);
  const done = popup.getByRole('button', { name: 'Did it' });
  const pause = popup.getByRole('button', { name: 'Pause', exact: true });
  expect((await box(done.locator('svg'))).height).toBeGreaterThan(30);
  near((await box(done)).width, (await box(pause)).width, 'Did it and Pause');
  near((await box(done)).width, (await box(popup.locator('.blocksecacts'))).width, 'Did it and its row');
});

test("at the largest text, a place's mark stays beside its name", async ({ page }, info) => {
  test.skip(info.project.name !== 'phone', "the phone's text sizes");
  await goals(page, goalRecords, 'Learn to bake bread');
  await page.getByRole('button', { name: /^Bake a sourdough loaf/ }).click();
  await page.getByRole('button', { name: 'Mark done', exact: true }).click();
  await page.getByRole('button', { name: /^All \d tasks, Choose$/ }).click();
  await textSize(page, 53);
  const place = page.getByRole('listbox', { name: 'Places' }).getByRole('option', { name: /^Plant spring bulbs/ });
  // Both at once, since the sheet is still growing with its words.
  const at = await place.evaluate((e, mark) => {
    const name = document.createRange();
    name.selectNodeContents(e.querySelector('.grow')!);
    const [first] = name.getClientRects();
    const m = e.querySelector(mark)!.getBoundingClientRect();
    return { middle: m.top + m.height / 2, top: first!.top, bottom: first!.bottom, right: m.right, left: first!.left };
  }, '.projmark');
  expect(at.middle, 'the mark under the first line').toBeGreaterThan(at.top);
  expect(at.middle, 'the mark over the second').toBeLessThan(at.bottom);
  expect(at.right).toBeLessThan(at.left);
});
