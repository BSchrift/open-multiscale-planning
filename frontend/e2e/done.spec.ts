import { expect, test } from './platform';
import type { Locator, Page } from '@playwright/test';
import { expectTapTarget, openSeeded, pane } from './seed';
import type { Seed } from './seed';
import { answerLater, openStrip } from './today';

// Done: a day's list of what was finished and the time worked, reached from Today's line, Week's day headings, the
// sidebar on desktop and More on phone.

test.use({ timezoneId: 'America/Chicago' });

const NOW = new Date('2026-11-12T23:40:00Z'); // Thursday 5:40pm in Chicago.
const at = (day: number, time: string) => {
  const [h, m] = time.split(':').map(Number);
  // Chicago is six hours behind UTC in November.
  return new Date(Date.UTC(2026, 10, day, h! + 6, m ?? 0)).toISOString().replace('.000Z', 'Z');
};
const THU = 12;
const WED = 11;

const block = (id: string, owner: Record<string, string>, day: number, from: string, to: string): Seed => ({
  type: 'time_block',
  id,
  fields: { ...owner, start: at(day, from), end: at(day, to), tz: 'America/Chicago' },
});
const answer = (id: string, result: string, extra: Record<string, unknown> = {}): Seed => ({
  type: 'block_outcome',
  id: `outcome:${id}`,
  fields: { result, answered_at: at(THU, '17:00'), ...extra },
});
const task = (id: string, title: string, fields: Record<string, unknown>): Seed => ({ type: 'task', id, fields: { title, ...fields } });

// The mockups' sample day, and a Wednesday before it.
const records: Seed[] = [
  { type: 'week_plan', id: 'week:2026-11-09', fields: { week_start: '2026-11-09', finished_at: at(9, '08:00') } },
  { type: 'project', id: 'p1', fields: { title: 'Write the report', state: 'active', start: '2026-10-01', end: '2026-12-31' } },
  { type: 'project', id: 'p2', fields: { title: 'Website refresh', state: 'active', start: '2026-10-01', end: '2026-12-31' } },
  { type: 'milestone', id: 'm1', fields: { project_id: 'p1', title: 'Draft chapters' } },
  { type: 'practice', id: 'pr', fields: { title: 'Piano practice', target_min: 30, per: 'day', state: 'active' } },
  block('piano', { practice_id: 'pr' }, THU, '08:30', '09:00'),
  answer('piano', 'done', { logged_min: 30 }),
  task('summary', 'Draft the summary', { kind: 'project', project_id: 'p1', milestone_id: 'm1', done_at: at(THU, '10:30') }),
  block('b-summary', { task_id: 'summary' }, THU, '09:00', '10:30'),
  answer('b-summary', 'done'),
  task('outline', 'Outline chapter 3', { kind: 'project', project_id: 'p1', estimate_min: 240, remaining_min: 60 }),
  block('b-outline', { task_id: 'outline' }, THU, '11:00', '12:30'),
  answer('b-outline', 'partly', { remaining_min: 60 }),
  task('water', 'Pay the water bill', { kind: 'one_off', done_at: at(THU, '13:30') }),
  { type: 'task_completion', id: 'c-water', fields: { task_id: 'water', done_at: at(THU, '13:30') } },
  block('b-water', { task_id: 'water' }, THU, '13:00', '13:30'),
  answer('b-water', 'done'),
  task('plan', 'Plan next week', { kind: 'planning', done_at: at(THU, '14:30') }),
  block('b-plan', { task_id: 'plan' }, THU, '14:00', '14:30'),
  answer('b-plan', 'done'),
  task('login', 'Fix the login redirect', { kind: 'project', project_id: 'p2', estimate_min: 60 }),
  block('b-login', { task_id: 'login' }, THU, '15:30', '16:30'),
  task('plants', 'Water the plants', { kind: 'one_off', schedule: { type: 'recurring', every: 1, unit: 'week', anchor: '2026-10-08' }, next_due: '2026-11-19' }),
  { type: 'task_completion', id: 'c-plants', fields: { task_id: 'plants', done_at: at(THU, '16:52') } },
  task('safari', 'Fix the date picker on Safari', { kind: 'project', project_id: 'p2', done_at: at(WED, '11:30') }),
  block('b-safari', { task_id: 'safari' }, WED, '10:00', '11:30'),
  answer('b-safari', 'done'),
];

async function open(page: Page) {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.clock.install({ time: NOW });
  await openSeeded(page, records);
  // Today asks about the block that ended unanswered; it can wait for Done. On phone it asks on the block itself.
  await answerLater(page);
  return errors;
}

const done = (page: Page) => pane(page, 'Done');
const group = (page: Page, name: string) => done(page).getByRole('region', { name });
/** Where the first line of an element's words sits: its baseline, whatever its size. */
const baseline = (el: Locator) =>
  el.evaluate((e) => {
    const text = document.createTreeWalker(e, NodeFilter.SHOW_TEXT).nextNode()!;
    const words = document.createRange();
    words.selectNodeContents(text);
    const pen = document.createElement('canvas').getContext('2d')!;
    pen.font = getComputedStyle(text.parentElement!).font;
    return words.getClientRects()[0]!.top + pen.measureText('x').fontBoundingBoxAscent;
  });

test('from Today’s line to Done, where a block waiting for an answer is answered Done, moves into the list, and Undo takes it back', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  const errors = await open(page);

  const line = page.getByRole('button', { name: '4 done, 4 hours 30 minutes worked today' });
  await expect(line).toHaveText('4 done · 4h 30m worked');
  if (phone) await expectTapTarget(line);
  await line.click();

  await expect(done(page).getByText('Thursday Nov 12')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Back to Today' })).toBeVisible();
  await expect(done(page).getByRole('region', { name: 'Totals' })).toContainText('4 done · 4h 30m worked');
  await expect(group(page, 'Done').getByRole('listitem')).toHaveText([/^10:30amDraft the summary/, /^10:30amDraft chapters/, /^1:30pmPay the water bill/, /^4:52pmWater the plants/]);
  await expect(group(page, 'Time worked').getByRole('listitem')).toHaveText([/^8:30amPiano practice/, /^11amOutline chapter 3.*1h 30m.*1h.* left$/, /^2pmPlan next week/]);

  const mark = done(page).getByRole('button', { name: 'Answer: Fix the login redirect' });
  // It comes first, above the totals.
  await expect(done(page).getByRole('region').first()).toHaveAccessibleName('To answer');
  if (phone) {
    await expectTapTarget(mark);
    await expectTapTarget(done(page).getByRole('button', { name: 'Previous day' }));
    await expectTapTarget(done(page).getByRole('button', { name: 'Next day' }));
  }
  // The answer sits on the line of the name it answers.
  expect(Math.abs((await baseline(mark)) - (await baseline(group(page, 'To answer').locator('.donename'))))).toBeLessThanOrEqual(1);
  await mark.click();
  const sheet = page.getByRole('dialog', { name: '1 block to answer' });
  await sheet.getByRole('button', { name: 'Done: Fix the login redirect', exact: true }).click();
  await expect(page.getByText('Answered Fix the login redirect with Done.')).toBeVisible();
  await expect(sheet).toHaveCount(0);
  await expect(group(page, 'To answer')).toHaveCount(0);
  await expect(group(page, 'Done').getByRole('listitem').last()).toHaveText(/^4:52pmWater the plants/);
  await expect(group(page, 'Done').getByRole('listitem').filter({ hasText: 'Fix the login redirect' })).toHaveText(/^4:30pmFix the login redirectWebsite refresh3:30pm to 4:30pm1h/);
  await expect(done(page).getByRole('region', { name: 'Totals' })).toContainText('5 done · 5h 30m worked');

  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(mark).toBeVisible();
  await expect(done(page).getByRole('region', { name: 'Totals' })).toContainText('4 done · 4h 30m worked');

  // A day back, and Today comes back.
  await done(page).getByRole('button', { name: 'Previous day' }).click();
  await expect(done(page).getByText('Wednesday Nov 11')).toBeVisible();
  await expect(group(page, 'Done').getByRole('listitem')).toHaveText([/^11:30amFix the date picker on SafariWebsite refresh10am to 11:30am1h 30m/]);
  const today = done(page).getByRole('button', { name: 'Today', exact: true });
  if (phone) await expectTapTarget(today);
  await today.click();
  await expect(done(page).getByText('Thursday Nov 12')).toBeVisible();
  await expect(done(page).getByRole('button', { name: 'Next day' })).toBeDisabled();
  expect(errors).toEqual([]);
});

test('Week’s day headings, or on phone the days gone by on Today, open Done on that day, and Done has its place in the navigation', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  const errors = await open(page);
  const nav = page.getByRole('navigation', { name: 'Main' });

  if (phone) {
    // Today draws the week on phone: a day gone by, chosen on the strip, opens Done on that day from the row above it,
    // and a later day has none. Today's own is the evening's Done line.
    await (await openStrip(page)).getByRole('button', { name: /^Fri Nov 13/ }).tap();
    await expect(page.getByRole('heading', { name: 'Tomorrow', level: 1 })).toBeVisible();
    await expect(page.getByRole('button', { name: / on Fri Nov 13$/ })).toHaveCount(0);
    // The strip, opened again if the day scrolled it away.
    await (await openStrip(page)).getByRole('button', { name: /^Wed Nov 11/ }).tap();
    const row = page.getByRole('button', { name: '1 done, 1 hour 30 minutes worked on Wed Nov 11' });
    await expect(row).toHaveText('1 done · 1h 30m worked');
    await expectTapTarget(row);
    await row.click();
  } else {
    await nav.getByRole('button', { name: 'Week' }).click();
    await expect(page.getByRole('button', { name: /^Fri Nov 13: / })).toHaveCount(0);
    const heading = page.getByRole('button', { name: 'Wed Nov 11: 1 done, 1 hour 30 minutes worked' });
    // Its words are inside it, and the hours beside the days start where the days do.
    const [head, words] = await Promise.all([heading.boundingBox(), heading.locator('.dnlink').boundingBox()]);
    expect(words!.y + words!.height).toBeLessThanOrEqual(head!.y + head!.height + 0.5);
    const tops = await page.locator('.hours, .colbody').evaluateAll((els) => els.map((el) => Math.round(el.getBoundingClientRect().top)));
    expect(new Set(tops).size).toBe(1);
    // Today's figure stands on its month's line, and its disc leaves the line under it level with the other days'.
    const figure = page.locator('.colhead .todayfig');
    expect(Math.abs((await baseline(figure)) - (await baseline(figure.locator('..'))))).toBeLessThanOrEqual(0.5);
    const lines = await Promise.all((await page.locator('.dnlink').all()).map(baseline));
    expect(lines.length).toBeGreaterThan(1);
    expect(Math.max(...lines) - Math.min(...lines)).toBeLessThanOrEqual(0.5);
    await heading.click();
  }
  await expect(done(page).getByText('Wednesday Nov 11')).toBeVisible();
  await expect(page.getByRole('button', { name: phone ? 'Back to Today' : 'Back to Week' })).toBeVisible();

  if (phone) {
    // Done lives under More, so More, chosen again, goes back to its list.
    await nav.getByRole('button', { name: 'More' }).click();
    const row = page.getByRole('button', { name: /^Done/ });
    await expect(row).toContainText('4 done · 4h 30m worked');
    await row.click();
    await expect(page.getByRole('button', { name: 'Back to More' })).toBeVisible();
  } else {
    const side = nav.getByRole('button', { name: 'Done' });
    await side.click();
    await expect(side).toHaveAttribute('aria-current', 'page');
  }
  await expect(done(page).getByText('Thursday Nov 12')).toBeVisible();
  expect(errors).toEqual([]);
});

test('Add something you did writes a finished one off to the day shown, with the time it took, from the keyboard, with Undo', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  const errors = await open(page);
  await page.getByRole('button', { name: '4 done, 4 hours 30 minutes worked today' }).click();
  const add = done(page).getByRole('button', { name: 'Add something you did' });
  const field = done(page).getByRole('textbox', { name: 'What you did' });
  const finished = group(page, 'Done').getByRole('listitem');
  const totals = done(page).getByRole('region', { name: 'Totals' });

  // A day gone by, with the time it took: it ends that day, after a block that long.
  await done(page).getByRole('button', { name: 'Previous day' }).click();
  await expect(done(page).getByText('Wednesday Nov 11')).toBeVisible();
  if (phone) await expectTapTarget(add);
  await add.click();
  await expect(field).toBeFocused();
  await field.fill('Fixed the garden gate');
  const slider = done(page).getByRole('slider', { name: 'Time it took' });
  await slider.focus();
  for (let i = 0; i < 6; i++) await slider.press('ArrowRight');
  await expect(slider).toHaveAttribute('aria-valuetext', '30m');
  if (phone) await expectTapTarget(done(page).getByRole('button', { name: 'Add', exact: true }));
  await field.press('Enter');
  await expect(page.getByText('Added Fixed the garden gate to Done on Wednesday Nov 11.')).toBeVisible();
  await expect(finished).toHaveText([/^11:30amFix the date picker on Safari/, /^11:59pmFixed the garden gateOne off11:29pm to 11:59pm30m/]);
  await expect(totals).toContainText('2 done · 2h worked');
  await expect(field).toHaveCount(0);
  await expect(add).toBeFocused();
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(finished).toHaveText([/^11:30amFix the date picker on Safari/]);
  await expect(totals).toContainText('1 done · 1h 30m worked');

  // Today: Esc puts the line away with nothing added, and Enter adds it now, last in the list.
  await done(page).getByRole('button', { name: 'Today', exact: true }).click();
  // The day's line is drawn afresh once today's list has loaded, so Add waits for today's heading.
  await expect(done(page).getByText('Thursday Nov 12')).toBeVisible();
  await add.click();
  await field.fill('Booked the dentist');
  await field.press('Escape');
  await expect(field).toHaveCount(0);
  await expect(add).toBeFocused();
  await expect(finished).toHaveCount(4);
  await add.click();
  await field.fill('Called the plumber');
  await field.press('Enter');
  await expect(page.getByText('Added Called the plumber to Done on Thursday Nov 12.')).toBeVisible();
  await expect(finished.last()).toHaveText(/^5:40pmCalled the plumberOne off$/);
  await expect(totals).toContainText('5 done · 4h 30m worked');
  expect(errors).toEqual([]);
});
