import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { fixedClock } from '../../../core/clock';
import { deleteNote, noteId, saveAsNote } from '../../../core/memos';
import { inboxTasks, memoAttachments, taskAttachments } from '../../../core/queries';
import { getRecord } from '../../../core/records';
import type { Writer } from '../../../core/records';
import { renderApp, renderScreen, sayDelete } from '../../app/testing';

afterEach(cleanup);

// The harness clock is Monday Nov 2, 2pm in Chicago. The seed's notes come through Process, saved from Inbox items.
async function note(w: Writer, id: string, title: string, body?: string, on = '2026-11-02T20:00:00Z') {
  await w.create('task', { kind: 'inbox', title, ...(body ? { notes: body } : {}) }, id);
  await saveAsNote(w, id, fixedClock(on, 'America/Chicago'));
}

async function seed(w: Writer) {
  await note(w, 'paint', 'Paint for the hall: Pale Oat, eggshell', 'From the tin in the garage.\nTwo coats.', '2026-11-02T20:00:00Z');
  await w.create('attachment', { memo_id: noteId('paint'), kind: 'photo', name: 'Tin.jpg' }, 'photo');
  await note(w, 'cafe', 'Émile’s café opens at 8', undefined, '2026-10-20T15:00:00Z');
  await note(w, 'tyres', 'Bike tyres', '700x28c, 85 psi', '2025-12-01T15:00:00Z');
}

const open = (layout: 'desktop' | 'phone' = 'desktop') => renderScreen('notes', { layout, seed });
const row = (title: RegExp) => screen.getByRole('button', { name: title });
const popup = () => screen.getByRole('dialog', { name: /^Note: / });

describe('Notes', () => {
  it('sits after One offs on the desktop sidebar and under More on phone, never with a count', async () => {
    await renderApp({ seed });
    const nav = within(await screen.findByRole('navigation', { name: 'Main' }));
    const names = nav.getAllByRole('button').map((b) => b.textContent);
    expect(names.indexOf('Notes')).toBe(names.indexOf('One offs') + 1);
    cleanup();
    await renderApp({ seed, layout: 'phone' });
    await userEvent.click(within(await screen.findByRole('navigation', { name: 'Main' })).getByRole('button', { name: 'More' }));
    const rows = screen.getAllByRole('button').filter((b) => b.classList.contains('morerow')).map((b) => b.textContent);
    expect(rows.indexOf('Notes')).toBe(rows.indexOf('One offs') + 1);
  });

  it('leads with search, then lists every note by month, newest first, each read as its title with its first line and saved day', async () => {
    await open();
    expect(await screen.findByRole('heading', { level: 1, name: 'Notes' })).toBeInTheDocument();
    const search = screen.getByRole('searchbox', { name: 'Search notes' });
    expect(screen.getByText('Things to look up or remember.')).toBeInTheDocument();
    expect(await screen.findByRole('heading', { level: 3, name: 'November' })).toBeInTheDocument();
    expect(screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent)).toEqual(['November', 'October', 'December 2025']);
    // The search comes before every list.
    expect(search.compareDocumentPosition(screen.getByRole('heading', { level: 2, name: 'All notes' })) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const paint = row(/^Paint for the hall/);
    expect(paint).toHaveAccessibleName('Paint for the hall: Pale Oat, eggshell From the tin in the garage. Saved Nov 2 · 1 photo');
    expect(row(/^Bike tyres/)).toHaveAccessibleName('Bike tyres 700x28c, 85 psi Saved Dec 1');
    // No checkbox and no count: nothing here is ticked or due.
    expect(screen.queryByRole('checkbox')).toBeNull();
  });

  describe.each(['desktop', 'phone'] as const)('+ Note, on %s', (layout) => {
    const adding = () => screen.findByRole('dialog', { name: 'Add note' });
    const add = () => screen.findByRole('button', { name: 'Add note' });
    const titles = () => [...document.querySelectorAll('.nrow .ntitle')].map((n) => n.textContent);

    it('adds one on its own, first in its month, with Undo, and focus goes back to the button', async () => {
      // One saved today too, under an id as the app makes them, by which the day's are in order.
      const today = async (w: Writer) => {
        await note(w, 'cafe', 'Émile’s café opens at 8', undefined, '2026-10-20T15:00:00Z');
        const item = await w.create('task', { kind: 'inbox', title: 'Paint for the hall' });
        await saveAsNote(w, item, fixedClock('2026-11-02T20:00:00Z', 'America/Chicago'));
      };
      const t = await renderScreen('notes', { layout, seed: today });
      await screen.findByText('Paint for the hall');
      expect(await add()).toHaveTextContent(/^Note$/);
      await userEvent.click(await add());
      const name = within(await adding()).getByLabelText('Name');
      expect(name).toHaveFocus();
      expect(within(await adding()).getByRole('button', { name: /^Belongs to/ })).toHaveAccessibleName(/^Belongs to Notes/);
      await userEvent.type(name, 'Gate code');
      await userEvent.click(within(await adding()).getByRole('button', { name: 'Save' }));
      expect(await screen.findByText('Added Gate code.')).toBeVisible();
      await waitFor(() => expect(titles()).toEqual(['Gate code', 'Paint for the hall', 'Émile’s café opens at 8']));
      const made = await t.db.all<{ id: string }>("SELECT id FROM memo WHERE title = 'Gate code'");
      expect(await getRecord(t.db, 'memo', made[0]!.id)).toMatchObject({ saved_on: '2026-11-02', home: null });
      await waitFor(async () => expect(await add()).toHaveFocus());
      await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
      await waitFor(() => expect(titles()).toEqual(['Paint for the hall', 'Émile’s café opens at 8']));
      // Never kept, so there's none to restore.
      expect(screen.queryByRole('button', { name: /^Recently deleted/ })).toBeNull();
    });

    it('is there with no notes yet; Esc closes a blank one, and says what was typed isn’t saved', async () => {
      const t = await renderScreen('notes', { layout });
      expect(await screen.findByText('No notes yet.')).toBeVisible();
      await userEvent.click(await add());
      await adding();
      await userEvent.keyboard('{Escape}');
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      await waitFor(async () => expect(await add()).toHaveFocus());
      await userEvent.click(await add());
      await userEvent.type(within(await adding()).getByLabelText('Name'), 'Gate');
      await userEvent.keyboard('{Escape}');
      expect(within(await adding()).getByText(/^Your changes aren't saved/)).toBeVisible();
      await userEvent.click(within(await adding()).getByRole('button', { name: 'Cancel' }));
      await waitFor(async () => expect(await add()).toHaveFocus());
      expect(await t.db.all('SELECT id FROM memo')).toEqual([]);
    });

    it('clears a search the new note isn’t in, and keeps one it is', async () => {
      await open(layout);
      const search = await screen.findByRole('searchbox', { name: 'Search notes' });
      await screen.findByText('Bike tyres');
      const make = async (title: string) => {
        await userEvent.click(await add());
        await userEvent.type(within(await adding()).getByLabelText('Name'), title);
        await userEvent.click(within(await adding()).getByRole('button', { name: 'Save' }));
        await screen.findByText(`Added ${title}.`);
      };
      await userEvent.type(search, 'bike');
      await make('Bike lock code');
      await waitFor(() => expect(titles()).toEqual(['Bike lock code', 'Bike tyres']));
      expect(search).toHaveValue('bike');
      await make('Gate code');
      await waitFor(() => expect(titles()).toHaveLength(5));
      expect(titles()).toContain('Gate code');
      expect(search).toHaveValue('');
    });
  });

  it('finds words in titles and descriptions ignoring case and accents, underlines them, says how many, and Escape shows all again', async () => {
    await open();
    const search = await screen.findByRole('searchbox', { name: 'Search notes' });
    await screen.findByRole('heading', { level: 3, name: 'November' });
    await userEvent.type(search, 'EMILE');
    expect(screen.getAllByRole('button').filter((b) => b.classList.contains('nrow')).map((b) => b.querySelector('.ntitle')?.textContent)).toEqual(['Émile’s café opens at 8']);
    expect(within(row(/^Émile/)).getByText('Émile', { selector: 'mark' })).toBeInTheDocument();
    // One live region, outside the list.
    const live = screen.getAllByRole('status').find((el) => el.classList.contains('sr'))!;
    await waitFor(() => expect(live).toHaveTextContent('1 note matches “EMILE”'));
    await userEvent.clear(search);
    await userEvent.type(search, 'psi');
    expect(row(/^Bike tyres/)).toBeInTheDocument();
    await userEvent.clear(search);
    await userEvent.type(search, 'gate code');
    expect(screen.getAllByText('No notes match “gate code”.').length).toBeGreaterThan(0);
    fireEvent.keyDown(search, { key: 'Escape' });
    expect(search).toHaveValue('');
    expect(live).toHaveTextContent('Showing all notes');
    expect(row(/^Paint for the hall/)).toBeInTheDocument();
  });

  it('finds each word from the start of a word, in any order, in the title, description or a tag', async () => {
    await renderScreen('notes', {
      seed: async (w) => {
        await seed(w);
        await w.create('memo', { title: 'Gate code', body: 'Ask the fence shop', saved_on: '2026-11-01', tags: ['allotment'] }, 'note:gate');
      },
    });
    const search = await screen.findByRole('searchbox', { name: 'Search notes' });
    await screen.findByRole('heading', { level: 3, name: 'November' });
    const titles = () => screen.getAllByRole('button').filter((b) => b.classList.contains('nrow')).map((b) => b.querySelector('.ntitle')?.textContent);
    await userEvent.type(search, 'shop gate');
    expect(titles()).toEqual(['Gate code']);
    // Marked from each word's start only.
    expect(within(row(/^Gate code/)).getByText('Gate', { selector: 'mark' })).toBeInTheDocument();
    await userEvent.clear(search);
    await userEvent.type(search, 'allot');
    expect(titles()).toEqual(['Gate code']);
    await userEvent.clear(search);
    await userEvent.type(search, 'ence');
    expect(screen.getAllByText('No notes match “ence”.').length).toBeGreaterThan(0);
  });

  it('shows 100 notes, then 100 more on request, with focus on the first new one', async () => {
    await renderScreen('notes', {
      seed: async (w) => {
        // Written as notes straight away: 130 Inbox items through Process would take most of the test's time.
        for (let i = 0; i < 130; i++) await w.create('memo', { title: `Fact ${i}`, saved_on: '2026-11-02' }, `note:n${String(i).padStart(3, '0')}`);
      },
    });
    await screen.findByRole('heading', { level: 3, name: 'November' });
    // Counted by class: naming 130 rows for each look would be slow enough to time out on a busy machine.
    const rows = () => document.querySelectorAll('button.nrow');
    expect(rows()).toHaveLength(100);
    await userEvent.click(screen.getByRole('button', { name: 'Show 30 more' }));
    expect(rows()).toHaveLength(130);
    // Newest first, so the first new row is the 101st: Fact 29.
    await waitFor(() => expect(document.activeElement).toBe(rows()[100]));
    expect(rows()[100]!.querySelector('.ntitle')).toHaveTextContent('Fact 29');
  });

  it('keeps a deleted note in Recently deleted, closed, until Restore brings it back with its photo', async () => {
    const t = await open();
    await t.write((w) => deleteNote(w, noteId('paint'), t.clock));
    const bin = await screen.findByRole('button', { name: /^Recently deleted/ });
    expect(bin).toHaveAttribute('aria-expanded', 'false');
    await userEvent.click(bin);
    expect(screen.getByText('Deleted Nov 2 · gone after Dec 2')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Restore Paint for the hall: Pale Oat, eggshell' }));
    expect(await screen.findByText('Restored Paint for the hall: Pale Oat, eggshell.')).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: /^Paint for the hall/ })).toBeInTheDocument();
    expect(await memoAttachments(t.db, noteId('paint'))).toHaveLength(1);
    expect(screen.queryByRole('button', { name: /^Recently deleted/ })).toBeNull();
  });

  it('tells telemetry only that Notes is open, never what was searched or opened', async () => {
    await renderApp({ seed, initial: { area: 'notes', params: {} } });
    const search = await screen.findByRole('searchbox', { name: 'Search notes' });
    await waitFor(() => expect(document.documentElement.dataset.screen).toBe('notes'));
    await userEvent.type(search, 'hall');
    await userEvent.click(await screen.findByRole('button', { name: /^Paint for the hall/ }));
    await screen.findByRole('dialog', { name: /^Note: / });
    expect(document.documentElement.dataset.screen).toBe('notes');
    expect(JSON.stringify(document.documentElement.dataset)).not.toMatch(/hall/i);
  });
});

describe('a note open', () => {
  it.each(['desktop', 'phone'] as const)('on %s is laid out as a task: its name, Belongs to, Description, Attachments, a word on where notes are kept, then Delete note, Cancel and Save', async (layout) => {
    await open(layout);
    await userEvent.click(await screen.findByRole('button', { name: /^Paint for the hall/ }));
    const dialog = within(popup());
    expect(popup()).toHaveAccessibleName('Note: Paint for the hall: Pale Oat, eggshell');
    await waitFor(() => expect(dialog.getByRole('heading', { level: 2 })).toHaveFocus());
    expect(dialog.getByRole('button', { name: 'Rename Paint for the hall: Pale Oat, eggshell' })).toBeInTheDocument();
    expect(dialog.getByText('Note · saved Nov 2')).toBeInTheDocument();
    expect(dialog.getByRole('button', { name: 'Belongs to Notes · On its own' })).toBeInTheDocument();
    expect(dialog.getByLabelText(/Show it on Today on/)).toHaveValue('');
    expect(dialog.getByRole('region', { name: 'Attachments' })).toBeInTheDocument();
    expect(dialog.getByText(/Use a password manager for passwords and codes\./)).toBeInTheDocument();
    expect(dialog.getAllByRole('button').map((b) => b.textContent).slice(-3)).toEqual(['Delete note…', 'Cancel', 'Save']);
    // No pin, no tick, no time.
    expect(dialog.queryByRole('checkbox')).toBeNull();
    expect(dialog.queryByRole('slider')).toBeNull();
  });

  it('saves a new name and description on Save, with Undo, and Cancel drops edits and returns to the row', async () => {
    const t = await open();
    await userEvent.click(await screen.findByRole('button', { name: /^Bike tyres/ }));
    await userEvent.click(within(popup()).getByRole('button', { name: 'Rename Bike tyres' }));
    await userEvent.clear(within(popup()).getByRole('textbox', { name: 'Name' }));
    await userEvent.type(within(popup()).getByRole('textbox', { name: 'Name' }), 'Road bike tyres');
    await userEvent.click(within(popup()).getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Saved Road bike tyres.')).toBeInTheDocument();
    expect((await getRecord(t.db, 'memo', noteId('tyres')))?.title).toBe('Road bike tyres');
    await waitFor(() => expect(screen.getByRole('button', { name: /^Road bike tyres/ })).toHaveFocus());

    await userEvent.click(screen.getByRole('button', { name: /^Road bike tyres/ }));
    await userEvent.click(within(popup()).getByRole('button', { name: 'Rename Road bike tyres' }));
    await userEvent.type(within(popup()).getByRole('textbox', { name: 'Name' }), ' and tubes');
    await userEvent.click(within(popup()).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog', { name: /^Note: / })).toBeNull();
    expect((await getRecord(t.db, 'memo', noteId('tyres')))?.title).toBe('Road bike tyres');
    await waitFor(() => expect(screen.getByRole('button', { name: /^Road bike tyres/ })).toHaveFocus());
  });

  it('becomes an Inbox item with what was edited and its photo when Belongs to is Inbox, on Save, with one Undo', async () => {
    const t = await open();
    await userEvent.click(await screen.findByRole('button', { name: /^Paint for the hall/ }));
    await userEvent.click(within(popup()).getByRole('button', { name: /^Belongs to/ }));
    await userEvent.click(screen.getByRole('option', { name: 'Inbox, Make it a task' }));
    await userEvent.click(within(popup()).getByRole('button', { name: 'Save' }));
    const undo = await screen.findByRole('button', { name: /^Undo/ });
    expect(screen.getByText('Moved Paint for the hall: Pale Oat, eggshell to your Inbox.')).toBeInTheDocument();
    await waitFor(() => expect(undo).toHaveFocus());
    const inbox = await inboxTasks(t.db);
    const made = inbox.find((i) => i.title === 'Paint for the hall: Pale Oat, eggshell')!;
    expect((await taskAttachments(t.db, made.id)).map((a) => a.id)).toEqual(['photo']);
    expect((await getRecord(t.db, 'memo', noteId('paint')))?.deleted_at).toBeTruthy();
    await userEvent.click(undo);
    await waitFor(async () => expect((await getRecord(t.db, 'memo', noteId('paint')))?.deleted_at).toBeNull());
    expect(await screen.findByRole('button', { name: /^Paint for the hall/ })).toBeInTheDocument();
  });

  it.each(['desktop', 'phone'] as const)('on %s moves to a home found by search, and takes a day to show on Today, on Save', async (layout) => {
    const t = await renderScreen('notes', {
      layout,
      seed: async (w) => {
        await seed(w);
        await w.create('objective', { title: 'Home', state: 'active' }, 'g1');
        await w.create('project', { objective_id: 'g1', title: 'Kitchen redo', state: 'active', start: '2026-10-01', end: '2026-12-31' }, 'p1');
      },
    });
    await userEvent.click(await screen.findByRole('button', { name: /^Bike tyres/ }));
    await userEvent.click(within(popup()).getByRole('button', { name: /^Belongs to/ }));
    const search = screen.getByRole('combobox', { name: 'Belongs to' });
    await waitFor(() => expect(search).toHaveFocus());
    expect(screen.getAllByRole('option').map((o) => o.getAttribute('aria-label'))).toEqual(['Notes, On its own', 'Home, Goal', 'Kitchen redo, Project · Home, This stretch', 'Inbox, Make it a task']);
    await userEvent.type(search, 'kitchen');
    await userEvent.keyboard('{Enter}');
    await waitFor(() => expect(within(popup()).getByRole('button', { name: 'Belongs to Kitchen redo · Project · Home' })).toHaveFocus());
    fireEvent.change(within(popup()).getByLabelText(/Show it on Today on/), { target: { value: '2026-11-20' } });
    await userEvent.click(within(popup()).getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Saved Bike tyres.')).toBeInTheDocument();
    expect(await getRecord(t.db, 'memo', noteId('tyres'))).toMatchObject({ home: { type: 'project', id: 'p1' }, show_on: '2026-11-20' });
    expect(screen.getByRole('button', { name: /^Bike tyres/ })).toHaveAccessibleName('Bike tyres 700x28c, 85 psi Saved Dec 1 · Kitchen redo · On Today Nov 20');
  });

  it("finds a home in Belongs to by each word's start, ignoring accents, never from inside a word", async () => {
    await renderScreen('notes', {
      seed: async (w) => {
        await seed(w);
        await w.create('objective', { title: 'Home', state: 'active' }, 'g1');
        await w.create('project', { objective_id: 'g1', title: 'Kitchen redo', state: 'active', start: '2026-10-01', end: '2026-12-31' }, 'p1');
        await w.create('practice', { title: 'Café French', target_min: 20, per: 'day', state: 'active' }, 'pr');
      },
    });
    await userEvent.click(await screen.findByRole('button', { name: /^Bike tyres/ }));
    await userEvent.click(within(popup()).getByRole('button', { name: /^Belongs to/ }));
    const search = screen.getByRole('combobox', { name: 'Belongs to' });
    const homes = () => screen.getAllByRole('option').map((o) => o.getAttribute('aria-label')).filter((n) => !/^(Notes|Inbox),/.test(n!));
    await userEvent.type(search, 'redo kit');
    expect(homes()).toEqual(['Kitchen redo, Project · Home, This stretch']);
    await userEvent.clear(search);
    await userEvent.type(search, 'cafe');
    expect(homes()).toEqual([expect.stringMatching(/^Café French, Practice/)]);
    await userEvent.clear(search);
    await userEvent.type(search, 'itchen');
    expect(homes()).toEqual([]);
  });

  it('Esc while searching Belongs to goes back to the field, and keeps the popup open', async () => {
    await open();
    await userEvent.click(await screen.findByRole('button', { name: /^Bike tyres/ }));
    await userEvent.click(within(popup()).getByRole('button', { name: /^Belongs to/ }));
    await userEvent.keyboard('{Escape}');
    expect(popup()).toBeInTheDocument();
    await waitFor(() => expect(within(popup()).getByRole('button', { name: /^Belongs to/ })).toHaveFocus());
  });

  it('Delete note asks first, then puts focus on the toast’s Undo', async () => {
    const t = await open();
    await userEvent.click(await screen.findByRole('button', { name: /^Bike tyres/ }));
    await userEvent.click(within(popup()).getByRole('button', { name: 'Delete note…' }));
    await userEvent.keyboard('{Enter}');
    expect((await getRecord(t.db, 'memo', noteId('tyres')))?.deleted_at).toBeFalsy();
    await userEvent.click(within(popup()).getByRole('button', { name: 'Delete note…' }));
    await sayDelete('Bike tyres');
    const undo = await screen.findByRole('button', { name: /^Undo/ });
    expect(screen.getByText('Deleted Bike tyres.')).toBeInTheDocument();
    await waitFor(() => expect(undo).toHaveFocus());
    expect((await getRecord(t.db, 'memo', noteId('tyres')))?.deleted_at).toBeTruthy();
    await act(async () => void (await userEvent.click(undo)));
    await waitFor(async () => expect((await getRecord(t.db, 'memo', noteId('tyres')))?.deleted_at).toBeNull());
  });
});
