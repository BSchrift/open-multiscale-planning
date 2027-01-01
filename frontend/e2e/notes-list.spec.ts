import { expect, test } from './platform';
import type { Page } from '@playwright/test';
import { expectOnTop, expectTapTarget, openGoal, openSeeded, pane, projectRow, readRecord, sayDelete, screenStill, textSize } from './seed';
import type { Seed } from './seed';

// Notes: an Inbox item saved as a note from Process in one tap, found again by search on the Notes screen, opened in its
// popup, deleted and brought back from Recently deleted, and made a task again.

test.use({ timezoneId: 'America/Chicago' });

const NOW = new Date('2026-11-02T20:00:00Z'); // Monday 2pm.

const records: Seed[] = [
  { type: 'task', id: 'i1', fields: { kind: 'inbox', title: 'Émile’s gate code', notes: 'Ask at the café for the new one.', order: 1 } },
  { type: 'attachment', id: 'a1', fields: { task_id: 'i1', kind: 'link', name: 'example.com', url: 'https://example.com/gate' } },
  { type: 'task', id: 'i2', fields: { kind: 'inbox', title: 'Book the boiler service', order: 2 } },
  // Held for later today, by hold to create: a note is never timed, so it comes off the calendar.
  { type: 'time_block', id: 'b1', fields: { task_id: 'i1', start: '2026-11-02T22:00:00Z', end: '2026-11-02T22:30:00Z', tz: 'America/Chicago' } },
];

const nav = (page: Page) => page.getByRole('navigation', { name: 'Main' });
const card = (page: Page) => page.getByRole('dialog', { name: 'Process Inbox' });
const popup = (page: Page) => page.getByRole('dialog', { name: /^Note: / });

async function openNotes(page: Page, phone: boolean) {
  if (phone) {
    await nav(page).getByRole('button', { name: 'More' }).click();
    await page.getByRole('button', { name: /^Notes/ }).click();
  } else {
    await nav(page).getByRole('button', { name: 'Notes' }).click();
  }
  const notes = page.locator('.pane:visible').filter({ has: page.getByRole('heading', { level: 1, name: 'Notes' }) });
  await expect(notes).toBeVisible();
  return notes;
}

test('an Inbox item saved as a note is found by search, opened, deleted, restored and made a task again', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  await page.clock.install({ time: NOW });
  await openSeeded(page, records);
  await nav(page).getByRole('button', { name: phone ? 'Inbox, 2 to sort' : 'Inbox' }).click();
  await page.locator(".pane[aria-label='Inbox']:visible").getByRole('button', { name: 'Process 2 items' }).click();

  // At the foot of the place list, under the field on desktop and in its sheet on phone.
  if (phone) await card(page).getByRole('button', { name: /^Where it goes/ }).click();
  else await page.getByRole('combobox', { name: 'Where it goes' }).click();
  const save = page.getByRole('option', { name: /^Save as a note…/ });
  if (phone) await expectTapTarget(save);
  await page.screenshot({ path: info.outputPath('process.png'), fullPage: true, animations: 'disabled' });
  await save.click();
  // Then where it lives: On its own, first, or a goal, project or practice found by search.
  const attach = phone ? page.getByRole('dialog', { name: 'Attach note to' }) : card(page).getByRole('group', { name: 'Attach note to' });
  await expect(attach.getByRole('combobox', { name: 'Attach note to' })).toBeFocused();
  await page.screenshot({ path: info.outputPath('attach.png'), fullPage: true, animations: 'disabled' });
  // Picking only chooses where it goes: back on the card, the item is unsaved until the filled button.
  await attach.getByRole('option', { name: 'On its own, In Notes, no home' }).click();
  await expect(card(page).getByRole('heading', { level: 1, name: 'Émile’s gate code' })).toBeVisible();
  const saveNote = card(page).getByRole('button', { name: 'Save as a note' });
  await expect(saveNote).toBeVisible();
  expect((await readRecord(page, 'task', 'i1'))?.deleted_at ?? null).toBeNull();
  await page.screenshot({ path: info.outputPath('picked.png'), fullPage: true, animations: 'disabled' });
  await saveNote.click();
  await expect(page.locator('.toast')).toContainText('Saved Émile’s gate code in Notes. Its block at 4pm came off the calendar.');
  await expect(card(page).getByRole('heading', { level: 1, name: 'Book the boiler service' })).toBeVisible();
  expect((await readRecord(page, 'time_block', 'b1'))?.cancelled).toBe(true);
  await card(page).getByRole('button', { name: 'Exit' }).click();

  const notes = await openNotes(page, phone);
  const search = notes.getByRole('searchbox', { name: 'Search notes' });
  await search.fill('emile');
  await expect(notes.getByText('1 note matches “emile”')).toBeVisible();
  const row = notes.getByRole('button', { name: /^Émile’s gate code/ });
  await expect(row).toHaveAccessibleName(/ Ask at the café for the new one\. Saved Nov 2 · 1 link$/);
  await expect(row.locator('mark')).toHaveText('Émile');
  if (phone) await expectTapTarget(row);
  await page.screenshot({ path: info.outputPath('notes.png'), fullPage: true, animations: 'disabled' });

  await row.click();
  await expect(popup(page).getByRole('heading', { level: 2 })).toBeFocused();
  await expect(popup(page).getByRole('link', { name: 'example.com' })).toHaveAttribute('href', 'https://example.com/gate');
  await page.screenshot({ path: info.outputPath('note.png'), fullPage: true, animations: 'disabled' });
  await popup(page).getByRole('button', { name: 'Delete note…' }).click();
  await sayDelete(page, 'Émile’s gate code');
  await expect(page.locator('.toast')).toContainText('Deleted Émile’s gate code.');
  await expect(page.locator('.toast').getByRole('button', { name: /^Undo/ })).toBeFocused();

  await search.fill('');
  const bin = notes.getByRole('button', { name: /^Recently deleted/ });
  await bin.click();
  await notes.getByRole('button', { name: 'Restore Émile’s gate code' }).click();
  await expect(page.locator('.toast')).toContainText('Restored Émile’s gate code.');

  // Belongs to: Inbox makes it a task again, with its link.
  await notes.getByRole('button', { name: /^Émile’s gate code/ }).click();
  await popup(page).getByRole('button', { name: /^Belongs to/ }).click();
  await page.getByRole('option', { name: 'Inbox, Make it a task' }).click();
  await popup(page).getByRole('button', { name: 'Save' }).click();
  await expect(page.locator('.toast')).toContainText('Moved Émile’s gate code to your Inbox.');
  await nav(page).getByRole('button', { name: phone ? 'Inbox, 2 to sort' : /^Inbox/ }).click();
  await expect(page.locator(".pane[aria-label='Inbox']:visible").getByText('Émile’s gate code')).toBeVisible();
});

const some: Seed[] = Array.from({ length: 12 }, (_, n) => ({ type: 'memo', id: `note:0${n}`, fields: { title: `Shelf ${n + 1}`, body: 'Oak, from the yard by the station.', saved_on: '2026-10-20' } }));
const addNote = (page: Page) => pane(page, 'Notes').getByRole('button', { name: 'Add note' });
const blank = (page: Page) => page.getByRole('dialog', { name: 'Add note' });

test('+ Note, level with the heading on a computer and under it on phone, writes a note that tops the list, offline too', async ({ page, context }, info) => {
  const phone = info.project.name === 'phone';
  await page.clock.install({ time: NOW });
  await openSeeded(page, some);
  const notes = await openNotes(page, phone);
  const [add, heading, list] = [(await addNote(page).boundingBox())!, (await notes.getByRole('heading', { level: 1, name: 'Notes' }).boundingBox())!, (await notes.locator('.nlist').first().boundingBox())!];
  if (phone) {
    expect(add.y).toBeGreaterThanOrEqual(heading.y + heading.height);
    expect(add.x).toBeCloseTo(list.x, 0);
    await expectTapTarget(addNote(page));
  } else {
    expect(add.x + add.width).toBeCloseTo(list.x + list.width, 0);
    expect(Math.abs(add.y + add.height / 2 - heading.y - heading.height / 2)).toBeLessThanOrEqual(2);
  }
  await context.setOffline(true);
  await addNote(page).click();
  await expect(blank(page).getByLabel('Name')).toBeFocused();
  await page.keyboard.type('Gate code for the allotment');
  await screenStill(page);
  await page.screenshot({ path: info.outputPath('new-note.png'), animations: 'disabled' });
  await blank(page).getByRole('button', { name: 'Save' }).click();
  await expect(page.locator('.toast')).toContainText('Added Gate code for the allotment.');
  await expect(addNote(page)).toBeFocused();
  const first = notes.locator('.nrow').first();
  await expect(first).toHaveAccessibleName('Gate code for the allotment Saved Nov 2');
  await expect(first).toBeInViewport({ ratio: 1 });
  await page.screenshot({ path: info.outputPath('added.png'), animations: 'disabled' });
  await page.locator('.toast').getByRole('button', { name: /^Undo/ }).click();
  await expect(first).toHaveAccessibleName(/^Shelf/);
});

test('+ Note at the largest text on phone: whole, and a note added is scrolled to, clear of the message and the tab bar', async ({ page }, info) => {
  test.skip(info.project.name !== 'phone', 'the largest text is the phone’s');
  await page.clock.install({ time: NOW });
  await openSeeded(page, [...some, { type: 'task', id: 't1', fields: { kind: 'inbox', title: 'Find the key', tags: ['allotment'] } }]);
  await textSize(page, 53);
  await expect(page.locator('[data-layout]')).toHaveAttribute('data-text', 'large', { timeout: 20_000 });
  await openNotes(page, true);
  await screenStill(page);
  await expectTapTarget(addNote(page));
  await expectOnTop(addNote(page));
  await page.screenshot({ path: info.outputPath('largest.png'), animations: 'disabled' });
  await addNote(page).click();
  await blank(page).getByLabel('Name').fill('Gate code');
  await blank(page).getByRole('button', { name: 'Save' }).click();
  await expect(page.locator('.toast')).toContainText('Added Gate code.');
  const row = pane(page, 'Notes').locator('.nrow').first();
  await expect(row).toHaveAccessibleName('Gate code Saved Nov 2');
  await screenStill(page);
  await page.screenshot({ path: info.outputPath('largest-added.png'), animations: 'disabled' });
  // Where it is now, not once something has scrolled to it.
  const over = await row.locator('.ntitle').evaluate((e) => {
    const r = e.getBoundingClientRect();
    return e.contains(document.elementFromPoint(r.x + 20, r.y + r.height / 2));
  });
  expect(over, 'its title is in sight with nothing over it').toBe(true);
});

test("a note attached to a project shows on its goal's card and its page, and one chosen for today shows on Today", async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  await page.clock.install({ time: NOW });
  await openSeeded(page, [
    { type: 'objective', id: 'g1', fields: { title: 'Home', state: 'active' } },
    { type: 'project', id: 'p1', fields: { objective_id: 'g1', title: 'Kitchen redo', state: 'active', start: '2026-10-01', end: '2026-12-31' } },
    { type: 'week_plan', id: 'week:2026-11-02', fields: { week_start: '2026-11-02', finished_at: '2026-11-02T14:00:00Z' } },
    { type: 'task', id: 'i1', fields: { kind: 'inbox', title: 'Tiles: 10x10 white, matt', order: 1 } },
  ]);
  await nav(page).getByRole('button', { name: phone ? 'Inbox, 1 to sort' : 'Inbox' }).click();
  await page.locator(".pane[aria-label='Inbox']:visible").getByRole('button', { name: 'Process 1 item' }).click();
  if (phone) await card(page).getByRole('button', { name: /^Where it goes/ }).click();
  else await page.getByRole('combobox', { name: 'Where it goes' }).click();
  await page.getByRole('option', { name: /^Save as a note…/ }).click();
  await page.getByRole('combobox', { name: 'Attach note to' }).fill('kitchen');
  await page.keyboard.press('Enter');
  await card(page).getByRole('button', { name: 'Save as a note on Kitchen redo' }).click();
  await expect(page.locator('.toast')).toContainText('Saved Tiles: 10x10 white, matt as a note on Kitchen redo.');

  // Shown on Today on a day chosen in its popup.
  const notes = await openNotes(page, phone);
  await notes.getByRole('button', { name: /^Tiles: 10x10 white, matt/ }).click();
  await popup(page).getByLabel(/Show it on Today on/).fill('2026-11-02');
  await popup(page).getByRole('button', { name: 'Save' }).click();
  await expect(notes.getByRole('button', { name: /^Tiles: 10x10 white, matt/ })).toHaveAccessibleName(/ Saved Nov 2 · Kitchen redo · On Today now$/);
  await nav(page).getByRole('button', { name: 'Today' }).click();
  // On phone, a chip in the row of what's due today, which opens them.
  if (phone) await page.getByRole('group', { name: 'Due today' }).getByRole('button', { name: '1 note' }).click();
  const today = page.getByRole(phone ? 'dialog' : 'region', { name: 'Notes for today' });
  await expect(today.getByRole('button', { name: /^Tiles: 10x10 white, matt/ })).toBeVisible();
  await page.screenshot({ path: info.outputPath('today.png'), fullPage: true, animations: 'disabled' });
  if (phone) await page.keyboard.press('Escape');

  // In the goal, in one Notes row, and on the project's own page.
  await openGoal(page, 'Home');
  await page.getByRole('button', { name: 'Notes, 1 note' }).click();
  await expect(page.getByRole('heading', { level: 4, name: 'Kitchen redo' })).toBeVisible();
  await page.screenshot({ path: info.outputPath('goal.png'), fullPage: true, animations: 'disabled' });
  await projectRow(page, 'Kitchen redo').click();
  await expect(page.getByRole('region', { name: 'Notes' }).last().getByRole('button', { name: /^Tiles: 10x10 white, matt/ })).toBeVisible();
});

test("on phone, Belongs to's search fills the note's sheet, inset from its edges, and its last row scrolls into view", async ({ page }, info) => {
  test.skip(info.project.name !== 'phone', 'the search takes over the sheet only on phone');
  await page.clock.install({ time: NOW });
  const goals: Seed[] = Array.from({ length: 12 }, (_, i) => ({ type: 'objective', id: `g${i}`, fields: { title: `Goal ${i + 1}`, state: 'active', order: i } }));
  await openSeeded(page, [...goals, { type: 'memo', id: 'note:i1', fields: { title: 'Tiles: 10x10 white, matt', saved_on: '2026-11-02' } }]);
  const notes = await openNotes(page, true);
  await notes.getByRole('button', { name: /^Tiles: 10x10 white, matt/ }).click();
  await popup(page).getByRole('button', { name: /^Belongs to/ }).click();
  const search = page.getByRole('combobox', { name: 'Belongs to' });
  await expect(search).toBeFocused();
  // The field and the heading keep the sheet's 16px gutter, as Attach note to's sheet does.
  const field = (await page.locator('.nbelongsview .pkfield').boundingBox())!;
  expect(field.x).toBeGreaterThanOrEqual(16);
  expect(field.x + field.width).toBeLessThanOrEqual(390 - 16);
  // Inbox comes last, after every goal, and the list scrolls to it inside the sheet.
  const inbox = page.getByRole('option', { name: 'Inbox, Make it a task' });
  await inbox.scrollIntoViewIfNeeded();
  await expect(inbox).toBeInViewport({ ratio: 1 });
  await page.screenshot({ path: info.outputPath('belongs-to.png'), fullPage: true, animations: 'disabled' });
});
