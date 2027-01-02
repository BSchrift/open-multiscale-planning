// Every page on phone at the largest text, 53pt, and the usual, 17pt, on the usual screen and the narrowest, and every
// sheet and popup on the narrowest: nothing scrolls sideways, nothing runs off an edge, words stay whole inside their
// buttons and fields, and nothing lies over anything else. A page or a sheet added to the app gets a stop here.
// large-text.spec.ts has what one screen does in particular.

import { expect, test } from './platform';
import type { Page } from '@playwright/test';
import { fits, HOUSE, opens, planned, press, reviewDrawn, start, unplanned } from './fits';
import { addTo, openCurrentPlan, openGoal, openInGoal, pane, planStretch, startPlanningOnToday, textSize } from './seed';
import type { Seed } from './seed';
import { keptSample } from './kept-sample';
import { openStrip, phoneView, pressDay } from './today';
import { skipTutorial } from './setup';

test.use({ timezoneId: 'America/Chicago' });
test.beforeEach(({}, info) => test.skip(info.project.name !== 'phone', "the phone's layout"));

const main = (page: Page) => page.getByRole('navigation', { name: 'Main' });
const tab = (page: Page, name: string) => main(page).getByRole('button', { name: new RegExp(`^${name}`) }).click();
const more = async (page: Page, row: string) => {
  await tab(page, 'More');
  await pane(page, 'More').getByRole('button', { name: new RegExp(`^${row}`) }).click();
};
const step = (page: Page, name: string) => page.getByRole('navigation', { name: 'Planning steps' }).getByRole('button', { name: new RegExp(`^${name}`) }).click();

async function atLargest(page: Page) {
  await textSize(page, 53);
  // The app draws itself again at a new size, which on a slow machine takes a second or more.
  await expect(page.locator('[data-layout]')).toHaveAttribute('data-text', 'large', { timeout: 20_000 });
}

/** Chosen after another block, the one under way goes back to its lane first, and a second press shows what it can do. */
async function stopForNow(page: Page) {
  const stop = page.getByRole('button', { name: 'Stop for now' });
  await expect(async () => {
    await page.getByLabel(/^Now, Collect the sources/).first().press('Enter');
    await expect(stop).toBeVisible({ timeout: 1000 });
  }).toPass();
  await stop.press('Enter');
  await expect(page.getByRole('dialog', { name: 'How much is left?' })).toBeVisible();
}

/** At the largest text a practice's weeks are a list, which opens when asked. At the usual they're on its row. */
async function openWeeks(page: Page) {
  const weeks = page.getByRole('button', { name: /^Last four weeks, / });
  if (await weeks.count()) await weeks.first().press('Enter');
  await expect(page.getByText(/^Oct 19(:|$)/).first()).toBeVisible();
}

type Stop = [name: string, go: (page: Page) => Promise<unknown>, also?: (string | RegExp)[]];

// Each walk loads the app once and stops at one screen after another, going on from the last.
const walks: [name: string, records: Seed[], stops: Stop[]][] = [
  ['Today', planned, [
    ['Today', async () => {}, ['Capture a task']],
    ["Today's week", openStrip],
    // A button in the largest text's list, and a slider on the usual size's hours.
    ['a block chosen', (page) => page.getByLabel(/^Visit the showroom, 4pm to 5pm/).first().press('Enter'), ['Move', 'Details']],
    ['a block to answer', (page) => press(page, /^Bake a test loaf, 9am to 10am/)],
    ['how much is left, and where to start next time', stopForNow],
    ['tasks with no day', (page) => press(page, /^No day yet/)],
    // From another day its count opens Unscheduled rather than Plan today.
    ['another day', (page) => pressDay(page, /^Wed Nov 18/), [/^This week: \d+ unscheduled/]],
    ['Capture, its details open', async (page) => (await press(page, 'Capture a task'), await press(page, 'Add details'))],
    ["Capture's list of places", async (page) => (await press(page, 'Capture a task'), await press(page, 'Add details'), await press(page, /^Send to, /))],
    ['what Capture can make', async (page) => (await press(page, 'Capture a task'), await press(page, /^Make it a…/))],
    ["the week's plan reset, asked first", (page) => phoneView(page, "Reset this week's plan")],
    ['a note from Capture', async (page) => (await press(page, 'Capture a task'), await press(page, /^Make it a…/), await press(page, 'Note'), await press(page, 'Add details'))],
    ['a project from Capture', async (page) => (await press(page, 'Capture a task'), await press(page, /^Make it a…/), await press(page, 'Project'), await press(page, 'Change dates'))],
  ]],
  ['a block not started', planned.map((s) => (s.id === 'x1' ? { ...s, fields: { ...s.fields, start: '2026-11-16T19:50:00Z', started_at: null } } : s)), [
    ['whether it has', (page) => expect(page.getByRole('dialog', { name: 'Have you started?' })).toBeVisible()],
  ]],
  ['Plan', planned, [
    ['Plan', (page) => tab(page, 'Plan')],
    ['the current plan', openCurrentPlan],
    ['a goal', (page) => openGoal(page, HOUSE)],
    ['Add project', (page) => addTo(page, HOUSE, 'Add project')],
    ['Add practice', (page) => addTo(page, HOUSE, 'Add practice')],
  ]],
  ['projects', planned, [
    ['a project', (page) => openInGoal(page, HOUSE, 'Kitchen renovation'), ['Mark done', /^Milestone: Pick the cabinets/, 'Visit the showroom', 'Add task to Pick the cabinets', 'Add milestone']],
    ['a project with an overdue milestone', (page) => openInGoal(page, HOUSE, 'Sort the photo albums')],
    ['its new date', (page) => press(page, 'Update date')],
  ]],
  ['lists', planned, [
    ['the Inbox', (page) => tab(page, 'Inbox'), ['Book the car service']],
    ['some chosen', async (page) => (await press(page, 'Select'), await press(page, 'Select all'))],
    ['One offs', (page) => tab(page, 'One offs'), ['Add one off', 'Change the water filter']],
    ["a one off's popup, a day added", async (page) => (await press(page, 'Paint the fence'), await press(page, 'Add day'), await press(page, 'Add tag'))],
    ["a task's Delete, asked first", async (page) => (await tab(page, 'Inbox'), await press(page, 'Cancel'), await press(page, 'Book the car service'), await press(page, 'Delete task…'))],
    ['Process', (page) => press(page, /^Process \d+ items/), ['Later']],
  ]],
  ['More', planned, [
    ['More', (page) => tab(page, 'More')],
    ['Notes', (page) => more(page, 'Notes'), ['Add note', /^Shops on the high street/]],
    ["a note's Belongs to", async (page) => (await press(page, /^Shops on the high street/), await press(page, /^Belongs to/))],
    ['Analytics', (page) => more(page, 'Analytics')],
    ['this stretch', (page) => press(page, 'This stretch')],
    ['Done', (page) => more(page, 'Done')],
    ['Done, All', (page) => press(page, 'All')],
    ['Settings', (page) => more(page, 'Settings')],
    ['the planning cadence', (page) => press(page, 'Change planning cadence')],
    ['Search', async (page) => (await press(page, 'Search'), await page.getByRole('combobox', { name: 'Search' }).fill('the'))],
  ]],
  ['practices with weeks behind them', [...planned, ...keptSample('2026-11-09')], [
    ['Plan', (page) => tab(page, 'Plan')],
    ['More', (page) => tab(page, 'More')],
    ['Analytics', (page) => more(page, 'Analytics')],
    ["a practice's popup", (page) => press(page, /^Strength, Partly kept/)],
  ]],
  ['planning with weeks behind', [...unplanned, ...keptSample('2026-11-09')], [
    ['Look back', async (page) => (await startPlanningOnToday(page), await expect(page.getByRole('heading', { name: 'Look back' })).toBeVisible())],
    ["a practice's weeks", openWeeks],
    ['one dealt with', (page) => press(page, 'Keep it as it is, Stretching')],
  ]],
  ["a stretch's practices, with weeks behind them", [...planned, ...keptSample('2026-11-09')], [
    ['Practices', async (page) => (await tab(page, 'Plan'), await planStretch(page), await step(page, 'Practices'), await expect(page.getByText(/^\d+ practices, /)).toBeVisible())],
    ["a practice's weeks", openWeeks],
    ['one dealt with', (page) => press(page, 'Keep it as it is, Stretching')],
  ]],
  ['planning a week', unplanned, [
    ['Today, the week not planned', async () => {}],
    ['Inbox', async (page) => (await startPlanningOnToday(page), await step(page, 'Inbox'))],
    ['Pick', (page) => step(page, 'Pick')],
    ["Pick, what's planned", (page) => press(page, /^Planned, \d+ tasks/)],
    ['Schedule', (page) => step(page, 'Schedule')],
    ['Schedule, a time suggested on many days', async (page) => (await press(page, /^All picked tasks/), await page.getByRole('dialog').getByRole('button', { name: 'Running outside' }).first().press('Enter'))],
    ['Review', async (page) => (await step(page, 'Review'), await reviewDrawn(page))],
    ['when to plan the next', (page) => press(page, /^Change when to plan/)],
  ]],
  ['planning a stretch', planned, [
    ['Goals', async (page) => (await tab(page, 'Plan'), await planStretch(page), await step(page, 'Goals'))],
    ...['Practices', 'Projects', 'Inbox', 'Finish'].map((name): Stop => [name, (page) => step(page, name)]),
  ]],
];

// What a screen opens is checked at 320pt alone: it holds less than at 390pt, and opening it all is most of the time taken.
// Each width has a load of its own, since WebKit can keep a row's old height when the window's width changes under it.
for (const [size, width] of [['largest', 390], ['largest', 320], ['usual', 390], ['usual', 320]] as const) {
  for (const [name, records, stops] of walks) {
    test(`at ${width}pt wide and the ${size} text, ${name}${width === 320 ? ', and what it opens,' : ''} fits the screen`, async ({ page }) => {
      test.setTimeout(120_000);
      await page.setViewportSize({ width, height: 844 });
      await start(page, records);
      if (size === 'largest') await atLargest(page);
      const seen = new Set<string>();
      for (const [stop, go, also] of stops) {
        await go(page);
        await fits(page, `${name}, ${stop}`);
        if (width === 320) await opens(page, `${name}, ${stop}`, seen, also);
        // A stop that is a popup is put away for the next: a question or a list in it first, then a change not saved.
        const popup = page.locator('[role=dialog]:visible');
        await expect(async () => {
          if (await popup.count()) await page.keyboard.press('Escape');
          await expect(popup).toHaveCount(0, { timeout: 500 });
        }).toPass();
      }
    });
  }

  test(`at ${width}pt wide and the ${size} text, each step of first-run setup fits the screen`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await page.goto('/');
    if (size === 'largest') await atLargest(page);
    for (const [title, next] of [['Welcome', 'Skip'], ['Calendar and hours', 'Continue'], ["What's on your mind?", null]] as const) {
      await expect(page.getByRole('heading', { name: title })).toBeVisible();
      // Its card is over the page, and is checked in tour/sizes.spec.ts.
      if (title === 'Calendar and hours') await skipTutorial(page);
      await fits(page, title);
      if (next) await press(page, next);
    }
  });
}
