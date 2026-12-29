import { expect, onMac, test } from './platform';
import type { Locator, Page } from '@playwright/test';
import { addDetail, deleteFromProcess, fromPlaceList, openProject } from './journeys/journey';
import { deleteQuestion, expectTapTarget, goalCard, openCards, openSeeded, sayDelete, screenStill, settled, startPlanningOnToday, taskRow, textSize } from './seed';
import type { Seed } from './seed';

test.use({ timezoneId: 'America/Chicago' });

const NOW = new Date('2026-11-02T20:00:00Z'); // Monday 2pm.
const running = { state: 'active', start: '2026-10-01', end: '2027-01-31' };

const records: Seed[] = [
  { type: 'project', id: 'p1', fields: { title: 'Paint the fence', ...running } },
  { type: 'project', id: 'p2', fields: { title: 'Write the report', ...running, state: 'paused' } },
  { type: 'task', fields: { kind: 'inbox', title: 'Call the bank' } },
  { type: 'task', fields: { kind: 'inbox', title: 'Fix the gate', estimate_min: 120 } },
  { type: 'task', fields: { kind: 'inbox', title: 'Buy stamps' } },
];

const nav = (page: Page) => page.getByRole('navigation', { name: 'Main' });
const inboxPane = (page: Page) => page.locator(".pane[aria-label='Inbox']:visible");
const card = (page: Page) => page.getByRole('dialog', { name: 'Process Inbox' });

async function open(page: Page, phone: boolean) {
  await page.clock.install({ time: NOW });
  await openSeeded(page, records);
  await nav(page).getByRole('button', { name: phone ? 'Inbox, 3 to sort' : 'Inbox' }).click();
  await expect(inboxPane(page).getByRole('heading', { name: 'Inbox', level: 1 })).toBeVisible();
  await screenStill(page);
}

test('captures to the Inbox from the button and the keyboard', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  await open(page, phone);
  await (phone ? page.getByRole('button', { name: 'Capture a task' }) : nav(page).getByRole('button', { name: /Capture/ })).click();
  const capture = page.getByRole('dialog', { name: 'Capture' });
  const field = capture.getByRole('combobox', { name: 'Capture to Inbox' });
  await expect(field).toBeFocused();
  await field.fill('Return the books');
  if (phone) await capture.getByRole('button', { name: 'Save' }).click();
  else await field.press('Enter');
  if (!phone) await expect(capture.getByRole('status')).toHaveText(/^\s*Saved to Inbox, 4 waiting$/);
  await expect(capture).toHaveCount(0);
  await expect(inboxPane(page).locator('.inboxrow, .morerow').last()).toContainText('Return the books');

  if (!phone) {
    await page.keyboard.press('Shift+Meta+Space');
    await expect(capture.getByRole('combobox', { name: 'Capture to Inbox' })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(capture).toHaveCount(0);
    await expect(nav(page).getByRole('button', { name: /Capture/ })).toBeFocused();
  }
  await page.screenshot({ path: info.outputPath('capture.png') });
});

test('Capture finds the tasks you have as you type, practices last, and picking one opens it rather than making another', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  await page.clock.install({ time: NOW });
  // A practice and an Inbox item of the same name, and a project's task that starts the same way.
  await openSeeded(page, [
    ...records,
    { type: 'practice', id: 'pr', fields: { title: 'Stretch', target_min: 20, per: 'day', state: 'active' } },
    { type: 'task', id: 'st', fields: { kind: 'inbox', title: 'Stretch' } },
    { type: 'task', fields: { kind: 'project', project_id: 'p1', title: 'Stretch the canvas', estimate_min: 60 } },
  ]);
  const button = phone ? page.getByRole('button', { name: 'Capture a task' }) : nav(page).getByRole('button', { name: /Capture/ });
  await button.click();
  const capture = page.getByRole('dialog', { name: 'Capture' });
  const field = capture.getByRole('combobox', { name: 'Capture to Inbox' });
  const list = capture.getByRole('listbox', { name: 'A new task or one you have' });
  await expect(field).toBeFocused();
  await expect(list).toHaveCount(0);
  await page.keyboard.type('stretch');
  const labels = (role: 'group' | 'option') => list.getByRole(role).evaluateAll((els) => els.map((e) => e.getAttribute('aria-label')));
  await expect.poll(() => labels('group')).toEqual(['Inbox', 'Paint the fence', 'Practices']);
  expect(await labels('option')).toEqual(['New Inbox task: stretch', 'Stretch, Inbox', 'Stretch the canvas, Paint the fence, Project · 1h', 'Stretch, Practice, 20m every day, any time']);
  await expect(field).toHaveAttribute('aria-expanded', 'true');
  await expect(capture.locator('[aria-live="polite"]')).toHaveText('3 matches');
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    await page.screenshot({ path: info.outputPath(`capture-search-${info.project.name}-${scheme}.png`) });
  }
  await page.emulateMedia({ colorScheme: 'light' });

  const task = list.getByRole('option', { name: 'Stretch, Inbox' });
  if (phone) {
    await expectTapTarget(task);
    await task.click();
  } else {
    await page.keyboard.press('ArrowDown');
    await expect(task).toHaveAttribute('aria-selected', 'true');
    await page.keyboard.press('Enter');
  }
  const popup = page.getByRole('dialog', { name: 'Stretch' });
  await expect(popup).toBeVisible();
  await expect(capture).toHaveCount(0);
  // Closing the popup puts focus back on what opened Capture, on phone too, and from a practice's popup as well.
  await page.keyboard.press('Escape');
  await expect(popup).toHaveCount(0);
  await expect(button).toBeFocused();
  await button.click();
  await page.keyboard.type('stretch');
  await list.getByRole('option', { name: /^Stretch, Practice/ }).click();
  await expect(popup).toBeVisible();
  await expect(capture).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(popup).toHaveCount(0);
  await expect(button).toBeFocused();
});

/**
 * How far a count's number is drawn from the middle of its badge, across and down, in CSS pixels: read off the screen,
 * where the number is the pixels nearer its colour than the badge's fill, inside the badge's round ends.
 */
async function offCentre(page: Page, badge: Locator): Promise<{ x: number; y: number }> {
  const box = (await badge.boundingBox())!;
  const clip = { x: Math.floor(box.x), y: Math.floor(box.y), width: Math.ceil(box.width) + 1, height: Math.ceil(box.height) + 1 };
  const png = (await page.screenshot({ clip })).toString('base64');
  return badge.evaluate(
    async (el, { png, box, clip }) => {
      const image = await createImageBitmap(await (await fetch(`data:image/png;base64,${png}`)).blob());
      const canvas = document.createElement('canvas');
      [canvas.width, canvas.height] = [image.width, image.height];
      const draw = canvas.getContext('2d')!;
      draw.drawImage(image, 0, 0);
      const { data } = draw.getImageData(0, 0, image.width, image.height);
      const scale = image.width / clip.width;
      const r = box.height / 2;
      const ink = getComputedStyle(el).color.match(/[\d.]+/g)!.slice(0, 3).map(Number);
      // The fill as it's drawn, by the badge's leading edge, since planning's is a wash over what's behind it.
      const edge = 4 * (Math.floor((box.y - clip.y + r) * scale) * image.width + Math.floor((box.x - clip.x + 2) * scale));
      const fill = [...data.slice(edge, edge + 3)];
      const from = (colour: number[], i: number) => colour.reduce((sum, c, k) => sum + (c - data[i + k]!) ** 2, 0);
      const [xs, ys]: [number[], number[]] = [[], []];
      for (let py = 0; py < image.height; py++) {
        for (let px = 0; px < image.width; px++) {
          const x = (px + 0.5) / scale + clip.x - box.x;
          const y = (py + 0.5) / scale + clip.y - box.y;
          const end = Math.max(r - x, x - (box.width - r), 0);
          if (Math.hypot(end, y - r) > r - 1.5) continue;
          const i = 4 * (py * image.width + px);
          if (from(ink, i) < from(fill, i)) xs.push(x), ys.push(y);
        }
      }
      const middle = (all: number[]) => (Math.min(...all) + Math.max(...all)) / 2;
      return { x: middle(xs) - box.width / 2, y: middle(ys) - r };
    },
    { png, box, clip },
  );
}

/** Checks a count is a circle with one digit and a pill with more, round at its ends, its number in the middle. */
async function expectRound(page: Page, badge: Locator, digits: number) {
  const box = (await badge.boundingBox())!;
  if (digits === 1) expect(Math.abs(box.width - box.height), 'one digit is a circle').toBeLessThan(0.1);
  else expect(box.width, 'more digits are a pill').toBeGreaterThan(box.height);
  expect(await badge.evaluate((e) => parseFloat(getComputedStyle(e).borderTopLeftRadius)), 'round to the middle of its ends').toBeGreaterThanOrEqual(box.height / 2);
  const off = await offCentre(page, badge);
  // Across, a 1 is drawn a little off the middle of its own width, so a number that starts with one is too.
  expect(Math.abs(off.x), `${digits} across`).toBeLessThanOrEqual(box.height * 0.06);
  expect(Math.abs(off.y), `${digits} down`).toBeLessThanOrEqual(box.height * 0.04);
}

for (const [count, digits] of [[3, 1], [28, 2], [128, 3]] as const) {
  test(`a count of ${count} is ${digits === 1 ? 'a circle' : 'a pill'} with its number in the middle: the Inbox's, and planning's`, async ({ page }, info) => {
    const phone = info.project.name === 'phone';
    await page.clock.install({ time: NOW });
    await openSeeded(page, Array.from({ length: count }, (_, i): Seed => ({ type: 'task', fields: { kind: 'inbox', title: `Call the bank ${i + 1}` } })));
    const badge = nav(page).locator(phone ? '.tbadge' : '.navcount');
    await expect(badge).toHaveText(String(count));
    await settled(page);
    await expectRound(page, badge, digits);
    if (phone) {
      // The largest of the usual text sizes, and the largest of all, where the tab bar's text stops growing.
      for (const body of [23, 53]) {
        await textSize(page, body);
        await expectRound(page, badge, digits);
      }
      await textSize(page, 17);
    }
    await startPlanningOnToday(page);
    const step = page.getByRole('navigation', { name: 'Planning steps' }).getByRole('button', { name: `Inbox, ${count} items` }).locator('.stepcount');
    await expect(step).toHaveText(String(count));
    await expectRound(page, step, digits);
  });
}

test("Process's Mark done finishes an item, so Done lists it: a tap on phone, Option or Alt and F on desktop", async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  await open(page, phone);
  await inboxPane(page).getByRole('button', { name: 'Process 3 items' }).click();
  await expect(card(page).getByRole('heading', { name: 'Call the bank', level: 1 })).toBeVisible();
  if (phone) await card(page).getByRole('button', { name: 'Mark done', exact: true }).click();
  else await page.keyboard.press('Alt+KeyF');
  await expect(card(page).getByRole('heading', { name: 'Fix the gate', level: 1 })).toBeVisible();
  await expect(page.locator('.toast')).toContainText('Marked Call the bank done.');
  await card(page).getByRole('button', { name: 'Exit' }).click();

  const done = page.locator(".pane[aria-label='Done']:visible");
  if (phone) {
    await nav(page).getByRole('button', { name: 'More' }).click();
    await page.getByRole('button', { name: /^Done/ }).click();
  } else {
    await nav(page).getByRole('button', { name: 'Done' }).click();
  }
  await expect(done.getByRole('region', { name: 'Done' }).getByRole('listitem')).toHaveText([/^2pmCall the bank/]);
  await page.screenshot({ path: info.outputPath('process-done.png') });
});

test('processes the Inbox one card at a time: one picker for where it goes, and a toast for each, with Undo', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  await open(page, phone);
  const rows = inboxPane(page).locator('.inboxrow, .morerow');
  await expect(rows).toHaveCount(3);
  await expect(rows.first()).toContainText('Call the bank');
  await expect(rows.nth(1)).toContainText('Fix the gate2h estimate');

  await inboxPane(page).getByRole('button', { name: 'Process 3 items' }).click();
  await expect(card(page).getByRole('heading', { name: 'Call the bank', level: 1 })).toBeVisible();
  // Focus starts in the place field, ready to type where the item goes.
  const field = phone ? card(page).getByRole('button', { name: /^Where it goes/ }) : page.getByRole('combobox', { name: 'Where it goes' });
  await expect(field).toBeFocused();
  await page.screenshot({ path: info.outputPath('process.png') });
  if (phone) {
    for (const name of ['Where it goes: Search projects or One offs', 'Choose where it goes', 'Undo and go back', 'Skip', 'Mark done', 'More for Call the bank']) {
      await expectTapTarget(card(page).getByRole('button', { name, exact: true }));
    }
    for (const name of ['Add to this week', 'Add to next week']) await expectTapTarget(card(page).getByRole('button', { name }));
  }

  /** Picks a place, typed and Enter on desktop or a tap in the sheet on phone, then adds the item there. */
  const addTo = async (typed: string, option: string) => {
    const add = card(page).getByRole('button', { name: `Add to ${option.split(',')[0]}${option.endsWith('and to this week') ? ' and this week' : ''}`, exact: true });
    if (!phone) {
      await field.fill(typed);
      await expect(page.getByRole('option', { name: option })).toHaveAttribute('aria-selected', 'true');
      await field.press('Enter');
      // Enter only picks it; the item waits for a second Enter.
      await expect(add).toBeVisible();
      return field.press('Enter');
    }
    await field.click();
    const sheet = page.getByRole('dialog', { name: 'Where it goes' });
    await sheet.getByRole('combobox', { name: 'Where it goes' }).fill(typed);
    for (const row of await sheet.getByRole('option').all()) await expectTapTarget(row);
    await sheet.getByRole('option', { name: option }).click();
    await add.click();
  };
  const toast = page.locator('.toast');

  await addTo('paint', 'Paint the fence');
  await expect(card(page).getByRole('heading', { name: 'Fix the gate' })).toBeVisible();
  await expect(toast).toContainText('Added Call the bank to Paint the fence.');
  // The toast is the app speaking, apart from the card: above the dimmed page in the band the card leaves free on
  // desktop, and just above the thumb bar on phone, clear of everything pinned there.
  const box = (await toast.boundingBox())!;
  expect(await toast.evaluate((t) => { const r = t.getBoundingClientRect(); return t.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)); })).toBe(true);
  if (phone) {
    expect(box.y + box.height).toBeLessThanOrEqual((await card(page).locator('.pxthumb').boundingBox())!.y);
  } else {
    const c = (await card(page).boundingBox())!;
    expect(box.y).toBeGreaterThanOrEqual(c.y + c.height);
  }
  await page.screenshot({ path: info.outputPath('process-toast.png') });

  await card(page).getByRole('button', { name: 'Add to this week' }).click();
  await addTo('one', 'One offs, and to this week');
  await expect(card(page).getByRole('heading', { name: 'Buy stamps' })).toBeVisible();
  await expect(toast).toContainText('Added Fix the gate to One offs and to this week.');

  await toast.getByRole('button', { name: 'Undo' }).click();
  await expect(card(page).getByRole('heading', { name: 'Fix the gate' })).toBeVisible();
  // Undo returns the card as it was when the choice was made, toggle included.
  await expect(card(page).getByRole('button', { name: 'Add to this week' })).toHaveAttribute('aria-pressed', 'true');
  await card(page).getByRole('button', { name: 'Add to this week' }).click();
  await addTo('report', 'Write the report');
  await expect(toast).toContainText('Added Fix the gate to Write the report.');

  await deleteFromProcess(page);
  await sayDelete(page, 'Buy stamps');
  // That was the last: Process closes itself, and a green check over the empty Inbox says so, then fades.
  await expect(card(page)).toHaveCount(0);
  const check = page.locator('.clearveil');
  await expect(check).toHaveText('Inbox clear3 items processed');
  await expect(inboxPane(page).locator('.inboxclear')).toHaveText('Inbox clear');
  // The Process button went with the last item, so focus goes to the Inbox's heading.
  await expect(inboxPane(page).getByRole('heading', { name: 'Inbox', level: 1 })).toBeFocused();
  await page.screenshot({ path: info.outputPath('inbox-clear.png') });
  // The last item's toast waits until the check has gone.
  await expect(check).toHaveCount(0, { timeout: 4000 });
  await expect(toast).toContainText('Deleted Buy stamps.');
});

const centre = (box: { x: number; y: number; width: number; height: number }) => ({ x: box.x + box.width / 2, y: box.y + box.height / 2 });

test('an empty Inbox shows its quiet check and Inbox clear, centred in what is visible of the page', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  await page.clock.install({ time: NOW });
  await openSeeded(page, []);
  await nav(page).getByRole('button', { name: 'Inbox', exact: true }).click();
  const clear = inboxPane(page).locator('.inboxclear');
  await expect(clear).toHaveText('Inbox clear');
  await expect(inboxPane(page).getByText(/Inbox is empty|Anything you capture/)).toHaveCount(0);
  await screenStill(page);
  const mark = (await clear.locator('.doneck').boundingBox())!;
  expect(mark.width).toBe(64);
  // The ring quiet, the tick green.
  const role = (name: string) =>
    page.evaluate((n) => {
      const swatch = document.querySelector('[data-layout]')!.appendChild(document.createElement('i'));
      swatch.style.color = `var(${n})`;
      const colour = getComputedStyle(swatch).color;
      swatch.remove();
      return colour;
    }, name);
  await expect(clear.locator('.doneck circle')).toHaveCSS('stroke', await role('--ink-3'));
  await expect(clear.locator('.doneck path')).toHaveCSS('stroke', await role('--ok'));
  // Between what's above it, the title on phone and the intro line on desktop, and the foot of what's visible: on phone
  // the top of the Capture button, on desktop the window's foot. In the page column on desktop.
  const words = (await clear.locator('p').boundingBox())!;
  const above = (await inboxPane(page).locator(phone ? 'h1' : '.inboxintro').boundingBox())!;
  const foot = phone ? (await page.getByRole('button', { name: 'Capture a task' }).boundingBox())!.y : page.viewportSize()!.height;
  expect(Math.abs((mark.y + words.y + words.height) / 2 - (above.y + above.height + foot) / 2)).toBeLessThanOrEqual(12);
  if (!phone) expect(Math.abs(centre(mark).x - centre(above).x - (760 - above.width) / 2)).toBeLessThanOrEqual(1);
  // Nothing to scroll.
  expect(await inboxPane(page).evaluate((p) => p.scrollHeight - p.clientHeight)).toBeLessThanOrEqual(0);
});

test('phone at the largest text: the check grows to 96 points and Inbox clear stays clear of the Capture button', async ({ page }, info) => {
  test.skip(info.project.name !== 'phone', 'text size is a phone setting');
  await page.clock.install({ time: NOW });
  await openSeeded(page, []);
  await textSize(page, 53);
  await nav(page).getByRole('button', { name: 'Inbox', exact: true }).click();
  const clear = inboxPane(page).locator('.inboxclear');
  await expect(clear).toHaveText('Inbox clear');
  await screenStill(page);
  expect((await clear.locator('.doneck').boundingBox())!.width).toBe(96);
  const words = (await clear.locator('p').boundingBox())!;
  expect(words.y + words.height).toBeLessThanOrEqual((await page.getByRole('button', { name: 'Capture a task' }).boundingBox())!.y);
});

// The Inbox clear card lands on the page's quiet check, which waits hidden under it and shows as the card fades.
for (const [how, body, reduced] of [['', 0, false], [', with Reduce motion', 0, true], [', at 28pt text', 28, false]] as const) {
  test(`Process ends on Inbox clear with the card's check over the page's, which shows as it fades; Undo puts focus on Process${how}`, async ({ page }, info) => {
    const phone = info.project.name === 'phone';
    test.skip(body > 0 && !phone, 'text size is a phone setting');
    if (reduced) await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.clock.install({ time: NOW });
    await openSeeded(page, [{ type: 'task', fields: { kind: 'inbox', title: 'Call the bank' } }]);
    if (body) await textSize(page, body);
    await nav(page).getByRole('button', { name: phone ? 'Inbox, 1 to sort' : 'Inbox' }).click();
    const inbox = inboxPane(page);
    await inbox.getByRole('button', { name: 'Process 1 item' }).click();
    const add = card(page).getByRole('button', { name: 'Add to One offs', exact: true });
    const picker = page.getByRole('combobox', { name: 'Where it goes' });
    if (phone) {
      await card(page).getByRole('button', { name: 'Where it goes: Search projects or One offs', exact: true }).click();
      await page.getByRole('dialog', { name: 'Where it goes' }).getByRole('option', { name: 'One offs' }).click();
    } else {
      await picker.fill('One offs');
      await picker.press('Enter');
    }
    await expect(add).toBeVisible();
    // The page's clock stopped, so the card goes only when the test says; CSS animations play as they would. Set a
    // second ahead, as the clock runs on while the time is read, and a pause in the past throws.
    await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 1000);
    await (phone ? add.click() : picker.press('Enter'));
    const veil = page.locator('.clearveil');
    await expect.poll(async () => (await page.clock.runFor(10), await veil.count())).toBe(1);
    await expect(veil).toHaveText('Inbox clear1 item processed');
    // The list catches up a moment after Process has closed, and the page draws its check.
    const clear = inbox.locator('.inboxclear');
    await expect.poll(async () => (await page.clock.runFor(10), await clear.count())).toBe(1);
    await expect(clear).toHaveText('Inbox clear');
    // Under the card, the page's check and words wait hidden.
    await expect(clear).toHaveCSS('opacity', '0');
    // Once the card has popped in, its check sits on the page's, to the pixel.
    await veil.evaluate((v) => Promise.all(v.getAnimations({ subtree: true }).map((a) => a.finished)));
    const [ours, theirs] = [(await veil.locator('.doneck').boundingBox())!, (await clear.locator('.doneck').boundingBox())!];
    expect(Math.abs(centre(ours).x - centre(theirs).x)).toBeLessThanOrEqual(1);
    expect(Math.abs(centre(ours).y - centre(theirs).y)).toBeLessThanOrEqual(1);
    expect(Math.abs(ours.width - theirs.width)).toBeLessThanOrEqual(1);
    await page.screenshot({ path: info.outputPath('inbox-clear-landed.png') });
    // As the card goes, the page's check shows where the card's was: over --dur-medium, or at once with Reduce motion.
    await page.keyboard.press('Escape');
    await expect(veil).toHaveClass(/leaving/);
    const fade = await clear.evaluate((e) => parseFloat(getComputedStyle(e).transitionDuration));
    if (reduced) expect(fade).toBeLessThan(0.001);
    else expect(fade).toBe(0.2);
    await expect(clear).toHaveCSS('opacity', '1');
    await page.clock.runFor(400);
    await expect(veil).toHaveCount(0);
    await page.clock.resume();
    // Nothing on the page moved.
    expect(await clear.locator('.doneck').boundingBox()).toEqual(theirs);
    await expect(inbox.getByRole('heading', { name: 'Inbox', level: 1 })).toBeFocused();
    // Undo on the last toast brings the item back and takes the check away, and focus goes to Process.
    await page.locator('.toast').getByRole('button', { name: 'Undo' }).click();
    await expect(inbox.getByRole('button', { name: 'Process 1 item' })).toBeFocused();
    await expect(clear).toHaveCount(0);
  });
}

test('a new project from the picker: the form, a Created toast, then a second Enter adds the item', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  await open(page, phone);
  await inboxPane(page).getByRole('button', { name: 'Process 3 items' }).click();
  await expect(card(page).getByRole('heading', { name: 'Call the bank', level: 1 })).toBeVisible();
  if (phone) await card(page).getByRole('button', { name: 'Where it goes: Search projects or One offs', exact: true }).click();
  const picker = page.getByRole('combobox', { name: 'Where it goes' });
  await picker.fill('Fix up the shed');
  if (phone) await page.getByRole('option', { name: 'New project “Fix up the shed”' }).click();
  else await picker.press('Enter');
  const form = page.getByRole('form', { name: 'New project' });
  await expect(form.getByRole('textbox', { name: 'Name', exact: true })).toHaveValue('Fix up the shed');
  // Every project sits under a goal, and with none yet, the form opens on a new one's name.
  const goal = form.getByRole('textbox', { name: 'New goal name' });
  await expect(goal).toHaveValue('');
  await expect(form.getByRole('textbox', { name: /Milestone/ })).toHaveCount(0);
  await form.getByRole('button', { name: 'Add project' }).click();
  await expect(form.getByRole('alert')).toHaveText('Give the new goal a name.');
  await goal.fill('Home');
  await page.screenshot({ path: info.outputPath('process-new-project.png') });
  await form.getByRole('button', { name: 'Add project' }).click();
  await expect(page.locator('.toast')).toContainText('Created Fix up the shed, under Home.');
  await expect(card(page).getByRole('heading', { name: 'Call the bank', level: 1 })).toBeVisible();
  const add = card(page).getByRole('button', { name: 'Add to Fix up the shed' });
  if (!phone) await expect(add).toBeFocused();
  await page.screenshot({ path: info.outputPath('process-created.png') });
  await (phone ? add.click() : page.keyboard.press('Enter'));
  await expect(card(page).getByRole('heading', { name: 'Fix the gate', level: 1 })).toBeVisible();
  await expect(page.locator('.toast')).toContainText('Added Call the bank to Fix up the shed.');
});

// The owner's request for a long Inbox: select many items and give them a home at once, each action with one Undo.
test('edits the item on the card: its title, a description and a link, and Undo puts it back as it arrived', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  await open(page, phone);
  await inboxPane(page).getByRole('button', { name: 'Process 3 items' }).click();
  const title = card(page).getByRole('heading', { name: 'Call the bank', level: 1 }).getByRole('button');
  await expect(title).toBeVisible();
  if (phone) {
    await expectTapTarget(card(page).locator('.pxedit .pen'));
    await expectTapTarget(card(page).getByRole('button', { name: 'Add details', exact: true }));
    await expectTapTarget(card(page).getByRole('slider', { name: 'Time' }));
  }
  await title.click();
  const field = card(page).getByRole('textbox', { name: 'Title' });
  await expect(field).toBeFocused();
  await field.press('End');
  await field.pressSequentially(' about the loan');
  await card(page).getByRole('button', { name: 'Save', exact: true }).click();
  await expect(card(page).getByRole('heading', { name: 'Call the bank about the loan', level: 1 })).toBeVisible();

  await addDetail(page, 'Description');
  await card(page).getByRole('textbox', { name: 'Description' }).fill('Ask about the **rate**');
  await card(page).getByRole('button', { name: 'Save', exact: true }).click();
  await expect(card(page).locator('.pxdesc strong')).toHaveText('rate');
  if (phone) await expectTapTarget(card(page).getByRole('button', { name: 'Edit description' }));

  // A link, in Attachments, a popover on desktop and a sheet on phone; then its chip opens it again.
  await addDetail(page, 'Link');
  const links = page.getByRole('dialog', { name: 'Attachments' });
  await links.getByRole('textbox', { name: 'Address' }).fill('https://bank.example.com/loans');
  await links.getByRole('textbox', { name: 'Address' }).press('Enter');
  await expect(links.getByRole('link', { name: 'bank.example.com' })).toBeVisible();
  await page.screenshot({ path: info.outputPath('process-edited.png') });
  await links.getByRole('button', { name: 'Close' }).click();
  await expect(card(page).getByRole('button', { name: 'Attachments, 1 link' })).toBeVisible();

  await card(page).getByRole('button', { name: 'Undo and go back' }).click();
  await expect(page.locator('.toast')).toContainText('Call the bank is back as it arrived.');
  await expect(card(page).getByRole('heading', { name: 'Call the bank', level: 1 })).toBeVisible();
  await expect(card(page).getByRole('button', { name: /^Attachments/ })).toHaveCount(0);
  await expect(card(page).locator('.pxdesc')).toHaveCount(0);
});

test("a date set on the card goes with the item to a project, warned in the picker and on the project page when it's after the end", async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  await page.clock.install({ time: NOW });
  await openSeeded(page, [
    { type: 'objective', id: 'g1', fields: { title: 'Keep the house', state: 'active' } },
    { type: 'project', id: 'p1', fields: { title: 'Paint the fence', objective_id: 'g1', ...running } },
    { type: 'task', fields: { kind: 'inbox', title: 'Call the bank' } },
  ]);
  await nav(page).getByRole('button', { name: phone ? 'Inbox, 1 to sort' : 'Inbox' }).click();
  await inboxPane(page).getByRole('button', { name: 'Process 1 item' }).click();
  await expect(card(page).getByRole('heading', { name: 'Call the bank', level: 1 })).toBeVisible();
  if (phone) await expectTapTarget(card(page).getByRole('button', { name: 'Add details' }));
  await addDetail(page, 'Date');
  await card(page).getByLabel('Date', { exact: true }).fill('2027-02-10');
  await page.screenshot({ path: info.outputPath('process-date-form.png') });
  await card(page).getByRole('button', { name: 'Set date' }).click();
  await expect(card(page).getByRole('button', { name: 'Update date, Feb 10' })).toBeVisible();

  if (phone) await card(page).getByRole('button', { name: 'Where it goes: Search projects or One offs', exact: true }).click();
  await page.getByRole('combobox', { name: 'Where it goes' }).fill('paint');
  const option = page.getByRole('option', { name: 'Paint the fence, Keep the house, due after the project ends (Jan 31)' });
  await expect(option.locator('.latewarn')).toHaveText('Due after the project ends (Jan 31)');
  await page.screenshot({ path: info.outputPath('process-late.png') });
  // It only warns: the item is added, date and all.
  await (phone ? option.click() : page.keyboard.press('Enter'));
  await card(page).getByRole('button', { name: 'Add to Paint the fence', exact: true }).click();
  await expect(page.locator('.toast')).toContainText('Added Call the bank to Paint the fence, for Feb 10.');
  await expect(card(page)).toHaveCount(0);

  await openProject(page, phone, 'Keep the house', 'Paint the fence');
  const row = taskRow(page, 'Call the bank');
  await expect(row).toContainText('Feb 10');
  await expect(row).toBeVisible();
  await expect(row.locator('.latewarn')).toHaveText('Due after the project ends (Jan 31)');
  await page.screenshot({ path: info.outputPath('project-late.png') });
});

// Dec 13 (planning flows D5): rows end clean. The popup renames the item and has Process; a hold on phone, or a
// right-click on desktop, opens the row's menu.
test('an Inbox row opens its popup from anywhere on it, ends clean, and a hold or a right-click opens its menu', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  await open(page, phone);
  const row = inboxPane(page).locator('.inboxrow').nth(1);
  // The estimate's line opens it too, not only the words of the title.
  await row.getByText('2h estimate').click();
  const popup = page.getByRole('dialog', { name: 'Fix the gate' });
  await expect(popup.getByRole('region', { name: 'Actions' }).getByRole('button', { name: 'Process' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(popup).toHaveCount(0);
  await expect(row.getByRole('button', { name: /^Rename/ })).toHaveCount(0);
  await expect(row.locator('svg')).toHaveCount(0);
  await page.screenshot({ path: info.outputPath('inbox-rows.png') });

  const openMenu = async () => {
    if (!phone) return row.click({ button: 'right' });
    // Held still, it opens the menu where the finger is, and the release opens nothing.
    const box = (await row.boundingBox())!;
    const at = { pointerType: 'touch', isPrimary: true, button: 0, clientX: box.x + 40, clientY: box.y + box.height / 2 };
    await row.dispatchEvent('pointerdown', at);
    await page.clock.runFor(500);
    // The release, and the tap a finger lifted in place makes, come together, as a browser sends them.
    await row.evaluate((el, init) => {
      el.dispatchEvent(new PointerEvent('pointerup', { ...init, bubbles: true }));
      el.dispatchEvent(new MouseEvent('click', { ...init, bubbles: true }));
    }, at);
  };
  await openMenu();
  const menu = page.getByRole('menu', { name: 'Fix the gate' });
  await expect(menu.getByRole('menuitem')).toHaveText(['Process', 'Open', 'Delete…']);
  await expect(popup).toHaveCount(0);
  await page.screenshot({ path: info.outputPath('inbox-row-menu.png') });
  // Delete… asks first, with focus on Cancel, so Enter keeps the item, back on its row.
  await menu.getByRole('menuitem', { name: 'Delete…' }).click();
  await expect(deleteQuestion(page, 'Fix the gate').getByRole('button', { name: 'Cancel' })).toBeFocused();
  await page.screenshot({ path: info.outputPath('inbox-row-delete.png') });
  await page.keyboard.press('Enter');
  await expect(deleteQuestion(page, 'Fix the gate')).toHaveCount(0);
  await expect(row.getByRole('button', { name: 'Fix the gate', exact: true })).toBeFocused();
  await openMenu();
  await menu.getByRole('menuitem', { name: 'Process' }).click();
  await expect(card(page).getByRole('heading', { name: 'Fix the gate', level: 1 })).toBeVisible();
});

test('a phone Inbox row swiped from its leading edge shows Process behind it, and let go far enough opens Process', async ({ page }, info) => {
  test.skip(info.project.name !== 'phone', 'a swipe is a finger on phone');
  await open(page, true);
  const row = inboxPane(page).locator('.inboxrow').nth(1);
  const box = (await row.boundingBox())!;
  const y = box.y + box.height / 2;
  const touch = (x: number) => ({ pointerType: 'touch', isPrimary: true, button: 0, clientX: box.x + x, clientY: y });
  const swipe = async (to: number) => {
    await row.dispatchEvent('pointerdown', touch(16));
    for (const x of [40, to]) await row.dispatchEvent('pointermove', touch(x));
  };

  // Short of the mark, it slides back and opens nothing.
  await swipe(80);
  await expect(row.locator('.inboxswipe')).toHaveText('Process');
  await row.dispatchEvent('pointerup', touch(80));
  await expect(row.locator('.inboxswipe')).toHaveCount(0);
  await expect(card(page)).toHaveCount(0);

  await swipe(180);
  const behind = (await row.locator('.inboxswipe').boundingBox())!;
  expect(Math.round(behind.width)).toBe(164);
  expect(Math.round((await row.locator('.rowname').boundingBox())!.x - box.x)).toBeGreaterThanOrEqual(164);
  await page.screenshot({ path: info.outputPath('inbox-row-swiped.png') });
  await row.dispatchEvent('pointerup', touch(180));
  await expect(card(page).getByRole('heading', { name: 'Fix the gate', level: 1 })).toBeVisible();
});

test('select mode adds, deletes and makes one offs of many items at once', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  await open(page, phone);
  const pane = inboxPane(page);
  const rows = pane.locator('.inboxrow');
  const toggle = pane.getByRole('button', { name: 'Select', exact: true });
  const undo = page.getByRole('button', { name: 'Undo' });

  await toggle.click();
  await expect(pane.getByRole('status')).toHaveText('0 selected');
  if (phone) {
    // The docked Process button steps aside while selecting.
    await expect(pane.getByRole('button', { name: 'Process 3 items' })).toBeHidden();
    for (const name of ['Select all', 'Cancel', 'Add', 'Make one offs', 'Delete…']) await expectTapTarget(pane.getByRole('button', { name, exact: true }));
    await expectTapTarget(pane.getByRole('combobox', { name: 'Project to add to' }));
    // The whole row is the checkbox's label, so the row is what a finger hits.
    for (const row of await rows.all()) await expectTapTarget(row);
  }
  await pane.getByRole('checkbox', { name: 'Call the bank' }).check();
  await pane.getByText('Buy stamps').click();
  await expect(pane.getByRole('status')).toHaveText('2 selected');
  await pane.getByRole('combobox', { name: 'Project to add to' }).selectOption({ label: 'Paint the fence' });
  await pane.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(page.getByText('Added 2 items to Paint the fence.')).toBeVisible();
  await expect(rows).toHaveCount(1);
  await expect(pane.getByRole('button', { name: 'Fix the gate', exact: true })).toBeFocused();
  await undo.click();
  await expect(rows).toHaveCount(3);

  // Select all, then Delete… asks first, and one Undo brings every item back.
  await toggle.click();
  await pane.getByRole('button', { name: 'Select all' }).click();
  await expect(pane.getByRole('status')).toHaveText('3 selected');
  await pane.getByRole('button', { name: 'Delete…' }).click();
  if (phone) for (const name of ['Yes, delete', 'Cancel']) await expectTapTarget(deleteQuestion(page, '3 items').getByRole('button', { name }));
  await sayDelete(page, '3 items');
  await expect(page.getByText('Deleted 3 items.')).toBeVisible();
  await expect(pane.locator('.inboxclear')).toHaveText('Inbox clear');
  await expect(undo).toBeFocused();
  await undo.click();
  await expect(rows).toHaveCount(3);

  // Leaving select mode forgets the ticks; One offs then saves, and stays after a reload.
  await toggle.click();
  await pane.getByRole('checkbox', { name: 'Call the bank' }).check();
  await pane.getByRole('button', { name: 'Cancel' }).click();
  await expect(toggle).toBeFocused();
  await toggle.click();
  await expect(pane.getByRole('status')).toHaveText('0 selected');
  await pane.getByRole('checkbox', { name: 'Fix the gate' }).check();
  await pane.getByRole('button', { name: 'Make one offs' }).click();
  await expect(page.getByText('Made 1 one off.')).toBeVisible();
  await expect(rows).toHaveCount(2);
  await expect(pane.getByRole('button', { name: 'Buy stamps', exact: true })).toBeFocused();
  // Phone WebKit saves the database 200ms after a change.
  await page.waitForTimeout(600);
  await page.reload();
  await nav(page).getByRole('button', { name: phone ? 'Inbox, 2 to sort' : 'Inbox' }).click();
  await expect(rows).toHaveCount(2);
});

test('keyboard shortcuts on the desktop card: with Option or Alt, or alone once Settings turns them on', async ({ page }, info) => {
  test.skip(info.project.name === 'phone', 'Keyboard shortcuts are for the desktop card.');
  await open(page, false);
  await inboxPane(page).getByRole('button', { name: 'Process Fix the gate' }).click();
  await expect(card(page).getByRole('heading', { name: 'Fix the gate', level: 1 })).toBeVisible();
  const picker = page.getByRole('combobox', { name: 'Where it goes' });
  await expect(picker).toBeFocused();
  // In the place field, letters search, Enter picks the lit row, and a second Enter adds the item there.
  await page.keyboard.type('paint');
  await page.keyboard.press('Enter');
  await expect(picker).toHaveValue('Paint the fence');
  await expect(card(page).getByRole('heading', { name: 'Fix the gate' })).toBeVisible();
  await page.keyboard.press('Enter');
  await expect(card(page).getByRole('heading', { name: 'Call the bank' })).toBeVisible();
  await expect(page.locator('.toast')).toContainText('Added Fix the gate to Paint the fence.');
  // In a first run nothing carries: Enter opens the list on the place last used, said, for Enter to choose and add.
  await expect(picker).toHaveValue('');
  await expect(card(page).getByRole('button', { name: 'Choose where it goes', exact: true })).toBeVisible();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('option', { name: 'Paint the fence, same as last' })).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('Escape');
  // No button shows a key: the line under the choices does, with Option or Alt until Settings makes them work alone.
  await expect(card(page).locator('.pxlegend')).toContainText(/(⌥|Alt\+)SSkip/);
  // Option or Alt keys work from Add to as anywhere on the card.
  await page.keyboard.press('Alt+KeyZ');
  await expect(card(page).getByRole('heading', { name: 'Fix the gate' })).toBeVisible();
  await page.keyboard.press('Alt+KeyS');
  await expect(card(page).getByRole('heading', { name: 'Call the bank' })).toBeVisible();
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await expect(card(page)).toHaveCount(0);

  await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'Settings' }).click();
  await page.getByRole('checkbox', { name: 'Single-key shortcuts' }).check();
  await nav(page).getByRole('button', { name: /^Inbox/ }).click();
  await inboxPane(page).getByRole('button', { name: 'Process Fix the gate' }).click();
  await expect(picker).toBeFocused();
  // Single keys work once focus leaves the field.
  await page.keyboard.press('Escape');
  await expect(card(page).getByRole('heading', { name: 'Fix the gate', level: 1 }).getByRole('button')).toBeFocused();
  await page.keyboard.press('s');
  await expect(card(page).getByRole('heading', { name: 'Call the bank' })).toBeVisible();
  // Each new item puts focus back in Add to, where a letter searches; Esc leaves it.
  await expect(picker).toBeFocused();
  await page.keyboard.press('Escape');
  await page.keyboard.press('z');
  await expect(card(page).getByRole('heading', { name: 'Fix the gate' })).toBeVisible();
  // Back in Add to first: Esc pressed before focus gets there closes the card instead of leaving the field.
  await expect(picker).toBeFocused();
  // P opens the form on the name, selected; Esc goes back to the button that opened it.
  await page.keyboard.press('Escape');
  await page.keyboard.press('p');
  const form = card(page).getByRole('form', { name: 'New practice' });
  await expect(form.getByRole('textbox', { name: 'Name' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(form).toHaveCount(0);
  await expect(picker).toBeFocused();
  // Out of the field, where S skips.
  await page.keyboard.press('Escape');
  for (const next of ['Call the bank', 'Buy stamps']) {
    await page.keyboard.press('s');
    await expect(card(page).getByRole('heading', { name: next })).toBeVisible();
    await page.keyboard.press('Escape');
  }
  // The last skipped, Process closes, and its check says none were processed and all three are still here.
  await page.keyboard.press('s');
  await expect(card(page)).toHaveCount(0);
  await expect(page.locator('.clearveil')).toHaveText('0 items processed3 still in your Inbox');
  await expect(inboxPane(page).locator('.inboxrow')).toHaveCount(3);
});

test('makes a project under a new goal, a practice and a goal from cards, each one change with its own Undo', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  await open(page, phone);
  await inboxPane(page).getByRole('button', { name: 'Process 3 items' }).click();
  // A form in place of the picker on desktop, a sheet on phone.
  const form = (name: string) => (phone ? page.getByRole('dialog', { name }) : card(page).getByRole('form', { name }));
  const toast = page.locator('.toast');

  // Call the bank: a project under a new goal, named as typed in the picker, then the item added to it.
  await expect(card(page).getByRole('heading', { name: 'Call the bank', level: 1 })).toBeVisible();
  if (phone) await card(page).getByRole('button', { name: 'Where it goes: Search projects or One offs', exact: true }).click();
  await page.getByRole('combobox', { name: 'Where it goes' }).fill('Sort out the bank');
  await page.getByRole('option', { name: 'New project “Sort out the bank”' }).click();
  const project = form('New project');
  await expect(project.getByRole('textbox', { name: 'Name', exact: true })).toHaveValue('Sort out the bank');
  // With no goals yet, it opens on a new goal's name.
  await project.getByRole('textbox', { name: 'New goal name' }).fill('Money in order');
  await expect(project.getByText('Today to Dec 31')).toBeVisible();
  await page.screenshot({ path: info.outputPath('home-form.png') });
  await project.getByRole('button', { name: 'Add project' }).click();
  await expect(toast).toContainText('Created Sort out the bank, under Money in order.');
  await card(page).getByRole('button', { name: 'Add to Sort out the bank' }).click();
  await expect(toast).toContainText('Added Call the bank to Sort out the bank.');

  // Fix the gate: a practice it becomes, then Undo takes back both the practice and the closing.
  await expect(card(page).getByRole('heading', { name: 'Fix the gate', level: 1 })).toBeVisible();
  await fromPlaceList(page, phone, 'New practice');
  await expect(form('New practice').getByRole('combobox', { name: 'Goal' })).toHaveValue(/.+/);
  await form('New practice').getByRole('button', { name: 'Make it a practice' }).click();
  await expect(toast).toContainText('Fix the gate is now a practice.');
  await card(page).getByRole('button', { name: 'Undo and go back' }).click();
  await expect(toast).toContainText('Undone: Fix the gate removed. Fix the gate is back.');
  await expect(card(page).getByRole('heading', { name: 'Fix the gate', level: 1 })).toBeVisible();

  // A goal, keeping the item on the card to file next.
  await fromPlaceList(page, phone, 'New goal');
  await form('New goal').getByRole('textbox', { name: 'Name' }).fill('Keep the house');
  await form('New goal').getByRole('checkbox', { name: 'Put "Fix the gate" in this goal' }).uncheck();
  await form('New goal').getByRole('checkbox', { name: 'Keep it on this card to file next' }).check();
  await form('New goal').getByRole('button', { name: 'Add goal' }).click();
  await expect(toast).toContainText('Created Keep the house.');
  if (phone) {
    await card(page).getByRole('button', { name: /^Where it goes/ }).click();
    await page.getByRole('dialog', { name: 'Where it goes' }).getByRole('option', { name: 'Paint the fence' }).click();
  } else {
    await page.getByRole('combobox', { name: 'Where it goes' }).fill('paint');
    await page.keyboard.press('Enter');
  }
  await card(page).getByRole('button', { name: 'Add to Paint the fence', exact: true }).click();
  await expect(toast).toContainText('Added Fix the gate to Paint the fence.');
  await card(page).getByRole('button', { name: 'Exit' }).click();
  await expect(card(page)).toHaveCount(0);

  // Both goals are on Plan, and only Buy stamps is left to sort.
  await expect(inboxPane(page).locator('.inboxrow, .morerow')).toHaveText([/Buy stamps/]);
  await openCards(page);
  await expect(goalCard(page, 'Money in order')).toHaveAccessibleName('Money in order. 1 project');
  await expect(goalCard(page, 'Keep the house')).toHaveAccessibleName('Keep the house. Nothing active');
});

test('phone: the form for a new home rises above the keyboard with its button in view', async ({ page }, info) => {
  test.skip(info.project.name !== 'phone', 'The keyboard is a phone matter');
  await open(page, true);
  await inboxPane(page).getByRole('button', { name: 'Process 3 items' }).click();
  await card(page).getByRole('button', { name: 'Where it goes: Search projects or One offs', exact: true }).click();
  await page.getByRole('option', { name: 'New project' }).click();
  const sheet = page.getByRole('dialog', { name: 'New project' });
  const height = page.viewportSize()!.height;
  // As app/keyboard.ts sets it for a 336pt keyboard.
  await page.evaluate((room) => {
    document.documentElement.style.setProperty('--keyboard', '336px');
    document.documentElement.style.setProperty('--viewport', `${room}px`);
  }, height - 336);
  await expect.poll(async () => Math.round((await sheet.boundingBox())!.y + (await sheet.boundingBox())!.height)).toBe(height - 336);
  const add = sheet.getByRole('button', { name: 'Add project' });
  await expect(add).toBeInViewport();
  expect((await add.boundingBox())!.y + (await add.boundingBox())!.height).toBeLessThanOrEqual(height - 336);
  for (const name of ['Clear name', 'Cancel new goal', 'Cancel']) {
    const box = await sheet.getByRole('button', { name, exact: true }).boundingBox();
    expect(box!.height, name).toBeGreaterThanOrEqual(44);
  }
  await page.screenshot({ path: info.outputPath('home-sheet.png') });
});

// The largest iPhone size the app is tested at, with its keyboard, and the smallest, with the shorter keyboard it has.
for (const [width, height, keyboard] of [
  [390, 844, 336],
  [375, 667, 260],
] as const) {
  test(`phone at ${width}×${height}: the Capture sheet rises above the keyboard, which covers the page rather than shrinking it, and its list fits there without moving the field`, async ({ page }, info) => {
    test.skip(info.project.name !== 'phone', 'The keyboard is a phone matter');
    await page.setViewportSize({ width, height });
    await open(page, true);
    await page.getByRole('button', { name: 'Capture a task' }).click();
    const sheet = page.getByRole('dialog', { name: 'Capture' });
    const field = sheet.getByRole('combobox', { name: 'Capture to Inbox' });
    const save = sheet.getByRole('button', { name: 'Save' });
    // A browser can't open a keyboard in a test, so this sets what app/keyboard.ts would.
    await page.evaluate(([px, room]) => {
      document.documentElement.style.setProperty('--keyboard', `${px}px`);
      document.documentElement.style.setProperty('--viewport', `${room}px`);
    }, [keyboard, height - keyboard]);
    await expect.poll(async () => Math.round((await sheet.boundingBox())!.y + (await sheet.boundingBox())!.height)).toBe(height - keyboard);
    const clear = async (control: Locator) => {
      await expect(control).toBeInViewport();
      const box = (await control.boundingBox())!;
      expect(box.y + box.height, (await control.getAttribute('aria-label')) ?? undefined).toBeLessThanOrEqual(height - keyboard);
      expect(box.y).toBeGreaterThanOrEqual(0);
    };
    const cancel = sheet.getByRole('button', { name: 'Cancel' });
    // The name, Estimate under it, and Cancel and Save all clear the keyboard.
    for (const control of [field, sheet.getByRole('slider', { name: 'Time estimate' }), cancel, save]) await clear(control);

    // Typing what matches opens the list, with Estimate waiting in Add details; the name, the first match, whole and inside
    // the list, and Cancel and Save still clear the keyboard, and the sheet doesn't scroll.
    await field.pressSequentially('the');
    const list = sheet.getByRole('listbox', { name: 'A new task or one you have' });
    await expect(list.getByRole('option')).toHaveCount(3);
    await expect(sheet.getByRole('slider', { name: 'Time estimate' })).toHaveCount(0);
    const match = list.getByRole('option').nth(1);
    for (const control of [field, match, cancel, save]) await clear(control);
    const [row, box] = [(await match.boundingBox())!, (await list.boundingBox())!];
    expect(row.y + row.height).toBeLessThanOrEqual(box.y + box.height);
    expect(await sheet.evaluate((el) => el.scrollHeight - el.clientHeight)).toBeLessThanOrEqual(1);
    const at = (await field.boundingBox())!.y;
    const tall = (await list.boundingBox())!.height;
    await page.screenshot({ path: info.outputPath(`capture-keyboard-${width}.png`) });
    // Narrowed to one match, then to none, the list keeps its height and the field stays where it is.
    await field.pressSequentially(' bank');
    await expect(list.getByRole('option')).toHaveCount(2);
    await field.pressSequentially(' and the post office');
    await expect(list.getByRole('option')).toHaveCount(1);
    expect((await list.boundingBox())!.height).toBe(tall);
    expect((await field.boundingBox())!.y).toBe(at);
    // With the details open too the sheet scrolls, and its top, which drags it down to close, stays at the top in reach.
    // Scrolled to the end once the details have eased open, which until then the sheet has no room for.
    await sheet.getByRole('button', { name: 'Add details' }).click();
    await expect(sheet.locator('.foldbox[data-moving]')).toHaveCount(0);
    await expect
      .poll(() =>
        sheet.evaluate((e) => {
          e.scrollTo(0, e.scrollHeight);
          return e.scrollTop;
        }),
      )
      .toBeGreaterThan(0);
    expect(Math.round((await sheet.locator('.capgrab').boundingBox())!.y)).toBe(Math.round((await sheet.boundingBox())!.y));
  });
}

/**
 * A finger on the Capture sheet's grabber, as touch pointer events: put down, then moved to each of `moves` px below
 * where it went down, then let go there if `up`. Returns how many animations the sheet then runs, read at once: its
 * own, not the 0.01ms transitions every change gets with reduced motion.
 */
function fingerOnGrabber(page: Page, moves: number[], o: { down?: boolean; up?: boolean }) {
  return page
    .getByRole('dialog', { name: 'Capture' })
    .locator('.capgrabber')
    .evaluate(
      (grabber, { moves, down, up }) => {
        const box = grabber.getBoundingClientRect();
        const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
        const at = (type: string, dy: number) => new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 7, pointerType: 'touch', isPrimary: true, button: 0, buttons: 1, clientX: x, clientY: y + dy });
        const w = window as Window & { fingerFrom?: number };
        if (down) {
          w.fingerFrom = y;
          grabber.dispatchEvent(at('pointerdown', 0));
        }
        const from = w.fingerFrom! - y;
        for (const dy of moves) window.dispatchEvent(at('pointermove', from + dy));
        if (up) window.dispatchEvent(at('pointerup', from + moves.at(-1)!));
        return grabber
          .closest('[role="dialog"]')!
          .getAnimations()
          .filter((a) => !(a instanceof CSSTransition)).length;
      },
      { moves, down: !!o.down, up: !!o.up },
    );
}

test('phone: the Capture sheet drags down from its top to close as a tap outside does, and springs back from a short drag', async ({ page }, info) => {
  test.skip(info.project.name !== 'phone', 'A phone sheet');
  await open(page, true);
  await page.getByRole('button', { name: 'Capture a task' }).click();
  const sheet = page.getByRole('dialog', { name: 'Capture' });
  const field = sheet.getByRole('combobox', { name: 'Capture to Inbox' });
  await field.fill('Return the books');
  // The grabber and the heading are one strip across the top, a tap target tall.
  await expectTapTarget(sheet.locator('.capgrab'));
  // Cancel closes it too, for a screen reader or switch, which can't drag or reach the page behind.
  await expectTapTarget(sheet.getByRole('button', { name: 'Cancel' }));
  const rest = (await sheet.boundingBox())!.y;
  const scrim = () => sheet.evaluate((e) => Number(getComputedStyle(e.previousElementSibling!).opacity));

  // It follows the finger down, and the page behind lightens as it goes. Brought back near the top and let go, it
  // springs back, holding what was typed, with the field still focused.
  await fingerOnGrabber(page, [40, 120], { down: true });
  expect(Math.round((await sheet.boundingBox())!.y - rest)).toBe(120);
  expect(await scrim()).toBeLessThan(1);
  expect(await fingerOnGrabber(page, [60, 5], { up: true })).toBe(1);
  await sheet.evaluate((e) => Promise.all(e.getAnimations().map((a) => a.finished)));
  expect(Math.round((await sheet.boundingBox())!.y)).toBe(Math.round(rest));
  await expect(field).toHaveValue('Return the books');
  await expect(field).toBeFocused();
  await expect.poll(scrim).toBe(1);

  // With reduced motion it's back at once.
  await page.emulateMedia({ reducedMotion: 'reduce' });
  expect(await fingerOnGrabber(page, [40, 5], { down: true, up: true })).toBe(0);
  expect(Math.round((await sheet.boundingBox())!.y)).toBe(Math.round(rest));
  await page.emulateMedia({ reducedMotion: 'no-preference' });

  // Far enough down, it slides the rest of the way out and closes as a tap outside does: nothing is saved, focus goes
  // back to the button that opened it, and Capture opens empty again.
  expect(await fingerOnGrabber(page, [100, 240], { down: true, up: true })).toBe(1);
  await expect(sheet).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Capture a task' })).toBeFocused();
  await expect(nav(page).getByRole('button', { name: 'Inbox, 3 to sort' })).toBeVisible();
  await page.getByRole('button', { name: 'Capture a task' }).click();
  await expect(field).toHaveValue('');
});

// A real finger, which only Chromium's CDP can move: Playwright's WebKit can't, and the iPhone Simulator test drags the
// app itself. On an iPhone a drag that paints the page again on each move falls well behind the finger, so the sheet
// must move, and the page behind fade, without painting anything.
test.describe('at phone size, with a real finger', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  test.skip(onMac, "Phone size with a finger, which only Chromium's own pages take: the Mac app draws the desktop layout, in a window at least 900 wide.");

  test("the Capture sheet follows a finger on its top in each move's frame, painting nothing, and a quick short flick closes it", async ({ page }, info) => {
    test.skip(info.project.name !== 'desktop', "Only Chromium's CDP moves a real finger");
    // Over the Inbox, where nothing redraws on a timer as Today's hours do.
    await openSeeded(page, records);
    await nav(page).getByRole('button', { name: 'Inbox, 3 to sort' }).click();
    await page.getByRole('button', { name: 'Capture a task' }).click();
    const sheet = page.getByRole('dialog', { name: 'Capture' });
    const field = sheet.getByRole('combobox', { name: 'Capture to Inbox' });
    await field.fill('Return the books');
    // A browser can't open a keyboard in a test, so this sets what app/keyboard.ts would, as an iPhone 13's.
    await page.evaluate(() => document.documentElement.style.setProperty('--keyboard', '336px'));
    await expect.poll(async () => Math.round((await sheet.boundingBox())!.y + (await sheet.boundingBox())!.height)).toBe(844 - 336);
    // Every screen's code and stylesheet loaded, and Today gone from under the Inbox as it came in, so nothing restyles
    // the page mid-drag.
    await settled(page);
    await expect(page.locator('.pane[data-leave]')).toHaveCount(0);
    // How far down the sheet is drawn in this frame: Chromium hands a page a frame's touch moves before its animation
    // frame callbacks.
    const drawnAt = () =>
      sheet.evaluate((el) => new Promise<number>((done) => requestAnimationFrame(() => done(Math.round(new DOMMatrixReadOnly(getComputedStyle(el).transform).m42)))));
    const cdp = await page.context().newCDPSession(page);
    const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', x = 0, y = 0) =>
      cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y, id: 1 }] });

    // A slow drag from the heading: from the first move, in each move's frame, the sheet is as far down as the finger.
    // The drag's first frame puts the sheet and the scrim on layers of their own, and from then on nothing is painted.
    const heading = (await sheet.locator('.capgrab label').boundingBox())!;
    const [x, y] = [heading.x + heading.width / 2, heading.y + heading.height / 2];
    const browser = page.context().browser()!;
    await browser.startTracing(page, { categories: ['devtools.timeline'] });
    await touch('touchStart', x, y);
    const moves = [1, 2, 4, 8, 16, 32, 64, 96, 128, 160, 120, 60, 10];
    const drawn: number[] = [];
    for (const dy of moves) {
      await touch('touchMove', x, y + dy);
      drawn.push(await drawnAt());
    }
    type Event = { name: string; ts: number; args?: { data?: { type?: string; nodeName?: string } } };
    const { traceEvents } = JSON.parse((await browser.stopTracing()).toString()) as { traceEvents: Event[] };
    const secondMove = traceEvents
      .filter((e) => e.name === 'EventDispatch' && e.args?.data?.type === 'pointermove')
      .map((e) => e.ts)
      .sort((a, b) => a - b)[1]!;
    expect(drawn).toEqual(moves);
    expect(traceEvents.filter((e) => e.name === 'Paint' && e.ts > secondMove).map((e) => e.args?.data?.nodeName)).toEqual([]);
    // Let go near the top while pushing it back up, it springs back, keeping what was typed.
    await touch('touchEnd');
    await sheet.evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)));
    expect(await drawnAt()).toBe(0);
    await expect(field).toHaveValue('Return the books');

    // A drag too short for the phone to count it as anything but a tap, from the sheet's top edge: the tap that follows
    // lands where the finger went down, which the sheet has moved off, so it must reach neither the page behind, closing
    // the sheet, nor anything that takes focus from the field.
    const top = (await sheet.boundingBox())!;
    await touch('touchStart', x, top.y + 3);
    await touch('touchMove', x, top.y + 9);
    await touch('touchEnd');
    await sheet.evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)));
    await expect(field).toBeFocused();
    await expect(field).toHaveValue('Return the books');

    // A quick flick of 24px from the grabber closes it, as a tap outside does.
    const grabber = (await sheet.locator('.capgrabber').boundingBox())!;
    const [gx, gy] = [grabber.x + grabber.width / 2, grabber.y + grabber.height / 2];
    await touch('touchStart', gx, gy);
    // Sent at once, as fast as a finger flicks.
    await Promise.all([...[8, 16, 24].map((dy) => touch('touchMove', gx, gy + dy)), touch('touchEnd')]);
    await expect(sheet).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Capture a task' })).toBeFocused();
  });
});
