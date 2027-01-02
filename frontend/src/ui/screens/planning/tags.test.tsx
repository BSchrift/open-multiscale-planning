// Tags in weekly planning: the tag filter's slot on the Inbox step, Pick tasks and Schedule, which show only what has
// the chosen tags, and the pills on the Inbox's and Pick's rows. The week's figures still count everything.

import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { getRecord, setWeekPick, weekPickId } from '../../../core/records';
import type { Writer } from '../../../core/records';
import type { TagFilter } from '../../../core/tags';
import { filtered, findSlotButton, pills, slotButton } from '../tags-testing';
import { openPlanning, seedWeek } from './testing';

afterEach(() => {
  cleanup();
  localStorage.clear();
});

const WEEK = '2026-11-02';

// seedWeek's projects and One offs, some tagged, and three in the Inbox, two of them #errands.
async function seed(w: Writer) {
  await seedWeek(w);
  await w.set('task', 't2', { tags: ['writing'] });
  await w.set('task', 'b1', { tags: ['kitchen', 'weekend'] });
  await w.set('task', 'o1', { tags: ['errands', 'weekend'] });
  await w.create('task', { kind: 'inbox', title: 'Book the car service', tags: ['errands', 'calls'] }, 'i1');
  await w.create('task', { kind: 'inbox', title: 'Read the article' }, 'i2');
  await w.create('task', { kind: 'inbox', title: 'Pick up the dry cleaning', tags: ['errands'] }, 'i3');
  await w.create('memo', { title: 'Gift ideas', saved_on: '2026-11-02', tags: ['gifts'] }, 'note:n1');
}

const weekend: TagFilter = { tags: ['weekend'], match: 'any' };

const statusOf = (heading: HTMLElement) => document.getElementById(heading.getAttribute('aria-describedby')!);
/** A Pick row, found by its done circle. */
const pickRow = (title: string) => screen.getByRole('checkbox', { name: `Mark done: ${title}` }).closest('li')!;
const pickNames = () => [...document.querySelectorAll('.plist .tk .tt')].map((n) => n.textContent);

describe.each(['desktop', 'phone'] as const)('the Inbox step, on %s', (layout) => {
  it('shows tags on its rows, and the slot after its title, which shows only the tagged items and counts them in Process', async () => {
    await openPlanning({ step: 0, seed, layout });
    const heading = await screen.findByRole('heading', { name: 'Inbox', level: 2 });
    const row = (title: string) => screen.getByText(title).closest<HTMLElement>('[data-id]')!;
    expect(pills(row('Book the car service'))).toEqual(['#errands', '#calls']);
    const slot = (await findSlotButton()).closest('.tagslot')!;
    expect(layout === 'desktop' ? heading.parentElement!.contains(slot) : heading.nextElementSibling === slot).toBe(true);
    expect(screen.getByRole('button', { name: 'Process 3 items' })).toBeInTheDocument();

    await userEvent.click(slotButton());
    const picker = screen.getByRole('dialog', { name: layout === 'phone' ? 'Tags' : 'Show only a tag' });
    expect(within(picker).getByRole('option', { name: '#errands, 2 here' })).toBeInTheDocument();
    await userEvent.click(within(picker).getByRole('option', { name: '#errands, 2 here' }));
    await userEvent.keyboard('{Escape}');
    expect([...document.querySelectorAll('.inboxlist .rowname')].map((n) => n.textContent)).toEqual(['Book the car service', 'Pick up the dry cleaning']);
    expect(pills(row('Book the car service'))).toEqual(['#calls']);
    expect(statusOf(heading)).toHaveTextContent('Showing only tag errands, 2 of 3');
    expect(screen.getByRole('button', { name: 'Process these 2, tagged errands' })).toHaveTextContent(/^Process these 2$/);
  });

  it('says so when nothing in the Inbox has the tag, with no Process button', async () => {
    filtered({ tags: ['gifts'], match: 'any' });
    await openPlanning({ step: 0, seed, layout });
    expect(await screen.findByText('Nothing in the Inbox is tagged #gifts.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Process/ })).toBeNull();
  });
});

describe.each(['desktop', 'phone'] as const)('Pick tasks, on %s', (layout) => {
  it("shows each task's tags on its line, and with a tag chosen only its tasks, with the projects that have none left out", async () => {
    await openPlanning({ step: 1, seed, layout });
    await screen.findByRole('region', { name: 'Write the report' });
    expect(pills(pickRow('Bake a test loaf'))).toEqual(['#kitchen', '#weekend']);
    expect(within(pickRow('Bake a test loaf')).getByText('tags: kitchen, weekend')).toHaveClass('sr');
    expect(pills(pickRow('Collect the sources'))).toEqual([]);
    const heading = screen.getByRole('heading', { name: /^Pick tasks/, level: 2 });
    const slot = (await findSlotButton()).closest('.tagslot')!;
    expect(layout === 'desktop' ? heading.parentElement!.contains(slot) : heading.closest('.pkhead')!.nextElementSibling === slot).toBe(true);
    // The week's shape: its time, its kinds and each project's aim.
    const shapeOf = () => [...screen.getByRole('region', { name: 'Planned' }).querySelectorAll('.between, .legend, .wsrows')].map((n) => n.textContent).join(' | ');
    const shape = layout === 'desktop' ? shapeOf() : null;

    await userEvent.click(slotButton());
    const picker = screen.getByRole('dialog', { name: layout === 'phone' ? 'Tags' : 'Show only a tag' });
    // Here is what Pick lists; the Inbox's and the note's tags are elsewhere.
    expect(within(picker).getAllByRole('option').map((o) => o.getAttribute('aria-label'))).toEqual([
      '#weekend, 2 here',
      '#errands, 1 here',
      '#kitchen, 1 here',
      '#writing, 1 here',
      '#calls, none here',
      '#gifts, none here',
    ]);
    await userEvent.click(within(picker).getByRole('option', { name: '#weekend, 2 here' }));
    await userEvent.keyboard('{Escape}');
    expect(pickNames()).toEqual(['Bake a test loaf', 'Paint the fence']);
    expect(screen.queryByRole('region', { name: 'Write the report' })).toBeNull();
    expect(pills(pickRow('Bake a test loaf'))).toEqual(['#kitchen']);
    expect(statusOf(heading)).toHaveTextContent('Showing only tag weekend, 2 of 5');
    // The week's shape counts every task still.
    if (shape !== null) expect(shapeOf()).toBe(shape);
  });

  it('selects only the tasks shown: Select all shown (2), and adds only those', async () => {
    filtered(weekend);
    const t = await openPlanning({ step: 1, seed, layout });
    await screen.findByRole('region', { name: 'Learn to bake bread' });
    if (layout === 'phone') await userEvent.click(screen.getByRole('button', { name: 'More: change aims, select' }));
    await userEvent.click(screen.getByRole('button', { name: 'Select' }));
    await userEvent.click(screen.getByRole('button', { name: 'Select all shown (2)' }));
    // The fence is in this week already, so Add counts only the loaf.
    await userEvent.click(screen.getByRole('button', { name: 'Add 1 task to Nov 2 to 8' }));
    await waitFor(async () => expect(await getRecord(t.db, 'week_pick', weekPickId(WEEK, 'b1'))).toBeTruthy());
    expect(await getRecord(t.db, 'week_pick', weekPickId(WEEK, 'o1'))).toBeTruthy();
    expect(await getRecord(t.db, 'week_pick', weekPickId(WEEK, 't2'))).toBeUndefined();
    expect(await getRecord(t.db, 'week_pick', weekPickId(WEEK, 'o2'))).toBeUndefined();
  });

  it('says so when nothing it lists has the tag', async () => {
    filtered({ tags: ['calls'], match: 'any' });
    await openPlanning({ step: 1, seed, layout });
    expect(await screen.findByText('Nothing in your projects or One offs is tagged #calls.')).toBeInTheDocument();
    expect(pickNames()).toEqual([]);
  });
});

// Picked for the week: two of the report's tasks and a One off, and a practice with sessions to place.
async function picked(w: Writer) {
  await seed(w);
  await setWeekPick(w, WEEK, 't1', 120);
  await setWeekPick(w, WEEK, 't2', 240);
  await setWeekPick(w, WEEK, 'o1', 90);
  await w.create('practice', { title: 'Morning stretch', target_min: 30, per: 'day', days: [1, 2], preferred_times: [7 * 60], state: 'active' }, 'pr');
}

it.each([
  ['the Inbox step', 0, seed],
  ['Pick tasks', 1, seed],
  ['Schedule', 2, picked],
] as const)('%s turns the filter off when no item has its tag, and says so', async (_, step, seeded) => {
  filtered({ tags: ['gone'], match: 'any' });
  await openPlanning({ step, seed: seeded, zone: 'America/Chicago' });
  expect((await screen.findAllByText('No item has #gone any more, so every item shows again.'))[0]).toBeVisible();
  expect(screen.getByRole('button', { name: 'Filter by tag, showing all' })).toBeVisible();
});

describe.each(['desktop', 'phone'] as const)('Schedule, on %s', (layout) => {
  it('puts the slot at the top, and with a tag chosen places only the picked tasks that have it', async () => {
    filtered({ tags: ['errands'], match: 'any' });
    await openPlanning({ step: 2, seed: picked, layout, zone: 'America/Chicago' });
    expect(await screen.findByText('0 of 1 placed')).toBeInTheDocument();
    expect(slotButton()).toHaveAccessibleName('Filter by tag, showing only #errands');
    expect(screen.getByText('1 of 4')).toBeInTheDocument();
    if (layout === 'desktop') {
      expect(within(screen.getByRole('region', { name: 'Now' })).getByRole('heading', { name: 'Paint the fence' })).toBeInTheDocument();
      expect([...document.querySelectorAll('.schedlist .subline:first-child')].map((n) => n.textContent)).toEqual(['Paint the fence']);
    } else {
      expect(within(document.querySelector('.flowdock')!).getByText('Paint the fence')).toBeInTheDocument();
    }
    await userEvent.click(screen.getByRole('button', { name: 'Show all' }));
    expect(await screen.findByText('0 of 4 placed')).toBeInTheDocument();
  });

  it('says so when nothing picked has the tag', async () => {
    filtered({ tags: ['calls'], match: 'any' });
    await openPlanning({ step: 2, seed: picked, layout, zone: 'America/Chicago' });
    expect(await screen.findByText("Nothing in this week's picks is tagged #calls.")).toBeInTheDocument();
  });
});
