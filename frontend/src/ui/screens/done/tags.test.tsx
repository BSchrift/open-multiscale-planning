// Tags in Done: a finished row's tags at the end of its line, and the tag filter's slot after the title, which shows
// only what has the chosen tags in Finished and Time worked, with totals adding up only that. Add something you did
// starts with the filter's tags.

import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { localToInstant } from '../../../core/dates';
import { listRecords, outcomeId } from '../../../core/records';
import type { Writer } from '../../../core/records';
import type { TagFilter } from '../../../core/tags';
import type { BlockResult } from '../../../core/types';
import { renderScreen } from '../../app/testing';

afterEach(() => {
  cleanup();
  localStorage.clear();
});

// Thursday, Nov 12, at 5:40pm in Chicago.
const ZONE = 'America/Chicago';
const NOW = '2026-11-12T23:40:00Z';
const THU = '2026-11-12';
const at = (time: string) => {
  const [h, m] = time.split(':').map(Number);
  return localToInstant(THU, h! * 60 + m!, ZONE);
};
const block = (w: Writer, id: string, owner: Record<string, string>, from: string, to: string) => w.create('time_block', { ...owner, start: at(from), end: at(to), tz: ZONE }, id);
const answer = (w: Writer, id: string, result: BlockResult, extra: Record<string, unknown> = {}) => w.create('block_outcome', { result, answered_at: NOW, ...extra }, outcomeId(id));

async function seed(w: Writer) {
  await w.create('project', { title: 'Write the report', state: 'active', start: '2026-10-01', end: '2026-12-31' }, 'p1');
  await w.create('practice', { title: 'Piano practice', target_min: 30, per: 'day', state: 'active' }, 'pr');
  await block(w, 'piano', { practice_id: 'pr' }, '08:30', '09:00');
  await answer(w, 'piano', 'done', { logged_min: 30 });
  await w.create('task', { kind: 'project', project_id: 'p1', title: 'Draft the summary', done_at: at('10:30'), tags: ['writing', 'client-a'] }, 'summary');
  await block(w, 'b-summary', { task_id: 'summary' }, '09:00', '10:30');
  await answer(w, 'b-summary', 'done');
  await w.create('task', { kind: 'project', project_id: 'p1', title: 'Outline chapter 3', estimate_min: 240, remaining_min: 60, tags: ['writing'] }, 'outline');
  await block(w, 'b-outline', { task_id: 'outline' }, '11:00', '12:00');
  await answer(w, 'b-outline', 'partly', { remaining_min: 60 });
  await w.create('task', { kind: 'one_off', title: 'Pay the water bill', done_at: at('13:30'), tags: ['errands'] }, 'water');
  await w.create('task_completion', { task_id: 'water', done_at: at('13:30') }, 'c-water');
  await block(w, 'b-water', { task_id: 'water' }, '13:00', '13:30');
  await answer(w, 'b-water', 'done');
  await w.create('memo', { title: 'Gift ideas', saved_on: THU, tags: ['gifts'] }, 'note:n1');
}

/** The tag filter as the slot keeps it on this device, chosen today. */
const filtered = (filter: TagFilter) => localStorage.setItem('multiscale.tagFilter', JSON.stringify({ ...filter, day: THU }));
const open = (layout: 'desktop' | 'phone') => renderScreen('done', { now: NOW, zone: ZONE, layout, seed });
const section = (name: string) => screen.getByRole('region', { name });
const titles = (name: string) => within(section(name)).getAllByRole('listitem').map((li) => li.querySelector('.donewhat > span')!.textContent);
const rowOf = (title: string) => screen.getByText(title).closest('li')!;
const pills = (el: Element) => [...el.querySelectorAll('.tagpill')].map((p) => p.textContent);
const slotButton = () => screen.getByRole('button', { name: /^Tags, showing/ });

describe.each(['desktop', 'phone'] as const)('tags in Done, on %s', (layout) => {
  it("shows a finished row's tags at the end of its line, and the slot after the title", async () => {
    await open(layout);
    const heading = await screen.findByRole('heading', { name: 'Thursday, Nov 12', level: layout === 'phone' ? 2 : 1 });
    expect(pills(rowOf('Draft the summary'))).toEqual(['#writing', '#client-a']);
    expect(within(rowOf('Draft the summary')).getByText('tags: writing, client-a')).toHaveClass('sr');
    expect(pills(rowOf('Pay the water bill'))).toEqual(['#errands']);
    const slot = slotButton().closest('.tagslot')!;
    expect(layout === 'desktop' ? heading.closest('.donehead')!.contains(slot) : heading.closest('.donehead')!.nextElementSibling === slot).toBe(true);
    expect(section('Totals')).toHaveTextContent('2 finished · 3h 30m worked');
  });

  it('with a tag chosen shows only what has it in Finished and Time worked, and the totals add up only that', async () => {
    await open(layout);
    const heading = await screen.findByRole('heading', { name: 'Thursday, Nov 12', level: layout === 'phone' ? 2 : 1 });
    await userEvent.click(slotButton());
    const picker = screen.getByRole('dialog', { name: layout === 'phone' ? 'Tags' : 'Show only a tag' });
    // Here is what Done lists: the finishes and the time worked.
    expect(within(picker).getAllByRole('option').map((o) => o.getAttribute('aria-label'))).toEqual([
      '#writing, 2 here',
      '#client-a, 1 here',
      '#errands, 1 here',
      '#gifts, none here',
    ]);
    await userEvent.click(within(picker).getByRole('option', { name: '#writing, 2 here' }));
    await userEvent.keyboard('{Escape}');
    expect(titles('Finished')).toEqual(['Draft the summary']);
    expect(titles('Time worked')).toEqual(['Outline chapter 3']);
    expect(pills(rowOf('Draft the summary'))).toEqual(['#client-a']);
    expect(section('Totals')).toHaveTextContent('1 finished · 2h 30m worked');
    expect(document.getElementById(heading.getAttribute('aria-describedby')!)).toHaveTextContent('Showing only tag writing, 2 of 4');
  });

  it('says so when nothing that day has the tag', async () => {
    filtered({ tags: ['gifts'], match: 'any' });
    await open(layout);
    expect(await screen.findByText('Nothing in Done is tagged #gifts.')).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Finished' })).toBeNull();
    expect(screen.queryByRole('region', { name: 'Time worked' })).toBeNull();
  });

  it("starts Add something you did with the filter's tag, which can be removed, and saves the one off with it", async () => {
    filtered({ tags: ['errands'], match: 'any' });
    const t = await open(layout);
    await userEvent.click(await screen.findByRole('button', { name: 'Add something you did' }));
    const form = screen.getByRole('form', { name: 'Add something you did' });
    expect(pills(form)).toEqual(['#errands']);
    await userEvent.type(within(form).getByRole('textbox', { name: 'What you did' }), 'Posted the parcel{Enter}');
    await waitFor(async () => expect((await listRecords(t.db, 'task')).find((x) => x.title === 'Posted the parcel')?.tags).toEqual(['errands']));
    expect(await screen.findByText('Posted the parcel')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Add something you did' }));
    const again = screen.getByRole('form', { name: 'Add something you did' });
    await userEvent.click(within(again).getByRole('button', { name: 'Remove tag errands' }));
    expect(pills(again)).toEqual([]);
    // Focus goes back to the field, where Esc puts the line away.
    expect(within(again).getByRole('textbox', { name: 'What you did' })).toHaveFocus();
    await userEvent.keyboard('{Escape}');
    // From the keys, Backspace in the empty field takes it off.
    await userEvent.click(screen.getByRole('button', { name: 'Add something you did' }));
    await userEvent.keyboard('{Backspace}');
    expect(pills(screen.getByRole('form', { name: 'Add something you did' }))).toEqual([]);
    await userEvent.type(within(screen.getByRole('form', { name: 'Add something you did' })).getByRole('textbox', { name: 'What you did' }), 'Swept the yard{Enter}');
    await waitFor(async () => expect((await listRecords(t.db, 'task')).find((x) => x.title === 'Swept the yard')).toBeTruthy());
    expect((await listRecords(t.db, 'task')).find((x) => x.title === 'Swept the yard')?.tags ?? null).toBeNull();
  });
});
