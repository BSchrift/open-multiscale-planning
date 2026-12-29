import { expect, onMac, test } from './platform';
import type { Page } from '@playwright/test';
import { formatClock } from '../src/core/clock';
import { expectOnTop, expectTapTarget, grabMouse, openSeeded, overNowLine, planCard, saved, settled, skipPlanningOnToday, still, touchDrag, wobblyClick } from './seed';
import type { Seed } from './seed';
import { askOnBlock, nowCard, openBlock, phoneView, showNow, todayRead, waitingSheet } from './today';

test.use({ timezoneId: 'America/Chicago' });

const NOW = new Date('2026-11-02T20:00:00Z'); // Monday 2pm in Chicago.
const at = (time: string) => {
  const [h, m] = time.split(':').map(Number);
  // Chicago is six hours behind UTC in November.
  return new Date(Date.UTC(2026, 10, 2, h! + 6, m ?? 0)).toISOString().replace('.000Z', 'Z');
};

const planned: Seed = { type: 'week_plan', id: 'week:2026-11-02', fields: { week_start: '2026-11-02', finished_at: at('08:00') } };
const report: Seed = { type: 'task', id: 't1', fields: { kind: 'project', project_id: 'p', title: 'Write the report', estimate_min: 180 } };
const fence: Seed = { type: 'task', id: 't2', fields: { kind: 'one_off', title: 'Paint the fence', estimate_min: 30 } };
const block = (id: string, task: string, from: string, to: string, extra: Record<string, unknown> = {}): Seed => ({
  type: 'time_block',
  id,
  fields: { task_id: task, start: at(from), end: at(to), tz: 'America/Chicago', ...extra },
});

async function open(page: Page, records: Seed[]) {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.clock.install({ time: NOW });
  await openSeeded(page, records);
  return errors;
}

test('the Now card: Start counts down, Mark done now frees the time, and Undo puts it back', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  const errors = await open(page, [planned, report, fence, block('b1', 't1', '13:58', '15:00'), block('b2', 't2', '16:00', '17:00')]);
  // On phone, the block raised on the day: its times after the word Now, and its name.
  const now = await showNow(page, phone);
  const times = (range: string) => now.getByText(phone ? range : `Now, ${range}`);
  await expect(times('1:58pm to 3pm')).toBeVisible();
  await (phone ? expect(now).toContainText('Write the report') : expect(now.getByRole('heading', { name: 'Write the report' })).toBeVisible());

  const start = now.getByRole('button', { name: 'Start', exact: true });
  if (phone) await expectTapTarget(start);
  await start.click();
  if (phone) await expect(now.getByText(/ left$/)).toBeVisible();
  else {
    await expect(now.getByText('In progress, time left')).toBeVisible();
    await expect(now.getByRole('timer')).toHaveText(/^5\d:\d\d$/);
  }

  const done = now.getByRole('button', { name: 'Mark done now' });
  if (phone) await expectTapTarget(done);
  await done.click();
  await expect(page.getByText("Marked done. You're free until 4pm.")).toBeVisible();
  // On phone the now line says it, with the next block marked Next on the day.
  await expect((phone ? page : now).getByText('Free until 4pm', { exact: true })).toBeVisible();
  await page.screenshot({ path: info.outputPath('today-free.png') });

  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(times('1:58pm to 3pm')).toBeVisible();
  expect(errors).toEqual([]);
});

/**
 * Before the app loads: holds back the week Unscheduled reads, in the app's database worker (src/platform/web.ts), until
 * letWeek(), and notes where the day is in each frame it's seen in.
 */
function slowWeek() {
  const w = window as unknown as { tops: Set<number>; letWeek(): void };
  w.tops = new Set();
  let held: (() => void)[] | null = [];
  w.letWeek = () => {
    const posts = held ?? [];
    held = null;
    for (const post of posts) post();
  };
  window.Worker = class extends window.Worker {
    constructor(url: string | URL, options?: WorkerOptions) {
      super(url, options);
      const post = this.postMessage.bind(this) as (message: unknown) => void;
      this.postMessage = ((message: { sql?: string }) => {
        // Today's own read asks for the picks of no week.
        if (held && message.sql?.includes("type = 'week_pick'") && JSON.stringify(message).includes('2026-11-02')) held.push(() => post(message));
        else post(message);
      }) as Worker['postMessage'];
    }
  };
  const look = () => {
    const day = document.querySelector('[aria-label="Today\'s timeline"]');
    if (day?.checkVisibility({ opacityProperty: true })) w.tops.add(Math.round(day.getBoundingClientRect().top));
    requestAnimationFrame(look);
  };
  requestAnimationFrame(look);
}

test('opened again, the day is there at once and stays put as Unscheduled and the row to plan a stretch come in over it, however long the week takes to read', async ({ page }, info) => {
  test.skip(info.project.name === 'phone', "the phone's Today draws its day once its week is read");
  test.skip(onMac, "the Mac app's database isn't in the page's worker");
  await page.clock.setFixedTime(NOW);
  const picked = ['Fix the gate', 'Return the drill', 'Order the seeds'].flatMap((title, i): Seed[] => [
    { type: 'task', id: `o${i}`, fields: { kind: 'one_off', title, estimate_min: 30 } },
    { type: 'week_pick', id: `pick:2026-11-02:o${i}`, fields: { week_start: '2026-11-02', task_id: `o${i}`, minutes: 30 } },
  ]);
  await openSeeded(page, [planned, report, block('b1', 't1', '15:00', '16:00'), ...picked]);
  const unscheduled = page.getByRole('region', { name: 'Unscheduled' });
  const stretch = page.getByRole('region', { name: 'Plan your first stretch' });
  await expect(unscheduled).toContainText('Order the seeds');
  await expect(stretch).toBeVisible();

  await page.addInitScript(slowWeek);
  await page.reload();
  await expect(page.getByRole('region', { name: "Today's timeline" })).toBeVisible();
  await expect(unscheduled).toHaveCount(0);
  await page.evaluate(() => (window as unknown as { letWeek(): void }).letWeek());
  await expect(unscheduled).toContainText('Order the seeds');
  await expect(stretch).toBeVisible();
  await still(page);
  expect(await page.evaluate(() => [...(window as unknown as { tops: Set<number> }).tops]), 'where the day was in each frame').toHaveLength(1);
});

test('the time-spent ring pauses and resumes the block under way, each with a toast, and a tap soon after Resume takes it back', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  const shot = (name: string) => page.screenshot({ path: info.outputPath(`${name}-${info.project.name}.png`) });
  const errors = await open(page, [planned, report, fence, block('b1', 't1', '13:38', '14:38', { started_at: at('13:38') }), block('b2', 't2', '16:00', '17:00')]);
  await page.clock.setFixedTime(NOW);
  // On phone, the block raised on the day carries the ring and its time left; the countdown and the ring's key are
  // desktop's Now card's.
  const now = await showNow(page, phone);
  const times = (range: string) => now.getByText(phone ? range : `Now, ${range}`);

  const ring = now.getByRole('button', { name: 'Pause, 22 minutes spent, 37% of the block' });
  await expect(ring).toBeVisible();
  // The middle shows the percent; the name says the time spent as well.
  await expect(ring).toHaveText('37%');
  await shot('ring-under-way');
  if (phone) {
    await expect(now.getByText('38 min left')).toBeVisible();
    await expectTapTarget(ring);
  } else {
    await expect(now.getByRole('timer')).toHaveText('38:00');
    const key = now.getByRole('button', { name: 'What the ring means' });
    await key.click();
    const words = page.getByRole('dialog', { name: 'What the ring means' });
    await expect(words).toContainText(/Tap the ring or press (Alt\+|⌥)P to pause the countdown/);
    await shot('ring-key');
    await page.keyboard.press('Escape');
    await expect(words).toHaveCount(0);
  }

  await ring.click();
  const resume = now.getByRole('button', { name: 'Resume, 22 minutes spent, 37% of the block' });
  // Focus stays on the ring. WebKit doesn't focus a button on a tap, so there's none to keep on phone.
  await (phone ? expect(resume).toBeVisible() : expect(resume).toBeFocused());
  await expect(now.getByText(phone ? 'Paused, 38 min left' : 'Ends at 2:38pm unless you resume.')).toBeVisible();
  const toast = page.locator('.toast');
  await expect(toast).toContainText('Paused Write the report');
  await expect(toast.getByRole('button', { name: 'Undo' })).toBeVisible();
  await shot('pause-toast');
  await page.clock.setFixedTime(NOW.getTime() + 6 * 60_000);
  if (!phone) {
    await expect(now.getByText('Paused for 6 min')).toBeVisible();
    await expect(now.getByRole('timer')).toHaveText('38:00');
  }
  await shot('ring-paused');

  // Resume moves the end on by the pause and says so, in the toast's one place: a tap on the ring straight after
  // takes it back, and Pause's toast takes the place of Resume's.
  await now.getByRole('button', { name: /^Resume, / }).click();
  await expect(times('1:38pm to 2:44pm')).toBeVisible();
  await expect(now.getByRole('button', { name: /^Pause, 22 minutes spent/ })).toBeVisible();
  await expect(toast).toHaveCount(1);
  await expect(toast).toHaveText(/^Resumed\. It now ends at 2:44pm\.\s*Undo$/);
  await shot('ring-resumed');
  await now.getByRole('button', { name: /^Pause, / }).click();
  await expect(times('1:38pm to 2:38pm')).toBeVisible();
  if (!phone) await expect(now.getByText('Paused for 6 min')).toBeVisible();
  await expect(toast).toHaveCount(1);
  await expect(toast).toContainText('Paused Write the report');
  expect(errors).toEqual([]);
});

test("on desktop, P pauses and resumes the block under way, and each toast's Undo takes back what it did", async ({ page }, info) => {
  test.skip(info.project.name === 'phone', 'P is a desktop key');
  // P alone needs Settings' single keys on (WCAG 2.1.4); Alt+P works without.
  await page.addInitScript(() => localStorage.setItem('multiscale.processKeys', 'true'));
  const errors = await open(page, [planned, report, block('b1', 't1', '13:38', '14:38', { started_at: at('13:38') })]);
  await page.clock.setFixedTime(NOW);
  const now = page.getByRole('region', { name: 'Current block' });
  await expect(now.getByRole('button', { name: /^Pause, / })).toHaveAttribute('aria-keyshortcuts', 'P Alt+P');

  await page.keyboard.press('p');
  await expect(now.getByRole('button', { name: /^Resume, / })).toBeVisible();
  await expect(page.locator('.toast')).toContainText('Paused Write the report');
  await page.screenshot({ path: info.outputPath('pause-key-desktop.png') });
  await page.clock.setFixedTime(NOW.getTime() + 6 * 60_000);
  await page.locator('.toast').getByRole('button', { name: 'Undo' }).click();
  await expect(now.getByRole('button', { name: /^Pause, / })).toBeVisible();
  await expect(now.getByText('Now, 1:38pm to 2:38pm')).toBeVisible();

  await page.keyboard.press('p');
  await expect(now.getByRole('button', { name: /^Resume, / })).toBeVisible();
  await page.clock.setFixedTime(NOW.getTime() + 12 * 60_000);
  await page.keyboard.press('p');
  await expect(now.getByText('Now, 1:38pm to 2:44pm')).toBeVisible();
  // No tap put Pause's toast away, so Resume's takes its place, and its Undo puts the pause back with the old end.
  const toast = page.locator('.toast');
  await expect(toast).toHaveCount(1);
  await expect(toast).toContainText('Resumed. It now ends at 2:44pm.');
  await page.screenshot({ path: info.outputPath('resume-key-desktop.png') });
  await toast.getByRole('button', { name: 'Undo' }).click();
  await expect(now.getByRole('button', { name: /^Resume, / })).toBeVisible();
  await expect(now.getByText('Now, 1:38pm to 2:38pm')).toBeVisible();
  await expect(now.getByText('Paused for 6 min')).toBeVisible();
  await expect(toast).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('the ring changes without animating under reduced motion, and reads in dark mode', async ({ page }, info) => {
  await page.emulateMedia({ reducedMotion: 'reduce', colorScheme: 'dark' });
  const errors = await open(page, [planned, report, block('b1', 't1', '13:38', '14:38', { started_at: at('13:38') })]);
  await page.clock.setFixedTime(NOW);
  // On phone, the ring is in the card a tap on the block in progress shows.
  await showNow(page, info.project.name === 'phone');
  // The app's reduced-motion rule cuts every transition to a hundredth of a millisecond.
  expect(await page.locator('.spentring .rfill').evaluate((el) => parseFloat(getComputedStyle(el).transitionDuration))).toBeLessThan(0.001);
  await page.screenshot({ path: info.outputPath(`ring-dark-${info.project.name}.png`) });
  await page.getByRole('button', { name: /^Pause, / }).click();
  await expect(page.getByRole('button', { name: /^Resume, / })).toBeVisible();
  await page.screenshot({ path: info.outputPath(`ring-dark-paused-${info.project.name}.png`) });
  expect(errors).toEqual([]);
});

test('a pause running to the end asks the end question, whose Resume runs into the next block and offers the shift', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  const paused = block('b1', 't1', '13:00', '13:50', { started_at: at('13:00'), paused_at: at('13:22') });
  const errors = await open(page, [planned, report, fence, paused, block('b2', 't2', '14:15', '14:45')]);
  await page.clock.setFixedTime(NOW);
  // On phone the block asks on itself, raised on the day.
  const prompt = phone ? await askOnBlock(page, /^Write the report, 1pm to 1:50pm/) : page.getByRole('dialog', { name: 'Block ended' });
  if (!phone) await expect(prompt.getByText('22m spent. Paused at 1:22pm.')).toBeVisible();
  await expect(prompt.getByRole('button', { name: /Still going/ })).toHaveCount(0);
  await page.screenshot({ path: info.outputPath(`end-paused-${info.project.name}.png`) });
  await prompt.getByRole('button', { name: 'Resume, 28m left' }).click();
  // The toast first: on phone, the tap that shows the block's card puts it away.
  await expect(page.locator('.toast')).toContainText('Resumed. It now ends at 2:28pm.');
  const now = await showNow(page, phone);
  await expect(now.getByText(phone ? '1pm to 2:28pm' : 'Now, 1pm to 2:28pm')).toBeVisible();
  await expect(now.getByRole('button', { name: 'Pause, 22 minutes spent, 44% of the block' })).toBeVisible();

  await expect(page.getByText('Paint the fence conflicts with Write the report.')).toBeVisible();
  await page.getByRole('button', { name: 'Shift rest of today' }).click();
  const panel = page.getByRole('region', { name: 'Shift rest of today' });
  await expect(panel.getByRole('listitem').first()).toContainText('now 2:28pm to 2:58pm');
  await page.screenshot({ path: info.outputPath(`resume-shift-${info.project.name}.png`) });
  await panel.getByRole('button', { name: 'Apply' }).click();
  await expect(page.getByText('Rest of today shifted.')).toBeVisible();
  await expect(page.getByRole(phone ? 'slider' : 'button', { name: /^Paint the fence, 2:28pm to 2:58pm/ })).toBeVisible();
  expect(errors).toEqual([]);
});

test('a finished block asks how it went; Partly sets the time left and it waits in Unscheduled', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  const errors = await open(page, [planned, report, block('b1', 't1', '12:00', '13:00')]);
  // On phone the block asks on itself, raised on the day.
  const prompt = phone ? await askOnBlock(page, /^Write the report, 12pm to 1pm/) : page.getByRole('dialog', { name: 'Block ended' });
  await expect(prompt.getByText('Write the report')).toBeVisible();
  // Each answer is its word after its icon, a whole tap target on phone.
  for (const name of ['Done', 'Partly', 'Not done']) {
    const answer = prompt.getByRole('button', { name, exact: true });
    await expect(answer.locator('svg')).toBeVisible();
    if (phone) await expectTapTarget(answer);
  }
  await page.screenshot({ path: info.outputPath('today-prompt.png') });
  await prompt.getByRole('button', { name: 'Partly' }).click();

  const question = page.getByRole('dialog', { name: 'How much is left?' });
  const left = question.getByRole('slider', { name: 'Time left' });
  await expect(left).toHaveAttribute('aria-valuetext', '2h');
  // The block's name opens its task's popup, as in the other steps. Closed, the question is still there, unanswered.
  const named = question.getByRole('button', { name: 'Write the report', exact: true });
  if (phone) await expectTapTarget(named);
  await page.screenshot({ path: info.outputPath(`partly-name-${info.project.name}.png`) });
  await named.click();
  const popup = page.getByRole('dialog', { name: 'Write the report' });
  await expect(popup.getByRole('button', { name: 'Delete task' })).toBeVisible();
  await popup.getByRole('button', { name: 'Cancel' }).click();
  await expect(popup).toBeHidden();
  await expect(left).toHaveAttribute('aria-valuetext', '2h');
  await left.focus();
  // Five minutes a step, each checked before the next.
  for (const text of ['1h 55m', '1h 50m', '1h 45m', '1h 40m', '1h 35m', '1h 30m']) {
    await page.keyboard.press('ArrowLeft');
    await expect(left).toHaveAttribute('aria-valuetext', text);
  }
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('Added to Unscheduled.')).toBeVisible();

  // It's unscheduled again, saying why, with a time in its row: on phone in the sheet behind the strip's count.
  const lane = phone ? await waitingSheet(page) : page.getByRole('region', { name: 'Unscheduled' });
  await expect(lane.getByRole('button', { name: /^\d\S*[ap]m: Write the report$/ })).toBeVisible();
  await lane.getByRole('button', { name: 'Write the report, Project, 1 hour 30 minutes left, Partly done today' }).click();
  const details = page.getByRole('dialog', { name: 'Write the report' });
  await expect(details.getByRole('button', { name: 'Delete task' })).toBeVisible();
  await expect(details.getByRole('button', { name: 'Drop', exact: true })).toBeVisible();
  expect(errors).toEqual([]);
});

test('an unplanned week has the card to plan over the day; skipping leaves one line and Next up, or on phone, Start something in the free time', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  const errors = await open(page, [fence]);
  await expect(planCard(page)).toHaveAccessibleName('Plan Nov 2 to 8');
  await skipPlanningOnToday(page);
  await expect(page.getByText('Skipped planning this week.')).toBeVisible();
  await expect(page.getByRole('region', { name: 'Nov 2 to 8 not planned' })).toBeVisible();
  if (phone) await page.getByRole('button', { name: 'Start something' }).click();
  const next = page.getByRole('region', { name: 'Next up' });
  if (phone) await expectTapTarget(next.getByRole('button', { name: 'Paint the fence', exact: true }));
  await next.getByRole('button', { name: 'Start Paint the fence' }).click();
  await expect((await showNow(page, phone)).getByText(phone ? '2pm to 2:30pm' : 'Now, 2pm to 2:30pm')).toBeVisible();
  // The skip is saved on the week's plan now, and phone WebKit's database saves 200ms after a change (platform/web.ts).
  await page.waitForTimeout(600);
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Today', level: 1 })).toBeVisible();
  expect(errors).toEqual([]);
});

test('a block gone by is struck through only when done; Not done and Partly carry their answer badge and say so instead', async ({ page }) => {
  const outcome = (id: string, result: string, time: string): Seed => ({ type: 'block_outcome', id: `outcome:${id}`, fields: { result, answered_at: at(time) } });
  const notes: Seed = { type: 'task', id: 't3', fields: { kind: 'project', project_id: 'p', title: 'Read the notes', estimate_min: 60 } };
  const errors = await open(page, [
    planned,
    report,
    fence,
    notes,
    block('b1', 't1', '09:00', '10:00'),
    block('b2', 't2', '10:00', '11:00'),
    block('b3', 't3', '11:00', '12:00'),
    outcome('b1', 'done', '10:00'),
    outcome('b2', 'not', '11:00'),
    outcome('b3', 'partly', '12:00'),
  ]);
  const timeline = page.getByRole('region', { name: "Today's timeline" });
  // The title is struck only when done; each answer has its round badge; Partly is half filled with its kind's tint.
  const look = (name: string) =>
    timeline.getByRole('button', { name }).evaluate((e) => ({
      strike: getComputedStyle(e.querySelector('.blktitle')!).textDecorationLine,
      badge: (e.querySelector('.ansbadge svg') as SVGElement | null)?.dataset.icon,
      half: getComputedStyle(e).backgroundImage.includes('gradient'),
    }));
  expect(await look('Write the report, 9am to 10am, Project. Done.')).toEqual({ strike: 'line-through', badge: 'done', half: false });
  expect(await look('Not done, Paint the fence, 10am to 11am, One off.')).toEqual({ strike: 'none', badge: 'not-done', half: false });
  expect(await look('Partly, Read the notes, 11am to 12pm, Project.')).toEqual({ strike: 'none', badge: 'partly', half: true });
  // Said in words on the block, so colour is never the only sign.
  await expect(timeline.getByRole('button', { name: /^Not done, / })).toContainText(/^\s*Not done Paint the fence/);
  await expect(timeline.getByRole('button', { name: /^Partly, / })).toContainText(/^Partly Read the notes/);
  expect(errors).toEqual([]);
});

test('the current-time line passes behind the block under way, its dot in front, and the zoom buttons sit beside Calendar and List', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  // Two blocks at once, so they're drawn side by side, each in its own column.
  const errors = await open(page, [planned, report, fence, block('b1', 't1', '13:00', '15:00', { started_at: at('13:00') }), block('b2', 't2', '13:30', '14:30', { started_at: at('13:30') })]);
  // Measured once what sits above the timeline has settled, as in the click test below: Unscheduled's line, and the
  // prompt for the planning task Today makes once it has drawn. Either landing late pushes the timeline down, and with
  // the page still at its top nothing scrolls to keep the line in view, so it can leave the screen between being
  // scrolled to and being hit tested.
  await todayRead(page, phone);
  await expect(page.getByRole('region', { name: 'Plan your first stretch' })).toBeVisible();
  const timeline = page.getByRole('region', { name: "Today's timeline" });
  if (phone) {
    // The block under way is raised over its lane as a card, and the line passes behind that too. The zoom is in
    // Today's menu, so nothing sits over the day.
    const line = timeline.getByRole('img', { name: /^Now, \d/ });
    await line.scrollIntoViewIfNeeded();
    await expect(line).toHaveCSS('pointer-events', 'none');
    const card = await nowCard(page, true).boundingBox();
    const under = await line.evaluate((el, x) => !!document.elementFromPoint(x, el.getBoundingClientRect().top + 1)?.closest('.cev.raised'), card!.x + card!.width / 2);
    expect(under).toBe(true);
    await expect(timeline.getByRole('group', { name: 'Calendar zoom' })).toHaveCount(0);
    await page.getByRole('button', { name: 'View and week' }).click();
    for (const name of ['Zoom out', 'Zoom in']) await expectTapTarget(page.getByRole('menuitem', { name }));
    await page.keyboard.press('Escape');
    await phoneView(page, 'Zoom in');
    await page.screenshot({ path: info.outputPath(`today-now-line-${info.project.name}.png`) });
    expect(errors).toEqual([]);
    return;
  }
  const zoom = timeline.getByRole('group', { name: 'Calendar zoom' });
  // In the heading row, beside the view buttons, rather than over the calendar. Measured in one go, as the page may
  // still be scrolling.
  await expect(zoom).toBeVisible();
  const { z, v, day } = await timeline.evaluate((t) => {
    const rect = (sel: string) => t.querySelector(sel)!.getBoundingClientRect().toJSON() as DOMRect;
    return { z: rect('[aria-label="Calendar zoom"]'), v: rect('[aria-label="Timeline view"]'), day: rect('.day') };
  });
  expect(Math.abs(z.y + z.height / 2 - (v.y + v.height / 2))).toBeLessThan(4);
  expect(z.x + z.width).toBeLessThanOrEqual(v.x);
  expect(z.y + z.height).toBeLessThanOrEqual(day.y);
  await zoom.getByRole('button', { name: 'Zoom in' }).click();
  await zoom.getByRole('button', { name: 'Zoom in' }).click();

  const b = timeline.getByRole('button', { name: /^Now, Write the report, 1pm to 3pm/ });
  const line = timeline.getByRole('img', { name: /^Now, \d/ });
  await line.scrollIntoViewIfNeeded();
  await expect(line).toHaveCSS('pointer-events', 'none');
  const box = (await b.boundingBox())!;
  const drawn = (await line.boundingBox())!;
  // Across the block, the block is on top; past its right edge the line shows; and its dot is in front of everything.
  expect(await overNowLine(line, box.x + box.width / 2)).toEqual({ at: expect.stringMatching(/^Now, Write the report, 1pm to 3pm/), dotOnTop: true });
  const other = (await timeline.locator('.cev').filter({ hasText: 'Paint the fence' }).boundingBox())!;
  expect(other.x).toBeGreaterThanOrEqual(box.x + box.width - 1);
  expect((await overNowLine(line, other.x + other.width / 2)).at).toMatch(/^Paint the fence, 1:30pm to 2:30pm/);
  expect((await overNowLine(line, drawn.x + drawn.width - 1)).at).toBe('line');
  await page.screenshot({ path: info.outputPath(`today-now-line-${info.project.name}.png`) });
  expect(errors).toEqual([]);
});

test('on phone, a short block on the calendar still has a 44pt tap target', async ({ page }, info) => {
  test.skip(info.project.name !== 'phone', 'Phone only');
  const errors = await open(page, [planned, fence, block('b2', 't2', '16:00', '16:15')]);
  // Still to come, so it's a slider, as on Week.
  const short = page.getByRole('slider', { name: /^Paint the fence, 4pm to 4:15pm/ });
  // Scrolled clear of the floating tab bar, as a finger would.
  await short.evaluate((el) => el.scrollIntoView({ block: 'center' }));
  const box = (await short.boundingBox())!;
  expect(box.height).toBeLessThan(44);
  for (const dy of [-21, 21]) {
    const at = { x: box.x + box.width / 2, y: box.y + box.height / 2 + dy };
    const hit = await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.closest('.cev')?.getAttribute('aria-label'), at);
    expect(hit, `${dy}px from the middle`).toMatch(/^Paint the fence, 4pm to 4:15pm/);
  }
  expect(errors).toEqual([]);
});

test("on phone, a block's resize grip stays under the block right below it, so a tap there opens that one", async ({ page }, info) => {
  test.skip(info.project.name !== 'phone', 'Phone only');
  const errors = await open(page, [planned, report, fence, block('b1', 't1', '16:00', '17:00'), block('b2', 't2', '17:00', '18:00')]);
  // Zoomed in, so the block above is tall enough that 10px into this one is past its own grip.
  await phoneView(page, 'Zoom in');
  const below = page.getByRole('slider', { name: /^Paint the fence, 5pm to 6pm/ });
  await below.scrollIntoViewIfNeeded();
  const box = (await below.boundingBox())!;
  expect(box.height).toBeGreaterThan(44);
  const at = { x: box.x + box.width - 12, y: box.y + 10 };
  const hit = await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.closest('.cev')?.getAttribute('aria-label'), at);
  expect(hit).toMatch(/^Paint the fence, 5pm to 6pm/);
  // A tap there selects that one, raised with what it can do now.
  await page.mouse.click(at.x, at.y);
  await expect(below).toHaveAccessibleName(/Selected\.$/);
  expect(errors).toEqual([]);
});

test('a block still to come drags to a new time, held first on phone; arrow keys move it on; Undo takes it back', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  const errors = await open(page, [planned, report, fence, block('b1', 't1', '16:00', '17:00'), block('b2', 't2', '17:30', '18:00')]);
  // On phone it's a slider, as on Week, so VoiceOver's swipes move it too.
  const role = phone ? 'slider' : 'button';
  // Unscheduled, above the day, reads the week on its own, and changes height once it has. Measured before that, the
  // block had moved down 80px by the time the mouse pressed, which then missed it.
  await todayRead(page, phone);
  // So are the other screens' styles, which load after Today and can move the day a few pixels.
  await settled(page);
  const b = page.getByRole(role, { name: /^Write the report, 4pm to 5pm/ });
  await b.scrollIntoViewIfNeeded();
  const box = (await b.boundingBox())!;
  const x = box.x + box.width / 3;
  await grabMouse(page, { x, y: box.y + 4 });
  // Half an hour later: desktop's first zoom draws 30px an hour, and the phone's day 72pt.
  const half = phone ? 36 : 15;
  await page.mouse.move(x, box.y + 4 + half / 2, { steps: 3 });
  await page.mouse.move(x, box.y + 4 + half, { steps: 3 });
  await page.screenshot({ path: info.outputPath(phone ? 'today-drag-phone.png' : 'today-drag-desktop.png') });
  await page.mouse.up();
  await expect(page.getByText('Write the report is now 4:30pm to 5:30pm.')).toBeVisible();
  const moved = page.getByRole(role, { name: /^Write the report, 4:30pm to 5:30pm/ });
  await expect(moved).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);

  // The first of five steps of 15 minutes lands on Paint the fence, which asks; Enter keeps both, and focus comes
  // back to the block for the rest.
  await moved.focus();
  await page.keyboard.press('ArrowDown');
  const ask = page.getByRole('dialog', { name: 'Schedule both at the same time?' });
  await expect(ask.getByRole('button', { name: 'Keep both' })).toBeFocused();
  await expectOnTop(ask);
  await page.keyboard.press('Enter');
  await expect(page.getByRole(role, { name: /^Write the report, 4:45pm to 5:45pm/ })).toBeFocused();
  for (let i = 0; i < 4; i++) await page.keyboard.press('ArrowDown');
  await expect(page.getByText('Write the report is now 5:45pm to 6:45pm. That overlaps Paint the fence.')).toBeVisible();
  await expect(page.getByRole(role, { name: /^Write the report, 5:45pm to 6:45pm/ })).toBeFocused();
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(page.getByRole(role, { name: /^Write the report, 4:30pm to 5:30pm/ })).toBeVisible();
  expect(errors).toEqual([]);
});

test("a click on a block opens its task, on phone a tap selects it and a second opens it, a hand's wobble is still a click, and on phone a swipe leaves it be", async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  const errors = await open(page, [planned, report, block('b1', 't1', '16:00', '17:00')]);
  const role = phone ? 'slider' : 'button';
  // Measured once what's above the day has settled its height, and the other screens' styles have loaded, as in the
  // drag test above. Measured before those styles, the day moved under the desktop click, which then missed the block,
  // only 30px tall, and opened nothing.
  await todayRead(page, phone);
  await settled(page);
  const b = page.getByRole(role, { name: /^Write the report, 4pm to 5pm/ });
  await b.scrollIntoViewIfNeeded();
  // The point is where the block rests: measured alike twice running, with the block what the browser hits there.
  let mid = { x: NaN, y: NaN };
  await expect.poll(async () => {
    const box = (await b.boundingBox())!;
    const at = { x: box.x + box.width / 3, y: box.y + box.height / 2 };
    const still = at.x === mid.x && at.y === mid.y;
    mid = at;
    return still && (await b.evaluate((el, p) => el.contains(document.elementFromPoint(p.x, p.y)), at));
  }).toBe(true);
  if (phone) await openBlock(page, b, true);
  // 3px is six minutes at this zoom, under the few pixels a drag needs.
  else await wobblyClick(page, mid, [{ x: 1, y: 1.5 }, { x: 2, y: 3 }]);
  const popup = page.getByRole('dialog', { name: 'Write the report' });
  await expect(popup.getByRole('button', { name: 'Delete task' })).toBeVisible();
  await expect(popup.getByRole('heading', { name: 'Write the report' })).toBeFocused();
  // The block's own section, at the top, with what can be done to it.
  const section = popup.getByRole('region', { name: 'Time block' });
  await expect(section.getByText('Mon Nov 2, 4pm to 5pm')).toBeVisible();
  for (const name of ['Start now', 'Mark done', 'Remove from calendar']) {
    const action = section.getByRole('button', { name });
    await expect(action).toBeVisible();
    if (phone) await expectTapTarget(action);
  }
  // Once the popup has finished sliding in.
  await page.waitForTimeout(300);
  await page.screenshot({ path: info.outputPath(phone ? 'today-open-phone.png' : 'today-open-desktop.png') });
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.screenshot({ path: info.outputPath(phone ? 'today-open-phone-dark.png' : 'today-open-desktop-dark.png') });
  await page.emulateMedia({ colorScheme: 'light' });
  await popup.getByRole('button', { name: 'Cancel' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(b).toBeVisible();
  await expect(page.getByText(/^Write the report is now/)).toHaveCount(0);

  if (phone) {
    // A finger that moves before the hold is scrolling: the block stays put and nothing opens.
    // shortcut: synthetic touch pointers can't scroll WebKit's page, so this checks a move before the hold, not a real
    // swipe; add one when a test can swipe the timeline on the iPhone Simulator.
    await touchDrag(page, b, { x: mid.x, y: mid.y + 60 }, 50);
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(b).toBeVisible();
    // Held, then dragged: it moves, and opens nothing. 36pt is half an hour on the phone's day.
    await touchDrag(page, b, { x: mid.x, y: mid.y + 36 }, 500);
    await expect(page.getByText('Write the report is now 4:30pm to 5:30pm.')).toBeVisible();
    await expect(page.getByRole('dialog')).toHaveCount(0);
  }
  expect(errors).toEqual([]);
});

test("Mark done in a block's popup: one later today finishes its task and frees the time, and the one under way ends now, after Pause and Resume", async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  const errors = await open(page, [planned, report, fence, block('b1', 't1', '13:30', '15:00', { started_at: at('13:30') }), block('b2', 't2', '16:00', '17:00')]);
  await todayRead(page, phone);
  const section = (title: string) => page.getByRole('dialog', { name: title }).getByRole('region', { name: 'Time block' });

  // Later today: Mark done ticks the one off, and its block comes off the calendar.
  const later = page.getByRole(phone ? 'slider' : 'button', { name: /^Paint the fence, 4pm to 5pm/ });
  await later.scrollIntoViewIfNeeded();
  await openBlock(page, later, phone);
  const done = section('Paint the fence').getByRole('button', { name: 'Mark done' });
  if (phone) await expectTapTarget(done);
  await done.click();
  await expect(page.getByText('Marked Paint the fence done. Its 4pm block came off the calendar, so that time is free.')).toBeVisible();
  await expect(later).toHaveCount(0);
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(later).toBeVisible();
  await page.getByRole('dialog', { name: 'Paint the fence' }).getByRole('button', { name: 'Cancel' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);

  // Under way: Pause, Resume, then Mark done ends it now and says how long it took.
  const now = page.getByRole('button', { name: /^Now, Write the report, 1:30pm to 3pm/ });
  await openBlock(page, now, phone);
  const own = section('Write the report');
  for (const name of ['Mark done', 'Pause']) if (phone) await expectTapTarget(own.getByRole('button', { name }));
  // Once the popup has finished sliding in.
  await page.waitForTimeout(300);
  await page.screenshot({ path: info.outputPath(`today-done-under-way-${info.project.name}.png`) });
  await own.getByRole('button', { name: 'Pause' }).click();
  await expect(page.getByText('Paused Write the report')).toBeVisible();
  await own.getByRole('button', { name: 'Resume' }).click();
  await expect(page.getByText('Resumed. It now ends at 3pm.')).toBeVisible();
  await own.getByRole('button', { name: 'Mark done' }).click();
  await expect(page.getByText("Marked done after 30m. You're free until 4pm.")).toBeVisible();
  await expect(own.getByRole('button', { name: 'Mark done', exact: true })).toHaveCount(0);
  await page.screenshot({ path: info.outputPath(`today-done-marked-${info.project.name}.png`) });
  expect(errors).toEqual([]);
});

test('on desktop, a 15-minute block moves from wherever it is pressed, even right by its bottom edge', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'Phone holds first, and draws no handle on a short block');
  const errors = await open(page, [planned, report, block('b1', 't1', '16:00', '16:15')]);
  await expect(page.getByRole('region', { name: 'Unscheduled' }).getByText('Everything this week is on the calendar.')).toBeVisible();
  const b = page.getByRole('button', { name: /^Write the report, 4pm to 4:15pm/ });
  await b.scrollIntoViewIfNeeded();
  const box = (await b.boundingBox())!;
  expect(box.height).toBeLessThan(24);
  // 2px from its bottom, where a handle to change its length used to take most of a block this short.
  const x = box.x + box.width / 3;
  const y = box.y + box.height - 2;
  await grabMouse(page, { x, y });
  // 15px is half an hour: start and end both move.
  await page.mouse.move(x, y + 8, { steps: 3 });
  await page.mouse.move(x, y + 15, { steps: 3 });
  await page.mouse.up();
  await expect(page.getByText('Write the report is now 4:30pm to 4:45pm.')).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('a clash with the calendar shifts the rest of today', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  const calendar: Seed = {
    type: 'calendar',
    id: 'calendar',
    fields: { connected: true, events: [{ id: 'e1', calendar: 'g1', title: 'Quiz night', start: at('16:00'), end: at('16:30') }] },
  };
  const errors = await open(page, [planned, calendar, report, fence, block('b1', 't1', '16:00', '17:00'), block('b2', 't2', '17:00', '17:30')]);
  await expect(page.getByText('Write the report conflicts with Quiz night.')).toBeVisible();
  await expect(page.getByRole(phone ? 'slider' : 'button', { name: /^Write the report, 4pm to 5pm, Project\. Conflicts with Quiz night/ })).toBeVisible();
  await page.getByRole('button', { name: 'Shift rest of today' }).click();
  const panel = page.getByRole('region', { name: 'Shift rest of today' });
  await expect(panel.getByRole('listitem').first()).toContainText('now 4:30pm to 5:30pm');
  await page.screenshot({ path: info.outputPath(phone ? 'shift-phone.png' : 'shift-desktop.png') });
  await panel.getByRole('button', { name: 'Apply' }).click();
  await expect(page.getByText('Rest of today shifted. Time blocks calendar will update.')).toBeVisible();
  await expect(page.getByRole(phone ? 'slider' : 'button', { name: /^Write the report, 4:30pm to 5:30pm/ })).toBeVisible();
  expect(errors).toEqual([]);
});

test('a clash with the calendar dismissed goes, leaving the day as it is, and Undo brings it back', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  const calendar: Seed = {
    type: 'calendar',
    id: 'calendar',
    fields: { connected: true, events: [{ id: 'e1', calendar: 'g1', title: 'Quiz night', start: at('16:00'), end: at('16:30') }] },
  };
  const errors = await open(page, [planned, calendar, report, fence, block('b1', 't1', '16:00', '17:00'), block('b2', 't2', '17:00', '17:30')]);
  const dismiss = page.getByRole('button', { name: 'Dismiss: Scheduling conflict' });
  // A full tap target on phone; on desktop as compact as the buttons beside it.
  if (phone) await expectTapTarget(dismiss);
  // From the keyboard, as well as by a tap.
  await dismiss.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByText('Dismissed the conflict with Quiz night.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Undo' })).toBeFocused();
  await expect(page.getByText('Write the report conflicts with Quiz night.')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Shift rest of today' })).toHaveCount(0);
  await expect(page.getByRole(phone ? 'slider' : 'button', { name: /^Write the report, 4pm to 5pm, Project\. Conflicts with Quiz night/ })).toBeVisible();
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(page.getByText('Write the report conflicts with Quiz night.')).toBeVisible();
  await expect(dismiss).toBeFocused();

  if (phone) {
    // The planning row below slides up into the notice's place, with no other tap, and Undo slides it back down.
    const stretch = page.getByRole('region', { name: 'Plan your first stretch' });
    await expect(stretch).toBeVisible();
    await settled(page);
    await expect(page.locator('.foldbox[data-moving]')).toHaveCount(0);
    const top = (await page.locator('.shiftwarn').boundingBox())!.y;
    const below = (await stretch.boundingBox())!.y;
    await dismiss.tap();
    await expect(page.getByText('Dismissed the conflict with Quiz night.')).toBeVisible();
    await expect.poll(async () => Math.abs((await stretch.boundingBox())!.y - top)).toBeLessThan(1);
    await page.getByRole('button', { name: 'Undo' }).tap();
    await expect(dismiss).toBeFocused();
    await expect.poll(async () => Math.abs((await stretch.boundingBox())!.y - below)).toBeLessThan(1);
  }
  expect(errors).toEqual([]);
});

interface Watched {
  /** Each time the text came or went, and what saw it: the first look, a change to the page, or a frame drawn. */
  changes: { on: boolean; by: string; frame: number }[];
  /** Nodes added with the text in them after it first went, even those gone again before a frame was drawn. */
  back: number[];
  /** Where the element watched sat, each time it moved from one frame to the next. */
  tops: number[];
  frames: number;
}

/**
 * Keeps a record of a text on the page from start on: on every change to the page, by a MutationObserver, and on every
 * frame drawn, with where an element sits. Made before open, for the browser's own frames: the page's clock, installed
 * after, fakes them. Chromium keeps them; WebKit installs the clock first, whose frames still come every 16ms.
 */
async function watchText(page: Page) {
  await page.addInitScript(() => Object.assign(window, { watchFrame: window.requestAnimationFrame.bind(window) }));
  const read = () => page.evaluate(() => (window as unknown as { watched: Watched }).watched);
  return {
    read,
    start: (text: string, top: string) =>
      page.evaluate(
        ([text, top]) => {
          const w = window as unknown as { watchFrame: typeof requestAnimationFrame; watched: Watched };
          const watched: Watched = { changes: [], back: [], tops: [], frames: 0 };
          w.watched = watched;
          const look = (by: string) => {
            const on = document.body.textContent!.includes(text!);
            if (watched.changes.at(-1)?.on !== on) watched.changes.push({ on, by, frame: watched.frames });
          };
          look('start');
          new MutationObserver((records) => {
            const gone = watched.changes.some((c) => !c.on);
            if (gone && records.some((r) => [...r.addedNodes].some((n) => n.textContent?.includes(text!)))) watched.back.push(watched.frames);
            look('change');
          }).observe(document.body, { childList: true, subtree: true, characterData: true });
          const frame = () => {
            watched.frames++;
            look('frame');
            const y = Math.round(document.querySelector(top!)?.getBoundingClientRect().top ?? -1);
            if (watched.tops.at(-1) !== y) watched.tops.push(y);
            w.watchFrame(frame);
          };
          w.watchFrame(frame);
        },
        [text, top],
      ),
    /** Waits for this many more frames to be drawn. */
    frames: async (n: number) => {
      const from = (await read()).frames;
      await expect.poll(async () => (await read()).frames).toBeGreaterThanOrEqual(from + n);
    },
  };
}

test('a clash dismissed never shows again, not for a frame: as the toast comes in, when a sync arrives, or as the toast goes', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  const events = [{ id: 'e1', calendar: 'g1', title: 'Quiz night', start: at('16:00'), end: at('16:30') }];
  const watch = await watchText(page);
  const errors = await open(page, [planned, { type: 'calendar', id: 'calendar', fields: { connected: true, events } }, report, fence, block('b1', 't1', '16:00', '17:00'), block('b2', 't2', '17:00', '17:30')]);
  await todayRead(page, phone);
  const notice = 'Write the report conflicts with Quiz night.';
  const toast = page.getByText('Dismissed the conflict with Quiz night.');
  await expect(page.getByText(notice)).toBeVisible();
  await settled(page);
  await watch.start(notice, 'section[aria-label="Plan your first stretch"]');
  await watch.frames(10);

  const dismiss = page.getByRole('button', { name: 'Dismiss: Scheduling conflict' });
  await (phone ? dismiss.tap() : dismiss.click());
  await expect(toast).toBeVisible();
  await watch.frames(60);

  // A sync brings the same event again, as a calendar refresh on another device would, and a new name for a task.
  const c = formatClock({ wall: NOW.getTime() + 60_000, counter: 0, device: 'other' });
  const changes = [
    { type: 'calendar', id: 'calendar', fields: { events: { v: events, c } } },
    { type: 'task', id: 't2', fields: { title: { v: 'Paint the gate', c } } },
  ];
  await page.evaluate((sync) => (window as unknown as { multiscaleApply(sync: unknown): Promise<void> }).multiscaleApply(sync), changes);
  await expect(page.getByText('Paint the gate').first()).toBeVisible();
  await watch.frames(60);
  // What's below only ever moves up into its place, with no other tap, and stays there.
  const { tops } = await watch.read();
  expect(tops.length).toBeGreaterThan(1);
  expect(tops).toEqual([...tops].sort((a, b) => b - a));

  await (phone ? page.getByRole('heading', { name: 'Today', level: 1 }).tap() : page.getByRole('heading', { name: 'Today', level: 1 }).click());
  await expect(toast).toHaveCount(0);
  await watch.frames(60);

  const watched = await watch.read();
  expect(watched.changes.map((c) => c.on)).toEqual([true, false]);
  expect(watched.back).toEqual([]);
  // That tap moves nothing.
  expect(watched.tops).toEqual(tops);
  expect(errors).toEqual([]);
});

test("unscheduled work sits just above the day, or on phone in the sheet behind the strip's count, and one dragged onto the day is placed there, held first on phone", async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  const pick: Seed = { type: 'week_pick', id: 'pick:2026-11-02:t2', fields: { week_start: '2026-11-02', task_id: 't2', minutes: 30 } };
  const errors = await open(page, [planned, report, fence, pick, block('b1', 't1', '16:00', '17:00')]);
  if (phone) {
    await expect(page.getByRole('region', { name: 'Plan your first stretch' })).toBeVisible();
    await settled(page);
    const day = page.locator('[data-drop-date="2026-11-02"]');
    const card = (await waitingSheet(page)).getByRole('button', { name: 'Paint the fence, One off, 30 minutes' });
    // Its name reaches over the row.
    await expectTapTarget(card.locator('xpath=ancestor::li'));
    await page.screenshot({ path: info.outputPath(`today-to-schedule-${info.project.name}.png`) });
    // 3pm brought up to the middle of the screen, above the sheet and away from the bottom edge, where a held card
    // scrolls the day on. The day is measured once the page, and the strip folding as it scrolls, have come to rest.
    await day.evaluate((el) => document.querySelector('.pane')!.scrollBy(0, Math.max(0, el.getBoundingClientRect().y + 576 - innerHeight / 2)));
    let rest = -1;
    const still = async () => {
      const top = await page.evaluate(() => document.querySelector('.pane')!.scrollTop);
      const same = top === rest;
      rest = top;
      return same;
    };
    await expect.poll(still).toBe(true);
    const d = (await day.boundingBox())!;
    // The phone's day is drawn from 7am at 72pt an hour, so 3pm is 576pt down. Held, the card lifts and the sheet steps
    // aside.
    await touchDrag(page, card, { x: d.x + d.width / 2, y: d.y + 576 + 2 });
    await expect(page.getByRole('slider', { name: /^Paint the fence, 3pm to 3:30pm/ })).toBeVisible();
    await expect(page.getByRole('dialog', { name: 'Unscheduled' })).toHaveCount(0);
    expect(errors).toEqual([]);
    return;
  }
  const lane = page.getByRole('region', { name: 'Unscheduled' });
  const card = lane.getByRole('button', { name: 'Paint the fence, One off, 30 minutes' });
  await expect(card).toBeVisible();
  // The day is measured once nothing above it is still to come, since the drop goes where 3pm was then. The prompt for
  // the planning task Today makes once it has drawn lands above Unscheduled, and the other screens' code, loaded once
  // Today has drawn, restyles Today's view buttons, moving the day down a few pixels: enough to drop at 2:45pm.
  await expect(page.getByRole('region', { name: 'Plan your first stretch' })).toBeVisible();
  await settled(page);
  await lane.evaluate((el) => el.scrollIntoView({ block: 'start' }));
  const day = page.locator('[data-drop-date="2026-11-02"]');
  const [l, d] = [(await lane.boundingBox())!, (await day.boundingBox())!];
  expect(d.y).toBeGreaterThanOrEqual(l.y + l.height);
  await page.screenshot({ path: info.outputPath(`today-to-schedule-${info.project.name}.png`) });

  // The first zoom draws 30px an hour from 7am, so 3pm is 240px down.
  const to = { x: d.x + d.width / 2, y: d.y + 240 + 2 };
  const c = (await card.boundingBox())!;
  await grabMouse(page, { x: c.x + 20, y: c.y + 10 });
  await page.mouse.move(to.x, to.y, { steps: 8 });
  await page.mouse.up();
  await expect(page.getByRole('button', { name: /^Paint the fence, 3pm to 3:30pm/ })).toBeVisible();
  await expect(card).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("a practice on set days, taken off its set time, is unscheduled on its own days only, at that day's time, and Choose a time places it on Week", async ({ page }, info) => {
  const run: Seed = {
    type: 'practice',
    id: 'run',
    fields: { title: 'Morning run', target_min: 30, per: 'day', days: [1, 4], preferred_times: [420], day_times: [null, null, null, null, 570, null, null], state: 'active' },
  };
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  // Wednesday at 8am: not one of its days.
  await page.clock.install({ time: new Date('2026-11-04T14:00:00Z') });
  await openSeeded(page, [planned, run]);
  // Friday's own 9:30 is its set time, so the app places it there; Undo takes it off, to wait for a time.
  await expect(page.getByText('Placed Morning run at its set time, Fri 9:30am.')).toBeVisible();
  await page.getByRole('button', { name: 'Undo' }).click();
  // On phone, it's in the sheet behind the strip's count, which is the week's: Friday's session says its day.
  const phone = info.project.name === 'phone';
  if (phone) {
    await todayRead(page, phone);
    const sheet = await waitingSheet(page);
    await expect(sheet.getByRole('button', { name: 'Morning run, Practice, 30 minutes, Fri, usually 9:30am' })).toBeVisible();
    await expect(sheet.getByRole('button', { name: 'Fri 9:30am: Morning run' })).toBeVisible();
  } else {
    const lane = page.getByRole('region', { name: 'Unscheduled' });
    await expect(lane).toBeVisible();
    await expect(lane.getByRole('button', { name: /^Morning run/ })).toHaveCount(0);
  }
  // Saved before the reload, which otherwise can come before phone WebKit's save and open a first-run app.
  await saved(page, '"cancelled":true');
  // Friday at 8am: there, at 9:30.
  await page.clock.setFixedTime(new Date('2026-11-06T14:00:00Z'));
  await page.reload();
  // On Friday the card to plan next week is full size, which holds the phone's footer row back until it's skipped.
  if (phone) await page.getByRole('button', { name: 'Skip for now' }).click();
  const card = (phone ? await waitingSheet(page) : page.getByRole('region', { name: 'Unscheduled' })).getByRole('button', { name: 'Morning run, Practice, 30 minutes, usually 9:30am' });
  await card.click();
  await expect(page.getByRole('group', { name: 'Suggested times for Morning run' }).getByRole('button').first()).toHaveText('Fri 9:30am to 10am');
  await page.screenshot({ path: info.outputPath(`today-practice-${info.project.name}.png`) });
  await expect(page.getByRole('button', { name: 'Skip Friday' })).toBeVisible();
  // Choose a time opens Week with the session waiting at 9:30, to drag or place there.
  await page.getByRole('button', { name: 'Choose a time', exact: true }).click();
  const placeHere = page.getByRole('button', { name: 'Place here' });
  await expect(placeHere).toBeVisible();
  await page.screenshot({ path: info.outputPath(`today-practice-choose-${info.project.name}.png`) });
  await placeHere.click();
  await expect(page.getByText('Placed Morning run, Fri Nov 6, 9:30am')).toBeVisible();
  expect(errors).toEqual([]);
});
