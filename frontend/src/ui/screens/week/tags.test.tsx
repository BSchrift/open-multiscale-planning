// Tags on desktop Week: each block's tags as pills on a line under its title, named in full, and the tag filter's slot
// after the title, which veils the blocks and events without the chosen tags, and keeps the band above the days to the one offs with them.

import { cleanup, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { localToInstant } from '../../../core/dates';
import { CALENDAR_ID, weekPlanId } from '../../../core/records';
import type { Writer } from '../../../core/records';
import type { TagFilter } from '../../../core/tags';
import { renderScreen } from '../../app/testing';

afterEach(() => {
  cleanup();
  localStorage.clear();
});

const ZONE = 'America/Chicago';
const MON = '2026-11-02';
const at = (time: string, date: string) => {
  const [h, m] = time.split(':').map(Number);
  return localToInstant(date, h! * 60 + (m ?? 0), ZONE);
};

async function week(w: Writer) {
  await w.create('week_plan', { week_start: MON, finished_at: at('08:00', MON) }, weekPlanId(MON));
  await w.create('project', { title: 'The novel', state: 'active', start: '2026-10-01', end: '2026-12-31' }, 'p');
  await w.create('task', { kind: 'project', project_id: 'p', title: 'Budget review with Lee', estimate_min: 120, tags: ['finance', 'work', 'calls'] }, 't1');
  await w.create('task', { kind: 'project', project_id: 'p', title: 'Draft chapter five', estimate_min: 120, tags: ['writing'] }, 't2');
  await w.create('task', { kind: 'one_off', title: 'Send the forecast', estimate_min: 60, schedule: { type: 'once', from: '2026-11-04' }, next_due: '2026-11-04', tags: ['work'] }, 't3');
  await w.create('task', { kind: 'one_off', title: 'Mend the gate', estimate_min: 60, schedule: { type: 'once', from: '2026-11-05' }, next_due: '2026-11-05', tags: ['home'] }, 't4');
  await w.create('time_block', { task_id: 't1', start: at('09:00', '2026-11-03'), end: at('11:00', '2026-11-03'), tz: ZONE }, 'b1');
  await w.create('time_block', { task_id: 't2', start: at('09:00', '2026-11-04'), end: at('11:00', '2026-11-04'), tz: ZONE }, 'b2');
  await w.create('calendar', { connected: true, events: [{ id: 'e1', calendar: 'work', title: 'Quiz night', start: at('18:30', '2026-11-03'), end: at('19:30', '2026-11-03') }] }, CALENDAR_ID);
}

const filtered = (filter: TagFilter) => localStorage.setItem('multiscale.tagFilter', JSON.stringify({ ...filter, day: MON }));
const pills = (el: Element) => [...el.querySelectorAll('.blktags .tagpill')].map((p) => p.textContent);

describe('tags on Week, on desktop', () => {
  it("draws a block's tags as Caption pills under its title, and names every tag in the block's name", async () => {
    await renderScreen('week', { zone: ZONE, seed: week });
    const budget = await screen.findByRole('button', { name: /^Budget review with Lee, Tue Nov 3, 9am to 11am, Project, tags: finance, work, calls\./ });
    expect(pills(budget)).toEqual(['#finance', '#work']);
    expect(budget.querySelector('.tagmore')).toHaveTextContent('+1');
    expect(budget).toHaveClass('tagged');
    // The marks and title share one box, which keeps to the lines the pills leave.
    expect(budget.querySelector('.blktop .blktitle')).toHaveTextContent('Budget review with Lee');
    expect(document.querySelector('.veiled')).toBeNull();
  });

  it('puts the slot after the title; with a tag chosen it veils the rest, says the count and keeps the band to its tasks', async () => {
    filtered({ tags: ['work'], match: 'any' });
    await renderScreen('week', { zone: ZONE, seed: week });
    const heading = await screen.findByRole('heading', { name: 'This week', level: 1 });
    const button = await screen.findByRole('button', { name: 'Filter by tag, showing only #work' });
    expect(heading.parentElement!.contains(button)).toBe(true);
    const budget = await screen.findByRole('button', { name: /^Budget review with Lee, .*, tags: finance, work, calls, matches filter\./ });
    expect(budget).not.toHaveClass('veiled');
    expect(pills(budget)).toEqual(['#finance', '#calls']);
    const draft = screen.getByRole('button', { name: /^Draft chapter five, .*, tags: writing\./ });
    expect(draft).toHaveClass('veiled', 'blk', 'k-project');
    expect(screen.getByText('Quiz night').closest('.ev')).toHaveClass('veiled');
    await waitFor(() => expect(document.getElementById(heading.getAttribute('aria-describedby')!)).toHaveTextContent('Showing only tag work, 1 of 3 blocks'));
    // The band above the days keeps the one offs with the tag on their days, and leaves the others out.
    expect(await screen.findByRole('button', { name: /^Send the forecast, One off/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Mend the gate/ })).toBeNull();
  });
});
