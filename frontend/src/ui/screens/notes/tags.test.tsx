// Tags in Notes: each row's tags as pills at the end of its saved line, the tag filter's slot after the title, a search
// that reads #word as a tag, and the note popup's Tags section, saved with Save.

import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { inboxTasks } from '../../../core/queries';
import { getRecord } from '../../../core/records';
import type { Writer } from '../../../core/records';
import { filtered, findSlotButton, pills, slotButton } from '../tags-testing';
import { renderScreen } from '../../app/testing';

afterEach(() => {
  cleanup();
  localStorage.clear();
});

// Four notes, two of them #gifts, and an Inbox item with a tag no note has. The harness's day is Monday Nov 2.
async function seed(w: Writer) {
  await w.create('memo', { title: 'Gift ideas for Mum', body: 'A scarf, or the blue teapot.', saved_on: '2026-10-28', tags: ['gifts', 'family'] }, 'note:n1');
  await w.create('memo', { title: 'Wine for the party', saved_on: '2026-11-02', tags: ['gifts'] }, 'note:n2');
  await w.create('memo', { title: 'Mum’s new address', saved_on: '2026-10-12', tags: ['family', 'home', 'admin'] }, 'note:n3');
  await w.create('memo', { title: 'Bike tyres', body: '700x28c, 85 psi', saved_on: '2026-09-01' }, 'note:n4');
  await w.create('task', { kind: 'inbox', title: 'Pick up the dry cleaning', tags: ['errands'] }, 'i1');
}

const titles = () => [...document.querySelectorAll('.nrow .ntitle')].map((n) => n.textContent);
/** A note's row, by its title, which its name starts with. */
const row = (title: string) => screen.getAllByRole('button').find((b) => b.querySelector('.ntitle')?.textContent === title)!;
const heading = () => screen.getByRole('heading', { name: 'Notes', level: 1 });
const status = () => document.getElementById(heading().getAttribute('aria-describedby')!);
const search = () => screen.getByRole('searchbox', { name: 'Search notes' });
const popup = () => screen.getByRole('dialog', { name: /^Note: / });

describe.each(['desktop', 'phone'] as const)('tags in Notes, on %s', (layout) => {
  it("shows each row's tags as pills at the end of its saved line, two then +1, heard as one string", async () => {
    await renderScreen('notes', { seed, layout });
    await screen.findByText('Gift ideas for Mum');
    const gifts = row('Gift ideas for Mum');
    expect(gifts.querySelector('.nmeta')).toHaveTextContent(/^Saved Oct 28 · #gifts#familytags: gifts, family$/);
    expect(pills(gifts)).toEqual(['#gifts', '#family']);
    expect(gifts).toHaveAccessibleName('Gift ideas for Mum A scarf, or the blue teapot. Saved Oct 28 · tags: gifts, family');
    expect(pills(row('Mum’s new address'))).toEqual(['#family', '#home']);
    expect(row('Mum’s new address').querySelector('.tagmore')).toHaveTextContent('+1');
    // Without tags, the saved line is as it was.
    expect(row('Bike tyres')).toHaveAccessibleName('Bike tyres 700x28c, 85 psi Saved Sep 1');
  });

  it('puts the tag filter after the title, and with a tag picked the months show only its notes, without that tag on them', async () => {
    await renderScreen('notes', { seed, layout });
    await screen.findByText('Gift ideas for Mum');
    // After the title on its line on desktop, beside + Note under it on phone.
    const slot = (await findSlotButton()).closest('.tagslot')!;
    if (layout === 'desktop') expect(heading().parentElement!.contains(slot)).toBe(true);
    else expect(heading().nextElementSibling).toBe(slot.parentElement);
    expect(slot.parentElement).toContainElement(screen.getByRole('button', { name: 'Add note' }));

    await userEvent.click(slotButton());
    const picker = screen.getByRole('dialog', { name: layout === 'phone' ? 'Tags' : 'Show only a tag' });
    // Here is the notes; the Inbox item's tag is elsewhere.
    expect(within(picker).getAllByRole('option').map((o) => o.getAttribute('aria-label'))).toEqual([
      '#family, 2 here',
      '#gifts, 2 here',
      '#admin, 1 here',
      '#home, 1 here',
      '#errands, none here',
    ]);
    await userEvent.click(within(picker).getByRole('option', { name: '#gifts, 2 here' }));
    expect(titles()).toEqual(['Wine for the party', 'Gift ideas for Mum']);
    expect(screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent)).toEqual(['November', 'October']);
    expect(status()).toHaveTextContent('Showing only tag gifts, 2 of 4');
    expect(pills(row('Gift ideas for Mum'))).toEqual(['#family']);
    expect(row('Wine for the party')).toHaveAccessibleName('Wine for the party Saved Nov 2');

    await userEvent.keyboard('{Escape}');
    await userEvent.click(screen.getByRole('button', { name: 'Show all' }));
    expect(titles()).toHaveLength(4);
    expect(status()).toHaveTextContent('Showing all 4');
  });

  it('starts a new note with the tags picked, so it shows once saved; left as it was, Esc closes it', async () => {
    filtered({ tags: ['gifts'], match: 'any' });
    const t = await renderScreen('notes', { seed, layout });
    await waitFor(() => expect(titles()).toEqual(['Wine for the party', 'Gift ideas for Mum']));
    const adding = () => screen.findByRole('dialog', { name: 'Add note' });
    await userEvent.click(screen.getByRole('button', { name: 'Add note' }));
    expect(pills(await adding())).toEqual(['#gifts']);
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await userEvent.click(screen.getByRole('button', { name: 'Add note' }));
    await userEvent.type(within(await adding()).getByLabelText('Name'), 'Candles');
    await userEvent.click(within(await adding()).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(titles()).toHaveLength(3));
    expect(titles()).toContain('Candles');
    expect((await t.db.all<{ tags: string }>("SELECT tags FROM memo WHERE title = 'Candles'"))[0]!.tags).toBe('["gifts"]');
  });

  it('shows a new note whose picked tag was taken off: the filter ends, and a search that has it stays', async () => {
    filtered({ tags: ['gifts'], match: 'any' });
    await renderScreen('notes', { seed, layout });
    await waitFor(() => expect(titles()).toEqual(['Wine for the party', 'Gift ideas for Mum']));
    await userEvent.type(search(), 'bike');
    await userEvent.click(screen.getByRole('button', { name: 'Add note' }));
    const adding = await screen.findByRole('dialog', { name: 'Add note' });
    await userEvent.type(within(adding).getByLabelText('Name'), 'Bike lock');
    await userEvent.click(within(adding).getByRole('button', { name: 'Remove tag gifts' }));
    await userEvent.click(within(adding).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(titles()).toHaveLength(2));
    expect(titles()).toEqual(expect.arrayContaining(['Bike lock', 'Bike tyres']));
    expect(search()).toHaveValue('bike');
    expect(screen.queryByRole('button', { name: /^Filter by tag, showing only/ })).toBeNull();
  });

  it('says so where the list would be when no note has the tag', async () => {
    filtered({ tags: ['errands'], match: 'any' });
    await renderScreen('notes', { seed, layout });
    expect(await screen.findByText('Nothing in Notes is tagged #errands.')).toBeInTheDocument();
    expect(titles()).toEqual([]);
    expect(screen.queryByRole('heading', { name: 'All notes' })).toBeNull();
    expect(status()).toHaveTextContent('Showing only tag errands, 0 of 4');
  });

  it('reads #word in the search as a tag, finds other words in tag names, and with the filter shows the notes matching both', async () => {
    await renderScreen('notes', { seed, layout });
    await screen.findByText('Gift ideas for Mum');
    expect(screen.getByText('Finds words and #tags in titles, descriptions and tags, ignoring case and accents.')).toBeInTheDocument();
    // A typed #word is a tag only once the screen has read its tags.
    await findSlotButton();
    await userEvent.type(search(), '#gifts');
    expect(titles()).toEqual(['Wine for the party', 'Gift ideas for Mum']);
    // The typed tag is why they're listed, so the rows leave it out, and nothing in a title is underlined for it.
    expect(pills(row('Gift ideas for Mum'))).toEqual(['#family']);
    expect(document.querySelector('.nrow mark')).toBeNull();
    // Its fill is drawn behind the typed letters.
    expect(document.querySelector('.notesearch .tagfill')).toHaveTextContent('#gifts');
    await userEvent.type(search(), ' mum');
    expect(titles()).toEqual(['Gift ideas for Mum']);
    expect(within(row('Gift ideas for Mum')).getByText('Mum', { selector: 'mark' })).toBeInTheDocument();

    await userEvent.clear(search());
    await userEvent.type(search(), 'FAMIL');
    expect(titles()).toEqual(['Gift ideas for Mum', 'Mum’s new address']);

    // The filter and the search together.
    await userEvent.click(slotButton());
    const picker = screen.getByRole('dialog', { name: layout === 'phone' ? 'Tags' : 'Show only a tag' });
    await userEvent.click(within(picker).getByRole('option', { name: '#home, 1 here' }));
    expect(titles()).toEqual(['Mum’s new address']);
    expect(screen.getAllByText('1 note matches “FAMIL”').length).toBeGreaterThan(0);
  });

  it('shows no slot to someone without tags, and keeps the hint for words', async () => {
    await renderScreen('notes', {
      layout,
      seed: async (w) => {
        await w.create('memo', { title: 'Bike tyres', saved_on: '2026-09-01' }, 'note:n4');
      },
    });
    await screen.findByText('Bike tyres');
    expect(screen.queryByRole('button', { name: /^Tags/ })).toBeNull();
    expect(heading()).not.toHaveAttribute('aria-describedby');
  });
});

describe("the note popup's tags", () => {
  const fieldPills = () => [...popup().querySelectorAll('.tagfieldsec .tagpill')].map((p) => p.textContent);
  const tagsOn = async (t: { db: Parameters<typeof getRecord>[0] }, id: string) => (await getRecord(t.db, 'memo', id))?.tags ?? null;

  it('has Tags after Show it on Today and before Description, with Add tag while it has none', async () => {
    await renderScreen('notes', { seed });
    await userEvent.click(await screen.findByRole('button', { name: /^Bike tyres/ }));
    const dialog = within(popup());
    const date = dialog.getByLabelText(/Show it on Today on/);
    const tags = popup().querySelector('.tagfieldsec')!;
    const description = popup().querySelector('.notesname')!;
    expect(date.compareDocumentPosition(tags) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(tags.compareDocumentPosition(description) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(dialog.getByRole('button', { name: 'Add tag' })).toBeVisible();
  });

  it("on desktop, adds and removes tags, saved only with Save and under Save's one Undo with the rest", async () => {
    const t = await renderScreen('notes', { seed });
    await userEvent.click(await screen.findByRole('button', { name: /^Gift ideas for Mum/ }));
    expect(fieldPills()).toEqual(['#gifts', '#family']);
    await userEvent.click(within(popup()).getByRole('button', { name: 'Remove tag family' }));
    await userEvent.type(within(popup()).getByRole('combobox', { name: 'Tags' }), 'birthday,');
    expect(fieldPills()).toEqual(['#gifts', '#birthday']);
    // Not as you go: nothing is written before Save, and Esc says the changes aren't saved.
    expect(await tagsOn(t, 'note:n1')).toEqual(['gifts', 'family']);
    await userEvent.keyboard('{Escape}');
    expect(within(popup()).getByRole('alert')).toHaveTextContent("Your changes aren't saved. Save them, or Cancel to drop them.");
    await userEvent.click(within(popup()).getByRole('button', { name: 'Rename Gift ideas for Mum' }));
    await userEvent.type(within(popup()).getByRole('textbox', { name: 'Name' }), ' and Dad');
    await userEvent.click(within(popup()).getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Saved Gift ideas for Mum and Dad.')).toBeInTheDocument();
    expect(await tagsOn(t, 'note:n1')).toEqual(['gifts', 'birthday']);
    expect(pills(row('Gift ideas for Mum and Dad'))).toEqual(['#gifts', '#birthday']);
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(async () => expect(await tagsOn(t, 'note:n1')).toEqual(['gifts', 'family']));
    expect((await getRecord(t.db, 'memo', 'note:n1'))?.title).toBe('Gift ideas for Mum');
  });

  it('drops tag changes on Cancel', async () => {
    const t = await renderScreen('notes', { seed });
    await userEvent.click(await screen.findByRole('button', { name: /^Wine for the party/ }));
    await userEvent.click(within(popup()).getByRole('button', { name: 'Remove tag gifts' }));
    await userEvent.click(within(popup()).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog', { name: /^Note: / })).toBeNull();
    expect(await tagsOn(t, 'note:n2')).toEqual(['gifts']);
  });

  it('on phone, Add tag opens the Tags sheet, and what is ticked there saves with Save', async () => {
    const t = await renderScreen('notes', { seed, layout: 'phone' });
    await userEvent.click(await screen.findByRole('button', { name: /^Bike tyres/ }));
    await userEvent.click(within(popup()).getByRole('button', { name: 'Add tag' }));
    const sheet = screen.getByRole('dialog', { name: 'Tags' });
    await userEvent.click(await within(sheet).findByRole('option', { name: '#home, 1 item' }));
    await userEvent.click(within(sheet).getByRole('button', { name: 'Close' }));
    expect(fieldPills()).toEqual(['#home']);
    expect(await tagsOn(t, 'note:n4')).toBeNull();
    await userEvent.click(within(popup()).getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Saved Bike tyres.')).toBeInTheDocument();
    expect(await tagsOn(t, 'note:n4')).toEqual(['home']);
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(async () => expect(await tagsOn(t, 'note:n4')).toBeNull());
  });

  it('makes it an Inbox item with the tags as edited, under the one Undo', async () => {
    const t = await renderScreen('notes', { seed });
    await userEvent.click(await screen.findByRole('button', { name: /^Wine for the party/ }));
    await userEvent.type(within(popup()).getByRole('combobox', { name: 'Tags' }), 'party,');
    await userEvent.click(within(popup()).getByRole('button', { name: /^Belongs to/ }));
    await userEvent.click(screen.getByRole('option', { name: 'Inbox, Make it a task' }));
    await userEvent.click(within(popup()).getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Moved Wine for the party to your Inbox.')).toBeInTheDocument();
    const made = (await inboxTasks(t.db)).find((i) => i.title === 'Wine for the party')!;
    expect(made.tags).toEqual(['gifts', 'party']);
    await userEvent.click(screen.getByRole('button', { name: /^Undo/ }));
    await waitFor(async () => expect((await inboxTasks(t.db)).some((i) => i.title === 'Wine for the party')).toBe(false));
    await waitFor(async () => expect(await tagsOn(t, 'note:n2')).toEqual(['gifts']));
    expect((await getRecord(t.db, 'memo', 'note:n2'))?.deleted_at).toBeNull();
  });

  it("has no Tags field for tags it can't read, such as an encrypted space's, and keeps them through a save", async () => {
    const t = await renderScreen('notes', {
      seed: async (w) => {
        await w.create('memo', { title: 'Locker code', saved_on: '2026-11-02', tags: 'e1.c2VjcmV0' as unknown as string[] }, 'note:n9');
      },
    });
    await userEvent.click(await screen.findByRole('button', { name: /^Locker code/ }));
    expect(popup().querySelector('.tagfieldsec')).toBeNull();
    await userEvent.click(within(popup()).getByRole('button', { name: 'Rename Locker code' }));
    await userEvent.type(within(popup()).getByRole('textbox', { name: 'Name' }), ' 2');
    await userEvent.click(within(popup()).getByRole('button', { name: 'Save' }));
    await screen.findByText('Saved Locker code 2.');
    expect(await tagsOn(t, 'note:n9')).toBe('e1.c2VjcmV0');
  });
});
