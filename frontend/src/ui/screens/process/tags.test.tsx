// Tags in Process: the tag filter's slot in its top bar, which walks only the items with the chosen tags, and the card's
// Tags, added as it goes inside the card's Undo.

import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getRecord } from '../../../core/records';
import type { Writer } from '../../../core/records';
import { filtered } from '../tags-testing';
import { renderApp, renderScreen } from '../../app/testing';
import type { HarnessOptions } from '../../app/testing';

beforeEach(() => localStorage.setItem('multiscale.processRuns', '3'));
afterEach(() => {
  cleanup();
  localStorage.clear();
});

const running = { state: 'active' as const, start: '2026-10-01', end: '2027-01-31' };

// Five in the Inbox, three of them #errands.
async function seed(w: Writer) {
  await w.create('project', { title: 'Paint the fence', ...running }, 'p1');
  await w.create('task', { kind: 'inbox', title: 'Book the car service', tags: ['errands', 'calls'] }, 'i1');
  await w.create('task', { kind: 'inbox', title: 'Read the article' }, 'i2');
  await w.create('task', { kind: 'inbox', title: 'Pick up the dry cleaning', tags: ['errands'] }, 'i3');
  await w.create('task', { kind: 'inbox', title: 'Email Dana about the offsite', tags: ['work'] }, 'i4');
  await w.create('task', { kind: 'inbox', title: 'Drop off the donations', tags: ['errands', 'town'] }, 'i5');
}

const open = (options: HarnessOptions & { params?: Record<string, string>; close?(): void } = {}) =>
  renderScreen('process', { seed, presentation: 'overlay', ...options });

const card = () => screen.getByRole('dialog', { name: 'Process Inbox' });
const title = () => within(card()).getByRole('heading', { level: 1 });
const btn = (name: string | RegExp) => within(card()).getByRole('button', { name });
const top = () => card().querySelector<HTMLElement>('.pxtop')!;
const status = () => document.getElementById(card().getAttribute('aria-describedby')!);
const skip = () => userEvent.click(btn('Skip'));
const tagField = () => within(card()).getByRole('combobox', { name: 'Tags' });
const pills = () => [...card().querySelectorAll('.pxitem .tagpill')].map((p) => p.textContent);
const altT = (target: Element = title()) => fireEvent.keyDown(target, { key: '†', code: 'KeyT', altKey: true });
const addDetail = async (name: string) => {
  await userEvent.click(btn('Add details'));
  const item = screen.queryByRole('menuitem', { name }) ?? within(screen.getByRole('dialog', { name: 'Add details' })).getByRole('button', { name });
  await userEvent.click(item);
};

describe.each(['desktop', 'phone'] as const)('the tag filter in Process, on %s', (layout) => {
  it('walks only the items with the chosen tag, its place as the slot’s count, then says what else waits', async () => {
    filtered({ tags: ['errands'], match: 'any' });
    const close = vi.fn();
    await open({ layout, close });
    expect(await screen.findByRole('heading', { level: 1, name: /Book the car service/ })).toBeInTheDocument();
    // The same slot as the Inbox's, in the top bar: the tag's pill, Show all, and where it is as the count.
    expect(within(top()).getByRole('button', { name: 'Filter by tag, showing only #errands' })).toBeInTheDocument();
    expect(within(top()).getByRole('button', { name: 'Show all' })).toBeInTheDocument();
    expect(within(top()).getByText('1 of 3')).toBeInTheDocument();
    expect(status()).toHaveTextContent('Showing only tag errands, 1 of 3');
    await skip();
    expect(title()).toHaveTextContent('Pick up the dry cleaning');
    expect(within(top()).getByText('2 of 3')).toBeInTheDocument();
    await skip();
    expect(title()).toHaveTextContent('Drop off the donations');
    await skip();

    // After the last, it stays open, saying so, with a way on through the rest.
    const end = await within(card()).findByRole('status');
    expect(end).toHaveTextContent("That's every #errands item. 2 more are waiting in the Inbox.");
    const keepGoing = btn('Show all and keep going');
    await waitFor(() => expect(keepGoing).toHaveFocus());
    expect(close).not.toHaveBeenCalled();
    await userEvent.click(keepGoing);
    expect(title()).toHaveTextContent('Read the article');
    expect(within(top()).getByRole('button', { name: 'Filter by tag, showing all' })).toBeInTheDocument();
    expect(within(top()).getByText('1 of 2')).toBeInTheDocument();
    await skip();
    expect(title()).toHaveTextContent('Email Dana about the offsite');
    await skip();
    await waitFor(() => expect(close).toHaveBeenCalled());
  });

  it("Show all in the slot carries on through the whole Inbox from the item on the card", async () => {
    filtered({ tags: ['errands'], match: 'any' });
    await open({ layout });
    await screen.findByRole('heading', { level: 1, name: /Book the car service/ });
    await skip();
    expect(title()).toHaveTextContent('Pick up the dry cleaning');
    await userEvent.click(within(top()).getByRole('button', { name: 'Show all' }));
    expect(title()).toHaveTextContent('Pick up the dry cleaning');
    expect(within(top()).getByText('1 of 4')).toBeInTheDocument();
    await skip();
    expect(title()).toHaveTextContent('Read the article');
    await skip();
    expect(title()).toHaveTextContent('Email Dana about the offsite');
  });

  it('changing the tags from its button starts the walk over the items that match', async () => {
    filtered({ tags: ['errands'], match: 'any' });
    await open({ layout });
    await screen.findByRole('heading', { level: 1, name: /Book the car service/ });
    await skip();
    await userEvent.click(within(top()).getByRole('button', { name: 'Filter by tag, showing only #errands' }));
    const picker = screen.getByRole('dialog', { name: layout === 'phone' ? 'Tags' : 'Show only a tag' });
    // Here is what's in the Inbox.
    expect(within(picker).getByRole('option', { name: '#errands, 3 here' })).toBeInTheDocument();
    await userEvent.click(within(picker).getByRole('option', { name: '#work, 1 here' }));
    expect(title()).toHaveTextContent('Pick up the dry cleaning');
    expect(within(top()).getByText('1 of 3')).toBeInTheDocument();
    await userEvent.click(within(picker).getByRole('option', { name: '#errands, 3 here' }));
    expect(title()).toHaveTextContent('Email Dana about the offsite');
    expect(within(top()).getByText('1 of 1')).toBeInTheDocument();
    // Esc closes the picker, and only the picker.
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('dialog', { name: layout === 'phone' ? 'Tags' : 'Show only a tag' })).toBeNull();
    expect(card()).toBeInTheDocument();
    expect(within(top()).getByRole('button', { name: 'Filter by tag, showing only #work' })).toHaveFocus();
  });

  it('closes after the last as ever when nothing else waits', async () => {
    filtered({ tags: ['errands'], match: 'any' });
    const close = vi.fn();
    await open({
      layout,
      close,
      seed: async (w) => {
        await w.create('task', { kind: 'inbox', title: 'Book the car service', tags: ['errands'] }, 'i1');
        await w.create('memo', { title: 'Gift ideas', saved_on: '2026-11-02', tags: ['gifts'] }, 'note:n1');
      },
    });
    await screen.findByRole('heading', { level: 1, name: /Book the car service/ });
    await skip();
    await waitFor(() => expect(close).toHaveBeenCalled());
  });

  it.each([
    ['weekly planning', { planning: '2026-11-02' }],
    ['stretch planning', { stretchStart: '2026-11-02', stretchEnd: '2026-12-27' }],
  ])('opened from %s, follows the filter as from the Inbox', async (_, params) => {
    filtered({ tags: ['errands'], match: 'any' });
    await open({ layout, params });
    await screen.findByRole('heading', { level: 1, name: /Book the car service/ });
    expect(within(top()).getByRole('button', { name: 'Filter by tag, showing only #errands' })).toBeInTheDocument();
    expect(within(top()).getByText('1 of 3')).toBeInTheDocument();
    await skip();
    expect(title()).toHaveTextContent('Pick up the dry cleaning');
  });
});

describe.each(['desktop', 'phone'] as const)('an item with tags and a description, on %s', (layout) => {
  it('shows one Tags field and one description, however often the card draws', async () => {
    const t = await open({
      layout,
      seed: async (w) => {
        await w.create('task', { kind: 'inbox', title: 'Read the article' }, 'i1');
        await w.create('task', { kind: 'inbox', title: 'Write the tax return', tags: ['someday'], notes: "Ask Sam for last year's." }, 'i2');
      },
    });
    await screen.findByRole('heading', { level: 1, name: /Read the article/ });
    await skip();
    expect(title()).toHaveTextContent('Write the tax return');
    // More opening and closing draws the card again, as a press on any of its buttons does. A field more each time moved
    // the buttons below it out from under the press.
    for (let i = 0; i < 3; i++) {
      await userEvent.click(btn(/^More for/));
      await userEvent.keyboard('{Escape}');
    }
    expect(pills()).toEqual(['#someday']);
    expect(card().querySelectorAll('.pxitem .tagfieldsec')).toHaveLength(1);
    expect(card().querySelectorAll('.pxitem .pxdesc')).toHaveLength(1);
    await userEvent.click(btn('Mark done'));
    await waitFor(async () => expect((await getRecord(t.db, 'task', 'i2'))?.done_at).toBeTruthy());
  });
});

describe('tags on the card, on desktop', () => {
  it("shows an item's tags, and Add details adds one as it goes, which filing keeps and Undo takes back", async () => {
    const t = await open();
    await screen.findByRole('heading', { level: 1, name: /Book the car service/ });
    expect(pills()).toEqual(['#errands', '#calls']);
    expect(tagField()).toBeInTheDocument();
    await skip();
    // An item with none has no Tags until Add details offers them.
    expect(within(card()).queryByRole('combobox', { name: 'Tags' })).toBeNull();
    await addDetail('Tags');
    expect(tagField()).toHaveFocus();
    await userEvent.type(tagField(), 'home ');
    await waitFor(async () => expect((await getRecord(t.db, 'task', 'i2'))?.tags).toEqual(['home']));
    expect(pills()).toEqual(['#home']);
    expect(tagField()).toHaveFocus();
    // Add details doesn't offer Tags once there are some.
    await userEvent.click(btn('Add details'));
    expect(screen.queryByRole('menuitem', { name: 'Tags' })).toBeNull();
    await userEvent.keyboard('{Escape}');

    // The card's Undo puts the item back as it arrived.
    await userEvent.click(btn('Undo and go back'));
    await waitFor(async () => expect((await getRecord(t.db, 'task', 'i2'))?.tags ?? null).toBeNull());

    // Filed, it keeps its tags.
    await userEvent.click(btn('Undo and go back'));
    expect(title()).toHaveTextContent('Book the car service');
    await userEvent.type(within(card()).getByRole('combobox', { name: 'Where it goes' }), 'One offs{Enter}{Enter}');
    await waitFor(async () => expect(await getRecord(t.db, 'task', 'i1')).toMatchObject({ kind: 'one_off', tags: ['errands', 'calls'] }));
  });

  it('Alt+T, or T with single keys on, goes to the Tags field, and All keys lists it', async () => {
    await open();
    await screen.findByRole('heading', { level: 1, name: /Book the car service/ });
    altT();
    expect(tagField()).toHaveFocus();
    // Never the tag filter's picker, which Alt+T opens on other screens.
    expect(screen.queryByRole('dialog', { name: 'Show only a tag' })).toBeNull();
    await skip();
    altT();
    expect(tagField()).toHaveFocus();
    await userEvent.keyboard('{Escape}');
    localStorage.setItem('multiscale.processKeys', 'true');
    cleanup();
    await open();
    await screen.findByRole('heading', { level: 1, name: /Book the car service/ });
    await skip();
    fireEvent.keyDown(title(), { key: 't' });
    expect(tagField()).toHaveFocus();
    fireEvent.keyDown(card(), { key: 'h' });
    expect(within(screen.getByRole('dialog', { name: 'All keys' })).getByText('Add tags')).toBeInTheDocument();
  });

  it('offers no Tags for tags this app can’t read, and never writes over them', async () => {
    const t = await open({
      seed: (w) => w.create('task', { kind: 'inbox', title: 'Book the car service', tags: 'v1.ciphertext' as unknown as string[] }, 'i1'),
    });
    await screen.findByRole('heading', { level: 1, name: /Book the car service/ });
    expect(within(card()).queryByRole('combobox', { name: 'Tags' })).toBeNull();
    await userEvent.click(btn('Add details'));
    expect(screen.queryByRole('menuitem', { name: 'Tags' })).toBeNull();
    await userEvent.keyboard('{Escape}');
    altT();
    expect(within(card()).queryByRole('combobox', { name: 'Tags' })).toBeNull();
    expect((await getRecord(t.db, 'task', 'i1'))?.tags).toBe('v1.ciphertext');
  });

  it("opened from the Inbox, Alt+T works the card, not the Inbox's filter behind it", async () => {
    await renderApp({ seed });
    await userEvent.click(await screen.findByRole('button', { name: /^Inbox/ }));
    await userEvent.click(await screen.findByRole('button', { name: 'Process 5 items' }));
    await screen.findByRole('heading', { level: 1, name: /Book the car service/ });
    altT();
    expect(tagField()).toHaveFocus();
    expect(screen.queryByRole('dialog', { name: 'Show only a tag' })).toBeNull();
  });
});

describe('tags on the card, on phone', () => {
  it('Add details › Tags opens the Tags sheet, where a tap adds a tag', async () => {
    const t = await open({ layout: 'phone' });
    await screen.findByRole('heading', { level: 1, name: /Book the car service/ });
    expect(pills()).toEqual(['#errands', '#calls']);
    await skip();
    await addDetail('Tags');
    const sheet = screen.getByRole('dialog', { name: 'Tags' });
    await userEvent.click(within(sheet).getByRole('option', { name: /^#errands/ }));
    await waitFor(async () => expect((await getRecord(t.db, 'task', 'i2'))?.tags).toEqual(['errands']));
    await userEvent.click(within(sheet).getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog', { name: 'Tags' })).toBeNull();
    expect(pills()).toEqual(['#errands']);
    expect(btn('Add tag')).toBeInTheDocument();
  });
});
