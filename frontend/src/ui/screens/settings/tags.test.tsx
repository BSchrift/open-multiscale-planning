// Settings › Tags: every tag A to Z with what has it, its colour button, and rename, merge and delete with Undo. A
// section after Keyboard on desktop; on phone, a Tags row in Settings opening a page of its own.

import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getRecord, getSettings, SETTINGS_ID, updateSettings } from '../../../core/records';
import type { Writer } from '../../../core/records';
import { tagColour } from '../../../core/tags';
import { renderApp, renderScreen, sayDelete } from '../../app/testing';
import type { Harness } from '../../app/testing';

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.restoreAllMocks();
});

const NOW = '2026-11-02T20:00:00Z';

// #errands on two tasks and a note, #errand on one task, #town on two tasks (and a deleted one), #calls on one.
async function seed(w: Writer) {
  await w.create('task', { kind: 'inbox', title: 'Book the car service', tags: ['errands', 'calls'] }, 'i1');
  await w.create('task', { kind: 'one_off', title: 'Renew the passport', done_at: NOW, tags: ['errands', 'town'] }, 'o1');
  await w.create('memo', { title: 'Shop list', saved_on: '2026-11-02', tags: ['errands'] }, 'note:n1');
  await w.create('task', { kind: 'inbox', title: 'Pick up the dry cleaning', tags: ['errand'] }, 'i2');
  await w.create('task', { kind: 'inbox', title: 'Post office', tags: ['town'] }, 'i3');
  await w.create('task', { kind: 'inbox', title: 'Gone', deleted_at: NOW, tags: ['town'] }, 'i4');
}

const tagsOf = async (t: Harness, type: 'task' | 'memo', id: string) => (await getRecord(t.db, type, id))?.tags;
const rows = () => [...document.querySelectorAll('.tagsetrow')].map((r) => [r.querySelector('.tagpill')?.textContent, r.querySelector('.tagsetcount')?.textContent]);
const row = (tag: string) => screen.getByRole('button', { name: `Rename tag ${tag}` }).closest<HTMLElement>('.tagsetrow')!;

/** Settings › Tags: the section on desktop, the page the Tags row opens on phone. */
function open(layout: 'desktop' | 'phone', options: { seed?: (w: Writer) => Promise<unknown> } = {}) {
  return renderScreen('settings', { layout, now: NOW, seed: options.seed ?? seed, ...(layout === 'phone' ? { params: { page: 'tags' } } : {}) });
}

describe.each(['desktop', 'phone'] as const)('Settings › Tags, on %s', (layout) => {
  it('lists every tag A to Z as its pill, with how many live tasks and notes have it, and its colour, rename and delete buttons', async () => {
    await open(layout);
    await screen.findByRole('button', { name: 'Rename tag town' });
    expect(rows()).toEqual([
      ['#calls', '1 task'],
      ['#errand', '1 task'],
      ['#errands', '2 tasks, 1 note'],
      ['#town', '2 tasks'],
    ]);
    const errands = row('errands');
    expect(errands.querySelector('.tagpill')).toHaveClass(`tag-${tagColour('errands')}`, 'whole');
    const colour = within(errands).getByRole('button', { name: 'Yellow, color for tag errands' });
    expect(colour).toHaveTextContent('Yellow');
    expect(colour).toHaveAttribute('aria-haspopup', 'menu');
    expect(within(errands).getByRole('button', { name: 'Delete tag errands' })).toBeInTheDocument();
  });

  it('renames a tag in place: Enter saves, with Undo, and focus goes back to its pen', async () => {
    const t = await open(layout);
    await userEvent.click(await screen.findByRole('button', { name: 'Rename tag town' }));
    const field = screen.getByRole('textbox', { name: 'Rename tag town' });
    expect(field).toHaveFocus();
    expect(field).toHaveValue('town');
    await userEvent.clear(field);
    await userEvent.type(field, 'City{Enter}');
    await screen.findByText('Renamed #town to #city.');
    expect(await tagsOf(t, 'task', 'i3')).toEqual(['city']);
    expect(await tagsOf(t, 'task', 'o1')).toEqual(['errands', 'city']);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Rename tag city' })).toHaveFocus());
    expect(rows().map((r) => r[0])).toEqual(['#calls', '#city', '#errand', '#errands']);

    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await screen.findByRole('button', { name: 'Rename tag town' });
    expect(await tagsOf(t, 'task', 'i3')).toEqual(['town']);
  });

  it('undoes a rename and a delete from the history, after their toasts have gone', async () => {
    const t = await open(layout);
    await userEvent.click(await screen.findByRole('button', { name: 'Rename tag town' }));
    const field = screen.getByRole('textbox', { name: 'Rename tag town' });
    await userEvent.clear(field);
    await userEvent.type(field, 'city{Enter}');
    await screen.findByText('Renamed #town to #city.');
    expect(t.history.next().undo).toBe('Rename tag');
    expect((await t.history.undo()).kind).toBe('done');
    expect(await tagsOf(t, 'task', 'i3')).toEqual(['town']);
    await screen.findByRole('button', { name: 'Rename tag town' });

    await userEvent.click(screen.getByRole('button', { name: 'Delete tag calls' }));
    await sayDelete('#calls');
    await screen.findByText('Deleted #calls from 1 task.');
    expect(t.history.next().undo).toBe('Delete tag');
    expect((await t.history.undo()).kind).toBe('done');
    expect(await tagsOf(t, 'task', 'i1')).toEqual(['errands', 'calls']);
  });

  it('keeps the colour a tag had through a rename', async () => {
    const t = await open(layout);
    await userEvent.click(await screen.findByRole('button', { name: 'Rename tag town' }));
    const field = screen.getByRole('textbox', { name: 'Rename tag town' });
    await userEvent.clear(field);
    await userEvent.type(field, 'city{Enter}');
    await screen.findByText('Renamed #town to #city.');
    const was = tagColour('town');
    expect(row('city').querySelector('.tagpill')).toHaveClass(`tag-${was}`);
    expect((await getSettings(t.db)).tag_colours).toEqual(tagColour('city') === was ? null : { city: was });
  });

  it('cancels a rename on Esc, with focus back on the pen, and leaves an unchanged name as it was', async () => {
    const t = await open(layout);
    await userEvent.click(await screen.findByRole('button', { name: 'Rename tag town' }));
    await userEvent.type(screen.getByRole('textbox', { name: 'Rename tag town' }), 'ship{Escape}');
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(screen.getByRole('button', { name: 'Rename tag town' })).toHaveFocus();
    await userEvent.click(screen.getByRole('button', { name: 'Rename tag town' }));
    await userEvent.type(screen.getByRole('textbox', { name: 'Rename tag town' }), '{Enter}');
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(screen.getByRole('button', { name: 'Rename tag town' })).toHaveFocus();
    expect(await tagsOf(t, 'task', 'i3')).toEqual(['town']);
  });

  it("says what a tag can be when the new name isn't one, and keeps the field", async () => {
    const t = await open(layout);
    await userEvent.click(await screen.findByRole('button', { name: 'Rename tag town' }));
    const field = screen.getByRole('textbox', { name: 'Rename tag town' });
    await userEvent.clear(field);
    await userEvent.type(field, '2fa{Enter}');
    const error = screen.getByText('A tag starts with a letter, then letters, digits, - or _.');
    expect(field).toHaveAttribute('aria-describedby', error.id);
    expect(field).toHaveAttribute('aria-invalid', 'true');
    expect(field).toHaveFocus();
    expect(await tagsOf(t, 'task', 'i3')).toEqual(['town']);
  });

  it('asks before a rename to a name already used, then merges the two, with focus on Undo, which brings both back', async () => {
    const t = await open(layout);
    await userEvent.click(await screen.findByRole('button', { name: 'Rename tag errand' }));
    const field = screen.getByRole('textbox', { name: 'Rename tag errand' });
    await userEvent.type(field, 's{Enter}');
    // Focus stays in the field, which the question describes; nothing changes yet.
    const ask = screen.getByText("#errands is already a tag, on 2 tasks and 1 note. Put #errand's 1 task with them? #errand goes.");
    expect(field).toHaveFocus();
    expect(field).toHaveAttribute('aria-describedby', ask.id);
    expect(ask).toHaveAttribute('aria-live', 'polite');
    expect(await tagsOf(t, 'task', 'i2')).toEqual(['errand']);
    // Tab reaches Cancel, then Merge into #errands.
    await userEvent.tab();
    expect(screen.getByRole('button', { name: 'Cancel' })).toHaveFocus();
    await userEvent.tab();
    expect(screen.getByRole('button', { name: 'Merge into #errands' })).toHaveFocus();

    await userEvent.click(screen.getByRole('button', { name: 'Merge into #errands' }));
    await screen.findByText('Merged #errand into #errands.');
    expect(await tagsOf(t, 'task', 'i2')).toEqual(['errands']);
    expect(screen.queryByRole('button', { name: 'Rename tag errand' })).toBeNull();
    expect(rows()).toContainEqual(['#errands', '3 tasks, 1 note']);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Undo' })).toHaveFocus());

    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await screen.findByRole('button', { name: 'Rename tag errand' });
    expect(await tagsOf(t, 'task', 'i2')).toEqual(['errand']);
  });

  it('cancels a merge with Esc or Cancel, leaving both tags', async () => {
    const t = await open(layout);
    await userEvent.click(await screen.findByRole('button', { name: 'Rename tag errand' }));
    await userEvent.type(screen.getByRole('textbox', { name: 'Rename tag errand' }), 's{Enter}{Escape}');
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(screen.getByRole('button', { name: 'Rename tag errand' })).toHaveFocus();
    await userEvent.click(screen.getByRole('button', { name: 'Rename tag errand' }));
    await userEvent.type(screen.getByRole('textbox', { name: 'Rename tag errand' }), 's{Enter}');
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(screen.getByRole('button', { name: 'Rename tag errand' })).toHaveFocus();
    expect(await tagsOf(t, 'task', 'i2')).toEqual(['errand']);
  });

  it('asks, then deletes a tag from its live items, which stay, with focus on Undo, which brings it back', async () => {
    const t = await open(layout);
    await userEvent.click(await screen.findByRole('button', { name: 'Delete tag town' }));
    expect(await screen.findByRole('dialog', { name: 'Delete #town?' })).toHaveAccessibleDescription('It comes off 2 tasks.');
    await sayDelete('#town');
    await screen.findByText('Deleted #town from 2 tasks.');
    expect(await tagsOf(t, 'task', 'i3')).toBeNull();
    expect(await tagsOf(t, 'task', 'o1')).toEqual(['errands']);
    expect((await getRecord(t.db, 'task', 'i3'))?.title).toBe('Post office');
    expect(screen.queryByRole('button', { name: 'Rename tag town' })).toBeNull();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Undo' })).toHaveFocus());

    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Rename tag town' })).toHaveFocus());
    expect(await tagsOf(t, 'task', 'i3')).toEqual(['town']);
    expect(await tagsOf(t, 'task', 'i4')).toEqual(['town']);
  });

  it('says how to add one when there are no tags', async () => {
    await open(layout, { seed: async (w) => w.create('task', { kind: 'inbox', title: 'Untagged' }) });
    await screen.findByText("No tags yet. Type # and a word in Capture, or add one in a task's Tags.");
  });

  it('carries the tag filter to the new name on a rename made here, and back on its Undo', async () => {
    localStorage.setItem('multiscale.tagFilter', JSON.stringify({ tags: ['town', 'calls'], match: 'all', day: '2026-11-02' }));
    await open(layout);
    await userEvent.click(await screen.findByRole('button', { name: 'Rename tag town' }));
    const field = screen.getByRole('textbox', { name: 'Rename tag town' });
    await userEvent.clear(field);
    await userEvent.type(field, 'city{Enter}');
    await screen.findByText('Renamed #town to #city.');
    expect(JSON.parse(localStorage.getItem('multiscale.tagFilter')!)).toEqual({ tags: ['city', 'calls'], match: 'all', day: '2026-11-02' });
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await screen.findByRole('button', { name: 'Rename tag town' });
    expect(JSON.parse(localStorage.getItem('multiscale.tagFilter')!).tags).toEqual(['town', 'calls']);
  });
});

describe('a screen filtered by a tag that is renamed in Settings', () => {
  const tab = (name: string) => within(screen.getByRole('navigation', { name: 'Main' })).getByRole('button', { name: new RegExp(`^${name}`) });
  const filter = () => JSON.parse(localStorage.getItem('multiscale.tagFilter') ?? 'null')?.tags as string[] | undefined;
  /** The app on the Inbox, showing only these tags, then in Settings. The Inbox stays open behind it, as every tab does. */
  const openSettings = async (...tags: string[]) => {
    localStorage.setItem('multiscale.tagFilter', JSON.stringify({ tags, match: 'any', day: '2026-11-02' }));
    const t = await renderApp({ now: NOW, seed, initial: { area: 'inbox', params: {} } });
    await screen.findByRole('button', { name: `Filter by tag, showing only #${tags[0]}` });
    await userEvent.click(tab('Settings'));
    return t;
  };
  const rename = async (from: string, to: string) => {
    await userEvent.click(await screen.findByRole('button', { name: `Rename tag ${from}` }));
    const field = screen.getByRole('textbox', { name: `Rename tag ${from}` });
    await userEvent.clear(field);
    await userEvent.type(field, `${to}{Enter}`);
  };

  it('stays filtered by its new name, and by the old one after Undo', async () => {
    await openSettings('town');
    await rename('town', 'city');
    await screen.findByText('Renamed #town to #city.');
    await screen.findByRole('button', { name: 'Rename tag city' });
    expect(filter()).toEqual(['city']);
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await screen.findByRole('button', { name: 'Rename tag town' });
    expect(filter()).toEqual(['town']);
    await userEvent.click(tab('Inbox'));
    expect(await screen.findByRole('button', { name: 'Filter by tag, showing only #town' })).toBeVisible();
  });

  it('is filtered by the one they became after a merge', async () => {
    await openSettings('errand');
    await rename('errand', 'errands');
    await userEvent.click(await screen.findByRole('button', { name: 'Merge into #errands' }));
    await screen.findByText('Merged #errand into #errands.');
    await userEvent.click(tab('Inbox'));
    expect(await screen.findByRole('button', { name: 'Filter by tag, showing only #errands' })).toBeVisible();
  });

  it('stops at a tag deleted after a merge into it was undone, rather than going on to the other', async () => {
    await openSettings('errands');
    await rename('errand', 'errands');
    await userEvent.click(await screen.findByRole('button', { name: 'Merge into #errands' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Undo' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Delete tag errands' }));
    await sayDelete('#errands');
    await screen.findByText('Deleted #errands from 2 tasks and 1 note.');
    await userEvent.click(tab('Inbox'));
    await screen.findByRole('button', { name: 'Filter by tag, showing all' });
    expect(filter()).toBeUndefined();
  });

  it('stops at a renamed tag once it is deleted, with its old name back on a new item', async () => {
    const t = await openSettings('town');
    await rename('town', 'city');
    await screen.findByRole('button', { name: 'Rename tag city' });
    await act(() => t.write((w) => w.create('task', { kind: 'inbox', title: 'Town hall', tags: ['town'] }, 'i5')));
    await screen.findByRole('button', { name: 'Rename tag town' });
    await userEvent.click(screen.getByRole('button', { name: 'Delete tag city' }));
    await sayDelete('#city');
    await screen.findByText('Deleted #city from 2 tasks.');
    await userEvent.click(tab('Inbox'));
    await screen.findByRole('button', { name: 'Filter by tag, showing all' });
    expect(filter()).toBeUndefined();
  });

  it('follows a tag renamed twice', async () => {
    await openSettings('town');
    await rename('town', 'city');
    await rename('city', 'metro');
    await screen.findByText('Renamed #city to #metro.');
    await userEvent.click(tab('Inbox'));
    expect(await screen.findByRole('button', { name: 'Filter by tag, showing only #metro' })).toBeVisible();
  });

  const showing = (named: string) => screen.findByRole('button', { name: `Filter by tag, showing ${named}` });
  const retagged = (t: Harness, tags: Record<string, string[] | null>) =>
    act(() => t.write((w) => w.setMany(Object.entries(tags).map(([id, to]) => ({ type: 'task' as const, id, fields: { tags: to } })))));
  const merge = async () => {
    await rename('errand', 'errands');
    await userEvent.click(await screen.findByRole('button', { name: 'Merge into #errands' }));
    await screen.findByText('Merged #errand into #errands.');
  };

  it('turns off, and says so, when the old name is chosen later and then leaves its last item', async () => {
    const t = await openSettings('town');
    await rename('town', 'city');
    await screen.findByRole('button', { name: 'Rename tag city' });
    await act(() => t.write((w) => w.create('task', { kind: 'inbox', title: 'Town hall', tags: ['town'] }, 'i5')));
    await userEvent.click(tab('Inbox'));
    await userEvent.click(await showing('only #city'));
    await userEvent.click(await screen.findByRole('option', { name: /town/ }));
    await userEvent.click(screen.getByRole('option', { name: /city/ }));
    await showing('only #town');
    await retagged(t, { i5: null });
    await showing('all');
    expect(screen.getAllByText('No item has #town any more, so every item shows again.')[0]).toBeVisible();
    expect(filter()).toBeUndefined();
  });

  it.each(['Inbox', 'Today', 'Week', 'One offs', 'Notes', 'Done', 'Settings'])('turns off once another device puts the old name back, with %s showing', async (at) => {
    const t = await openSettings('town');
    await rename('town', 'city');
    await screen.findByText('Renamed #town to #city.');
    if (at !== 'Settings') {
      await userEvent.click(tab(at));
      await showing('only #city');
    }
    await retagged(t, { i3: ['town'], i4: ['town'], o1: ['errands', 'town'] });
    if (at === 'Settings') {
      await screen.findByRole('button', { name: 'Rename tag town' });
      await userEvent.click(tab('Inbox'));
    }
    await showing('all');
    expect(screen.getAllByText('No item has #city any more, so every item shows again.')[0]).toBeVisible();
    expect(filter()).toBeUndefined();
  });

  it.each([
    [['errand'], 'only #errand'],
    [['errand', 'errands'], '#errand or #errands'],
  ])('comes back as %j when a merge is undone after the Inbox showed it', async (tags, named) => {
    localStorage.setItem('multiscale.tagFilter', JSON.stringify({ tags, match: 'any', day: '2026-11-02' }));
    const t = await renderApp({ now: NOW, seed, initial: { area: 'inbox', params: {} } });
    await showing(named);
    await userEvent.click(tab('Settings'));
    await merge();
    await userEvent.click(tab('Inbox'));
    await showing('only #errands');
    await userEvent.keyboard('{Control>}z{/Control}');
    await waitFor(async () => expect(await tagsOf(t, 'task', 'i2')).toEqual(['errand']));
    await showing(named);
    expect(filter()).toEqual(tags);
    expect(screen.queryByText(/any more, so every item shows again/)).toBeNull();
  });

  it('keeps to the new name when the Undo fails, and never goes back to the old one by itself', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const t = await openSettings('town');
    await rename('town', 'city');
    await screen.findByText('Renamed #town to #city.');
    const failing = vi.spyOn(t.db, 'transaction').mockRejectedValueOnce(new Error('The disk is full'));
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    expect(await screen.findByText("Couldn't undo. Try again.")).toBeVisible();
    expect(failing).toHaveBeenCalled();
    expect(filter()).toEqual(['city']);
    await act(() => t.write((w) => w.create('task', { kind: 'inbox', title: 'Town hall', tags: ['town'] }, 'i5')));
    await userEvent.click(tab('Inbox'));
    await showing('only #city');
    await retagged(t, { i3: null, i4: null, o1: ['errands'] });
    await showing('all');
    expect(filter()).toBeUndefined();
  });

  it("has nothing of one account's renames in the next account signed in to on the same page", async () => {
    await openSettings('calls');
    await rename('town', 'city');
    await screen.findByText('Renamed #town to #city.');
    cleanup();
    localStorage.setItem('multiscale.tagFilter', JSON.stringify({ tags: ['town'], match: 'any', day: '2026-11-02' }));
    const other = async (w: Writer) => {
      await w.create('task', { kind: 'inbox', title: 'Town hall', tags: ['town'] }, 'i1');
      await w.create('task', { kind: 'inbox', title: 'City hall', tags: ['city'] }, 'i2');
    };
    const t = await renderApp({ now: NOW, seed: other, initial: { area: 'inbox', params: {} } });
    await showing('only #town');
    await retagged(t, { i1: null });
    await showing('all');
    expect(filter()).toBeUndefined();
  });

  it('still stops filtering by a tag that was deleted, and says so', async () => {
    await openSettings('calls');
    await userEvent.click(await screen.findByRole('button', { name: 'Delete tag calls' }));
    await sayDelete('#calls');
    await screen.findByText('Deleted #calls from 1 task.');
    await userEvent.click(tab('Inbox'));
    expect((await screen.findAllByText('No item has #calls any more, so every item shows again.'))[0]).toBeVisible();
    expect(filter()).toBeUndefined();
  });
});

describe('the colour menu', () => {
  it('on desktop: eight radio items named by colour, the current one checked, arrows moving and Return picking, with focus back on the button', async () => {
    const t = await open('desktop');
    const button = await screen.findByRole('button', { name: 'Yellow, color for tag errands' });
    await userEvent.click(button);
    const menu = screen.getByRole('menu', { name: 'Color' });
    const items = within(menu).getAllByRole('menuitemradio');
    expect(items.map((i) => i.textContent)).toEqual(['#errandsRed', '#errandsOrange', '#errandsYellow', '#errandsGreen', '#errandsTeal', '#errandsBlue', '#errandsPurple', '#errandsPink']);
    expect(within(menu).getByRole('menuitemradio', { name: 'Yellow' })).toHaveAttribute('aria-checked', 'true');
    expect(within(menu).getByRole('menuitemradio', { name: 'Red' })).toHaveAttribute('aria-checked', 'false');
    // Each item shows the tag's pill in that colour; screen readers hear only the colour's name.
    expect(items[0]!.querySelector('.tagpill')).toHaveClass('tag-red');
    expect(within(menu).getByRole('menuitemradio', { name: 'Yellow' })).toHaveFocus();
    expect(button).toHaveAttribute('aria-expanded', 'true');

    // Arrows move, and pick nothing until Return.
    await userEvent.keyboard('{ArrowDown}{ArrowDown}');
    expect(within(menu).getByRole('menuitemradio', { name: 'Teal' })).toHaveFocus();
    expect((await getSettings(t.db)).tag_colours ?? null).toBeNull();
    await userEvent.keyboard('{ArrowUp}{Enter}');
    expect(screen.queryByRole('menu')).toBeNull();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Green, color for tag errands' })).toHaveFocus());
    expect((await getSettings(t.db)).tag_colours).toEqual({ errands: 'green' });
    expect(row('errands').querySelector('.tagpill')).toHaveClass('tag-green');
  });

  it('on desktop: a first letter jumps to its colour, Space picks, Esc and Tab close without a pick, a click picks', async () => {
    const t = await open('desktop');
    await userEvent.click(await screen.findByRole('button', { name: 'Yellow, color for tag errands' }));
    await userEvent.keyboard('p');
    expect(screen.getByRole('menuitemradio', { name: 'Purple' })).toHaveFocus();
    await userEvent.keyboard('p');
    expect(screen.getByRole('menuitemradio', { name: 'Pink' })).toHaveFocus();
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('menu')).toBeNull();
    expect(screen.getByRole('button', { name: 'Yellow, color for tag errands' })).toHaveFocus();
    await userEvent.keyboard('{Enter}');
    await userEvent.keyboard('{Tab}');
    expect(screen.queryByRole('menu')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Yellow, color for tag errands' }));
    await userEvent.keyboard('b ');
    await waitFor(async () => expect((await getSettings(t.db)).tag_colours).toEqual({ errands: 'blue' }));
    await userEvent.click(screen.getByRole('button', { name: 'Blue, color for tag errands' }));
    await userEvent.click(screen.getByRole('menuitemradio', { name: 'Yellow' }));
    // Back to its name's own colour, nothing is stored.
    await waitFor(async () => expect((await getSettings(t.db)).tag_colours).toBeNull());
  });

  it('on phone: a sheet titled Colour, the chosen row with a checkmark at its end, a tap picking and closing', async () => {
    const t = await open('phone');
    await userEvent.click(await screen.findByRole('button', { name: 'Yellow, color for tag errands' }));
    const sheet = screen.getByRole('dialog', { name: 'Color' });
    expect(within(sheet).getByRole('heading', { name: 'Color' })).toBeInTheDocument();
    const yellow = within(sheet).getByRole('menuitemradio', { name: 'Yellow' });
    expect(yellow).toHaveAttribute('aria-checked', 'true');
    expect(yellow.lastElementChild).toHaveClass('tagtick');
    await userEvent.click(within(sheet).getByRole('menuitemradio', { name: 'Teal' }));
    expect(screen.queryByRole('dialog', { name: 'Color' })).toBeNull();
    await waitFor(async () => expect((await getSettings(t.db)).tag_colours).toEqual({ errands: 'teal' }));
  });

  it('shows a colour picked on another device', async () => {
    const t = await open('desktop');
    await screen.findByRole('button', { name: 'Yellow, color for tag errands' });
    await act(() => t.write((w) => updateSettings(w, { tag_colours: { errands: 'pink' } })));
    await screen.findByRole('button', { name: 'Pink, color for tag errands' });
    expect((await getRecord(t.db, 'settings', SETTINGS_ID))?.tag_colours).toEqual({ errands: 'pink' });
  });
});

describe('where Settings › Tags is', () => {
  it('on desktop: a section after Keyboard', async () => {
    await renderScreen('settings', { layout: 'desktop', now: NOW, seed });
    const headings = (await screen.findAllByRole('heading', { level: 2 })).map((h) => h.textContent);
    expect(headings[headings.indexOf('Keyboard') + 1]).toBe('Tags');
  });

  it('on phone: a Tags row in Settings opens its page, titled Tags', async () => {
    const t = await renderScreen('settings', { layout: 'phone', now: NOW, seed });
    await userEvent.click(await screen.findByRole('button', { name: 'Tags' }));
    await waitFor(() => expect(t.nav().route).toMatchObject({ area: 'settings', params: { page: 'tags' } }));
  });

  it('opens from the tag filter: Manage tags at the foot of its picker', async () => {
    localStorage.setItem('multiscale.tagFilter', JSON.stringify({ tags: ['town'], match: 'any', day: '2026-11-02' }));
    const t = await renderScreen('inbox', { layout: 'desktop', now: NOW, seed });
    await userEvent.click(await screen.findByRole('button', { name: /^Filter by tag, showing/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Manage tags' }));
    await waitFor(() => expect(t.nav().route).toMatchObject({ area: 'settings', params: { page: 'tags' } }));
  });

  it('on its own page, titled Tags, with focus on the title', async () => {
    await renderScreen('settings', { layout: 'desktop', now: NOW, seed, params: { page: 'tags' } });
    const title = await screen.findByRole('heading', { name: 'Tags', level: 1 });
    expect(title).toHaveFocus();
    await screen.findByRole('button', { name: 'Rename tag town' });
  });
});
