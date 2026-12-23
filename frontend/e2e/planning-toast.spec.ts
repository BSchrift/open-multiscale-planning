import { expect, test } from './platform';
import type { Locator, Page } from '@playwright/test';
import { NOW as PICK_NOW, SAMPLE } from './pick-sample';
import { expectOnTop, openSeeded, startPlanningOnToday, textSize } from './seed';
import type { Seed } from './seed';

// On phone, planning keeps a toast above its bottom bar, and Pick's strip of what needs you sits on top of the room it
// takes. Any press puts the toast away, so the strip drops into its place while the finger is still down, and the release
// lands on whatever has moved under it: the button pressed never gets its click. A press that puts away the green check
// does the same the other way, as the toast waiting behind the check comes in and lifts the strip. Found by
// offline-flows.spec.ts, whose planning test failed now and then as it pressed Place here with Process's check or toast
// still showing. In Schedule the toast takes no room: it sits over the day, above the dock, so one still showing from the
// step before has to move up off the dock's buttons.

test.use({ timezoneId: 'America/Chicago' });

const NOW = new Date('2026-11-02T20:00:00Z'); // Monday 2pm in Chicago, this week not yet planned.
const WEEK = '2026-11-02';

/** Pressed as a finger does: down, then up in the same place, wherever what was pressed has gone. */
async function press(page: Page, button: Locator) {
  const box = (await button.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.up();
}

test('phone: a toast from the step before moves up off Schedule’s dock, whose buttons take the first press', async ({ page }, info) => {
  test.skip(info.project.name !== 'phone', 'The toast holds the layout in the phone flow only');
  await page.clock.install({ time: NOW });
  await openSeeded(page, [
    { type: 'project', id: 'p', fields: { title: 'Write the report', state: 'active', start: '2026-10-01', end: '2026-12-31' } },
    { type: 'task', id: 't1', fields: { kind: 'project', project_id: 'p', title: 'Write chapter one', estimate_min: 120 } },
    { type: 'week_pick', id: `pick:${WEEK}:t1`, fields: { week_start: WEEK, task_id: 't1', minutes: 120 } },
    { type: 'task', id: 'i1', fields: { kind: 'inbox', title: 'Rake the leaves' } },
  ]);
  await startPlanningOnToday(page);
  await page.getByRole('button', { name: 'Process 1 item' }).click();
  await page.getByRole('dialog', { name: 'Process Inbox' }).getByRole('button', { name: /^Where it goes/ }).click();
  await page.getByRole('dialog', { name: 'Where it goes' }).getByRole('option', { name: 'Write the report' }).click();
  await page.getByRole('dialog', { name: 'Process Inbox' }).getByRole('button', { name: 'Add to Write the report', exact: true }).click();
  // The toast stays while the pointer rests on it, and keys don't put it away, so it's still there in Schedule.
  const toast = page.locator('.toast');
  await toast.hover();
  const steps = page.getByRole('navigation', { name: 'Planning steps' });
  await steps.getByRole('button', { name: 'Schedule' }).focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: 'All picked tasks, 0 of 1 placed' })).toBeVisible();
  await expect(toast).toBeVisible();
  const placeHere = page.getByRole('button', { name: 'Place here' });
  await expectOnTop(placeHere);
  await press(page, placeHere);
  await expect(page.getByRole('button', { name: 'All picked tasks, 1 of 1 placed' })).toBeVisible();
});

test('phone: a press that puts a toast away still presses the button that moves as it goes', async ({ page }, info) => {
  test.skip(info.project.name !== 'phone', 'The toast holds the layout in the phone flow only');
  await page.clock.install({ time: PICK_NOW });
  await openSeeded(page, SAMPLE);
  await startPlanningOnToday(page);
  await page.getByRole('button', { name: 'Continue to picking tasks' }).click();
  await page.getByRole('checkbox', { name: 'Mark done: Collect the sources' }).click();
  const toast = page.locator('.toast');
  await expect(toast).toContainText('Collect the sources done.');
  const show = page.getByRole('button', { name: /^Show the \d+ that need you/ });
  const held = (await show.boundingBox())!.y;
  await press(page, show);
  await expect(page.getByRole('dialog', { name: /^Need you/ })).toBeVisible();
  // The toast went with the press, and the strip dropped into its room.
  await expect(toast).toHaveCount(0);
  expect((await show.boundingBox())!.y).toBeGreaterThan(held + 40);
});

const CHOICES = ['Place here', 'Leave unscheduled', 'Remove from this week', 'Place later'] as const;

/** Which of Schedule's four choices a message is over, wherever the step is scrolled to bring each into view. */
async function covered(page: Page): Promise<string[]> {
  const found: string[] = [];
  for (const name of CHOICES) {
    for (const block of ['start', 'center', 'end'] as const) {
      await page.locator('.schchoices').getByRole('button', { name }).evaluate((el, block) => el.scrollIntoView({ block }), block);
      const over = () =>
        page.evaluate(() =>
          [...document.querySelectorAll('.toast, .pktoast')].flatMap((message) => {
            const m = message.getBoundingClientRect();
            return [...document.querySelectorAll('.schchoices .btn')].flatMap((button) => {
              const b = button.getBoundingClientRect();
              return Math.min(m.right, b.right) - Math.max(m.left, b.left) > 0.5 && Math.min(m.bottom, b.bottom) - Math.max(m.top, b.top) > 0.5 ? [button.textContent!] : [];
            });
          }),
        );
      // The message moves on the scroll's own event, which comes with the next frame.
      await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
      found.push(...(await over()).map((button) => `${button}, scrolled to ${name} at the ${block}`));
    }
  }
  return found;
}

for (const size of [17, 53]) {
  test(`phone: at ${size === 17 ? 'the usual' : 'the largest'} text, no message covers Schedule’s four choices, from Pick or after each one, and each takes the first press`, async ({ page }, info) => {
    test.skip(info.project.name !== 'phone', 'The dock is the phone layout');
    test.setTimeout(90_000);
    const titles = ['One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve'].map((n) => `Chapter ${n}`);
    await page.clock.install({ time: NOW });
    await openSeeded(page, [
      { type: 'project', id: 'p', fields: { title: 'Write the report', state: 'active', start: '2026-10-01', end: '2026-12-31' } },
      ...titles.map((title, i): Seed => ({ type: 'task', id: `t${i}`, fields: { kind: 'project', project_id: 'p', title, estimate_min: 60 } })),
      ...titles.map((_, i): Seed => ({ type: 'week_pick', id: `pick:${WEEK}:t${i}`, fields: { week_start: WEEK, task_id: `t${i}`, minutes: 60 } })),
    ]);
    await startPlanningOnToday(page);
    if (size !== 17) await textSize(page, size);
    // Each message stays until a tap, as in the iPhone tests that ask, so a slow run still finds it showing.
    await page.evaluate(() => void ((window as { multiscaleToastsStay?: boolean }).multiscaleToastsStay = true));
    // Steps are opened by keys, which leave a message showing.
    const step = async (name: string) => {
      await page.getByRole('navigation', { name: 'Planning steps' }).getByRole('button', { name: new RegExp(`^${name}`) }).focus();
      await page.keyboard.press('Enter');
    };
    const [toast, message, dock] = [page.locator('.toast'), page.locator('.pktoast'), page.locator('.flowdock')];
    const choose = async (name: (typeof CHOICES)[number]) => {
      const was = await dock.getByRole('group').getAttribute('aria-label');
      const button = page.locator('.schchoices').getByRole('button', { name });
      await button.scrollIntoViewIfNeeded();
      await expectOnTop(button);
      await press(page, button);
      if (name === 'Remove from this week') await page.getByRole('dialog', { name: /^Remove .* from this week$/ }).getByRole('button', { name: 'Remove', exact: true }).click();
      await expect(dock.getByRole('group')).not.toHaveAttribute('aria-label', was!);
      await expect(message).toBeVisible();
      // What it says is on the screen, Undo and all, at any text size.
      await expect(message.getByRole('button', { name: 'Undo' })).toBeInViewport({ ratio: 1 });
    };

    for (const [i, name] of CHOICES.entries()) {
      await step('Pick');
      await page.getByRole('checkbox', { name: `Mark done: ${titles[11 - i]}` }).click();
      await expect(toast).toContainText('done.');
      await step('Schedule');
      await expect(toast).toBeVisible();
      expect(await covered(page), `from Pick, before ${name}`).toEqual([]);
      await choose(name);
      expect(await covered(page), `after ${name}`).toEqual([]);
    }
    // One after another, each pressed with the last one's message still up.
    for (const name of CHOICES) {
      await expect(message).toBeVisible();
      await choose(name);
      expect(await covered(page), `after ${name}, again`).toEqual([]);
    }
  });
}
