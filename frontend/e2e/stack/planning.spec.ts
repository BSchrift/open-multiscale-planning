import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { go, pane, planCard, seed, syncNow } from '../seed';
import { closeDevices, device, signIn } from './devices';
import { target } from './target';

// Planning as a task, through the backend: two devices starting the same week's planning make one task, and Skip for
// now on one holds on the other.

const t = target();
test.use({ baseURL: `http://localhost:${process.env.STACK_WEB_PORT}` });
test.afterEach(closeDevices);

test('two devices starting planning make one task, and a skip on one holds on the other', async ({ browser }) => {
  // A week's planning task and plan have fixed ids, so on a deployment's shared test user the first run of a week would
  // leave its skip for every later one.
  test.skip(!t.localApi, 'needs: a fresh user each run');
  const run = randomUUID().slice(0, 8);
  const a = await device(browser, `e2e-${run}`);
  const b = await device(browser, `e2e-${run}`);
  await signIn(a.page);
  await signIn(b.page);
  // Something to plan, so Today has its card to plan: the same Inbox item, by its id, on both.
  for (const d of [a, b]) await seed(d.page, [{ type: 'task', id: `inbox-${run}`, fields: { kind: 'inbox', title: 'Rake the leaves' } }]);

  // Each starts the card's week's planning, this week's or from Friday next week's: each makes the task with a block
  // from now, unless it has already synced the other's block, which it never doubles. Either way it's one task.
  const start = async (d: typeof a) => {
    // Once it has the other's block under way, Today shows that rather than the card.
    await go(d.page, 'Today');
    await pane(d.page, 'Today').getByRole('button', { name: /^(Start planning|Keep going)$/ }).first().click();
    await expect(d.page.getByRole('tablist', { name: 'Planning steps' })).toBeVisible();
  };
  await start(a);
  await expect(a.page.getByText(/^Started planning until .*\.$/)).toBeVisible();
  await syncNow(a.page);
  await start(b);
  for (const d of [b, a]) await syncNow(d.page);
  await go(a.page, 'Week', /./);
  await expect(pane(a.page, 'Week').getByRole('button', { name: /^Now, Plan the week of / }).first()).toBeVisible();

  // Save and exit stops both; then the week asks again.
  await go(a.page, 'Today');
  await pane(a.page, 'Today').getByRole('button', { name: 'Keep going' }).click();
  await a.page.getByRole('button', { name: 'Save and exit' }).click();
  for (const d of [a, b]) await syncNow(d.page);

  // Skipped on one, the other stops asking: its card is one line.
  await go(b.page, 'Today');
  await planCard(pane(b.page, 'Today')).getByRole('button', { name: 'Skip for now' }).click();
  await expect(b.page.getByText(/^Skipped planning (this|next) week\.$/)).toBeVisible();
  for (const d of [b, a]) await syncNow(d.page);
  await go(a.page, 'Today');
  await expect(pane(a.page, 'Today').getByRole('region', { name: / not planned$/ })).toBeVisible();
  await expect(planCard(pane(a.page, 'Today'))).toHaveCount(0);
  expect([...a.errors, ...b.errors]).toEqual([]);
});
