// Where to start next time: written as a block stops part-way or in the task's popup, and shown until Start is pressed, on
// the block and in "Have you started?". Each rule is in core/startWith.test.ts and Today's component tests; here is the
// way through it in a browser, at both sizes, with its text field and the phone's list.

import { expect, test } from './platform';
import type { Page } from '@playwright/test';
import { expectTapTarget, openSeeded, pane, readRecord } from './seed';
import type { Seed } from './seed';
import { openBlock, phoneView, showNow } from './today';

test.use({ timezoneId: 'America/Chicago' });

const NOW = new Date('2026-11-02T20:00:00Z'); // Monday 2pm in Chicago.
const at = (time: string) => {
  const [h, m] = time.split(':').map(Number);
  return new Date(Date.UTC(2026, 10, 2, h! + 6, m ?? 0)).toISOString().replace('.000Z', 'Z');
};
const LINE = 'Describe the steps down to the harbour';
const task = (fields = {}): Seed => ({ type: 'task', id: 't1', fields: { kind: 'project', project_id: 'p', title: 'Write the coast chapter', estimate_min: 180, notes: 'Two pages.', ...fields } });
const records: Seed[] = [
  { type: 'week_plan', id: 'week:2026-11-02', fields: { week_start: '2026-11-02', finished_at: at('08:00') } },
  { type: 'project', id: 'p', fields: { title: 'Write the guide', state: 'active', start: '2026-10-01', end: '2026-12-31' } },
];
const block = (id: string, from: string, to: string, extra: Record<string, unknown> = {}): Seed => ({ type: 'time_block', id, fields: { task_id: 't1', start: at(from), end: at(to), tz: 'America/Chicago', ...extra } });

async function open(page: Page, seeds: Seed[]) {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.clock.install({ time: NOW });
  await openSeeded(page, [...records, ...seeds]);
  await page.clock.setFixedTime(NOW);
  return errors;
}

test('Stop for now asks where to start next time, Undo puts back the old line with the answer, and the next block says the new one', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  const errors = await open(page, [task({ start_with: 'The first beach' }), block('b1', '13:00', '14:30', { started_at: at('13:00') }), block('b2', '16:00', '17:00')]);
  const now = await showNow(page, phone);
  await expect(now.getByRole('button', { name: 'Stop for now' })).toBeVisible();
  // Under way, it says nothing of where to start.
  await expect(now.getByText(/^Start with/)).toHaveCount(0);
  const question = page.getByRole('dialog', { name: 'How much is left?' });
  const field = question.getByRole('textbox', { name: 'Next time, start with' });
  const stop = async () => {
    await now.getByRole('button', { name: 'Stop for now' }).click();
    await expect(field).toHaveValue('The first beach');
    await field.fill(LINE);
    // Enter saves on a computer. On phone Return only puts the keyboard away.
    await field.press('Enter');
    if (phone) {
      await expect(field).not.toBeFocused();
      await question.getByRole('button', { name: 'Save' }).click();
    }
    // The one that's up: stopped a second time, the first answer's can still be on its way out with the same words.
    await expect(page.locator('.toast')).toContainText('Stopped after 1h. Added to Unscheduled.');
    await expect.poll(() => readRecord(page, 'task', 't1')).toMatchObject({ start_with: LINE, notes: 'Two pages.' });
  };
  await stop();
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect.poll(() => readRecord(page, 'task', 't1')).toMatchObject({ start_with: 'The first beach', notes: 'Two pages.' });
  await expect.poll(async () => (await readRecord(page, 'time_block', 'b1'))?.ended_at).toBeNull();

  // Stopped again, the next block of the same task has it, on the phone's card and the computer's.
  await showNow(page, phone);
  await stop();
  if (phone) await page.getByRole('slider', { name: /^Write the coast chapter, 4pm to 5pm/ }).tap();
  const next = phone ? page.locator('.cev.raised:not(.settling)') : page.getByRole('region', { name: 'Current block' });
  await expect(next.getByText(`Start with: ${LINE}`)).toBeVisible();
  expect(errors).toEqual([]);
});

test("written in the task's popup, it's in Have you started? and on the block, and goes once Start is pressed", async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  const errors = await open(page, [task(), block('b1', '13:50', '15:00')]);
  const check = page.getByRole('dialog', { name: 'Have you started?' });
  await expect(check.getByText('Set to start 10 minutes ago')).toBeVisible();
  await expect(check.getByText(/^Start with/)).toHaveCount(0);

  // Its name opens the popup, over the question.
  await check.getByRole('button', { name: 'Write the coast chapter' }).click();
  const popup = page.getByRole('dialog', { name: 'Write the coast chapter' });
  const field = popup.getByRole('textbox', { name: 'Next time, start with' });
  await field.scrollIntoViewIfNeeded();
  if (phone) await expectTapTarget(field);
  await field.fill(LINE);
  await popup.getByRole('button', { name: 'Save' }).click();
  await expect(popup).toHaveCount(0);

  await expect(check.getByText(`Start with: ${LINE}`)).toBeVisible();
  await check.getByRole('button', { name: 'Close' }).or(check.getByRole('button', { name: 'Ask again in 10 minutes' })).first().click();
  const now = await showNow(page, phone);
  await expect(now.getByText(`Start with: ${LINE}`)).toBeVisible();
  if (phone) {
    // And in the day's list.
    await phoneView(page, 'Show as a list');
    await expect(page.locator('.tdlist .rcin').getByText(`Start with: ${LINE}`)).toBeVisible();
    await phoneView(page, 'Show as a calendar');
    await showNow(page, phone);
  }
  await now.getByRole('button', { name: 'Start', exact: true }).click();
  await expect(now.getByRole('button', { name: 'Mark done now' })).toBeVisible();
  await expect(now.getByText(/^Start with/)).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("a block's popup on Week has it", async ({ page }, info) => {
  test.skip(info.project.name === 'phone', "the phone has no Week page: Today draws the week, whose blocks open the same popup");
  await open(page, [task({ start_with: LINE }), block('b2', '16:00', '17:00')]);
  await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'Week' }).click();
  await openBlock(page, pane(page, 'Week').getByRole('button', { name: /^Write the coast chapter, Mon Nov 2, 4pm to 5pm/ }), false);
  await expect(page.getByRole('dialog', { name: 'Write the coast chapter' }).getByRole('textbox', { name: 'Next time, start with' })).toHaveValue(LINE);
});
