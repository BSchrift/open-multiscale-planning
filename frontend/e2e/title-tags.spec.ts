// Tags typed in a task's title, wherever one is typed: the forms that add a task and the two places one is renamed. The
// tags' list opens under the field and in sight, the Saves as line says what's saved, and pressing the form's button with
// the list still open saves the title without the tag. Desktop and phone.

import { expect, test } from './platform';
import type { Locator, Page } from '@playwright/test';
import { openProject } from './journeys/journey';
import { expectOnTop, expectTapTarget, openSeeded, pane, readRecord, screenStill, startPlanningOnToday, textSize } from './seed';
import type { Seed } from './seed';

test.use({ timezoneId: 'America/Chicago' });

const NOW = new Date('2026-11-02T20:00:00Z'); // Monday 2pm.
const SHOTS = process.env.E2E_SHOTS;

const records: Seed[] = [
  { type: 'objective', id: 'g1', fields: { title: 'Learn to bake bread', state: 'active' } },
  { type: 'project', id: 'p1', fields: { objective_id: 'g1', title: 'Rye bread', state: 'active', start: '2026-10-01', end: '2027-01-31' } },
  { type: 'milestone', id: 'm1', fields: { project_id: 'p1', title: 'First loaf', due: '2026-11-20' } },
  { type: 'task', id: 't1', fields: { kind: 'project', project_id: 'p1', milestone_id: 'm1', title: 'Feed the starter', estimate_min: 30, tags: ['kitchen'] } },
  { type: 'task', id: 'o1', fields: { kind: 'one_off', title: 'Return the drill', schedule: { type: 'once' }, tags: ['errands'] } },
  { type: 'task', id: 'i1', fields: { kind: 'inbox', title: 'Call the bank', tags: ['calls'] } },
  { type: 'memo', id: 'n1', fields: { title: 'Shops on the high street', tags: ['errands', 'home'] } },
];

const list = (page: Page) => page.getByRole('listbox', { name: 'Tags' });

async function shoot(page: Page, name: string) {
  if (!SHOTS) return;
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    await page.screenshot({ path: `${SHOTS}/${name}-${scheme}.png`, animations: 'disabled' });
  }
  await page.emulateMedia({ colorScheme: 'light' });
}

async function open(page: Page) {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.clock.install({ time: NOW });
  await openSeeded(page, records);
  return errors;
}

/** A screen from the sidebar on desktop, or from More on phone. */
async function go(page: Page, phone: boolean, label: 'One offs' | 'Done') {
  const nav = page.getByRole('navigation', { name: 'Main' });
  if (phone) {
    await nav.getByRole('button', { name: 'More' }).click();
    await page.getByRole('button', { name: new RegExp(`^${label}`) }).click();
  } else await nav.getByRole('button', { name: label, exact: true }).click();
  await expect(pane(page, label)).toBeVisible();
  await screenStill(page);
}

const inbox = (page: Page) => page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: /^Inbox/ });

/** Types a tag in the title, checking its list is whole and in sight, then presses the form's button with it still open. */
async function tagAndSave(page: Page, phone: boolean, form: Locator, field: Locator, title: string, press: string, shot: string) {
  await expect(field).toBeFocused();
  await field.press('ControlOrMeta+a');
  await field.pressSequentially(`${title} #er`);
  const options = list(page).getByRole('option');
  await expect(options).toHaveCount(2);
  await expect(options.first()).toHaveAccessibleName(/^#errands, \d items$/);
  await expect(options.first()).toHaveAttribute('aria-selected', 'false');
  if (phone) await expectTapTarget(options.first());
  await expect(list(page)).toBeInViewport({ ratio: 1 });
  await expectOnTop(options.first());
  const [line, box] = await Promise.all([field.boundingBox(), list(page).boundingBox()]);
  expect(box!.y).toBeGreaterThanOrEqual(line!.y + line!.height);
  await shoot(page, `${shot}-list-${phone ? 'phone' : 'desktop'}`);

  // Its fill is drawn behind its letters, in sight through the field, and the field's text stays where it was.
  await field.pressSequentially('rands');
  const fill = form.locator('.tagfillslayer .tagfill');
  await expect(fill).toHaveText('#errands');
  await expect(field).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  // The layer's own letters are see-through whatever the form colors its fields, or a long title shows twice.
  await expect(form.locator('.tagfillslayer')).toHaveCSS('-webkit-text-fill-color', 'rgba(0, 0, 0, 0)');
  const [at, drawn] = await Promise.all([field.boundingBox(), fill.boundingBox()]);
  expect(drawn!.y).toBeGreaterThan(at!.y);
  expect(drawn!.y + drawn!.height).toBeLessThan(at!.y + at!.height);
  await expect(form.locator('.capsaves')).toContainText(`Saves as “${title}”`);
  await expect(list(page)).toBeVisible();
  await shoot(page, `${shot}-${phone ? 'phone' : 'desktop'}`);
  await form.getByRole('button', { name: press, exact: !press.startsWith('Save') }).click();
}

const TITLE = 'Order rye flour';

test("phone: a project's Add task has nothing under its docked buttons with the keyboard up", async ({ page }, info) => {
  test.skip(info.project.name !== 'phone', 'Only the phone docks them.');
  await open(page);
  const scope = await openProject(page, true, 'Learn to bake bread', 'Rye bread');
  await scope.getByRole('button', { name: 'Add task to First loaf' }).click();
  const form = page.getByRole('dialog', { name: 'Add task' });
  await expect(form.getByLabel('Title')).toBeFocused();
  // As the keyboard leaves it: the sheet ends above it, with more in the form than there's room for.
  await page.evaluate((px) => {
    document.documentElement.style.setProperty('--keyboard', `${px}px`);
    document.documentElement.style.setProperty('--viewport', `${innerHeight - px}px`);
  }, 376);
  await screenStill(page);
  await shoot(page, 'add-task-docked-phone');
  // Their row's shadow, in the sheet's color, reaches the sheet's bottom edge, and there's more of the form to hide.
  const { uncovered, hidden } = await form.evaluate((sheet) => {
    const row = sheet.querySelector('form > .row:last-child')!;
    const [, y, , spread] = getComputedStyle(row).boxShadow.match(/-?[\d.]+px/g)!.map(parseFloat);
    return { uncovered: sheet.getBoundingClientRect().bottom - (row.getBoundingClientRect().bottom + y! + spread!), hidden: sheet.scrollHeight - sheet.clientHeight };
  });
  expect(hidden).toBeGreaterThan(0);
  expect(uncovered).toBeLessThanOrEqual(0.5);
});

test("a project's Add task takes a tag typed in its title", async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  const errors = await open(page);
  const scope = await openProject(page, phone, 'Learn to bake bread', 'Rye bread');
  await scope.getByRole('button', { name: 'Add task to First loaf' }).click();
  const form = page.getByRole('dialog', { name: 'Add task' });
  await tagAndSave(page, phone, form, form.getByLabel('Title'), TITLE, 'Add', 'project');
  await expect(form.getByText(`Added ${TITLE} to First loaf.`)).toBeVisible();
  await expect(form.getByLabel('Title')).toBeFocused();
  await form.getByRole('button', { name: 'Close' }).click();
  await expect(page.locator('.taskline').filter({ hasText: TITLE }).locator('.tagpill')).toHaveText(['#errands']);
  expect(errors).toEqual([]);
});

test("One offs' Add one off takes a tag typed in its title", async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  const errors = await open(page);
  await go(page, phone, 'One offs');
  if (phone) await pane(page, 'One offs').getByRole('button', { name: 'Add one off' }).click();
  const form = page.getByRole('form', { name: 'Add a one off' });
  if (!phone) await form.getByLabel('Title').click();
  await tagAndSave(page, phone, form, form.getByLabel('Title'), TITLE, 'Add one off', 'oneoffs');
  await expect(pane(page, 'One offs').locator('.taskline').filter({ hasText: TITLE }).locator('.tagpill')).toHaveText(['#errands']);
  expect(errors).toEqual([]);
});

test("Pick's Add task and Add one off take a tag typed in the title", async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  const errors = await open(page);
  await startPlanningOnToday(page);
  await page.getByRole('button', { name: 'Continue to picking tasks' }).click();
  await expect(page.getByRole('heading', { name: /^Pick tasks/ })).toBeVisible();
  const add = async (inPlace: Locator, item: string) => {
    if (!phone) return inPlace.click();
    await page.getByRole('button', { name: 'Add a task, one off, milestone or project' }).click();
    await page.getByRole('button', { name: item, exact: true }).click();
  };
  const row = (title: string) => page.locator('.plist li.tk').filter({ hasText: title }).locator('.tagpill');

  await add(page.getByRole('button', { name: 'Add task to Rye bread' }), 'Task in Rye bread');
  const task = page.getByRole('form', { name: 'New task in Rye bread' });
  await tagAndSave(page, phone, task, task.getByLabel('Title'), TITLE, 'Add', 'pick-task');
  await expect(task.getByLabel('Title')).toHaveValue('');
  await (phone ? page.getByRole('dialog', { name: 'New task in Rye bread' }) : task).getByRole('button', { name: 'Close' }).click();
  await expect(row(TITLE)).toHaveText(['#errands']);

  await add(page.getByRole('button', { name: 'Add one off' }), 'One off');
  const oneOff = page.getByRole('form', { name: 'Add a one off' });
  await tagAndSave(page, phone, oneOff, oneOff.getByLabel('Title'), 'Post the parcel', 'Add one off', 'pick-oneoff');
  await expect(oneOff.getByLabel('Title')).toHaveValue('');
  await oneOff.getByRole('button', { name: /^(Close|Cancel)$/ }).click();
  await expect(row('Post the parcel')).toHaveText(['#errands']);
  expect(errors).toEqual([]);
});

test("Done's Add something you did takes a tag typed in its line", async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  const errors = await open(page);
  await go(page, phone, 'Done');
  const done = pane(page, 'Done');
  await done.getByRole('button', { name: 'Add something you did' }).click();
  const form = done.getByRole('form', { name: 'Add something you did' });
  await tagAndSave(page, phone, form, form.getByLabel('What you did'), 'Posted the parcel', 'Add', 'done');
  await expect(done.getByRole('listitem').filter({ hasText: 'Posted the parcel' }).locator('.tagpill')).toHaveText(['#errands']);
  expect(errors).toEqual([]);
});

test("a task's name in its popup takes a tag, beside the ones it has, and Undo puts both back", async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  const errors = await open(page);
  await inbox(page).click();
  await pane(page, 'Inbox').getByRole('button', { name: 'Call the bank', exact: true }).click();
  const popup = page.getByRole('dialog', { name: 'Call the bank' });
  await popup.getByRole('button', { name: 'Rename Call the bank' }).click();
  await tagAndSave(page, phone, popup, popup.getByLabel('Name'), 'Ring the bank', 'Save', 'popup');
  await expect(popup).toHaveCount(0);
  await expect.poll(() => readRecord(page, 'task', 'i1')).toMatchObject({ title: 'Ring the bank', tags: ['calls', 'errands'] });
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect.poll(() => readRecord(page, 'task', 'i1')).toMatchObject({ title: 'Call the bank', tags: ['calls'] });
  expect(errors).toEqual([]);
});

test("Process's title takes a tag, beside the ones the item has", async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  const errors = await open(page);
  await inbox(page).click();
  await pane(page, 'Inbox').getByRole('button', { name: 'Process 1 item' }).click();
  const card = page.getByRole('dialog', { name: 'Process Inbox' });
  await card.getByRole('heading', { level: 1 }).getByRole('button').click();
  const form = card.getByRole('form', { name: 'Edit title' });
  await tagAndSave(page, phone, form, form.getByLabel('Title'), 'Ring the bank', 'Save', 'process');
  await expect(card.getByRole('heading', { level: 1, name: /Ring the bank/ })).toBeVisible();
  await expect(card.locator('.pxitem .tagpill')).toHaveText(['#calls', '#errands']);
  expect(await readRecord(page, 'task', 'i1')).toMatchObject({ title: 'Ring the bank', tags: ['calls', 'errands'] });
  expect(errors).toEqual([]);
});

test('at the largest text on phone, a title, its fill and Saves as keep to the popup', async ({ page }, info) => {
  test.skip(info.project.name !== 'phone', "the phone's text sizes");
  await open(page);
  await textSize(page, 53);
  await inbox(page).click();
  await pane(page, 'Inbox').getByRole('button', { name: 'Call the bank', exact: true }).click();
  const popup = page.getByRole('dialog', { name: 'Call the bank' });
  await popup.getByRole('button', { name: 'Rename Call the bank' }).click();
  await popup.getByLabel('Name').pressSequentially(' #errands');
  await expect(list(page)).toBeVisible();
  await expect(popup.locator('.capsaves')).toBeVisible();
  await shoot(page, 'popup-phone-largest');
  expect(await popup.evaluate((sheet) => sheet.scrollWidth - sheet.clientWidth)).toBeLessThanOrEqual(0);
  const [sheet, ...parts] = await Promise.all([popup, popup.locator('.capsaves'), popup.locator('.findfield'), list(page)].map((l) => l.boundingBox()));
  for (const part of parts) {
    expect(part!.x).toBeGreaterThanOrEqual(sheet!.x);
    expect(part!.x + part!.width).toBeLessThanOrEqual(sheet!.x + sheet!.width + 0.5);
  }
});
