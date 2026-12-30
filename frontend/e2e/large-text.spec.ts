// The phone's chrome at the accessibility text sizes, 28pt body text and the largest, 53pt: the days of Today's week
// strip and the tab bar's buttons keep their words inside themselves, rather than over each other, and keep their targets.
// Capture's list of the tasks you have shows a whole row, between the name and Save; its Time row fits the sheet at every
// text size; its pinned heading takes two lines at most; and with the keyboard up at the largest, its sheet ends where
// the keyboard begins. At the largest, weekly and stretch planning scroll whole, bars and all, so each step keeps most of the screen, as does Process, its card first;
// Pick's project names stay put rather than spill over the tasks under them, and its time popover's week pills wrap
// inside it, above Save; and the task popup's bottom bar wraps
// rather than overlap. A one off's Repeats wraps in its field, whole. A size changed with Today open, as from Control Center, applies at once, so the day row
// grows with its words. The day's menu at 200% text fits the screen, each item's words inside it. In Settings, a reminder
// slider's value stays inside its card.

import { expect, test } from './platform';
import type { Locator, Page } from '@playwright/test';
import { deleteQuestion, expectTapTarget, openCurrentPlan, openInGoal, openProjectPopup, openSeeded, pane, planStretch, sendTo, settled, startPlanningOnToday, textSize } from './seed';
import type { Seed } from './seed';
import { NOW, SAMPLE } from './pick-sample';
import { openBlock, openStrip, todayRead } from './today';

test.use({ timezoneId: 'America/Chicago' });
test.beforeEach(({}, info) => test.skip(info.project.name !== 'phone', "the phone's layout"));

// Days of Monday, Nov 2, 2026's week, in Chicago, six hours behind UTC.
const at = (day: number, time: string) => {
  const [h, m] = time.split(':').map(Number);
  return new Date(Date.UTC(2026, 10, day, h! + 6, m ?? 0)).toISOString().replace('.000Z', 'Z');
};
const block = (id: string, day: number, from: string, to: string, extra: Record<string, unknown> = {}): Seed => ({
  type: 'time_block',
  id,
  fields: { task_id: 't', start: at(day, from), end: at(day, to), tz: 'America/Chicago', ...extra },
});
// Hours and minutes planned every day, the most a day of the strip says under its shape.
const week: Seed[] = [
  { type: 'week_plan', id: 'week:2026-11-02', fields: { week_start: '2026-11-02', finished_at: at(2, '08:00') } },
  { type: 'project', id: 'p', fields: { title: 'The book', state: 'active', start: '2026-10-01', end: '2026-12-31' } },
  { type: 'task', id: 't', fields: { kind: 'project', project_id: 'p', title: 'Write chapter two', estimate_min: 3000 } },
  block('b2', 2, '13:30', '16:45', { started_at: at(2, '13:30') }),
  block('b3', 3, '09:00', '12:30'),
  block('b4', 4, '09:00', '11:45'),
  block('b5', 5, '13:00', '14:15'),
  block('b6', 6, '09:00', '10:30'),
  block('b7', 7, '10:00', '12:45'),
  block('b8', 8, '10:00', '11:30'),
];

async function open(page: Page, extra: readonly Seed[] = []) {
  await page.clock.install({ time: new Date(at(2, '14:10')) });
  await openSeeded(page, [...week, ...extra]);
  await todayRead(page, true);
}

/** The words drawn outside the control they belong to, measured as they're drawn, line by line. */
const spills = (controls: Locator) =>
  controls.evaluateAll((els) =>
    els.flatMap((el) => {
      const box = el.getBoundingClientRect();
      const out: string[] = [];
      const texts = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      for (let n = texts.nextNode(); n; n = texts.nextNode()) {
        const words = document.createRange();
        words.selectNodeContents(n);
        const outside = [...words.getClientRects()].some((r) => r.width > 0 && (r.left < box.left - 0.5 || r.right > box.right + 0.5 || r.top < box.top - 0.5 || r.bottom > box.bottom + 0.5));
        if (outside) out.push(`${el.getAttribute('aria-label') ?? el.textContent}: ${n.textContent}`);
      }
      return out;
    }),
  );

for (const width of [390, 375]) {
  test(`at ${width}pt wide, each day of Today's week strip keeps its hours planned inside it at the accessibility text sizes`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    // Thursday has a task on its list and a session waiting for a time too, so its column holds all a day can.
    await open(page, [
      { type: 'task', id: 'passport', fields: { kind: 'one_off', title: 'Renew the passport', estimate_min: 30, schedule: { type: 'once', from: '2026-11-05', to: '2026-11-05' }, next_due: '2026-11-05' } },
      { type: 'practice', id: 'piano', fields: { title: 'Piano practice', target_min: 30, per: 'day', days: [3], state: 'active' } },
    ]);
    for (const body of [28, 53]) {
      await textSize(page, body);
      // Today opens at the current time with the strip folded into its slim bar, so it's opened at each size.
      const days = (await openStrip(page)).getByRole('button');
      await expect(days).toHaveCount(7);
      // Every day says its hours planned in full, to a screen reader too.
      await expect(days.first()).toHaveText(/3h 15m$/);
      await expect(days.first()).toHaveAccessibleName(/3h 15m planned/);
      expect(await spills(days), `at ${body}pt`).toEqual([]);
      for (const day of await days.all()) await expectTapTarget(day);
      // Thursday's task and its clock are beside each other, and every day's shape keeps its room.
      await expect(days.nth(3).locator('.wmarks svg')).toHaveCount(2);
      for (const shape of await days.locator('.wshape').all()) expect((await shape.boundingBox())!.height, `at ${body}pt`).toBeGreaterThanOrEqual(20);
      // The week's name and dates stay on a line between the arrows, and its figures under the days, so it's still a strip.
      const head = page.locator('.sfwktitle > span');
      const tops = await head.evaluateAll((all) => all.map((e) => Math.round(e.getBoundingClientRect().bottom)));
      expect(new Set(tops).size, `at ${body}pt`).toBe(1);
      expect((await page.locator('.sfsum').boundingBox())!.height, `at ${body}pt`).toBeLessThanOrEqual(48);
    }
  });

  test(`at ${width}pt wide, a text size changed with Today open, as from Control Center, keeps the day row's words inside it and nothing wider than the screen`, async ({ page }, info) => {
    await page.setViewportSize({ width, height: 844 });
    await open(page);
    const slim = page.locator('.sfslim');
    for (const body of [23, 53]) {
      // Control Center changes the size with the app in front, so the page is never hidden and shown again.
      await page.addStyleTag({ content: `[data-layout='phone'] { --pt: calc(${body}px / 17) !important; }` });
      // Into the day, the strip folds into its day row.
      await page.evaluate(() => document.querySelector('.pane:not([hidden])')!.scrollBy(0, 600));
      await expect(slim).toHaveCSS('opacity', '1');
      // The layout answers the new size a frame or two later, once the app has seen it.
      await expect.poll(() => spills(slim), { message: `at ${body}pt` }).toEqual([]);
      const sideways = await page.evaluate(() => [document.documentElement.scrollWidth - innerWidth, ...[...document.querySelectorAll('.pane')].map((p) => p.scrollWidth - p.clientWidth)]);
      expect(sideways.every((d) => d <= 0), `sideways scroll at ${body}pt: ${sideways}`).toBe(true);
      await page.screenshot({ path: info.outputPath(`day-row-${width}-${body}.png`) });
    }
  });

  test(`at ${width}pt wide, each of the tab bar's buttons keeps its name inside it at the accessibility text sizes`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await open(page);
    const tabs = page.getByRole('navigation', { name: 'Main' }).getByRole('button');
    await expect(tabs).toHaveText(['Today', 'Plan', 'Inbox', 'One offs', 'More']);
    for (const body of [28, 53]) {
      await textSize(page, body);
      expect(await spills(tabs), `at ${body}pt`).toEqual([]);
      for (const tab of await tabs.all()) await expectTapTarget(tab);
    }
  });

  test(`at ${width}pt wide, Capture's list of the tasks you have shows a whole match, keeps its rows' words inside them and Save in reach at the accessibility text sizes`, async ({ page }, info) => {
    await page.setViewportSize({ width, height: 844 });
    await page.clock.install({ time: new Date(at(2, '14:10')) });
    await openSeeded(page, [...week, ...[1, 2, 3].map((n): Seed => ({ type: 'task', fields: { kind: 'inbox', title: `Chapter ${n} notes` } }))]);
    await todayRead(page, true);
    for (const body of [28, 53]) {
      await textSize(page, body);
      await page.getByRole('button', { name: 'Capture a task' }).click();
      const sheet = page.getByRole('dialog', { name: 'Capture' });
      await sheet.getByRole('combobox', { name: 'Capture to Inbox' }).pressSequentially('chapter');
      const list = sheet.getByRole('listbox', { name: 'A new task or one you have' });
      const rows = list.getByRole('option');
      await expect(rows).toHaveCount(5);
      // Scrolled to, as a finger would, the first match fits inside the list whole.
      const first = rows.nth(1);
      await first.scrollIntoViewIfNeeded();
      const [row, box] = [(await first.boundingBox())!, (await list.boundingBox())!];
      expect(row.y, `at ${body}pt`).toBeGreaterThanOrEqual(box.y - 0.5);
      expect(row.y + row.height, `at ${body}pt`).toBeLessThanOrEqual(box.y + box.height + 0.5);
      expect(await spills(rows), `at ${body}pt`).toEqual([]);
      // The list sits between the name and Save, over neither.
      const field = (await sheet.getByRole('combobox', { name: 'Capture to Inbox' }).boundingBox())!;
      const save = sheet.getByRole('button', { name: 'Save' });
      await save.scrollIntoViewIfNeeded();
      await expect(save).toBeInViewport();
      const saved = (await save.boundingBox())!;
      const list2 = (await list.boundingBox())!;
      expect(field.y + field.height, `at ${body}pt`).toBeLessThanOrEqual(list2.y + 0.5);
      expect(list2.y + list2.height, `at ${body}pt`).toBeLessThanOrEqual(saved.y + 0.5);
      await expectTapTarget(save);
      await page.screenshot({ path: info.outputPath(`capture-list-${width}-${body}.png`) });
      // Which lets go of what's typed, where the × or Esc would keep it for the next size.
      await sheet.getByRole('button', { name: 'Cancel' }).click();
      await expect(sheet).toHaveCount(0);
    }
  });

  test(`at ${width}pt wide, Capture's Time estimate, its slider and what it reads fit the sheet at every text size, with no sideways scroll`, async ({ page }, info) => {
    await page.setViewportSize({ width, height: 844 });
    await open(page);
    await page.getByRole('button', { name: 'Capture a task' }).click();
    const sheet = page.getByRole('dialog', { name: 'Capture' });
    const slider = sheet.getByRole('slider', { name: 'Time estimate' });
    const parts = [sheet.getByText('Time estimate', { exact: true }), slider, sheet.getByText('No estimate', { exact: true })];
    // The iPhone's text sizes as body text, from the smallest to the largest accessibility size.
    for (const body of [14, 15, 16, 17, 19, 21, 23, 28, 33, 40, 47, 53]) {
      await textSize(page, body);
      const sideways = await sheet.evaluate((el) => [el.scrollWidth - el.clientWidth, document.documentElement.scrollWidth - window.innerWidth]);
      expect(sideways, `the sheet's and the page's sideways scroll at ${body}pt`).toEqual([0, 0]);
      const box = (await sheet.boundingBox())!;
      for (const part of parts) {
        const at = (await part.boundingBox())!;
        expect(at.x, `at ${body}pt`).toBeGreaterThanOrEqual(box.x);
        expect(at.x + at.width, `at ${body}pt`).toBeLessThanOrEqual(box.x + box.width);
      }
      // At the usual size, the label on one line beside the slider and No estimate.
      if (body === 17) {
        const lines = await parts[0]!.evaluate((el) => {
          const words = document.createRange();
          words.selectNodeContents(el);
          return new Set([...words.getClientRects()].map((r) => Math.round(r.top))).size;
        });
        expect(lines, 'Time estimate on one line at 17pt').toBe(1);
      }
      await expectTapTarget(slider);
    }
    await page.screenshot({ path: info.outputPath(`capture-time-${width}-53.png`) });
  });
}

test("at the largest text, an icon button's icon sits in the middle of its box", async ({ page }, info) => {
  await open(page);
  await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'More' }).click();
  await pane(page, 'More').getByRole('button', { name: /^Done/ }).click();
  const buttons = pane(page, 'Done').getByRole('button', { name: /^(Previous|Next) day$/ });
  await expect(buttons).toHaveCount(2);
  await textSize(page, 53);
  for (const button of await buttons.all()) {
    const [box, icon] = await button.evaluate((el) => [el.getBoundingClientRect().toJSON(), el.querySelector('svg')!.getBoundingClientRect().toJSON()] as DOMRect[]);
    expect(Math.abs(icon!.y + icon!.height / 2 - (box!.y + box!.height / 2)), `${await button.getAttribute('aria-label')}: its icon's distance from the middle`).toBeLessThanOrEqual(1);
    expect(Math.abs(icon!.x + icon!.width / 2 - (box!.x + box!.width / 2))).toBeLessThanOrEqual(1);
  }
  await page.screenshot({ path: info.outputPath('done-chevrons-53.png') });
});

test("at the largest text, the current plan's dates end above the first project's dividing line", async ({ page }, info) => {
  await page.clock.install({ time: new Date(at(2, '14:10')) });
  await openSeeded(page, [...week, { type: 'milestone', id: 'm', fields: { project_id: 'p', title: 'Draft done', due: '2026-12-10', stretch: '2026-10-01' } }]);
  await todayRead(page, true);
  await openCurrentPlan(page);
  const projects = pane(page, 'Plan').getByRole('region', { name: 'Projects', exact: true });
  const row = projects.getByRole('button', { name: /^The book, / });
  await expect(row).toBeVisible();
  await textSize(page, 53);
  await row.scrollIntoViewIfNeeded();
  // The row's top edge is its dividing line.
  const line = (await row.boundingBox())!.y;
  const labels = await projects.locator('.pcmonths span').all();
  expect(labels.length).toBeGreaterThan(0);
  for (const label of labels) {
    const box = (await label.boundingBox())!;
    expect(box.y + box.height, `${await label.textContent()} ends above the line`).toBeLessThanOrEqual(line + 0.5);
  }
  await page.screenshot({ path: info.outputPath('plan-axis-53.png') });
});

/**
 * The share of the screen's height that shows what scrolls, sampled down its middle. The rest is pinned: a bar outside
 * what scrolls, or one stuck inside it.
 */
const scrollingShare = (page: Page) =>
  page.evaluate(() => {
    let rows = 0;
    for (let y = 0.5; y < innerHeight; y++) {
      for (let el = document.elementFromPoint(innerWidth / 2, y); el; el = el.parentElement) {
        const css = getComputedStyle(el);
        if (/auto|scroll/.test(css.overflowY) && el.scrollHeight > el.clientHeight + 1) {
          rows++;
          break;
        }
        if (/sticky|fixed/.test(css.position)) break;
      }
    }
    return rows / innerHeight;
  });

/** A control can be scrolled to, whole, and is big enough to tap. */
async function inReach(control: Locator) {
  await control.scrollIntoViewIfNeeded();
  await expect(control).toBeInViewport({ ratio: 1 });
  await expectTapTarget(control);
}

// A week with something on each step: an Inbox item, a project's tasks and a one off to pick, and time to schedule.
const toPlan: Seed[] = [
  { type: 'project', id: 'p', fields: { title: 'The book', state: 'active', start: '2026-10-01', end: '2026-12-31', weekly_aim: 240 } },
  { type: 'task', id: 't1', fields: { kind: 'project', project_id: 'p', title: 'Write chapter two', estimate_min: 240 } },
  { type: 'task', id: 't2', fields: { kind: 'project', project_id: 'p', title: 'Edit chapter one', estimate_min: 120 } },
  { type: 'task', id: 'o1', fields: { kind: 'one_off', title: 'Paint the fence', estimate_min: 90, schedule: { type: 'once', from: '2026-11-04' } } },
  { type: 'task', id: 'i1', fields: { kind: 'inbox', title: 'Rake the leaves' } },
];

test('at the largest text, each step of weekly planning keeps at least half the screen for the step, and Continue in reach', async ({ page }, info) => {
  await page.clock.install({ time: new Date(at(2, '14:10')) });
  await openSeeded(page, toPlan);
  await startPlanningOnToday(page);
  const steps = page.getByRole('navigation', { name: 'Planning steps' });
  await expect(steps).toBeVisible();
  await textSize(page, 53);
  for (const step of ['Inbox', 'Pick', 'Schedule', 'Review']) {
    const tab = steps.getByRole('button', { name: new RegExp(`^${step}`) });
    await tab.click();
    await expect(tab).toHaveAttribute('aria-current', 'step');
    expect(await scrollingShare(page), `${step}'s share of the screen that scrolls`).toBeGreaterThanOrEqual(0.5);
    await page.screenshot({ path: info.outputPath(`planning-${step}-53.png`) });
    await inReach(page.locator('[data-continue]'));
  }
  // Review's day rows keep each day's time on one line.
  const times = page.getByRole('region', { name: 'Week by day' }).locator('.rvdt > :first-child');
  await expect(times).toHaveCount(7);
  const lines = await times.evaluateAll((els) =>
    els.map((el) => {
      const text = document.createRange();
      text.selectNodeContents(el);
      return `${el.textContent} ${new Set([...text.getClientRects()].map((r) => Math.round(r.top))).size}`;
    }),
  );
  expect(lines.filter((l) => !l.endsWith(' 1'))).toEqual([]);
  // Does it fit's sheet keeps to the screen's width, each figure inside its row.
  await page.locator('.flowtop .fitline').click();
  const sheet = page.getByRole('dialog', { name: 'Does it fit?' });
  await expect(sheet.getByRole('term')).toHaveCount(6);
  expect(await spills(sheet.locator('.fitrows > div'))).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.screenshot({ path: info.outputPath('planning-fit-sheet-53.png') });
  await inReach(sheet.getByRole('button', { name: 'Close' }));
});

// The dock covers the day behind it, so its four choices take one line, no taller than a button, until the accessibility
// sizes, where the step scrolls whole and each has a line of its own.
for (const width of [390, 375, 320]) {
  test(`at ${width}pt wide, Schedule's four choices share one line at the usual text sizes and have one each at the largest, their words inside them`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await page.clock.install({ time: new Date(at(2, '14:10')) });
    await openSeeded(page, [...toPlan, { type: 'week_pick', id: 'pick:2026-11-02:t1', fields: { week_start: '2026-11-02', task_id: 't1', minutes: 240 } }]);
    await startPlanningOnToday(page);
    await page.getByRole('navigation', { name: 'Planning steps' }).getByRole('button', { name: /^Schedule/ }).click();
    const choices = page.locator('.flowdock .schchoices').getByRole('button');
    await expect(choices).toHaveText(['Place here', 'Leave unscheduled', 'Remove from this week', 'Place later']);
    const lines = () => choices.evaluateAll((els) => new Set(els.map((el) => Math.round(el.getBoundingClientRect().top))).size);
    for (const body of [17, 19, 21, 28, 53]) {
      await textSize(page, body);
      await expect.poll(lines, { message: `lines at ${body}pt` }).toBe(body < 28 ? 1 : 4);
      expect(await spills(choices), `at ${body}pt`).toEqual([]);
      for (const choice of await choices.all()) await expectTapTarget(choice);
      if (body < 28) expect((await choices.first().boundingBox())!.height).toBe(44);
    }
  });
}

test('at the largest text, each step of stretch planning keeps at least half the screen for the step, and the bottom bar in reach', async ({ page }, info) => {
  await page.clock.install({ time: new Date(at(2, '14:10')) });
  await openSeeded(page, [
    ...toPlan,
    { type: 'objective', id: 'g', fields: { title: 'Write a book', state: 'active' } },
    { type: 'practice', id: 'pr', fields: { title: 'Stretch', target_min: 15, per: 'day', state: 'active', preferred_times: [420] } },
    // This stretch has been planned, so planning is for the next one.
    { type: 'settings', id: 'settings', fields: { plan_stretch: { last_planned: '2026-10-01' } } },
  ]);
  await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'Plan' }).click();
  await planStretch(page);
  const steps = page.getByRole('navigation', { name: 'Planning steps' });
  await expect(steps).toBeVisible();
  await textSize(page, 53);
  for (const step of ['Goals', 'Practices', 'Projects', 'Inbox', 'Finish']) {
    const tab = steps.getByRole('button', { name: new RegExp(`^${step}`) });
    await tab.click();
    await expect(tab).toHaveAttribute('aria-current', 'step');
    expect(await scrollingShare(page), `${step}'s share of the screen that scrolls`).toBeGreaterThanOrEqual(0.5);
    await page.screenshot({ path: info.outputPath(`stretch-${step}-53.png`) });
    for (const button of await page.locator('.flowbot').getByRole('button').all()) await inReach(button);
  }
});

/** The words of each task name in Pick broken across two lines, as "chap-ter", each with the name it's in. */
const brokenWords = (page: Page) =>
  page.locator('.planning .tk .tt').evaluateAll((names) =>
    names.flatMap((name) => {
      const text = [...name.childNodes].find((n) => n.nodeType === Node.TEXT_NODE)!;
      return [...text.textContent!.matchAll(/\S+/g)].flatMap((word) => {
        const range = document.createRange();
        range.setStart(text, word.index);
        range.setEnd(text, word.index + word[0].length);
        const lines = new Set([...range.getClientRects()].filter((r) => r.width > 0).map((r) => Math.round(r.top)));
        return lines.size > 1 ? [`${word[0]} in ${text.textContent}`] : [];
      });
    }),
  );

for (const size of [0, 53]) {
  test(`${size ? 'at the largest text' : 'at the usual text'}, Pick's time button sits ${size ? 'under' : 'beside'} the task name, and no word of a name breaks`, async ({ page }, info) => {
    await page.clock.install({ time: new Date(at(2, '14:10')) });
    await openSeeded(page, toPlan);
    await startPlanningOnToday(page);
    await page.getByRole('navigation', { name: 'Planning steps' }).getByRole('button', { name: 'Pick', exact: true }).click();
    if (size) await textSize(page, size);
    const row = page.locator('.planning .tk.editrow').filter({ has: page.getByRole('button', { name: 'Edit task Write chapter two', exact: true }) });
    await expect(row).toBeVisible();
    const name = (await row.locator('.tt').boundingBox())!;
    const time = (await row.locator('.tp').boundingBox())!;
    if (size) {
      expect(time.y, 'the time button starts below the name').toBeGreaterThanOrEqual(name.y + name.height - 0.5);
      expect(time.x, 'the time button lines up with the name').toBeCloseTo(name.x, 0);
    } else {
      expect(time.x, 'the time button is right of the name').toBeGreaterThanOrEqual(name.x + name.width);
      expect(time.y, "the time button is on the name's first line").toBeLessThan(name.y + name.height);
    }
    expect(await brokenWords(page), 'a word of a name broken across lines').toEqual([]);
    await page.screenshot({ path: info.outputPath(`pick-${size || 'usual'}.png`) });
  });
}

test("at the largest text, a status pill's words stay inside its tint", async ({ page }, info) => {
  await open(page);
  await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'More' }).click();
  await pane(page, 'More').getByRole('button', { name: /^Settings/ }).click();
  const pills = pane(page, 'Settings').locator('.pill');
  await expect(pills.first()).toBeVisible();
  await textSize(page, 53);
  await pills.first().scrollIntoViewIfNeeded();
  expect(await spills(pills)).toEqual([]);
  await page.screenshot({ path: info.outputPath('settings-pill-53.png') });
});

test("a place's row in Belongs to has the same room above and below at the larger text sizes, however many lines it takes", async ({ page }, info) => {
  await page.clock.install({ time: NOW });
  await openSeeded(page, SAMPLE);
  await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'More' }).click();
  await page.getByRole('button', { name: /^One offs/ }).click();
  await pane(page, 'One offs').getByRole('button', { name: 'Paint the fence', exact: true }).click();
  await page.getByRole('dialog', { name: 'Paint the fence' }).getByLabel('Belongs to').click();
  for (const size of [28, 53]) {
    await textSize(page, size);
    const rows = await page.getByRole('listbox', { name: 'Belongs to' }).getByRole('option').evaluateAll((all) =>
      all.map((row) => {
        const box = row.getBoundingClientRect();
        const words = document.createRange();
        words.selectNodeContents(row);
        const lines = [...words.getClientRects()].filter((r) => r.width > 0);
        return { above: Math.min(...lines.map((r) => r.top)) - box.top, below: box.bottom - Math.max(...lines.map((r) => r.bottom)), tall: box.height };
      }),
    );
    // Inbox comes first, in one line.
    expect(Math.max(...rows.map((r) => r.tall)), `a row takes more than one line at ${size}px`).toBeGreaterThan(rows[0]!.tall * 1.5);
    for (const [i, r] of rows.entries()) {
      for (const side of ['above', 'below'] as const) expect(Math.abs(r[side] - rows[0]![side]), `row ${i + 1}'s room ${side} at ${size}px`).toBeLessThanOrEqual(2);
    }
    await page.screenshot({ path: info.outputPath(`belongs-to-${size}.png`) });
  }
});

test("at the largest text, a reminder slider's value stays inside its card", async ({ page }, info) => {
  // A browser that may show notifications, so the heads-up's switch shows, and it's on, with its Before slider.
  await page.addInitScript(() => {
    class Allowed {
      static permission = 'granted';
      static requestPermission = async () => 'granted';
      onclick = null;
      close() {}
    }
    Object.defineProperty(window, 'Notification', { value: Allowed, configurable: true });
    localStorage.setItem('multiscale.headsUp', 'true');
  });
  await open(page);
  await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'More' }).click();
  await pane(page, 'More').getByRole('button', { name: /^Settings/ }).click();
  const reminders = pane(page, 'Settings').getByRole('region', { name: 'Reminders' });
  const before = reminders.getByRole('slider', { name: 'Before block start and end' });
  await expect(before).toBeVisible();
  await textSize(page, 53);
  await before.scrollIntoViewIfNeeded();
  expect(await spills(reminders)).toEqual([]);
  await page.screenshot({ path: info.outputPath('settings-reminders-53.png') });
});

test("at the largest text, Add suggested's sheet scrolls whole, its list with it, rather than in a box of its own", async ({ page }, info) => {
  await page.clock.install({ time: NOW });
  await openSeeded(page, SAMPLE);
  await startPlanningOnToday(page);
  await page.getByRole('button', { name: 'Continue to picking tasks' }).click();
  await textSize(page, 53);
  await page.getByRole('button', { name: /^Add suggested/ }).first().click();
  const sheet = page.getByRole('dialog', { name: 'Add suggested' });
  await expect(sheet.getByRole('button', { name: /^Add \d+$/ })).toBeAttached();
  const [list, whole] = await sheet.evaluate((el) => [el.querySelector('.sgbody')!, el].map((e) => ({ scroll: e.scrollHeight, client: e.clientHeight })));
  expect(list!.scroll, 'the list scrolls on its own').toBeLessThanOrEqual(list!.client + 1);
  expect(whole!.scroll, 'the sheet scrolls').toBeGreaterThan(whole!.client);
  await page.screenshot({ path: info.outputPath('add-suggested-53.png') });
});

/** The popup's bottom bar, the task popup's and the note popup's: each button whole, over none of the others. */
async function expectBarApart(popup: Locator, what: string) {
  const buttons = popup.locator('.taskpopbar').getByRole('button');
  await expect(buttons).toHaveCount(3);
  // Read in one go, so a sheet still sliding up moves them all alike.
  const boxes = await buttons.evaluateAll((els) => els.map((el) => el.getBoundingClientRect().toJSON() as DOMRect));
  for (const [i, a] of boxes.entries()) {
    for (const b of boxes.slice(i + 1)) {
      const apart = a.x + a.width <= b.x + 0.5 || b.x + b.width <= a.x + 0.5 || a.y + a.height <= b.y + 0.5 || b.y + b.height <= a.y + 0.5;
      expect(apart, `${what}: two of its buttons overlap, ${JSON.stringify([a, b])}`).toBe(true);
    }
  }
  expect(await spills(buttons), what).toEqual([]);
  for (const button of await buttons.all()) await inReach(button);
}

test("at the largest text, the task popup's and the note popup's Delete, Cancel and Save keep apart, each whole, as Delete's question does", async ({ page }, info) => {
  await page.clock.install({ time: new Date(at(2, '14:10')) });
  await openSeeded(page, [...toPlan, { type: 'memo', id: 'n1', fields: { title: 'Gift ideas for Mum', saved_on: '2026-10-28' } }]);
  await startPlanningOnToday(page);
  await page.getByRole('navigation', { name: 'Planning steps' }).getByRole('button', { name: 'Pick', exact: true }).click();
  await textSize(page, 53);
  await page.getByRole('button', { name: /^Edit task Write chapter two/ }).click();
  const task = page.getByRole('dialog', { name: 'Write chapter two' });
  expect(await scrollingShareIn(task), "the task popup's share that scrolls").toBeGreaterThanOrEqual(0.5);
  await expectBarApart(task, 'the task popup');
  await page.screenshot({ path: info.outputPath('task-popup-bar-53.png') });
  await task.getByRole('button', { name: 'Delete task…' }).click();
  const answers = deleteQuestion(page, 'Write chapter two').getByRole('button');
  await expect(answers).toHaveText(['Cancel', 'Yes, delete']);
  expect(await spills(answers), "the delete question's answers").toEqual([]);
  for (const answer of await answers.all()) await inReach(answer);
  await page.screenshot({ path: info.outputPath('task-popup-delete-53.png') });
  await answers.first().click();
  await task.getByRole('button', { name: 'Cancel' }).click();
  await page.getByRole('button', { name: 'Save and exit' }).click();

  await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'More' }).click();
  await page.getByRole('button', { name: /^Notes/ }).click();
  await page.getByRole('button', { name: /^Gift ideas for Mum/ }).click();
  const note = page.getByRole('dialog', { name: /^Note: / });
  expect(await scrollingShareIn(note), "the note popup's share that scrolls").toBeGreaterThanOrEqual(0.5);
  await expectBarApart(note, 'the note popup');
  await page.screenshot({ path: info.outputPath('note-popup-bar-53.png') });
});

/** How much of a select's chosen words its field hasn't room for, down and across: they're drawn apart, as it draws them. */
const cutOff = (select: Locator) =>
  select.evaluate((el) => {
    const field = el as HTMLSelectElement;
    const css = getComputedStyle(field);
    const words = document.createElement('div');
    words.textContent = field.selectedOptions[0]!.textContent;
    const side = (a: string, b: string) => parseFloat(a) + parseFloat(b);
    // Each part of its font by itself, as the shorthand reads as nothing here.
    Object.assign(words.style, { position: 'absolute', visibility: 'hidden', fontFamily: css.fontFamily, fontSize: css.fontSize, fontWeight: css.fontWeight, lineHeight: css.lineHeight, overflowWrap: css.overflowWrap, width: `${field.clientWidth - side(css.paddingLeft, css.paddingRight)}px` });
    document.body.append(words);
    const room = field.getBoundingClientRect().height - side(css.paddingTop, css.paddingBottom) - side(css.borderTopWidth, css.borderBottomWidth);
    const down = words.getBoundingClientRect().height - room;
    const across = words.scrollWidth - words.clientWidth;
    words.remove();
    return { down: Math.max(0, Math.round(down)), across: Math.max(0, across) };
  });

for (const width of [390, 320]) {
  test(`at ${width}pt wide, each way a one off repeats is whole in its field at the usual and the larger text sizes, in its popup and in One offs' form`, async ({ page }, info) => {
    await page.setViewportSize({ width, height: 844 });
    await page.clock.install({ time: new Date(at(2, '14:10')) });
    await openSeeded(page, [...week, { type: 'task', id: 'o', fields: { kind: 'one_off', title: 'Fix the gate' } }]);
    await todayRead(page, true);
    await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'One offs' }).click();
    const list = pane(page, 'One offs');
    for (const body of [17, 28, 53]) {
      await textSize(page, body);
      for (const opener of ['Fix the gate', 'Add one off']) {
        await list.getByRole('button', { name: opener, exact: true }).click();
        const repeats = page.getByRole('dialog').getByLabel('Repeats');
        for (const type of ['once', 'recurring', 'float', 'window', 'seasonal', 'rule']) {
          await repeats.selectOption(type);
          expect(await cutOff(repeats), `${opener}, ${type} at ${body}pt`).toEqual({ down: 0, across: 0 });
        }
        // A calendar rule's three choices share a line while they fit one, the longest day whole.
        const rule = page.getByRole('dialog').locator('.oorule select');
        await rule.nth(1).selectOption('WE');
        for (const [i, which] of ['Which', 'Day', 'Of each'].entries()) expect(await cutOff(rule.nth(i)), `${opener}, ${which} at ${body}pt`).toEqual({ down: 0, across: 0 });
        await page.screenshot({ path: info.outputPath(`rule-${opener.replaceAll(' ', '-')}-${width}-${body}.png`) });
        await repeats.selectOption('once');
        await page.keyboard.press('Escape');
        await expect(page.getByRole('dialog')).toHaveCount(0);
      }
    }
  });
}

/** The share of a popup's height that shows what scrolls, sampled down its middle, as `scrollingShare` does the screen's. */
const scrollingShareIn = (popup: Locator) =>
  popup.evaluate(async (sheet) => {
    // Measured once it has finished sliding up: partway, most of it is still below the screen.
    await Promise.all(sheet.getAnimations({ subtree: true }).map((a) => a.finished.catch(() => undefined)));
    const box = sheet.getBoundingClientRect();
    let rows = 0;
    let all = 0;
    for (let y = Math.max(box.top, 0) + 0.5; y < Math.min(box.bottom, innerHeight); y++, all++) {
      for (let el = document.elementFromPoint(box.left + box.width / 2, y); el && sheet.contains(el); el = el.parentElement) {
        const css = getComputedStyle(el);
        if (/auto|scroll/.test(css.overflowY) && el.scrollHeight > el.clientHeight + 1) {
          rows++;
          break;
        }
        if (/sticky|fixed/.test(css.position)) break;
      }
    }
    return all ? rows / all : 0;
  });

test("at the largest text, the task popup and a block's popup scroll whole, the name with the rest, and keep Save in reach", async ({ page }, info) => {
  await open(page);
  await textSize(page, 53);
  await openBlock(page, page.getByRole('button', { name: /^(Now, )?Write chapter two, 1:30pm to 4:45pm/ }), true);
  const popup = page.getByRole('dialog', { name: 'Write chapter two' });
  await expect(popup.locator('.blocksec')).toBeVisible();
  expect(await scrollingShareIn(popup), "the block popup's share that scrolls").toBeGreaterThanOrEqual(0.5);
  await page.screenshot({ path: info.outputPath('block-popup-53.png') });
  // Its own section, under the name, and the bar's buttons can each be scrolled to, whole.
  await inReach(popup.getByRole('button', { name: 'Mark done' }).first());
  for (const button of await popup.locator('.taskpopbar').getByRole('button').all()) await inReach(button);
  await page.screenshot({ path: info.outputPath('block-popup-end-53.png') });
});

test("at the largest text with the keyboard up, the page panned to the name as on iOS: Capture's sheet ends at the keyboard, the name and Save above it", async ({ page }, info) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page);
  await textSize(page, 53);
  await page.getByRole('button', { name: 'Capture a task' }).click();
  const sheet = page.getByRole('dialog', { name: 'Capture' });
  const name = sheet.getByRole('combobox', { name: 'Capture to Inbox' });
  await name.fill('Call the bank');
  // A browser can't open a keyboard in a test, so this replays what an iPhone's WebKit reports with one up at this
  // size: the visible part 380 short of the page, and the page panned 106 up to the name, which takes innerHeight down
  // by 106 as well. The sheet's foot then belongs where the visible part ends, at offsetTop + height.
  const [keyboard, pan] = [380, 106];
  await page.evaluate(
    ({ keyboard, pan }) => {
      const vv = window.visualViewport!;
      const full = window.innerHeight;
      Object.defineProperty(window, 'innerHeight', { get: () => full - pan, configurable: true });
      Object.defineProperty(vv, 'height', { get: () => full - keyboard, configurable: true });
      Object.defineProperty(vv, 'offsetTop', { get: () => pan, configurable: true });
      vv.dispatchEvent(new Event('resize'));
    },
    { keyboard, pan },
  );
  const foot = 844 - keyboard + pan;
  await expect.poll(async () => Math.round(((box) => box.y + box.height)((await sheet.boundingBox())!))).toBe(foot);
  const save = sheet.getByRole('button', { name: 'Save' });
  const [field, button] = [(await name.boundingBox())!, (await save.boundingBox())!];
  expect(button.y + button.height).toBeLessThanOrEqual(foot);
  expect(field.y + field.height).toBeLessThanOrEqual(button.y);
  await expectTapTarget(save);
  await page.screenshot({ path: info.outputPath('capture-largest-keyboard.png') });
});

test("Capture's pinned heading takes two lines at most with a long project and milestone, at the usual and the largest text, and is read whole", async ({ page }, info) => {
  const [project, milestone] = ['Renovate the kitchen and the downstairs bathroom', 'Order the cabinets, the worktop and the sink'];
  await page.setViewportSize({ width: 390, height: 844 });
  await page.clock.install({ time: new Date(at(2, '14:10')) });
  await openSeeded(page, [
    ...week,
    { type: 'project', id: 'p2', fields: { title: project, state: 'active', start: '2026-10-01', end: '2026-12-31' } },
    { type: 'milestone', id: 'm2', fields: { project_id: 'p2', title: milestone, due: '2026-12-01' } },
  ]);
  await todayRead(page, true);
  for (const body of [17, 53]) {
    await textSize(page, body);
    await page.getByRole('button', { name: 'Capture a task' }).click();
    const sheet = page.getByRole('dialog', { name: 'Capture' });
    await sheet.getByRole('combobox', { name: 'Capture to Inbox' }).fill('Measure the wall');
    await sheet.getByRole('button', { name: 'Add details' }).click();
    await sendTo(page, `${milestone}, in ${project}`);
    await expect(sheet.getByRole('combobox', { name: `Capture to ${project}, ${milestone}`, exact: true })).toBeAttached();
    await settled(page);
    await page.screenshot({ path: info.outputPath(`capture-heading-${body}.png`) });
    const heading = sheet.locator('.capgrab label');
    const lines = await heading.evaluate((el) => el.getBoundingClientRect().height / parseFloat(getComputedStyle(el).lineHeight));
    expect(Math.round(lines), `the heading's lines at ${body}px text`).toBe(2);
    expect((await sheet.locator('.capgrab').boundingBox())!.height, `the pinned strip at ${body}px text`).toBeLessThan((await sheet.boundingBox())!.height / 3);
    expect(await sheet.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    await sheet.getByRole('button', { name: 'Cancel' }).click();
    await expect(sheet).toHaveCount(0);
  }
});

test("at 200% text, the day's menu fits a 390pt screen with each item's words inside it", async ({ page }, info) => {
  await open(page);
  await settled(page);
  await textSize(page, 34);
  await page.getByRole('button', { name: 'View and week' }).click();
  const menu = page.getByRole('menu', { name: 'View and week' });
  const items = menu.getByRole('menuitem');
  await expect(items.first()).toBeFocused();
  const panel = (await menu.boundingBox())!;
  expect(panel.x).toBeGreaterThanOrEqual(0);
  expect(panel.x + panel.width).toBeLessThanOrEqual(390);
  expect(await spills(items)).toEqual([]);
  await page.screenshot({ path: info.outputPath('menu-200.png') });
});

test('at the largest text, Process keeps at least half the screen for the card, and its buttons in reach', async ({ page }, info) => {
  await page.clock.install({ time: new Date(at(2, '14:10')) });
  await openSeeded(page, [...toPlan, { type: 'task', id: 'i2', fields: { kind: 'inbox', title: 'Call the bank' } }]);
  await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: /^Inbox/ }).click();
  await textSize(page, 53);
  await page.getByRole('button', { name: 'Process 2 items' }).click();
  const card = page.getByRole('dialog', { name: 'Process Inbox' });
  await expect(card.getByRole('heading', { name: 'Rake the leaves', level: 1 })).toBeInViewport();
  expect(await scrollingShare(page), "the card's share of the screen that scrolls").toBeGreaterThanOrEqual(0.5);
  await page.screenshot({ path: info.outputPath('process-53.png') });
  for (const button of await card.locator('.pxthumb').getByRole('button').all()) await inReach(button);
  await page.screenshot({ path: info.outputPath('process-53-end.png') });
});

test("at the largest text, Pick's time popover keeps its week pills inside it, each whole, above Save and Cancel", async ({ page }, info) => {
  await page.clock.install({ time: new Date(at(2, '14:10')) });
  await openSeeded(page, toPlan);
  await startPlanningOnToday(page);
  await page.getByRole('navigation', { name: 'Planning steps' }).getByRole('button', { name: 'Pick', exact: true }).click();
  await textSize(page, 53);
  // The first press adds it to the week, and its time button then opens the popover, with the pills of a task in the week.
  await page.getByRole('button', { name: /^Add .* to this week: Write chapter two$/ }).click();
  await page.getByRole('button', { name: /^(?!Add ).* this week: Write chapter two$/ }).click();
  const sheet = page.getByRole('dialog', { name: 'Write chapter two' });
  const pills = sheet.getByRole('group', { name: 'Add to a week' });
  await expect(pills.getByRole('button')).toHaveCount(2);
  // Read in one go, so a sheet still sliding up moves them all alike.
  const [box, group, ...rest] = await sheet.evaluate((el) =>
    [el, el.querySelector('.weekpills')!, ...el.querySelectorAll('.weekpill'), ...[...el.querySelectorAll('button')].filter((b) => /^(Save|Cancel)$/.test(b.textContent!.trim()))].map(
      (e) => e.getBoundingClientRect().toJSON() as DOMRect,
    ),
  );
  const [pillBoxes, buttons] = [rest.slice(0, 2), rest.slice(2)];
  expect(buttons).toHaveLength(2);
  for (const pill of pillBoxes) {
    expect(pill.x, 'a pill starts inside the popover').toBeGreaterThanOrEqual(box!.x - 0.5);
    expect(pill.x + pill.width, 'a pill ends inside the popover').toBeLessThanOrEqual(box!.x + box!.width + 0.5);
  }
  for (const button of buttons) expect(group!.y + group!.height, 'the pills end above Save and Cancel').toBeLessThanOrEqual(button.y + 0.5);
  expect(await spills(pills.getByRole('button')), 'words outside a pill').toEqual([]);
  for (const pill of await pills.getByRole('button').all()) await inReach(pill);
  await page.screenshot({ path: info.outputPath('pick-time-pills-53.png') });
});

test("at the largest text, Pick's project names keep their words inside them and over none of the tasks as the list scrolls", async ({ page }, info) => {
  await page.clock.install({ time: new Date(at(2, '14:10')) });
  await openSeeded(page, toPlan);
  await startPlanningOnToday(page);
  await page.getByRole('navigation', { name: 'Planning steps' }).getByRole('button', { name: 'Pick', exact: true }).click();
  await textSize(page, 53);
  // Planning answers the size a moment later by letting the names wrap. Measured before then, a name is still on one
  // line held to 44pt, which its larger words spill out of.
  await expect(page.locator('.flowpane.big')).toBeVisible();
  const names = page.locator('.planning .pph');
  await expect(names.first()).toBeVisible();
  /** The project names, each a box over a task row, by the name. */
  const over = () =>
    names.evaluateAll((heads) =>
      heads.flatMap((head) => {
        const a = head.getBoundingClientRect();
        return [...document.querySelectorAll('.planning .tk')].flatMap((row) => {
          const b = row.getBoundingClientRect();
          const apart = a.right <= b.left + 0.5 || b.right <= a.left + 0.5 || a.bottom <= b.top + 0.5 || b.bottom <= a.top + 0.5;
          return apart ? [] : [`${head.textContent} over ${row.textContent}`];
        });
      }),
    );
  expect(await spills(names), 'words outside a project name').toEqual([]);
  expect(await over(), 'a project name over a task').toEqual([]);
  await page.screenshot({ path: info.outputPath('pick-53.png') });
  // Scrolled so that the first project's name is at the top of the screen and its tasks go up under where it was.
  const pane = page.locator('.flowpane');
  const first = (await names.first().boundingBox())!;
  await pane.evaluate((el, by) => el.scrollBy(0, by), first.y + first.height / 2);
  await expect.poll(() => pane.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
  expect(await spills(names), 'words outside a project name, scrolled').toEqual([]);
  expect(await over(), 'a project name over a task, scrolled').toEqual([]);
  await page.screenshot({ path: info.outputPath('pick-53-scrolled.png') });
});

test('at the largest text, the close dialog takes the screen and scrolls as one, its rows whole and its buttons in reach', async ({ page }, info) => {
  await page.clock.install({ time: new Date(at(2, '14:10')) });
  await openSeeded(page, [
    { type: 'objective', id: 'home', fields: { title: 'Home', state: 'active' } },
    { type: 'project', id: 'k', fields: { objective_id: 'home', title: 'Kitchen renovation', state: 'active', start: '2026-09-01', end: '2026-12-31' } },
    { type: 'task', id: 'k1', fields: { kind: 'project', project_id: 'k', title: 'Ask neighbours for fitter recommendations', estimate_min: 30 } },
    { type: 'task', id: 'k2', fields: { kind: 'project', project_id: 'k', title: 'Measure the walls', estimate_min: 60 } },
    // A word no hyphenation can break, as a long word is wherever the system has no hyphenation for its language.
    { type: 'task', id: 'k3', fields: { kind: 'project', project_id: 'k', title: 'Get quotes for the 3000x600x38mm worktop', estimate_min: 90 } },
  ]);
  await openInGoal(page, 'Home', 'Kitchen renovation');
  const popup = await openProjectPopup(page, 'Kitchen renovation');
  await textSize(page, 53);
  await popup.getByRole('button', { name: 'Mark done', exact: true }).click();
  // Named by its heading, which the follow-up changes.
  const dialog = page.getByRole('dialog', { name: /^(Mark Kitchen renovation done|Where do these 3 tasks go)\?$/ });
  await expect(dialog).toBeVisible();
  // The screen's height, less the status bar's room.
  const height = (await dialog.boundingBox())!.height;
  expect(height).toBeGreaterThan(844 * 0.9);
  const rows = dialog.locator('.clrow');
  expect(await spills(rows)).toEqual([]);
  for (const row of await rows.all()) await inReach(row);
  await inReach(dialog.getByRole('button', { name: 'Cancel' }));
  await inReach(dialog.getByRole('button', { name: 'Yes, mark done' }));
  await page.screenshot({ path: info.outputPath('close-dialog-53.png') });
  await dialog.getByRole('button', { name: 'Yes, mark done' }).click();
  // The follow-up's buttons stack, each whole and in reach.
  await expect(dialog.getByRole('heading', { name: 'Where do these 3 tasks go?' })).toBeVisible();
  const buttons = dialog.locator('.clfoot').getByRole('button');
  expect(await spills(buttons)).toEqual([]);
  for (const button of await buttons.all()) await inReach(button);
});

test("at the largest text, the Inbox's last row scrolls clear of the Process button docked over the list", async ({ page }, info) => {
  await openSeeded(page, [
    { type: 'task', id: 'i1', fields: { kind: 'inbox', title: 'Book the car service', estimate_min: 15, tags: ['errands', 'calls'] } },
    { type: 'task', id: 'i2', fields: { kind: 'inbox', title: 'Pick up the dry cleaning', tags: ['errands'] } },
    { type: 'task', id: 'i3', fields: { kind: 'inbox', title: 'Email Dana about the offsite', tags: ['work'] } },
  ]);
  await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: /^Inbox/ }).click();
  await textSize(page, 53);
  const tray = page.getByRole('button', { name: 'Process 3 items' });
  const last = page.locator('.inboxrow').last();
  await expect(last).toContainText('Email Dana about the offsite');
  // Scrolled to the end on each look: the list's room grows a frame after the button does, once the page has measured
  // it, and a scroll made before that stops short of the end.
  const room = async () => {
    await pane(page, 'Inbox').evaluate((inbox) => inbox.scrollTo(0, inbox.scrollHeight));
    const [row, button] = [(await last.boundingBox())!, (await tray.boundingBox())!];
    return Math.round(button.y - (row.y + row.height));
  };
  await expect.poll(room, { message: "room between the last row's foot and the Process button's top" }).toBeGreaterThanOrEqual(0);
  await page.screenshot({ path: info.outputPath('inbox-53-end.png') });
});

test("at the largest text, Needs a new time's week pills wrap their dates inside the row", async ({ page }, info) => {
  await page.clock.install({ time: NOW });
  await openSeeded(page, SAMPLE);
  await startPlanningOnToday(page);
  await page.getByRole('button', { name: 'Continue to picking tasks' }).click();
  await textSize(page, 53);
  const group = page.getByRole('region', { name: 'Needs a new time' });
  const pills = group.locator('.weekpill');
  await expect(pills.first()).toBeVisible();
  const [card, ...boxes] = await group.evaluate((el) => [el, ...el.querySelectorAll('.weekpill')].map((e) => e.getBoundingClientRect().toJSON() as DOMRect));
  for (const pill of boxes) expect(pill.x + pill.width, 'a pill ends inside the group').toBeLessThanOrEqual(card!.x + card!.width + 0.5);
  expect(await spills(pills), 'words outside a pill').toEqual([]);
  await page.screenshot({ path: info.outputPath('pick-new-time-53.png') });
});
