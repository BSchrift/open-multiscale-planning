// Tags in planning ahead: the tag filter's slot on the Inbox step, which shows only the items with the chosen tags and
// Process with them, and the tags on the Inbox's rows and on a goal backlog's in its preview.

import { cleanup, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { addToBacklog } from '../../../core/backlog';
import { fixedClock } from '../../../core/clock';
import { updateSettings } from '../../../core/records';
import type { Writer } from '../../../core/records';
import { filtered, pills, slotButton } from '../tags-testing';
import { renderScreen } from '../../app/testing';
import { writeFlow } from './flowState';

afterEach(() => {
  cleanup();
  localStorage.clear();
});

// The harness clock is Monday Nov 2, 2026, 2pm in Chicago. Three in the Inbox, two of them #errands, and a goal whose
// backlog holds a tagged task.
async function seed(w: Writer) {
  await updateSettings(w, { plan_stretch: { last_planned: '2026-10-01' } });
  await w.create('objective', { title: 'Learn to bake bread', state: 'active' }, 'g1');
  await w.create('project', { objective_id: 'g1', title: 'Rye bread', state: 'active', start: '2026-10-01', end: '2027-06-30' }, 'p1');
  await w.create('task', { kind: 'project', project_id: 'p1', title: 'Feed the starter', estimate_min: 60 }, 't1');
  await addToBacklog(w, 'g1', { title: 'Watch a shaping video', estimate_min: 60, tags: ['kitchen', 'weekend'] }, fixedClock('2026-10-20T12:00:00Z'));
  await w.create('task', { kind: 'inbox', title: 'Book the car service', tags: ['errands', 'calls'] }, 'i1');
  await w.create('task', { kind: 'inbox', title: 'Read the article' }, 'i2');
  await w.create('task', { kind: 'inbox', title: 'Pick up the dry cleaning', tags: ['errands'] }, 'i3');
}

const open = (layout: 'desktop' | 'phone', stepKey: 'inbox' | 'goals', step: number) => {
  writeFlow({ begun: true, step, stepKey });
  return renderScreen('plan', { layout, seed, presentation: 'flow', close: vi.fn() });
};
const names = () => [...document.querySelectorAll('.inboxlist .rowname')].map((n) => n.textContent);
/** Process: the step's own button on desktop, the main button in the bottom bar on phone. */
const processButton = (layout: 'desktop' | 'phone', name: string) =>
  layout === 'phone' ? within(document.querySelector<HTMLElement>('.flowbot')!).getByRole('button', { name }) : screen.getByRole('button', { name });

describe.each(['desktop', 'phone'] as const)('planning ahead, on %s', (layout) => {
  it('puts the slot after the Inbox step’s title, and with a tag chosen shows only its items, and Process counts them', async () => {
    await open(layout, 'inbox', 2);
    const heading = await screen.findByRole('heading', { name: /Give each item a home/, level: 2 });
    const row = (title: string) => screen.getByText(title).closest<HTMLElement>('[data-id]')!;
    expect(pills(row('Book the car service'))).toEqual(['#errands', '#calls']);
    const slot = slotButton().closest('.tagslot')!;
    expect(layout === 'desktop' ? heading.parentElement!.contains(slot) : heading.nextElementSibling === slot).toBe(true);
    expect(processButton(layout, 'Process 3 items')).toBeInTheDocument();

    await userEvent.click(slotButton());
    const picker = screen.getByRole('dialog', { name: layout === 'phone' ? 'Tags' : 'Show only a tag' });
    // Here is the Inbox; the backlog's tags are elsewhere.
    expect(within(picker).getAllByRole('option').map((o) => o.getAttribute('aria-label'))).toEqual([
      '#errands, 2 here',
      '#calls, 1 here',
      '#kitchen, none here',
      '#weekend, none here',
    ]);
    await userEvent.click(within(picker).getByRole('option', { name: '#errands, 2 here' }));
    await userEvent.keyboard('{Escape}');
    expect(names()).toEqual(['Book the car service', 'Pick up the dry cleaning']);
    expect(pills(row('Book the car service'))).toEqual(['#calls']);
    expect(document.getElementById(heading.getAttribute('aria-describedby')!)).toHaveTextContent('Showing only tag errands, 2 of 3');
    expect(processButton(layout, 'Process these 2, tagged errands')).toHaveTextContent(/^Process these 2$/);
  });

  it('turns the filter off when no item has its tag, and says so', async () => {
    filtered({ tags: ['gone'], match: 'any' });
    await open(layout, 'inbox', 2);
    expect((await screen.findAllByText('No item has #gone any more, so every item shows again.'))[0]).toBeVisible();
    expect(names()).toHaveLength(3);
  });

  it('says so when nothing in the Inbox has the tag', async () => {
    filtered({ tags: ['kitchen'], match: 'any' });
    await open(layout, 'inbox', 2);
    expect(await screen.findByText('Nothing in the Inbox is tagged #kitchen.')).toBeInTheDocument();
    expect(names()).toEqual([]);
    expect(screen.queryByRole('button', { name: /^Process/ })).toBeNull();
  });

  it("shows a backlog task's tags in the goal's backlog preview", async () => {
    await open(layout, 'goals', 0);
    const card = await screen.findByRole('region', { name: 'Learn to bake bread' }, { timeout: 5000 });
    await userEvent.click(within(card).getByRole('button', { name: /with no project, Learn to bake bread$/ }));
    await userEvent.click(within(card).getByRole('button', { name: 'Open Learn to bake bread, No project' }));
    const sheet = await screen.findByRole('dialog', { name: 'Learn to bake bread, No project' });
    const item = within(sheet).getByText('Watch a shaping video').closest('li')!;
    expect(pills(item)).toEqual(['#kitchen', '#weekend']);
    expect(within(item).getByText('tags: kitchen, weekend')).toHaveClass('sr');
  });
});
