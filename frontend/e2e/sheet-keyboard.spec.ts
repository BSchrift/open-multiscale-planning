// Every phone sheet with a text field keeps its buttons in reach above the keyboard, its top on the screen, and the line
// being typed in view above them. A browser can't open a keyboard in a test. On an iPhone the keyboard covers the web
// view rather than shrinking it (the app has no Capacitor Keyboard plugin to resize it), and app/keyboard.ts reads how
// much it covers from the visual viewport. So this has the visual viewport end where an iPhone's keyboard and the bar of
// arrows and Done above it begin, 380pt up, as keyboard.ts would see it, and draws a stand-in keyboard there for the
// screenshots. The iPhone's own versions of these, with the real keyboard, are in TaskPopupUITests and CaptureUITests.
import { expect, test } from './platform';
import type { Locator, Page } from '@playwright/test';
import { addTo, openGoal, openInGoal, openSeeded, textSize } from './seed';
import type { Seed } from './seed';

test.use({ timezoneId: 'America/Chicago' });

const NOW = new Date('2026-11-02T20:00:00Z'); // Monday 2pm
const KEYBOARD = 380;
const running = { state: 'active', start: '2026-10-01', end: '2027-01-31' };
const records: Seed[] = [
  { type: 'objective', id: 'g1', fields: { title: 'Learn to bake bread', state: 'active' } },
  { type: 'project', id: 'p1', fields: { objective_id: 'g1', title: 'Bake a sourdough loaf', ...running } },
  { type: 'milestone', id: 'm1', fields: { project_id: 'p1', title: 'Make a starter', due: '2026-11-20' } },
  { type: 'task', id: 't1', fields: { kind: 'project', project_id: 'p1', milestone_id: 'm1', title: 'Feed the starter', estimate_min: 120 } },
  { type: 'task', fields: { kind: 'inbox', title: 'Call the bank' } },
  { type: 'task', fields: { kind: 'inbox', title: 'Fix the gate' } },
  { type: 'task', fields: { kind: 'inbox', title: 'Buy stamps' } },
  { type: 'memo', id: 'note:n1', fields: { title: 'Gate code at the allotment', saved_on: '2026-11-02' } },
];

const nav = (page: Page) => page.getByRole('navigation', { name: 'Main' });

test.beforeEach(async ({ page }, info) => {
  test.skip(info.project.name !== 'phone', 'The keyboard is a phone matter');
  await page.clock.install({ time: NOW });
  await openSeeded(page, records);
});

/** The keyboard up, as keyboard.ts sees it on an iPhone, with a stand-in drawn where it covers. Returns its top. */
async function keyboardUp(page: Page): Promise<number> {
  const top = page.viewportSize()!.height - KEYBOARD;
  await page.evaluate(
    ({ keyboard, room }) => {
      Object.defineProperty(window.visualViewport!, 'height', { configurable: true, get: () => room });
      window.visualViewport!.dispatchEvent(new Event('resize'));
      if (document.getElementById('standin-keyboard')) return;
      const stand = document.createElement('div');
      stand.id = 'standin-keyboard';
      stand.setAttribute('aria-hidden', 'true');
      stand.textContent = 'Keyboard';
      stand.style.cssText = `position:fixed;left:0;right:0;bottom:0;height:${keyboard}px;z-index:2147483647;pointer-events:none;box-sizing:border-box;border-top:44px solid #f0f0f2;background:#d1d3d9;color:#555;font:16px sans-serif;display:flex;align-items:center;justify-content:center`;
      document.body.append(stand);
    },
    { keyboard: KEYBOARD, room: top },
  );
  return top;
}

/** The keyboard put away by its bar's Done, which takes the cursor from the field with it. */
async function keyboardDown(page: Page): Promise<void> {
  await page.evaluate(() => {
    (document.activeElement as HTMLElement).blur();
    delete (window.visualViewport as { height?: number }).height;
    window.visualViewport!.dispatchEvent(new Event('resize'));
    document.getElementById('standin-keyboard')!.remove();
  });
}

/** Where a press in an element's middle lands: on it, or on what's over it. */
const pressed = (control: Locator) =>
  control.evaluate((el) => {
    const r = el.getBoundingClientRect();
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return el.contains(hit) ? 'itself' : (hit?.closest('button, input, [class]')?.outerHTML.slice(0, 80) ?? 'nothing');
  });

/** The sheet sits on the keyboard with its top on the screen, and a tap on each control, clear above it, reaches it. */
async function inReach(sheet: Locator, top: number, controls: Locator[]): Promise<void> {
  // A popup rises as it opens (task.css), and on a busy runner it was still rising when its buttons were measured, so
  // Save read as under the keyboard. Measure where it comes to rest.
  await sheet.evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)));
  await expect.poll(async () => Math.round(await sheet.evaluate((el) => el.getBoundingClientRect().bottom))).toBe(top);
  expect(await sheet.evaluate((el) => el.getBoundingClientRect().top)).toBeGreaterThanOrEqual(0);
  for (const control of controls) {
    const box = await control.evaluate((el) => {
      const r = el.getBoundingClientRect();
      return { top: r.top, bottom: r.bottom, hit: el.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)) };
    });
    expect(box.top, `${control} starts above the screen`).toBeGreaterThanOrEqual(0);
    expect(box.bottom, `${control} reaches under the keyboard`).toBeLessThanOrEqual(top);
    expect(box.hit, `a tap on ${control} lands on something else`).toBe(true);
  }
}

/**
 * Whether the caret in a text area shows: above the bar and the keyboard, with space between it and the bar and nothing
 * drawn over it. The app leaves 16px there (scroll-padding in shell.css and task.css), and this asks for half, as the
 * browser rounds where it scrolls to. A text area's caret has no range in the page to measure, so a copy of the field,
 * holding the text up to the caret and a mark at its end, laid over the field and scrolled with it, gives the caret's
 * rect. Says where it is when it doesn't show.
 */
async function caretShows(field: Locator, bar: Locator, keyboardTop: number): Promise<string> {
  const barTop = await bar.evaluate((el) => el.getBoundingClientRect().top);
  return field.evaluate(
    (el, { barTop, keyboardTop }) => {
      const area = el as HTMLTextAreaElement;
      const style = getComputedStyle(area);
      const copy = document.createElement('div');
      const sides = ['top', 'right', 'bottom', 'left'].flatMap((side) => [`padding-${side}`, `border-${side}-width`, `border-${side}-style`]);
      for (const name of ['box-sizing', 'width', ...sides, 'font-family', 'font-size', 'font-weight', 'font-style', 'line-height', 'letter-spacing', 'word-spacing', 'overflow-wrap', 'word-break', 'tab-size']) {
        copy.style.setProperty(name, style.getPropertyValue(name));
      }
      const box = area.getBoundingClientRect();
      Object.assign(copy.style, { position: 'fixed', left: `${box.left}px`, top: `${box.top - area.scrollTop}px`, whiteSpace: 'pre-wrap', visibility: 'hidden' });
      copy.textContent = area.value.slice(0, area.selectionEnd);
      const mark = copy.appendChild(document.createElement('span'));
      mark.textContent = '\u200b';
      document.body.append(copy);
      const caret = mark.getBoundingClientRect();
      copy.remove();
      const x = Math.min(caret.left + 1, box.right - 2);
      const over = [caret.top + 1, caret.bottom - 1].map((y) => document.elementFromPoint(x, y)).find((hit) => hit !== area);
      if (!over && caret.top >= 0 && caret.bottom + 8 <= barTop && caret.bottom <= keyboardTop) return 'shows';
      return `the caret, ${caret.top.toFixed(2)} to ${caret.bottom.toFixed(2)}, is under ${over?.outerHTML.slice(0, 60) ?? 'nothing'}; the bar starts at ${barTop.toFixed(2)}`;
    },
    { barTop, keyboardTop },
  );
}

/** Types line after line into a sheet's description, with the keyboard up, the line being typed in view after each. */
async function typeLines(page: Page, sheet: Locator, bar: Locator): Promise<void> {
  const description = sheet.getByRole('textbox', { name: 'Description' });
  await description.click();
  const top = await keyboardUp(page);
  await inReach(sheet, top, [bar]);
  for (const line of ['They have like 4: find out which is best', 'or if the one by the station', 'still does weekends', 'Ask about parking', 'Bring the card', 'And the receipt']) {
    await page.keyboard.type(line);
    await page.keyboard.press('Enter');
    await expect.poll(() => caretShows(description, bar, top), { message: `after typing "${line}"` }).toBe('shows');
  }
}

const openProject = (page: Page) => openInGoal(page, 'Learn to bake bread', 'Bake a sourdough loaf');

test("Add task's Add and Cancel stay at the foot of its sheet, where Add adds", async ({ page }, info) => {
  await openProject(page);
  await page.getByRole('button', { name: 'Add task to Make a starter' }).click();
  const sheet = page.getByRole('dialog', { name: 'Add task' });
  const top = await keyboardUp(page);
  await page.screenshot({ path: info.outputPath('add-task.png') });
  await inReach(sheet, top, [sheet.getByLabel('Title'), sheet.getByRole('button', { name: 'Add' }), sheet.getByRole('button', { name: 'Cancel' })]);
  await sheet.getByLabel('Title').fill('Proof the dough');
  await sheet.getByRole('button', { name: 'Add' }).click();
  await expect(sheet.getByText('Added Proof the dough to Make a starter.')).toBeVisible();
});

test("the task popup's Save and Cancel stay above the keyboard, with its name on the screen", async ({ page }, info) => {
  await openProject(page);
  await page.getByRole('button', { name: 'Feed the starter', exact: true }).click();
  const popup = page.getByRole('dialog', { name: 'Feed the starter' });
  await popup.getByRole('textbox', { name: 'Description' }).click();
  const top = await keyboardUp(page);
  await page.screenshot({ path: info.outputPath('task-popup.png') });
  await inReach(popup, top, [popup.getByRole('button', { name: 'Rename Feed the starter' }), popup.getByRole('button', { name: 'Save' }), popup.getByRole('button', { name: 'Cancel' })]);
});

// On iOS 26 the keyboard bar's Next skips a field something covers, and stayed in Address, so a link's name went on its end.
test("a link's two fields both show above the task popup's buttons once the keyboard is up", async ({ page }, info) => {
  await openProject(page);
  await page.getByRole('button', { name: 'Feed the starter', exact: true }).click();
  const popup = page.getByRole('dialog', { name: 'Feed the starter' });
  await popup.getByRole('button', { name: 'Add link' }).click();
  await expect(popup.getByLabel('Address')).toBeFocused();
  const top = await keyboardUp(page);
  await page.screenshot({ path: info.outputPath('add-link.png') });
  await expect.poll(() => pressed(popup.getByLabel('Name (optional)'))).toBe('itself');
  await inReach(popup, top, [popup.getByLabel('Address'), popup.getByLabel('Name (optional)'), popup.getByRole('button', { name: 'Save' })]);
});

// The bar steps aside while the keyboard is up, and came back over them.
test("Process's Save and Cancel under a description stay in sight as the keyboard goes and the bar comes back", async ({ page }, info) => {
  // An iPhone 13 Pro's screen between its status bar and its home indicator, where the bar holds the whole decision.
  await page.setViewportSize({ width: 390, height: 763 });
  await nav(page).getByRole('button', { name: 'Inbox, 3 to sort' }).click();
  await page.getByRole('button', { name: 'Process 3 items' }).click();
  const card = page.getByRole('dialog', { name: 'Process Inbox' });
  await card.getByRole('button', { name: 'Add details' }).click();
  await page.getByRole('dialog', { name: 'Add details' }).getByRole('button', { name: 'Description' }).click();
  const description = card.getByRole('textbox', { name: 'Description' });
  await expect(description).toBeFocused();
  await keyboardUp(page);
  await page.keyboard.type('Ask about the rate');
  await keyboardDown(page);
  await expect(card.getByRole('button', { name: /^Where it goes/ })).toBeVisible();
  await page.screenshot({ path: info.outputPath('process-description.png') });
  for (const name of ['Save', 'Cancel']) await expect.poll(() => pressed(card.getByRole('button', { name, exact: true }))).toBe('itself');
  await card.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(card.getByText('Ask about the rate')).toBeVisible();
});

test("the note popup's Save and Cancel stay above the keyboard, with its name on the screen", async ({ page }, info) => {
  await nav(page).getByRole('button', { name: 'More' }).click();
  await page.getByRole('button', { name: /^Notes/ }).click();
  await page.getByRole('button', { name: /^Gate code at the allotment/ }).click();
  const popup = page.getByRole('dialog', { name: /^Note: / });
  const top = await keyboardUp(page);
  await page.screenshot({ path: info.outputPath('note-popup.png') });
  await inReach(popup, top, [popup.getByRole('button', { name: 'Rename Gate code at the allotment' }), popup.getByRole('button', { name: 'Save' })]);
});

test("Process's forms for a new practice, goal and project keep their buttons above the keyboard", async ({ page }, info) => {
  await nav(page).getByRole('button', { name: 'Inbox, 3 to sort' }).click();
  await page.getByRole('button', { name: 'Process 3 items' }).click();
  const card = page.getByRole('dialog', { name: 'Process Inbox' });
  // Each is a row at the foot of Where it goes, whose sheet of places opens from the card.
  const forms = [
    { name: 'New practice', save: 'Make it a practice' },
    { name: 'New goal', save: 'Add goal' },
    { name: 'New project', save: 'Add project' },
  ];
  for (const form of forms) {
    await card.getByRole('button', { name: /^Where it goes/ }).click();
    await page.getByRole('dialog', { name: 'Where it goes' }).getByRole('option', { name: form.name, exact: true }).click();
    const sheet = page.getByRole('dialog', { name: form.name });
    const top = await keyboardUp(page);
    await page.screenshot({ path: info.outputPath(`${form.name.toLowerCase().replace(' ', '-')}.png`) });
    await inReach(sheet, top, [sheet.getByRole('textbox', { name: 'Name' }), sheet.getByRole('button', { name: form.save }), sheet.getByRole('button', { name: 'Cancel', exact: true })]);
    await sheet.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(sheet).toBeHidden();
  }
});

test('a tall Add a one off keeps Add above the keyboard', async ({ page }, info) => {
  await nav(page).getByRole('button', { name: 'One offs' }).click();
  await page.locator(".pane[aria-label='One offs']:visible").getByRole('button', { name: 'Add one off' }).click();
  const sheet = page.getByRole('dialog', { name: 'Add a one off' });
  // The twelve months make it taller than the room the keyboard leaves.
  await sheet.getByLabel('Repeats').selectOption('seasonal');
  const top = await keyboardUp(page);
  await page.screenshot({ path: info.outputPath('add-one-off.png') });
  await inReach(sheet, top, [sheet.getByRole('button', { name: 'Add one off' }), sheet.getByRole('button', { name: 'Cancel' })]);
});

test('Add practice and Capture with its details open keep their buttons above the keyboard', async ({ page }, info) => {
  await openGoal(page, 'Learn to bake bread');
  await addTo(page, 'Learn to bake bread', 'Add practice');
  const practice = page.getByRole('dialog', { name: 'Add practice' });
  const top = await keyboardUp(page);
  await page.screenshot({ path: info.outputPath('add-practice.png') });
  await inReach(practice, top, [practice.getByRole('textbox', { name: 'Name' }), practice.getByRole('button', { name: 'Add practice' })]);
  await practice.getByRole('button', { name: 'Cancel' }).click();

  await page.getByRole('button', { name: 'Capture a task' }).click();
  const capture = page.getByRole('dialog', { name: 'Capture' });
  await capture.getByRole('button', { name: 'Add details' }).click();
  await page.screenshot({ path: info.outputPath('capture.png') });
  await inReach(capture, top, [capture.getByRole('button', { name: 'Save' })]);
});

test("Capture's description keeps the line being typed above Save and the keyboard as it grows", async ({ page }, info) => {
  await page.getByRole('button', { name: 'Capture a task' }).click();
  const capture = page.getByRole('dialog', { name: 'Capture' });
  await page.keyboard.type('Pick a gym');
  await capture.getByRole('button', { name: 'Add details' }).click();
  await typeLines(page, capture, capture.getByRole('button', { name: 'Save' }).locator('..'));
  await page.screenshot({ path: info.outputPath('capture-description.png') });
});

test("Add task's description keeps the line being typed above its buttons", async ({ page }) => {
  await openProject(page);
  await page.getByRole('button', { name: 'Add task to Make a starter' }).click();
  const add = page.getByRole('dialog', { name: 'Add task' });
  await add.getByLabel('Title').fill('Proof the dough');
  await typeLines(page, add, add.getByRole('button', { name: 'Add' }).locator('..'));
});

// On a page of its own, so the popup opens with the keyboard down, as it does for a person. Opened after Add task, with
// the keyboard still up, its lines could land clear of the bar without the popup keeping them there.
test("the task popup's description keeps the line being typed above its buttons", async ({ page }) => {
  await openProject(page);
  await page.getByRole('button', { name: 'Feed the starter', exact: true }).click();
  const popup = page.getByRole('dialog', { name: 'Feed the starter' });
  await typeLines(page, popup, popup.getByRole('button', { name: 'Save' }).locator('..'));
});

test('at the largest text, the task popup keeps the line being typed just above the keyboard, with no blank under it', async ({ page }) => {
  await openProject(page);
  await textSize(page, 53);
  await page.getByRole('button', { name: 'Feed the starter', exact: true }).click();
  const popup = page.getByRole('dialog', { name: 'Feed the starter' });
  const description = popup.getByRole('textbox', { name: 'Description' });
  await description.click();
  const top = await keyboardUp(page);
  await inReach(popup, top, []);
  for (const line of ['Which is best', 'or the station', 'on weekends']) {
    await page.keyboard.type(line);
    await page.keyboard.press('Enter');
    // Its buttons scroll with the rest at this size, so the keyboard is what the line stays above.
    await expect.poll(() => caretShows(description, page.locator('#standin-keyboard'), top), { message: `after typing "${line}"` }).toBe('shows');
  }
  // The popup's form scrolls in the sheet, down to its foot; the sheet itself stays put.
  expect(await popup.evaluate((el) => el.scrollTop)).toBe(0);
});
