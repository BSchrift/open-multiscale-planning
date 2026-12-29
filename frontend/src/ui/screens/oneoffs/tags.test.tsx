// Tags in One offs: each row's tags as pills at the end of its line, the tag filter's slot after the title, or on phone beside Add, which shows
// only the one offs with the chosen tags, and Done tasks following it.

import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import type { Writer } from '../../../core/records';
import { filtered, findSlotButton, pills } from '../tags-testing';
import { renderScreen } from '../../app/testing';

afterEach(() => {
  cleanup();
  localStorage.clear();
});

// The harness clock is Monday Nov 2, 2pm in Chicago. Five one offs, three of them #home; three finished, two #errands.
async function seed(w: Writer) {
  await w.create('task', { kind: 'one_off', title: 'Mend the gate', schedule: { type: 'once', from: '2026-11-03' }, next_due: '2026-11-03', estimate_min: 60, tags: ['home', 'weekend'] }, 'gate');
  await w.create('task', { kind: 'one_off', title: 'Tidy the shed', schedule: { type: 'once' }, tags: ['home'] }, 'shed');
  await w.create('task', { kind: 'one_off', title: 'Return the drill', schedule: { type: 'once' }, tags: ['errands'] }, 'drill');
  await w.create('task', { kind: 'one_off', title: 'Feed the fish', schedule: { type: 'recurring', every: 1, unit: 'week', anchor: '2026-11-02' }, next_due: '2026-11-09', tags: ['home'] }, 'fish');
  await w.create('task', { kind: 'one_off', title: 'Sharpen the knives', schedule: { type: 'float', every: 6, unit: 'week' } }, 'knives');
  const finished = async (id: string, title: string, at: string, tags?: string[]) => {
    await w.create('task', { kind: 'one_off', title, schedule: { type: 'once' }, done_at: at, ...(tags ? { tags } : {}) }, id);
    await w.create('task_completion', { task_id: id, done_at: at, previous_next: null }, `${id}-done`);
  };
  await finished('books', 'Return the library books', '2026-10-28T15:00:00Z', ['errands', 'town']);
  await finished('cleaning', 'Pick up the dry cleaning', '2026-10-29T15:00:00Z', ['errands']);
  await finished('article', 'Read the article', '2026-10-30T15:00:00Z');
  await w.create('task', { kind: 'inbox', title: 'Call the plumber', tags: ['calls'] }, 'i1');
}

const rowOf = (title: string) => screen.getByRole('checkbox', { name: `${title} done` }).closest<HTMLElement>('.taskline')!;
const titles = (el: Element = document.querySelector('.oneoffs')!) => [...el.querySelectorAll('.taskline .dlname')].map((n) => n.textContent);

describe.each(['desktop', 'phone'] as const)('tags in One offs, on %s', (layout) => {
  it('has Filter before you have a tag, and opened it says how to add one', async () => {
    await renderScreen('oneoffs', { layout, seed: async (w) => void (await w.create('task', { kind: 'one_off', title: 'Mend the gate', schedule: { type: 'once' } }, 'gate')) });
    await screen.findByText('Mend the gate');
    await userEvent.click(await findSlotButton());
    const picker = screen.getByRole('dialog', { name: layout === 'phone' ? 'Tags' : 'Show only a tag' });
    expect(picker).toHaveTextContent("No tags yet. Type # and a word in Capture, or add one in a task's Tags.");
    expect(within(picker).queryByRole('button', { name: /^Show all/ })).toBeNull();
    expect(within(picker).queryByRole('button', { name: 'Manage tags' })).toBeNull();
  });

  it("shows each one off's tags at the end of its line, and the slot after the title, or on phone beside Add", async () => {
    await renderScreen('oneoffs', { seed, layout });
    const heading = await screen.findByRole('heading', { name: 'One offs', level: 1 });
    await screen.findByText('Mend the gate');
    expect(pills(rowOf('Mend the gate'))).toEqual(['#home', '#weekend']);
    expect(within(rowOf('Mend the gate')).getByText('tags: home, weekend')).toHaveClass('sr');
    expect(rowOf('Mend the gate')).toHaveTextContent(/Nov 3, 1h/);
    expect(pills(rowOf('Sharpen the knives'))).toEqual([]);
    const slot = (await findSlotButton()).closest('.tagslot')!;
    expect(slot.previousElementSibling).toBe(layout === 'desktop' ? heading : screen.getByRole('button', { name: 'Add one off' }));
  });

  it('with a tag chosen shows only its one offs, counted, without that tag on them', async () => {
    await renderScreen('oneoffs', { seed, layout });
    const heading = await screen.findByRole('heading', { name: 'One offs', level: 1 });
    await screen.findByText('Mend the gate');
    await userEvent.click(await findSlotButton());
    const picker = screen.getByRole('dialog', { name: layout === 'phone' ? 'Tags' : 'Show only a tag' });
    expect(within(picker).getByRole('option', { name: '#home, 3 here' })).toBeInTheDocument();
    await userEvent.click(within(picker).getByRole('option', { name: '#home, 3 here' }));
    await userEvent.keyboard('{Escape}');
    expect(titles()).toEqual(['Mend the gate', 'Tidy the shed', 'Feed the fish']);
    expect(pills(rowOf('Mend the gate'))).toEqual(['#weekend']);
    expect(document.getElementById(heading.getAttribute('aria-describedby')!)).toHaveTextContent('Showing only tag home, 3 of 5');
  });

  it('finds only the finished tasks with the chosen tag, with their other tags on them', async () => {
    filtered({ tags: ['errands'], match: 'any' });
    await renderScreen('oneoffs', { seed, layout });
    await userEvent.click(await screen.findByRole('button', { name: 'Done tasks' }));
    const finished = screen.getByRole('region', { name: 'Done tasks' });
    expect(await within(finished).findByText('2 done')).toBeVisible();
    await waitFor(() => expect(titles(finished)).toEqual(['Pick up the dry cleaning', 'Return the library books']));
    expect(pills(rowOf('Return the library books'))).toEqual(['#town']);
  });

  it('says so when no one off has the tag', async () => {
    filtered({ tags: ['calls'], match: 'any' });
    await renderScreen('oneoffs', { seed, layout });
    expect(await screen.findByText('Nothing in One offs is tagged #calls.')).toBeInTheDocument();
    expect(titles()).toEqual([]);
  });
});
