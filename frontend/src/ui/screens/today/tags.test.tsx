// Tags on Today and Week: each block's tags as pills on a line under its title, named in full in the block's name, and
// the tag filter's slot, which veils the blocks without the chosen tags, keeps the block under way as it is, and hides
// the lists' items without them.

import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { CALENDAR_ID } from '../../../core/records';
import type { Writer } from '../../../core/records';
import type { TagFilter } from '../../../core/tags';
import { at, block, DAY, open, task } from './today-testing';

afterEach(() => {
  cleanup();
  localStorage.clear();
});

// The harness's Monday at 2pm: Draft chapter five under way, Budget review with three tags, a one off with none, and
// another calendar's event.
async function day(w: Writer) {
  await w.create('objective', { title: 'Write more', state: 'active' }, 'g');
  await w.create('project', { objective_id: 'g', title: 'The novel', state: 'active', start: '2026-10-01', end: '2026-12-31' }, 'p');
  await task(w, 't1', 'Draft chapter five', { tags: ['writing'] });
  await task(w, 't2', 'Budget review with Lee', { tags: ['finance', 'work', 'calls'] });
  await task(w, 't3', 'Pick up the dry cleaning', { kind: 'one_off', project_id: null, schedule: { type: 'once' }, tags: ['errands'] });
  await task(w, 't4', 'Send the forecast', { kind: 'one_off', project_id: null, schedule: { type: 'once' } });
  await block(w, 'b1', 't1', '13:30', '15:00');
  await block(w, 'b2', 't2', '16:00', '17:00');
  await block(w, 'b3', 't3', '17:00', '18:00');
  await block(w, 'b4', 't4', '19:00', '20:00');
  await w.create('calendar', { connected: true, events: [{ id: 'e1', calendar: 'g1', title: 'Quiz night', start: at('20:30'), end: at('21:00') }] }, CALENDAR_ID);
}

/** The tag filter as the slot keeps it on this device, chosen today. */
const filtered = (filter: TagFilter) => localStorage.setItem('multiscale.tagFilter', JSON.stringify({ ...filter, day: DAY }));
/** A block on the day, by its name: a button, or on phone a slider when it moves. */
const blockNamed = (name: RegExp) =>
  waitFor(() => {
    const el = [...document.querySelectorAll<HTMLElement>('[data-block]')].find((b) => name.test(b.getAttribute('aria-label') ?? ''));
    expect(el, String(name)).toBeDefined();
    return el!;
  });
const pills = (el: Element) => [...el.querySelectorAll('.blktags .tagpill')].map((p) => p.textContent);
const status = (title: string) => document.getElementById(screen.getByRole('heading', { name: title, level: 1 }).getAttribute('aria-describedby')!);

describe.each(['desktop', 'phone'] as const)('tags on Today, on %s', (layout) => {
  it("draws a block's tags as Caption pills under its title, two then +1, and names every tag in the block's name", async () => {
    await open(day, { layout });
    const budget = await blockNamed(/^Budget review with Lee, 4pm to 5pm, Project, tags: finance, work, calls\./);
    expect(pills(budget)).toEqual(['#finance', '#work']);
    expect(budget.querySelector('.blktags .tagmore')).toHaveTextContent('+1');
    expect(budget.querySelector('.blktags')).toHaveAttribute('aria-hidden', 'true');
    expect(budget).toHaveClass('tagged');
    expect(budget.querySelector('.tagpill')).toHaveClass('caption');
    // Without tags, nothing more: no pills, no tagged class, and its name as it was.
    const forecast = await blockNamed(/^Send the forecast, 7pm to 8pm, One off\./);
    expect(forecast.querySelector('.blktags')).toBeNull();
    expect(forecast).not.toHaveClass('tagged');
    expect(document.querySelector('.veiled')).toBeNull();
  });

  it('shows no slot to someone without tags', async () => {
    await open(async (w) => {
      await w.create('project', { title: 'The novel', state: 'active', start: '2026-10-01', end: '2026-12-31' }, 'p');
      await task(w, 't1', 'Draft chapter five');
      await block(w, 't1b', 't1', '16:00', '17:00');
    }, { layout });
    await blockNamed(/^Draft chapter five, 4pm to 5pm/);
    expect(screen.queryByRole('button', { name: /^Tags, showing/ })).toBeNull();
  });

  it('with a tag chosen, veils the blocks and events without it, never the one under way, and leaves it off the ones with it', async () => {
    filtered({ tags: ['work'], match: 'any' });
    await open(day, { layout });
    const budget = await blockNamed(/^Budget review with Lee, 4pm to 5pm, Project, tags: finance, work, calls, matches filter\./);
    expect(budget).not.toHaveClass('veiled');
    expect(pills(budget)).toEqual(['#finance', '#calls']);
    const cleaning = await blockNamed(/^Pick up the dry cleaning, 5pm to 6pm, One off, tags: errands\./);
    expect(cleaning).toHaveClass('veiled');
    // A veiled block keeps its state's look under the veil.
    expect(cleaning).toHaveClass('blk', 'k-oneoff', 's-planned');
    expect(pills(cleaning)).toEqual(['#errands']);
    expect(await blockNamed(/^Send the forecast, 7pm to 8pm, One off\./)).toHaveClass('veiled');
    // The block under way is never veiled, and doesn't match.
    const now = await blockNamed(/^Now, Draft chapter five, 1:30pm to 3pm, Project, tags: writing\./);
    expect(now).not.toHaveClass('veiled');
    if (layout === 'desktop') expect(screen.getByText('Quiz night').closest('.cev')).toHaveClass('veiled');
    // One of the day's four blocks and its event has the tag; the status the title points at says so.
    await waitFor(() => expect(status('Today')).toHaveTextContent('Showing only tag work, 1 of 5 blocks'));
  });

  it("puts the slot after the title, and on phone at rest before the title's menu, then on a row of its own", async () => {
    await open(day, { layout });
    const button = await screen.findByRole('button', { name: 'Tags, showing all' });
    const heading = screen.getByRole('heading', { name: 'Today', level: 1 });
    if (layout === 'desktop') {
      expect(heading.parentElement!.contains(button)).toBe(true);
    } else {
      const head = heading.closest('.tdhead')!;
      const slot = button.closest('.tdslot')!;
      expect(slot.parentElement).toBe(head);
      expect(slot.nextElementSibling).toHaveClass('tdacts');
      expect(slot).not.toHaveClass('on');
    }
    await userEvent.click(button);
    const picker = await screen.findByRole('dialog', { name: layout === 'phone' ? 'Tags' : 'Show only a tag' });
    // Here is the day's blocks.
    expect(within(picker).getByRole('option', { name: '#finance, 1 here' })).toBeInTheDocument();
    await userEvent.click(within(picker).getByRole('option', { name: '#errands, 1 here' }));
    // The picker stays open as the first tag is ticked, and the screen behind changes at once.
    expect(screen.getByRole('dialog', { name: layout === 'phone' ? 'Tags' : 'Show only a tag' })).toBeInTheDocument();
    expect(await blockNamed(/^Budget review with Lee, 4pm to 5pm/)).toHaveClass('veiled');
    if (layout === 'phone') expect(screen.getByRole('button', { name: 'Tags, showing only #errands' }).closest('.tdslot')).toHaveClass('on');
  });
});

describe.each(['desktop', 'phone'] as const)('tags on Today’s list of the day, on %s', (layout) => {
  it("For today keeps only the items with the chosen tag, what's left from before this week too, with their other tags", async () => {
    filtered({ tags: ['home'], match: 'any' });
    await open(
      async (w) => {
        await w.create('task', { kind: 'one_off', title: 'Mend the gate', schedule: { type: 'once', from: DAY }, next_due: DAY, tags: ['home', 'weekend'] }, 'o1');
        await w.create('task', { kind: 'one_off', title: 'Return the drill', schedule: { type: 'once', from: DAY }, next_due: DAY, tags: ['errands'] }, 'o2');
        // Left from before this week, one with the tag and one without.
        await w.create('task', { kind: 'one_off', title: 'Oil the hinges', schedule: { type: 'once', from: '2026-10-30' }, next_due: '2026-10-30', tags: ['home'] }, 'o3');
        await w.create('task', { kind: 'one_off', title: 'Post the parcel', schedule: { type: 'once', from: '2026-10-30' }, next_due: '2026-10-30', tags: ['errands'] }, 'o4');
      },
      { layout },
    );
    const list = await screen.findByRole('region', { name: 'For today' });
    expect(within(list).getByText('Mend the gate')).toBeInTheDocument();
    expect(within(list).queryByText('Return the drill')).toBeNull();
    // Its count is what the filter shows: Mend the gate, and one of the two left over.
    expect(list.querySelector('.dlcount')).toHaveTextContent(/^2$/);
    expect([...list.querySelectorAll('.tagpill')].map((p) => p.textContent)).toEqual(['#weekend']);
  });
});

describe.each(['desktop', 'phone'] as const)('Today’s list of the day with nothing the tag filter shows, on %s', (layout) => {
  it('says so, over Add task, so it never reads as a day with no tasks', async () => {
    filtered({ tags: ['work'], match: 'any' });
    await open(async (w) => {
      await w.create('task', { kind: 'one_off', title: 'Return the drill', schedule: { type: 'once', from: DAY }, next_due: DAY, tags: ['errands'] }, 'o2');
      await w.create('task', { kind: 'inbox', title: 'Email Lee', tags: ['work'] }, 'i1');
    }, { layout });
    const list = await screen.findByRole('region', { name: 'For today' });
    expect(within(list).getByText('Nothing in For today is tagged #work.')).toBeInTheDocument();
    expect(within(list).getByRole('button', { name: /^Add task/ })).toBeInTheDocument();
    expect(within(list).queryByText('Return the drill')).toBeNull();
  });
});

describe('the phone’s strip with a tag chosen', () => {
  it('draws the time of the blocks without it as busy, and each day says how many have it', async () => {
    filtered({ tags: ['work'], match: 'any' });
    await open(day, { layout: 'phone' });
    const monday = await within(await screen.findByRole('group', { name: 'Choose a day' }, { timeout: 5000 })).findByRole('button', { name: /^Mon Nov 2.*, 1 tagged work/ });
    // Budget review, 4pm to 5pm, keeps its kind; the dry cleaning after it is taken time of no kind.
    const slices = [...monday.querySelectorAll('.wshape .sl')];
    const slice = (time: number) => slices[(time - 6 * 60) / 30]!;
    await waitFor(() => expect(slice(16 * 60)).toHaveClass('planned'));
    expect(slice(17 * 60)).toHaveClass('busy');
    expect(slice(17 * 60)).not.toHaveClass('planned');
  });
});
