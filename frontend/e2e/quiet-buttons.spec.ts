import { expect, test } from './platform';
import type { Page } from '@playwright/test';
import { openCards, openCurrentPlan, openGoal, openInGoal, openProjectPopup, openSeeded, pane, screenStill, settled, startPlanningOnToday } from './seed';
import type { Seed } from './seed';
import { NOW, SAMPLE } from './pick-sample';

// The quiet button, on every screen that has one: its hover, its press and its focus ring reach as far before its words
// as after them, and over nothing beside it, while its words still start in line with the text above.

test.use({ timezoneId: 'America/Chicago' });

const records: Seed[] = [
  ...SAMPLE,
  { type: 'objective', id: 'home', fields: { title: 'A good home', state: 'active' } },
  { type: 'project', id: 'porch', fields: { title: 'Fix the porch', objective_id: 'home', state: 'active', start: '2026-10-01', end: '2026-12-20' } },
  { type: 'milestone', id: 'boards', fields: { project_id: 'porch', title: 'New boards down', due: '2026-12-04' } },
  { type: 'task', id: 'po1', fields: { kind: 'project', project_id: 'porch', milestone_id: 'boards', title: 'Buy the boards', estimate_min: 60, tags: ['errands'] } },
  { type: 'task', id: 'in1', fields: { kind: 'inbox', title: 'Ask about the parking permit', tags: ['errands'], notes: 'The form is on the council site.\n'.repeat(6) } },
  { type: 'task', id: 'in2', fields: { kind: 'inbox', title: 'Look for a bigger desk' } },
  { type: 'task', id: 'day1', fields: { kind: 'one_off', title: 'Water the plants', estimate_min: 15, schedule: { type: 'once', from: '2026-11-16' } } },
  { type: 'task', id: 'day2', fields: { kind: 'one_off', title: 'Post the parcel', estimate_min: 15, done_at: '2026-11-16T17:00:00Z', schedule: { type: 'once', from: '2026-11-16' } } },
];

// These are lines of a list as wide as it is, whose words line up with the rows over them, so their hover is the line.
const LINES = '.dladd, .taskfoot, .dlnoday, .tdcal';

/** Each quiet button showing: the room round its words, and any other button it covers. */
const quiet = (page: Page) =>
  page.evaluate((lines) => {
    // With a dialog open, what's in it: the page behind it can't be pressed.
    const dialog = [...document.querySelectorAll('[aria-modal="true"]')].filter((d) => d.checkVisibility()).at(-1);
    const seen = [...(dialog ?? document).querySelectorAll<HTMLElement>('button')].filter((b) => b.checkVisibility({ visibilityProperty: true }) && b.getBoundingClientRect().width > 1 && !b.closest('[inert], [aria-hidden="true"]'));
    return seen
      .filter((b) => b.classList.contains('plain') && !b.closest(lines))
      .map((b) => {
        const words = document.createRange();
        words.selectNodeContents(b);
        const [r, w] = [b.getBoundingClientRect(), words.getBoundingClientRect()];
        const near = b.parentElement!.parentElement!;
        // But for the heading that folds a day's list, a button as wide as the list, which "3 more" and "1 done" sit on.
        const covers = seen.filter((o) => o !== b && near.contains(o) && !o.matches('.dlfold')).find((o) => {
          const q = o.getBoundingClientRect();
          return Math.min(r.right, q.right) - Math.max(r.left, q.left) > 0.5 && Math.min(r.bottom, q.bottom) - Math.max(r.top, q.top) > 0.5;
        });
        return { name: b.getAttribute('aria-label') ?? b.textContent!, before: w.left - r.left, after: r.right - w.right, at: w.left, covers: covers && (covers.getAttribute('aria-label') ?? covers.textContent) };
      });
  }, LINES);

const found = new Set<string>();
async function centred(page: Page, where: string) {
  await screenStill(page);
  await settled(page);
  const all = await quiet(page);
  for (const b of all) found.add(b.name);
  expect(all.filter((b) => Math.abs(b.before - b.after) > 1.5 || b.covers), where).toEqual([]);
}

test('quiet buttons are centred on their words and clear of what is beside them, on every screen', async ({ page }, info) => {
  test.setTimeout(120_000);
  const phone = info.project.name === 'phone';
  await page.clock.install({ time: NOW });
  await openSeeded(page, records);
  const nav = page.getByRole('navigation', { name: 'Main' });
  const go = async (name: string) => {
    await nav.getByRole('button', { name: new RegExp(`^${name}`) }).click();
    await expect(pane(page, name)).toBeVisible();
  };

  await centred(page, 'Today');
  await go('Inbox');
  await centred(page, 'the Inbox');
  // With a tag chosen, its button is outlined and Show all follows it.
  await pane(page, 'Inbox').getByRole('button', { name: 'Filter by tag, showing all' }).click();
  await page.getByRole('option', { name: /^#errands/ }).click();
  await centred(page, 'the tag picker');
  await (phone ? page.getByRole('dialog', { name: 'Tags' }).getByRole('button', { name: 'Close' }).click() : page.keyboard.press('Escape'));
  await centred(page, 'the Inbox with a tag chosen');
  await pane(page, 'Inbox').getByRole('button', { name: 'Show all' }).click();

  // Process, on an item with a long description, once a project is picked for it: Show all, the pencil and Change.
  await pane(page, 'Inbox').getByRole('button', { name: 'Process Ask about the parking permit' }).focus();
  await page.keyboard.press('Enter');
  const card = page.getByRole('dialog', { name: 'Process Inbox' });
  if (phone) await card.getByRole('button', { name: /^Where it goes/ }).click();
  await page.getByRole('combobox', { name: 'Where it goes' }).fill('Fix the porch');
  await (phone ? page.getByRole('option', { name: /^Fix the porch/ }).click() : page.keyboard.press('Enter'));
  await expect(card.getByRole('button', { name: /^Change milestone/ })).toBeVisible();
  await expect(card.getByRole('button', { name: 'Show all of the description' })).toBeVisible();
  await centred(page, 'Process');
  await card.getByRole('button', { name: 'Exit' }).click();

  await openCards(page);
  await centred(page, 'Plan');
  await openCurrentPlan(page);
  await centred(page, 'the current plan');
  await openGoal(page, 'A good home');
  await centred(page, 'a goal');

  if (!phone) {
    await go('Week');
    await centred(page, 'Week');
    await go('Done');
    await centred(page, 'Done');
  }

  // A task's popup, and adding a one off, where Add day and Add time are flush with the labels over them.
  if (phone) {
    await nav.getByRole('button', { name: 'More' }).click();
    await page.getByRole('button', { name: /^One offs/ }).click();
  } else await go('One offs');
  await centred(page, 'One offs');
  await pane(page, 'One offs').getByRole('button', { name: 'Paint the fence' }).first().click();
  await expect(page.getByRole('dialog', { name: 'Paint the fence' })).toBeVisible();
  await centred(page, "a task's popup");
  await page.getByRole('dialog', { name: 'Paint the fence' }).getByRole('button', { name: 'Cancel' }).click();

  await go('Today');
  await startPlanningOnToday(page);
  await centred(page, "weekly planning's Inbox");
  const steps = page.getByRole('navigation', { name: 'Planning steps' });
  await steps.getByRole('button', { name: /Pick/ }).click();
  await centred(page, 'Pick');
  await page.getByRole('button', { name: /^(?!Add).* this week: Collect the sources$/ }).click();
  await centred(page, "Pick's day and time");
  await page.keyboard.press('Escape');
  await steps.getByRole('button', { name: /Schedule/ }).click();
  await centred(page, 'Schedule');
  await steps.getByRole('button', { name: /Review/ }).click();
  await expect(page.getByRole('button', { name: /^Change when to plan/ })).toBeVisible();
  await centred(page, 'Review');
  expect(found.size).toBeGreaterThan(8);
});

// Its task still on Choose, closing a project asks where that goes, with Back at the start of the dialog's foot.
test("closing a project's Back is a quiet button like the rest", async ({ page }) => {
  await page.clock.install({ time: NOW });
  await openSeeded(page, records);
  await openInGoal(page, 'A good home', 'Fix the porch');
  await (await openProjectPopup(page, 'Fix the porch')).getByRole('button', { name: 'Mark done', exact: true }).click();
  await page.getByRole('button', { name: 'Yes, mark done' }).click();
  await expect(page.getByRole('button', { name: 'Back', exact: true })).toBeVisible();
  await centred(page, 'closing a project');
});
