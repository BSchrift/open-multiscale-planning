// Tags on Plan: a project's and a backlog's tasks and the notes on a home show their tags as pills, and the tag
// filter's slot sits on a project's page and a backlog's, not on a goal.

import { cleanup, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { addToBacklog } from '../../../core/backlog';
import { fixedClock } from '../../../core/clock';
import type { Writer } from '../../../core/records';
import { filtered, pills, slotButton } from '../tags-testing';
import { renderScreen } from '../../app/testing';

afterEach(() => {
  cleanup();
  localStorage.clear();
});

// The harness clock is Monday Nov 2, 2026, 2pm in Chicago.
async function seed(w: Writer) {
  await w.create('objective', { title: 'Learn to bake bread', state: 'active' }, 'g1');
  await w.create('project', { objective_id: 'g1', title: 'Rye bread', state: 'active', start: '2026-10-01', end: '2027-06-30' }, 'p1');
  await w.create('task', { kind: 'project', project_id: 'p1', title: 'Feed the starter', estimate_min: 60, tags: ['kitchen'] }, 't1');
  await w.create('task', { kind: 'project', project_id: 'p1', title: 'Buy rye flour', estimate_min: 30, tags: ['errands', 'kitchen', 'town'] }, 't2');
  await w.create('task', { kind: 'project', project_id: 'p1', title: 'Read about hydration', estimate_min: 30 }, 't3');
  await w.create('memo', { title: 'Starter notes', saved_on: '2026-10-20', home: { type: 'project', id: 'p1' }, tags: ['kitchen', 'recipes'] }, 'note:n1');
  await w.create('memo', { title: 'Flour suppliers', saved_on: '2026-10-21', home: { type: 'project', id: 'p1' } }, 'note:n2');
  const at = fixedClock('2026-10-20T12:00:00Z');
  await addToBacklog(w, 'g1', { title: 'Watch a shaping video', estimate_min: 60, tags: ['weekend'] }, at);
  await addToBacklog(w, 'g1', { title: 'Ask Sam for his focaccia recipe', estimate_min: 20, tags: ['calls', 'kitchen'] }, at);
  await w.create('task', { kind: 'inbox', title: 'Call the plumber', tags: ['home'] }, 'i1');
}

const rowOf = (title: string) => screen.getByText(title).closest<HTMLElement>('.taskline')!;
const tasks = () => [...document.querySelectorAll('.taskline .dlname')].map((n) => n.textContent);
const notes = () => [...document.querySelectorAll('.ppnotes .ntitle')].map((n) => n.textContent);

describe.each(['desktop', 'phone'] as const)('tags on a project and a goal’s own tasks, on %s', (layout) => {
  it("shows a project's tasks and notes with their tags, and the slot after its page's title", async () => {
    await renderScreen('plan', { seed, layout, params: { project: 'p1' } });
    const heading = await screen.findByRole('heading', { name: 'Rye bread', level: 1 });
    expect(pills(rowOf('Buy rye flour'))).toEqual(['#errands', '#kitchen']);
    expect(rowOf('Buy rye flour').querySelector('.tagmore')).toHaveTextContent('+1');
    expect(within(rowOf('Buy rye flour')).getByText('tags: errands, kitchen, town')).toBeInTheDocument();
    expect(pills(rowOf('Read about hydration'))).toEqual([]);
    expect(pills(screen.getByText('Starter notes').closest('li')!)).toEqual(['#kitchen', '#recipes']);
    // One text, which VoiceOver reads whole: WebKit on iOS gives each text node an element.
    expect(screen.getByText('0m done, 2h left').childNodes).toHaveLength(1);
    // On phone, under the title and its goal.
    const slot = slotButton().closest('.tagslot')!;
    expect(layout === 'desktop' ? heading.parentElement!.contains(slot) : heading.parentElement!.nextElementSibling === slot).toBe(true);
  });

  it("with a tag chosen, a project's page shows only its tasks and notes with it, counted, without that tag on them", async () => {
    await renderScreen('plan', { seed, layout, params: { project: 'p1' } });
    const heading = await screen.findByRole('heading', { name: 'Rye bread', level: 1 });
    await userEvent.click(slotButton());
    const picker = screen.getByRole('dialog', { name: layout === 'phone' ? 'Tags' : 'Show only a tag' });
    await userEvent.click(within(picker).getByRole('option', { name: '#kitchen, 2 here' }));
    await userEvent.keyboard('{Escape}');
    expect(tasks()).toEqual(['Feed the starter', 'Buy rye flour']);
    expect(pills(rowOf('Buy rye flour'))).toEqual(['#errands', '#town']);
    expect(notes()).toEqual(['Starter notes']);
    expect(pills(screen.getByText('Starter notes').closest('li')!)).toEqual(['#recipes']);
    expect(document.getElementById(heading.getAttribute('aria-describedby')!)).toHaveTextContent('Showing only tag kitchen, 2 of 3');
  });

  it("once it's done, shows all its tasks and notes, since its page has no filter to say or change", async () => {
    filtered({ tags: ['kitchen'], match: 'any' });
    await renderScreen('plan', { seed: async (w) => (await seed(w), w.set('project', 'p1', { state: 'finished' })), layout, params: { project: 'p1' } });
    expect(await screen.findByRole('heading', { name: 'Notes 2' })).toBeVisible();
    expect(notes()).toEqual(['Flour suppliers', 'Starter notes']);
    expect(await screen.findByText('Read about hydration')).toBeVisible();
  });

  it('says so when nothing in the project has the tag', async () => {
    filtered({ tags: ['home'], match: 'any' });
    await renderScreen('plan', { seed, layout, params: { project: 'p1' } });
    expect(await screen.findByText('Nothing in Rye bread is tagged #home.')).toBeInTheDocument();
    expect(tasks()).toEqual([]);
  });

  it("a backlog's page shows its tasks' tags, and the slot, which shows only those with the chosen tag", async () => {
    filtered({ tags: ['kitchen'], match: 'any' });
    await renderScreen('plan', { seed, layout, params: { backlog: 'g1' } });
    const heading = await screen.findByRole('heading', { name: /No project/, level: 1 });
    expect(await screen.findByText('Ask Sam for his focaccia recipe')).toBeInTheDocument();
    expect(tasks()).toEqual(['Ask Sam for his focaccia recipe']);
    expect(pills(rowOf('Ask Sam for his focaccia recipe'))).toEqual(['#calls']);
    expect(document.getElementById(heading.getAttribute('aria-describedby')!)).toHaveTextContent('Showing only tag kitchen, 1 of 2');
    await userEvent.click(screen.getByRole('button', { name: 'Show all' }));
    expect(pills(rowOf('Watch a shaping video'))).toEqual(['#weekend']);
  });
});

describe('a goal in full', () => {
  it('has no slot, and shows a project’s tasks with all their tags whatever the filter', async () => {
    filtered({ tags: ['errands'], match: 'any' });
    await renderScreen('plan', { seed, params: { show: 'g1' } });
    await userEvent.click(await screen.findByRole('button', { name: /^Rye bread/ }));
    expect(screen.queryByRole('button', { name: /^Filter by tag, showing/ })).toBeNull();
    expect(tasks()).toEqual(['Feed the starter', 'Buy rye flour', 'Read about hydration']);
    expect(pills(rowOf('Buy rye flour'))).toEqual(['#errands', '#kitchen']);
  });
});
