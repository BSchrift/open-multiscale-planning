import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { outcomeId, weekPickId, weekPlanId } from '../../../core/records';
import type { Writer } from '../../../core/records';
import { ZONE, at, open, task } from './today-testing';

afterEach(cleanup);

// Sunday, Nov 8 in Chicago, the last day of the week of Nov 2. Next week was planned on Friday, before Saturday's work
// was missed.
const SUNDAY = at('10:00', '2026-11-08');
const MONDAY = at('10:00', '2026-11-09');
const NEXT = '2026-11-09';
const SATURDAY = '2026-11-07';

const nextPlanned = (w: Writer) => w.create('week_plan', { week_start: NEXT, finished_at: at('12:00', '2026-11-06') }, weekPlanId(NEXT));
/** A task with a block on Saturday, answered as given or not at all. */
const onSaturday = async (w: Writer, id: string, from: string, result?: 'not' | 'partly' | 'done', answered = '18:00', date = SATURDAY) => {
  await task(w, id, `Task ${id}`);
  const [h] = from.split(':').map(Number);
  await w.create('time_block', { task_id: id, start: at(from, date), end: at(`${h! + 1}:00`, date), tz: ZONE }, `b-${id}`);
  if (result) await w.create('block_outcome', { result, answered_at: at(answered, date), ...(result === 'partly' ? { remaining_min: 60 } : {}) }, outcomeId(`b-${id}`));
};
/** Four tasks that need a new time, two missed blocks, and two tasks that don't count. */
const weekend = async (w: Writer) => {
  await nextPlanned(w);
  for (const [id, from] of [['n1', '08:00'], ['n2', '09:00'], ['n3', '10:00']] as const) await onSaturday(w, id, from, 'not');
  await onSaturday(w, 'n4', '11:00', 'partly');
  await onSaturday(w, 'm1', '13:00');
  await onSaturday(w, 'm2', '14:00');
  // Answered before Friday's planning passed it over: it asks "Still want this?" instead.
  await onSaturday(w, 'stale', '09:00', 'not', '18:00', '2026-11-05');
  // Already picked for next week.
  await onSaturday(w, 'picked', '15:00', 'not');
  await w.create('week_pick', { week_start: NEXT, task_id: 'picked', minutes: 60 }, weekPickId(NEXT, 'picked'));
};
const line = (name: string | RegExp = /need(s)? a new time|missed block/) => screen.findByRole('region', { name });

describe('the week-end line on desktop', () => {
  it('on Sunday, once next week is planned, names the tasks that need a new time and the missed blocks to check in on first', async () => {
    await open(weekend, { now: SUNDAY });
    const l = await line('4 tasks need a new time');
    expect(within(l).getByText('2 missed blocks to check in on')).toBeVisible();
    const checkIn = within(l).getByRole('button', { name: 'Check in on 2 missed blocks' });
    expect(checkIn).toHaveClass('pri');
    expect(within(l).getByRole('button', { name: 'Pick tasks' })).not.toHaveClass('pri');
    expect(within(l).getByRole('button', { name: 'Dismiss: 4 tasks need a new time' })).toBeVisible();
    // It says both, so the alerts that would say them again are left out, and the check-in waits for Check in.
    expect(screen.queryByText('Needs a new time')).toBeNull();
    expect(screen.queryByText('Check in on 2 missed blocks')).toBeNull();
    expect(screen.queryByRole('dialog')).toBeNull();
    await userEvent.click(checkIn);
    expect(await screen.findByRole('dialog', { name: '2 missed blocks' })).toBeVisible();
  });

  it('opens that week’s planning on Pick tasks, where the work waits under Needs a new time', async () => {
    const t = await open(weekend, { now: SUNDAY });
    await userEvent.click(within(await line()).getByRole('button', { name: 'Pick tasks' }));
    expect(t.nav().flow).toEqual({ area: 'planning', params: { week: NEXT, step: 'pick' } });
  });

  it('with no missed blocks, offers Pick tasks alone, filled, and says one task in the singular', async () => {
    await open(
      async (w) => {
        await nextPlanned(w);
        await onSaturday(w, 'n1', '08:00', 'not');
      },
      { now: SUNDAY },
    );
    const l = await line('1 task needs a new time');
    expect(within(l).queryByRole('button', { name: /Check in/ })).toBeNull();
    expect(within(l).getByRole('button', { name: 'Pick tasks' })).toHaveClass('pri');
  });

  it('with only missed blocks, names them', async () => {
    await open(
      async (w) => {
        await nextPlanned(w);
        await onSaturday(w, 'm1', '13:00');
      },
      { now: SUNDAY },
    );
    const l = await line('1 missed block');
    expect(within(l).getByRole('button', { name: 'Check in on 1 missed block' })).toBeVisible();
  });

  it('on Monday, is about the week that just started', async () => {
    const t = await open(weekend, { now: MONDAY });
    await userEvent.click(within(await line('4 tasks need a new time')).getByRole('button', { name: 'Pick tasks' }));
    expect(t.nav().flow).toEqual({ area: 'planning', params: { week: NEXT, step: 'pick' } });
  });

  it('shows on no other day, and not before the week is planned, when planning carries the count', async () => {
    await open(weekend, { now: at('20:00', SATURDAY) });
    await screen.findByRole('heading', { name: 'Today' });
    expect(screen.queryByRole('region', { name: /need(s)? a new time|missed block/ })).toBeNull();
    cleanup();
    await open(async (w) => onSaturday(w, 'n1', '08:00', 'not'), { now: SUNDAY });
    expect(await screen.findByRole('region', { name: 'Plan next week' })).toBeVisible();
    expect(screen.queryByRole('region', { name: /need(s)? a new time/ })).toBeNull();
  });

  it('× puts it away until the next day, on this device', async () => {
    await open(weekend, { now: SUNDAY });
    await userEvent.click(within(await line()).getByRole('button', { name: 'Dismiss: 4 tasks need a new time' }));
    await waitFor(() => expect(screen.queryByRole('region', { name: '4 tasks need a new time' })).toBeNull());
    // Today goes back to its usual alerts, but the check-in doesn't open by itself in the line's place.
    expect(await screen.findByText('Check in on 2 missed blocks')).toBeVisible();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement?.tagName).toBe('BUTTON');
    cleanup();
    await open(weekend, { now: at('20:00', '2026-11-08') });
    await screen.findByRole('heading', { name: 'Today' });
    expect(screen.queryByRole('region', { name: '4 tasks need a new time' })).toBeNull();
    cleanup();
    await open(weekend, { now: MONDAY });
    expect(await line('4 tasks need a new time')).toBeVisible();
  });
});

describe('the week-end line on phone', () => {
  it('is pinned under the strip’s day row, and the strip’s footer leaves out the missed blocks it names', async () => {
    const t = await open(weekend, { now: SUNDAY, layout: 'phone' });
    const l = await line('4 tasks need a new time');
    expect(l).toHaveClass('wkend', 'pinned');
    expect(within(l).getByText('2 missed blocks to check in on')).toBeVisible();
    expect(document.querySelector('.sffoot')!.textContent).not.toMatch(/missed/);
    await userEvent.click(within(l).getByRole('button', { name: 'Pick tasks' }));
    expect(t.nav().flow).toEqual({ area: 'planning', params: { week: NEXT, step: 'pick' } });
  });
});
