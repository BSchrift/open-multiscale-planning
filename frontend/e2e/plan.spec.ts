import { expect, test } from './platform';
import type { Locator, Page } from '@playwright/test';
import { arrived, expectTapTarget, openSeeded, textSize } from './seed';
import type { Seed } from './seed';

test.use({ timezoneId: 'America/Chicago' });

// Monday Nov 2, 2026, 2pm. Calendar quarters: this stretch is Oct 1 to Dec 31, the next Jan 1 to Mar 31.
const NOW = new Date('2026-11-02T20:00:00Z');

const records: Seed[] = [
  { type: 'objective', id: 'g1', fields: { title: 'Learn to bake bread', state: 'active' } },
  { type: 'project', id: 'p1', fields: { objective_id: 'g1', title: 'Bake a sourdough loaf', state: 'active', start: '2026-10-01', end: '2027-06-30' } },
  { type: 'milestone', id: 'm1', fields: { project_id: 'p1', title: 'First loaf', due: '2027-01-20' } },
  { type: 'milestone', id: 'm2', fields: { project_id: 'p1', title: 'Share a loaf', due: '2027-05-01' } },
  { type: 'task', id: 't1', fields: { kind: 'project', project_id: 'p1', milestone_id: 'm1', title: 'Shape the dough', estimate_min: 120 } },
  { type: 'task', id: 't2', fields: { kind: 'project', project_id: 'p1', milestone_id: 'm2', title: 'Invite friends', estimate_min: 60 } },
  { type: 'practice', id: 'pr1', fields: { title: 'Stretch', target_min: 15, per: 'day', state: 'active', preferred_times: [420] } },
];
// This stretch has been planned, so planning is for the next one.
const planned: Seed = { type: 'settings', id: 'settings', fields: { plan_stretch: { last_planned: '2026-10-01' } } };

async function openPlan(page: Page, seeds: readonly Seed[] = [...records, planned]) {
  await page.clock.install({ time: NOW });
  await openSeeded(page, seeds);
  // A tab on both layouts: on phone, Plan took Week's place in the tab bar.
  await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'Plan' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Plan' })).toBeVisible();
}

/** Mid-stretch the card has no button: planning early is in More for Plan, as is changing the cadence. */
async function fromMenu(page: Page, name: string) {
  await page.getByRole('button', { name: 'More for Plan' }).click();
  await page.getByRole('menuitem', { name }).click();
}
const planEarly = (page: Page) => fromMenu(page, 'Plan the next stretch early');

const day = (d: string) => Date.parse(`${d}T00:00:00Z`) / 86_400_000;
const finish = (page: Page, phone: boolean) => (phone ? page.locator('.flowdock').getByRole('button', { name: 'Finish' }) : page.getByRole('button', { name: 'Finish', exact: true }));
const main = (page: Page, phone: boolean, name: string) => (phone ? page.locator('.flowbot').getByRole('button', { name }) : page.getByRole('button', { name }));

test("each project's timeline runs the width of the months over it", async ({ page }) => {
  await openPlan(page, [...records, { type: 'milestone', id: 'm3', fields: { project_id: 'p1', title: 'Feed the starter', due: '2026-12-10', stretch: '2026-10-01' } }, planned]);
  const projects = page.getByRole('region', { name: 'Projects in this stretch' });
  await expect(projects.getByRole('button', { name: /^Bake a sourdough loaf, / })).toBeVisible();
  const axis = (await projects.locator('.staxis').boundingBox())!;
  const track = (await projects.locator('.sttrack').first().boundingBox())!;
  expect(track.width).toBeGreaterThan(200);
  expect(Math.abs(track.x - axis.x)).toBeLessThan(2);
  expect(Math.abs(track.width - axis.width)).toBeLessThan(2);
});

test("desktop: Plan is wide, cards side by side take one height, and an aim's week is its own column after the timeline", async ({ page }, info) => {
  test.skip(info.project.name === 'phone', 'Phone puts the week line under the name.');
  const aim: Seed = { type: 'project', id: 'p1', fields: { ...records[1]!.fields, weekly_aim: 240 } };
  await openPlan(page, [...records.filter((r) => r.id !== 'p1'), aim, { type: 'milestone', id: 'm3', fields: { project_id: 'p1', title: 'Feed the starter', due: '2026-12-10', stretch: '2026-10-01' } }, planned]);
  const projects = page.getByRole('region', { name: 'Projects in this stretch' });
  await expect(projects.getByText('0m of 4h this week')).toBeVisible();
  const [stretch, week] = await Promise.all(['This stretch', 'This week'].map(async (name) => (await page.getByRole('region', { name, exact: true }).boundingBox())!));
  expect(week!.y).toBe(stretch!.y);
  expect(week!.height).toBe(stretch!.height);
  // Each card's range sits as far under its title, whatever button is beside them.
  const [range, days] = await Promise.all([/^Oct 1 to Dec 31/, /^Nov 2 to 8/].map(async (text) => (await page.getByText(text).first().boundingBox())!));
  expect(days!.y).toBe(range!.y);
  expect((await projects.boundingBox())!.width).toBeGreaterThan(1000);
  const track = (await projects.locator('.sttrack').first().boundingBox())!;
  const meter = (await projects.locator('.staim').first().boundingBox())!;
  const head = (await projects.locator('.stweekhead').boundingBox())!;
  expect(meter.x).toBeGreaterThan(track.x + track.width);
  expect(Math.abs(meter.x - head.x)).toBeLessThan(2);
  expect(Math.abs(meter.y + meter.height / 2 - (track.y + track.height / 2))).toBeLessThan(24);
});

test("an overdue milestone on a project's timeline has its pill and date, level with its name on phone", async ({ page }, info) => {
  await openPlan(page, [...records, { type: 'milestone', id: 'm3', fields: { project_id: 'p1', title: 'Feed the starter', due: '2026-10-25', stretch: '2026-10-01' } }, planned]);
  await planEarly(page);
  await page.getByRole('button', { name: 'Open project Bake a sourdough loaf' }).click();
  const sheet = page.getByRole('dialog', { name: 'Bake a sourdough loaf' });
  const row = sheet.locator('.gline.late');
  await expect(row.getByText('Overdue')).toBeVisible();
  const due = row.getByText('due Sun Oct 25');
  await expect(due).toBeVisible();
  const [name, date, mark] = await Promise.all([row.getByText('Feed the starter'), due, row.locator('.glabel .msdia')].map(async (l) => (await l.boundingBox())!));
  // Beside its diamond, on every layout.
  expect(Math.abs(mark!.y + mark!.height / 2 - (name!.y + name!.height / 2))).toBeLessThanOrEqual(2);
  if (info.project.name === 'phone') expect(Math.abs(date!.y - name!.y)).toBeLessThanOrEqual(1);
});

test("This week's missed blocks open Today's To schedule, where they wait to be checked in on", async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  // Wednesday: Monday's two blocks of Shape the dough ended with no answer, in a planned week.
  const block = (id: string, start: string, end: string): Seed => ({ type: 'time_block', id, fields: { task_id: 't1', start, end, tz: 'America/Chicago' } });
  await page.clock.install({ time: new Date('2026-11-04T20:00:00Z') });
  await openSeeded(page, [
    ...records,
    planned,
    { type: 'week_plan', id: 'week:2026-11-02', fields: { week_start: '2026-11-02', finished_at: '2026-11-02T14:00:00.000Z' } },
    block('b1', '2026-11-02T15:00:00.000Z', '2026-11-02T16:00:00.000Z'),
    block('b2', '2026-11-02T16:00:00.000Z', '2026-11-02T17:00:00.000Z'),
  ]);
  // On desktop the missed blocks sheet opens by itself on Today; Later puts it away.
  if (!phone) await page.getByRole('dialog', { name: '2 blocks to answer' }).getByRole('button', { name: 'Later' }).click();
  await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'Plan' }).click();
  if (phone) {
    await page.getByRole('button', { name: /^This week, .* 2 blocks to answer\. Today, with To schedule$/ }).click();
    await expect(page.getByRole('dialog', { name: 'To schedule' }).getByText('2 blocks to answer')).toBeVisible();
    return;
  }
  await page.getByRole('region', { name: 'This week' }).getByRole('button', { name: '2 blocks to answer' }).click();
  // Today lands on its To schedule card, where the missed blocks wait, rather than asking again by themselves.
  const card = page.getByRole('region', { name: 'To schedule' });
  await expect(card).toBeFocused();
  await expect(card.getByText('2 blocks to answer')).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await card.getByRole('button', { name: 'Answer' }).click();
  await expect(page.getByRole('dialog', { name: '2 blocks to answer' })).toBeVisible();
});

test('plans the next stretch: a milestone in by name and by dragging, then Finish', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await openPlan(page);
  await expect(page.getByRole('region', { name: 'This stretch', exact: true })).toContainText('Next planning Thu Dec 24');
  await expect(page.getByRole('region', { name: 'Projects in this stretch' })).toContainText('No milestones in this plan.');

  await planEarly(page);
  await expect(page.getByRole('heading', { name: 'Step 1 of 5, Goals. Are these still your goals?' })).toBeFocused();
  if (phone) await expect(page.getByRole('navigation', { name: 'Main' })).toHaveCount(0);
  const steps = page.getByRole('tablist', { name: 'Planning steps' });
  await steps.getByRole('tab', { name: /Projects/ }).click();
  await expect(page.getByRole('heading', { name: 'Step 3 of 5, Projects. What will you reach by Mar 31?' })).toBeFocused();

  // By name, with the pinned Undo.
  const add = page.getByRole('button', { name: 'Add milestone Share a loaf to this plan' });
  if (phone) await expectTapTarget(add);
  await add.click();
  const undo = page.getByRole('button', { name: 'Undo: Added Share a loaf to this plan, by Wed Mar 31.' });
  await expect(undo).toBeVisible();
  await undo.click();
  await expect(add).toHaveAttribute('aria-pressed', 'false');
  await expect(page.getByRole('button', { name: /^Undo:/ })).toHaveCount(0);

  // By dragging its hollow diamond into the band.
  const diamond = page.getByRole('button', { name: 'Milestone: Share a loaf, Sat May 1, not in this plan. Update date' });
  if (phone) await expectTapTarget(diamond);
  const track = page.getByRole('group', { name: /^Bake a sourdough loaf, Oct 1 to Jun 30/ });
  const box = (await track.boundingBox())!;
  const from = (await diamond.boundingBox())!;
  // The axis runs from two weeks before today to a week after the latest end.
  const lo = day('2026-10-19');
  const hi = day('2027-07-07');
  const x = box.x + ((day('2027-02-15') - lo) / (hi - lo)) * box.width;
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(x, from.y + from.height / 2, { steps: 8 });
  await page.mouse.up();
  await expect(page.getByRole('button', { name: /^Undo: Added Share a loaf to this plan, [A-Z][a-z]{2} Feb 1\d\.$/ })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Remove milestone Share a loaf from this plan' })).toHaveAttribute('aria-pressed', 'true');
  await expect(phone ? page.locator('.flowbot').getByRole('button', { name: 'Continue with 2 milestones' }) : page.getByRole('button', { name: 'Continue with 2 milestones' })).toBeVisible();
  await page.screenshot({ path: info.outputPath('projects.png') });

  await steps.getByRole('tab', { name: /Finish/ }).click();
  await expect(page.getByRole('heading', { name: /Ready for Jan 1 to Mar 31$/ })).toBeVisible();
  await expect(page.getByRole('region', { name: 'What changed' })).toContainText('Added Share a loaf to this plan');
  await finish(page, phone).click();
  await expect(page.getByText('Planned Jan 1 to Mar 31.')).toBeVisible();
  // The next stretch is a second band on the projects timeline, each row's name saying what it draws.
  const nextPlan = page.getByRole('region', { name: 'Projects in this stretch' });
  await expect(nextPlan.getByRole('button', { name: /Next stretch: [^.]*Share a loaf/ })).toBeVisible();
  await expect(nextPlan.getByRole('button', { name: /Next stretch: [^.]*First loaf/ })).toBeVisible();
  await page.screenshot({ path: info.outputPath('plan.png') });
  expect(errors).toEqual([]);
});

test('never planned, plans this stretch from today, its end changed, then the next comes as before', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await openPlan(page, records);

  await expect(page.getByRole('region', { name: 'This stretch', exact: true })).toContainText('Nov 2 to Dec 31');
  await page.getByRole('button', { name: 'Plan your first stretch' }).click();
  await expect(page.getByRole('heading', { name: /Are these still your goals\?$/ })).toBeVisible();
  await expect(page.getByText('Your first stretch: Nov 2 to Dec 31')).toBeVisible();
  await page.getByRole('button', { name: 'Change' }).click();
  const dates = page.getByRole('form', { name: 'First stretch dates' });
  await dates.getByLabel('Ends').fill('2027-01-31');
  await dates.getByRole('button', { name: 'Set dates' }).click();
  await expect(page.getByText('Your first stretch: Nov 2 to Jan 31')).toBeVisible();

  const steps = page.getByRole('tablist', { name: 'Planning steps' });
  await steps.getByRole('tab', { name: /Projects/ }).click();
  await expect(page.getByRole('heading', { name: /What will you reach by Jan 31\?$/ })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Remove milestone First loaf from this plan' })).toHaveAttribute('aria-pressed', 'true');
  await steps.getByRole('tab', { name: /Finish/ }).click();
  await expect(page.getByRole('heading', { name: /Ready for Nov 2 to Jan 31$/ })).toBeVisible();
  await finish(page, phone).click();
  await expect(page.getByText('Planned Nov 2 to Jan 31.')).toBeVisible();
  const stretch = page.getByRole('region', { name: 'This stretch', exact: true });
  await expect(stretch).toContainText('Nov 2 to Jan 31');
  await expect(stretch).toContainText('Next planning Sun Jan 24');
  await expect(page.getByRole('region', { name: 'Projects in this stretch' })).toContainText('First loaf');
  expect(errors).toEqual([]);
});

test('types a date for a milestone, changes cadence in place, and resumes planning where it was, with Undo still there', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await openPlan(page);

  await fromMenu(page, 'Change planning cadence');
  const editor = page.getByRole('dialog', { name: 'Planning cadence' });
  await editor.getByRole('radio', { name: 'Every few weeks or months' }).click();
  await editor.getByRole('slider', { name: 'Every' }).fill('6');
  await editor.getByRole('radio', { name: 'weeks', exact: true }).click();
  if (phone) await expectTapTarget(editor.getByRole('radio', { name: 'weeks', exact: true }));
  await expect(editor).toContainText('Next stretch: Jan 1 to Feb 11');
  await editor.getByRole('button', { name: 'Save' }).click();
  await expect(editor).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'This stretch', exact: true })).toContainText(' · Every 6 weeks');
  await expect(page.getByText('Changed planning cadence.')).toBeVisible();

  await planEarly(page);
  const steps = page.getByRole('tablist', { name: 'Planning steps' });
  await main(page, phone, 'Goals look right').click();
  await steps.getByRole('tab', { name: /Projects/ }).click();
  await expect(page.getByRole('heading', { name: /What will you reach by Feb 11\?$/ })).toBeVisible();
  await page.getByRole('button', { name: 'Update date: First loaf, Wed Jan 20' }).click();
  const form = page.getByRole('form', { name: 'Date for First loaf' });
  await form.getByLabel('Date for First loaf').fill('2027-02-01');
  await form.getByRole('button', { name: 'Set date' }).click();
  await expect(form).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Undo: First loaf, Mon Feb 1.' })).toBeVisible();

  await page.getByRole('button', { name: 'Save and exit' }).click();
  await expect(page.getByRole('button', { name: 'Keep planning the stretch' })).toBeVisible();
  // Kept on the device: after a reload too, planning comes back to the same step, with the same Undo.
  await page.waitForTimeout(600);
  await page.reload();
  await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'Plan' }).click();
  await page.getByRole('button', { name: 'Keep planning the stretch' }).click();
  await expect(page.getByRole('heading', { name: /What will you reach by Feb 11\?$/ })).toBeVisible();
  await expect(page.locator('.welcome').getByText('Welcome back. Goals are done. You were on Projects.')).toBeVisible();
  await expect(steps.getByRole('tab', { name: /Goals, done$/ })).toBeVisible();
  await steps.getByRole('tab', { name: /Finish/ }).click();
  const changed = page.getByRole('region', { name: 'What changed' });
  await changed.getByRole('button', { name: 'Undo: First loaf, Mon Feb 1.' }).click();
  await expect(changed).toContainText('You kept everything as it was.');
  await steps.getByRole('tab', { name: /Projects/ }).click();
  await expect(page.getByRole('button', { name: 'Update date: First loaf, Wed Jan 20' })).toBeVisible();
  expect(errors).toEqual([]);
});

test('a goal’s projects are blocks that open a preview over Goals, and the project itself after saving planning', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await openPlan(page);
  await planEarly(page);
  const heading = page.getByRole('heading', { name: 'Step 1 of 5, Goals. Are these still your goals?' });
  await expect(heading).toBeFocused();
  const card = page.getByRole('region', { name: 'Learn to bake bread' });
  const block = card.getByRole('button', { name: 'Open project Bake a sourdough loaf' });
  await expect(block).toContainText('On track');
  // The goal stays the card's heading: larger and heavier than its projects' names, which come before + Project.
  const look = (l: Locator) => l.evaluate((e) => ({ size: parseFloat(getComputedStyle(e).fontSize), weight: Number(getComputedStyle(e).fontWeight) }));
  const goalLook = await look(card.getByRole('heading', { level: 3, name: 'Learn to bake bread' }));
  const projectLook = await look(block.getByText('Bake a sourdough loaf', { exact: true }));
  expect(goalLook.size).toBeGreaterThan(projectLook.size);
  expect(goalLook.weight).toBeGreaterThan(projectLook.weight);
  await page.screenshot({ path: info.outputPath(`goals-step-${info.project.name}.png`) });

  // From the keyboard on desktop, from a tap on phone; either way, closing gives focus back to the block.
  if (phone) {
    await expectTapTarget(block);
    await block.click();
  } else {
    for (let i = 0; i < 10 && !(await block.evaluate((e) => e === document.activeElement)); i++) await page.keyboard.press('Tab');
    await expect(block).toBeFocused();
    await page.keyboard.press('Enter');
  }
  const sheet = page.getByRole('dialog', { name: 'Bake a sourdough loaf' });
  await expect(sheet.getByText('Goal: Learn to bake bread. Runs Oct 1 to Jun 30.')).toBeVisible();
  await expect(sheet.getByRole('img', { name: /Milestone First loaf, due Wed Jan 20/ })).toBeVisible();
  const close = sheet.getByRole('button', { name: 'Close', exact: true });
  const open = sheet.getByRole('button', { name: 'Open project in Goals' });
  if (phone) await Promise.all([expectTapTarget(close), expectTapTarget(open)]);
  await expect(open).toBeInViewport();
  await page.screenshot({ path: info.outputPath(`project-preview-${info.project.name}.png`) });
  if (phone) await close.click();
  else await page.keyboard.press('Escape');
  await expect(sheet).toHaveCount(0);
  await expect(block).toBeFocused();
  await expect(heading).toBeVisible();

  await block.click();
  await open.click();
  await expect(page.getByRole('heading', { level: 1, name: 'Bake a sourdough loaf' })).toBeVisible();
  await expect(page.getByText('Saved your planning.', { exact: true })).toBeVisible();
  // The Plan tab keeps its page as it was left.
  await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'Plan' }).click();
  await page.getByRole('button', { name: 'Keep planning the stretch' }).click();
  await expect(page.locator('.welcome').getByText('Welcome back. You were on Goals.')).toBeVisible();
  await expect(heading).toBeFocused();
  expect(errors).toEqual([]);
});

test('Goals asks for some when there are none, and the Inbox lists a big one whole, with Process over an inert flow', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const inbox: Seed[] = Array.from({ length: 214 }, (_, i) => ({ type: 'task', id: `i${i}`, fields: { kind: 'inbox', title: `Inbox item ${i + 1}` } }));
  await openPlan(page, [planned, ...inbox]);
  await planEarly(page);
  await expect(page.getByRole('heading', { name: 'Step 1 of 5, Goals. What are your goals?' })).toBeVisible();
  await expect(page.getByRole('textbox', { name: 'Goal name' })).toBeVisible();
  const steps = page.getByRole('tablist', { name: 'Planning steps' });
  await expect(steps.getByRole('tab', { name: /Inbox, 214 items$/ })).toBeVisible();
  await main(page, phone, 'Continue without goals').click();
  await steps.getByRole('tab', { name: /Inbox/ }).click();
  await expect(page.getByText('214 items. If one needs a new project, practice or goal, make it from its card.')).toBeVisible();
  await expect(page.getByText('Inbox item 214', { exact: true })).toBeAttached();
  await main(page, phone, 'Process 214 items').click();
  const cards = page.getByRole('dialog', { name: 'Process Inbox' });
  await expect(cards).toBeVisible();
  // Behind Process the flow is inert, so a screen reader stays on the cards.
  await expect(page.locator('[inert] .planflow, .planflow[inert]')).toHaveCount(1);
  if (phone) await cards.getByRole('button', { name: 'Where it goes: Search projects or One offs', exact: true }).click();
  await page.getByRole('combobox', { name: 'Where it goes' }).fill('One offs');
  await page.keyboard.press('Enter');
  await cards.getByRole('button', { name: 'Add to One offs', exact: true }).click();
  await expect(page.locator('.toast')).toContainText(/Added Inbox item \d+ to One offs\./);
  // Esc leaves Add to, then closes Process.
  await (phone ? cards.getByRole('button', { name: 'Back to planning' }).click() : page.keyboard.press('Escape').then(() => page.keyboard.press('Escape')));
  await expect(page.getByText('1 sorted. 213 to sort in Inbox.')).toBeFocused();
  await expect(steps.getByRole('tab', { name: /Inbox, 213 items$/ })).toBeVisible();
  expect(errors).toEqual([]);
});

test('an empty Inbox says so, and goes on to Finish', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  await openPlan(page);
  await planEarly(page);
  const steps = page.getByRole('tablist', { name: 'Planning steps' });
  await steps.getByRole('tab', { name: /Inbox/ }).click();
  await expect(page.locator('.inboxclear.inline')).toHaveText('Inbox clear');
  await expect(page.getByRole('button', { name: /^Process/ })).toHaveCount(0);
  await main(page, phone, 'Continue to Finish').click();
  await expect(page.getByRole('heading', { name: /Ready for Jan 1 to Mar 31$/ })).toBeFocused();
});

test('Add makes a goal from any step, Esc gives focus back to it, and Undo takes it back', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  await openPlan(page);
  await planEarly(page);
  const steps = page.getByRole('tablist', { name: 'Planning steps' });
  await steps.getByRole('tab', { name: /Practices/ }).click();
  const add = page.getByRole('button', phone ? { name: 'Add a goal, practice, project or Inbox task' } : { name: 'Add', exact: true });
  if (phone) await expectTapTarget(add);
  await add.click();
  const menu = page.getByRole('dialog', { name: 'Add' });
  await expect(menu.getByRole('button').first()).toHaveText('Practice');
  if (phone) await expectTapTarget(menu.getByRole('button', { name: 'Goal' }));
  await page.keyboard.press('Escape');
  await expect(add).toBeFocused();
  await add.click();
  await menu.getByRole('button', { name: 'Goal' }).click();
  await page.getByRole('textbox', { name: 'Goal name' }).fill('Keep fit');
  await page.getByRole('form', { name: 'Add goal' }).getByRole('button', { name: 'Add goal' }).click();
  await expect(add).toBeFocused();
  await page.getByRole('button', { name: 'Undo: Added goal Keep fit.' }).click();
  await steps.getByRole('tab', { name: /Goals/ }).click();
  await expect(page.getByRole('region', { name: 'Learn to bake bread' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Keep fit' })).toHaveCount(0);
});

test('Add opens over the pinned Does it fit line, so every kind can be picked where it is drawn', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  await openPlan(page);
  await planEarly(page);
  await expect(page.getByRole('region', { name: 'Does it fit?' })).toBeVisible();
  await page.getByRole('button', phone ? { name: 'Add a goal, practice, project or Inbox task' } : { name: 'Add', exact: true }).click();
  const kinds = page.getByRole('dialog', { name: 'Add' }).locator('.addmenu').getByRole('button');
  await expect(kinds).toHaveText(['Goal', 'Task to Inbox', 'Project', 'Practice']);
  await arrived(kinds.first());
  // What's drawn at each button's centre is that button, not the pinned line over it, so a click there picks it.
  for (const kind of await kinds.all()) {
    const hit = await kind.evaluate((el) => {
      const box = el.getBoundingClientRect();
      const top = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
      return el.contains(top) ? 'itself' : (top?.closest('[class]')?.className ?? 'nothing');
    });
    expect(hit, `what's drawn over ${await kind.textContent()}`).toBe('itself');
  }
});

test("phone: a one off's date and name in Projects are whole tap targets, and the name opens the task's popup", async ({ page }, info) => {
  test.skip(info.project.name !== 'phone', 'Tap targets are a phone matter');
  const card: Seed = { type: 'task', id: 'o1', fields: { kind: 'one_off', title: 'Renew the library card', estimate_min: 30, schedule: { type: 'once', from: '2027-01-05' } } };
  await openPlan(page, [...records, planned, card]);
  await planEarly(page);
  await page.getByRole('tablist', { name: 'Planning steps' }).getByRole('tab', { name: /Projects/ }).click();
  await expectTapTarget(page.getByRole('button', { name: 'Update date for Renew the library card, Jan 5' }));
  const name = page.getByRole('button', { name: 'Renew the library card', exact: true });
  await expectTapTarget(name);
  await name.scrollIntoViewIfNeeded();
  await page.screenshot({ path: info.outputPath('one-off-name-phone.png') });
  await name.click();
  await expect(page.getByRole('dialog', { name: 'Renew the library card' }).getByRole('button', { name: 'Delete task' })).toBeVisible();
});

test('a project past its end has Extend, Drop project and Mark project done inside its card, and a milestone going out of the plan keeps its place and focus', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  const ended: Seed[] = [
    { type: 'project', id: 'p2', fields: { objective_id: 'g1', title: 'Train for the race', state: 'active', start: '2026-09-01', end: '2026-10-20' } },
    { type: 'task', id: 't3', fields: { kind: 'project', project_id: 'p2', milestone_id: null, title: 'Run three times a week', estimate_min: 180 } },
  ];
  await openPlan(page, [...records, planned, ...ended]);
  await planEarly(page);
  await page.getByRole('tablist', { name: 'Planning steps' }).getByRole('tab', { name: /Projects/ }).click();
  const overdue = page.getByRole('region', { name: 'Overdue (1)' });
  const card = (await overdue.locator('.card').boundingBox())!;
  for (const name of ['Extend to Mar 31: Train for the race', 'Drop project: Train for the race', 'Mark project done: Train for the race']) {
    const button = overdue.getByRole('button', { name });
    if (phone) await expectTapTarget(button);
    const box = (await button.boundingBox())!;
    expect(box.x >= card.x && box.x + box.width <= card.x + card.width, `${name} sits inside its card`).toBe(true);
  }
  if (phone) {
    // Extend has a row to itself and Drop project and Mark project done share the next, so the red Drop project never has a row alone.
    const [extend, drop, end] = await Promise.all(
      ['Extend to Mar 31: Train for the race', 'Drop project: Train for the race', 'Mark project done: Train for the race'].map(async (name) => (await overdue.getByRole('button', { name }).boundingBox())!),
    );
    expect(drop!.y).toBe(end!.y);
    expect(drop!.y).toBeGreaterThanOrEqual(extend!.y + extend!.height);
  }

  // Out of the plan, First loaf's date is cleared, but its row stays put, so focus stays on the toggle pressed.
  const line = page.getByRole('region', { name: 'Projects in this plan' }).locator('[aria-pressed]');
  await expect(line).toHaveText(['First loaf', 'Share a loaf', 'Project end']);
  await page.getByRole('button', { name: 'Remove milestone First loaf from this plan' }).focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: 'Add milestone First loaf to this plan' })).toBeFocused();
  await expect(line).toHaveText(['First loaf', 'Share a loaf', 'Project end']);
});

test('phone: at the accessibility text sizes, Does it fit fits across and scrolls away with the step rather than stay pinned', async ({ page }, info) => {
  test.skip(info.project.name !== 'phone', "the phone's layout");
  // Two hours of the project marked done last week, for a pace to draw against.
  const pace: Seed[] = [
    { type: 'time_block', id: 'b1', fields: { task_id: 't1', start: '2026-10-27T15:00:00Z', end: '2026-10-27T17:00:00Z', tz: 'America/Chicago' } },
    { type: 'block_outcome', id: 'outcome:b1', fields: { result: 'done', answered_at: '2026-10-27T17:00:00Z' } },
  ];
  await openPlan(page, [...records, planned, ...pace]);
  await planEarly(page);
  const steps = page.getByRole('tablist', { name: 'Planning steps' });
  const fit = page.getByRole('region', { name: 'Does it fit?' });
  const across = () => fit.evaluate((el) => [el, ...el.querySelectorAll('*')].every((e) => e.getBoundingClientRect().right <= innerWidth + 0.5));
  for (const body of [28, 53]) {
    await textSize(page, body);
    await steps.getByRole('tab', { name: /Projects/ }).click();
    await expect(fit).toContainText('Your pace');
    expect(await across(), `Projects at ${body}pt`).toBe(true);
    // Pinned, it would leave the step too little room; scrolled to the step's end, it has gone up with the rest. At these
    // sizes the whole flow scrolls, bars and all (shell.css).
    await page.locator('.flowpane').evaluate((e) => e.scrollTo(0, e.scrollHeight));
    await expect(fit).not.toBeInViewport();
    await steps.getByRole('tab', { name: /Finish/ }).click();
    await expect(fit).toContainText('a week of project time marked done');
    expect(await across(), `Finish at ${body}pt`).toBe(true);
  }
});
