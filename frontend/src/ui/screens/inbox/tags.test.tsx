// Tags in the Inbox: each row's tags as pills, and the tag filter's slot after the title, which shows only the items
// with the chosen tags, and the Process button and Select all with them.

import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SQL } from '../../../core/queries';
import { getRecord } from '../../../core/records';
import type { Writer } from '../../../core/records';
import { filtered, findSlotButton, pills, slotButton } from '../tags-testing';
import { renderScreen } from '../../app/testing';

afterEach(() => {
  cleanup();
  localStorage.clear();
});

// Seven in the Inbox, three of them #errands, and a note with a tag no Inbox item has.
async function seed(w: Writer) {
  await w.create('task', { kind: 'inbox', title: 'Book the car service', estimate_min: 15, tags: ['errands', 'calls'] }, 'i1');
  await w.create('task', { kind: 'inbox', title: 'Pick up the dry cleaning', tags: ['errands'] }, 'i2');
  await w.create('task', { kind: 'inbox', title: 'Drop off the donations', estimate_min: 30, tags: ['errands', 'town'] }, 'i3');
  await w.create('task', { kind: 'inbox', title: 'Email Dana about the offsite', tags: ['work'] }, 'i4');
  await w.create('task', { kind: 'inbox', title: 'Call the plumber', tags: ['home', 'calls', 'town'] }, 'i5');
  await w.create('task', { kind: 'inbox', title: 'Read the article' }, 'i6');
  await w.create('task', { kind: 'inbox', title: 'Fix the gate', estimate_min: 120 }, 'i7');
  await w.create('memo', { title: 'Gift ideas', saved_on: '2026-11-02', tags: ['gifts'] }, 'note:n1');
}

const names = () => [...document.querySelectorAll('.inboxlist .rowname')].map((n) => n.textContent);
const row = (title: string) => screen.getByText(title).closest<HTMLElement>('[data-id]')!;
const status = () => document.getElementById(screen.getByRole('heading', { name: 'Inbox', level: 1 }).getAttribute('aria-describedby')!);

describe.each(['desktop', 'phone'] as const)('tags in the Inbox, on %s', (layout) => {
  it("shows each row's tags as pills at the end of its meta line, two then +1, heard as one string", async () => {
    await renderScreen('inbox', { seed, layout });
    await screen.findByText('Book the car service');
    expect(pills(row('Book the car service'))).toEqual(['#errands', '#calls']);
    expect(row('Book the car service').querySelector('.inboxest')).toHaveTextContent('15m estimate');
    expect(within(row('Book the car service')).getByText('tags: errands, calls')).toHaveClass('sr');
    // Two pills, then the rest counted; screen readers hear every one.
    expect(pills(row('Call the plumber'))).toEqual(['#home', '#calls']);
    expect(row('Call the plumber').querySelector('.tagmore')).toHaveTextContent('+1');
    expect(within(row('Call the plumber')).getByText('tags: home, calls, town')).toBeInTheDocument();
    // Without tags or an estimate, a row is its name alone.
    expect(row('Read the article').querySelector('.inboxest')).toBeNull();
  });

  it('puts the tag filter after the title, and with a tag picked shows only its items, counted, without that tag on them', async () => {
    await renderScreen('inbox', { seed, layout });
    await screen.findByText('Book the car service');
    const heading = screen.getByRole('heading', { name: 'Inbox', level: 1 });
    // On the title's row on desktop; on phone on the row under it, which it shares with Select.
    const slot = (await findSlotButton()).closest('.tagslot')!;
    const bar = slot.closest('.inboxbar')!;
    expect(bar.contains(screen.getByRole('button', { name: 'Select' }))).toBe(true);
    expect(bar.contains(heading)).toBe(layout === 'desktop');
    expect(screen.getByRole('button', { name: 'Process 7 items' })).toBeInTheDocument();

    await userEvent.click(slotButton());
    const picker = screen.getByRole('dialog', { name: layout === 'phone' ? 'Tags' : 'Show only a tag' });
    // Here is the Inbox's rows; the note's tag is elsewhere.
    expect(within(picker).getAllByRole('option').map((o) => o.getAttribute('aria-label'))).toEqual([
      '#errands, 3 here',
      '#calls, 2 here',
      '#town, 2 here',
      '#home, 1 here',
      '#work, 1 here',
      '#gifts, none here',
    ]);
    // Each count shows as its number alone, and a tag elsewhere shows none; its name still says "here".
    expect([...picker.querySelectorAll('[role=option] .tagcount')].map((c) => c.textContent)).toEqual(['3', '2', '2', '1', '1']);
    expect(within(picker).getByRole('button', { name: 'Show all, 7 here' })).toHaveTextContent(/^Show all 7$/);
    await userEvent.click(within(picker).getByRole('option', { name: '#errands, 3 here' }));
    expect(names()).toEqual(['Book the car service', 'Pick up the dry cleaning', 'Drop off the donations']);
    expect(status()).toHaveTextContent('Showing only tag errands, 3 of 7');
    // The chosen tag is never cut: on phone its pill is whole, wrapping as one.
    expect(slotButton().querySelector('.tagpill')!.classList.contains('whole')).toBe(layout === 'phone');
    expect(screen.getByText('3 of 7')).toBeInTheDocument();
    // The chosen tag is left out of the rows, which show only their others.
    expect(pills(row('Book the car service'))).toEqual(['#calls']);
    expect(pills(row('Pick up the dry cleaning'))).toEqual([]);
    // The button counts what shows, and its name says which tag.
    const go = screen.getByRole('button', { name: 'Process these 3, tagged errands' });
    expect(go).toHaveTextContent(/^Process these 3$/);

    await userEvent.keyboard('{Escape}');
    await userEvent.click(screen.getByRole('button', { name: 'Show all' }));
    expect(names()).toHaveLength(7);
    expect(screen.getByRole('button', { name: 'Process 7 items' })).toBeInTheDocument();
    expect(status()).toHaveTextContent('Showing all 7');
  });

  it('names every tag on the button with two, under Any keeping them on the rows and under All leaving them out', async () => {
    filtered({ tags: ['errands', 'calls'], match: 'any' });
    await renderScreen('inbox', { seed, layout });
    await screen.findByText('Book the car service');
    expect(names()).toEqual(['Book the car service', 'Pick up the dry cleaning', 'Drop off the donations', 'Call the plumber']);
    expect(screen.getByRole('button', { name: 'Process these 4, tagged errands or calls' })).toBeInTheDocument();
    expect(pills(row('Book the car service'))).toEqual(['#errands', '#calls']);
    filtered({ tags: ['errands', 'calls'], match: 'all' });
    cleanup();
    await renderScreen('inbox', { seed, layout });
    await screen.findByText('Book the car service');
    expect(names()).toEqual(['Book the car service']);
    expect(screen.getByRole('button', { name: 'Process this 1, tagged errands and calls' })).toBeInTheDocument();
    expect(pills(row('Book the car service'))).toEqual([]);
  });

  it('says so where the list would be when nothing in the Inbox has the tag, with no Process button', async () => {
    filtered({ tags: ['gifts'], match: 'any' });
    await renderScreen('inbox', { seed, layout });
    expect(await screen.findByText('Nothing in the Inbox is tagged #gifts.')).toBeInTheDocument();
    expect(names()).toEqual([]);
    expect(screen.queryByRole('button', { name: /^Process/ })).toBeNull();
    expect(status()).toHaveTextContent('Showing only tag gifts, 0 of 7');
  });

  it('selects only the rows shown: Select all shown (3), and a bulk action reaches no item the filter hides', async () => {
    filtered({ tags: ['errands'], match: 'any' });
    const t = await renderScreen('inbox', { seed, layout });
    await screen.findByText('Book the car service');
    await userEvent.click(screen.getByRole('button', { name: 'Select' }));
    await userEvent.click(screen.getByRole('button', { name: 'Select all shown (3)' }));
    expect(screen.getByText('3 selected')).toHaveAttribute('role', 'status');
    await userEvent.click(screen.getByRole('button', { name: 'Add to…' }));
    await userEvent.click(await screen.findByRole('option', { name: 'One offs' }));
    await waitFor(async () => expect((await getRecord(t.db, 'task', 'i3'))?.kind).toBe('one_off'));
    expect((await getRecord(t.db, 'task', 'i1'))?.kind).toBe('one_off');
    expect((await getRecord(t.db, 'task', 'i4'))?.kind).toBe('inbox');
    expect((await getRecord(t.db, 'task', 'i7'))?.kind).toBe('inbox');
  });

  it('reads the tag list as it opens and again only after a change to tags, never on every change', async () => {
    const t = await renderScreen('inbox', { seed, layout });
    await screen.findByText('Read the article');
    const all = vi.spyOn(t.db, 'all');
    const reads = () => all.mock.calls.filter(([query]) => query === SQL.tagList).length;
    await t.write((w) => w.set('task', 'i6', { title: 'Read the long article' }));
    await screen.findByText('Read the long article');
    expect(reads()).toBe(0);
    await t.write((w) => w.set('task', 'i6', { tags: ['reading'] }));
    await waitFor(() => expect(pills(row('Read the long article'))).toEqual(['#reading']));
    await userEvent.click(await findSlotButton());
    const picker = screen.getByRole('dialog', { name: layout === 'phone' ? 'Tags' : 'Show only a tag' });
    expect(await within(picker).findByRole('option', { name: '#reading, 1 here' })).toBeInTheDocument();
    expect(reads()).toBe(1);
  });

  it('keeps Select all as it was with no tag chosen, and shows no slot to someone without tags', async () => {
    await renderScreen('inbox', {
      layout,
      seed: async (w) => {
        await w.create('task', { kind: 'inbox', title: 'Call the bank' }, 'i1');
        await w.create('task', { kind: 'inbox', title: 'Fix the gate' }, 'i2');
      },
    });
    await screen.findByText('Call the bank');
    expect(screen.queryByRole('button', { name: /^Tags/ })).toBeNull();
    expect(screen.getByRole('heading', { name: 'Inbox', level: 1 })).not.toHaveAttribute('aria-describedby');
    await userEvent.click(screen.getByRole('button', { name: 'Select' }));
    expect(screen.getByRole('button', { name: 'Select all' })).toBeInTheDocument();
  });
});
